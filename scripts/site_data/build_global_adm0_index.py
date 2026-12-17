#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build the independent CN_standard global ADM0 true-geometry index.

Scope: the four published global ADM0 GeoParquet objects under
  https://data.gtamapdata.org/data/packages/v1.1/global/{year}/gtamap_adm0_{year}.geoparquet
for 2000, 2010, 2020, 2025.  No country-package geometry is read or mixed in.

Method: only HTTP Range requests against the Parquet footer/metadata are used;
full-object downloads are refused.  Every ADM0 row group holds exactly one unit,
so all non-geometry properties are taken from persisted Parquet column-min/max
statistics of that one-row group (real metadata values, never synthesized).
Geometry chunks are not downloaded; every unit record carries the row group,
row-within-group, absolute column-chunk byte offset/length and numValues.
Offsets are relative to byte 0 of the published GeoParquet itself, which is the
compatible parquetStart=0 case for geo-parquet-reader.

No bbox is emitted unless a real bbox field/statistic exists in the Parquet
schema; ADM0's published schema has no bbox column and geometry stats have no
min/max, so no bbox is fabricated.

Output schema:
  {v: 1, scope: "CN_standard",
   years: {"2025": {url, bytes, sha256,
                    units: [{iso3, unit_id, rowGroup, rowWithinGroup,
                             geometryOffset, geometryLength, numValues,
                             properties}]}}}
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import re
import struct
import sys
import urllib.error
import urllib.request
from pathlib import Path

import pyarrow.parquet as pq

YEARS = (2000, 2010, 2020, 2025)
LEVEL = "adm0"
EXPECTED_UNITS = 243
URL_BASE = "https://data.gtamapdata.org/data/packages/v1.1/global/"
ORIGIN = "https://gtamapdata.org"
USER_AGENT = "curl/8.5.0"
MAX_RANGE_BYTES = 16 * 1024 * 1024  # hard cap: metadata requests are ~1 MB
# Script is <site>/scripts/site_data/build_global_adm0_index.py
SITE_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUT = SITE_ROOT / "assets" / "data" / "global-adm0" / "v1" / "index.json"
DEFAULT_MANIFEST = SITE_ROOT / "open-data" / "v1.1-release-members.csv"
DEFAULT_TEMP = Path("Z:/gtamap-real-20261217/tmp/a34")


class BuildError(RuntimeError):
    pass


class FullBodyRefused(BuildError):
    pass


def _range_request(url: str, start: int, end: int, expect_total=None):
    if start < 0 or end < start:
        raise BuildError(f"invalid range {start}-{end}")
    if end - start + 1 > MAX_RANGE_BYTES:
        raise BuildError(f"refusing oversized range {start}-{end} ({end - start + 1} bytes)")
    headers = {
        "Range": f"bytes={start}-{end}",
        "Origin": ORIGIN,
        "User-Agent": USER_AGENT,
        "Accept": "*/*",
    }
    req = urllib.request.Request(url, headers=headers)
    try:
        res = urllib.request.urlopen(req, timeout=60)
    except urllib.error.HTTPError as exc:
        raise BuildError(f"HTTP {exc.code} for {url} range {start}-{end}") from exc
    try:
        status = getattr(res, "status", res.getcode())
        if status == 200:
            # Critical safety: server ignored Range; cancel before reading a single byte.
            res.close()
            raise FullBodyRefused(
                f"server returned HTTP 200 instead of 206 for {url}; refusing to read full object")
        if status != 206:
            raise BuildError(f"expected HTTP 206, got {status} for {url} range {start}-{end}")
        cr = res.headers.get("Content-Range", "")
        m = re.fullmatch(r"bytes (\d+)-(\d+)/(\d+)", cr.strip())
        if not m:
            raise BuildError(f"unexpected Content-Range {cr!r} for {url}")
        got_start, got_end, total = (int(x) for x in m.groups())
        if (got_start, got_end) != (start, end):
            raise BuildError(
                f"Content-Range mismatch for {url}: requested {start}-{end}, got {cr!r}")
        if expect_total is not None and total != expect_total:
            raise BuildError(
                f"{url} object size {total} != published manifest bytes {expect_total}")
        data = res.read(end - start + 1 + 1)
        if len(data) != end - start + 1:
            raise BuildError(f"short range body for {url}: {len(data)} bytes")
        return data, total
    finally:
        try:
            res.close()
        except Exception:
            pass


class RangeFile(io.RawIOBase):
    """Read-only seekable file backed strictly by small HTTP Range requests."""

    def __init__(self, url: str, expected_total: int):
        self.url = url
        self.expected_total = int(expected_total)
        self.pos = 0
        self.total = None
        self.range_calls = 0
        self.range_bytes = 0
        self._cache = {}

    def seek(self, offset, whence=0):
        if whence == 0:
            self.pos = offset
        elif whence == 1:
            self.pos += offset
        elif whence == 2:
            if self.total is None:
                self._probe()
            self.pos = self.total + offset
        else:
            raise ValueError("invalid whence")
        return self.pos

    def tell(self):
        return self.pos

    def seekable(self):
        return True

    def readable(self):
        return True

    def _fetch(self, start, end, expect_total=None):
        key = (start, end)
        if key in self._cache:
            return self._cache[key]
        data, total = _range_request(self.url, start, end, expect_total=expect_total)
        self.range_calls += 1
        self.range_bytes += len(data)
        # Keep only very small probes; metadata bytes are read once by pyarrow.
        if end - start + 1 <= 4096:
            self._cache[key] = data
        return data

    def _probe(self):
        data = self._fetch(0, 7, expect_total=self.expected_total)
        if data[:4] != b"PAR1":
            raise BuildError(f"{self.url} does not start with Parquet magic PAR1")
        self.total = self.expected_total

    def read(self, n=-1):
        if self.total is None:
            self._probe()
        if self.pos >= self.total:
            return b""
        if n is None or n < 0:
            n = self.total - self.pos
        n = min(int(n), self.total - self.pos)
        if n <= 0:
            return b""
        if n > MAX_RANGE_BYTES:
            raise FullBodyRefused(
                f"refusing read of {n} bytes from {self.url}; metadata-only reader")
        start, end = self.pos, self.pos + n - 1
        if (start, end) in self._cache:
            data = self._cache[(start, end)]
        else:
            data, total = _range_request(self.url, start, end, expect_total=self.expected_total)
            self.range_calls += 1
            self.range_bytes += len(data)
            self.total = total
        self.pos += len(data)
        return data


def load_published_manifest(path: Path):
    """Read the publication manifest (all-sha256 variant) keyed by normalized path."""
    if not path.is_file():
        raise BuildError(f"release manifest not found: {path}")
    lines = path.read_text(encoding="utf-8-sig").splitlines()
    if not lines or "publication manifest" not in lines[0]:
        raise BuildError("release manifest is not the publication manifest (missing header declaration)")
    if "sha256=all files" not in lines[0]:
        raise BuildError("release manifest does not declare sha256=all files")
    header_i = next((i for i, l in enumerate(lines) if l.startswith('"path"') or l.startswith("path,")), None)
    if header_i is None:
        raise BuildError("release manifest header not found")
    import csv
    rows = list(csv.DictReader(io.StringIO("\n".join(lines[header_i:]))))
    out = {}
    for r in rows:
        p = r["path"].replace("\\", "/")
        if p in out:
            raise BuildError(f"duplicate release manifest path: {p}")
        out[p] = r
    return out


def _json_value(value):
    if isinstance(value, (str, bool, int, float)) or value is None:
        return value
    if isinstance(value, bytes):
        try:
            return value.decode("utf-8")
        except UnicodeDecodeError:
            return value.hex()
    raise BuildError(f"unsupported parquet statistic value type: {type(value)!r}")


def extract_units(md, file_total: int, year: int, reader=None):
    """Build unit records from one-row row groups using real metadata statistics.

    If a persisted min/max statistic is absent (observed for a few string columns
    in the final row group), read ONLY those named non-geometry columns for that
    one-row group via a bounded Range request; geometry is never requested.
    """
    names = list(md.schema.names)
    if "geometry" not in names:
        raise BuildError("Parquet schema has no geometry column")
    required = ("unit_id", "iso3", "snapshot_year", "geometry")
    missing = [c for c in required if c not in names]
    if missing:
        raise BuildError(f"Parquet schema missing required columns: {missing}")
    gidx = names.index("geometry")
    # No bbox column exists in the published ADM0 schema; never synthesize one.
    if any(n.lower() in ("bbox", "minx", "miny", "maxx", "maxy") for n in names):
        raise BuildError("unexpected bbox columns in ADM0 schema; explicit bbox handling required")
    if md.num_rows != EXPECTED_UNITS or md.num_row_groups != EXPECTED_UNITS:
        raise BuildError(
            f"expected {EXPECTED_UNITS} rows and row groups for ADM0, "
            f"got rows={md.num_rows} rowGroups={md.num_row_groups}")

    units = []
    seen_iso, seen_uid = set(), set()
    fallback_pf = None

    def fetch_missing_columns(rgi, colnames):
        nonlocal fallback_pf
        if not colnames:
            return {}
        if reader is None:
            raise BuildError(f"row group {rgi}: missing statistics and no range reader")
        assert "geometry" not in colnames, "fallback must never read geometry"
        if fallback_pf is None:
            fallback_pf = pq.ParquetFile(reader)
        batch = next(fallback_pf.iter_batches(
            batch_size=2, row_groups=[rgi], columns=list(colnames), use_threads=False))
        d = batch.to_pydict()
        if batch.num_rows != 1:
            raise BuildError(f"row group {rgi}: fallback read returned {batch.num_rows} rows")
        return {c: d[c][0] for c in colnames}

    for rgi in range(md.num_row_groups):
        rg = md.row_group(rgi)
        if rg.num_rows != 1:
            raise BuildError(
                f"ADM0 row group {rgi} has {rg.num_rows} rows; metadata property extraction "
                "requires exactly one row per row group")
        properties = {}
        missing_cols = []
        for ci, cname in enumerate(names):
            if ci == gidx:
                continue
            col = rg.column(ci)
            st = col.statistics
            if st is None or not st.has_min_max:
                missing_cols.append(cname)
                continue
            if int(st.null_count or 0) != 0:
                raise BuildError(f"row group {rgi} column {cname!r} has null values")
            if st.min != st.max:
                raise BuildError(
                    f"row group {rgi} column {cname!r} min != max in one-row group")
            properties[cname] = _json_value(st.min)
        if missing_cols:
            vals = fetch_missing_columns(rgi, missing_cols)
            for cname in missing_cols:
                properties[cname] = _json_value(vals[cname])
        # Persisted statistics of one-row group are exact values; fallback used only
        # when a statistic was not persisted, and always excludes geometry.
        iso = str(properties.get("iso3", ""))
        uid = str(properties.get("unit_id", ""))
        if not re.fullmatch(r"[A-Z]{3}", iso):
            raise BuildError(f"row group {rgi}: invalid iso3 {iso!r}")
        if not uid:
            raise BuildError(f"row group {rgi}: empty unit_id")
        if str(properties.get("snapshot_year", "")) != str(year):
            raise BuildError(
                f"row group {rgi}: snapshot_year {properties.get('snapshot_year')!r} != file year {year}")
        if iso in seen_iso or uid in seen_uid:
            raise BuildError(f"duplicate iso3/unit_id at row group {rgi}: {iso}/{uid}")
        seen_iso.add(iso)
        seen_uid.add(uid)

        cg = rg.column(gidx)
        cands = [int(cg.data_page_offset)]
        if cg.dictionary_page_offset is not None and cg.dictionary_page_offset >= 0:
            cands.append(int(cg.dictionary_page_offset))
        rel = min(cands)
        length = int(cg.total_compressed_size)
        num_values = int(cg.num_values)
        if length <= 0 or num_values != rg.num_rows:
            raise BuildError(
                f"row group {rgi}: invalid geometry chunk length={length} numValues={num_values}")
        if rel < 0 or rel + length > file_total:
            raise BuildError(
                f"row group {rgi}: geometry chunk {rel}+{length} outside file size {file_total}")
        units.append({
            "iso3": iso,
            "unit_id": uid,
            "rowGroup": int(rgi),
            "rowWithinGroup": 0,
            "geometryOffset": int(rel),  # parquetStart = 0 (file byte 0)
            "geometryLength": length,
            "numValues": num_values,
            "properties": properties,
        })
    units.sort(key=lambda u: u["iso3"])
    if len(units) != EXPECTED_UNITS:
        raise BuildError(f"unexpected unit count {len(units)}")
    if "TWN" in seen_iso:
        raise BuildError("global CN_standard ADM0 must not contain a separate TWN unit")
    if "CHN" not in seen_iso:
        raise BuildError("global CN_standard ADM0 missing CHN")
    chn = next(u for u in units if u["iso3"] == "CHN")
    if chn["properties"].get("political_view") != "CN_standard":
        raise BuildError(
            f"CHN political_view is {chn['properties'].get('political_view')!r}, expected CN_standard")
    return units


def build(year: int, url_base: str, manifest: dict, range_stats: list):
    path_key = f"global/{year}/gtamap_adm0_{year}.geoparquet"
    row = manifest.get(path_key)
    if row is None:
        raise BuildError(f"published manifest has no row for {path_key}")
    bytes_pub = int(row["bytes"])
    sha_pub = row["sha256"].strip().lower()
    if not re.fullmatch(r"[0-9a-f]{64}", sha_pub):
        raise BuildError(f"invalid published SHA-256 for {path_key}: {sha_pub!r}")
    url = url_base.rstrip("/") + f"/{year}/gtamap_adm0_{year}.geoparquet"
    rf = RangeFile(url, expected_total=bytes_pub)
    try:
        md = pq.read_metadata(rf)
        # pyarrow reads only footer bytes; force footer magic checks via small probe.
        units = extract_units(md, bytes_pub, year, reader=rf)
    finally:
        range_stats.append({
            "year": year, "url": url, "fileBytes": bytes_pub,
            "rangeCalls": rf.range_calls, "rangeBytes": rf.range_bytes,
        })
    return {
        "url": url,
        "bytes": bytes_pub,
        "sha256": sha_pub,
        "units": units,
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    ap.add_argument("--release-manifest", type=Path, default=DEFAULT_MANIFEST)
    ap.add_argument("--url-base", default=URL_BASE)
    ap.add_argument("--temp-dir", type=Path, default=DEFAULT_TEMP)
    ap.add_argument("--years", default=",".join(str(y) for y in YEARS))
    args = ap.parse_args(argv)

    years = [int(x.strip()) for x in args.years.split(",") if x.strip()]
    if any(y not in YEARS for y in years):
        raise BuildError(f"unsupported year list: {years}")
    manifest = load_published_manifest(args.release_manifest)
    range_stats = []
    out_years = {}
    for y in sorted(years):
        out_years[str(y)] = build(y, args.url_base, manifest, range_stats)

    index = {
        "v": 1,
        "scope": "CN_standard",
        "years": out_years,
    }
    payload = json.dumps(index, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    out = args.out.resolve()
    tmp_dir = args.temp_dir.resolve()
    tmp_dir.mkdir(parents=True, exist_ok=True)
    tmp = tmp_dir / "global-adm0-v1-index.json.tmp"
    tmp.write_bytes(payload)
    out.parent.mkdir(parents=True, exist_ok=True)
    os.replace(tmp, out)
    summary = {
        "out": str(out),
        "bytes": len(payload),
        "sha256": hashlib.sha256(payload).hexdigest(),
        "years": {y: {"units": len(v["units"]), "fileBytes": v["bytes"], "sha256": v["sha256"]}
                  for y, v in out_years.items()},
        "range": range_stats,
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (BuildError, FullBodyRefused) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        sys.exit(2)
