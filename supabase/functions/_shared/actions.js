// Actions « joueur » et « administrateur » qui nécessitent un accès réseau aux plateformes.
// Le contrôle d'identité (JWT, appartenance à la table admins) est fait par la fonction appelante.
import { AppError, ExternalBadData, ExternalForbidden, ExternalNotFound, ExternalRateLimit, ExternalUnavailable } from './errors.js';
import { PLATFORM_LABEL, PLATFORMS } from './util.js';
import { readProfile, syncAccount, syncGames } from './worker.js';
import { LICHESS_CLOCKS } from './connectors.js';

const STATUS_BY_CODE = { requete_invalide: 400, non_authentifie: 401, interdit: 403, introuvable: 404, conflit: 409, preuve_absente: 422, compte_non_verifie: 409, elo_indisponible: 409, elo_obsolete: 409, elo_trop_bas: 409, elo_trop_haut: 409 };

/** Erreur SQL (private.fail : message français + code dans « hint ») ou erreur de connecteur -> AppError. */
export function toAppError(e) {
  if (e instanceof AppError) return e;
  if (e instanceof ExternalRateLimit) return new AppError(429, 'trop_de_requetes', `${PLATFORM_LABEL[e.platform] ?? 'La plateforme'} limite les requêtes : réessayez dans ${Math.ceil((e.retryAfterMs ?? 60000) / 1000)} s.`);
  if (e instanceof ExternalNotFound) return new AppError(404, 'introuvable', `Ce compte n'existe pas sur ${PLATFORM_LABEL[e.platform] ?? 'la plateforme'}.`);
  if (e instanceof ExternalUnavailable) return new AppError(503, 'indisponible', `${PLATFORM_LABEL[e.platform] ?? 'La plateforme'} est momentanément indisponible. Réessayez plus tard.`);
  if (e instanceof ExternalForbidden) return new AppError(403, 'interdit', e.message);
  if (e instanceof ExternalBadData) return new AppError(502, 'donnees_invalides', e.message);
  if (e?.hint && STATUS_BY_CODE[e.hint]) return new AppError(STATUS_BY_CODE[e.hint], e.hint, e.message);
  return new AppError(500, 'erreur_interne', 'Une erreur est survenue. Réessayez plus tard.');
}

const need = (cond, msg) => { if (!cond) throw new AppError(400, 'requete_invalide', msg); };
const COOLDOWN_SYNC_MS = 120_000;

export async function playerAction({ action, params = {}, userId }, { store, connectors, now = Date.now }) {
  const player = await store.getPlayerByUser(userId);
  if (!player) throw new AppError(400, 'requete_invalide', 'Créez d\'abord votre profil (page « Mon espace »).');
  const ownAccount = async (id) => {
    const acc = await store.getAccount(Number(id));
    if (!acc || acc.player_id !== player.id || acc.status === 'revoked') throw new AppError(404, 'introuvable', 'Compte associé introuvable.');
    return acc;
  };

  if (action === 'link_lichess_oauth') {
    const accessToken = String(params.accessToken ?? '').trim();
    need(accessToken.length >= 20 && accessToken.length <= 4096, 'Jeton Lichess manquant ou invalide.');
    need(typeof connectors.lichess?.fetchOAuthAccount === 'function', 'L’association OAuth Lichess n’est pas disponible.');
    // Le jeton est utilisé pour valider l’identité, puis il est oublié par l’API PolyChess.
    const profile = await connectors.lichess.fetchOAuthAccount(accessToken);
    return store.rpc('account_link_oauth', { p_player: player.id, p_username: profile.username, p_uid: profile.uid });
  }

  if (action === 'link') {
    need(PLATFORMS.includes(params.platform), 'Plateforme inconnue.');
    const username = String(params.username ?? '').trim();
    await store.rpc('account_link_precheck', { p_player: player.id, p_platform: params.platform, p_username: username });
    // Aucun code ni preuve de propriété : on associe directement le pseudonyme fourni.
    // La synchronisation initiale tentera ensuite de récupérer les classements publics.
    const linked = await store.rpc('account_link', { p_player: player.id, p_platform: params.platform, p_username: username, p_uid: null, p_canonical: username });
    let initialImport;
    try {
      initialImport = await syncAccount(linked.accountId, { store, connectors });
      if (initialImport.synced && linked.status === 'verified') {
        try { initialImport.games = await syncGames(linked.accountId, { store, connectors, now }); }
        catch (e) { initialImport.gamesError = toAppError(e).message; }
      }
    } catch (e) {
      initialImport = { synced: false, error: toAppError(e).message };
      try { await store.rpc('account_sync_error', { p_account: linked.accountId, p_message: initialImport.error }); } catch { /* journal facultatif */ }
    }
    return { ...linked, initialImport };
  }

  if (action === 'sync') {
    // Chess.com passe toujours en premier ; Lichess reste un fournisseur secondaire.
    const accounts = (await store.getAccountsOfPlayer(player.id))
      .filter((a) => a.status === 'verified' || a.status === 'pending')
      .sort((a, b) => (a.platform === 'chesscom' ? 0 : 1) - (b.platform === 'chesscom' ? 0 : 1));
    need(accounts.length > 0, 'Aucun compte associé à synchroniser.');
    const out = [];
    for (const a of accounts) {
      let rating = { skipped: 'récent' };
      let accountError = null;
      if (!a.last_checked_at || now() - Date.parse(a.last_checked_at) >= COOLDOWN_SYNC_MS) {
        try { rating = await syncAccount(a.id, { store, connectors }); }
        catch (e) {
          accountError = toAppError(e).message;
          try { await store.rpc('account_sync_error', { p_account: a.id, p_message: accountError }); } catch { /* journal facultatif */ }
        }
      }
      let games = { skipped: a.status !== 'verified' ? 'non_vérifié' : 'aucune_nouvelle_partie' };
      let gamesError = null;
      if (!accountError && a.status === 'verified' && (rating.synced || rating.skipped === 'récent')) {
        try { games = await syncGames(a.id, { store, connectors, now }); }
        catch (e) {
          gamesError = toAppError(e).message;
          try { await store.rpc('account_sync_error', { p_account: a.id, p_message: gamesError }); } catch { /* journal facultatif */ }
        }
      }
      out.push({ platform: a.platform, username: a.username, ...rating, games, ...(accountError ? { error: accountError } : {}), ...(gamesError ? { gamesError } : {}) });
    }
    return { primaryPlatform: accounts.some((a) => a.platform === 'chesscom') ? 'chesscom' : 'lichess', accounts: out };
  }

  if (action === 'register') {
    const t = await store.getTournament(Number(params.tournamentId));
    if (!t || t.status === 'draft') throw new AppError(404, 'introuvable', 'Tournoi introuvable.');
    let fromCache = true; let warning = null;
    if (t.venue === 'online' && t.status === 'registration_open') {
      const acc = (await store.getAccountsOfPlayer(player.id)).find((a) => a.platform === t.platform && a.status === 'verified');
      if (acc) {
        // Elo rafraîchi en direct ; si la plateforme ne répond pas, on se rabat sur le dernier Elo connu (règle d'obsolescence en base).
        try { const s = await syncAccount(acc.id, { store, connectors }); fromCache = !s.synced; if (fromCache) warning = 'Elo non actualisé en direct : dernier Elo connu utilisé.'; }
        catch (e) { warning = 'Elo non actualisé en direct : dernier Elo connu utilisé.'; }
      }
    }
    const r = await store.rpc('register_tournament_for', { p_tournament: t.id, p_player: player.id, p_from_cache: fromCache });
    return warning ? { ...r, warning } : r;
  }
  throw new AppError(400, 'requete_invalide', 'Action inconnue.');
}

export async function adminAction({ action, params = {}, actor }, { store, connectors }) {
  if (action === 'list_club_tournaments') {
    const lichess = connectors.lichess;
    need(lichess?.capabilities?.listClubTournaments && typeof lichess.fetchClubTournaments === 'function', 'La liste des tournois de club n’est pas disponible sur cette plateforme.');
    const tournaments = await lichess.fetchClubTournaments('polychessunikin', { max: 40 });
    return { platform: 'lichess', teamId: 'polychessunikin', tournaments };
  }
  if (action === 'create_arena') {
    const t = await store.getTournament(Number(params.tournamentId));
    if (!t) throw new AppError(404, 'introuvable', 'Tournoi introuvable.');
    need(t.venue === 'online' && t.platform === 'lichess' && t.format === 'arena', 'La création automatique concerne les arènes Lichess.');
    need(!t.external_id, 'Ce tournoi est déjà associé à un tournoi Lichess.');
    need(['draft', 'published', 'registration_open'].includes(t.status), 'Tournoi trop avancé pour être créé sur Lichess.');
    const created = await connectors.lichess.createArena({ name: t.name, category: t.category, startsAt: Date.parse(t.starts_at), durationMinutes: t.duration_minutes, clocks: LICHESS_CLOCKS });
    return store.rpc('tournament_set_external', { p_id: t.id, p_external_id: created.id, p_url: created.url, p_actor: actor });
  }
  if (action === 'rename_account') {
    const acc = await store.getAccount(Number(params.accountId));
    if (!acc) throw new AppError(404, 'introuvable', 'Compte associé introuvable.');
    need(String(params.newUsername ?? '').trim().length >= 2, 'Nouveau pseudonyme manquant.');
    const profile = await readProfile(connectors, acc.platform, String(params.newUsername).trim());
    if (!profile) throw new AppError(404, 'introuvable', `Ce compte n'existe pas sur ${PLATFORM_LABEL[acc.platform]}.`);
    return store.rpc('account_rename', { p_account: acc.id, p_profile: { uid: profile.uid, username: profile.username }, p_actor: actor, p_reason: String(params.reason ?? '') });
  }
  if (action === 'diagnose') {
    // Test des connexions réelles avec deux comptes publics connus.
    const probes = { chesscom: 'hikaru', lichess: 'DrNykterstein' };
    const out = {};
    for (const [platform, user] of Object.entries(probes)) {
      const t0 = Date.now();
      try { const p = await connectors[platform].fetchProfile(user); out[platform] = { ok: true, ms: Date.now() - t0, sample: p.username }; }
      catch (e) { out[platform] = { ok: false, ms: Date.now() - t0, error: e.message }; }
    }
    out.lichessTokenConfigured = !!connectors.lichess.capabilities.createTournament;
    return out;
  }
  throw new AppError(400, 'requete_invalide', 'Action inconnue.');
}
