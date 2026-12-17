import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTestApp, addPlayer, rt } from './helpers.js';
import { HOUR, DAY, monthOf } from '../src/util.js';

const arenaInput = (clock, over = {}) => ({ name: 'PolyFun Blitz #1', platform: 'lichess', category: 'blitz', format: 'arena', starts_at: clock() + 3 * DAY, duration_minutes: 60, min_rating: 1000, max_rating: 2600, ...over });

// ------------------------------------------------------------------ joueurs et comptes
test('association : preuve de contrôle obligatoire, compte vérifié unique, doublon de profil refusé', async () => {
  const app = makeTestApp(); const { ctx, fake } = app;
  const p = ctx.players.createPlayer({ display_name: 'Alice' });
  assert.throws(() => ctx.players.createPlayer({ display_name: 'alice' }), /déjà ce nom/);
  fake.state.lichess.users.alice_li = { uid: 'alice_li', ratings: {}, proof: '' };
  const link = await ctx.players.linkAccount(p.id, 'lichess', 'Alice_li');
  assert.match(link.verification_code, /^POLYCHESS-/);
  // sans le code : refus, le compte reste « pending » (pas éligible)
  await assert.rejects(ctx.players.verifyAccount(p.id, link.accountId), /code .* n’a pas été trouvé/);
  assert.equal(ctx.ratings.eligibility(p.id).eligible, false);
  fake.state.lichess.users.alice_li.proof = `bio ${link.verification_code.toLowerCase()}`; // insensible à la casse
  await ctx.players.verifyAccount(p.id, link.accountId);
  assert.equal(ctx.ratings.eligibility(p.id).eligible, true);
  // un autre joueur ne peut pas prendre un compte déjà vérifié
  const b = ctx.players.createPlayer({ display_name: 'Bob' });
  await assert.rejects(ctx.players.linkAccount(b.id, 'lichess', 'alice_li'), /déjà vérifié/);
  // compte inexistant
  await assert.rejects(ctx.players.linkAccount(b.id, 'lichess', 'inconnu99'), /n’existe pas/);
});

test('revendication non vérifiée annulée quand le vrai propriétaire vérifie ; anomalie signalée', async () => {
  const app = makeTestApp(); const { ctx, fake, db } = app;
  fake.state.chesscom.users.target = { uid: '777', ratings: {}, proof: '' };
  const squatter = ctx.players.createPlayer({ display_name: 'Squatteur' });
  const owner = ctx.players.createPlayer({ display_name: 'Proprio' });
  const l1 = await ctx.players.linkAccount(squatter.id, 'chesscom', 'target');
  const l2 = await ctx.players.linkAccount(owner.id, 'chesscom', 'target');
  assert.ok(db.prepare("SELECT 1 FROM anomalies WHERE kind = 'shared_account_claim'").get());
  fake.state.chesscom.users.target.proof = l2.verification_code;
  await ctx.players.verifyAccount(owner.id, l2.accountId);
  assert.equal(db.prepare('SELECT status FROM external_accounts WHERE id = ?').get(l1.accountId).status, 'revoked');
  assert.ok(db.prepare("SELECT 1 FROM audit_logs WHERE action = 'account.claim_cancelled'").get());
});

// ------------------------------------------------------------------ synchronisation
test('synchronisation : Elo historisés, moyenne exacte, un seul compte => provisoire, aucun => non classé', async () => {
  const app = makeTestApp(); const { ctx, clock, db } = app;
  const both = await addPlayer(app, 'Deux Comptes', { chesscom: { name: 'dc_c', ratings: { blitz: rt(1850), bullet: rt(1700), rapid: rt(1900) } }, lichess: { name: 'dc_l', ratings: { blitz: rt(2050), bullet: rt(1900) } } });
  const onlyC = await addPlayer(app, 'Chess seul', { chesscom: { name: 'cs_c', ratings: { blitz: rt(1500) } } });
  const onlyL = await addPlayer(app, 'Lichess seul', { lichess: { name: 'ls_l', ratings: { blitz: rt(1600) } } });
  const prof = ctx.ratings.profile(both.id);
  assert.equal(prof.ratings.blitz.reference.rating, 1950); // (1850+2050)/2
  assert.equal(prof.ratings.blitz.reference.source, 'both');
  assert.equal(prof.ratings.bullet.reference.rating, 1800);
  assert.equal(prof.ratings.rapid.reference.provisional, true); // seul Chess.com a un Elo rapid
  assert.equal(prof.ratings.rapid.reference.source, 'chesscom');
  assert.equal(prof.ratings.rapid.lichess, null); // rien d'inventé
  assert.equal(ctx.ratings.profile(onlyC.id).ratings.blitz.reference.provisional, true);
  assert.equal(ctx.ratings.profile(onlyL.id).ratings.rapid.reference.status, 'unranked');
  // historisation : une nouvelle synchro ajoute des lignes sans écraser
  const before = db.prepare('SELECT COUNT(*) c FROM external_ratings WHERE player_id = ?').get(both.id).c;
  clock.advance(7 * HOUR);
  app.fake.state.lichess.users.dc_l.ratings.blitz = rt(2100);
  ctx.sync.schedule();
  await ctx.sync.drain();
  const after = db.prepare('SELECT COUNT(*) c FROM external_ratings WHERE player_id = ?').get(both.id).c;
  assert.ok(after > before);
  assert.equal(ctx.ratings.profile(both.id).ratings.blitz.reference.rating, 1975);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM external_ratings WHERE player_id = ? AND platform = 'lichess' AND category = 'blitz' AND rating = 2050").get(both.id).c >= 1, true);
});

test('erreurs de synchronisation : indisponibilité => temporisation progressive puis reprise', async () => {
  const app = makeTestApp(); const { ctx, clock, db, fake } = app;
  const p = await addPlayer(app, 'Reprise', { lichess: { name: 'rep_l', ratings: { blitz: rt(1700) } } });
  clock.advance(7 * HOUR);
  fake.state.lichess.down = true;
  ctx.sync.schedule();
  await ctx.sync.drain();
  let job = db.prepare("SELECT * FROM sync_jobs WHERE type = 'sync_account' ORDER BY id DESC LIMIT 1").get();
  assert.equal(job.status, 'queued'); assert.equal(job.attempts, 1);
  const first = job.run_after - clock();
  assert.equal(first, 60_000);
  clock.advance(61_000); await ctx.sync.drain();
  job = db.prepare('SELECT * FROM sync_jobs WHERE id = ?').get(job.id);
  assert.equal(job.attempts, 2);
  assert.equal(job.run_after - clock(), 120_000); // 60 s, 120 s, 240 s…
  assert.ok(db.prepare("SELECT COUNT(*) c FROM sync_logs WHERE level = 'error'").get().c >= 2); // journal technique
  fake.state.lichess.down = false;
  clock.advance(121_000); await ctx.sync.drain();
  assert.equal(db.prepare('SELECT status FROM sync_jobs WHERE id = ?').get(job.id).status, 'done');
});

test('API indisponible pendant des heures : tâche abandonnée après les tentatives, alerte envoyée, relance manuelle possible', async () => {
  const app = makeTestApp(); const { ctx, clock, db, fake, config } = app;
  const p = await addPlayer(app, 'Panne', { lichess: { name: 'pan_l', ratings: { blitz: rt(1700) } } });
  clock.advance(7 * HOUR);
  fake.state.lichess.down = true;
  ctx.sync.schedule();
  for (let i = 0; i < config.sync.maxAttempts + 2; i++) { await ctx.sync.drain(); clock.advance(7 * HOUR); }
  const job = db.prepare("SELECT * FROM sync_jobs WHERE type = 'sync_account' ORDER BY id DESC LIMIT 1").get();
  assert.equal(job.status, 'dead');
  assert.ok(db.prepare("SELECT 1 FROM notifications WHERE kind = 'sync_failed' AND player_id = ?").get(p.id));
  // l'Elo précédent reste disponible, signalé « périmé » une fois le délai dépassé
  assert.equal(ctx.ratings.profile(p.id).ratings.blitz.reference.stale, true);
});

test('429 : la tâche est reprogrammée après la pause sans compter comme échec', async () => {
  const app = makeTestApp(); const { ctx, clock, db, fake } = app;
  await addPlayer(app, 'Limite', { chesscom: { name: 'lim_c', ratings: { blitz: rt(1700) } } });
  clock.advance(7 * HOUR);
  fake.state.chesscom.rateLimited = true;
  ctx.sync.schedule(); await ctx.sync.drain();
  const job = db.prepare("SELECT * FROM sync_jobs WHERE type = 'sync_account' ORDER BY id DESC LIMIT 1").get();
  assert.equal(job.status, 'queued'); assert.equal(job.attempts, 0);
  assert.equal(job.run_after - clock(), 60_000);
});

test('compte introuvable / fermé / pseudonyme modifié : signalés, historique conservé', async () => {
  const app = makeTestApp(); const { ctx, clock, db, fake } = app;
  const p = await addPlayer(app, 'Renomme', { chesscom: { name: 'old_name', uid: '4242', ratings: { blitz: rt(1700) } } });
  const acc = db.prepare('SELECT id FROM external_accounts WHERE player_id = ?').get(p.id);
  // le pseudonyme change : l'ancien nom n'existe plus
  fake.state.chesscom.users.new_name = { ...fake.state.chesscom.users.old_name, username: 'new_name' };
  delete fake.state.chesscom.users.old_name;
  clock.advance(7 * HOUR); ctx.sync.schedule(); await ctx.sync.drain();
  assert.equal(db.prepare('SELECT status FROM external_accounts WHERE id = ?').get(acc.id).status, 'not_found');
  assert.ok(db.prepare("SELECT 1 FROM anomalies WHERE kind = 'account_not_found'").get());
  assert.ok(db.prepare('SELECT COUNT(*) c FROM external_ratings WHERE player_id = ?').get(p.id).c >= 1); // historique intact
  // un administrateur rattache le nouveau pseudonyme (même identifiant externe) avec motif
  const out = await ctx.sync.renameAccount(acc.id, 'new_name', 'admin', 'Changement de pseudo confirmé');
  assert.equal(out.ok, true);
  assert.equal(db.prepare('SELECT username FROM external_accounts WHERE id = ?').get(acc.id).username, 'new_name');
  const log = db.prepare("SELECT * FROM audit_logs WHERE action = 'account.rename'").get();
  assert.equal(JSON.parse(log.before).username, 'old_name'); assert.equal(JSON.parse(log.after).username, 'new_name');
  // un identifiant externe différent est refusé et signalé
  fake.state.chesscom.users.imposteur = { uid: '9999', ratings: {} };
  const bad = await ctx.sync.renameAccount(acc.id, 'imposteur', 'admin', 'test');
  assert.equal(bad.ok, false);
  assert.ok(db.prepare("SELECT 1 FROM anomalies WHERE kind = 'identity_mismatch'").get());
  // compte fermé
  fake.state.chesscom.users.new_name.status = 'closed';
  clock.advance(7 * HOUR); ctx.sync.schedule(); await ctx.sync.drain();
  assert.equal(db.prepare('SELECT status FROM external_accounts WHERE id = ?').get(acc.id).status, 'closed');
});

test('saut d’Elo anormal : anomalie à vérifier, aucune accusation', async () => {
  const app = makeTestApp(); const { ctx, clock, db, fake } = app;
  await addPlayer(app, 'Saut', { lichess: { name: 'saut_l', ratings: { blitz: rt(1500) } } });
  fake.state.lichess.users.saut_l.ratings.blitz = rt(2000);
  clock.advance(7 * HOUR); ctx.sync.schedule(); await ctx.sync.drain();
  const a = db.prepare("SELECT * FROM anomalies WHERE kind = 'rating_jump'").get();
  assert.ok(a); assert.equal(a.status, 'open');
});

test('parties externes : doublons rejetés (plateforme + identifiant externe)', async () => {
  const app = makeTestApp(); const { ctx, clock, db, fake } = app;
  await addPlayer(app, 'Joueur', { lichess: { name: 'dup_l', ratings: { blitz: rt(1700) } } });
  const g = { externalId: 'gm123', white: 'dup_l', black: 'x', result: '1-0', status: 'confirmed', playedAt: 1, category: 'blitz', rated: true };
  fake.state.lichess.recentGames = { dup_l: [g, g, { ...g, externalId: 'gm124' }] };
  const acc = db.prepare('SELECT id FROM external_accounts').get();
  await ctx.sync.syncGames(acc.id);
  await ctx.sync.syncGames(acc.id); // même collecte rejouée
  assert.equal(db.prepare('SELECT COUNT(*) c FROM external_games').get().c, 2);
});

test('rattrapage de parties : curseur persistant et recouvrement de 48 h', async () => {
  const start = Date.UTC(2026, 10, 1), app = makeTestApp({ start });
  const { ctx, clock, db, fake, config } = app;
  await addPlayer(app, 'Curseur', { lichess: { name: 'cursor_li', ratings: { blitz: rt(1700) } } });
  const acc = db.prepare('SELECT id, games_synced_at FROM external_accounts').get();
  const calls = fake.connectors.lichess.calls.filter((c) => c[0] === 'games');
  assert.equal(calls[0][2].since, start - config.sync.gamesInitialBackfillMs);
  assert.equal(acc.games_synced_at, start);
  clock.advance(10 * HOUR);
  await ctx.sync.syncGames(acc.id);
  const next = fake.connectors.lichess.calls.filter((c) => c[0] === 'games').at(-1);
  assert.equal(next[2].since, start - config.sync.gamesOverlapMs);
  assert.equal(next[2].until, clock());
  assert.equal(db.prepare('SELECT games_synced_at FROM external_accounts WHERE id = ?').get(acc.id).games_synced_at, clock());
});

// ------------------------------------------------------------------ tournois
async function tournamentSetup() {
  const app = makeTestApp({ start: Date.UTC(2026, 10, 1, 8) });
  const { ctx, fake } = app;
  const mk = (n, r) => addPlayer(app, n, { lichess: { name: `${n.toLowerCase()}_li`, ratings: { blitz: rt(r, 120) } } });
  const [A, B, C, D] = [await mk('Alice', 1900), await mk('Bruno', 1800), await mk('Chloe', 1700), await mk('Dave', 1600)];
  const t = ctx.tournaments.create(arenaInput(app.clock), 'admin');
  ctx.tournaments.transition(t.id, 'published', 'admin');
  ctx.tournaments.associateExternal(t.id, 'https://lichess.org/tournament/ABCD1234', 'admin');
  ctx.tournaments.transition(t.id, 'registration_open', 'admin');
  return { app, A, B, C, D, t };
}
const lg = (id, w, b, winner, status = 'mate') => ({ id, status, winner, players: { white: { user: { name: w } }, black: { user: { name: b } } }, createdAt: 1000 });
const game = (externalId, white, black, result, status = 'confirmed', playedAt = Date.UTC(2026, 10, 4, 18)) => ({ externalId, white, black, result, status, playedAt });

test('inscription : critères d’Elo, deux statuts distincts, liste d’attente, retrait', async () => {
  const { app, A, B, C, D, t } = await tournamentSetup();
  const { ctx } = app;
  ctx.tournaments.update(t.id, { max_participants: 2, min_rating: 1650 }, 'admin');
  const r1 = await ctx.tournaments.register(t.id, A.id);
  assert.equal(r1.polyfun_status, 'registered');
  assert.equal(r1.external_status, 'pending'); // inscrit PolyFun ≠ inscrit sur Lichess
  assert.equal(r1.rating, 1900);
  await ctx.tournaments.register(t.id, B.id);
  assert.equal((await ctx.tournaments.register(t.id, C.id)).polyfun_status, 'waitlist');
  await assert.rejects(ctx.tournaments.register(t.id, D.id), /minimum requis 1650/);
  await assert.rejects(ctx.tournaments.register(t.id, A.id), /déjà inscrit/);
  ctx.tournaments.withdraw(t.id, A.id);
  assert.equal(app.db.prepare('SELECT polyfun_status s FROM registrations WHERE player_id = ?').get(C.id).s, 'registered'); // promotion
  // Le pseudo peut être importé, mais le compte doit être confirmé pour l’inscription.
  const E = ctx.players.createPlayer({ display_name: 'Eve' });
  await assert.rejects(ctx.tournaments.register(t.id, E.id), /Confirmez que le compte/);
});

test('cycle complet Lichess : collecte, doublons, validation automatique, Elo interne exact', async () => {
  const { app, A, B, C, t } = await tournamentSetup();
  const { ctx, db, clock, fake } = app;
  for (const p of [A, B, C]) await ctx.tournaments.register(t.id, p.id);
  clock.set(Date.UTC(2026, 10, 4, 17)); ctx.tournaments.tick(); // clôture planifiée -> synchronisation avant clôture
  const T = () => ctx.tournaments.get(t.id).status;
  assert.equal(T(), 'registration_closed');
  assert.ok(db.prepare("SELECT 1 FROM sync_jobs WHERE type = 'sync_account' AND status = 'queued'").get());
  clock.set(Date.UTC(2026, 10, 4, 17, 5)); ctx.tournaments.tick(); assert.equal(T(), 'in_progress');
  clock.set(Date.UTC(2026, 10, 4, 18, 5)); ctx.tournaments.tick(); assert.equal(T(), 'awaiting_results');

  // Résultats de l'Arena (une partie jouée par des invités est ignorée)
  fake.state.lichess.tournaments.ABCD1234 = {
    state: 'finished', players: ['alice_li', 'bruno_li', 'chloe_li', 'invite'],
    standings: [{ rank: 1, username: 'alice_li', score: 12, performance: 2050 }, { rank: 2, username: 'bruno_li', score: 8, performance: 1850 }, { rank: 3, username: 'chloe_li', score: 5 }],
    games: [
      game('g1', 'alice_li', 'bruno_li', '1-0', 'confirmed', Date.UTC(2026, 10, 4, 17, 10)),
      game('g2', 'bruno_li', 'chloe_li', '1/2-1/2', 'confirmed', Date.UTC(2026, 10, 4, 17, 20)),
      game('g3', 'chloe_li', 'alice_li', '0-1', 'confirmed', Date.UTC(2026, 10, 4, 17, 30)),
      game('g4', 'invite', 'alice_li', '1-0', 'confirmed', Date.UTC(2026, 10, 4, 17, 40)),
    ],
  };
  ctx.sync.enqueue('collect_tournament', { tournamentId: t.id, platform: 'lichess' });
  await ctx.sync.drain();
  // une seconde collecte ne crée aucun doublon
  ctx.sync.enqueue('collect_tournament', { tournamentId: t.id, platform: 'lichess', dedupe: false });
  await ctx.sync.drain();
  const games = db.prepare('SELECT status, COUNT(*) c FROM tournament_games WHERE tournament_id = ? GROUP BY status').all(t.id);
  assert.deepEqual(Object.fromEntries(games.map((g) => [g.status, g.c])), { confirmed: 3, ignored: 1 });
  assert.equal(T(), 'completed'); // résultats cohérents => validation automatique
  assert.equal(db.prepare("SELECT external_status s FROM registrations WHERE player_id = ?").get(A.id).s, 'confirmed');

  // Elo interne : départ 1500, K=40 (< 30 parties). Ordre : g1, g2, g3.
  // g1 : Alice bat Bruno 1500/1500 => 1520 / 1480
  // g2 : Bruno (1480) nulle Chloé (1500) => P(B)=0,4713 : 1480 + 40*(0,5−0,4713)=1481,15 ; Chloé 1498,85
  // g3 : Alice (1520) bat Chloé (1498,85) : P(A)=0,5304 => 1520 + 40*(1−0,5304)=1538,78
  const ir = (p) => db.prepare("SELECT * FROM internal_ratings WHERE player_id = ? AND category = 'blitz'").get(p.id);
  assert.ok(Math.abs(ir(A).rating - 1538.78) < 0.02, `Alice ${ir(A).rating}`);
  assert.ok(Math.abs(ir(B).rating - 1481.15) < 0.02, `Bruno ${ir(B).rating}`);
  assert.ok(Math.abs(ir(C).rating - 1480.07) < 0.05, `Chloé ${ir(C).rating}`);
  assert.equal(ir(A).wins, 2);
  // les Elo externes n'ont pas bougé (systèmes séparés)
  assert.equal(ctx.ratings.profile(A.id).ratings.blitz.lichess.rating, 1900);
  // classement final de l'Arena = source principale
  const res = ctx.tournaments.results(t.id);
  assert.equal(res.standings[0].username, 'alice_li'); assert.equal(res.standings[0].player_id, A.id);
  // classement compétitif
  const rk = ctx.ratings.rankings({ scope: 'competitif', category: 'blitz' });
  assert.deepEqual(rk.rows.map((r) => r.name), ['Alice', 'Bruno', 'Chloe']);
  // notifications de résultats
  assert.ok(db.prepare("SELECT 1 FROM notifications WHERE kind = 'results' AND player_id = ?").get(A.id));
});

test('résultat litigieux : mis en attente, exclu de l’Elo, puis validé par un administrateur avec audit', async () => {
  const { app, A, B, t } = await tournamentSetup();
  const { ctx, db, clock, fake } = app;
  for (const p of [A, B]) await ctx.tournaments.register(t.id, p.id);
  ctx.tournaments.transition(t.id, 'registration_closed', 'admin');
  ctx.tournaments.transition(t.id, 'in_progress', 'admin');
  ctx.tournaments.transition(t.id, 'awaiting_results', 'admin');
  fake.state.lichess.tournaments.ABCD1234 = { state: 'finished', players: ['alice_li', 'bruno_li'], standings: [], games: [game('p1', 'alice_li', 'bruno_li', '1-0', 'confirmed'), game('p2', 'bruno_li', 'alice_li', '1-0', 'pending')] };
  await ctx.tournaments.collect(t.id);
  assert.equal(ctx.tournaments.get(t.id).status, 'results_review');
  assert.equal(db.prepare('SELECT COUNT(*) c FROM internal_ratings').get().c, 0); // rien d'appliqué
  const p2 = db.prepare("SELECT id FROM tournament_games WHERE external_game_id = 'p2'").get();
  assert.throws(() => ctx.tournaments.resolveGame(p2.id, { status: 'confirmed' }, 'admin'), /motif/); // motif obligatoire
  ctx.tournaments.resolveGame(p2.id, { status: 'confirmed', reason: 'Vérifié sur le PGN' }, 'admin');
  assert.equal(ctx.tournaments.get(t.id).status, 'completed');
  assert.equal(db.prepare("SELECT games FROM internal_ratings WHERE player_id = ?").get(A.id).games, 2);
  const audit = db.prepare("SELECT * FROM audit_logs WHERE action = 'game.resolve'").get();
  assert.equal(audit.actor, 'admin'); assert.equal(audit.reason, 'Vérifié sur le PGN');
  assert.equal(JSON.parse(audit.before).status, 'pending'); assert.equal(JSON.parse(audit.after).status, 'confirmed');
  // recalcul complet après correction d'un résultat : B gagnait en réalité
  const before = db.prepare("SELECT rating FROM internal_ratings WHERE player_id = ? AND category = 'blitz'").get(A.id).rating;
  ctx.tournaments.resolveGame(p2.id, { result: '0-1', reason: 'Erreur de saisie corrigée' }, 'admin');
  const after = db.prepare("SELECT rating FROM internal_ratings WHERE player_id = ? AND category = 'blitz'").get(A.id).rating;
  assert.notEqual(before, after);
  // 1-0 puis 0-1 (Alice blanche gagne, puis Alice noire gagne) : Alice gagne 2 parties
  // la correction est une écriture compensable : remettre la valeur d'origine restaure l'Elo
  ctx.tournaments.resolveGame(p2.id, { result: '1-0', reason: 'Annulation de la correction' }, 'admin');
  assert.equal(db.prepare("SELECT rating FROM internal_ratings WHERE player_id = ? AND category = 'blitz'").get(A.id).rating, before);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM audit_logs WHERE action = 'game.resolve'").get().c, 3);
});

test('résultat contradictoire entre deux collectes => contesté + anomalie ; contestation par un joueur', async () => {
  const { app, A, B, t } = await tournamentSetup();
  const { ctx, db, fake } = app;
  for (const p of [A, B]) await ctx.tournaments.register(t.id, p.id);
  ctx.tournaments.transition(t.id, 'registration_closed', 'admin');
  ctx.tournaments.transition(t.id, 'in_progress', 'admin');
  fake.state.lichess.tournaments.ABCD1234 = { state: 'started', players: ['alice_li', 'bruno_li'], standings: [], games: [game('c1', 'alice_li', 'bruno_li', '1-0')] };
  await ctx.tournaments.collect(t.id);
  fake.state.lichess.tournaments.ABCD1234.games = [game('c1', 'alice_li', 'bruno_li', '0-1')];
  await ctx.tournaments.collect(t.id);
  assert.equal(db.prepare("SELECT status FROM tournament_games WHERE external_game_id = 'c1'").get().status, 'contested');
  assert.ok(db.prepare("SELECT 1 FROM anomalies WHERE kind = 'result_conflict'").get());
  // un joueur extérieur à la partie ne peut pas contester
  const g = db.prepare("SELECT id FROM tournament_games WHERE external_game_id = 'c1'").get();
  const outsider = ctx.players.createPlayer({ display_name: 'Intrus' });
  assert.throws(() => ctx.tournaments.contestGame(g.id, outsider.id, 'Je conteste'), /Seuls les joueurs/);
  ctx.tournaments.contestGame(g.id, A.id, 'Mon adversaire a déconnecté');
});

test('Chess.com : création externe impossible (jamais simulée), association manuelle, import manuel en attente', async () => {
  const app = makeTestApp({ start: Date.UTC(2026, 10, 1, 8) }); const { ctx } = app;
  const t = ctx.tournaments.create(arenaInput(app.clock, { platform: 'chesscom', format: 'swiss', rounds: 5, name: 'Open Chess.com' }), 'admin');
  await assert.rejects(ctx.tournaments.createExternal(t.id, 'admin'), /lecture seule/);
  ctx.tournaments.transition(t.id, 'published', 'admin');
  assert.throws(() => ctx.tournaments.transition(t.id, 'registration_open', 'admin'), /Associez d’abord/);
  ctx.tournaments.associateExternal(t.id, 'https://www.chess.com/tournament/live/polyfun-open-1', 'admin');
  assert.equal(ctx.tournaments.get(t.id).external_id, 'polyfun-open-1');
  ctx.tournaments.transition(t.id, 'registration_open', 'admin');
  // Lichess : création Arena possible avec jeton
  const t2 = ctx.tournaments.create(arenaInput(app.clock), 'admin');
  const done = await ctx.tournaments.createExternal(t2.id, 'admin');
  assert.equal(done.external_id, 'ARENA001');
  assert.deepEqual(app.fake.state.lichess.created[0].clocks.blitz, [3, 0]);
});

test('import manuel de parties Chess.com : toujours en attente, sans effet sur l’Elo avant validation', async () => {
  const app = makeTestApp({ start: Date.UTC(2026, 10, 1, 8) }); const { ctx, db } = app;
  const A = await addPlayer(app, 'Ana', { chesscom: { name: 'ana_c', ratings: { blitz: rt(1700) } } });
  const B = await addPlayer(app, 'Ben', { chesscom: { name: 'ben_c', ratings: { blitz: rt(1650) } } });
  const t = ctx.tournaments.create(arenaInput(app.clock, { platform: 'chesscom', format: 'swiss', rounds: 3 }), 'admin');
  ctx.tournaments.transition(t.id, 'published', 'admin');
  ctx.tournaments.associateExternal(t.id, 'polyfun-open-2', 'admin');
  ctx.tournaments.transition(t.id, 'registration_open', 'admin');
  for (const p of [A, B]) await ctx.tournaments.register(t.id, p.id);
  ctx.tournaments.transition(t.id, 'registration_closed', 'admin');
  ctx.tournaments.transition(t.id, 'in_progress', 'admin');
  ctx.tournaments.transition(t.id, 'awaiting_results', 'admin');
  const stat = ctx.tournaments.importGames(t.id, [{ white: 'ana_c', black: 'ben_c', result: '1-0', url: 'https://www.chess.com/game/live/5550001', round: 1 }], 'admin');
  assert.equal(stat.added, 1);
  assert.equal(db.prepare("SELECT status FROM tournament_games WHERE external_game_id = '5550001'").get().status, 'pending');
  ctx.tournaments.evaluate(t.id, 'système');
  assert.equal(ctx.tournaments.get(t.id).status, 'results_review');
  assert.equal(db.prepare('SELECT COUNT(*) c FROM internal_ratings').get().c, 0);
  const g = db.prepare('SELECT id FROM tournament_games').get();
  ctx.tournaments.resolveGame(g.id, { status: 'confirmed', reason: 'PGN vérifié' }, 'admin');
  assert.equal(ctx.tournaments.get(t.id).status, 'completed');
  assert.equal(db.prepare("SELECT rating FROM internal_ratings WHERE player_id = ?").get(A.id).rating, 1520);
});

test('machine d’états : transitions invalides refusées, annulation avec motif', async () => {
  const { app, t } = await tournamentSetup(); const { ctx } = app;
  assert.throws(() => ctx.tournaments.transition(t.id, 'completed', 'admin'), /Transition impossible/);
  assert.throws(() => ctx.tournaments.transition(t.id, 'cancelled', 'admin'), /motif/);
  ctx.tournaments.transition(t.id, 'cancelled', 'admin', 'Manque de joueurs');
  assert.equal(ctx.tournaments.get(t.id).status, 'cancelled');
  assert.throws(() => ctx.tournaments.update(t.id, { name: 'Autre nom' }, 'admin'), /ne peut plus être modifié/);
});

// ------------------------------------------------------------------ récompenses
test('MVP mensuel : exemple 1800 → pic 2000 → 1920 = +152, reproductible, seuil de 30 parties', async () => {
  const app = makeTestApp({ start: Date.UTC(2026, 10, 1, 0, 10) }); const { ctx, clock, db, fake } = app;
  const mk = (n, name) => addPlayer(app, n, { chesscom: { name, ratings: { blitz: rt(1800, 100) } } });
  const star = await mk('Star', 'star_c');
  const idle = await mk('Inactif', 'idle_c');
  const flat = await mk('Stable', 'flat_c');
  const step = async (days, tbl) => {
    clock.set(Date.UTC(2026, 10, days, 12));
    for (const [name, r] of Object.entries(tbl)) fake.state.chesscom.users[name].ratings.blitz = r;
    ctx.sync.schedule(); await ctx.sync.drain();
  };
  clock.advance(7 * HOUR);
  await step(10, { star_c: rt(2000, 120), idle_c: rt(2100, 105), flat_c: rt(1805, 130) });
  await step(28, { star_c: rt(1920, 140), idle_c: rt(2100, 105), flat_c: rt(1800, 150) });
  clock.set(Date.UTC(2026, 11, 2));
  const out = ctx.awards.computeMonth('2026-11');
  const mvp = ctx.awards.list('2026-11').awards.find((a) => a.award === 'mvp' && a.category === 'blitz');
  assert.equal(mvp.name, 'Star');
  assert.ok(Math.abs(mvp.value - 152) < 1e-9, `S=${mvp.value}`);
  assert.deepEqual([mvp.details.D, mvp.details.P, mvp.details.F], [1800, 2000, 1920]);
  assert.ok(out.excluded.some((e) => e.playerId === idle.id)); // 5 parties < 30 : non éligible malgré +300
  assert.ok(ctx.awards.list('2026-11').awards.find((a) => a.award === 'progression' && a.category === 'blitz').name === 'Star');
  // reproductible : un second calcul donne les mêmes valeurs
  ctx.awards.computeMonth('2026-11');
  assert.equal(ctx.awards.list('2026-11').awards.find((a) => a.award === 'mvp' && a.category === 'blitz').value, mvp.value);
  assert.ok(db.prepare("SELECT 1 FROM audit_logs WHERE action = 'awards.compute'").get());
  assert.ok(db.prepare("SELECT 1 FROM notifications WHERE kind = 'award' AND player_id = ?").get(star.id));
  // classement de progression du mois
  const progAll = ctx.ratings.rankings({ scope: 'progression', category: 'blitz', month: '2026-11' });
  assert.equal(progAll.rows[0].name, 'Inactif'); assert.equal(progAll.rows[0].qualified, false); // visible mais non qualifié
  const prog = ctx.ratings.rankings({ scope: 'progression', category: 'blitz', month: '2026-11', eligibleOnly: true });
  assert.equal(prog.rows[0].name, 'Star'); assert.equal(prog.rows[0].gain, 120);
});

test('un joueur non éligible (compte non vérifié, suspendu) n’obtient aucune récompense', async () => {
  const app = makeTestApp(); const { ctx } = app;
  const p = await addPlayer(app, 'Suspect', { chesscom: { name: 'sus_c', ratings: { blitz: rt(1800) } } });
  assert.equal(ctx.ratings.eligibility(p.id).eligible, true);
  ctx.players.setStatus(p.id, 'suspended', 'admin', 'Enquête en cours');
  const e = ctx.ratings.eligibility(p.id);
  assert.equal(e.eligible, false); assert.match(e.reasons.join(' '), /non actif/);
  assert.throws(() => ctx.players.setStatus(p.id, 'active', 'admin', ''), /motif/);
});

// ------------------------------------------------------------------ audit
test('journal d’audit : en ajout seul (modification et suppression impossibles)', () => {
  const { ctx, db } = makeTestApp();
  ctx.audit('admin', 'test', 'x', '1', { reason: 'r', before: { a: 1 }, after: { a: 2 } });
  assert.throws(() => db.exec("UPDATE audit_logs SET reason = 'falsifié'"), /ajout seul/);
  assert.throws(() => db.exec('DELETE FROM audit_logs'), /ajout seul/);
});
