// Service worker tối giản: chỉ giữ bản sao các tệp bất biến (thư viện 3D, phông chữ) để lần sau vào nhanh hơn.
// Mọi thứ khác (HTML, API, game.js…) luôn đi thẳng ra mạng nên không bao giờ bị kẹt bản cũ.
const CACHE = 'ln-static-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !/^\/(vendor|fonts)\//.test(u.pathname)) return;
  e.respondWith(caches.open(CACHE).then(async (c) => (await c.match(e.request)) || fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; })));
});
