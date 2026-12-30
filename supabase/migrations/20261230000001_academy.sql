-- Académie PolyChess : ressources vidéo, parcours, leçons, exercices et progression.
-- Les contenus sont publiables par les administrateurs ; chaque apprenant ne voit que sa progression.

create table public.video_categories (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name text not null check (char_length(name) between 2 and 80),
  description text not null default '',
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table public.educational_videos (
  id uuid primary key default gen_random_uuid(),
  category_id uuid references public.video_categories(id) on delete set null,
  youtube_video_id text not null unique check (youtube_video_id ~ '^[A-Za-z0-9_-]{11}$'),
  title text not null check (char_length(title) between 2 and 180),
  description text not null default '',
  channel_title text not null default '',
  thumbnail_url text,
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  level text not null default 'beginner' check (level in ('beginner','intermediate','advanced','expert')),
  language text not null default 'fr',
  objectives text[] not null default '{}',
  chapters jsonb not null default '[]'::jsonb check (jsonb_typeof(chapters) = 'array'),
  is_published boolean not null default false,
  published_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index educational_videos_public_idx on public.educational_videos (is_published, published_at desc);
create index educational_videos_category_idx on public.educational_videos (category_id, level);

create table public.video_playlists (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 2 and 180),
  slug text not null unique check (slug ~ '^[a-z0-9-]+$'),
  description text not null default '',
  level text not null default 'beginner' check (level in ('beginner','intermediate','advanced','expert')),
  cover_url text,
  is_published boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.playlist_videos (
  playlist_id uuid not null references public.video_playlists(id) on delete cascade,
  video_id uuid not null references public.educational_videos(id) on delete cascade,
  position integer not null default 0 check (position >= 0),
  primary key (playlist_id, video_id),
  unique (playlist_id, position)
);
create index playlist_videos_video_idx on public.playlist_videos(video_id);

create table public.learning_paths (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 2 and 180),
  slug text not null unique check (slug ~ '^[a-z0-9-]+$'),
  description text not null default '',
  level text not null default 'beginner' check (level in ('beginner','intermediate','advanced','expert')),
  cover_url text,
  is_published boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.lessons (
  id uuid primary key default gen_random_uuid(),
  learning_path_id uuid not null references public.learning_paths(id) on delete cascade,
  video_id uuid references public.educational_videos(id) on delete set null,
  title text not null check (char_length(title) between 2 and 180),
  content text not null default '',
  position integer not null default 0 check (position >= 0),
  estimated_minutes integer check (estimated_minutes is null or estimated_minutes > 0),
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  unique (learning_path_id, position)
);
create index lessons_path_idx on public.lessons(learning_path_id, position);

create table public.lesson_sections (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid not null references public.lessons(id) on delete cascade,
  title text not null,
  content text not null default '',
  position integer not null default 0 check (position >= 0),
  created_at timestamptz not null default now(),
  unique (lesson_id, position)
);

create table public.exercises (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid references public.lessons(id) on delete set null,
  title text not null,
  fen text not null,
  solution_uci text[] not null check (cardinality(solution_uci) > 0),
  explanation text not null default '',
  theme text not null default '',
  level text not null default 'intermediate' check (level in ('beginner','intermediate','advanced','expert')),
  difficulty integer check (difficulty is null or difficulty between 1 and 3000),
  is_published boolean not null default false,
  created_at timestamptz not null default now()
);
create index exercises_lesson_idx on public.exercises(lesson_id, is_published);

create table public.exercise_attempts (
  id bigint generated always as identity primary key,
  exercise_id uuid not null references public.exercises(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  attempted_moves text[] not null default '{}',
  solved boolean not null default false,
  created_at timestamptz not null default now()
);
create index exercise_attempts_user_idx on public.exercise_attempts(user_id, created_at desc);

create table public.video_progress (
  user_id uuid not null references auth.users(id) on delete cascade,
  video_id uuid not null references public.educational_videos(id) on delete cascade,
  position_seconds integer not null default 0 check (position_seconds >= 0),
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  completed boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, video_id)
);
create table public.video_bookmarks (
  user_id uuid not null references auth.users(id) on delete cascade,
  video_id uuid not null references public.educational_videos(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, video_id)
);
create table public.learning_progress (
  user_id uuid not null references auth.users(id) on delete cascade,
  learning_path_id uuid not null references public.learning_paths(id) on delete cascade,
  last_lesson_id uuid references public.lessons(id) on delete set null,
  completed_lessons integer not null default 0 check (completed_lessons >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, learning_path_id)
);

-- RLS : ressources publiées lisibles publiquement ; administration réservée aux admins ;
-- progression et tentatives strictement privées à chaque compte.
do $$
declare t text;
begin
  foreach t in array array['video_categories','educational_videos','video_playlists','playlist_videos',
    'learning_paths','lessons','lesson_sections','exercises','exercise_attempts','video_progress',
    'video_bookmarks','learning_progress'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

create policy video_categories_read on public.video_categories for select to anon, authenticated using (true);
create policy video_categories_admin on public.video_categories for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.video_categories to anon, authenticated;
grant insert, update, delete on public.video_categories to authenticated;

create policy educational_videos_read on public.educational_videos for select to anon, authenticated using (is_published or public.is_admin());
create policy educational_videos_admin on public.educational_videos for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.educational_videos to anon, authenticated;
grant insert, update, delete on public.educational_videos to authenticated;

create policy video_playlists_read on public.video_playlists for select to anon, authenticated using (is_published or public.is_admin());
create policy video_playlists_admin on public.video_playlists for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.video_playlists to anon, authenticated;
grant insert, update, delete on public.video_playlists to authenticated;

create policy playlist_videos_read on public.playlist_videos for select to anon, authenticated
  using (exists (select 1 from public.video_playlists p where p.id = playlist_id and (p.is_published or public.is_admin())));
create policy playlist_videos_admin on public.playlist_videos for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.playlist_videos to anon, authenticated;
grant insert, update, delete on public.playlist_videos to authenticated;

create policy learning_paths_read on public.learning_paths for select to anon, authenticated using (is_published or public.is_admin());
create policy learning_paths_admin on public.learning_paths for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.learning_paths to anon, authenticated;
grant insert, update, delete on public.learning_paths to authenticated;

create policy lessons_read on public.lessons for select to anon, authenticated
  using (is_published and exists (select 1 from public.learning_paths p where p.id = learning_path_id and p.is_published) or public.is_admin());
create policy lessons_admin on public.lessons for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.lessons to anon, authenticated;
grant insert, update, delete on public.lessons to authenticated;

create policy lesson_sections_read on public.lesson_sections for select to anon, authenticated
  using (exists (select 1 from public.lessons l join public.learning_paths p on p.id=l.learning_path_id
    where l.id=lesson_id and l.is_published and p.is_published) or public.is_admin());
create policy lesson_sections_admin on public.lesson_sections for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.lesson_sections to anon, authenticated;
grant insert, update, delete on public.lesson_sections to authenticated;

create policy exercises_read on public.exercises for select to anon, authenticated
  using (is_published or public.is_admin());
create policy exercises_admin on public.exercises for all to authenticated using (public.is_admin()) with check (public.is_admin());
-- Ne jamais exposer la solution UCI dans les réponses PostgREST publiques : elle sera
-- fournie ultérieurement par une fonction de validation dédiée.
grant select (id, lesson_id, title, fen, explanation, theme, level, difficulty, is_published, created_at)
  on public.exercises to anon, authenticated;
grant insert, update, delete on public.exercises to authenticated;

create policy exercise_attempts_own on public.exercise_attempts for all to authenticated
  using (user_id = auth.uid() or public.is_admin()) with check (user_id = auth.uid() or public.is_admin());
grant select, insert, update, delete on public.exercise_attempts to authenticated;
grant usage, select on sequence public.exercise_attempts_id_seq to authenticated;

create policy video_progress_own on public.video_progress for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.video_progress to authenticated;

create policy video_bookmarks_own on public.video_bookmarks for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, delete on public.video_bookmarks to authenticated;

create policy learning_progress_own on public.learning_progress for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.learning_progress to authenticated;

insert into public.video_categories (slug,name,description,sort_order) values
  ('initiation','Initiation aux échecs','Règles, déplacements et principes fondamentaux.',10),
  ('tactique','Tactique','Motifs tactiques, combinaisons et calcul.',20),
  ('strategie','Stratégie','Plans, structures de pions et compréhension positionnelle.',30),
  ('ouvertures','Ouvertures','Répertoires, principes et théorie des ouvertures.',40),
  ('finales','Finales','Finales de pions et finales de pièces.',50),
  ('calcul','Calcul et visualisation','Méthodes de calcul et visualisation des variantes.',60),
  ('analyse','Analyse de parties','Parties commentées et analyse de grands maîtres.',70),
  ('competition','Préparation aux compétitions','Préparation pratique et approche du tournoi.',80)
on conflict (slug) do nothing;
