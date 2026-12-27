import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, ymd, mark, score, due, streak } from '../public/logic.js';
import { clean } from '../public/prompt.js';

const at = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12).getTime(); };

test('days cross months and years', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2027-03-01', -1), '2027-02-28');
});
test('marking leaves open questions waiting', () => {
  const m = mark([{ type: 'mcq', answer: 1 }, { type: 'mcq', answer: 0 }, { type: 'open' }], [1, 2, 'x']);
  assert.deepEqual(m, [true, false, null]);
  assert.deepEqual(score(m), { right: 1, waiting: 1, total: 3 });
});
test('a missed question comes back after 1, 3 and 7 days, then is learned', () => {
  const a = [{ at: at('2027-01-01'), results: [{ src: 'q', i: 0, ok: false }, { src: 'q', i: 1, ok: true }] }];
  assert.equal(due(a, '2027-01-01').length, 0);
  assert.deepEqual(due(a, '2027-01-02').map(x => x.i), [0]);
  a.push({ at: at('2027-01-02'), results: [{ src: 'q', i: 0, ok: true }] });
  assert.equal(due(a, '2027-01-04').length, 0);
  assert.equal(due(a, '2027-01-05').length, 1);
  a.push({ at: at('2027-01-05'), results: [{ src: 'q', i: 0, ok: true }] });
  assert.equal(due(a, '2027-01-12').length, 1);
  a.push({ at: at('2027-01-12'), results: [{ src: 'q', i: 0, ok: true }] });
  assert.equal(due(a, '2027-06-01').length, 0);
});
test('missing it again starts over', () => {
  const a = [{ at: at('2027-01-01'), results: [{ src: 'q', i: 0, ok: false }] }, { at: at('2027-01-02'), results: [{ src: 'q', i: 0, ok: true }] }, { at: at('2027-01-05'), results: [{ src: 'q', i: 0, ok: false }] }];
  assert.equal(due(a, '2027-01-06').length, 1);
});
test('streak survives until the day is over', () => {
  assert.equal(streak(['2027-01-01', '2027-01-02'], '2027-01-03'), 2);
  assert.equal(streak(['2027-01-01'], '2027-01-03'), 0);
});
test('AI output that cannot be marked is dropped, and the right answer survives shuffling', () => {
  const base = { readable: true, title: 't', summary: ['a'], terms: [] };
  const good = { type: 'mcq', q: 'س', options: ['أ', 'ب', 'ج', 'د'], correct: 2, model_answer: '', why: '' };
  const r = clean({ ...base, questions: [good, { ...good, correct: 7 }, { ...good, options: ['أ', 'أ'], correct: 0 }, { type: 'open', q: 'x', options: [], correct: -1, model_answer: '' }] });
  assert.equal(r.questions.length, 1);
  assert.equal(r.questions[0].options[r.questions[0].answer], 'ج');
  assert.equal(clean({ readable: false, problem: 'مش واضحة' }).problem, 'مش واضحة');
  assert.equal(clean({ ...base, questions: [] }).ok, false);
});
