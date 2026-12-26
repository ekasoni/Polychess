import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPairings, roundCount } from '../web/js/tournament-pairings.js';

const players = (count) => Array.from({ length: count }, (_, index) => ({
  id: index + 1, player_id: 'p' + (index + 1), display_name: 'Joueur ' + (index + 1),
  seed: index + 1, rating: 1500 + index * 25,
}));

test('toutes rondes : chacune des confrontations est unique', () => {
  const entries = players(4), games = [];
  for (let round = 1; round <= roundCount('round_robin', entries.length); round += 1) {
    games.push(...buildPairings({ format: 'round_robin', round, entries }).pairings);
  }
  const pairs = games.map((g) => [g.white_entry_id, g.black_entry_id].sort((a, b) => a - b).join(':'));
  assert.equal(pairs.length, 6);
  assert.equal(new Set(pairs).size, 6);
});

test('toutes rondes impaires : une exemption par ronde, sans répétition', () => {
  const entries = players(5), rounds = [];
  for (let round = 1; round <= 5; round += 1) rounds.push(buildPairings({ format: 'round_robin', round, entries }).pairings);
  assert.ok(rounds.every((games) => games.filter((g) => g.is_bye).length === 1));
  const byes = new Map(entries.map((entry) => [entry.id, 0]));
  rounds.flat().filter((g) => g.is_bye).forEach((g) => byes.set(g.white_entry_id, byes.get(g.white_entry_id) + 1));
  assert.ok([...byes.values()].every((n) => n === 1));
  const played = rounds.flat().filter((g) => !g.is_bye);
  assert.equal(played.length, 10);
  assert.equal(new Set(played.map((g) => [g.white_entry_id, g.black_entry_id].sort((a, b) => a - b).join(':'))).size, 10);
});

test('suisse : évite les revanches et attribue la prochaine exemption à un autre joueur', () => {
  const entries = players(5);
  const previousPairings = [
    { round_number: 1, white_entry_id: 1, black_entry_id: 2, result: '1-0', is_bye: false },
    { round_number: 1, white_entry_id: 3, black_entry_id: 4, result: '1/2-1/2', is_bye: false },
    { round_number: 1, white_entry_id: 5, black_entry_id: null, result: 'bye', is_bye: true },
  ];
  const standings = [{ player_id: 'p1', score: 1 }, { player_id: 'p2', score: 0 }, { player_id: 'p3', score: .5 }, { player_id: 'p4', score: .5 }, { player_id: 'p5', score: 1 }];
  const next = buildPairings({ format: 'swiss', round: 2, entries, previousPairings, standings });
  assert.equal(next.pairings.filter((g) => g.is_bye).length, 1);
  assert.notEqual(next.pairings.find((g) => g.is_bye).white_entry_id, 5);
  assert.equal(next.rematches, 0);
});

test('élimination : exemptions du premier tour et qualifiés au suivant', () => {
  const entries = players(5);
  const first = buildPairings({ format: 'knockout', round: 1, entries }).pairings;
  assert.equal(first.length, 4);
  assert.equal(first.filter((g) => g.is_bye).length, 3);
  const finished = first.map((g) => ({ ...g, round_number: 1, result: g.is_bye ? 'bye' : '1-0' }));
  const second = buildPairings({ format: 'knockout', round: 2, entries, previousPairings: finished }).pairings;
  assert.equal(second.length, 2);
  assert.ok(second.every((g) => !g.is_bye));
});

test('nombre de rondes calculé selon le format', () => {
  assert.equal(roundCount('round_robin', 4), 3);
  assert.equal(roundCount('round_robin', 5), 5);
  assert.equal(roundCount('knockout', 5), 3);
  assert.equal(roundCount('swiss', 1), 0);
});
