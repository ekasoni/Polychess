-- PolyChess : association simplifiée des comptes externes, sans preuve de propriété.
-- Le joueur saisit son pseudo public ; le backend vérifie uniquement que le profil existe
-- et importe ses classements. L'absence de preuve de propriété implique un risque d'usurpation.

-- Les anciennes associations en attente deviennent actives. En cas de revendications
-- concurrentes du même pseudo, seule la plus ancienne est conservée.
with claims as (
  select id, row_number() over (partition by platform, username_lower order by created_at, id) as rn
  from public.external_accounts
  where status = 'pending'
)
update public.external_accounts a
   set status = case when c.rn = 1 then 'verified' else 'revoked' end,
       verified_at = case when c.rn = 1 then coalesce(a.verified_at, now()) else a.verified_at end,
       revoked_at = case when c.rn > 1 then now() else a.revoked_at end,
       verification_code = null
  from claims c
 where a.id = c.id;

create or replace function public.account_link(p_player uuid, p_platform text, p_username text, p_uid text, p_canonical text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v text := private.link_checks(p_player, p_platform, p_username);
  v_id bigint; t record;
begin
  insert into public.external_accounts
    (player_id, platform, username, username_lower, external_uid, status, verification_code, verified_at, last_checked_at)
  values
    (p_player, p_platform, coalesce(p_canonical, v), lower(coalesce(p_canonical, v)),
     p_uid, 'verified', null, now(), now())
  returning id into v_id;

  perform private.audit('joueur:' || p_player, 'account.link', 'external_account', v_id::text,
    null, null, jsonb_build_object('platform', p_platform, 'username', coalesce(p_canonical, v), 'verification', 'disabled'));

  for t in
    select distinct player_id from public.external_accounts
    where platform = p_platform and external_uid = p_uid and player_id <> p_player and status <> 'revoked'
  loop
    perform private.anomaly('shared_account_claim', p_player, 'external_account',
      jsonb_build_object('platform', p_platform, 'username', coalesce(p_canonical, v), 'otherPlayer', t.player_id));
  end loop;

  perform private.enqueue_job('sync_account', p_player => p_player, p_account => v_id, p_platform => p_platform, p_dedupe => true);

  return jsonb_build_object('accountId', v_id, 'platform', p_platform,
    'username', coalesce(p_canonical, v), 'status', 'verified', 'verification_code', null,
    'instructions', 'Compte associé. Les classements seront synchronisés automatiquement.');
end $$;

create or replace view public.player_eligibility with (security_invoker = true) as
select p.id as player_id, cardinality(x.reasons) = 0 as eligible, x.reasons
  from public.players p
  cross join lateral (
    select array_remove(
      array[case when p.status <> 'active' then 'Profil non actif (suspendu ou inactif)' end]
      || array[case when not exists (
        select 1 from public.external_accounts a where a.player_id = p.id and a.status <> 'revoked'
      ) then 'Aucun compte externe associé' end]
      || array[case when private.has_identity_anomaly(p.id) then 'Vérification du profil en cours' end],
      null
    ) as reasons
  ) x;
