import { Chess } from '../vendor/chess.js';
import { h, errorBox, loading, toast } from '../ui.js';
import { state, rpc } from '../api.js';
import { createChessBoard } from '../chess-board.js';
import { START_FEN, uciToMove, validateFen } from '../analysis-model.js';
import { beginLichessOAuth, disconnectLichess, fetchStudyList, lichessFetch, lichessSession, linkCurrentAccount } from '../lichess.js';

function studyId(input){try{const u=new URL(input);if(u.hostname!=='lichess.org')return null;const id=u.pathname.split('/').filter(Boolean)[0];return /^[A-Za-z0-9]{8}$/.test(id)?id:null;}catch{return /^[A-Za-z0-9]{8}$/.test(input)?input:null;}}
const percent=(part,total)=>total?`${Math.round(part/total*100)} %`:'—';

export default async function lichessPage(){
  const root=h('div',{class:'wrap section academy-page lichess-page'});
  root.append(h('header',{class:'page-head'},h('span',{class:'academy-kicker'},'LICHESS · INTÉGRATION OFFICIELLE'),h('h1','Lichess dans PolyChess'),h('p','Associez votre compte avec PKCE, retrouvez vos études et travaillez une position sans quitter l’Académie.')),
    h('nav',{class:'academy-tabs','aria-label':'Académie'},h('a',{href:'#/academie'},'Académie'),h('a',{href:'#/academie/lichess','aria-current':'page'},'Lichess'),h('a',{href:'#/academie/analyse'},'Analyse'),h('a',{href:'#/academie/exercices'},'Exercices')));
  const linkedBox=h('section',{class:'panel lichess-account'});const body=h('div',{class:'stack'});root.append(linkedBox,body);
  const callbackError=sessionStorage.getItem('polychess.lichess.callback-error');
  if(callbackError){sessionStorage.removeItem('polychess.lichess.callback-error');linkedBox.append(h('p',{class:'academy-form-status'},callbackError));}
  let linked=null;try{if(state.user){const accounts=await rpc('my_accounts');linked=accounts.find(a=>a.platform==='lichess'&&a.status==='verified')||null;}}catch{}
  const session=lichessSession();
  if(session){let account=null;try{account=JSON.parse(sessionStorage.getItem('polychess.lichess.linked-user')||'null');}catch{}
    const actions=h('div',{class:'row'});
    if(!account?.accountId&&state.user)actions.append(h('button',{class:'btn sm',type:'button',onclick:async(e)=>{e.currentTarget.disabled=true;try{const r=await linkCurrentAccount();toast(`Compte Lichess lié : ${r.username}.`);location.reload();}catch(err){e.currentTarget.disabled=false;toast(err.message,'warn');}}},'Lier à PolyChess'));
    if(!account?.accountId&&!state.user)actions.append(h('a',{class:'btn sm',href:'#/connexion?next=%2Facademie%2Flichess'},'Connecter PolyChess'));
    if(account?.accountId)actions.append(h('button',{class:'btn ghost sm',type:'button',onclick:async(e)=>{e.currentTarget.disabled=true;try{await disconnectLichess();toast('Compte Lichess dissocié.');location.reload();}catch(err){e.currentTarget.disabled=false;toast(err.message,'warn');}}},'Révoquer et dissocier'));
    linkedBox.append(h('div',{class:'row'},h('span',{class:'academy-eyebrow'},'COMPTE LICHESS AUTORISÉ'),h('strong',account?.username||linked?.username||'Session active'),actions),
      h('p',{class:'dim small'},`Autorisations : ${session.scopes||'aucune portée indiquée'} · jeton gardé dans cette session de navigateur.`));
  }else if(linked){linkedBox.append(h('div',{class:'row'},h('strong',`Compte vérifié : ${linked.username}`),h('span',{class:'badge ok'},'lié à PolyChess'),h('button',{class:'btn',type:'button',onclick:async(e)=>{if(!state.user){location.hash='#/connexion?next=%2Facademie%2Flichess';return;}e.currentTarget.disabled=true;try{await beginLichessOAuth();}catch(err){e.currentTarget.disabled=false;toast(err.message,'warn');}}},'Autoriser les études')),
    h('p',{class:'dim small'},'Le lien public reste vérifié. Reconnectez-vous à Lichess pour consulter les études privées ou en créer.'));
  }else linkedBox.append(h('div',{class:'row'},h('div',{},h('span',{class:'academy-eyebrow'},'ASSOCIATION VÉRIFIÉE'),h('h2','Lier votre compte Lichess')),h('button',{class:'btn',type:'button',onclick:async(e)=>{if(!state.user){location.hash='#/connexion?next=%2Facademie%2Flichess';return;}e.currentTarget.disabled=true;try{await beginLichessOAuth();}catch(err){e.currentTarget.disabled=false;toast(err.message,'warn');}}},state.user?'Autoriser avec Lichess':'Se connecter à PolyChess')),
    h('p',{class:'dim small'},state.user?'Lichess confirme le compte avant son association. Aucun jeton Lichess n’est enregistré dans la base PolyChess.':'Connectez-vous à PolyChess avant d’associer un compte Lichess.'));

  const puzzleSection=h('section',{class:'academy-block'},h('div',{class:'section-head'},h('h2','Puzzle du jour'),h('a',{href:'https://lichess.org/training/daily',target:'_blank',rel:'noopener noreferrer'},'Ouvrir sur Lichess ↗')));
  const puzzleHost=h('div',{class:'panel lichess-puzzle'},loading('Chargement du puzzle officiel…'));puzzleSection.append(puzzleHost);body.append(puzzleSection);
  (async()=>{try{
    const response=await lichessFetch('/api/puzzle/daily',{auth:false});const payload=await response.json();const puzzle=payload.puzzle;const source=new Chess();source.loadPgn(payload.game.pgn,{strict:false});const history=source.history({verbose:true});const ply=Math.max(0,Math.min(Number(puzzle.initialPly)||0,history.length));const fen=ply?history[ply-1].after:START_FEN;
    let game=new Chess(fen);const startFen=game.fen();const solution=(puzzle.solution||[]).map(String);let solutionIndex=0;let solved=false;
    const status=h('p',{class:'analysis-status','aria-live':'polite'},`${puzzle.rating} · ${puzzle.plays} parties · ${(puzzle.themes||[]).slice(0,3).join(' · ')}`);
    const board=createChessBoard({getGame:()=>game,onMove:(move)=>{if(solved)return;const played=move.from+move.to+(move.promotion||'');if(played!==solution[solutionIndex]){status.textContent='Ce coup ne correspond pas à la solution de ce puzzle. Recommencez la position.';game=new Chess(startFen);solutionIndex=0;board.refresh();return;}solutionIndex++;if(solutionIndex<solution.length){try{const reply=game.move(uciToMove(solution[solutionIndex]));solutionIndex++;status.textContent=reply?`Réponse de l’adversaire : ${reply.san}. À vous.`:'Bonne continuation. À vous.';}catch{status.textContent='Coup validé. Continuez la combinaison.';}}if(solutionIndex>=solution.length){solved=true;status.textContent='Puzzle résolu. Bien joué.';}board.refresh();}});
    puzzleHost.replaceChildren(h('div',{class:'lichess-puzzle-layout'},board.element,h('div',{},h('h3','Trouvez la combinaison'),status,h('button',{class:'btn ghost sm',type:'button',onclick:()=>{game=new Chess(startFen);solutionIndex=0;solved=false;status.textContent='Nouvel essai.';board.refresh();}},'Recommencer'))));
  }catch(e){puzzleHost.replaceChildren(errorBox(e));}})();

  const explorer=h('section',{class:'academy-block'},h('div',{class:'section-head'},h('h2','Explorateur des maîtres'),h('span',{class:'dim small'},'Statistiques Lichess disponibles pour la position.')));
  const fen=h('input',{value:START_FEN,placeholder:'FEN','aria-label':'Position FEN'});const rows=h('div',{class:'opening-results'});const resultStatus=h('p',{class:'small dim','aria-live':'polite'});
  const search=h('button',{class:'btn',type:'button',onclick:async(e)=>{try{fen.value=validateFen(fen.value);e.currentTarget.disabled=true;resultStatus.textContent='Recherche Lichess…';rows.replaceChildren();const url=new URL('https://explorer.lichess.org/masters');url.searchParams.set('fen',fen.value);url.searchParams.set('moves','20');url.searchParams.set('topGames','0');url.searchParams.set('recentGames','0');const response=await fetch(url,{headers:{Accept:'application/json'}});if(!response.ok)throw new Error(`Explorateur indisponible (HTTP ${response.status}).`);const data=await response.json();rows.replaceChildren(...(data.moves||[]).slice(0,10).map(m=>h('article',{class:'opening-row'},h('strong',m.san||m.uci),h('span',`${m.white} v · ${m.draw} n · ${m.black} d`),h('span',{class:'dim small'},`Blancs ${percent(m.white,m.white+m.draw+m.black)}`))));resultStatus.textContent=(data.moves||[]).length?'Fréquences observées dans les parties de maîtres.':'Aucune partie trouvée pour cette position.';}catch(err){resultStatus.textContent=err.message;}finally{e.currentTarget.disabled=false;}}},'Explorer');
  explorer.append(h('div',{class:'panel stack'},h('label',{class:'field'},h('span','Position FEN'),fen),h('div',{class:'row'},search,h('a',{class:'btn ghost',href:'#/academie/analyse'},'Ouvrir dans le laboratoire')),resultStatus,rows));body.append(explorer);

  const studies=h('section',{class:'academy-block'},h('div',{class:'section-head'},h('h2','Études collectives'),h('span',{class:'dim small'},'Les études sont hébergées sur Lichess et restent synchronisées.')));
  const studyForm=h('form',{class:'panel stack',onsubmit:async(e)=>{e.preventDefault();const name=e.currentTarget.elements.name.value.trim();if(name.length<2)return;try{const response=await lichessFetch('/api/study',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({name,visibility:'unlisted',computer:'true',explorer:'true',cloneable:'true',shareable:'true',chat:'true',sticky:'false'})});const created=await response.json();if(!created?.id)throw new Error('Lichess n’a pas retourné l’identifiant de l’étude.');studyInput.value=created.id;studyInput.dispatchEvent(new Event('change'));toast('Étude créée sur Lichess.');}catch(err){studyStatus.textContent=err.message;}}},h('h3','Créer une étude'),h('p',{class:'dim small'},'Une étude non répertoriée sera créée sur votre compte Lichess. Vous pourrez inviter vos collaborateurs depuis Lichess.'),h('input',{name:'name',required:true,minLength:2,maxLength:100,placeholder:'Titre de l’étude'}),h('button',{class:'btn',type:'submit',disabled:!session},session?'Créer l’étude':'Autorisez d’abord votre compte Lichess')));
  const studyInput=h('input',{placeholder:'Identifiant ou URL d’une étude Lichess'});const studyStatus=h('p',{class:'small dim','aria-live':'polite'});const embed=h('div',{class:'lichess-study-embed'});
  const embedButton=h('button',{class:'btn ghost sm',type:'button',onclick:()=>{const id=studyId(studyInput.value);if(!id){studyStatus.textContent='Identifiant d’étude invalide.';return;}const iframe=h('iframe',{src:`https://lichess.org/study/embed/${id}`,title:'Étude Lichess collaborative',allow:'fullscreen',loading:'lazy'});embed.replaceChildren(iframe);studyStatus.textContent=`Étude ${id} chargée.`;}}},'Afficher l’étude');
  studyInput.addEventListener('change',()=>{const id=studyId(studyInput.value);if(id)embedButton.click();});
  const studyTools=h('div',{class:'panel stack'},h('h3','Ouvrir une étude'),h('label',{class:'field'},h('span','URL ou identifiant public'),studyInput),embedButton,studyStatus,embed);
  studies.append(studyForm,studyTools);body.append(studies);
  if(session){
    const owned=h('section',{class:'academy-block'},h('div',{class:'section-head'},h('h2','Vos études Lichess')));const ownedList=h('div',{class:'grid cols-2'});owned.append(ownedList);body.append(owned);
    try{const account=await lichessFetch('/api/account');const list=await fetchStudyList(account.username);ownedList.replaceChildren(...(list.length?list.map((item)=>h('a',{class:'panel academy-path-card',href:`https://lichess.org/study/${item.id}`,target:'_blank',rel:'noopener noreferrer'},h('span',{class:'academy-eyebrow'},item.visibility||'Étude'),h('h3',item.name||item.id),h('p',{class:'dim small'},new Date(item.updatedAt||Date.now()).toLocaleDateString('fr-FR')))): [h('div',{class:'panel'},'Aucune étude trouvée.')]));}catch(e){ownedList.replaceChildren(errorBox(e));}
  }
  return root;
}
