// Traitement des tâches de la file (sync_account, sync_games, collect_tournament, compute_awards, announce).
// Pur de toute dépendance Deno / Supabase : le « store » (accès base) et les connecteurs sont injectés,
// ce qui permet de tester ce code contre une vraie base Postgres avec de faux connecteurs.
import { ExternalBadData, ExternalForbidden, ExternalNotFound, ExternalRateLimit, ExternalUnavailable } from './errors.js';
import { computeAwards } from './awards.js';
import { monthRange } from './util.js';

const publicProfile = (p, withProof = false) => ({ uid: p.uid, username: p.username, status: p.status, ...(withProof ? { proofText: String(p.proofText ?? '').slice(0, 2000) } : {}) });

/** Lit le profil public d'un compte ; null si le compte n'existe pas (404). */
export async function readProfile(connectors, platform, username) {
  try { return await connectors[platform].fetchProfile(username); }
  catch (e) { if (e instanceof ExternalNotFound) return null; throw e; }
}

/** Profil -> Elo -> enregistrement. Retourne un résumé (jamais d'exception pour un compte introuvable ou fermé). */
export async function syncAccount(accountId, { store, connectors, knownProfile = null }) {
  const acc = await store.getAccount(accountId);
  if (!acc || acc.status === 'revoked') return { skipped: true };
  const conn = connectors[acc.platform];
  const profile = knownProfile ?? await readProfile(connectors, acc.platform, acc.username);
  const check = await store.rpc('account_profile_check', { p_account: acc.id, p_profile: profile ? publicProfile(profile) : null });
  if (check !== 'ok') return { check };
  const ratings = await conn.fetchRatings(acc.username, profile);
  await store.rpc('account_save_ratings', { p_account: acc.id, p_uid: profile.uid, p_ratings: ratings });
  return { synced: true, categories: Object.keys(ratings) };
}

/** Parties récentes hors tournois (jamais importées deux fois : contrainte d'unicité en base). */
export async function syncGames(accountId, { store, connectors, now = Date.now }) {
  const acc = await store.getAccount(accountId);
  if (!acc || acc.status !== 'verified') return { skipped: true };
  const conn = connectors[acc.platform];
  let games = [];
  if (acc.platform === 'lichess') {
    const last = await store.lastGameAt('lichess', acc.username);
    games = await conn.fetchRecentGames(acc.username, { since: last ? last + 1 : now() - 7 * 86_400_000, max: 100 });
  } else {
    const d = new Date(now());
    const months = [{ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 }];
    if (d.getUTCDate() <= 2) { const p = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)); months.unshift({ year: p.getUTCFullYear(), month: p.getUTCMonth() + 1 }); }
    for (const m of months) games.push(...await conn.fetchRecentGames(acc.username, m));
  }
  games = games.filter((g) => g.status === 'confirmed').slice(-300);
  const out = games.length ? await store.rpc('save_external_games', { p_account: acc.id, p_games: games }) : { read: 0, added: 0 };
  return out;
}

export async function collectTournament(tournamentId, jobId, { store, connectors }) {
  const t = await store.getTournament(tournamentId);
  if (!t || !t.external_id) return { skipped: true };
  const data = await connectors[t.platform].fetchTournament(t.external_id, t.format);
  return store.rpc('tournament_collect_apply', { p_id: t.id, p_data: data, p_job: jobId });
}

export async function runAwards(month, { store }) {
  if (!monthRange(month)) throw new ExternalBadData('Mois invalide pour le calcul des récompenses');
  const [inputs, settings] = await Promise.all([store.rpc('awards_inputs', { p_month: month }), store.getSettings()]);
  const weights = {
    weightPeak: Number(settings.mvp_weight_peak ?? 0.4), weightFinal: Number(settings.mvp_weight_final ?? 0.6), minRankedGames: Number(settings.mvp_min_games ?? 30),
  };
  const { awards, excluded } = computeAwards(inputs, weights);
  await store.rpc('save_awards', { p_month: month, p_awards: awards, p_excluded: excluded.length, p_actor: 'système' });
  return { month, awards: awards.length, excluded: excluded.length };
}

/** Relaie les annonces (nouveau tournoi, classements…) sur Discord si un webhook est configuré. */
export async function announce({ store, discordWebhook, fetchImpl = globalThis.fetch }) {
  const items = await store.pendingAnnouncements();
  if (!items.length) return { sent: 0 };
  if (!discordWebhook) { await store.markAnnounced(items.map((i) => i.id)); return { sent: 0, skipped: items.length }; }
  const sent = [];
  for (const i of items) {
    const res = await fetchImpl(discordWebhook, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: `**${i.title}**${i.body ? `\n${i.body}` : ''}`.slice(0, 1900) }), signal: AbortSignal.timeout(10_000) });
    if (res.status === 429) throw new ExternalRateLimit('Discord : limite atteinte', { platform: 'discord', status: 429, retryAfterMs: 30_000 });
    if (!res.ok) throw new ExternalUnavailable(`Discord : erreur ${res.status}`, { platform: 'discord', status: res.status });
    sent.push(i.id);
  }
  await store.markAnnounced(sent);
  return { sent: sent.length };
}

export async function processJob(job, deps) {
  switch (job.type) {
    case 'sync_account': return syncAccount(job.account_id, deps);
    case 'sync_games': return syncGames(job.account_id, deps);
    case 'collect_tournament': return collectTournament(job.tournament_id, job.id, deps);
    case 'compute_awards': return runAwards(job.payload?.month, deps);
    case 'announce': return announce(deps);
    default: throw new ExternalBadData(`Type de tâche inconnu : ${job.type}`);
  }
}

/** Traduit une exception en échec de tâche (type, message, code HTTP, délai imposé). */
export function classifyError(e) {
  if (e instanceof ExternalRateLimit) return { kind: 'rate_limit', message: e.message, http: 429, retryAfterMs: e.retryAfterMs };
  if (e instanceof ExternalNotFound) return { kind: 'not_found', message: e.message, http: 404 };
  if (e instanceof ExternalForbidden) return { kind: 'forbidden', message: e.message, http: e.httpStatus ?? 403 };
  if (e instanceof ExternalUnavailable) return { kind: 'unavailable', message: e.message, http: e.httpStatus ?? null };
  if (e instanceof ExternalBadData) return { kind: 'bad_data', message: e.message, http: e.httpStatus ?? null };
  return { kind: 'other', message: String(e?.message ?? e).slice(0, 500), http: null };
}

/** Boucle du worker : réserve et traite des tâches jusqu'à épuisement ou fin du budget de temps. */
export async function runWorker({ store, connectors, discordWebhook = null, budgetMs = 90_000, maxJobs = 200, now = Date.now, fetchImpl }) {
  const started = now();
  const stats = { processed: 0, failed: 0, done: 0 };
  const deps = { store, connectors, discordWebhook, now, fetchImpl };
  while (stats.processed < maxJobs && now() - started < budgetMs) {
    const job = await store.rpc('claim_job', {});
    const j = Array.isArray(job) ? job[0] : job;
    if (!j || j.id == null) break;
    stats.processed++;
    const t0 = now();
    try {
      await processJob(j, deps);
      await store.rpc('complete_job', { p_job: j.id, p_ms: now() - t0 });
      stats.done++;
    } catch (e) {
      const c = classifyError(e);
      stats.failed++;
      try { await store.rpc('fail_job', { p_job: j.id, p_kind: c.kind, p_message: c.message, p_http: c.http, p_retry_after_ms: c.retryAfterMs ?? null, p_ms: now() - t0 }); }
      catch (e2) { console.error('fail_job a échoué', e2?.message); }
    }
  }
  return stats;
}
