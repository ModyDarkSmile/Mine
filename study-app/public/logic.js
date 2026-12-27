// Pure rules, tested in test/logic.test.js.
export const ymd = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); return ymd(new Date(y, m - 1, d + n)); };

// Marks a finished quiz. Open questions stay null until someone marks them.
export function mark(questions, answers) {
  return questions.map((q, i) => q.type === 'open' ? null : answers[i] === q.answer);
}
export const score = marks => ({ right: marks.filter(m => m === true).length, waiting: marks.filter(m => m === null).length, total: marks.length });

// Spaced review: a missed question returns after 1 day, then 3, then 7, then it is learned.
const GAPS = [1, 3, 7];
export function due(attempts, today) {
  const seen = new Map();
  for (const a of [...attempts].sort((x, y) => x.at - y.at)) for (const r of a.results || []) {
    if (r.ok == null) continue;
    const key = r.src + '#' + r.i, day = ymd(new Date(a.at)), s = seen.get(key);
    if (!r.ok) seen.set(key, { src: r.src, i: r.i, streak: 0, day });
    else if (s && day >= addDays(s.day, GAPS[s.streak])) { s.streak++; s.day = day; if (s.streak >= GAPS.length) seen.delete(key); }
  }
  return [...seen.values()].filter(s => today >= addDays(s.day, GAPS[s.streak]));
}

// Consecutive days with something done, ending today or yesterday.
export function streak(days, today) {
  const set = new Set(days);
  let d = set.has(today) ? today : addDays(today, -1), n = 0;
  while (set.has(d)) { n++; d = addDays(d, -1); }
  return n;
}
