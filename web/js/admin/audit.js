import { h, dataTable, fmtDateTime, modal, loading, errorBox } from '../ui.js';
import { q, db } from '../api.js';

export default async () => {
  const body = h('div', null, loading()); let page = 0; let filter = '';
  const draw = async () => {
    try {
      let query = db.from('audit_logs').select('id,actor,action,entity,entity_id,reason,before,after,created_at').order('created_at', { ascending: false }).range(page * 50, page * 50 + 49);
      if (filter) query = query.or(`action.ilike.%${filter}%,entity.ilike.%${filter}%,actor.ilike.%${filter}%`);
      const rows = await q(query);
      body.replaceChildren(dataTable({ rows, empty: 'Aucune entrée pour ce filtre.', columns: [{ label: 'Date', render: (r) => fmtDateTime(r.created_at) }, { label: 'Acteur', render: (r) => r.actor }, { label: 'Action', render: (r) => r.action }, { label: 'Objet', render: (r) => `${r.entity ?? ''} ${r.entity_id ?? ''}` }, { label: 'Motif', render: (r) => r.reason ?? '' },
        { label: '', render: (r) => (r.before || r.after) ? h('button', { class: 'btn ghost sm', type: 'button', onclick: () => modal({ title: 'Détail', wide: true, body: h('div', null, h('h3', 'Avant'), h('pre', { class: 'json' }, JSON.stringify(r.before, null, 2) ?? '—'), h('h3', 'Après'), h('pre', { class: 'json' }, JSON.stringify(r.after, null, 2) ?? '—')), actions: [{ label: 'Fermer', class: 'ghost', value: null }] }) }, 'Détail') : '' }] }),
        h('div', { class: 'row', style: { marginTop: '12px' } }, h('button', { class: 'btn ghost sm', type: 'button', disabled: page === 0, onclick: () => { page--; draw(); } }, 'Précédent'), h('span', `Page ${page + 1}`), h('button', { class: 'btn ghost sm', type: 'button', disabled: rows.length < 50, onclick: () => { page++; draw(); } }, 'Suivant')));
    } catch (e) { body.replaceChildren(errorBox(e)); }
  };
  draw();
  return h('div', null, h('div', { class: 'page-head' }, h('div', null, h('h1', 'Journal'), h('p', { class: 'lead' }, 'Historique des actions, en lecture seule.'))), h('div', { class: 'toolbar' }, h('input', { type: 'search', 'aria-label': 'Filtrer', placeholder: 'Filtrer par action, objet ou acteur…', oninput: (e) => { filter = e.target.value.trim().replace(/[%,()]/g, ''); page = 0; draw(); } })), body);
};
