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
import sys
from pathlib import Path

MAX_FILE_BYTES = 25 * 1024 * 1024
MAX_FILES = 20000
HASH_CHUNK = 1 << 20
EXPECTED_BASELINE_VERSION = "v1.1"
EXPECTED_BASELINE_URL = "/data/community-baseline/v1.1/"
API_DISCOVERY_FILES = ("openapi.json", "api.md")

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
GLOBAL_DETAIL_POLICY_REL = "assets/data/global-detail-policy.json"
GLOBAL_ADM0_PREFIX = "assets/data/global-adm0/"
GLOBAL_ADM0_INDEX = "assets/data/global-adm0/v1/index.json"
REQUIRED_RAW_GEOMETRY_INDEX = "assets/data/raw-geometry/v1/index.json"
REQUIRED_RAW_GEOMETRY_PREFIX = "assets/data/raw-geometry/v1/"
ALLOWED_ASSET_MJS = {"assets/vendor/geo-parquet/fzstd-0.1.1/esm/index.mjs"}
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
        dirnames[:] = sorted(d for d in dirnames if d not in (".git", ".wrangler"))
        for name in filenames:
            path = Path(dirpath) / name
            if path.is_symlink():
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
    for rule in include:
        if not (rule.startswith("/api/community/") or rule == "/api/community"):
            fail(f"Functions route is broader than /api/community: {rule}")
    # The static site must not be invoked through Functions.
    for rule in include:
        if rule in ("/*", "/api/*"):
            fail(f"Functions route too broad: {rule}")
    if not any(rule.startswith("/api/community") for rule in include):
        fail("dist/_routes.json does not include /api/community")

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
        if not (rel.startswith("functions/api/community/") or rel.startswith("cloudflare/community/")):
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
    private_prefixes = ("/api/community", "/functions", "/cloudflare", "/scripts")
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


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--release-root", type=Path, required=True)
    parser.add_argument("--write-sha256", type=Path)
    parser.add_argument("--verify-sha256", action="store_true")
    parser.add_argument("--require-functions", action="store_true")
    parser.add_argument("--require-baseline", action="store_true")
    parser.add_argument("--require-baseline-full", action="store_true")
    args = parser.parse_args(argv)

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
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
