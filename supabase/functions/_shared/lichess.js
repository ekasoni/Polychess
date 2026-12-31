import { ExternalBadData, ExternalForbidden } from './errors.js';
import { CATEGORIES } from './util.js';

/*
 * Lichess — API publique (lecture) ; création de tournoi Arena possible avec un jeton OAuth
 * disposant du scope « tournament:write » (variable LICHESS_TOKEN). Usage strictement séquentiel.
 */
export function createLichessConnector(client, { token = null } = {}) {
  const u = (name) => encodeURIComponent(String(name).toLowerCase());
  const base = (format) => (format === 'swiss' ? 'swiss' : 'tournament');
  return {
    platform: 'lichess',
    capabilities: { createTournament: !!token, readTournament: true, listClubTournaments: true },

    async fetchOAuthAccount(accessToken) {
      const token = String(accessToken ?? '').trim();
      if (token.length < 20 || token.length > 4096) throw new ExternalForbidden('lichess : jeton OAuth invalide', { platform: 'lichess' });
      const account = await client.json('/api/account', { headers: { Authorization: `Bearer ${token}` } });
      if (!account?.id || !account?.username) throw new ExternalBadData('lichess : compte OAuth incomplet', { platform: 'lichess' });
      return { uid: String(account.id), username: String(account.username) };
    },

    async fetchProfile(username) {
      const p = await client.json(`/api/user/${u(username)}`);
      if (!p || typeof p !== 'object' || !p.id) throw new ExternalBadData('lichess : profil incomplet', { platform: 'lichess' });
      const status = p.disabled || p.closed ? 'closed' : p.tosViolation ? 'banned' : 'active';
      return { uid: String(p.id), username: p.username || String(username), status, proofText: p.profile?.bio ?? '', avatar: null, _raw: p };
    },

    /** Lichess ne fournit pas le détail victoires/défaites par cadence : ces champs restent null. */
    async fetchRatings(username, profile) {
      const p = profile?._raw ?? (await client.json(`/api/user/${u(username)}`));
      const perfs = p.perfs ?? {};
      const out = {};
      for (const cat of CATEGORIES) {
        const e = perfs[cat];
        if (!e || !Number.isFinite(e.rating) || !(e.games > 0)) continue;
        out[cat] = { rating: e.rating, games: e.games, wins: null, losses: null, draws: null, best: null, provisional: !!e.prov };
      }
      return out;
    },

    async fetchRecentGames(username, { since, max = 100 }) {
      const q = new URLSearchParams({ max: String(max), rated: 'true', moves: 'false', ...(since ? { since: String(since) } : {}) });
      const rows = await client.ndjson(`/api/games/user/${u(username)}?${q}`);
      return rows.map(normalizeGame).filter(Boolean);
    },

    async fetchTournament(id, format = 'arena') {
      const kind = base(format);
      const info = await client.json(`/api/${kind}/${encodeURIComponent(id)}`);
      const state = info.isFinished || info.status === 'finished' || info.status === 30 ? 'finished' : info.isStarted || info.status === 'started' || info.status === 20 ? 'started' : 'created';
      const out = { state, players: [], games: [], standings: null, name: info.fullName || info.name };
      const results = await client.ndjson(`/api/${kind}/${encodeURIComponent(id)}/results`);
      out.standings = results.map((r) => ({ rank: r.rank, username: r.username, score: r.score ?? r.points ?? null, performance: r.performance ?? null }));
      out.players = out.standings.map((s) => s.username);
      if (state === 'finished' || state === 'started') {
        const games = await client.ndjson(`/api/${kind}/${encodeURIComponent(id)}/games?moves=false`);
        out.games = games.map(normalizeGame).filter(Boolean);
      }
      return out;
    },

    /** Événements publics de l’équipe, lus en séquence ; aucun tournoi PolyFun n’est créé ici. */
    async fetchClubTournaments(teamId, { max = 25 } = {}) {
      const id = String(teamId ?? '').trim();
      if (!/^[a-z0-9_-]{2,40}$/i.test(id)) throw new ExternalBadData('lichess : identifiant d’équipe invalide', { platform: 'lichess' });
      const limit = Math.max(1, Math.min(100, Math.trunc(Number(max) || 25)));
      const arenas = await client.ndjson(`/api/team/${encodeURIComponent(id)}/arena?max=${limit}`);
      const swiss = await client.ndjson(`/api/team/${encodeURIComponent(id)}/swiss?max=${limit}`);
      const events = [];
      for (const [format, rows] of [['arena', arenas], ['swiss', swiss]]) {
        for (const item of rows) {
          const externalId = String(item?.id ?? '');
          const name = String(format === 'arena' ? item?.fullName ?? '' : item?.name ?? '').trim();
          const startsAt = format === 'arena' ? Number(item?.startsAt) : Date.parse(item?.startsAt ?? '');
          if (!/^[A-Za-z0-9]{8}$/.test(externalId) || name.length < 3 || !Number.isFinite(startsAt)) continue;
          events.push({
            id: externalId,
            name,
            format,
            startsAt,
            url: `https://lichess.org/${format === 'swiss' ? 'swiss' : 'tournament'}/${externalId}`,
            players: Number.isInteger(item?.nbPlayers) && item.nbPlayers >= 0 ? item.nbPlayers : null,
            rounds: format === 'swiss' && Number.isInteger(item?.nbRounds) ? item.nbRounds : null,
            category: format === 'arena' && ['bullet', 'blitz', 'rapid'].includes(item?.perf?.key) ? item.perf.key : null,
          });
        }
      }
      return events.sort((a, b) => b.startsAt - a.startsAt).slice(0, limit);
    },

    /** Crée un tournoi Arena (jeton requis). Swiss : à créer depuis une équipe, puis à associer. */
    async createArena({ name, category, startsAt, durationMinutes, clocks }) {
      if (!token) throw new ExternalForbidden('lichess : LICHESS_TOKEN absent — création automatique indisponible', { platform: 'lichess' });
      const [min, inc] = clocks[category];
      const body = new URLSearchParams({ name: name.slice(0, 30), clockTime: String(min), clockIncrement: String(inc), minutes: String(durationMinutes), startDate: String(startsAt), rated: 'true' });
      const t = await client.json('/api/tournament', { method: 'POST', body, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-www-form-urlencoded' } });
      if (!t?.id) throw new ExternalBadData('lichess : création de tournoi sans identifiant', { platform: 'lichess' });
      return { id: t.id, url: `https://lichess.org/tournament/${t.id}` };
    },
  };
}

/** Objet partie Lichess -> forme commune ; null si la partie n'est pas terminée ou pas exploitable. */
export function normalizeGame(g) {
  const white = g?.players?.white?.user?.name ?? g?.players?.white?.user?.id;
  const black = g?.players?.black?.user?.name ?? g?.players?.black?.user?.id;
  if (!g?.id || !white || !black) return null;
  const st = g.status;
  if (['created', 'started'].includes(st)) return null; // pas terminée
  if (['aborted', 'noStart'].includes(st)) return { externalId: g.id, white, black, result: '1/2-1/2', status: 'void', playedAt: g.createdAt ?? 0, category: g.speed, rated: !!g.rated, url: `https://lichess.org/${g.id}` };
  let result;
  if (g.winner === 'white') result = '1-0';
  else if (g.winner === 'black') result = '0-1';
  else if (['draw', 'stalemate'].includes(st)) result = '1/2-1/2';
  else return null;
  return { externalId: g.id, white, black, result, status: 'confirmed', playedAt: g.lastMoveAt ?? g.createdAt ?? 0, category: g.speed, rated: !!g.rated, url: `https://lichess.org/${g.id}` };
}
