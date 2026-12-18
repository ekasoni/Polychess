// API « joueur » : opérations qui nécessitent d'interroger Chess.com / Lichess pour le compte du joueur connecté.
// Actions : link, verify, sync, register. Le JWT de l'utilisateur est vérifié ici (verify_jwt = true côté plateforme).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { playerAction, toAppError } from '../_shared/actions.js';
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
  let body: any;
  try { body = await req.json(); } catch { return json({ error: { code: 'requete_invalide', message: 'Corps de requête invalide.' } }, 400); }
  try {
    const { action, ...params } = body ?? {};
    const connectors = createConnectors({ userAgent: Deno.env.get('USER_AGENT') ?? undefined, lichessToken: Deno.env.get('LICHESS_TOKEN') ?? null });
    const result = await playerAction({ action, params, userId: u.user.id }, { store: createSupabaseStore(client), connectors });
    return json({ data: result });
  } catch (e) {
    const err = toAppError(e);
    if (err.status >= 500) console.error('player-api', e);
    return json({ error: { code: err.code, message: err.message } }, err.status);
  }
});
