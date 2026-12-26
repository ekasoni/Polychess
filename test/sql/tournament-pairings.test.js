import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newDb, as, asSafe } from './harness.js';
import { addPlayer } from './helpers.js';

const ADMIN = '00000000-0000-0000-0000-0000000000a1';

async function setup() {
  const db = await newDb();
  await db.query("insert into auth.users (id,email) values ($1,'admin@pairings.test')", [ADMIN]);
  await db.query('insert into admins (user_id) values ($1)', [ADMIN]);
  return db;
}

test('résultats des rondes : scores, départages et corrections recalculés', async () => {
  const db = await setup();
  const { rows: [tournament] } = await db.query(
    "insert into tournaments (name,venue,platform,category,format,starts_at,duration_minutes,rounds,location) values ('Open PolyChess','in_person',null,'classical','swiss',now()+interval '7 days',180,2,'UNIKIN') returning id");
  const ids = [await addPlayer(db, 'Alpha'), await addPlayer(db, 'Bravo'), await addPlayer(db, 'Charlie')];
  const submitted = ids.map((player_id, index) => ({ player_id, name: 'Nom', rating: 1500 - index * 50 }));
  await as(db, ADMIN, 'select tournament_set_pairing_entries($1,$2::jsonb)', [tournament.id, JSON.stringify(submitted)]);
  const { rows: entries } = await db.query('select id,player_id from tournament_entries where tournament_id=$1 order by seed', [tournament.id]);
  assert.equal(entries.length, 3);
  const pairings = [
    { white_entry_id: entries[0].id, black_entry_id: entries[1].id, is_bye: false },
    { white_entry_id: entries[2].id, black_entry_id: null, is_bye: true },
  ];
  await as(db, ADMIN, 'select tournament_create_pairing_round($1,1,$2::jsonb,false)', [tournament.id, JSON.stringify(pairings)]);
  const { rows: [game] } = await db.query('select id from tournament_pairings where tournament_id=$1 and not is_bye', [tournament.id]);
  await as(db, ADMIN, "select tournament_record_pairing_result($1,'1-0',null,false)", [game.id]);
  let { rows: standings } = await db.query(
    "select player_id,rank,score,wins,buchholz from tournament_standings where tournament_id=$1 and source='appariements'", [tournament.id]);
  assert.equal(Number(standings.find((row) => row.player_id === ids[0]).score), 1);
  assert.equal(standings.find((row) => row.player_id === ids[0]).wins, 1);
  assert.equal(Number(standings.find((row) => row.player_id === ids[2]).score), 1);
  await as(db, ADMIN, "select tournament_record_pairing_result($1,'0-1','Feuille vérifiée',false)", [game.id]);
  ({ rows: standings } = await db.query(
    "select player_id,rank,score,wins,buchholz from tournament_standings where tournament_id=$1 and source='appariements'", [tournament.id]));
  assert.equal(Number(standings.find((row) => row.player_id === ids[0]).score), 0);
  assert.equal(Number(standings.find((row) => row.player_id === ids[1]).score), 1);
  const outsider = '00000000-0000-0000-0000-0000000000b1';
  await db.query("insert into auth.users (id,email) values ($1,'other@pairings.test')", [outsider]);
  const denied = await asSafe(db, outsider,
    'select tournament_record_pairing_result($1,$2,$3,false)', [game.id, '1-0', 'Tentative non autorisée']);
  assert.equal(denied.ok, false);
});
