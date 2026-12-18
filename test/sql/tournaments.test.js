import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newDb, as, asSafe } from './harness.js';
import { addPlayer, rt } from './helpers.js';
import { replayGames } from './ref/elo-ref.js';

const ADMIN = '00000000-0000-0000-0000-0000000000a1';
const USER = (n) => `00000000-0000-0000-0000-00000000000${n}`;

async function setup() {
  const db = await newDb();
  await db.query(`insert into auth.users (id,email) values ($1,'admin@club.test')`, [ADMIN]);
  await db.query(`insert into admins (user_id) values ($1)`, [ADMIN]);
  return db;
}
async function mkTournament(db, over = {}) {
  const o = { name: 'PolyFun Blitz #1', venue: 'online', platform: 'lichess', category: 'blitz', format: 'arena', days: 3, min: 1000, max: 2600, cap: null, ...over };
  const { rows: [t] } = await db.query(
    `insert into tournaments (name,venue,platform,category,format,starts_at,duration_minutes,min_rating,max_rating,max_participants,rounds,location)
     values ($1,$2,$3,$4,$5, now() + make_interval(days => $6), 60, $7,$8,$9,$10,$11) returning *`,
    [o.name, o.venue, o.platform, o.category, o.format, o.days, o.min, o.max, o.cap, o.rounds ?? null, o.location ?? null]);
  return t;
}
const tr = (db, id, to, reason = null, who = ADMIN) => as(db, who, `select (tournament_transition($1,$2,$3)).status s`, [id, to, reason]);
async function playerWithUser(db, name, n, rating, platform = 'lichess') {
  await db.query(`insert into auth.users (id,email) values ($1,$2)`, [USER(n), `${name}@x.test`]);
  const pid = await addPlayer(db, name, { [platform]: { name: name.toLowerCase(), ratings: { blitz: rt(rating) } } });
  await db.query(`update players set user_id=$1 where id=$2`, [USER(n), pid]);
  return pid;
}

test('cycle de vie : seul un admin pilote, transitions contrôlées, statut non modifiable directement', async () => {
  const db = await setup();
  const t = await mkTournament(db);
  assert.equal(t.status, 'draft');
  await db.query(`insert into auth.users (id,email) values ($1,'u1@x.test')`, [USER(1)]);
  const nonAdmin = await asSafe(db, USER(1), `select tournament_transition($1,'published')`, [t.id]);
  assert.equal(nonAdmin.ok, false);
  assert.equal((await tr(db, t.id, 'published')).rows[0].s, 'published');
  const skip = await asSafe(db, ADMIN, `select tournament_transition($1,'in_progress')`, [t.id]);
  assert.match(skip.err.message, /Transition impossible/);
  // l'admin (rôle authenticated) ne peut pas contourner le cycle par un UPDATE direct
  const direct = await asSafe(db, ADMIN, `update tournaments set status='completed' where id=$1`, [t.id]);
  assert.match(direct.err.message, /cycle de vie/);
  // une insertion par un admin repart en brouillon
  const ins = await as(db, ADMIN, `insert into tournaments (name,venue,platform,category,format,starts_at,duration_minutes,status) values ('Test direct','online','lichess','blitz','arena', now()+interval '2 day', 60, 'completed') returning status`);
  assert.equal(ins.rows[0].status, 'draft');
  // Chess.com : impossible d'ouvrir sans association
  const c = await mkTournament(db, { name: 'Chess.com cup', platform: 'chesscom' });
  await tr(db, c.id, 'published');
  const noAssoc = await asSafe(db, ADMIN, `select tournament_transition($1,'registration_open')`, [c.id]);
  assert.match(noAssoc.err.message, /Associez d'abord/);
  const assoc = await as(db, ADMIN, `select (tournament_associate_external($1,'https://www.chess.com/tournament/live/polyfun-blitz-1')).external_id e`, [c.id]);
  assert.equal(assoc.rows[0].e, 'polyfun-blitz-1');
  assert.equal((await tr(db, c.id, 'registration_open')).rows[0].s, 'registration_open');
  // annulation : motif obligatoire
  const noReason = await asSafe(db, ADMIN, `select tournament_transition($1,'cancelled')`, [c.id]);
  assert.match(noReason.err.message, /motif/);
  assert.equal((await tr(db, c.id, 'cancelled', 'Panne')).rows[0].s, 'cancelled');
  // audit append-only
  assert.ok((await db.query(`select 1 from audit_logs where action='tournament.transition'`)).rows.length >= 3);
  await assert.rejects(db.query(`update audit_logs set action='x'`), /ajout seul/i);
  await assert.rejects(db.query(`delete from audit_logs`), /ajout seul/i);
});

test('inscriptions : Elo min/max, compte vérifié, obsolescence, liste d\'attente et promotion', async () => {
  const db = await setup();
  const t = await mkTournament(db, { cap: 2, min: 1200, max: 2000 });
  const p1 = await playerWithUser(db, 'Alice', 1, 1500);
  const p2 = await playerWithUser(db, 'Bob', 2, 1600);
  const p3 = await playerWithUser(db, 'Carl', 3, 1700);
  const low = await playerWithUser(db, 'Bas', 4, 1000);
  const high = await playerWithUser(db, 'Haut', 5, 2300);
  await db.query(`insert into auth.users (id,email) values ($1,'nocompte@x.test')`, [USER(6)]);
  const { rows: [p6] } = await db.query(`insert into players (first_name,last_name,display_name,user_id) values ('N','C','Nocompte',$1) returning id`, [USER(6)]);
  const reg = (u) => asSafe(db, USER(u), `select register_tournament($1) r`, [t.id]);
  assert.match((await reg(1)).err.message, /introuvable/);  // brouillon : invisible
  await tr(db, t.id, 'published');
  assert.match((await reg(1)).err.message, /ne sont pas ouvertes/);
  await tr(db, t.id, 'registration_open');
  assert.equal((await reg(1)).res.rows[0].r.polyfun_status, 'registered');
  assert.match((await reg(1)).err.message, /déjà inscrit/);
  assert.match((await reg(4)).err.message, /minimum requis 1200/);
  assert.match((await reg(5)).err.message, /maximum autorisé 2000/);
  assert.match((await reg(6)).err.message, /Associez et vérifiez/);
  assert.equal((await reg(2)).res.rows[0].r.polyfun_status, 'registered');
  assert.equal((await reg(3)).res.rows[0].r.polyfun_status, 'waitlist');
  // retrait d'un inscrit => promotion de la liste d'attente
  await as(db, USER(1), `select withdraw_tournament($1)`, [t.id]);
  const st = await db.query(`select polyfun_status s from registrations where tournament_id=$1 and player_id=$2`, [t.id, p3]);
  assert.equal(st.rows[0].s, 'registered');
  assert.ok((await db.query(`select 1 from notifications where player_id=$1 and title like 'Place confirmée%'`, [p3])).rows.length === 1);
  // Elo obsolète (> 48 h)
  await db.query(`update external_ratings set collected_at = now() - interval '3 days' where player_id=$1`, [p1]);
  assert.match((await reg(1)).err.message, /n'a pas pu être actualisé/);
  // le joueur ne peut pas s'inscrire pour quelqu'un d'autre via la fonction « service »
  const svc = await asSafe(db, USER(1), `select register_tournament_for($1,$2)`, [t.id, p2]);
  assert.equal(svc.ok, false);
});

test('tournoi en ligne complet : collecte, validation auto, Elo compétitif identique au moteur de référence', async () => {
  const db = await setup();
  const t = await mkTournament(db, { days: 1 });
  const names = ['alice', 'bob', 'carl', 'dora'];
  const ids = [];
  for (let i = 0; i < 4; i++) ids.push(await playerWithUser(db, names[i][0].toUpperCase() + names.slice(i, i + 1)[0].slice(1), i + 1, 1500 + 100 * i));
  await tr(db, t.id, 'published'); await tr(db, t.id, 'registration_open');
  for (let i = 1; i <= 4; i++) await as(db, USER(i), `select register_tournament($1)`, [t.id]);
  await as(db, ADMIN, `select tournament_associate_external($1,'AbCd1234')`, [t.id]);
  await tr(db, t.id, 'registration_closed');
  await tr(db, t.id, 'in_progress');
  await db.query(`update tournaments set starts_at = now() - interval '3 hours', registration_closes_at = now() - interval '4 hours' where id=$1`, [t.id]);
  await tr(db, t.id, 'awaiting_results');
  assert.ok((await db.query(`select 1 from sync_jobs where type='collect_tournament' and tournament_id=$1`, [t.id])).rows.length >= 1);
  // 1ère collecte, tournoi encore « started » : pas de finalisation
  const base = Date.parse('2026-12-14T10:00:00Z');
  const rnd = (seed => () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296)(42);
  const games = [];
  for (let i = 0; i < 60; i++) {
    let a = Math.floor(rnd() * 4), b = Math.floor(rnd() * 4); if (a === b) b = (b + 1) % 4;
    const r = rnd(); const result = r < .45 ? '1-0' : r < .8 ? '0-1' : '1/2-1/2';
    games.push({ externalId: 'g' + i, white: names[a], black: names[b], result, playedAt: String(base + i * 60000) });
  }
  const r1 = await as(db, 'service', `select tournament_collect_apply($1,$2::jsonb) r`, [t.id, JSON.stringify({ state: 'started', players: names, games: games.slice(0, 30) })]);
  assert.equal(r1.rows[0].r.added, 30);
  assert.equal((await db.query(`select status from tournaments where id=$1`, [t.id])).rows[0].status, 'awaiting_results');
  assert.deepEqual((await db.query(`select external_status, count(*)::int n from registrations where tournament_id=$1 group by 1`, [t.id])).rows, [{ external_status: 'confirmed', n: 4 }]);
  // une partie rejouée à l'identique est un doublon ; un résultat contradictoire la place « contestée »
  const dupe = await as(db, 'service', `select tournament_collect_apply($1,$2::jsonb) r`, [t.id, JSON.stringify({ state: 'started', players: names, games: [games[0], { ...games[1], result: games[1].result === '1-0' ? '0-1' : '1-0' }] })]);
  assert.equal(dupe.rows[0].r.duplicates, 1); assert.equal(dupe.rows[0].r.contested, 1);
  // la contradiction bloque la validation automatique
  const fin = await as(db, 'service', `select tournament_collect_apply($1,$2::jsonb) r`, [t.id, JSON.stringify({ state: 'finished', players: names, games: games.slice(30) })]);
  assert.equal(fin.rows[0].r.status, 'results_review');
  const { rows: [cg] } = await db.query(`select id from tournament_games where status='contested'`);
  await as(db, ADMIN, `select resolve_game($1,'confirmed',null,'Résultat vérifié sur la plateforme')`, [cg.id]);
  const done = await db.query(`select status from tournaments where id=$1`, [t.id]);
  assert.equal(done.rows[0].status, 'completed');
  // parité exacte avec le moteur de référence (PolyFun v1)
  const { rows: gs } = await db.query(`select id, white_player_id w, black_player_id b, result, extract(epoch from played_at)*1000 as at_ms from tournament_games where status='confirmed'`);
  const ref = replayGames(gs.map(g => ({ id: Number(g.id), category: 'blitz', whiteId: g.w, blackId: g.b, result: g.result, playedAt: Number(g.at_ms) })),
    { startRating: 1500, kProvisional: 40, kStandard: 20, provisionalGames: 30 });
  const { rows: mine } = await db.query(`select player_id, rating, games, wins, losses, draws, best from internal_ratings where category='blitz'`);
  assert.equal(mine.length, 4);
  for (const m of mine) {
    const e = ref.ratings.find(x => x.playerId === m.player_id);
    assert.equal(Number(m.rating), e.rating, `Elo ${m.player_id}`);
    assert.equal(m.games, e.games); assert.equal(m.wins, e.wins); assert.equal(m.losses, e.losses); assert.equal(m.draws, e.draws);
    assert.equal(Number(m.best), e.best);
  }
  assert.equal((await db.query(`select count(*)::int n from internal_rating_events`)).rows[0].n, ref.events.length);
  // classement calculé + notifications + reconstruction idempotente
  const stand = await db.query(`select rank, score from tournament_standings where tournament_id=$1 order by rank`, [t.id]);
  assert.equal(stand.rows.length, 4); assert.equal(stand.rows[0].rank, 1);
  const before = (await db.query(`select player_id, rating from internal_ratings order by player_id`)).rows;
  await as(db, ADMIN, `select rebuild_ratings('Vérification')`);
  assert.deepEqual((await db.query(`select player_id, rating from internal_ratings order by player_id`)).rows, before);
  // contestation après publication : la partie sort du calcul
  const { rows: [g0] } = await db.query(`select id, white_player_id w from tournament_games where status='confirmed' limit 1`);
  const wUser = (await db.query(`select user_id from players where id=$1`, [g0.w])).rows[0].user_id;
  await as(db, wUser, `select contest_game($1,'Je n''ai pas joué cette partie')`, [g0.id]);
  assert.equal((await db.query(`select sum(games)::int n from internal_ratings`)).rows[0].n, (ref.events.length - 2));
  // un tiers ne peut pas contester
  const outsider = await asSafe(db, ADMIN, `select contest_game($1,'Motif quelconque')`, [g0.id]);
  assert.equal(outsider.ok, false);
});

test('tournoi du club (présentiel) : jamais d\'Elo interne, résultats saisis à la main', async () => {
  const db = await setup();
  const t = await mkTournament(db, { name: 'Open du club', venue: 'in_person', platform: null, category: null, format: 'swiss', rounds: 5, location: 'Campus UNIKIN' });
  assert.equal(t.rated_internally, false); assert.equal(t.platform, null);
  const p = await playerWithUser(db, 'Eve', 1, 1500);
  await tr(db, t.id, 'published'); await tr(db, t.id, 'registration_open');
  assert.equal((await as(db, USER(1), `select register_tournament($1) r`, [t.id])).rows[0].r.polyfun_status, 'registered');
  await tr(db, t.id, 'registration_closed'); await tr(db, t.id, 'in_progress'); await tr(db, t.id, 'awaiting_results');
  await as(db, ADMIN, `insert into tournament_standings (tournament_id, player_id, username, rank, score, source) values ($1,$2,'Eve',1,4,'manuel')`, [t.id, p]);
  await as(db, ADMIN, `select finalize_tournament($1,'Résultats saisis après l''Open')`, [t.id]);
  assert.equal((await db.query(`select status from tournaments where id=$1`, [t.id])).rows[0].status, 'completed');
  assert.equal((await db.query(`select count(*)::int n from internal_ratings`)).rows[0].n, 0);
  assert.equal((await db.query(`select winner from tournament_overview where id=$1`, [t.id])).rows[0].winner, 'Eve');
});
