#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Produce a corrected GTAmap community baseline for the PRI ADM1 ambiguity.

Policy (derived from the published v1.1 PRI ADM1 row evidence at
open-data/v1.1-pri-adm1-row-evidence.json and the real four-anchor data):

* ``u_90e016649460`` (PRI / "Puerto Rico" / ADM1) occurs 15 times in each
  published ``global_adm1_<year>.geojson``.  Those rows are 15 annual
  whole-island records, not 15 districts, and they are all the same
  synthetic unit id.  The existing baseline already drops them as ambiguous.
* In every anchor year the real ADM1 layer also has a USA same-domain record
  ``u_222853f1568c`` ("Puerto Rico", iso3 USA).  Keeping one synthetic PRI
  row would create a second countable, editable whole-Puerto-Rico ADM1 unit
  and double-count the same domain against the preserved USA record.
* Therefore the corrected baseline removes the PRI ambiguity from all four
  anchors without introducing any new unit: ``u_90e016649460`` is absent
  from every ``meta-all.json`` and ``units/*.json`` ambiguity map, the USA
  record is byte-for-byte preserved, and every other unit id is untouched.
  This community de-duplication (no PRI synthetic unit in any of the four
  anchors) does not mean the 2020/2025 research time series is missing: the
  research data retains the eligible 2020 and 2025 snapshot rows verified
  by the published row evidence.

The script copies the old complete baseline read-only tree to ``--out`` and
changes only the four affected ADM1 layers' ambiguity metadata, the layer /
manifest counters, and ``SHA256SUMS``.  It never reads or writes D1 or the
published web data, and it refuses to write inside the old baseline / data
root.

Run e.g.:
  python -I -B scripts/site_data/correct_pri_baseline.py \
      --old-baseline data/community-baseline/v1.1 \
      --web-dir data/web \
      --evidence open-data/v1.1-pri-adm1-row-evidence.json \
      --out path/to/corrected/community-baseline/v1.1 \
      --report path/to/pri_correction_report.json --check
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import time
from collections import Counter
from pathlib import Path
from typing import Any

PRI_UNIT_ID = "u_90e016649460"
PRI_ISO3 = "PRI"
PRI_NAME = "Puerto Rico"
USA_UNIT_ID = "u_222853f1568c"
USA_ISO3 = "USA"
ANCHORS = (2000, 2010, 2020, 2025)
AFFECTED_KEYS = {year: f"adm1-{year}" for year in ANCHORS}
FNV_OFFSET = 2166136261
FNV_PRIME = 16777619
UNIT_BUCKETS = 64
EXPECTED_VERSION = "v1.1"


class CorrectionError(RuntimeError):
    pass


def fail(message: str) -> None:
    raise CorrectionError(message)


def fnv1a(text: str) -> int:
    h = FNV_OFFSET
    for ch in text:
        h ^= ord(ch)
        h = (h * FNV_PRIME) & 0xFFFFFFFF
    return h


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        while chunk := fh.read(1 << 20):
            digest.update(chunk)
    return digest.hexdigest()


def write_json(path: Path, value: Any) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(
        value, ensure_ascii=False, separators=(",", ":"), allow_nan=False
    ).encode("utf-8")
    if path.exists() or path.is_symlink():
        path.unlink()
    path.write_bytes(raw)
    return len(raw)


def copy_tree_hardlink_or_copy(src: Path, dst: Path) -> None:
    """Mirror *src* to *dst* using hardlinks where possible.

    Unchanged files are never modified in place: all rewrite helpers unlink
    the destination first, so the read-only source tree stays byte-identical.
    """
    dst.mkdir(parents=True, exist_ok=True)
    for root, dirs, files in os.walk(src, followlinks=False):
        root_path = Path(root)
        out_dir = dst / root_path.relative_to(src)
        out_dir.mkdir(parents=True, exist_ok=True)
        for name in files:
            s = root_path / name
            d = out_dir / name
            try:
                os.link(s, d)
            except OSError:
                shutil.copy2(s, d)


def load_json(path: Path, label: str) -> Any:
    try:
        with path.open("r", encoding="utf-8") as fh:
            return json.load(fh)
    except Exception as exc:
        fail(f"cannot read {label} ({path}): {exc}")


def load_baseline_module(path: Path):
    if not path.is_file():
        fail(f"baseline module not found: {path}")
    spec = importlib.util.spec_from_file_location(
        "gtamap_baseline_correct_pri", str(path)
    )
    if spec is None or spec.loader is None:
        fail(f"cannot load baseline module: {path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules["gtamap_baseline_correct_pri"] = module
    spec.loader.exec_module(module)
    return module


def canonical_geometry_sha256(geometry: Any) -> str:
    raw = json.dumps(
        geometry, sort_keys=True, separators=(",", ":"), ensure_ascii=False
    ).encode("utf-8")
    return sha256_bytes(raw)


def area_key(value: Any) -> float:
    try:
        return round(float(value), 10)
    except (TypeError, ValueError):
        return float("nan")


def read_feature(path: Path, start: int, end: int) -> dict[str, Any]:
    with path.open("rb") as fh:
        fh.seek(start)
        raw = fh.read(end - start)
    try:
        return json.loads(raw)
    except Exception as exc:
        fail(f"cannot parse feature {start}:{end} in {path}: {exc}")


def scan_web_layer(path: Path, baseline_module: Any) -> dict[str, Any]:
    """Scan one ADM1 web file without loading its full geometry."""
    if not path.is_file():
        fail(f"missing web ADM1 source: {path}")
    target: list[dict[str, Any]] = []
    usa_puerto: list[dict[str, Any]] = []
    for start, end, props in baseline_module._iter_feature_metadata(path):
        uid = props.get("unit_id")
        if uid == PRI_UNIT_ID:
            feat = read_feature(path, start, end)
            geom = feat.get("geometry")
            if geom is None:
                fail(f"PRI feature has no geometry in {path}")
            target.append(
                {
                    "start": start,
                    "end": end,
                    "feature": feat,
                    "properties": props,
                    "geom_sha256": canonical_geometry_sha256(geom),
                }
            )
        elif uid == USA_UNIT_ID and props.get("iso3") == USA_ISO3:
            feat = read_feature(path, start, end)
            prov = dict(props)
            prov["_geometry"] = feat.get("geometry")
            usa_puerto.append(prov)
    for item in target:
        with path.open("rb") as fh:
            fh.seek(item["start"])
            item["raw"] = fh.read(item["end"] - item["start"])
    return {"pri": target, "usa_puerto": usa_puerto}


def load_evidence(path: Path) -> dict[str, Any]:
    data = load_json(path, "v1.1 PRI ADM1 row evidence")
    if not isinstance(data, dict):
        fail("evidence JSON must be an object")
    rows = data.get("rows")
    if not isinstance(rows, list) or len(rows) != 60:
        fail(f"evidence must contain 60 rows (15 x 4), got {len(rows) if isinstance(rows, list) else type(rows)}")
    by_year: dict[int, list[dict[str, Any]]] = {year: [] for year in ANCHORS}
    for row in rows:
        if not isinstance(row, dict):
            fail("evidence row must be an object")
        year = row.get("anchor_year")
        if year not in by_year:
            fail(f"unexpected evidence anchor_year: {year!r}")
        by_year[year].append(row)
    for year in ANCHORS:
        year_rows = by_year[year]
        if len(year_rows) != 15:
            fail(f"evidence anchor {year} must have 15 rows, got {len(year_rows)}")
        seen_indexes = set()
        for row in year_rows:
            index = row.get("row_index_0based")
            if not isinstance(index, int) or not 0 <= index < 15:
                fail(f"bad evidence row_index_0based for {year}: {index!r}")
            if index in seen_indexes:
                fail(f"duplicate evidence row index for {year}: {index}")
            seen_indexes.add(index)
            src = row.get("source_7col") or {}
            web = row.get("web_8prop") or {}
            if src.get("unit_id") != PRI_UNIT_ID:
                fail(f"evidence source unit_id mismatch for {year} idx {index}")
            if src.get("iso3") != PRI_ISO3 or src.get("name") != PRI_NAME:
                fail(f"evidence source ISO3/name mismatch for {year} idx {index}")
            if web.get("unit_id") != PRI_UNIT_ID or web.get("iso3") != PRI_ISO3:
                fail(f"evidence web unit_id/iso3 mismatch for {year} idx {index}")
            if web.get("name") != PRI_NAME:
                fail(f"evidence web name mismatch for {year} idx {index}")
            if web.get("parent_unit_id") != "u_fd53aa001906":
                fail(f"unexpected evidence PRI parent_unit_id for {year} idx {index}")
            if not isinstance(web.get("web_geom_sha256"), str) or len(web["web_geom_sha256"]) != 64:
                fail(f"bad evidence web_geom_sha256 for {year} idx {index}")
        if seen_indexes != set(range(15)):
            fail(f"evidence row indexes for {year} are not 0..14")
    summary = data.get("summary") or {}
    if summary.get("all_15x4_are_2011_2025_records_not_same_record_duplicates") is not True:
        fail("evidence does not confirm the 15x4 rows are distinct annual records")
    minimal = summary.get("minimal_keep_table") or {}
    for year in ANCHORS:
        cell = minimal.get(str(year)) or {}
        if cell.get("before") != 15:
            fail(f"evidence minimal_keep_table[{year}].before != 15")
        if not isinstance(cell.get("drop"), int) or cell["drop"] <= 0:
            fail(f"evidence minimal_keep_table[{year}].drop invalid")
    return {"raw": data, "rows_by_year": by_year, "summary": summary}


def evidence_multiset(evidence: dict[str, Any], year: int) -> Counter:
    return Counter(
        (
            area_key((row.get("web_8prop") or {}).get("area_km2")),
            (row.get("web_8prop") or {}).get("web_geom_sha256"),
        )
        for row in evidence["rows_by_year"][year]
    )


def actual_multiset(features: list[dict[str, Any]]) -> Counter:
    return Counter(
        (
            area_key(item["properties"].get("area_km2")),
            item["geom_sha256"],
        )
        for item in features
    )


def make_valid_geometry(geom: dict[str, Any]):
    try:
        from shapely.geometry import shape
        from shapely import make_valid
    except Exception as exc:  # pragma: no cover - shapely is present in this env
        fail(f"shapely is required for same-domain verification: {exc}")
    obj = shape(geom)
    if not obj.is_valid:
        try:
            obj = make_valid(obj)
        except Exception:
            obj = obj.buffer(0)
    return obj


def preflight(
    evidence: dict[str, Any],
    web_dir: Path,
    old_baseline: Path,
    baseline_module: Any,
) -> dict[str, Any]:
    manifest = load_json(old_baseline / "manifest.json", "old baseline manifest")
    availability = load_json(
        old_baseline / "availability.json", "old baseline availability"
    )
    if availability.get("version") != EXPECTED_VERSION:
        fail(f"old baseline version is not {EXPECTED_VERSION!r}")
    layers = manifest.get("layers")
    if not isinstance(layers, dict):
        fail("old baseline manifest has no layers object")
    for key in AFFECTED_KEYS.values():
        if key not in layers:
            fail(f"old baseline is missing expected layer: {key}")

    # Verify the old baseline and real web metadata both carry the USA
    # same-domain Puerto Rico ADM1 record in every anchor, and that the PRI
    # unit really is a 15-row whole-island duplicate set per anchor.
    per_year: dict[str, Any] = {}
    usa_present_all = True
    for year in ANCHORS:
        key = AFFECTED_KEYS[year]
        meta_all = load_json(
            old_baseline / "layers" / key / "meta-all.json", f"{key} meta-all"
        )
        if not isinstance(meta_all, list):
            fail(f"{key} meta-all.json is not a list")
        usa_rows = [
            row
            for row in meta_all
            if isinstance(row, list)
            and len(row) >= 3
            and row[0] == USA_UNIT_ID
            and row[2] == USA_ISO3
            and row[1] == PRI_NAME
        ]
        if len(usa_rows) != 1:
            fail(
                f"{key}: expected exactly one preserved USA Puerto Rico record "
                f"({USA_UNIT_ID}), found {len(usa_rows)}"
            )
        target_rows = [
            row
            for row in meta_all
            if isinstance(row, list) and row and row[0] == PRI_UNIT_ID
        ]
        if target_rows:
            fail(f"{key}: old baseline already addresses PRI unit {PRI_UNIT_ID}")
        amb = (layers[key].get("ambiguous_ids") or {})
        if amb.get(PRI_UNIT_ID, {}).get("count") != 15:
            fail(f"{key}: old baseline does not mark {PRI_UNIT_ID} as 15-row ambiguous")

        web_path = web_dir / f"global_adm1_{year}.geojson"
        web = scan_web_layer(web_path, baseline_module)
        pri_features = web["pri"]
        if len(pri_features) != 15:
            fail(
                f"{web_path.name}: expected 15 PRI rows for {PRI_UNIT_ID}, "
                f"got {len(pri_features)}"
            )
        if actual_multiset(pri_features) != evidence_multiset(evidence, year):
            fail(
                f"{web_path.name}: actual PRI feature fingerprints do not match "
                "the published PRI row evidence multiset (order-independent check failed)"
            )
        for item in pri_features:
            props = item["properties"]
            if props.get("iso3") != PRI_ISO3 or props.get("name") != PRI_NAME:
                fail(f"{web_path.name}: unexpected PRI row properties")
            if props.get("parent_unit_id") != "u_fd53aa001906":
                fail(f"{web_path.name}: unexpected PRI parent_unit_id")
        if len({item["geom_sha256"] for item in pri_features}) < 1:
            fail(f"{web_path.name}: no PRI geometry hashes")

        if len(web["usa_puerto"]) != 1:
            fail(
                f"{web_path.name}: expected exactly one USA Puerto Rico feature "
                f"{USA_UNIT_ID}, found {len(web['usa_puerto'])}"
            )
        usa_geom = web["usa_puerto"][0].get("_geometry")
        if usa_geom is None:
            fail(f"{web_path.name}: USA Puerto Rico feature has no geometry")

        # Pick a verified PRI geometry (the evidence keep row if marked; otherwise
        # the first content group) and confirm real same-domain overlap with
        # the preserved USA feature.  This does not depend on input order.
        keep_rows = [
            row
            for row in evidence["rows_by_year"][year]
            if str(row.get("keep_decision", "")).startswith("keep idx")
        ]
        if keep_rows:
            fp = (
                area_key((keep_rows[0].get("web_8prop") or {}).get("area_km2")),
                (keep_rows[0].get("web_8prop") or {}).get("web_geom_sha256"),
            )
            candidates = [
                item
                for item in pri_features
                if (area_key(item["properties"].get("area_km2")), item["geom_sha256"]) == fp
            ]
            if not candidates:
                fail(f"{web_path.name}: no actual PRI feature matches the published keep row")
            geom_for_overlap = candidates[0]["feature"]["geometry"]
        else:
            geom_for_overlap = pri_features[0]["feature"]["geometry"]

        pri_shape = make_valid_geometry(geom_for_overlap)
        usa_shape = make_valid_geometry(usa_geom)
        try:
            inter_area = pri_shape.intersection(usa_shape).area
        except Exception:
            inter_area = pri_shape.intersection(usa_shape.buffer(0)).area
        if not (inter_area > 0):
            fail(
                f"{web_path.name}: USA Puerto Rico and PRI ADM1 do not overlap; "
                "same-domain correction policy must be reviewed before writing"
            )
        usa_present_all = usa_present_all and True
        per_year[str(year)] = {
            "pri_rows": len(pri_features),
            "pri_distinct_unit_ids": len(
                {item["properties"].get("unit_id") for item in pri_features}
            ),
            "pri_distinct_geometries": len(
                {item["geom_sha256"] for item in pri_features}
            ),
            "pri_geometry_overlap_with_usa_area_deg2": round(float(inter_area), 10),
            "pri_area_deg2": round(float(pri_shape.area), 10),
            "usa_area_deg2": round(float(usa_shape.area), 10),
            "usa_unit_present": True,
            "baseline_entries": layers[key].get("entries"),
            "baseline_source_features": layers[key].get("source_features"),
        }

    if not usa_present_all:
        fail("USA same-domain Puerto Rico record was not found in all anchors")

    # Record other pre-existing USA territory ADM1 records so the audit trail
    # shows these are already-present baseline entries, not newly introduced.
    existing_other_usa_territories = {}
    other_expected = {
        "u_bf9f5619f1ad": ("American Samoa", "ASM"),
        "u_b43d4f0e7a26": ("Guam", "GUM"),
        "u_b906f3483831": ("Commonwealth of the Northern Mariana Islands", "MNP"),
        "u_bbc88883053e": ("United States Virgin Islands", "VIR"),
    }
    for year in ANCHORS:
        key = AFFECTED_KEYS[year]
        meta_all = load_json(old_baseline / "layers" / key / "meta-all.json", f"{key} meta-all")
        found = []
        for uid, (name, iso) in other_expected.items():
            if any(
                isinstance(r, list) and len(r) >= 3 and r[0] == uid and r[1] == name and r[2] == USA_ISO3
                for r in meta_all
            ):
                found.append({"unit_id": uid, "name": name, "counterpart_iso3": iso})
        existing_other_usa_territories[str(year)] = found

    return {
        "affected_layers": sorted(AFFECTED_KEYS.values()),
        "policy": (
            "exclude_all_15_pri_rows_from_all_four_anchors; preserve USA "
            f"u_222853f1568c and every other unit; no new PRI ADM1 unit introduced"
        ),
        "usa_same_domain_present_all_anchors": True,
        "per_anchor": per_year,
        "existing_other_usa_territory_adm1_overlaps": existing_other_usa_territories,
        "old_ambiguous_ids": {
            key: layers[key].get("ambiguous_ids") for key in sorted(AFFECTED_KEYS.values())
        },
    }


def update_source_counts(
    layer_info: dict[str, Any], year: int, dropped: int
) -> None:
    old_source = layer_info.get("source_features")
    if not isinstance(old_source, int) or old_source < dropped:
        fail(f"invalid old source_features for {year}: {old_source!r}")
    layer_info["source_features"] = old_source - dropped
    counts = layer_info.get("source_file_counts")
    if isinstance(counts, dict):
        updated = {}
        for name, value in counts.items():
            if name == f"global_adm1_{year}.geojson":
                if not isinstance(value, int) or value < dropped:
                    fail(f"invalid old source_file_counts value for {name}: {value!r}")
                updated[name] = value - dropped
            else:
                updated[name] = value
        layer_info["source_file_counts"] = updated
    # entries / addressed_units / geometry remain exactly as before because
    # the old baseline already excluded these ambiguous rows.


def rewrite_units_bucket(
    layer_dir: Path, target_uid: str, removed: dict[str, Any]
) -> None:
    bucket_idx = fnv1a(target_uid) % UNIT_BUCKETS
    path = layer_dir / "units" / f"{bucket_idx:02d}.json"
    bucket = load_json(path, f"{layer_dir.name} units bucket {bucket_idx}")
    if not isinstance(bucket, dict):
        fail(f"malformed units bucket: {path}")
    units = bucket.get("units")
    ambiguous = bucket.get("ambiguous")
    if not isinstance(units, dict) or not isinstance(ambiguous, dict):
        fail(f"units bucket missing units/ambiguous maps: {path}")
    if target_uid in units:
        fail(f"{path}: target {target_uid} was unexpectedly addressable")
    if target_uid not in ambiguous:
        fail(f"{path}: target {target_uid} missing from ambiguous map")
    if ambiguous.get(target_uid) != removed:
        fail(f"{path}: ambiguous metadata for {target_uid} changed unexpectedly")
    del ambiguous[target_uid]
    write_json(path, bucket)


def verify_corrected(
    old_baseline: Path,
    out_baseline: Path,
    manifest: dict[str, Any],
    old_manifest: dict[str, Any],
    evidence: dict[str, Any],
) -> dict[str, Any]:
    per_layer: dict[str, Any] = {}
    changed_files: list[str] = []
    for key in ("adm0-2000", "adm0-2010", "adm0-2020", "adm0-2025", "adm2-2025"):
        old_dir = old_baseline / "layers" / key
        new_dir = out_baseline / "layers" / key
        for old_path in old_dir.rglob("*"):
            if not old_path.is_file():
                continue
            rel = old_path.relative_to(old_dir)
            new_path = new_dir / rel
            if not new_path.is_file() or sha256_file(old_path) != sha256_file(new_path):
                fail(f"unrelated layer file changed: {key}/{rel.as_posix()}")
    if sha256_file(old_baseline / "availability.json") != sha256_file(
        out_baseline / "availability.json"
    ):
        fail("availability.json changed unexpectedly")
    for old_path in (old_baseline / "context").rglob("*"):
        if old_path.is_file():
            rel = old_path.relative_to(old_baseline)
            new_path = out_baseline / rel
            if not new_path.is_file() or sha256_file(old_path) != sha256_file(new_path):
                fail(f"context file changed unexpectedly: {rel.as_posix()}")

    for year in ANCHORS:
        key = AFFECTED_KEYS[year]
        old_dir = old_baseline / "layers" / key
        new_dir = out_baseline / "layers" / key
        old_meta = load_json(old_dir / "meta-all.json", "old meta")
        new_meta = load_json(new_dir / "meta-all.json", "new meta")
        if old_meta != new_meta:
            fail(f"{key}: meta-all changed; corrected baseline must not add/remove addressable units")
        if any(r[0] == PRI_UNIT_ID for r in new_meta if isinstance(r, list)):
            fail(f"{key}: PRI unit still present in meta-all")
        if not any(
            isinstance(r, list)
            and len(r) >= 3
            and r[0] == USA_UNIT_ID
            and r[1] == PRI_NAME
            and r[2] == USA_ISO3
            for r in new_meta
        ):
            fail(f"{key}: USA Puerto Rico record disappeared")

        # Every addressable unit map entry must be identical; only the PRI
        # ambiguous marker may disappear from the one affected bucket.
        old_units = {}
        new_units = {}
        for bucket_idx in range(UNIT_BUCKETS):
            rel = Path("units") / f"{bucket_idx:02d}.json"
            ob = load_json(old_dir / rel, "old units bucket")
            nb = load_json(new_dir / rel, "new units bucket")
            old_units.update(ob.get("units", {}))
            new_units.update(nb.get("units", {}))
            old_amb = dict(ob.get("ambiguous", {}))
            new_amb = dict(nb.get("ambiguous", {}))
            expected_old_amb = dict(old_amb)
            expected_old_amb.pop(PRI_UNIT_ID, None)
            if new_amb != expected_old_amb:
                fail(f"{key}: non-PRI ambiguous metadata changed in bucket {bucket_idx}")
            if sha256_file(old_dir / rel) != sha256_file(new_dir / rel):
                changed_files.append(f"layers/{key}/{rel.as_posix()}")
        if old_units != new_units:
            fail(f"{key}: addressable unit map changed (must not remove any other ID)")
        if PRI_UNIT_ID in new_units:
            fail(f"{key}: PRI unit became addressable")
        new_layer = load_json(new_dir / "layer.json", "new layer")
        if new_layer.get("ambiguous_ids"):
            fail(f"{key}: layer.json ambiguous_ids not cleared")
        if new_layer.get("entries") != old_manifest["layers"][key].get("entries"):
            fail(f"{key}: entries changed unexpectedly")
        if manifest["layers"][key].get("ambiguous_ids"):
            fail(f"{key}: manifest ambiguous_ids not cleared")
        if manifest["layers"][key].get("entries") != old_manifest["layers"][key].get("entries"):
            fail(f"{key}: manifest entries changed unexpectedly")

        # All unaffected files in the affected layer (meta, indexes, geom) must
        # stay byte-identical; only layer.json and the target unit bucket may change.
        allowed_changed = {
            "layer.json",
            (Path("units") / f"{fnv1a(PRI_UNIT_ID) % UNIT_BUCKETS:02d}.json").as_posix(),
        }
        for rel_path in new_dir.rglob("*"):
            if not rel_path.is_file():
                continue
            rel = rel_path.relative_to(new_dir).as_posix()
            old_path = old_dir / rel
            if rel not in allowed_changed and sha256_file(old_path) != sha256_file(rel_path):
                fail(f"{key}: unexpected modified layer file: {rel}")
        per_layer[key] = {
            "entries": new_layer.get("entries"),
            "source_features": new_layer.get("source_features"),
            "ambiguous_ids": new_layer.get("ambiguous_ids"),
            "pri_unit_absent": PRI_UNIT_ID not in new_units,
            "usa_puerto_preserved": True,
            "units_preserved": len(new_units),
        }

    # SHA256SUMS coverage and digests.
    sums_path = out_baseline / "SHA256SUMS"
    lines = []
    actual = set()
    for path in sorted(out_baseline.rglob("*")):
        if path.is_file() and path.name != "SHA256SUMS":
            rel = path.relative_to(out_baseline).as_posix()
            actual.add(rel)
            lines.append(f"{sha256_file(path)}  {rel}")
    if sums_path.exists() or sums_path.is_symlink():
        sums_path.unlink()
    sums_path.write_bytes((chr(10).join(lines) + chr(10)).encode("utf-8"))
    listed = set()
    for line in sums_path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        digest, rel = line.split("  ", 1)
        listed.add(rel)
        if sha256_file(out_baseline / rel) != digest:
            fail(f"SHA256 mismatch after write: {rel}")
    if listed != actual:
        fail("SHA256SUMS coverage mismatch after write")
    return per_layer


def run_check_baseline(check_script: Path, out_root: Path) -> dict[str, Any]:
    if not check_script.is_file():
        fail(f"baseline checker not found: {check_script}")
    cmd = [
        sys.executable,
        "-I",
        "-B",
        str(check_script),
        "--root",
        str(out_root),
        "--require-full",
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    result = {
        "command": cmd,
        "returncode": proc.returncode,
        "stdout": proc.stdout.strip(),
        "stderr": proc.stderr.strip(),
        "passed": proc.returncode == 0,
    }
    if proc.returncode != 0:
        fail(f"existing baseline checker failed: {proc.stdout} {proc.stderr}")
    return result


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--site-root",
        type=Path,
        default=Path(__file__).resolve().parents[2],
        help="site root (default: repository site/)",
    )
    parser.add_argument(
        "--old-baseline",
        type=Path,
        default=None,
        help="old complete baseline v1.1 tree (read-only; default site/data/community-baseline/v1.1)",
    )
    parser.add_argument(
        "--web-dir",
        type=Path,
        default=None,
        help="published web GeoJSON dir (read-only; default site/data/web)",
    )
    parser.add_argument("--evidence", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--report", type=Path, default=None)
    parser.add_argument("--check", action="store_true", help="run existing check_baseline.py")
    parser.add_argument(
        "--check-baseline",
        type=Path,
        default=None,
        help="path to existing check_baseline.py",
    )
    parser.add_argument(
        "--baseline-py",
        type=Path,
        default=None,
        help="path to site/community/baseline.py",
    )
    parser.add_argument("--overwrite", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args(argv)

    site_root = args.site_root.expanduser().resolve()
    old_baseline = (
        args.old_baseline.expanduser().resolve()
        if args.old_baseline
        else site_root / "data" / "community-baseline" / "v1.1"
    )
    web_dir = args.web_dir.expanduser().resolve() if args.web_dir else site_root / "data" / "web"
    out_root = args.out.expanduser().resolve()
    evidence_path = args.evidence.expanduser().resolve()
    baseline_py = (
        args.baseline_py.expanduser().resolve()
        if args.baseline_py
        else site_root / "community" / "baseline.py"
    )
    check_script = (
        args.check_baseline.expanduser().resolve()
        if args.check_baseline
        else site_root / "scripts" / "deploy" / "check_baseline.py"
    )

    if not old_baseline.is_dir():
        fail(f"old baseline not found: {old_baseline}")
    if not web_dir.is_dir():
        fail(f"web dir not found: {web_dir}")
    forbidden_roots = {old_baseline, web_dir, old_baseline.parents[1]}
    for root in forbidden_roots:
        if out_root == root or root in out_root.parents:
            fail(f"refusing to write output inside read-only source tree: {out_root}")
    if out_root.exists():
        if not args.overwrite:
            fail(f"output already exists (choose a new directory): {out_root}")
        shutil.rmtree(out_root)

    started = time.time()
    evidence = load_evidence(evidence_path)
    baseline_module = load_baseline_module(baseline_py)
    preflight_info = preflight(evidence, web_dir, old_baseline, baseline_module)
    print(
        "PREFLIGHT PASS: USA Puerto Rico same-domain ADM1 present and overlapping "
        "in all four anchors; removing 15 PRI ambiguous rows per anchor without "
        "introducing any new unit",
        flush=True,
    )

    old_manifest = load_json(old_baseline / "manifest.json", "old manifest")
    old_layer_infos = {
        year: load_json(
            old_baseline / "layers" / AFFECTED_KEYS[year] / "layer.json",
            f"{AFFECTED_KEYS[year]} layer.json",
        )
        for year in ANCHORS
    }

    # Mirror complete baseline read-only tree; unchanged files are hardlinked
    # and every rewrite unlinks first, so the source tree is never modified.
    copy_tree_hardlink_or_copy(old_baseline, out_root)

    dropped_by_year = {
        year: len(evidence["rows_by_year"][year]) for year in ANCHORS
    }
    manifest = load_json(out_root / "manifest.json", "copied manifest")
    for year in ANCHORS:
        key = AFFECTED_KEYS[year]
        old_layer = old_layer_infos[year]
        old_manifest_layer = old_manifest["layers"][key]
        layer_dir = out_root / "layers" / key
        removed = dict(
            (old_manifest_layer.get("ambiguous_ids") or {}).get(PRI_UNIT_ID) or {}
        )
        rewrite_units_bucket(layer_dir, PRI_UNIT_ID, removed)

        layer_info = load_json(layer_dir / "layer.json", f"{key} layer.json")
        layer_info["ambiguous_ids"] = {}
        update_source_counts(layer_info, year, dropped_by_year[year])
        write_json(layer_dir / "layer.json", layer_info)

        manifest_layer = manifest["layers"][key]
        manifest_layer["ambiguous_ids"] = {}
        update_source_counts(manifest_layer, year, dropped_by_year[year])
        manifest_layer["source_file_counts"] = dict(layer_info.get("source_file_counts", {}))

    # Recompute manifest totals over actual files (manifest itself excluded).
    files_before = 0
    bytes_before = 0
    for path in out_root.rglob("*"):
        if not path.is_file() or path.name in ("manifest.json", "SHA256SUMS"):
            continue
        files_before += 1
        bytes_before += path.stat().st_size
    manifest["totals"]["files_before_manifest"] = files_before
    manifest["totals"]["bytes_before_manifest"] = bytes_before
    write_json(out_root / "manifest.json", manifest)

    # Recompute SHA256SUMS and verify the corrected tree semantically.
    # (verify_corrected writes SHA256SUMS first, then checks every file.)
    # Write preliminary sums so verify_corrected can compare; it rewrites them.
    verify_corrected(
        old_baseline, out_root, manifest, old_manifest, evidence
    )

    check_result = None
    if args.check:
        check_result = run_check_baseline(check_script, out_root)

    summary = {
        "version": EXPECTED_VERSION,
        "out": str(out_root),
        "old_baseline": str(old_baseline),
        "evidence": str(evidence_path),
        "policy": preflight_info["policy"],
        "preflight": preflight_info,
        "corrected_layers": {
            key: {
                "entries": manifest["layers"][key]["entries"],
                "source_features": manifest["layers"][key]["source_features"],
                "ambiguous_ids": manifest["layers"][key]["ambiguous_ids"],
            }
            for key in sorted(AFFECTED_KEYS.values())
        },
        "preserved_usa_puerto_rico": USA_UNIT_ID,
        "removed_pri_ambiguous_id": PRI_UNIT_ID,
        "check_baseline": check_result,
        "elapsed_seconds": round(time.time() - started, 2),
    }
    if args.report:
        report_path = args.report.expanduser().resolve()
        report_path.parent.mkdir(parents=True, exist_ok=True)
        report_path.write_text(
            json.dumps(summary, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
    print(
        "CORRECTED BASELINE PASS: "
        + " ".join(
            f"{key}:entries={manifest['layers'][key]['entries']},"
            f"ambiguous={len(manifest['layers'][key]['ambiguous_ids'])}"
            for key in sorted(AFFECTED_KEYS.values())
        ),
        flush=True,
    )
    if check_result:
        print(check_result["stdout"], flush=True)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except CorrectionError as exc:
        print(f"PRI BASELINE CORRECTION FAIL: {exc}", file=sys.stderr)
        raise SystemExit(1)
