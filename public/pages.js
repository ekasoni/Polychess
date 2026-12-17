import { h, svg, api, state, run, toast, chip, empty, segmented, fmtDate, fmtDay, elo, signed, ago, CAT, PLAT, flag, lineChart, playerId, askReason } from './lib.js';

const SCOPES = [['reference', 'Elo de référence'], ['competitif', 'Elo compétitif'], ['ranking', 'Ranking compétition'], ['chesscom', 'Chess.com'], ['lichess', 'Lichess'], ['progression', 'Progression']];
const view = { scope: 'reference', category: 'blitz', eligible: false, month: '', season: '' };

const playerLink = (id, name) => h('a', { href: `#/joueur/${id}` }, name);

export async function rankingsPage(root) {
  const holder = h('div');
  const draw = async () => {
    const q = new URLSearchParams({ scope: view.scope, category: view.category });
    if (view.eligible) q.set('eligible', '1');
    if (['competitif', 'ranking', 'progression'].includes(view.scope)) { if (view.season) q.set('season', view.season); else if (view.month) q.set('month', view.month); }
    holder.replaceChildren(h('p', { class: 'muted' }, 'Chargement du classement…'));
    let data;
    try { data = await api(`/api/rankings?${q}`); } catch (e) { holder.replaceChildren(h('div', { class: 'notice bad' }, e.message)); return; }
    const prog = view.scope === 'progression';
    const ranking = view.scope === 'ranking';
    const rows = data.rows;
    const showGames = rows.some((r) => r.games != null);
    holder.replaceChildren(
      data.period ? h('p', { class: 'muted' }, `Période : ${data.period.label}`) : null,
      ranking ? h('div', { class: 'notice' }, h('strong', null, 'Comment les points sont calculés : '), '10 × coefficient du tournoi × (résultat obtenu − résultat attendu). Le résultat attendu dépend de l’Elo avant la partie ; le coefficient est défini par l’organisateur entre 0,5 et 5. Seules les parties confirmées des tournois terminés comptent.') : null,
      rows.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'sheet' },
        h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'Joueur'),
          h('th', { class: 'r' }, prog ? 'Gain' : ranking ? 'Points' : 'Elo'), h('th', null, 'Statut'), showGames ? h('th', { class: 'r' }, 'Parties') : null)),
        h('tbody', null, rows.map((r) => h('tr', { class: r.rank === 1 ? 'top1' : '' },
          h('td', { class: 'rank' }, r.rank),
          h('td', { class: 'name' }, `${flag(r.country)} `, playerLink(r.playerId, r.name)),
          prog
            ? h('td', { class: 'elo' }, h('span', { class: r.gain >= 0 ? 'gain-pos' : 'gain-neg' }, signed(r.gain)), h('div', { class: 'small muted num', style: 'font-family:var(--sans);font-weight:400' }, `${elo(r.start)} → ${elo(r.rating)}`))
            : ranking
              ? h('td', { class: 'elo num' }, h('span', { class: r.points >= 0 ? 'gain-pos' : 'gain-neg' }, `${signed(r.points)} pts`), h('div', { class: 'small muted', style: 'font-family:var(--sans);font-weight:400' }, `${r.wins} V · ${r.draws} N · ${r.losses} D`))
              : h('td', { class: 'elo num' }, elo(r.rating)),
          h('td', null, h('div', { class: 'row' },
            r.provisional ? chip(view.scope === 'competitif' ? 'En début de parcours' : 'Une plateforme liée', 'warn') : null,
            r.stale ? chip('À actualiser', 'bad') : null,
            r.eligible ? chip('Récompenses possibles', 'ok') : chip('Profil à compléter'),
            prog && !r.qualified ? chip('Peu de parties ce mois', 'warn') : null)),
          showGames ? h('td', { class: 'r num' }, r.games ?? '—') : null))))) : empty(view.scope === 'competitif' ? 'Le classement apparaîtra après les premiers résultats de tournoi.' : 'Aucun joueur à afficher pour ces filtres.'),
    );
  };
  const controls = h('div', { class: 'filter-panel' });
  const drawControls = () => {
    const ranges = ['competitif', 'ranking', 'progression'].includes(view.scope);
    controls.replaceChildren(h('div', { class: 'filter-row' },
      segmented(SCOPES, view.scope, (v) => { view.scope = v; drawControls(); draw(); }, 'Type de classement'),
      segmented(Object.entries(CAT).filter(([k]) => view.scope !== 'progression' || k !== 'all'), view.category, (v) => { view.category = v; drawControls(); draw(); }, 'Cadence'),
      h('label', { class: 'row', style: 'margin:0;font-weight:500' }, h('input', { type: 'checkbox', checked: view.eligible, onChange: (e) => { view.eligible = e.target.checked; draw(); } }), 'Récompenses possibles')),
      ranges ? h('div', { class: 'filter-row' },
        h('label', { style: 'margin:0' }, 'Mois ', h('input', { type: 'month', value: view.month, onChange: (e) => { view.month = e.target.value; view.season = ''; drawControls(); draw(); } })),
        state.config.seasons.length ? h('label', { style: 'margin:0' }, 'Saison ', h('select', { onChange: (e) => { view.season = e.target.value; draw(); } },
          h('option', { value: '' }, '—'), state.config.seasons.map((s) => h('option', { value: s.id, selected: String(s.id) === String(view.season) }, s.name)))) : null,
        view.scope === 'progression' && !view.month && !view.season ? h('span', { class: 'hint' }, 'Mois en cours par défaut.') : null) : null,
      null);
  };
  if (view.scope === 'progression' && view.category === 'all') view.category = 'blitz';
  drawControls();
  const hero = h('section', { class: 'leader-hero' },
    h('div', { class: 'hero-copy' },
      h('div', { class: 'hero-kicker' }, 'PolyChess · Kinshasa'),
      h('h1', null, 'Le jeu réunit ', h('em', null, 'Kinshasa.')),
      h('p', { class: 'hero-description' }, 'Suivez les joueurs, leur progression et les tournois de la communauté.'),
      h('div', { class: 'hero-actions' }, h('a', { class: 'btn hero-primary', href: '#/joueurs' }, 'Trouver un joueur'), h('a', { class: 'btn hero-secondary', href: '#/tournois' }, 'Voir les tournois'))),
    h('div', { class: 'hero-side' }, h('div', { class: 'hero-medal', 'aria-hidden': 'true' }, '♘'),
      h('div', null, h('span', { class: 'hero-side-kicker' }, 'Le classement PolyChess'), h('strong', { class: 'hero-side-title' }, 'Chaque partie compte.'),
        h('p', { class: 'hero-side-copy' }, 'Les classements, les joueurs et les compétitions de Kinshasa.'))));
  root.append(hero, h('section', { class: 'ranking-section' },
    h('div', { class: 'section-heading' }, h('div', null, h('h2', null, 'Classement de la communauté'), h('p', null, 'Elo, performances en tournoi et progression : chaque indicateur a sa propre logique.'))),
    controls, holder));
  draw();
}

export async function playersPage(root) {
  const list = h('div', { class: 'grid g3' });
  const load = async (s = '') => {
    const players = await api(`/api/players?search=${encodeURIComponent(s)}`);
    list.replaceChildren(...(players.length ? players.map((p) => {
      const initials = String(p.name ?? '?').trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toLocaleUpperCase('fr-FR') ?? '').join('');
      return h('a', { class: 'card player-card', href: `#/joueur/${p.id}` },
        h('span', { class: 'avatar', 'aria-hidden': 'true' }, initials),
        h('span', { class: 'player-card-copy' }, h('strong', null, `${flag(p.country)} ${p.name}`),
          h('small', null, p.status === 'active' ? 'Membre de la communauté' : p.status === 'suspended' ? 'Profil suspendu' : 'Profil inactif'),
          null),
        h('span', { class: 'player-arrow', 'aria-hidden': 'true' }, '→'));
    }) : [empty('Aucun joueur trouvé.')]));
  };
  let timer;
  root.append(h('div', { class: 'section-heading page-heading' }, h('div', null, h('h1', null, 'Les joueurs'), h('p', null, 'Les visages et les profils de la communauté PolyChess.'))),
    h('div', { class: 'field player-search' }, h('label', { for: 'q' }, 'Rechercher un joueur'), h('input', { id: 'q', type: 'search', placeholder: 'Nom du joueur', onInput: (e) => { clearTimeout(timer); timer = setTimeout(() => load(e.target.value), 250); } })), list);
  await load();
}

const eloCell = (x) => (x ? h('span', { class: 'num' }, elo(x.rating), x.provisional ? chip('prov.', 'warn') : null) : h('span', { class: 'muted' }, 'non classé'));
const trendIcon = () => h('span', { class: 'monthly-icon', 'aria-hidden': 'true' }, svg('svg', { viewBox: '0 0 24 24', width: '20', height: '20', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, svg('path', { d: 'M4 17 10 11l4 4 6-8' }), svg('path', { d: 'M14 7h6v6' })));
function monthlyCard(category, progress) {
  return h('article', { class: 'monthly-card' },
    h('div', { class: 'monthly-card-head' }, trendIcon(), h('span', { class: 'monthly-label' }, CAT[category])),
    progress
      ? h('div', { class: `monthly-gain ${progress.gain >= 0 ? 'gain-pos' : 'gain-neg'}` }, `${signed(progress.gain)} Elo`)
      : h('div', { class: 'monthly-gain monthly-unavailable' }, 'En cours de suivi'),
      progress
        ? h('div', { class: 'monthly-range num' }, `${elo(progress.start)} → ${elo(progress.end)}`)
      : h('div', { class: 'monthly-range' }, 'Données à venir'),
    progress ? h('div', { class: 'monthly-period' }, `Sur ${progress.days} jours`) : null);
}

export async function profilePage(root, id) {
  const p = await api(`/api/players/${encodeURIComponent(id)}`);
  const pl = p.player;
  let cat = 'blitz';
  const chartBox = h('div');
  const drawChart = async () => {
    chartBox.replaceChildren(h('p', { class: 'muted' }, 'Chargement…'));
    const hs = await api(`/api/players/${id}/history?category=${cat}&days=180`);
    chartBox.replaceChildren(lineChart([
      { label: 'Elo PolyChess', color: 'var(--ink)', width: 3, points: hs.reference.map((r) => ({ t: r.t, v: r.reference })) },
      { label: 'Chess.com', color: '#5a8f3c', width: 1.5, points: hs.reference.filter((r) => r.chesscom != null).map((r) => ({ t: r.t, v: r.chesscom })) },
      { label: 'Lichess', color: '#b4691f', width: 1.5, points: hs.reference.filter((r) => r.lichess != null).map((r) => ({ t: r.t, v: r.lichess })) },
      { label: 'Tournois PolyChess', color: 'var(--blue)', dash: '5 4', points: hs.competitive.map((r) => ({ t: r.t, v: r.rating })) },
    ]));
  };
  const tabs = h('div', { class: 'tabs', role: 'tablist' });
  const drawTabs = () => tabs.replaceChildren(...['bullet', 'blitz', 'rapid'].map((c) => h('button', { role: 'tab', 'aria-selected': String(c === cat), onClick: () => { cat = c; drawTabs(); drawChart(); } }, CAT[c])));
  drawTabs();

  const clocks = h('div', { class: 'clocks' }, ['bullet', 'blitz', 'rapid'].map((c) => {
    const r = p.ratings[c]; const ref = r.reference;
    return h('div', { class: 'clock' },
      h('h3', null, CAT[c]),
      ref.status === 'unranked' ? h('div', { class: 'big empty' }, 'Non classé') : h('div', { class: 'big' }, elo(ref.rating)),
      h('div', { class: 'row' },
        ref.provisional ? chip(`D’après ${PLAT[ref.source]}`) : ref.status === 'ok' ? chip('Moyenne des deux comptes') : null,
        ref.stale ? chip('À actualiser') : null),
      h('div', { class: 'split' }, h('span', null, 'Chess.com ', h('b', null, elo(r.chesscom?.rating))), h('span', null, 'Lichess ', h('b', null, elo(r.lichess?.rating)))),
      h('div', { class: 'split' }, h('span', null, 'Tournois ', h('b', null, r.competitive ? elo(r.competitive.rating) : '—')), r.competitive?.provisional ? chip('Début de parcours') : null));
  }));

  const stat = (v) => (v == null ? '—' : v);
  const detail = h('div', { class: 'table-wrap' }, h('table', null,
    h('thead', null, h('tr', null, h('th', null, ''), ['bullet', 'blitz', 'rapid'].map((c) => h('th', { class: 'r' }, CAT[c])))),
    h('tbody', null, [
      ['Elo Chess.com', (r) => eloCell(r.chesscom)], ['Elo Lichess', (r) => eloCell(r.lichess)],
      ['Elo PolyChess', (r) => (r.reference.rating == null ? '—' : elo(r.reference.rating))],
      ['Elo des tournois', (r) => (r.competitive ? elo(r.competitive.rating) : '—')],
      ['Parties (Chess.com / Lichess)', (r) => `${stat(r.chesscom?.games)} / ${stat(r.lichess?.games)}`],
      ['Victoires (Chess.com)', (r) => stat(r.chesscom?.wins)], ['Défaites (Chess.com)', (r) => stat(r.chesscom?.losses)], ['Nulles (Chess.com)', (r) => stat(r.chesscom?.draws)],
      ['Meilleur Elo PolyChess', (r) => (r.reference.best ? elo(r.reference.best) : '—')],
      ['Résultats en tournoi', (r) => (r.competitive ? `${r.competitive.wins} V · ${r.competitive.losses} D · ${r.competitive.draws} N` : '—')],
    ].map(([label, fn]) => h('tr', null, h('td', null, label), ['bullet', 'blitz', 'rapid'].map((c) => h('td', { class: 'r' }, fn(p.ratings[c]))))))));

  const initials = String(pl.name ?? '?').trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toLocaleUpperCase('fr-FR') ?? '').join('');
  const eligibilityReasons = p.eligibility.reasons.map((reason) => {
    if (reason.includes('Aucun compte externe')) return 'Ajoutez un compte Chess.com ou Lichess à votre profil.';
    if (reason.includes('à confirmer pour les récompenses')) return 'Compte public importé ; confirmation nécessaire pour les récompenses.';
    if (reason.startsWith('Profil non actif')) return 'Ce profil n’est pas actif.';
    if (reason.includes('Anomalie d’identité')) return 'La vérification du profil est en cours.';
    return reason;
  });
  root.append(
    h('section', { class: 'profile-hero' },
      h('span', { class: 'profile-avatar', 'aria-hidden': 'true' }, initials),
      h('div', { class: 'profile-identity' },
        h('span', { class: 'profile-kicker' }, 'Profil joueur'),
        h('h1', null, `${flag(pl.country)} ${pl.name}`),
        h('p', { class: 'profile-meta' }, `Membre depuis le ${fmtDay(pl.memberSince)} · mis à jour ${ago(pl.lastSyncedAt)}`),
        h('div', { class: 'row profile-badges' }, pl.status !== 'active' ? chip(pl.status === 'suspended' ? 'Profil suspendu' : 'Profil inactif', 'bad') : null,
          p.eligibility.eligible ? chip('Prêt pour les récompenses', 'ok') : chip('Profil à compléter', 'warn'))),
      h('div', { class: 'profile-accounts' }, p.accounts.map((a) => h('a', { class: 'btn small', href: a.url, target: '_blank', rel: 'noopener noreferrer' }, `${PLAT[a.platform]} · ${a.username} `, a.verified ? chip('confirmé', 'ok') : chip('pseudo importé', 'info'))))),
    p.eligibility.eligible ? null : h('div', { class: 'notice warn' }, h('strong', null, 'À compléter pour les récompenses : '), eligibilityReasons.join(' · ')),
    h('section', { class: 'profile-monthly' },
      h('div', { class: 'section-heading' }, h('div', null, h('h2', null, 'Progression sur 30 jours'))),
      h('div', { class: 'grid g3 monthly-grid' }, ['bullet', 'blitz', 'rapid'].map((c) => monthlyCard(c, p.monthlyProgress?.[c])))),
    h('div', { class: 'profile-current-heading' }, h('h2', null, 'Classements actuels')),
    clocks,
    h('div', { class: 'card', style: 'margin-top:1rem' }, h('h2', null, 'Évolution des notes'), tabs, chartBox),
    h('div', { class: 'card' }, h('h2', null, 'Détail des notes'), detail),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('h2', null, 'Historique des compétitions'), p.tournaments.length ? h('table', null, h('tbody', null, p.tournaments.map((t) => h('tr', null,
        h('td', null, h('a', { href: `#/tournoi/${t.id}` }, t.name)), h('td', { class: 'small muted' }, `${PLAT[t.platform]} · ${CAT[t.category]}`),
        h('td', { class: 'r' }, t.rank ? `${t.rank}ᵉ` : t.polyfun_status === 'waitlist' ? chip('attente') : chip(t.status === 'completed' ? '—' : 'inscrit', 'info')))))) : empty('Aucun tournoi pour le moment.')),
      h('div', { class: 'card' }, h('h2', null, 'Titres et récompenses'), p.awards.length ? h('ul', { style: 'padding-left:1.1rem;margin:0' }, p.awards.map((a) => h('li', null, `${state.config.awardLabels[a.award] ?? a.award}${a.category !== 'general' ? ` · ${CAT[a.category]}` : ''} — ${a.month}`))) : empty('Aucune récompense pour le moment.'))));
  drawChart();
}

export async function tournamentsPage(root) {
  const list = await api('/api/tournaments');
  const groups = [['Inscriptions et à venir', ['published', 'registration_open', 'registration_closed', 'in_progress', 'awaiting_results', 'results_review']], ['Terminés', ['completed']], ['Annulés', ['cancelled']]];
  root.append(h('h1', null, 'Tournois PolyFun'), ...groups.map(([title, sts]) => {
    const items = list.filter((t) => sts.includes(t.status));
    if (!items.length && title !== groups[0][0]) return null;
    return h('section', null, h('h2', null, title), items.length ? h('div', { class: 'grid g2' }, items.map(tournamentCard)) : empty('Aucun tournoi pour le moment.'));
  }));
}
const statusKind = (s) => ({ registration_open: 'ok', in_progress: 'info', awaiting_results: 'warn', results_review: 'warn', completed: '', cancelled: 'bad' }[s] ?? '');
function tournamentCard(t) {
  return h('a', { class: 'card', href: `#/tournoi/${t.id}`, style: 'text-decoration:none;color:inherit;display:block' },
    h('div', { class: 'row between' }, h('h3', { style: 'margin:0' }, t.name), chip(state.config.statusLabels[t.status] ?? t.status, statusKind(t.status))),
    h('p', { class: 'muted small', style: 'margin:.35rem 0' }, `${PLAT[t.platform]} · ${CAT[t.category]} · ${t.format === 'arena' ? 'Arena' : `Suisse, ${t.rounds} rondes`} · ${t.duration_minutes} min`),
    h('div', null, fmtDate(t.starts_at)),
    h('div', { class: 'small muted' }, `${t.registered}${t.max_participants ? ` / ${t.max_participants}` : ''} inscrits${t.waitlisted ? ` · ${t.waitlisted} en attente` : ''}`));
}

const GAME_STATUS = { confirmed: ['Confirmé', 'ok'], pending: ['En attente', 'warn'], contested: ['Contesté', 'bad'], void: ['Annulé', ''], ignored: ['Hors PolyFun', ''] };
export async function tournamentPage(root, id) {
  const [t, res] = await Promise.all([api(`/api/tournaments/${id}`, { as: state.adminToken ? 'admin' : 'public' }), api(`/api/tournaments/${id}/results`)]);
  const me = playerId();
  const mine = t.registrations.find((r) => r.player_id === me);
  const reload = () => { root.replaceChildren(); tournamentPage(root, id); };
  const regBox = h('div', { class: 'card' }, h('h2', null, 'Inscription'));
  if (t.status !== 'registration_open') regBox.append(h('p', { class: 'muted' }, t.status === 'published' ? 'Les inscriptions ouvriront prochainement.' : 'Les inscriptions ne sont pas ouvertes.'));
  else if (!state.playerToken) regBox.append(h('p', null, 'Créez votre profil et associez votre compte ', PLAT[t.platform], ' pour vous inscrire. '), h('a', { class: 'btn primary', href: '#/moi' }, 'Créer mon profil'));
  else if (mine) regBox.append(h('p', null, 'Vous êtes ', chip(mine.polyfun_status === 'registered' ? 'inscrit sur PolyFun' : 'sur liste d’attente', 'ok'), ' ', chip(mine.external_status === 'confirmed' ? `inscrit sur ${PLAT[t.platform]}` : `à rejoindre sur ${PLAT[t.platform]}`, mine.external_status === 'confirmed' ? 'ok' : 'warn')),
    h('p', { class: 'small muted' }, `N’oubliez pas de confirmer aussi votre inscription sur ${PLAT[t.platform]}.`),
    t.external_url ? h('p', null, h('a', { class: 'btn', href: t.external_url, target: '_blank', rel: 'noopener noreferrer' }, `Rejoindre sur ${PLAT[t.platform]}`)) : null,
    h('button', { class: 'danger', onClick: async () => { if (await run(() => api(`/api/tournaments/${id}/register`, { method: 'DELETE', as: 'player' }), 'Inscription retirée.')) reload(); } }, 'Me désinscrire'));
  else regBox.append(h('p', null, `Reliez un compte ${PLAT[t.platform]} pour vous inscrire.${t.min_rating || t.max_rating ? ` Elo accepté : ${t.min_rating ?? '—'} à ${t.max_rating ?? '—'}.` : ''}`),
    h('button', { class: 'primary', onClick: async (e) => { e.target.disabled = true; const r = await run(() => api(`/api/tournaments/${id}/register`, { method: 'POST', as: 'player' })); if (r) { toast(r.next); reload(); } else e.target.disabled = false; } }, 'M’inscrire'));

  const standings = res.standings.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'sheet' }, h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'Joueur'), h('th', { class: 'r' }, 'Score'), h('th', { class: 'r' }, 'Perf.'))),
    h('tbody', null, res.standings.map((s) => h('tr', null, h('td', { class: 'rank' }, s.rank ?? '—'), h('td', { class: 'name' }, s.player_id ? h('a', { href: `#/joueur/${s.player_id}` }, s.name) : h('span', { class: 'muted' }, `${s.username} (hors PolyFun)`)), h('td', { class: 'r num' }, s.score ?? '—'), h('td', { class: 'r num' }, s.performance ?? '—')))))) : empty('Le classement sera publié à la fin du tournoi.');

  const games = res.games.filter((g) => g.status !== 'ignored');
  const gamesTable = games.length ? h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, h('th', null, 'Ronde'), h('th', null, 'Blancs'), h('th', null, 'Noirs'), h('th', null, 'Résultat'), h('th', null, 'Statut'), h('th', null, ''))),
    h('tbody', null, games.map((g) => { const [lab, kind] = GAME_STATUS[g.status]; const mineG = me && [g.white_player_id, g.black_player_id].includes(me);
      return h('tr', null, h('td', null, g.round ?? '—'), h('td', null, g.white_username), h('td', null, g.black_username), h('td', { class: 'num' }, g.result), h('td', null, chip(lab, kind), g.note ? h('div', { class: 'small muted' }, g.note) : null),
        h('td', null, mineG && ['confirmed', 'pending'].includes(g.status) ? h('button', { class: 'small', onClick: async () => { const why = await askReason('Contester ce résultat', { label: 'Pourquoi ce résultat est-il incorrect ?', min: 5 }); if (why && await run(() => api(`/api/results/${g.id}/contest`, { method: 'POST', as: 'player', body: { reason: why } }), 'Contestation enregistrée.')) reload(); } }, 'Contester') : null)); })))) : empty('Aucune partie récupérée pour le moment.');

  root.append(
    h('p', null, h('a', { href: '#/tournois' }, '← Tous les tournois')),
    h('div', { class: 'row between' }, h('h1', null, t.name), chip(state.config.statusLabels[t.status], statusKind(t.status))),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('h2', null, 'Informations'), h('dl', { style: 'margin:0;display:grid;grid-template-columns:auto 1fr;gap:.25rem 1rem' },
        h('dt', { class: 'muted' }, 'Plateforme'), h('dd', { style: 'margin:0' }, t.external_url ? h('a', { href: t.external_url, target: '_blank', rel: 'noopener noreferrer' }, PLAT[t.platform]) : `${PLAT[t.platform]} (tournoi externe à associer)`),
        h('dt', { class: 'muted' }, 'Cadence'), h('dd', { style: 'margin:0' }, CAT[t.category]),
        h('dt', { class: 'muted' }, 'Format'), h('dd', { style: 'margin:0' }, t.format === 'arena' ? 'Arena' : `Suisse · ${t.rounds} rondes`),
        h('dt', { class: 'muted' }, 'Début'), h('dd', { style: 'margin:0' }, `${fmtDate(t.starts_at)} · ${t.duration_minutes} min`),
        h('dt', { class: 'muted' }, 'Clôture'), h('dd', { style: 'margin:0' }, fmtDate(t.registration_closes_at)),
        h('dt', { class: 'muted' }, 'Elo'), h('dd', { style: 'margin:0' }, `${t.min_rating ?? '—'} à ${t.max_rating ?? '—'} (${PLAT[t.platform]})`),
        h('dt', { class: 'muted' }, 'Places'), h('dd', { style: 'margin:0' }, t.max_participants ? `${t.registered} / ${t.max_participants}` : `${t.registered} inscrits`)),
        t.description ? h('p', { style: 'margin-top:.75rem' }, t.description) : null,
        t.rules ? h('p', null, h('strong', null, 'Règlement : '), t.rules) : null, t.rewards ? h('p', null, h('strong', null, 'Récompenses : '), t.rewards) : null),
      regBox),
    t.status === 'results_review' ? h('div', { class: 'notice warn' }, 'Les résultats sont en cours de vérification. Le classement sera mis à jour ensuite.') : null,
    h('div', { class: 'card' }, h('h2', null, 'Classement du tournoi'), standings,
      res.internalEloApplied ? h('p', { class: 'hint' }, 'Les résultats confirmés ont été pris en compte dans le classement PolyChess.') : null),
    h('div', { class: 'card' }, h('h2', null, 'Parties'), gamesTable),
    h('div', { class: 'card' }, h('h2', null, 'Participants'), t.registrations.length ? h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, h('th', null, 'Joueur'), h('th', { class: 'r' }, `Elo ${CAT[t.category]}`), h('th', null, 'PolyFun'), h('th', null, PLAT[t.platform]))),
      h('tbody', null, t.registrations.map((r) => h('tr', null, h('td', null, h('a', { href: `#/joueur/${r.player_id}` }, r.name)), h('td', { class: 'r num' }, r.rating_at_registration ?? '—', r.rating_from_cache ? chip('Note provisoire', 'warn') : null),
        h('td', null, chip(r.polyfun_status === 'registered' ? 'Inscrit' : 'Liste d’attente', r.polyfun_status === 'registered' ? 'ok' : 'warn')),
        h('td', null, chip(r.external_status === 'confirmed' ? 'Confirmé' : r.external_status === 'absent' ? 'Absent' : 'À rejoindre', r.external_status === 'confirmed' ? 'ok' : r.external_status === 'absent' ? 'bad' : 'warn'))))))) : empty('Aucun inscrit pour le moment.')));
}

export async function awardsPage(root) {
  let month = '';
  const box = h('div');
  const draw = async () => {
    const d = await api(`/api/awards${month ? `?month=${month}` : ''}`);
    month = d.month;
    box.replaceChildren(
      h('div', { class: 'row' }, h('label', { style: 'margin:0' }, 'Mois ', h('input', { type: 'month', value: d.month, onChange: (e) => { month = e.target.value; draw(); } })),
        d.months.length ? h('span', { class: 'small muted' }, `Mois disponibles : ${d.months.join(', ')}`) : null),
      d.awards.length ? h('div', { class: 'grid g3', style: 'margin-top:1rem' }, d.awards.map((a) => h('div', { class: 'card award' },
        h('div', { class: 'small muted' }, `${a.label}${a.category !== 'general' ? ` · ${CAT[a.category]}` : ''}`),
        h('div', { class: 'who' }, h('a', { href: `#/joueur/${a.playerId}`, style: 'color:inherit' }, a.name)),
        h('div', { class: 'num' }, awardValue(a)),
        null))) : empty('Aucune récompense à afficher pour cette période.'));
  };
  root.append(h('h1', null, 'Récompenses mensuelles'), h('p', { class: 'muted' }, 'Les joueurs mis à l’honneur pour leurs résultats et leur progression.'), box);
  await draw();
}
function awardValue(a) {
  if (a.award === 'mvp') return a.category === 'general' ? 'Joueur du mois' : `${signed(a.value)} pts`;
  if (a.award === 'progression') return `${signed(a.value)} Elo`;
  if (a.award === 'best_player') return `Elo ${elo(a.value)}`;
  if (a.award === 'best_participant') return `${a.value} points`;
  if (a.award === 'best_performance') return `Résultat ${a.value}`;
  return `${a.value} victoires d’affilée`;
}
