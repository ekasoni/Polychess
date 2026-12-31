import { Chess } from '../vendor/chess.js';
import { h, errorBox, toast } from '../ui.js';
import { db, q, rpc, state } from '../api.js';
import { createChessBoard } from '../chess-board.js';
import { uciToMove } from '../analysis-model.js';

export default async function exercisePage({params}){
  const root=h('div',{class:'wrap section academy-page exercise-page'});root.append(h('nav',{class:'academy-breadcrumb'},h('a',{href:'#/academie'},'Académie'),h('span','/'),h('a',{href:'#/academie/exercices'},'Exercices')));
  try{
    const row=await q(db.from('exercises').select('id,title,fen,theme,level,difficulty,explanation').eq('id',params.id).eq('is_published',true).single());
    let game=new Chess(row.fen);let attemptId=null;let finished=false;let busy=false;
    const title=h('header',{class:'page-head'},h('span',{class:'academy-kicker'},row.theme||'Exercice'),h('h1',row.title),h('p',`${row.level} · difficulté ${row.difficulty||'non définie'}`));
    const status=h('p',{class:'analysis-status','aria-live':'polite'},state.user?'À vous de jouer. Votre tentative sera enregistrée dans votre progression.':'Connectez-vous pour enregistrer votre tentative.');
    const explanation=h('details',{class:'panel exercise-explanation'},h('summary','Voir l’explication'),h('p',row.explanation||'Aucune explication n’a été ajoutée.'));
    const board=createChessBoard({getGame:()=>game,onMove:async(move)=>{
      if(finished||busy)return;busy=true;status.textContent='Vérification du coup…';
      try{const result=await rpc('submit_exercise_attempt',{p_exercise:row.id,p_move_uci:move.from+move.to+(move.promotion||''),p_attempt:attemptId});attemptId=result.attemptId||attemptId;
        if(!result.correct){finished=true;status.textContent='Ce coup ne fait pas partie de la solution. Recommencez pour essayer à nouveau.';toast('Coup non validé.','warn');return;}
        if(result.replyUci){game.move(uciToMove(result.replyUci));}
        status.textContent=result.solved?`Exercice réussi · +${result.xp} XP pédagogique.`:'Bon coup. Continuez la combinaison.';
        if(result.solved){finished=true;explanation.open=true;}
      }catch(e){game.undo();status.textContent=e.message;}finally{busy=false;board.refresh();}
    }});
    const reset=h('button',{class:'btn ghost',type:'button',onclick:()=>{game=new Chess(row.fen);attemptId=null;finished=false;status.textContent='Nouvel essai. À vous de jouer.';board.refresh();}},'Recommencer');
    root.append(title,h('div',{class:'analysis-layout'},h('section',{class:'panel analysis-board-panel'},board.element,h('div',{class:'analysis-controls'},reset,h('a',{class:'btn ghost',href:'#/academie/analyse'},'Analyser une position'))),h('aside',{class:'panel analysis-panel'},status,explanation)));
  }catch(e){root.append(errorBox(e));}
  return root;
}
