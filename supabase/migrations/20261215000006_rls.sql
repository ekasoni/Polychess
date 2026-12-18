-- =====================================================================================
-- Sécurité : RLS sur toutes les tables, droits par colonne, droits sur les fonctions
-- Principe : lecture publique des données publiques ; écriture réservée aux administrateurs ;
-- les opérations sensibles passent par des fonctions SQL (security definer) ou des Edge Functions.
-- =====================================================================================

grant usage on schema private to anon, authenticated, service_role;

-- Schéma private : aucune fonction exécutable par les clients, sauf les petits utilitaires appelés
-- par des déclencheurs ou des politiques qui s'exécutent avec les droits de l'appelant.
-- Les fonctions publiques « security definer » appellent le reste avec les droits de leur propriétaire.
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.fail(text, text), private.current_actor(), private.slugify(text),
  private.round2(double precision), private.status_label(text), private.has_identity_anomaly(uuid) to anon, authenticated;

-- Point de départ : plus aucun droit implicite sur les tables ni sur les fonctions.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

alter table public.app_settings enable row level security;
alter table public.site_settings enable row level security;
alter table public.admins enable row level security;
alter table public.players enable row level security;
alter table public.player_private enable row level security;
alter table public.external_accounts enable row level security;
alter table public.external_ratings enable row level security;
alter table public.rating_snapshots enable row level security;
alter table public.external_games enable row level security;
alter table public.internal_ratings enable row level security;
alter table public.internal_rating_events enable row level security;
alter table public.seasons enable row level security;
alter table public.tournaments enable row level security;
alter table public.registrations enable row level security;
alter table public.tournament_standings enable row level security;
alter table public.tournament_games enable row level security;
alter table public.monthly_awards enable row level security;
alter table public.sync_jobs enable row level security;
alter table public.sync_logs enable row level security;
alter table public.anomalies enable row level security;
alter table public.notifications enable row level security;
alter table public.audit_logs enable row level security;
alter table public.news enable row level security;
alter table public.galleries enable row level security;
alter table public.photos enable row level security;
alter table public.sponsors enable row level security;
alter table public.team_members enable row level security;
alter table public.about_sections enable row level security;

-- ------------------------------------------------------------------ réglages
create policy app_settings_admin on public.app_settings for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.app_settings to authenticated;

create policy site_settings_read on public.site_settings for select to anon, authenticated using (true);
create policy site_settings_write on public.site_settings for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.site_settings to anon;
grant select, insert, update, delete on public.site_settings to authenticated;

create policy admins_admin on public.admins for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.admins to authenticated;

-- ------------------------------------------------------------------ joueurs
-- Colonnes publiques uniquement pour le public ; notif_prefs et user_id restent privés (fonction my_player()).
create policy players_read on public.players for select to anon, authenticated
  using ((is_public and status <> 'inactive') or user_id = auth.uid() or public.is_admin());
create policy players_insert on public.players for insert to authenticated with check (public.is_admin());
create policy players_update on public.players for update to authenticated
  using (user_id = auth.uid() or public.is_admin()) with check (user_id = auth.uid() or public.is_admin());
create policy players_delete on public.players for delete to authenticated using (public.is_admin());
grant select (id, first_name, last_name, display_name, country, photo, bio, category, status, is_public, is_demo, joined_at, created_at, last_synced_at)
  on public.players to anon;
grant select (id, user_id, first_name, last_name, display_name, country, photo, bio, category, status, is_public, is_demo, joined_at, created_at, last_synced_at)
  on public.players to authenticated;
grant insert, delete on public.players to authenticated;
grant update (first_name, last_name, display_name, country, photo, bio, category, status, is_public, is_demo, joined_at, notif_prefs, user_id)
  on public.players to authenticated;

create policy player_private_rw on public.player_private for all to authenticated
  using (public.is_admin() or player_id = public.current_player_id())
  with check (public.is_admin() or player_id = public.current_player_id());
grant select, insert, update, delete on public.player_private to authenticated;

-- ------------------------------------------------------------------ comptes externes : jamais le code de vérification ni l'identifiant externe
create policy accounts_read on public.external_accounts for select to anon, authenticated
  using (status <> 'revoked' and (public.player_visible(player_id) or player_id = public.current_player_id() or public.is_admin()));
grant select (id, player_id, platform, username, status, verified_at, last_checked_at) on public.external_accounts to anon, authenticated;

-- ------------------------------------------------------------------ Elo et récompenses : visibles si le joueur est public
create policy ext_ratings_read on public.external_ratings for select to anon, authenticated using (public.player_visible(player_id) or public.is_admin());
create policy snapshots_read on public.rating_snapshots for select to anon, authenticated using (public.player_visible(player_id) or public.is_admin());
create policy int_ratings_read on public.internal_ratings for select to anon, authenticated using (public.player_visible(player_id) or public.is_admin());
create policy int_events_read on public.internal_rating_events for select to anon, authenticated using (public.player_visible(player_id) or public.is_admin());
create policy awards_read on public.monthly_awards for select to anon, authenticated using (public.player_visible(player_id) or public.is_admin());
grant select on public.external_ratings, public.rating_snapshots, public.internal_ratings, public.internal_rating_events, public.monthly_awards to anon, authenticated;

create policy external_games_admin on public.external_games for select to authenticated using (public.is_admin());
grant select on public.external_games to authenticated;

-- ------------------------------------------------------------------ tournois
create policy seasons_read on public.seasons for select to anon, authenticated using (true);
create policy seasons_write on public.seasons for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.seasons to anon;
grant select, insert, update, delete on public.seasons to authenticated;

create policy tournaments_read on public.tournaments for select to anon, authenticated using (status <> 'draft' or public.is_admin());
create policy tournaments_insert on public.tournaments for insert to authenticated with check (public.is_admin());
create policy tournaments_update on public.tournaments for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy tournaments_delete on public.tournaments for delete to authenticated using (public.is_admin() and status in ('draft','cancelled'));
grant select on public.tournaments to anon;
grant select, insert, update, delete on public.tournaments to authenticated;

create policy registrations_read on public.registrations for select to anon, authenticated
  using (public.is_admin() or player_id = public.current_player_id()
         or (polyfun_status in ('registered','waitlist') and exists (select 1 from public.tournaments t where t.id = tournament_id and t.status <> 'draft')));
grant select on public.registrations to anon, authenticated;

create policy standings_read on public.tournament_standings for select to anon, authenticated
  using (public.is_admin() or exists (select 1 from public.tournaments t where t.id = tournament_id and t.status <> 'draft'));
create policy standings_write on public.tournament_standings for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.tournament_standings to anon;
grant select, insert, update, delete on public.tournament_standings to authenticated;

create policy games_read on public.tournament_games for select to anon, authenticated
  using (public.is_admin() or exists (select 1 from public.tournaments t where t.id = tournament_id and t.status <> 'draft'));
grant select on public.tournament_games to anon, authenticated;

-- ------------------------------------------------------------------ supervision : administrateurs uniquement
create policy jobs_admin on public.sync_jobs for select to authenticated using (public.is_admin());
create policy logs_admin on public.sync_logs for select to authenticated using (public.is_admin());
create policy anomalies_admin on public.anomalies for select to authenticated using (public.is_admin());
create policy audit_admin on public.audit_logs for select to authenticated using (public.is_admin());
grant select on public.sync_jobs, public.sync_logs, public.anomalies, public.audit_logs to authenticated;

create policy notifications_read on public.notifications for select to authenticated using (player_id = public.current_player_id() or public.is_admin());
create policy notifications_update on public.notifications for update to authenticated
  using (player_id = public.current_player_id()) with check (player_id = public.current_player_id());
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;

-- ------------------------------------------------------------------ site du club
create policy news_read on public.news for select to anon, authenticated using ((is_published and published_at <= now()) or public.is_admin());
create policy news_write on public.news for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.news to anon;
grant select, insert, update, delete on public.news to authenticated;

create policy galleries_read on public.galleries for select to anon, authenticated using (true);
create policy galleries_write on public.galleries for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy photos_read on public.photos for select to anon, authenticated using (true);
create policy photos_write on public.photos for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy sponsors_read on public.sponsors for select to anon, authenticated using (is_active or public.is_admin());
create policy sponsors_write on public.sponsors for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy team_read on public.team_members for select to anon, authenticated using (public.player_visible(player_id) or public.is_admin());
create policy team_write on public.team_members for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy about_read on public.about_sections for select to anon, authenticated using (true);
create policy about_write on public.about_sections for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.galleries, public.photos, public.sponsors, public.team_members, public.about_sections to anon;
grant select, insert, update, delete on public.galleries, public.photos, public.sponsors, public.team_members, public.about_sections to authenticated;

-- ------------------------------------------------------------------ vues
grant select on public.latest_external_ratings, public.player_reference_ratings, public.player_eligibility, public.tournament_overview to anon, authenticated;

-- ------------------------------------------------------------------ fonctions
-- Publiques (lecture) : nécessaires aux politiques et aux vues.
grant execute on function public.is_admin(), public.current_player_id(), public.player_visible(uuid), public.setting_num(text, numeric) to anon, authenticated;
grant execute on function public.rankings(text, text, boolean, text, bigint, integer), public.period_stats(timestamptz, timestamptz) to anon, authenticated;
grant execute on function public.increment_news_views(bigint) to anon, authenticated;
-- Joueur connecté.
grant execute on function public.my_accounts(), public.unlink_account(bigint), public.register_tournament(bigint), public.withdraw_tournament(bigint),
  public.contest_game(bigint, text), public.claim_profile(text), public.my_player() to authenticated;
-- Administrateurs (contrôle is_admin() dans la fonction).
grant execute on function public.tournament_transition(bigint, text, text), public.tournament_associate_external(bigint, text),
  public.finalize_tournament(bigint, text), public.resolve_game(bigint, text, text, text), public.import_games(bigint, jsonb),
  public.rebuild_ratings(text), public.sync_overview(), public.requeue_job(bigint), public.set_player_status(uuid, text, text),
  public.review_anomaly(bigint, text, text), public.admin_revoke_account(bigint, text), public.export_backup(),
  public.admin_sync_now(bigint), public.admin_compute_awards(text) to authenticated;
-- Toutes les autres fonctions (account_*, claim_job, fail_job, register_tournament_for, tournament_collect_apply, save_awards,
-- tournament_set_external, scheduler_tick…) ne sont appelables que par service_role (Edge Functions et pg_cron).

-- Les objets créés plus tard ne doivent pas être ouverts par défaut.
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
