#!/usr/bin/env python3
"""Static admission check for a generated GTAmap community baseline tree.

Reads only local files.  Validates the release version, the availability
manifest, manifest/Availability agreement, file-size/page limits and SHA256SUMS
before the publisher copies the baseline into the Pages stage.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
from pathlib import Path

EXPECTED_VERSION = "v1.1"
EXPECTED_URL_BASE = "/data/community-baseline/v1.1/"
MAX_FILE_BYTES = 25 * 1024 * 1024
MAX_FILES = 20000
HASH_CHUNK = 1 << 20
SUM_RE = re.compile(r"^([0-9a-fA-F]{64})\s+(.+)$")


def fail(message: str) -> "NoReturn":
    print(f"BASELINE CHECK FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)


def load_json(path: Path) -> dict:
    try:
        with path.open("r", encoding="utf-8") as fh:
            value = json.load(fh)
    except Exception as exc:
        fail(f"cannot read {path.name}: {exc}")
    if not isinstance(value, dict):
        fail(f"{path.name} is not a JSON object")
    return value


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        while chunk := fh.read(HASH_CHUNK):
            digest.update(chunk)
    return digest.hexdigest()


def safe_rel(raw: str) -> str:
    rel = raw.replace("\\", "/")
    parts = rel.split("/")
    if not rel or rel.startswith("/") or re.match(r"^[A-Za-z]:", rel):
        fail(f"unsafe relative path in SHA256SUMS: {raw!r}")
    if any(part in ("", ".", "..") for part in parts):
        fail(f"unsafe relative path in SHA256SUMS: {raw!r}")
    return rel


def check_manifest_consistency(availability: dict, manifest: dict, require_full: bool) -> list[str]:
    version = availability.get("version")
    if version != EXPECTED_VERSION:
        fail(f"availability.json version={version!r}, expected {EXPECTED_VERSION!r}")
    release = manifest.get("release")
    if not isinstance(release, dict):
        fail("manifest.json has no release object")
    if release.get("version") != EXPECTED_VERSION:
        fail(f"manifest.json release.version={release.get('version')!r}, expected {EXPECTED_VERSION!r}")
    if manifest.get("schema") != 1:
        fail(f"manifest.json schema={manifest.get('schema')!r}, expected 1")
    storage = manifest.get("storage")
    if not isinstance(storage, dict) or storage.get("url_base") != EXPECTED_URL_BASE:
        fail(f"manifest.json storage.url_base must be {EXPECTED_URL_BASE!r}")

    anchors = availability.get("anchors")
    levels = availability.get("levels")
    if not isinstance(anchors, list) or not anchors or not all(isinstance(y, int) for y in anchors):
        fail("availability.json anchors must be a non-empty list of integers")
    if not isinstance(levels, list) or not levels or not all(isinstance(lv, int) for lv in levels):
        fail("availability.json levels must be a non-empty list of integers")
    if release.get("anchors") != anchors:
        fail("availability.json anchors do not match manifest.json release.anchors")
    if release.get("levels") != levels:
        fail("availability.json levels do not match manifest.json release.levels")

    matrix = availability.get("matrix")
    if not isinstance(matrix, dict):
        fail("availability.json matrix must be an object")

    available_cells: set[str] = set()
    available_by_level = {str(lv): 0 for lv in levels}
    for lv in levels:
        per_level = matrix.get(str(lv))
        if not isinstance(per_level, dict):
            fail(f"availability matrix missing level {lv}")
        for year in anchors:
            cell = per_level.get(str(year))
            if not isinstance(cell, dict):
                fail(f"availability matrix missing cell level={lv}, year={year}")
            available = cell.get("available")
            if not isinstance(available, bool):
                fail(f"availability cell level={lv}, year={year} has non-bool available")
            complete = cell.get("complete", available)
            if available and complete is False:
                fail(f"availability cell level={lv}, year={year} is available but incomplete")
            if available:
                files = cell.get("files")
                if not isinstance(files, list) or not files:
                    fail(f"availability cell level={lv}, year={year} has no files")
                available_cells.add(f"adm{lv}-{year}")
                available_by_level[str(lv)] += 1

    layers = manifest.get("layers")
    if not isinstance(layers, dict):
        fail("manifest.json layers must be an object")
    manifest_keys = set(layers.keys())
    if manifest_keys != available_cells:
        missing = sorted(available_cells - manifest_keys)
        extra = sorted(manifest_keys - available_cells)
        fail(
            "availability/manifest layer mismatch: "
            f"available-not-in-manifest={missing}, manifest-not-available={extra}"
        )

    if require_full:
        for lv in (0, 1, 2):
            if lv not in levels:
                fail(f"full baseline requires level {lv}")
            if lv in (0, 1):
                if available_by_level.get(str(lv), 0) != len(anchors):
                    fail(
                        f"full baseline requires every anchor for level {lv}; "
                        f"got {available_by_level.get(str(lv), 0)}/{len(anchors)}"
                    )
        if available_by_level.get("2", 0) < 1:
            fail("full baseline requires at least one complete ADM2 layer")
        if len(anchors) < 4:
            fail(f"full baseline requires at least 4 anchors; got {len(anchors)}")
        # Every advertised cell must also be marked complete=true.
        for lv in levels:
            per_level = matrix.get(str(lv), {})
            for year in anchors:
                cell = per_level.get(str(year), {})
                if cell.get("available") and cell.get("complete") is False:
                    fail(f"full baseline cell level={lv}, year={year} incomplete")

    return sorted(manifest_keys)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--require-full", action="store_true")
    parser.add_argument("--summary-json", type=Path)
    args = parser.parse_args(argv)

    root = args.root.expanduser().resolve()
    if not root.is_dir():
        fail(f"baseline directory not found: {root}")

    availability_path = root / "availability.json"
    manifest_path = root / "manifest.json"
    sums_path = root / "SHA256SUMS"
    for required in (availability_path, manifest_path, sums_path):
        if not required.is_file():
            fail(f"missing required baseline file: {required.name}")

    availability = load_json(availability_path)
    manifest = load_json(manifest_path)
    layers = check_manifest_consistency(availability, manifest, args.require_full)

    # Inventory and page limits.
    actual_files: dict[str, Path] = {}
    total_bytes = 0
    max_bytes = 0
    for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
        dirnames[:] = [d for d in dirnames if d not in (".git", ".wrangler")]
        for name in filenames:
            path = Path(dirpath) / name
            if path.is_symlink():
                fail(f"symlink not allowed in baseline: {path.relative_to(root).as_posix()}")
            rel = path.relative_to(root).as_posix()
            size = path.stat().st_size
            if size > MAX_FILE_BYTES:
                fail(f"file exceeds 25 MiB Pages limit: {rel} ({size} bytes)")
            total_bytes += size
            max_bytes = max(max_bytes, size)
            actual_files[rel] = path
    if len(actual_files) > MAX_FILES:
        fail(f"file count {len(actual_files)} exceeds Pages limit {MAX_FILES}")

    # Verify SHA256SUMS covers every file except itself, and all hashes match.
    sums: dict[str, str] = {}
    with sums_path.open("r", encoding="utf-8") as fh:
        for line_no, raw_line in enumerate(fh, 1):
            line = raw_line.strip()
            if not line:
                continue
            match = SUM_RE.match(line)
            if not match:
                fail(f"SHA256SUMS line {line_no} is malformed")
            digest, rel_raw = match.group(1).lower(), match.group(2)
            rel = safe_rel(rel_raw)
            if rel in sums:
                fail(f"SHA256SUMS has duplicate path: {rel}")
            sums[rel] = digest

    actual_without_sums = set(actual_files) - {"SHA256SUMS"}
    if set(sums) != actual_without_sums:
        missing = sorted(actual_without_sums - set(sums))[:5]
        extra = sorted(set(sums) - actual_without_sums)[:5]
        fail(f"SHA256SUMS coverage mismatch (unlisted={missing}, missing={extra})")

    for rel in sorted(sums):
        actual = sha256_file(actual_files[rel])
        if actual != sums[rel]:
            fail(f"SHA256 mismatch for {rel}: expected {sums[rel]}, got {actual}")

    summary = {
        "version": availability.get("version"),
        "generated": availability.get("generated"),
        "anchors": availability.get("anchors"),
        "levels": availability.get("levels"),
        "available_layers": layers,
        "layer_count": len(layers),
        "files": len(actual_files),
        "bytes": total_bytes,
        "max_file_bytes": max_bytes,
        "url_base": EXPECTED_URL_BASE,
        "require_full": bool(args.require_full),
    }
    if args.summary_json:
        args.summary_json.write_text(
            json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    print(
        f"BASELINE CHECK PASS: version={summary['version']} layers={summary['layer_count']} "
        f"files={summary['files']} bytes={summary['bytes']} max_file={summary['max_file_bytes']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
