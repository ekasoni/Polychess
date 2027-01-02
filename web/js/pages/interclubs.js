// Interclubs — tableau de bord : annuaire des clubs, rencontres à venir,
// résultats récents et classements du championnat interclubs.
import { h, link, badge, fmtDate, fmtDateTime, fmtNum, emptyState, modal, field, readForm, busy, toast } from '../ui.js';
import { q, db, rpc, state, mediaUrl } from '../api.js';
import { icon } from '../icons.js';
import { pageHead, section, wrap } from './_common.js';

export const MATCH_STATUS = {
  draft: ['Brouillon', ''], pending_confirmation: ['Confirmation en attente', 'warn'],
  confirmed: ['Confirmée', 'info'], lineups: ['Compositions', 'info'], ready: ['Prête', 'ok'],
  in_progress: ['En cours', 'gold'], awaiting_results: ['Résultats attendus', 'warn'],
  results_review: ['Vérification des résultats', 'warn'], validated: ['Validée', 'ok'],
  completed: ['Terminée', 'ok'], cancelled: ['Annulée', 'bad'],
};
export const ROUND_STATUS = {
  scheduled: ['Programmée', ''], in_progress: ['En cours', 'gold'],
  awaiting_results: ['En attente de résultats', 'warn'], completed: ['Terminée', 'ok'], validated: ['Validée', 'ok'],
};
export const CLUB_ROLE = { manager: ['Responsable', 'gold'], captain: ['Capitaine', 'info'], member: ['Membre', ''] };
export const fmtScore = (n) => (n == null ? '—' : fmtNum(Number(n), Number(n) % 1 === 0 ? 0 : 1));

export function matchCard(m) {
  const score = m.played_boards > 0 ? `${fmtScore(m.home_score)} – ${fmtScore(m.away_score)}` : null;
  return h('article', { class: 'panel interclub-match-card' },
    h('div', { class: 'row between' },
      badge(MATCH_STATUS, m.status),
      m.scheduled_at ? h('span', { class: 'small dim' }, icon('calendar'), ' ', fmtDateTime(m.scheduled_at)) : null),
    h('h3', null, link(`/interclubs/${m.id}`, `${m.home_club_name} – ${m.away_club_name}`)),
    score ? h('p', { class: 'interclub-score' }, score) : null,
    h('div', { class: 'meta' },
      m.location ? h('span', null, icon('pin'), ' ', m.location) : null,
      h('span', null, icon('users'), ' ', `${m.boards_count} échiquiers`),
      m.competition_name ? h('span', m.competition_name) : null,
      m.time_control ? h('span', m.time_control) : null),
    h('div', { class: 'row' }, link(`/interclubs/${m.id}`, 'Ouvrir la rencontre')));
}

export function clubCard(c) {
  const logo = mediaUrl(c.logo);
  return h('article', { class: 'panel interclub-club-card' },
    h('div', { class: 'row' },
      logo ? h('img', { class: 'interclub-logo', src: logo, alt: '' }) : h('span', { class: 'interclub-logo ph', 'aria-hidden': 'true' }, icon('users')),
      h('div', null,
        h('h3', null, link(`/interclubs/clubs/${c.slug}`, c.name)),
        c.city ? h('p', { class: 'small dim', style: { margin: 0 } }, icon('pin'), ' ', c.city) : null)),
    c.description ? h('p', { class: 'small' }, c.description) : null);
}

function createClubDialog() {
  const form = h('form', { class: 'form-grid' },
    field({ label: 'Nom du club', name: 'name', required: true, placeholder: 'Ex. Club d’échecs de Kinshasa' }),
    field({ label: 'Ville', name: 'city' }),
    field({ label: 'Responsable (contact)', name: 'contact_name' }),
    field({ label: 'Description', name: 'description', type: 'textarea', rows: 3, wide: true }));
  return modal({
    title: 'Créer un club',
    body: form,
    actions: [
      { label: 'Annuler', class: 'ghost', value: null },
      { label: 'Créer le club', onClick: async (close) => {
        if (!form.reportValidity()) return;
        const v = readForm(form);
        const r = await busy(null, () => rpc('club_create', { p_name: v.name, p_city: v.city, p_description: v.description, p_contact_name: v.contact_name }), { success: 'Club créé.' });
        if (r != null) close(r);
      } },
    ],
  });
}

export default async () => {
  const [clubs, upcoming, recent, standings] = await Promise.all([
    q(db.from('clubs').select('*').order('name').limit(100)).catch(() => []),
    q(db.from('club_match_overview').select('*').in('status', ['pending_confirmation', 'confirmed', 'lineups', 'ready', 'in_progress', 'awaiting_results', 'results_review']).order('scheduled_at', { ascending: true, nullsFirst: false }).limit(12)).catch(() => []),
    q(db.from('club_match_overview').select('*').in('status', ['validated', 'completed']).order('updated_at', { ascending: false }).limit(12)).catch(() => []),
    q(db.from('club_match_standings').select('*').order('match_points', { ascending: false }).order('individual_points', { ascending: false }).limit(20)).catch(() => []),
  ]);
  const actions = h('span', { class: 'row' },
    h('a', { class: 'btn ghost', href: '#/interclubs/classements' }, 'Classements'),
    state.user && state.player
      ? h('button', { class: 'btn', type: 'button', onclick: async () => { const id = await createClubDialog(); const slug = clubs.find((c) => String(c.id) === String(id))?.slug; if (id != null && slug) location.hash = `#/interclubs/clubs/${slug}`; else if (id != null) location.reload(); } }, 'Créer un club')
      : null);

  const standingsBody = standings.length
    ? h('div', { class: 'table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, ['#', 'Club', 'Joués', 'V', 'N', 'D', 'Pts individuels', 'Pts de match'].map((t) => h('th', t)))),
        h('tbody', null, standings.map((s, i) => h('tr', null,
          h('td', String(i + 1)), h('td', null, link(`/interclubs/clubs/${s.slug}`, s.club_name)),
          h('td', String(s.played)), h('td', String(s.won)), h('td', String(s.drawn)), h('td', String(s.lost)),
          h('td', fmtScore(s.individual_points)), h('td', h('strong', fmtScore(s.match_points))))))))
    : emptyState('Aucun classement pour le moment', 'Le classement du championnat apparaîtra dès la validation d\'une première rencontre.');

  return wrap(
    pageHead('Interclubs en présentiel', 'Rencontres physiques entre clubs : compositions, appariements par échiquier, feuille de match et scores automatiques.', actions),
    section('Rencontres à venir', upcoming.length ? h('div', { class: 'grid cols-2' }, upcoming.map(matchCard)) : emptyState('Aucune rencontre programmée', 'Créez un club puis organisez une première confrontation.'), state.user ? h('a', { href: '#/interclubs/nouvelle' }, 'Organiser une rencontre') : null),
    section('Derniers résultats', recent.length ? h('div', { class: 'grid cols-2' }, recent.map(matchCard)) : emptyState('Aucun résultat validé', 'Les rencontres validées apparaîtront ici avec leur score final.')),
    section('Classement du championnat', standingsBody),
    section('Annuaire des clubs', clubs.length ? h('div', { class: 'grid cols-2' }, clubs.map(clubCard)) : emptyState('Aucun club inscrit', 'Créez le premier club pour lancer les confrontations interclubs.')),
  );
};
