// Démarrage : routes, navigation, état de connexion.
import { state, onState, refreshState, signOut, siteSettings } from './api.js';
import { h, toast } from './ui.js';
import { addRoute, start, currentRoute, navigate } from './router.js';
import { playerRoutes } from './player/index.js';
import { adminRoutes } from './admin/index.js';
import { finishLichessOAuthRedirect } from './lichess.js';

const P = (file) => () => import(`./pages/${file}.js`);
[
  { path: '/', title: 'Accueil', load: P('home') },
  { path: '/classements', title: 'Classements', load: P('rankings') },
  { path: '/joueurs', title: 'Joueurs', load: P('players') },
  { path: '/joueurs/:id', title: 'Profil', load: P('player') },
  { path: '/tournois', title: 'Tournois', load: P('tournaments') },
  { path: '/tournois/:slug', title: 'Tournoi', load: P('tournament') },
  { path: '/interclubs', title: 'Interclubs', load: P('interclubs') },
  { path: '/interclubs/nouvelle', title: 'Nouvelle rencontre', guard: 'auth', load: P('interclub-new') },
  { path: '/interclubs/classements', title: 'Classements interclubs', load: P('interclub-standings') },
  { path: '/interclubs/clubs/:slug', title: 'Club', load: P('interclub-club') },
  { path: '/interclubs/:id', title: 'Rencontre interclubs', load: P('interclub-match') },
  { path: '/actualites', title: 'Actualités', load: P('news') },
  { path: '/actualites/:slug', title: 'Actualité', load: P('article') },
  { path: '/galeries', title: 'Galeries', load: P('galleries') },
  { path: '/galeries/:id', title: 'Galerie', load: P('gallery') },
  { path: '/recompenses', title: 'Récompenses', load: P('awards') },
  { path: '/club', title: 'Le club', load: P('about') },
  { path: '/academie', title: 'Académie', load: P('academy') },
  { path: '/academie/videos', title: 'Vidéothèque', load: P('videos') },
  { path: '/academie/videos/:id', title: 'Cours vidéo', load: P('video') },
  { path: '/academie/parcours', title: 'Parcours pédagogiques', load: P('paths') },
  { path: '/academie/exercices', title: 'Exercices', load: P('exercises') },
  { path: '/academie/parcours/:slug', title: 'Parcours', load: P('path-detail') },
  { path: '/academie/exercices/:id', title: 'Exercice', guard: 'auth', load: P('exercise') },
  { path: '/academie/puzzles', title: 'Puzzles Lichess', load: P('puzzles') },
  { path: '/academie/lichess', title: 'Lichess', load: P('lichess') },
  { path: '/academie/analyse', title: 'Analyse', load: P('analysis') },
  { path: '/academie/entrainement', title: 'Jouer contre Stockfish', load: P('engine-game') },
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

const NAV = [
  { path: '/', label: 'Accueil' },
  { href: 'https://lichess.org/', label: 'Jouer', external: true },
  { path: '/tournois', label: 'Compétition' },
  { path: '/interclubs', label: 'Interclubs' },
  { path: '/academie', label: 'Académie' },
  { href: 'https://lichess.org/learn', label: 'Apprendre', external: true },
  { path: '/club', label: 'Communauté' },
  { path: '/mon-espace', label: 'Profil', profile: true },
];
const navEl = document.getElementById('nav');
const toggle = document.querySelector('.nav-toggle');

function closeNav({ restoreFocus = false } = {}) {
  navEl.classList.remove('open');
  toggle.setAttribute('aria-expanded', 'false');
  if (restoreFocus) toggle.focus();
}
function renderNav() {
  const { path } = currentRoute();
  const active = (p) => (p === '/' ? path === '/' : path === p || path.startsWith(`${p}/`));
  navEl.replaceChildren(...[
    ...NAV.map((item) => {
      const route = item.profile ? (state.user ? '/mon-espace' : '/connexion') : item.path;
      return h('a', {
        href: item.external ? item.href : '#' + route,
        target: item.external ? '_blank' : null,
        rel: item.external ? 'noopener noreferrer' : null,
        'aria-label': item.external ? item.label + ' — Lichess, s’ouvre dans un nouvel onglet' : item.label,
        'aria-current': item.external ? null : active(route) ? 'page' : null,
      }, item.label, item.external ? h('span', { class: 'nav-external', 'aria-hidden': 'true' }, '↗') : null);
    }),

    ...(state.admin ? [h('a', { href: '#/admin', 'aria-current': path.startsWith('/admin') ? 'page' : null }, 'Admin')] : []),
    state.user
      ? h('a', { class: 'btn sm', href: state.player ? '#/mon-espace/comptes' : '#/mon-espace' }, state.player ? 'Mes comptes' : (state.unread ? `Mon espace (${state.unread})` : 'Mon espace'))
      : h('a', { class: 'btn sm', href: '#/connexion' }, 'Se connecter'),
    state.user ? h('button', { class: 'btn ghost sm', type: 'button', onclick: async () => { await signOut(); toast('Vous êtes déconnecté.'); navigate('/'); } }, 'Déconnexion') : null,
  ].filter(Boolean));
  closeNav();
}
toggle.addEventListener('click', () => {
  const open = navEl.classList.toggle('open');
  toggle.setAttribute('aria-expanded', String(open));
});
navEl.addEventListener('click', (e) => { if (e.target.closest('a')) closeNav(); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && navEl.classList.contains('open')) closeNav({ restoreFocus: true });
});

async function renderFooter() {
  document.getElementById('foot-year').textContent = new Date().getFullYear();
  try {
    const s = await siteSettings();
    const siteName = s.site_name || 'PolyChess Kinshasa';
    document.getElementById('foot-name').textContent = siteName;
    document.getElementById('foot-copyright-name').textContent = siteName;
    document.getElementById('foot-tag').textContent = s.tagline || 'Club d’échecs · Faculté Polytechnique · UNIKIN';
    const names = { facebook_url: 'Facebook', instagram_url: 'Instagram', youtube_url: 'YouTube' };
    document.getElementById('foot-links').replaceChildren(
      ...Object.keys(names).filter((k) => /^https?:\/\//.test(s[k] ?? '')).map((k) => h('a', { class: 'footer-social-link', href: s[k], rel: 'noopener noreferrer', target: '_blank' }, names[k])),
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
const oauthReturn = new URL(location.href);
if (oauthReturn.searchParams.has('error')) {
  sessionStorage.setItem('polychess.lichess.callback-error', 'Autorisation Lichess annulée. Vous pouvez réessayer.');
  history.replaceState(null, '', `${location.origin}${location.pathname}#/academie/lichess`);
} else if (oauthReturn.searchParams.has('code')) {
  try { await finishLichessOAuthRedirect(); }
  catch (error) {
    sessionStorage.setItem('polychess.lichess.callback-error', error.message);
    history.replaceState(null, '', `${location.origin}${location.pathname}#/academie/lichess`);
  }
}
start(document.getElementById('app'), { onStart: renderNav });
if ('serviceWorker' in navigator && location.protocol.startsWith('http') && !location.hostname.match(/^(localhost|127\.)/)) navigator.serviceWorker.register('sw.js').catch(() => {});
