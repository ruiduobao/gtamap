// Shared constants for the Cloudflare Pages Functions community backend.
// Kept aligned with community/server.py where the public contract requires it.
// Cloud-specific storage limits are lower than the D1 row limit (2 MB) and
// the Workers Free CPU budget.

export const API_PREFIX = "/api/community";
export const VIEW_NAME = "CN_standard";

export const D1_BINDING_NAME = "COMMUNITY_DB";

export const SESSION_COOKIE = "rdb_community_session";
export const SESSION_TTL_SECONDS = 7 * 24 * 3600;

// Workerd caps PBKDF2 at 100,000 iterations. Hashes store their own iteration
// count so parameters can be lowered/changed later without breaking logins.
export const PBKDF2_ITERATIONS = 100000;
export const PASSWORD_KDF = "pbkdf2_sha256";
export const PBKDF2_HASH_BYTES = 32;
export const PBKDF2_SALT_BYTES = 16;
export const SESSION_TOKEN_BYTES = 32;
export const SESSION_TOKEN_MAX_LEN = 256;

export const MIN_USERNAME_LEN = 3;
export const MAX_USERNAME_LEN = 32;
export const MIN_PASSWORD_LEN = 8;
export const MAX_PASSWORD_LEN = 128;
export const MAX_PASSWORD_UTF8_BYTES = 512;
export const MAX_EMAIL_LEN = 254;
export const MAX_NAME_LEN = 200;
export const MAX_COMMENT_LEN = 2000;
export const MAX_SOURCE_URL_LEN = 2048;
export const MAX_Q_LEN = 100;
export const DEFAULT_LIMIT = 100;
export const MAX_LIMIT = 1000;
export const DEFAULT_RECENT_LIMIT = 20;
export const MAX_RECENT_LIMIT = 200;

// Email/password auth throttling. Limits are counted in D1 per hashed bucket;
// operators may tune them through the env names resolved in auth.js.
export const AUTH_RATE_WINDOW_SECONDS = 15 * 60;
export const LOGIN_IDENTITY_RATE_LIMIT = 20;
export const LOGIN_IP_RATE_LIMIT = 200;
export const REGISTER_IP_RATE_LIMIT = 30;

// D1 limits: 2 MB max row/string/BLOB, 100 KB SQL text, 100 bound params.
// Geometry is stored twice (units + revision) but each row has its own 2 MB
// cap, so 1.5 MB geometry JSON plus small metadata columns is comfortably
// below the limit. Requests are bounded separately.
export const MAX_GEOMETRY_BYTES = 1500000;
export const MAX_REQUEST_BYTES = 2 * 1024 * 1024;
export const MAX_POLYGONS = 5000;
export const MAX_RINGS = 20000;
export const MAX_COORDINATES = 300000;
export const JSON_MAX_DEPTH = 128;

export const USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{2,31}$/;
export const ISO3_RE = /^[A-Z]{3}$/;
export const UNIT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;
export const DIGITS_RE = /^[0-9]+$/;
export const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;

export const FROZEN_ISO3 = Object.freeze(["CHN", "TWN"]);
export const EDITABLE_GEOMETRY_TYPES = Object.freeze(["Polygon", "MultiPolygon"]);

// Baseline properties describing the published baseline shape. They must not
// be presented as attributes of a community-replaced shape.
export const BASELINE_SHAPE_DERIVED_KEYS = Object.freeze([
  "area_km2", "conf_grade", "geom_origin", "political_view", "disputed",
  "src_name", "src_license", "src_url", "src_id", "src_short", "src_date",
  "geometry_simplified", "geometry_simplification", "geometry_repaired",
  "geometry_validation", "geometry_source_bytes", "geometry_area_ratio",
]);
// Any geometry_* property describes the baseline shape/derivation, not a
// community-replaced shape. geometry_quality and geometry_source are set
// explicitly after stripping.
export const BASELINE_SHAPE_DERIVED_PREFIXES = Object.freeze([
  "src_", "area_", "conf_", "geometry_",
]);

export const GET_ROUTES = Object.freeze([
  "/status", "/health", "/me", "/context", "/units", "/unit", "/history", "/recent",
]);
export const POST_ROUTES = Object.freeze([
  "/register", "/login", "/logout", "/changes",
]);
