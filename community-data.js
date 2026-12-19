const CLUBS = {
  lichess: {
    url: 'https://lichess.org/team/polychessunikin',
    apiUrl: 'https://lichess.org/api/team/polychessunikin',
    id: 'polychessunikin',
  },
  chesscom: {
    url: 'https://www.chess.com/club/polychess-kinshasa/join',
    apiUrl: 'https://api.chess.com/pub/club/polychess-kinshasa',
    id: 805328,
  },
};

async function json(fetchImpl, url, userAgent) {
  const response = await fetchImpl(url, {
    method: 'GET',
    headers: { 'User-Agent': userAgent, Accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Réponse HTTP ${response.status}`);
  return response.json();
}

/** Lit uniquement les chiffres fournis et identifiés par les APIs officielles. */
export async function fetchCommunityStats({ fetchImpl = globalThis.fetch, userAgent = 'PolyChess/2.0 (https://polychess-caio.onrender.com; club d echecs UNIKIN)', now = Date.now } = {}) {
  const clubs = {
    lichess: { url: CLUBS.lichess.url, members: null, available: false },
    chesscom: { url: CLUBS.chesscom.url, members: null, averageDailyRating: null, available: false },
  };

  // Séquentiel : les APIs de jeu demandent un débit prudent et Lichess recommande ce mode.
  try {
    const team = await json(fetchImpl, CLUBS.lichess.apiUrl, userAgent);
    if (team?.id === CLUBS.lichess.id && Number.isInteger(team.nbMembers) && team.nbMembers >= 0) {
      clubs.lichess = { ...clubs.lichess, name: String(team.name || 'Lichess'), members: team.nbMembers, available: true, retrievedAt: new Date(now()).toISOString() };
    }
  } catch { /* statistique laissée indisponible */ }

  try {
    const club = await json(fetchImpl, CLUBS.chesscom.apiUrl, userAgent);
    if (Number(club?.club_id) === CLUBS.chesscom.id && Number.isInteger(club.members_count) && club.members_count >= 0) {
      clubs.chesscom = {
        ...clubs.chesscom,
        name: String(club.name || 'Chess.com'),
        members: club.members_count,
        averageDailyRating: Number.isFinite(club.average_daily_rating) ? club.average_daily_rating : null,
        available: true,
        retrievedAt: new Date(now()).toISOString(),
      };
    }
  } catch { /* statistique laissée indisponible */ }

  return { clubs };
}
