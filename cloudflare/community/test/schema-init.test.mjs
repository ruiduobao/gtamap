// Offline regression for the additive schema initializer. Uses Node's
// built-in SQLite in memory; no network, no real D1, no files written.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { ensureCommunitySchema, COMMUNITY_SCHEMA_STAGES } from "../schema-init.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const communityDir = path.resolve(here, "..");
const migrationsDir = path.join(communityDir, "migrations");
const schemaInitPath = path.join(communityDir, "schema-init.js");

function sqlFiles() {
  return fs.readdirSync(migrationsDir).filter((n) => /^\d+.*\.sql$/i.test(n)).sort();
}
function readMigration(prefix) {
  const name = sqlFiles().find((n) => n.startsWith(prefix));
  assert.ok(name, `missing migration ${prefix}`);
  return fs.readFileSync(path.join(migrationsDir, name), "utf8");
}

function exec(db, sql, ...params) {
  return db.prepare(sql).run(...params);
}
function all(db, sql, ...params) {
  return db.prepare(sql).all(...params);
}
function one(db, sql, ...params) {
  return db.prepare(sql).get(...params);
}

class SqliteD1 {
  constructor(sqlite) {
    this.sqlite = sqlite;
    this.batches = 0;
    this.prepares = 0;
    this.batchSql = [];
    this.failNext = false;
  }
  prepare(sql) {
    this.prepares += 1;
    return { sql };
  }
  async batch(statements) {
    this.batches += 1;
    for (const s of statements) this.batchSql.push(s.sql);
    if (this.failNext) {
      this.failNext = false;
      throw new Error("injected storage failure");
    }
    this.sqlite.exec("BEGIN IMMEDIATE");
    try {
      for (const s of statements) this.sqlite.exec(s.sql);
      this.sqlite.exec("COMMIT");
    } catch (err) {
      try { this.sqlite.exec("ROLLBACK"); } catch { /* ignore */ }
      throw err;
    }
  }
}

function seedLegacy() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec(readMigration("0001"));
  exec(sqlite, "INSERT INTO users(id, username, username_key, password_hash, created_at) VALUES (1,'legacy','legacy','hash','2026-01-01T00:00:00.000Z')");
  exec(sqlite, "INSERT INTO sessions(token_hash, user_id, created_at, expires_at) VALUES ('tok',1,'2026-01-01T00:00:00.000Z','2099-01-01T00:00:00.000Z')");
  exec(sqlite, "INSERT INTO units(year, level, unit_id, version, action, name, iso3, source_url, comment, username, user_id, geometry_json, geometry_quality, geometry_sha256, created_at) VALUES (2025,1,'u_old',1,'create','Old','OLD','https://example.org','c','legacy',1,NULL,'preview','sha','2026-01-01T00:00:00.000Z')");
  exec(sqlite, "INSERT INTO revisions(year, level, unit_id, version, parent_version, action, name, iso3, source_url, comment, username, user_id, geometry_json, geometry_sha256, geometry_quality, geometry_changed, created_at) VALUES (2025,1,'u_old',1,0,'create','Old','OLD','https://example.org','c','legacy',1,NULL,'sha','preview',1,'2026-01-01T00:00:00.000Z')");
  exec(sqlite, "INSERT INTO idempotency_keys(user_id, key_hash, request_hash, response_json, created_at) VALUES (1,'k','r','{}','2026-01-01T00:00:00.000Z')");
  return sqlite;
}

function legacySnapshot(sqlite) {
  const tables = ["meta", "users", "sessions", "units", "revisions", "idempotency_keys"];
  const out = {};
  for (const t of tables) out[t] = all(sqlite, `SELECT * FROM ${t} ORDER BY 1`);
  const schema = all(sqlite, "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND tbl_name IN ('meta','users','sessions','units','revisions','idempotency_keys') ORDER BY type, name");
  return { out, schema };
}
function sha(value) {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function tableNames(sqlite) {
  return all(sqlite, "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((r) => r.name);
}

test("generated module embeds only stages 2 and 3, never 0004", () => {
  assert.deepEqual(COMMUNITY_SCHEMA_STAGES, [2, 3]);
  const text = fs.readFileSync(schemaInitPath, "utf8");
  assert.match(text, /AUTO-GENERATED/);
  assert.match(text, /CREATE TRIGGER IF NOT EXISTS/);
  assert.doesNotMatch(text, /github/i);
  assert.doesNotMatch(text, /\b(DROP|ALTER|INSERT INTO|DELETE FROM|PRAGMA|ATTACH|DETACH)\b/i);
  assert.doesNotMatch(text, /https?:\/\//);
  assert.doesNotMatch(text, /import\s+.*from\s+["'](node:)?fs["']/);
});

test("legacy database: stage 2 preserves old tables, rows, schema_version and triggers", async () => {
  const sqlite = seedLegacy();
  const before = legacySnapshot(sqlite);
  const d1 = new SqliteD1(sqlite);
  const env = { COMMUNITY_DB: d1 };
  await ensureCommunitySchema(env, 2);
  assert.equal(d1.batches, 1);
  const after = legacySnapshot(sqlite);
  assert.equal(sha(after), sha(before));
  assert.ok(tableNames(sqlite).includes("email_identities"));
  assert.ok(tableNames(sqlite).includes("auth_rate_limits"));
  assert.equal(one(sqlite, "SELECT value FROM meta WHERE key='schema_version'").value, "1");
  assert.equal(one(sqlite, "SELECT COUNT(*) AS c FROM users").c, 1);
  assert.equal(one(sqlite, "SELECT COUNT(*) AS c FROM revisions").c, 1);
  assert.throws(() => exec(sqlite, "UPDATE revisions SET comment='x'"), /immutable/i);
});

test("stage 2 idempotent, cached on hot path, and safe under concurrent calls", async () => {
  const sqlite = seedLegacy();
  const d1 = new SqliteD1(sqlite);
  const env = { COMMUNITY_DB: d1 };
  await Promise.all(Array.from({ length: 5 }, () => ensureCommunitySchema(env, 2)));
  assert.ok(d1.batches >= 1 && d1.batches <= 5, "concurrent cold calls are idempotent");
  assert.ok(tableNames(sqlite).includes("email_identities"));
  const batchesAfterCold = d1.batches;
  const prepares = d1.prepares;
  for (let i = 0; i < 20; i += 1) await ensureCommunitySchema(env, 2);
  assert.equal(d1.batches, batchesAfterCold, "hot path does not replay DDL");
  assert.equal(d1.prepares, prepares, "hot path performs no DB work");
});

test("stage 3 creates feedback tables and immutability/readiness triggers", async () => {
  const sqlite = seedLegacy();
  const d1 = new SqliteD1(sqlite);
  const env = { COMMUNITY_DB: d1 };
  const before = legacySnapshot(sqlite);
  await ensureCommunitySchema(env, 3);
  assert.equal(sha(legacySnapshot(sqlite)), sha(before), "stage 3 leaves legacy data untouched");
  assert.ok(!tableNames(sqlite).includes("email_identities"), "stage 3 does not create 0002 tables");
  assert.ok(!tableNames(sqlite).includes("auth_rate_limits"), "stage 3 does not create 0002 tables");
  for (const t of [
    "feedback_uploads", "feedback_upload_chunks", "feedback_reports",
    "feedback_attachments", "feedback_idempotency", "feedback_rate_limits",
    "feedback_review_log", "feedback_admins",
  ]) {
    assert.ok(tableNames(sqlite).includes(t), `missing ${t}`);
  }
  const triggers = all(sqlite, "SELECT name FROM sqlite_master WHERE type='trigger' ORDER BY name").map((r) => r.name);
  assert.ok(triggers.includes("feedback_attachments_ready_guard"));
  assert.ok(triggers.includes("feedback_chunks_open_guard"));
  assert.ok(triggers.includes("feedback_review_log_no_update"));
  assert.ok(triggers.includes("feedback_review_log_no_delete"));
  // Trigger guards must behave identically to a wrangler-applied 0003.
  assert.throws(() => {
    exec(sqlite, "INSERT INTO feedback_attachments(attachment_id, receipt_id, upload_id, filename, content_type, size_bytes, sha256, created_at) VALUES ('a','r','u','f','text/plain',1,'s','t')");
  }, /not ready/i);
  exec(sqlite, "INSERT INTO feedback_reports(receipt_id, receipt_token_hash, feedback_type, consent, created_at, updated_at) VALUES ('r1','h','x',1,'t','t')");
  exec(sqlite, "INSERT INTO feedback_review_log(receipt_id, actor_user_id, actor_username, from_status, to_status, created_at) VALUES ('r1',1,'admin','new','triaged','t')");
  assert.throws(() => exec(sqlite, "UPDATE feedback_review_log SET note='x'"), /immutable/i);
  assert.throws(() => exec(sqlite, "DELETE FROM feedback_review_log"), /immutable/i);
});

test("stage 2 and stage 3 prepare only their own module and stay cached", async () => {
  const sqlite = seedLegacy();
  const d1 = new SqliteD1(sqlite);
  const env = { COMMUNITY_DB: d1 };
  await ensureCommunitySchema(env, 2);
  assert.equal(d1.batches, 1);
  assert.equal(d1.batchSql.filter((s) => /^CREATE TABLE IF NOT EXISTS email_identities/.test(s)).length, 1);
  await ensureCommunitySchema(env, 3);
  assert.equal(d1.batches, 2);
  assert.equal(d1.batchSql.filter((s) => /^CREATE TABLE IF NOT EXISTS email_identities/.test(s)).length, 1, "stage 3 does not replay stage 2 DDL");
  await ensureCommunitySchema(env, 3);
  await ensureCommunitySchema(env, 2);
  assert.equal(d1.batches, 2);
  assert.equal(d1.batchSql.filter((s) => /^CREATE TABLE IF NOT EXISTS feedback_reports/.test(s)).length, 1);
});

test("concurrent stage 2 and stage 3 on one binding are idempotent", async () => {
  const sqlite = seedLegacy();
  const d1 = new SqliteD1(sqlite);
  const env = { COMMUNITY_DB: d1 };
  await Promise.all([
    ensureCommunitySchema(env, 2),
    ensureCommunitySchema(env, 3),
    ensureCommunitySchema(env, 2),
  ]);
  assert.ok(d1.batches >= 2 && d1.batches <= 4);
  assert.ok(tableNames(sqlite).includes("email_identities"));
  assert.ok(tableNames(sqlite).includes("feedback_reports"));
});

test("failed batch surfaces storage_unavailable and retries on next call", async () => {
  const sqlite = seedLegacy();
  const d1 = new SqliteD1(sqlite);
  const env = { COMMUNITY_DB: d1 };
  d1.failNext = true;
  await assert.rejects(() => ensureCommunitySchema(env, 2), (err) => err.status === 503 && err.code === "storage_unavailable");
  assert.ok(!tableNames(sqlite).includes("email_identities"));
  await ensureCommunitySchema(env, 2);
  assert.ok(tableNames(sqlite).includes("email_identities"));
  assert.equal(d1.batches, 2);
});

test("no Promise or D1 state is retained across calls; cache only done stages", async () => {
  const sqlite = seedLegacy();
  const d1 = new SqliteD1(sqlite);
  const env = { COMMUNITY_DB: d1 };
  const first = ensureCommunitySchema(env, 2);
  assert.equal(typeof first.then, "function");
  await first;
  // A fresh env object referencing the same binding still hits the done cache.
  const prepares = d1.prepares;
  await ensureCommunitySchema({ COMMUNITY_DB: d1 }, 2);
  assert.equal(d1.prepares, prepares);
  // Calling on a different binding (preview/local) still prepares its own DB.
  const other = new SqliteD1(seedLegacy());
  await ensureCommunitySchema({ COMMUNITY_DB: other }, 2);
  assert.equal(other.batches, 1);
});

test("empty database creates only the requested module tables and never legacy tables", async () => {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  const d1 = new SqliteD1(sqlite);
  await ensureCommunitySchema({ COMMUNITY_DB: d1 }, 2);
  assert.deepEqual(tableNames(sqlite), ["auth_rate_limits", "email_identities"]);
  await ensureCommunitySchema({ COMMUNITY_DB: d1 }, 3);
  const after = tableNames(sqlite);
  for (const old of ["meta", "users", "sessions", "units", "revisions", "idempotency_keys"]) {
    assert.ok(!after.includes(old), `must not create legacy table ${old}`);
  }
  const feedbackOnly = new DatabaseSync(":memory:");
  feedbackOnly.exec("PRAGMA foreign_keys = ON");
  const d3 = new SqliteD1(feedbackOnly);
  await ensureCommunitySchema({ COMMUNITY_DB: d3 }, 3);
  assert.ok(!tableNames(feedbackOnly).includes("email_identities"));
  assert.ok(!tableNames(feedbackOnly).includes("auth_rate_limits"));
  assert.ok(tableNames(feedbackOnly).includes("feedback_reports"));
});

test("separate preview/local binding with migrations already applied works idempotently", async () => {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec(readMigration("0001"));
  sqlite.exec(readMigration("0002"));
  sqlite.exec(readMigration("0003"));
  exec(sqlite, "INSERT INTO meta(key, value) VALUES ('extra','keep')");
  const d1 = new SqliteD1(sqlite);
  await ensureCommunitySchema({ COMMUNITY_DB: d1 }, 3);
  assert.equal(d1.batches, 1);
  assert.equal(one(sqlite, "SELECT value FROM meta WHERE key='extra'").value, "keep");
  assert.ok(tableNames(sqlite).includes("feedback_reports"));
});

test("two bindings on the same database replay IF NOT EXISTS without corruption", async () => {
  const sqlite = seedLegacy();
  const a = new SqliteD1(sqlite);
  const b = new SqliteD1(sqlite);
  const before = legacySnapshot(sqlite);
  await Promise.all([
    ensureCommunitySchema({ COMMUNITY_DB: a }, 2),
    ensureCommunitySchema({ COMMUNITY_DB: b }, 2),
  ]);
  assert.equal(a.batches, 1);
  assert.equal(b.batches, 1);
  assert.equal(sha(legacySnapshot(sqlite)), sha(before));
  assert.equal(one(sqlite, "PRAGMA integrity_check").integrity_check, "ok");
});

test("unsupported or missing binding stages fail without executing SQL", async () => {
  const sqlite = seedLegacy();
  const d1 = new SqliteD1(sqlite);
  const env = { COMMUNITY_DB: d1 };
  for (const bad of [1, 4, 5, 0, -1, "2", null, undefined, 2.5]) {
    await assert.rejects(() => ensureCommunitySchema(env, bad), TypeError);
  }
  assert.equal(d1.batches, 0);
  await assert.rejects(() => ensureCommunitySchema({}, 2), (err) => err.status === 503);
});
