const STORE_KEY = 'studymap_state_v1';

export function createDefaultState() {
  return {
    version: 2,
    minutes: 30, exams: [], records: {}, mastery: {}, scores: {}, pace: {},
    paper: null, lastResult: null,
    activePackId: null,
    theme: 'auto', // 'auto' | 'light' | 'dark'
    packs: [],
    // keyed by `${packId}::${nodeId}` -> 'unseen' | 'review' | 'mastered'
    nodeStatus: {},
    // keyed by `${packId}::${nodeId}` -> true
    stars: {},
    // keyed by `${packId}::${nodeId}` -> string
    notes: {},
    // keyed by `${packId}::${cardId}` -> 'again' | 'fuzzy' | 'mastered'
    flashStatus: {},
    // array of `${packId}::${questionId}`
    wrongBook: [],
    quizStats: {
      answered: 0,
      correct: 0,
    },
  };
}

let unreadable = false;

// V1 shipped the SQL demo in two serializations (original and normalized).
function isDemo(pack) {
  if (!pack.builtin || pack.id !== 'ch5-sql-db') return false;
  const raw = JSON.stringify(pack);
  let hash = 0;
  for (let i = 0; i < raw.length; i++) hash = Math.imul(hash ^ raw.charCodeAt(i), 16777619);
  return raw.length === 16953 && [1571450485, -1828411189].includes(hash);
}

export function migrate(raw) {
  if (!Array.isArray(raw.packs) || (raw.version ?? 1) > 2) throw new Error('不支持的书库版本');
  let data = { ...createDefaultState(), ...raw, version: 2 };
  if (raw.version !== 2) {
    const defaults = createDefaultState();
    for (const field of ['exams','minutes','records','mastery','pace','paper','lastResult']) data[field]=defaults[field];
    data.quizStats = { answered: 0, correct: 0 };
    data.scores = {};
    if (raw.packs.some(isDemo)) data = removePack(data, 'ch5-sql-db');
  }
  data.packs = data.packs.map(({ builtin, ...pack }) => pack);
  if (!data.packs.some(p => p.id === data.activePackId)) data.activePackId = data.packs[0]?.id ?? null;
  data.wrongBook = [...scopedWrongKeys(data, true)];
  return data;
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return createDefaultState();
    return migrate(JSON.parse(raw));
  } catch {
    unreadable = true;
    return createDefaultState();
  }
}

export function saveState(state) {
  if (unreadable) return false;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
    return true;
  } catch (e) {
    console.error('Failed to save state:', e);
    return false;
  }
}

export function removePack(state, id) {
  const packs = state.packs.filter((pack) => pack.id !== id);
  const keep = (key) => !key.startsWith(id + '::');
  const next = {
    ...state,
    packs,
    activePackId: state.activePackId === id ? packs[0]?.id ?? null : state.activePackId,
    wrongBook: state.wrongBook.filter(keep),
    exams: state.exams.map(e => ({ ...e, packs: e.packs.filter(x => x !== id) })),
    paper: state.paper?.items.some(x => x.pack === id) ? null : state.paper,
    lastResult: state.lastResult?.items.some(x => x.pack === id) ? null : state.lastResult,
  };
  for (const field of ['nodeStatus', 'notes', 'stars', 'flashStatus', 'records', 'mastery', 'scores']) {
    next[field] = Object.fromEntries(Object.entries(state[field]).filter(([key]) => keep(key)));
  }
  next.quizStats = totalScore(next.scores);
  return next;
}

export function scopedWrongKeys(state, all) {
  const wrong = new Set(state.wrongBook);
  const keys = new Set();
  for (const pack of state.packs) {
    if (!all && pack.id !== state.activePackId) continue;
    for (const question of pack.quiz || []) {
      const key = itemKey(pack.id, question.id);
      if (wrong.has(key)) keys.add(key);
    }
  }
  return keys;
}

export function itemKey(packId, id) {
  return `${packId}::${id}`;
}

export function flattenNodes(root) {
  const out = [];
  function walk(node, depth, path, branchColor) {
    const color = depth === 0 ? 'var(--primary)' : (node.branchColor || branchColor);
    const curPath = [...path, node.title];
    out.push({ node, depth, path: curPath, branchColor: color });
    (node.children || []).forEach((ch) => walk(ch, depth + 1, curPath, color));
  }
  if (root) walk(root, 0, [], 'var(--primary)');
  return out;
}

export function buildBackupPayload(state) {
  return {
    schema: 'studymap-backup/v2',
    exportedAt: new Date().toISOString(),
    state,
  };
}

export function totalScore(scores) {
  const stats = { answered: 0, correct: 0 };
  for (const score of Object.values(scores)) {
    stats.answered += score.answered;
    stats.correct += score.correct;
  }
  return stats;
}

export function mergeBackupState(current, raw) {
  const incoming = migrate(raw);
  const scores = { ...incoming.scores, ...current.scores };
  const byId = new Map();
  current.packs.forEach((p) => byId.set(p.id, p));
  (incoming.packs || []).forEach((p) => {
    if (!byId.has(p.id)) byId.set(p.id, p);
  });
  const wrongSet = new Set([...(current.wrongBook || []), ...(incoming.wrongBook || [])]);
  return {
    ...current,
    theme: incoming.theme || current.theme,
    activePackId: byId.has(incoming.activePackId) ? incoming.activePackId : current.activePackId,
    packs: Array.from(byId.values()),
    nodeStatus: { ...incoming.nodeStatus, ...current.nodeStatus },
    stars: { ...(current.stars || {}), ...(incoming.stars || {}) },
    notes: { ...incoming.notes, ...current.notes },
    flashStatus: { ...incoming.flashStatus, ...current.flashStatus },
    wrongBook: Array.from(wrongSet),
    scores, quizStats: totalScore(scores),
    records: { ...incoming.records, ...current.records },
    mastery: { ...incoming.mastery, ...current.mastery },
    exams: [
      ...current.exams.map(e => e.packs.length ? e : incoming.exams.find(x => x.id === e.id) || e),
      ...incoming.exams.filter(x => !current.exams.some(y => x.id === y.id)),
    ],
    minutes: current.packs.length ? current.minutes : incoming.minutes,
    pace: { ...incoming.pace, ...current.pace },
    paper: current.paper || incoming.paper,
    lastResult: current.lastResult || incoming.lastResult,
  };
}
