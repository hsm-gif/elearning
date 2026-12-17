// Service worker : met en cache l'interface pour un chargement rapide et un affichage hors ligne.
// Les données (API) et les vidéos passent toujours par le réseau.
const CACHE = 'formation-eriparto-v1';
const SHELL = ['/', '/index.html', '/styles.css', '/app.js', '/manifest.webmanifest', '/assets/img/logo_saieg_web.png', '/assets/img/icon-192.png',
  '/assets/fonts/Sora-Regular.ttf', '/assets/fonts/Sora-Bold.ttf', '/assets/fonts/DMSans-Regular.ttf', '/assets/fonts/DMSans-Bold.ttf'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/xapi/') || url.pathname.startsWith('/media/')) return;
  // réseau d'abord, cache en secours
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); if (r.ok) caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request).then((r) => r || caches.match('/index.html'))));
});
