# PolyChess et PolyFun

Référentiel de la communauté d'échecs : un profil unique par joueur, la synchronisation des comptes Chess.com et Lichess, trois systèmes d'Elo séparés, les tournois PolyFun, le MVP mensuel et une administration auditée.

Interface et messages en français. Aucune dépendance npm : Node.js 22.5 ou plus récent suffit (le projet utilise `node:sqlite`).

## Démarrer

```bash
npm start                 # http://localhost:3000
```

Au premier démarrage, un jeton administrateur est généré, affiché une seule fois et enregistré dans `data/admin-token.txt` (droits 600). Pour imposer le vôtre : `ADMIN_TOKEN=... npm start`.

Une base vide n'affiche aucun joueur. Rien n'est inventé.

### Tests

```bash
npm test                  # tests unitaires, connecteurs, flux complets et API HTTP
```

## Ce qui est automatique et ce qui reste manuel

| Opération | État |
|---|---|
| Synchronisation des profils, Elo et statistiques (toutes les 6 h) | Automatique |
| Collecte des parties (toutes les 12 h, rattrapage initial de 30 jours, curseur par compte et recouvrement de 48 h) | Automatique |
| Reprise après erreur (attente progressive, pause d'une minute après un 429) | Automatique |
| Calcul de l'Elo de référence, des classements, du MVP du mois précédent | Automatique |
| Clôture/ouverture des inscriptions et avancement du tournoi selon l'horaire | Automatique |
| Création d'un tournoi **Chess.com** | **Manuelle** : l'API publique est en lecture seule. Créez-le sur Chess.com, puis associez son identifiant dans l'onglet Tournois |
| Création d'un tournoi **Lichess Arena** | Automatique si `LICHESS_TOKEN` est défini, sinon manuelle |
| Tournoi **Suisse** | Créé manuellement sur la plateforme, puis associé |
| Parties Chess.com pas encore dans les archives (cache jusqu'à 12 h) | Récupération différée ; sinon import manuel d'un PGN ou d'un lien, toujours « en attente » |
| Validation des résultats contestés ou en attente | Manuelle, avec motif obligatoire |
| Notifications par e-mail ou Telegram | Non branchées. Les notifications internes fonctionnent, et un webhook Discord est possible via `DISCORD_WEBHOOK_URL` |

Une partie non vérifiable ne modifie jamais l'Elo compétitif.

## Classement de performance PolyChess

Le « Ranking compétition » est indépendant de l'Elo. Il s'inspire du principe de points de performance du classement FIFA, adapté aux échecs : chaque partie confirmée d'un tournoi terminé apporte ou retire des points selon le résultat attendu face à l'adversaire et l'importance du tournoi.

`points = 10 × coefficient du tournoi × (score obtenu − score attendu)`

- Victoire : score obtenu = 1 ; nulle = 0,5 ; défaite = 0.
- Le score attendu est calculé à partir des Elo internes des deux joueurs avant la partie.
- Seules les parties confirmées de tournois terminés sont comptabilisées ; les résultats en attente, contestés, annulés ou ignorés sont exclus.
- Le coefficient d'importance est configurable par tournoi dans l'administration, de 0,5 à 5 (1 par défaut). Repères indicatifs : tournoi hebdomadaire 1,2 ; mensuel 1,5 ; championnat PolyChess 2 ; national 2,5 ; international 3.
- Le classement peut être consulté par cadence, toutes cadences confondues, par mois ou par saison.

Ce classement n'est pas un classement officiel FIDE ou FIFA : c'est un indicateur PolyChess inspiré de leurs principes, avec un historique calculé à partir des résultats validés.

## Les trois systèmes d'Elo

- **Référence externe** : moyenne des Elo Chess.com et Lichess par cadence. Une seule source donne un Elo « provisoire », aucune source donne « non classé ». Les deux valeurs d'origine et leur date de collecte restent affichées. C'est un indicateur PolyChess, pas une équivalence entre plateformes.
- **Compétitif PolyChess** : ne change que par les parties **confirmées** de tournois PolyFun **terminés**. K = 40 avant 30 parties internes, 20 ensuite (configurable). Le classement est reconstruit depuis zéro à partir des parties, donc une correction se répercute exactement.
- **Progression** et **MVP** : `S = 0,4 × (pic − départ) + 0,6 × (fin − départ)` sur l'Elo de référence, par cadence. Exemple de la spécification : 1800 / 2000 / 1920 donne 152 (couvert par un test). Le MVP général est la moyenne des scores normalisés (z-scores). Éligibilité : comptes vérifiés, au moins 30 parties classées, aucune sanction.

## Comptes externes et import

Dès qu’un joueur saisit son pseudo Chess.com ou Lichess, PolyChess importe ses notes et ses parties publiques. La confirmation de propriété n’est pas nécessaire pour consulter ces données. Un compte non confirmé reste exclu des récompenses officielles et des inscriptions qui exigent une preuve de propriété.

Les anomalies (compte partagé, pseudonyme modifié, saut d'Elo de 300 points ou plus, résultats contradictoires) créent une entrée à vérifier dans l'administration. Elles ne sont jamais présentées comme une accusation de triche.

## Administration

Onglet « Admin », avec le jeton : supervision (état des API, tâches, erreurs), tournois, résultats à valider, anomalies, membres, classements (recalcul, correction avec motif), journal d'audit. Chaque intervention enregistre auteur, date, motif et valeurs avant/après. Le journal est en ajout seul : des déclencheurs SQL refusent toute modification ou suppression.

## Configuration (variables d'environnement)

| Variable | Rôle | Défaut |
|---|---|---|
| `PORT` | Port HTTP | 3000 |
| `DB_PATH` | Fichier SQLite | `data/polychess.db` |
| `ADMIN_TOKEN` | Jeton administrateur | généré au premier démarrage |
| `USER_AGENT` | Identification auprès des API (URL du site ou contact recommandé) | `PolyChess/1.1 (…)` |
| `LICHESS_TOKEN` | Jeton Lichess (création d'Arena) | aucun |
| `DISCORD_WEBHOOK_URL` | Alertes Discord | aucun |
| `DISABLE_SCHEDULER` | Désactive les synchronisations automatiques | désactivé |
| `MVP_MIN_GAMES` | Seuil de parties classées | 30 |

Autres réglages, tous en variables d'environnement (voir `src/config.js`) : `SYNC_ACCOUNT_HOURS`, `SYNC_GAMES_HOURS`, `SYNC_GAMES_BACKFILL_DAYS` (30 jours par défaut), `SYNC_GAMES_OVERLAP_HOURS` (48 h), `STALE_AFTER_HOURS`, `SYNC_MAX_ATTEMPTS`, `SUSPICIOUS_RATING_JUMP`, `ELO_START`, `ELO_K_PROVISIONAL`, `ELO_K_STANDARD`, `ELO_PROVISIONAL_GAMES`.

## Mise en service avec les API réelles

1. Utilisez Node.js `22.13` ou une version plus récente.
2. Configurez un User-Agent identifiable, par exemple :
   `USER_AGENT="PolyChess/1.1 (https://votre-domaine; contact: admin@votre-domaine)"`.
3. Définissez un `ADMIN_TOKEN` long et aléatoire en production.
4. Démarrez l'application avec `npm start`, puis ouvrez `Administration → Supervision`.
5. Cliquez sur **Tester les connexions réelles**. Le diagnostic vérifie en direct l'accès à Chess.com et Lichess depuis le serveur qui héberge PolyChess.
6. Les joueurs créent leur profil et associent leur pseudo Chess.com et/ou Lichess. L’import public démarre automatiquement ; la confirmation de propriété reste nécessaire pour les récompenses officielles et certains tournois.

Aucun mot de passe Chess.com ou Lichess n'est demandé. Le rattachement repose sur les profils publics et les API officielles. Chess.com PubAPI est en lecture seule : PolyChess ne peut donc pas créer un tournoi Chess.com. Pour créer automatiquement une Arena Lichess, configurez `LICHESS_TOKEN` avec un jeton autorisant `tournament:write`.

## Architecture

```
src/
  server.js       serveur HTTP, fichiers statiques, limitation de débit, en-têtes de sécurité
  api.js          routes /api (publiques, joueur, admin)
  db.js           schéma SQLite (portable vers PostgreSQL), journal d'audit en ajout seul
  elo.js          calculs purs : probabilité, mise à jour, rejeu, référence, MVP, z-scores
  connectors/     Chess.com PubAPI et Lichess, normalisation des données
  http-client.js  file séquentielle par plateforme, pause après 429
  sync.js         tâches, reprises progressives, planificateur
  players.js      profils, comptes, vérification, anomalies
  ratings.js      Elo externes historisés, classements
  tournaments.js  cycle de vie, inscriptions, résultats, validation
  awards.js       MVP et distinctions
public/           interface en JavaScript natif (aucune étape de compilation)
test/             tests unitaires, d'intégration et HTTP
```

## Choix assumés et limites

- **Pile technique** : la spécification recommandait React, NestJS, PostgreSQL, Prisma, BullMQ et Redis, tout en précisant qu'il s'agit d'une proposition. Cette version utilise Node.js, SQLite et une file de tâches intégrée pour fonctionner sans aucune installation. Les tables suivent le modèle de la spécification ; le passage à PostgreSQL concerne surtout `src/db.js`.
- **Authentification** : un jeton personnel `PC-XXXXXX.secret` (seul son empreinte est stockée) remplace un système de comptes complet. À remplacer par Better Auth ou équivalent avant une ouverture large.
- **Diagnostic des API en direct** : dans Administration → Supervision, le bouton « Tester les connexions réelles » interroge séquentiellement les profils publics de référence `hikaru` (Chess.com) et `thibault` (Lichess). Cela valide l'accès réseau et la lecture des profils depuis l'instance déployée. Les tests automatisés du dépôt restent des tests simulés : ils ne remplacent pas ce diagnostic en production.
- **Identification HTTP** : définissez `USER_AGENT` avec le nom de PolyChess et une URL de site ou un contact joignable. Les deux fournisseurs demandent un User-Agent explicite ; Lichess insiste particulièrement sur cette exigence.
- **Lichess** ne fournit pas victoires, défaites et nulles par cadence : ces valeurs ne sont pas inventées (le profil l'indique).
- **Fraîcheur** : les fréquences sont des objectifs de planification, pas des garanties de fraîcheur des fournisseurs. La demande manuelle relance désormais profils/Elo et parties; la page du joueur affiche la date du dernier import.
- **Sauvegardes** : copiez régulièrement le fichier SQLite (`sqlite3 data/polychess.db ".backup sauvegarde.db"`). Aucune sauvegarde automatique n'est incluse.
- **Non couverts** : tests de charge, notifications par e-mail et Telegram, OAuth Lichess.


## Déploiement sur Render

Le dépôt inclut un Blueprint `render.yaml` pour créer le service web Node.js, exécuter `npm test` pendant le build, vérifier `/api/health` et déployer automatiquement les mises à jour de `main`. Le jeton d’administration est généré dans l’environnement Render ; aucun secret ni fichier de données n’est versionné dans Git.

Le Blueprint est réglé sur l’instance gratuite et n’attache pas de disque persistant. **La base SQLite est donc éphémère** : Render peut la supprimer lors d’un redémarrage ou d’un redéploiement, ce qui peut entraîner la perte des profils, parties et tournois. Ce mode est destiné à une démonstration temporaire, pas à conserver des données réelles. Références : [instances gratuites Render](https://render.com/docs/free), [disques persistants](https://render.com/docs/disks).

Après la première synchronisation approuvée, les pushs sur `main` déclenchent les déploiements automatiquement. Configurez `LICHESS_TOKEN` et `DISCORD_WEBHOOK_URL` directement dans l’environnement Render si vous souhaitez activer ces fonctions facultatives ; ne placez jamais leurs valeurs dans Git. Pour garder les données après les redémarrages, il faudra passer à un stockage persistant avant toute utilisation réelle.
