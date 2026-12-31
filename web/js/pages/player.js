import { h, link, avatar, badge, fmtDate, fmtRating, fmtNum, CATEGORY, PLATFORM, ACCOUNT_STATUS, emptyState, T_STATUS, AWARD } from '../ui.js';
import { q, db, rpc } from '../api.js';
import { wrap, pageHead } from './_common.js';
import { countryLabel } from '../countries.js';

function trophyIcon() {
  return h('svg', {
    class: 'trophy',
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.7',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    focusable: 'false',
  },
  h('path', { d: 'M8 3h8v4a4 4 0 0 1-8 0V3Z' }),
  h('path', { d: 'M8 5H5v2a4 4 0 0 0 4 4M16 5h3v2a4 4 0 0 1-4 4' }),
  h('path', { d: 'M12 11v6M8 21h8M9 17h6' }));
}

const PLATFORM_ICON = {
  chesscom: 'assets/community/chessdotcom.svg',
  lichess: 'assets/community/lichess.svg',
};

function shortDate(value) {
  return new Intl.DateTimeFormat('fr-CD', { day: 'numeric', month: 'short' }).format(new Date(value));
}

function platformMetric(accountRating) {
  const rating = fmtRating(accountRating.rating);
  const label = PLATFORM[accountRating.platform] + ' : ' + rating + (accountRating.provisional ? ' (provisoire)' : '');
  return h('span', { class: 'rating-source', role: 'img', title: label, 'aria-label': label },
    h('img', { src: PLATFORM_ICON[accountRating.platform], alt: '', 'aria-hidden': 'true' }),
    h('strong', rating),
    accountRating.provisional ? h('span', { class: 'rating-source-status', 'aria-hidden': 'true' }, 'p') : null);
}

function svgSpark(values, category) {
  if (values.length < 2) return h('p', { class: 'rating-history-empty' }, 'Historique Elo insuffisant pour afficher une courbe.');

  const shown = values.slice(-24);
  const min = Math.min(...shown);
  const max = Math.max(...shown);
  const range = max - min;
  const width = 320;
  const left = 8;
  const right = width - left;
  const top = 10;
  const bottom = 76;
  const coords = shown.map((value, index) => ({
    x: left + (index / (shown.length - 1)) * (right - left),
    y: range ? bottom - ((value - min) / range) * (bottom - top) : (top + bottom) / 2,
  }));
  const last = coords[coords.length - 1];
  const line = coords.map((point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ');
  const area = `M${coords[0].x.toFixed(1)},${bottom} ${line} L${last.x.toFixed(1)},${bottom} Z`;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'rating-chart');
  svg.setAttribute('viewBox', `0 0 ${width} 90`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Elo ${CATEGORY[category]} : de ${fmtRating(shown[0])} à ${fmtRating(shown[shown.length - 1])}, entre ${fmtRating(min)} et ${fmtRating(max)} sur ${shown.length} relevés récents.`);

  const make = (tag, attrs) => {
    const node = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
  };
  [top, (top + bottom) / 2, bottom].forEach((y) => svg.append(make('line', {
    class: 'rating-chart-grid', x1: left, x2: right, y1: y, y2: y,
  })));
  svg.append(
    make('path', { class: 'rating-chart-area', d: area }),
    make('path', { class: 'rating-chart-line', d: line }),
    make('circle', { class: 'rating-chart-point', cx: coords[0].x, cy: coords[0].y, r: 3 }),
    make('circle', { class: 'rating-chart-point rating-chart-point--current', cx: last.x, cy: last.y, r: 4 }),
  );
  return svg;
}

export default async ({ params }) => {
  const id = params.id;
  const [rows, accounts, snaps, awards, regs, tournamentResults] = await Promise.all([
    q(db.from('players').select('id,display_name,country,photo,bio,category,joined_at,is_demo,status').eq('id', id).limit(1)),
    q(db.from('external_accounts').select('id,platform,username,status,verified_at').eq('player_id', id).eq('status', 'verified')),
    q(db.from('rating_snapshots').select('category,ref_rating,captured_at').eq('player_id', id).order('captured_at', { ascending: false }).limit(120)),
    q(db.from('monthly_awards').select('month,award,category,value').eq('player_id', id).order('month', { ascending: false }).limit(20)),
    q(db.from('registrations').select('tournament_id,polyfun_status').eq('player_id', id)),
    q(db.from('tournament_standings').select('tournament_id,rank,score,source').eq('player_id', id)),
  ]);
  const p = rows[0];
  if (!p) return wrap(h('h1', 'Joueur introuvable'), h('p', 'Ce profil n\'existe pas ou n\'est pas public.'), h('a', { class: 'btn', href: '#/joueurs' }, 'Voir tous les joueurs'));
  const ratings = accounts.length ? await q(db.from('latest_external_ratings').select('platform,category,rating,games,provisional,best_rating').in('account_id', accounts.map((a) => a.id))) : [];
  const tournamentIds = [...new Set([...regs, ...tournamentResults].map((row) => row.tournament_id))];
  const tournaments = tournamentIds.length ? await q(db.from('tournaments').select('id,name,slug,starts_at,status').in('id', tournamentIds).order('starts_at', { ascending: false })) : [];
  const resultByTournament = new Map();
  for (const row of tournamentResults) {
    const existing = resultByTournament.get(row.tournament_id);
    if (!existing || row.source === 'appariements' || row.source === 'manuel') resultByTournament.set(row.tournament_id, row);
  }

  const cats = ['bullet', 'blitz', 'rapid'].map((c) => {
    const rs = ratings.filter((r) => r.category === c); if (!rs.length) return null;
    const history = snaps.filter((s) => s.category === c && s.ref_rating != null).reverse().slice(-24);
    const hist = history.map((s) => Number(s.ref_rating)).filter(Number.isFinite);
    const ref = hist.length ? hist[hist.length - 1] : Math.round(rs.reduce((a, r) => a + r.rating, 0) / rs.length);
    const delta = hist.length > 1 ? hist[hist.length - 1] - hist[0] : null;
    const deltaLabel = (delta > 0 ? '+' : delta < 0 ? '−' : '') + fmtNum(Math.abs(delta)) + ' Elo';
    const min = hist.length ? Math.min(...hist) : null;
    const max = hist.length ? Math.max(...hist) : null;
    return h('article', { class: 'rating-box' },
      h('div', { class: 'rating-box-top' },
        h('span', { class: 'k' }, CATEGORY[c]),
        delta == null ? null : h('span', { class: 'rating-trend ' + (delta > 0 ? 'is-up' : delta < 0 ? 'is-down' : ''), 'aria-label': 'Écart sur les relevés affichés : ' + deltaLabel }, deltaLabel)),
      h('div', { class: 'rating-box-current' },
        h('span', { class: 'rating-box-label' }, 'Elo PolyChess'),
        h('strong', { class: 'v' }, fmtRating(ref))),
      h('div', { class: 'parts', 'aria-label': 'Cotes externes' }, rs.map(platformMetric)),
      h('div', { class: 'rating-history' },
        svgSpark(hist, c),
        hist.length > 1 ? h('div', { class: 'rating-history-caption' },
          h('span', 'Relevés · ' + shortDate(history[0].captured_at) + ' – ' + shortDate(history[history.length - 1].captured_at)),
          h('span', 'Min ' + fmtRating(min) + ' · max ' + fmtRating(max))) : null));
  }).filter(Boolean);

  return wrap(
    h('div', { class: 'profile-head' }, avatar({ photo: p.photo, name: p.display_name }, 'lg'),
      h('div', null, h('h1', { style: { marginBottom: '4px' } }, p.display_name), h('div', { class: 'row' }, p.category ? h('span', { class: 'badge gold' }, p.category) : null, p.country ? h('span', { class: 'badge' }, countryLabel(p.country)) : null, p.is_demo ? h('span', { class: 'badge warn' }, 'Profil de démonstration') : null),
        p.joined_at ? h('p', { class: 'small', style: { color: 'var(--dim)' } }, `Membre depuis ${fmtDate(p.joined_at)}`) : null)),
    p.bio ? h('div', { class: 'prose' }, h('p', p.bio)) : null,
    h('h2', 'Classements'), cats.length ? h('div', { class: 'rating-grid' }, cats) : emptyState('Pas encore classé', 'Ce joueur n\'a pas encore de compte Chess.com ou Lichess vérifié.'),
    accounts.length ? h('div', { class: 'profile-accounts', 'aria-label': 'Comptes vérifiés' },
      h('span', { class: 'profile-accounts-label' }, 'Comptes vérifiés'),
      accounts.map((account) => h('span', {
        class: 'profile-account-chip', role: 'img',
        title: `${PLATFORM[account.platform]} : ${account.username}`,
        'aria-label': `${PLATFORM[account.platform]} : ${account.username}`,
      }, h('img', { src: PLATFORM_ICON[account.platform], alt: '', 'aria-hidden': 'true' }), h('span', account.username)))) : null,
    awards.length ? [h('h2', 'Récompenses'), h('div', null, awards.map((a) => h('div', { class: 'award' }, trophyIcon(), h('div', null, h('strong', AWARD[a.award] ?? a.award), h('div', { class: 'small', style: { color: 'var(--dim)' } }, a.month)), h('span', a.value != null ? fmtNum(a.value, 1) : ''))))] : null,
    tournaments.length ? [h('h2', 'Tournois'), h('ul', null, tournaments.map((t) => {
      const result = resultByTournament.get(t.id);
      return h('li', { class: 'player-tournament-history-item' }, link(`/tournois/${t.slug}`, t.name), ' — ', fmtDate(t.starts_at), result ? h('span', { class: 'player-tournament-result' }, 'Rang ' + (result.rank ?? '—') + ' · ' + fmtNum(result.score, 1) + ' pt') : h('span', { class: 'player-tournament-result is-pending' }, 'Participation'));
    }))] : null);
};
