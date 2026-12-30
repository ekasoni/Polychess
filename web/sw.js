// Cache limité aux ressources statiques ; les données Supabase restent toujours en réseau.
const CACHE = 'polychess-v9';
const SHELL = ['./', 'index.html', 'css/app.css', 'css/player.css', 'css/admin.css', 'css/polish.css', 'css/academy.css', 'js/intro.js', 'assets/logo-polychess.png?v=2', 'assets/logo-polychess-intro.png', 'assets/hero-background.jpg', 'assets/favicon.png',
  'assets/club-carousel/slide-1.webp', 'assets/club-carousel/slide-2.webp', 'assets/club-carousel/slide-3.webp',
  'assets/club-carousel/slide-4.webp', 'assets/club-carousel/slide-5.webp', 'assets/club-carousel/slide-6.webp'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith('polychess-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return;
  const isCode = /\.(js|css|html)$/.test(url.pathname) || url.pathname.endsWith('/');
  if (isCode) {
    e.respondWith(fetch(req).then((r) => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return r;
    }).catch(() => caches.match(req).then((m) => m || caches.match('index.html'))));
  } else {
    e.respondWith(caches.match(req).then((m) => m || fetch(req).then((r) => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return r;
    })));
  }
});
