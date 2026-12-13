// Données de DÉMONSTRATION pour visiter l'interface sans comptes réels.
// Tous les profils créés portent l'indicateur is_demo : l'interface affiche un bandeau et un badge « démo ».
// À utiliser sur une base séparée :  DB_PATH=data/demo.db npm run seed:demo && DB_PATH=data/demo.db npm start
import fs from 'node:fs';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { createConnectors } from '../src/connectors/index.js';
import { CATEGORIES, DAY, HOUR, monthOf, previousMonth, monthRange } from '../src/util.js';
import { expectedScore } from '../src/elo.js';

const config = loadConfig({ ...process.env, DB_PATH: process.env.DB_PATH || 'data/demo.db', DISABLE_SCHEDULER: '1' });
if (fs.existsSync(config.dbPath) && !process.argv.includes('--force')) {
  console.error(`${config.dbPath} existe déjà. Relancez avec --force pour l'écraser (ou choisissez un autre DB_PATH).`);
  process.exit(1);
}
for (const f of [config.dbPath, `${config.dbPath}-wal`, `${config.dbPath}-shm`]) fs.rmSync(f, { force: true });
const db = openDb(config.dbPath);
const ctx = createApp({ config, db, connectors: createConnectors(config) });
const now = Date.now();

let seed = 20261212;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const names = ['Amani', 'Bénédicte', 'Chadrack', 'Dorcas', 'Elie', 'Fidèle', 'Grâce', 'Héritier', 'Isaac', 'Jolie', 'Kevin', 'Léa', 'Mireille', 'Noé'];
const skill = [2050, 1980, 1900, 1840, 1790, 1740, 1690, 1650, 1600, 1560, 1520, 1480, 1430, 1380];
const COUNTRIES = ['CD', 'CD', 'CD', 'CG', 'CD', 'CD', 'CD', 'BE', 'CD', 'CD', 'FR', 'CD', 'CD', 'CD'];

const players = names.map((n, i) => {
  const p = ctx.players.createPlayer({ display_name: `${n} (démo)`, country: COUNTRIES[i] }, { demo: true });
  const accs = [];
  for (const platform of ['chesscom', 'lichess']) {
    if (i % 5 === 4 && platform === 'chesscom') continue; // quelques joueurs avec un seul compte
    const username = `${n.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '')}_${platform === 'chesscom' ? 'cc' : 'li'}`;
    const info = db.prepare("INSERT INTO external_accounts (player_id, platform, username, username_lower, external_uid, status, verified_at, created_at, last_checked_at) VALUES (?,?,?,?,?,'verified',?,?,?)")
      .run(p.id, platform, username, username, `demo-${platform}-${i}`, now - 80 * DAY, now - 80 * DAY, now - 2 * HOUR);
    accs.push({ id: Number(info.lastInsertRowid), platform });
  }
  return { ...p, i, accs, base: skill[i] };
});

// Historique : 75 jours de synchronisation toutes les 12 h, marche aléatoire par cadence.
const insExt = db.prepare('INSERT INTO external_ratings (account_id, player_id, platform, category, rating, games, wins, losses, draws, best_rating, provisional, collected_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
const insSnap = db.prepare('INSERT INTO rating_snapshots (player_id, category, ref_rating, source, provisional, chesscom_rating, lichess_rating, total_games, captured_at) VALUES (?,?,?,?,?,?,?,?,?)');
db.exec('BEGIN');
for (const p of players) {
  const offset = { bullet: -80, blitz: 0, rapid: 60 };
  const cur = Object.fromEntries(p.accs.map((a) => [a.platform, Object.fromEntries(CATEGORIES.map((c) => [c, p.base + offset[c] + (a.platform === 'lichess' ? 90 : 0) + Math.round((rnd() - 0.5) * 40)]))]));
  const games = Object.fromEntries(p.accs.map((a) => [a.platform, Object.fromEntries(CATEGORIES.map((c) => [c, 300 + Math.round(rnd() * 400)]))]));
  const best = {};
  for (let t = now - 75 * DAY; t <= now; t += 12 * HOUR) {
    const perCat = {};
    for (const a of p.accs) for (const c of CATEGORIES) {
      cur[a.platform][c] += Math.round((rnd() - 0.47) * 14);
      games[a.platform][c] += Math.round(rnd() * 2.4);
      const r = cur[a.platform][c];
      best[`${a.platform}${c}`] = Math.max(best[`${a.platform}${c}`] ?? 0, r);
      const w = Math.round(games[a.platform][c] * 0.5), l = Math.round(games[a.platform][c] * 0.42);
      const isChess = a.platform === 'chesscom';
      insExt.run(a.id, p.id, a.platform, c, r, games[a.platform][c], isChess ? w : null, isChess ? l : null, isChess ? games[a.platform][c] - w - l : null, isChess ? best[`${a.platform}${c}`] : null, 0, t);
      (perCat[c] ??= {})[a.platform] = { r, g: games[a.platform][c] };
    }
    for (const c of CATEGORIES) {
      const x = perCat[c]; const cc = x.chesscom, ll = x.lichess;
      const ref = ((cc?.r ?? 0) + (ll?.r ?? 0)) / ((cc ? 1 : 0) + (ll ? 1 : 0));
      insSnap.run(p.id, c, ref, cc && ll ? 'both' : cc ? 'chesscom' : 'lichess', cc && ll ? 0 : 1, cc?.r ?? null, ll?.r ?? null, (cc?.g ?? 0) + (ll?.g ?? 0), t);
    }
  }
  db.prepare('UPDATE players SET last_synced_at = ? WHERE id = ?').run(now - 2 * HOUR, p.id);
}
db.exec('COMMIT');

// Tournois terminés : parties confirmées (le moteur Elo est ensuite reconstruit depuis ces parties).
function playedTournament({ name, platform, category, format, daysAgo, ids, rounds }) {
  const startsAt = now - daysAgo * DAY;
  const t = ctx.tournaments.create({ name, platform, category, format, starts_at: startsAt, duration_minutes: 90, rounds: format === 'swiss' ? rounds : null, registration_closes_at: startsAt - HOUR, description: 'Tournoi de démonstration.', rewards: 'Titre PolyFun du mois' }, 'démo');
  db.prepare("UPDATE tournaments SET status = 'awaiting_results', external_id = ?, external_url = ?, external_state = 'finished' WHERE id = ?").run(`DEMO${t.id}`, platform === 'lichess' ? `https://lichess.org/tournament/DEMO${t.id}` : `https://www.chess.com/tournament/live/demo-${t.id}`, t.id);
  const sel = ids.map((i) => players[i]);
  for (const p of sel) db.prepare("INSERT INTO registrations (tournament_id, player_id, polyfun_status, external_status, rating_at_registration, rating_collected_at, username, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
    .run(t.id, p.id, 'registered', 'confirmed', p.base, startsAt - 2 * DAY, p.accs.find((a) => a.platform === platform)?.id ? db.prepare('SELECT username FROM external_accounts WHERE id = ?').get(p.accs.find((a) => a.platform === platform).id).username : null, startsAt - 3 * DAY, startsAt - 3 * DAY);
  let n = 0;
  const ins = db.prepare("INSERT INTO tournament_games (tournament_id, platform, external_game_id, round, white_username, black_username, white_player_id, black_player_id, result, status, source, played_at, collected_at) VALUES (?,?,?,?,?,?,?,?,?,'confirmed',?,?,?)");
  const uname = (p) => db.prepare('SELECT username FROM external_accounts WHERE player_id = ? AND platform = ?').get(p.id, platform)?.username;
  for (let r = 1; r <= (rounds ?? 6); r++) {
    const shuffled = [...sel].sort(() => rnd() - 0.5);
    for (let k = 0; k + 1 < shuffled.length; k += 2) {
      const [a, b] = rnd() < 0.5 ? [shuffled[k], shuffled[k + 1]] : [shuffled[k + 1], shuffled[k]];
      if (!uname(a) || !uname(b)) continue;
      const pa = expectedScore(a.base, b.base); const x = rnd();
      const result = x < pa * 0.88 ? '1-0' : x < pa * 0.88 + 0.12 ? '1/2-1/2' : '0-1';
      ins.run(t.id, platform, `demo-${t.id}-${n++}`, r, uname(a), uname(b), a.id, b.id, result, platform, startsAt + r * 12 * 60_000 + k * 1000, now);
    }
  }
  return t;
}
const prev = previousMonth(now);
const prevStart = monthRange(prev)[0];
const daysAgoPrev = Math.round((now - (prevStart + 14 * DAY)) / DAY);
const t1 = playedTournament({ name: 'PolyFun Blitz Arena #1', platform: 'lichess', category: 'blitz', format: 'arena', daysAgo: daysAgoPrev, ids: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], rounds: 8 });
const t2 = playedTournament({ name: 'PolyFun Rapid Open', platform: 'chesscom', category: 'rapid', format: 'swiss', daysAgo: daysAgoPrev - 5, ids: [0, 1, 2, 3, 5, 6, 7, 9, 10, 12], rounds: 5 });
const t3 = playedTournament({ name: 'PolyFun Bullet Arena #2', platform: 'lichess', category: 'bullet', format: 'arena', daysAgo: 6, ids: [0, 1, 2, 3, 4, 6, 7, 8, 11, 12, 13], rounds: 7 });
for (const t of [t1, t2, t3]) ctx.tournaments.finalize(t.id, 'démo', 'Données de démonstration');

// Un tournoi en vérification : deux parties en attente pour montrer la file de validation.
const t4 = playedTournament({ name: 'PolyFun Blitz Arena #3', platform: 'lichess', category: 'blitz', format: 'arena', daysAgo: 1, ids: [0, 2, 4, 6, 8, 10], rounds: 4 });
const g = db.prepare('SELECT id FROM tournament_games WHERE tournament_id = ? ORDER BY id').all(t4.id);
db.prepare("UPDATE tournament_games SET status = 'pending', note = 'Résultat à confirmer (abandon)' WHERE id = ?").run(g[0].id);
db.prepare("UPDATE tournament_games SET status = 'contested', note = 'Contesté par un joueur : adversaire déconnecté' WHERE id = ?").run(g[1].id);
db.prepare("UPDATE tournaments SET status = 'results_review' WHERE id = ?").run(t4.id);

// Un tournoi à venir avec inscriptions ouvertes.
const up = ctx.tournaments.create({ name: 'PolyFun Blitz Arena #4', platform: 'lichess', category: 'blitz', format: 'arena', starts_at: now + 5 * DAY, duration_minutes: 90, max_participants: 32, min_rating: 1200, max_rating: 2400, registration_closes_at: now + 5 * DAY - HOUR, description: 'Arena blitz 3+0, ouverte à tous les membres vérifiés.', rules: 'Fair-play obligatoire. Rejoignez le tournoi sur Lichess avec le compte associé.', rewards: 'Titre PolyFun du mois' }, 'démo');
ctx.tournaments.associateExternal(up.id, 'https://lichess.org/tournament/DEMOUP01', 'démo');
ctx.tournaments.transition(up.id, 'published', 'démo');
ctx.tournaments.transition(up.id, 'registration_open', 'démo');
for (const i of [0, 1, 3, 5, 8]) db.prepare("INSERT INTO registrations (tournament_id, player_id, polyfun_status, external_status, rating_at_registration, rating_collected_at, username, created_at, updated_at) VALUES (?,?,'registered','pending',?,?,?,?,?)").run(up.id, players[i].id, players[i].base, now - HOUR, db.prepare("SELECT username FROM external_accounts WHERE player_id = ? AND platform = 'lichess'").get(players[i].id).username, now - DAY, now - DAY);

db.prepare("INSERT INTO seasons (name, starts_at, ends_at) VALUES (?,?,?)").run('Saison 1', Date.UTC(new Date(now).getUTCFullYear(), 0, 1), Date.UTC(new Date(now).getUTCFullYear(), 11, 31, 23, 59));
ctx.sync.anomaly('rating_jump', players[7].id, 'external_rating', { platform: 'lichess', category: 'blitz', from: 1600, to: 1930 });
ctx.awards.computeMonth(prev, 'démo');
ctx.audit('démo', 'seed.demo', 'database', null, { reason: 'Données de démonstration générées (aucune donnée réelle)' });
console.log(`Base de démonstration créée : ${config.dbPath}\n  ${players.length} joueurs (badge « démo »), 4 tournois, récompenses de ${prev}.`);
db.close();
