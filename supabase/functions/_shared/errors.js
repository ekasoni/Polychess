// Erreurs des connecteurs externes (Chess.com / Lichess).
export class ExternalError extends Error {
  constructor(message, { platform, status } = {}) {
    super(message);
    this.platform = platform;
    this.httpStatus = status;
  }
}
/** 404 : compte / ressource inexistant chez le fournisseur. */
export class ExternalNotFound extends ExternalError {}
/** 429 : limite atteinte. retryAfterMs = délai avant la prochaine tentative. */
export class ExternalRateLimit extends ExternalError {
  constructor(message, opts = {}) {
    super(message, opts);
    this.retryAfterMs = opts.retryAfterMs ?? 60_000;
  }
}
/** API indisponible (5xx, réseau, délai dépassé) : à retenter avec temporisation. */
export class ExternalUnavailable extends ExternalError {}
/** Réponse reçue mais inexploitable (JSON invalide, champs manquants). */
export class ExternalBadData extends ExternalError {}
/** Opération refusée par la plateforme (401/403) ou non supportée par l'API. */
export class ExternalForbidden extends ExternalError {}

/** Erreur « métier » renvoyée telle quelle au client (statut HTTP + code + message français). */
export class AppError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
