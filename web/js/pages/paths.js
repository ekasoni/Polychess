import { db, q } from '../api.js';
import { h, emptyState, errorBox, loading } from '../ui.js';
const LEVEL={beginner:'Débutant',intermediate:'Intermédiaire',advanced:'Avancé',expert:'Expert'};
export default async function paths(){
 const root=h('div',{class:'wrap section academy-page'});
 root.append(h('header',{class:'page-head'},h('span',{class:'academy-kicker'},'APPRENDRE'),h('h1','Parcours pédagogiques'),h('p','Des progressions organisées pour apprendre étape par étape.')),
 h('nav',{class:'academy-tabs'},h('a',{href:'#/academie'},'Académie'),h('a',{href:'#/academie/videos'},'Vidéothèque'),h('a',{href:'#/academie/parcours','aria-current':'page'},'Parcours'),h('a',{href:'#/academie/exercices'},'Exercices')),loading());
 try{
  const rows=await q(db.from('learning_paths').select('id,title,description,level,slug').eq('is_published',true).order('created_at',{ascending:false}));
  root.lastChild.remove();root.append(rows.length?h('div',{class:'grid cols-2'},...rows.map(p=>h('a',{class:'panel academy-path-card',href:`#/academie/parcours/${p.slug}`},h('span',{class:'academy-eyebrow'},LEVEL[p.level]),h('h2',p.title),h('p',p.description),h('span',{class:'academy-arrow'},'Commencer le parcours →')))):emptyState('Aucun parcours disponible.','Les formateurs publieront prochainement les premiers parcours.'));
 }catch(e){root.lastChild.replaceWith(errorBox(e));}
 return root;
}
