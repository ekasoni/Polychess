// Moteur pur des rencontres interclubs en présentiel (sans DOM, sans base).
// Testé sous Node (test/interclubs-model.test.js) et réutilisé par l'interface.
// Barème par défaut : victoire 1, nulle 0,5, défaite 0. Barèmes collectifs
// personnalisables (points de match) sans confondre points individuels et
// points de classement de championnat.

export const DEFAULT_SCORING = Object.freeze({ win: 1, draw: 0.5, loss: 0, forfeitWin: 1, forfeitLoss: 0, unplayed: 0 });
export const MATCH_POINTS = Object.freeze({ win: 2, draw: 1, loss: 0 });
export const RESULT_CODES = Object.freeze(['1-0', '0-1', '1/2-1/2', 'forfait_blanc', 'forfait_noir', 'non_jouee']);
export const RESULT_LABELS = Object.freeze({
  '1-0': 'Victoire des Blancs', '0-1': 'Victoire des Noirs', '1/2-1/2': 'Nulle',
  forfait_blanc: 'Forfait des Blancs', forfait_noir: 'Forfait des Noirs', non_jouee: 'Partie non jouée',
});

const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);

/** Points individuels d'un échiquier pour le camp recevant (home) et visiteur (away). */
export function boardPoints(result, scoring = DEFAULT_SCORING) {
  const s = { ...DEFAULT_SCORING, ...scoring };
  switch (result) {
    case '1-0': return { home: s.win, away: s.loss };
    case '0-1': return { home: s.loss, away: s.win };
    case '1/2-1/2': return { home: s.draw, away: s.draw };
    case 'forfait_blanc': return { home: s.forfeitLoss, away: s.forfeitWin };
    case 'forfait_noir': return { home: s.forfeitWin, away: s.forfeitLoss };
    default: return { home: s.unplayed, away: s.unplayed };
  }
}

/**
 * Score collectif d'une manche à partir de ses échiquiers.
 * boards : [{ result }] — les parties sans résultat (null) comptent 0 mais
 * empêchent de déclarer la manche terminée (complete=false).
 */
export function roundScore(boards = [], scoring = DEFAULT_SCORING) {
  let home = 0; let away = 0; let played = 0;
  for (const b of boards) {
    if (!b?.result) continue;
    played += 1;
    const p = boardPoints(b.result, scoring);
    home += p.home; away += p.away;
  }
  return { home, away, played, total: boards.length, complete: boards.length > 0 && played === boards.length };
}

/** Vainqueur d'un score collectif : 'home' | 'away' | 'draw'. */
export function matchWinner(home, away) {
  if (num(home) > num(away)) return 'home';
  if (num(home) < num(away)) return 'away';
  return 'draw';
}

/** Points de match (championnat) selon le barème collectif configuré. */
export function matchPointsFor(home, away, table = MATCH_POINTS) {
  const w = matchWinner(home, away);
  return w === 'home' ? table.win : w === 'away' ? table.loss : table.draw;
}

/**
 * Appariement interclubs : échiquier n contre échiquier n.
 * home/away : joueurs triés par board_order (titulaires d'abord).
 * Couleurs : le recevant a les Blancs à la manche 1 ; inversion à chaque
 * manche suivante (aller-retour). Les remplaçants entrent par numéro
 * d'échiquier quand un titulaire est absent (absentIds).
 */
export function pairBoards(homePlayers = [], awayPlayers = [], { round = 1, absentIds = [] } = {}) {
  const absent = new Set(absentIds.map(String));
  const pick = (players, board) => {
    const ordered = [...players].sort((a, b) => num(a.board_order, 99) - num(b.board_order, 99));
    const starter = ordered.find((p) => num(p.board_order) === board && !absent.has(String(p.id)));
    if (starter) return { player: starter, replacement: false };
    const spare = ordered.find((p) => num(p.board_order) > 900 && !absent.has(String(p.id)));
    return spare ? { player: spare, replacement: true } : null;
  };
  const maxBoard = Math.max(
    ...homePlayers.filter((p) => num(p.board_order) < 900).map((p) => num(p.board_order)),
    ...awayPlayers.filter((p) => num(p.board_order) < 900).map((p) => num(p.board_order)),
    0,
  );
  const homeHasWhite = (num(round) % 2) === 1;
  const boards = [];
  for (let board = 1; board <= maxBoard; board += 1) {
    const h = pick(homePlayers, board);
    const a = pick(awayPlayers, board);
    boards.push({
      board,
      homePlayerId: h?.player?.id ?? null,
      awayPlayerId: a?.player?.id ?? null,
      homeReplacement: Boolean(h?.replacement),
      awayReplacement: Boolean(a?.replacement),
      homeColor: h && a ? (homeHasWhite ? 'white' : 'black') : null,
      awayColor: h && a ? (homeHasWhite ? 'black' : 'white') : null,
      forfeit: !h || !a ? (h ? 'forfait_noir' : a ? 'forfait_blanc' : 'non_jouee') : null,
    });
  }
  return boards;
}

/** Trie une composition par Elo décroissant (ordre d'échiquiers proposé). */
export function suggestOrder(players = []) {
  return [...players].sort((a, b) => num(b.rating, -1) - num(a.rating, -1) || num(a.board_order, 99) - num(b.board_order, 99));
}

/** Signale les compositions incomplètes d'une rencontre. */
export function lineupIssues({ home = [], away = [], boards = 0, reserves = 0 } = {}) {
  const issues = [];
  const starters = (list) => list.filter((p) => num(p.board_order) < 900);
  const spares = (list) => list.filter((p) => num(p.board_order) >= 900);
  for (const [label, list] of [['Club recevant', home], ['Club visiteur', away]]) {
    const st = starters(list);
    if (boards > 0 && st.length < boards) issues.push(`${label} : ${st.length}/${boards} titulaires sélectionnés.`);
    const orders = st.map((p) => num(p.board_order));
    if (new Set(orders).size !== orders.length) issues.push(`${label} : ordre d'échiquiers en double.`);
    if (reserves > 0 && spares(list).length < reserves) issues.push(`${label} : ${spares(list).length}/${reserves} remplaçants sélectionnés.`);
    if (!list.some((p) => p.is_captain)) issues.push(`${label} : aucun capitaine désigné.`);
  }
  return issues;
}

/**
 * Classement des rencontres (championnat interclubs).
 * matches : [{ homeClubId, awayClubId, homeScore, awayScore, status }]
 * Seules les rencontres validées/terminées comptent.
 */
export function matchStandings(matches = [], table = MATCH_POINTS) {
  const clubs = new Map();
  const ensure = (id) => {
    if (!clubs.has(id)) clubs.set(id, { clubId: id, played: 0, won: 0, drawn: 0, lost: 0, matchPoints: 0, individualPoints: 0, boardsWon: 0 });
    return clubs.get(id);
  };
  for (const m of matches) {
    if (!['validated', 'completed'].includes(m.status)) continue;
    const home = ensure(m.homeClubId); const away = ensure(m.awayClubId);
    const hs = num(m.homeScore); const as = num(m.awayScore);
    home.played += 1; away.played += 1;
    home.individualPoints += hs; away.individualPoints += as;
    const w = matchWinner(hs, as);
    if (w === 'draw') { home.drawn += 1; away.drawn += 1; home.matchPoints += table.draw; away.matchPoints += table.draw; }
    else if (w === 'home') { home.won += 1; away.lost += 1; home.matchPoints += table.win; away.matchPoints += table.loss; }
    else { away.won += 1; home.lost += 1; away.matchPoints += table.win; home.matchPoints += table.loss; }
  }
  return [...clubs.values()].sort((a, b) =>
    b.matchPoints - a.matchPoints || b.won - a.won || b.individualPoints - a.individualPoints
    || String(a.clubId).localeCompare(String(b.clubId)))
    .map((c, i) => ({ ...c, rank: i + 1 }));
}

/**
 * Classement individuel d'une compétition (toutes rencontres confondues).
 * boards : [{ playerId, clubId, result, homePlayerId, performance? }]
 */
export function playerStandings(boards = [], scoring = DEFAULT_SCORING) {
  const players = new Map();
  const ensure = (id, clubId) => {
    if (!players.has(id)) players.set(id, { playerId: id, clubId, played: 0, wins: 0, draws: 0, losses: 0, forfeits: 0, points: 0, perfTotal: 0, perfCount: 0 });
    return players.get(id);
  };
  for (const b of boards) {
    const homeIsPlayer = String(b.homePlayerId) === String(b.playerId);
    const row = ensure(b.playerId, b.clubId);
    if (!b.result || b.result === 'non_jouee') continue;
    row.played += 1;
    const p = boardPoints(b.result, scoring);
    const mine = homeIsPlayer ? p.home : p.away;
    row.points += mine;
    if (b.result === 'forfait_blanc' || b.result === 'forfait_noir') row.forfeits += 1;
    else if (b.result === '1/2-1/2') row.draws += 1;
    else if ((b.result === '1-0' && homeIsPlayer) || (b.result === '0-1' && !homeIsPlayer)) row.wins += 1;
    else row.losses += 1;
    if (Number.isFinite(Number(b.performance))) { row.perfTotal += Number(b.performance); row.perfCount += 1; }
  }
  return [...players.values()]
    .map((r) => ({ ...r, performance: r.perfCount ? Math.round(r.perfTotal / r.perfCount) : null }))
    .sort((a, b) => b.points - a.points || b.wins - a.wins || (b.performance ?? -1) - (a.performance ?? -1) || String(a.playerId).localeCompare(String(b.playerId)))
    .map((r, i) => ({ rank: i + 1, ...r }));
}

/** Valide un code de résultat saisi sur la feuille de match. */
export function isValidResult(code) {
  return RESULT_CODES.includes(code);
}
