import { h, api, state, playerId, svg } from './lib.js';
import { rankingsPage, playersPage, profilePage, tournamentsPage, tournamentPage, awardsPage } from './pages.js';
import { mePage } from './me.js';
import { adminPage } from './admin.js';

const ROUTES = [
  [/^\/?$/, '/', rankingsPage], [/^\/joueurs$/, '/joueurs', playersPage], [/^\/joueur\/([^/]+)$/, '/joueurs', profilePage],
  [/^\/tournois$/, '/tournois', tournamentsPage], [/^\/tournoi\/(\d+)$/, '/tournois', tournamentPage], [/^\/recompenses$/, '/recompenses', awardsPage],
  [/^\/moi$/, '/moi', mePage], [/^\/admin$/, '/admin', adminPage],
];
const NAV = [['/', 'Classements', 'trophy'], ['/joueurs', 'Joueurs', 'users'], ['/tournois', 'Tournois', 'flag'], ['/recompenses', 'Récompenses', 'medal'], ['/moi', 'Mon espace', 'user'], ['/admin', 'Admin', 'shield']];
const NAV_ICON_PATHS = {
  trophy: ['M8 3h8v6a4 4 0 0 1-8 0V3Z', 'M8 6H4v2a4 4 0 0 0 4 4', 'M16 6h4v2a4 4 0 0 1-4 4', 'M12 13v7M9 20h6'],
  users: ['M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2', 'M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8', 'M20 21v-2a4 4 0 0 0-3-3.87', 'M16 3.13a4 4 0 0 1 0 7.75'],
  flag: ['M5 22V4', 'M5 5c6-4 8 4 14 0v10c-6 4-8-4-14 0'],
  medal: ['M12 15a6 6 0 1 0 0-12 6 6 0 0 0 0 12', 'm8.5 14-1 7 4.5-2.5 4.5 2.5-1-7'],
  user: ['M20 21a8 8 0 0 0-16 0', 'M12 13a4 4 0 1 0 0-8 4 4 0 0 0 0 8'],
  shield: ['M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11', 'm9 12 2 2 4-4'],
};
const navIcon = (name) => svg('svg', { class: 'nav-icon', viewBox: '0 0 24 24', width: '18', height: '18', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' }, ...NAV_ICON_PATHS[name].map((d) => svg('path', { d })));

async function render() {
  const path = decodeURIComponent(location.hash.replace(/^#/, '') || '/');
  const root = document.getElementById('app');
  const hit = ROUTES.find(([re]) => re.test(path));
  document.getElementById('nav').replaceChildren(...NAV.map(([href, label, icon]) => h('a', { href: `#${href}`, 'aria-current': hit && hit[1] === href ? 'page' : null }, navIcon(icon), h('span', { class: 'nav-label' }, label))));
  root.replaceChildren();
  if (!hit) { root.append(h('h1', null, 'Page introuvable'), h('p', null, h('a', { href: '#/' }, 'Retour aux classements'))); return; }
  const m = hit[0].exec(path);
  document.title = 'PolyChess Kinshasa';
  try { await hit[2](root, ...m.slice(1)); }
  catch (e) { root.append(h('div', { class: 'notice bad' }, h('strong', null, 'Impossible d’afficher cette page. '), e.message, ' ', h('a', { href: '#/' }, 'Retour'))); }
  window.scrollTo(0, 0);
}

(async () => {
  try { state.config = await api('/api/config'); } catch (e) { document.getElementById('app').replaceChildren(h('div', { class: 'notice bad' }, e.message)); return; }
  if (state.config.demo) document.getElementById('banner').replaceChildren(h('div', { class: 'demo-banner' }, 'Mode démonstration : les joueurs marqués « démo » sont fictifs. Aucune donnée réelle n’est affichée comme telle.'));
  window.addEventListener('hashchange', render);
  render();
})();
