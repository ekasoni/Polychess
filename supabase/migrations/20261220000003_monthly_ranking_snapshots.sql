-- Archives mensuelles PolyChess. Les mois passés sont calculés exclusivement à partir
-- de relevés/événements horodatés antérieurs à la fin du mois; aucune cote actuelle n'est reportée.
create table public.monthly_ranking_snapshots (
  period_month date not null check (period_month = date_trunc('month', period_month)::date),
  scope text not null check (scope in ('reference','chesscom','lichess','competitif','progression','polyfun','mvp')),
  category text not null check (category in ('general','all','bullet','blitz','rapid')),
  rank_position integer not null check (rank_position > 0),
  player_id uuid not null references public.players(id) on delete cascade,
  player_name text not null,
  country text,
  photo text,
  rating double precision,
  chesscom_rating integer,
  lichess_rating integer,
  points double precision,
  gain double precision,
  games integer,
  source text,
  provisional boolean not null default false,
  stale boolean not null default false,
  award text not null default '',
  award_value double precision,
  award_details jsonb,
  as_of timestamptz not null,
  captured_at timestamptz not null default now(),
  primary key (period_month, scope, category, player_id, award)
);

alter table public.monthly_ranking_snapshots enable row level security;
revoke all on public.monthly_ranking_snapshots from public, anon, authenticated;

create function public.capture_monthly_ranking_snapshots(p_period_month date)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_month date := date_trunc('month', p_period_month)::date;
  v_start timestamptz;
  v_end timestamptz;
  v_category text;
  v_platform text;
  v_inserted integer := 0;
  v_count integer := 0;
begin
  if p_period_month is null or v_month >= date_trunc('month', now())::date then
    raise exception 'Le classement ne peut être archivé qu’après la fin du mois.' using errcode = '22023';
  end if;
  v_start := v_month::timestamp at time zone 'UTC';
  v_end := (v_month + interval '1 month')::timestamp at time zone 'UTC';

  -- Référence PolyChess : dernier snapshot réel de chaque joueur et cadence avant la fin du mois.
  foreach v_category in array array['bullet','blitz','rapid','all'] loop
    with latest as (
      select distinct on (s.player_id, s.category)
             s.player_id, s.category, s.ref_rating, s.source, s.provisional,
             s.chesscom_rating, s.lichess_rating, s.total_games, s.captured_at
        from public.rating_snapshots s
       where s.captured_at < v_end
         and (v_category = 'all' or s.category = v_category)
       order by s.player_id, s.category, s.captured_at desc, s.id desc
    ), combined as (
      select l.player_id, avg(l.ref_rating)::double precision as rating,
             case when bool_or(l.source = 'both') or count(distinct l.source) > 1 then 'multi' else min(l.source) end as source,
             bool_or(l.provisional) as provisional,
             bool_or(v_end - l.captured_at > make_interval(hours => public.setting_num('stale_after_hours',48)::int)) as stale,
             round(avg(l.chesscom_rating))::integer as chesscom_rating,
             round(avg(l.lichess_rating))::integer as lichess_rating,
             sum(coalesce(l.total_games,0))::integer as games
        from latest l group by l.player_id
    ), ranked as (
      select row_number() over (order by c.rating desc, p.display_name, p.id)::integer as position,
             c.player_id, p.display_name, p.country, p.photo, c.rating, c.source,
             c.provisional, c.stale, c.chesscom_rating, c.lichess_rating, c.games
        from combined c join public.players p on p.id = c.player_id
       where p.is_public and p.status <> 'inactive' and not p.is_demo
    )
    insert into public.monthly_ranking_snapshots
      (period_month,scope,category,rank_position,player_id,player_name,country,photo,rating,chesscom_rating,lichess_rating,games,source,provisional,stale,as_of)
    select v_month,'reference',v_category,position,player_id,display_name,country,photo,rating,chesscom_rating,lichess_rating,games,source,provisional,stale,v_end
      from ranked on conflict do nothing;
    get diagnostics v_count = row_count; v_inserted := v_inserted + v_count;
  end loop;

  -- Classements propres aux plateformes, à partir des relevés bruts réellement collectés.
  foreach v_platform in array array['chesscom','lichess'] loop
    foreach v_category in array array['bullet','blitz','rapid','all'] loop
      with latest as (
        select distinct on (r.player_id,r.category)
               r.player_id,r.category,r.rating,r.games,r.provisional,r.collected_at
          from public.external_ratings r
         where r.platform = v_platform and r.collected_at < v_end
           and (v_category = 'all' or r.category = v_category)
         order by r.player_id,r.category,r.collected_at desc,r.id desc
      ), combined as (
        select l.player_id,avg(l.rating)::double precision as rating,
               sum(coalesce(l.games,0))::integer as games,bool_or(l.provisional) as provisional,
               bool_or(v_end-l.collected_at > make_interval(hours => public.setting_num('stale_after_hours',48)::int)) as stale
          from latest l group by l.player_id
      ), ranked as (
        select row_number() over (order by c.rating desc,p.display_name,p.id)::integer as position,
               c.player_id,p.display_name,p.country,p.photo,c.rating,c.games,c.provisional,c.stale
          from combined c join public.players p on p.id=c.player_id
         where p.is_public and p.status <> 'inactive' and not p.is_demo
      )
      insert into public.monthly_ranking_snapshots
        (period_month,scope,category,rank_position,player_id,player_name,country,photo,rating,
         chesscom_rating,lichess_rating,games,source,provisional,stale,as_of)
      select v_month,v_platform,v_category,position,player_id,display_name,country,photo,rating,
             case when v_platform='chesscom' then round(rating)::integer end,
             case when v_platform='lichess' then round(rating)::integer end,
             games,v_platform,provisional,stale,v_end
        from ranked on conflict do nothing;
      get diagnostics v_count = row_count; v_inserted := v_inserted + v_count;
    end loop;
  end loop;

  -- Elo compétitif : dernier événement officiel confirmé jusqu'à la date de coupure.
  foreach v_category in array array['bullet','blitz','rapid','all'] loop
    with latest as (
      select distinct on (e.player_id,e.category) e.player_id,e.category,e.after_rating,e.played_at
        from public.internal_rating_events e
       where e.played_at < v_end and (v_category='all' or e.category=v_category)
       order by e.player_id,e.category,e.played_at desc,e.id desc
    ), combined as (
      select l.player_id,avg(l.after_rating)::double precision as rating,
             (select count(*)::integer from public.internal_rating_events n
               where n.player_id=l.player_id and n.played_at < v_end) as games
        from latest l group by l.player_id
    ), ranked as (
      select row_number() over (order by c.rating desc,p.display_name,p.id)::integer as position,
             p.id as player_id,p.display_name,p.country,p.photo,c.rating,c.games
        from combined c join public.players p on p.id=c.player_id
       where p.is_public and p.status <> 'inactive' and not p.is_demo
    )
    insert into public.monthly_ranking_snapshots
      (period_month,scope,category,rank_position,player_id,player_name,country,photo,rating,games,source,as_of)
    select v_month,'competitif',v_category,position,player_id,display_name,country,photo,rating,games,'Tournois PolyChess',v_end
      from ranked on conflict do nothing;
    get diagnostics v_count = row_count; v_inserted := v_inserted + v_count;
  end loop;

  -- Progression du mois : D/P/F et parties calculés par la fonction déjà utilisée pour les récompenses.
  foreach v_category in array array['bullet','blitz','rapid','all'] loop
    with combined as (
      select ps.player_id,avg(ps.final_rating)::double precision as rating,
             avg(ps.final_rating-ps.start_rating)::double precision as gain,
             sum(ps.games_delta)::integer as games
        from public.period_stats(v_start,v_end) ps
       where v_category='all' or ps.category=v_category
       group by ps.player_id
    ), ranked as (
      select row_number() over (order by c.gain desc,p.display_name,p.id)::integer as position,
             c.player_id,p.display_name,p.country,p.photo,c.rating,c.gain,c.games
        from combined c join public.players p on p.id=c.player_id
       where p.is_public and p.status <> 'inactive' and not p.is_demo
    )
    insert into public.monthly_ranking_snapshots
      (period_month,scope,category,rank_position,player_id,player_name,country,photo,rating,gain,games,source,as_of)
    select v_month,'progression',v_category,position,player_id,display_name,country,photo,rating,gain,games,'Progression sur snapshots réels',v_end
      from ranked on conflict do nothing;
    get diagnostics v_count = row_count; v_inserted := v_inserted + v_count;
  end loop;

  -- Points PolyFun : cumul des crédits de tournois validés connus à la date de coupure.
  foreach v_category in array array['general','bullet','blitz','rapid'] loop
    with totals as (
      select tx.player_id,sum(tx.points)::double precision as points,
             count(distinct tx.tournament_id)::integer as tournaments,
             count(*) filter (where pr.final_rank=1)::integer as victories
        from public.polyfun_transactions tx
        join public.polyfun_results pr on pr.tournament_id=tx.tournament_id and pr.player_id=tx.player_id and pr.validation_status='validated'
        join public.tournaments t on t.id=tx.tournament_id
       where tx.transaction_type='credit' and tx.created_at < v_end
         and (v_category='general' or t.category=v_category)
       group by tx.player_id
    ), ranked as (
      select row_number() over (order by x.points desc,x.victories desc,x.player_id)::integer as position,
             p.id as player_id,p.display_name,p.country,p.photo,x.points,x.tournaments
        from totals x join public.players p on p.id=x.player_id
       where p.is_public and p.status <> 'inactive' and not p.is_demo
    )
    insert into public.monthly_ranking_snapshots
      (period_month,scope,category,rank_position,player_id,player_name,country,photo,points,games,source,as_of)
    select v_month,'polyfun',v_category,position,player_id,display_name,country,photo,points,tournaments,'Crédits PolyFun validés',v_end
      from ranked on conflict do nothing;
    get diagnostics v_count = row_count; v_inserted := v_inserted + v_count;
  end loop;

  -- MVP : uniquement les résultats réellement calculés et enregistrés par le moteur existant.
  insert into public.monthly_ranking_snapshots
    (period_month,scope,category,rank_position,player_id,player_name,country,photo,award,award_value,award_details,as_of)
  select v_month,'mvp',a.category,1,p.id,p.display_name,p.country,p.photo,a.award,a.value,a.details,v_end
    from public.monthly_awards a join public.players p on p.id=a.player_id
   where a.month=to_char(v_month,'YYYY-MM') and a.award='mvp'
     and p.is_public and p.status <> 'inactive' and not p.is_demo
  on conflict do nothing;
  get diagnostics v_count = row_count; v_inserted := v_inserted + v_count;

  return v_inserted;
end $$;

create function public.monthly_ranking_archive(p_scope text, p_category text, p_month date)
returns table(period_month date,scope text,category text,rank_position integer,previous_rank integer,
              previous_rating double precision,previous_points double precision,
              player_id uuid,player_name text,country text,photo text,rating double precision,
              chesscom_rating integer,lichess_rating integer,points double precision,gain double precision,
              games integer,source text,provisional boolean,stale boolean,award text,
              award_value double precision,award_details jsonb,as_of timestamptz,captured_at timestamptz)
language sql stable security definer set search_path = public as $$
  select cur.period_month,cur.scope,cur.category,cur.rank_position,prev.rank_position,
         prev.rating,prev.points,
         cur.player_id,cur.player_name,cur.country,cur.photo,cur.rating,
         cur.chesscom_rating,cur.lichess_rating,cur.points,cur.gain,cur.games,
         cur.source,cur.provisional,cur.stale,cur.award,cur.award_value,cur.award_details,
         cur.as_of,cur.captured_at
    from public.monthly_ranking_snapshots cur
    left join public.monthly_ranking_snapshots prev
      on prev.period_month=(cur.period_month-interval '1 month')::date
     and prev.scope=cur.scope and prev.category=cur.category
     and prev.player_id=cur.player_id and prev.award=cur.award
   where cur.scope=p_scope and cur.category=p_category
     and cur.period_month=date_trunc('month',p_month)::date
     and cur.award=case when p_scope='mvp' then 'mvp' else '' end
   order by cur.rank_position
$$;

create function public.monthly_ranking_months(p_scope text, p_category text)
returns table(period_month date)
language sql stable security definer set search_path = public as $$
  select distinct s.period_month
    from public.monthly_ranking_snapshots s
   where s.scope=p_scope and s.category=p_category
     and s.award=case when p_scope='mvp' then 'mvp' else '' end
   order by s.period_month desc
$$;

revoke execute on function public.capture_monthly_ranking_snapshots(date) from public,anon,authenticated;
grant execute on function public.capture_monthly_ranking_snapshots(date) to service_role;
revoke execute on function public.monthly_ranking_archive(text,text,date) from public;
revoke execute on function public.monthly_ranking_months(text,text) from public;
grant execute on function public.monthly_ranking_archive(text,text,date) to anon,authenticated;
grant execute on function public.monthly_ranking_months(text,text) to anon,authenticated;
