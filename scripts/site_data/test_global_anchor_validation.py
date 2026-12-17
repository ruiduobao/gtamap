#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Regression tests for Global→web anchor validation in build_site_data.py.

Covers the real Global→web contract:
  * real schema requires snapshot_year/iso3/unit_id/geometry;
  * snapshot_year must equal the anchor year;
  * empty/null unit_id is rejected;
  * duplicate unit_id within the same layer + snapshot + country is rejected;
  * the same unit_id in a different layer is allowed;
  * validation fails before any GeoJSON write / existing published file change;
  * serial and parallel web paths reuse the same validator;
  * the real tracked PRI ADM1 2011–2025 package reproduces the known defect
    when all 15 rows are relabelled to one anchor year (15 same-UID rows).

Run isolated from the repo root:
  python -I scripts/site_data/test_global_anchor_validation.py
Set GTAMAP_TEST_TMP to choose the temporary root (default F:/gtamap_tmp).
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)

import pyarrow as pa
import pyarrow.parquet as pq
import shapely
from shapely.geometry import box

import build_site_data as bsd
import build_site_data_parallel as bsp

for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

REPO_ROOT = os.path.dirname(os.path.dirname(_HERE))
PRI_ADM1 = os.path.join(
    REPO_ROOT, "open-data", "us-census", "data", "PRI", "PRI_adm1_timeseries.parquet")
PRI_UID = "u_90e016649460"


def _tmp_root():
    root = os.environ.get("GTAMAP_TEST_TMP") or "F:/gtamap_tmp"
    os.makedirs(root, exist_ok=True)
    return root


def _wkb(i):
    return shapely.to_wkb(box(float(i) * 2.0, 0.0, float(i) * 2.0 + 1.0, 1.0))


def _write_anchor(path, rows, *, include_columns=None):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    cols = {
        "snapshot_year": pa.array([r.get("snapshot_year") for r in rows], type=pa.string()),
        "iso3": pa.array([r.get("iso3") for r in rows], type=pa.string()),
        "unit_id": pa.array([r.get("unit_id") for r in rows], type=pa.string()),
        "name": pa.array([r.get("name", "Test") for r in rows], type=pa.string()),
        "geometry": pa.array([r.get("geometry", _wkb(i)) for i, r in enumerate(rows)],
                             type=pa.binary()),
    }
    if include_columns is not None:
        cols = {k: v for k, v in cols.items() if k in include_columns}
    pq.write_table(pa.table(cols), path)


class GlobalAnchorValidationTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="global-anchor-", dir=_tmp_root())
        self.src = os.path.join(self.tmp, "source")
        self.out = os.path.join(self.tmp, "output")
        self.work = os.path.join(self.tmp, "tmp")
        os.makedirs(self.src, exist_ok=True)
        os.makedirs(self.work, exist_ok=True)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _anchor_path(self, level, year):
        return os.path.join(self.src, "global", str(year),
                            f"gtamap_{level}_{year}.geoparquet")

    def test_cross_level_same_unit_id_is_allowed_and_builds(self):
        same_uid = "u_shared_layer_id"
        p0 = self._anchor_path("adm0", 2025)
        p1 = self._anchor_path("adm1", 2025)
        _write_anchor(p0, [{"iso3": "TST", "unit_id": same_uid,
                            "snapshot_year": "2025", "name": "TST"}])
        _write_anchor(p1, [{"iso3": "TST", "unit_id": same_uid,
                            "snapshot_year": "2025", "name": "TST sub"}])
        bsd.validate_web_inputs(self.src, "adm0_2025")
        bsd.validate_web_inputs(self.src, "adm1_2025")
        os.makedirs(self.out, exist_ok=True)
        out0 = os.path.join(self.out, "adm0.geojson")
        out1 = os.path.join(self.out, "adm1.geojson")
        bsd.to_geojson_from_parquet(p0, out0, 0.05, bsd.ADM0_COLS, 0.0005, 4,
                                    temp_dir=self.work, level="adm0", anchor_year=2025)
        bsd.to_geojson_from_parquet(p1, out1, 0.05, bsd.ADM1_COLS, 0.0005, 4,
                                    temp_dir=self.work, level="adm1", anchor_year=2025)
        for path in (out0, out1):
            self.assertTrue(os.path.isfile(path) and os.path.getsize(path) > 2)

    def test_snapshot_year_mismatch_rejected_before_write_and_existing_kept(self):
        p = self._anchor_path("adm1", 2025)
        _write_anchor(p, [
            {"iso3": "TST", "unit_id": "u_a", "snapshot_year": "2024", "name": "A"},
            {"iso3": "TST", "unit_id": "u_b", "snapshot_year": "2025", "name": "B"},
        ])
        with self.assertRaises(ValueError) as cm:
            bsd.validate_web_inputs(self.src, "adm1_2025")
        self.assertIn("snapshot_year mismatch", str(cm.exception))
        web = os.path.join(self.out, "web")
        os.makedirs(web, exist_ok=True)
        sentinel = os.path.join(web, "global_adm1_2025.geojson")
        with open(sentinel, "wb") as fh:
            fh.write(b"OLD-PUBLISHED")
        with self.assertRaises(ValueError):
            bsd.build_web(self.src, web, self.work, version="v1.1",
                          only="adm1_2025", force=True)
        with open(sentinel, "rb") as fh:
            self.assertEqual(fh.read(), b"OLD-PUBLISHED")

    def test_duplicate_empty_schema_and_integer_year(self):
        p = self._anchor_path("adm1", 2025)
        _write_anchor(p, [
            {"iso3": "AFG", "unit_id": "u_dup", "snapshot_year": "2025"},
            {"iso3": "AFG", "unit_id": "u_dup", "snapshot_year": "2025"},
        ])
        with self.assertRaises(ValueError) as cm:
            bsd.validate_global_web_source(p, level="adm1", anchor_year=2025)
        msg = str(cm.exception)
        self.assertIn("duplicate unit_id", msg)
        self.assertIn("AFG/u_dup x2", msg)
        self.assertIn("correct_global_adm1.py", msg)

        _write_anchor(p, [{"iso3": "AFG", "unit_id": "", "snapshot_year": "2025"}])
        with self.assertRaises(ValueError) as cm:
            bsd.validate_global_web_source(p, level="adm1", anchor_year=2025)
        self.assertIn("empty/null unit_id", str(cm.exception))

        _write_anchor(p, [{"iso3": "AFG", "unit_id": None, "snapshot_year": "2025"}])
        with self.assertRaises(ValueError) as cm:
            bsd.validate_global_web_source(p, level="adm1", anchor_year=2025)
        self.assertIn("empty/null unit_id", str(cm.exception))

        # Raw research schema markers (geom_year etc.) require snapshot_year.
        pq.write_table(pa.table({
            "geom_year": pa.array(["2025"], type=pa.string()),
            "iso3": pa.array(["AFG"], type=pa.string()),
            "unit_id": pa.array(["u_s"], type=pa.string()),
            "geometry": pa.array([_wkb(0)], type=pa.binary()),
        }), p)
        with self.assertRaises(ValueError) as cm:
            bsd.validate_global_web_source(p, level="adm1", anchor_year=2025)
        msg = str(cm.exception)
        self.assertIn("schema invalid", msg)
        self.assertIn("snapshot_year", msg)

        # Real country-package schema uses int64 snapshot_year for PRI ADM1;
        # validation accepts it when the value matches the anchor.
        pq.write_table(pa.table({
            "snapshot_year": pa.array([2025], type=pa.int64()),
            "iso3": pa.array(["TST"], type=pa.string()),
            "unit_id": pa.array(["u_int_year"], type=pa.string()),
            "geometry": pa.array([_wkb(0)], type=pa.binary()),
        }), p)
        info = bsd.validate_global_web_source(p, level="adm1", anchor_year=2025)
        self.assertEqual(info["rows"], 1)

    def test_reduced_derived_input_requires_anchor_and_identity_and_no_dups(self):
        # Legacy 7-col web/PMTiles cache has no snapshot_year; it is compatible
        # only with a standard anchor marker (global/<year>/gtamap_*_<year>)
        # and verifiable iso3/unit_id identity, and duplicates still fail.
        p = self._anchor_path("adm1", 2025)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        reduced = {
            "unit_id": ["u_one", "u_two"],
            "iso3": ["AFG", "KEN"],
            "name": ["Kabul", "Nairobi"],
            "conf_grade": ["A", "B"],
            "political_view": ["default", "default"],
            "disputed": [False, False],
            "geometry": [_wkb(0), _wkb(1)],
        }
        pq.write_table(pa.table(reduced), p)
        info = bsd.validate_global_web_source(p, level="adm1", anchor_year=2025)
        self.assertEqual(info["schema"], "reduced_derived")
        self.assertEqual(info["rows"], 2)

        # Same reduced file without anchor marker -> reject.
        no_anchor = os.path.join(self.tmp, "noanchor", "plain.parquet")
        os.makedirs(os.path.dirname(no_anchor), exist_ok=True)
        pq.write_table(pa.table(reduced), no_anchor)
        with self.assertRaises(ValueError) as cm:
            bsd.validate_global_web_source(no_anchor)
        self.assertIn("schema invalid", str(cm.exception))
        self.assertIn("snapshot_year", str(cm.exception))

        # Reduced legacy input with duplicate unit_id still fails.
        dup = dict(reduced)
        dup["unit_id"] = ["u_dup", "u_dup"]
        dup["iso3"] = ["AFG", "AFG"]
        pq.write_table(pa.table(dup), p)
        with self.assertRaises(ValueError) as cm:
            bsd.validate_global_web_source(p, level="adm1", anchor_year=2025)
        self.assertIn("duplicate unit_id", str(cm.exception))
        self.assertIn("AFG/u_dup x2", str(cm.exception))

        # Missing identity column is still schema-invalid even with anchor.
        bad_identity = {"unit_id": ["u_one"], "geometry": [_wkb(0)]}
        pq.write_table(pa.table(bad_identity), p)
        with self.assertRaises(ValueError) as cm:
            bsd.validate_global_web_source(p, level="adm1", anchor_year=2025)
        self.assertIn("iso3", str(cm.exception))

    def test_adm2_duplicate_rejected_before_out_dir_created(self):
        p = os.path.join(self.src, "global", "2025", "gtamap_adm2_2025.geoparquet")
        _write_anchor(p, [
            {"iso3": "ATA", "unit_id": "u_dupa2", "snapshot_year": "2025"},
            {"iso3": "ATA", "unit_id": "u_dupa2", "snapshot_year": "2025"},
        ])
        with self.assertRaises(ValueError):
            bsd.validate_web_inputs(self.src, "adm2")
        outdir = os.path.join(self.out, "adm2")
        with self.assertRaises(ValueError):
            bsd.to_geojson_by_continent(
                p, outdir, 2025, 0.1, bsd.ADM2_COLS, 0.0002, 4, temp_dir=self.work)
        self.assertFalse(os.path.exists(outdir))

    def test_parallel_path_reuses_validation(self):
        p = self._anchor_path("adm1", 2025)
        _write_anchor(p, [
            {"iso3": "PRI", "unit_id": PRI_UID, "snapshot_year": "2025"},
            {"iso3": "PRI", "unit_id": PRI_UID, "snapshot_year": "2025"},
        ])
        with open(os.path.join(self.src, "stats.json"), "w", encoding="utf-8") as fh:
            json.dump({"version": "v9.9"}, fh)
        with open(os.path.join(self.src, "manifest.csv"), "w", encoding="utf-8") as fh:
            fh.write("# gtamap_v9.9_staging manifest | files=1\n")

        # Shared worker entrypoint (adm0/adm1) calls to_geojson_from_parquet.
        old_cfg = getattr(bsp, "_CFG", None)
        try:
            bsp._CFG = {"source_root": self.src,
                        "out_web": os.path.join(self.out, "worker_web"),
                        "temp_dir": self.work, "version": "v9.9"}
            with self.assertRaises(ValueError) as cm:
                bsp._w_web_level({"level": "adm1", "year": 2025,
                                  "force": True, "batch": 8})
            self.assertIn("duplicate unit_id", str(cm.exception))
            self.assertFalse(os.path.exists(os.path.join(
                self.out, "worker_web", "global_adm1_2025.geojson")))
        finally:
            if old_cfg is not None:
                bsp._CFG = old_cfg

        # Parallel CLI preflight (validate_web_inputs) also fails before writes.
        par_out = os.path.join(self.out, "parallel_out")
        proc = subprocess.run([
            sys.executable, "-I", os.path.join(_HERE, "build_site_data_parallel.py"),
            "--only", "web", "--web-filter", "adm1_2025",
            "--source-root", self.src, "--output-root", par_out,
            "--temp-dir", self.work, "--workers", "1",
        ], capture_output=True, text=True, encoding="utf-8", errors="replace")
        self.assertNotEqual(proc.returncode, 0)
        combined = (proc.stdout or "") + (proc.stderr or "")
        self.assertIn("duplicate unit_id", combined)
        self.assertFalse(os.path.exists(os.path.join(
            par_out, "web", "global_adm1_2025.geojson")))

    @unittest.skipUnless(os.path.isfile(PRI_ADM1), "tracked PRI fixture missing")
    def test_real_pri_adm1_case(self):
        table = pq.read_table(PRI_ADM1)
        self.assertEqual(table.num_rows, 15)
        self.assertEqual(set(table.column("unit_id").to_pylist()), {PRI_UID})
        years = sorted(int(x) for x in table.column("snapshot_year").to_pylist())
        self.assertEqual(years, list(range(2011, 2026)))

        # The legal country package spans 2011–2025: not a single-anchor source.
        with self.assertRaises(ValueError) as cm:
            bsd.validate_global_web_source(PRI_ADM1, level="adm1", anchor_year=2025)
        self.assertIn("snapshot_year mismatch", str(cm.exception))

        # Replicate the known published-global defect: all 15 rows relabelled to
        # 2025 while keeping the same unit_id, then verify rejection before write.
        idx = table.schema.get_field_index("snapshot_year")
        relabelled = table.set_column(
            idx, pa.field("snapshot_year", pa.string()),
            pa.array(["2025"] * table.num_rows, type=pa.string()))
        p = self._anchor_path("adm1", 2025)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        pq.write_table(relabelled, p)
        with self.assertRaises(ValueError) as cm:
            bsd.validate_global_web_source(p, level="adm1", anchor_year=2025)
        msg = str(cm.exception)
        self.assertIn("duplicate unit_id", msg)
        self.assertIn(f"PRI/{PRI_UID} x15", msg)
        self.assertIn("14 excess", msg)
        web = os.path.join(self.out, "web")
        with self.assertRaises(ValueError):
            bsd.build_web(self.src, web, self.work, version="v1.1",
                          only="adm1_2025", force=True)
        self.assertFalse(os.path.exists(os.path.join(web, "global_adm1_2025.geojson")))


if __name__ == "__main__":
    unittest.main(verbosity=2)
