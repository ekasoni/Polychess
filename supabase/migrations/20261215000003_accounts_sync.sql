-- =====================================================================================
-- Comptes externes (association, vérification, synchronisation) et file de tâches
-- Les appels réseau (Chess.com / Lichess) sont faits par les Edge Functions ; ces fonctions
-- n'enregistrent que le résultat, de façon atomique. Fonctions « service » : réservées à service_role.
-- =====================================================================================

create function private.platform_label(p text) returns text language sql immutable as $$
  select case p when 'chesscom' then 'Chess.com' when 'lichess' then 'Lichess' else coalesce(p, 'Plateforme') end
$$;

-- Contrôles communs avant d'associer un compte ; retourne le pseudonyme nettoyé.
create function private.link_checks(p_player uuid, p_platform text, p_username text) returns text
language plpgsql security definer set search_path = public as $$
declare v text := btrim(coalesce(p_username, '')); v_status text;
begin
  if p_platform not in ('chesscom','lichess') then
    perform private.fail('Plateforme inconnue (chesscom ou lichess).', 'requete_invalide');
  end if;
  if (p_platform = 'chesscom' and v !~ '^[A-Za-z0-9_-]{3,25}$') or (p_platform = 'lichess' and v !~ '^[A-Za-z0-9_-]{2,30}$') then
    perform private.fail('Pseudonyme ' || private.platform_label(p_platform) || ' invalide.', 'requete_invalide');
  end if;
  select status into v_status from public.players where id = p_player;
  if not found then perform private.fail('Joueur introuvable.', 'introuvable'); end if;
  if v_status = 'suspended' then perform private.fail('Profil suspendu.', 'interdit'); end if;
  if exists (select 1 from public.external_accounts where player_id = p_player and platform = p_platform
                and status in ('pending','verified','closed','not_found')) then
    perform private.fail('Un compte ' || private.platform_label(p_platform) || ' est déjà associé : dissociez-le avant d''en ajouter un autre.', 'conflit');
  end if;
  if exists (select 1 from public.external_accounts where platform = p_platform and username_lower = lower(v) and status = 'verified') then
    perform private.fail('Ce compte est déjà vérifié par un autre joueur.', 'conflit');
  end if;
  return v;
end $$;

create function public.account_link_precheck(p_player uuid, p_platform text, p_username text) returns text
language sql security definer set search_path = public as $$ select private.link_checks(p_player, p_platform, p_username) $$;

-- Associe un compte (état « pending ») après lecture du profil public par l'Edge Function.
create function public.account_link(p_player uuid, p_platform text, p_username text, p_uid text, p_canonical text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v text := private.link_checks(p_player, p_platform, p_username);
  v_code text := 'POLYCHESS-' || substr(replace(upper(gen_random_uuid()::text), '-', ''), 1, 8);
  v_id bigint; t record; v_where text;
begin
  insert into public.external_accounts (player_id, platform, username, username_lower, external_uid, status, verification_code, last_checked_at)
  values (p_player, p_platform, coalesce(p_canonical, v), lower(coalesce(p_canonical, v)), p_uid, 'pending', v_code, now())
  returning id into v_id;
  perform private.audit('joueur:' || p_player, 'account.link', 'external_account', v_id::text, null, null,
                        jsonb_build_object('platform', p_platform, 'username', coalesce(p_canonical, v)));
  -- Un même compte réclamé par deux profils : à examiner (aucune accusation automatique).
  for t in select distinct player_id from public.external_accounts
            where platform = p_platform and external_uid = p_uid and player_id <> p_player and status <> 'revoked' loop
    perform private.anomaly('shared_account_claim', p_player, 'external_account',
            jsonb_build_object('platform', p_platform, 'username', coalesce(p_canonical, v), 'otherPlayer', t.player_id));
  end loop;
  v_where := case p_platform when 'chesscom' then 'le champ « Lieu » (Location) de votre profil Chess.com'
                             else 'la biographie de votre profil Lichess' end;
  return jsonb_build_object('accountId', v_id, 'platform', p_platform, 'username', coalesce(p_canonical, v),
    'status', 'pending', 'verification_code', v_code,
    'instructions', 'Ajoutez le code ' || v_code || ' dans ' || v_where || ', enregistrez, puis lancez la vérification. Vous pourrez retirer le code ensuite.');
end $$;

-- Vérification : le profil public (lu par l'Edge Function) doit contenir le code.
create function public.account_verify_apply(p_player uuid, p_account bigint, p_profile jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.external_accounts; l record;
begin
  select * into a from public.external_accounts where id = p_account and player_id = p_player;
  if not found then perform private.fail('Compte associé introuvable.', 'introuvable'); end if;
  if a.status = 'verified' then return jsonb_build_object('status', 'verified', 'already', true); end if;
  if a.status = 'revoked' then perform private.fail('Ce compte a été dissocié.', 'requete_invalide'); end if;
  if a.external_uid is not null and p_profile ->> 'uid' is distinct from a.external_uid then
    perform private.anomaly('identity_mismatch', p_player, 'external_account',
      jsonb_build_object('platform', a.platform, 'username', a.username, 'expectedUid', a.external_uid, 'gotUid', p_profile ->> 'uid'));
    perform private.fail('Le compte ne correspond plus à celui enregistré. Un administrateur va vérifier.', 'conflit');
  end if;
  if coalesce(p_profile ->> 'status', 'active') <> 'active' then
    update public.external_accounts set status = 'closed', last_checked_at = now() where id = a.id;
    perform private.fail('Ce compte est fermé ou suspendu sur la plateforme.', 'requete_invalide');
  end if;
  if position(a.verification_code in upper(coalesce(p_profile ->> 'proofText', ''))) = 0 then
    update public.external_accounts set last_checked_at = now() where id = a.id;
    perform private.fail('Le code ' || a.verification_code || ' n''a pas été trouvé sur le profil public. La plateforme peut mettre jusqu''à 12 h à actualiser (Chess.com) : réessayez plus tard.', 'preuve_absente');
  end if;
  begin
    update public.external_accounts set status = 'verified', verified_at = now(), last_checked_at = now(), last_error = null where id = a.id;
  exception when unique_violation then
    perform private.fail('Ce compte vient d''être vérifié par un autre joueur.', 'conflit');
  end;
  -- Les revendications non vérifiées du même compte par d'autres profils sont annulées.
  for l in select id from public.external_accounts
            where platform = a.platform and username_lower = a.username_lower and id <> a.id and status = 'pending' loop
    update public.external_accounts set status = 'revoked', revoked_at = now() where id = l.id;
    perform private.audit('système', 'account.claim_cancelled', 'external_account', l.id::text, 'Compte vérifié par un autre joueur');
  end loop;
  perform private.audit('joueur:' || p_player, 'account.verify', 'external_account', a.id::text, null, null,
                        jsonb_build_object('platform', a.platform, 'username', a.username));
  perform private.notify(p_player, 'account_linked', private.platform_label(a.platform) || ' vérifié', 'Le compte ' || a.username || ' est confirmé.');
  perform private.enqueue_job('sync_account', p_player => p_player, p_account => a.id, p_platform => a.platform, p_dedupe => true);
  return jsonb_build_object('status', 'verified');
end $$;

-- Dissociation par le joueur lui-même.
create function public.unlink_account(p_account bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.external_accounts;
begin
  select * into a from public.external_accounts where id = p_account and player_id = public.current_player_id();
  if not found then perform private.fail('Compte associé introuvable.', 'introuvable'); end if;
  if a.status <> 'revoked' then
    update public.external_accounts set status = 'revoked', revoked_at = now() where id = a.id;
    perform private.audit(private.current_actor(), 'account.revoke', 'external_account', a.id::text, null,
      jsonb_build_object('status', a.status, 'username', a.username, 'platform', a.platform));
  end if;
  return jsonb_build_object('status', 'revoked');
end $$;

-- Comptes du joueur connecté, avec le code de vérification (jamais exposé publiquement).
create function public.my_accounts() returns table (id bigint, platform text, username text, status text,
  verification_code text, verified_at timestamptz, last_checked_at timestamptz, last_error text)
language sql stable security definer set search_path = public as $$
  select a.id, a.platform, a.username, a.status,
         case when a.status = 'pending' then a.verification_code end,
         a.verified_at, a.last_checked_at, a.last_error
    from public.external_accounts a
   where a.player_id = public.current_player_id() and a.status <> 'revoked'
   order by a.platform
$$;

-- ------------------------------------------------------------------ synchronisation d'un compte
-- Étape 1 : contrôle du profil lu. Retourne ok | mismatch | closed | not_found.
create function public.account_profile_check(p_account bigint, p_profile jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare a public.external_accounts;
begin
  select * into a from public.external_accounts where id = p_account;
  if not found or a.status = 'revoked' then return 'skipped'; end if;
  if p_profile is null then   -- 404 chez le fournisseur
    update public.external_accounts set status = 'not_found', last_checked_at = now(),
           last_error = 'Compte introuvable (pseudonyme modifié ou compte supprimé)' where id = a.id;
    perform private.anomaly('account_not_found', a.player_id, 'external_account', jsonb_build_object('platform', a.platform, 'username', a.username));
    return 'not_found';
  end if;
  if a.external_uid is not null and p_profile ->> 'uid' is distinct from a.external_uid then
    perform private.anomaly('identity_mismatch', a.player_id, 'external_account',
      jsonb_build_object('platform', a.platform, 'username', a.username, 'expectedUid', a.external_uid, 'gotUid', p_profile ->> 'uid'));
    update public.external_accounts set last_checked_at = now(), last_error = 'Identifiant externe différent : vérification requise' where id = a.id;
    return 'mismatch';
  end if;
  if coalesce(p_profile ->> 'status', 'active') <> 'active' then
    update public.external_accounts set status = 'closed', last_checked_at = now(),
           last_error = 'Compte ' || case when p_profile ->> 'status' = 'banned' then 'suspendu' else 'fermé' end || ' sur la plateforme' where id = a.id;
    perform private.anomaly('account_closed', a.player_id, 'external_account',
      jsonb_build_object('platform', a.platform, 'username', a.username, 'status', p_profile ->> 'status'));
    return 'closed';
  end if;
  return 'ok';
end $$;

create function public.account_sync_error(p_account bigint, p_message text) returns void
language sql security definer set search_path = public as $$
  update public.external_accounts set last_error = left(p_message, 500) where id = p_account
$$;

-- Recalcule et historise l'Elo de référence de chaque cadence d'un joueur.
create function public.recompute_snapshots(p_player uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; out jsonb := '{}'::jsonb;
begin
  for r in select * from public.player_reference_ratings where player_id = p_player loop
    insert into public.rating_snapshots (player_id, category, ref_rating, source, provisional, chesscom_rating, lichess_rating, total_games)
    values (p_player, r.category, r.rating, r.source, r.provisional, r.chesscom_rating, r.lichess_rating, r.total_games);
    out := out || jsonb_build_object(r.category, r.rating);
  end loop;
  return out;
end $$;

-- Étape 2 : enregistrement des Elo lus. p_ratings = { "blitz": {rating, games, wins, losses, draws, best, provisional}, ... }
create function public.account_save_ratings(p_account bigint, p_uid text, p_ratings jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  a public.external_accounts; c text; r jsonb; prev integer; v_prev_status text;
  v_jump integer := public.setting_num('suspicious_rating_jump', 300)::int;
  before_ref jsonb := '{}'::jsonb; after_ref jsonb; b double precision; af double precision;
begin
  select * into a from public.external_accounts where id = p_account;
  if not found or a.status = 'revoked' then return jsonb_build_object('skipped', true); end if;
  v_prev_status := case when a.status in ('closed','not_found') then (case when a.verified_at is not null then 'verified' else 'pending' end) else a.status end;
  update public.external_accounts set status = v_prev_status, external_uid = coalesce(external_uid, p_uid),
         last_checked_at = now(), last_error = null where id = a.id;
  select coalesce(jsonb_object_agg(category, ref_rating), '{}'::jsonb) into before_ref
    from (select distinct on (category) category, ref_rating from public.rating_snapshots
           where player_id = a.player_id order by category, captured_at desc, id desc) s;
  foreach c in array array['bullet','blitz','rapid'] loop
    r := p_ratings -> c;
    continue when r is null or r = 'null'::jsonb or (r ->> 'rating') is null;
    select rating into prev from public.external_ratings where account_id = a.id and category = c order by collected_at desc, id desc limit 1;
    if prev is not null and abs(prev - (r ->> 'rating')::int) >= v_jump then
      perform private.anomaly('rating_jump', a.player_id, 'external_rating',
        jsonb_build_object('platform', a.platform, 'category', c, 'from', prev, 'to', (r ->> 'rating')::int));
    end if;
    insert into public.external_ratings (account_id, player_id, platform, category, rating, games, wins, losses, draws, best_rating, provisional)
    values (a.id, a.player_id, a.platform, c, (r ->> 'rating')::int, (r ->> 'games')::int, (r ->> 'wins')::int,
            (r ->> 'losses')::int, (r ->> 'draws')::int, (r ->> 'best')::int, coalesce((r ->> 'provisional')::boolean, false));
  end loop;
  update public.players set last_synced_at = now() where id = a.player_id;
  after_ref := public.recompute_snapshots(a.player_id);
  foreach c in array array['bullet','blitz','rapid'] loop
    b := (before_ref ->> c)::double precision; af := (after_ref ->> c)::double precision;
    if b is not null and af is not null and abs(af - b) >= 10 then
      perform private.notify(a.player_id, 'rating_changed', 'Elo de référence ' || c || ' mis à jour', round(b) || ' → ' || round(af));
    end if;
  end loop;
  return jsonb_build_object('synced', true);
end $$;

-- Parties récentes (hors tournois) : jamais importées deux fois.
create function public.save_external_games(p_account bigint, p_games jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.external_accounts; g jsonb; n integer := 0; k integer;
begin
  select * into a from public.external_accounts where id = p_account and status = 'verified';
  if not found then return jsonb_build_object('skipped', true); end if;
  for g in select * from jsonb_array_elements(coalesce(p_games, '[]'::jsonb)) loop
    continue when g ->> 'status' = 'void';
    insert into public.external_games (platform, external_game_id, category, white, black, result, rated, played_at, url)
    values (a.platform, g ->> 'externalId', g ->> 'category', g ->> 'white', g ->> 'black', g ->> 'result',
            coalesce((g ->> 'rated')::boolean, false),
            case when (g ->> 'playedAt') ~ '^\d+$' then to_timestamp(((g ->> 'playedAt')::bigint) / 1000.0) else (g ->> 'playedAt')::timestamptz end,
            g ->> 'url')
    on conflict (platform, external_game_id) do nothing;
    get diagnostics k = row_count; n := n + k;
  end loop;
  return jsonb_build_object('read', jsonb_array_length(coalesce(p_games, '[]'::jsonb)), 'added', n);
end $$;

-- Changement de pseudonyme géré par un administrateur : l'identifiant externe doit rester identique.
create function public.account_rename(p_account bigint, p_profile jsonb, p_actor text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.external_accounts;
begin
  select * into a from public.external_accounts where id = p_account;
  if not found then perform private.fail('Compte associé introuvable.', 'introuvable'); end if;
  if p_reason is null or btrim(p_reason) = '' then perform private.fail('Un motif est obligatoire.', 'requete_invalide'); end if;
  if a.external_uid is not null and p_profile ->> 'uid' is distinct from a.external_uid then
    perform private.anomaly('identity_mismatch', a.player_id, 'external_account',
      jsonb_build_object('platform', a.platform, 'username', p_profile ->> 'username', 'expectedUid', a.external_uid, 'gotUid', p_profile ->> 'uid'));
    return jsonb_build_object('ok', false, 'message', 'L''identifiant externe diffère : ce n''est pas le même compte.');
  end if;
  update public.external_accounts set username = p_profile ->> 'username', username_lower = lower(p_profile ->> 'username'),
         status = case when verified_at is not null then 'verified' else 'pending' end, last_error = null where id = a.id;
  perform private.audit(p_actor, 'account.rename', 'external_account', a.id::text, p_reason,
    jsonb_build_object('username', a.username), jsonb_build_object('username', p_profile ->> 'username'));
  perform private.enqueue_job('sync_account', p_player => a.player_id, p_account => a.id, p_platform => a.platform, p_dedupe => true);
  return jsonb_build_object('ok', true);
end $$;

-- ------------------------------------------------------------------ file de tâches
-- Une tâche est « réservée » de façon atomique (plusieurs exécutions simultanées sans doublon).
create function public.claim_job() returns setof public.sync_jobs
language plpgsql security definer set search_path = public as $$
begin
  return query
  update public.sync_jobs j set status = 'running', started_at = now()
   where j.id = (select s.id from public.sync_jobs s where s.status = 'queued' and s.run_after <= now()
                  order by s.run_after, s.id for update skip locked limit 1)
  returning j.*;
end $$;

create function public.complete_job(p_job bigint, p_ms integer default null) returns void
language plpgsql security definer set search_path = public as $$
declare j public.sync_jobs;
begin
  update public.sync_jobs set status = 'done', finished_at = now(), last_error = null where id = p_job returning * into j;
  perform private.log_sync(p_job, 'info', j.platform, j.type || ' terminé', null, p_ms);
end $$;

-- Échec : 429 = attente imposée (pas une vraie tentative) ; 404/403 = définitif ; le reste = reprise progressive.
create function public.fail_job(p_job bigint, p_kind text, p_message text, p_http integer default null,
                                p_retry_after_ms integer default null, p_ms integer default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  j public.sync_jobs; v_attempts integer; v_retry boolean; v_delay double precision;
  v_max integer := public.setting_num('sync_max_attempts', 6)::int;
  v_base double precision := public.setting_num('sync_backoff_seconds', 60);
begin
  select * into j from public.sync_jobs where id = p_job;
  if not found then return; end if;
  if p_kind = 'rate_limit' then
    update public.sync_jobs set status = 'queued', run_after = now() + make_interval(secs => coalesce(p_retry_after_ms, 60000) / 1000.0), last_error = p_message where id = p_job;
    perform private.log_sync(p_job, 'warn', j.platform, p_message || ' — reprise dans ' || round(coalesce(p_retry_after_ms, 60000) / 1000.0) || ' s', 429, p_ms);
    return;
  end if;
  v_retry := p_kind not in ('not_found','forbidden');
  v_attempts := j.attempts + 1;
  perform private.log_sync(p_job, 'error', j.platform, j.type || ' : ' || p_message, p_http, p_ms);
  if v_retry and v_attempts < v_max then
    v_delay := least(v_base * power(2, v_attempts - 1), 6 * 3600);
    update public.sync_jobs set status = 'queued', attempts = v_attempts, run_after = now() + make_interval(secs => v_delay), last_error = p_message where id = p_job;
    return;
  end if;
  update public.sync_jobs set status = case when v_retry then 'dead' else 'failed' end, attempts = v_attempts, finished_at = now(), last_error = p_message where id = p_job;
  if j.player_id is not null then
    perform private.notify(j.player_id, 'sync_failed', 'Synchronisation échouée', private.platform_label(j.platform) || ' : ' || p_message);
  end if;
  perform private.notify(null, 'sync_failed', 'Tâche de synchronisation abandonnée', '#' || p_job || ' ' || j.type || ' : ' || p_message);
end $$;

-- Tâches « running » oubliées (fonction interrompue) : remises en file.
create function public.reap_stuck_jobs() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update public.sync_jobs set status = 'queued', last_error = 'Reprise après interruption'
   where status = 'running' and started_at < now() - interval '10 minutes';
  get diagnostics n = row_count;
  return n;
end $$;

-- Planification : comptes à rafraîchir, parties à collecter, récompenses du mois précédent.
create function public.schedule_sync() returns jsonb
language plpgsql security definer set search_path = public as $$
declare a record; n_acc integer := 0; n_games integer := 0; v_prev text;
  v_acc interval := make_interval(hours => public.setting_num('sync_account_hours', 6)::int);
  v_games interval := make_interval(hours => public.setting_num('sync_games_hours', 12)::int);
begin
  for a in select x.id, x.player_id, x.platform from public.external_accounts x join public.players p on p.id = x.player_id
            where x.status = 'verified' and p.status = 'active' and (x.last_checked_at is null or x.last_checked_at <= now() - v_acc) loop
    perform private.enqueue_job('sync_account', p_player => a.player_id, p_account => a.id, p_platform => a.platform, p_dedupe => true);
    n_acc := n_acc + 1;
  end loop;
  for a in select x.id, x.player_id, x.platform from public.external_accounts x join public.players p on p.id = x.player_id
            where x.status = 'verified' and p.status = 'active'
              and coalesce((select max(j.created_at) from public.sync_jobs j where j.type = 'sync_games' and j.account_id = x.id), 'epoch'::timestamptz) <= now() - v_games loop
    perform private.enqueue_job('sync_games', p_player => a.player_id, p_account => a.id, p_platform => a.platform, p_dedupe => true);
    n_games := n_games + 1;
  end loop;
  v_prev := to_char((date_trunc('month', now() at time zone 'UTC') - interval '1 month'), 'YYYY-MM');
  if not exists (select 1 from public.audit_logs where action = 'awards.compute' and entity_id = v_prev) then
    perform private.enqueue_job('compute_awards', p_dedupe => true, p_payload => jsonb_build_object('month', v_prev));
  end if;
  return jsonb_build_object('accounts', n_acc, 'games', n_games);
end $$;

-- Tableau de supervision (administrateurs).
create function public.sync_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform private.require_admin();
  return jsonb_build_object(
    'jobs', coalesce((select jsonb_object_agg(status, c) from (select status, count(*) c from public.sync_jobs group by status) s), '{}'::jsonb),
    'lastSuccess', coalesce((select jsonb_object_agg(platform, t) from (select platform, max(finished_at) t from public.sync_jobs where status = 'done' and platform is not null group by platform) s), '{}'::jsonb),
    'averageDurationMs', coalesce((select jsonb_object_agg(platform, ms) from (select platform, round(avg(duration_ms)) ms from public.sync_logs where duration_ms is not null and level = 'info' and platform is not null group by platform) s), '{}'::jsonb),
    'errors24h', coalesce((select jsonb_object_agg(platform, c) from (select platform, count(*) c from public.sync_logs where level in ('error','warn') and created_at > now() - interval '24 hours' and platform is not null group by platform) s), '{}'::jsonb),
    'openAnomalies', (select count(*) from public.anomalies where status = 'open'),
    'pendingGames', (select count(*) from public.tournament_games where status in ('pending','contested')),
    'queuedJobs', (select count(*) from public.sync_jobs where status = 'queued' and run_after <= now()));
end $$;

-- Remise en file d'une tâche abandonnée.
create function public.requeue_job(p_job bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform private.require_admin();
  update public.sync_jobs set status = 'queued', attempts = 0, run_after = now(), last_error = null where id = p_job and status in ('dead','failed');
  perform private.audit(private.current_actor(), 'job.requeue', 'sync_job', p_job::text);
end $$;

-- ------------------------------------------------------------------ administration des joueurs
create function public.set_player_status(p_player uuid, p_status text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_old text;
begin
  perform private.require_admin();
  if p_status not in ('active','suspended','inactive') then perform private.fail('Statut invalide.', 'requete_invalide'); end if;
  if p_reason is null or char_length(btrim(p_reason)) < 3 then perform private.fail('Un motif est obligatoire.', 'requete_invalide'); end if;
  select status into v_old from public.players where id = p_player;
  if not found then perform private.fail('Joueur introuvable.', 'introuvable'); end if;
  update public.players set status = p_status where id = p_player;
  perform private.audit(private.current_actor(), 'player.status', 'player', p_player::text, p_reason,
                        jsonb_build_object('status', v_old), jsonb_build_object('status', p_status));
  return jsonb_build_object('id', p_player, 'status', p_status);
end $$;

create function public.review_anomaly(p_id bigint, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform private.require_admin();
  if p_status not in ('reviewed','dismissed','open') then perform private.fail('Statut invalide.', 'requete_invalide'); end if;
  update public.anomalies set status = p_status, review_note = p_note, reviewed_by = private.current_actor(), reviewed_at = now() where id = p_id;
  perform private.audit(private.current_actor(), 'anomaly.review', 'anomaly', p_id::text, p_note, null, jsonb_build_object('status', p_status));
end $$;

create function public.admin_revoke_account(p_account bigint, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare a public.external_accounts;
begin
  perform private.require_admin();
  if p_reason is null or char_length(btrim(p_reason)) < 3 then perform private.fail('Un motif est obligatoire.', 'requete_invalide'); end if;
  select * into a from public.external_accounts where id = p_account;
  if not found then perform private.fail('Compte associé introuvable.', 'introuvable'); end if;
  update public.external_accounts set status = 'revoked', revoked_at = now() where id = p_account;
  perform private.audit(private.current_actor(), 'account.revoke', 'external_account', p_account::text, p_reason,
    jsonb_build_object('status', a.status, 'username', a.username, 'platform', a.platform));
end $$;
