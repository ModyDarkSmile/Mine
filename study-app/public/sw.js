// Network first so updates arrive, cache when offline. API calls are never cached here.
const C = 'sawa-1';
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
