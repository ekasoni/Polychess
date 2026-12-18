import { h, link, fmtDate, emptyState } from '../ui.js';
import { q, db, mediaUrl } from '../api.js';
import { pageHead, wrap } from './_common.js';

export default async () => {
  const gs = await q(db.from('galleries').select('id,title,description,cover,category,created_on').order('created_on', { ascending: false }).limit(100));
  if (!gs.length) return wrap(pageHead('Galeries'), emptyState('Aucune galerie', 'Les photos des tournois et des soirées du club seront publiées ici.'));
  return wrap(pageHead('Galeries', 'Photos des tournois et de la vie du club.'), h('div', { class: 'grid cols-3' }, gs.map((g) => {
    const img = mediaUrl(g.cover);
    return h('a', { class: 'panel', href: `#/galeries/${g.id}`, style: { textDecoration: 'none', color: 'inherit' } }, img ? h('img', { src: img, alt: '', loading: 'lazy', style: { width: '100%', aspectRatio: '4/3', objectFit: 'cover', marginBottom: '10px' } }) : null, h('h3', { style: { margin: 0 } }, g.title), h('div', { class: 'small', style: { color: 'var(--dim)' } }, fmtDate(g.created_on)));
  })));
};
