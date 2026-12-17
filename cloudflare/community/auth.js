// Password hashing and session-token helpers using only platform Web Crypto.
// No third-party crypto dependencies.
//
// Hash format: "pbkdf2_sha256$<iterations>$<base64 salt>$<base64 derived key>".
// The iteration count is stored per hash so it can be raised or adjusted
// without breaking existing accounts. workerd caps PBKDF2 at 100,000
// iterations; that maximum is used by default (see COMMUNITY_PBKDF2_ITERATIONS
// for an explicit operator override in the 10,000..100,000 range).

import {
  PBKDF2_ITERATIONS, PASSWORD_KDF, PBKDF2_HASH_BYTES, PBKDF2_SALT_BYTES,
  SESSION_TOKEN_BYTES, SESSION_COOKIE, SESSION_TTL_SECONDS,
  AUTH_RATE_WINDOW_SECONDS, LOGIN_IDENTITY_RATE_LIMIT,
  LOGIN_IP_RATE_LIMIT, REGISTER_IP_RATE_LIMIT,
} from "./constants.js";
import {
  base64Encode, base64Decode, utf8Encode, randomToken, sha256Hex, bytesToHex,
} from "./util.js";
import { requireDb, d1First, d1Run } from "./db.js";
import { storageUnavailable } from "./errors.js";

const MIN_ITERATIONS = 10000;
const MAX_ITERATIONS = 100000;
const RATE_SECRET_ENV = "COMMUNITY_RATE_LIMIT_SECRET";
const RATE_SECRET_META_KEY = "private_rate_secret_v1";
const RATE_SECRET_CACHE = new WeakMap();

function usableRateSecret(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (trimmed.length < 32 || trimmed.length > 512) return "";
  return trimmed;
}

function envRateSecret(env) {
  return usableRateSecret(env && env[RATE_SECRET_ENV]);
}

async function databaseRateSecret(env) {
  const db = requireDb(env);
  const cached = RATE_SECRET_CACHE.get(db);
  if (usableRateSecret(cached)) return cached;
  const read = async () => {
    const row = await d1First(
      db,
      "SELECT value FROM meta WHERE key = ? LIMIT 1",
      [RATE_SECRET_META_KEY]
    );
    return row && typeof row.value === "string" ? row.value.trim() : "";
  };
  let secret = usableRateSecret(await read());
  if (!secret) {
    const generated = randomToken(32);
    await d1Run(
      db,
      "INSERT OR IGNORE INTO meta(key, value) VALUES (?, ?)",
      [RATE_SECRET_META_KEY, generated]
    );
    // Re-read after the insert so concurrent isolates agree on the winner.
    secret = usableRateSecret(await read());
  }
  if (!secret) throw storageUnavailable();
  RATE_SECRET_CACHE.set(db, secret);
  return secret;
}

// Keyed, domain-separated rate-limit digest shared by auth and feedback.
// Prefers the optional trusted runtime secret COMMUNITY_RATE_LIMIT_SECRET;
// otherwise uses a random per-database secret stored in the private meta row.
// Call only from validated write paths: never from a GET or public metadata.
export async function privateRateDigest(env, namespace, value) {
  if (
    typeof namespace !== "string" || !namespace || namespace.length > 128 ||
    typeof value !== "string" || !value || value.length > 1024
  ) {
    throw new TypeError("invalid private rate digest input");
  }
  let secret = envRateSecret(env);
  if (!secret) secret = await databaseRateSecret(env);
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      utf8Encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const message = JSON.stringify(["gtamap-private-rate-v1", namespace, value]);
    const signature = await crypto.subtle.sign("HMAC", key, utf8Encode(message));
    return bytesToHex(new Uint8Array(signature));
  } catch {
    throw storageUnavailable();
  }
}

function envInt(env, names, fallback, min, max) {
  for (const name of names) {
    const raw = env && env[name];
    if (raw === undefined || raw === null || raw === "") continue;
    const n = Number(raw);
    if (Number.isInteger(n) && n >= min && n <= max) return n;
    return fallback;
  }
  return fallback;
}

export function resolveAuthRateLimits(env) {
  return {
    windowSeconds: envInt(
      env,
      ["COMMUNITY_AUTH_RATE_WINDOW_SECONDS", "RDB_COMMUNITY_AUTH_RATE_WINDOW_SECONDS"],
      AUTH_RATE_WINDOW_SECONDS, 60, 86400
    ),
    loginIdentityLimit: envInt(
      env,
      ["COMMUNITY_LOGIN_RATE_LIMIT", "RDB_COMMUNITY_LOGIN_RATE_LIMIT"],
      LOGIN_IDENTITY_RATE_LIMIT, 1, 10000
    ),
    loginIpLimit: envInt(
      env,
      ["COMMUNITY_LOGIN_IP_RATE_LIMIT", "RDB_COMMUNITY_LOGIN_IP_RATE_LIMIT"],
      LOGIN_IP_RATE_LIMIT, 1, 100000
    ),
    registerIpLimit: envInt(
      env,
      ["COMMUNITY_REGISTER_IP_RATE_LIMIT", "RDB_COMMUNITY_REGISTER_IP_RATE_LIMIT"],
      REGISTER_IP_RATE_LIMIT, 1, 100000
    ),
  };
}

export function resolvePasswordIterations(env) {
  const raw = env && (env.COMMUNITY_PBKDF2_ITERATIONS ?? env.RDB_COMMUNITY_PBKDF2_ITERATIONS);
  if (raw === undefined || raw === null || raw === "") return PBKDF2_ITERATIONS;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < MIN_ITERATIONS || n > MAX_ITERATIONS) {
    return PBKDF2_ITERATIONS;
  }
  return n;
}

async function derive(password, saltBytes, iterations) {
  if (iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) {
    throw new Error("unsupported PBKDF2 iteration count");
  }
  const key = await crypto.subtle.importKey(
    "raw",
    utf8Encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: saltBytes, iterations, hash: "SHA-256" },
    key,
    PBKDF2_HASH_BYTES * 8
  );
  return new Uint8Array(bits);
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function hashPassword(password, iterations = PBKDF2_ITERATIONS) {
  if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) {
    throw new Error("invalid PBKDF2 iteration count");
  }
  const salt = crypto.getRandomValues(new Uint8Array(PBKDF2_SALT_BYTES));
  const derived = await derive(password, salt, iterations);
  return `${PASSWORD_KDF}$${iterations}$${base64Encode(salt)}$${base64Encode(derived)}`;
}

export async function verifyPassword(password, stored) {
  if (typeof stored !== "string") return false;
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== PASSWORD_KDF) return false;
  if (!/^[0-9]{4,7}$/.test(parts[1])) return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) {
    return false;
  }
  let salt;
  let expected;
  try {
    salt = base64Decode(parts[2]);
    expected = base64Decode(parts[3]);
  } catch {
    return false;
  }
  if (salt.length < 8 || expected.length !== PBKDF2_HASH_BYTES) return false;
  try {
    const actual = await derive(password, salt, iterations);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

// Equalize work for unknown usernames so login responses do not reveal account
// existence through timing. Uses the current default iteration count.
export async function dummyPasswordCheck(password) {
  const salt = crypto.getRandomValues(new Uint8Array(PBKDF2_SALT_BYTES));
  try {
    await derive(password, salt, PBKDF2_ITERATIONS);
  } catch {
    // best-effort timing equalisation
  }
}

export function newSessionToken() {
  return randomToken(SESSION_TOKEN_BYTES);
}

export async function hashSessionToken(token) {
  return sha256Hex(token);
}

export function buildSessionCookie(token, options = {}) {
  const secure = !!options.secure;
  if (options.clear) {
    const parts = [
      `${SESSION_COOKIE}=`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0",
    ];
    if (secure) parts.push("Secure");
    return parts.join("; ");
  }
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}
