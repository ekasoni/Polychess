import test from 'node:test';
import assert from 'node:assert/strict';
import {
  boardPoints, roundScore, matchWinner, matchPointsFor, pairBoards, suggestOrder,
  lineupIssues, matchStandings, playerStandings, isValidResult,
} from '../web/js/interclubs-model.js';

test('barème classique : victoire 1, nulle 0,5, défaite 0, forfaits', () => {
  assert.deepEqual(boardPoints('1-0'), { home: 1, away: 0 });
  assert.deepEqual(boardPoints('0-1'), { home: 0, away: 1 });
  assert.deepEqual(boardPoints('1/2-1/2'), { home: 0.5, away: 0.5 });
  assert.deepEqual(boardPoints('forfait_blanc'), { home: 0, away: 1 });
  assert.deepEqual(boardPoints('forfait_noir'), { home: 1, away: 0 });
  assert.deepEqual(boardPoints('non_jouee'), { home: 0, away: 0 });
  assert.deepEqual(boardPoints(null), { home: 0, away: 0 });
});

test('barème personnalisé pris en compte', () => {
  assert.deepEqual(boardPoints('1-0', { win: 3, loss: 0 }), { home: 3, away: 0 });
});

test('score collectif et complétude d\'une manche', () => {
  const boards = [{ result: '1-0' }, { result: '1/2-1/2' }, { result: '0-1' }, { result: '1-0' }];
  const s = roundScore(boards);
  assert.equal(s.home, 2.5); assert.equal(s.away, 1.5); assert.equal(s.complete, true);
  const partial = roundScore([{ result: '1-0' }, { result: null }]);
  assert.equal(partial.home, 1); assert.equal(partial.complete, false); assert.equal(partial.played, 1);
});

test('vainqueur et points de match (défaut et personnalisé)', () => {
  assert.equal(matchWinner(2.5, 1.5), 'home');
  assert.equal(matchWinner(2, 2), 'draw');
  assert.equal(matchWinner(1, 3), 'away');
  assert.equal(matchPointsFor(2.5, 1.5), 2);
  assert.equal(matchPointsFor(2, 2), 1);
  assert.equal(matchPointsFor(2, 2, { win: 3, draw: 1, loss: 0 }), 1);
});

test('appariement échiquier contre échiquier avec couleurs par manche', () => {
  const home = [{ id: 'h1', board_order: 1 }, { id: 'h2', board_order: 2 }, { id: 'h3', board_order: 3 }];
  const away = [{ id: 'a1', board_order: 1 }, { id: 'a2', board_order: 2 }, { id: 'a3', board_order: 3 }];
  const r1 = pairBoards(home, away, { round: 1 });
  assert.equal(r1.length, 3);
  assert.equal(r1[0].homePlayerId, 'h1'); assert.equal(r1[0].awayPlayerId, 'a1');
  assert.equal(r1[0].homeColor, 'white'); assert.equal(r1[0].awayColor, 'black');
  const r2 = pairBoards(home, away, { round: 2 });
  assert.equal(r2[1].homeColor, 'black'); assert.equal(r2[1].awayColor, 'white');
});

test('remplaçants et forfaits quand un titulaire est absent', () => {
  const home = [{ id: 'h1', board_order: 1 }, { id: 'h2', board_order: 2 }, { id: 'hr', board_order: 901 }];
  const away = [{ id: 'a1', board_order: 1 }, { id: 'a2', board_order: 2 }];
  const boards = pairBoards(home, away, { round: 1, absentIds: ['h2'] });
  assert.equal(boards[1].homePlayerId, 'hr'); assert.equal(boards[1].homeReplacement, true);
  const noSpare = pairBoards(home.slice(0, 2), away, { round: 1, absentIds: ['h2'] });
  assert.equal(noSpare[1].homePlayerId, null);
  assert.equal(noSpare[1].forfeit, 'forfait_blanc');
});

test('ordre proposé selon Elo et signalement des effectifs incomplets', () => {
  const players = [{ id: 'a', rating: 1800, board_order: 3 }, { id: 'b', rating: 2100, board_order: 1 }, { id: 'c', rating: null, board_order: 2 }];
  assert.deepEqual(suggestOrder(players).map((p) => p.id), ['b', 'a', 'c']);
  const issues = lineupIssues({ home: [{ id: 'h1', board_order: 1 }], away: [{ id: 'a1', board_order: 1, is_captain: true }], boards: 4, reserves: 1 });
  assert.ok(issues.some((i) => i.includes('1/4')), issues.join(' | '));
  assert.ok(issues.some((i) => i.includes('capitaine')));
});

test('classement des rencontres : points de match avant points individuels', () => {
  const matches = [
    { homeClubId: 'A', awayClubId: 'B', homeScore: 3, awayScore: 1, status: 'validated' },
    { homeClubId: 'B', awayClubId: 'C', homeScore: 2.5, awayScore: 1.5, status: 'validated' },
    { homeClubId: 'A', awayClubId: 'C', homeScore: 2, awayScore: 2, status: 'validated' },
    { homeClubId: 'A', awayClubId: 'B', homeScore: 0, awayScore: 4, status: 'draft' },
  ];
  const table = matchStandings(matches);
  assert.equal(table[0].clubId, 'A'); assert.equal(table[0].matchPoints, 3);
  assert.equal(table[1].clubId, 'B'); assert.equal(table[1].matchPoints, 2);
  assert.equal(table[2].clubId, 'C'); assert.equal(table[2].matchPoints, 1);
  assert.equal(table.find((c) => c.clubId === 'A').individualPoints, 5);
});

test('classement individuel : points, victoires, performance', () => {
  const boards = [
    { playerId: 'p1', clubId: 'A', homePlayerId: 'p1', result: '1-0', performance: 2200 },
    { playerId: 'p1', clubId: 'A', homePlayerId: 'p2', result: '0-1', performance: 2000 },
    { playerId: 'p2', clubId: 'B', homePlayerId: 'p2', result: '1-0' },
  ];
  const standings = playerStandings(boards);
  assert.equal(standings[0].playerId, 'p1'); assert.equal(standings[0].points, 2);
  assert.equal(standings[0].wins, 2); assert.equal(standings[0].performance, 2100);
});

test('codes de résultat valides uniquement', () => {
  assert.equal(isValidResult('1-0'), true);
  assert.equal(isValidResult('forfait_noir'), true);
  assert.equal(isValidResult('2-0'), false);
  assert.equal(isValidResult(''), false);
});
