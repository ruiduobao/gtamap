-- GTAmap community GitHub OAuth identity overlay (D1 / SQLite).
-- Idempotent: safe to re-run. Independent of email identities and existing
-- username/password accounts; no email is collected or stored for GitHub
-- sign-in. Only the stable numeric GitHub user id from the authenticated
-- /user response is stored.
--
-- github_oauth_states holds short-lived one-time login attempts keyed by
-- SHA-256 hashes. code_verifier is the PKCE S256 verifier, kept only until the
-- state is atomically consumed by the callback and never logged or exposed.
-- Existing schema_version in meta stays "1" so existing /status and /health
-- checks are unaffected.

CREATE TABLE IF NOT EXISTS github_identities (
    github_user_id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS github_oauth_states (
    state_hash TEXT PRIMARY KEY,
    browser_hash TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    return_to TEXT NOT NULL,
    code_verifier TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_github_oauth_states_expires
    ON github_oauth_states(expires_at);
