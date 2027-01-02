import { ExternalNotFound, ExternalRateLimit, ExternalUnavailable } from '../../supabase/functions/_shared/errors.js';

/** Faux connecteurs : état modifiable par les tests (comptes, Elo, indisponibilité, tournois). */
export function fakeConnectors() {
  const state = {
    chesscom: { users: {}, down: false, rateLimited: false, tournaments: {}, created: [] },
    lichess: { users: {}, down: false, rateLimited: false, tournaments: {}, created: [], recentGames: {} },
  };
  const guard = (p) => {
    if (state[p].rateLimited) throw new ExternalRateLimit(`${p} 429`, { platform: p, status: 429, retryAfterMs: 60_000 });
    if (state[p].down) throw new ExternalUnavailable(`${p} indisponible`, { platform: p });
  };
  const user = (p, u) => {
    const x = state[p].users[String(u).toLowerCase()];
    if (!x) throw new ExternalNotFound(`${p} : ${u} introuvable`, { platform: p, status: 404 });
    return x;
  };
  const make = (p, caps) => ({
    platform: p, capabilities: caps, calls: [],
    async fetchProfile(u) { this.calls.push(['profile', u]); guard(p); const x = user(p, u); return { uid: x.uid, username: x.username ?? u, status: x.status ?? 'active', proofText: x.proof ?? '' }; },
    async fetchRatings(u) { this.calls.push(['ratings', u]); guard(p); return user(p, u).ratings ?? {}; },
    async fetchRecentGames(u, options = {}) { this.calls.push(['games', u, options]); guard(p); return state[p].recentGames?.[String(u).toLowerCase()] ?? []; },
    async fetchTournament(id) { guard(p); const t = state[p].tournaments[id]; if (!t) throw new ExternalNotFound('tournoi introuvable', { platform: p, status: 404 }); return structuredClone(t); },
    async createArena(args) { guard(p); state[p].created.push(args); return { id: 'ARENA001', url: 'https://lichess.org/tournament/ARENA001' }; },
  });
  return { state, connectors: { chesscom: make('chesscom', { createTournament: false }), lichess: make('lichess', { createTournament: true }) } };
}
export const rt = (rating, games = 100) => ({ rating, games, wins: 40, losses: 40, draws: games - 80, best: rating + 20, provisional: false });
