-- =====================================================================================
-- PolyChess v2 — schéma PostgreSQL (Supabase)
-- Fusion du site du club (membres, actualités, galeries, sponsors, équipe, tournois en
-- présentiel) et du moteur PolyFun (comptes Chess.com/Lichess, trois Elo, tournois en ligne,
-- audit append-only). Les dates sont des timestamptz (UTC).
-- =====================================================================================

create schema if not exists private;   -- fonctions internes, non exposées par l'API

-- ------------------------------------------------------------------ réglages
-- Réglages du moteur (Elo, synchronisation, récompenses). Lus par les fonctions SQL et les Edge Functions.
create table public.app_settings (
  key         text primary key,
  value       jsonb not null,
  description text,
  updated_at  timestamptz not null default now()
);

-- Réglages publics du site (coordonnées, réseaux, textes d'accueil). Remplace le formulaire « Paramètres »
-- de la version PHP, qui n'enregistrait rien.
create table public.site_settings (
  key        text primary key,
  value      text not null default '',
  updated_at timestamptz not null default now()
);

-- Administrateurs (comptes Supabase Auth). Premier administrateur : voir README.
create table public.admins (
  user_id    uuid primary key references neon_auth."user"(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------------------ joueurs / membres
-- Un profil unique par personne : il remplace à la fois `membres` (site PHP) et `players` (moteur Node).
create table public.players (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid unique references neon_auth."user"(id) on delete set null,
  first_name   text,
  last_name    text,
  display_name text not null check (char_length(display_name) between 2 and 60),
  country      text check (country ~ '^[A-Z]{2}$'),
  photo        text,            -- chemin Storage (bucket « media ») ou adresse https
  bio          text,
  category     text not null default 'Loisir' check (category in ('Expert','Compétiteur','Loisir')),
  status       text not null default 'active' check (status in ('active','suspended','inactive')),
  is_public    boolean not null default true,   -- false : absent des listes et classements publics
  is_demo      boolean not null default false,
  joined_at    date not null default current_date,
  notif_prefs  jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now(),
  last_synced_at timestamptz
);
create unique index players_display_name_key on public.players (lower(display_name));

-- Données personnelles : jamais lisibles par le public.
create table public.player_private (
  player_id  uuid primary key references public.players(id) on delete cascade,
  email      text,
  phone      text,
  birth_date date
);
create unique index player_private_email_key on public.player_private (lower(email)) where email is not null;

-- ------------------------------------------------------------------ comptes externes et Elo externes
create table public.external_accounts (
  id            bigint generated always as identity primary key,
  player_id     uuid not null references public.players(id) on delete cascade,
  platform      text not null check (platform in ('chesscom','lichess')),
  username      text not null,
  username_lower text not null,
  external_uid  text,
  status        text not null default 'pending'
                check (status in ('pending','verified','revoked','closed','not_found')),
  verification_code text,
  verified_at   timestamptz,
  created_at    timestamptz not null default now(),
  revoked_at    timestamptz,
  last_checked_at timestamptz,
  last_error    text
);
-- Un compte externe vérifié ne peut appartenir qu'à un seul joueur.
create unique index uq_account_verified on public.external_accounts (platform, username_lower) where status = 'verified';
-- Un joueur n'a qu'un compte actif par plateforme.
create unique index uq_player_platform_active on public.external_accounts (player_id, platform)
  where status in ('pending','verified','closed','not_found');
create index idx_accounts_player on public.external_accounts (player_id);

-- Historique : les Elo externes ne sont jamais écrasés.
create table public.external_ratings (
  id           bigint generated always as identity primary key,
  account_id   bigint not null references public.external_accounts(id) on delete cascade,
  player_id    uuid not null references public.players(id) on delete cascade,
  platform     text not null,
  category     text not null check (category in ('bullet','blitz','rapid')),
  rating       integer not null,
  games        integer,
  wins         integer,
  losses       integer,
  draws        integer,
  best_rating  integer,
  provisional  boolean not null default false,
  collected_at timestamptz not null default now()
);
create index idx_extr_acc on public.external_ratings (account_id, category, collected_at);
create index idx_extr_player on public.external_ratings (player_id, category, collected_at);

-- État de l'Elo de référence à chaque synchronisation (base du MVP et de la progression).
create table public.rating_snapshots (
  id            bigint generated always as identity primary key,
  player_id     uuid not null references public.players(id) on delete cascade,
  category      text not null check (category in ('bullet','blitz','rapid')),
  ref_rating    double precision not null,
  source        text not null check (source in ('both','chesscom','lichess')),
  provisional   boolean not null,
  chesscom_rating integer,
  lichess_rating  integer,
  total_games   integer,
  captured_at   timestamptz not null default now()
);
create index idx_snap on public.rating_snapshots (player_id, category, captured_at);

-- Parties externes importées (hors tournois). Unicité plateforme + identifiant externe.
create table public.external_games (
  id          bigint generated always as identity primary key,
  platform    text not null,
  external_game_id text not null,
  category    text,
  white       text,
  black       text,
  result      text,
  rated       boolean,
  played_at   timestamptz,
  url         text,
  imported_at timestamptz not null default now(),
  unique (platform, external_game_id)
);

-- ------------------------------------------------------------------ Elo compétitif PolyChess
create table public.internal_ratings (
  player_id uuid not null references public.players(id) on delete cascade,
  category  text not null check (category in ('bullet','blitz','rapid')),
  rating    double precision not null,
  games     integer not null,
  wins      integer not null,
  losses    integer not null,
  draws     integer not null,
  best      double precision not null,
  updated_at timestamptz not null,
  primary key (player_id, category)
);
create table public.internal_rating_events (
  id        bigint generated always as identity primary key,
  player_id uuid not null references public.players(id) on delete cascade,
  category  text not null,
  game_id   bigint not null,
  opponent_id uuid not null,
  before_rating double precision not null,
  after_rating  double precision not null,
  opponent_before double precision not null,
  k         double precision not null,
  expected  double precision not null,
  score     double precision not null,
  played_at timestamptz not null
);
create index idx_ire_player on public.internal_rating_events (player_id, category, played_at);

-- ------------------------------------------------------------------ tournois
create table public.seasons (
  id        bigint generated always as identity primary key,
  name      text not null,
  starts_at timestamptz not null,
  ends_at   timestamptz not null check (ends_at > starts_at)
);

-- Un seul modèle pour les tournois PolyFun (en ligne, Chess.com / Lichess) et les tournois du club
-- (en présentiel). Seuls les tournois en ligne alimentent l'Elo compétitif.
create table public.tournaments (
  id          bigint generated always as identity primary key,
  slug        text unique,
  name        text not null,
  description text,
  image       text,
  venue       text not null default 'online' check (venue in ('online','in_person')),
  location    text,
  platform    text check (platform in ('chesscom','lichess')),
  category    text check (category in ('bullet','blitz','rapid','classical')),
  format      text not null default 'arena' check (format in ('arena','swiss','round_robin','other')),
  format_label text,
  scope       text not null default 'interne' check (scope in ('interne','externe')),
  starts_at   timestamptz not null,
  duration_minutes integer not null check (duration_minutes between 5 and 43200),
  max_participants integer check (max_participants is null or max_participants >= 2),
  min_rating  integer,
  max_rating  integer,
  rounds      integer,
  registration_opens_at  timestamptz,
  registration_closes_at timestamptz,
  rules       text,
  rewards     text,
  status      text not null default 'draft'
              check (status in ('draft','published','registration_open','registration_closed',
                                'in_progress','awaiting_results','results_review','completed','cancelled')),
  external_id  text,
  external_url text,
  external_state text,
  rated_internally boolean not null default true,
  collect_attempts integer not null default 0,
  last_collected_at timestamptz,
  created_by  text,
  created_at  timestamptz not null default now(),
  completed_at timestamptz,
  -- Un tournoi en ligne exige plateforme et cadence rapide/blitz/bullet ; un tournoi du club ne touche jamais l'Elo.
  constraint tournaments_online_chk check (
    (venue = 'online' and platform is not null and category in ('bullet','blitz','rapid') and duration_minutes <= 1440)
    or (venue = 'in_person' and platform is null and rated_internally = false)
  )
);
create index idx_tournaments_status on public.tournaments (status, starts_at);

-- Deux états distincts : inscrit sur PolyFun / inscrit sur le tournoi externe.
create table public.registrations (
  id            bigint generated always as identity primary key,
  tournament_id bigint not null references public.tournaments(id) on delete cascade,
  player_id     uuid not null references public.players(id) on delete cascade,
  polyfun_status text not null check (polyfun_status in ('registered','waitlist','withdrawn','rejected')),
  external_status text not null default 'pending' check (external_status in ('pending','confirmed','absent')),
  rating_at_registration integer,
  rating_collected_at timestamptz,
  rating_from_cache boolean not null default false,
  username      text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tournament_id, player_id)
);

create table public.tournament_standings (
  id            bigint generated always as identity primary key,
  tournament_id bigint not null references public.tournaments(id) on delete cascade,
  username      text,                       -- pseudo de la plateforme (tournois en ligne)
  player_id     uuid references public.players(id) on delete set null,
  rank          integer,
  score         double precision,
  wins          integer,
  draws         integer,
  losses        integer,
  performance   integer,
  source        text not null,              -- chesscom | lichess | calculé | manuel
  check (username is not null or player_id is not null)
);
create unique index uq_standings_user on public.tournament_standings (tournament_id, source, lower(username)) where username is not null;
create unique index uq_standings_player on public.tournament_standings (tournament_id, source, player_id) where username is null;
create index idx_standings_t on public.tournament_standings (tournament_id, rank);

create table public.tournament_games (
  id            bigint generated always as identity primary key,
  tournament_id bigint not null references public.tournaments(id) on delete cascade,
  platform      text not null,
  external_game_id text not null,
  round         integer,
  white_username text not null,
  black_username text not null,
  white_player_id uuid references public.players(id) on delete set null,
  black_player_id uuid references public.players(id) on delete set null,
  result        text not null check (result in ('1-0','0-1','1/2-1/2')),
  status        text not null check (status in ('confirmed','pending','contested','void','ignored')),
  note          text,
  source        text not null,
  played_at     timestamptz,
  collected_at  timestamptz not null default now(),
  validated_by  text,
  validated_at  timestamptz,
  unique (platform, external_game_id)
);
create index idx_tg_tournament on public.tournament_games (tournament_id, status);

create table public.monthly_awards (
  id        bigint generated always as identity primary key,
  month     text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  award     text not null,
  category  text not null,
  player_id uuid not null references public.players(id) on delete cascade,
  value     double precision,
  details   jsonb,
  computed_at timestamptz not null default now(),
  unique (month, award, category)
);

-- ------------------------------------------------------------------ synchronisation, anomalies, notifications, audit
create table public.sync_jobs (
  id        bigint generated always as identity primary key,
  type      text not null check (type in ('sync_account','sync_games','collect_tournament','compute_awards','announce')),
  platform  text,
  player_id uuid references public.players(id) on delete cascade,
  account_id bigint references public.external_accounts(id) on delete cascade,
  tournament_id bigint references public.tournaments(id) on delete cascade,
  payload   jsonb,
  status    text not null default 'queued' check (status in ('queued','running','done','failed','dead')),
  attempts  integer not null default 0,
  run_after timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index idx_jobs_due on public.sync_jobs (status, run_after);

create table public.sync_logs (
  id        bigint generated always as identity primary key,
  job_id    bigint,
  level     text not null,
  platform  text,
  message   text not null,
  http_status integer,
  duration_ms integer,
  created_at timestamptz not null default now()
);
create index idx_sync_logs_created on public.sync_logs (created_at);

create table public.anomalies (
  id        bigint generated always as identity primary key,
  kind      text not null,
  player_id uuid references public.players(id) on delete cascade,
  entity    text,
  details   jsonb,
  status    text not null default 'open' check (status in ('open','reviewed','dismissed')),
  created_at timestamptz not null default now(),
  reviewed_by text,
  reviewed_at timestamptz,
  review_note text
);

create table public.notifications (
  id        bigint generated always as identity primary key,
  player_id uuid references public.players(id) on delete cascade,   -- null = alerte d'administration
  kind      text not null,
  title     text not null,
  body      text,
  announce  boolean not null default false,      -- à relayer sur Discord (si un webhook est configuré)
  announced_at timestamptz,
  created_at timestamptz not null default now(),
  read_at   timestamptz
);
create index idx_notif on public.notifications (player_id, created_at);

-- Journal d'audit en ajout seul : les déclencheurs interdisent toute modification ou suppression.
create table public.audit_logs (
  id        bigint generated always as identity primary key,
  actor     text not null,
  action    text not null,
  entity    text not null,
  entity_id text,
  reason    text,
  before    jsonb,
  after     jsonb,
  created_at timestamptz not null default now()
);
create index idx_audit_created on public.audit_logs (created_at desc);

create function private.audit_immutable() returns trigger language plpgsql as $$
begin
  raise exception 'audit_logs est en ajout seul' using errcode = 'P0001';
end $$;
create trigger audit_no_update before update on public.audit_logs for each row execute function private.audit_immutable();
create trigger audit_no_delete before delete on public.audit_logs for each row execute function private.audit_immutable();
create trigger audit_no_truncate before truncate on public.audit_logs for each statement execute function private.audit_immutable();

-- ------------------------------------------------------------------ site du club
create table public.news (
  id          bigint generated always as identity primary key,
  title       text not null,
  slug        text not null unique,
  content     text,
  excerpt     text,
  image       text,
  author_id   uuid references public.players(id) on delete set null,
  category    text,
  views       integer not null default 0,
  is_published boolean not null default true,
  published_at timestamptz not null default now(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index idx_news_pub on public.news (is_published, published_at desc);

create table public.galleries (
  id          bigint generated always as identity primary key,
  title       text not null,
  slug        text not null unique,
  description text,
  cover       text,
  category    text,
  created_on  date not null default current_date,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create table public.photos (
  id          bigint generated always as identity primary key,
  gallery_id  bigint not null references public.galleries(id) on delete cascade,
  file        text not null,
  caption     text,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now()
);
create index idx_photos_gallery on public.photos (gallery_id, sort_order);

create table public.sponsors (
  id          bigint generated always as identity primary key,
  name        text not null,
  logo        text,
  description text,
  website     text check (website is null or website = '' or website ~* '^https?://'),
  category    text,
  sort_order  integer not null default 0,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

create table public.team_members (
  id          bigint generated always as identity primary key,
  player_id   uuid not null references public.players(id) on delete cascade,
  role_title  text not null,
  sort_order  integer not null default 0,
  bio         text,
  facebook    text,
  twitter     text,
  linkedin    text,
  created_at  timestamptz not null default now()
);

create table public.about_sections (
  section     text primary key,
  title       text not null,
  content     text,
  image       text,
  updated_at  timestamptz not null default now()
);

-- ------------------------------------------------------------------ mises à jour automatiques de updated_at
create function private.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
create trigger news_touch before update on public.news for each row execute function private.touch_updated_at();
create trigger galleries_touch before update on public.galleries for each row execute function private.touch_updated_at();
create trigger about_touch before update on public.about_sections for each row execute function private.touch_updated_at();
create trigger settings_touch before update on public.site_settings for each row execute function private.touch_updated_at();
create trigger app_settings_touch before update on public.app_settings for each row execute function private.touch_updated_at();

-- Nom affiché : prénom + nom par défaut ; espaces normalisés.
create function private.players_before_write() returns trigger language plpgsql as $$
begin
  if new.display_name is null or btrim(new.display_name) = '' then
    new.display_name := btrim(coalesce(new.first_name, '') || ' ' || coalesce(new.last_name, ''));
  end if;
  new.display_name := regexp_replace(btrim(new.display_name), '\s+', ' ', 'g');
  if new.country is not null then new.country := upper(new.country); end if;
  return new;
end $$;
create trigger players_before_write before insert or update on public.players
  for each row execute function private.players_before_write();

-- ------------------------------------------------------------------ valeurs par défaut
insert into public.app_settings (key, value, description) values
  ('elo_start',              '1500', 'Elo de départ du classement compétitif'),
  ('elo_k_provisional',      '40',   'Facteur K avant le seuil de parties internes'),
  ('elo_k_standard',         '20',   'Facteur K ensuite'),
  ('elo_provisional_games',  '30',   'Nombre de parties internes avant Elo « établi »'),
  ('stale_after_hours',      '48',   'Au-delà, un Elo externe est considéré obsolète'),
  ('sync_account_hours',     '6',    'Fréquence de synchronisation des profils et Elo'),
  ('sync_games_hours',       '12',   'Fréquence de collecte des parties récentes'),
  ('sync_max_attempts',      '6',    'Tentatives avant abandon d''une tâche'),
  ('sync_backoff_seconds',   '60',   'Attente de base entre deux tentatives (doublée à chaque échec)'),
  ('suspicious_rating_jump', '300',  'Saut d''Elo déclenchant une vérification'),
  ('mvp_min_games',          '30',   'Parties classées minimales pour les récompenses'),
  ('mvp_weight_peak',        '0.4',  'Poids du pic dans le score MVP'),
  ('mvp_weight_final',       '0.6',  'Poids de la fin de mois dans le score MVP'),
  ('mvp_baseline_days',      '3',    'Le point de départ du mois doit être connu dans les N premiers jours'),
  ('collect_retry_minutes',  '15',   'Délai entre deux collectes d''un tournoi'),
  ('collect_giveup_hours',   '48',   'Abandon de la collecte automatique après la fin du tournoi');

insert into public.site_settings (key, value) values
  ('site_name', 'PolyChess'),
  ('tagline', 'Le club d''échecs de la Faculté Polytechnique'),
  ('hero_title', 'Jouez. Progressez. Rivalisez.'),
  ('hero_subtitle', 'Tournois, classements Elo et vie du club, au même endroit.'),
  ('site_email', ''),
  ('site_phone', ''),
  ('site_address', ''),
  ('facebook_url', ''),
  ('instagram_url', ''),
  ('twitter_url', ''),
  ('youtube_url', ''),
  ('discord_url', ''),
  ('maintenance_mode', '0');

insert into public.about_sections (section, title, content) values
  ('histoire', 'Notre histoire', 'Racontez ici la naissance du club.'),
  ('valeurs',  'Nos valeurs',    'Respect, convivialité, progression.'),
  ('contact',  'Nous contacter', 'Où et quand nous retrouver.');
