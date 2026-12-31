import { h, field, modal, toast, toastError, confirmDialog, fmtRating, fmtNum } from '../ui.js';
import { q, db, rpc } from '../api.js';
import { buildPairings, roundCount } from '../tournament-pairings.js';

const RESULT_LABEL = { '1-0': '1 – 0', '0-1': '0 – 1', '1/2-1/2': '½ – ½', bye: 'Exemption · +1' };
const FORMAT_LABEL = { swiss: 'Système suisse', round_robin: 'Toutes rondes', knockout: 'Élimination directe' };
const RESULT_OPTIONS = [
  { value: '1-0', label: 'Les blancs gagnent · 1–0' },
  { value: '0-1', label: 'Les noirs gagnent · 0–1' },
  { value: '1/2-1/2', label: 'Partie nulle · ½–½' },
];

export function pairingAdministration({ tournament, players }) {
  const root = h('div', { class: 'pairing-admin stack' });
  let entries = [];
  let pairings = [];
  let standings = [];
  const entryMap = () => new Map(entries.map((entry) => [String(entry.id), entry]));
  const allowed = !['completed', 'cancelled'].includes(tournament.status);

  async function reload() {
    try {
      const [nextEntries, nextPairings, nextStandings] = await Promise.all([
        q(db.from('tournament_entries').select('id,player_id,display_name,rating,seed').eq('tournament_id', tournament.id).order('seed')),
        q(db.from('tournament_pairings').select('id,round_number,board,white_entry_id,black_entry_id,is_bye,result').eq('tournament_id', tournament.id).order('round_number').order('board')),
        q(db.from('tournament_standings').select('rank,player_id,username,score,wins,draws,losses,buchholz,sonneborn_berger').eq('tournament_id', tournament.id).eq('source', 'appariements').order('rank')),
      ]);
      entries = nextEntries || [];
      pairings = nextPairings || [];
      standings = nextStandings || [];
      draw();
    } catch (error) {
      root.replaceChildren(h('div', { class: 'panel' }, h('h3', 'Rondes indisponibles'), h('p', { role: 'alert' }, error.message)));
    }
  }

  function addParticipants() {
    const queued = entries.map((entry) => ({ player_id: entry.player_id, name: entry.display_name, rating: entry.rating }));
    const playerSelect = field({
      label: 'Joueur du club', name: 'player_id', type: 'select',
      options: [{ value: '', label: 'Choisir un membre…' }, ...players.map((player) => ({ value: player.id, label: player.display_name }))],
    });
    const guestName = field({ label: 'Participant externe', name: 'guest_name', placeholder: 'Nom et prénom' });
    const queue = h('div', { class: 'pairing-entry-queue' });
    const form = h('form', { class: 'stack', onsubmit: (event) => event.preventDefault() },
      h('p', { class: 'small' }, 'Le nombre de participants est calculé à partir de cette liste. Les joueurs du club restent liés à leur fiche; les invités sont enregistrés sous le nom saisi.'),
      playerSelect,
      h('button', { class: 'btn ghost sm', type: 'button', onclick: () => {
        const selected = playerSelect.querySelector('[name="player_id"]').value;
        const player = players.find((item) => String(item.id) === String(selected));
        if (!player) return toast('Choisissez un membre du club.', 'warn');
        if (queued.some((item) => String(item.player_id) === String(player.id) || item.name.toLocaleLowerCase('fr') === player.display_name.toLocaleLowerCase('fr'))) return toast('Ce joueur ou ce nom figure déjà dans la liste.', 'warn');
        queued.push({ player_id: player.id, name: player.display_name, rating: null });
        renderQueue();
      } }, 'Ajouter le joueur'),
      guestName,
      h('button', { class: 'btn ghost sm', type: 'button', onclick: () => {
        const input = guestName.querySelector('[name="guest_name"]');
        const name = input.value.trim();
        if (name.length < 2) return toast('Saisissez le nom complet du participant.', 'warn');
        if (queued.some((item) => item.name.toLocaleLowerCase('fr') === name.toLocaleLowerCase('fr'))) return toast('Ce nom figure déjà dans la liste. Précisez les noms pour distinguer les joueurs.', 'warn');
        queued.push({ player_id: null, name, rating: null });
        input.value = '';
        renderQueue();
      } }, 'Ajouter l’invité'),
      queue);
    const renderQueue = () => queue.replaceChildren(
      h('div', { class: 'pairing-queue-heading' }, h('strong', 'Participants'), h('span', queued.length + ' joueur' + (queued.length === 1 ? '' : 's'))),
      queued.length ? h('ol', null, queued.map((item, index) => h('li', null,
        h('span', item.name),
        h('button', { class: 'pairing-remove', type: 'button', 'aria-label': 'Retirer ' + item.name, onclick: () => { queued.splice(index, 1); renderQueue(); } }, 'Retirer'))))
        : h('p', { class: 'small' }, 'La liste est vide.'));
    renderQueue();
    modal({
      title: 'Saisir les participants', wide: true, body: form,
      actions: [
        { label: 'Fermer', class: 'ghost', value: null },
        { label: 'Enregistrer la liste', onClick: async (close) => {
          if (queued.length < 2) return toast('Ajoutez au moins deux participants.', 'warn');
          try {
            await rpc('tournament_set_pairing_entries', {
              p_tournament: tournament.id,
              p_entries: queued.map(({ player_id, name, rating }) => ({ player_id, name, rating })),
            });
            toast(queued.length + ' participants enregistrés.', 'ok');
            close(true);
            await reload();
          } catch (error) { toastError(error); }
        } },
      ],
    });
  }

  async function createNextRound() {
    try {
      const nextRound = pairings.length ? Math.max(...pairings.map((game) => Number(game.round_number))) + 1 : 1;
      const generated = buildPairings({ format: tournament.format, round: nextRound, entries, previousPairings: pairings, standings });
      if (!generated.pairings.length) return toast('Le tournoi est terminé : un seul joueur reste qualifié.', 'warn');
      if (generated.rematches > 0) {
        const approved = await confirmDialog(
          generated.rematches + ' revanche' + (generated.rematches === 1 ? '' : 's') + ' reste' + (generated.rematches === 1 ? '' : 'nt') + ' dans cette proposition après recherche d’adversaires non rencontrés. Créer cette ronde ?',
          { title: 'Ronde ' + nextRound, confirmLabel: 'Créer la ronde' },
        );
        if (!approved) return;
      }
      const saved = await rpc('tournament_create_pairing_round', {
        p_tournament: tournament.id, p_round: nextRound,
        p_pairings: generated.pairings, p_allow_rematches: generated.rematches > 0,
      });
      toast('Ronde ' + nextRound + ' créée.', 'ok');
      if (saved && saved.rematches) toast(saved.rematches + ' revanche(s) dans cette ronde.', 'warn');
      await reload();
    } catch (error) { toastError(error); }
  }

  function editResult(game) {
    const previousRoundsExist = tournament.format === 'knockout'
      && pairings.some((candidate) => Number(candidate.round_number) > Number(game.round_number));
    const result = field({ label: 'Résultat', name: 'result', type: 'select', value: game.result || '1-0', options: RESULT_OPTIONS });
    const reason = field({
      label: game.result ? 'Motif de la correction' : 'Note (facultative)',
      name: 'reason', required: Boolean(game.result),
      placeholder: game.result ? 'Expliquez la correction' : 'Ex. feuille de match vérifiée',
    });
    const names = entryMap();
    const form = h('form', { class: 'form-grid', onsubmit: (event) => event.preventDefault() },
      h('p', { class: 'pairing-result-players' },
        h('strong', names.get(String(game.white_entry_id))?.display_name || 'Joueur'),
        ' contre ',
        h('strong', names.get(String(game.black_entry_id))?.display_name || 'Joueur')),
      result, reason,
      previousRoundsExist ? h('p', { class: 'pairing-warning', role: 'note' },
        'Corriger ce résultat invalidera les rondes éliminatoires suivantes. Elles devront être recréées.') : null);
    modal({
      title: game.result ? 'Corriger le résultat' : 'Enregistrer le résultat', body: form,
      actions: [
        { label: 'Annuler', class: 'ghost', value: null },
        { label: game.result ? 'Enregistrer la correction' : 'Enregistrer', onClick: async (close) => {
          const value = result.querySelector('[name="result"]').value;
          const note = reason.querySelector('[name="reason"]').value.trim();
          if (game.result && !note) return toast('Indiquez le motif de la correction.', 'warn');
          let invalidate = false;
          if (previousRoundsExist) {
            invalidate = await confirmDialog(
              'Les résultats saisis dans les rondes suivantes seront supprimés. Vous pourrez recréer ces rondes après la correction.',
              { title: 'Recréer le tableau éliminatoire', confirmLabel: 'Corriger et invalider les rondes', danger: true },
            );
            if (!invalidate) return;
          }
          try {
            const saved = await rpc('tournament_record_pairing_result', {
              p_pairing: game.id, p_result: value, p_reason: note || null, p_invalidate_future: invalidate,
            });
            close(true);
            toast('Résultat enregistré; le classement a été recalculé.', 'ok');
            if (saved && saved.invalidated_rounds) toast(saved.invalidated_rounds + ' ronde(s) éliminatoire(s) à recréer.', 'warn');
            await reload();
          } catch (error) { toastError(error); }
        } },
      ],
    });
  }

  function roundTable(roundNumber, games) {
    const names = entryMap();
    const rows = games.map((game) => h('tr', null,
      h('td', { 'data-label': 'Table' }, String(game.board)),
      h('td', { 'data-label': 'Blancs' }, names.get(String(game.white_entry_id))?.display_name || 'Joueur'),
      h('td', { 'data-label': 'Résultat' }, game.is_bye ? h('span', { class: 'badge ok' }, RESULT_LABEL.bye) : game.result ? h('strong', RESULT_LABEL[game.result] || game.result) : h('span', { class: 'small' }, 'À saisir')),
      h('td', { 'data-label': 'Noirs' }, game.is_bye ? h('span', { class: 'small' }, '—') : names.get(String(game.black_entry_id))?.display_name || 'Joueur'),
      h('td', { 'data-label': 'Action' }, game.is_bye ? null : h('button', {
        class: 'btn ghost sm', type: 'button', disabled: !allowed,
        onclick: () => editResult(game),
        'aria-label': (game.result ? 'Corriger' : 'Saisir') + ' le résultat de ' + (names.get(String(game.white_entry_id))?.display_name || 'la table') + ' contre ' + (names.get(String(game.black_entry_id))?.display_name || 'son adversaire'),
      }, game.result ? 'Corriger' : 'Saisir le résultat'))));
    return h('section', { class: 'pairing-round panel', 'aria-labelledby': 'pairing-round-' + roundNumber },
      h('div', { class: 'pairing-round-head' },
        h('h3', { id: 'pairing-round-' + roundNumber }, 'Ronde ' + roundNumber),
        h('span', { class: 'pairing-round-count' }, games.length + ' table' + (games.length === 1 ? '' : 's'))),
      h('div', { class: 'pairing-table-scroll' },
        h('table', { class: 'pairing-table' },
          h('thead', h('tr', h('th', 'Table'), h('th', 'Blancs'), h('th', 'Résultat'), h('th', 'Noirs'), h('th', 'Action'))),
          h('tbody', rows))));
  }

  function standingsTable() {
    if (!standings.length) return h('p', { class: 'small' }, 'Le classement apparaîtra après la création de la première ronde.');
    const rows = standings.map((row) => h('tr', null,
      h('td', { 'data-label': 'Rang' }, String(row.rank)),
      h('td', { 'data-label': 'Joueur' }, row.username || players.find((person) => person.id === row.player_id)?.display_name || 'Joueur'),
      h('td', { 'data-label': 'Points' }, fmtNum(row.score, 1)),
      h('td', { 'data-label': 'Buchholz' }, fmtNum(row.buchholz, 1)),
      h('td', { 'data-label': 'Sonneborn-Berger' }, fmtNum(row.sonneborn_berger, 1)),
      h('td', { 'data-label': 'V–N–D' }, (row.wins || 0) + '–' + (row.draws || 0) + '–' + (row.losses || 0))));
    return h('div', { class: 'pairing-table-scroll' },
      h('table', { class: 'pairing-table pairing-standings' },
        h('thead', h('tr', h('th', '#'), h('th', 'Joueur'), h('th', 'Points'), h('th', 'Buchholz'), h('th', 'Sonneborn-Berger'), h('th', 'V–N–D'))),
        h('tbody', rows)));
  }

  function draw() {
    const maxRounds = tournament.format === 'swiss'
      ? Number(tournament.rounds || roundCount('swiss', entries.length))
      : roundCount(tournament.format, entries.length);
    const lastRound = pairings.length ? Math.max(...pairings.map((game) => Number(game.round_number))) : 0;
    const currentRound = pairings.filter((game) => Number(game.round_number) === lastRound);
    const canCreate = allowed && entries.length >= 2 && lastRound < maxRounds
      && (!currentRound.length || currentRound.every((game) => Boolean(game.result)));
    const rounds = [...new Set(pairings.map((game) => Number(game.round_number)))].sort((a, b) => b - a);
    const roundBlocks = rounds.map((round) => roundTable(round, pairings.filter((game) => Number(game.round_number) === round)));
    const controls = h('div', { class: 'pairing-admin-controls' },
      h('div', { class: 'pairing-admin-count' },
        h('span', { class: 'pairing-admin-icon', 'aria-hidden': 'true' }, '♟'),
        h('div', null, h('strong', String(entries.length)), h('span', 'participant' + (entries.length === 1 ? '' : 's')))),
      !pairings.length && allowed ? h('button', { class: 'btn ghost', type: 'button', onclick: addParticipants }, entries.length ? 'Modifier les joueurs' : 'Saisir les joueurs') : null,
      canCreate ? h('button', { class: 'btn', type: 'button', onclick: createNextRound }, lastRound ? 'Générer la ronde ' + (lastRound + 1) : 'Générer la ronde 1') : null,
      pairings.length && lastRound >= maxRounds ? h('span', { class: 'badge ok' }, 'Toutes les rondes sont générées') : null,
      pairings.length && !currentRound.every((game) => Boolean(game.result)) ? h('span', { class: 'small' }, 'Enregistrez tous les résultats pour continuer.') : null);
    root.replaceChildren(
      h('div', { class: 'pairing-admin-intro panel' },
        h('div', null, h('span', { class: 'pairing-kicker' }, FORMAT_LABEL[tournament.format] || tournament.format), h('h3', 'Rondes et résultats'),
          h('p', { class: 'small' }, 'Les points et départages sont recalculés à chaque résultat. Les exemptions valent un point.')),
        h('div', { class: 'pairing-admin-rounds' }, h('span', 'Rondes prévues'), h('strong', maxRounds ? String(maxRounds) : 'À définir'))),
      controls,
      !entries.length ? h('div', { class: 'panel' }, h('p', { class: 'small' }, 'Ajoutez les participants pour générer automatiquement les appariements.')) : null,
      roundBlocks,
      h('section', { class: 'panel stack' }, h('h3', 'Classement du tournoi'), standingsTable()));
  }

  root.replaceChildren(h('div', { class: 'panel' }, h('p', 'Chargement des participants et des rondes…')));
  reload();
  return root;
}
