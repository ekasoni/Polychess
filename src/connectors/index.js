import { createPlatformClient } from '../http-client.js';
import { createChesscomConnector } from './chesscom.js';
import { createLichessConnector } from './lichess.js';

export function createConnectors(config, { fetchImpl, now } = {}) {
  const common = { fetchImpl, now, userAgent: config.userAgent, gapMs: config.sync.requestGapMs };
  return {
    chesscom: createChesscomConnector(createPlatformClient({ platform: 'chesscom', baseUrl: 'https://api.chess.com', ...common, rateLimitPauseMs: 60_000 })),
    lichess: createLichessConnector(createPlatformClient({ platform: 'lichess', baseUrl: 'https://lichess.org', ...common, rateLimitPauseMs: 60_000 }), { token: config.lichessToken }),
  };
}
