-- Visibilité PolyFun : résultats validés publics, journal et corrections réservés aux administrateurs.
alter table public.polyfun_tournament_participants enable row level security;
alter table public.polyfun_results enable row level security;
alter table public.polyfun_transactions enable row level security;
alter table public.polyfun_ranking_snapshots enable row level security;
alter table public.mvp_monthly_results enable row level security;

create policy polyfun_participants_read on public.polyfun_tournament_participants
  for select to anon, authenticated using (exists (select 1 from public.tournaments t where t.id = tournament_id and t.status = 'completed'));
create policy polyfun_results_read on public.polyfun_results
  for select to anon, authenticated using (validation_status = 'validated' and exists (select 1 from public.tournaments t where t.id = tournament_id and t.status = 'completed'));
create policy polyfun_snapshots_read on public.polyfun_ranking_snapshots
  for select to anon, authenticated using (true);
create policy polyfun_mvp_read on public.mvp_monthly_results
  for select to anon, authenticated using (true);

create policy polyfun_participants_admin on public.polyfun_tournament_participants
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy polyfun_results_admin on public.polyfun_results
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy polyfun_transactions_admin on public.polyfun_transactions
  for select to authenticated using (public.is_admin());
create policy polyfun_snapshots_admin on public.polyfun_ranking_snapshots
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy polyfun_mvp_admin on public.mvp_monthly_results
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

grant select on public.polyfun_tournament_participants, public.polyfun_results, public.polyfun_ranking_snapshots, public.mvp_monthly_results to anon, authenticated;
grant select on public.polyfun_transactions to authenticated;
grant insert, update, delete on public.polyfun_tournament_participants, public.polyfun_results, public.polyfun_ranking_snapshots, public.mvp_monthly_results to authenticated;
