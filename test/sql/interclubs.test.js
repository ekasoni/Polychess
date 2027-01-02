import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newDb, as, asSafe } from './harness.js';
import { addPlayer } from './helpers.js';

const ADMIN = '00000000-0000-0000-0000-0000000000a1';
const MANAGER = '00000000-0000-0000-0000-0000000000b1';
const OUTSIDER = '00000000-0000-0000-0000-0000000000c1';

async function setup() {
  const db = await newDb();
  await db.query("insert into auth.users (id,email) values ($1,'admin@inter.test'),($2,'mgr@inter.test'),($3,'out@inter.test')",
    [ADMIN, MANAGER, OUTSIDER]);
  await db.query('insert into admins (user_id) values ($1)', [ADMIN]);
  const mgrPlayer = await addPlayer(db, 'Manager');
  await db.query('update players set user_id=$1 where id=$2', [MANAGER, mgrPlayer]);
  const adminPlayer = await addPlayer(db, 'AdminJoueur');
  await db.query('update players set user_id=$1 where id=$2', [ADMIN, adminPlayer]);
  return { db, mgrPlayer };
}

async function twoClubs(db, mgrPlayer) {
  const { rows: [a] } = await db.query("select club_create('Club Alpha') id", []);
  // club_create runs as postgres here (no auth) would fail; use manager context instead.
  return a;
}

test('création de club, membre manager automatique et rôles', async () => {
  const { db, mgrPlayer } = await setup();
  const { rows: [r] } = await as(db, MANAGER, "select club_create('Club Alpha','Kinshasa') as id");
  const clubId = r.id;
  const { rows: members } = await db.query('select role,player_id from club_members where club_id=$1', [clubId]);
  assert.equal(members.length, 1);
  assert.equal(members[0].role, 'manager');
  assert.equal(members[0].player_id, mgrPlayer);
  // un non-membre ne peut pas ajouter de membre
  const other = await addPlayer(db, 'Autre');
  const denied = await asSafe(db, OUTSIDER, 'select club_add_member($1,$2,$3)', [clubId, other, 'member']);
  assert.equal(denied.ok, false);
  // le manager peut ajouter et changer un rôle
  await as(db, MANAGER, 'select club_add_member($1,$2,$3)', [clubId, other, 'captain']);
  await as(db, MANAGER, 'select club_set_member_role($1,$2,$3)', [clubId, other, 'member']);
  const { rows: [m2] } = await db.query('select role from club_members where club_id=$1 and player_id=$2', [clubId, other]);
  assert.equal(m2.role, 'member');
  // un visiteur ne peut pas créer de club sans profil joueur
  const denied2 = await asSafe(db, OUTSIDER, "select club_create('Club X')");
  assert.equal(denied2.ok, false);
});

test('rencontre complète : invitations, compositions, appariements, couleurs, résultats, scores, validation, audit', async () => {
  const { db, mgrPlayer } = await setup();
  const { rows: [ca] } = await as(db, MANAGER, "select club_create('Club Alpha') id");
  const { rows: [cb] } = await as(db, ADMIN, "select club_create('Club Beta') id");
  const clubA = ca.id; const clubB = cb.id;

  // effectifs : 4 titulaires + 1 remplaçant par club (joueurs PolyChess réels)
  const aPlayers = []; const bPlayers = [];
  for (let i = 0; i < 5; i += 1) aPlayers.push(await addPlayer(db, `A${i}`));
  for (let i = 0; i < 5; i += 1) bPlayers.push(await addPlayer(db, `B${i}`));
  for (const p of aPlayers) await as(db, MANAGER, 'select club_add_member($1,$2,$3)', [clubA, p, 'member']);
  for (const p of bPlayers) await as(db, ADMIN, 'select club_add_member($1,$2,$3)', [clubB, p, 'member']);

  const { rows: [mr] } = await as(db, MANAGER,
    'select club_match_create($1,$2,null,$3,4,4,1,1,$4,null,null,$5) id',
    [clubA, clubB, 'UNIKIN Salle M', 'Rapide 15+10', 'Championnat Interclubs']);
  const matchId = mr.id;

  // confirmation des deux clubs
  await as(db, MANAGER, 'select club_match_confirm($1)', [matchId]);
  await as(db, ADMIN, 'select club_match_confirm($1)', [matchId]);
  let { rows: [mrow] } = await db.query('select status from club_matches where id=$1', [matchId]);
  assert.equal(mrow.status, 'confirmed');
  // double confirmation interdite
  const dbl = await asSafe(db, MANAGER, 'select club_match_confirm($1)', [matchId]);
  assert.equal(dbl.ok, false);

  // compositions : titulaires ordonnés, un remplaçant, capitaine côté A
  const entriesA = aPlayers.slice(0, 4).map((p, i) => ({ player_id: p, board_order: i + 1, is_captain: i === 0, is_reserve: false }));
  entriesA.push({ player_id: aPlayers[4], board_order: 0, is_reserve: true, reserve_index: 1 });
  const entriesB = bPlayers.slice(0, 4).map((p, i) => ({ player_id: p, board_order: i + 1, is_captain: false, is_reserve: false }));
  await as(db, MANAGER, 'select club_lineup_set($1,$2,$3::jsonb)', [matchId, clubA, JSON.stringify(entriesA)]);
  await as(db, ADMIN, 'select club_lineup_set($1,$2,$3::jsonb)', [matchId, clubB, JSON.stringify(entriesB)]);

  // un joueur non membre est refusé dans une composition
  const stranger = await addPlayer(db, 'Etranger');
  const badLineup = await asSafe(db, MANAGER, 'select club_lineup_set($1,$2,$3::jsonb)',
    [matchId, clubA, JSON.stringify([{ player_id: stranger, board_order: 1 }])]);
  assert.equal(badLineup.ok, false);
  // restaurer la bonne composition A
  await as(db, MANAGER, 'select club_lineup_set($1,$2,$3::jsonb)', [matchId, clubA, JSON.stringify(entriesA)]);

  // appariements manche 1 : recevant Blancs aux échiquiers 1..4
  const { rows: [gen] } = await as(db, ADMIN, 'select club_generate_pairings($1,1) n', [matchId]);
  assert.equal(gen.n, 4);
  let { rows: boards } = await db.query('select * from club_boards where match_id=$1 order by board_number', [matchId]);
  assert.equal(boards.length, 4);
  assert.equal(boards[0].home_color, 'white');
  assert.equal(boards[0].home_player_id, aPlayers[0]);
  assert.equal(boards[0].away_player_id, bPlayers[0]);

  // saisie des résultats par un tiers non autorisé : refus
  const { rows: [b0] } = await db.query('select id from club_boards where match_id=$1 order by board_number limit 1', [matchId]);
  const denied = await asSafe(db, OUTSIDER, 'select club_record_result($1,$2)', [b0.id, '1-0']);
  assert.equal(denied.ok, false);

  // résultats : A gagne 2,5 à 1,5 (1-0, nulle, 0-1, 1-0)
  const results = ['1-0', '1/2-1/2', '0-1', '1-0'];
  for (let i = 0; i < 4; i += 1) {
    await as(db, ADMIN, 'select club_record_result($1,$2,$3)', [boards[i].id, results[i], 'Feuille signée']);
  }
  ({ rows: boards } = await db.query('select home_points,away_points from club_boards where match_id=$1 order by board_number', [matchId]));
  assert.equal(Number(boards.reduce((s, b) => s + Number(b.home_points), 0)), 2.5);
  assert.equal(Number(boards.reduce((s, b) => s + Number(b.away_points), 0)), 1.5);

  // correction administrative tracée dans l'audit (avant validation)
  await as(db, ADMIN, 'select club_record_result($1,$2,$3)', [boards.length ? (await db.query('select id from club_boards where match_id=$1 order by board_number limit 1', [matchId])).rows[0].id : 0, '1-0', 'Correction arbitre']);
  const { rows: audit1 } = await db.query("select count(*)::int n from club_audit_logs where match_id=$1 and action='result.record'", [matchId]);
  assert.ok(audit1[0].n >= 5);
  const { rows: audit2 } = await db.query("select count(*)::int n from audit_logs where action='club_board.result'");
  assert.ok(audit2[0].n >= 5);

  // validation de la manche puis clôture : vainqueur et points de match
  const { rows: [rnd] } = await db.query('select id from club_match_rounds where match_id=$1 and round_number=1', [matchId]);
  await as(db, ADMIN, 'select club_validate_round($1)', [rnd.id]);
  // après validation, plus de modification
  const locked = await asSafe(db, ADMIN, 'select club_record_result($1,$2)', [b0.id, '0-1']);
  assert.equal(locked.ok, false);
  const { rows: [fin] } = await as(db, ADMIN, 'select club_finalize_match($1) r', [matchId]);
  assert.equal(Number(fin.r.home_score), 2.5);
  assert.equal(fin.r.winner, 'home');
  assert.equal(Number(fin.r.home_points), 2);
  assert.equal(Number(fin.r.away_points), 0);

  // classements : championnat et individuel
  const { rows: standings } = await db.query('select * from club_match_standings order by match_points desc, individual_points desc');
  assert.equal(Number(standings[0].club_id), Number(clubA));
  assert.equal(Number(standings[0].match_points), 2);
  const { rows: pstand } = await db.query('select * from club_player_standings where player_id=$1', [aPlayers[0]]);
  assert.equal(Number(pstand[0].points), 1);
  assert.equal(Number(pstand[0].wins), 1);

  // historique : la rencontre validée reste consultable avec ses échiquiers
  const { rows: [ov] } = await db.query('select status,home_score,away_score,played_boards from club_match_overview where id=$1', [matchId]);
  assert.equal(ov.status, 'validated');
  assert.equal(Number(ov.home_score), 2.5);
  assert.equal(Number(ov.played_boards), 4);
});

test('forfaits générés automatiquement quand un titulaire manque', async () => {
  const { db } = await setup();
  const { rows: [ca] } = await as(db, ADMIN, "select club_create('Club Alpha') id");
  const { rows: [cb] } = await as(db, ADMIN, "select club_create('Club Beta') id");
  const a1 = await addPlayer(db, 'SoloA');
  const b1 = await addPlayer(db, 'SoloB');
  await as(db, ADMIN, 'select club_add_member($1,$2,$3)', [ca.id, a1, 'member']);
  await as(db, ADMIN, 'select club_add_member($1,$2,$3)', [cb.id, b1, 'member']);
  const { rows: [mr] } = await as(db, ADMIN, 'select club_match_create($1,$2,null,null,2,2,0,1) id', [ca.id, cb.id]);
  await as(db, ADMIN, 'select club_lineup_set($1,$2,$3::jsonb)', [mr.id, ca.id, JSON.stringify([{ player_id: a1, board_order: 1 }])]);
  await as(db, ADMIN, 'select club_lineup_set($1,$2,$3::jsonb)', [mr.id, cb.id, JSON.stringify([{ player_id: b1, board_order: 1 }])]);
  await as(db, ADMIN, 'select club_generate_pairings($1,1)', [mr.id]);
  const { rows: boards } = await db.query('select board_number,result,home_points,away_points from club_boards where match_id=$1 order by board_number', [mr.id]);
  assert.equal(boards[0].result, null);
  assert.equal(boards[1].result, 'non_jouee');
  assert.equal(Number(boards[1].home_points), 0);
});
