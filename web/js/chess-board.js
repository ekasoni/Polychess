import { h } from './ui.js';

const PIECES = {
  wk: '♔', wq: '♕', wr: '♖', wb: '♗', wn: '♘', wp: '♙',
  bk: '♚', bq: '♛', br: '♜', bb: '♝', bn: '♞', bp: '♟',
};
const names = { k:'roi', q:'dame', r:'tour', b:'fou', n:'cavalier', p:'pion' };
const arrowKeys = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

/** Unicode chess symbols are bundled in the browser font stack: no missing SVG sprite dependency. */
export function pieceGlyph(piece) {
  return PIECES[`${piece.color}${piece.type}`] ?? '';
}

function pieceIcon(piece) {
  return h('span', {
    class: `chess-piece ${piece.color === 'w' ? 'white-piece' : 'black-piece'}`,
    'aria-hidden': 'true',
  }, pieceGlyph(piece));
}

export function createChessBoard({ getGame, onMove = () => {}, flipped = false, interactive = true, getPromotion = () => 'q' } = {}) {
  let selected = null;
  let legal = [];
  let flipState = flipped;
  let focusSquare = flipState ? 'h1' : 'a8';
  const board = h('div', { class: 'chess-board', role: 'group', 'aria-label': 'Échiquier interactif. Utilisez les flèches pour parcourir les cases.' });
  const squareLabel = (square, piece) => `${square}, ${piece ? `${piece.color === 'w' ? 'blanc' : 'noir'} ${names[piece.type]}` : 'case vide'}`;

  function render() {
    const game = getGame();
    if (!game) { board.replaceChildren(); return; }
    const activeSquare = board.contains(document.activeElement) ? document.activeElement.dataset.square : null;
    const restoreFocus = Boolean(activeSquare);
    const targetSquare = activeSquare || selected || focusSquare;
    const rows = flipState ? [...'12345678'] : [...'87654321'];
    const files = flipState ? [...'hgfedcba'] : [...'abcdefgh'];

    board.replaceChildren(...rows.flatMap((rank, ri) => files.map((file, fi) => {
      const square = file + rank;
      const piece = game.get(square);
      const isLight = (ri + fi) % 2 === 0;
      const legalTargets = selected === square && legal.length ? `. Coups possibles : ${legal.join(', ')}.` : '';
      const legalLabel = legal.includes(square) ? ' Coup légal.' : '';
      const button = h('button', {
        type: 'button',
        class: `chess-square ${isLight ? 'light' : 'dark'}${selected === square ? ' selected' : ''}${legal.includes(square) ? ' legal' : ''}`,
        'data-square': square,
        'aria-label': squareLabel(square, piece) + legalTargets + legalLabel,
        'aria-pressed': selected === square ? 'true' : 'false',
        tabIndex: square === targetSquare ? 0 : -1,
        disabled: !interactive,
        onkeydown: (event) => {
          if (!arrowKeys.has(event.key)) return;
          event.preventDefault();
          const nextFile = fi + (event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0);
          const nextRank = ri + (event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0);
          if (files[nextFile] && rows[nextRank]) {
            focusSquare = files[nextFile] + rows[nextRank];
            board.querySelector(`[data-square="${focusSquare}"]`)?.focus();
          }
        },
        onclick: () => {
          const current = getGame();
          focusSquare = square;
          if (selected && legal.includes(square)) {
            try {
              const promotion = getPromotion({ from: selected, to: square, game: current }) || 'q';
              const move = current.move({ from: selected, to: square, promotion });
              selected = null;
              legal = [];
              onMove(move);
            } catch {
              selected = null;
              legal = [];
            }
          } else if (piece && piece.color === current.turn()) {
            selected = square;
            legal = current.moves({ square, verbose: true }).map((move) => move.to);
          } else {
            selected = null;
            legal = [];
          }
          render();
        },
      }, piece ? pieceIcon(piece) : null);
      return button;
    })));

    if (restoreFocus) board.querySelector(`[data-square="${targetSquare}"]`)?.focus({ preventScroll: true });
  }

  render();
  return {
    element: board,
    refresh: render,
    setFlipped: (value) => {
      flipState = !!value;
      selected = null;
      legal = [];
      focusSquare = flipState ? 'h1' : 'a8';
      render();
    },
  };
}
