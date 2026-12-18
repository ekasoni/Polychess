// Routeur à base de hash (#/chemin?x=y) — fonctionne sur n'importe quel hébergement statique, sans réécriture d'URL.
import { h, loading, errorBox } from './ui.js';
import { state } from './api.js';

const routes = [];
let outlet = null;
let hooks = {};

/** route : { path: '/joueurs/:id', title, load: () => import('./pages/x.js'), guard?: 'auth'|'admin', layout?: (node, route) => Node }
 *  Le module chargé exporte par défaut une fonction ({ params, query }) => Node | Promise<Node>. */
export function addRoute(route) {
  const keys = [];
  const re = new RegExp('^' + route.path.replace(/:([a-z]+)/gi, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  routes.push({ ...route, re, keys });
}
export const navigate = (path) => { if (location.hash === `#${path}`) run(); else location.hash = `#${path}`; };
export function currentRoute() {
  const raw = location.hash.slice(1) || '/';
  const [path, qs = ''] = raw.split('?');
  return { path, query: Object.fromEntries(new URLSearchParams(qs)) };
}
let token = 0;
export async function run() {
  const { path, query } = currentRoute();
  const mine = ++token;
  let route = null; let params = {};
  for (const r of routes) { const m = r.re.exec(path); if (m) { route = r; r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); }); break; } }
  hooks.onStart?.(path);
  if (!route) { outlet.replaceChildren(h('div', { class: 'wrap section' }, h('h1', 'Page introuvable'), h('p', 'Cette page n\'existe pas ou a été déplacée.'), h('a', { class: 'btn', href: '#/' }, 'Retour à l\'accueil'))); document.title = 'Page introuvable — PolyChess'; return; }
  if (route.guard && state.ready) {
    const ok = route.guard === 'admin' ? state.admin : !!state.user;
    if (!ok) {
      if (!state.user) return navigate(`/connexion?next=${encodeURIComponent(path)}`);
      outlet.replaceChildren(h('div', { class: 'wrap section' }, h('h1', 'Accès réservé'), h('p', 'Cette section est réservée aux administrateurs du club.'), h('a', { class: 'btn', href: '#/' }, 'Retour à l\'accueil')));
      return;
    }
  }
  outlet.replaceChildren(loading());
  try {
    const mod = await route.load();
    let node = await mod.default({ params, query });
    if (mine !== token) return;                // une navigation plus récente a pris le relais
    if (route.layout) node = route.layout(node, route);
    outlet.replaceChildren(node);
    document.title = `${(typeof route.title === 'function' ? route.title(params) : route.title) ?? 'PolyChess'} — PolyChess`;
    window.scrollTo(0, 0);
    outlet.focus({ preventScroll: true });
  } catch (e) {
    if (mine !== token) return;
    console.error(e);
    outlet.replaceChildren(h('div', { class: 'wrap section' }, errorBox(e)));
  }
  hooks.onEnd?.(path);
}
export function start(el, h2 = {}) {
  outlet = el; hooks = h2;
  window.addEventListener('hashchange', run);
  return run();
}
