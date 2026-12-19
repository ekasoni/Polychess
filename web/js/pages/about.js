import { h, avatar } from '../ui.js';
import { q, db, mediaUrl, siteSettings } from '../api.js';
import { pageHead, wrap, safeUrl } from './_common.js';
import { communitySection } from './community.js';

export default async () => {
  const [sections, team, sponsors, site] = await Promise.all([
    q(db.from('about_sections').select('section,title,content,image')), q(db.from('team_members').select('id,player_id,role_title,bio,sort_order').order('sort_order')),
    q(db.from('sponsors').select('id,name,logo,website,description').eq('is_active', true).order('sort_order')), siteSettings().catch(() => ({})),
  ]);
  const pids = team.map((t) => t.player_id).filter(Boolean);
  const ps = Object.fromEntries((pids.length ? await q(db.from('players').select('id,display_name,photo').in('id', pids)) : []).map((p) => [p.id, p]));
  return wrap(pageHead('Le club', site.tagline || ''),
    h('div', { class: 'stack' }, sections.map((s) => { const img = mediaUrl(s.image); return h('section', { class: 'panel' }, h('h2', s.title), img ? h('img', { class: 'cover', src: img, alt: '' }) : null, h('div', { class: 'prose' }, h('p', s.content))); })),
    communitySection(),
    team.length ? [h('h2', { style: { marginTop: '40px' } }, 'L\'équipe dirigeante'), h('div', { class: 'team' }, team.map((m) => { const p = ps[m.player_id]; const img = mediaUrl(p?.photo); return h('article', null, img ? h('img', { src: img, alt: '' }) : h('div', { class: 'ph' }, (p?.display_name ?? '?')[0]), h('h3', p?.display_name ?? 'Membre'), h('div', { class: 'small', style: { color: 'var(--gold)' } }, m.role_title), m.bio ? h('p', { class: 'small' }, m.bio) : null); }))] : null,
    sponsors.length ? [h('h2', { style: { marginTop: '40px' } }, 'Partenaires'), h('div', { class: 'sponsors' }, sponsors.map((s) => { const img = mediaUrl(s.logo); const inner = [img ? h('img', { src: img, alt: '' }) : null, s.name]; const u = safeUrl(s.website); return u ? h('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }, ...inner) : h('span', ...inner); }))] : null);
};
