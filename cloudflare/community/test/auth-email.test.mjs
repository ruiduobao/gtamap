// Email/password identity tests: registration, login from a fresh browser
// session, logout, legacy username accounts, duplicate/case handling, weak
// passwords, rate limits, concurrency and non-disclosure of email addresses.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { BASE_URL, TEST_PASSWORD, makeHarness } from "./helpers.mjs";
import { hashPassword, hashSessionToken, privateRateDigest } from "../auth.js";

const STRONG_PASSWORD = "Zephyr!Maple9-Cedar";
const EMAIL = "alice.case+tag@example.org";

function sha256Hex(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function cookieValue(cookiePair) {
  const eq = cookiePair.indexOf("=");
  return eq >= 0 ? cookiePair.slice(eq + 1).split(";", 1)[0] : "";
}

test("email registration creates an unverified identity and works across browser sessions", async () => {
  const h = makeHarness();
  const reg = await h.api("POST", "/register", {
    json: { email: EMAIL, password: STRONG_PASSWORD },
  });
  assert.equal(reg.status, 200, reg.text);
  assert.ok(reg.json && typeof reg.json.username === "string");
  assert.match(reg.json.username, /^user_[0-9a-f]{8}$/);
  assert.ok(!reg.text.toLowerCase().includes(EMAIL));
  const cookieA = reg.setCookie.split(";", 1)[0];
  const lowCookie = reg.setCookie.toLowerCase();
  for (const part of ["rdb_community_session=", "httponly", "samesite=lax", "path=/", "secure", "max-age=604800"]) {
    assert.ok(lowCookie.includes(part), part);
  }

  // Email is stored only in the identity table, normalized, and not verified.
  const user = h.sqlite.prepare("SELECT * FROM users WHERE username = ?").get(reg.json.username);
  assert.ok(user);
  assert.equal(Object.prototype.hasOwnProperty.call(user, "email"), false);
  const identity = h.sqlite.prepare("SELECT * FROM email_identities WHERE user_id = ?").get(user.id);
  assert.equal(identity.email, EMAIL.toLowerCase());
  assert.equal(identity.email_key, EMAIL.toLowerCase());
  assert.equal(identity.email_verified, 0);
  assert.ok(!user.password_hash.includes(STRONG_PASSWORD));

  const me = await h.api("GET", "/me", { cookie: cookieA });
  assert.deepEqual(me.json, { username: reg.json.username });
  assert.ok(!me.text.toLowerCase().includes(EMAIL));

  // A completely fresh client (no previous cookie) can sign in by email.
  const loginB = await h.api("POST", "/login", {
    json: { email: EMAIL.toUpperCase(), password: STRONG_PASSWORD },
  });
  assert.equal(loginB.status, 200, loginB.text);
  assert.deepEqual(loginB.json, { username: reg.json.username });
  assert.notEqual(loginB.setCookie, reg.setCookie);
  const cookieB = loginB.setCookie.split(";", 1)[0];
  assert.notEqual(cookieA, cookieB);
  assert.ok(!loginB.text.toLowerCase().includes(EMAIL));

  // Both browser sessions are independent and can write.
  const createdA = await h.postChange(cookieA, { name: "Email Editor A" });
  assert.equal(createdA.status, 200, createdA.text);
  const createdB = await h.postChange(cookieB, { name: "Email Editor B" });
  assert.equal(createdB.status, 200, createdB.text);

  // Session tokens are only stored as SHA-256 hashes.
  const tokenA = cookieValue(cookieA);
  const tokenB = cookieValue(cookieB);
  const sessions = h.sqlite.prepare("SELECT token_hash FROM sessions").all();
  assert.equal(sessions.length, 2);
  assert.ok(sessions.some((row) => row.token_hash === sha256Hex(tokenA)));
  assert.ok(sessions.some((row) => row.token_hash === sha256Hex(tokenB)));
  assert.ok(!sessions.some((row) => row.token_hash === tokenA || row.token_hash === tokenB));
  assert.ok(!JSON.stringify(sessions).includes(tokenA));
  assert.ok(!JSON.stringify(sessions).includes(tokenB));
  assert.ok(!JSON.stringify(h.sqlite.prepare("SELECT * FROM users").all()).includes(STRONG_PASSWORD));

  // Logging out one browser leaves the other session alive.
  const logoutA = await h.api("POST", "/logout", { json: {}, cookie: cookieA });
  assert.equal(logoutA.status, 200, logoutA.text);
  assert.deepEqual(logoutA.json, {});
  assert.ok(logoutA.setCookie.toLowerCase().includes("max-age=0"));
  assert.deepEqual((await h.api("GET", "/me", { cookie: cookieA })).json, { username: null });
  assert.deepEqual((await h.api("GET", "/me", { cookie: cookieB })).json, { username: reg.json.username });
  const changeAfterLogout = await h.postChange(cookieA, { name: "Should Be Rejected" });
  assert.equal(changeAfterLogout.status, 401);
  assert.equal(changeAfterLogout.json.error, "auth_required");

  // A wrong password is rejected; identifier accepts an email and an old username.
  const badCase = await h.api("POST", "/login", {
    json: { email: EMAIL, password: STRONG_PASSWORD + "-wrong" },
  });
  assert.equal(badCase.status, 401);
  assert.equal(badCase.json.error, "invalid_credentials");
  const viaIdentifier = await h.api("POST", "/login", {
    json: { identifier: EMAIL, password: STRONG_PASSWORD },
  });
  assert.equal(viaIdentifier.status, 200, viaIdentifier.text);
  assert.equal(viaIdentifier.json.username, reg.json.username);
});

test("legacy username accounts stay compatible and email never auto-merges or takes them over", async () => {
  const h = makeHarness();
  const legacyReg = await h.api("POST", "/register", {
    json: { username: "legacy_user", password: TEST_PASSWORD },
  });
  assert.equal(legacyReg.status, 200, legacyReg.text);
  assert.deepEqual(legacyReg.json, { username: "legacy_user" });
  assert.equal(h.sqlite.prepare("SELECT COUNT(*) AS n FROM email_identities").get().n, 0);

  const legacyLogin = await h.api("POST", "/login", {
    json: { username: "LEGACY_USER", password: TEST_PASSWORD },
  });
  assert.equal(legacyLogin.status, 200, legacyLogin.text);
  assert.deepEqual(legacyLogin.json, { username: "legacy_user" });

  // Registering an email that resembles the legacy username creates a new,
  // separate account only; it must never attach to or authenticate the old user.
  const emailReg = await h.api("POST", "/register", {
    json: { email: "legacy_user@example.org", password: STRONG_PASSWORD },
  });
  assert.equal(emailReg.status, 200, emailReg.text);
  assert.notEqual(emailReg.json.username, "legacy_user");

  const wrongLegacy = await h.api("POST", "/login", {
    json: { email: "legacy_user@example.org", password: TEST_PASSWORD },
  });
  assert.equal(wrongLegacy.status, 401);
  assert.equal(wrongLegacy.json.error, "invalid_credentials");

  const oldStillWorks = await h.api("POST", "/login", {
    json: { username: "legacy_user", password: TEST_PASSWORD },
  });
  assert.equal(oldStillWorks.status, 200, oldStillWorks.text);
  assert.deepEqual(oldStillWorks.json, { username: "legacy_user" });

  // An email registration may choose a username, but a colliding username is
  // rejected atomically and never leaves an orphan email identity.
  const collision = await h.api("POST", "/register", {
    json: { email: "collision@example.org", username: "LEGACY_USER", password: STRONG_PASSWORD },
  });
  assert.equal(collision.status, 409);
  assert.equal(collision.json.error, "username_taken");
  assert.equal(
    h.sqlite.prepare("SELECT COUNT(*) AS n FROM email_identities WHERE email_key = ?").get("collision@example.org").n,
    0
  );

  const custom = await h.api("POST", "/register", {
    json: { email: "custom@example.org", username: "custom_name", password: STRONG_PASSWORD },
  });
  assert.equal(custom.status, 200, custom.text);
  assert.equal(custom.json.username, "custom_name");
  const byEmail = await h.api("POST", "/login", {
    json: { email: "CUSTOM@EXAMPLE.ORG", password: STRONG_PASSWORD },
  });
  assert.equal(byEmail.status, 200, byEmail.text);
  assert.equal(byEmail.json.username, "custom_name");
});

test("email validation, case-insensitive uniqueness and weak-password rejection", async () => {
  const h = makeHarness();
  const reg = await h.api("POST", "/register", {
    json: { email: "  Alice@Example.ORG ", password: STRONG_PASSWORD },
  });
  assert.equal(reg.status, 200, reg.text);
  assert.equal(
    h.sqlite.prepare("SELECT email_key FROM email_identities").get().email_key,
    "alice@example.org"
  );

  for (const email of ["ALICE@example.org", "alice@EXAMPLE.ORG"]) {
    const dup = await h.api("POST", "/register", {
      json: { email, password: STRONG_PASSWORD },
    });
    assert.equal(dup.status, 409, `${email}: ${dup.text}`);
    assert.equal(dup.json.error, "email_taken");
  }
  assert.equal(h.sqlite.prepare("SELECT COUNT(*) AS n FROM users").get().n, 1);
  assert.equal(h.sqlite.prepare("SELECT COUNT(*) AS n FROM email_identities").get().n, 1);

  for (const email of [
    "no-at-sign", "a@@example.org", "@example.org", "a@", "a b@example.org",
    "a@example", "a@example..org", ".a@example.org", "a.@example.org",
    "a@-example.org", "a@example-.org", "a@example.c", 123, null,
  ]) {
    const r = await h.api("POST", "/register", {
      json: { email, password: STRONG_PASSWORD },
    });
    assert.equal(r.status, 400, `${JSON.stringify(email)}: ${r.text}`);
    assert.equal(r.json.error, "invalid_email");
  }

  for (const password of ["12345678", "aaaaaaaa", "abcdefgh", "password123", "qwerty12"]) {
    const r = await h.api("POST", "/register", {
      json: { email: `weak-${password}@example.org`, password },
    });
    assert.equal(r.status, 400, `${password}: ${r.text}`);
    assert.equal(r.json.error, "invalid_password");
  }
  assert.equal(h.sqlite.prepare("SELECT COUNT(*) AS n FROM users").get().n, 1);

  // Registration only understands username/email/password; login also accepts
  // a single identifier and rejects ambiguous or unknown fields.
  const unknown = await h.api("POST", "/register", {
    json: { email: "unknown@example.org", password: STRONG_PASSWORD, extra: 1 },
  });
  assert.equal(unknown.status, 400);
  assert.equal(unknown.json.error, "unknown_field");
  const missing = await h.api("POST", "/register", { json: { password: STRONG_PASSWORD } });
  assert.equal(missing.status, 400);
  assert.equal(missing.json.error, "missing_field");
  const ambiguous = await h.api("POST", "/login", {
    json: { email: "alice@example.org", username: "alice", password: STRONG_PASSWORD },
  });
  assert.equal(ambiguous.status, 400);
  assert.equal(ambiguous.json.error, "invalid_request");
});

test("login rate limits return 429, Retry-After and hashed bucket keys", async () => {
  const h = makeHarness({
    env: {
      COMMUNITY_LOGIN_RATE_LIMIT: "2",
      COMMUNITY_LOGIN_IP_RATE_LIMIT: "100",
      COMMUNITY_AUTH_RATE_WINDOW_SECONDS: "900",
    },
  });
  const reg = await h.api("POST", "/register", {
    json: { email: "limited@example.org", password: STRONG_PASSWORD },
  });
  assert.equal(reg.status, 200, reg.text);

  const attempt = (password, nowMs = undefined, ip = "203.0.113.7") => h.api("POST", "/login", {
    json: { email: "limited@example.org", password },
    headers: { "CF-Connecting-IP": ip },
    nowMs,
  });
  const first = await attempt("wrong-password-one", 1_800_000_000_000);
  const second = await attempt("wrong-password-two", 1_800_000_001_000);
  assert.equal(first.status, 401);
  assert.equal(second.status, 401);
  const batchesBeforeLimit = h.d1.batchCount;
  const third = await attempt(STRONG_PASSWORD, 1_800_000_002_000);
  assert.equal(third.status, 429, third.text);
  assert.equal(third.json.error, "rate_limited");
  assert.ok(Number(third.headers.get("retry-after")) >= 1);
  // One D1 batch handles cleanup + both UPSERTs + one SELECT for the attempt.
  assert.equal(h.d1.batchCount - batchesBeforeLimit, 1);

  // The counter lives in D1, not in process memory: a fresh service/harness
  // sharing the same database still sees the limit inside the window.
  const h2 = makeHarness({
    sqlite: h.sqlite,
    env: {
      COMMUNITY_LOGIN_RATE_LIMIT: "2",
      COMMUNITY_LOGIN_IP_RATE_LIMIT: "100",
      COMMUNITY_AUTH_RATE_WINDOW_SECONDS: "900",
    },
  });
  const persisted = await h2.api("POST", "/login", {
    json: { email: "limited@example.org", password: STRONG_PASSWORD },
    headers: { "CF-Connecting-IP": "203.0.113.7" },
    nowMs: 1_800_000_003_000,
  });
  assert.equal(persisted.status, 429, persisted.text);
  assert.equal(persisted.json.error, "rate_limited");

  // Bucket keys are hashes, never raw emails or IP addresses.
  const buckets = h.sqlite.prepare("SELECT bucket_key FROM auth_rate_limits").all();
  assert.ok(buckets.length > 0);
  for (const row of buckets) {
    assert.ok(row.bucket_key.startsWith("login-id:") || row.bucket_key.startsWith("login-ip:"));
    assert.ok(!row.bucket_key.includes("@"));
    assert.ok(!row.bucket_key.includes("203.0.113.7"));
  }

  // A new window allows the correct password again.
  const nextWindow = await attempt(STRONG_PASSWORD, 1_800_000_000_000 + 901_000);
  assert.equal(nextWindow.status, 200, nextWindow.text);
});

test("registration and login IP limits are enforced and D1 duplicate races stay unique", async () => {
  const h = makeHarness({
    env: {
      COMMUNITY_REGISTER_IP_RATE_LIMIT: "2",
      COMMUNITY_LOGIN_RATE_LIMIT: "50",
      COMMUNITY_LOGIN_IP_RATE_LIMIT: "2",
    },
  });
  const ip = "198.51.100.20";
  const reg1 = await h.api("POST", "/register", {
    json: { email: "ip-one@example.org", password: STRONG_PASSWORD },
    headers: { "CF-Connecting-IP": ip },
  });
  const reg2 = await h.api("POST", "/register", {
    json: { email: "ip-two@example.org", password: STRONG_PASSWORD },
    headers: { "CF-Connecting-IP": ip },
  });
  assert.equal(reg1.status, 200, reg1.text);
  assert.equal(reg2.status, 200, reg2.text);
  const reg3 = await h.api("POST", "/register", {
    json: { email: "ip-three@example.org", password: STRONG_PASSWORD },
    headers: { "CF-Connecting-IP": ip },
  });
  assert.equal(reg3.status, 429, reg3.text);
  assert.equal(reg3.json.error, "rate_limited");

  const loginIp1 = await h.api("POST", "/login", {
    json: { email: "ip-one@example.org", password: STRONG_PASSWORD },
    headers: { "CF-Connecting-IP": "198.51.100.99" },
  });
  const loginIp2 = await h.api("POST", "/login", {
    json: { email: "ip-two@example.org", password: STRONG_PASSWORD },
    headers: { "CF-Connecting-IP": "198.51.100.99" },
  });
  const loginIp3 = await h.api("POST", "/login", {
    json: { email: "ip-one@example.org", password: STRONG_PASSWORD },
    headers: { "CF-Connecting-IP": "198.51.100.99" },
  });
  assert.equal(loginIp1.status, 200, loginIp1.text);
  assert.equal(loginIp2.status, 200, loginIp2.text);
  assert.equal(loginIp3.status, 429, loginIp3.text);

  // Concurrent duplicate email registration: one wins, the other is a clean
  // 409, with one user, one identity and no orphaned session.
  const raceHarness = makeHarness();
  const raceEmail = "race@example.org";
  const [a, b] = await Promise.all([
    raceHarness.api("POST", "/register", {
      json: { email: raceEmail, password: STRONG_PASSWORD },
      headers: { "CF-Connecting-IP": "203.0.113.50" },
    }),
    raceHarness.api("POST", "/register", {
      json: { email: raceEmail.toUpperCase(), password: STRONG_PASSWORD },
      headers: { "CF-Connecting-IP": "203.0.113.51" },
    }),
  ]);
  const statuses = [a.status, b.status].sort((x, y) => x - y);
  assert.deepEqual(statuses, [200, 409], `${a.status}/${b.status}: ${a.text} | ${b.text}`);
  const loser = a.status === 409 ? a : b;
  assert.equal(loser.json.error, "email_taken");
  assert.equal(raceHarness.sqlite.prepare("SELECT COUNT(*) AS n FROM users").get().n, 1);
  assert.equal(raceHarness.sqlite.prepare("SELECT COUNT(*) AS n FROM email_identities").get().n, 1);
  assert.equal(raceHarness.sqlite.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 1);
  assert.equal(
    raceHarness.sqlite.prepare(
      "SELECT COUNT(*) AS n FROM users u LEFT JOIN email_identities e ON e.user_id = u.id WHERE e.user_id IS NULL"
    ).get().n,
    0,
    "loser must not leave a user without an email identity"
  );
  assert.equal(
    raceHarness.sqlite.prepare(
      "SELECT COUNT(*) AS n FROM sessions s JOIN email_identities e ON e.user_id = s.user_id"
    ).get().n,
    1
  );

  // Concurrent duplicate username with different emails must not leave the
  // losing email identity behind.
  const nameHarness = makeHarness();
  const [c, d] = await Promise.all([
    nameHarness.api("POST", "/register", {
      json: { email: "name-one@example.org", username: "racing_name", password: STRONG_PASSWORD },
    }),
    nameHarness.api("POST", "/register", {
      json: { email: "name-two@example.org", username: "RACING_NAME", password: STRONG_PASSWORD },
    }),
  ]);
  assert.deepEqual([c.status, d.status].sort((x, y) => x - y), [200, 409], `${c.text} | ${d.text}`);
  assert.equal((c.status === 409 ? c : d).json.error, "username_taken");
  assert.equal(nameHarness.sqlite.prepare("SELECT COUNT(*) AS n FROM users").get().n, 1);
  assert.equal(nameHarness.sqlite.prepare("SELECT COUNT(*) AS n FROM email_identities").get().n, 1);
  assert.equal(nameHarness.sqlite.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 1);
});

test("applying 0002 preserves an existing 0001 account and its live session", async () => {
  const migrationsDir = new URL("../migrations/", import.meta.url);
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec(fs.readFileSync(new URL("0001_init.sql", migrationsDir), "utf8"));

  const oldPasswordHash = await hashPassword(TEST_PASSWORD, 10000);
  sqlite.prepare(
    "INSERT INTO users(username, username_key, password_hash, created_at) VALUES (?,?,?,?)"
  ).run("old_user", "old_user", oldPasswordHash, "2025-01-01T00:00:00Z");
  const oldToken = "legacy-test-session-token-0001";
  const oldTokenHash = await hashSessionToken(oldToken);
  sqlite.prepare(
    "INSERT INTO sessions(token_hash, user_id, created_at, expires_at) SELECT ?, id, ?, ? FROM users WHERE username_key = ?"
  ).run(oldTokenHash, "2025-01-01T00:00:00Z", "2099-01-01T00:00:00Z", "old_user");

  // Upgrade with the independent identity migration; existing rows are untouched.
  sqlite.exec(fs.readFileSync(new URL("0002_email_identity.sql", migrationsDir), "utf8"));
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM users").get().n, 1);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM email_identities").get().n, 0);

  const h = makeHarness({ sqlite });
  const oldCookie = `rdb_community_session=${oldToken}`;
  assert.deepEqual((await h.api("GET", "/me", { cookie: oldCookie })).json, { username: "old_user" });
  const oldLogin = await h.api("POST", "/login", {
    json: { username: "old_user", password: TEST_PASSWORD },
  });
  assert.equal(oldLogin.status, 200, oldLogin.text);
  assert.deepEqual(oldLogin.json, { username: "old_user" });
  const noEmailIdentity = await h.api("POST", "/login", {
    json: { email: "old_user@example.org", password: TEST_PASSWORD },
  });
  assert.equal(noEmailIdentity.status, 401);
  assert.equal(noEmailIdentity.json.error, "invalid_credentials");
});

test("without 0002, legacy login initializes rate table and first email registration still works", async () => {
  const migrationsDir = new URL("../migrations/", import.meta.url);
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec(fs.readFileSync(new URL("0001_init.sql", migrationsDir), "utf8"));

  const legacyHash = await hashPassword("12345678", 10000);
  for (const name of ["old_weak", "old_strong"]) {
    const hash = name === "old_weak" ? legacyHash : await hashPassword(TEST_PASSWORD, 10000);
    sqlite.prepare(
      "INSERT INTO users(username, username_key, password_hash, created_at) VALUES (?,?,?,?)"
    ).run(name, name, hash, "2025-01-01T00:00:00Z");
  }
  const oldToken = "test-legacy-token-for-unmigrated-db";
  sqlite.prepare(
    "INSERT INTO sessions(token_hash, user_id, created_at, expires_at) SELECT ?, id, ?, ? FROM users WHERE username_key = ?"
  ).run(await hashSessionToken(oldToken), "2025-01-01T00:00:00Z", "2099-01-01T00:00:00Z", "old_strong");

  const h = makeHarness({ sqlite });
  const tables = () => sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((r) => r.name);
  const tablesBefore = tables();
  const dump = () => JSON.stringify(["meta", "users", "sessions"].map(
    (table) => sqlite.prepare(`SELECT * FROM ${table} ORDER BY 1`).all()
  ));
  const rowsBefore = dump();
  const oldCookie = `rdb_community_session=${oldToken}`;
  assert.deepEqual((await h.api("GET", "/me", { cookie: oldCookie })).json, { username: "old_strong" });
  const status = await h.api("GET", "/status");
  assert.equal(status.status, 200, status.text);
  assert.equal(dump(), rowsBefore, "GET /status or /me must not mutate existing rows");
  assert.deepEqual(tables(), tablesBefore, "GET /status or /me must not create tables or write");

  // Invalid email/password formats must fail before any schema initialization.
  for (const bad of [
    { email: "not-an-email", password: STRONG_PASSWORD },
    { email: "weak@example.org", password: "12345678" },
  ]) {
    const r = await h.api("POST", "/register", { json: bad });
    assert.equal(r.status, 400, r.text);
    assert.ok(r.json.error === "invalid_email" || r.json.error === "invalid_password");
    assert.deepEqual(tables(), tablesBefore, "invalid input must not initialize tables");
  }

  // Old accounts keep authenticating, including a legacy weak 8-char password
  // that registration now rejects for new accounts. The legacy login POST
  // initializes the fixed rate-limit table so it is not left unprotected.
  const weakLogin = await h.api("POST", "/login", { json: { username: "old_weak", password: "12345678" } });
  assert.equal(weakLogin.status, 200, weakLogin.text);
  assert.deepEqual(weakLogin.json, { username: "old_weak" });
  const afterLegacyLogin = tables();
  assert.ok(afterLegacyLogin.includes("email_identities"));
  assert.ok(afterLegacyLogin.includes("auth_rate_limits"));
  const loginBuckets = sqlite.prepare(
    "SELECT bucket_key FROM auth_rate_limits WHERE bucket_key LIKE 'login-%'"
  ).all();
  assert.ok(loginBuckets.length >= 2, "legacy login must record hashed rate-limit buckets");

  const legacyRegister = await h.api("POST", "/register", {
    json: { username: "new_legacy", password: TEST_PASSWORD },
  });
  assert.equal(legacyRegister.status, 200, legacyRegister.text);

  // The first valid-format email registration on the original 0001 database
  // succeeds as well (stage-2 tables may already exist from legacy login).
  const emailReg = await h.api("POST", "/register", {
    json: { email: "unmigrated@example.org", password: "Strong-Password-9!" },
  });
  assert.equal(emailReg.status, 200, emailReg.text);
  assert.match(emailReg.json.username, /^user_[0-9a-f]{8}$/);
  const after = tables();
  assert.ok(after.includes("email_identities"));
  assert.ok(after.includes("auth_rate_limits"));
  const emailCookie = emailReg.setCookie.split(";", 1)[0];
  assert.deepEqual((await h.api("GET", "/me", { cookie: emailCookie })).json, { username: emailReg.json.username });
  assert.equal(
    sqlite.prepare("SELECT email_verified FROM email_identities WHERE email_key = ?").get("unmigrated@example.org").email_verified,
    0
  );

  // Old rows, old login and the pre-existing session remain intact.
  assert.deepEqual((await h.api("GET", "/me", { cookie: oldCookie })).json, { username: "old_strong" });
  const oldAgain = await h.api("POST", "/login", { json: { username: "old_weak", password: "12345678" } });
  assert.equal(oldAgain.status, 200, oldAgain.text);
  const legacyAgain = await h.api("POST", "/login", { json: { username: "new_legacy", password: TEST_PASSWORD } });
  assert.equal(legacyAgain.status, 200, legacyAgain.text);
  const emailLogin = await h.api("POST", "/login", {
    json: { email: "unmigrated@example.org", password: "Strong-Password-9!" },
  });
  assert.equal(emailLogin.status, 200, emailLogin.text);
  assert.equal(emailLogin.json.username, emailReg.json.username);
});

test("valid email login on an original database initializes stage-2 tables before rate limiting", async () => {
  const migrationsDir = new URL("../migrations/", import.meta.url);
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec(fs.readFileSync(new URL("0001_init.sql", migrationsDir), "utf8"));
  const h = makeHarness({ sqlite });
  const tables = () => sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((r) => r.name);
  const before = tables();

  const invalid = await h.api("POST", "/login", {
    json: { email: "not-an-email", password: STRONG_PASSWORD },
  });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.json.error, "invalid_email");
  assert.deepEqual(tables(), before, "invalid login format must not initialize tables");

  const login = await h.api("POST", "/login", {
    json: { email: "nobody@example.org", password: STRONG_PASSWORD },
  });
  assert.equal(login.status, 401);
  assert.equal(login.json.error, "invalid_credentials");
  const after = tables();
  assert.ok(after.includes("email_identities"));
  assert.ok(after.includes("auth_rate_limits"));
});

test("username-only login on 0001 is rate-limited and still authenticates while frozen", async () => {
  const migrationsDir = new URL("../migrations/", import.meta.url);
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec(fs.readFileSync(new URL("0001_init.sql", migrationsDir), "utf8"));
  sqlite.prepare("UPDATE meta SET value = '1' WHERE key = 'frozen'").run();
  sqlite.prepare(
    "INSERT INTO users(username, username_key, password_hash, created_at) VALUES (?,?,?,?)"
  ).run("old_user", "old_user", await hashPassword(TEST_PASSWORD, 10000), "2025-01-01T00:00:00Z");

  const h = makeHarness({
    sqlite,
    env: { COMMUNITY_LOGIN_RATE_LIMIT: "1", COMMUNITY_LOGIN_IP_RATE_LIMIT: "100" },
  });
  const base = Math.floor(Date.now() / 900000) * 900000;
  const attempt = (nowMs) => h.api("POST", "/login", {
    json: { username: "old_user", password: TEST_PASSWORD },
    nowMs,
  });
  const first = await attempt(base);
  assert.equal(first.status, 200, first.text);
  assert.deepEqual(first.json, { username: "old_user" });
  const second = await attempt(base + 1000);
  assert.equal(second.status, 429, second.text);
  assert.equal(second.json.error, "rate_limited");
  const nextWindow = await attempt(base + 901000);
  assert.equal(nextWindow.status, 200, nextWindow.text);

  const status = await h.api("GET", "/status");
  assert.equal(status.status, 200, status.text);
  assert.equal(status.json.frozen, true);
  assert.equal(status.json.available, true);
  const cookie = nextWindow.setCookie.split(";", 1)[0];
  assert.deepEqual((await h.api("GET", "/me", { cookie })).json, { username: "old_user" });
});

test("username registration and login fail closed when stage-2 initialization fails", async () => {
  const migrationsDir = new URL("../migrations/", import.meta.url);
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec(fs.readFileSync(new URL("0001_init.sql", migrationsDir), "utf8"));
  sqlite.prepare(
    "INSERT INTO users(username, username_key, password_hash, created_at) VALUES (?,?,?,?)"
  ).run("old_user", "old_user", await hashPassword(TEST_PASSWORD, 10000), "2025-01-01T00:00:00Z");
  const h = makeHarness({ sqlite });
  const tables = () => sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((r) => r.name);
  const before = tables();

  // Failed schema initialization must not create a new account.
  h.d1.beforeBatch = () => { throw new Error("injected schema failure"); };
  const reg = await h.api("POST", "/register", {
    json: { username: "new_fail", password: TEST_PASSWORD },
  });
  assert.equal(reg.status, 503, reg.text);
  assert.equal(reg.json.error, "storage_unavailable");
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM users").get().n, 1);
  assert.deepEqual(tables(), before);

  // Failed initialization on legacy login must not create a session or allow
  // unlimited fallback attempts; it returns 503 until storage recovers.
  h.d1.beforeBatch = () => { throw new Error("injected schema failure"); };
  const loginFail = await h.api("POST", "/login", {
    json: { username: "old_user", password: TEST_PASSWORD },
  });
  assert.equal(loginFail.status, 503, loginFail.text);
  assert.equal(loginFail.json.error, "storage_unavailable");
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 0);
  assert.deepEqual(tables(), before);

  // Once initialization succeeds, the old account still logs in and the
  // stage-2 tables/rate limits are active.
  const recovered = await h.api("POST", "/login", {
    json: { username: "old_user", password: TEST_PASSWORD },
  });
  assert.equal(recovered.status, 200, recovered.text);
  assert.deepEqual(recovered.json, { username: "old_user" });
  const after = tables();
  assert.ok(after.includes("email_identities"));
  assert.ok(after.includes("auth_rate_limits"));
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 1);

  // Email registration on a fresh 0001 database also fails closed (503) when
  // its schema initialization fails, without creating a user.
  const sqlite2 = new DatabaseSync(":memory:");
  sqlite2.exec("PRAGMA foreign_keys = ON");
  sqlite2.exec(fs.readFileSync(new URL("0001_init.sql", migrationsDir), "utf8"));
  const h2 = makeHarness({ sqlite: sqlite2 });
  h2.d1.beforeBatch = () => { throw new Error("injected schema failure"); };
  const emailReg = await h2.api("POST", "/register", {
    json: { email: "fail@example.org", password: STRONG_PASSWORD },
  });
  assert.equal(emailReg.status, 503, emailReg.text);
  assert.equal(emailReg.json.error, "storage_unavailable");
  assert.equal(sqlite2.prepare("SELECT COUNT(*) AS n FROM users").get().n, 0);
});

test("new registration fails closed when auth table metadata cannot be queried", async () => {
  const h = makeHarness();
  const originalPrepare = h.d1.prepare.bind(h.d1);
  h.d1.prepare = (sql) => {
    if (sql.includes("sqlite_master")) throw new Error("injected metadata query failure");
    return originalPrepare(sql);
  };
  const reg = await h.api("POST", "/register", {
    json: { username: "meta_fail", password: TEST_PASSWORD },
  });
  assert.equal(reg.status, 503, reg.text);
  assert.equal(reg.json.error, "storage_unavailable");
  assert.equal(h.sqlite.prepare("SELECT COUNT(*) AS n FROM users").get().n, 0);

  h.d1.prepare = originalPrepare;
  const retry = await h.api("POST", "/register", {
    json: { username: "meta_fail", password: TEST_PASSWORD },
  });
  assert.equal(retry.status, 200, retry.text);
  assert.deepEqual(retry.json, { username: "meta_fail" });
});

test("privateRateDigest persists one private secret on an old 0001 database under concurrency", async () => {
  const migrationsDir = new URL("../migrations/", import.meta.url);
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec(fs.readFileSync(new URL("0001_init.sql", migrationsDir), "utf8"));
  const h = makeHarness({ sqlite });
  const secretRows = () => sqlite.prepare(
    "SELECT key, value FROM meta WHERE key = ? ORDER BY key"
  ).all("private_rate_secret_v1");
  const metaRows = () => sqlite.prepare("SELECT key, value FROM meta ORDER BY key").all();

  assert.equal(secretRows().length, 0);
  const metaBefore = metaRows();
  const status = await h.api("GET", "/status");
  assert.equal(status.status, 200, status.text);
  await h.api("GET", "/me");
  assert.deepEqual(metaRows(), metaBefore, "GET must not read/write the rate secret");
  assert.equal(secretRows().length, 0);

  const h2 = makeHarness({ sqlite });
  const [a, b] = await Promise.all([
    privateRateDigest(h.env, "test:ns", "user@example.org"),
    privateRateDigest(h2.env, "test:ns", "user@example.org"),
  ]);
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(a, b, "concurrent callers must converge on the same stored secret");
  assert.notEqual(a, sha256Hex("user@example.org"));
  assert.notEqual(a, sha256Hex("test:ns:user@example.org"));

  const h3 = makeHarness({ sqlite });
  assert.equal(await privateRateDigest(h3.env, "test:ns", "user@example.org"), a);
  assert.notEqual(await privateRateDigest(h3.env, "test:other", "user@example.org"), a);
  const [row] = secretRows();
  assert.ok(row && row.value.length >= 32);
  const statusAfter = await h3.api("GET", "/status");
  assert.ok(!statusAfter.text.includes(row.value));
  assert.ok(!statusAfter.text.includes("private_rate_secret_v1"));
  const meAfter = await h3.api("GET", "/me", { cookie: "rdb_community_session=missing" });
  assert.ok(!meAfter.text.includes(row.value));
});

test("privateRateDigest prefers an env secret and falls back for short values", async () => {
  const envSecret = "local-test-env-secret-".repeat(3);
  const h = makeHarness({ env: { COMMUNITY_RATE_LIMIT_SECRET: envSecret } });
  const one = await privateRateDigest(h.env, "test:ip", "203.0.113.9");
  const two = await privateRateDigest(h.env, "test:ip", "203.0.113.9");
  assert.match(one, /^[0-9a-f]{64}$/);
  assert.equal(one, two);
  assert.notEqual(one, sha256Hex("203.0.113.9"));
  assert.equal(
    h.sqlite.prepare("SELECT COUNT(*) AS n FROM meta WHERE key = ?").get("private_rate_secret_v1").n,
    0,
    "env secret must avoid DB secret creation"
  );

  const shortH = makeHarness({ env: { COMMUNITY_RATE_LIMIT_SECRET: "too-short" } });
  const fallback = await privateRateDigest(shortH.env, "test:ip", "203.0.113.9");
  assert.match(fallback, /^[0-9a-f]{64}$/);
  assert.notEqual(fallback, one);
  assert.equal(
    shortH.sqlite.prepare("SELECT COUNT(*) AS n FROM meta WHERE key = ?").get("private_rate_secret_v1").n,
    1
  );
});

test("old rate-limit rows are cleaned only after expiry and never bulk-cleared", async () => {
  const h = makeHarness();
  const nowSec = Math.floor(Date.now() / 1000);
  const insert = h.sqlite.prepare(
    "INSERT INTO auth_rate_limits(bucket_key, window_start, attempts, expires_at) VALUES (?,?,?,?)"
  );
  insert.run("login-id:legacy-unsalted", nowSec, 7, nowSec + 3600);
  insert.run("login-id:expired-unsalted", nowSec - 100000, 7, nowSec - 10);
  const login = await h.api("POST", "/login", {
    json: { username: "nobody", password: TEST_PASSWORD },
  });
  assert.equal(login.status, 401, login.text);
  const future = h.sqlite.prepare(
    "SELECT attempts FROM auth_rate_limits WHERE bucket_key = ?"
  ).get("login-id:legacy-unsalted");
  assert.ok(future && Number(future.attempts) === 7, "unexpired old row must not be cleared early");
  const expired = h.sqlite.prepare(
    "SELECT attempts FROM auth_rate_limits WHERE bucket_key = ?"
  ).get("login-id:expired-unsalted");
  assert.equal(expired, undefined);
});

test("bad login JSON shapes and non-string fields are rejected without leaking credentials", async () => {
  const h = makeHarness();
  const reg = await h.api("POST", "/register", {
    json: { email: "shape@example.org", password: STRONG_PASSWORD },
  });
  assert.equal(reg.status, 200, reg.text);

  for (const body of [
    {},
    { email: "shape@example.org" },
    { password: STRONG_PASSWORD },
    { identifier: 123, password: STRONG_PASSWORD },
    { email: null, password: STRONG_PASSWORD },
    { username: null, password: STRONG_PASSWORD },
  ]) {
    const r = await h.api("POST", "/login", { json: body });
    assert.ok(r.status >= 400 && r.status < 500, `${JSON.stringify(body)}: ${r.status} ${r.text}`);
    assert.ok(!r.text.includes(STRONG_PASSWORD));
  }
  const noCrossOrigin = await h.api("POST", "/login", {
    json: { email: "shape@example.org", password: STRONG_PASSWORD },
    origin: "https://evil.example",
  });
  assert.equal(noCrossOrigin.status, 403);
  assert.equal(noCrossOrigin.json.error, "cross_origin_forbidden");
  assert.ok(!noCrossOrigin.text.includes("shape@example.org"));
});
