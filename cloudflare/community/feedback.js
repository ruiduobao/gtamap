// Feedback / clue API for the Cloudflare Pages Function.
// Mounted under /api/community/feedback and its subpaths.
//
// - Reuses the existing D1 binding COMMUNITY_DB, sessions/users tables and the
//   rdb_community_session cookie without changing login or old endpoints.
// - Attachments are direct-uploaded in 512 KiB BLOB chunks (resume + retry),
//   finalized and attached atomically to an idempotent submission receipt.
// - Attachments are private: never CORS/public/inline. Downloads are allowed
//   only for the receipt token holder or an explicitly assigned reviewer.
// - Reviewer access is an explicit rows in feedback_admins.user_id; no role
//   column, no username/env auto-grant. GET /status never writes or migrates.

import {
  SESSION_COOKIE, SESSION_TOKEN_MAX_LEN, IDEMPOTENCY_KEY_RE,
} from "./constants.js";
import { ApiError, storageUnavailable } from "./errors.js";
import {
  bindStatement, d1All, d1ErrorText, d1First, d1Run, requireDb,
} from "./db.js";
import {
  readJsonBody, validateHostHeader, validateWriteOrigin,
  jsonResponse, apiErrorResponse,
} from "./http.js";
import {
  isoNow, isoAfter, parseCookieHeader, randomHex, randomToken,
  sha256Hex, stableStringify,
} from "./util.js";
import { validateSourceUrl } from "./validate.js";
import { privateRateDigest } from "./auth.js";
import { ensureCommunitySchema } from "./schema-init.js";
import {
  FEEDBACK_CHUNK_BYTES, FEEDBACK_MAX_FILE_BYTES, FEEDBACK_MAX_FILES,
  FEEDBACK_MAX_TOTAL_BYTES, FEEDBACK_UPLOAD_TTL_SECONDS,
  FEEDBACK_MAX_JSON_BYTES, FEEDBACK_ALLOWED_EXTENSIONS, FEEDBACK_EXTENSION_TYPES,
  UPLOAD_ID_RE, ATTACHMENT_ID_RE, RECEIPT_ID_RE, SHA256_HEX_RE,
  codePointLength, hasForbiddenControl, timingSafeEqualStrings,
  validateFilename, validateDeclaredContentType, validateSizeBytes,
  validateOptionalSha256, validateChunkSha256Header, sha256HexBytes,
  concatBytes, expectedChunkSize, toUint8Array, validateFileContent,
  contentDisposition,
} from "./feedback_files.js";

const API_PREFIX = "/api/community/feedback";
const RECEIPT_TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;

export const FEEDBACK_TYPES = Object.freeze([
  "data_error", "missing", "boundary", "attribute", "feature", "other",
]);
export const FEEDBACK_LEVELS = Object.freeze(["adm0", "adm1", "adm2"]);
export const FEEDBACK_REVIEW_STATUSES = Object.freeze([
  "new", "triaged", "accepted", "rejected", "spam", "duplicate",
]);

export const FEEDBACK_MAX_DESCRIPTION_CHARS = 5000;
export const FEEDBACK_MAX_COUNTRY_CHARS = 100;
export const FEEDBACK_MAX_EMAIL_LEN = 254;
export const FEEDBACK_MAX_REVIEW_NOTE_CHARS = 2000;
export const FEEDBACK_DEFAULT_REPORT_LIMIT = 20;
export const FEEDBACK_MAX_REPORT_LIMIT = 100;

// Total capacity and anti-abuse bounds (all requests share the same D1).
export const FEEDBACK_TOTAL_STORAGE_BYTES = 128 * 1024 * 1024;
export const FEEDBACK_MAX_PENDING_UPLOADS = 200;
export const FEEDBACK_MAX_PENDING_PER_CLIENT = 10;

export const FEEDBACK_LIMITS = Object.freeze({
  max_files: FEEDBACK_MAX_FILES,
  max_file_bytes: FEEDBACK_MAX_FILE_BYTES,
  max_total_bytes: FEEDBACK_MAX_TOTAL_BYTES,
  chunk_size: FEEDBACK_CHUNK_BYTES,
  max_chunks_per_file: Math.ceil(FEEDBACK_MAX_FILE_BYTES / FEEDBACK_CHUNK_BYTES),
  max_description_chars: FEEDBACK_MAX_DESCRIPTION_CHARS,
  upload_ttl_seconds: FEEDBACK_UPLOAD_TTL_SECONDS,
});

const SUBMIT_ALLOWED_FIELDS = Object.freeze(new Set([
  "feedback_type", "description", "iso3", "country", "level", "year",
  "source_url", "contact_email", "consent", "attachments", "website", "company",
]));
const UPLOAD_INIT_ALLOWED_FIELDS = Object.freeze(new Set([
  "filename", "content_type", "size_bytes", "sha256",
]));
const ATTACHMENT_REF_FIELDS = Object.freeze(new Set(["upload_id", "upload_token"]));
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/;
const DIGITS_RE = /^[0-9]+$/;
const ISO_SECONDS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

const RATE_LIMITS = Object.freeze({
  submit: { windowSeconds: 600, limit: 5 },
  submitDay: { windowSeconds: 86400, limit: 30 },
  uploadInit: { windowSeconds: 3600, limit: 20 },
  chunkRequest: { windowSeconds: 3600, limit: 300 },
  chunkBytes: { windowSeconds: 3600, limit: 64 * 1024 * 1024 },
  uploadComplete: { windowSeconds: 3600, limit: 120 },
  receiptLookup: { windowSeconds: 3600, limit: 60 },
  attachmentDownload: { windowSeconds: 3600, limit: 120 },
  reviewer: { windowSeconds: 3600, limit: 300 },
});

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

function envFlag(env, names) {
  for (const name of names) {
    const raw = env && env[name];
    if (raw === undefined || raw === null) continue;
    const v = String(raw).trim().toLowerCase();
    if (v === "1" || v === "true" || v === "yes" || v === "on") return true;
  }
  return false;
}

function methodNotAllowed(allow) {
  return new ApiError(405, "method_not_allowed", "Method not allowed for this endpoint.", null, { Allow: allow });
}

function routeNotFound() {
  return new ApiError(404, "not_found", "API endpoint not found.");
}

function unknownFields(keys, context = "") {
  if (!keys.length) return null;
  const prefix = context ? `Unknown field(s) in ${context}` : "Unknown field(s)";
  return new ApiError(400, "unknown_field", `${prefix}: ${keys.sort().join(", ")}`);
}

function normalizeOptionalText(raw, field, maxChars) {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string") {
    throw new ApiError(400, `invalid_${field}`, `${field} must be a string.`);
  }
  const value = raw.normalize("NFC").trim();
  if (!value) return null;
  if (codePointLength(value) > maxChars) {
    throw new ApiError(400, `invalid_${field}`, `${field} must be at most ${maxChars} characters.`);
  }
  if (hasForbiddenControl(value, true)) {
    throw new ApiError(400, `invalid_${field}`, `${field} contains control characters.`);
  }
  return value;
}

function parseReportQuery(url) {
  const params = url.searchParams;
  const single = (name) => {
    const values = params.getAll(name);
    if (values.length > 1) {
      throw new ApiError(400, "invalid_query", `Duplicate query parameter: ${name}`);
    }
    return values.length ? values[0] : null;
  };
  const statusRaw = single("status");
  let status = null;
  if (statusRaw !== null && statusRaw !== "") {
    if (!FEEDBACK_REVIEW_STATUSES.includes(statusRaw)) {
      throw new ApiError(400, "invalid_status", `status must be one of [${FEEDBACK_REVIEW_STATUSES.join(", ")}].`);
    }
    status = statusRaw;
  }
  const limitRaw = single("limit");
  let limit = FEEDBACK_DEFAULT_REPORT_LIMIT;
  if (limitRaw !== null && limitRaw !== "") {
    if (!DIGITS_RE.test(limitRaw) || limitRaw.length > 4) {
      throw new ApiError(400, "invalid_limit", "limit must be an integer between 1 and 100.");
    }
    limit = Number(limitRaw);
    if (limit < 1 || limit > FEEDBACK_MAX_REPORT_LIMIT) {
      throw new ApiError(400, "invalid_limit", "limit must be an integer between 1 and 100.");
    }
  }
  const beforeRaw = single("before");
  let before = null;
  if (beforeRaw !== null && beforeRaw !== "") {
    if (!ISO_SECONDS_RE.test(beforeRaw)) {
      throw new ApiError(400, "invalid_query", "before must be an ISO UTC timestamp like 2026-12-17T12:00:00Z.");
    }
    before = beforeRaw;
  }
  return { status, limit, before };
}

// Read a raw request body with a hard byte cap. Used for binary chunk uploads.
async function readRawBodyLimited(request, maxBytes, exactBytes = null) {
  if (!request.body) {
    if (exactBytes !== null && exactBytes !== 0) {
      throw new ApiError(400, "invalid_chunk_size", `Chunk body must be exactly ${exactBytes} bytes.`);
    }
    return new Uint8Array(0);
  }
  let reader;
  try {
    reader = request.body.getReader();
  } catch {
    throw new ApiError(400, "invalid_request", "Could not read request body.");
  }
  const chunks = [];
  let total = 0;
  while (true) {
    let step;
    try {
      step = await reader.read();
    } catch {
      throw new ApiError(400, "invalid_request", "Could not read request body.");
    }
    if (step.done) break;
    const value = step.value;
    if (!value || value.byteLength === 0) continue;
    total += value.byteLength;
    const cap = exactBytes === null ? maxBytes : Math.min(maxBytes, Math.max(exactBytes, 0));
    if (total > cap) {
      try { await reader.cancel(); } catch { /* ignore */ }
      if (exactBytes !== null) {
        throw new ApiError(400, "invalid_chunk_size", `Chunk body must be exactly ${exactBytes} bytes.`);
      }
      throw new ApiError(413, "payload_too_large", `Request body exceeds ${cap} bytes.`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of chunks) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  if (exactBytes !== null && out.byteLength !== exactBytes) {
    throw new ApiError(400, "invalid_chunk_size", `Chunk body must be exactly ${exactBytes} bytes.`);
  }
  return out;
}

async function readOctetStreamBody(request, expectedBytes) {
  const contentType = request.headers.get("content-type") || "";
  const mediaType = contentType.split(";", 1)[0].trim().toLowerCase();
  if (mediaType !== "application/octet-stream") {
    throw new ApiError(415, "unsupported_media_type", "Content-Type must be application/octet-stream.");
  }
  const clHeader = request.headers.get("content-length");
  if (clHeader !== null) {
    const trimmed = clHeader.trim();
    if (!DIGITS_RE.test(trimmed) || trimmed.length > 12) {
      throw new ApiError(400, "invalid_request", "Content-Length is invalid.");
    }
    const declared = Number(trimmed);
    if (declared > expectedBytes) {
      throw new ApiError(400, "invalid_chunk_size", `Chunk body must be exactly ${expectedBytes} bytes.`);
    }
  }
  return readRawBodyLimited(request, expectedBytes, expectedBytes);
}

function parseRoute(subpath) {
  if (subpath === "" || subpath === "/") return { name: "submit", allow: ["POST"] };
  if (subpath === "/status") return { name: "status", allow: ["GET"] };
  if (subpath === "/uploads") return { name: "upload_init", allow: ["POST"] };
  let m = subpath.match(/^\/uploads\/([^/]+)\/chunks\/([^/]+)$/);
  if (m) return { name: "upload_chunk", uploadId: m[1], indexRaw: m[2], allow: ["POST"] };
  m = subpath.match(/^\/uploads\/([^/]+)\/complete$/);
  if (m) return { name: "upload_complete", uploadId: m[1], allow: ["POST"] };
  m = subpath.match(/^\/uploads\/([^/]+)\/abort$/);
  if (m) return { name: "upload_abort", uploadId: m[1], allow: ["POST"] };
  m = subpath.match(/^\/uploads\/([^/]+)$/);
  if (m) return { name: "upload_status", uploadId: m[1], allow: ["GET"] };
  m = subpath.match(/^\/receipts\/([^/]+)$/);
  if (m) return { name: "receipt", receiptId: m[1], allow: ["GET"] };
  if (subpath === "/reports") return { name: "report_list", allow: ["GET"] };
  m = subpath.match(/^\/reports\/([^/]+)\/review$/);
  if (m) return { name: "report_review", receiptId: m[1], allow: ["POST"] };
  m = subpath.match(/^\/reports\/([^/]+)$/);
  if (m) return { name: "report_detail", receiptId: m[1], allow: ["GET"] };
  m = subpath.match(/^\/attachments\/([^/]+)\/download$/);
  if (m) return { name: "download", attachmentId: m[1], allow: ["GET"] };
  return null;
}

export class FeedbackService {
  constructor({ env, request, nowMs = null }) {
    this.env = env || {};
    this.request = request || null;
    this.nowMs = typeof nowMs === "function" ? nowMs : (typeof nowMs === "number" ? () => nowMs : () => Date.now());
    this._schemaReady = false;
  }

  now() {
    return this.nowMs();
  }

  db() {
    return requireDb(this.env);
  }

  // Shared fixed incremental initializer (CREATE ... IF NOT EXISTS stage 3 only).
  // Called only from validated, authorized normal write paths; never from GET
  // status/receipt/download or error/unauthorized paths.
  async ensureSchema() {
    if (this._schemaReady) return;
    try {
      await ensureCommunitySchema(this.env, 3);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw storageUnavailable();
    }
    this._schemaReady = true;
  }

  async assertNotFrozen(db) {
    if (envFlag(this.env, ["COMMUNITY_FREEZE", "RDB_COMMUNITY_FREEZE"])) {
      throw new ApiError(
        403,
        "service_frozen",
        "The community service is frozen; feedback submissions are disabled.",
        { reason: "service_frozen" }
      );
    }
    const row = await d1First(db, "SELECT value FROM meta WHERE key = 'frozen'", []);
    if (row) {
      const v = String(row.value).trim().toLowerCase();
      if (v === "1" || v === "true" || v === "yes" || v === "on") {
        throw new ApiError(
          403,
          "service_frozen",
          "The community service is frozen; feedback submissions are disabled.",
          { reason: "service_frozen" }
        );
      }
    }
  }

  // ---- session / reviewer authorization --------------------------------
  async getSession() {
    if (!this.request) return null;
    const token = parseCookieHeader(this.request.headers.get("cookie"), SESSION_COOKIE);
    if (!token || typeof token !== "string" || token.length > SESSION_TOKEN_MAX_LEN) return null;
    let tokenHash;
    try {
      tokenHash = await sha256Hex(token);
    } catch {
      return null;
    }
    const now = isoNow(this.now());
    const row = await d1First(
      this.db(),
      "SELECT s.expires_at, u.id AS user_id, u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?",
      [tokenHash]
    );
    if (!row) return null;
    if (String(row.expires_at) <= now) return null;
    return {
      user_id: Number(row.user_id),
      username: String(row.username),
      token_hash: tokenHash,
    };
  }

  async safeSession() {
    try {
      return await this.getSession();
    } catch {
      return null;
    }
  }

  async isReviewer(sess, options = {}) {
    if (!sess) return false;
    let db;
    try {
      db = this.db();
    } catch (err) {
      if (options.soft) return false;
      if (err instanceof ApiError) throw err;
      throw storageUnavailable();
    }
    try {
      // Use the raw D1 statement here so a missing feedback_admins table (an
      // old 0001-only DB, or a DB that has not run the stage-3 write init yet)
      // can be distinguished from a real storage outage. GET must not init.
      const row = await db
        .prepare("SELECT 1 AS ok FROM feedback_admins WHERE user_id = ? LIMIT 1")
        .bind(sess.user_id)
        .first();
      return !!(row && (row.ok === 1 || row.ok === true));
    } catch (err) {
      const text = d1ErrorText(err);
      if (/no such table/i.test(text)) {
        // Uninitialized feedback schema: authenticated non-reviewer => 403
        // maintainer_required (never 503, never DDL on GET).
        return false;
      }
      if (options.soft) return false;
      if (err instanceof ApiError) throw err;
      throw storageUnavailable();
    }
  }

  async requireReviewer(sess) {
    if (!sess) {
      throw new ApiError(401, "auth_required", "You must be logged in to access feedback reports.");
    }
    if (!(await this.isReviewer(sess))) {
      throw new ApiError(403, "maintainer_required", "Reviewer access is required.");
    }
    return sess;
  }

  // ---- rate limits / client hash ---------------------------------------
  // Keyed HMAC-SHA256 via the shared privateRateDigest helper with an
  // independent feedback namespace (no public/default salt). Only called from
  // validated write paths (never GET), so its internal private meta secret
  // initialization cannot run on reads.
  async clientHash() {
    const header = this.request ? (this.request.headers.get("cf-connecting-ip") || "") : "";
    const ip = String(header).trim().slice(0, 128) || "unknown";
    try {
      return await privateRateDigest(this.env, "feedback:client-ip", ip);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw storageUnavailable();
    }
  }

  async consumeQuota(name, windowSeconds, amount, limit) {
    const db = this.db();
    const nowMs = this.now();
    const nowSec = Math.floor(nowMs / 1000);
    const windowStart = nowSec - (nowSec % windowSeconds);
    const bucket = `${name}:${await this.clientHash()}:${windowStart}`;
    const nowIso = isoNow(nowMs);
    try {
      await d1Run(
        db,
        "INSERT INTO feedback_rate_limits(bucket, window_start, count, updated_at) VALUES (?,?,?,?) ON CONFLICT(bucket) DO UPDATE SET count = feedback_rate_limits.count + excluded.count, updated_at = excluded.updated_at",
        [bucket, windowStart, amount, nowIso]
      );
      const row = await d1First(db, "SELECT count FROM feedback_rate_limits WHERE bucket = ?", [bucket]);
      const count = Number(row ? row.count : 0);
      if (!Number.isFinite(count) || count > limit) {
        const retryAfter = Math.max(1, windowStart + windowSeconds - nowSec);
        throw new ApiError(
          429,
          "rate_limited",
          "Too many requests. Please try again later.",
          { retry_after: retryAfter },
          { "Retry-After": String(retryAfter) }
        );
      }
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw storageUnavailable();
    }
  }

  // ---- upload helpers ---------------------------------------------------
  async loadUploadForToken(uploadId, tokenRaw) {
    if (typeof uploadId !== "string" || !UPLOAD_ID_RE.test(uploadId)) {
      throw new ApiError(400, "invalid_upload_id", "upload_id has an invalid format.");
    }
    const token = typeof tokenRaw === "string" ? tokenRaw.trim() : "";
    if (!token) {
      throw new ApiError(401, "upload_token_required", "X-Upload-Token header is required.");
    }
    if (token.length > 256) {
      throw new ApiError(403, "upload_token_invalid", "Upload token is invalid.");
    }
    const db = this.db();
    const row = await d1First(
      db,
      "SELECT upload_id, token_hash, filename, content_type, extension, size_bytes, sha256, chunk_size, chunk_count, status, user_id, report_id, created_at, updated_at, completed_at, attached_at, expires_at FROM feedback_uploads WHERE upload_id = ?",
      [uploadId]
    );
    if (!row) {
      throw new ApiError(404, "upload_not_found", "Upload not found or expired.");
    }
    const tokenHash = await sha256Hex(token);
    if (!timingSafeEqualStrings(tokenHash, String(row.token_hash))) {
      throw new ApiError(403, "upload_token_invalid", "Upload token is invalid.");
    }
    return row;
  }

  assertUploadNotExpired(row) {
    if (row.status === "attached") return;
    if (row.expires_at && String(row.expires_at) <= isoNow(this.now())) {
      throw new ApiError(410, "upload_expired", "This upload has expired; start a new upload and retry.");
    }
  }

  async cleanupExpiredUploads(db) {
    // Bounded set-based cleanup on normal write paths (3 statements total,
    // never a per-row loop, keeps D1 queries per invocation under 50):
    // - delete at most 50 expired, never-attached pending upload rows;
    // - delete orphan chunks only (attached uploads + their chunks are kept);
    // - delete at most 100 old rate-limit buckets (2-day cutoff preserves all
    //   active 10min/24h windows), leaving reports/idempotency/attachments.
    const nowMs = this.now();
    const now = isoNow(nowMs);
    const oldWindowCutoffSec = Math.floor(nowMs / 1000) - 2 * 86400;
    try {
      await db.batch([
        bindStatement(
          db,
          `DELETE FROM feedback_uploads WHERE upload_id IN (
             SELECT upload_id FROM feedback_uploads
             WHERE status IN ('init','uploading','ready')
               AND expires_at IS NOT NULL AND expires_at <= ?
             ORDER BY expires_at ASC LIMIT 50
           )`,
          [now]
        ),
        bindStatement(
          db,
          `DELETE FROM feedback_upload_chunks WHERE rowid IN (
             SELECT c.rowid FROM feedback_upload_chunks c
             WHERE NOT EXISTS (
               SELECT 1 FROM feedback_uploads u WHERE u.upload_id = c.upload_id
             )
             ORDER BY c.rowid ASC LIMIT 100
           )`,
          []
        ),
        bindStatement(
          db,
          `DELETE FROM feedback_rate_limits WHERE bucket IN (
             SELECT bucket FROM feedback_rate_limits
             WHERE window_start < ?
             ORDER BY window_start ASC LIMIT 100
           )`,
          [oldWindowCutoffSec]
        ),
      ]);
    } catch {
      // best-effort cleanup; request is unaffected
    }
  }

  // ---- status -----------------------------------------------------------
  async statusPayload() {
    let bindingOk = false;
    let baseOk = false;
    let initialized = false;
    let metaFrozen = false;
    let sess = null;
    const db = this.env && this.env.COMMUNITY_DB;
    if (db && typeof db.prepare === "function") bindingOk = true;

    if (bindingOk) {
      try {
        const rows = await d1All(db, "SELECT key, value FROM meta WHERE key IN ('schema_version','frozen')", []);
        let schemaOne = false;
        for (const row of rows) {
          if (row.key === "schema_version" && String(row.value).trim() === "1") schemaOne = true;
          if (row.key === "frozen") {
            const v = String(row.value).trim().toLowerCase();
            metaFrozen = v === "1" || v === "true" || v === "yes" || v === "on";
          }
        }
        baseOk = schemaOne;
      } catch {
        baseOk = false;
      }
      if (baseOk) {
        sess = await this.safeSession();
        try {
          await d1First(db, "SELECT 1 AS ok FROM feedback_uploads WHERE 0", []);
          await d1First(db, "SELECT 1 AS ok FROM feedback_reports WHERE 0", []);
          await d1First(db, "SELECT 1 AS ok FROM feedback_admins WHERE 0", []);
          initialized = true;
        } catch {
          initialized = false;
        }
      }
    }

    const envFrozen = envFlag(this.env, ["COMMUNITY_FREEZE", "RDB_COMMUNITY_FREEZE"]);
    const frozen = envFrozen || metaFrozen;
    const available = bindingOk && baseOk && !frozen;
    let canReview = false;
    if (available && initialized && sess) {
      canReview = await this.isReviewer(sess, { soft: true });
    }
    return {
      status: 200,
      body: {
        available,
        initialized,
        authenticated: !!sess,
        username: sess ? sess.username : null,
        can_review: canReview,
        limits: { ...FEEDBACK_LIMITS },
        allowed_extensions: [...FEEDBACK_ALLOWED_EXTENSIONS],
        types: [...FEEDBACK_TYPES],
        levels: [...FEEDBACK_LEVELS],
      },
    };
  }

  // ---- upload init ------------------------------------------------------
  async initUpload(request) {
    const body = await readJsonBody(request, { maxBytes: FEEDBACK_MAX_JSON_BYTES });
    const unknown = Object.keys(body).filter((k) => !UPLOAD_INIT_ALLOWED_FIELDS.has(k));
    if (unknown.length) throw unknownFields(unknown);
    for (const field of ["filename", "size_bytes"]) {
      if (!hasOwn(body, field)) {
        throw new ApiError(400, "missing_field", `Missing required field(s): ${field}`);
      }
    }
    const meta = validateFilename(body.filename);
    const sizeBytes = validateSizeBytes(body.size_bytes);
    const contentType = validateDeclaredContentType(body.content_type, meta.extension, meta.contentType);
    const sha256 = validateOptionalSha256(body.sha256);
    const chunkCount = Math.ceil(sizeBytes / FEEDBACK_CHUNK_BYTES);
    const sess = await this.getSession();
    const db = this.db();
    await this.assertNotFrozen(db);
    await this.ensureSchema();
    await this.consumeQuota("upload_init", RATE_LIMITS.uploadInit.windowSeconds, 1, RATE_LIMITS.uploadInit.limit);
    await this.cleanupExpiredUploads(db);

    const uploadId = `up_${randomHex(12)}`;
    const token = randomToken(32);
    const tokenHash = await sha256Hex(token);
    const clientHash = await this.clientHash();
    const nowMs = this.now();
    const now = isoNow(nowMs);
    const expiresAt = isoAfter(FEEDBACK_UPLOAD_TTL_SECONDS, nowMs);

    let result;
    try {
      result = await d1Run(
        db,
        `INSERT INTO feedback_uploads(
           upload_id, token_hash, filename, content_type, extension, size_bytes, sha256,
           chunk_size, chunk_count, status, client_hash, user_id, report_id,
           created_at, updated_at, completed_at, attached_at, expires_at
         )
         SELECT ?,?,?,?,?,?,?,?,?,'init',?,?,NULL,?,?,NULL,NULL,?
         WHERE (SELECT COALESCE(SUM(size_bytes), 0) FROM feedback_uploads
                WHERE status IN ('init','uploading','ready','attached')) + ? <= ?
           AND (SELECT COUNT(*) FROM feedback_uploads
                WHERE status IN ('init','uploading','ready')) < ?
           AND (SELECT COUNT(*) FROM feedback_uploads
                WHERE client_hash = ? AND status IN ('init','uploading','ready')) < ?`,
        [
          uploadId, tokenHash, meta.filename, contentType, meta.extension, sizeBytes, sha256,
          FEEDBACK_CHUNK_BYTES, chunkCount, clientHash, sess ? sess.user_id : null,
          now, now, expiresAt,
          sizeBytes, FEEDBACK_TOTAL_STORAGE_BYTES,
          FEEDBACK_MAX_PENDING_UPLOADS,
          clientHash, FEEDBACK_MAX_PENDING_PER_CLIENT,
        ]
      );
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw storageUnavailable();
    }
    const changes = Number(result && result.meta ? result.meta.changes : 0);
    if (changes !== 1) {
      throw new ApiError(
        429,
        "capacity_reached",
        "Feedback upload storage is temporarily full. Please try again later.",
        { retry_after: 3600 },
        { "Retry-After": "3600" }
      );
    }
    return {
      status: 201,
      body: {
        upload_id: uploadId,
        upload_token: token,
        chunk_size: FEEDBACK_CHUNK_BYTES,
        chunk_count: chunkCount,
        status: "init",
        expires_at: expiresAt,
      },
    };
  }

  // ---- upload chunk -----------------------------------------------------
  async uploadChunk(request, uploadId, indexRaw) {
    if (typeof indexRaw !== "string" || !DIGITS_RE.test(indexRaw) || indexRaw.length > 4) {
      throw new ApiError(400, "invalid_chunk_index", "chunk index must be a non-negative integer.");
    }
    const index = Number(indexRaw);
    const tokenHeader = request.headers.get("x-upload-token");
    const db = this.db();
    await this.assertNotFrozen(db);
    const row = await this.loadUploadForToken(uploadId, tokenHeader);
    // An existing upload row proves stage 3 already exists; do not re-run DDL
    // from chunk/complete/abort requests (saves D1 query budget).
    await this.consumeQuota("chunk_request", RATE_LIMITS.chunkRequest.windowSeconds, 1, RATE_LIMITS.chunkRequest.limit);
    if (row.status === "attached") {
      throw new ApiError(409, "upload_already_attached", "This upload is already attached to a submission.");
    }
    this.assertUploadNotExpired(row);
    if (row.status === "ready") {
      throw new ApiError(409, "upload_already_completed", "This upload is already finalized.");
    }
    if (row.status !== "init" && row.status !== "uploading") {
      throw new ApiError(409, "invalid_upload_state", "This upload is not accepting chunks.");
    }
    const chunkCount = Number(row.chunk_count);
    if (!Number.isInteger(index) || index < 0 || index >= chunkCount) {
      throw new ApiError(400, "invalid_chunk_index", `chunk index must be between 0 and ${chunkCount - 1}.`);
    }
    const expectedBytes = expectedChunkSize(
      Number(row.size_bytes), Number(row.chunk_size), chunkCount, index
    );
    const bytes = await readOctetStreamBody(request, expectedBytes);
    await this.consumeQuota(
      "chunk_bytes", RATE_LIMITS.chunkBytes.windowSeconds,
      bytes.byteLength, RATE_LIMITS.chunkBytes.limit
    );
    const chunkSha = await sha256HexBytes(bytes);
    const declaredSha = validateChunkSha256Header(request.headers.get("x-chunk-sha256"));
    if (declaredSha !== null && declaredSha !== chunkSha) {
      throw new ApiError(422, "checksum_mismatch", "Chunk SHA-256 does not match X-Chunk-SHA256.");
    }
    const now = isoNow(this.now());
    try {
      await db.batch([
        bindStatement(
          db,
          `INSERT INTO feedback_upload_chunks(upload_id, chunk_index, size_bytes, sha256, blob_data, created_at)
           VALUES (?,?,?,?,?,?)
           ON CONFLICT(upload_id, chunk_index) DO UPDATE SET
             size_bytes = excluded.size_bytes,
             sha256 = excluded.sha256,
             blob_data = excluded.blob_data,
             created_at = excluded.created_at`,
          [uploadId, index, bytes.byteLength, chunkSha, bytes, now]
        ),
        bindStatement(
          db,
          "UPDATE feedback_uploads SET status = 'uploading', updated_at = ? WHERE upload_id = ? AND status IN ('init','uploading')",
          [now, uploadId]
        ),
      ]);
    } catch (err) {
      const text = d1ErrorText(err);
      if (/upload is not accepting chunks/i.test(text)) {
        throw new ApiError(409, "upload_already_completed", "This upload is no longer accepting chunks.");
      }
      if (err instanceof ApiError) throw err;
      throw storageUnavailable();
    }
    const countRow = await d1First(
      db,
      "SELECT COUNT(*) AS n FROM feedback_upload_chunks WHERE upload_id = ?",
      [uploadId]
    );
    return {
      status: 200,
      body: {
        upload_id: uploadId,
        index,
        received_chunks: Number(countRow ? countRow.n : 0),
        chunk_count: chunkCount,
        status: "uploading",
      },
    };
  }

  // ---- upload status ----------------------------------------------------
  async uploadStatus(request, uploadId) {
    const row = await this.loadUploadForToken(uploadId, request.headers.get("x-upload-token"));
    this.assertUploadNotExpired(row);
    const db = this.db();
    const chunks = await d1All(
      db,
      "SELECT chunk_index FROM feedback_upload_chunks WHERE upload_id = ? ORDER BY chunk_index ASC",
      [uploadId]
    );
    return {
      status: 200,
      body: {
        upload_id: row.upload_id,
        filename: row.filename,
        content_type: row.content_type,
        size_bytes: Number(row.size_bytes),
        sha256: row.sha256 ?? null,
        chunk_size: Number(row.chunk_size),
        chunk_count: Number(row.chunk_count),
        received_chunks: chunks.length,
        received_indexes: chunks.map((c) => Number(c.chunk_index)),
        status: row.status,
        expires_at: row.expires_at ?? null,
      },
    };
  }

  // ---- upload complete --------------------------------------------------
  async completeUpload(request, uploadId) {
    const row = await this.loadUploadForToken(uploadId, request.headers.get("x-upload-token"));
    const db = this.db();
    await this.assertNotFrozen(db);
    await this.consumeQuota("upload_complete", RATE_LIMITS.uploadComplete.windowSeconds, 1, RATE_LIMITS.uploadComplete.limit);
    if (row.status === "attached") {
      throw new ApiError(409, "upload_already_attached", "This upload is already attached to a submission.");
    }
    this.assertUploadNotExpired(row);
    const body = await readJsonBody(request, { allowEmpty: true, maxBytes: 16 * 1024 });
    const unknown = Object.keys(body);
    if (unknown.length) throw unknownFields(unknown);
    if (row.status === "ready") {
      return {
        status: 200,
        body: {
          upload_id: row.upload_id,
          status: "ready",
          filename: row.filename,
          content_type: row.content_type,
          size_bytes: Number(row.size_bytes),
          sha256: row.sha256,
          expires_at: row.expires_at ?? null,
        },
      };
    }
    if (row.status !== "init" && row.status !== "uploading") {
      throw new ApiError(409, "invalid_upload_state", "This upload cannot be finalized.");
    }
    // Load only chunk metadata first, then one 512 KiB BLOB at a time into the
    // preallocated output buffer. Peak memory stays near max-file + one chunk
    // (<= 4 MiB + 512 KiB) instead of materializing every row twice.
    const chunkMeta = await d1All(
      db,
      "SELECT chunk_index, size_bytes, sha256 FROM feedback_upload_chunks WHERE upload_id = ? ORDER BY chunk_index ASC",
      [uploadId]
    );
    if (chunkMeta.length !== Number(row.chunk_count)) {
      throw new ApiError(
        409,
        "upload_incomplete",
        `Upload is incomplete: received ${chunkMeta.length} of ${row.chunk_count} chunks.`,
        { received_chunks: chunkMeta.length, chunk_count: Number(row.chunk_count) }
      );
    }
    const fileSize = Number(row.size_bytes);
    const allBytes = new Uint8Array(fileSize);
    let writeOffset = 0;
    for (let i = 0; i < chunkMeta.length; i += 1) {
      const chunk = chunkMeta[i];
      if (Number(chunk.chunk_index) !== i) {
        throw new ApiError(409, "upload_incomplete", "Upload chunks are not contiguous.");
      }
      const expected = expectedChunkSize(
        fileSize, Number(row.chunk_size), Number(row.chunk_count), i
      );
      if (Number(chunk.size_bytes) !== expected) {
        throw new ApiError(422, "checksum_mismatch", "Stored chunk size mismatch; re-upload the affected chunk.");
      }
      const blobRow = await d1First(
        db,
        "SELECT blob_data FROM feedback_upload_chunks WHERE upload_id = ? AND chunk_index = ?",
        [uploadId, i]
      );
      if (!blobRow) {
        throw new ApiError(409, "upload_incomplete", "Upload chunk disappeared; re-upload the affected chunk.");
      }
      let bytes;
      try {
        bytes = toUint8Array(blobRow.blob_data);
      } catch {
        throw new ApiError(422, "checksum_mismatch", "Stored chunk data is unreadable; re-upload it.");
      }
      if (bytes.byteLength !== expected) {
        throw new ApiError(422, "checksum_mismatch", "Stored chunk size mismatch; re-upload the affected chunk.");
      }
      const chunkSha = await sha256HexBytes(bytes);
      if (chunkSha !== String(chunk.sha256)) {
        throw new ApiError(422, "checksum_mismatch", "Stored chunk checksum mismatch; re-upload the affected chunk.");
      }
      allBytes.set(bytes, writeOffset);
      writeOffset += bytes.byteLength;
      bytes = null;
    }
    if (writeOffset !== fileSize) {
      throw new ApiError(422, "checksum_mismatch", "Assembled file size does not match the declared size.");
    }
    const fullSha = await sha256HexBytes(allBytes);
    if (row.sha256 && String(row.sha256).toLowerCase() !== fullSha) {
      throw new ApiError(422, "checksum_mismatch", "Whole-file SHA-256 does not match the declared sha256.");
    }
    validateFileContent(row.extension, allBytes);

    const now = isoNow(this.now());
    let updateResult;
    try {
      updateResult = await d1Run(
        db,
        "UPDATE feedback_uploads SET status = 'ready', sha256 = ?, completed_at = ?, updated_at = ? WHERE upload_id = ? AND status IN ('init','uploading')",
        [fullSha, now, now, uploadId]
      );
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw storageUnavailable();
    }
    const changes = Number(updateResult && updateResult.meta ? updateResult.meta.changes : 0);
    if (changes !== 1) {
      const fresh = await d1First(db, "SELECT status FROM feedback_uploads WHERE upload_id = ?", [uploadId]);
      if (fresh && fresh.status === "ready") {
        return {
          status: 200,
          body: {
            upload_id: uploadId, status: "ready", filename: row.filename,
            content_type: row.content_type, size_bytes: Number(row.size_bytes),
            sha256: fullSha, expires_at: row.expires_at ?? null,
          },
        };
      }
      if (fresh && fresh.status === "attached") {
        throw new ApiError(409, "upload_already_attached", "This upload is already attached to a submission.");
      }
      throw new ApiError(409, "invalid_upload_state", "This upload could not be finalized; retry.");
    }
    return {
      status: 200,
      body: {
        upload_id: uploadId,
        status: "ready",
        filename: row.filename,
        content_type: row.content_type,
        size_bytes: Number(row.size_bytes),
        sha256: fullSha,
        expires_at: row.expires_at ?? null,
      },
    };
  }

  // ---- upload abort -----------------------------------------------------
  async abortUpload(request, uploadId) {
    const row = await this.loadUploadForToken(uploadId, request.headers.get("x-upload-token"));
    const db = this.db();
    await this.assertNotFrozen(db);
    if (row.status === "attached") {
      throw new ApiError(409, "upload_already_attached", "This upload is already attached to a submission.");
    }
    const body = await readJsonBody(request, { allowEmpty: true, maxBytes: 16 * 1024 });
    const unknown = Object.keys(body);
    if (unknown.length) throw unknownFields(unknown);
    let results;
    try {
      results = await db.batch([
        bindStatement(db, "DELETE FROM feedback_uploads WHERE upload_id = ? AND status != 'attached'", [uploadId]),
        bindStatement(
          db,
          "DELETE FROM feedback_upload_chunks WHERE upload_id = ? AND NOT EXISTS (SELECT 1 FROM feedback_uploads WHERE upload_id = ?)",
          [uploadId, uploadId]
        ),
      ]);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw storageUnavailable();
    }
    const deleted = Number(results && results[0] && results[0].meta ? results[0].meta.changes : 0);
    if (deleted !== 1) {
      const fresh = await d1First(db, "SELECT status FROM feedback_uploads WHERE upload_id = ?", [uploadId]);
      if (fresh && fresh.status === "attached") {
        throw new ApiError(409, "upload_already_attached", "This upload is already attached to a submission.");
      }
      throw new ApiError(409, "invalid_upload_state", "This upload could not be aborted; retry.");
    }
    return { status: 200, body: { upload_id: uploadId, status: "aborted" } };
  }

  // ---- submission -------------------------------------------------------
  validateSubmissionBody(body) {
    const unknown = Object.keys(body).filter((k) => !SUBMIT_ALLOWED_FIELDS.has(k));
    if (unknown.length) throw unknownFields(unknown);
    if (!hasOwn(body, "feedback_type")) {
      throw new ApiError(400, "missing_field", "Missing required field(s): feedback_type");
    }
    const feedbackType = body.feedback_type;
    if (typeof feedbackType !== "string" || !FEEDBACK_TYPES.includes(feedbackType)) {
      throw new ApiError(400, "invalid_feedback_type", `feedback_type must be one of [${FEEDBACK_TYPES.join(", ")}].`);
    }
    let description = "";
    if (hasOwn(body, "description") && body.description !== null && body.description !== undefined) {
      if (typeof body.description !== "string") {
        throw new ApiError(400, "invalid_description", "description must be a string.");
      }
      description = body.description.normalize("NFC").trim();
      if (codePointLength(description) > FEEDBACK_MAX_DESCRIPTION_CHARS) {
        throw new ApiError(400, "invalid_description", `description must be at most ${FEEDBACK_MAX_DESCRIPTION_CHARS} characters.`);
      }
      if (hasForbiddenControl(description, true)) {
        throw new ApiError(400, "invalid_description", "description contains control characters.");
      }
    }
    const country = normalizeOptionalText(body.country, "country", FEEDBACK_MAX_COUNTRY_CHARS);

    let iso3 = null;
    if (body.iso3 !== null && body.iso3 !== undefined && body.iso3 !== "") {
      if (typeof body.iso3 !== "string") {
        throw new ApiError(400, "invalid_iso3", "iso3 must be a string.");
      }
      iso3 = body.iso3.trim();
      if (!/^[A-Z]{3}$/.test(iso3)) {
        throw new ApiError(400, "invalid_iso3", "iso3 must be exactly 3 uppercase ASCII letters.");
      }
    }

    let level = null;
    if (body.level !== null && body.level !== undefined && body.level !== "") {
      if (typeof body.level !== "string") {
        throw new ApiError(400, "invalid_level", "level must be one of [adm0, adm1, adm2].");
      }
      const candidate = body.level.trim().toLowerCase();
      if (!FEEDBACK_LEVELS.includes(candidate)) {
        throw new ApiError(400, "invalid_level", "level must be one of [adm0, adm1, adm2].");
      }
      level = candidate;
    }

    let year = null;
    if (body.year !== null && body.year !== undefined && body.year !== "") {
      if (typeof body.year !== "number" || !Number.isInteger(body.year) || !Number.isFinite(body.year)) {
        throw new ApiError(400, "invalid_year", "year must be an integer between 1900 and 2100.");
      }
      if (body.year < 1900 || body.year > 2100) {
        throw new ApiError(400, "invalid_year", "year must be an integer between 1900 and 2100.");
      }
      year = body.year;
    }

    let sourceUrl = null;
    if (body.source_url !== null && body.source_url !== undefined && body.source_url !== "") {
      sourceUrl = validateSourceUrl(body.source_url);
    }

    let contactEmail = null;
    if (body.contact_email !== null && body.contact_email !== undefined && body.contact_email !== "") {
      if (typeof body.contact_email !== "string") {
        throw new ApiError(400, "invalid_email", "contact_email must be a string.");
      }
      const email = body.contact_email.trim();
      if (!email || email.length > FEEDBACK_MAX_EMAIL_LEN || !EMAIL_RE.test(email) || hasForbiddenControl(email)) {
        throw new ApiError(400, "invalid_email", `contact_email must be a valid email address of at most ${FEEDBACK_MAX_EMAIL_LEN} characters.`);
      }
      contactEmail = email;
    }

    if (body.consent !== true) {
      throw new ApiError(400, "consent_required", "consent must be true.");
    }

    for (const honeypot of ["website", "company"]) {
      if (!hasOwn(body, honeypot) || body[honeypot] === null || body[honeypot] === undefined) continue;
      if (typeof body[honeypot] !== "string") {
        throw new ApiError(400, "invalid_request", `${honeypot} must be a string.`);
      }
      if (body[honeypot].trim() !== "") {
        throw new ApiError(400, "spam_detected", "Submission rejected.");
      }
    }

    let attachmentRefs = [];
    if (hasOwn(body, "attachments") && body.attachments !== null && body.attachments !== undefined) {
      if (!Array.isArray(body.attachments)) {
        throw new ApiError(400, "invalid_attachments", "attachments must be an array.");
      }
      if (body.attachments.length > FEEDBACK_MAX_FILES) {
        throw new ApiError(400, "too_many_attachments", `At most ${FEEDBACK_MAX_FILES} attachments are allowed.`);
      }
      attachmentRefs = body.attachments.map((item, idx) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) {
          throw new ApiError(400, "invalid_attachments", `attachments[${idx}] must be an object.`);
        }
        const extra = Object.keys(item).filter((k) => !ATTACHMENT_REF_FIELDS.has(k));
        if (extra.length) throw unknownFields(extra, `attachments[${idx}]`);
        for (const field of ["upload_id", "upload_token"]) {
          if (!hasOwn(item, field)) {
            throw new ApiError(400, "missing_field", `Missing required field(s): attachments[${idx}].${field}`);
          }
        }
        if (typeof item.upload_id !== "string" || !UPLOAD_ID_RE.test(item.upload_id)) {
          throw new ApiError(400, "invalid_upload_id", `attachments[${idx}].upload_id has an invalid format.`);
        }
        if (typeof item.upload_token !== "string" || !item.upload_token || item.upload_token.length > 256) {
          throw new ApiError(400, "invalid_upload_token", `attachments[${idx}].upload_token is invalid.`);
        }
        return { upload_id: item.upload_id, upload_token: item.upload_token };
      });
    }
    if (description.length === 0 && attachmentRefs.length === 0) {
      throw new ApiError(400, "empty_submission", "Provide a description or at least one attachment.");
    }
    return {
      feedback_type: feedbackType,
      description,
      country,
      iso3,
      level,
      year,
      source_url: sourceUrl,
      contact_email: contactEmail,
      consent: 1,
      attachments: attachmentRefs,
    };
  }

  async lookupIdempotency(db, scope, keyHash, requestHash) {
    const row = await d1First(
      db,
      "SELECT request_hash, response_json FROM feedback_idempotency WHERE scope = ? AND key_hash = ?",
      [scope, keyHash]
    );
    if (!row) return null;
    if (String(row.request_hash) !== requestHash) {
      throw new ApiError(
        409,
        "idempotency_key_conflict",
        "This Idempotency-Key was already used with a different request payload."
      );
    }
    let data;
    try {
      data = JSON.parse(row.response_json);
    } catch {
      throw new ApiError(500, "idempotency_corrupt", "Stored idempotent response is unreadable.");
    }
    if (!data || typeof data !== "object" || Array.isArray(data) || !data.receipt_id || !data.received_at) {
      throw new ApiError(500, "idempotency_corrupt", "Stored idempotent response is invalid.");
    }
    return data;
  }

  async submit(request) {
    const idemHeader = request.headers.get("idempotency-key");
    if (idemHeader === null) {
      throw new ApiError(400, "missing_idempotency_key", "Idempotency-Key header is required.");
    }
    if (!IDEMPOTENCY_KEY_RE.test(idemHeader)) {
      throw new ApiError(
        400,
        "invalid_idempotency_key",
        "Idempotency-Key must be 1-128 ASCII characters: letters, digits, '_', '.', ':' or '-'."
      );
    }
    // A client-generated high-entropy submission credential is required. It is
    // sent in this request and on receipt lookup/download, stored only as
    // SHA-256, and never returned or written to the idempotency response cache.
    // This prevents a predictable Idempotency-Key from replaying another
    // anonymous submitter's receipt token, while making retries recoverable.
    const receiptToken = request.headers.get("x-receipt-token");
    if (receiptToken === null) {
      throw new ApiError(
        400,
        "missing_receipt_token",
        "X-Receipt-Token header is required (32-128 URL-safe random characters generated by the client)."
      );
    }
    if (!RECEIPT_TOKEN_RE.test(receiptToken)) {
      throw new ApiError(
        400,
        "invalid_receipt_token",
        "X-Receipt-Token must be 32-128 characters from [A-Za-z0-9_-]."
      );
    }
    const body = await readJsonBody(request, { maxBytes: FEEDBACK_MAX_JSON_BYTES });
    const normalized = this.validateSubmissionBody(body);
    const sess = await this.getSession();
    const db = this.db();
    await this.assertNotFrozen(db);
    await this.ensureSchema();

    const scope = sess ? `u:${sess.user_id}` : "anon";
    const keyHash = await sha256Hex(idemHeader);
    const receiptTokenHash = await sha256Hex(receiptToken);
    const requestHash = await sha256Hex(stableStringify({
      feedback_type: normalized.feedback_type,
      description: normalized.description,
      iso3: normalized.iso3,
      country: normalized.country,
      level: normalized.level,
      year: normalized.year,
      source_url: normalized.source_url,
      contact_email: normalized.contact_email,
      consent: normalized.consent,
      attachment_upload_ids: normalized.attachments.map((a) => a.upload_id),
      receipt_token_hash: receiptTokenHash,
    }));
    // A valid retry (same key + token + canonical body) must return the
    // existing receipt before consuming new-submission rate-limit quota.
    // Token/body validation already happened above; requestHash binds both.
    const prior = await this.lookupIdempotency(db, scope, keyHash, requestHash);
    if (prior) return { status: 200, body: prior };

    // Only genuinely new submissions clean old pending/rate rows and consume
    // the 5/10min and 30/day quotas.
    await this.cleanupExpiredUploads(db);
    await this.consumeQuota("submit", RATE_LIMITS.submit.windowSeconds, 1, RATE_LIMITS.submit.limit);
    await this.consumeQuota("submit_day", RATE_LIMITS.submitDay.windowSeconds, 1, RATE_LIMITS.submitDay.limit);

    const seenUploads = new Set();
    const uploads = [];
    let totalBytes = 0;
    for (const ref of normalized.attachments) {
      if (seenUploads.has(ref.upload_id)) {
        throw new ApiError(400, "duplicate_attachment", "Duplicate upload_id in attachments.");
      }
      seenUploads.add(ref.upload_id);
      const row = await this.loadUploadForToken(ref.upload_id, ref.upload_token);
      if (row.status === "attached") {
        throw new ApiError(409, "attachment_already_used", "One of the uploads is already attached to a submission.");
      }
      if (row.status !== "ready") {
        throw new ApiError(409, "attachment_not_ready", "One of the uploads is not finalized; call complete first.");
      }
      this.assertUploadNotExpired(row);
      totalBytes += Number(row.size_bytes);
      uploads.push(row);
    }
    if (totalBytes > FEEDBACK_MAX_TOTAL_BYTES) {
      throw new ApiError(400, "attachments_too_large", `Attachments exceed the total limit of ${FEEDBACK_MAX_TOTAL_BYTES} bytes.`);
    }

    const receiptId = `fb_${randomHex(12)}`;
    const now = isoNow(this.now());
    const attachmentRows = uploads.map((row) => ({
      attachment_id: `att_${randomHex(12)}`,
      upload_id: row.upload_id,
      filename: row.filename,
      content_type: row.content_type,
      size_bytes: Number(row.size_bytes),
      sha256: String(row.sha256 || ""),
    }));
    if (attachmentRows.some((a) => !SHA256_HEX_RE.test(a.sha256))) {
      throw new ApiError(409, "attachment_not_ready", "One of the uploads is missing its checksum; finalize it again.");
    }
    // Response payload stored for idempotent replay contains NO plaintext token.
    // The caller already holds the client-generated X-Receipt-Token credential.
    const responsePayload = {
      receipt_id: receiptId,
      received_at: now,
      status: "new",
      attachments: attachmentRows.map((a) => ({
        attachment_id: a.attachment_id,
        filename: a.filename,
        size_bytes: a.size_bytes,
        content_type: a.content_type,
        sha256: a.sha256,
      })),
    };

    const statements = [];
    statements.push(bindStatement(
      db,
      `INSERT INTO feedback_reports(
         receipt_id, receipt_token_hash, feedback_type, country, iso3, level, year,
         description, source_url, contact_email, consent, submitter_user_id,
         submitter_username, status, created_at, updated_at
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'new',?,?)`,
      [
        receiptId, receiptTokenHash, normalized.feedback_type, normalized.country,
        normalized.iso3, normalized.level, normalized.year, normalized.description,
        normalized.source_url, normalized.contact_email, 1,
        sess ? sess.user_id : null, sess ? sess.username : null, now, now,
      ]
    ));
    for (const a of attachmentRows) {
      statements.push(bindStatement(
        db,
        `INSERT INTO feedback_attachments(
           attachment_id, receipt_id, upload_id, filename, content_type, size_bytes, sha256, created_at
         ) VALUES (?,?,?,?,?,?,?,?)`,
        [a.attachment_id, receiptId, a.upload_id, a.filename, a.content_type, a.size_bytes, a.sha256, now]
      ));
      statements.push(bindStatement(
        db,
        `UPDATE feedback_uploads SET status = 'attached', report_id = ?, expires_at = NULL,
         attached_at = ?, updated_at = ? WHERE upload_id = ? AND status = 'ready'`,
        [receiptId, now, now, a.upload_id]
      ));
    }
    statements.push(bindStatement(
      db,
      "INSERT INTO feedback_idempotency(scope, key_hash, request_hash, response_json, created_at) VALUES (?,?,?,?,?)",
      [scope, keyHash, requestHash, JSON.stringify(responsePayload), now]
    ));

    try {
      await db.batch(statements);
    } catch (err) {
      const text = d1ErrorText(err);
      if (/feedback_idempotency|UNIQUE constraint failed: feedback_idempotency/i.test(text)) {
        const replay = await this.lookupIdempotency(db, scope, keyHash, requestHash);
        if (replay) return { status: 200, body: replay };
      }
      if (/attachment upload is not ready|feedback_attachments\.upload_id|UNIQUE constraint failed: feedback_attachments\.upload_id/i.test(text)) {
        throw new ApiError(409, "attachment_already_used", "One of the uploads was already attached to another submission.");
      }
      if (err instanceof ApiError) throw err;
      throw storageUnavailable();
    }
    return { status: 201, body: responsePayload };
  }

  // ---- receipt lookup ---------------------------------------------------
  async receiptPayload(request, receiptId) {
    if (typeof receiptId !== "string" || !RECEIPT_ID_RE.test(receiptId)) {
      throw new ApiError(400, "invalid_receipt_id", "receipt_id has an invalid format.");
    }
    const token = request.headers.get("x-receipt-token");
    if (!token || typeof token !== "string" || token.length > 256) {
      throw new ApiError(404, "receipt_not_found", "Receipt not found.");
    }
    const db = this.db();
    // Read-only endpoint: no DB rate-limit writes. The 256-bit X-Receipt-Token
    // is the credential and token mismatch returns the same 404.
    const row = await d1First(
      db,
      `SELECT receipt_id, receipt_token_hash, feedback_type, country, iso3, level, year,
              description, source_url, status, created_at, updated_at
       FROM feedback_reports WHERE receipt_id = ?`,
      [receiptId]
    );
    const tokenHash = await sha256Hex(token);
    if (!row || !timingSafeEqualStrings(tokenHash, String(row.receipt_token_hash))) {
      throw new ApiError(404, "receipt_not_found", "Receipt not found.");
    }
    const attachments = await d1All(
      db,
      "SELECT attachment_id, filename, content_type, size_bytes, sha256 FROM feedback_attachments WHERE receipt_id = ? ORDER BY created_at ASC, attachment_id ASC",
      [receiptId]
    );
    return {
      status: 200,
      body: {
        receipt_id: row.receipt_id,
        received_at: row.created_at,
        updated_at: row.updated_at,
        status: row.status,
        feedback_type: row.feedback_type,
        iso3: row.iso3,
        country: row.country,
        level: row.level,
        year: row.year,
        description: row.description,
        source_url: row.source_url,
        attachments: attachments.map((a) => ({
          attachment_id: a.attachment_id,
          filename: a.filename,
          content_type: a.content_type,
          size_bytes: Number(a.size_bytes),
          sha256: a.sha256,
        })),
      },
    };
  }

  // ---- reviewer endpoints ----------------------------------------------
  async reportList(request) {
    // Resolve the binding first so a missing/unavailable DB is always a clear
    // 503; an available old 0001-only DB still yields 401 (anonymous) or 403
    // (authenticated non-reviewer) without initializing or touching tables.
    const db = this.db();
    const sess = await this.getSession();
    await this.requireReviewer(sess);
    // Read-only reviewer listing: no DB writes.
    const { status, limit, before } = parseReportQuery(new URL(request.url));

    const where = [];
    const params = [];
    if (status) {
      where.push("r.status = ?");
      params.push(status);
    }
    if (before) {
      where.push("r.created_at < ?");
      params.push(before);
    }
    const sql = `SELECT r.receipt_id, r.feedback_type, r.country, r.iso3, r.level, r.year,
                        r.description, r.source_url, r.contact_email, r.submitter_username,
                        r.status, r.created_at, r.updated_at
                 FROM feedback_reports r
                 ${where.length ? "WHERE " + where.join(" AND ") : ""}
                 ORDER BY r.created_at DESC, r.receipt_id DESC
                 LIMIT ?`;
    params.push(limit);
    const rows = await d1All(db, sql, params);
    let attachmentRows = [];
    if (rows.length) {
      const placeholders = rows.map(() => "?").join(",");
      attachmentRows = await d1All(
        db,
        `SELECT attachment_id, receipt_id, filename, content_type, size_bytes, sha256
         FROM feedback_attachments WHERE receipt_id IN (${placeholders})
         ORDER BY created_at ASC, attachment_id ASC`,
        rows.map((r) => r.receipt_id)
      );
    }
    const byReceipt = new Map();
    for (const a of attachmentRows) {
      if (!byReceipt.has(a.receipt_id)) byReceipt.set(a.receipt_id, []);
      byReceipt.get(a.receipt_id).push({
        attachment_id: a.attachment_id,
        filename: a.filename,
        content_type: a.content_type,
        size_bytes: Number(a.size_bytes),
        sha256: a.sha256,
      });
    }
    const items = rows.map((r) => {
      const attachments = byReceipt.get(r.receipt_id) || [];
      return {
        receipt_id: r.receipt_id,
        received_at: r.created_at,
        updated_at: r.updated_at,
        status: r.status,
        feedback_type: r.feedback_type,
        iso3: r.iso3,
        country: r.country,
        level: r.level,
        year: r.year,
        description: r.description,
        source_url: r.source_url,
        contact_email: r.contact_email,
        submitter_username: r.submitter_username,
        attachment_count: attachments.length,
        attachments,
      };
    });
    return { status: 200, body: { items } };
  }

  async reportDetail(request, receiptId) {
    if (typeof receiptId !== "string" || !RECEIPT_ID_RE.test(receiptId)) {
      throw new ApiError(400, "invalid_receipt_id", "receipt_id has an invalid format.");
    }
    const db = this.db();
    const sess = await this.getSession();
    await this.requireReviewer(sess);
    // Read-only reviewer detail: no DB writes.
    const row = await d1First(
      db,
      `SELECT receipt_id, feedback_type, country, iso3, level, year, description,
              source_url, contact_email, consent, submitter_user_id, submitter_username,
              status, created_at, updated_at
       FROM feedback_reports WHERE receipt_id = ?`,
      [receiptId]
    );
    if (!row) throw new ApiError(404, "report_not_found", "Report not found.");
    const attachments = await d1All(
      db,
      "SELECT attachment_id, filename, content_type, size_bytes, sha256, created_at FROM feedback_attachments WHERE receipt_id = ? ORDER BY created_at ASC, attachment_id ASC",
      [receiptId]
    );
    const reviewLog = await d1All(
      db,
      "SELECT id, actor_user_id, actor_username, from_status, to_status, note, created_at FROM feedback_review_log WHERE receipt_id = ? ORDER BY id ASC",
      [receiptId]
    );
    return {
      status: 200,
      body: {
        receipt_id: row.receipt_id,
        received_at: row.created_at,
        updated_at: row.updated_at,
        status: row.status,
        feedback_type: row.feedback_type,
        country: row.country,
        iso3: row.iso3,
        level: row.level,
        year: row.year,
        description: row.description,
        source_url: row.source_url,
        contact_email: row.contact_email,
        consent: !!row.consent,
        submitter_user_id: row.submitter_user_id ?? null,
        submitter_username: row.submitter_username ?? null,
        attachments: attachments.map((a) => ({
          attachment_id: a.attachment_id,
          filename: a.filename,
          content_type: a.content_type,
          size_bytes: Number(a.size_bytes),
          sha256: a.sha256,
          created_at: a.created_at,
        })),
        review_log: reviewLog.map((entry) => ({
          id: Number(entry.id),
          actor_username: entry.actor_username,
          from_status: entry.from_status,
          to_status: entry.to_status,
          note: entry.note,
          created_at: entry.created_at,
        })),
      },
    };
  }

  async reviewReport(request, receiptId) {
    if (typeof receiptId !== "string" || !RECEIPT_ID_RE.test(receiptId)) {
      throw new ApiError(400, "invalid_receipt_id", "receipt_id has an invalid format.");
    }
    const sess = await this.getSession();
    await this.requireReviewer(sess);
    const body = await readJsonBody(request, { maxBytes: 32 * 1024 });
    const allowed = new Set(["status", "note"]);
    const unknown = Object.keys(body).filter((k) => !allowed.has(k));
    if (unknown.length) throw unknownFields(unknown);
    if (!hasOwn(body, "status") || typeof body.status !== "string" || !FEEDBACK_REVIEW_STATUSES.includes(body.status)) {
      throw new ApiError(400, "invalid_status", `status must be one of [${FEEDBACK_REVIEW_STATUSES.join(", ")}].`);
    }
    let note = "";
    if (hasOwn(body, "note") && body.note !== null && body.note !== undefined) {
      if (typeof body.note !== "string") {
        throw new ApiError(400, "invalid_note", "note must be a string.");
      }
      note = body.note.normalize("NFC").trim();
      if (codePointLength(note) > FEEDBACK_MAX_REVIEW_NOTE_CHARS) {
        throw new ApiError(400, "invalid_note", `note must be at most ${FEEDBACK_MAX_REVIEW_NOTE_CHARS} characters.`);
      }
      if (hasForbiddenControl(note, true)) {
        throw new ApiError(400, "invalid_note", "note contains control characters.");
      }
    }
    const db = this.db();
    await this.assertNotFrozen(db);
    await this.cleanupExpiredUploads(db);
    await this.consumeQuota("reviewer", RATE_LIMITS.reviewer.windowSeconds, 1, RATE_LIMITS.reviewer.limit);
    const current = await d1First(db, "SELECT status FROM feedback_reports WHERE receipt_id = ?", [receiptId]);
    if (!current) throw new ApiError(404, "report_not_found", "Report not found.");
    const now = isoNow(this.now());
    try {
      await db.batch([
        bindStatement(db, "UPDATE feedback_reports SET status = ?, updated_at = ? WHERE receipt_id = ?", [body.status, now, receiptId]),
        bindStatement(
          db,
          "INSERT INTO feedback_review_log(receipt_id, actor_user_id, actor_username, from_status, to_status, note, created_at) VALUES (?,?,?,?,?,?,?)",
          [receiptId, sess.user_id, sess.username, current.status, body.status, note, now]
        ),
      ]);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw storageUnavailable();
    }
    return { status: 200, body: { receipt_id: receiptId, status: body.status, updated_at: now } };
  }

  // ---- private attachment download -------------------------------------
  async downloadAttachment(request, attachmentId) {
    if (typeof attachmentId !== "string" || !ATTACHMENT_ID_RE.test(attachmentId)) {
      throw new ApiError(400, "invalid_attachment_id", "attachment_id has an invalid format.");
    }
    const db = this.db();
    // Read-only private download: no DB rate-limit writes. Authorization is the
    // unguessable receipt token or an explicit feedback_admins user_id.
    const row = await d1First(
      db,
      `SELECT a.attachment_id, a.receipt_id, a.upload_id, a.filename, a.content_type,
              a.size_bytes, a.sha256, r.receipt_token_hash
       FROM feedback_attachments a
       JOIN feedback_reports r ON r.receipt_id = a.receipt_id
       WHERE a.attachment_id = ?`,
      [attachmentId]
    );
    if (!row) throw new ApiError(404, "attachment_not_found", "Attachment not found.");

    const sess = await this.getSession();
    let authorized = false;
    if (sess && (await this.isReviewer(sess, { soft: true }))) {
      authorized = true;
    }
    if (!authorized) {
      const receiptToken = request.headers.get("x-receipt-token");
      if (receiptToken && receiptToken.length <= 256) {
        const hash = await sha256Hex(receiptToken);
        authorized = timingSafeEqualStrings(hash, String(row.receipt_token_hash));
      }
    }
    if (!authorized) {
      if (!sess && !(request.headers.get("x-receipt-token") || "")) {
        throw new ApiError(401, "auth_required", "Authentication or receipt token is required.");
      }
      throw new ApiError(403, "forbidden", "You are not allowed to download this attachment.");
    }

    // One 512 KiB BLOB at a time into a preallocated buffer (max 4 MiB).
    const chunkMeta = await d1All(
      db,
      "SELECT chunk_index, size_bytes, sha256 FROM feedback_upload_chunks WHERE upload_id = ? ORDER BY chunk_index ASC",
      [row.upload_id]
    );
    if (!chunkMeta.length) {
      throw new ApiError(503, "attachment_unavailable", "Attachment data is temporarily unavailable.");
    }
    const expectedSize = Number(row.size_bytes);
    const bytes = new Uint8Array(expectedSize);
    let offset = 0;
    for (let i = 0; i < chunkMeta.length; i += 1) {
      const meta = chunkMeta[i];
      if (Number(meta.chunk_index) !== i) {
        throw new ApiError(503, "attachment_unavailable", "Attachment data is incomplete.");
      }
      const blobRow = await d1First(
        db,
        "SELECT blob_data FROM feedback_upload_chunks WHERE upload_id = ? AND chunk_index = ?",
        [row.upload_id, i]
      );
      if (!blobRow) {
        throw new ApiError(503, "attachment_unavailable", "Attachment data is incomplete.");
      }
      let part;
      try {
        part = toUint8Array(blobRow.blob_data);
      } catch {
        throw new ApiError(503, "attachment_unavailable", "Attachment data is temporarily unavailable.");
      }
      if (part.byteLength !== Number(meta.size_bytes) || offset + part.byteLength > expectedSize) {
        throw new ApiError(503, "attachment_unavailable", "Attachment data is incomplete.");
      }
      const partSha = await sha256HexBytes(part);
      if (partSha !== String(meta.sha256)) {
        throw new ApiError(503, "attachment_unavailable", "Attachment data failed its integrity check.");
      }
      bytes.set(part, offset);
      offset += part.byteLength;
      part = null;
    }
    if (offset !== expectedSize) {
      throw new ApiError(503, "attachment_unavailable", "Attachment data is incomplete.");
    }
    const headers = new Headers();
    headers.set("Content-Type", "application/octet-stream");
    headers.set("Content-Disposition", contentDisposition(row.filename));
    headers.set("Content-Length", String(bytes.byteLength));
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
    headers.set("Cache-Control", "private, no-store");
    headers.set("Referrer-Policy", "no-referrer");
    headers.set("X-Frame-Options", "DENY");
    return new Response(bytes, { status: 200, headers });
  }
}

function routeSubpath(pathname) {
  if (pathname === API_PREFIX) return "";
  if (pathname.startsWith(API_PREFIX + "/")) {
    let sub = pathname.slice(API_PREFIX.length);
    if (sub.length > 1 && sub.endsWith("/")) sub = sub.slice(0, -1);
    return sub;
  }
  return null;
}

export async function handleFeedbackRequest(context, options = {}) {
  const request = context.request;
  const env = context.env || {};
  const method = String(request.method || "GET").toUpperCase();
  const nowMs = options && typeof options === "object" ? options.nowMs : null;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return apiErrorResponse(new ApiError(400, "invalid_request", "Invalid request URL."), method);
  }

  let corsEligible = false; // never CORS-enabled
  try {
    const subpath = routeSubpath(url.pathname);
    if (subpath === null) throw routeNotFound();
    const route = parseRoute(subpath);
    if (!route) throw routeNotFound();
    if (!route.allow.includes(method)) {
      if (method === "OPTIONS") {
        throw methodNotAllowed(route.allow.join(", "));
      }
      throw methodNotAllowed(route.allow.join(", "));
    }
    validateHostHeader(request, url);
    if (method === "POST") validateWriteOrigin(request, url);

    const svc = new FeedbackService({ env, request, nowMs });
    let result;
    switch (route.name) {
      case "status":
        result = await svc.statusPayload();
        break;
      case "submit":
        result = await svc.submit(request);
        break;
      case "upload_init":
        result = await svc.initUpload(request);
        break;
      case "upload_chunk":
        result = await svc.uploadChunk(request, route.uploadId, route.indexRaw);
        break;
      case "upload_complete":
        result = await svc.completeUpload(request, route.uploadId);
        break;
      case "upload_abort":
        result = await svc.abortUpload(request, route.uploadId);
        break;
      case "upload_status":
        result = await svc.uploadStatus(request, route.uploadId);
        break;
      case "receipt":
        result = await svc.receiptPayload(request, route.receiptId);
        break;
      case "report_list":
        result = await svc.reportList(request);
        break;
      case "report_detail":
        result = await svc.reportDetail(request, route.receiptId);
        break;
      case "report_review":
        result = await svc.reviewReport(request, route.receiptId);
        break;
      case "download":
        return await svc.downloadAttachment(request, route.attachmentId);
      default:
        throw routeNotFound();
    }
    if (result instanceof Response) return result;
    return jsonResponse(result.body, result.status || 200);
  } catch (err) {
    if (err instanceof ApiError) return apiErrorResponse(err, method, { cors: corsEligible });
    try {
      console.error("[gtamap-feedback] internal error", err && err.name ? String(err.name).slice(0, 80) : "Error");
    } catch {
      // ignore logging failures
    }
    return apiErrorResponse(
      new ApiError(500, "internal_error", "An unexpected server error occurred."),
      method,
      { cors: corsEligible }
    );
  }
}

// Keep a small explicit default export for direct handler wiring if needed.
export default handleFeedbackRequest;
