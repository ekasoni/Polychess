import { fn } from './api.js';

const API = 'https://lichess.org';
const TOKEN_KEY = 'polychess.lichess.session.v1';
const PENDING_KEY = 'polychess.lichess.pkce.v1';
const CLIENT_ID = 'polychess.one'; // identifiant public Lichess, aucun secret client n’est utilisé.

function encodeBase64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
async function challengeFor(verifier) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return encodeBase64Url(new Uint8Array(digest));
}

export function lichessSession() {
  try {
    const session = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null');
    if (!session?.accessToken || (session.expiresAt && session.expiresAt <= Date.now())) return null;
    return session;
  } catch { return null; }
}

export async function beginLichessOAuth() {
  const random = crypto.getRandomValues(new Uint8Array(48));
  const verifier = encodeBase64Url(random);
  const state = encodeBase64Url(crypto.getRandomValues(new Uint8Array(24)));
  const redirectUri = `${location.origin}${location.pathname}`;
  sessionStorage.setItem(PENDING_KEY, JSON.stringify({ verifier, state, redirectUri, route: location.hash || '#/academie/lichess' }));
  const url = new URL('/oauth', API);
  url.search = new URLSearchParams({ response_type:'code', client_id:CLIENT_ID, redirect_uri:redirectUri, scope:'study:read study:write', code_challenge_method:'S256', code_challenge:await challengeFor(verifier), state }).toString();
  location.assign(url.toString());
}

export async function finishLichessOAuthRedirect() {
  const url = new URL(location.href);
  const code = url.searchParams.get('code');
  if (!code) return false;
  const pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) || 'null');
  const returnedState = url.searchParams.get('state');
  if (!pending?.verifier || !returnedState || returnedState !== pending.state) throw new Error('La vérification OAuth Lichess a échoué. Relancez l’association.');
  const response = await fetch(`${API}/api/token`, { method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded','Accept':'application/json'}, body:new URLSearchParams({ grant_type:'authorization_code', code, code_verifier:pending.verifier, redirect_uri:pending.redirectUri, client_id:CLIENT_ID }) });
  if (!response.ok) throw new Error('Lichess n’a pas validé l’autorisation. Recommencez l’association du compte.');
  const result = await response.json();
  if (!result.access_token) throw new Error('Lichess n’a pas retourné de jeton d’accès.');
  const session = { accessToken:result.access_token, scopes:String(result.scope || ''), expiresAt:result.expires_in ? Date.now()+Number(result.expires_in)*1000 : null };
  sessionStorage.setItem(TOKEN_KEY, JSON.stringify(session));
  sessionStorage.removeItem(PENDING_KEY);
  history.replaceState(null, '', `${pending.redirectUri}${pending.route || '#/academie/lichess'}`);
  await linkCurrentAccount();
  return true;
}

export async function linkCurrentAccount() {
  const session = lichessSession();
  if (!session) throw new Error('Reconnectez votre compte Lichess.');
  const account = await lichessFetch('/api/account');
  sessionStorage.setItem('polychess.lichess.linked-user', JSON.stringify({ id:account.id, username:account.username }));
  const linked = await fn('player-api', { action:'link_lichess_oauth', accessToken:session.accessToken });
  sessionStorage.setItem('polychess.lichess.linked-user', JSON.stringify({ id:account.id, username:account.username, accountId:linked.accountId }));
  return linked;
}

export async function lichessFetch(path, { auth = true, headers = {}, ...options } = {}) {
  const session = auth ? lichessSession() : null;
  const response = await fetch(new URL(path, API), { ...options, headers:{ Accept:'application/json', ...(session ? {Authorization:`Bearer ${session.accessToken}`} : {}), ...headers } });
  if (!response.ok) {
    if (response.status === 429) throw new Error('Lichess limite temporairement les requêtes. Attendez une minute avant de réessayer.');
    if (response.status === 401 || response.status === 403) throw new Error('Reconnectez Lichess pour autoriser cette fonction.');
    throw new Error(`Lichess est indisponible (HTTP ${response.status}).`);
  }
  return response;
}

export async function disconnectLichess() {
  const session = lichessSession();
  if (session) {
    const response = await fetch(`${API}/api/token`, { method:'DELETE', headers:{ Authorization:`Bearer ${session.accessToken}` } });
    if (!response.ok && response.status !== 404) throw new Error('Lichess n’a pas confirmé la révocation du jeton.');
  }
  sessionStorage.removeItem(TOKEN_KEY);
  const linked = JSON.parse(sessionStorage.getItem('polychess.lichess.linked-user') || 'null');
  if (linked?.accountId) await (await import('./api.js')).rpc('unlink_account', { p_account:linked.accountId });
  sessionStorage.removeItem('polychess.lichess.linked-user');
}

export async function fetchStudyList(username) {
  const response = await lichessFetch(`/api/study/by/${encodeURIComponent(username)}`);
  const text = await response.text();
  return text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
}
