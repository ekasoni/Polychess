const num = (value) => Number(value ?? 0);
const id = (entry) => String(entry.id);
const scoreMap = (entries, standings) => {
  const scores = new Map();
  for (const row of standings || []) {
    const entry = entries.find((item) => row.player_id && String(item.player_id) === String(row.player_id))
      || entries.find((item) => !row.player_id && row.username && item.display_name.toLocaleLowerCase('fr') === String(row.username).toLocaleLowerCase('fr'));
    if (entry) scores.set(id(entry), num(row.score));
  }
  return scores;
};
const opponentsOf = (games) => {
  const opponents = new Map();
  for (const game of games || []) if (game.black_entry_id != null) {
    const a = String(game.white_entry_id), b = String(game.black_entry_id);
    opponents.set(a, new Set([...(opponents.get(a) || []), b]));
    opponents.set(b, new Set([...(opponents.get(b) || []), a]));
  }
  return opponents;
};
const bye = (entry, board) => ({ board, white_entry_id: entry.id, black_entry_id: null, is_bye: true });
const game = (a, b, board) => ({ board, white_entry_id: a.id, black_entry_id: b.id, is_bye: false });

export function buildPairings({ format, round, entries, previousPairings = [], standings = [] }) {
  const players = [...(entries || [])].filter((entry) => entry?.id != null);
  if (players.length < 2) throw new Error('Ajoutez au moins deux participants.');
  const r = Number(round);
  if (!Number.isInteger(r) || r < 1) throw new Error('Numéro de ronde invalide.');
  const seeded = [...players].sort((a, b) => num(a.seed) - num(b.seed) || id(a).localeCompare(id(b), 'fr'));

  if (format === 'round_robin') {
    let circle = [...seeded];
    if (circle.length % 2) circle.push(null);
    for (let n = 1; n <= r; n += 1) {
      const result = [];
      for (let i = 0; i < circle.length / 2; i += 1) {
        const a = circle[i], b = circle[circle.length - 1 - i];
        if (!a || !b) result.push(bye(a || b, i + 1));
        else result.push((n + i) % 2 ? game(b, a, i + 1) : game(a, b, i + 1));
      }
      if (n === r) return { pairings: result, rematches: 0 };
      const moving = circle.slice(1);
      moving.unshift(moving.pop());
      circle = [circle[0], ...moving];
    }
    return { pairings: [], rematches: 0 };
  }

  if (format === 'knockout') {
    if (r === 1) {
      const size = 2 ** Math.ceil(Math.log2(players.length));
      const bracket = [...seeded];
      while (bracket.length < size) bracket.push(null);
      const result = [];
      for (let i = 0; i < size / 2; i += 1) {
        const a = bracket[i], b = bracket[size - 1 - i];
        result.push(!a || !b ? bye(a || b, i + 1) : game(a, b, i + 1));
      }
      return { pairings: result, rematches: 0 };
    }
    const byId = new Map(players.map((entry) => [id(entry), entry]));
    const prior = (previousPairings || []).filter((item) => Number(item.round_number) === r - 1).sort((a, b) => Number(a.board) - Number(b.board));
    if (!prior.length || prior.some((item) => !item.result)) throw new Error('Terminez la ronde précédente avant de continuer.');
    const winners = prior.map((item) => {
      if (item.is_bye || item.result === 'bye' || item.result === '1-0' || item.result === '1/2-1/2') return byId.get(String(item.white_entry_id));
      if (item.result === '0-1') return byId.get(String(item.black_entry_id));
      return null;
    }).filter(Boolean);
    const result = [];
    for (let i = 0; i < winners.length; i += 2) {
      if (winners[i + 1]) result.push(game(winners[i], winners[i + 1], result.length + 1));
      else result.push(bye(winners[i], result.length + 1));
    }
    return { pairings: result, rematches: 0, champion: winners.length === 1 ? winners[0] : null };
  }

  if (format !== 'swiss') throw new Error('Format d’appariement inconnu.');
  const scores = scoreMap(players, standings);
  const oldOpponents = opponentsOf(previousPairings);
  const colors = new Map(players.map((entry) => [id(entry), { white: 0, black: 0 }]));
  for (const previous of previousPairings || []) if (previous.black_entry_id != null) {
    const white = colors.get(String(previous.white_entry_id));
    const black = colors.get(String(previous.black_entry_id));
    if (white) white.white += 1;
    if (black) black.black += 1;
  }
  const balancedGame = (a, b, board) => {
    const ac = colors.get(id(a)) || { white: 0, black: 0 };
    const bc = colors.get(id(b)) || { white: 0, black: 0 };
    const aWhite = Math.abs(ac.white + 1 - ac.black) + Math.abs(bc.white - bc.black - 1);
    const bWhite = Math.abs(ac.white - ac.black - 1) + Math.abs(bc.white + 1 - bc.black);
    return aWhite < bWhite || (aWhite === bWhite && (r + board) % 2 === 0) ? game(a, b, board) : game(b, a, board);
  };
  const pastByes = new Set((previousPairings || []).filter((item) => item.is_bye).map((item) => String(item.white_entry_id)));
  const result = [];
  let pool = [...players];
  if (pool.length % 2) {
    const receiver = [...pool].sort((a, b) =>
      Number(pastByes.has(id(a))) - Number(pastByes.has(id(b)))
      || (scores.get(id(a)) || 0) - (scores.get(id(b)) || 0)
      || num(a.rating) - num(b.rating)
      || id(a).localeCompare(id(b), 'fr'))[0];
    result.push(bye(receiver, 1));
    pool = pool.filter((item) => id(item) !== id(receiver));
  }
  pool.sort((a, b) =>
    (scores.get(id(b)) || 0) - (scores.get(id(a)) || 0)
    || num(b.rating) - num(a.rating)
    || num(a.seed) - num(b.seed)
    || id(a).localeCompare(id(b), 'fr'));
  const estimateRematches = (remaining) => {
    const copy = [...remaining];
    let count = 0;
    while (copy.length) {
      const first = copy.shift();
      const choices = copy.map((item, index) => ({
        index,
        repeat: oldOpponents.get(id(first))?.has(id(item)) ? 1 : 0,
        scoreGap: Math.abs((scores.get(id(first)) || 0) - (scores.get(id(item)) || 0)),
      })).sort((a, b) => a.repeat - b.repeat || a.scoreGap - b.scoreGap || a.index - b.index);
      if (!choices.length) break;
      count += choices[0].repeat;
      copy.splice(choices[0].index, 1);
    }
    return count;
  };
  while (pool.length) {
    const first = pool.shift();
    const candidates = pool.map((item, index) => ({
      item, index,
      repeat: oldOpponents.get(id(first))?.has(id(item)) ? 1 : 0,
      scoreGap: Math.abs((scores.get(id(first)) || 0) - (scores.get(id(item)) || 0)),
      ratingGap: Math.abs(num(first.rating) - num(item.rating)),
    })).sort((a, b) => a.repeat - b.repeat || a.scoreGap - b.scoreGap || a.ratingGap - b.ratingGap || a.index - b.index);
    const shortlist = candidates.slice(0, 12).map((choice) => ({
      ...choice,
      futureRematches: estimateRematches(pool.filter((_, index) => index !== choice.index)),
    })).sort((a, b) => a.repeat - b.repeat || a.futureRematches - b.futureRematches
      || a.scoreGap - b.scoreGap || a.ratingGap - b.ratingGap || a.index - b.index);
    const chosen = shortlist[0];
    result.push(balancedGame(first, chosen.item, result.length + 1));
    pool.splice(chosen.index, 1);
  }
  const rematches = result.filter((item) => item.black_entry_id != null && oldOpponents.get(String(item.white_entry_id))?.has(String(item.black_entry_id))).length;
  result.forEach((item, index) => { item.board = index + 1; });
  return { pairings: result, rematches };
}

export function roundCount(format, count) {
  const n = Number(count);
  if (!Number.isInteger(n) || n < 2) return 0;
  return format === 'round_robin' ? (n % 2 ? n : n - 1) : Math.ceil(Math.log2(n));
}
