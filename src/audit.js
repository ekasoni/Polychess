import { json } from './util.js';

/** Journal d'audit : auteur, date, motif et valeurs avant/après pour toute intervention critique. */
export function makeAudit(ctx) {
  const ins = ctx.db.prepare('INSERT INTO audit_logs (actor, action, entity, entity_id, reason, before, after, created_at) VALUES (?,?,?,?,?,?,?,?)');
  return function audit(actor, action, entity, entityId, { reason = null, before = null, after = null } = {}) {
    ins.run(actor, action, entity, entityId == null ? null : String(entityId), reason, before == null ? null : json(before), after == null ? null : json(after), ctx.now());
  };
}
