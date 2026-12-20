-- =====================================================================================
-- PolyFun v1 : résultats officiels, crédits immuables et reconstruction du classement
-- Cette migration ne modifie ni les Elo externes ni internal_ratings.
-- =====================================================================================

alter table public.tournaments
  add column if not exists polyfun_tier text not null default 'ordinary'
    check (polyfun_tier in ('ordinary','major','championship')),
  add column if not exists polyfun_multiplier numeric(4,2) not null default 1
    check (polyfun_multiplier in (1, 1.5, 2)),
  add column if not exists polyfun_locked_at timestamptz;

create or replace function private.polyfun_tier_multiplier(p_tier text)
returns numeric language sql immutable as $$
  select case p_tier when 'ordinary' then 1 when 'major' then 1.5 when 'championship' then 2 else null end
$$;

create or replace function private.polyfun_lock_guard() returns trigger language plpgsql as $$
begin
  if old.polyfun_locked_at is not null and (
    new.polyfun_tier is distinct from old.polyfun_tier
    or new.polyfun_multiplier is distinct from old.polyfun_multiplier
  ) then
    perform private.fail('La catégorie PolyFun est verrouillée après validation des résultats.', 'conflit');
  end if;
  if new.polyfun_multiplier is distinct from private.polyfun_tier_multiplier(new.polyfun_tier) then
    perform private.fail('Le coefficient PolyFun ne correspond pas à la catégorie.', 'requete_invalide');
  end if;
  return new;
end $$;
create trigger tournaments_polyfun_lock_guard before insert or update on public.tournaments
  for each row execute function private.polyfun_lock_guard();

create table public.polyfun_tournament_participants (
  id bigint generated always as identity primary key,
  tournament_id bigint not null references public.tournaments(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  lichess_username text,
  played_games integer not null check (played_games > 0),
  final_rank integer not null check (final_rank > 0),
  tie_size integer not null default 1 check (tie_size > 0),
  detected_at timestamptz not null default now(),
  unique (tournament_id, player_id)
);

create table public.polyfun_results (
  id bigint generated always as identity primary key,
  tournament_id bigint not null references public.tournaments(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  participant_id bigint not null references public.polyfun_tournament_participants(id) on delete restrict,
  final_rank integer not null check (final_rank > 0),
  base_points numeric(10,2) not null check (base_points >= 0),
  multiplier numeric(4,2) not null check (multiplier in (1, 1.5, 2)),
  points numeric(10,2) not null check (points >= 0),
  validation_status text not null check (validation_status in ('preview','validated','reversed')),
  source_url text not null,
  awarded_at timestamptz not null default now(),
  unique (tournament_id, player_id)
);

create table public.polyfun_transactions (
  id bigint generated always as identity primary key,
  player_id uuid not null references public.players(id) on delete cascade,
  tournament_id bigint not null references public.tournaments(id) on delete cascade,
  result_id bigint references public.polyfun_results(id) on delete restrict,
  transaction_type text not null check (transaction_type in ('credit','reversal','adjustment')),
  points numeric(10,2) not null check (points <> 0),
  reason text,
  source_url text not null,
  created_at timestamptz not null default now(),
  created_by text not null default 'système',
  unique (tournament_id, player_id, transaction_type, result_id)
);
create index polyfun_transactions_player on public.polyfun_transactions (player_id, created_at desc);
create index polyfun_transactions_tournament on public.polyfun_transactions (tournament_id);

create table public.polyfun_ranking_snapshots (
  id bigint generated always as identity primary key,
  snapshot_key text not null,
  scope text not null check (scope in ('general','bullet','blitz','rapid','monthly','season')),
  season_id bigint references public.seasons(id) on delete set null,
  month text check (month is null or month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  player_id uuid not null references public.players(id) on delete cascade,
  position integer not null check (position > 0),
  points numeric(10,2) not null,
  captured_at timestamptz not null default now(),
  unique (snapshot_key, player_id)
);

create table public.mvp_monthly_results (
  id bigint generated always as identity primary key,
  month text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  category text not null check (category in ('bullet','blitz','rapid','general')),
  player_id uuid not null references public.players(id) on delete cascade,
  score numeric(10,2) not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (month, category, player_id)
);

-- Récompense de base : interpolation pour N < 10, barème officiel sinon.
create or replace function private.polyfun_base_reward(p_rank integer, p_active integer)
returns numeric language plpgsql immutable as $$
begin
  if p_rank < 1 or p_active < 1 or p_rank > p_active then return 0; end if;
  if p_active = 1 then return 10; end if;
  if p_active < 10 then return round(10 + 90.0 * (p_active - p_rank) / (p_active - 1)); end if;
  return case when p_rank = 1 then 100 when p_rank = 2 then 80 when p_rank = 3 then 65
    when p_rank = 4 then 50 when p_rank = 5 then 40 when p_rank between 6 and 10 then 25 else 10 end;
end $$;

create or replace function private.polyfun_tied_reward(p_rank integer, p_tie_size integer, p_active integer)
returns numeric language sql immutable as $$
  select avg(private.polyfun_base_reward(p_rank + n, p_active))
    from generate_series(0, greatest(1, p_tie_size) - 1) n
$$;

-- Appelé par le trigger différé après finalisation : tout le classement officiel est alors visible.
create or replace function private.credit_polyfun_tournament(p_tournament bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments; r record; v_active integer; v_source text; v_count integer := 0;
  v_participant bigint; v_base numeric; v_points numeric;
begin
  select * into t from public.tournaments where id = p_tournament for update;
  if not found or t.status <> 'completed' or t.status = 'cancelled' then
    return jsonb_build_object('skipped', true, 'reason', 'tournoi non définitif');
  end if;
  if t.polyfun_locked_at is not null then
    return jsonb_build_object('skipped', true, 'reason', 'déjà crédité');
  end if;
  if t.external_url is null then
    return jsonb_build_object('skipped', true, 'reason', 'source officielle absente');
  end if;
  v_source := coalesce(t.external_url, 'source officielle');

  with played as (
    select x.player_id, count(*)::integer as played_games
      from (
        select white_player_id as player_id from public.tournament_games where tournament_id = p_tournament and status = 'confirmed'
        union all
        select black_player_id from public.tournament_games where tournament_id = p_tournament and status = 'confirmed'
      ) x where x.player_id is not null group by x.player_id
  ) select count(*) into v_active from played;
  if v_active < 1 then return jsonb_build_object('skipped', true, 'reason', 'aucun participant actif'); end if;

  for r in
    with played as (
      select x.player_id, count(*)::integer as played_games
        from (select white_player_id as player_id from public.tournament_games where tournament_id = p_tournament and status = 'confirmed'
              union all select black_player_id from public.tournament_games where tournament_id = p_tournament and status = 'confirmed') x
       where x.player_id is not null group by x.player_id
    ), official as (
      select s.player_id, s.username, s.rank,
             count(*) over (partition by s.rank)::integer as tie_size
        from public.tournament_standings s
       where s.tournament_id = p_tournament and s.rank is not null
         and s.source in ('lichess','chesscom','calculé')
    )
    select p.player_id, p.played_games, o.username, o.rank, o.tie_size
      from played p join official o on o.player_id = p.player_id
     order by o.rank, p.player_id
  loop
    insert into public.polyfun_tournament_participants (tournament_id, player_id, lichess_username, played_games, final_rank, tie_size)
    values (p_tournament, r.player_id, r.username, r.played_games, r.rank, greatest(1, r.tie_size))
    on conflict (tournament_id, player_id) do update set played_games = excluded.played_games, final_rank = excluded.final_rank, tie_size = excluded.tie_size
    returning id into v_participant;
    v_base := private.polyfun_tied_reward(r.rank, greatest(1, r.tie_size), v_active);
    v_points := round(v_base * t.polyfun_multiplier, 2);
    insert into public.polyfun_results (tournament_id, player_id, participant_id, final_rank, base_points, multiplier, points, validation_status, source_url)
    values (p_tournament, r.player_id, v_participant, r.rank, v_base, t.polyfun_multiplier, v_points, 'validated', v_source)
    on conflict (tournament_id, player_id) do nothing;
    insert into public.polyfun_transactions (player_id, tournament_id, result_id, transaction_type, points, reason, source_url)
    select pr.player_id, pr.tournament_id, pr.id, 'credit', pr.points, 'Crédit PolyFun officiel', pr.source_url
      from public.polyfun_results pr where pr.tournament_id = p_tournament and pr.player_id = r.player_id
    on conflict do nothing;
    v_count := v_count + 1;
  end loop;
  update public.tournaments set polyfun_locked_at = now() where id = p_tournament;
  perform private.audit('système', 'polyfun.credit', 'tournament', p_tournament::text, 'Crédit transactionnel idempotent', null,
    jsonb_build_object('participants', v_count, 'active', v_active, 'multiplier', t.polyfun_multiplier));
  return jsonb_build_object('credited', v_count, 'active', v_active);
end $$;

create or replace function public.polyfun_credit_tournament(p_tournament bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform private.require_admin();
  return private.credit_polyfun_tournament(p_tournament);
end $$;

create or replace function private.polyfun_credit_trigger() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform private.credit_polyfun_tournament(new.id);
  return new;
end $$;

-- Le trigger différé attend la fin de la transaction de finalisation, après le calcul des standings.
create constraint trigger tournaments_polyfun_credit
  after update of status on public.tournaments
  deferrable initially deferred
  for each row when (new.status = 'completed' and old.status is distinct from new.status)
  execute function private.polyfun_credit_trigger();

-- Classement public reconstruit depuis les transactions validées, jamais depuis un total modifiable.
create or replace function public.polyfun_rankings(p_scope text default 'general', p_category text default null,
                                                   p_month text default null, p_season bigint default null, p_limit integer default 100)
returns table(rank_position bigint, player_id uuid, name text, photo text, lichess_username text, points numeric,
              tournaments bigint, podiums bigint, victories bigint, average_points numeric)
language sql stable security definer set search_path = public as $$
  with credits as (
    select tx.player_id, tx.tournament_id, tx.points, t.category, t.completed_at
      from public.polyfun_transactions tx join public.tournaments t on t.id = tx.tournament_id
     where tx.transaction_type = 'credit'
       and ((p_scope = 'monthly' and tx.created_at >= (coalesce(p_month, to_char(now() at time zone 'UTC','YYYY-MM')) || '-01')::date
             and tx.created_at < ((coalesce(p_month, to_char(now() at time zone 'UTC','YYYY-MM')) || '-01')::date + interval '1 month'))
            or (p_scope <> 'monthly' and (p_season is null or exists (select 1 from public.seasons s where s.id = p_season and t.starts_at >= s.starts_at and t.starts_at < s.ends_at))))
       and (p_category is null or t.category = p_category)
  ), totals as (
    select c.player_id, sum(c.points) points, count(distinct c.tournament_id) tournaments,
           count(*) filter (where pr.final_rank <= 3) podiums, count(*) filter (where pr.final_rank = 1) victories,
           avg(c.points) average_points
      from credits c join public.polyfun_results pr on pr.tournament_id = c.tournament_id and pr.player_id = c.player_id and pr.validation_status = 'validated'
     group by c.player_id
  )
  select row_number() over (order by x.points desc, x.victories desc, x.player_id), x.player_id, p.display_name, p.photo,
         coalesce(max(pr.lichess_username), max(ea.username)), x.points, x.tournaments, x.podiums, x.victories, round(x.average_points, 2)
    from totals x join public.players p on p.id = x.player_id and p.is_public and p.status <> 'inactive'
    left join public.polyfun_tournament_participants pr on pr.player_id = x.player_id
    left join public.external_accounts ea on ea.player_id = x.player_id and ea.platform = 'lichess' and ea.status <> 'revoked'
   group by x.player_id, p.display_name, p.photo, x.points, x.tournaments, x.podiums, x.victories, x.average_points
   order by 1 limit greatest(1, least(coalesce(p_limit, 100), 500))
$$;

grant execute on function public.polyfun_rankings(text,text,text,bigint,integer) to anon, authenticated;
grant execute on function public.polyfun_credit_tournament(bigint) to authenticated;
