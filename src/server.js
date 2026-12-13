import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { createConnectors } from './connectors/index.js';
import { createApp } from './app.js';
import { createRouter } from './api.js';
import { AppError } from './errors.js';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };

function ensureAdminToken(config) {
  if (config.adminToken) return config.adminToken;
  const file = path.join(path.dirname(path.resolve(config.dbPath)), 'admin-token.txt');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const token = crypto.randomBytes(24).toString('base64url');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, token + '\n', { mode: 0o600 });
  console.log(`\n  Jeton administrateur créé : ${token}\n  (conservé dans ${file} ; définissez ADMIN_TOKEN pour le remplacer)\n`);
  return token;
}

export function createServer({ config = loadConfig(), db = openDb(config.dbPath), connectors, now = Date.now } = {}) {
  const ctx = createApp({ config, db, connectors: connectors ?? createConnectors(config, { now }), now });
  const adminToken = ensureAdminToken(config);
  const handle = createRouter(ctx, { adminToken });

  // Limitation de débit simple en mémoire (par adresse IP).
  const hits = new Map();
  const limited = (ip, key, max, windowMs) => {
    const k = `${key}|${ip}`; const t = Date.now();
    const arr = (hits.get(k) ?? []).filter((x) => t - x < windowMs);
    arr.push(t); hits.set(k, arr);
    return arr.length > max;
  };
  setInterval(() => { const t = Date.now(); for (const [k, v] of hits) if (!v.some((x) => t - x < 3_600_000)) hits.delete(k); }, 600_000).unref();

  const send = (res, status, body, headers = {}) => {
    const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    res.writeHead(status, { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY', ...headers });
    res.end(data);
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const ip = req.socket.remoteAddress ?? '?';
    try {
      if (url.pathname.startsWith('/api/')) {
        if (req.method !== 'GET' && limited(ip, 'write', 120, 60_000)) throw new AppError(429, 'trop_de_requetes', 'Trop de requêtes. Patientez une minute.');
        if (req.method === 'POST' && url.pathname === '/api/players' && limited(ip, 'create', 10, 3_600_000)) throw new AppError(429, 'trop_de_profils', 'Trop de créations de profil depuis cette adresse.');
        let body = {};
        if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)) {
          const chunks = []; let size = 0;
          for await (const c of req.stream ?? req) { size += c.length; if (size > 1_000_000) throw new AppError(413, 'corps_trop_gros', 'Corps de requête trop volumineux.'); chunks.push(c); }
          const raw = Buffer.concat(chunks).toString('utf8');
          if (raw.trim()) { try { body = JSON.parse(raw); } catch { throw new AppError(400, 'json_invalide', 'JSON invalide.'); } }
        }
        const out = await handle({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body, headers: req.headers });
        return send(res, out.status, out.body, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      }
      // Fichiers statiques de l'interface
      let rel = decodeURIComponent(url.pathname);
      if (rel === '/') rel = '/index.html';
      const file = path.normalize(path.join(PUBLIC_DIR, rel));
      if (!file.startsWith(PUBLIC_DIR) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, 'Introuvable', { 'Content-Type': 'text/plain; charset=utf-8' });
      return send(res, 200, fs.readFileSync(file), { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', 'Content-Security-Policy': "default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'", 'Cache-Control': 'no-cache' });
    } catch (e) {
      if (e instanceof AppError) return send(res, e.status, { error: { code: e.code, message: e.message, details: e.details } }, { 'Content-Type': 'application/json; charset=utf-8' });
      console.error('[http] erreur :', e);
      return send(res, 500, { error: { code: 'erreur_interne', message: 'Erreur interne du serveur.' } }, { 'Content-Type': 'application/json; charset=utf-8' });
    }
  });
  return { server, ctx, adminToken };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const config = loadConfig();
  const { server, ctx } = createServer({ config });
  server.listen(config.port, () => {
    console.log(`PolyChess : http://localhost:${config.port}`);
    ctx.sync.start();
  });
  const stop = () => { ctx.sync.stop(); server.close(() => { ctx.db.close(); process.exit(0); }); setTimeout(() => process.exit(0), 3000).unref(); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
