// Community service: accounts/sessions, D1 overlay revisions, optimistic
// concurrency, idempotent commits, baseline read integration and freeze logic.
// Runs in Cloudflare Pages Functions (workerd) with Web Crypto and D1 only.

import {
  VIEW_NAME, SESSION_COOKIE, D1_BINDING_NAME,
  SESSION_TTL_SECONDS, SESSION_TOKEN_MAX_LEN, PBKDF2_ITERATIONS,
  DEFAULT_LIMIT, MAX_LIMIT, DEFAULT_RECENT_LIMIT, MAX_RECENT_LIMIT,
  EDITABLE_GEOMETRY_TYPES, FROZEN_ISO3,
  BASELINE_SHAPE_DERIVED_KEYS, BASELINE_SHAPE_DERIVED_PREFIXES,
  UNIT_ID_RE,
} from "./constants.js";
import { ApiError, mapBaselineError, storageUnavailable } from "./errors.js";
import {
  isInt, validateUsername, validatePassword, validateRegistrationPassword,
  validateEmail, validateName, validateIso3,
  validateSourceUrl, validateComment, validateUnitId,
} from "./validate.js";
import { validateGeometry, geometryTypeOfJson } from "./geometry.js";
import {
  parseCookieHeader, isoNow, isoAfter, sha256Hex, stableStringify,
  sanitizePublic, randomHex,
} from "./util.js";
import {
  hashPassword, verifyPassword, dummyPasswordCheck, newSessionToken,
  hashSessionToken, resolvePasswordIterations, resolveAuthRateLimits,
  privateRateDigest, buildSessionCookie,
} from "./auth.js";
import {
  requireDb, bindStatement, d1First, d1All, d1Run, isConstraintError,
} from "./db.js";
import { ensureCommunitySchema } from "./schema-init.js";

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const QUALITIES = new Set(["preview", "full", "community"]);

const UNIT_COLUMNS = "year, level, unit_id, version, action, name, iso3, source_url, comment, username, user_id, geometry_json, geometry_quality, geometry_sha256, created_at";
const UNIT_READ_COLUMNS = "year, level, unit_id, version, action, name, iso3, source_url, comment, username, user_id, geometry_quality, (geometry_json IS NOT NULL) AS has_geometry, created_at";
const REVISION_COLUMNS = "id, year, level, unit_id, version, parent_version, action, name, iso3, source_url, comment, username, user_id, geometry_json, geometry_sha256, geometry_quality, geometry_changed, created_at";
const RECENT_COLUMNS = "u.year, u.level, u.unit_id, u.version, u.action, u.name, u.iso3, u.username, u.source_url, u.comment, u.geometry_quality, (u.geometry_json IS NOT NULL) AS has_geometry, r.created_at AS created_at";
const LIST_COLUMNS = "year, level, unit_id, version, action, name, iso3, username, comment, geometry_quality, (geometry_json IS NOT NULL) AS has_geometry";

function envFlag(env, names) {
  for (const name of names) {
    const raw = env && env[name];
    if (raw === undefined || raw === null) continue;
    const v = String(raw).trim().toLowerCase();
    if (v === "1" || v === "true" || v === "yes" || v === "on") return true;
  }
  return false;
}

function normQuality(value, fallback) {
  return QUALITIES.has(value) ? value : fallback;
}

// Approximate the baseline adapter's search folding: NFKC + lowercase +
// NFKD accent stripping (plus the common German casefold expansion). Used only
// for service-side matching of community effective names; baseline-origin
// search hits are trusted as returned by the baseline adapter.
function foldSearchText(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "");
}

function searchTokens(q) {
  const folded = foldSearchText(q).trim();
  return folded ? folded.split(/\s+/u).filter(Boolean) : [];
}

function foldedMatches(text, tokens) {
  if (!tokens.length) return true;
  const hay = foldSearchText(text);
  return tokens.every((token) => hay.includes(token));
}

function rowHasGeometry(row) {
  if (!row) return false;
  if (hasOwn(row, "has_geometry")) {
    const v = row.has_geometry;
    return v === true || Number(v) === 1;
  }
  return row.geometry_json !== null && row.geometry_json !== undefined;
}

function deriveYears(availability) {
  const years = new Set();
  const addYears = (vals) => {
    if (!Array.isArray(vals)) return;
    for (const v of vals) {
      const n = Number(v);
      if (Number.isInteger(n) && n >= 1800 && n <= 2200) years.add(n);
    }
  };
  if (availability && typeof availability === "object") {
    addYears(availability.anchors);
    if (years.size === 0 && availability.matrix && typeof availability.matrix === "object") {
      for (const lvlmap of Object.values(availability.matrix)) {
        if (!lvlmap || typeof lvlmap !== "object") continue;
        for (const [y, info] of Object.entries(lvlmap)) {
          if (info && typeof info === "object") {
            if (info.available) {
              const n = Number(y);
              if (Number.isInteger(n) && n >= 1800 && n <= 2200) years.add(n);
            }
          } else if (info) {
            const n = Number(y);
            if (Number.isInteger(n) && n >= 1800 && n <= 2200) years.add(n);
          }
        }
      }
    }
  }
  if (years.size === 0) {
    for (const y of [2000, 2010, 2020, 2025]) years.add(y);
  }
  return Array.from(years).sort((a, b) => a - b);
}

function matrixLookup(matrix, level, year) {
  if (!matrix || typeof matrix !== "object") return null;
  const levelKeys = [String(level), `adm${level}`, `level${level}`, `level_${level}`];
  for (const key of levelKeys) {
    if (!hasOwn(matrix, key)) continue;
    const lvlmap = matrix[key];
    if (!lvlmap || typeof lvlmap !== "object") continue;
    const yKeys = [String(year)];
    for (const yk of yKeys) {
      if (hasOwn(lvlmap, yk)) return lvlmap[yk];
    }
  }
  return null;
}

function levelYearAvailable(matrix, level, year) {
  const info = matrixLookup(matrix, level, year);
  if (info === null || info === undefined) return false;
  if (typeof info === "object") return !!info.available;
  return !!info;
}

function availabilityReason(matrix, level, year) {
  const info = matrixLookup(matrix, level, year);
  if (info && typeof info === "object" && info.reason) {
    return sanitizePublic(String(info.reason)).slice(0, 200);
  }
  return "";
}

export function normalizeFeature(obj, year, level, unitId) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  let out;
  if (obj.type === "Feature") {
    const props = obj.properties && typeof obj.properties === "object" && !Array.isArray(obj.properties) ? obj.properties : {};
    out = { type: "Feature", properties: { ...props }, geometry: obj.geometry === undefined ? null : obj.geometry };
    if (hasOwn(obj, "id")) out.id = obj.id;
    if (hasOwn(obj, "bbox")) out.bbox = obj.bbox;
  } else if (hasOwn(obj, "properties") && hasOwn(obj, "geometry")) {
    const props = obj.properties && typeof obj.properties === "object" && !Array.isArray(obj.properties) ? obj.properties : {};
    out = { type: "Feature", properties: { ...props }, geometry: obj.geometry };
  } else if (obj.type === "Polygon" || obj.type === "MultiPolygon") {
    out = { type: "Feature", properties: {}, geometry: { type: obj.type, coordinates: obj.coordinates } };
  } else {
    return null;
  }
  const props = out.properties;
  if (!hasOwn(props, "name")) props.name = "";
  if (!hasOwn(props, "iso3")) props.iso3 = "";
  if (!hasOwn(props, "unit_id")) props.unit_id = unitId;
  if (!hasOwn(props, "snapshot_year")) props.snapshot_year = year;
  if (!hasOwn(props, "level")) props.level = level;
  if (!QUALITIES.has(props.geometry_quality)) props.geometry_quality = "preview";
  return out;
}

export function normalizeSearchItem(item, year, level) {
  if (!item || typeof item !== "object" || Array.isArray(item)) return null;
  const props = item.properties && typeof item.properties === "object" && !Array.isArray(item.properties) ? item.properties : item;
  const uid = props.unit_id || item.unit_id;
  if (typeof uid !== "string" || !uid) return null;
  const summary = {
    unit_id: uid,
    name: props.name ?? "",
    iso3: props.iso3 ?? "",
    snapshot_year: hasOwn(props, "snapshot_year") ? props.snapshot_year : year,
    level: hasOwn(props, "level") ? props.level : level,
    geometry_quality: props.geometry_quality ?? "preview",
  };
  for (const key of ["ambiguous", "editable", "geometry_type", "geom_type", "protected"]) {
    if (hasOwn(props, key)) summary[key] = props[key];
  }
  return summary;
}

export class CommunityService {
  constructor({ env, request, getBaseline = null, nowMs = null }) {
    this.env = env || {};
    this.request = request || null;
    this.getBaselineFn = typeof getBaseline === "function" ? getBaseline : null;
    this.nowMs = typeof nowMs === "function" ? nowMs : (typeof nowMs === "number" ? () => nowMs : () => Date.now());
    this.url = request ? new URL(request.url) : null;
    this._baselinePromise = null;
    this._availabilityPromise = null;
    this._frozenPromise = null;
    this._frozenIso = null;
    this._frozenUnits = null;
  }

  now() {
    return this.nowMs();
  }

  secureCookies() {
    const https = this.url && this.url.protocol === "https:";
    return !!https || envFlag(this.env, ["COMMUNITY_SECURE_COOKIE", "RDB_COMMUNITY_SECURE_COOKIE"]);
  }

  // ---- baseline adapter -------------------------------------------------
  async baselineAdapter() {
    if (!this._baselinePromise) {
      this._baselinePromise = (async () => {
        if (!this.getBaselineFn) {
          throw new ApiError(503, "baseline_unavailable", "Published v1.1 web layers are unavailable.");
        }
        const adapter = await this.getBaselineFn(this.env, this.request);
        if (
          !adapter || typeof adapter !== "object" ||
          typeof adapter.availability !== "function" ||
          typeof adapter.context !== "function" ||
          typeof adapter.search !== "function" ||
          typeof adapter.get !== "function"
        ) {
          throw new ApiError(503, "baseline_unavailable", "Published v1.1 web layers are unavailable.");
        }
        return adapter;
      })();
    }
    return this._baselinePromise;
  }

  async baselineCall(method, ...args) {
    let adapter;
    try {
      adapter = await this.baselineAdapter();
    } catch (err) {
      throw mapBaselineError(err);
    }
    try {
      return await adapter[method](...args);
    } catch (err) {
      throw mapBaselineError(err);
    }
  }

  async baselineGet(year, level, unitId) {
    const obj = await this.baselineCall("get", year, level, unitId);
    return normalizeFeature(obj, year, level, unitId);
  }

  async baselineSearch(year, level, q, limit) {
    const result = await this.baselineCall("search", year, level, q, limit);
    let items = result;
    if (result && typeof result === "object" && !Array.isArray(result)) {
      if (Array.isArray(result.items)) items = result.items;
      else if (Array.isArray(result.features)) items = result.features;
      else items = [];
    }
    if (!Array.isArray(items)) items = [];
    const out = [];
    for (const item of items) {
      const summary = normalizeSearchItem(item, year, level);
      if (summary) out.push(summary);
    }
    return out;
  }

  async loadAvailability() {
    if (!this._availabilityPromise) {
      this._availabilityPromise = (async () => {
        try {
          const raw = await this.baselineCall("availability");
          if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
            throw new ApiError(503, "baseline_error", "Published v1.1 web layers are unavailable.");
          }
          const sanitized = sanitizePublic(raw);
          const matrix = sanitized.matrix && typeof sanitized.matrix === "object" && !Array.isArray(sanitized.matrix)
            ? sanitized.matrix : {};
          const years = deriveYears(raw);
          return {
            ok: true,
            availabilityObject: sanitized,
            matrix,
            years,
            error: null,
            message: null,
          };
        } catch (err) {
          const mapped = mapBaselineError(err);
          const years = [2000, 2010, 2020, 2025];
          const matrix = {};
          for (const level of [0, 1, 2]) {
            matrix[String(level)] = {};
            for (const y of years) {
              matrix[String(level)][String(y)] = {
                available: false,
                files: [],
                split_by_continent: level === 2,
                reason: mapped.message,
              };
            }
          }
          const info = sanitizePublic({
            version: "v1.1",
            anchors: years,
            levels: [0, 1, 2],
            geometry_quality: "unavailable",
            matrix,
          });
          return {
            ok: false,
            availabilityObject: info,
            matrix,
            years,
            error: mapped,
            message: mapped.message || "Published v1.1 web layers are unavailable.",
          };
        }
      })();
    }
    return this._availabilityPromise;
  }

  validateScope(av, year, level, checkAvailable = true) {
    if (!av.years.includes(year)) {
      throw new ApiError(400, "invalid_year", `year must be one of [${av.years.join(", ")}]`);
    }
    if (level !== 0 && level !== 1 && level !== 2) {
      throw new ApiError(400, "invalid_level", "level must be 0, 1 or 2");
    }
    if (checkAvailable && av.ok && !levelYearAvailable(av.matrix, level, year)) {
      const reason = availabilityReason(av.matrix, level, year);
      let msg = `level ${level} is not available for year ${year}`;
      if (reason) msg += `: ${reason}`;
      throw new ApiError(400, "level_unavailable", msg);
    }
  }

  // ---- freeze / protection ---------------------------------------------
  frozenIsoSet() {
    if (!this._frozenIso) {
      const set = new Set(FROZEN_ISO3);
      for (const name of ["COMMUNITY_FROZEN_ISO3", "RDB_COMMUNITY_FROZEN_ISO3"]) {
        const raw = this.env && this.env[name];
        if (!raw) continue;
        for (const token of String(raw).split(",")) {
          const v = token.trim().toUpperCase();
          if (v) set.add(v);
        }
      }
      this._frozenIso = set;
    }
    return this._frozenIso;
  }

  frozenUnitSet() {
    if (!this._frozenUnits) {
      const set = new Set();
      for (const name of ["COMMUNITY_FROZEN_UNITS", "RDB_COMMUNITY_FROZEN_UNITS"]) {
        const raw = this.env && this.env[name];
        if (!raw) continue;
        for (const token of String(raw).split(",")) {
          const v = token.trim();
          if (v) set.add(v);
        }
      }
      this._frozenUnits = set;
    }
    return this._frozenUnits;
  }

  isFrozenUnit(unitId, year, level) {
    if (!unitId) return false;
    const set = this.frozenUnitSet();
    return set.has(unitId) || set.has(`${year}:${level}:${unitId}`);
  }

  async isGloballyFrozen() {
    if (!this._frozenPromise) {
      this._frozenPromise = (async () => {
        if (envFlag(this.env, ["COMMUNITY_FREEZE", "RDB_COMMUNITY_FREEZE"])) return true;
        const db = requireDb(this.env);
        const row = await d1First(db, "SELECT value FROM meta WHERE key = 'frozen'", []);
        if (!row) return false;
        const v = String(row.value).trim().toLowerCase();
        return v === "1" || v === "true" || v === "yes" || v === "on";
      })();
    }
    return this._frozenPromise;
  }

  async frozenContext() {
    return { globalFrozen: await this.isGloballyFrozen() };
  }

  freezeReasonFor(frozenCtx, year, level, unitId, iso3, options = {}) {
    if (frozenCtx && frozenCtx.globalFrozen) return "service_frozen";
    if (iso3 && this.frozenIsoSet().has(String(iso3).toUpperCase())) return "frozen_jurisdiction";
    if (unitId && this.isFrozenUnit(unitId, year, level)) return "frozen_unit";
    if (options.ambiguous) return "ambiguous_unit_id";
    if (options.protectedGeometry) return "protected_geometry";
    return null;
  }

  // ---- sessions / auth --------------------------------------------------
  tokenFromRequest() {
    if (!this.request) return null;
    return parseCookieHeader(this.request.headers.get("cookie"), SESSION_COOKIE);
  }

  async sessionFromToken(token) {
    if (!token || typeof token !== "string" || token.length > SESSION_TOKEN_MAX_LEN) return null;
    let tokenHash;
    try {
      tokenHash = await hashSessionToken(token);
    } catch {
      return null;
    }
    const now = isoNow(this.now());
    const db = requireDb(this.env);
    const row = await d1First(
      db,
      "SELECT s.token_hash, s.expires_at, u.id AS user_id, u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?",
      [tokenHash]
    );
    if (!row) return null;
    if (String(row.expires_at) <= now) return null;
    return { user_id: row.user_id, username: row.username, token_hash: tokenHash };
  }

  async requireSession(token) {
    const sess = token ? await this.sessionFromToken(token) : null;
    if (!sess) {
      throw new ApiError(401, "auth_required", "You must be logged in to submit changes.");
    }
    return sess;
  }

  async mePayload(token) {
    if (!token) return { username: null };
    const sess = await this.sessionFromToken(token);
    return { username: sess ? sess.username : null };
  }

  async authTables(db) {
    if (!this._authTablesPromise) {
      this._authTablesPromise = d1All(
        db,
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('email_identities', 'auth_rate_limits')",
        []
      ).then((rows) => new Set(rows.map((row) => String(row.name))));
    }
    return this._authTablesPromise;
  }

  // Email auth is a write-capable POST path that has already passed format
  // validation. Only when its fixed tables are missing do we invoke the
  // controlled initializer; every GET never calls the initializer.
  async ensureEmailAuthTables(db) {
    let tables = await this.authTables(db);
    if (tables.has("email_identities") && tables.has("auth_rate_limits")) return tables;
    try {
      await ensureCommunitySchema(this.env, 2);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw storageUnavailable();
    }
    this._authTablesPromise = null;
    tables = await this.authTables(db);
    return tables;
  }

  // Legacy username login/registration on an old 0001 database initializes the
  // fixed stage-2 tables on demand so password guessing and signup abuse are
  // throttled. If initialization or the table check fails, fail closed with
  // 503 instead of falling back to unlimited attempts or unthrottled signup.
  async ensureLegacyRateTable(db) {
    let tables = await this.authTables(db);
    if (tables.has("auth_rate_limits")) return tables;
    try {
      await ensureCommunitySchema(this.env, 2);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw storageUnavailable();
    }
    this._authTablesPromise = null;
    tables = await this.authTables(db);
    if (!tables.has("auth_rate_limits")) {
      throw new ApiError(
        503,
        "storage_unavailable",
        "Community sign-in is temporarily unavailable. Please try again shortly."
      );
    }
    return tables;
  }

  clientIpForRateLimit() {
    if (!this.request) return "unknown";
    const raw = this.request.headers.get("cf-connecting-ip");
    if (typeof raw !== "string") return "unknown";
    const trimmed = raw.trim().slice(0, 96);
    return trimmed || "unknown";
  }

  // One D1 batch per auth attempt: one expired-row cleanup, one UPSERT per
  // bucket, and one SELECT of the resulting counters. Avoids separate
  // DELETE/UPSERT/SELECT round trips for both the IP and identity buckets.
  async consumeRateLimits(db, specs, windowSeconds, nowMs) {
    const nowSec = Math.floor(nowMs / 1000);
    const windowStart = Math.floor(nowSec / windowSeconds) * windowSeconds;
    const expiresAt = windowStart + windowSeconds * 2;
    const placeholders = specs.map(() => "?").join(",");
    const statements = [
      bindStatement(db, "DELETE FROM auth_rate_limits WHERE expires_at <= ?", [nowSec]),
      ...specs.map((spec) => bindStatement(
        db,
        "INSERT INTO auth_rate_limits(bucket_key, window_start, attempts, expires_at) VALUES (?,?,1,?) " +
          "ON CONFLICT(bucket_key, window_start) DO UPDATE SET " +
          "attempts = auth_rate_limits.attempts + 1, expires_at = excluded.expires_at",
        [spec.key, windowStart, expiresAt]
      )),
      bindStatement(
        db,
        `SELECT bucket_key, attempts FROM auth_rate_limits WHERE window_start = ? AND bucket_key IN (${placeholders})`,
        [windowStart, ...specs.map((spec) => spec.key)]
      ),
    ];
    let results;
    try {
      results = await db.batch(statements);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw storageUnavailable();
    }
    const last = results && results[results.length - 1];
    const rows = last && Array.isArray(last.results) ? last.results : [];
    const attemptsByKey = new Map(rows.map((row) => [String(row.bucket_key), Number(row.attempts)]));
    for (const spec of specs) {
      const attempts = attemptsByKey.get(spec.key);
      if (!Number.isFinite(attempts) || attempts < 1) throw storageUnavailable();
      if (attempts > spec.limit) {
        const retryAfter = Math.max(1, windowStart + windowSeconds - nowSec);
        throw new ApiError(
          429,
          "rate_limited",
          "Too many attempts. Please try again later.",
          null,
          { "Retry-After": String(retryAfter) }
        );
      }
    }
  }

  async enforceLoginRateLimit(db, identityKind, identityKey, nowMs) {
    const limits = resolveAuthRateLimits(this.env);
    const ipHash = await privateRateDigest(this.env, "auth:login-ip", this.clientIpForRateLimit());
    const idHash = await privateRateDigest(this.env, "auth:login-id", `${identityKind}:${identityKey}`);
    await this.consumeRateLimits(db, [
      { key: `login-ip:${ipHash}`, limit: limits.loginIpLimit },
      { key: `login-id:${idHash}`, limit: limits.loginIdentityLimit },
    ], limits.windowSeconds, nowMs);
  }

  async enforceRegisterRateLimit(db, nowMs) {
    const limits = resolveAuthRateLimits(this.env);
    const ipHash = await privateRateDigest(this.env, "auth:register-ip", this.clientIpForRateLimit());
    await this.consumeRateLimits(db, [
      { key: `register-ip:${ipHash}`, limit: limits.registerIpLimit },
    ], limits.windowSeconds, nowMs);
  }

  async registerPayload(body) {
    const hasUsername = hasOwn(body, "username");
    const hasEmail = hasOwn(body, "email");
    if (!hasUsername && !hasEmail) {
      throw new ApiError(400, "missing_field", "Missing required field(s): username or email");
    }
    // An email-only registration gets a random public handle; the email is
    // never copied into the public username or returned by /me.
    const username = hasUsername ? validateUsername(body.username) : null;
    const email = hasEmail ? validateEmail(body.email) : null;
    const password = validateRegistrationPassword(body.password);
    const generatedUsername = !hasUsername;
    const emailKey = email;
    const iterations = resolvePasswordIterations(this.env);
    const nowMs = this.now();
    const db = requireDb(this.env);
    const tables = emailKey
      ? await this.ensureEmailAuthTables(db)
      : await this.ensureLegacyRateTable(db);
    const emailAuthReady = tables.has("email_identities") && tables.has("auth_rate_limits");
    if ((emailKey && !emailAuthReady) || !tables.has("auth_rate_limits")) {
      throw new ApiError(
        503,
        "storage_unavailable",
        "Community sign-up is temporarily unavailable. Please try again shortly."
      );
    }
    // New accounts must never be created without a working rate-limit table.
    await this.enforceRegisterRateLimit(db, nowMs);
    const passwordHash = await hashPassword(password, iterations);
    const maxAttempts = generatedUsername ? 4 : 2;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const candidateUsername = generatedUsername ? `user_${randomHex(4)}` : username;
      const candidateKey = candidateUsername.toLowerCase();
      const now = isoNow(nowMs);
      const expires = isoAfter(SESSION_TTL_SECONDS, nowMs);
      const token = newSessionToken();
      const tokenHash = await hashSessionToken(token);
      const statements = [
        bindStatement(
          db,
          "INSERT INTO users(username, username_key, password_hash, created_at) VALUES (?,?,?,?)",
          [candidateUsername, candidateKey, passwordHash, now]
        ),
      ];
      if (emailKey) {
        statements.push(bindStatement(
          db,
          "INSERT INTO email_identities(user_id, email, email_key, email_verified, created_at) " +
            "SELECT id, ?, ?, 0, ? FROM users WHERE username_key = ?",
          [email, emailKey, now, candidateKey]
        ));
      }
      statements.push(
        bindStatement(db, "DELETE FROM sessions WHERE expires_at <= ?", [now]),
        bindStatement(
          db,
          "INSERT INTO sessions(token_hash, user_id, created_at, expires_at) SELECT ?, id, ?, ? FROM users WHERE username_key = ?",
          [tokenHash, now, expires, candidateKey]
        )
      );
      try {
        await db.batch(statements);
      } catch (err) {
        if (!isConstraintError(err)) throw storageUnavailable();
        if (emailKey) {
          let existingEmail = null;
          try {
            existingEmail = await d1First(
              db, "SELECT user_id FROM email_identities WHERE email_key = ? LIMIT 1", [emailKey]
            );
          } catch {
            existingEmail = null;
          }
          if (existingEmail) {
            throw new ApiError(409, "email_taken", "That email is already registered.");
          }
        }
        let existingUser = null;
        try {
          existingUser = await d1First(
            db, "SELECT id FROM users WHERE username_key = ? LIMIT 1", [candidateKey]
          );
        } catch {
          existingUser = null;
        }
        if (existingUser && !generatedUsername) {
          throw new ApiError(409, "username_taken", "That username is already registered.");
        }
        if (existingUser && generatedUsername) continue;
        if (attempt + 1 < maxAttempts) continue;
        throw storageUnavailable();
      }
      const sess = await d1First(db, "SELECT token_hash FROM sessions WHERE token_hash = ? LIMIT 1", [tokenHash]);
      if (!sess) throw storageUnavailable();
      return {
        body: { username: candidateUsername },
        setCookie: buildSessionCookie(token, { secure: this.secureCookies() }),
      };
    }
    throw storageUnavailable();
  }

  async loginPayload(body) {
    const identityFields = ["email", "username", "identifier"].filter((key) => hasOwn(body, key));
    if (identityFields.length !== 1) {
      throw new ApiError(
        400,
        "invalid_request",
        "Provide exactly one of email, username or identifier."
      );
    }
    let identityKind;
    let identityValue;
    if (hasOwn(body, "email")) {
      identityKind = "email";
      identityValue = validateEmail(body.email);
    } else if (hasOwn(body, "username")) {
      identityKind = "username";
      identityValue = validateUsername(body.username).toLowerCase();
    } else {
      if (typeof body.identifier !== "string") {
        throw new ApiError(400, "invalid_request", "identifier must be a string");
      }
      const raw = body.identifier.trim();
      if (raw.includes("@")) {
        identityKind = "email";
        identityValue = validateEmail(raw);
      } else {
        identityKind = "username";
        identityValue = validateUsername(raw).toLowerCase();
      }
    }
    const password = validatePassword(body.password);
    const nowMs = this.now();
    const db = requireDb(this.env);
    const tables = identityKind === "email"
      ? await this.ensureEmailAuthTables(db)
      : await this.ensureLegacyRateTable(db);
    const emailAuthReady = tables.has("email_identities") && tables.has("auth_rate_limits");
    if ((identityKind === "email" && !emailAuthReady) || !tables.has("auth_rate_limits")) {
      throw new ApiError(
        503,
        "storage_unavailable",
        "Community sign-in is temporarily unavailable. Please try again shortly."
      );
    }
    await this.enforceLoginRateLimit(db, identityKind, identityValue, nowMs);
    const user = identityKind === "email"
      ? await d1First(
        db,
        "SELECT u.id, u.username, u.password_hash FROM users u " +
          "JOIN email_identities e ON e.user_id = u.id WHERE e.email_key = ?",
        [identityValue]
      )
      : await d1First(
        db,
        "SELECT id, username, password_hash FROM users WHERE username_key = ?",
        [identityValue]
      );
    const failureMessage = identityKind === "email"
      ? "Invalid email or password."
      : "Invalid username or password.";
    if (!user) {
      await dummyPasswordCheck(password);
      throw new ApiError(401, "invalid_credentials", failureMessage);
    }
    const ok = await verifyPassword(password, user.password_hash);
    if (!ok) {
      throw new ApiError(401, "invalid_credentials", failureMessage);
    }
    const now = isoNow(nowMs);
    const expires = isoAfter(SESSION_TTL_SECONDS, nowMs);
    const token = newSessionToken();
    const tokenHash = await hashSessionToken(token);
    try {
      await db.batch([
        bindStatement(db, "DELETE FROM sessions WHERE expires_at <= ?", [now]),
        bindStatement(db, "INSERT INTO sessions(token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)", [tokenHash, user.id, now, expires]),
      ]);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw storageUnavailable();
    }
    return {
      body: { username: user.username },
      setCookie: buildSessionCookie(token, { secure: this.secureCookies() }),
    };
  }

  async logoutPayload(token) {
    if (token) {
      const tokenHash = await hashSessionToken(token);
      const db = requireDb(this.env);
      await d1Run(db, "DELETE FROM sessions WHERE token_hash = ?", [tokenHash]);
    }
    return {
      body: {},
      setCookie: buildSessionCookie("", { clear: true, secure: this.secureCookies() }),
    };
  }

  // ---- status / health --------------------------------------------------
  async statusPayload() {
    const av = await this.loadAvailability();
    let storageAvailable = true;
    let metaFrozen = false;
    let schemaOk = false;
    try {
      const db = requireDb(this.env);
      const rows = await d1All(db, "SELECT key, value FROM meta WHERE key IN ('frozen','schema_version')", []);
      for (const row of rows) {
        if (row.key === "frozen") {
          const v = String(row.value).trim().toLowerCase();
          metaFrozen = v === "1" || v === "true" || v === "yes" || v === "on";
        }
        if (row.key === "schema_version" && String(row.value).trim() === "1") {
          schemaOk = true;
        }
      }
      if (!schemaOk) storageAvailable = false;
    } catch {
      storageAvailable = false;
    }
    const envFrozen = envFlag(this.env, ["COMMUNITY_FREEZE", "RDB_COMMUNITY_FREEZE"]);
    const frozen = envFrozen || metaFrozen;
    const info = av.availabilityObject || {};
    const available = av.ok && storageAvailable;
    const payload = {
      available,
      baseline_available: av.ok,
      years: av.years,
      levels: [0, 1, 2],
      view: VIEW_NAME,
      matrix: av.matrix,
      frozen,
    };
    if (!av.ok) {
      payload.unavailable_reason = av.message || "Published v1.1 web layers are unavailable.";
    } else if (!storageAvailable) {
      payload.unavailable_reason = "Community storage is temporarily unavailable; community reads and edits are disabled until it recovers.";
    }
    for (const key of ["version", "generated", "geometry_quality", "anchors"]) {
      if (hasOwn(info, key)) payload[key] = sanitizePublic(info[key]);
    }
    if (!hasOwn(payload, "geometry_quality")) {
      payload.geometry_quality = av.ok ? "preview" : "unavailable";
    }
    payload.community = {
      storage: "d1",
      binding: D1_BINDING_NAME,
      storage_available: storageAvailable,
      writable: available && !frozen,
    };
    if (!storageAvailable) payload.storage_error = "storage_unavailable";
    return payload;
  }

  async healthPayload() {
    const av = await this.loadAvailability();
    let storageAvailable = true;
    let storageError = null;
    try {
      const db = requireDb(this.env);
      const row = await d1First(db, "SELECT value FROM meta WHERE key = 'schema_version'", []);
      if (!row || String(row.value).trim() !== "1") storageAvailable = false;
    } catch (err) {
      storageAvailable = false;
      storageError = err instanceof ApiError ? err.code : "storage_unavailable";
    }
    if (!storageAvailable && !storageError) storageError = "storage_unavailable";
    const ok = av.ok && storageAvailable;
    return {
      status: ok ? 200 : 503,
      payload: {
        ok,
        time: isoNow(this.now()),
        baseline: {
          available: av.ok,
          error: av.ok ? null : (av.error ? av.error.code : "baseline_unavailable"),
        },
        storage: {
          binding: D1_BINDING_NAME,
          available: storageAvailable,
          error: storageError,
        },
        schema_version: "1",
      },
    };
  }

  // ---- reads ------------------------------------------------------------
  async contextPayload(year) {
    const av = await this.loadAvailability();
    this.validateScope(av, year, 0);
    const obj = await this.baselineCall("context", year);
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
      throw new ApiError(503, "baseline_error", "baseline context is unavailable");
    }
    const features = Array.isArray(obj.features) ? obj.features : [];
    const out = { type: "FeatureCollection", features };
    if (hasOwn(obj, "bbox")) out.bbox = obj.bbox;
    return out;
  }

  makeUnitItem(frozenCtx, year, level, uid, summary, row) {
    const props = summary || {};
    let name = props.name ?? "";
    let iso3 = props.iso3 ?? "";
    let quality = QUALITIES.has(props.geometry_quality) ? props.geometry_quality : "preview";
    const ambiguous = !!props.ambiguous;
    const geometryType = props.geometry_type || props.geom_type || null;
    let protectedGeom = !!(geometryType && !EDITABLE_GEOMETRY_TYPES.includes(geometryType));
    const editableFlag = props.editable;
    let origin = "baseline";
    let version = 0;
    if (row) {
      origin = "community";
      version = Number(row.version) || 0;
      name = row.name;
      iso3 = row.iso3;
      quality = QUALITIES.has(row.geometry_quality) ? row.geometry_quality : "preview";
      if (rowHasGeometry(row)) {
        quality = "community";
        protectedGeom = false;
      }
    }
    const reason = this.freezeReasonFor(frozenCtx, year, level, uid, iso3, {
      ambiguous,
      protectedGeometry: protectedGeom,
    });
    const editable = reason === null && editableFlag !== false;
    let finalReason = reason;
    if (finalReason === null && editableFlag === false) finalReason = "not_editable";
    const snapshotYear = hasOwn(props, "snapshot_year") ? props.snapshot_year : year;
    const itemLevel = hasOwn(props, "level") ? props.level : level;
    const item = {
      unit_id: uid,
      name,
      iso3,
      version,
      snapshot_year: snapshotYear,
      level: itemLevel,
      geometry_quality: quality,
      origin,
      editable,
    };
    if (finalReason !== null) item.editable_reason = finalReason;
    if (ambiguous) item.ambiguous = true;
    return item;
  }

  async listUnitsPayload(year, level, q, limit) {
    const av = await this.loadAvailability();
    this.validateScope(av, year, level);
    const baselineItems = await this.baselineSearch(year, level, q, limit);
    const db = requireDb(this.env);
    const rows = await d1All(
      db,
      `SELECT ${LIST_COLUMNS} FROM units WHERE year = ? AND level = ?`,
      [year, level]
    );
    const frozenCtx = await this.frozenContext();
    const communityMap = new Map();
    for (const row of rows) communityMap.set(row.unit_id, row);
    const qTokens = q ? searchTokens(q) : [];
    const combined = [];
    const seen = new Map();

    for (const summary of baselineItems) {
      const uid = summary.unit_id;
      if (seen.has(uid)) {
        const prev = seen.get(uid);
        prev.ambiguous = true;
        prev.editable = false;
        if (prev.editable_reason === undefined || prev.editable_reason === null) {
          prev.editable_reason = "ambiguous_unit_id";
        }
        continue;
      }
      const row = communityMap.get(uid) || null;
      const item = this.makeUnitItem(frozenCtx, year, level, uid, summary, row);
      if (row) communityMap.delete(uid);
      seen.set(uid, item);
      combined.push(item);
    }

    const extra = [];
    for (const [uid, row] of communityMap.entries()) {
      if (qTokens.length && !foldedMatches(`${row.name ?? ""} ${row.iso3 ?? ""} ${uid ?? ""}`, qTokens)) continue;
      extra.push(this.makeUnitItem(frozenCtx, year, level, uid, null, row));
    }
    extra.sort((a, b) => {
      const an = String(a.name ?? "").toLowerCase();
      const bn = String(b.name ?? "").toLowerCase();
      if (an < bn) return -1;
      if (an > bn) return 1;
      const au = String(a.unit_id ?? "");
      const bu = String(b.unit_id ?? "");
      if (au < bu) return -1;
      if (au > bu) return 1;
      return 0;
    });

    let out = combined;
    if (qTokens.length) {
      // Baseline-origin items are already matched by the baseline adapter
      // (including its Unicode/accent folding); trust it instead of applying a
      // second, lossier filter. Community effective names are matched here so
      // a merged row is kept only when its current name still matches.
      out = combined.filter((it) => {
        if (it.origin === "baseline") return true;
        return foldedMatches(`${it.name ?? ""} ${it.iso3 ?? ""} ${it.unit_id ?? ""}`, qTokens);
      });
    }
    out = out.concat(extra);
    return { items: out.slice(0, limit) };
  }

  async unitRowFull(db, year, level, unitId) {
    return d1First(
      db,
      `SELECT ${UNIT_COLUMNS} FROM units WHERE year = ? AND level = ? AND unit_id = ?`,
      [year, level, unitId]
    );
  }

  // Read-path row without geometry_json: avoids pulling the latest large
  // geometry out of units on every GET /unit.
  async unitRowRead(db, year, level, unitId) {
    return d1First(
      db,
      `SELECT ${UNIT_READ_COLUMNS} FROM units WHERE year = ? AND level = ? AND unit_id = ?`,
      [year, level, unitId]
    );
  }

  buildFeature(year, level, unitId, baselineFeat, options) {
    const props = baselineFeat && baselineFeat.properties && typeof baselineFeat.properties === "object"
      ? { ...baselineFeat.properties } : {};
    const quality = options.quality;
    if (quality === "community") {
      for (const key of Object.keys(props)) {
        if (BASELINE_SHAPE_DERIVED_KEYS.includes(key) ||
            BASELINE_SHAPE_DERIVED_PREFIXES.some((prefix) => key.startsWith(prefix))) {
          delete props[key];
        }
      }
    }
    props.name = options.name;
    props.iso3 = options.iso3;
    props.unit_id = unitId;
    props.snapshot_year = year;
    props.level = level;
    props.geometry_quality = quality;
    props.geometry_source = quality === "community" ? "community" : "baseline";
    if (options.revisionMeta) {
      const meta = options.revisionMeta;
      props.source_url = meta.source_url;
      props.comment = meta.comment;
      props.username = meta.username;
      props.community_version = meta.version;
      props.updated_at = meta.created_at;
    }
    const out = {
      type: "Feature",
      properties: props,
      geometry: options.geometry === undefined ? null : options.geometry,
    };
    if (baselineFeat && hasOwn(baselineFeat, "id")) out.id = baselineFeat.id;
    if (baselineFeat && quality !== "community" && hasOwn(baselineFeat, "bbox")) out.bbox = baselineFeat.bbox;
    return out;
  }

  unitResponse(options) {
    const {
      year, level, unitId, feature, version, latest, quality, username,
      sourceUrl, comment, createdAt, baselineFeat, row, frozenCtx,
    } = options;
    const geom = feature.geometry;
    const geomType = geom && typeof geom === "object" ? geom.type : null;
    const protectedGeom = !EDITABLE_GEOMETRY_TYPES.includes(geomType);
    let reason = this.freezeReasonFor(
      frozenCtx, year, level, unitId, feature.properties.iso3,
      { protectedGeometry: protectedGeom }
    );
    if (reason === null && row && !rowHasGeometry(row) && protectedGeom) {
      reason = "protected_geometry";
    }
    const editable = reason === null;
    return {
      feature,
      version: Number(version),
      current_version: Number(latest),
      is_latest: Number(version) === Number(latest),
      geometry_quality: quality,
      geometry_source: quality === "community" ? "community" : "baseline",
      editable,
      editable_reason: reason,
      frozen: reason !== null,
      has_baseline: !!baselineFeat,
      unit_id: unitId,
      year,
      level,
      username: username ?? null,
      source_url: sourceUrl ?? null,
      comment: comment ?? null,
      created_at: createdAt ?? null,
    };
  }

  async getUnitPayload(year, level, unitId, versionParam) {
    const av = await this.loadAvailability();
    this.validateScope(av, year, level);
    const db = requireDb(this.env);
    const row = await this.unitRowRead(db, year, level, unitId);
    const latest = row ? Number(row.version) || 0 : 0;
    const frozenCtx = await this.frozenContext();

    // Identity evidence: baseline.get must be consulted for every read. A
    // failed baseline asset read propagates as 503 rather than silently
    // turning an existing published unit into has_baseline=false. Only a
    // successful null result proves this is a pure community-created id.
    const baselineFeat = await this.baselineGet(year, level, unitId);

    const target = versionParam === null || versionParam === undefined ? latest : versionParam;

    if (target === 0) {
      if (!baselineFeat) {
        if (versionParam !== null && versionParam !== undefined) {
          if (row) {
            throw new ApiError(404, "version_not_found", "Version 0 does not exist for this community-created unit.");
          }
          throw new ApiError(404, "version_not_found", "Version 0 does not exist for this unit.");
        }
        throw new ApiError(404, "unit_not_found", "Unit not found.");
      }
      const quality = normQuality(baselineFeat.properties.geometry_quality, "preview");
      const feature = this.buildFeature(year, level, unitId, baselineFeat, {
        name: baselineFeat.properties.name ?? "",
        iso3: baselineFeat.properties.iso3 ?? "",
        geometry: baselineFeat.geometry === undefined ? null : baselineFeat.geometry,
        quality,
      });
      return this.unitResponse({
        year, level, unitId, feature, version: 0, latest, quality,
        username: null, sourceUrl: null, comment: null, createdAt: null,
        baselineFeat, row: null, frozenCtx,
      });
    }

    if (target > latest) {
      if (!row && !baselineFeat) {
        throw new ApiError(404, "unit_not_found", "Unit not found.");
      }
      throw new ApiError(404, "version_not_found", `Version ${target} does not exist; current version is ${latest}.`);
    }

    // Target revision metadata only (no geometry blob), then at most ONE
    // geometry-bearing revision at or before the target version. Older
    // geometry revisions are never read or parsed for a /unit request.
    const targetRev = await d1First(
      db,
      "SELECT version, parent_version, action, name, iso3, source_url, comment, username, geometry_quality, geometry_changed, geometry_sha256, created_at FROM revisions WHERE year = ? AND level = ? AND unit_id = ? AND version = ?",
      [year, level, unitId, target]
    );
    if (!targetRev) {
      throw new ApiError(404, "version_not_found", `Version ${target} does not exist.`);
    }
    const geomRow = await d1First(
      db,
      "SELECT geometry_json, geometry_quality FROM revisions WHERE year = ? AND level = ? AND unit_id = ? AND version <= ? AND geometry_json IS NOT NULL ORDER BY version DESC LIMIT 1",
      [year, level, unitId, target]
    );
    let geom = baselineFeat ? baselineFeat.geometry : null;
    if (geom === undefined) geom = null;
    let quality = baselineFeat ? normQuality(baselineFeat.properties.geometry_quality, "preview") : null;
    if (geomRow && geomRow.geometry_json !== null && geomRow.geometry_json !== undefined) {
      try {
        geom = JSON.parse(geomRow.geometry_json);
      } catch {
        throw new ApiError(500, "revision_corrupt", "Stored revision geometry is unreadable.");
      }
      quality = normQuality(geomRow.geometry_quality, "community");
    }
    if (geom === null || geom === undefined) {
      throw new ApiError(503, "baseline_geometry_missing", "Geometry for this historical revision is unavailable.");
    }
    if (!QUALITIES.has(quality)) quality = "community";
    const feature = this.buildFeature(year, level, unitId, baselineFeat, {
      name: targetRev.name,
      iso3: targetRev.iso3,
      geometry: geom,
      quality,
      revisionMeta: {
        version: Number(targetRev.version),
        username: targetRev.username,
        source_url: targetRev.source_url,
        comment: targetRev.comment,
        created_at: targetRev.created_at,
      },
    });
    return this.unitResponse({
      year, level, unitId, feature, version: Number(targetRev.version), latest, quality,
      username: targetRev.username, sourceUrl: targetRev.source_url,
      comment: targetRev.comment, createdAt: targetRev.created_at,
      baselineFeat, row, frozenCtx,
    });
  }

  async historyPayload(year, level, unitId) {
    const av = await this.loadAvailability();
    this.validateScope(av, year, level);
    const db = requireDb(this.env);
    const rows = await d1All(
      db,
      "SELECT version, parent_version, username, name, iso3, source_url, comment, created_at, action, geometry_changed, geometry_quality, geometry_sha256 FROM revisions WHERE year = ? AND level = ? AND unit_id = ? ORDER BY version ASC",
      [year, level, unitId]
    );
    // Explicit 503 on baseline asset failure (never fabricate null base props
    // for an existing published id). A successful null means the unit has no
    // official v0 (community-created).
    const baselineFeat = await this.baselineGet(year, level, unitId);
    if (rows.length === 0 && !baselineFeat) {
      throw new ApiError(404, "unit_not_found", "Unit not found.");
    }
    const baseProps = baselineFeat ? baselineFeat.properties : null;
    let curName = baseProps ? baseProps.name : null;
    let curIso3 = baseProps ? baseProps.iso3 : null;
    let baseQuality = baseProps ? baseProps.geometry_quality : null;
    if (!QUALITIES.has(baseQuality)) {
      baseQuality = baselineFeat ? "preview" : null;
    }
    let curQuality = baseQuality;
    const items = [];
    for (const rev of rows) {
      const changes = {};
      if (curName !== rev.name) changes.name = { before: curName, after: rev.name };
      if (curIso3 !== rev.iso3) changes.iso3 = { before: curIso3, after: rev.iso3 };
      const geomChanged = !!Number(rev.geometry_changed);
      const revQuality = QUALITIES.has(rev.geometry_quality) ? rev.geometry_quality : null;
      if (geomChanged) {
        changes.geometry = {
          changed: true,
          before_quality: curQuality,
          after_quality: revQuality,
        };
      }
      items.push({
        version: Number(rev.version),
        parent_version: Number(rev.parent_version),
        username: rev.username,
        name: rev.name,
        iso3: rev.iso3,
        source_url: rev.source_url,
        comment: rev.comment,
        created_at: rev.created_at,
        action: rev.action,
        geometry_changed: geomChanged,
        geometry_quality: revQuality,
        geometry_sha256: rev.geometry_sha256,
        changes,
      });
      curName = rev.name;
      curIso3 = rev.iso3;
      if (geomChanged) curQuality = revQuality;
    }
    items.reverse();
    return { items };
  }

  async recentPayload(yearParam, levelParam, limit) {
    const av = await this.loadAvailability();
    if (yearParam !== null && yearParam !== undefined) {
      if (!av.years.includes(yearParam)) {
        throw new ApiError(400, "invalid_year", `year must be one of [${av.years.join(", ")}]`);
      }
    }
    if (levelParam !== null && levelParam !== undefined) {
      if (levelParam !== 0 && levelParam !== 1 && levelParam !== 2) {
        throw new ApiError(400, "invalid_level", "level must be 0, 1 or 2");
      }
    }
    if (yearParam !== null && yearParam !== undefined && levelParam !== null && levelParam !== undefined) {
      this.validateScope(av, yearParam, levelParam);
    }
    const db = requireDb(this.env);
    let sql = `SELECT ${RECENT_COLUMNS} FROM units u JOIN revisions r ON r.year = u.year AND r.level = u.level AND r.unit_id = u.unit_id AND r.version = u.version WHERE 1=1`;
    const params = [];
    if (yearParam !== null && yearParam !== undefined) {
      sql += " AND u.year = ?";
      params.push(yearParam);
    }
    if (levelParam !== null && levelParam !== undefined) {
      sql += " AND u.level = ?";
      params.push(levelParam);
    }
    sql += " ORDER BY r.id DESC LIMIT ?";
    params.push(limit);
    const rows = await d1All(db, sql, params);
    const frozenCtx = await this.frozenContext();
    const items = [];
    for (const row of rows) {
      const year = Number(row.year);
      const level = Number(row.level);
      const reason = this.freezeReasonFor(frozenCtx, year, level, row.unit_id, row.iso3, {});
      let quality = QUALITIES.has(row.geometry_quality) ? row.geometry_quality : "preview";
      if (rowHasGeometry(row)) quality = "community";
      const item = {
        unit_id: row.unit_id,
        year,
        level,
        name: row.name,
        iso3: row.iso3,
        version: Number(row.version),
        username: row.username,
        created_at: row.created_at,
        action: row.action,
        source_url: row.source_url,
        geometry_quality: quality,
        comment: row.comment,
        editable: reason === null,
      };
      if (reason !== null) item.editable_reason = reason;
      items.push(item);
    }
    return { items };
  }

  // ---- writes -----------------------------------------------------------
  async idempotencyLookup(db, userId, keyHash, requestHash) {
    const row = await d1First(
      db,
      "SELECT request_hash, response_json FROM idempotency_keys WHERE user_id = ? AND key_hash = ?",
      [userId, keyHash]
    );
    if (!row) return null;
    if (row.request_hash !== requestHash) {
      throw new ApiError(
        409,
        "idempotency_key_conflict",
        "This Idempotency-Key was already used by this user with a different request payload."
      );
    }
    let data;
    try {
      data = JSON.parse(row.response_json);
    } catch {
      throw new ApiError(500, "idempotency_corrupt", "Stored idempotent response is unreadable.");
    }
    if (!data || typeof data !== "object" || Array.isArray(data) || !hasOwn(data, "unit_id") || !hasOwn(data, "version")) {
      throw new ApiError(500, "idempotency_corrupt", "Stored idempotent response is invalid.");
    }
    return data;
  }

  versionConflict(year, level, unitId, expected, current, row, baselineFeat) {
    const currentInfo = {
      version: current,
      name: null,
      iso3: null,
      username: null,
      source_url: null,
      comment: null,
      created_at: null,
    };
    if (row) {
      currentInfo.name = row.name;
      currentInfo.iso3 = row.iso3;
      currentInfo.username = row.username;
      currentInfo.source_url = row.source_url;
      currentInfo.comment = row.comment;
      currentInfo.created_at = row.created_at;
    } else if (baselineFeat) {
      const props = baselineFeat.properties || {};
      currentInfo.name = props.name ?? null;
      currentInfo.iso3 = props.iso3 ?? null;
    }
    const message = `Version conflict for ${unitId}: expected version ${expected}, but current version is ${current} (latest server version is ${current}). Reload the unit and retry; your change was not saved.`;
    return new ApiError(409, "version_conflict", message, {
      unit_id: unitId,
      year,
      level,
      expected_version: expected,
      current_version: current,
      current: currentInfo,
    });
  }

  async generateUnitId(db, year, level) {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const candidate = `c_${randomHex(8)}`;
      const exists = await d1First(db, "SELECT 1 AS ok FROM units WHERE unit_id = ? LIMIT 1", [candidate]);
      if (exists) continue;
      let baseline = null;
      try {
        baseline = await this.baselineGet(year, level, candidate);
      } catch (err) {
        if (err instanceof ApiError && (err.code === "baseline_unavailable" || err.code === "baseline_error")) {
          baseline = null;
        } else {
          throw err;
        }
      }
      if (!baseline) return candidate;
    }
    throw new ApiError(500, "unit_id_generation_failed", "Could not allocate a new unit_id");
  }

  async createOrUpdate(body, sess, idempotencyKey = null) {
    const required = ["year", "level", "unit_id", "expected_version", "name", "iso3", "source_url", "comment"];
    const missing = required.filter((k) => !hasOwn(body, k)).sort();
    if (missing.length) {
      throw new ApiError(400, "missing_field", `Missing required field(s): ${missing.join(", ")}`);
    }
    const allowed = new Set([...required, "geometry"]);
    const unknown = Object.keys(body).filter((k) => !allowed.has(k)).sort();
    if (unknown.length) {
      throw new ApiError(400, "unknown_field", `Unknown field(s): ${unknown.join(", ")}`);
    }

    const av = await this.loadAvailability();
    const year = body.year;
    if (!isInt(year)) throw new ApiError(400, "invalid_year", "year must be an integer");
    if (!av.years.includes(year)) {
      throw new ApiError(400, "invalid_year", `year must be one of [${av.years.join(", ")}]`);
    }
    const level = body.level;
    if (!isInt(level)) throw new ApiError(400, "invalid_level", "level must be an integer");
    this.validateScope(av, year, level);

    let unitId;
    let isCreate;
    const rawUid = body.unit_id;
    if (rawUid !== null && rawUid !== undefined) {
      unitId = validateUnitId(rawUid);
      isCreate = false;
    } else {
      unitId = null;
      isCreate = true;
    }

    const expectedVersion = body.expected_version;
    if (!isInt(expectedVersion) || expectedVersion < 0) {
      throw new ApiError(400, "invalid_expected_version", "expected_version must be a non-negative integer");
    }
    if (isCreate && expectedVersion !== 0) {
      throw new ApiError(400, "invalid_expected_version", "expected_version must be 0 when creating a unit");
    }

    const name = validateName(body.name);
    const iso3 = validateIso3(body.iso3);
    const sourceUrl = validateSourceUrl(body.source_url);
    const comment = validateComment(body.comment);

    const hasGeometry = hasOwn(body, "geometry");
    let packedGeom = null;
    let geomSha = null;
    if (hasGeometry) {
      const validated = await validateGeometry(body.geometry);
      packedGeom = validated.packed;
      geomSha = validated.sha256;
    } else if (isCreate) {
      throw new ApiError(400, "geometry_required", "geometry is required when creating a new unit.");
    }

    const frozenIso = this.frozenIsoSet();
    if (frozenIso.has(iso3.toUpperCase())) {
      throw new ApiError(
        403,
        "frozen_jurisdiction",
        `ISO3 ${iso3} is protected and cannot be created or modified.`,
        { reason: "frozen_jurisdiction" }
      );
    }

    let idemKeyHash = null;
    let idemRequestHash = null;
    if (idempotencyKey !== null && idempotencyKey !== undefined) {
      idemKeyHash = await sha256Hex(idempotencyKey);
      idemRequestHash = await sha256Hex(stableStringify(body));
    }

    const db = requireDb(this.env);

    // Early read-only checks; repeated at commit time by the batch guards.
    if (idemKeyHash) {
      const prior = await this.idempotencyLookup(db, sess.user_id, idemKeyHash, idemRequestHash);
      if (prior) return prior;
    }

    let currentRow = null;
    let baselineFeat = null;
    let currentVersion = 0;

    if (!isCreate) {
      currentRow = await this.unitRowFull(db, year, level, unitId);
      const needBaseline = !currentRow || currentRow.geometry_json === null || currentRow.geometry_json === undefined;
      if (needBaseline) {
        // Required for baseline identity/geometry/protection decisions.
        baselineFeat = await this.baselineGet(year, level, unitId);
      }
      // For an existing community-geometry row, all update decisions use the
      // authoritative row (iso3, geometry type, version); no baseline asset
      // read is required and an asset outage cannot turn it into a new id.
      if (!currentRow && !baselineFeat) {
        throw new ApiError(404, "unit_not_found", "Unit not found.");
      }
      currentVersion = currentRow ? Number(currentRow.version) || 0 : 0;
      const existingIso3 = currentRow ? currentRow.iso3 : (baselineFeat.properties.iso3 ?? "");
      let existingGeomType = null;
      if (currentRow && currentRow.geometry_json !== null && currentRow.geometry_json !== undefined) {
        existingGeomType = geometryTypeOfJson(currentRow.geometry_json) || "Polygon";
      } else if (baselineFeat && baselineFeat.geometry && typeof baselineFeat.geometry === "object") {
        existingGeomType = baselineFeat.geometry.type ?? null;
      }
      const protectedGeom = !EDITABLE_GEOMETRY_TYPES.includes(existingGeomType);
      if (existingIso3 && frozenIso.has(String(existingIso3).toUpperCase())) {
        throw new ApiError(
          403,
          "frozen_jurisdiction",
          `Unit ${unitId} belongs to protected ISO3 ${existingIso3} and cannot be modified.`,
          { reason: "frozen_jurisdiction" }
        );
      }
      if (this.isFrozenUnit(unitId, year, level)) {
        throw new ApiError(403, "frozen_unit", `Unit ${unitId} is frozen and cannot be modified.`, { reason: "frozen_unit" });
      }
      if (protectedGeom) {
        throw new ApiError(
          403,
          "protected_geometry",
          `Unit ${unitId} uses a ${existingGeomType || "non-polygonal"} baseline geometry that is protected read-only.`,
          { reason: "protected_geometry" }
        );
      }
      if (await this.isGloballyFrozen()) {
        throw new ApiError(
          403,
          "service_frozen",
          "The community service is frozen; only reading and version queries are allowed.",
          { reason: "service_frozen" }
        );
      }
      if (expectedVersion !== currentVersion) {
        throw this.versionConflict(year, level, unitId, expectedVersion, currentVersion, currentRow, baselineFeat);
      }
    } else {
      if (await this.isGloballyFrozen()) {
        throw new ApiError(
          403,
          "service_frozen",
          "The community service is frozen; only reading and version queries are allowed.",
          { reason: "service_frozen" }
        );
      }
    }

    if (unitId === null) {
      unitId = await this.generateUnitId(db, year, level);
    }

    const nowMs = this.now();
    const now = isoNow(nowMs);
    const action = isCreate ? "create" : "update";

    let newVersion;
    let parentVersion;
    let geometryChanged;
    let revisionGeometryJson = null;
    let revisionSha = null;
    let effectiveQuality;
    let unitWriteMode; // "insert" | "update_geometry" | "update_metadata"
    let unitsGeometryJson = null;
    let unitsSha = null;

    if (isCreate) {
      newVersion = 1;
      parentVersion = 0;
      geometryChanged = 1;
      revisionGeometryJson = packedGeom;
      revisionSha = geomSha;
      effectiveQuality = "community";
      unitWriteMode = "insert";
      unitsGeometryJson = packedGeom;
      unitsSha = geomSha;
    } else if (!currentRow) {
      const baseQuality = normQuality(baselineFeat ? baselineFeat.properties.geometry_quality : null, "preview");
      newVersion = 1;
      parentVersion = 0;
      if (hasGeometry) {
        geometryChanged = 1;
        revisionGeometryJson = packedGeom;
        revisionSha = geomSha;
        effectiveQuality = "community";
        unitWriteMode = "insert";
        unitsGeometryJson = packedGeom;
        unitsSha = geomSha;
      } else {
        geometryChanged = 0;
        revisionGeometryJson = null;
        revisionSha = null;
        effectiveQuality = baseQuality || "preview";
        unitWriteMode = "insert";
        unitsGeometryJson = null;
        unitsSha = null;
      }
    } else {
      const hasCommunityGeom = currentRow.geometry_json !== null && currentRow.geometry_json !== undefined;
      let baseQuality;
      if (hasCommunityGeom) {
        baseQuality = normQuality(currentRow.geometry_quality, "community");
      } else if (baselineFeat) {
        baseQuality = normQuality(baselineFeat.properties.geometry_quality, "preview");
      } else {
        baseQuality = normQuality(currentRow.geometry_quality, "preview");
      }
      newVersion = currentVersion + 1;
      parentVersion = currentVersion;
      if (hasGeometry) {
        geometryChanged = 1;
        revisionGeometryJson = packedGeom;
        revisionSha = geomSha;
        effectiveQuality = "community";
        unitWriteMode = "update_geometry";
        unitsGeometryJson = packedGeom;
        unitsSha = geomSha;
      } else {
        geometryChanged = 0;
        revisionGeometryJson = null;
        revisionSha = null;
        if (hasCommunityGeom) {
          effectiveQuality = "community";
        } else {
          effectiveQuality = baseQuality || "preview";
        }
        unitWriteMode = "update_metadata";
      }
    }

    const resultPayload = { unit_id: unitId, version: newVersion };

    let statements;
    try {
      statements = [];
      statements.push(bindStatement(
      db,
      "INSERT INTO revisions(year, level, unit_id, version, parent_version, action, name, iso3, source_url, comment, username, user_id, geometry_json, geometry_sha256, geometry_quality, geometry_changed, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [
        year, level, unitId, newVersion, parentVersion, action, name, iso3,
        sourceUrl, comment, sess.username, sess.user_id,
        revisionGeometryJson, revisionSha, effectiveQuality, geometryChanged, now,
      ]
    ));

    if (unitWriteMode === "insert") {
      statements.push(bindStatement(
        db,
        "INSERT INTO units(year, level, unit_id, version, action, name, iso3, source_url, comment, username, user_id, geometry_json, geometry_quality, geometry_sha256, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [
          year, level, unitId, newVersion, action, name, iso3, sourceUrl, comment,
          sess.username, sess.user_id, unitsGeometryJson, effectiveQuality, unitsSha, now,
        ]
      ));
    } else if (unitWriteMode === "update_geometry") {
      statements.push(bindStatement(
        db,
        "UPDATE units SET version = ?, action = ?, name = ?, iso3 = ?, source_url = ?, comment = ?, username = ?, user_id = ?, geometry_json = ?, geometry_quality = ?, geometry_sha256 = ?, created_at = ? WHERE year = ? AND level = ? AND unit_id = ? AND version = ?",
        [
          newVersion, action, name, iso3, sourceUrl, comment, sess.username, sess.user_id,
          unitsGeometryJson, effectiveQuality, unitsSha, now,
          year, level, unitId, currentVersion,
        ]
      ));
    } else {
      statements.push(bindStatement(
        db,
        "UPDATE units SET version = ?, action = ?, name = ?, iso3 = ?, source_url = ?, comment = ?, username = ?, user_id = ?, geometry_quality = ?, created_at = ? WHERE year = ? AND level = ? AND unit_id = ? AND version = ?",
        [
          newVersion, action, name, iso3, sourceUrl, comment, sess.username, sess.user_id,
          effectiveQuality, now,
          year, level, unitId, currentVersion,
        ]
      ));
    }

    if (idemKeyHash) {
      statements.push(bindStatement(
        db,
        "INSERT INTO idempotency_keys(user_id, key_hash, request_hash, response_json, created_at) VALUES (?,?,?,?,?)",
        [
          sess.user_id, idemKeyHash, idemRequestHash,
          JSON.stringify(resultPayload), now,
        ]
      ));
    }

    await db.batch(statements);
      return resultPayload;
    } catch (err) {
      if (!isConstraintError(err)) throw storageUnavailable();
      // Resolve the cause of the atomic batch rollback.
      if (idemKeyHash) {
        const prior = await this.idempotencyLookup(db, sess.user_id, idemKeyHash, idemRequestHash);
        if (prior) return prior;
      }
      if (!isCreate) {
        const freshRow = await this.unitRowFull(db, year, level, unitId);
        const freshCurrent = freshRow ? Number(freshRow.version) || 0 : 0;
        if (freshCurrent !== expectedVersion) {
          let freshBaseline = null;
          if (!freshRow || freshRow.geometry_json === null || freshRow.geometry_json === undefined) {
            freshBaseline = await this.baselineGet(year, level, unitId);
          }
          // When freshRow exists, versionConflict builds current info from it.
          throw this.versionConflict(year, level, unitId, expectedVersion, freshCurrent, freshRow, freshBaseline);
        }
      } else {
        const freshRow = await this.unitRowFull(db, year, level, unitId);
        if (freshRow) {
          throw new ApiError(409, "unit_id_conflict", "Generated unit_id already exists; retry the request.");
        }
      }
      throw storageUnavailable();
    }
  }
}
