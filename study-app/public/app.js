import * as S from './store.js';
import { state, all, one, put, kv } from './store.js';
import { shrink, study, recorder } from './media.js';
import { ymd, addDays, mark, score, due, streak } from './logic.js';

/* ---------- small helpers ---------- */
const $ = s => document.querySelector(s);
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith('aria-') && v != null) { e.setAttribute(k, String(v)); continue; }
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'c') e.style.setProperty('--c', v);
    else if (k in e && k !== 'list' && k !== 'form') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(Infinity).filter(x => x != null && x !== false));
  return e;
}
const btn = (text, onclick, cls = '', props) => h('button', { type: 'button', className: 'btn ' + cls, onclick, ...props }, text);
const n = x => Number(x).toLocaleString('ar-EG');
const dayDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const fmt = (d, o) => new Intl.DateTimeFormat('ar-EG', o).format(d);
const today = () => ymd();
const dayName = s => s === today() ? 'النهارده' : s === addDays(today(), 1) ? 'بكرة' : s === addDays(today(), -1) ? 'امبارح' : fmt(dayDate(s), { weekday: 'long', day: 'numeric', month: 'long' });
const when = t => ymd(new Date(t)) === today() ? fmt(t, { hour: 'numeric', minute: '2-digit' }) : fmt(t, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const local = { get: k => { try { return JSON.parse(localStorage.getItem('sawa-' + k)); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem('sawa-' + k, JSON.stringify(v)); } catch {} } };
let toastT;
function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('on'), 3200); }

const SUBJECTS = { 'الرياضيات': '#c4372b', 'العلوم': '#157347', 'اللغة العربية': '#94480a', 'اللغة الإنجليزية': '#2458b8', 'الدراسات': '#7a5a00', 'التربية الدينية': '#0b6e78', 'الحاسب الآلي': '#5b4bb3', 'مادة تانية': '#566469' };
const color = s => SUBJECTS[s] || '#566469';
const tag = s => h('span', { className: 'tag', c: color(s) }, s);
const subjectField = v => h('select', { id: 'f-subject' }, Object.keys(SUBJECTS).map(s => h('option', { value: s, selected: s === v }, s)));

const isParent = () => state.role === 'parent';
const student = () => one('settings')?.data.student || window.APP?.student || 'البنت';
const cornerOn = () => one('settings')?.data.corner !== false;
let live = false, server = null, tab = 'today', planDay = today();

/* ---------- derived facts ---------- */
const doneOf = task => one('done-' + task.id)?.data.on;
const tasksOn = d => all('task', t => t.date === d);
const replies = id => all('reply', r => r.to === id);
const lastMsg = p => replies(p.id).at(-1) || p;
const needsParent = p => lastMsg(p).role === 'student';
const seen = () => local.get('seen') || {};
const needsStudent = p => lastMsg(p).role === 'parent' && (seen()[p.id] || 0) < lastMsg(p).data.at;
const attemptsOf = id => all('attempt', a => a.quiz === id);
function resultsOf(a) {
  const g = one('grade-' + a.id)?.data.marks || {};
  return a.data.results.map(r => r.ok == null && g[r.i] != null ? { ...r, ok: g[r.i] } : r);
}
const scoreOf = a => score(resultsOf(a).map(r => r.ok));
const needsGrade = a => one(a.data.quiz)?.kind === 'quiz' && scoreOf(a).waiting > 0;
const dueNow = () => due(all('attempt').map(a => ({ at: a.data.at, results: resultsOf(a) })), today()).filter(d => one(d.src)?.data.questions?.[d.i]);
const activeDays = () => [...all('done', d => d.on), ...all('attempt')].map(i => ymd(new Date(i.data.at)));

/* ---------- full-screen sheets ---------- */
const stack = [];
const dlg = $('#sheet');
function sheet(title, body, o = {}) {
  const s = { title, body: h('div', { className: 'wrap body' }, body), ...o };
  stack.push(s); showSheet();
  return s;
}
function showSheet() {
  const s = stack.at(-1);
  if (!s) { dlg.close(); render(); return; }
  dlg.replaceChildren(h('div', { className: 'shead' }, h('div', { className: 'wrap' }, h('h2', {}, s.title), btn(stack.length > 1 ? 'رجوع' : 'إغلاق', closeSheet))), s.body);
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
}
function closeSheet() { stack.pop()?.onclose?.(); showSheet(); }
dlg.addEventListener('cancel', e => { e.preventDefault(); closeSheet(); });
function ask(title, text, yes, act, cls = 'main') {
  sheet(title, [h('p', {}, text), h('div', { className: 'row' }, btn(yes, async () => { closeSheet(); await act(); }, cls), btn('لأ، رجوع', closeSheet))]);
}

/* ---------- photo, voice, pen ---------- */
function photoField(max = 3) {
  const blobs = [], pics = h('div', { className: 'pics' });
  const add = async e => {
    for (const f of [...e.target.files]) {
      if (blobs.length >= max) { toast(`الحد الأقصى للصور: ${n(max)}`); break; }
      try { blobs.push(await shrink(f)); } catch (x) { toast(x.message); }
    }
    e.target.value = ''; draw();
  };
  const cam = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, onchange: add });
  const gal = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: add });
  function draw() {
    pics.replaceChildren(...blobs.map((b, i) => h('figure', {}, h('img', { src: URL.createObjectURL(b), alt: `صورة ${n(i + 1)}` }), h('button', { type: 'button', className: 'x', onclick: () => { blobs.splice(i, 1); draw(); } }, 'شيل'))));
  }
  return { blobs, clear() { blobs.length = 0; draw(); }, node: h('div', { className: 'list' }, pics, h('div', { className: 'row' }, btn('الكاميرا', () => cam.click()), btn('صورة من الموبايل', () => gal.click()), cam, gal)) };
}
function voiceField() {
  const f = { blob: null }, box = h('div', { className: 'row' });
  let stop = null;
  const draw = () => box.replaceChildren(...(stop ? [btn('بيسجل… دوس للإيقاف', () => stop(), 'live')] : f.blob ? [h('audio', { controls: true, src: URL.createObjectURL(f.blob), className: 'grow' }), btn('امسح التسجيل', () => { f.blob = null; draw(); })] : [btn('سجل بصوتك', start)]));
  async function start() {
    try { stop = await recorder(b => { stop = null; f.blob = b; draw(); }); draw(); }
    catch { toast('الميكروفون مش متاح هنا. اسمح به من إعدادات المتصفح.'); }
  }
  f.finish = async () => { if (stop) { stop(); while (stop) await new Promise(r => setTimeout(r, 50)); } };
  f.clear = () => { f.blob = null; draw(); };
  f.node = box; draw();
  return f;
}
function photos(ids = [], onpick) {
  return ids.length ? h('div', { className: 'pics' }, ids.map((id, i) => {
    const img = h('img', { alt: `صورة ${n(i + 1)}` });
    S.blobUrl(id).then(u => u ? img.src = u : img.replaceWith(h('span', { className: 'dim' }, 'الصورة مش متاحة دلوقتي')));
    return h('button', { type: 'button', className: 'open', 'aria-label': 'افتح الصورة', onclick: () => onpick(id) }, img);
  })) : null;
}
async function viewPhoto(id, onsend) {
  const u = await S.blobUrl(id);
  if (!u) return toast('الصورة مش متاحة دلوقتي.');
  sheet('الصورة', [onsend && btn('علّم عليها بالقلم', () => pen(id, onsend), 'main'), h('img', { src: u, alt: 'الصورة بالحجم الكامل', style: 'width:100%;border-radius:12px' })]);
}
async function pen(id, onsend) {
  const img = await createImageBitmap(await S.getBlob(id));
  const c = h('canvas', { className: 'pen', width: img.width, height: img.height, 'aria-label': 'ارسم على الصورة بصباعك' }), x = c.getContext('2d');
  const strokes = []; let cur = null, ink = '#e11d2e';
  const draw = () => {
    x.drawImage(img, 0, 0); x.lineCap = x.lineJoin = 'round'; x.lineWidth = Math.max(4, img.width / 170);
    for (const s of strokes) { x.strokeStyle = s.ink; x.beginPath(); s.p.forEach(([a, b], i) => i ? x.lineTo(a, b) : x.moveTo(a, b)); if (s.p.length === 1) x.lineTo(s.p[0][0] + .1, s.p[0][1]); x.stroke(); }
  };
  const at = e => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * c.width / r.width, (e.clientY - r.top) * c.height / r.height]; };
  c.onpointerdown = e => { c.setPointerCapture(e.pointerId); strokes.push(cur = { ink, p: [at(e)] }); draw(); };
  c.onpointermove = e => { if (cur) { cur.p.push(at(e)); draw(); } };
  c.onpointerup = c.onpointercancel = () => cur = null;
  const inks = h('span', { className: 'row' });
  const drawInks = () => inks.replaceChildren(...[['أحمر', '#e11d2e'], ['أخضر', '#12803f']].map(([t, v]) => btn(t, () => { ink = v; drawInks(); }, ink === v ? 'main' : '', { 'aria-pressed': ink === v })));
  drawInks(); draw();
  sheet('التصحيح بالقلم', [h('div', { className: 'row' }, inks, btn('تراجع', () => { strokes.pop(); draw(); })), c,
    btn('ضيف الصورة للرد', async () => { const b = await new Promise(r => c.toBlob(r, 'image/jpeg', .8)); closeSheet(); closeSheet(); onsend(b); }, 'main')]);
}

/* ---------- conversations: homework, stuck questions, parent questions ---------- */
const TYPE = { work: 'حل واجب', stuck: 'سؤال مش مفهوم', ask: 'سؤال من ولي الأمر' };
function newPost(type, o = {}) {
  const sub = subjectField(o.subject), text = h('textarea', { id: 'f-text', value: o.text || '' }), pic = photoField(), voice = voiceField();
  const labels = { work: 'ملاحظة مع الحل (اختياري)', stuck: 'إيه اللي واقف معاكي؟', ask: `السؤال لـ${student()}` };
  const send = btn('إرسال', async () => {
    await voice.finish();
    if (!text.value.trim() && !pic.blobs.length && !voice.blob && !o.photos?.length) return toast('محتاجين كلام أو صورة أو تسجيل.');
    send.disabled = true;
    const ids = [...(o.photos || [])];
    for (const b of pic.blobs) ids.push(await S.putBlob(b));
    await put('post', { type, subject: sub.value, text: text.value.trim(), photos: ids, audio: voice.blob ? await S.putBlob(voice.blob) : null, task: o.task || null });
    if (type === 'work' && o.task) await put('done', { on: true, at: Date.now() }, 'done-' + o.task);
    closeSheet(); toast('اتبعت.');
  }, 'main');
  sheet({ work: 'ابعتي الحل', stuck: 'مش فاهمة دي', ask: 'سؤال سريع' }[type], [h('label', {}, 'المادة', sub), h('label', {}, labels[type], text), o.photos?.length ? h('p', { className: 'dim' }, 'صورة الصفحة هتتبعت مع السؤال.') : null, pic.node, voice.node, send]);
}
function message(m, onpick) {
  const d = m.data;
  return h('div', { className: 'msg' + (m.role === state.role ? ' me' : '') },
    h('div', { className: 'dim' }, `${d.by || ''} · ${when(d.at)}`),
    d.mark && h('div', { className: d.mark === 'ok' ? 'okmark' : 'againmark' }, d.mark === 'ok' ? '✓ الحل صح' : '↺ محتاجة محاولة تانية'),
    d.text && h('p', {}, d.text), photos(d.photos, onpick),
    d.audio && (() => { const a = h('audio', { controls: true }); S.blobUrl(d.audio).then(u => u ? a.src = u : a.replaceWith('التسجيل مش متاح دلوقتي')); return a; })());
}
function thread(id) {
  const p = one(id);
  if (!p) return;
  const msgs = h('div', { className: 'list' }), text = h('textarea', { id: 'f-reply', 'aria-label': 'الرد', placeholder: 'اكتب الرد' }), pic = photoField(), voice = voiceField();
  const marked = [], extra = h('p', { className: 'dim' });
  let count = -1;
  const annotate = isParent() ? b => { marked.push(b); extra.textContent = `صور متعلم عليها هتتبعت مع الرد: ${n(marked.length)}`; } : null;
  const draw = () => {
    const list = [p, ...replies(id)];
    if (list.length === count) return;
    count = list.length;
    msgs.replaceChildren(...list.map(m => message(m, b => viewPhoto(b, annotate))));
    local.set('seen', { ...seen(), [id]: Date.now() });
  };
  const send = async m => {
    await voice.finish();
    if (!m && !text.value.trim() && !pic.blobs.length && !voice.blob && !marked.length) return toast('محتاجين كلام أو صورة أو تسجيل.');
    const ids = []; for (const b of [...marked, ...pic.blobs]) ids.push(await S.putBlob(b));
    await put('reply', { to: id, text: text.value.trim(), photos: ids, audio: voice.blob ? await S.putBlob(voice.blob) : null, mark: m || null });
    text.value = ''; pic.clear(); voice.clear(); marked.length = 0; extra.textContent = ''; draw(); toast('الرد اتبعت.');
  };
  draw();
  sheet(TYPE[p.data.type], [h('div', {}, tag(p.data.subject)), msgs, h('h3', {}, isParent() ? 'الرد' : 'ردك'), extra, text, pic.node, voice.node,
    h('div', { className: 'row' }, btn('إرسال الرد', () => send(), 'main'), isParent() && p.data.type === 'work' && [btn('✓ الحل صح', () => send('ok')), btn('↺ حاولي تاني', () => send('again'))])], { refresh: draw });
}
const postItem = p => {
  const hot = isParent() ? needsParent(p) : needsStudent(p), last = lastMsg(p);
  return h('button', { type: 'button', className: 'item' + (hot ? ' new' : ''), onclick: () => thread(p.id) },
    h('div', { className: 'row' }, h('span', {}, tag(p.data.subject), ' ', h('b', {}, p.data.type === 'ask' && !isParent() ? 'سؤال ليكي' : TYPE[p.data.type])), h('span', { className: 'dim' }, when(last.data.at))),
    h('div', { className: 'dim' }, last.data.mark === 'ok' ? '✓ الحل صح' : last.data.mark === 'again' ? '↺ محتاجة محاولة تانية' : last.data.text.slice(0, 90) || (last.data.photos?.length ? 'صورة' : 'تسجيل صوتي'), hot ? (isParent() ? ' · مستنية رد' : ' · جديد') : ''));
};

/* ---------- tasks ---------- */
function taskForm(t, date) {
  const sub = subjectField(t?.data.subject), title = h('input', { id: 'f-title', value: t?.data.title || '', placeholder: 'مثلاً: درس ٣، مسائل ١ إلى ٥' }), note = h('textarea', { id: 'f-note', value: t?.data.note || '' }), d = h('input', { id: 'f-date', type: 'date', value: t?.data.date || date }), rep = h('input', { id: 'f-rep', type: 'checkbox' }), voice = voiceField(), pic = photoField();
  sheet(t ? 'تعديل المهمة' : 'مهمة جديدة', [h('label', {}, 'المادة', sub), h('label', {}, 'المطلوب', title), h('label', {}, 'اليوم', d), h('label', {}, 'شرح أو ملاحظة (اختياري)', note), h('h3', {}, t?.data.photos?.length || t?.data.audio ? 'صورة أو شرح صوتي بدل الموجود' : 'صورة أو شرح صوتي'), pic.node, voice.node,
    !t && h('label', { className: 'row' }, h('span', { className: 'row' }, rep, 'كررها كل يوم لمدة أسبوع')),
    h('div', { className: 'row' }, btn('حفظ المهمة', async () => {
      await voice.finish();
      if (!title.value.trim() || !d.value) return toast('اكتب المطلوب واليوم.');
      const data = { subject: sub.value, title: title.value.trim(), note: note.value.trim() };
      if (pic.blobs.length) { data.photos = []; for (const b of pic.blobs) data.photos.push(await S.putBlob(b)); }
      if (voice.blob) data.audio = await S.putBlob(voice.blob);
      if (t) await put('task', { ...data, date: d.value }, t.id);
      else for (let i = 0; i < (rep.checked ? 7 : 1); i++) await put('task', { ...data, date: addDays(d.value, i) });
      planDay = d.value; closeSheet(); toast('الخطة اتحفظت.');
    }, 'main'), t && btn('حذف المهمة', () => ask('حذف المهمة', `"${t.data.title}" هتتشال من الخطة.`, 'احذفها', async () => { await S.remove(t.id); closeSheet(); }, 'bad'), 'bad'))]);
}
const toggle = t => put('done', { on: !doneOf(t), at: Date.now() }, 'done-' + t.id);
function taskView(t) {
  if (isParent()) return taskForm(t);
  const d = t.data;
  sheet(d.title, [h('div', {}, tag(d.subject)), d.note && h('p', { className: 'wsp' }, d.note), photos(d.photos, id => viewPhoto(id)), d.audio && message({ role: 'x', data: { by: d.by, at: d.at, audio: d.audio } }),
    btn(doneOf(t) ? 'رجّعيها لسه ما خلصتش' : 'خلصتها', async () => { await toggle(t); closeSheet(); }, 'main'), btn('ابعتي الحل', () => newPost('work', { subject: d.subject, task: t.id }), 'sun'), btn('مش فاهمة دي', () => newPost('stuck', { subject: d.subject, task: t.id, text: d.title + ': ' }), 'pink')]);
}
const route = list => h('ul', { className: 'route' }, list.map(t => h('li', { c: color(t.data.subject), className: doneOf(t) ? 'done' : '' },
  h(isParent() ? 'span' : 'button', { className: 'stop' + (doneOf(t) ? ' on' : ''), ...(isParent() ? { role: 'img', 'aria-label': doneOf(t) ? 'خلصت' : 'لسه' } : { type: 'button', 'aria-pressed': !!doneOf(t), 'aria-label': 'خلصت: ' + t.data.title, onclick: () => toggle(t) }) }),
  h('button', { type: 'button', className: 'tap', style: 'text-align:start;width:100%;padding:0', onclick: () => taskView(t) }, h('h3', {}, t.data.title), tag(t.data.subject), t.data.note || t.data.photos?.length || t.data.audio ? h('span', { className: 'dim' }, ' فيها شرح') : ''))));

/* ---------- quizzes ---------- */
function openAnswer(q) { return h('p', { className: 'wsp' }, h('b', {}, 'إجابة نموذجية: '), q.model); }
async function runQuiz(src, list, kind) {
  // list: [{src,i,q}]; exam shows no answers until the end, the rest correct as she goes.
  const exam = kind === 'exam', key = 'run-' + src.id, saved = exam && await kv.get(key);
  const run = saved || { started: Date.now(), answers: list.map(() => null), pos: 0 };
  const marks = list.map(() => null), box = h('div', { className: 'list' }), clock = h('b', {}), limit = exam && src.data.minutes ? src.data.minutes * 60e3 : 0;
  if (exam) await kv.set(key, run);
  let timer = null, finished = false;
  const keep = () => exam && kv.set(key, run);
  const finish = async () => {
    if (finished) return; finished = true; clearInterval(timer);
    const m = exam ? mark(list.map(x => x.q), run.answers) : marks;
    const a = await put('attempt', { quiz: src.id, title: src.data.title, kind, answers: run.answers, started: run.started, results: list.map((x, i) => ({ src: x.src, i: x.i, ok: m[i] })) });
    if (exam) await kv.del(key);
    stack.pop(); result(a);
  };
  const draw = () => {
    const x = list[run.pos], q = x.q, last = run.pos === list.length - 1, answered = marks[run.pos] != null;
    const next = () => { if (last) return exam && run.answers.some(a => a == null || a === '') ? ask('تسليم الامتحان', `أسئلة لسه من غير إجابة: ${n(run.answers.filter(a => a == null || a === '').length)}. تسلمي؟`, 'سلّمي', finish) : finish(); run.pos++; keep(); draw(); };
    const parts = [h('div', { className: 'row', style: 'justify-content:space-between' }, h('span', { className: 'dim' }, `سؤال ${n(run.pos + 1)} من ${n(list.length)}`), limit ? clock : ''), h('div', { className: 'prog' }, h('i', { style: `width:${(run.pos + 1) / list.length * 100}%` })), h('p', { className: 'q' }, q.q)];
    if (q.type === 'mcq') {
      parts.push(h('div', { className: 'opts' }, q.options.map((o, i) => h('button', { type: 'button', 'aria-pressed': run.answers[run.pos] === i, disabled: answered, className: answered ? (i === q.answer ? 'right' : run.answers[run.pos] === i ? 'wrong' : '') : '', onclick: () => { run.answers[run.pos] = i; if (!exam) marks[run.pos] = i === q.answer; keep(); draw(); } }, o))));
      if (answered) parts.push(h('p', { className: marks[run.pos] ? 'okmark' : 'againmark' }, marks[run.pos] ? '✓ صح' : `الصح: ${q.options[q.answer]}`), q.why && h('p', { className: 'wsp' }, q.why));
    } else {
      const t = h('textarea', { 'aria-label': 'إجابتك', value: run.answers[run.pos] || '', readOnly: answered, oninput: e => { run.answers[run.pos] = e.target.value; keep(); } });
      parts.push(t);
      if (!exam) parts.push(run.shown === run.pos || answered ? h('div', { className: 'list' }, openAnswer(q), q.why && h('p', { className: 'wsp' }, q.why), !answered && h('div', { className: 'row' }, btn('إجابتي صح', () => { marks[run.pos] = true; draw(); }), btn('محتاجة أراجعها', () => { marks[run.pos] = false; draw(); }))) : btn('شوفي الإجابة', () => { run.shown = run.pos; draw(); }));
    }
    parts.push(h('div', { className: 'row' }, (exam || answered) && btn(last ? (exam ? 'تسليم' : 'النتيجة') : 'التالي', next, 'main'), exam && run.pos > 0 && btn('السابق', () => { run.pos--; keep(); draw(); })));
    box.replaceChildren(...parts.filter(Boolean));
  };
  const tick = () => { const left = Math.max(0, run.started + limit - Date.now()), s = Math.ceil(left / 1000); clock.textContent = `باقي ${n(Math.floor(s / 60))}:${n(s % 60).padStart(2, '٠')}`; if (!left) { while (stack.at(-1) !== me) stack.pop(); toast('الوقت خلص والامتحان اتسلم.'); finish(); } };
  draw();
  const me = sheet(src.data.title, box, { onclose: () => clearInterval(timer) });
  if (limit) { timer = setInterval(tick, 1000); tick(); }
}
const listOf = it => it.data.questions.map((q, i) => ({ src: it.id, i, q }));
function result(a) {
  const box = h('div', { className: 'list' });
  const draw = () => {
    const rs = resultsOf(a), s = scoreOf(a), exam = a.data.kind === 'exam';
    box.replaceChildren(h('div', { className: 'big' }, h('div', { className: 'score' }, `${n(s.right)} من ${n(s.total)}`), h('p', { style: 'margin-bottom:0' }, s.waiting ? `أسئلة مقالية مستنية التصحيح: ${n(s.waiting)}` : s.right === s.total ? 'كله صح!' : 'الأسئلة الغلط هترجع في المراجعة بكرة.')),
      ...rs.map((r, k) => {
        const q = one(r.src)?.data.questions?.[r.i]; if (!q) return '';
        const ans = a.data.answers[k];
        return h('div', { className: 'item' }, h('p', { className: 'wsp' }, h('b', {}, q.q)),
          h('p', { className: r.ok ? 'okmark' : r.ok === false ? 'againmark' : 'dim' }, (r.ok ? '✓ ' : r.ok === false ? '✗ ' : '') + (q.type === 'mcq' ? q.options[ans] ?? 'من غير إجابة' : ans || 'من غير إجابة')),
          q.type === 'mcq' ? r.ok === false && h('p', {}, `الصح: ${q.options[q.answer]}`) : openAnswer(q), q.why && h('p', { className: 'dim wsp' }, q.why),
          exam && isParent() && q.type === 'open' && h('div', { className: 'row' }, [['صح', true], ['غلط', false]].map(([t, v]) => btn(t, async () => { await put('grade', { marks: { ...one('grade-' + a.id)?.data.marks, [r.i]: v } }, 'grade-' + a.id); draw(); }, r.ok === v ? 'main' : '', { 'aria-pressed': r.ok === v }))));
      }), ...(exam && isParent() ? [btn('اسمح بإعادة الامتحان', () => ask('إعادة الامتحان', 'النتيجة دي هتتمسح وتقدر تمتحن من جديد.', 'امسح وأعد', async () => { await S.remove(a.id); closeSheet(); }, 'bad'))] : []));
  };
  draw();
  sheet('النتيجة: ' + a.data.title, box, { refresh: draw });
}
function quizItem(z) {
  const a = attemptsOf(z.id).at(-1), s = a && scoreOf(a), d = z.data, early = d.date > today();
  const note = a ? (s.waiting ? 'محتاج تصحيح المقالي' : `النتيجة ${n(s.right)} من ${n(s.total)}`) : dayName(d.date) + (d.minutes ? ` · ${n(d.minutes)} دقيقة` : ' · من غير وقت') + ` · الأسئلة: ${n(d.questions.length)}`;
  return h('button', { type: 'button', className: 'item' + (isParent() ? (a && s.waiting ? ' new' : '') : !a && !early ? ' new' : ''), onclick: () => {
    if (a) return result(a);
    if (isParent()) return quizForm(z);
    if (early) return toast(`الامتحان هيفتح ${dayName(d.date)}.`);
    sheet(d.title, [h('div', {}, tag(d.subject)), h('p', {}, `الأسئلة: ${n(d.questions.length)}. ${d.minutes ? `الوقت ${n(d.minutes)} دقيقة، وبيكمل حتى لو قفلتي التطبيق.` : 'خدي وقتك.'} الإجابات الصح بتظهر بعد التسليم.`), btn('ابدئي الامتحان', () => { stack.pop(); runQuiz(z, listOf(z), 'exam'); }, 'main')]);
  } }, h('div', { className: 'row' }, h('span', {}, tag(d.subject), ' ', h('b', {}, d.title))), h('div', { className: 'dim' }, note));
}
async function quizForm(z, start) {
  const d = structuredClone(z?.data || start || await kv.get('draft') || { title: '', subject: 'الرياضيات', date: today(), minutes: 20, questions: [] });
  const keep = () => { if (!z) kv.set('draft', d); };
  const title = h('input', { id: 'f-title', value: d.title, placeholder: 'مثلاً: امتحان الوحدة الأولى', oninput: e => { d.title = e.target.value; keep(); } }), sub = subjectField(d.subject), date = h('input', { id: 'f-date', type: 'date', value: d.date, onchange: e => { d.date = e.target.value; keep(); } }), mins = h('input', { id: 'f-min', type: 'number', min: 0, max: 180, inputMode: 'numeric', value: d.minutes || '', placeholder: 'من غير وقت', oninput: e => { d.minutes = Math.max(0, +e.target.value || 0); keep(); } });
  sub.onchange = () => { d.subject = sub.value; keep(); };
  const qs = h('div', { className: 'list' });
  const draw = () => qs.replaceChildren(...(d.questions.length ? d.questions.map((q, i) => h('div', { className: 'ed' },
    h('div', { className: 'row', style: 'justify-content:space-between' }, h('b', {}, `سؤال ${n(i + 1)}`), btn('حذف', () => { d.questions.splice(i, 1); keep(); draw(); }, 'bad')),
    h('textarea', { 'aria-label': `نص سؤال ${n(i + 1)}`, value: q.q, oninput: e => { q.q = e.target.value; keep(); } }),
    q.type === 'mcq' ? [h('span', { className: 'dim' }, 'علّم على الإجابة الصح'), q.options.map((o, j) => h('div', { className: 'optrow' }, h('input', { type: 'radio', name: 'q' + i, checked: q.answer === j, 'aria-label': `الاختيار ${n(j + 1)} هو الصح`, onchange: () => { q.answer = j; keep(); } }), h('input', { value: o, 'aria-label': `الاختيار ${n(j + 1)}`, oninput: e => { q.options[j] = e.target.value; keep(); } })))]
      : h('label', { className: 'small' }, 'الإجابة النموذجية', h('textarea', { value: q.model, oninput: e => { q.model = e.target.value; keep(); } })),
    h('label', { className: 'small' }, 'شرح الإجابة (اختياري)', h('input', { value: q.why || '', oninput: e => { q.why = e.target.value; keep(); } })))) : [h('p', { className: 'empty' }, 'ضيف أسئلة بنفسك، أو خلي التطبيق يجهزها من صورة الدرس وراجعها قبل ما تتبعت.')]));
  const add = q => { d.questions.push(q); keep(); draw(); };
  const gen = () => {
    const pic = photoField(), text = h('textarea', { id: 'f-lesson' }), cnt = h('input', { id: 'f-count', type: 'number', min: 3, max: 15, value: 8 });
    const go = btn('جهّز الأسئلة', async () => {
      if (!pic.blobs.length && !text.value.trim()) return toast('محتاجين صورة الدرس أو نصه.');
      go.disabled = true; go.textContent = 'بيقرا الدرس… ممكن ياخد دقيقة';
      const r = await study(server, { mode: 'exam', subject: d.subject, count: +cnt.value, text: text.value.trim(), blobs: pic.blobs });
      go.disabled = false; go.textContent = 'جهّز الأسئلة';
      if (!r.ok) return toast(r.problem);
      d.questions.push(...r.questions); if (!d.title) title.value = d.title = r.title;
      keep(); draw(); closeSheet(); toast('راجع كل سؤال وإجابته قبل الحفظ.');
    }, 'main');
    sheet('أسئلة من صورة الدرس', [h('p', {}, 'الذكاء الاصطناعي بيكتب الأسئلة من الصفحة بس. ممكن يغلط، فمراجعتك هي الأساس.'), pic.node, h('label', {}, 'أو نص الدرس', text), h('label', {}, 'عدد الأسئلة', cnt), go]);
  };
  draw();
  sheet(z ? 'تعديل الامتحان' : 'امتحان جديد', [h('label', {}, 'اسم الامتحان', title), h('label', {}, 'المادة', sub), h('div', { className: 'row' }, h('label', { className: 'grow' }, 'يفتح يوم', date), h('label', { className: 'grow' }, 'الوقت بالدقايق', mins)), h('h2', {}, 'الأسئلة'), btn('أسئلة من صورة الدرس', gen, 'sun'), qs,
    h('div', { className: 'row' }, btn('اختياري', () => add({ type: 'mcq', q: '', options: ['', '', '', ''], answer: 0, why: '' })), btn('صح وغلط', () => add({ type: 'mcq', q: '', options: ['صح', 'غلط'], answer: 0, why: '' })), btn('مقالي', () => add({ type: 'open', q: '', options: [], answer: -1, model: '', why: '' }))),
    h('div', { className: 'row' }, btn(`حفظ وإرسال لـ${student()}`, async () => {
      if (!d.title.trim() || !d.date) return toast('اكتب اسم الامتحان ويومه.');
      if (!d.questions.length) return toast('ضيف سؤال واحد على الأقل.');
      const bad = d.questions.findIndex(q => !q.q.trim() || (q.type === 'mcq' ? q.options.filter(o => o.trim()).length < 2 || !q.options[q.answer]?.trim() : !q.model.trim()));
      if (bad >= 0) return toast(`سؤال ${n(bad + 1)} ناقص: النص أو الاختيارات أو الإجابة.`);
      for (const q of d.questions) if (q.type === 'mcq') { const right = q.options[q.answer]; q.options = q.options.filter(o => o.trim()); q.answer = q.options.indexOf(right); }
      await put('quiz', d, z?.id); if (!z) await kv.del('draft'); closeSheet(); toast('الامتحان جاهز عندها.');
    }, 'main'), z && btn('حذف الامتحان', () => ask('حذف الامتحان', `"${d.title}" هيتشال من عندكم.`, 'احذفه', async () => { await S.remove(z.id); closeSheet(); }, 'bad'), 'bad'))]);
}

/* ---------- her own corner ---------- */
function newPage() {
  const sub = subjectField(), pic = photoField(), text = h('textarea', { id: 'f-lesson' });
  const go = btn('لخصيها واعملي أسئلة', async () => {
    if (!pic.blobs.length && !text.value.trim()) return toast('صوّري الصفحة الأول.');
    go.disabled = true; go.textContent = 'بيقرا الصفحة… ممكن ياخد دقيقة';
    const r = await study(server, { mode: 'page', subject: sub.value, count: 6, text: text.value.trim(), blobs: pic.blobs });
    go.disabled = false; go.textContent = 'لخصيها واعملي أسئلة';
    if (!r.ok) return toast(r.problem);
    const ids = []; for (const b of pic.blobs) ids.push(await S.putBlob(b));
    const p = await put('page', { subject: sub.value, title: r.title || 'صفحة ' + sub.value, summary: r.summary, terms: r.terms, questions: r.questions, photos: ids });
    stack.pop(); pageView(p);
  }, 'main');
  sheet('صفحة جديدة', [h('label', {}, 'المادة', sub), h('h3', {}, 'صوّري الصفحة (لحد ٣ صور)'), h('p', { className: 'dim' }, 'الموبايل فوق الصفحة بالظبط، في نور كويس. صفحة الكتاب بس، من غير وشوش أو بيانات شخصية.'), pic.node, h('label', {}, 'أو اكتبي نص الدرس', text), go]);
}
// The parent's side of a summarised page: questions to ask out loud, answers hidden until tapped.
function together(p) {
  const last = attemptsOf(p.id).at(-1), rs = last ? resultsOf(last) : [];
  return [h('h2', {}, 'أسئلة تذاكروها مع بعض'), last && h('p', { className: 'dim' }, `حلتهم لوحدها: ${n(scoreOf(last).right)} من ${n(scoreOf(last).total)}`), p.data.questions.map((q, i) => {
    const wrong = rs.find(x => x.i === i)?.ok === false, ans = h('div', { hidden: true, className: 'list' }, h('p', { className: 'okmark wsp' }, q.type === 'mcq' ? q.options[q.answer] : q.model), q.why && h('p', { className: 'dim wsp' }, q.why));
    return h('div', { className: 'item list' + (wrong ? ' new' : '') }, h('p', { className: 'wsp' }, h('b', {}, q.q)), wrong && h('span', { className: 'againmark small' }, 'غلطت فيه، ابدأوا بيه'), q.type === 'mcq' && h('ul', { className: 'sum' }, q.options.map(o => h('li', {}, o))), btn('إظهار الإجابة', e => { ans.hidden = !ans.hidden; e.target.textContent = ans.hidden ? 'إظهار الإجابة' : 'إخفاء الإجابة'; }), ans);
  })];
}
function pageView(p) {
  const d = p.data;
  if (isParent()) local.set('seen', { ...seen(), [p.id]: Date.now() });
  sheet(d.title, [h('div', {}, tag(d.subject)), h('h2', {}, 'الملخص'), h('ul', { className: 'sum' }, d.summary.map(x => h('li', {}, x))), d.terms.length ? [h('h2', {}, 'كلمات مهمة'), h('dl', {}, d.terms.map(t => h('div', { className: 'item' }, h('dt', {}, t.term), h('dd', {}, t.meaning))))] : '',
    h('p', { className: 'dim' }, 'الملخص والأسئلة من عمل برنامج ذكاء اصطناعي وممكن يغلط. لو حاجة مختلفة عن الكتاب، الكتاب هو الصح.'),
    isParent() ? [together(p), btn('اعمل منها امتحان', () => quizForm(null, { title: d.title, subject: d.subject, date: today(), minutes: 15, questions: structuredClone(d.questions) }), 'main'), btn(`ابعت لـ${student()} سؤال عن الصفحة`, () => newPost('ask', { subject: d.subject, text: d.title + ': ', photos: d.photos }), 'pink')] : [btn(`اختبري نفسك: ${n(d.questions.length)} أسئلة`, () => runQuiz(p, listOf(p), 'practice'), 'main'), btn('مش فاهمة حاجة فيها', () => newPost('stuck', { subject: d.subject, text: d.title + ': ', photos: d.photos }), 'pink')],
    photos(d.photos, id => viewPhoto(id))]);
}
const newPageFor = p => isParent() && !seen()[p.id];
const pageItem = p => { const a = attemptsOf(p.id).at(-1), s = a && scoreOf(a); return h('button', { type: 'button', className: 'item' + (newPageFor(p) ? ' new' : ''), onclick: () => pageView(p) }, h('div', { className: 'row' }, h('span', {}, tag(p.data.subject), ' ', h('b', {}, p.data.title)), h('span', { className: 'dim' }, when(p.data.at))), h('div', { className: 'dim' }, s ? `آخر اختبار: ${n(s.right)} من ${n(s.total)}` : 'لسه ما اتحلتش أسئلتها')); };

/* ---------- screens ---------- */
const section = (title, action, ...body) => h('section', {}, h('div', { className: 'head' }, h('h2', {}, title), action), ...body);
const empty = t => h('p', { className: 'empty' }, t);
const list = a => h('div', { className: 'list' }, a);
const VIEWS = {
  parent: {
    today: ['النهارده', () => {
      const wait = all('post').filter(needsParent), grade = all('attempt').filter(needsGrade), t = tasksOn(today());
      const pages = all('page').reverse(), solo = all('attempt').filter(i => i.data.at > Date.now() - 3 * 864e5).sort((a, b) => b.data.at - a.data.at).slice(0, 6);
      return [wait.length || grade.length ? section('مستني ردك', null, list([...wait.map(postItem), ...grade.map(a => h('button', { type: 'button', className: 'item new', onclick: () => result(a) }, h('b', {}, a.data.title), h('div', { className: 'dim' }, 'إجابات مقالية محتاجة تصحيح')))])) : '',
        section('خطة النهارده', btn('مهمة جديدة', () => taskForm(null, today())), t.length ? route(t) : empty('مفيش مهام للنهارده. ضيف أول مهمة.')),
        section('صفحات تذاكروها مع بعض', pages.length > 4 ? btn('كل الصفحات', () => sheet('كل الصفحات', list(pages.map(pageItem)))) : null, pages.length ? list(pages.slice(0, 4).map(pageItem)) : empty(`لما ${student()} تصوّر صفحة وتلخصها، الملخص والأسئلة هيظهروا هنا.`)),
        section('حلت إيه', null, solo.length ? list(solo.map(i => h('button', { type: 'button', className: 'item', onclick: () => result(i) }, h('b', {}, i.data.title), h('div', { className: 'dim' }, `${{ exam: 'امتحان', practice: 'اختبرت نفسها', review: 'مراجعة' }[i.data.kind]} · ${n(scoreOf(i).right)} من ${n(scoreOf(i).total)} · ${when(i.data.at)}`)))) : empty('نتايج الاختبارات والمراجعة هتظهر هنا.'))];
    }, () => all('post').filter(needsParent).length + all('attempt').filter(needsGrade).length + all('page').filter(newPageFor).length],
    plan: ['الخطة', () => {
      const days = Array.from({ length: 17 }, (_, i) => addDays(today(), i - 3)), t = tasksOn(planDay);
      return [h('div', { className: 'days' }, days.map(d => h('button', { type: 'button', 'aria-pressed': d === planDay, className: tasksOn(d).length ? 'has' : '', onclick: () => { planDay = d; render(); } }, fmt(dayDate(d), { weekday: 'short' }), h('b', {}, n(dayDate(d).getDate())), h('i')))),
        section(dayName(planDay), btn('مهمة جديدة', () => taskForm(null, planDay), 'main'), t.length ? route(t) : empty('اليوم ده فاضي.'))];
    }],
    exams: ['الامتحانات', () => [section('الامتحانات', btn('امتحان جديد', () => quizForm(), 'main'), all('quiz').length ? list(all('quiz').reverse().map(quizItem)) : empty('اعمل امتحان بأسئلتك أو من صورة الدرس، ويوصلها في يومه.'))]],
    talk: ['الأسئلة', () => [section('الأسئلة والواجبات', btn('سؤال سريع', () => newPost('ask'), 'main'), all('post').length ? list(all('post').sort((a, b) => lastMsg(b).data.at - lastMsg(a).data.at).map(postItem)) : empty('الواجبات والأسئلة هتتجمع هنا.'))]],
  },
  student: {
    today: ['النهارده', () => {
      const t = tasksOn(today()), late = all('task', x => x.date < today() && x.date >= addDays(today(), -7)).filter(x => !doneOf(x)), ex = all('quiz').filter(z => !attemptsOf(z.id).length), news = all('post').filter(needsStudent);
      return [news.length ? section('جديد ليكي', null, list(news.map(postItem))) : '', section('خطة النهارده', btn('مش فاهمة حاجة', () => newPost('stuck'), 'pink'), t.length ? route(t) : empty('مفيش مهام النهارده.')), ex.length ? section('امتحانات', null, list(ex.map(quizItem))) : '', late.length ? section('فاتك من الأيام اللي فاتت', null, route(late)) : ''];
    }],
    talk: ['أسئلتي', () => [section('أسئلتي وواجباتي', btn('سؤال جديد', () => newPost('stuck'), 'main'), all('post').length ? list(all('post').sort((a, b) => lastMsg(b).data.at - lastMsg(a).data.at).map(postItem)) : empty('ابعتي أي حاجة واقفة معاكي، وهتلاقي الرد هنا.')), all('attempt', a => a.kind === 'exam').length ? section('نتايج امتحاناتي', null, list(all('quiz').filter(z => attemptsOf(z.id).length).reverse().map(quizItem))) : ''], () => all('post').filter(needsStudent).length],
    corner: ['ركني', () => {
      const d = dueNow();
      if (!cornerOn()) return [empty('الركن ده مقفول دلوقتي.')];
      return [section('ذاكري مع نفسك', null, h('div', { className: 'big' }, h('h2', {}, 'عندك صفحة عاوزة تفهميها؟'), h('p', {}, 'صوّريها، وهتطلع لك ملخص وأسئلة عليها.'), btn('صوّري صفحة', newPage))),
        d.length ? section('راجعي غلطاتك', null, h('button', { type: 'button', className: 'item new', onclick: () => runQuiz({ id: 'review', data: { title: 'مراجعة الغلطات' } }, d.slice(0, 10).map(x => ({ ...x, q: one(x.src).data.questions[x.i] })), 'review') }, h('b', {}, `أسئلة جاهزة للمراجعة: ${n(d.length)}`), h('div', { className: 'dim' }, 'السؤال اللي بتحليه صح بيرجع بعد فترة أطول'))) : '',
        section('صفحاتي', null, all('page').length ? list(all('page').reverse().map(pageItem)) : empty('الصفحات اللي تلخصيها هتتحفظ هنا.'))];
    }],
  },
};

function hero(done, total) {
  const N = Math.min(Math.max(total, 0), 9), A = [598, 92], B = [430, 10], C = [250, 170], D = [82, 92];
  const at = t => [0, 1].map(k => (1 - t) ** 3 * A[k] + 3 * (1 - t) ** 2 * t * B[k] + 3 * (1 - t) * t * t * C[k] + t ** 3 * D[k]);
  const p = total ? done / total : 0, path = to => Array.from({ length: 41 }, (_, i) => at(i / 40 * to).map(v => v.toFixed(1)).join(' ')).join(' L');
  const stops = Array.from({ length: N }, (_, i) => { const t = (i + 1) / (N + 1), [x, y] = at(t), on = i < Math.round(p * N); return `<circle cx="${x}" cy="${y}" r="10" fill="${on ? '#ffc93c' : '#0a5f66'}" stroke="${on ? '#ffc93c' : '#fff'}" stroke-width="4"/>`; }).join('');
  const win = (x, y, on) => `<rect x="${x}" y="${y}" width="11" height="14" rx="1.5" fill="${on ? '#ffc93c' : '#2f8087'}"/>`;
  const box = document.createElement('div');
  box.innerHTML = `<svg viewBox="0 0 680 150" role="img" aria-label="طريق اليوم: خلص ${n(done)} من ${n(total)}">
  <g fill="#0d757d"><path d="M560 150V84h22V60h14v-14l5-14 5 14v104z"/><path d="M640 150V98a20 20 0 0 1 40 0v52z"/><path d="M0 150V70h26v80zM30 150V96h16v54zM128 150v-46h22v46z"/></g>
  <g fill="#084a50"><path d="M596 150V74h62v76z"/><path d="M46 150V40l30-10v120zM82 150V74h38v76z"/></g>
  ${win(606, 84, 1)}${win(622, 84, 0)}${win(638, 84, 1)}${win(606, 108, 0)}${win(622, 108, 1)}${win(638, 108, 0)}
  ${win(52, 52, 0)}${win(52, 78, 1)}${win(52, 104, 0)}${win(90, 84, 1)}${win(106, 84, 1)}${win(90, 108, 0)}${win(106, 108, 1)}
  <path d="M${path(1)}" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-dasharray="1 12"/>
  ${p ? `<path d="M${path(p === 1 ? 1 : Math.round(p * N) / (N + 1))}" fill="none" stroke="#ffc93c" stroke-width="7" stroke-linecap="round"/>` : ''}${stops}
  <rect y="146" width="680" height="4" fill="#084a50"/></svg>`;
  return box.firstElementChild;
}

function render() {
  const views = VIEWS[state.role];
  if (state.status === 'out' && live) return welcome();
  if (!views[tab]) tab = 'today';
  const t = tasksOn(today()), done = t.filter(doneOf).length, st = streak(activeDays(), today());
  $('#trial').hidden = live;
  $('#trial').replaceChildren(h('div', { className: 'wrap' }, h('span', {}, 'تجربة ببيانات مثال، على الجهاز ده بس'), h('span', { className: 'seg' }, [['parent', 'شاشة ولي الأمر'], ['student', `شاشة ${student()}`]].map(([r, l]) => h('button', { type: 'button', 'aria-pressed': state.role === r, onclick: async () => { Object.assign(state, { role: r, name: r === 'parent' ? 'ماما' : student() }); await kv.set('me', { role: r, name: state.name }); tab = 'today'; render(); scrollTo(0, 0); } }, l)))));
  $('#top').replaceChildren(h('div', { className: 'wrap' }, h('div', { className: 'bar' }, h('div', {}, h('h1', {}, isParent() ? `يوم ${student()}` : `أهلاً يا ${student()}`), h('p', { className: 'sub' }, t.length ? `خلص ${n(done)} من ${n(t.length)} النهارده` : fmt(new Date(), { weekday: 'long', day: 'numeric', month: 'long' }), st > 1 ? ` · أيام مذاكرة ورا بعض: ${n(st)}` : '')), h('button', { type: 'button', className: 'gear', onclick: settings }, 'الإعدادات')), hero(done, t.length)));
  const off = live && state.status === 'off' ? h('p', { className: 'empty', style: 'margin-bottom:18px' }, `مفيش اتصال. كله محفوظ هنا${S.pending() ? ` وهيتبعت لما النت يرجع (${n(S.pending())})` : ''}.`) : '';
  $('#main').className = 'wrap';
  $('#main').replaceChildren(...[off, tab === 'today' ? pushCard() : '', ...views[tab][1]()].filter(Boolean));
  $('#tabs').replaceChildren(...Object.entries(views).map(([k, [label, , count]]) => { const c = count?.(); return h('button', { type: 'button', 'aria-current': k === tab ? 'page' : null, onclick: () => { tab = k; render(); scrollTo(0, 0); } }, label, c ? h('span', { className: 'badge' }, n(c)) : ''); }));
  const sel = $('.days [aria-pressed=true]'); if (sel) sel.parentNode.scrollLeft = sel.offsetLeft - sel.parentNode.clientWidth / 2 + 30;
}

/* ---------- notifications ---------- */
const canPush = () => live && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const bytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
async function subscribe() {
  const reg = await navigator.serviceWorker.ready, { key } = await S.api('push');
  let sub = await reg.pushManager.getSubscription();
  if (sub && String(new Uint8Array(sub.options.applicationServerKey || [])) !== String(bytes(key))) { await sub.unsubscribe(); sub = null; }
  sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
  await S.api('push', { endpoint: sub.endpoint });
}
async function pushOn() {
  if (await Notification.requestPermission() !== 'granted') { toast('الإشعارات مقفولة. افتحها من إعدادات الموقع في Chrome.'); return render(); }
  try { await subscribe(); local.set('push', true); toast('الإشعارات اشتغلت.'); } catch (e) { toast(e.status ? e.message : 'ما قدرناش نشغل الإشعارات. جرب تاني والنت شغال.'); }
  render();
}
async function pushOff() {
  const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (sub) { await S.api('push', { endpoint: sub.endpoint, off: true }).catch(() => {}); await sub.unsubscribe(); }
  local.set('push', false); toast('الإشعارات اتقفلت على الموبايل ده.');
}
const pushActive = () => canPush() && Notification.permission === 'granted' && local.get('push') === true;
const pushCard = () => canPush() && Notification.permission === 'default' && local.get('push') == null
  ? h('section', { className: 'item' }, h('b', {}, 'تحب التطبيق ينبهك بالجديد؟'), h('p', { className: 'dim', style: 'margin-bottom:10px' }, isParent() ? 'لما توصل صورة حل أو سؤال أو صفحة متلخصة.' : 'لما توصل مهمة أو امتحان أو رد.'), h('div', { className: 'row' }, btn('شغّل الإشعارات', pushOn, 'main'), btn('مش دلوقتي', () => { local.set('push', false); render(); }))) : '';
function pushSettings() {
  if (!live) return [];
  const on = pushActive();
  return [h('h2', {}, 'الإشعارات'), !canPush() ? h('p', { className: 'dim' }, 'المتصفح ده مش بيدعم الإشعارات. افتح التطبيق من Chrome.')
    : Notification.permission === 'denied' ? h('p', { className: 'dim' }, 'الإشعارات ممنوعة للموقع ده. افتحها من إعدادات الموقع في Chrome وارجع هنا.')
    : h('div', { className: 'row' }, on ? [btn('ابعت إشعار تجربة', async () => { try { const r = await S.api('push/test', {}); toast(r.sent ? 'اتبعت. المفروض يوصل خلال ثواني.' : 'ما اتبعتش. اقفل الإشعارات وشغلها تاني.'); } catch (e) { toast(e.message); } }), btn('اقفل الإشعارات', async () => { await pushOff(); closeSheet(); })] : btn('شغّل الإشعارات', async () => { await pushOn(); closeSheet(); }, 'main'))];
}

/* ---------- settings and first run ---------- */
async function settings() {
  const parts = [];
  const push = pushSettings();
  if (isParent()) {
    const name = h('input', { id: 'f-name', value: one('settings')?.data.student || student() }), cor = h('input', { id: 'f-corner', type: 'checkbox', checked: cornerOn() });
    parts.push(h('label', {}, 'اسم البنت في التطبيق', name), h('label', { className: 'row' }, h('span', { className: 'row' }, cor, 'ركن المذاكرة لوحدها (تلخيص الصفحات) مفتوح')), btn('حفظ', async () => { await put('settings', { student: name.value.trim() || 'البنت', corner: cor.checked }, 'settings'); closeSheet(); toast('اتحفظ.'); }, 'main'));
    if (live) {
      const code = h('div'), dev = h('div', { className: 'list' });
      const invite = role => async () => { try { const r = await S.api('invite', { role }); code.replaceChildren(h('p', {}, role === 'student' ? 'كود دخول البنت، صالح ٢٤ ساعة ولمرة واحدة:' : 'كود دخول ولي أمر تاني، صالح ٢٤ ساعة ولمرة واحدة:'), h('div', { className: 'code' }, r.code)); } catch (e) { toast(e.message); } };
      const drawDev = async () => { try { const r = await S.api('devices'); dev.replaceChildren(...r.devices.map(x => h('div', { className: 'item row' }, h('span', {}, h('b', {}, x.name), h('div', { className: 'dim' }, `${x.role === 'parent' ? 'ولي أمر' : 'طالبة'} · من ${when(x.created)}${x.id === r.me ? ' · الجهاز ده' : ''}`)), x.id !== r.me && btn('إلغاء دخوله', () => ask('إلغاء الجهاز', `${x.name} مش هيقدر يدخل من الجهاز ده إلا بكود جديد.`, 'الغِ الدخول', async () => { await S.api('devices/remove', { id: x.id }); drawDev(); }, 'bad'), 'bad')))); } catch { dev.replaceChildren(empty('الأجهزة بتظهر لما النت يكون شغال.')); } };
      parts.push(h('h2', {}, 'ربط موبايل تاني'), h('div', { className: 'row' }, btn('كود للبنت', invite('student'), 'sun'), btn('كود لولي أمر تاني', invite('parent'))), code, h('h2', {}, 'الأجهزة'), dev);
      drawDev();
    }
  }
  parts.push(...push);
  if (!live) parts.push(h('h2', {}, 'التجربة'), btn('رجّع بيانات المثال من الأول', () => ask('مسح التجربة', 'كل اللي اتضاف في التجربة هيتمسح.', 'امسح وابدأ', async () => { await S.reset(); await seed(); closeSheet(); }, 'bad')), server && btn('الدخول بكود', () => { stack.length = 0; dlg.close(); welcome(); }, 'main'));
  else parts.push(h('p', { className: 'dim' }, state.status === 'ok' ? 'كله متزامن.' + (state.version ? ' النسخة: ' + state.version.slice(0, 8) : '') : 'مستني الاتصال بالسيرفر.'));
  sheet('الإعدادات', parts);
}
function welcome() {
  $('#trial').hidden = true; $('#tabs').replaceChildren();
  $('#top').replaceChildren(h('div', { className: 'wrap' }, h('h1', {}, 'مذاكرة سوا'), h('p', { className: 'sub' }, 'خطة وامتحانات وتصحيح، حتى لو كل واحد في بلد'), hero(2, 5)));
  const name = h('input', { id: 'w-name', autocomplete: 'off', placeholder: 'مثلاً: ماما' }), code = h('input', { id: 'w-code', autocomplete: 'off', dir: 'ltr' });
  const go = btn('دخول', async () => {
    if (!code.value.trim()) return toast('اكتب الكود.');
    go.disabled = true;
    try { await S.open('live'); await S.join(code.value.trim(), name.value.trim()); live = true; local.set('mode', 'live'); tab = 'today'; render(); if (isParent() && !one('settings')) settings(); }
    catch (e) { toast(e.status ? e.message : 'مفيش اتصال بالسيرفر.'); go.disabled = false; }
  }, 'main');
  $('#main').className = 'wrap';
  $('#main').replaceChildren(h('div', { className: 'list', style: 'gap:18px' }, h('label', {}, 'اسمك في التطبيق', name), h('label', {}, 'كود الدخول', code), go, h('p', { className: 'dim' }, 'أول ولي أمر بيدخل بالكود السري اللي اتكتب وقت التركيب، وبعدها بيطلع كود لكل موبايل من الإعدادات.'), btn('جرّب على الجهاز ده الأول', () => { local.set('mode', 'demo'); location.reload(); })));
}

/* ---------- sample data for the trial ---------- */
async function samplePhoto() {
  const c = h('canvas', { width: 900, height: 1150 }), x = c.getContext('2d');
  x.fillStyle = '#fdfdf8'; x.fillRect(0, 0, 900, 1150); x.strokeStyle = '#bcd5e6'; x.lineWidth = 2;
  for (let y = 130; y < 1150; y += 70) { x.beginPath(); x.moveTo(0, y); x.lineTo(900, y); x.stroke(); }
  x.strokeStyle = '#e59aa5'; x.beginPath(); x.moveTo(800, 0); x.lineTo(800, 1150); x.stroke();
  x.fillStyle = '#1f3f94'; x.font = '46px Alexandria, sans-serif'; x.direction = 'ltr';
  ['1)  1/2 + 1/4 = 3/4', '2)  2/3 + 1/6 = 5/6', '3)  3/5 + 1/2 = 4/7', '4)  5/8 - 1/4 = 3/8'].forEach((t, i) => x.fillText(t, 90, 255 + i * 210));
  return new Promise(r => c.toBlob(r, 'image/jpeg', .85));
}
async function seed() {
  const me = { ...state }, T = today(), as = (role, name) => Object.assign(state, { role, name }), hr = 36e5, now = Date.now(), girl = window.APP?.student || 'البنت';
  as('parent', 'ماما');
  await put('settings', { student: girl, corner: true }, 'settings');
  const t1 = await put('task', { date: T, subject: 'الرياضيات', title: 'جمع وطرح الكسور، ٤ مسائل', note: 'وحّدي المقامات الأول، وبعدين اجمعي البسط بس.', at: now - 9 * hr });
  await put('task', { date: T, subject: 'العلوم', title: 'قراءة درس اليوم وكتابة ٣ أسئلة عليه', note: '', at: now - 9 * hr + 1 });
  await put('task', { date: T, subject: 'اللغة الإنجليزية', title: 'حفظ ١٠ كلمات من الوحدة', note: '', at: now - 9 * hr + 2 });
  await put('task', { date: addDays(T, 1), subject: 'اللغة العربية', title: 'إعراب ٥ جمل: المبتدأ والخبر', note: '' });
  await put('task', { date: addDays(T, 1), subject: 'الدراسات', title: 'مراجعة الخريطة', note: '' });
  const quiz = await put('quiz', { title: 'اختبار الكسور', subject: 'الرياضيات', date: T, minutes: 10, at: now - 8 * hr, questions: [
    { type: 'mcq', q: 'ناتج ١/٢ + ١/٤ هو:', options: ['٣/٤', '٢/٦', '١/٦', '٢/٤'], answer: 0, why: 'نحوّل ١/٢ إلى ٢/٤، ثم ٢/٤ + ١/٤ = ٣/٤.' },
    { type: 'mcq', q: 'الكسر ٣/٥ يساوي ٦/١٠.', options: ['صح', 'غلط'], answer: 0, why: 'ضربنا البسط والمقام في ٢.' },
    { type: 'open', q: 'ليه لازم نوحّد المقامات قبل جمع كسرين؟', options: [], answer: -1, model: 'عشان نجمع أجزاء متساوية في الحجم.', why: '' }] });
  as('student', girl);
  await put('done', { on: true, at: now - 2 * hr }, 'done-' + t1.id);
  await put('post', { type: 'work', subject: 'الرياضيات', text: 'خلصت المسائل، بس مش متأكدة من التالتة.', photos: [await S.putBlob(await samplePhoto())], task: t1.id, at: now - 2 * hr });
  await put('page', { subject: 'العلوم', title: 'حالات المادة', at: now - 3 * hr, photos: [], summary: ['المادة لها ثلاث حالات شائعة: صلبة وسائلة وغازية.', 'المادة الصلبة لها شكل ثابت وحجم ثابت.', 'المادة السائلة حجمها ثابت وتأخذ شكل الإناء.', 'المادة الغازية تملأ الإناء كله، فلا شكل ثابت لها ولا حجم.'], terms: [{ term: 'الانصهار', meaning: 'تحول المادة من الحالة الصلبة إلى السائلة.' }, { term: 'التبخر', meaning: 'تحول المادة من الحالة السائلة إلى الغازية.' }], questions: [
    { type: 'mcq', q: 'أي حالة لها حجم ثابت وتأخذ شكل الإناء؟', options: ['الصلبة', 'السائلة', 'الغازية', 'كل الحالات'], answer: 1, why: 'السائل يحتفظ بحجمه ويتغير شكله حسب الإناء.' },
    { type: 'mcq', q: 'تحول الثلج إلى ماء اسمه:', options: ['تبخر', 'تجمد', 'انصهار', 'تكثف'], answer: 2, why: 'الانصهار تحول من صلب إلى سائل.' },
    { type: 'open', q: 'لماذا يملأ الغاز الإناء كله؟', options: [], answer: -1, model: 'لأنه ليس له شكل ثابت ولا حجم ثابت.', why: '' }] });
  Object.assign(state, me, me.role === 'student' ? { name: girl } : { name: 'ماما' });
  render();
}

/* ---------- start ---------- */
S.onChange(() => { if (dlg.open) stack.at(-1)?.refresh?.(); else render(); });
(async () => {
  const mode = local.get('mode');
  if (mode === 'live') { live = true; server = true; await S.open('live'); tab = new URLSearchParams(location.search).get('tab') || 'today'; render(); S.sync(); if (pushActive()) subscribe().catch(() => {}); }
  else {
    server = await S.health();
    if (server && mode !== 'demo') return welcome();
    await S.open('demo');
    if (!all('settings').length) { Object.assign(state, { role: 'parent', name: 'ماما' }); await seed(); } else render();
  }
})();
// Outside the start-up above: it must also run for someone who joins with a code on this visit.
const poll = async () => {
  if (!live || document.visibilityState !== 'visible') return;
  await S.sync();
  if (state.stale && !dlg.open && !S.pending()) location.reload(); // a new version is live
};
try {
  navigator.serviceWorker?.addEventListener('message', e => {
    if (e.data?.tab && !dlg.open && live) { tab = e.data.tab; render(); }
    poll();
  });
} catch {} // blocked inside sandboxed previews
setInterval(poll, 15000);
document.addEventListener('visibilitychange', poll); addEventListener('online', poll);
try { if (location.protocol === 'https:' || location.hostname === 'localhost') navigator.serviceWorker?.register('sw.js').catch(() => {}); } catch {} // blocked inside sandboxed previews
