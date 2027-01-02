insert into public.video_categories (slug,name,description,sort_order) values
  ('milieu-de-jeu','Milieu de jeu','Plans et décisions après l''ouverture.',45)
on conflict (slug) do nothing;

insert into public.educational_videos (youtube_video_id,title,category_id,level,language,is_published,published_at)
select v.id, v.title, c.id, v.level, v.lang, true, now()
from (values
  ('FyEkcC6vC9A','Découverte de l''échiquier et des pièces','initiation','beginner','fr'),
  ('lZX9CvNLtgI','Leçon 1 : introduction aux échecs','initiation','beginner','fr'),
  ('do-_O36ejDg','Les règles du jeu d''échecs','initiation','beginner','fr'),
  ('18Xro9RUfjg','Initiation au jeu d''échecs pour débutants','initiation','beginner','fr'),
  ('maQ48QHRNqk','Comment gagner vos premières parties','ouvertures','beginner','fr'),
  ('3Q_DlIgptoE','Cours pour débutants : mater en finale','finales','beginner','fr'),
  ('orHI1Pu29zA','7 parties pédagogiques pour progresser','analyse','beginner','fr'),
  ('nN9IurVoGnI','Ouverture viennoise : partie pédagogique','ouvertures','beginner','fr'),
  ('YrZIraJ0Tvk','Voir plus loin : 5 parties commentées','calcul','intermediate','fr'),
  ('Q72A-RtPOBY','L''attaque de minorité','strategie','intermediate','fr'),
  ('N8IM8s958A8','Best Chess Openings for Beginners','ouvertures','beginner','en'),
  ('gpsZAim-mYc','Opening Principles: Central Control','ouvertures','beginner','en'),
  ('qw96lNHxl90','The ONLY Middlegame Guide You Need','milieu-de-jeu','intermediate','en'),
  ('3DJTJyDYaaU','Middlegame: Mastering Passed Pawns','milieu-de-jeu','intermediate','en'),
  ('KX-HEPyHhn0','Endgames for Beginners','finales','beginner','en'),
  ('XZeTKbB_LWg','Top 25 Chess Endgame Principles','finales','intermediate','en'),
  ('c3onfQNLmuU','Middlegame Tactics Lesson','tactique','intermediate','en'),
  ('M9qEWHJbRys','Static vs. Dynamic Chess Strategy','strategie','advanced','en'),
  ('SMgiwY-UGd4','La tactique oubliée (partie pédagogique)','tactique','intermediate','fr'),
  ('48O96dmKhQs','Construire son répertoire d''ouvertures','ouvertures','intermediate','fr'),
  ('ebQ8l3buWME','Une erreur à 1200 Elo','analyse','beginner','fr'),
  ('0kjAoostEpE','Sicilienne : analyse d''une partie du championnat de France 2026','analyse','advanced','fr')
) as v(id,title,slug,level,lang)
join public.video_categories c on c.slug = v.slug
on conflict (youtube_video_id) do nothing;
