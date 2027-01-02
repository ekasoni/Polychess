// Page d'une rencontre interclubs : confirmations, compositions des
// équipes, appariements par manche, feuille de match numérique, saisie
// et validation des résultats, score final et historique.
import { h, link, avatar, badge, fmtDateTime, fmtRating, emptyState, modal, field, readForm, busy, toast, confirmDialog, tabs } from '../ui.js';
import { q, db, rpc, state } from '../api.js';
import { icon } from '../icons.js';
import { wrap, rankingRows } from './_common.js';
import { MATCH_STATUS, ROUND_STATUS, fmtScore } from './interclubs.js';
import { RESULT_LABELS, suggestOrder, lineupIssues, roundScore } from '../interclubs-model.js';

const RESULT_OPTIONS = Object.entries(RESULT_LABELS).map(([value, label]) => ({ value, label }));
const playerLabel = (p) => p ? `${p.display_name}${p.rating != null ? ` (${fmtRating(p.rating)})` : ''}` : '—';
const downloadCsv = (filename, rows) => {
  const esc = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
  const blob = new Blob([rows.map((r) => r.map(esc).join(';')).join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = h('a', { href: URL.createObjectURL(blob), download: filename });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};

export default async ({ params }) => {
  const matchId = Number(params.id);
  const [matchRows, rounds, boards, lineupsHome, lineupsAway, membersHome, membersAway, audit] = await Promise.all([
    q(db.from('club_match_overview').select('*').eq('id', matchId).limit(1)).catch(() => []),
    q(db.from('club_match_rounds').select('*').eq('match_id', matchId).order('round_number')).catch(() => []),
    q(db.from('club_boards').select('*').eq('match_id', matchId).order('round_id').order('board_number')).catch(() => []),
    q(db.from('club_lineups').select('*').eq('match_id', matchId).order('board_order')).catch(() => []),
    Promise.resolve([]), Promise.resolve([]), Promise.resolve([]), Promise.resolve([]),
  ]);
  const m = matchRows?.[0];
  if (!m) return wrap(h('h1', 'Rencontre introuvable'), h('p', 'Cette rencontre n\'existe pas ou a été retirée.'), link('/interclubs', 'Retour aux interclubs'));
  const allLineups = lineupsHome ?? [];
  const homeLineup = allLineups.filter((l) => l.club_id === m.home_club_id);
  const awayLineup = allLineups.filter((l) => l.club_id === m.away_club_id);

  // Membres des deux clubs (pour composer) + joueurs concernés
  const [mh, ma, ranks] = await Promise.all([
    q(db.from('club_members').select('player_id,is_available').eq('club_id', m.home_club_id).limit(300)).catch(() => []),
    q(db.from('club_members').select('player_id,is_available').eq('club_id', m.away_club_id).limit(300)).catch(() => []),
    rankingRows({ p_limit: 300 }).catch(() => []),
  ]);
  const elo = Object.fromEntries((Array.isArray(ranks) ? ranks : []).map((r) => [r.player_id, r.rating]));
  const neededIds = [...new Set([
    ...(mh ?? []).map((x) => x.player_id), ...(ma ?? []).map((x) => x.player_id),
    ...(boards ?? []).flatMap((b) => [b.home_player_id, b.away_player_id]).filter(Boolean),
    ...allLineups.map((l) => l.player_id),
  ])];
  const players = neededIds.length ? await q(db.from('players').select('id,display_name,photo,country').in('id', neededIds)).catch(() => []) : [];
  const byId = Object.fromEntries((players ?? []).map((p) => [p.id, { ...p, rating: elo[p.id] ?? null }]));
  const homeMembers = (mh ?? []).map((x) => byId[x.player_id]).filter(Boolean);
  const awayMembers = (ma ?? []).map((x) => byId[x.player_id]).filter(Boolean);

  const myPlayerId = state.player?.id ?? null;
  const myClubs = new Set([...(mh ?? []), ...(ma ?? [])].filter((x) => String(x.player_id) === String(myPlayerId)).map((x) => x.player_id ? (homeMembers.some((p) => p.id === x.player_id) ? m.home_club_id : m.away_club_id) : null));
  const canManage = state.admin || myPlayerId === m.organizer_player_id || myPlayerId === m.referee_player_id
    || [...(mh ?? []), ...(ma ?? [])].some((x) => String(x.player_id) === String(myPlayerId));
  const isHomeManager = state.admin || (myPlayerId && homeMembers.some((p) => p.id === myPlayerId) && !m.home_confirmed_at ? true : state.admin);
  const canConfirmHome = !m.home_confirmed_at && (state.admin || homeMembers.some((p) => p.id === myPlayerId));
  const canConfirmAway = !m.away_confirmed_at && (state.admin || awayMembers.some((p) => p.id === myPlayerId));
  const locked = ['validated', 'completed', 'cancelled'].includes(m.status);

  const lineupList = (rows, clubName) => rows.length ? h('ol', { class: 'interclub-lineup' }, [...rows].sort((a, b) => a.board_order - b.board_order).map((l) => h('li', null,
    h('span', { class: 'interclub-board-num' }, l.board_order < 900 ? l.board_order : 'R'),
    avatar(byId[l.player_id] ?? {}),
    h('span', null, playerLabel(byId[l.player_id]), l.is_captain ? h('span', { class: 'badge gold' }, 'Capitaine') : null, l.is_reserve ? h('span', { class: 'badge' }, 'Remplaçant') : null)))) 
    : h('p', { class: 'small dim' }, `Aucune composition publiée pour ${clubName}.`);

  function composeDialog(clubId, clubName, members, current) {
    const starters = suggestOrder(members).slice(0, m.starters_count);
    const reserves = members.filter((p) => !starters.includes(p)).slice(0, m.reserves_count);
    const selected = new Map(current.map((l) => [l.player_id, l]));
    const rowFor = (p, defaultOrder, isReserve) => {
      const cur = selected.get(p.id);
      return h('div', { class: 'interclub-compose-row' },
        avatar(p),
        h('span', { class: 'interclub-compose-name' }, playerLabel(p)),
        h('label', { class: 'small' }, 'Ordre ', h('input', { type: 'number', min: '1', max: String(m.boards_count), value: String(cur?.board_order ?? defaultOrder), disabled: isReserve ? true : null, 'data-order': p.id, style: { width: '64px' } })),
        h('label', { class: 'small' }, h('input', { type: 'checkbox', checked: cur?.is_captain ?? false, 'data-captain': p.id }), ' Capitaine'),
        h('label', { class: 'small' }, h('input', { type: 'checkbox', checked: cur ? !cur.is_reserve : !isReserve, 'data-starter': p.id }), isReserve ? ' Remplaçant' : ' Titulaire'));
    };
    const body = h('div', { class: 'stack' },
      h('p', { class: 'small dim' }, 'Ordre proposé selon l\'Elo du club. Vous pouvez ajuster l\'ordre, désigner un capitaine et choisir les remplaçants.'),
      ...starters.map((p, i) => rowFor(p, i + 1, false)),
      ...reserves.map((p) => rowFor(p, 0, true)));
    modal({ title: `Composition — ${clubName}`, wide: true, body, actions: [
      { label: 'Annuler', class: 'ghost', value: null },
      { label: 'Enregistrer la composition', onClick: async (close) => {
        const entries = [];
        let reserveIndex = 1;
        for (const p of [...starters, ...reserves]) {
          const starterEl = body.querySelector(`[data-starter="${p.id}"]`);
          const orderEl = body.querySelector(`[data-order="${p.id}"]`);
          const captainEl = body.querySelector(`[data-captain="${p.id}"]`);
          const isReserve = starterEl ? !starterEl.checked : false;
          entries.push({
            player_id: p.id,
            board_order: isReserve ? 0 : Number(orderEl?.value || 1),
            is_reserve: isReserve,
            reserve_index: reserveIndex++,
            is_captain: Boolean(captainEl?.checked),
          });
        }
        const r = await busy(null, () => rpc('club_lineup_set', { p_match: m.id, p_club: clubId, p_entries: entries }), { success: 'Composition enregistrée.' });
        if (r !== undefined) { close(true); location.reload(); }
      } },
    ] });
  }

  const boardsOfRound = (roundId) => (boards ?? []).filter((b) => b.round_id === roundId);
  function recordDialog(board) {
    const form = h('form', { class: 'form-grid' },
      field({ label: 'Résultat', name: 'result', type: 'select', options: RESULT_OPTIONS, value: board.result ?? '1-0', required: true }),
      field({ label: 'Performance (optionnel)', name: 'performance', type: 'number', min: '0', max: '4000' }),
      field({ label: 'Note de l\'arbitre', name: 'note', type: 'textarea', rows: 2, wide: true, value: board.note ?? '' }));
    modal({ title: `Échiquier ${board.board_number} — saisie du résultat`, body: form, actions: [
      { label: 'Annuler', class: 'ghost', value: null },
      { label: 'Enregistrer', onClick: async (close) => {
        if (!form.reportValidity()) return;
        const v = readForm(form);
        const r = await busy(null, () => rpc('club_record_result', { p_board: board.id, p_result: v.result, p_note: v.note, p_performance: v.performance }), { success: 'Résultat enregistré.' });
        if (r !== undefined) { close(true); location.reload(); }
      } },
    ] });
  }

  const roundPanel = (round) => {
    const rb = boardsOfRound(round.id);
    const score = roundScore(rb.map((b) => ({ result: b.result })), m.scoring ?? undefined);
    return h('div', { class: 'panel stack' },
      h('div', { class: 'row between' },
        h('h3', `Manche ${round.round_number}`),
        h('span', { class: 'row' }, badge(ROUND_STATUS, round.status),
          h('strong', `${fmtScore(score.home)} – ${fmtScore(score.away)}`))),
      rb.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'interclub-sheet' }, h('thead', null, h('tr', null, ['Éch.', `${m.home_club_name} (recevant)`, 'Couleur', `${m.away_club_name} (visiteur)`, 'Résultat', 'Points', ''].map((t) => h('th', t)))),
        h('tbody', null, rb.map((b) => h('tr', null,
          h('td', String(b.board_number)),
          h('td', null, playerLabel(byId[b.home_player_id]), b.home_is_replacement ? h('span', { class: 'badge' }, 'Rempl.') : null),
          h('td', b.home_color === 'white' ? 'Blancs' : b.home_color === 'black' ? 'Noirs' : '—'),
          h('td', null, playerLabel(byId[b.away_player_id]), b.away_is_replacement ? h('span', { class: 'badge' }, 'Rempl.') : null),
          h('td', b.result ? RESULT_LABELS[b.result] ?? b.result : 'À saisir'),
          h('td', b.result ? `${fmtScore(b.home_points)} – ${fmtScore(b.away_points)}` : '—'),
          h('td', canManage && !locked && round.status !== 'validated' ? h('button', { class: 'btn ghost sm', type: 'button', onclick: () => recordDialog(b) }, b.result ? 'Corriger' : 'Saisir') : null))))) 
        : h('p', { class: 'small dim' }, 'Aucun appariement généré pour cette manche.'),
      canManage && !locked ? h('div', { class: 'row' },
        h('button', { class: 'btn ghost sm', type: 'button', onclick: async (e) => {
          const ok = await busy(e.currentTarget, () => rpc('club_generate_pairings', { p_match: m.id, p_round: round.round_number }), { success: 'Appariements générés.' });
          if (ok !== undefined) location.reload();
        } }, rb.length ? 'Régénérer les appariements' : 'Générer les appariements'),
        round.status !== 'validated' ? h('button', { class: 'btn sm', type: 'button', onclick: async (e) => {
          const ok = await busy(e.currentTarget, () => rpc('club_validate_round', { p_round: round.id }), { success: 'Manche validée.' });
          if (ok !== undefined) location.reload();
        } }, 'Valider la manche') : null) : null);
  };

  const issues = lineupIssues({
    home: homeLineup.map((l) => ({ id: l.player_id, board_order: l.board_order, is_captain: l.is_captain })),
    away: awayLineup.map((l) => ({ id: l.player_id, board_order: l.board_order, is_captain: l.is_captain })),
    boards: m.boards_count, reserves: m.reserves_count,
  });

  const compositionTab = () => h('div', { class: 'grid cols-2' },
    h('div', { class: 'panel stack' }, h('h3', m.home_club_name), lineupList(homeLineup, m.home_club_name),
      canManage && !locked ? h('button', { class: 'btn ghost sm', type: 'button', onclick: () => composeDialog(m.home_club_id, m.home_club_name, homeMembers, homeLineup) }, 'Composer l\'équipe') : null),
    h('div', { class: 'panel stack' }, h('h3', m.away_club_name), lineupList(awayLineup, m.away_club_name),
      canManage && !locked ? h('button', { class: 'btn ghost sm', type: 'button', onclick: () => composeDialog(m.away_club_id, m.away_club_name, awayMembers, awayLineup) }, 'Composer l\'équipe') : null),
    issues.length ? h('div', { class: 'panel interclub-issues' }, h('h3', 'Points à vérifier'), h('ul', null, issues.map((i) => h('li', i)))) : null);

  const actions = [];
  if (canConfirmHome) actions.push(h('button', { class: 'btn', type: 'button', onclick: async (e) => { const ok = await busy(e.currentTarget, () => rpc('club_match_confirm', { p_match: m.id }), { success: 'Confirmation enregistrée.' }); if (ok !== undefined) location.reload(); } }, `Confirmer pour ${m.home_club_name}`));
  if (canConfirmAway) actions.push(h('button', { class: 'btn', type: 'button', onclick: async (e) => { const ok = await busy(e.currentTarget, () => rpc('club_match_confirm', { p_match: m.id }), { success: 'Confirmation enregistrée.' }); if (ok !== undefined) location.reload(); } }, `Confirmer pour ${m.away_club_name}`));
  if (canManage && !locked && m.status === 'ready') actions.push(h('button', { class: 'btn ghost', type: 'button', onclick: async (e) => { const ok = await busy(e.currentTarget, () => rpc('club_match_transition', { p_match: m.id, p_to: 'in_progress' }), { success: 'Rencontre démarrée.' }); if (ok !== undefined) location.reload(); } }, 'Démarrer la rencontre'));
  if (canManage && !locked) actions.push(h('button', { class: 'btn', type: 'button', onclick: async (e) => {
    if (!(await confirmDialog('Valider définitivement les résultats et clôturer la rencontre ? Les scores seront figés.', { confirmLabel: 'Valider et clôturer' }))) return;
    const ok = await busy(e.currentTarget, () => rpc('club_finalize_match', { p_match: m.id }), { success: 'Rencontre validée.' });
    if (ok !== undefined) location.reload();
  } }, 'Valider et clôturer'));
  if (canManage && !locked) actions.push(h('button', { class: 'btn danger ghost', type: 'button', onclick: async (e) => {
    if (!(await confirmDialog('Annuler cette rencontre ?', { confirmLabel: 'Annuler', danger: true }))) return;
    const ok = await busy(e.currentTarget, () => rpc('club_match_transition', { p_match: m.id, p_to: 'cancelled' }), { success: 'Rencontre annulée.' });
    if (ok !== undefined) location.reload();
  } }, 'Annuler'));

  const scoreLine = (m.played_boards ?? 0) > 0 ? `${fmtScore(m.home_score)} – ${fmtScore(m.away_score)}` : null;
  const exportButtons = h('div', { class: 'row interclub-export-row' },
    h('button', { class: 'btn ghost sm', type: 'button', onclick: () => window.print() }, 'Imprimer la feuille de match'),
    h('button', { class: 'btn ghost sm', type: 'button', onclick: () => downloadCsv(`rencontre-${m.id}-feuille-de-match.csv`,
      [['Manche', 'Échiquier', `${m.home_club_name} (recevant)`, 'Couleur recevant', `${m.away_club_name} (visiteur)`, 'Résultat', 'Points recevant', 'Points visiteur'],
       ...(boards ?? []).map((b) => [b.round_id, b.board_number, byId[b.home_player_id]?.display_name ?? '', b.home_color === 'white' ? 'Blancs' : b.home_color === 'black' ? 'Noirs' : '', byId[b.away_player_id]?.display_name ?? '', b.result ? RESULT_LABELS[b.result] ?? b.result : '', b.home_points ?? '', b.away_points ?? ''])]) }, 'Exporter les résultats (CSV)'),
    h('button', { class: 'btn ghost sm', type: 'button', onclick: () => downloadCsv(`rencontre-${m.id}-compositions.csv`,
      [['Club', 'Échiquier', 'Joueur', 'Elo', 'Capitaine', 'Remplaçant'],
       ...allLineups.map((l) => [l.club_id === m.home_club_id ? m.home_club_name : m.away_club_name, l.board_order < 900 ? l.board_order : 'R', byId[l.player_id]?.display_name ?? '', byId[l.player_id]?.rating ?? '', l.is_captain ? 'Oui' : '', l.is_reserve ? 'Oui' : ''])]) }, 'Exporter les compositions (CSV)'));
  return wrap(
    h('p', { class: 'small' }, link('/interclubs', '← Interclubs')),
    h('div', { class: 'panel interclub-match-head' },
      h('div', { class: 'row between' },
        badge(MATCH_STATUS, m.status),
        m.competition_name ? h('span', { class: 'small dim' }, m.competition_name) : null),
      h('h1', null, link(`/interclubs/clubs/${m.home_club_slug}`, m.home_club_name), ' – ', link(`/interclubs/clubs/${m.away_club_slug}`, m.away_club_name)),
      scoreLine ? h('p', { class: 'interclub-big-score' }, scoreLine) : null,
      h('div', { class: 'meta' },
        m.scheduled_at ? h('span', null, icon('calendar'), ' ', fmtDateTime(m.scheduled_at)) : null,
        m.location ? h('span', null, icon('pin'), ' ', m.location) : null,
        h('span', `${m.boards_count} échiquiers · ${m.rounds_count} manche${m.rounds_count > 1 ? 's' : ''}`),
        m.time_control ? h('span', m.time_control) : null,
        m.referee_name ? h('span', `Arbitre : ${m.referee_name}`) : null,
        h('span', m.home_confirmed_at ? `${m.home_club_name} : confirmé` : `${m.home_club_name} : en attente`),
        h('span', m.away_confirmed_at ? `${m.away_club_name} : confirmé` : `${m.away_club_name} : en attente`)),
      m.rules ? h('p', { class: 'small' }, m.rules) : null,
      actions.length ? h('div', { class: 'row interclub-actions' }, ...actions) : null),
    exportButtons,
    tabs([
      { label: 'Feuille de match', render: () => h('div', { class: 'stack' }, (rounds ?? []).map(roundPanel)) },
      { label: 'Compositions', render: compositionTab },
      { label: 'Historique', render: () => h('div', { class: 'panel' },
        h('h3', 'Journal de la rencontre'),
        h('p', { class: 'small dim' }, 'Créée le ', fmtDateTime(m.created_at), ' · mise à jour le ', fmtDateTime(m.updated_at), '. Toutes les saisies et corrections sont enregistrées dans le journal d\'audit du module.'),
        h('p', { class: 'small' }, `Échiquiers joués : ${m.played_boards ?? 0} / ${m.total_boards ?? 0} · Score : ${fmtScore(m.home_score)} – ${fmtScore(m.away_score)}`)) },
    ]),
  );
};
