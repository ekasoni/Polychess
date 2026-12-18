import { h, busy, toast, dataTable, loading, errorBox, fmtMonth, fmtNum, fmtDateTime, field, AWARD, AWARD_CATEGORY } from '../ui.js';
import { q, db, rpc } from '../api.js';

export default async () => {
  const d = new Date(); d.setUTCMonth(d.getUTCMonth() - 1); let month = d.toISOString().slice(0, 7);
  const body = h('div', null, loading());
  async function load() {
    try {
      const rows = await q(db.from('monthly_awards').select('id,award,category,player_id,value,computed_at').eq('month', month));
      const ids = [...new Set(rows.map((r) => r.player_id))]; const ps = Object.fromEntries((ids.length ? await q(db.from('players').select('id,display_name').in('id', ids)) : []).map((p) => [p.id, p.display_name]));
      body.replaceChildren(dataTable({ rows, empty: `Aucune récompense calculée pour ${fmtMonth(month)}. Lancez le calcul.`, columns: [{ label: 'Récompense', render: (r) => AWARD[r.award] ?? r.award }, { label: 'Catégorie', render: (r) => AWARD_CATEGORY[r.category] ?? r.category }, { label: 'Joueur', render: (r) => ps[r.player_id] ?? '—' }, { label: 'Valeur', num: true, render: (r) => fmtNum(r.value, 1) }, { label: 'Calculé le', render: (r) => fmtDateTime(r.computed_at) }] }));
    } catch (e) { body.replaceChildren(errorBox(e)); }
  }
  const picker = h('input', { type: 'month', value: month, 'aria-label': 'Mois', onchange: (e) => { if (e.target.value) { month = e.target.value; load(); } } });
  load();
  return h('div', null, h('div', { class: 'page-head' }, h('div', null, h('h1', 'Récompenses'), h('p', { class: 'lead' }, 'Les distinctions mensuelles sont calculées automatiquement après la fin du mois. Vous pouvez relancer le calcul à tout moment.'))),
    h('div', { class: 'toolbar' }, picker, h('button', { class: 'btn', type: 'button', onclick: async (e) => { const ok = await busy(e.currentTarget, () => rpc('admin_compute_awards', { p_month: month }), { success: 'Calcul planifié : les résultats apparaissent dans quelques instants.' }); if (ok !== undefined) setTimeout(load, 6000); } }, `Calculer ${fmtMonth(month)}`), h('button', { class: 'btn ghost', type: 'button', onclick: load }, 'Actualiser')), body);
};
