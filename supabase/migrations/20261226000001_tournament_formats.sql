-- Formats de tournois en présentiel et conservation des appariements générés.
alter table public.tournaments drop constraint if exists tournaments_format_check;
alter table public.tournaments add constraint tournaments_format_check
  check (format in ('arena','swiss','round_robin','knockout','double_elimination','other'));

alter table public.tournament_standings add column if not exists buchholz double precision not null default 0;
alter table public.tournament_standings add column if not exists played_games integer not null default 0;

create table public.tournament_pairings (
  id bigint generated always as identity primary key,
  tournament_id bigint not null references public.tournaments(id) on delete cascade,
  round integer not null check (round > 0),
  board integer not null check (board > 0),
  phase text not null default 'main' check (phase in ('main','winners','losers','final')),
  white_player_id uuid not null references public.players(id) on delete restrict,
  black_player_id uuid references public.players(id) on delete restrict,
  white_name text not null,
  black_name text not null,
  result text not null default '*' check (result in ('1-0','0-1','1/2-1/2','*')),
  status text not null default 'pending' check (status in ('pending','confirmed','bye')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tournament_pairings_distinct_players check (black_player_id is null or black_player_id <> white_player_id),
  unique (tournament_id, round, phase, board)
);
create index idx_tournament_pairings_tournament on public.tournament_pairings(tournament_id, round, board);

alter table public.tournament_pairings enable row level security;
create policy tournament_pairings_read on public.tournament_pairings for select to anon, authenticated
  using (public.is_admin() or exists (select 1 from public.tournaments t where t.id = tournament_id and t.status <> 'draft'));
create policy tournament_pairings_admin on public.tournament_pairings for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
grant select on public.tournament_pairings to anon;
grant select, insert, update, delete on public.tournament_pairings to authenticated;
grant usage, select on sequence public.tournament_pairings_id_seq to authenticated;

comment on table public.tournament_pairings is 'Appariements des formats locaux PolyChess ; les résultats sont validés par un administrateur.';

-- Les tournois locaux utilisent le même crédit PolyFun transactionnel que les tournois externes.
-- La source est l'URL publique du tournoi PolyChess ; aucun Elo n'est modifié.
create or replace function private.credit_polyfun_tournament(p_tournament bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments; r record; v_active integer; v_source text; v_count integer := 0;
  v_participant bigint; v_base numeric; v_points numeric;
begin
  select * into t from public.tournaments where id = p_tournament for update;
  if not found or t.status <> 'completed' then
    return jsonb_build_object('skipped', true, 'reason', 'tournoi non définitif');
  end if;
  if t.polyfun_locked_at is not null then
    return jsonb_build_object('skipped', true, 'reason', 'déjà crédité');
  end if;
  if t.external_url is null and t.venue <> 'in_person' then
    return jsonb_build_object('skipped', true, 'reason', 'source officielle absente');
  end if;
  v_source := coalesce(t.external_url, 'https://polychess-one.vercel.app/#/tournois/' || t.slug);

  with played as (
    select x.player_id, count(*)::integer as played_games
      from (
        select white_player_id as player_id from public.tournament_games where tournament_id = p_tournament and status = 'confirmed'
        union all
        select black_player_id from public.tournament_games where tournament_id = p_tournament and status = 'confirmed'
        union all
        select white_player_id from public.tournament_pairings where tournament_id = p_tournament and status = 'confirmed' and black_player_id is not null
        union all
        select black_player_id from public.tournament_pairings where tournament_id = p_tournament and status = 'confirmed' and black_player_id is not null
      ) x where x.player_id is not null group by x.player_id
  ) select count(*) into v_active from played;
  if v_active < 1 then return jsonb_build_object('skipped', true, 'reason', 'aucun participant actif'); end if;

  for r in
    with played as (
      select x.player_id, count(*)::integer as played_games
        from (
          select white_player_id as player_id from public.tournament_games where tournament_id = p_tournament and status = 'confirmed'
          union all
          select black_player_id from public.tournament_games where tournament_id = p_tournament and status = 'confirmed'
          union all
          select white_player_id from public.tournament_pairings where tournament_id = p_tournament and status = 'confirmed' and black_player_id is not null
          union all
          select black_player_id from public.tournament_pairings where tournament_id = p_tournament and status = 'confirmed' and black_player_id is not null
        ) x where x.player_id is not null group by x.player_id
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
