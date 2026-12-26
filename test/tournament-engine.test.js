import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateStandings, generateSwissRound, generateRoundRobinRound, generateKnockoutRound } from '../web/js/tournament-engine.js';

const players = (n) => Array.from({ length: n }, (_, i) => ({ id: String(i + 1), name: `Joueur ${i + 1}`, rating: 1800 - i * 20 }));

test('Swiss : appariements complets, sans auto-appariement et bye unique', () => {
  const p = players(7);
  const pairs = generateSwissRound(p, [], 1);
  assert.equal(pairs.length, 4);
  assert.equal(pairs.filter((x) => x.status === 'bye').length, 1);
  assert.equal(new Set(pairs.flatMap((x) => [x.white_player_id, x.black_player_id].filter(Boolean))).size, 7);
  assert.ok(pairs.every((x) => x.white_player_id !== x.black_player_id));
});

test('Swiss : évite les rematches lorsque des adversaires sont disponibles', () => {
  const p = players(4);
  const previous = [{ white_player_id: '1', black_player_id: '2', result: '1-0', status: 'confirmed' },
    { white_player_id: '3', black_player_id: '4', result: '0-1', status: 'confirmed' }];
  const pairs = generateSwissRound(p, previous, 2);
  assert.ok(pairs.every((x) => ![['1','2'],['3','4']].some((ids) => ids.sort().join(':') === [x.white_player_id,x.black_player_id].sort().join(':'))));
});

test('Round Robin : chaque paire ne se rencontre qu’une fois', () => {
  const p = players(5); const all = [];
  for (let r = 1; r <= 5; r++) all.push(...generateRoundRobinRound(p, r));
  const real = all.filter((x) => x.black_player_id);
  assert.equal(real.length, 10);
  assert.equal(new Set(real.map((x) => [x.white_player_id, x.black_player_id].sort().join(':'))).size, 10);
  assert.equal(all.filter((x) => x.status === 'bye').length, 5);
});

test('Élimination directe : byes puis progression par vainqueurs', () => {
  const p = players(6);
  const first = generateKnockoutRound(p, [], 1);
  assert.equal(first.length, 4);
  assert.equal(first.filter((x) => x.status === 'bye').length, 2);
  const completed = first.map((g) => g.status === 'bye' ? g : { ...g, status: 'confirmed', result: '1-0' });
  const second = generateKnockoutRound(p, completed, 2);
  assert.equal(second.length, 2);
});

test('Classement : points puis Buchholz et résultats correctement cumulés', () => {
  const p = players(3);
  const games = [
    { white_player_id: '1', black_player_id: '2', result: '1-0', status: 'confirmed' },
    { white_player_id: '2', black_player_id: '3', result: '1/2-1/2', status: 'confirmed' },
  ];
  const table = calculateStandings(p, games);
  assert.equal(table[0].player_id, '1');
  assert.equal(table[0].score, 1);
  assert.equal(table.find((x) => x.player_id === '2').score, 0.5);
});
