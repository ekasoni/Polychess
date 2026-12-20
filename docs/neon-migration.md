# Migration PolyChess vers Neon

> Statut : préparation technique — aucune bascule de production effectuée.

## Dépôt et environnement ciblés

- Dépôt : `ekasoni/Polychess`
- Branche de travail : `feature/neon-auth-migration`
- Branche de production : `main`
- Projet Neon : `Polychess` (`bitter-dew-25578320`)
- Branche Neon de production : `production`
- Branche Neon de test : `polychess-neon-migration-test`

## Architecture constatée

Le site est une application HTML/JavaScript sans bundler, servie par `server.mjs`.
Le client `web/js/api.js` utilise actuellement Supabase pour :
- Authentification et sessions ;
- accès PostgREST/RPC ;
- fonctions Edge `player-api` et `admin-api` ;
- stockage `media`.

Le serveur Node valide actuellement les jetons avec `/auth/v1/user` et vérifie les administrateurs via le RPC Supabase `is_admin`.
Les migrations SQL dépendent de `auth.users`, `auth.uid()`, des rôles Postgres, de Storage et de `pg_cron/pg_net/Vault`.

## Préparation Neon effectuée

- Managed Better Auth est déjà provisionné sur le projet Neon.
- Connexion email/mot de passe activée ; l'inscription sans vérification email est actuellement configurée.
- Neon Data API activée sur la branche de production et sur la branche de test, avec le schéma `public`.
- La branche Neon de test est isolée de la production.

## Stratégie de migration

1. Porter le schéma PostgreSQL et les fonctions SQL vers Neon, en remplaçant les dépendances Supabase (`auth.users`, `auth.uid`, rôles, Storage, cron).
2. Créer une compatibilité d'identité entre `neon_auth.user` et les clés `user_id` utilisées par PolyChess ; préserver les UUID des utilisateurs lors de l'import si possible.
3. Remplacer le client par `@neon/neon-js/supabase` (adaptateur compatible Supabase) après validation du schéma et des politiques RLS.
4. Porter les Edge Functions vers des routes Node sécurisées ou Neon Functions : `player-api`, `admin-api`, `sync-worker`.
5. Remplacer Supabase Storage par Backblaze B2 (ou un stockage objet choisi), sans casser les URL des images existantes.
6. Importer les données réelles, vérifier les relations, les comptes et les classements, puis seulement planifier la bascule.
7. Mettre à jour Render et les secrets hors du dépôt.

## Blocage avant bascule

Le dépôt contient les migrations et le code, mais le projet Neon connecté ne contient actuellement que les tables internes `neon_auth` : le schéma applicatif et les données PolyChess n'y sont pas encore importés.

Une migration complète des données nécessite un export SQL fiable du projet Supabase actuel (ou une connexion source autorisée). Les mots de passe Supabase ne sont pas transférables directement vers Managed Better Auth : les membres devront créer un nouveau mot de passe ou utiliser un fournisseur OAuth compatible.

Ne jamais :
- remplacer `main` avant les tests ;
- supprimer les ressources Supabase ;
- committer une URL PostgreSQL avec mot de passe, clé privée ou secret ;
- activer des accès anonymes globaux pour contourner les politiques RLS ;
- annoncer la migration comme terminée tant que l'inscription, la connexion, les profils, les classements, les tournois, les médias et les tâches automatiques ne sont pas validés.

## Variables à configurer hors Git

- `NEON_DATABASE_URL` : URL HTTPS de base utilisée par le SDK Neon dans le navigateur (sans identifiants).
- `DATABASE_URL` : chaîne PostgreSQL privée, uniquement côté serveur.
- `NEON_AUTH_URL` et `NEON_DATA_API_URL` : seulement si les URL séparées sont utilisées.
- Secrets de plateformes et de stockage : conservés côté serveur/Render.

