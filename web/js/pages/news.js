import { h, link, fmtDate, emptyState } from '../ui.js';
import { mediaUrl } from '../api.js';
import { publishedNews, newsItem, pageHead, wrap } from './_common.js';

export default async () => {
  const news = await publishedNews(60);
  if (!news.length) return wrap(pageHead('Actualités'), emptyState('Pas encore d\'actualité', 'Les nouvelles du club seront publiées ici.'));
  const [first, ...rest] = news; const img = mediaUrl(first.image);
  return wrap(pageHead('Actualités', 'Les nouvelles du club.'),
    h('article', { class: 'feature' }, img ? h('img', { src: img, alt: '' }) : h('div', { class: 'ph' }), h('div', { class: 'body' }, h('div', { class: 'small', style: { color: 'var(--dim)' } }, fmtDate(first.published_at ?? first.created_at)), h('h3', link(`/actualites/${first.slug}`, first.title)), first.excerpt ? h('p', first.excerpt) : null)),
    h('div', { style: { marginTop: '24px' } }, rest.map(newsItem)));
};
