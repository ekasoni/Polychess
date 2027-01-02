// Edge Functions (logique partagée) contre la vraie base : parcours complet joueur -> inscription -> collecte -> Elo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newDb, as, asSafe } from '../sql/harness.js';
import { createPgStore } from './pg-store.js';
import { fakeConnectors, rt } from './fakes.js';
import { playerAction, adminAction, toAppError } from '../../supabase/functions/_shared/actions.js';
import { runWorker } from '../../supabase/functions/_shared/worker.js';

const ADMIN = '00000000-0000-0000-0000-0000000000a1';
const U = (n) => `00000000-0000-0000-0000-00000000000${n}`;

async function setup() {
  const db = await newDb();
  await db.query(`insert into auth.users (id,email,email_confirmed_at) values ($1,'admin@club.test',now())`, [ADMIN]);
  await db.query(`insert into admins values ($1)`, [ADMIN]);
  const store = createPgStore(db);
  const fake = fakeConnectors();
  const t0 = Date.now();
  const later = () => t0 + 10 * 60_000;       // horloge « plus tard » pour passer les délais anti-abus
  return { db, store, fake, deps: { store, connectors: fake.connectors, now: later } };
}
async function newUserPlayer(db, n, name) {
  await db.query(`insert into auth.users (id,email,email_confirmed_at) values ($1,$2,now())`, [U(n), `${name}@x.test`]);
  return (await as(db, U(n), `select claim_profile($1) id`, [name])).rows[0].id;
}
async function linkAccount(ctx, userId, platform, name, ratings) {
  const { fake, deps } = ctx;
  fake.state[platform].users[name.toLowerCase()] = { uid: `${platform}-${name}`, username: name, ratings, proof: '' };
  const link = await playerAction({ action: 'link', params: { platform, username: name }, userId }, deps);
  assert.equal(link.status, 'verified');
  assert.equal(link.verification_code, null);
  return link.accountId;
}
const rejects = async (p, status, code) => {
  try { await p; } catch (e) { const a = toAppError(e); assert.equal(a.status, status, a.message); if (code) assert.equal(a.code, code); return a; }
  assert.fail('une erreur était attendue');
};

test('parcours joueur : association directe par pseudo, import immédiat et synchronisation', async () => {
  const ctx = await setup(); const { db, fake, deps, store } = ctx;
  await newUserPlayer(db, 1, 'Alice');
  fake.state.lichess.users.alice_li = { uid: 'alice_li', username: 'Alice_li', ratings: { blitz: rt(1800) }, proof: '' };
  await rejects(playerAction({ action: 'link', params: { platform: 'lichess', username: 'x' }, userId: U(1) }, deps), 400);
  const link = await playerAction({ action: 'link', params: { platform: 'lichess', username: 'alice_li' }, userId: U(1) }, deps);
  assert.equal(link.username, 'alice_li');
  assert.equal(link.verification_code, null);
  assert.equal(link.status, 'verified');
  assert.equal(link.initialImport.synced, true);
  assert.deepEqual(link.initialImport.categories, ['blitz']);
  const provisional = await as(db, 'anon', `select rating, provisional from rankings('reference','blitz')`);
  assert.deepEqual(provisional.rows.map((x) => [Number(x.rating), x.provisional]), [[1800, true]]);
  // aucun code de preuve n’est créé ni lisible par un tiers
  assert.equal((await asSafe(db, 'anon', `select verification_code from external_accounts`)).ok, false);
  // le worker lit l'Elo
  const stats = await runWorker({ ...deps, budgetMs: 5000 });
  assert.ok(stats.done >= 1 && stats.failed === 0);
  const r = await as(db, 'anon', `select rating, provisional from rankings('reference','blitz')`);
  assert.deepEqual(r.rows.map((x) => [Number(x.rating), x.provisional]), [[1800, true]]);   // un seul compte => provisoire
  // la synchronisation ne porte que sur les comptes du joueur courant
  await newUserPlayer(db, 2, 'Bob');
  await rejects(playerAction({ action: 'sync', params: {}, userId: U(2) }, deps), 400);
  const sync = await playerAction({ action: 'sync', params: {}, userId: U(1) }, deps);
  assert.equal(sync.accounts[0].synced, true);
  // joueur sans profil
  await db.query(`insert into auth.users (id,email) values ($1,'z@x.test')`, [U(9)]);
  await rejects(playerAction({ action: 'sync', params: {}, userId: U(9) }, deps), 400);
});

test('Chess.com prioritaire et synchronisation manuelle des parties dans l’ordre des plateformes', async () => {
  const ctx = await setup(); const { db, fake, deps } = ctx;
  const playerId = await newUserPlayer(db, 1, 'Alice');
  const ccRatings = { blitz: rt(1950) };
  const liRatings = { blitz: rt(1800) };
  fake.state.chesscom.users.alice_cc = { uid: 'cc-alice', username: 'Alice_CC', ratings: ccRatings, proof: '' };
  fake.state.lichess.users.alice_li = { uid: 'li-alice', username: 'Alice_LI', ratings: liRatings, proof: '' };
  const mk = (id, white, black, playedAt) => ({ externalId: id, category: 'blitz', white, black, result: '1-0', status: 'confirmed', playedAt, rated: true, url: `https://chess.test/game/${id}` });
  const t = Date.now();
  fake.state.chesscom.recentGames.alice_cc = [mk('cc-old', 'Alice_CC', 'Opponent', t - 60_000)];
  fake.state.lichess.recentGames.alice_li = [mk('li-old', 'Alice_LI', 'Opponent', t - 60_000)];
  await playerAction({ action: 'link', params: { platform: 'lichess', username: 'alice_li' }, userId: U(1) }, deps);
  await playerAction({ action: 'link', params: { platform: 'chesscom', username: 'alice_cc' }, userId: U(1) }, deps);

  const preferred = (await db.query(
    `select rating, source from player_reference_ratings where player_id=$1 and category='blitz'`, [playerId]
  )).rows[0];
  assert.equal(Number(preferred.rating), 1950);
  assert.equal(preferred.source, 'chesscom');

  fake.state.chesscom.recentGames.alice_cc.push(mk('cc-new', 'Alice_CC', 'Opponent', t + 1));
  fake.state.lichess.recentGames.alice_li.push(mk('li-new', 'Alice_LI', 'Opponent', t + 1));
  const result = await playerAction({ action: 'sync', params: {}, userId: U(1) }, deps);
  assert.deepEqual(result.accounts.map((a) => a.platform), ['chesscom', 'lichess']);
  assert.equal(result.primaryPlatform, 'chesscom');
  assert.equal(result.accounts[0].games.added, 1);
  assert.equal(result.accounts[1].games.added, 1);
  assert.equal((await db.query(`select count(*)::int n from external_games where platform in ('chesscom','lichess')`)).rows[0].n, 4);
});

test('plateforme indisponible / limitée : tâche replanifiée ; inscription avec repli sur le dernier Elo', async () => {
  const ctx = await setup(); const { db, fake, deps, store } = ctx;
  await newUserPlayer(db, 1, 'Alice');
  await linkAccount(ctx, U(1), 'lichess', 'alice_li', { blitz: rt(1800) });
  await runWorker({ ...deps, budgetMs: 5000 });
  // 429 : pause imposée, aucune tentative consommée
  await db.query(`update external_accounts set last_checked_at = now() - interval '7 hours'`);
  await db.query(`select schedule_sync()`);
  fake.state.lichess.rateLimited = true;
  const st = await runWorker({ ...deps, budgetMs: 5000 });
  assert.ok(st.failed >= 1);
  const j = (await db.query(`select status, attempts, extract(epoch from run_after - now())::int d from sync_jobs where type='sync_account' and status='queued'`)).rows;
  assert.ok(j.length >= 1 && j[0].attempts === 0 && j[0].d > 50);
  fake.state.lichess.rateLimited = false;
  // inscription : Elo rafraîchi en direct, puis repli si Lichess est en panne
  const [t] = (await db.query(`insert into tournaments (name,venue,platform,category,format,starts_at,duration_minutes,min_rating) values ('Cup','online','lichess','blitz','arena', now()+interval '2 days', 60, 1000) returning id`)).rows;
  await as(db, ADMIN, `select tournament_transition($1,'published')`, [t.id]);
  await as(db, ADMIN, `select tournament_transition($1,'registration_open')`, [t.id]);
  fake.state.lichess.down = true;
  const reg = await playerAction({ action: 'register', params: { tournamentId: t.id }, userId: U(1) }, deps);
  assert.equal(reg.polyfun_status, 'registered'); assert.equal(reg.from_cache, true); assert.match(reg.warning, /dernier Elo connu/);
  await rejects(playerAction({ action: 'register', params: { tournamentId: t.id }, userId: U(1) }, deps), 409);
  // brouillon : invisible
  const [d] = (await db.query(`insert into tournaments (name,venue,platform,category,format,starts_at,duration_minutes) values ('Secret','online','lichess','blitz','arena', now()+interval '2 days', 60) returning id`)).rows;
  await rejects(playerAction({ action: 'register', params: { tournamentId: d.id }, userId: U(1) }, deps), 404);
});

test('tournoi Lichess de bout en bout : création de l\'arène, collecte, validation, Elo, annonce Discord, récompenses', async () => {
  const ctx = await setup(); const { db, fake, deps, store } = ctx;
  const names = ['alice', 'bob', 'carl'];
  for (let i = 0; i < 3; i++) { await newUserPlayer(db, i + 1, names[i]); await linkAccount(ctx, U(i + 1), 'lichess', names[i] + '_li', { blitz: rt(1500 + 100 * i) }); }
  await runWorker({ ...deps, budgetMs: 5000 });
  const [t] = (await db.query(`insert into tournaments (name,venue,platform,category,format,starts_at,duration_minutes) values ('PolyFun Blitz #1','online','lichess','blitz','arena', now()+interval '3 days', 60) returning id`)).rows;
  // admin : création automatique sur Lichess (jeton présent), puis cycle de vie
  const created = await adminAction({ action: 'create_arena', params: { tournamentId: t.id }, actor: 'admin:test' }, deps);
  assert.equal(created.external_id, 'ARENA001');
  assert.equal(fake.state.lichess.created[0].category, 'blitz');
  await rejects(adminAction({ action: 'create_arena', params: { tournamentId: t.id }, actor: 'x' }, deps), 400);
  await as(db, ADMIN, `select tournament_transition($1,'published')`, [t.id]);
  await as(db, ADMIN, `select tournament_transition($1,'registration_open')`, [t.id]);
  for (let i = 1; i <= 3; i++) await playerAction({ action: 'register', params: { tournamentId: t.id }, userId: U(i) }, deps);
  assert.equal((await db.query(`select count(*)::int n from registrations where tournament_id=$1 and not rating_from_cache`, [t.id])).rows[0].n, 3);
  await as(db, ADMIN, `select tournament_transition($1,'registration_closed')`, [t.id]);
  await as(db, ADMIN, `select tournament_transition($1,'in_progress')`, [t.id]);
  await db.query(`update tournaments set starts_at = now() - interval '2 hours', registration_closes_at = now() - interval '3 hours' where id=$1`, [t.id]);
  await as(db, ADMIN, `select tournament_transition($1,'awaiting_results')`, [t.id]);
  const mk = (id, w, b, result, at) => ({ externalId: id, white: w, black: b, result, status: 'confirmed', playedAt: at, round: null });
  const base = Date.now() - 3_600_000;
  fake.state.lichess.tournaments.ARENA001 = { state: 'finished', players: ['alice_li', 'bob_li', 'carl_li'],
    games: [mk('g000001', 'alice_li', 'bob_li', '1-0', base), mk('g000002', 'bob_li', 'carl_li', '1/2-1/2', base + 1), mk('g000003', 'carl_li', 'alice_li', '0-1', base + 2), mk('g000004', 'alice_li', 'carl_li', '1-0', base + 3), mk('g000005', 'bob_li', 'alice_li', '0-1', base + 4)],
    standings: [{ rank: 1, username: 'alice_li', score: 12, performance: 1900 }, { rank: 2, username: 'bob_li', score: 5, performance: 1500 }, { rank: 3, username: 'carl_li', score: 3, performance: 1400 }] };
  const stats = await runWorker({ ...deps, budgetMs: 10000, discordWebhook: 'https://discord.test/hook', fetchImpl: async (url, o) => { posted.push(JSON.parse(o.body).content); return { ok: true, status: 204 }; } });
  assert.equal(stats.failed, 0, JSON.stringify(stats));
  assert.equal((await db.query(`select status from tournaments where id=$1`, [t.id])).rows[0].status, 'completed');
  const elo = (await db.query(`select p.display_name n, i.rating from internal_ratings i join players p on p.id=i.player_id order by i.rating desc`)).rows;
  assert.equal(elo[0].n, 'alice'); assert.equal(elo.length, 3);
  assert.deepEqual((await db.query(`select username, rank from tournament_standings where tournament_id=$1 order by rank`, [t.id])).rows.map((r) => r.username), ['alice_li', 'bob_li', 'carl_li']);
  assert.ok(posted.some((m) => m.includes('Nouveau tournoi')), 'annonce Discord attendue');
  assert.equal((await db.query(`select count(*)::int n from notifications where announce and announced_at is null`)).rows[0].n, 0);
  // récompenses : tâche demandée par un admin, calculée par le worker
  await as(db, ADMIN, `select admin_compute_awards($1)`, [new Date().toISOString().slice(0, 7)]);
  const s2 = await runWorker({ ...deps, budgetMs: 5000 });
  assert.equal(s2.failed, 0);
  assert.ok((await db.query(`select 1 from audit_logs where action='awards.compute'`)).rows.length >= 1);
  assert.equal((await asSafe(db, U(1), `select admin_compute_awards('2026-11')`)).ok, false);   // réservé aux admins
});
const posted = [];
