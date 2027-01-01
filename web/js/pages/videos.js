import { playlists } from '../playlists.js';
import { db, q } from '../api.js';
import { h, emptyState, loading, errorBox } from '../ui.js';
const LEVEL={beginner:'Débutant',intermediate:'Intermédiaire',advanced:'Avancé',expert:'Expert'};
async function videosPage({query}){
 const root=h('div',{class:'wrap section academy-page'});
 root.append(h('header',{class:'page-head'},h('span',{class:'academy-kicker'},'ACADÉMIE POLYCHESS'),h('h1','Vidéothèque'),h('p','Des cours vidéo sélectionnés pour progresser à chaque étape.')),
 h('nav',{class:'academy-tabs'},h('a',{href:'#/academie'},'Académie'),h('a',{href:'#/academie/videos','aria-current':'page'},'Vidéothèque'),h('a',{href:'#/academie/parcours'},'Parcours'),h('a',{href:'#/academie/exercices'},'Exercices')));
 root.append(loading('Chargement de la vidéothèque…'));
 try{
  const [videos,cats]=await Promise.all([q(db.from('educational_videos').select('id,youtube_video_id,title,description,channel_title,thumbnail_url,level,category_id,duration_seconds,published_at').eq('is_published',true).order('published_at',{ascending:false})),q(db.from('video_categories').select('id,name').order('sort_order'))]);
  root.lastChild.remove();
  const search=h('input',{type:'search',placeholder:'Rechercher une vidéo, un thème…','aria-label':'Rechercher une vidéo'});
  const category=h('select',{'aria-label':'Filtrer par thème'},h('option',{value:''},'Tous les thèmes'),...cats.map(c=>h('option',{value:c.id},c.name)));
  if(query.category) category.value=query.category;
  const level=h('select',{'aria-label':'Filtrer par niveau'},h('option',{value:''},'Tous les niveaux'),...Object.entries(LEVEL).map(([v,l])=>h('option',{value:v},l)));
  const grid=h('div',{class:'academy-video-grid'});
  const count=h('p',{class:'dim small'});
  const render=()=>{
   const term=search.value.trim().toLocaleLowerCase();
   const filtered=videos.filter(v=>(!term||[v.title,v.description,v.channel_title].join(' ').toLocaleLowerCase().includes(term))&&(!category.value||v.category_id===category.value)&&(!level.value||v.level===level.value));
   count.textContent=`${filtered.length} ressource(s)`;
   grid.replaceChildren(...(filtered.length?filtered.map(v=>h('a',{class:'academy-video-card',href:`#/academie/videos/${v.id}`},h('img',{src:v.thumbnail_url||`https://i.ytimg.com/vi/${v.youtube_video_id}/hqdefault.jpg`,alt:'',loading:'lazy'}),h('div',{class:'academy-video-copy'},h('span',{class:'academy-eyebrow'},LEVEL[v.level]||v.level),h('strong',v.title),h('span',{class:'dim small'},v.channel_title||'PolyChess')))): [emptyState('Aucune vidéo trouvée.','Essayez un autre mot-clé ou un autre filtre.')]));
  };
  [search,category,level].forEach(el=>el.addEventListener(el===search?'input':'change',render));
  root.append(h('div',{class:'academy-filters'},search,category,level),count,grid);render();
 }catch(e){root.lastChild.replaceWith(errorBox(e));}
 return root;
}

export default async function videos(context){
  const page = await videosPage(context);
  page.append(playlists());
  return page;
}
