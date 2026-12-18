// GitHub OAuth Apps sign-in for the community Pages Functions.
//
// This module is intentionally independent from the legacy username/password
// handler. It adds /api/community/github/status and /start, the callback
// /api/auth/callback/github, plus a retired /api/community/github/callback
// wrapper that only clears its old cookie, and never merges an external
// identity into an existing account. GitHub is used only to prove possession
// of a stable numeric GitHub user id; email is never requested, read, stored
// or matched. If the three required configuration values are absent or
// invalid, every route behaves as if it does not exist.

import { SESSION_TTL_SECONDS } from "./constants.js";
import { newSessionToken, hashSessionToken, buildSessionCookie } from "./auth.js";
import { bindStatement, d1All, d1First, d1Run, isConstraintError } from "./db.js";
import {
  randomToken, randomHex, sha256Hex, isoNow, isoAfter, parseCookieHeader,
} from "./util.js";

const GITHUB_AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";
const GITHUB_USER_URL = "https://api.github.com/user";

const CALLBACK_PATH = "/api/auth/callback/github";
const LEGACY_CALLBACK_PATH = "/api/community/github/callback";
const START_PATH = "/api/community/github/start";
const SUCCESS_PATH = "/community";
const FAILURE_PATH = "/login";
const STATE_COOKIE = "rdb_community_github_state";
const STATE_COOKIE_PATH = CALLBACK_PATH;
const LEGACY_STATE_COOKIE_PATH = "/api/community/github";
const MAX_NEXT_LENGTH = 2048;
const NEXT_BASE_ORIGIN = "https://gtamap-next.invalid";
const STATE_TTL_SECONDS = 10 * 60;
const EXPIRED_STATE_CLEANUP_LIMIT = 100;
const STATE_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const GITHUB_ID_RE = /^[1-9][0-9]{0,19}$/;
const GITHUB_ONLY_PASSWORD_HASH = "!github_oauth";
const USER_AGENT = "gtamap-community-oauth";
const OAUTH_TIMEOUT_MS = 8000;
const ALLOWED_ERRORS = new Set(["denied", "state", "provider", "storage"]);
const REQUIRED_TABLE_COLUMNS = Object.freeze({
  users: ["id", "username", "username_key", "password_hash", "created_at"],
  sessions: ["token_hash", "user_id", "created_at", "expires_at"],
  github_identities: ["github_user_id", "user_id", "created_at"],
  github_oauth_states: [
    "state_hash", "browser_hash", "redirect_uri", "return_to", "code_verifier",
    "created_at", "expires_at",
  ],
});

function jsonResponse(payload, status = 200, extraHeaders = null) {
  const headers = new Headers();
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  if (extraHeaders) {
    for (const [key, value] of Object.entries(extraHeaders)) {
      if (value !== undefined && value !== null) headers.set(key, String(value));
    }
  }
  return new Response(JSON.stringify(payload), { status, headers });
}

function methodNotAllowed(allow = "GET") {
  return jsonResponse(
    { error: "method_not_allowed", message: "Method not allowed for this endpoint." },
    405,
    { Allow: allow }
  );
}

function notFoundResponse() {
  return jsonResponse({ error: "not_found", message: "API endpoint not found." }, 404);
}

function forbiddenResponse(code = "cross_origin_forbidden") {
  return jsonResponse({ error: code, message: "Request origin is not allowed." }, 403);
}

function unavailableResponse() {
  return jsonResponse(
    { error: "github_unavailable", message: "GitHub sign-in is temporarily unavailable." },
    503
  );
}

function redirectResponse(location, cookies = []) {
  const headers = new Headers();
  headers.set("Location", location);
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  for (const cookie of cookies) {
    if (cookie) headers.append("Set-Cookie", cookie);
  }
  return new Response(null, { status: 302, headers });
}

function blockedNextPath(path) {
  const lower = String(path).toLowerCase();
  return /^\/api(?:\/|$)/.test(lower) || /^\/login(?:\.html)?(?:\/|$)/.test(lower);
}

// Accept one same-site absolute path for post-login navigation. It preserves
// query strings and fragments (for example /map?year=2025#focus) while
// rejecting protocol-relative URLs, backslashes, control characters, encoded
// leading slashes, dot-segment escapes and normalized /api or /login routes.
function safeNext(raw, fallback = SUCCESS_PATH) {
  if (typeof raw !== "string") return fallback;
  const value = raw.trim();
  if (!value || value.length > MAX_NEXT_LENGTH) return fallback;
  if (/[\u0000-\u001f\u007f-\u009f]/.test(value)) return fallback;
  if (value.indexOf("\\") !== -1) return fallback;
  if (value.charAt(0) !== "/" || value.charAt(1) === "/") return fallback;
  let parsed;
  try {
    parsed = new URL(value, NEXT_BASE_ORIGIN + "/");
  } catch {
    return fallback;
  }
  if (parsed.origin !== NEXT_BASE_ORIGIN) return fallback;
  const pathname = parsed.pathname;
  if (!pathname || pathname.charAt(0) !== "/" || pathname.charAt(1) === "/") return fallback;
  // Inspect every decoded form of the path (up to a small bound) so encoded
  // slashes, backslashes, controls, dot segments and blocked routes are
  // rejected even when they only become visible after percent-decoding.
  let current = pathname;
  for (let i = 0; i < 4; i += 1) {
    if (!current || current.charAt(0) !== "/" || current.charAt(1) === "/") return fallback;
    if (current.indexOf("\\") !== -1) return fallback;
    if (/[\u0000-\u001f\u007f-\u009f]/.test(current)) return fallback;
    if (blockedNextPath(current)) return fallback;
    if (current.split("/").some((segment) => segment === "." || segment === "..")) return fallback;
    let decoded;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return fallback;
    }
    if (decoded === current) break;
    if (i === 3) return fallback;
    current = decoded;
  }
  const result = pathname + parsed.search + parsed.hash;
  if (!result || result.charAt(0) !== "/" || result.charAt(1) === "/") return fallback;
  return result;
}

function failureRedirect(code, cookies = [], next = null) {
  const reason = ALLOWED_ERRORS.has(code) ? code : "provider";
  let location = `${FAILURE_PATH}?github_error=${reason}`;
  const nextPath = typeof next === "string" ? safeNext(next, null) : null;
  if (nextPath && nextPath !== SUCCESS_PATH) {
    location += `&next=${encodeURIComponent(nextPath)}`;
  }
  return redirectResponse(location, cookies);
}

function stateCookie(nonce) {
  return `${STATE_COOKIE}=${nonce}; Path=${STATE_COOKIE_PATH}; HttpOnly; SameSite=Lax; ` +
    `Max-Age=${STATE_TTL_SECONDS}; Secure`;
}

function clearStateCookie(path = STATE_COOKIE_PATH) {
  return `${STATE_COOKIE}=; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=0; Secure`;
}

function nowMsFrom(options) {
  const value = options && options.nowMs;
  if (typeof value === "function") return value();
  if (typeof value === "number") return value;
  return Date.now();
}

function trimEnv(env, name) {
  const raw = env && env[name];
  return typeof raw === "string" ? raw.trim() : "";
}

function resolveGithubConfig(env) {
  const clientId = trimEnv(env, "COMMUNITY_GITHUB_CLIENT_ID");
  const rawSecret = env && env.COMMUNITY_GITHUB_CLIENT_SECRET;
  const originRaw = trimEnv(env, "COMMUNITY_PUBLIC_ORIGIN");
  if (!clientId || typeof rawSecret !== "string" || !rawSecret.trim() || !originRaw) return null;
  if (clientId.length > 256 || rawSecret.length > 512) return null;
  let originUrl;
  try {
    originUrl = new URL(originRaw);
  } catch {
    return null;
  }
  if (
    originUrl.protocol !== "https:" ||
    originUrl.username ||
    originUrl.password ||
    originUrl.pathname !== "/" ||
    originUrl.search ||
    originUrl.hash
  ) {
    return null;
  }
  const origin = originUrl.origin;
  if (originRaw !== origin && originRaw !== origin + "/") return null;
  return Object.freeze({
    clientId,
    clientSecret: rawSecret,
    origin,
    callbackUri: origin + CALLBACK_PATH,
  });
}

async function schemaReady(db) {
  if (!db || typeof db.prepare !== "function") return false;
  try {
    const rows = await d1All(
      db,
      "SELECT name FROM sqlite_master WHERE type = 'table' " +
        "AND name IN ('users','sessions','github_identities','github_oauth_states')",
      []
    );
    const names = new Set();
    for (const row of rows) {
      if (row && typeof row.name === "string") names.add(row.name);
    }
    for (const [table, columns] of Object.entries(REQUIRED_TABLE_COLUMNS)) {
      if (!names.has(table)) return false;
      const info = await d1All(db, `PRAGMA table_info(${table})`, []);
      const actual = new Set();
      for (const column of info) {
        if (column && typeof column.name === "string") actual.add(column.name);
      }
      if (!columns.every((column) => actual.has(column))) return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function resolveUsable(env) {
  const cfg = resolveGithubConfig(env);
  if (!cfg) return null;
  const db = env && env.COMMUNITY_DB;
  if (!db) return null;
  if (!(await schemaReady(db))) return null;
  return { cfg, db };
}

function requestOriginMatches(request, url, cfg) {
  if (url.protocol !== "https:") return false;
  const hostHeader = request.headers.get("host");
  if (hostHeader !== null) {
    const normalized = hostHeader.trim().toLowerCase();
    if (!normalized || normalized !== url.host.toLowerCase()) return false;
  }
  return url.origin === cfg.origin;
}

function originOf(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.username || parsed.password) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function startInitiationAllowed(request, cfg) {
  const secFetch = request.headers.get("sec-fetch-site");
  if (secFetch !== null) {
    const value = secFetch.trim().toLowerCase();
    if (value !== "same-origin" && value !== "none") return false;
  }
  const originHeader = request.headers.get("origin");
  if (originHeader !== null && originOf(originHeader) !== cfg.origin) return false;
  const referer = request.headers.get("referer");
  if (referer !== null && originOf(referer) !== cfg.origin) return false;
  return true;
}

function base64UrlEncode(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function pkceChallenge(verifier) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64UrlEncode(new Uint8Array(digest));
}

function timingSafeEqualText(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function consumeState(db, stateHash, browserHash, redirectUri, nowIso) {
  const row = await d1First(
    db,
    "SELECT state_hash, browser_hash, redirect_uri, return_to, code_verifier, expires_at " +
      "FROM github_oauth_states WHERE state_hash = ? LIMIT 1",
    [stateHash]
  );
  if (!row) return { ok: false };
  if (!timingSafeEqualText(String(row.browser_hash || ""), browserHash)) return { ok: false };
  if (String(row.redirect_uri || "") !== redirectUri) return { ok: false };
  const returnToRaw = typeof row.return_to === "string" ? row.return_to : "";
  const returnTo = safeNext(returnToRaw, null);
  if (!returnTo || returnTo !== returnToRaw) return { ok: false };
  if (String(row.expires_at || "") <= nowIso) return { ok: false };
  if (!STATE_TOKEN_RE.test(String(row.code_verifier || ""))) return { ok: false };
  const result = await d1Run(
    db,
    "DELETE FROM github_oauth_states WHERE state_hash = ? AND browser_hash = ? " +
      "AND redirect_uri = ? AND expires_at > ?",
    [stateHash, browserHash, redirectUri, nowIso]
  );
  const changes = result && result.meta ? Number(result.meta.changes) : 0;
  if (changes !== 1) return { ok: false };
  return { ok: true, codeVerifier: String(row.code_verifier), returnTo };
}

async function fetchWithTimeout(fetchImpl, url, init) {
  if (typeof fetchImpl !== "function") throw new Error("network_unavailable");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OAUTH_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function readJsonLimited(response, maxBytes) {
  const lengthHeader = response && response.headers ? response.headers.get("content-length") : null;
  if (lengthHeader !== null && lengthHeader !== undefined && Number(lengthHeader) > maxBytes) {
    throw new Error("response_too_large");
  }
  const text = await response.text();
  if (new TextEncoder().encode(text).length > maxBytes) {
    throw new Error("response_too_large");
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("invalid_json");
  }
}

async function exchangeCode(fetchImpl, cfg, code, codeVerifier) {
  const body = new URLSearchParams();
  body.set("client_id", cfg.clientId);
  body.set("client_secret", cfg.clientSecret);
  body.set("code", code);
  body.set("redirect_uri", cfg.callbackUri);
  body.set("code_verifier", codeVerifier);
  body.set("grant_type", "authorization_code");
  const response = await fetchWithTimeout(fetchImpl, GITHUB_TOKEN_URL, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": USER_AGENT,
    },
    body: body.toString(),
    redirect: "error",
  });
  if (!response || response.status !== 200) throw new Error("token_http_error");
  const data = await readJsonLimited(response, 32768);
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("token_bad_payload");
  if (data.error) throw new Error("token_error");
  const token = data.access_token;
  if (typeof token !== "string" || !token || token.length > 512 || /[\s\x00-\x1f\x7f]/.test(token)) {
    throw new Error("token_missing");
  }
  return token;
}

async function fetchGithubId(fetchImpl, token) {
  const response = await fetchWithTimeout(fetchImpl, GITHUB_USER_URL, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": USER_AGENT,
    },
    redirect: "error",
  });
  if (!response || response.status !== 200) throw new Error("user_http_error");
  const data = await readJsonLimited(response, 65536);
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("user_bad_payload");
  // Only the stable numeric id is consumed. login/email/name are ignored.
  const rawId = data.id;
  let id;
  if (typeof rawId === "number" && Number.isSafeInteger(rawId) && rawId > 0) id = String(rawId);
  else if (typeof rawId === "string" && GITHUB_ID_RE.test(rawId)) id = rawId;
  else throw new Error("github_id_invalid");
  if (!GITHUB_ID_RE.test(id)) throw new Error("github_id_invalid");
  return id;
}

async function resolveGithubId(fetchImpl, cfg, code, codeVerifier) {
  let token = await exchangeCode(fetchImpl, cfg, code, codeVerifier);
  try {
    return await fetchGithubId(fetchImpl, token);
  } finally {
    token = null;
  }
}

async function insertSession(db, userId, tokenHash, now, expires) {
  try {
    await db.batch([
      bindStatement(db, "DELETE FROM sessions WHERE expires_at <= ?", [now]),
      bindStatement(
        db,
        "INSERT INTO sessions(token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)",
        [tokenHash, userId, now, expires]
      ),
    ]);
  } catch {
    throw new Error("storage_unavailable");
  }
}

async function loginOrCreateByGithubId(db, githubId, tokenHash, nowMs) {
  const now = isoNow(nowMs);
  const expires = isoAfter(SESSION_TTL_SECONDS, nowMs);
  let existing;
  try {
    existing = await d1First(
      db,
      "SELECT user_id FROM github_identities WHERE github_user_id = ? LIMIT 1",
      [githubId]
    );
  } catch {
    throw new Error("storage_unavailable");
  }
  if (existing) {
    await insertSession(db, existing.user_id, tokenHash, now, expires);
    return;
  }

  for (let attempt = 0; attempt < 5; attempt += 1) {
    // A fresh random public handle is used instead of GitHub login/email so
    // an existing username can never be claimed or linked by this flow.
    const username = `gh_${randomHex(6)}`;
    const usernameKey = username.toLowerCase();
    const statements = [
      bindStatement(
        db,
        "INSERT INTO users(username, username_key, password_hash, created_at) VALUES (?,?,?,?)",
        [username, usernameKey, GITHUB_ONLY_PASSWORD_HASH, now]
      ),
      bindStatement(
        db,
        "INSERT INTO github_identities(github_user_id, user_id, created_at) " +
          "SELECT ?, id, ? FROM users WHERE username_key = ?",
        [githubId, now, usernameKey]
      ),
      bindStatement(db, "DELETE FROM sessions WHERE expires_at <= ?", [now]),
      bindStatement(
        db,
        "INSERT INTO sessions(token_hash, user_id, created_at, expires_at) " +
          "SELECT ?, id, ?, ? FROM users WHERE username_key = ?",
        [tokenHash, now, expires, usernameKey]
      ),
    ];
    try {
      await db.batch(statements);
      return;
    } catch (err) {
      let raced = null;
      try {
        raced = await d1First(
          db,
          "SELECT user_id FROM github_identities WHERE github_user_id = ? LIMIT 1",
          [githubId]
        );
      } catch {
        throw new Error("storage_unavailable");
      }
      if (raced && raced.user_id !== undefined && raced.user_id !== null) {
        await insertSession(db, raced.user_id, tokenHash, now, expires);
        return;
      }
      if (isConstraintError(err) && attempt < 4) continue;
      throw new Error("storage_unavailable");
    }
  }
  throw new Error("storage_unavailable");
}

export async function handleGithubStatus(context) {
  const request = context && context.request;
  const env = (context && context.env) || {};
  const method = String((request && request.method) || "GET").toUpperCase();
  if (method !== "GET") return methodNotAllowed("GET");
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return jsonResponse({ enabled: false }, 200);
  }
  const usable = await resolveUsable(env);
  if (!usable || !requestOriginMatches(request, url, usable.cfg)) {
    return jsonResponse({ enabled: false }, 200);
  }
  return jsonResponse(
    { enabled: true, provider: "github", start_url: START_PATH },
    200
  );
}

export async function handleGithubStart(context, options = {}) {
  const request = context && context.request;
  const env = (context && context.env) || {};
  const method = String((request && request.method) || "GET").toUpperCase();
  if (method !== "GET") return methodNotAllowed("GET");
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return forbiddenResponse("invalid_origin");
  }
  const usable = await resolveUsable(env);
  if (!usable) return notFoundResponse();
  const { cfg, db } = usable;
  if (!requestOriginMatches(request, url, cfg)) return forbiddenResponse("invalid_origin");
  if (!startInitiationAllowed(request, cfg)) return forbiddenResponse();

  // Exactly one optional next parameter is honored; missing, duplicate or
  // unsafe values fall back to /community instead of breaking sign-in.
  const nextValues = url.searchParams.getAll("next");
  const nextPath = nextValues.length === 1 ? safeNext(nextValues[0], SUCCESS_PATH) : SUCCESS_PATH;
  const nowMs = nowMsFrom(options);
  const state = randomToken(32);
  const browserNonce = randomToken(32);
  const codeVerifier = randomToken(32);
  const challenge = await pkceChallenge(codeVerifier);
  const stateHash = await sha256Hex(state);
  const browserHash = await sha256Hex(browserNonce);
  const now = isoNow(nowMs);
  const expires = isoAfter(STATE_TTL_SECONDS, nowMs);
  // Best-effort bounded cleanup on the new-authorization write path only.
  // Valid states and the read-only status route are never touched; a cleanup
  // failure must not block creating the new state.
  try {
    await d1Run(
      db,
      "DELETE FROM github_oauth_states WHERE state_hash IN (" +
        "SELECT state_hash FROM github_oauth_states WHERE expires_at <= ? " +
        "ORDER BY expires_at ASC LIMIT ?)",
      [now, EXPIRED_STATE_CLEANUP_LIMIT]
    );
  } catch {
    // Degrade gracefully: continue with the new state insert below.
  }
  try {
    await db.batch([
      bindStatement(
        db,
        "INSERT INTO github_oauth_states(state_hash, browser_hash, redirect_uri, return_to, " +
          "code_verifier, created_at, expires_at) VALUES (?,?,?,?,?,?,?)",
        [stateHash, browserHash, cfg.callbackUri, nextPath, codeVerifier, now, expires]
      ),
    ]);
  } catch {
    return unavailableResponse();
  }

  const authorize = new URL(GITHUB_AUTHORIZE_URL);
  authorize.searchParams.set("client_id", cfg.clientId);
  authorize.searchParams.set("redirect_uri", cfg.callbackUri);
  authorize.searchParams.set("state", state);
  authorize.searchParams.set("code_challenge", challenge);
  authorize.searchParams.set("code_challenge_method", "S256");
  // No scope parameter: only GitHub's public profile id is needed.
  return redirectResponse(authorize.toString(), [stateCookie(browserNonce)]);
}

export async function handleGithubCallback(context, options = {}) {
  const request = context && context.request;
  const env = (context && context.env) || {};
  const method = String((request && request.method) || "GET").toUpperCase();
  if (method !== "GET") return methodNotAllowed("GET");
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return forbiddenResponse("invalid_origin");
  }
  const usable = await resolveUsable(env);
  if (!usable) return notFoundResponse();
  const { cfg, db } = usable;
  if (!requestOriginMatches(request, url, cfg)) return forbiddenResponse("invalid_origin");
  if (url.pathname !== CALLBACK_PATH) return notFoundResponse();

  const clear = clearStateCookie();
  const stateValues = url.searchParams.getAll("state");
  const cookieHeader = request.headers.get("cookie");
  const browserNonce = parseCookieHeader(cookieHeader, STATE_COOKIE);
  if (
    stateValues.length !== 1 ||
    !STATE_TOKEN_RE.test(stateValues[0]) ||
    !browserNonce ||
    !STATE_TOKEN_RE.test(browserNonce)
  ) {
    return failureRedirect("state", [clear]);
  }

  const nowMs = nowMsFrom(options);
  const now = isoNow(nowMs);
  const stateHash = await sha256Hex(stateValues[0]);
  const browserHash = await sha256Hex(browserNonce);
  let consumed;
  try {
    consumed = await consumeState(db, stateHash, browserHash, cfg.callbackUri, now);
  } catch {
    return failureRedirect("storage", [clear]);
  }
  if (!consumed.ok) return failureRedirect("state", [clear]);
  const returnTo = consumed.returnTo;

  const errorValues = url.searchParams.getAll("error");
  if (errorValues.length > 0) {
    if (errorValues.length !== 1) return failureRedirect("provider", [clear], returnTo);
    const providerError = String(errorValues[0] || "").trim().toLowerCase();
    return failureRedirect(providerError === "access_denied" ? "denied" : "provider", [clear], returnTo);
  }

  const codeValues = url.searchParams.getAll("code");
  if (
    codeValues.length !== 1 ||
    typeof codeValues[0] !== "string" ||
    !/^[\x21-\x7E]{1,512}$/.test(codeValues[0])
  ) {
    return failureRedirect("provider", [clear], returnTo);
  }

  const fetchImpl = options && typeof options.fetchImpl === "function"
    ? options.fetchImpl
    : (typeof fetch === "function" ? fetch : null);
  let githubId;
  try {
    githubId = await resolveGithubId(fetchImpl, cfg, codeValues[0], consumed.codeVerifier);
  } catch {
    return failureRedirect("provider", [clear], returnTo);
  }

  const sessionToken = newSessionToken();
  let tokenHash;
  try {
    tokenHash = await hashSessionToken(sessionToken);
  } catch {
    return failureRedirect("storage", [clear], returnTo);
  }
  try {
    await loginOrCreateByGithubId(db, githubId, tokenHash, nowMs);
  } catch {
    return failureRedirect("storage", [clear], returnTo);
  }

  const sessionCookie = buildSessionCookie(sessionToken, { secure: true });
  return redirectResponse(returnTo, [sessionCookie, clear]);
}

// The pre-cutover callback path is retired. Never exchange codes or consume
// state there; clear only the old path-scoped cookie and return a fixed error
// so in-flight pre-deployment attempts restart on the new callback.
export async function handleLegacyGithubCallback(context) {
  const request = context && context.request;
  const env = (context && context.env) || {};
  const method = String((request && request.method) || "GET").toUpperCase();
  if (method !== "GET") return methodNotAllowed("GET");
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return forbiddenResponse("invalid_origin");
  }
  const usable = await resolveUsable(env);
  if (!usable) return notFoundResponse();
  if (!requestOriginMatches(request, url, usable.cfg)) return forbiddenResponse("invalid_origin");
  if (url.pathname !== LEGACY_CALLBACK_PATH) return notFoundResponse();
  return failureRedirect("state", [clearStateCookie(LEGACY_STATE_COOKIE_PATH)]);
}
