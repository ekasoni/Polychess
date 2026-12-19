import http from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchCommunityStats } from './community-data.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'web');
const port = Number(process.env.PORT || 3000);
const mime = {
  '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

function respond(res, status, type, body) {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
  });
  res.end(body);
}

let communityCache = null;
let communityCacheUntil = 0;
let communityPending = null;
async function communityData() {
  if (communityCache && Date.now() < communityCacheUntil) return communityCache;
  if (communityPending) return communityPending;
  communityPending = (async () => {
    const data = await fetchCommunityStats();
    communityCache = data;
    const hasStats = Object.values(data.clubs).some((club) => club.available);
    communityCacheUntil = Date.now() + (hasStats ? 5 * 60_000 : 30_000);
    return data;
  })();
  try { return await communityPending; }
  finally { communityPending = null; }
}

const server = http.createServer(async (req, res) => {
  if (req.url === '/api/health' || req.url === '/api/health/') {
    return respond(res, 200, 'application/json; charset=utf-8', JSON.stringify({ status: 'ok' }));
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return respond(res, 405, 'text/plain; charset=utf-8', 'Méthode non autorisée.');
  }
  const requestPath = new URL(req.url, 'http://localhost').pathname;
  if (requestPath === '/api/community' || requestPath === '/api/community/') {
    try {
      const data = await communityData();
      return respond(res, 200, 'application/json; charset=utf-8', req.method === 'HEAD' ? '' : JSON.stringify(data));
    } catch {
      return respond(res, 503, 'application/json; charset=utf-8', req.method === 'HEAD' ? '' : JSON.stringify({ clubs: {} }));
    }
  }

  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch { return respond(res, 400, 'text/plain; charset=utf-8', 'Adresse invalide.'); }
  if (pathname.includes('\0')) return respond(res, 400, 'text/plain; charset=utf-8', 'Adresse invalide.');
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = path.resolve(root, relative);
  if (file !== root && !file.startsWith(`${root}${path.sep}`)) {
    return respond(res, 403, 'text/plain; charset=utf-8', 'Accès refusé.');
  }

  try {
    if (!statSync(file).isFile()) throw new Error('not a file');
    const headers = {
      'Content-Type': mime[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'DENY',
    };
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).on('error', () => { if (!res.headersSent) respond(res, 500, 'text/plain; charset=utf-8', 'Erreur serveur.'); else res.destroy(); }).pipe(res);
  } catch {
    respond(res, 404, 'text/plain; charset=utf-8', 'Page introuvable.');
  }
});

server.listen(port, '0.0.0.0', () => console.log(`PolyChess prêt sur le port ${port}`));
