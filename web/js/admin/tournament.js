import { h, badge, tabs, modal, field, readForm, busy, toast, toastError, promptDialog, confirmDialog, dataTable, emptyState, loading, errorBox, fmtDateTime, fmtRating, safeUrl,
  T_STATUS, REG_STATUS, GAME_STATUS, EXT_STATUS, PLATFORM, VENUE } from '../ui.js';
import { q, db, rpc, fn } from '../api.js';
import { tournamentFields, tournamentValues } from './tournaments.js';
import { tournamentFormatsTab } from './tournament-formats.js';

const NEXT = { draft: ['published'], published: ['registration_open', 'draft'], registration_open: ['registration_closed'], registration_closed: ['in_progress', 'registration_open'], in_progress: ['awaiting_results'], awaiting_results: ['results_review', 'completed'], results_review: ['completed'] };
const VERB = { published: 'Publier', registration_open: 'Ouvrir les inscriptions', registration_closed: 'Clore les inscriptions', in_progress: 'Démarrer le tournoi', awaiting_results: 'Passer en attente des résultats', results_review: 'Passer à la vérification', completed: 'Marquer comme terminé', draft: 'Repasser en brouillon' };

export default async ({ params }) => {
  const id = Number(params.id);
  const root = h('div', null, loading());
  async function render() {
    try {
      const [t] = await q(db.from('tournaments').select('*').eq('id', id));
      if (!t) { root.replaceChildren(h('h1', 'Tournoi introuvable'), h('a', { class: 'btn', href: '#/admin/tournois' }, 'Retour à la liste')); return; }
      const [regs, games, standings, players, pairings] = await Promise.all([
        q(db.from('registrations').select('id,player_id,polyfun_status,external_status,rating_at_registration,username,rating_from_cache').eq('tournament_id', id).order('created_at')),
        q(db.from('tournament_games').select('*').eq('tournament_id', id).order('played_at').limit(500)),
        q(db.from('tournament_standings').select('*').eq('tournament_id', id).order('rank')),
        q(db.from('players').select('id,display_name').order('display_name').limit(1000)),
        q(db.from('tournament_pairings').select('*').eq('tournament_id', id).order('round').order('board')),
      ]);
      const pn = Object.fromEntries(players.map((p) => [p.id, p.display_name]));
      const reload = () => render();
      const act = (fnc, ok) => async (e) => { const r = await busy(e?.currentTarget ?? null, fnc, { success: ok }); if (r !== undefined) reload(); };
      const [sl, st] = T_STATUS[t.status] ?? [t.status, ''];

      const detailsTab = () => {
        const f = tournamentFields(t); const locked = ['completed', 'cancelled'].includes(t.status);
        const trans = (NEXT[t.status] ?? []).map((to) => h('button', { class: `btn ${to === 'draft' || to === 'registration_open' && t.status === 'registration_closed' ? 'ghost' : ''}`, type: 'button', onclick: act(() => rpc('tournament_transition', { p_id: id, p_to: to }), `${VERB[to]} : fait.`) }, VERB[to]));
        const cancel = !locked ? h('button', { class: 'btn danger', type: 'button', onclick: async (e) => { const why = await promptDialog('Motif de l\'annulation (envoyé aux inscrits)', { title: 'Annuler ce tournoi', confirmLabel: 'Annuler le tournoi' }); if (!why) return; const r = await busy(e.currentTarget, () => rpc('tournament_transition', { p_id: id, p_to: 'cancelled', p_reason: why }), { success: 'Tournoi annulé.' }); if (r) reload(); } }, 'Annuler le tournoi') : null;
        return h('div', { class: 'stack' }, h('div', { class: 'panel' }, h('h3', 'Étape du tournoi'), h('div', { class: 'row' }, h('span', { class: `badge ${st}` }, sl), ...trans, cancel)),
          h('div', { class: 'panel' }, h('h3', 'Informations'), f, locked ? h('p', { class: 'small' }, 'Ce tournoi est terminé : les informations ne se modifient plus.') : h('div', { class: 'form-actions' }, h('button', { class: 'btn', type: 'button', onclick: async (e) => { if (!f.reportValidity()) return; let v; try { v = tournamentValues(f); } catch (err) { return toast(err.message, 'bad'); } await act(() => q(db.from('tournaments').update(v).eq('id', id).select('id')), 'Tournoi enregistré.')(e); } }, 'Enregistrer'))));
      };
      const regsTab = () => dataTable({ rows: regs, empty: 'Aucune inscription.', columns: [{ label: 'Joueur', render: (r) => pn[r.player_id] ?? '—' }, { label: 'Pseudo', render: (r) => r.username ?? '—' }, { label: 'Elo', num: true, render: (r) => `${fmtRating(r.rating_at_registration)}${r.rating_from_cache ? ' *' : ''}` }, { label: 'Statut', render: (r) => badge(REG_STATUS, r.polyfun_status) }, { label: 'Plateforme', render: (r) => badge(EXT_STATUS, r.external_status) }] });
      const resolve = (g) => {
        const f = h('form', { class: 'form-grid' }, field({ label: 'Statut', name: 'status', type: 'select', value: g.status, options: Object.entries(GAME_STATUS).map(([value, [label]]) => ({ value, label })) }), field({ label: 'Résultat', name: 'result', type: 'select', value: g.result ?? '', options: [{ value: '', label: 'Inchangé' }, { value: '1-0', label: 'Blancs gagnent' }, { value: '0-1', label: 'Noirs gagnent' }, { value: '1/2-1/2', label: 'Nulle' }] }), field({ label: 'Motif (obligatoire)', name: 'reason', required: true, wide: true }));
        modal({ title: `${g.white_username} – ${g.black_username}`, body: f, actions: [{ label: 'Annuler', class: 'ghost', value: null }, { label: 'Enregistrer', onClick: async (close) => { if (!f.reportValidity()) return; const v = readForm(f); const r = await busy(null, () => rpc('resolve_game', { p_game: g.id, p_status: v.status, p_result: v.result, p_reason: v.reason }), { success: 'Partie mise à jour.' }); if (r) { close(true); reload(); } } }] });
      };
      const gamesTab = () => h('div', { class: 'stack' }, dataTable({ rows: games, empty: 'Aucune partie collectée.', columns: [{ label: 'Ronde', num: true, render: (g) => g.round ?? '—' }, { label: 'Blancs', render: (g) => g.white_username }, { label: 'Résultat', render: (g) => g.result ?? '—' }, { label: 'Noirs', render: (g) => g.black_username }, { label: 'Statut', render: (g) => badge(GAME_STATUS, g.status) }, { label: 'Note', render: (g) => g.note ?? '' }, { label: '', render: (g) => h('button', { class: 'btn ghost sm', type: 'button', onclick: () => resolve(g) }, 'Corriger') }] }),
        t.venue === 'online' && !['completed', 'cancelled'].includes(t.status) ? h('div', { class: 'panel' }, h('h3', 'Importer des parties'), h('p', { class: 'small' }, 'Collez une liste JSON de parties (même format que la collecte automatique) si la plateforme est indisponible.'), (() => { const ta = h('textarea', { 'aria-label': 'Parties au format JSON', rows: 5 }); return h('div', null, ta, h('div', { class: 'form-actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: async (e) => { let data; try { data = JSON.parse(ta.value); } catch { return toast('JSON invalide.', 'bad'); } await act(() => rpc('import_games', { p_tournament: id, p_games: data }), 'Parties importées.')(e); } }, 'Importer'))); })()) : null);
      const standingsTab = () => {
        const manual = t.venue === 'in_person';
        const add = () => { const f = h('form', { class: 'form-grid' }, field({ label: 'Joueur du club', name: 'player_id', type: 'select', options: [{ value: '', label: 'Autre participant (nom libre)' }, ...players.map((p) => ({ value: p.id, label: p.display_name }))] }), field({ label: 'Nom (si non membre)', name: 'username' }), field({ label: 'Rang', name: 'rank', type: 'number', min: 1, required: true }), field({ label: 'Points', name: 'score', type: 'number', step: '0.5', min: 0, required: true }), field({ label: 'Victoires', name: 'wins', type: 'number', min: 0 }), field({ label: 'Nulles', name: 'draws', type: 'number', min: 0 }), field({ label: 'Défaites', name: 'losses', type: 'number', min: 0 }));
          modal({ title: 'Ajouter au classement', body: f, actions: [{ label: 'Annuler', class: 'ghost', value: null }, { label: 'Ajouter', onClick: async (close) => { if (!f.reportValidity()) return; const v = readForm(f); if (!v.player_id && !v.username) return toast('Choisissez un joueur ou saisissez un nom.', 'bad'); const r = await busy(null, () => q(db.from('tournament_standings').insert({ ...v, tournament_id: id, source: 'manuel', username: v.username ?? pn[v.player_id] }).select('id')), { success: 'Ajouté.' }); if (r) { close(true); reload(); } } }] }); };
        return h('div', { class: 'stack' }, manual ? h('div', null, h('button', { class: 'btn', type: 'button', onclick: add }, 'Ajouter une ligne')) : h('p', { class: 'small' }, 'Le classement d\'un tournoi en ligne est collecté automatiquement.'),
          dataTable({ rows: standings, empty: 'Aucun classement.', columns: [{ label: '#', num: true, render: (s) => s.rank }, { label: 'Joueur', render: (s) => pn[s.player_id] ?? s.username }, { label: 'Points', num: true, render: (s) => s.score }, { label: 'Source', render: (s) => s.source }, ...(manual ? [{ label: '', render: (s) => h('button', { class: 'btn danger sm', type: 'button', onclick: async () => { if (await confirmDialog('Retirer cette ligne ?', { danger: true, confirmLabel: 'Retirer' })) { const r = await busy(null, () => q(db.from('tournament_standings').delete().eq('id', s.id))); if (r !== undefined) reload(); } } }, 'Retirer') }] : [])] }));
      };
      const platformTab = () => {
        const url = safeUrl(t.external_url);
        if (t.venue !== 'online') return h('p', 'Ce tournoi se joue au club : il n\'a pas de page sur une plateforme.');
        const chooseClub = async () => {
          const content = h('div', { class: 'stack' }, loading('Chargement de la liste publique Lichess…'));
          const dialog = modal({ title: 'Épreuves de l’équipe PolyChess sur Lichess', body: content, actions: [{ label: 'Fermer', class: 'ghost', value: null }] });
          try {
            const data = await fn('admin-api', { action: 'list_club_tournaments' });
            const events = Array.isArray(data?.tournaments) ? data.tournaments : [];
            if (!events.length) { content.replaceChildren(emptyState('Aucune épreuve trouvée', 'La liste publique de l’équipe ne contient aucun événement exploitable pour le moment.')); return; }
            content.replaceChildren(h('p', { class: 'small' }, 'Choisissez une épreuve publique à rattacher à ce tournoi PolyFun. L’association enregistre sa référence externe; cette fenêtre ne déclenche pas de synchronisation immédiate.'),
              ...events.map((event) => h('article', { class: 'panel stack' }, h('strong', event.name), h('div', { class: 'small' }, `${event.format === 'swiss' ? 'Système suisse' : 'Arène'} · ${fmtDateTime(event.startsAt)}`),
                h('div', { class: 'row' }, h('a', { href: event.url, target: '_blank', rel: 'noopener noreferrer' }, 'Voir sur Lichess'),
                  h('button', { class: 'btn sm', type: 'button', onclick: async (e) => {
                    try {
                      const [existing] = await q(db.from('tournaments').select('id,name').eq('platform', 'lichess').eq('external_id', event.id).limit(1));
                      if (existing && Number(existing.id) !== id) return toast(`Cette épreuve est déjà associée à « ${existing.name} ».`, 'warn');
                      const saved = await busy(e.currentTarget, () => rpc('tournament_set_external', { p_id: id, p_external_id: event.id, p_url: event.url }), { success: 'Épreuve Lichess associée au tournoi PolyFun.' });
                      if (saved) { dialog.close(true); reload(); }
                    } catch (error) { toastError(error); }
                  } }, 'Associer à ce tournoi')))));
          } catch (e) { content.replaceChildren(errorBox(e)); }
        };
        const input = h('input', { 'aria-label': 'Adresse ou identifiant du tournoi', placeholder: 'https://… ou identifiant', value: t.external_url ?? t.external_id ?? '' });
        return h('div', { class: 'stack' }, h('div', { class: 'panel stack' }, h('h3', `Tournoi sur ${PLATFORM[t.platform]}`), t.external_id ? h('p', null, 'Associé : ', url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, t.external_id) : t.external_id) : h('p', 'Pas encore associé.'),
          h('div', { class: 'field' }, h('label', 'Adresse ou identifiant'), input), h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: act(() => rpc('tournament_associate_external', { p_id: id, p_value: input.value.trim() }), 'Tournoi associé.') }, 'Associer'),
            t.platform === 'lichess' && !t.external_id ? h('button', { class: 'btn ghost', type: 'button', onclick: chooseClub }, 'Choisir une épreuve du club') : null,
            t.platform === 'lichess' && t.format === 'arena' && !t.external_id ? h('button', { class: 'btn ghost', type: 'button', onclick: act(() => fn('admin-api', { action: 'create_arena', tournamentId: id }), 'Arène Lichess créée.') }, 'Créer l\'arène sur Lichess') : null),
          t.platform === 'chesscom' ? h('p', { class: 'small' }, 'Chess.com ne permet pas de créer un tournoi automatiquement : créez-le sur le site, puis collez son adresse ici.') : null));
      };
      const closeTab = () => h('div', { class: 'stack' }, h('div', { class: 'panel stack' }, h('h3', 'Clôturer le tournoi'), t.rated_internally ? h('p', 'Ce tournoi compte pour le classement du club : la clôture met à jour les Elo internes à partir des parties validées.') : h('p', 'Ce tournoi ne modifie pas le classement du club.'),
        ['awaiting_results', 'results_review'].includes(t.status) ? h('button', { class: 'btn', type: 'button', onclick: async (e) => { const why = await promptDialog('Note de clôture', { title: 'Clôturer le tournoi', confirmLabel: 'Clôturer' }); if (!why) return; act(() => rpc('finalize_tournament', { p_id: id, p_reason: why }), 'Tournoi clôturé.')(e); } }, 'Clôturer maintenant') : h('p', { class: 'small' }, 'La clôture est possible quand le tournoi attend ses résultats.')),
        t.rated_internally ? h('div', { class: 'panel stack' }, h('h3', 'Recalculer le classement du club'), h('p', 'Rejoue toutes les parties validées dans l\'ordre. À utiliser après une correction de partie.'), h('div', null, h('button', { class: 'btn ghost', type: 'button', onclick: async (e) => { const why = await promptDialog('Motif du recalcul', { title: 'Recalculer les Elo du club' }); if (!why) return; act(() => rpc('rebuild_ratings', { p_reason: why }), 'Classement recalculé.')(e); } }, 'Recalculer'))) : null);

      root.replaceChildren(h('p', { class: 'small' }, h('a', { href: '#/admin/tournois' }, '← Tous les tournois')), h('div', { class: 'page-head' }, h('div', null, h('h1', t.name), h('div', { class: 'row' }, h('span', { class: `badge ${st}` }, sl), h('span', { class: 'small' }, `${VENUE[t.venue]} · ${fmtDateTime(t.starts_at)}`))), h('a', { class: 'btn ghost', href: `#/tournois/${t.slug}` }, 'Voir la page publique')),
        tabs([{ label: 'Détails', render: detailsTab }, { label: `Inscriptions (${regs.length})`, render: regsTab }, ...(t.venue === 'in_person' ? [{ label: 'Appariements', render: () => tournamentFormatsTab({ tournament: t, registrations: regs, players, initialPairings: pairings }) }] : []), { label: `Parties (${games.length})`, render: gamesTab }, { label: 'Classement', render: standingsTab }, { label: 'Plateforme', render: platformTab }, { label: 'Clôture', render: closeTab }]));
    } catch (e) { root.replaceChildren(errorBox(e)); }
  }
  render();
  return root;
};
