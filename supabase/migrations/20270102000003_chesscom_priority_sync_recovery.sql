-- Chess.com is the preferred external rating source; Lichess is a fallback.
create or replace view public.player_reference_ratings as
with by_source as (
  select player_id, category,
    max(rating) filter (where platform = 'chesscom') as chesscom_rating,
    max(rating) filter (where platform = 'lichess') as lichess_rating,
    bool_or(provisional) filter (where platform = 'chesscom') as chesscom_provisional,
    bool_or(provisional) filter (where platform = 'lichess') as lichess_provisional,
    max(collected_at) filter (where platform = 'chesscom') as chesscom_collected_at,
    max(collected_at) filter (where platform = 'lichess') as lichess_collected_at,
    max(games) filter (where platform = 'chesscom') as chesscom_games,
    max(games) filter (where platform = 'lichess') as lichess_games
  from public.latest_external_ratings
  group by player_id, category
)
select player_id, category,
  coalesce(chesscom_rating, lichess_rating)::double precision as rating,
  case when chesscom_rating is not null then 'chesscom'::text else 'lichess'::text end as source,
  (chesscom_rating is null or lichess_rating is null)
    or coalesce(chesscom_provisional, lichess_provisional, false) as provisional,
  case when chesscom_rating is not null and lichess_rating is not null then 'ok'::text else 'provisional'::text end as status,
  (now() - coalesce(chesscom_collected_at, lichess_collected_at)) >
    make_interval(hours => public.setting_num('stale_after_hours', 48::numeric)::integer) as stale,
  coalesce(chesscom_collected_at, lichess_collected_at) as collected_at,
  chesscom_rating, lichess_rating,
  coalesce(chesscom_games, lichess_games, 0)::integer as total_games
from by_source
where chesscom_rating is not null or lichess_rating is not null;

-- Always process Chess.com sync jobs before Lichess jobs.
create or replace function public.claim_job() returns setof public.sync_jobs
language plpgsql security definer set search_path = public as $$
begin
  return query
  update public.sync_jobs j set status = 'running', started_at = now()
   where j.id = (
     select s.id from public.sync_jobs s
      where s.status = 'queued' and s.run_after <= now()
      order by case when s.platform = 'chesscom' then 0 when s.platform = 'lichess' then 1 else 2 end,
               s.run_after, s.id
      for update skip locked limit 1
   )
  returning j.*;
end $$;

-- The cron scheduler calls this function to dispatch the worker.
do $$
begin
  if not exists (select 1 from vault.decrypted_secrets where name = 'polychess_worker_url') then
    perform vault.create_secret(
      'https://tqjnzkhxgktrjzvnnlqj.supabase.co/functions/v1/sync-worker',
      'polychess_worker_url',
      'PolyChess sync worker endpoint'
    );
  end if;
  if not exists (select 1 from vault.decrypted_secrets where name = 'polychess_worker_secret') then
    perform vault.create_secret(
      encode(gen_random_bytes(32), 'hex'),
      'polychess_worker_secret',
      'Shared secret used only by the PolyChess sync scheduler and worker'
    );
  end if;
end $$;

-- Only the service-role Edge Function can validate the Vault-held worker secret.
create or replace function public.worker_authorize(p_secret text)
returns boolean
language sql stable security invoker
set search_path = public, vault, pg_temp as $$
  select coalesce(
    current_user = 'service_role'
    and p_secret is not null
    and exists (
      select 1 from vault.decrypted_secrets
       where name = 'polychess_worker_secret'
         and decrypted_secret = p_secret
    ),
    false
  )
$$;
revoke all on function public.worker_authorize(text) from public, anon, authenticated;
grant execute on function public.worker_authorize(text) to service_role;

-- Fail visibly rather than silently dropping all scheduled synchronization.
create or replace function private.invoke_worker() returns void
language plpgsql security definer set search_path = public as $$
declare v_url text; v_secret text;
begin
  if not exists (select 1 from public.sync_jobs where status = 'queued' and run_after <= now()) then return; end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'polychess_worker_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'polychess_worker_secret';
  if v_url is null or v_secret is null then
    raise exception 'PolyChess worker configuration is incomplete in Vault';
  end if;
  perform net.http_post(url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-worker-secret', v_secret),
    body := '{}'::jsonb, timeout_milliseconds := 5000);
end $$;

-- Persist manual sync failures and apply the same cooldown to prevent provider rate-limit loops.
create or replace function public.account_sync_error(p_account bigint, p_message text) returns void
language sql security definer set search_path = public as $$
  update public.external_accounts
     set last_error = left(p_message, 500), last_checked_at = now()
   where id = p_account
$$;
