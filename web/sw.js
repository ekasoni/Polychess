// Service worker prudent : on ne met en cache que les fichiers statiques du site.
// Les données (Supabase) ne sont JAMAIS servies depuis le cache : un classement périmé serait trompeur.
const CACHE = 'polychess-v2';
const SHELL = ['./', 'index.html', 'css/app.css', 'css/player.css', 'css/admin.css', 'assets/logo-256.png', 'assets/favicon.png'];

self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const req = e.request; const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;          // Supabase, CDN, polices : réseau seul
  const isCode = /\.(js|css|html)$/.test(url.pathname) || url.pathname.endsWith('/');
  if (isCode) { // réseau d'abord : une mise à jour du site est visible tout de suite ; le cache sert hors ligne
    e.respondWith(fetch(req).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); return r; }).catch(() => caches.match(req).then((m) => m || caches.match('index.html'))));
  } else { // images et icônes : cache d'abord
    e.respondWith(caches.match(req).then((m) => m || fetch(req).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); return r; })));
  }
});
