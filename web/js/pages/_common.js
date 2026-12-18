// Éléments partagés par les pages publiques.
import { h, link, avatar, fmtRating, fmtDate, badge, T_STATUS, FORMAT, VENUE, CATEGORY, PLATFORM, emptyState, safeUrl } from '../ui.js';
import { mediaUrl, db, q, rpc } from '../api.js';

export const pageHead = (title, lead, actions) => h('div', { class: 'page-head' }, h('div', null, h('h1', title), lead ? h('p', { class: 'lead' }, lead) : null), actions ?? null);
export const section = (title, body, more) => h('section', { class: 'section' }, h('div', { class: 'wrap' }, h('div', { class: 'section-head' }, h('h2', title), more ?? null), body));
export const wrap = (...kids) => h('div', { class: 'wrap section' }, ...kids);

const SOURCE = { chesscom: 'Chess.com', lichess: 'Lichess', moyenne: 'Moyenne Chess.com + Lichess', interne: 'Classement du club' };
export const sourceLabel = (s) => SOURCE[s] ?? s ?? '';

/** Échelle de classement (liste ordonnée) à partir des lignes de rankings(). */
export function ladder(rows, { showGain = false } = {}) {
  if (!rows?.length) return emptyState('Pas encore de classement', 'Les joueurs apparaîtront dès que leurs premières cotes publiques seront importées.');
  return h('ol', { class: 'ladder' }, rows.map((r) => h('li', null,
    h('span', { class: 'pos' }, r.rank),
    h('a', { class: 'who', href: `#/joueurs/${r.player_id}` }, avatar(r), h('span', r.name)),
    h('div', { class: 'elo' }, fmtRating(r.rating), h('small', showGain && r.gain != null ? `${r.gain > 0 ? '+' : ''}${Math.round(r.gain)} sur la période` : (r.rating == null ? 'En attente de cote' : r.provisional ? 'provisoire' : r.stale ? 'à actualiser' : `${r.games ?? 0} parties`))))));
}

export function fixture(t) {
  const d = t.starts_at ? new Date(t.starts_at) : null;
  const [lbl, tone] = T_STATUS[t.status] ?? [t.status, ''];
  return h('li', { class: 'fixture' },
    h('div', { class: 'sq', 'aria-hidden': 'true' }, h('b', d ? String(d.getDate()) : '—'), h('span', d ? new Intl.DateTimeFormat('fr-FR', { month: 'short' }).format(d) : '')),
    h('div', null, h('h3', link(`/tournois/${t.slug}`, t.name)),
      h('div', { class: 'meta' }, h('span', VENUE[t.venue] ?? t.venue), t.platform ? h('span', PLATFORM[t.platform]) : null, t.category ? h('span', CATEGORY[t.category]) : null,
        t.venue === 'in_person' && t.location ? h('span', t.location) : null, h('span', `${t.registered ?? 0} inscrit${(t.registered ?? 0) > 1 ? 's' : ''}`))),
    h('span', { class: `badge ${tone}` }, lbl));
}

export function newsItem(n) {
  const img = mediaUrl(n.image);
  return h('article', { class: 'news-item' },
    img ? h('img', { src: img, alt: '', loading: 'lazy' }) : h('div', { class: 'ph' }),
    h('div', null, h('h3', link(`/actualites/${n.slug}`, n.title)), h('div', { class: 'small', style: { color: 'var(--dim)' } }, fmtDate(n.published_at ?? n.created_at)), n.excerpt ? h('p', { style: { margin: '6px 0 0' } }, n.excerpt) : null));
}

export const publishedNews = (limit = 20) => q(db.from('news').select('id,title,slug,excerpt,image,category,published_at,created_at,views').eq('is_published', true).order('published_at', { ascending: false, nullsFirst: false }).limit(limit));
export const rankingRows = (args) => rpc('rankings', { p_scope: 'reference', p_category: 'blitz', p_eligible_only: false, p_limit: 50, ...args });
export { safeUrl };
