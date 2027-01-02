import { ExternalBadData } from './errors.js';
import { CATEGORIES } from './util.js';

/*
 * Chess.com PubAPI — lecture seule, données publiques, cache possible jusqu'à 12 h.
 * Impossible de créer ou d'administrer un tournoi : le connecteur ne le simule pas.
 */
const DRAW_CODES = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);

export function createChesscomConnector(client) {
  const u = (name) => encodeURIComponent(String(name).toLowerCase());
  return {
    platform: 'chesscom',
    capabilities: { createTournament: false, readTournament: true, listClubTournaments: false },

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

    async fetchRecentGames(username, { since = 0, max = 300, maxMonths = 12 } = {}) {
      // Chess.com expose les archives par mois. On parcourt les plus récentes d'abord,
      // puis on s'arrête dès que l'on atteint la dernière partie déjà importée.
      const archiveData = await client.json(`/pub/player/${u(username)}/games/archives`);
      const archives = (Array.isArray(archiveData?.archives) ? archiveData.archives : [])
        .map((url) => {
          const match = /\\/games\\/(\\d{4})\\/(\\d{2})\\/?$/.exec(String(url));
          return match ? { year: Number(match[1]), month: Number(match[2]) } : null;
        })
        .filter(Boolean)
        .sort((a, b) => b.year - a.year || b.month - a.month)
        .slice(0, Math.max(1, Math.min(24, maxMonths)));
      const out = [];
      for (const { year, month } of archives) {
        const monthEnd = Date.UTC(month === 12 ? year + 1 : year, month === 12 ? 0 : month, 1);
        if (since && monthEnd <= since) break;
        const mm = String(month).padStart(2, '0');
        const data = await client.json(`/pub/player/${u(username)}/games/${year}/${mm}`);
        for (const g of (Array.isArray(data?.games) ? data.games : [])) {
          const id = gameIdFromUrl(g.url);
          const parsed = parseResult(g.white?.result, g.black?.result);
          const playedAt = (g.end_time ?? 0) * 1000;
          if (!id || !parsed || playedAt <= since) continue;
          const cat = CATEGORIES.includes(g.time_class) ? g.time_class : null;
          out.push({ externalId: id, white: g.white?.username, black: g.black?.username, result: parsed.result, status: parsed.status, playedAt, rated: !!g.rated, category: cat, url: g.url });
        }
        if (out.length >= max) break;
      }
      return out.sort((a, b) => a.playedAt - b.playedAt).slice(-max);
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
