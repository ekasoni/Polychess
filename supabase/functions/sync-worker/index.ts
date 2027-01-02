// Worker de synchronisation : traite la file sync_jobs (appelé chaque minute par pg_cron via pg_net).
// Authentification : secret partagé conservé dans Supabase Vault, validé via RPC service_role.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { runWorker } from '../_shared/worker.js';
import { createConnectors } from '../_shared/connectors.js';
import { createSupabaseStore } from '../_shared/store.js';
import { CORS, json } from '../_shared/http.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  const secret = req.headers.get('x-worker-secret') ?? '';
  if (!secret) return json({ error: 'interdit' }, 403);
  const client = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: authorized, error: authError } = await client.rpc('worker_authorize', { p_secret: secret });
  if (authError || authorized !== true) { console.error('worker authorization failed', authError?.message ?? null, authorized); return json({ error: 'interdit' }, 403); }
  const connectors = createConnectors({ userAgent: Deno.env.get('USER_AGENT') ?? undefined, lichessToken: Deno.env.get('LICHESS_TOKEN') ?? null });
  try {
    const stats = await runWorker({ store: createSupabaseStore(client), connectors, discordWebhook: Deno.env.get('DISCORD_WEBHOOK_URL') ?? null, budgetMs: 100_000 });
    return json(stats);
  } catch (e) {
    console.error('sync-worker', e);
    return json({ error: String((e as Error).message) }, 500);
  }
});
