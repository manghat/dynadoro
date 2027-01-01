// The browser version works offline (docs/SYNC.md). Network first, so an online visit is always current; the copy
// kept from the last visit answers when there's no connection. Only this app's own files: never the sync API.
const CACHE = 'dynadoro-v1';
const FILES = ['./', 'index.html', 'styles.css', 'app.js', 'fx.js', 'dates/core.js', 'dates/ui.js', 'dates/dates.css', 'sync/merge.js', 'sync/client.js'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((all) => Promise.all(all.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith(new URL('./', location).pathname) || e.request.headers.has('range')) return;
  e.respondWith(fetch(e.request).then((res) => {
    if (res.status === 200) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, copy))); }
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || Response.error())));
});
