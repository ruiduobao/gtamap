-- GTAmap community cloud overlay schema (Cloudflare D1 / SQLite).
-- Pure SQL, idempotent (IF NOT EXISTS / INSERT OR IGNORE): safe to re-run.
-- Independent of the published v1.1 SQLite database and of the local Python
-- community database. Only community edits/accounts/sessions live here.

CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
INSERT OR IGNORE INTO meta(key, value) VALUES ('schema_version', '1');
INSERT OR IGNORE INTO meta(key, value) VALUES ('frozen', '0');

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    username_key TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);

-- Latest state of each community overlay unit. Geometry is NULL for
-- metadata-only updates on baseline units: the baseline geometry stays in the
-- published baseline data and is never duplicated into D1.
CREATE TABLE IF NOT EXISTS units (
    year INTEGER NOT NULL,
    level INTEGER NOT NULL,
    unit_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    action TEXT NOT NULL,
    name TEXT NOT NULL,
    iso3 TEXT NOT NULL,
    source_url TEXT NOT NULL,
    comment TEXT NOT NULL,
    username TEXT NOT NULL,
    user_id INTEGER,
    geometry_json TEXT,
    geometry_quality TEXT NOT NULL,
    geometry_sha256 TEXT,
    created_at TEXT NOT NULL,
    PRIMARY KEY (year, level, unit_id)
);

-- Immutable revision snapshots. geometry_json is NULL unless that revision
-- actually changed/created a community geometry.
CREATE TABLE IF NOT EXISTS revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    year INTEGER NOT NULL,
    level INTEGER NOT NULL,
    unit_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    parent_version INTEGER NOT NULL,
    action TEXT NOT NULL,
    name TEXT NOT NULL,
    iso3 TEXT NOT NULL,
    source_url TEXT NOT NULL,
    comment TEXT NOT NULL,
    username TEXT NOT NULL,
    user_id INTEGER,
    geometry_json TEXT,
    geometry_sha256 TEXT,
    geometry_quality TEXT NOT NULL,
    geometry_changed INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(year, level, unit_id, version)
);
CREATE INDEX IF NOT EXISTS idx_revisions_lookup ON revisions(year, level, unit_id, version DESC);
CREATE INDEX IF NOT EXISTS idx_revisions_recent ON revisions(year, level, id DESC);

-- Revisions are append-only. Application code never updates/deletes them;
-- these triggers make accidental or malicious mutation fail at the database.
CREATE TRIGGER IF NOT EXISTS revisions_no_update
BEFORE UPDATE ON revisions
BEGIN
    SELECT RAISE(ABORT, 'revisions are immutable');
END;

CREATE TRIGGER IF NOT EXISTS revisions_no_delete
BEFORE DELETE ON revisions
BEGIN
    SELECT RAISE(ABORT, 'revisions are immutable');
END;

-- Optimistic locking guard for updates of an existing community row:
-- the parent revision version must still match units.version. A concurrent
-- writer that advanced units.version causes this insert to ABORT the batch.
-- First writes to a baseline unit use parent_version = 0 and skip this guard.
CREATE TRIGGER IF NOT EXISTS revisions_parent_guard
BEFORE INSERT ON revisions
WHEN NEW.parent_version > 0 AND NOT EXISTS (
    SELECT 1 FROM units
    WHERE year = NEW.year AND level = NEW.level
      AND unit_id = NEW.unit_id AND version = NEW.parent_version
)
BEGIN
    SELECT RAISE(ABORT, 'revision parent version mismatch');
END;

-- Idempotent response cache, scoped per user. Stores a hash of the canonical
-- request body so reusing a key for a different payload is rejected.
CREATE TABLE IF NOT EXISTS idempotency_keys (
    user_id INTEGER NOT NULL,
    key_hash TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    response_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, key_hash)
);
