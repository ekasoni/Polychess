import { ExternalBadData, ExternalForbidden, ExternalNotFound, ExternalRateLimit, ExternalUnavailable } from './errors.js';
import { sleep } from './util.js';

/**
 * Client HTTP par plateforme. Toutes les requêtes d'une plateforme passent par une seule file :
 * jamais de requêtes parallèles (Chess.com renvoie des 429 ; Lichess impose l'usage séquentiel).
 * Après un 429, le client refuse toute requête jusqu'à la fin du délai (Lichess : 1 minute minimum).
 */
export function createPlatformClient({ platform, baseUrl, fetchImpl = globalThis.fetch, userAgent, now = Date.now, gapMs = 400, rateLimitPauseMs = 60_000, timeoutMs = 15_000, defaultHeaders = {} }) {
  let chain = Promise.resolve();
  let blockedUntil = 0;
  let lastEnd = 0;

  async function doRequest(path, { accept = 'application/json', method = 'GET', headers = {}, body } = {}) {
    if (now() < blockedUntil) {
      throw new ExternalRateLimit(`${platform} : pause après limite de requêtes`, { platform, status: 429, retryAfterMs: blockedUntil - now() });
    }
    const wait = lastEnd + gapMs - now();
    if (wait > 0) await sleep(wait);
    let res;
    try {
      res = await fetchImpl(baseUrl + path, {
        method,
        body,
        headers: { 'User-Agent': userAgent, Accept: accept, ...defaultHeaders, ...headers },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      lastEnd = now();
      throw new ExternalUnavailable(`${platform} injoignable : ${e.message}`, { platform });
    }
    lastEnd = now();
    if (res.status === 429) {
      const ra = Number(res.headers?.get?.('retry-after'));
      const pause = Math.max(rateLimitPauseMs, Number.isFinite(ra) ? ra * 1000 : 0);
      blockedUntil = now() + pause;
      throw new ExternalRateLimit(`${platform} : limite de requêtes atteinte (429)`, { platform, status: 429, retryAfterMs: pause });
    }
    if (res.status === 404 || res.status === 410) throw new ExternalNotFound(`${platform} : ressource introuvable (${path})`, { platform, status: res.status });
    if (res.status === 401 || res.status === 403) throw new ExternalForbidden(`${platform} : accès refusé (${res.status})`, { platform, status: res.status });
    if (res.status >= 500) throw new ExternalUnavailable(`${platform} : erreur serveur ${res.status}`, { platform, status: res.status });
    if (!res.ok) throw new ExternalBadData(`${platform} : réponse inattendue ${res.status}`, { platform, status: res.status });
    return res;
  }

  const enqueue = (fn) => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => {});
    return run;
  };

  return {
    platform,
    json: (path, opts) => enqueue(async () => {
      const res = await doRequest(path, opts);
      try { return await res.json(); } catch { throw new ExternalBadData(`${platform} : JSON invalide (${path})`, { platform }); }
    }),
    ndjson: (path, opts = {}) => enqueue(async () => {
      const res = await doRequest(path, { accept: 'application/x-ndjson', ...opts });
      const text = await res.text();
      const out = [];
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        try { out.push(JSON.parse(line)); } catch { throw new ExternalBadData(`${platform} : ligne NDJSON invalide`, { platform }); }
      }
      return out;
    }),
    blockedUntil: () => blockedUntil,
  };
}
