import { createPlatformClient } from './http-client.js';
import { createChesscomConnector } from './chesscom.js';
import { createLichessConnector } from './lichess.js';

/** Horloges des arènes Lichess créées automatiquement : [minutes, incrément en secondes]. */
export const LICHESS_CLOCKS = { bullet: [1, 0], blitz: [3, 2], rapid: [10, 0] };

export function createConnectors({ userAgent, lichessToken = null, gapMs = 400, fetchImpl, now } = {}) {
  const common = { fetchImpl, now, userAgent: userAgent || 'PolyChess/2.0 (club d\'échecs)', gapMs };
  return {
    chesscom: createChesscomConnector(createPlatformClient({ platform: 'chesscom', baseUrl: 'https://api.chess.com', ...common })),
    lichess: createLichessConnector(createPlatformClient({ platform: 'lichess', baseUrl: 'https://lichess.org', ...common, gapMs: Math.max(gapMs, 1200), rateLimitPauseMs: 300_000 }), { token: lichessToken }),
  };
}
