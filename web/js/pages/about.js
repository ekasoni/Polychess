import { h, avatar } from '../ui.js';
import { q, db, mediaUrl, siteSettings } from '../api.js';
import { pageHead, wrap, safeUrl } from './_common.js';
import { communitySection } from './community.js';

const HISTORY_COPY = {
  title: 'Notre histoire',
  lead: 'Bien plus qu’un club, une ambition collective.',
  paragraphs: [
    'PolyChess est né d’une conviction : les échecs sont bien plus qu’un jeu. Ils constituent une école de réflexion, de discipline, de stratégie et de dépassement de soi.',
    'À la Faculté Polytechnique de l’Université de Kinshasa, nous avons voulu créer un espace où les passionnés d’échecs pourraient se retrouver, apprendre, s’affronter et progresser ensemble.',
    'De cette volonté est né PolyChess : un club qui ambitionne de faire émerger une véritable culture échiquéenne, de révéler les talents, de structurer la compétition et de donner aux joueurs les moyens de se mesurer à des adversaires toujours plus exigeants.',
    'Notre vision dépasse les frontières de l’université. Nous voulons bâtir une communauté durable, connectée aux grandes plateformes échiquéennes et ouverte aux compétitions nationales et internationales.',
    'Notre ambition n’est pas simplement de jouer aux échecs, mais de contribuer à leur rayonnement en République démocratique du Congo.',
    'Chaque partie est une expérience. Chaque joueur est un potentiel. Chaque génération doit pouvoir aller plus loin que la précédente.',
  ],
};

export default async () => {
  const [sections, team, sponsors, site] = await Promise.all([
    q(db.from('about_sections').select('section,title,content,image')), q(db.from('team_members').select('id,player_id,role_title,bio,sort_order').order('sort_order')),
    q(db.from('sponsors').select('id,name,logo,website,description').eq('is_active', true).order('sort_order')), siteSettings().catch(() => ({})),
  ]);
  const historySource = sections.find((s) => /histoire|history/i.test(`${s.section ?? ''} ${s.title ?? ''}`));
  const otherSections = sections.filter((s) => !/histoire|history/i.test(`${s.section ?? ''} ${s.title ?? ''}`));
  const pids = team.map((t) => t.player_id).filter(Boolean);
  const ps = Object.fromEntries((pids.length ? await q(db.from('players').select('id,display_name,photo').in('id', pids)) : []).map((p) => [p.id, p]));
  const historyImage = mediaUrl(historySource?.image);
  const history = h('section', { class: 'panel about-history', 'aria-labelledby': 'about-history-title' },
    h('div', { class: 'about-history-copy' },
      h('span', { class: 'about-eyebrow' }, 'L’identité PolyChess'),
      h('h2', { id: 'about-history-title' }, HISTORY_COPY.title),
      h('p', { class: 'about-history-lead' }, HISTORY_COPY.lead),
      h('div', { class: 'prose' }, HISTORY_COPY.paragraphs.map((paragraph) => h('p', paragraph)))),
    historyImage ? h('img', { class: 'about-history-image', src: historyImage, alt: '', loading: 'lazy' }) : null);
  return wrap(pageHead('Le club', site.tagline || ''),
    h('div', { class: 'stack' }, history, otherSections.map((s) => { const img = mediaUrl(s.image); return h('section', { class: 'panel' }, h('h2', s.title), img ? h('img', { class: 'cover', src: img, alt: '' }) : null, h('div', { class: 'prose' }, h('p', s.content))); })),
    communitySection(),
    team.length ? [h('h2', { style: { marginTop: '40px' } }, 'L\'équipe dirigeante'), h('div', { class: 'team' }, team.map((m) => { const p = ps[m.player_id]; const img = mediaUrl(p?.photo); return h('article', null, img ? h('img', { src: img, alt: '' }) : h('div', { class: 'ph' }, (p?.display_name ?? '?')[0]), h('h3', p?.display_name ?? 'Membre'), h('div', { class: 'small', style: { color: 'var(--gold)' } }, m.role_title), m.bio ? h('p', { class: 'small' }, m.bio) : null); }))] : null,
    sponsors.length ? [h('h2', { style: { marginTop: '40px' } }, 'Partenaires'), h('div', { class: 'sponsors' }, sponsors.map((s) => { const img = mediaUrl(s.logo); const inner = [img ? h('img', { src: img, alt: '' }) : null, s.name]; const u = safeUrl(s.website); return u ? h('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }, ...inner) : h('span', ...inner); }))] : null);
};
