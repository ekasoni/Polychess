import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { ExternalNotFound, ExternalUnavailable, ExternalRateLimit } from '../src/errors.js';

/** Horloge contrôlable. */
export function makeClock(start = Date.UTC(2026, 10, 1, 0, 10)) {
  let t = start;
  const clock = () => t;
  clock.set = (v) => { t = v; };
  clock.advance = (ms) => { t += ms; };
  return clock;
}

/**
 * Connecteurs simulés : mêmes méthodes et mêmes formes de données que les vrais connecteurs.
 * state.<plateforme>.users[nom] = { uid, status, proof, ratings:{blitz:{rating,games,...}} }
 */
export function fakeConnectors() {
  const state = {
    chesscom: { users: {}, down: false, rateLimited: false, tournaments: {}, created: [] },
    lichess: { users: {}, down: false, rateLimited: false, tournaments: {}, created: [] },
  };
  const guard = (p) => {
    if (state[p].rateLimited) throw new ExternalRateLimit(`${p} 429`, { platform: p, status: 429, retryAfterMs: 60_000 });
    if (state[p].down) throw new ExternalUnavailable(`${p} indisponible`, { platform: p });
  };
  const make = (p, caps) => ({
    platform: p,
    capabilities: caps,
    calls: [],
    async fetchProfile(u) {
      this.calls.push(['profile', u]); guard(p);
      const x = state[p].users[String(u).toLowerCase()];
      if (!x) throw new ExternalNotFound(`${p} : ${u} introuvable`, { platform: p, status: 404 });
      return { uid: x.uid, username: x.username ?? u, status: x.status ?? 'active', proofText: x.proof ?? '', avatar: null };
    },
    async fetchRatings(u) {
      this.calls.push(['ratings', u]); guard(p);
      const x = state[p].users[String(u).toLowerCase()];
      if (!x) throw new ExternalNotFound(`${p} : ${u} introuvable`, { platform: p, status: 404 });
      return x.ratings ?? {};
    },
    async fetchRecentGames(u, options = {}) { this.calls.push(['games', u, structuredClone(options)]); guard(p); return state[p].recentGames?.[String(u).toLowerCase()] ?? []; },
    async fetchTournament(id) {
      guard(p);
      const t = state[p].tournaments[id];
      if (!t) throw new ExternalNotFound('tournoi introuvable', { platform: p, status: 404 });
      return structuredClone(t);
    },
    async createArena(args) { guard(p); const id = 'ARENA001'; state[p].created.push(args); return { id, url: `https://lichess.org/tournament/${id}` }; },
  });
  return { state, connectors: { chesscom: make('chesscom', { createTournament: false, readTournament: true }), lichess: make('lichess', { createTournament: true, readTournament: true }) } };
}

export function makeTestApp({ start } = {}) {
  const clock = makeClock(start);
  const config = loadConfig({ DISABLE_SCHEDULER: '1', REQUEST_GAP_MS: '0' });
  const fake = fakeConnectors();
  const db = openDb(':memory:');
  const ctx = createApp({ config, db, connectors: fake.connectors, now: clock });
  return { ctx, db, clock, fake, config };
}

/** Crée un joueur avec comptes vérifiés. spec: { chesscom: {name, uid, ratings}, lichess: {...} } */
export async function addPlayer(app, displayName, spec) {
  const { ctx, fake } = app;
  const p = ctx.players.createPlayer({ display_name: displayName });
  for (const platform of ['chesscom', 'lichess']) {
    const s = spec[platform];
    if (!s) continue;
    fake.state[platform].users[s.name.toLowerCase()] = { uid: s.uid ?? `${platform}-${s.name}`, username: s.name, ratings: s.ratings ?? {}, proof: '' };
    const link = await ctx.players.linkAccount(p.id, platform, s.name);
    fake.state[platform].users[s.name.toLowerCase()].proof = `Bienvenue ${link.verification_code}`;
    await ctx.players.verifyAccount(p.id, link.accountId);
  }
  await ctx.sync.drain();
  return p;
}
export const rt = (rating, games = 100, extra = {}) => ({ rating, games, wins: Math.round(games * 0.5), losses: Math.round(games * 0.4), draws: games - Math.round(games * 0.5) - Math.round(games * 0.4), best: rating + 20, provisional: false, ...extra });
