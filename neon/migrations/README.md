# Migrations Neon — PolyChess

Ces migrations sont la version adaptée des migrations historiques Supabase.

## Ordre d'exécution

1. `20261214000000_neon_auth_view.sql`
2. `20261215000001_schema.sql`
3. `20261215000002_core_logic.sql`
4. `20261215000003_accounts_sync.sql`
5. `20261215000004_tournaments.sql`
6. `20261215000005_misc.sql`
7. `20261215000006_rls.sql`
8. `20261218000001_disable_account_verification.sql`
9. `20261218000002_fifa_style_ranking_movements.sql`
10. `20261220000001_polyfun_core.sql`
11. `20261220000002_polyfun_rls.sql`
12. `20261221000001_neon_compat.sql`
13. `20261221000002_api_rpc_guard.sql`
14. `20261221000003_api_rpc_privileges.sql`

Les migrations Supabase d'origine restent intactes dans `supabase/migrations`.

## Adaptations

- Les clés étrangères de `players.user_id` et `admins.user_id` pointent vers `neon_auth."user"(id)`.
- Les lectures historiques de `auth.users` passent par `public.neon_compat_users`.
- `auth.uid()` et `auth.jwt()` sont fournis par Neon Auth.
- Le rôle anonyme configuré pour la Data API est `anon` ; les politiques RLS utilisent donc `anon` et `authenticated`.
- Les migrations Storage Supabase et pg_cron ne sont pas exécutées sur Neon. Les médias existants restent lisibles via l'ancienne URL publique jusqu'à leur transfert ; les nouveaux uploads utilisent Backblaze B2.
- Les tâches planifiées / worker doivent être configurées côté hébergeur avant la bascule complète.

## Identifiants et comptes existants

Les identifiants de profil PolyChess sont conservés. Les comptes d'authentification Supabase ne peuvent pas être importés tels quels avec leurs anciens hash de mot de passe. Les membres devront recréer leur authentification ou utiliser OAuth, puis leur profil sera relié par l'adresse email confirmée.

## Sécurité

Ne jamais exposer `DATABASE_URL`, une clé de connexion PostgreSQL ou un secret de service au navigateur. Le navigateur reçoit uniquement `NEON_DATABASE_URL` (URL HTTPS publique) et le JWT utilisateur. La Data API applique les GRANT et RLS PostgreSQL.
