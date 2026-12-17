#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Formal validator for GTAmap raw-geometry range index (v1).

Read-only against published data and the existing index.  Validates:
  * every applicable ZIP member (all parquet row-manifest members) against the
    actual ZIP central directory, stored member payload, local header offset,
    length, parquet magic, and optionally a streaming zlib CRC32 of member bytes;
  * live Parquet footer metadata for every indexed (level, year, country) shard:
    geometry BYTE_ARRAY/ZSTD/OPTIONAL, cg.num_values == row count,
    geometry chunk offset/length within the member, exact metadata match;
  * shard/index/manifest coverage, paths, bytes, bboxes, year tables, units,
    duplicate paths/unit ids and out-of-range offsets;
  * row-level (snapshot_year, unit_id, iso3) and rowGroup/rowWithinGroup for
    every indexed row when Parquet columns are readable.

Usage (isolated):
  python -I -X utf8 -u validate_raw_geometry_index.py \
      --data-root <published/data> --root <repo>/assets/data/raw-geometry
  # fast structural/fixture check without re-reading 28 GB for actual CRC:
  python -I -X utf8 -u validate_raw_geometry_index.py --data-root ... --root ... \
      --skip-member-crc

Exit code 0 only when no errors.  No files are written unless --report-json is
given explicitly.
"""
from __future__ import annotations

import argparse
import csv
import gc
import io
import json
import os
import struct
import sys
import time
import zipfile
import zlib
from pathlib import Path

for _k in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS",
           "NUMEXPR_NUM_THREADS", "ARROW_NUM_THREADS"):
    os.environ.setdefault(_k, "1")
os.environ.setdefault("GDAL_CACHEMAX", "256")

import pyarrow.parquet as pq

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_ROOT = REPO_ROOT / "assets" / "data" / "raw-geometry"
LEVELS = ("adm0", "adm1", "adm2")
INDEXED_LEVELS = {"adm0", "adm1", "adm2"}
ALL_PARQUET_LEVELS = {"adm0", "adm1", "adm2", "adm3"}
MAX_FILE_BYTES = 25 * 1024 * 1024
CRC_CHUNK = 4 * 1024 * 1024
ROW_BATCH = 4096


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
            raise ValueError(f"negative seek {pos}")
        self._pos = min(pos, self._length)
        self._fh.seek(self._start + self._pos)
        return self._pos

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


class Report:
    def __init__(self, max_errors=50):
        self.errors = []
        self.max_errors = max_errors
        self.warnings = 0

    def err(self, msg):
        # Keep bounded memory even if a corrupt fixture produces many row errors.
        if len(self.errors) < max(self.max_errors * 20, 1000):
            self.errors.append(str(msg))
        else:
            self.errors.append(str(msg) if len(self.errors) == 0 else "[error list capped]")
        if len(self.errors) <= self.max_errors:
            print("ERROR", msg, flush=True)

    def summary(self):
        if len(self.errors) > self.max_errors:
            print(f"ERROR ... {len(self.errors) - self.max_errors} more errors suppressed", flush=True)


def unquote(s):
    return (s or "").strip().strip('"')


def parse_manifest(data_root: Path):
    manifest = data_root / "manifest.csv"
    lines = manifest.read_text(encoding="utf-8-sig").splitlines()
    hi = next((i for i, l in enumerate(lines)
               if l.lstrip("\ufeff").startswith('"path"') or l.lstrip("\ufeff").startswith("path,")), None)
    if hi is None:
        raise ValueError(f"no path header in {manifest}")
    cols = {}
    for row in csv.DictReader(io.StringIO("\n".join(lines[hi:]))):
        path = unquote(row.get("path"))
        if not (path.startswith("countries\\") and path.endswith(".parquet")):
            continue
        seg = path.split("\\")
        if len(seg) != 3:
            continue
        iso3 = seg[1]
        stem = seg[2]
        tok = stem[len(iso3) + 1:].split("_")[0] if stem.startswith(iso3 + "_") else ""
        if tok not in ALL_PARQUET_LEVELS:
            continue
        raw_years = unquote(row.get("years_covered"))
        years = sorted({int(x) for x in raw_years.split(";") if x.strip()}) if raw_years else []
        n_rows_raw = unquote(row.get("n_rows"))
        cols[path] = {
            "path": path, "iso3": iso3, "level": tok, "member": stem,
            "years": years, "n_rows": int(n_rows_raw) if n_rows_raw else 0,
        }
    return cols


def zip_member_data_start(zip_path: Path, info: zipfile.ZipInfo):
    with open(zip_path, "rb") as fh:
        fh.seek(info.header_offset)
        hdr = fh.read(30)
        if len(hdr) != 30:
            raise ValueError(f"short local header in {zip_path}")
        sig, _ver, _flags, _method, _mt, _md, _crc, _cs, _us, nlen, elen = struct.unpack(
            "<IHHHHHIIIHH", hdr
        )
        if sig != 0x04034B50:
            raise ValueError(f"bad local header signature {sig:#x}")
        start = info.header_offset + 30 + nlen + elen
        fh.seek(start)
        if fh.read(4) != b"PAR1":
            raise ValueError(f"member at {start} is not parquet")
        return int(start), int(nlen), int(elen)


def stream_crc32(path: Path, start: int, length: int):
    crc = 0
    remaining = int(length)
    with open(path, "rb") as fh:
        fh.seek(start)
        while remaining > 0:
            chunk = fh.read(min(CRC_CHUNK, remaining))
            if not chunk:
                raise ValueError("short read while computing member CRC")
            crc = zlib.crc32(chunk, crc) & 0xFFFFFFFF
            remaining -= len(chunk)
    return crc


def geometry_chunk_expected(md, geom_idx, rgi, parquet_start, parquet_length, optional):
    rgmd = md.row_group(rgi)
    cg = rgmd.column(geom_idx)
    if str(cg.physical_type) != "BYTE_ARRAY":
        raise ValueError(f"rgi {rgi}: geometry physical_type {cg.physical_type}")
    if str(cg.compression) != "ZSTD":
        raise ValueError(f"rgi {rgi}: geometry compression {cg.compression}")
    if not optional:
        raise ValueError(f"rgi {rgi}: geometry not OPTIONAL")
    if int(cg.num_values) != int(rgmd.num_rows):
        raise ValueError(f"rgi {rgi}: cg.num_values {cg.num_values} != rows {rgmd.num_rows}")
    dp = cg.data_page_offset
    if dp is None or dp < 0:
        raise ValueError(f"rgi {rgi}: bad data_page_offset {dp}")
    doff = cg.dictionary_page_offset
    rel = min(int(dp), int(doff)) if doff is not None and doff >= 0 else int(dp)
    length = int(cg.total_compressed_size)
    if rel < 0 or length <= 0 or rel + length > parquet_length:
        raise ValueError(f"rgi {rgi}: geometry range rel={rel} len={length} member_len={parquet_length}")
    stats = cg.statistics
    null_count = None
    if stats is not None and getattr(stats, "null_count", None) is not None:
        null_count = int(stats.null_count)
    return {
        "rowGroup": int(rgi),
        "geometryOffset": int(parquet_start + rel),
        "geometryLength": length,
        "numValues": int(cg.num_values),
        "nullCount": null_count,
        "compression": "ZSTD",
        "physicalType": "BYTE_ARRAY",
        "optional": True,
    }


def validate_bbox(b, where):
    if b is None:
        return None
    if not isinstance(b, list) or len(b) != 4:
        raise ValueError(f"{where}: bbox must be [w,s,e,n]")
    vals = [float(x) for x in b]
    if any(not (x == x) or x in (float("inf"), float("-inf")) for x in vals):
        raise ValueError(f"{where}: non-finite bbox")
    if vals[0] > vals[2] or vals[1] > vals[3]:
        raise ValueError(f"{where}: inverted bbox")
    return vals


def bbox_union(a, b):
    if b is None:
        return a
    if a is None:
        return list(b)
    return [min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])]


def bbox_equal(a, b, tol=1e-6):
    if a is None and b is None:
        return True
    if a is None or b is None:
        return False
    return all(abs(float(x) - float(y)) <= tol for x, y in zip(a, b))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--data-root", type=Path, required=True)
    ap.add_argument("--root", type=Path, default=DEFAULT_ROOT)
    ap.add_argument("--skip-member-crc", action="store_true",
                    help="skip streaming CRC32 over full member bytes (use ZIP central CRC field only)")
    ap.add_argument("--max-errors", type=int, default=50)
    ap.add_argument("--report-json", type=Path, default=None)
    args = ap.parse_args(argv)

    t0 = time.time()
    rep = Report(args.max_errors)
    data_root = args.data_root
    root = args.root
    v1 = root / "v1"

    # ---------- load manifest ----------
    try:
        manifest = parse_manifest(data_root)
    except Exception as e:
        print("FATAL manifest:", e)
        return 2
    expected_shards = {}   # rel path -> (iso, level, year)
    expected_members = {}  # (iso,level) -> entry
    for path, ent in manifest.items():
        key = (ent["iso3"], ent["level"])
        if key in expected_members:
            rep.err(f"duplicate manifest member for {key}")
        expected_members[key] = ent
        if ent["level"] in INDEXED_LEVELS:
            for yr in ent["years"]:
                rel = f"{ent['level']}/{yr}/{ent['iso3']}.json"
                if rel in expected_shards:
                    rep.err(f"duplicate expected shard {rel}")
                expected_shards[rel] = (ent["iso3"], ent["level"], yr)
    parquet_members_total = len(expected_members)
    print(f"manifest parquet members={parquet_members_total} expected_shards={len(expected_shards)}", flush=True)

    # ---------- index top-level ----------
    index_path = v1 / "index.json"
    try:
        index = json.loads(index_path.read_text(encoding="utf-8"))
    except Exception as e:
        print("FATAL index:", e)
        return 2
    if index.get("v") != 1:
        rep.err("index.v != 1")
    if index.get("scope") != "country_native":
        rep.err("index.scope != country_native")
    if index.get("crs") != "EPSG:4326":
        rep.err("index.crs != EPSG:4326")
    idx_files = index.get("files")
    if not isinstance(idx_files, list):
        rep.err("index.files missing/not list")
        idx_files = []
    idx_by_path = {}
    for f in idx_files:
        p = f.get("path")
        if p in idx_by_path:
            rep.err(f"duplicate index path {p}")
        idx_by_path[p] = f
        if f.get("scope") != "country_native":
            rep.err(f"index file scope mismatch {p}")
        if not isinstance(f.get("units"), int) or f.get("units", 0) <= 0:
            rep.err(f"index file invalid units {p}")

    # ---------- disk shards ----------
    disk_paths = set()
    for level in LEVELS:
        ldir = v1 / level
        if not ldir.is_dir():
            continue
        for yd in ldir.iterdir():
            if not yd.is_dir():
                continue
            for fp in yd.glob("*.json"):
                disk_paths.add(fp.relative_to(v1).as_posix())
    root_json = sorted(p.name for p in v1.glob("*.json"))
    if root_json != ["index.json"]:
        rep.err(f"unexpected top-level json in v1: {root_json}")
    if set(idx_by_path) != set(expected_shards):
        for p in sorted(set(expected_shards) - set(idx_by_path))[:10]:
            rep.err(f"missing index file {p}")
        for p in sorted(set(idx_by_path) - set(expected_shards))[:10]:
            rep.err(f"unexpected index file {p}")
    if disk_paths != set(expected_shards):
        for p in sorted(set(expected_shards) - disk_paths)[:10]:
            rep.err(f"missing disk shard {p}")
        for p in sorted(disk_paths - set(expected_shards))[:10]:
            rep.err(f"unexpected disk shard {p}")

    # ---------- pass A: all shards structural / year-table / bbox checks ----------
    shard_summary = {}
    expected_levels = {}
    for rel in sorted(expected_shards):
        iso, level, year = expected_shards[rel]
        fp = v1 / rel
        if not fp.is_file():
            continue
        try:
            size = fp.stat().st_size
            if size >= MAX_FILE_BYTES:
                rep.err(f"{rel}: file size {size} >= 25 MiB")
            d = json.loads(fp.read_text(encoding="utf-8"))
            for k, want in (("v", 1), ("scope", "country_native"), ("level", level),
                            ("year", year), ("snapshotYear", year), ("sourceYear", year),
                            ("iso3", iso), ("crs", "EPSG:4326")):
                if d.get(k) != want:
                    rep.err(f"{rel}: {k}={d.get(k)!r} expected {want!r}")
            if d.get("zipUrl") != index.get("zipUrlBase", "") + f"{iso}.zip":
                rep.err(f"{rel}: zipUrl mismatch")
            if d.get("parquetMember") != f"{iso}_{level}_timeseries.parquet":
                rep.err(f"{rel}: parquetMember mismatch {d.get('parquetMember')}")
            for k in ("parquetStart", "parquetLength", "memberCrc"):
                if not isinstance(d.get(k), int):
                    rep.err(f"{rel}: missing/invalid {k}")
            groups = d.get("groups")
            units = d.get("units")
            if not isinstance(groups, list) or not groups or not isinstance(units, list) or not units:
                rep.err(f"{rel}: groups/units empty or wrong type")
                continue
            if d.get("compression") != "ZSTD":
                rep.err(f"{rel}: compression != ZSTD")
            pstart, plen = d.get("parquetStart", 0), d.get("parquetLength", 0)
            seen_rg = set()
            gmeta_ok = True
            for gi, g in enumerate(groups):
                if not isinstance(g, dict):
                    rep.err(f"{rel}: group {gi} not object"); gmeta_ok = False; continue
                rg = g.get("rowGroup")
                if not isinstance(rg, int) or rg < 0 or rg in seen_rg:
                    rep.err(f"{rel}: invalid/duplicate rowGroup {rg}"); gmeta_ok = False
                seen_rg.add(rg)
                for req in ("geometryOffset", "geometryLength", "numValues"):
                    if not isinstance(g.get(req), int):
                        rep.err(f"{rel}: group {gi} bad {req}"); gmeta_ok = False
                if g.get("compression") != "ZSTD" or g.get("physicalType") != "BYTE_ARRAY" or g.get("optional") is not True:
                    rep.err(f"{rel}: group {gi} type/compression/optional invalid"); gmeta_ok = False
                if "nullCount" not in g:
                    rep.err(f"{rel}: group {gi} missing nullCount"); gmeta_ok = False
                off, glen, nv = g.get("geometryOffset"), g.get("geometryLength"), g.get("numValues")
                if isinstance(off, int) and isinstance(glen, int) and glen <= 0:
                    rep.err(f"{rel}: group {gi} non-positive geometryLength"); gmeta_ok = False
                if isinstance(off, int) and isinstance(glen, int) and isinstance(pstart, int) and isinstance(plen, int):
                    if off < pstart or off + glen > pstart + plen:
                        rep.err(f"{rel}: group {gi} geometry range outside member")
                if isinstance(nv, int) and nv <= 0:
                    rep.err(f"{rel}: group {gi} numValues <= 0"); gmeta_ok = False
            seen_uid = set()
            union = None
            null_units = 0
            for ui, u in enumerate(units):
                if not isinstance(u, dict):
                    rep.err(f"{rel}: unit {ui} not object"); continue
                uid = u.get("unit_id")
                if not isinstance(uid, str) or not uid:
                    rep.err(f"{rel}: unit {ui} bad unit_id"); continue
                if uid in seen_uid:
                    rep.err(f"{rel}: duplicate unit_id {uid}")
                seen_uid.add(uid)
                if u.get("iso3") != iso:
                    rep.err(f"{rel}: unit {uid} iso3 mismatch")
                gi = u.get("g")
                if not isinstance(gi, int) or gi < 0 or gi >= len(groups):
                    rep.err(f"{rel}: unit {uid} g out of range")
                ri = u.get("r")
                if not isinstance(ri, int) or ri < 0:
                    rep.err(f"{rel}: unit {uid} r invalid")
                elif isinstance(gi, int) and 0 <= gi < len(groups):
                    nv = groups[gi].get("numValues")
                    if isinstance(nv, int) and ri >= nv:
                        rep.err(f"{rel}: unit {uid} r >= numValues")
                try:
                    bb = validate_bbox(u.get("bbox"), f"{rel}:{uid}")
                except Exception as e:
                    rep.err(str(e)); bb = None
                if u.get("nullGeometry") is True:
                    null_units += 1
                    if u.get("bbox") is not None:
                        rep.err(f"{rel}: unit {uid} nullGeometry with non-null bbox")
                union = bbox_union(union, bb)
            file_bb = validate_bbox(d.get("bbox"), f"{rel}:file")
            if not bbox_equal(union, file_bb):
                rep.err(f"{rel}: file bbox != union unit bbox")
            ncs = [g.get("nullCount") for g in groups]
            expect_null = None if any(n is None for n in ncs) else sum(ncs)
            if d.get("nullCount") != expect_null:
                rep.err(f"{rel}: nullCount mismatch {d.get('nullCount')} vs {expect_null}")
            if d.get("nullGeometryUnits") != null_units:
                rep.err(f"{rel}: nullGeometryUnits mismatch")
            if d.get("bbox") is not None and not gmeta_ok:
                rep.warnings += 1
            # index entry checks
            ent = idx_by_path.get(rel)
            if ent is not None:
                if ent.get("level") != level or ent.get("year") != year or ent.get("iso3") != iso:
                    rep.err(f"{rel}: index entry keys mismatch")
                if ent.get("bytes") != size:
                    rep.err(f"{rel}: index bytes {ent.get('bytes')} != {size}")
                if ent.get("units") != len(units):
                    rep.err(f"{rel}: index units {ent.get('units')} != {len(units)}")
                if not bbox_equal(ent.get("bbox"), d.get("bbox")):
                    rep.err(f"{rel}: index bbox != shard bbox")
            shard_summary[rel] = {
                "iso3": iso, "level": level, "year": year, "bytes": size,
                "units": len(units), "groups": len(groups), "bbox": d.get("bbox"),
            }
            expected_levels.setdefault(level, {}).setdefault(iso, []).append(year)
        except Exception as e:
            rep.err(f"{rel}: parse/validate failed: {type(e).__name__}: {e}")

    # ---------- index levels/countries summary vs shards/manifest ----------
    by_level = {l: {"years": set(), "countries": set(), "files": 0, "units": 0, "bbox": None} for l in LEVELS}
    by_country = {}
    for rel, s in shard_summary.items():
        lv = by_level[s["level"]]
        lv["years"].add(s["year"]); lv["countries"].add(s["iso3"]); lv["files"] += 1; lv["units"] += s["units"]
        lv["bbox"] = bbox_union(lv["bbox"], s["bbox"])
        c = by_country.setdefault(s["iso3"], {"levels": {}})
        cl = c["levels"].setdefault(s["level"], {"years": {}, "units": 0, "bytes": 0, "bbox": None})
        cl["years"][s["year"]] = {"path": rel, "bytes": s["bytes"], "units": s["units"], "bbox": s["bbox"]}
        cl["units"] += s["units"]; cl["bytes"] += s["bytes"]; cl["bbox"] = bbox_union(cl["bbox"], s["bbox"])
    levels_idx = index.get("levels", {})
    for level in LEVELS:
        li = levels_idx.get(level)
        if not isinstance(li, dict):
            rep.err(f"index.levels missing {level}"); continue
        b = by_level[level]
        if sorted(li.get("years", [])) != sorted(b["years"]):
            rep.err(f"index.levels.{level}.years mismatch")
        if li.get("countries") != len(b["countries"]):
            rep.err(f"index.levels.{level}.countries {li.get('countries')} != {len(b['countries'])}")
        if li.get("files") != b["files"]:
            rep.err(f"index.levels.{level}.files {li.get('files')} != {b['files']}")
        if li.get("units") != b["units"]:
            rep.err(f"index.levels.{level}.units {li.get('units')} != {b['units']}")
        # manifest expected totals
        exp_countries = 0; exp_files = 0; exp_units = 0; exp_years = set()
        for ent in expected_members.values():
            if ent["level"] == level:
                if ent["years"]:
                    exp_countries += 1
                    exp_files += len(ent["years"])
                    exp_years.update(ent["years"])
                    exp_units += ent["n_rows"]
        if b["files"] != exp_files or b["units"] != exp_units or len(b["countries"]) != exp_countries or b["years"] != exp_years:
            rep.err(f"manifest coverage mismatch at {level}: files {b['files']}/{exp_files} units {b['units']}/{exp_units} countries {len(b['countries'])}/{exp_countries}")
    countries_idx = index.get("countries", {})
    if set(countries_idx) != set(by_country):
        rep.err(f"index.countries keys mismatch: missing={sorted(set(by_country)-set(countries_idx))[:5]} extra={sorted(set(countries_idx)-set(by_country))[:5]}")
    for iso, c in by_country.items():
        ci = countries_idx.get(iso)
        if not isinstance(ci, dict):
            continue
        for level in LEVELS:
            cl = c["levels"].get(level)
            li = (ci.get("levels") or {}).get(level)
            if cl is None and li is None:
                continue
            if cl is None or li is None:
                rep.err(f"index.countries.{iso}.{level} presence mismatch"); continue
            if li.get("years") != sorted(cl["years"]):
                rep.err(f"index.countries.{iso}.{level}.years mismatch")
            if (li.get("files") or {}) != {str(y): v["path"] for y, v in cl["years"].items()}:
                rep.err(f"index.countries.{iso}.{level}.files mismatch")
            if li.get("units") != cl["units"] or li.get("bytes") != cl["bytes"]:
                rep.err(f"index.countries.{iso}.{level} units/bytes mismatch")
            if not bbox_equal(li.get("bbox"), cl["bbox"]):
                rep.err(f"index.countries.{iso}.{level} bbox mismatch")

    # ---------- pass B: actual ZIP/Parquet metadata, CRC and row-level UID/year ----------
    members_checked = 0
    crc_members_checked = 0
    crc_bytes = 0
    rows_total = 0
    rows_matched = 0
    adm3_members = 0
    indexed_members = 0
    # group work by iso3 so each zip is opened once
    by_iso = {}
    for ent in expected_members.values():
        by_iso.setdefault(ent["iso3"], []).append(ent)
    for iso in sorted(by_iso):
        zip_path = data_root / "countries" / (iso + ".zip")
        if not zip_path.is_file():
            rep.err(f"missing zip {zip_path}"); continue
        try:
            zf = zipfile.ZipFile(zip_path)
        except Exception as e:
            rep.err(f"{iso}: cannot open zip: {e}"); continue
        try:
            for ent in sorted(by_iso[iso], key=lambda x: x["level"]):
                member = ent["member"]; level = ent["level"]
                if member not in zf.namelist():
                    rep.err(f"{iso} {member}: member absent from ZIP"); continue
                info = zf.getinfo(member)
                if info.compress_type != zipfile.ZIP_STORED:
                    rep.err(f"{iso} {member}: not STORED (method={info.compress_type})")
                try:
                    pstart, nlen, elen = zip_member_data_start(zip_path, info)
                except Exception as e:
                    rep.err(f"{iso} {member}: local header/parquet magic failed: {e}"); continue
                plen = int(info.file_size)
                crc_zip = int(info.CRC) & 0xFFFFFFFF
                if pstart < 0 or pstart + plen > zip_path.stat().st_size:
                    rep.err(f"{iso} {member}: member range outside zip file")
                members_checked += 1
                if not args.skip_member_crc:
                    try:
                        crc_actual = stream_crc32(zip_path, pstart, plen)
                    except Exception as e:
                        rep.err(f"{iso} {member}: CRC read failed: {e}"); continue
                    crc_members_checked += 1
                    crc_bytes += plen
                    if crc_actual != crc_zip:
                        rep.err(f"{iso} {member}: streaming CRC {crc_actual:#x} != ZIP central CRC {crc_zip:#x}")
                if level == "adm3":
                    adm3_members += 1
                    continue
                indexed_members += 1
                # expected shards for this member
                shard_docs = {}
                for yr in ent["years"]:
                    rel = f"{level}/{yr}/{iso}.json"
                    fp = v1 / rel
                    if not fp.is_file():
                        rep.err(f"{iso} {member}: missing shard {rel}"); continue
                    try:
                        shard_docs[yr] = json.loads(fp.read_text(encoding="utf-8"))
                    except Exception as e:
                        rep.err(f"{rel}: cannot parse: {e}")
                if not shard_docs and ent["n_rows"] == 0:
                    # zero-row member: no index file expected; still verify metadata rows=0 if footer readable
                    pass
                # signature fields from every shard
                for yr, d in shard_docs.items():
                    if int(d.get("memberCrc", -1)) != crc_zip:
                        rep.err(f"{level}/{yr}/{iso}.json: memberCrc {d.get('memberCrc')} != ZIP CRC {crc_zip}")
                    if int(d.get("parquetStart", -1)) != pstart:
                        rep.err(f"{level}/{yr}/{iso}.json: parquetStart {d.get('parquetStart')} != {pstart}")
                    if int(d.get("parquetLength", -1)) != plen:
                        rep.err(f"{level}/{yr}/{iso}.json: parquetLength {d.get('parquetLength')} != {plen}")
                # open live parquet metadata
                reader = None
                try:
                    reader = BoundedSliceReader(zip_path, pstart, plen)
                    pf = pq.ParquetFile(reader, pre_buffer=False, memory_map=False)
                    md = pf.metadata
                    if int(md.num_rows) != int(ent["n_rows"]):
                        rep.err(f"{iso} {member}: parquet rows {md.num_rows} != manifest n_rows {ent['n_rows']}")
                    names = pf.schema_arrow.names
                    if "geometry" not in names:
                        rep.err(f"{iso} {member}: no geometry column"); continue
                    geom_idx = names.index("geometry")
                    optional = bool(pf.schema_arrow.field("geometry").nullable)
                    if not optional:
                        rep.err(f"{iso} {member}: geometry not OPTIONAL")
                    # exact metadata check per indexed group
                    group_lookup = {}
                    for yr, d in shard_docs.items():
                        gl = {}
                        for gi, g in enumerate(d.get("groups", [])):
                            rgi = g.get("rowGroup")
                            if not isinstance(rgi, int) or rgi < 0 or rgi >= md.num_row_groups:
                                rep.err(f"{level}/{yr}/{iso}.json: rowGroup {rgi} out of parquet range")
                                continue
                            if rgi in gl:
                                rep.err(f"{level}/{yr}/{iso}.json: duplicate group for rowGroup {rgi}")
                            try:
                                exp = geometry_chunk_expected(md, geom_idx, rgi, pstart, plen, optional)
                            except Exception as e:
                                rep.err(f"{iso} {member} rgi {rgi}: {e}"); continue
                            for k in ("geometryOffset", "geometryLength", "numValues", "nullCount",
                                      "compression", "physicalType", "optional"):
                                if g.get(k) != exp[k]:
                                    rep.err(f"{level}/{yr}/{iso}.json rgi {rgi}: {k}={g.get(k)!r} != metadata {exp[k]!r}")
                            gl[rgi] = gi
                        group_lookup[yr] = gl
                    # quick check: every non-empty row group should appear in every year shard that has rows from it;
                    # full row scan below validates exact (year, unit_id, g, r).
                    row_maps = {}
                    for yr, d in shard_docs.items():
                        m = {}
                        for u in d.get("units", []):
                            uid = u.get("unit_id")
                            if uid in m:
                                rep.err(f"{level}/{yr}/{iso}.json: duplicate unit_id {uid}")
                            m[uid] = u
                        row_maps[yr] = m
                    if row_maps:
                        rg_rows = [md.row_group(i).num_rows for i in range(md.num_row_groups)]
                        prefix = [0]
                        for n in rg_rows:
                            prefix.append(prefix[-1] + n)
                        rg_ptr = 0
                        row_base = 0
                        n_seen = 0
                        for batch in pf.iter_batches(batch_size=ROW_BATCH,
                                                     columns=["snapshot_year", "unit_id", "iso3"],
                                                     use_threads=False):
                            sy = batch.column("snapshot_year").to_pylist()
                            uids = batch.column("unit_id").to_pylist()
                            isos = batch.column("iso3").to_pylist()
                            bn = len(uids)
                            for i in range(bn):
                                gidx = row_base + i
                                while rg_ptr + 1 < len(prefix) and gidx >= prefix[rg_ptr + 1]:
                                    rg_ptr += 1
                                yr = int(sy[i]); uid = uids[i]; riso = isos[i]
                                n_seen += 1; rows_total += 1
                                m = row_maps.get(yr)
                                if m is None:
                                    rep.err(f"{iso} {member}: row year {yr} has no shard")
                                    continue
                                u = m.pop(uid, None) if isinstance(uid, str) else None
                                if u is None:
                                    rep.err(f"{iso} {member}: row ({yr},{uid}) missing or duplicate in shard")
                                    continue
                                if u.get("iso3") != riso or riso != iso:
                                    rep.err(f"{iso} {member}: row iso3 mismatch {uid}")
                                rgi = rg_ptr
                                row_in_rg = gidx - prefix[rgi]
                                gl = group_lookup.get(yr, {})
                                exp_g = gl.get(rgi)
                                if exp_g is None or u.get("g") != exp_g:
                                    rep.err(f"{iso} {member}: unit {uid} year {yr} g={u.get('g')} expected {exp_g} for rgi {rgi}")
                                if u.get("r") != row_in_rg:
                                    rep.err(f"{iso} {member}: unit {uid} year {yr} r={u.get('r')} expected {row_in_rg}")
                                rows_matched += 1
                            row_base += bn
                            del batch
                        if n_seen != int(ent["n_rows"]):
                            rep.err(f"{iso} {member}: scanned rows {n_seen} != manifest n_rows {ent['n_rows']}")
                        leftover = sum(len(m) for m in row_maps.values())
                        if leftover:
                            rep.err(f"{iso} {member}: {leftover} shard units not matched by parquet rows")
                    elif int(ent["n_rows"]) > 0:
                        rep.err(f"{iso} {member}: parquet has {ent['n_rows']} rows but no shard maps")
                except Exception as e:
                    rep.err(f"{iso} {member}: parquet validation failed: {type(e).__name__}: {e}")
                finally:
                    if reader is not None:
                        reader.close()
                    gc.collect()
                    try:
                        pq.ParquetFile  # keep import used
                    except Exception:
                        pass
        finally:
            zf.close()

    # ---------- summary ----------
    duration = time.time() - t0
    summary = {
        "ok": len(rep.errors) == 0,
        "errors": len(rep.errors),
        "first_errors": rep.errors[:10],
        "manifest_parquet_members": parquet_members_total,
        "members_checked": members_checked,
        "members_crc_streamed": crc_members_checked,
        "crc_bytes_streamed": crc_bytes,
        "adm3_members_skipped_for_shards": adm3_members,
        "indexed_members": indexed_members,
        "expected_shards": len(expected_shards),
        "disk_shards": len(disk_paths),
        "index_files": len(idx_by_path),
        "shards_parsed": len(shard_summary),
        "units_in_shards": sum(v["units"] for v in shard_summary.values()),
        "rows_seen": rows_total,
        "rows_matched": rows_matched,
        "levels": {l: {"countries": len(by_level[l]["countries"]), "files": by_level[l]["files"],
                       "units": by_level[l]["units"]} for l in LEVELS},
        "seconds": round(duration, 1),
    }
    print(json.dumps(summary, ensure_ascii=False, indent=1), flush=True)
    if args.report_json:
        args.report_json.write_text(json.dumps({**summary, "all_errors": rep.errors[:500]}, ensure_ascii=False, indent=1), encoding="utf-8")
    return 0 if not rep.errors else 1


if __name__ == "__main__":
    sys.exit(main())
