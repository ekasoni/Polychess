import { Chess } from '../vendor/chess.js';
import { h, toast, errorBox, loading } from '../ui.js';
import { db, q, state } from '../api.js';
import { parsePgn, START_FEN, scoreToCentipawns, classifyMove, uciToMove } from '../analysis-model.js';
import { StockfishClient } from '../stockfish.js';
import { createChessBoard } from '../chess-board.js';

const ENGINE_VERSION = 'Stockfish 18 lite single-thread';
const whiteScore = (score, turn) => score?.type === 'mate'
  ? { ...score, value: Number(score.value) * (turn === 'w' ? 1 : -1) }
  : { type: 'cp', value: Number(score?.value ?? 0) * (turn === 'w' ? 1 : -1) };
const prettyScore = (score) => score?.type === 'mate' ? `Mat en ${score.value > 0 ? '+' : ''}${score.value}` : `${(Number(score?.value ?? 0)/100).toFixed(2)}`;
const evalPercent = (score) => score?.type === 'mate'
  ? (score.value > 0 ? 100 : 0)
  : Math.max(3, Math.min(97, 50 + 50 * Math.tanh(Number(score?.value ?? 0) / 500)));
const gameName = (headers) => headers.White || headers.Black ? `${headers.White || 'Blancs'} – ${headers.Black || 'Noirs'}` : 'Analyse sans titre';

export default async function analysisPage() {
  const root=h('div',{class:'wrap section academy-page analysis-page'});
  root.append(h('header',{class:'page-head'},h('span',{class:'academy-kicker'},'LABORATOIRE'),h('h1','Analyse de partie'),h('p','Chargez une partie ou une position, puis lancez Stockfish sur votre appareil. Le calcul ne démarre qu’à votre demande.')));
  root.append(h('nav',{class:'academy-tabs','aria-label':'Académie'},h('a',{href:'#/academie'},'Académie'),h('a',{href:'#/academie/lichess'},'Lichess'),h('a',{href:'#/academie/analyse','aria-current':'page'},'Analyse'),h('a',{href:'#/academie/entrainement'},'Jouer contre Stockfish')));
  let game=new Chess(); let headers={}; let positions=[game.fen()]; let moves=[]; let cursor=0; let worker=null; let aborter=null; let lastAnalysis=null;
  const status=h('p',{class:'analysis-status','aria-live':'polite'},'Stockfish se chargera lorsque vous lancerez une analyse.');
  const evalBox=h('div',{class:'analysis-eval'},'—');
  const evalWhite=h('div',{class:'analysis-eval-white'});
  const evalBar=h('div',{class:'analysis-eval-bar','role':'meter','aria-label':'Avantage des Blancs','aria-valuemin':0,'aria-valuemax':100,'aria-valuenow':50},evalWhite);
  function updateEvaluation(score){
    const white=whiteScore(score,game.turn()); const percent=evalPercent(white);
    evalWhite.style.height=`${percent}%`; evalBar.setAttribute('aria-valuenow',String(Math.round(percent)));
    evalBox.textContent=prettyScore(white);
    evalBox.classList.toggle('is-positive',white.type==='mate'?white.value>0:white.value>=0);
  }
  const lines=h('div',{class:'analysis-lines'}); const moveList=h('div',{class:'analysis-moves'});
  const fenInput=h('input',{value:game.fen(),'aria-label':'Position FEN'}); const pgnInput=h('textarea',{rows:5,placeholder:'Collez une partie au format PGN'});
  const importStatus=h('div',{class:'small dim','aria-live':'polite'});
  const board=createChessBoard({getGame:()=>game,onMove:() => {
    moves=moves.slice(0,cursor); positions=positions.slice(0,cursor+1); moves.push(...game.history({verbose:true}).slice(-1).map((m)=>({san:m.san,uci:m.lan,fen:m.after,color:m.color}))); positions.push(game.fen());cursor=moves.length; fenInput.value=game.fen(); renderMoves(); cancelAnalysis();
  }});
  function renderMoves(){
    if (typeof navCounter !== 'undefined') navCounter.textContent=`${cursor}/${moves.length}`;
    moveList.replaceChildren(...moves.map((move,i)=>h('button',{type:'button',class:`analysis-move${i+1===cursor?' current':''}`,onclick:()=>{cursor=i+1;game=new Chess(positions[cursor]);board.refresh();fenInput.value=game.fen();cancelAnalysis();renderMoves();}},`${Math.floor(i/2)+1}${move.color==='w'?'.':'…'} ${move.san}`)));
  }
  function cancelAnalysis(){ aborter?.abort(); worker?.stop(); aborter=null; }
  const moveComment = (label) => ({
    'Meilleur coup':'Le coup joué correspond au meilleur choix trouvé par Stockfish.',
    'Excellent':'Coup très précis : la position évolue très peu en votre défaveur.',
    'Bon coup':'Le coup conserve l’essentiel de la valeur de la position.',
    'Imprécision':'Un choix plus précis permettait de mieux préserver vos chances.',
    'Erreur':'Le coup entraîne une dégradation nette. Comparez avec la meilleure suite.',
    'Gaffe':'Grosse perte d’évaluation : reprenez la position et cherchez le motif tactique.',
  }[label] || 'Analyse de ce coup.');
  const pvSan = (fen, pv) => {
    try { const line = new Chess(fen); return (pv || []).map((uci) => line.move(uciToMove(uci))?.san || '').filter(Boolean); } catch { return []; }
  };
  const bestSan = (fen, uci) => {
    if (!fen || !uci) return null;
    try { const candidate = new Chess(fen); return candidate.move(uciToMove(uci))?.san || null; } catch { return null; }
  };
  const evaluationGraph = (entries) => {
    const values = entries.filter(x => Number.isFinite(x.whiteCp));
    if (!values.length) return null;
    const points = values.map(x => Math.max(0, Math.min(100, 50 + 50 * Math.tanh(x.whiteCp / 500))));
    return h('section',{class:'analysis-graph-block'},
      h('div',{class:'analysis-graph-heading'},h('strong','Évolution de la position'),h('span','Avantage estimé · Blancs / Noirs')),
      h('div',{class:'analysis-graph','role':'img','aria-label':'Graphique de l’évolution de l’évaluation de la partie'},
        ...points.map((value,i)=>h('span',{class:'analysis-graph-point',style:{left:`${values.length===1?50:i/(values.length-1)*100}%`,bottom:`${value}%`},title:`Coup ${i} · ${(values[i].whiteCp/100).toFixed(2)}`}))),
      h('div',{class:'analysis-graph-axis'},h('span','Avantage Noirs'),h('span','Équilibre'),h('span','Avantage Blancs')));
  };
  const runButton=h('button',{class:'btn',type:'button'},'Analyser la position');
  const runGameButton=h('button',{class:'btn ghost',type:'button'},'Analyser la partie');
  const stopButton=h('button',{class:'btn ghost sm',type:'button',hidden:true},'Arrêter');
  const time=h('select',{},h('option',{value:700},'Rapide · 0,7 s'),h('option',{value:1800,selected:true},'Équilibrée · 1,8 s'),h('option',{value:5000},'Approfondie · 5 s'));
  const multipv=h('select',{},h('option',{value:1},'1 variante'),h('option',{value:2},'2 variantes'),h('option',{value:3},'3 variantes'));
  const progress=h('progress',{max:1,value:0,hidden:true});
  async function saveAnalysis(record){
    if(!state.user){status.textContent+=' · Connectez-vous pour enregistrer cette analyse.';return;}
    try{await q(db.from('chess_analyses').insert({user_id:state.user.id,title:gameName(headers),source:headers.Source==='Lichess'?'lichess':'local',source_url:headers.URL||null,pgn:headers._pgn||'',start_fen:positions[0],engine_version:ENGINE_VERSION,analysis:record}));}catch(e){status.textContent=`Analyse terminée, sauvegarde impossible : ${e.message}`;}
  }
  runButton.addEventListener('click',async()=>{
    cancelAnalysis();aborter=new AbortController();runButton.disabled=true;stopButton.hidden=false;status.textContent='Démarrage de Stockfish…';lines.replaceChildren();
    try{
      worker ||= new StockfishClient();
      const result=await worker.analyze(game.fen(),{milliseconds:Number(time.value),multiPV:Number(multipv.value),signal:aborter.signal,onInfo:(line)=>{if(line.multipv===1){updateEvaluation(line.score);status.textContent=`Profondeur ${line.depth} · ${ENGINE_VERSION}`;}}});
      if(result.cancelled)return;
      if(result.lines[0]?.score)updateEvaluation(result.lines[0].score);
      lines.replaceChildren(...result.lines.map((line)=>{
        const san = pvSan(game.fen(), line.pv);
        return h('article',{class:'analysis-line analysis-variation'},h('div',{class:'analysis-variation-copy'},h('strong',`#${line.multipv} · ${prettyScore(line.score)}`),h('span',san.join(' ') || line.pv.join(' '))),h('button',{class:'btn ghost sm',type:'button',onclick:()=>{const first=line.pv[0];if(first){const move=uciToMove(first);board.setArrows([{from:move.from,to:move.to,color:'#e6b84c'}]);}}},'Voir'),h('button',{class:'btn ghost sm',type:'button',onclick:()=>{try{const candidate=new Chess(game.fen());for(const uci of line.pv)candidate.move(uciToMove(uci));game=candidate;fenInput.value=game.fen();board.refresh();cancelAnalysis();status.textContent='Variante explorée. Rechargez la partie pour revenir à la position initiale.';}catch(err){status.textContent=err.message;}}},'Explorer'));
      }));
      lastAnalysis={fen:game.fen(),bestmove:result.bestmove,lines:result.lines,at:new Date().toISOString()};await saveAnalysis([lastAnalysis]);
      status.textContent=`Analyse terminée · ${ENGINE_VERSION} · 1 thread`;
    }catch(e){status.textContent=e.message;}
    finally{runButton.disabled=false;stopButton.hidden=true;aborter=null;}
  });
  stopButton.addEventListener('click',()=>{aborter?.abort();worker?.stop();});
  runGameButton.addEventListener('click',async()=>{
    if(moves.length===0){status.textContent='Importez une partie PGN pour analyser plusieurs positions.';return;}
    cancelAnalysis();aborter=new AbortController();const signal=aborter.signal;runGameButton.disabled=true;progress.hidden=false;progress.max=moves.length+1;progress.value=0;stopButton.hidden=false;
    const report=[];let prior=null;
    try{
      worker ||= new StockfishClient();
      for(let i=0;i<positions.length;i++){
        if(signal.aborted)break;
        const result=await worker.analyze(positions[i],{milliseconds:Math.max(250,Math.min(Number(time.value),700)),multiPV:1,signal,onInfo:(info)=>{status.textContent=`Analyse ${i}/${moves.length} · profondeur ${info.depth}`;}});
        if(result.cancelled)break;
        const raw=scoreToCentipawns(result.lines[0]?.score);const turn=new Chess(positions[i]).turn();const whiteCp=raw===null?null:(turn==='w'?raw:-raw);
        if(i>0&&prior&&whiteCp!==null&&prior.whiteCp!==null){report.push({ply:i,san:moves[i-1].san,uci:moves[i-1].uci,color:moves[i-1].color,fen:positions[i],beforeFen:positions[i-1],whiteCp,bestmove:prior.bestmove,bestSan:bestSan(positions[i-1],prior.bestmove),...classifyMove(prior.whiteCp,whiteCp,moves[i-1].color,prior.bestmove,moves[i-1].uci)});}
        else report.push({ply:i,fen:positions[i],whiteCp,bestmove:result.bestmove});
        prior={whiteCp,bestmove:result.bestmove};progress.value=i+1;
      }
      if(!signal.aborted){
        const judged=report.filter(x=>Number.isFinite(x.accuracy));
        const average=(color)=>{const own=judged.filter(x=>x.color===color);return own.length?own.reduce((sum,x)=>sum+x.accuracy,0)/own.length:null;};
        const counts=Object.fromEntries(['Meilleur coup','Excellent','Bon coup','Imprécision','Erreur','Gaffe'].map(label=>[label,judged.filter(x=>x.label===label).length]));
        lastAnalysis={game:gameName(headers),opening:headers.Opening||headers.ECO||'Ouverture non identifiée',engine:ENGINE_VERSION,moves:report,summary:{whiteAccuracy:average('w'),blackAccuracy:average('b'),counts}};
        const pct=value=>value===null?'—':`${value.toFixed(1)} %`;
        const keyMoments=judged.filter(x=>['Gaffe','Erreur','Imprécision','Meilleur coup'].includes(x.label)).sort((a,b)=>b.cpLoss-a.cpLoss).slice(0,4);
        const graph=evaluationGraph(report);
        lines.replaceChildren(h('div',{class:'analysis-report'},
          h('div',{class:'analysis-report-overview'},h('span',{class:'academy-eyebrow'},'RAPPORT DE PARTIE'),h('h3',gameName(headers)),h('p',{class:'dim small'},`${headers.Opening||headers.ECO||'Ouverture non identifiée'} · ${judged.length} coups évalués · ${ENGINE_VERSION}`)),
          h('strong','Précision estimée'),
          h('div',{class:'analysis-accuracy-grid'},
            h('div',{class:'analysis-accuracy-card'},h('span',headers.White||'Blancs'),h('strong',pct(lastAnalysis.summary.whiteAccuracy))),
            h('div',{class:'analysis-accuracy-card'},h('span',headers.Black||'Noirs'),h('strong',pct(lastAnalysis.summary.blackAccuracy)))),
          graph,
          h('strong','Répartition des coups'),
          h('table',{class:'move-table'},
            h('thead',h('tr',h('th','Blancs'),h('th','Appréciation'),h('th','Noirs'))),
            h('tbody',[['Meilleur coup','★','#3f9f5a'],['Excellent','!','#5aa86b'],['Bon coup','✓','#7d9b6a'],['Imprécision','?!','#c99a12'],['Erreur','?','#d97a2b'],['Gaffe','??','#c83c3c']].map(([label,mark,tone])=>{
              const of=(color)=>String(judged.filter(x=>x.color===color&&x.label===label).length);
              return h('tr',h('td',of('w')),h('th',{scope:'row'},h('span',{class:'move-mark',style:{background:tone}},mark),label),h('td',of('b')));
            }))),
          h('strong','Moments à revoir'),
          ...(keyMoments.length?keyMoments.map(x=>h('article',{class:'analysis-move-review'},h('div',{class:'analysis-review-heading'},h('strong',`${Math.ceil(x.ply/2)}${x.color==='w'?'.':'…'} ${x.san}`),h('span',x.label),h('b',`−${Math.round(x.cpLoss)} cp`)),h('p',x.bestSan?`Alternative Stockfish : ${x.bestSan}. ${moveComment(x.label)}`:moveComment(x.label)))):[h('p',{class:'dim'},'Aucun moment critique détecté dans cette analyse.')]),
          h('strong','Analyse coup par coup'),
          ...judged.map(x=>h('article',{class:`analysis-move-review review-${x.label==='Gaffe'?'blunder':x.label==='Erreur'?'mistake':x.label==='Imprécision'?'inaccuracy':x.label==='Meilleur coup'?'best':'good'}`},
            h('div',{class:'analysis-review-heading'},h('strong',`${Math.ceil(x.ply/2)}${x.color==='w'?'.':'…'} ${x.san}`),h('span',x.label),h('b',pct(x.accuracy))),
            h('p',moveComment(x.label)),
            x.bestSan&&x.label!=='Meilleur coup'?h('p',{class:'analysis-best-alternative'},`Meilleure alternative : ${x.bestSan}`):null))));
        await saveAnalysis(report);status.textContent=`Partie analysée · ${judged.length} coups évalués · ${ENGINE_VERSION}`;
      } else status.textContent='Analyse interrompue. Les positions déjà examinées restent dans ce rapport.';
    }catch(e){status.textContent=e.message;}finally{runGameButton.disabled=false;progress.hidden=true;stopButton.hidden=true;aborter=null;}
  });

  const loadFen=h('button',{class:'btn ghost sm',type:'button',onclick:()=>{try{game=new Chess(fenInput.value.trim());positions=[game.fen()];moves=[];cursor=0;headers={};board.refresh();renderMoves();importStatus.textContent='Position FEN chargée.';cancelAnalysis();}catch(e){importStatus.textContent=`FEN invalide : ${e.message}`;}}},'Charger FEN');
  const loadPgn=h('button',{class:'btn ghost sm',type:'button',onclick:()=>{try{const source=headers.Source;const sourceUrl=headers.URL;const result=parsePgn(pgnInput.value);headers={...result.headers,...(source?{Source:source,URL:sourceUrl}:{}),_pgn:pgnInput.value};positions=result.positions;moves=result.moves;cursor=moves.length;game=new Chess(positions[cursor]);fenInput.value=game.fen();board.refresh();renderMoves();cancelAnalysis();importStatus.textContent=`${moves.length} demi-coups importés.`;}catch(e){importStatus.textContent=`PGN invalide : ${e.message}`;}}},'Charger PGN');
  const lichessUrl=h('input',{type:'url',placeholder:'https://lichess.org/abcdefgh','aria-label':'URL de partie Lichess'});
  const importLichess=h('button',{class:'btn ghost sm',type:'button',onclick:async(e)=>{try{const url=new URL(lichessUrl.value);const id=url.pathname.split('/').filter(Boolean)[0];if(url.hostname!=='lichess.org'||! /^[A-Za-z0-9]{8}$/.test(id))throw new Error('Saisissez le lien d’une partie Lichess.');const response=await fetch(`https://lichess.org/game/export/${id}?clocks=false` ,{headers:{Accept:'application/x-chess-pgn'}});if(!response.ok)throw new Error(`Import Lichess refusé (${response.status}).`);pgnInput.value=await response.text();headers={Source:'Lichess',URL:url.href};loadPgn.click();}catch(err){importStatus.textContent=err.message;}}},'Importer');
  let arrowMode=false;
  const arrowModeButton=h('button',{class:'btn ghost sm',type:'button',onclick:()=>{arrowMode=!arrowMode;board.setArrowMode(arrowMode);arrowModeButton.textContent=arrowMode?'Terminer flèches':'Dessiner flèche';}},'Dessiner flèche');
  const flipButton=h('button',{class:'btn ghost sm',type:'button',onclick:()=>board.toggleFlipped()},'Retourner');
  const clearArrowsButton=h('button',{class:'btn ghost sm',type:'button',onclick:()=>board.clearArrows()},'Effacer flèches');
  const saveRow=h('div',{class:'row analysis-controls'},time,multipv,runButton,runGameButton,stopButton,arrowModeButton,flipButton,clearArrowsButton);
  const boardStage=h('div',{class:'analysis-board-stage'},evalBar,board.element,h('p',{class:'analysis-board-hint'},'Clic droit : case de départ puis case d’arrivée pour dessiner une flèche.'));
  const navCounter=h('span',{class:'analysis-nav-counter'},`${cursor}/${moves.length}`);
  const goTo=(index)=>{cursor=Math.max(0,Math.min(moves.length,index));game=new Chess(positions[cursor]);board.refresh();fenInput.value=game.fen();renderMoves();cancelAnalysis();};
  const left=h('section',{class:'panel analysis-board-panel'},boardStage,h('div',{class:'analysis-nav'},h('button',{class:'btn ghost sm',type:'button',onclick:()=>goTo(0)},'Début'),h('button',{class:'btn ghost sm',type:'button',onclick:()=>goTo(cursor-1)},'←'),navCounter,h('button',{class:'btn ghost sm',type:'button',onclick:()=>goTo(cursor+1)},'→'),h('button',{class:'btn ghost sm',type:'button',onclick:()=>goTo(moves.length)},'Fin')));
  const right=h('aside',{class:'panel analysis-panel'},h('h2','Analyse Stockfish'),evalBox,status,saveRow,progress,lines,h('h3','Coups'),moveList);
  const imports=h('details',{class:'panel analysis-import'},h('summary','Importer une position ou une partie'),h('label',{class:'field'},h('span','Position FEN'),fenInput,h('div',{class:'form-actions'},loadFen)),h('label',{class:'field'},h('span','Partie PGN'),pgnInput,h('div',{class:'form-actions'},loadPgn)),h('label',{class:'field'},h('span','Lien de partie Lichess'),lichessUrl,h('div',{class:'form-actions'},importLichess)),h('input',{type:'file',accept:'.pgn,.txt,text/plain',onchange:async(e)=>{const file=e.target.files?.[0];if(file){pgnInput.value=await file.text();importStatus.textContent=`${file.name} chargé.`;}}}),importStatus);
  const grid=h('div',{class:'analysis-layout'},left,right);
  root.append(grid,imports,h('p',{class:'dim small'},'Stockfish utilise un seul thread, une table de hachage de 32 Mo et un temps plafonné. Les évaluations sont des aides à l’étude et ne modifient aucun classement officiel.'));
  if(state.user){
    const history=h('section',{class:'academy-block analysis-history'},h('div',{class:'section-head'},h('h2','Analyses enregistrées')));const saved=h('div',{class:'grid cols-2'});history.append(saved);root.append(history);
    try{
      const rows=await q(db.from('chess_analyses').select('id,title,source,created_at,pgn,start_fen,analysis,engine_version').eq('user_id',state.user.id).order('created_at',{ascending:false}).limit(8));
      saved.replaceChildren(...(rows.length?rows.map((item)=>h('article',{class:'panel analysis-saved-card'},h('span',{class:'academy-eyebrow'},item.source==='lichess'?'LICHESS':'LOCAL'),h('h3',item.title),h('p',{class:'dim small'},new Date(item.created_at).toLocaleString('fr-FR')),h('button',{class:'btn ghost sm',type:'button',onclick:()=>{try{if(item.pgn){const parsed=parsePgn(item.pgn);headers={...parsed.headers,_pgn:item.pgn};positions=parsed.positions;moves=parsed.moves;cursor=moves.length;}else{headers={};positions=[item.start_fen];moves=[];cursor=0;}game=new Chess(positions[cursor]);fenInput.value=game.fen();board.refresh();renderMoves();const stored=item.analysis||[];lines.replaceChildren(...stored.slice(0,4).map((part)=>part.bestmove?h('article',{class:'analysis-line'},h('strong',part.label||'Stockfish'),h('span',part.bestmove)):null).filter(Boolean));status.textContent=`Analyse restaurée · ${item.engine_version}`;}catch(err){status.textContent=err.message;}}},'Recharger'))):[h('div',{class:'panel'},'Vos analyses enregistrées apparaîtront ici.') ]));
    }catch(e){saved.replaceChildren(errorBox(e));}
  }
  window.addEventListener('hashchange',()=>worker?.destroy(),{once:true});
  return root;
}
