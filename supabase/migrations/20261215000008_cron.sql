-- Planification (Supabase : pg_cron + pg_net + Vault).
--  • chaque minute : scheduler_tick() (cycle de vie des tournois, synchronisations dues, récompenses) ;
--  • chaque minute : réveil de l'Edge Function sync-worker, seulement s'il y a des tâches échues.
-- Après le déploiement, enregistrer l'adresse de la fonction et le secret partagé (voir README) :
--   select public.configure_worker('https://<projet>.supabase.co/functions/v1/sync-worker', '<secret>');
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

create function public.configure_worker(p_url text, p_secret text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform vault.create_secret(p_url, 'polychess_worker_url') where not exists (select 1 from vault.secrets where name = 'polychess_worker_url');
  perform vault.update_secret((select id from vault.secrets where name = 'polychess_worker_url'), p_url);
  perform vault.create_secret(p_secret, 'polychess_worker_secret') where not exists (select 1 from vault.secrets where name = 'polychess_worker_secret');
  perform vault.update_secret((select id from vault.secrets where name = 'polychess_worker_secret'), p_secret);
end $$;
revoke execute on function public.configure_worker(text, text) from public, anon, authenticated;

create function private.invoke_worker() returns void
language plpgsql security definer set search_path = public as $$
declare v_url text; v_secret text;
begin
  if not exists (select 1 from public.sync_jobs where status = 'queued' and run_after <= now()) then return; end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'polychess_worker_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'polychess_worker_secret';
  if v_url is null or v_secret is null then return; end if;
  perform net.http_post(url := v_url, headers := jsonb_build_object('Content-Type', 'application/json', 'x-worker-secret', v_secret),
                        body := '{}'::jsonb, timeout_milliseconds := 5000);
end $$;

select cron.schedule('polychess-tick', '* * * * *', $$select public.scheduler_tick()$$);
select cron.schedule('polychess-worker', '* * * * *', $$select private.invoke_worker()$$);

revoke execute on function private.invoke_worker() from public, anon, authenticated;
