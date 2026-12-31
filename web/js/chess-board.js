import { h } from './ui.js';

const symbols = { wk:'♔', wq:'♕', wr:'♖', wb:'♗', wn:'♘', wp:'♙', bk:'♚', bq:'♛', br:'♜', bb:'♝', bn:'♞', bp:'♟' };
const names = { k:'roi',q:'dame',r:'tour',b:'fou',n:'cavalier',p:'pion' };

export function createChessBoard({ getGame, onMove = () => {}, flipped = false, interactive = true } = {}) {
  let selected = null;
  let legal = [];
  let flipState = flipped;
  const board = h('div', { class:'chess-board', role:'group', 'aria-label':'Échiquier interactif' });
  const squareLabel = (square, piece) => `${square}, ${piece ? `${piece.color === 'w' ? 'blanc' : 'noir'} ${names[piece.type]}` : 'case vide'}`;
  function render() {
    const game = getGame();
    const rows = flipState ? [...'12345678'] : [...'87654321'];
    const files = flipState ? [...'hgfedcba'] : [...'abcdefgh'];
    board.replaceChildren(...rows.flatMap((rank, ri) => files.map((file, fi) => {
      const square = file + rank;
      const piece = game.get(square);
      const isLight = (ri + fi) % 2 === 0;
      const button = h('button', {
        type:'button', class:`chess-square ${isLight?'light':'dark'}${selected===square?' selected':''}${legal.includes(square)?' legal':''}`,
        'aria-label':squareLabel(square,piece), 'aria-pressed':selected===square ? 'true' : 'false', disabled:!interactive,
        onclick:() => {
          const current = getGame();
          if (selected && legal.includes(square)) {
            try { const move = current.move({ from:selected, to:square, promotion:'q' }); selected=null; legal=[]; onMove(move); }
            catch { selected=null; legal=[]; }
          } else if (piece && piece.color === current.turn()) {
            selected = square; legal = current.moves({ square, verbose:true }).map((move) => move.to);
          } else { selected=null; legal=[]; }
          render();
        },
      }, piece ? h('span',{class:`chess-piece ${piece.color==='w'?'white-piece':'black-piece'}`},symbols[piece.color+piece.type]) : null);
      return button;
    })));
  }
  render();
  return { element:board, refresh:render, setFlipped:(value)=>{flipState=!!value;selected=null;legal=[];render();} };
}
