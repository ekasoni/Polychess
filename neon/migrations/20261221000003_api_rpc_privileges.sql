-- Security hardening: PostgreSQL grants EXECUTE to PUBLIC on new functions by default.
-- Remove that default from all privileged API wrappers, then allow authenticated members only.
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
