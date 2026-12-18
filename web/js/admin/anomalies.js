import { h, badge, modal, busy, promptDialog, dataTable, loading, errorBox, segmented, fmtDateTime, emptyState } from '../ui.js';
import { q, db, rpc } from '../api.js';

const ST = { open: ['À traiter', 'warn'], reviewed: ['Traitée', 'ok'], dismissed: ['Écartée', ''] };
const KIND = { rating_jump: 'Saut d\'Elo inhabituel', identity_mismatch: 'Identité du compte différente', account_closed: 'Compte fermé', duplicate_account: 'Compte déjà utilisé', username_changed: 'Pseudonyme modifié' };

export default async () => {
  const body = h('div', null, loading()); let status = 'open';
  async function load() {
    try {
      const rows = await q(db.from('anomalies').select('id,kind,player_id,entity,details,status,created_at,review_note').eq('status', status).order('created_at', { ascending: false }).limit(200));
      const ids = [...new Set(rows.map((r) => r.player_id).filter(Boolean))];
      const ps = Object.fromEntries((ids.length ? await q(db.from('players').select('id,display_name').in('id', ids)) : []).map((p) => [p.id, p.display_name]));
      body.replaceChildren(dataTable({ rows, empty: status === 'open' ? 'Aucune anomalie à traiter.' : 'Aucune anomalie dans cette liste.', columns: [
        { label: 'Date', render: (r) => fmtDateTime(r.created_at) }, { label: 'Type', render: (r) => KIND[r.kind] ?? r.kind }, { label: 'Joueur', render: (r) => ps[r.player_id] ?? '—' }, { label: 'Statut', render: (r) => badge(ST, r.status) },
        { label: '', render: (r) => h('button', { class: 'btn ghost sm', type: 'button', onclick: () => open(r, ps) }, 'Examiner') }] }));
    } catch (e) { body.replaceChildren(errorBox(e)); }
  }
  function open(r, ps) {
    const decide = async (s) => { const note = await promptDialog('Note (facultative)', { required: false, title: s === 'reviewed' ? 'Marquer comme traitée' : s === 'dismissed' ? 'Écarter l\'anomalie' : 'Rouvrir' }); if (note === null) return; const ok = await busy(null, () => rpc('review_anomaly', { p_id: r.id, p_status: s, p_note: note }), { success: 'Décision enregistrée.' }); if (ok !== undefined) { m.close(); load(); } };
    const m = modal({ title: KIND[r.kind] ?? r.kind, wide: true, body: h('div', { class: 'stack' }, h('p', null, h('strong', 'Joueur : '), ps[r.player_id] ?? '—'), h('p', null, h('strong', 'Objet : '), r.entity ?? '—'), h('pre', { class: 'json' }, JSON.stringify(r.details, null, 2)), r.review_note ? h('p', null, h('strong', 'Note : '), r.review_note) : null),
      actions: [{ label: 'Fermer', class: 'ghost', value: null }, ...(r.status === 'open' ? [{ label: 'Écarter', class: 'ghost', onClick: () => decide('dismissed') }, { label: 'Marquer comme traitée', onClick: () => decide('reviewed') }] : [{ label: 'Rouvrir', onClick: () => decide('open') }])] });
  }
  load();
  return h('div', null, h('div', { class: 'page-head' }, h('div', null, h('h1', 'Anomalies'), h('p', { class: 'lead' }, 'Situations détectées automatiquement qui demandent un regard humain.'))), h('div', { style: { marginBottom: '16px' } }, segmented([['open', 'À traiter'], ['reviewed', 'Traitées'], ['dismissed', 'Écartées']], status, (v) => { status = v; load(); })), body);
};
