import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newDb, as } from './harness.js';
import { addPlayer } from './helpers.js';

test('archives mensuelles : rangs issus des snapshots datés, sans report d’une cote ultérieure', async () => {
  const db = await newDb();
  const first = await addPlayer(db, 'Archive Alpha');
  const leader = await addPlayer(db, 'Archive Zulu');
  const late = await addPlayer(db, 'Archive Later');

  await db.query(`
    insert into rating_snapshots (player_id,category,ref_rating,source,provisional,chesscom_rating,lichess_rating,total_games,captured_at)
    values
      ($1,'blitz',1800,'both',false,1750,1850,120,'2000-01-12T12:00:00Z'),
      ($2,'blitz',1950,'both',false,1900,2000,240,'2000-01-28T12:00:00Z'),
      ($3,'blitz',2200,'both',false,2150,2250,300,'2000-02-02T12:00:00Z')
  `, [first, leader, late]);

  const { rows: [{ captured }] } = await db.query(`select capture_monthly_ranking_snapshots('2000-01-01') as captured`);
  assert.ok(Number(captured) > 0);
  const archive = await as(db, 'anon', `select player_id,player_name,rank_position,rating,chesscom_rating,lichess_rating
    from monthly_ranking_archive('reference','blitz','2000-01-01') order by rank_position`);
  assert.deepEqual(archive.rows.map((r) => [r.player_id, r.rank_position, Number(r.rating)]), [
    [leader, 1, 1950],
    [first, 2, 1800],
  ]);
  assert.deepEqual(archive.rows.map((r) => [r.chesscom_rating, r.lichess_rating]), [[1900, 2000], [1750, 1850]]);
  assert.equal(archive.rows.some((r) => r.player_id === late), false);

  const { rows: [{ captured: second }] } = await db.query(`select capture_monthly_ranking_snapshots('2000-01-01') as captured`);
  assert.equal(Number(second), 0);
  const months = await as(db, 'anon', `select period_month from monthly_ranking_months('reference','blitz')`);
  assert.deepEqual(months.rows.map((r) => new Date(r.period_month).toISOString().slice(0, 10)), ['2000-01-01']);
});

test('archives mensuelles : refuse la capture d’une période courante ou future', async () => {
  const db = await newDb();
  await assert.rejects(db.query(`select capture_monthly_ranking_snapshots(date_trunc('month',now())::date)`), /qu’après la fin du mois/i);
});

test('archives mensuelles : scopes Chess.com, Lichess, compétitif, progression, PolyFun et MVP', async () => {
  const db = await newDb();
  const alphaAccounts = {
    chesscom: { name: 'archive-alpha-cc', ratings: {} },
    lichess: { name: 'archive-alpha-li', ratings: {} },
  };
  const betaAccounts = {
    chesscom: { name: 'archive-beta-cc', ratings: {} },
    lichess: { name: 'archive-beta-li', ratings: {} },
  };
  const alpha = await addPlayer(db, 'Scope Alpha', alphaAccounts);
  const beta = await addPlayer(db, 'Scope Beta', betaAccounts);

  await db.query(`
    insert into rating_snapshots (player_id,category,ref_rating,source,provisional,chesscom_rating,lichess_rating,total_games,captured_at)
    values
      ($1,'blitz',1500,'both',false,1450,1550,10,'1999-12-30T12:00:00Z'),
      ($1,'blitz',1650,'both',false,1600,1700,40,'2000-01-10T12:00:00Z'),
      ($1,'blitz',1800,'both',false,1750,1850,70,'2000-01-29T12:00:00Z'),
      ($2,'blitz',1550,'both',false,1500,1600,20,'1999-12-30T12:00:00Z'),
      ($2,'blitz',1600,'both',false,1550,1650,30,'2000-01-20T12:00:00Z'),
      ($2,'blitz',1650,'both',false,1600,1700,40,'2000-01-30T12:00:00Z')
  `, [alpha, beta]);

  await db.query(`
    insert into external_ratings (account_id,player_id,platform,category,rating,games,collected_at)
    values
      ($1,$2,'chesscom','blitz',1720,70,'2000-01-25T12:00:00Z'),
      ($3,$2,'lichess','blitz',1920,70,'2000-01-25T12:00:00Z'),
      ($4,$5,'chesscom','blitz',1690,40,'2000-01-25T12:00:00Z'),
      ($6,$5,'lichess','blitz',1890,40,'2000-01-25T12:00:00Z')
  `, [alphaAccounts.chesscom.accountId, alpha, alphaAccounts.lichess.accountId,
    betaAccounts.chesscom.accountId, beta, betaAccounts.lichess.accountId]);

  await db.query(`
    insert into internal_rating_events (player_id,category,game_id,opponent_id,before_rating,after_rating,opponent_before,k,expected,score,played_at)
    values
      ($1,'blitz',9101,$2,1700,1775,1650,20,0.57,1,'2000-01-28T12:00:00Z'),
      ($2,'blitz',9102,$1,1650,1800,1700,20,0.43,0,'2000-01-29T12:00:00Z')
  `, [alpha, beta]);

  const { rows: [tournament] } = await db.query(`
    insert into tournaments (name,platform,category,starts_at,duration_minutes,external_url,status,rated_internally)
    values ('Archive PolyFun','lichess','blitz','2000-01-15T12:00:00Z',60,'https://example.invalid/archive','completed',false)
    returning id
  `);
  const { rows: [participant] } = await db.query(`
    insert into polyfun_tournament_participants (tournament_id,player_id,played_games,final_rank)
    values ($1,$2,12,1) returning id
  `, [tournament.id, alpha]);
  const { rows: [result] } = await db.query(`
    insert into polyfun_results (tournament_id,player_id,participant_id,final_rank,base_points,multiplier,points,validation_status,source_url,awarded_at)
    values ($1,$2,$3,1,100,1,100,'validated','https://example.invalid/archive','2000-01-15T13:00:00Z') returning id
  `, [tournament.id, alpha, participant.id]);
  await db.query(`
    insert into polyfun_transactions (player_id,tournament_id,result_id,transaction_type,points,reason,source_url,created_at)
    values ($1,$2,$3,'credit',100,'Test archive','https://example.invalid/archive','2000-01-15T13:01:00Z')
  `, [alpha, tournament.id, result.id]);
  await db.query(`
    insert into monthly_awards (month,award,category,player_id,value,details,computed_at)
    values ('2000-01','mvp','blitz',$1,28,'{"D":1500,"P":1800,"F":1800,"games":60}'::jsonb,'2000-02-01T02:00:00Z')
  `, [alpha]);

  const { rows: [{ captured }] } = await as(db, 'service', `select capture_monthly_ranking_snapshots('2000-01-01') as captured`);
  assert.ok(Number(captured) > 0);
  const read = async (scope, category = 'blitz') => as(db, 'anon',
    `select player_id,rank_position,rating,points,gain,award,award_value,award_details
       from monthly_ranking_archive($1,$2,'2000-01-01'::date) order by rank_position`, [scope, category]);

  assert.equal(Number((await read('chesscom')).rows[0].rating), 1720);
  assert.equal(Number((await read('lichess')).rows[0].rating), 1920);
  const competitive = (await read('competitif')).rows;
  assert.equal(Number(competitive.find((row) => row.player_id === alpha).rating), 1775);
  const progression = (await read('progression')).rows;
  assert.equal(progression.find((row) => row.player_id === alpha).gain, 300);
  assert.equal(Number((await read('polyfun', 'general')).rows[0].points), 100);
  const mvp = (await read('mvp')).rows;
  assert.equal(mvp[0].player_id, alpha);
  assert.equal(Number(mvp[0].award_value), 28);
  assert.equal(mvp[0].award_details.games, 60);
  const months = await as(db, 'anon', `select period_month from monthly_ranking_months('mvp','blitz')`);
  assert.deepEqual(months.rows.map((row) => new Date(row.period_month).toISOString().slice(0, 10)), ['2000-01-01']);
  await assert.rejects(as(db, 'anon', `select count(*) from monthly_ranking_snapshots`), /permission denied/i);
});
