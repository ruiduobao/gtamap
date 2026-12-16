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
} from "./constants.js";
import {
  base64Encode, base64Decode, utf8Encode, randomToken, sha256Hex,
} from "./util.js";

const MIN_ITERATIONS = 10000;
const MAX_ITERATIONS = 100000;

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
