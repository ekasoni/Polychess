-- Compatibilité Neon Auth pour le code métier historique PolyChess.
-- Les identifiants restent UUID ; les anciens mots de passe Supabase ne sont pas transférables.
create or replace view public.neon_compat_users as
select id, email,
       case when "emailVerified" then "createdAt" else null::timestamptz end as email_confirmed_at,
       jsonb_build_object('display_name', name) as raw_user_meta_data
from neon_auth."user";

create or replace function public.current_auth_user() returns jsonb
language sql stable security invoker set search_path = public as $
  select case when auth.uid() is null then '{}'::jsonb
              else jsonb_build_object(
                'sub', auth.uid()::text,
                'email', (select u.email from neon_auth."user" u where u.id = auth.uid())
              )
         end
$;
grant execute on function public.current_auth_user() to anon, authenticated;

create or replace function private.players_guard() returns trigger language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') and not public.is_admin() then
    if new.user_id is distinct from old.user_id or new.status is distinct from old.status or new.category is distinct from old.category
       or new.is_demo is distinct from old.is_demo or new.joined_at is distinct from old.joined_at or new.id is distinct from old.id then
      perform private.fail('Ces informations sont gérées par les administrateurs du club.', 'interdit');
    end if;
  end if;
  return new;
end $$;
