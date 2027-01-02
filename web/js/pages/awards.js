import { h, link, fmtMonth, fmtNum, avatar, segmented, emptyState, AWARD, AWARD_CATEGORY } from '../ui.js';
import { q, db } from '../api.js';
import { icon } from '../icons.js';
import { pageHead, wrap } from './_common.js';

export default async () => {
  const all = await q(db.from('monthly_awards').select('month,award,category,player_id,value').order('month', { ascending: false }).limit(300));
  if (!all.length) return wrap(pageHead('Récompenses'), emptyState('Pas encore de récompense', 'Les récompenses du mois (MVP, progression…) sont calculées après chaque mois complet.'));
  const ids = [...new Set(all.map((a) => a.player_id))];
  const ps = Object.fromEntries((await q(db.from('players').select('id,display_name,photo').in('id', ids))).map((p) => [p.id, p]));
  const months = [...new Set(all.map((a) => a.month))];
  const out = h('div');
  const show = (m) => out.replaceChildren(...all.filter((a) => a.month === m).map((a) => { const p = ps[a.player_id]; return h('div', { class: 'award' }, h('span', { class: 'trophy' }, icon('trophy')),
    h('div', null, h('strong', `${AWARD[a.award] ?? a.award}${a.category && a.category !== 'general' ? ` — ${AWARD_CATEGORY[a.category] ?? a.category}` : ''}`), h('div', null, p ? h('a', { class: 'row', href: `#/joueurs/${p.id}` }, avatar({ photo: p.photo, name: p.display_name }), p.display_name) : '—')), h('span', { class: 'small', style: { color: 'var(--dim)' } }, a.value != null ? fmtNum(a.value, 1) : '')); }));
  show(months[0]);
  return wrap(pageHead('Récompenses', 'Les distinctions mensuelles du club.'), h('div', { style: { marginBottom: '16px' } }, segmented(months.slice(0, 6).map((m) => [m, fmtMonth(m)]), months[0], show)), out);
};
