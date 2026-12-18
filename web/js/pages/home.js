import { h, link, fmtNum, emptyState } from '../ui.js';
import { q, db, rpc, siteSettings, mediaUrl, state } from '../api.js';
import { ladder, fixture, newsItem, section, publishedNews, rankingRows } from './_common.js';

export default async () => {
  const [site, topResult, tournaments, news, sponsors, counts] = await Promise.all([
    siteSettings().catch(() => ({})),
    rankingRows({ p_limit: 8 }).catch(() => []),
    q(db.from('tournament_overview').select('*').in('status', ['published', 'registration_open', 'registration_closed', 'in_progress', 'awaiting_results']).order('starts_at').limit(4)).catch(() => []),
    publishedNews(4).catch(() => []),
    q(db.from('sponsors').select('id,name,logo,website').eq('is_active', true).order('sort_order').limit(12)).catch(() => []),
    Promise.all([
      db.from('players').select('id', { count: 'exact', head: true }),
      db.from('tournaments').select('id', { count: 'exact', head: true }).eq('status', 'completed'),
      db.from('external_accounts').select('id', { count: 'exact', head: true }).eq('status', 'verified'),
    ]).then(([a, b, c]) => [a.count, b.count, c.count]).catch(() => [null, null, null]),
  ]);
  const rankedTop = Array.isArray(topResult) ? topResult : [];
  const top = rankedTop.length ? rankedTop : await q(db.from('players').select('id,display_name,country,photo,is_demo').eq('is_public', true).eq('status', 'active').eq('is_demo', false).order('display_name').limit(8)).then((players) => players.map((p, i) => ({ rank: i + 1, player_id: p.id, name: p.display_name, country: p.country, photo: p.photo, rating: null, games: 0, provisional: false, stale: false }))).catch(() => []);
  const stats = [[counts[0], 'joueurs'], [counts[2], 'comptes associés'], [counts[1], 'tournois terminés']].filter(([n]) => n != null);
  const accountTarget = state.player ? '/mon-espace/comptes' : '/mon-espace';
  const accountLabel = state.player ? 'Gérer mes comptes' : 'Associer Chess.com / Lichess';

  const hero = h('div', { class: 'hero' }, h('div', { class: 'wrap' },
    h('div', null,
      h('h1', site.hero_title || 'Jouez. Progressez. Rivalisez.'),
      h('p', { class: 'lead' }, site.hero_subtitle || 'Le club d\'échecs de la Faculté Polytechnique de l\'UNIKIN : classements en direct, tournois et progression de chaque joueur.'),
      h('div', { class: 'row' }, h('a', { class: 'btn', href: '#/tournois' }, 'Voir les tournois'), h('a', { class: 'btn ghost', href: '#/connexion' }, 'Rejoindre le club'), h('a', { class: 'btn ghost', href: `#${accountTarget}` }, accountLabel)),
      stats.length ? h('div', { class: 'hero-stats' }, stats.map(([n, l]) => h('div', null, h('b', fmtNum(n)), h('span', l)))) : null),
    h('div', { class: 'ladder-card' }, h('h2', 'Classement en direct', h('a', { class: 'small', href: '#/classements' }, 'Détails')), top.length ? h('p', { class: 'small' }, `${top.length} joueur(s) affiché(s) ci-dessus.`) : emptyState('Aucun joueur public', 'Le classement se remplira avec les profils du club.'))));

  const rankingPanel = h('section', { class: 'section home-ranking-first' }, h('div', { class: 'wrap' },
    h('div', { class: 'section-head' }, h('div', null, h('span', { class: 'rank-eyebrow' }, 'POLYCHESS / CLASSEMENT'), h('h2', 'Les joueurs du club')), h('a', { class: 'btn sm', href: '#/classements' }, 'Voir tous les classements')),
    top.length ? ladder(top) : emptyState('Le classement arrive bientôt', 'Les profils publics apparaîtront ici dès leur création.')));

  return h('div', null, rankingPanel, hero,
    section('Prochains tournois', tournaments.length ? h('ul', { class: 'fixtures' }, tournaments.map(fixture)) : emptyState('Aucun tournoi annoncé', 'Le prochain rendez-vous sera publié ici.'), h('a', { href: '#/tournois' }, 'Tous les tournois')),
    news.length ? section('Actualités', h('div', null, news.map(newsItem)), h('a', { href: '#/actualites' }, 'Toutes les actualités')) : null,
    sponsors.length ? section('Ils soutiennent le club', h('div', { class: 'sponsors' }, sponsors.map((s) => {
      const img = mediaUrl(s.logo);
      const inner = [img ? h('img', { src: img, alt: '' }) : null, s.name];
      return /^https?:\/\//.test(s.website ?? '') ? h('a', { href: s.website, target: '_blank', rel: 'noopener noreferrer' }, ...inner) : h('span', ...inner);
    }))) : null);
};
