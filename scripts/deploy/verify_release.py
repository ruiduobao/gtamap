#!/usr/bin/env python3
"""Validate a prepared GTAmap Pages release root without network access.

Checks the assembled static dist tree, required public paths, availability of
same-origin map layers, baseline integrity, Functions routing isolation and
release-info consistency.  Optionally writes/verifies a SHA-256 manifest.
"""

from __future__ import annotations

import argparse
import hashlib
import json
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
            if part.lower() in ("test", "tests", "__tests__", "spec", "tmp", "temp"):
                fail(f"test/internal app path in release: {rel}")
        suffix = Path(rel).suffix.lower()
        if suffix == ".sql":
            if not (rel.startswith("cloudflare/community/migrations/") and "/" not in rel[len("cloudflare/community/migrations/"):]):
                fail(f"SQL migrations are only allowed under cloudflare/community/migrations/: {rel}")
        elif suffix in (".map", ".bak", ".env", ".key", ".pem"):
            fail(f"disallowed app file in release: {rel}")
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
            "release app files do not equal explicit manifest: "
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

    headers_expected = str(info.get("headers_sha256") or "").lower()
    actual_headers = sha256_file(files["_headers"])
    if not headers_expected or actual_headers != headers_expected:
        fail("_headers SHA256 mismatch against release-info")
    validate_headers_and_api_discovery(files, info)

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
        f"baseline={'yes' if baseline_included else 'no'} functions={'yes' if functions_included else 'no'}"
        + (
            f" baseline_files={baseline_summary['files']} baseline_bytes={baseline_summary['bytes']}"
            if baseline_summary
            else ""
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
