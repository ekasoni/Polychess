// Cache limité aux ressources statiques ; les données Supabase restent toujours en réseau.
const CACHE = 'polychess-v21';
const SHELL = ['./', 'index.html', 'css/app.css', 'css/player.css', 'css/admin.css', 'css/polish.css', 'css/academy.css', 'css/chess.css', 'css/theme.css', 'css/liquid-glass.css', 'css/home.css', 'css/interclubs.css', 'css/netflix-videos.css', 'js/palette.js', 'js/intro.js', 'assets/logo-polychess.png?v=2', 'assets/hero-background.jpg', 'assets/favicon.png',
  'assets/club-carousel/slide-1.webp', 'assets/club-carousel/slide-2.webp', 'assets/club-carousel/slide-3.webp',
  'assets/club-carousel/slide-4.webp', 'assets/club-carousel/slide-5.webp', 'assets/club-carousel/slide-6.webp'];

function cacheSuccessfulResponse(event, request, response) {
  const cacheControl = response.headers.get('Cache-Control') || '';
  if (response.status !== 200 || /\b(?:no-store|private)\b/i.test(cacheControl)) return response;
  event.waitUntil(caches.open(CACHE)
    .then((cache) => cache.put(request, response.clone()))
    .catch(() => {}));
  return response;
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE)
    .then((cache) => Promise.all(SHELL.map((resource) => cache.add(resource).catch(() => null))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((key) => key.startsWith('polychess-') && key !== CACHE).map((key) => caches.delete(key))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return;

  const isCode = /\.(js|css|html)$/.test(url.pathname);
  if (isCode || request.mode === 'navigate') {
    event.respondWith(fetch(request)
      .then((response) => cacheSuccessfulResponse(event, request, response))
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        if (request.mode === 'navigate') {
          return (await caches.match(new URL('index.html', self.registration.scope))) || Response.error();
        }
        return Response.error();
      }));
    return;
  }

  event.respondWith(caches.match(request).then((cached) => {
    if (cached) return cached;
    return fetch(request).then((response) => cacheSuccessfulResponse(event, request, response));
  }));
});
