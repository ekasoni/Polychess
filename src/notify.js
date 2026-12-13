import { parseJson } from './util.js';

export const NOTIFICATION_KINDS = {
  account_linked: 'Compte associé',
  sync_failed: 'Synchronisation échouée',
  rating_changed: 'Elo modifié',
  tournament_new: 'Nouveau tournoi',
  registration: 'Inscription',
  tournament_soon: 'Tournoi imminent',
  results: 'Résultats publiés',
  ranking: 'Nouveau classement',
  award: 'Récompense obtenue',
};

/**
 * Notifications internes (toujours disponibles) + annonces publiques Discord si un webhook est configuré.
 * E-mail et Telegram ne sont pas branchés : aucun faux envoi n'est simulé.
 */
export function makeNotify(ctx) {
  const insert = ctx.db.prepare('INSERT INTO notifications (player_id, kind, title, body, created_at) VALUES (?,?,?,?,?)');
  const prefsOf = ctx.db.prepare('SELECT notif_prefs FROM players WHERE id = ?');

  function notify(playerId, kind, title, body = '', { announce = false } = {}) {
    if (playerId) {
      const prefs = parseJson(prefsOf.get(playerId)?.notif_prefs, {});
      if (prefs[kind] === false) return false; // préférence désactivée par le joueur
    }
    insert.run(playerId ?? null, kind, title, body, ctx.now());
    if (announce && ctx.config.discordWebhook) {
      // Envoi non bloquant ; un échec ne doit jamais casser un traitement métier.
      Promise.resolve()
        .then(() => ctx.fetchImpl(ctx.config.discordWebhook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: `**${title}**\n${body}` }), signal: AbortSignal.timeout(8000) }))
        .catch(() => {});
    }
    return true;
  }
  return notify;
}
