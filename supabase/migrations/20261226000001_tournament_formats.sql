-- Formats de tournois en présentiel et conservation des appariements générés.
alter table public.tournaments drop constraint if exists tournaments_format_check;
alter table public.tournaments add constraint tournaments_format_check
  check (format in ('arena','swiss','round_robin','knockout','double_elimination','other'));

alter table public.tournament_standings add column if not exists buchholz double precision not null default 0;
alter table public.tournament_standings add column if not exists played_games integer not null default 0;

create table public.tournament_pairings (
  id bigint generated always as identity primary key,
  tournament_id bigint not null references public.tournaments(id) on delete cascade,
  round integer not null check (round > 0),
  board integer not null check (board > 0),
  phase text not null default 'main' check (phase in ('main','winners','losers','final')),
  white_player_id uuid not null references public.players(id) on delete restrict,
  black_player_id uuid references public.players(id) on delete restrict,
  white_name text not null,
  black_name text not null,
  result text not null default '*' check (result in ('1-0','0-1','1/2-1/2','*')),
  status text not null default 'pending' check (status in ('pending','confirmed','bye')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tournament_pairings_distinct_players check (black_player_id is null or black_player_id <> white_player_id),
  unique (tournament_id, round, phase, board)
);
create index idx_tournament_pairings_tournament on public.tournament_pairings(tournament_id, round, board);

alter table public.tournament_pairings enable row level security;
create policy tournament_pairings_read on public.tournament_pairings for select to anon, authenticated
  using (public.is_admin() or exists (select 1 from public.tournaments t where t.id = tournament_id and t.status <> 'draft'));
create policy tournament_pairings_admin on public.tournament_pairings for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
grant select on public.tournament_pairings to anon;
grant select, insert, update, delete on public.tournament_pairings to authenticated;
grant usage, select on sequence public.tournament_pairings_id_seq to authenticated;

comment on table public.tournament_pairings is 'Appariements des formats locaux PolyChess ; les résultats sont validés par un administrateur.';
