import { h, fmtDate, emptyState } from '../ui.js';
import { q, db, mediaUrl } from '../api.js';
import { pageHead, wrap } from './_common.js';
import { archiveGallery } from './gallery-archive.js';

function galleryCard(g, { href, cover, count } = {}) {
  const img = cover ? (cover.startsWith('/') ? cover : mediaUrl(cover)) : null;
  return h('a', { class: 'panel gallery-card', href, style: { textDecoration: 'none', color: 'inherit' } },
    img ? h('img', { src: img, alt: g.title, loading: 'lazy' }) : null,
    h('div', { class: 'gallery-card-body' },
      h('div', { class: 'gallery-card-meta' }, g.category ? h('span', { class: 'badge' }, g.category) : null, h('span', { class: 'small' }, fmtDate(g.created_on))),
      h('h2', g.title),
      g.description ? h('p', { class: 'small gallery-card-description' }, g.description) : null,
      count != null ? h('span', { class: 'small gallery-card-count' }, `${count} photos · Voir le carrousel →`) : null));
}

export default async () => {
  const gs = await q(db.from('galleries').select('id,title,description,cover,category,created_on').order('created_on', { ascending: false }).limit(100));
  const archivedCard = galleryCard(archiveGallery, {
    href: `#/galeries/${archiveGallery.id}`,
    cover: archiveGallery.photos[0].src,
    count: archiveGallery.photos.length,
  });
  const galleryCards = gs.map((g) => galleryCard(g, { href: `#/galeries/${g.id}`, cover: g.cover }));
  return wrap(pageHead('Galeries', 'Les photos et les histoires du club, à parcourir en images.'),
    h('div', { class: 'grid cols-3 gallery-list' }, archivedCard, ...galleryCards),
    !galleryCards.length ? emptyState('D’autres galeries arrivent bientôt', 'Les nouvelles photos des tournois et de la vie du club seront publiées ici.') : null);
};
