// API « administrateur » : actions qui nécessitent un accès réseau (création d'un tournoi Lichess, renommage de compte, diagnostic).
// L'appelant doit être connecté ET figurer dans la table admins.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { adminAction, toAppError } from '../_shared/actions.js';
import { createConnectors } from '../_shared/connectors.js';
import { createSupabaseStore } from '../_shared/store.js';
import { CORS, json } from '../_shared/http.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return json({ error: { code: 'requete_invalide', message: 'Méthode non autorisée.' } }, 405);
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const client = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: u, error: authError } = await client.auth.getUser(token);
  if (authError || !u?.user) return json({ error: { code: 'non_authentifie', message: 'Connectez-vous pour continuer.' } }, 401);
  const store = createSupabaseStore(client);
  if (!(await store.isAdmin(u.user.id))) return json({ error: { code: 'interdit', message: 'Action réservée aux administrateurs.' } }, 403);
  let body: any;
  try { body = await req.json(); } catch { return json({ error: { code: 'requete_invalide', message: 'Corps de requête invalide.' } }, 400); }
  try {
    const { action, ...params } = body ?? {};
    const connectors = createConnectors({ userAgent: Deno.env.get('USER_AGENT') ?? undefined, lichessToken: Deno.env.get('LICHESS_TOKEN') ?? null });
    const result = await adminAction({ action, params, actor: `admin:${u.user.email ?? u.user.id}` }, { store, connectors });
    return json({ data: result });
  } catch (e) {
    const err = toAppError(e);
    if (err.status >= 500) console.error('admin-api', e);
    return json({ error: { code: err.code, message: err.message } }, err.status);
  }
});
