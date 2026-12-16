// Small platform-only utilities: UTF-8/hex helpers, UTC timestamps, canonical
// JSON, cookie parsing, and public metadata sanitising.

const encoder = new TextEncoder();

export function utf8Encode(text) {
  return encoder.encode(text);
}

export function utf8Length(text) {
  return encoder.encode(text).length;
}

export function base64Encode(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export function base64Decode(text) {
  if (typeof text !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) {
    throw new Error("invalid base64");
  }
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) hex += bytes[i].toString(16).padStart(2, "0");
  return hex;
}

export function bytesToHex(bytes) {
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) hex += bytes[i].toString(16).padStart(2, "0");
  return hex;
}

export function randomHex(byteLength) {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return bytesToHex(bytes);
}

export function randomToken(byteLength) {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return base64Encode(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

// Python's utc_now_iso() uses second precision ("...Z"); preserve that exact
// shape for created_at/expires_at in the public payloads.
export function isoNow(nowMs = Date.now()) {
  return new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function isoAfter(seconds, nowMs = Date.now()) {
  return isoNow(nowMs + seconds * 1000);
}

// Canonical JSON similar to Python json.dumps(sort_keys=True, ensure_ascii=False,
// separators=(",", ":")). Used only for hashing an idempotent request body.
export function stableStringify(value) {
  if (value === null) return "null";
  const t = typeof value;
  if (t === "number") {
    if (!Number.isFinite(value)) throw new TypeError("non-finite JSON number");
    return JSON.stringify(value);
  }
  if (t === "boolean") return value ? "true" : "false";
  if (t === "string") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return "[" + value.map((item) => stableStringify(item)).join(",") + "]";
  }
  if (t === "object") {
    const keys = Object.keys(value).sort();
    return "{" + keys.map((k) => JSON.stringify(k) + ":" + stableStringify(value[k])).join(",") + "}";
  }
  throw new TypeError("unsupported JSON value");
}

export function parseCookieHeader(header, name) {
  if (typeof header !== "string" || !header) return null;
  for (const piece of header.split(";")) {
    const trimmed = piece.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (key !== name) continue;
    let value = trimmed.slice(eq + 1).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1);
    }
    return value || null;
  }
  return null;
}

const SENSITIVE_KEYS = new Set([
  "data_root", "root", "absolute_path", "local_path", "db_path", "site_root",
]);

function basenameOfPath(value) {
  const trimmed = value.replace(/[\\/]+$/, "");
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed;
}

/**
 * Recursively remove local filesystem paths from public metadata, mirroring
 * sanitize_public() in community/server.py. Baseline metadata is expected to
 * be public already; this is a defensive second layer.
 */
export function sanitizePublic(value) {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((item) => sanitizePublic(item));
  if (typeof value === "object") {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      const lower = String(key).toLowerCase();
      if (SENSITIVE_KEYS.has(lower)) continue;
      if ((lower === "file" || lower === "files") && typeof val === "string") {
        out[key] = basenameOfPath(val);
      } else if ((lower === "file" || lower === "files") && Array.isArray(val)) {
        out[key] = val.map((item) => (typeof item === "string" ? basenameOfPath(item) : sanitizePublic(item)));
      } else {
        out[key] = sanitizePublic(val);
      }
    }
    return out;
  }
  if (typeof value === "string") {
    let s = value;
    s = s.replace(/[A-Za-z]:[\\/][^\s"',;)\]]*/g, (token) => basenameOfPath(token));
    if (/^[A-Za-z]:[\\/]/.test(s) || s.startsWith("\\\\")) {
      s = basenameOfPath(s);
    } else if (s.startsWith("/") && !s.startsWith("//") && s.length > 1) {
      s = basenameOfPath(s);
    }
    return s;
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  return String(value);
}
