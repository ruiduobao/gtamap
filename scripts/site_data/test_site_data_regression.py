#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Small synthetic-input regression for scripts/site_data.

Builds real (tiny) GeoParquet / ZIP / PMTiles through the CLIs in a temporary
directory on the F: drive (override with GTAMAP_TEST_TMP).  The synthetic data
is test-only and never represents release v1.1 counts.
"""
import csv
import errno
import hashlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(os.path.dirname(HERE))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import common  # noqa: E402

BUILD_SITE = os.path.join(HERE, "build_site_data.py")
BUILD_PMT = os.path.join(HERE, "build_pmtiles.py")
DEFAULT_TMP_BASE = os.path.join(os.path.dirname(REPO_ROOT), "gtamap_tmp")
TMP_BASE = common.norm(os.environ.get("GTAMAP_TEST_TMP", DEFAULT_TMP_BASE))
os.makedirs(TMP_BASE, exist_ok=True)
WORK = tempfile.mkdtemp(prefix="site-data-regression-", dir=TMP_BASE)


def check(cond, msg):
    if not cond:
        raise AssertionError(msg)


def run_cli(script, args, cwd=None, env_extra=None):
    env = dict(os.environ)
    env.pop("GTAMAP_TEST_TMP", None)
    env["GTAMAP_PMTILES_RETRY_SLEEP"] = "0"
    if env_extra:
        env.update(env_extra)
    return subprocess.run([sys.executable, "-I", script] + args,
                          capture_output=True, text=True, encoding="utf-8",
                          errors="replace", cwd=cwd or WORK, env=env)


def box_wkb(x0, y0, x1, y1):
    import shapely
    return shapely.to_wkb(shapely.box(x0, y0, x1, y1))


def write_parquet(path, cols):
    import pyarrow as pa
    import pyarrow.parquet as pq
    os.makedirs(os.path.dirname(path), exist_ok=True)
    pq.write_table(pa.table(cols), path)
    with open(path, "rb") as fh:
        data = fh.read()
    return data


def build_source(root):
    """Tiny historical-staging-layout source tree (synthetic, 2 ISO + TWN region)."""
    os.makedirs(os.path.join(root, "global"), exist_ok=True)
    os.makedirs(os.path.join(root, "countries"), exist_ok=True)
    manifest_rows = []

    def add_manifest(rel_path, data, n_rows, iso3, level, years):
        manifest_rows.append({
            "path": rel_path, "bytes": len(data),
            "sha256": hashlib.sha256(data).hexdigest(), "n_rows": n_rows,
            "iso3": iso3, "level": level, "years_covered": years,
            "area_sum_km2": "", "note": "",
        })

    afg_box = (60.0, 20.0, 63.0, 23.0)
    ken_box = (35.0, -5.0, 38.0, -2.0)
    for year in (2000, 2010, 2020, 2025):
        p = os.path.join(root, "global", str(year), "gtamap_adm0_%d.geoparquet" % year)
        data = write_parquet(p, {
            "iso3": ["AFG", "KEN"], "name": ["Afghanistan", "Kenya"],
            "conf_grade": ["A", "B"], "src_name": ["Fixture", "Fixture"],
            "unit_id": ["u1", "u2"], "area_km2": [9.0, 9.0],
            "political_view": ["default", "default"], "disputed": [False, False],
            "geometry": [box_wkb(*afg_box), box_wkb(*ken_box)],
        })
        add_manifest("global\\%d\\gtamap_adm0_%d.geoparquet" % (year, year), data, 2, "", "ADM0", str(year))

        p = os.path.join(root, "global", str(year), "gtamap_adm1_%d.geoparquet" % year)
        data = write_parquet(p, {
            "unit_id": ["u11", "u21"], "iso3": ["AFG", "KEN"],
            "name": ["Kabul", "Nairobi"], "parent_unit_id": ["u1", "u2"],
            "conf_grade": ["A", "B"], "area_km2": [4.0, 4.0],
            "political_view": ["default", "default"], "disputed": [False, False],
            "geometry": [box_wkb(60.0, 20.0, 61.5, 21.5), box_wkb(35.0, -5.0, 36.5, -3.5)],
        })
        add_manifest("global\\%d\\gtamap_adm1_%d.geoparquet" % (year, year), data, 2, "", "ADM1", str(year))

    p = os.path.join(root, "global", "2025", "gtamap_adm2_2025.geoparquet")
    data = write_parquet(p, {
        "unit_id": ["u111", "u211", "u311"], "iso3": ["AFG", "KEN", "ATA"],
        "name": ["District A", "District B", "Antarctica Region"],
        "parent_unit_id": ["u11", "u21", ""],
        "conf_grade": ["A", "B", "B"],
        "geom_origin": ["official_actual", "current_carried_back", "official_actual"],
        "political_view": ["default", "default", "default"],
        "disputed": [False, False, False],
        "geometry": [box_wkb(60.0, 20.0, 60.5, 20.5), box_wkb(35.0, -5.0, 35.5, -4.5),
                     box_wkb(-10.0, -80.0, -5.0, -75.0)],
    })
    add_manifest("global\\2025\\gtamap_adm2_2025.geoparquet", data, 3, "", "ADM2", "2025")

    # countries/<ISO>/ staging directories
    country_specs = {
        "AFG": [("ADM0", 2), ("ADM1", 2)],
        "KEN": [("ADM0", 1)],
        "TWN": [("ADM0", 1)],
    }
    for iso, levels in country_specs.items():
        d = os.path.join(root, "countries", iso)
        os.makedirs(d, exist_ok=True)
        for lvl, n in levels:
            fn = "%s_%s_timeseries.parquet" % (iso, lvl.lower())
            data = write_parquet(os.path.join(d, fn), {
                "snapshot_year": [2025] * n, "iso3": [iso] * n, "level": [lvl] * n,
                "unit_id": ["u%d" % i for i in range(n)], "name": ["x"] * n,
                "geometry": [box_wkb(60.0, 20.0, 61.0, 21.0)] * n,
            })
            add_manifest("countries\\%s\\%s" % (iso, fn), data, n, iso, lvl, "2025")
    with open(os.path.join(root, "countries", "AFG", "AFG_extra.gpkg"), "wb") as fh:
        fh.write(b"GPKG-fixture")

    total_bytes = sum(r["bytes"] for r in manifest_rows)
    header = ("# gtamap_v1.1_staging manifest | generated 2026-09-29T05:10:57 | files=%d "
              "| total_bytes=%d | single-pass sha256+parquet-meta" % (len(manifest_rows), total_bytes))
    with open(os.path.join(root, "manifest.csv"), "w", encoding="utf-8", newline="") as fh:
        fh.write(header + "\n")
        w = csv.DictWriter(fh, fieldnames=["path", "bytes", "sha256", "n_rows", "iso3",
                                           "level", "years_covered", "area_sum_km2", "note"],
                           lineterminator="\n")
        w.writeheader()
        for r in manifest_rows:
            w.writerow(r)

    timeseries_rows = sum(r["n_rows"] for r in manifest_rows if r["path"].startswith("countries\\"))
    with open(os.path.join(root, "stats.json"), "w", encoding="utf-8") as fh:
        json.dump({"version": "v1.1", "country_zips": 3,
                   "countries": 2, "regions": 1,
                   "timeseries_rows": timeseries_rows}, fh)

    ev = os.path.join(root, "events")
    os.makedirs(ev, exist_ok=True)
    with open(os.path.join(ev, "AFG_timeline_events.csv"), "w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh, lineterminator="\n")
        w.writerow(["event_id", "event_type", "effective_date", "detail"])
        w.writerow(["AFG-1", "rename", "2020-01-01", "test"])
        w.writerow(["AFG-2", "recode", "2021-01-01", "test"])
    with open(os.path.join(ev, "KEN_osm_events.csv"), "w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh, lineterminator="\n")
        w.writerow(["event_id", "event_type", "effective_date", "detail"])
        w.writerow(["KEN-1", "source_change", "2022-01-01", "test"])
    return root


def copy_fixture(src, name):
    dst = os.path.join(WORK, name)
    shutil.copytree(src, dst)
    return dst


# ------------------------------------------------------------------ common unit
def test_common():
    src = os.path.join(WORK, "common_src")
    os.makedirs(src, exist_ok=True)
    afile = os.path.join(WORK, "existing_regular_file.txt")
    with open(afile, "w", encoding="utf-8") as fh:
        fh.write("x")
    adir = os.path.join(WORK, "existing_dir")
    os.makedirs(adir, exist_ok=True)
    try:
        common.validate_paths([src], {"out-dir": (afile, "dir")})
        raise AssertionError("existing regular file accepted as output dir")
    except NotADirectoryError:
        pass
    try:
        common.validate_paths([src], {"index": (adir, "file")})
        raise AssertionError("existing directory accepted as file output")
    except IsADirectoryError:
        pass
    try:
        common.validate_paths([src], {"out-dir": (os.path.join(src, "sub"), "dir")})
        raise AssertionError("writable path inside source accepted")
    except ValueError:
        pass
    # commit_file: non-cross-device errors propagate, no copy fallback
    tmp = os.path.join(WORK, "commit_tmp.bin")
    with open(tmp, "wb") as fh:
        fh.write(b"payload")
    dst = os.path.join(WORK, "commit_dst.bin")
    with mock.patch.object(common.os, "replace", side_effect=PermissionError("denied")), \
            mock.patch.object(common.shutil, "copyfile",
                              side_effect=AssertionError("fallback must not run")):
        try:
            common.commit_file(tmp, dst)
            raise AssertionError("PermissionError was swallowed")
        except PermissionError:
            pass
    check(os.path.exists(tmp) and not os.path.exists(dst), "failed commit touched files")
    # commit_file: genuine cross-device falls back to copy + replace
    real_replace = os.replace
    calls = []

    def fake_replace(a, b):
        calls.append((a, b))
        if len(calls) == 1:
            raise OSError(errno.EXDEV, "cross-device")
        return real_replace(a, b)

    with mock.patch.object(common.os, "replace", side_effect=fake_replace):
        common.commit_file(tmp, dst)
    check(open(dst, "rb").read() == b"payload" and not os.path.exists(tmp), "cross-device commit failed")
    print("PASS common validate_paths kinds and commit_file error handling")
    shutil.rmtree(src, ignore_errors=True)
    os.remove(afile)
    os.remove(dst)
    shutil.rmtree(adir, ignore_errors=True)


# ------------------------------------------------------------------ site data
def test_site_success(src):
    out = os.path.join(WORK, "site_out")
    tmpd = os.path.join(WORK, "site_tmp")
    r = run_cli(BUILD_SITE, ["all", "--source-root", src, "--output-root", out,
                             "--events-root", os.path.join(src, "events"),
                             "--temp-dir", tmpd, "--version", "v1.1"], cwd=WORK)
    check(r.returncode == 0, "build_site_data all failed:\n" + r.stdout + r.stderr)
    web = os.path.join(out, "web")
    for lv in ("adm0", "adm1"):
        for y in (2000, 2010, 2020, 2025):
            p = os.path.join(web, "global_%s_%d.geojson" % (lv, y))
            check(os.path.isfile(p), "missing " + p)
            gj = json.load(open(p, encoding="utf-8"))
            check(gj["type"] == "FeatureCollection" and len(gj["features"]) == 2, "bad geojson " + p)
    for cont, expected in (("asia", "AFG"), ("africa", "KEN"), ("antarctica", "ATA")):
        p = os.path.join(web, "global_adm2_2025_%s.geojson" % cont)
        check(os.path.isfile(p), "missing adm2 " + cont)
        gj = json.load(open(p, encoding="utf-8"))
        check(len(gj["features"]) == 1 and gj["features"][0]["properties"]["iso3"] == expected,
              "bad adm2 continent output " + cont)
    for cont in ("europe", "north_america", "south_america", "oceania", "other"):
        check(not os.path.exists(os.path.join(web, "global_adm2_2025_%s.geojson" % cont)),
              "empty continent file created: " + cont)

    cm = {row["iso3"]: row for row in csv.DictReader(
        open(os.path.join(out, "country_manifest.csv"), encoding="utf-8-sig", newline=""))}
    check(set(cm) == {"AFG", "KEN", "TWN"}, "country_manifest ISOs " + str(list(cm)))
    check(cm["TWN"]["entity_type"] == "region" and cm["AFG"]["entity_type"] == "country",
          "entity_type wrong")
    check(cm["AFG"]["files"] == "4", "AFG files count expected 4 got " + cm["AFG"]["files"])
    check(cm["KEN"]["files"] == "2", "KEN files count expected 2 got " + cm["KEN"]["files"])
    check(cm["TWN"]["files"] == "1", "TWN files count expected 1 got " + cm["TWN"]["files"])
    for iso, row in cm.items():
        zp = os.path.join(out, "countries", iso + ".zip")
        check(os.path.isfile(zp) and os.path.getsize(zp) == int(row["zip_bytes"]), "zip size " + iso)
        with zipfile.ZipFile(zp) as z:
            names = z.namelist()
            check("README.txt" in names, "README missing " + iso)
            for info in z.infolist():
                if info.filename.endswith((".parquet", ".gpkg")):
                    check(info.compress_type == zipfile.ZIP_STORED, "expected STORED " + info.filename)
                elif info.filename == "README.txt":
                    check(info.compress_type == zipfile.ZIP_DEFLATED, "README should be DEFLATED")
    with zipfile.ZipFile(os.path.join(out, "countries", "AFG.zip")) as z:
        check("AFG_extra.gpkg" in z.namelist() and "AFG_timeline_events.csv" in z.namelist(),
              "AFG package members missing")

    stats = json.load(open(os.path.join(out, "stats.json"), encoding="utf-8"))
    check(stats["version"] == "v1.1", "stats version")
    check(stats["anchors"] == [2000, 2010, 2020, 2025], "anchors " + str(stats.get("anchors")))
    check(stats["country_zips"] == 3 and stats["countries"] == 2 and stats["regions"] == 1,
          "country stats")
    check(stats["timeseries_rows"] == 6, "timeseries_rows " + str(stats.get("timeseries_rows")))
    check(stats["global_geoparquet_files"] == 9, "global files count")
    check(stats["adm2_units_2025"] == 3 and stats["adm2_official"] == 2, "adm2 stats")
    check(stats["events_total"] == 3 and stats["event_datasets"] == 2, "event stats")
    check("error" not in stats, "stats contains error: " + str(stats.get("error")))
    summary = pd_read_csv(os.path.join(out, "events_summary.csv"))
    check(len(summary) == 2, "events_summary rows")
    check(os.path.isfile(os.path.join(web, "events_summary.json")), "events_summary.json missing")
    check(os.path.isfile(os.path.join(out, "all_events.csv")), "all_events.csv missing")
    check(os.path.isfile(os.path.join(out, "manifest.csv")), "manifest copy missing")
    idx = json.load(open(os.path.join(out, "index.json"), encoding="utf-8"))
    check(len(idx["files"]) > 0, "empty index.json")
    print("PASS build_site_data all on synthetic staging input (web/zips/meta/events)")


def pd_read_csv(path):
    return list(csv.DictReader(open(path, encoding="utf-8-sig", newline="")))


def test_site_no_events(src):
    out = os.path.join(WORK, "site_out_noev")
    tmpd = os.path.join(WORK, "site_tmp2")
    r = run_cli(BUILD_SITE, ["all", "--source-root", src, "--output-root", out,
                             "--temp-dir", tmpd], cwd=WORK)
    check(r.returncode == 0, "no-events build failed:\n" + r.stdout + r.stderr)
    check(not os.path.exists(os.path.join(out, "events_summary.csv")), "empty events_summary written")
    check(not os.path.exists(os.path.join(out, "web", "events_summary.json")),
          "empty events_summary.json written")
    check(not os.path.exists(os.path.join(out, "all_events.csv")), "all_events written")
    stats = json.load(open(os.path.join(out, "stats.json"), encoding="utf-8"))
    check("events_total" not in stats and "error" not in stats, "unexpected events keys")
    print("PASS build_site_data without events root omits empty event artifacts")


def test_site_failures(src):
    empty = os.path.join(WORK, "empty_src")
    os.makedirs(empty, exist_ok=True)
    out = os.path.join(WORK, "bad_out1")
    r = run_cli(BUILD_SITE, ["all", "--source-root", empty, "--output-root", out,
                             "--temp-dir", os.path.join(WORK, "bad_tmp1")])
    check(r.returncode != 0 and not os.path.exists(out), "empty source must fail without outputs")

    # version mismatch
    src_v = copy_fixture(src, "src_v110")
    st = json.load(open(os.path.join(src_v, "stats.json"), encoding="utf-8"))
    st["version"] = "v1.10"
    json.dump(st, open(os.path.join(src_v, "stats.json"), "w", encoding="utf-8"))
    out_v = os.path.join(WORK, "bad_out_v")
    r = run_cli(BUILD_SITE, ["web", "adm0_2025", "--source-root", src_v,
                             "--output-root", out_v, "--temp-dir", os.path.join(WORK, "bad_tmp_v"),
                             "--version", "v1.1"])
    check(r.returncode != 0 and not os.path.exists(out_v), "version mismatch must fail")
    r = run_cli(BUILD_SITE, ["web", "adm0_2025", "--source-root", src_v,
                             "--output-root", out_v, "--temp-dir", os.path.join(WORK, "bad_tmp_v2")])
    check(r.returncode != 0 and not os.path.exists(out_v), "manifest/stats version conflict must fail")

    # output-root is an existing regular file
    out_file = os.path.join(WORK, "site_out_file")
    with open(out_file, "w", encoding="utf-8") as fh:
        fh.write("keep")
    r = run_cli(BUILD_SITE, ["web", "adm0_2025", "--source-root", src,
                             "--output-root", out_file, "--temp-dir", os.path.join(WORK, "bad_tmp_f")])
    check(r.returncode != 0 and open(out_file, encoding="utf-8").read() == "keep",
          "existing regular file as output-root must fail and stay untouched")

    # output inside source
    out_in = os.path.join(src, "nested_out")
    r = run_cli(BUILD_SITE, ["web", "adm0_2025", "--source-root", src,
                             "--output-root", out_in, "--temp-dir", os.path.join(WORK, "bad_tmp_in")])
    check(r.returncode != 0 and not os.path.exists(out_in), "output inside source must fail")

    # unknown selector
    out_sel = os.path.join(WORK, "bad_out_sel")
    r = run_cli(BUILD_SITE, ["web", "bogus", "--source-root", src,
                             "--output-root", out_sel, "--temp-dir", os.path.join(WORK, "bad_tmp_sel")])
    check(r.returncode != 0 and not os.path.exists(out_sel), "unknown selector must fail")

    # missing source geoparquet
    src_m = copy_fixture(src, "src_missing")
    os.remove(os.path.join(src_m, "global", "2025", "gtamap_adm0_2025.geoparquet"))
    out_m = os.path.join(WORK, "bad_out_missing")
    r = run_cli(BUILD_SITE, ["web", "adm0_2025", "--source-root", src_m,
                             "--output-root", out_m, "--temp-dir", os.path.join(WORK, "bad_tmp_m")])
    check(r.returncode != 0 and not os.path.exists(out_m), "missing web input must fail")

    # zero-feature geojson must not be published
    src_zero = copy_fixture(src, "src_zero")
    zp = os.path.join(src_zero, "global", "2025", "gtamap_adm0_2025.geoparquet")
    write_parquet(zp, {"iso3": [], "name": [], "conf_grade": [], "src_name": [],
                       "unit_id": [], "area_km2": [], "political_view": [],
                       "disputed": [], "geometry": []})
    out_z = os.path.join(WORK, "bad_out_zero")
    r = run_cli(BUILD_SITE, ["web", "adm0_2025", "--source-root", src_zero,
                             "--output-root", out_z, "--temp-dir", os.path.join(WORK, "bad_tmp_z")])
    check(r.returncode != 0 and not os.path.exists(os.path.join(out_z, "web", "global_adm0_2025.geojson")),
          "zero-feature geojson must not be published")

    # zips without countries source
    src_nc = copy_fixture(src, "src_nocountries")
    shutil.rmtree(os.path.join(src_nc, "countries"))
    out_nc = os.path.join(WORK, "bad_out_nc")
    r = run_cli(BUILD_SITE, ["zips", "--source-root", src_nc,
                             "--output-root", out_nc, "--temp-dir", os.path.join(WORK, "bad_tmp_nc")])
    check(r.returncode != 0 and not os.path.exists(os.path.join(out_nc, "country_manifest.csv")),
          "missing countries source must fail")

    # empty ISO country dir
    src_eiso = copy_fixture(src, "src_emptyiso")
    os.makedirs(os.path.join(src_eiso, "countries", "ZZZ"), exist_ok=True)
    out_eiso = os.path.join(WORK, "bad_out_eiso")
    r = run_cli(BUILD_SITE, ["zips", "--source-root", src_eiso,
                             "--output-root", out_eiso, "--temp-dir", os.path.join(WORK, "bad_tmp_eiso")])
    check(r.returncode != 0, "empty ISO country dir must fail")

    # meta without prior web/zips outputs
    out_meta = os.path.join(WORK, "bad_out_meta")
    os.makedirs(out_meta, exist_ok=True)
    r = run_cli(BUILD_SITE, ["meta", "--source-root", src, "--output-root", out_meta,
                             "--temp-dir", os.path.join(WORK, "bad_tmp_meta")])
    check(r.returncode != 0 and not os.path.exists(os.path.join(out_meta, "stats.json"))
          and not os.path.exists(os.path.join(out_meta, "index.json")),
          "meta without web/zips outputs must fail cleanly")

    # events root provided but empty
    ev_empty = os.path.join(WORK, "events_empty")
    os.makedirs(ev_empty, exist_ok=True)
    out_ev = os.path.join(WORK, "bad_out_ev")
    r = run_cli(BUILD_SITE, ["all", "--source-root", src, "--output-root", out_ev,
                             "--events-root", ev_empty,
                             "--temp-dir", os.path.join(WORK, "bad_tmp_ev")])
    check(r.returncode != 0 and not os.path.exists(out_ev),
          "empty events root must fail before writing")
    print("PASS build_site_data failure guards (empty/version/file/selector/missing/zero/meta/events)")


def test_pmtiles(src):
    out = os.path.join(WORK, "pmt_out")
    tmpd = os.path.join(WORK, "pmt_tmp")
    index = os.path.join(out, "index.json")
    mapdir = os.path.join(out, "map")
    only = ["adm0_2025", "adm1_2025", "adm1_world", "adm2_2025_asia", "adm2_2025_europe"]
    r = run_cli(BUILD_PMT, ["--source-root", src, "--out-dir", mapdir, "--temp-dir", tmpd,
                            "--index", index, "--only"] + only, cwd=WORK)
    check(r.returncode == 0, "build_pmtiles failed:\n" + r.stdout + r.stderr)
    check(os.path.isfile(index), "pmtiles index missing")
    idx = json.load(open(index, encoding="utf-8"))
    check(idx["data_version"] == "v1.1", "index version " + str(idx.get("data_version")))
    bykey = {f["key"]: f for f in idx["files"]}
    empty_key = only[-1]
    check(set(bykey) == set(only), "index files mismatch " + str(list(bykey)))
    check(bykey["adm0_2025"]["unit_count"] == 2, "adm0 unit count")
    check(bykey["adm1_world"]["unit_count"] == 2, "adm1 world copy unit count")
    check(bykey["adm2_2025_asia"]["unit_count"] == 1, "adm2 asia unit count")
    check(bykey[empty_key]["unit_count"] == 0
          and bykey[empty_key].get("empty_placeholder") is True,
          "empty continent placeholder metadata")
    from pmtiles.reader import MmapSource, Reader
    for key in only:
        p = os.path.join(mapdir, key + ".pmtiles")
        check(os.path.isfile(p) and os.path.getsize(p) > 0, "missing pmtiles " + key)
        with open(p, "rb") as fh:
            h = dict(Reader(MmapSource(fh)).header())
        check((h.get("version") == 3 or h.get("spec_version") == 3) and h.get("root_length", 0) > 0, "bad pmtiles header " + key)
    print("PASS build_pmtiles CLI synthetic GeoParquet -> PMTiles (+world copy, empty placeholder)")

    # negative cases, sentinel index must remain untouched
    def expect_pm_fail(name, args, src_use=None):
        out_d = os.path.join(WORK, "pmt_bad_" + name)
        idx_p = os.path.join(out_d, "index.json")
        os.makedirs(out_d, exist_ok=True)
        with open(idx_p, "w", encoding="utf-8") as fh:
            fh.write("SENTINEL-INDEX")
        map_d = os.path.join(out_d, "map")
        tmp_d = os.path.join(WORK, "pmt_bad_tmp_" + name)
        rr = run_cli(BUILD_PMT, ["--source-root", src_use or src, "--out-dir", map_d,
                                 "--temp-dir", tmp_d, "--index", idx_p] + args)
        check(rr.returncode != 0, "pmtiles case %s should fail" % name)
        check(open(idx_p, encoding="utf-8").read() == "SENTINEL-INDEX",
              "pmtiles case %s modified index" % name)
        check(not os.path.isdir(map_d) or not os.listdir(map_d),
              "pmtiles case %s wrote tiles" % name)

    expect_pm_fail("unknown_only", ["--only", "bogus"])
    expect_pm_fail("maxzoom", ["--only", "adm0_2025", "--maxzoom", "99"])
    expect_pm_fail("copy_dep", ["--only", "adm1_world"])
    expect_pm_fail("empty_src", ["--only", "adm0_2025"], src_use=os.path.join(WORK, "empty_src"))

    src_v = copy_fixture(src, "pmt_src_v110")
    st = json.load(open(os.path.join(src_v, "stats.json"), encoding="utf-8"))
    st["version"] = "v1.10"
    json.dump(st, open(os.path.join(src_v, "stats.json"), "w", encoding="utf-8"))
    expect_pm_fail("version", ["--only", "adm0_2025", "--version", "v1.1"], src_use=src_v)

    src_m = copy_fixture(src, "pmt_src_missing")
    os.remove(os.path.join(src_m, "global", "2025", "gtamap_adm1_2025.geoparquet"))
    expect_pm_fail("missing_input", ["--only", "adm1_2025"], src_use=src_m)

    # zero-unit non-continent layer must not produce an empty tileset
    src_zero = copy_fixture(src, "pmt_src_zero")
    zp0 = os.path.join(src_zero, "global", "2025", "gtamap_adm0_2025.geoparquet")
    write_parquet(zp0, {"unit_id": [], "iso3": [], "name": [], "conf_grade": [],
                        "src_name": [], "political_view": [], "disputed": [],
                        "geometry": []})
    expect_pm_fail("zero_units", ["--only", "adm0_2025"], src_use=src_zero)

    # output dir is an existing regular file
    out_file = os.path.join(WORK, "pmt_out_file")
    with open(out_file, "w", encoding="utf-8") as fh:
        fh.write("keep")
    rr = run_cli(BUILD_PMT, ["--source-root", src, "--out-dir", out_file,
                             "--temp-dir", os.path.join(WORK, "pmt_bad_tmp_file"),
                             "--index", os.path.join(WORK, "pmt_file_index.json"),
                             "--only", "adm0_2025"])
    check(rr.returncode != 0 and open(out_file, encoding="utf-8").read() == "keep",
          "pmtiles existing file out-dir must fail")
    check(not os.path.exists(os.path.join(WORK, "pmt_file_index.json")),
          "pmtiles failed run wrote index")
    print("PASS build_pmtiles failure guards (unknown/version/maxzoom/copy dep/missing/file/empty)")
    return out




BUILD_PMT_PAR = os.path.join(HERE, "build_pmtiles_parallel.py")
BUILD_SITE_PAR = os.path.join(HERE, "build_site_data_parallel.py")


def test_pmtiles_parallel(src):
    out = os.path.join(WORK, "pmtp_out")
    mapdir = os.path.join(out, "map")
    index = os.path.join(out, "index.json")
    report = os.path.join(out, "report.json")
    tmpd = os.path.join(WORK, "pmtp_tmp")
    only = ["adm0_2025", "adm2_2025_other", "adm2_2025_asia", "adm2_2025_europe"]
    empty_key = "adm2_2025_europe"
    r = run_cli(BUILD_PMT_PAR, ["--source-root", src, "--out-dir", mapdir,
                                "--temp-dir", tmpd, "--index", index,
                                "--report", report, "--workers", "1",
                                "--only"] + only, cwd=WORK)
    check(r.returncode == 0, "build_pmtiles_parallel failed:\n" + r.stdout + r.stderr)
    idx = json.load(open(index, encoding="utf-8"))
    check(idx["data_version"] == "v1.1", "parallel index version")
    bykey = {f["key"]: f for f in idx["files"]}
    check(set(bykey) == set(only), "parallel index files mismatch " + str(list(bykey)))
    check(bykey["adm2_2025_other"]["unit_count"] == 1, "other slice must keep its real feature")
    check(bykey["adm2_2025_other"].get("empty_placeholder") is not True, "other slice marked empty")
    check("removed" not in bykey["adm2_2025_other"], "other slice still marked removed")
    check(bykey["adm2_2025_asia"]["unit_count"] == 1, "parallel asia unit count")
    check(bykey[empty_key]["unit_count"] == 0 and bykey[empty_key].get("empty_placeholder") is True,
          "parallel europe empty placeholder")
    rep = json.load(open(report, encoding="utf-8"))
    check(rep.get("files_ok") == len(only) and rep.get("failures") == [],
          "parallel report inconsistent with index")
    check(all(f.get("removed") is not True for f in idx["files"]), "index contains removed entry")
    from pmtiles.reader import MmapSource, Reader
    for key in only:
        p = os.path.join(mapdir, key + ".pmtiles")
        check(os.path.isfile(p) and os.path.getsize(p) > 0, "missing parallel pmtiles " + key)
        with open(p, "rb") as fh:
            h = dict(Reader(MmapSource(fh)).header())
        check(h.get("version") == 3 and h.get("root_length", 0) > 0,
              "bad parallel pmtiles header " + key)
    print("PASS build_pmtiles_parallel CLI (workers=1, real other slice, empty placeholder)")

    def expect_par_fail(name, args, src_use=None):
        out_d = os.path.join(WORK, "pmtp_bad_" + name)
        idx_p = os.path.join(out_d, "index.json")
        os.makedirs(out_d, exist_ok=True)
        with open(idx_p, "w", encoding="utf-8") as fh:
            fh.write("SENTINEL-INDEX")
        map_d = os.path.join(out_d, "map")
        tmp_d = os.path.join(WORK, "pmtp_bad_tmp_" + name)
        rr = run_cli(BUILD_PMT_PAR, ["--source-root", src_use or src, "--out-dir", map_d,
                                     "--temp-dir", tmp_d, "--index", idx_p,
                                     "--workers", "1"] + args, cwd=WORK)
        check(rr.returncode != 0, "parallel pmtiles case %s should fail" % name)
        check(open(idx_p, encoding="utf-8").read() == "SENTINEL-INDEX",
              "parallel pmtiles case %s modified index" % name)
        check(not os.path.isdir(map_d) or not os.listdir(map_d),
              "parallel pmtiles case %s wrote tiles" % name)

    expect_par_fail("unknown_only", ["--only", "bogus"])
    expect_par_fail("empty_only", ["--only"])
    expect_par_fail("copy_dep", ["--only", "adm1_world"])
    expect_par_fail("empty_src", ["--only", "adm0_2025"], src_use=os.path.join(WORK, "empty_src"))
    src_v = copy_fixture(src, "pmtp_src_v110")
    st = json.load(open(os.path.join(src_v, "stats.json"), encoding="utf-8"))
    st["version"] = "v1.10"
    json.dump(st, open(os.path.join(src_v, "stats.json"), "w", encoding="utf-8"))
    expect_par_fail("version", ["--only", "adm0_2025", "--version", "v1.1"], src_use=src_v)
    src_m = copy_fixture(src, "pmtp_src_missing")
    os.remove(os.path.join(src_m, "global", "2025", "gtamap_adm1_2025.geoparquet"))
    expect_par_fail("missing_input", ["--only", "adm1_2025"], src_use=src_m)
    src_in = os.path.join(src, "nested_out")
    rr = run_cli(BUILD_PMT_PAR, ["--source-root", src, "--out-dir", src_in,
                                 "--temp-dir", os.path.join(WORK, "pmtp_bad_tmp_in"),
                                 "--index", os.path.join(src, "idx_in.json"),
                                 "--workers", "1", "--only", "adm0_2025"], cwd=WORK)
    check(rr.returncode != 0 and not os.path.exists(src_in)
          and not os.path.exists(os.path.join(src, "idx_in.json")),
          "parallel pmtiles wrote inside source tree")
    print("PASS build_pmtiles_parallel failure guards preserve sentinel index")


def test_site_parallel(src):
    out = os.path.join(WORK, "sitep_out")
    tmpd = os.path.join(WORK, "sitep_tmp")
    report = os.path.join(WORK, "sitep_report.json")
    r = run_cli(BUILD_SITE_PAR, ["--only", "all", "--source-root", src,
                                 "--output-root", out, "--events-root",
                                 os.path.join(src, "events"), "--temp-dir", tmpd,
                                 "--version", "v1.1", "--workers", "1",
                                 "--report", report], cwd=WORK)
    check(r.returncode == 0, "build_site_data_parallel failed:\n" + r.stdout + r.stderr)
    web = os.path.join(out, "web")
    for lv in ("adm0", "adm1"):
        for y in (2000, 2010, 2020, 2025):
            p = os.path.join(web, "global_%s_%d.geojson" % (lv, y))
            check(os.path.isfile(p), "missing parallel " + p)
    for cont, expected in (("asia", "AFG"), ("africa", "KEN"), ("antarctica", "ATA")):
        p = os.path.join(web, "global_adm2_2025_%s.geojson" % cont)
        check(os.path.isfile(p), "missing parallel adm2 " + cont)
        gj = json.load(open(p, encoding="utf-8"))
        check(len(gj["features"]) == 1 and gj["features"][0]["properties"]["iso3"] == expected,
              "bad parallel adm2 " + cont)
    for cont in ("europe", "north_america", "south_america", "oceania", "other"):
        check(not os.path.exists(os.path.join(web, "global_adm2_2025_%s.geojson" % cont)),
              "parallel empty continent file created: " + cont)
    cm = {row["iso3"]: row for row in csv.DictReader(
        open(os.path.join(out, "country_manifest.csv"), encoding="utf-8-sig", newline=""))}
    check(set(cm) == {"AFG", "KEN", "TWN"} and cm["TWN"]["entity_type"] == "region",
          "parallel country_manifest wrong")
    for iso in cm:
        check(os.path.isfile(os.path.join(out, "countries", iso + ".zip")), "parallel zip " + iso)
    stats = json.load(open(os.path.join(out, "stats.json"), encoding="utf-8"))
    check(stats["version"] == "v1.1" and stats["anchors"] == [2000, 2010, 2020, 2025],
          "parallel stats version/anchors")
    check(stats["country_zips"] == 3 and stats["countries"] == 2 and stats["regions"] == 1,
          "parallel country stats")
    check(stats["timeseries_rows"] == 6 and stats["global_geoparquet_files"] == 9,
          "parallel row/file stats")
    check(stats["adm2_units_2025"] == 3 and stats["adm2_official"] == 2, "parallel adm2 stats")
    check(stats["events_total"] == 3 and stats["event_datasets"] == 2, "parallel events stats")
    check(os.path.isfile(os.path.join(out, "index.json")), "parallel index missing")
    rep = json.load(open(report, encoding="utf-8"))
    check(rep.get("success") is True and rep.get("failures") == [], "parallel site report")
    print("PASS build_site_data_parallel CLI all (workers=1, GeoJSON/ZIP/meta)")

    def snapshot(root):
        out_map = {}
        for base, _, names in os.walk(root):
            for n in names:
                p = os.path.join(base, n)
                out_map[os.path.relpath(p, root)] = open(p, "rb").read()
        return out_map

    def expect_site_par_fail(name, args, src_use=None, out_use=None):
        out_d = out_use or os.path.join(WORK, "sitep_bad_" + name)
        if out_use is None:
            os.makedirs(os.path.join(out_d, "web"), exist_ok=True)
            for rel, content in (("stats.json", b"SENTINEL-STATS"),
                                 ("index.json", b"SENTINEL-INDEX"),
                                 ("country_manifest.csv", b"SENTINEL-MANIFEST"),
                                 (os.path.join("web", "global_adm0_2025.geojson"),
                                  b"SENTINEL-GEO")):
                with open(os.path.join(out_d, rel), "wb") as fh:
                    fh.write(content)
        before = snapshot(out_d) if os.path.isdir(out_d) else {}
        tmp_d = os.path.join(WORK, "sitep_bad_tmp_" + name)
        rr = run_cli(BUILD_SITE_PAR, ["--source-root", src_use or src,
                                      "--output-root", out_d, "--temp-dir", tmp_d,
                                      "--workers", "1"] + args, cwd=WORK)
        after = snapshot(out_d) if os.path.isdir(out_d) else {}
        check(rr.returncode != 0, "parallel site case %s should fail" % name)
        check(after == before, "parallel site case %s modified output tree" % name)
        return rr

    expect_site_par_fail("unknown_selector", ["--only", "web", "--web-filter", "bogus"])
    expect_site_par_fail("unknown_phase", ["--only", "bogus"])
    expect_site_par_fail("empty_src", ["--only", "all"],
                         src_use=os.path.join(WORK, "empty_src"))
    src_v = copy_fixture(src, "sitep_src_v110")
    st = json.load(open(os.path.join(src_v, "stats.json"), encoding="utf-8"))
    st["version"] = "v1.10"
    json.dump(st, open(os.path.join(src_v, "stats.json"), "w", encoding="utf-8"))
    expect_site_par_fail("version", ["--only", "web", "--web-filter", "adm0_2025",
                                     "--version", "v1.1"], src_use=src_v)
    src_m = copy_fixture(src, "sitep_src_missing")
    os.remove(os.path.join(src_m, "global", "2025", "gtamap_adm0_2025.geoparquet"))
    expect_site_par_fail("missing_input", ["--only", "web", "--web-filter", "adm0_2025"],
                         src_use=src_m)
    # output-root is an existing regular file
    out_file = os.path.join(WORK, "sitep_out_file")
    with open(out_file, "w", encoding="utf-8") as fh:
        fh.write("keep")
    rr = run_cli(BUILD_SITE_PAR, ["--source-root", src, "--output-root", out_file,
                                  "--temp-dir", os.path.join(WORK, "sitep_bad_tmp_file"),
                                  "--workers", "1", "--only", "web",
                                  "--web-filter", "adm0_2025"], cwd=WORK)
    check(rr.returncode != 0 and open(out_file, encoding="utf-8").read() == "keep",
          "parallel site existing file output-root must fail")

    # zero-feature adm2 must not publish empty GeoJSON or succeed
    src_zero = copy_fixture(src, "sitep_src_zero")
    zp = os.path.join(src_zero, "global", "2025", "gtamap_adm2_2025.geoparquet")
    write_parquet(zp, {"unit_id": [], "iso3": [], "name": [], "parent_unit_id": [],
                       "conf_grade": [], "geom_origin": [], "political_view": [],
                       "disputed": [], "geometry": []})
    out_z = os.path.join(WORK, "sitep_zero_out")
    rr = run_cli(BUILD_SITE_PAR, ["--source-root", src_zero, "--output-root", out_z,
                                  "--temp-dir", os.path.join(WORK, "sitep_zero_tmp"),
                                  "--workers", "1", "--only", "web",
                                  "--web-filter", "adm2"], cwd=WORK)
    check(rr.returncode != 0, "parallel zero-feature web run must fail")
    check(not os.path.isdir(os.path.join(out_z, "web"))
          or not os.listdir(os.path.join(out_z, "web")),
          "parallel zero-feature web run published files")
    out_in = os.path.join(src, "nested_site_out")
    rr = run_cli(BUILD_SITE_PAR, ["--source-root", src, "--output-root", out_in,
                                  "--temp-dir", os.path.join(WORK, "sitep_bad_tmp_in"),
                                  "--workers", "1", "--only", "web",
                                  "--web-filter", "adm0_2025"], cwd=WORK)
    check(rr.returncode != 0 and not os.path.exists(out_in),
          "parallel site wrote inside source tree")
    print("PASS build_site_data_parallel failure guards preserve sentinel outputs")


def main():
    test_common()
    src = build_source(os.path.join(WORK, "source"))
    test_site_success(src)
    test_site_no_events(src)
    test_site_failures(src)
    test_pmtiles(src)
    test_pmtiles_parallel(src)
    test_site_parallel(src)
    shutil.rmtree(WORK, ignore_errors=True)
    print("ALL SITE_DATA REGRESSION TESTS PASSED")


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    main()
