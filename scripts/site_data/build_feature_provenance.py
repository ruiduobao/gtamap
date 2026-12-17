#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build per-country feature provenance index for GTAmap v1.1.

The public document contract is:

    {
      "v": 1,
      "iso3": "BRA",
      "scope": "country_native",
      "sources": [{"geom_origin": ..., "date_precision": ..., ...}],
      "snapshots": {
        "adm1/2025": {
          "default": 0,
          "overrides": {"u_x": 1},
          "units": 27,
          "memberCrc": 123
        }
      }
    }

Inputs (read-only):
  * published country ZIPs: <data-root>/countries/<ISO3>.zip
    Each ADM0-ADM2 parquet member is ZIP STORED, so we read only the
    non-geometry column chunks through a bounded slice reader.  The geometry
    column is never materialised or decompressed.
  * existing raw-geometry v1 index: <raw-index-root>/v1/index.json and its
    adm{0,1,2}/<year>/<ISO3>.json shards.  The shards supply the authoritative
    member CRC, row-group mapping and every real unit_id, which is cross-checked
    row by row against the parquet data.

Output (atomic per run):
  <out-root>/v1/<ISO3>.json  (244 files when run for all countries)

Rules:
  * Every row is matched by (iso3, level, snapshot_year, row-group/row, unit_id)
    to the raw-geometry index.  ZIP CRC, local-header CRC/size, parquet start
    offset/length, row-group row count and unit_id must all agree.  Any
    mismatch or ambiguity aborts the country (no default is guessed).
  * A snapshot's source is the exact tuple of package provenance fields
    (geom_origin, date_precision, src_id, src_name, src_url, src_license,
    src_vintage, src_type, conf_grade, conf_note).  Missing values stay null;
    nothing is filled in or synthesised.
  * Identical source tuples are stored once in sources[] and reused by every
    snapshot.  `default` is the most frequent source index in that snapshot
    (ties resolve to the lower index).  `overrides` lists every other real
    unit_id whose source index differs from default.
  * Output is deterministic: sources are sorted by their field tuple,
    overrides keys are sorted, snapshots are ordered adm0..adm2 then year.
    No timestamps, local paths or machine names are written.

Usage (run isolated, temp directory on the same volume as the output):
  python -I -X utf8 -u build_feature_provenance.py \
    --data-root <published/data> \
    --raw-index-root <repo>/assets/data/raw-geometry \
    --out-root <repo>/assets/data/feature-provenance \
    --temp-dir <writable/temp> [--isos ABW,BRA,MDA] [--validate-only] [--verify]

`--validate-only` re-reads every original parquet non-geometry column and
checks all 433,925 ADM0-ADM2 rows against the published JSON (and re-checks
CRC, row groups and identity).  `--verify` runs the same check after building.
"""
from __future__ import annotations

import argparse
import collections
import errno
import gc
import io
import json
import os
import shutil
import struct
import sys
import tempfile
import time
import zipfile
from pathlib import Path

# Keep the process bounded and single-threaded in this shared workstation session.
for _k in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS",
           "NUMEXPR_NUM_THREADS", "ARROW_NUM_THREADS"):
    os.environ.setdefault(_k, "1")
os.environ.setdefault("GDAL_CACHEMAX", "256")

import pyarrow as pa
import pyarrow.parquet as pq

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_RAW_INDEX_ROOT = REPO_ROOT / "assets" / "data" / "raw-geometry"
DEFAULT_OUT_ROOT = REPO_ROOT / "assets" / "data" / "feature-provenance"

LEVELS = ("adm0", "adm1", "adm2")
LEVEL_LABEL = {"adm0": "ADM0", "adm1": "ADM1", "adm2": "ADM2"}
PROVENANCE_FIELDS = (
    "geom_origin",
    "date_precision",
    "src_id",
    "src_name",
    "src_url",
    "src_license",
    "src_vintage",
    "src_type",
    "conf_grade",
    "conf_note",
)
BASE_FIELDS = ("snapshot_year", "iso3", "level", "unit_id")
READ_COLUMNS = BASE_FIELDS + PROVENANCE_FIELDS
MAX_FILE_BYTES = 25 * 1024 * 1024
BATCH_ROWS = 4096


def log(*args):
    print(time.strftime("%H:%M:%S"), *args, flush=True)


def rss_mib():
    try:
        import psutil
        return psutil.Process(os.getpid()).memory_info().rss / (1024 * 1024)
    except Exception:
        return -1.0


class IdentityError(RuntimeError):
    """Raised when source identity/CRC/row-group evidence disagrees."""


def _require(cond, msg):
    if not cond:
        raise IdentityError(msg)


def _as_int(value, what, minimum=None):
    _require(isinstance(value, int) and not isinstance(value, bool), f"{what} is not an integer: {value!r}")
    if minimum is not None:
        _require(value >= minimum, f"{what} < {minimum}: {value!r}")
    return value


def zip_member_data_start(zip_path: Path, info: zipfile.ZipInfo):
    """Return (absolute_data_start, local_header_crc, local_flags).

    Mirrors build_raw_geometry_index.py: a STORED member payload starts right
    after the local header and must begin with the parquet magic PAR1.
    """
    with open(zip_path, "rb") as fh:
        fh.seek(info.header_offset)
        hdr = fh.read(30)
        if len(hdr) != 30:
            raise IdentityError(f"short local header in {zip_path} for {info.filename}")
        (sig, _ver, flags, method, _mt, _md, crc, csize, usize,
         nlen, elen) = struct.unpack("<IHHHHHIIIHH", hdr)
        if sig != 0x04034B50:
            raise IdentityError(f"bad local header signature {sig:#x} in {zip_path}")
        if method != zipfile.ZIP_STORED:
            raise IdentityError(f"member {info.filename} is not STORED (method={method})")
        start = info.header_offset + 30 + nlen + elen
        fh.seek(start)
        if fh.read(4) != b"PAR1":
            raise IdentityError(f"member {info.filename} at {start} is not parquet")
        return start, int(crc) & 0xFFFFFFFF, int(flags), int(csize), int(usize)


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


def load_json_file(path: Path):
    with open(path, "rb") as fh:
        return json.loads(fh.read().decode("utf-8"))


def load_raw_index(raw_index_root: Path):
    index_path = raw_index_root / "v1" / "index.json"
    _require(index_path.is_file(), f"raw-geometry index missing: {index_path}")
    doc = load_json_file(index_path)
    _require(isinstance(doc, dict), "raw-geometry index is not an object")
    _require(doc.get("v") == 1, f"unsupported raw-geometry index v: {doc.get('v')!r}")
    _require(doc.get("scope") == "country_native", "raw-geometry index scope mismatch")
    countries = doc.get("countries")
    _require(isinstance(countries, dict) and countries, "raw-geometry index has no countries")
    return doc


def load_shard(raw_index_root: Path, rel_path: str, iso3: str, level: str, year: int):
    """Load and validate one raw-geometry shard; return its identity metadata."""
    _require(isinstance(rel_path, str) and rel_path, f"{iso3} {level}/{year}: bad shard path")
    root = (raw_index_root / "v1").resolve()
    path = (root / rel_path).resolve()
    try:
        path.relative_to(root)
    except ValueError:
        raise IdentityError(f"{iso3} {level}/{year}: shard path escapes raw index: {rel_path}")
    _require(path.is_file(), f"{iso3} {level}/{year}: shard missing: {path}")
    doc = load_json_file(path)
    _require(isinstance(doc, dict), f"{iso3} {level}/{year}: shard not an object")
    _require(doc.get("v") == 1, f"{iso3} {level}/{year}: shard v={doc.get('v')!r}")
    _require(doc.get("scope") == "country_native", f"{iso3} {level}/{year}: scope mismatch")
    _require(doc.get("iso3") == iso3, f"{iso3} {level}/{year}: shard iso3={doc.get('iso3')!r}")
    _require(doc.get("level") == level, f"{iso3} {level}/{year}: shard level={doc.get('level')!r}")
    _require(int(doc.get("year", -1)) == int(year), f"{iso3} {level}/{year}: shard year={doc.get('year')!r}")
    _require(int(doc.get("snapshotYear", -1)) == int(year),
             f"{iso3} {level}/{year}: shard snapshotYear={doc.get('snapshotYear')!r}")
    member = doc.get("parquetMember")
    _require(isinstance(member, str) and member, f"{iso3} {level}/{year}: bad parquetMember")
    member_crc = _as_int(doc.get("memberCrc"), f"{iso3} {level}/{year} memberCrc", 0)
    parquet_start = _as_int(doc.get("parquetStart"), f"{iso3} {level}/{year} parquetStart", 0)
    parquet_length = _as_int(doc.get("parquetLength"), f"{iso3} {level}/{year} parquetLength", 1)
    groups = doc.get("groups")
    units = doc.get("units")
    _require(isinstance(groups, list) and groups, f"{iso3} {level}/{year}: groups missing")
    _require(isinstance(units, list) and units, f"{iso3} {level}/{year}: units missing")
    group_rgi = []
    group_rows = []
    seen_rgi = set()
    for gi, grp in enumerate(groups):
        _require(isinstance(grp, dict), f"{iso3} {level}/{year}: group {gi} not object")
        rgi = _as_int(grp.get("rowGroup"), f"{iso3} {level}/{year} group {gi} rowGroup", 0)
        nvals = _as_int(grp.get("numValues"), f"{iso3} {level}/{year} group {gi} numValues", 1)
        _require(rgi not in seen_rgi, f"{iso3} {level}/{year}: duplicate rowGroup {rgi} in groups")
        seen_rgi.add(rgi)
        group_rgi.append(rgi)
        group_rows.append(nvals)
    positions = {}       # (rgi << 32) | r  -> unit_id
    unit_ids = set()
    for ui, unit in enumerate(units):
        _require(isinstance(unit, dict), f"{iso3} {level}/{year}: unit {ui} not object")
        uid = unit.get("unit_id")
        _require(isinstance(uid, str) and uid, f"{iso3} {level}/{year}: unit {ui} bad unit_id")
        _require(unit.get("iso3") == iso3, f"{iso3} {level}/{year}: unit {uid} iso3={unit.get('iso3')!r}")
        _require(uid not in unit_ids, f"{iso3} {level}/{year}: duplicate unit_id in shard: {uid}")
        unit_ids.add(uid)
        g = _as_int(unit.get("g"), f"{iso3} {level}/{year}: unit {uid} g", 0)
        r = _as_int(unit.get("r"), f"{iso3} {level}/{year}: unit {uid} r", 0)
        _require(g < len(groups), f"{iso3} {level}/{year}: unit {uid} g={g} out of range")
        _require(r < group_rows[g], f"{iso3} {level}/{year}: unit {uid} r={r} >= row group rows {group_rows[g]}")
        poskey = (group_rgi[g] << 32) | r
        _require(poskey not in positions, f"{iso3} {level}/{year}: duplicate position for unit {uid}")
        positions[poskey] = uid
    return {
        "level": level,
        "year": int(year),
        "member": member,
        "memberCrc": member_crc,
        "parquetStart": parquet_start,
        "parquetLength": parquet_length,
        "positions": positions,
        "unit_ids": unit_ids,
        "group_checks": [(group_rgi[g], group_rows[g]) for g in range(len(groups))],
        "path": str(path),
    }


def _source_tuple_from_row(cols, i):
    vals = []
    for f in PROVENANCE_FIELDS:
        v = cols[f][i]
        _require(v is None or isinstance(v, str),
                 f"provenance field {f} row {i} has non-string value {type(v).__name__}")
        vals.append(v)
    return tuple(vals)


def source_sort_key(tup):
    return tuple((0, "") if v is None else (1, v) for v in tup)


def scan_country(iso3: str, country_entry: dict, data_root: Path, raw_index_root: Path,
                 mode: str, expected_doc=None):
    """Stream one country's ADM0-ADM2 originals and validate/match every row.

    mode='build' aggregates sources per snapshot and returns a document.
    mode='verify' compares every row against expected_doc and returns stats.
    """
    levels = country_entry.get("levels")
    _require(isinstance(levels, dict) and levels, f"{iso3}: no levels in raw index")
    shards_by_member = {}
    snapshot_meta = {}
    for level in LEVELS:
        linfo = levels.get(level)
        if not linfo:
            continue
        files = linfo.get("files")
        _require(isinstance(files, dict) and files, f"{iso3} {level}: files missing in index")
        level_sum = 0
        for year_str, rel_path in files.items():
            try:
                year = int(year_str)
            except Exception:
                raise IdentityError(f"{iso3} {level}: bad index year {year_str!r}")
            shard = load_shard(raw_index_root, rel_path, iso3, level, year)
            level_sum += len(shard["positions"])
            snap_key = f"{level}/{year}"
            _require(snap_key not in snapshot_meta, f"{iso3}: duplicate snapshot {snap_key}")
            snapshot_meta[snap_key] = shard
            m = shard["member"]
            rec = shards_by_member.setdefault(m, []).append(shard)
        _require(level_sum == int(linfo.get("units", -1)),
                 f"{iso3} {level}: shard units sum {level_sum} != index units {linfo.get('units')!r}")

    # Validate expected JSON document shape before touching originals in verify mode.
    expected_snapshots = {}
    if mode == "verify":
        _require(isinstance(expected_doc, dict), f"{iso3}: output document missing/not object")
        _require(set(expected_doc.keys()) == {"v", "iso3", "scope", "sources", "snapshots"},
                 f"{iso3}: unexpected top-level keys {sorted(expected_doc.keys())}")
        _require(expected_doc.get("v") == 1, f"{iso3}: v != 1")
        _require(expected_doc.get("iso3") == iso3, f"{iso3}: iso3 mismatch")
        _require(expected_doc.get("scope") == "country_native", f"{iso3}: scope mismatch")
        sources = expected_doc.get("sources")
        _require(isinstance(sources, list) and sources, f"{iso3}: sources missing/empty")
        source_tuples = []
        seen_source_tuples = set()
        for si, src in enumerate(sources):
            _require(isinstance(src, dict) and set(src.keys()) == set(PROVENANCE_FIELDS),
                     f"{iso3}: source {si} fields mismatch {sorted(src.keys()) if isinstance(src, dict) else type(src)}")
            tup = []
            for f in PROVENANCE_FIELDS:
                v = src[f]
                _require(v is None or isinstance(v, str), f"{iso3}: source {si} {f} bad type")
                tup.append(v)
            tup = tuple(tup)
            _require(tup not in seen_source_tuples, f"{iso3}: duplicate source {si}")
            seen_source_tuples.add(tup)
            source_tuples.append(tup)
        out_snaps = expected_doc.get("snapshots")
        _require(isinstance(out_snaps, dict), f"{iso3}: snapshots missing")
        _require(set(out_snaps.keys()) == set(snapshot_meta.keys()),
                 f"{iso3}: snapshot keys mismatch output={sorted(out_snaps.keys())} index={sorted(snapshot_meta.keys())}")
        for snap_key, sdoc in out_snaps.items():
            _require(isinstance(sdoc, dict) and set(sdoc.keys()) == {"default", "overrides", "units", "memberCrc"},
                     f"{iso3} {snap_key}: snapshot fields mismatch")
            default = _as_int(sdoc.get("default"), f"{iso3} {snap_key} default", 0)
            _require(default < len(sources), f"{iso3} {snap_key}: default out of range")
            units = _as_int(sdoc.get("units"), f"{iso3} {snap_key} units", 1)
            crc = _as_int(sdoc.get("memberCrc"), f"{iso3} {snap_key} memberCrc", 0)
            overrides = sdoc.get("overrides")
            _require(isinstance(overrides, dict), f"{iso3} {snap_key}: overrides not object")
            shard = snapshot_meta[snap_key]
            _require(crc == shard["memberCrc"],
                     f"{iso3} {snap_key}: output memberCrc {crc} != raw index {shard['memberCrc']}")
            _require(units == len(shard["unit_ids"]),
                     f"{iso3} {snap_key}: output units {units} != raw index {len(shard['unit_ids'])}")
            for uid, idx in overrides.items():
                _require(isinstance(uid, str) and uid in shard["unit_ids"],
                         f"{iso3} {snap_key}: override uid not a real snapshot unit: {uid!r}")
                idx = _as_int(idx, f"{iso3} {snap_key} override {uid}", 0)
                _require(idx < len(sources), f"{iso3} {snap_key}: override {uid} index out of range")
                _require(idx != default, f"{iso3} {snap_key}: override {uid} points at default")
            expected_snapshots[snap_key] = {
                "default": default,
                "overrides": dict(overrides),
                "source_tuples": source_tuples,
                "units": units,
                "memberCrc": crc,
                "shard": shard,
            }

    # Expected positions per (level, year), merged by member.
    tmp_sources = []
    key_to_sid = {}
    snapshot_aggs = {}
    rows_verified = 0
    source_country = data_root / "countries" / f"{iso3}.zip"
    _require(source_country.is_file(), f"{iso3}: source ZIP missing: {source_country}")

    # Raw-geometry v1 is the target snapshot scope (ADM0/ADM1 all indexed years,
    # ADM2 2025 only); a ZIP may legitimately contain unindexed older ADM2
    # snapshots, which are outside the 433,925-row feature-provenance contract.
    for member in sorted(shards_by_member):
        shards = shards_by_member[member]
        shard_by_snap = {}
        crc0 = shards[0]["memberCrc"]
        start0 = shards[0]["parquetStart"]
        length0 = shards[0]["parquetLength"]
        for sh in shards:
            _require(sh["member"] == member, f"{iso3}: member grouping mismatch")
            _require(sh["memberCrc"] == crc0,
                     f"{iso3} {member}: memberCrc differs across shards")
            _require(sh["parquetStart"] == start0 and sh["parquetLength"] == length0,
                     f"{iso3} {member}: parquetStart/Length differs across shards")
            snap_key = f"{sh['level']}/{sh['year']}"
            _require(snap_key not in shard_by_snap, f"{iso3}: duplicate snapshot shard {snap_key}")
            shard_by_snap[snap_key] = sh

        with zipfile.ZipFile(source_country, "r") as zf:
            try:
                info = zf.getinfo(member)
            except KeyError:
                raise IdentityError(f"{iso3}: ZIP member missing: {member}")
            _require(info.compress_type == zipfile.ZIP_STORED,
                     f"{iso3} {member}: not STORED (method={info.compress_type})")
            _require(int(info.CRC) & 0xFFFFFFFF == crc0,
                     f"{iso3} {member}: ZIP central CRC {int(info.CRC) & 0xFFFFFFFF} != raw index {crc0}")
            _require(int(info.file_size) == length0,
                     f"{iso3} {member}: ZIP member length {info.file_size} != raw index {length0}")
            start_actual, local_crc, local_flags, local_csize, local_usize = zip_member_data_start(source_country, info)
            if not (local_flags & 0x08):
                _require(local_crc == crc0,
                         f"{iso3} {member}: ZIP local CRC {local_crc} != raw index {crc0}")
                # ZIP64 uses 0xFFFFFFFF placeholders in the classic local header;
                # the central directory (checked above) carries the real sizes.
                if local_csize != 0xFFFFFFFF and local_usize != 0xFFFFFFFF:
                    _require(local_csize == length0 and local_usize == length0,
                             f"{iso3} {member}: ZIP local sizes {local_csize}/{local_usize} != {length0}")
            _require(start_actual == start0,
                     f"{iso3} {member}: parquetStart {start_actual} != raw index {start0}")

        # Verify parquet footer magic at the end of the bounded member.
        with open(source_country, "rb") as fh:
            fh.seek(start0 + length0 - 4)
            _require(fh.read(4) == b"PAR1", f"{iso3} {member}: parquet trailing magic missing")

        reader = None
        try:
            reader = BoundedSliceReader(source_country, start0, length0)
            pf = pq.ParquetFile(reader, pre_buffer=False, memory_map=False)
            md = pf.metadata
            names = pf.schema_arrow.names
            for col in READ_COLUMNS + ("geometry",):
                _require(col in names, f"{iso3} {member}: parquet column missing: {col}")
            # Ensure string columns really are string-ish (or null-capable) before reading.
            for col in READ_COLUMNS:
                _require(col in names, f"{iso3} {member}: missing column {col}")
            n_rgs = md.num_row_groups
            rg_rows = [int(md.row_group(i).num_rows) for i in range(n_rgs)]
            prefix = [0]
            for n in rg_rows:
                prefix.append(prefix[-1] + n)
            _require(prefix[-1] == int(md.num_rows), f"{iso3} {member}: row-group total != num_rows")

            # Validate all row-group identities from every shard against metadata.
            for sh in shards:
                for rgi, nvals in sh["group_checks"]:
                    _require(0 <= rgi < n_rgs,
                             f"{iso3} {sh['level']}/{sh['year']}: rowGroup {rgi} out of range")
                    _require(rg_rows[rgi] == nvals,
                             f"{iso3} {sh['level']}/{sh['year']}: rowGroup {rgi} rows {rg_rows[rgi]} != shard {nvals}")

            # Merge expected positions across all target years for this member.
            expected_by_year = {}
            total_expected = 0
            for sh in shards:
                yr = sh["year"]
                _require(yr not in expected_by_year, f"{iso3}: duplicate year shard {yr}")
                expected_by_year[yr] = dict(sh["positions"])
                total_expected += len(expected_by_year[yr])
            _require(total_expected == int(md.num_rows),
                     f"{iso3} {member}: shard units {total_expected} != parquet rows {md.num_rows}")

            catalog = {c: pf.schema_arrow.field(c).type for c in READ_COLUMNS}
            for col in READ_COLUMNS:
                t = catalog[col]
                if col == "snapshot_year":
                    _require(pa.types.is_integer(t) or pa.types.is_string(t) or pa.types.is_large_string(t),
                             f"{iso3} {member}: {col} unsupported type: {t}")
                else:
                    _require(pa.types.is_string(t) or pa.types.is_large_string(t),
                             f"{iso3} {member}: {col} not string type: {t}")

            row_cursor = 0
            rg_ptr = 0
            seen_snapshot_rows = collections.Counter()
            for batch in pf.iter_batches(batch_size=BATCH_ROWS, columns=READ_COLUMNS, use_threads=False):
                n = batch.num_rows
                if n == 0:
                    continue
                cols = {c: batch.column(c).to_pylist() for c in READ_COLUMNS}
                sy = cols["snapshot_year"]
                i_iso = cols["iso3"]
                i_lvl = cols["level"]
                i_uid = cols["unit_id"]
                for i in range(n):
                    gidx = row_cursor + i
                    while rg_ptr + 1 < len(prefix) and gidx >= prefix[rg_ptr + 1]:
                        rg_ptr += 1
                    rgi = rg_ptr
                    r = gidx - prefix[rgi]
                    yr_raw = sy[i]
                    _require(yr_raw is not None and not isinstance(yr_raw, bool),
                             f"{iso3} {member}: row {gidx} snapshot_year null/bad")
                    if isinstance(yr_raw, str):
                        s = yr_raw.strip()
                        _require(s.isdigit(), f"{iso3} {member}: row {gidx} snapshot_year={yr_raw!r} not numeric")
                        yr = int(s)
                    elif isinstance(yr_raw, int):
                        yr = int(yr_raw)
                    else:
                        raise IdentityError(f"{iso3} {member}: row {gidx} bad snapshot_year type {type(yr_raw).__name__}")
                    _require(i_iso[i] == iso3,
                             f"{iso3} {member}: row {gidx} iso3={i_iso[i]!r} (expected {iso3})")
                    level_expected = member[len(iso3) + 1:].split("_")[0] if member.startswith(iso3 + "_") else None
                    _require(level_expected in LEVELS, f"{iso3} {member}: cannot parse level from member name")
                    _require(isinstance(i_lvl[i], str) and i_lvl[i].upper() == LEVEL_LABEL[level_expected],
                             f"{iso3} {member}: row {gidx} level={i_lvl[i]!r} != {LEVEL_LABEL[level_expected]}")
                    uid = i_uid[i]
                    _require(isinstance(uid, str) and uid,
                             f"{iso3} {member}: row {gidx} bad unit_id {uid!r}")
                    exp_year = expected_by_year.get(yr)
                    _require(exp_year is not None,
                             f"{iso3} {member}: row {gidx} year {yr} has no raw-index shard")
                    poskey = (rgi << 32) | r
                    exp_uid = exp_year.pop(poskey, None)
                    _require(exp_uid is not None,
                             f"{iso3} {member}: row {gidx} (rg {rgi}, r {r}) not in raw-index shard {yr}")
                    _require(exp_uid == uid,
                             f"{iso3} {member}: identity mismatch at rg {rgi} r {r} year {yr}: "
                             f"parquet unit_id={uid!r} raw-index={exp_uid!r}")
                    tup = _source_tuple_from_row(cols, i)
                    snap_key = f"{level_expected}/{yr}"
                    if mode == "build":
                        sid = key_to_sid.get(tup)
                        if sid is None:
                            sid = len(tmp_sources)
                            key_to_sid[tup] = sid
                            tmp_sources.append(tup)
                        agg = snapshot_aggs.get(snap_key)
                        if agg is None:
                            agg = {
                                "counts": collections.Counter(),
                                "uids_by_sid": collections.defaultdict(list),
                                "memberCrc": shard_by_snap[snap_key]["memberCrc"],
                                "source_tuples": None,
                            }
                            snapshot_aggs[snap_key] = agg
                        agg["counts"][sid] += 1
                        agg["uids_by_sid"][sid].append(uid)
                    else:
                        exp_snap = expected_snapshots[snap_key]
                        exp_idx = exp_snap["overrides"].get(uid, exp_snap["default"])
                        exp_tup = exp_snap["source_tuples"][exp_idx]
                        _require(tup == exp_tup,
                                 f"{iso3} {snap_key}: provenance mismatch for unit {uid}: "
                                 f"parquet={tup!r} output_source[{exp_idx}]={exp_tup!r}")
                    seen_snapshot_rows[snap_key] += 1
                row_cursor += n
                del cols, batch
                if row_cursor % (BATCH_ROWS * 16) == 0:
                    try:
                        pa.default_memory_pool().release_unused()
                    except Exception:
                        pass

            _require(row_cursor == int(md.num_rows),
                     f"{iso3} {member}: read {row_cursor} rows != parquet num_rows {md.num_rows}")
            for yr, left in expected_by_year.items():
                _require(not left, f"{iso3} {member} year {yr}: {len(left)} raw-index units not matched in parquet")
            rows_verified += row_cursor

            if mode == "build":
                # Per-snapshot unit count and CRC consistency.
                for snap_key in shard_by_snap:
                    sh = shard_by_snap[snap_key]
                    skey = f"{sh['level']}/{sh['year']}"
                    agg = snapshot_aggs.get(skey)
                    _require(agg is not None, f"{iso3} {skey}: no rows aggregated")
                    got_units = sum(agg["counts"].values())
                    _require(got_units == len(sh["unit_ids"]),
                             f"{iso3} {skey}: aggregated units {got_units} != shard units {len(sh['unit_ids'])}")
                    _require(seen_snapshot_rows[skey] == got_units,
                             f"{iso3} {skey}: seen rows mismatch")
                    _require(agg["memberCrc"] == sh["memberCrc"],
                             f"{iso3} {skey}: aggregation CRC mismatch")
            else:
                for snap_key, sh in shard_by_snap.items():
                    _require(seen_snapshot_rows[snap_key] == len(sh["unit_ids"]),
                             f"{iso3} {snap_key}: verified rows {seen_snapshot_rows[snap_key]} != {len(sh['unit_ids'])}")
            del pf, md
        finally:
            if reader is not None:
                reader.close()
            gc.collect()
            try:
                pa.default_memory_pool().release_unused()
            except Exception:
                pass

    if mode == "verify":
        _require(rows_verified == sum(len(s["unit_ids"]) for s in snapshot_meta.values()),
                 f"{iso3}: verified row total mismatch")
        return {
            "iso3": iso3,
            "rows": rows_verified,
            "snapshots": len(snapshot_meta),
            "sources": len(expected_doc["sources"]),
            "overrides": sum(len(v["overrides"]) for v in expected_snapshots.values()),
        }

    # Build deterministic document.
    ordered_tuples = sorted(tmp_sources, key=source_sort_key)
    _require(len(set(ordered_tuples)) == len(ordered_tuples), f"{iso3}: duplicate source tuples")
    old_to_new = {key_to_sid[t]: i for i, t in enumerate(ordered_tuples)}
    sources_out = []
    for t in ordered_tuples:
        src = {}
        for f, v in zip(PROVENANCE_FIELDS, t):
            src[f] = v
        sources_out.append(src)

    snapshots_out = {}
    total_units = 0
    total_overrides = 0
    for level in LEVELS:
        if not levels.get(level):
            continue
        years = sorted(int(y) for y in levels[level]["files"].keys())
        for yr in years:
            snap_key = f"{level}/{yr}"
            _require(snap_key in snapshot_aggs, f"{iso3}: snapshot aggregation missing: {snap_key}")
            agg = snapshot_aggs[snap_key]
            sh = snapshot_meta[snap_key]
            counts = {old_to_new[sid]: n for sid, n in agg["counts"].items()}
            default_idx = min(counts.keys(), key=lambda idx: (-counts[idx], idx))
            overrides = {}
            for sid, uids in agg["uids_by_sid"].items():
                new_idx = old_to_new[sid]
                if new_idx == default_idx:
                    continue
                for uid in uids:
                    overrides[uid] = new_idx
            units = sum(counts.values())
            _require(units == len(sh["unit_ids"]),
                     f"{iso3} {snap_key}: final units {units} != shard {len(sh['unit_ids'])}")
            _require(units == counts[default_idx] + len(overrides),
                     f"{iso3} {snap_key}: default/override accounting mismatch")
            _require(sh["memberCrc"] == agg["memberCrc"],
                     f"{iso3} {snap_key}: final CRC mismatch")
            overrides_sorted = {k: overrides[k] for k in sorted(overrides)}
            snapshots_out[snap_key] = {
                "default": int(default_idx),
                "overrides": overrides_sorted,
                "units": int(units),
                "memberCrc": int(sh["memberCrc"]),
            }
            total_units += units
            total_overrides += len(overrides)

    snap_order = {}
    for k in snapshots_out:
        lvl, ys = k.split("/")
        snap_order[k] = (LEVELS.index(lvl), int(ys))
    snapshots_out = {k: snapshots_out[k] for k in sorted(snapshots_out, key=lambda x: snap_order[x])}

    doc = {
        "v": 1,
        "iso3": iso3,
        "scope": "country_native",
        "sources": sources_out,
        "snapshots": snapshots_out,
    }
    return doc, {
        "iso3": iso3,
        "rows": rows_verified,
        "snapshots": len(snapshots_out),
        "sources": len(sources_out),
        "overrides": total_overrides,
    }


def serialize_doc_checked(doc, iso3):
    data = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(data) >= MAX_FILE_BYTES:
        raise IdentityError(f"{iso3}: output {len(data)} bytes >= 25 MiB limit")
    return data


def ensure_write_path(path: Path, data_root: Path, raw_index_root: Path):
    resolved = path.resolve()
    for protected in (data_root.resolve(), raw_index_root.resolve()):
        try:
            resolved.relative_to(protected)
        except ValueError:
            continue
        raise IdentityError(f"refusing to write inside read-only input tree: {resolved}")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, required=True,
                        help="published data root containing countries/<ISO3>.zip")
    parser.add_argument("--raw-index-root", type=Path, default=DEFAULT_RAW_INDEX_ROOT,
                        help="raw-geometry root containing v1/index.json")
    parser.add_argument("--out-root", type=Path, default=DEFAULT_OUT_ROOT,
                        help="feature-provenance root; writes v1/<ISO3>.json")
    parser.add_argument("--temp-dir", type=Path, required=True,
                        help="writable temp directory for atomic staging")
    parser.add_argument("--isos", default="",
                        help="optional comma-separated ISO3 subset (default: all)")
    parser.add_argument("--validate-only", action="store_true",
                        help="deep-verify existing outputs against originals")
    parser.add_argument("--verify", action="store_true",
                        help="deep-verify immediately after building")
    args = parser.parse_args(argv)

    data_root = args.data_root.expanduser().resolve()
    raw_index_root = args.raw_index_root.expanduser().resolve()
    out_root = args.out_root.expanduser().resolve()
    temp_dir = args.temp_dir.expanduser().resolve()
    out_v1 = out_root / "v1"

    _require(data_root.is_dir(), f"data root not found: {data_root}")
    _require((data_root / "countries").is_dir(), f"countries dir not found under {data_root}")
    _require(temp_dir.exists() or temp_dir.parent.exists(),
             f"temp dir parent does not exist: {temp_dir}")
    temp_dir.mkdir(parents=True, exist_ok=True)
    try:
        ensure_write_path(out_v1, data_root, raw_index_root)
    except IdentityError:
        raise

    raw_index = load_raw_index(raw_index_root)
    countries = raw_index["countries"]
    all_isos = sorted(countries.keys())
    if args.isos.strip():
        selected = []
        for tok in args.isos.split(","):
            iso = tok.strip().upper()
            if not iso:
                continue
            _require(iso in countries, f"ISO3 not in raw index: {iso}")
            if iso not in selected:
                selected.append(iso)
        isos = sorted(selected)
    else:
        isos = all_isos

    # If running all countries, verify the country ZIP set and raw-index set agree.
    if not args.isos.strip():
        zip_isos = sorted(p.stem for p in (data_root / "countries").glob("*.zip") if p.is_file())
        _require(zip_isos == all_isos,
                 f"country ZIP set ({len(zip_isos)}) != raw-index countries ({len(all_isos)})")
        _require(len(all_isos) == 244, f"expected 244 raw-index countries, found {len(all_isos)}")

    t0 = time.time()
    if args.validate_only:
        if not args.isos.strip():
            files = sorted(p.name for p in out_v1.glob("*.json")) if out_v1.is_dir() else []
            expected_files = [f"{iso}.json" for iso in all_isos]
            _require(files == expected_files,
                     f"output file set mismatch: found {len(files)} files, expected {len(expected_files)}")
            extras = [p.name for p in out_v1.iterdir() if p.name not in expected_files] if out_v1.is_dir() else []
            _require(not extras, f"unexpected files in output dir: {extras[:8]}")
        total_rows = total_snaps = total_overrides = 0
        for iso in isos:
            path = out_v1 / f"{iso}.json"
            _require(path.is_file(), f"{iso}: output missing: {path}")
            doc = load_json_file(path)
            stats = scan_country(iso, countries[iso], data_root, raw_index_root, "verify", doc)
            total_rows += stats["rows"]
            total_snaps += stats["snapshots"]
            total_overrides += stats["overrides"]
            log("OK", iso, f"rows={stats['rows']} snapshots={stats['snapshots']} "
                f"sources={stats['sources']} overrides={stats['overrides']} rss={rss_mib():.0f}MiB")
        if not args.isos.strip():
            _require(len(isos) == 244, f"expected 244 countries, got {len(isos)}")
            _require(total_rows == 433925, f"expected 433925 rows, verified {total_rows}")
        log("VALIDATE_DONE", f"countries={len(isos)} rows={total_rows} snapshots={total_snaps} "
            f"overrides={total_overrides} elapsed={time.time()-t0:.1f}s")
        return 0

    stage_dir = temp_dir / f"fp-build-{os.getpid()}"
    if stage_dir.exists():
        shutil.rmtree(stage_dir)
    stage_dir.mkdir(parents=True, exist_ok=True)
    staged = []
    total_rows = total_snaps = total_overrides = 0
    try:
        for iso in isos:
            doc, stats = scan_country(iso, countries[iso], data_root, raw_index_root, "build")
            data = serialize_doc_checked(doc, iso)
            staged_path = stage_dir / f"{iso}.json"
            staged_path.write_bytes(data)
            staged.append((iso, staged_path, out_v1 / f"{iso}.json"))
            total_rows += stats["rows"]
            total_snaps += stats["snapshots"]
            total_overrides += stats["overrides"]
            log("BUILT", iso, f"rows={stats['rows']} snapshots={stats['snapshots']} "
                f"sources={stats['sources']} overrides={stats['overrides']} bytes={len(data)} "
                f"rss={rss_mib():.0f}MiB")
        if not args.isos.strip():
            _require(len(isos) == 244, f"expected 244 countries, got {len(isos)}")
            _require(total_rows == 433925, f"expected 433925 rows, built {total_rows}")
            _require(len(staged) == 244, f"expected 244 staged files, got {len(staged)}")
        # Publish only after every selected country validated.
        out_v1.mkdir(parents=True, exist_ok=True)
        for iso, staged_path, target in staged:
            try:
                os.replace(staged_path, target)
            except OSError as exc:
                if exc.errno != errno.EXDEV:
                    raise
                sibling = target.with_name(target.name + f".tmp.{os.getpid()}")
                shutil.copyfile(staged_path, sibling)
                os.replace(sibling, target)
                staged_path.unlink(missing_ok=True)
        log("BUILD_DONE", f"countries={len(isos)} rows={total_rows} snapshots={total_snaps} "
            f"overrides={total_overrides} elapsed={time.time()-t0:.1f}s")
    finally:
        try:
            shutil.rmtree(stage_dir, ignore_errors=True)
        except Exception:
            pass

    if args.verify:
        t1 = time.time()
        verify_rows = 0
        for iso in isos:
            doc = load_json_file(out_v1 / f"{iso}.json")
            st = scan_country(iso, countries[iso], data_root, raw_index_root, "verify", doc)
            verify_rows += st["rows"]
            log("VERIFY_OK", iso, f"rows={st['rows']} snapshots={st['snapshots']} "
                f"sources={st['sources']} overrides={st['overrides']} rss={rss_mib():.0f}MiB")
        if not args.isos.strip():
            _require(verify_rows == 433925, f"expected 433925 verified rows, got {verify_rows}")
        log("VERIFY_DONE", f"countries={len(isos)} rows={verify_rows} elapsed={time.time()-t1:.1f}s")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except IdentityError as exc:
        print(f"ERROR: {exc}", file=sys.stderr, flush=True)
        sys.exit(1)
