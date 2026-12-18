import { h, link, avatar, badge, fmtDate, fmtRating, fmtNum, CATEGORY, PLATFORM, ACCOUNT_STATUS, emptyState, T_STATUS, AWARD } from '../ui.js';
import { q, db, rpc } from '../api.js';
import { wrap, pageHead } from './_common.js';
import { countryLabel } from '../countries.js';

function svgSpark(points) {
  if (points.length < 2) return null;
  const NS = 'http://www.w3.org/2000/svg';
  const min = Math.min(...points); const max = Math.max(...points); const span = max - min || 1;
  const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('class', 'spark'); svg.setAttribute('viewBox', '0 0 100 36'); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Évolution de ${Math.round(min)} à ${Math.round(max)}`);
  const pl = document.createElementNS(NS, 'polyline');
  pl.setAttribute('points', points.map((v, i) => `${(i / (points.length - 1)) * 100},${34 - ((v - min) / span) * 32}`).join(' '));
  svg.append(pl); return svg;
}

export default async ({ params }) => {
  const id = params.id;
  const [rows, accounts, snaps, awards, regs] = await Promise.all([
    q(db.from('players').select('id,display_name,country,photo,bio,category,joined_at,is_demo,status').eq('id', id).limit(1)),
    q(db.from('external_accounts').select('id,platform,username,status,verified_at').eq('player_id', id).eq('status', 'verified')),
    q(db.from('rating_snapshots').select('category,ref_rating,captured_at').eq('player_id', id).order('captured_at').limit(400)),
    q(db.from('monthly_awards').select('month,award,category,value').eq('player_id', id).order('month', { ascending: false }).limit(20)),
    q(db.from('registrations').select('tournament_id,polyfun_status').eq('player_id', id).eq('polyfun_status', 'registered')),
  ]);
  const p = rows[0];
  if (!p) return wrap(h('h1', 'Joueur introuvable'), h('p', 'Ce profil n\'existe pas ou n\'est pas public.'), h('a', { class: 'btn', href: '#/joueurs' }, 'Voir tous les joueurs'));
  const ratings = accounts.length ? await q(db.from('latest_external_ratings').select('platform,category,rating,games,provisional,best_rating').in('account_id', accounts.map((a) => a.id))) : [];
  const tournaments = regs.length ? await q(db.from('tournaments').select('id,name,slug,starts_at,status').in('id', regs.map((r) => r.tournament_id)).order('starts_at', { ascending: false })) : [];

  const cats = ['bullet', 'blitz', 'rapid'].map((c) => {
    const rs = ratings.filter((r) => r.category === c); if (!rs.length) return null;
    const hist = snaps.filter((s) => s.category === c).map((s) => Number(s.ref_rating));
    const ref = hist.length ? hist[hist.length - 1] : Math.round(rs.reduce((a, r) => a + r.rating, 0) / rs.length);
    return h('div', { class: 'rating-box' }, h('div', { class: 'k' }, CATEGORY[c]), h('div', { class: 'v' }, fmtRating(ref)),
      h('div', { class: 'parts' }, rs.map((r) => h('span', `${PLATFORM[r.platform]} ${fmtRating(r.rating)}${r.provisional ? ' (provisoire)' : ''}`))), svgSpark(hist));
  }).filter(Boolean);

  return wrap(
    h('div', { class: 'profile-head' }, avatar({ photo: p.photo, name: p.display_name }, 'lg'),
      h('div', null, h('h1', { style: { marginBottom: '4px' } }, p.display_name), h('div', { class: 'row' }, p.category ? h('span', { class: 'badge gold' }, p.category) : null, p.country ? h('span', { class: 'badge' }, countryLabel(p.country)) : null, p.is_demo ? h('span', { class: 'badge warn' }, 'Profil de démonstration') : null),
        p.joined_at ? h('p', { class: 'small', style: { color: 'var(--dim)' } }, `Membre depuis ${fmtDate(p.joined_at)}`) : null)),
    p.bio ? h('div', { class: 'prose' }, h('p', p.bio)) : null,
    h('h2', 'Classements'), cats.length ? h('div', { class: 'rating-grid' }, cats) : emptyState('Pas encore classé', 'Ce joueur n\'a pas encore de compte Chess.com ou Lichess vérifié.'),
    accounts.length ? h('p', { class: 'small', style: { marginTop: '12px' } }, 'Comptes vérifiés : ', accounts.map((a, i) => [i ? ', ' : '', `${PLATFORM[a.platform]} (${a.username})`])) : null,
    awards.length ? [h('h2', 'Récompenses'), h('div', null, awards.map((a) => h('div', { class: 'award' }, h('span', { class: 'trophy', 'aria-hidden': 'true' }, '🏆'), h('div', null, h('strong', AWARD[a.award] ?? a.award), h('div', { class: 'small', style: { color: 'var(--dim)' } }, a.month)), h('span', a.value != null ? fmtNum(a.value, 1) : ''))))] : null,
    tournaments.length ? [h('h2', 'Tournois'), h('ul', null, tournaments.map((t) => h('li', link(`/tournois/${t.slug}`, t.name), ' — ', fmtDate(t.starts_at))))] : null);
};
