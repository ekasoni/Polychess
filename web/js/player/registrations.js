import { h, badge, busy, toast, confirmDialog, emptyState, fmtDateTime, link, REG_STATUS, T_STATUS, VENUE } from '../ui.js';
import { q, db, rpc, fn, state, refreshState } from '../api.js';
import { wrap, pageHead } from '../pages/_common.js';

export default async function page() {
  const root = wrap(pageHead('Mes tournois')); const body = h('div', { class: 'stack' }); root.append(body);
  async function render() {
    const regs = await q(db.from('registrations').select('tournament_id,polyfun_status,rating_at_registration').eq('player_id', state.player?.id ?? '00000000-0000-0000-0000-000000000000').in('polyfun_status', ['registered', 'waitlist']));
    const open = await q(db.from('tournament_overview').select('*').eq('status', 'registration_open').order('starts_at'));
    const mineIds = new Set(regs.map((r) => r.tournament_id));
    const mine = regs.length ? await q(db.from('tournaments').select('id,name,slug,starts_at,status,venue').in('id', [...mineIds]).order('starts_at', { ascending: false })) : [];
    const row = (t, actions, extra) => h('div', { class: 'panel row', style: { justifyContent: 'space-between' } }, h('div', null, h('strong', link(`/tournois/${t.slug}`, t.name)), h('div', { class: 'small', style: { color: 'var(--dim)' } }, `${fmtDateTime(t.starts_at)} · ${VENUE[t.venue]}`)), h('div', { class: 'row' }, extra, actions));
    const reload = async () => { await refreshState(); await render(); };
    body.replaceChildren(
      h('h2', 'Mes inscriptions'),
      ...(mine.length ? mine.map((t) => { const r = regs.find((x) => x.tournament_id === t.id); return row(t, ['registration_open', 'registration_closed', 'published'].includes(t.status) ? h('button', { class: 'btn danger sm', type: 'button', onclick: async (e) => { if (!(await confirmDialog(`Vous désinscrire de « ${t.name} » ?`, { confirmLabel: 'Me désinscrire', danger: true }))) return; const ok = await busy(e.currentTarget, () => rpc('withdraw_tournament', { p_tournament: t.id }), { success: 'Désinscription enregistrée.' }); if (ok) reload(); } }, 'Me désinscrire') : null, [badge(REG_STATUS, r.polyfun_status), badge(T_STATUS, t.status)]); }) : [emptyState('Aucune inscription', 'Inscrivez-vous à un tournoi ouvert ci-dessous.')]),
      h('h2', 'Inscriptions ouvertes'),
      ...(open.filter((t) => !mineIds.has(t.id)).map((t) => row(t, h('button', { class: 'btn sm', type: 'button', onclick: async (e) => { const r = await busy(e.currentTarget, () => (t.venue === 'online' ? fn('player-api', { action: 'register', tournamentId: t.id }) : rpc('register_tournament', { p_tournament: t.id }))); if (r) { toast(r.warning ?? 'Inscription enregistrée.', r.warning ? 'warn' : 'ok'); reload(); } } }, 'S\'inscrire'), null))),
      ...(open.some((t) => !mineIds.has(t.id)) ? [] : [emptyState('Aucun autre tournoi ouvert', 'Les nouveaux tournois apparaîtront ici dès l\'ouverture des inscriptions.')]));
  }
  try { await render(); } catch (e) { body.replaceChildren(h('div', { class: 'alert bad' }, e.message)); }
  return root;
}
