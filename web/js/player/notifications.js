import { h, busy, emptyState, fmtRelative } from '../ui.js';
import { q, db, state, refreshState } from '../api.js';
import { wrap, pageHead } from '../pages/_common.js';

export default async function page() {
  const root = wrap(pageHead('Notifications')); const body = h('div'); root.append(body);
  async function render() {
    const rows = state.player ? await q(db.from('notifications').select('id,kind,title,body,created_at,read_at').eq('player_id', state.player.id).order('created_at', { ascending: false }).limit(100)) : [];
    const unread = rows.filter((n) => !n.read_at);
    const markAll = h('button', { class: 'btn ghost sm', type: 'button', disabled: !unread.length, onclick: async (e) => { const ok = await busy(e.currentTarget, () => q(db.from('notifications').update({ read_at: new Date().toISOString() }).eq('player_id', state.player.id).is('read_at', null).select('id'))); if (ok) { await refreshState(); render(); } } }, 'Tout marquer comme lu');
    body.replaceChildren(rows.length ? h('div', null, h('div', { style: { marginBottom: '12px' } }, markAll), rows.map((n) => h('div', { class: 'panel', style: { marginBottom: '10px', borderLeft: n.read_at ? undefined : '4px solid var(--gold)' } }, h('strong', n.title), n.body ? h('p', { style: { margin: '4px 0' } }, n.body) : null, h('div', { class: 'row small', style: { color: 'var(--dim)' } }, fmtRelative(n.created_at), n.read_at ? null : h('button', { class: 'btn ghost sm', type: 'button', onclick: async (e) => { const ok = await busy(e.currentTarget, () => q(db.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', n.id).select('id'))); if (ok) { await refreshState(); render(); } } }, 'Marquer comme lue'))))) : emptyState('Aucune notification', 'Vous serez prévenu ici des inscriptions, rappels et résultats.'));
  }
  try { await render(); } catch (e) { body.replaceChildren(h('div', { class: 'alert bad' }, e.message)); }
  return root;
}
