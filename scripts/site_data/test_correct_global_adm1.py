#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Synthetic regression for scripts/site_data/correct_global_adm1.py.

Fixtures are tiny synthetic GeoParquet files and never represent v1.1 counts.
Set GTAMAP_TEST_TMP to a writable temporary directory if the system temp
directory is not desired; the test itself is path-agnostic.
"""
import csv
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile

import pyarrow as pa
import pyarrow.parquet as pq

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "correct_global_adm1.py")
TMP_BASE = os.environ.get("GTAMAP_TEST_TMP") or tempfile.gettempdir()
os.makedirs(TMP_BASE, exist_ok=True)
WORK = tempfile.mkdtemp(prefix="correct-adm1-test-", dir=TMP_BASE)

TARGET_UID = "u_90e016649460"
TARGET_ISO = "PRI"
YEARS = (2000, 2010, 2020, 2025)
EXPECTED_KEPT = {2000: 0, 2010: 0, 2020: 1, 2025: 1}


def check(cond, msg):
    if not cond:
        raise AssertionError(msg)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def make_schema():
    geo = json.dumps({
        "primary_column": "geometry",
        "columns": {"geometry": {
            "encoding": "WKB",
            "geometry_types": [],
            "crs": {"$schema": "https://proj.org/schemas/v0.7/projjson.schema.json",
                    "type": "GeographicCRS", "name": "WGS 84",
                    "id": {"authority": "EPSG", "code": 4326}},
        }},
    }).encode("utf-8")
    ext_meta = json.dumps({"crs": {"id": {"authority": "EPSG", "code": 4326}}}).encode()
    geom_field = pa.field("geometry", pa.binary(), metadata={
        b"ARROW:extension:name": b"geoarrow.wkb",
        b"ARROW:extension:metadata": ext_meta,
    })
    fields = [
        pa.field("unit_id", pa.string()), pa.field("iso3", pa.string()),
        pa.field("name", pa.string()), pa.field("snapshot_year", pa.string()),
        pa.field("src_vintage", pa.string()), pa.field("src_id", pa.string()),
        pa.field("geom_year", pa.string()), pa.field("geom_origin", pa.string()),
        pa.field("shape_id", pa.string()), pa.field("vintage_year", pa.string()),
        pa.field("area_km2", pa.float64()), pa.field("conf_note", pa.string()),
        geom_field, pa.field("disputed", pa.bool_()),
        pa.field("parent_unit_id", pa.string()),
    ]
    return pa.schema(fields, metadata={b"geo": geo})


def box_wkb(year):
    import shapely
    return shapely.to_wkb(shapely.box(-67.0 + year * 0.0001, 17.8,
                                      -65.2 + year * 0.0001, 18.5))


def write_parquet(path, schema, cols):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    table = pa.Table.from_pydict(cols, schema=schema)
    pq.write_table(table, path, compression="ZSTD", version="2.6")
    return open(path, "rb").read()


def write_csv_with_comment(path, comment, rows):
    with open(path, "w", encoding="utf-8-sig", newline="") as fh:
        if comment:
            fh.write(comment + "\n")
        w = csv.DictWriter(fh, fieldnames=list(rows[0].keys()), quoting=csv.QUOTE_ALL)
        w.writeheader()
        w.writerows(rows)


def build_fixture(root):
    schema = make_schema()
    country_rows = {}
    for y in range(2011, 2026):
        country_rows[y] = {
            "snapshot_year": y, "iso3": TARGET_ISO, "unit_id": TARGET_UID,
            "name": "Puerto Rico", "src_vintage": str(y),
            "src_id": f"SRC-PRI-TIGER-{y}", "area_km2": 8931.84,
            "geometry": box_wkb(y),
        }
    c_schema = pa.schema([
        pa.field("snapshot_year", pa.int64()), pa.field("iso3", pa.string()),
        pa.field("unit_id", pa.string()), pa.field("name", pa.string()),
        pa.field("src_vintage", pa.string()), pa.field("src_id", pa.string()),
        pa.field("area_km2", pa.float64()), pa.field("geometry", pa.binary()),
    ])
    c_cols = {f.name: [country_rows[y][f.name] for y in range(2011, 2026)]
              for f in c_schema}
    c_path = os.path.join(root, "countries", "PRI", "PRI_adm1_timeseries.parquet")
    c_data = write_parquet(c_path, c_schema, c_cols)
    zpath = os.path.join(root, "countries", "PRI.zip")
    with zipfile.ZipFile(zpath, "w", compression=zipfile.ZIP_STORED) as z:
        z.writestr("PRI_adm1_timeseries.parquet", c_data)
    zip_data = open(zpath, "rb").read()

    members_rows = [{
        "path": "countries\\PRI\\PRI_adm1_timeseries.parquet",
        "bytes": len(c_data), "sha256": sha(c_data),
        "n_rows": 15, "iso3": "PRI", "level": "ADM1",
        "years_covered": ";".join(str(y) for y in range(2011, 2026)),
        "area_sum_km2": "", "note": "",
    }]
    for anchor in YEARS:
        rows = {
            "unit_id": ["u_other_1", "u_222853f1568c"],
            "iso3": ["AAA", "USA"],
            "name": ["Other", "Puerto Rico"],
            "snapshot_year": [str(anchor), str(anchor)],
            "src_vintage": ["2020", "2025"],
            "src_id": ["SRC-OTHER-2020", "SRC-USA-2025"],
            "geom_year": [str(anchor), "2025"],
            "geom_origin": ["official_actual", "official_actual"],
            "shape_id": ["AAA-ADM1-1", "USA-ADM1-PR"],
            "vintage_year": ["", ""],
            "area_km2": [100.0, 13791.279],
            "conf_note": ["", ""],
            "geometry": [box_wkb(1900), box_wkb(1901)],
            "disputed": [False, False],
            "parent_unit_id": ["u_p_other", "u_ca262d624294"],
        }
        for y in range(2011, 2026):
            rows["unit_id"].append(TARGET_UID)
            rows["iso3"].append(TARGET_ISO)
            rows["name"].append("Puerto Rico")
            rows["snapshot_year"].append(str(anchor))
            rows["src_vintage"].append(str(y))
            rows["src_id"].append(f"SRC-PRI-TIGER-{y}")
            rows["geom_year"].append("2025")
            rows["geom_origin"].append("current_carried_back")
            rows["shape_id"].append("PRI-ADM1-SYNTH-2025")
            rows["vintage_year"].append("2025")
            rows["area_km2"].append(country_rows[y]["area_km2"])
            rows["conf_note"].append(
                f"v1.1 fixture: 本单元 v1.0 全时段缺失，按惯例回填至 {anchor} 快照")
            rows["geometry"].append(country_rows[y]["geometry"])
            rows["disputed"].append(False)
            rows["parent_unit_id"].append("u_fd53aa001906")
        for k, v in {
            "unit_id": "u_tail", "iso3": "ZZZ", "name": "Tail",
            "snapshot_year": str(anchor), "src_vintage": "2025", "src_id": "SRC-TAIL",
            "geom_year": "2025", "geom_origin": "official_actual",
            "shape_id": "ZZZ-ADM1", "vintage_year": "", "area_km2": 1.0,
            "conf_note": "", "geometry": box_wkb(1800), "disputed": False,
            "parent_unit_id": "u_p_tail",
        }.items():
            rows[k].append(v)
        p = os.path.join(root, "global", str(anchor),
                         f"gtamap_adm1_{anchor}.geoparquet")
        data = write_parquet(p, schema, rows)
        members_rows.append({
            "path": f"global\\{anchor}\\gtamap_adm1_{anchor}.geoparquet",
            "bytes": len(data), "sha256": sha(data), "n_rows": len(rows["unit_id"]),
            "iso3": "", "level": "ADM1", "years_covered": str(anchor),
            "area_sum_km2": "", "note": "",
        })
    members_path = os.path.join(root, "release-members.csv")
    write_csv_with_comment(
        members_path, "# synthetic publication manifest | files=synthetic", members_rows)
    packages_path = os.path.join(root, "country-packages.csv")
    with open(packages_path, "w", encoding="utf-8-sig", newline="") as fh:
        w = csv.DictWriter(
            fh, fieldnames=["iso3", "entity_type", "zip_bytes", "zip_sha256", "download_url"])
        w.writeheader()
        w.writerow({"iso3": "PRI", "entity_type": "country", "zip_bytes": len(zip_data),
                    "zip_sha256": sha(zip_data),
                    "download_url": "https://example.invalid/PRI.zip"})
    return {
        "schema": schema, "country_rows": country_rows,
        "release_members": members_path, "country_packages": packages_path,
        "country_zip": zpath, "country_parquet": c_path,
        "members_rows": members_rows,
    }


def run_cli(args):
    return subprocess.run(
        [sys.executable, "-I", SCRIPT] + args,
        capture_output=True, text=True, encoding="utf-8", errors="replace",
        cwd=WORK)


def read_all(path):
    pf = pq.ParquetFile(path)
    return pf, pf.read()


def compare_untouched(src_path, out_path):
    pf_s, t_s = read_all(src_path)
    pf_o, t_o = read_all(out_path)
    check(t_o.schema.equals(t_s.schema), f"schema changed: {out_path}")
    check(dict(pf_o.metadata.metadata or {}) == dict(pf_s.metadata.metadata or {}),
          f"file key-value metadata changed: {out_path}")
    s_rows = t_s.to_pylist()
    o_rows = t_o.to_pylist()
    non_target = [
        r for r in s_rows
        if not (r["unit_id"] == TARGET_UID and r["iso3"] == TARGET_ISO)
    ]
    out_non_target = [
        r for r in o_rows
        if not (r["unit_id"] == TARGET_UID and r["iso3"] == TARGET_ISO)
    ]
    check(len(out_non_target) == len(non_target),
          f"non-target row count mismatch {len(out_non_target)} != {len(non_target)}")
    for a, b in zip(non_target, out_non_target):
        check(a == b, f"unaffected row changed: {a} vs {b}")
    usa = [r for r in o_rows if r["unit_id"] == "u_222853f1568c"
           and r["iso3"] == "USA" and r["name"] == "Puerto Rico"]
    check(len(usa) == 1, "USA Puerto Rico row was altered or removed")


def main():
    try:
        root = os.path.join(WORK, "source")
        os.makedirs(root, exist_ok=True)
        fx = build_fixture(root)
        base_args = [
            "--source-root", root,
            "--release-members", fx["release_members"],
            "--country-packages", fx["country_packages"],
            "--country-zip", fx["country_zip"],
        ]

        # 1. dry-run writes nothing and reports 0/0/1/1 policy
        dry_out = os.path.join(WORK, "dry-out")
        r = run_cli(base_args + ["--output-root", dry_out, "--dry-run"])
        check(r.returncode == 0, f"dry-run failed: {r.stderr}")
        check(not os.path.exists(dry_out), "dry-run created output directory")
        plan = json.loads(r.stdout)
        check(plan["dry_run"] is True and plan["country_evidence"] is not None,
              "dry-run plan missing evidence")
        check(plan["kept_rows_by_year"] == {"2000": 0, "2010": 0, "2020": 1, "2025": 1},
              f"wrong kept policy: {plan['kept_rows_by_year']}")
        for y in YEARS:
            check(plan["years"][str(y)]["target_rows"] == 15,
                  f"dry-run target count wrong for {y}")
            check(plan["years"][str(y)]["overlap_usa_puerto_rico_rows"] == 1,
                  f"overlap USA row not counted for {y}")

        # 2. apply default patch
        out1 = os.path.join(WORK, "custom-out-one")
        r = run_cli(base_args + ["--output-root", out1])
        check(r.returncode == 0, f"apply failed: {r.stderr}")
        rep = json.loads(r.stdout)
        check("cross_iso_overlap_note" in rep, "overlap note missing from report")
        for y in YEARS:
            src = os.path.join(root, "global", str(y), f"gtamap_adm1_{y}.geoparquet")
            out = os.path.join(out1, "global", str(y), f"gtamap_adm1_{y}.geoparquet")
            compare_untouched(src, out)
            t_o = read_all(out)[1]
            pri = [r for r in t_o.to_pylist()
                   if r["unit_id"] == TARGET_UID and r["iso3"] == TARGET_ISO]
            check(len(pri) == EXPECTED_KEPT[y],
                  f"{y}: expected {EXPECTED_KEPT[y]} PRI rows, got {len(pri)}")
            if y in (2020, 2025):
                check(pri[0]["src_vintage"] == str(y)
                      and pri[0]["snapshot_year"] == str(y)
                      and pri[0]["src_id"] == f"SRC-PRI-TIGER-{y}",
                      f"{y}: kept row is not the corresponding-year row")
                check(pri[0]["geometry"] == fx["country_rows"][y]["geometry"],
                      f"{y}: kept geometry does not match country evidence")
            check(rep["years"][str(y)]["kept_rows"] == EXPECTED_KEPT[y],
                  f"{y}: report kept_rows wrong")
            check(rep["years"][str(y)]["removed_rows"] == 15 - EXPECTED_KEPT[y],
                  f"{y}: report removed_rows wrong")
            check(not os.path.abspath(out).startswith(os.path.abspath(root) + os.sep),
                  "output written inside source root")

        # 3. deterministic repeat + researcher-selected output
        out2 = os.path.join(WORK, "another", "nested", "out")
        r2 = run_cli(base_args + ["--output-root", out2])
        check(r2.returncode == 0, f"second apply failed: {r2.stderr}")
        for y in YEARS:
            a = open(os.path.join(out1, "global", str(y), f"gtamap_adm1_{y}.geoparquet"),
                     "rb").read()
            b = open(os.path.join(out2, "global", str(y), f"gtamap_adm1_{y}.geoparquet"),
                     "rb").read()
            check(a == b, f"non-deterministic output for {y}")

        # 4. explicit --input YEAR=PATH files also work
        explicit = ["--release-members", fx["release_members"],
                    "--country-packages", fx["country_packages"],
                    "--country-parquet", fx["country_parquet"]]
        for y in YEARS:
            explicit += ["--input", f"{y}={os.path.join(root, 'global', str(y), f'gtamap_adm1_{y}.geoparquet')}"]
        out3 = os.path.join(WORK, "explicit-out")
        r = run_cli(explicit + ["--output-root", out3])
        check(r.returncode == 0, f"explicit input failed: {r.stderr}")
        for y in YEARS:
            a = open(os.path.join(out1, "global", str(y), f"gtamap_adm1_{y}.geoparquet"),
                     "rb").read()
            b = open(os.path.join(out3, "global", str(y), f"gtamap_adm1_{y}.geoparquet"),
                     "rb").read()
            check(a == b, f"explicit-input output differs for {y}")

        # 5. negative: source without defect must not patch
        bad_root = os.path.join(WORK, "bad-source")
        shutil.copytree(root, bad_root)
        p = os.path.join(bad_root, "global", "2000", "gtamap_adm1_2000.geoparquet")
        t = pq.read_table(p)
        keep_mask = pa.array([
            not (r["unit_id"] == TARGET_UID and r["iso3"] == TARGET_ISO
                 and r["src_vintage"] == "2011")
            for r in t.to_pylist()
        ])
        pq.write_table(t.filter(keep_mask), p, compression="ZSTD", version="2.6")
        rows = [dict(r) for r in fx["members_rows"]]
        for row in rows:
            if row["path"].endswith("gtamap_adm1_2000.geoparquet"):
                data = open(p, "rb").read()
                row["bytes"] = str(len(data))
                row["sha256"] = sha(data)
        bad_members = os.path.join(bad_root, "release-members.csv")
        write_csv_with_comment(bad_members, "# synthetic", rows)
        bad_out = os.path.join(WORK, "bad-out")
        r = run_cli(["--source-root", bad_root,
                     "--release-members", bad_members,
                     "--country-packages", fx["country_packages"],
                     "--country-zip", fx["country_zip"],
                     "--output-root", bad_out])
        check(r.returncode != 0, "non-defective source should be refused")
        check("refusing to fabricate" in r.stderr or "expected 15" in r.stderr,
              f"unexpected error text: {r.stderr}")
        check(not os.path.exists(os.path.join(bad_out, "global")),
              "refused run created output")

        # 6. negative: missing matching member row is never bypassed
        no_member_path = os.path.join(WORK, "no-member.csv")
        write_csv_with_comment(
            no_member_path, "# synthetic",
            [row for row in fx["members_rows"]
             if not row["path"].startswith("countries\\PRI")])
        out4 = os.path.join(WORK, "no-member-out")
        r = run_cli(["--source-root", root,
                     "--release-members", no_member_path,
                     "--country-packages", fx["country_packages"],
                     "--country-zip", fx["country_zip"],
                     "--output-root", out4])
        check(r.returncode != 0 and "has no entry" in r.stderr,
              f"missing member not refused: {r.stderr}")
        check(not os.path.exists(os.path.join(out4, "global")),
              "missing-member run created output")

        # 7. negative: PRI zip size mismatch refused before reading
        bad_zip = os.path.join(WORK, "PRI_bad.zip")
        open(bad_zip, "wb").write(open(fx["country_zip"], "rb").read() + b"x")
        out5 = os.path.join(WORK, "bad-zip-out")
        r = run_cli(["--source-root", root,
                     "--release-members", fx["release_members"],
                     "--country-packages", fx["country_packages"],
                     "--country-zip", bad_zip,
                     "--output-root", out5])
        check(r.returncode != 0 and "PRI.zip bytes mismatch" in r.stderr,
              f"zip size mismatch not refused: {r.stderr}")
        check(not os.path.exists(os.path.join(out5, "global")),
              "bad-zip run created output")

        # 8. negative: source hash mismatch refused
        bad_members2 = os.path.join(WORK, "bad-hash.csv")
        rows = [dict(r) for r in fx["members_rows"]]
        rows[1]["sha256"] = "0" * 64
        write_csv_with_comment(bad_members2, "# synthetic", rows)
        out6 = os.path.join(WORK, "bad-hash-out")
        r = run_cli(["--source-root", root,
                     "--release-members", bad_members2,
                     "--country-packages", fx["country_packages"],
                     "--country-zip", fx["country_zip"],
                     "--output-root", out6])
        check(r.returncode != 0 and "sha256 mismatch" in r.stderr,
              f"hash mismatch not refused: {r.stderr}")
        check(not os.path.exists(os.path.join(out6, "global")),
              "hash-mismatch run created output")

        # 9. negative: output inside source root / in-place refused
        r = run_cli(base_args + ["--output-root", root])
        check(r.returncode != 0 and "read-only source root" in r.stderr,
              f"in-place output not refused: {r.stderr}")
        r = run_cli(explicit + ["--output-root", root])
        check(r.returncode != 0 and "in-place rewrite" in r.stderr,
              f"explicit-input in-place output not refused: {r.stderr}")

        print("PASS: all synthetic correction regression checks passed")
        return 0
    finally:
        shutil.rmtree(WORK, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
