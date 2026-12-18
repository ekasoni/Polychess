import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newDb, as, asSafe } from './harness.js';
import { addPlayer, rt } from './helpers.js';

const ADMIN = '00000000-0000-0000-0000-0000000000a1';
const U1 = '00000000-0000-0000-0000-000000000001';
const U2 = '00000000-0000-0000-0000-000000000002';

async function setup() {
  const db = await newDb();
  await db.query(`insert into auth.users (id,email,email_confirmed_at) values ($1,'admin@club.test',now()),($2,'alice@x.test',now()),($3,'bob@x.test',now())`, [ADMIN, U1, U2]);
  await db.query(`insert into admins (user_id) values ($1)`, [ADMIN]);
  const alice = await addPlayer(db, 'Alice', { lichess: { name: 'alice_li', ratings: { blitz: rt(1700) } } });
  const bob = await addPlayer(db, 'Bob', { lichess: { name: 'bob_li', ratings: { blitz: rt(1500) } } });
  await db.query(`update players set user_id=$1 where id=$2`, [U1, alice]);
  await db.query(`update players set user_id=$1 where id=$2`, [U2, bob]);
  await db.query(`insert into player_private (player_id,email,phone) values ($1,'alice@x.test','+243000'),($2,'bob@x.test','+243111')`, [alice, bob]);
  return { db, alice, bob };
}

test('public (anon) : données publiques seulement, jamais d\'e-mail, de code ni de brouillon', async () => {
  const { db, alice } = await setup();
  assert.equal((await as(db, 'anon', `select count(*)::int n from players`)).rows[0].n, 2);
  assert.equal((await asSafe(db, 'anon', `select * from players`)).ok, false);           // colonnes privées non accordées
  assert.equal((await asSafe(db, 'anon', `select notif_prefs from players`)).ok, false);
  assert.equal((await asSafe(db, 'anon', `select email from player_private`)).ok, false);
  assert.equal((await asSafe(db, 'anon', `select verification_code from external_accounts`)).ok, false);
  assert.equal((await asSafe(db, 'anon', `select external_uid from external_accounts`)).ok, false);
  assert.ok((await as(db, 'anon', `select id,username,status from external_accounts`)).rows.length === 2);
  for (const tbl of ['audit_logs', 'sync_jobs', 'sync_logs', 'anomalies', 'notifications', 'app_settings', 'admins', 'external_games'])
    assert.equal((await asSafe(db, 'anon', `select 1 from ${tbl}`)).ok, false, tbl);
  // classements et statistiques publiques
  const rk = await as(db, 'anon', `select * from rankings('reference','blitz')`);
  assert.deepEqual(rk.rows.map(r => r.name), ['Alice', 'Bob']);
  assert.equal(rk.rows[0].rank, 1);
  // brouillon invisible ; joueur masqué invisible partout
  await db.query(`insert into tournaments (name,venue,platform,category,format,starts_at,duration_minutes) values ('Brouillon secret','online','lichess','blitz','arena',now()+interval '2 days',60)`);
  assert.equal((await as(db, 'anon', `select count(*)::int n from tournaments`)).rows[0].n, 0);
  assert.equal((await as(db, ADMIN, `select count(*)::int n from tournaments`)).rows[0].n, 1);
  await db.query(`update players set is_public=false where id=$1`, [alice]);
  assert.deepEqual((await as(db, 'anon', `select display_name from players`)).rows.map(r => r.display_name), ['Bob']);
  assert.deepEqual((await as(db, 'anon', `select name from rankings('reference','blitz')`)).rows.map(r => r.name), ['Bob']);
  assert.equal((await as(db, 'anon', `select count(*)::int n from external_ratings where player_id=$1`, [alice])).rows[0].n, 0);
  // écriture refusée
  assert.equal((await asSafe(db, 'anon', `insert into news (title,content) values ('x','y')`)).ok, false);
});

test('fonctions réservées au service : refusées à anon et aux joueurs connectés', async () => {
  const { db, alice } = await setup();
  const svc = [
    [`select account_link($1,'lichess','zz1','u','zz1')`, [alice]],
    [`select claim_job()`, []], [`select reap_stuck_jobs()`, []], [`select schedule_sync()`, []], [`select scheduler_tick()`, []],
    [`select register_tournament_for(1,$1)`, [alice]], [`select tournament_collect_apply(1,'{}'::jsonb)`, []],
    [`select save_awards('2026-11','[]'::jsonb)`, []], [`select tournament_set_external(1,'abc',null,'x')`, []],
    [`select account_save_ratings(1,'u','{}'::jsonb)`, []], [`select save_external_games(1,'[]'::jsonb)`, []], [`select recompute_snapshots($1)`, [alice]],
  ];
  for (const who of ['anon', U1, ADMIN]) for (const [sql, p] of svc) {
    const r = await asSafe(db, who, sql, p);
    assert.equal(r.ok, false, `${who === ADMIN ? 'admin' : who} ne doit pas pouvoir : ${sql}`);
    assert.match(r.err.message, /permission denied/i);
  }
  assert.equal((await asSafe(db, 'service', `select reap_stuck_jobs()`)).ok, true);
  // fonctions internes (schéma private) : exécutables seulement via les fonctions publiques
  assert.equal((await asSafe(db, U1, `select private.rebuild_internal_ratings()`)).ok, false);
});

test('fonctions admin : refusées à un simple joueur, acceptées à un admin', async () => {
  const { db } = await setup();
  for (const sql of [`select rebuild_ratings('x')`, `select sync_overview()`, `select export_backup()`, `select requeue_job(1)`])
    assert.match((await asSafe(db, U1, sql)).err.message, /administrateur|réservé|interdit/i, sql);
  assert.equal((await asSafe(db, ADMIN, `select rebuild_ratings('Contrôle')`)).ok, true);
  const bk = await as(db, ADMIN, `select export_backup() b`);
  assert.equal(bk.rows[0].b.tables.players.length, 2);
  assert.ok(Object.keys(bk.rows[0].b.tables).includes('news'));
  assert.equal((await asSafe(db, ADMIN, `select sync_overview() o`)).ok, true);
});

test('joueur connecté : ne voit que ses données privées et ne peut pas s\'élever', async () => {
  const { db, alice, bob } = await setup();
  assert.deepEqual((await as(db, U1, `select email from player_private`)).rows.map(r => r.email), ['alice@x.test']);
  assert.equal((await as(db, U1, `select count(*)::int n from my_accounts()`)).rows[0].n, 1);
  // modification de son propre profil : OK ; statut / catégorie : refusé ; profil d'un autre : sans effet
  await as(db, U1, `update players set bio='Bonjour' where id=$1`, [alice]);
  assert.equal((await db.query(`select bio from players where id=$1`, [alice])).rows[0].bio, 'Bonjour');
  const esc = await asSafe(db, U1, `update players set category='Expert' where id=$1`, [alice]);
  assert.equal(esc.ok, false);
  const susp = await asSafe(db, U1, `update players set status='active', user_id=$2 where id=$1`, [alice, U2]);
  assert.equal(susp.ok, false);
  const other = await as(db, U1, `update players set bio='piraté' where id=$1 returning id`, [bob]);
  assert.equal(other.rows.length, 0);
  // pas de promotion admin
  assert.equal((await asSafe(db, U1, `insert into admins (user_id) values ($1)`, [U1])).ok, false);
  assert.equal((await as(db, U1, `select is_admin() a`)).rows[0].a, false);
  assert.equal((await as(db, ADMIN, `select is_admin() a`)).rows[0].a, true);
  // pas d'écriture sur news, ni lecture des journaux
  assert.equal((await asSafe(db, U1, `insert into news (title,content) values ('x','y')`)).ok, false);
  assert.equal((await as(db, U1, `select count(*)::int n from audit_logs`)).rows[0].n, 0);
  // notifications : les siennes uniquement
  const n = await as(db, U1, `select distinct player_id from notifications where player_id is not null`);
  assert.ok(n.rows.every(r => r.player_id === alice));
});

test('profil : rattachement par e-mail confirmé, sinon création ; doublons de nom évités', async () => {
  const db = await newDb();
  const U3 = '00000000-0000-0000-0000-000000000003', U4 = '00000000-0000-0000-0000-000000000004', U5 = '00000000-0000-0000-0000-000000000005';
  await db.query(`insert into players (first_name,last_name,display_name) values ('Jean','K','Jean K')`);
  const { rows: [{ id }] } = await db.query(`select id from players limit 1`);
  await db.query(`insert into player_private (player_id,email) values ($1,'jean@x.test')`, [id]);
  await db.query(`insert into auth.users (id,email,email_confirmed_at) values ($1,'jean@x.test',null),($2,'autre@x.test',now())`, [U3, U5]);
  // e-mail non confirmé : jamais de rattachement (preuve de possession absente)
  const r3 = await as(db, U3, `select claim_profile('Jean K') p`);
  assert.notEqual(r3.rows[0].p, id);
  assert.equal((await db.query(`select display_name from players where id=$1`, [r3.rows[0].p])).rows[0].display_name, 'Jean K 2');
  await db.query(`delete from auth.users where id=$1`, [U3]);
  await db.query(`insert into auth.users (id,email,email_confirmed_at) values ($1,'jean@x.test',now())`, [U4]);
  // e-mail confirmé : rattachement
  assert.equal((await as(db, U4, `select claim_profile() p`)).rows[0].p, id);
  assert.equal((await as(db, U4, `select claim_profile() p`)).rows[0].p, id);   // idempotent
  assert.ok((await as(db, U5, `select claim_profile('Nouveau') p`)).rows[0].p);
  assert.equal((await asSafe(db, 'anon', `select claim_profile()`)).ok, false);
});

test('journal d\'audit automatique des modifications faites par un admin ; slugs ; storage', async () => {
  const { db } = await setup();
  await as(db, ADMIN, `insert into news (title,content,is_published,published_at) values ('Grand Tournoi d''Été','Texte',true,now())`);
  await as(db, ADMIN, `insert into news (title,content,is_published,published_at) values ('Grand Tournoi d''Été','Texte 2',true,now())`);
  assert.deepEqual((await db.query(`select slug from news order by id`)).rows.map(r => r.slug), ['grand-tournoi-d-ete', 'grand-tournoi-d-ete-2']);
  assert.ok((await db.query(`select 1 from audit_logs where entity='news'`)).rows.length >= 2);
  assert.equal((await as(db, 'anon', `select count(*)::int n from news`)).rows[0].n, 2);
  await as(db, ADMIN, `update news set is_published=false where id=1`);
  assert.equal((await as(db, 'anon', `select count(*)::int n from news`)).rows[0].n, 1);
  assert.equal((await db.query(`select id, public from storage.buckets`)).rows[0].id, 'media');
  await as(db, 'anon', `select increment_news_views(2)`);
  assert.equal((await db.query(`select views from news where id=2`)).rows[0].views, 1);
});
