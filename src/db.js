import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

/*
 * Schéma SQLite (portable vers PostgreSQL : types simples, pas de fonctionnalité propriétaire
 * hormis les index partiels et les triggers, qui existent aussi en PostgreSQL).
 * Les dates sont stockées en millisecondes depuis l'époque (UTC).
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS players (
  id            TEXT PRIMARY KEY,
  display_name  TEXT NOT NULL,
  country       TEXT,
  avatar_url    TEXT,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','inactive')),
  is_demo       INTEGER NOT NULL DEFAULT 0,
  token_hash    TEXT NOT NULL,
  notif_prefs   TEXT NOT NULL DEFAULT '{}',
  created_at    INTEGER NOT NULL,
  last_synced_at INTEGER,
  manual_sync_requested_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_players_name ON players(display_name COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS external_accounts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id     TEXT NOT NULL REFERENCES players(id),
  platform      TEXT NOT NULL CHECK (platform IN ('chesscom','lichess')),
  username      TEXT NOT NULL,
  username_lower TEXT NOT NULL,
  external_uid  TEXT,
  status        TEXT NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','verified','revoked','closed','not_found')),
  verification_code TEXT,
  verified_at   INTEGER,
  created_at    INTEGER NOT NULL,
  revoked_at    INTEGER,
  last_checked_at INTEGER,
  last_error    TEXT,
  games_synced_at INTEGER
);
-- Un compte externe vérifié ne peut appartenir qu'à un seul joueur.
CREATE UNIQUE INDEX IF NOT EXISTS uq_account_verified
  ON external_accounts(platform, username_lower) WHERE status = 'verified';
-- Un joueur n'a qu'un compte actif par plateforme.
CREATE UNIQUE INDEX IF NOT EXISTS uq_player_platform_active
  ON external_accounts(player_id, platform) WHERE status IN ('pending','verified','closed','not_found');
CREATE INDEX IF NOT EXISTS idx_accounts_player ON external_accounts(player_id);

-- Elo externes historisés (jamais écrasés).
CREATE TABLE IF NOT EXISTS external_ratings (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id    INTEGER NOT NULL REFERENCES external_accounts(id),
  player_id     TEXT NOT NULL,
  platform      TEXT NOT NULL,
  category      TEXT NOT NULL CHECK (category IN ('bullet','blitz','rapid')),
  rating        INTEGER NOT NULL,
  games         INTEGER,
  wins          INTEGER,
  losses        INTEGER,
  draws         INTEGER,
  best_rating   INTEGER,
  provisional   INTEGER NOT NULL DEFAULT 0,
  collected_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_extr_acc ON external_ratings(account_id, category, collected_at);
CREATE INDEX IF NOT EXISTS idx_extr_player ON external_ratings(player_id, category, collected_at);

-- État de l'Elo de référence à chaque synchronisation (base du MVP et de la progression).
CREATE TABLE IF NOT EXISTS rating_snapshots (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id     TEXT NOT NULL,
  category      TEXT NOT NULL,
  ref_rating    REAL NOT NULL,
  source        TEXT NOT NULL CHECK (source IN ('both','chesscom','lichess')),
  provisional   INTEGER NOT NULL,
  chesscom_rating INTEGER,
  lichess_rating  INTEGER,
  total_games   INTEGER,
  captured_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_snap ON rating_snapshots(player_id, category, captured_at);

CREATE TABLE IF NOT EXISTS internal_ratings (
  player_id TEXT NOT NULL,
  category  TEXT NOT NULL,
  rating    REAL NOT NULL,
  games     INTEGER NOT NULL,
  wins      INTEGER NOT NULL,
  losses    INTEGER NOT NULL,
  draws     INTEGER NOT NULL,
  best      REAL NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (player_id, category)
);
CREATE TABLE IF NOT EXISTS internal_rating_events (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id TEXT NOT NULL,
  category  TEXT NOT NULL,
  game_id   INTEGER NOT NULL,
  opponent_id TEXT NOT NULL,
  before_rating REAL NOT NULL,
  after_rating  REAL NOT NULL,
  opponent_before REAL NOT NULL,
  k         REAL NOT NULL,
  expected  REAL NOT NULL,
  score     REAL NOT NULL,
  played_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ire_player ON internal_rating_events(player_id, category, played_at);

-- Parties externes importées (hors tournois) : unicité plateforme + identifiant externe.
CREATE TABLE IF NOT EXISTS external_games (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  platform    TEXT NOT NULL,
  external_game_id TEXT NOT NULL,
  category    TEXT,
  white       TEXT,
  black       TEXT,
  result      TEXT,
  rated       INTEGER,
  played_at   INTEGER,
  url         TEXT,
  imported_at INTEGER NOT NULL,
  UNIQUE (platform, external_game_id)
);

CREATE TABLE IF NOT EXISTS seasons (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  name      TEXT NOT NULL,
  starts_at INTEGER NOT NULL,
  ends_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tournaments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  description TEXT,
  platform    TEXT NOT NULL CHECK (platform IN ('chesscom','lichess')),
  category    TEXT NOT NULL CHECK (category IN ('bullet','blitz','rapid')),
  format      TEXT NOT NULL CHECK (format IN ('arena','swiss')),
  starts_at   INTEGER NOT NULL,
  duration_minutes INTEGER NOT NULL,
  max_participants INTEGER,
  min_rating  INTEGER,
  max_rating  INTEGER,
  rounds      INTEGER,
  registration_opens_at  INTEGER,
  registration_closes_at INTEGER,
  rules       TEXT,
  rewards     TEXT,
  status      TEXT NOT NULL DEFAULT 'draft'
              CHECK (status IN ('draft','published','registration_open','registration_closed',
                                'in_progress','awaiting_results','results_review','completed','cancelled')),
  external_id  TEXT,
  external_url TEXT,
  external_state TEXT,
  rated_internally INTEGER NOT NULL DEFAULT 1,
  ranking_weight REAL NOT NULL DEFAULT 1.0 CHECK (ranking_weight > 0 AND ranking_weight <= 5),
  collect_attempts INTEGER NOT NULL DEFAULT 0,
  last_collected_at INTEGER,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  completed_at INTEGER
);

-- Deux états distincts : inscrit sur PolyFun / inscrit sur le tournoi externe.
CREATE TABLE IF NOT EXISTS registrations (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id),
  player_id   TEXT NOT NULL REFERENCES players(id),
  polyfun_status TEXT NOT NULL CHECK (polyfun_status IN ('registered','waitlist','withdrawn','rejected')),
  external_status TEXT NOT NULL DEFAULT 'pending' CHECK (external_status IN ('pending','confirmed','absent')),
  rating_at_registration INTEGER,
  rating_collected_at INTEGER,
  rating_from_cache INTEGER NOT NULL DEFAULT 0,
  username    TEXT,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  UNIQUE (tournament_id, player_id)
);

CREATE TABLE IF NOT EXISTS tournament_standings (
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id),
  username    TEXT NOT NULL,
  player_id   TEXT,
  rank        INTEGER,
  score       REAL,
  performance INTEGER,
  source      TEXT NOT NULL,
  PRIMARY KEY (tournament_id, username)
);

CREATE TABLE IF NOT EXISTS tournament_games (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id),
  platform    TEXT NOT NULL,
  external_game_id TEXT NOT NULL,
  round       INTEGER,
  white_username TEXT NOT NULL,
  black_username TEXT NOT NULL,
  white_player_id TEXT,
  black_player_id TEXT,
  result      TEXT NOT NULL CHECK (result IN ('1-0','0-1','1/2-1/2')),
  status      TEXT NOT NULL CHECK (status IN ('confirmed','pending','contested','void','ignored')),
  note        TEXT,
  source      TEXT NOT NULL,
  played_at   INTEGER,
  collected_at INTEGER NOT NULL,
  validated_by TEXT,
  validated_at INTEGER,
  UNIQUE (platform, external_game_id)
);
CREATE INDEX IF NOT EXISTS idx_tg_tournament ON tournament_games(tournament_id, status);

CREATE TABLE IF NOT EXISTS monthly_awards (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  month     TEXT NOT NULL,
  award     TEXT NOT NULL,
  category  TEXT NOT NULL,
  player_id TEXT NOT NULL,
  value     REAL,
  details   TEXT,
  computed_at INTEGER NOT NULL,
  UNIQUE (month, award, category)
);

CREATE TABLE IF NOT EXISTS sync_jobs (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  type      TEXT NOT NULL,
  platform  TEXT,
  player_id TEXT,
  account_id INTEGER,
  tournament_id INTEGER,
  status    TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed','dead')),
  attempts  INTEGER NOT NULL DEFAULT 0,
  run_after INTEGER NOT NULL,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_jobs_due ON sync_jobs(status, run_after);

CREATE TABLE IF NOT EXISTS sync_logs (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id    INTEGER,
  level     TEXT NOT NULL,
  platform  TEXT,
  message   TEXT NOT NULL,
  http_status INTEGER,
  duration_ms INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS anomalies (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  kind      TEXT NOT NULL,
  player_id TEXT,
  entity    TEXT,
  details   TEXT,
  status    TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewed','dismissed')),
  created_at INTEGER NOT NULL,
  reviewed_by TEXT,
  reviewed_at INTEGER,
  review_note TEXT
);

CREATE TABLE IF NOT EXISTS notifications (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id TEXT,
  kind      TEXT NOT NULL,
  title     TEXT NOT NULL,
  body      TEXT,
  created_at INTEGER NOT NULL,
  read_at   INTEGER
);
CREATE INDEX IF NOT EXISTS idx_notif ON notifications(player_id, created_at);

-- Journal d'audit : en ajout seul (les triggers interdisent toute modification / suppression).
CREATE TABLE IF NOT EXISTS audit_logs (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  actor     TEXT NOT NULL,
  action    TEXT NOT NULL,
  entity    TEXT NOT NULL,
  entity_id TEXT,
  reason    TEXT,
  before    TEXT,
  after     TEXT,
  created_at INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_logs
BEGIN SELECT RAISE(ABORT, 'audit_logs est en ajout seul'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_logs
BEGIN SELECT RAISE(ABORT, 'audit_logs est en ajout seul'); END;
`;

export function openDb(file = ':memory:') {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  const playerColumns = new Set(db.prepare('PRAGMA table_info(players)').all().map((c) => c.name));
  if (!playerColumns.has('manual_sync_requested_at')) db.exec('ALTER TABLE players ADD COLUMN manual_sync_requested_at INTEGER');
  const accountColumns = new Set(db.prepare('PRAGMA table_info(external_accounts)').all().map((c) => c.name));
  if (!accountColumns.has('games_synced_at')) db.exec('ALTER TABLE external_accounts ADD COLUMN games_synced_at INTEGER');
  const tournamentColumns = new Set(db.prepare('PRAGMA table_info(tournaments)').all().map((c) => c.name));
  if (!tournamentColumns.has('ranking_weight')) db.exec('ALTER TABLE tournaments ADD COLUMN ranking_weight REAL NOT NULL DEFAULT 1.0 CHECK (ranking_weight > 0 AND ranking_weight <= 5)');
  return db;
}

/** Exécute fn dans une transaction (BEGIN IMMEDIATE) ; annule en cas d'exception. */
export function tx(db, fn) {
  if (db.isTransaction) return fn(); // déjà dans une transaction
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
