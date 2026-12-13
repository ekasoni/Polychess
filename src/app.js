import { makeAudit } from './audit.js';
import { makeNotify } from './notify.js';
import { makeRatings } from './ratings.js';
import { makeSync } from './sync.js';
import { makePlayers } from './players.js';
import { makeTournaments } from './tournaments.js';
import { makeAwards } from './awards.js';

/** Assemble les services autour d'un contexte commun (injectable : horloge, fetch, connecteurs, base). */
export function createApp({ config, db, connectors, now = Date.now, fetchImpl = globalThis.fetch }) {
  const ctx = { config, db, connectors, now, fetchImpl };
  ctx.audit = makeAudit(ctx);
  ctx.notify = makeNotify(ctx);
  ctx.ratings = makeRatings(ctx);
  ctx.sync = makeSync(ctx);
  ctx.anomaly = ctx.sync.anomaly;
  ctx.players = makePlayers(ctx);
  ctx.tournaments = makeTournaments(ctx);
  ctx.awards = makeAwards(ctx);
  return ctx;
}
