import { h, field, readForm, busy, toast, dataTable, emptyState, modal } from '../ui.js';
import { q, db } from '../api.js';
import { calculateStandings, generateRound, formatRoundLimit } from '../tournament-engine.js';

const RESULT_OPTIONS = [
  { value: '*', label: 'En attente' },
  { value: '1-0', label: 'Blancs gagnent' },
  { value: '1/2-1/2', label: 'Nulle' },
  { value: '0-1', label: 'Noirs gagnent' },
];
const finished = (p) => p.status === 'confirmed' || p.status === 'bye';

export function tournamentFormatsTab({ tournament, registrations, players, initialPairings = [] }) {
  const root = h('div', { class: 'stack' });
  const byId = Object.fromEntries(players.map((p) => [p.id, p]));
  const entrants = registrations.filter((r) => r.polyfun_status === 'registered').map((r) => ({
    id: r.player_id, name: byId[r.player_id]?.display_name ?? r.username ?? 'Joueur',
    rating: r.rating_at_registration ?? 0,
  }));
  let pairings = [...initialPairings];
  const supported = ['swiss', 'round_robin', 'knockout'].includes(tournament.format);
  const syncStandings = async () => {
    const rows = calculateStandings(entrants, pairings);
    await q(db.from('tournament_standings').delete().eq('tournament_id', tournament.id).in('source', ['calculé', 'manuel']));
    if (rows.length) await q(db.from('tournament_standings').insert(rows.map((r) => ({
      tournament_id: tournament.id, player_id: r.player_id, username: r.username, rank: r.rank,
      score: r.score, wins: r.wins, draws: r.draws, losses: r.losses, buchholz: r.buchholz, played_games: r.played_games, source: 'calculé',
    }))));
  };
  const editResult = (game) => {
    const form = h('form', { class: 'form-grid' },
      field({ label: 'Résultat', name: 'result', type: 'select', value: game.result, options: RESULT_OPTIONS, wide: true }));
    modal({ title: `${game.white_name} – ${game.black_name}`, body: form, actions: [
      { label: 'Annuler', class: 'ghost', value: null },
      { label: 'Enregistrer', onClick: async (close) => {
        const value = readForm(form).result;
        if (!value || value === '*') return toast('Choisissez un résultat définitif.', 'bad');
        if (tournament.format === 'knockout' && value === '1/2-1/2') return toast('En élimination directe, une partie doit être départagée avant de valider le résultat.', 'bad');
        const saved = await busy(null, async () => {
          await q(db.from('tournament_pairings').update({ result: value, status: 'confirmed', updated_at: new Date().toISOString() }).eq('id', game.id));
          pairings = pairings.map((p) => p.id === game.id ? { ...p, result: value, status: 'confirmed' } : p);
          await syncStandings();
          return true;
        }, { success: 'Résultat enregistré et classement recalculé.' });
        if (saved) { close(true); draw(); }
      } },
    ] });
  };
  const generate = async (button) => {
    if (entrants.length < 2) return toast('Il faut au moins deux joueurs inscrits et confirmés.', 'warn');
    if (pairings.some((p) => !finished(p))) return toast('Terminez les parties de la ronde actuelle avant de générer la suivante.', 'warn');
    const round = Math.max(0, ...pairings.map((p) => Number(p.round))) + 1;
    const limit = tournament.format === 'swiss' ? Number(tournament.rounds || 0) : formatRoundLimit(tournament.format, entrants.length);
    if (limit && round > limit) return toast('Toutes les rondes prévues sont terminées.', 'warn');
    let next;
    try { next = generateRound(tournament.format, entrants, pairings, round); }
    catch (error) { return toast(error.message, 'bad'); }
    const saved = await busy(button, async () => {
      const inserted = await q(db.from('tournament_pairings').insert(next.map((p) => ({ ...p, tournament_id: tournament.id }))).select('*'));
      pairings.push(...inserted);
      await syncStandings();
      return true;
    }, { success: `Ronde ${round} générée.` });
    if (saved) draw();
  };
  const draw = () => {
    const rounds = [...new Set(pairings.map((p) => p.round))];
    const currentRound = rounds.length ? Math.max(...rounds) : 0;
    const completedCount = pairings.filter(finished).length;
    const remaining = pairings.length - completedCount;
    root.replaceChildren(
      h('div', { class: 'panel stack' },
        h('div', { class: 'page-head' }, h('div', null, h('h3', 'Gestion des rondes'), h('p', { class: 'small' }, `${entrants.length} joueur(s) · ${rounds.length} ronde(s) · ${completedCount}/${pairings.length} résultat(s)`)),
          supported && tournament.status === 'in_progress' ? h('button', { class: 'btn', type: 'button', disabled: remaining > 0, onclick: (e) => generate(e.currentTarget) }, currentRound ? 'Générer la ronde suivante' : 'Générer la première ronde') : null),
        tournament.status !== 'in_progress' && supported ? h('p', { class: 'small' }, 'Démarrez le tournoi dans l’onglet Détails pour activer la génération des rondes.') : null,
        !supported ? h('p', { class: 'small' }, tournament.format === 'arena'
          ? 'Les arènes sont gérées par Lichess ou Chess.com. Les appariements locaux ne s’appliquent pas à ce format.'
          : 'Ce format ne dispose pas encore d’un moteur local de génération.') : null,
        entrants.length < 2 ? emptyState('Pas assez de participants', 'Ouvrez les inscriptions et confirmez au moins deux joueurs pour lancer le tournoi.') : null,
        pairings.length ? h('div', { class: 'stack' }, ...rounds.map((round) => h('section', { class: 'stack' },
          h('h4', `Ronde ${round}`),
          dataTable({ rows: pairings.filter((p) => p.round === round), empty: 'Aucune rencontre.', columns: [
            { label: 'Table', num: true, render: (p) => p.board },
            { label: 'Blancs', render: (p) => p.white_name },
            { label: 'Résultat', render: (p) => p.status === 'bye' ? 'Exempt · 1 point' : p.result === '*' ? 'À jouer' : p.result },
            { label: 'Noirs', render: (p) => p.black_name },
            { label: '', render: (p) => p.status === 'bye' ? '—' : h('button', { class: 'btn ghost sm', type: 'button', onclick: () => editResult(p) }, p.status === 'confirmed' ? 'Corriger' : 'Saisir') },
          ] })))) : supported ? emptyState('Aucune ronde générée', 'Générez la première ronde lorsque les inscriptions sont closes.') : null,
      ),
      h('p', { class: 'small' }, 'Le classement du moteur est recalculé après chaque résultat. Victoire : 1 point · Nulle : ½ point · Défaite : 0 point. Le départage suisse utilise le Buchholz, puis les victoires et le classement Elo initial.'),
    );
  };
  draw();
  return root;
}
