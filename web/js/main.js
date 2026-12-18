// Démarrage : routes, navigation, état de connexion.
import { state, onState, refreshState, signOut, siteSettings } from './api.js';
import { h, toast } from './ui.js';
import { addRoute, start, currentRoute, navigate } from './router.js';
import { playerRoutes } from './player/index.js';
import { adminRoutes } from './admin/index.js';

const P = (file) => () => import(`./pages/${file}.js`);
[
  { path: '/', title: 'Accueil', load: P('home') },
  { path: '/classements', title: 'Classements', load: P('rankings') },
  { path: '/joueurs', title: 'Joueurs', load: P('players') },
  { path: '/joueurs/:id', title: 'Profil', load: P('player') },
  { path: '/tournois', title: 'Tournois', load: P('tournaments') },
  { path: '/tournois/:slug', title: 'Tournoi', load: P('tournament') },
  { path: '/actualites', title: 'Actualités', load: P('news') },
  { path: '/actualites/:slug', title: 'Actualité', load: P('article') },
  { path: '/galeries', title: 'Galeries', load: P('galleries') },
  { path: '/galeries/:id', title: 'Galerie', load: P('gallery') },
  { path: '/recompenses', title: 'Récompenses', load: P('awards') },
  { path: '/club', title: 'Le club', load: P('about') },
].forEach(addRoute);
playerRoutes.forEach(addRoute);

function adminLayout(node) {
  const { path } = currentRoute();
  const groups = [...new Set(adminRoutes.filter((r) => r.group).map((r) => r.group))];
  const nav = h('nav', { class: 'admin-nav', 'aria-label': 'Administration' }, groups.map((g) => [
    h('h3', g),
    adminRoutes.filter((r) => r.group === g).map((r) => h('a', { href: `#${r.path}`, 'aria-current': (path === r.path || (r.path !== '/admin' && path.startsWith(`${r.path}/`))) ? 'page' : null }, r.title)),
  ]));
  return h('div', { class: 'wrap admin' }, nav, h('div', { class: 'admin-main' }, node));
}
adminRoutes.forEach((r) => addRoute({ ...r, guard: 'admin', layout: adminLayout }));

const NAV = [['/', 'Accueil'], ['/classements', 'Classements'], ['/tournois', 'Tournois'], ['/joueurs', 'Joueurs'], ['/actualites', 'Actualités'], ['/galeries', 'Galeries'], ['/club', 'Le club']];
const navEl = document.getElementById('nav');
const toggle = document.querySelector('.nav-toggle');

function closeNav({ restoreFocus = false } = {}) {
  navEl.classList.remove('open');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-label', 'Ouvrir le menu principal');
  toggle.textContent = 'Menu';
  if (restoreFocus) toggle.focus();
}
function renderNav() {
  const { path } = currentRoute();
  const active = (p) => (p === '/' ? path === '/' : path === p || path.startsWith(`${p}/`));
  navEl.replaceChildren(...[
    ...NAV.map(([p, label]) => h('a', { href: `#${p}`, 'aria-current': active(p) ? 'page' : null }, label)),
    ...(state.user && state.player ? [h('a', { href: '#/mon-espace/comptes', 'aria-current': path === '/mon-espace/comptes' ? 'page' : null }, 'Comptes Chess.com / Lichess')] : []),
    ...(state.admin ? [h('a', { href: '#/admin', 'aria-current': path.startsWith('/admin') ? 'page' : null }, 'Admin')] : []),
    state.user
      ? h('a', { class: 'btn sm', href: '#/mon-espace' }, state.unread ? `Mon espace (${state.unread})` : 'Mon espace')
      : h('a', { class: 'btn sm', href: '#/connexion' }, 'Se connecter'),
    state.user ? h('button', { class: 'btn ghost sm', type: 'button', onclick: async () => { await signOut(); toast('Vous êtes déconnecté.'); navigate('/'); } }, 'Déconnexion') : null,
  ].filter(Boolean));
  closeNav();
}
toggle.addEventListener('click', () => {
  const open = navEl.classList.toggle('open');
  toggle.setAttribute('aria-expanded', String(open));
  toggle.setAttribute('aria-label', open ? 'Fermer le menu principal' : 'Ouvrir le menu principal');
  toggle.textContent = open ? 'Fermer' : 'Menu';
});
navEl.addEventListener('click', (e) => { if (e.target.closest('a')) closeNav(); });
document.addEventListener('pointerdown', (e) => {
  if (navEl.classList.contains('open') && !navEl.contains(e.target) && !toggle.contains(e.target)) closeNav();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && navEl.classList.contains('open')) closeNav({ restoreFocus: true });
});

async function renderFooter() {
  try {
    const s = await siteSettings();
    document.getElementById('foot-name').textContent = s.site_name || 'PolyChess Kinshasa';
    document.getElementById('foot-tag').textContent = s.tagline || '';
    const links = [s.facebook_url, s.instagram_url, s.youtube_url, s.discord_url].filter((u) => /^https?:\/\//.test(u ?? ''));
    const names = { facebook_url: 'Facebook', instagram_url: 'Instagram', youtube_url: 'YouTube', discord_url: 'Discord' };
    document.getElementById('foot-links').replaceChildren(
      ...Object.keys(names).filter((k) => /^https?:\/\//.test(s[k] ?? '')).map((k) => h('a', { href: s[k], rel: 'noopener noreferrer', target: '_blank', style: { marginRight: '14px' } }, names[k])),
      ...(links.length ? [] : [h('a', { href: '#/club' }, 'Contact')]),
    );
  } catch { /* le pied de page reste minimal */ }
}

function renderConnectionStatus() {
  const banner = document.getElementById('connection-status');
  if (!banner) return;
  banner.hidden = navigator.onLine;
  banner.textContent = navigator.onLine ? '' : 'Vous êtes hors ligne. Les classements et les données du club nécessitent une connexion.';
}
window.addEventListener('online', renderConnectionStatus);
window.addEventListener('offline', renderConnectionStatus);
renderConnectionStatus();

onState(() => { renderNav(); });
window.addEventListener('hashchange', renderNav);
renderNav();
renderFooter();
await refreshState();
start(document.getElementById('app'), { onStart: renderNav });
if ('serviceWorker' in navigator && location.protocol.startsWith('http') && !location.hostname.match(/^(localhost|127\.)/)) navigator.serviceWorker.register('sw.js').catch(() => {});
