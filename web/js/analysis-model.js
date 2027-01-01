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

/** Estimation de précision inspirée des modèles publics d'analyse par perte en centipions. */
export function moveAccuracy(cpLoss) {
  const loss = Math.max(0, Number(cpLoss) || 0);
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss / 10) - 3.1669));
}

/** Classe un coup selon la perte d'évaluation du point de vue du joueur. */
export function classifyMove(beforeWhiteCp, afterWhiteCp, mover, bestMove = null, playedMove = null) {
  const sign = mover === 'w' ? 1 : -1;
  const cpLoss = Math.max(0, (Number(beforeWhiteCp) - Number(afterWhiteCp)) * sign);
  const accuracy = moveAccuracy(cpLoss);
  let label;
  if (bestMove && playedMove && bestMove === playedMove) label = 'Meilleur coup';
  else if (cpLoss <= 10) label = 'Excellent';
  else if (cpLoss <= 30) label = 'Bon coup';
  else if (cpLoss <= 80) label = 'Imprécision';
  else if (cpLoss <= 200) label = 'Erreur';
  else label = 'Gaffe';
  return { label, cpLoss, accuracy, loss: 1 - accuracy / 100 };
}

export function scoreToCentipawns(score) {
  if (!score) return null;
  if (score.type === 'cp') return Number(score.value);
  const mate = Number(score.value);
  return Math.sign(mate || 1) * (10000 - Math.min(99, Math.abs(mate)) * 10);
}
