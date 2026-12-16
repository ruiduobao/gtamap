#!/usr/bin/env python3
"""Local community shared-boundary editing service for RDB / GTAmap.

Design goals:
- Python 3 standard library only, plus Shapely for geometry validity checks.
- Single lightweight HTTP service; loopback by default (127.0.0.1:8765).
- SQLite persistence with immutable revisions and optimistic concurrency.
- Community edits live in a separate CN_standard overlay; authoritative
  published data is read-only and is never modified.
- Named local accounts (scrypt KDF + HttpOnly SameSite cookie), same-origin
  write protection, strict JSON/geometry validation, frozen-data protection.
- Static serving is allow-listed and /data/* maps to the published data root,
  with HEAD + single-range 206 and streaming reads for PMTiles/large files.

Run:
    python community/server.py --db <sqlite> --data-root <published/data>
                              --host 127.0.0.1 --port 8765
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import importlib.util
import json
import math
import mimetypes
import os
import re
import secrets
import sqlite3
import sys
import threading
import time
import traceback
import unicodedata
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

try:
    from shapely.geometry import MultiPolygon, Polygon
    from shapely.validation import explain_validity
except Exception:  # pragma: no cover - Shapely is a documented dependency
    MultiPolygon = Polygon = None  # type: ignore
    explain_validity = None  # type: ignore


# ---------------------------------------------------------------------------
# Constants / limits
# ---------------------------------------------------------------------------
API_PREFIX = "/api/community"
VIEW_NAME = "CN_standard"
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8765
DEFAULT_DATA_ROOT = Path(__file__).resolve().parent.parent / "data"

SESSION_COOKIE = "rdb_community_session"
SESSION_TTL_SECONDS = 7 * 24 * 3600
PASSWORD_KDF_N = 2 ** 14
PASSWORD_KDF_R = 8
PASSWORD_KDF_P = 1
PASSWORD_KDF_DKLEN = 32

MAX_REQUEST_BYTES = 8 * 1024 * 1024
MAX_GEOMETRY_BYTES = 6 * 1024 * 1024
MAX_POLYGONS = 5000
MAX_RINGS = 20000
MAX_COORDINATES = 300000

MIN_USERNAME_LEN = 3
MAX_USERNAME_LEN = 32
MIN_PASSWORD_LEN = 8
MAX_PASSWORD_LEN = 128
MAX_NAME_LEN = 200
MAX_COMMENT_LEN = 2000
MAX_SOURCE_URL_LEN = 2048
MAX_Q_LEN = 100
DEFAULT_LIMIT = 100
MAX_LIMIT = 1000
DEFAULT_RECENT_LIMIT = 20
MAX_RECENT_LIMIT = 200

USERNAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{2,31}$")
ISO3_RE = re.compile(r"^[A-Z]{3}$")
UNIT_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$")
DIGITS_RE = re.compile(r"^[0-9]+$")
RANGE_RE = re.compile(r"^([0-9]*)-([0-9]*)$")
IDEMPOTENCY_KEY_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$")

FROZEN_ISO3 = frozenset({"CHN", "TWN"})
EDITABLE_GEOMETRY_TYPES = ("Polygon", "MultiPolygon")

# Baseline properties that describe/measure/endorse the published baseline
# shape.  They must not be shown as attributes of a community-replaced shape.
BASELINE_SHAPE_DERIVED_KEYS = frozenset({
    "area_km2", "conf_grade", "geom_origin", "political_view", "disputed",
    "src_name", "src_license", "src_url", "src_id", "src_short", "src_date",
})
BASELINE_SHAPE_DERIVED_PREFIXES = ("src_", "area_", "conf_")

# Small release/manifest files fingerprinted in SQLite on first use so a
# database is never silently recombined with a different release root.
BASELINE_PIN_FILES = (
    "stats.json", "manifest.csv", "index.json", "country_manifest.csv",
    "country_zip_contents.json", "events_summary.csv",
)

ROOT_PUBLIC_FILES = frozenset({
    "catalog.json", "dataset.json", "openapi.json", "citation.bib", "citation.ris",
    "llms.txt", "robots.txt", "sitemap.xml", "favicon.ico", "favicon.svg",
    "CITATION.cff", "LICENSE",
})
ROOT_PUBLIC_MD = frozenset({
    "README.md", "DATA_RIGHTS.md", "THIRD_PARTY_NOTICES.md", "api.md",
})
# Exact vendored licence files linked from THIRD_PARTY_NOTICES.md; no other
# extensionless asset is public.
VENDORED_PUBLIC_FILES = frozenset({
    "assets/vendor/sqljs/LICENSE",
})
OPEN_DATA_EXTS = frozenset({".csv", ".json", ".md", ".parquet"})
ASSET_EXTS = frozenset({
    ".js", ".css", ".svg", ".png", ".jpg", ".jpeg", ".webp", ".gif",
    ".ico", ".woff", ".woff2", ".ttf", ".otf", ".wasm", ".json", ".geojson",
    ".txt", ".map",
})
DOC_PUBLIC_MD = frozenset({
    "faq.md", "data-format.md", "methods.md", "attribution.md",
    "changelog.md", "getting-started.md", "glossary.md",
    "制图标准与边界政策.md",
})
DATA_ROOT_FILES = frozenset({
    "stats.json", "index.json", "manifest.csv", "country_manifest.csv",
    "country_zip_contents.json", "all_events.csv", "events_summary.csv",
})
DATA_ROOT_DIRS = frozenset({"web", "pmtiles", "countries", "packages", "global"})

CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".geojson": "application/geo+json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".ico": "image/x-icon",
    ".wasm": "application/wasm",
    ".md": "text/markdown; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".csv": "text/csv; charset=utf-8",
    ".bib": "text/plain; charset=utf-8",
    ".ris": "application/x-research-info-systems; charset=utf-8",
    ".cff": "text/plain; charset=utf-8",
    ".xml": "application/xml; charset=utf-8",
    ".pmtiles": "application/octet-stream",
    ".zip": "application/zip",
    ".parquet": "application/octet-stream",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".map": "application/json; charset=utf-8",
}


# ---------------------------------------------------------------------------
# Small utilities
# ---------------------------------------------------------------------------
def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def utc_after_iso(seconds: int) -> str:
    return datetime.fromtimestamp(time.time() + seconds, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _b64e(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def _b64d(text: str) -> bytes:
    return base64.b64decode(text.encode("ascii"), validate=True)


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(
        password.encode("utf-8"), salt=salt,
        n=PASSWORD_KDF_N, r=PASSWORD_KDF_R, p=PASSWORD_KDF_P,
        dklen=PASSWORD_KDF_DKLEN, maxmem=64 * 1024 * 1024,
    )
    return "scrypt${}${}${}${}${}".format(
        PASSWORD_KDF_N, PASSWORD_KDF_R, PASSWORD_KDF_P, _b64e(salt), _b64e(dk)
    )


def verify_password(password: str, stored: str) -> bool:
    try:
        parts = stored.split("$")
        if len(parts) != 6 or parts[0] != "scrypt":
            return False
        n, r, p = int(parts[1]), int(parts[2]), int(parts[3])
        if n != PASSWORD_KDF_N or r != PASSWORD_KDF_R or p != PASSWORD_KDF_P:
            return False
        salt = _b64d(parts[4])
        expected = _b64d(parts[5])
        dk = hashlib.scrypt(
            password.encode("utf-8"), salt=salt,
            n=n, r=r, p=p, dklen=len(expected), maxmem=64 * 1024 * 1024,
        )
        return hmac.compare_digest(dk, expected)
    except Exception:
        return False


def _dummy_password_check(password: str) -> None:
    """Burn comparable KDF time when a username does not exist."""
    try:
        hashlib.scrypt(
            password.encode("utf-8"), salt=b"\x00" * 16,
            n=PASSWORD_KDF_N, r=PASSWORD_KDF_R, p=PASSWORD_KDF_P,
            dklen=PASSWORD_KDF_DKLEN, maxmem=64 * 1024 * 1024,
        )
    except Exception:
        pass


def hash_session_token(token: str) -> str:
    return hashlib.sha256(token.encode("ascii")).hexdigest()


def parse_authority(host_header: str | None):
    """Parse a Host header into (hostname, port). Reject unsafe forms."""
    if not host_header or not isinstance(host_header, str):
        return None
    host_header = host_header.strip()
    if not host_header or len(host_header) > 255:
        return None
    if any(ch in host_header for ch in " /\\@?#\t\r\n"):
        return None
    try:
        u = urlsplit("http://" + host_header)
        hostname = u.hostname
        port = u.port
    except ValueError:
        return None
    if not hostname or u.path not in ("", "/") or u.query or u.fragment:
        return None
    if u.username or u.password:
        return None
    return hostname.lower(), port


def parse_origin_authority(url_value: str | None):
    """Parse Origin/Referer URL into (scheme, hostname, port)."""
    if not url_value or not isinstance(url_value, str):
        return None
    value = url_value.strip()
    if not value or value.lower() == "null" or len(value) > 4096:
        return None
    try:
        u = urlsplit(value)
        hostname = u.hostname
        port = u.port
    except ValueError:
        return None
    scheme = (u.scheme or "").lower()
    if scheme not in ("http", "https") or not hostname:
        return None
    if u.username or u.password:
        return None
    if port is None:
        port = 443 if scheme == "https" else 80
    return scheme, hostname.lower(), port


def _no_duplicate_object(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError(f"duplicate JSON key: {key}")
        obj[key] = value
    return obj


def _reject_json_constant(value):
    raise ValueError(f"non-finite JSON number: {value}")


def strict_json_loads(text: str):
    return json.loads(
        text,
        object_pairs_hook=_no_duplicate_object,
        parse_constant=_reject_json_constant,
    )


def default_db_path(site_root: Path) -> Path:
    """Default DB lives outside the site tree; override with RDB_COMMUNITY_DB."""
    site_root = Path(site_root).resolve()
    env = os.environ.get("RDB_COMMUNITY_DB")
    if env:
        return Path(env).expanduser().resolve()
    return site_root.parent / (site_root.name + "_community") / "community.sqlite3"


def default_data_root() -> Path:
    env = os.environ.get("GTAMAP_DATA_ROOT")
    if env:
        return Path(env).expanduser()
    return DEFAULT_DATA_ROOT


# ---------------------------------------------------------------------------
# Input validation
# ---------------------------------------------------------------------------
class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, extra: dict | None = None, headers: dict | None = None):
        super().__init__(message)
        self.status = int(status)
        self.code = str(code)
        self.message = str(message)
        self.extra = dict(extra or {})
        self.headers = dict(headers or {})


def _is_int(value) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def validate_username(raw) -> str:
    if not isinstance(raw, str):
        raise ApiError(400, "invalid_username", "username must be a string")
    username = raw.strip()
    if not USERNAME_RE.fullmatch(username):
        raise ApiError(
            400, "invalid_username",
            f"username must be {MIN_USERNAME_LEN}-{MAX_USERNAME_LEN} characters: letters, digits, '_', '.', '-', starting with a letter or digit",
        )
    return username


def validate_password(raw) -> str:
    if not isinstance(raw, str):
        raise ApiError(400, "invalid_password", "password must be a string")
    if len(raw) < MIN_PASSWORD_LEN or len(raw) > MAX_PASSWORD_LEN:
        raise ApiError(400, "invalid_password", f"password must be {MIN_PASSWORD_LEN}-{MAX_PASSWORD_LEN} characters")
    if not raw.strip():
        raise ApiError(400, "invalid_password", "password must not be blank")
    if len(raw.encode("utf-8")) > 512:
        raise ApiError(400, "invalid_password", "password is too long when UTF-8 encoded")
    return raw


def _has_forbidden_control(text: str, allow_layout: bool = False) -> bool:
    for ch in text:
        o = ord(ch)
        if o < 32 or o == 127:
            if allow_layout and ch in ("\n", "\r", "\t"):
                continue
            return True
    return False


def validate_name(raw) -> str:
    if not isinstance(raw, str):
        raise ApiError(400, "invalid_name", "name must be a string")
    name = unicodedata.normalize("NFC", raw.strip())
    if not 1 <= len(name) <= MAX_NAME_LEN:
        raise ApiError(400, "invalid_name", f"name must be 1-{MAX_NAME_LEN} characters")
    if _has_forbidden_control(name):
        raise ApiError(400, "invalid_name", "name must not contain control characters")
    return name


def validate_iso3(raw) -> str:
    if not isinstance(raw, str):
        raise ApiError(400, "invalid_iso3", "iso3 must be a string")
    iso3 = raw.strip()
    if not ISO3_RE.fullmatch(iso3):
        raise ApiError(400, "invalid_iso3", "iso3 must be exactly 3 uppercase ASCII letters")
    return iso3


def validate_source_url(raw) -> str:
    if not isinstance(raw, str):
        raise ApiError(400, "invalid_source_url", "source_url must be a string")
    url = raw.strip()
    if not 1 <= len(url) <= MAX_SOURCE_URL_LEN:
        raise ApiError(400, "invalid_source_url", f"source_url must be 1-{MAX_SOURCE_URL_LEN} characters")
    if any(ch.isspace() for ch in url) or _has_forbidden_control(url):
        raise ApiError(400, "invalid_source_url", "source_url must not contain whitespace or control characters")
    try:
        parsed = urlsplit(url)
        hostname = parsed.hostname
        parsed.port  # force port validation
    except ValueError:
        raise ApiError(400, "invalid_source_url", "source_url is not a valid URL")
    if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc or not hostname:
        raise ApiError(400, "invalid_source_url", "source_url must be an http:// or https:// URL")
    return url


def validate_comment(raw) -> str:
    if not isinstance(raw, str):
        raise ApiError(400, "invalid_comment", "comment must be a string")
    comment = unicodedata.normalize("NFC", raw.strip())
    if not 1 <= len(comment) <= MAX_COMMENT_LEN:
        raise ApiError(400, "invalid_comment", f"comment must be 1-{MAX_COMMENT_LEN} characters")
    if _has_forbidden_control(comment, allow_layout=True):
        raise ApiError(400, "invalid_comment", "comment contains control characters")
    return comment


def validate_unit_id(raw) -> str:
    if not isinstance(raw, str) or not UNIT_ID_RE.fullmatch(raw):
        raise ApiError(400, "invalid_unit_id", "unit_id has an invalid format")
    return raw


def validate_q(raw) -> str:
    if raw is None:
        return ""
    if not isinstance(raw, str):
        raise ApiError(400, "invalid_query", "q must be text")
    q = raw.strip()
    if len(q) > MAX_Q_LEN:
        raise ApiError(400, "invalid_query", f"q must be at most {MAX_Q_LEN} characters")
    if _has_forbidden_control(q, allow_layout=True):
        raise ApiError(400, "invalid_query", "q contains control characters")
    return q


def _validate_position(pos) -> None:
    if not isinstance(pos, list) or len(pos) != 2:
        raise ApiError(400, "invalid_geometry", "each coordinate position must be [longitude, latitude]")
    lon, lat = pos
    if isinstance(lon, bool) or isinstance(lat, bool):
        raise ApiError(400, "invalid_geometry", "coordinate values must be numbers, not booleans")
    if not isinstance(lon, (int, float)) or not isinstance(lat, (int, float)):
        raise ApiError(400, "invalid_geometry", "coordinate values must be numbers")
    if isinstance(lon, float) and not math.isfinite(lon):
        raise ApiError(400, "invalid_geometry", "coordinate values must be finite")
    if isinstance(lat, float) and not math.isfinite(lat):
        raise ApiError(400, "invalid_geometry", "coordinate values must be finite")
    if not (-180 <= lon <= 180):
        raise ApiError(400, "invalid_geometry", "longitude must be within [-180, 180]")
    if not (-90 <= lat <= 90):
        raise ApiError(400, "invalid_geometry", "latitude must be within [-90, 90]")


def _validate_ring(ring, state: dict) -> None:
    if not isinstance(ring, list):
        raise ApiError(400, "invalid_geometry", "linear ring must be a list of positions")
    state["rings"] += 1
    if state["rings"] > MAX_RINGS:
        raise ApiError(400, "geometry_too_large", f"geometry exceeds {MAX_RINGS} rings")
    if len(ring) < 4:
        raise ApiError(400, "invalid_geometry", "linear ring must contain at least 4 positions")
    for pos in ring:
        state["points"] += 1
        if state["points"] > MAX_COORDINATES:
            raise ApiError(400, "geometry_too_large", f"geometry exceeds {MAX_COORDINATES} coordinate positions")
        _validate_position(pos)
    if ring[0] != ring[-1]:
        raise ApiError(400, "invalid_geometry", "linear ring must be closed (first position equals last)")


def _validate_polygon_coords(poly, state: dict) -> None:
    if not isinstance(poly, list) or len(poly) < 1:
        raise ApiError(400, "invalid_geometry", "polygon must contain at least one linear ring")
    for ring in poly:
        _validate_ring(ring, state)


def validate_geometry(geo):
    """Validate a GeoJSON Polygon/MultiPolygon; return (normalized, packed_json, sha256)."""
    if Polygon is None or MultiPolygon is None:
        raise ApiError(500, "geometry_engine_unavailable", "Shapely geometry engine is unavailable")
    if not isinstance(geo, dict):
        raise ApiError(400, "invalid_geometry", "geometry must be a GeoJSON Polygon or MultiPolygon object")
    gtype = geo.get("type")
    if gtype not in ("Polygon", "MultiPolygon"):
        raise ApiError(400, "invalid_geometry", "geometry.type must be 'Polygon' or 'MultiPolygon'")
    coords = geo.get("coordinates")
    state = {"rings": 0, "points": 0}
    if gtype == "Polygon":
        _validate_polygon_coords(coords, state)
    else:
        if not isinstance(coords, list) or len(coords) < 1:
            raise ApiError(400, "invalid_geometry", "MultiPolygon must contain at least one polygon")
        if len(coords) > MAX_POLYGONS:
            raise ApiError(400, "geometry_too_large", f"geometry exceeds {MAX_POLYGONS} polygons")
        for poly in coords:
            _validate_polygon_coords(poly, state)

    normalized = {"type": gtype, "coordinates": coords}
    try:
        packed = json.dumps(normalized, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    except (ValueError, TypeError, RecursionError):
        raise ApiError(400, "invalid_geometry", "geometry cannot be serialized as JSON")
    packed_bytes = packed.encode("utf-8")
    if len(packed_bytes) > MAX_GEOMETRY_BYTES:
        raise ApiError(400, "geometry_too_large", f"geometry exceeds {MAX_GEOMETRY_BYTES} bytes")

    try:
        if gtype == "Polygon":
            geom = Polygon(coords[0], coords[1:])
        else:
            parts = [Polygon(poly[0], poly[1:]) for poly in coords]
            geom = MultiPolygon(parts)
    except Exception as exc:
        raise ApiError(400, "invalid_geometry", f"geometry could not be constructed: {type(exc).__name__}")
    try:
        if geom.is_empty:
            raise ApiError(400, "invalid_geometry", "geometry must not be empty")
        if not geom.is_valid:
            reason = explain_validity(geom) if explain_validity else "invalid geometry"
            reason = str(reason).replace("\n", " ")[:240]
            raise ApiError(400, "invalid_geometry", f"geometry is invalid: {reason}")
        if not (geom.area > 0):
            raise ApiError(400, "invalid_geometry", "geometry must have positive area")
    except ApiError:
        raise
    except Exception as exc:
        raise ApiError(400, "invalid_geometry", f"geometry validation failed: {type(exc).__name__}")
    digest = hashlib.sha256(packed_bytes).hexdigest()
    return normalized, packed, digest


def sanitize_public(value, data_root=None):
    """Recursively remove local filesystem paths from public metadata."""
    if isinstance(value, dict):
        out = {}
        for key, val in value.items():
            k = str(key)
            if k.lower() in ("data_root", "root", "absolute_path", "local_path", "db_path", "site_root"):
                continue
            if k.lower() in ("file", "files") and isinstance(val, str):
                # Public matrix entries expose the release filename only, regardless
                # of whether the adapter supplied POSIX, Windows, relative or absolute paths.
                out[k] = re.split(r"[\\/]", val.rstrip("\\/"))[-1]
            elif k.lower() in ("file", "files") and isinstance(val, (list, tuple)):
                out[k] = [
                    re.split(r"[\\/]", v.rstrip("\\/"))[-1] if isinstance(v, str) else sanitize_public(v, data_root)
                    for v in val
                ]
            else:
                out[k] = sanitize_public(val, data_root)
        return out
    if isinstance(value, (list, tuple)):
        return [sanitize_public(v, data_root) for v in value]
    if isinstance(value, str):
        s = value
        if data_root:
            root_str = str(data_root)
            s = s.replace(root_str, "").replace(root_str.replace("\\", "/"), "").replace(root_str.replace("/", "\\"), "")
        # Replace any remaining Windows drive-letter absolute path fragments with basename.
        def _basename(match):
            token = match.group(0)
            tail = re.split(r"[\\/]", token.rstrip("\\/"))[-1]
            return tail
        s = re.sub(r"[A-Za-z]:[\\/][^\s\"',;)\]]*", _basename, s)
        if re.match(r"^[A-Za-z]:[\\/]", s) or s.startswith("\\\\"):
            s = re.split(r"[\\/]", s.rstrip("\\/"))[-1]
        elif s.startswith("/") and not s.startswith("//") and len(s) > 1:
            s = re.split(r"/", s.rstrip("/"))[-1]
        return s
    if isinstance(value, (int, float, bool)) or value is None:
        return value
    return str(value)


# ---------------------------------------------------------------------------
# SQLite schema
# ---------------------------------------------------------------------------
SCHEMA_VERSION = "1"

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
INSERT OR IGNORE INTO meta(key, value) VALUES ('schema_version', '1');
INSERT OR IGNORE INTO meta(key, value) VALUES ('frozen', '0');

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    username_key TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS units (
    year INTEGER NOT NULL,
    level INTEGER NOT NULL,
    unit_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    action TEXT NOT NULL,
    name TEXT NOT NULL,
    iso3 TEXT NOT NULL,
    source_url TEXT NOT NULL,
    comment TEXT NOT NULL,
    username TEXT NOT NULL,
    user_id INTEGER,
    geometry_json TEXT,
    geometry_quality TEXT NOT NULL,
    geometry_sha256 TEXT,
    created_at TEXT NOT NULL,
    PRIMARY KEY (year, level, unit_id)
);

CREATE TABLE IF NOT EXISTS revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    year INTEGER NOT NULL,
    level INTEGER NOT NULL,
    unit_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    parent_version INTEGER NOT NULL,
    action TEXT NOT NULL,
    name TEXT NOT NULL,
    iso3 TEXT NOT NULL,
    source_url TEXT NOT NULL,
    comment TEXT NOT NULL,
    username TEXT NOT NULL,
    user_id INTEGER,
    geometry_json TEXT,
    geometry_sha256 TEXT,
    geometry_quality TEXT NOT NULL,
    geometry_changed INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(year, level, unit_id, version)
);
CREATE INDEX IF NOT EXISTS idx_revisions_lookup ON revisions(year, level, unit_id, version DESC);
CREATE INDEX IF NOT EXISTS idx_revisions_recent ON revisions(year, level, id DESC);

CREATE TRIGGER IF NOT EXISTS revisions_no_update
BEFORE UPDATE ON revisions
BEGIN
    SELECT RAISE(ABORT, 'revisions are immutable');
END;

CREATE TRIGGER IF NOT EXISTS revisions_no_delete
BEFORE DELETE ON revisions
BEGIN
    SELECT RAISE(ABORT, 'revisions are immutable');
END;

CREATE TABLE IF NOT EXISTS idempotency_keys (
    user_id INTEGER NOT NULL,
    key_hash TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    response_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, key_hash)
);
"""


def connect_db(db_path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(str(db_path), timeout=10.0, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 10000")
    conn.execute("PRAGMA synchronous = FULL")
    return conn


def init_db(db_path: Path) -> None:
    db_path = Path(db_path)
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), timeout=10.0, isolation_level=None)
    try:
        conn.execute("PRAGMA journal_mode = WAL")
        conn.execute("PRAGMA synchronous = FULL")
        conn.execute("PRAGMA busy_timeout = 10000")
        conn.executescript(SCHEMA_SQL)
        row = conn.execute("SELECT value FROM meta WHERE key='schema_version'").fetchone()
        if row is None:
            conn.execute("INSERT OR REPLACE INTO meta(key,value) VALUES('schema_version',?)", (SCHEMA_VERSION,))
        elif str(row[0]) != SCHEMA_VERSION:
            raise RuntimeError(f"unsupported community database schema version: {row[0]}")
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Service
# ---------------------------------------------------------------------------
class Service:
    def __init__(self, site_root, data_root, db_path, baseline=None, freeze_iso3=None, freeze_units=None):
        self.site_root = Path(site_root).resolve()
        self.data_root = Path(data_root).resolve()
        self.db_path = Path(db_path)
        self.quiet = os.environ.get("RDB_COMMUNITY_QUIET") == "1"
        self._baseline_lock = threading.RLock()

        if not self.data_root.is_dir():
            raise RuntimeError(f"data root not found: {self.data_root}")

        # Optional extra frozen scopes (CHN/TWN are always frozen).
        extra_iso3 = set()
        env_iso = os.environ.get("RDB_COMMUNITY_FROZEN_ISO3", "")
        for token in env_iso.split(","):
            token = token.strip().upper()
            if token:
                extra_iso3.add(token)
        if freeze_iso3:
            extra_iso3.update(str(x).strip().upper() for x in freeze_iso3 if str(x).strip())
        self.frozen_iso3 = set(FROZEN_ISO3) | extra_iso3

        self.frozen_units = set()
        env_units = os.environ.get("RDB_COMMUNITY_FROZEN_UNITS", "")
        for token in env_units.split(","):
            token = token.strip()
            if token:
                self.frozen_units.add(token)
        if freeze_units:
            self.frozen_units.update(str(x).strip() for x in freeze_units if str(x).strip())

        init_db(self.db_path)

        self.baseline_unavailable_reason = None
        if baseline is None:
            try:
                baseline = load_baseline(str(self.data_root))
            except Exception as exc:
                names = {cls.__name__ for cls in type(exc).__mro__}
                metadata = _read_v1_1_metadata(self.data_root)
                if metadata is None or not (names & {"DataRootError", "BaselineError"}):
                    raise
                baseline = None
                detail = sanitize_public(str(exc), self.data_root).strip() or "incomplete web GeoJSON baseline"
                self.baseline_unavailable_reason = (
                    "Published v1.1 web layers are unavailable: "
                    + detail
                    + ". Download the public web layers (see README) to enable release queries."
                )
        self.baseline = baseline

        self.availability_info = {}
        self.availability_error = None
        self.years = []
        self.baseline_pin = None
        self._load_availability()
        self._verify_or_record_baseline_pin()

    # ---- baseline helpers ----
    def _map_baseline_exception(self, exc) -> ApiError | None:
        names = {cls.__name__ for cls in type(exc).__mro__}
        message = sanitize_public(str(exc), self.data_root)[:500] or "baseline data error"
        if "AmbiguousUnitIdError" in names:
            return ApiError(409, "ambiguous_unit_id", "This unit_id is ambiguous in the published baseline and cannot be read or edited as a single unit.")
        if "InvalidQueryError" in names:
            return ApiError(400, "invalid_query", message)
        if "UnavailableDataError" in names:
            return ApiError(503, "baseline_unavailable", message)
        if "BaselineError" in names or "DataRootError" in names or "OutdatedDataRootError" in names:
            return ApiError(503, "baseline_error", message)
        return None

    def _baseline_unavailable_error(self) -> ApiError:
        return ApiError(
            503,
            "baseline_unavailable",
            self.baseline_unavailable_reason or "Published v1.1 web layers are unavailable.",
        )

    def _load_availability(self) -> None:
        if self.baseline is None:
            metadata = _read_v1_1_metadata(self.data_root) or {}
            anchors = metadata.get("anchors")
            if not isinstance(anchors, list) or not all(_is_int(y) for y in anchors) or not anchors:
                anchors = [2000, 2010, 2020, 2025]
            reason = self.baseline_unavailable_reason or "Published v1.1 web layers are unavailable."
            matrix = {
                str(level): {
                    str(year): {
                        "available": False,
                        "files": [],
                        "split_by_continent": level == 2,
                        "reason": reason,
                    }
                    for year in anchors
                }
                for level in (0, 1, 2)
            }
            self.availability_info = {
                "version": metadata.get("version") or "v1.1",
                "generated": metadata.get("generated"),
                "anchors": anchors,
                "levels": [0, 1, 2],
                "geometry_quality": "unavailable",
                "matrix": matrix,
                "metadata_only": True,
            }
            self.years = self._derive_years(self.availability_info)
            return
        availability = {}
        if hasattr(self.baseline, "availability"):
            try:
                with self._baseline_lock:
                    raw = self.baseline.availability()
                if isinstance(raw, dict):
                    availability = raw
            except Exception as exc:
                mapped = self._map_baseline_exception(exc)
                if mapped is not None:
                    raise RuntimeError(mapped.message) from exc
                raise
        self.availability_info = availability
        self.years = self._derive_years(availability)
        if not self.years:
            raise RuntimeError("baseline availability reports no years")

    def _compute_baseline_pin(self) -> dict:
        version = None
        if isinstance(self.availability_info, dict):
            version = self.availability_info.get("version")
        if version in (None, ""):
            version = getattr(self.baseline, "version", None)
        files = {}
        for name in BASELINE_PIN_FILES:
            path = self.data_root / name
            if path.is_file():
                h = hashlib.sha256()
                try:
                    with open(path, "rb") as fh:
                        while True:
                            chunk = fh.read(1 << 20)
                            if not chunk:
                                break
                            h.update(chunk)
                    files[name] = h.hexdigest()
                except OSError:
                    files[name] = None
            else:
                files[name] = None
        return {"version": "" if version is None else str(version), "files": files}

    def _verify_or_record_baseline_pin(self) -> None:
        """Pin the first-used release identity (version + small-file hashes) in meta.

        Refuse to start when an existing database is pointed at a different or
        outdated release root, so stored revisions cannot be recombined with
        geometry from another release.
        """
        current = self._compute_baseline_pin()
        conn = connect_db(self.db_path)
        try:
            conn.execute("BEGIN IMMEDIATE")
            try:
                rows = {
                    row["key"]: row["value"]
                    for row in conn.execute(
                        "SELECT key, value FROM meta WHERE key IN ('baseline_version','baseline_file_hashes')"
                    ).fetchall()
                }
                has_version = "baseline_version" in rows
                has_hashes = "baseline_file_hashes" in rows
                if not has_version and not has_hashes:
                    existing = conn.execute("SELECT COUNT(*) FROM revisions").fetchone()[0]
                    if existing:
                        raise RuntimeError(
                            "Community database contains revisions but has no baseline pin metadata. "
                            "Refusing to guess its release identity; use a fresh database or restore the matching backup."
                        )
                    conn.execute(
                        "INSERT OR REPLACE INTO meta(key, value) VALUES ('baseline_version', ?)",
                        (current["version"],),
                    )
                    conn.execute(
                        "INSERT OR REPLACE INTO meta(key, value) VALUES ('baseline_file_hashes', ?)",
                        (json.dumps(current["files"], sort_keys=True, separators=(",", ":")),),
                    )
                    conn.execute("COMMIT")
                    self.baseline_pin = current
                    return
                if not has_version or not has_hashes:
                    raise RuntimeError(
                        "Community database baseline pin metadata is incomplete. "
                        "Refusing to start to avoid mixing revisions from different releases."
                    )
                stored_version = rows["baseline_version"]
                try:
                    stored_files = json.loads(rows["baseline_file_hashes"])
                except Exception as exc:
                    raise RuntimeError(
                        "Community database baseline file hash pin is unreadable; refusing to start."
                    ) from exc
                if not isinstance(stored_files, dict):
                    raise RuntimeError("Community database baseline file hash pin is invalid; refusing to start.")
                if stored_version != current["version"]:
                    raise RuntimeError(
                        "Baseline release mismatch: this database is pinned to baseline version "
                        f"{stored_version!r}, but the configured data root reports version {current['version']!r}. "
                        "Refusing to mix community revisions across releases; point --data-root at the original "
                        "release or use a fresh database."
                    )
                diff_files = []
                for name in sorted(set(stored_files) | set(current["files"])):
                    if stored_files.get(name) != current["files"].get(name):
                        diff_files.append(name)
                if diff_files:
                    raise RuntimeError(
                        "Baseline release fingerprint mismatch: release/manifest file hashes differ from the "
                        "database's pinned baseline (" + ", ".join(diff_files) + "). Refusing to start so existing "
                        "revisions are not recombined with a different release; restore the original data root or "
                        "use a fresh database."
                    )
                conn.execute("COMMIT")
                self.baseline_pin = current
            except Exception:
                if conn.in_transaction:
                    conn.execute("ROLLBACK")
                raise
        finally:
            conn.close()

    def _derive_years(self, availability: dict) -> list[int]:
        years = set()

        def add_years(vals):
            for v in vals:
                try:
                    iv = int(v)
                except (TypeError, ValueError):
                    continue
                if 1800 <= iv <= 2200:
                    years.add(iv)

        anchors = availability.get("anchors") if isinstance(availability, dict) else None
        if isinstance(anchors, (list, tuple, set)):
            add_years(anchors)
        matrix = availability.get("matrix") if isinstance(availability, dict) else None
        if not years and isinstance(matrix, dict):
            for lvlmap in matrix.values():
                if isinstance(lvlmap, dict):
                    for y, info in lvlmap.items():
                        if isinstance(info, dict):
                            if info.get("available"):
                                add_years([y])
                        elif info:
                            add_years([y])
        if not years:
            attr = getattr(self.baseline, "years", None)
            if callable(attr):
                try:
                    attr = attr()
                except Exception:
                    attr = None
            if isinstance(attr, (list, tuple, set)):
                add_years(attr)
        if not years:
            # Fallback documented anchors for GTAmap.
            years = {2000, 2010, 2020, 2025}
        return sorted(years)

    @property
    def matrix(self) -> dict:
        m = self.availability_info.get("matrix") if isinstance(self.availability_info, dict) else None
        return m if isinstance(m, dict) else {}

    def level_year_available(self, level: int, year: int) -> bool:
        matrix = self.matrix
        if not matrix:
            return True
        lvlmap = None
        for key in (str(level), level, f"adm{level}", f"level{level}", f"level_{level}"):
            try:
                if key in matrix:
                    lvlmap = matrix[key]
                    break
            except TypeError:
                continue
        if not isinstance(lvlmap, dict):
            return False
        info = None
        for key in (str(year), year):
            try:
                if key in lvlmap:
                    info = lvlmap[key]
                    break
            except TypeError:
                continue
        if info is None:
            return False
        if isinstance(info, dict):
            return bool(info.get("available"))
        return bool(info)

    def availability_reason(self, level: int, year: int) -> str:
        matrix = self.matrix
        lvlmap = None
        for key in (str(level), level, f"adm{level}", f"level{level}", f"level_{level}"):
            try:
                if key in matrix:
                    lvlmap = matrix[key]
                    break
            except TypeError:
                continue
        if isinstance(lvlmap, dict):
            info = lvlmap.get(str(year), lvlmap.get(year))
            if isinstance(info, dict) and info.get("reason"):
                return sanitize_public(str(info["reason"]), self.data_root)[:200]
        return ""

    def validate_scope(self, year: int, level: int, check_available: bool = True) -> None:
        if year not in self.years:
            raise ApiError(400, "invalid_year", f"year must be one of {self.years}")
        if level not in (0, 1, 2):
            raise ApiError(400, "invalid_level", "level must be 0, 1 or 2")
        if (
            check_available
            and self.baseline is not None
            and not self.level_year_available(level, year)
        ):
            reason = self.availability_reason(level, year)
            msg = f"level {level} is not available for year {year}"
            if reason:
                msg += f": {reason}"
            raise ApiError(400, "level_unavailable", msg)

    def _baseline_call(self, fn, *args):
        try:
            with self._baseline_lock:
                return fn(*args)
        except ApiError:
            raise
        except Exception as exc:
            mapped = self._map_baseline_exception(exc)
            if mapped is not None:
                raise mapped from exc
            raise

    def baseline_get_feature(self, year: int, level: int, unit_id: str):
        if self.baseline is None:
            return None
        obj = self._baseline_call(self.baseline.get, year, level, unit_id)
        if obj is None:
            return None
        return normalize_feature(obj, year, level, unit_id)

    def baseline_search(self, year: int, level: int, q: str, limit: int):
        if self.baseline is None:
            raise self._baseline_unavailable_error()
        result = self._baseline_call(self.baseline.search, year, level, q, limit)
        if isinstance(result, dict):
            if isinstance(result.get("items"), list):
                result = result["items"]
            elif isinstance(result.get("features"), list):
                result = result["features"]
            else:
                result = []
        if not isinstance(result, (list, tuple)):
            result = []
        out = []
        for item in result:
            summary = normalize_search_item(item, year, level)
            if summary is not None:
                out.append(summary)
        return out

    def baseline_context(self, year: int):
        if self.baseline is None:
            raise self._baseline_unavailable_error()
        obj = self._baseline_call(self.baseline.context, year)
        if not isinstance(obj, dict):
            raise ApiError(503, "baseline_error", "baseline context is unavailable")
        features = obj.get("features")
        if not isinstance(features, list):
            features = []
        out = {"type": "FeatureCollection", "features": features}
        if "bbox" in obj:
            out["bbox"] = obj["bbox"]
        return out

    # ---- global freeze / protection ----
    def _meta_frozen(self, conn: sqlite3.Connection) -> bool:
        row = conn.execute("SELECT value FROM meta WHERE key='frozen'").fetchone()
        if row is None:
            return False
        return str(row[0]).strip().lower() in ("1", "true", "yes", "on")

    def is_globally_frozen(self) -> bool:
        env = os.environ.get("RDB_COMMUNITY_FREEZE", "").strip().lower()
        if env in ("1", "true", "yes", "on"):
            return True
        conn = connect_db(self.db_path)
        try:
            return self._meta_frozen(conn)
        finally:
            conn.close()

    def freeze_reason_for(self, year: int, level: int, unit_id: str | None, iso3: str | None, ambiguous: bool = False, protected_geometry: bool = False) -> str | None:
        if self.is_globally_frozen():
            return "service_frozen"
        if iso3 and iso3.upper() in self.frozen_iso3:
            return "frozen_jurisdiction"
        if unit_id and (unit_id in self.frozen_units or f"{year}:{level}:{unit_id}" in self.frozen_units):
            return "frozen_unit"
        if ambiguous:
            return "ambiguous_unit_id"
        if protected_geometry:
            return "protected_geometry"
        return None

    # ---- sessions ----
    def _session_from_cookie(self, conn: sqlite3.Connection, cookie_token: str | None):
        if not cookie_token or len(cookie_token) > 256:
            return None
        try:
            token_hash = hash_session_token(cookie_token)
        except Exception:
            return None
        now = utc_now_iso()
        row = conn.execute(
            "SELECT s.token_hash, s.expires_at, u.id AS user_id, u.username "
            "FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?",
            (token_hash,),
        ).fetchone()
        if row is None:
            return None
        if row["expires_at"] <= now:
            return None
        return {"user_id": row["user_id"], "username": row["username"], "token_hash": token_hash}

    def create_session(self, conn: sqlite3.Connection, user_id: int) -> str:
        token = secrets.token_urlsafe(32)
        now = utc_now_iso()
        expires = utc_after_iso(SESSION_TTL_SECONDS)
        conn.execute("DELETE FROM sessions WHERE expires_at <= ?", (now,))
        conn.execute(
            "INSERT INTO sessions(token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)",
            (hash_session_token(token), user_id, now, expires),
        )
        return token

    def cookie_header(self, token: str, clear: bool = False) -> str:
        if clear:
            return f"{SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"
        parts = [f"{SESSION_COOKIE}={token}", "Path=/", "HttpOnly", "SameSite=Lax", f"Max-Age={SESSION_TTL_SECONDS}"]
        if os.environ.get("RDB_COMMUNITY_SECURE_COOKIE") == "1":
            parts.append("Secure")
        return "; ".join(parts)

    # ---- API implementations ----
    def status_payload(self) -> dict:
        info = self.availability_info if isinstance(self.availability_info, dict) else {}
        matrix = info.get("matrix")
        sanitized_matrix = sanitize_public(matrix, self.data_root) if isinstance(matrix, dict) else {}
        payload = {
            "available": self.baseline is not None,
            "baseline_available": self.baseline is not None,
            "years": list(self.years),
            "levels": [0, 1, 2],
            "view": VIEW_NAME,
            "matrix": sanitized_matrix,
            "frozen": self.is_globally_frozen(),
        }
        if self.baseline is None:
            payload["unavailable_reason"] = self.baseline_unavailable_reason or "Published v1.1 web layers are unavailable."
        for key in ("version", "generated", "geometry_quality", "anchors"):
            if key in info:
                payload[key] = sanitize_public(info[key], self.data_root)
        if "geometry_quality" not in payload:
            payload["geometry_quality"] = "preview"
        return payload

    def register(self, body: dict):
        username = validate_username(body.get("username"))
        password = validate_password(body.get("password"))
        username_key = username.lower()
        password_hash = hash_password(password)
        now = utc_now_iso()
        conn = connect_db(self.db_path)
        try:
            conn.execute("BEGIN IMMEDIATE")
            try:
                existing = conn.execute("SELECT id FROM users WHERE username_key = ?", (username_key,)).fetchone()
                if existing is not None:
                    raise ApiError(409, "username_taken", "That username is already registered.")
                cur = conn.execute(
                    "INSERT INTO users(username, username_key, password_hash, created_at) VALUES (?,?,?,?)",
                    (username, username_key, password_hash, now),
                )
                user_id = cur.lastrowid
                token = self.create_session(conn, user_id)
                conn.execute("COMMIT")
            except ApiError:
                if conn.in_transaction:
                    conn.execute("ROLLBACK")
                raise
            except sqlite3.IntegrityError:
                if conn.in_transaction:
                    conn.execute("ROLLBACK")
                raise ApiError(409, "username_taken", "That username is already registered.")
            except Exception:
                if conn.in_transaction:
                    conn.execute("ROLLBACK")
                raise
            return {"username": username, "cookie": self.cookie_header(token)}
        finally:
            conn.close()

    def login(self, body: dict):
        username = validate_username(body.get("username"))
        password = validate_password(body.get("password"))
        username_key = username.lower()
        conn = connect_db(self.db_path)
        try:
            user = conn.execute(
                "SELECT id, username, password_hash FROM users WHERE username_key = ?", (username_key,)
            ).fetchone()
            if user is None:
                _dummy_password_check(password)
                raise ApiError(401, "invalid_credentials", "Invalid username or password.")
            if not verify_password(password, user["password_hash"]):
                raise ApiError(401, "invalid_credentials", "Invalid username or password.")
            conn.execute("BEGIN IMMEDIATE")
            try:
                token = self.create_session(conn, user["id"])
                conn.execute("COMMIT")
            except Exception:
                if conn.in_transaction:
                    conn.execute("ROLLBACK")
                raise
            return {"username": user["username"], "cookie": self.cookie_header(token)}
        finally:
            conn.close()

    def logout(self, cookie_token: str | None):
        if cookie_token:
            try:
                token_hash = hash_session_token(cookie_token)
            except Exception:
                token_hash = None
            if token_hash:
                conn = connect_db(self.db_path)
                try:
                    conn.execute("BEGIN IMMEDIATE")
                    try:
                        conn.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))
                        conn.execute("COMMIT")
                    except Exception:
                        if conn.in_transaction:
                            conn.execute("ROLLBACK")
                        raise
                finally:
                    conn.close()
        return {"cookie": self.cookie_header("", clear=True)}

    def me(self, cookie_token: str | None) -> dict:
        if not cookie_token:
            return {"username": None}
        conn = connect_db(self.db_path)
        try:
            sess = self._session_from_cookie(conn, cookie_token)
            return {"username": sess["username"] if sess else None}
        finally:
            conn.close()

    def get_context(self, year: int) -> dict:
        self.validate_scope(year, 0)
        return self.baseline_context(year)

    def list_units(self, year: int, level: int, q: str, limit: int) -> dict:
        self.validate_scope(year, level)
        baseline_items = self.baseline_search(year, level, q, limit)
        conn = connect_db(self.db_path)
        try:
            rows = conn.execute(
                "SELECT * FROM units WHERE year = ? AND level = ?", (year, level)
            ).fetchall()
        finally:
            conn.close()
        community_map = {row["unit_id"]: row for row in rows}
        q_cf = q.casefold() if q else ""

        combined = []
        seen = {}

        for summary in baseline_items:
            uid = summary["unit_id"]
            if uid in seen:
                prev = seen[uid]
                prev["ambiguous"] = True
                prev["editable"] = False
                if prev.get("editable_reason") is None:
                    prev["editable_reason"] = "ambiguous_unit_id"
                continue
            item = self._make_unit_item(year, level, uid, summary=summary, row=community_map.get(uid))
            if uid in community_map:
                community_map = {k: v for k, v in community_map.items() if k != uid}
            seen[uid] = item
            combined.append(item)

        # Community-created units and/or updated names matching q but not returned by baseline.search.
        extra = []
        for uid, row in community_map.items():
            if q_cf:
                hay = " ".join([str(row["name"]), str(row["iso3"]), str(uid)]).casefold()
                if q_cf not in hay:
                    continue
            extra.append(self._make_unit_item(year, level, uid, summary=None, row=row))
        extra.sort(key=lambda x: (str(x.get("name") or "").casefold(), str(x.get("unit_id"))))

        if q_cf:
            combined = [
                it for it in combined
                if q_cf in " ".join([str(it.get("name") or ""), str(it.get("iso3") or ""), str(it.get("unit_id") or "")]).casefold()
            ]
        combined.extend(extra)
        combined = combined[:limit]
        return {"items": combined}

    def _make_unit_item(self, year: int, level: int, uid: str, summary: dict | None, row: sqlite3.Row | None) -> dict:
        props = summary or {}
        name = props.get("name", "")
        iso3 = props.get("iso3", "")
        quality = props.get("geometry_quality", "preview")
        if quality not in ("preview", "full", "community"):
            quality = "preview"
        ambiguous = bool(props.get("ambiguous"))
        geometry_type = props.get("geometry_type") or props.get("geom_type")
        protected = bool(geometry_type and geometry_type not in EDITABLE_GEOMETRY_TYPES)
        editable_flag = props.get("editable")
        origin = "baseline"
        version = 0
        if row is not None:
            origin = "community"
            version = int(row["version"])
            name = row["name"]
            iso3 = row["iso3"]
            quality = row["geometry_quality"] if row["geometry_quality"] in ("preview", "full", "community") else "preview"
            if row["geometry_json"] is not None:
                quality = "community"
                protected = False
        reason = self.freeze_reason_for(year, level, uid, iso3, ambiguous=ambiguous, protected_geometry=protected)
        editable = reason is None and editable_flag is not False
        if reason is None and editable_flag is False:
            reason = "not_editable"
        item = {
            "unit_id": uid,
            "name": name,
            "iso3": iso3,
            "version": version,
            "snapshot_year": props.get("snapshot_year", year),
            "level": props.get("level", level),
            "geometry_quality": quality,
            "origin": origin,
            "editable": editable,
        }
        if reason is not None:
            item["editable_reason"] = reason
        if ambiguous:
            item["ambiguous"] = True
        return item

    def _unit_row(self, conn: sqlite3.Connection, year: int, level: int, unit_id: str):
        return conn.execute(
            "SELECT * FROM units WHERE year = ? AND level = ? AND unit_id = ?",
            (year, level, unit_id),
        ).fetchone()

    def _revision_row(self, conn: sqlite3.Connection, year: int, level: int, unit_id: str, version: int):
        return conn.execute(
            "SELECT * FROM revisions WHERE year = ? AND level = ? AND unit_id = ? AND version = ?",
            (year, level, unit_id, version),
        ).fetchone()

    def get_unit(self, year: int, level: int, unit_id: str, version_param: int | None) -> dict:
        self.validate_scope(year, level)
        conn = connect_db(self.db_path)
        try:
            row = self._unit_row(conn, year, level, unit_id)
            if self.baseline is None and (row is None or row["geometry_json"] is None):
                raise self._baseline_unavailable_error()
            latest = int(row["version"]) if row is not None else 0

            # Fetch baseline feature once. Ambiguous IDs raise ApiError(409).
            baseline_feat = self.baseline_get_feature(year, level, unit_id)

            if version_param is None:
                target_version = latest
            else:
                target_version = version_param

            if target_version == 0:
                if baseline_feat is None:
                    if version_param is not None and row is not None:
                        raise ApiError(404, "version_not_found", "Version 0 does not exist for this community-created unit.")
                    if version_param is not None:
                        raise ApiError(404, "version_not_found", "Version 0 does not exist for this unit.")
                    raise ApiError(404, "unit_not_found", "Unit not found.")
                feature = self._build_feature(
                    year, level, unit_id, baseline_feat,
                    name=baseline_feat["properties"].get("name", ""),
                    iso3=baseline_feat["properties"].get("iso3", ""),
                    geometry=baseline_feat.get("geometry"),
                    quality=baseline_feat["properties"].get("geometry_quality", "preview"),
                )
                return self._unit_response(
                    year, level, unit_id, feature, target_version, latest,
                    quality=feature["properties"]["geometry_quality"],
                    username=None, source_url=None, comment=None, created_at=None,
                    baseline_feat=baseline_feat, row=None, revision=None,
                )

            if target_version > latest:
                if row is None and baseline_feat is None:
                    raise ApiError(404, "unit_not_found", "Unit not found.")
                raise ApiError(404, "version_not_found", f"Version {target_version} does not exist; current version is {latest}.")
            target_rev = self._revision_row(conn, year, level, unit_id, target_version)
            if target_rev is None:
                raise ApiError(404, "version_not_found", f"Version {target_version} does not exist.")

            revisions = conn.execute(
                "SELECT * FROM revisions WHERE year = ? AND level = ? AND unit_id = ? AND version <= ? ORDER BY version ASC",
                (year, level, unit_id, target_version),
            ).fetchall()

            geom = None
            quality = None
            if baseline_feat is not None:
                geom = baseline_feat.get("geometry")
                quality = baseline_feat["properties"].get("geometry_quality", "preview")
                if quality not in ("preview", "full", "community"):
                    quality = "preview"
            for rev in revisions:
                if rev["geometry_json"] is not None:
                    try:
                        geom = json.loads(rev["geometry_json"])
                    except Exception:
                        raise ApiError(500, "revision_corrupt", "Stored revision geometry is unreadable.")
                    quality = rev["geometry_quality"] if rev["geometry_quality"] in ("preview", "full", "community") else "community"
            if geom is None:
                raise ApiError(503, "baseline_geometry_missing", "Geometry for this historical revision is unavailable.")
            if quality not in ("preview", "full", "community"):
                quality = "community"

            feature = self._build_feature(
                year, level, unit_id, baseline_feat,
                name=target_rev["name"], iso3=target_rev["iso3"],
                geometry=geom, quality=quality,
                revision_meta={
                    "version": int(target_rev["version"]),
                    "username": target_rev["username"],
                    "source_url": target_rev["source_url"],
                    "comment": target_rev["comment"],
                    "created_at": target_rev["created_at"],
                },
            )
            return self._unit_response(
                year, level, unit_id, feature, target_version, latest,
                quality=quality,
                username=target_rev["username"],
                source_url=target_rev["source_url"],
                comment=target_rev["comment"],
                created_at=target_rev["created_at"],
                baseline_feat=baseline_feat, row=row, revision=target_rev,
            )
        finally:
            conn.close()

    def _build_feature(self, year, level, unit_id, baseline_feat, name, iso3, geometry, quality, revision_meta=None):
        props = {}
        if baseline_feat is not None and isinstance(baseline_feat.get("properties"), dict):
            props.update(baseline_feat["properties"])
        if quality == "community":
            # The published area/confidence/source fields describe the old
            # baseline geometry. Never present them as measurements or
            # endorsements of a community-authored shape.
            for key in list(props.keys()):
                if key in BASELINE_SHAPE_DERIVED_KEYS or key.startswith(BASELINE_SHAPE_DERIVED_PREFIXES):
                    props.pop(key, None)
        props["name"] = name
        props["iso3"] = iso3
        props["unit_id"] = unit_id
        props["snapshot_year"] = year
        props["level"] = level
        props["geometry_quality"] = quality
        props["geometry_source"] = "community" if quality == "community" else "baseline"
        if revision_meta is not None:
            # Revision-side provenance is kept separate from baseline src_* fields.
            props["source_url"] = revision_meta.get("source_url")
            props["comment"] = revision_meta.get("comment")
            props["username"] = revision_meta.get("username")
            props["community_version"] = revision_meta.get("version")
            props["updated_at"] = revision_meta.get("created_at")
        out = {"type": "Feature", "properties": props, "geometry": geometry}
        if baseline_feat is not None:
            if "id" in baseline_feat:
                out["id"] = baseline_feat["id"]
            # A baseline bbox describes the baseline geometry only. For a
            # community-replaced shape it would be stale, so omit it rather
            # than returning a bounding box that contradicts the geometry.
            if quality != "community" and "bbox" in baseline_feat:
                out["bbox"] = baseline_feat["bbox"]
        return out

    def _unit_response(self, year, level, unit_id, feature, version, latest, quality, username, source_url, comment, created_at, baseline_feat, row, revision):
        geom = feature.get("geometry")
        geom_type = geom.get("type") if isinstance(geom, dict) else None
        protected = geom_type not in EDITABLE_GEOMETRY_TYPES
        reason = self.freeze_reason_for(year, level, unit_id, feature["properties"].get("iso3"), protected_geometry=protected)
        if reason is None and row is not None and row["geometry_json"] is None and protected:
            reason = "protected_geometry"
        editable = reason is None
        return {
            "feature": feature,
            "version": int(version),
            "current_version": int(latest),
            "is_latest": int(version) == int(latest),
            "geometry_quality": quality,
            "geometry_source": "community" if quality == "community" else "baseline",
            "has_baseline": baseline_feat is not None,
            "editable": editable,
            "editable_reason": reason,
            "frozen": reason is not None,
            "unit_id": unit_id,
            "year": year,
            "level": level,
            "username": username,
            "source_url": source_url,
            "comment": comment,
            "created_at": created_at,
        }

    def history(self, year: int, level: int, unit_id: str) -> dict:
        self.validate_scope(year, level)
        conn = connect_db(self.db_path)
        try:
            rows = conn.execute(
                "SELECT * FROM revisions WHERE year = ? AND level = ? AND unit_id = ? ORDER BY version ASC",
                (year, level, unit_id),
            ).fetchall()
            if self.baseline is None and not rows:
                raise self._baseline_unavailable_error()
            baseline_feat = self.baseline_get_feature(year, level, unit_id)
            if not rows and baseline_feat is None:
                raise ApiError(404, "unit_not_found", "Unit not found.")
            base_props = baseline_feat["properties"] if baseline_feat is not None else {}
            cur_name = base_props.get("name") if baseline_feat is not None else None
            cur_iso3 = base_props.get("iso3") if baseline_feat is not None else None
            base_quality = base_props.get("geometry_quality") if baseline_feat is not None else None
            if base_quality not in ("preview", "full", "community"):
                base_quality = "preview" if baseline_feat is not None else None
            cur_quality = base_quality
            items = []
            for rev in rows:
                changes = {}
                if cur_name != rev["name"]:
                    changes["name"] = {"before": cur_name, "after": rev["name"]}
                if cur_iso3 != rev["iso3"]:
                    changes["iso3"] = {"before": cur_iso3, "after": rev["iso3"]}
                geom_changed = bool(rev["geometry_changed"])
                rev_quality = rev["geometry_quality"] if rev["geometry_quality"] in ("preview", "full", "community") else None
                if geom_changed:
                    changes["geometry"] = {
                        "changed": True,
                        "before_quality": cur_quality,
                        "after_quality": rev_quality,
                    }
                item = {
                    "version": int(rev["version"]),
                    "parent_version": int(rev["parent_version"]),
                    "username": rev["username"],
                    "name": rev["name"],
                    "iso3": rev["iso3"],
                    "source_url": rev["source_url"],
                    "comment": rev["comment"],
                    "created_at": rev["created_at"],
                    "action": rev["action"],
                    "geometry_changed": geom_changed,
                    "geometry_quality": rev_quality,
                    "geometry_sha256": rev["geometry_sha256"],
                    "changes": changes,
                }
                items.append(item)
                cur_name = rev["name"]
                cur_iso3 = rev["iso3"]
                if geom_changed:
                    cur_quality = rev_quality
            items.reverse()
            return {"items": items}
        finally:
            conn.close()

    def recent(self, year: int | None, level: int | None, limit: int) -> dict:
        if year is not None:
            if year not in self.years:
                raise ApiError(400, "invalid_year", f"year must be one of {self.years}")
        if level is not None and level not in (0, 1, 2):
            raise ApiError(400, "invalid_level", "level must be 0, 1 or 2")
        if year is not None and level is not None:
            self.validate_scope(year, level)
        sql = (
            "SELECT u.*, r.source_url AS revision_source_url FROM units u JOIN revisions r "
            "ON r.year = u.year AND r.level = u.level AND r.unit_id = u.unit_id AND r.version = u.version "
            "WHERE 1=1"
        )
        params = []
        if year is not None:
            sql += " AND u.year = ?"
            params.append(year)
        if level is not None:
            sql += " AND u.level = ?"
            params.append(level)
        sql += " ORDER BY r.id DESC LIMIT ?"
        params.append(limit)
        conn = connect_db(self.db_path)
        try:
            rows = conn.execute(sql, params).fetchall()
        finally:
            conn.close()
        items = []
        for row in rows:
            reason = self.freeze_reason_for(row["year"], int(row["level"]), row["unit_id"], row["iso3"])
            quality = row["geometry_quality"] if row["geometry_quality"] in ("preview", "full", "community") else "preview"
            if row["geometry_json"] is not None:
                quality = "community"
            item = {
                "unit_id": row["unit_id"],
                "year": int(row["year"]),
                "level": int(row["level"]),
                "name": row["name"],
                "iso3": row["iso3"],
                "version": int(row["version"]),
                "username": row["username"],
                "created_at": row["created_at"],
                "action": row["action"],
                "geometry_quality": quality,
                "comment": row["comment"],
                "source_url": row["revision_source_url"],
                "editable": reason is None,
            }
            if reason is not None:
                item["editable_reason"] = reason
            items.append(item)
        return {"items": items}

    def _idempotency_lookup(self, conn: sqlite3.Connection, user_id: int, key_hash: str, request_hash: str):
        row = conn.execute(
            "SELECT request_hash, response_json FROM idempotency_keys WHERE user_id = ? AND key_hash = ?",
            (user_id, key_hash),
        ).fetchone()
        if row is None:
            return None
        if row["request_hash"] != request_hash:
            raise ApiError(
                409, "idempotency_key_conflict",
                "This Idempotency-Key was already used by this user with a different request payload.",
            )
        try:
            data = json.loads(row["response_json"])
        except Exception:
            raise ApiError(500, "idempotency_corrupt", "Stored idempotent response is unreadable.")
        if not isinstance(data, dict) or "unit_id" not in data or "version" not in data:
            raise ApiError(500, "idempotency_corrupt", "Stored idempotent response is invalid.")
        return data

    def create_or_update(self, body: dict, sess: dict, idempotency_key: str | None = None) -> dict:
        if not isinstance(body, dict):
            raise ApiError(400, "invalid_json", "JSON body must be an object.")
        required = {"year", "level", "unit_id", "expected_version", "name", "iso3", "source_url", "comment"}
        missing = sorted(k for k in required if k not in body)
        if missing:
            raise ApiError(400, "missing_field", f"Missing required field(s): {', '.join(missing)}")
        allowed = required | {"geometry"}
        unknown = sorted(k for k in body if k not in allowed)
        if unknown:
            raise ApiError(400, "unknown_field", f"Unknown field(s): {', '.join(unknown)}")

        year = body.get("year")
        if not _is_int(year):
            raise ApiError(400, "invalid_year", "year must be an integer")
        if year not in self.years:
            raise ApiError(400, "invalid_year", f"year must be one of {self.years}")
        level = body.get("level")
        if not _is_int(level):
            raise ApiError(400, "invalid_level", "level must be an integer")
        self.validate_scope(year, level)

        raw_uid = body.get("unit_id")
        if raw_uid is not None:
            unit_id = validate_unit_id(raw_uid)
            is_create = False
        else:
            unit_id = None
            is_create = True

        expected_version = body.get("expected_version")
        if not _is_int(expected_version) or expected_version < 0:
            raise ApiError(400, "invalid_expected_version", "expected_version must be a non-negative integer")
        if is_create and expected_version != 0:
            raise ApiError(400, "invalid_expected_version", "expected_version must be 0 when creating a unit")

        name = validate_name(body.get("name"))
        iso3 = validate_iso3(body.get("iso3"))
        source_url = validate_source_url(body.get("source_url"))
        comment = validate_comment(body.get("comment"))

        has_geometry = "geometry" in body
        geom_normalized = geom_packed = geom_sha = None
        if has_geometry:
            geom_normalized, geom_packed, geom_sha = validate_geometry(body.get("geometry"))
        elif is_create:
            raise ApiError(400, "geometry_required", "geometry is required when creating a new unit.")

        # Requested target iso3 is protected (covers create and changing iso3 to CHN/TWN).
        if iso3 in self.frozen_iso3:
            raise ApiError(403, "frozen_jurisdiction", f"ISO3 {iso3} is protected and cannot be created or modified.", {"reason": "frozen_jurisdiction"})

        idem_key_hash = idem_request_hash = None
        if idempotency_key is not None:
            try:
                idem_key_hash = hashlib.sha256(idempotency_key.encode("ascii")).hexdigest()
            except UnicodeEncodeError:
                raise ApiError(400, "invalid_idempotency_key", "Idempotency-Key must be ASCII.")
            canonical = json.dumps(body, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
            idem_request_hash = hashlib.sha256(canonical.encode("utf-8")).hexdigest()

        # Early read-only checks (also repeated inside the write transaction).
        conn = connect_db(self.db_path)
        try:
            if idem_key_hash is not None:
                prior = self._idempotency_lookup(conn, sess["user_id"], idem_key_hash, idem_request_hash)
                if prior is not None:
                    return prior
            if not is_create:
                row = self._unit_row(conn, year, level, unit_id)
                if self.baseline is None and (row is None or row["geometry_json"] is None):
                    raise self._baseline_unavailable_error()
                current_version = int(row["version"]) if row is not None else 0
                baseline_feat = self.baseline_get_feature(year, level, unit_id)
                if row is None and baseline_feat is None:
                    raise ApiError(404, "unit_not_found", "Unit not found.")
                existing_iso3 = row["iso3"] if row is not None else (baseline_feat["properties"].get("iso3") if baseline_feat is not None else "")
                existing_geom_type = None
                if row is not None and row["geometry_json"] is not None:
                    existing_geom_type = geom_normalized_type(row["geometry_json"]) or "Polygon"
                elif baseline_feat is not None and isinstance(baseline_feat.get("geometry"), dict):
                    existing_geom_type = baseline_feat["geometry"].get("type")
                protected = existing_geom_type not in EDITABLE_GEOMETRY_TYPES
                if existing_iso3 and existing_iso3.upper() in self.frozen_iso3:
                    raise ApiError(403, "frozen_jurisdiction", f"Unit {unit_id} belongs to protected ISO3 {existing_iso3} and cannot be modified.", {"reason": "frozen_jurisdiction"})
                if unit_id in self.frozen_units or f"{year}:{level}:{unit_id}" in self.frozen_units:
                    raise ApiError(403, "frozen_unit", f"Unit {unit_id} is frozen and cannot be modified.", {"reason": "frozen_unit"})
                if protected:
                    raise ApiError(403, "protected_geometry", f"Unit {unit_id} uses a {existing_geom_type or 'non-polygonal'} baseline geometry that is protected read-only.", {"reason": "protected_geometry"})
                if self.is_globally_frozen():
                    raise ApiError(403, "service_frozen", "The community service is frozen; only reading and version queries are allowed.", {"reason": "service_frozen"})
                if expected_version != current_version:
                    raise self._version_conflict(year, level, unit_id, expected_version, current_version, row, baseline_feat)
            else:
                if self.is_globally_frozen():
                    raise ApiError(403, "service_frozen", "The community service is frozen; only reading and version queries are allowed.", {"reason": "service_frozen"})
        finally:
            conn.close()

        # Generate a fresh community unit_id for creates.
        if unit_id is None:
            unit_id = self._generate_unit_id(year, level)

        now = utc_now_iso()
        action = "create" if is_create else "update"
        # Determine effective geometry/quality for metadata-only updates.
        conn = connect_db(self.db_path)
        try:
            conn.execute("BEGIN IMMEDIATE")
            try:
                if idem_key_hash is not None:
                    prior = self._idempotency_lookup(conn, sess["user_id"], idem_key_hash, idem_request_hash)
                    if prior is not None:
                        conn.execute("ROLLBACK")
                        return prior
                if self._meta_frozen(conn):
                    raise ApiError(403, "service_frozen", "The community service is frozen; only reading and version queries are allowed.", {"reason": "service_frozen"})
                row = self._unit_row(conn, year, level, unit_id)
                if is_create:
                    if row is not None:
                        # Extremely unlikely generated ID collision; retry is handled in caller only if needed.
                        raise ApiError(409, "unit_id_conflict", "Generated unit_id already exists; retry the request.")
                    current_version = 0
                    parent_version = 0
                    baseline_feat = None
                    action = "create"
                    new_geometry_json = geom_packed
                    new_sha = geom_sha
                    new_quality = "community"
                    geometry_changed = 1
                    effective_geometry_quality = "community"
                else:
                    if self.baseline is None and (row is None or row["geometry_json"] is None):
                        raise self._baseline_unavailable_error()
                    baseline_feat = self.baseline_get_feature(year, level, unit_id)
                    if row is None and baseline_feat is None:
                        raise ApiError(404, "unit_not_found", "Unit not found.")
                    if row is None and baseline_feat is not None:
                        existing_iso3 = baseline_feat["properties"].get("iso3", "")
                        existing_geom = baseline_feat.get("geometry")
                        existing_geom_type = existing_geom.get("type") if isinstance(existing_geom, dict) else None
                        base_quality = baseline_feat["properties"].get("geometry_quality", "preview")
                        if base_quality not in ("preview", "full", "community"):
                            base_quality = "preview"
                        has_community_geom = False
                        current_version = 0
                    else:
                        existing_iso3 = row["iso3"]
                        existing_geom = None
                        base_quality = None
                        has_community_geom = row["geometry_json"] is not None
                        if has_community_geom:
                            existing_geom_type = geom_normalized_type(row["geometry_json"]) or "Polygon"
                            base_quality = row["geometry_quality"] if row["geometry_quality"] in ("preview", "full", "community") else "community"
                        elif baseline_feat is not None:
                            existing_geom = baseline_feat.get("geometry")
                            existing_geom_type = existing_geom.get("type") if isinstance(existing_geom, dict) else None
                            bq = baseline_feat["properties"].get("geometry_quality", "preview")
                            base_quality = bq if bq in ("preview", "full", "community") else "preview"
                        else:
                            existing_geom_type = None
                            base_quality = row["geometry_quality"] if row["geometry_quality"] in ("preview", "full", "community") else "preview"
                        current_version = int(row["version"])
                    if existing_iso3 and existing_iso3.upper() in self.frozen_iso3:
                        raise ApiError(403, "frozen_jurisdiction", f"Unit {unit_id} belongs to protected ISO3 {existing_iso3} and cannot be modified.", {"reason": "frozen_jurisdiction"})
                    if unit_id in self.frozen_units or f"{year}:{level}:{unit_id}" in self.frozen_units:
                        raise ApiError(403, "frozen_unit", f"Unit {unit_id} is frozen and cannot be modified.", {"reason": "frozen_unit"})
                    protected = existing_geom_type not in EDITABLE_GEOMETRY_TYPES
                    if protected:
                        raise ApiError(403, "protected_geometry", f"Unit {unit_id} uses a {existing_geom_type or 'non-polygonal'} baseline geometry that is protected read-only.", {"reason": "protected_geometry"})
                    if expected_version != current_version:
                        raise self._version_conflict(year, level, unit_id, expected_version, current_version, row, baseline_feat)
                    parent_version = current_version
                    action = "update"
                    if has_geometry:
                        new_geometry_json = geom_packed
                        new_sha = geom_sha
                        new_quality = "community"
                        geometry_changed = 1
                        effective_geometry_quality = "community"
                    else:
                        # Metadata-only: keep existing community geometry or inherit baseline geometry.
                        if has_community_geom:
                            new_geometry_json = None  # revision inherits; units keeps geometry_json untouched
                            new_sha = None
                            new_quality = "community"
                            effective_geometry_quality = "community"
                        else:
                            new_geometry_json = None
                            new_sha = None
                            new_quality = base_quality or "preview"
                            effective_geometry_quality = new_quality
                        geometry_changed = 0
                    if row is not None and geometry_changed == 0 and new_geometry_json is None and has_community_geom:
                        # preserve geometry_sha256 in units; revision records no geometry change
                        pass
                new_version = current_version + 1
                if is_create and new_version != 1:
                    raise ApiError(500, "internal_error", "Invalid create version state.")

                # Immutable revision snapshot.
                conn.execute(
                    "INSERT INTO revisions(year, level, unit_id, version, parent_version, action, name, iso3, "
                    "source_url, comment, username, user_id, geometry_json, geometry_sha256, geometry_quality, "
                    "geometry_changed, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (
                        year, level, unit_id, new_version, parent_version, action, name, iso3,
                        source_url, comment, sess["username"], sess["user_id"],
                        new_geometry_json, new_sha, effective_geometry_quality, geometry_changed, now,
                    ),
                )

                if is_create or row is None:
                    # Version 1 row on a baseline unit or brand new unit.
                    conn.execute(
                        "INSERT INTO units(year, level, unit_id, version, action, name, iso3, source_url, comment, "
                        "username, user_id, geometry_json, geometry_quality, geometry_sha256, created_at) "
                        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                        (
                            year, level, unit_id, new_version, action, name, iso3, source_url, comment,
                            sess["username"], sess["user_id"], new_geometry_json, effective_geometry_quality,
                            new_sha, now,
                        ),
                    )
                else:
                    if new_geometry_json is not None:
                        unit_geometry_json = new_geometry_json
                        unit_geometry_sha = new_sha
                    else:
                        unit_geometry_json = row["geometry_json"]
                        unit_geometry_sha = row["geometry_sha256"]
                    cur = conn.execute(
                        "UPDATE units SET version=?, action=?, name=?, iso3=?, source_url=?, comment=?, "
                        "username=?, user_id=?, geometry_json=?, geometry_quality=?, geometry_sha256=?, created_at=? "
                        "WHERE year=? AND level=? AND unit_id=? AND version=?",
                        (
                            new_version, action, name, iso3, source_url, comment,
                            sess["username"], sess["user_id"], unit_geometry_json, effective_geometry_quality,
                            unit_geometry_sha, now, year, level, unit_id, current_version,
                        ),
                    )
                    if cur.rowcount != 1:
                        raise ApiError(409, "version_conflict", "Version conflict while saving; reload the unit and retry.")
                result_payload = {"unit_id": unit_id, "version": new_version}
                if idem_key_hash is not None:
                    conn.execute(
                        "INSERT INTO idempotency_keys(user_id, key_hash, request_hash, response_json, created_at) "
                        "VALUES (?,?,?,?,?)",
                        (
                            sess["user_id"], idem_key_hash, idem_request_hash,
                            json.dumps(result_payload, separators=(",", ":")), now,
                        ),
                    )
                conn.execute("COMMIT")
            except Exception:
                if conn.in_transaction:
                    conn.execute("ROLLBACK")
                raise
            return result_payload
        finally:
            conn.close()

    def _version_conflict(self, year, level, unit_id, expected, current, row, baseline_feat):
        current_info = {
            "version": current,
            "name": None,
            "iso3": None,
            "username": None,
            "source_url": None,
            "comment": None,
            "created_at": None,
        }
        if row is not None:
            current_info.update({
                "name": row["name"], "iso3": row["iso3"],
                "username": row["username"], "source_url": row["source_url"],
                "comment": row["comment"], "created_at": row["created_at"],
            })
        elif baseline_feat is not None:
            props = baseline_feat.get("properties", {})
            current_info["name"] = props.get("name")
            current_info["iso3"] = props.get("iso3")
        message = (
            f"Version conflict for {unit_id}: expected version {expected}, but current version is {current} "
            f"(latest server version is {current}). Reload the unit and retry; your change was not saved."
        )
        return ApiError(
            409, "version_conflict", message,
            {
                "unit_id": unit_id, "year": year, "level": level,
                "expected_version": expected,
                "current_version": current,
                "current": current_info,
            },
        )

    def _generate_unit_id(self, year: int, level: int) -> str:
        for _ in range(20):
            candidate = "c_" + secrets.token_hex(8)
            conn = connect_db(self.db_path)
            try:
                exists = conn.execute("SELECT 1 FROM units WHERE unit_id = ? LIMIT 1", (candidate,)).fetchone()
            finally:
                conn.close()
            if exists is not None:
                continue
            # Also avoid a collision with baseline IDs in any scope.
            try:
                b = self.baseline_get_feature(year, level, candidate)
            except ApiError:
                b = None
            if b is None:
                return candidate
        raise ApiError(500, "unit_id_generation_failed", "Could not allocate a new unit_id")

    # ---- static path resolution ----
    def resolve_static(self, raw_path: str):
        """Return (file_path, display_name) for a public static path or None."""
        if not raw_path.startswith("/"):
            return None
        try:
            path = unquote(raw_path, errors="strict")
        except UnicodeDecodeError:
            raise ApiError(400, "bad_path", "Invalid URL encoding")
        if "\x00" in path or "\\" in path:
            raise ApiError(400, "bad_path", "Invalid path")
        if len(path) > 4096:
            raise ApiError(414, "uri_too_long", "Request path is too long")
        segments = path.split("/")
        for seg in segments:
            if seg in ("..", "."):
                raise ApiError(400, "bad_path", "Path traversal is not allowed")
            if seg.startswith(".") and seg not in ("",):
                raise ApiError(404, "not_found", "Not found")
        parts = [s for s in segments if s != ""]
        if not parts:
            parts = ["index.html"]

        if parts[0] == "data":
            if len(parts) < 2:
                return None
            data_parts = parts[1:]
            if len(data_parts) == 1:
                if data_parts[0] not in DATA_ROOT_FILES:
                    return None
            elif data_parts[0] in DATA_ROOT_DIRS:
                if data_parts[0] == "global" and Path(data_parts[-1]).suffix.lower() not in (".geoparquet", ".parquet"):
                    return None
            else:
                return None
            candidate = self.data_root.joinpath(*data_parts)
            try:
                resolved = candidate.resolve(strict=False)
                base = self.data_root.resolve()
                if not _is_relative_to(resolved, base) or not resolved.is_file():
                    return None
            except OSError:
                return None
            return resolved

        # Site public files
        if len(parts) == 1:
            name = parts[0]
            if name in ROOT_PUBLIC_FILES or name in ROOT_PUBLIC_MD:
                candidate = self.site_root / name
            elif name.endswith(".html"):
                candidate = self.site_root / name
            elif "." not in name:
                candidate = self.site_root / (name + ".html")
            else:
                return None
        elif parts[0] == "open-data":
            if len(parts) < 2:
                return None
            name = parts[-1]
            if Path(name).suffix.lower() not in OPEN_DATA_EXTS:
                return None
            candidate = self.site_root.joinpath(*parts)
        elif parts[0] == "assets":
            if len(parts) < 2:
                return None
            name = parts[-1]
            ext = Path(name).suffix.lower()
            rel = "/".join(parts)
            if name.lower().endswith(".bak"):
                return None
            if ext not in ASSET_EXTS and rel not in VENDORED_PUBLIC_FILES:
                return None
            candidate = self.site_root.joinpath(*parts)
        elif parts[0] == "docs":
            if len(parts) < 2:
                return None
            name = parts[-1]
            ext = Path(name).suffix.lower()
            if ext == ".html":
                candidate = self.site_root.joinpath(*parts)
            elif ext == ".md" and len(parts) == 2 and name in DOC_PUBLIC_MD:
                candidate = self.site_root.joinpath(*parts)
            else:
                return None
        else:
            return None

        try:
            resolved = candidate.resolve(strict=False)
            base = self.site_root.resolve()
            if not _is_relative_to(resolved, base) or not resolved.is_file():
                return None
        except OSError:
            return None
        return resolved


def _is_relative_to(path: Path, base: Path) -> bool:
    try:
        path.relative_to(base)
        return True
    except ValueError:
        return False


def geom_normalized_type(geometry_json: str | None) -> str | None:
    if not geometry_json:
        return None
    try:
        obj = json.loads(geometry_json)
        if isinstance(obj, dict):
            return obj.get("type")
    except Exception:
        return None
    return None


def normalize_feature(obj, year: int, level: int, unit_id: str):
    if not isinstance(obj, dict):
        return None
    if obj.get("type") == "Feature":
        props = obj.get("properties")
        geom = obj.get("geometry")
        out = {"type": "Feature", "properties": dict(props) if isinstance(props, dict) else {}, "geometry": geom}
        if "id" in obj:
            out["id"] = obj["id"]
        if "bbox" in obj:
            out["bbox"] = obj["bbox"]
    elif "properties" in obj and "geometry" in obj:
        props = obj.get("properties")
        out = {"type": "Feature", "properties": dict(props) if isinstance(props, dict) else {}, "geometry": obj.get("geometry")}
    elif obj.get("type") in ("Polygon", "MultiPolygon", "GeometryCollection", "Point", "LineString", "MultiPoint", "MultiLineString"):
        out = {"type": "Feature", "properties": {}, "geometry": {"type": obj.get("type"), "coordinates": obj.get("coordinates")}}
    else:
        return None
    props = out["properties"]
    props.setdefault("name", "")
    props.setdefault("iso3", "")
    props.setdefault("unit_id", unit_id)
    props.setdefault("snapshot_year", year)
    props.setdefault("level", level)
    q = props.get("geometry_quality")
    if q not in ("preview", "full", "community"):
        props["geometry_quality"] = "preview"
    return out


def normalize_search_item(item, year: int, level: int):
    if not isinstance(item, dict):
        return None
    props = item.get("properties") if isinstance(item.get("properties"), dict) else item
    uid = props.get("unit_id") or item.get("unit_id")
    if not isinstance(uid, str) or not uid:
        return None
    summary = {
        "unit_id": uid,
        "name": props.get("name", ""),
        "iso3": props.get("iso3", ""),
        "snapshot_year": props.get("snapshot_year", year),
        "level": props.get("level", level),
        "geometry_quality": props.get("geometry_quality", "preview"),
    }
    for key in ("ambiguous", "editable", "geometry_type", "geom_type", "protected"):
        if key in props:
            summary[key] = props[key]
    return summary


# ---------------------------------------------------------------------------
# Baseline module loader
# ---------------------------------------------------------------------------
def _load_module_from_path(module_name: str, module_path: Path):
    """Load a Python module by path, registering it in sys.modules first.

    Registering before exec_module matters for dataclasses (they look the
    module up in sys.modules while the class body executes), and loading by
    __file__ keeps the service runnable under ``python -I`` where the script
    directory is not automatically added to sys.path.
    """
    spec = importlib.util.spec_from_file_location(module_name, str(module_path))
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot load module: {module_path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[module_name] = module
    try:
        spec.loader.exec_module(module)
    except Exception:
        sys.modules.pop(module_name, None)
        raise
    return module


def _read_v1_1_metadata(data_root) -> dict | None:
    """Return stats.json only when the data root carries a valid v1.1 release marker."""
    stats_path = Path(data_root) / "stats.json"
    if not stats_path.is_file():
        return None
    try:
        stats = json.loads(stats_path.read_text(encoding="utf-8"))
    except Exception:
        return None
    if not isinstance(stats, dict) or stats.get("version") != "v1.1":
        return None
    return stats


def load_baseline(data_root: str):
    override = os.environ.get("RDB_COMMUNITY_BASELINE_FILE")
    if override:
        module = _load_module_from_path("rdb_community_baseline_override", Path(override))
    else:
        module_path = Path(__file__).resolve().parent / "baseline.py"
        if not module_path.is_file():
            raise RuntimeError(f"community baseline adapter not found: {module_path.name}")
        # Reuse an already-imported sibling module if this process loaded it.
        module = sys.modules.get("rdb_community_baseline_local")
        if module is None:
            module = _load_module_from_path("rdb_community_baseline_local", module_path)
    cls = getattr(module, "Baseline", None)
    if cls is None:
        raise RuntimeError("baseline module does not expose Baseline")
    return cls(data_root)


# ---------------------------------------------------------------------------
# HTTP layer
# ---------------------------------------------------------------------------
class CommunityHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 64

    def __init__(self, server_address, handler_class, service: Service):
        super().__init__(server_address, handler_class)
        self.service = service


class CommunityHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "RDBCommunity/1.0"
    sys_version = ""

    @property
    def service(self) -> Service:
        return self.server.service

    def log_message(self, fmt, *args):
        if not getattr(self.service, "quiet", False):
            sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))

    # ---- generic helpers ----
    def _headers_common(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")

    def send_json(self, status: int, payload, extra_headers=None):
        try:
            data = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
        except Exception:
            data = b'{"error":"internal_error","message":"Response encoding failed"}'
            status = 500
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self._headers_common()
        for key, value in (extra_headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def send_api_error(self, err: ApiError):
        payload = {"error": err.code, "message": err.message}
        payload.update(err.extra)
        self.send_json(err.status, payload, err.headers)

    def send_text(self, status: int, text: str, extra_headers=None):
        data = text.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self._headers_common()
        for key, value in (extra_headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def _cookie_token(self) -> str | None:
        raw = self.headers.get("Cookie")
        if not raw:
            return None
        for piece in raw.split(";"):
            piece = piece.strip()
            if not piece or "=" not in piece:
                continue
            name, value = piece.split("=", 1)
            if name.strip() == SESSION_COOKIE:
                value = value.strip().strip('"')
                return value or None
        return None

    def _query_map(self, parsed):
        return parse_qs(parsed.query, keep_blank_values=True)

    def _query_str(self, qmap, name, required=True, default=None):
        vals = qmap.get(name)
        if vals is None:
            if required:
                raise ApiError(400, "invalid_query", f"Missing query parameter: {name}")
            return default
        if len(vals) != 1:
            raise ApiError(400, "invalid_query", f"Duplicate query parameter: {name}")
        return vals[0]

    def _query_int(self, qmap, name, required=True, default=None, minv=None, maxv=None, code="invalid_query"):
        raw = self._query_str(qmap, name, required=required, default=default)
        if raw is None:
            return None
        if isinstance(raw, int):
            value = raw
        else:
            raw = str(raw).strip()
            if not DIGITS_RE.fullmatch(raw) or len(raw) > 12:
                raise ApiError(400, code, f"{name} must be a non-negative integer")
            value = int(raw)
        if minv is not None and value < minv:
            raise ApiError(400, code, f"{name} must be at least {minv}")
        if maxv is not None and value > maxv:
            raise ApiError(400, code, f"{name} must be at most {maxv}")
        return value

    def _origin_from_headers(self) -> str | None:
        origin = self.headers.get("Origin")
        if origin is not None:
            return origin
        referer = self.headers.get("Referer")
        if referer is not None:
            return referer
        return None

    def _validate_host_and_origin(self, require_origin: bool):
        host_header = self.headers.get("Host")
        parsed_host = parse_authority(host_header)
        if parsed_host is None:
            raise ApiError(403, "invalid_host", "A valid Host header is required.")
        hostname, port = parsed_host
        bound_host, bound_port = self.server.server_address[:2]
        try:
            bound_port = int(bound_port)
        except Exception:
            bound_port = None
        if port is None:
            if bound_port != 80:
                raise ApiError(403, "invalid_host", "Host header must include the service port.")
            port = 80
        if bound_port is not None and port != bound_port:
            raise ApiError(403, "invalid_host", "Host header port does not match this service.")
        allowed_names = {"localhost", "127.0.0.1", "::1"}
        if bound_host and str(bound_host) not in ("0.0.0.0", "::"):
            allowed_names.add(str(bound_host).lower())
        else:
            allowed_names = None  # deliberately bound to a wildcard address
        if allowed_names is not None and hostname.lower() not in allowed_names:
            raise ApiError(403, "invalid_host", "Host header is not allowed for this local service.")

        if not require_origin:
            return
        sec_fetch = self.headers.get("Sec-Fetch-Site")
        if sec_fetch is not None and sec_fetch.strip().lower() not in ("same-origin", "none"):
            raise ApiError(403, "cross_origin_forbidden", "Cross-site write requests are not allowed.")
        origin_value = self._origin_from_headers()
        if not origin_value:
            raise ApiError(403, "cross_origin_forbidden", "Write requests must include a same-origin Origin or Referer header.")
        parsed_origin = parse_origin_authority(origin_value)
        if parsed_origin is None:
            raise ApiError(403, "cross_origin_forbidden", "Write request origin is invalid.")
        scheme, o_hostname, o_port = parsed_origin
        if scheme != "http" or o_hostname.lower() != hostname.lower() or o_port != port:
            raise ApiError(403, "cross_origin_forbidden", "Write request origin does not match this service.")

    def _read_json_body(self, allow_empty=False) -> dict:
        ctype = self.headers.get("Content-Type", "")
        if ctype.split(";", 1)[0].strip().lower() != "application/json":
            raise ApiError(415, "unsupported_media_type", "Content-Type must be application/json.")
        te = self.headers.get("Transfer-Encoding")
        if te and te.strip().lower() != "identity":
            raise ApiError(400, "invalid_request", "Transfer-Encoding is not supported; send Content-Length.")
        cl_header = self.headers.get("Content-Length")
        if cl_header is None:
            raise ApiError(411, "length_required", "Content-Length is required.")
        cl_text = cl_header.strip()
        if not DIGITS_RE.fullmatch(cl_text) or len(cl_text) > 12:
            raise ApiError(400, "invalid_request", "Content-Length is invalid.")
        length = int(cl_text)
        if length > MAX_REQUEST_BYTES:
            self.close_connection = True
            raise ApiError(413, "payload_too_large", f"Request body exceeds {MAX_REQUEST_BYTES} bytes.")
        if length == 0:
            if allow_empty:
                return {}
            raise ApiError(400, "invalid_json", "Request body must be a JSON object.")
        try:
            raw = self.rfile.read(length)
        except Exception:
            raise ApiError(400, "invalid_request", "Could not read request body.")
        if len(raw) != length:
            raise ApiError(400, "invalid_request", "Incomplete request body.")
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            raise ApiError(400, "invalid_json", "Request body must be UTF-8 JSON.")
        try:
            obj = strict_json_loads(text)
        except (ValueError, RecursionError) as exc:
            msg = str(exc)
            if "duplicate JSON key" in msg:
                raise ApiError(400, "invalid_json", "Duplicate JSON keys are not allowed.")
            if "non-finite JSON number" in msg:
                raise ApiError(400, "invalid_json", "NaN/Infinity are not allowed in JSON.")
            raise ApiError(400, "invalid_json", "Request body is not valid JSON.")
        if not isinstance(obj, dict):
            raise ApiError(400, "invalid_json", "JSON body must be an object.")
        return obj

    # ---- dispatch ----
    def _handle(self, method: str):
        try:
            if len(self.path) > 4096:
                raise ApiError(414, "uri_too_long", "Request URL is too long.")
            try:
                parsed = urlsplit(self.path)
            except ValueError:
                raise ApiError(400, "bad_request", "Invalid request URL.")
            path = parsed.path
            if path.startswith("/api/"):
                self._handle_api(method, path, parsed)
            elif method in ("GET", "HEAD"):
                self._validate_host_and_origin(require_origin=False)
                self._serve_static(parsed, head_only=(method == "HEAD"))
            else:
                self._validate_host_and_origin(require_origin=False)
                self.send_text(405, "Method Not Allowed\n", {"Allow": "GET, HEAD"})
        except ApiError as err:
            if self.path.startswith("/api/"):
                try:
                    self.send_api_error(err)
                except Exception:
                    pass
            else:
                try:
                    self.send_text(err.status, err.message + "\n")
                except Exception:
                    pass
        except Exception:
            if not getattr(self.service, "quiet", False):
                traceback.print_exc()
            try:
                if self.path.startswith("/api/"):
                    self.send_json(500, {"error": "internal_error", "message": "Internal server error."})
                else:
                    self.send_text(500, "Internal Server Error\n")
            except Exception:
                pass

    def do_GET(self):
        self._handle("GET")

    def do_HEAD(self):
        self._handle("HEAD")

    def do_POST(self):
        self._handle("POST")

    def do_PUT(self):
        self._handle("PUT")

    def do_PATCH(self):
        self._handle("PATCH")

    def do_DELETE(self):
        self._handle("DELETE")

    def do_OPTIONS(self):
        self._handle("OPTIONS")

    def _handle_api(self, method: str, path: str, parsed):
        if path.startswith(API_PREFIX + "/"):
            route = path[len(API_PREFIX):]
        elif path == API_PREFIX:
            route = ""
        else:
            raise ApiError(404, "not_found", "API endpoint not found.")
        if len(route) > 1 and route.endswith("/"):
            route = route[:-1]

        get_routes = {"/status", "/me", "/context", "/units", "/unit", "/history", "/recent"}
        post_routes = {"/register", "/login", "/logout", "/changes"}

        if method in ("GET", "HEAD"):
            if route in post_routes:
                raise ApiError(405, "method_not_allowed", "Method not allowed for this endpoint.", headers={"Allow": "POST"})
            if method == "HEAD":
                raise ApiError(405, "method_not_allowed", "HEAD is not supported for API endpoints.", headers={"Allow": "GET"})
            if route not in get_routes:
                raise ApiError(404, "not_found", "API endpoint not found.")
        elif method == "POST":
            if route in get_routes:
                raise ApiError(405, "method_not_allowed", "Method not allowed for this endpoint.", headers={"Allow": "GET"})
            if route not in post_routes:
                raise ApiError(404, "not_found", "API endpoint not found.")
            # Read body before validating origin? No: same-origin first, then body.
        else:
            raise ApiError(405, "method_not_allowed", "Method not allowed.", headers={"Allow": "GET, POST"})

        self._validate_host_and_origin(require_origin=(method == "POST"))

        if method == "GET":
            self._handle_api_get(route, parsed)
        elif method == "POST":
            self._handle_api_post(route)

    def _handle_api_get(self, route: str, parsed):
        qmap = self._query_map(parsed)
        svc = self.service
        if route == "/status":
            self.send_json(200, svc.status_payload())
            return
        if route == "/me":
            self.send_json(200, svc.me(self._cookie_token()))
            return
        if route == "/context":
            year = self._query_int(qmap, "year", code="invalid_year")
            self.send_json(200, svc.get_context(year))
            return
        if route == "/units":
            year = self._query_int(qmap, "year", code="invalid_year")
            level = self._query_int(qmap, "level", code="invalid_level")
            q = validate_q(self._query_str(qmap, "q", required=False, default=""))
            limit = self._query_int(qmap, "limit", required=False, default=DEFAULT_LIMIT, minv=1, maxv=MAX_LIMIT, code="invalid_limit")
            self.send_json(200, svc.list_units(year, level, q, limit))
            return
        if route == "/unit":
            year = self._query_int(qmap, "year", code="invalid_year")
            level = self._query_int(qmap, "level", code="invalid_level")
            uid = validate_unit_id(self._query_str(qmap, "id"))
            version = self._query_int(qmap, "version", required=False, default=None, minv=0, code="invalid_version")
            self.send_json(200, svc.get_unit(year, level, uid, version))
            return
        if route == "/history":
            year = self._query_int(qmap, "year", code="invalid_year")
            level = self._query_int(qmap, "level", code="invalid_level")
            uid = validate_unit_id(self._query_str(qmap, "id"))
            self.send_json(200, svc.history(year, level, uid))
            return
        if route == "/recent":
            year = self._query_int(qmap, "year", required=False, default=None, code="invalid_year")
            level = self._query_int(qmap, "level", required=False, default=None, code="invalid_level")
            limit = self._query_int(qmap, "limit", required=False, default=DEFAULT_RECENT_LIMIT, minv=1, maxv=MAX_RECENT_LIMIT, code="invalid_limit")
            self.send_json(200, svc.recent(year, level, limit))
            return
        raise ApiError(404, "not_found", "API endpoint not found.")

    def _handle_api_post(self, route: str):
        svc = self.service
        if route == "/logout":
            body = self._read_json_body(allow_empty=True)
            if body:
                unknown = sorted(body.keys())
                raise ApiError(400, "unknown_field", f"Unknown field(s): {', '.join(unknown)}")
            result = svc.logout(self._cookie_token())
            cookie = result.pop("cookie")
            self.send_json(200, result, {"Set-Cookie": cookie})
            return
        if route in ("/register", "/login"):
            body = self._read_json_body()
            allowed = {"username", "password"}
            unknown = sorted(k for k in body if k not in allowed)
            if unknown:
                raise ApiError(400, "unknown_field", f"Unknown field(s): {', '.join(unknown)}")
            if "username" not in body:
                raise ApiError(400, "missing_field", "Missing required field(s): username")
            if "password" not in body:
                raise ApiError(400, "missing_field", "Missing required field(s): password")
            result = svc.register(body) if route == "/register" else svc.login(body)
            cookie = result.pop("cookie")
            self.send_json(200, result, {"Set-Cookie": cookie})
            return
        if route == "/changes":
            body = self._read_json_body()
            # Authenticate strictly from the session cookie; never from request fields/headers.
            token = self._cookie_token()
            conn = connect_db(self.db_path_for_auth())
            try:
                sess = svc._session_from_cookie(conn, token)
            finally:
                conn.close()
            if sess is None:
                raise ApiError(401, "auth_required", "You must be logged in to submit changes.")
            idem_key = None
            idem_header = self.headers.get("Idempotency-Key")
            if idem_header is not None:
                if not IDEMPOTENCY_KEY_RE.fullmatch(idem_header):
                    raise ApiError(
                        400, "invalid_idempotency_key",
                        "Idempotency-Key must be 1-128 ASCII characters: letters, digits, '_', '.', ':' or '-'.",
                    )
                idem_key = idem_header
            result = svc.create_or_update(body, sess, idempotency_key=idem_key)
            self.send_json(200, result)
            return
        raise ApiError(404, "not_found", "API endpoint not found.")

    def db_path_for_auth(self):
        return self.service.db_path

    # ---- static serving ----
    def _serve_static(self, parsed, head_only: bool):
        svc = self.service
        try:
            file_path = svc.resolve_static(parsed.path)
        except ApiError as err:
            self.send_text(err.status, err.message + "\n")
            return
        if file_path is None:
            self.send_text(404, "Not found\n")
            return
        try:
            stat = file_path.stat()
        except OSError:
            self.send_text(404, "Not found\n")
            return
        if not stat.st_size >= 0:
            self.send_text(404, "Not found\n")
            return
        size = int(stat.st_size)
        ctype = CONTENT_TYPES.get(file_path.suffix.lower())
        if not ctype and file_path.name == "LICENSE":
            ctype = "text/plain; charset=utf-8"
        if not ctype:
            ctype = mimetypes.guess_type(str(file_path))[0] or "application/octet-stream"

        range_header = self.headers.get("Range")
        status = 200
        start = 0
        end = size - 1
        if range_header is not None:
            parsed_range = self._parse_range_header(range_header, size)
            if parsed_range is None:
                self.send_response(416)
                self.send_header("Content-Length", "0")
                self.send_header("Content-Range", f"bytes */{size}")
                self.send_header("Accept-Ranges", "bytes")
                self._headers_common()
                self.end_headers()
                return
            start, end = parsed_range
            status = 206
            length = end - start + 1
        else:
            length = size

        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(length))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-cache")
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self._headers_common()
        self.end_headers()

        if head_only:
            return
        if length == 0:
            return
        try:
            with open(file_path, "rb") as fh:
                if start:
                    fh.seek(start)
                remaining = length
                while remaining > 0:
                    chunk = fh.read(min(65536, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
        except (BrokenPipeError, ConnectionResetError, OSError):
            self.close_connection = True

    def _parse_range_header(self, header_value: str, size: int):
        if not isinstance(header_value, str):
            return None
        value = header_value.strip()
        if not value.lower().startswith("bytes="):
            return None
        spec = value[len("bytes="):].strip()
        if "," in spec:
            return None  # multiple ranges not supported; do not silently downgrade
        match = RANGE_RE.fullmatch(spec)
        if not match:
            return None
        if size <= 0:
            return None
        start_s, end_s = match.group(1), match.group(2)
        if start_s == "" and end_s == "":
            return None
        try:
            if start_s == "":
                suffix_len = int(end_s)
                if suffix_len <= 0:
                    return None
                start = max(0, size - suffix_len)
                end = size - 1
            else:
                start = int(start_s)
                if start >= size:
                    return None
                if end_s == "":
                    end = size - 1
                else:
                    end = int(end_s)
                    if end < start:
                        return None
                    if end >= size:
                        end = size - 1
        except ValueError:
            return None
        return start, end


# ---------------------------------------------------------------------------
# Entry points
# ---------------------------------------------------------------------------
def make_http_server(address, service: Service) -> CommunityHTTPServer:
    return CommunityHTTPServer(address, CommunityHandler, service)


def create_service(site_root=None, data_root=None, db_path=None, baseline=None) -> Service:
    if site_root is None:
        site_root = Path(__file__).resolve().parent.parent
    if data_root is None:
        data_root = default_data_root()
    if db_path is None:
        db_path = default_db_path(site_root)
    return Service(site_root=site_root, data_root=data_root, db_path=db_path, baseline=baseline)


def build_arg_parser():
    parser = argparse.ArgumentParser(description="Local RDB community shared-boundary editing service")
    parser.add_argument("--host", default=DEFAULT_HOST, help="bind address (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help="bind port (default: 8765)")
    parser.add_argument("--db", default=None, help="SQLite database path (default: outside site tree, non-C drive)")
    parser.add_argument("--data-root", default=None, help="published data root (default: <repo>/data or GTAMAP_DATA_ROOT)")
    return parser


def main(argv=None) -> int:
    args = build_arg_parser().parse_args(argv)
    site_root = Path(__file__).resolve().parent.parent
    data_root = Path(args.data_root).expanduser() if args.data_root else default_data_root()
    db_path = Path(args.db).expanduser().resolve() if args.db else default_db_path(site_root)
    if args.port < 0 or args.port > 65535:
        print("error: --port must be 0-65535", file=sys.stderr)
        return 2
    try:
        service = create_service(site_root=site_root, data_root=data_root, db_path=db_path)
    except Exception as exc:
        print(f"error: failed to start community service: {exc}", file=sys.stderr)
        return 1
    try:
        httpd = make_http_server((args.host, args.port), service)
    except OSError as exc:
        print(f"error: cannot bind {args.host}:{args.port}: {exc}", file=sys.stderr)
        return 1
    actual_host, actual_port = httpd.server_address[0], httpd.server_address[1]
    print(f"RDB community service listening on http://{actual_host}:{actual_port}", file=sys.stderr, flush=True)
    print(f"database: {service.db_path}", file=sys.stderr, flush=True)
    print(f"data-root: {service.data_root}", file=sys.stderr, flush=True)
    print(f"view: {VIEW_NAME}", file=sys.stderr, flush=True)
    try:
        httpd.serve_forever(poll_interval=0.2)
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
