#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Regression tests for audit_geometry_quality.py (T06, schema v2).

Run:
  python -I -B -X utf8 scripts/site_data/test_audit_geometry_quality.py \
      [--temp-dir DIR]

The test is self-contained and writes only under --temp-dir (default: the
caller's TEMP/TMP env var or system temp; override on the command line).

Coverage:
  1. Direct ``analyze_wkb`` tests:
     - legal pure-polygon GeometryCollection (Polygon/MultiPolygon/nested GC)
       is NOT flagged as invalid_collection, preserves top-level type identity,
       and is counted as conversion-required (not anomalous);
     - nested GeometryCollection containing MultiPolygon + LineString + Point
       (and deeper nesting) IS flagged invalid_collection with
       ``collection_non_polygon_child``;
     - MultiPolygon containing a GeometryCollection child is flagged
       ``collection_wrong_child_type``;
     - MYS-like Polygon+LineString GeometryCollection is detected structurally
       without requiring GEOS.
  2. End-to-end synthetic data-root run mirroring the targeted EST/ABW/global
     ADM0 2000 sample (EST, ABW, AAA, plus missing-zip BBB):
     - legacy CSV columns stay in their historical order and the new scope /
       missing fields are appended;
     - historical manifest identity fields (manifest_member_rows,
       manifest_rows_match, expected_year_listed, coverage_match) stay intact;
     - WKB row scan and budgeted GEOS check are reported separately:
       a large structurally-valid polygon is skipped by GEOS only, with
       geos_eligible_count=1, geos_unmeasured_count=1,
       geos_check_complete=0 while wkb_scan_complete=1;
     - a legal pure-polygon collection passes GEOS; a nested collection with
       non-polygon parts is structurally invalid and counted;
     - a GEOS-invalid overlapping MultiPolygon is checked and reported;
     - read-error/missing-zip rows keep manifest fields and explicit
       not_run_read_error scope fields.
"""
from __future__ import annotations

import argparse
import csv
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
AUDIT_SCRIPT = SCRIPT_DIR / "audit_geometry_quality.py"

LEGACY_COLUMNS = [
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
]
NEW_COLUMNS = [
    "geos_byte_budget", "geos_eligible_count", "geos_unmeasured_count",
    "geos_check_complete", "wkb_scan_scope", "manifest_member_present",
    "geometry_type_counts", "geometry_collection_count",
    "geometry_collection_pure_polygon_count",
    "geometry_collection_mixed_count",
    "geometry_collection_conversion_required_count",
]


def fail(message: str) -> None:
    raise AssertionError(message)


def load_module():
    spec = importlib.util.spec_from_file_location("audit_geometry_quality", AUDIT_SCRIPT)
    if spec is None or spec.loader is None:
        fail(f"cannot load {AUDIT_SCRIPT}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_analyze_wkb_collections() -> None:
    import numpy as np
    from shapely.geometry import (
        GeometryCollection,
        LineString,
        MultiLineString,
        MultiPoint,
        MultiPolygon,
        Point,
        Polygon,
    )
    from shapely import to_wkb

    mod = load_module()
    mod.np = np

    def sq(x0, y0, x1, y1):
        return Polygon([(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)])

    p1 = sq(0, 0, 1, 1)
    p2 = sq(2, 0, 3, 1)
    p3 = sq(4, 0, 5, 1)
    line = LineString([(0, 0), (2, 2)])
    point = Point(0.5, 0.5)

    legal_gc = GeometryCollection([
        p1,
        MultiPolygon([p2]),
        GeometryCollection([MultiPolygon([p3])]),
    ])
    r = mod.analyze_wkb(to_wkb(legal_gc))
    if r["malformed"] is not None:
        fail(f"legal pure-polygon GeometryCollection malformed: {r['malformed']}")
    if r["invalid_collection"] or r["invalid_ring"] or r["nonfinite"]:
        fail(f"legal pure-polygon GeometryCollection flagged: {r}")
    if not r["has_area"]:
        fail("legal pure-polygon GeometryCollection must report has_area")
    if r["geometry_type"] != "GeometryCollection":
        fail(f"unexpected top geometry_type: {r['geometry_type']!r}")
    if not r["geometry_collection"]:
        fail("top-level pure GeometryCollection flag missing")
    if not r["geometry_collection_pure_polygon"] or r["geometry_collection_mixed"]:
        fail(f"pure GC classification wrong: {r}")
    # Pure-polygon GC is valid WKB but still needs polygon conversion for
    # Shapefile/polygon-only consumers.
    if not r["geometry_collection_conversion_required"]:
        fail("pure-polygon GC must be counted as conversion-required")

    nested_line = GeometryCollection([
        MultiPolygon([p1]),
        GeometryCollection([line, point]),
    ])
    r = mod.analyze_wkb(to_wkb(nested_line))
    if not r["invalid_collection"]:
        fail("nested MultiPolygon+LineString+Point GeometryCollection not flagged")
    if "collection_non_polygon_child" not in r["reasons"]:
        fail(f"missing collection_non_polygon_child reason: {r['reasons']}")
    if not r["geometry_collection_mixed"] or r["geometry_collection_pure_polygon"]:
        fail(f"mixed GC classification wrong: {r}")
    if not r["geometry_collection_conversion_required"]:
        fail("mixed GC must also be counted as conversion-required")

    # Three-level nesting with non-polygon members must still be detected.
    deep = GeometryCollection([
        GeometryCollection([
            GeometryCollection([MultiPoint([point]), p1]),
        ]),
    ])
    r = mod.analyze_wkb(to_wkb(deep))
    if not r["invalid_collection"]:
        fail("deeply nested non-polygon collection not flagged")
    if "collection_non_polygon_child" not in r["reasons"]:
        fail(f"missing deep nested reason: {r['reasons']}")

    mls = GeometryCollection([
        GeometryCollection([MultiLineString([[(0, 0), (1, 1)], [(2, 2), (3, 3)]])]),
    ])
    r = mod.analyze_wkb(to_wkb(mls))
    if not r["invalid_collection"]:
        fail("nested MultiLineString collection not flagged")

    # A GeometryCollection child is not a valid MultiPolygon member even if it
    # contains only polygons.
    bad_mp = MultiPolygon([p1, p2])
    # Build MultiPolygon with a nested GeometryCollection child using raw WKB
    # rewriting: MultiPolygon([Polygon]) -> replace one child's polygon header.
    # Simpler: WKB of GC is parsed by analyze_wkb from handcrafted bytes.
    gc_child = GeometryCollection([p1])
    mp_wkb = _multi_wkb_with_gc_child(mod, bytes(to_wkb(p2)), bytes(to_wkb(gc_child)))
    r = mod.analyze_wkb(mp_wkb)
    if not r["invalid_collection"]:
        fail("MultiPolygon with GeometryCollection child not flagged")
    if "collection_wrong_child_type" not in r["reasons"]:
        fail(f"missing collection_wrong_child_type reason: {r['reasons']}")

    # MYS-like top-level GeometryCollection: one polygon + line strings/points.
    mys_like = GeometryCollection([
        p1,
        LineString([(10, 10), (10, 10)]),
        point,
    ])
    r = mod.analyze_wkb(to_wkb(mys_like))
    if not r["invalid_collection"]:
        fail("MYS-like Polygon+LineString+Point GeometryCollection not flagged")

    legal_mp = MultiPolygon([p1, p2])
    r = mod.analyze_wkb(to_wkb(legal_mp))
    if r["invalid_collection"]:
        fail(f"legal MultiPolygon flagged: {r}")

    # Top-level non-collection geometries remain legal; invalid_collection is
    # a collection-structure signal only.
    r = mod.analyze_wkb(to_wkb(line))
    if r["invalid_collection"]:
        fail(f"top-level LineString flagged invalid_collection: {r}")


def _multi_wkb_with_gc_child(mod, poly_wkb: bytes, gc_wkb: bytes) -> bytes:
    """Craft a MultiPolygon WKB whose second child is a GeometryCollection."""
    import struct

    def header(base: int) -> bytes:
        return b"\x01" + struct.pack("<I", base)

    # MultiPolygon count=2; first child = Polygon, second child = GC.
    payload = header(6) + struct.pack("<I", 2) + poly_wkb + gc_wkb
    return payload


def _make_geometry_helpers():
    from shapely.geometry import (
        GeometryCollection,
        LineString,
        MultiPolygon,
        Point,
        Polygon,
    )
    from shapely import to_wkb

    def sq(x0, y0, x1, y1):
        return Polygon([(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)])

    def big_square(x0=10.0, y0=10.0, side=1.0, per_side=12):
        pts = []
        for i in range(per_side):
            pts.append((x0 + side * i / per_side, y0))
        for i in range(per_side):
            pts.append((x0 + side, y0 + side * i / per_side))
        for i in range(per_side):
            pts.append((x0 + side - side * i / per_side, y0 + side))
        for i in range(per_side):
            pts.append((x0, y0 + side - side * i / per_side))
        pts.append(pts[0])
        return Polygon(pts)

    def wkb(g):
        return to_wkb(g)

    return sq, big_square, wkb, GeometryCollection, LineString, MultiPolygon, Point, Polygon


def _write_parquet_member(rows, geo_meta=True):
    """Build a tiny single-row-group Parquet member as bytes.

    rows: list of dicts with snapshot_year, unit_id, iso3, level, name, code,
    geometry (WKB bytes).
    """
    import json as _json
    import pyarrow as pa
    import pyarrow.parquet as pq

    cols = {
        "snapshot_year": [r["snapshot_year"] for r in rows],
        "unit_id": [r["unit_id"] for r in rows],
        "iso3": [r["iso3"] for r in rows],
        "level": [r["level"] for r in rows],
        "name": [r.get("name", "") for r in rows],
        "code": [r.get("code", "") for r in rows],
        "geometry": [r["geometry"] for r in rows],
    }
    table = pa.table({
        "snapshot_year": pa.array(cols["snapshot_year"], type=pa.int64()),
        "unit_id": pa.array(cols["unit_id"], type=pa.string()),
        "iso3": pa.array(cols["iso3"], type=pa.string()),
        "level": pa.array(cols["level"], type=pa.string()),
        "name": pa.array(cols["name"], type=pa.string()),
        "code": pa.array(cols["code"], type=pa.string()),
        "geometry": pa.array(cols["geometry"], type=pa.binary()),
    })
    if geo_meta:
        geo = {
            "version": "1.1.0",
            "primary_column": "geometry",
            "columns": {
                "geometry": {
                    "encoding": "WKB",
                    "geometry_types": ["GeometryCollection", "MultiPolygon", "Polygon"],
                    "crs": {
                        "id": {"authority": "EPSG", "code": 4326},
                        "name": "WGS 84",
                    },
                }
            },
        }
        table = table.replace_schema_metadata(
            {b"geo": _json.dumps(geo).encode("utf-8")})
    sink = io.BytesIO()
    pq.write_table(table, sink)
    return sink.getvalue()


def _write_zip(path: Path, members: dict[str, bytes]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_STORED) as zf:
        for name, data in members.items():
            zf.writestr(name, data)


def build_fixture(root: Path) -> dict[str, Path]:
    import json as _json

    sq, big_square, wkb, GeometryCollection, LineString, MultiPolygon, Point, Polygon = (
        _make_geometry_helpers())

    data_root = root / "data_root"
    countries = data_root / "countries"
    countries.mkdir(parents=True, exist_ok=True)

    # EST ADM0: year 2000 has one legal pure-polygon GC + one nested
    # MultiPolygon/LineString/Point GC; year 2001 has a big polygon > budget.
    est_legal = GeometryCollection([
        sq(0, 0, 1, 1),
        MultiPolygon([sq(2, 0, 3, 1)]),
        GeometryCollection([MultiPolygon([sq(4, 0, 5, 1)])]),
    ])
    est_nested_bad = GeometryCollection([
        MultiPolygon([sq(6, 0, 7, 1)]),
        GeometryCollection([LineString([(0, 0), (2, 2)]), Point(0.5, 0.5)]),
    ])
    est_big = big_square()
    est_rows = [
        {"snapshot_year": 2000, "unit_id": "u_est_legal", "iso3": "EST",
         "level": "ADM0", "name": "Estonia Legal GC", "code": "EE",
         "geometry": wkb(est_legal)},
        {"snapshot_year": 2000, "unit_id": "u_est_nested", "iso3": "EST",
         "level": "ADM0", "name": "Estonia Nested GC", "code": "EE",
         "geometry": wkb(est_nested_bad)},
        {"snapshot_year": 2001, "unit_id": "u_est_large", "iso3": "EST",
         "level": "ADM0", "name": "Estonia Large", "code": "EE",
         "geometry": wkb(est_big)},
    ]
    est_wkb = _write_parquet_member(est_rows)
    _write_zip(countries / "EST.zip", {"EST_adm0_timeseries.parquet": est_wkb})

    # ABW ADM0: year 2000 legal MultiPolygon; year 2022 overlapping MultiPolygon
    # (rings structurally valid, GEOS is_valid false).
    abw_legal = MultiPolygon([sq(-70, 12, -69.9, 12.1), sq(-69.8, 12, -69.7, 12.1)])
    abw_overlap = MultiPolygon([
        sq(20, 20, 21, 21),
        sq(20.5, 20.5, 21.5, 21.5),
    ])
    abw_rows = [
        {"snapshot_year": 2000, "unit_id": "u_abw_2000", "iso3": "ABW",
         "level": "ADM0", "name": "Aruba", "code": "AW",
         "geometry": wkb(abw_legal)},
        {"snapshot_year": 2022, "unit_id": "u_abw_overlap", "iso3": "ABW",
         "level": "ADM0", "name": "Aruba Overlap", "code": "AW",
         "geometry": wkb(abw_overlap)},
    ]
    abw_wkb = _write_parquet_member(abw_rows)
    _write_zip(countries / "ABW.zip", {"ABW_adm0_timeseries.parquet": abw_wkb})

    # AAA ADM0 2000 legal pure-polygon collection.
    aaa_legal = GeometryCollection([sq(30, 30, 31, 31)])
    aaa_rows = [
        {"snapshot_year": 2000, "unit_id": "u_aaa_2000", "iso3": "AAA",
         "level": "ADM0", "name": "Synthetic AAA", "code": "AA",
         "geometry": wkb(aaa_legal)},
    ]
    aaa_wkb = _write_parquet_member(aaa_rows)
    _write_zip(countries / "AAA.zip", {"AAA_adm0_timeseries.parquet": aaa_wkb})

    # Historical-style manifest (legacy comment line + path/bytes/... schema)
    # includes BBB whose ZIP is intentionally absent to test missing-data rows.
    manifest_lines = [
        "# gtamap_v1.1_staging manifest | generated 2026-09-29T05:10:57 | files=4 | synthetic regression fixture",
        "path,bytes,sha256,n_rows,iso3,level,years_covered,area_sum_km2,note",
        f"countries/EST/EST_adm0_timeseries.parquet,{len(est_wkb)},deadbeef,3,EST,ADM0,2000;2001,1.0,",
        f"countries/ABW/ABW_adm0_timeseries.parquet,{len(abw_wkb)},deadbeef,2,ABW,ADM0,2000;2022,1.0,",
        f"countries/AAA/AAA_adm0_timeseries.parquet,{len(aaa_wkb)},deadbeef,1,AAA,ADM0,2000,1.0,",
        "countries/BBB/BBB_adm0_timeseries.parquet,1234,deadbeef,1,BBB,ADM0,2000,1.0,",
    ]
    (data_root / "manifest.csv").write_text("\n".join(manifest_lines) + "\n", encoding="utf-8")

    coverage = root / "coverage.csv"
    coverage_rows = [
        ["iso3", "level", "year", "features"],
        ["EST", "ADM0", "2000", "2"],
        ["EST", "ADM0", "2001", "1"],
        ["ABW", "ADM0", "2000", "1"],
        ["ABW", "ADM0", "2022", "1"],
        ["AAA", "ADM0", "2000", "1"],
        ["BBB", "ADM0", "2000", "1"],
    ]
    with coverage.open("w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh, lineterminator="\n")
        w.writerows(coverage_rows)

    return {"data_root": data_root, "coverage": coverage}


def read_csv_rows(path: Path) -> tuple[list[str], dict[tuple[str, str, str], dict[str, str]]]:
    with path.open("r", encoding="utf-8", newline="") as fh:
        reader = csv.DictReader(fh)
        fieldnames = list(reader.fieldnames or [])
        rows = {}
        for row in reader:
            key = (row["iso3"], row["level"], row["year"])
            if key in rows:
                fail(f"duplicate output key {key}")
            rows[key] = row
    return fieldnames, rows


def num(row: dict[str, str], col: str) -> int:
    return int(row[col])


def test_end_to_end(temp_dir: Path) -> None:
    fixture_root = Path(tempfile.mkdtemp(prefix="t06-geom-qa-", dir=str(temp_dir)))
    try:
        fixture = build_fixture(fixture_root)
        out_csv = fixture_root / "out" / "v1.1-geometry-quality.csv"
        work_tmp = fixture_root / "work_tmp"
        work_tmp.mkdir(parents=True, exist_ok=True)
        env = dict(os.environ)
        env.update({
            "TEMP": str(work_tmp),
            "TMP": str(work_tmp),
            "TMPDIR": str(work_tmp),
        })
        cmd = [
            sys.executable, "-I", "-B", "-X", "utf8", str(AUDIT_SCRIPT),
            "--data-root", str(fixture["data_root"]),
            "--output", str(out_csv),
            "--temp-dir", str(work_tmp),
            "--coverage", str(fixture["coverage"]),
            "--sample", "EST,ABW,AAA,BBB",
            "--geos-max-vertices", "30",
            "--geos-max-bytes", "8000000",
            "--no-log-file",
        ]
        proc = subprocess.run(cmd, text=True, capture_output=True, env=env)
        if proc.returncode != 0:
            fail(f"audit run failed rc={proc.returncode}\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}")
        if not out_csv.is_file():
            fail("audit output CSV missing")

        fieldnames, rows = read_csv_rows(out_csv)
        if fieldnames[:len(LEGACY_COLUMNS)] != LEGACY_COLUMNS:
            fail(f"legacy column prefix changed: {fieldnames[:len(LEGACY_COLUMNS)]!r}")
        if fieldnames[len(LEGACY_COLUMNS):] != NEW_COLUMNS:
            fail(f"new columns mismatch: {fieldnames[len(LEGACY_COLUMNS):]!r}")

        expected_keys = {
            ("EST", "ADM0", "2000"), ("EST", "ADM0", "2001"),
            ("ABW", "ADM0", "2000"), ("ABW", "ADM0", "2022"),
            ("AAA", "ADM0", "2000"), ("BBB", "ADM0", "2000"),
        }
        if set(rows) != expected_keys:
            fail(f"unexpected output keys: {sorted(rows)}")

        for key, row in rows.items():
            if row["scan_scope"] != "sample_subset_4_packages_NOT_FULL":
                fail(f"{key} unexpected scan_scope: {row['scan_scope']!r}")
            if row["geos_vertex_budget"] != "30" or row["geos_byte_budget"] != "8000000":
                fail(f"{key} budget columns wrong: {row['geos_vertex_budget']}/{row['geos_byte_budget']}")

        # EST 2000: legal GC + nested non-polygon GC in same country-year row.
        r = rows[("EST", "ADM0", "2000")]
        checks = {
            "rows": "2", "geometry_checked_rows": "2",
            "wkb_scan_complete": "1", "wkb_scan_scope": "all_rows_structural_wkb",
            "read_status": "ok", "invalid_collection_count": "1",
            "invalid_geometry_count": "1", "malformed_wkb_count": "0",
            "invalid_ring_count": "0",
            "geos_eligible_count": "1", "geos_checked_count": "1",
            "geos_valid_count": "1", "geos_invalid_count": "0",
            "geos_skipped_invalid_count": "1", "geos_skipped_large_count": "0",
            "geos_unmeasured_count": "0", "geos_check_complete": "1",
            "geos_scope": "all_eligible_checked_within_vertex_budget",
            "anomaly_unit_count": "1", "geometry_anomaly_unit_count": "1",
            "manifest_member_present": "1", "manifest_member_rows": "3",
            "manifest_rows_match": "1", "expected_year_listed": "1",
            "coverage_features": "2", "coverage_match": "1",
            "geometry_types_observed": "GeometryCollection",
            "geometry_type_counts": "GeometryCollection=2",
            "geometry_collection_count": "2",
            "geometry_collection_pure_polygon_count": "1",
            "geometry_collection_mixed_count": "1",
            "geometry_collection_conversion_required_count": "2",
        }
        for col, want in checks.items():
            if r[col] != want:
                fail(f"EST 2000 {col}={r[col]!r}, want {want!r}")
        if "u_est_nested" not in r["anomaly_unit_ids"] or "u_est_legal" in r["anomaly_unit_ids"]:
            fail(f"EST 2000 anomaly ids wrong: {r['anomaly_unit_ids']!r}")
        if "collection_non_polygon_child" not in r["anomaly_samples"]:
            fail(f"EST 2000 anomaly_samples missing nested reason: {r['anomaly_samples']!r}")

        # EST 2001: big structurally-valid polygon skipped only by GEOS budget.
        r = rows[("EST", "ADM0", "2001")]
        checks = {
            "rows": "1", "wkb_scan_complete": "1",
            "wkb_scan_scope": "all_rows_structural_wkb",
            "invalid_collection_count": "0", "invalid_geometry_count": "0",
            "geometry_types_observed": "Polygon",
            "geometry_type_counts": "Polygon=1",
            "geometry_collection_count": "0",
            "geometry_collection_pure_polygon_count": "0",
            "geometry_collection_mixed_count": "0",
            "geometry_collection_conversion_required_count": "0",
            "geos_eligible_count": "1", "geos_checked_count": "0",
            "geos_skipped_large_count": "1", "geos_unmeasured_count": "1",
            "geos_check_complete": "0", "geos_scope": "partial_vertex_budget",
            "geos_skipped_large_unit_ids": "u_est_large",
            "geos_skipped_large_ids_truncated": "0",
            "manifest_member_present": "1", "manifest_member_rows": "3",
            "manifest_rows_match": "1", "expected_year_listed": "1",
            "coverage_features": "1", "coverage_match": "1",
        }
        for col, want in checks.items():
            if r[col] != want:
                fail(f"EST 2001 {col}={r[col]!r}, want {want!r}")

        # ABW 2000: legal MultiPolygon fully checked.
        r = rows[("ABW", "ADM0", "2000")]
        checks = {
            "rows": "1", "invalid_collection_count": "0",
            "invalid_geometry_count": "0",
            "geos_eligible_count": "1", "geos_checked_count": "1",
            "geos_valid_count": "1", "geos_unmeasured_count": "0",
            "geos_check_complete": "1", "geos_scope": "all_eligible_checked_within_vertex_budget",
            "manifest_member_present": "1", "manifest_member_rows": "2",
            "manifest_rows_match": "1", "expected_year_listed": "1",
            "coverage_features": "1", "coverage_match": "1",
        }
        for col, want in checks.items():
            if r[col] != want:
                fail(f"ABW 2000 {col}={r[col]!r}, want {want!r}")

        # ABW 2022: overlapping MultiPolygon is GEOS-invalid; GEOS check itself
        # is complete (all eligible rows checked) and unmeasured is 0.
        r = rows[("ABW", "ADM0", "2022")]
        checks = {
            "rows": "1", "geos_checked_count": "1",
            "geos_invalid_count": "1", "geos_valid_count": "0",
            "invalid_geometry_count": "1", "geos_eligible_count": "1",
            "geos_unmeasured_count": "0", "geos_check_complete": "1",
            "wkb_scan_complete": "1", "wkb_scan_scope": "all_rows_structural_wkb",
            "manifest_member_present": "1", "manifest_member_rows": "2",
            "manifest_rows_match": "1", "expected_year_listed": "1",
            "coverage_features": "1", "coverage_match": "1",
        }
        for col, want in checks.items():
            if r[col] != want:
                fail(f"ABW 2022 {col}={r[col]!r}, want {want!r}")
        if "geos_invalid" not in r["anomaly_samples"]:
            fail(f"ABW 2022 anomaly_samples missing geos_invalid: {r['anomaly_samples']!r}")

        # AAA 2000: legal pure-polygon pure collection passes.
        r = rows[("AAA", "ADM0", "2000")]
        if num(r, "geos_valid_count") != 1 or num(r, "invalid_collection_count") != 0:
            fail(f"AAA 2000 unexpected counts: {r}")
        if num(r, "geos_check_complete") != 1 or num(r, "geos_eligible_count") != 1:
            fail(f"AAA 2000 scope fields wrong: {r}")
        if (r["geometry_type_counts"] != "GeometryCollection=1"
                or num(r, "geometry_collection_pure_polygon_count") != 1
                or num(r, "geometry_collection_mixed_count") != 0
                or num(r, "geometry_collection_conversion_required_count") != 1):
            fail(f"AAA 2000 pure GC top-level conversion counts wrong: {r}")

        # BBB 2000: missing ZIP read-error row keeps manifest identity and
        # explicit not-run/missing fields.
        r = rows[("BBB", "ADM0", "2000")]
        checks = {
            "rows": "0", "geometry_checked_rows": "0", "read_status": "error",
            "wkb_scan_complete": "0", "wkb_scan_scope": "not_run_read_error",
            "geos_scope": "not_run_read_error", "geos_eligible_count": "0",
            "geos_unmeasured_count": "0", "geos_check_complete": "0",
            "manifest_member_present": "1", "manifest_member_rows": "1",
            "manifest_rows_match": "0", "expected_year_listed": "1",
            "coverage_features": "1", "coverage_match": "0",
        }
        for col, want in checks.items():
            if r[col] != want:
                fail(f"BBB 2000 {col}={r[col]!r}, want {want!r}")

        summary_path = work_tmp / "audit_geometry_quality_summary.json"
        if not summary_path.is_file():
            fail("summary JSON missing")
        summary = json.loads(summary_path.read_text(encoding="utf-8"))
        if summary.get("sample_mode") is not True:
            fail(f"summary sample_mode wrong: {summary.get('sample_mode')!r}")
        if summary.get("scope_isos") != ["AAA", "ABW", "BBB", "EST"]:
            fail(f"summary scope_isos wrong: {summary.get('scope_isos')!r}")
        if summary.get("scan_scope") != "sample_subset_4_packages_NOT_FULL":
            fail(f"summary scan_scope wrong: {summary.get('scan_scope')!r}")
        if summary.get("wkb_scan_complete_all_rows") != 0:
            fail("summary wkb_scan_complete_all_rows must be 0 with a read-error row")
        if summary.get("geos_check_complete_all_rows") != 0:
            fail("summary geos_check_complete_all_rows must be 0 with budget/read-error rows")
        totals = summary.get("totals", {})
        if totals.get("invalid_collection_count") != 1:
            fail(f"totals invalid_collection_count wrong: {totals.get('invalid_collection_count')!r}")
        if totals.get("geos_eligible_count") != 5 or totals.get("geos_unmeasured_count") != 1:
            fail(f"totals geos scope counts wrong: {totals.get('geos_eligible_count')!r}/{totals.get('geos_unmeasured_count')!r}")
        if (totals.get("geometry_collection_count") != 3
                or totals.get("geometry_collection_pure_polygon_count") != 2
                or totals.get("geometry_collection_mixed_count") != 1
                or totals.get("geometry_collection_conversion_required_count") != 3):
            fail(f"totals GeometryCollection conversion counts wrong: {totals.get('geometry_collection_count')!r}/{totals.get('geometry_collection_pure_polygon_count')!r}/{totals.get('geometry_collection_mixed_count')!r}")

        # Historical scope label helper remains unchanged for census paths.
        mod = load_module()
        zips = {"EST": "EST.zip", "ABW": "ABW.zip"}
        if mod._scope_label(["EST", "ABW"], zips, [], False,
                            [{"read_status": "ok"}]) != "census_all_2_packages_full_wkb_scan":
            fail("historical census_all scope label changed")
        if mod._scope_label(["EST", "ABW"], zips, ["ABW"], False,
                            [{"read_status": "ok"}]).find("WITH_READ_ERRORS") < 0:
            fail("read-error census scope label changed")
        if mod._scope_label(["EST"], zips, [], True,
                            [{"read_status": "ok"}]) != "sample_subset_1_packages_NOT_FULL":
            fail("sample scope label changed")
    finally:
        shutil.rmtree(fixture_root, ignore_errors=True)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--temp-dir", type=Path, default=None)
    args = parser.parse_args(argv)
    if args.temp_dir is None:
        base = os.environ.get("GTAMAP_TEST_TMP") or os.environ.get("TEMP") or os.environ.get("TMP") or tempfile.gettempdir()
        temp_dir = Path(base)
    else:
        temp_dir = args.temp_dir
    temp_dir.mkdir(parents=True, exist_ok=True)
    os.environ.setdefault("TEMP", str(temp_dir))
    os.environ.setdefault("TMP", str(temp_dir))
    os.environ.setdefault("TMPDIR", str(temp_dir))
    tempfile.tempdir = str(temp_dir)

    test_analyze_wkb_collections()
    print("PASS analyze_wkb collections (nested non-polygon + legal pure-polygon)")
    test_end_to_end(temp_dir)
    print("PASS end-to-end synthetic EST/ABW/global-ADM0-2000 fixture")
    print("ALL PASS")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
