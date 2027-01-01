import { db, q, state } from '../api.js';
import { h, emptyState, loading, errorBox } from '../ui.js';

const LEVEL = { beginner:'Débutant', intermediate:'Intermédiaire', advanced:'Avancé', expert:'Expert' };
const card = (v) => h('a',{class:'academy-video-card',href:`#/academie/videos/${v.id}`},
  h('img',{src:v.thumbnail_url || `https://i.ytimg.com/vi/${v.youtube_video_id}/hqdefault.jpg`,alt:'',loading:'lazy'}),
  h('div',{class:'academy-video-copy'},h('span',{class:'academy-eyebrow'},LEVEL[v.level] || v.level),
    h('strong',v.title),h('span',{class:'dim small'},v.channel_title || 'Cours PolyChess')));
export default async function academy(){
  const root=h('div',{class:'wrap section academy-page'});
  root.append(h('header',{class:'page-head'},h('span',{class:'academy-kicker'},'POLYCHESS · FORMATION'),
    h('h1','Académie'),h('p','Apprenez, entraînez-vous et approfondissez votre compréhension du jeu.')));
  const tabs=h('nav',{class:'academy-tabs','aria-label':'Espaces de l’Académie'},
    h('a',{href:'#/academie','aria-current':'page'},'Vue d’ensemble'),
    h('a',{href:'#/academie/puzzles'},'Puzzles'),
    h('a',{href:'#/academie/videos'},'Vidéothèque'),
    h('a',{href:'#/academie/parcours'},'Parcours'),
    h('a',{href:'#/academie/exercices'},'Exercices'));
  root.append(tabs,loading('Chargement des ressources…'));
  try{
    const [categories,videos,paths,playlists]=await Promise.all([
      q(db.from('video_categories').select('id,slug,name,description,sort_order').order('sort_order')),
      q(db.from('educational_videos').select('id,youtube_video_id,title,description,channel_title,thumbnail_url,level,category_id,published_at').eq('is_published',true).order('published_at',{ascending:false}).limit(8)),
      q(db.from('learning_paths').select('id,title,slug,description,level').eq('is_published',true).order('created_at',{ascending:false}).limit(4)),
      q(db.from('video_playlists').select('id,title,slug,description,level').eq('is_published',true).order('created_at',{ascending:false}).limit(4))
    ]);
    root.lastChild.remove();
    const welcome=h('section',{class:'academy-welcome panel'},h('div',{},h('span',{class:'academy-eyebrow'},'PROGRESSER À SON RYTHME'),h('h2','La pratique commence par la compréhension.'),h('p','Des cours vidéo, des parcours structurés et des ressources pour travailler chaque aspect du jeu.')),
      h('a',{class:'btn',href:'#/academie/videos'},'Explorer les vidéos'));
    root.append(welcome);
    if(state.user){
      try{
        const profile=await q(db.from('learning_profiles').select('xp,learning_level,training_streak').eq('user_id',state.user.id).maybeSingle());
        if(profile) root.append(h('section',{class:'panel academy-progress'},h('span',{class:'academy-eyebrow'},'PROGRESSION PÉDAGOGIQUE'),h('div',{class:'row'},h('strong',`Niveau ${profile.learning_level}`),h('strong',`${profile.xp} XP`),h('span',`${profile.training_streak} jour(s) de série`)),h('p',{class:'dim small'},'Les XP mesurent les activités d’apprentissage. Ils sont distincts de votre Elo échiquéen.')));
      }catch{/* Les autres contenus restent accessibles si la migration de progression n’est pas encore appliquée. */}
    }
    const quick=h('div',{class:'academy-quick grid cols-3'},
      ...[['Apprendre','Des parcours et des leçons structurés.','/academie/parcours'],
        ['Exercices','Résolvez des positions vérifiées.','/academie/exercices'],
        ['Puzzles Lichess','Travaillez la tactique sur des positions en direct.','/academie/puzzles'],
        ['Analyse Stockfish','Importez un PGN ou une position.','/academie/analyse'],
        ['Lichess','Puzzles, études et ouvertures.','/academie/lichess'],
        ['Jouer contre Stockfish','Une partie locale, sans classement Elo.','/academie/entrainement'],
        ['Vidéothèque','Cours intégrés et progression vidéo.','/academie/videos']].map(([t,d,u])=>h('a',{class:'panel academy-quick-card',href:'#'+u},h('span',{class:'academy-eyebrow'},'ACADÉMIE'),h('h3',t),h('p',d),h('span',{class:'academy-arrow'},'Découvrir →'))));
    root.append(quick);
    const catSection=h('section',{class:'academy-block'},h('div',{class:'section-head'},h('h2','Explorer par thème')));
    const catGrid=h('div',{class:'academy-categories'});
    for(const c of categories) catGrid.append(h('a',{class:'academy-category',href:`#/academie/videos?category=${c.id}`},h('strong',c.name),h('span',c.description)));
    catSection.append(catGrid);root.append(catSection);
    const recent=h('section',{class:'academy-block'},h('div',{class:'section-head'},h('h2','Vidéos récemment ajoutées'),h('a',{href:'#/academie/videos'},'Toute la vidéothèque →')));
    recent.append(videos.length?h('div',{class:'academy-video-grid'},...videos.map(card)):emptyState('La vidéothèque est en préparation.','Les vidéos ajoutées par les formateurs apparaîtront ici.'));
    root.append(recent);
    const pathSection=h('section',{class:'academy-block'},h('div',{class:'section-head'},h('h2','Parcours pédagogiques'),h('a',{href:'#/academie/parcours'},'Tous les parcours →')));
    pathSection.append(paths.length?h('div',{class:'grid cols-2'},...paths.map(p=>h('a',{class:'panel academy-path-card',href:'#/academie/parcours'},h('span',{class:'academy-eyebrow'},LEVEL[p.level]),h('h3',p.title),h('p',p.description)))):emptyState('Aucun parcours publié pour le moment.','Les parcours seront ajoutés par les formateurs.'));
    root.append(pathSection);
    if(playlists.length){root.append(h('section',{class:'academy-block'},h('div',{class:'section-head'},h('h2','Playlists'),h('a',{href:'#/academie/parcours'},'Voir tout →')),h('div',{class:'grid cols-2'},...playlists.map(p=>h('article',{class:'panel'},h('span',{class:'academy-eyebrow'},LEVEL[p.level]),h('h3',p.title),h('p',p.description))))));}
  }catch(e){root.lastChild.replaceWith(errorBox(e));}
  return root;
}
