// GitHub OAuth Apps route tests (mocked GitHub; never performs real login).
// Covers hidden-by-default config, PKCE S256, one-time state binding, strict
// redirects, no email auto-link, independent identity/session, and token
// handling without persistence or logging.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import { createDb, FakeD1 } from "./helpers.mjs";
import {
  handleGithubStatus, handleGithubStart, handleGithubCallback, handleLegacyGithubCallback,
} from "../github.js";
import { handleCommunityRequest } from "../handler.js";
import { onRequest as statusRoute } from "../../../functions/api/community/github/status.js";
import { onRequest as startRoute } from "../../../functions/api/community/github/start.js";
import { onRequest as callbackRoute } from "../../../functions/api/auth/callback/github.js";
import { onRequest as legacyCallbackRoute } from "../../../functions/api/community/github/callback.js";

const ORIGIN = "https://gtamap.test";
const CALLBACK_PATH = "/api/auth/callback/github";
const LEGACY_CALLBACK_PATH = "/api/community/github/callback";
const CALLBACK_URI = `${ORIGIN}${CALLBACK_PATH}`;
const LEGACY_CALLBACK_URI = `${ORIGIN}${LEGACY_CALLBACK_PATH}`;
const STATE_COOKIE_PATH = CALLBACK_PATH;
const LEGACY_STATE_COOKIE_PATH = "/api/community/github";
const NEXT_BASE_FOR_TEST = "https://gtamap-next.invalid/";
const CONFIG = {
  COMMUNITY_GITHUB_CLIENT_ID: "test-client-id.apps.example",
  COMMUNITY_GITHUB_CLIENT_SECRET: "test-client-secret-not-real",
  COMMUNITY_PUBLIC_ORIGIN: ORIGIN,
};
const T0 = Date.UTC(2026, 11, 17, 12, 0, 0);

function sha256Hex(value) {
  return createHash("sha256").update(String(value), "utf8").digest("hex");
}

function base64UrlSha256(value) {
  return createHash("sha256").update(String(value), "utf8").digest("base64")
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function setup(overrides = {}) {
  const sqlite = createDb();
  const d1 = new FakeD1(sqlite);
  const env = { COMMUNITY_DB: d1, ...CONFIG, ...overrides };
  return { sqlite, d1, env };
}

function requestFor(path, { method = "GET", headers = {} } = {}) {
  return new Request(ORIGIN + path, { method, headers: new Headers(headers) });
}

function setCookies(response) {
  if (typeof response.headers.getSetCookie === "function") return response.headers.getSetCookie();
  const raw = response.headers.get("set-cookie");
  return raw ? [raw] : [];
}

function cookiePair(cookies, name) {
  for (const cookie of cookies) {
    const pair = cookie.split(";", 1)[0];
    if (pair.startsWith(`${name}=`)) return pair;
  }
  return null;
}

function cookieFromStart(response) {
  const pair = cookiePair(setCookies(response), "rdb_community_github_state");
  assert.ok(pair, "start must set the OAuth state cookie");
  return pair;
}

async function startFlow(env, { nowMs = T0, headers = {}, query = "" } = {}) {
  const request = requestFor("/api/community/github/start" + query, {
    headers: {
      "sec-fetch-site": "same-origin",
      referer: `${ORIGIN}/community`,
      ...headers,
    },
  });
  const response = await handleGithubStart({ request, env }, { nowMs });
  assert.equal(response.status, 302, `start failed: ${response.status}`);
  const location = new URL(response.headers.get("location"));
  const state = location.searchParams.get("state");
  const challenge = location.searchParams.get("code_challenge");
  const cookie = cookieFromStart(response);
  return { response, location, state, challenge, cookie };
}

function mockFetch({ token = "gho_fake_token_value", user = { id: 9876543210123, login: "existinguser", email: "old@example.com" }, calls = [], tokenError = false, userHttpError = false } = {}) {
  return async (url, init = {}) => {
    const headers = new Headers(init.headers || {});
    const call = {
      url: String(url),
      method: init.method || "GET",
      headers,
      body: init.body ? String(init.body) : null,
      redirect: init.redirect,
      hasSignal: Boolean(init.signal),
    };
    calls.push(call);
    if (String(url) === "https://github.com/login/oauth/access_token") {
      if (tokenError) {
        return new Response(JSON.stringify({ error: "bad_verification_code", error_description: "ignored" }), {
          status: 200, headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ access_token: token, token_type: "bearer", scope: "" }), {
        status: 200, headers: { "content-type": "application/json" },
      });
    }
    if (String(url) === "https://api.github.com/user") {
      if (userHttpError) return new Response("unavailable", { status: 500 });
      return new Response(JSON.stringify(user), {
        status: 200, headers: { "content-type": "application/json" },
      });
    }
    throw new Error(`unexpected external fetch in test: ${url}`);
  };
}

function callbackRequest(state, cookie, extra = "") {
  return requestFor(`${CALLBACK_PATH}?code=test-auth-code-123&state=${encodeURIComponent(state)}${extra}`, {
    headers: {
      cookie,
      "sec-fetch-site": "cross-site",
      referer: "https://github.com/",
    },
  });
}

test("unconfigured, partial or unmigrated deployments stay hidden with no fake login", async () => {
  const cases = [
    { omitAll: true },
    { COMMUNITY_GITHUB_CLIENT_ID: "" },
    { COMMUNITY_GITHUB_CLIENT_SECRET: "" },
    { COMMUNITY_PUBLIC_ORIGIN: "" },
    { COMMUNITY_PUBLIC_ORIGIN: "http://gtamap.test" },
    { COMMUNITY_PUBLIC_ORIGIN: "https://gtamap.test/community" },
  ];
  for (const overrides of cases) {
    const sqlite = createDb();
    const env = {
      COMMUNITY_DB: new FakeD1(sqlite),
      ...(overrides.omitAll ? {} : { ...CONFIG, ...overrides }),
    };
    const status = await handleGithubStatus({ request: requestFor("/api/community/github/status"), env });
    assert.equal(status.status, 200);
    const text = await status.text();
    assert.deepEqual(JSON.parse(text), { enabled: false });
    assert.equal(status.headers.get("cache-control"), "no-store");
    assert.equal(status.headers.get("access-control-allow-origin"), null);
    assert.ok(!text.includes(CONFIG.COMMUNITY_GITHUB_CLIENT_SECRET));
    assert.ok(!text.includes(CONFIG.COMMUNITY_GITHUB_CLIENT_ID));

    const start = await handleGithubStart({ request: requestFor("/api/community/github/start"), env }, {
      fetchImpl: async () => { throw new Error("no external call allowed"); },
    });
    assert.equal(start.status, 404);
    const callback = await handleGithubCallback({
      request: requestFor(`${CALLBACK_PATH}?code=x&state=` + "a".repeat(43)),
      env,
    }, { fetchImpl: async () => { throw new Error("no external call allowed"); } });
    assert.equal(callback.status, 404);
    const legacyCallback = await handleLegacyGithubCallback({
      request: requestFor(`${LEGACY_CALLBACK_PATH}?code=x&state=` + "a".repeat(43)),
      env,
    });
    assert.equal(legacyCallback.status, 404);
    const count = sqlite.prepare("SELECT COUNT(*) AS n FROM github_oauth_states").get().n;
    assert.equal(count, 0);
  }

  // Configured, but migration 0004 absent: still hidden/fail-closed.
  const legacy = new DatabaseSync(":memory:");
  legacy.exec(fs.readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8"));
  const legacyEnv = { COMMUNITY_DB: new FakeD1(legacy), ...CONFIG };
  const hidden = await handleGithubStatus({ request: requestFor("/api/community/github/status"), env: legacyEnv });
  assert.deepEqual(await hidden.json(), { enabled: false });
  const start = await handleGithubStart({ request: requestFor("/api/community/github/start"), env: legacyEnv });
  assert.equal(start.status, 404);
  const callback = await handleGithubCallback({
    request: requestFor(`${CALLBACK_PATH}?code=x&state=` + "a".repeat(43)),
    env: legacyEnv,
  });
  assert.equal(callback.status, 404);

  // Both tables exist but columns are incomplete (partial/broken 0004).
  const partial = new DatabaseSync(":memory:");
  partial.exec(fs.readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8"));
  partial.exec(
    "CREATE TABLE github_identities (github_user_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL UNIQUE, created_at TEXT NOT NULL)"
  );
  partial.exec(
    "CREATE TABLE github_oauth_states (state_hash TEXT PRIMARY KEY, browser_hash TEXT NOT NULL, " +
      "redirect_uri TEXT NOT NULL, return_to TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL)"
  );
  const partialEnv = { COMMUNITY_DB: new FakeD1(partial), ...CONFIG };
  const partialStatus = await handleGithubStatus({
    request: requestFor("/api/community/github/status"),
    env: partialEnv,
  });
  assert.deepEqual(await partialStatus.json(), { enabled: false });
  const partialStart = await handleGithubStart({
    request: requestFor("/api/community/github/start"),
    env: partialEnv,
  });
  assert.equal(partialStart.status, 404);

  // 0004 tables present without base users/sessions schema: also hidden.
  const noBase = new DatabaseSync(":memory:");
  noBase.exec(fs.readFileSync(new URL("../migrations/0004_github_oauth.sql", import.meta.url), "utf8"));
  const noBaseEnv = { COMMUNITY_DB: new FakeD1(noBase), ...CONFIG };
  const noBaseStatus = await handleGithubStatus({
    request: requestFor("/api/community/github/status"),
    env: noBaseEnv,
  });
  assert.deepEqual(await noBaseStatus.json(), { enabled: false });
  const noBaseStart = await handleGithubStart({
    request: requestFor("/api/community/github/start"),
    env: noBaseEnv,
  });
  assert.equal(noBaseStart.status, 404);
});

test("status is enabled only at the configured origin and route wrapper works", async () => {
  const { env } = setup();
  const request = requestFor("/api/community/github/status");
  const response = await statusRoute({ request, env });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(payload, {
    enabled: true,
    provider: "github",
    start_url: "/api/community/github/start",
  });
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(response.headers.get("access-control-allow-origin"), null);

  const wrongHost = await handleGithubStatus({
    request: requestFor("/api/community/github/status"),
    env: { ...env, COMMUNITY_PUBLIC_ORIGIN: "https://other.test" },
  });
  assert.deepEqual(await wrongHost.json(), { enabled: false });

  const post = await handleGithubStatus({
    request: requestFor("/api/community/github/status", { method: "POST" }),
    env,
  });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get("allow"), "GET");
});

test("start uses PKCE S256, no scope, one-time state and same-origin initiation checks", async () => {
  const { env, sqlite } = setup();
  const { response, location, state, cookie } = await startFlow(env);
  assert.equal(response.status, 302);
  assert.equal(location.origin, "https://github.com");
  assert.equal(location.pathname, "/login/oauth/authorize");
  assert.equal(location.searchParams.get("client_id"), CONFIG.COMMUNITY_GITHUB_CLIENT_ID);
  assert.equal(location.searchParams.get("redirect_uri"), CALLBACK_URI);
  assert.match(state, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(location.searchParams.get("client_id"), CONFIG.COMMUNITY_GITHUB_CLIENT_ID);
  assert.equal(location.searchParams.has("scope"), false);
  assert.ok(!location.toString().includes("user:email"));
  assert.equal(location.searchParams.get("code_challenge_method"), "S256");
  assert.match(location.searchParams.get("code_challenge"), /^[A-Za-z0-9_-]{43}$/);
  const stateCookie = setCookies(response).find((c) => c.startsWith("rdb_community_github_state="));
  assert.match(stateCookie, /HttpOnly/);
  assert.match(stateCookie, /SameSite=Lax/);
  assert.match(stateCookie, /Path=\/api\/auth\/callback\/github;/);
  assert.match(stateCookie, /Max-Age=600/);
  assert.match(stateCookie, /Secure/);
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");

  const nonce = cookie.split("=", 2)[1];
  assert.match(nonce, /^[A-Za-z0-9_-]{43}$/);
  const row = sqlite.prepare("SELECT * FROM github_oauth_states").get();
  assert.equal(row.state_hash, sha256Hex(state));
  assert.equal(row.browser_hash, sha256Hex(nonce));
  assert.equal(row.redirect_uri, CALLBACK_URI);
  assert.equal(row.return_to, "/community");
  assert.match(row.code_verifier, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(row.code_verifier, state);
  assert.equal(location.searchParams.get("code_challenge"), base64UrlSha256(row.code_verifier));
  assert.equal(row.expires_at > row.created_at, true);
  assert.ok(!JSON.stringify(row).includes(state));
  assert.ok(!JSON.stringify(row).includes(nonce));

  const before = sqlite.prepare("SELECT COUNT(*) AS n FROM github_oauth_states").get().n;
  const crossSite = await handleGithubStart({
    request: requestFor("/api/community/github/start", { headers: { "sec-fetch-site": "cross-site" } }),
    env,
  }, { nowMs: T0 });
  assert.equal(crossSite.status, 403);
  const wrongOrigin = await handleGithubStart({
    request: requestFor("/api/community/github/start", { headers: { origin: "https://evil.test", "sec-fetch-site": "same-origin" } }),
    env,
  }, { nowMs: T0 });
  assert.equal(wrongOrigin.status, 403);
  const wrongHost = await handleGithubStart({
    request: requestFor("/api/community/github/start"),
    env: { ...env, COMMUNITY_PUBLIC_ORIGIN: "https://other.test" },
  }, { nowMs: T0 });
  assert.equal(wrongHost.status, 403);
  const post = await handleGithubStart({
    request: requestFor("/api/community/github/start", { method: "POST" }),
    env,
  }, { nowMs: T0 });
  assert.equal(post.status, 405);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM github_oauth_states").get().n, before);
});

test("callback establishes an independent GitHub identity without email/link takeover", async () => {
  const { env, sqlite } = setup();
  const oldNow = "2026-12-17T00:00:00Z";
  sqlite.prepare(
    "INSERT INTO users(username, username_key, password_hash, created_at) VALUES (?,?,?,?)"
  ).run("existinguser", "existinguser", "!legacy_password_sentinel", oldNow);
  const oldId = sqlite.prepare("SELECT id FROM users WHERE username_key = 'existinguser'").get().id;
  sqlite.prepare(
    "INSERT INTO email_identities(user_id, email, email_key, email_verified, created_at) VALUES (?,?,?,0,?)"
  ).run(oldId, "old@example.com", "old@example.com", oldNow);
  const oldSessionHash = sha256Hex("old-session-token");
  sqlite.prepare(
    "INSERT INTO sessions(token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)"
  ).run(oldSessionHash, oldId, oldNow, "2099-01-01T00:00:00Z");

  const calls = [];
  const fetchImpl = mockFetch({ calls });
  const started = await startFlow(env);
  const { state, cookie } = started;
  const callback = await handleGithubCallback({
    request: callbackRequest(state, cookie),
    env,
  }, { nowMs: T0, fetchImpl });

  assert.equal(callback.status, 302);
  assert.equal(callback.headers.get("location"), "/community");
  assert.equal(callback.headers.get("cache-control"), "no-store");
  assert.equal(callback.headers.get("referrer-policy"), "no-referrer");
  const cookies = setCookies(callback);
  const sessionPair = cookiePair(cookies, "rdb_community_session");
  assert.ok(sessionPair, "callback must set a community session cookie");
  const sessionCookieText = cookies.find((c) => c.startsWith("rdb_community_session="));
  assert.match(sessionCookieText, /Path=\//);
  assert.match(sessionCookieText, /HttpOnly/);
  assert.match(sessionCookieText, /SameSite=Lax/);
  assert.match(sessionCookieText, /Max-Age=604800/);
  assert.match(sessionCookieText, /Secure/);
  const cleared = cookies.find((c) => c.startsWith("rdb_community_github_state="));
  assert.match(cleared, /Max-Age=0/);
  assert.match(cleared, /Path=\/api\/auth\/callback\/github;/);

  // PKCE verifier and code exchange: exactly two outbound calls, no email API.
  assert.equal(calls.length, 2);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM github_oauth_states").get().n, 0);
  assert.equal(calls[0].url, "https://github.com/login/oauth/access_token");
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].redirect, "error");
  assert.equal(calls[0].hasSignal, true);
  const form = new URLSearchParams(calls[0].body);
  assert.equal(form.get("client_id"), CONFIG.COMMUNITY_GITHUB_CLIENT_ID);
  assert.equal(form.get("client_secret"), CONFIG.COMMUNITY_GITHUB_CLIENT_SECRET);
  assert.equal(form.get("code"), "test-auth-code-123");
  assert.equal(form.get("redirect_uri"), CALLBACK_URI);
  assert.equal(form.get("grant_type"), "authorization_code");
  assert.match(form.get("code_verifier"), /^[A-Za-z0-9_-]{43}$/);
  assert.equal(base64UrlSha256(form.get("code_verifier")), started.challenge);
  assert.equal(calls[1].url, "https://api.github.com/user");
  assert.equal(calls[1].method, "GET");
  assert.equal(calls[1].redirect, "error");
  assert.equal(calls[1].headers.get("authorization"), "Bearer gho_fake_token_value");
  assert.equal(calls[1].headers.get("accept"), "application/vnd.github+json");
  assert.ok(!calls.some((c) => c.url.includes("/emails")));

  // Independent user; the pre-existing account with matching login/email is untouched.
  const identity = sqlite.prepare("SELECT * FROM github_identities").get();
  assert.equal(identity.github_user_id, "9876543210123");
  assert.notEqual(identity.user_id, oldId);
  const newUser = sqlite.prepare("SELECT * FROM users WHERE id = ?").get(identity.user_id);
  assert.match(newUser.username, /^gh_[0-9a-f]{12}$/);
  assert.equal(newUser.password_hash, "!github_oauth");
  const oldUser = sqlite.prepare("SELECT * FROM users WHERE id = ?").get(oldId);
  assert.equal(oldUser.username, "existinguser");
  assert.equal(oldUser.password_hash, "!legacy_password_sentinel");
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM users").get().n, 2);
  const emailRows = sqlite.prepare("SELECT * FROM email_identities").all();
  assert.equal(emailRows.length, 1);
  assert.equal(emailRows[0].user_id, oldId);

  // Existing session survives; a second session is added for the new user.
  const oldSession = sqlite.prepare("SELECT * FROM sessions WHERE token_hash = ?").get(oldSessionHash);
  assert.ok(oldSession);
  assert.equal(oldSession.user_id, oldId);
  const sessions = sqlite.prepare("SELECT * FROM sessions ORDER BY user_id").all();
  assert.equal(sessions.length, 2);
  const newSession = sessions.find((s) => s.user_id === identity.user_id);
  assert.ok(newSession);
  const newToken = sessionPair.split("=", 2)[1];
  assert.equal(newSession.token_hash, sha256Hex(newToken));
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM github_oauth_states").get().n, 0);

  // Token is not persisted anywhere in D1 or echoed to the client.
  const dump = JSON.stringify({
    users: sqlite.prepare("SELECT * FROM users").all(),
    identities: sqlite.prepare("SELECT * FROM github_identities").all(),
    sessions: sqlite.prepare("SELECT * FROM sessions").all(),
    states: sqlite.prepare("SELECT * FROM github_oauth_states").all(),
  });
  assert.ok(!dump.includes("gho_fake_token_value"));
  assert.ok(!JSON.stringify([...cookies, callback.headers.get("location") || ""]).includes("gho_fake_token_value"));

  // Existing /me recognizes the new session as the independent generated user.
  const me = await handleCommunityRequest({
    request: new Request(`${ORIGIN}/api/community/me`, { headers: { cookie: sessionPair } }),
    env,
  }, {});
  assert.equal(me.status, 200);
  const meJson = await me.json();
  assert.equal(meJson.username, newUser.username);
  assert.notEqual(meJson.username, "existinguser");

  // GitHub-only identity has no usable password.
  const passwordLogin = await handleCommunityRequest({
    request: new Request(`${ORIGIN}/api/community/login`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN, cookie: sessionPair },
      body: JSON.stringify({ username: newUser.username, password: "WrongPasswordTest123!" }),
    }),
    env,
  }, {});
  assert.equal(passwordLogin.status, 401);

  // Replaying the same state/cookie fails and makes no new external call.
  const replay = await handleGithubCallback({
    request: callbackRequest(state, cookie),
    env,
  }, { nowMs: T0, fetchImpl });
  assert.equal(replay.status, 302);
  assert.equal(replay.headers.get("location"), "/login?github_error=state");
  assert.equal(calls.length, 2);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM users").get().n, 2);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 2);

  // Existing /logout remains compatible with the GitHub-created session.
  const logout = await handleCommunityRequest({
    request: new Request(`${ORIGIN}/api/community/logout`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN, cookie: sessionPair },
      body: "{}",
    }),
    env,
  }, {});
  assert.equal(logout.status, 200);
  const logoutCookies = setCookies(logout);
  const clearedSession = logoutCookies.find((c) => c.startsWith("rdb_community_session="));
  assert.ok(clearedSession);
  assert.match(clearedSession, /Path=\//);
  assert.match(clearedSession, /HttpOnly/);
  assert.match(clearedSession, /SameSite=Lax/);
  assert.match(clearedSession, /Max-Age=0/);
  assert.match(clearedSession, /Secure/);
  assert.equal(
    sqlite.prepare("SELECT COUNT(*) AS n FROM sessions WHERE token_hash = ?").get(sha256Hex(newToken)).n,
    0
  );
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 1);
  const afterLogout = await handleCommunityRequest({
    request: new Request(`${ORIGIN}/api/community/me`, { headers: { cookie: sessionPair } }),
    env,
  }, {});
  assert.equal(afterLogout.status, 200);
  assert.deepEqual(await afterLogout.json(), { username: null });
  const oldStill = await handleCommunityRequest({
    request: new Request(`${ORIGIN}/api/community/me`, {
      headers: { cookie: "rdb_community_session=old-session-token" },
    }),
    env,
  }, {});
  assert.equal(oldStill.status, 200);
  assert.deepEqual(await oldStill.json(), { username: "existinguser" });
});

test("state is bound to nonce cookie, expiry and callback origin; denial/errors redirect to fixed /login", async () => {
  const { env, sqlite, d1 } = setup();
  const calls = [];
  const fetchImpl = mockFetch({ calls });

  // Missing/wrong browser nonce does not consume the state or call GitHub.
  const first = await startFlow(env);
  const missingCookie = await handleGithubCallback({
    request: callbackRequest(first.state, ""),
    env,
  }, { nowMs: T0, fetchImpl });
  assert.equal(missingCookie.headers.get("location"), "/login?github_error=state");
  const wrongNonce = await handleGithubCallback({
    request: callbackRequest(first.state, `rdb_community_github_state=${"b".repeat(43)}`),
    env,
  }, { nowMs: T0, fetchImpl });
  assert.equal(wrongNonce.headers.get("location"), "/login?github_error=state");
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM github_oauth_states").get().n, 1);
  assert.equal(calls.length, 0);

  // Expired state fails closed without calling GitHub.
  const expired = await handleGithubCallback({
    request: callbackRequest(first.state, first.cookie),
    env,
  }, { nowMs: T0 + 601 * 1000, fetchImpl });
  assert.equal(expired.headers.get("location"), "/login?github_error=state");
  assert.equal(calls.length, 0);

  // Callback origin mismatch is rejected; method is restricted.
  const wrongCbOrigin = await handleGithubCallback({
    request: new Request(`https://other.test${CALLBACK_PATH}?code=x&state=${"a".repeat(43)}`),
    env,
  }, { nowMs: T0, fetchImpl });
  assert.equal(wrongCbOrigin.status, 403);
  const postCb = await handleGithubCallback({
    request: requestFor(CALLBACK_PATH, { method: "POST" }),
    env,
  }, { nowMs: T0, fetchImpl });
  assert.equal(postCb.status, 405);
  assert.equal(calls.length, 0);

  // User denial consumes state, redirects to fixed /login?github_error=denied.
  const deny = await startFlow(env);
  const denied = await handleGithubCallback({
    request: requestFor(
      `${CALLBACK_PATH}?error=access_denied&error_description=ignored&state=${encodeURIComponent(deny.state)}`,
      { headers: { cookie: deny.cookie, "sec-fetch-site": "cross-site" } }
    ),
    env,
  }, { nowMs: T0, fetchImpl });
  assert.equal(denied.status, 302);
  assert.equal(denied.headers.get("location"), "/login?github_error=denied");
  assert.match(setCookies(denied).find((c) => c.startsWith("rdb_community_github_state=")), /Max-Age=0/);
  assert.equal(calls.length, 0);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 0);

  // Provider token error: no session, state consumed, fixed error redirect.
  const tokenErrFlow = await startFlow(env);
  const tokenCalls = [];
  const tokenErrFetch = mockFetch({ calls: tokenCalls, tokenError: true });
  const tokenErr = await handleGithubCallback({
    request: callbackRequest(tokenErrFlow.state, tokenErrFlow.cookie),
    env,
  }, { nowMs: T0, fetchImpl: tokenErrFetch });
  assert.equal(tokenErr.headers.get("location"), "/login?github_error=provider");
  assert.equal(tokenCalls.length, 1);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM users").get().n, 0);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 0);

  // User API error: also no identity/session created.
  const userErrFlow = await startFlow(env);
  const userCalls = [];
  const userErrFetch = mockFetch({ calls: userCalls, userHttpError: true });
  const userErr = await handleGithubCallback({
    request: callbackRequest(userErrFlow.state, userErrFlow.cookie),
    env,
  }, { nowMs: T0, fetchImpl: userErrFetch });
  assert.equal(userErr.headers.get("location"), "/login?github_error=provider");
  assert.equal(userCalls.length, 2);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM users").get().n, 0);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 0);

  // Storage failure redirects to fixed storage error and never calls GitHub.
  const storageFlow = await startFlow(env);
  const brokenDb = {
    prepare() { throw new Error("d1 unavailable"); },
  };
  const storageErr = await handleGithubCallback({
    request: callbackRequest(storageFlow.state, storageFlow.cookie),
    env: { ...env, COMMUNITY_DB: brokenDb },
  }, { nowMs: T0, fetchImpl });
  // With storage unavailable, schema check fails closed as hidden (404).
  assert.equal(storageErr.status, 404);
  assert.equal(calls.length, 0);
  assert.equal(d1.batchCount > 0, true);

  // A mid-flow D1 failure after state lookup redirects to fixed storage error.
  const midFlow = setup();
  const midStart = await startFlow(midFlow.env);
  const failingStateDb = {
    prepare(sql) {
      if (/SELECT state_hash/.test(sql)) throw new Error("d1 down");
      return midFlow.d1.prepare(sql);
    },
    batch(statements) { return midFlow.d1.batch(statements); },
  };
  const midCalls = [];
  const midErr = await handleGithubCallback({
    request: callbackRequest(midStart.state, midStart.cookie),
    env: { ...midFlow.env, COMMUNITY_DB: failingStateDb },
  }, { nowMs: T0, fetchImpl: mockFetch({ calls: midCalls }) });
  assert.equal(midErr.status, 302);
  assert.equal(midErr.headers.get("location"), "/login?github_error=storage");
  assert.equal(midCalls.length, 0);
});

test("start bounded-cleans expired states, preserves valid states, status stays read-only, cleanup errors degrade", async () => {
  const { env, sqlite } = setup();
  const insertState = sqlite.prepare(
    "INSERT INTO github_oauth_states(state_hash, browser_hash, redirect_uri, return_to, " +
      "code_verifier, created_at, expires_at) VALUES (?,?,?,?,?,?,?)"
  );
  for (let i = 0; i < 150; i += 1) {
    insertState.run(
      `expired-state-${i}`, "b", CALLBACK_URI, "/community", "v".repeat(43),
      "2026-12-17T10:00:00Z", "2026-12-17T11:00:00Z"
    );
  }
  insertState.run(
    "valid-state", "b", CALLBACK_URI, "/community", "v".repeat(43),
    "2026-12-17T10:00:00Z", "2099-01-01T00:00:00Z"
  );
  const countAll = () => sqlite.prepare("SELECT COUNT(*) AS n FROM github_oauth_states").get().n;
  const countExpired = () => sqlite.prepare(
    "SELECT COUNT(*) AS n FROM github_oauth_states WHERE expires_at <= ?"
  ).get("2026-12-17T12:00:00Z").n;

  const beforeStatus = countAll();
  const status = await handleGithubStatus({ request: requestFor("/api/community/github/status"), env });
  assert.equal(status.status, 200);
  assert.equal((await status.json()).enabled, true);
  assert.equal(countAll(), beforeStatus);

  const expiredBefore = countExpired();
  const { cookie } = await startFlow(env);
  assert.ok(cookie);
  const deleted = expiredBefore - countExpired();
  assert.equal(deleted, 100);
  assert.equal(countExpired(), 50);
  assert.ok(sqlite.prepare("SELECT 1 FROM github_oauth_states WHERE state_hash = 'valid-state'").get());
  assert.equal(countAll(), 50 + 1 + 1);

  // Cleanup failure degrades gracefully: new state still created.
  const second = setup();
  const failingCleanupDb = {
    prepare(sql) {
      if (/^\s*DELETE FROM github_oauth_states/i.test(sql)) throw new Error("cleanup blocked");
      return second.d1.prepare(sql);
    },
    batch(statements) { return second.d1.batch(statements); },
  };
  const degraded = await handleGithubStart({
    request: requestFor("/api/community/github/start", {
      headers: { "sec-fetch-site": "same-origin", referer: `${ORIGIN}/community` },
    }),
    env: { ...second.env, COMMUNITY_DB: failingCleanupDb },
  }, { nowMs: T0 });
  assert.equal(degraded.status, 302);
  assert.match(degraded.headers.get("location"), /^https:\/\/github\.com\/login\/oauth\/authorize\?/);
  assert.equal(
    second.sqlite.prepare("SELECT COUNT(*) AS n FROM github_oauth_states").get().n,
    1
  );
});

test("production origin env derives the required callback URL; isolated preview origin stays env-driven", async () => {
  const prod = setup({ COMMUNITY_PUBLIC_ORIGIN: "https://gtamapdata.org" });
  const prodOrigin = "https://gtamapdata.org";
  const response = await handleGithubStart({
    request: new Request(`${prodOrigin}/api/community/github/start`, {
      headers: { "sec-fetch-site": "same-origin", referer: `${prodOrigin}/login` },
    }),
    env: prod.env,
  }, { nowMs: T0 });
  assert.equal(response.status, 302);
  const location = new URL(response.headers.get("location"));
  assert.equal(location.searchParams.get("redirect_uri"), "https://gtamapdata.org/api/auth/callback/github");
  const stateCookie = setCookies(response).find((c) => c.startsWith("rdb_community_github_state="));
  assert.match(stateCookie, /Path=\/api\/auth\/callback\/github;/);
  const state = location.searchParams.get("state");
  const row = prod.sqlite.prepare(
    "SELECT redirect_uri, return_to FROM github_oauth_states WHERE state_hash = ?"
  ).get(sha256Hex(state));
  assert.equal(row.redirect_uri, "https://gtamapdata.org/api/auth/callback/github");
  assert.equal(row.return_to, "/community");

  // The same code path accepts an isolated preview origin from validated env.
  const preview = setup();
  const previewStart = await startFlow(preview.env);
  assert.equal(previewStart.location.searchParams.get("redirect_uri"), CALLBACK_URI);
  assert.equal(previewStart.location.searchParams.get("redirect_uri"), `${ORIGIN}${CALLBACK_PATH}`);
});

test("next keeps one safe same-site path including /map query and fragment; unsafe values fall back", async () => {
  const { env, sqlite } = setup();
  const target = "/map?year=2025&level=1&unit_id=u_gc_1#focus";
  const calls = [];
  const fetchImpl = mockFetch({ calls });
  const started = await startFlow(env, { query: `?next=${encodeURIComponent(target)}` });
  const row = sqlite.prepare(
    "SELECT redirect_uri, return_to FROM github_oauth_states WHERE state_hash = ?"
  ).get(sha256Hex(started.state));
  assert.equal(row.redirect_uri, CALLBACK_URI);
  assert.equal(row.return_to, target);
  const callback = await handleGithubCallback({
    request: callbackRequest(started.state, started.cookie),
    env,
  }, { nowMs: T0, fetchImpl });
  assert.equal(callback.status, 302);
  assert.equal(callback.headers.get("location"), target);
  assert.ok(cookiePair(setCookies(callback), "rdb_community_session"));

  const unsafeValues = [
    "//evil.test/path",
    "https://evil.test/",
    "javascript:alert(1)",
    "evil.test/path",
    "\\evil.test",
    "/\\evil.test",
    "/%2Fevil.test",
    "/%2f%2fevil.test",
    "/%5cevil.test",
    "/foo/../login",
    "/foo/..//evil.test",
    "/%2e%2e/login",
    "/%2e/login",
    "/a/%2e%2e/api",
    "/%252e%252e/login",
    "/login",
    "/login/",
    "/login.html",
    "/login.html/extra",
    "/API/community/status",
    "/api/community/me",
    "/%61pi/community/me",
    "/%61%70%69/community/me",
    "/api%2fcommunity/me",
    "/login%2ehtml",
    "/map\r\nX-Test: 1",
    "/map\u0000x",
    "/map\u007fx",
    "/map/%2e%2e/api",
    " /%2f%2fevil.test",
    "",
  ];
  for (const next of unsafeValues) {
    const flow = await startFlow(env, { query: `?next=${encodeURIComponent(next)}` });
    const stateRow = sqlite.prepare(
      "SELECT return_to FROM github_oauth_states WHERE state_hash = ?"
    ).get(sha256Hex(flow.state));
    assert.equal(stateRow.return_to, "/community", `unsafe next accepted: ${JSON.stringify(next)}`);
  }
  const duplicate = await startFlow(env, { query: "?next=%2Fmap&next=%2Fevil.test" });
  const duplicateRow = sqlite.prepare(
    "SELECT return_to FROM github_oauth_states WHERE state_hash = ?"
  ).get(sha256Hex(duplicate.state));
  assert.equal(duplicateRow.return_to, "/community");

  // Ordinary non-ASCII site paths stay usable (percent-encoded by URL parsing).
  const unicodeTarget = "/地图/行政?区=北京#焦点";
  const unicodeFlow = await startFlow(env, { query: `?next=${encodeURIComponent(unicodeTarget)}` });
  const unicodeRow = sqlite.prepare(
    "SELECT return_to FROM github_oauth_states WHERE state_hash = ?"
  ).get(sha256Hex(unicodeFlow.state));
  const expectedUrl = new URL(unicodeTarget, NEXT_BASE_FOR_TEST);
  const expectedUnicode = expectedUrl.pathname + expectedUrl.search + expectedUrl.hash;
  assert.equal(unicodeRow.return_to, expectedUnicode);
  assert.ok(unicodeRow.return_to.startsWith("/"));
  const unicodeCallback = await handleGithubCallback({
    request: callbackRequest(unicodeFlow.state, unicodeFlow.cookie),
    env,
  }, { nowMs: T0, fetchImpl: mockFetch({}) });
  assert.equal(unicodeCallback.status, 302);
  assert.equal(unicodeCallback.headers.get("location"), expectedUnicode);
});

test("consumed cancellation and provider failure preserve usable next for retry", async () => {
  const { env, sqlite } = setup();
  const target = "/map?year=2025&level=1#focus";
  const calls = [];
  const fetchImpl = mockFetch({ calls });
  const started = await startFlow(env, { query: `?next=${encodeURIComponent(target)}` });
  const denied = await handleGithubCallback({
    request: requestFor(
      `${CALLBACK_PATH}?error=access_denied&error_description=ignored&state=${encodeURIComponent(started.state)}`,
      { headers: { cookie: started.cookie, "sec-fetch-site": "cross-site" } }
    ),
    env,
  }, { nowMs: T0, fetchImpl });
  assert.equal(denied.status, 302);
  const deniedUrl = new URL(denied.headers.get("location"), ORIGIN);
  assert.equal(deniedUrl.pathname, "/login");
  assert.equal(deniedUrl.searchParams.get("github_error"), "denied");
  assert.equal(deniedUrl.searchParams.get("next"), target);
  assert.equal(calls.length, 0);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM github_oauth_states").get().n, 0);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 0);

  // The preserved next remains usable for a fresh authorization attempt.
  const retry = await startFlow(env, {
    query: `?next=${encodeURIComponent(deniedUrl.searchParams.get("next"))}`,
  });
  const success = await handleGithubCallback({
    request: callbackRequest(retry.state, retry.cookie),
    env,
  }, { nowMs: T0, fetchImpl });
  assert.equal(success.status, 302);
  assert.equal(success.headers.get("location"), target);
  assert.equal(calls.length, 2);

  const tokenFlow = setup();
  const tokenCalls = [];
  const tokenStart = await startFlow(tokenFlow.env, {
    query: `?next=${encodeURIComponent(target)}`,
  });
  const tokenErr = await handleGithubCallback({
    request: callbackRequest(tokenStart.state, tokenStart.cookie),
    env: tokenFlow.env,
  }, { nowMs: T0, fetchImpl: mockFetch({ calls: tokenCalls, tokenError: true }) });
  const tokenUrl = new URL(tokenErr.headers.get("location"), ORIGIN);
  assert.equal(tokenUrl.searchParams.get("github_error"), "provider");
  assert.equal(tokenUrl.searchParams.get("next"), target);
  assert.equal(tokenCalls.length, 1);
});

test("new and retired callback states reject each other by actual redirect URI and cookie path", async () => {
  const { env, sqlite } = setup();
  const calls = [];
  const fetchImpl = mockFetch({ calls });
  const started = await startFlow(env, { query: `?next=${encodeURIComponent("/map?year=2025")}` });
  const newStateHash = sha256Hex(started.state);

  // New state sent to the retired path is rejected without consumption or any
  // code exchange, clears only the old path-scoped cookie, and the same new
  // state remains usable on the new callback afterwards.
  const originalFetch = globalThis.fetch;
  let retiredFetchCalls = 0;
  globalThis.fetch = async () => {
    retiredFetchCalls += 1;
    throw new Error("retired callback must never exchange codes");
  };
  let legacy;
  try {
    legacy = await legacyCallbackRoute({
      request: requestFor(`${LEGACY_CALLBACK_PATH}?code=test-auth-code-123&state=${encodeURIComponent(started.state)}`, {
        headers: { cookie: started.cookie, "sec-fetch-site": "cross-site" },
      }),
      env,
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(legacy.status, 302);
  assert.equal(retiredFetchCalls, 0);
  const legacyUrl = new URL(legacy.headers.get("location"), ORIGIN);
  assert.equal(legacyUrl.searchParams.get("github_error"), "state");
  assert.equal(legacyUrl.searchParams.get("next"), null);
  const legacyCleared = setCookies(legacy).find((c) => c.startsWith("rdb_community_github_state="));
  assert.match(legacyCleared, /Max-Age=0/);
  assert.match(legacyCleared, /Path=\/api\/community\/github;/);
  assert.equal(calls.length, 0);
  assert.equal(
    sqlite.prepare("SELECT COUNT(*) AS n FROM github_oauth_states WHERE state_hash = ?").get(newStateHash).n,
    1
  );

  // The new handler also rejects the old path directly.
  const directLegacy = await handleGithubCallback({
    request: requestFor(`${LEGACY_CALLBACK_PATH}?code=x&state=${encodeURIComponent(started.state)}`, {
      headers: { cookie: started.cookie },
    }),
    env,
  }, { nowMs: T0, fetchImpl });
  assert.equal(directLegacy.status, 404);
  assert.equal(
    sqlite.prepare("SELECT COUNT(*) AS n FROM github_oauth_states WHERE state_hash = ?").get(newStateHash).n,
    1
  );

  // The new state survived both old-path attempts and still completes on the
  // new callback with its saved next target.
  const newCalls = [];
  const recovered = await handleGithubCallback({
    request: callbackRequest(started.state, started.cookie),
    env,
  }, { nowMs: T0, fetchImpl: mockFetch({ calls: newCalls }) });
  assert.equal(recovered.status, 302);
  assert.equal(recovered.headers.get("location"), "/map?year=2025");
  assert.equal(newCalls.length, 2);

  // A legacy pre-deployment state row bound to the old callback URI is
  // rejected at the new callback even if its browser nonce cookie is supplied;
  // the old row is not consumed and the new exact state cookie path is cleared.
  const legacyState = "L".repeat(43);
  const legacyNonce = "N".repeat(43);
  sqlite.prepare(
    "INSERT INTO github_oauth_states(state_hash, browser_hash, redirect_uri, return_to, " +
      "code_verifier, created_at, expires_at) VALUES (?,?,?,?,?,?,?)"
  ).run(
    sha256Hex(legacyState), sha256Hex(legacyNonce), LEGACY_CALLBACK_URI, "/community",
    "v".repeat(43), "2026-12-17T12:00:00Z", "2099-01-01T00:00:00Z"
  );
  const oldAtNew = await handleGithubCallback({
    request: requestFor(`${CALLBACK_PATH}?code=test-auth-code-123&state=${encodeURIComponent(legacyState)}`, {
      headers: {
        cookie: "rdb_community_github_state=" + legacyNonce,
        "sec-fetch-site": "cross-site",
      },
    }),
    env,
  }, { nowMs: T0, fetchImpl });
  assert.equal(oldAtNew.status, 302);
  const oldNewUrl = new URL(oldAtNew.headers.get("location"), ORIGIN);
  assert.equal(oldNewUrl.searchParams.get("github_error"), "state");
  assert.equal(oldNewUrl.searchParams.get("next"), null);
  const newCleared = setCookies(oldAtNew).find((c) => c.startsWith("rdb_community_github_state="));
  assert.match(newCleared, /Max-Age=0/);
  assert.match(newCleared, /Path=\/api\/auth\/callback\/github;/);
  assert.equal(calls.length, 0);
  assert.equal(
    sqlite.prepare("SELECT COUNT(*) AS n FROM github_oauth_states WHERE state_hash = ?").get(sha256Hex(legacyState)).n,
    1
  );

  const legacyPost = await legacyCallbackRoute({
    request: requestFor(LEGACY_CALLBACK_PATH, { method: "POST" }),
    env,
  });
  assert.equal(legacyPost.status, 405);
});

test("migration 0004 is idempotent and stores no email column", () => {
  const sqlite = createDb();
  const migration = fs.readFileSync(new URL("../migrations/0004_github_oauth.sql", import.meta.url), "utf8");
  const now = "2026-12-17T00:00:00Z";
  sqlite.prepare(
    "INSERT INTO users(username, username_key, password_hash, created_at) VALUES (?,?,?,?)"
  ).run("miguser", "miguser", "!unused", now);
  const uid = sqlite.prepare("SELECT id FROM users WHERE username_key = 'miguser'").get().id;
  sqlite.prepare(
    "INSERT INTO github_identities(github_user_id, user_id, created_at) VALUES (?,?,?)"
  ).run("424242", uid, now);
  sqlite.exec(migration);
  sqlite.exec(migration);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM github_identities").get().n, 1);
  const identityColumns = sqlite.prepare("PRAGMA table_info(github_identities)").all().map((c) => c.name);
  assert.deepEqual(identityColumns, ["github_user_id", "user_id", "created_at"]);
  const stateColumns = sqlite.prepare("PRAGMA table_info(github_oauth_states)").all().map((c) => c.name);
  assert.deepEqual(stateColumns, [
    "state_hash", "browser_hash", "redirect_uri", "return_to", "code_verifier",
    "created_at", "expires_at",
  ]);
  assert.ok(!identityColumns.includes("email"));
  assert.ok(!stateColumns.includes("email"));
});

test("callback route wrapper and start wrapper load without touching existing handler", async () => {
  const { env } = setup();
  assert.equal(typeof callbackRoute, "function");
  assert.equal(typeof legacyCallbackRoute, "function");
  const start = await startRoute({
    request: requestFor("/api/community/github/start", {
      headers: { "sec-fetch-site": "same-origin", referer: `${ORIGIN}/community` },
    }),
    env,
  });
  assert.equal(start.status, 302);
  assert.match(start.headers.get("location"), /^https:\/\/github\.com\/login\/oauth\/authorize\?/);
  // New wrapper is wired to the new handler (missing state -> /login state error).
  const newCallback = await callbackRoute({ request: requestFor(CALLBACK_PATH), env });
  assert.equal(newCallback.status, 302);
  assert.equal(
    new URL(newCallback.headers.get("location"), ORIGIN).searchParams.get("github_error"),
    "state"
  );
  // Retired wrapper is wired to the legacy rejection handler and clears old cookie path.
  const oldCallback = await legacyCallbackRoute({ request: requestFor(LEGACY_CALLBACK_PATH), env });
  assert.equal(oldCallback.status, 302);
  assert.equal(
    new URL(oldCallback.headers.get("location"), ORIGIN).searchParams.get("github_error"),
    "state"
  );
  const oldCleared = setCookies(oldCallback).find((c) => c.startsWith("rdb_community_github_state="));
  assert.match(oldCleared, /Path=\/api\/community\/github;/);
});
