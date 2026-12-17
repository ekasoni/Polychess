import { AppError, badRequest, conflict, notFound, forbidden, ExternalNotFound, ExternalRateLimit, ExternalUnavailable } from './errors.js';
import { tx } from './db.js';
import { newPlayerId, newVerificationCode, randomToken, sha256, safeEqual, PLATFORMS, PLATFORM_LABEL } from './util.js';

const USERNAME_RE = { chesscom: /^[A-Za-z0-9_-]{3,25}$/, lichess: /^[A-Za-z0-9_-]{2,30}$/ };
const URL_OF = { chesscom: (u) => `https://www.chess.com/member/${u}`, lichess: (u) => `https://lichess.org/@/${u}` };
export const accountUrl = (platform, username) => URL_OF[platform](username);

/** Convertit une erreur de connecteur en erreur HTTP lisible. */
export function externalToApp(e) {
  if (e instanceof ExternalNotFound) return new AppError(404, 'compte_introuvable', 'Ce compte n’existe pas sur la plateforme.');
  if (e instanceof ExternalRateLimit) return new AppError(503, 'limite_plateforme', 'La plateforme limite temporairement les requêtes. Réessayez dans quelques minutes.');
  if (e instanceof ExternalUnavailable) return new AppError(503, 'plateforme_indisponible', 'La plateforme est momentanément indisponible. Réessayez plus tard.');
  return e;
}

export function makePlayers(ctx) {
  const { db } = ctx;

  function createPlayer({ display_name, country = null, avatar_url = null }) {
    const name = String(display_name ?? '').trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 40) throw badRequest('Le nom affiché doit contenir entre 2 et 40 caractères.');
    if (country != null && !/^[A-Za-z]{2}$/.test(country)) throw badRequest('Le pays doit être un code à 2 lettres (ex. CD).');
    if (avatar_url != null && !/^https:\/\//.test(avatar_url)) throw badRequest('L’avatar doit être une adresse https.');
    // Anti-contournement : un nom affiché identique est refusé (un joueur = un profil).
    const dup = db.prepare('SELECT id FROM players WHERE display_name = ? COLLATE NOCASE').get(name);
    if (dup) throw conflict('Un profil porte déjà ce nom. Un joueur ne peut avoir qu’un seul profil.');
    const id = newPlayerId();
    const secret = randomToken(24);
    const now = ctx.now();
    db.prepare('INSERT INTO players (id, display_name, country, avatar_url, token_hash, is_demo, created_at) VALUES (?,?,?,?,?,0,?)')
      .run(id, name, country ? country.toUpperCase() : null, avatar_url, sha256(secret), now);
    ctx.audit(`joueur:${id}`, 'player.create', 'player', id, { after: { display_name: name } });
    // Le jeton n'est montré qu'une fois ; seul son hachage est conservé.
    return { id, token: `${id}.${secret}`, display_name: name };
  }

  function authenticate(token) {
    if (typeof token !== 'string' || !token.includes('.')) return null;
    const [id, secret] = [token.slice(0, token.indexOf('.')), token.slice(token.indexOf('.') + 1)];
    const row = db.prepare('SELECT id, token_hash, status FROM players WHERE id = ?').get(id);
    if (!row || !safeEqual(row.token_hash, sha256(secret))) return null;
    return { id: row.id, status: row.status };
  }

  const getAccount = (playerId, accountId) => {
    const a = db.prepare('SELECT * FROM external_accounts WHERE id = ? AND player_id = ?').get(accountId, playerId);
    if (!a) throw notFound('Compte associé introuvable.');
    return a;
  };

  async function linkAccount(playerId, platform, usernameRaw) {
    if (!PLATFORMS.includes(platform)) throw badRequest('Plateforme inconnue (chesscom ou lichess).');
    const username = String(usernameRaw ?? '').trim();
    if (!USERNAME_RE[platform].test(username)) throw badRequest(`Pseudonyme ${PLATFORM_LABEL[platform]} invalide.`);
    const player = db.prepare('SELECT id, status FROM players WHERE id = ?').get(playerId);
    if (!player) throw notFound('Joueur introuvable.');
    if (player.status === 'suspended') throw forbidden('Profil suspendu.');
    const lower = username.toLowerCase();

    const mine = db.prepare("SELECT id FROM external_accounts WHERE player_id = ? AND platform = ? AND status IN ('pending','verified','closed','not_found')").get(playerId, platform);
    if (mine) throw conflict(`Un compte ${PLATFORM_LABEL[platform]} est déjà associé : dissociez-le avant d’en ajouter un autre.`);
    const taken = db.prepare("SELECT id FROM external_accounts WHERE platform = ? AND username_lower = ? AND status = 'verified'").get(platform, lower);
    if (taken) throw conflict('Ce compte est déjà vérifié par un autre joueur.');

    let profile;
    try { profile = await ctx.connectors[platform].fetchProfile(username); } catch (e) { throw externalToApp(e); }
    if (profile.status === 'closed' || profile.status === 'banned') throw badRequest('Ce compte est fermé ou suspendu sur la plateforme.');

    const code = newVerificationCode();
    const now = ctx.now();
    const info = db.prepare('INSERT INTO external_accounts (player_id, platform, username, username_lower, external_uid, status, verification_code, created_at, last_checked_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(playerId, platform, profile.username, lower, profile.uid, 'pending', code, now, now);
    const accountId = Number(info.lastInsertRowid);
    ctx.audit(`joueur:${playerId}`, 'account.link', 'external_account', accountId, { after: { platform, username: profile.username } });

    // Un même compte réclamé par deux profils : à examiner (aucune accusation automatique).
    const twin = db.prepare("SELECT DISTINCT player_id FROM external_accounts WHERE platform = ? AND external_uid = ? AND player_id != ? AND status != 'revoked'").all(platform, profile.uid, playerId);
    for (const t of twin) {
      ctx.anomaly('shared_account_claim', playerId, 'external_account', { platform, username: profile.username, otherPlayer: t.player_id });
    }
    ctx.sync.enqueue('sync_account', { playerId, accountId, platform, dedupe: true });
    ctx.sync.enqueue('sync_games', { playerId, accountId, platform, dedupe: true });
    const where = platform === 'chesscom' ? 'le champ « Lieu » (Location) de votre profil Chess.com' : 'la biographie de votre profil Lichess';
    return { accountId, platform, username: profile.username, status: 'pending', verification_code: code, instructions: `Ajoutez le code ${code} dans ${where}, enregistrez, puis lancez la vérification. Vous pourrez retirer le code ensuite.` };
  }

  async function verifyAccount(playerId, accountId) {
    const acc = getAccount(playerId, accountId);
    if (acc.status === 'verified') return { status: 'verified', already: true };
    if (acc.status === 'revoked') throw badRequest('Ce compte a été dissocié.');
    let profile;
    try { profile = await ctx.connectors[acc.platform].fetchProfile(acc.username); } catch (e) { throw externalToApp(e); }
    const now = ctx.now();
    if (acc.external_uid && profile.uid !== acc.external_uid) {
      ctx.anomaly('identity_mismatch', playerId, 'external_account', { platform: acc.platform, username: acc.username, expectedUid: acc.external_uid, gotUid: profile.uid });
      throw conflict('Le compte ne correspond plus à celui enregistré. Un administrateur va vérifier.');
    }
    if (profile.status !== 'active') {
      db.prepare('UPDATE external_accounts SET status = ?, last_checked_at = ? WHERE id = ?').run(profile.status === 'closed' ? 'closed' : 'closed', now, acc.id);
      throw badRequest('Ce compte est fermé ou suspendu sur la plateforme.');
    }
    const proof = String(profile.proofText ?? '').toUpperCase();
    if (!proof.includes(acc.verification_code)) {
      db.prepare('UPDATE external_accounts SET last_checked_at = ? WHERE id = ?').run(now, acc.id);
      throw new AppError(422, 'preuve_absente', `Le code ${acc.verification_code} n’a pas été trouvé sur le profil public. La plateforme peut mettre jusqu’à 12 h à actualiser (Chess.com) : réessayez plus tard.`);
    }
    tx(db, () => {
      try {
        db.prepare("UPDATE external_accounts SET status = 'verified', verified_at = ?, last_checked_at = ?, last_error = NULL WHERE id = ?").run(now, now, acc.id);
      } catch (e) {
        if (/UNIQUE/i.test(e.message)) throw conflict('Ce compte vient d’être vérifié par un autre joueur.');
        throw e;
      }
      // Les revendications non vérifiées du même compte par d'autres profils sont annulées.
      const losers = db.prepare("SELECT id, player_id FROM external_accounts WHERE platform = ? AND username_lower = ? AND id != ? AND status = 'pending'").all(acc.platform, acc.username_lower, acc.id);
      for (const l of losers) {
        db.prepare("UPDATE external_accounts SET status = 'revoked', revoked_at = ? WHERE id = ?").run(now, l.id);
        ctx.audit('système', 'account.claim_cancelled', 'external_account', l.id, { reason: 'Compte vérifié par un autre joueur' });
      }
      ctx.audit(`joueur:${playerId}`, 'account.verify', 'external_account', acc.id, { after: { platform: acc.platform, username: acc.username } });
    });
    ctx.notify(playerId, 'account_linked', `${PLATFORM_LABEL[acc.platform]} vérifié`, `Le compte ${acc.username} est confirmé.`);
    ctx.sync.enqueue('sync_account', { playerId, accountId: acc.id, platform: acc.platform, dedupe: true });
    ctx.sync.enqueue('sync_games', { playerId, accountId: acc.id, platform: acc.platform, dedupe: true });
    return { status: 'verified' };
  }

  function revokeAccount(playerId, accountId, actor) {
    const acc = getAccount(playerId, accountId);
    if (acc.status === 'revoked') return { status: 'revoked' };
    db.prepare("UPDATE external_accounts SET status = 'revoked', revoked_at = ? WHERE id = ?").run(ctx.now(), acc.id);
    ctx.audit(actor, 'account.revoke', 'external_account', acc.id, { before: { status: acc.status, username: acc.username, platform: acc.platform } });
    return { status: 'revoked' };
  }

  function setStatus(playerId, status, actor, reason) {
    if (!['active', 'suspended', 'inactive'].includes(status)) throw badRequest('Statut invalide.');
    if (!reason || String(reason).trim().length < 3) throw badRequest('Un motif est obligatoire.');
    const p = db.prepare('SELECT id, status FROM players WHERE id = ?').get(playerId);
    if (!p) throw notFound('Joueur introuvable.');
    db.prepare('UPDATE players SET status = ? WHERE id = ?').run(status, playerId);
    ctx.audit(actor, 'player.status', 'player', playerId, { reason, before: { status: p.status }, after: { status } });
    return { id: playerId, status };
  }

  function updateProfile(playerId, { country, avatar_url, notif_prefs }) {
    const p = db.prepare('SELECT * FROM players WHERE id = ?').get(playerId);
    if (!p) throw notFound('Joueur introuvable.');
    if (country !== undefined && country !== null && !/^[A-Za-z]{2}$/.test(country)) throw badRequest('Pays invalide.');
    if (avatar_url && !/^https:\/\//.test(avatar_url)) throw badRequest('Avatar invalide.');
    if (notif_prefs && typeof notif_prefs !== 'object') throw badRequest('Préférences invalides.');
    db.prepare('UPDATE players SET country = ?, avatar_url = ?, notif_prefs = ? WHERE id = ?').run(
      country === undefined ? p.country : country?.toUpperCase() ?? null,
      avatar_url === undefined ? p.avatar_url : avatar_url,
      notif_prefs ? JSON.stringify(notif_prefs) : p.notif_prefs,
      playerId,
    );
    return { ok: true };
  }

  return { createPlayer, authenticate, linkAccount, verifyAccount, revokeAccount, setStatus, updateProfile };
}
