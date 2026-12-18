// Accès base de données pour les Edge Functions (client supabase-js avec la clé service_role).
// Même interface que le « store » utilisé par les tests (voir test/functions/pg-store.js).
function fail(error) {
  const e = new Error(error.message);
  e.hint = error.hint; e.code = error.code; e.details = error.details;
  throw e;
}

export function createSupabaseStore(client) {
  const one = async (q) => { const { data, error } = await q; if (error) fail(error); return data; };
  return {
    async rpc(name, args = {}) { const { data, error } = await client.rpc(name, args); if (error) fail(error); return data; },
    getAccount: (id) => one(client.from('external_accounts').select('id,player_id,platform,username,status,last_checked_at,external_uid,verified_at').eq('id', id).maybeSingle()),
    getAccountsOfPlayer: (playerId) => one(client.from('external_accounts').select('id,player_id,platform,username,status,last_checked_at').eq('player_id', playerId).neq('status', 'revoked')),
    getTournament: (id) => one(client.from('tournaments').select('*').eq('id', id).maybeSingle()),
    getPlayerByUser: (userId) => one(client.from('players').select('id,display_name,status').eq('user_id', userId).maybeSingle()),
    async lastGameAt(platform, username) {
      const u = String(username).replace(/[^A-Za-z0-9_-]/g, '');
      const rows = await one(client.from('external_games').select('played_at').eq('platform', platform).or(`white.ilike.${u},black.ilike.${u}`).order('played_at', { ascending: false }).limit(1));
      return rows?.[0]?.played_at ? Date.parse(rows[0].played_at) : null;
    },
    async getSettings() {
      const rows = await one(client.from('app_settings').select('key,value'));
      return Object.fromEntries((rows ?? []).map((r) => [r.key, r.value]));
    },
    pendingAnnouncements: () => one(client.from('notifications').select('id,title,body').eq('announce', true).is('announced_at', null).order('id').limit(20)),
    async markAnnounced(ids) { if (ids.length) await one(client.from('notifications').update({ announced_at: new Date().toISOString() }).in('id', ids)); },
    async isAdmin(userId) { const r = await one(client.from('admins').select('user_id').eq('user_id', userId).maybeSingle()); return !!r; },
  };
}
