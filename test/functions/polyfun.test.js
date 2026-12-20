import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baseReward, tiedBaseReward, calculateTournamentPoints } from '../../supabase/functions/_shared/polyfun.js';

test('barème ordinaire : grands tournois et minimum de participation', () => {
  assert.equal(baseReward(1, 100), 100);
  assert.equal(baseReward(2, 100), 80);
  assert.equal(baseReward(3, 100), 65);
  assert.equal(baseReward(5, 100), 40);
  assert.equal(baseReward(6, 100), 25);
  assert.equal(baseReward(10, 100), 25);
  assert.equal(baseReward(11, 100), 10);
  assert.equal(baseReward(100, 100), 10);
});

test('petit tournoi : interpolation et participant unique', () => {
  assert.equal(baseReward(1, 5), 100);
  assert.equal(baseReward(2, 5), 78);
  assert.equal(baseReward(5, 5), 10);
  assert.equal(baseReward(1, 1), 10);
});

test('égalités : moyenne des récompenses des positions occupées', () => {
  assert.equal(tiedBaseReward(1, 2, 10), 90);
  assert.equal(tiedBaseReward(2, 2, 10), 72.5);
});

test('tout participant actif est crédité, même après une défaite intégrale', () => {
  const rows = calculateTournamentPoints([
    { playerId: 'winner', rank: 1, playedGames: 3 },
    { playerId: 'loser', rank: 2, playedGames: 3 },
    { playerId: 'absent', rank: 3, playedGames: 0 },
  ]);
  assert.deepEqual(rows.map((row) => [row.playerId, row.points]), [['winner', 100], ['loser', 10]]);
});

test('catégories : coefficient verrouillable et points non mélangés avec l’Elo', () => {
  const rows = calculateTournamentPoints([{ playerId: 'p', rank: 1, playedGames: 1 }], 'major');
  assert.equal(rows[0].basePoints, 10);
  assert.equal(rows[0].multiplier, 1.5);
  assert.equal(rows[0].points, 15);
  assert.throws(() => calculateTournamentPoints([], 'unknown'), /inconnue/);
});
