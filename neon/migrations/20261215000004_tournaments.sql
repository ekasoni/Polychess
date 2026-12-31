-- =====================================================================================
-- Tournois : validation, cycle de vie, inscriptions, collecte et validation des résultats
-- =====================================================================================

create function private.slugify(t text) returns text language sql immutable as $$
  select trim(both '-' from regexp_replace(lower(translate(coalesce(t, ''),
    'àâäáãåçéèêëíìîïñóòôöõúùûüýÿœÀÂÄÁÃÅÇÉÈÊËÍÌÎÏÑÓÒÔÖÕÚÙÛÜÝ', 'aaaaaaceeeeiiiinooooouuuuyyoAAAAAACEEEEIIIINOOOOOUUUUY')),
    '[^a-z0-9]+', '-', 'g'))
$$;

-- Génère un slug unique à partir de la colonne passée en argument (title / name).
create function private.slug_before_write() returns trigger language plpgsql as $$
declare base text; cand text; n integer := 1; v_id bigint := coalesce((to_jsonb(new) ->> 'id')::bigint, 0); v_exists boolean;
begin
  if new.slug is not null and btrim(new.slug) <> '' then new.slug := private.slugify(new.slug); return new; end if;
  base := coalesce(nullif(private.slugify(to_jsonb(new) ->> tg_argv[0]), ''), 'element');
  cand := base;
  loop
    execute format('select exists (select 1 from %I.%I where slug = $1 and id <> $2)', tg_table_schema, tg_table_name)
      into v_exists using cand, v_id;
    exit when not v_exists;
    n := n + 1; cand := base || '-' || n;
  end loop;
  new.slug := cand;
  return new;
end $$;
create trigger news_slug before insert or update on public.news for each row execute function private.slug_before_write('title');
create trigger galleries_slug before insert or update on public.galleries for each row execute function private.slug_before_write('title');
create trigger tournaments_slug before insert or update on public.tournaments for each row execute function private.slug_before_write('name');

create function private.status_label(s text) returns text language sql immutable as $$
  select case s when 'draft' then 'Brouillon' when 'published' then 'Publié' when 'registration_open' then 'Inscriptions ouvertes'
    when 'registration_closed' then 'Inscriptions closes' when 'in_progress' then 'En cours' when 'awaiting_results' then 'Résultats attendus'
    when 'results_review' then 'Vérification des résultats' when 'completed' then 'Terminé' when 'cancelled' then 'Annulé' else s end
$$;

-- ------------------------------------------------------------------ validation des tournois
-- Exécutée à chaque insertion / modification. Un utilisateur (rôle authenticated) ne peut pas changer le statut
-- directement : il passe par tournament_transition(), qui applique le cycle de vie et ses effets.
create function private.tournaments_validate() returns trigger language plpgsql as $$
declare v_user boolean := current_user in ('authenticated', 'anon');
begin
  new.name := btrim(new.name);
  if char_length(new.name) < 3 or char_length(new.name) > 80 then
    perform private.fail('Le nom du tournoi doit contenir entre 3 et 80 caractères.', 'requete_invalide');
  end if;
  if new.venue = 'in_person' then
    new.platform := null; new.rated_internally := false;
  else
    if new.platform is null then perform private.fail('Plateforme invalide.', 'requete_invalide'); end if;
    if new.category is null or new.category not in ('bullet','blitz','rapid') then perform private.fail('Cadence invalide.', 'requete_invalide'); end if;
    if new.format not in ('arena','swiss') then perform private.fail('Format invalide (arena ou swiss).', 'requete_invalide'); end if;
    if new.duration_minutes > 1440 then perform private.fail('Durée : entre 5 et 1440 minutes.', 'requete_invalide'); end if;
    if new.format = 'swiss' and (new.rounds is null or new.rounds < 1) then
      perform private.fail('Un tournoi suisse nécessite un nombre de rondes.', 'requete_invalide');
    end if;
    if new.format <> 'swiss' then new.rounds := null; end if;
  end if;
  if new.min_rating is not null and new.max_rating is not null and new.min_rating > new.max_rating then
    perform private.fail('L''Elo minimum dépasse l''Elo maximum.', 'requete_invalide');
  end if;
  new.registration_closes_at := coalesce(new.registration_closes_at, new.starts_at);
  if new.registration_opens_at is not null and new.registration_opens_at > new.registration_closes_at then
    perform private.fail('L''ouverture des inscriptions doit précéder leur clôture.', 'requete_invalide');
  end if;
  if new.registration_closes_at > new.starts_at then
    perform private.fail('Les inscriptions doivent se clore avant le début du tournoi.', 'requete_invalide');
  end if;

  if tg_op = 'INSERT' then
    if v_user then new.status := 'draft'; new.created_by := private.current_actor(); end if;
  elsif v_user then
    if new.status is distinct from old.status then
      perform private.fail('Le statut se modifie par la fonction tournament_transition (cycle de vie contrôlé).', 'interdit');
    end if;
    if old.status not in ('draft','published','registration_open') and (
         new.venue is distinct from old.venue or new.platform is distinct from old.platform or new.category is distinct from old.category
         or new.format is distinct from old.format or new.starts_at is distinct from old.starts_at
         or new.duration_minutes is distinct from old.duration_minutes or new.rounds is distinct from old.rounds
         or new.min_rating is distinct from old.min_rating or new.max_rating is distinct from old.max_rating
         or new.max_participants is distinct from old.max_participants or new.rated_internally is distinct from old.rated_internally
         or new.registration_opens_at is distinct from old.registration_opens_at
         or new.registration_closes_at is distinct from old.registration_closes_at
         or new.external_id is distinct from old.external_id) then
      perform private.fail('Ce tournoi ne peut plus être modifié.', 'conflit');
    end if;
    -- Ces colonnes ne sont écrites que par le moteur.
    new.external_state := old.external_state; new.collect_attempts := old.collect_attempts;
    new.last_collected_at := old.last_collected_at; new.completed_at := old.completed_at;
    new.created_by := old.created_by; new.external_url := old.external_url;
    if new.external_id is distinct from old.external_id then new.external_id := old.external_id; end if;
  end if;
  return new;
end $$;
create trigger tournaments_validate before insert or update on public.tournaments
  for each row execute function private.tournaments_validate();

-- ------------------------------------------------------------------ cycle de vie
create function private.transition_allowed(p_from text, p_to text) returns boolean language sql immutable as $$
  select case p_from
    when 'draft'               then p_to in ('published')
    when 'published'           then p_to in ('registration_open','draft')
    when 'registration_open'   then p_to in ('registration_closed')
    when 'registration_closed' then p_to in ('in_progress','registration_open')
    when 'in_progress'         then p_to in ('awaiting_results')
    when 'awaiting_results'    then p_to in ('results_review','completed')
    when 'results_review'      then p_to in ('completed')
    else false end
$$;

create function private.set_status(t public.tournaments, p_to text, p_actor text, p_reason text) returns void
language plpgsql as $$
begin
  update public.tournaments set status = p_to where id = t.id;
  perform private.audit(p_actor, 'tournament.transition', 'tournament', t.id::text, p_reason,
                        jsonb_build_object('status', t.status), jsonb_build_object('status', p_to));
end $$;

create function private.transition(p_id bigint, p_to text, p_actor text, p_reason text default null)
returns public.tournaments language plpgsql as $$
declare t public.tournaments; r record;
begin
  select * into t from public.tournaments where id = p_id for update;
  if not found then perform private.fail('Tournoi introuvable.', 'introuvable'); end if;
  if p_to = 'cancelled' then
    if t.status in ('completed','cancelled') then perform private.fail('Ce tournoi est déjà terminé ou annulé.', 'conflit'); end if;
    if p_reason is null or btrim(p_reason) = '' then perform private.fail('Un motif est obligatoire pour annuler.', 'requete_invalide'); end if;
  elsif not private.transition_allowed(t.status, p_to) then
    perform private.fail('Transition impossible : ' || private.status_label(t.status) || ' → ' || private.status_label(p_to) || '.', 'conflit');
  end if;
  if p_to = 'registration_open' and t.status = 'published' and t.venue = 'online' and t.external_id is null and t.platform = 'chesscom' then
    perform private.fail('Associez d''abord le tournoi Chess.com (créé manuellement par un organisateur autorisé).', 'conflit');
  end if;
  perform private.set_status(t, p_to, p_actor, p_reason);
  select * into t from public.tournaments where id = p_id;

  -- Effets de bord de l'entrée dans l'état.
  if p_to = 'published' then
    perform private.notify(null, 'tournament_new', 'Nouveau tournoi : ' || t.name,
      case when t.venue = 'online' then private.platform_label(t.platform) || ' · ' || t.category else coalesce(t.location, 'En présentiel') end
        || ' · ' || to_char(t.starts_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC', true);
  elsif p_to = 'registration_closed' and t.venue = 'online' then
    -- Synchronisation avant clôture : les Elo des inscrits sont rafraîchis.
    for r in select a.id, a.player_id, a.platform from public.registrations g
               join public.external_accounts a on a.player_id = g.player_id and a.platform = t.platform and a.status = 'verified'
              where g.tournament_id = t.id and g.polyfun_status = 'registered' loop
      perform private.enqueue_job('sync_account', p_player => r.player_id, p_account => r.id, p_platform => r.platform, p_dedupe => true);
    end loop;
    if t.external_id is not null then perform private.enqueue_job('collect_tournament', p_tournament => t.id, p_platform => t.platform, p_dedupe => true); end if;
  elsif p_to = 'awaiting_results' and t.venue = 'online' and t.external_id is not null then
    perform private.enqueue_job('collect_tournament', p_tournament => t.id, p_platform => t.platform, p_dedupe => true);
  elsif p_to = 'cancelled' then
    for r in select player_id from public.registrations where tournament_id = t.id and polyfun_status in ('registered','waitlist') loop
      perform private.notify(r.player_id, 'registration', 'Tournoi annulé : ' || t.name, coalesce(p_reason, ''));
    end loop;
  end if;
  return t;
end $$;

create function public.tournament_transition(p_id bigint, p_to text, p_reason text default null) returns public.tournaments
language plpgsql security definer set search_path = public as $$
begin
  perform private.require_admin();
  return private.transition(p_id, p_to, private.current_actor(), p_reason);
end $$;

-- Association d'un tournoi créé sur la plateforme (adresse ou identifiant).
create function private.external_url(t public.tournaments, p_id text) returns text language sql immutable as $$
  select case when t.platform = 'lichess' then 'https://lichess.org/' || case when t.format = 'swiss' then 'swiss' else 'tournament' end || '/' || p_id
              else 'https://www.chess.com/tournament/live/' || p_id end
$$;

create function public.tournament_set_external(p_id bigint, p_external_id text, p_url text default null, p_actor text default null) returns public.tournaments
language plpgsql security definer set search_path = public as $$
declare t public.tournaments; v_actor text := coalesce(p_actor, private.current_actor());
begin
  if p_actor is null then perform private.require_admin(); end if;
  select * into t from public.tournaments where id = p_id;
  if not found then perform private.fail('Tournoi introuvable.', 'introuvable'); end if;
  if t.venue <> 'online' then perform private.fail('Seuls les tournois en ligne ont un identifiant externe.', 'requete_invalide'); end if;
  if t.status in ('completed','cancelled') then perform private.fail('Tournoi terminé ou annulé.', 'conflit'); end if;
  update public.tournaments set external_id = p_external_id, external_url = coalesce(p_url, private.external_url(t, p_external_id)) where id = p_id;
  perform private.audit(v_actor, 'tournament.associate_external', 'tournament', p_id::text, null,
                        jsonb_build_object('external_id', t.external_id), jsonb_build_object('external_id', p_external_id));
  select * into t from public.tournaments where id = p_id;
  return t;
end $$;

create function public.tournament_associate_external(p_id bigint, p_value text) returns public.tournaments
language plpgsql security definer set search_path = public as $$
declare t public.tournaments; v text := btrim(coalesce(p_value, '')); m text;
begin
  perform private.require_admin();
  select * into t from public.tournaments where id = p_id;
  if not found then perform private.fail('Tournoi introuvable.', 'introuvable'); end if;
  if v = '' then perform private.fail('Identifiant ou adresse du tournoi externe manquant.', 'requete_invalide'); end if;
  if t.platform = 'lichess' then
    m := coalesce((regexp_match(v, 'lichess\.org/(?:tournament|swiss)/([A-Za-z0-9]{8})'))[1], (regexp_match(v, '^([A-Za-z0-9]{8})$'))[1]);
  else
    m := coalesce((regexp_match(v, 'chess\.com/tournament/(?:live/)?([A-Za-z0-9_-]+)'))[1], (regexp_match(v, '^([A-Za-z0-9_-]{3,})$'))[1]);
  end if;
  if m is null then perform private.fail('Adresse ou identifiant de tournoi non reconnu.', 'requete_invalide'); end if;
  return public.tournament_set_external(p_id, m, null, private.current_actor());
end $$;

-- ------------------------------------------------------------------ inscriptions
create function private.register(p_tournament bigint, p_player uuid, p_from_cache boolean, p_actor text) returns jsonb
language plpgsql as $$
declare
  t public.tournaments; p public.players; acc public.external_accounts; rt record; ex public.registrations;
  v_count integer; v_status text; v_now timestamptz := now();
  v_stale interval := make_interval(hours => public.setting_num('stale_after_hours', 48)::int);
  v_rating integer; v_collected timestamptz; v_user text;
begin
  select * into t from public.tournaments where id = p_tournament;
  if not found or t.status = 'draft' then perform private.fail('Tournoi introuvable.', 'introuvable'); end if;
  if t.status <> 'registration_open' then perform private.fail('Les inscriptions ne sont pas ouvertes.', 'conflit'); end if;
  if t.registration_opens_at is not null and v_now < t.registration_opens_at then perform private.fail('Les inscriptions ne sont pas encore ouvertes.', 'conflit'); end if;
  if t.registration_closes_at is not null and v_now > t.registration_closes_at then perform private.fail('Les inscriptions sont closes.', 'conflit'); end if;
  select * into p from public.players where id = p_player;
  if not found then perform private.fail('Joueur introuvable.', 'introuvable'); end if;
  if p.status <> 'active' then perform private.fail('Profil non actif : inscription impossible.', 'interdit'); end if;

  if t.venue = 'online' then
    select * into acc from public.external_accounts where player_id = p_player and platform = t.platform and status = 'verified';
    if not found then
      perform private.fail('Associez et vérifiez votre compte ' || private.platform_label(t.platform) || ' avant de vous inscrire.', 'compte_non_verifie');
    end if;
    select rating, collected_at into rt from public.external_ratings where account_id = acc.id and category = t.category order by collected_at desc, id desc limit 1;
    if not found then
      perform private.fail('Aucun Elo ' || t.category || ' disponible sur ' || private.platform_label(t.platform) || ' : jouez des parties classées dans cette cadence.', 'elo_indisponible');
    end if;
    if v_now - rt.collected_at > v_stale then perform private.fail('Votre Elo n''a pas pu être actualisé. Réessayez dans quelques minutes.', 'elo_obsolete'); end if;
    if t.min_rating is not null and rt.rating < t.min_rating then perform private.fail('Elo ' || rt.rating || ' : minimum requis ' || t.min_rating || '.', 'elo_trop_bas'); end if;
    if t.max_rating is not null and rt.rating > t.max_rating then perform private.fail('Elo ' || rt.rating || ' : maximum autorisé ' || t.max_rating || '.', 'elo_trop_haut'); end if;
    v_rating := rt.rating; v_collected := rt.collected_at;
  end if;

  select * into ex from public.registrations where tournament_id = p_tournament and player_id = p_player;
  if found and ex.polyfun_status in ('registered','waitlist') then perform private.fail('Vous êtes déjà inscrit.', 'conflit'); end if;
  select count(*) into v_count from public.registrations where tournament_id = p_tournament and polyfun_status = 'registered';
  v_status := case when t.max_participants is not null and v_count >= t.max_participants then 'waitlist' else 'registered' end;
  if ex.id is not null then
    update public.registrations set polyfun_status = v_status, external_status = 'pending', rating_at_registration = v_rating,
           rating_collected_at = v_collected, rating_from_cache = p_from_cache, username = acc.username, updated_at = v_now where id = ex.id;
  else
    insert into public.registrations (tournament_id, player_id, polyfun_status, rating_at_registration, rating_collected_at, rating_from_cache, username)
    values (p_tournament, p_player, v_status, v_rating, v_collected, p_from_cache, acc.username);
  end if;
  perform private.audit(p_actor, 'tournament.register', 'tournament', p_tournament::text, null, null,
                        jsonb_build_object('status', v_status, 'rating', v_rating));
  perform private.notify(p_player, 'registration',
    case when v_status = 'registered' then 'Inscription confirmée : ' || t.name else 'Liste d''attente : ' || t.name end,
    case when v_status = 'registered' then
           case when t.venue = 'online' then 'Inscrit sur PolyFun. Rejoignez aussi le tournoi sur ' || private.platform_label(t.platform) || coalesce(' : ' || t.external_url, '') || '.'
                else 'Votre inscription est enregistrée.' end
         else 'Vous serez promu si une place se libère.' end);
  return jsonb_build_object('polyfun_status', v_status, 'external_status', 'pending', 'rating', v_rating, 'rating_collected_at', v_collected,
    'from_cache', p_from_cache, 'external_url', t.external_url,
    'next', case when t.venue = 'online' then 'Inscription PolyFun enregistrée. Il reste à rejoindre le tournoi sur ' || private.platform_label(t.platform) || ' avec le compte ' || acc.username || '.'
                 else 'Inscription enregistrée.' end);
end $$;

-- Appelée par l'Edge Function après un rafraîchissement en direct de l'Elo (ou à défaut depuis le cache).
create function public.register_tournament_for(p_tournament bigint, p_player uuid, p_from_cache boolean default false) returns jsonb
language sql security definer set search_path = public as $$
  select private.register(p_tournament, p_player, p_from_cache, 'joueur:' || p_player)
$$;

-- Inscription directe du joueur connecté (tournois du club ; en ligne : Elo issu de la dernière synchronisation).
create function public.register_tournament(p_tournament bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_player uuid := public.current_player_id();
begin
  if v_player is null then perform private.fail('Connectez-vous pour vous inscrire.', 'non_authentifie'); end if;
  return private.register(p_tournament, v_player, true, 'joueur:' || v_player);
end $$;

create function public.withdraw_tournament(p_tournament bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_player uuid := public.current_player_id(); t public.tournaments; r public.registrations; nxt record;
begin
  if v_player is null then perform private.fail('Connectez-vous pour gérer vos inscriptions.', 'non_authentifie'); end if;
  select * into t from public.tournaments where id = p_tournament;
  if not found then perform private.fail('Tournoi introuvable.', 'introuvable'); end if;
  if t.status not in ('registration_open','registration_closed','published') then perform private.fail('Retrait impossible à ce stade.', 'conflit'); end if;
  select * into r from public.registrations where tournament_id = p_tournament and player_id = v_player and polyfun_status in ('registered','waitlist');
  if not found then perform private.fail('Aucune inscription active.', 'introuvable'); end if;
  update public.registrations set polyfun_status = 'withdrawn', updated_at = now() where id = r.id;
  if r.polyfun_status = 'registered' and t.max_participants is not null then
    select id, player_id into nxt from public.registrations where tournament_id = p_tournament and polyfun_status = 'waitlist' order by created_at, id limit 1;
    if found then
      update public.registrations set polyfun_status = 'registered', updated_at = now() where id = nxt.id;
      perform private.notify(nxt.player_id, 'registration', 'Place confirmée : ' || t.name, 'Une place s''est libérée : vous êtes inscrit.');
    end if;
  end if;
  perform private.audit('joueur:' || v_player, 'tournament.withdraw', 'tournament', p_tournament::text, null, jsonb_build_object('status', r.polyfun_status));
  return jsonb_build_object('ok', true);
end $$;

-- ------------------------------------------------------------------ parties : collecte, import, contestation
create function private.ts_of(p text) returns timestamptz language sql immutable as $$
  select case when p is null or p in ('', '0') then null
              when p ~ '^\d+$' then to_timestamp(p::bigint / 1000.0)
              else p::timestamptz end
$$;

-- Intègre des parties lues (collecte) ou saisies (import manuel). Une partie non vérifiable n'est jamais « confirmée ».
-- p_games : [{externalId, white, black, result, round?, playedAt?, status?}]
create function private.ingest_games(p_tournament bigint, p_games jsonb, p_source text, p_force_pending boolean default false) returns jsonb
language plpgsql as $$
declare
  t public.tournaments; g jsonb; ex public.tournament_games; w record; b record;
  v_status text; v_note text; v_ext text;
  added integer := 0; dups integer := 0; contested integer := 0; ignored integer := 0;
begin
  select * into t from public.tournaments where id = p_tournament;
  for g in select * from jsonb_array_elements(coalesce(p_games, '[]'::jsonb)) loop
    v_ext := g ->> 'externalId';
    continue when v_ext is null or (g ->> 'white') is null or (g ->> 'black') is null;
    select * into ex from public.tournament_games where platform = t.platform and external_game_id = v_ext;
    if found then
      continue when ex.tournament_id <> t.id;
      if ex.result = g ->> 'result' then dups := dups + 1; continue; end if;
      if ex.status <> 'contested' then
        update public.tournament_games set status = 'contested',
               note = 'Résultat contradictoire entre deux collectes (' || ex.result || ' puis ' || (g ->> 'result') || ')' where id = ex.id;
        perform private.anomaly('result_conflict', null, 'tournament_game',
                jsonb_build_object('tournamentId', t.id, 'gameId', ex.id, 'first', ex.result, 'second', g ->> 'result'));
        contested := contested + 1;
      end if;
      continue;
    end if;
    select a.player_id, (a.status = 'verified') as verified into w from public.registrations r
      join public.external_accounts a on a.player_id = r.player_id and a.platform = t.platform and a.status in ('verified','pending')
     where r.tournament_id = t.id and r.polyfun_status = 'registered' and a.username_lower = lower(g ->> 'white') limit 1;
    select a.player_id, (a.status = 'verified') as verified into b from public.registrations r
      join public.external_accounts a on a.player_id = r.player_id and a.platform = t.platform and a.status in ('verified','pending')
     where r.tournament_id = t.id and r.polyfun_status = 'registered' and a.username_lower = lower(g ->> 'black') limit 1;
    v_note := null;
    if w.player_id is null or b.player_id is null then
      v_status := 'ignored'; v_note := 'Joueur non inscrit sur PolyFun : sans effet sur l''Elo interne'; ignored := ignored + 1;
    elsif w.player_id = b.player_id then
      v_status := 'ignored'; v_note := 'Mêmes joueurs des deux côtés'; ignored := ignored + 1;
    elsif g ->> 'status' = 'void' then
      v_status := 'void'; v_note := 'Partie annulée ou non jouée';
    elsif p_force_pending or g ->> 'status' = 'pending' then
      v_status := 'pending'; v_note := case when p_force_pending then 'Import manuel : à vérifier (lien ou PGN)' else 'Résultat à confirmer (abandon)' end;
    elsif not w.verified or not b.verified then
      v_status := 'pending'; v_note := 'Compte non vérifié';
    else v_status := 'confirmed'; end if;
    insert into public.tournament_games (tournament_id, platform, external_game_id, round, white_username, black_username,
           white_player_id, black_player_id, result, status, note, source, played_at)
    values (t.id, t.platform, v_ext, (g ->> 'round')::int, g ->> 'white', g ->> 'black', w.player_id, b.player_id,
            g ->> 'result', v_status, v_note, p_source, private.ts_of(g ->> 'playedAt'));
    if v_status <> 'ignored' then added := added + 1; end if;
  end loop;
  return jsonb_build_object('added', added, 'duplicates', dups, 'contested', contested, 'ignored', ignored);
end $$;

-- Classement calculé depuis les parties confirmées (points, puis victoires, puis moins de parties).
create function private.compute_standings(p_tournament bigint) returns void language plpgsql as $$
begin
  delete from public.tournament_standings where tournament_id = p_tournament and source = 'calculé';
  insert into public.tournament_standings (tournament_id, username, player_id, rank, score, wins, draws, losses, source)
  select p_tournament, x.uname, x.pid, (row_number() over (order by x.score desc, x.wins desc, x.n asc, x.uname))::int,
         x.score, x.wins, x.draws, x.losses, 'calculé'
    from (select s.pid, max(s.uname) as uname, sum(s.pts) as score, count(*) filter (where s.pts = 1) as wins,
                 count(*) filter (where s.pts = 0.5) as draws, count(*) filter (where s.pts = 0) as losses, count(*) as n
            from (select g.white_player_id as pid, g.white_username as uname,
                         case g.result when '1-0' then 1.0 when '0-1' then 0.0 else 0.5 end as pts
                    from public.tournament_games g where g.tournament_id = p_tournament and g.status = 'confirmed'
                  union all
                  select g.black_player_id, g.black_username,
                         case g.result when '0-1' then 1.0 when '1-0' then 0.0 else 0.5 end
                    from public.tournament_games g where g.tournament_id = p_tournament and g.status = 'confirmed') s
           where s.pid is not null group by s.pid) x;
end $$;

-- Validation automatique si tout est cohérent ; sinon file de vérification.
create function private.evaluate(p_id bigint, p_actor text) returns jsonb
language plpgsql as $$
declare
  t public.tournaments; v_conf integer; v_pend integer; v_cont integer; v_usable integer; v_review integer; v_ends timestamptz;
  v_giveup interval := make_interval(hours => public.setting_num('collect_giveup_hours', 48)::int);
begin
  select * into t from public.tournaments where id = p_id for update;
  if t.status in ('completed','cancelled') then return jsonb_build_object('status', t.status); end if;
  select count(*) filter (where status = 'confirmed'), count(*) filter (where status = 'pending'), count(*) filter (where status = 'contested')
    into v_conf, v_pend, v_cont from public.tournament_games where tournament_id = p_id;
  v_usable := v_conf + v_pend + v_cont; v_review := v_pend + v_cont;
  v_ends := t.starts_at + make_interval(mins => t.duration_minutes);
  if v_usable = 0 then
    if now() - v_ends > v_giveup and t.status <> 'results_review' then
      perform private.set_status(t, 'results_review', p_actor, 'Aucune partie récupérée dans le délai : saisie ou import manuel requis');
      return jsonb_build_object('status', 'results_review', 'review', true);
    end if;
    if t.status = 'awaiting_results' then perform private.schedule_collect(t); end if;
    return jsonb_build_object('status', t.status, 'waiting', true);
  end if;
  if v_review > 0 then
    if t.status <> 'results_review' then perform private.set_status(t, 'results_review', p_actor, v_review || ' partie(s) à vérifier'); end if;
    return jsonb_build_object('status', 'results_review', 'review', true, 'pending', v_pend, 'contested', v_cont);
  end if;
  perform private.finalize(p_id, p_actor, 'Validation automatique : résultats cohérents');
  return jsonb_build_object('status', 'completed', 'auto', true);
end $$;

create function private.schedule_collect(t public.tournaments) returns void language plpgsql as $$
declare v_ends timestamptz := t.starts_at + make_interval(mins => t.duration_minutes);
begin
  if now() - v_ends > make_interval(hours => public.setting_num('collect_giveup_hours', 48)::int) then return; end if;
  if t.external_id is null then return; end if;
  perform private.enqueue_job('collect_tournament', p_tournament => t.id, p_platform => t.platform,
          p_run_after => now() + make_interval(mins => public.setting_num('collect_retry_minutes', 15)::int), p_dedupe => true);
end $$;

create function private.finalize(p_id bigint, p_actor text, p_reason text) returns public.tournaments
language plpgsql as $$
declare t public.tournaments; r record; v_summary jsonb;
begin
  select * into t from public.tournaments where id = p_id for update;
  if t.status = 'completed' then return t; end if;
  if t.status not in ('awaiting_results','results_review','in_progress') then perform private.fail('Ce tournoi ne peut pas être finalisé à ce stade.', 'conflit'); end if;
  perform private.set_status(t, 'completed', p_actor, p_reason);
  update public.tournaments set completed_at = now() where id = p_id;
  if t.venue = 'online' then
    if not exists (select 1 from public.tournament_standings where tournament_id = p_id) then perform private.compute_standings(p_id); end if;
    v_summary := private.rebuild_internal_ratings();
    perform private.audit(p_actor, 'ratings.rebuild', 'internal_ratings', p_id::text, 'Fin du tournoi #' || p_id, null, v_summary);
  end if;
  for r in select player_id from public.registrations where tournament_id = p_id and polyfun_status = 'registered' loop
    perform private.notify(r.player_id, 'results', 'Résultats publiés : ' || t.name,
      case when t.venue = 'online' then 'Consultez le classement du tournoi et votre Elo compétitif.' else 'Consultez le classement du tournoi.' end);
  end loop;
  perform private.notify(null, 'ranking', 'Classements mis à jour après ' || t.name, '', true);
  select * into t from public.tournaments where id = p_id;
  return t;
end $$;

create function public.finalize_tournament(p_id bigint, p_reason text) returns public.tournaments
language plpgsql security definer set search_path = public as $$
begin
  perform private.require_admin();
  if p_reason is null or btrim(p_reason) = '' then perform private.fail('Un motif est obligatoire.', 'requete_invalide'); end if;
  return private.finalize(p_id, private.current_actor(), p_reason);
end $$;

-- Application d'une collecte (lecture faite par l'Edge Function) :
-- p_data = {state, players:[usernames], games:[...], standings:[{rank,username,score,performance}]|null}
create function public.tournament_collect_apply(p_id bigint, p_data jsonb, p_job bigint default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments; r record; s jsonb; v_seen text[]; v_stat jsonb; v_state text := p_data ->> 'state'; v_pid uuid;
begin
  select * into t from public.tournaments where id = p_id for update;
  if not found then perform private.fail('Tournoi introuvable.', 'introuvable'); end if;
  if t.external_id is null then
    perform private.log_sync(p_job, 'warn', t.platform, 'Tournoi #' || p_id || ' sans identifiant externe : collecte impossible');
    return jsonb_build_object('skipped', true);
  end if;
  if t.status in ('completed','cancelled','draft','published') then return jsonb_build_object('skipped', true); end if;
  update public.tournaments set external_state = v_state, last_collected_at = now(), collect_attempts = collect_attempts + 1 where id = p_id;

  -- « Inscrit sur le tournoi externe » : état distinct du statut PolyFun.
  select coalesce(array_agg(lower(x)), '{}') into v_seen from jsonb_array_elements_text(coalesce(p_data -> 'players', '[]'::jsonb)) x;
  for r in select id, username from public.registrations where tournament_id = p_id and polyfun_status = 'registered' loop
    if lower(coalesce(r.username, '')) = any (v_seen) then
      update public.registrations set external_status = 'confirmed', updated_at = now() where id = r.id;
    elsif v_state = 'finished' then
      update public.registrations set external_status = 'absent', updated_at = now() where id = r.id;
    end if;
  end loop;

  if jsonb_typeof(p_data -> 'standings') = 'array' and jsonb_array_length(p_data -> 'standings') > 0 then
    delete from public.tournament_standings where tournament_id = p_id and source = t.platform;
    for s in select * from jsonb_array_elements(p_data -> 'standings') loop
      select a.player_id into v_pid from public.registrations g
        join public.external_accounts a on a.player_id = g.player_id and a.platform = t.platform and a.status in ('verified','pending')
       where g.tournament_id = p_id and g.polyfun_status = 'registered' and a.username_lower = lower(s ->> 'username') limit 1;
      insert into public.tournament_standings (tournament_id, username, player_id, rank, score, performance, source)
      values (p_id, s ->> 'username', v_pid, (s ->> 'rank')::int, (s ->> 'score')::double precision, (s ->> 'performance')::int, t.platform)
      on conflict (tournament_id, source, lower(username)) where username is not null do nothing;
    end loop;
  end if;

  v_stat := private.ingest_games(p_id, p_data -> 'games', t.platform, false);
  perform private.log_sync(p_job, 'info', t.platform,
    'Tournoi #' || p_id || ' : ' || (v_stat ->> 'added') || ' parties ajoutées, ' || (v_stat ->> 'duplicates') || ' doublons, '
    || (v_stat ->> 'contested') || ' contestées, ' || (v_stat ->> 'ignored') || ' ignorées');
  if v_state = 'finished' then
    return jsonb_build_object('state', 'finished') || private.evaluate(p_id, 'système');
  end if;
  if t.status = 'awaiting_results' then perform private.schedule_collect(t); end if;
  return jsonb_build_object('state', v_state) || v_stat;
end $$;

-- Décision d'un administrateur sur une partie : confirmer, annuler, remettre en attente ou corriger le résultat.
create function public.resolve_game(p_game bigint, p_status text, p_result text, p_reason text) returns public.tournament_games
language plpgsql security definer set search_path = public as $$
declare g public.tournament_games; t public.tournaments; v_actor text := private.current_actor(); v_next_status text; v_next_result text; v_sum jsonb;
begin
  perform private.require_admin();
  select * into g from public.tournament_games where id = p_game;
  if not found then perform private.fail('Partie introuvable.', 'introuvable'); end if;
  if p_reason is null or char_length(btrim(p_reason)) < 3 then perform private.fail('Un motif est obligatoire.', 'requete_invalide'); end if;
  if p_status is not null and p_status not in ('confirmed','void','contested','pending','ignored') then perform private.fail('Statut invalide.', 'requete_invalide'); end if;
  if p_result is not null and p_result not in ('1-0','0-1','1/2-1/2') then perform private.fail('Résultat invalide.', 'requete_invalide'); end if;
  v_next_status := coalesce(p_status, g.status); v_next_result := coalesce(p_result, g.result);
  if v_next_status = 'confirmed' and (g.white_player_id is null or g.black_player_id is null) then
    perform private.fail('Les deux joueurs doivent être des membres inscrits pour confirmer cette partie.', 'conflit');
  end if;
  update public.tournament_games set status = v_next_status, result = v_next_result, validated_by = v_actor, validated_at = now(), note = p_reason where id = p_game;
  perform private.audit(v_actor, 'game.resolve', 'tournament_game', p_game::text, p_reason,
    jsonb_build_object('status', g.status, 'result', g.result), jsonb_build_object('status', v_next_status, 'result', v_next_result));
  select * into t from public.tournaments where id = g.tournament_id;
  if t.status = 'completed' then   -- correction après publication : tout est recalculé (déterministe)
    perform private.compute_standings(t.id);
    v_sum := private.rebuild_internal_ratings();
    perform private.audit(v_actor, 'ratings.rebuild', 'internal_ratings', t.id::text, 'Correction de la partie #' || p_game, null, v_sum);
  elsif t.status = 'results_review' then
    perform private.evaluate(t.id, v_actor);
  end if;
  select * into g from public.tournament_games where id = p_game;
  return g;
end $$;

-- Un joueur concerné peut contester un résultat : il sort du calcul Elo jusqu'à décision d'un administrateur.
create function public.contest_game(p_game bigint, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_player uuid := public.current_player_id(); g public.tournament_games; t public.tournaments;
begin
  if v_player is null then perform private.fail('Connectez-vous pour contester un résultat.', 'non_authentifie'); end if;
  select * into g from public.tournament_games where id = p_game;
  if not found then perform private.fail('Partie introuvable.', 'introuvable'); end if;
  if g.white_player_id is distinct from v_player and g.black_player_id is distinct from v_player then
    perform private.fail('Seuls les joueurs de la partie peuvent la contester.', 'interdit');
  end if;
  if p_reason is null or char_length(btrim(p_reason)) < 5 then perform private.fail('Expliquez brièvement la contestation.', 'requete_invalide'); end if;
  update public.tournament_games set status = 'contested', note = 'Contesté par un joueur : ' || p_reason where id = p_game;
  perform private.audit('joueur:' || v_player, 'game.contest', 'tournament_game', p_game::text, p_reason,
                        jsonb_build_object('status', g.status), jsonb_build_object('status', 'contested'));
  select * into t from public.tournaments where id = g.tournament_id;
  if t.status = 'completed' then
    perform private.rebuild_internal_ratings();
    perform private.audit('système', 'ratings.rebuild', 'internal_ratings', t.id::text, 'Contestation de la partie #' || p_game);
  end if;
  perform private.notify(null, 'results', 'Résultat contesté', 'Partie #' || p_game || ' du tournoi « ' || t.name || ' »');
  return jsonb_build_object('status', 'contested');
end $$;

-- Import manuel (secours Chess.com) : toujours « en attente » jusqu'à vérification par un administrateur.
create function public.import_games(p_tournament bigint, p_games jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.tournaments; g jsonb; i integer := 0; v_clean jsonb := '[]'::jsonb; v_ext text; v_stat jsonb;
begin
  perform private.require_admin();
  select * into t from public.tournaments where id = p_tournament;
  if not found then perform private.fail('Tournoi introuvable.', 'introuvable'); end if;
  if t.venue <> 'online' then perform private.fail('L''import de parties concerne les tournois en ligne.', 'requete_invalide'); end if;
  if jsonb_typeof(p_games) <> 'array' or jsonb_array_length(p_games) = 0 or jsonb_array_length(p_games) > 500 then
    perform private.fail('Liste de parties invalide (1 à 500).', 'requete_invalide');
  end if;
  for g in select * from jsonb_array_elements(p_games) loop
    i := i + 1;
    v_ext := coalesce((regexp_match(coalesce(g ->> 'url', ''), '([^/?#]+)/?(?:[?#].*)?$'))[1], g ->> 'external_id');
    if (g ->> 'result') not in ('1-0','0-1','1/2-1/2') or coalesce(g ->> 'white', '') = '' or coalesce(g ->> 'black', '') = '' or v_ext is null then
      perform private.fail('Partie ' || i || ' incomplète (blancs, noirs, résultat et lien ou identifiant requis).', 'requete_invalide');
    end if;
    v_clean := v_clean || jsonb_build_array(jsonb_build_object('externalId', v_ext, 'white', g ->> 'white', 'black', g ->> 'black',
      'result', g ->> 'result', 'round', g -> 'round', 'playedAt', g ->> 'played_at', 'status', 'pending'));
  end loop;
  v_stat := private.ingest_games(p_tournament, v_clean, 'manuel', true);
  perform private.audit(private.current_actor(), 'tournament.import_games', 'tournament', p_tournament::text, 'Import manuel de parties', null, v_stat);
  return v_stat;
end $$;

-- Reconstruction complète de l'Elo compétitif (administrateurs, motif obligatoire).
create function public.rebuild_ratings(p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  perform private.require_admin();
  if p_reason is null or btrim(p_reason) = '' then perform private.fail('Un motif est obligatoire.', 'requete_invalide'); end if;
  v := private.rebuild_internal_ratings();
  perform private.audit(private.current_actor(), 'ratings.rebuild', 'internal_ratings', null, p_reason, null, v);
  return v;
end $$;

-- ------------------------------------------------------------------ automatisme du cycle de vie (appelé chaque minute)
create function private.tournaments_tick() returns void language plpgsql as $$
declare t public.tournaments; r record; v_ends timestamptz; v_tag text;
begin
  for t in select * from public.tournaments where status in ('published','registration_open','registration_closed','in_progress','awaiting_results') loop
    v_ends := t.starts_at + make_interval(mins => t.duration_minutes);
    begin
      if t.status = 'published' and t.registration_opens_at is not null and now() >= t.registration_opens_at
         and (t.venue = 'in_person' or t.platform = 'lichess' or t.external_id is not null) then
        perform private.transition(t.id, 'registration_open', 'système', 'Ouverture planifiée');
      elsif t.status = 'registration_open' and now() >= t.registration_closes_at then
        perform private.transition(t.id, 'registration_closed', 'système', 'Clôture planifiée');
      elsif t.status = 'registration_closed' and now() >= t.starts_at then
        perform private.transition(t.id, 'in_progress', 'système', 'Début du tournoi');
      elsif t.status = 'in_progress' and now() >= v_ends then
        perform private.transition(t.id, 'awaiting_results', 'système', 'Fin du tournoi');
      elsif t.status = 'awaiting_results' and t.venue = 'online' then
        perform private.evaluate(t.id, 'système');
      end if;
      -- Rappel moins d'une heure avant le début.
      if t.status in ('registration_open','registration_closed') and t.starts_at > now() and t.starts_at - now() <= interval '1 hour' then
        v_tag := '[#' || t.id || ']';
        if not exists (select 1 from public.notifications where kind = 'tournament_soon' and body like '%' || v_tag || '%') then
          for r in select player_id from public.registrations where tournament_id = t.id and polyfun_status = 'registered' loop
            perform private.notify(r.player_id, 'tournament_soon', 'Tournoi imminent : ' || t.name, 'Début dans moins d''une heure ' || v_tag);
          end loop;
          perform private.notify(null, 'tournament_soon', 'Tournoi imminent : ' || t.name, 'Début dans moins d''une heure ' || v_tag);
        end if;
      end if;
    exception when others then
      perform private.log_sync(null, 'error', t.platform, 'Automatisme tournoi #' || t.id || ' : ' || sqlerrm);
    end;
  end loop;
end $$;

-- Vue d'ensemble publique : inscrits, liste d'attente et vainqueur (premier du classement).
create view public.tournament_overview with (security_invoker = true) as
select t.*,
       (select count(*) from public.registrations r where r.tournament_id = t.id and r.polyfun_status = 'registered')::int as registered,
       (select count(*) from public.registrations r where r.tournament_id = t.id and r.polyfun_status = 'waitlist')::int as waitlisted,
       (select coalesce(p.display_name, s.username) from public.tournament_standings s left join public.players p on p.id = s.player_id
         where s.tournament_id = t.id and s.rank = 1
         order by case s.source when 'manuel' then 0 when 'calculé' then 2 else 1 end limit 1) as winner
  from public.tournaments t;
