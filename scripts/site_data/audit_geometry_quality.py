#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Read-only geometry quality audit for the published GTAmap v1.1 country ZIPs.

This is a census scanner for every geometry-bearing Parquet member in every
country package under <data-root>/countries/*.zip.  It does NOT modify the
published packages or any source data.

What is measured
----------------
For each (ISO3, level, snapshot_year) all rows are read through a streaming
BoundedSliceReader (the published Parquet members are ZIP_STORED, so a raw
byte range is a Parquet member byte range):

* WKB completeness / structure without constructing GEOS objects for every
  ring: null geometry, empty geometry, truncated/trailing WKB, invalid rings
  (too few points, not closed, zero shoelace area), invalid collection child
  types, unsupported WKB types, non-finite coordinates, longitude/latitude
  range, suspicious bbox (out of range, degenerate area bbox, >180 deg
  longitude / >90 deg latitude span, antimeridian span, Null-Island bbox).
* Collection structure is checked for every nesting level:
    - MultiPoint/MultiLineString/MultiPolygon children must match the parent
      member type; any mismatch sets ``invalid_collection`` with reason
      ``collection_wrong_child_type``.
    - WKB legality is kept distinct from the Shapefile/polygon-area contract.
      A pure-polygon GeometryCollection (only Polygon/MultiPolygon, or nested
      GeometryCollection made only of those) is valid WKB and contributes
      area; it is NOT flagged as ``invalid_collection``.  It is still counted
      as a top-level GeometryCollection that needs conversion (lossless
      polygon extraction) before Shapefile/polygon-only consumers:
      ``geometry_collection_conversion_required_count``.
    - A mixed GeometryCollection (any Point/LineString/MultiPoint/
      MultiLineString descendant, including inside nested GeometryCollections)
      is syntactically legal WKB but violates this audit's polygon-area
      contract and cannot be converted to Shapefile polygons without dropping
      parts; it sets ``invalid_collection`` with reason
      ``collection_non_polygon_child``.
    - Top-level type identity is never replaced by nested child types:
      ``geometry_types_observed`` lists the top-level WKB types and
      ``geometry_type_counts`` gives their readable top-level counts
      (``Type=count;...``); pure/mixed GeometryCollection counts are reported
      separately.
* CRS metadata: GeoParquet ``geo`` metadata and geometry-column CRS, WGS 84 /
  EPSG:4326 check, and missing GeoArrow extension metadata / geometry_types.
* These are two deliberately separate measurements:
    1. Row-by-row structural WKB scan: every read row is parsed by this
       module (``wkb_scan_complete=1`` and ``wkb_scan_scope=
       all_rows_structural_wkb`` only when all rows in the output row were
       parsed; no GEOS object is required).
    2. GEOS ``is_valid``: only non-empty, structurally valid geometries below
       both the vertex and byte budgets are checked.  ``geos_eligible_count``
       is the post-structural candidate count; ``geos_unmeasured_count`` is
       the eligible-but-missing count (budget-skipped + GEOS errors);
       ``geos_check_complete`` is 1 only when read status is ok and that
       missing count is 0.  Giant geometries are explicitly counted, listed by
       unit_id, and marked skipped so a partial/budgeted GEOS pass is never
       reported as a full GEOS validity pass.

The CSV keeps the historical v1 row identity and all legacy columns in their
legacy order (``iso3, level, year, parquet_member`` and the historical
manifest reconciliation fields), then appends explicitly named scope/missing
columns: ``geos_byte_budget, geos_eligible_count, geos_unmeasured_count,
geos_check_complete, wkb_scan_scope, manifest_member_present,
geometry_type_counts, geometry_collection_count,
geometry_collection_pure_polygon_count, geometry_collection_mixed_count,
geometry_collection_conversion_required_count``.
It carries public, reusable counts plus limited anomaly unit_id lists/samples.
Full per-unit evidence (row_index, name/code, geometry_type, bbox, GEOS reason)
is streamed to a JSONL under the caller-supplied temporary directory, never
next to the published packages.

Run isolated, single worker (example; all paths are caller-supplied):
  python -I -B -X utf8 audit_geometry_quality.py \
    --data-root /path/to/published/data \
    --output /path/to/site/open-data/v1.1-geometry-quality.csv \
    --temp-dir /path/to/tmp/geometry-audit --resume

Memory is bounded and checked after every batch.  The process refuses to
continue heavy work at --mem-hard-mib (default 3072 MiB, deliberately below
the 4 GiB emergency threshold) and never writes inside --data-root.
"""
from __future__ import annotations

import argparse
import csv
import gc
import hashlib
import io
import json
import math
import os
import re
import sqlite3
import struct
import sys
import tempfile
import time
import zipfile
from collections import OrderedDict
from pathlib import Path

# Keep native libraries single-threaded and avoid any C: temp writes before
# parsers/libraries are imported.  The actual temp dir is reconfirmed in main.
for _k in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS",
           "NUMEXPR_NUM_THREADS", "ARROW_NUM_THREADS"):
    os.environ.setdefault(_k, "1")
os.environ.setdefault("GDAL_CACHEMAX", "256")

SCRIPT_VERSION = "t06-geometry-audit-1.1.0"
AUDIT_VERSION = 2
REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUTPUT = REPO_ROOT / "open-data" / "v1.1-geometry-quality.csv"
DEFAULT_TEMP = REPO_ROOT.parent / "tmp" / "geometry-audit"
DEFAULT_COVERAGE = REPO_ROOT / "open-data" / "v1.1-country-year-coverage.csv"

LEVELS = ("adm0", "adm1", "adm2", "adm3")
LEVEL_RANK = {l: i for i, l in enumerate(LEVELS)}
LEVEL_RE = re.compile(r"^([A-Z0-9]{3})_(adm\d)_timeseries\.parquet$", re.IGNORECASE)
GEOM_NAMES = {1: "Point", 2: "LineString", 3: "Polygon",
              4: "MultiPoint", 5: "MultiLineString", 6: "MultiPolygon",
              7: "GeometryCollection"}
RANGE_LON = 180.0
RANGE_LAT = 90.0
RANGE_EPS = 1e-7
AREA_CHUNK = 1_000_000
MAX_EVIDENCE_ID_IDS = 50
MAX_SAMPLE_ITEMS = 10

CSV_COLUMNS = [
    "scan_scope", "iso3", "level", "year", "parquet_member",
    "rows", "geometry_checked_rows", "wkb_scan_complete",
    "read_status", "read_error",
    "null_geometry_count", "empty_geometry_count",
    "nonfinite_coord_count", "out_of_range_coord_count",
    "malformed_wkb_count", "invalid_ring_count",
    "invalid_collection_count", "invalid_other_count",
    "invalid_geometry_count",
    "geos_checked_count", "geos_valid_count", "geos_invalid_count",
    "geos_skipped_large_count", "geos_skipped_invalid_count",
    "geos_error_count", "geos_scope", "geos_vertex_budget",
    "geos_skipped_large_unit_ids", "geos_skipped_large_ids_truncated",
    "suspicious_bbox_count", "bbox_degenerate_count",
    "bbox_large_span_count", "bbox_antimeridian_count",
    "bbox_null_island_count",
    "bbox_minx", "bbox_miny", "bbox_maxx", "bbox_maxy",
    "crs_present", "crs_wgs84", "crs_id_missing",
    "geo_metadata_present", "arrow_extension_present",
    "geometry_types_meta_present",
    "total_vertices", "max_vertices", "geometry_types_observed",
    "unique_unit_ids", "duplicate_unit_id_rows", "missing_unit_id_rows",
    "attribute_mismatch_rows", "null_year_rows",
    "anomaly_unit_count", "geometry_anomaly_unit_count",
    "bbox_anomaly_unit_count", "anomaly_unit_ids", "anomaly_samples",
    "anomaly_ids_truncated",
    "coverage_features", "coverage_match",
    "manifest_member_rows", "manifest_rows_match", "expected_year_listed",
    # New in schema v2, appended after the legacy columns so historical row
    # identity and existing column order remain stable.
    "geos_byte_budget", "geos_eligible_count", "geos_unmeasured_count",
    "geos_check_complete", "wkb_scan_scope", "manifest_member_present",
    "geometry_type_counts", "geometry_collection_count",
    "geometry_collection_pure_polygon_count",
    "geometry_collection_mixed_count",
    "geometry_collection_conversion_required_count",
]

np = None  # imported in main, after the caller's temp dir is installed
pa = None
pq = None
shapely = None
psutil = None


# ---------------------------------------------------------------------------
# Logging / runtime helpers
# ---------------------------------------------------------------------------
class Logger:
    def __init__(self, path: Path | None):
        self.path = path
        self.fh = None
        if path is not None:
            path.parent.mkdir(parents=True, exist_ok=True)
            self.fh = open(path, "a", encoding="utf-8")

    def log(self, *args):
        line = time.strftime("%Y-%m-%d %H:%M:%S") + " " + " ".join(str(a) for a in args)
        print(line, flush=True)
        if self.fh is not None:
            self.fh.write(line + "\n")
            self.fh.flush()

    def close(self):
        if self.fh is not None:
            try:
                self.fh.close()
            finally:
                self.fh = None


def rss_mib() -> float:
    if psutil is None:
        return -1.0
    try:
        return psutil.Process(os.getpid()).memory_info().rss / (1024.0 * 1024.0)
    except Exception:
        return -1.0


def _is_within(parent, child) -> bool:
    p = os.path.normcase(os.path.realpath(os.path.abspath(str(parent))))
    c = os.path.normcase(os.path.realpath(os.path.abspath(str(child))))
    try:
        return os.path.commonpath([p, c]) == p
    except ValueError:
        return False


def validate_paths(data_root: Path, output: Path, temp_dir: Path) -> None:
    data = Path(data_root)
    if not data.is_dir():
        raise NotADirectoryError(f"data-root is not a directory: {data}")
    if not (data / "countries").is_dir():
        raise NotADirectoryError(f"data-root has no countries/ directory: {data}")
    for label, p in (("output", output), ("temp-dir", temp_dir)):
        if _is_within(data, p):
            raise ValueError(f"Refusing to write {label} inside read-only data-root: {p}")
    if output.exists() and output.is_dir():
        raise IsADirectoryError(f"output must be a file path: {output}")
    temp = Path(temp_dir)
    if temp.exists() and not temp.is_dir():
        raise NotADirectoryError(f"temp-dir must be a directory path: {temp}")
    temp.mkdir(parents=True, exist_ok=True)
    output.parent.mkdir(parents=True, exist_ok=True)


def install_runtime(temp_dir: Path) -> None:
    global np, pa, pq, shapely, psutil
    tmp = str(Path(temp_dir).resolve())
    os.environ["TMPDIR"] = tmp
    os.environ["TEMP"] = tmp
    os.environ["TMP"] = tmp
    os.environ["OMP_NUM_THREADS"] = "1"
    os.environ["MKL_NUM_THREADS"] = "1"
    os.environ["OPENBLAS_NUM_THREADS"] = "1"
    os.environ["NUMEXPR_NUM_THREADS"] = "1"
    os.environ["ARROW_NUM_THREADS"] = "1"
    os.environ["GDAL_CACHEMAX"] = "256"
    import numpy as _np
    import pyarrow as _pa
    import pyarrow.parquet as _pq
    np = _np
    pa = _pa
    pq = _pq
    try:
        import shapely as _shapely
        shapely = _shapely
    except Exception:
        shapely = None
    try:
        import psutil as _psutil
        psutil = _psutil
    except Exception:
        psutil = None


# ---------------------------------------------------------------------------
# Bounded raw ZIP slice + Parquet footer helpers (adapted from
# build_raw_geometry_index.py; keeps reads single-threaded and streaming)
# ---------------------------------------------------------------------------
class BoundedSliceReader(io.RawIOBase):
    """Seekable read-only view of [start, start+length) in a raw ZIP file."""

    def __init__(self, path: Path, start: int, length: int):
        super().__init__()
        self._fh = open(path, "rb")
        self._start = int(start)
        self._length = int(length)
        self._pos = 0
        self._fh.seek(self._start)

    def readable(self):
        return True

    def seekable(self):
        return True

    def writable(self):
        return False

    def tell(self):
        return self._pos

    def seek(self, offset, whence=io.SEEK_SET):
        if whence == io.SEEK_SET:
            pos = int(offset)
        elif whence == io.SEEK_CUR:
            pos = self._pos + int(offset)
        elif whence == io.SEEK_END:
            pos = self._length + int(offset)
        else:
            raise ValueError(f"invalid whence {whence}")
        if pos < 0:
            raise ValueError(f"negative seek position {pos}")
        if pos > self._length:
            pos = self._length
        self._pos = pos
        self._fh.seek(self._start + pos)
        return pos

    def read(self, size=-1):
        if size is None or size < 0:
            size = self._length - self._pos
        else:
            size = min(int(size), self._length - self._pos)
        if size <= 0:
            return b""
        data = self._fh.read(size)
        self._pos += len(data)
        return data

    def readinto(self, b):
        data = self.read(len(b))
        n = len(data)
        b[:n] = data
        return n

    def close(self):
        if not self.closed:
            try:
                self._fh.close()
            finally:
                super().close()


def zip_member_data_start(zip_path: Path, info: zipfile.ZipInfo) -> int:
    with open(zip_path, "rb") as fh:
        fh.seek(info.header_offset)
        hdr = fh.read(30)
        if len(hdr) != 30:
            raise ValueError(f"short local header in {zip_path}")
        sig, _ver, _flags, _method, _mt, _md, _crc, _cs, _us, nlen, elen = struct.unpack(
            "<IHHHHHIIIHH", hdr
        )
        if sig != 0x04034B50:
            raise ValueError(f"bad local header signature {sig:#x} in {zip_path}")
        start = info.header_offset + 30 + nlen + elen
        fh.seek(start)
        if fh.read(4) != b"PAR1":
            raise ValueError(f"member {info.filename} at {start} is not parquet")
        return start


# ---------------------------------------------------------------------------
# WKB structural scanner (no GEOS unless separately budgeted)
# ---------------------------------------------------------------------------
class WkbStructureError(Exception):
    pass


def _scan_sequence(view, dtype, count, dim, pos, check_area, state):
    """Scan a contiguous coordinate sequence; return (area2 or None).

    Uses numpy views/chunks of at most AREA_CHUNK points so a giant polygon
    ring never creates a full-size temporary array.  Bounds are accumulated
    only for finite coordinates; a non-finite coordinate invalidates the
    whole geometry's bbox (recorded in state['nonfinite']).
    """
    stride = 8 * dim
    end = pos + count * stride
    if end > len(view):
        raise WkbStructureError("truncated WKB coordinate sequence")
    if count <= 0:
        return None
    coords = np.frombuffer(view, dtype=dtype, count=count * dim, offset=pos).reshape(count, dim)
    seq_finite = True
    minx = state["minx"]
    miny = state["miny"]
    maxx = state["maxx"]
    maxy = state["maxy"]
    for start in range(0, count, AREA_CHUNK):
        stop = min(start + AREA_CHUNK, count)
        chunk = coords[start:stop]
        if not bool(np.isfinite(chunk).all()):
            seq_finite = False
            state["nonfinite"] = True
            break
        xy = chunk[:, :2]
        low = xy.min(axis=0)
        high = xy.max(axis=0)
        if float(low[0]) < minx:
            minx = float(low[0])
        if float(low[1]) < miny:
            miny = float(low[1])
        if float(high[0]) > maxx:
            maxx = float(high[0])
        if float(high[1]) > maxy:
            maxy = float(high[1])
    state["minx"], state["miny"], state["maxx"], state["maxy"] = minx, miny, maxx, maxy
    state["has_coords"] = True
    if not seq_finite:
        return None
    if not check_area or count < 4:
        return None
    # Shift to the first vertex before shoelace: subtracting a large origin
    # avoids catastrophic cancellation for tiny rings (e.g. French communes
    # whose ~1e-9 degree sliver has true nonzero area but naive cross products
    # round to exactly 0.0).  Chunking keeps temporary arrays bounded.
    x0 = float(coords[0, 0])
    y0 = float(coords[0, 1])
    area2 = 0.0
    for start in range(0, count - 1, AREA_CHUNK):
        stop = min(start + AREA_CHUNK, count - 1)
        a = coords[start:stop]
        b = coords[start + 1:stop + 1]
        ax = a[:, 0] - x0
        ay = a[:, 1] - y0
        bx = b[:, 0] - x0
        by = b[:, 1] - y0
        area2 += float(np.sum(ax * by - bx * ay))
    return area2


def analyze_wkb(value, *, check_ring_area=True):
    """Strictly parse one WKB value and return a compact audit result.

    No GEOS geometry is created here.  Malformed WKB raises internally and is
    returned as ``malformed``; structural/ring/collection/non-finite issues
    are retained as booleans and reasons.
    """
    try:
        view = memoryview(value)
        if view.ndim != 1 or view.format != "B":
            view = view.cast("B")
    except Exception as exc:
        return _malformed_wkb_result(0, f"unreadable WKB buffer: {exc}")
    n = len(view)
    if n == 0:
        return _malformed_wkb_result(0, "zero-byte WKB value")

    state = {
        "minx": float("inf"), "miny": float("inf"),
        "maxx": float("-inf"), "maxy": float("-inf"),
        "has_coords": False, "vertices": 0, "nonfinite": False,
        "invalid_ring": False, "invalid_collection": False,
        "invalid_other": False, "reasons": set(), "has_area": False,
        "top_type": None, "top_has_z": False, "top_has_m": False,
        "top_is_gc": False, "gc_non_polygon": False,
    }
    dtype_le = np.dtype("<f8")
    dtype_be = np.dtype(">f8")

    def add_reason(reason):
        state["reasons"].add(reason)

    def read_u32(pos, endian):
        if pos + 4 > n:
            raise WkbStructureError("truncated WKB header")
        return struct.unpack_from(endian + "I", view, pos)[0], pos + 4

    def update_point_bounds(x, y):
        if x < state["minx"]:
            state["minx"] = x
        if y < state["miny"]:
            state["miny"] = y
        if x > state["maxx"]:
            state["maxx"] = x
        if y > state["maxy"]:
            state["maxy"] = y
        state["has_coords"] = True

    def parse_geom(pos, expected_base, depth, parent_collection_base=None):
        if depth > 64:
            raise WkbStructureError("collection nesting deeper than 64")
        if pos >= n:
            raise WkbStructureError("truncated geometry header")
        bo = view[pos]
        pos += 1
        if bo == 0:
            endian = ">"
            dtype = dtype_be
        elif bo == 1:
            endian = "<"
            dtype = dtype_le
        else:
            raise WkbStructureError(f"invalid WKB byte order {bo}")
        raw, pos = read_u32(pos, endian)
        has_z = bool(raw & 0x80000000)
        has_m = bool(raw & 0x40000000)
        has_srid = bool(raw & 0x20000000)
        base = raw & 0x1FFFFFFF
        if base >= 3000:
            base -= 3000
            has_z = True
            has_m = True
        elif base >= 2000:
            base -= 2000
            has_m = True
        elif base >= 1000:
            base -= 1000
            has_z = True
        if has_srid:
            if pos + 4 > n:
                raise WkbStructureError("truncated EWKB SRID")
            pos += 4
        if base not in GEOM_NAMES:
            raise WkbStructureError(f"unsupported WKB geometry type {base}")
        if expected_base is not None and base != expected_base:
            state["invalid_collection"] = True
            add_reason("collection_wrong_child_type")
        # GeometryCollection is polygon-only for this administrative geometry
        # audit.  Detect non-polygon parts at every nesting level, including
        # Point/LineString/Multi* hidden inside a nested GeometryCollection.
        if (parent_collection_base == 7
                and base not in (3, 6, 7)):  # only Polygon/MultiPolygon/GC allowed
            state["invalid_collection"] = True
            state["gc_non_polygon"] = True
            add_reason("collection_non_polygon_child")
        label = GEOM_NAMES[base]
        if depth == 0:
            state["top_type"] = label
            state["top_has_z"] = has_z
            state["top_has_m"] = has_m
            state["top_is_gc"] = (base == 7)
        dim = 2 + int(has_z) + int(has_m)
        stride = 8 * dim

        if base == 1:  # Point
            if pos + stride > n:
                raise WkbStructureError("truncated Point coordinates")
            if dim == 2:
                x, y = struct.unpack_from(endian + "dd", view, pos)
                if math.isnan(x) and math.isnan(y):
                    return pos + stride, True, False
                if not (math.isfinite(x) and math.isfinite(y)):
                    state["nonfinite"] = True
                else:
                    update_point_bounds(x, y)
            else:
                vals = struct.unpack_from(endian + ("d" * dim), view, pos)
                x, y = vals[0], vals[1]
                if math.isnan(x) and math.isnan(y):
                    return pos + stride, True, False
                if not all(math.isfinite(v) for v in vals):
                    state["nonfinite"] = True
                else:
                    update_point_bounds(x, y)
            state["vertices"] += 1
            return pos + stride, False, False

        if base == 2:  # LineString
            count, pos = read_u32(pos, endian)
            if count == 0:
                return pos, True, False
            if count < 2:
                state["invalid_other"] = True
                add_reason("linestring_too_short")
            _scan_sequence(view, dtype, count, dim, pos, False, state)
            state["vertices"] += count
            return pos + count * stride, False, False

        if base == 3:  # Polygon
            state["has_area"] = True
            rings, pos = read_u32(pos, endian)
            if rings == 0:
                return pos, True, True
            if rings > max(1, (n - pos) // 4):
                raise WkbStructureError("truncated Polygon ring count")
            any_ring = False
            for _ in range(rings):
                if pos + 4 > n:
                    raise WkbStructureError("truncated Polygon ring count")
                count, pos = read_u32(pos, endian)
                ring_bytes = count * stride
                if ring_bytes > n - pos:
                    raise WkbStructureError("truncated Polygon ring coordinates")
                if count == 0:
                    state["invalid_ring"] = True
                    add_reason("ring_too_short")
                    continue
                any_ring = True
                if count < 4:
                    state["invalid_ring"] = True
                    add_reason("ring_too_short")
                area2 = _scan_sequence(view, dtype, count, dim, pos,
                                       bool(check_ring_area and count >= 4), state)
                state["vertices"] += count
                coords = np.frombuffer(view, dtype=dtype, count=count * dim,
                                       offset=pos).reshape(count, dim)
                if count >= 4:
                    if not (coords[0, 0] == coords[-1, 0] and coords[0, 1] == coords[-1, 1]):
                        state["invalid_ring"] = True
                        add_reason("ring_not_closed")
                    elif check_ring_area and area2 is not None and area2 == 0.0:
                        state["invalid_ring"] = True
                        add_reason("ring_zero_area")
                pos += ring_bytes
            return pos, not any_ring, True

        if base in (4, 5, 6, 7):  # Multi* / GeometryCollection
            if base == 4:
                expected = 1
            elif base == 5:
                expected = 2
            elif base == 6:
                expected = 3
            else:
                expected = None
            count, pos = read_u32(pos, endian)
            if count == 0:
                return pos, True, bool(base == 6)
            if count > max(1, (n - pos) // 5):
                raise WkbStructureError("truncated collection member count")
            any_nonempty = False
            any_area = bool(base == 6)
            for _ in range(count):
                pos, child_empty, child_area = parse_geom(
                    pos, expected, depth + 1, parent_collection_base=base)
                if not child_empty:
                    any_nonempty = True
                if child_area:
                    any_area = True
            return pos, not any_nonempty, any_area

        raise WkbStructureError(f"unsupported WKB geometry type {base}")

    try:
        end, top_empty, top_area = parse_geom(0, None, 0)
        if end != n:
            raise WkbStructureError(f"trailing WKB bytes ({n - end})")
        if not top_empty and not state["has_coords"]:
            # A coordinate-bearing geometry must have finite coordinates.
            if not state["nonfinite"]:
                state["nonfinite"] = True
        bbox = None
        if (not top_empty and not state["nonfinite"] and state["has_coords"]
                and all(math.isfinite(x) for x in
                        (state["minx"], state["miny"], state["maxx"], state["maxy"]))):
            bbox = (state["minx"], state["miny"], state["maxx"], state["maxy"])
        top_label = state["top_type"] or "Unknown"
        if state["top_has_z"]:
            top_label += " Z"
        if state["top_has_m"]:
            top_label += " M"
        return {
            "empty": bool(top_empty),
            "nonfinite": bool(state["nonfinite"]),
            "malformed": None,
            "invalid_ring": bool(state["invalid_ring"]),
            "invalid_collection": bool(state["invalid_collection"]),
            "invalid_other": bool(state["invalid_other"]),
            "reasons": sorted(state["reasons"]),
            "geometry_type": top_label,
            "geometry_collection": bool(state["top_is_gc"]),
            "geometry_collection_pure_polygon": bool(
                state["top_is_gc"] and not state["gc_non_polygon"]
                and not state["invalid_collection"]),
            "geometry_collection_mixed": bool(
                state["top_is_gc"] and state["gc_non_polygon"]),
            "geometry_collection_conversion_required": bool(state["top_is_gc"]),
            "has_area": bool(state["has_area"] or top_area),
            "vertices": int(state["vertices"]),
            "wkb_bytes": int(n),
            "bbox": bbox,
        }
    except WkbStructureError as exc:
        return _malformed_wkb_result(n, str(exc))
    except Exception as exc:
        return _malformed_wkb_result(n, f"parser error: {type(exc).__name__}: {exc}")


def _malformed_wkb_result(wkb_bytes, message):
    return {
        "empty": False, "nonfinite": False, "malformed": message,
        "invalid_ring": False, "invalid_collection": False,
        "invalid_other": False, "reasons": [f"wkb_malformed:{message}"],
        "geometry_type": "Malformed", "has_area": False,
        "geometry_collection": False,
        "geometry_collection_pure_polygon": False,
        "geometry_collection_mixed": False,
        "geometry_collection_conversion_required": False,
        "vertices": 0, "wkb_bytes": int(wkb_bytes), "bbox": None,
    }


# ---------------------------------------------------------------------------
# Manifest / coverage metadata
# ---------------------------------------------------------------------------
def parse_manifest(data_root: Path):
    """Return iso3 -> member_filename -> {level, n_rows, years}."""
    path = Path(data_root) / "manifest.csv"
    out = {}
    if not path.is_file():
        return out
    lines = path.read_text(encoding="utf-8-sig").splitlines()
    header_idx = None
    for i, line in enumerate(lines):
        s = line.lstrip("\ufeff")
        if s.startswith('"path"') or s.startswith("path,"):
            header_idx = i
            break
    if header_idx is None:
        return out
    reader = csv.DictReader(io.StringIO("\n".join(lines[header_idx:])))
    for row in reader:
        p = (row.get("path") or "").strip().replace("\\", "/")
        if not (p.startswith("countries/") and p.endswith(".parquet")):
            continue
        parts = p.split("/")
        if len(parts) < 3:
            continue
        iso3 = parts[1].strip().upper()
        stem = parts[2].strip()
        m = LEVEL_RE.match(stem)
        if not m:
            continue
        level = m.group(2).lower()
        try:
            n_rows = int((row.get("n_rows") or "").strip())
        except ValueError:
            n_rows = None
        years = set()
        for tok in (row.get("years_covered") or "").split(";"):
            tok = tok.strip()
            if tok:
                try:
                    years.add(int(tok))
                except ValueError:
                    pass
        out.setdefault(iso3, {})[stem] = {
            "level": level, "n_rows": n_rows, "years": sorted(years),
        }
    return out


def load_coverage(path: Path | None):
    coverage = {}
    if path is None or not Path(path).is_file():
        return coverage
    with open(path, "r", encoding="utf-8-sig", newline="") as fh:
        for row in csv.DictReader(fh):
            try:
                iso = (row.get("iso3") or "").strip().upper()
                level = (row.get("level") or "").strip().lower()
                year = int((row.get("year") or "").strip())
                features = int((row.get("features") or "").strip())
            except Exception:
                continue
            if iso and level and level in LEVELS:
                coverage[(iso, level, year)] = features
    return coverage


def coverage_years(coverage):
    out = {}
    for (iso, level, year) in coverage:
        out.setdefault((iso, level), []).append(year)
    for k in out:
        out[k] = sorted(set(out[k]))
    return out


# ---------------------------------------------------------------------------
# Parquet metadata / memory guard
# ---------------------------------------------------------------------------
def extract_member_meta(pf):
    """Extract CRS and GeoParquet/GeoArrow metadata flags without reading data."""
    arrow_schema = pf.schema_arrow
    names = arrow_schema.names
    schema_meta = arrow_schema.metadata or {}
    geo_present = False
    primary_ok = False
    crs_present = False
    crs_wgs84 = False
    crs_id_missing = False
    geometry_types_meta_present = False
    geo_name = "metadata absent"
    try:
        raw_geo = schema_meta.get(b"geo")
        if raw_geo:
            geo = json.loads(raw_geo.decode("utf-8"))
            geo_present = isinstance(geo, dict)
            primary = geo.get("primary_column") if isinstance(geo, dict) else None
            cols = geo.get("columns") if isinstance(geo, dict) else None
            primary_ok = bool(primary and isinstance(cols, dict) and primary in cols)
            col = cols.get(primary or "geometry") if isinstance(cols, dict) else None
            if isinstance(col, dict):
                gt = col.get("geometry_types")
                geometry_types_meta_present = isinstance(gt, list) and len(gt) > 0
                crs = col.get("crs", None)
                if isinstance(crs, dict) and crs:
                    crs_present = True
                    geo_name = str(crs.get("name") or "")
                    ident = crs.get("id")
                    code = None
                    if isinstance(ident, dict):
                        auth = str(ident.get("authority") or "").upper()
                        if auth == "EPSG":
                            try:
                                code = int(ident.get("code"))
                            except Exception:
                                code = None
                    crs_epsg = code
                    crs_wgs84 = (crs_epsg == 4326 or
                                 "WGS 84" in geo_name.upper() or
                                 "WGS84" in geo_name.upper())
                    crs_id_missing = (crs_epsg is None)
                    geo_name = geo_name or ("EPSG:4326" if crs_epsg == 4326 else "")
                elif isinstance(crs, str) and crs.strip():
                    crs_present = True
                    geo_name = crs.strip()
                    crs_wgs84 = ("4326" in geo_name or "WGS 84" in geo_name.upper()
                                 or "WGS84" in geo_name.upper())
                    crs_id_missing = not crs_wgs84
                elif crs is not None:
                    # empty dict / null counts as missing CRS
                    crs_present = bool(crs)
    except Exception:
        geo_present = False
        primary_ok = False

    arrow_ext_present = False
    if "geometry" in names:
        try:
            field_meta = arrow_schema.field("geometry").metadata or {}
            arrow_ext_present = (b"ARROW:extension:name" in field_meta
                                 or b"ARROW:extension:metadata" in field_meta)
        except Exception:
            arrow_ext_present = False

    return {
        "names": names,
        "geo_metadata_present": int(bool(geo_present)),
        "geo_primary_column_ok": int(bool(primary_ok)),
        "crs_present": int(bool(crs_present)),
        "crs_wgs84": int(bool(crs_wgs84)),
        "crs_id_missing": int(bool(crs_id_missing)),
        "crs_name": geo_name,
        "arrow_extension_present": int(bool(arrow_ext_present)),
        "geometry_types_meta_present": int(bool(geometry_types_meta_present)),
    }


def _blank_meta():
    return {
        "geo_metadata_present": "", "geo_primary_column_ok": "",
        "crs_present": "", "crs_wgs84": "", "crs_id_missing": "",
        "crs_name": "", "arrow_extension_present": "",
        "geometry_types_meta_present": "",
    }


class MemoryGuardError(RuntimeError):
    pass


def check_memory(ctx, stage):
    if ctx.get("psutil_missing"):
        return
    rss = rss_mib()
    if rss > ctx["peak_rss_mib"]:
        ctx["peak_rss_mib"] = rss
    hard = ctx["mem_hard_mib"]
    soft = ctx["mem_soft_mib"]
    if rss >= hard:
        ctx["logger"].log(f"MEMORY_GUARD stage={stage} rss={rss:.1f}MiB >= hard={hard}MiB; releasing")
        gc.collect()
        try:
            pa.default_memory_pool().release_unused()
        except Exception:
            pass
        gc.collect()
        rss = rss_mib()
        if rss > ctx["peak_rss_mib"]:
            ctx["peak_rss_mib"] = rss
        if rss >= hard:
            raise MemoryGuardError(
                f"RSS {rss:.1f}MiB reached hard limit {hard}MiB at {stage}; heavy audit paused"
            )
    elif rss >= soft:
        if not ctx.get("soft_warned"):
            ctx["logger"].log(f"MEMORY_GUARD stage={stage} rss={rss:.1f}MiB >= soft={soft}MiB; shedding/releasing")
            ctx["soft_warned"] = True
        gc.collect()
        try:
            pa.default_memory_pool().release_unused()
        except Exception:
            pass


# ---------------------------------------------------------------------------
# Per-key accumulators
# ---------------------------------------------------------------------------
def new_stats():
    return {
        "rows": 0, "geometry_checked_rows": 0,
        "null_geometry_count": 0, "empty_geometry_count": 0,
        "nonfinite_coord_count": 0, "out_of_range_coord_count": 0,
        "malformed_wkb_count": 0, "invalid_ring_count": 0,
        "invalid_collection_count": 0, "invalid_other_count": 0,
        "invalid_geometry_count": 0,
        "geos_checked_count": 0, "geos_valid_count": 0, "geos_invalid_count": 0,
        "geos_skipped_large_count": 0, "geos_skipped_invalid_count": 0,
        "geos_error_count": 0,
        "geos_eligible_count": 0, "geos_unmeasured_count": 0,
        "suspicious_bbox_count": 0, "bbox_degenerate_count": 0,
        "bbox_large_span_count": 0, "bbox_antimeridian_count": 0,
        "bbox_null_island_count": 0,
        "bbox": [float("inf"), float("inf"), float("-inf"), float("-inf")],
        "bbox_any": False,
        "total_vertices": 0, "max_vertices": 0,
        "geometry_types": set(), "geometry_type_counts": {},
        "geometry_collection_count": 0,
        "geometry_collection_pure_polygon_count": 0,
        "geometry_collection_mixed_count": 0,
        "geometry_collection_conversion_required_count": 0,
        "seen_unit_ids": set(), "duplicate_unit_id_rows": 0,
        "missing_unit_id_rows": 0, "attribute_mismatch_rows": 0,
        "null_year_rows": 0,
        "geometry_anomaly_ids": set(), "bbox_anomaly_ids": set(),
        "anomaly_ids": set(), "anomaly_sample_map": OrderedDict(),
        "geos_skip_ids_list": [], "geos_skip_ids_set": set(),
        "geos_skip_ids_truncated": False,
    }


def _add_anomaly(acc, uid, reasons, geom_issue, bbox_issue):
    if not reasons:
        return
    acc["anomaly_ids"].add(uid)
    if geom_issue:
        acc["geometry_anomaly_ids"].add(uid)
    if bbox_issue:
        acc["bbox_anomaly_ids"].add(uid)
    sample_map = acc["anomaly_sample_map"]
    if uid in sample_map:
        sample_map[uid].update(reasons)
    elif len(sample_map) < MAX_EVIDENCE_ID_IDS:
        sample_map[uid] = set(reasons)


def _bbox_suspicious(bbox, has_area):
    """Return (flags dict, out_of_range, suspicious)."""
    minx, miny, maxx, maxy = bbox
    spanx = maxx - minx
    spany = maxy - miny
    out_range = (minx < -RANGE_LON - RANGE_EPS or maxx > RANGE_LON + RANGE_EPS or
                 miny < -RANGE_LAT - RANGE_EPS or maxy > RANGE_LAT + RANGE_EPS)
    degenerate = bool(has_area and (spanx <= 1e-12 or spany <= 1e-12))
    large_span = (spanx > RANGE_LON + RANGE_EPS or spany > RANGE_LAT + RANGE_EPS)
    antimeridian = bool(large_span and spanx > RANGE_LON and minx <= -160.0 and maxx >= 160.0)
    null_island = max(abs(minx), abs(maxx), abs(miny), abs(maxy)) <= 1e-6
    suspicious = bool(out_range or degenerate or large_span or null_island)
    flags = {
        "out_of_range": out_range, "degenerate": degenerate,
        "large_span": large_span, "antimeridian": antimeridian,
        "null_island": null_island, "suspicious": suspicious,
    }
    return flags, out_range, suspicious


# ---------------------------------------------------------------------------
# Member scan
# ---------------------------------------------------------------------------
def scan_member(ctx, iso3, zip_path, info, level, emit_evidence):
    """Stream one Parquet member and return (accumulators, meta, rows_read).

    Raises on read/schema failure or memory guard; the caller records a
    member-level read error (except MemoryGuardError, which pauses the run).
    """
    if info.compress_type != zipfile.ZIP_STORED:
        raise ValueError(f"member is not ZIP_STORED (method={info.compress_type})")

    reader = None
    pf = None
    try:
        start = zip_member_data_start(zip_path, info)
        reader = BoundedSliceReader(zip_path, start, int(info.file_size))
        pf = pq.ParquetFile(reader, pre_buffer=False, memory_map=False)
        meta = extract_member_meta(pf)
        names = meta["names"]
        for col in ("snapshot_year", "unit_id", "geometry"):
            if col not in names:
                raise ValueError(f"missing required column {col!r}")
        md = pf.metadata
        if md.num_row_groups == 0 and md.num_rows > 0:
            raise ValueError("parquet metadata reports rows but zero row groups")
        arrow_geom_field = pf.schema_arrow.field("geometry")
        if not (pa.types.is_binary(arrow_geom_field.type)
                or pa.types.is_large_binary(arrow_geom_field.type)):
            raise ValueError(f"geometry column is not binary: {arrow_geom_field.type}")

        level = level.lower()
        batch_rows = ctx["batch_rows"].get(level, ctx["batch_rows"].get("default", 32))
        if ctx.get("force_batch_one"):
            batch_rows = 1
        wanted = ["snapshot_year", "unit_id", "iso3", "level", "name", "code", "geometry"]
        cols = [c for c in wanted if c in names]
        accs = {}
        row_cursor = 0
        batch_count = 0
        geos_on = shapely is not None
        geos_max_vertices = ctx["geos_max_vertices"]
        geos_max_bytes = ctx["geos_max_bytes"]

        for batch in pf.iter_batches(batch_size=batch_rows, columns=cols, use_threads=False):
            batch_count += 1
            n = batch.num_rows
            if n == 0:
                del batch
                continue
            check_memory(ctx, f"{iso3}/{level} batch-read")
            sy = batch.column("snapshot_year").to_pylist()
            uid_list = batch.column("unit_id").to_pylist()
            iso_list = batch.column("iso3").to_pylist() if "iso3" in cols else [None] * n
            lvl_list = batch.column("level").to_pylist() if "level" in cols else [None] * n
            name_list = batch.column("name").to_pylist() if "name" in cols else [None] * n
            code_list = batch.column("code").to_pylist() if "code" in cols else [None] * n
            geom_col = batch.column("geometry")
            null_mask = geom_col.is_null().to_numpy(zero_copy_only=False)

            for i in range(n):
                row_index = row_cursor + i
                year_val = sy[i]
                if year_val is None or isinstance(year_val, float) and not math.isfinite(year_val):
                    year = -1
                    null_year = True
                else:
                    try:
                        year = int(year_val)
                        null_year = False
                    except Exception:
                        year = -1
                        null_year = True
                key = (level, year)
                acc = accs.get(key)
                if acc is None:
                    acc = accs[key] = new_stats()
                acc["rows"] += 1
                acc["geometry_checked_rows"] += 1

                reasons = []
                geom_reasons = []
                bbox_reasons = []
                attr_issue = False
                if null_year:
                    acc["null_year_rows"] += 1
                    reasons.append("null_snapshot_year")
                    attr_issue = True

                uid_raw = uid_list[i]
                if uid_raw is None or str(uid_raw).strip() == "":
                    uid = f"__missing_unit_id_row_{row_index}__"
                    acc["missing_unit_id_rows"] += 1
                    reasons.append("missing_unit_id")
                    attr_issue = True
                else:
                    uid = str(uid_raw)

                iso_raw = iso_list[i]
                lvl_raw = lvl_list[i]
                row_attr_bad = False
                if iso_raw is not None and str(iso_raw).strip().upper() != iso3:
                    row_attr_bad = True
                    reasons.append("row_iso3_mismatch")
                if lvl_raw is not None and str(lvl_raw).strip().lower() != level:
                    row_attr_bad = True
                    reasons.append("row_level_mismatch")
                if row_attr_bad:
                    acc["attribute_mismatch_rows"] += 1
                    attr_issue = True

                if uid in acc["seen_unit_ids"]:
                    acc["duplicate_unit_id_rows"] += 1
                    reasons.append("duplicate_unit_id")
                    attr_issue = True
                else:
                    acc["seen_unit_ids"].add(uid)

                name_val = name_list[i]
                code_val = code_list[i]
                name_s = "" if name_val is None else str(name_val)
                code_s = "" if code_val is None else str(code_val)

                geom_issue = False
                bbox_issue = False
                geom_skip_large = False
                result = None
                geos_reason = ""
                if bool(null_mask[i]):
                    acc["null_geometry_count"] += 1
                    reasons.append("null_geometry")
                    geom_issue = True
                else:
                    try:
                        geom_scalar = geom_col[i]
                        buffer = geom_scalar.as_buffer()
                        res = analyze_wkb(buffer)
                    except Exception as exc:
                        # An unreadable Arrow scalar/buffer is a malformed geometry
                        # for this row; keep auditing the rest of the member.
                        res = _malformed_wkb_result(0, f"geometry scalar read error: {exc}")
                        buffer = None
                    result = res
                    wkb_bytes = res["wkb_bytes"]
                    verts = res["vertices"]
                    acc["total_vertices"] += verts
                    if verts > acc["max_vertices"]:
                        acc["max_vertices"] = verts
                    gtype = res["geometry_type"]
                    if gtype and gtype not in ("Unknown", "Malformed"):
                        acc["geometry_types"].add(gtype)
                        acc["geometry_type_counts"][gtype] = (
                            acc["geometry_type_counts"].get(gtype, 0) + 1)
                        if res.get("geometry_collection"):
                            acc["geometry_collection_count"] += 1
                            acc["geometry_collection_conversion_required_count"] += 1
                            if res.get("geometry_collection_mixed"):
                                acc["geometry_collection_mixed_count"] += 1
                            elif res.get("geometry_collection_pure_polygon"):
                                acc["geometry_collection_pure_polygon_count"] += 1

                    if res["malformed"] is not None:
                        acc["malformed_wkb_count"] += 1
                        geom_reasons.append("malformed_wkb")
                        geom_issue = True
                    else:
                        # Keep concrete structural sub-reasons (ring_zero_area,
                        # ring_not_closed, collection_wrong_child_type, ...) in
                        # evidence and short anomaly samples; counter names stay
                        # at the stable coarse-grained columns.
                        for detail in res.get("reasons", []):
                            if not str(detail).startswith("wkb_malformed:"):
                                geom_reasons.append(str(detail))
                        if res["empty"]:
                            acc["empty_geometry_count"] += 1
                            geom_reasons.append("empty_geometry")
                            geom_issue = True
                        if res["nonfinite"]:
                            acc["nonfinite_coord_count"] += 1
                            geom_reasons.append("nonfinite_coordinate")
                            geom_issue = True
                        if res["invalid_ring"]:
                            acc["invalid_ring_count"] += 1
                            geom_reasons.append("invalid_ring")
                            geom_issue = True
                        if res["invalid_collection"]:
                            acc["invalid_collection_count"] += 1
                            geom_reasons.append("invalid_collection")
                            geom_issue = True
                        if res["invalid_other"]:
                            acc["invalid_other_count"] += 1
                            geom_reasons.append("invalid_other")
                            geom_issue = True

                    structural_bad = bool(res["malformed"] is not None or res["nonfinite"]
                                          or res["invalid_ring"] or res["invalid_collection"]
                                          or res["invalid_other"])
                    invalid_union = structural_bad

                    if res["bbox"] is not None:
                        bx0, by0, bx1, by1 = res["bbox"]
                        if acc["bbox_any"]:
                            b = acc["bbox"]
                            if bx0 < b[0]:
                                b[0] = bx0
                            if by0 < b[1]:
                                b[1] = by0
                            if bx1 > b[2]:
                                b[2] = bx1
                            if by1 > b[3]:
                                b[3] = by1
                        else:
                            acc["bbox"] = [bx0, by0, bx1, by1]
                            acc["bbox_any"] = True
                        flags, out_range, suspicious = _bbox_suspicious(res["bbox"], res["has_area"])
                        if out_range:
                            acc["out_of_range_coord_count"] += 1
                            geom_reasons.append("out_of_range_coordinate")
                            geom_issue = True
                        if suspicious:
                            acc["suspicious_bbox_count"] += 1
                            bbox_issue = True
                            if flags["degenerate"]:
                                acc["bbox_degenerate_count"] += 1
                            if flags["large_span"]:
                                acc["bbox_large_span_count"] += 1
                            if flags["antimeridian"]:
                                acc["bbox_antimeridian_count"] += 1
                            if flags["null_island"]:
                                acc["bbox_null_island_count"] += 1
                            tags = [k for k in ("out_of_range", "degenerate", "large_span",
                                                "antimeridian", "null_island") if flags[k]]
                            bbox_reasons.append("suspicious_bbox:" + "+".join(tags))

                    # GEOS is deliberately budgeted and is a separate
                    # measurement from the row-by-row structural WKB scan.
                    # Non-empty, structurally valid rows are GEOS-eligible;
                    # rows over the vertex/byte budget or failing GEOS are
                    # counted as unmeasured rather than silently treated as
                    # checked.  Giant geometries are counted/listed too.
                    if res["empty"]:
                        pass
                    elif structural_bad:
                        acc["geos_skipped_invalid_count"] += 1
                    else:
                        acc["geos_eligible_count"] += 1
                        if verts > geos_max_vertices or wkb_bytes > geos_max_bytes:
                            acc["geos_skipped_large_count"] += 1
                            acc["geos_unmeasured_count"] += 1
                            geom_skip_large = True
                            skip_set = acc["geos_skip_ids_set"]
                            if uid not in skip_set:
                                skip_set.add(uid)
                                if len(acc["geos_skip_ids_list"]) < MAX_EVIDENCE_ID_IDS:
                                    acc["geos_skip_ids_list"].append(uid)
                                else:
                                    acc["geos_skip_ids_truncated"] = True
                        elif not geos_on:
                            acc["geos_error_count"] += 1
                            acc["geos_unmeasured_count"] += 1
                            geos_reason = "shapely unavailable"
                            geom_reasons.append("geos_error")
                            geom_issue = True
                        else:
                            try:
                                geom_obj = shapely.from_wkb(bytes(buffer))
                                is_valid = bool(shapely.is_valid(geom_obj))
                                if is_valid:
                                    acc["geos_checked_count"] += 1
                                    acc["geos_valid_count"] += 1
                                else:
                                    acc["geos_checked_count"] += 1
                                    acc["geos_invalid_count"] += 1
                                    geos_reason = str(shapely.is_valid_reason(geom_obj))
                                    invalid_union = True
                                    geom_reasons.append("geos_invalid")
                                    geom_issue = True
                                del geom_obj
                            except Exception as exc:
                                acc["geos_error_count"] += 1
                                acc["geos_unmeasured_count"] += 1
                                geos_reason = f"GEOS exception: {type(exc).__name__}: {exc}"
                                geom_reasons.append("geos_error")
                                geom_issue = True

                    if invalid_union:
                        acc["invalid_geometry_count"] += 1

                all_reasons = reasons + geom_reasons + bbox_reasons
                if geom_issue:
                    agg = [r for r in geom_reasons if r not in ("suspicious_bbox",)]
                    if not agg and any(r.startswith("malformed") for r in reasons):
                        agg = ["malformed_wkb"]
                if all_reasons:
                    _add_anomaly(acc, uid, all_reasons, geom_issue, bbox_issue)
                    emit_evidence({
                        "event": "anomaly",
                        "iso3": iso3, "level": level.upper(), "year": year,
                        "parquet_member": info.filename, "unit_id": uid,
                        "name": name_s, "code": code_s, "row_index": row_index,
                        "reasons": all_reasons,
                        "geometry_type": (result or {}).get("geometry_type", ""),
                        "wkb_bytes": (result or {}).get("wkb_bytes", 0),
                        "vertices": (result or {}).get("vertices", 0),
                        "bbox": (result or {}).get("bbox"),
                        "malformed": (result or {}).get("malformed"),
                        "geos_reason": geos_reason,
                    })
                if geom_skip_large:
                    emit_evidence({
                        "event": "geos_skipped_large",
                        "iso3": iso3, "level": level.upper(), "year": year,
                        "parquet_member": info.filename, "unit_id": uid,
                        "name": name_s, "code": code_s, "row_index": row_index,
                        "reasons": [],
                        "geometry_type": (result or {}).get("geometry_type", ""),
                        "wkb_bytes": (result or {}).get("wkb_bytes", 0),
                        "vertices": (result or {}).get("vertices", 0),
                        "bbox": (result or {}).get("bbox"),
                        "geos_reason": "",
                        "skipped_reason": "vertex_or_byte_budget",
                    })
                geom_scalar = None

            row_cursor += n
            del geom_col, null_mask, batch
            if batch_count % 32 == 0:
                try:
                    pa.default_memory_pool().release_unused()
                except Exception:
                    pass
            check_memory(ctx, f"{iso3}/{level} batch-parsed")

        check_memory(ctx, f"{iso3}/{level} member-done")
        return accs, meta, row_cursor
    finally:
        try:
            if pf is not None:
                del pf
        except Exception:
            pass
        if reader is not None:
            reader.close()
        gc.collect()
        try:
            pa.default_memory_pool().release_unused()
        except Exception:
            pass


# ---------------------------------------------------------------------------
# Output rows
# ---------------------------------------------------------------------------
def _meta_field(meta, key):
    if not meta:
        return ""
    return meta.get(key, "")


def _format_bbox(bbox_list, any_bbox):
    if not any_bbox:
        return "", "", "", ""
    vals = []
    for v in bbox_list:
        if not math.isfinite(float(v)):
            return "", "", "", ""
        vals.append(round(float(v), 7))
    return vals[0], vals[1], vals[2], vals[3]


def make_row(iso3, level, year, member, acc, meta, ctx, coverage, manifest_member,
             manifest_rows_match, expected_years, read_status, read_error):
    """Build one CSV row from an accumulator or an error placeholder."""
    level_l = level.lower()
    row = {c: "" for c in CSV_COLUMNS}
    row["iso3"] = iso3
    row["level"] = level.upper()
    row["year"] = year
    row["parquet_member"] = member
    row["read_status"] = read_status
    row["read_error"] = read_error
    row["geos_vertex_budget"] = ctx["geos_max_vertices"]
    row["geos_byte_budget"] = ctx["geos_max_bytes"]
    row["manifest_member_present"] = 1 if manifest_member is not None else 0
    if meta:
        for k in ("crs_present", "crs_wgs84", "crs_id_missing",
                  "geo_metadata_present", "arrow_extension_present",
                  "geometry_types_meta_present"):
            row[k] = meta.get(k, "")
    cov_val = coverage.get((iso3, level_l, year))
    if cov_val is not None:
        row["coverage_features"] = cov_val
        row["coverage_match"] = 1 if (acc is not None and acc["rows"] == cov_val) else 0
    if manifest_member is not None and manifest_member.get("n_rows") is not None:
        row["manifest_member_rows"] = manifest_member["n_rows"]
        if manifest_rows_match is not None:
            row["manifest_rows_match"] = 1 if manifest_rows_match else 0
        elif acc is not None:
            row["manifest_rows_match"] = 1 if acc["rows"] == manifest_member["n_rows"] else 0
    row["expected_year_listed"] = 1 if year in expected_years else 0

    if acc is None:
        row["rows"] = 0
        row["geometry_checked_rows"] = 0
        row["wkb_scan_complete"] = 0
        row["wkb_scan_scope"] = "not_run_read_error"
        row["geos_scope"] = "not_run_read_error"
        row["geos_eligible_count"] = 0
        row["geos_unmeasured_count"] = 0
        row["geos_check_complete"] = 0
        row["geometry_type_counts"] = ""
        row["geometry_collection_count"] = 0
        row["geometry_collection_pure_polygon_count"] = 0
        row["geometry_collection_mixed_count"] = 0
        row["geometry_collection_conversion_required_count"] = 0
        row["anomaly_unit_count"] = 0
        row["geometry_anomaly_unit_count"] = 0
        row["bbox_anomaly_unit_count"] = 0
        row["anomaly_unit_ids"] = ""
        row["anomaly_samples"] = ""
        row["anomaly_ids_truncated"] = 0
        row["geos_skipped_large_unit_ids"] = ""
        row["geos_skipped_large_ids_truncated"] = 0
        row["unique_unit_ids"] = 0
        row["total_vertices"] = 0
        row["max_vertices"] = 0
        row["geometry_types_observed"] = ""
        return row

    rows_n = int(acc["rows"])
    checked = int(acc["geometry_checked_rows"])
    nonnull_nonempty = rows_n - int(acc["null_geometry_count"]) - int(acc["empty_geometry_count"])
    for k in ("null_geometry_count", "empty_geometry_count", "nonfinite_coord_count",
              "out_of_range_coord_count", "malformed_wkb_count", "invalid_ring_count",
              "invalid_collection_count", "invalid_other_count", "invalid_geometry_count",
              "geos_checked_count", "geos_valid_count", "geos_invalid_count",
              "geos_skipped_large_count", "geos_skipped_invalid_count", "geos_error_count",
              "geos_eligible_count", "geos_unmeasured_count",
              "geometry_collection_count",
              "geometry_collection_pure_polygon_count",
              "geometry_collection_mixed_count",
              "geometry_collection_conversion_required_count",
              "suspicious_bbox_count", "bbox_degenerate_count", "bbox_large_span_count",
              "bbox_antimeridian_count", "bbox_null_island_count",
              "duplicate_unit_id_rows", "missing_unit_id_rows",
              "attribute_mismatch_rows", "null_year_rows"):
        row[k] = int(acc[k])
    row["rows"] = rows_n
    row["geometry_checked_rows"] = checked
    row["wkb_scan_complete"] = 1 if (read_status == "ok" and checked == rows_n) else 0
    if read_status != "ok":
        wkb_scope = "not_run_read_error"
    elif checked == rows_n:
        wkb_scope = "all_rows_structural_wkb"
    else:
        wkb_scope = "partial_rows_structural_wkb"
    row["wkb_scan_scope"] = wkb_scope
    row["geos_check_complete"] = 1 if (
        read_status == "ok"
        and int(acc["geos_unmeasured_count"]) == 0
        and int(acc["geos_error_count"]) == 0
        and int(acc["geos_skipped_large_count"]) == 0
    ) else 0
    row["total_vertices"] = int(acc["total_vertices"])
    row["max_vertices"] = int(acc["max_vertices"])
    row["unique_unit_ids"] = len(acc["seen_unit_ids"])
    row["geometry_types_observed"] = ";".join(sorted(acc["geometry_types"]))
    row["geometry_type_counts"] = ";".join(
        f"{k}={v}" for k, v in sorted(acc["geometry_type_counts"].items()))

    if (read_status != "ok" or nonnull_nonempty <= 0):
        if read_status != "ok":
            scope = "not_run_read_error"
        else:
            scope = "not_applicable_no_nonempty_geometry"
    elif acc["geos_error_count"] > 0:
        scope = "partial_geos_error"
    elif acc["geos_skipped_large_count"] > 0:
        scope = "partial_vertex_budget"
    elif acc["geos_checked_count"] == 0:
        scope = "not_attempted_structural_invalid"
    else:
        scope = "all_eligible_checked_within_vertex_budget"
    row["geos_scope"] = scope
    row["geos_skipped_large_unit_ids"] = ";".join(acc["geos_skip_ids_list"])
    row["geos_skipped_large_ids_truncated"] = 1 if acc["geos_skip_ids_truncated"] else 0

    bx0, by0, bx1, by1 = _format_bbox(acc["bbox"], acc["bbox_any"])
    row["bbox_minx"], row["bbox_miny"], row["bbox_maxx"], row["bbox_maxy"] = bx0, by0, bx1, by1

    row["anomaly_unit_count"] = len(acc["anomaly_ids"])
    row["geometry_anomaly_unit_count"] = len(acc["geometry_anomaly_ids"])
    row["bbox_anomaly_unit_count"] = len(acc["bbox_anomaly_ids"])
    ids = list(acc["anomaly_sample_map"].keys())
    row["anomaly_unit_ids"] = ";".join(ids)
    row["anomaly_samples"] = "; ".join(
        f"{uid}|{'+'.join(sorted(rs))}"
        for uid, rs in list(acc["anomaly_sample_map"].items())[:MAX_SAMPLE_ITEMS]
    )
    row["anomaly_ids_truncated"] = 1 if len(acc["anomaly_ids"]) > MAX_EVIDENCE_ID_IDS else 0
    return row


# ---------------------------------------------------------------------------
# GPKG sidecar (not part of country-year-level CSV; recorded in summary)
# ---------------------------------------------------------------------------
def _parse_gpkg_blob(blob):
    if blob is None or len(blob) < 8 or bytes(blob[:2]) != b"GP":
        raise ValueError("not a GPKG geometry blob")
    flags = blob[3]
    endian = "<" if (flags & 1) else ">"
    env_ind = (flags >> 1) & 0x07
    env_len = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}.get(env_ind)
    if env_len is None:
        raise ValueError(f"bad GPKG envelope indicator {env_ind}")
    srs_id = struct.unpack_from(endian + "i", blob, 4)[0]
    empty_flag = bool(flags & 0x10)
    off = 8 + env_len
    return srs_id, empty_flag, blob[off:]


def audit_gpkg_sidecar(ctx, zf, info, iso3):
    """Audit a small GPKG sidecar (e.g. CHN claim line); never modifies it."""
    import shutil
    data = zf.read(info)
    td = tempfile.mkdtemp(prefix=f"a48-gpkg-{iso3}-", dir=str(ctx["temp_dir"]))
    tmp_path = os.path.join(td, "sidecar.gpkg")
    try:
        with open(tmp_path, "wb") as fh:
            fh.write(data)
        con = sqlite3.connect("file:" + tmp_path.replace("\\", "/") + "?mode=ro", uri=True)
        summary = {"member": info.filename, "bytes": len(data), "tables": [],
                   "geometry_rows": 0, "anomaly_units": 0, "notes": []}
        try:
            rows = con.execute(
                "SELECT table_name, column_name, geometry_type_name, srs_id "
                "FROM gpkg_geometry_columns"
            ).fetchall()
        except Exception as exc:
            summary["notes"].append(f"gpkg_geometry_columns error: {exc}")
            rows = []
        for table, geom_col, geom_type, srs_id in rows:
            tsum = {"table": table, "geometry_column": geom_col,
                    "geometry_type_declared": geom_type, "srs_id": srs_id,
                    "rows": 0, "anomaly_units": [], "bbox": None}
            try:
                q = f'SELECT rowid, "{geom_col}" FROM "{table}"'
                for fid, blob in con.execute(q):
                    tsum["rows"] += 1
                    summary["geometry_rows"] += 1
                    try:
                        blob_srs, empty_flag, wkb = _parse_gpkg_blob(blob)
                        res = analyze_wkb(wkb)
                        problems = []
                        if empty_flag or res["empty"]:
                            problems.append("empty_geometry")
                        if res["malformed"]:
                            problems.append("malformed_wkb")
                        if res["nonfinite"]:
                            problems.append("nonfinite_coordinate")
                        if res["invalid_ring"] or res["invalid_collection"] or res["invalid_other"]:
                            problems.append("invalid_structure")
                        if res["bbox"]:
                            flags, out_range, suspicious = _bbox_suspicious(res["bbox"], res["has_area"])
                            if out_range:
                                problems.append("out_of_range_coordinate")
                            if suspicious:
                                problems.append("suspicious_bbox")
                        geos_reason = ""
                        if (not problems and not res["empty"] and shapely is not None
                                and res["vertices"] <= ctx["geos_max_vertices"]
                                and res["wkb_bytes"] <= ctx["geos_max_bytes"]):
                            try:
                                g = shapely.from_wkb(wkb)
                                if not bool(shapely.is_valid(g)):
                                    geos_reason = str(shapely.is_valid_reason(g))
                                    problems.append("geos_invalid")
                                del g
                            except Exception as exc:
                                geos_reason = f"GEOS exception: {exc}"
                                problems.append("geos_error")
                        if problems:
                            tsum["anomaly_units"].append({"fid": fid, "reasons": problems,
                                                          "bbox": res["bbox"],
                                                          "geometry_type": res["geometry_type"],
                                                          "vertices": res["vertices"],
                                                          "geos_reason": geos_reason})
                    except Exception as exc:
                        tsum["anomaly_units"].append({"fid": fid, "reasons": [f"gpkg_parse_error:{exc}"]})
            except Exception as exc:
                tsum["notes"] = [f"read error: {exc}"]
            tsum["anomaly_count"] = len(tsum["anomaly_units"])
            tsum["anomaly_units"] = tsum["anomaly_units"][:20]
            summary["tables"].append(tsum)
            summary["anomaly_units"] += tsum["anomaly_count"]
        con.close()
        return summary
    finally:
        shutil.rmtree(td, ignore_errors=True)


# ---------------------------------------------------------------------------
# Package audit
# ---------------------------------------------------------------------------
def _safe_error(exc):
    s = f"{type(exc).__name__}: {exc}"
    return s.replace("\r", " ").replace("\n", " ")[:400]


def audit_package(ctx, iso3, zip_path, manifest_iso, coverage, cov_years):
    """Scan all Parquet members in one country package; return (rows, summary)."""
    logger = ctx["logger"]
    rows = []
    summary = {
        "iso3": iso3, "zip_path": str(zip_path), "zip_present": zip_path.is_file(),
        "zip_bytes": zip_path.stat().st_size if zip_path.is_file() else None,
        "parquet_members": 0, "parquet_rows_read": 0,
        "sidecars": [], "member_errors": [], "empty_members": [],
        "elapsed_sec": 0.0, "peak_rss_mib": 0.0, "members": [],
    }
    t0 = time.time()
    pkg_peak = rss_mib()

    def track_peak():
        nonlocal pkg_peak
        r = rss_mib()
        if r > pkg_peak:
            pkg_peak = r
        if r > ctx["peak_rss_mib"]:
            ctx["peak_rss_mib"] = r

    all_cov_years = cov_years
    expected_by_level = {}
    for (iso, lvl), yrs in all_cov_years.items():
        if iso == iso3:
            expected_by_level[lvl] = set(yrs)
    manifest_by_member = manifest_iso or {}

    def expected_years_for(level, member_name):
        ey = set(expected_by_level.get(level, set()))
        mm = manifest_by_member.get(member_name)
        if mm:
            ey.update(mm.get("years", []))
        return ey

    def add_error_rows_for_member(member_name, level, error_text, meta=None):
        man = manifest_by_member.get(member_name)
        expected = sorted(expected_years_for(level, member_name))
        if not expected:
            expected = [-1]
        mm_rows_match = None
        if man is not None and man.get("n_rows") is not None:
            mm_rows_match = (0 == man["n_rows"])
        for yr in expected:
            rows.append(make_row(
                iso3, level, yr, member_name, None, meta, ctx, coverage, man,
                mm_rows_match, set(expected_years_for(level, member_name)),
                "error", error_text))

    if not zip_path.is_file():
        summary["member_errors"].append({"member": "*", "error": "zip missing"})
        logger.log(f"READ_ERROR {iso3} zip missing: {zip_path}")
        levels = set(expected_by_level.keys())
        for lvl in levels or {"adm0"}:
            add_error_rows_for_member("", lvl, "country ZIP missing")
    else:
        try:
            zf = zipfile.ZipFile(zip_path, "r")
        except Exception as exc:
            err = _safe_error(exc)
            summary["member_errors"].append({"member": "*", "error": err})
            logger.log(f"READ_ERROR {iso3} zip open failed: {err}")
            for lvl in (set(expected_by_level.keys()) or {"adm0"}):
                add_error_rows_for_member("", lvl, f"zip open failed: {err}")
            zf = None
        if zf is not None:
            try:
                infos = zf.infolist()
                pq_infos = sorted(
                    [i for i in infos if i.filename.lower().endswith(".parquet")],
                    key=lambda x: x.filename.lower())
                sidecar_infos = [i for i in infos
                                 if i.filename.lower().endswith((".gpkg", ".geojson", ".shp", ".fgb"))]
                summary["parquet_members"] = len(pq_infos)
                seen_pq_names = set()
                member_rows_by_name = {}

                for info in pq_infos:
                    member_name = os.path.basename(info.filename)
                    seen_pq_names.add(member_name)
                    m = LEVEL_RE.match(member_name)
                    level = m.group(2).lower() if m else "unknown"
                    man = manifest_by_member.get(member_name)
                    expected = sorted(expected_years_for(level, member_name)) if level != "unknown" else []
                    if not expected and man:
                        expected = sorted(man.get("years", []))
                    t_mem = time.time()
                    try:
                        accs, meta, nread = scan_member(ctx, iso3, zip_path, info, level,
                                                        ctx["emit_evidence"])
                        track_peak()
                        member_total = sum(a["rows"] for a in accs.values())
                        summary["parquet_rows_read"] += member_total
                        mm_match = None
                        if man is not None and man.get("n_rows") is not None:
                            mm_match = (member_total == man["n_rows"])
                        for (klvl, year), acc in sorted(accs.items(),
                                                         key=lambda kv: (LEVEL_RANK.get(kv[0][0], 99), kv[0][1])):
                            rows.append(make_row(
                                iso3, klvl, year, member_name, acc, meta, ctx, coverage, man,
                                mm_match, set(expected), "ok", ""))
                            member_rows_by_name[member_name] = member_rows_by_name.get(member_name, 0) + 1
                        # expected years that yielded no rows
                        actual_years = {y for (_l, y) in accs}
                        missing_years = [y for y in expected if y not in actual_years]
                        for yr in missing_years:
                            rows.append(make_row(
                                iso3, level, yr, member_name, None, meta, ctx, coverage, man,
                                mm_match, set(expected), "error",
                                "expected year has no rows in parquet"))
                            member_rows_by_name[member_name] = member_rows_by_name.get(member_name, 0) + 1
                        if not accs and not expected:
                            # A valid Parquet member with zero rows and no expected
                            # country-year key (e.g. an empty ADM2 layer present in
                            # the package/manifest with n_rows=0) is not a read error
                            # and has no country-year-level row.  Record it as an
                            # empty package member instead of inventing year=-1.
                            summary["empty_members"].append({"member": member_name, "level": level})
                            logger.log(f"EMPTY_MEMBER {iso3} {member_name} rows=0 expected_years=none")
                        summary["members"].append({
                            "member": member_name, "level": level, "rows": member_total,
                            "rows_read": nread, "expected_years": expected,
                            "crs_present": meta.get("crs_present") if meta else None,
                            "geos_skipped_large": sum(a["geos_skipped_large_count"] for a in accs.values()),
                            "anomaly_units": sum(len(a["anomaly_ids"]) for a in accs.values()),
                            "elapsed_sec": round(time.time() - t_mem, 3),
                        })
                    except MemoryGuardError:
                        raise
                    except Exception as exc:
                        err = _safe_error(exc)
                        summary["member_errors"].append({"member": member_name, "error": err})
                        logger.log(f"READ_ERROR {iso3} {member_name}: {err}")
                        add_error_rows_for_member(member_name, level, f"member read failed: {err}", None)
                        member_rows_by_name[member_name] = member_rows_by_name.get(member_name, 0) + 1
                    track_peak()
                    logger.log(
                        f"MEMBER {iso3} {member_name} rows={member_rows_by_name.get(member_name, 0)} "
                        f"sec={time.time() - t_mem:.1f} rss={rss_mib():.0f}MiB"
                    )

                # Manifest members that are absent from the ZIP.
                for member_name, man in sorted(manifest_by_member.items()):
                    if member_name in seen_pq_names:
                        continue
                    lvl = man.get("level", "unknown")
                    err = "manifest parquet member absent from ZIP"
                    summary["member_errors"].append({"member": member_name, "error": err})
                    logger.log(f"READ_ERROR {iso3} {member_name}: {err}")
                    add_error_rows_for_member(member_name, lvl, err, None)

                # Any coverage year/level for this ISO that still has no row.
                existing_keys = {(r["level"].lower(), int(r["year"])) for r in rows if r["year"] != ""}
                for lvl in sorted(expected_by_level):
                    for yr in sorted(expected_by_level[lvl]):
                        if (lvl, yr) in existing_keys:
                            continue
                        man_name = None
                        man = None
                        for mn, mi in manifest_by_member.items():
                            if mi.get("level") == lvl:
                                man_name, man = mn, mi
                                break
                        member_name = man_name or f"{iso3}_{lvl}_timeseries.parquet"
                        rows.append(make_row(
                            iso3, lvl, yr, member_name, None, None, ctx, coverage, man,
                            (0 == man["n_rows"]) if (man and man.get("n_rows") is not None) else None,
                            set(expected_by_level.get(lvl, set())), "error",
                            "coverage year has no rows in package"))
                        logger.log(f"READ_ERROR {iso3} coverage key missing: {lvl} {yr}")

                for s_info in sidecar_infos:
                    if s_info.filename.lower().endswith(".gpkg"):
                        try:
                            sres = audit_gpkg_sidecar(ctx, zf, s_info, iso3)
                            summary["sidecars"].append(sres)
                            logger.log(f"SIDECAR {iso3} {s_info.filename} rows={sres.get('geometry_rows')} "
                                       f"anomalies={sres.get('anomaly_units')}")
                        except Exception as exc:
                            summary["sidecars"].append({"member": s_info.filename,
                                                        "error": _safe_error(exc)})
                            logger.log(f"SIDECAR_ERROR {iso3} {s_info.filename}: {_safe_error(exc)}")
                    else:
                        summary["sidecars"].append({"member": s_info.filename,
                                                    "note": "non-GPKG geometry sidecar not parsed"})
            finally:
                try:
                    zf.close()
                except Exception:
                    pass

    summary["elapsed_sec"] = round(time.time() - t0, 3)
    summary["peak_rss_mib"] = round(max(pkg_peak, ctx["peak_rss_mib"]), 1)
    return rows, summary


# ---------------------------------------------------------------------------
# Checkpoint / evidence / CSV assembly
# ---------------------------------------------------------------------------
def _atomic_write_json(path: Path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(obj, fh, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, path)


def _settings_fingerprint(args, data_root, coverage_path):
    try:
        ms = (Path(data_root) / "manifest.csv").stat()
        manifest_sig = [ms.st_size, ms.st_mtime_ns]
    except Exception:
        manifest_sig = None
    try:
        cs = Path(coverage_path).stat() if coverage_path and Path(coverage_path).is_file() else None
        coverage_sig = [cs.st_size, cs.st_mtime_ns] if cs else None
    except Exception:
        coverage_sig = None
    payload = {
        "script_version": SCRIPT_VERSION, "audit_version": AUDIT_VERSION,
        "geos_max_vertices": args.geos_max_vertices,
        "geos_max_bytes": args.geos_max_bytes,
        "batch_rows": args.batch_rows, "batch_rows_set": args.batch_rows is not None,
        "data_root": str(Path(data_root).resolve()),
        "manifest_sig": manifest_sig, "coverage_sig": coverage_sig,
        "coverage": str(Path(coverage_path).resolve()) if coverage_path else None,
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()


def _load_checkpoint(checkpoint_dir: Path, iso3, zip_path, fingerprint):
    path = checkpoint_dir / f"{iso3}.json"
    if not path.is_file():
        return None
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None
    if doc.get("script_version") != SCRIPT_VERSION or doc.get("fingerprint") != fingerprint:
        return None
    if not doc.get("completed"):
        return None
    if zip_path is not None and Path(zip_path).is_file():
        st = Path(zip_path).stat()
        if doc.get("zip_size") != st.st_size or doc.get("zip_mtime_ns") != st.st_mtime_ns:
            return None
    else:
        if doc.get("zip_present"):
            return None
    ev = checkpoint_dir / f"{iso3}.evidence.jsonl"
    if not ev.is_file():
        return None
    return doc


def _write_checkpoint(checkpoint_dir: Path, iso3, zip_path, fingerprint, rows, summary):
    st = Path(zip_path).stat() if (zip_path is not None and Path(zip_path).is_file()) else None
    doc = {
        "script_version": SCRIPT_VERSION, "fingerprint": fingerprint,
        "iso3": iso3, "completed": True,
        "zip_present": bool(st), "zip_size": st.st_size if st else None,
        "zip_mtime_ns": st.st_mtime_ns if st else None,
        "rows": rows, "summary": summary,
    }
    _atomic_write_json(checkpoint_dir / f"{iso3}.json", doc)


def _inventory(data_root: Path, manifest, coverage):
    countries_dir = Path(data_root) / "countries"
    zips = {p.stem.upper(): p for p in sorted(countries_dir.glob("*.zip"))}
    manifest_isos = set(manifest)
    coverage_isos = {iso for (iso, _l, _y) in coverage}
    all_isos = set(zips) | manifest_isos | coverage_isos
    return zips, sorted(all_isos)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data-root", type=Path, required=True,
                    help="published data root containing countries/*.zip and manifest.csv")
    ap.add_argument("--output", type=Path, default=DEFAULT_OUTPUT,
                    help="public CSV output path (default: site/open-data/v1.1-geometry-quality.csv)")
    ap.add_argument("--temp-dir", type=Path, default=DEFAULT_TEMP,
                    help="temporary/log directory (never inside data-root)")
    ap.add_argument("--coverage", type=Path, default=DEFAULT_COVERAGE,
                    help="optional v1.1-country-year-coverage.csv for reconciliation")
    ap.add_argument("--sample", default=None,
                    help="comma ISO3 list for a non-census run (labeled NOT_FULL)")
    ap.add_argument("--iso-list-file", type=Path, default=None,
                    help="newline ISO3 list for a non-census run")
    ap.add_argument("--resume", action="store_true",
                    help="reuse valid per-country checkpoints in temp-dir/checkpoints")
    ap.add_argument("--clean-checkpoints", action="store_true",
                    help="remove checkpoint files before scanning (still keeps logs)")
    ap.add_argument("--batch-rows", type=int, default=None,
                    help="override per-level batch rows (small batches by default)")
    ap.add_argument("--geos-max-vertices", type=int, default=50000,
                    help="skip GEOS is_valid above this vertex count (still structural-scan)")
    ap.add_argument("--geos-max-bytes", type=int, default=8_000_000,
                    help="skip GEOS is_valid above this WKB byte size")
    ap.add_argument("--mem-soft-mib", type=float, default=2560.0)
    ap.add_argument("--mem-hard-mib", type=float, default=3072.0)
    ap.add_argument("--log", type=Path, default=None,
                    help="log path (default: temp-dir/audit_geometry_quality.log)")
    ap.add_argument("--no-log-file", action="store_true")
    args = ap.parse_args(argv)

    data_root = Path(args.data_root)
    output = Path(args.output)
    temp_dir = Path(args.temp_dir)
    validate_paths(data_root, output, temp_dir)
    install_runtime(temp_dir)
    # re-confirm after installing runtime
    validate_paths(data_root, output, temp_dir)

    checkpoint_dir = temp_dir / "checkpoints"
    checkpoint_dir.mkdir(parents=True, exist_ok=True)
    evidence_final = temp_dir / "audit_geometry_quality_evidence.jsonl"
    summary_path = temp_dir / "audit_geometry_quality_summary.json"
    log_path = None if args.no_log_file else (args.log or (temp_dir / "audit_geometry_quality.log"))
    logger = Logger(log_path)
    try:
        if args.clean_checkpoints:
            for p in list(checkpoint_dir.glob("*.json")) + list(checkpoint_dir.glob("*.jsonl")):
                try:
                    p.unlink()
                except OSError:
                    pass
            logger.log(f"checkpoints cleaned under {checkpoint_dir}")

        coverage_path = args.coverage if args.coverage and Path(args.coverage).is_file() else None
        manifest = parse_manifest(data_root)
        coverage = load_coverage(coverage_path)
        cov_years = coverage_years(coverage)
        zips, all_isos = _inventory(data_root, manifest, coverage)

        want = None
        sample_mode = False
        if args.sample:
            want = {x.strip().upper() for x in args.sample.split(",") if x.strip()}
            sample_mode = True
        elif args.iso_list_file:
            want = {l.strip().upper() for l in Path(args.iso_list_file).read_text(encoding="utf-8").splitlines() if l.strip()}
            sample_mode = True
        scope_isos = sorted(i for i in all_isos if (want is None or i in want))
        missing_zips = [i for i in scope_isos if i not in zips]

        batch_rows = dict({"adm0": 1, "adm1": 4, "adm2": 32, "adm3": 32, "default": 32})
        if args.batch_rows:
            batch_rows = {k: int(args.batch_rows) for k in batch_rows}
        fingerprint = _settings_fingerprint(args, data_root, coverage_path)

        ctx = {
            "logger": logger, "temp_dir": temp_dir, "checkpoint_dir": checkpoint_dir,
            "peak_rss_mib": rss_mib(), "mem_soft_mib": float(args.mem_soft_mib),
            "mem_hard_mib": float(args.mem_hard_mib), "soft_warned": False,
            "geos_max_vertices": int(args.geos_max_vertices),
            "geos_max_bytes": int(args.geos_max_bytes),
            "batch_rows": batch_rows, "batch_rows_set": args.batch_rows is not None,
            "force_batch_one": False, "psutil_missing": psutil is None,
            "emit_evidence": None,
        }
        if psutil is None:
            logger.log("WARNING psutil unavailable: RSS memory guard disabled")

        t_start = time.time()
        n_parquet = 0
        for iso in all_isos:
            zp = zips.get(iso)
            if zp is None:
                continue
            try:
                with zipfile.ZipFile(zp, "r") as z:
                    n_parquet += sum(1 for i in z.infolist() if i.filename.lower().endswith(".parquet"))
            except Exception:
                pass
        logger.log(
            f"START audit={SCRIPT_VERSION} data_root={data_root.resolve()} "
            f"output={output.resolve()} temp={temp_dir.resolve()} "
            f"zips={len(zips)} manifest_isos={len(manifest)} coverage_isos={len({i for i,_,_ in coverage})} "
            f"coverage_keys={len(coverage)} parquet_members={n_parquet} "
            f"scope_isos={len(scope_isos)} scope={'sample' if sample_mode else 'census'} "
            f"rss={rss_mib():.1f}MiB hard={args.mem_hard_mib}MiB"
        )
        logger.log(f"DETAIL manifest_members={sum(len(v) for v in manifest.values())} "
                   f"geos_max_vertices={args.geos_max_vertices} geos_max_bytes={args.geos_max_bytes} "
                   f"batch_rows={batch_rows} fingerprint={fingerprint[:16]}")

        all_rows = []
        all_summaries = []
        reused = 0
        processed = 0
        for idx, iso3 in enumerate(scope_isos, 1):
            zp = zips.get(iso3)
            ck = _load_checkpoint(checkpoint_dir, iso3, zp, fingerprint) if args.resume else None
            if ck is not None:
                rows = ck.get("rows", [])
                summary = ck.get("summary", {})
                reused += 1
                logger.log(f"RESUME [{idx}/{len(scope_isos)}] {iso3} rows={len(rows)}")
            else:
                # Evidence is written to a temp file and published only after a
                # completed package scan; a failure never leaves a fake checkpoint.
                ev_tmp = checkpoint_dir / f"{iso3}.evidence.tmp"
                ev_final = checkpoint_dir / f"{iso3}.evidence.jsonl"
                with open(ev_tmp, "w", encoding="utf-8") as evfh:
                    def emit(record, _fh=evfh):
                        _fh.write(json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n")
                    # attach to ctx for tests/instrumentation; scan uses the direct arg
                    ctx["emit_evidence"] = emit
                    rows, summary = audit_package(ctx, iso3, zp, manifest.get(iso3, {}),
                                                  coverage, cov_years) if zp is not None else (
                        _package_without_zip(ctx, iso3, manifest.get(iso3, {}), coverage, cov_years))
                os.replace(ev_tmp, ev_final)
                _write_checkpoint(checkpoint_dir, iso3, zp, fingerprint, rows, summary)
                processed += 1
                logger.log(
                    f"PACKAGE [{idx}/{len(scope_isos)}] {iso3} rows={len(rows)} "
                    f"sec={summary.get('elapsed_sec', 0)} rss={rss_mib():.0f}MiB "
                    f"peak={ctx['peak_rss_mib']:.0f}MiB errors={len(summary.get('member_errors', []))}"
                )
            all_rows.extend(rows)
            all_summaries.append(summary)
            # Free row references promptly.
            rows = None

        # Merge per-package evidence into one JSONL in temp for convenient inspection.
        with open(evidence_final, "w", encoding="utf-8") as out_ev:
            for iso3 in scope_isos:
                evp = checkpoint_dir / f"{iso3}.evidence.jsonl"
                if evp.is_file():
                    with open(evp, "r", encoding="utf-8") as inf:
                        for line in inf:
                            out_ev.write(line)

        scope_label = _scope_label(scope_isos, zips, missing_zips, sample_mode, all_rows)
        for r in all_rows:
            r["scan_scope"] = scope_label

        # Ensure every coverage key in scope is represented, even for missing zips.
        row_keys = {(r["iso3"], r["level"].lower(), int(r["year"])) for r in all_rows if r["year"] != ""}
        missing_cov_rows = 0
        for iso3 in scope_isos:
            for lvl in sorted({l for (i, l, _y) in coverage if i == iso3}):
                for yr in sorted(cov_years.get((iso3, lvl), [])):
                    if (iso3, lvl, yr) in row_keys:
                        continue
                    man_name = None
                    man = None
                    for mn, mi in manifest.get(iso3, {}).items():
                        if mi.get("level") == lvl:
                            man_name, man = mn, mi
                            break
                    member_name = man_name or f"{iso3}_{lvl}_timeseries.parquet"
                    all_rows.append(make_row(
                        iso3, lvl, yr, member_name, None, None, ctx, coverage, man,
                        (0 == man["n_rows"]) if (man and man.get("n_rows") is not None) else None,
                        set(cov_years.get((iso3, lvl), [])), "error",
                        "coverage year missing from audit package output"))
                    missing_cov_rows += 1
                    row_keys.add((iso3, lvl, yr))

        def sort_key(r):
            try:
                yr = int(r["year"])
            except Exception:
                yr = 999999
            return (r["iso3"], LEVEL_RANK.get(str(r["level"]).lower(), 99),
                    yr, r.get("parquet_member", ""))
        all_rows.sort(key=sort_key)

        # CSV is written atomically from temp-dir via same-volume replace.
        tmp_csv = temp_dir / "v1.1-geometry-quality.csv.tmp"
        with open(tmp_csv, "w", encoding="utf-8", newline="") as fh:
            writer = csv.DictWriter(fh, fieldnames=CSV_COLUMNS, extrasaction="ignore")
            writer.writeheader()
            for r in all_rows:
                writer.writerow({c: r.get(c, "") for c in CSV_COLUMNS})
        try:
            os.replace(tmp_csv, output)
        except OSError:
            # Cross-device fallback: same-dir temp replace.
            import shutil
            staging = output.with_name(".v1.1-geometry-quality.csv.tmp")
            shutil.copyfile(tmp_csv, staging)
            os.replace(staging, output)
            try:
                os.remove(tmp_csv)
            except OSError:
                pass

        elapsed = time.time() - t_start
        # Totals for summary/report.
        def isum(col):
            return sum(int(r.get(col) or 0) for r in all_rows)
        error_rows = [r for r in all_rows if r.get("read_status") != "ok"]
        totals = {
            "rows": isum("rows"), "error_rows": len(error_rows),
            "null_geometry_count": isum("null_geometry_count"),
            "empty_geometry_count": isum("empty_geometry_count"),
            "nonfinite_coord_count": isum("nonfinite_coord_count"),
            "out_of_range_coord_count": isum("out_of_range_coord_count"),
            "malformed_wkb_count": isum("malformed_wkb_count"),
            "invalid_ring_count": isum("invalid_ring_count"),
            "invalid_collection_count": isum("invalid_collection_count"),
            "invalid_other_count": isum("invalid_other_count"),
            "invalid_geometry_count": isum("invalid_geometry_count"),
            "geos_checked_count": isum("geos_checked_count"),
            "geos_valid_count": isum("geos_valid_count"),
            "geos_invalid_count": isum("geos_invalid_count"),
            "geos_skipped_large_count": isum("geos_skipped_large_count"),
            "geos_skipped_invalid_count": isum("geos_skipped_invalid_count"),
            "geos_error_count": isum("geos_error_count"),
            "geos_eligible_count": isum("geos_eligible_count"),
            "geos_unmeasured_count": isum("geos_unmeasured_count"),
            "geometry_collection_count": isum("geometry_collection_count"),
            "geometry_collection_pure_polygon_count": isum("geometry_collection_pure_polygon_count"),
            "geometry_collection_mixed_count": isum("geometry_collection_mixed_count"),
            "geometry_collection_conversion_required_count": isum("geometry_collection_conversion_required_count"),
            "suspicious_bbox_count": isum("suspicious_bbox_count"),
            "bbox_degenerate_count": isum("bbox_degenerate_count"),
            "bbox_large_span_count": isum("bbox_large_span_count"),
            "bbox_antimeridian_count": isum("bbox_antimeridian_count"),
            "bbox_null_island_count": isum("bbox_null_island_count"),
            "total_vertices": isum("total_vertices"),
            "anomaly_unit_count_sum": isum("anomaly_unit_count"),
            "unique_anomaly_unit_ids_across_rows": len({
                uid for r in all_rows for uid in (r.get("anomaly_unit_ids") or "").split(";") if uid
            }),
        }
        empty_members = [
            {"iso3": s.get("iso3", ""), **em}
            for s in all_summaries for em in s.get("empty_members", [])
        ]
        cum_peak = max([ctx["peak_rss_mib"]] +
                       [float(s.get("peak_rss_mib") or 0.0) for s in all_summaries])
        pkg_elapsed_sum = sum(float(s.get("elapsed_sec") or 0.0) for s in all_summaries)
        wkb_scan_all_complete = int(bool(all_rows) and all(
            int(r.get("wkb_scan_complete") or 0) == 1 for r in all_rows))
        geos_check_all_complete = int(bool(all_rows) and all(
            int(r.get("geos_check_complete") or 0) == 1 for r in all_rows))
        summary_doc = {
            "script_version": SCRIPT_VERSION, "audit_version": AUDIT_VERSION,
            "generated": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
            "scan_scope": scope_label, "coverage_complete": not sample_mode,
            "sample_mode": bool(sample_mode), "scope_isos": list(scope_isos),
            "wkb_scan_complete_all_rows": wkb_scan_all_complete,
            "geos_check_complete_all_rows": geos_check_all_complete,
            "data_root": str(data_root.resolve()), "output": str(output.resolve()),
            "temp_dir": str(temp_dir.resolve()),
            "packages_in_scope": len(scope_isos), "packages_in_inventory": len(zips),
            "packages_reused_checkpoint": reused, "packages_processed": processed,
            "parquet_members_in_scope": sum(int(s.get("parquet_members") or 0) for s in all_summaries),
            "empty_parquet_member_count": len(empty_members),
            "empty_parquet_members": empty_members,
            "coverage_keys": len(coverage),
            "coverage_features_sum": sum(coverage.values()),
            "output_rows": len(all_rows), "elapsed_sec": round(elapsed, 2),
            "package_elapsed_sec_sum": round(pkg_elapsed_sum, 2),
            "peak_rss_mib": round(cum_peak, 1),
            "peak_rss_mib_this_invocation": round(ctx["peak_rss_mib"], 1),
            "end_rss_mib": round(rss_mib(), 1),
            "geos_max_vertices": int(args.geos_max_vertices),
            "geos_max_bytes": int(args.geos_max_bytes),
            "mem_soft_mib": float(args.mem_soft_mib), "mem_hard_mib": float(args.mem_hard_mib),
            "batch_rows": batch_rows, "fingerprint": fingerprint,
            "missing_zips": missing_zips, "missing_cov_rows_added": missing_cov_rows,
            "totals": totals,
            "member_errors": [e for s in all_summaries for e in s.get("member_errors", [])],
            "sidecars": [sc for s in all_summaries for sc in s.get("sidecars", [])],
        }
        _atomic_write_json(summary_path, summary_doc)
        logger.log(
            f"DONE scope={scope_label} packages={len(scope_isos)} rows={len(all_rows)} "
            f"parquet_rows={totals['rows']} error_rows={totals['error_rows']} "
            f"elapsed_sec={elapsed:.1f} peak_rss={ctx['peak_rss_mib']:.0f}MiB end_rss={rss_mib():.0f}MiB "
            f"output={output} summary={summary_path}"
        )
        logger.log("TOTALS " + json.dumps(totals, ensure_ascii=False, separators=(",", ":")))
        logger.log(f"EMPTY_PARQUET_MEMBERS count={len(empty_members)} "
                   + json.dumps(empty_members, ensure_ascii=False)[:2000])
        if summary_doc["member_errors"]:
            logger.log("MEMBER_ERRORS " + json.dumps(summary_doc["member_errors"], ensure_ascii=False)[:2000])
        return 0
    except MemoryGuardError as exc:
        logger.log(f"MEMORY_GUARD_ABORT {exc} rss={rss_mib():.1f}MiB; no CSV published")
        return 3
    finally:
        logger.close()


def _package_without_zip(ctx, iso3, manifest_iso, coverage, cov_years):
    """Create error rows (and empty evidence) when a ZIP is absent in scope."""
    logger = ctx["logger"]
    rows = []
    summary = {"iso3": iso3, "zip_present": False, "zip_bytes": None, "parquet_members": 0,
               "parquet_rows_read": 0, "sidecars": [], "members": [],
               "empty_members": [],
               "member_errors": [{"member": "*", "error": "zip missing"}],
               "elapsed_sec": 0.0, "peak_rss_mib": round(rss_mib(), 1)}
    exp_by_level = {}
    for (iso, lvl, yr) in coverage:
        if iso == iso3:
            exp_by_level.setdefault(lvl, []).append(yr)
    man_by_member = manifest_iso or {}
    for lvl in sorted(set(exp_by_level) | {mi.get("level") for mi in man_by_member.values()}):
        man_name = None
        man = None
        for mn, mi in man_by_member.items():
            if mi.get("level") == lvl:
                man_name, man = mn, mi
                break
        member_name = man_name or f"{iso3}_{lvl}_timeseries.parquet"
        years = set(exp_by_level.get(lvl, []))
        if man:
            years.update(man.get("years", []))
        if not years:
            years = {-1}
        for yr in sorted(years):
            rows.append(make_row(iso3, lvl, yr, member_name, None, None, ctx, coverage, man,
                                 (0 == man["n_rows"]) if (man and man.get("n_rows") is not None) else None,
                                 years, "error", "country ZIP missing"))
    logger.log(f"READ_ERROR {iso3} zip missing")
    return rows, summary


def _scope_label(scope_isos, zips, missing_zips, sample_mode, all_rows):
    if sample_mode:
        return f"sample_subset_{len(scope_isos)}_packages_NOT_FULL"
    has_errors = isinstance(all_rows, list) and any(r.get("read_status") != "ok" for r in all_rows)
    if missing_zips or has_errors:
        return f"census_attempted_{len(scope_isos)}_packages_WITH_READ_ERRORS"
    return f"census_all_{len(scope_isos)}_packages_full_wkb_scan"


if __name__ == "__main__":
    sys.exit(main())
