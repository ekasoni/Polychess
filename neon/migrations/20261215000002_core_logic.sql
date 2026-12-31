-- =====================================================================================
-- Fonctions de base : droits, audit, notifications, file de tâches, vues Elo, Elo compétitif, classements
-- =====================================================================================

-- ------------------------------------------------------------------ droits et réglages
create function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid())
$$;

-- Profil du joueur connecté (null si aucun).
create function public.current_player_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.players where user_id = auth.uid()
$$;

create function public.player_visible(pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.players p where p.id = pid and p.is_public and p.status <> 'inactive')
$$;

create function public.setting_num(p_key text, p_default numeric default null) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::numeric from public.app_settings where key = p_key), p_default)
$$;

create function private.require_admin() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Action réservée aux administrateurs.' using errcode = '42501';
  end if;
end $$;

create function private.current_actor() returns text
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); e text;
begin
  if uid is null then return 'système'; end if;
  if public.is_admin() then
    select email into e from public.neon_compat_users where id = uid;
    return 'admin:' || coalesce(e, uid::text);
  end if;
  return 'joueur:' || coalesce((select id::text from public.players where user_id = uid), uid::text);
end $$;

-- Erreur métier : message lisible en français + code court dans « hint » pour l'interface.
create function private.fail(p_message text, p_code text default 'erreur') returns void
language plpgsql as $$
begin
  raise exception '%', p_message using errcode = 'P0001', hint = p_code;
end $$;

-- ------------------------------------------------------------------ audit, notifications, anomalies, file de tâches
create function private.audit(p_actor text, p_action text, p_entity text, p_entity_id text,
                              p_reason text default null, p_before jsonb default null, p_after jsonb default null)
returns void language sql as $$
  insert into public.audit_logs (actor, action, entity, entity_id, reason, before, after)
  values (p_actor, p_action, p_entity, p_entity_id, p_reason, p_before, p_after)
$$;

create function private.enqueue_job(p_type text, p_player uuid default null, p_account bigint default null,
                                    p_tournament bigint default null, p_platform text default null,
                                    p_run_after timestamptz default null, p_dedupe boolean default false,
                                    p_payload jsonb default null)
returns bigint language plpgsql as $$
declare v_id bigint;
begin
  if p_dedupe then
    select id into v_id from public.sync_jobs
     where type = p_type and status in ('queued','running')
       and account_id is not distinct from p_account and tournament_id is not distinct from p_tournament
       and payload is not distinct from p_payload
     limit 1;
    if v_id is not null then return v_id; end if;
  end if;
  insert into public.sync_jobs (type, platform, player_id, account_id, tournament_id, run_after, payload)
  values (p_type, p_platform, p_player, p_account, p_tournament, coalesce(p_run_after, now()), p_payload)
  returning id into v_id;
  return v_id;
end $$;

create function private.log_sync(p_job bigint, p_level text, p_platform text, p_message text,
                                 p_http integer default null, p_ms integer default null)
returns void language sql as $$
  insert into public.sync_logs (job_id, level, platform, message, http_status, duration_ms)
  values (p_job, p_level, p_platform, p_message, p_http, p_ms)
$$;

-- Notification interne ; « announce » demande aussi une annonce publique (Discord, si configuré).
create function private.notify(p_player uuid, p_kind text, p_title text, p_body text default '',
                               p_announce boolean default false)
returns boolean language plpgsql as $$
begin
  if p_player is not null
     and (select notif_prefs ->> p_kind from public.players where id = p_player) = 'false' then
    return false;   -- préférence désactivée par le joueur
  end if;
  insert into public.notifications (player_id, kind, title, body, announce)
  values (p_player, p_kind, p_title, p_body, p_announce);
  if p_announce then perform private.enqueue_job('announce', p_dedupe => true); end if;
  return true;
end $$;

-- Une anomalie déclenche une vérification, jamais une accusation automatique.
create function private.anomaly(p_kind text, p_player uuid, p_entity text, p_details jsonb)
returns bigint language plpgsql as $$
declare v_id bigint;
begin
  select id into v_id from public.anomalies
   where kind = p_kind and player_id is not distinct from p_player and details = p_details and status = 'open' limit 1;
  if v_id is not null then return v_id; end if;
  insert into public.anomalies (kind, player_id, entity, details) values (p_kind, p_player, p_entity, p_details)
  returning id into v_id;
  return v_id;
end $$;

-- ------------------------------------------------------------------ Elo de référence (vues)
-- Dernière valeur connue par compte et par cadence.
create view public.latest_external_ratings with (security_invoker = true) as
select distinct on (r.account_id, r.category)
       r.id, r.account_id, r.player_id, r.platform, r.category, r.rating, r.games, r.wins, r.losses, r.draws,
       r.best_rating, r.provisional, r.collected_at
  from public.external_ratings r
  join public.external_accounts a on a.id = r.account_id
 where a.status in ('pending','verified')
 order by r.account_id, r.category, r.collected_at desc, r.id desc;

-- Elo de référence = moyenne des deux plateformes (indicateur PolyChess, pas une équivalence entre plateformes).
-- Une seule source : « provisoire ». Aucune : le joueur n'apparaît pas (« non classé »).
create view public.player_reference_ratings with (security_invoker = true) as
select l.player_id, l.category,
       avg(l.rating)::double precision as rating,
       case when count(*) = 2 then 'both' else min(l.platform) end as source,
       count(*) = 1 as provisional,
       case when count(*) = 1 then 'provisional' else 'ok' end as status,
       (now() - min(l.collected_at)) > make_interval(hours => public.setting_num('stale_after_hours', 48)::int) as stale,
       min(l.collected_at) as collected_at,
       max(l.rating) filter (where l.platform = 'chesscom') as chesscom_rating,
       max(l.rating) filter (where l.platform = 'lichess') as lichess_rating,
       coalesce(sum(l.games), 0)::int as total_games
  from public.latest_external_ratings l
 group by l.player_id, l.category;

-- Éligibilité aux récompenses : profil actif, comptes vérifiés, aucune anomalie d'identité ouverte.
-- Anomalie d'identité ouverte ? (lecture de la table anomalies réservée aux administrateurs : d'où la fonction)
create function private.has_identity_anomaly(p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.anomalies n where n.player_id = p_player and n.status = 'open'
                  and n.kind in ('identity_mismatch','shared_account_claim'))
$$;

create view public.player_eligibility with (security_invoker = true) as
select p.id as player_id, cardinality(x.reasons) = 0 as eligible, x.reasons
  from public.players p
  cross join lateral (
    select array_remove(
             array[case when p.status <> 'active' then 'Profil non actif (suspendu ou inactif)' end]
             || array[case when not exists (select 1 from public.external_accounts a where a.player_id = p.id and a.status <> 'revoked')
                           then 'Aucun compte externe associé' end]
             || array(select 'Compte ' || case a.platform when 'chesscom' then 'Chess.com' else 'Lichess' end || ' non vérifié'
                        from public.external_accounts a where a.player_id = p.id and a.status not in ('verified','revoked'))
             || array[case when private.has_identity_anomaly(p.id) then 'Vérification du profil en cours' end],
             null) as reasons
  ) x;

-- Progression d'un joueur sur une période : départ (D), pic (P), fin (F) de l'Elo de référence, par cadence.
-- Départ = dernier instantané des 7 jours précédents ; à défaut, premier instantané des N premiers jours de la période.
create function public.period_stats(p_start timestamptz, p_end timestamptz)
returns table (player_id uuid, category text, start_rating double precision, peak double precision,
               final_rating double precision, games_delta integer, snapshots integer,
               baseline_at timestamptz, last_at timestamptz)
language sql stable as $$
  select k.player_id, k.category, b.ref_rating, greatest(b.ref_rating, i.peak), i.final_rating,
         greatest(0, coalesce(i.last_games, 0) - coalesce(b.total_games, 0))::int, i.n, b.captured_at, i.last_at
    from (select distinct s.player_id, s.category from public.rating_snapshots s) k
    cross join lateral (
      select u.* from (
        (select s.*, 1 as pri from public.rating_snapshots s
          where s.player_id = k.player_id and s.category = k.category
            and s.captured_at < p_start and s.captured_at >= p_start - interval '7 days'
          order by s.captured_at desc, s.id desc limit 1)
        union all
        (select s.*, 2 as pri from public.rating_snapshots s
          where s.player_id = k.player_id and s.category = k.category
            and s.captured_at >= p_start
            and s.captured_at <= p_start + make_interval(days => public.setting_num('mvp_baseline_days', 3)::int)
          order by s.captured_at, s.id limit 1)
      ) u order by u.pri limit 1
    ) b
    cross join lateral (
      select max(s.ref_rating) as peak, count(*)::int as n,
             (array_agg(s.ref_rating order by s.captured_at desc, s.id desc))[1] as final_rating,
             (array_agg(s.total_games order by s.captured_at desc, s.id desc))[1] as last_games,
             max(s.captured_at) as last_at
        from public.rating_snapshots s
       where s.player_id = k.player_id and s.category = k.category
         and s.captured_at >= p_start and s.captured_at < p_end
    ) i
   where i.n > 0
$$;

-- ------------------------------------------------------------------ Elo compétitif PolyChess
-- Reconstruit depuis zéro à partir des parties CONFIRMÉES de tournois PolyFun TERMINÉS : une correction
-- se répercute exactement. Calcul en double précision, arrondi à 2 décimales à chaque étape (déterministe).
create function private.round2(x double precision) returns double precision
language sql immutable as $$ select floor(x * 100 + 0.5) / 100 $$;

create function private.rebuild_internal_ratings() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  g record;
  v_start double precision := public.setting_num('elo_start', 1500);
  v_kp double precision := public.setting_num('elo_k_provisional', 40);
  v_ks double precision := public.setting_num('elo_k_standard', 20);
  v_prov integer := public.setting_num('elo_provisional_games', 30)::int;
  wr double precision; br double precision; wg integer; bg integer;
  pa double precision; pb double precision; ka double precision; kb double precision; s double precision;
  wa double precision; ba double precision;
  n_games integer := 0; n_events integer := 0;
begin
  delete from public.internal_rating_events;
  delete from public.internal_ratings;
  for g in
    select tg.id, t.category, tg.white_player_id as w, tg.black_player_id as b, tg.result,
           coalesce(tg.played_at, tg.collected_at) as at
      from public.tournament_games tg join public.tournaments t on t.id = tg.tournament_id
     where tg.status = 'confirmed' and t.status = 'completed' and t.rated_internally
       and tg.white_player_id is not null and tg.black_player_id is not null
     order by coalesce(tg.played_at, tg.collected_at), tg.id
  loop
    continue when g.w = g.b;
    insert into public.internal_ratings (player_id, category, rating, games, wins, losses, draws, best, updated_at)
    values (g.w, g.category, v_start, 0, 0, 0, 0, v_start, g.at), (g.b, g.category, v_start, 0, 0, 0, 0, v_start, g.at)
    on conflict do nothing;
    select rating, games into wr, wg from public.internal_ratings where player_id = g.w and category = g.category;
    select rating, games into br, bg from public.internal_ratings where player_id = g.b and category = g.category;
    s  := case g.result when '1-0' then 1 when '0-1' then 0 else 0.5 end;
    pa := 1 / (1 + power(10::double precision, (br - wr) / 400));
    pb := 1 - pa;
    ka := case when wg < v_prov then v_kp else v_ks end;
    kb := case when bg < v_prov then v_kp else v_ks end;
    wa := private.round2(wr + ka * (s - pa));
    ba := private.round2(br + kb * ((1 - s) - pb));
    insert into public.internal_rating_events (player_id, category, game_id, opponent_id, before_rating, after_rating, opponent_before, k, expected, score, played_at)
    values (g.w, g.category, g.id, g.b, wr, wa, br, ka, pa, s, g.at),
           (g.b, g.category, g.id, g.w, br, ba, wr, kb, pb, 1 - s, g.at);
    update public.internal_ratings set rating = wa, games = games + 1, best = greatest(best, wa), updated_at = g.at,
           wins = wins + (s = 1)::int, losses = losses + (s = 0)::int, draws = draws + (s = 0.5)::int
     where player_id = g.w and category = g.category;
    update public.internal_ratings set rating = ba, games = games + 1, best = greatest(best, ba), updated_at = g.at,
           wins = wins + (s = 0)::int, losses = losses + (s = 1)::int, draws = draws + (s = 0.5)::int
     where player_id = g.b and category = g.category;
    n_games := n_games + 1; n_events := n_events + 2;
  end loop;
  return jsonb_build_object('games', n_games, 'events', n_events,
                            'players', (select count(distinct player_id) from public.internal_ratings));
end $$;

-- ------------------------------------------------------------------ classements
-- scope : reference | chesscom | lichess | competitif | progression ; category : bullet | blitz | rapid | all.
-- « competitif » avec p_month / p_season : Elo compétitif à la fin de la période, parties de la période.
create function public.rankings(p_scope text default 'reference', p_category text default 'blitz',
                                p_eligible_only boolean default false, p_month text default null,
                                p_season bigint default null, p_limit integer default 100)
returns table (rank integer, player_id uuid, name text, country text, photo text, is_demo boolean,
               rating double precision, source text, provisional boolean, stale boolean,
               games integer, points double precision, gain double precision, start_rating double precision,
               qualified boolean, eligible boolean)
language plpgsql stable security definer set search_path = public as $$
declare
  v_cats text[];
  v_start timestamptz; v_end timestamptz;
  v_prov integer := public.setting_num('elo_provisional_games', 30)::int;
  v_min integer := public.setting_num('mvp_min_games', 30)::int;
  v_stale interval := make_interval(hours => public.setting_num('stale_after_hours', 48)::int);
  v_m date;
  v_s record;
begin
  if p_scope not in ('reference','chesscom','lichess','competitif','progression') then
    perform private.fail('Type de classement inconnu.', 'requete_invalide');
  end if;
  if p_category <> 'all' and p_category not in ('bullet','blitz','rapid') then
    perform private.fail('Cadence inconnue.', 'requete_invalide');
  end if;
  v_cats := case when p_category = 'all' then array['bullet','blitz','rapid'] else array[p_category] end;

  if p_season is not null then
    select * into v_s from public.seasons where id = p_season;
    if not found then perform private.fail('Saison introuvable.', 'introuvable'); end if;
    v_start := v_s.starts_at; v_end := v_s.ends_at;
  elsif p_month is not null or p_scope = 'progression' then
    if coalesce(p_month, to_char(now() at time zone 'UTC', 'YYYY-MM')) !~ '^\d{4}-(0[1-9]|1[0-2])$' then
      perform private.fail('Mois invalide (format AAAA-MM).', 'requete_invalide');
    end if;
    v_m := (coalesce(p_month, to_char(now() at time zone 'UTC', 'YYYY-MM')) || '-01')::date;
    v_start := v_m::timestamp at time zone 'UTC';
    v_end := (v_m + interval '1 month')::timestamp at time zone 'UTC';
  end if;

  return query
  with raw as (
    select r.player_id, avg(r.rating)::double precision as rating,
           case when count(*) = 1 then min(r.source) else 'multi' end as source,
           bool_or(r.provisional) as provisional, bool_or(r.stale) as stale,
           null::integer as games, null::double precision as points, null::double precision as gain,
           null::double precision as start_rating, true as qualified
      from public.player_reference_ratings r
     where p_scope = 'reference' and r.category = any (v_cats)
     group by r.player_id
    union all
    select l.player_id, avg(l.rating)::double precision, p_scope, bool_or(l.provisional),
           bool_or(now() - l.collected_at > v_stale), null, null, null, null, true
      from public.latest_external_ratings l
     where p_scope in ('chesscom','lichess') and l.platform = p_scope and l.category = any (v_cats)
     group by l.player_id
    union all
    select i.player_id, avg(i.rating)::double precision, 'competitif', bool_or(i.games < v_prov), false,
           sum(i.games)::integer, null, null, null, true
      from public.internal_ratings i
     where p_scope = 'competitif' and p_month is null and p_season is null and i.category = any (v_cats)
     group by i.player_id
    union all
    select f.player_id, avg(f.final)::double precision, 'competitif', false, false,
           sum(f.n)::integer, sum(f.pts)::double precision, null, null, true
      from (select e.player_id, e.category, count(*) as n, sum(e.score) as pts,
                   (select e2.after_rating from public.internal_rating_events e2
                     where e2.player_id = e.player_id and e2.category = e.category and e2.played_at < v_end
                     order by e2.played_at desc, e2.id desc limit 1) as final
              from public.internal_rating_events e
             where p_scope = 'competitif' and (p_month is not null or p_season is not null)
               and e.played_at >= v_start and e.played_at < v_end and e.category = any (v_cats)
             group by e.player_id, e.category) f
     group by f.player_id
    union all
    select ps.player_id, avg(ps.final_rating)::double precision, 'progression', false, false,
           sum(ps.games_delta)::integer, null, avg(ps.final_rating - ps.start_rating)::double precision,
           avg(ps.start_rating)::double precision, bool_and(ps.games_delta >= v_min)
      from public.period_stats(v_start, v_end) ps
     where p_scope = 'progression' and ps.category = any (v_cats)
     group by ps.player_id
  ), joined as (
    select raw.*, p.display_name, p.country as ctry, p.photo as pic, p.is_demo as demo, e.eligible as elig
      from raw
      join public.players p on p.id = raw.player_id and p.status <> 'inactive' and p.is_public
      left join public.player_eligibility e on e.player_id = raw.player_id
     where not p_eligible_only or (coalesce(e.eligible, false) and (p_scope <> 'progression' or raw.qualified))
  )
  select (row_number() over (order by case when p_scope = 'progression' then j.gain else j.rating end desc nulls last, j.display_name))::integer,
         j.player_id, j.display_name, j.ctry, j.pic, j.demo, j.rating, j.source, j.provisional, j.stale,
         j.games, j.points, j.gain, j.start_rating, j.qualified, coalesce(j.elig, false)
    from joined j
   order by 1
   limit greatest(1, least(coalesce(p_limit, 100), 500));
end $$;
