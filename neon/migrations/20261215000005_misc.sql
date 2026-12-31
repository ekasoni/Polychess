-- =====================================================================================
-- Récompenses, profils, journal des modifications, sauvegarde, planificateur
-- =====================================================================================

create function private.award_label(a text) returns text language sql immutable as $$
  select case a when 'mvp' then 'MVP du mois' when 'progression' then 'Meilleure progression' when 'best_player' then 'Meilleur joueur'
    when 'best_participant' then 'Meilleur participant' when 'best_performance' then 'Meilleure performance en tournoi'
    when 'win_streak' then 'Plus grande série de victoires' else a end
$$;

-- Enregistre les récompenses d'un mois (calculées par l'Edge Function compute-awards) : remplace le mois, journalise, notifie.
-- p_awards = [{award, category, playerId, value, details}]
create function public.save_awards(p_month text, p_awards jsonb, p_excluded integer default 0, p_actor text default 'système') returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb; prev jsonb; n integer := 0;
begin
  if p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then perform private.fail('Mois invalide (AAAA-MM).', 'requete_invalide'); end if;
  select coalesce(jsonb_object_agg(award || '|' || category, player_id), '{}'::jsonb) into prev from public.monthly_awards where month = p_month;
  delete from public.monthly_awards where month = p_month;
  for a in select * from jsonb_array_elements(coalesce(p_awards, '[]'::jsonb)) loop
    insert into public.monthly_awards (month, award, category, player_id, value, details)
    values (p_month, a ->> 'award', a ->> 'category', (a ->> 'playerId')::uuid, (a ->> 'value')::double precision, a -> 'details');
    n := n + 1;
    if prev ->> ((a ->> 'award') || '|' || (a ->> 'category')) is distinct from a ->> 'playerId' then
      perform private.notify((a ->> 'playerId')::uuid, 'award',
        private.award_label(a ->> 'award') || case when a ->> 'category' <> 'general' then ' — ' || (a ->> 'category') else '' end,
        'Félicitations ! Récompense ' || p_month || '.');
    end if;
  end loop;
  perform private.audit(p_actor, 'awards.compute', 'monthly_awards', p_month, null, null,
                        jsonb_build_object('awards', n, 'excluded', p_excluded));
  return jsonb_build_object('month', p_month, 'awards', n);
end $$;

-- ------------------------------------------------------------------ profil du joueur connecté
-- Relie le compte connecté à sa fiche de membre (même e-mail confirmé) ou crée un profil.
create function public.claim_profile(p_display_name text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_id uuid; v_email text; v_confirmed timestamptz; v_meta jsonb; v_name text; v_try text; n integer := 1;
begin
  if v_uid is null then perform private.fail('Connectez-vous pour accéder à votre profil.', 'non_authentifie'); end if;
  select id into v_id from public.players where user_id = v_uid;
  if v_id is not null then return v_id; end if;
  select email, email_confirmed_at, raw_user_meta_data into v_email, v_confirmed, v_meta from public.neon_compat_users where id = v_uid;
  -- Fiche créée par le club : rattachée uniquement si l'adresse est confirmée (preuve de possession).
  if v_email is not null and v_confirmed is not null then
    select p.id into v_id from public.players p join public.player_private pp on pp.player_id = p.id
     where lower(pp.email) = lower(v_email) and p.user_id is null limit 1;
    if v_id is not null then
      update public.players set user_id = v_uid where id = v_id;
      perform private.audit('joueur:' || v_id, 'player.claim', 'player', v_id::text, 'Rattachement par e-mail confirmé');
      return v_id;
    end if;
  end if;
  v_name := btrim(coalesce(nullif(p_display_name, ''), v_meta ->> 'display_name', split_part(coalesce(v_email, 'joueur'), '@', 1)));
  if char_length(v_name) < 2 then v_name := 'Joueur'; end if;
  v_try := left(v_name, 56);
  while exists (select 1 from public.players where lower(display_name) = lower(v_try)) loop
    n := n + 1; v_try := left(v_name, 52) || ' ' || n;
  end loop;
  insert into public.players (user_id, display_name) values (v_uid, v_try) returning id into v_id;
  insert into public.player_private (player_id, email) values (v_id, v_email) on conflict do nothing;
  perform private.audit('joueur:' || v_id, 'player.create', 'player', v_id::text, null, null, jsonb_build_object('display_name', v_try));
  return v_id;
end $$;

create function public.my_player() returns setof public.players
language sql stable security definer set search_path = public as $$
  select * from public.players where user_id = auth.uid()
$$;

-- Un joueur ne modifie ni son statut, ni sa catégorie, ni son rattachement : réservé aux administrateurs.
create function private.players_guard() returns trigger language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') and not public.is_admin() then
    if new.user_id is distinct from old.user_id or new.status is distinct from old.status or new.category is distinct from old.category
       or new.is_demo is distinct from old.is_demo or new.joined_at is distinct from old.joined_at or new.id is distinct from old.id then
      perform private.fail('Ces informations sont gérées par les administrateurs du club.', 'interdit');
    end if;
  end if;
  return new;
end $$;
create trigger players_guard before update on public.players for each row execute function private.players_guard();

-- ------------------------------------------------------------------ actualités
create function public.increment_news_views(p_id bigint) returns void
language sql security definer set search_path = public as $$
  update public.news set views = views + 1 where id = p_id and is_published
$$;

-- ------------------------------------------------------------------ journal des modifications de contenu
-- Remplace la table « logs » du site PHP : qui a modifié quoi, avant / après. Seules les actions de personnes sont tracées.
-- tg_argv[0] = colonne d'identifiant ; les colonnes suivantes sont ignorées (champs écrits par le moteur).
create function private.audit_row_change() returns trigger language plpgsql security definer set search_path = public as $$
declare v_old jsonb; v_new jsonb; k text; v_id text;
begin
  if auth.uid() is null then return coalesce(new, old); end if;
  v_old := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
  v_new := case when tg_op = 'DELETE' then null else to_jsonb(new) end;
  for i in 1 .. coalesce(tg_nargs, 1) - 1 loop
    k := tg_argv[i];
    v_old := v_old - k; v_new := v_new - k;
  end loop;
  if tg_op = 'UPDATE' and v_old = v_new then return new; end if;
  v_id := coalesce(v_new, v_old) ->> tg_argv[0];
  insert into public.audit_logs (actor, action, entity, entity_id, before, after)
  values (private.current_actor(), lower(tg_op), tg_table_name, v_id, v_old, v_new);
  return coalesce(new, old);
end $$;

create trigger audit_players after insert or update or delete on public.players for each row execute function private.audit_row_change('id', 'last_synced_at');
create trigger audit_news after insert or update or delete on public.news for each row execute function private.audit_row_change('id', 'views', 'updated_at');
create trigger audit_galleries after insert or update or delete on public.galleries for each row execute function private.audit_row_change('id', 'updated_at');
create trigger audit_photos after insert or update or delete on public.photos for each row execute function private.audit_row_change('id');
create trigger audit_sponsors after insert or update or delete on public.sponsors for each row execute function private.audit_row_change('id');
create trigger audit_team after insert or update or delete on public.team_members for each row execute function private.audit_row_change('id');
create trigger audit_about after insert or update or delete on public.about_sections for each row execute function private.audit_row_change('section', 'updated_at');
create trigger audit_site_settings after insert or update or delete on public.site_settings for each row execute function private.audit_row_change('key', 'updated_at');
create trigger audit_app_settings after insert or update or delete on public.app_settings for each row execute function private.audit_row_change('key', 'updated_at');
create trigger audit_admins after insert or update or delete on public.admins for each row execute function private.audit_row_change('user_id');
create trigger audit_seasons after insert or update or delete on public.seasons for each row execute function private.audit_row_change('id');
create trigger audit_standings after insert or update or delete on public.tournament_standings for each row execute function private.audit_row_change('id');
create trigger audit_tournaments after insert or update or delete on public.tournaments for each row
  execute function private.audit_row_change('id', 'status', 'external_state', 'collect_attempts', 'last_collected_at', 'completed_at', 'external_id', 'external_url');

-- ------------------------------------------------------------------ sauvegarde exportable (remplace admin/backup.php)
-- L'ancien site écrivait des fichiers .sql dans un dossier public ; ici l'export est un JSON réservé aux administrateurs.
create function public.export_backup() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform private.require_admin();
  perform private.audit(private.current_actor(), 'backup.export', 'database', null);
  return jsonb_build_object('exported_at', now(), 'version', 2, 'tables', jsonb_build_object(
    'players', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.players t),
    'player_private', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.player_private t),
    'external_accounts', (select coalesce(jsonb_agg(to_jsonb(t) - 'verification_code'), '[]') from public.external_accounts t),
    'tournaments', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.tournaments t),
    'registrations', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.registrations t),
    'tournament_games', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.tournament_games t),
    'tournament_standings', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.tournament_standings t),
    'internal_ratings', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.internal_ratings t),
    'monthly_awards', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.monthly_awards t),
    'seasons', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.seasons t),
    'news', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.news t),
    'galleries', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.galleries t),
    'photos', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.photos t),
    'sponsors', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.sponsors t),
    'team_members', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.team_members t),
    'about_sections', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.about_sections t),
    'site_settings', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.site_settings t)));
end $$;

-- ------------------------------------------------------------------ planificateur (appelé chaque minute par pg_cron)
create function public.scheduler_tick() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_reaped integer; v_sched jsonb;
begin
  v_reaped := public.reap_stuck_jobs();
  v_sched := public.schedule_sync();
  perform private.tournaments_tick();
  return v_sched || jsonb_build_object('reaped', v_reaped);
end $$;

-- ------------------------------------------------------------------ données d'entrée du calcul des récompenses (Edge Function)
-- Fonction « service » : statistiques de progression, joueurs éligibles et événements Elo de tournois du mois.
create function public.awards_inputs(p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_start timestamptz; v_end timestamptz;
begin
  if p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then perform private.fail('Mois invalide (AAAA-MM).', 'requete_invalide'); end if;
  v_start := (p_month || '-01')::timestamp at time zone 'UTC';
  v_end := v_start + interval '1 month';
  return jsonb_build_object(
    'month', p_month,
    'stats', coalesce((select jsonb_agg(jsonb_build_object('playerId', s.player_id, 'category', s.category, 'start', s.start_rating,
                        'peak', s.peak, 'final', s.final_rating, 'gamesDelta', s.games_delta))
                         from public.period_stats(v_start, v_end) s), '[]'::jsonb),
    'eligible', coalesce((select jsonb_agg(e.player_id) from public.player_eligibility e where e.eligible), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('playerId', e.player_id, 'category', e.category, 'score', e.score,
                        'oppBefore', e.opponent_before, 'at', extract(epoch from e.played_at) * 1000, 'id', e.id, 'tournamentId', g.tournament_id)
                        order by e.played_at, e.id)
                         from public.internal_rating_events e join public.tournament_games g on g.id = e.game_id
                        where e.played_at >= v_start and e.played_at < v_end), '[]'::jsonb));
end $$;

-- ------------------------------------------------------------------ actions manuelles d'un administrateur sur la file de tâches
create function public.admin_sync_now(p_account bigint default null) returns integer
language plpgsql security definer set search_path = public as $$
declare a record; n integer := 0;
begin
  perform private.require_admin();
  for a in select x.id, x.player_id, x.platform from public.external_accounts x
            where x.status = 'verified' and (p_account is null or x.id = p_account) loop
    perform private.enqueue_job('sync_account', p_player => a.player_id, p_account => a.id, p_platform => a.platform, p_dedupe => true);
    n := n + 1;
  end loop;
  perform private.audit(private.current_actor(), 'sync.manual', 'external_account', p_account::text, 'Synchronisation demandée', null, jsonb_build_object('jobs', n));
  return n;
end $$;

create function public.admin_compute_awards(p_month text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform private.require_admin();
  if p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then perform private.fail('Mois invalide (AAAA-MM).', 'requete_invalide'); end if;
  perform private.enqueue_job('compute_awards', p_dedupe => true, p_payload => jsonb_build_object('month', p_month));
end $$;
