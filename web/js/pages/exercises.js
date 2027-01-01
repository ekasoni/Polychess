import { db, q } from '../api.js';
import { h, emptyState, errorBox, loading } from '../ui.js';
export default async function exercises(){
 const root=h('div',{class:'wrap section academy-page'});
 root.append(h('header',{class:'page-head'},h('span',{class:'academy-kicker'},'S’ENTRAÎNER'),h('h1','Exercices'),h('p','Travaillez les motifs tactiques et les positions échiquéennes.')),
 h('nav',{class:'academy-tabs'},h('a',{href:'#/academie'},'Académie'),h('a',{href:'#/academie/videos'},'Vidéothèque'),h('a',{href:'#/academie/parcours'},'Parcours'),h('a',{href:'#/academie/exercices','aria-current':'page'},'Exercices')),loading());
 try{
  const rows=await q(db.from('exercises').select('id,title,theme,level,difficulty,explanation').eq('is_published',true).order('created_at',{ascending:false}));
  root.lastChild.remove();root.append(rows.length?h('div',{class:'grid cols-2'},...rows.map(x=>h('a',{class:'panel academy-path-card',href:`#/academie/exercices/${x.id}`},h('span',{class:'academy-eyebrow'},x.theme||'Exercice'),h('h3',x.title),h('p',{class:'dim small'},x.level+' · difficulté '+(x.difficulty??'non définie')),h('p',x.explanation||'Position interactive.')))):emptyState('Aucun exercice publié.','Les exercices interactifs seront ajoutés dans cette section.'));
 }catch(e){root.lastChild.replaceWith(errorBox(e));}
 return root;
}
