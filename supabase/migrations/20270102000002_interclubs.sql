-- =====================================================================
-- Module Interclubs en présentiel (2027-01-02)
-- Rencontres physiques entre deux clubs : équipes, appariements par
-- échiquier, feuille de match, résultats saisis sur place, scores
-- automatiques, classements de championnat et historique.
-- Aucune partie n'a besoin d'être jouée en ligne sur PolyChess.
-- =====================================================================

-- ------------------------------------------------------------------ clubs
create table public.clubs (
  id            bigint generated always as identity primary key,
  slug          text unique not null,
  name          text not null check (char_length(btrim(name)) between 2 and 120),
  logo          text,
  description   text,
  city          text,
  contact_name  text,
  contact_email text,
  created_by    uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index clubs_name_idx on public.clubs (lower(name));

-- Membres d'un club : responsable, capitaine ou simple membre.
-- Un joueur PolyChess (players.id) peut appartenir à plusieurs clubs.
create table public.club_members (
  id          bigint generated always as identity primary key,
  club_id     bigint not null references public.clubs(id) on delete cascade,
  player_id   uuid not null references public.players(id) on delete cascade,
  role        text not null default 'member' check (role in ('manager','captain','member')),
  is_available boolean not null default true,
  joined_at   timestamptz not null default now(),
  unique (club_id, player_id)
);
create index club_members_player_idx on public.club_members (player_id);
create index club_members_club_idx on public.club_members (club_id, role);

-- ------------------------------------------------------------------ rencontres
create table public.club_matches (
  id                bigint generated always as identity primary key,
  home_club_id      bigint not null references public.clubs(id) on delete restrict,
  away_club_id      bigint not null references public.clubs(id) on delete restrict,
  competition_name  text,
  scheduled_at      timestamptz,
  location          text,
  boards_count      int not null default 4 check (boards_count between 1 and 32),
  starters_count    int not null default 4 check (starters_count between 1 and 32),
  reserves_count    int not null default 2 check (reserves_count between 0 and 16),
  rounds_count      int not null default 1 check (rounds_count between 1 and 12),
  time_control      text,
  rules             text,
  referee_name      text,
  referee_player_id uuid references public.players(id) on delete set null,
  organizer_player_id uuid references public.players(id) on delete set null,
  status            text not null default 'draft'
                    check (status in ('draft','pending_confirmation','confirmed','lineups','ready','in_progress','awaiting_results','results_review','validated','completed','cancelled')),
  home_confirmed_at timestamptz,
  away_confirmed_at timestamptz,
  scoring           jsonb not null default '{"win":1,"draw":0.5,"loss":0,"forfeitWin":1,"forfeitLoss":0,"unplayed":0}'::jsonb,
  match_points      jsonb not null default '{"win":2,"draw":1,"loss":0}'::jsonb,
  created_by        uuid references auth.users(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint club_matches_distinct_clubs_chk check (home_club_id <> away_club_id),
  constraint club_matches_starters_chk check (starters_count <= boards_count)
);
create index club_matches_clubs_idx on public.club_matches (home_club_id, scheduled_at desc);
create index club_matches_away_idx on public.club_matches (away_club_id, scheduled_at desc);
create index club_matches_status_idx on public.club_matches (status, scheduled_at);

-- Manches (aller, retour, manches supplémentaires)
create table public.club_match_rounds (
  id         bigint generated always as identity primary key,
  match_id   bigint not null references public.club_matches(id) on delete cascade,
  round_number int not null check (round_number between 1 and 12),
  scheduled_at timestamptz,
  status     text not null default 'scheduled'
             check (status in ('scheduled','in_progress','awaiting_results','completed','validated')),
  validated_by uuid references auth.users(id) on delete set null,
  validated_at timestamptz,
  created_at timestamptz not null default now(),
  unique (match_id, round_number)
);

-- Compositions : titulaires (board_order 1..N), remplaçants (901..), capitaine.
create table public.club_lineups (
  id            bigint generated always as identity primary key,
  match_id      bigint not null references public.club_matches(id) on delete cascade,
  club_id       bigint not null references public.clubs(id) on delete cascade,
  player_id     uuid not null references public.players(id) on delete cascade,
  board_order   int not null check (board_order between 1 and 916),
  is_captain    boolean not null default false,
  is_reserve    boolean not null default false,
  created_at    timestamptz not null default now(),
  unique (match_id, club_id, player_id)
);
create index club_lineups_match_idx on public.club_lineups (match_id, club_id, board_order);
create unique index club_lineups_board_key on public.club_lineups (match_id, club_id, board_order)
  where board_order < 900;
create unique index club_lineups_one_captain on public.club_lineups (match_id, club_id)
  where is_captain;

-- Échiquiers d'une manche (feuille de match) : appariement + résultat saisi.
create table public.club_boards (
  id             bigint generated always as identity primary key,
  round_id       bigint not null references public.club_match_rounds(id) on delete cascade,
  match_id       bigint not null references public.club_matches(id) on delete cascade,
  board_number   int not null check (board_number between 1 and 32),
  home_player_id uuid references public.players(id) on delete set null,
  away_player_id uuid references public.players(id) on delete set null,
  home_is_replacement boolean not null default false,
  away_is_replacement boolean not null default false,
  home_color     text check (home_color in ('white','black')),
  result         text check (result in ('1-0','0-1','1/2-1/2','forfait_blanc','forfait_noir','non_jouee')),
  home_points    numeric,
  away_points    numeric,
  performance    int,
  note           text,
  recorded_by    uuid references auth.users(id) on delete set null,
  recorded_at    timestamptz,
  validated_at   timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (round_id, board_number),
  constraint club_boards_distinct_players_chk check (home_player_id is null or away_player_id is null or home_player_id <> away_player_id)
);
create index club_boards_match_idx on public.club_boards (match_id, round_id, board_number);

-- Journal d'audit dédié (en plus du journal général audit_logs).
create table public.club_audit_logs (
  id         bigint generated always as identity primary key,
  match_id   bigint references public.club_matches(id) on delete cascade,
  club_id    bigint references public.clubs(id) on delete cascade,
  actor      text not null,
  action     text not null,
  details    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index club_audit_match_idx on public.club_audit_logs (match_id, created_at desc);
create index club_audit_club_idx on public.club_audit_logs (club_id, created_at desc);

-- Vues de lecture : scores calculés, jamais stockés à la main.
create view public.club_match_overview as
select m.*,
  c1.name as home_club_name, c1.slug as home_club_slug,
  c2.name as away_club_name, c2.slug as away_club_slug,
  (select count(*)::int from public.club_boards b where b.match_id = m.id and b.result is not null) as played_boards,
  (select count(*)::int from public.club_boards b where b.match_id = m.id) as total_boards,
  coalesce((select sum(b.home_points) from public.club_boards b where b.match_id = m.id and b.home_points is not null), 0) as home_score,
  coalesce((select sum(b.away_points) from public.club_boards b where b.match_id = m.id and b.away_points is not null), 0) as away_score
from public.club_matches m
join public.clubs c1 on c1.id = m.home_club_id
join public.clubs c2 on c2.id = m.away_club_id;

create view public.club_match_standings as
with results as (
  select case when home_score > away_score then home_club_id
              when away_score > home_score then away_club_id end as winner_id,
         home_club_id, away_club_id, home_score, away_score
  from public.club_match_overview
  where status in ('validated','completed')
), per_club as (
  select club_id from (
    select home_club_id as club_id from results
    union select away_club_id from results
  ) u
)
select c.id as club_id, c.name as club_name, c.slug,
  count(*) filter (where true) as played,
  count(*) filter (where r.winner_id = c.id) as won,
  count(*) filter (where r.winner_id is null) as drawn,
  count(*) filter (where r.winner_id is not null and r.winner_id <> c.id) as lost,
  coalesce(sum(case when r.home_club_id = c.id then r.home_score else r.away_score end), 0) as individual_points,
  coalesce(sum(case when r.winner_id = c.id then 2 when r.winner_id is null then 1 else 0 end), 0) as match_points
from per_club pc
join public.clubs c on c.id = pc.club_id
join results r on r.home_club_id = c.id or r.away_club_id = c.id
group by c.id, c.name, c.slug;

create view public.club_player_standings as
select b.home_player_id as player_id, p.display_name, p.photo, m.home_club_id as club_id,
  count(*) filter (where b.result is not null and b.result <> 'non_jouee') as played,
  count(*) filter (where b.result = '1-0') as wins,
  count(*) filter (where b.result = '1/2-1/2') as draws,
  count(*) filter (where b.result = '0-1') as losses,
  count(*) filter (where b.result in ('forfait_blanc','forfait_noir')) as forfeits,
  coalesce(sum(b.home_points), 0) as points,
  avg(b.performance) as performance
from public.club_boards b
join public.club_matches m on m.id = b.match_id and m.status in ('validated','completed')
join public.players p on p.id = b.home_player_id
where b.home_player_id is not null
group by b.home_player_id, p.display_name, p.photo, m.home_club_id
union all
select b.away_player_id as player_id, p.display_name, p.photo, m.away_club_id as club_id,
  count(*) filter (where b.result is not null and b.result <> 'non_jouee') as played,
  count(*) filter (where b.result = '0-1') as wins,
  count(*) filter (where b.result = '1/2-1/2') as draws,
  count(*) filter (where b.result = '1-0') as losses,
  count(*) filter (where b.result in ('forfait_blanc','forfait_noir')) as forfeits,
  coalesce(sum(b.away_points), 0) as points,
  avg(b.performance) as performance
from public.club_boards b
join public.club_matches m on m.id = b.match_id and m.status in ('validated','completed')
join public.players p on p.id = b.away_player_id
where b.away_player_id is not null
group by b.away_player_id, p.display_name, p.photo, m.away_club_id;

-- ------------------------------------------------------------------ permissions
create function private.club_role(p_club bigint) returns text
language sql stable security definer set search_path = public as $$
  select role from public.club_members
  where club_id = p_club and player_id = public.current_player_id()
$$;

create function private.is_club_manager(p_club bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.club_members
    where club_id = p_club and player_id = public.current_player_id()
      and role in ('manager','captain'))
$$;

create function private.can_manage_match(p_match bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.club_matches m
    where m.id = p_match
      and (private.is_club_manager(m.home_club_id) or private.is_club_manager(m.away_club_id)
           or m.organizer_player_id = public.current_player_id()
           or m.referee_player_id = public.current_player_id()))
$$;

create function private.club_log(p_match bigint, p_club bigint, p_action text, p_details jsonb default '{}'::jsonb)
returns void language plpgsql as $$
begin
  insert into public.club_audit_logs (match_id, club_id, actor, action, details)
  values (p_match, p_club, private.current_actor(), p_action, coalesce(p_details, '{}'::jsonb));
end $$;

-- Points d'un échiquier selon le barème de la rencontre.
create function private.club_board_points(p_result text, p_scoring jsonb)
returns jsonb language plpgsql immutable as $$
declare s jsonb := coalesce(p_scoring, '{}'::jsonb); v_home numeric; v_away numeric;
begin
  v_home := case p_result
    when '1-0' then coalesce((s->>'win')::numeric, 1)
    when '0-1' then coalesce((s->>'loss')::numeric, 0)
    when '1/2-1/2' then coalesce((s->>'draw')::numeric, 0.5)
    when 'forfait_blanc' then coalesce((s->>'forfeitLoss')::numeric, 0)
    when 'forfait_noir' then coalesce((s->>'forfeitWin')::numeric, 1)
    else coalesce((s->>'unplayed')::numeric, 0) end;
  v_away := case p_result
    when '1-0' then coalesce((s->>'loss')::numeric, 0)
    when '0-1' then coalesce((s->>'win')::numeric, 1)
    when '1/2-1/2' then coalesce((s->>'draw')::numeric, 0.5)
    when 'forfait_blanc' then coalesce((s->>'forfeitWin')::numeric, 1)
    when 'forfait_noir' then coalesce((s->>'forfeitLoss')::numeric, 0)
    else coalesce((s->>'unplayed')::numeric, 0) end;
  return jsonb_build_object('home', v_home, 'away', v_away);
end $$;

-- ------------------------------------------------------------------ clubs : création et membres
create function public.club_create(p_name text, p_city text default null, p_description text default null, p_contact_name text default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_slug text; v_player uuid := public.current_player_id();
begin
  if auth.uid() is null then perform private.fail('Connectez-vous pour créer un club.', 'interdit'); end if;
  if v_player is null then perform private.fail('Créez d''abord votre profil joueur.', 'interdit'); end if;
  v_slug := private.slugify(p_name);
  if exists (select 1 from public.clubs where slug = v_slug) then
    v_slug := v_slug || '-' || substr(gen_random_uuid()::text, 1, 6);
  end if;
  insert into public.clubs (slug, name, city, description, contact_name, created_by)
  values (v_slug, btrim(p_name), p_city, p_description, p_contact_name, auth.uid())
  returning id into v_id;
  insert into public.club_members (club_id, player_id, role) values (v_id, v_player, 'manager');
  perform private.club_log(null, v_id, 'club.create', jsonb_build_object('name', p_name));
  perform private.audit(private.current_actor(), 'club.create', 'club', v_id::text, null, null,
                         jsonb_build_object('name', p_name, 'slug', v_slug));
  return v_id;
end $$;

create function public.club_add_member(p_club bigint, p_player uuid, p_role text default 'member')
returns void language plpgsql security definer set search_path = public as $$
begin
  if not private.is_club_manager(p_club) then perform private.fail('Seuls les responsables du club peuvent ajouter un membre.', 'interdit'); end if;
  if not exists (select 1 from public.players where id = p_player) then perform private.fail('Joueur introuvable.', 'introuvable'); end if;
  insert into public.club_members (club_id, player_id, role)
  values (p_club, p_player, coalesce(nullif(p_role, ''), 'member'))
  on conflict (club_id, player_id) do update set role = excluded.role;
  perform private.club_log(null, p_club, 'club.member.add', jsonb_build_object('player_id', p_player, 'role', p_role));
end $$;

create function public.club_set_member_role(p_club bigint, p_player uuid, p_role text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not private.is_club_manager(p_club) then perform private.fail('Seuls les responsables du club peuvent changer un rôle.', 'interdit'); end if;
  if p_role not in ('manager','captain','member') then perform private.fail('Rôle invalide.', 'invalide'); end if;
  update public.club_members set role = p_role where club_id = p_club and player_id = p_player;
  if not found then perform private.fail('Membre introuvable.', 'introuvable'); end if;
  perform private.club_log(null, p_club, 'club.member.role', jsonb_build_object('player_id', p_player, 'role', p_role));
end $$;

create function public.club_remove_member(p_club bigint, p_player uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not private.is_club_manager(p_club) then perform private.fail('Seuls les responsables du club peuvent retirer un membre.', 'interdit'); end if;
  delete from public.club_members where club_id = p_club and player_id = p_player;
  perform private.club_log(null, p_club, 'club.member.remove', jsonb_build_object('player_id', p_player));
end $$;

create function public.club_set_availability(p_club bigint, p_available boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_player uuid := public.current_player_id();
begin
  if v_player is null then perform private.fail('Profil joueur requis.', 'interdit'); end if;
  update public.club_members set is_available = p_available where club_id = p_club and player_id = v_player;
  if not found then perform private.fail('Vous n''êtes pas membre de ce club.', 'interdit'); end if;
end $$;

-- ------------------------------------------------------------------ rencontres
create function public.club_match_create(
  p_home bigint, p_away bigint, p_scheduled_at timestamptz default null,
  p_location text default null, p_boards int default 4, p_starters int default 4,
  p_reserves int default 2, p_rounds int default 1, p_time_control text default null,
  p_rules text default null, p_referee_player uuid default null,
  p_competition text default null, p_scoring jsonb default null, p_match_points jsonb default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint; r int;
begin
  if p_home = p_away then perform private.fail('Les deux clubs doivent être différents.', 'invalide'); end if;
  if not (private.is_club_manager(p_home) or private.is_club_manager(p_away) or public.is_admin()) then
    perform private.fail('Seul un responsable d''un des deux clubs peut créer la rencontre.', 'interdit');
  end if;
  if not exists (select 1 from public.clubs where id = p_home) or not exists (select 1 from public.clubs where id = p_away) then
    perform private.fail('Club introuvable.', 'introuvable');
  end if;
  insert into public.club_matches (
    home_club_id, away_club_id, competition_name, scheduled_at, location,
    boards_count, starters_count, reserves_count, rounds_count, time_control,
    rules, referee_player_id, organizer_player_id, created_by, scoring, match_points)
  values (p_home, p_away, p_competition, p_scheduled_at, p_location,
    greatest(1, least(32, coalesce(p_boards, 4))),
    greatest(1, least(32, coalesce(p_starters, p_boards, 4))),
    greatest(0, least(16, coalesce(p_reserves, 2))),
    greatest(1, least(12, coalesce(p_rounds, 1))),
    p_time_control, p_rules, p_referee_player, public.current_player_id(), auth.uid(),
    coalesce(p_scoring, '{"win":1,"draw":0.5,"loss":0,"forfeitWin":1,"forfeitLoss":0,"unplayed":0}'::jsonb),
    coalesce(p_match_points, '{"win":2,"draw":1,"loss":0}'::jsonb))
  returning id into v_id;
  for r in 1 .. greatest(1, least(12, coalesce(p_rounds, 1))) loop
    insert into public.club_match_rounds (match_id, round_number, scheduled_at)
    values (v_id, r, p_scheduled_at);
  end loop;
  perform private.club_log(v_id, null, 'match.create', jsonb_build_object('home_club_id', p_home, 'away_club_id', p_away));
  return v_id;
end $$;

create function public.club_match_confirm(p_match bigint)
returns void language plpgsql security definer set search_path = public as $$
declare m public.club_matches;
begin
  select * into m from public.club_matches where id = p_match;
  if not found then perform private.fail('Rencontre introuvable.', 'introuvable'); end if;
  if private.is_club_manager(m.home_club_id) and m.home_confirmed_at is null then
    update public.club_matches set home_confirmed_at = now(),
      status = case when away_confirmed_at is not null then 'confirmed' else status end,
      updated_at = now() where id = p_match;
  elsif private.is_club_manager(m.away_club_id) and m.away_confirmed_at is null then
    update public.club_matches set away_confirmed_at = now(),
      status = case when home_confirmed_at is not null then 'confirmed' else status end,
      updated_at = now() where id = p_match;
  else
    perform private.fail('Seul un responsable d''un club peut confirmer, une seule fois.', 'interdit');
  end if;
  perform private.club_log(p_match, null, 'match.confirm', '{}'::jsonb);
end $$;

create function public.club_match_transition(p_match bigint, p_to text)
returns void language plpgsql security definer set search_path = public as $$
declare m public.club_matches;
begin
  select * into m from public.club_matches where id = p_match;
  if not found then perform private.fail('Rencontre introuvable.', 'introuvable'); end if;
  if not private.can_manage_match(p_match) then perform private.fail('Vous ne pouvez pas gérer cette rencontre.', 'interdit'); end if;
  if p_to not in ('confirmed','lineups','ready','in_progress','awaiting_results','results_review','completed','validated','cancelled') then
    perform private.fail('Transition invalide.', 'invalide');
  end if;
  if m.status in ('validated','cancelled') and p_to <> m.status then
    perform private.fail('Une rencontre validée ou annulée ne change plus de statut.', 'conflit');
  end if;
  update public.club_matches set status = p_to, updated_at = now() where id = p_match;
  perform private.club_log(p_match, null, 'match.transition', jsonb_build_object('from', m.status, 'to', p_to));
  perform private.audit(private.current_actor(), 'club_match.transition', 'club_match', p_match::text,
                         jsonb_build_object('status', m.status), null, jsonb_build_object('status', p_to));
end $$;

-- ------------------------------------------------------------------ compositions
create function public.club_lineup_set(p_match bigint, p_club bigint, p_entries jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare m public.club_matches; item jsonb; v_player uuid; v_order int; v_captain boolean; v_reserve boolean;
begin
  select * into m from public.club_matches where id = p_match;
  if not found then perform private.fail('Rencontre introuvable.', 'introuvable'); end if;
  if p_club not in (m.home_club_id, m.away_club_id) then perform private.fail('Ce club ne participe pas à la rencontre.', 'invalide'); end if;
  if not private.is_club_manager(p_club) then perform private.fail('Seul un responsable du club compose l''équipe.', 'interdit'); end if;
  if m.status in ('validated','completed','cancelled') then perform private.fail('La composition est figée.', 'conflit'); end if;
  delete from public.club_lineups where match_id = p_match and club_id = p_club;
  for item in select * from jsonb_array_elements(coalesce(p_entries, '[]'::jsonb)) loop
    v_player := (item->>'player_id')::uuid;
    v_reserve := coalesce((item->>'is_reserve')::boolean, false);
    v_captain := coalesce((item->>'is_captain')::boolean, false);
    v_order := case when v_reserve then 901 + coalesce((item->>'reserve_index')::int, 1) - 1
                    else coalesce((item->>'board_order')::int, 0) end;
    if v_order < 1 then perform private.fail('Ordre d''échiquier invalide.', 'invalide'); end if;
    if not exists (select 1 from public.club_members cm where cm.club_id = p_club and cm.player_id = v_player) then
      perform private.fail('Un joueur sélectionné n''est pas membre du club.', 'invalide');
    end if;
    insert into public.club_lineups (match_id, club_id, player_id, board_order, is_captain, is_reserve)
    values (p_match, p_club, v_player, v_order, v_captain, v_reserve);
  end loop;
  if m.status in ('draft','pending_confirmation') then
    update public.club_matches set status = 'lineups', updated_at = now() where id = p_match;
  end if;
  perform private.club_log(p_match, p_club, 'lineup.set', jsonb_build_object('players', (select count(*) from public.club_lineups where match_id = p_match and club_id = p_club)));
end $$;

-- ------------------------------------------------------------------ appariements et feuille de match
create function public.club_generate_pairings(p_match bigint, p_round int default 1)
returns int language plpgsql security definer set search_path = public as $$
declare
  m public.club_matches; v_round bigint; v_count int := 0; b int;
  h_player uuid; a_player uuid; h_repl boolean; a_repl boolean; home_white boolean;
begin
  select * into m from public.club_matches where id = p_match;
  if not found then perform private.fail('Rencontre introuvable.', 'introuvable'); end if;
  if not private.can_manage_match(p_match) then perform private.fail('Vous ne pouvez pas générer les appariements.', 'interdit'); end if;
  select id into v_round from public.club_match_rounds where match_id = p_match and round_number = p_round;
  if v_round is null then perform private.fail('Manche introuvable.', 'introuvable'); end if;
  if exists (select 1 from public.club_boards where round_id = v_round and result is not null) then
    perform private.fail('Des résultats sont déjà saisis : régénérez la manche uniquement avant la saisie.', 'conflit');
  end if;
  delete from public.club_boards where round_id = v_round;
  home_white := (p_round % 2) = 1;
  for b in 1 .. m.boards_count loop
    select player_id, is_reserve into h_player, h_repl from public.club_lineups
      where match_id = p_match and club_id = m.home_club_id and board_order = b;
    if h_player is null then
      select player_id, true into h_player, h_repl from public.club_lineups
        where match_id = p_match and club_id = m.home_club_id and is_reserve
        order by board_order limit 1;
    end if;
    select player_id, is_reserve into a_player, a_repl from public.club_lineups
      where match_id = p_match and club_id = m.away_club_id and board_order = b;
    if a_player is null then
      select player_id, true into a_player, a_repl from public.club_lineups
        where match_id = p_match and club_id = m.away_club_id and is_reserve
        order by board_order limit 1;
    end if;
    insert into public.club_boards (round_id, match_id, board_number, home_player_id, away_player_id,
      home_is_replacement, away_is_replacement, home_color,
      result, home_points, away_points)
    values (v_round, p_match, b, h_player, a_player, coalesce(h_repl, false), coalesce(a_repl, false),
      case when h_player is not null and a_player is not null then (case when home_white then 'white' else 'black' end) end,
      case when h_player is null and a_player is not null then 'forfait_blanc'
           when a_player is null and h_player is not null then 'forfait_noir'
           when h_player is null and a_player is null then 'non_jouee' end,
      case when h_player is null and a_player is not null then coalesce((m.scoring->>'forfeitLoss')::numeric, 0)
           when a_player is null and h_player is not null then coalesce((m.scoring->>'forfeitWin')::numeric, 1)
           when h_player is null and a_player is null then coalesce((m.scoring->>'unplayed')::numeric, 0) end,
      case when h_player is null and a_player is not null then coalesce((m.scoring->>'forfeitWin')::numeric, 1)
           when a_player is null and h_player is not null then coalesce((m.scoring->>'forfeitLoss')::numeric, 0)
           when h_player is null and a_player is null then coalesce((m.scoring->>'unplayed')::numeric, 0) end);
    v_count := v_count + 1;
  end loop;
  update public.club_match_rounds set status = case when status = 'scheduled' then 'in_progress' else status end where id = v_round;
  if m.status in ('confirmed','lineups','ready') then
    update public.club_matches set status = 'in_progress', updated_at = now() where id = p_match;
  end if;
  perform private.club_log(p_match, null, 'pairings.generate', jsonb_build_object('round', p_round, 'boards', v_count));
  return v_count;
end $$;

create function public.club_record_result(p_board bigint, p_result text, p_note text default null, p_performance int default null)
returns void language plpgsql security definer set search_path = public as $$
declare b public.club_boards; m public.club_matches; v_home numeric; v_away numeric; r public.club_match_rounds;
begin
  select * into b from public.club_boards where id = p_board;
  if not found then perform private.fail('Échiquier introuvable.', 'introuvable'); end if;
  select * into m from public.club_matches where id = b.match_id;
  select * into r from public.club_match_rounds where id = b.round_id;
  if r.status = 'validated' or m.status in ('validated','completed','cancelled') then
    perform private.fail('Les résultats sont validés : modification impossible.', 'conflit');
  end if;
  if not private.can_manage_match(b.match_id) then perform private.fail('Seul l''organisateur, l''arbitre ou un responsable peut saisir un résultat.', 'interdit'); end if;
  if p_result not in ('1-0','0-1','1/2-1/2','forfait_blanc','forfait_noir','non_jouee') then
    perform private.fail('Résultat invalide.', 'invalide');
  end if;
  v_home := (private.club_board_points(p_result, m.scoring)->>'home')::numeric;
  v_away := (private.club_board_points(p_result, m.scoring)->>'away')::numeric;
  update public.club_boards
    set result = p_result, home_points = v_home, away_points = v_away,
        note = p_note, performance = p_performance,
        recorded_by = auth.uid(), recorded_at = now(), updated_at = now()
    where id = p_board;
  perform private.club_log(b.match_id, null, 'result.record',
    jsonb_build_object('board', b.board_number, 'round', r.round_number, 'result', p_result, 'previous', b.result, 'note', p_note));
  perform private.audit(private.current_actor(), 'club_board.result', 'club_board', p_board::text,
                         coalesce(p_note, 'saisie'), jsonb_build_object('result', b.result),
                         jsonb_build_object('result', p_result, 'home_points', v_home, 'away_points', v_away));
end $$;

create function public.club_validate_round(p_round bigint)
returns void language plpgsql security definer set search_path = public as $$
declare r public.club_match_rounds; m public.club_matches; v_played int; v_total int;
begin
  select * into r from public.club_match_rounds where id = p_round;
  if not found then perform private.fail('Manche introuvable.', 'introuvable'); end if;
  select * into m from public.club_matches where id = r.match_id;
  if not private.can_manage_match(r.match_id) then perform private.fail('Validation réservée aux gestionnaires.', 'interdit'); end if;
  select count(*) filter (where result is not null), count(*) into v_played, v_total
    from public.club_boards where round_id = p_round;
  if v_total = 0 or v_played < v_total then perform private.fail('Tous les échiquiers doivent avoir un résultat.', 'conflit'); end if;
  update public.club_match_rounds set status = 'validated', validated_by = auth.uid(), validated_at = now() where id = p_round;
  update public.club_boards set validated_at = now() where round_id = p_round;
  perform private.club_log(r.match_id, null, 'round.validate', jsonb_build_object('round', r.round_number));
end $$;

create function public.club_finalize_match(p_match bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m public.club_matches; v_home numeric; v_away numeric; v_unvalidated int; v_winner text;
begin
  select * into m from public.club_matches where id = p_match;
  if not found then perform private.fail('Rencontre introuvable.', 'introuvable'); end if;
  if not private.can_manage_match(p_match) then perform private.fail('Validation réservée aux gestionnaires.', 'interdit'); end if;
  select count(*) into v_unvalidated from public.club_match_rounds
    where match_id = p_match and status <> 'validated';
  if v_unvalidated > 0 then perform private.fail('Toutes les manches doivent être validées avant la clôture.', 'conflit'); end if;
  select coalesce(sum(home_points), 0), coalesce(sum(away_points), 0) into v_home, v_away
    from public.club_boards where match_id = p_match;
  v_winner := case when v_home > v_away then 'home' when v_home < v_away then 'away' else 'draw' end;
  update public.club_matches set status = 'validated', updated_at = now() where id = p_match;
  perform private.club_log(p_match, null, 'match.finalize',
    jsonb_build_object('home_score', v_home, 'away_score', v_away, 'winner', v_winner));
  perform private.audit(private.current_actor(), 'club_match.finalize', 'club_match', p_match::text, null, null,
                         jsonb_build_object('home_score', v_home, 'away_score', v_away, 'winner', v_winner));
  return jsonb_build_object('home_score', v_home, 'away_score', v_away, 'winner', v_winner,
                            'home_points', case v_winner when 'home' then coalesce((m.match_points->>'win')::numeric, 2)
                                                           when 'draw' then coalesce((m.match_points->>'draw')::numeric, 1) else coalesce((m.match_points->>'loss')::numeric, 0) end,
                            'away_points', case v_winner when 'away' then coalesce((m.match_points->>'win')::numeric, 2)
                                                           when 'draw' then coalesce((m.match_points->>'draw')::numeric, 1) else coalesce((m.match_points->>'loss')::numeric, 0) end);
end $$;

-- ------------------------------------------------------------------ RLS
alter table public.clubs enable row level security;
alter table public.club_members enable row level security;
alter table public.club_matches enable row level security;
alter table public.club_match_rounds enable row level security;
alter table public.club_lineups enable row level security;
alter table public.club_boards enable row level security;
alter table public.club_audit_logs enable row level security;

create policy clubs_read on public.clubs for select to anon, authenticated using (true);
create policy club_members_read on public.club_members for select to anon, authenticated using (true);
create policy club_matches_read on public.club_matches for select to anon, authenticated using (true);
create policy club_rounds_read on public.club_match_rounds for select to anon, authenticated using (true);
create policy club_lineups_read on public.club_lineups for select to anon, authenticated using (true);
create policy club_boards_read on public.club_boards for select to anon, authenticated using (true);
create policy club_audit_read on public.club_audit_logs for select to authenticated
  using (public.is_admin() or private.can_manage_match(match_id) or private.is_club_manager(club_id));

grant select on public.clubs, public.club_members, public.club_matches, public.club_match_rounds,
  public.club_lineups, public.club_boards to anon, authenticated;
grant select on public.club_match_overview, public.club_match_standings, public.club_player_standings to anon, authenticated;
grant select on public.club_audit_logs to authenticated;
grant execute on function
  public.club_create(text, text, text, text),
  public.club_add_member(bigint, uuid, text),
  public.club_set_member_role(bigint, uuid, text),
  public.club_remove_member(bigint, uuid),
  public.club_set_availability(bigint, boolean),
  public.club_match_create(bigint, bigint, timestamptz, text, int, int, int, int, text, text, uuid, text, jsonb, jsonb),
  public.club_match_confirm(bigint),
  public.club_match_transition(bigint, text),
  public.club_lineup_set(bigint, bigint, jsonb),
  public.club_generate_pairings(bigint, int),
  public.club_record_result(bigint, text, text, int),
  public.club_validate_round(bigint),
  public.club_finalize_match(bigint)
to authenticated;
