// Fonctions pures du moteur Elo : aucune dépendance base de données (donc testables et reproductibles).
export const round2 = (x) => Math.round(x * 100) / 100;

/** P_A = 1 / (1 + 10^((E_B - E_A)/400)) */
export const expectedScore = (ra, rb) => 1 / (1 + 10 ** ((rb - ra) / 400));

export const kFactor = (gamesPlayed, cfg) =>
  gamesPlayed < cfg.provisionalGames ? cfg.kProvisional : cfg.kStandard;

/**
 * Applique une partie. Les deux Elo sont mis à jour à partir des valeurs d'avant partie.
 * scoreA : 1, 0.5 ou 0. Arrondi à 2 décimales à chaque étape (déterminisme).
 */
export function applyGame(a, b, scoreA, cfg) {
  const pa = expectedScore(a.rating, b.rating);
  const pb = 1 - pa;
  const ka = kFactor(a.games, cfg);
  const kb = kFactor(b.games, cfg);
  return {
    a: { k: ka, expected: pa, before: a.rating, after: round2(a.rating + ka * (scoreA - pa)) },
    b: { k: kb, expected: pb, before: b.rating, after: round2(b.rating + kb * ((1 - scoreA) - pb)) },
  };
}

export const resultToScore = (result) => (result === '1-0' ? 1 : result === '0-1' ? 0 : 0.5);

/**
 * Rejoue une liste de parties validées (triée ici par date puis identifiant) et retourne
 * les Elo finaux ainsi que chaque événement. games: [{id, category, whiteId, blackId, result, playedAt}]
 */
export function replayGames(games, cfg) {
  const sorted = [...games].sort((x, y) => (x.playedAt - y.playedAt) || (x.id - y.id));
  const state = new Map(); // `${cat}|${player}` -> état
  const events = [];
  const get = (cat, pid) => {
    const key = `${cat}|${pid}`;
    if (!state.has(key)) {
      state.set(key, { playerId: pid, category: cat, rating: cfg.startRating, games: 0, wins: 0, losses: 0, draws: 0, best: cfg.startRating, updatedAt: 0 });
    }
    return state.get(key);
  };
  for (const g of sorted) {
    if (g.whiteId === g.blackId) continue;
    const w = get(g.category, g.whiteId);
    const b = get(g.category, g.blackId);
    const s = resultToScore(g.result);
    const r = applyGame(w, b, s, cfg);
    events.push(
      { playerId: w.playerId, category: g.category, gameId: g.id, opponentId: b.playerId, before: r.a.before, after: r.a.after, opponentBefore: r.b.before, k: r.a.k, expected: r.a.expected, score: s, playedAt: g.playedAt },
      { playerId: b.playerId, category: g.category, gameId: g.id, opponentId: w.playerId, before: r.b.before, after: r.b.after, opponentBefore: r.a.before, k: r.b.k, expected: r.b.expected, score: 1 - s, playedAt: g.playedAt },
    );
    w.rating = r.a.after; b.rating = r.b.after;
    w.games++; b.games++;
    if (s === 1) { w.wins++; b.losses++; } else if (s === 0) { w.losses++; b.wins++; } else { w.draws++; b.draws++; }
    w.best = Math.max(w.best, w.rating); b.best = Math.max(b.best, b.rating);
    w.updatedAt = b.updatedAt = g.playedAt;
  }
  return { ratings: [...state.values()], events };
}

/**
 * Elo de référence = moyenne des deux plateformes (indicateur PolyChess, pas une équivalence scientifique).
 * c, l : {rating, collectedAt} ou null. Une seule source => provisoire. Aucune => non classé.
 */
export function referenceRating(c, l, { now, staleMs }) {
  const parts = [];
  if (c) parts.push({ src: 'chesscom', ...c });
  if (l) parts.push({ src: 'lichess', ...l });
  if (!parts.length) return { rating: null, source: null, provisional: false, status: 'unranked', stale: false, collectedAt: null };
  const rating = parts.reduce((s, p) => s + p.rating, 0) / parts.length;
  const oldest = Math.min(...parts.map((p) => p.collectedAt));
  return {
    rating,
    source: parts.length === 2 ? 'both' : parts[0].src,
    provisional: parts.length === 1,
    status: parts.length === 1 ? 'provisional' : 'ok',
    stale: now - oldest > staleMs,
    collectedAt: oldest,
  };
}

/** S = 0,4 (P − D) + 0,6 (F − D) ; D départ, P pic, F final. */
export function mvpScore(start, peak, final, w = { weightPeak: 0.4, weightFinal: 0.6 }) {
  return w.weightPeak * (peak - start) + w.weightFinal * (final - start);
}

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
