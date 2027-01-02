// Classements interclubs : championnat par équipes (points de match,
// victoires/nulles/défaites, points individuels) et classement individuel
// des joueurs ayant disputé des rencontres en présentiel.
import { h, link, avatar, fmtRating, emptyState } from '../ui.js';
import { q, db } from '../api.js';
import { pageHead, section, wrap } from './_common.js';
import { fmtScore } from './interclubs.js';

const downloadCsv = (filename, rows) => {
  const esc = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
  const blob = new Blob([rows.map((r) => r.map(esc).join(';')).join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = h('a', { href: URL.createObjectURL(blob), download: filename });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};

export default async () => {
  const [clubs, players, playerRows] = await Promise.all([
    q(db.from('club_match_standings').select('*').order('match_points', { ascending: false }).order('individual_points', { ascending: false }).limit(100)).catch(() => []),
    q(db.from('club_player_standings').select('*').order('points', { ascending: false }).limit(100)).catch(() => []),
    q(db.from('players').select('id,display_name,photo').limit(300)).catch(() => []),
  ]);
  const byId = Object.fromEntries((playerRows ?? []).map((p) => [p.id, p]));
  const clubNameById = Object.fromEntries((clubs ?? []).map((c) => [String(c.club_id), c.club_name]));
  const clubBody = (clubs ?? []).length
    ? h('div', { class: 'table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, ['#', 'Club', 'Joués', 'V', 'N', 'D', 'Pts individuels', 'Pts de match'].map((t) => h('th', t)))),
        h('tbody', null, (clubs ?? []).map((s, i) => h('tr', null,
          h('td', String(i + 1)), h('td', null, link(`/interclubs/clubs/${s.slug}`, s.club_name)),
          h('td', String(s.played)), h('td', String(s.won)), h('td', String(s.drawn)), h('td', String(s.lost)),
          h('td', fmtScore(s.individual_points)), h('td', h('strong', fmtScore(s.match_points))))))))
    : emptyState('Aucun classement pour le moment', 'Le classement apparaîtra dès la validation d\'une première rencontre.');
  const playerBody = (players ?? []).length
    ? h('div', { class: 'table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, ['#', 'Joueur', 'Club', 'Parties', 'V', 'N', 'D', 'Points', 'Performance moy.'].map((t) => h('th', t)))),
        h('tbody', null, (players ?? []).map((s, i) => { const p = byId[s.player_id]; return h('tr', null,
          h('td', String(i + 1)),
          h('td', null, h('a', { class: 'row', href: `#/joueurs/${s.player_id}` }, avatar(p ?? { display_name: s.display_name, photo: s.photo }), s.display_name ?? p?.display_name ?? 'Joueur')),
          h('td', clubNameById[String(s.club_id)] ?? '—'), h('td', String(s.played)), h('td', String(s.wins)), h('td', String(s.draws)), h('td', String(s.losses)),
          h('td', h('strong', fmtScore(s.points))), h('td', s.performance != null ? fmtRating(s.performance) : '—')); }))))
    : emptyState('Aucun joueur classé', 'Les joueurs apparaîtront ici après leurs premières parties en présentiel.');

  const exportClubs = (clubs ?? []).length ? h('button', { class: 'btn ghost sm', type: 'button', onclick: () => downloadCsv('classement-interclubs-clubs.csv',
    [['Club', 'Joués', 'Victoires', 'Nulles', 'Défaites', 'Points individuels', 'Points de match'],
     ...(clubs ?? []).map((s) => [s.club_name, s.played, s.won, s.drawn, s.lost, s.individual_points, s.match_points])]) }, 'Exporter le classement (CSV)') : null;
  const exportPlayers = (players ?? []).length ? h('button', { class: 'btn ghost sm', type: 'button', onclick: () => downloadCsv('classement-interclubs-joueurs.csv',
    [['Joueur', 'Club', 'Parties', 'Victoires', 'Nulles', 'Défaites', 'Points', 'Performance moyenne'],
     ...(players ?? []).map((s) => [s.display_name ?? byId[s.player_id]?.display_name ?? '', clubNameById[String(s.club_id)] ?? '', s.played, s.wins, s.draws, s.losses, s.points, s.performance ?? ''])]) }, 'Exporter (CSV)') : null;

  return wrap(
    pageHead('Classements interclubs', 'Points de match et points individuels sont comptabilisés séparément : le barème collectif ne se confond pas avec le score des échiquiers.', link('/interclubs', '← Tableau de bord')),
    section('Championnat par équipes', clubBody, exportClubs),
    section('Classement individuel', playerBody, exportPlayers));
};
