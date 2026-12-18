import { h, fmtDate } from '../ui.js';
import { q, db, rpc, mediaUrl } from '../api.js';
import { wrap } from './_common.js';

export default async ({ params }) => {
  const rows = await q(db.from('news').select('id,title,slug,content,excerpt,image,category,views,published_at,created_at').eq('slug', params.slug).eq('is_published', true).limit(1));
  const n = rows[0];
  if (!n) return wrap(h('h1', 'Article introuvable'), h('a', { class: 'btn', href: '#/actualites' }, 'Toutes les actualités'));
  rpc('increment_news_views', { p_id: n.id }).catch(() => {});
  const img = mediaUrl(n.image);
  return wrap(h('p', { class: 'small' }, h('a', { href: '#/actualites' }, '← Actualités')), h('h1', n.title),
    h('p', { class: 'small', style: { color: 'var(--dim)' } }, [fmtDate(n.published_at ?? n.created_at), n.category].filter(Boolean).join(' — ')),
    img ? h('img', { class: 'cover', src: img, alt: '' }) : null, h('div', { class: 'prose' }, (n.content ?? '').split(/\n{2,}/).map((p) => h('p', p))));
};
