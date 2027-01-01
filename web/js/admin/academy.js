import { db, q, state } from '../api.js';
import { h, emptyState, errorBox, toast, badge } from '../ui.js';

function youtubeId(input){
 const s=String(input||'').trim();
 if(/^[A-Za-z0-9_-]{11}$/.test(s))return s;
 try{const u=new URL(s);if(u.hostname==='youtu.be')return u.pathname.slice(1).split('/')[0].slice(0,11);
  if(['youtube.com','www.youtube.com','m.youtube.com','youtube-nocookie.com','www.youtube-nocookie.com'].includes(u.hostname)){
   const id=u.searchParams.get('v')||u.pathname.match(/\/(?:embed|shorts|live)\/([A-Za-z0-9_-]{11})/)?.[1];return id||null;
  }}catch{}return null;
}
const LEVELS=[['beginner','Débutant'],['intermediate','Intermédiaire'],['advanced','Avancé'],['expert','Expert']];
export default async function adminAcademy(){
 const root=h('div',{class:'admin-page academy-admin'});
 root.append(h('header',{class:'page-head'},h('h1','Académie · Vidéothèque'),h('p','Ajoutez et gérez les vidéos pédagogiques intégrées à PolyChess.'),h('a',{class:'btn ghost',href:'#/admin/academie/cursus'},'Gérer les cours et exercices')));
 const form=h('form',{class:'panel academy-admin-form'});
 const title=h('input',{required:true,maxLength:180,placeholder:'Ex. Comprendre les fourchettes'});
 const url=h('input',{required:true,type:'url',placeholder:'https://www.youtube.com/watch?v=…'});
 const desc=h('textarea',{rows:3,placeholder:'Description du cours'});
 const channel=h('input',{placeholder:'Chaîne ou formateur'});
 const level=h('select',{},...LEVELS.map(([v,l])=>h('option',{value:v},l)));
 const category=h('select',{});
 const published=h('input',{type:'checkbox',checked:false});
 const status=h('div',{class:'academy-form-status','aria-live':'polite'});
 let editingId=null;
 const field=(label,control)=>h('div',{class:'field'},h('label',label),control);
 form.append(field('Titre',title),field('Lien YouTube',url),field('Description',desc),field('Chaîne / formateur',channel),h('div',{class:'form-grid'},field('Niveau',level),field('Thème',category)),h('div',{class:'field check'},h('label',published,'Publier immédiatement')),h('div',{class:'form-actions'},h('button',{class:'btn',type:'submit'},'Ajouter la vidéo')),status);
 const list=h('div',{class:'stack'});
 root.append(form,h('div',{class:'section-head'},h('h2','Vidéos enregistrées')),list);
 async function refresh(){
  const [cats,rows]=await Promise.all([q(db.from('video_categories').select('id,name').order('sort_order')),q(db.from('educational_videos').select('id,title,youtube_video_id,description,channel_title,category_id,level,is_published,created_at,video_categories(name)').order('created_at',{ascending:false}))]);
  category.replaceChildren(...cats.map(c=>h('option',{value:c.id},c.name)));
  list.replaceChildren(...(rows.length?rows.map(v=>{
   const edit=h('button',{class:'btn ghost sm',type:'button'},'Modifier');
   edit.addEventListener('click',()=>{editingId=v.id;title.value=v.title;url.value='https://www.youtube.com/watch?v='+v.youtube_video_id;desc.value=v.description||'';channel.value=v.channel_title||'';level.value=v.level;category.value=v.category_id||'';published.checked=v.is_published;form.querySelector('button[type=submit]').textContent='Enregistrer les modifications';form.scrollIntoView({behavior:'smooth',block:'start'});});
   const toggle=h('button',{class:'btn ghost sm',type:'button'},v.is_published?'Dépublier':'Publier');
   toggle.addEventListener('click',async()=>{toggle.disabled=true;try{await q(db.from('educational_videos').update({is_published:!v.is_published,published_at:!v.is_published?new Date().toISOString():null}).eq('id',v.id));toast('Statut mis à jour.');await refresh();}catch(e){status.textContent=e.message;toggle.disabled=false;}});
   const del=h('button',{class:'btn danger sm',type:'button'},'Supprimer');
   del.addEventListener('click',async()=>{if(!confirm('Supprimer cette vidéo de la bibliothèque ?'))return;try{await q(db.from('educational_videos').delete().eq('id',v.id));await refresh();}catch(e){status.textContent=e.message;}});
   return h('article',{class:'panel academy-admin-row'},h('img',{src:`https://i.ytimg.com/vi/${v.youtube_video_id}/mqdefault.jpg`,alt:'',loading:'lazy'}),h('div',{class:'academy-admin-row-copy'},h('strong',v.title),h('span',{class:'dim small'},(v.video_categories?.name||'Sans thème')+' · '+(LEVELS.find(x=>x[0]===v.level)?.[1]||v.level)),badge({published:['Publiée','ok'],draft:['Brouillon','warn']},v.is_published?'published':'draft')),h('div',{class:'row'},edit,toggle,del));
  }):[emptyState('Aucune vidéo enregistrée.','Ajoutez le premier cours avec le formulaire ci-dessus.')]));
 }
 form.addEventListener('submit',async e=>{
  e.preventDefault();status.textContent='';
  const id=youtubeId(url.value);if(!id){status.textContent='Lien YouTube invalide. Utilisez une URL youtube.com, youtu.be ou un identifiant vidéo de 11 caractères.';return;}
  const submit=form.querySelector('button[type=submit]');submit.disabled=true;
  try{
   const values={title:title.value.trim(),youtube_video_id:id,description:desc.value.trim(),channel_title:channel.value.trim(),thumbnail_url:`https://i.ytimg.com/vi/${id}/hqdefault.jpg`,category_id:category.value||null,level:level.value,is_published:published.checked,published_at:published.checked?new Date().toISOString():null};
   if(editingId) await q(db.from('educational_videos').update(values).eq('id',editingId));
   else await q(db.from('educational_videos').insert({...values,created_by:state.user?.id||null}));
   editingId=null;form.reset();published.checked=false;form.querySelector('button[type=submit]').textContent='Ajouter la vidéo';toast('Vidéo enregistrée.');await refresh();
  }catch(e){status.textContent=e.message;}finally{submit.disabled=false;}
 });
 try{await refresh();}catch(e){root.append(errorBox(e));}
 return root;
}
