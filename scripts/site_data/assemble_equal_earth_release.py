#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Assemble the complete Equal Earth (EPSG:8857) release root.

This tool owns final assembly only.  It does not build tiles, modify the
builder, write the Git-tracked site manifest, or delete existing inputs.

Inputs are explicit and parameterized:
  * initial chunks root (13 initial layers; old Europe may still be present)
  * 7-layer initial QA index (four ADM0 anchors + three ADM1 anchors)
  * final ADM1 recovery input root (contains index.json + chunks/)
  * Europe 16384 input root (contains index.json + chunks/)
  * legacy web source dir (the real legacy input used by the initial builder)
  * frozen release web source dir (canonical release-input sources)

Output root contains only index.json and chunks/.  Assembly happens in a
fresh directory outside the output root but on the same volume, is verified
with the repository release contract validator, and only then is installed.
An existing legacy 14-layer root is moved to a unique backup path under
--backup-parent; it is never deleted.

Recorded build profiles (the manifest preserves each input entry as supplied):
  * Initial 13 layers: segment_deg=0.25, mvt_extent=4096, geometry_repair=whole,
    presimplify=none.
  * Europe 16384 layer: segment_deg=0.25, mvt_extent=16384, geometry_repair=parts,
    presimplify=none.
  * ADM1 recovery layer: fields preserved verbatim from its adopted index
    (mvt_extent=4096, geometry_repair=parts, segment_deg=0.25,
    presimplify_m=19.11, presimplify_min_coords=20000); recovery is a separate
    build and not the same builder/algorithm revision as the initial 13 layers.
  * Exact historical builder byte SHA-256 values were not saved as assembly
    inputs and are not inferred.

Reproduction:
  python -I -B scripts/site_data/assemble_equal_earth_release.py \\
    --initial-chunks-root <initial-root> --initial-qa-index <qa-index> \\
    --recovery-root <adm1-root> --europe-root <europe-root> \\
    --legacy-web-dir <legacy-web> --release-web-dir <release-web> \\
    --output-root <canonical-root> --backup-parent <external-same-volume-parent>
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
import time
import uuid
from pathlib import Path

PROJECTION = "EPSG:8857"
TILE_FORMAT = "MVT"
DATA_VERSION = "v1.1"
SCHEMA = 1
EXTENT = 20037508.342789244
CHUNK_SIZE = 1048576
PMTILES_HEADER_BYTES = 127

ADM0_YEARS = (2000, 2010, 2020, 2025)
ADM1_YEARS = (2000, 2010, 2020, 2025)
ADM2_CONTINENTS = (
    "africa",
    "asia",
    "europe",
    "north_america",
    "south_america",
    "oceania",
    "other",
)

QA_KEYS = tuple(
    [f"adm0_{year}" for year in ADM0_YEARS]
    + [f"adm1_{year}" for year in (2000, 2010, 2020)]
)
INITIAL_THIRTEEN_KEYS = tuple(
    [f"adm0_{year}" for year in ADM0_YEARS]
    + [f"adm1_{year}" for year in (2000, 2010, 2020)]
    + ["adm2_2025_" + c for c in ADM2_CONTINENTS if c != "europe"]
)
EXPECTED_KEYS = tuple(
    [f"adm0_{year}" for year in ADM0_YEARS]
    + [f"adm1_{year}" for year in ADM1_YEARS]
    + ["adm2_2025_" + c for c in ADM2_CONTINENTS]
)
RECOVERY_KEY = "adm1_" + str(2025)
EUROPE_KEY = "adm2_2025_" + "europe"
PRI_SYNTHETIC_UID = "u_90e016649460"

CHUNK_PATH_RE = re.compile(r"^chunks/([A-Za-z0-9][A-Za-z0-9._-]{0,127})/([0-9]+)\.bin$")
HEX64_RE = re.compile(r"^[0-9a-f]{64}$")
SEQ_NAME_RE = re.compile(r"^([0-9]+)\.bin$")


class AssemblyError(RuntimeError):
    pass


def fail(message: str) -> None:
    raise AssemblyError(message)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def is_link_like(path: Path) -> bool:
    try:
        if path.is_symlink():
            return True
        if hasattr(path, "is_junction") and path.is_junction():
            return True
    except OSError:
        return True
    return False


def require_regular_file(path: Path, label: str) -> Path:
    if is_link_like(path):
        fail(f"{label} is a symlink/reparse point: {path}")
    if not path.is_file():
        fail(f"{label} is missing or not a file: {path}")
    return path


def require_real_dir(path: Path, label: str) -> Path:
    if is_link_like(path):
        fail(f"{label} is a symlink/reparse point: {path}")
    if not path.is_dir():
        fail(f"{label} is missing or not a directory: {path}")
    return path


def load_json(path: Path, label: str) -> dict:
    require_regular_file(path, label)
    try:
        with path.open(encoding="utf-8") as fh:
            data = json.load(fh)
    except Exception as exc:  # noqa: BLE001
        fail(f"cannot parse {label}: {exc}")
    if not isinstance(data, dict):
        fail(f"{label} must be a JSON object")
    return data


def validate_source_index(index: dict, label: str) -> None:
    if index.get("schema") != SCHEMA or isinstance(index.get("schema"), bool):
        fail(f"{label}: schema must be 1")
    if index.get("tile_format") != TILE_FORMAT:
        fail(f"{label}: tile_format must be {TILE_FORMAT}")
    if index.get("projection") != PROJECTION:
        fail(f"{label}: projection must be {PROJECTION}")
    if index.get("data_version") != DATA_VERSION:
        fail(f"{label}: data_version must be {DATA_VERSION}")


def index_by_key(index: dict, label: str) -> dict[str, dict]:
    files = index.get("files")
    if not isinstance(files, list):
        fail(f"{label}: files must be an array")
    out: dict[str, dict] = {}
    for i, entry in enumerate(files):
        if not isinstance(entry, dict):
            fail(f"{label}: files[{i}] must be an object")
        key = entry.get("key")
        if not isinstance(key, str) or not key:
            fail(f"{label}: files[{i}] has invalid key")
        if key in out:
            fail(f"{label}: duplicate key {key!r}")
        out[key] = entry
    return out


def check_hex64(value: object, label: str) -> str:
    if not isinstance(value, str) or not HEX64_RE.match(value):
        fail(f"{label} must be a lowercase 64-character SHA-256 hex string")
    return value


def check_nonneg_int(value: object, label: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        fail(f"{label} must be a non-negative integer")
    return value


def check_bbox(value: object, label: str) -> list[float]:
    if not isinstance(value, list) or len(value) != 4:
        fail(f"{label} must be four numbers")
    nums: list[float] = []
    for v in value:
        if isinstance(v, bool) or not isinstance(v, (int, float)):
            fail(f"{label} must be four numbers")
        nums.append(float(v))
    minx, miny, maxx, maxy = nums
    if minx > maxx or miny > maxy:
        fail(f"{label} is reversed")
    if not (-180.0 - 1e-6 <= minx <= 180.0 + 1e-6
            and -180.0 - 1e-6 <= maxx <= 180.0 + 1e-6
            and -90.0 - 1e-6 <= miny <= 90.0 + 1e-6
            and -90.0 - 1e-6 <= maxy <= 90.0 + 1e-6):
        fail(f"{label} is outside EPSG:4326 degrees")
    return nums


def validate_entry_header(entry: dict, key: str, label: str) -> None:
    if entry.get("key") != key:
        fail(f"{label}: key mismatch {entry.get('key')!r} != {key!r}")
    if entry.get("empty_placeholder") is not False:
        fail(f"{label}: expected a non-empty archive")
    check_nonneg_int(entry.get("unit_count"), f"{label} unit_count")
    check_bbox(entry.get("bbox"), f"{label} bbox")
    check_hex64(entry.get("source_sha256"), f"{label} source_sha256")
    check_hex64(entry.get("sha256"), f"{label} sha256")
    check_nonneg_int(entry.get("file_size"), f"{label} file_size")
    if entry.get("chunk_size") != CHUNK_SIZE or isinstance(entry.get("chunk_size"), bool):
        fail(f"{label} chunk_size must be {CHUNK_SIZE}")
    chunks = entry.get("chunks")
    if not isinstance(chunks, list) or not chunks:
        fail(f"{label} chunks must be a non-empty array")


def _source_paths(legacy_web: Path, release_web: Path, filename: str) -> tuple[Path, Path]:
    dpath = require_regular_file(legacy_web / filename, "legacy source")
    rpath = require_regular_file(release_web / filename, "release input source")
    return dpath, rpath


def annotate_source(entry: dict, filename: str, legacy_web: Path, release_web: Path,
                    expected_source_sha: str | None = None) -> None:
    """Record the real legacy input SHA and the canonical release input separately."""
    dpath, rpath = _source_paths(legacy_web, release_web, filename)
    dsha = sha256_file(dpath)
    rsha = sha256_file(rpath)
    if expected_source_sha is not None and dsha != expected_source_sha:
        fail(
            f"{entry.get('key')}: legacy source SHA mismatch for {filename}: "
            f"entry={expected_source_sha} actual={dsha}"
        )
    existing_file = entry.get("source_file")
    if existing_file is not None and existing_file != filename:
        fail(f"{entry.get('key')}: source_file {existing_file!r} != {filename!r}")
    entry["source_sha256"] = dsha
    entry["source_file"] = filename
    entry["release_input_sha256"] = rsha
    if dsha == rsha:
        entry["source_relation"] = "legacy_and_release_inputs_byte_identical"
    else:
        entry["source_relation"] = (
            "legacy_source_sha256_preserved; release_input_sha256_recorded_separately"
        )
        if entry.get("level") == "adm1":
            entry["pri_dedup_note"] = (
                "Builder filters synthetic PRI rows (unit_id "
                f"{PRI_SYNTHETIC_UID}) before tiling; source_sha256 is the raw "
                "legacy input SHA actually used, while release_input_sha256 is "
                "recorded separately for the canonical release input."
            )


def source_features_bbox_ids(path: Path, label: str) -> tuple[int, list[float]]:
    """Read one frozen small/ADM2 source for real identity count and bbox."""
    from shapely.geometry import shape

    data = load_json(path, label)
    features = data.get("features")
    if not isinstance(features, list) or not features:
        fail(f"{label}: features must be a non-empty array")
    seen: set[str] = set()
    minx = miny = float("inf")
    maxx = maxy = float("-inf")
    for i, ft in enumerate(features):
        if not isinstance(ft, dict):
            fail(f"{label}: features[{i}] is not an object")
        props = ft.get("properties") or {}
        uid = props.get("unit_id")
        if not isinstance(uid, str) or not uid.strip():
            fail(f"{label}: features[{i}] has no unit_id")
        if uid in seen:
            fail(f"{label}: duplicate unit_id {uid!r}")
        seen.add(uid)
        geom = shape(ft.get("geometry"))
        if geom.is_empty:
            continue
        b = geom.bounds
        if any(v != v for v in b):
            fail(f"{label}: feature {uid} produced NaN bounds")
        minx = min(minx, b[0])
        miny = min(miny, b[1])
        maxx = max(maxx, b[2])
        maxy = max(maxy, b[3])
    if not (minx < float("inf") and maxy > float("-inf")):
        fail(f"{label}: no non-empty geometry")
    return len(features), [round(v, 8) for v in (minx, miny, maxx, maxy)]


def _copy_chunk(src: Path, dst: Path, archive: "hashlib._Hash", head: bytearray) -> tuple[int, str]:
    require_regular_file(src, "source chunk")
    chunk_hash = hashlib.sha256()
    total = 0
    with src.open("rb") as fi, dst.open("wb") as fo:
        for block in iter(lambda: fi.read(1 << 20), b""):
            fo.write(block)
            chunk_hash.update(block)
            archive.update(block)
            total += len(block)
            if len(head) < PMTILES_HEADER_BYTES:
                take = PMTILES_HEADER_BYTES - len(head)
                head.extend(block[:take])
    return total, chunk_hash.hexdigest()


def _check_pmtiles_head(head: bytes, label: str) -> None:
    if len(head) < PMTILES_HEADER_BYTES:
        fail(f"{label}: shorter than a PMTiles v3 header")
    if head[:7] != b"PMTiles":
        fail(f"{label}: invalid PMTiles magic")
    if head[7] != 3:
        fail(f"{label}: not a PMTiles v3 archive")
    if head[99] != 1:
        fail(f"{label}: tile_type is not MVT")


def copy_expected_layer(entry: dict, key: str, src_root: Path, dst_root: Path,
                        label: str) -> int:
    """Copy a layer with a verified input index, validating every chunk."""
    validate_entry_header(entry, key, label)
    src_dir = require_real_dir(src_root / "chunks" / key, f"{label} chunks dir")
    dst_dir = dst_root / "chunks" / key
    if dst_dir.exists():
        fail(f"{label}: destination chunk dir already exists: {dst_dir}")
    expected_names: list[str] = []
    for i, chunk in enumerate(entry["chunks"]):
        if not isinstance(chunk, dict):
            fail(f"{label}: chunks[{i}] must be an object")
        rel = chunk.get("path")
        if not isinstance(rel, str):
            fail(f"{label}: chunks[{i}].path must be a string")
        match = CHUNK_PATH_RE.match(rel)
        if not match:
            fail(f"{label}: bad chunk path {rel!r}")
        if match.group(1) != key:
            fail(f"{label}: chunk path key mismatch {rel!r}")
        if int(match.group(2)) != i:
            fail(f"{label}: chunk sequence does not match array index: {rel!r}")
        size = check_nonneg_int(chunk.get("size"), f"{label} chunks[{i}].size")
        if size <= 0 or size > CHUNK_SIZE:
            fail(f"{label}: chunk size out of range: {size}")
        if i < len(entry["chunks"]) - 1 and size != CHUNK_SIZE:
            fail(f"{label}: non-final chunk must be exactly {CHUNK_SIZE} bytes")
        check_hex64(chunk.get("sha256"), f"{label} chunks[{i}].sha256")
        expected_names.append(rel.rsplit("/", 1)[1])

    actual_names = sorted(p.name for p in src_dir.iterdir())
    if actual_names != sorted(expected_names):
        fail(
            f"{label}: source chunk file set mismatch: "
            f"expected={sorted(expected_names)} actual={actual_names}"
        )
    dst_dir.mkdir(parents=False, exist_ok=False)
    archive = hashlib.sha256()
    head = bytearray()
    running = 0
    for i, chunk in enumerate(entry["chunks"]):
        name = expected_names[i]
        total, csha = _copy_chunk(src_dir / name, dst_dir / name, archive, head)
        if total != chunk["size"]:
            fail(f"{label}: copied chunk size mismatch for {name}: {total} != {chunk['size']}")
        if csha != chunk["sha256"]:
            fail(f"{label}: chunk SHA mismatch for {name}")
        running += total
    if running != entry["file_size"]:
        fail(f"{label}: file_size mismatch {entry['file_size']} != {running}")
    if archive.hexdigest() != entry["sha256"]:
        fail(f"{label}: archive SHA mismatch {entry['sha256']} != {archive.hexdigest()}")
    _check_pmtiles_head(bytes(head), label)
    return len(entry["chunks"])


def copy_constructed_layer(key: str, src_root: Path, dst_root: Path, label: str) -> dict:
    """Copy a layer lacking an input index, deriving hashes from real chunks."""
    src_dir = require_real_dir(src_root / "chunks" / key, f"{label} chunks dir")
    dst_dir = dst_root / "chunks" / key
    if dst_dir.exists():
        fail(f"{label}: destination chunk dir already exists: {dst_dir}")
    entries = sorted(src_dir.iterdir(), key=lambda p: p.name)
    numbered: list[tuple[int, str]] = []
    for p in entries:
        match = SEQ_NAME_RE.match(p.name)
        if not match:
            fail(f"{label}: unexpected non-chunk entry: {p.name}")
        if not p.is_file() or is_link_like(p):
            fail(f"{label}: chunk is not a regular file: {p.name}")
        numbered.append((int(match.group(1)), p.name))
    numbered.sort()
    if [n for n, _ in numbered] != list(range(len(numbered))):
        fail(f"{label}: chunk sequence is not contiguous from zero: {[n for n, _ in numbered]}")
    dst_dir.mkdir(parents=False, exist_ok=False)
    archive = hashlib.sha256()
    head = bytearray()
    chunks: list[dict] = []
    running = 0
    for i, (_, name) in enumerate(numbered):
        total, csha = _copy_chunk(src_dir / name, dst_dir / name, archive, head)
        if total <= 0 or total > CHUNK_SIZE:
            fail(f"{label}: invalid chunk size for {name}: {total}")
        if i < len(numbered) - 1 and total != CHUNK_SIZE:
            fail(f"{label}: non-final chunk {name} is not exactly {CHUNK_SIZE} bytes")
        chunks.append({"path": f"chunks/{key}/{name}", "size": total, "sha256": csha})
        running += total
    _check_pmtiles_head(bytes(head), label)
    return {
        "chunks": chunks,
        "file_size": running,
        "sha256": archive.hexdigest(),
        "chunk_size": CHUNK_SIZE,
    }


def build_manifest(args: argparse.Namespace) -> dict:
    initial_root = require_real_dir(Path(args.initial_chunks_root), "initial chunks root")
    recovery_root = require_real_dir(Path(args.recovery_root), "recovery root")
    europe_root = require_real_dir(Path(args.europe_root), "Europe root")
    legacy_web = require_real_dir(Path(args.legacy_web_dir), "legacy web dir")
    release_web = require_real_dir(Path(args.release_web_dir), "release web dir")

    qa_index = load_json(Path(args.initial_qa_index), "initial QA index")
    validate_source_index(qa_index, "initial QA index")
    qa_by_key = index_by_key(qa_index, "initial QA index")
    if set(qa_by_key) != set(QA_KEYS):
        fail(
            "initial QA index must contain exactly the 7 expected keys: "
            f"missing={sorted(set(QA_KEYS) - set(qa_by_key))} "
            f"unexpected={sorted(set(qa_by_key) - set(QA_KEYS))}"
        )

    recovery_index = load_json(recovery_root / "index.json", "recovery index")
    validate_source_index(recovery_index, "recovery index")
    recovery_by_key = index_by_key(recovery_index, "recovery index")
    if RECOVERY_KEY not in recovery_by_key:
        fail(f"recovery index missing key {RECOVERY_KEY!r}")

    europe_index = load_json(europe_root / "index.json", "Europe index")
    validate_source_index(europe_index, "Europe index")
    europe_by_key = index_by_key(europe_index, "Europe index")
    if EUROPE_KEY not in europe_by_key:
        fail(f"Europe index missing key {EUROPE_KEY!r}")
    europe_entry = europe_by_key[EUROPE_KEY]
    if europe_entry.get("mvt_extent") != 16384:
        fail(f"Europe entry must retain mvt_extent=16384, got {europe_entry.get('mvt_extent')!r}")

    entries: list[dict] = []
    chunk_count = 0

    # Four ADM0 anchors and three ADM1 anchors from the 7-layer QA index.
    for key in QA_KEYS:
        entry = dict(qa_by_key[key])
        validate_entry_header(entry, key, f"QA {key}")
        filename = f"global_{entry['level']}_{entry['year']}.geojson"
        annotate_source(entry, filename, legacy_web, release_web, entry["source_sha256"])
        entries.append(entry)
        chunk_count += len(entry["chunks"])

    # Six non-Europe ADM2 layers: restore identities/bbox from frozen source and
    # derive hashes from their real chunks.  No repair/extent fields are invented.
    for continent in ADM2_CONTINENTS:
        if continent == "europe":
            continue
        key = "adm2_2025_" + continent
        filename = "global_adm2_2025_" + continent + ".geojson"
        source_path = require_regular_file(release_web / filename, f"{key} frozen source")
        feature_count, bbox = source_features_bbox_ids(source_path, f"{key} frozen source")
        dpath = require_regular_file(legacy_web / filename, f"{key} legacy source")
        legacy_sha = sha256_file(dpath)
        release_sha = sha256_file(source_path)
        if legacy_sha != release_sha:
            fail(
                f"{key}: legacy/release ADM2 sources differ; refusing to infer bbox "
                "for a missing index from a non-identical source"
            )
        entry = {
            "key": key,
            "level": "adm2",
            "year": 2025,
            "continent": continent,
            "unit_count": feature_count,
            "bbox": bbox,
            "empty_placeholder": False,
            "source_sha256": legacy_sha,
            "source_file": filename,
            "release_input_sha256": release_sha,
            "source_relation": "legacy_and_release_inputs_byte_identical",
        }
        entries.append(entry)

    # Europe 16384 entry, preserving its verified fields verbatim.
    europe_entry = dict(europe_entry)
    validate_entry_header(europe_entry, EUROPE_KEY, "Europe 16384")
    filename = "global_adm2_2025_" + europe_entry.get("continent", "europe") + ".geojson"
    annotate_source(europe_entry, filename, legacy_web, release_web,
                    europe_entry["source_sha256"])
    entries.append(europe_entry)
    chunk_count += len(europe_entry["chunks"])

    # Final ADM1 recovery entry, preserving all adopted-index metadata verbatim.
    recovery_entry = dict(recovery_by_key[RECOVERY_KEY])
    validate_entry_header(recovery_entry, RECOVERY_KEY, "ADM1 recovery")
    recovery_filename = f"global_{recovery_entry['level']}_{recovery_entry['year']}.geojson"
    annotate_source(recovery_entry, recovery_filename, legacy_web, release_web,
                    recovery_entry["source_sha256"])
    entries.append(recovery_entry)
    chunk_count += len(recovery_entry["chunks"])

    entries.sort(key=lambda e: EXPECTED_KEYS.index(e["key"]))
    if [e["key"] for e in entries] != list(EXPECTED_KEYS):
        fail("assembled entry identities do not match the required 15-key set")
    if len({e["key"] for e in entries}) != len(EXPECTED_KEYS):
        fail("duplicate layer key in assembled entries")

    manifest = {
        "schema": SCHEMA,
        "tile_format": TILE_FORMAT,
        "data_version": DATA_VERSION,
        "projection": PROJECTION,
        "tile_grid": {
            "extent": [-EXTENT, -EXTENT, EXTENT, EXTENT],
            "tile_size": 256,
            "minzoom": 0,
            "maxzoom": 8,
        },
        "files": entries,
    }
    serialized = json.dumps(manifest, ensure_ascii=False, separators=(",", ":"))
    if re.search(r"[A-Za-z]:[\\/]", serialized):
        fail("manifest unexpectedly contains an absolute drive path")
    return manifest


def _p17_verifier() -> Path:
    verifier = Path(__file__).resolve().parent.parent / "deploy" / "verify_release.py"
    return require_regular_file(verifier, "release contract verifier")


def run_p17_check(root: Path, label: str) -> None:
    import subprocess

    verifier = _p17_verifier()
    manifest = root / "index.json"
    require_regular_file(manifest, f"{label} manifest")
    proc = subprocess.run(
        [
            sys.executable, "-I", "-B", str(verifier),
            "--equal-earth-root", str(root),
            "--equal-earth-manifest", str(manifest),
        ],
        capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=300,
    )
    if proc.returncode != 0:
        fail(f"release contract validation failed for {label}: {(proc.stdout + proc.stderr).strip()[:2000]}")


def stage_release(args: argparse.Namespace, manifest: dict) -> Path:
    output_root = Path(os.path.abspath(os.path.expanduser(args.output_root)))
    if output_root.parent.exists():
        require_real_dir(output_root.parent, "output parent")
    else:
        output_root.parent.mkdir(parents=True, exist_ok=True)
    if args.staging_dir:
        stage = Path(os.path.abspath(os.path.expanduser(args.staging_dir)))
        if stage.exists():
            fail(f"staging dir already exists; choose a fresh path: {stage}")
        stage.mkdir(parents=True)
    else:
        stage = Path(tempfile.mkdtemp(prefix=f".{output_root.name}.assemble-",
                                      dir=str(output_root.parent)))
    try:
        if os.stat(stage).st_dev != os.stat(output_root.parent).st_dev:
            fail("staging dir must be on the same volume as output root")
        if stage == output_root or _is_within(stage, output_root):
            fail("staging dir must be outside output root")
        chunks_root = stage / "chunks"
        chunks_root.mkdir()
        initial_root = Path(args.initial_chunks_root)
        recovery_root = Path(args.recovery_root)
        europe_root = Path(args.europe_root)
        entries_by_key = {e["key"]: e for e in manifest["files"]}
        total_chunks = 0
        # Expected-index layers: QA anchors, Europe, recovery.
        for key in (*QA_KEYS, EUROPE_KEY, RECOVERY_KEY):
            entry = dict(entries_by_key[key])
            src_root = (
                recovery_root if key == RECOVERY_KEY
                else europe_root if key == EUROPE_KEY
                else initial_root
            )
            n = copy_expected_layer(entry, key, src_root, stage, key)
            total_chunks += n
        # Six non-Europe ADM2 layers without an input index.
        for continent in ADM2_CONTINENTS:
            if continent == "europe":
                continue
            key = "adm2_2025_" + continent
            constructed = copy_constructed_layer(key, initial_root, stage, key)
            entry = entries_by_key[key]
            entry.update(constructed)
            validate_entry_header(entry, key, f"constructed {key}")
            total_chunks += len(entry["chunks"])
        if total_chunks != sum(len(e["chunks"]) for e in manifest["files"]):
            fail("staged chunk count disagrees with manifest")
        manifest_path = stage / "index.json"
        with manifest_path.open("w", encoding="utf-8", newline="\n") as fh:
            json.dump(manifest, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
        run_p17_check(stage, "staging root")
        return stage
    except Exception:
        # Leave the newly-created staging path for inspection; never delete existing data.
        raise


def _is_within(child: Path, parent: Path) -> bool:
    try:
        child.relative_to(parent)
        return True
    except ValueError:
        return False


def _root_names(root: Path) -> set[str]:
    return {p.name for p in root.iterdir()}


def _is_legacy_initial_root(root: Path) -> bool:
    if not root.is_dir() or is_link_like(root):
        return False
    if (root / "index.json").exists():
        return False
    if not (root / "chunks").is_dir():
        return False
    if _root_names(root) != {"chunks"}:
        return False
    dirs = {p.name for p in (root / "chunks").iterdir()}
    return dirs == set(INITIAL_THIRTEEN_KEYS) | {EUROPE_KEY}


def _manifest_equal(existing: dict, planned: dict) -> bool:
    return existing == planned


def install_stage(stage: Path, output_root: Path, backup_parent: Path | None,
                  manifest: dict, dry_run: bool) -> tuple[Path | None, bool]:
    """Install staged root.  Returns (backup_path_or_None, already_installed)."""
    output_root = Path(os.path.abspath(os.path.expanduser(output_root)))
    if dry_run:
        return None, False
    if not output_root.exists():
        os.rename(stage, output_root)
        try:
            run_p17_check(output_root, "installed root")
        except Exception:
            os.rename(output_root, stage)
            raise
        return None, False

    require_real_dir(output_root, "existing output root")
    if is_link_like(output_root):
        fail("existing output root is a symlink/reparse point")

    if (output_root / "index.json").is_file():
        existing = load_json(output_root / "index.json", "existing output manifest")
        if not _manifest_equal(existing, manifest):
            fail(
                "existing output root has a different manifest; refusing to overwrite: "
                f"{output_root}"
            )
        run_p17_check(output_root, "existing output root")
        shutil.rmtree(stage)
        return None, True

    if not _is_legacy_initial_root(output_root):
        fail(
            "existing output root is neither the known legacy 14-layer root nor an "
            f"identical assembled root; refusing to overwrite: {output_root}"
        )
    if backup_parent is None:
        fail("--backup-parent is required when placing output over a legacy root")
    backup_parent = Path(os.path.abspath(os.path.expanduser(str(backup_parent))))
    if backup_parent == output_root or _is_within(backup_parent, output_root):
        fail("backup parent must be outside output root")
    if backup_parent.exists():
        require_real_dir(backup_parent, "backup parent")
    else:
        backup_parent.mkdir(parents=True, exist_ok=True)
    if os.stat(backup_parent).st_dev != os.stat(output_root).st_dev:
        fail("backup parent must be on the same volume as output root")
    stamp = time.strftime("%Y%m%d-%H%M%S")
    backup_path = backup_parent / f"{output_root.name}.legacy-{stamp}-{uuid.uuid4().hex[:8]}"
    if backup_path.exists():
        fail(f"backup path already exists: {backup_path}")

    os.rename(output_root, backup_path)
    try:
        os.rename(stage, output_root)
    except Exception:
        os.rename(backup_path, output_root)
        raise
    try:
        run_p17_check(output_root, "installed root")
    except Exception:
        # Roll back our own new root and restore the legacy root untouched.
        os.rename(output_root, stage)
        os.rename(backup_path, output_root)
        raise
    return backup_path, False


def parse_args(argv=None) -> argparse.Namespace:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--initial-chunks-root", required=True,
                    help="root containing initial 13 layers under chunks/ (old Europe may remain)")
    ap.add_argument("--initial-qa-index", required=True,
                    help="7-layer QA index.json for ADM0 x4 + ADM1 2000/2010/2020")
    ap.add_argument("--recovery-root", required=True,
                    help="ADM1 recovery input root containing index.json and chunks/")
    ap.add_argument("--europe-root", required=True,
                    help="Europe 16384 input root containing index.json and chunks/")
    ap.add_argument("--legacy-web-dir", required=True,
                    help="real legacy D web source dir used by initial builds")
    ap.add_argument("--release-web-dir", required=True,
                    help="frozen F release-inputs web source dir")
    ap.add_argument("--output-root", required=True,
                    help="canonical final root (will contain only index.json and chunks/)")
    ap.add_argument("--backup-parent", required=True,
                    help="external same-volume directory under which old legacy root is preserved")
    ap.add_argument("--staging-dir", default=None,
                    help="optional fresh staging path on same volume; default unique sibling dir")
    ap.add_argument("--dry-run", action="store_true",
                    help="stage and run release-contract validation only; do not install or move anything")
    return ap.parse_args(argv)


def main(argv=None) -> int:
    args = parse_args(argv)
    try:
        output_root = Path(os.path.abspath(os.path.expanduser(args.output_root)))
        if args.staging_dir:
            stage = Path(os.path.abspath(os.path.expanduser(args.staging_dir)))
        else:
            stage = output_root.parent / f".{output_root.name}.assemble-preview"
        # Manifest construction is read-only for all inputs.
        manifest = build_manifest(args)
        # Check output/staging safety before copying.
        if output_root.exists():
            require_real_dir(output_root, "existing output root")
        if args.staging_dir and stage.exists():
            fail(f"staging dir already exists; choose a fresh path: {stage}")
        stage = stage_release(args, manifest)
        backup_path, already = install_stage(
            stage, output_root, Path(args.backup_parent), manifest, args.dry_run
        )
        if args.dry_run:
            print(f"ASSEMBLY DRY-RUN OK: {stage}")
            return 0
        if already:
            print(f"ASSEMBLY ALREADY CURRENT: {output_root}")
        else:
            print(f"ASSEMBLY OK: {output_root}")
        manifest_sha = sha256_file(output_root / "index.json")
        total_files = len(manifest["files"])
        total_chunks = sum(len(e["chunks"]) for e in manifest["files"])
        total_bytes = sum(e["file_size"] for e in manifest["files"])
        print(f"MANIFEST_SHA256: {manifest_sha}")
        print(f"FILES: {total_files} CHUNKS: {total_chunks} BYTES: {total_bytes}")
        if backup_path is not None:
            print(f"LEGACY_BACKUP: {backup_path}")
        return 0
    except AssemblyError as exc:
        print(f"ASSEMBLY FAIL: {exc}", file=sys.stderr)
        return 2
    except Exception as exc:  # noqa: BLE001
        print(f"ASSEMBLY ERROR: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
