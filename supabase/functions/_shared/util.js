export const CATEGORIES = ['bullet', 'blitz', 'rapid'];
export const PLATFORMS = ['chesscom', 'lichess'];
export const PLATFORM_LABEL = { chesscom: 'Chess.com', lichess: 'Lichess' };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const round2 = (n) => Math.round(n * 100) / 100;

export function monthRange(ym) {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(ym ?? '');
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]);
  return [Date.UTC(y, mo - 1, 1), Date.UTC(mo === 12 ? y + 1 : y, mo === 12 ? 0 : mo, 1)];
}
export const monthOf = (ms) => new Date(ms).toISOString().slice(0, 7);
export function previousMonth(ms) {
  const d = new Date(ms);
  return monthOf(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1));
}
