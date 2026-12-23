// Service worker mínimo: app instalable y shell disponible sin señal.
// Estáticos: red primero, caché como respaldo. La API nunca se cachea.
const CACHE = 'gym-fer-v2';
const SHELL = ['/', '/index.html', '/app.css?v=2', '/app.js?v=2', '/session.js?v=2', '/plans.js?v=2', '/manifest.webmanifest', '/icons/icon-192.png', '/vendor/chart.umd.js?v=4.5'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname === '/health') return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) caches.open(CACHE).then((c) => c.put(e.request, res.clone()));
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('/index.html')))
  );
});
