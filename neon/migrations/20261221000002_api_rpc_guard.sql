-- Expose only the server-mediated business RPCs to authenticated Neon users.
-- Each wrapper enforces ownership/admin privileges before invoking the legacy SECURITY DEFINER function.

create or replace function public.api_account_link_precheck(p_player uuid, p_platform text, p_username text)
returns text language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.players p where p.id = p_player and p.user_id = auth.uid())
     and not public.is_admin() then
    perform private.fail('Action réservée au propriétaire du profil.', 'interdit');
  end if;
  return public.account_link_precheck(p_player, p_platform, p_username);
end $$;

create or replace function public.api_account_link(p_player uuid, p_platform text, p_username text, p_uid text, p_canonical text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.players p where p.id = p_player and p.user_id = auth.uid())
     and not public.is_admin() then
    perform private.fail('Action réservée au propriétaire du profil.', 'interdit');
  end if;
  return public.account_link(p_player, p_platform, p_username, p_uid, p_canonical);
end $$;

create or replace function public.api_account_profile_check(p_account bigint, p_profile jsonb)
returns text language plpgsql security definer set search_path = public as $$
begin
  if not exists (
    select 1 from public.external_accounts a join public.players p on p.id = a.player_id
    where a.id = p_account and p.user_id = auth.uid()
  ) and not public.is_admin() then
    perform private.fail('Action réservée au propriétaire du compte associé.', 'interdit');
  end if;
  return public.account_profile_check(p_account, p_profile);
end $$;

create or replace function public.api_account_save_ratings(p_account bigint, p_uid text, p_ratings jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not exists (
    select 1 from public.external_accounts a join public.players p on p.id = a.player_id
    where a.id = p_account and p.user_id = auth.uid()
  ) and not public.is_admin() then
    perform private.fail('Action réservée au propriétaire du compte associé.', 'interdit');
  end if;
  return public.account_save_ratings(p_account, p_uid, p_ratings);
end $$;

create or replace function public.api_register_tournament_for(p_tournament bigint, p_player uuid, p_from_cache boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.players p where p.id = p_player and p.user_id = auth.uid())
     and not public.is_admin() then
    perform private.fail('Vous ne pouvez inscrire que votre propre profil.', 'interdit');
  end if;
  return public.register_tournament_for(p_tournament, p_player, p_from_cache);
end $$;

create or replace function public.api_tournament_set_external(p_id bigint, p_external_id text, p_url text default null, p_actor text default null)
returns public.tournaments language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    perform private.fail('Action réservée aux administrateurs.', 'interdit');
  end if;
  return public.tournament_set_external(p_id, p_external_id, p_url, p_actor);
end $$;

create or replace function public.api_account_rename(p_account bigint, p_profile jsonb, p_actor text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    perform private.fail('Action réservée aux administrateurs.', 'interdit');
  end if;
  return public.account_rename(p_account, p_profile, p_actor, p_reason);
end $$;

revoke all on function public.api_account_link_precheck(uuid,text,text) from public, anon;
revoke all on function public.api_account_link(uuid,text,text,text,text) from public, anon;
revoke all on function public.api_account_profile_check(bigint,jsonb) from public, anon;
revoke all on function public.api_account_save_ratings(bigint,text,jsonb) from public, anon;
revoke all on function public.api_register_tournament_for(bigint,uuid,boolean) from public, anon;
revoke all on function public.api_tournament_set_external(bigint,text,text,text) from public, anon;
revoke all on function public.api_account_rename(bigint,jsonb,text,text) from public, anon;

grant execute on function public.api_account_link_precheck(uuid,text,text) to authenticated;
grant execute on function public.api_account_link(uuid,text,text,text,text) to authenticated;
grant execute on function public.api_account_profile_check(bigint,jsonb) to authenticated;
grant execute on function public.api_account_save_ratings(bigint,text,jsonb) to authenticated;
grant execute on function public.api_register_tournament_for(bigint,uuid,boolean) to authenticated;
grant execute on function public.api_tournament_set_external(bigint,text,text,text) to authenticated;
grant execute on function public.api_account_rename(bigint,jsonb,text,text) to authenticated;
