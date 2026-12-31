# PolyChess

Site du club d'échecs de la Faculté Polytechnique de l'UNIKIN (Kinshasa), construit sur **Supabase**.
Il réunit l'ancien site du club (membres, actualités, galeries, partenaires, équipe, tournois au club) et le moteur **PolyFun** : comptes Chess.com et Lichess, trois cadences, tournois en ligne et récompenses mensuelles.

## Ce qu'il fait

- **Public** : classements (général, Chess.com, Lichess, club, progression), filtres Elo de 7 à 365 jours ou période personnalisée, graphiques de progression, profils joueurs avec historique des tournois, tournois (inscriptions, rondes et résultats), actualités, galeries, récompenses du mois, page « Le club ». Installable comme application (PWA).
- **Joueurs** : compte par e-mail, profil, association Chess.com / Lichess par pseudo avec import public immédiat ; le compte reste provisoire tant que sa propriété n'est pas confirmée, condition requise pour les récompenses. Inscriptions aux tournois et notifications.
- **Administration** : joueurs, tournois (étapes, inscriptions, appariements suisses, toutes rondes et élimination directe, résultats modifiables, départages automatiques, classement manuel et clôture), anomalies, récompenses, synchronisation, contenu du site, paramètres, journal d'audit, sauvegarde JSON.
- **Automatique** : mise à jour des Elo, progression issue des snapshots disponibles, collecte des parties de tournois en ligne, calcul des points et départages des tournois au club, rappels, calcul des récompenses, annonces Discord — par des tâches en arrière-plan avec nouvelles tentatives et gestion des limites des plateformes.

## Architecture

| Couche | Contenu |
|---|---|
| `supabase/migrations/` | Schéma PostgreSQL, règles métier en SQL (Elo, classements, tournois, file de tâches), sécurité par ligne (RLS), stockage des images, planification (`pg_cron`). |
| `supabase/functions/` | 3 Edge Functions : `player-api` et `admin-api` (appels aux plateformes, authentifiés), `sync-worker` (tâches en arrière-plan). La logique partagée est du JavaScript pur dans `_shared/`. |
| `web/` | Site statique (HTML + JavaScript sans étape de build) ; `server.mjs` le sert sur Render et expose le health check. |
| `scripts/import-legacy.mjs` | Convertit une sauvegarde de l'ancien site en SQL à relire puis exécuter. |
| `test/` | 37 tests SQL/logique (PGlite = vrai PostgreSQL) + test de fumée du navigateur. |

Règles importantes : un tournoi **au club** ne modifie jamais l'Elo du classement ; ses points, le Buchholz et le Sonneborn-Berger restent des données de compétition distinctes ; les cotes publiques peuvent apparaître immédiatement comme provisoires, mais la propriété du compte doit être confirmée pour accéder aux récompenses ; les fonctions internes (`private.*`) ne sont pas appelables depuis le navigateur ; les données personnelles (e-mail, téléphone) ne sont lisibles que par le joueur concerné et les administrateurs.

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

### Backblaze B2 (médias, assets publics et sauvegardes)

Le projet conserve Supabase pour la base, l'authentification et le fallback média. Pour activer Backblaze B2, créez un bucket privé `polychess-media` pour les uploads et backups, puis configurez ces variables secrètes sur le serveur Node/Render : `B2_APPLICATION_KEY_ID`, `B2_APPLICATION_KEY`, `B2_BUCKET_ID`, `B2_BUCKET_NAME`, `B2_PUBLIC_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`. La clé B2 doit être limitée à ce bucket avec les droits de lecture et d’écriture nécessaires ; ne mettez jamais ces valeurs dans `web/config.js` ni dans GitHub.

Pour servir les assets publics depuis B2, renseignez l'URL publique sans slash final dans `web/config.js` (`MEDIA_PUBLIC_BASE`). Les uploads authentifiés passent alors par `/api/media/upload-url`, avec les avatars limités au dossier de leur propriétaire et les autres médias réservés aux administrateurs. Si B2 n'est pas configuré, le site revient automatiquement à Supabase Storage.

La sauvegarde complète se lance avec `npm run backup:b2`. Elle exporte la base via `public.export_backup()`, archive `web/`, `supabase/` et les fichiers de déploiement, puis envoie les deux fichiers sous `backups/<date>/`. Configurez cette commande dans le scheduler de Render, GitHub Actions ou un cron externe avec `SUPABASE_SERVICE_ROLE_KEY` et les variables B2 ; la clé de service ne doit jamais être exposée au navigateur.

### Reprendre les données de l'ancien site

```
node scripts/import-legacy.mjs ancienne-sauvegarde.sql import-legacy.sql
```
Relisez `import-legacy.sql`, exécutez-le **une seule fois** dans l'éditeur SQL, puis envoyez dans le bucket `media` les images listées par le script (dossier `legacy/…`). Les Elo saisis à la main ne sont pas repris : chaque joueur associe ses comptes Chess.com/Lichess et l'Elo est lu automatiquement. Les comptes administrateurs sont à recréer (étape 7). Ne conservez pas l'ancien dossier `backups/` en ligne : il contenait des données personnelles lisibles par n'importe qui.

## Tests

```
npm install
npm test            # Tests du schéma, de la sécurité (RLS), des appariements, de l'Elo, des tournois, des fonctions et de l'import
npm run test:e2e    # parcourt 37 écrans dans Chromium avec un faux Supabase (nécessite playwright)
```

## Limites connues

- Sur le projet Supabase PolyChess ciblé par cette livraison, les migrations jusqu’à `009_hardening` sont déjà appliquées ; ne les rejouez pas. Les tests utilisent PGlite et Node, en complément des contrôles sur le projet réel. Pour une nouvelle installation, configurez les secrets, les URL d’authentification et le worker avant l’ouverture au public.
- Chess.com ne permet pas de créer un tournoi par programme : l'organisateur le crée sur le site, puis colle son adresse dans l'administration. Lichess : création d'arène automatique si `LICHESS_TOKEN` est défini.
- Le site n'a pas de donnée de démonstration : il est vide tant que vous n'avez pas importé ou saisi du contenu.
- Les deux couleurs du site suivent le logo (or sur noir) ; l'ancien orange n'est plus utilisé.

## Ce qui change par rapport à l'ancien site

Sauvegardes et `install.php` n'étant plus exposés, mots de passe gérés par Supabase Auth (plus de compte MySQL `root`), envoi d'images vérifié (type réel, taille, réduction) et limité aux administrateurs, droits par table (RLS) au lieu de pages protégées une à une, journal d'audit non modifiable, et plus aucune requête SQL construite à la main.


## Académie PolyChess

La branche d’intégration ajoute une vidéothèque de cours YouTube, des parcours pédagogiques, une administration des vidéos et une base de progression protégée par RLS. Les ressources sont publiées par un administrateur; les progrès et favoris sont privés à leur membre. Les modules Lichess et Stockfish complètent ce socle.


## Intégration Lichess et Stockfish

- L’association Lichess utilise OAuth 2.0 Authorization Code avec PKCE S256. L’API PolyChess valide l’identité via `/api/account`; elle stocke seulement l’identifiant et le nom Lichess dans le compte externe. Le jeton d’accès est gardé dans `sessionStorage` pendant la session et peut être révoqué depuis l’Académie.
- L’Académie propose le puzzle quotidien officiel Lichess, l’explorateur des parties de maîtres, l’affichage des études Lichess et la création d’une étude non répertoriée. Les études collaboratives et leurs commentaires restent hébergés par Lichess.
- Le laboratoire importe un PGN local ou une partie Lichess, charge une position FEN, permet de parcourir et jouer des coups légaux, lance Stockfish à la demande, affiche plusieurs variantes, classe les pertes de chances et sauvegarde les rapports dans Supabase.
- Le mode « Jouer contre Stockfish » utilise le réglage de force interne du moteur; ses niveaux ne sont pas présentés comme des cotes Elo.
- Les positions d’exercices sont jouables. Le serveur vérifie chaque coup à partir de la solution privée en base. Les XP, niveaux pédagogiques, badges et séries quotidiennes sont séparés de l’Elo.
- L’administration `/admin/academie/cursus` crée et publie les parcours, leçons et exercices; les variantes d’exercice sont vérifiées légalement par `chess.js`.

### Installation du moteur et licences

Les dépendances `chess.js@1.4.0` et le moteur Stockfish.js 18.0.8 lite single-thread sont épinglés. Le script `scripts/fetch-web-engines.mjs` télécharge le couple JavaScript/WASM à l’installation, vérifie ses empreintes SHA-256, puis le copie dans `web/assets/stockfish`. Le moteur n’utilise qu’un thread, une table de hachage de 32 Mo et des recherches à durée plafonnée. Une connexion est nécessaire pendant l’installation ou le build initial; après téléchargement, le cache navigateur peut servir les ressources.

Le binaire est distribué sous GPL-3.0. Le dossier généré `web/assets/stockfish` inclut `COPYING.txt` et `SOURCE.txt`, avec les sources correspondantes de Stockfish.js 18.0.8 et Stockfish 18. La bibliothèque `chess.js` est sous BSD-2-Clause et son avis est copié à l’installation. Les fichiers générés sont ignorés par Git mais présents dans les builds Vercel déclenchés depuis la racine ou le dossier `web`.

Aucun secret Lichess n’est requis pour l’OAuth utilisateur. Le jeton d’administration `LICHESS_TOKEN` existant reste uniquement nécessaire aux fonctions existantes de création d’arènes Lichess.

La migration `20261231000001_lichess_stockfish_academy.sql` doit être appliquée à Supabase avant d’utiliser la liaison OAuth vérifiée, les tentatives d’exercice, la progression et l’historique d’analyse.
