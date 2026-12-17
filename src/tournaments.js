import { AppError, badRequest, conflict, forbidden, notFound, ExternalForbidden } from './errors.js';
import { tx } from './db.js';
import { CATEGORIES, PLATFORMS, PLATFORM_LABEL, HOUR, parseJson } from './util.js';
import { externalToApp } from './players.js';

// Cycle de vie : transitions autorisées (annulation possible tant que le tournoi n'est pas terminé).
const TRANSITIONS = {
  draft: ['published'],
  published: ['registration_open', 'draft'],
  registration_open: ['registration_closed'],
  registration_closed: ['in_progress', 'registration_open'],
  in_progress: ['awaiting_results'],
  awaiting_results: ['results_review', 'completed'],
  results_review: ['completed'],
  completed: [],
  cancelled: [],
};
export const STATUS_LABEL = {
  draft: 'Brouillon', published: 'Publié', registration_open: 'Inscriptions ouvertes', registration_closed: 'Inscriptions closes',
  in_progress: 'En cours', awaiting_results: 'Résultats attendus', results_review: 'Vérification des résultats', completed: 'Terminé', cancelled: 'Annulé',
};

const toMs = (v, label) => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Date.parse(v);
  if (!Number.isFinite(n)) throw badRequest(`Date invalide : ${label}.`);
  return n;
};
const intOrNull = (v, label, min = 0) => {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min) throw badRequest(`Valeur invalide : ${label}.`);
  return n;
};

export function makeTournaments(ctx) {
  const { db, config } = ctx;
  const get = (id) => {
    const t = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(id);
    if (!t) throw notFound('Tournoi introuvable.');
    return t;
  };

  function validate(input, base = {}) {
    const v = { ...base, ...input };
    const name = String(v.name ?? '').trim();
    if (name.length < 3 || name.length > 80) throw badRequest('Le nom du tournoi doit contenir entre 3 et 80 caractères.');
    if (!PLATFORMS.includes(v.platform)) throw badRequest('Plateforme invalide.');
    if (!CATEGORIES.includes(v.category)) throw badRequest('Cadence invalide.');
    if (!['arena', 'swiss'].includes(v.format)) throw badRequest('Format invalide (arena ou swiss).');
    const startsAt = toMs(v.starts_at, 'début');
    if (!startsAt) throw badRequest('La date de début est obligatoire.');
    const duration = intOrNull(v.duration_minutes, 'durée', 5);
    if (!duration || duration > 24 * 60) throw badRequest('Durée : entre 5 et 1440 minutes.');
    const minR = intOrNull(v.min_rating, 'Elo minimum');
    const maxR = intOrNull(v.max_rating, 'Elo maximum');
    if (minR != null && maxR != null && minR > maxR) throw badRequest('L’Elo minimum dépasse l’Elo maximum.');
    const maxP = intOrNull(v.max_participants, 'nombre de participants', 2);
    const rounds = intOrNull(v.rounds, 'rondes', 1);
    if (v.format === 'swiss' && !rounds) throw badRequest('Un tournoi suisse nécessite un nombre de rondes.');
    const rankingWeight = Number(v.ranking_weight ?? 1);
    if (!Number.isFinite(rankingWeight) || rankingWeight < 0.5 || rankingWeight > 5) throw badRequest('Le coefficient du classement doit être compris entre 0,5 et 5.');
    const opens = toMs(v.registration_opens_at, 'ouverture des inscriptions');
    const closes = toMs(v.registration_closes_at, 'clôture des inscriptions') ?? startsAt;
    if (opens && opens > closes) throw badRequest('L’ouverture des inscriptions doit précéder leur clôture.');
    if (closes > startsAt) throw badRequest('Les inscriptions doivent se clore avant le début du tournoi.');
    return { name, description: v.description ?? null, platform: v.platform, category: v.category, format: v.format, starts_at: startsAt, duration_minutes: duration, max_participants: maxP, min_rating: minR, max_rating: maxR, rounds: v.format === 'swiss' ? rounds : null, registration_opens_at: opens, registration_closes_at: closes, rules: v.rules ?? null, rewards: v.rewards ?? null, ranking_weight: rankingWeight, rated_internally: v.rated_internally === false || v.rated_internally === 0 ? 0 : 1 };
  }

  function create(input, actor) {
    const v = validate(input);
    const info = db.prepare(`INSERT INTO tournaments (name, description, platform, category, format, starts_at, duration_minutes, max_participants, min_rating, max_rating, rounds, registration_opens_at, registration_closes_at, rules, rewards, ranking_weight, rated_internally, created_by, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(v.name, v.description, v.platform, v.category, v.format, v.starts_at, v.duration_minutes, v.max_participants, v.min_rating, v.max_rating, v.rounds, v.registration_opens_at, v.registration_closes_at, v.rules, v.rewards, v.ranking_weight, v.rated_internally, actor, ctx.now());
    const id = Number(info.lastInsertRowid);
    ctx.audit(actor, 'tournament.create', 'tournament', id, { after: v });
    return get(id);
  }

  function update(id, patch, actor) {
    const t = get(id);
    if (!['draft', 'published', 'registration_open'].includes(t.status)) throw conflict('Ce tournoi ne peut plus être modifié.');
    const merged = validate(patch, t);
    db.prepare(`UPDATE tournaments SET name=?, description=?, platform=?, category=?, format=?, starts_at=?, duration_minutes=?, max_participants=?, min_rating=?, max_rating=?, rounds=?, registration_opens_at=?, registration_closes_at=?, rules=?, rewards=?, ranking_weight=?, rated_internally=? WHERE id=?`)
      .run(merged.name, merged.description, merged.platform, merged.category, merged.format, merged.starts_at, merged.duration_minutes, merged.max_participants, merged.min_rating, merged.max_rating, merged.rounds, merged.registration_opens_at, merged.registration_closes_at, merged.rules, merged.rewards, merged.ranking_weight, merged.rated_internally, id);
    ctx.audit(actor, 'tournament.update', 'tournament', id, { before: t, after: merged });
    return get(id);
  }

  function setStatus(t, to, actor, reason) {
    db.prepare('UPDATE tournaments SET status = ? WHERE id = ?').run(to, t.id);
    ctx.audit(actor, 'tournament.transition', 'tournament', t.id, { reason, before: { status: t.status }, after: { status: to } });
  }

  function transition(id, to, actor, reason = null) {
    const t = get(id);
    if (to === 'cancelled') {
      if (['completed', 'cancelled'].includes(t.status)) throw conflict('Ce tournoi est déjà terminé ou annulé.');
      if (!reason) throw badRequest('Un motif est obligatoire pour annuler.');
    } else if (!TRANSITIONS[t.status]?.includes(to)) {
      throw conflict(`Transition impossible : ${STATUS_LABEL[t.status]} → ${STATUS_LABEL[to] ?? to}.`);
    }
    if (to === 'registration_open' && t.status === 'published' && !t.external_id && t.platform === 'chesscom') {
      // Chess.com : le tournoi doit exister côté plateforme avant d'ouvrir les inscriptions.
      throw conflict('Associez d’abord le tournoi Chess.com (créé manuellement par un organisateur autorisé).');
    }
    setStatus(t, to, actor, reason);
    onEnter(get(id), to, reason);
    return get(id);
  }

  function onEnter(t, to, reason) {
    if (to === 'published') ctx.notify(null, 'tournament_new', `Nouveau tournoi : ${t.name}`, `${PLATFORM_LABEL[t.platform]} · ${t.category} · ${new Date(t.starts_at).toISOString().slice(0, 16).replace('T', ' ')} UTC`, { announce: true });
    if (to === 'registration_closed') {
      // Synchronisation avant clôture : les Elo des inscrits sont rafraîchis.
      for (const r of db.prepare("SELECT a.id, a.player_id, a.platform FROM registrations r JOIN external_accounts a ON a.player_id = r.player_id AND a.platform = ? AND a.status = 'verified' WHERE r.tournament_id = ? AND r.polyfun_status = 'registered'").all(t.platform, t.id)) {
        ctx.sync.enqueue('sync_account', { playerId: r.player_id, accountId: r.id, platform: r.platform, dedupe: true });
      }
      if (t.external_id) ctx.sync.enqueue('collect_tournament', { tournamentId: t.id, platform: t.platform, dedupe: true });
    }
    if (to === 'awaiting_results') ctx.sync.enqueue('collect_tournament', { tournamentId: t.id, platform: t.platform, dedupe: true });
    if (to === 'cancelled') {
      for (const r of db.prepare("SELECT player_id FROM registrations WHERE tournament_id = ? AND polyfun_status IN ('registered','waitlist')").all(t.id)) ctx.notify(r.player_id, 'registration', `Tournoi annulé : ${t.name}`, reason ?? '');
    }
  }

  // ------------------------------------------------------------------ association / création externe
  function parseExternalId(platform, format, raw) {
    const s = String(raw ?? '').trim();
    if (!s) throw badRequest('Identifiant ou adresse du tournoi externe manquant.');
    const patterns = platform === 'lichess' ? [/lichess\.org\/(?:tournament|swiss)\/([A-Za-z0-9]{8})/, /^([A-Za-z0-9]{8})$/] : [/chess\.com\/tournament\/(?:live\/)?([A-Za-z0-9_-]+)/, /^([A-Za-z0-9_-]{3,})$/];
    for (const p of patterns) { const m = p.exec(s); if (m) return m[1]; }
    throw badRequest('Adresse ou identifiant de tournoi non reconnu.');
  }
  const urlFor = (t, id) => (t.platform === 'lichess' ? `https://lichess.org/${t.format === 'swiss' ? 'swiss' : 'tournament'}/${id}` : `https://www.chess.com/tournament/live/${id}`);

  function associateExternal(id, raw, actor) {
    const t = get(id);
    if (['completed', 'cancelled'].includes(t.status)) throw conflict('Tournoi terminé ou annulé.');
    const extId = parseExternalId(t.platform, t.format, raw);
    db.prepare('UPDATE tournaments SET external_id = ?, external_url = ? WHERE id = ?').run(extId, urlFor(t, extId), id);
    ctx.audit(actor, 'tournament.associate_external', 'tournament', id, { before: { external_id: t.external_id }, after: { external_id: extId } });
    return get(id);
  }

  async function createExternal(id, actor) {
    const t = get(id);
    const conn = ctx.connectors[t.platform];
    if (!conn.capabilities.createTournament || t.format !== 'arena') {
      const why = t.platform === 'chesscom' ? 'L’API publique de Chess.com est en lecture seule : un organisateur autorisé doit créer le tournoi sur Chess.com, puis l’associer ici.' : t.format === 'swiss' ? 'Les tournois suisses Lichess se créent depuis une équipe : créez-le sur Lichess puis associez-le ici.' : 'Aucun jeton LICHESS_TOKEN (scope tournament:write) n’est configuré : créez le tournoi sur Lichess puis associez-le ici.';
      throw new AppError(422, 'creation_manuelle_requise', why);
    }
    try {
      const out = await conn.createArena({ name: t.name, category: t.category, startsAt: t.starts_at, durationMinutes: t.duration_minutes, clocks: config.tournaments.lichessClocks });
      db.prepare('UPDATE tournaments SET external_id = ?, external_url = ? WHERE id = ?').run(out.id, out.url, id);
      ctx.audit(actor, 'tournament.create_external', 'tournament', id, { after: out });
      return get(id);
    } catch (e) {
      if (e instanceof ExternalForbidden) throw new AppError(422, 'creation_refusee', 'Lichess a refusé la création (jeton invalide ou droits insuffisants).');
      throw externalToApp(e);
    }
  }

  // ------------------------------------------------------------------ inscriptions
  async function register(id, playerId) {
    const t = get(id);
    if (t.status !== 'registration_open') throw conflict('Les inscriptions ne sont pas ouvertes.');
    const now = ctx.now();
    if (t.registration_opens_at && now < t.registration_opens_at) throw conflict('Les inscriptions ne sont pas encore ouvertes.');
    if (t.registration_closes_at && now > t.registration_closes_at) throw conflict('Les inscriptions sont closes.');
    const p = db.prepare('SELECT id, status, display_name FROM players WHERE id = ?').get(playerId);
    if (!p) throw notFound('Joueur introuvable.');
    if (p.status !== 'active') throw forbidden('Ce profil ne peut pas s’inscrire pour le moment.');
    const acc = db.prepare("SELECT * FROM external_accounts WHERE player_id = ? AND platform = ? AND status = 'verified'").get(playerId, t.platform);
    if (!acc) throw new AppError(422, 'compte_non_confirme', `Le pseudo est importé. Confirmez que le compte ${PLATFORM_LABEL[t.platform]} vous appartient pour vous inscrire au tournoi.`);
    const existing = db.prepare('SELECT * FROM registrations WHERE tournament_id = ? AND player_id = ?').get(id, playerId);
    if (existing && ['registered', 'waitlist'].includes(existing.polyfun_status)) throw conflict('Vous êtes déjà inscrit.');

    // Elo de la cadence sur la plateforme du tournoi : lecture en direct, sinon valeur en cache si récente.
    let fromCache = 0;
    try { await ctx.sync.syncAccount(acc.id); } catch { fromCache = 1; }
    const row = db.prepare('SELECT rating, collected_at FROM external_ratings WHERE account_id = ? AND category = ? ORDER BY collected_at DESC, id DESC LIMIT 1').get(acc.id, t.category);
    if (!row) throw new AppError(422, 'elo_indisponible', `Aucun Elo ${t.category} disponible sur ${PLATFORM_LABEL[t.platform]} : jouez des parties classées dans cette cadence.`);
    if (ctx.now() - row.collected_at > config.sync.staleAfterMs) throw new AppError(503, 'elo_obsolete', 'Votre Elo n’a pas pu être actualisé. Réessayez dans quelques minutes.');
    if (t.min_rating != null && row.rating < t.min_rating) throw new AppError(422, 'elo_trop_bas', `Elo ${row.rating} : minimum requis ${t.min_rating}.`);
    if (t.max_rating != null && row.rating > t.max_rating) throw new AppError(422, 'elo_trop_haut', `Elo ${row.rating} : maximum autorisé ${t.max_rating}.`);

    const count = db.prepare("SELECT COUNT(*) c FROM registrations WHERE tournament_id = ? AND polyfun_status = 'registered'").get(id).c;
    const status = t.max_participants != null && count >= t.max_participants ? 'waitlist' : 'registered';
    if (existing) {
      db.prepare('UPDATE registrations SET polyfun_status = ?, external_status = ?, rating_at_registration = ?, rating_collected_at = ?, rating_from_cache = ?, username = ?, updated_at = ? WHERE id = ?').run(status, 'pending', row.rating, row.collected_at, fromCache, acc.username, now, existing.id);
    } else {
      db.prepare('INSERT INTO registrations (tournament_id, player_id, polyfun_status, external_status, rating_at_registration, rating_collected_at, rating_from_cache, username, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run(id, playerId, status, 'pending', row.rating, row.collected_at, fromCache, acc.username, now, now);
    }
    ctx.audit(`joueur:${playerId}`, 'tournament.register', 'tournament', id, { after: { status, rating: row.rating } });
    ctx.notify(playerId, 'registration', status === 'registered' ? `Inscription confirmée : ${t.name}` : `Liste d’attente : ${t.name}`, status === 'registered' ? `Inscrit sur PolyFun. Rejoignez aussi le tournoi sur ${PLATFORM_LABEL[t.platform]}${t.external_url ? ` : ${t.external_url}` : ''}.` : 'Vous serez promu si une place se libère.');
    return { polyfun_status: status, external_status: 'pending', rating: row.rating, rating_collected_at: row.collected_at, from_cache: !!fromCache, external_url: t.external_url, next: `Inscription PolyFun enregistrée. Il reste à rejoindre le tournoi sur ${PLATFORM_LABEL[t.platform]} avec le compte ${acc.username}.` };
  }

  function withdraw(id, playerId) {
    const t = get(id);
    if (!['registration_open', 'registration_closed', 'published'].includes(t.status)) throw conflict('Retrait impossible à ce stade.');
    const r = db.prepare("SELECT * FROM registrations WHERE tournament_id = ? AND player_id = ? AND polyfun_status IN ('registered','waitlist')").get(id, playerId);
    if (!r) throw notFound('Aucune inscription active.');
    db.prepare("UPDATE registrations SET polyfun_status = 'withdrawn', updated_at = ? WHERE id = ?").run(ctx.now(), r.id);
    if (r.polyfun_status === 'registered' && t.max_participants != null) {
      const next = db.prepare("SELECT id, player_id FROM registrations WHERE tournament_id = ? AND polyfun_status = 'waitlist' ORDER BY created_at LIMIT 1").get(id);
      if (next) {
        db.prepare("UPDATE registrations SET polyfun_status = 'registered', updated_at = ? WHERE id = ?").run(ctx.now(), next.id);
        ctx.notify(next.player_id, 'registration', `Place confirmée : ${t.name}`, 'Une place s’est libérée : vous êtes inscrit.');
      }
    }
    ctx.audit(`joueur:${playerId}`, 'tournament.withdraw', 'tournament', id, { before: { status: r.polyfun_status } });
    return { ok: true };
  }

  // ------------------------------------------------------------------ lecture
  function list({ status, includeDemo = false } = {}) {
    const statusClause = status ? 'WHERE t.status = ?' : "WHERE t.status != 'draft'";
    const demoClause = includeDemo ? '' : " AND COALESCE(t.created_by, '') != 'démo'";
    const rows = db.prepare(`SELECT t.*, (SELECT COUNT(*) FROM registrations r WHERE r.tournament_id = t.id AND r.polyfun_status = 'registered') AS registered,
        (SELECT COUNT(*) FROM registrations r WHERE r.tournament_id = t.id AND r.polyfun_status = 'waitlist') AS waitlisted
        FROM tournaments t ${statusClause}${demoClause} ORDER BY t.starts_at DESC`).all(...(status ? [status] : []));
    return rows.map(present);
  }
  const present = (t) => ({ ...t, status_label: STATUS_LABEL[t.status], platform_label: PLATFORM_LABEL[t.platform] });

  function detail(id, { includeDraft = false, includeDemo = false } = {}) {
    const t = get(id);
    if (t.created_by === 'démo' && !includeDemo) throw notFound('Tournoi introuvable.');
    if (t.status === 'draft' && !includeDraft) throw notFound('Tournoi introuvable.');
    const regs = db.prepare(`SELECT r.player_id, p.display_name AS name, r.polyfun_status, r.external_status, r.rating_at_registration, r.rating_collected_at, r.rating_from_cache, r.username
      FROM registrations r JOIN players p ON p.id = r.player_id WHERE r.tournament_id = ? AND r.polyfun_status IN ('registered','waitlist') ORDER BY r.rating_at_registration DESC`).all(id);
    return { ...present(t), registrations: regs, registered: regs.filter((r) => r.polyfun_status === 'registered').length };
  }

  function results(id, { includeDemo = false } = {}) {
    const t = get(id);
    if (t.created_by === 'démo' && !includeDemo) throw notFound('Tournoi introuvable.');
    const standings = db.prepare('SELECT s.*, p.display_name AS name FROM tournament_standings s LEFT JOIN players p ON p.id = s.player_id WHERE s.tournament_id = ? ORDER BY COALESCE(s.rank, 9999), s.score DESC').all(id);
    const games = db.prepare('SELECT id, round, white_username, black_username, white_player_id, black_player_id, result, status, note, source, played_at, external_game_id, platform FROM tournament_games WHERE tournament_id = ? ORDER BY COALESCE(played_at, collected_at), id').all(id);
    const counts = {};
    for (const g of games) counts[g.status] = (counts[g.status] ?? 0) + 1;
    return { tournament: present(t), standings, games, counts, internalEloApplied: t.status === 'completed' && !!t.rated_internally };
  }

  // ------------------------------------------------------------------ collecte et validation des résultats
  function mapUsernames(t) {
    const rows = db.prepare(`SELECT a.username_lower AS u, a.player_id, a.status FROM registrations r JOIN external_accounts a ON a.player_id = r.player_id AND a.platform = ? AND a.status IN ('verified','pending')
      WHERE r.tournament_id = ? AND r.polyfun_status = 'registered'`).all(t.platform, t.id);
    return new Map(rows.map((r) => [r.u, { id: r.player_id, verified: r.status === 'verified' }]));
  }

  function ingestGames(t, games, source, { forcePending = false } = {}) {
    const map = mapUsernames(t);
    const stat = { added: 0, duplicates: 0, contested: 0, ignored: 0 };
    const sel = db.prepare('SELECT * FROM tournament_games WHERE platform = ? AND external_game_id = ?');
    const ins = db.prepare('INSERT INTO tournament_games (tournament_id, platform, external_game_id, round, white_username, black_username, white_player_id, black_player_id, result, status, note, source, played_at, collected_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
    tx(db, () => {
      for (const g of games) {
        if (!g.externalId || !g.white || !g.black) continue;
        const ex = sel.get(t.platform, String(g.externalId));
        if (ex) {
          if (ex.tournament_id !== t.id) continue;
          if (ex.result === g.result) { stat.duplicates++; continue; }
          if (ex.status !== 'contested') {
            db.prepare("UPDATE tournament_games SET status = 'contested', note = ? WHERE id = ?").run(`Résultat contradictoire entre deux collectes (${ex.result} puis ${g.result})`, ex.id);
            ctx.sync.anomaly('result_conflict', null, 'tournament_game', { tournamentId: t.id, gameId: ex.id, first: ex.result, second: g.result });
            stat.contested++;
          }
          continue;
        }
        const w = map.get(String(g.white).toLowerCase());
        const b = map.get(String(g.black).toLowerCase());
        let status; let note = null;
        if (!w || !b) { status = 'ignored'; note = 'Joueur non inscrit sur PolyFun : sans effet sur l’Elo interne'; stat.ignored++; }
        else if (w.id === b.id) { status = 'ignored'; note = 'Mêmes joueurs des deux côtés'; stat.ignored++; }
        else if (g.status === 'void') { status = 'void'; note = 'Partie annulée ou non jouée'; }
        else if (forcePending || g.status === 'pending') { status = 'pending'; note = forcePending ? 'Import manuel : à vérifier (lien ou PGN)' : 'Résultat à confirmer (abandon)'; }
        else if (!w.verified || !b.verified) { status = 'pending'; note = 'Compte non vérifié'; }
        else status = 'confirmed';
        ins.run(t.id, t.platform, String(g.externalId), g.round ?? null, g.white, g.black, w?.id ?? null, b?.id ?? null, g.result, status, note, source, g.playedAt || null, ctx.now());
        if (status !== 'ignored') stat.added++;
      }
    });
    return stat;
  }

  function computeStandings(t) {
    const games = db.prepare("SELECT white_player_id AS w, black_player_id AS b, white_username wu, black_username bu, result FROM tournament_games WHERE tournament_id = ? AND status = 'confirmed'").all(t.id);
    const pts = new Map();
    const add = (pid, uname, s) => { const e = pts.get(pid) ?? { pid, uname, score: 0, wins: 0, n: 0 }; e.score += s; e.n++; if (s === 1) e.wins++; pts.set(pid, e); };
    for (const g of games) {
      const s = g.result === '1-0' ? 1 : g.result === '0-1' ? 0 : 0.5;
      add(g.w, g.wu, s); add(g.b, g.bu, 1 - s);
    }
    const ordered = [...pts.values()].sort((a, c) => c.score - a.score || c.wins - a.wins || a.n - c.n);
    db.prepare('DELETE FROM tournament_standings WHERE tournament_id = ? AND source = ?').run(t.id, 'calculé');
    ordered.forEach((e, i) => db.prepare('INSERT OR REPLACE INTO tournament_standings (tournament_id, username, player_id, rank, score, performance, source) VALUES (?,?,?,?,?,?,?)').run(t.id, e.uname, e.pid, i + 1, e.score, null, 'calculé'));
  }

  async function collect(id, { jobId = null } = {}) {
    const t = get(id);
    if (!t.external_id) { ctx.sync.log(jobId, 'warn', t.platform, `Tournoi #${id} sans identifiant externe : collecte impossible`); return { skipped: true }; }
    if (['completed', 'cancelled', 'draft', 'published'].includes(t.status)) return { skipped: true };
    const data = await ctx.connectors[t.platform].fetchTournament(t.external_id, t.format);
    const now = ctx.now();
    db.prepare('UPDATE tournaments SET external_state = ?, last_collected_at = ?, collect_attempts = collect_attempts + 1 WHERE id = ?').run(data.state, now, id);

    // Statut « inscrit sur le tournoi externe » : distinct du statut PolyFun.
    const seen = new Set(data.players.map((u) => String(u).toLowerCase()));
    for (const r of db.prepare("SELECT id, username FROM registrations WHERE tournament_id = ? AND polyfun_status = 'registered'").all(id)) {
      if (seen.has(String(r.username).toLowerCase())) db.prepare("UPDATE registrations SET external_status = 'confirmed', updated_at = ? WHERE id = ?").run(now, r.id);
      else if (data.state === 'finished') db.prepare("UPDATE registrations SET external_status = 'absent', updated_at = ? WHERE id = ?").run(now, r.id);
    }
    if (data.standings?.length) {
      const map = mapUsernames(t);
      tx(db, () => {
        db.prepare("DELETE FROM tournament_standings WHERE tournament_id = ? AND source = ?").run(id, t.platform);
        for (const s of data.standings) db.prepare('INSERT OR REPLACE INTO tournament_standings (tournament_id, username, player_id, rank, score, performance, source) VALUES (?,?,?,?,?,?,?)').run(id, s.username, map.get(String(s.username).toLowerCase())?.id ?? null, s.rank ?? null, s.score ?? null, s.performance ?? null, t.platform);
      });
    }
    const stat = ingestGames(t, data.games, t.platform);
    ctx.sync.log(jobId, 'info', t.platform, `Tournoi #${id} : ${stat.added} parties ajoutées, ${stat.duplicates} doublons, ${stat.contested} contestées, ${stat.ignored} ignorées`);

    if (data.state === 'finished') return { state: 'finished', ...evaluate(id, 'système') };
    if (t.status === 'awaiting_results') scheduleRetry(t);
    return { state: data.state, ...stat };
  }

  function scheduleRetry(t) {
    const endsAt = t.starts_at + t.duration_minutes * 60_000;
    if (ctx.now() - endsAt > config.tournaments.collectGiveUpMs) return;
    ctx.sync.enqueue('collect_tournament', { tournamentId: t.id, platform: t.platform, runAfter: ctx.now() + config.tournaments.collectRetryMs, dedupe: true });
  }

  /** Validation automatique si tout est cohérent ; sinon file de vérification. */
  function evaluate(id, actor) {
    const t = get(id);
    if (['completed', 'cancelled'].includes(t.status)) return { status: t.status };
    const c = Object.fromEntries(db.prepare("SELECT status, COUNT(*) c FROM tournament_games WHERE tournament_id = ? GROUP BY status").all(id).map((r) => [r.status, r.c]));
    const usable = (c.confirmed ?? 0) + (c.pending ?? 0) + (c.contested ?? 0);
    const needsReview = (c.pending ?? 0) + (c.contested ?? 0);
    const endsAt = t.starts_at + t.duration_minutes * 60_000;
    if (usable === 0) {
      if (ctx.now() - endsAt > config.tournaments.collectGiveUpMs && t.status !== 'results_review') { setStatus(t, 'results_review', actor, 'Aucune partie récupérée dans le délai : saisie ou import manuel requis'); return { status: 'results_review', review: true }; }
      if (t.status === 'awaiting_results') scheduleRetry(t);
      return { status: t.status, waiting: true };
    }
    if (needsReview > 0) {
      if (t.status !== 'results_review') setStatus(t, 'results_review', actor, `${needsReview} partie(s) à vérifier`);
      return { status: 'results_review', review: true, pending: c.pending ?? 0, contested: c.contested ?? 0 };
    }
    finalize(id, actor, 'Validation automatique : résultats cohérents');
    return { status: 'completed', auto: true };
  }

  function finalize(id, actor, reason) {
    const t = get(id);
    if (t.status === 'completed') return t;
    if (!['awaiting_results', 'results_review', 'in_progress'].includes(t.status)) throw conflict('Ce tournoi ne peut pas être finalisé à ce stade.');
    setStatus(t, 'completed', actor, reason);
    db.prepare('UPDATE tournaments SET completed_at = ? WHERE id = ?').run(ctx.now(), id);
    computeStandingsIfMissing(get(id));
    const summary = ctx.ratings.rebuildInternal();
    ctx.audit(actor, 'ratings.rebuild', 'internal_ratings', id, { reason: `Fin du tournoi #${id}`, after: summary });
    for (const r of db.prepare("SELECT player_id FROM registrations WHERE tournament_id = ? AND polyfun_status = 'registered'").all(id)) {
      ctx.notify(r.player_id, 'results', `Résultats publiés : ${t.name}`, 'Consultez le classement du tournoi et votre Elo compétitif.');
    }
    ctx.notify(null, 'ranking', `Classements mis à jour après ${t.name}`, '', { announce: true });
    return get(id);
  }

  function computeStandingsIfMissing(t) {
    const n = db.prepare('SELECT COUNT(*) c FROM tournament_standings WHERE tournament_id = ?').get(t.id).c;
    if (!n) computeStandings(t);
  }

  /** Décision d'un administrateur sur une partie : confirmer, annuler, remettre en attente ou corriger le résultat. */
  function resolveGame(gameId, { status, result, reason }, actor) {
    const g = db.prepare('SELECT * FROM tournament_games WHERE id = ?').get(gameId);
    if (!g) throw notFound('Partie introuvable.');
    if (!reason || String(reason).trim().length < 3) throw badRequest('Un motif est obligatoire.');
    if (status && !['confirmed', 'void', 'contested', 'pending', 'ignored'].includes(status)) throw badRequest('Statut invalide.');
    if (result && !['1-0', '0-1', '1/2-1/2'].includes(result)) throw badRequest('Résultat invalide.');
    const next = { status: status ?? g.status, result: result ?? g.result };
    if (next.status === 'confirmed' && (!g.white_player_id || !g.black_player_id)) throw conflict('Les deux joueurs doivent être des membres inscrits pour confirmer cette partie.');
    db.prepare('UPDATE tournament_games SET status = ?, result = ?, validated_by = ?, validated_at = ?, note = ? WHERE id = ?').run(next.status, next.result, actor, ctx.now(), reason, gameId);
    ctx.audit(actor, 'game.resolve', 'tournament_game', gameId, { reason, before: { status: g.status, result: g.result }, after: next });
    const t = get(g.tournament_id);
    if (t.status === 'completed') {
      // Correction après publication : on recalcule tout (déterministe) et on rafraîchit le classement du tournoi.
      db.prepare("DELETE FROM tournament_standings WHERE tournament_id = ? AND source = 'calculé'").run(t.id);
      computeStandings(t);
      const summary = ctx.ratings.rebuildInternal();
      ctx.audit(actor, 'ratings.rebuild', 'internal_ratings', t.id, { reason: `Correction de la partie #${gameId}`, after: summary });
    } else if (t.status === 'results_review') {
      evaluate(t.id, actor);
    }
    return db.prepare('SELECT * FROM tournament_games WHERE id = ?').get(gameId);
  }

  /** Un joueur concerné peut contester un résultat : il passe en « contesté » et sort du calcul Elo. */
  function contestGame(gameId, playerId, reason) {
    const g = db.prepare('SELECT * FROM tournament_games WHERE id = ?').get(gameId);
    if (!g) throw notFound('Partie introuvable.');
    if (![g.white_player_id, g.black_player_id].includes(playerId)) throw forbidden('Seuls les joueurs de la partie peuvent la contester.');
    if (!reason || String(reason).trim().length < 5) throw badRequest('Expliquez brièvement la contestation.');
    db.prepare("UPDATE tournament_games SET status = 'contested', note = ? WHERE id = ?").run(`Contesté par un joueur : ${reason}`, gameId);
    ctx.audit(`joueur:${playerId}`, 'game.contest', 'tournament_game', gameId, { reason, before: { status: g.status }, after: { status: 'contested' } });
    const t = get(g.tournament_id);
    if (t.status === 'completed') { ctx.ratings.rebuildInternal(); ctx.audit('système', 'ratings.rebuild', 'internal_ratings', t.id, { reason: `Contestation de la partie #${gameId}` }); }
    ctx.notify(null, 'results', 'Résultat contesté', `Partie #${gameId} du tournoi « ${t.name} »`);
    return { status: 'contested' };
  }

  /** Import manuel (secours Chess.com) : toujours « en attente » jusqu'à vérification par un administrateur. */
  function importGames(id, games, actor) {
    const t = get(id);
    if (!Array.isArray(games) || !games.length || games.length > 500) throw badRequest('Liste de parties invalide (1 à 500).');
    const clean = games.map((g, i) => {
      const result = ['1-0', '0-1', '1/2-1/2'].includes(g.result) ? g.result : null;
      const ext = g.url ? String(g.url).split('/').filter(Boolean).pop() : g.external_id;
      if (!result || !g.white || !g.black || !ext) throw badRequest(`Partie ${i + 1} incomplète (blancs, noirs, résultat et lien ou identifiant requis).`);
      return { externalId: String(ext), white: String(g.white), black: String(g.black), result, round: g.round ?? null, playedAt: g.played_at ? Date.parse(g.played_at) : null, status: 'pending' };
    });
    const stat = ingestGames(t, clean, 'manuel', { forcePending: true });
    ctx.audit(actor, 'tournament.import_games', 'tournament', id, { after: stat, reason: 'Import manuel de parties' });
    return stat;
  }

  // ------------------------------------------------------------------ automatisme du cycle de vie
  function tick() {
    const now = ctx.now();
    const rows = db.prepare("SELECT * FROM tournaments WHERE status IN ('published','registration_open','registration_closed','in_progress','awaiting_results')").all();
    for (const t of rows) {
      const endsAt = t.starts_at + t.duration_minutes * 60_000;
      try {
        if (t.status === 'published' && t.registration_opens_at && now >= t.registration_opens_at && (t.platform === 'lichess' || t.external_id)) transition(t.id, 'registration_open', 'système', 'Ouverture planifiée');
        else if (t.status === 'registration_open' && now >= t.registration_closes_at) transition(t.id, 'registration_closed', 'système', 'Clôture planifiée');
        else if (t.status === 'registration_closed' && now >= t.starts_at) transition(t.id, 'in_progress', 'système', 'Début du tournoi');
        else if (t.status === 'in_progress' && now >= endsAt) transition(t.id, 'awaiting_results', 'système', 'Fin du tournoi');
        else if (t.status === 'awaiting_results') evaluate(t.id, 'système');
        // Rappel un peu avant le début.
        if (['registration_open', 'registration_closed'].includes(t.status) && t.starts_at - now <= HOUR && t.starts_at > now) {
          const tag = `[#${t.id}]`;
          const sent = db.prepare("SELECT 1 FROM notifications WHERE kind = 'tournament_soon' AND body LIKE ? LIMIT 1").get(`%${tag}%`);
          if (!sent) {
            for (const r of db.prepare("SELECT player_id FROM registrations WHERE tournament_id = ? AND polyfun_status = 'registered'").all(t.id)) ctx.notify(r.player_id, 'tournament_soon', `Tournoi imminent : ${t.name}`, `Début dans moins d’une heure ${tag}`);
            ctx.notify(null, 'tournament_soon', `Tournoi imminent : ${t.name}`, `Début dans moins d’une heure ${tag}`);
          }
        }
      } catch (e) {
        ctx.sync.log(null, 'error', t.platform, `Automatisme tournoi #${t.id} : ${e.message}`);
      }
    }
  }

  return { create, update, transition, associateExternal, createExternal, register, withdraw, list, detail, results, collect, evaluate, finalize, resolveGame, contestGame, importGames, ingestGames, tick, get };
}
