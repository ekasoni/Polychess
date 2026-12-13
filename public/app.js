import { h, api, state, playerId } from './lib.js';
import { rankingsPage, playersPage, profilePage, tournamentsPage, tournamentPage, awardsPage } from './pages.js';
import { mePage } from './me.js';
import { adminPage } from './admin.js';

const ROUTES = [
  [/^\/?$/, '/', rankingsPage], [/^\/joueurs$/, '/joueurs', playersPage], [/^\/joueur\/([^/]+)$/, '/joueurs', profilePage],
  [/^\/tournois$/, '/tournois', tournamentsPage], [/^\/tournoi\/(\d+)$/, '/tournois', tournamentPage], [/^\/recompenses$/, '/recompenses', awardsPage],
  [/^\/moi$/, '/moi', mePage], [/^\/admin$/, '/admin', adminPage],
];
const NAV = [['/', 'Classements'], ['/joueurs', 'Joueurs'], ['/tournois', 'Tournois'], ['/recompenses', 'Récompenses'], ['/moi', 'Mon espace'], ['/admin', 'Admin']];

async function render() {
  const path = decodeURIComponent(location.hash.replace(/^#/, '') || '/');
  const root = document.getElementById('app');
  const hit = ROUTES.find(([re]) => re.test(path));
  document.getElementById('nav').replaceChildren(...NAV.map(([href, label]) => h('a', { href: `#${href}`, 'aria-current': hit && hit[1] === href ? 'page' : null }, label)));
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
