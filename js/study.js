import { escapeHtml as h } from './mindmap.js';
import { day, examDay, schedule, review, correctIndex, optionsOf, newPaper, submit } from './learning.js';

const $ = (id) => document.getElementById(id);
const minutes = (seconds) => Math.ceil(seconds / 60);
const time = (list) => minutes(list.reduce((n, t) => n + t.cost, 0));
const button = (id, text, cls = 'btn') => `<button class="${cls}" type="button" id="${id}">${text}</button>`;
const act = (id, fn) => {
  if ($(id)) $(id).onclick = fn;
};
const primary = 'btn btn-primary';
const labels = { quiz: '自测', node: '背诵', card: '闪卡' };
const dateValue = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
const tickText = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
const check = (p, checked) =>
  `<label class="pick"><input type="checkbox" name="pack" value="${h(p.id)}" ${checked ? 'checked' : ''}>${h(p.title)}</label>`;
const title = (s, id) => h(s.packs.find((p) => p.id === id)?.title || '未命名章节');
const formIds = (f) => new FormData(f).getAll('pack');
const getOptions = (q, answer) =>
  optionsOf(q)
    .map(
      (o, i) =>
        `<button data-answer="${i}" class="quiz-opt ${i === answer ? 'chosen' : ''}">${String.fromCharCode(65 + i)}. ${h(o)}</button>`,
    )
    .join('');
const explain = (q) =>
  `<strong>正确答案 · ${h(optionsOf(q)[correctIndex(q)])}</strong><div>${h(q.explanation || '')}</div>`;

let since = performance.now();
export function resetTimer() {
  since = performance.now();
}
export function elapsed() {
  return Math.max(0, (performance.now() - since) / 1000);
}
document.addEventListener('visibilitychange', resetTimer);

export function createStudyUI({ state, persist, navigate, tab, notify, importPack, locate, wrong }) {
  const home = $('dashboard'),
    paperView = $('paper-view');
  let queue = [],
    active = null,
    lastDay = day();
  function show(node, html) {
    node.innerHTML = html;
    node.parentElement.scrollTop = 0;
  }
  const intro = `<div class="welcome card">
    <svg viewBox="0 0 280 158" aria-hidden="true"><ellipse cx="140" cy="80" rx="123" ry="63" fill="var(--primary-soft)"/>
    <g stroke="#89a3fc" stroke-width="3" fill="none"><path d="M54 55v15q0 12 16 12h54M214 39v28q0 15-16 15h-52M139 28v52"/></g>
    <g fill="#4964de"><rect x="105" y="12" width="68" height="30" rx="10"/><rect x="24" y="37" width="59" height="28" rx="9" fill="#13af95"/><rect x="185" y="30" width="61" height="28" rx="9" fill="#f2ae37"/></g>
    <g stroke="#fff" stroke-width="3" stroke-linecap="round"><path d="M123 27h31M39 51h29M202 44h27"/></g>
    <path d="M57 82q43-10 82 10 47-20 83-10v55q-50-4-83 12-40-15-82-12z" fill="#3b5bdb"/>
    <path d="M67 71q42-4 72 15 38-21 73-15v55q-39-4-73 14-32-17-72-14z" fill="white" stroke="#90a4f4" stroke-width="2"/>
    <path d="M139 86v52M83 88l39 8m-39 6 27 6m47-13 39-8m-39 23 29-7" fill="none" stroke="#b3c4fc" stroke-width="4" stroke-linecap="round"/>
    <path fill="#ff9466" d="M174 75l15-3v35l-7-5-8 8z"/></svg>
    <h2>从第一份资料开始</h2><p class="muted">导入知识包或 Markdown 大纲，<br>把自己的笔记变成导图和每日复习任务。</p>
    ${button('first-import', '＋ 导入学习资料', primary)}
    ${button('first-restore', '恢复已有备份')}</div>`;

  function dashboard() {
    const s = state();
    active = null;
    lastDay = day();
    if (!s.packs.length) {
      show(home, intro);
      act('first-import', importPack);
      act('first-restore', () => {
        importPack();
        $('import-file').click();
      });
      return;
    }
    const { main, extra, complete, used, gap, tasks, weak } = schedule(s);
    const total = complete + main.length;
    const pct = total ? Math.round((100 * complete) / total) : 100;

    const list = [...s.exams].sort((a, b) => a.date.localeCompare(b.date));
    const groups = [...new Set(main.map((t) => t.label))].map((label) =>
      main.filter((t) => t.label === label),
    );
    const run = main.length ? main : extra;
    const remaining = main.length ? main.length + ' 项待完成' : complete ? '今日目标已完成' : '暂无到期任务';
    show(
      home,
      `<div class="line"><h2>今日学习</h2>${button('budget', s.minutes + ' 分钟 · 调整', 'btn btn-sm')}</div>
    <div class="sky">
      <div class="line"><div><div class="sky-label">${remaining}</div>
      <div class="big">${main.length ? time(main) : minutes(used)} <small>分钟</small></div>
      <div>已完成 ${complete} 项 · 今日目标 ${s.minutes} 分钟</div></div>
      <div class="dial" style="--pct:${pct}%"><b>${pct}%</b></div></div>
      ${button('go', main.length ? (complete ? '继续复习' : '开始今日复习') + '　→' : extra.length ? '继续选做　→' : '自由练习　→', 'btn white')}
    </div>
    ${s.paper ? button('resume-paper', '继续模拟考试　·　第 ' + (s.paper.index + 1) + ' 题　→') : ''}
    ${gap ? `<div class="warn-box">按目前的时间安排，考前预计还差 ${minutes(gap)} 分钟。可增加每日时长或缩小考试范围。</div>` : ''}
    <div class="line"><h3>复习清单</h3><span class="muted small">${main.length ? time(main) + ' 分钟' : '今日已安排'}</span></div>
    <div class="card rows">${groups.map((g, i) => `<button data-group="${i}"><i class="dot tone${i}"></i><b>${g[0].label}</b><span>${g.length} 项 · ${time(g)} 分钟　›</span></button>`).join('')}
    ${extra.length ? `<button id="extra"><i class="dot dim"></i><b>选做加练</b><span>${extra.length} 项 · ${time(extra)} 分钟　›</span></button>` : ''}
    ${!tasks.length ? `<p class="muted">下一次复习会自动安排。现在可以自由练习。</p>` : ''}</div>
    <div class="line"><h3>考试计划</h3>${button('add-exam', '＋ 新建', 'btn btn-sm')}</div>
    ${
      list.length
        ? `<div class="card rows">${list
            .map((e, i) => {
              const days = examDay(e) - day();
              const covered = Object.entries(s.records).filter(
                ([key, r]) => r.last === day() && e.packs.includes(key.split('::')[0]),
              ).length;
              return `<button data-edit="${i}"><div><b>${h(e.name)}</b><div class="small muted">${h(e.date)} · ${e.packs.length ? e.packs.length + ' 个章节' + (covered ? ' · 今日 ' + covered + ' 项' : '') : '请重选章节'}</div></div><span>${days < 0 ? '已结束' : days ? '还有 ' + days + ' 天' : '今天'}　›</span></button>`;
            })
            .join('')}</div>`
        : `<button class="card muted" id="setup">设置考试日期和复习范围，开启考前冲刺　›</button>`
    }
    <div class="line"><h3>薄弱知识点</h3>${button('to-wrong', '错题本 · ' + s.wrongBook.length, 'btn btn-sm')}</div>
    <div class="card rows">${
      weak
        .slice(0, 5)
        .map(
          (t, i) =>
            `<button data-weak="${i}"><b>${h(t.item.question || t.item.front || t.item.title)}</b><span>${labels[t.type]}　›</span></button>`,
        )
        .join('') || '<p class="muted">暂时没有待强化的内容</p>'
    }</div>`,
    );
    act('go', () => (run.length ? start(run) : navigate('practice')));
    act('resume-paper', () => navigate('paper'));
    act('extra', () => start(extra));
    act('to-wrong', wrong);
    act('budget', () => settings());
    act('add-exam', () => settings({}));
    act('setup', () => settings({}));
    home.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => settings(list[b.dataset.edit])));
    home.querySelectorAll('[data-group]').forEach((b) => (b.onclick = () => start(groups[b.dataset.group])));
    home.querySelectorAll('[data-weak]').forEach((b) => (b.onclick = () => start([weak[b.dataset.weak]])));
  }

  function settings(exam) {
    const s = state();
    show(
      home,
      `<div class="line"><h2>${exam ? (exam.id ? '编辑考试' : '新建考试') : '每日学习时间'}</h2>${button('cancel', '返回')}</div>
    <form class="card stack" id="editor">${
      exam
        ? `
    <label>考试名称<input class="input" name="title" maxlength="60" required placeholder="例如 数据库期末考试" value="${h(exam.name)}"></label>
    <label>考试日期<input class="input" type="date" name="date" required value="${h(exam.date || dateValue(day() + 7))}"></label>
    <b>选择复习范围</b>${s.packs.map((p) => check(p, exam.packs ? exam.packs.includes(p.id) : p.id === s.activePackId)).join('')}`
        : `
    <label>每天可用的分钟数<input type="number" name="minutes" min="1" max="1440" required class="input" inputmode="numeric" value="${s.minutes}"></label>
    <div class="muted">所有考试共用这段时间，超出部分列为选做。已完成的任务会保留。</div>`
    }
    <button class="btn btn-primary">保存</button>${exam?.id ? button('delete-exam', '删除考试', 'btn btn-danger') : ''}</form>`,
    );
    act('cancel', dashboard);
    const other = s.exams.filter((e) => e.id !== exam?.id);
    act('delete-exam', () => {
      if (confirm('删除这场考试？学习记录会保留。') && persist({ ...s, exams: other })) dashboard();
    });
    $('editor').onsubmit = (e) => {
      e.preventDefault();
      const f = e.target;
      if (!exam) {
        if (persist({ ...s, minutes: Number(f.elements.minutes.value) })) dashboard();
        return;
      }
      const name = f.elements.title.value.trim(),
        packs = formIds(f);
      if (!name || !packs.length) return notify('请填写考试名称并选择章节');
      const next = {
        name,
        packs,
        id: exam.id || crypto.getRandomValues(new Uint32Array(2)).join('-'),
        date: f.elements.date.value,
      };
      if (persist({ ...s, exams: [...other, next] })) dashboard();
    };
  }

  function start(tasks) {
    queue = tasks.slice();
    next();
  }
  function next() {
    active = queue.shift();
    if (!active) {
      dashboard();
      notify('这组复习已完成');
      return;
    }
    const { type, item, pack, label, hint } = active;
    resetTimer();
    show(
      home,
      `<div class="line">${button('leave', '‹ 首页')}<span>${label} · 还剩 ${queue.length + 1} 项</span></div>
      <div class="card stack"><span class="muted">${h(pack.title)} · ${labels[type]}</span>
      <h2>${h(item.front || item.question || hint)}</h2>
      ${type === 'quiz' ? getOptions(item, null) : button('reveal', '查看答案', primary)}
      <div id="answer"></div></div>`,
    );
    act('leave', dashboard);
    function rate(value) {
      review(state(), pack, type, item, value, elapsed());
      persist();
      if (value === 'again' && type !== 'quiz' && !active.repeated) queue.push({ ...active, repeated: true });
      next();
    }
    act('reveal', () => {
      $('reveal').hidden = true;
      $('answer').innerHTML = `<div class="stack"><b class="preline">${h(item.back || item.title)}</b>
        <div class="preline">${h([item.subtitle, ...(item.points || [])].filter(Boolean).join('\n'))}</div>
        ${item.code || item.syntax ? `<pre class="code-block">${h(item.code || item.syntax)}</pre>` : ''}
        <div class="choices">${button('again', '再看一遍')}${button('fuzzy', '有点模糊')}${button('mastered', '掌握了', primary)}</div></div>`;
      for (const value of ['again', 'fuzzy', 'mastered']) act(value, () => rate(value));
    });
    home.querySelectorAll('[data-answer]').forEach(
      (b) =>
        (b.onclick = () => {
          const ok = Number(b.dataset.answer) === correctIndex(item);
          home.querySelectorAll('[data-answer]').forEach((opt) => {
            opt.disabled = true;
          });
          b.classList.add(ok ? 'correct' : 'wrong');
          review(state(), pack, type, item, ok ? 'mastered' : 'again', elapsed());
          persist();
          $('answer').innerHTML =
            `<div class="stack">${explain(item)}${button('next', '继续　→', primary)}</div>`;
          act('next', next);
        }),
    );
  }
  function openPaper() {
    if (state().paper) return renderQuestion();
    const s = state();
    const count = (packs) => packs.reduce((a, p) => a + (p.quiz?.length || 0), 0);
    const available = s.packs.filter((p) => p.quiz?.length);
    show(
      paperView,
      `<div class="line"><h2>模拟考试</h2>${button('exit-paper', '返回练习')}</div>
    ${s.lastResult ? button('last', '上次考试成绩与解析　›') : ''}
    ${
      !available.length
        ? '<div class="card">暂无试题，请先导入含单选题或判断题的知识包。</div>'
        : `
    <form id="paper-form" class="card stack">
    <label>考试范围<select class="input" id="range"><option value="">手动选择章节</option>${s.exams.map((e, i) => `<option value="${i}">${h(e.name)}</option>`).join('')}</select></label>
    ${available.map((p) => check(p, available.length === 1 || p.id === s.activePackId)).join('')}
    <span id="quantity" class="muted"></span>
    <div class="line"><label>抽题数量<input name="count" type="number" inputmode="numeric" required min="1" class="input" value="${Math.min(count(available), 10)}"></label>
    <label>限时（0 为不限）<input name="limit" type="number" inputmode="numeric" required min="0" max="1440" class="input" value="0"></label></div>
    <button class="btn btn-primary">开始考试</button></form>`
    }`,
    );
    act('last', result);
    act('exit-paper', () => navigate('practice'));
    if (!available.length) return;
    const form = $('paper-form');
    const selected = () => available.filter((p) => formIds(form).includes(p.id));
    const info = () => {
      const n = count(selected());
      $('quantity').textContent =
        `共 ${n} 道可用题目${n < Number(form.elements.count.value) ? '，将按实际题量出卷' : ''}`;
    };
    $('range').onchange = (e) => {
      const plan = s.exams[e.target.value];
      if (plan)
        form.querySelectorAll('[name=pack]').forEach((el) => (el.checked = plan.packs.includes(el.value)));
      info();
    };
    form.oninput = (e) => {
      if (e.target.name === 'pack') $('range').value = '';
      info();
    };
    info();
    form.onsubmit = (e) => {
      e.preventDefault();
      if (!selected().length) return notify('请选择含试题的章节');
      const paper = newPaper(
        selected(),
        Number(form.elements.count.value),
        Number(form.elements.limit.value),
      );
      if (persist({ ...s, paper })) renderQuestion();
    };
  }
  function finish() {
    if (!state().paper) return;
    submit(state());
    persist();
    if (tab() === 'paper') result();
    else {
      if (tab() === 'home' && !active && !$('editor')) dashboard();
      notify('限时考试已交卷，可在模拟考试查看成绩');
    }
  }
  function renderQuestion() {
    const paper = state().paper;
    if (!paper) return;
    if (paper.end && Date.now() >= paper.end) return finish();
    const i = paper.index,
      item = paper.items[i],
      n = paper.items.length;
    resetTimer();
    show(
      paperView,
      `<div class="line">${button('pause', '稍后继续')}<b id="countdown">不限时</b>${button('submit', '交卷', primary)}</div>
      <div class="card stack"><span class="muted">第 ${i + 1} / ${n} 题 · ${title(state(), item.pack)}</span>
      <h3>${h(item.q.question)}</h3>${getOptions(item.q, item.answer)}
      <div class="line">${button('prev', '上一题')}${button('next-q', i + 1 === n ? '交卷' : '下一题', primary)}</div></div>
      <div class="line"><h3>答题卡</h3><span id="answered"></span></div>
      <div class="choices">${paper.items.map((x, j) => `<button class="btn ${x.answer != null ? 'chosen' : ''} ${i === j ? 'current-q' : ''}" data-index="${j}">${j + 1}</button>`).join('')}</div>`,
    );
    const pending = () => paper.items.filter((x) => x.answer == null).length;
    const progress = () => {
      $('answered').textContent = '未答 ' + pending() + ' 题';
    };
    progress();
    function change(j) {
      paper.index = j;
      persist();
      renderQuestion();
    }
    function handIn() {
      if (confirm(`还有 ${pending()} 道未答，确定交卷吗？`)) finish();
    }
    $('prev').disabled = i === 0;
    act('prev', () => change(i - 1));
    act('next-q', () => (i + 1 === n ? handIn() : change(i + 1)));
    act('submit', handIn);
    act('pause', () => navigate('practice'));
    paperView
      .querySelectorAll('[data-index]')
      .forEach((b) => (b.onclick = () => change(Number(b.dataset.index))));
    paperView.querySelectorAll('[data-answer]').forEach(
      (b) =>
        (b.onclick = () => {
          if (paper.end && Date.now() >= paper.end) return finish();
          item.answer = Number(b.dataset.answer);
          item.seconds = (item.seconds || 0) + elapsed();
          resetTimer();
          persist();
          paperView.querySelectorAll('[data-answer]').forEach((o) => o.classList.toggle('chosen', o === b));
          paperView.querySelector('.current-q').classList.add('chosen');
          progress();
        }),
    );
    tick();
  }
  function result() {
    const s = state(),
      items = s.lastResult.items;
    const ok = (x) => x.answer === correctIndex(x.q);
    const correct = items.filter(ok).length,
      skipped = items.filter((x) => x.answer == null).length;
    const ids = [...new Set(items.map((x) => x.pack))];
    show(
      paperView,
      `<div class="line"><h2>成绩与解析</h2>${button('another', '重新组卷')}</div>
      <div class="sky"><div class="big">${Math.round((correct * 100) / items.length)} <small>分</small></div>
      <div>答对 ${correct}　答错 ${items.length - skipped - correct}　未答 ${skipped}</div></div>
      <div class="card stack">${ids
        .map((id) => {
          const group = items.filter((x) => x.pack === id);
          return `<div class="line"><b>${title(s, id)}</b><span>${group.filter(ok).length} / ${group.length}</span></div>`;
        })
        .join('')}${button('mistakes', '进入错题强化', primary)}</div>
      ${items
        .map(
          (x, i) => `<article class="card stack">
      <b>${i + 1}. ${h(x.q.question)}</b>
      <span style="color:var(${ok(x) ? '--example' : '--fix'})">${x.answer == null ? '未答' : (ok(x) ? '答对' : '答错') + ' · ' + h(optionsOf(x.q)[x.answer])}</span>
      ${explain(x.q)}${x.q.nodeId ? `<button class="btn" data-locate="${i}">定位导图</button>` : ''}</article>`,
        )
        .join('')}`,
    );
    act('another', openPaper);
    act('mistakes', wrong);
    paperView.querySelectorAll('[data-locate]').forEach(
      (b) =>
        (b.onclick = () => {
          const x = items[b.dataset.locate];
          locate(x.pack, x.q.nodeId);
        }),
    );
  }
  function tick() {
    const p = state().paper;
    if (p?.end) {
      const seconds = Math.ceil((p.end - Date.now()) / 1000);
      if (seconds <= 0) finish();
      else if ($('countdown')) $('countdown').textContent = '剩余 ' + tickText(seconds);
    }
    if (tab() === 'home' && !active && !$('editor') && lastDay !== day()) dashboard();
  }
  setInterval(tick, 1000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) tick();
  });
  return { dashboard, openPaper };
}
