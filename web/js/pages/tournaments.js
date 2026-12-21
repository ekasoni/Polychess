import { h, segmented, emptyState, T_STATUS } from '../ui.js';
import { q, db } from '../api.js';
import { fixture, pageHead, wrap } from './_common.js';
import { TOURNAMENT_ARCHIVE } from './tournament-archive.js';

const UPCOMING = ['published', 'registration_open', 'registration_closed', 'in_progress', 'awaiting_results', 'results_review'];
const EXTERNAL_TOURNAMENTS = [{
  name: 'VUVU 2e Edition (2026)',
  organizer: 'Zuka Chess Academy New',
  starts_at: '2026-12-20T20:30:00+01:00',
  date_label: '20 décembre 2026, 20 h 30 (Africa/Kinshasa)',
  description: 'Tournoi de fin d’année pour les joueurs de la Ligue Ouest du Kongo Central, avec deux places qualificatives pour la prochaine édition du tournoi provincial masculin.',
  url: 'https://tornelo.com/chess/orgs/zuka-chess-academy-new/events/vuvu-2e-edition-2026-',
  status: 'in_progress',
}];

function externalFixture(event) {
  const [label, tone] = T_STATUS[event.status] ?? ['Tournoi externe', ''];
  return h('li', { class: 'fixture' },
    h('div', { class: 'sq', 'aria-hidden': 'true' }, h('b', '20'), h('span', 'déc.')),
    h('div', null,
      h('h3', h('a', { href: event.url, target: '_blank', rel: 'noopener noreferrer' }, event.name)),
      h('div', { class: 'meta' }, h('span', event.organizer), h('span', 'Tornelo · tournoi externe')),
      h('p', { class: 'small' }, event.date_label),
      h('p', { class: 'small' }, event.description),
      h('a', { class: 'small', href: event.url, target: '_blank', rel: 'noopener noreferrer' }, 'Voir le tournoi et ses résultats sur Tornelo ↗')),
    h('span', { class: `badge ${tone}` }, label));
}

export default async () => {
  const all = await q(db.from('tournament_overview').select('*').neq('status', 'draft').order('starts_at', { ascending: false }).limit(200));
  const out = h('div'); let mode = 'upcoming';
  const archives = h('div');
  const renderArchives = () => {
    const seasons = [...new Set(TOURNAMENT_ARCHIVE.map((event) => event.season))].sort((a, b) => b - a);
    return h('section', { class: 'tournament-archive', 'aria-labelledby': 'archive-title' },
      h('div', { class: 'archive-heading' },
        h('span', { class: 'archive-eyebrow' }, 'Histoire du club'),
        h('h2', { id: 'archive-title' }, 'Archives des saisons'),
        h('p', 'Retrouvez les pages de tournoi et les archives disponibles. Les fiches signalent quand les parties ne sont que partiellement archivées.')),
      seasons.map((season) => h('section', { class: 'archive-season', 'aria-labelledby': `archive-season-${season}` },
        h('h3', { id: `archive-season-${season}` }, `Saison ${season}`),
        h('div', { class: 'archive-grid' }, TOURNAMENT_ARCHIVE.filter((event) => event.season === season).map((event) =>
          h('article', { class: 'archive-card' },
            h('div', { class: 'archive-card-meta' }, h('span', { class: 'archive-tag' }, event.format), event.date ? h('time', null, event.date) : null),
            h('h4', event.title),
            h('p', { class: 'archive-description' }, event.description),
            event.url ? h('a', { class: 'archive-link', href: event.url, target: '_blank', rel: 'noopener noreferrer' }, `Consulter ${event.source}`, h('span', { 'aria-hidden': 'true' }, ' ↗')) : h('span', { class: 'archive-link archive-link--muted' }, 'PGN incomplets')))))));
  };
  const render = () => {
    const rows = mode === 'archive' ? [] : all.filter((t) => (mode === 'upcoming' ? UPCOMING.includes(t.status) : mode === 'done' ? t.status === 'completed' : true));
    const entries = rows.map((event) => ({ event, external: false }));
    if (mode === 'upcoming' || mode === 'all') {
      entries.push(...EXTERNAL_TOURNAMENTS.map((event) => ({ event, external: true })));
      entries.sort((a, b) => new Date(a.event.starts_at) - new Date(b.event.starts_at));
    }
    const currentContent = entries.length ? h('ul', { class: 'fixtures' }, entries.map(({ event, external }) => external ? externalFixture(event) : fixture(event))) : emptyState(mode === 'upcoming' ? 'Aucun tournoi à venir' : 'Aucun tournoi', 'Revenez bientôt : le calendrier est mis à jour par les organisateurs.');
    out.replaceChildren(...(mode === 'archive' ? [] : [currentContent]));
    archives.replaceChildren(...(['done', 'archive', 'all'].includes(mode) ? [renderArchives()] : []));
  };
  render();
  return wrap(pageHead('Tournois', 'Tournois en ligne (Chess.com, Lichess) et rencontres au club.'),
    h('div', { class: 'tournament-filters' }, segmented([['upcoming', 'À venir et en cours'], ['done', 'Terminés'], ['archive', 'Archives'], ['all', 'Tous']], mode, (v) => { mode = v; render(); })), out, archives);
};
