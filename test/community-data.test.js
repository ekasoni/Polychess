import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchCommunityStats } from '../community-data.js';

const response = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

test('les statistiques publiques valides sont retenues et les appels sont séquentiels', async () => {
  const calls = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 2));
    inFlight--;
    if (url.includes('lichess.org')) return response(200, { id: 'polychessunikin', name: 'Polychess/Unikin', nbMembers: 207 });
    return response(200, { club_id: 805328, name: 'Polychess Kinshasa', members_count: 77, average_daily_rating: 691 });
  };

  const result = await fetchCommunityStats({ fetchImpl, now: () => 1_800_000_000_000 });
  assert.deepEqual(calls.map((x) => new URL(x.url).hostname), ['lichess.org', 'api.chess.com']);
  assert.equal(maxInFlight, 1);
  assert.equal(calls[0].options.headers['User-Agent'].startsWith('PolyChess/'), true);
  assert.equal([...calls[0].options.headers['User-Agent']].every((character) => character.charCodeAt(0) <= 127), true);
  assert.equal(result.clubs.lichess.members, 207);
  assert.equal(result.clubs.chesscom.members, 77);
  assert.equal(result.clubs.chesscom.averageDailyRating, 691);
  assert.equal(result.clubs.lichess.available, true);
  assert.equal(result.clubs.chesscom.available, true);
  assert.equal(result.clubs.lichess.retrievedAt, new Date(1_800_000_000_000).toISOString());
});

test('un 429 ou une erreur de transport laisse la statistique absente sans empêcher l’autre API', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.includes('lichess.org')) return response(429, {});
    return response(200, { club_id: 805328, name: 'Polychess Kinshasa', members_count: 77 });
  };
  const result = await fetchCommunityStats({ fetchImpl });
  assert.equal(calls.length, 2);
  assert.equal(result.clubs.lichess.available, false);
  assert.equal(result.clubs.lichess.members, null);
  assert.equal(result.clubs.chesscom.available, true);
  assert.equal(result.clubs.chesscom.members, 77);
  assert.equal(result.clubs.chesscom.averageDailyRating, null);
});

test('les réponses incomplètes ou appartenant à un autre club ne produisent aucun nombre', async () => {
  let n = 0;
  const fetchImpl = async () => {
    n++;
    if (n === 1) return response(200, { id: 'autre-equipe', nbMembers: 9000 });
    return response(200, { club_id: 123, members_count: 123456, average_daily_rating: 2000 });
  };
  const result = await fetchCommunityStats({ fetchImpl });
  assert.deepEqual(result.clubs.lichess, { url: 'https://lichess.org/team/polychessunikin', members: null, available: false });
  assert.deepEqual(result.clubs.chesscom, { url: 'https://www.chess.com/club/polychess-kinshasa/join', members: null, averageDailyRating: null, available: false });
});

test('les erreurs des deux plateformes sont affichées comme indisponibilité, jamais comme zéro', async () => {
  const result = await fetchCommunityStats({ fetchImpl: async () => { throw new Error('network down'); } });
  assert.equal(result.clubs.lichess.members, null);
  assert.equal(result.clubs.chesscom.members, null);
  assert.equal(result.clubs.lichess.available, false);
  assert.equal(result.clubs.chesscom.available, false);
});
