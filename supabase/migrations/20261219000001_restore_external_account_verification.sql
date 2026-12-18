-- Correctif forward-only de la migration 20261218000001_disable_account_verification.sql.
-- Les anciennes cotes, profils et liens vers les joueurs sont conservés ; chaque compte précédemment
-- marqué verified doit refaire une preuve publique avant de retrouver son statut et son éligibilité.

begin;

-- La migration précédente a supprimé le code de preuve des comptes en attente, puis les a marqués
-- vérifiés sans preuve. On remet tous les comptes actuellement vérifiés en attente et on leur délivre
-- un code neuf. Les cotes historiques restent intactes et peuvent continuer à être affichées comme provisoires.
update public.external_accounts
   set status = 'pending',
       verification_code = 'POLYCHESS-' || substr(replace(upper(gen_random_uuid()::text), '-', ''), 1, 8),
       verified_at = null,
       last_checked_at = null,
       last_error = null
 where status = 'verified';

-- Nouvelle association = compte en attente, jamais vérifié par la seule connaissance d'un pseudonyme public.
create or replace function public.account_link(p_player uuid, p_platform text, p_username text, p_uid text, p_canonical text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v text := private.link_checks(p_player, p_platform, p_username);
  v_code text := 'POLYCHESS-' || substr(replace(upper(gen_random_uuid()::text), '-', ''), 1, 8);
  v_id bigint; t record; v_where text;
begin
  insert into public.external_accounts (player_id, platform, username, username_lower, external_uid, status, verification_code)
  values (p_player, p_platform, coalesce(p_canonical, v), lower(coalesce(p_canonical, v)), p_uid, 'pending', v_code)
  returning id into v_id;

  perform private.audit('joueur:' || p_player, 'account.link', 'external_account', v_id::text, null, null,
    jsonb_build_object('platform', p_platform, 'username', coalesce(p_canonical, v)));

  -- Les revendications concurrentes restent en attente ; seule une preuve du profil peut confirmer la propriété.
  for t in
    select distinct player_id from public.external_accounts
    where platform = p_platform and external_uid = p_uid and player_id <> p_player and status <> 'revoked'
  loop
    perform private.anomaly('shared_account_claim', p_player, 'external_account',
      jsonb_build_object('platform', p_platform, 'username', coalesce(p_canonical, v), 'otherPlayer', t.player_id));
  end loop;

  v_where := case p_platform when 'chesscom' then 'le champ « Lieu » (Location) de votre profil Chess.com'
                             else 'la biographie de votre profil Lichess' end;
  return jsonb_build_object('accountId', v_id, 'platform', p_platform, 'username', coalesce(p_canonical, v),
    'status', 'pending', 'verification_code', v_code,
    'instructions', 'Ajoutez le code ' || v_code || ' dans ' || v_where || ', enregistrez, puis lancez la vérification. Vous pourrez retirer le code ensuite.');
end $$;

-- L'éligibilité aux récompenses exige un profil actif, un compte vérifié et aucune anomalie d'identité ouverte.
create or replace view public.player_eligibility with (security_invoker = true) as
select p.id as player_id, cardinality(x.reasons) = 0 as eligible, x.reasons
  from public.players p
  cross join lateral (
    select array_remove(
      array[case when p.status <> 'active' then 'Profil non actif (suspendu ou inactif)' end]
      || array[case when not exists (select 1 from public.external_accounts a where a.player_id = p.id and a.status <> 'revoked')
                    then 'Aucun compte externe associé' end]
      || array(select 'Compte ' || case a.platform when 'chesscom' then 'Chess.com' else 'Lichess' end || ' non vérifié'
                 from public.external_accounts a where a.player_id = p.id and a.status not in ('verified','revoked'))
      || array[case when private.has_identity_anomaly(p.id) then 'Vérification du profil en cours' end],
      null) as reasons
  ) x;

commit;
