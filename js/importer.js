const BRANCH_COLORS = ['blue', 'teal', 'amber', 'violet', 'rose', 'emerald'];

function stripCodeFence(raw) {
  const trimmed = String(raw || '').trim();
  const fenceMatch = trimmed.match(/^```(?:json|JSON|md|markdown)?\s*\n([\s\S]*?)\n```$/);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

function slugId(prefix, text, idx) {
  const clean = String(text || '')
    .toLowerCase()
    .replace(/[^\w\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 20);
  return `${prefix}-${clean || idx}-${idx}`;
}

function detectBadge(text) {
  if (/(\[纠错\]|\[批注纠错\]|\[易错(?:考点)?\]|⚠|易错点|纠错)/.test(text)) {
    return { badge: 'fix', badgeLabel: text.includes('纠错') ? '批注纠错' : '易错' };
  }
  if (/(\[高频考点\]|\[必背(?:框架)?\]|\[考点\]|高频考点|必背)/.test(text)) {
    return { badge: 'exam', badgeLabel: text.includes('必背') ? '必背' : '考点' };
  }
  if (/(\[手写笔记\]|\[笔记\]|手写)/.test(text)) {
    return { badge: 'note', badgeLabel: '笔记' };
  }
  if (/(\[例题\]|\[例\d+\]|^例\s*\d+[：:])/.test(text)) {
    return { badge: 'example', badgeLabel: '例题' };
  }
  return {};
}

function normalizeNode(node, counter, depth = 0) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) throw new Error('导图节点格式有误');
  if (node.children != null && !Array.isArray(node.children)) throw new Error('子节点应为数组');
  counter.n += 1;
  const id = node.id ? String(node.id) : `n-${counter.n}`;
  if (counter.ids.has(id)) throw new Error('重复的节点 ID：' + id);
  counter.ids.add(id);
  const out = {
    id,
    title: String(node.title || '未命名节点').trim(),
  };
  if (node.subtitle) out.subtitle = String(node.subtitle).trim();
  if (node.branchColor) out.branchColor = String(node.branchColor);
  else if (depth === 1) out.branchColor = BRANCH_COLORS[(counter.b++) % BRANCH_COLORS.length];
  if (node.badge) out.badge = String(node.badge);
  if (node.badgeLabel) out.badgeLabel = String(node.badgeLabel);
  if (node.syntax) out.syntax = String(node.syntax);
  if (Array.isArray(node.points) && node.points.length) {
    out.points = node.points.map((p) => String(p));
  }
  if (Array.isArray(node.children) && node.children.length) {
    out.children = node.children.map((ch) => normalizeNode(ch, counter, depth + 1));
  }
  return out;
}

function checkIds(items, name) {
  const ids = new Set();
  for (const item of items) {
    if (!item?.id || !String(item.id).trim()) throw new Error(name + '缺少 ID');
    const id = String(item.id);
    if (ids.has(id)) throw new Error(name + ' ID 重复：' + id);
    ids.add(id);
  }
}

function newId(prefix) {
  return prefix + '-' + crypto.getRandomValues(new Uint32Array(4)).join('-');
}

function validateQuestion(q) {
  const valid = q.type === 'judge' ? typeof q.answer === 'boolean'
    : q.type === 'single' && Array.isArray(q.options) && q.options.length >= 2
      && Number.isInteger(q.answer) && q.answer >= 0 && q.answer < q.options.length;
  if (!q.question || !valid) throw new Error('请检查题干、题型、选项和答案：' + q.id);
}

export function normalizePack(rawPack) {
  if (!rawPack || !rawPack.root || typeof rawPack.root !== 'object') {
    throw new Error('知识包缺少必需的 root 节点');
  }
  const counter = { n: 0, b: 0, ids: new Set() };
  const root = normalizeNode(rawPack.root, counter, 0);
  const title = String(rawPack.title || root.title || '未命名章节').trim();
  const id = rawPack.id ? String(rawPack.id) : newId('pack');
  if (!id.trim() || id.includes('::')) throw new Error('知识包 ID 不能为空或包含 ::');
  for (const field of ['tables', 'comparisons', 'quiz', 'flashcards']) {
    if (rawPack[field] != null && !Array.isArray(rawPack[field])) throw new Error(field + ' 应为数组');
  }
  for (const table of [...(rawPack.tables || []), ...(rawPack.comparisons || [])]) {
    if (!Array.isArray(table?.columns) || !Array.isArray(table.rows) || !table.rows.every(Array.isArray)) {
      throw new Error('表格缺少有效的 columns 或 rows');
    }
  }
  checkIds(rawPack.flashcards || [], '闪卡');
  for (const card of rawPack.flashcards || []) {
    if (!card.front || !card.back) throw new Error('闪卡缺少正面或背面：' + card.id);
  }
  checkIds(rawPack.quiz || [], '题目');
  for (const q of rawPack.quiz || []) validateQuestion(q);
  return {
    schema: 'studymap-pack/v1',
    id,
    title,
    subject: String(rawPack.subject || '自定义导入').trim(),
    version: String(rawPack.version || '1.0'),
    updatedAt: String(rawPack.updatedAt || new Date().toISOString().slice(0, 10)),
    description: String(rawPack.description || '').trim(),
    builtin: Boolean(rawPack.builtin),
    root,
    tables: Array.isArray(rawPack.tables) ? rawPack.tables : [],
    comparisons: Array.isArray(rawPack.comparisons) ? rawPack.comparisons : [],
    flashcards: Array.isArray(rawPack.flashcards) ? rawPack.flashcards : [],
    quiz: Array.isArray(rawPack.quiz) ? rawPack.quiz : [],
  };
}

function autoGenerateFlashcards(root) {
  const cards = [];
  let idx = 0;
  function walk(node, path) {
    if ((node.badge === 'fix' || node.badge === 'exam' || node.syntax) && path.length > 0) {
      const answerParts = [];
      if (node.subtitle) answerParts.push(node.subtitle);
      if (node.points && node.points.length) answerParts.push(node.points.join('；'));
      if (answerParts.length || node.syntax) {
        idx += 1;
        cards.push({
          id: `auto-fc-${idx}`,
          nodeId: node.id,
          category: node.badgeLabel || '核心要点',
          front: `【${path[0]}】${node.title} 的核心内容是什么？`,
          back: answerParts.join('\n') || '请对照下方语法记忆。',
          code: node.syntax || undefined,
        });
      }
    }
    (node.children || []).forEach((ch) => walk(ch, [...path, node.title]));
  }
  (root.children || []).forEach((ch) => walk(ch, [ch.title]));
  return cards.slice(0, 40);
}

export function parseMarkdownOutline(rawText, titleOverride = '') {
  const lines = String(rawText || '').replace(/\r\n/g, '\n').split('\n');
  const items = [];
  let headingBase = 0;

  for (const rawLine of lines) {
    if (!rawLine.trim()) continue;
    const hMatch = rawLine.match(/^(#{1,6})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length - 1;
      headingBase = level;
      items.push({ level, text: hMatch[2].trim() });
      continue;
    }
    const liMatch = rawLine.match(/^(\s*)[-*+•]\s+(.+)$/);
    if (liMatch) {
      const spaces = liMatch[1].replace(/\t/g, '  ').length;
      const level = headingBase + 1 + Math.floor(spaces / 2);
      items.push({ level, text: liMatch[2].trim() });
      continue;
    }
    if (items.length > 0) {
      items[items.length - 1].extra = (items[items.length - 1].extra || []).concat(rawLine.trim());
    } else {
      items.push({ level: 0, text: rawLine.trim() });
    }
  }

  if (items.length === 0) {
    throw new Error('没有识别到有效的标题或列表内容');
  }

  const minLevel = Math.min(...items.map((it) => it.level));
  let idx = 0;
  function makeNode(text, extra = []) {
    idx += 1;
    let clean = text.replace(/^\*\*(.+?)\*\*/, '$1').replace(/\*\*/g, '').trim();
    let syntax = '';
    const synMatch = clean.match(/(?:语法|SQL|公式)[：:]\s*`([^`]+)`/);
    if (synMatch) {
      syntax = synMatch[1].replace(/\s*;\s*/g, '\n');
      clean = clean.replace(synMatch[0], '').trim();
    } else {
      const codeMatch = clean.match(/^`([^`]+)`$/);
      if (codeMatch) syntax = codeMatch[1];
    }

    const badgeInfo = detectBadge(clean);
    clean = clean
      .replace(/\[(纠错|批注纠错|易错考点|易错|高频考点|必背框架|必背|考点|手写笔记|笔记|例题)\]/g, '')
      .trim();

    let subtitle = '';
    const dashParts = clean.split(/\s+[—–]\s+/);
    if (dashParts.length >= 2) {
      clean = dashParts[0].trim();
      subtitle = dashParts.slice(1).join(' — ').trim();
    }

    const node = {
      id: slugId('md', clean, idx),
      title: clean || `知识点 ${idx}`,
      ...badgeInfo,
      children: [],
    };
    if (subtitle) node.subtitle = subtitle;
    if (syntax) node.syntax = syntax;
    if (extra.length) node.points = extra;
    return node;
  }

  let rootTitle = titleOverride.trim();
  let startIdx = 0;
  if (!rootTitle && items[0].level === minLevel && items.length > 1) {
    rootTitle = items[0].text.replace(/\*\*/g, '').replace(/^\[[^\]]+\]\s*/, '').trim();
    startIdx = 1;
  }
  if (!rootTitle) {
    rootTitle = items[0].text.replace(/\*\*/g, '').slice(0, 32);
  }

  const root = { id: 'root', title: rootTitle, children: [] };
  const stack = [{ level: minLevel - 1, node: root }];

  for (let i = startIdx; i < items.length; i += 1) {
    const it = items[i];
    // Treat plain "语法：..." or bullet points with no nested children cleanly
    const node = makeNode(it.text, it.extra || []);
    while (stack.length > 1 && stack[stack.length - 1].level >= it.level) {
      stack.pop();
    }
    const parent = stack[stack.length - 1].node;
    if (/^(语法|SQL|公式)[：:]/.test(it.text) && node.syntax && !parent.syntax) {
      parent.syntax = node.syntax;
      continue;
    }
    if (/^⚠/.test(it.text) && !it.text.includes('：') && parent !== root && it.level > minLevel + 1) {
      parent.points = (parent.points || []).concat(it.text);
      if (!parent.badge) { parent.badge = 'fix'; parent.badgeLabel = '易错'; }
      continue;
    }
    parent.children = parent.children || [];
    parent.children.push(node);
    stack.push({ level: it.level, node });
  }

  const normalized = normalizePack({
    id: newId('md'),
    title: rootTitle,
    subject: 'Markdown 大纲导入',
    description: '从 Markdown / 文本大纲自动解析生成，已自动提取重点与翻卡。',
    root,
    flashcards: autoGenerateFlashcards(root),
  });
  return normalized;
}

export function parseImportPayload(rawInput, titleOverride = '') {
  const cleaned = stripCodeFence(rawInput);
  if (!cleaned) throw new Error('请输入或选择要导入的内容');

  if (cleaned.startsWith('{') || cleaned.startsWith('[')) {
    let parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch (e) {
      throw new Error(`JSON 格式有误：${e.message}`);
    }
    if (['studymap-backup/v1', 'studymap-backup/v2'].includes(parsed?.schema)) {
      const state = parsed.state;
      if (!Array.isArray(state?.packs)) throw new Error('备份缺少知识包列表');
      checkIds(state.packs, '知识包');
      state.packs = state.packs.map(normalizePack);
      if (state.wrongBook != null && (!Array.isArray(state.wrongBook) ||
          !state.wrongBook.every((key) => typeof key === 'string'))) throw new Error('错题记录格式有误');
      for (const field of ['notes', 'stars', 'nodeStatus', 'flashStatus']) {
        const values = state[field] ?? {};
        if (typeof values !== 'object' || Array.isArray(values) ||
            Object.values(values).some((v) => typeof v !== (field === 'stars' ? 'boolean' : 'string'))) {
          throw new Error('备份字段格式有误：' + field);
        }
      }
      const stats = state.quizStats;
      if (stats && (!Number.isSafeInteger(stats.answered) || !Number.isSafeInteger(stats.correct)
          || stats.correct < 0 || stats.correct > stats.answered)) throw new Error('答题统计格式有误');
      if (parsed.schema.endsWith('/v1')) state.version = 1;
      else {
        if (state.version !== 2 || !Number.isInteger(state.minutes) || state.minutes < 1 || state.minutes > 1440 ||
            !Array.isArray(state.exams) || state.exams.some(e => !e?.name || typeof e.date !== 'string' || !Array.isArray(e.packs))) {
          throw new Error('复习计划格式有误');
        }
        for (const field of ['records', 'mastery', 'scores', 'pace']) {
          if (!state[field] || typeof state[field] !== 'object' || Array.isArray(state[field])) throw new Error('学习记录格式有误');
        }
        const ids = new Set(state.packs.map(p => p.id));
        checkIds(state.exams, '考试');
        for (const exam of state.exams) {
          if (typeof exam.name !== 'string' || !Number.isFinite(Date.parse(exam.date+'T00:00:00Z')) ||
              !exam.packs.every(id => ids.has(id))) throw new Error('考试范围或日期有误');
        }
        const invalidScore = v => !Number.isSafeInteger(v?.correct) || !Number.isSafeInteger(v?.answered) ||
          v.correct < 0 || v.answered < v.correct;
        if (Object.values(state.scores).some(invalidScore) ||
            Object.values(state.pace).some(t => !Number.isFinite(t) || t <= 0) ||
            Object.values(state.records).some(r => !Number.isInteger(r?.last) || !Number.isInteger(r.due) ||
              !Number.isInteger(r.step) || !Number.isFinite(r.cost) || !Number.isFinite(r.errors)) ||
            Object.values(state.mastery).some(m => !Number.isInteger(m?.streak))) {
          throw new Error('复习记录或统计数据有误');
        }
        for (const paper of [state.paper, state.lastResult]) {
          if (!paper) continue;
          if (!Array.isArray(paper.items) || !Number.isInteger(paper.index) || paper.index < 0 ||
              paper.index >= paper.items.length || !Number.isSafeInteger(paper.end)) throw new Error('试卷进度有误');
          for (const item of paper.items) {
            if (!ids.has(item?.pack) || !item.q?.id) throw new Error('试卷章节或题目有误');
            validateQuestion(item.q);
            const size = item.q.type === 'judge' ? 2 : item.q.options.length;
            if (item.answer !== null && (!Number.isInteger(item.answer) || item.answer < 0 ||
                 item.answer >= size)) throw new Error('作答记录有误');
          }
        }
      }
      return { kind: 'backup', state };
    }
    if (Array.isArray(parsed)) {
      if (!parsed.length) throw new Error('知识包列表为空');
      const packs = parsed.map(normalizePack);
      checkIds(packs, '知识包');
      return { kind: 'packs', packs };
    }
    return { kind: 'pack', pack: normalizePack(parsed) };
  }

  return { kind: 'pack', pack: parseMarkdownOutline(cleaned, titleOverride) };
}

export function packToMarkdown(pack) {
  function walk(node, depth) {
    const indent = '  '.repeat(depth);
    const tag = node.badgeLabel ? ` [${node.badgeLabel}]` : '';
    const sub = node.subtitle ? ` — ${node.subtitle}` : '';
    let out = `${indent}- **${node.title}**${tag}${sub}\n`;
    if (node.syntax) {
      out += `${indent}  - 语法：\`${node.syntax.replace(/\n/g, ' ; ')}\`\n`;
    }
    (node.points || []).forEach((p) => {
      out += `${indent}  - ${p}\n`;
    });
    (node.children || []).forEach((ch) => {
      out += walk(ch, depth + 1);
    });
    return out;
  }
  return `# ${pack.title}\n\n${walk(pack.root, 0)}`;
}
