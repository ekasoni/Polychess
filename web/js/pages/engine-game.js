import { Chess } from '../vendor/chess.js';
import { h } from '../ui.js';
import { createChessBoard } from '../chess-board.js';
import { StockfishClient } from '../stockfish.js';

export default async function engineGamePage(){
  const root=h('div',{class:'wrap section academy-page analysis-page'});
  root.append(h('header',{class:'page-head'},h('span',{class:'academy-kicker'},'ENTRAÎNEMENT'),h('h1','Jouer contre Stockfish'),h('p','Choisissez une couleur et une force de jeu. Les niveaux règlent la compétence du moteur et ne correspondent pas à un Elo garanti.')));
  let game=new Chess();let worker=null;let human='w';let thinking=false;
  const status=h('p',{class:'analysis-status','aria-live':'polite'},'Choisissez votre couleur puis jouez un coup.');
  const moves=h('ol',{class:'engine-game-moves'});
  const strength=h('select',{},h('option',{value:2},'Initiation · niveau moteur 2'),h('option',{value:8,selected:true},'Club · niveau moteur 8'),h('option',{value:15},'Avancé · niveau moteur 15'));
  const board=createChessBoard({getGame:()=>game,flipped:false,onMove:async(move)=>{moves.append(h('li',`${move.san}`));if(game.isGameOver()){status.textContent=game.isCheckmate()?'Échec et mat. Partie terminée.':'Partie terminée.';return;}await engineMove();}});
  async function engineMove(){if(thinking||game.isGameOver())return;thinking=true;status.textContent='Stockfish réfléchit…';board.refresh();try{worker ||= new StockfishClient();const result=await worker.analyze(game.fen(),{milliseconds:450,multiPV:1,skill:Number(strength.value)});if(result.bestmove&&result.bestmove!=='(none)'){const from=result.bestmove.slice(0,2),to=result.bestmove.slice(2,4),promotion=result.bestmove[4]||'q';const move=game.move({from,to,promotion});if(move)moves.append(h('li',`${move.san}`));}status.textContent=game.isGameOver()?(game.isCheckmate()?'Échec et mat. Partie terminée.':'Partie terminée.'):'À vous de jouer.';}catch(e){status.textContent=e.message;}finally{thinking=false;board.refresh();}}
  const reset=h('button',{class:'btn ghost',type:'button',onclick:()=>{worker?.stop();game=new Chess();moves.replaceChildren();status.textContent='Nouvelle partie.';board.refresh();if(human==='b')engineMove();}},'Recommencer');
  const color=h('select',{},h('option',{value:'w',selected:true},'Jouer les Blancs'),h('option',{value:'b'},'Jouer les Noirs'));
  color.addEventListener('change',()=>{human=color.value;game=new Chess();moves.replaceChildren();board.setFlipped(human==='b');if(human==='b')engineMove();else status.textContent='À vous de jouer.';});
  root.append(h('div',{class:'analysis-layout'},h('section',{class:'panel analysis-board-panel'},board.element,h('div',{class:'analysis-controls'},color,strength,reset)),h('aside',{class:'panel analysis-panel'},h('h2','Partie locale'),status,moves)));
  window.addEventListener('hashchange',()=>worker?.destroy(),{once:true});
  return root;
}
