import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newDb, as, asSafe } from './harness.js';
import { addPlayer, rt } from './helpers.js';

const ADMIN = '00000000-0000-0000-0000-0000000000a1';
const q = (db, sql, p) => db.query(sql, p).then(r => r.rows);

test('file de tâches : réservation atomique, temporisation progressive, 429, échec définitif, reprise', async () => {
  const db = await newDb();
  const p = await addPlayer(db, 'Rep', { lichess: { name: 'rep_l', ratings: { blitz: rt(1700) } } });
  await q(db, `delete from sync_jobs`);
  assert.equal((await q(db, `select value #>> '{}' as value from app_settings where key='sync_account_minutes'`))[0].value, '10');
  const s = await q(db, `select schedule_sync() r`);
  assert.equal(s[0].r.accounts, 0);   // vient d'être vérifié : rien à rafraîchir
  await q(db, `update external_accounts set last_checked_at = now() - interval '9 minutes'`);
  assert.equal((await q(db, `select schedule_sync() r`))[0].r.accounts, 0);   // pas encore dû
  await q(db, `update external_accounts set last_checked_at = now() - interval '11 minutes'`);
  assert.equal((await q(db, `select schedule_sync() r`))[0].r.accounts, 1);
  assert.equal((await q(db, `select schedule_sync() r`))[0].r.accounts, 1);   // dédoublonné
  assert.equal((await q(db, `select count(*)::int n from sync_jobs where type='sync_account' and status='queued'`))[0].n, 1);
  await q(db, `delete from sync_jobs where type <> 'sync_account'`);
  const [j] = await q(db, `select * from claim_job()`);
  assert.equal(j.status, 'running');
  assert.equal((await q(db, `select * from claim_job()`)).length, 0);   // déjà réservée : rien d'autre
  // indisponibilité : 60 s, 120 s, 240 s
  for (const [i, expected] of [[1, 60], [2, 120], [3, 240]]) {
    await q(db, `select fail_job($1,'unavailable','Lichess indisponible',503)`, [j.id]);
    const [x] = await q(db, `select status, attempts, extract(epoch from run_after - now())::int d from sync_jobs where id=$1`, [j.id]);
    assert.equal(x.status, 'queued'); assert.equal(x.attempts, i); assert.ok(Math.abs(x.d - expected) <= 2, `délai ${x.d} ≠ ${expected}`);
  }
  // 429 : pause imposée, ne consomme pas de tentative
  await q(db, `select fail_job($1,'rate_limit','Trop de requêtes',429,90000)`, [j.id]);
  const [r429] = await q(db, `select attempts, extract(epoch from run_after - now())::int d from sync_jobs where id=$1`, [j.id]);
  assert.equal(r429.attempts, 3); assert.ok(Math.abs(r429.d - 90) <= 2);
  // jamais réservée avant l'échéance
  assert.equal((await q(db, `select * from claim_job()`)).length, 0);
  // 6e échec => abandon + notification
  await q(db, `update sync_jobs set attempts = 5, status='running' where id=$1`, [j.id]);
  await q(db, `select fail_job($1,'unavailable','Toujours en panne',503)`, [j.id]);
  assert.equal((await q(db, `select status from sync_jobs where id=$1`, [j.id]))[0].status, 'dead');
  assert.ok((await q(db, `select 1 from notifications where kind='sync_failed' and player_id=$1`, [p])).length === 1);
  // un compte introuvable n'est pas retenté
  const [j2] = await q(db, `insert into sync_jobs (type, platform, player_id, status) values ('sync_account','lichess',$1,'running') returning id`, [p]);
  await q(db, `select fail_job($1,'not_found','404',404)`, [j2.id]);
  assert.equal((await q(db, `select status from sync_jobs where id=$1`, [j2.id]))[0].status, 'failed');
  // tâche oubliée en « running » : remise en file
  await q(db, `update sync_jobs set status='running', started_at = now() - interval '30 minutes' where id=$1`, [j.id]);
  assert.equal((await q(db, `select reap_stuck_jobs() n`))[0].n, 1);
  // administrateur : relance manuelle
  await q(db, `insert into auth.users (id,email) values ($1,'a@x.test')`, [ADMIN]); await q(db, `insert into admins values ($1)`, [ADMIN]);
  await q(db, `update sync_jobs set status='dead' where id=$1`, [j.id]);
  await as(db, ADMIN, `select requeue_job($1)`, [j.id]);
  assert.equal((await q(db, `select status, attempts from sync_jobs where id=$1`, [j.id]))[0].status, 'queued');
});

test('planificateur : ouverture/clôture/début/fin automatiques, rappel, récompenses du mois précédent planifiées', async () => {
  const db = await newDb();
  await q(db, `insert into auth.users (id,email) values ($1,'a@x.test')`, [ADMIN]); await q(db, `insert into admins values ($1)`, [ADMIN]);
  const [t] = await q(db, `insert into tournaments (name,venue,platform,category,format,starts_at,duration_minutes,registration_opens_at,registration_closes_at)
    values ('Auto','online','lichess','blitz','arena', now() + interval '30 minutes', 60, now() - interval '1 day', now() + interval '10 minutes') returning id`);
  await as(db, ADMIN, `select tournament_transition($1,'published')`, [t.id]);
  const st = async () => (await q(db, `select status from tournaments where id=$1`, [t.id]))[0].status;
  await q(db, `select scheduler_tick()`);
  assert.equal(await st(), 'registration_open');
  await q(db, `select scheduler_tick()`);   // le rappel part au passage suivant
  assert.ok((await q(db, `select 1 from notifications where kind='tournament_soon'`)).length >= 1);   // rappel (< 1 h)
  await q(db, `update tournaments set registration_closes_at = now() - interval '1 minute', starts_at = now() + interval '1 minute' where id=$1`, [t.id]);
  await q(db, `select scheduler_tick()`); assert.equal(await st(), 'registration_closed');
  await q(db, `update tournaments set starts_at = now() - interval '1 minute' where id=$1`, [t.id]);
  await q(db, `select scheduler_tick()`); assert.equal(await st(), 'in_progress');
  await q(db, `update tournaments set starts_at = now() - interval '2 hours', registration_closes_at = now() - interval '3 hours' where id=$1`, [t.id]);
  await q(db, `select scheduler_tick()`); assert.equal(await st(), 'awaiting_results');
  // pas de parties et délai (48 h) dépassé => vérification manuelle
  await q(db, `update tournaments set starts_at = now() - interval '4 days', registration_closes_at = now() - interval '5 days', registration_opens_at = now() - interval '6 days' where id=$1`, [t.id]);
  await q(db, `select scheduler_tick()`); assert.equal(await st(), 'results_review');
  assert.equal((await q(db, `select count(*)::int n from sync_jobs where type='compute_awards'`))[0].n, 1);
  const log = await q(db, `select level from sync_logs where level='error'`); assert.equal(log.length, 0);
});

test('import manuel : parties « en attente » jusqu\'à vérification ; récompenses et classement de progression', async () => {
  const db = await newDb();
  await q(db, `insert into auth.users (id,email) values ($1,'a@x.test')`, [ADMIN]); await q(db, `insert into admins values ($1)`, [ADMIN]);
  const a = await addPlayer(db, 'Alice', { chesscom: { name: 'alice_c', ratings: { blitz: rt(1500) } } });
  const b = await addPlayer(db, 'Bob', { chesscom: { name: 'bob_c', ratings: { blitz: rt(1500) } } });
  const [t] = await q(db, `insert into tournaments (name,venue,platform,category,format,starts_at,duration_minutes,external_id) values ('Cup','online','chesscom','blitz','arena', now() - interval '3 hours', 60,'cup1') returning id`);
  await q(db, `update tournaments set status='in_progress' where id=$1`, [t.id]);
  await q(db, `insert into registrations (tournament_id, player_id, polyfun_status, username) values ($1,$2,'registered','alice_c'),($1,$3,'registered','bob_c')`, [t.id, a, b]);
  await q(db, `update tournaments set status='awaiting_results' where id=$1`, [t.id]);
  const bad = await asSafe(db, ADMIN, `select import_games($1,'[{"white":"alice_c","black":"bob_c","result":"2-0","url":"https://www.chess.com/game/live/1"}]'::jsonb)`, [t.id]);
  assert.match(bad.err.message, /incomplète/);
  const r = await as(db, ADMIN, `select import_games($1,'[{"white":"alice_c","black":"bob_c","result":"1-0","url":"https://www.chess.com/game/live/123456"},{"white":"alice_c","black":"inconnu","result":"1-0","url":"https://www.chess.com/game/live/9"}]'::jsonb) r`, [t.id]);
  assert.equal(r.rows[0].r.added, 1); assert.equal(r.rows[0].r.ignored, 1);
  assert.equal((await q(db, `select status from tournament_games where external_game_id='123456'`))[0].status, 'pending');
  // la finalisation sans validation est impossible ; avec validation ⇒ Elo
  const [g] = await q(db, `select id from tournament_games where status='pending'`);
  await as(db, ADMIN, `select resolve_game($1,'confirmed',null,'Vérifié sur Chess.com')`, [g.id]);
  await as(db, ADMIN, `select finalize_tournament($1,'Résultats validés')`, [t.id]);
  assert.equal(Number((await q(db, `select rating from internal_ratings where player_id=$1`, [a]))[0].rating), 1520);
  assert.equal(Number((await q(db, `select rating from internal_ratings where player_id=$1`, [b]))[0].rating), 1480);
  // classement compétitif
  const rk = await q(db, `select name, rating from rankings('competitif','blitz')`);
  assert.deepEqual(rk.map(x => x.name), ['Alice', 'Bob']);
  // récompenses : remplacement du mois + notification seulement si le lauréat change
  const awards = JSON.stringify([{ award: 'mvp', category: 'general', playerId: a, value: 12.5, details: { x: 1 } }]);
  await q(db, `select save_awards('2026-11',$1::jsonb)`, [awards]);
  await q(db, `select save_awards('2026-11',$1::jsonb)`, [awards]);
  assert.equal((await q(db, `select count(*)::int n from monthly_awards`))[0].n, 1);
  assert.equal((await q(db, `select count(*)::int n from notifications where kind='award'`))[0].n, 1);
  assert.equal((await asSafe(db, 'service', `select save_awards('novembre','[]'::jsonb)`)).ok, false);
  // progression : (2e instantané) Alice passe de 1500 à 1620
  const [acc] = await q(db, `select id from external_accounts where player_id=$1`, [a]);
  await q(db, `update rating_snapshots set captured_at = date_trunc('month', now()) - interval '2 days' where player_id=$1`, [a]);
  await q(db, `select account_save_ratings($1,'uid-alice_c',$2::jsonb)`, [acc.id, JSON.stringify({ blitz: { ...rt(1620, 160) } })]);
  const pr = await q(db, `select name, gain, qualified from rankings('progression','blitz')`);
  assert.equal(pr[0].name, 'Alice'); assert.equal(Number(pr[0].gain), 120); assert.equal(pr[0].qualified, true);
});
