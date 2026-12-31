import { h, link, avatar, badge, tabs, modal, confirmDialog, promptDialog, busy, toast, fmtDate, fmtDateTime, fmtRating, fmtNum, dataTable, emptyState, safeUrl,
  T_STATUS, FORMAT, VENUE, CATEGORY, PLATFORM, REG_STATUS, GAME_STATUS } from '../ui.js';
import { q, db, rpc, fn, state, refreshState, mediaUrl } from '../api.js';
import { wrap } from './_common.js';

const RESULT = { '1-0': '1 – 0', '0-1': '0 – 1', '1/2-1/2': '½ – ½', '*': '—' };

export default async ({ params }) => {
  const rows = await q(db.from('tournament_overview').select('*').eq('slug', params.slug).limit(1));
  const t = rows[0];
  if (!t) return wrap(h('h1', 'Tournoi introuvable'), h('a', { class: 'btn', href: '#/tournois' }, 'Voir les tournois'));
  const [regs, allStandings, games, pairingEntries, pairings] = await Promise.all([
    q(db.from('registrations').select('id,player_id,polyfun_status,rating_at_registration,username,created_at').eq('tournament_id', t.id).in('polyfun_status', ['registered', 'waitlist']).order('created_at')),
    q(db.from('tournament_standings').select('rank,username,player_id,score,wins,draws,losses,performance,source,buchholz,sonneborn_berger').eq('tournament_id', t.id).order('rank')),
    q(db.from('tournament_games').select('id,round,white_username,black_username,result,status,played_at').eq('tournament_id', t.id).order('played_at').limit(300)),
    q(db.from('tournament_entries').select('id,player_id,display_name,seed').eq('tournament_id', t.id).order('seed')),
    q(db.from('tournament_pairings').select('id,round_number,board,white_entry_id,black_entry_id,is_bye,result').eq('tournament_id', t.id).order('round_number').order('board')),
  ]);
  const pairingFormat = t.venue === 'in_person' && ['swiss', 'round_robin', 'knockout'].includes(t.format);
  const standings = pairingFormat ? allStandings.filter((row) => row.source === 'appariements') : allStandings;
  const ids = [...new Set([...regs, ...standings].map((r) => r.player_id).filter(Boolean))];
  const players = ids.length ? await q(db.from('players').select('id,display_name,photo').in('id', ids)) : [];
  const who = Object.fromEntries(players.map((p) => [p.id, p]));
  const mine = state.player ? regs.find((r) => r.player_id === state.player.id) : null;
  const [statusLabel, tone] = T_STATUS[t.status] ?? [t.status, ''];

  const act = h('div', { class: 'row' });
  const canRegister = t.status === 'registration_open' && !mine;
  async function register(btn) {
    if (!state.user) { location.hash = `#/connexion?next=${encodeURIComponent(`/tournois/${t.slug}`)}`; return; }
    if (!state.player) { toast('Créez d\'abord votre profil joueur dans « Mon espace ».', 'warn'); location.hash = '#/mon-espace'; return; }
    const r = await busy(btn, () => (t.venue === 'online' ? fn('player-api', { action: 'register', tournamentId: t.id }) : rpc('register_tournament', { p_tournament: t.id })));
    if (r) { toast(r.warning ?? (r.status === 'waitlist' ? 'Vous êtes sur liste d\'attente.' : 'Inscription enregistrée.'), r.warning ? 'warn' : 'ok'); await refreshState(); location.reload(); }
  }
  async function withdraw(btn) {
    if (!(await confirmDialog(`Vous désinscrire de « ${t.name} » ?`, { confirmLabel: 'Me désinscrire', danger: true }))) return;
    const r = await busy(btn, () => rpc('withdraw_tournament', { p_tournament: t.id }), { success: 'Désinscription enregistrée.' });
    if (r) location.reload();
  }
  if (canRegister) act.append(h('button', { class: 'btn', type: 'button', onclick: (e) => register(e.currentTarget) }, 'S\'inscrire'));
  if (mine && ['registration_open', 'registration_closed', 'published'].includes(t.status)) act.append(h('button', { class: 'btn ghost', type: 'button', onclick: (e) => withdraw(e.currentTarget) }, 'Me désinscrire'));
  if (mine) act.append(badge(REG_STATUS, mine.polyfun_status));
  const ext = safeUrl(t.external_url);
  if (ext) act.append(h('a', { class: 'btn ghost', href: ext, target: '_blank', rel: 'noopener noreferrer' }, `Ouvrir sur ${PLATFORM[t.platform] ?? 'la plateforme'}`));

  const name = (r) => { const p = who[r.player_id]; return p ? h('a', { class: 'row', href: `#/joueurs/${p.id}` }, avatar({ photo: p.photo, name: p.display_name }), p.display_name) : (r.username ?? '—'); };
  const img = mediaUrl(t.image);
  const info = h('div', { class: 'panel stack' },
    h('div', { class: 'row' }, h('span', { class: `badge ${tone}` }, statusLabel), h('span', { class: 'badge' }, VENUE[t.venue]), t.platform ? h('span', { class: 'badge' }, PLATFORM[t.platform]) : null, t.category ? h('span', { class: 'badge' }, CATEGORY[t.category]) : null, t.format ? h('span', { class: 'badge' }, t.format_label || FORMAT[t.format]) : null),
    h('p', null, h('strong', 'Début : '), fmtDateTime(t.starts_at), t.duration_minutes ? ` · ${t.duration_minutes} min` : ''),
    t.location ? h('p', null, h('strong', 'Lieu : '), t.location) : null,
    t.registration_closes_at ? h('p', null, h('strong', 'Inscriptions jusqu\'au : '), fmtDateTime(t.registration_closes_at)) : null,
    t.max_participants ? h('p', null, h('strong', 'Places : '), `${t.registered ?? 0} / ${t.max_participants}`) : null,
    (t.min_rating || t.max_rating) ? h('p', null, h('strong', 'Niveau : '), `${t.min_rating ?? 0} – ${t.max_rating ?? '∞'}`) : null,
    t.rated_internally ? h('p', { class: 'small', style: { color: 'var(--dim)' } }, 'Les parties de ce tournoi comptent pour le classement du club.') : null,
    act);

  const registrations = () => dataTable({ rows: regs, empty: 'Personne n\'est encore inscrit.', columns: [
    { label: 'Joueur', render: name }, { label: 'Pseudo', render: (r) => r.username ?? '—' }, { label: 'Elo à l\'inscription', num: true, render: (r) => fmtRating(r.rating_at_registration) }, { label: 'Statut', render: (r) => badge(REG_STATUS, r.polyfun_status) }] });
  const standingsTab = () => dataTable({ rows: standings, empty: 'Le classement sera publié après la saisie des résultats.', columns: [
    { label: '#', num: true, render: (r) => r.rank }, { label: 'Joueur', render: name }, { label: 'Points', num: true, render: (r) => r.score }, ...(pairingFormat ? [{ label: 'Buchholz', num: true, render: (r) => fmtNum(r.buchholz, 1) }, { label: 'Sonneborn-Berger', num: true, render: (r) => fmtNum(r.sonneborn_berger, 1) }] : []), { label: 'V', num: true, render: (r) => r.wins ?? '—' }, { label: 'N', num: true, render: (r) => r.draws ?? '—' }, { label: 'D', num: true, render: (r) => r.losses ?? '—' }, ...(pairingFormat ? [] : [{ label: 'Perf.', num: true, render: (r) => fmtRating(r.performance) }])] });
  const gamesTab = () => dataTable({ rows: games, empty: 'Aucune partie enregistrée.', columns: [
    { label: 'Ronde', num: true, render: (r) => r.round ?? '—' }, { label: 'Blancs', render: (r) => r.white_username }, { label: 'Résultat', render: (r) => RESULT[r.result] ?? r.result ?? '—' }, { label: 'Noirs', render: (r) => r.black_username }, { label: 'Statut', render: (r) => badge(GAME_STATUS, r.status) }] });
  const pairingTab = () => {
    const byEntry = new Map(pairingEntries.map((entry) => [String(entry.id), entry.display_name]));
    if (!pairings.length) return emptyState('Rondes à venir', 'Les appariements et résultats seront publiés ici par l’administration.');
    const resultLabel = (game) => game.is_bye ? 'Exemption · +1' : (RESULT[game.result] || 'À jouer');
    const rounds = [...new Set(pairings.map((game) => Number(game.round_number)))].sort((a, b) => a - b);
    return h('div', { class: 'public-pairing-rounds stack' }, rounds.map((round) => {
      const gamesInRound = pairings.filter((game) => Number(game.round_number) === round);
      return h('section', { class: 'panel stack' }, h('h3', 'Ronde ' + round),
        dataTable({ rows: gamesInRound, empty: 'Aucune confrontation.', columns: [
          { label: 'Table', num: true, render: (game) => game.board },
          { label: 'Blancs', render: (game) => byEntry.get(String(game.white_entry_id)) || 'Joueur' },
          { label: 'Résultat', render: resultLabel },
          { label: 'Noirs', render: (game) => game.is_bye ? '—' : byEntry.get(String(game.black_entry_id)) || 'Joueur' },
        ] }));
    }));
  };

  return wrap(
    h('p', { class: 'small' }, link('/tournois', '← Tous les tournois')),
    img ? h('img', { class: 'cover', src: img, alt: '' }) : null,
    h('h1', t.name), info,
    t.description ? h('div', { class: 'prose' }, h('p', t.description)) : null,
    (t.rules || t.rewards) ? h('div', { class: 'grid cols-2' }, t.rules ? h('div', { class: 'panel' }, h('h3', 'Règlement'), h('div', { class: 'prose' }, h('p', t.rules))) : null, t.rewards ? h('div', { class: 'panel' }, h('h3', 'Récompenses'), h('div', { class: 'prose' }, h('p', t.rewards))) : null) : null,
    h('div', { style: { marginTop: '24px' } }, tabs([{ label: `Inscrits (${regs.length})`, render: registrations }, { label: 'Classement', render: standingsTab }, ...(pairingFormat ? [{ label: `Rondes (${pairings.length})`, render: pairingTab }] : []), { label: `Parties (${games.length})`, render: gamesTab }], { initial: standings.length ? 1 : 0 })));
};
