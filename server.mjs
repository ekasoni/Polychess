import http from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchCommunityStats } from './community-data.js';
import { createNeonStore } from './neon-store.js';
import { playerAction, adminAction, toAppError } from './supabase/functions/_shared/actions.js';
import { createConnectors } from './supabase/functions/_shared/connectors.js';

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
const B2_KEY_ID = process.env.B2_APPLICATION_KEY_ID;
const B2_APPLICATION_KEY = process.env.B2_APPLICATION_KEY;
const B2_BUCKET_ID = process.env.B2_BUCKET_ID;
const B2_BUCKET_NAME = process.env.B2_BUCKET_NAME;
const B2_PUBLIC_URL = String(process.env.B2_PUBLIC_URL || '').replace(/\/$/, '');
const NEON_DATA_API_URL = String(process.env.NEON_DATA_API_URL || '').replace(/\/$/, '');
const NEON_DATABASE_URL = String(process.env.NEON_DATABASE_URL || '').replace(/\/$/, '');
const LEGACY_MEDIA_PUBLIC_BASE = String(process.env.LEGACY_MEDIA_PUBLIC_BASE || 'https://tqjnzkhxgktrjzvnnlqj.supabase.co/storage/v1/object/public/media').replace(/\/$/, '');
let b2AuthCache = null;

function b2Enabled() {
  return Boolean(B2_KEY_ID && B2_APPLICATION_KEY && B2_BUCKET_ID && B2_BUCKET_NAME && B2_PUBLIC_URL);
}
async function b2Authorize() {
  if (b2AuthCache && Date.now() < b2AuthCache.expiresAt) return b2AuthCache;
  const auth = Buffer.from(`${B2_KEY_ID}:${B2_APPLICATION_KEY}`).toString('base64');
  const response = await fetch('https://api.backblazeb2.com/b2api/v3/b2_authorize_account', { headers: { Authorization: `Basic ${auth}` } });
  if (!response.ok) throw new Error(`Backblaze authorization failed (${response.status})`);
  const data = await response.json();
  b2AuthCache = { ...data, expiresAt: Date.now() + 20 * 60_000 };
  return b2AuthCache;
}
async function b2UploadTicket() {
  const auth = await b2Authorize();
  const response = await fetch(`${auth.apiUrl}/b2api/v3/b2_get_upload_url`, { method: 'POST', headers: { Authorization: auth.authorizationToken, 'Content-Type': 'application/json' }, body: JSON.stringify({ bucketId: B2_BUCKET_ID }) });
  if (!response.ok) throw new Error(`Backblaze upload URL failed (${response.status})`);
  return response.json();
}
async function readJson(req) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  if (raw.length > 32_000) throw new Error('Requête trop volumineuse.');
  return JSON.parse(raw || '{}');
}
async function currentUser(req) {
  const bearer = req.headers.authorization;
  if (!NEON_DATA_API_URL || !bearer?.startsWith('Bearer ')) return null;
  try {
    const response = await fetch(`${NEON_DATA_API_URL}/rpc/current_auth_user`, {
      method: 'POST',
      headers: { Authorization: bearer, 'Content-Type': 'application/json', 'Accept-Profile': 'public', 'Content-Profile': 'public' },
      body: '{}',
    });
    if (!response.ok) return null;
    const claims = await response.json();
    const id = claims?.sub || claims?.user_id || null;
    return id ? { id, email: claims.email || null } : null;
  } catch { return null; }
}
async function isAdmin(req) {
  const user = await currentUser(req);
  if (!user) return false;
  try { return await createNeonStore(req.headers.authorization).isAdmin(user.id); }
  catch { return false; }
}

async function actionApi(req, res, adminOnly = false) {
  if (req.method === 'OPTIONS') return respond(res, 204, 'application/json; charset=utf-8', '');
  if (req.method !== 'POST') return respond(res, 405, 'application/json; charset=utf-8', JSON.stringify({ error: { code: 'requete_invalide', message: 'Méthode non autorisée.' } }));
  const user = await currentUser(req);
  if (!user) return respond(res, 401, 'application/json; charset=utf-8', JSON.stringify({ error: { code: 'non_authentifie', message: 'Connectez-vous pour continuer.' } }));
  let body;
  try { body = await readJson(req); }
  catch { return respond(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: { code: 'requete_invalide', message: 'Corps de requête invalide.' } })); }
  const store = createNeonStore(req.headers.authorization);
  try {
    if (adminOnly && !(await store.isAdmin(user.id))) {
      return respond(res, 403, 'application/json; charset=utf-8', JSON.stringify({ error: { code: 'interdit', message: 'Action réservée aux administrateurs.' } }));
    }
    const { action, ...params } = body ?? {};
    const connectors = createConnectors({ userAgent: process.env.USER_AGENT || undefined, lichessToken: process.env.LICHESS_TOKEN || null });
    const result = adminOnly
      ? await adminAction({ action, params, actor: `admin:${user.email || user.id}` }, { store, connectors })
      : await playerAction({ action, params, userId: user.id }, { store, connectors });
    return respond(res, 200, 'application/json; charset=utf-8', JSON.stringify({ data: result }));
  } catch (error) {
    const err = toAppError(error);
    if (err.status >= 500) console.error(adminOnly ? 'admin-api' : 'player-api', error);
    return respond(res, err.status, 'application/json; charset=utf-8', JSON.stringify({ error: { code: err.code, message: err.message } }));
  }
}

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
  if (req.url === '/api/config' && req.method === 'GET') {
    if (!NEON_DATABASE_URL || !NEON_DATA_API_URL) return respond(res, 503, 'application/json; charset=utf-8', JSON.stringify({ error: 'Neon n’est pas encore configuré sur le serveur.' }));
    return respond(res, 200, 'application/json; charset=utf-8', JSON.stringify({
      neonDatabaseUrl: NEON_DATABASE_URL,
      mediaPublicBase: b2Enabled() ? B2_PUBLIC_URL : '',
      legacyMediaPublicBase: LEGACY_MEDIA_PUBLIC_BASE,
    }));
  }
  if (req.url === '/api/player-api' || req.url === '/api/player-api/') return actionApi(req, res, false);
  if (req.url === '/api/admin-api' || req.url === '/api/admin-api/') return actionApi(req, res, true);
  if (req.url === '/api/health' || req.url === '/api/health/') {
    return respond(res, 200, 'application/json; charset=utf-8', JSON.stringify({ status: 'ok' }));
  }
  if (req.url === '/api/media/config' && req.method === 'GET') {
    return respond(res, 200, 'application/json; charset=utf-8', JSON.stringify({ enabled: b2Enabled(), publicUrl: b2Enabled() ? B2_PUBLIC_URL : null }));
  }
  if (req.url === '/api/media/upload-url' && req.method === 'POST') {
    if (!b2Enabled()) return respond(res, 404, 'application/json; charset=utf-8', JSON.stringify({ error: 'Backblaze B2 n’est pas configuré.' }));
    try {
      const user = await currentUser(req);
      if (!user?.id) return respond(res, 401, 'application/json; charset=utf-8', JSON.stringify({ error: 'Connexion requise.' }));
      const { path: objectPath, contentType } = await readJson(req);
      const safePath = String(objectPath || '').replace(/^\/+/, '');
      const isAvatar = safePath.startsWith(`avatars/${user.id}/`);
      if (!safePath || !/^[a-zA-Z0-9/_ .-]+\.[a-zA-Z0-9]+$/.test(safePath) || (!isAvatar && !(await isAdmin(req)))) {
        return respond(res, 403, 'application/json; charset=utf-8', JSON.stringify({ error: 'Upload non autorisé.' }));
      }
      const ticket = await b2UploadTicket();
      return respond(res, 200, 'application/json; charset=utf-8', JSON.stringify({ uploadUrl: ticket.uploadUrl, authorizationToken: ticket.authorizationToken, fileName: safePath, contentType: contentType || 'application/octet-stream', publicUrl: `${B2_PUBLIC_URL}/${safePath}` }));
    } catch (e) {
      return respond(res, 502, 'application/json; charset=utf-8', JSON.stringify({ error: e.message || 'Backblaze indisponible.' }));
    }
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
