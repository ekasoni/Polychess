import test from 'node:test';
import assert from 'node:assert/strict';
import { expectedScore, applyGame, referenceRating, mvpScore, replayGames, zScores, kFactor } from '../src/elo.js';

const cfg = { startRating: 1500, kProvisional: 40, kStandard: 20, provisionalGames: 30 };

test('probabilité attendue : formule classique', () => {
  assert.equal(expectedScore(1500, 1500), 0.5);
  assert.ok(Math.abs(expectedScore(1900, 1500) - 0.9091) < 0.0001); // écart de 400 => 10/11
  assert.ok(Math.abs(expectedScore(1500, 1900) - 0.0909) < 0.0001);
});

test('mise à jour Elo : 1500 vs 1500, K=40, victoire => +20 / −20', () => {
  const r = applyGame({ rating: 1500, games: 0 }, { rating: 1500, games: 0 }, 1, cfg);
  assert.equal(r.a.after, 1520);
  assert.equal(r.b.after, 1480);
});

test('mise à jour Elo : nulle entre joueurs d’Elo différents', () => {
  const r = applyGame({ rating: 1600, games: 50 }, { rating: 1400, games: 50 }, 0.5, cfg);
  // P = 1/(1+10^(-200/400)) = 0.7597 ; 1600 + 20 × (0.5 − 0.7597) = 1594.81
  assert.equal(r.a.after, 1594.81);
  assert.equal(r.b.after, 1405.19);
});

test('K dépend du nombre de parties internes', () => {
  assert.equal(kFactor(0, cfg), 40);
  assert.equal(kFactor(29, cfg), 40);
  assert.equal(kFactor(30, cfg), 20);
});

test('Elo de référence : exemple du cahier des charges (1850 / 2050 => 1950)', () => {
  const opts = { now: 1_000_000, staleMs: 1000 };
  const r = referenceRating({ rating: 1850, collectedAt: 999_900 }, { rating: 2050, collectedAt: 999_950 }, opts);
  assert.equal(r.rating, 1950);
  assert.equal(r.source, 'both');
  assert.equal(r.provisional, false);
  assert.equal(r.stale, false);
});

test('Elo de référence : une seule plateforme => provisoire avec la source ; aucune => non classé', () => {
  const opts = { now: 1_000_000, staleMs: 1000 };
  const one = referenceRating(null, { rating: 1700, collectedAt: 999_999 }, opts);
  assert.deepEqual([one.rating, one.source, one.provisional, one.status], [1700, 'lichess', true, 'provisional']);
  const none = referenceRating(null, null, opts);
  assert.deepEqual([none.rating, none.status], [null, 'unranked']);
});

test('Elo de référence : une donnée trop ancienne est signalée', () => {
  const r = referenceRating({ rating: 1800, collectedAt: 0 }, { rating: 1800, collectedAt: 999_999 }, { now: 1_000_000, staleMs: 5000 });
  assert.equal(r.stale, true);
});

test('score MVP : exemple du cahier des charges => +152', () => {
  assert.ok(Math.abs(mvpScore(1800, 2000, 1920) - 152) < 1e-9);
});

test('rejeu déterministe et indépendant de l’ordre d’entrée', () => {
  const games = [
    { id: 3, category: 'blitz', whiteId: 'A', blackId: 'B', result: '1/2-1/2', playedAt: 300 },
    { id: 1, category: 'blitz', whiteId: 'A', blackId: 'B', result: '1-0', playedAt: 100 },
    { id: 2, category: 'blitz', whiteId: 'B', blackId: 'C', result: '0-1', playedAt: 200 },
  ];
  const a = replayGames(games, cfg);
  const b = replayGames([...games].reverse(), cfg);
  assert.deepEqual(a, b);
  const by = Object.fromEntries(a.ratings.map((r) => [r.playerId, r]));
  assert.equal(by.A.games, 2);
  assert.equal(by.A.wins, 1);
  assert.equal(by.A.draws, 1);
  // La somme des Elo est conservée (jeu à somme nulle quand les K sont identiques)
  const total = a.ratings.reduce((s, r) => s + r.rating, 0);
  assert.ok(Math.abs(total - 4500) < 0.05);
});

test('cadences indépendantes dans le rejeu', () => {
  const { ratings } = replayGames([
    { id: 1, category: 'blitz', whiteId: 'A', blackId: 'B', result: '1-0', playedAt: 1 },
    { id: 2, category: 'rapid', whiteId: 'A', blackId: 'B', result: '0-1', playedAt: 2 },
  ], cfg);
  const get = (p, c) => ratings.find((r) => r.playerId === p && r.category === c).rating;
  assert.equal(get('A', 'blitz'), 1520);
  assert.equal(get('A', 'rapid'), 1480);
});

test('scores normalisés : écart-type nul => 0', () => {
  const z = zScores(new Map([['a', 5], ['b', 5]]));
  assert.equal(z.get('a'), 0);
  const z2 = zScores(new Map([['a', 0], ['b', 10]]));
  assert.equal(z2.get('a'), -1);
  assert.equal(z2.get('b'), 1);
});
