-- Gestion des rondes pour les tournois disputés au club.
-- Les appariements restent séparés des parties en ligne et ne modifient jamais l'Elo PolyChess.

alter table public.tournaments drop constraint if exists tournaments_format_check;
alter table public.tournaments add constraint tournaments_format_check
  check (format in ('arena','swiss','round_robin','knockout','other'));

create or replace function private.tournaments_validate() returns trigger language plpgsql as $$
declare v_user boolean := current_user in ('authenticated', 'anon');
begin
  new.name := btrim(new.name);
  if char_length(new.name) < 3 or char_length(new.name) > 80 then
    perform private.fail('Le nom du tournoi doit contenir entre 3 et 80 caractères.', 'requete_invalide');
  end if;
  if new.venue = 'in_person' then
    new.platform := null;
    new.rated_internally := false;
    if new.format not in ('swiss','round_robin','knockout','other') then
      perform private.fail('Choisissez un format de tournoi en présentiel.', 'requete_invalide');
    end if;
  else
    if new.platform is null then perform private.fail('Plateforme invalide.', 'requete_invalide'); end if;
    if new.category is null or new.category not in ('bullet','blitz','rapid') then perform private.fail('Cadence invalide.', 'requete_invalide'); end if;
    if new.format not in ('arena','swiss') then perform private.fail('Format invalide (arène ou système suisse).', 'requete_invalide'); end if;
    if new.duration_minutes > 1440 then perform private.fail('Durée : entre 5 et 1440 minutes.', 'requete_invalide'); end if;
    if new.format = 'swiss' and (new.rounds is null or new.rounds < 1) then
      perform private.fail('Un tournoi suisse en ligne nécessite un nombre de rondes.', 'requete_invalide');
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
    new.external_state := old.external_state; new.collect_attempts := old.collect_attempts;
    new.last_collected_at := old.last_collected_at; new.completed_at := old.completed_at;
    new.created_by := old.created_by; new.external_url := old.external_url;
    if new.external_id is distinct from old.external_id then new.external_id := old.external_id; end if;
  end if;
  return new;
end; $$;

alter table public.tournament_standings
  add column if not exists buchholz double precision,
  add column if not exists sonneborn_berger double precision;

create table public.tournament_entries (
  id bigint generated always as identity primary key,
  tournament_id bigint not null references public.tournaments(id) on delete cascade,
  player_id uuid references public.players(id) on delete set null,
  display_name text not null check (char_length(btrim(display_name)) between 2 and 100),
  rating integer,
  seed integer not null,
  created_at timestamptz not null default now()
);
create unique index tournament_entries_player_unique
  on public.tournament_entries(tournament_id, player_id) where player_id is not null;
create index tournament_entries_tournament_seed
  on public.tournament_entries(tournament_id, seed, id);

create table public.tournament_pairings (
  id bigint generated always as identity primary key,
  tournament_id bigint not null references public.tournaments(id) on delete cascade,
  round_number integer not null check (round_number > 0),
  board integer not null check (board > 0),
  white_entry_id bigint not null references public.tournament_entries(id) on delete cascade,
  black_entry_id bigint references public.tournament_entries(id) on delete cascade,
  is_bye boolean not null default false,
  result text,
  updated_at timestamptz not null default now(),
  updated_by text,
  constraint tournament_pairing_result_chk check (
    (is_bye and black_entry_id is null and result = 'bye')
    or (not is_bye and black_entry_id is not null and (result is null or result in ('1-0','0-1','1/2-1/2')))
  ),
  constraint tournament_pairing_players_chk check (black_entry_id is null or black_entry_id <> white_entry_id),
  unique (tournament_id, round_number, board)
);
create index tournament_pairings_round
  on public.tournament_pairings(tournament_id, round_number, board);

alter table public.tournament_entries enable row level security;
alter table public.tournament_pairings enable row level security;
drop policy if exists tournament_entries_read on public.tournament_entries;
create policy tournament_entries_read on public.tournament_entries for select to anon, authenticated
  using (public.is_admin() or exists (
    select 1 from public.tournaments t where t.id = tournament_id and t.status <> 'draft'
  ));
drop policy if exists tournament_pairings_read on public.tournament_pairings;
create policy tournament_pairings_read on public.tournament_pairings for select to anon, authenticated
  using (public.is_admin() or exists (
    select 1 from public.tournaments t where t.id = tournament_id and t.status <> 'draft'
  ));
grant select on public.tournament_entries, public.tournament_pairings to anon, authenticated;

create or replace function private.rebuild_pairing_standings(p_tournament bigint) returns void
language plpgsql as $$
begin
  delete from public.tournament_standings
   where tournament_id = p_tournament and source = 'appariements';

  insert into public.tournament_standings
    (tournament_id, username, player_id, rank, score, wins, draws, losses, performance, source, buchholz, sonneborn_berger)
  with game_scores as (
    select p.white_entry_id as entry_id, p.black_entry_id as opponent_id,
           case p.result when '1-0' then 1.0 when '0-1' then 0.0 when '1/2-1/2' then 0.5 else 0.0 end as points,
           (p.result = '1-0')::int as wins, (p.result = '1/2-1/2')::int as draws,
           (p.result = '0-1')::int as losses
      from public.tournament_pairings p
     where p.tournament_id = p_tournament and not p.is_bye and p.result is not null
    union all
    select p.black_entry_id, p.white_entry_id,
           case p.result when '0-1' then 1.0 when '1-0' then 0.0 when '1/2-1/2' then 0.5 else 0.0 end,
           (p.result = '0-1')::int, (p.result = '1/2-1/2')::int, (p.result = '1-0')::int
      from public.tournament_pairings p
     where p.tournament_id = p_tournament and not p.is_bye and p.result is not null
    union all
    select p.white_entry_id, null::bigint, 1.0, 1, 0, 0
      from public.tournament_pairings p
     where p.tournament_id = p_tournament and p.is_bye
  ), totals as (
    select entry_id, sum(points)::double precision as score,
           sum(wins)::int as wins, sum(draws)::int as draws, sum(losses)::int as losses
      from game_scores group by entry_id
  ), tie_breaks as (
    select g.entry_id,
           sum(coalesce(op.score, 0))::double precision as buchholz,
           sum(coalesce(op.score, 0) * g.points)::double precision as sonneborn_berger
      from game_scores g
      left join totals op on op.entry_id = g.opponent_id
     group by g.entry_id
  ), ranked as (
    select e.tournament_id, e.player_id,
           case when e.player_id is null then e.display_name else null end as username,
           e.display_name, e.rating,
           coalesce(s.score, 0)::double precision as score,
           coalesce(s.wins, 0)::int as wins,
           coalesce(s.draws, 0)::int as draws,
           coalesce(s.losses, 0)::int as losses,
           coalesce(tb.buchholz, 0)::double precision as buchholz,
           coalesce(tb.sonneborn_berger, 0)::double precision as sonneborn_berger,
           row_number() over (
             order by coalesce(s.score, 0) desc,
                      coalesce(tb.buchholz, 0) desc,
                      coalesce(tb.sonneborn_berger, 0) desc,
                      coalesce(s.wins, 0) desc,
                      e.rating desc nulls last,
                      lower(e.display_name), e.id
           )::int as position
      from public.tournament_entries e
      left join totals s on s.entry_id = e.id
      left join tie_breaks tb on tb.entry_id = e.id
     where e.tournament_id = p_tournament
  )
  select r.tournament_id, r.username, r.player_id, r.position, r.score, r.wins, r.draws,
         r.losses, null, 'appariements', r.buchholz, r.sonneborn_berger
    from ranked r;
end; $$;

create function public.tournament_set_pairing_entries(p_tournament bigint, p_entries jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments;
  item jsonb;
  v_player uuid;
  v_name text;
  v_rating integer;
  v_count integer := 0;
  v_seed integer := 0;
  v_seen_players uuid[] := array[]::uuid[];
begin
  perform private.require_admin();
  select * into t from public.tournaments where id = p_tournament for update;
  if not found then perform private.fail('Tournoi introuvable.', 'introuvable'); end if;
  if t.venue <> 'in_person' or t.format not in ('swiss','round_robin','knockout') then
    perform private.fail('Les listes de joueurs sont réservées aux tournois en présentiel à appariements.', 'requete_invalide');
  end if;
  if t.status in ('completed','cancelled') then perform private.fail('Ce tournoi est terminé.', 'conflit'); end if;
  if exists (select 1 from public.tournament_pairings where tournament_id = p_tournament) then
    perform private.fail('La liste est verrouillée après la création de la première ronde.', 'conflit');
  end if;
  if p_entries is null or jsonb_typeof(p_entries) is distinct from 'array' then
    perform private.fail('La liste des participants doit être un tableau.', 'requete_invalide');
  end if;
  if jsonb_array_length(p_entries) < 2 or jsonb_array_length(p_entries) > 256 then
    perform private.fail('Saisissez entre 2 et 256 participants.', 'requete_invalide');
  end if;
  if t.max_participants is not null and jsonb_array_length(p_entries) > t.max_participants then
    perform private.fail('La liste dépasse le nombre de places prévu pour ce tournoi.', 'requete_invalide');
  end if;

  delete from public.tournament_entries where tournament_id = p_tournament;
  for item in select value from jsonb_array_elements(p_entries) loop
    v_seed := v_seed + 1;
    v_player := nullif(item ->> 'player_id', '')::uuid;
    v_name := btrim(coalesce(item ->> 'name', ''));
    v_rating := nullif(item ->> 'rating', '')::integer;
    if v_player is not null then
      if v_player = any(v_seen_players) then perform private.fail('Un joueur figure plusieurs fois dans la liste.', 'requete_invalide'); end if;
      v_seen_players := array_append(v_seen_players, v_player);
      select p.display_name into v_name from public.players p
       where p.id = v_player and p.status = 'active' and not p.is_demo;
      if not found then perform private.fail('Un joueur sélectionné est introuvable ou inactif.', 'requete_invalide'); end if;
    elsif char_length(v_name) < 2 or char_length(v_name) > 100 then
      perform private.fail('Chaque nom de participant externe doit contenir entre 2 et 100 caractères.', 'requete_invalide');
    end if;
    if exists (
      select 1 from public.tournament_entries e
       where e.tournament_id = p_tournament and lower(e.display_name) = lower(v_name)
    ) then perform private.fail('Deux participants portent le même nom. Précisez leurs noms pour les distinguer.', 'requete_invalide'); end if;
    insert into public.tournament_entries(tournament_id, player_id, display_name, rating, seed)
    values (p_tournament, v_player, v_name, v_rating, v_seed);
    v_count := v_count + 1;
  end loop;

  update public.tournaments
     set rounds = case
       when format = 'swiss' then coalesce(rounds, ceil(log(2, v_count::numeric))::int)
       when format = 'round_robin' then case when v_count % 2 = 1 then v_count else v_count - 1 end
       when format = 'knockout' then ceil(log(2, v_count::numeric))::int
       else rounds end
   where id = p_tournament;
  perform private.audit(private.current_actor(), 'tournament.entries.set', 'tournament', p_tournament::text,
    'Liste de participants saisie', null, jsonb_build_object('participants', v_count));
  return jsonb_build_object('participants', v_count);
end; $$;

create function public.tournament_create_pairing_round(
  p_tournament bigint, p_round integer, p_pairings jsonb, p_allow_rematches boolean default false
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments;
  item jsonb;
  v_white bigint;
  v_black bigint;
  v_bye boolean;
  v_count integer;
  v_expected_round integer;
  v_byes integer;
  v_rematches integer := 0;
  v_board integer := 0;
  v_seen bigint[] := array[]::bigint[];
  v_expected bigint[];
  v_actual bigint[];
begin
  perform private.require_admin();
  select * into t from public.tournaments where id = p_tournament for update;
  if not found then perform private.fail('Tournoi introuvable.', 'introuvable'); end if;
  if t.venue <> 'in_person' or t.format not in ('swiss','round_robin','knockout') then
    perform private.fail('Ce tournoi ne prend pas en charge les rondes manuelles.', 'requete_invalide');
  end if;
  if t.status in ('completed','cancelled') then perform private.fail('Ce tournoi est terminé.', 'conflit'); end if;
  select count(*)::int into v_count from public.tournament_entries where tournament_id = p_tournament;
  if v_count < 2 then perform private.fail('Ajoutez au moins deux participants avant de créer une ronde.', 'requete_invalide'); end if;
  select coalesce(max(round_number), 0) + 1 into v_expected_round
    from public.tournament_pairings where tournament_id = p_tournament;
  if p_round <> v_expected_round then perform private.fail('Les rondes doivent être créées dans l''ordre.', 'conflit'); end if;
  if exists (select 1 from public.tournament_pairings where tournament_id = p_tournament and round_number = p_round - 1 and result is null) then
    perform private.fail('Enregistrez tous les résultats de la ronde précédente avant de continuer.', 'conflit');
  end if;
  if t.format in ('swiss','knockout') and p_round > coalesce(t.rounds, 0) then
    perform private.fail('Le nombre de rondes prévu est atteint.', 'conflit');
  end if;
  if t.format = 'round_robin' and p_round > (case when v_count % 2 = 1 then v_count else v_count - 1 end) then
    perform private.fail('Toutes les rondes toutes rondes ont déjà été créées.', 'conflit');
  end if;
  if p_pairings is null or jsonb_typeof(p_pairings) is distinct from 'array' then
    perform private.fail('La liste des appariements doit être un tableau.', 'requete_invalide');
  end if;
  if jsonb_array_length(p_pairings) < 1 or jsonb_array_length(p_pairings) > 128 then
    perform private.fail('Liste d''appariements invalide.', 'requete_invalide');
  end if;

  for item in select value from jsonb_array_elements(p_pairings) loop
    v_white := nullif(item ->> 'white_entry_id', '')::bigint;
    v_black := nullif(item ->> 'black_entry_id', '')::bigint;
    v_bye := coalesce((item ->> 'is_bye')::boolean, false);
    if v_white is null or (v_bye and v_black is not null) or (not v_bye and v_black is null) then
      perform private.fail('Chaque confrontation doit contenir deux joueurs, sauf une exemption.', 'requete_invalide');
    end if;
    if v_white = v_black then perform private.fail('Un joueur ne peut pas être apparié contre lui-même.', 'requete_invalide'); end if;
    if not exists (select 1 from public.tournament_entries e where e.id = v_white and e.tournament_id = p_tournament)
       or (v_black is not null and not exists (select 1 from public.tournament_entries e where e.id = v_black and e.tournament_id = p_tournament)) then
      perform private.fail('Un participant de la ronde n''appartient pas à ce tournoi.', 'requete_invalide');
    end if;
    if v_white = any(v_seen) or (v_black is not null and v_black = any(v_seen)) then
      perform private.fail('Un joueur apparaît plusieurs fois dans cette ronde.', 'requete_invalide');
    end if;
    v_seen := array_append(v_seen, v_white);
    if v_black is not null then v_seen := array_append(v_seen, v_black); end if;
    v_board := v_board + 1;
    insert into public.tournament_pairings
      (tournament_id, round_number, board, white_entry_id, black_entry_id, is_bye, result)
    values (p_tournament, p_round, v_board, v_white, v_black, v_bye, case when v_bye then 'bye' else null end);
  end loop;

  select count(*) filter (where is_bye)::int into v_byes
    from public.tournament_pairings where tournament_id = p_tournament and round_number = p_round;

  if t.format in ('swiss','round_robin') then
    select array_agg(x.id order by x.id) into v_actual
      from (select distinct unnest(v_seen) as id) x;
    select array_agg(e.id order by e.id) into v_expected
      from public.tournament_entries e where e.tournament_id = p_tournament;
    if v_actual is distinct from v_expected then perform private.fail('Chaque participant doit jouer ou recevoir une exemption à cette ronde.', 'requete_invalide'); end if;
    if v_byes <> (v_count % 2) then perform private.fail('Une ronde doit attribuer une exemption si, et seulement si, le nombre de joueurs est impair.', 'requete_invalide'); end if;

    select count(distinct cur.id)::int into v_rematches
      from public.tournament_pairings cur
      join public.tournament_pairings old
        on old.tournament_id = cur.tournament_id and old.round_number < cur.round_number
       and old.black_entry_id is not null
       and ((old.white_entry_id = cur.white_entry_id and old.black_entry_id = cur.black_entry_id)
         or (old.white_entry_id = cur.black_entry_id and old.black_entry_id = cur.white_entry_id))
     where cur.tournament_id = p_tournament and cur.round_number = p_round and not cur.is_bye;
    if t.format = 'round_robin' and v_rematches > 0 then
      perform private.fail('Un tournoi toutes rondes ne peut pas répéter une confrontation.', 'conflit');
    end if;
    if t.format = 'swiss' and v_rematches > 0 and not p_allow_rematches then
      perform private.fail('Cette ronde contient une revanche. Confirmez sa création si aucun appariement inédit ne convient.', 'conflit');
    end if;
  else
    if p_round = 1 then
      select array_agg(e.id order by e.id) into v_expected
        from public.tournament_entries e where e.tournament_id = p_tournament;
    else
      if exists (select 1 from public.tournament_pairings where tournament_id = p_tournament and round_number = p_round - 1 and result is null) then
        perform private.fail('La ronde précédente doit être terminée.', 'conflit');
      end if;
      select array_agg(x.id order by x.id) into v_expected
        from (
          select distinct case
            when p.is_bye or p.result = '1-0' then p.white_entry_id
            when p.result = '0-1' then p.black_entry_id
            else p.white_entry_id
          end as id
          from public.tournament_pairings p
          where p.tournament_id = p_tournament and p.round_number = p_round - 1
        ) x;
    end if;
    select array_agg(x.id order by x.id) into v_actual from (select distinct unnest(v_seen) as id) x;
    if v_actual is distinct from v_expected then
      perform private.fail('Les participants de cette ronde ne correspondent pas aux joueurs qualifiés.', 'conflit');
    end if;
    if p_round > 1 and v_byes > 0 and v_count > 2 then
      perform private.fail('Une exemption ne peut apparaître qu''au premier tour du tableau éliminatoire.', 'requete_invalide');
    end if;
  end if;

  perform private.rebuild_pairing_standings(p_tournament);
  perform private.audit(private.current_actor(), 'tournament.pairings.create', 'tournament', p_tournament::text,
    'Nouvelle ronde créée', null, jsonb_build_object('round', p_round, 'pairings', jsonb_array_length(p_pairings), 'rematches', v_rematches));
  return jsonb_build_object('round', p_round, 'pairings', jsonb_array_length(p_pairings), 'rematches', v_rematches);
end; $$;

create function public.tournament_record_pairing_result(
  p_pairing bigint, p_result text, p_reason text default null, p_invalidate_future boolean default false
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  g public.tournament_pairings;
  t public.tournaments;
  v_future_rounds integer := 0;
  v_old text;
begin
  perform private.require_admin();
  if p_result is null or p_result not in ('1-0','0-1','1/2-1/2') then perform private.fail('Choisissez une victoire blanche, une victoire noire ou une nulle.', 'requete_invalide'); end if;
  select * into g from public.tournament_pairings where id = p_pairing for update;
  if not found then perform private.fail('Confrontation introuvable.', 'introuvable'); end if;
  select * into t from public.tournaments where id = g.tournament_id for update;
  if t.status in ('completed','cancelled') then perform private.fail('Ce tournoi est terminé.', 'conflit'); end if;
  if g.is_bye then perform private.fail('Une exemption vaut déjà un point et ne peut pas être modifiée.', 'conflit'); end if;
  if g.result is not null and (p_reason is null or btrim(p_reason) = '') then
    perform private.fail('Indiquez le motif de correction du résultat.', 'requete_invalide');
  end if;
  if g.result is not distinct from p_result then perform private.fail('Ce résultat est déjà enregistré.', 'conflit'); end if;

  select count(distinct round_number)::int into v_future_rounds
    from public.tournament_pairings
   where tournament_id = g.tournament_id and round_number > g.round_number;
  if t.format = 'knockout' and v_future_rounds > 0 then
    if not p_invalidate_future then
      perform private.fail('Une correction invalidera les rondes éliminatoires suivantes. Confirmez pour les supprimer et les recréer.', 'conflit');
    end if;
    delete from public.tournament_pairings
     where tournament_id = g.tournament_id and round_number > g.round_number;
  end if;
  v_old := g.result;
  update public.tournament_pairings
     set result = p_result, updated_at = now(), updated_by = private.current_actor()
   where id = p_pairing;
  perform private.rebuild_pairing_standings(g.tournament_id);
  perform private.audit(private.current_actor(), 'tournament.pairing.result', 'pairing', p_pairing::text,
    coalesce(nullif(btrim(p_reason), ''), 'Résultat saisi'),
    jsonb_build_object('result', v_old),
    jsonb_build_object('result', p_result, 'invalidated_rounds', v_future_rounds));
  return jsonb_build_object('result', p_result, 'invalidated_rounds', v_future_rounds);
end; $$;

grant execute on function public.tournament_set_pairing_entries(bigint, jsonb),
  public.tournament_create_pairing_round(bigint, integer, jsonb, boolean),
  public.tournament_record_pairing_result(bigint, text, text, boolean) to authenticated;

create function public.ranking_period_progression(p_category text, p_start timestamptz, p_end timestamptz)
returns table (
  player_id uuid, name text, country text, photo text,
  start_rating double precision, peak double precision, rating double precision,
  gain double precision, games integer, snapshots integer
)
language plpgsql stable security definer set search_path = public as $$
begin
  if p_category is null or p_category not in ('all','bullet','blitz','rapid') then
    perform private.fail('Cadence inconnue.', 'requete_invalide');
  end if;
  if p_start is null or p_end is null or p_end <= p_start or p_end > now() + interval '1 day'
     or p_end - p_start > interval '10 years' then
    perform private.fail('Période invalide : choisissez une plage passée de moins de dix ans.', 'requete_invalide');
  end if;
  return query
  with period_rows as (
    select s.player_id, s.start_rating, s.peak, s.final_rating, s.games_delta, s.snapshots
      from public.period_stats(p_start, p_end) s
     where p_category = 'all' or s.category = p_category
  ), players_period as (
    select r.player_id,
           avg(r.start_rating)::double precision as start_rating,
           max(r.peak)::double precision as peak,
           avg(r.final_rating)::double precision as rating,
           (avg(r.final_rating) - avg(r.start_rating))::double precision as gain,
           sum(r.games_delta)::int as games,
           sum(r.snapshots)::int as snapshots
      from period_rows r group by r.player_id
  )
  select p.id, p.display_name, p.country, p.photo, s.start_rating, s.peak, s.rating, s.gain, s.games, s.snapshots
    from players_period s
    join public.players p on p.id = s.player_id
   where p.is_public and p.status <> 'inactive' and not p.is_demo
   order by s.gain desc nulls last, s.rating desc nulls last, p.display_name;
end; $$;
grant execute on function public.ranking_period_progression(text, timestamptz, timestamptz) to anon, authenticated;

