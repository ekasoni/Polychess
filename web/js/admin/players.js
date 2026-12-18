import { h, avatar, badge, modal, field, readForm, busy, toast, promptDialog, confirmDialog, dataTable, loading, errorBox, imageField, ACCOUNT_STATUS, PLATFORM, MEMBER_CATEGORY, fmtDate } from '../ui.js';
import { q, db, rpc, fn } from '../api.js';
import { countryOptions } from '../countries.js';

const STATUS = { active: ['Actif', 'ok'], suspended: ['Suspendu', 'bad'], inactive: ['Inactif', ''] };

export default async () => {
  const body = h('div', null, loading()); let text = ''; let status = '';
  let players = []; let accounts = [];
  async function load() {
    try { [players, accounts] = await Promise.all([q(db.from('players').select('id,display_name,first_name,last_name,country,photo,bio,category,status,is_public,is_demo,joined_at').order('display_name').limit(1000)), q(db.from('external_accounts').select('id,player_id,platform,username,status').neq('status', 'revoked'))]); draw(); }
    catch (e) { body.replaceChildren(errorBox(e)); }
  }
  const draw = () => {
    const rows = players.filter((p) => (!status || p.status === status) && (p.display_name ?? '').toLowerCase().includes(text));
    body.replaceChildren(dataTable({ rows, empty: 'Aucun joueur ne correspond.', columns: [
      { label: 'Joueur', render: (p) => h('span', { class: 'row' }, avatar({ photo: p.photo, name: p.display_name }), p.display_name, p.is_demo ? h('span', { class: 'badge warn' }, 'démo') : null) },
      { label: 'Catégorie', render: (p) => p.category ?? '—' }, { label: 'Statut', render: (p) => badge(STATUS, p.status) },
      { label: 'Comptes', render: (p) => accounts.filter((a) => a.player_id === p.id).map((a) => `${PLATFORM[a.platform]} ${a.username}`).join(', ') || '—' },
      { label: '', render: (p) => h('button', { class: 'btn ghost sm', type: 'button', onclick: () => detail(p) }, 'Gérer') }] }));
  };
  function edit(p) {
    const f = h('form', { class: 'form-grid' }, field({ label: 'Nom affiché', name: 'display_name', value: p?.display_name ?? '', required: true }), field({ label: 'Pays', name: 'country', type: 'select', value: p?.country ?? '', options: countryOptions(p?.country ?? '') }),
      field({ label: 'Catégorie', name: 'category', type: 'select', value: p?.category ?? 'Loisir', options: MEMBER_CATEGORY }), field({ label: 'Visible publiquement', name: 'is_public', type: 'checkbox', value: p?.is_public ?? true }),
      field({ label: 'Présentation', name: 'bio', type: 'textarea', rows: 3, value: p?.bio ?? '', wide: true }), h('div', { class: 'wide' }, imageField({ label: 'Photo', name: 'photo', value: p?.photo ?? '', folder: 'players', maxSide: 640 })),
      ...(p ? [] : [field({ label: 'E-mail (privé)', name: 'email', type: 'email', hint: 'Sert à rattacher la fiche quand le membre crée son compte avec cette adresse.' }), field({ label: 'Téléphone (privé)', name: 'phone' })]));
    modal({ title: p ? `Modifier — ${p.display_name}` : 'Nouveau joueur', wide: true, body: f, actions: [{ label: 'Annuler', class: 'ghost', value: null }, { label: 'Enregistrer', onClick: async (close) => {
      if (!f.reportValidity()) return; const v = readForm(f); const { email, phone, ...pub } = v;
      const r = await busy(null, async () => { if (p) return q(db.from('players').update(pub).eq('id', p.id).select('id')); const [row] = await q(db.from('players').insert(pub).select('id')); if (email || phone) await q(db.from('player_private').insert({ player_id: row.id, email, phone })); return row; }, { success: 'Joueur enregistré.' });
      if (r) { close(true); load(); } } }] });
  }
  async function detail(p) {
    const accs = accounts.filter((a) => a.player_id === p.id);
    const reason = async (title) => promptDialog('Motif (conservé dans le journal)', { title, confirmLabel: 'Valider' });
    const setStatus = async (s, label) => { const why = await reason(label); if (!why) return; const r = await busy(null, () => rpc('set_player_status', { p_player: p.id, p_status: s, p_reason: why }), { success: 'Statut mis à jour.' }); if (r) { m.close(true); load(); } };
    const m = modal({ title: p.display_name, wide: true, body: h('div', { class: 'stack' },
      h('div', { class: 'row' }, badge(STATUS, p.status), p.joined_at ? h('span', { class: 'small' }, `Inscrit le ${fmtDate(p.joined_at)}`) : null),
      h('div', { class: 'row' }, h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { m.close(); edit(p); } }, 'Modifier la fiche'),
        p.status !== 'suspended' ? h('button', { class: 'btn danger sm', type: 'button', onclick: () => setStatus('suspended', 'Suspendre ce joueur') }, 'Suspendre') : h('button', { class: 'btn sm', type: 'button', onclick: () => setStatus('active', 'Réactiver ce joueur') }, 'Réactiver'),
        p.status === 'active' ? h('button', { class: 'btn ghost sm', type: 'button', onclick: () => setStatus('inactive', 'Passer en inactif') }, 'Passer en inactif') : null),
      h('h3', 'Comptes externes'), accs.length ? h('div', null, accs.map((a) => h('div', { class: 'row', style: { marginBottom: '8px' } }, `${PLATFORM[a.platform]} — ${a.username}`, badge(ACCOUNT_STATUS, a.status),
        h('button', { class: 'btn ghost sm', type: 'button', onclick: async () => { const nu = await promptDialog('Nouveau pseudonyme', { multiline: false, required: true, minLength: 2, title: 'Renommer le compte' }); if (!nu) return; const r = await busy(null, () => fn('admin-api', { action: 'rename_account', accountId: a.id, newUsername: nu }), { success: 'Compte renommé.' }); if (r) { m.close(); load(); } } }, 'Renommer'),
        h('button', { class: 'btn danger sm', type: 'button', onclick: async () => { const why = await reason('Révoquer ce compte'); if (!why) return; const r = await busy(null, () => rpc('admin_revoke_account', { p_account: a.id, p_reason: why }), { success: 'Compte révoqué.' }); if (r !== undefined) { m.close(); load(); } } }, 'Révoquer')))) : h('p', 'Aucun compte externe.')),
      actions: [{ label: 'Fermer', class: 'ghost', value: null }] });
  }
  load();
  return h('div', null, h('div', { class: 'page-head' }, h('h1', 'Joueurs'), h('button', { class: 'btn', type: 'button', onclick: () => edit(null) }, 'Nouveau joueur')),
    h('div', { class: 'toolbar' }, h('input', { type: 'search', 'aria-label': 'Rechercher', placeholder: 'Rechercher un joueur…', oninput: (e) => { text = e.target.value.trim().toLowerCase(); draw(); } }),
      h('select', { 'aria-label': 'Statut', onchange: (e) => { status = e.target.value; draw(); } }, h('option', { value: '' }, 'Tous les statuts'), Object.entries(STATUS).map(([v, [l]]) => h('option', { value: v }, l)))), body);
};
