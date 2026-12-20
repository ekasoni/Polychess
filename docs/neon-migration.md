# Migration PolyChess vers Neon

> État : intégration applicative en cours sur une branche isolée. Aucune bascule de production ni import des données membres n'a été effectué.

## Dépôt et environnements

- Dépôt : `ekasoni/Polychess`
- Branche de travail : `feature/neon-auth-migration`
- Production Git : `main` (inchangée)
- Projet Neon : `Polychess`
- Branche Neon de test : `polychess-neon-migration-test`
- Branche Neon de production : `production`

## Architecture en cours

- Frontend : client `@neon/neon-js/supabase` via ESM CDN, pour conserver les appels Auth et PostgREST compatibles.
- Authentification : Neon Managed Auth (Better Auth).
- Données : Neon Data API / PostgREST.
- Routes serveur : Node `/api/player-api` et `/api/admin-api`.
- Médias : Backblaze B2 pour les nouveaux uploads ; l'ancien bucket Supabase reste temporairement utilisé en lecture publique pour les chemins historiques.
- Comptes Chess.com et Lichess : identifiants liés aux profils PolyChess existants.

## Travaux effectués

- Neon Managed Auth activé sur le projet et sur la branche de test.
- Inscription email/mot de passe activée sur l'environnement de test, avec vérification email par code OTP obligatoire ; l'écran d'inscription demande ce code avant d'ouvrir la session. Cette vérification protège le rattachement d'un profil par email ; elle ne concerne pas les comptes Chess.com/Lichess.
- Neon Data API activée sur les branches de test et de production.
- Schéma applicatif déployé sur la branche de test : 33 tables, 52 fonctions SQL et RLS activé sur les 33 tables.
- Migrations Neon adaptées ajoutées dans `neon/migrations`.
- Les clés étrangères `players.user_id` et `admins.user_id` pointent vers `neon_auth."user"(id)`.
- Vue `public.neon_compat_users` créée pour les fonctions historiques qui lisaient `auth.users`.
- Client web remplacé par le client Neon compatible Supabase.
- Routes Node pour les actions joueur et administrateur ajoutées.
- RPC sensibles encapsulées dans des wrappers qui contrôlent le propriétaire du profil ou le rôle administrateur.
- Les wrappers privilégiés sont exécutables par `authenticated` uniquement ; l'accès `anon` et `PUBLIC` est révoqué.

## Variables Render à configurer lors de la bascule

Les deux URL doivent pointer vers la même branche Neon :

- `NEON_DATABASE_URL` : URL HTTPS de base Neon, au format `https://<endpoint>.<region>.aws.neon.tech/neondb`, sans identifiant ni mot de passe.
- `NEON_DATA_API_URL` : URL Data API complète, au format `https://<endpoint>.apirest.<region>.aws.neon.tech/neondb/rest/v1`.
- `LEGACY_MEDIA_PUBLIC_BASE` : URL publique du bucket historique, conservée uniquement pour lire les anciens médias.

Ne jamais utiliser une chaîne de connexion PostgreSQL privée dans le navigateur. Ne jamais placer de mot de passe, clé de service ou secret dans Git.

Les valeurs de production ne doivent être activées sur Render qu'après import et vérification du schéma et des données.

## Points restant à terminer avant la production

1. Exporter les données réelles Supabase (schéma déjà fourni, mais pas les données).
2. Importer les profils, tournois, comptes externes, historiques Elo, récompenses et paramètres dans Neon.
3. Rapprocher les anciens comptes Supabase par email confirmé. Les anciens hash de mots de passe ne sont pas transférables vers Better Auth ; les membres devront créer un nouveau mot de passe ou se réauthentifier.
4. Tester réellement inscription, connexion, session persistante, récupération du mot de passe et rattachement du profil.
5. Migrer le worker de synchronisation `sync-worker` et son ordonnanceur depuis Supabase/pg_cron vers un worker Node/Render sécurisé. Le worker actuel et les tâches planifiées ne doivent pas être considérés comme migrés.
6. Migrer la sauvegarde `scripts/backup-b2.mjs`, qui utilise encore l'ancienne RPC Supabase.
7. Transférer les médias historiques vers B2 et vérifier toutes les URL avant de retirer le bucket Supabase.
8. Configurer les origines autorisées Neon Auth pour le domaine PolyChess et configurer Google OAuth uniquement si cette option est souhaitée.
9. Exécuter les tests automatisés, les tests de sécurité RLS et les tests de bout en bout sur la branche de test.
10. Effectuer la bascule Render vers la branche Neon de production après validation.

## Règles de sécurité

- Ne pas accorder les RPC privilégiées directement à `anon` ou `PUBLIC`.
- Les wrappers `api_*` doivent vérifier `auth.uid()` et l'appartenance au profil, ou exiger `public.is_admin()`.
- Les secrets externes (Lichess, Discord, B2) restent côté serveur.
- Ne pas supprimer Supabase ni modifier `main` avant la bascule complète.
- Ne pas annoncer la migration comme terminée avant d'avoir testé les parcours réels et les tâches en arrière-plan.
