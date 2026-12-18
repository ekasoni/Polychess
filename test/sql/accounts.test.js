import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newDb, as, asSafe } from './harness.js';

import { addPlayer, rt } from './helpers.js';

test('association : preuve obligatoire, compte vérifié unique, doublons', async () => {
  const db = await newDb();
  const { rows: [a] } = await db.query(`insert into players (first_name,last_name,display_name) values ('Alice','A','Alice') returning id`);
  await assert.rejects(db.query(`insert into players (first_name,last_name,display_name) values ('x','y','alice')`), /duplicate|unique/i);
  const { rows: [{ r: link }] } = await db.query(`select account_link($1,'lichess','Alice_li','uid1','Alice_li') r`, [a.id]);
  assert.match(link.verification_code, /^POLYCHESS-[0-9A-F]{8}$/);
  const bad = await asSafe(db, 'postgres', `select account_verify_apply($1,$2,$3::jsonb)`, [a.id, link.accountId, JSON.stringify({ uid: 'uid1', status: 'active', proofText: 'rien' })]);
  assert.equal(bad.ok, false); assert.match(bad.err.message, /n'a pas été trouvé/);
  assert.equal(bad.err.hint, 'preuve_absente');
  const e0 = await db.query(`select eligible from player_eligibility where player_id=$1`, [a.id]);
  assert.ok(e0.rows.length === 0 || e0.rows[0].eligible === false);
  await db.query(`select account_verify_apply($1,$2,$3::jsonb)`, [a.id, link.accountId, JSON.stringify({ uid: 'uid1', status: 'active', proofText: 'ma bio ' + link.verification_code.toLowerCase() })]);
  const { rows: [b] } = await db.query(`insert into players (first_name,last_name,display_name) values ('Bob','B','Bob') returning id`);
  const dup = await asSafe(db, 'postgres', `select account_link($1,'lichess','alice_li','uid1','alice_li')`, [b.id]);
  assert.match(dup.err.message, /déjà vérifié/);
  const second = await asSafe(db, 'postgres', `select account_link($1,'lichess','autre','u2','autre')`, [a.id]);
  assert.match(second.err.message, /déjà associé/);
  const bad2 = await asSafe(db, 'postgres', `select account_link($1,'lichess','a','u2','a')`, [b.id]);
  assert.match(bad2.err.message, /invalide/);
});

test('revendication non vérifiée annulée quand le vrai propriétaire vérifie ; anomalie signalée', async () => {
  const db = await newDb();
  const { rows: [s] } = await db.query(`insert into players (first_name,last_name,display_name) values ('S','S','Squatteur') returning id`);
  const { rows: [o] } = await db.query(`insert into players (first_name,last_name,display_name) values ('O','O','Proprio') returning id`);
  const { rows: [{ r: l1 }] } = await db.query(`select account_link($1,'chesscom','target','777','target') r`, [s.id]);
  const { rows: [{ r: l2 }] } = await db.query(`select account_link($1,'chesscom','target','777','target') r`, [o.id]);
  assert.equal((await db.query(`select 1 from anomalies where kind='shared_account_claim'`)).rows.length, 1);
  await db.query(`select account_verify_apply($1,$2,$3::jsonb)`, [o.id, l2.accountId, JSON.stringify({ uid: '777', status: 'active', proofText: l2.verification_code })]);
  assert.equal((await db.query(`select status from external_accounts where id=$1`, [l1.accountId])).rows[0].status, 'revoked');
  assert.equal((await db.query(`select 1 from audit_logs where action='account.claim_cancelled'`)).rows.length, 1);
});

test('Elo de référence : moyenne exacte, un seul compte => provisoire, aucun => non classé ; historisation', async () => {
  const db = await newDb();
  const both = await addPlayer(db, 'Deux', { chesscom: { name: 'dc_c', ratings: { blitz: rt(1850), bullet: rt(1700), rapid: rt(1900) } }, lichess: { name: 'dc_l', ratings: { blitz: rt(2050), bullet: rt(1900) } } });
  const onlyC = await addPlayer(db, 'Chess seul', { chesscom: { name: 'cs_c', ratings: { blitz: rt(1500) } } });
  await addPlayer(db, 'Sans compte');
  const ref = async (pid, cat) => (await db.query(`select * from player_reference_ratings where player_id=$1 and category=$2`, [pid, cat])).rows[0];
  assert.equal(Number((await ref(both, 'blitz')).rating), 1950);
  assert.equal((await ref(both, 'blitz')).source, 'both');
  assert.equal(Number((await ref(both, 'bullet')).rating), 1800);
  assert.equal((await ref(both, 'rapid')).provisional, true);
  assert.equal((await ref(both, 'rapid')).source, 'chesscom');
  assert.equal((await ref(onlyC, 'blitz')).provisional, true);
  // nouvelle synchro : une ligne de plus, Elo moyen mis à jour
  const { rows: [{ n: before }] } = await db.query(`select count(*)::int n from external_ratings where player_id=$1`, [both]);
  const { rows: [acc] } = await db.query(`select id from external_accounts where player_id=$1 and platform='lichess'`, [both]);
  await db.query(`select account_save_ratings($1,'uid-dc_l',$2::jsonb)`, [acc.id, JSON.stringify({ blitz: rt(2100) })]);
  const { rows: [{ n: after }] } = await db.query(`select count(*)::int n from external_ratings where player_id=$1`, [both]);
  assert.ok(after > before);
  assert.equal(Number((await ref(both, 'blitz')).rating), 1975);
  const snaps = await db.query(`select ref_rating from rating_snapshots where player_id=$1 and category='blitz' order by id`, [both]);
  assert.deepEqual(snaps.rows.map(r => Number(r.ref_rating)), [1850, 1950, 1975]);
  // notification (variation ≥ 10) + saut suspect
  assert.ok((await db.query(`select 1 from notifications where player_id=$1 and kind='rating_changed'`, [both])).rows.length >= 1);
});

test('saut d\'Elo suspect => anomalie ; identité différente => anomalie + refus', async () => {
  const db = await newDb();
  const p = await addPlayer(db, 'Saut', { lichess: { name: 'saut_l', ratings: { blitz: rt(1500) } } });
  const { rows: [acc] } = await db.query(`select id from external_accounts where player_id=$1`, [p]);
  await db.query(`select account_save_ratings($1,'uid-saut_l',$2::jsonb)`, [acc.id, JSON.stringify({ blitz: rt(2000) })]);
  assert.equal((await db.query(`select 1 from anomalies where kind='rating_jump'`)).rows.length, 1);
  const r = await db.query(`select account_profile_check($1,$2::jsonb) r`, [acc.id, JSON.stringify({ uid: 'AUTRE', status: 'active' })]);
  assert.equal(r.rows[0].r, 'mismatch');
  assert.equal((await db.query(`select 1 from anomalies where kind='identity_mismatch'`)).rows.length, 1);
  assert.equal((await db.query(`select account_profile_check($1,null::jsonb) r`, [acc.id])).rows[0].r, 'not_found');
  assert.equal((await db.query(`select status from external_accounts where id=$1`, [acc.id])).rows[0].status, 'not_found');
  // une synchro réussie ensuite remet le compte en « verified »
  await db.query(`select account_save_ratings($1,'uid-saut_l',$2::jsonb)`, [acc.id, JSON.stringify({ blitz: rt(2000) })]);
  assert.equal((await db.query(`select status from external_accounts where id=$1`, [acc.id])).rows[0].status, 'verified');
});
