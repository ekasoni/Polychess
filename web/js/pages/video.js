import { db, q, state } from '../api.js';
import { h, errorBox, loading, emptyState } from '../ui.js';
const LEVEL={beginner:'Débutant',intermediate:'Intermédiaire',advanced:'Avancé',expert:'Expert'};
let apiPromise;
function loadYouTubeApi(){
 if(window.YT?.Player)return Promise.resolve(window.YT);
 if(apiPromise)return apiPromise;
 apiPromise=new Promise((resolve,reject)=>{
  const old=window.onYouTubeIframeAPIReady;
  window.onYouTubeIframeAPIReady=()=>{old?.();resolve(window.YT);};
  const script=document.createElement('script');script.src='https://www.youtube.com/iframe_api';script.onerror=()=>reject(new Error('Le lecteur YouTube ne peut pas être chargé.'));document.head.append(script);
 });
 return apiPromise;
}
export default async function videoPage({params}){
 const root=h('div',{class:'wrap section academy-page academy-video-page'});
 root.append(loading('Chargement du cours…'));
 try{
  const v=await q(db.from('educational_videos').select('*,video_categories(name)').eq('id',params.id).single());
  if(!v.is_published&&!state.admin) throw new Error('Cette vidéo n’est pas disponible.');
  const session=(await db.auth.getSession()).data.session;
  let saved=null;
  if(session) saved=await q(db.from('video_progress').select('*').eq('user_id',session.user.id).eq('video_id',v.id).maybeSingle());
  root.replaceChildren(h('nav',{class:'academy-breadcrumb'},h('a',{href:'#/academie'},'Académie'),h('span',' / '),h('a',{href:'#/academie/videos'},'Vidéothèque'),h('span',' / '),h('span',v.title)));
  const playerHost=h('div',{class:'academy-player-host'},h('div',{id:'academy-youtube-player'}));
  const title=h('h1',v.title);
  const meta=h('div',{class:'academy-video-meta'},h('span',{class:'badge'},LEVEL[v.level]||v.level),h('span',v.video_categories?.name||'Échecs'),h('span',v.channel_title||''));
  const desc=h('p',{class:'academy-video-description'},v.description||'');
  const bookmark=h('button',{class:'btn ghost sm',type:'button'},'Ajouter aux favoris');
  let bookmarked=false;
  if(session){bookmarked=!!(await q(db.from('video_bookmarks').select('video_id').eq('user_id',session.user.id).eq('video_id',v.id).maybeSingle()));bookmark.textContent=bookmarked?'Retirer des favoris':'Ajouter aux favoris';}
  bookmark.addEventListener('click',async()=>{if(!session){location.hash='#/connexion';return;}bookmark.disabled=true;try{if(bookmarked){await q(db.from('video_bookmarks').delete().eq('user_id',session.user.id).eq('video_id',v.id));bookmarked=false;}else{await q(db.from('video_bookmarks').insert({user_id:session.user.id,video_id:v.id}));bookmarked=true;}bookmark.textContent=bookmarked?'Retirer des favoris':'Ajouter aux favoris';}catch(e){alert(e.message);}finally{bookmark.disabled=false;}});
  const content=h('section',{class:'academy-video-layout'},h('div',{class:'academy-video-main'},playerHost,title,meta,desc,h('div',{class:'row'},bookmark)),
    h('aside',{class:'panel academy-video-aside'},h('h3','À retenir'),...(v.objectives||[]).map(x=>h('p',{class:'small'},'• '+x)),v.objectives?.length?null:h('p',{class:'dim small'},'Les objectifs de cette leçon seront bientôt disponibles.'),h('h3','Chapitres'),...(Array.isArray(v.chapters)?v.chapters:[]).map(ch=>h('button',{class:'academy-chapter',type:'button',onclick:()=>player?.seekTo?.(Number(ch.start_seconds)||0,true)},h('span',ch.title||'Chapitre'),h('span',formatTime(ch.start_seconds))))));
  root.append(content);
  let player=null,timer=null,stopped=false;
  const save=async()=>{
   if(!session||!player?.getCurrentTime||stopped)return;
   try{const pos=Math.max(0,Math.floor(player.getCurrentTime()||0));const duration=Math.max(0,Math.floor(player.getDuration()||0));await q(db.from('video_progress').upsert({user_id:session.user.id,video_id:v.id,position_seconds:pos,duration_seconds:duration||null,completed:duration>0&&pos>=duration-20,updated_at:new Date().toISOString()},{onConflict:'user_id,video_id'}));}catch(e){console.warn('Progression vidéo non enregistrée',e);}
  };
  const stop=()=>{if(stopped)return;if(timer)clearInterval(timer);save();stopped=true;};
  window.addEventListener('hashchange',stop,{once:true});window.addEventListener('pagehide',stop,{once:true});
  try{
   const YT=await loadYouTubeApi();
   if(stopped)return root;
   player=new YT.Player('academy-youtube-player',{host:'https://www.youtube-nocookie.com',width:'100%',height:'100%',videoId:v.youtube_video_id,playerVars:{playsinline:1,rel:0,modestbranding:1,origin:location.origin,enablejsapi:1,start:Math.max(0,Number(saved?.position_seconds)||0)},events:{
    onReady:e=>{const duration=e.target.getDuration();if(saved?.position_seconds>10&&duration>saved.position_seconds+15)e.target.seekTo(saved.position_seconds,true);},
    onStateChange:e=>{if(e.data===YT.PlayerState.PLAYING&&!timer)timer=setInterval(save,15000);if(e.data===YT.PlayerState.PAUSED||e.data===YT.PlayerState.ENDED)save();if(e.data===YT.PlayerState.ENDED&&timer){clearInterval(timer);timer=null;}},\n    onError:()=>playerHost.append(h('p',{class:'alert warn'},'Cette vidéo ne peut pas être lue dans PolyChess. Elle est peut-être privée ou son intégration est désactivée.'))
   }});
  }catch(e){playerHost.replaceChildren(h('div',{class:'alert warn'},'Le lecteur intégré est indisponible. Vérifiez votre connexion ou les restrictions de cette vidéo.'));}
  if(saved?.position_seconds>10)root.querySelector('.academy-video-main').append(h('p',{class:'dim small'},`Reprise proposée à ${formatTime(saved.position_seconds)}.`));
  return root;
 }catch(e){root.replaceChildren(errorBox(e),h('a',{class:'btn ghost',href:'#/academie/videos'},'Retour à la vidéothèque'));return root;}
}
function formatTime(s){s=Math.max(0,Number(s)||0);return `${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,'0')}`;}
