#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Offline synthetic regression tests for verify_public_downloads.py.

Run standalone from any working directory:
  python -I -B scripts/site_data/test_verify_public_downloads.py

All fixtures are created in a temporary directory and require no network,
no real release downloads, and no workstation-specific paths.  Set
GTAMAP_TEST_TMP to relocate the temporary directory if desired.
"""

import csv
import hashlib
import os
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

SCRIPT = Path(__file__).resolve().with_name("verify_public_downloads.py")
BASE_URL = "https://data.gtamapdata.org/data/packages/v1.1/"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def write_csv(path, header, rows):
    with open(path, "w", encoding="utf-8", newline="") as fh:
        writer = csv.writer(fh, lineterminator="\n")
        writer.writerow(header)
        writer.writerows(rows)


def make_zip(path, members, extra=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, data in members.items():
            archive.writestr(name, data)
        for name, data in (extra or {}).items():
            archive.writestr(name, data)


def temp_dir():
    base = os.environ.get("GTAMAP_TEST_TMP")
    if base:
        os.makedirs(base, exist_ok=True)
        return tempfile.TemporaryDirectory(prefix="gtamap-verify-", dir=base)
    return tempfile.TemporaryDirectory(prefix="gtamap-verify-")


def run(root, manifest_dir, *args):
    command = [
        sys.executable, "-I", "-B", str(SCRIPT),
        "--root", str(root), "--manifest-dir", str(manifest_dir),
    ]
    command.extend(args)
    proc = subprocess.run(
        command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    return proc.returncode, proc.stdout, proc.stderr


def check(name, condition, detail=""):
    if not condition:
        raise AssertionError("%s\n%s" % (name, detail))
    print("PASS " + name)


class Fixture:
    def __init__(self, base):
        self.base = Path(base)
        self.root = self.base / "root"
        self.manifest_dir = self.base / "manifests"
        self.root.mkdir(parents=True)
        self.manifest_dir.mkdir(parents=True)
        self.web = b'{"type":"FeatureCollection","features":[]}'
        self.adm0 = b"PAR1-adm0-data" * 100
        self.adm1 = b"PAR1-adm1-data" * 50
        self.addendum = b"iso3,level,year\nABW,ADM0,2025\n"
        self.members = {
            "countries/ABW/ABW_adm0_timeseries.parquet": self.adm0,
            "countries/ABW/ABW_adm1_timeseries.parquet": self.adm1,
            "countries/coverage_latam2_addendum.csv": self.addendum,
        }
        (self.root / "countries").mkdir()
        (self.root / "countries" / "coverage_latam2_addendum.csv").write_bytes(
            self.addendum)
        self.zip_path = self.root / "countries" / "ABW.zip"
        self.write_good_zip()
        self.set_assets()
        self.set_package()
        write_csv(self.manifest_dir / "v1.1-release-members.csv",
                  ["path", "bytes", "sha256"],
                  [[path, str(len(data)), sha(data)]
                   for path, data in self.members.items()])

    def write_good_zip(self):
        make_zip(self.zip_path, {
            "ABW_adm0_timeseries.parquet": self.adm0,
            "ABW_adm1_timeseries.parquet": self.adm1,
            "README.txt": b"readme",
        })

    def set_assets(self, rows=None):
        if rows is None:
            rows = [
                ["web/a.geojson", BASE_URL + "web/a.geojson",
                 str(len(self.web)), sha(self.web), "web_geojson"],
                ["", "https://gtamapdata.org/docs/en/attribution", "", "",
                 "license_notice"],
            ]
        write_csv(self.manifest_dir / "v1.1-assets.csv",
                  ["release_path", "canonical_url", "bytes", "sha256",
                   "category"], rows)

    def set_package(self, data=None):
        if data is None:
            data = self.zip_path.read_bytes()
        write_csv(self.manifest_dir / "v1.1-country-packages.csv",
                  ["iso3", "entity_type", "zip_bytes", "zip_sha256",
                   "download_url"],
                  [["ABW", "country", str(len(data)), sha(data),
                    BASE_URL + "countries/ABW.zip"]])

    def write_web(self):
        (self.root / "web").mkdir(exist_ok=True)
        (self.root / "web" / "a.geojson").write_bytes(self.web)

    def write_extracted(self, *, adm0=None, adm1=None):
        target = self.root / "ABW"
        target.mkdir(exist_ok=True)
        if adm0 is None:
            adm0 = self.adm0
        if adm1 is None:
            adm1 = self.adm1
        (target / "ABW_adm0_timeseries.parquet").write_bytes(adm0)
        (target / "ABW_adm1_timeseries.parquet").write_bytes(adm1)


def test_filters_and_package_routes():
    with temp_dir() as base:
        fx = Fixture(base)
        rc, out, err = run(fx.root, fx.manifest_dir, "--country", "ABW")
        check("zip-only country", rc == 0 and out.count("OK\t") == 3
              and "route=zip:countries/ABW.zip" in out, out + err)

        rc, out, err = run(fx.root, fx.manifest_dir)
        check("default present-only", rc == 0 and "not_present=1" in out
              and "route=zip:countries/ABW.zip" in out, out + err)

        fx.write_web()
        rc, out, err = run(fx.root, fx.manifest_dir, "--complete")
        check("complete mirror", rc == 0 and "failed=0" in out
              and "missing=0" in out, out + err)

        fx.zip_path.unlink()
        fx.write_extracted()
        rc, out, err = run(fx.root, fx.manifest_dir, "--country", "ABW")
        check("extracted fallback", rc == 0 and "route=extracted_members" in out
              and out.count("OK\tcountries/ABW/") == 2, out + err)

        rc, out, err = run(fx.root, fx.manifest_dir, "--path", "countries/ABW.zip")
        check("strict zip missing", rc == 1
              and "MISSING\tcountries/ABW.zip" in out
              and "zip_not_downloaded" in out, out + err)

        rc, out, err = run(fx.root, fx.manifest_dir, "--path", "countries/ABW")
        check("path prefix fallback", rc == 0 and "route=extracted_members" in out,
              out + err)

        for filt in ("web", "web/a.geojson", "a.geojson", "data/web/a.geojson",
                     "web/*"):
            rc, out, err = run(fx.root, fx.manifest_dir, "--path", filt)
            check("filter " + filt, rc == 0 and "OK\tweb/a.geojson" in out
                  and "selected=1" in out, out + err)


def test_corruption_and_member_mismatch():
    with temp_dir() as base:
        fx = Fixture(base)
        fx.write_web()
        web_path = fx.root / "web" / "a.geojson"
        data = bytearray(fx.web)
        data[0] ^= 1
        web_path.write_bytes(bytes(data))
        rc, out, err = run(fx.root, fx.manifest_dir, "--path", "web/a.geojson")
        check("content corruption", rc == 1 and "sha256_mismatch" in out, out + err)
        web_path.write_bytes(fx.web + b"x")
        rc, out, err = run(fx.root, fx.manifest_dir, "--path", "web/a.geojson")
        check("size mismatch", rc == 1 and "size_mismatch" in out, out + err)
        web_path.write_bytes(fx.web)

        make_zip(fx.zip_path, {
            "ABW_adm0_timeseries.parquet": b"bad!" + fx.adm0[4:],
            "ABW_adm1_timeseries.parquet": fx.adm1,
        })
        fx.set_package()
        rc, out, err = run(fx.root, fx.manifest_dir, "--country", "ABW")
        check("zip member mismatch", rc == 1 and "member_failed" in out
              and "FAIL\tcountries/ABW.zip" in out, out + err)

        fx.write_good_zip()
        fx.set_package()
        fx.write_extracted(adm1=b"bad!" + fx.adm1[4:])
        rc, out, err = run(fx.root, fx.manifest_dir, "--country", "ABW")
        check("extracted member mismatch", rc == 1
              and "FAIL\tcountries/ABW/ABW_adm1_timeseries.parquet" in out,
              out + err)
        (fx.root / "ABW" / "ABW_adm1_timeseries.parquet").write_bytes(fx.adm1)
        rc, out, err = run(fx.root, fx.manifest_dir, "--country", "ABW")
        check("both copies valid", rc == 0 and "route=extracted+zip" in out,
              out + err)


def test_missing_and_addendum_layout():
    with temp_dir() as base:
        fx = Fixture(base)
        rc, out, err = run(fx.root, fx.manifest_dir, "--complete")
        check("missing web asset", rc == 1 and "MISSING\tweb/a.geojson" in out,
              out + err)
        rc, out, err = run(fx.root, fx.manifest_dir, "--path", "web/a.geojson")
        check("missing exact path", rc == 1
              and "MISSING\tweb/a.geojson" in out, out + err)
        (fx.root / "ABW").mkdir()
        (fx.root / "ABW" / "ABW_adm0_timeseries.parquet").write_bytes(fx.adm0)
        fx.zip_path.unlink()
        rc, out, err = run(fx.root, fx.manifest_dir, "--country", "ABW")
        check("partial country missing", rc == 1
              and "MISSING\tcountries/ABW/ABW_adm1_timeseries.parquet" in out
              and "MISSING\tcountries/ABW.zip" in out, out + err)
        (fx.root / "countries" / "coverage_latam2_addendum.csv").unlink()
        rc, out, err = run(fx.root, fx.manifest_dir,
                           "--path", "countries/coverage_latam2_addendum.csv")
        check("missing addendum", rc == 1 and "not_present" in out, out + err)
        (fx.root / "open-data").mkdir()
        (fx.root / "open-data" / "coverage_latam2_addendum.csv").write_bytes(
            fx.addendum)
        rc, out, err = run(fx.root, fx.manifest_dir,
                           "--path", "countries/coverage_latam2_addendum.csv")
        check("addendum open-data layout", rc == 0
              and "OK\tcountries/coverage_latam2_addendum.csv" in out, out + err)
        with tempfile.TemporaryDirectory(dir=str(fx.base)) as empty:
            rc, out, err = run(empty, fx.manifest_dir)
            check("empty default", rc == 1 and "no official v1.1 files" in err,
                  out + err)


def test_abnormal_zip():
    with temp_dir() as base:
        fx = Fixture(base)
        make_zip(fx.zip_path, {
            "ABW_adm0_timeseries.parquet": fx.adm0,
            "ABW_adm1_timeseries.parquet": fx.adm1,
        }, extra={"../evil.txt": b"evil"})
        fx.set_package()
        rc, out, err = run(fx.root, fx.manifest_dir, "--country", "ABW")
        check("unsafe zip entry", rc == 1 and "unsafe_zip_entry_name" in out,
              out + err)

        fx.zip_path.write_bytes(b"not a zip file")
        fx.set_package()
        rc, out, err = run(fx.root, fx.manifest_dir, "--country", "ABW")
        check("invalid zip container", rc == 1 and "bad_zip:BadZipFile" in out,
              out + err)

        make_zip(fx.zip_path, {
            "ABW_adm0_timeseries.parquet": fx.adm0,
            "ABW_adm1_timeseries.parquet": fx.adm1,
        })
        fx.set_package()
        bad = bytearray(fx.zip_path.read_bytes())
        bad[-1] ^= 1
        fx.zip_path.write_bytes(bytes(bad))
        rc, out, err = run(fx.root, fx.manifest_dir, "--country", "ABW")
        check("corrupt zip checksum", rc == 1 and "FAIL\tcountries/ABW.zip" in out,
              out + err)


def test_manifest_safety():
    with temp_dir() as base:
        fx = Fixture(base)
        bad_url = ("https://" + "u" + ":" + "p" +
                   "@data.gtamapdata.org/data/packages/v1.1/web/a.geojson")
        fx.set_assets([["web/a.geojson", bad_url, str(len(fx.web)),
                        sha(fx.web), "web_geojson"]])
        rc, out, err = run(fx.root, fx.manifest_dir, "--path", "web/a.geojson")
        check("credential url rejected", rc == 2 and "credentials" in err,
              out + err)

        fx.set_assets([["web/a.geojson",
                        "https://evil.example/data/packages/v1.1/web/a.geojson",
                        str(len(fx.web)), sha(fx.web), "web_geojson"]])
        rc, out, err = run(fx.root, fx.manifest_dir, "--path", "web/a.geojson")
        check("wrong host rejected", rc == 2, out + err)

        rc, out, err = run(fx.root, fx.manifest_dir,
                           "--path", "/" + "abs/outside")
        check("absolute path filter rejected", rc == 2, out + err)

        fx.set_assets([["countries/coverage_latam2_addendum.csv",
                        BASE_URL + "countries/coverage_latam2_addendum.csv",
                        str(len(fx.addendum)), "0" * 64, "top"]])
        rc, out, err = run(fx.root, fx.manifest_dir, "--path", "web/a.geojson")
        check("asset member mismatch rejected", rc == 2, out + err)


TESTS = [
    ("filters and package routes", test_filters_and_package_routes),
    ("corruption and member mismatch", test_corruption_and_member_mismatch),
    ("missing and addendum layout", test_missing_and_addendum_layout),
    ("abnormal zip", test_abnormal_zip),
    ("manifest safety", test_manifest_safety),
]


def main():
    for name, test in TESTS:
        test()
        print("OK " + name)
    print("ALL %d TEST GROUPS PASSED" % len(TESTS))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except AssertionError as exc:
        sys.stderr.write("TEST FAILED: %s\n" % exc)
        sys.exit(1)
