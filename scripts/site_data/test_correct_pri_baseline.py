#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Synthetic regression tests for correct_pri_baseline.py.

The fixtures model the real four-anchor situation verified by A57/A58:
each ADM1 web layer contains 15 duplicate whole-island PRI rows with the
same synthetic unit_id in addition to a preserved USA ADM1 Puerto Rico
record, and the old baseline marks the PRI id ambiguous (15 rows).

Run:
  python -I -B scripts/site_data/test_correct_pri_baseline.py
"""

from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().with_name("correct_pri_baseline.py")
SITE_ROOT = Path(__file__).resolve().parents[2]
BASELINE_PY = SITE_ROOT / "community" / "baseline.py"
PRI_UID = "u_90e016649460"
USA_UID = "u_222853f1568c"
ANCHORS = (2000, 2010, 2020, 2025)


def canonical_geom_sha(geom):
    raw = json.dumps(
        geom, sort_keys=True, separators=(",", ":"), ensure_ascii=False
    ).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(value, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )


def sha_file(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def square(x0, y0, size):
    return [
        [x0, y0],
        [x0 + size, y0],
        [x0 + size, y0 + size],
        [x0, y0 + size],
        [x0, y0],
    ]


def feature(uid, iso3, name, parent, geom, area):
    return {
        "type": "Feature",
        "properties": {
            "unit_id": uid,
            "iso3": iso3,
            "name": name,
            "parent_unit_id": parent,
            "conf_grade": "A",
            "political_view": "international_default",
            "disputed": False,
            "area_km2": area,
        },
        "geometry": geom,
    }


def fnv1a(text):
    h = 2166136261
    for ch in text:
        h ^= ord(ch)
        h = (h * 16777619) & 0xFFFFFFFF
    return h


def build_fixture(base, *, include_usa=True, shuffle_pri=False):
    old = base / "old" / "community-baseline" / "v1.1"
    web = base / "web"
    old.mkdir(parents=True)
    web.mkdir(parents=True)
    layers = {}
    evidence_rows = []
    old_files = {}

    for year in ANCHORS:
        year_rows_evidence = []
        pri_features = []
        for idx in range(15):
            geom = {"type": "Polygon", "coordinates": [square(0, 0, 8)]}
            area = 8931.8492325048 + idx * 0.0001
            feat = feature(
                PRI_UID,
                "PRI",
                "Puerto Rico",
                "u_fd53aa001906",
                geom,
                area,
            )
            pri_features.append(feat)
            year_rows_evidence.append(
                {
                    "anchor_year": year,
                    "row_index_0based": idx,
                    "matched_pkg_year": 2011 + idx,
                    "source_7col": {
                        "unit_id": PRI_UID,
                        "iso3": "PRI",
                        "name": "Puerto Rico",
                        "conf_grade": "A",
                        "political_view": "international_default",
                        "disputed": False,
                    },
                    "web_8prop": {
                        "unit_id": PRI_UID,
                        "iso3": "PRI",
                        "name": "Puerto Rico",
                        "parent_unit_id": "u_fd53aa001906",
                        "area_km2": area,
                        "web_geom_sha256": canonical_geom_sha(geom),
                    },
                    "keep_decision": (
                        f"keep idx{idx} only" if year in (2020, 2025) and idx == (9 if year == 2020 else 14)
                        else "drop"
                    ),
                    "keep_basis": "synthetic test",
                }
            )
        if shuffle_pri:
            pri_features = list(reversed(pri_features))
        web_features = list(pri_features)
        if include_usa:
            web_features.append(
                feature(
                    USA_UID,
                    "USA",
                    "Puerto Rico",
                    "u_ca262d624294",
                    {"type": "Polygon", "coordinates": [square(-1, -1, 12)]},
                    13791.279,
                )
            )
        web_path = web / f"global_adm1_{year}.geojson"
        write_json(
            web_path,
            {"type": "FeatureCollection", "features": web_features},
        )
        evidence_rows.extend(year_rows_evidence)

        key = f"adm1-{year}"
        layer_dir = old / "layers" / key
        meta_rows = [
            [USA_UID, "Puerto Rico", "USA", "u_ca262d624294", "A", False]
        ]
        raw_features = [
            json.dumps(
                feature(
                    USA_UID,
                    "USA",
                    "Puerto Rico",
                    "u_ca262d624294",
                    {"type": "Polygon", "coordinates": [square(-1, -1, 12)]},
                    13791.279,
                ),
                separators=(",", ":"),
            ).encode("utf-8")
        ]
        if not include_usa:
            meta_rows = [["u_other", "Other", "AAA", None, "A", False]]
            raw_features = [
                json.dumps(
                    feature(
                        "u_other",
                        "AAA",
                        "Other",
                        None,
                        {"type": "Polygon", "coordinates": [square(50, 50, 1)]},
                        1.0,
                    ),
                    separators=(",", ":"),
                ).encode("utf-8")
            ]
        write_json(layer_dir / "meta-all.json", meta_rows)
        write_json(layer_dir / "meta" / "0000.json", meta_rows)
        geom_bytes = b"".join(raw_features)
        (layer_dir / "geom").mkdir(parents=True, exist_ok=True)
        (layer_dir / "geom" / "0000.bin").write_bytes(geom_bytes)
        buckets = [
            {"units": {}, "ambiguous": {}} for _ in range(64)
        ]
        offset = 0
        for uid, raw in zip([row[0] for row in meta_rows], raw_features):
            buckets[fnv1a(uid) % 64]["units"][uid] = [0, offset, len(raw)]
            offset += len(raw)
        buckets[fnv1a(PRI_UID) % 64]["ambiguous"][PRI_UID] = {
            "count": 15,
            "iso3": "PRI",
            "name": "Puerto Rico",
        }
        for idx, bucket in enumerate(buckets):
            write_json(layer_dir / "units" / f"{idx:02d}.json", bucket)
        layer_info = {
            "key": key,
            "level": 1,
            "year": year,
            "source_files": [f"global_adm1_{year}.geojson"],
            "source_features": len(meta_rows) + 15,
            "entries": len(meta_rows),
            "ambiguous_ids": {
                PRI_UID: {"count": 15, "iso3": "PRI", "name": "Puerto Rico"}
            },
            "invalid_features": 0,
            "meta_chunk": 256,
            "meta_chunks": 1,
            "meta_all": "meta-all.json",
            "unit_buckets": 64,
            "index_buckets": {"1": 16, "2": 32, "3": 64},
            "uniq_grams": {"1": 1, "2": 1, "3": 1},
            "geometry_shards": 1,
            "geometry_bytes": len(geom_bytes),
            "addressed_units": len(meta_rows),
            "simplified_units": [],
            "source_file_counts": {
                f"global_adm1_{year}.geojson": len(meta_rows) + 15
            },
            "geom_shard_files": ["0000.bin"],
        }
        write_json(layer_dir / "layer.json", layer_info)
        layers[key] = dict(layer_info)

    availability = {
        "version": "v1.1",
        "generated": "2026-09-30",
        "anchors": list(ANCHORS),
        "levels": [0, 1, 2],
        "geometry_quality": "preview",
        "matrix": {},
    }
    write_json(old / "availability.json", availability)
    manifest = {
        "schema": 1,
        "builder": "scripts/site_data/test_correct_pri_baseline.py",
        "release": {
            "version": "v1.1",
            "generated": "2026-09-30",
            "anchors": list(ANCHORS),
            "levels": [0, 1, 2],
            "geometry_quality": "preview",
        },
        "storage": {
            "url_base": "/data/community-baseline/v1.1/",
            "meta_chunk": 256,
            "unit_buckets": 64,
            "index_buckets": {"1": 16, "2": 32, "3": 64},
            "hash": "fnv1a-32",
        },
        "layers": layers,
        "display_simplified_units": [],
        "totals": {
            "layers": len(layers),
            "geometry_shards": 4,
            "geometry_bytes": sum(
                info["geometry_bytes"] for info in layers.values()
            ),
            "files_before_manifest": 0,
            "bytes_before_manifest": 0,
        },
        "build_seconds": 0.01,
    }
    write_json(old / "manifest.json", manifest)
    for path in sorted(old.rglob("*")):
        if path.is_file() and path.name != "SHA256SUMS":
            rel = path.relative_to(old).as_posix()
            old_files[rel] = sha_file(path)
    (old / "SHA256SUMS").write_text(
        "".join(f"{old_files[rel]}  {rel}\n" for rel in sorted(old_files)),
        encoding="utf-8",
    )

    evidence = {
        "review": "synthetic A58 PRI evidence",
        "row_count": 60,
        "summary": {
            "all_15x4_are_2011_2025_records_not_same_record_duplicates": True,
            "minimal_keep_table": {
                str(year): {
                    "before": 15,
                    "drop": 15 if year in (2000, 2010) else 14,
                }
                for year in ANCHORS
            },
        },
        "rows": evidence_rows,
    }
    evidence_path = base / "PRI_ADM1_final_row_evidence.json"
    write_json(evidence_path, evidence)
    return old, web, evidence_path, old_files


def run_script(old, web, evidence_path, out, report=None):
    cmd = [
        sys.executable,
        "-I",
        "-B",
        str(SCRIPT),
        "--site-root",
        str(SITE_ROOT),
        "--old-baseline",
        str(old),
        "--web-dir",
        str(web),
        "--evidence",
        str(evidence_path),
        "--out",
        str(out),
        "--baseline-py",
        str(BASELINE_PY),
    ]
    if report:
        cmd += ["--report", str(report)]
    return subprocess.run(cmd, capture_output=True, text=True)


class CorrectPriBaselineTests(unittest.TestCase):
    def test_real_policy_removes_ambiguity_and_preserves_usa_and_all_others(self):
        with tempfile.TemporaryDirectory(prefix="gtamap-pri-") as td:
            base = Path(td)
            old, web, ev, old_files = build_fixture(base)
            out = base / "out" / "v1.1"
            report = base / "report.json"
            proc = run_script(old, web, ev, out, report)
            self.assertEqual(proc.returncode, 0, proc.stderr + proc.stdout)
            self.assertIn("PREFLIGHT PASS", proc.stdout)
            self.assertIn("CORRECTED BASELINE PASS", proc.stdout)
            data = json.loads(report.read_text(encoding="utf-8"))
            self.assertTrue(data["preflight"]["usa_same_domain_present_all_anchors"])
            for year in ANCHORS:
                key = f"adm1-{year}"
                meta = json.loads((old / "layers" / key / "meta-all.json").read_text(encoding="utf-8"))
                new_meta = json.loads((out / "layers" / key / "meta-all.json").read_text(encoding="utf-8"))
                self.assertEqual(meta, new_meta)
                self.assertTrue(any(r[0] == USA_UID for r in new_meta))
                self.assertFalse(any(r[0] == PRI_UID for r in new_meta))
                layer = json.loads((out / "layers" / key / "layer.json").read_text(encoding="utf-8"))
                self.assertEqual(layer["ambiguous_ids"], {})
                self.assertEqual(layer["entries"], len(new_meta))
                self.assertEqual(layer["source_features"], len(new_meta))
                for bucket_path in sorted((out / "layers" / key / "units").glob("*.json")):
                    bucket = json.loads(bucket_path.read_text(encoding="utf-8"))
                    self.assertNotIn(PRI_UID, bucket["units"])
                    self.assertNotIn(PRI_UID, bucket["ambiguous"])
                    self.assertTrue(bucket["units"] or bucket["ambiguous"] == {})
                self.assertTrue(data["preflight"]["per_anchor"][str(year)]["usa_unit_present"])
            manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
            for key, layer in manifest["layers"].items():
                self.assertEqual(layer["ambiguous_ids"], {})
                self.assertEqual(layer["source_features"], layer["entries"])
            # Old tree untouched.
            for rel, digest in old_files.items():
                self.assertEqual(sha_file(old / rel), digest)
            # SHA256SUMS covers the corrected tree.
            sums = {}
            for line in (out / "SHA256SUMS").read_text(encoding="utf-8").splitlines():
                digest, rel = line.split("  ", 1)
                sums[rel] = digest
            actual = {
                p.relative_to(out).as_posix(): sha_file(p)
                for p in out.rglob("*")
                if p.is_file() and p.name != "SHA256SUMS"
            }
            self.assertEqual(sums, actual)

    def test_shuffled_web_order_does_not_change_selection_or_output(self):
        with tempfile.TemporaryDirectory(prefix="gtamap-pri-") as td:
            base = Path(td)
            old1, web1, ev1, _ = build_fixture(base / "a", shuffle_pri=False)
            out1 = base / "out1"
            proc1 = run_script(old1, web1, ev1, out1)
            self.assertEqual(proc1.returncode, 0, proc1.stderr + proc1.stdout)
            old2, web2, ev2, _ = build_fixture(base / "b", shuffle_pri=True)
            out2 = base / "out2"
            proc2 = run_script(old2, web2, ev2, out2)
            self.assertEqual(proc2.returncode, 0, proc2.stderr + proc2.stdout)
            for rel in ("manifest.json", "availability.json"):
                self.assertEqual(
                    json.loads((out1 / rel).read_text(encoding="utf-8")),
                    json.loads((out2 / rel).read_text(encoding="utf-8")),
                )
            for year in ANCHORS:
                key = f"adm1-{year}"
                for rel in ("meta-all.json", "layer.json"):
                    self.assertEqual(
                        json.loads((out1 / "layers" / key / rel).read_text(encoding="utf-8")),
                        json.loads((out2 / "layers" / key / rel).read_text(encoding="utf-8")),
                    )

    def test_missing_usa_same_domain_record_refuses_before_writing(self):
        with tempfile.TemporaryDirectory(prefix="gtamap-pri-") as td:
            base = Path(td)
            old, web, ev, _ = build_fixture(base, include_usa=False)
            out = base / "out"
            before = {
                p.relative_to(old).as_posix(): sha_file(p)
                for p in old.rglob("*")
                if p.is_file()
            }
            proc = run_script(old, web, ev, out)
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn("PRI BASELINE CORRECTION FAIL", proc.stderr)
            self.assertFalse(out.exists())
            after = {
                p.relative_to(old).as_posix(): sha_file(p)
                for p in old.rglob("*")
                if p.is_file()
            }
            self.assertEqual(before, after)

    def test_tampered_evidence_fingerprint_fails_without_writing(self):
        with tempfile.TemporaryDirectory(prefix="gtamap-pri-") as td:
            base = Path(td)
            old, web, ev, _ = build_fixture(base)
            data = json.loads(ev.read_text(encoding="utf-8"))
            data["rows"][0]["web_8prop"]["web_geom_sha256"] = "0" * 64
            ev.write_text(json.dumps(data), encoding="utf-8")
            out = base / "out"
            proc = run_script(old, web, ev, out)
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn("fingerprints do not match", proc.stderr)
            self.assertFalse(out.exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)
