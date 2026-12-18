-- Durcissement issu des contrôles Supabase (Advisors) : chemin de recherche fixé, index de clés étrangères,
-- évaluation unique de auth.uid() dans les politiques, politiques d'écriture séparées par action.

-- 1. Chemin de recherche fixé sur toutes les fonctions qui n'en ont pas.
do $$
declare r record;
begin
  for r in select p.oid::regprocedure as sig
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname in ('public', 'private') and p.prokind = 'f' and p.proconfig is null loop
    execute format('alter function %s set search_path = public, pg_temp', r.sig);
  end loop;
end $$;

-- 2. Index sur les clés étrangères utilisées en jointure ou en suppression en cascade.
create index if not exists idx_anomalies_player on public.anomalies (player_id);
create index if not exists idx_awards_player on public.monthly_awards (player_id);
create index if not exists idx_news_author on public.news (author_id);
create index if not exists idx_registrations_player on public.registrations (player_id);
create index if not exists idx_jobs_account on public.sync_jobs (account_id);
create index if not exists idx_jobs_player on public.sync_jobs (player_id);
create index if not exists idx_jobs_tournament on public.sync_jobs (tournament_id);
create index if not exists idx_team_player on public.team_members (player_id);
create index if not exists idx_tg_white on public.tournament_games (white_player_id);
create index if not exists idx_tg_black on public.tournament_games (black_player_id);
create index if not exists idx_standings_player on public.tournament_standings (player_id);

-- 3. auth.uid() évalué une seule fois par requête.
drop policy players_read on public.players;
create policy players_read on public.players for select to anon, authenticated
  using ((is_public and status <> 'inactive') or user_id = (select auth.uid()) or public.is_admin());
drop policy players_update on public.players;
create policy players_update on public.players for update to authenticated
  using (user_id = (select auth.uid()) or public.is_admin()) with check (user_id = (select auth.uid()) or public.is_admin());

-- 4. Une politique permissive par rôle et par action : « for all » remplacé par insert / update / delete.
do $$
declare x record;
begin
  for x in select * from (values
      ('about_sections', 'about_write'), ('galleries', 'galleries_write'), ('news', 'news_write'), ('photos', 'photos_write'),
      ('seasons', 'seasons_write'), ('site_settings', 'site_settings_write'), ('sponsors', 'sponsors_write'),
      ('team_members', 'team_write'), ('tournament_standings', 'standings_write')) v(tbl, pol) loop
    execute format('drop policy %I on public.%I', x.pol, x.tbl);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.is_admin())', x.tbl || '_insert', x.tbl);
    execute format('create policy %I on public.%I for update to authenticated using (public.is_admin()) with check (public.is_admin())', x.tbl || '_update', x.tbl);
    execute format('create policy %I on public.%I for delete to authenticated using (public.is_admin())', x.tbl || '_delete', x.tbl);
  end loop;
end $$;
