import { h, segmented, emptyState, T_STATUS } from '../ui.js';
import { q, db } from '../api.js';
import { fixture, pageHead, wrap } from './_common.js';

const UPCOMING = ['published', 'registration_open', 'registration_closed', 'in_progress', 'awaiting_results', 'results_review'];
export default async () => {
  const all = await q(db.from('tournament_overview').select('*').neq('status', 'draft').order('starts_at', { ascending: false }).limit(200));
  const out = h('div'); let mode = 'upcoming';
  const render = () => {
    const rows = all.filter((t) => (mode === 'upcoming' ? UPCOMING.includes(t.status) : mode === 'done' ? t.status === 'completed' : true));
    if (mode === 'upcoming') rows.sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
    out.replaceChildren(rows.length ? h('ul', { class: 'fixtures' }, rows.map(fixture)) : emptyState(mode === 'upcoming' ? 'Aucun tournoi à venir' : 'Aucun tournoi', 'Revenez bientôt : le calendrier est mis à jour par les organisateurs.'));
  };
  render();
  return wrap(pageHead('Tournois', 'Tournois en ligne (Chess.com, Lichess) et rencontres au club.'),
    h('div', { style: { marginBottom: '16px' } }, segmented([['upcoming', 'À venir et en cours'], ['done', 'Terminés'], ['all', 'Tous']], mode, (v) => { mode = v; render(); })), out);
};
