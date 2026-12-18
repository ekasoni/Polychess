// Calcul des récompenses mensuelles — fonction pure (aucun accès réseau ni base), donc testable.
// Entrées fournies par la fonction SQL awards_inputs(mois) :
//   stats    : [{playerId, category, start, peak, final, gamesDelta}]  progression de l'Elo de référence (D, P, F)
//   eligible : [playerId]                                             joueurs éligibles (compte vérifié, profil actif…)
//   events   : [{playerId, category, score, oppBefore, at, id, tournamentId}]  parties de tournois validées du mois
import { CATEGORIES } from './util.js';

export const DEFAULT_WEIGHTS = { weightPeak: 0.4, weightFinal: 0.6, minRankedGames: 30 };

/** S = 0,4 (P − D) + 0,6 (F − D) ; D départ, P pic, F final. */
export const mvpScore = (start, peak, final, w = DEFAULT_WEIGHTS) => w.weightPeak * (peak - start) + w.weightFinal * (final - start);

/** Scores centrés-réduits (z) ; écart-type nul => 0. map: Map(id -> valeur). */
export function zScores(map) {
  const vals = [...map.values()];
  const out = new Map();
  if (!vals.length) return out;
  const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
  const sd = Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / vals.length);
  for (const [k, v] of map) out.set(k, sd === 0 ? 0 : (v - mean) / sd);
  return out;
}

export function computeAwards({ stats = [], eligible = [], events = [] }, weights = {}) {
  const w = { ...DEFAULT_WEIGHTS, ...weights };
  const ok = new Set(eligible);
  const results = [];
  const excluded = [];
  const perCat = {};
  const byId = (a, b) => (a.pid < b.pid ? -1 : a.pid > b.pid ? 1 : 0);

  for (const cat of CATEGORIES) {
    const rows = [];
    for (const s of stats) {
      if (s.category !== cat || !ok.has(s.playerId)) continue;
      if (s.start == null || s.final == null) continue;
      if (s.gamesDelta < w.minRankedGames) { excluded.push({ playerId: s.playerId, category: cat, reason: `${s.gamesDelta} parties < ${w.minRankedGames}` }); continue; }
      rows.push({ pid: s.playerId, start: s.start, peak: s.peak, final: s.final, gamesDelta: s.gamesDelta, gain: s.final - s.start, S: mvpScore(s.start, s.peak, s.final, w) });
    }
    perCat[cat] = rows;
    const pick = (arr, key) => [...arr].sort((a, b) => b[key] - a[key] || b.final - a.final || byId(a, b))[0];
    if (rows.length) {
      const m = pick(rows, 'S');
      results.push({ award: 'mvp', category: cat, playerId: m.pid, value: m.S, details: { formula: `S = ${w.weightPeak}(P−D) + ${w.weightFinal}(F−D)`, D: m.start, P: m.peak, F: m.final, games: m.gamesDelta, candidates: rows.length } });
      const p = pick(rows, 'gain');
      results.push({ award: 'progression', category: cat, playerId: p.pid, value: p.gain, details: { D: p.start, F: p.final, candidates: rows.length } });
      const b = pick(rows, 'final');
      results.push({ award: 'best_player', category: cat, playerId: b.pid, value: b.final, details: { rating: b.final, candidates: rows.length } });
    }
  }

  // MVP général : moyenne des scores z par cadence, pour qu'aucune cadence ne domine artificiellement.
  const zByCat = Object.fromEntries(CATEGORIES.map((c) => [c, zScores(new Map(perCat[c].map((r) => [r.pid, r.S])))]));
  const generalPlayers = new Set(CATEGORIES.flatMap((c) => perCat[c].map((r) => r.pid)));
  const gen = [...generalPlayers].map((pid) => {
    const zs = CATEGORIES.filter((c) => zByCat[c].has(pid)).map((c) => ({ c, z: zByCat[c].get(pid) }));
    return { pid, z: zs.reduce((s, x) => s + x.z, 0) / zs.length, zs };
  }).sort((a, b) => b.z - a.z || byId(a, b));
  if (gen.length) results.push({ award: 'mvp', category: 'general', playerId: gen[0].pid, value: gen[0].z, details: { method: 'moyenne des scores z par cadence', perCategory: gen[0].zs, candidates: gen.length } });
  const allGains = CATEGORIES.flatMap((c) => perCat[c].map((r) => ({ ...r, c }))).sort((a, b) => b.gain - a.gain || byId(a, b));
  if (allGains.length) results.push({ award: 'progression', category: 'general', playerId: allGains[0].pid, value: allGains[0].gain, details: { category: allGains[0].c, D: allGains[0].start, F: allGains[0].final } });

  // Récompenses liées aux tournois (parties validées d'événements terminés).
  const evs = events.filter((e) => ok.has(e.playerId)).map((e) => ({ ...e, pid: e.playerId })).sort((a, b) => (a.at - b.at) || (a.id - b.id));
  const part = new Map();
  for (const e of evs) {
    const p = part.get(e.pid) ?? { pid: e.pid, points: 0, wins: 0, n: 0 };
    p.points += e.score; p.n++; if (e.score === 1) p.wins++;
    part.set(e.pid, p);
  }
  const bp = [...part.values()].sort((a, b) => b.points - a.points || b.wins - a.wins || a.n - b.n || byId(a, b))[0];
  if (bp) results.push({ award: 'best_participant', category: 'general', playerId: bp.pid, value: bp.points, details: { games: bp.n, wins: bp.wins } });

  const perT = new Map();
  for (const e of evs) {
    const k = `${e.pid}|${e.tournamentId}`;
    const x = perT.get(k) ?? { pid: e.pid, tid: e.tournamentId, n: 0, w: 0, l: 0, opp: 0 };
    x.n++; x.opp += e.oppBefore; if (e.score === 1) x.w++; else if (e.score === 0) x.l++;
    perT.set(k, x);
  }
  const perf = [...perT.values()].filter((x) => x.n >= 5).map((x) => ({ ...x, perf: x.opp / x.n + (400 * (x.w - x.l)) / x.n })).sort((a, b) => b.perf - a.perf || byId(a, b))[0];
  if (perf) results.push({ award: 'best_performance', category: 'general', playerId: perf.pid, value: Math.round(perf.perf), details: { tournamentId: perf.tid, games: perf.n, wins: perf.w, losses: perf.l, avgOpponent: Math.round(perf.opp / perf.n), method: 'performance ≈ moyenne adverse + 400 × (V − D) / n (approximation linéaire, minimum 5 parties)' } });

  const streak = new Map();
  const best = new Map();
  for (const e of evs) {
    const cur = e.score === 1 ? (streak.get(e.pid) ?? 0) + 1 : 0;
    streak.set(e.pid, cur);
    if (cur > (best.get(e.pid) ?? 0)) best.set(e.pid, cur);
  }
  const bs = [...best.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
  if (bs && bs[1] >= 2) results.push({ award: 'win_streak', category: 'general', playerId: bs[0], value: bs[1], details: { note: 'Victoires consécutives, parties de tournois validées du mois' } });

  return { awards: results, excluded };
}
