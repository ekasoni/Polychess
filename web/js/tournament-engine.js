// Moteur local de tournois PolyChess. Fonctions pures : aucune dépendance DOM ou réseau.
const scoreOf = (result, side) => {
  if (result === '1/2-1/2') return 0.5;
  if (side === 'white') return result === '1-0' ? 1 : 0;
  return result === '0-1' ? 1 : 0;
};
const playerId = (p) => String(p.id ?? p.player_id);
const playerName = (p) => String(p.name ?? p.display_name ?? p.username ?? 'Joueur');
const ratingOf = (p) => Number(p.rating ?? p.rating_at_registration ?? 0) || 0;
const completed = (g) => g.status === 'confirmed' && g.result && g.result !== '*';

function normalizePlayers(players) {
  const list = (players ?? []).map((p) => ({ id: playerId(p), name: playerName(p), rating: ratingOf(p) }));
  if (list.some((p) => !p.id || p.id === 'undefined')) throw new Error('Chaque participant doit avoir un identifiant.');
  if (new Set(list.map((p) => p.id)).size !== list.length) throw new Error('Un joueur ne peut être inscrit qu’une fois.');
  if (list.length < 2) throw new Error('Il faut au moins deux participants.');
  return list;
}

function standings(players, games) {
  const rows = new Map(players.map((p) => [p.id, { ...p, points: 0, wins: 0, draws: 0, losses: 0, games: 0, opponents: [], byes: 0 }]));
  for (const g of games ?? []) {
    if (g.status === 'bye') {
      const p = rows.get(String(g.white_player_id));
      if (p) { p.points += 1; p.wins += 1; p.byes += 1; }
      continue;
    }
    if (!completed(g)) continue;
    const w = rows.get(String(g.white_player_id));
    const b = rows.get(String(g.black_player_id));
    if (!w || !b) continue;
    const wp = scoreOf(g.result, 'white'); const bp = scoreOf(g.result, 'black');
    w.points += wp; b.points += bp; w.games++; b.games++;
    w.opponents.push(b.id); b.opponents.push(w.id);
    if (wp === 1) { w.wins++; b.losses++; }
    else if (wp === 0) { b.wins++; w.losses++; }
    else { w.draws++; b.draws++; }
  }
  for (const row of rows.values()) row.buchholz = row.opponents.reduce((sum, id) => sum + (rows.get(id)?.points ?? 0), 0);
  return [...rows.values()].sort((a, b) => b.points - a.points || b.buchholz - a.buchholz || b.wins - a.wins || b.rating - a.rating || a.name.localeCompare(b.name, 'fr'));
}

function pair(white, black, round, board, extra = {}) {
  return { round, board, phase: 'main', white_player_id: white.id, black_player_id: black?.id ?? null,
    white_name: white.name, black_name: black?.name ?? 'Exempt', result: black ? '*' : '1-0',
    status: black ? 'pending' : 'bye', ...extra };
}

export function calculateStandings(players, games = []) {
  return standings(normalizePlayers(players), games).map((p, i) => ({
    player_id: p.id, username: p.name, rank: i + 1, score: p.points,
    wins: p.wins, draws: p.draws, losses: p.losses, buchholz: p.buchholz, played_games: p.games,
  }));
}

export function generateSwissRound(playersInput, games = [], round = 1) {
  const players = normalizePlayers(playersInput);
  if (!Number.isInteger(round) || round < 1) throw new Error('Numéro de ronde invalide.');
  const ranked = standings(players, games);
  const alreadyPaired = new Set((games ?? []).filter((g) => g.black_player_id).map((g) => {
    const ids = [String(g.white_player_id), String(g.black_player_id)].sort(); return ids.join(':');
  }));
  const byeCandidates = ranked.filter((p) => !p.byes);
  const bye = players.length % 2 ? (byeCandidates.at(-1) ?? ranked.at(-1)) : null;
  const remaining = ranked.filter((p) => !bye || p.id !== bye.id);
  const result = [];
  let board = 1;
  while (remaining.length) {
    const first = remaining.shift();
    let candidates = remaining.filter((p) => !alreadyPaired.has([first.id, p.id].sort().join(':')));
    if (!candidates.length) candidates = remaining;
    candidates.sort((a, b) => Math.abs(first.points - a.points) - Math.abs(first.points - b.points)
      || Math.abs(first.rating - a.rating) - Math.abs(first.rating - b.rating)
      || a.name.localeCompare(b.name, 'fr'));
    const opponent = candidates[0];
    remaining.splice(remaining.findIndex((p) => p.id === opponent.id), 1);
    result.push(pair(first, opponent, round, board++));
  }
  if (bye) result.push(pair(bye, null, round, board));
  return result;
}

export function generateRoundRobinRound(playersInput, round = 1) {
  const players = normalizePlayers(playersInput);
  const totalRounds = players.length % 2 ? players.length : players.length - 1;
  if (!Number.isInteger(round) || round < 1 || round > totalRounds) throw new Error('Toutes les rondes sont déjà planifiées ou le numéro est invalide.');
  const slots = [...players];
  if (slots.length % 2) slots.push(null);
  const fixed = slots[0];
  const rotating = slots.slice(1);
  for (let i = 1; i < round; i++) rotating.unshift(rotating.pop());
  const order = [fixed, ...rotating];
  const games = [];
  for (let i = 0; i < order.length / 2; i++) {
    let a = order[i]; let b = order[order.length - 1 - i];
    if (a && b && (round + i) % 2 === 0) [a, b] = [b, a];
    if (a) games.push(pair(a, b, round, i + 1));
    else if (b) games.push(pair(b, null, round, i + 1));
  }
  return games;
}

export function generateKnockoutRound(playersInput, games = [], round = 1) {
  const players = normalizePlayers(playersInput);
  if (!Number.isInteger(round) || round < 1) throw new Error('Numéro de tour invalide.');
  if (round === 1) {
    const seeded = [...players].sort((a, b) => b.rating - a.rating || a.name.localeCompare(b.name, 'fr'));
    const size = 2 ** Math.ceil(Math.log2(seeded.length));
    let order = [1, 2];
    while (order.length < size) order = order.flatMap((seed) => [seed, order.length * 2 + 1 - seed]);
    const slots = order.map((seed) => seeded[seed - 1] ?? null);
    const result = [];
    for (let i = 0; i < slots.length; i += 2) {
      const white = slots[i]; const black = slots[i + 1];
      if (white || black) result.push(pair(white ?? black, white && black ? black : null, round, result.length + 1));
    }
    return result;
  }
  const previous = (games ?? []).filter((g) => Number(g.round) === round - 1 && g.phase === 'main');
  if (!previous.length || previous.some((g) => !completed(g) && g.status !== 'bye')) throw new Error('Enregistrez tous les résultats du tour précédent avant de continuer.');
  const winners = previous.sort((a, b) => Number(a.board) - Number(b.board)).map((g) => {
    if (g.status === 'bye') return players.find((p) => p.id === String(g.white_player_id));
    return players.find((p) => p.id === String(g.result === '1-0' ? g.white_player_id : g.result === '0-1' ? g.black_player_id : ''));
  }).filter(Boolean);
  if (winners.length <= 1) throw new Error('Le tournoi a déjà un vainqueur.');
  const result = [];
  for (let i = 0; i < winners.length; i += 2) result.push(pair(winners[i], winners[i + 1] ?? null, round, result.length + 1));
  return result;
}

export function generateRound(format, players, games = [], round = 1) {
  if (format === 'swiss') return generateSwissRound(players, games, round);
  if (format === 'round_robin') return generateRoundRobinRound(players, round);
  if (format === 'knockout') return generateKnockoutRound(players, games, round);
  throw new Error('Ce format ne génère pas d’appariements locaux.');
}

export function formatRoundLimit(format, participantCount) {
  if (format === 'round_robin') return participantCount % 2 ? participantCount : participantCount - 1;
  if (format === 'knockout') return Math.ceil(Math.log2(participantCount));
  return null;
}
