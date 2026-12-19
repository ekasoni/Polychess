import { h, fmtDate, emptyState } from '../ui.js';
import { q, db, mediaUrl } from '../api.js';
import { wrap } from './_common.js';
import { archiveGallery } from './gallery-archive.js';
import { galleryCarousel } from './gallery-carousel.js';

function galleryPage(g, photos) {
  return wrap(
    h('p', { class: 'small' }, h('a', { href: '#/galeries' }, '← Toutes les galeries')),
    h('header', { class: 'gallery-detail-head' },
      g.category ? h('span', { class: 'badge' }, g.category) : null,
      h('h1', g.title),
      g.description ? h('p', { class: 'lead' }, g.description) : null,
      h('p', { class: 'small' }, `${fmtDate(g.created_on)} · ${photos.length} photo${photos.length === 1 ? '' : 's'}`)),
    photos.length ? galleryCarousel(photos, g.title) : emptyState('Galerie vide', 'Les photos arrivent bientôt.'));
}

export default async ({ params }) => {
  if (params.id === archiveGallery.id) return galleryPage(archiveGallery, archiveGallery.photos);

  const [g] = await q(db.from('galleries').select('id,title,description,category,created_on').eq('id', params.id).limit(1));
  if (!g) return wrap(h('h1', 'Galerie introuvable'), h('a', { class: 'btn', href: '#/galeries' }, 'Toutes les galeries'));
  const rows = await q(db.from('photos').select('id,file,caption').eq('gallery_id', g.id).order('sort_order').order('id').limit(300));
  const photos = rows.map((p) => ({ src: mediaUrl(p.file), caption: p.caption || '' })).filter((p) => p.src);
  return galleryPage(g, photos);
};
