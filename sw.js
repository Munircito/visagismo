// Service worker: la app funciona sin internet después de la primera carga.
// Archivos propios: red primero (llegan las actualizaciones). Librerías y modelos: caché primero.
const VERSION = 'v20';
const PROPIA = 'visagismo-app-' + VERSION;
const EXTERNA = 'visagismo-modelos-v1';
const BASE = ['/', '/index.html', '/app.js', '/medidas.js', '/sync.js', '/config.js', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png'];
const HOSTS_EXTERNOS = ['cdn.jsdelivr.net', 'storage.googleapis.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(PROPIA).then(c => c.addAll(BASE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('visagismo-app-') && k !== PROPIA).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (HOSTS_EXTERNOS.includes(url.hostname)) {
    e.respondWith(caches.open(EXTERNA).then(async c => {
      const hit = await c.match(req);
      if (hit) return hit;
      const resp = await fetch(req);
      if (resp.ok) c.put(req, resp.clone());
      return resp;
    }));
    return;
  }
  if (url.origin !== location.origin) return;
  e.respondWith(fetch(req).then(resp => {
    if (resp.ok) { const copia = resp.clone(); caches.open(PROPIA).then(c => c.put(req, copia)); }
    return resp;
  }).catch(async () => (await caches.match(req)) || (req.mode === 'navigate' ? caches.match('/') : Response.error())));
});
