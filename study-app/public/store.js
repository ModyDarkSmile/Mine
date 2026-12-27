// Local-first store: every screen reads from here; sync runs behind it when a server is connected.
let db, mode = 'demo', token = null, busy = false, again = false;
export const items = new Map();
export const state = { role: 'parent', name: '', status: 'local', stale: false };
let version = null;
const subs = new Set(), mem = { items: new Map(), blobs: new Map(), kv: new Map() };
export const onChange = f => subs.add(f);
const tell = () => subs.forEach(f => f());

const rq = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const st = (name, w) => db.transaction(name, w ? 'readwrite' : 'readonly').objectStore(name);
const get = (s, k) => db ? rq(st(s).get(k)) : Promise.resolve(mem[s].get(k));
const set = (s, k, v) => db ? rq(st(s, 1).put(v, k)) : Promise.resolve(void mem[s].set(k, v));
const del = (s, k) => db ? rq(st(s, 1).delete(k)) : Promise.resolve(void mem[s].delete(k));
export const kv = { get: k => get('kv', k), set: (k, v) => set('kv', k, v), del: k => del('kv', k) };

export const uid = p => p + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export async function open(m) {
  mode = m; items.clear();
  try {
    const r = indexedDB.open(m === 'demo' ? 'sawa-demo' : 'sawa', 1);
    r.onupgradeneeded = () => ['items', 'blobs', 'kv'].forEach(n => r.result.createObjectStore(n));
    db = await rq(r);
    for (const it of await rq(st('items').getAll())) items.set(it.id, it);
  } catch { db = null; }
  token = m === 'demo' ? null : await kv.get('token');
  const me = await kv.get('me');
  if (me) Object.assign(state, me);
  state.status = m === 'demo' ? 'local' : token ? 'wait' : 'out';
  return !!token || m === 'demo';
}

export async function reset() {
  items.clear();
  if (db) for (const s of ['items', 'blobs', 'kv']) await rq(st(s, 1).clear());
  else Object.values(mem).forEach(m => m.clear());
}

export function all(kind, f = () => true) {
  return [...items.values()].filter(i => i.kind === kind && !i.data.gone && f(i.data, i)).sort((a, b) => a.data.at - b.data.at);
}
export const one = id => { const i = items.get(id); return i && !i.data.gone ? i : null; };

export async function put(kind, data, id = uid(kind)) {
  const old = items.get(id);
  const it = { id, kind, role: old?.role || state.role, updated: Math.max(Date.now(), (old?.updated || 0) + 1), dirty: 1,
    data: { at: Date.now(), by: state.name, ...old?.data, ...data } };
  items.set(id, it);
  await set('items', id, it);
  tell(); sync();
  return it;
}
export const remove = id => { const i = items.get(id); return i && put(i.kind, { gone: true }, id); };

export async function putBlob(blob) {
  const id = uid('b');
  await set('blobs', id, { blob, up: mode === 'demo' ? 1 : 0 });
  if (mode !== 'demo') await kv.set('upload', [...(await kv.get('upload') || []), id]);
  return id;
}
const urls = new Map();
export async function blobUrl(id) {
  if (urls.has(id)) return urls.get(id);
  const b = await getBlob(id);
  if (!b) return null;
  const u = URL.createObjectURL(b);
  urls.set(id, u);
  return u;
}
export async function getBlob(id) {
  const local = await get('blobs', id);
  if (local) return local.blob;
  if (!token) return null;
  const r = await call('blob/' + id).catch(() => null);
  if (!r?.ok) return null;
  const blob = await r.blob();
  await set('blobs', id, { blob, up: 1 });
  return blob;
}

const call = (path, o = {}) => fetch('/api/' + path, { ...o, headers: { ...(token && { authorization: 'Bearer ' + token }), ...o.headers } });
export async function api(path, body) {
  const r = await call(path, body && { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error || 'السيرفر ما ردش.'), { status: r.status });
  return d;
}
export async function health() {
  try { const r = await fetch('/api/health'); const d = await r.json(); return d.app === 'mozakra-sawa' ? d : null; } catch { return null; }
}
export async function join(code, name) {
  const d = await api('join', { code, name });
  token = d.token;
  Object.assign(state, { role: d.role, name: d.name, status: 'wait' });
  await kv.set('token', token);
  await kv.set('me', { role: d.role, name: d.name });
  await sync();
}

async function push() {
  let ids = await kv.get('upload') || [];
  for (const id of ids) {
    const b = await get('blobs', id);
    if (b) {
      const r = await call('blob/' + id, { method: 'PUT', body: b.blob, headers: { 'content-type': b.blob.type } });
      if (r.status === 401) throw Object.assign(new Error(), { status: 401 });
      if (!r.ok && r.status >= 500) throw new Error();
    }
    await kv.set('upload', (await kv.get('upload')).filter(x => x !== id));
  }
  for (;;) {
    const batch = [...items.values()].filter(i => i.dirty).slice(0, 50);
    if (!batch.length) return;
    await api('items', { items: batch.map(({ id, kind, data, updated }) => ({ id, kind, data, updated })) });
    for (const b of batch) {
      const now = items.get(b.id);
      if (now.updated !== b.updated) continue; // edited again while sending
      const { dirty, ...clean } = now;
      items.set(b.id, clean);
      await set('items', b.id, clean);
    }
  }
}
async function pull() {
  let changed = false;
  for (;;) {
    const d = await api('sync?since=' + (await kv.get('seq') || 0));
    if (version && d.version && version !== d.version) state.stale = true;
    state.version = version ||= d.version;
    for (const r of d.items) {
      const mine = items.get(r.id);
      if (!(mine?.dirty && mine.updated > r.updated)) {
        const it = { id: r.id, kind: r.kind, role: r.role, data: r.data, updated: r.updated };
        if (JSON.stringify(mine?.data) !== JSON.stringify(it.data)) changed = true;
        items.set(r.id, it);
        await set('items', r.id, it);
      }
      await kv.set('seq', r.seq);
    }
    if (!d.more) return changed;
  }
}
export async function sync() {
  if (mode === 'demo' || !token) return;
  if (busy) { again = true; return; }
  busy = true;
  const was = state.status;
  let changed = false;
  try { await push(); changed = await pull(); state.status = 'ok'; }
  catch (e) { state.status = e.status === 401 ? 'out' : 'off'; if (e.status === 401) { token = null; await kv.del('token'); } }
  busy = false;
  if (changed || was !== state.status) tell();
  if (again) { again = false; sync(); }
}
export const pending = () => [...items.values()].filter(i => i.dirty).length;
