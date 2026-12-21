-- Les comptes vérifiés et actifs sont rafraîchis par le scheduler déjà exécuté chaque minute.
-- La file garde le traitement séquentiel et respecte les reprises/backoffs des plateformes.
insert into public.app_settings (key, value, description)
values ('sync_account_minutes', '10', 'Fréquence cible de synchronisation des comptes vérifiés et de leurs Elo (minutes)')
on conflict (key) do update
set value = excluded.value, description = excluded.description;

create or replace function public.schedule_sync() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  a record;
  n_acc integer := 0;
  n_games integer := 0;
  v_prev text;
  v_acc interval := make_interval(mins => greatest(1, public.setting_num('sync_account_minutes', 10)::int));
  v_games interval := make_interval(hours => public.setting_num('sync_games_hours', 12)::int);
begin
  for a in
    select x.id, x.player_id, x.platform
    from public.external_accounts x
    join public.players p on p.id = x.player_id
    where x.status = 'verified'
      and p.status = 'active'
      and (x.last_checked_at is null or x.last_checked_at <= now() - v_acc)
      and coalesce((
        select max(j.finished_at)
        from public.sync_jobs j
        where j.type = 'sync_account'
          and j.account_id = x.id
          and j.status in ('failed', 'dead')
      ), 'epoch'::timestamptz) <= now() - v_acc
  loop
    perform private.enqueue_job('sync_account', p_player => a.player_id, p_account => a.id, p_platform => a.platform, p_dedupe => true);
    n_acc := n_acc + 1;
  end loop;

  for a in
    select x.id, x.player_id, x.platform
    from public.external_accounts x
    join public.players p on p.id = x.player_id
    where x.status = 'verified'
      and p.status = 'active'
      and coalesce((
        select max(j.created_at)
        from public.sync_jobs j
        where j.type = 'sync_games' and j.account_id = x.id
      ), 'epoch'::timestamptz) <= now() - v_games
  loop
    perform private.enqueue_job('sync_games', p_player => a.player_id, p_account => a.id, p_platform => a.platform, p_dedupe => true);
    n_games := n_games + 1;
  end loop;

  v_prev := to_char((date_trunc('month', now() at time zone 'UTC') - interval '1 month'), 'YYYY-MM');
  if not exists (select 1 from public.audit_logs where action = 'awards.compute' and entity_id = v_prev) then
    perform private.enqueue_job('compute_awards', p_dedupe => true, p_payload => jsonb_build_object('month', v_prev));
  end if;
  return jsonb_build_object('accounts', n_acc, 'games', n_games);
end $$;
