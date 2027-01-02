// Couche d'accès aux données : client Supabase, authentification, appels RPC / Edge Functions, images.
//
// Conventions
//  - Aucune requête « embarquée » PostgREST (players(...)) : on fait des requêtes simples et on assemble côté client.
//  - Les erreurs sont toujours des ApiError avec un message français affichable tel quel.
//  - Les images sont stockées dans le bucket public « media » ; la base garde le CHEMIN (ex. « news/abc.webp »)
//    ou une URL http(s) complète (données migrées) ; mediaUrl() produit l'URL à afficher.
import { SUPABASE_URL, SUPABASE_ANON_KEY, MEDIA_PUBLIC_BASE } from '../config.js';

// Initialisation paresseuse : l'import du module ne doit pas exiger `window`
// (les tests Node importent ui.js/chess-board.js sans navigateur).
let _db = null;
export const db = new Proxy({}, {
  get(_target, prop) {
    if (!_db) {
      _db = globalThis.window?.supabase?.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      });
      if (!_db) throw new Error('Supabase n’est pas chargé dans le navigateur.');
      _db.auth.onAuthStateChange((evt) => { if (['SIGNED_IN', 'SIGNED_OUT', 'USER_UPDATED', 'TOKEN_REFRESHED'].includes(evt)) setTimeout(refreshState, 0); });
    }
    const value = _db[prop];
    return typeof value === 'function' ? value.bind(_db) : value;
  },
});

export class ApiError extends Error {
  constructor(message, code = 'erreur', status = null) { super(message); this.code = code; this.status = status; }
}

const PG_MESSAGES = {
  '23505': 'Cet élément existe déjà.',
  '23503': 'Cet élément est lié à d\'autres données : opération impossible.',
  '23514': 'Une valeur saisie n\'est pas valide.',
  '23502': 'Un champ obligatoire est manquant.',
  '22P02': 'Une valeur saisie n\'est pas valide.',
  '42501': 'Accès refusé : vous n\'avez pas les droits pour cette action.',
  'PGRST301': 'Votre session a expiré. Reconnectez-vous.',
  'PGRST116': 'Élément introuvable.',
  // Module interclubs : migration pas encore appliquée sur le projet de production.
  'PGRST202': 'Le module Interclubs n’est pas encore activé sur le serveur. L’administrateur doit appliquer la migration « 20270102000002_interclubs.sql » dans Supabase (SQL Editor du projet PolyChess), puis réessayer.',
  'PGRST205': 'Le module Interclubs n’est pas encore activé sur le serveur. L’administrateur doit appliquer la migration « 20270102000002_interclubs.sql » dans Supabase (SQL Editor du projet PolyChess), puis réessayer.',
};
export function toApiError(e) {
  if (e instanceof ApiError) return e;
  const code = e?.code ?? '';
  // Messages métier (private.fail) : français, code applicatif dans « hint ».
  if (code === 'P0001' && e.message) return new ApiError(e.message, e.hint || 'refuse', 400);
  if (code === 'PGRST202' || code === 'PGRST205') return new ApiError(PG_MESSAGES[code], code, e.status ?? null);
  if (PG_MESSAGES[code]) return new ApiError(PG_MESSAGES[code], code, e.status ?? null);
  if (/Failed to fetch|NetworkError|Load failed/i.test(e?.message ?? '')) return new ApiError('Connexion impossible. Vérifiez votre réseau et réessayez.', 'reseau');
  if (/JWT|expired/i.test(e?.message ?? '')) return new ApiError('Votre session a expiré. Reconnectez-vous.', 'session');
  return new ApiError(e?.message && /[éèàç]/.test(e.message) ? e.message : 'Une erreur est survenue. Réessayez.', code || 'erreur', e?.status ?? null);
}

/** Exécute une requête supabase-js et retourne data (ou lève une ApiError). */
export async function q(builder) {
  const { data, error } = await builder;
  if (error) throw toApiError(error);
  return data;
}
/** Idem, avec le total (requête select(..., { count: 'exact' })). */
export async function qc(builder) {
  const { data, error, count } = await builder;
  if (error) throw toApiError(error);
  return { data, count };
}
export const rpc = (name, args = {}) => q(db.rpc(name, args));

/** Appelle une Edge Function (player-api, admin-api) avec le jeton de l'utilisateur. */
export async function fn(name, body) {
  const { data: { session } } = await db.auth.getSession();
  if (!session) throw new ApiError('Connectez-vous pour continuer.', 'non_authentifie', 401);
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}`, apikey: SUPABASE_ANON_KEY },
      body: JSON.stringify(body),
    });
  } catch (e) { throw toApiError(e); }
  let payload = null;
  try { payload = await res.json(); } catch { /* corps vide */ }
  if (!res.ok || payload?.error) throw new ApiError(payload?.error?.message ?? 'Le service est momentanément indisponible.', payload?.error?.code ?? 'erreur', res.status);
  return payload?.data;
}

// ------------------------------------------------------------------ état d'authentification
export const state = { ready: false, user: null, admin: false, player: null, unread: 0 };
const listeners = new Set();
export const onState = (f) => { listeners.add(f); return () => listeners.delete(f); };
const emit = () => listeners.forEach((f) => { try { f(state); } catch (e) { console.error(e); } });

export async function refreshState() {
  const { data: { session } } = await db.auth.getSession();
  state.user = session?.user ?? null;
  state.admin = false; state.player = null; state.unread = 0;
  if (state.user) {
    try {
      state.admin = (await rpc('is_admin')) === true;
      const rows = await rpc('my_player');
      state.player = Array.isArray(rows) ? rows[0] ?? null : rows;
      if (state.player) {
        const { count } = await qc(db.from('notifications').select('id', { count: 'exact', head: true }).eq('player_id', state.player.id).is('read_at', null));
        state.unread = count ?? 0;
      }
    } catch (e) { console.error('refreshState', e); }
  }
    state.ready = true;
    emit();
    return state;
}
export const signOut = async () => { await db.auth.signOut(); await refreshState(); };

// ------------------------------------------------------------------ paramètres du site (cache court)
let siteCache = null;
export async function siteSettings(force = false) {
  if (siteCache && !force) return siteCache;
  const rows = await q(db.from('site_settings').select('key,value'));
  siteCache = Object.fromEntries(rows.map((r) => [r.key, r.value ?? '']));
  return siteCache;
}

// ------------------------------------------------------------------ images
const MEDIA_BASE = `${SUPABASE_URL}/storage/v1/object/public/media/`;
export function mediaUrl(v) {
  if (!v) return null;
  if (/^https?:\/\//i.test(v)) return v;
  return `${MEDIA_PUBLIC_BASE || MEDIA_BASE}/${String(v).replace(/^\/+/, '')}`;
}
const OK_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const MAX_SOURCE = 5 * 1024 * 1024;

async function downscale(file, maxSide) {
  if (file.type === 'image/gif') return { blob: file, ext: 'gif' };
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/webp', 0.86));
  if (blob && blob.type === 'image/webp') return { blob, ext: 'webp' };
  return { blob: await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.86)), ext: 'jpg' };
}

/** Vérifie le type réel du fichier, le réduit, l'envoie dans le bucket « media » et retourne le chemin stocké.
 *  folder : « news », « galleries », « team »… (administrateurs) ou « avatars » (joueur : stocké sous avatars/<id>/). */
export async function uploadImage(file, { folder = 'divers', maxSide = 1600 } = {}) {
  if (!file) throw new ApiError('Aucun fichier choisi.');
  if (!OK_TYPES.includes(file.type)) throw new ApiError('Format non accepté : utilisez une image JPEG, PNG, WebP ou GIF.');
  if (file.size > MAX_SOURCE) throw new ApiError('Image trop lourde (5 Mo maximum).');
  const { blob, ext } = await downscale(file, maxSide);
  const prefix = folder === 'avatars' ? `avatars/${state.user?.id}` : folder;
  if (folder === 'avatars' && !state.user) throw new ApiError('Connectez-vous pour envoyer une photo.');
  const path = `${prefix}/${crypto.randomUUID()}.${ext}`;
  const session = (await db.auth.getSession()).data.session;
  if (session) {
    try {
      const ticketResponse = await fetch('/api/media/upload-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ path, contentType: blob.type }),
      });
      if (ticketResponse.ok) {
        const ticket = await ticketResponse.json();
        const uploaded = await fetch(ticket.uploadUrl, { method: 'POST', headers: { Authorization: ticket.authorizationToken, 'X-Bz-File-Name': encodeURIComponent(ticket.fileName), 'Content-Type': ticket.contentType, 'X-Bz-Content-Sha1': 'do_not_verify' }, body: blob });
        if (!uploaded.ok) throw new Error('Backblaze a refusé l’image.');
        return path;
      }
    } catch (e) {
      console.warn('Backblaze indisponible, repli Supabase Storage.', e);
    }
  }
  const { error } = await db.storage.from('media').upload(path, blob, { contentType: blob.type, cacheControl: '31536000', upsert: false });
  if (error) throw toApiError(error);
  return path;
}

export const initials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((s) => s[0]?.toUpperCase()).join('') || '?';
