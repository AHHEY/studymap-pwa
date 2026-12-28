import {
  loadState,
  saveState,
  itemKey,
  flattenNodes,
  buildBackupPayload,
  mergeBackupState,
  removePack,
  scopedWrongKeys,
} from './storage.js';
import {
  parseImportPayload,
  packToMarkdown,
} from './importer.js';
import { MindMapController, escapeHtml, badgeClass } from './mindmap.js';

import { review, priority, statusOf } from './learning.js';
import { createStudyUI, resetTimer, elapsed } from './study.js';
import { createRecall } from './recall.js';

const subject = pack => (pack.subject || '').replace(/^专升本计算机[ ·•｜|/-]*/, '').trim();

const AI_PACK_PROMPT = `请把我提供的讲义/照片/笔记整理成一个可直接导入 StudyMap 的 JSON 知识包，严格只输出一个 \`\`\`json ... \`\`\` 代码块，符合以下结构（schema: "studymap-pack/v1"）：

{
  "schema": "studymap-pack/v1",
  "id": "英文短横线唯一ID，如 ch6-forms",
  "title": "章节标题",
  "subject": "科目 · 模块",
  "version": "1.0",
  "updatedAt": "YYYY-MM-DD",
  "description": "一句话简介",
  "root": {
    "id": "root",
    "title": "根节点标题",
    "subtitle": "副标题（可选）",
    "points": ["核心概述（可选）"],
    "children": [
      {
        "id": "唯一节点ID",
        "branchColor": "一级分支填 blue / teal / amber / violet / rose / emerald",
        "title": "节点标题",
        "subtitle": "一句话概括（可选）",
        "badge": "可选：fix(纠错/易错) | exam(高频考点) | note(手写笔记) | example(例题)",
        "badgeLabel": "可选短标签，如 批注纠错 / 高频考点 / 手写笔记 / 例题",
        "syntax": "可选：代码/公式/语法块，换行用 \\\\n",
        "points": ["要点1", "⚠ 若是易错纠错，以 ⚠ 开头会被自动高亮"],
        "children": []
      }
    ]
  },
  "tables": [
    { "id": "t1", "title": "表名", "subtitle": "可选", "columns": ["列1","列2"], "rows": [["a","b"]], "note": "可选" }
  ],
  "comparisons": [
    { "id": "c1", "title": "易混对比表名", "columns": ["对比项","A","B"], "rows": [["区别1","x","y"]], "tip": "记忆口诀（可选）" }
  ],
  "flashcards": [
    { "id": "fc1", "nodeId": "对应节点ID", "category": "批注纠错/高频考点/易错", "front": "问题", "back": "答案", "code": "可选代码" }
  ],
  "quiz": [
    { "id": "q1", "nodeId": "对应节点ID", "type": "single", "tag": "高频考点", "question": "题干", "options": ["A","B","C","D"], "answer": 0, "explanation": "解析" },
    { "id": "q2", "nodeId": "对应节点ID", "type": "judge", "tag": "易错", "question": "判断题题干", "answer": true, "explanation": "解析" }
  ]
}

要求：
1. 完整保留讲义里的概念、语法/公式、例题和我的手写批注；如果手写批注或印刷内容有误，必须用 badge="fix" 和 "⚠" 明确纠错。
2. 所有 id 在包内唯一；单选 answer 是 0~3 的索引；判断 answer 是 true/false。
3. 至少生成 6~10 张 flashcards 和 6~10 道 quiz 覆盖高频考点与易错点；有易混概念时务必补到 comparisons。`;

let state = loadState();
let currentTab = 'home';
let mapMode = 'tree'; // 'tree' | 'outline'
let ptsScope = 'cur';
let ptsFilter = 'all';
let pracMode = 'flash'; // 'flash' | 'quiz' | 'wrong'
let pracScope = 'cur';
let pracFlashFilter = 'all'; // 'all' | 'todo' | 'important'
let flashSession = { queue: [], index: 0, flipped: false, keySig: '' };
let quizSession = { items: [], index: 0, selected: null, score: 0, finished: false, keySig: '' };
let deferredInstallPrompt = null;
let toastTimer = null;

const $ = (id) => document.getElementById(id);

const mindmap = new MindMapController({
  viewport: $('mm-viewport'),
  stage: $('mm-stage'),
  linksEl: $('mm-links'),
  nodesEl: $('mm-nodes'),
  onSelect: (nodeId) => openDetail(nodeId, true),
});

const study = createStudyUI({
  state: () => state, persist, navigate: switchTab, tab: () => currentTab,
  notify: showToast, importPack: openImportModal, locate: jumpToPackNode,
  wrong() { pracMode = 'wrong'; pracScope = 'all'; quizSession.keySig = ''; switchTab('practice'); },
});
const recall = createRecall(mindmap, {
  closeDetail,
  assess(node, rate) { review(state, getActivePack(), 'node', node, rate, elapsed()); persist(); },
});

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2300);
}

function copyText(text, msg = '已复制到剪贴板') {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => showToast(msg)).catch(() => fallbackCopy(text, msg));
  } else {
    fallbackCopy(text, msg);
  }
}

function fallbackCopy(text, msg) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); showToast(msg); } catch { showToast('复制失败，请手动复制'); }
  ta.remove();
}

async function downloadFile(filename, content, mime = 'application/json') {
  if (window.Capacitor?.isNativePlatform?.()) {
    try {
      const result = await window.Capacitor.nativePromise('StudyExport', 'save', { filename, content, mime });
      showToast(result.saved ? '文件已保存' : '已取消保存');
    } catch {
      showToast('文件保存失败，请检查存储空间或更换位置');
    }
    return;
  }
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 500);
  showToast('已请求下载，请检查下载列表');
}

function getActivePack() {
  return state.packs.find((p) => p.id === state.activePackId) || state.packs[0] || null;
}

function getNodeMeta(packId, nodeId) {
  const k = itemKey(packId, nodeId);
  return {
    status: statusOf(state,k),
    starred: Boolean(state.stars[k]),
    hasNote: Boolean((state.notes[k] || '').trim()),
    note: state.notes[k] || '',
  };
}

function applyTheme() {
  const root = document.documentElement;
  if (state.theme === 'auto') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', state.theme);
  const icon = $('theme-icon');
  if (state.theme === 'dark') {
    icon.innerHTML = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
  } else {
    icon.innerHTML = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>';
  }
}

let noteTimer;
function flushNote() {
  if (noteTimer) persist();
}

function persist(next = state) {
  clearTimeout(noteTimer);
  noteTimer = null;
  const saved = saveState(next);
  if (saved) state = next;
  if (saved || next === state) $('save-warning').hidden = saved;
  if (!saved) showToast(next === state ? '保存失败，请先导出备份' : '无法保存，操作未生效。请检查可用空间');
  updateBadges();
  return saved;
}

function replaceLibrary(next) {
  recall.exit();
  next.wrongBook = [...scopedWrongKeys(next, true)];
  if (!persist(next)) return false;
  flashSession = { queue: [], keySig: '' };
  quizSession = { items: [], keySig: '' };
  $('practice-body').replaceChildren();
  $('paper-view').replaceChildren();
  $('map-search').value = '';
  $('map-search-clear').classList.add('hidden');
  $('btn-map-imp').classList.remove('active');
  mindmap.searchTerm = '';
  mindmap.importantOnly = false;
  closeDetail();
  updateHeader();
  const pack = getActivePack();
  if (pack) mindmap.setPack(pack, (nid) => getNodeMeta(pack.id, nid));
  else {
    mindmap.clear();
    $('outline-content').replaceChildren();
    $('detail-body').replaceChildren();
    switchTab('home');
  }
  return true;
}

function updateHeader() {
  const pack = getActivePack();
  if (!pack) {
    $('btn-map-tables').classList.add('hidden');
    $('header-title').textContent = '智图复习+';
    $('header-sub').textContent = '请先导入一个知识包';
    return;
  }
  if (currentTab === 'home') {
    $('header-title').textContent = '智图复习+';
    $('header-sub').textContent = new Date().toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'});
    return;
  }
  $('header-title').textContent = pack.title;
  $('header-sub').textContent = subject(pack) || pack.description || '离线可用 · 点击导图查看详情';
  $('btn-map-tables').classList.toggle('hidden', !(pack.tables && pack.tables.length));
}

function updateBadges() {
  const wrongCount = state.wrongBook.length;
  const dot = $('nav-wrong-dot');
  if (wrongCount > 0) {
    dot.textContent = wrongCount > 99 ? '99+' : String(wrongCount);
    dot.classList.remove('hidden');
  } else {
    dot.classList.add('hidden');
  }
  const count = pracScope === 'all' ? wrongCount : scopedWrongKeys(state, false).size;
  $('wrong-count-pill').textContent = count ? `(${count})` : '';
}

function switchTab(tab) {
  if (!state.packs.length && ['map','practice','paper','points'].includes(tab)) {
    showToast('请先导入学习资料');
    tab = 'home';
  }
  recall.exit();
  currentTab = tab;
  updateHeader();
  document.querySelectorAll('.tab-view').forEach((el) => el.classList.remove('active'));
  $(`view-${tab}`).classList.add('active');
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === ({points:'map',paper:'practice'}[tab] || tab));
  });

  if (tab === 'home') study.dashboard();
  if (tab === 'paper') study.openPaper();
  if (tab === 'library') renderLibrary();
  if (tab === 'map') {
    if (mapMode === 'tree') {
      mindmap.render();
      requestAnimationFrame(() => mindmap.fit(true));
    } else {
      renderOutline();
    }
  }
  if (tab === 'points') renderPoints();
  if (tab === 'practice') {
    if (pracFlashFilter === 'todo') flashSession.keySig = '';
    renderPractice();
  }
  if (tab === 'progress') renderProgress();
}

function setActivePack(packId, jumpToMap = true) {
  const target = state.packs.find((p) => p.id === packId);
  if (!target) return;
  state.activePackId = target.id;
  persist();
  updateHeader();
  mindmap.setPack(target, (nid) => getNodeMeta(target.id, nid));
  renderOutline();
  if (jumpToMap) {
    switchTab('map');
    openDetail(target.root.id, false);
  }
}

function jumpToPackNode(packId, nodeId) {
  const target = state.packs.find((p) => p.id === packId);
  if (!target) return;
  if (state.activePackId !== packId) {
    state.activePackId = target.id;
    persist();
    updateHeader();
    mindmap.setPack(target, (nid) => getNodeMeta(target.id, nid));
  }
  mapMode = 'tree';
  updateMapModeUI();
  switchTab('map');
  requestAnimationFrame(() => {
    mindmap.focusNode(nodeId);
    openDetail(nodeId, true);
  });
}

// --- Tab 1: Library ---
function calcPackStats(pack) {
  const nodes = flattenNodes(pack.root);
  let mastered = 0;
  let review = 0;
  let fixCount = 0;
  let examCount = 0;
  nodes.forEach(({ node }) => {
    const k = itemKey(pack.id, node.id);
    if (statusOf(state,k) === 'mastered') mastered += 1;
    if (statusOf(state,k) === 'review') review += 1;
    if (node.badge === 'fix') fixCount += 1;
    if (node.badge === 'exam') examCount += 1;
  });
  return {
    total: nodes.length,
    mastered,
    review,
    fixCount,
    examCount,
    pct: nodes.length ? Math.round((mastered / nodes.length) * 100) : 0,
    cards: (pack.flashcards || []).length,
    quiz: (pack.quiz || []).length,
  };
}

function renderLibrary() {
  const box = $('library-list');
  if (!state.packs.length) {
    box.innerHTML = '<div class="empty-state">还没有知识包，点击上方「导入新大纲」开始吧~</div>';
    return;
  }
  box.innerHTML = state.packs.map((pack) => {
    const st = calcPackStats(pack);
    const isCur = pack.id === state.activePackId;
    return `
      <div class="pack-card ${isCur ? 'current' : ''}">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
          <div style="min-width:0;">
            <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
              <h3 style="margin:0; font-size:15px; font-weight:700;">${escapeHtml(pack.title)}</h3>
              ${isCur ? '<span class="badge badge-note">当前</span>' : ''}
            </div>
            <div class="small muted" style="margin-top:3px;">${subject(pack) ? escapeHtml(subject(pack)) + ' · ' : ''}更新于 ${escapeHtml(pack.updatedAt || '')}</div>
          </div>
          <span class="small" style="font-weight:700; color:var(--primary); white-space:nowrap;">${st.pct}%</span>
        </div>
        ${pack.description ? `<p class="small muted" style="margin:0; line-height:1.45;">${escapeHtml(pack.description)}</p>` : ''}
        <div class="progress-track"><div class="progress-fill" style="width:${st.pct}%"></div></div>
        <div style="display:flex; flex-wrap:wrap; gap:6px;" class="small">
          <span class="badge badge-fix">易错 ${st.fixCount}</span>
          <span class="badge badge-exam">考点 ${st.examCount}</span>
          <span class="badge badge-note">闪卡 ${st.cards}</span>
          <span class="badge badge-example">题库 ${st.quiz}</span>
          <span class="muted" style="margin-left:auto;">${st.mastered}/${st.total} 已掌握</span>
        </div>
        <div style="display:flex; flex-wrap:wrap; gap:6px; padding-top:4px;">
          <button class="btn btn-sm btn-primary" data-act="open" data-id="${escapeHtml(pack.id)}">打开导图</button>
          <button class="btn btn-sm" data-act="points" data-id="${escapeHtml(pack.id)}">看易错/考点</button>
          <button class="btn btn-sm" data-act="export" data-id="${escapeHtml(pack.id)}">导出 JSON</button>
          <button class="btn btn-sm btn-danger" data-act="delete" data-id="${escapeHtml(pack.id)}">删除</button>
        </div>
      </div>
    `;
  }).join('');

  box.querySelectorAll('button[data-act]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      const act = btn.dataset.act;
      const pack = state.packs.find((p) => p.id === id);
      if (!pack) return;
      if (act === 'open') setActivePack(id, true);
      if (act === 'points') {
        setActivePack(id, false);
        ptsScope = 'cur';
        switchTab('points');
      }
      if (act === 'export') {
        downloadFile(`${pack.id}.json`, JSON.stringify(pack, null, 2));
      }
      if (act === 'delete') {
        if (state.paper?.items.some(x => x.pack === id)) return showToast('请先提交包含此章节的模拟考试');
        if (!confirm(`删除「${pack.title}」及其笔记、星标、错题和学习进度？此操作无法撤销。`)) return;
        if (!replaceLibrary(removePack(state, id))) return;
        renderLibrary();
        showToast('已删除知识包');
      }
    });
  });
}

// --- Tab 2: Mind Map & Detail ---
function updateMapModeUI() {
  const isTree = mapMode === 'tree';
  $('mm-viewport').classList.toggle('hidden', !isTree);
  $('outline-container').classList.toggle('hidden', isTree);
  $('btn-map-mode').textContent = isTree ? '大纲模式' : '导图模式';
  $('btn-map-core').classList.toggle('hidden', !isTree);
  $('btn-map-expand').classList.toggle('hidden', !isTree);
  if (!isTree) renderOutline();
  else {
    mindmap.render();
    requestAnimationFrame(() => mindmap.fit(true));
  }
}

function renderOutline() {
  const pack = getActivePack();
  const box = $('outline-content');
  if (!pack) {
    box.innerHTML = '<div class="empty-state">暂无内容</div>';
    return;
  }
  const build = (node, depth) => {
    const meta = getNodeMeta(pack.id, node.id);
    const badge = node.badge && node.badgeLabel ? `<span class="badge ${badgeClass(node.badge)}">${escapeHtml(node.badgeLabel)}</span>` : '';
    const statusTag = meta.status === 'mastered'
      ? '<span class="badge badge-status-mastered">已掌握</span>'
      : meta.status === 'review' ? '<span class="badge badge-status-review">待复习</span>' : '';
    return `
      <div class="${depth === 0 ? '' : 'outline-branch'}">
        <div class="outline-row" data-oid="${escapeHtml(node.id)}">
          <div style="display:flex; flex-wrap:wrap; align-items:center; gap:6px;">
            <span style="font-weight:${depth <= 1 ? 700 : 600}; font-size:${depth === 0 ? 16 : depth === 1 ? 14 : 13}px;">${escapeHtml(node.title)}</span>
            ${badge}
            ${statusTag}
            ${meta.starred ? '<span style="color:var(--star)">★</span>' : ''}
          </div>
          ${node.subtitle ? `<div class="small muted" style="margin-top:2px;">${escapeHtml(node.subtitle)}</div>` : ''}
          ${node.syntax ? `<pre class="code-block" style="margin-top:6px;">${escapeHtml(node.syntax)}</pre>` : ''}
          ${node.points?.length ? `<ul class="small muted" style="margin:6px 0 0; padding-left:18px; line-height:1.5;">${node.points.map((p) => `<li style="${p.startsWith('⚠') ? 'color:var(--fix); font-weight:600;' : ''}">${escapeHtml(p)}</li>`).join('')}</ul>` : ''}
        </div>
        ${(node.children || []).map((ch) => build(ch, depth + 1)).join('')}
      </div>
    `;
  };
  box.innerHTML = build(pack.root, 0);
  box.querySelectorAll('.outline-row').forEach((row) => {
    row.addEventListener('click', () => openDetail(row.dataset.oid, true));
  });
}

function openDetail(nodeId, openSheetOnMobile = true) {
  const pack = getActivePack();
  if (!pack) return;
  const info = mindmap.nodeMap.get(nodeId);
  if (!info) return;
  const { node } = info;
  const meta = getNodeMeta(pack.id, nodeId);
  const crumbs = mindmap.getBreadcrumb(nodeId);

  const body = $('detail-body');
  body.innerHTML = `
    <div class="small muted" style="line-height:1.45;">${crumbs.map(escapeHtml).join(' › ')}</div>
    <div>
      <div style="display:flex; flex-wrap:wrap; align-items:flex-start; justify-content:space-between; gap:8px;">
        <h3 style="margin:0; font-size:16px; font-weight:800; line-height:1.35; flex:1;">${escapeHtml(node.title)}</h3>
        <button id="btn-node-star" class="icon-btn" title="收藏星标" style="color:${meta.starred ? 'var(--star)' : 'var(--text-muted)'}; font-size:18px;">
          ${meta.starred ? '★' : '☆'}
        </button>
      </div>
      <div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:6px;">
        ${node.badge && node.badgeLabel ? `<span class="badge ${badgeClass(node.badge)}">${escapeHtml(node.badgeLabel)}</span>` : ''}
        ${node.subtitle ? `<span class="small muted">${escapeHtml(node.subtitle)}</span>` : ''}
      </div>
    </div>

    <div>
      <div class="small muted" style="font-weight:700; margin-bottom:6px;">${state.nodeStatus[itemKey(pack.id,nodeId)]?'手动固定':'自动判断'} · 掌握状态</div>
      <div class="status-seg">
        <button data-st="auto" class="${state.nodeStatus[itemKey(pack.id,nodeId)]?'':'active-mastered'}">恢复自动</button>
        <button data-st="unseen" class="${meta.status === 'unseen' ? 'active-unseen' : ''}">未学</button>
        <button data-st="review" class="${meta.status === 'review' ? 'active-review' : ''}">待复习</button>
        <button data-st="mastered" class="${meta.status === 'mastered' ? 'active-mastered' : ''}">已掌握</button>
      </div>
    </div>

    ${node.children?.length?'<button id="branch-recall" class="btn">背诵这个分支</button>':''}
    ${node.syntax ? `
      <div>
        <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:6px;">
          <span class="small muted" style="font-weight:700;">语法 / 代码 / 公式</span>
          <button id="btn-copy-syntax" class="btn btn-sm">复制</button>
        </div>
        <pre class="code-block">${escapeHtml(node.syntax)}</pre>
      </div>` : ''}

    ${node.points?.length ? `
      <div style="display:flex; flex-direction:column; gap:7px;">
        <div class="small muted" style="font-weight:700;">核心要点</div>
        ${node.points.map((p) => p.startsWith('⚠')
          ? `<div class="warn-box">${escapeHtml(p)}</div>`
          : `<div style="font-size:13px; line-height:1.55; padding-left:10px; border-left:2px solid var(--border);">${escapeHtml(p)}</div>`
        ).join('')}
      </div>` : ''}

    <div>
      <div class="small muted" style="font-weight:700; margin-bottom:6px;">我的备注（自动保存）</div>
      <textarea id="node-note-input" class="textarea" rows="3" placeholder="记录自己的理解、口诀或容易踩坑的地方…">${escapeHtml(meta.note)}</textarea>
    </div>

    ${node.children?.length ? `
      <div style="display:flex; flex-direction:column; gap:6px; padding-top:8px; border-top:1px solid var(--border);">
        <div class="small muted" style="font-weight:700;">下属知识点（${node.children.length}）</div>
        ${node.children.map((ch) => `
          <button class="btn" data-jump="${escapeHtml(ch.id)}" style="justify-content:space-between; font-weight:600;">
            <span style="overflow:hidden; text-overflow:ellipsis;">${escapeHtml(ch.title)}</span>
            <span class="muted">→</span>
          </button>
        `).join('')}
      </div>` : ''}
  `;

  const k = itemKey(pack.id, nodeId);
  if ($('branch-recall')) $('branch-recall').onclick=()=>recall.start(node);
  $('btn-node-star').addEventListener('click', () => {
    if (state.stars[k]) delete state.stars[k];
    else state.stars[k] = true;
    const saved = persist();
    mindmap.render();
    if (mapMode === 'outline') renderOutline();
    openDetail(nodeId, false);
    if (saved) showToast(state.stars[k] ? '已加入星标收藏 ★' : '已取消星标');
  });

  body.querySelectorAll('.status-seg button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const st = btn.dataset.st;
      if (st === 'auto') delete state.nodeStatus[k];
      else state.nodeStatus[k] = st;
      persist();
      mindmap.render();
      if (mapMode === 'outline') renderOutline();
      openDetail(nodeId, false);
    });
  });

  if (node.syntax && $('btn-copy-syntax')) {
    $('btn-copy-syntax').addEventListener('click', () => copyText(node.syntax));
  }

  $('node-note-input').addEventListener('input', (e) => {
    const val = e.target.value;
    const hadNote = Boolean(state.notes[k]);
    if (val.trim()) state.notes[k] = val;
    else delete state.notes[k];
    clearTimeout(noteTimer);
    noteTimer = setTimeout(flushNote, 300);
    if (hadNote !== Boolean(state.notes[k])) mindmap.render();
  });
  $('node-note-input').addEventListener('blur', flushNote);

  body.querySelectorAll('button[data-jump]').forEach((btn) => {
    btn.addEventListener('click', () => {
      mindmap.focusNode(btn.dataset.jump);
      openDetail(btn.dataset.jump, true);
    });
  });

  const isDesktop = window.innerWidth >= 1024;
  if (isDesktop || openSheetOnMobile) {
    $('detail-sheet').classList.add('open');
    if (!isDesktop) $('detail-backdrop').classList.add('open');
  }
}

function closeDetail() {
  $('detail-sheet').classList.remove('open');
  $('detail-backdrop').classList.remove('open');
}

// --- Tab 3: Points & Errors ---
function renderTablesMarkup(tables) {
  if (!tables || !tables.length) return '';
  return tables.map((t) => `
    <div class="card" style="display:flex; flex-direction:column; gap:8px;">
      <div>
        <div style="font-weight:700; font-size:14px;">${escapeHtml(t.title)}</div>
        ${t.subtitle ? `<div class="small muted">${escapeHtml(t.subtitle)}</div>` : ''}
      </div>
      <div class="tbl-wrap">
        <table class="data-tbl">
          <thead><tr>${t.columns.map((c) => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead>
          <tbody>${t.rows.map((r) => `<tr>${r.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`).join('')}</tbody>
        </table>
      </div>
      ${t.note ? `<div class="small muted">${escapeHtml(t.note)}</div>` : ''}
      ${t.tip ? `<div class="tip-box">${escapeHtml(t.tip)}</div>` : ''}
    </div>
  `).join('');
}

function renderPoints() {
  $('pts-scope-cur').classList.toggle('active', ptsScope === 'cur');
  $('pts-scope-all').classList.toggle('active', ptsScope === 'all');

  const filters = [
    ['all', '全部标注'],
    ['fix', '纠错 / 易错'],
    ['exam', '高频考点'],
    ['note', '手写笔记'],
    ['example', '例题'],
    ['star', '★ 星标'],
    ['review', '待复习'],
  ];
  $('pts-filters').innerHTML = filters.map(([id, label]) => `
    <button class="chip ${id === 'fix' ? 'chip-fix' : id === 'exam' ? 'chip-exam' : ''} ${ptsFilter === id ? 'active' : ''}" data-pf="${id}">${label}</button>
  `).join('');
  $('pts-filters').querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('click', () => { ptsFilter = btn.dataset.pf; renderPoints(); });
  });

  const targetPacks = ptsScope === 'all' ? state.packs : (getActivePack() ? [getActivePack()] : []);
  const items = [];
  const comparisons = [];
  const tables = [];

  targetPacks.forEach((pack) => {
    flattenNodes(pack.root).forEach(({ node, path }) => {
      const meta = getNodeMeta(pack.id, node.id);
      const match =
        (ptsFilter === 'all' && (node.badge || meta.starred || meta.status === 'review')) ||
        (ptsFilter === node.badge) ||
        (ptsFilter === 'star' && meta.starred) ||
        (ptsFilter === 'review' && meta.status === 'review');
      if (match) items.push({ pack, node, path, meta });
    });
    (pack.comparisons || []).forEach((c) => comparisons.push({ ...c, title: ptsScope === 'all' ? `[${pack.title}] ${c.title}` : c.title }));
    (pack.tables || []).forEach((t) => tables.push({ ...t, title: ptsScope === 'all' ? `[${pack.title}] ${t.title}` : t.title }));
  });

  // Sort fixes first when showing all
  const order = { fix: 0, exam: 1, note: 2, example: 3 };
  items.sort((a, b) => (order[a.node.badge] ?? 9) - (order[b.node.badge] ?? 9));

  const listEl = $('pts-list');
  if (!items.length) {
    listEl.innerHTML = '<div class="card empty-state">当前筛选下还没有知识点哦~</div>';
  } else {
    listEl.innerHTML = items.map(({ pack, node, path, meta }) => `
      <div class="card" style="display:flex; flex-direction:column; gap:8px;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
          <div style="min-width:0;">
            <div style="display:flex; flex-wrap:wrap; align-items:center; gap:6px;">
              ${node.badge && node.badgeLabel ? `<span class="badge ${badgeClass(node.badge)}">${escapeHtml(node.badgeLabel)}</span>` : ''}
              <span style="font-weight:700; font-size:14px;">${escapeHtml(node.title)}</span>
              ${meta.starred ? '<span style="color:var(--star)">★</span>' : ''}
            </div>
            <div class="small muted" style="margin-top:3px;">${ptsScope === 'all' ? `[${escapeHtml(pack.title)}] ` : ''}${escapeHtml(path.slice(1, -1).join(' › '))}</div>
          </div>
          <button class="btn btn-sm" data-loc-pack="${escapeHtml(pack.id)}" data-loc-node="${escapeHtml(node.id)}">定位</button>
        </div>
        ${node.syntax ? `<pre class="code-block">${escapeHtml(node.syntax)}</pre>` : ''}
        ${node.points?.length ? node.points.map((p) => p.startsWith('⚠')
          ? `<div class="warn-box">${escapeHtml(p)}</div>`
          : `<div class="small" style="line-height:1.5;">• ${escapeHtml(p)}</div>`
        ).join('') : ''}
        ${meta.note ? `<div class="tip-box"><strong>我的备注：</strong>${escapeHtml(meta.note)}</div>` : ''}
      </div>
    `).join('');

    listEl.querySelectorAll('button[data-loc-node]').forEach((btn) => {
      btn.addEventListener('click', () => jumpToPackNode(btn.dataset.locPack, btn.dataset.locNode));
    });
  }

  $('pts-comparisons').innerHTML = comparisons.length
    ? `<h3 class="card-title" style="font-size:14px; margin-top:4px;">易混对比速查表</h3>${renderTablesMarkup(comparisons)}`
    : '';
  $('pts-tables').innerHTML = tables.length
    ? `<h3 class="card-title" style="font-size:14px; margin-top:4px;">参考示例数据表</h3>${renderTablesMarkup(tables)}`
    : '';
}

// --- Tab 4: Practice (Flashcards / Quiz / Wrong Book) ---
function getScopedPacksForPractice() {
  return pracScope === 'all' ? state.packs : (getActivePack() ? [getActivePack()] : []);
}

function renderPractice() {
  $('open-paper').textContent = state.paper ? '继续模拟考试' : '模拟考试';
  updateBadges();
  $('prac-tab-flash').classList.toggle('active', pracMode === 'flash');
  $('prac-tab-quiz').classList.toggle('active', pracMode === 'quiz');
  $('prac-tab-wrong').classList.toggle('active', pracMode === 'wrong');
  $('prac-scope-cur').classList.toggle('active', pracScope === 'cur');
  $('prac-scope-all').classList.toggle('active', pracScope === 'all');

  const extra = $('prac-extra-filter');
  if (pracMode === 'flash') {
    extra.innerHTML = `
      <button class="chip ${pracFlashFilter === 'all' ? 'active' : ''}" data-ff="all">全部</button>
      <button class="chip chip-exam ${pracFlashFilter === 'todo' ? 'active' : ''}" data-ff="todo">未掌握</button>
      <button class="chip chip-fix ${pracFlashFilter === 'important' ? 'active' : ''}" data-ff="important">易错/考点</button>
    `;
    extra.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => { pracFlashFilter = btn.dataset.ff; flashSession.keySig = ''; renderPractice(); });
    });
    renderFlashcards();
  } else if (pracMode === 'quiz') {
    extra.innerHTML = `<button class="btn btn-sm" id="btn-quiz-restart">重来一轮</button>`;
    $('btn-quiz-restart').addEventListener('click', () => { quizSession.keySig = ''; renderPractice(); });
    renderQuiz(false);
  } else {
    const keys = scopedWrongKeys(state, pracScope === 'all');
    const scope = pracScope === 'all' ? '全部书库' : '本章';
    extra.innerHTML = keys.size ? `<button class="btn btn-sm btn-danger" id="btn-clear-wrong">清空${scope}错题</button>` : '';
    if ($('btn-clear-wrong')) {
      $('btn-clear-wrong').addEventListener('click', () => {
        if (!confirm(`确定清空${scope}的 ${keys.size} 道错题吗？`)) return;
        if (!persist({ ...state, wrongBook: state.wrongBook.filter((key) => !keys.has(key)) })) return;
        quizSession.keySig = '';
        renderPractice();
      });
    }
    renderQuiz(true);
  }
}

function renderFlashcards() {
  const sig = `${pracScope}|${state.activePackId}|${pracFlashFilter}`;
  if (flashSession.keySig !== sig) {
    const list = [];
    getScopedPacksForPractice().forEach((pack) => {
      (pack.flashcards || []).forEach((fc) => {
        const k = itemKey(pack.id, fc.id);
        const st = state.flashStatus[k];
        if (pracFlashFilter === 'todo' && st === 'mastered') return;
        if (pracFlashFilter === 'important' && !/纠错|易错|考点|必背/.test(fc.category || '')) return;
        list.push({ pack, fc, key: k });
      });
    });
    flashSession = { queue: list, index: 0, flipped: false, keySig: sig };
  }

  const body = $('practice-body');
  if (!flashSession.queue.length) {
    body.innerHTML = '<div class="card empty-state">当前筛选下没有翻卡啦，可以切到「全部」或导入新知识包~</div>';
    return;
  }

  const item = flashSession.queue[flashSession.index % flashSession.queue.length];
  resetTimer();
  const st = state.flashStatus[item.key];

  body.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center;" class="small muted">
      <span>第 ${flashSession.index + 1} / ${flashSession.queue.length} 张 · ${escapeHtml(item.pack.title)}</span>
      <span>${st === 'mastered' ? '✅ 已掌握' : st === 'fuzzy' ? '🟡 模糊' : ''}</span>
    </div>
    <div class="progress-track"><div class="progress-fill" style="width:${Math.round(((flashSession.index + 1) / flashSession.queue.length) * 100)}%"></div></div>

    <div class="flash-stage" id="flash-stage">
      <div class="flash-card ${flashSession.flipped ? 'flipped' : ''}" id="flash-card">
        <div class="flash-face">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <span class="badge ${/纠错|易错/.test(item.fc.category || '') ? 'badge-fix' : 'badge-exam'}">${escapeHtml(item.fc.category || '知识点')}</span>
            <span class="small soft">正面 · 题目</span>
          </div>
          <div class="flash-q">${escapeHtml(item.fc.front)}</div>
          <div class="small muted" style="text-align:center;">轻点卡片翻面查看答案 ↻</div>
        </div>
        <div class="flash-face flash-back">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <span class="badge badge-example">答案解析</span>
            <span class="small soft">背面 · 点击翻回</span>
          </div>
          <div style="font-size:14.5px; line-height:1.6; white-space:pre-wrap; margin:auto 0;">${escapeHtml(item.fc.back)}</div>
          ${item.fc.code ? `<pre class="code-block">${escapeHtml(item.fc.code)}</pre>` : ''}
        </div>
      </div>
    </div>

    <div style="display:grid; grid-template-columns:repeat(3,1fr); gap:8px;">
      <button class="btn btn-danger" data-rate="again">再看一遍</button>
      <button class="btn" style="border-color:var(--exam-border); color:var(--exam); background:var(--exam-soft);" data-rate="fuzzy">有点模糊</button>
      <button class="btn" style="border-color:var(--example-border); color:var(--example); background:var(--example-soft);" data-rate="mastered">掌握了</button>
    </div>
    ${item.fc.nodeId ? `<button class="btn btn-sm" id="btn-fc-locate" style="align-self:center;">在导图中定位该知识点 →</button>` : ''}
  `;

  $('flash-stage').addEventListener('click', () => {
    flashSession.flipped = !flashSession.flipped;
    $('flash-card').classList.toggle('flipped', flashSession.flipped);
  });

  body.querySelectorAll('button[data-rate]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rate = btn.dataset.rate;
      review(state,item.pack,'card',item.fc,rate,elapsed());
      persist();
      if (rate === 'again') {
        flashSession.queue.push(item);
      }
      flashSession.index += 1;
      flashSession.flipped = false;
      if (flashSession.index >= flashSession.queue.length) {
        showToast('太棒了！这一轮闪卡刷完啦~');
        flashSession.keySig = '';
      }
      renderFlashcards();
    });
  });

  if ($('btn-fc-locate')) {
    $('btn-fc-locate').addEventListener('click', () => jumpToPackNode(item.pack.id, item.fc.nodeId));
  }
}

function renderQuiz(wrongOnly) {
  const sig = `${wrongOnly ? 'wrong' : 'quiz'}|${pracScope}|${state.activePackId}|${wrongOnly ? state.wrongBook.length : 0}`;
  if (quizSession.keySig !== sig) {
    const items = [];
    getScopedPacksForPractice().forEach((pack) => {
      (pack.quiz || []).forEach((q) => {
        const key = itemKey(pack.id, q.id);
        if (wrongOnly && !state.wrongBook.includes(key)) return;
        items.push({ pack, q, key });
      });
    });
    if (wrongOnly) items.sort((a,b)=>priority(state,b.pack,b.q)-priority(state,a.pack,a.q));
    quizSession = { items, index: 0, selected: null, score: 0, finished: false, keySig: sig };
  }

  const body = $('practice-body');
  if (!quizSession.items.length) {
    body.innerHTML = wrongOnly
      ? (state.wrongBook.length
        ? '<div class="card empty-state">本章没有错题，切换到「全部书库」可查看其他章节的错题。</div>'
        : '<div class="card empty-state">🎉 错题本是空的！继续保持~</div>')
      : '<div class="card empty-state">当前章节暂无自测题，可以在“记忆翻卡”里复习，或导入带 quiz 字段的新知识包。</div>';
    return;
  }

  if (quizSession.finished) {
    const pct = Math.round((quizSession.score / quizSession.items.length) * 100);
    body.innerHTML = `
      <div class="card" style="text-align:center; padding:28px 18px; display:flex; flex-direction:column; gap:12px; align-items:center;">
        <div style="font-size:40px; font-weight:800; color:var(--primary);">${pct}%</div>
        <div style="font-size:15px; font-weight:700;">本轮完成：答对 ${quizSession.score} / ${quizSession.items.length} 题</div>
        <div class="small muted">${wrongOnly ? '答对的错题已为你保留或可手动移出错题本。' : '答错的题目已自动加入「错题本」，考前重点重刷！'}</div>
        <button class="btn btn-primary" id="btn-quiz-again">再刷一轮</button>
      </div>
    `;
    $('btn-quiz-again').addEventListener('click', () => { quizSession.keySig = ''; renderQuiz(wrongOnly); });
    return;
  }

  resetTimer();
  const { pack, q, key } = quizSession.items[quizSession.index];
  const answered = quizSession.selected !== null;
  const options = q.type === 'judge' ? ['正确（✓）', '错误（×）'] : (q.options || []);
  const correctIdx = q.type === 'judge' ? (q.answer ? 0 : 1) : q.answer;
  const isRight = answered && quizSession.selected === correctIdx;

  body.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center;" class="small muted">
      <span>第 ${quizSession.index + 1} / ${quizSession.items.length} 题 · ${escapeHtml(pack.title)}</span>
      <span class="badge ${/纠错|易错/.test(q.tag || '') ? 'badge-fix' : 'badge-exam'}">${escapeHtml(q.tag || (q.type === 'judge' ? '判断' : '单选'))}</span>
    </div>
    <div class="progress-track"><div class="progress-fill" style="width:${Math.round(((quizSession.index + 1) / quizSession.items.length) * 100)}%"></div></div>

    <div class="card" style="display:flex; flex-direction:column; gap:12px;">
      <div style="font-size:15px; font-weight:700; line-height:1.55;">${escapeHtml(q.question)}</div>
      <div style="display:flex; flex-direction:column; gap:8px;">
        ${options.map((opt, idx) => {
          let cls = 'quiz-opt';
          if (answered) {
            if (idx === correctIdx) cls += ' correct';
            else if (idx === quizSession.selected) cls += ' wrong';
          }
          const label = q.type === 'judge' ? (idx === 0 ? '对' : '错') : String.fromCharCode(65 + idx);
          return `<button class="${cls}" data-opt="${idx}" ${answered ? 'disabled' : ''}>
            <span class="quiz-key">${label}</span>
            <span>${escapeHtml(opt)}</span>
          </button>`;
        }).join('')}
      </div>

      ${answered ? `
        <div class="${isRight ? 'tip-box' : 'warn-box'}">
          <strong>${isRight ? '✅ 回答正确！' : '❌ 回答有误，已收入错题本。'}</strong>
          <div style="margin-top:4px;">${escapeHtml(q.explanation || '')}</div>
        </div>
        <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px;">
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            ${q.nodeId ? `<button class="btn btn-sm" id="btn-q-locate">定位导图</button>` : ''}
            ${wrongOnly && isRight ? `<button class="btn btn-sm" id="btn-q-remove">移出错题本</button>` : ''}
          </div>
          <button class="btn btn-primary" id="btn-q-next">${quizSession.index + 1 < quizSession.items.length ? '下一题 →' : '查看成绩'}</button>
        </div>
      ` : ''}
    </div>
  `;

  body.querySelectorAll('button[data-opt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const choice = Number(btn.dataset.opt);
      quizSession.selected = choice;
      if (choice === correctIdx) quizSession.score++;
      review(state,pack,'quiz',q,choice===correctIdx?'mastered':'again',elapsed());
      persist();
      renderQuiz(wrongOnly);
    });
  });

  if ($('btn-q-locate')) $('btn-q-locate').addEventListener('click', () => jumpToPackNode(pack.id, q.nodeId));
  if ($('btn-q-remove')) {
    $('btn-q-remove').addEventListener('click', () => {
      if (!persist({ ...state, wrongBook: state.wrongBook.filter((x) => x !== key) })) return;
      showToast('已移出错题本');
      quizSession.keySig = '';
      renderPractice();
    });
  }
  if ($('btn-q-next')) {
    $('btn-q-next').addEventListener('click', () => {
      if (quizSession.index + 1 < quizSession.items.length) {
        quizSession.index += 1;
        quizSession.selected = null;
      } else {
        quizSession.finished = true;
      }
      renderQuiz(wrongOnly);
    });
  }
}

// --- Tab 5: Progress ---
function renderProgress() {
  let totalNodes = 0;
  let mastered = 0;
  let review = 0;
  state.packs.forEach((p) => {
    const st = calcPackStats(p);
    totalNodes += st.total;
    mastered += st.mastered;
    review += st.review;
  });
  const starCount = Object.keys(state.stars).length;
  const acc = state.quizStats.answered
    ? `${Math.round((state.quizStats.correct / state.quizStats.answered) * 100)}%`
    : '—';

  $('progress-stats').innerHTML = `
    <div class="stat-card"><div class="stat-num" style="color:var(--example)">${mastered}</div><div class="stat-label">已掌握节点（共 ${totalNodes}）</div></div>
    <div class="stat-card"><div class="stat-num" style="color:var(--exam)">${review}</div><div class="stat-label">待复习节点</div></div>
    <div class="stat-card"><div class="stat-num" style="color:var(--star)">${starCount}</div><div class="stat-label">星标收藏</div></div>
    <div class="stat-card"><div class="stat-num" style="color:var(--primary)">${acc}</div><div class="stat-label">累计正确率（${state.quizStats.answered}题）</div></div>
  `;

  $('progress-packs').innerHTML = state.packs.map((p) => {
    const st = calcPackStats(p);
    const score = state.scores[itemKey(p.id,'score')];
    return `
      <div>
        <div style="display:flex; justify-content:space-between; font-size:13px; margin-bottom:4px;">
          <span style="font-weight:600;">${escapeHtml(p.title)}</span>
          <span class="muted">${st.mastered}/${st.total}（${st.pct}%）</span>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${st.pct}%"></div></div>
        <div class="muted small">${score?'答对 '+score.correct+' / '+score.answered+' 题':'暂未答题'}</div>
      </div>
    `;
  }).join('') || '<div class="small muted">暂无章节</div>';

  const savedEntries = [];
  state.packs.forEach((pack) => {
    flattenNodes(pack.root).forEach(({ node }) => {
      const meta = getNodeMeta(pack.id, node.id);
      if (meta.starred || meta.hasNote) savedEntries.push({ pack, node, meta });
    });
  });

  const notesEl = $('progress-notes');
  if (!savedEntries.length) {
    notesEl.innerHTML = '<div class="small muted">还没有星标或个人备注。点开导图任意节点就能收藏和写备注~</div>';
  } else {
    notesEl.innerHTML = savedEntries.map(({ pack, node, meta }) => `
      <div style="border:1px solid var(--border); border-radius:10px; padding:10px 12px; display:flex; flex-direction:column; gap:5px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <div style="font-size:13px; font-weight:700;">${meta.starred ? '<span style="color:var(--star)">★ </span>' : ''}${escapeHtml(node.title)}</div>
          <button class="btn btn-sm" data-pn-pack="${escapeHtml(pack.id)}" data-pn-node="${escapeHtml(node.id)}">跳转</button>
        </div>
        <div class="small soft">${escapeHtml(pack.title)}</div>
        ${meta.note ? `<div class="small" style="line-height:1.45;">${escapeHtml(meta.note)}</div>` : ''}
      </div>
    `).join('');
    notesEl.querySelectorAll('button[data-pn-node]').forEach((btn) => {
      btn.addEventListener('click', () => jumpToPackNode(btn.dataset.pnPack, btn.dataset.pnNode));
    });
  }
}

// --- Import & Tables Modals ---
function openImportModal() {
  $('import-file').value = '';
  $('import-file-name').textContent = '';
  $('import-text').value = '';
  $('import-title-override').value = '';
  $('import-modal').classList.add('open');
}
function closeImportModal() { $('import-modal').classList.remove('open'); }

function handleImportSubmit() {
  const raw = $('import-text').value;
  const titleOv = $('import-title-override').value;
  try {
    const result = parseImportPayload(raw, titleOv);
    if (result.kind === 'backup') {
      if (!confirm('合并备份？冲突时保留本机知识包、笔记和进度。错题取并集，旧版示例和旧版累计分不导入。')) return;
      if (!replaceLibrary(mergeBackupState(state, result.state))) return;
      applyTheme();
      closeImportModal();
      showToast('备份已合并恢复 ✅');
      switchTab('library');
      return;
    }
    const toAdd = result.kind === 'packs' ? result.packs : [result.pack];
    const packs = new Map(state.packs.map((p) => [p.id, p]));
    const conflicts = toAdd.filter((p) => packs.has(p.id));
    if (state.paper?.items.some(x => conflicts.some(p => p.id === x.pack))) return showToast('请先提交包含此章节的模拟考试');
    if (conflicts.length && !confirm(`将替换 ${conflicts.length} 个同 ID 知识包，保留相同 ID 的学习记录。继续吗？`)) return;
    for (const p of toAdd) {
      delete p.builtin;
      packs.set(p.id, p);
    }
    const last = toAdd[toAdd.length - 1];
    if (!replaceLibrary({ ...state, packs: [...packs.values()], activePackId: last.id })) return;
    closeImportModal();
    showToast(`已导入「${last.title}」🎉`);
    switchTab('map');
    openDetail(last.root.id, false);
  } catch (e) {
    showToast(e.message || '导入失败，请检查格式');
  }
}

function openTablesModal() {
  const pack = getActivePack();
  if (!pack || !pack.tables?.length) return;
  $('tables-modal-body').innerHTML = renderTablesMarkup(pack.tables);
  $('tables-modal').classList.add('open');
}

// --- Wiring ---
function bindUI() {
  window.addEventListener('pagehide', flushNote);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushNote();
  });
  $('retry-save').addEventListener('click', () => persist());
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  $('btn-header-import').addEventListener('click', openImportModal);
  $('btn-lib-import').addEventListener('click', openImportModal);
  $('btn-import-backup').addEventListener('click', openImportModal);
  $('btn-import-close').addEventListener('click', closeImportModal);
  $('btn-import-cancel').addEventListener('click', closeImportModal);
  $('import-modal').addEventListener('click', (e) => { if (e.target === $('import-modal')) closeImportModal(); });
  $('btn-import-confirm').addEventListener('click', handleImportSubmit);
  $('btn-copy-ai-prompt').addEventListener('click', () => {
    copyText(AI_PACK_PROMPT, '已复制 AI 提示词，连同新讲义发给 AI 即可~');
  });

  $('import-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    $('import-file-name').textContent = file.name;
    $('import-text').value = await file.text();
  });

  $('btn-theme-toggle').addEventListener('click', () => {
    const isDarkNow = state.theme === 'dark' || (state.theme === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    state.theme = isDarkNow ? 'light' : 'dark';
    applyTheme();
    persist();
  });

  $('open-paper').onclick=()=>switchTab('paper');
  $('recall-start').onclick=()=>recall.start(getActivePack().root);
  $('points-open').onclick=()=>switchTab('points');
  // Map toolbar
  $('map-search').addEventListener('input', (e) => {
    const v = e.target.value;
    $('map-search-clear').classList.toggle('hidden', !v);
    mindmap.setSearch(v);
  });
  $('map-search-clear').addEventListener('click', () => {
    $('map-search').value = '';
    $('map-search-clear').classList.add('hidden');
    mindmap.setSearch('');
  });
  $('btn-map-mode').addEventListener('click', () => {
    mapMode = mapMode === 'tree' ? 'outline' : 'tree';
    updateMapModeUI();
  });
  $('btn-map-imp').addEventListener('click', () => {
    const active = $('btn-map-imp').classList.toggle('active');
    mindmap.setImportantOnly(active);
  });
  $('btn-map-core').addEventListener('click', () => mindmap.expandToDepth(2));
  $('btn-map-expand').addEventListener('click', () => mindmap.expandAll());
  $('btn-map-tables').addEventListener('click', openTablesModal);
  $('btn-tables-close').addEventListener('click', () => $('tables-modal').classList.remove('open'));
  $('tables-modal').addEventListener('click', (e) => { if (e.target === $('tables-modal')) $('tables-modal').classList.remove('open'); });

  $('btn-zoom-in').addEventListener('click', () => mindmap.zoomBy(1.2));
  $('btn-zoom-out').addEventListener('click', () => mindmap.zoomBy(0.83));
  $('btn-zoom-fit').addEventListener('click', () => mindmap.fit());

  $('btn-detail-close').addEventListener('click', closeDetail);
  $('detail-backdrop').addEventListener('click', closeDetail);

  // Points scope
  $('pts-scope-cur').addEventListener('click', () => { ptsScope = 'cur'; renderPoints(); });
  $('pts-scope-all').addEventListener('click', () => { ptsScope = 'all'; renderPoints(); });

  // Practice controls
  $('prac-tab-flash').addEventListener('click', () => { pracMode = 'flash'; renderPractice(); });
  $('prac-tab-quiz').addEventListener('click', () => { pracMode = 'quiz'; renderPractice(); });
  $('prac-tab-wrong').addEventListener('click', () => { pracMode = 'wrong'; renderPractice(); });
  $('prac-scope-cur').addEventListener('click', () => { pracScope = 'cur'; renderPractice(); });
  $('prac-scope-all').addEventListener('click', () => { pracScope = 'all'; renderPractice(); });

  // Backup / Export
  $('btn-export-backup').addEventListener('click', () => {
    downloadFile(`studymap-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(buildBackupPayload(state), null, 2));
  });
  $('btn-export-md').addEventListener('click', () => {
    const pack = getActivePack();
    if (!pack) return;
    downloadFile(`${pack.id}.md`, packToMarkdown(pack), 'text/markdown');
  });

  // PWA Install Prompt (Android/Desktop Chrome)
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    $('btn-header-install').classList.remove('hidden');
  });
  $('btn-header-install').addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    $('btn-header-install').classList.add('hidden');
  });

  window.addEventListener('resize', () => {
    if (currentTab === 'map' && mapMode === 'tree') {
      if (window.innerWidth >= 1024) $('detail-backdrop').classList.remove('open');
      mindmap.render();
    }
  });
}

function init() {
  applyTheme();
  bindUI();
  persist();
  updateHeader();
  updateBadges();

  const pack = getActivePack();
  if (pack) {
    mindmap.setPack(pack, (nid) => getNodeMeta(pack.id, nid));
    if (window.innerWidth >= 1024) openDetail(pack.root.id, false);
  }
  switchTab('home');

  if ('serviceWorker' in navigator && !window.Capacitor?.isNativePlatform?.()) {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('SW registration failed:', err);
    });
  }
}

init();
