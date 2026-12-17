-- GTAmap feedback / clues overlay schema (Cloudflare D1 / SQLite).
-- Independent, replay-safe additive migration: only CREATE ... IF NOT EXISTS.
-- Does not modify users, sessions, meta, units, revisions or any existing data.
-- Fixed table names are provided once by the idempotent schema initializer.
--
-- Storage notes:
-- - Attachment bytes are stored as 512 KiB BLOB chunks in feedback_upload_chunks.
--   Each row stays well below the D1 2 MB row/BLOB limit; no base64 expansion.
-- - Upload/receipt tokens are stored only as SHA-256 hex hashes.
-- - Reviewer status is an explicit D1 assignment in feedback_admins(user_id),
--   not a new role column on users and not name-based auto-authorization.

CREATE TABLE IF NOT EXISTS feedback_uploads (
    upload_id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL,
    filename TEXT NOT NULL,
    content_type TEXT NOT NULL,
    extension TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    sha256 TEXT,
    chunk_size INTEGER NOT NULL,
    chunk_count INTEGER NOT NULL,
    status TEXT NOT NULL,
    client_hash TEXT NOT NULL,
    user_id INTEGER,
    report_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    completed_at TEXT,
    attached_at TEXT,
    expires_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_feedback_uploads_status_expiry
    ON feedback_uploads(status, expires_at);
CREATE INDEX IF NOT EXISTS idx_feedback_uploads_client_pending
    ON feedback_uploads(client_hash, status);
CREATE INDEX IF NOT EXISTS idx_feedback_uploads_report
    ON feedback_uploads(report_id);

-- One row per uploaded chunk. blob_data is the raw chunk (512 KiB except the
-- final chunk); storage stays entirely inside the existing D1 binding.
CREATE TABLE IF NOT EXISTS feedback_upload_chunks (
    upload_id TEXT NOT NULL,
    chunk_index INTEGER NOT NULL,
    size_bytes INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    blob_data BLOB NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (upload_id, chunk_index)
);
CREATE INDEX IF NOT EXISTS idx_feedback_upload_chunks_upload
    ON feedback_upload_chunks(upload_id);

-- Privacy: contact_email is stored only here for private reviewer access. It is
-- never included in public status, receipt lookup responses, or logs.
CREATE TABLE IF NOT EXISTS feedback_reports (
    receipt_id TEXT PRIMARY KEY,
    receipt_token_hash TEXT NOT NULL,
    feedback_type TEXT NOT NULL,
    country TEXT,
    iso3 TEXT,
    level TEXT,
    year INTEGER,
    description TEXT NOT NULL DEFAULT '',
    source_url TEXT,
    contact_email TEXT,
    consent INTEGER NOT NULL,
    submitter_user_id INTEGER,
    submitter_username TEXT,
    status TEXT NOT NULL DEFAULT 'new',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_feedback_reports_created
    ON feedback_reports(created_at DESC, receipt_id DESC);
CREATE INDEX IF NOT EXISTS idx_feedback_reports_status_created
    ON feedback_reports(status, created_at DESC);

CREATE TABLE IF NOT EXISTS feedback_attachments (
    attachment_id TEXT PRIMARY KEY,
    receipt_id TEXT NOT NULL,
    upload_id TEXT NOT NULL UNIQUE,
    filename TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (receipt_id) REFERENCES feedback_reports(receipt_id) ON DELETE CASCADE,
    FOREIGN KEY (upload_id) REFERENCES feedback_uploads(upload_id)
);
CREATE INDEX IF NOT EXISTS idx_feedback_attachments_report
    ON feedback_attachments(receipt_id);

-- Guard: an upload may only be attached to a report after it was explicitly
-- marked ready by finalize; double-attach aborts the batch via the
-- UNIQUE(upload_id) constraint. Concurrent submit batches roll back atomically.
CREATE TRIGGER IF NOT EXISTS feedback_attachments_ready_guard
BEFORE INSERT ON feedback_attachments
WHEN NOT EXISTS (
    SELECT 1 FROM feedback_uploads
    WHERE upload_id = NEW.upload_id AND status = 'ready'
)
BEGIN
    SELECT RAISE(ABORT, 'attachment upload is not ready');
END;

-- Chunks are append/overwrite only while an upload is still open.
CREATE TRIGGER IF NOT EXISTS feedback_chunks_open_guard
BEFORE INSERT ON feedback_upload_chunks
WHEN NOT EXISTS (
    SELECT 1 FROM feedback_uploads
    WHERE upload_id = NEW.upload_id AND status IN ('init', 'uploading')
)
BEGIN
    SELECT RAISE(ABORT, 'upload is not accepting chunks');
END;

-- Idempotent submission cache, scoped per authenticated user or anonymous scope.
CREATE TABLE IF NOT EXISTS feedback_idempotency (
    scope TEXT NOT NULL,
    key_hash TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    response_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (scope, key_hash)
);
CREATE INDEX IF NOT EXISTS idx_feedback_idempotency_created
    ON feedback_idempotency(created_at);

-- Fixed-window counters keyed by salted client hash + action; raw IPs are never
-- stored. Also used for byte quotas (count = amount).
CREATE TABLE IF NOT EXISTS feedback_rate_limits (
    bucket TEXT PRIMARY KEY,
    window_start INTEGER NOT NULL,
    count INTEGER NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_feedback_rate_limits_window
    ON feedback_rate_limits(window_start);

-- Append-only reviewer audit trail.
CREATE TABLE IF NOT EXISTS feedback_review_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    receipt_id TEXT NOT NULL,
    actor_user_id INTEGER NOT NULL,
    actor_username TEXT NOT NULL,
    from_status TEXT NOT NULL,
    to_status TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (receipt_id) REFERENCES feedback_reports(receipt_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_feedback_review_log_receipt
    ON feedback_review_log(receipt_id, id);

CREATE TRIGGER IF NOT EXISTS feedback_review_log_no_update
BEFORE UPDATE ON feedback_review_log
BEGIN
    SELECT RAISE(ABORT, 'feedback review log is immutable');
END;

CREATE TRIGGER IF NOT EXISTS feedback_review_log_no_delete
BEFORE DELETE ON feedback_review_log
BEGIN
    SELECT RAISE(ABORT, 'feedback review log is immutable');
END;

-- Explicit reviewer allowlist by existing users.id. This is not a users.role:
-- without an INSERT here a session can never become a reviewer, and there is
-- no public endpoint or username/env auto-grant to claim reviewer access.
CREATE TABLE IF NOT EXISTS feedback_admins (
    user_id INTEGER PRIMARY KEY,
    created_at TEXT NOT NULL
);
