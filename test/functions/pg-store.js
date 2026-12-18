// « Store » de test : même interface que _shared/store.js, mais branché sur PGlite (Postgres réel)
// et exécuté avec le rôle service_role, comme les Edge Functions en production.
import { as } from '../sql/harness.js';

const prim = (v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v);

export function createPgStore(db) {
  const q = (sql, params) => as(db, 'service', sql, params).then((r) => r.rows);
  const store = {
    async rpc(name, args = {}) {
      const keys = Object.keys(args);
      const call = `${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')})`;
      try {
        const rows = await q(`select to_jsonb(f) as r from ${call} f`, keys.map((k) => prim(args[k])));
        return name === 'claim_job' ? rows.map((r) => r.r) : rows[0]?.r ?? null;
      } catch (e) { throw e; }
    },
    getAccount: async (id) => (await q(`select id, player_id, platform, username, status, last_checked_at, external_uid, verified_at from external_accounts where id=$1`, [id]))[0] ?? null,
    getAccountsOfPlayer: (pid) => q(`select id, player_id, platform, username, status, last_checked_at from external_accounts where player_id=$1 and status<>'revoked'`, [pid]),
    getTournament: async (id) => (await q(`select * from tournaments where id=$1`, [id]))[0] ?? null,
    getPlayerByUser: async (uid) => (await q(`select id, display_name, status from players where user_id=$1`, [uid]))[0] ?? null,
    lastGameAt: async (platform, user) => { const r = (await q(`select max(played_at) m from external_games where platform=$1 and (lower(white)=lower($2) or lower(black)=lower($2))`, [platform, user]))[0]; return r?.m ? Date.parse(r.m) : null; },
    getSettings: async () => Object.fromEntries((await q(`select key, value from app_settings`)).map((r) => [r.key, r.value])),
    pendingAnnouncements: () => q(`select id, title, body from notifications where announce and announced_at is null order by id limit 20`),
    markAnnounced: async (ids) => { await q(`update notifications set announced_at = now() where id = any($1::bigint[])`, [`{${ids.join(',')}}`]); },
    isAdmin: async (uid) => (await q(`select 1 from admins where user_id=$1`, [uid])).length > 0,
  };
  return store;
}
