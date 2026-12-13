// Erreurs applicatives (HTTP) et erreurs de connecteurs externes.
export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
export const badRequest = (msg, details) => new AppError(400, 'requete_invalide', msg, details);
export const unauthorized = (msg = 'Authentification requise') => new AppError(401, 'non_authentifie', msg);
export const forbidden = (msg = 'Action non autorisée') => new AppError(403, 'interdit', msg);
export const notFound = (msg = 'Ressource introuvable') => new AppError(404, 'introuvable', msg);
export const conflict = (msg, details) => new AppError(409, 'conflit', msg, details);

// --- Connecteurs externes -------------------------------------------------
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
/** API indisponible (5xx, réseau, timeout) : à retenter avec temporisation. */
export class ExternalUnavailable extends ExternalError {}
/** Réponse reçue mais inexploitable (JSON invalide, champs manquants). */
export class ExternalBadData extends ExternalError {}
/** Opération refusée par la plateforme (401/403) ou non supportée par l'API. */
export class ExternalForbidden extends ExternalError {}
