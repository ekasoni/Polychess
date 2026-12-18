# PolyChess

Site du club d'échecs de la Faculté Polytechnique de l'UNIKIN (Kinshasa), construit sur **Supabase**.
Il réunit l'ancien site du club (membres, actualités, galeries, partenaires, équipe, tournois au club) et le moteur **PolyFun** : comptes Chess.com et Lichess, trois cadences, tournois en ligne et récompenses mensuelles.

## Ce qu'il fait

- **Public** : classements (général, Chess.com, Lichess, club, progression), profils des joueurs avec courbe d'Elo, tournois (inscriptions, classement, parties), actualités, galeries, récompenses du mois, page « Le club ». Installable comme application (PWA).
- **Joueurs** : compte par e-mail, profil, association Chess.com / Lichess avec import public provisoire immédiat ; un code placé sur le profil Chess.com ou dans la bio Lichess confirme la propriété avant l'accès aux récompenses. Inscriptions aux tournois et notifications.
- **Administration** : joueurs, tournois (étapes, inscriptions, parties à corriger, classement manuel, clôture), anomalies, récompenses, synchronisation, contenu du site, paramètres, journal d'audit, sauvegarde JSON.
- **Automatique** : mise à jour des Elo, collecte des parties de tournois, rappels, calcul des récompenses, annonces Discord — par des tâches en arrière-plan avec nouvelles tentatives et gestion des limites des plateformes.

## Architecture

| Couche | Contenu |
|---|---|
| `supabase/migrations/` | Schéma PostgreSQL, règles métier en SQL (Elo, classements, tournois, file de tâches), sécurité par ligne (RLS), stockage des images, planification (`pg_cron`). |
| `supabase/functions/` | 3 Edge Functions : `player-api` et `admin-api` (appels aux plateformes, authentifiés), `sync-worker` (tâches en arrière-plan). La logique partagée est du JavaScript pur dans `_shared/`. |
| `web/` | Site statique (HTML + JavaScript sans étape de build) ; `server.mjs` le sert sur Render et expose le health check. |
| `scripts/import-legacy.mjs` | Convertit une sauvegarde de l'ancien site en SQL à relire puis exécuter. |
| `test/` | 38 tests SQL/logique (PGlite = vrai PostgreSQL) + test de fumée du navigateur. |

Règles importantes : un tournoi **au club** ne modifie jamais l'Elo du classement ; les cotes publiques peuvent apparaître immédiatement comme provisoires, mais la propriété du compte doit être confirmée pour accéder aux récompenses ; les fonctions internes (`private.*`) ne sont pas appelables depuis le navigateur ; les données personnelles (e-mail, téléphone) ne sont lisibles que par le joueur concerné et les administrateurs.

## Mise en route

1. **Créer le projet** sur supabase.com (région proche de Kinshasa : Europe ou Afrique du Sud).
2. **Appliquer les migrations** : `supabase link --project-ref <réf>` puis `supabase db push` (ou coller les fichiers de `supabase/migrations/` dans l'éditeur SQL, dans l'ordre). Activez d'abord les extensions `pg_cron`, `pg_net` et `supabase_vault` (Database → Extensions).
3. **Déployer les fonctions** : `supabase functions deploy player-api admin-api sync-worker`.
4. **Secrets des fonctions** (`supabase secrets set …`) :
   - `WORKER_SECRET` : une longue chaîne aléatoire (à vous de la générer) ;
   - `USER_AGENT` : ex. `PolyChess/2.0 (contact: votre@email)` — demandé par Chess.com et Lichess ;
   - `LICHESS_TOKEN` : jeton Lichess avec la permission de créer des tournois (facultatif ; sans lui, les arènes se créent à la main) ;
   - `DISCORD_WEBHOOK_URL` : annonces automatiques (facultatif).
5. **Brancher la planification** : dans l'éditeur SQL, `select public.configure_worker('https://<réf>.supabase.co/functions/v1/sync-worker', '<WORKER_SECRET>');`
6. **Authentification** (Authentication → URL Configuration) : renseignez l'adresse du site comme *Site URL* et dans les URL de redirection ; choisissez si la confirmation d'e-mail est obligatoire (recommandé : oui).
7. **Premier administrateur** : créez votre compte sur le site, puis dans l'éditeur SQL :
   `insert into public.admins (user_id) select id from auth.users where email = 'vous@exemple.com';`
8. **Configurer le site** : dans `web/config.js`, mettez l'URL du projet et la clé *anon / publishable* (Project Settings → API). Cette clé est publique par conception ; la protection repose sur les règles RLS.
9. **Héberger `web/`** sur n'importe quel hébergement statique (Netlify, Vercel, Cloudflare Pages, GitHub Pages…). Le routage utilise `#/`, aucune règle de réécriture n'est nécessaire.

### Reprendre les données de l'ancien site

```
node scripts/import-legacy.mjs ancienne-sauvegarde.sql import-legacy.sql
```
Relisez `import-legacy.sql`, exécutez-le **une seule fois** dans l'éditeur SQL, puis envoyez dans le bucket `media` les images listées par le script (dossier `legacy/…`). Les Elo saisis à la main ne sont pas repris : chaque joueur associe ses comptes Chess.com/Lichess et l'Elo est lu automatiquement. Les comptes administrateurs sont à recréer (étape 7). Ne conservez pas l'ancien dossier `backups/` en ligne : il contenait des données personnelles lisibles par n'importe qui.

## Tests

```
npm install
npm test            # 38 tests : schéma, sécurité (RLS), Elo, tournois, file de tâches, fonctions, import
npm run test:e2e    # parcourt 37 écrans dans Chromium avec un faux Supabase (nécessite playwright)
```

## Limites connues

- Sur le projet Supabase PolyChess ciblé par cette livraison, les migrations jusqu’à `009_hardening` sont déjà appliquées ; ne les rejouez pas. Les tests utilisent PGlite et Node, en complément des contrôles sur le projet réel. Pour une nouvelle installation, configurez les secrets, les URL d’authentification et le worker avant l’ouverture au public.
- `20261219000001_restore_external_account_verification.sql` corrige la désactivation historique de la preuve de propriété : les comptes actuellement `verified` repassent en attente avec un code neuf, sans suppression des profils, cotes, résultats ou inscriptions. Comme l'ancien statut ne permet pas de distinguer les vrais propriétaires des pseudonymes acceptés sans preuve, les joueurs concernés devront confirmer à nouveau leurs comptes Chess.com/Lichess. Prévoir sauvegarde, staging et communication avant toute application ; vérifier l'historique réel des migrations et exécuter la remédiation après l'import des lignes de comptes dans la base cible. Aucune base n'est modifiée par le dépôt local.
- Chess.com ne permet pas de créer un tournoi par programme : l'organisateur le crée sur le site, puis colle son adresse dans l'administration. Lichess : création d'arène automatique si `LICHESS_TOKEN` est défini.
- Le site n'a pas de donnée de démonstration : il est vide tant que vous n'avez pas importé ou saisi du contenu.
- Les deux couleurs du site suivent le logo (or sur noir) ; l'ancien orange n'est plus utilisé.

## Migration Supabase → Neon (en cours)

Cette branche reste une application Supabase : Auth, appels RPC/Edge Functions, stockage et tâches planifiées n'ont pas encore été portés vers Neon. La migration locale devra conserver profils et données métier, puis importer les identités et les comptes externes avant d'exécuter la remédiation de vérification. Les mots de passe Supabase ne sont pas transférables : les joueurs devront recréer leur mot de passe ou se reconnecter via un fournisseur OAuth. Aucun projet ni `DATABASE_URL` Neon n'est configuré ici ; aucune base source ou cible n'a été modifiée.

## Ce qui change par rapport à l'ancien site

Sauvegardes et `install.php` n'étant plus exposés, mots de passe gérés par Supabase Auth (plus de compte MySQL `root`), envoi d'images vérifié (type réel, taille, réduction) et limité aux administrateurs, droits par table (RLS) au lieu de pages protégées une à une, journal d'audit non modifiable, et plus aucune requête SQL construite à la main.
