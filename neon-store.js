// Accès serveur à Neon Data API. Chaque appel conserve le JWT du membre.
// PostgreSQL applique ainsi les mêmes politiques RLS que dans le navigateur.
const DATA_API = String(process.env.NEON_DATA_API_URL || '').replace(/\/$/, '');
const RPC_ALIASES = {
  account_link_precheck: 'api_account_link_precheck',
  account_link: 'api_account_link',
  account_profile_check: 'api_account_profile_check',
  account_save_ratings: 'api_account_save_ratings',
  register_tournament_for: 'api_register_tournament_for',
  tournament_set_external: 'api_tournament_set_external',
  account_rename: 'api_account_rename',
};

export function createNeonStore(token) {
  if (!DATA_API) throw new Error('NEON_DATA_API_URL n’est pas configurée.');
  const authHeader = token || '';

  async function request(path, { method = 'GET', body, prefer } = {}) {
    const headers = {
      Authorization: authHeader,
      'Accept-Profile': 'public',
      'Content-Profile': 'public',
      Accept: 'application/json',
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (prefer) headers.Prefer = prefer;
    const response = await fetch(`${DATA_API}/${path}`, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const raw = await response.text();
    let data = null;
    try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
    if (!response.ok) {
      const error = new Error(data?.message || data?.details || 'Erreur Neon Data API.');
      error.code = data?.code || String(response.status);
      error.hint = data?.hint;
      error.status = response.status;
      error.details = data?.details;
      throw error;
    }
    return data;
  }

  const rows = async (table, params) => {
    const query = new URLSearchParams(params);
    return request(`${table}?${query.toString()}`);
  };
  const first = async (table, params) => (await rows(table, { ...params, limit: '1' }))[0] ?? null;

  return {
    rpc(name, args = {}) {
      if (!/^[a-z_][a-z0-9_]*$/i.test(name)) throw new Error('Nom de fonction SQL invalide.');
      return request(`rpc/${RPC_ALIASES[name] || name}`, { method: 'POST', body: args });
    },
    getAccount: (id) => first('external_accounts', {
      select: 'id,player_id,platform,username,status,last_checked_at,verified_at',
      id: `eq.${Number(id)}`,
    }),
    getAccountsOfPlayer: (playerId) => rows('external_accounts', {
      select: 'id,player_id,platform,username,status,last_checked_at',
      player_id: `eq.${playerId}`, status: 'neq.revoked',
    }),
    getTournament: (id) => first('tournaments', { select: '*', id: `eq.${Number(id)}` }),
    getPlayerByUser: (userId) => first('players', {
      select: 'id,display_name,status,user_id', user_id: `eq.${userId}`,
    }),
    async lastGameAt(platform, username) {
      const safe = String(username).replace(/[^A-Za-z0-9_-]/g, '');
      const result = await rows('external_games', {
        select: 'played_at', platform: `eq.${platform}`,
        or: `(white.ilike.${safe},black.ilike.${safe})`,
        order: 'played_at.desc.nullslast', limit: '1',
      });
      return result?.[0]?.played_at ? Date.parse(result[0].played_at) : null;
    },
    async getSettings() {
      const result = await rows('app_settings', { select: 'key,value' });
      return Object.fromEntries((result ?? []).map((item) => [item.key, item.value]));
    },
    pendingAnnouncements: () => rows('notifications', {
      select: 'id,title,body', announce: 'eq.true', announced_at: 'is.null',
      order: 'id.asc', limit: '20',
    }),
    async markAnnounced(ids) {
      if (!ids.length) return;
      const query = new URLSearchParams({ id: `in.(${ids.join(',')})` });
      await request(`notifications?${query.toString()}`, {
        method: 'PATCH', body: { announced_at: new Date().toISOString() },
        prefer: 'return=minimal',
      });
    },
    async isAdmin() {
      return (await this.rpc('is_admin', {})) === true;
    },
  };
}
