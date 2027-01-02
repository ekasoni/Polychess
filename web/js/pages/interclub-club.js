// Fiche club interclubs : présentation, membres, rôles, disponibilité,
// rencontres du club et organisation d'une nouvelle confrontation.
import { h, link, avatar, badge, fmtDate, fmtRating, emptyState, modal, field, readForm, busy, toast, confirmDialog, dataTable } from '../ui.js';
import { q, db, rpc, state, mediaUrl } from '../api.js';
import { icon } from '../icons.js';
import { pageHead, section, wrap, rankingRows } from './_common.js';
import { CLUB_ROLE, matchCard } from './interclubs.js';

const loadPlayers = async () => {
  const [players, ranks] = await Promise.all([
    q(db.from('players').select('id,display_name,photo,country').eq('is_public', true).eq('status', 'active').order('display_name').limit(300)).catch(() => []),
    rankingRows({ p_limit: 300 }).catch(() => []),
  ]);
  const elo = Object.fromEntries((Array.isArray(ranks) ? ranks : []).map((r) => [r.player_id, r.rating]));
  return (players ?? []).map((p) => ({ ...p, rating: elo[p.id] ?? null }));
};

export default async ({ params }) => {
  const slug = params.slug;
  const [clubRows, members, matches] = await Promise.all([
    q(db.from('clubs').select('*').eq('slug', slug).limit(1)).catch(() => []),
    q(db.from('club_members').select('id,role,is_available,player_id,joined_at').eq('club_id', (await q(db.from('clubs').select('id').eq('slug', slug).limit(1)).catch(() => []))[0]?.id ?? -1).limit(300)).catch(() => []),
    q(db.from('club_match_overview').select('*').or(`home_club_slug.eq.${slug},away_club_slug.eq.${slug}`).order('scheduled_at', { ascending: false, nullsFirst: false }).limit(20)).catch(() => []),
  ]);
  const club = clubRows?.[0];
  if (!club) return wrap(h('h1', 'Club introuvable'), h('p', 'Ce club n\'existe pas ou a été retiré.'), link('/interclubs', 'Voir tous les clubs'));
  const logo = mediaUrl(club.logo);
  const mine = state.player ? (members ?? []).find((m) => String(m.player_id) === String(state.player.id)) : null;
  const isManager = state.admin || mine?.role === 'manager' || mine?.role === 'captain';

  // Détails joueurs des membres
  const memberIds = (members ?? []).map((m) => m.player_id);
  const [playerRows, ranks] = await Promise.all([
    memberIds.length ? q(db.from('players').select('id,display_name,photo,country').in('id', memberIds)).catch(() => []) : [],
    rankingRows({ p_limit: 300 }).catch(() => []),
  ]);
  const byId = Object.fromEntries((playerRows ?? []).map((p) => [p.id, p]));
  const elo = Object.fromEntries((Array.isArray(ranks) ? ranks : []).map((r) => [r.player_id, r.rating]));
  const memberRows = (members ?? []).map((m) => ({ ...m, player: byId[m.player_id], rating: elo[m.player_id] ?? null }))
    .sort((a, b) => fmtRating(b.rating) - fmtRating(a.rating));

  const membersTable = dataTable({
    rows: memberRows, empty: 'Aucun membre pour le moment.',
    columns: [
      { label: 'Joueur', render: (r) => h('a', { class: 'row', href: `#/joueurs/${r.player_id}` }, avatar(r.player), r.player?.display_name ?? 'Joueur') },
      { label: 'Elo (club)', num: true, render: (r) => fmtRating(r.rating) },
      { label: 'Rôle', render: (r) => badge(CLUB_ROLE, r.role) },
      { label: 'Disponible', render: (r) => r.is_available ? 'Oui' : 'Non' },
      ...(isManager ? [{ label: 'Actions', render: (r) => h('span', { class: 'row' },
        h('button', { class: 'btn ghost sm', type: 'button', onclick: async (e) => {
          const next = r.role === 'manager' ? 'captain' : r.role === 'captain' ? 'member' : 'manager';
          const ok = await busy(e.currentTarget, () => rpc('club_set_member_role', { p_club: club.id, p_player: r.player_id, p_role: next }), { success: 'Rôle mis à jour.' });
          if (ok !== undefined) location.reload();
        } }, 'Rôle'),
        h('button', { class: 'btn ghost sm', type: 'button', onclick: async () => {
          if (await confirmDialog(`Retirer ${r.player?.display_name ?? 'ce membre'} du club ?`, { confirmLabel: 'Retirer', danger: true })) {
            const ok = await busy(null, () => rpc('club_remove_member', { p_club: club.id, p_player: r.player_id }), { success: 'Membre retiré.' });
            if (ok !== undefined) location.reload();
          }
        } }, 'Retirer')) }] : []),
    ],
  });

  const addMember = async () => {
    const players = await loadPlayers();
    const options = players.filter((p) => !memberIds.includes(p.id)).map((p) => ({ value: p.id, label: p.display_name }));
    if (!options.length) { toast('Tous les joueurs publics sont déjà membres.', 'warn'); return; }
    const form = h('form', { class: 'form-grid' },
      field({ label: 'Joueur', name: 'player_id', type: 'select', options, required: true }),
      field({ label: 'Rôle', name: 'role', type: 'select', options: [{ value: 'member', label: 'Membre' }, { value: 'captain', label: 'Capitaine' }, { value: 'manager', label: 'Responsable' }], value: 'member' }));
    modal({ title: `Ajouter un membre — ${club.name}`, body: form, actions: [
      { label: 'Annuler', class: 'ghost', value: null },
      { label: 'Ajouter', onClick: async (close) => {
        if (!form.reportValidity()) return;
        const v = readForm(form);
        const r = await busy(null, () => rpc('club_add_member', { p_club: club.id, p_player: v.player_id, p_role: v.role }), { success: 'Membre ajouté.' });
        if (r !== undefined) { close(true); location.reload(); }
      } },
    ] });
  };

  return wrap(
    pageHead(club.name, club.description ?? null,
      h('span', { class: 'row' },
        logo ? h('img', { class: 'interclub-logo lg', src: logo, alt: '' }) : null,
        isManager ? h('button', { class: 'btn', type: 'button', onclick: addMember }, 'Ajouter un membre') : null,
        isManager ? h('a', { class: 'btn ghost', href: `#/interclubs/nouvelle?club=${club.id}` }, 'Organiser une rencontre') : null)),
    h('div', { class: 'meta interclub-club-meta' },
      club.city ? h('span', null, icon('pin'), ' ', club.city) : null,
      club.contact_name ? h('span', `Responsable : ${club.contact_name}`) : null,
      h('span', `${memberRows.length} membre${memberRows.length > 1 ? 's' : ''}`),
      h('span', `${memberRows.filter((m) => m.is_available).length} disponible${memberRows.filter((m) => m.is_available).length > 1 ? 's' : ''}`),
      h('span', `Créé le ${fmtDate(club.created_at)}`)),
    mine ? h('div', { class: 'panel interclub-availability' },
      h('p', null, h('strong', 'Ma disponibilité : '), mine.is_available ? 'disponible pour les rencontres' : 'actuellement indisponible'),
      h('button', { class: 'btn ghost sm', type: 'button', onclick: async (e) => {
        const ok = await busy(e.currentTarget, () => rpc('club_set_availability', { p_club: club.id, p_available: !mine.is_available }), { success: 'Disponibilité mise à jour.' });
        if (ok !== undefined) location.reload();
      } }, mine.is_available ? 'Me déclarer indisponible' : 'Me déclarer disponible')) : null,
    section('Effectif du club', membersTable),
    section('Rencontres du club', (matches ?? []).length ? h('div', { class: 'grid cols-2' }, (matches ?? []).map(matchCard)) : emptyState('Aucune rencontre', 'Aucune confrontation n\'a encore été organisée avec ce club.')),
  );
};
