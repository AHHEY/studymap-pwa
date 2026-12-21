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

export function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return createDefaultState();
    const parsed = JSON.parse(raw);
    return {
      ...createDefaultState(),
      ...parsed,
      quizStats: { answered: 0, correct: 0, ...(parsed.quizStats || {}) },
      packs: Array.isArray(parsed.packs) ? parsed.packs : [],
      wrongBook: Array.isArray(parsed.wrongBook) ? parsed.wrongBook : [],
    };
  } catch {
    return createDefaultState();
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
    return true;
  } catch (e) {
    console.error('Failed to save state:', e);
    return false;
  }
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
    if (p && p.id && p.root) byId.set(p.id, p);
  });
  const wrongSet = new Set([...(current.wrongBook || []), ...(incoming.wrongBook || [])]);
  return {
    ...current,
    theme: incoming.theme || current.theme,
    activePackId: incoming.activePackId || current.activePackId,
    packs: Array.from(byId.values()),
    nodeStatus: { ...(current.nodeStatus || {}), ...(incoming.nodeStatus || {}) },
    stars: { ...(current.stars || {}), ...(incoming.stars || {}) },
    notes: { ...(current.notes || {}), ...(incoming.notes || {}) },
    flashStatus: { ...(current.flashStatus || {}), ...(incoming.flashStatus || {}) },
    wrongBook: Array.from(wrongSet),
    quizStats: {
      answered: Math.max(current.quizStats?.answered || 0, incoming.quizStats?.answered || 0),
      correct: Math.max(current.quizStats?.correct || 0, incoming.quizStats?.correct || 0),
    },
  };
}
