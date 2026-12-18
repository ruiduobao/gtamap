#!/usr/bin/env python3
"""Validate a prepared GTAmap Pages release root without network access.

Checks the assembled static dist tree, required public paths, availability of
same-origin map layers, baseline integrity, Functions routing isolation and
release-info consistency.  Optionally writes/verifies a SHA-256 manifest.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import os
import re
import struct
import sys
from pathlib import Path

MAX_FILE_BYTES = 25 * 1024 * 1024
MAX_FILES = 20000
HASH_CHUNK = 1 << 20
EXPECTED_BASELINE_VERSION = "v1.1"
EXPECTED_BASELINE_URL = "/data/community-baseline/v1.1/"
API_DISCOVERY_FILES = ("openapi.json", "api.md")
# Exact GitHub login callback exception outside /api/community. No wildcard or
# sibling /api/auth route is admitted.
EXACT_AUTH_CALLBACK_ROUTE = "/api/auth/callback/github"
EXACT_AUTH_CALLBACK_FUNCTION = "functions/api/auth/callback/github.js"

FORBIDDEN_COMPONENTS = {
    ".git",
    ".wrangler",
    "node_modules",
    "__pycache__",
    "scripts",
    "community",
    "cloudflare",
    "functions",
    "test",
    "tests",
    "__tests__",
    "spec",
    "tmp",
    "temp",
    "logs",
}
FORBIDDEN_EXTS = {
    ".py",
    ".pyc",
    ".mjs",
    ".sql",
    ".sqlite",
    ".sqlite3",
    ".db",
    ".env",
    ".key",
    ".pem",
    ".crt",
    ".bak",
    ".orig",
    ".tmp",
    ".log",
    ".map",
    ".zip",
    ".parquet",
    ".geoparquet",
    ".tar",
    ".gz",
    ".tgz",
    ".7z",
}
FORBIDDEN_NAME_RE = re.compile(r"^(credentials.*|\.env.*|.*\.bak(_|\.|$).*)$", re.IGNORECASE)

REQUIRED_ROOT_FILES = [
    "index.html",
    "404.html",
    "map.html",
    "community.html",
    "download.html",
    "docs.html",
    "about.html",
    "feedback.html",
    "favicon.ico",
    "favicon.svg",
    "robots.txt",
    "sitemap.xml",
    "llms.txt",
    "dataset.json",
    "catalog.json",
    "citation.bib",
    "citation.ris",
    "CITATION.cff",
    "LICENSE",
    "README.md",
    "DATA_RIGHTS.md",
    "THIRD_PARTY_NOTICES.md",
    "_headers",
]
REQUIRED_DATA_METADATA = [
    "stats.json",
    "index.json",
    "manifest.csv",
    "country_manifest.csv",
    "country_zip_contents.json",
    "events_summary.csv",
]
REQUIRED_OPEN_DATA = [
    "open-data/v1.1-assets.csv",
    "open-data/v1.1-country-packages.csv",
    "open-data/v1.1-release-members.csv",
    "open-data/v1.1-source-terms.csv",
    "open-data/us-census/README.md",
    "open-data/us-census/MANIFEST.csv",
]
REQUIRED_COUNTRY_YEAR_CSV_COLUMNS = {
    "open-data/v1.1-country-year-coverage.csv": ("iso3", "level", "year", "features"),
    "open-data/v1.1-country-year-provenance.csv": ("iso3", "level", "year", "geom_origin", "src_vintage", "features"),
}
OPTIONAL_AUDIT_CSVS = (
    "open-data/v1.1-unit-identity-audit.csv",
    "open-data/v1.1-geometry-quality.csv",
    "open-data/v1.1-temporal-quality.csv",
    "open-data/v1.1-global-adm1-corrections.csv",
    "open-data/v1.1-global-overlap.csv",
    "open-data/v1.1-parent-corrections.csv",
    "open-data/coverage_latam2_addendum.csv",
)
OPTIONAL_AUDIT_CSV_COLUMNS = {
    "open-data/v1.1-unit-identity-audit.csv": (
        'record_type', 'category', 'status', 'severity', 'iso3', 'level', 'year',
        'year_related', 'unit_id', 'code', 'name', 'parent_unit_id', 'parent_name', 'count',
        'detail', 'verified_mapping'
    ),
    "open-data/v1.1-geometry-quality.csv": (
        'scan_scope', 'iso3', 'level', 'year', 'parquet_member', 'rows', 'geometry_checked_rows',
        'wkb_scan_complete', 'read_status', 'read_error', 'null_geometry_count', 'empty_geometry_count', 'nonfinite_coord_count', 'out_of_range_coord_count',
        'malformed_wkb_count', 'invalid_ring_count', 'invalid_collection_count', 'invalid_other_count', 'invalid_geometry_count', 'geos_checked_count', 'geos_valid_count',
        'geos_invalid_count', 'geos_skipped_large_count', 'geos_skipped_invalid_count', 'geos_error_count', 'geos_scope', 'geos_vertex_budget', 'geos_skipped_large_unit_ids',
        'geos_skipped_large_ids_truncated', 'suspicious_bbox_count', 'bbox_degenerate_count', 'bbox_large_span_count', 'bbox_antimeridian_count', 'bbox_null_island_count', 'bbox_minx',
        'bbox_miny', 'bbox_maxx', 'bbox_maxy', 'crs_present', 'crs_wgs84', 'crs_id_missing', 'geo_metadata_present',
        'arrow_extension_present', 'geometry_types_meta_present', 'total_vertices', 'max_vertices', 'geometry_types_observed', 'unique_unit_ids', 'duplicate_unit_id_rows',
        'missing_unit_id_rows', 'attribute_mismatch_rows', 'null_year_rows', 'anomaly_unit_count', 'geometry_anomaly_unit_count', 'bbox_anomaly_unit_count', 'anomaly_unit_ids',
        'anomaly_samples', 'anomaly_ids_truncated', 'coverage_features', 'coverage_match', 'manifest_member_rows', 'manifest_rows_match', 'expected_year_listed'
    ),
    "open-data/v1.1-temporal-quality.csv": (
        'iso3', 'level', 'year', 'metric', 'value'
    ),
    "open-data/v1.1-global-adm1-corrections.csv": (
        'correction_id', 'release', 'layer', 'anchor_year', 'iso3', 'unit_id', 'unit_name',
        'issue_code', 'action', 'source_rows_before', 'kept_rows', 'removed_rows', 'missing', 'kept_src_vintage',
        'kept_src_id', 'kept_geometry_sha256', 'source_rel_path', 'source_bytes', 'source_sha256', 'corrected_rel_path', 'corrected_bytes',
        'corrected_sha256', 'affected_web_file', 'web_features_before', 'web_features_after_expected', 'verification_table', 'country_member', 'country_member_sha256',
        'country_zip_sha256', 'cross_iso_overlap_unit_id', 'cross_iso_overlap_iso3', 'cross_iso_overlap_name', 'cross_iso_overlap_note_zh', 'cross_iso_overlap_note_en', 'web_hint_code',
        'web_hint_zh', 'web_hint_en', 'web_hint_show'
    ),
    "open-data/v1.1-global-overlap.csv": (
        'overlap_group_id', 'snapshot_year', 'level', 'iso3', 'unit_id', 'name', 'parent_unit_id',
        'area_km2', 'source_file', 'source_row_index', 'row_key', 'original_role', 'overlap_granularity', 'overlap_relation',
        'stat_keep_flag', 'stat_dedup_scope', 'keep_flag_meaning', 'measured_area_overlap_ratio', 'measured_ratio_scope', 'uncovered_area_fraction', 'area_dedup_rule',
        'residual_area_disposition', 'stat_dedup_limit', 'counterpart_row_key', 'counterpart_row_keys', 'counterpart_selector', 'group_row_count', 'group_unique_unit_count',
        'group_unique_iso3_count', 'internal_duplicate_extra_rows', 'attribute_evidence', 'geometry_evidence', 'spatial_assertion', 'notes'
    ),
    "open-data/v1.1-parent-corrections.csv": (
        'record_type', 'correction_id', 'release_version', 'table_version', 'iso3', 'level', 'snapshot_year',
        'unit_id', 'code', 'name', 'parent_name', 'field', 'old_value', 'new_value',
        'match_key', 'no_cross_year_condition', 'target_level', 'target_unit_id', 'target_name', 'target_code', 'child_area_km2',
        'target_area_km2', 'area_km2_delta', 'same_year_same_level_name_matches', 'same_year_same_level_geometry_matches', 'geometry_topology_equal', 'geometry_bounds_equal', 'geometry_type',
        'child_geometry_parts', 'target_geometry_parts', 'child_wkb_sha256', 'target_wkb_sha256', 'verification_basis', 'evidence_members', 'source_modified',
        'status'
    ),
    "open-data/coverage_latam2_addendum.csv": (
        'snapshot_year', 'level', 'iso3', 'geom_origin', 'event_coverage', 'conf_grade', 'units'
    ),
}
OPTIONAL_PUBLIC_ASSETS = (
    "assets/js/svg-basemap.js",
    "assets/js/global-adm0-geometry.js",
)
FEATURE_PROVENANCE_PREFIX = "assets/data/feature-provenance/v1/"
EXPECTED_FEATURE_PROVENANCE_FILES = 244
FEATURE_PROVENANCE_SOURCE_KEYS = (
    "geom_origin", "date_precision", "src_id", "src_name", "src_url",
    "src_license", "src_vintage", "src_type", "conf_grade", "conf_note",
)
OPTIONAL_OPEN_DATA_JSON = ("open-data/v1.1-pri-adm1-row-evidence.json",)
# Additional public static resources on the site revision. Exact rules carry
# their own header path and media type; package notes/country CSV directories
# use extension-scoped wildcard rules so every released file gets CORS.
ADDITIONAL_OPEN_DATA_EXACT_RULES = {
    "open-data/country-name-labels-244.csv": (
        "/open-data/country-name-labels-244.csv",
        "text/csv; charset=utf-8",
        (),
    ),
    "open-data/v1.1-geometry-quality-budget-scope-erratum.csv": (
        "/open-data/v1.1-geometry-quality-budget-scope-erratum.csv",
        "text/csv; charset=utf-8",
        (),
    ),
    "open-data/v1.1-geometry-quality-budget-scope-erratum.json": (
        "/open-data/v1.1-geometry-quality-budget-scope-erratum.json",
        "application/json; charset=utf-8",
        (),
    ),
    "open-data/v1.1-geometry-quality-budget-scope-erratum.md": (
        "/open-data/v1.1-geometry-quality-budget-scope-erratum.md",
        "text/markdown; charset=utf-8",
        (),
    ),
    "open-data/v1.1-adm1-erratum-release-manifest.json": (
        "/open-data/v1.1-adm1-erratum-release-manifest.json",
        "application/json; charset=utf-8",
        (),
    ),
    "open-data/v1.1-est-geometry-erratum-release-manifest.json": (
        "/open-data/v1.1-est-geometry-erratum-release-manifest.json",
        "application/json; charset=utf-8",
        (),
    ),
    "open-data/v1.1-global-adm1-2025-overview.geojson": (
        "/open-data/v1.1-global-adm1-2025-overview.geojson",
        "application/geo+json; charset=utf-8",
        ('Content-Disposition: attachment; filename="v1.1-global-adm1-2025-overview.geojson"',),
    ),
    "open-data/v1.1-global-adm1-2025-overview.json": (
        "/open-data/v1.1-global-adm1-2025-overview.json",
        "application/json; charset=utf-8",
        (),
    ),
}
OPEN_DATA_PACKAGE_NOTE_HEADER_RULES = {
    ".csv": ("/open-data/package-notes/*.csv", "text/csv; charset=utf-8"),
    ".json": ("/open-data/package-notes/*.json", "application/json; charset=utf-8"),
    ".md": ("/open-data/package-notes/*.md", "text/markdown; charset=utf-8"),
}
OPEN_DATA_COUNTRY_CSV_HEADER_RULE = ("/open-data/countries/*.csv", "text/csv; charset=utf-8")
GLOBAL_DETAIL_POLICY_REL = "assets/data/global-detail-policy.json"
GLOBAL_ADM0_PREFIX = "assets/data/global-adm0/"
GLOBAL_ADM0_INDEX = "assets/data/global-adm0/v1/index.json"
REQUIRED_RAW_GEOMETRY_INDEX = "assets/data/raw-geometry/v1/index.json"
REQUIRED_RAW_GEOMETRY_PREFIX = "assets/data/raw-geometry/v1/"
ALLOWED_ASSET_MJS = {"assets/vendor/geo-parquet/fzstd-0.1.1/esm/index.mjs"}
# Equal Earth runtime, vendored engine and license files that must be published
# whenever the projection manifest is released. The existing static asset
# whitelist admits all of them once Git-tracked; this only requires their
# presence in dist.
EQUAL_EARTH_REQUIRED_FILES = (
    "assets/js/equal-earth.js",
    "assets/js/equal-earth-geometry.js",
    "assets/js/equal-earth-tiles.js",
    "assets/js/equal-earth-raster.js",
    "assets/js/equal-earth-map.js",
    "assets/vendor/openlayers/ol.js",
    "assets/vendor/openlayers/ol.css",
    "assets/vendor/openlayers/LICENSE",
    "assets/vendor/openlayers/THIRD_PARTY_LICENSES.txt",
    "assets/vendor/polygon-clipping/polygon-clipping.umd.min.js",
    "assets/vendor/polygon-clipping/LICENSE",
    "assets/vendor/polygon-clipping/THIRD_PARTY_LICENSES.txt",
    "assets/css/map.css",
)
# Reviewed-feature contract shared with the staging script. A feature is
# mandatory only when the staging build recorded it in release-info; legacy
# rollback rebuilds without these markers keep the previous release contract.
FEATURE_REQUIRED_FILES = {
    "login": (
        "login.html",
        "assets/js/account.js",
        "assets/js/community-i18n.js",
        "assets/js/i18n.js",
        "assets/js/i18n-extra.js",
        "assets/js/main.js",
        "assets/css/account.css",
    ),
    "feedback": (
        "feedback.html",
        "assets/js/feedback.js",
        "assets/js/feedback-review.js",
        "assets/js/i18n.js",
        "assets/js/i18n-extra.js",
        "assets/js/main.js",
        "assets/data/country-names-i18n.json",
        "assets/css/feedback.css",
    ),
    "basemap": (
        "assets/js/basemaps.js",
        "assets/js/svg-basemap.js",
        "assets/js/map.js",
        "assets/js/community.js",
        "assets/css/basemaps.css",
        "assets/vendor/maplibre-gl/maplibre-gl.js",
        "assets/vendor/maplibre-gl/maplibre-gl.css",
        "assets/vendor/maplibre-gl/LICENSE.txt",
        "assets/vendor/pmtiles/pmtiles.js",
        "assets/vendor/pmtiles/LICENSE",
    ),
    "raw_vector": (
        "assets/js/geo-parquet-reader.js",
        "assets/js/raw-geometry.js",
        "assets/js/raw-svg-detail.js",
        "assets/js/map.js",
        "assets/js/community.js",
        "assets/js/global-adm0-geometry.js",
        "assets/data/country-names-i18n.json",
        "assets/data/global-adm0/v1/index.json",
        "assets/data/global-detail-policy.json",
        "open-data/v1.1-unit-identity-audit.csv",
        "open-data/v1.1-geometry-quality.csv",
        "open-data/v1.1-temporal-quality.csv",
        "open-data/v1.1-global-adm1-corrections.csv",
        "open-data/v1.1-global-overlap.csv",
        "open-data/v1.1-parent-corrections.csv",
        "open-data/coverage_latam2_addendum.csv",
        "open-data/v1.1-pri-adm1-row-evidence.json",
        "assets/vendor/geo-parquet/entry-1.0.0.js",
        "assets/vendor/geo-parquet/package.json",
        "assets/vendor/geo-parquet/fzstd-0.1.1/esm/index.mjs",
        "assets/vendor/geo-parquet/LICENSE-fzstd-0.1.1.txt",
        "assets/vendor/geo-parquet/LICENSE-hyparquet-1.35.2.txt",
        "assets/vendor/geo-parquet/hyparquet-1.35.2/src/column.js",
        "assets/vendor/geo-parquet/hyparquet-1.35.2/src/metadata.js",
        "assets/vendor/geo-parquet/hyparquet-1.35.2/src/assemble.js",
        "assets/vendor/geo-parquet/hyparquet-1.35.2/src/constants.js",
        "assets/vendor/geo-parquet/hyparquet-1.35.2/src/convert.js",
        "assets/vendor/geo-parquet/hyparquet-1.35.2/src/datapage.js",
        "assets/vendor/geo-parquet/hyparquet-1.35.2/src/plain.js",
        "assets/vendor/geo-parquet/hyparquet-1.35.2/src/schema.js",
        "assets/vendor/geo-parquet/hyparquet-1.35.2/src/thrift.js",
        "assets/vendor/geo-parquet/hyparquet-1.35.2/src/geoparquet.js",
        "assets/vendor/geo-parquet/hyparquet-1.35.2/src/variant.js",
        "assets/vendor/geo-parquet/hyparquet-1.35.2/src/wkb.js",
        "assets/vendor/geo-parquet/hyparquet-1.35.2/src/alp.js",
        "assets/vendor/geo-parquet/hyparquet-1.35.2/src/delta.js",
        "assets/vendor/geo-parquet/hyparquet-1.35.2/src/encoding.js",
        "assets/vendor/geo-parquet/hyparquet-1.35.2/src/snappy.js",
        REQUIRED_RAW_GEOMETRY_INDEX,
        "open-data/v1.1-country-year-coverage.csv",
        "open-data/v1.1-country-year-provenance.csv",
    ),
    "equal_earth": EQUAL_EARTH_REQUIRED_FILES,
}
FEATURE_RAW_MARKERS = (
    "assets/js/geo-parquet-reader.js",
    "assets/js/raw-geometry.js",
    "assets/js/raw-svg-detail.js",
    "assets/vendor/geo-parquet/entry-1.0.0.js",
)
REQUIRED_PREVIEW_WEB = [
    "data/web/events_summary.json",
    "data/web/global_adm0_2000.geojson",
    "data/web/global_adm0_2010.geojson",
    "data/web/global_adm0_2020.geojson",
    "data/web/global_adm0_2025.geojson",
]

# Equal Earth projection map (EPSG:8857) derived tile artifacts.
# The projection manifest is Git-tracked at assets/data/equal-earth/v1/index.json
# and published through the static asset whitelist. Fixed-size chunks are staged
# from an explicit -EqualEarthRoot into data/equal-earth/v1.1/chunks/<key>/<idx>.bin.
EQUAL_EARTH_PROJECTION = "EPSG:8857"
EQUAL_EARTH_TILE_FORMAT = "MVT"
EQUAL_EARTH_DATA_VERSION = "v1.1"
EQUAL_EARTH_EXTENT = 20037508.342789244
EQUAL_EARTH_TILE_SIZE = 256
EQUAL_EARTH_MINZOOM = 0
EQUAL_EARTH_MAXZOOM = 8
EQUAL_EARTH_CHUNK_SIZE = 1048576
EQUAL_EARTH_MAX_SAFE_INT = 9007199254740991
EQUAL_EARTH_SEQ_MAX_DIGITS = 16
# Manifest bbox is real EPSG:4326 degrees; only tiny float rounding is tolerated.
EQUAL_EARTH_BBOX_FLOAT_TOL = 1e-6
EQUAL_EARTH_MANIFEST_REL = "assets/data/equal-earth/v1/index.json"
EQUAL_EARTH_DATA_ROOT = "data/equal-earth/"
# Versioned cache path: chunks live under data/equal-earth/<data_version>/ so a
# future data_version never collides with cached same-name chunks.
EQUAL_EARTH_DATA_PREFIX = EQUAL_EARTH_DATA_ROOT + EQUAL_EARTH_DATA_VERSION + "/"
EQUAL_EARTH_CHUNK_HEADER_RULE = "/data/equal-earth/*"
EQUAL_EARTH_LEVELS = ("adm0", "adm1", "adm2")
EQUAL_EARTH_ANCHOR_YEARS = (2000, 2010, 2020, 2025)
EQUAL_EARTH_CONTINENTS = (
    "africa",
    "asia",
    "europe",
    "north_america",
    "south_america",
    "oceania",
    "other",
)
PMTILES_MAGIC = b"PMTiles"
PMTILES_V3_HEADER_BYTES = 127
EQUAL_EARTH_KEY_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
EQUAL_EARTH_CHUNK_PATH_RE = re.compile(
    r"^chunks/([A-Za-z0-9][A-Za-z0-9._-]{0,127})/([0-9]+)\.bin$"
)


def fail(message: str) -> "NoReturn":
    print(f"RELEASE VERIFY FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        while chunk := fh.read(HASH_CHUNK):
            digest.update(chunk)
    return digest.hexdigest()


def norm_rel(path: Path, root: Path) -> str:
    return path.relative_to(root).as_posix()


def check_forbidden(rel: str) -> None:
    parts = rel.split("/")
    for part in parts:
        if part in FORBIDDEN_COMPONENTS:
            fail(f"forbidden path component in dist: {rel}")
        if part.startswith(".") and rel not in ("_headers", "_routes.json"):
            fail(f"hidden file in dist: {rel}")
    name = parts[-1]
    lower = name.lower()
    if FORBIDDEN_NAME_RE.match(name):
        fail(f"forbidden filename in dist: {rel}")
    suffix = Path(name).suffix.lower()
    if suffix in FORBIDDEN_EXTS:
        # Exactly one reviewed runtime .mjs is admitted: the pinned fzstd ESM
        # dependency imported by assets/vendor/geo-parquet/entry-1.0.0.js.
        # Every other .mjs path in dist stays forbidden.
        if suffix != ".mjs" or rel not in ALLOWED_ASSET_MJS:
            fail(f"forbidden file extension in dist: {rel}")


def inventory(root: Path) -> dict[str, Path]:
    files: dict[str, Path] = {}
    for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
        current = Path(dirpath)
        for name in sorted(dirnames):
            candidate = current / name
            rel = norm_rel(candidate, root)
            if _is_link_like(candidate):
                fail(f"symlink in release dist: {rel}")
            check_forbidden(rel)
        for name in sorted(filenames):
            path = current / name
            if _is_link_like(path):
                fail(f"symlink in release dist: {norm_rel(path, root)}")
            rel = norm_rel(path, root)
            check_forbidden(rel)
            files[rel] = path
    return files


def parse_json(path: Path, label: str) -> dict:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:
        fail(f"cannot parse {label}: {exc}")
    if not isinstance(value, dict):
        fail(f"{label} is not a JSON object")
    return value


def verify_baseline_tree(root: Path, info: dict, require_full: bool) -> dict:
    base = root / "data" / "community-baseline" / "v1.1"
    for name in ("availability.json", "manifest.json", "SHA256SUMS"):
        if not (base / name).is_file():
            fail(f"baseline missing {name}")
    availability = parse_json(base / "availability.json", "baseline availability.json")
    manifest = parse_json(base / "manifest.json", "baseline manifest.json")
    if availability.get("version") != EXPECTED_BASELINE_VERSION:
        fail(f"baseline availability version={availability.get('version')!r}")
    release = manifest.get("release") if isinstance(manifest.get("release"), dict) else {}
    if release.get("version") != EXPECTED_BASELINE_VERSION:
        fail(f"baseline manifest release.version={release.get('version')!r}")
    storage = manifest.get("storage") if isinstance(manifest.get("storage"), dict) else {}
    if storage.get("url_base") != EXPECTED_BASELINE_URL:
        fail(f"baseline storage.url_base={storage.get('url_base')!r}")

    actual: dict[str, Path] = {}
    for dirpath, dirnames, filenames in os.walk(base, followlinks=False):
        for name in filenames:
            path = Path(dirpath) / name
            rel = norm_rel(path, base)
            actual[rel] = path
    sums: dict[str, str] = {}
    for line_no, raw in enumerate((base / "SHA256SUMS").read_text(encoding="utf-8").splitlines(), 1):
        if not raw.strip():
            continue
        if len(raw) < 66 or raw[64:66] != "  ":
            fail(f"baseline SHA256SUMS malformed at line {line_no}")
        digest = raw[:64].lower()
        if not re.fullmatch(r"[0-9a-f]{64}", digest):
            fail(f"baseline SHA256SUMS bad digest at line {line_no}")
        rel = raw[66:].replace("\\", "/")
        if rel in sums:
            fail(f"baseline SHA256SUMS duplicate: {rel}")
        sums[rel] = digest
    expected = set(actual) - {"SHA256SUMS"}
    if set(sums) != expected:
        fail("baseline SHA256SUMS coverage mismatch")
    for rel in sorted(sums):
        if sha256_file(actual[rel]) != sums[rel]:
            fail(f"baseline SHA256 mismatch: {rel}")

    matrix = availability.get("matrix") if isinstance(availability.get("matrix"), dict) else {}
    if require_full:
        anchors = availability.get("anchors")
        levels = availability.get("levels")
        if not isinstance(anchors, list) or len(anchors) < 4:
            fail("full baseline requires at least 4 anchors")
        if not isinstance(levels, list) or not {0, 1, 2}.issubset(set(levels)):
            fail("full baseline requires levels 0, 1 and 2")
        for lv in (0, 1):
            per = matrix.get(str(lv))
            if not isinstance(per, dict):
                fail(f"full baseline missing level {lv}")
            for year in anchors:
                cell = per.get(str(year))
                if not isinstance(cell, dict) or not cell.get("available") or cell.get("complete") is False:
                    fail(f"full baseline missing complete cell level={lv}, year={year}")
        per2 = matrix.get("2")
        if not isinstance(per2, dict) or not any(
            isinstance(c, dict) and c.get("available") and c.get("complete", True)
            for c in per2.values()
        ):
            fail("full baseline requires at least one complete ADM2 layer")

    summary = info.get("baseline_summary") if isinstance(info.get("baseline_summary"), dict) else {}
    if summary:
        if summary.get("version") and summary.get("version") != availability.get("version"):
            fail("release-info baseline version does not match copied baseline")
        if summary.get("files") is not None and int(summary.get("files")) > len(actual):
            fail("release-info baseline file count exceeds copied files")
    return {"files": len(actual), "bytes": sum(p.stat().st_size for p in actual.values())}


def _route_pattern_matches(pattern: str, path: str) -> bool:
    regex = "^" + re.escape(pattern).replace(r"\*", ".*") + "$"
    return re.fullmatch(regex, path) is not None


def check_routes(root: Path, info: dict) -> None:
    routes_path = root / "dist" / "_routes.json"
    if not routes_path.is_file():
        fail("functions included but dist/_routes.json is missing")
    routes = parse_json(routes_path, "dist/_routes.json")
    if routes.get("version") != 1:
        fail("dist/_routes.json version must be 1")
    include = routes.get("include")
    exclude = routes.get("exclude", [])
    if not isinstance(include, list) or not include:
        fail("dist/_routes.json include must be a non-empty list")
    if not isinstance(exclude, list):
        fail("dist/_routes.json exclude must be a list")
    for rule in include + exclude:
        if not isinstance(rule, str) or not rule.startswith("/"):
            fail(f"invalid _routes.json rule: {rule!r}")
    for rule in exclude:
        if _route_pattern_matches(rule, EXACT_AUTH_CALLBACK_ROUTE):
            fail(f"_routes.json exclude rule must not block exact auth callback route: {rule}")
    for rule in include:
        is_community_route = rule.startswith("/api/community/") or rule == "/api/community"
        is_exact_auth_callback = rule == EXACT_AUTH_CALLBACK_ROUTE
        if not (is_community_route or is_exact_auth_callback):
            fail(f"Functions route is broader than /api/community or outside exact auth callback: {rule}")
    # The static site must not be invoked through Functions.
    for rule in include:
        if rule in ("/*", "/api/*"):
            fail(f"Functions route too broad: {rule}")
    if "/api/community/*" not in include:
        fail("dist/_routes.json does not include /api/community/* (the /api/community/* route is required)")

    root_functions = root / "functions"
    root_cloudflare = root / "cloudflare"
    if not root_functions.is_dir():
        fail("functions_included but release root functions/ is missing")
    app_files = info.get("app_files")
    if not isinstance(app_files, list) or not app_files:
        fail("functions_included but release-info app_files is empty")
    expected_app = set()
    for rel in app_files:
        rel = str(rel).replace("\\", "/")
        if rel.startswith("/") or ".." in rel.split("/"):
            fail(f"unsafe app file path: {rel}")
        allowed_community = rel.startswith("functions/api/community/")
        allowed_exact_auth = rel == EXACT_AUTH_CALLBACK_FUNCTION
        if not (allowed_community or allowed_exact_auth or rel.startswith("cloudflare/community/")):
            fail(f"app file outside allowed app roots: {rel}")
        parts = rel.split("/")
        for part in parts:
            if not part or part.startswith("."):
                fail(f"hidden/invalid app path in release: {rel}")
            if part.lower() in ("test", "tests", "__tests__", "spec", "tmp", "temp"):
                fail(f"test/internal app path in release: {rel}")
        suffix = Path(rel).suffix.lower()
        if rel.startswith("functions/"):
            if suffix not in (".js", ".mjs"):
                fail(f"Functions file must be .js/.mjs: {rel}")
        elif rel.startswith("cloudflare/community/migrations/"):
            if suffix != ".sql":
                fail(f"unexpected migration file in release: {rel}")
            inner = rel[len("cloudflare/community/migrations/"):]
            if "/" in inner:
                fail(f"SQL migrations are only allowed as direct files under cloudflare/community/migrations/: {rel}")
        elif rel.startswith("cloudflare/community/"):
            if suffix not in (".js", ".mjs", ".json"):
                fail(f"Shared app module must be .js/.mjs/.json: {rel}")
        else:
            fail(f"app file outside allowed app roots: {rel}")
        if not (root / rel).is_file():
            fail(f"app file missing from release root: {rel}")
        expected_app.add(rel)
    actual_app = set()
    for base in (root_functions, root_cloudflare):
        for dirpath, dirnames, filenames in os.walk(base, followlinks=False):
            for name in filenames:
                actual_app.add(norm_rel(Path(dirpath) / name, root))
    if actual_app != expected_app:
        fail(
            "release app files do not equal release-info app_files manifest: "
            f"unexpected={sorted(actual_app - expected_app)}, missing={sorted(expected_app - actual_app)}"
        )
    if not any(rel.startswith("functions/api/community/") for rel in expected_app):
        fail("functions_included but no functions/api/community entry was copied")
    has_auth_route = EXACT_AUTH_CALLBACK_ROUTE in include
    has_auth_handler = EXACT_AUTH_CALLBACK_FUNCTION in expected_app
    if has_auth_handler and not has_auth_route:
        fail(
            f"{EXACT_AUTH_CALLBACK_FUNCTION} is staged but dist/_routes.json does not include "
            f"the exact route {EXACT_AUTH_CALLBACK_ROUTE} (router would skip handler)"
        )
    if has_auth_route and not has_auth_handler:
        fail(
            f"dist/_routes.json includes {EXACT_AUTH_CALLBACK_ROUTE} but "
            f"{EXACT_AUTH_CALLBACK_FUNCTION} is missing from release-info app_files"
        )


def matches_sha_manifest(files: dict[str, Path], manifest_path: Path, label: str) -> None:
    if not manifest_path.is_file():
        fail(f"{label} missing")
    expected: dict[str, str] = {}
    for line_no, raw in enumerate(manifest_path.read_text(encoding="utf-8").splitlines(), 1):
        if not raw.strip():
            continue
        if len(raw) < 66 or raw[64:66] != "  ":
            fail(f"{label} malformed at line {line_no}")
        digest, rel = raw[:64].lower(), raw[66:].replace("\\", "/")
        if rel in expected:
            fail(f"{label} duplicate path: {rel}")
        expected[rel] = digest
    actual_files = {rel: path for rel, path in files.items() if rel != manifest_path.name}
    if set(expected) != set(actual_files):
        fail(f"{label} path set mismatch")
    for rel in sorted(expected):
        if sha256_file(actual_files[rel]) != expected[rel]:
            fail(f"{label} SHA256 mismatch: {rel}")


def _header_rule_block(text: str, rule_path: str) -> str:
    lines = text.splitlines()
    starts = [
        index for index, line in enumerate(lines)
        if line.strip() == rule_path and not line[:1].isspace()
    ]
    if len(starts) != 1:
        fail(f"_headers must contain exactly one rule block for {rule_path}")
    block: list[str] = []
    for line in lines[starts[0] + 1:]:
        if not line.strip() or not line[0].isspace():
            break
        block.append(line.strip())
    return "\n".join(block)


def _block_has_header(block: str, expected_line: str) -> bool:
    return any(line.strip() == expected_line for line in block.splitlines())


def _header_rule_blocks(text: str) -> list[tuple[str, str]]:
    lines = text.splitlines()
    blocks: list[tuple[str, str]] = []
    for index, line in enumerate(lines):
        if not line.strip() or line[:1].isspace() or line.lstrip().startswith("#"):
            continue
        pattern = line.strip()
        block: list[str] = []
        for next_line in lines[index + 1:]:
            if not next_line.strip() or not next_line[:1].isspace():
                break
            block.append(next_line.strip())
        blocks.append((pattern, "\n".join(block)))
    return blocks


def _header_pattern_matches(pattern: str, path: str) -> bool:
    regex = "^" + re.escape(pattern).replace(r"\*", ".*") + "$"
    return re.fullmatch(regex, path) is not None


def validate_private_header_isolation(files: dict[str, Path]) -> None:
    headers_text = files["_headers"].read_text(encoding="utf-8")
    private_prefixes = ("/api/community", "/api/auth", "/functions", "/cloudflare", "/scripts")
    for pattern, block in _header_rule_blocks(headers_text):
        cors_lines = [line for line in block.splitlines() if line.lower().startswith("access-control-allow-origin:")]
        if not cors_lines:
            continue
        if pattern in ("/*", "*", "/api/*"):
            fail(f"_headers CORS rule must not cover private routes: {pattern}")
        for prefix in private_prefixes:
            if pattern.startswith(prefix) or _header_pattern_matches(pattern, prefix + "/private-probe"):
                fail(f"_headers CORS rule must not cover private route {prefix}: {pattern}")


def validate_headers_and_api_discovery(files: dict[str, Path], info: dict) -> None:
    listed_api = sorted(str(item) for item in (info.get("api_discovery_files") or []))
    present_api = sorted(name for name in API_DISCOVERY_FILES if name in files)
    if listed_api != present_api:
        fail(
            "API discovery inventory mismatch release-info: "
            f"dist={present_api}, release-info={listed_api}"
        )
    if not present_api:
        # Old release trees without both discovery files keep the previous behavior.
        return
    if present_api != sorted(API_DISCOVERY_FILES):
        fail("openapi.json and api.md must be released together")

    openapi = parse_json(files["openapi.json"], "openapi.json")
    if not isinstance(openapi.get("openapi"), str) or not openapi["openapi"].strip():
        fail("openapi.json missing openapi version string")
    if not isinstance(openapi.get("info"), dict):
        fail("openapi.json missing info object")
    try:
        api_md = files["api.md"].read_text(encoding="utf-8")
    except Exception as exc:
        fail(f"api.md is not valid UTF-8 text: {exc}")
    if not api_md.strip():
        fail("api.md is empty")

    headers_text = files["_headers"].read_text(encoding="utf-8")
    root_block = _header_rule_block(headers_text, "/*")
    link_lines = [line for line in root_block.splitlines() if line.lower().startswith("link:")]
    if len(link_lines) != 1:
        fail("_headers /* must contain exactly one Link header")
    link_value = link_lines[0].split(":", 1)[1].strip()
    link_entries = [entry.strip() for entry in link_value.split(",")]
    for expected_entry in (
        '</dataset.json>; rel="describedby"; type="application/ld+json"',
        '</llms.txt>; rel="alternate"; type="text/plain"',
        '</openapi.json>; rel="service-desc"; type="application/json"',
        '</api.md>; rel="service-doc"; type="text/markdown"',
    ):
        if expected_entry not in link_entries:
            fail(f"_headers Link missing exact entry: {expected_entry}")

    for rule_path, ctype_line in (
        ("/openapi.json", "Content-Type: application/json; charset=utf-8"),
        ("/api.md", "Content-Type: text/markdown; charset=utf-8"),
    ):
        block = _header_rule_block(headers_text, rule_path)
        if not _block_has_header(block, ctype_line):
            fail(f"_headers {rule_path} missing exact {ctype_line}")
        if not _block_has_header(block, "Access-Control-Allow-Origin: *"):
            fail(f"_headers {rule_path} missing exact Access-Control-Allow-Origin: *")


def validate_csv_table(path: Path, rel: str, required_columns: tuple[str, ...] | None = None) -> None:
    if path.stat().st_size == 0:
        fail(f"required CSV is empty: {rel}")
    try:
        with path.open("r", encoding="utf-8-sig", newline="") as fh:
            reader = csv.reader(fh)
            header_row = next(reader, None)
            if header_row is None:
                fail(f"CSV has no header: {rel}")
            header = [cell.strip() for cell in header_row]
            if not header or any(not cell for cell in header):
                fail(f"CSV has an empty column name: {rel}")
            lowered = [cell.lower() for cell in header]
            if len(set(lowered)) != len(lowered):
                fail(f"CSV has duplicate columns: {rel}")
            if required_columns:
                missing = [col for col in required_columns if col not in lowered]
                if missing:
                    fail(f"{rel} missing required column(s): {', '.join(missing)}")
            data_rows = 0
            for line_no, row in enumerate(reader, 2):
                if not row or not any(cell.strip() for cell in row):
                    continue
                if len(row) != len(header):
                    fail(f"{rel} row {line_no} column count {len(row)} != header {len(header)}")
                data_rows += 1
            if data_rows == 0:
                fail(f"CSV has header but no data rows: {rel}")
    except SystemExit:
        raise
    except Exception as exc:
        fail(f"cannot parse CSV {rel}: {exc}")


def _is_int(value) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _is_number(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def _first_present(obj: dict, names: tuple[str, ...]):
    for name in names:
        if name in obj and obj[name] is not None:
            return obj[name]
    return None


def _reject_incomplete(obj: dict, label: str) -> None:
    if obj.get("complete") is False or obj.get("index_complete") is False or obj.get("indexComplete") is False:
        fail(f"{label} is marked incomplete")
    if obj.get("partial") is True or obj.get("truncated") is True:
        fail(f"{label} is marked partial/truncated")


def _validate_shard_identity(raw: dict, descriptor: dict, label: str) -> None:
    level = _first_present(raw, ("level", "adm_level", "admin_level"))
    if level is not None and str(level).lower() != descriptor["level"]:
        fail(f"{label} level disagrees with index: {level!r}")
    year = _first_present(raw, ("year", "snapshot_year", "snapshotYear"))
    if year is not None and (not _is_int(year) or year != descriptor["year"]):
        fail(f"{label} year disagrees with index: {year!r}")
    iso3 = _first_present(raw, ("iso3", "iso"))
    if iso3 is not None and str(iso3).upper() != descriptor["iso3"]:
        fail(f"{label} iso3 disagrees with index: {iso3!r}")
    crs = raw.get("crs")
    if crs is not None and str(crs).strip().upper() != "EPSG:4326":
        fail(f"{label} has unsupported crs: {crs!r}")


def _validate_raw_shard_file(path: Path, descriptor: dict, label: str) -> None:
    raw = parse_json(path, label)
    _reject_incomplete(raw, label)
    _validate_shard_identity(raw, descriptor, label)
    parquet_start = _first_present(raw, ("parquetStart", "parquet_start", "start", "offset"))
    parquet_length = _first_present(raw, ("parquetLength", "parquet_length", "length", "size"))
    if not _is_int(parquet_start) or parquet_start < 0:
        fail(f"{label} has invalid parquetStart: {parquet_start!r}")
    if not _is_int(parquet_length) or parquet_length <= 0:
        fail(f"{label} has invalid parquetLength: {parquet_length!r}")
    groups = raw.get("groups")
    units = raw.get("units")
    if not isinstance(groups, list) or not groups:
        fail(f"{label} must contain a non-empty groups[] array")
    if not isinstance(units, list):
        fail(f"{label} must contain a units[] array")
    group_num_values: list[int | None] = []
    for group_index, group in enumerate(groups):
        group_label = f"{label} groups[{group_index}]"
        if not isinstance(group, dict):
            fail(f"{group_label} is not an object")
        row_group = _first_present(group, ("rowGroup", "row_group", "rowgroup", "rg"))
        geometry_offset = _first_present(
            group, ("geometryOffset", "geometry_offset", "geomOffset", "geom_offset", "offset", "start")
        )
        geometry_length = _first_present(
            group, ("geometryLength", "geometry_length", "geomLength", "geom_length", "length", "size")
        )
        num_values = _first_present(group, ("numValues", "num_values", "num", "count"))
        if not _is_int(row_group) or row_group < 0:
            fail(f"{group_label} has invalid rowGroup: {row_group!r}")
        if not _is_int(geometry_offset) or geometry_offset < 0:
            fail(f"{group_label} has invalid geometryOffset: {geometry_offset!r}")
        if not _is_int(geometry_length) or geometry_length <= 0:
            fail(f"{group_label} has invalid geometryLength: {geometry_length!r}")
        if num_values is not None and (not _is_int(num_values) or num_values <= 0):
            fail(f"{group_label} has invalid numValues: {num_values!r}")
        group_num_values.append(num_values)
    seen_units: set[str] = set()
    for unit_index, unit in enumerate(units):
        unit_label = f"{label} units[{unit_index}]"
        if not isinstance(unit, dict):
            fail(f"{unit_label} is not an object")
        unit_id = _first_present(unit, ("unit_id", "unitId", "id"))
        if not isinstance(unit_id, str) or not unit_id:
            fail(f"{unit_label} has invalid unit_id: {unit_id!r}")
        if unit_id in seen_units:
            fail(f"{unit_label} duplicates unit_id {unit_id}")
        seen_units.add(unit_id)
        bbox = _first_present(unit, ("bbox", "bounds", "extent"))
        if bbox is not None:
            if not isinstance(bbox, list) or len(bbox) != 4 or not all(_is_number(value) for value in bbox):
                fail(f"{unit_label} has invalid bbox: {bbox!r}")
            west, south, east, north = bbox
            if not (-180 <= west <= 180 and -180 <= east <= 180 and -90 <= south <= 90 and -90 <= north <= 90):
                fail(f"{unit_label} bbox is out of EPSG:4326 range")
            if south > north:
                fail(f"{unit_label} bbox has south > north")
        group_ref = _first_present(unit, ("g", "group", "groupIndex", "group_index"))
        if not _is_int(group_ref) or group_ref < 0 or group_ref >= len(groups):
            fail(f"{unit_label} references invalid group: {group_ref!r}")
        row_ref = _first_present(unit, ("r", "rowWithinGroup", "row_within_group", "rowInGroup", "row_in_group", "row"))
        if not _is_int(row_ref) or row_ref < 0:
            fail(f"{unit_label} has invalid rowWithinGroup: {row_ref!r}")
        num_values = group_num_values[group_ref]
        if num_values is not None and row_ref >= num_values:
            fail(f"{unit_label} rowWithinGroup {row_ref} exceeds group numValues {num_values}")
    expected_units = _first_present(raw, ("unit_count", "unitCount", "count"))
    if expected_units is not None:
        if not _is_int(expected_units) or expected_units < 0:
            fail(f"{label} has invalid unit total: {expected_units!r}")
        if len(units) < expected_units:
            fail(f"{label} declares {expected_units} units but lists {len(units)}")


def check_release_contract_assets(files: dict[str, Path]) -> tuple[int, int]:
    for rel, required in REQUIRED_COUNTRY_YEAR_CSV_COLUMNS.items():
        path = files.get(rel)
        if path is None:
            fail(f"required release-gated CSV missing: {rel}")
        validate_csv_table(path, rel, required)

    raw_rel = REQUIRED_RAW_GEOMETRY_INDEX
    raw_path = files.get(raw_rel)
    if raw_path is None:
        fail(f"required release-gated raw-geometry index missing: {raw_rel}")
    if raw_path.stat().st_size == 0:
        fail(f"required release-gated raw-geometry index is empty: {raw_rel}")
    raw = parse_json(raw_path, raw_rel)
    _reject_incomplete(raw, raw_rel)
    if raw.get("v") != 1 or raw.get("scope") != "country_native":
        fail(f"{raw_rel} must declare v=1, scope=country_native")
    if raw.get("crs") != "EPSG:4326":
        fail(f"{raw_rel} crs must be EPSG:4326")
    if raw.get("indexBase") != REQUIRED_RAW_GEOMETRY_PREFIX:
        fail(f"{raw_rel} indexBase must be {REQUIRED_RAW_GEOMETRY_PREFIX}")
    flat_files = raw.get("files")
    if not isinstance(flat_files, list) or not flat_files:
        fail(f"{raw_rel} must contain a non-empty files[] array")
    referenced: set[str] = set()
    seen_keys: set[tuple[str, int, str]] = set()
    seen_paths: set[str] = set()
    descriptors: dict[str, dict] = {}
    level_file_counts: dict[str, int] = {}
    for index, entry in enumerate(flat_files):
        label = f"{raw_rel} files[{index}]"
        if not isinstance(entry, dict):
            fail(f"{label} is not an object")
        for key in ("path", "level", "year", "iso3", "units", "bytes"):
            if key not in entry:
                fail(f"{label} missing {key}")
        if entry.get("level") not in ("adm0", "adm1", "adm2"):
            fail(f"{label} has invalid level: {entry.get('level')!r}")
        if not _is_int(entry.get("year")) or not (1800 <= entry["year"] <= 2200):
            fail(f"{label} has invalid year: {entry.get('year')!r}")
        if not isinstance(entry.get("iso3"), str) or not re.fullmatch(r"[A-Z]{3}", entry["iso3"]):
            fail(f"{label} has invalid iso3: {entry.get('iso3')!r}")
        if entry.get("scope") not in (None, "country_native"):
            fail(f"{label} has invalid scope: {entry.get('scope')!r}")
        if not _is_int(entry.get("units")) or entry["units"] < 0:
            fail(f"{label} has invalid unit total: {entry.get('units')!r}")
        if not _is_int(entry.get("bytes")) or entry["bytes"] <= 0:
            fail(f"{label} has invalid byte size: {entry.get('bytes')!r}")
        rel_path = entry.get("path")
        if not isinstance(rel_path, str) or not re.fullmatch(r"adm[0-2]/[0-9]{4}/[A-Z]{3}\.json", rel_path):
            fail(f"{label} has invalid path: {rel_path!r}")
        shard_rel = f"{REQUIRED_RAW_GEOMETRY_PREFIX}{rel_path}"
        key = (entry["level"], entry["year"], entry["iso3"])
        if key in seen_keys:
            fail(f"{label} duplicates index identity {key}")
        if rel_path in seen_paths:
            fail(f"{label} duplicates shard path {rel_path}")
        seen_keys.add(key)
        seen_paths.add(rel_path)
        if shard_rel not in files:
            fail(f"raw-geometry shard referenced by {raw_rel} missing: {shard_rel}")
        referenced.add(shard_rel)
        level_file_counts[entry["level"]] = level_file_counts.get(entry["level"], 0) + 1
        descriptors[shard_rel] = {
            "level": entry["level"],
            "year": entry["year"],
            "iso3": entry["iso3"],
            "units": entry["units"],
        }
    levels_summary = raw.get("levels")
    if not isinstance(levels_summary, dict) or not levels_summary:
        fail(f"{raw_rel} must contain a non-empty levels summary")
    declared_total = 0
    for level, summary in levels_summary.items():
        if level not in ("adm0", "adm1", "adm2") or not isinstance(summary, dict):
            fail(f"{raw_rel} has invalid levels summary entry: {level!r}")
        level_files = summary.get("files")
        if not _is_int(level_files) or level_files < 0:
            fail(f"{raw_rel} levels.{level}.files is invalid: {level_files!r}")
        if level_files != level_file_counts.get(level, 0):
            fail(
                f"{raw_rel} levels.{level}.files={level_files} but files[] lists "
                f"{level_file_counts.get(level, 0)}"
            )
        declared_total += level_files
    if declared_total != len(flat_files):
        fail(f"{raw_rel} shard total {declared_total} != files[] {len(flat_files)}")
    countries = raw.get("countries")
    if not isinstance(countries, dict) or not countries:
        fail(f"{raw_rel} must contain a non-empty countries map")
    nested_paths: set[str] = set()
    for iso3, country in countries.items():
        if not isinstance(iso3, str) or not re.fullmatch(r"[A-Z]{3}", iso3) or not isinstance(country, dict):
            fail(f"{raw_rel} has invalid country entry: {iso3!r}")
        country_levels = country.get("levels")
        if not isinstance(country_levels, dict):
            fail(f"{raw_rel} countries.{iso3}.levels is invalid")
        for level, ldata in country_levels.items():
            if not isinstance(ldata, dict) or not isinstance(ldata.get("files"), dict):
                fail(f"{raw_rel} countries.{iso3}.levels.{level}.files is invalid")
            for year_key, rel_path in ldata["files"].items():
                if not isinstance(rel_path, str):
                    fail(f"{raw_rel} has non-string shard path for {iso3}/{level}/{year_key}")
                nested_paths.add(rel_path)
    if nested_paths != {rel[len(REQUIRED_RAW_GEOMETRY_PREFIX):] for rel in referenced}:
        fail(f"{raw_rel} countries tree and files[] disagree on shard paths")
    non_json_raw = sorted(
        rel for rel in files
        if rel.startswith(REQUIRED_RAW_GEOMETRY_PREFIX) and not rel.endswith(".json")
    )
    if non_json_raw:
        fail(f"raw-geometry public route may only contain JSON assets: {non_json_raw[:8]}")
    on_disk = {
        rel for rel in files
        if rel.startswith(REQUIRED_RAW_GEOMETRY_PREFIX)
        and rel.endswith(".json")
        and rel != raw_rel
    }
    if on_disk != referenced:
        missing = sorted(referenced - on_disk)
        unexpected = sorted(on_disk - referenced)
        fail(
            "raw-geometry shard closure mismatch: "
            f"missing={missing[:8]}, unexpected={unexpected[:8]}"
        )
    total_bytes = 0
    for shard_rel in sorted(referenced):
        _validate_raw_shard_file(files[shard_rel], descriptors[shard_rel], shard_rel)
        total_bytes += files[shard_rel].stat().st_size
    return len(referenced), total_bytes


def validate_country_names_asset(files: dict[str, Path]) -> None:
    rel = "assets/data/country-names-i18n.json"
    if rel not in files:
        fail(f"same-origin Functions/map dependency missing: {rel}")
    raw = parse_json(files[rel], rel)
    languages = raw.get("languages")
    names = raw.get("names")
    if not isinstance(languages, list) or not languages or not all(isinstance(lang, str) and lang for lang in languages):
        fail(f"{rel} must contain a non-empty languages[] list")
    if not isinstance(names, dict) or not names:
        fail(f"{rel} must contain a non-empty names map")
    for iso3, row in names.items():
        if not isinstance(iso3, str) or not re.fullmatch(r"[A-Z]{3}", iso3):
            fail(f"{rel} has invalid ISO3 key: {iso3!r}")
        if not isinstance(row, dict):
            fail(f"{rel} entry {iso3} is not an object")
        for lang in languages:
            value = row.get(lang)
            if not isinstance(value, str) or not value.strip():
                fail(f"{rel} entry {iso3} is missing a non-empty {lang} name")


def validate_feature_manifest(files: dict[str, Path], info: dict) -> tuple[list[str], bool]:
    features_value = info.get("features_included")
    required_value = info.get("required_feature_files")
    if features_value is None and required_value is None:
        # Legacy release-info (old rollback rebuild): keep the old contract.
        features: list[str] = []
        required: list[str] = []
    else:
        if not isinstance(features_value, list) or not isinstance(required_value, list):
            fail("release-info features_included/required_feature_files must be lists")
        features = [str(item) for item in features_value]
        if len(set(features)) != len(features):
            fail("release-info features_included contains duplicates")
        unknown = [name for name in features if name not in FEATURE_REQUIRED_FILES]
        if unknown:
            fail(f"release-info declares unknown features: {unknown}")
        required = [str(item).replace("\\", "/") for item in required_value]
        if len(set(required)) != len(required):
            fail("release-info required_feature_files contains duplicates")
        expected = sorted({rel for name in features for rel in FEATURE_REQUIRED_FILES[name]})
        if sorted(set(required)) != expected:
            fail(
                "release-info required_feature_files mismatch: "
                f"declared={sorted(set(required))}, expected={expected}"
            )
        for rel in expected:
            if rel not in files:
                fail(f"reviewed feature file missing from dist: {rel}")
    raw_required = "raw_vector" in features
    if raw_required != bool(info.get("raw_geometry_required")):
        fail("release-info raw_geometry_required disagrees with features_included")
    raw_index = info.get("raw_geometry_index")
    if raw_required:
        if raw_index != REQUIRED_RAW_GEOMETRY_INDEX:
            fail("release-info raw_geometry_index must be the reviewed v1 index path")
    elif raw_index:
        fail("release-info raw_geometry_index set without raw_vector feature")
    else:
        for marker in FEATURE_RAW_MARKERS:
            if marker in files:
                fail(f"raw vector runtime present without raw_vector feature manifest: {marker}")
    return features, raw_required


def validate_feature_headers(files: dict[str, Path]) -> None:
    headers_text = files["_headers"].read_text(encoding="utf-8")
    fzstd_block = _header_rule_block(
        headers_text, "/assets/vendor/geo-parquet/fzstd-0.1.1/esm/index.mjs"
    )
    if not _block_has_header(fzstd_block, "Content-Type: text/javascript; charset=utf-8"):
        fail("_headers missing exact text/javascript for the reviewed fzstd index.mjs")
    raw_pattern = "/assets/data/raw-geometry/v1/*"
    raw_block = _header_rule_block(headers_text, raw_pattern)
    if not _block_has_header(raw_block, "Content-Type: application/json; charset=utf-8"):
        fail("_headers raw-geometry JSON route missing exact application/json")
    if not _block_has_header(raw_block, "Access-Control-Allow-Origin: *"):
        fail("_headers raw-geometry JSON route missing exact Access-Control-Allow-Origin: *")
    # The wildcard is the only raw-geometry CORS rule; an exact index rule that
    # also emits Access-Control-Allow-Origin would stack duplicate headers.
    index_path = "/assets/data/raw-geometry/v1/index.json"
    for pattern, block in _header_rule_blocks(headers_text):
        if pattern == raw_pattern:
            continue
        if _header_pattern_matches(pattern, index_path) and any(
            line.lower().startswith("access-control-allow-origin:") for line in block.splitlines()
        ):
            fail(f"_headers duplicates raw-geometry index CORS via rule: {pattern}")
    for rel in REQUIRED_COUNTRY_YEAR_CSV_COLUMNS:
        block = _header_rule_block(headers_text, f"/{rel}")
        if not _block_has_header(block, "Content-Type: text/csv; charset=utf-8"):
            fail(f"_headers {rel} missing exact text/csv")
        if not _block_has_header(block, "Access-Control-Allow-Origin: *"):
            fail(f"_headers {rel} missing exact Access-Control-Allow-Origin: *")


def validate_feature_provenance(files: dict[str, Path], required: bool) -> None:
    fp_files = sorted(rel for rel in files if rel.startswith("assets/data/feature-provenance/"))
    if not fp_files:
        if required:
            fail(f"feature-provenance requires {EXPECTED_FEATURE_PROVENANCE_FILES} ISO3 files, found 0")
        return
    pattern = re.compile(r"^assets/data/feature-provenance/v1/[A-Z]{3}\.json$")
    bad_paths = [rel for rel in fp_files if not pattern.fullmatch(rel)]
    if bad_paths:
        fail(f"feature-provenance assets must be direct <ISO3>.json files: {bad_paths[:8]}")
    if len(fp_files) != EXPECTED_FEATURE_PROVENANCE_FILES:
        fail(
            f"feature-provenance requires {EXPECTED_FEATURE_PROVENANCE_FILES} ISO3 files, "
            f"found {len(fp_files)}"
        )
    raw_index_keys: set[tuple[str, str]] | None = None
    shard_unit_cache: dict[str, set[str]] = {}
    raw_index_rel = REQUIRED_RAW_GEOMETRY_INDEX

    def get_raw_index_keys() -> set[tuple[str, str]]:
        nonlocal raw_index_keys
        if raw_index_keys is not None:
            return raw_index_keys
        if raw_index_rel not in files:
            fail("feature-provenance snapshots require the raw-geometry index")
        raw_doc = parse_json(files[raw_index_rel], raw_index_rel)
        flat = raw_doc.get("files")
        if not isinstance(flat, list):
            fail(f"{raw_index_rel} files[] missing for feature-provenance reference check")
        keys: set[tuple[str, str]] = set()
        for entry in flat:
            if isinstance(entry, dict):
                iso3 = entry.get("iso3")
                level = entry.get("level")
                year = entry.get("year")
                if isinstance(iso3, str) and isinstance(level, str) and isinstance(year, int):
                    keys.add((iso3, f"{level}/{year}"))
        raw_index_keys = keys
        return keys

    def get_shard_units(shard_rel: str) -> set[str]:
        if shard_rel in shard_unit_cache:
            return shard_unit_cache[shard_rel]
        if shard_rel not in files:
            fail(f"feature-provenance override references missing shard: {shard_rel}")
        doc = parse_json(files[shard_rel], shard_rel)
        units = doc.get("units")
        if not isinstance(units, list):
            fail(f"{shard_rel} units[] missing for feature-provenance reference check")
        ids = {str(unit.get("unit_id")) for unit in units if isinstance(unit, dict) and unit.get("unit_id")}
        shard_unit_cache[shard_rel] = ids
        return ids

    for rel in fp_files:
        iso3 = Path(rel).stem
        doc = parse_json(files[rel], rel)
        if doc.get("v") != 1 or doc.get("iso3") != iso3 or doc.get("scope") != "country_native":
            fail(f"{rel} must have v=1, matching iso3={iso3}, scope=country_native")
        sources = doc.get("sources")
        if not isinstance(sources, list) or not sources:
            fail(f"{rel} must contain a non-empty sources[] list")
        for source_index, source in enumerate(sources):
            if not isinstance(source, dict):
                fail(f"{rel} sources[{source_index}] is not an object")
            missing = [key for key in FEATURE_PROVENANCE_SOURCE_KEYS if key not in source]
            if missing:
                fail(f"{rel} sources[{source_index}] missing fields: {', '.join(missing)}")
            for key in FEATURE_PROVENANCE_SOURCE_KEYS:
                if source[key] is not None and not isinstance(source[key], str):
                    fail(f"{rel} sources[{source_index}].{key} must be a string or null")
        snapshots = doc.get("snapshots")
        if not isinstance(snapshots, dict):
            fail(f"{rel} must contain a snapshots object")
        if snapshots:
            raw_keys = get_raw_index_keys()
        for snap_key, snap in snapshots.items():
            if not isinstance(snap_key, str) or not re.fullmatch(r"adm[0-2]/[0-9]{4}", snap_key):
                fail(f"{rel} has invalid snapshot key: {snap_key!r}")
            if not isinstance(snap, dict):
                fail(f"{rel} snapshot {snap_key} is not an object")
            default = snap.get("default")
            if not _is_int(default) or default < 0 or default >= len(sources):
                fail(f"{rel} snapshot {snap_key} default source index out of range: {default!r}")
            overrides = snap.get("overrides")
            if not isinstance(overrides, dict):
                fail(f"{rel} snapshot {snap_key} overrides must be an object")
            for unit_id, source_index in overrides.items():
                if not isinstance(unit_id, str) or not unit_id:
                    fail(f"{rel} snapshot {snap_key} has invalid override unit_id: {unit_id!r}")
                if not _is_int(source_index) or source_index < 0 or source_index >= len(sources):
                    fail(
                        f"{rel} snapshot {snap_key} override {unit_id} source index out of range: "
                        f"{source_index!r}"
                    )
            units = snap.get("units")
            if not _is_int(units) or units < 0:
                fail(f"{rel} snapshot {snap_key} has invalid units count: {units!r}")
            member_crc = snap.get("memberCrc")
            if member_crc is not None and (not _is_int(member_crc) or member_crc < 0):
                fail(f"{rel} snapshot {snap_key} has invalid memberCrc: {member_crc!r}")
            if (iso3, snap_key) not in raw_keys:
                fail(f"{rel} snapshot {snap_key} references a missing raw-geometry shard")
            shard_rel = f"{REQUIRED_RAW_GEOMETRY_PREFIX}{snap_key}/{iso3}.json"
            if overrides:
                unit_ids = get_shard_units(shard_rel)
                for unit_id in overrides:
                    if unit_id not in unit_ids:
                        fail(f"{rel} snapshot {snap_key} override references unknown unit_id: {unit_id}")


def validate_optional_open_data_json(files: dict[str, Path]) -> None:
    headers_text = files["_headers"].read_text(encoding="utf-8")
    for rel in OPTIONAL_OPEN_DATA_JSON:
        path = files.get(rel)
        if path is None:
            continue
        doc = parse_json(path, rel)
        rows = doc.get("rows")
        if not isinstance(rows, list) or len(rows) != 60:
            fail(f"{rel} must contain 60 evidence rows (15 x 4 anchors)")
        anchors = (2000, 2010, 2020, 2025)
        by_year: dict[int, list[dict]] = {year: [] for year in anchors}
        for row in rows:
            if not isinstance(row, dict) or row.get("anchor_year") not in by_year:
                fail(f"{rel} has invalid evidence row anchor_year")
            by_year[row["anchor_year"]].append(row)
        for year in anchors:
            year_rows = by_year[year]
            if len(year_rows) != 15:
                fail(f"{rel} anchor {year} must contain 15 rows")
            indexes = set()
            for row in year_rows:
                index = row.get("row_index_0based")
                if not _is_int(index) or not (0 <= index < 15):
                    fail(f"{rel} anchor {year} has invalid row_index_0based")
                if index in indexes:
                    fail(f"{rel} anchor {year} duplicates row_index_0based {index}")
                indexes.add(index)
                src = row.get("source_7col") or {}
                web = row.get("web_8prop") or {}
                if src.get("unit_id") != "u_90e016649460" or src.get("iso3") != "PRI" or src.get("name") != "Puerto Rico":
                    fail(f"{rel} anchor {year} source_7col mismatch")
                if web.get("unit_id") != "u_90e016649460" or web.get("iso3") != "PRI" or web.get("name") != "Puerto Rico":
                    fail(f"{rel} anchor {year} web_8prop identity mismatch")
                if web.get("parent_unit_id") != "u_fd53aa001906":
                    fail(f"{rel} anchor {year} web_8prop parent_unit_id mismatch")
                geom_sha = web.get("web_geom_sha256")
                if not isinstance(geom_sha, str) or not re.fullmatch(r"[0-9a-f]{64}", geom_sha):
                    fail(f"{rel} anchor {year} has invalid web_geom_sha256")
            if indexes != set(range(15)):
                fail(f"{rel} anchor {year} row indexes are not 0..14")
        summary = doc.get("summary") or {}
        if summary.get("all_15x4_are_2011_2025_records_not_same_record_duplicates") is not True:
            fail(f"{rel} summary does not confirm distinct annual records")
        minimal = summary.get("minimal_keep_table") or {}
        for year in anchors:
            cell = minimal.get(str(year)) or {}
            if cell.get("before") != 15 or not _is_int(cell.get("drop")) or cell["drop"] <= 0:
                fail(f"{rel} summary minimal_keep_table[{year}] invalid")
        block = _header_rule_block(headers_text, f"/{rel}")
        if not _block_has_header(block, "Content-Type: application/json; charset=utf-8"):
            fail(f"_headers {rel} missing exact application/json")
        if not _block_has_header(block, "Access-Control-Allow-Origin: *"):
            fail(f"_headers {rel} missing exact Access-Control-Allow-Origin: *")


def _require_open_data_header(
    headers_text: str,
    rule_path: str,
    content_type: str,
    extra_headers: tuple[str, ...],
    label: str,
) -> None:
    block = _header_rule_block(headers_text, rule_path)
    if not _block_has_header(block, f"Content-Type: {content_type}"):
        fail(f"_headers {rule_path} missing exact {content_type} for {label}")
    if not _block_has_header(block, "Access-Control-Allow-Origin: *"):
        fail(f"_headers {rule_path} missing exact Access-Control-Allow-Origin: * for {label}")
    for expected in extra_headers:
        if not _block_has_header(block, expected):
            fail(f"_headers {rule_path} missing exact {expected} for {label}")


def _validate_open_data_text(path: Path, rel: str, suffix: str) -> None:
    if path.stat().st_size == 0:
        fail(f"open-data resource is empty: {rel}")
    if suffix in (".json", ".geojson"):
        parse_json(path, rel)
    elif suffix == ".csv":
        validate_csv_table(path, rel)
    else:
        try:
            if not path.read_text(encoding="utf-8").strip():
                fail(f"open-data resource is empty: {rel}")
        except Exception as exc:
            fail(f"{rel} is not valid UTF-8 text: {exc}")


def validate_additional_open_data_assets(files: dict[str, Path]) -> None:
    headers_text = files["_headers"].read_text(encoding="utf-8")
    for rel, (rule_path, content_type, extra_headers) in ADDITIONAL_OPEN_DATA_EXACT_RULES.items():
        path = files.get(rel)
        if path is None:
            continue
        _validate_open_data_text(path, rel, Path(rel).suffix.lower())
        _require_open_data_header(headers_text, rule_path, content_type, extra_headers, rel)
    for rel in sorted(files):
        if not rel.startswith("open-data/package-notes/"):
            continue
        suffix = Path(rel).suffix.lower()
        rule = OPEN_DATA_PACKAGE_NOTE_HEADER_RULES.get(suffix)
        if rule is None:
            fail(f"unexpected open-data package note extension: {rel}")
        _validate_open_data_text(files[rel], rel, suffix)
        _require_open_data_header(headers_text, rule[0], rule[1], (), rel)
    for rel in sorted(files):
        if not rel.startswith("open-data/countries/"):
            continue
        if Path(rel).suffix.lower() != ".csv":
            fail(f"unexpected file in open-data/countries: {rel}")
        validate_csv_table(files[rel], rel)
        _require_open_data_header(
            headers_text,
            OPEN_DATA_COUNTRY_CSV_HEADER_RULE[0],
            OPEN_DATA_COUNTRY_CSV_HEADER_RULE[1],
            (),
            rel,
        )
    overview_meta = files.get("open-data/v1.1-global-adm1-2025-overview.json")
    if overview_meta is not None:
        meta = parse_json(overview_meta, "open-data/v1.1-global-adm1-2025-overview.json")
        geo_rel = meta.get("path")
        if geo_rel != "open-data/v1.1-global-adm1-2025-overview.geojson":
            fail("open-data/v1.1-global-adm1-2025-overview.json path is not the exact overview GeoJSON")
        geo_path = files.get(geo_rel)
        if geo_path is None:
            fail(f"open-data/v1.1-global-adm1-2025-overview.json references missing file: {geo_rel}")
        if meta.get("bytes") != geo_path.stat().st_size:
            fail("open-data/v1.1-global-adm1-2025-overview.json byte count mismatch")
        digest = meta.get("sha256")
        if not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest.lower()):
            fail("open-data/v1.1-global-adm1-2025-overview.json has invalid sha256")
        if sha256_file(geo_path) != digest.lower():
            fail("open-data/v1.1-global-adm1-2025-overview.json SHA256 mismatch")
    manifest = files.get("open-data/package-notes/MANIFEST.csv")
    if manifest is not None:
        try:
            with manifest.open("r", encoding="utf-8-sig", newline="") as stream:
                reader = csv.DictReader(stream)
                rows = list(reader)
                fieldnames = reader.fieldnames
        except Exception as exc:
            fail(f"cannot read open-data/package-notes/MANIFEST.csv: {exc}")
        if set(fieldnames or []) != {"path", "bytes", "sha256", "media_type", "description"}:
            fail("open-data/package-notes/MANIFEST.csv has unexpected columns")
        content_types = {
            ".csv": "text/csv; charset=utf-8",
            ".json": "application/json; charset=utf-8",
            ".md": "text/markdown; charset=utf-8",
        }
        for row in rows:
            raw_path = (row.get("path") or "").strip()
            if not raw_path.startswith("/open-data/"):
                fail(f"open-data/package-notes/MANIFEST.csv has unsafe path: {raw_path!r}")
            rel = raw_path.lstrip("/")
            target = files.get(rel)
            if target is None:
                fail(f"open-data/package-notes/MANIFEST.csv lists missing file: {rel}")
            raw_bytes = (row.get("bytes") or "").strip()
            if not raw_bytes.isdigit() or int(raw_bytes) != target.stat().st_size:
                fail(f"open-data/package-notes/MANIFEST.csv byte mismatch: {rel}")
            digest = (row.get("sha256") or "").strip().lower()
            if not re.fullmatch(r"[0-9a-f]{64}", digest) or sha256_file(target) != digest:
                fail(f"open-data/package-notes/MANIFEST.csv SHA256 mismatch: {rel}")
            expected_media = content_types.get(Path(rel).suffix.lower())
            if expected_media is None or (row.get("media_type") or "").strip() != expected_media:
                fail(f"open-data/package-notes/MANIFEST.csv media_type mismatch: {rel}")


def validate_optional_public_assets(files: dict[str, Path], raw_geometry_required: bool) -> None:
    headers_text = files["_headers"].read_text(encoding="utf-8")
    for rel in OPTIONAL_AUDIT_CSVS:
        path = files.get(rel)
        if path is None:
            continue
        validate_csv_table(path, rel, OPTIONAL_AUDIT_CSV_COLUMNS.get(rel))
        block = _header_rule_block(headers_text, f"/{rel}")
        if not _block_has_header(block, "Content-Type: text/csv; charset=utf-8"):
            fail(f"_headers {rel} missing exact text/csv")
        if not _block_has_header(block, "Access-Control-Allow-Origin: *"):
            fail(f"_headers {rel} missing exact Access-Control-Allow-Origin: *")
    for rel in OPTIONAL_PUBLIC_ASSETS:
        path = files.get(rel)
        if path is None:
            continue
        if path.stat().st_size == 0:
            fail(f"optional public asset is empty: {rel}")
        block = _header_rule_block(headers_text, f"/{rel}")
        if not _block_has_header(block, "Content-Type: text/javascript; charset=utf-8"):
            fail(f"_headers {rel} missing exact text/javascript")
        if not _block_has_header(block, "Access-Control-Allow-Origin: *"):
            fail(f"_headers {rel} missing exact Access-Control-Allow-Origin: *")
    validate_feature_provenance(files, raw_geometry_required)

    policy_path = files.get(GLOBAL_DETAIL_POLICY_REL)
    if policy_path is not None:
        policy = parse_json(policy_path, GLOBAL_DETAIL_POLICY_REL)
        allowed = policy.get("allowed")
        if policy.get("v") != 1 or not isinstance(allowed, dict) or not allowed:
            fail(f"{GLOBAL_DETAIL_POLICY_REL} must have v=1 and a non-empty allowed object")
        if REQUIRED_RAW_GEOMETRY_INDEX not in files:
            fail(f"{GLOBAL_DETAIL_POLICY_REL} requires the raw-geometry index for reference validation")
        raw_doc = parse_json(files[REQUIRED_RAW_GEOMETRY_INDEX], REQUIRED_RAW_GEOMETRY_INDEX)
        raw_keys = {
            (entry.get("iso3"), f"{entry.get('level')}/{entry.get('year')}")
            for entry in raw_doc.get("files", [])
            if isinstance(entry, dict)
        }
        for detail_key, isos in allowed.items():
            if not isinstance(detail_key, str) or not re.fullmatch(r"adm[0-2]/[0-9]{4}", detail_key):
                fail(f"{GLOBAL_DETAIL_POLICY_REL} has invalid allowed key: {detail_key!r}")
            if not isinstance(isos, list) or not isos:
                fail(f"{GLOBAL_DETAIL_POLICY_REL} allowed[{detail_key}] must be a non-empty ISO3 list")
            seen_isos: set[str] = set()
            for iso3 in isos:
                if not isinstance(iso3, str) or not re.fullmatch(r"[A-Z]{3}", iso3):
                    fail(f"{GLOBAL_DETAIL_POLICY_REL} allowed[{detail_key}] has invalid ISO3: {iso3!r}")
                if iso3 in seen_isos:
                    fail(f"{GLOBAL_DETAIL_POLICY_REL} allowed[{detail_key}] duplicates ISO3: {iso3}")
                seen_isos.add(iso3)
                if (iso3, detail_key) not in raw_keys:
                    fail(
                        f"{GLOBAL_DETAIL_POLICY_REL} allowed {iso3}/{detail_key} "
                        "references a missing raw-geometry shard"
                    )
        block = _header_rule_block(headers_text, f"/{GLOBAL_DETAIL_POLICY_REL}")
        if not _block_has_header(block, "Content-Type: application/json; charset=utf-8"):
            fail(f"_headers {GLOBAL_DETAIL_POLICY_REL} missing exact application/json")
        if not _block_has_header(block, "Access-Control-Allow-Origin: *"):
            fail(f"_headers {GLOBAL_DETAIL_POLICY_REL} missing exact Access-Control-Allow-Origin: *")

    global_files = sorted(rel for rel in files if rel.startswith(GLOBAL_ADM0_PREFIX))
    global_js = "assets/js/global-adm0-geometry.js" in files
    if global_files or global_js:
        if not global_js:
            fail("global-adm0-geometry.js missing while global-adm0 data is present")
        if GLOBAL_ADM0_INDEX not in files:
            fail(f"global-adm0 index missing: {GLOBAL_ADM0_INDEX}")
        bad_global = [
            rel for rel in global_files
            if not rel.startswith("assets/data/global-adm0/v1/") or not rel.endswith(".json")
        ]
        if bad_global:
            fail(f"global-adm0 assets must be public JSON under v1/: {bad_global[:8]}")
        for rel in global_files:
            parse_json(files[rel], rel)
        idx = parse_json(files[GLOBAL_ADM0_INDEX], GLOBAL_ADM0_INDEX)
        if idx.get("v") != 1 or idx.get("scope") != "CN_standard":
            fail(f"{GLOBAL_ADM0_INDEX} must have v=1 and scope=CN_standard")
        years = idx.get("years")
        if not isinstance(years, dict) or not years:
            fail(f"{GLOBAL_ADM0_INDEX} must contain a non-empty years object")
        for year_key, year_doc in years.items():
            if not isinstance(year_key, str) or not re.fullmatch(r"[0-9]{4}", year_key):
                fail(f"{GLOBAL_ADM0_INDEX} has invalid year key: {year_key!r}")
            if not isinstance(year_doc, dict):
                fail(f"{GLOBAL_ADM0_INDEX} years[{year_key}] is not an object")
            if not isinstance(year_doc.get("url"), str) or not year_doc["url"]:
                fail(f"{GLOBAL_ADM0_INDEX} years[{year_key}] missing url")
            if not _is_int(year_doc.get("bytes")) or year_doc["bytes"] <= 0:
                fail(f"{GLOBAL_ADM0_INDEX} years[{year_key}] has invalid bytes")
            sha = year_doc.get("sha256")
            if not isinstance(sha, str) or not re.fullmatch(r"[0-9a-f]{64}", sha):
                fail(f"{GLOBAL_ADM0_INDEX} years[{year_key}] has invalid sha256")
            units = year_doc.get("units")
            if not isinstance(units, list) or not units:
                fail(f"{GLOBAL_ADM0_INDEX} years[{year_key}] must contain non-empty units[]")
            seen_unit_ids: set[str] = set()
            for unit_index, unit in enumerate(units):
                label = f"{GLOBAL_ADM0_INDEX} years[{year_key}].units[{unit_index}]"
                if not isinstance(unit, dict):
                    fail(f"{label} is not an object")
                iso3 = unit.get("iso3")
                if not isinstance(iso3, str) or not re.fullmatch(r"[A-Z]{3}", iso3):
                    fail(f"{label} has invalid iso3: {iso3!r}")
                unit_id = unit.get("unit_id")
                if not isinstance(unit_id, str) or not unit_id:
                    fail(f"{label} has invalid unit_id: {unit_id!r}")
                if unit_id in seen_unit_ids:
                    fail(f"{label} duplicates unit_id {unit_id}")
                seen_unit_ids.add(unit_id)
                row_group = unit.get("rowGroup")
                row_within = unit.get("rowWithinGroup")
                geom_offset = unit.get("geometryOffset")
                geom_length = unit.get("geometryLength")
                num_values = unit.get("numValues")
                if not _is_int(row_group) or row_group < 0:
                    fail(f"{label} has invalid rowGroup: {row_group!r}")
                if not _is_int(row_within) or row_within < 0:
                    fail(f"{label} has invalid rowWithinGroup: {row_within!r}")
                if not _is_int(num_values) or num_values <= 0 or row_within >= num_values:
                    fail(f"{label} rowWithinGroup out of range for numValues: {row_within!r}/{num_values!r}")
                if not _is_int(geom_offset) or geom_offset < 0:
                    fail(f"{label} has invalid geometryOffset: {geom_offset!r}")
                if not _is_int(geom_length) or geom_length <= 0:
                    fail(f"{label} has invalid geometryLength: {geom_length!r}")
                props = unit.get("properties")
                if props is not None:
                    if not isinstance(props, dict):
                        fail(f"{label} properties must be an object")
                    if props.get("iso3") is not None and props.get("iso3") != iso3:
                        fail(f"{label} properties.iso3 disagrees with unit iso3")
        glob_block = _header_rule_block(headers_text, "/assets/data/global-adm0/v1/*")
        if not _block_has_header(glob_block, "Content-Type: application/json; charset=utf-8"):
            fail("_headers global-adm0 JSON route missing exact application/json")
        if not _block_has_header(glob_block, "Access-Control-Allow-Origin: *"):
            fail("_headers global-adm0 JSON route missing exact Access-Control-Allow-Origin: *")


def _equal_earth_hex64(value, label: str) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"[0-9a-f]{64}", value):
        fail(f"{label} must be a lowercase hex SHA-256")
    return value


def _is_safe_int(value) -> bool:
    return (
        isinstance(value, int)
        and not isinstance(value, bool)
        and abs(value) <= EQUAL_EARTH_MAX_SAFE_INT
    )


def _equal_earth_nonneg_int(value, label: str) -> int:
    if not _is_safe_int(value) or value < 0:
        fail(f"{label} must be a safe integer >= 0: {value!r}")
    return value


def _equal_earth_safe_int(value, label: str) -> int:
    if not _is_safe_int(value):
        fail(f"{label} must be a safe integer: {value!r}")
    return value


def _is_link_like(path: Path) -> bool:
    """True for symlinks and (on Windows) junctions/reparse points."""
    if path.is_symlink():
        return True
    try:
        st = path.lstat()
    except OSError:
        return False
    attrs = getattr(st, "st_file_attributes", 0)
    return bool(attrs & 0x400)  # FILE_ATTRIBUTE_REPARSE_POINT


def _ee_identity(level: str, year: int, continent) -> str:
    return f"{level}/{year}/{continent or ''}"


def validate_equal_earth_completeness(entries: list[dict], label: str) -> None:
    """Require the full reviewed projection set: 4 ADM0 + 4 ADM1 anchors + 7-continent ADM2."""
    required: set[str] = set()
    for year in EQUAL_EARTH_ANCHOR_YEARS:
        required.add(_ee_identity("adm0", year, None))
        required.add(_ee_identity("adm1", year, None))
    for continent in EQUAL_EARTH_CONTINENTS:
        required.add(_ee_identity("adm2", 2025, continent))
    actual: set[str] = set()
    for entry in entries:
        identity = _ee_identity(entry["level"], entry["year"], entry.get("continent"))
        if identity in actual:
            fail(f"{label} duplicates equal-earth identity {identity}")
        actual.add(identity)
    missing = sorted(required - actual)
    unexpected = sorted(actual - required)
    if missing or unexpected:
        fail(
            f"{label} is not the complete full equal-earth manifest: "
            f"missing={missing}, unexpected={unexpected}"
        )


def validate_equal_earth_manifest(manifest: dict, label: str) -> list[dict]:
    """Validate the projection manifest's exact top-level and file identities."""
    schema = manifest.get("schema")
    if isinstance(schema, bool) or not isinstance(schema, int) or schema != 1:
        fail(f"{label} schema must be the integer number 1")
    if manifest.get("tile_format") != EQUAL_EARTH_TILE_FORMAT:
        fail(f"{label} tile_format must be {EQUAL_EARTH_TILE_FORMAT}")
    if manifest.get("projection") != EQUAL_EARTH_PROJECTION:
        fail(f"{label} projection must be {EQUAL_EARTH_PROJECTION}")
    if manifest.get("data_version") != EQUAL_EARTH_DATA_VERSION:
        fail(f"{label} data_version must be {EQUAL_EARTH_DATA_VERSION}")
    grid = manifest.get("tile_grid")
    if not isinstance(grid, dict):
        fail(f"{label} tile_grid must be an object")
    extent = grid.get("extent")
    if not isinstance(extent, list) or len(extent) != 4 or not all(_is_number(v) for v in extent):
        fail(f"{label} tile_grid.extent must be a four-number square")
    expected_extent = (
        -EQUAL_EARTH_EXTENT,
        -EQUAL_EARTH_EXTENT,
        EQUAL_EARTH_EXTENT,
        EQUAL_EARTH_EXTENT,
    )
    for got, want in zip(extent, expected_extent):
        if abs(float(got) - want) > 1e-3:
            fail(f"{label} tile_grid.extent must be the +/-{EQUAL_EARTH_EXTENT} square")
    if not _is_safe_int(grid.get("tile_size")) or grid.get("tile_size") != EQUAL_EARTH_TILE_SIZE:
        fail(f"{label} tile_grid.tile_size must be {EQUAL_EARTH_TILE_SIZE}")
    if not _is_safe_int(grid.get("minzoom")) or grid.get("minzoom") != EQUAL_EARTH_MINZOOM:
        fail(f"{label} tile_grid.minzoom must be {EQUAL_EARTH_MINZOOM}")
    if not _is_safe_int(grid.get("maxzoom")) or grid.get("maxzoom") != EQUAL_EARTH_MAXZOOM:
        fail(f"{label} tile_grid.maxzoom must be {EQUAL_EARTH_MAXZOOM}")
    files = manifest.get("files")
    if not isinstance(files, list) or not files:
        fail(f"{label} files[] must be a non-empty array")

    empty_sha = hashlib.sha256(b"").hexdigest()
    seen_keys: set[str] = set()
    seen_paths: set[str] = set()
    entries: list[dict] = []
    for index, entry in enumerate(files):
        elabel = f"{label} files[{index}]"
        if not isinstance(entry, dict):
            fail(f"{elabel} is not an object")
        key = entry.get("key")
        if not isinstance(key, str) or not EQUAL_EARTH_KEY_RE.match(key) or key in (".", ".."):
            fail(f"{elabel} has invalid key: {key!r}")
        if key in seen_keys:
            fail(f"{elabel} duplicates key: {key}")
        seen_keys.add(key)
        level = entry.get("level")
        if level not in EQUAL_EARTH_LEVELS:
            fail(f"{elabel} level must be one of {EQUAL_EARTH_LEVELS}: {level!r}")
        year = _equal_earth_nonneg_int(entry.get("year"), f"{elabel} year")
        if not (1800 <= year <= 2200):
            fail(f"{elabel} year out of range: {year}")
        continent = entry.get("continent")
        if continent is not None and (
            not isinstance(continent, str)
            or not re.fullmatch(r"[A-Za-z][A-Za-z0-9_ -]{0,63}", continent)
        ):
            fail(f"{elabel} has invalid continent: {continent!r}")
        _equal_earth_nonneg_int(entry.get("unit_count"), f"{elabel} unit_count")
        empty_placeholder = entry.get("empty_placeholder")
        if not isinstance(empty_placeholder, bool):
            fail(f"{elabel} empty_placeholder must be a boolean")
        bbox = entry.get("bbox")
        if empty_placeholder:
            # Equal Earth contract: empty placeholder entries carry bbox=null.
            if bbox is not None:
                fail(f"{elabel} empty_placeholder bbox must be null")
        else:
            if not isinstance(bbox, list) or len(bbox) != 4 or not all(_is_number(v) for v in bbox):
                fail(f"{elabel} bbox must be four numbers")
            minx, miny, maxx, maxy = (float(v) for v in bbox)
            tol = EQUAL_EARTH_BBOX_FLOAT_TOL
            if minx - tol > maxx or miny - tol > maxy:
                fail(f"{elabel} bbox is reversed (must be west<=east and south<=north)")
            if not (
                -180.0 - tol <= minx <= 180.0 + tol
                and -180.0 - tol <= maxx <= 180.0 + tol
                and -90.0 - tol <= miny <= 90.0 + tol
                and -90.0 - tol <= maxy <= 90.0 + tol
            ):
                fail(f"{elabel} bbox must be EPSG:4326 degrees in [-180,180,-90,90]")
        _equal_earth_hex64(entry.get("source_sha256"), f"{elabel} source_sha256")
        file_size = _equal_earth_nonneg_int(entry.get("file_size"), f"{elabel} file_size")
        archive_sha = _equal_earth_hex64(entry.get("sha256"), f"{elabel} sha256")
        chunk_size = entry.get("chunk_size")
        if not _is_safe_int(chunk_size) or chunk_size != EQUAL_EARTH_CHUNK_SIZE:
            fail(f"{elabel} chunk_size must be {EQUAL_EARTH_CHUNK_SIZE}")
        chunks = entry.get("chunks")
        if not isinstance(chunks, list):
            fail(f"{elabel} chunks must be an array")
        if empty_placeholder:
            if chunks or file_size != 0 or archive_sha != empty_sha:
                fail(
                    f"{elabel} empty_placeholder must have no chunks, "
                    "file_size 0 and the empty SHA-256"
                )
        elif not chunks:
            fail(f"{elabel} must reference at least one chunk")
        running = 0
        normalized_chunks: list[dict] = []
        for cindex, chunk in enumerate(chunks):
            clabel = f"{elabel} chunks[{cindex}]"
            if not isinstance(chunk, dict):
                fail(f"{clabel} is not an object")
            path = chunk.get("path")
            if not isinstance(path, str):
                fail(f"{clabel} path must be a string")
            match = EQUAL_EARTH_CHUNK_PATH_RE.match(path)
            if not match:
                fail(f"{clabel} path must be chunks/<key>/<idx>.bin: {path!r}")
            if match.group(1) != key:
                fail(f"{clabel} path key {match.group(1)!r} disagrees with file key {key!r}")
            seq_text = match.group(2)
            if len(seq_text) > EQUAL_EARTH_SEQ_MAX_DIGITS:
                fail(f"{clabel} chunk seq is too long: {seq_text!r}")
            seq_value = int(seq_text)
            if not _is_safe_int(seq_value) or seq_value != cindex:
                fail(f"{clabel} chunk seq {seq_text!r} must equal its array index {cindex}")
            if path in seen_paths:
                fail(f"{clabel} duplicates chunk path: {path}")
            seen_paths.add(path)
            size = _equal_earth_nonneg_int(chunk.get("size"), f"{clabel} size")
            if size == 0:
                fail(f"{clabel} size must be positive")
            if size > chunk_size:
                fail(f"{clabel} size {size} exceeds chunk_size {chunk_size}")
            if cindex < len(chunks) - 1 and size != chunk_size:
                fail(f"{clabel} non-final chunk must be exactly {chunk_size} bytes")
            _equal_earth_hex64(chunk.get("sha256"), f"{clabel} sha256")
            running += size
            normalized_chunks.append(
                {"path": path, "size": size, "sha256": chunk["sha256"]}
            )
        if running != file_size:
            fail(f"{elabel} file_size {file_size} != sum of chunk sizes {running}")
        entries.append(
            {
                "key": key,
                "level": level,
                "year": year,
                "continent": continent,
                "chunks": normalized_chunks,
                "file_size": file_size,
                "sha256": archive_sha,
                "empty_placeholder": empty_placeholder,
            }
        )
    validate_equal_earth_completeness(entries, label)
    return entries


def _validate_pmtiles_v3_header(head: bytes, archive_size: int, label: str) -> None:
    """Require a real PMTiles v3 header and magic for non-empty archives."""
    if archive_size < PMTILES_V3_HEADER_BYTES:
        fail(
            f"{label} PMTiles archive is smaller than the 127-byte v3 header: "
            f"{archive_size} bytes"
        )
    if len(head) < PMTILES_V3_HEADER_BYTES:
        fail(f"{label} PMTiles v3 header could not be read")
    if head[0:7] != PMTILES_MAGIC:
        fail(f"{label} PMTiles magic is missing")
    if head[7] != 3:
        fail(f"{label} PMTiles spec version must be 3, got {head[7]}")
    (
        root_off,
        root_len,
        meta_off,
        meta_len,
        leaf_off,
        leaf_len,
        data_off,
        data_len,
    ) = struct.unpack_from("<8Q", head, 8)
    addressed, tile_entries, tile_contents = struct.unpack_from("<3Q", head, 72)
    clustered = head[96]
    internal_comp = head[97]
    tile_comp = head[98]
    tile_type = head[99]
    min_zoom = head[100]
    max_zoom = head[101]
    min_lon, min_lat, max_lon, max_lat = struct.unpack_from("<4i", head, 102)
    center_zoom = head[118]
    center_lon, center_lat = struct.unpack_from("<2i", head, 119)
    for name, value in (
        ("root_offset", root_off),
        ("root_length", root_len),
        ("metadata_offset", meta_off),
        ("metadata_length", meta_len),
        ("leaf_offset", leaf_off),
        ("leaf_length", leaf_len),
        ("tile_data_offset", data_off),
        ("tile_data_length", data_len),
        ("addressed_tiles", addressed),
        ("tile_entries", tile_entries),
        ("tile_contents", tile_contents),
    ):
        if value > EQUAL_EARTH_MAX_SAFE_INT:
            fail(f"{label} PMTiles header {name} is not a safe integer")
    for name, offset, length in (
        ("root", root_off, root_len),
        ("metadata", meta_off, meta_len),
        ("leaf", leaf_off, leaf_len),
        ("tile_data", data_off, data_len),
    ):
        if offset > archive_size or offset + length > archive_size:
            fail(f"{label} PMTiles {name} region is outside the archive")
    if root_len == 0:
        fail(f"{label} PMTiles root directory is empty")
    if data_len == 0:
        fail(f"{label} PMTiles tile data region is empty")
    if clustered not in (0, 1):
        fail(f"{label} PMTiles clustered flag is invalid: {clustered}")
    if internal_comp not in (0, 1, 2, 3, 4):
        fail(f"{label} PMTiles internal compression is invalid: {internal_comp}")
    if tile_comp not in (0, 1, 2, 3, 4):
        fail(f"{label} PMTiles tile compression is invalid: {tile_comp}")
    if tile_type != 1:
        fail(f"{label} PMTiles tile type must be 1 (MVT), got {tile_type}")
    if min_zoom > max_zoom or max_zoom > 30:
        fail(f"{label} PMTiles zoom range is invalid: {min_zoom}..{max_zoom}")
    if center_zoom > 30:
        fail(f"{label} PMTiles center zoom is invalid: {center_zoom}")
    if not (-1800000000 <= min_lon <= 1800000000 and -1800000000 <= max_lon <= 1800000000):
        fail(f"{label} PMTiles longitude range is invalid")
    if not (-900000000 <= min_lat <= 900000000 and -900000000 <= max_lat <= 900000000):
        fail(f"{label} PMTiles latitude range is invalid")


def validate_equal_earth_chunks(chunk_root: Path, entries: list[dict], label: str) -> dict:
    """Validate a chunk tree under chunk_root (which contains chunks/).

    Rejects symlinks anywhere under the root, missing/extra/duplicate chunks,
    chunk size or SHA tampering, and archive concatenation SHA mismatches.
    Only files referenced by the manifest are accepted; extras under chunks/
    fail.
    """
    if not chunk_root.is_dir():
        fail(f"{label} chunk root not found: {chunk_root}")
    for dirpath, dirnames, filenames in os.walk(chunk_root, followlinks=False):
        for name in list(dirnames) + list(filenames):
            candidate = Path(dirpath) / name
            if _is_link_like(candidate):
                fail(f"{label} contains a symlink: {candidate}")
    referenced: set[str] = set()
    total_bytes = 0
    chunk_count = 0
    for entry in entries:
        archive = hashlib.sha256()
        head = b""
        running = 0
        for chunk in entry["chunks"]:
            rel = chunk["path"]
            if rel in referenced:
                fail(f"{label} duplicates referenced chunk: {rel}")
            referenced.add(rel)
            path = chunk_root / rel
            if _is_link_like(path):
                fail(f"{label} chunk is a symlink: {rel}")
            if not path.is_file():
                fail(f"{label} missing chunk: {rel}")
            size = path.stat().st_size
            if size != chunk["size"]:
                fail(f"{label} chunk size mismatch: {rel} ({size} != {chunk['size']})")
            if sha256_file(path) != chunk["sha256"]:
                fail(f"{label} chunk SHA256 mismatch: {rel}")
            with path.open("rb") as fh:
                while data := fh.read(HASH_CHUNK):
                    if len(head) < PMTILES_V3_HEADER_BYTES:
                        head += data[: PMTILES_V3_HEADER_BYTES - len(head)]
                    archive.update(data)
            running += size
            chunk_count += 1
        if running != entry["file_size"]:
            fail(f"{label} archive byte total mismatch for key {entry['key']}")
        if archive.hexdigest() != entry["sha256"]:
            fail(f"{label} archive concatenation SHA256 mismatch for key {entry['key']}")
        if not entry.get("empty_placeholder"):
            _validate_pmtiles_v3_header(head, running, f"{label} key {entry['key']}")
        total_bytes += running

    on_disk: set[str] = set()
    chunks_dir = chunk_root / "chunks"
    if chunks_dir.is_dir():
        for dirpath, dirnames, filenames in os.walk(chunks_dir, followlinks=False):
            for name in filenames:
                candidate = Path(dirpath) / name
                on_disk.add(candidate.relative_to(chunk_root).as_posix())
    missing = sorted(referenced - on_disk)
    unexpected = sorted(on_disk - referenced)
    if missing:
        fail(f"{label} missing chunk files: {missing[:8]}")
    if unexpected:
        fail(f"{label} unexpected extra chunk files: {unexpected[:8]}")
    return {"files": len(entries), "chunks": chunk_count, "bytes": total_bytes}


def _validate_equal_earth_root_top_level(root: Path, manifest_path: Path) -> None:
    """The explicit chunk root may contain only the manifest and chunks/."""
    allowed = {"chunks", "index.json"}
    for entry in sorted(root.iterdir(), key=lambda p: p.name):
        if entry.name not in allowed:
            fail(f"equal-earth root contains unexpected entry: {entry.name}")
        if _is_link_like(entry):
            fail(f"equal-earth root contains a symlink: {entry}")
    chunks_entry = root / "chunks"
    if chunks_entry.exists() and not chunks_entry.is_dir():
        fail(f"equal-earth root chunks entry must be a directory: {chunks_entry}")
    root_manifest = root / "index.json"
    if root_manifest.exists():
        if not root_manifest.is_file():
            fail(f"equal-earth root index.json must be a file: {root_manifest}")
        if sha256_file(root_manifest) != sha256_file(manifest_path):
            fail("equal-earth root index.json does not match the tracked manifest")


def validate_equal_earth_dist(dist: Path, files: dict[str, Path], info: dict) -> dict | None:
    """Validate published equal-earth projection assets and release-info identity.

    Legacy release-info without equal_earth_included keeps the previous contract:
    the tree must then contain no equal-earth projection assets at all.
    """
    manifest_present = EQUAL_EARTH_MANIFEST_REL in files
    included = bool(info.get("equal_earth_included"))
    if included != manifest_present:
        fail(
            "release-info equal_earth_included disagrees with dist equal-earth manifest: "
            f"included={included}, manifest_present={manifest_present}"
        )
    data_files = sorted(rel for rel in files if rel.startswith(EQUAL_EARTH_DATA_PREFIX))
    stray_data = sorted(
        rel
        for rel in files
        if rel.startswith(EQUAL_EARTH_DATA_ROOT) and not rel.startswith(EQUAL_EARTH_DATA_PREFIX)
    )
    runtime_files = sorted(rel for rel in files if rel.startswith("assets/js/equal-earth"))
    if not included:
        if runtime_files:
            fail(
                "Equal Earth runtime present but the projection manifest is missing "
                f"(map.html would publish an empty Equal Earth map): {runtime_files[:8]}"
            )
        if data_files or stray_data:
            fail(
                "equal-earth chunk files present without equal_earth_included: "
                f"{(data_files + stray_data)[:8]}"
            )
        return None
    missing_required = sorted(rel for rel in EQUAL_EARTH_REQUIRED_FILES if rel not in files)
    if missing_required:
        fail(
            "Equal Earth required runtime/vendor/license files missing from dist: "
            f"{missing_required}"
        )
    if stray_data:
        fail(f"equal-earth contains files outside the versioned chunk path: {stray_data[:8]}")
    manifest = parse_json(files[EQUAL_EARTH_MANIFEST_REL], EQUAL_EARTH_MANIFEST_REL)
    entries = validate_equal_earth_manifest(manifest, EQUAL_EARTH_MANIFEST_REL)
    chunk_root = dist / EQUAL_EARTH_DATA_PREFIX
    summary = validate_equal_earth_chunks(chunk_root, entries, EQUAL_EARTH_MANIFEST_REL)
    expected = {
        f"{EQUAL_EARTH_DATA_PREFIX}{chunk['path']}"
        for entry in entries
        for chunk in entry["chunks"]
    }
    actual = set(data_files)
    if actual != expected:
        fail(
            "equal-earth data closure mismatch: "
            f"missing={sorted(expected - actual)[:8]}, unexpected={sorted(actual - expected)[:8]}"
        )
    if info.get("equal_earth_manifest") and info["equal_earth_manifest"] != EQUAL_EARTH_MANIFEST_REL:
        fail("release-info equal_earth_manifest must be the reviewed manifest path")
    if info.get("equal_earth_projection") and info["equal_earth_projection"] != EQUAL_EARTH_PROJECTION:
        fail("release-info equal_earth_projection mismatch")
    if info.get("equal_earth_file_count") is not None and int(info["equal_earth_file_count"]) != len(entries):
        fail("release-info equal_earth_file_count mismatch")
    if info.get("equal_earth_chunk_count") is not None and int(info["equal_earth_chunk_count"]) != summary["chunks"]:
        fail("release-info equal_earth_chunk_count mismatch")
    if info.get("equal_earth_bytes") is not None and int(info["equal_earth_bytes"]) != summary["bytes"]:
        fail("release-info equal_earth_bytes mismatch")
    return summary


def validate_equal_earth_headers(files: dict[str, Path], included: bool) -> None:
    if not included:
        return
    headers_text = files["_headers"].read_text(encoding="utf-8")
    manifest_block = _header_rule_block(headers_text, f"/{EQUAL_EARTH_MANIFEST_REL}")
    if not _block_has_header(manifest_block, "Content-Type: application/json; charset=utf-8"):
        fail("_headers equal-earth manifest route missing exact application/json")
    if not _block_has_header(manifest_block, "Access-Control-Allow-Origin: *"):
        fail("_headers equal-earth manifest route missing exact Access-Control-Allow-Origin: *")
    chunk_block = _header_rule_block(headers_text, EQUAL_EARTH_CHUNK_HEADER_RULE)
    if not _block_has_header(chunk_block, "Content-Type: application/octet-stream"):
        fail("_headers equal-earth chunk route missing exact application/octet-stream")
    if not _block_has_header(chunk_block, "Access-Control-Allow-Origin: *"):
        fail("_headers equal-earth chunk route missing exact Access-Control-Allow-Origin: *")
    if not any(line.lower().startswith("cache-control:") for line in chunk_block.splitlines()):
        fail("_headers equal-earth chunk route missing Cache-Control")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--release-root", type=Path)
    parser.add_argument("--write-sha256", type=Path)
    parser.add_argument("--verify-sha256", action="store_true")
    parser.add_argument("--require-functions", action="store_true")
    parser.add_argument("--require-baseline", action="store_true")
    parser.add_argument("--require-baseline-full", action="store_true")
    parser.add_argument(
        "--equal-earth-root",
        type=Path,
        help="Validate an explicit equal-earth chunk root + manifest without a release tree.",
    )
    parser.add_argument(
        "--equal-earth-manifest",
        type=Path,
        help="Projection manifest to validate against --equal-earth-root.",
    )
    args = parser.parse_args(argv)

    if args.equal_earth_root is not None:
        if args.equal_earth_manifest is None:
            fail("--equal-earth-root requires --equal-earth-manifest")
        ee_root = args.equal_earth_root.expanduser().resolve()
        ee_manifest_path = args.equal_earth_manifest.expanduser().resolve()
        if not ee_manifest_path.is_file():
            fail(f"equal-earth manifest not found: {ee_manifest_path}")
        ee_manifest = parse_json(ee_manifest_path, "equal-earth manifest")
        ee_entries = validate_equal_earth_manifest(ee_manifest, "equal-earth manifest")
        _validate_equal_earth_root_top_level(ee_root, ee_manifest_path)
        ee_summary = validate_equal_earth_chunks(ee_root, ee_entries, "equal-earth root")
        print(
            "EQUAL EARTH ROOT VERIFY PASS: "
            f"files={ee_summary['files']} chunks={ee_summary['chunks']} "
            f"bytes={ee_summary['bytes']} projection={EQUAL_EARTH_PROJECTION} "
            f"data_version={EQUAL_EARTH_DATA_VERSION}"
        )
        return 0

    if args.release_root is None:
        parser.error("--release-root is required (or pass --equal-earth-root with --equal-earth-manifest)")
    root = args.release_root.expanduser().resolve()
    dist = root / "dist"
    if not dist.is_dir():
        fail(f"dist directory not found: {dist}")
    info_path = root / "release-info.json"
    if not info_path.is_file():
        fail("release-info.json not found; build the stage with build_pages_stage.ps1")
    info = parse_json(info_path, "release-info.json")
    if info.get("schema") != 1:
        fail(f"release-info schema={info.get('schema')!r}")

    files = inventory(dist)
    if len(files) > MAX_FILES:
        fail(f"dist file count {len(files)} exceeds Pages limit {MAX_FILES}")
    total_bytes = 0
    for rel, path in files.items():
        size = path.stat().st_size
        if size > MAX_FILE_BYTES:
            fail(f"dist file exceeds 25 MiB Pages limit: {rel} ({size} bytes)")
        total_bytes += size

    for rel in REQUIRED_ROOT_FILES:
        if rel not in files:
            fail(f"required root file missing: {rel}")
    docs_html = [rel for rel in files if rel.startswith("docs/") and rel.endswith(".html")]
    docs_md = [rel for rel in files if rel.startswith("docs/") and rel.endswith(".md")]
    if len(docs_html) < 72:
        fail(f"only {len(docs_html)} HTML docs copied; expected at least 72")
    if len(docs_md) < 8:
        fail(f"only {len(docs_md)} Markdown docs copied; expected at least 8")
    if "docs/制图标准与边界政策.md" not in files:
        fail("cartographic policy Markdown doc missing")
    if int(info.get("docs_html_count") or 0) != len(docs_html):
        fail("release-info docs_html_count mismatch")
    if int(info.get("docs_md_count") or 0) != len(docs_md):
        fail("release-info docs_md_count mismatch")

    for rel in REQUIRED_OPEN_DATA:
        if rel not in files:
            fail(f"open-data manifest file missing: {rel}")
    features_included, raw_geometry_required = validate_feature_manifest(files, info)
    raw_geometry_summary = None
    if raw_geometry_required:
        raw_geometry_summary = check_release_contract_assets(files)

    for name in REQUIRED_DATA_METADATA:
        if f"data/{name}" not in files:
            fail(f"required data metadata missing: data/{name}")
    stats = parse_json(files["data/stats.json"], "data/stats.json")
    if stats.get("version") != "v1.1":
        fail(f"data/stats.json version={stats.get('version')!r}, expected 'v1.1'")

    data_source = str(info.get("data_source_root") or "").strip()
    if data_source:
        for rel in ("data/all_events.csv", "data/pmtiles/index.json"):
            if rel not in files:
                fail(f"formal data path missing: {rel}")
        for rel in REQUIRED_PREVIEW_WEB:
            if rel not in files:
                fail(f"required same-origin web layer missing: {rel}")
        data_web = info.get("data_web_files") or []
        if not isinstance(data_web, list) or len(data_web) < 15:
            fail("same-origin data/web layer inventory is incomplete")
        for rel in data_web:
            if rel not in files:
                fail(f"inventory data/web file missing: {rel}")
        for rel in info.get("skipped_oversized_web") or []:
            if rel in files:
                fail(f"oversized web file was copied into Pages: {rel}")
        for rel in info.get("extra_pmtiles") or []:
            if rel not in files:
                fail(f"extra PMTiles file missing: {rel}")
    else:
        for rel in ("data/all_events.csv", "data/pmtiles/index.json"):
            if rel in files:
                fail("formal data file present without a validated data source")

    baseline_included = bool(info.get("baseline_included"))
    functions_included = bool(info.get("functions_included"))
    if args.require_baseline and not baseline_included:
        fail("baseline is required but release-info says it was not included")
    if args.require_functions and not functions_included:
        fail("functions are required but release-info says they were not included")
    if args.require_baseline_full and not baseline_included:
        fail("full baseline is required but no baseline was included")
    if functions_included or raw_geometry_required or "feedback" in features_included:
        validate_country_names_asset(files)

    headers_expected = str(info.get("headers_sha256") or "").lower()
    actual_headers = sha256_file(files["_headers"])
    if not headers_expected or actual_headers != headers_expected:
        fail("_headers SHA256 mismatch against release-info")
    validate_headers_and_api_discovery(files, info)
    validate_private_header_isolation(files)
    if raw_geometry_required:
        validate_feature_headers(files)
    validate_optional_public_assets(files, raw_geometry_required)
    validate_optional_open_data_json(files)
    validate_additional_open_data_assets(files)
    equal_earth_summary = validate_equal_earth_dist(dist, files, info)
    validate_equal_earth_headers(files, equal_earth_summary is not None)

    if baseline_included:
        baseline_summary = verify_baseline_tree(dist, info, bool(args.require_baseline_full))
    else:
        baseline_summary = None
        if "data/community-baseline/v1.1/manifest.json" in files:
            fail("unexpected baseline tree copied without baseline_included")

    if functions_included:
        check_routes(root, info)
        routes_rel = "_routes.json"
        if routes_rel not in files:
            fail("functions included but dist/_routes.json missing")
        routes_expected = str(info.get("routes_sha256") or "").lower()
        if not routes_expected or sha256_file(files[routes_rel]) != routes_expected:
            fail("_routes.json SHA256 mismatch against release-info")
    elif "_routes.json" in files:
        fail("_routes.json present although functions_included is false")

    if int(info.get("dist_file_count") or -1) != len(files):
        fail("release-info dist_file_count mismatch")
    if int(info.get("dist_total_bytes") or -1) != total_bytes:
        fail("release-info dist_total_bytes mismatch")

    sha_path = args.write_sha256
    if sha_path:
        lines = []
        for rel in sorted(files):
            lines.append(f"{sha256_file(files[rel])}  {rel}")
        sha_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    if args.verify_sha256:
        matches_sha_manifest(files, root / "dist-sha256.txt", "dist-sha256.txt")

    print(
        "RELEASE VERIFY PASS: "
        f"files={len(files)} bytes={total_bytes} docs={len(docs_html)}+{len(docs_md)} "
        f"baseline={'yes' if baseline_included else 'no'} functions={'yes' if functions_included else 'no'} "
        f"features={'+'.join(features_included) if features_included else 'none'}"
        + (
            f" raw_shards={raw_geometry_summary[0]} raw_shard_bytes={raw_geometry_summary[1]}"
            if raw_geometry_summary
            else ""
        )
        + (
            f" baseline_files={baseline_summary['files']} baseline_bytes={baseline_summary['bytes']}"
            if baseline_summary
            else ""
        )
        + (
            f" equal_earth_files={equal_earth_summary['files']}"
            f" equal_earth_chunks={equal_earth_summary['chunks']}"
            f" equal_earth_bytes={equal_earth_summary['bytes']}"
            if equal_earth_summary
            else ""
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
