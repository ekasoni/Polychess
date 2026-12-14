import { ExternalBadData } from '../errors.js';
import { CATEGORIES } from '../util.js';

/*
 * Chess.com PubAPI — lecture seule, données publiques, cache possible jusqu'à 12 h.
 * Impossible de créer ou d'administrer un tournoi : le connecteur ne le simule pas.
 */
const DRAW_CODES = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);

export function createChesscomConnector(client) {
  const u = (name) => encodeURIComponent(String(name).toLowerCase());
  return {
    platform: 'chesscom',
    capabilities: { createTournament: false, readTournament: true },

    async fetchProfile(username) {
      const p = await client.json(`/pub/player/${u(username)}`);
      if (!p || typeof p !== 'object' || p.player_id == null) throw new ExternalBadData('chesscom : profil incomplet', { platform: 'chesscom' });
      const raw = String(p.status || 'basic');
      const status = raw.startsWith('closed') ? (raw.includes('fair_play') ? 'banned' : 'closed') : 'active';
      return {
        uid: String(p.player_id),
        username: p.username || String(username),
        status,
        // Le champ « location » (Lieu) est public : il sert à prouver le contrôle du compte.
        proofText: p.location ?? '',
        avatar: p.avatar ?? null,
      };
    },

    async fetchRatings(username) {
      const s = await client.json(`/pub/player/${u(username)}/stats`);
      if (!s || typeof s !== 'object') throw new ExternalBadData('chesscom : statistiques invalides', { platform: 'chesscom' });
      const out = {};
      for (const cat of CATEGORIES) {
        const e = s[`chess_${cat}`];
        const rating = e?.last?.rating;
        if (!Number.isFinite(rating)) continue; // cadence jamais jouée : on n'invente rien
        const rec = e.record ?? {};
        const w = rec.win ?? 0, l = rec.loss ?? 0, d = rec.draw ?? 0;
        out[cat] = { rating, games: w + l + d, wins: w, losses: l, draws: d, best: e.best?.rating ?? null, provisional: false };
      }
      return out;
    },

    async fetchRecentGames(username, { since, until, year, month } = {}) {
      const legacyMonth = Number.isInteger(year) && Number.isInteger(month);
      const from = Number.isFinite(Number(since)) ? Number(since) : (legacyMonth ? -Infinity : Date.now() - 30 * 86_400_000);
      const to = Number.isFinite(Number(until)) ? Number(until) : (legacyMonth ? Infinity : Date.now());
      let months;
      if (legacyMonth) months = [[year, month]];
      else {
        const archiveList = await client.json(`/pub/player/${u(username)}/games/archives`);
        months = (Array.isArray(archiveList?.archives) ? archiveList.archives : [])
          .map((url) => /\/games\/(\d{4})\/(\d{2})$/.exec(String(url)))
          .filter(Boolean)
          .map((m) => [Number(m[1]), Number(m[2])])
          .filter(([y, m]) => Date.UTC(y, m, 1) > from && Date.UTC(y, m - 1, 1) <= to)
          .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      }
      const out = [];
      for (const [y, m] of months) {
        const mm = String(m).padStart(2, '0');
        const data = await client.json(`/pub/player/${u(username)}/games/${y}/${mm}`);
        for (const g of Array.isArray(data?.games) ? data.games : []) {
          const playedAt = (g.end_time ?? 0) * 1000;
          if (playedAt < from || playedAt > to) continue;
          const id = gameIdFromUrl(g.url);
          const parsed = parseResult(g.white?.result, g.black?.result);
          if (!id || !parsed) continue;
          const cat = CATEGORIES.includes(g.time_class) ? g.time_class : null;
          out.push({ externalId: id, white: g.white?.username, black: g.black?.username, result: parsed.result, status: parsed.status, playedAt, rated: !!g.rated, category: cat, url: g.url });
        }
      }
      return out;
    },

    /** Participants + parties d'un tournoi Chess.com (id = fin de l'URL du tournoi). */
    async fetchTournament(id) {
      const t = await client.json(`/pub/tournament/${encodeURIComponent(id)}`);
      const players = (t.players ?? []).map((p) => p.username).filter(Boolean);
      const finished = t.status === 'finished';
      const games = [];
      const standingPoints = new Map();
      if (finished || (t.rounds ?? []).length) {
        for (let r = 1; r <= (t.rounds ?? []).length; r++) {
          const round = await client.json(`/pub/tournament/${encodeURIComponent(id)}/${r}`);
          for (let gi = 1; gi <= (round.groups ?? []).length; gi++) {
            const grp = await client.json(`/pub/tournament/${encodeURIComponent(id)}/${r}/${gi}`);
            for (const g of grp.games ?? []) {
              const gid = gameIdFromUrl(g.url);
              const parsed = parseResult(g.white?.result, g.black?.result);
              if (!gid || !parsed) continue;
              games.push({ externalId: gid, round: r, white: g.white?.username, black: g.black?.username, result: parsed.result, status: parsed.status, playedAt: (g.end_time ?? 0) * 1000, url: g.url });
            }
            for (const p of grp.players ?? []) if (p.username) standingPoints.set(p.username, p.points ?? 0);
          }
        }
      }
      return { state: finished ? 'finished' : t.status === 'in_progress' ? 'started' : 'created', players, games, standings: null, name: t.name };
    },
  };
}

export function gameIdFromUrl(url) {
  if (!url) return null;
  const m = /\/(\d+)(?:\?.*)?$/.exec(String(url));
  return m ? m[1] : null;
}

/**
 * Résultat PubAPI -> '1-0' | '0-1' | '1/2-1/2'. Chess.com attribue toujours « win » au vainqueur ;
 * toute autre combinaison non reconnue renvoie null (on n'invente pas un résultat).
 * Une partie abandonnée (« abandoned ») est renvoyée « pending » : à confirmer.
 */
export function parseResult(w, b) {
  if (w === 'win') return { result: '1-0', status: b === 'abandoned' ? 'pending' : 'confirmed' };
  if (b === 'win') return { result: '0-1', status: w === 'abandoned' ? 'pending' : 'confirmed' };
  if (DRAW_CODES.has(w) && DRAW_CODES.has(b)) return { result: '1/2-1/2', status: 'confirmed' };
  return null;
}
