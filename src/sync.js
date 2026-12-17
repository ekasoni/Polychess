import { ExternalBadData, ExternalForbidden, ExternalNotFound, ExternalRateLimit, ExternalUnavailable } from './errors.js';
import { referenceRating } from './elo.js';
import { tx } from './db.js';
import { CATEGORIES, json, PLATFORM_LABEL, monthOf } from './util.js';

const NOTIFY_MIN_CHANGE = 10; // « Elo modifié » : seuil pour éviter une notification toutes les 6 h

export function makeSync(ctx) {
  const { db, config } = ctx;
  let timer = null;
  let running = false;

  const log = (jobId, level, platform, message, extra = {}) =>
    db.prepare('INSERT INTO sync_logs (job_id, level, platform, message, http_status, duration_ms, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(jobId ?? null, level, platform ?? null, message, extra.httpStatus ?? null, extra.durationMs ?? null, ctx.now());

  function anomaly(kind, playerId, entity, details) {
    const d = json(details);
    const exists = db.prepare("SELECT id FROM anomalies WHERE kind = ? AND COALESCE(player_id,'') = COALESCE(?,'') AND details = ? AND status = 'open'").get(kind, playerId ?? null, d);
    if (exists) return exists.id;
    // Une anomalie déclenche une vérification, jamais une accusation automatique.
    return Number(db.prepare('INSERT INTO anomalies (kind, player_id, entity, details, created_at) VALUES (?,?,?,?,?)').run(kind, playerId ?? null, entity ?? null, d, ctx.now()).lastInsertRowid);
  }

  // ------------------------------------------------------------------ file de tâches
  function enqueue(type, { playerId = null, accountId = null, tournamentId = null, platform = null, runAfter = null, dedupe = false } = {}) {
    if (dedupe) {
      const dup = db.prepare("SELECT id FROM sync_jobs WHERE type = ? AND status IN ('queued','running') AND COALESCE(account_id,0) = COALESCE(?,0) AND COALESCE(tournament_id,0) = COALESCE(?,0)").get(type, accountId, tournamentId);
      if (dup) return dup.id;
    }
    const now = ctx.now();
    return Number(db.prepare('INSERT INTO sync_jobs (type, platform, player_id, account_id, tournament_id, run_after, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(type, platform, playerId, accountId, tournamentId, runAfter ?? now, now).lastInsertRowid);
  }

  async function runNext() {
    const job = db.prepare("SELECT * FROM sync_jobs WHERE status = 'queued' AND run_after <= ? ORDER BY run_after, id LIMIT 1").get(ctx.now());
    if (!job) return false;
    const t0 = ctx.now();
    db.prepare("UPDATE sync_jobs SET status = 'running', started_at = ?, attempts = attempts WHERE id = ?").run(t0, job.id);
    try {
      await execute(job);
      db.prepare("UPDATE sync_jobs SET status = 'done', finished_at = ?, last_error = NULL WHERE id = ?").run(ctx.now(), job.id);
      log(job.id, 'info', job.platform, `${job.type} terminé`, { durationMs: ctx.now() - t0 });
    } catch (e) {
      handleFailure(job, e, t0);
    }
    return true;
  }

  function handleFailure(job, e, t0) {
    const dur = ctx.now() - t0;
    if (e instanceof ExternalRateLimit) {
      // Pas une vraie tentative : on attend la fin de la pause imposée par la plateforme.
      db.prepare("UPDATE sync_jobs SET status = 'queued', run_after = ?, last_error = ? WHERE id = ?").run(ctx.now() + e.retryAfterMs, e.message, job.id);
      log(job.id, 'warn', job.platform, `${e.message} — reprise dans ${Math.round(e.retryAfterMs / 1000)} s`, { httpStatus: 429, durationMs: dur });
      return;
    }
    const retryable = e instanceof ExternalUnavailable || e instanceof ExternalBadData || !(e instanceof ExternalNotFound || e instanceof ExternalForbidden);
    const attempts = job.attempts + 1;
    log(job.id, 'error', job.platform, `${job.type} : ${e.message}`, { httpStatus: e.httpStatus, durationMs: dur });
    if (retryable && attempts < config.sync.maxAttempts) {
      const delay = Math.min(config.sync.backoffBaseMs * 2 ** (attempts - 1), config.sync.backoffMaxMs);
      db.prepare("UPDATE sync_jobs SET status = 'queued', attempts = ?, run_after = ?, last_error = ? WHERE id = ?").run(attempts, ctx.now() + delay, e.message, job.id);
      return;
    }
    db.prepare("UPDATE sync_jobs SET status = ?, attempts = ?, finished_at = ?, last_error = ? WHERE id = ?").run(retryable ? 'dead' : 'failed', attempts, ctx.now(), e.message, job.id);
    if (job.player_id) ctx.notify(job.player_id, 'sync_failed', 'Synchronisation échouée', `${PLATFORM_LABEL[job.platform] ?? 'Plateforme'} : ${e.message}`);
    ctx.notify(null, 'sync_failed', 'Tâche de synchronisation abandonnée', `#${job.id} ${job.type} : ${e.message}`);
  }

  async function execute(job) {
    if (job.type === 'sync_account') return syncAccount(job.account_id, { jobId: job.id });
    if (job.type === 'sync_games') return syncGames(job.account_id, { jobId: job.id });
    if (job.type === 'collect_tournament') return ctx.tournaments.collect(job.tournament_id, { jobId: job.id });
    throw new Error(`Type de tâche inconnu : ${job.type}`);
  }

  /** Exécute toutes les tâches échues (utile aux tests et au démarrage). */
  async function drain(max = 1000) {
    let n = 0;
    while (n < max && (await runNext())) n++;
    return n;
  }

  // ------------------------------------------------------------------ synchronisation d'un compte
  async function syncAccount(accountId, { jobId = null } = {}) {
    const acc = db.prepare('SELECT a.*, p.status AS player_status FROM external_accounts a JOIN players p ON p.id = a.player_id WHERE a.id = ?').get(accountId);
    if (!acc || acc.status === 'revoked') return { skipped: true };
    const conn = ctx.connectors[acc.platform];
    const now = ctx.now();
    let profile;
    try {
      profile = await conn.fetchProfile(acc.username);
    } catch (e) {
      if (e instanceof ExternalNotFound) {
        db.prepare("UPDATE external_accounts SET status = 'not_found', last_checked_at = ?, last_error = ? WHERE id = ?").run(now, 'Compte introuvable (pseudonyme modifié ou compte supprimé)', acc.id);
        anomaly('account_not_found', acc.player_id, 'external_account', { platform: acc.platform, username: acc.username });
        log(jobId, 'warn', acc.platform, `Compte introuvable : ${acc.username}`);
        return { notFound: true };
      }
      db.prepare('UPDATE external_accounts SET last_error = ? WHERE id = ?').run(e.message, acc.id);
      throw e;
    }
    if (acc.external_uid && profile.uid !== acc.external_uid) {
      anomaly('identity_mismatch', acc.player_id, 'external_account', { platform: acc.platform, username: acc.username, expectedUid: acc.external_uid, gotUid: profile.uid });
      db.prepare('UPDATE external_accounts SET last_checked_at = ?, last_error = ? WHERE id = ?').run(now, 'Identifiant externe différent : vérification requise', acc.id);
      return { mismatch: true };
    }
    if (profile.status !== 'active') {
      db.prepare("UPDATE external_accounts SET status = 'closed', last_checked_at = ?, last_error = ? WHERE id = ?").run(now, `Compte ${profile.status === 'banned' ? 'suspendu' : 'fermé'} sur la plateforme`, acc.id);
      anomaly('account_closed', acc.player_id, 'external_account', { platform: acc.platform, username: acc.username, status: profile.status });
      return { closed: true };
    }
    const ratings = await conn.fetchRatings(acc.username, profile);

    tx(db, () => {
      const prevStatus = acc.status === 'closed' || acc.status === 'not_found' ? (acc.verified_at ? 'verified' : 'pending') : acc.status;
      db.prepare('UPDATE external_accounts SET status = ?, external_uid = COALESCE(external_uid, ?), last_checked_at = ?, last_error = NULL WHERE id = ?').run(prevStatus, profile.uid, now, acc.id);
      for (const cat of CATEGORIES) {
        const r = ratings[cat];
        if (!r) continue;
        const prev = db.prepare('SELECT rating FROM external_ratings WHERE account_id = ? AND category = ? ORDER BY collected_at DESC, id DESC LIMIT 1').get(acc.id, cat);
        if (prev && Math.abs(prev.rating - r.rating) >= config.sync.suspiciousJump) {
          anomaly('rating_jump', acc.player_id, 'external_rating', { platform: acc.platform, category: cat, from: prev.rating, to: r.rating });
        }
        db.prepare('INSERT INTO external_ratings (account_id, player_id, platform, category, rating, games, wins, losses, draws, best_rating, provisional, collected_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(acc.id, acc.player_id, acc.platform, cat, r.rating, r.games ?? null, r.wins ?? null, r.losses ?? null, r.draws ?? null, r.best ?? null, r.provisional ? 1 : 0, now);
      }
      db.prepare('UPDATE players SET last_synced_at = ? WHERE id = ?').run(now, acc.player_id);
    });
    const before = ctx.ratings.referenceNow(acc.player_id, { useSnapshotBefore: true });
    const after = recomputeSnapshots(acc.player_id);
    for (const cat of CATEGORIES) {
      const b = before[cat]?.rating, a = after[cat]?.rating;
      if (b != null && a != null && Math.abs(a - b) >= NOTIFY_MIN_CHANGE) {
        ctx.notify(acc.player_id, 'rating_changed', `Elo de référence ${cat} mis à jour`, `${Math.round(b)} → ${Math.round(a)}`);
      }
    }
    return { synced: true };
  }

  /** Recalcule et historise l'Elo de référence de chaque cadence d'un joueur. */
  function recomputeSnapshots(playerId) {
    const now = ctx.now();
    const out = {};
    for (const cat of CATEGORIES) {
      const latest = (platform) => db.prepare(`
        SELECT r.rating, r.games, r.collected_at AS collectedAt FROM external_ratings r
        JOIN external_accounts a ON a.id = r.account_id
        WHERE r.player_id = ? AND r.platform = ? AND r.category = ? AND a.status IN ('pending','verified')
        ORDER BY r.collected_at DESC, r.id DESC LIMIT 1`).get(playerId, platform, cat) ?? null;
      const c = latest('chesscom');
      const l = latest('lichess');
      const ref = referenceRating(c, l, { now, staleMs: config.sync.staleAfterMs });
      out[cat] = ref;
      if (ref.rating == null) continue;
      db.prepare('INSERT INTO rating_snapshots (player_id, category, ref_rating, source, provisional, chesscom_rating, lichess_rating, total_games, captured_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(playerId, cat, ref.rating, ref.source, ref.provisional ? 1 : 0, c?.rating ?? null, l?.rating ?? null, (c?.games ?? 0) + (l?.games ?? 0), now);
    }
    return out;
  }

  async function syncGames(accountId, { jobId = null } = {}) {
    const acc = db.prepare("SELECT * FROM external_accounts WHERE id = ? AND status IN ('pending','verified')").get(accountId);
    if (!acc) return { skipped: true };
    const conn = ctx.connectors[acc.platform];
    const syncAt = ctx.now();
    const since = acc.games_synced_at == null
      ? Math.max(0, syncAt - config.sync.gamesInitialBackfillMs)
      : Math.max(0, acc.games_synced_at - config.sync.gamesOverlapMs);
    const games = await conn.fetchRecentGames(acc.username, { since, until: syncAt });
    if (!Array.isArray(games)) throw new Error(`${acc.platform} : l’export des parties n’a pas renvoyé une liste.`);
    let added = 0;
    const ins = db.prepare('INSERT OR IGNORE INTO external_games (platform, external_game_id, category, white, black, result, rated, played_at, url, imported_at) VALUES (?,?,?,?,?,?,?,?,?,?)');
    tx(db, () => {
      for (const g of games) {
        if (g.status === 'void') continue;
        // La contrainte UNIQUE(platform, external_game_id) garantit qu'une partie n'est jamais importée deux fois.
        const r = ins.run(acc.platform, g.externalId, g.category ?? null, g.white, g.black, g.result, g.rated ? 1 : 0, g.playedAt ?? null, g.url ?? null, syncAt);
        added += Number(r.changes);
      }
      // Curseur avancé seulement après une collecte et un import terminés sans erreur.
      db.prepare('UPDATE external_accounts SET games_synced_at = ? WHERE id = ?').run(syncAt, acc.id);
    });
    log(jobId, 'info', acc.platform, `${games.length} parties lues, ${added} nouvelles`);
    return { read: games.length, added };
  }

  /** Changement de pseudonyme géré par un administrateur : l'identifiant externe doit rester identique. */
  async function renameAccount(accountId, newUsername, actor, reason) {
    const acc = db.prepare('SELECT * FROM external_accounts WHERE id = ?').get(accountId);
    if (!acc) throw new ExternalNotFound('Compte associé introuvable');
    if (!reason) throw new Error('Motif obligatoire');
    const profile = await ctx.connectors[acc.platform].fetchProfile(newUsername);
    if (acc.external_uid && profile.uid !== acc.external_uid) {
      anomaly('identity_mismatch', acc.player_id, 'external_account', { platform: acc.platform, username: newUsername, expectedUid: acc.external_uid, gotUid: profile.uid });
      return { ok: false, message: 'L’identifiant externe diffère : ce n’est pas le même compte.' };
    }
    db.prepare("UPDATE external_accounts SET username = ?, username_lower = ?, status = CASE WHEN verified_at IS NOT NULL THEN 'verified' ELSE 'pending' END, last_error = NULL WHERE id = ?").run(profile.username, profile.username.toLowerCase(), acc.id);
    ctx.audit(actor, 'account.rename', 'external_account', acc.id, { reason, before: { username: acc.username }, after: { username: profile.username } });
    enqueue('sync_account', { playerId: acc.player_id, accountId: acc.id, platform: acc.platform, dedupe: true });
    return { ok: true };
  }

  // ------------------------------------------------------------------ planification
  function schedule() {
    const now = ctx.now();
    const due = db.prepare(`SELECT a.id, a.player_id, a.platform FROM external_accounts a JOIN players p ON p.id = a.player_id
      WHERE a.status IN ('pending','verified') AND p.status = 'active' AND (a.last_checked_at IS NULL OR a.last_checked_at <= ?)`).all(now - config.sync.accountEveryMs);
    for (const a of due) enqueue('sync_account', { playerId: a.player_id, accountId: a.id, platform: a.platform, dedupe: true });
    const gamesDue = db.prepare(`SELECT a.id, a.player_id, a.platform FROM external_accounts a JOIN players p ON p.id = a.player_id
      WHERE a.status IN ('pending','verified') AND p.status = 'active'
        AND COALESCE((SELECT MAX(j.created_at) FROM sync_jobs j WHERE j.type = 'sync_games' AND j.account_id = a.id), 0) <= ?`).all(now - config.sync.gamesEveryMs);
    for (const a of gamesDue) enqueue('sync_games', { playerId: a.player_id, accountId: a.id, platform: a.platform, dedupe: true });
    ctx.tournaments.tick();
    ctx.awards.ensurePreviousMonth();
    return { accounts: due.length, games: gamesDue.length };
  }

  function start() {
    if (timer) return;
    const loop = async () => {
      if (running) return;
      running = true;
      try {
        if (config.enableScheduler) schedule();
        await drain(50);
      } catch (e) {
        console.error('[sync] erreur de boucle :', e);
      } finally {
        running = false;
      }
    };
    loop();
    timer = setInterval(loop, config.sync.tickMs);
    timer.unref?.();
  }
  const stop = () => { clearInterval(timer); timer = null; };

  function status() {
    const counts = Object.fromEntries(db.prepare('SELECT status, COUNT(*) c FROM sync_jobs GROUP BY status').all().map((r) => [r.status, r.c]));
    const lastOk = db.prepare("SELECT platform, MAX(finished_at) t FROM sync_jobs WHERE status = 'done' AND platform IS NOT NULL GROUP BY platform").all();
    const avg = db.prepare("SELECT platform, ROUND(AVG(duration_ms)) ms FROM sync_logs WHERE duration_ms IS NOT NULL AND level = 'info' GROUP BY platform").all();
    const recentErrors = db.prepare("SELECT platform, COUNT(*) c FROM sync_logs WHERE level IN ('error','warn') AND created_at > ? GROUP BY platform").all(ctx.now() - 24 * 3_600_000);
    const blocked = Object.fromEntries(Object.entries(ctx.connectors).map(([k, c]) => [k, c.capabilities]));
    return { jobs: counts, lastSuccess: lastOk, averageDurationMs: avg, errors24h: recentErrors, capabilities: blocked };
  }

  return { enqueue, runNext, drain, syncAccount, syncGames, recomputeSnapshots, renameAccount, schedule, start, stop, status, anomaly, log };
}
