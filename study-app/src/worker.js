import { study } from './ai.js';
import { keys, notify, describe, validEndpoint } from './push.js';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS devices (hash TEXT PRIMARY KEY, id TEXT, role TEXT, name TEXT, created INTEGER)`,
  `CREATE TABLE IF NOT EXISTS invites (hash TEXT PRIMARY KEY, role TEXT, expires INTEGER)`,
  `CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, kind TEXT, role TEXT, data TEXT, updated INTEGER, seq INTEGER)`,
  `CREATE INDEX IF NOT EXISTS items_seq ON items (seq)`,
  `CREATE TABLE IF NOT EXISTS blobs (id TEXT PRIMARY KEY, type TEXT, body BLOB, created INTEGER)`,
  `CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT)`,
  `CREATE TABLE IF NOT EXISTS subs (endpoint TEXT PRIMARY KEY, device TEXT, created INTEGER)`,
  `CREATE TABLE IF NOT EXISTS notices (id INTEGER PRIMARY KEY, device TEXT, text TEXT, tab TEXT, created INTEGER)`,
  `CREATE TABLE IF NOT EXISTS counters (key TEXT PRIMARY KEY, n INTEGER, created INTEGER)`,
];
const PARENT = ['task', 'post', 'reply', 'quiz', 'grade', 'settings', 'page', 'attempt', 'done'];
const STUDENT = ['done', 'post', 'reply', 'attempt', 'page'];
const ID = /^[a-z0-9-]{4,80}$/;
const DAY = 864e5;

let ready;
const init = db => (ready ??= db.batch(SCHEMA.map(q => db.prepare(q))).catch(e => { ready = null; throw e; }));

const json = (data, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
const fail = (status, error) => json({ error }, status);
const hash = async t => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map(b => b.toString(16).padStart(2, '0')).join('');
const random = (n, abc) => [...crypto.getRandomValues(new Uint8Array(n))].map(b => abc[b % abc.length]).join('');
const CODE = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 letters, none that look alike

// Adds one to a counter and returns the new total.
const bump = async (db, key) => (await db.prepare(
  `INSERT INTO counters VALUES (?1, 1, ?2) ON CONFLICT(key) DO UPDATE SET n = n + 1 RETURNING n`).bind(key, Date.now()).first()).n;

async function join(req, env) {
  const { code = '', name = '' } = await req.json();
  const slot = 'join-' + Math.floor(Date.now() / 36e5);
  const tries = await env.DB.prepare(`SELECT n FROM counters WHERE key = ?`).bind(slot).first();
  if (tries?.n >= 20) return fail(429, 'محاولات كتير غلط. جرب بعد ساعة.');
  const given = String(code).trim(), h = await hash(given.toUpperCase());
  let role = null;
  if ((env.SETUP_CODE || '').length >= 8 && await hash(given) === await hash(env.SETUP_CODE)) role = 'parent';
  else role = (await env.DB.prepare(`DELETE FROM invites WHERE hash = ? AND expires > ? RETURNING role`).bind(h, Date.now()).first())?.role;
  if (!role) { await bump(env.DB, slot); return fail(403, 'الكود غلط أو انتهت مدته.'); }
  const token = random(43, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_');
  const who = String(name).trim().slice(0, 30) || (role === 'parent' ? 'ولي الأمر' : 'الطالبة');
  await env.DB.prepare(`INSERT INTO devices VALUES (?, ?, ?, ?, ?)`).bind(await hash(token), random(8, CODE), role, who, Date.now()).run();
  return json({ token, role, name: who });
}

async function saveItems(req, env, me, ctx) {
  const { items } = await req.json();
  if (!Array.isArray(items) || items.length > 50) return fail(400, 'bad items');
  const saved = [], refused = [], fresh = [];
  for (const it of items) {
    const body = JSON.stringify(it?.data ?? null);
    const allowed = me.role === 'parent' ? PARENT : STUDENT;
    const okData = it && ID.test(it.id) && allowed.includes(it.kind) && Number.isFinite(it.updated) && body.length < 80_000
      && !(me.role === 'student' && ((it.kind === 'post' && it.data?.type === 'ask') || (it.kind === 'reply' && it.data?.mark)));
    if (!okData) { refused.push(it?.id); continue; }
    const old = await env.DB.prepare(`SELECT role, kind FROM items WHERE id = ?`).bind(it.id).first();
    if (old && (old.kind !== it.kind || (me.role === 'student' && old.role !== 'student'))) { refused.push(it.id); continue; }
    const data = JSON.stringify({ ...it.data, by: old && it.data?.by ? it.data.by : me.name });
    await env.DB.prepare(
      `INSERT INTO items VALUES (?1, ?2, ?3, ?4, ?5, (SELECT COALESCE(MAX(seq), 0) + 1 FROM items))
       ON CONFLICT(id) DO UPDATE SET data = ?4, updated = ?5, seq = (SELECT MAX(seq) + 1 FROM items) WHERE excluded.updated >= items.updated`)
      .bind(it.id, it.kind, me.role, data, Math.min(it.updated, Date.now() + 6e4)).run();
    saved.push(it.id);
    if (!old && !it.data?.gone) fresh.push(it);
  }
  const notes = new Map(); // one line per kind, however many items arrived together
  for (const it of fresh) if (!notes.has(it.kind)) { const n = describe(it.kind, it.data, me, fresh.filter(x => x.kind === it.kind).length); if (n) notes.set(it.kind, n); }
  ctx.waitUntil(notify(env.DB, new URL(req.url).origin, { role: me.role === 'parent' ? 'student' : 'parent' }, [...notes.values()]).catch(e => console.error('notify', e?.message)));
  return json({ saved, refused });
}

async function ai(req, env, me) {
  if (!env.ANTHROPIC_API_KEY) return json({ ok: false, problem: 'ميزة الذكاء الاصطناعي لسه مش متفعلة على السيرفر.' });
  const b = await req.json();
  const mode = b.mode === 'exam' ? 'exam' : 'page';
  if (me.role === 'student') {
    const set = await env.DB.prepare(`SELECT data FROM items WHERE id = 'settings'`).first();
    if (mode === 'exam' || (set && JSON.parse(set.data).corner === false)) return fail(403, 'الميزة دي مقفولة.');
  }
  const images = Array.isArray(b.images) ? b.images : [];
  if (images.length > 3 || images.some(i => typeof i !== 'string' || i.length > 2_200_000 || !i.startsWith('/9j/'))) return fail(400, 'صور غير صالحة.');
  if (!images.length && !String(b.text || '').trim()) return fail(400, 'محتاجين صورة أو نص.');
  if (await bump(env.DB, 'ai-' + new Date().toISOString().slice(0, 10)) > (+env.AI_PER_DAY || 30)) return json({ ok: false, problem: 'خلصنا عدد الصفحات المسموح النهارده. نكمل بكرة.' });
  return json(await study(env, { mode, subject: b.subject, count: b.count, text: b.text, images }));
}

async function api(req, env, path, ctx) {
  if (path === 'health') return json({ app: 'mozakra-sawa', ai: !!env.ANTHROPIC_API_KEY });
  await init(env.DB);
  const m = req.method;
  if (path === 'join' && m === 'POST') return join(req, env);

  const token = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
  const me = token && await env.DB.prepare(`SELECT id, role, name FROM devices WHERE hash = ?`).bind(await hash(token)).first();
  if (!me) return fail(401, 'محتاج دخول من جديد.');
  const parent = me.role === 'parent';

  if (path === 'sync' && m === 'GET') {
    const since = +new URL(req.url).searchParams.get('since') || 0;
    const { results } = await env.DB.prepare(`SELECT * FROM items WHERE seq > ? ORDER BY seq LIMIT 200`).bind(since).all();
    return json({ role: me.role, name: me.name, version: env.VERSION?.id || '', more: results.length === 200, items: results.map(r => ({ ...r, data: JSON.parse(r.data) })) });
  }
  if (path === 'items' && m === 'POST') return saveItems(req, env, me, ctx);
  if (path === 'ai' && m === 'POST') return ai(req, env, me);

  if (path.startsWith('blob/')) {
    const id = path.slice(5);
    if (!ID.test(id)) return fail(400, 'bad id');
    if (m === 'PUT') {
      const type = (req.headers.get('content-type') || '').split(';')[0];
      if (!/^(image\/jpeg|audio\/(webm|mp4|ogg))$/.test(type)) return fail(415, 'نوع الملف مش مدعوم.');
      const body = await req.arrayBuffer();
      if (!body.byteLength || body.byteLength > 1_800_000) return fail(413, 'الملف كبير.');
      await env.DB.prepare(`INSERT INTO blobs VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`).bind(id, type, body, Date.now()).run();
      return json({ ok: true });
    }
    if (m === 'GET') {
      const b = await env.DB.prepare(`SELECT type, body FROM blobs WHERE id = ?`).bind(id).first();
      if (!b) return fail(404, 'مش موجود.');
      return new Response(new Uint8Array(b.body), { headers: { 'content-type': b.type, 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=31536000' } });
    }
  }

  if (path === 'push' && m === 'GET') return json({ key: (await keys(env.DB)).pub });
  if (path === 'push' && m === 'POST') {
    const { endpoint, off } = await req.json();
    if (typeof endpoint !== 'string' || !validEndpoint(endpoint, env.PUSH_TEST_ORIGIN)) return fail(400, 'المتصفح ده مش مدعوم للإشعارات.');
    if (off) await env.DB.prepare(`DELETE FROM subs WHERE endpoint = ? AND device = ?`).bind(endpoint, me.id).run();
    else await env.DB.prepare(`INSERT INTO subs VALUES (?1, ?2, ?3) ON CONFLICT(endpoint) DO UPDATE SET device = ?2`).bind(endpoint, me.id, Date.now()).run();
    return json({ ok: true });
  }
  if (path === 'push/test' && m === 'POST') return json({ sent: await notify(env.DB, new URL(req.url).origin, { device: me.id }, [{ text: 'الإشعارات شغالة', tab: 'today' }]) });
  if (path === 'notices' && m === 'POST') {
    const { results } = await env.DB.prepare(`DELETE FROM notices WHERE device = ? RETURNING id, text, tab`).bind(me.id).all();
    return json({ notices: results.sort((a, b) => a.id - b.id) });
  }

  if (path === 'invite' && m === 'POST' && parent) {
    const { role } = await req.json();
    if (!['parent', 'student'].includes(role)) return fail(400, 'bad role');
    const code = random(10, CODE);
    await env.DB.prepare(`INSERT INTO invites VALUES (?, ?, ?)`).bind(await hash(code), role, Date.now() + DAY).run();
    return json({ code });
  }
  if (path === 'devices' && m === 'GET' && parent) {
    const { results } = await env.DB.prepare(`SELECT id, role, name, created FROM devices ORDER BY created`).all();
    return json({ me: me.id, devices: results });
  }
  if (path === 'devices/remove' && m === 'POST' && parent) {
    const { id } = await req.json();
    await env.DB.batch(['devices WHERE id', 'subs WHERE device', 'notices WHERE device'].map(q => env.DB.prepare(`DELETE FROM ${q} = ?`).bind(String(id))));
    return json({ ok: true });
  }
  return fail(404, 'مش موجود.');
}

export default {
  async fetch(req, env, ctx) {
    const { pathname } = new URL(req.url);
    if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try { return await api(req, env, pathname.slice(5), ctx); }
    catch (e) {
      if (e instanceof SyntaxError) return fail(400, 'bad json');
      console.error('api error', pathname, e?.message);
      return fail(500, 'حصل خطأ في السيرفر.');
    }
  },
  async scheduled(_event, env) {
    await init(env.DB);
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM blobs WHERE created < ?`).bind(Date.now() - 60 * DAY),
      env.DB.prepare(`DELETE FROM invites WHERE expires < ?`).bind(Date.now()),
      env.DB.prepare(`DELETE FROM notices WHERE created < ?`).bind(Date.now() - 7 * DAY),
      env.DB.prepare(`DELETE FROM counters WHERE created < ?`).bind(Date.now() - 3 * DAY),
    ]);
  },
};
