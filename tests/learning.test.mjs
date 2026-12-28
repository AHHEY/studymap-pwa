import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultState, mergeBackupState, removePack } from '../js/storage.js';
import { review, statusOf, schedule, newPaper, submit } from '../js/learning.js';
const q = { id: 'q', nodeId: 'n', type: 'judge', answer: true, question: 'A?' };
const p = {
  id: 'a',
  root: { id: 'n', title: 'n' },
  quiz: [q],
  flashcards: [{ id: 'c', nodeId: 'n', front: 'a', back: 'b' }],
};
const data = () => ({ ...createDefaultState(), packs: [p], minutes: 1 });
test('daily cap, shared exams, rescheduling and expiry', () => {
  const s = data();
  s.exams = ['2026-01-01', '2026-01-03'].map((date, i) => ({ date, id: i, packs: ['a'] }));
  const d = Date.UTC(2026, 0, 1) / 86400000;
  const plan = schedule(s, d);
  assert.equal(plan.tasks.length, 2);
  assert.equal(plan.gap, 30);
  assert.equal(plan.extra.length, 1);
  assert.equal(plan.tasks[0].deadline, d);
  assert.equal(schedule(s, d + 1).tasks[0].deadline, d + 2);
  assert.equal(schedule(s, d + 3).tasks[0].deadline, Infinity);
  assert.equal(removePack(s, 'a').exams[0].packs.length, 0);
});
test('same-day practice, increasing interval, manual pin and lapse', () => {
  const s = data(),
    key = 'a::n';
  for (const d of [20, 20]) review(s, p, 'quiz', q, 'mastered', 30, d);
  assert.equal(statusOf(s, key), 'review');
  assert.equal(s.records['a::quiz:q'].due, 21);
  assert.equal(schedule(s, 20).complete, 1);
  review(s, p, 'quiz', q, 'mastered', 30, 21);
  assert.equal(statusOf(s, key), 'mastered');
  assert.equal(s.records['a::quiz:q'].due, 24);
  s.nodeStatus[key] = 'mastered';
  review(s, p, 'quiz', q, 'again', 10, 22);
  assert.equal(statusOf(s, key), 'mastered');
  assert.equal(s.wrongBook.length, 1);
  delete s.nodeStatus[key];
  assert.equal(statusOf(s, key), 'review');
  assert.equal(s.records['a::quiz:q'].due, 23);
});
test('missing node, per-pack scores, migration and idempotent merge', () => {
  const s = data();
  review(s, p, 'quiz', { ...q, nodeId: 'bad' }, 'mastered');
  assert.deepEqual(s.mastery, {});
  assert.equal(mergeBackupState(s, { ...s, version: 1 }).quizStats.answered, 1);
  assert.equal(mergeBackupState(s, s).quizStats.answered, 1);
  assert.equal(removePack(s, 'a').quizStats.answered, 0);
});
test('paper has no duplicate, persisted answers, one submission and unanswered excluded', () => {
  let s = data();
  s.packs.push({ ...p, id: 'b' });
  s.paper = newPaper(s.packs, 10, 1, 100);
  assert.equal(s.paper.items.length, 2);
  assert.equal(s.paper.end, 60100);
  s.paper.items[0].answer = 1;
  s = JSON.parse(JSON.stringify(s));
  submit(s);
  submit(s);
  assert.equal(s.quizStats.answered, 1);
  assert.equal(s.wrongBook.length, 1);
  assert.equal(s.lastResult.items[1].answer, null);
});
