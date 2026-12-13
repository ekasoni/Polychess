import crypto from 'node:crypto';

export const CATEGORIES = ['bullet', 'blitz', 'rapid'];
export const PLATFORMS = ['chesscom', 'lichess'];
export const PLATFORM_LABEL = { chesscom: 'Chess.com', lichess: 'Lichess' };

export const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
export const randomToken = (bytes = 24) => crypto.randomBytes(bytes).toString('base64url');

export function safeEqual(a, b) {
  const x = Buffer.from(String(a ?? ''));
  const y = Buffer.from(String(b ?? ''));
  if (x.length !== y.length) return false;
  return crypto.timingSafeEqual(x, y);
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function randomCode(len) {
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return out;
}
export const newPlayerId = () => `PC-${randomCode(6)}`;
export const newVerificationCode = () => `POLYCHESS-${randomCode(8)}`;

export const json = (v) => JSON.stringify(v ?? null);
export const parseJson = (s, fallback = null) => {
  try { return s == null ? fallback : JSON.parse(s); } catch { return fallback; }
};

/** Bornes UTC [début, fin[ d'un mois 'YYYY-MM' en ms. */
export function monthRange(ym) {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(ym ?? '');
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  return [Date.UTC(y, mo - 1, 1), Date.UTC(mo === 12 ? y + 1 : y, mo === 12 ? 0 : mo, 1)];
}
export const monthOf = (ms) => new Date(ms).toISOString().slice(0, 7);
export function previousMonth(ms) {
  const d = new Date(ms);
  return monthOf(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1));
}

export const round2 = (n) => Math.round(n * 100) / 100;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
