import { db, q, rpc, state } from '../api.js';
import { h, emptyState, errorBox, toast } from '../ui.js';

const LEVEL={beginner:'Débutant',intermediate:'Intermédiaire',advanced:'Avancé',expert:'Expert'};
export default async function pathDetail({params}){
  const root=h('div',{class:'wrap section academy-page path-detail'});
  try{
    const path=await q(db.from('learning_paths').select('id,title,description,level,slug').eq('slug',params.slug).eq('is_published',true).single());
    const lessons=await q(db.from('lessons').select('id,title,content,position,estimated_minutes,video_id').eq('learning_path_id',path.id).eq('is_published',true).order('position'));
    const completed=new Set(state.user?(await q(db.from('learning_lesson_completions').select('lesson_id').eq('user_id',state.user.id).in('lesson_id',lessons.map(x=>x.id).length?lessons.map(x=>x.id):['00000000-0000-0000-0000-000000000000']))).map(x=>x.lesson_id):[]);
    root.append(h('nav',{class:'academy-breadcrumb'},h('a',{href:'#/academie'},'Académie'),h('span','/'),h('a',{href:'#/academie/parcours'},'Parcours')),
      h('header',{class:'page-head'},h('span',{class:'academy-kicker'},LEVEL[path.level]||path.level),h('h1',path.title),h('p',path.description)));
    if(!lessons.length){root.append(emptyState('Ce parcours ne contient pas encore de leçon.','Les formateurs pourront l’enrichir depuis l’administration.'));return root;}
    const list=h('div',{class:'stack path-lessons'});
    lessons.forEach((lesson,index)=>{
      const done=completed.has(lesson.id);const action=h('button',{class:`btn ${done?'ghost':'sm'}`,type:'button',disabled:done||!state.user},done?'Terminée':state.user?'Marquer comme terminée':'Connectez-vous pour enregistrer');
      action.addEventListener('click',async()=>{action.disabled=true;try{const result=await rpc('complete_learning_lesson',{p_lesson:lesson.id});completed.add(lesson.id);action.textContent='Terminée';action.className='btn ghost';toast(result.newCompletion?`Leçon terminée · XP pédagogique ${result.xp}.`:'Leçon déjà terminée.');}catch(e){action.disabled=false;toast(e.message,'warn');}});
      list.append(h('article',{class:'panel lesson-card'},h('div',{class:'lesson-number'},String(index+1).padStart(2,'0')),h('div',{class:'lesson-copy'},h('h2',lesson.title),h('p',lesson.content||'Leçon en préparation.'),h('span',{class:'dim small'},lesson.estimated_minutes?`${lesson.estimated_minutes} min`:'Durée non définie')),action));
    });
    root.append(list);
  }catch(e){root.append(errorBox(e));}
  return root;
}
