import { h, segmented, emptyState, T_STATUS } from '../ui.js';
import { q, db } from '../api.js';
import { fixture, pageHead, wrap } from './_common.js';
import { TOURNAMENT_ARCHIVE } from './tournament-archive.js';

const UPCOMING = ['published', 'registration_open', 'registration_closed', 'in_progress', 'awaiting_results', 'results_review'];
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
    if (mode === 'upcoming') rows.sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
    const currentContent = rows.length ? h('ul', { class: 'fixtures' }, rows.map(fixture)) : emptyState(mode === 'upcoming' ? 'Aucun tournoi à venir' : 'Aucun tournoi', 'Revenez bientôt : le calendrier est mis à jour par les organisateurs.');
    out.replaceChildren(...(mode === 'archive' ? [] : [currentContent]));
    archives.replaceChildren(...(['done', 'archive', 'all'].includes(mode) ? [renderArchives()] : []));
  };
  render();
  return wrap(pageHead('Tournois', 'Tournois en ligne (Chess.com, Lichess) et rencontres au club.'),
    h('div', { class: 'tournament-filters' }, segmented([['upcoming', 'À venir et en cours'], ['done', 'Terminés'], ['archive', 'Archives'], ['all', 'Tous']], mode, (v) => { mode = v; render(); })), out, archives);
};
