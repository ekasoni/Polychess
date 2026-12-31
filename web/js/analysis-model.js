import { Chess } from './vendor/chess.js';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export function parsePgn(pgn) {
  const game = new Chess();
  game.loadPgn(String(pgn ?? ''), { strict: false });
  const moves = game.history({ verbose: true });
  const startFen = moves[0]?.before ?? game.header().FEN ?? START_FEN;
  return {
    headers: game.header(),
    startFen,
    moves: moves.map((move) => ({ san: move.san, uci: move.lan, fen: move.after, color: move.color })),
    positions: [startFen, ...moves.map((move) => move.after)],
  };
}

export function validateFen(fen) {
  const game = new Chess();
  game.load(String(fen ?? '').trim());
  return game.fen();
}

export function uciToMove(uci) {
  const match = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/i.exec(String(uci ?? '').trim());
  if (!match) throw new Error('Coup UCI invalide.');
  return { from: match[1].toLowerCase(), to: match[2].toLowerCase(), ...(match[3] ? { promotion: match[3].toLowerCase() } : {}) };
}

export function cpToExpectedScore(cp) {
  const bounded = Math.max(-1200, Math.min(1200, Number(cp) || 0));
  return 1 / (1 + 10 ** (-bounded / 400));
}

/** Décrit la perte de chances du joueur sans assimiler les centipions à un jugement universel. */
export function classifyMove(beforeWhiteCp, afterWhiteCp, mover) {
  const sign = mover === 'w' ? 1 : -1;
  const before = cpToExpectedScore(beforeWhiteCp * sign);
  const after = cpToExpectedScore(afterWhiteCp * sign);
  const loss = Math.max(0, before - after);
  if (loss >= 0.4) return { label: 'Gaffe', loss };
  if (loss >= 0.22) return { label: 'Erreur', loss };
  if (loss >= 0.1) return { label: 'Imprécision', loss };
  return { label: loss < 0.035 ? 'Bon coup' : 'À revoir', loss };
}

export function scoreToCentipawns(score) {
  if (!score) return null;
  if (score.type === 'cp') return Number(score.value);
  const mate = Number(score.value);
  return Math.sign(mate || 1) * (10000 - Math.min(99, Math.abs(mate)) * 10);
}
