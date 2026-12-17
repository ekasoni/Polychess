import { h, api, state, run, toast, chip, empty, fmtDate, ago, CAT, PLAT, setAdminToken, askReason, confirmDialog } from './lib.js';

const A = (path, opts = {}) => api(path, { ...opts, as: 'admin' });
let tab = 'supervision';
const TABS = [['supervision', 'Supervision'], ['tournois', 'Tournois'], ['resultats', 'Résultats à valider'], ['anomalies', 'Anomalies'], ['membres', 'Membres'], ['classements', 'Classements'], ['audit', 'Journal d’audit']];

export async function adminPage(root) {
  if (!state.adminToken) return login(root);
  try { await A('/api/admin/overview'); } catch (e) { if (e.status === 401 || e.status === 403) { setAdminToken(''); toast('Jeton administrateur refusé.', true); return login(root); } throw e; }
  const body = h('div');
  const show = async () => {
    nav.replaceChildren(...TABS.map(([k, l]) => h('button', { role: 'tab', 'aria-selected': String(k === tab), onClick: () => { tab = k; show(); } }, l)));
    body.replaceChildren(h('p', { class: 'muted' }, 'Chargement…'));
    try { body.replaceChildren(await SECTIONS[tab](show)); } catch (e) { body.replaceChildren(h('div', { class: 'notice bad' }, e.message)); }
  };
  const nav = h('div', { class: 'tabs', role: 'tablist' });
  root.append(h('div', { class: 'row between' }, h('h1', null, 'Administration'), h('button', { onClick: () => { setAdminToken(''); location.hash = '#/'; } }, 'Quitter')), nav, body);
  await show();
}

function login(root) {
  const input = h('input', { id: 'at', type: 'password', autocomplete: 'off' });
  root.append(h('h1', null, 'Administration'), h('form', { class: 'card', style: 'max-width:480px', onSubmit: (e) => { e.preventDefault(); setAdminToken(input.value.trim()); root.replaceChildren(); adminPage(root); } },
    h('div', { class: 'field' }, h('label', { for: 'at' }, 'Code administrateur'), input, h('p', { class: 'hint' }, 'Saisissez le code fourni par l’administrateur.')),
    h('button', { class: 'primary', type: 'submit' }, 'Se connecter')));
}

const table = (head, rows, empt = 'Aucune donnée.') => (rows.length ? h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, head.map((c) => h('th', null, c)))), h('tbody', null, rows))) : empty(empt));
const L_GAME = { confirmed: 'Confirmé', pending: 'En attente', contested: 'Contesté', void: 'Annulé', ignored: 'Hors PolyFun' };
const L_ACC = { pending: 'Pseudo importé', verified: 'Confirmé', revoked: 'Dissocié', closed: 'Compte fermé', not_found: 'Introuvable' };
const L_JOB = { queued: 'En attente', running: 'En cours', done: 'Terminée', failed: 'À relancer', dead: 'À examiner' };
const L_TASK = { sync_account: 'Profil et notes', sync_games: 'Parties', collect_tournament: 'Résultats du tournoi' };
const L_ANOMALY = { account_not_found: 'Compte introuvable', identity_mismatch: 'Identité du compte à vérifier', account_closed: 'Compte fermé', rating_jump: 'Variation de note inhabituelle', shared_account_claim: 'Compte associé à plusieurs profils', result_conflict: 'Résultat contradictoire' };
const L_STATUS = { open: 'À examiner', reviewed: 'Examinée', dismissed: 'Écartée' };
const L_ACTION = { 'job.retry': 'Relance d’un import', 'anomaly.review': 'Examen d’un signalement', 'ratings.rebuild': 'Recalcul du classement', 'season.create': 'Création d’une saison', 'awards.compute': 'Calcul des récompenses', 'tournament.create': 'Création d’un tournoi', 'tournament.update': 'Modification d’un tournoi', 'tournament.transition': 'Changement de statut d’un tournoi', 'tournament.associate_external': 'Association du tournoi externe', 'tournament.create_external': 'Création du tournoi sur la plateforme', 'tournament.register': 'Inscription au tournoi', 'tournament.withdraw': 'Désinscription du tournoi', 'game.resolve': 'Décision sur une partie', 'game.contest': 'Contestation d’une partie', 'tournament.import_games': 'Import de parties', 'account.rename': 'Changement de pseudonyme', 'player.create': 'Création d’un profil', 'account.link': 'Association d’un compte', 'account.verify': 'Confirmation d’un compte', 'account.revoke': 'Dissociation d’un compte', 'player.status': 'Modification du profil', 'account.claim_cancelled': 'Annulation d’une association' };
const L_ENTITY = { sync_job: 'import', anomaly: 'signalement', internal_ratings: 'classement PolyChess', monthly_awards: 'récompenses mensuelles', season: 'saison', tournament_game: 'partie', tournament: 'tournoi', external_account: 'compte', player: 'profil' };
const jobKind = (s) => ({ done: 'ok', queued: 'info', running: 'info', dead: 'bad', failed: 'bad' }[s] ?? '');

const SECTIONS = {
  async supervision(refresh) {
    const [ov, st, jobs, logs] = await Promise.all([A('/api/admin/overview'), A('/api/admin/sync-status'), A('/api/admin/jobs'), A('/api/admin/logs')]);
    const stat = (label, v, kind) => h('div', { class: 'card' }, h('div', { class: 'small muted' }, label), h('div', { style: 'font-family:var(--serif);font-size:2rem;font-weight:700' }, v), kind ? chip(kind[0], kind[1]) : null);
    return h('div', null,
      h('div', { class: 'grid g3' }, stat('Joueurs actifs', `${ov.activePlayers} / ${ov.players}`), stat('Comptes confirmés', ov.verifiedAccounts), stat('Pseudos importés', ov.pendingAccounts),
        stat('Imports en attente', ov.queuedJobs), stat('Imports à relancer', ov.deadJobs, ov.deadJobs ? ['À examiner', 'bad'] : null), stat('Signalements à examiner', ov.openAnomalies, ov.openAnomalies ? ['À vérifier', 'warn'] : null),
        stat('Parties à valider', ov.gamesToReview, ov.gamesToReview ? ['Action requise', 'warn'] : null)),
      h('div', { class: 'card' }, h('div', { class: 'row between' }, h('h2', null, 'État des plateformes'), h('button', { class: 'primary small', onClick: async (e) => {
        const btn = e.currentTarget; btn.disabled = true; btn.textContent = 'Vérification en cours…';
        const panel = body.querySelector('[data-live-check]');
        if (panel) panel.textContent = 'Vérification des connexions…';
        try {
          const result = await A('/api/admin/integrations/check', { method: 'POST' });
          if (panel) panel.replaceChildren(...['chesscom', 'lichess'].map((p) => { const c = result.checks[p]; return h('p', { class: 'small' }, h('strong', null, PLAT[p]), ' ', c.ok ? chip('Disponible', 'ok') : chip('Indisponible', 'bad')); }));
        } catch (err) { if (panel) panel.textContent = err.message; }
        finally { btn.disabled = false; btn.textContent = 'Vérifier les plateformes'; }
      } }, 'Vérifier les plateformes')),
        h('div', { 'data-live-check': true, class: 'stack small muted' }, 'Aucune vérification effectuée.'),
        table(['Plateforme', 'Dernière mise à jour', 'Tournois'],
        ['chesscom', 'lichess'].map((p) => h('tr', null, h('td', null, PLAT[p]), h('td', null, ago(st.lastSuccess.find((x) => x.platform === p)?.t)),
          h('td', null, st.capabilities[p].createTournament ? chip('Création disponible', 'ok') : chip('À créer sur la plateforme', 'warn')))))),
      h('div', { class: 'card' }, h('h2', null, 'Imports récents'), table(['Type', 'Plateforme', 'État', ''], jobs.slice(0, 40).map((j) => h('tr', null,
        h('td', null, L_TASK[j.type] ?? 'Import'), h('td', null, PLAT[j.platform] ?? '—'), h('td', null, chip(L_JOB[j.status] ?? 'En cours', jobKind(j.status))),
        h('td', null, ['dead', 'failed'].includes(j.status) ? h('button', { class: 'small', onClick: async () => { if (await run(() => A(`/api/admin/jobs/${j.id}/retry`, { method: 'POST' }), 'Tâche relancée.')) refresh(); } }, 'Relancer') : null))))),
      h('div', { class: 'card' }, h('h2', null, 'Activité récente'), table(['Date', 'Plateforme', 'État'], logs.slice(0, 40).map((l) => h('tr', null, h('td', { class: 'small' }, fmtDate(l.created_at)), h('td', null, PLAT[l.platform] ?? '—'), h('td', null, chip(l.level === 'error' ? 'À examiner' : l.level === 'warn' ? 'En attente' : 'Terminé', l.level === 'error' ? 'bad' : l.level === 'warn' ? 'warn' : '')))), 'Aucune activité.')));
  },

  async tournois(refresh) {
    const list = await A('/api/tournaments?all=1');
    const f = {}; const field = (key, label, attrs = {}) => { f[key] = h(attrs.tag ?? 'input', { id: `t-${key}`, ...attrs }); return h('div', { class: 'field' }, h('label', { for: `t-${key}` }, label), f[key]); };
    const sel = (key, label, opts) => { f[key] = h('select', { id: `t-${key}` }, opts.map(([v, l]) => h('option', { value: v }, l))); return h('div', { class: 'field' }, h('label', { for: `t-${key}` }, label), f[key]); };
    const form = h('form', { class: 'card', onSubmit: async (e) => {
      e.preventDefault();
      const iso = (el) => (el.value ? new Date(el.value).toISOString() : null);
      const body = { name: f.name.value, description: f.description.value || null, platform: f.platform.value, category: f.category.value, format: f.format.value, starts_at: iso(f.starts_at), duration_minutes: Number(f.duration.value), max_participants: f.max.value || null, min_rating: f.min.value || null, max_rating: f.maxr.value || null, rounds: f.rounds.value || null, registration_opens_at: iso(f.opens), registration_closes_at: iso(f.closes), rules: f.rules.value || null, rewards: f.rewards.value || null, ranking_weight: Number(f.weight.value || 1) };
      if (await run(() => A('/api/tournaments', { method: 'POST', body }), 'Tournoi créé (brouillon).')) refresh();
    } },
      h('h2', null, 'Créer un tournoi'),
      h('div', { class: 'grid g3' }, field('name', 'Nom', { required: true, minlength: 3 }), sel('platform', 'Plateforme', [['lichess', 'Lichess'], ['chesscom', 'Chess.com']]), sel('category', 'Cadence', [['blitz', 'Blitz'], ['bullet', 'Bullet'], ['rapid', 'Rapid']]),
        sel('format', 'Format', [['arena', 'Arena'], ['swiss', 'Suisse']]), field('starts_at', 'Début', { type: 'datetime-local', required: true }), field('duration', 'Durée (minutes)', { type: 'number', value: 60, min: 5, required: true }),
        field('max', 'Participants max.', { type: 'number', min: 2 }), field('min', 'Elo minimum', { type: 'number', min: 0 }), field('maxr', 'Elo maximum', { type: 'number', min: 0 }),
        field('rounds', 'Rondes (Suisse)', { type: 'number', min: 1 }), field('weight', 'Importance du classement (0,5 à 5)', { type: 'number', value: 1, min: 0.5, max: 5, step: 0.1 }), field('opens', 'Ouverture des inscriptions', { type: 'datetime-local' }), field('closes', 'Clôture (défaut : début)', { type: 'datetime-local' })),
      field('description', 'Description', { tag: 'textarea' }), field('rules', 'Règlement', { tag: 'textarea' }), field('rewards', 'Récompenses', { tag: 'textarea' }),
      h('button', { class: 'primary', type: 'submit' }, 'Créer le brouillon'));

    const NEXT = { draft: [['published', 'Publier']], published: [['registration_open', 'Ouvrir les inscriptions']], registration_open: [['registration_closed', 'Clore les inscriptions']], registration_closed: [['in_progress', 'Démarrer']], in_progress: [['awaiting_results', 'Terminer / attendre les résultats']], awaiting_results: [], results_review: [] };
    const row = (t) => h('div', { class: 'card' },
      h('div', { class: 'row between' }, h('h3', { style: 'margin:0' }, h('a', { href: `#/tournoi/${t.id}` }, t.name)), chip(state.config.statusLabels[t.status], t.status === 'cancelled' ? 'bad' : '')),
      h('p', { class: 'small muted' }, `${PLAT[t.platform]} · ${CAT[t.category]} · ${t.format === 'swiss' ? 'Suisse' : 'Arena'} · ${fmtDate(t.starts_at)} · ${t.registered ?? 0} inscrits · ${t.external_id ? 'Tournoi associé' : 'Tournoi à associer'}`),
      h('div', { class: 'row' },
        (NEXT[t.status] ?? []).map(([to, label]) => h('button', { class: 'primary small', onClick: async () => { if (await run(() => A(`/api/tournaments/${t.id}/transition`, { method: 'POST', body: { to } }), `${label} : fait.`)) refresh(); } }, label)),
        !['completed', 'cancelled'].includes(t.status) ? h('button', { class: 'small', onClick: async () => {
          const input = h('input', { placeholder: t.platform === 'lichess' ? 'https://lichess.org/tournament/xxxxxxxx' : 'https://www.chess.com/tournament/live/...', style: 'width:100%' });
          const why = await askReason('Associer le tournoi externe', { label: 'Adresse ou identifiant du tournoi', min: 3 });
          if (why && await run(() => A(`/api/tournaments/${t.id}/external`, { method: 'POST', body: { value: why } }), 'Tournoi externe associé.')) refresh();
        } }, 'Associer le tournoi externe') : null,
        ['draft', 'published', 'registration_open'].includes(t.status) && !t.external_id ? h('button', { class: 'small', onClick: async () => { if (await run(() => A(`/api/tournaments/${t.id}/external/create`, { method: 'POST' }), 'Tournoi créé sur la plateforme.')) refresh(); } }, 'Créer sur la plateforme') : null,
        ['registration_closed', 'in_progress', 'awaiting_results', 'results_review'].includes(t.status) && t.external_id ? h('button', { class: 'small', onClick: async () => { await run(() => A(`/api/tournaments/${t.id}/collect`, { method: 'POST' }), 'Collecte programmée.'); } }, 'Collecter les résultats') : null,
        ['awaiting_results', 'results_review'].includes(t.status) ? h('button', { class: 'small', onClick: async () => { const why = await askReason('Finaliser sans attendre', { label: 'Motif (les parties en attente resteront exclues de l’Elo)' }); if (why && await run(() => A(`/api/tournaments/${t.id}/finalize`, { method: 'POST', body: { reason: why } }), 'Tournoi finalisé.')) refresh(); } }, 'Finaliser') : null,
        ['awaiting_results', 'results_review', 'in_progress'].includes(t.status) ? h('button', { class: 'small', onClick: async () => importDialog(t, refresh) }, 'Importer des parties') : null,
        !['completed', 'cancelled'].includes(t.status) ? h('button', { class: 'danger small', onClick: async () => { const why = await askReason('Annuler le tournoi', { label: 'Motif d’annulation (communiqué aux inscrits)' }); if (why && await run(() => A(`/api/tournaments/${t.id}/transition`, { method: 'POST', body: { to: 'cancelled', reason: why } }), 'Tournoi annulé.')) refresh(); } }, 'Annuler') : null));
    return h('div', null, form, h('h2', null, 'Tournois'), list.length ? list.map(row) : empty('Aucun tournoi.'));
  },

  async resultats(refresh) {
    const ts = (await A('/api/tournaments?all=1')).filter((t) => ['results_review', 'awaiting_results', 'in_progress', 'completed'].includes(t.status));
    const blocks = [];
    for (const t of ts) {
      const r = await api(`/api/tournaments/${t.id}/results`);
      const todo = r.games.filter((g) => ['pending', 'contested'].includes(g.status));
      if (!todo.length && t.status !== 'results_review') continue;
      blocks.push(h('div', { class: 'card' }, h('h3', null, h('a', { href: `#/tournoi/${t.id}` }, t.name), ' ', chip(state.config.statusLabels[t.status], 'warn')),
        table(['Partie', 'Blancs', 'Noirs', 'Résultat', 'Statut', 'Note', 'Décision'], todo.map((g) => h('tr', null, h('td', { class: 'small' }, g.external_game_id), h('td', null, g.white_username), h('td', null, g.black_username), h('td', null, g.result), h('td', null, chip(L_GAME[g.status] ?? g.status, g.status === 'contested' ? 'bad' : 'warn')), h('td', { class: 'small' }, g.note ?? ''),
          h('td', null, h('div', { class: 'row' }, ...[['confirmed', 'Confirmer'], ['void', 'Annuler'], ['result', 'Corriger']].map(([k, l]) => h('button', { class: 'small', onClick: async () => decide(g, k, refresh) }, l)))))), 'Plus aucune partie à valider.')));
    }
    return h('div', null, blocks.length ? blocks : empty('Aucun résultat à valider.'));
  },

  async anomalies(refresh) {
    const list = await A('/api/admin/anomalies');
    return h('div', null, table(['Date', 'Type', 'Joueur', 'Détails', 'Statut', ''], list.map((a) => h('tr', null, h('td', { class: 'small' }, fmtDate(a.created_at)), h('td', null, L_ANOMALY[a.kind] ?? 'Autre signalement'), h('td', null, a.player_id ? h('a', { href: `#/joueur/${a.player_id}` }, a.player_name) : '—'), h('td', { class: 'small' }, a.details?.username ? `${PLAT[a.details.platform] ?? ''} · ${a.details.username}` : a.details?.from != null ? `${a.details.from} → ${a.details.to}` : 'À examiner'),
      h('td', null, chip(L_STATUS[a.status] ?? 'À examiner', a.status === 'open' ? 'warn' : '')), h('td', null, a.status === 'open' ? h('div', { class: 'row' }, ...[['reviewed', 'Examinée'], ['dismissed', 'Écartée']].map(([s, l]) => h('button', { class: 'small', onClick: async () => { const note = await askReason(`Signalement : ${l.toLowerCase()}`, { label: 'Note de vérification' }); if (note && await run(() => A(`/api/admin/anomalies/${a.id}`, { method: 'POST', body: { status: s, note } }), 'Enregistré.')) refresh(); } }, l))) : a.review_note ?? ''))), 'Aucun signalement à examiner.'));
  },

  async membres(refresh) {
    const input = h('input', { type: 'search', placeholder: 'Rechercher un membre' });
    const out = h('div');
    const load = async () => {
      const list = await A(`/api/admin/players?search=${encodeURIComponent(input.value)}`);
      out.replaceChildren(table(['Membre', 'Statut', 'Comptes', 'Éligibilité', 'Actions'], list.map((p) => h('tr', null,
        h('td', null, h('a', { href: `#/joueur/${p.id}` }, p.display_name)),
        h('td', null, chip(({ active: 'Actif', suspended: 'Suspendu', inactive: 'Inactif' })[p.status] ?? p.status, p.status === 'active' ? 'ok' : 'bad')),
        h('td', null, p.accounts.map((a) => h('div', { class: 'small' }, `${PLAT[a.platform]} : ${a.username} `, chip(L_ACC[a.status] ?? a.status, a.status === 'verified' ? 'ok' : 'warn'), ' ', ['not_found', 'closed'].includes(a.status) ? h('button', { class: 'small', onClick: async () => { const nv = await askReason('Nouveau pseudonyme', { label: 'Nouveau pseudonyme (même compte, identifiant externe identique)', min: 2 }); if (!nv) return; const why = await askReason('Motif du changement de pseudonyme'); if (why && await run(() => A(`/api/admin/accounts/${a.id}/rename`, { method: 'POST', body: { username: nv, reason: why } }), 'Demande traitée.')) load(); } }, 'Changer le pseudo') : null))),
        h('td', { class: 'small' }, p.eligibility.eligible ? chip('Éligible', 'ok') : p.eligibility.reasons.join(' · ')),
        h('td', null, h('div', { class: 'row' }, p.status === 'active' ? h('button', { class: 'danger small', onClick: async () => { const why = await askReason(`Suspendre ${p.display_name}`); if (why && await run(() => A(`/api/admin/players/${p.id}/status`, { method: 'POST', body: { status: 'suspended', reason: why } }), 'Profil suspendu.')) load(); } }, 'Suspendre') : h('button', { class: 'small', onClick: async () => { const why = await askReason(`Réactiver ${p.display_name}`); if (why && await run(() => A(`/api/admin/players/${p.id}/status`, { method: 'POST', body: { status: 'active', reason: why } }), 'Profil réactivé.')) load(); } }, 'Réactiver'),
          h('button', { class: 'small', onClick: () => run(() => A(`/api/admin/players/${p.id}/sync`, { method: 'POST' }), 'Mise à jour du profil et import des parties demandés.') }, 'Synchroniser'))))), 'Aucun membre.'));
    };
    let timer; input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 250); });
    await load();
    return h('div', null, h('div', { class: 'field' }, input), out);
  },

  async classements(refresh) {
    const month = h('input', { type: 'month' });
    const sName = h('input', { placeholder: 'Saison 2027' }); const s1 = h('input', { type: 'date' }); const s2 = h('input', { type: 'date' });
    return h('div', { class: 'grid g2' },
      h('div', { class: 'card stack' }, h('h2', null, 'Recalcul contrôlé'),
        h('p', { class: 'small muted' }, 'Le classement des tournois est recalculé à partir des parties confirmées. À utiliser après une correction.'),
        h('button', { onClick: async () => { const why = await askReason('Reconstruire l’Elo compétitif'); if (why) { const r = await run(() => A('/api/admin/elo/rebuild', { method: 'POST', body: { reason: why } })); if (r) toast(`${r.games} parties rejouées pour ${r.players} joueurs.`); } } }, 'Reconstruire l’Elo compétitif')),
      h('div', { class: 'card stack' }, h('h2', null, 'Récompenses du mois'), h('div', { class: 'field' }, h('label', null, 'Mois à (re)calculer'), month),
        h('button', { onClick: async () => { if (!month.value) return toast('Choisissez un mois.', true); const why = await askReason('Calculer les récompenses'); if (why) { const r = await run(() => A('/api/admin/awards/compute', { method: 'POST', body: { month: month.value, reason: why } })); if (r) toast(`${r.awards} récompenses calculées, ${r.excluded.length} exclusions (seuil de parties).`); } } }, 'Calculer')),
      h('div', { class: 'card stack' }, h('h2', null, 'Créer une saison'), h('div', { class: 'field' }, h('label', null, 'Nom'), sName), h('div', { class: 'field' }, h('label', null, 'Début'), s1), h('div', { class: 'field' }, h('label', null, 'Fin'), s2),
        h('button', { class: 'primary', onClick: async () => { if (await run(() => A('/api/admin/seasons', { method: 'POST', body: { name: sName.value, starts_at: s1.value, ends_at: s2.value } }), 'Saison créée.')) { state.config.seasons = await api('/api/seasons'); refresh(); } } }, 'Créer')));
  },

  async audit() {
    const list = await A('/api/admin/audit?limit=200');
    return h('div', null, h('p', { class: 'muted' }, 'Historique des actions administratives.'), table(['Date', 'Auteur', 'Action', 'Objet', 'Motif', 'Avant → Après'], list.map((e) => h('tr', null, h('td', { class: 'small' }, fmtDate(e.created_at)), h('td', null, e.actor.startsWith('joueur:') ? 'Joueur' : e.actor === 'système' ? 'Système' : e.actor === 'admin' ? 'Administrateur' : e.actor), h('td', null, L_ACTION[e.action] ?? 'Action enregistrée'), h('td', { class: 'small' }, `${L_ENTITY[e.entity] ?? 'élément'}${e.entity_id ? ` #${e.entity_id}` : ''}`), h('td', { class: 'small' }, e.reason ?? ''),
      h('td', { class: 'small' }, e.before || e.after ? `${JSON.stringify(e.before ?? '')} → ${JSON.stringify(e.after ?? '')}`.slice(0, 220) : ''))), 'Historique vide.'));
  },
};

async function decide(g, kind, refresh) {
  let result = null; let status = kind;
  let extra = null;
  if (kind === 'result') {
    status = 'confirmed';
    const sel = h('select', { 'aria-label': 'Résultat corrigé' }, ['1-0', '0-1', '1/2-1/2'].map((r) => h('option', { value: r, selected: r === g.result }, r)));
    extra = h('div', { class: 'field' }, h('label', null, 'Résultat corrigé'), sel);
    const why = await askReason('Corriger le résultat', { label: 'Motif de la correction', extra });
    if (!why) return;
    result = sel.value;
    if (await run(() => A(`/api/results/${g.id}/validate`, { method: 'POST', body: { status, result, reason: why } }), 'Résultat corrigé et confirmé.')) refresh();
    return;
  }
  const why = await askReason(kind === 'confirmed' ? 'Confirmer le résultat' : 'Annuler la partie', { label: 'Motif (ex. PGN vérifié sur la plateforme)' });
  if (why && await run(() => A(`/api/results/${g.id}/validate`, { method: 'POST', body: { status, reason: why } }), 'Décision enregistrée.')) refresh();
}

async function importDialog(t, refresh) {
  const ta = h('textarea', { placeholder: 'Une partie par ligne :\nblancs;noirs;résultat;lien ou identifiant;ronde\nana_c;ben_c;1-0;https://www.chess.com/game/live/123456;1', rows: 6 });
  const why = await askReason(`Importer des parties — ${t.name}`, { label: 'Motif de l’import', extra: h('div', { class: 'field' }, h('label', null, 'Parties (résultat 1-0, 0-1 ou 1/2-1/2)'), ta, h('p', { class: 'hint' }, 'Les parties importées restent « en attente » jusqu’à votre vérification (lien ou PGN).')), confirm: 'Importer' });
  if (!why) return;
  const games = ta.value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [white, black, result, ref, round] = l.split(';').map((x) => x.trim()); return { white, black, result, url: /^https?:/.test(ref ?? '') ? ref : undefined, external_id: /^https?:/.test(ref ?? '') ? undefined : ref, round: round ? Number(round) : null }; });
  const r = await run(() => A(`/api/tournaments/${t.id}/games/import`, { method: 'POST', body: { games } }));
  if (r) { toast(`${r.added} parties importées (en attente), ${r.duplicates} doublons, ${r.ignored} ignorées.`); refresh(); }
}
