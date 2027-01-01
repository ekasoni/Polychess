import { Chess } from '../vendor/chess.js';
import { db, q, state } from '../api.js';
import { h, errorBox, toast } from '../ui.js';

const levels=[['beginner','Débutant'],['intermediate','Intermédiaire'],['advanced','Avancé'],['expert','Avancé · expert']];
const slugify=(s)=>String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const field=(label,node)=>h('label',{class:'field'},h('span',label),node);

export default async function academyCurriculum(){
  const root=h('div',{class:'admin-page academy-admin'});
  root.append(h('header',{class:'page-head'},h('span',{class:'academy-kicker'},'ADMINISTRATION PÉDAGOGIQUE'),h('h1','Cours, leçons et exercices'),h('p','Créez des parcours publiables, ordonnez les leçons et vérifiez les variantes UCI avant publication.'),h('a',{class:'btn ghost',href:'#/admin/academie'},'Gérer les vidéos')));
  const status=h('p',{class:'academy-form-status','aria-live':'polite'});
  const title=h('input',{required:true,maxLength:180,placeholder:'Ex. Les bases de la tactique'});
  const description=h('textarea',{rows:3,placeholder:'Objectifs et contenu du parcours'});
  const level=h('select',{},...levels.map(([value,label])=>h('option',{value},label)));
  const published=h('input',{type:'checkbox'});
  const pathForm=h('form',{class:'panel academy-admin-form',onsubmit:async(e)=>{e.preventDefault();const button=e.currentTarget.querySelector('[type=submit]');button.disabled=true;status.textContent='';try{const name=title.value.trim();await q(db.from('learning_paths').insert({title:name,slug:slugify(name),description:description.value.trim(),level:level.value,is_published:published.checked,created_by:state.user?.id||null}));e.currentTarget.reset();toast('Parcours créé.');await refresh();}catch(err){status.textContent=err.message;}finally{button.disabled=false;}}},h('h2','Créer un parcours'),field('Titre',title),field('Description',description),h('div',{class:'form-grid'},field('Niveau',level),field('Publication',published)),h('button',{class:'btn',type:'submit'},'Créer le parcours'));

  const pathSelect=h('select',{required:true});const lessonTitle=h('input',{required:true,maxLength:180,placeholder:'Titre de la leçon'});const lessonBody=h('textarea',{rows:6,placeholder:'Texte pédagogique, consignes et objectifs'});const position=h('input',{type:'number',min:0,value:0});const duration=h('input',{type:'number',min:1,placeholder:'Minutes estimées'});const lessonPublished=h('input',{type:'checkbox'});
  const lessonForm=h('form',{class:'panel academy-admin-form',onsubmit:async(e)=>{e.preventDefault();const button=e.currentTarget.querySelector('[type=submit]');button.disabled=true;status.textContent='';try{await q(db.from('lessons').insert({learning_path_id:pathSelect.value,title:lessonTitle.value.trim(),content:lessonBody.value.trim(),position:Number(position.value),estimated_minutes:duration.value?Number(duration.value):null,is_published:lessonPublished.checked}));e.currentTarget.reset();toast('Leçon créée.');await refresh();}catch(err){status.textContent=err.message;}finally{button.disabled=false;}}},h('h2','Ajouter une leçon'),field('Parcours',pathSelect),field('Titre',lessonTitle),field('Contenu pédagogique',lessonBody),h('div',{class:'form-grid'},field('Ordre',position),field('Durée estimée',duration)),h('label',{class:'field check'},lessonPublished,'Publier la leçon'),h('button',{class:'btn',type:'submit'},'Ajouter la leçon'));

  const exerciseLesson=h('select',{});const exerciseTitle=h('input',{required:true,maxLength:180,placeholder:'Ex. Une fourchette décisive'});const fen=h('input',{required:true,placeholder:'FEN de départ'});const solution=h('input',{required:true,placeholder:'Coups UCI : e2e4 e7e5'});const explanation=h('textarea',{rows:4,placeholder:'Expliquez le motif et le plan'});const theme=h('input',{required:true,placeholder:'Thème tactique'});const exerciseLevel=h('select',{},...levels.map(([value,label])=>h('option',{value},label)));const difficulty=h('input',{type:'number',min:1,max:3000,placeholder:'Elo indicatif du puzzle'});const exercisePublished=h('input',{type:'checkbox'});
  const exerciseForm=h('form',{class:'panel academy-admin-form',onsubmit:async(e)=>{e.preventDefault();const button=e.currentTarget.querySelector('[type=submit]');button.disabled=true;status.textContent='';try{const game=new Chess(fen.value.trim());const uci=solution.value.trim().toLowerCase().split(/\s+/);if(!uci.length||uci.some((move)=>! /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move)))throw new Error('Chaque solution doit être un coup UCI valide.');for(const move of uci){const result=game.move({from:move.slice(0,2),to:move.slice(2,4),...(move[4]?{promotion:move[4]}:{})});if(!result)throw new Error(`Le coup ${move} est illégal dans cette position.`);}await q(db.from('exercises').insert({lesson_id:exerciseLesson.value||null,title:exerciseTitle.value.trim(),fen:fen.value.trim(),solution_uci:uci,explanation:explanation.value.trim(),theme:theme.value.trim(),level:exerciseLevel.value,difficulty:difficulty.value?Number(difficulty.value):null,is_published:exercisePublished.checked}));e.currentTarget.reset();toast('Exercice enregistré.');await refresh();}catch(err){status.textContent=err.message;}finally{button.disabled=false;}}},h('h2','Créer un exercice'),field('Leçon liée (optionnelle)',exerciseLesson),field('Titre',exerciseTitle),field('Position FEN',fen),field('Variante solution · UCI',solution),field('Explication',explanation),h('div',{class:'form-grid'},field('Thème',theme),field('Niveau',exerciseLevel),field('Difficulté indicative',difficulty)),h('label',{class:'field check'},exercisePublished,'Publier l’exercice'),h('button',{class:'btn',type:'submit'},'Enregistrer l’exercice'));
  const lists=h('div',{class:'grid cols-2'});root.append(pathForm,lessonForm,exerciseForm,status,h('h2','Contenus enregistrés'),lists);
  async function refresh(){
    const [paths,lessons,exercises]=await Promise.all([
      q(db.from('learning_paths').select('id,title,slug,level,is_published').order('created_at',{ascending:false})),
      q(db.from('lessons').select('id,learning_path_id,title,is_published,position').order('position')),
      q(db.from('exercises').select('id,lesson_id,title,theme,level,is_published,created_at').order('created_at',{ascending:false})),
    ]);
    pathSelect.replaceChildren(...paths.map((p)=>h('option',{value:p.id},p.title)));
    exerciseLesson.replaceChildren(h('option',{value:''},'Aucune leçon'),...lessons.map((l)=>h('option',{value:l.id},l.title)));
    lists.replaceChildren(
      ...paths.map((p)=>h('article',{class:'panel'},h('span',{class:'academy-eyebrow'},p.level),h('h3',p.title),h('p',{class:'dim small'},p.slug),h('button',{class:'btn ghost sm',type:'button',onclick:async(e)=>{e.currentTarget.disabled=true;try{await q(db.from('learning_paths').update({is_published:!p.is_published}).eq('id',p.id));await refresh();}catch(err){status.textContent=err.message;e.currentTarget.disabled=false;}}},p.is_published?'Dépublier':'Publier'))),
      ...lessons.map((l)=>h('article',{class:'panel'},h('span',{class:'academy-eyebrow'},`Leçon · ${l.is_published?'publiée':'brouillon'}`),h('h3',l.title),h('p',{class:'dim small'},`Ordre ${l.position}`),h('button',{class:'btn ghost sm',type:'button',onclick:async(e)=>{e.currentTarget.disabled=true;try{await q(db.from('lessons').update({is_published:!l.is_published}).eq('id',l.id));await refresh();}catch(err){status.textContent=err.message;e.currentTarget.disabled=false;}}},l.is_published?'Dépublier':'Publier'))),
      ...exercises.map((x)=>h('article',{class:'panel'},h('span',{class:'academy-eyebrow'},`${x.theme} · ${x.level}`),h('h3',x.title),h('button',{class:'btn ghost sm',type:'button',onclick:async(e)=>{e.currentTarget.disabled=true;try{await q(db.from('exercises').update({is_published:!x.is_published}).eq('id',x.id));await refresh();}catch(err){status.textContent=err.message;e.currentTarget.disabled=false;}}},x.is_published?'Dépublier':'Publier'))),
    );
  }
  try{await refresh();}catch(e){root.append(errorBox(e));}
  return root;
}
