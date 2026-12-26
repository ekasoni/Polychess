import { h, link, badge, modal, field, readForm, busy, toast, dataTable, loading, errorBox, segmented, fmtDateTime, T_STATUS, FORMAT, VENUE, CATEGORY, PLATFORM } from '../ui.js';
import { q, db } from '../api.js';
import { navigate } from '../router.js';

export function tournamentFields(t = {}) {
  const v = (k, d = '') => t[k] ?? d;
  const dt = (k) => (t[k] ? new Date(new Date(t[k]).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');
  return h('form', { class: 'form-grid' },
    field({ label: 'Nom', name: 'name', value: v('name'), required: true, wide: true }),
    field({ label: 'Lieu', name: 'venue', type: 'select', value: v('venue', 'online'), options: Object.entries(VENUE).map(([value, label]) => ({ value, label })) }),
    field({ label: 'Plateforme (en ligne)', name: 'platform', type: 'select', value: v('platform'), options: [{ value: '', label: '—' }, ...Object.entries(PLATFORM).map(([value, label]) => ({ value, label }))], hint: 'Chess.com : le tournoi se crée sur le site puis s\'associe par son adresse.' }),
    field({ label: 'Cadence', name: 'category', type: 'select', value: v('category', 'blitz'), options: Object.entries(CATEGORY).map(([value, label]) => ({ value, label })) }),
    field({ label: 'Format', name: 'format', type: 'select', value: v('format', 'arena'), options: Object.entries(FORMAT).map(([value, label]) => ({ value, label })) }),
    field({ label: 'Adresse ou salle (présentiel)', name: 'location', value: v('location') }),
    field({ label: 'Début', name: 'starts_at', type: 'datetime-local', value: dt('starts_at'), required: true }), field({ label: 'Durée (minutes)', name: 'duration_minutes', type: 'number', min: 5, value: v('duration_minutes', 60), required: true }),
    field({ label: 'Ouverture des inscriptions', name: 'registration_opens_at', type: 'datetime-local', value: dt('registration_opens_at') }), field({ label: 'Clôture des inscriptions', name: 'registration_closes_at', type: 'datetime-local', value: dt('registration_closes_at') }),
    field({ label: 'Places maximum', name: 'max_participants', type: 'number', min: 2, value: v('max_participants') }), field({ label: 'Rondes', name: 'rounds', type: 'number', min: 1, value: v('rounds') }),
    field({ label: 'Elo minimum', name: 'min_rating', type: 'number', value: v('min_rating') }), field({ label: 'Elo maximum', name: 'max_rating', type: 'number', value: v('max_rating') }),
    field({ label: 'Description', name: 'description', type: 'textarea', rows: 3, value: v('description'), wide: true }), field({ label: 'Règlement', name: 'rules', type: 'textarea', rows: 3, value: v('rules'), wide: true }), field({ label: 'Récompenses', name: 'rewards', type: 'textarea', rows: 2, value: v('rewards'), wide: true }),
    field({ label: 'Compte pour le classement interne du club (tournois en ligne uniquement)', name: 'rated_internally', type: 'checkbox', value: v('rated_internally', true), wide: true }));
}
/** Normalise les champs saisis selon la règle « présentiel = pas de plateforme, jamais classé ». */
export function tournamentValues(form) {
  const v = readForm(form);
  if (v.venue === 'in_person') { v.platform = null; v.rated_internally = false; if (!v.category) v.category = null; } else if (!v.platform) throw new Error('Choisissez la plateforme d\'un tournoi en ligne.');
  if (v.venue === 'online' && !['bullet', 'blitz', 'rapid'].includes(v.category)) throw new Error('Un tournoi en ligne est en Bullet, Blitz ou Rapide.');
  if (v.venue === 'online' && !['arena', 'swiss'].includes(v.format)) throw new Error('En ligne, seuls les formats Arena et Suisse sont actuellement pris en charge.');
  if (v.venue === 'in_person' && !['swiss', 'round_robin', 'knockout', 'double_elimination', 'other'].includes(v.format)) throw new Error('Choisissez un format adapté à un tournoi en présentiel.');
  if (v.format === 'swiss' && (!Number.isInteger(Number(v.rounds)) || Number(v.rounds) < 1)) throw new Error('Le système suisse nécessite au moins une ronde.');
  if (v.format !== 'swiss') v.rounds = null;
  if (v.venue === 'in_person' && v.category === 'classical') v.category = 'classical';
  return v;
}

export default async ({ query }) => {
  const body = h('div', null, loading()); let mode = 'all';
  let all = [];
  async function load() { try { all = await q(db.from('tournament_overview').select('*').order('starts_at', { ascending: false }).limit(300)); draw(); } catch (e) { body.replaceChildren(errorBox(e)); } }
  const draw = () => body.replaceChildren(dataTable({ rows: all.filter((t) => mode === 'all' || (mode === 'active' ? !['completed', 'cancelled'].includes(t.status) : ['completed', 'cancelled'].includes(t.status))), empty: 'Aucun tournoi. Créez le premier avec « Nouveau tournoi ».',
    columns: [{ label: 'Tournoi', render: (t) => link(`/admin/tournois/${t.id}`, t.name) }, { label: 'Début', render: (t) => fmtDateTime(t.starts_at) }, { label: 'Type', render: (t) => `${VENUE[t.venue]}${t.platform ? ` · ${PLATFORM[t.platform]}` : ''}` }, { label: 'Statut', render: (t) => badge(T_STATUS, t.status) }, { label: 'Inscrits', num: true, render: (t) => t.registered ?? 0 }] }));
  function create() {
    const f = tournamentFields({ starts_at: new Date(Date.now() + 7 * 864e5).toISOString() });
    modal({ title: 'Nouveau tournoi', wide: true, body: f, actions: [{ label: 'Annuler', class: 'ghost', value: null }, { label: 'Créer le brouillon', onClick: async (close) => {
      if (!f.reportValidity()) return; let v; try { v = tournamentValues(f); } catch (e) { return toast(e.message, 'bad'); }
      const r = await busy(null, () => q(db.from('tournaments').insert(v).select('id')), { success: 'Brouillon créé : publiez-le quand il est prêt.' }); if (r) { close(true); navigate(`/admin/tournois/${r[0].id}`); } } }] });
  }
  load(); if (query.nouveau) setTimeout(create, 0);
  return h('div', null, h('div', { class: 'page-head' }, h('h1', 'Tournois'), h('button', { class: 'btn', type: 'button', onclick: create }, 'Nouveau tournoi')),
    h('div', { style: { marginBottom: '16px' } }, segmented([['all', 'Tous'], ['active', 'En cours'], ['closed', 'Terminés']], mode, (v) => { mode = v; draw(); })), body);
};
