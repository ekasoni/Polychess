// Barème PolyFun officiel — fonctions pures, sans réseau ni accès à la base.
// Les entrées doivent provenir des résultats officiels validés par la base.

export const POLYFUN_TIERS = Object.freeze({
  ordinary: 1,
  major: 1.5,
  championship: 2,
});

export const ORDINARY_REWARDS = Object.freeze({ 1: 100, 2: 80, 3: 65, 4: 50, 5: 40 });

const round = (value) => Math.round(Number(value));

/** Récompense de base avant coefficient, selon le nombre de participants actifs et le rang. */
export function baseReward(rank, activeCount) {
  const r = Number(rank);
  const n = Number(activeCount);
  if (!Number.isInteger(r) || r < 1 || !Number.isInteger(n) || n < 1 || r > n) return 0;
  if (n === 1) return 10;
  if (n < 10) return round(10 + (90 * (n - r)) / (n - 1));
  if (r <= 5) return ORDINARY_REWARDS[r];
  if (r <= 10) return 25;
  return 10;
}

/**
 * Récompense d'une position ex aequo : moyenne des positions occupées.
 * Le rang officiel est conservé, aucun départage artificiel n'est produit.
 */
export function tiedBaseReward(rank, tieSize, activeCount) {
  const r = Number(rank);
  const tie = Math.max(1, Number(tieSize) || 1);
  const n = Number(activeCount);
  const rewards = Array.from({ length: tie }, (_, i) => baseReward(r + i, n));
  return rewards.length ? rewards.reduce((sum, value) => sum + value, 0) / rewards.length : 0;
}

/**
 * Calcule les crédits d'un tournoi officiel.
 * rows: [{ playerId, username, rank, tieSize?, playedGames }]
 * Seuls les participants ayant joué au moins une partie sont crédités.
 */
export function calculateTournamentPoints(rows, tier = 'ordinary') {
  if (!Object.hasOwn(POLYFUN_TIERS, tier)) throw new Error(`Catégorie PolyFun inconnue : ${tier}`);
  const multiplier = POLYFUN_TIERS[tier];
  const active = (Array.isArray(rows) ? rows : [])
    .filter((row) => Number(row?.playedGames ?? 0) > 0 && Number.isInteger(Number(row?.rank)) && Number(row.rank) > 0)
    .map((row) => ({ ...row, rank: Number(row.rank), playedGames: Number(row.playedGames) }));
  const activeCount = active.length;
  return active.map((row) => {
    const tieSize = Number.isInteger(Number(row.tieSize)) && Number(row.tieSize) > 0 ? Number(row.tieSize) : 1;
    const basePoints = tiedBaseReward(row.rank, tieSize, activeCount);
    return {
      ...row,
      basePoints,
      multiplier,
      points: Math.round(basePoints * multiplier * 100) / 100,
    };
  });
}
