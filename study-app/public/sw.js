// Network first so updates arrive, cache when offline. API calls are never cached here.
const C = 'sawa-2';
const FILES = ['./', 'style.css', 'config.js', 'app.js', 'store.js', 'media.js', 'logic.js', 'prompt.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'fonts/alexandria-arabic-wght-normal.woff2', 'fonts/alexandria-latin-wght-normal.woff2'];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== C).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(C).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || (e.request.mode === 'navigate' ? caches.match('./') : Response.error()))));
});

// The push carries no text: ask our own server what is new, using this phone's sign-in.
const token = () => new Promise(ok => {
  const r = indexedDB.open('sawa', 1);
  r.onupgradeneeded = () => ['items', 'blobs', 'kv'].forEach(n => r.result.createObjectStore(n));
  r.onerror = () => ok(null);
  r.onsuccess = () => {
    const q = r.result.transaction('kv').objectStore('kv').get('token');
    q.onsuccess = () => { ok(q.result); r.result.close(); };
    q.onerror = () => ok(null);
  };
});
self.addEventListener('push', e => e.waitUntil((async () => {
  let list = [];
  try {
    const r = await fetch('/api/notices', { method: 'POST', headers: { authorization: 'Bearer ' + await token() } });
    if (r.ok) list = (await r.json()).notices;
  } catch {}
  if (!list.length) list = [{ text: 'فيه جديد. افتح التطبيق وشوفه.', tab: 'today' }];
  const last = list.at(-1);
  await self.registration.showNotification('مذاكرة سوا', { body: [...new Set(list.map(n => n.text))].slice(-4).join('\n'), icon: 'icon-192.png', lang: 'ar', dir: 'rtl', tag: list.length > 1 ? 'many' : 'n' + (last.id || 0), data: { tab: last.tab } });
  for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage({ news: true });
})()));
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const tab = e.notification.data?.tab || 'today';
  e.waitUntil((async () => {
    const [c] = await self.clients.matchAll({ type: 'window' });
    if (c) { c.postMessage({ tab }); return c.focus(); }
    return self.clients.openWindow('./?tab=' + tab);
  })());
});
