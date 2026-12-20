create or replace function public.ranking_movements(p_category text default 'blitz')
returns table(player_id uuid, previous_rank integer, history_available boolean)
language sql stable security definer set search_path = public as $$
  with eligible_categories as (
    select unnest(case when p_category = 'all' then array['bullet','blitz','rapid']::text[] else array[p_category]::text[] end) as category
  ), latest as (
    select distinct on (s.player_id, s.category)
           s.player_id, s.category, s.ref_rating
      from public.rating_snapshots s
      join eligible_categories c on c.category = s.category
     where s.captured_at < date_trunc('month', now())
     order by s.player_id, s.category, s.captured_at desc, s.id desc
  ), prior_scores as (
    select player_id, avg(ref_rating)::double precision as rating
      from latest group by player_id
  ), ranked as (
    select player_id, row_number() over (order by rating desc, player_id)::integer as previous_rank
      from prior_scores
  ), history as (
    select exists(select 1 from public.rating_snapshots s
      join eligible_categories c on c.category = s.category
      where s.captured_at < date_trunc('month', now())) as available
  )
  select p.id, r.previous_rank, h.available
    from public.players p
    left join ranked r on r.player_id = p.id
    cross join history h
   where p.is_public and p.status <> 'inactive' and not p.is_demo
$$;
grant execute on function public.ranking_movements(text) to anon, authenticated;