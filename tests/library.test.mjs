import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultState, removePack, scopedWrongKeys, mergeBackupState, buildBackupPayload } from '../js/storage.js';
import { parseImportPayload } from '../js/importer.js';

const pack = { root: { id: 'n', title: 'Chapter' }, quiz: [{ id: 'q', type: 'judge', question: 'Test', answer: false }] };
const parse = (x) => parseImportPayload(JSON.stringify(x));
const state = {
  ...createDefaultState(), activePackId: 'a',
  packs: ['a', 'ab'].map(id => ({ ...pack, id })),
  wrongBook: ['a::q', 'ab::q'], notes: { 'a::n': 'A', 'ab::n': 'B' },
  flashStatus: { 'a::c': 'again' }, stars: { 'a::n': true }, nodeStatus: { 'a::n': 'review' },
};

test('scope excludes stale keys and respects exact pack IDs', () => {
  const data = { ...state, wrongBook: [...state.wrongBook, 'a::old'] };
  assert.deepEqual([...scopedWrongKeys(data, false)], ['a::q']);
  assert.deepEqual([...scopedWrongKeys(data, true)], state.wrongBook);
});
test('deleting a chapter clears its records without changing the original', () => {
  const next = removePack(state, 'a');
  assert.equal(next.activePackId, 'ab');
  assert.deepEqual(next.notes, { 'ab::n': 'B' });
  for (const field of ['flashStatus', 'stars', 'nodeStatus']) assert.deepEqual(next[field], {});
  assert.deepEqual(next.wrongBook, ['ab::q']);
  assert.equal(state.notes['a::n'], 'A');
});
test('backup round trip preserves notes and a coherent score', () => {
  const backup = parse(buildBackupPayload(state)).state;
  const merged = mergeBackupState({ ...state, scores: { "a::score": { answered: 10, correct: 4 } } },
    { ...backup, notes: { 'a::n': 'old' }, quizStats: { answered: 9, correct: 8 } });
  assert.equal(merged.notes['a::n'], 'A');
  assert.deepEqual(merged.quizStats, { answered: 10, correct: 4 });
});
test('old aggregates are discarded once without dropping personal data', () => {
  const legacy = { ...state, version: 1, quizStats: { answered: 21, correct: 17 } };
  const next = mergeBackupState(createDefaultState(), legacy);
  assert.equal(next.quizStats.answered, 0);
  assert.deepEqual(next.notes, state.notes);
  assert.deepEqual(next.wrongBook, state.wrongBook);
});
test('generated IDs are distinct even in a single batch', () => {
  const result = parse([pack, pack]);
  assert.notEqual(result.packs[0].id, result.packs[1].id);
});
test('invalid imports fail before writing', () => {
  for (const bad of [[], [state.packs[0], state.packs[0]], { ...pack, quiz: [...pack.quiz, ...pack.quiz] },
    { ...pack, quiz: [{ ...pack.quiz[0], answer: 'false' }] }, { ...pack, tables: [{}] },
    { ...pack, root: { ...pack.root, children: [pack.root] } }, buildBackupPayload({ ...state, notes: { n: 3 } })]) {
    assert.throws(() => parse(bad));
  }
});
