#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Synthetic regression for scripts/site_data/correct_global_web_adm1.py.

All fixtures are tiny synthetic GeoJSON / PMTiles files; they never represent
real v1.1 counts.  Set GTAMAP_TEST_TMP to a writable directory (e.g.
Z:/gtamap-real-20261217/tmp/a69/test_tmp) to keep test files off C:.
"""
from __future__ import annotations

import gzip
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "correct_global_web_adm1.py")
TMP_BASE = os.environ.get("GTAMAP_TEST_TMP") or tempfile.gettempdir()
os.makedirs(TMP_BASE, exist_ok=True)
WORK = tempfile.mkdtemp(prefix="a69-correct-web-adm1-", dir=TMP_BASE)

TARGET_UID = "u_90e016649460"
USA_UID = "u_222853f1568c"
YEARS = (2000, 2010, 2020, 2025)


def check(cond, msg):
    if not cond:
        raise AssertionError(msg)


def sha_bytes(data):
    return hashlib.sha256(data).hexdigest()


def canonical(geom):
    raw = json.dumps(geom, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return sha_bytes(raw)


def box(x0, y0, x1, y1):
    return {"type": "Polygon", "coordinates": [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]}


def pri_geom(i):
    # Full island-ish box inside the USA box, tiny deterministic variation.
    d = (i + 1) * 0.0001
    return box(-67.0 + d, 17.9, -65.4 - d, 18.4)


def props(uid, iso3, name, area):
    return {
        "unit_id": uid, "iso3": iso3, "name": name,
        "parent_unit_id": "u_parent_" + iso3,
        "conf_grade": "A", "area_km2": area,
        "political_view": "international_default", "disputed": False,
    }


def fmt_feature(props_dict, geom):
    return '{"type":"Feature","properties":%s,"geometry":%s}' % (
        json.dumps(props_dict, ensure_ascii=False), json.dumps(geom, separators=(",", ":")))


def build_fixture(root):
    web_dir = os.path.join(root, "web")
    os.makedirs(web_dir, exist_ok=True)
    rows = []
    for year in YEARS:
        feats = []
        # untouched leading + trailing features
        feats.append((props("u_other_aaa", "AAA", "Other", 100.0), box(-10, -10, -9, -9), "other"))
        feats.append((props(USA_UID, "USA", "Puerto Rico", 13791.279),
                      box(-68.0, 17.8, -65.0, 18.5), "usa"))
        for i in range(15):
            area = 8931.8492758091 if i < 2 else (8931.8492325049 if i < 10 else 8931.8492325048)
            if year == 2025:
                area = round(area, 12) + i * 1e-12
            p = props(TARGET_UID, "PRI", "Puerto Rico", area)
            p["parent_unit_id"] = "u_fd53aa001906"
            feats.append((p, pri_geom(i), "pri%d" % i))
        feats.append((props("u_tail_zzz", "ZZZ", "Tail", 1.0), box(1, 1, 2, 2), "tail"))
        # reorder so PRI is at the end (real files have target block last)
        feats = [f for f in feats if f[2] in ("other", "usa", "tail")] + \
                [f for f in feats if f[2].startswith("pri")]
        raw_features = [fmt_feature(p, g) for p, g, _ in feats]
        path = os.path.join(web_dir, f"global_adm1_{year}.geojson")
        with open(path, "w", encoding="utf-8", newline="\n") as fh:
            fh.write('{"type":"FeatureCollection","features":[' + ",".join(raw_features) + "]}")
        for i, (p, g, tag) in enumerate(feats):
            if tag.startswith("pri"):
                idx = int(tag[3:])
                keep_decision = ("1 time_uncertain/missing slot; 0 geometry rows"
                                 if year in (2000, 2010) else f"keep idx{9 if year == 2020 else 14} only")
                keep_basis = (f"no PRI snapshot <={year}" if year in (2000, 2010)
                              else f"PRI snapshot_year={year}")
                rows.append({
                    "anchor_year": year,
                    "row_index_0based": idx,
                    "matched_pkg_year": 2011 + idx,
                    "source_7col": {
                        "unit_id": TARGET_UID, "iso3": "PRI",
                        "name": "Puerto Rico", "conf_grade": "A",
                        "political_view": "international_default", "disputed": False,
                    },
                    "web_8prop": {**p, "web_geom_sha256": canonical(g)},
                    "keep_decision": keep_decision,
                    "keep_basis": keep_basis,
                })
    ev = {
        "review": "synthetic fixture",
        "row_count": 60,
        "summary": {
            "all_15x4_are_2011_2025_records_not_same_record_duplicates": True,
            "minimal_keep_table": {
                "2000": {"before": 15, "drop": 15},
                "2010": {"before": 15, "drop": 15},
                "2020": {"before": 15, "drop": 14},
                "2025": {"before": 15, "drop": 14},
            },
            "impact": {"web_files": 4, "tiles_files": 4},
        },
        "rows": rows,
    }
    ev_path = os.path.join(root, "evidence.json")
    with open(ev_path, "w", encoding="utf-8") as fh:
        json.dump(ev, fh, ensure_ascii=False, indent=2)
    pm_path = build_fixture_pmtiles(root)
    return {"web_dir": web_dir, "evidence": ev_path, "pmtiles": pm_path}


def build_fixture_pmtiles(root):
    import mapbox_vector_tile
    from pmtiles.tile import Compression, TileType, serialize_header, zxy_to_tileid
    from pmtiles.writer import Writer

    def feat(p, coords):
        return {"properties": p, "geometry": {"type": "Polygon", "coordinates": coords}}

    tile0 = [
        feat({"unit_id": "u_other_aaa", "iso3": "AAA", "name": "Other",
              "conf_grade": "A", "political_view": "international_default", "disputed": "False"},
             [[[10, 10], [100, 10], [100, 100], [10, 100], [10, 10]]]),
        feat({"unit_id": USA_UID, "iso3": "USA", "name": "Puerto Rico",
              "conf_grade": "A", "political_view": "international_default", "disputed": "False"},
             [[[100, 100], [900, 100], [900, 900], [100, 900], [100, 100]]]),
    ]
    for i in range(15):
        tile0.append(feat(
            {"unit_id": TARGET_UID, "iso3": "PRI", "name": "Puerto Rico",
             "conf_grade": "A", "political_view": "international_default", "disputed": "False"},
            [[[120 + i, 120], [800 - i, 120], [800 - i, 800], [120 + i, 800], [120 + i, 120]]]))
    tile1 = [
        feat({"unit_id": "u_tail_zzz", "iso3": "ZZZ", "name": "Tail",
              "conf_grade": "A", "political_view": "international_default", "disputed": "False"},
             [[[10, 10], [100, 10], [100, 100], [10, 100], [10, 10]]]),
    ]

    def enc(feats):
        return mapbox_vector_tile.encode(
            [{"name": "adm1", "features": feats}],
            default_options={"y_coord_down": False, "extents": 4096,
                             "check_winding_order": False})

    meta = {
        "name": "adm1_2025", "description": "synthetic fixture",
        "version": "2", "format": "pbf", "type": "overlay", "scheme": "tms",
        "json": json.dumps({
            "vector_layers": [{"id": "adm1", "minzoom": 0, "maxzoom": 1}],
            "tilestats": {"layerCount": 1, "layers": [{"layer": "adm1", "count": 17}]},
        }),
    }
    pm_dir = os.path.join(root, "pmtiles_src")
    os.makedirs(pm_dir, exist_ok=True)
    path = os.path.join(pm_dir, "adm1_2025.pmtiles")
    header = {
        "version": 3, "clustered": True,
        "internal_compression": Compression.GZIP,
        "tile_compression": Compression.GZIP, "tile_type": TileType.MVT,
        "min_zoom": 0, "max_zoom": 1,
        "min_lon_e7": -1800000000, "min_lat_e7": -850000000,
        "max_lon_e7": 1800000000, "max_lat_e7": 850000000,
        "center_zoom": 0, "center_lon_e7": 0, "center_lat_e7": 0,
    }
    with open(path, "wb") as fh:
        w = Writer(fh)
        w.write_tile(zxy_to_tileid(0, 0, 0), gzip.compress(enc(tile0), mtime=0))
        w.write_tile(zxy_to_tileid(1, 0, 0), gzip.compress(enc(tile1), mtime=0))
        w.finalize(header, meta)
    return path


def run_cli(args):
    return subprocess.run(
        [sys.executable, "-I", "-X", "utf8", SCRIPT] + args,
        capture_output=True, text=True, encoding="utf-8", errors="replace", cwd=WORK)


def load_features(path):
    d = json.load(open(path, encoding="utf-8"))
    return d["features"]


def main():
    try:
        fx = build_fixture(WORK)
        base = ["--web-dir", fx["web_dir"], "--evidence", fx["evidence"]]

        # 1. dry-run writes nothing
        dry_out = os.path.join(WORK, "dry-out")
        r = run_cli(base + ["--pmtiles-src", fx["pmtiles"], "--out-root", dry_out, "--dry-run"])
        check(r.returncode == 0, "dry-run failed: " + r.stderr)
        check(not os.path.exists(dry_out), "dry-run created output directory")
        plan = json.loads(r.stdout)
        check(plan["time_correction"]["kept_rows_pattern"] == [0, 0, 1, 1], "dry-run time pattern")
        check(plan["display_dedup"]["kept_rows_pattern"] == [0, 0, 0, 0], "dry-run display pattern")
        check(plan["pmtiles"]["pri_occurrences"] == 15, "dry-run PMTiles PRI occurrences")
        check(plan["pmtiles"]["usa_tile_count"] == 1, "dry-run PMTiles USA tiles")

        # 2. apply
        out = os.path.join(WORK, "out")
        r = run_cli(base + ["--pmtiles-src", fx["pmtiles"], "--out-root", out])
        check(r.returncode == 0, "apply failed: " + r.stderr)
        rep = json.load(open(os.path.join(out, "report.json"), encoding="utf-8"))
        check(rep["counts"]["time_corrected_feature_counts"] == [3, 3, 4, 4],
              "time corrected counts: " + str(rep["counts"]))
        check(rep["counts"]["default_display_feature_counts"] == [3, 3, 3, 3],
              "display counts: " + str(rep["counts"]))
        check(rep["outputs"]["time_corrected"]["2020"]["verification"]["pri_target_rows_kept"] == 1,
              "2020 time kept one")
        check(rep["outputs"]["time_corrected"]["2025"]["verification"]["pri_target_rows_kept"] == 1,
              "2025 time kept one")
        check(rep["outputs"]["time_corrected"]["2020"]["kept_target_rows"] == [9],
              "2020 kept index 9")
        check(rep["outputs"]["time_corrected"]["2025"]["kept_target_rows"] == [14],
              "2025 kept index 14")
        check(rep["outputs"]["default_display"]["2020"]["kept_target_rows"] == [],
              "2020 display removed PRI")

        # exact unchanged features + USA untouched, and time kept row content
        for year in YEARS:
            src_feats = load_features(os.path.join(fx["web_dir"], f"global_adm1_{year}.geojson"))
            time_feats = load_features(os.path.join(out, "web_time_corrected", f"global_adm1_{year}.geojson"))
            disp_feats = load_features(os.path.join(out, "web", f"global_adm1_{year}.geojson"))
            src_by_tag = []
            for f in src_feats:
                p = f["properties"]
                tag = "pri" if p["unit_id"] == TARGET_UID else p["unit_id"]
                src_by_tag.append((tag, f))
            kept_pri = {"2020": 1, "2025": 1}.get(str(year), 0)
            check(len(time_feats) == len(src_feats) - 15 + kept_pri, f"{year} time len")
            check(len(disp_feats) == len(src_feats) - 15, f"{year} display len")
            # display keeps every non-target feature in order, byte-semantics preserved
            non_target = [f for f in src_feats if f["properties"]["unit_id"] != TARGET_UID]
            check(disp_feats == non_target, f"{year} display non-target changed")
            usa = [f for f in disp_feats if f["properties"]["unit_id"] == USA_UID]
            check(len(usa) == 1 and usa[0] == [f for f in src_feats if f["properties"]["unit_id"] == USA_UID][0],
                  f"{year} USA Puerto Rico changed")
            if kept_pri:
                idx = 9 if year == 2020 else 14
                src_pri = [f for f in src_feats if f["properties"]["unit_id"] == TARGET_UID]
                time_pri = [f for f in time_feats if f["properties"]["unit_id"] == TARGET_UID]
                check(len(time_pri) == 1 and time_pri[0] == src_pri[idx], f"{year} kept row mismatch")
                check([f for f in time_feats if f["properties"]["unit_id"] != TARGET_UID] == non_target,
                      f"{year} time non-target changed")
            else:
                check(time_feats == non_target, f"{year} 2000/2010 should remove all PRI")

        pm = json.load(open(os.path.join(out, "public_info.json"), encoding="utf-8")) \
            if os.path.exists(os.path.join(out, "public_info.json")) else None
        info = json.load(open(os.path.join(out, "web", "global_adm1_pri_missing_info.json"), encoding="utf-8"))
        check([m["year"] for m in info["public_missing_info"]] == [2000, 2010],
              "public missing info years")
        check(all(m["geometry_rows"] == 0 for m in info["public_missing_info"]),
              "public missing info geometry_rows")
        check(info["time_correction"]["kept_rows_pattern"] == [0, 0, 1, 1],
              "public info time pattern")
        check(info["display_dedup"]["kept_rows_pattern"] == [0, 0, 0, 0],
              "public info display pattern")

        # PMTiles checks
        from pmtiles.reader import MemorySource, all_tiles
        from pmtiles.tile import deserialize_header
        import mapbox_vector_tile
        pm_out = os.path.join(out, "pmtiles", "map", "adm1_2025.pmtiles")
        check(os.path.getsize(pm_out) < 25_000_000, "fixture PMTiles unexpectedly large")
        gb = MemorySource(open(pm_out, "rb").read())
        hdr = deserialize_header(gb(0, 127))
        tiles = {zxy: gzip.decompress(data) for zxy, data in all_tiles(gb)}
        check((0, 0, 0) in tiles and (1, 0, 0) in tiles, "PMTiles tiles missing")
        dec0 = mapbox_vector_tile.decode(tiles[(0, 0, 0)], default_options={"y_coord_down": False})
        props0 = [f["properties"] for f in dec0["adm1"]["features"]]
        uids0 = [p["unit_id"] for p in props0]
        check(TARGET_UID not in uids0, "PRI still in corrected tile")
        check(USA_UID in uids0 and "u_other_aaa" in uids0, "USA/other removed from corrected tile")
        dec1 = mapbox_vector_tile.decode(tiles[(1, 0, 0)], default_options={"y_coord_down": False})
        check([f["properties"]["unit_id"] for f in dec1["adm1"]["features"]] == ["u_tail_zzz"],
              "unaffected tile changed")
        check(pm["pmtiles"] if pm else True, "unreachable")

        # 3. re-run without force refuses, with force succeeds
        r = run_cli(base + ["--pmtiles-src", fx["pmtiles"], "--out-root", out])
        check(r.returncode != 0, "overwrite without --force should fail")
        r = run_cli(base + ["--pmtiles-src", fx["pmtiles"], "--out-root", out, "--force"])
        check(r.returncode == 0, "force rerun failed: " + r.stderr)

        # 4. output inside source refused
        bad_out = os.path.join(fx["web_dir"], "out")
        r = run_cli(base + ["--out-root", bad_out])
        check(r.returncode != 0 and not os.path.exists(bad_out), "out inside web-dir should fail")

        # 5. tampered evidence refused before writing
        ev = json.load(open(fx["evidence"], encoding="utf-8"))
        ev["rows"][0]["web_8prop"]["area_km2"] = 1.0
        bad_ev = os.path.join(WORK, "bad_evidence.json")
        json.dump(ev, open(bad_ev, "w", encoding="utf-8"))
        bad_out2 = os.path.join(WORK, "bad-out")
        r = run_cli(["--web-dir", fx["web_dir"], "--evidence", bad_ev,
                     "--out-root", bad_out2, "--dry-run"])
        check(r.returncode != 0 and not os.path.exists(bad_out2),
              "tampered evidence should fail before writes")

        print("A69 synthetic regression PASS:", WORK)
        return 0
    except Exception as exc:
        print("A69 synthetic regression FAIL:", exc, file=sys.stderr)
        raise


if __name__ == "__main__":
    raise SystemExit(main())
