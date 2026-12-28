const STORE_KEY = 'studymap_state_v1';

export function createDefaultState() {
  return {
    version: 1,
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

export function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return createDefaultState();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.packs)) throw new Error('Invalid stored library');
    return {
      ...createDefaultState(),
      ...parsed,
      quizStats: { answered: 0, correct: 0, ...(parsed.quizStats || {}) },
      packs: Array.isArray(parsed.packs) ? parsed.packs : [],
      wrongBook: Array.isArray(parsed.wrongBook) ? parsed.wrongBook : [],
    };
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
  };
  for (const field of ['nodeStatus', 'notes', 'stars', 'flashStatus']) {
    next[field] = Object.fromEntries(Object.entries(state[field]).filter(([key]) => keep(key)));
  }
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
    schema: 'studymap-backup/v1',
    exportedAt: new Date().toISOString(),
    state,
  };
}

export function mergeBackupState(current, incoming) {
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
    quizStats: incoming.quizStats?.answered > current.quizStats.answered
      ? incoming.quizStats : current.quizStats,
  };
}
