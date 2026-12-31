-- Association Lichess confirmée, progression pédagogique, exercices vérifiés et analyses privées.
-- Les jetons OAuth restent dans le navigateur; aucun jeton Lichess n’est stocké en base.

create or replace function public.account_link_oauth(p_player uuid, p_username text, p_uid text)
returns jsonb language plpgsql security definer set search_path = public, private as $$
declare
  v_username text := btrim(coalesce(p_username, ''));
  v_uid text := btrim(coalesce(p_uid, ''));
  v_id bigint;
begin
  if auth.role() <> 'service_role' then perform private.fail('Association OAuth réservée au service joueur.', 'interdit'); end if;
  if v_username !~ '^[A-Za-z0-9_-]{2,30}$' or v_uid !~ '^[A-Za-z0-9_-]{2,30}$' then
    perform private.fail('Profil Lichess invalide.', 'donnees_invalides');
  end if;
  if not exists (select 1 from public.players where id = p_player and status <> 'suspended') then
    perform private.fail('Profil PolyChess introuvable ou suspendu.', 'introuvable');
  end if;
  if exists (select 1 from public.external_accounts where platform='lichess' and external_uid=v_uid and status='verified' and player_id<>p_player) then
    perform private.fail('Ce compte Lichess est déjà associé à un autre membre.', 'conflit');
  end if;
  select id into v_id from public.external_accounts
    where player_id=p_player and platform='lichess' and status in ('pending','verified')
    order by id desc limit 1 for update;
  if v_id is null then
    insert into public.external_accounts (player_id,platform,username,username_lower,external_uid,status,verified_at,last_checked_at)
    values (p_player,'lichess',v_username,lower(v_username),v_uid,'verified',now(),now()) returning id into v_id;
  else
    update public.external_accounts set username=v_username,username_lower=lower(v_username),external_uid=v_uid,
      status='verified',verification_code=null,verified_at=coalesce(verified_at,now()),last_checked_at=now(),last_error=null
      where id=v_id;
  end if;
  return jsonb_build_object('accountId',v_id,'username',v_username,'verified',true);
end $$;
revoke all on function public.account_link_oauth(uuid,text,text) from public, anon, authenticated;
grant execute on function public.account_link_oauth(uuid,text,text) to service_role;

create unique index if not exists uq_lichess_verified_uid
  on public.external_accounts(external_uid) where platform='lichess' and status='verified' and external_uid is not null;

alter table public.exercise_attempts add column if not exists is_complete boolean not null default false;

create table public.learning_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  xp bigint not null default 0 check (xp >= 0),
  learning_level integer not null default 1 check (learning_level between 1 and 100),
  training_streak integer not null default 0 check (training_streak >= 0),
  last_training_date date,
  updated_at timestamptz not null default now()
);

create table public.learning_badges (
  code text primary key check (code ~ '^[a-z0-9_]+$'),
  name text not null,
  description text not null,
  icon text not null default '♟',
  created_at timestamptz not null default now()
);
create table public.learning_user_badges (
  user_id uuid not null references auth.users(id) on delete cascade,
  badge_code text not null references public.learning_badges(code) on delete cascade,
  earned_at timestamptz not null default now(),
  primary key(user_id,badge_code)
);
create table public.learning_lesson_completions (
  user_id uuid not null references auth.users(id) on delete cascade,
  lesson_id uuid not null references public.lessons(id) on delete cascade,
  completed_at timestamptz not null default now(),
  primary key(user_id,lesson_id)
);

insert into public.learning_badges(code,name,description,icon) values
 ('first_exercise','Premier exercice','Résoudre un exercice pédagogique.','♟'),
 ('ten_exercises','Tacticien régulier','Résoudre dix exercices pédagogiques.','♞'),
 ('seven_day_streak','Semaine assidue','S’entraîner sept jours de suite.','🔥'),
 ('one_hundred_xp','Cent XP','Cumuler cent points pédagogiques.','✦')
on conflict(code) do nothing;

create or replace function private.award_learning_xp(p_user uuid,p_amount integer)
returns bigint language plpgsql security definer set search_path=public,private as $$
declare v_today date := current_date; v_streak integer; v_xp bigint;
begin
  insert into public.learning_profiles(user_id) values(p_user) on conflict(user_id) do nothing;
  update public.learning_profiles set
    xp=xp+greatest(0,p_amount),
    learning_level=least(100,1+floor(sqrt((xp+greatest(0,p_amount))::numeric/100))::integer),
    training_streak=case when last_training_date=v_today then training_streak when last_training_date=v_today-1 then training_streak+1 else 1 end,
    last_training_date=v_today,updated_at=now()
    where user_id=p_user returning xp,training_streak into v_xp,v_streak;
  if v_streak>=7 then insert into public.learning_user_badges(user_id,badge_code) values(p_user,'seven_day_streak') on conflict do nothing; end if;
  if v_xp>=100 then insert into public.learning_user_badges(user_id,badge_code) values(p_user,'one_hundred_xp') on conflict do nothing; end if;
  return v_xp;
end $$;
revoke all on function private.award_learning_xp(uuid,integer) from public,anon,authenticated;

create or replace function public.complete_learning_lesson(p_lesson uuid)
returns jsonb language plpgsql security definer set search_path=public,private as $$
declare v_user uuid:=auth.uid(); v_path uuid; v_inserted integer; v_xp bigint;
begin
  if v_user is null then perform private.fail('Connectez-vous pour enregistrer votre progression.','non_authentifie'); end if;
  select l.learning_path_id into v_path from public.lessons l join public.learning_paths p on p.id=l.learning_path_id
    where l.id=p_lesson and l.is_published and p.is_published;
  if v_path is null then perform private.fail('Leçon publiée introuvable.','introuvable'); end if;
  insert into public.learning_lesson_completions(user_id,lesson_id) values(v_user,p_lesson) on conflict do nothing;
  get diagnostics v_inserted=row_count;
  insert into public.learning_progress(user_id,learning_path_id,last_lesson_id,completed_lessons,updated_at)
    values(v_user,v_path,p_lesson,case when v_inserted=1 then 1 else 0 end,now())
    on conflict(user_id,learning_path_id) do update set last_lesson_id=excluded.last_lesson_id,
      completed_lessons=learning_progress.completed_lessons+v_inserted,updated_at=now();
  v_xp:=private.award_learning_xp(v_user,case when v_inserted=1 then 10 else 0 end);
  return jsonb_build_object('completed',true,'newCompletion',v_inserted=1,'xp',v_xp);
end $$;
revoke all on function public.complete_learning_lesson(uuid) from public,anon;
grant execute on function public.complete_learning_lesson(uuid) to authenticated;

create or replace function public.submit_exercise_attempt(p_exercise uuid,p_move_uci text,p_attempt bigint default null)
returns jsonb language plpgsql security definer set search_path=public,private as $$
declare
  v_user uuid:=auth.uid(); v_solution text[]; v_moves text[]:='{}'; v_id bigint;
  v_index integer; v_reply text; v_correct boolean; v_solved boolean; v_xp integer:=0; v_total bigint;
begin
  if v_user is null then perform private.fail('Connectez-vous pour enregistrer une tentative.','non_authentifie'); end if;
  if lower(coalesce(p_move_uci,'')) !~ '^[a-h][1-8][a-h][1-8][qrbn]?$' then perform private.fail('Coup UCI invalide.','requete_invalide'); end if;
  select solution_uci into v_solution from public.exercises where id=p_exercise and is_published;
  if v_solution is null then perform private.fail('Exercice publié introuvable.','introuvable'); end if;
  if p_attempt is null then
    insert into public.exercise_attempts(exercise_id,user_id) values(p_exercise,v_user) returning id into v_id;
  else
    select id,attempted_moves into v_id,v_moves from public.exercise_attempts
      where id=p_attempt and exercise_id=p_exercise and user_id=v_user and not is_complete for update;
    if v_id is null then perform private.fail('Tentative terminée ou introuvable. Recommencez l’exercice.','introuvable'); end if;
  end if;
  v_index:=cardinality(v_moves)*2+1;
  v_correct:=lower(p_move_uci)=lower(v_solution[v_index]);
  if not v_correct then
    update public.exercise_attempts set attempted_moves=array_append(v_moves,lower(p_move_uci)),is_complete=true,solved=false where id=v_id;
    return jsonb_build_object('attemptId',v_id,'correct',false,'solved',false,'replyUci',null,'xp',0);
  end if;
  v_moves:=array_append(v_moves,lower(p_move_uci));
  v_reply:=v_solution[v_index+1];
  v_solved:=v_index+2>cardinality(v_solution);
  update public.exercise_attempts set attempted_moves=v_moves,is_complete=v_solved,solved=v_solved where id=v_id;
  if v_solved and not exists(select 1 from public.exercise_attempts where exercise_id=p_exercise and user_id=v_user and solved and id<>v_id) then v_xp:=20; end if;
  if v_xp>0 then
    v_total:=private.award_learning_xp(v_user,v_xp);
    insert into public.learning_user_badges(user_id,badge_code) values(v_user,'first_exercise') on conflict do nothing;
    if (select count(distinct exercise_id) from public.exercise_attempts where user_id=v_user and solved)>=10 then
      insert into public.learning_user_badges(user_id,badge_code) values(v_user,'ten_exercises') on conflict do nothing;
    end if;
  else
    v_total:=private.award_learning_xp(v_user,0);
  end if;
  return jsonb_build_object('attemptId',v_id,'correct',true,'solved',v_solved,'replyUci',v_reply,'xp',v_xp,'totalXp',coalesce(v_total,0));
end $$;
revoke all on function public.submit_exercise_attempt(uuid,text,bigint) from public,anon;
grant execute on function public.submit_exercise_attempt(uuid,text,bigint) to authenticated;

create table public.chess_analyses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'Analyse sans titre',
  source text not null default 'local' check(source in ('local','lichess','polyfun')),
  source_url text,
  pgn text not null default '',
  start_fen text not null,
  engine_version text not null,
  analysis jsonb not null default '[]'::jsonb check(jsonb_typeof(analysis)='array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index chess_analyses_user_date_idx on public.chess_analyses(user_id,created_at desc);
alter table public.chess_analyses enable row level security;
revoke all on public.chess_analyses from public,anon,authenticated;
grant select,insert,update,delete on public.chess_analyses to authenticated;
grant all on public.chess_analyses to service_role;
create policy chess_analyses_own on public.chess_analyses for all to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());

do $$ declare t text; begin
  foreach t in array array['learning_profiles','learning_user_badges','learning_lesson_completions'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
    execute format('grant all on public.%I to service_role',t);
  end loop;
end $$;
alter table public.learning_badges enable row level security;
revoke all on public.learning_badges from public,anon,authenticated;
grant select on public.learning_badges to anon,authenticated;
grant all on public.learning_badges to service_role;
create policy learning_badges_public on public.learning_badges for select to anon,authenticated using(true);
grant select on public.learning_profiles to authenticated;
grant select on public.learning_user_badges to authenticated;
grant select on public.learning_lesson_completions to authenticated;
create policy learning_profiles_own on public.learning_profiles for select to authenticated using(user_id=auth.uid());
create policy learning_badges_earned_own on public.learning_user_badges for select to authenticated using(user_id=auth.uid());
create policy learning_lesson_completions_own on public.learning_lesson_completions for select to authenticated using(user_id=auth.uid());
