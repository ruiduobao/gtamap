#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Deterministic, streaming correction generator for the global ADM1 *web*
(PRI u_90e016649460) defect.

The published global ADM1 web layers (``data/web/global_adm1_<year>.geojson``)
contain 15 rows for ``unit_id=u_90e016649460`` / ``iso3=PRI`` in every anchor
year (2000, 2010, 2020, 2025).  The published PRI ADM1 row evidence shows
that these 15 rows are the country-package annual snapshots 2011..2025
relabelled to the anchor year; row order is 2011..2025.

This generator produces two corrected web views plus (optionally) a corrected
local 2025 PMTiles file, always under an explicit writable output root:

* ``web_time_corrected/`` -- temporal correction: 2000/2010 have no PRI
  snapshot, so all 15 PRI geometry rows are removed and one explicit public
  missing slot is recorded per anchor; 2020/2025 keep only row index 9 / 14
  (the matching annual snapshot) once.  Kept rows are byte-for-byte unchanged.
* ``web/`` -- default visible global display consistent with the community
  baseline: because a complete same-level USA Puerto Rico ADM1 record
  (``u_222853f1568c``, iso3=USA) exists in all four anchors and covers the
  PRI geometry, the synthetic PRI item is not stacked on top of it in the
  default display (removed in all anchors).  All USA data and every other
  feature remain byte-for-byte unchanged.
* ``pmtiles/map/adm1_2025.pmtiles`` -- when a local 2025 PMTiles source is
  supplied, the same default-display policy is applied by rewriting only the
  17 tiles that contain the synthetic PRI features; all other tiles keep
  their original compressed bytes.

No source, historical, or released original file is modified.  Single process, low
memory: GeoJSON is rewritten by streaming raw feature byte slices; PMTiles is
rewritten one tile at a time.

Example:
  python -I correct_global_web_adm1.py \
    --web-dir data/web \
    --evidence open-data/v1.1-pri-adm1-row-evidence.json \
    --pmtiles-src data/pmtiles/map/adm1_2025.pmtiles \
    --out-root corrected-global-adm1
"""
from __future__ import annotations

import argparse
import copy
import gzip
import hashlib
import json
import os
import re
import sys
import tempfile
import time
from pathlib import Path
from typing import Any, Iterator

for _k in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS",
           "NUMEXPR_NUM_THREADS", "ARROW_NUM_THREADS"):
    os.environ.setdefault(_k, "1")

TARGET_ISO3 = "PRI"
TARGET_UNIT_ID = "u_90e016649460"
TARGET_NAME = "Puerto Rico"
TARGET_PARENT = "u_fd53aa001906"
USA_ISO3 = "USA"
USA_UNIT_ID = "u_222853f1568c"
USA_NAME = "Puerto Rico"
ANCHORS = (2000, 2010, 2020, 2025)
YEAR_KEEP_INDEX = {2000: None, 2010: None, 2020: 9, 2025: 14}
EXPECTED_VINTAGES = [str(y) for y in range(2011, 2026)]
WEB_PROPS = ("unit_id", "iso3", "name", "parent_unit_id", "conf_grade",
             "area_km2", "political_view", "disputed")
PMTILES_MAX_BYTES = 25_000_000

_CHUNK_SIZE = 1 << 20
_STRUCTURAL_RE = re.compile(b"[" + bytes([0x22, 0x7B, 0x7D, 0x5C, 0x5C]) + b"]")


class CorrectionError(RuntimeError):
    pass


def fail(message: str) -> None:
    raise CorrectionError(message)


def norm(path: Any) -> str:
    return os.path.abspath(os.path.expanduser(str(path)))


def same_path(a: str, b: str) -> bool:
    try:
        return os.path.samefile(a, b)
    except OSError:
        return os.path.normcase(norm(a)) == os.path.normcase(norm(b))


def is_within(parent: str, child: str) -> bool:
    p = os.path.normcase(os.path.realpath(norm(parent)))
    c = os.path.normcase(os.path.realpath(norm(child)))
    try:
        return os.path.commonpath([p, c]) == p
    except ValueError:
        return False


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        while True:
            chunk = fh.read(1 << 20)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def canonical_geometry_sha256(geometry: Any) -> str:
    raw = json.dumps(geometry, sort_keys=True, separators=(",", ":"),
                     ensure_ascii=False).encode("utf-8")
    return sha256_bytes(raw)


def iter_feature_metadata(path: str) -> Iterator[tuple[int, int, dict[str, Any]]]:
    """Yield ``(start, end, properties)`` for each feature of a GeoJSON file.

    Geometry bytes are skipped without being parsed, keeping memory bounded.
    Adapted from ``community/baseline.py`` (same on-disk format contract).
    """
    with open(path, "rb") as fh:
        buf = fh.read(_CHUNK_SIZE)
        bracket = -1
        while True:
            idx = buf.find(b'"features"')
            if idx != -1:
                bracket = buf.find(b"[", idx + 10)
                if bracket != -1:
                    break
            more = fh.read(_CHUNK_SIZE)
            if not more:
                fail(f"GeoJSON file {path} has no parseable features array")
            buf += more

        chunk = buf[bracket + 1:]
        base = bracket + 1
        depth = 0
        in_string = False
        escape = False
        collecting_token = False
        token_buf = bytearray()
        pending_props = False
        capturing_props = False
        props_buf = bytearray()
        feature_start: int | None = None
        feature_props: dict[str, Any] | None = None
        done = False

        while chunk and not done:
            pos = 0
            for match in _STRUCTURAL_RE.finditer(chunk):
                p = match.start()
                ch = chunk[p]
                if p > pos:
                    if collecting_token:
                        token_buf.extend(chunk[pos:p])
                    if capturing_props:
                        props_buf.extend(chunk[pos:p])
                    if in_string and escape:
                        escape = False
                if in_string:
                    if capturing_props:
                        props_buf.append(ch)
                    if escape:
                        escape = False
                    elif ch == 0x5C:
                        escape = True
                    elif ch == 0x22:
                        in_string = False
                        if collecting_token:
                            collecting_token = False
                            token = bytes(token_buf)
                            token_buf.clear()
                            if depth == 1 and token == b"properties":
                                pending_props = True
                else:
                    if ch == 0x22:
                        if capturing_props:
                            props_buf.append(ch)
                        in_string = True
                        escape = False
                        if depth == 1 and not capturing_props and not pending_props:
                            collecting_token = True
                            token_buf.clear()
                    elif ch == 0x7B:
                        depth += 1
                        if depth == 1:
                            feature_start = base + p
                            feature_props = None
                            pending_props = False
                            collecting_token = False
                            token_buf.clear()
                            capturing_props = False
                            props_buf.clear()
                        elif depth == 2 and pending_props:
                            pending_props = False
                            capturing_props = True
                            props_buf.clear()
                            props_buf.append(ch)
                        elif capturing_props:
                            props_buf.append(ch)
                    elif ch == 0x7D:
                        if capturing_props:
                            props_buf.append(ch)
                        depth -= 1
                        if capturing_props and depth == 1:
                            capturing_props = False
                            raw_props = bytes(props_buf)
                            try:
                                parsed = json.loads(raw_props.decode("utf-8"))
                            except Exception as exc:
                                fail(f"Invalid properties JSON in {path}: {exc}")
                            feature_props = parsed if isinstance(parsed, dict) else {}
                        if depth == 0:
                            end = base + p + 1
                            if feature_start is not None:
                                yield (feature_start, end,
                                       feature_props if isinstance(feature_props, dict) else {})
                                feature_start = None
                        elif depth < 0:
                            done = True
                            break
                    else:
                        if capturing_props:
                            props_buf.append(ch)
                pos = p + 1
            if done:
                break
            if pos < len(chunk):
                if collecting_token:
                    token_buf.extend(chunk[pos:])
                if capturing_props:
                    props_buf.extend(chunk[pos:])
            base += len(chunk)
            chunk = fh.read(_CHUNK_SIZE)


def read_feature(path: str, start: int, end: int) -> dict[str, Any]:
    with open(path, "rb") as fh:
        fh.seek(start)
        raw = fh.read(end - start)
    try:
        obj = json.loads(raw)
    except Exception as exc:
        fail(f"cannot parse feature {start}:{end} in {path}: {exc}")
    if not isinstance(obj, dict):
        fail(f"feature is not an object in {path}")
    return obj


def load_evidence(path: str) -> dict[str, Any]:
    if not os.path.isfile(path):
        fail(f"missing evidence JSON: {path}")
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except Exception as exc:
        fail(f"cannot read evidence JSON {path}: {exc}")
    rows = data.get("rows")
    if not isinstance(rows, list) or len(rows) != 60 or data.get("row_count") != 60:
        fail("evidence must contain exactly 60 rows (15 x 4)")
    by_year: dict[int, list[dict[str, Any]]] = {y: [] for y in ANCHORS}
    for row in rows:
        if not isinstance(row, dict):
            fail("evidence row is not an object")
        year = row.get("anchor_year")
        if year not in by_year:
            fail(f"unexpected evidence anchor_year {year!r}")
        by_year[int(year)].append(row)
    for year in ANCHORS:
        year_rows = sorted(by_year[year], key=lambda r: r.get("row_index_0based", -1))
        if len(year_rows) != 15:
            fail(f"evidence anchor {year} must have 15 rows, got {len(year_rows)}")
        if [r.get("row_index_0based") for r in year_rows] != list(range(15)):
            fail(f"evidence row indexes for {year} are not 0..14")
        if [str(r.get("matched_pkg_year")) for r in year_rows] != EXPECTED_VINTAGES:
            fail(f"evidence matched_pkg_year for {year} is not 2011..2025 in order")
        for i, row in enumerate(year_rows):
            web = row.get("web_8prop") or {}
            src = row.get("source_7col") or {}
            if web.get("unit_id") != TARGET_UNIT_ID or web.get("iso3") != TARGET_ISO3:
                fail(f"evidence web unit_id/iso3 mismatch at {year} idx {i}")
            if web.get("name") != TARGET_NAME or web.get("parent_unit_id") != TARGET_PARENT:
                fail(f"evidence web name/parent mismatch at {year} idx {i}")
            if src.get("unit_id") != TARGET_UNIT_ID or src.get("iso3") != TARGET_ISO3:
                fail(f"evidence source unit_id/iso3 mismatch at {year} idx {i}")
            if not isinstance(web.get("web_geom_sha256"), str) or len(web["web_geom_sha256"]) != 64:
                fail(f"bad evidence web_geom_sha256 at {year} idx {i}")
            cell = row.get("keep_decision", "")
            if year in (2000, 2010):
                if "0 geometry rows" not in str(cell) or row.get("keep_basis", "").find(f"<={year}") < 0:
                    fail(f"unexpected evidence keep decision for {year} idx {i}: {cell!r}")
            elif year == 2020 and not str(cell).startswith("keep idx9"):
                fail(f"unexpected 2020 keep decision: {cell!r}")
            elif year == 2025 and not str(cell).startswith("keep idx14"):
                fail(f"unexpected 2025 keep decision: {cell!r}")
        by_year[year] = year_rows
    summary = data.get("summary") or {}
    minimal = summary.get("minimal_keep_table") or {}
    for year in ANCHORS:
        if (minimal.get(str(year)) or {}).get("before") != 15:
            fail(f"evidence minimal_keep_table[{year}].before != 15")
        if (minimal.get(str(year)) or {}).get("drop") != (15 if year in (2000, 2010) else 14):
            fail(f"evidence minimal_keep_table[{year}].drop mismatch")
    return {"path": path, "raw": data, "rows_by_year": by_year, "summary": summary}


def scan_web_layer(path: str, year: int, ev_rows: list[dict[str, Any]]) -> dict[str, Any]:
    if not os.path.isfile(path):
        fail(f"missing web ADM1 layer: {path}")
    targets: list[dict[str, Any]] = []
    usa: list[dict[str, Any]] = []
    other_pri_iso = 0
    total = 0
    first_start: int | None = None
    last_end: int | None = None
    for start, end, props in iter_feature_metadata(path):
        if first_start is None:
            first_start = start
        last_end = end
        feature_idx = total
        total += 1
        uid = props.get("unit_id")
        if uid == TARGET_UNIT_ID:
            if props.get("iso3") != TARGET_ISO3:
                fail(f"{path}: unit {TARGET_UNIT_ID} has unexpected iso3 {props.get('iso3')!r}")
            item_idx = len(targets)
            if item_idx >= 15:
                fail(f"{path}: more than 15 target PRI rows")
            feat = read_feature(path, start, end)
            fprops = feat.get("properties") if isinstance(feat.get("properties"), dict) else {}
            if fprops != props:
                fail(f"{path}: feature properties mismatch between scanner and JSON")
            expected = ev_rows[item_idx]
            exp_props = expected.get("web_8prop") or {}
            if set(fprops.keys()) != set(WEB_PROPS):
                fail(f"{path}: target properties keys changed: {sorted(fprops.keys())}")
            for key in WEB_PROPS:
                if key == "area_km2":
                    try:
                        got_a = float(fprops[key])
                        exp_a = float(exp_props[key])
                    except Exception:
                        fail(f"{path}: bad area_km2 at target row {item_idx}")
                    if abs(got_a - exp_a) > 1e-9:
                        fail(f"{path}: target row {item_idx} area_km2 mismatch {got_a} != {exp_a}")
                elif fprops.get(key) != exp_props.get(key):
                    fail(f"{path}: target row {item_idx} property {key} mismatch "
                         f"{fprops.get(key)!r} != {exp_props.get(key)!r}")
            geom = feat.get("geometry")
            if not isinstance(geom, dict) or geom.get("type") not in ("Polygon", "MultiPolygon"):
                fail(f"{path}: target row {item_idx} has no polygonal geometry")
            gsha = canonical_geometry_sha256(geom)
            if gsha != exp_props.get("web_geom_sha256"):
                fail(f"{path}: target row {item_idx} geometry sha mismatch")
            targets.append({
                "feature_index": feature_idx,
                "row_index_0based": item_idx,
                "start": start,
                "end": end,
                "props": fprops,
                "geom_sha256": gsha,
                "geometry": geom,
            })
        elif uid == USA_UNIT_ID:
            feat = read_feature(path, start, end)
            fprops = feat.get("properties") if isinstance(feat.get("properties"), dict) else {}
            if fprops != props:
                fail(f"{path}: USA feature properties mismatch between scanner and JSON")
            if fprops.get("iso3") != USA_ISO3 or fprops.get("name") != USA_NAME:
                fail(f"{path}: unexpected USA unit {USA_UNIT_ID} properties")
            geom = feat.get("geometry")
            if not isinstance(geom, dict) or geom.get("type") not in ("Polygon", "MultiPolygon"):
                fail(f"{path}: USA Puerto Rico feature has no polygonal geometry")
            usa.append({
                "feature_index": feature_idx,
                "start": start,
                "end": end,
                "props": fprops,
                "geometry": geom,
            })
        elif props.get("iso3") == TARGET_ISO3:
            other_pri_iso += 1
    if first_start is None or last_end is None:
        fail(f"{path}: no features found")
    if len(targets) != 15:
        fail(f"{path}: expected 15 target PRI rows, found {len(targets)}")
    if len(usa) != 1:
        fail(f"{path}: expected exactly one USA Puerto Rico record {USA_UNIT_ID}, found {len(usa)}")
    if other_pri_iso:
        fail(f"{path}: found {other_pri_iso} other iso3=PRI features; scope conflict")

    # Same-domain completeness / overlap evidence using the reference keep row.
    keep_idx = YEAR_KEEP_INDEX[year]
    ref_idx = 9 if keep_idx is None and year == 2020 else (14 if keep_idx is None and year == 2025 else (keep_idx if keep_idx is not None else 0))
    from shapely.geometry import shape
    from shapely import make_valid

    def _shape(geom):
        obj = shape(geom)
        if not obj.is_valid:
            obj = make_valid(obj)
        return obj

    usa_geom = _shape(usa[0]["geometry"])
    pri_geom = _shape(targets[ref_idx]["geometry"])
    if usa_geom.is_empty or pri_geom.is_empty or usa_geom.area <= 0 or pri_geom.area <= 0:
        fail(f"{path}: empty USA or PRI geometry cannot prove same-domain coverage")
    inter = pri_geom.intersection(usa_geom).area
    overlap_of_pri = inter / pri_geom.area if pri_geom.area else 0.0
    if overlap_of_pri < 0.98:
        fail(f"{path}: USA Puerto Rico record does not cover PRI geometry "
             f"(overlap/pri={overlap_of_pri:.6f}); refusing display dedup policy")
    return {
        "path": path,
        "year": year,
        "total_features": total,
        "first_start": first_start,
        "last_end": last_end,
        "targets": targets,
        "usa": usa[0],
        "usa_overlap_of_pri": round(float(overlap_of_pri), 6),
        "usa_area_deg2": round(float(usa_geom.area), 8),
        "pri_ref_area_deg2": round(float(pri_geom.area), 8),
        "file_size": os.path.getsize(path),
        "sha256": sha256_file(path),
    }


def copy_range(src_fh, dst_fh, start: int, end: int) -> None:
    src_fh.seek(start)
    remaining = end - start
    while remaining > 0:
        chunk = src_fh.read(min(1 << 20, remaining))
        if not chunk:
            fail("unexpected EOF while copying feature slice")
        dst_fh.write(chunk)
        remaining -= len(chunk)


def write_filtered_geojson(src: str, dst: str, scan: dict[str, Any],
                           keep_target_rows: set[int], force: bool) -> dict[str, Any]:
    if os.path.exists(dst) and not force:
        fail(f"output already exists (use --force): {dst}")
    os.makedirs(os.path.dirname(dst) or ".", exist_ok=True)
    target_by_span = {(t["start"], t["end"]): t["row_index_0based"]
                      for t in scan["targets"]}
    removed_targets: list[int] = []
    kept_targets: list[int] = []
    kept_features = 0
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(dst) or ".", prefix=".adm1-web-", suffix=".tmp")
    os.close(fd)
    try:
        with open(src, "rb") as sfh, open(tmp, "wb") as dfh:
            copy_range(sfh, dfh, 0, scan["first_start"])
            wrote_any = False
            for start, end, _props in iter_feature_metadata(src):
                tidx = target_by_span.get((start, end))
                if tidx is not None:
                    if tidx not in keep_target_rows:
                        removed_targets.append(tidx)
                        continue
                    kept_targets.append(tidx)
                if wrote_any:
                    dfh.write(b",")
                copy_range(sfh, dfh, start, end)
                wrote_any = True
                kept_features += 1
            src_size = os.path.getsize(src)
            copy_range(sfh, dfh, scan["last_end"], src_size)
        os.replace(tmp, dst)
        tmp = None
    finally:
        if tmp and os.path.exists(tmp):
            os.remove(tmp)
    expected_removed = [t["row_index_0based"] for t in scan["targets"]
                        if t["row_index_0based"] not in keep_target_rows]
    if sorted(removed_targets) != sorted(expected_removed):
        fail(f"{dst}: removed target rows mismatch {removed_targets} != {expected_removed}")
    return {
        "path": dst,
        "bytes": os.path.getsize(dst),
        "sha256": sha256_file(dst),
        "feature_count": kept_features,
        "removed_target_rows": removed_targets,
        "kept_target_rows": kept_targets,
    }


def _spans_equal(fa, sa: int, ea: int, fb, sb: int, eb: int) -> bool:
    if ea - sa != eb - sb:
        return False
    fa.seek(sa)
    fb.seek(sb)
    remaining = ea - sa
    while remaining > 0:
        n = min(1 << 20, remaining)
        ca = fa.read(n)
        cb = fb.read(n)
        if ca != cb:
            return False
        remaining -= n
    return True


def verify_geojson_output(src: str, dst: str, scan: dict[str, Any],
                          keep_target_rows: set[int]) -> dict[str, Any]:
    target_by_span = {(t["start"], t["end"]): t["row_index_0based"]
                      for t in scan["targets"]}
    dropped_spans = set()
    for t in scan["targets"]:
        if t["row_index_0based"] not in keep_target_rows:
            dropped_spans.add((t["start"], t["end"]))
    expected_count = scan["total_features"] - len(dropped_spans)
    actual_count = 0
    target_out = 0
    usa_out = 0
    with open(src, "rb") as sfh, open(dst, "rb") as dfh:
        out_iter = iter(iter_feature_metadata(dst))
        for s_start, s_end, s_props in iter_feature_metadata(src):
            if (s_start, s_end) in dropped_spans:
                continue
            try:
                o_start, o_end, o_props = next(out_iter)
            except StopIteration:
                fail(f"{dst}: output ended before all kept features were written")
            if o_props != s_props:
                fail(f"{dst}: properties changed for a kept feature")
            if not _spans_equal(sfh, s_start, s_end, dfh, o_start, o_end):
                fail(f"{dst}: raw feature bytes changed for a kept feature")
            uid = o_props.get("unit_id")
            if uid == TARGET_UNIT_ID:
                target_out += 1
            if uid == USA_UNIT_ID:
                usa_out += 1
            actual_count += 1
        if next(out_iter, None) is not None:
            fail(f"{dst}: extra features at end of output")
    if actual_count != expected_count:
        fail(f"{dst}: feature count {actual_count} != expected {expected_count}")
    if usa_out != 1:
        fail(f"{dst}: USA Puerto Rico record altered (found {usa_out})")
    if target_out != len(keep_target_rows):
        fail(f"{dst}: kept target rows {target_out} != expected {len(keep_target_rows)}")
    return {
        "feature_count": actual_count,
        "usa_puerto_rico_preserved": 1,
        "pri_target_rows_kept": target_out,
        "all_other_features_byte_identical": True,
    }


def _pmtiles_helpers():
    try:
        import mapbox_vector_tile
        from pmtiles.reader import MemorySource, all_tiles
        from pmtiles.tile import (Compression, deserialize_header,
                                  zxy_to_tileid)
        from pmtiles.writer import Writer
    except Exception as exc:
        fail(f"PMTiles correction requires pmtiles/mapbox_vector_tile: {exc}")
    def source(path):
        with open(path, 'rb') as fh:
            return MemorySource(fh.read())
    return mapbox_vector_tile, source, all_tiles, Compression, deserialize_header, zxy_to_tileid, Writer


def _decode_tile(raw: bytes, gz: bool):
    if gz:
        try:
            raw = gzip.decompress(raw)
        except Exception as exc:
            fail(f"cannot gunzip MVT tile: {exc}")
    try:
        return mapbox_vector_tile_decode(raw)
    except Exception as exc:
        fail(f"cannot decode MVT tile: {exc}")


def mapbox_vector_tile_decode(raw: bytes):
    import mapbox_vector_tile
    return mapbox_vector_tile.decode(raw, default_options={"y_coord_down": False})


def mapbox_vector_tile_encode(layers: list[dict[str, Any]], extent: int) -> bytes:
    import mapbox_vector_tile
    return mapbox_vector_tile.encode(
        layers,
        default_options={"y_coord_down": False, "extents": extent,
                         "check_winding_order": False})


def inspect_pmtiles(src: str) -> dict[str, Any]:
    (mvt, source, all_tiles, Compression, deserialize_header,
     zxy_to_tileid, Writer) = _pmtiles_helpers()
    if not os.path.isfile(src):
        fail(f"missing PMTiles source: {src}")
    get_bytes = source(src)
    header = deserialize_header(get_bytes(0, 127))
    gz = header.get("tile_compression") == Compression.GZIP
    if header.get("tile_type") is None or header.get("tile_type").name != "MVT":
        fail(f"{src}: not an MVT PMTiles archive")
    from pmtiles.reader import Reader
    rd = Reader(get_bytes)
    metadata = rd.metadata()
    tiles: list[dict[str, Any]] = []
    seen: set[int] = set()
    pri_tiles: set[tuple[int, int, int]] = set()
    usa_tiles: set[tuple[int, int, int]] = set()
    pri_occ = 0
    usa_occ = 0
    total_occ = 0
    for zxy, data in all_tiles(get_bytes):
        z, x, y = zxy
        tile_id = zxy_to_tileid(z, x, y)
        if tile_id in seen:
            fail(f"{src}: duplicate tile id {tile_id}")
        seen.add(tile_id)
        decoded = _decode_tile(data, gz)
        n_pri = n_usa = 0
        for lname, layer in decoded.items():
            for feat in layer.get("features", []):
                props = feat.get("properties") or {}
                total_occ += 1
                if props.get("unit_id") == TARGET_UNIT_ID:
                    if props.get("iso3") != TARGET_ISO3:
                        fail(f"{src}: target unit in tile {zxy} has non-PRI iso3")
                    n_pri += 1
                elif props.get("unit_id") == USA_UNIT_ID:
                    if props.get("iso3") != USA_ISO3 or props.get("name") != USA_NAME:
                        fail(f"{src}: unexpected USA unit in tile {zxy}")
                    n_usa += 1
        if n_pri:
            pri_tiles.add(zxy)
            pri_occ += n_pri
            if n_pri != 15:
                fail(f"{src}: tile {zxy} has {n_pri} PRI occurrences, expected 15")
        if n_usa:
            usa_tiles.add(zxy)
            usa_occ += n_usa
        tiles.append({
            "zxy": zxy,
            "tile_id": tile_id,
            "data": data,
            "pri_count": n_pri,
            "usa_count": n_usa,
            "feature_count": sum(len(v.get("features", [])) for v in decoded.values()),
        })
    if not pri_tiles:
        fail(f"{src}: no target PRI features found in PMTiles")
    if usa_tiles != pri_tiles:
        fail(f"{src}: USA Puerto Rico tiles {sorted(usa_tiles)} != PRI tiles {sorted(pri_tiles)}; "
             "cannot prove complete same-tile coverage")
    meta_json = metadata.get("json")
    if isinstance(meta_json, str):
        try:
            mj = json.loads(meta_json)
        except Exception as exc:
            fail(f"{src}: invalid metadata json: {exc}")
    else:
        mj = meta_json
    old_count = None
    try:
        old_count = int(mj["tilestats"]["layers"][0]["count"])
    except Exception:
        pass
    if old_count is None or old_count < 15:
        fail(f"{src}: metadata tilestats layer count missing/invalid")
    return {
        "path": src,
        "bytes": os.path.getsize(src),
        "sha256": sha256_file(src),
        "header": dict(header),
        "metadata": metadata,
        "metadata_layer_count": old_count,
        "tiles": tiles,
        "addressed_tiles": len(tiles),
        "total_feature_occurrences": total_occ,
        "pri_occurrences": pri_occ,
        "pri_tiles": sorted(pri_tiles),
        "pri_tile_count": len(pri_tiles),
        "pri_per_tile": 15,
        "usa_occurrences": usa_occ,
        "usa_tiles": sorted(usa_tiles),
        "usa_tile_count": len(usa_tiles),
        "compressed": gz,
    }


def write_corrected_pmtiles(src: str, dst: str, info: dict[str, Any],
                            force: bool) -> dict[str, Any]:
    (mvt, source, all_tiles, Compression, deserialize_header,
     zxy_to_tileid, Writer) = _pmtiles_helpers()
    if os.path.exists(dst) and not force:
        fail(f"output already exists (use --force): {dst}")
    os.makedirs(os.path.dirname(dst) or ".", exist_ok=True)
    metadata = copy.deepcopy(info["metadata"])
    try:
        mj = json.loads(metadata["json"]) if isinstance(metadata.get("json"), str) else metadata["json"]
        mj["tilestats"]["layers"][0]["count"] = int(info["metadata_layer_count"]) - 15
        metadata["json"] = json.dumps(mj, ensure_ascii=False, indent=2)
    except Exception as exc:
        fail(f"cannot update PMTiles metadata: {exc}")
    header = copy.deepcopy(info["header"])
    affected = set(info["pri_tiles"])
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(dst) or ".", prefix=".adm1-pmtiles-", suffix=".tmp")
    os.close(fd)
    rewritten_tiles = 0
    try:
        with open(tmp, "wb") as out_fh:
            writer = Writer(out_fh)
            for tile in sorted(info["tiles"], key=lambda t: t["tile_id"]):
                zxy = tile["zxy"]
                data = tile["data"]
                if zxy in affected:
                    decoded = _decode_tile(data, info["compressed"])
                    layers = []
                    extent = None
                    for lname, layer in decoded.items():
                        extent = int(layer.get("extent", 4096))
                        if extent != 4096:
                            fail(f"{src}: unsupported MVT extent {extent} in tile {zxy}")
                        feats = []
                        for feat in layer.get("features", []):
                            props = feat.get("properties") or {}
                            if props.get("unit_id") == TARGET_UNIT_ID:
                                if props.get("iso3") != TARGET_ISO3:
                                    fail(f"{src}: target unit in tile {zxy} has non-PRI iso3")
                                continue
                            feats.append(feat)
                        layers.append({"name": lname, "features": feats})
                    if extent is None:
                        extent = 4096
                    enc = mapbox_vector_tile_encode(layers, extent)
                    data = gzip.compress(enc, mtime=0)
                    rewritten_tiles += 1
                writer.write_tile(tile["tile_id"], data)
            writer.finalize(header, metadata)
        os.replace(tmp, dst)
        tmp = None
    finally:
        if tmp and os.path.exists(tmp):
            os.remove(tmp)
    size = os.path.getsize(dst)
    if size >= PMTILES_MAX_BYTES:
        # Keep the file but make the policy violation explicit.
        fail(f"{dst}: corrected PMTiles size {size} bytes is not <25MB local-build limit")
    return {
        "path": dst,
        "bytes": size,
        "sha256": sha256_file(dst),
        "rewritten_tiles": rewritten_tiles,
        "unchanged_tiles": len(info["tiles"]) - rewritten_tiles,
    }


def verify_corrected_pmtiles(src: str, dst: str, info: dict[str, Any]) -> dict[str, Any]:
    (mvt, source, all_tiles, Compression, deserialize_header,
     zxy_to_tileid, Writer) = _pmtiles_helpers()
    from pmtiles.reader import Reader
    gs = source(src)
    gd = source(dst)
    hs = deserialize_header(gs(0, 127))
    hd = deserialize_header(gd(0, 127))
    rd = Reader(gd)
    meta_d = rd.metadata()
    gz_out = hd.get("tile_compression") == Compression.GZIP
    gz_src = hs.get("tile_compression") == Compression.GZIP
    src_tiles = {}
    for zxy, data in all_tiles(gs):
        src_tiles[zxy] = data
    out_tiles = {}
    for zxy, data in all_tiles(gd):
        if zxy in out_tiles:
            fail(f"{dst}: duplicate tile {zxy}")
        out_tiles[zxy] = data
    if set(src_tiles) != set(out_tiles):
        fail(f"{dst}: tile address set changed")
    affected = set(info["pri_tiles"])
    pri_out = 0
    usa_out = 0
    usa_tile_set = set()
    unchanged_bytes = 0
    changed = 0
    for zxy in sorted(src_tiles):
        sdata = src_tiles[zxy]
        odata = out_tiles[zxy]
        if zxy not in affected:
            if sdata != odata:
                fail(f"{dst}: unaffected tile {zxy} bytes changed")
            unchanged_bytes += 1
            continue
        changed += 1
        sdec = _decode_tile(sdata, gz_src)
        odec = _decode_tile(odata, gz_out)
        if set(sdec) != set(odec):
            fail(f"{dst}: layer set changed in tile {zxy}")
        for lname in sdec:
            sfeats = sdec[lname].get("features", [])
            ofeats = odec[lname].get("features", [])
            s_other = [f for f in sfeats if (f.get("properties") or {}).get("unit_id") != TARGET_UNIT_ID]
            o_other = [f for f in ofeats if (f.get("properties") or {}).get("unit_id") != TARGET_UNIT_ID]
            if len(s_other) != len(o_other):
                fail(f"{dst}: non-PRI feature count changed in tile {zxy}")
            for a, b in zip(s_other, o_other):
                if a.get("properties") != b.get("properties") or a.get("geometry") != b.get("geometry"):
                    fail(f"{dst}: non-PRI feature changed in tile {zxy}")
            for f in ofeats:
                props = f.get("properties") or {}
                if props.get("unit_id") == TARGET_UNIT_ID:
                    pri_out += 1
                elif props.get("unit_id") == USA_UNIT_ID:
                    usa_out += 1
                    usa_tile_set.add(zxy)
    if pri_out != 0:
        fail(f"{dst}: PRI rows still present in corrected PMTiles ({pri_out})")
    if usa_out != info["usa_occurrences"] or usa_tile_set != set(info["usa_tiles"]):
        fail(f"{dst}: USA Puerto Rico integrity changed")
    try:
        mj = json.loads(meta_d["json"]) if isinstance(meta_d.get("json"), str) else meta_d["json"]
        count = int(mj["tilestats"]["layers"][0]["count"])
    except Exception as exc:
        fail(f"{dst}: metadata count unreadable after correction: {exc}")
    if count != info["metadata_layer_count"] - 15:
        fail(f"{dst}: metadata count {count} != expected {info['metadata_layer_count'] - 15}")
    return {
        "tile_count": len(out_tiles),
        "rewritten_tiles": changed,
        "unchanged_tiles_byte_identical": unchanged_bytes,
        "pri_occurrences_remaining": pri_out,
        "usa_occurrences_preserved": usa_out,
        "usa_tiles_preserved": len(usa_tile_set),
        "metadata_count": count,
        "all_other_tiles_byte_identical": True,
        "all_non_pri_features_semantically_identical": True,
    }


def make_public_missing_info(evidence: dict[str, Any], scans: dict[int, dict[str, Any]],
                             policy_info: dict[str, Any]) -> dict[str, Any]:
    rows_by_year = evidence["rows_by_year"]
    missing = []
    for year in ANCHORS:
        if YEAR_KEEP_INDEX[year] is None:
            missing.append({
                "iso3": TARGET_ISO3,
                "unit_id": TARGET_UNIT_ID,
                "name": TARGET_NAME,
                "level": "ADM1",
                "year": year,
                "status": "time_uncertain_missing",
                "geometry_rows": 0,
                "time_correction_slot": 1,
                "reason": f"no PRI snapshot <= {year}; the 15 source rows were 2011-2025 annual snapshots",
                "basis_rows": len(rows_by_year[year]),
            })
    time_per_year = {}
    display_per_year = {}
    for year in ANCHORS:
        scan = scans[year]
        keep_idx = YEAR_KEEP_INDEX[year]
        if keep_idx is None:
            time_spec = {
                "kept_geometry_rows": 0,
                "dropped_rows": 15,
                "time_uncertain_missing_slot": 1,
                "kept_row_index_0based": None,
                "kept_src_vintage": None,
                "basis": f"no PRI snapshot <= {year}",
            }
        else:
            row = rows_by_year[year][keep_idx]
            time_spec = {
                "kept_geometry_rows": 1,
                "dropped_rows": 14,
                "time_uncertain_missing_slot": 0,
                "kept_row_index_0based": keep_idx,
                "kept_matched_pkg_year": row.get("matched_pkg_year"),
                "kept_area_km2": (row.get("web_8prop") or {}).get("area_km2"),
                "kept_geom_sha256": (row.get("web_8prop") or {}).get("web_geom_sha256"),
                "basis": f"PRI snapshot_year={year}",
            }
        display_spec = {
            "usa_same_domain_present": True,
            "usa_unit_id": USA_UNIT_ID,
            "usa_iso3": USA_ISO3,
            "usa_complete_record_verified": True,
            "usa_overlap_of_pri": scan["usa_overlap_of_pri"],
            "pri_synthetic_kept_rows": 0,
            "pri_synthetic_suppressed_rows": 15,
            "double_count_avoided": True,
            "time_correction_kept_rows": time_spec["kept_geometry_rows"],
            "basis": "same-level complete USA Puerto Rico record exists; do not stack synthetic PRI in default display",
        }
        time_per_year[year] = time_spec
        display_per_year[year] = display_spec
    return {
        "version": "v1.1",
        "scope": "global_adm1_web_derived",
        "generator": "scripts/site_data/correct_global_web_adm1.py",
        "target": {
            "unit_id": TARGET_UNIT_ID,
            "iso3": TARGET_ISO3,
            "name": TARGET_NAME,
            "level": "ADM1",
            "parent_unit_id": TARGET_PARENT,
        },
        "public_missing_info": missing,
        "time_correction": {
            "kept_rows_pattern": [time_per_year[y]["kept_geometry_rows"] for y in ANCHORS],
            "per_year": {str(y): time_per_year[y] for y in ANCHORS},
            "feature_counts_after": [scans[y]["total_features"] - time_per_year[y]["dropped_rows"] for y in ANCHORS],
        },
        "display_dedup": {
            "policy": "default visible global display consistent with community baseline; remove synthetic PRI when complete same-level USA record exists",
            "kept_rows_pattern": [0, 0, 0, 0],
            "per_year": {str(y): display_per_year[y] for y in ANCHORS},
            "feature_counts_after": [scans[y]["total_features"] - 15 for y in ANCHORS],
        },
        "same_domain_usa": {
            "unit_id": USA_UNIT_ID,
            "iso3": USA_ISO3,
            "name": USA_NAME,
            "present_years": list(ANCHORS),
            "complete_geometry_verified": True,
            "per_year": {
                str(y): {
                    "present_count": 1,
                    "area_deg2": scans[y]["usa_area_deg2"],
                    "overlap_of_pri": scans[y]["usa_overlap_of_pri"],
                    "feature_index": scans[y]["usa"]["feature_index"],
                } for y in ANCHORS
            },
        },
        "pmtiles_note": policy_info.get("pmtiles_note"),
    }


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        description="Generate corrected global ADM1 web GeoJSON and local 2025 PMTiles for the PRI erratum.")
    p.add_argument("--web-dir", required=True, help="read-only dir containing global_adm1_<year>.geojson")
    p.add_argument("--evidence", required=True, help="published PRI ADM1 row evidence JSON")
    p.add_argument("--out-root", required=True, help="writable fresh output root")
    p.add_argument("--pmtiles-src", default=None, help="optional local adm1_2025.pmtiles source (read-only)")
    p.add_argument("--skip-pmtiles", action="store_true", help="do not write corrected PMTiles")
    p.add_argument("--dry-run", action="store_true", help="validate and print plan only; write nothing")
    p.add_argument("--force", action="store_true", help="allow replacing existing files under --out-root")
    p.add_argument("--report", default=None, help="default: <out-root>/report.json")
    return p


def main(argv=None) -> int:
    args = build_parser().parse_args(argv)
    try:
        web_dir = norm(args.web_dir)
        evidence_path = norm(args.evidence)
        out_root = norm(args.out_root)
        if not os.path.isdir(web_dir):
            fail(f"missing web dir: {web_dir}")
        if is_within(web_dir, out_root):
            fail("refusing to write output inside the read-only web source dir")
        if same_path(out_root, web_dir):
            fail("out-root must differ from web-dir")
        if os.path.exists(out_root) and not os.path.isdir(out_root):
            fail(f"out-root exists and is not a directory: {out_root}")

        evidence = load_evidence(evidence_path)
        scans: dict[int, dict[str, Any]] = {}
        for year in ANCHORS:
            p = os.path.join(web_dir, f"global_adm1_{year}.geojson")
            scans[year] = scan_web_layer(p, year, evidence["rows_by_year"][year])

        pm_info = None
        pmtiles_src = norm(args.pmtiles_src) if args.pmtiles_src else None
        if pmtiles_src and not args.skip_pmtiles:
            if is_within(os.path.dirname(pmtiles_src), out_root):
                fail("refusing to write output inside the PMTiles source directory")
            pm_info = inspect_pmtiles(pmtiles_src)

        plan = {
            "correction": "v1.1-global-adm1-web-pri",
            "dry_run": bool(args.dry_run),
            "source": {
                "web_dir": web_dir,
                "evidence": evidence_path,
                "pmtiles_src": pmtiles_src,
            },
            "format": {
                "web": "single-line GeoJSON FeatureCollection; features raw JSON; 8 properties; no year/source columns",
                "sizes_before": {str(y): scans[y]["file_size"] for y in ANCHORS},
            },
            "source_features_before": {str(y): scans[y]["total_features"] for y in ANCHORS},
            "time_correction": {
                "kept_rows_pattern": [0 if YEAR_KEEP_INDEX[y] is None else 1 for y in ANCHORS],
                "kept_row_index_0based": {str(y): YEAR_KEEP_INDEX[y] for y in ANCHORS},
                "dropped_rows_per_year": [15 if YEAR_KEEP_INDEX[y] is None else 14 for y in ANCHORS],
                "feature_counts_after": [
                    scans[y]["total_features"] - (15 if YEAR_KEEP_INDEX[y] is None else 14)
                    for y in ANCHORS
                ],
            },
            "display_dedup": {
                "policy": "remove synthetic PRI from default visible display because complete same-level USA record exists each year",
                "kept_rows_pattern": [0, 0, 0, 0],
                "feature_counts_after": [scans[y]["total_features"] - 15 for y in ANCHORS],
                "usa_puerto_rico_preserved": True,
                "usa_overlap_of_pri": {str(y): scans[y]["usa_overlap_of_pri"] for y in ANCHORS},
            },
            "pmtiles": None,
        }
        if pm_info:
            plan["pmtiles"] = {
                "source": pmtiles_src,
                "source_bytes": pm_info["bytes"],
                "source_under_25mb": pm_info["bytes"] < PMTILES_MAX_BYTES,
                "addressed_tiles": pm_info["addressed_tiles"],
                "pri_occurrences": pm_info["pri_occurrences"],
                "pri_tile_count": pm_info["pri_tile_count"],
                "usa_occurrences": pm_info["usa_occurrences"],
                "usa_tile_count": pm_info["usa_tile_count"],
                "pri_tiles_equal_usa_tiles": pm_info["pri_tiles"] == pm_info["usa_tiles"],
                "metadata_layer_count_before": pm_info["metadata_layer_count"],
                "metadata_layer_count_after": pm_info["metadata_layer_count"] - 15,
            }
        if args.dry_run:
            print(json.dumps(plan, ensure_ascii=False, indent=2))
            return 0

        # Preflight all outputs before creating anything.
        out_paths = {
            "web_dir": os.path.join(out_root, "web"),
            "time_dir": os.path.join(out_root, "web_time_corrected"),
            "pmtiles": os.path.join(out_root, "pmtiles", "map", "adm1_2025.pmtiles"),
            "report": norm(args.report) if args.report else os.path.join(out_root, "report.json"),
        }
        if os.path.exists(out_root) and not args.force:
            for key in ("web_dir", "time_dir", "pmtiles", "report"):
                if os.path.exists(out_paths[key]):
                    fail(f"output already exists (use --force): {out_paths[key]}")
        os.makedirs(out_root, exist_ok=True)

        t0 = time.time()
        outputs: dict[str, Any] = {}
        time_records: dict[str, Any] = {}
        display_records: dict[str, Any] = {}
        for year in ANCHORS:
            src = scans[year]["path"]
            keep_time = set() if YEAR_KEEP_INDEX[year] is None else {YEAR_KEEP_INDEX[year]}
            dst_time = os.path.join(out_paths["time_dir"], f"global_adm1_{year}.geojson")
            res_t = write_filtered_geojson(src, dst_time, scans[year], keep_time, args.force)
            ver_t = verify_geojson_output(src, dst_time, scans[year], keep_time)
            time_records[str(year)] = {**res_t, "verification": ver_t}

            keep_display: set[int] = set()  # same-domain USA complete -> no synthetic PRI stacking
            dst_display = os.path.join(out_paths["web_dir"], f"global_adm1_{year}.geojson")
            res_d = write_filtered_geojson(src, dst_display, scans[year], keep_display, args.force)
            ver_d = verify_geojson_output(src, dst_display, scans[year], keep_display)
            display_records[str(year)] = {**res_d, "verification": ver_d}

        policy_info = {"pmtiles_note": None}
        if pm_info:
            pm_res = write_corrected_pmtiles(pmtiles_src, out_paths["pmtiles"], pm_info, args.force)
            pm_ver = verify_corrected_pmtiles(pmtiles_src, out_paths["pmtiles"], pm_info)
            policy_info["pmtiles_note"] = (
                "default-display dedup applied to 2025 local PMTiles: synthetic PRI rows removed; USA record preserved")
            outputs["pmtiles"] = {**pm_res, "verification": pm_ver}

        public_info = make_public_missing_info(evidence, scans, policy_info)
        for directory in (out_paths["web_dir"], out_paths["time_dir"]):
            p = os.path.join(directory, "global_adm1_pri_missing_info.json")
            with open(p, "w", encoding="utf-8", newline="\n") as fh:
                json.dump(public_info, fh, ensure_ascii=False, indent=2)
                fh.write("\n")

        report = {
            "correction": "v1.1-global-adm1-web-pri",
            "generated_by": "scripts/site_data/correct_global_web_adm1.py",
            "source": {
                "web_dir": web_dir,
                "evidence": evidence_path,
                "evidence_summary": evidence["summary"],
                "pmtiles_src": pmtiles_src,
            },
            "source_files": {
                str(year): {
                    "path": scans[year]["path"],
                    "bytes": scans[year]["file_size"],
                    "sha256": scans[year]["sha256"],
                    "feature_count": scans[year]["total_features"],
                    "target_rows": len(scans[year]["targets"]),
                    "usa_puerto_rico_present": 1,
                    "usa_feature_index": scans[year]["usa"]["feature_index"],
                    "usa_area_deg2": scans[year]["usa_area_deg2"],
                    "usa_overlap_of_pri": scans[year]["usa_overlap_of_pri"],
                } for year in ANCHORS
            },
            "public_missing_info": public_info,
            "outputs": {
                "default_display_web_dir": out_paths["web_dir"],
                "time_corrected_web_dir": out_paths["time_dir"],
                "pmtiles_2025": out_paths["pmtiles"] if pm_info else None,
                "time_corrected": time_records,
                "default_display": display_records,
                "pmtiles": outputs.get("pmtiles"),
            },
            "counts": {
                "time_correction_kept_pattern": [0, 0, 1, 1],
                "display_dedup_kept_pattern": [0, 0, 0, 0],
                "time_corrected_feature_counts": [time_records[str(y)]["feature_count"] for y in ANCHORS],
                "default_display_feature_counts": [display_records[str(y)]["feature_count"] for y in ANCHORS],
                "source_feature_counts": [scans[y]["total_features"] for y in ANCHORS],
                "delta_features_display": [-15, -15, -15, -15],
            },
            "elapsed_seconds": round(time.time() - t0, 2),
        }
        report_path = out_paths["report"]
        os.makedirs(os.path.dirname(report_path) or ".", exist_ok=True)
        tmp_report = report_path + ".tmp"
        with open(tmp_report, "w", encoding="utf-8", newline="\n") as fh:
            json.dump(report, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
        os.replace(tmp_report, report_path)
        print(json.dumps({
            "ok": True,
            "report": report_path,
            "default_display_web_dir": out_paths["web_dir"],
            "time_corrected_web_dir": out_paths["time_dir"],
            "pmtiles_2025": out_paths["pmtiles"] if pm_info else None,
            "counts": report["counts"],
            "pmtiles": outputs.get("pmtiles"),
        }, ensure_ascii=False, indent=2))
        return 0
    except (CorrectionError, FileNotFoundError, OSError, ValueError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    except Exception as exc:  # noqa: BLE001
        print(f"ERROR: unexpected failure: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 3


if __name__ == "__main__":
    raise SystemExit(main())
