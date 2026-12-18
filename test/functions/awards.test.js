import test from 'node:test';
import assert from 'node:assert/strict';
import { computeAwards, mvpScore, zScores } from '../../supabase/functions/_shared/awards.js';

test('MVP : S = 0,4 (P − D) + 0,6 (F − D) — exemple du cahier des charges 1800 / 2000 / 1920 => 152', () => {
  assert.equal(mvpScore(1800, 2000, 1920), 152);
});

test('z-scores : écart-type nul => 0', () => {
  assert.deepEqual([...zScores(new Map([['a', 5], ['b', 5]])).values()], [0, 0]);
  const z = zScores(new Map([['a', 1], ['b', 3]]));
  assert.equal(z.get('a'), -1); assert.equal(z.get('b'), 1);
});

test('récompenses : seuil de 30 parties, éligibilité, départage déterministe, tournois', () => {
  const stats = [
    { playerId: 'a', category: 'blitz', start: 1800, peak: 2000, final: 1920, gamesDelta: 45 },
    { playerId: 'b', category: 'blitz', start: 1500, peak: 1560, final: 1550, gamesDelta: 80 },
    { playerId: 'c', category: 'blitz', start: 1000, peak: 2500, final: 2400, gamesDelta: 10 },   // trop peu de parties
    { playerId: 'd', category: 'blitz', start: 1000, peak: 2500, final: 2400, gamesDelta: 90 },   // non éligible
  ];
  const events = [];
  let id = 0;
  for (let i = 0; i < 6; i++) events.push({ playerId: 'a', category: 'blitz', score: i < 5 ? 1 : 0, oppBefore: 1600, at: 1000 + i, id: ++id, tournamentId: 7 });
  events.push({ playerId: 'b', category: 'blitz', score: 1, oppBefore: 1500, at: 2000, id: ++id, tournamentId: 7 });
  const { awards, excluded } = computeAwards({ stats, eligible: ['a', 'b', 'c'], events });
  const get = (award, category) => awards.find((x) => x.award === award && x.category === category);
  assert.equal(get('mvp', 'blitz').playerId, 'a');
  assert.equal(get('mvp', 'blitz').value, 152);
  assert.equal(get('progression', 'blitz').playerId, 'a');           // +120 contre +50
  assert.equal(get('best_player', 'blitz').playerId, 'a');
  assert.equal(get('mvp', 'general').playerId, 'a');
  assert.equal(get('best_participant', 'general').playerId, 'a');
  assert.equal(get('win_streak', 'general').value, 5);
  const perf = get('best_performance', 'general');                    // ≥ 5 parties dans un même tournoi
  assert.equal(perf.playerId, 'a'); assert.equal(perf.value, Math.round(1600 + (400 * (5 - 1)) / 6));
  assert.deepEqual(excluded.map((e) => e.playerId), ['c']);
  assert.equal(awards.some((x) => x.playerId === 'd'), false);
  assert.equal(get('mvp', 'bullet'), undefined);                      // aucune donnée : aucune récompense inventée
});
