import { h, fmtDate, emptyState } from '../ui.js';
import { q, db, mediaUrl } from '../api.js';
import { wrap } from './_common.js';

export default async ({ params }) => {
  const [g] = await q(db.from('galleries').select('id,title,description,created_on').eq('id', params.id).limit(1));
  if (!g) return wrap(h('h1', 'Galerie introuvable'), h('a', { class: 'btn', href: '#/galeries' }, 'Toutes les galeries'));
  const photos = await q(db.from('photos').select('id,file,caption').eq('gallery_id', g.id).order('sort_order').order('id').limit(300));
  return wrap(h('p', { class: 'small' }, h('a', { href: '#/galeries' }, '← Galeries')), h('h1', g.title), g.description ? h('p', { class: 'lead' }, g.description) : null,
    photos.length ? h('div', { class: 'photo-grid' }, photos.map((p) => { const u = mediaUrl(p.file); return h('a', { href: u, target: '_blank', rel: 'noopener', title: p.caption ?? '' }, h('img', { src: u, alt: p.caption ?? '', loading: 'lazy' })); })) : emptyState('Galerie vide', 'Les photos arrivent bientôt.'));
};
