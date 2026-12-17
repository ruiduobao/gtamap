-- GTAmap community email identity and auth rate-limit overlay (D1 / SQLite).
-- Independent of 0001_init.sql: existing username-only accounts are untouched
-- and keep working through the legacy username/password login path.
--
-- email_identities is one-to-one with users and stores only an identity used
-- for login. email_verified is 0 until a real verification flow exists; an
-- unverified email is never accepted as proof of ownership or for recovery.
-- No plaintext passwords or raw session tokens are stored in this table.
-- auth_rate_limits stores only SHA-256 bucket keys (never raw emails or IPs).

CREATE TABLE IF NOT EXISTS email_identities (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    email_key TEXT NOT NULL UNIQUE,
    email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1)),
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_email_identities_created
    ON email_identities(created_at);

CREATE TABLE IF NOT EXISTS auth_rate_limits (
    bucket_key TEXT NOT NULL,
    window_start INTEGER NOT NULL,
    attempts INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    PRIMARY KEY (bucket_key, window_start)
);

CREATE INDEX IF NOT EXISTS idx_auth_rate_limits_expires
    ON auth_rate_limits(expires_at);
