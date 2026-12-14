import { HOUR, DAY } from './util.js';

const num = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));

export function loadConfig(env = process.env) {
  return {
    port: num(env.PORT, 3000),
    dbPath: env.DB_PATH || 'data/polychess.db',
    adminToken: env.ADMIN_TOKEN || null, // sinon généré au premier démarrage (data/admin-token.txt)
    userAgent: env.USER_AGENT || 'PolyChess/1.1 (configure USER_AGENT with a website URL or contact)',
    lichessToken: env.LICHESS_TOKEN || null, // optionnel : création de tournois Arena
    discordWebhook: env.DISCORD_WEBHOOK_URL || null, // optionnel : annonces
    enableScheduler: env.DISABLE_SCHEDULER !== '1',
    demoBanner: env.DEMO_MODE === '1',

    sync: {
      accountEveryMs: num(env.SYNC_ACCOUNT_HOURS, 6) * HOUR, // profils + Elo + stats (même appel API)
      gamesEveryMs: num(env.SYNC_GAMES_HOURS, 12) * HOUR,
      gamesInitialBackfillMs: num(env.SYNC_GAMES_BACKFILL_DAYS, 30) * DAY,
      gamesOverlapMs: num(env.SYNC_GAMES_OVERLAP_HOURS, 48) * HOUR,
      staleAfterMs: num(env.STALE_AFTER_HOURS, 48) * HOUR,
      maxAttempts: num(env.SYNC_MAX_ATTEMPTS, 6),
      backoffBaseMs: num(env.SYNC_BACKOFF_SECONDS, 60) * 1000,
      backoffMaxMs: 6 * HOUR,
      requestGapMs: num(env.REQUEST_GAP_MS, 400),
      suspiciousJump: num(env.SUSPICIOUS_RATING_JUMP, 300),
      tickMs: 2000,
    },

    elo: {
      startRating: num(env.ELO_START, 1500),
      kProvisional: num(env.ELO_K_PROVISIONAL, 40),
      kStandard: num(env.ELO_K_STANDARD, 20),
      provisionalGames: num(env.ELO_PROVISIONAL_GAMES, 30),
    },

    awards: {
      minRankedGames: num(env.MVP_MIN_GAMES, 30), // proposition initiale du cahier des charges (à tester)
      baselineWithinMs: 3 * DAY, // le point de départ du mois doit être connu dans les 3 premiers jours
      weightPeak: 0.4,
      weightFinal: 0.6,
    },

    tournaments: {
      collectRetryMs: 15 * 60_000,
      collectGiveUpMs: 48 * HOUR,
      lichessClocks: { bullet: [1, 0], blitz: [3, 0], rapid: [10, 0] }, // [minutes, incrément s]
    },
  };
}
