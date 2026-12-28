import { itemKey, flattenNodes } from './storage.js';

export function day(date = new Date()) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
}
export const examDay = (exam) => Date.parse(exam.date + 'T00:00:00Z') / 86400000;
export const intervals = [1, 3, 7, 14, 30];
export const keyOf = (pack, type, id) => itemKey(pack.id, type + ':' + id);
export const correctIndex = (q) => (q.type === 'judge' ? (q.answer ? 0 : 1) : q.answer);
export const optionsOf = (q) => (q.type === 'judge' ? ['正确', '错误'] : q.options);
export const statusOf = (s, key) =>
  s.nodeStatus[key] ?? (s.mastery[key] ? (s.mastery[key].streak >= 2 ? 'mastered' : 'review') : 'unseen');

export function review(s, pack, type, item, rating, seconds = 0, today = day()) {
  const key = keyOf(pack, type, item.id);
  const old = s.records[key] || {};
  const ok = rating === 'mastered';
  const step = !ok
    ? -1
    : Math.min(intervals.length - 1, (old.step ?? -1) + (old.lastGood === today && old.step >= 0 ? 0 : 1));
  const spent = Math.round(Math.min(seconds, 300));
  if (spent >= 2)
    s.pace[type] = Math.round((s.pace[type] || (type === 'card' ? 30 : 60)) * 0.8 + spent * 0.2);
  s.records[key] = {
    step,
    last: today,
    lastGood: ok ? today : old.lastGood,
    due: today + (intervals[step] || 1),
    rating,
    cost: (old.last === today ? old.cost : 0) + (spent || s.pace[type] || (type === 'card' ? 30 : 60)),
    errors: (old.errors || 0) + (ok ? 0 : 1),
  };
  const ref = itemKey(pack.id, item.id);
  if (type === 'card') s.flashStatus[ref] = rating;
  if (type === 'quiz') {
    const score = (s.scores[itemKey(pack.id, 'score')] ??= { answered: 0, correct: 0 });
    for (const stats of [s.quizStats, score]) {
      stats.answered++;
      if (ok) stats.correct++;
    }
    if (!ok && !s.wrongBook.includes(ref)) s.wrongBook.push(ref);
  }
  const id = type === 'node' ? item.id : item.nodeId;
  if (!id || !flattenNodes(pack.root).some((n) => n.node.id === id)) return;
  const node = itemKey(pack.id, id);
  const prev = s.mastery[node];
  const streak = !ok ? 0 : prev?.last === today && prev.streak ? prev.streak : (prev?.streak || 0) + 1;
  s.mastery[node] = { last: today, streak, weak: !ok };
}

export function priority(s, pack, q) {
  const r = s.records[keyOf(pack, 'quiz', q.id)];
  return r ? (r.errors || 0) * 3 + Math.max(0, 7 - (day() - r.last)) + (r.step < 0 ? 10 : 0) : 0;
}

export function schedule(s, today = day()) {
  const exams = s.exams.filter((e) => examDay(e) >= today);
  const weakItems = [];
  const tasks = [],
    wrong = new Set(s.wrongBook);
  let used = 0,
    complete = 0;
  for (const pack of s.packs) {
    const deadline = Math.min(...exams.filter((e) => e.packs.includes(pack.id)).map(examDay));
    const days = deadline - today;
    const linked = new Set();
    function add(type, item, hint) {
      const key = keyOf(pack, type, item.id);
      const record = s.records[key];
      if (item.nodeId) linked.add(item.nodeId);
      if (record?.last === today) {
        if (record.step < 0) weakItems.push({ key, pack, type, item, hint, label: '薄弱强化' });
        used += record.cost;
        complete++;
        return;
      }
      const ref = itemKey(pack.id, item.id);
      const weak = record
        ? record.step < 0
        : type === 'quiz'
          ? wrong.has(ref)
          : type === 'card'
            ? ['fuzzy', 'again'].includes(s.flashStatus[ref])
            : statusOf(s, ref) === 'review';
      const due = record && record.due <= today;
      const urgent = days <= 2 && record && record.due > deadline;
      if (record && !due && !urgent) return;
      const cost = s.pace[type] || (type === 'card' ? 30 : 60);
      const rank =
        (weak ? 120 : due ? 95 : urgent ? 70 : 0) +
        85 / (days + 1) +
        Math.min(25, record?.errors || 0) +
        (due ? Math.min(30, today - record.due) : 0);
      const label = weak ? '薄弱强化' : due ? '到期复习' : days <= 7 ? '考前复习' : '新内容';
      tasks.push({ key, pack, type, item, cost, rank, hint, label, deadline });
    }
    for (const c of pack.flashcards || []) add('card', c);
    for (const q of pack.quiz || []) add('quiz', q);
    for (const { node, path } of flattenNodes(pack.root)) {
      if (s.records[keyOf(pack, 'node', node.id)] || (!linked.has(node.id) && !node.children?.length)) {
        add('node', node, path.slice(0, -1).join(' / ') || '回忆章节标题');
      }
    }
  }
  tasks.sort((a, b) => b.rank - a.rank || a.deadline - b.deadline);
  const budget = s.minutes * 60;
  let left = Math.max(0, budget - used);
  const main = [],
    extra = [];
  for (const task of tasks) {
    if (task.cost <= left || (!complete && !main.length)) {
      main.push(task);
      left = Math.max(0, left - task.cost);
    } else extra.push(task);
  }
  // Check cumulative work at each deadline, counting shared tasks only once.
  let gap = 0;
  for (const deadline of new Set(exams.map(examDay))) {
    const required = tasks.reduce((n, t) => n + (t.deadline <= deadline ? t.cost : 0), 0);
    gap = Math.max(gap, required - (deadline - today) * budget - Math.max(0, budget - used));
  }
  const weak = [...tasks.filter((t) => t.label === '薄弱强化'), ...weakItems];
  return { main, extra, used, complete, gap, tasks, weak };
}

export function newPaper(packs, count, minutes, now = Date.now()) {
  const items = packs.flatMap((p) => (p.quiz || []).map((q) => ({ pack: p.id, q, answer: null })));
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return { items: items.slice(0, count), index: 0, start: now, end: minutes ? now + minutes * 60000 : 0 };
}

export function submit(s, now = Date.now()) {
  const paper = s.paper;
  if (!paper) return;
  const result = { ...paper, submitted: now };
  for (const { pack, q, answer, seconds } of paper.items) {
    if (answer == null) continue;
    const p = s.packs.find((x) => x.id === pack);
    if (p) review(s, p, 'quiz', q, answer === correctIndex(q) ? 'mastered' : 'again', seconds);
  }
  s.lastResult = result;
  s.paper = null;
}
