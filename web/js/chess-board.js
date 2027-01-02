import { h } from './ui.js';
import { pieceSvg } from './chess-pieces.js';

const PIECES = {
  wk: '♔', wq: '♕', wr: '♖', wb: '♗', wn: '♘', wp: '♙',
  bk: '♚', bq: '♛', br: '♜', bb: '♝', bn: '♞', bp: '♟',
};
const names = { k:'roi', q:'dame', r:'tour', b:'fou', n:'cavalier', p:'pion' };
const arrowKeys = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

/** Glyphes Unicode conservés pour les usages texte (tests, libellés). */
export function pieceGlyph(piece) {
  return PIECES[`${piece.color}${piece.type}`] ?? '';
}

/**
 * Vraie pièce dessinée (SVG cburnett, style Lichess/Chess.com) injectée
 * dans la case. Les chaînes viennent du fichier statique chess-pieces.js,
 * jamais de données utilisateur.
 */
function pieceIcon(piece) {
  const el = h('span', {
    class: `chess-piece ${piece.color === 'w' ? 'white-piece' : 'black-piece'}`,
    'aria-hidden': 'true',
  });
  el.innerHTML = pieceSvg(`${piece.color}${piece.type.toUpperCase()}`) || pieceGlyph(piece);
  return el;
}

export function createChessBoard({ getGame, onMove = () => {}, flipped = false, interactive = true, getPromotion = () => 'q' } = {}) {
  let selected = null;
  let legal = [];
  let flipState = flipped;
  let focusSquare = flipState ? 'h1' : 'a8';
  let arrows = [];
  let arrowOrigin = null;
  let arrowMode = false;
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

    // Surbrillance du dernier coup joué (cases départ + arrivée), façon Chess.com.
    let lastSquares = new Set();
    try {
      const hist = game.history?.({ verbose: true }) ?? [];
      const last = hist[hist.length - 1];
      if (last?.from && last?.to) lastSquares = new Set([last.from, last.to]);
    } catch { /* historique indisponible : aucune surbrillance */ }

    // Case du roi en échec (camp au trait), surlignée en rouge.
    let checkSquare = null;
    try {
      if (game.inCheck?.()) {
        const turn = game.turn();
        for (const f of 'abcdefgh') for (const r of '12345678') {
          const p = game.get(f + r);
          if (p && p.type === 'k' && p.color === turn) checkSquare = f + r;
        }
      }
    } catch { /* moteur sans inCheck : pas de surbrillance */ }

    board.replaceChildren(...rows.flatMap((rank, ri) => files.map((file, fi) => {
      const square = file + rank;
      const piece = game.get(square);
      const isLight = (ri + fi) % 2 === 0;
      const isLegal = legal.includes(square);
      const isCapture = isLegal && Boolean(piece);
      const legalTargets = selected === square && legal.length ? `. Coups possibles : ${legal.join(', ')}.` : '';
      const legalLabel = legal.includes(square) ? ' Coup légal.' : '';
      // Coordonnées façon Lichess : rang en haut à gauche de la première
      // colonne, fichier en bas à droite de la dernière rangée affichée.
      const rankCoord = fi === 0 ? h('span', { class: 'chess-coord rank', 'aria-hidden': 'true' }, rank) : null;
      const fileCoord = ri === rows.length - 1 ? h('span', { class: 'chess-coord file', 'aria-hidden': 'true' }, file) : null;
      const button = h('button', {
        type: 'button',
        class: `chess-square ${isLight ? 'light' : 'dark'}${selected === square ? ' selected' : ''}${isLegal ? ' legal' : ''}${isCapture ? ' capture' : ''}${lastSquares.has(square) ? ' last-move' : ''}${checkSquare === square ? ' check' : ''}`,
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
        oncontextmenu: (event) => {
          event.preventDefault();
          if (!arrowOrigin) arrowOrigin = square;
          else {
            if (arrowOrigin !== square) {
              const key = `${arrowOrigin}-${square}`;
              arrows = arrows.some((item) => `${item.from}-${item.to}` === key)
                ? arrows.filter((item) => `${item.from}-${item.to}` !== key)
                : [...arrows, { from: arrowOrigin, to: square, color: '#e6b84c' }];
            }
            arrowOrigin = null;
          }
          render();
        },
        onclick: () => {
          if (arrowMode) {
            if (!arrowOrigin) arrowOrigin = square;
            else {
              if (arrowOrigin !== square) arrows = [...arrows.filter((item) => !(item.from === arrowOrigin && item.to === square)), { from: arrowOrigin, to: square, color: '#e6b84c' }];
              arrowOrigin = null;
            }
            render();
            return;
          }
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
      }, piece ? pieceIcon(piece) : null, rankCoord, fileCoord);
      return button;
    }))));

    if (arrows.length) {
      const svgNS = 'http://www.w3.org/2000/svg';
      const overlay = document.createElementNS(svgNS, 'svg');
      overlay.setAttribute('class', 'chess-board-arrows'); overlay.setAttribute('viewBox', '0 0 800 800'); overlay.setAttribute('aria-hidden', 'true');
      const defs = document.createElementNS(svgNS, 'defs'); const marker = document.createElementNS(svgNS, 'marker');
      marker.setAttribute('id', 'poly-arrow-head'); marker.setAttribute('markerWidth', '5'); marker.setAttribute('markerHeight', '5'); marker.setAttribute('refX', '4'); marker.setAttribute('refY', '2.5'); marker.setAttribute('orient', 'auto');
      const head = document.createElementNS(svgNS, 'path'); head.setAttribute('d', 'M0,0 L5,2.5 L0,5 Z'); head.setAttribute('fill', 'context-stroke'); marker.append(head); defs.append(marker); overlay.append(defs);
      for (const arrow of arrows) {
        const fi = files.indexOf(arrow.from[0]), ri = rows.indexOf(arrow.from[1]), ti = files.indexOf(arrow.to[0]), tr = rows.indexOf(arrow.to[1]);
        if ([fi, ri, ti, tr].some((n) => n < 0)) continue;
        const line = document.createElementNS(svgNS, 'line');
        line.setAttribute('x1', String((fi + .5) * 100)); line.setAttribute('y1', String((ri + .5) * 100)); line.setAttribute('x2', String((ti + .5) * 100)); line.setAttribute('y2', String((tr + .5) * 100));
        line.setAttribute('stroke', arrow.color || '#e6b84c'); line.setAttribute('marker-end', 'url(#poly-arrow-head)'); overlay.append(line);
      }
      board.append(overlay);
    }

    if (restoreFocus) board.querySelector(`[data-square="${targetSquare}"]`)?.focus({ preventScroll: true });
  }

  render();
  return {
    element: board,
    refresh: render,
    setArrowMode: (value) => { arrowMode = !!value; arrowOrigin = null; },
    setArrows: (value = []) => { arrows = Array.isArray(value) ? value.filter((item) => item?.from && item?.to) : []; arrowOrigin = null; render(); },
    clearArrows: () => { arrows = []; arrowOrigin = null; render(); },
    toggleFlipped: () => { flipState = !flipState; selected = null; legal = []; focusSquare = flipState ? 'h1' : 'a8'; render(); },
    setFlipped: (value) => {
      flipState = !!value;
      selected = null;
      legal = [];
      focusSquare = flipState ? 'h1' : 'a8';
      render();
    },
  };
}
