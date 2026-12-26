import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newDb, as } from './harness.js';
import { addPlayer } from './helpers.js';

const ADMIN = '00000000-0000-0000-0000-0000000000a1';

async function setup() {
  const db = await newDb();
  await db.query(`insert into auth.users (id,email) values ($1,'admin@polyfun.test')`, [ADMIN]);
  await db.query(`insert into admins (user_id) values ($1)`, [ADMIN]);
  return db;
}

async function tournament(db) {
  const { rows: [t] } = await db.query(`
    insert into tournaments (name,venue,platform,category,format,starts_at,duration_minutes,external_url)
    values ('PolyFun officiel', 'online', 'lichess', 'blitz', 'arena', now() - interval '2 hours', 60,
            'https://lichess.org/tournament/AbCd1234') returning id`);
  await as(db, ADMIN, `select tournament_transition($1,'published')`, [t.id]);
  await as(db, ADMIN, `select tournament_transition($1,'registration_open')`, [t.id]);
  await as(db, ADMIN, `select tournament_transition($1,'registration_closed')`, [t.id]);
  await as(db, ADMIN, `select tournament_transition($1,'in_progress')`, [t.id]);
  await as(db, ADMIN, `select tournament_transition($1,'awaiting_results')`, [t.id]);
  return t.id;
}

test('PolyFun : crédit officiel idempotent et participation minimale', async () => {
  const db = await setup();
  const winner = await addPlayer(db, 'Gagnant');
  const loser = await addPlayer(db, 'Perdant');
  const absent = await addPlayer(db, 'Absent');
  const tid = await tournament(db);

  await db.query(`insert into tournament_games
    (tournament_id,platform,external_game_id,white_username,black_username,white_player_id,black_player_id,result,status,source,played_at)
    values ($1,'lichess','game-1','winner','loser',$2,$3,'1-0','confirmed','lichess',now())`, [tid, winner, loser]);
  await db.query(`insert into tournament_standings (tournament_id,username,player_id,rank,score,source)
    values ($1,'winner',$2,1,1,'lichess'),($1,'loser',$3,2,0,'lichess'),($1,'absent',$4,3,0,'lichess')`, [tid, winner, loser, absent]);

  await as(db, ADMIN, `select finalize_tournament($1,'Résultats Lichess vérifiés')`, [tid]);
  const first = (await db.query(`select player_id, points from polyfun_results where tournament_id=$1 order by final_rank`, [tid])).rows;
  assert.deepEqual(first.map((r) => [r.player_id, Number(r.points)]), [[winner, 100], [loser, 10]]);
  assert.equal((await db.query(`select count(*)::int n from polyfun_results where tournament_id=$1`, [tid])).rows[0].n, 2);
  assert.equal((await db.query(`select count(*)::int n from polyfun_transactions where tournament_id=$1`, [tid])).rows[0].n, 2);

  const second = await as(db, ADMIN, `select polyfun_credit_tournament($1) result`, [tid]);
  assert.equal(second.rows[0].result.skipped, true);
  assert.equal((await db.query(`select count(*)::int n from polyfun_transactions where tournament_id=$1`, [tid])).rows[0].n, 2);
});


test('PolyFun : un tournoi local crédite tous les joueurs ayant disputé une partie', async () => {
  const db = await setup();
  const winner = await addPlayer(db, 'Vainqueur local');
  const loser = await addPlayer(db, 'Finaliste local');
  const absent = await addPlayer(db, 'Absent local');
  const { rows: [t] } = await db.query(`
    insert into tournaments (name,venue,format,starts_at,duration_minutes,rated_internally,rounds)
    values ('Championnat du club', 'in_person', 'swiss', now() - interval '2 hours', 120, false, 4)
    returning id
  `);
  await as(db, ADMIN, `select tournament_transition($1,'published')`, [t.id]);
  await as(db, ADMIN, `select tournament_transition($1,'registration_open')`, [t.id]);
  await as(db, ADMIN, `select tournament_transition($1,'registration_closed')`, [t.id]);
  await as(db, ADMIN, `select tournament_transition($1,'in_progress')`, [t.id]);
  await db.query(`insert into tournament_pairings
    (tournament_id,round,board,white_player_id,black_player_id,white_name,black_name,result,status)
    values ($1,1,1,$2,$3,'Vainqueur local','Finaliste local','1-0','confirmed')`, [t.id, winner, loser]);
  await db.query(`insert into tournament_standings
    (tournament_id,username,player_id,rank,score,wins,draws,losses,source,played_games)
    values ($1,'Vainqueur local',$2,1,1,1,0,0,'calculé',1),
           ($1,'Finaliste local',$3,2,0,0,0,1,'calculé',1),
           ($1,'Absent local',$4,3,0,0,0,0,'calculé',0)`, [t.id, winner, loser, absent]);
  await as(db, ADMIN, `select tournament_transition($1,'awaiting_results')`, [t.id]);
  await as(db, ADMIN, `select finalize_tournament($1,'Résultats du championnat vérifiés')`, [t.id]);
  const rows = (await db.query(`select player_id,points,source_url from polyfun_results where tournament_id=$1 order by final_rank`, [t.id])).rows;
  assert.deepEqual(rows.map((r) => [r.player_id, Number(r.points)]), [[winner, 100], [loser, 10]]);
  assert.ok(rows.every((r) => r.source_url.includes('/#/tournois/')));
  assert.equal((await db.query(`select polyfun_locked_at is not null locked from tournaments where id=$1`, [t.id])).rows[0].locked, true);
});
