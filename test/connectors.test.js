import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlatformClient } from '../src/http-client.js';
import { createChesscomConnector, parseResult, gameIdFromUrl } from '../src/connectors/chesscom.js';
import { createLichessConnector, normalizeGame } from '../src/connectors/lichess.js';
import { ExternalNotFound, ExternalRateLimit, ExternalUnavailable, ExternalBadData } from '../src/errors.js';

const res = (status, body, headers = {}) => ({
  status, ok: status >= 200 && status < 300,
  headers: { get: (k) => headers[k.toLowerCase()] ?? null },
  json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
});
function mockFetch(routes) {
  const log = [];
  let inFlight = 0, maxInFlight = 0;
  const f = async (url, opts) => {
    inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 5));
    inFlight--;
    log.push({ url, opts });
    const path = url.replace(/^https:\/\/[^/]+/, '');
    const r = routes[path];
    if (r instanceof Error) throw r;
    return typeof r === 'function' ? r(opts) : r ?? res(404, {});
  };
  f.log = log; f.max = () => maxInFlight;
  return f;
}
const client = (platform, fetchImpl, now = Date.now) => createPlatformClient({ platform, baseUrl: platform === 'chesscom' ? 'https://api.chess.com' : 'https://lichess.org', fetchImpl, userAgent: 'test-agent', gapMs: 0, now });

test('Chess.com : profil et statistiques des trois cadences', async () => {
  const f = mockFetch({
    '/pub/player/magnus': res(200, { player_id: 123, username: 'Magnus', status: 'premium', location: 'Oslo POLYCHESS-ABC12345' }),
    '/pub/player/magnus/stats': res(200, {
      chess_bullet: { last: { rating: 2100 }, best: { rating: 2200 }, record: { win: 10, loss: 4, draw: 1 } },
      chess_blitz: { last: { rating: 1850 }, best: { rating: 1900 }, record: { win: 50, loss: 40, draw: 10 } },
      chess_daily: { last: { rating: 1500 } }, // cadence hors périmètre : ignorée
    }),
  });
  const c = createChesscomConnector(client('chesscom', f));
  const p = await c.fetchProfile('Magnus');
  assert.equal(p.uid, '123');
  assert.equal(p.status, 'active');
  assert.match(p.proofText, /POLYCHESS-ABC12345/);
  const r = await c.fetchRatings('Magnus');
  assert.deepEqual(Object.keys(r).sort(), ['blitz', 'bullet']); // rapid jamais joué : non inventé
  assert.equal(r.blitz.rating, 1850);
  assert.equal(r.blitz.games, 100);
  assert.equal(r.bullet.draws, 1);
  assert.equal(r.blitz.best, 1900);
  assert.equal(f.log[0].opts.headers['User-Agent'], 'test-agent');
});

test('Chess.com : compte fermé reconnu', async () => {
  const f = mockFetch({ '/pub/player/gone': res(200, { player_id: 9, username: 'gone', status: 'closed:fair_play_violations' }) });
  const c = createChesscomConnector(client('chesscom', f));
  assert.equal((await c.fetchProfile('gone')).status, 'banned');
});

test('Chess.com : rattrapage depuis le curseur sur plusieurs archives mensuelles', async () => {
  const since = Date.UTC(2026, 10, 15), until = Date.UTC(2026, 11, 10);
  const game = (id, end) => ({ url: `https://www.chess.com/game/live/${id}`, end_time: end / 1000, time_class: 'blitz', rated: true, white: { username: 'A', result: 'win' }, black: { username: 'B', result: 'resigned' } });
  const f = mockFetch({
    '/pub/player/joueur/games/archives': res(200, { archives: ['https://api.chess.com/pub/player/joueur/games/2026/10', 'https://api.chess.com/pub/player/joueur/games/2026/11', 'https://api.chess.com/pub/player/joueur/games/2026/12'] }),
    '/pub/player/joueur/games/2026/11': res(200, { games: [game('1001', Date.UTC(2026, 10, 14)), game('1002', Date.UTC(2026, 10, 20))] }),
    '/pub/player/joueur/games/2026/12': res(200, { games: [game('1003', Date.UTC(2026, 11, 5)), game('1004', Date.UTC(2026, 11, 11))] }),
  });
  const games = await createChesscomConnector(client('chesscom', f)).fetchRecentGames('Joueur', { since, until });
  assert.deepEqual(games.map((g) => g.externalId), ['1002', '1003']);
  assert.equal(f.log.some((x) => x.url.endsWith('/2026/10')), false);
});

test('Lichess : profil, preuve dans la biographie, cadences ; W/D/L non inventés', async () => {
  const f = mockFetch({
    '/api/user/thibault': res(200, { id: 'thibault', username: 'Thibault', perfs: { bullet: { games: 50, rating: 2000, prov: true }, blitz: { games: 200, rating: 2100 }, rapid: { games: 0, rating: 1500 } }, profile: { bio: 'code POLYCHESS-ZZZ99999' } }),
  });
  const c = createLichessConnector(client('lichess', f));
  const p = await c.fetchProfile('Thibault');
  assert.equal(p.uid, 'thibault');
  assert.match(p.proofText, /ZZZ99999/);
  const r = await c.fetchRatings('Thibault', p);
  assert.deepEqual(Object.keys(r).sort(), ['blitz', 'bullet']); // rapid : 0 partie => non classé
  assert.equal(r.bullet.provisional, true);
  assert.equal(r.blitz.wins, null);
  assert.equal(f.log.length, 1); // un seul appel (profil réutilisé)
});

test('Lichess : compte fermé', async () => {
  const f = mockFetch({ '/api/user/old': res(200, { id: 'old', username: 'Old', disabled: true }) });
  assert.equal((await createLichessConnector(client('lichess', f)).fetchProfile('old')).status, 'closed');
});

test('Lichess : export borné par since/until sans plafond fixe à 100 parties', async () => {
  const since = Date.UTC(2026, 10, 1), until = since + 60_000;
  const g = { id: 'game1234', status: 'mate', winner: 'white', rated: false, speed: 'blitz', lastMoveAt: since + 1000, players: { white: { user: { name: 'A' } }, black: { user: { name: 'B' } } } };
  const path = `/api/games/user/joueur?moves=false&since=${since}&until=${until}&sort=dateAsc`;
  const f = mockFetch({ [path]: res(200, JSON.stringify(g)) });
  const games = await createLichessConnector(client('lichess', f)).fetchRecentGames('Joueur', { since, until });
  assert.equal(games.length, 1);
  assert.equal(games[0].rated, false);
  assert.equal(new URL(`https://lichess.org${f.log[0].url}`).searchParams.get('max'), null);
});

test('404 => ExternalNotFound ; 5xx / réseau => ExternalUnavailable ; JSON invalide => ExternalBadData', async () => {
  const f = mockFetch({
    '/pub/player/x': res(404, {}), '/pub/player/y': res(503, {}), '/pub/player/z': new Error('ECONNRESET'),
    '/pub/player/w': { status: 200, ok: true, headers: { get: () => null }, json: async () => { throw new Error('bad'); } },
  });
  const cl = client('chesscom', f);
  await assert.rejects(cl.json('/pub/player/x'), ExternalNotFound);
  await assert.rejects(cl.json('/pub/player/y'), ExternalUnavailable);
  await assert.rejects(cl.json('/pub/player/z'), ExternalUnavailable);
  await assert.rejects(cl.json('/pub/player/w'), ExternalBadData);
});

test('429 : pause d’au moins 1 minute, aucune requête pendant la pause', async () => {
  let t = 1_000_000;
  const f = mockFetch({ '/api/user/a': res(429, {}) , '/api/user/b': res(200, { id: 'b', username: 'b' }) });
  const cl = client('lichess', f, () => t);
  await assert.rejects(cl.json('/api/user/a'), (e) => e instanceof ExternalRateLimit && e.retryAfterMs >= 60_000);
  const before = f.log.length;
  await assert.rejects(cl.json('/api/user/b'), ExternalRateLimit); // refusé localement
  assert.equal(f.log.length, before);
  t += 61_000;
  assert.equal((await cl.json('/api/user/b')).id, 'b'); // reprise après la pause
});

test('Retry-After supérieur à 60 s respecté', async () => {
  const f = mockFetch({ '/p': res(429, {}, { 'retry-after': '180' }) });
  await assert.rejects(client('chesscom', f).json('/p'), (e) => e.retryAfterMs === 180_000);
});

test('requêtes strictement séquentielles même lancées en parallèle', async () => {
  const f = mockFetch({ '/a': res(200, { n: 1 }), '/b': res(200, { n: 2 }), '/c': res(200, { n: 3 }) });
  const cl = client('lichess', f);
  const out = await Promise.all([cl.json('/a'), cl.json('/b'), cl.json('/c')]);
  assert.deepEqual(out.map((x) => x.n), [1, 2, 3]);
  assert.equal(f.max(), 1);
});

test('Chess.com : résultats de parties', () => {
  assert.deepEqual(parseResult('win', 'resigned'), { result: '1-0', status: 'confirmed' });
  assert.deepEqual(parseResult('checkmated', 'win'), { result: '0-1', status: 'confirmed' });
  assert.deepEqual(parseResult('agreed', 'agreed'), { result: '1/2-1/2', status: 'confirmed' });
  assert.deepEqual(parseResult('abandoned', 'win'), { result: '0-1', status: 'pending' }); // abandon : à confirmer
  assert.equal(parseResult('timeout', 'insufficient'), null); // combinaison ambiguë : jamais devinée
  assert.equal(parseResult('mystère', 'inconnu'), null); // jamais inventé
  assert.equal(gameIdFromUrl('https://www.chess.com/game/live/987654321'), '987654321');
});

test('Lichess : normalisation des parties (victoire, nulle, annulée, en cours)', () => {
  const base = { id: 'abc12345', players: { white: { user: { name: 'A' } }, black: { user: { name: 'B' } } }, createdAt: 1000 };
  assert.equal(normalizeGame({ ...base, status: 'mate', winner: 'white' }).result, '1-0');
  assert.equal(normalizeGame({ ...base, status: 'resign', winner: 'black' }).result, '0-1');
  assert.equal(normalizeGame({ ...base, status: 'draw' }).result, '1/2-1/2');
  assert.equal(normalizeGame({ ...base, status: 'aborted' }).status, 'void');
  assert.equal(normalizeGame({ ...base, status: 'started' }), null);
});

test('Lichess : tournoi Arena (résultats + parties NDJSON) et création avec jeton', async () => {
  const nd = (rows) => rows.map((r) => JSON.stringify(r)).join('\n');
  const f = mockFetch({
    '/api/tournament/ARENA001': res(200, { id: 'ARENA001', isFinished: true, fullName: 'Arène' }),
    '/api/tournament/ARENA001/results': res(200, nd([{ rank: 1, username: 'A', score: 14, performance: 2100 }, { rank: 2, username: 'B', score: 9 }])),
    '/api/tournament/ARENA001/games?moves=false': res(200, nd([{ id: 'g1', status: 'mate', winner: 'white', players: { white: { user: { name: 'A' } }, black: { user: { name: 'B' } } }, createdAt: 5 }])),
    '/api/tournament': (opts) => res(200, { id: 'NEWARENA' }),
  });
  const c = createLichessConnector(client('lichess', f), { token: 'tok' });
  const t = await c.fetchTournament('ARENA001', 'arena');
  assert.equal(t.state, 'finished');
  assert.equal(t.standings[0].performance, 2100);
  assert.equal(t.games.length, 1);
  const created = await c.createArena({ name: 'PolyFun Blitz', category: 'blitz', startsAt: 1, durationMinutes: 60, clocks: { blitz: [3, 0] } });
  assert.equal(created.id, 'NEWARENA');
  const post = f.log.find((x) => x.opts.method === 'POST');
  assert.equal(post.opts.headers.Authorization, 'Bearer tok');
  assert.match(String(post.opts.body), /clockTime=3/);
  const noTok = createLichessConnector(client('lichess', f));
  assert.equal(noTok.capabilities.createTournament, false);
  await assert.rejects(noTok.createArena({ name: 'x', category: 'blitz', startsAt: 1, durationMinutes: 60, clocks: { blitz: [3, 0] } }));
});
