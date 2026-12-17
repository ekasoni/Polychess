import { notFound, badRequest } from './errors.js';
import { referenceRating, replayGames } from './elo.js';
import { tx } from './db.js';
import { CATEGORIES, PLATFORMS, DAY, monthOf, monthRange, parseJson } from './util.js';
import { accountUrl } from './players.js';

const LATEST_SQL = `
SELECT player_id, platform, category, rating, games, wins, losses, draws, best_rating, provisional, collected_at FROM (
  SELECT r.*, ROW_NUMBER() OVER (PARTITION BY r.account_id, r.category ORDER BY r.collected_at DESC, r.id DESC) rn
  FROM external_ratings r JOIN external_accounts a ON a.id = r.account_id
  WHERE a.status IN ('pending','verified')
) WHERE rn = 1`;

export function makeRatings(ctx) {
  const { db, config } = ctx;
  const refOpts = () => ({ now: ctx.now(), staleMs: config.sync.staleAfterMs });

  /** Dernières valeurs externes de tous les joueurs : Map(playerId -> {cat -> {platform -> ligne}}). */
  function latestExternal(playerId = null) {
    const rows = db.prepare(LATEST_SQL + (playerId ? ' AND player_id = ?' : '')).all(...(playerId ? [playerId] : []));
    const m = new Map();
    for (const r of rows) {
      if (!m.has(r.player_id)) m.set(r.player_id, {});
      const p = m.get(r.player_id);
      (p[r.category] ??= {})[r.platform] = r;
    }
    return m;
  }
  const part = (row) => (row ? { rating: row.rating, collectedAt: row.collected_at } : null);
  const refFor = (byCat, cat) => referenceRating(part(byCat?.[cat]?.chesscom), part(byCat?.[cat]?.lichess), refOpts());

  function referenceNow(playerId, { useSnapshotBefore = false } = {}) {
    const out = {};
    if (useSnapshotBefore) {
      for (const cat of CATEGORIES) {
        const s = db.prepare('SELECT ref_rating FROM rating_snapshots WHERE player_id = ? AND category = ? ORDER BY captured_at DESC, id DESC LIMIT 1').get(playerId, cat);
        out[cat] = s ? { rating: s.ref_rating } : null;
      }
      return out;
    }
    const byCat = latestExternal(playerId).get(playerId) ?? {};
    for (const cat of CATEGORIES) out[cat] = refFor(byCat, cat);
    return out;
  }

  // ------------------------------------------------------------------ éligibilité
  function eligibility(playerId) {
    const reasons = [];
    const p = db.prepare('SELECT status FROM players WHERE id = ?').get(playerId);
    if (!p) return { eligible: false, reasons: ['Joueur introuvable'] };
    if (p.status !== 'active') reasons.push('Profil non actif (suspendu ou inactif)');
    const accs = db.prepare("SELECT platform, status FROM external_accounts WHERE player_id = ? AND status != 'revoked'").all(playerId);
    if (!accs.length) reasons.push('Aucun compte externe associé');
    for (const a of accs) if (a.status !== 'verified') reasons.push(`Compte ${a.platform === 'chesscom' ? 'Chess.com' : 'Lichess'} à confirmer pour les récompenses`);
    const open = db.prepare("SELECT kind FROM anomalies WHERE player_id = ? AND status = 'open' AND kind IN ('identity_mismatch','shared_account_claim')").all(playerId);
    if (open.length) reasons.push('Anomalie d’identité en cours d’examen');
    return { eligible: reasons.length === 0, reasons };
  }
  const eligibleSet = () => new Set(db.prepare("SELECT id FROM players WHERE is_demo = 0").all().map((r) => r.id).filter((id) => eligibility(id).eligible));

  // ------------------------------------------------------------------ progression sur une période
  function periodRefStats(playerId, cat, start, end) {
    const w = config.awards.baselineWithinMs;
    let base = db.prepare('SELECT * FROM rating_snapshots WHERE player_id = ? AND category = ? AND captured_at < ? AND captured_at >= ? ORDER BY captured_at DESC, id DESC LIMIT 1').get(playerId, cat, start, start - 7 * DAY);
    if (!base) base = db.prepare('SELECT * FROM rating_snapshots WHERE player_id = ? AND category = ? AND captured_at >= ? AND captured_at <= ? ORDER BY captured_at, id LIMIT 1').get(playerId, cat, start, start + w);
    if (!base) return null;
    const inside = db.prepare('SELECT * FROM rating_snapshots WHERE player_id = ? AND category = ? AND captured_at >= ? AND captured_at < ? ORDER BY captured_at, id').all(playerId, cat, start, end);
    if (!inside.length) return null;
    const last = inside[inside.length - 1];
    const peak = Math.max(base.ref_rating, ...inside.map((s) => s.ref_rating));
    return { start: base.ref_rating, peak, final: last.ref_rating, gamesDelta: Math.max(0, (last.total_games ?? 0) - (base.total_games ?? 0)), snapshots: inside.length, baselineAt: base.captured_at, lastAt: last.captured_at };
  }

  function rollingRefProgress(playerId, cat) {
    const now = ctx.now();
    const start = now - 30 * DAY;
    const base = db.prepare('SELECT ref_rating, captured_at, source FROM rating_snapshots WHERE player_id = ? AND category = ? AND captured_at <= ? AND captured_at >= ? ORDER BY captured_at DESC, id DESC LIMIT 1').get(playerId, cat, start, start - 3 * DAY);
    const last = db.prepare('SELECT ref_rating, captured_at, source FROM rating_snapshots WHERE player_id = ? AND category = ? AND captured_at >= ? AND captured_at <= ? ORDER BY captured_at DESC, id DESC LIMIT 1').get(playerId, cat, start, now);
    if (!base || !last || base.source !== last.source || last.captured_at < now - 7 * DAY) return null;
    const startRating = Math.round(base.ref_rating);
    const endRating = Math.round(last.ref_rating);
    return {
      gain: endRating - startRating,
      start: startRating,
      end: endRating,
      days: Math.max(1, Math.round((last.captured_at - base.captured_at) / DAY)),
      source: last.source,
      updatedAt: last.captured_at,
    };
  }

  function periodBounds({ month, season }) {
    if (season) {
      const s = db.prepare('SELECT * FROM seasons WHERE id = ?').get(Number(season));
      if (!s) throw notFound('Saison introuvable.');
      return { start: s.starts_at, end: s.ends_at, label: s.name };
    }
    const m = month ?? monthOf(ctx.now());
    const r = monthRange(m);
    if (!r) throw badRequest('Mois invalide (format AAAA-MM).');
    return { start: r[0], end: r[1], label: m };
  }

  // ------------------------------------------------------------------ classements
  function rankings({ scope = 'reference', category = 'blitz', eligibleOnly = false, month, season, limit = 100 } = {}) {
    if (!['reference', 'competitif', 'chesscom', 'lichess', 'progression', 'ranking'].includes(scope)) throw badRequest('Type de classement inconnu.');
    if (category !== 'all' && !CATEGORIES.includes(category)) throw badRequest('Cadence inconnue.');
    const players = new Map(db.prepare("SELECT id, display_name, country, avatar_url, status FROM players WHERE status != 'inactive' AND is_demo = 0").all().map((p) => [p.id, p]));
    const elig = eligibleSet();
    let rows = [];
    const cats = category === 'all' ? CATEGORIES : [category];
    const meanOf = (vals) => (vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null);
    let period = null;

    if (scope === 'reference' || scope === 'chesscom' || scope === 'lichess') {
      const ext = latestExternal();
      for (const [pid, byCat] of ext) {
        if (!players.has(pid)) continue;
        const per = cats.map((c) => {
          if (scope === 'reference') return refFor(byCat, c);
          const row = byCat[c]?.[scope];
          return row ? { rating: row.rating, source: scope, provisional: !!row.provisional, stale: ctx.now() - row.collected_at > config.sync.staleAfterMs, collectedAt: row.collected_at } : { rating: null };
        }).filter((r) => r.rating != null);
        if (!per.length) continue;
        rows.push({ playerId: pid, rating: meanOf(per.map((r) => r.rating)), source: per.length === 1 ? per[0].source : 'multi', provisional: per.some((r) => r.provisional), stale: per.some((r) => r.stale), detail: category === 'all' ? per.length : null });
      }
    } else if (scope === 'competitif') {
      if (month || season) {
        period = periodBounds({ month, season });
        const ev = db.prepare(`SELECT player_id, category, COUNT(*) n, SUM(score) pts,
            (SELECT after_rating FROM internal_rating_events e2 WHERE e2.player_id = e.player_id AND e2.category = e.category AND e2.played_at < ? ORDER BY e2.played_at DESC, e2.id DESC LIMIT 1) AS final
          FROM internal_rating_events e WHERE played_at >= ? AND played_at < ? AND category IN (${cats.map(() => '?').join(',')}) GROUP BY player_id, category`).all(period.end, period.start, period.end, ...cats);
        const by = new Map();
        for (const r of ev) (by.get(r.player_id) ?? by.set(r.player_id, []).get(r.player_id)).push(r);
        for (const [pid, list] of by) if (players.has(pid)) rows.push({ playerId: pid, rating: meanOf(list.map((r) => r.final)), games: list.reduce((s, r) => s + r.n, 0), points: list.reduce((s, r) => s + r.pts, 0), provisional: false });
      } else {
        const ir = db.prepare(`SELECT * FROM internal_ratings WHERE category IN (${cats.map(() => '?').join(',')})`).all(...cats);
        const by = new Map();
        for (const r of ir) (by.get(r.player_id) ?? by.set(r.player_id, []).get(r.player_id)).push(r);
        for (const [pid, list] of by) if (players.has(pid)) rows.push({ playerId: pid, rating: meanOf(list.map((r) => r.rating)), games: list.reduce((s, r) => s + r.games, 0), provisional: list.some((r) => r.games < config.elo.provisionalGames) });
      }
    } else if (scope === 'ranking') {
      // Ranking inspiré du système FIFA : points cumulés selon le résultat réel
      // moins le résultat attendu, calculé à partir de l'Elo avant la partie.
      // Les parties sont limitées aux tournois PolyFun terminés et validés.
      if (month || season) period = periodBounds({ month, season });
      const params = [...cats];
      let periodSql = '';
      if (period) {
        periodSql = ' AND e.played_at >= ? AND e.played_at < ?';
        params.push(period.start, period.end);
      }
      const events = db.prepare(`
        SELECT e.player_id, e.category, e.score, e.expected
        FROM internal_rating_events e
        JOIN tournament_games g ON g.id = e.game_id
        JOIN tournaments t ON t.id = g.tournament_id
        WHERE g.status = 'confirmed' AND t.status = 'completed' AND t.rated_internally = 1
          AND e.category IN (${cats.map(() => '?').join(',')})${periodSql}
      `).all(...params);
      const totals = new Map();
      for (const event of events) {
        const row = totals.get(event.player_id) ?? { delta: 0, games: 0, wins: 0, draws: 0, losses: 0 };
        row.delta += 20 * (event.score - event.expected);
        row.games++;
        if (event.score === 1) row.wins++;
        else if (event.score === 0.5) row.draws++;
        else row.losses++;
        totals.set(event.player_id, row);
      }
      for (const [pid, total] of totals) {
        if (!players.has(pid)) continue;
        const gain = Math.round(total.delta * 10) / 10;
        const points = Math.round((1000 + total.delta) * 10) / 10;
        rows.push({ playerId: pid, rating: points, points, gain, games: total.games, wins: total.wins, draws: total.draws, losses: total.losses, provisional: false });
      }
    } else if (scope === 'progression') {
      period = periodBounds({ month, season });
      for (const pid of players.keys()) {
        const gains = [];
        for (const c of cats) {
          const st = periodRefStats(pid, c, period.start, period.end);
          if (st) gains.push({ ...st, gain: st.final - st.start, cat: c });
        }
        if (!gains.length) continue;
        const gamesInPeriod = gains.reduce((s, g) => s + g.gamesDelta, 0);
        // « qualifié » = seuil minimal de parties classées atteint (règle d'éligibilité aux récompenses).
        rows.push({ playerId: pid, rating: meanOf(gains.map((g) => g.final)), start: meanOf(gains.map((g) => g.start)), gain: meanOf(gains.map((g) => g.gain)), games: gamesInPeriod, qualified: gains.every((g) => g.gamesDelta >= config.awards.minRankedGames), provisional: false });
      }
    }

    rows = rows.map((r) => ({ ...r, name: players.get(r.playerId).display_name, country: players.get(r.playerId).country, eligible: elig.has(r.playerId) }));
    if (eligibleOnly) rows = rows.filter((r) => r.eligible && (scope !== 'progression' || r.qualified));
    rows.sort((a, b) => (scope === 'progression' ? b.gain - a.gain : scope === 'ranking' ? b.points - a.points : b.rating - a.rating) || a.name.localeCompare(b.name));
    rows = rows.slice(0, limit).map((r, i) => ({ rank: i + 1, ...r }));
    return { scope, category, period, rows };
  }

  // ------------------------------------------------------------------ Elo compétitif : reconstruit depuis les événements
  function rebuildInternal() {
    const games = db.prepare(`
      SELECT g.id, t.category, g.white_player_id AS whiteId, g.black_player_id AS blackId, g.result,
             COALESCE(g.played_at, g.collected_at) AS playedAt
      FROM tournament_games g JOIN tournaments t ON t.id = g.tournament_id
      WHERE g.status = 'confirmed' AND t.status = 'completed' AND t.rated_internally = 1
        AND g.white_player_id IS NOT NULL AND g.black_player_id IS NOT NULL`).all();
    const { ratings, events } = replayGames(games, config.elo);
    tx(db, () => {
      db.exec('DELETE FROM internal_rating_events; DELETE FROM internal_ratings;');
      const ie = db.prepare('INSERT INTO internal_rating_events (player_id, category, game_id, opponent_id, before_rating, after_rating, opponent_before, k, expected, score, played_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
      for (const e of events) ie.run(e.playerId, e.category, e.gameId, e.opponentId, e.before, e.after, e.opponentBefore, e.k, e.expected, e.score, e.playedAt);
      const ir = db.prepare('INSERT INTO internal_ratings (player_id, category, rating, games, wins, losses, draws, best, updated_at) VALUES (?,?,?,?,?,?,?,?,?)');
      for (const r of ratings) ir.run(r.playerId, r.category, r.rating, r.games, r.wins, r.losses, r.draws, r.best, r.updatedAt);
    });
    return { games: games.length, players: new Set(ratings.map((r) => r.playerId)).size, events: events.length };
  }

  // ------------------------------------------------------------------ profil public
  function profile(playerId) {
    const p = db.prepare('SELECT id, display_name, country, avatar_url, status, created_at, last_synced_at FROM players WHERE id = ? AND is_demo = 0').get(playerId);
    if (!p) throw notFound('Joueur introuvable.');
    const accounts = db.prepare("SELECT id, platform, username, status, verified_at, last_checked_at FROM external_accounts WHERE player_id = ? AND status != 'revoked'").all(playerId)
      .map((a) => ({ ...a, verified: a.status === 'verified', url: accountUrl(a.platform, a.username) }));
    const ext = latestExternal(playerId).get(playerId) ?? {};
    const internal = Object.fromEntries(db.prepare('SELECT * FROM internal_ratings WHERE player_id = ?').all(playerId).map((r) => [r.category, r]));
    const ratings = {};
    for (const cat of CATEGORIES) {
      const bestRef = db.prepare('SELECT MAX(ref_rating) m FROM rating_snapshots WHERE player_id = ? AND category = ?').get(playerId, cat).m;
      const platformInfo = {};
      for (const pl of PLATFORMS) {
        const row = ext[cat]?.[pl];
        if (!row) continue;
        const bestSeen = db.prepare('SELECT MAX(rating) m FROM external_ratings WHERE player_id = ? AND platform = ? AND category = ?').get(playerId, pl, cat).m;
        platformInfo[pl] = { rating: row.rating, games: row.games, wins: row.wins, losses: row.losses, draws: row.draws, best: Math.max(bestSeen ?? 0, row.best_rating ?? 0) || null, provisional: !!row.provisional, collectedAt: row.collected_at };
      }
      const ref = refFor(ext, cat);
      const ir = internal[cat];
      ratings[cat] = {
        chesscom: platformInfo.chesscom ?? null,
        lichess: platformInfo.lichess ?? null,
        reference: ref.rating == null ? { status: 'unranked' } : { rating: ref.rating, source: ref.source, provisional: ref.provisional, status: ref.status, stale: ref.stale, collectedAt: ref.collectedAt, best: bestRef },
        competitive: ir ? { rating: ir.rating, games: ir.games, wins: ir.wins, losses: ir.losses, draws: ir.draws, best: ir.best, provisional: ir.games < config.elo.provisionalGames } : null,
      };
    }
    const tournaments = db.prepare(`SELECT t.id, t.name, t.platform, t.category, t.starts_at, t.status, r.polyfun_status, r.external_status,
        s.rank, s.score, s.performance FROM registrations r JOIN tournaments t ON t.id = r.tournament_id
        LEFT JOIN tournament_standings s ON s.tournament_id = t.id AND s.player_id = r.player_id
        WHERE r.player_id = ? AND r.polyfun_status IN ('registered','waitlist') ORDER BY t.starts_at DESC`).all(playerId);
    const awards = db.prepare('SELECT month, award, category, value FROM monthly_awards WHERE player_id = ? ORDER BY month DESC').all(playerId);
    const monthlyProgress = Object.fromEntries(CATEGORIES.map((cat) => [cat, rollingRefProgress(playerId, cat)]));
    return { player: { id: p.id, name: p.display_name, country: p.country, avatar: p.avatar_url, status: p.status, memberSince: p.created_at, lastSyncedAt: p.last_synced_at }, accounts, ratings, monthlyProgress, eligibility: eligibility(playerId), tournaments, awards };
  }

  function history(playerId, { category = 'blitz', days = 180 } = {}) {
    if (!CATEGORIES.includes(category)) throw badRequest('Cadence inconnue.');
    const since = ctx.now() - Math.min(Number(days) || 180, 1000) * DAY;
    const reference = db.prepare('SELECT captured_at AS t, ref_rating AS reference, chesscom_rating AS chesscom, lichess_rating AS lichess, source, provisional FROM rating_snapshots WHERE player_id = ? AND category = ? AND captured_at >= ? ORDER BY captured_at').all(playerId, category, since);
    const competitive = db.prepare('SELECT played_at AS t, after_rating AS rating, score FROM internal_rating_events WHERE player_id = ? AND category = ? ORDER BY played_at, id').all(playerId, category);
    return { category, reference, competitive };
  }

  function listPlayers({ search = '', limit = 100 } = {}) {
    const like = `%${String(search).replace(/[%_]/g, '')}%`;
    const rows = db.prepare("SELECT id, display_name, country, status FROM players WHERE status != 'inactive' AND is_demo = 0 AND display_name LIKE ? COLLATE NOCASE ORDER BY display_name LIMIT ?").all(like, Math.min(Number(limit) || 100, 500));
    return rows.map((r) => ({ id: r.id, name: r.display_name, country: r.country, status: r.status }));
  }

  return { referenceNow, latestExternal, eligibility, eligibleSet, periodRefStats, periodBounds, rankings, rebuildInternal, profile, history, listPlayers };
}
