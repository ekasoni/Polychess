-- Projection minimale des utilisateurs Neon Auth pour les fonctions métier historiques.
-- Le mot de passe et les comptes OAuth restent gérés exclusivement par Neon Auth.
create or replace view public.neon_compat_users as
select id, email,
       case when "emailVerified" then "createdAt" else null::timestamptz end as email_confirmed_at,
       jsonb_build_object('display_name', name) as raw_user_meta_data
from neon_auth."user";
