import { AppError, badRequest, forbidden, notFound, unauthorized } from './errors.js';
import { CATEGORIES, PLATFORMS, parseJson, safeEqual, monthRange, DAY } from './util.js';
import { NOTIFICATION_KINDS } from './notify.js';
import { AWARD_LABEL } from './awards.js';
import { STATUS_LABEL } from './tournaments.js';

const int = (v, label = 'identifiant') => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw badRequest(`${label} invalide.`);
  return n;
};
const bool = (v) => v === '1' || v === 'true' || v === true;

export function createRouter(ctx, { adminToken }) {
  const { db } = ctx;
  const routes = [];
  const add = (method, pattern, auth, handler) => {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:([a-z]+)/gi, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
    routes.push({ method, re, keys, auth, handler });
  };

  // ------------------------------------------------------------------ public
  add('GET', '/api/health', 'public', () => ({ ok: true, time: ctx.now() }));
  add('GET', '/api/config', 'public', () => ({
    categories: CATEGORIES, platforms: PLATFORMS,
    minRankedGames: ctx.config.awards.minRankedGames,
    staleAfterHours: ctx.config.sync.staleAfterMs / 3_600_000,
    kinds: NOTIFICATION_KINDS, awardLabels: AWARD_LABEL, statusLabels: STATUS_LABEL,
    capabilities: Object.fromEntries(Object.entries(ctx.connectors).map(([k, c]) => [k, c.capabilities])),
    seasons: db.prepare('SELECT * FROM seasons ORDER BY starts_at DESC').all(),
  }));
  add('GET', '/api/rankings', 'public', ({ query }) => ctx.ratings.rankings({
    scope: query.scope || 'reference', category: query.category || 'blitz', eligibleOnly: bool(query.eligible), month: query.month, season: query.season, limit: Math.min(Number(query.limit) || 100, 500),
  }));
  add('GET', '/api/players', 'public', ({ query }) => ctx.ratings.listPlayers({ search: query.search }));
  add('GET', '/api/players/:id', 'public', ({ params }) => ctx.ratings.profile(params.id));
  add('GET', '/api/players/:id/ratings', 'public', ({ params }) => ctx.ratings.profile(params.id).ratings);
  add('GET', '/api/players/:id/history', 'public', ({ params, query }) => { ctx.ratings.profile(params.id); return ctx.ratings.history(params.id, { category: query.category || 'blitz', days: query.days }); });
  add('GET', '/api/tournaments', 'public', ({ query, isAdmin }) => ctx.tournaments.list({ status: query.status }).concat(isAdmin && bool(query.all) ? db.prepare("SELECT t.*, 0 AS registered, 0 AS waitlisted FROM tournaments t WHERE status = 'draft' AND COALESCE(created_by, '') != 'démo'").all().map((t) => ({ ...t, status_label: STATUS_LABEL.draft })) : []));
  add('GET', '/api/tournaments/:id', 'public', ({ params, isAdmin }) => ctx.tournaments.detail(int(params.id), { includeDraft: isAdmin }));
  add('GET', '/api/tournaments/:id/results', 'public', ({ params }) => ctx.tournaments.results(int(params.id)));
  add('GET', '/api/awards', 'public', ({ query }) => ({ ...ctx.awards.list(query.month), months: ctx.awards.months() }));
  add('GET', '/api/seasons', 'public', () => db.prepare('SELECT * FROM seasons ORDER BY starts_at DESC').all());

  // ------------------------------------------------------------------ joueur
  add('POST', '/api/players', 'public', ({ body }) => ({ __status: 201, ...ctx.players.createPlayer(body) }));
  add('GET', '/api/me', 'player', ({ player }) => {
    const id = player.id;
    const base = db.prepare('SELECT id, display_name, country, avatar_url, status, notif_prefs FROM players WHERE id = ?').get(id);
    const accounts = db.prepare("SELECT id, platform, username, status, verified_at, last_checked_at, games_synced_at FROM external_accounts WHERE player_id = ? AND status != 'revoked'").all(id);
    const notifications = db.prepare('SELECT id, kind, title, body, created_at, read_at FROM notifications WHERE player_id = ? ORDER BY created_at DESC, id DESC LIMIT 50').all(id);
    const registrations = db.prepare('SELECT r.tournament_id, t.name, r.polyfun_status, r.external_status, t.external_url FROM registrations r JOIN tournaments t ON t.id = r.tournament_id WHERE r.player_id = ? AND r.polyfun_status IN (\'registered\',\'waitlist\')').all(id);
    return { player: { ...base, notif_prefs: parseJson(base.notif_prefs, {}) }, accounts, notifications, registrations };
  });
  add('PATCH', '/api/players/:id', 'player', ({ params, body }) => ctx.players.updateProfile(params.id, body));
  add('POST', '/api/players/:id/accounts', 'player', async ({ params, body }) => ({ __status: 201, ...(await ctx.players.linkAccount(params.id, body.platform, body.username)) }));
  add('POST', '/api/players/:id/accounts/:aid/verify', 'player', ({ params }) => ctx.players.verifyAccount(params.id, int(params.aid)));
  add('DELETE', '/api/players/:id/accounts/:aid', 'player', ({ params, actor }) => ctx.players.revokeAccount(params.id, int(params.aid), actor));
  add('POST', '/api/sync/:playerId', 'player', ({ params }) => {
    const accs = db.prepare("SELECT id, platform FROM external_accounts WHERE player_id = ? AND status IN ('pending','verified')").all(params.playerId);
    if (!accs.length) throw new AppError(422, 'aucun_compte', 'Ajoutez un pseudo à importer.');
    // Limite : une demande manuelle toutes les 10 minutes par joueur (respect des API).
    const now = ctx.now();
    const last = db.prepare('SELECT manual_sync_requested_at FROM players WHERE id = ?').get(params.playerId)?.manual_sync_requested_at;
    if (last != null && last > now - 10 * 60_000) throw new AppError(429, 'trop_frequent', 'Une synchronisation manuelle a déjà été demandée il y a moins de 10 minutes.');
    const queued = { sync_account: [], sync_games: [] };
    for (const a of accs) {
      queued.sync_account.push(ctx.sync.enqueue('sync_account', { playerId: params.playerId, accountId: a.id, platform: a.platform, dedupe: true }));
      queued.sync_games.push(ctx.sync.enqueue('sync_games', { playerId: params.playerId, accountId: a.id, platform: a.platform, dedupe: true }));
    }
    db.prepare('UPDATE players SET manual_sync_requested_at = ? WHERE id = ?').run(now, params.playerId);
    return { __status: 202, queued, queuedAt: now };
  });
  add('POST', '/api/notifications/read', 'player', ({ player }) => { db.prepare('UPDATE notifications SET read_at = ? WHERE player_id = ? AND read_at IS NULL').run(ctx.now(), player.id); return { ok: true }; });
  add('POST', '/api/tournaments/:id/register', 'player', async ({ params, player }) => ({ __status: 201, ...(await ctx.tournaments.register(int(params.id), player.id)) }));
  add('DELETE', '/api/tournaments/:id/register', 'player', ({ params, player }) => ctx.tournaments.withdraw(int(params.id), player.id));
  add('POST', '/api/results/:id/contest', 'player', ({ params, player, body }) => ctx.tournaments.contestGame(int(params.id), player.id, body.reason));

  // ------------------------------------------------------------------ administration
  add('POST', '/api/tournaments', 'admin', ({ body, actor }) => ({ __status: 201, ...ctx.tournaments.create(body, actor) }));
  add('PATCH', '/api/tournaments/:id', 'admin', ({ params, body, actor }) => ctx.tournaments.update(int(params.id), body, actor));
  add('POST', '/api/tournaments/:id/transition', 'admin', ({ params, body, actor }) => ctx.tournaments.transition(int(params.id), body.to, actor, body.reason));
  add('POST', '/api/tournaments/:id/external', 'admin', ({ params, body, actor }) => ctx.tournaments.associateExternal(int(params.id), body.value, actor));
  add('POST', '/api/tournaments/:id/external/create', 'admin', ({ params, actor }) => ctx.tournaments.createExternal(int(params.id), actor));
  add('POST', '/api/tournaments/:id/collect', 'admin', ({ params }) => ({ __status: 202, job: ctx.sync.enqueue('collect_tournament', { tournamentId: int(params.id), platform: ctx.tournaments.get(int(params.id)).platform, dedupe: true }) }));
  add('POST', '/api/tournaments/:id/games/import', 'admin', ({ params, body, actor }) => ctx.tournaments.importGames(int(params.id), body.games, actor));
  add('POST', '/api/tournaments/:id/finalize', 'admin', ({ params, body, actor }) => {
    if (!body.reason) throw badRequest('Un motif est obligatoire.');
    return ctx.tournaments.finalize(int(params.id), actor, body.reason);
  });
  add('POST', '/api/results/:id/validate', 'admin', ({ params, body, actor }) => ctx.tournaments.resolveGame(int(params.id), body, actor));

  add('GET', '/api/admin/overview', 'admin', () => {
    const c = (sql) => db.prepare(sql).get().c;
    return {
      players: c("SELECT COUNT(*) c FROM players WHERE is_demo = 0"), activePlayers: c("SELECT COUNT(*) c FROM players WHERE status = 'active' AND is_demo = 0"),
      verifiedAccounts: c("SELECT COUNT(*) c FROM external_accounts a JOIN players p ON p.id = a.player_id WHERE a.status = 'verified' AND p.is_demo = 0"), pendingAccounts: c("SELECT COUNT(*) c FROM external_accounts a JOIN players p ON p.id = a.player_id WHERE a.status = 'pending' AND p.is_demo = 0"),
      openAnomalies: c("SELECT COUNT(*) c FROM anomalies a LEFT JOIN players p ON p.id = a.player_id WHERE a.status = 'open' AND COALESCE(p.is_demo, 0) = 0"), queuedJobs: c("SELECT COUNT(*) c FROM sync_jobs j LEFT JOIN players p ON p.id = j.player_id WHERE j.status = 'queued' AND COALESCE(p.is_demo, 0) = 0"),
      deadJobs: c("SELECT COUNT(*) c FROM sync_jobs j LEFT JOIN players p ON p.id = j.player_id WHERE j.status IN ('dead','failed') AND COALESCE(p.is_demo, 0) = 0"), tournamentsToReview: c("SELECT COUNT(*) c FROM tournaments WHERE status = 'results_review' AND COALESCE(created_by, '') != 'démo'"),
      gamesToReview: c("SELECT COUNT(*) c FROM tournament_games g JOIN tournaments t ON t.id = g.tournament_id WHERE g.status IN ('pending','contested') AND COALESCE(t.created_by, '') != 'démo'"),
    };
  });
  add('GET', '/api/admin/sync-status', 'admin', () => ctx.sync.status());
  // Diagnostic réel, déclenché à la demande : une requête séquentielle par fournisseur.
  // Les comptes de référence sont publics et ne sont jamais enregistrés dans PolyChess.
  add('POST', '/api/admin/integrations/check', 'admin', async () => {
    const checks = {};
    for (const [platform, username] of [['chesscom', 'hikaru'], ['lichess', 'thibault']]) {
      const started = ctx.now();
      try {
        const profile = await ctx.connectors[platform].fetchProfile(username);
        checks[platform] = { ok: true, username: profile.username, status: profile.status, latencyMs: Math.max(0, ctx.now() - started), checkedAt: ctx.now() };
      } catch (e) {
        checks[platform] = { ok: false, latencyMs: Math.max(0, ctx.now() - started), checkedAt: ctx.now(), error: e.message, code: e.code ?? 'erreur_externe' };
      }
    }
    return { checks, checkedAt: ctx.now() };
  });
  add('GET', '/api/admin/jobs', 'admin', ({ query }) => db.prepare(`SELECT j.* FROM sync_jobs j LEFT JOIN players p ON p.id = j.player_id WHERE COALESCE(p.is_demo, 0) = 0 ${query.status ? 'AND j.status = ?' : ''} ORDER BY j.id DESC LIMIT 100`).all(...(query.status ? [query.status] : [])));
  add('GET', '/api/admin/logs', 'admin', () => db.prepare('SELECT l.* FROM sync_logs l LEFT JOIN sync_jobs j ON j.id = l.job_id LEFT JOIN players p ON p.id = j.player_id WHERE COALESCE(p.is_demo, 0) = 0 ORDER BY l.id DESC LIMIT 100').all());
  add('POST', '/api/admin/jobs/:id/retry', 'admin', ({ params, actor }) => {
    const j = db.prepare("SELECT * FROM sync_jobs WHERE id = ? AND status IN ('dead','failed')").get(int(params.id));
    if (!j) throw notFound('Aucune tâche échouée avec cet identifiant.');
    db.prepare("UPDATE sync_jobs SET status = 'queued', attempts = 0, run_after = ?, last_error = NULL WHERE id = ?").run(ctx.now(), j.id);
    ctx.audit(actor, 'job.retry', 'sync_job', j.id, { before: { status: j.status } });
    return { ok: true };
  });
  add('GET', '/api/admin/anomalies', 'admin', ({ query }) => db.prepare(`SELECT a.*, p.display_name AS player_name FROM anomalies a LEFT JOIN players p ON p.id = a.player_id WHERE COALESCE(p.is_demo, 0) = 0 ${query.status ? 'AND a.status = ?' : ''} ORDER BY a.id DESC LIMIT 200`).all(...(query.status ? [query.status] : [])).map((a) => ({ ...a, details: parseJson(a.details, {}) })));
  add('POST', '/api/admin/anomalies/:id', 'admin', ({ params, body, actor }) => {
    if (!['reviewed', 'dismissed', 'open'].includes(body.status)) throw badRequest('Statut invalide.');
    const a = db.prepare('SELECT * FROM anomalies WHERE id = ?').get(int(params.id));
    if (!a) throw notFound('Anomalie introuvable.');
    db.prepare('UPDATE anomalies SET status = ?, reviewed_by = ?, reviewed_at = ?, review_note = ? WHERE id = ?').run(body.status, actor, ctx.now(), body.note ?? null, a.id);
    ctx.audit(actor, 'anomaly.review', 'anomaly', a.id, { reason: body.note ?? null, before: { status: a.status }, after: { status: body.status } });
    return { ok: true };
  });
  add('GET', '/api/admin/audit', 'admin', ({ query }) => db.prepare(`SELECT * FROM audit_logs WHERE actor != 'démo' ${query.entity ? 'AND entity = ?' : ''} ORDER BY id DESC LIMIT ?`).all(...(query.entity ? [query.entity] : []), Math.min(Number(query.limit) || 100, 500)).map((r) => ({ ...r, before: parseJson(r.before), after: parseJson(r.after) })));
  add('GET', '/api/admin/players', 'admin', ({ query }) => db.prepare('SELECT id, display_name, country, status, created_at, last_synced_at FROM players WHERE is_demo = 0 AND display_name LIKE ? COLLATE NOCASE ORDER BY created_at DESC LIMIT 200').all(`%${String(query.search ?? '').replace(/[%_]/g, '')}%`).map((p) => ({
    ...p, eligibility: ctx.ratings.eligibility(p.id),
    accounts: db.prepare("SELECT id, platform, username, status, last_error FROM external_accounts WHERE player_id = ? AND status != 'revoked'").all(p.id),
  })));
  add('POST', '/api/admin/players/:id/status', 'admin', ({ params, body, actor }) => ctx.players.setStatus(params.id, body.status, actor, body.reason));
  add('POST', '/api/admin/players/:id/sync', 'admin', ({ params }) => {
    const accs = db.prepare("SELECT id, platform, status FROM external_accounts WHERE player_id = ? AND status IN ('verified','pending','not_found','closed')").all(params.id);
    const queued = { sync_account: [], sync_games: [] };
    for (const a of accs) {
      queued.sync_account.push(ctx.sync.enqueue('sync_account', { playerId: params.id, accountId: a.id, platform: a.platform, dedupe: true }));
      if (['verified', 'pending'].includes(a.status)) queued.sync_games.push(ctx.sync.enqueue('sync_games', { playerId: params.id, accountId: a.id, platform: a.platform, dedupe: true }));
    }
    return { __status: 202, queued };
  });
  add('POST', '/api/admin/accounts/:id/rename', 'admin', async ({ params, body, actor }) => {
    if (!body.reason) throw badRequest('Un motif est obligatoire.');
    try { return await ctx.sync.renameAccount(int(params.id), String(body.username ?? ''), actor, body.reason); } catch (e) { throw (e.constructor?.name?.startsWith('External') ? new AppError(404, 'compte_introuvable', e.message) : e); }
  });
  add('POST', '/api/admin/accounts/:id/revoke', 'admin', ({ params, body, actor }) => {
    const a = db.prepare('SELECT player_id FROM external_accounts WHERE id = ?').get(int(params.id));
    if (!a) throw notFound('Compte introuvable.');
    if (!body.reason) throw badRequest('Un motif est obligatoire.');
    return ctx.players.revokeAccount(a.player_id, int(params.id), actor);
  });
  add('POST', '/api/admin/elo/rebuild', 'admin', ({ body, actor }) => {
    if (!body.reason) throw badRequest('Un motif est obligatoire.');
    const r = ctx.ratings.rebuildInternal();
    ctx.audit(actor, 'ratings.rebuild', 'internal_ratings', null, { reason: body.reason, after: r });
    return r;
  });
  add('POST', '/api/admin/awards/compute', 'admin', ({ body, actor }) => {
    if (!body.reason) throw badRequest('Un motif est obligatoire.');
    return ctx.awards.computeMonth(body.month, actor);
  });
  add('POST', '/api/admin/seasons', 'admin', ({ body, actor }) => {
    const s = Date.parse(body.starts_at), e = Date.parse(body.ends_at);
    if (!String(body.name ?? '').trim() || !Number.isFinite(s) || !Number.isFinite(e) || e <= s) throw badRequest('Saison invalide : nom, début et fin (fin après début) requis.');
    const id = Number(db.prepare('INSERT INTO seasons (name, starts_at, ends_at) VALUES (?,?,?)').run(String(body.name).trim(), s, e).lastInsertRowid);
    ctx.audit(actor, 'season.create', 'season', id, { after: body });
    return { __status: 201, id };
  });

  // ------------------------------------------------------------------ exécution
  function authenticate(headers) {
    const h = headers.authorization ?? '';
    const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
    if (!token) return {};
    if (adminToken && safeEqual(token, adminToken)) return { isAdmin: true, actor: 'admin' };
    const p = ctx.players.authenticate(token);
    return p ? { player: p, actor: `joueur:${p.id}` } : { badToken: true };
  }

  return async function handle({ method, path, query = {}, body = {}, headers = {} }) {
    const auth = authenticate(headers);
    for (const r of routes) {
      if (r.method !== method) continue;
      const m = r.re.exec(path);
      if (!m) continue;
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      if (r.auth === 'admin' && !auth.isAdmin) throw auth.badToken || !auth.actor ? unauthorized('Jeton administrateur requis.') : forbidden('Réservé aux administrateurs.');
      if (r.auth === 'player') {
        if (!auth.isAdmin && !auth.player) throw unauthorized('Jeton joueur requis.');
        if (params.id && /^\/api\/players\/:/.test(r.re.source) === false) { /* routes non liées à un joueur */ }
        const target = params.id && path.startsWith('/api/players/') ? params.id : params.playerId;
        if (target && !auth.isAdmin && auth.player.id !== target) throw forbidden('Ce profil ne vous appartient pas.');
        if (!auth.isAdmin && auth.player.status === 'suspended' && method !== 'GET') throw forbidden('Profil suspendu.');
      }
      if (body === null || typeof body !== 'object' || Array.isArray(body)) throw badRequest('Corps JSON invalide.');
      const out = await r.handler({ params, query, body, ...auth });
      if (out && typeof out === 'object' && '__status' in out) { const { __status, ...rest } = out; return { status: __status, body: rest }; }
      return { status: 200, body: out };
    }
    throw notFound('Route inconnue.');
  };
}
