import { badRequest } from './errors.js';
import { mvpScore, zScores } from './elo.js';
import { tx } from './db.js';
import { CATEGORIES, json, monthRange, monthOf, previousMonth, parseJson } from './util.js';

export const AWARD_LABEL = {
  mvp: 'MVP du mois',
  progression: 'Meilleure progression',
  best_player: 'Meilleur joueur',
  best_participant: 'Meilleur participant',
  best_performance: 'Meilleure performance en tournoi',
  win_streak: 'Plus grande série de victoires',
};

export function makeAwards(ctx) {
  const { db, config } = ctx;
  const w = config.awards;

  function monthGames(start, end) {
    return db.prepare(`SELECT e.player_id AS pid, e.category, e.score, e.opponent_before AS oppBefore, e.played_at AS at, e.id AS eid, g.tournament_id AS tid
      FROM internal_rating_events e JOIN tournament_games g ON g.id = e.game_id
      WHERE e.played_at >= ? AND e.played_at < ? ORDER BY e.played_at, e.id`).all(start, end);
  }

  /** Calcule (ou recalcule) toutes les récompenses d'un mois ; chaque valeur est reproductible depuis l'historique. */
  function computeMonth(ym, actor = 'système') {
    const range = monthRange(ym);
    if (!range) throw badRequest('Mois invalide (AAAA-MM).');
    const [start, end] = range;
    const eligible = ctx.ratings.eligibleSet();
    const results = [];
    const excluded = [];
    const perCat = {};

    for (const cat of CATEGORIES) {
      const rows = [];
      for (const pid of eligible) {
        const st = ctx.ratings.periodRefStats(pid, cat, start, end);
        if (!st) continue;
        if (st.gamesDelta < w.minRankedGames) { excluded.push({ playerId: pid, category: cat, reason: `${st.gamesDelta} parties < ${w.minRankedGames}` }); continue; }
        rows.push({ pid, ...st, gain: st.final - st.start, S: mvpScore(st.start, st.peak, st.final, w) });
      }
      perCat[cat] = rows;
      const pick = (arr, key) => [...arr].sort((a, b) => b[key] - a[key] || b.final - a.final || a.pid.localeCompare(b.pid))[0];
      if (rows.length) {
        const m = pick(rows, 'S');
        results.push({ award: 'mvp', category: cat, pid: m.pid, value: m.S, details: { formula: `S = ${w.weightPeak}(P−D) + ${w.weightFinal}(F−D)`, D: m.start, P: m.peak, F: m.final, games: m.gamesDelta, candidates: rows.length } });
        const p = pick(rows, 'gain');
        results.push({ award: 'progression', category: cat, pid: p.pid, value: p.gain, details: { D: p.start, F: p.final, candidates: rows.length } });
        const b = pick(rows, 'final');
        results.push({ award: 'best_player', category: cat, pid: b.pid, value: b.final, details: { rating: b.final, candidates: rows.length } });
      }
    }

    // MVP général : moyenne des scores normalisés (z) par cadence, pour qu'aucune cadence ne domine artificiellement.
    const zByCat = Object.fromEntries(CATEGORIES.map((c) => [c, zScores(new Map(perCat[c].map((r) => [r.pid, r.S])))]));
    const generalPlayers = new Set(CATEGORIES.flatMap((c) => perCat[c].map((r) => r.pid)));
    const gen = [...generalPlayers].map((pid) => {
      const zs = CATEGORIES.filter((c) => zByCat[c].has(pid)).map((c) => ({ c, z: zByCat[c].get(pid) }));
      return { pid, z: zs.reduce((s, x) => s + x.z, 0) / zs.length, zs };
    }).sort((a, b) => b.z - a.z || a.pid.localeCompare(b.pid));
    if (gen.length) results.push({ award: 'mvp', category: 'general', pid: gen[0].pid, value: gen[0].z, details: { method: 'moyenne des scores z par cadence', perCategory: gen[0].zs, candidates: gen.length } });
    const allGains = CATEGORIES.flatMap((c) => perCat[c].map((r) => ({ ...r, c }))).sort((a, b) => b.gain - a.gain || a.pid.localeCompare(b.pid));
    if (allGains.length) results.push({ award: 'progression', category: 'general', pid: allGains[0].pid, value: allGains[0].gain, details: { category: allGains[0].c, D: allGains[0].start, F: allGains[0].final } });

    // Récompenses liées aux tournois (parties validées d'événements terminés).
    const evs = monthGames(start, end).filter((e) => eligible.has(e.pid));
    const part = new Map();
    for (const e of evs) {
      const p = part.get(e.pid) ?? { pid: e.pid, points: 0, wins: 0, n: 0 };
      p.points += e.score; p.n++; if (e.score === 1) p.wins++;
      part.set(e.pid, p);
    }
    const bp = [...part.values()].sort((a, b) => b.points - a.points || b.wins - a.wins || a.n - b.n || a.pid.localeCompare(b.pid))[0];
    if (bp) results.push({ award: 'best_participant', category: 'general', pid: bp.pid, value: bp.points, details: { games: bp.n, wins: bp.wins } });

    const perT = new Map();
    for (const e of evs) {
      const k = `${e.pid}|${e.tid}`;
      const x = perT.get(k) ?? { pid: e.pid, tid: e.tid, n: 0, w: 0, l: 0, opp: 0 };
      x.n++; x.opp += e.oppBefore; if (e.score === 1) x.w++; else if (e.score === 0) x.l++;
      perT.set(k, x);
    }
    const perf = [...perT.values()].filter((x) => x.n >= 5).map((x) => ({ ...x, perf: x.opp / x.n + (400 * (x.w - x.l)) / x.n })).sort((a, b) => b.perf - a.perf || a.pid.localeCompare(b.pid))[0];
    if (perf) results.push({ award: 'best_performance', category: 'general', pid: perf.pid, value: Math.round(perf.perf), details: { tournamentId: perf.tid, games: perf.n, wins: perf.w, losses: perf.l, avgOpponent: Math.round(perf.opp / perf.n), method: 'performance ≈ moyenne adverse + 400 × (V − D) / n (approximation linéaire, minimum 5 parties)' } });

    const streak = new Map();
    const best = new Map();
    for (const e of evs) {
      const cur = e.score === 1 ? (streak.get(e.pid) ?? 0) + 1 : 0;
      streak.set(e.pid, cur);
      if (cur > (best.get(e.pid) ?? 0)) best.set(e.pid, cur);
    }
    const bs = [...best.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    if (bs && bs[1] >= 2) results.push({ award: 'win_streak', category: 'general', pid: bs[0], value: bs[1], details: { note: 'Victoires consécutives, parties de tournois validées du mois' } });

    const previous = new Map(db.prepare('SELECT award, category, player_id FROM monthly_awards WHERE month = ?').all(ym).map((r) => [`${r.award}|${r.category}`, r.player_id]));
    const now = ctx.now();
    tx(db, () => {
      db.prepare('DELETE FROM monthly_awards WHERE month = ?').run(ym);
      const ins = db.prepare('INSERT INTO monthly_awards (month, award, category, player_id, value, details, computed_at) VALUES (?,?,?,?,?,?,?)');
      for (const r of results) ins.run(ym, r.award, r.category, r.pid, r.value, json(r.details), now);
      ctx.audit(actor, 'awards.compute', 'monthly_awards', ym, { after: { awards: results.length, excluded: excluded.length } });
    });
    for (const r of results) {
      if (previous.get(`${r.award}|${r.category}`) !== r.pid) {
        ctx.notify(r.pid, 'award', `${AWARD_LABEL[r.award]}${r.category !== 'general' ? ` — ${r.category}` : ''}`, `Félicitations ! Récompense ${ym}.`);
      }
    }
    return { month: ym, awards: results.length, excluded };
  }

  function ensurePreviousMonth() {
    const prev = previousMonth(ctx.now());
    const done = db.prepare("SELECT 1 FROM audit_logs WHERE action = 'awards.compute' AND entity_id = ? LIMIT 1").get(prev);
    if (!done) computeMonth(prev);
  }

  function list(ym = monthOf(ctx.now())) {
    if (!monthRange(ym)) throw badRequest('Mois invalide (AAAA-MM).');
    const rows = db.prepare('SELECT a.*, p.display_name AS name FROM monthly_awards a JOIN players p ON p.id = a.player_id WHERE a.month = ? AND p.is_demo = 0 ORDER BY a.award, a.category').all(ym);
    return { month: ym, awards: rows.map((r) => ({ award: r.award, label: AWARD_LABEL[r.award], category: r.category, playerId: r.player_id, name: r.name, value: r.value, details: parseJson(r.details, {}) })) };
  }
  const months = () => db.prepare('SELECT DISTINCT a.month FROM monthly_awards a JOIN players p ON p.id = a.player_id WHERE p.is_demo = 0 ORDER BY a.month DESC').all().map((r) => r.month);

  return { computeMonth, ensurePreviousMonth, list, months };
}
