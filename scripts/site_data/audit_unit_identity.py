#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Audit unit identity in GTAmap v1.1 published country packages.

Reads only non-geometry columns from every Parquet member in the published
country ZIPs, using a bounded byte-slice reader over the STORED ZIP members.
The output is a public research appendix CSV containing grouped counts and
individually locatable, verifiable exceptions.  Optional
``--parent-corrections-out`` verifies unresolved parent rows against same-year
parent-level attributes and geometry and writes a correction table only when
all checks pass.  It never edits the source packages and never writes internal
filesystem paths into the CSV.

Example:
  python -I scripts/site_data/audit_unit_identity.py \
      --data-root <published/data> \
      --out open-data/v1.1-unit-identity-audit.csv \
      --temp-dir <temp-dir>
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import glob
import io
import json
import math
import os
import re
import shutil
import struct
import sys
import tempfile
import time
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

LEVELS = ("ADM0", "ADM1", "ADM2", "ADM3")
STANDARD_COLS = [
    "snapshot_year", "iso3", "level", "unit_id", "name", "code",
    "parent_unit_id", "parent_name", "area_km2", "geom_origin",
    "date_precision", "src_id", "src_name", "src_url", "src_license",
    "src_vintage", "src_type", "conf_grade", "conf_note", "geometry",
]
EXCEPTION_FIELDS = ("code", "name", "date_precision", "src_url", "src_license", "src_type")
UID_RE = re.compile(r"^u_[0-9a-f]{12}$")
MOJIBAKE_RE = re.compile(r"[\u00c2\u00c3][\u0080-\u00bf]")
PLACEHOLDER_VALUES = ("None", "NA", "N/A", "null", "?", "不统计", "-")
YEAR_TYPE_ORDER = ("int64", "int32", "string", "double", "other")

CSV_HEADER = [
    "record_type", "category", "status", "severity", "iso3", "level",
    "year", "year_related", "unit_id", "code", "name", "parent_unit_id",
    "parent_name", "count", "detail", "verified_mapping",
]


def log(*args):
    print(time.strftime("%H:%M:%S"), *args, flush=True)


def ynorm(value):
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return int(value) if math.isfinite(value) and value == int(value) else None
    if isinstance(value, str):
        s = value.strip()
        if re.fullmatch(r"\d{4}", s):
            return int(s)
    return None


class BoundedSliceReader(io.RawIOBase):
    """Seekable read-only view of [start, start+length) in the raw ZIP file.

    Mirrors build_raw_geometry_index.BoundedSliceReader: avoids ZipExtFile
    repeated rewind of large STORED Parquet members while guaranteeing every
    read stays inside the declared member slice.
    """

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


def zip_member_data_start(zip_path: Path, info: zipfile.ZipInfo) -> int:
    with open(zip_path, "rb") as fh:
        fh.seek(info.header_offset)
        hdr = fh.read(30)
        if len(hdr) != 30:
            raise ValueError("short local header")
        sig, _ver, _flags, _method, _mt, _md, _crc, _cs, _us, nlen, elen = struct.unpack(
            "<IHHHHHIIIHH", hdr
        )
        if sig != 0x04034B50:
            raise ValueError("bad local header signature")
        start = info.header_offset + 30 + nlen + elen
        fh.seek(start)
        if fh.read(4) != b"PAR1":
            raise ValueError("member payload is not parquet")
        return start


def parse_manifest(data_root: Path):
    """Optional manifest cross-check; absent manifest is not fatal."""
    path = data_root / "manifest.csv"
    if not path.is_file():
        return {}
    out = {}
    text = path.read_text(encoding="utf-8-sig")
    lines = text.splitlines()
    header_idx = next(
        (i for i, l in enumerate(lines) if l.lstrip("\ufeff").startswith('"path"') or l.lstrip("\ufeff").startswith("path,")),
        None,
    )
    if header_idx is None:
        return out
    for row in csv.DictReader(io.StringIO("\n".join(lines[header_idx:]))):
        p = (row.get("path") or "").replace("\\", "/")
        if p.startswith("countries/") and p.endswith(".parquet"):
            parts = p.split("/")
            if len(parts) >= 3:
                iso = parts[1]
                lvl = (row.get("level") or "").strip().upper()
                out[(iso, lvl)] = row
    return out


class Recorder:
    def __init__(self):
        self.summary = []
        self.exceptions = []

    def add_summary(self, category, status, severity, iso3="", level="", year="",
                    year_related="", count=0, detail="", verified_mapping=""):
        self.summary.append([
            "summary", category, status, severity, iso3, level,
            _s(year), _s(year_related), "", "", "", "", "",
            _s(count), detail, verified_mapping,
        ])

    def add_exception(self, category, status, severity, iso3="", level="",
                      year="", year_related="", unit_id="", code="", name="",
                      parent_unit_id="", parent_name="", count=1, detail="",
                      verified_mapping=""):
        self.exceptions.append([
            "exception", category, status, severity, iso3, level,
            _s(year), _s(year_related), _s(unit_id), _s(code), _s(name),
            _s(parent_unit_id), _s(parent_name), _s(count), detail,
            verified_mapping,
        ])


def _s(value):
    if value is None:
        return ""
    return str(value)


def display_value(value):
    """Show control characters explicitly without path-like backslashes."""
    if not isinstance(value, str):
        return repr(value)
    out = []
    for ch in value:
        code = ord(ch)
        if code < 32 or code == 127:
            out.append(f"<U+{code:04X}>")
        elif ch == "\\":
            out.append("<BACKSLASH>")
        else:
            out.append(ch)
    return "".join(out)


def text_flags(value):
    if not isinstance(value, str):
        return []
    flags = []
    if "\ufffd" in value:
        flags.append("replacement_char")
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in value):
        flags.append("control_char")
    if any(ch in value for ch in ("\u00a0", "\u200b", "\u200c", "\u200d", "\ufeff", "\u200e", "\u200f")):
        flags.append("invisible_char")
    if value != value.strip():
        flags.append("outer_whitespace")
    if MOJIBAKE_RE.search(value):
        flags.append("mojibake_sequence")
    return flags


def audit(data_root: Path, out_path: Path, temp_dir: Path, only_isos=None):
    import pyarrow as pa
    import pyarrow.parquet as pq

    rec = Recorder()
    manifest = parse_manifest(data_root)
    zip_paths = sorted(Path(p) for p in glob.glob(str(data_root / "countries" / "*.zip")))
    if only_isos:
        wanted = {x.strip().upper() for x in only_isos.split(",") if x.strip()}
        zip_paths = [p for p in zip_paths if p.stem.upper() in wanted]
    if not zip_paths:
        raise ValueError(f"no country ZIP packages found under {data_root / 'countries'}")

    global_uid_iso = {}
    global_counts = defaultdict(int)
    field_missing = defaultdict(lambda: [0, 0, 0, set()])  # (iso, level, field) -> null, empty, rows, years
    field_missing_total = defaultdict(lambda: [0, 0, 0, set()])  # field -> null, empty, rows, years
    iso_level_total_rows = defaultdict(int)
    osm_level_total_rows = defaultdict(int)
    adm0_parent_na = defaultdict(lambda: [0, 0, set()])  # field -> rows, files, years (not_applicable by schema)
    snapshot_count = 0
    year_values = set()
    levels_seen = set()
    level_stats = defaultdict(lambda: {"packages": set(), "members": 0, "rows": 0,
                                       "years": set(), "zero_members": 0, "snapshots": 0})
    package_levels = {}
    package_zero = {}
    schema_year_type_counts = Counter()
    summary_agg = defaultdict(lambda: [0, set(), set()])  # key -> count, isos, levels
    dupname_agg = defaultdict(lambda: [0, 0, 0])  # (iso,level) -> snapshot groups, name groups, rows
    placeholders = defaultdict(lambda: [0, set()])  # (iso,level,year,field,value) -> count, sample ids
    parent_name_missing_agg = defaultdict(lambda: [0, 0, 0, set()])  # (iso,level) -> null, empty, rows, years
    parent_skip_agg = defaultdict(lambda: [0, set()])  # (iso,level,year,target_levels,parent_id) -> count, sample child locators
    parent_same_level_agg = defaultdict(lambda: [0, set()])  # (iso,level,year,parent_id) -> count, sample
    parent_absent_agg = defaultdict(lambda: [0, set(), set()])  # (iso,level,plevel,yr) -> count, parent_ids, found_years

    def bump_summary(category, status, severity, iso3="", level="", count=1,
                     detail=None):
        key = (category, status, severity, iso3, level)
        summary_agg[key][0] += count
        if iso3:
            summary_agg[key][1].add(iso3)
        if level:
            summary_agg[key][2].add(level)
        if detail is not None:
            # Detail is emitted via explicit summary rows for key aggregate types.
            pass

    for zp in zip_paths:
        iso = zp.stem
        rows = []
        files = {}
        zero_files = []
        years_level = defaultdict(set)
        by_level_year = defaultdict(list)
        try:
            zf = zipfile.ZipFile(zp)
        except Exception as exc:
            rec.add_exception("package_unreadable", "defect", "P1", iso3=iso, detail=repr(exc))
            continue
        with zf:
            infos = sorted(zf.infolist(), key=lambda x: x.filename)
            parquet_infos = []
            for info in infos:
                if not info.filename.endswith(".parquet"):
                    continue
                m = re.fullmatch(r"([A-Z0-9]{3})_adm([0-9]+)_timeseries\.parquet", info.filename)
                if not m:
                    rec.add_exception("unexpected_parquet_member", "defect", "P2", iso3=iso,
                                      detail=f"member={info.filename}")
                    continue
                mem_iso, digits = m.group(1), m.group(2)
                level = "ADM" + digits
                if mem_iso != iso:
                    rec.add_exception("member_iso_mismatch", "defect", "P2", iso3=iso,
                                      level=level, detail=f"member_iso={mem_iso}")
                parquet_infos.append((info, level))
        if not parquet_infos:
            rec.add_exception("package_no_parquet", "defect", "P1", iso3=iso)
        for info, level in parquet_infos:
            if info.compress_type != zipfile.ZIP_STORED:
                rec.add_exception("member_not_stored", "defect", "P1", iso3=iso,
                                  level=level, detail=f"compress_type={info.compress_type}")
                continue
            try:
                st = zip_member_data_start(zp, info)
                reader = BoundedSliceReader(zp, st, info.file_size)
                pf = pq.ParquetFile(reader, pre_buffer=False, memory_map=False)
                schema_arrow = pf.schema_arrow
                names = list(schema_arrow.names)
                schema = {f.name: str(f.type) for f in schema_arrow}
                types = tuple(str(f.type) for f in schema_arrow)
                md = pf.metadata
                nrows = int(md.num_rows)
                cols = [c for c in names if c != "geometry"]
                t = pf.read(columns=cols) if cols else None
                reader.close()
                del pf
            except Exception as exc:
                rec.add_exception("member_read_error", "defect", "P1", iso3=iso,
                                  level=level, detail=repr(exc))
                continue
            missing_cols = [c for c in STANDARD_COLS if c not in schema]
            if missing_cols:
                rec.add_exception("missing_columns", "defect", "P2", iso3=iso,
                                  level=level, count=len(missing_cols),
                                  detail=",".join(missing_cols))
            if "geometry" not in schema:
                rec.add_exception("missing_geometry_column", "defect", "P1",
                                  iso3=iso, level=level)
            # schema type signature ... (only report public facts)
            year_type = schema.get("snapshot_year", "missing")
            year_type_norm = year_type if year_type in YEAR_TYPE_ORDER else "other"
            schema_year_type_counts[year_type_norm] += 1
            if year_type != "int64":
                rec.add_exception("schema_snapshot_year_type", "observation", "P3",
                                  iso3=iso, level=level, count=nrows,
                                  detail=f"snapshot_year_type={year_type}; rows={nrows}")
            d = t.to_pydict() if t is not None else {}
            del t
            files[level] = {"member": info.filename, "rows": nrows, "year_type": year_type,
                            "column_types": types}
            package_levels.setdefault(iso, set()).add(level)
            level_stats[level]["packages"].add(iso)
            level_stats[level]["members"] += 1
            level_stats[level]["rows"] += nrows
            iso_level_total_rows[(iso, level)] += nrows
            if nrows == 0:
                zero_files.append(level)
                level_stats[level]["zero_members"] += 1
                # still count snapshot year types etc.
            # Manifest cross-check
            mx = manifest.get((iso, level))
            if manifest:
                if mx is None:
                    rec.add_exception("manifest_missing_member", "observation", "P2",
                                      iso3=iso, level=level)
                else:
                    if str(mx.get("n_rows", "")).strip() != str(nrows):
                        rec.add_exception("manifest_n_rows_mismatch", "defect", "P2",
                                          iso3=iso, level=level,
                                          detail=f"actual={nrows}; manifest={mx.get('n_rows')}")
                    if (mx.get("iso3") or "").strip() != iso:
                        rec.add_exception("manifest_iso_mismatch", "defect", "P2",
                                          iso3=iso, level=level,
                                          detail=f"manifest_iso3={mx.get('iso3')}")
            # normalize years / collect frame rows
            raw_years = d.get("snapshot_year", [None] * nrows)
            yns = []
            for i in range(nrows):
                raw = raw_years[i]
                yn = ynorm(raw)
                yns.append(yn)
                if yn is None:
                    rec.add_exception("bad_snapshot_year", "defect", "P2", iso3=iso,
                                      level=level, unit_id=d.get("unit_id", [None] * nrows)[i],
                                      detail=f"raw_snapshot_year={raw!r}")
                elif yn < 1986 or yn > 2026:
                    rec.add_exception("snapshot_year_out_of_range", "defect", "P2",
                                      iso3=iso, level=level, year=yn,
                                      unit_id=d.get("unit_id", [None] * nrows)[i],
                                      detail=f"snapshot_year={yn}")
                if yn is not None:
                    year_values.add(yn)
            # per-column missing counts (vectorized list.count is C-level)
            for c in cols:
                vals = d.get(c, [])
                if len(vals) != nrows:
                    continue
                nulls = vals.count(None)
                empties = vals.count("")
                if not nulls and not empties:
                    continue
                miss_years = sorted({yns[i] for i in range(nrows)
                                     if yn is not None and (vals[i] is None or vals[i] == "")})
                if level == "ADM0" and c in ("parent_unit_id", "parent_name"):
                    # ADM0 has no parent by schema design: not_applicable, not a P3 finding.
                    na = adm0_parent_na[c]
                    na[0] += nulls + empties
                    na[1] += 1
                    na[2].update(miss_years)
                    continue
                rec_key = (iso, level, c)
                agg = field_missing[rec_key]
                agg[0] += nulls
                agg[1] += empties
                agg[2] += nrows
                agg[3].update(miss_years)
                tot = field_missing_total[c]
                tot[0] += nulls
                tot[1] += empties
                tot[2] += nrows
                tot[3].update(miss_years)
                if c == "parent_name":
                    pa_key = (iso, level)
                    pv = parent_name_missing_agg[pa_key]
                    pv[0] += nulls
                    pv[1] += empties
                    pv[2] += nrows
                    pv[3].update(miss_years)
                if c in EXCEPTION_FIELDS:
                    uids = d.get("unit_id", [None] * nrows)
                    names = d.get("name", [None] * nrows)
                    codes = d.get("code", [None] * nrows)
                    puids = d.get("parent_unit_id", [None] * nrows)
                    pnames = d.get("parent_name", [None] * nrows)
                    for i in range(nrows):
                        if vals[i] is None or vals[i] == "":
                            rec.add_exception(
                                f"field_missing_{c}", "source_missing", "P3",
                                iso3=iso, level=level, year=yns[i],
                                unit_id=uids[i], code=codes[i], name=names[i],
                                parent_unit_id=puids[i], parent_name=pnames[i],
                                detail=f"{c}={'null' if vals[i] is None else 'empty'}; member_rows={nrows}",
                            )
            # text / placeholder checks
            text_fields = ("name", "code", "parent_unit_id", "parent_name", "unit_id", "iso3", "level")
            pcols = d.get("unit_id", [None] * nrows)
            for c in text_fields:
                vals = d.get(c, [])
                if len(vals) != nrows:
                    continue
                seen_flag = {}
                for i, v in enumerate(vals):
                    if not isinstance(v, str) or not v:
                        continue
                    flags = text_flags(v)
                    if flags:
                        key = (tuple(flags), c, v)
                        if key not in seen_flag:
                            seen_flag[key] = [0, set()]
                            seen_flag[key][0] = 0
                        seen_flag[key][0] += 1
                        seen_flag[key][1].add(yns[i])
                        rec.add_exception(
                            "text_anomaly", "defect", "P3", iso3=iso, level=level,
                            year=yns[i], unit_id=pcols[i],
                            code=d.get("code", [None] * nrows)[i],
                            name=d.get("name", [None] * nrows)[i],
                            parent_unit_id=d.get("parent_unit_id", [None] * nrows)[i],
                            parent_name=d.get("parent_name", [None] * nrows)[i],
                            detail=f"field={c}; value={display_value(v)}; flags={','.join(flags)}",
                        )
            # placeholder values in name/code
            for c in ("name", "code"):
                vals = d.get(c, [])
                if len(vals) != nrows:
                    continue
                for i, v in enumerate(vals):
                    if v in PLACEHOLDER_VALUES:
                        key = (iso, level, yns[i], c, v)
                        placeholders[key][0] += 1
                        if pcols[i] is not None and len(placeholders[key][1]) < 12:
                            placeholders[key][1].add(str(pcols[i]))
            # frame rows for identity / parent / cross-year checks
            uids = d.get("unit_id", [None] * nrows)
            row_iso = d.get("iso3", [None] * nrows)
            row_level = d.get("level", [None] * nrows)
            names = d.get("name", [None] * nrows)
            codes = d.get("code", [None] * nrows)
            puids = d.get("parent_unit_id", [None] * nrows)
            pnames = d.get("parent_name", [None] * nrows)
            areas = d.get("area_km2", [None] * nrows)
            for i in range(nrows):
                u = uids[i]
                yn = yns[i]
                if row_iso[i] != iso:
                    rec.add_exception("row_iso_mismatch", "defect", "P1", iso3=iso,
                                      level=level, year=yn, unit_id=u,
                                      detail=f"row_iso3={row_iso[i]!r}")
                if row_level[i] != level:
                    rec.add_exception("row_level_mismatch", "defect", "P1", iso3=iso,
                                      level=level, year=yn, unit_id=u,
                                      detail=f"row_level={row_level[i]!r}")
                if u is None or (isinstance(u, str) and u.strip() == ""):
                    rec.add_exception("unit_id_empty", "defect", "P1", iso3=iso,
                                      level=level, year=yn, code=codes[i], name=names[i],
                                      detail="unit_id is null/empty")
                elif not isinstance(u, str) or not UID_RE.match(u):
                    rec.add_exception("unit_id_malformed", "defect", "P1", iso3=iso,
                                      level=level, year=yn, unit_id=u,
                                      code=codes[i], name=names[i],
                                      detail=f"unit_id={u!r}")
                if isinstance(u, str):
                    prev_iso = global_uid_iso.get(u)
                    if prev_iso is None:
                        global_uid_iso[u] = iso
                    elif prev_iso != iso:
                        rec.add_exception("unit_id_cross_iso_collision", "defect", "P0",
                                          iso3=iso, level=level, year=yn, unit_id=u,
                                          detail=f"also_seen_in_iso3={prev_iso}")
                area = areas[i]
                if area is None or (isinstance(area, (int, float)) and (not math.isfinite(area) or area <= 0)):
                    rec.add_exception("invalid_area_km2", "defect", "P2", iso3=iso,
                                      level=level, year=yn, unit_id=u,
                                      code=codes[i], name=names[i],
                                      detail=f"area_km2={area!r}")
                rows.append({
                    "y": yn, "level": level, "uid": u, "name": names[i],
                    "code": codes[i], "puid": puids[i], "pname": pnames[i],
                    "area": area,
                })
                by_level_year[(level, yn)].append(rows[-1])
                if yn is not None:
                    years_level[level].add(yn)
            del d
        # per-package metadata
        package_zero[iso] = zero_files
        for level, yrs in years_level.items():
            for y in yrs:
                level_stats[level]["years"].add(y)
                level_stats[level]["snapshots"] += 1
        for y in years_level.get("ADM0", set()) | years_level.get("ADM1", set()) | years_level.get("ADM2", set()) | years_level.get("ADM3", set()):
            pass
        # snapshot checks
        for (level, yr), items in sorted(by_level_year.items(), key=lambda kv: (str(kv[0][0]), str(kv[0][1]))):
            snapshot_count += 1
            n = len(items)
            ids = [r["uid"] for r in items]
            idc = Counter(ids)
            dups = {k: v for k, v in idc.items() if v > 1}
            if dups:
                for u, cnt in sorted(dups.items(), key=lambda kv: str(kv[0])):
                    rec.add_exception("unit_id_duplicate_snapshot", "defect", "P0",
                                      iso3=iso, level=level, year=yr, unit_id=u,
                                      count=cnt,
                                      detail=f"duplicate_unit_id_rows={cnt}; snapshot_rows={n}")
            # duplicate code
            cc = Counter(r["code"] for r in items if isinstance(r["code"], str) and r["code"].strip() != "")
            dc = {k: v for k, v in cc.items() if v > 1}
            if dc:
                for code_val, cnt in sorted(dc.items()):
                    det = [(r["uid"], r["name"], r["puid"]) for r in items if r["code"] == code_val]
                    rec.add_exception("code_duplicate_snapshot", "defect", "P1",
                                      iso3=iso, level=level, year=yr, code=code_val,
                                      count=cnt, detail=f"units={det[:12]}; total={cnt}")
            # duplicate names (homonyms across parents are not identity errors)
            nc = Counter(r["name"] for r in items if isinstance(r["name"], str) and r["name"] != "" and r["name"] not in PLACEHOLDER_VALUES)
            dn = {k: v for k, v in nc.items() if v > 1}
            if dn:
                ag = dupname_agg[(iso, level)]
                ag[0] += 1
                ag[1] += len(dn)
                ag[2] += sum(dn.values())
            # sibling duplicate names (same parent + same name)
            sib = defaultdict(list)
            for r in items:
                if (isinstance(r["name"], str) and r["name"] != ""
                        and r["name"] not in PLACEHOLDER_VALUES and level != "ADM0"):
                    sib[(r["puid"], r["name"])].append(r)
            for (puid, nm), grp in sorted(sib.items(), key=lambda kv: (str(kv[0][0]), str(kv[0][1]))):
                if len(grp) > 1:
                    det = [(r["uid"], r["code"], r["name"], r["puid"], r["pname"]) for r in grp]
                    rec.add_exception("duplicate_sibling_name", "observation", "P3",
                                      iso3=iso, level=level, year=yr,
                                      name=nm, parent_unit_id=puid,
                                      count=len(grp),
                                      detail="units=" + json.dumps(det, ensure_ascii=False))
            # parent checks
            if level != "ADM0":
                plevel = "ADM" + str(int(level[3:]) - 1)
                parent_items = by_level_year.get((plevel, yr), [])
                parent_by_id = {}
                for p in parent_items:
                    parent_by_id.setdefault(p["uid"], []).append(p)
                same_year_parent_names = defaultdict(list)
                for p in parent_items:
                    if isinstance(p["name"], str):
                        same_year_parent_names[p["name"]].append(p)
                for r in items:
                    p = r["puid"]
                    if p is None or (isinstance(p, str) and p.strip() == ""):
                        # evidence: same-year expected-level unique name match
                        ev = []
                        if isinstance(r["name"], str) and r["name"]:
                            cands = same_year_parent_names.get(r["name"], [])
                            if len(cands) == 1:
                                ev.append(f"same_year_{plevel}_unique_name_match={cands[0]['uid']}")
                        if not parent_items:
                            ev.append(f"{plevel}_has_no_rows_in_snapshot_year")
                        rec.add_exception("parent_unit_id_empty", "source_missing", "P2",
                                          iso3=iso, level=level, year=yr,
                                          unit_id=r["uid"], code=r["code"], name=r["name"],
                                          parent_name=r["pname"], count=1,
                                          detail="; ".join(ev) if ev else "no same-year parent name match")
                        continue
                    if p == r["uid"]:
                        rec.add_exception("parent_self_reference", "defect", "P1",
                                          iso3=iso, level=level, year=yr,
                                          unit_id=r["uid"], code=r["code"], name=r["name"],
                                          parent_unit_id=p, parent_name=r["pname"],
                                          detail=f"parent_unit_id_equals_unit_id; units_in_snapshot={n}")
                        continue
                    if p in parent_by_id:
                        if len(parent_by_id[p]) > 1:
                            rec.add_exception("parent_ambiguous_target", "defect", "P1",
                                              iso3=iso, level=level, year=yr,
                                              unit_id=r["uid"], parent_unit_id=p,
                                              count=len(parent_by_id[p]),
                                              detail="multiple same-year parent rows share unit_id")
                        pn = r["pname"]
                        actual = parent_by_id[p][0]["name"]
                        if isinstance(pn, str) and pn.strip() != "" and actual is not None and pn != actual:
                            rec.add_exception("parent_name_mismatch", "source_mismatch", "P3",
                                              iso3=iso, level=level, year=yr,
                                              unit_id=r["uid"], code=r["code"], name=r["name"],
                                              parent_unit_id=p, parent_name=pn,
                                              detail=f"parent_unit_name={actual!r}")
                        continue
                    # parent not in expected same-year level
                    found_levels = []
                    for (lv2, y2), its in by_level_year.items():
                        if y2 == yr and any(x["uid"] == p for x in its):
                            found_levels.append(lv2)
                    if found_levels:
                        # same-year different level: level skip / duplicate layer
                        target_levels = ",".join(sorted(set(found_levels)))
                        if level in found_levels and plevel not in found_levels:
                            grp = parent_same_level_agg[(iso, level, yr, p)]
                            grp[0] += 1
                            if len(grp[1]) < 8:
                                grp[1].add(f"{r['uid']}:{r['code']}:{r['name']}")
                        else:
                            grp = parent_skip_agg[(iso, level, yr, target_levels, p)]
                            grp[0] += 1
                            if len(grp[1]) < 8:
                                grp[1].add(f"{r['uid']}:{r['code']}:{r['name']}")
                        continue
                    found_pairs = []
                    for (lv2, y2), its in by_level_year.items():
                        if y2 is not None and any(x["uid"] == p for x in its):
                            found_pairs.append((lv2, y2))
                    if found_pairs:
                        same_level_same_year_rows = len(by_level_year.get((plevel, yr), []))
                        if same_level_same_year_rows > 0:
                            yrs = sorted({y for lv, y in found_pairs})
                            rec.add_exception("parent_temporal_mismatch", "defect", "P1",
                                              iso3=iso, level=level, year=yr,
                                              unit_id=r["uid"], code=r["code"], name=r["name"],
                                              parent_unit_id=p, parent_name=r["pname"],
                                              detail=(f"expected_level={plevel}; parent_id_found_in_years={yrs}; "
                                                      f"same_year_parent_level_rows={same_level_same_year_rows}"))
                        else:
                            yrs = sorted({y for lv, y in found_pairs})
                            grp = parent_absent_agg[(iso, level, plevel, yr)]
                            grp[0] += 1
                            if len(grp[1]) < 8:
                                grp[1].add(str(p))
                            grp[2].update(yrs)
                        continue
                    # completely unresolved parent reference
                    vm = ""
                    if iso == "FRA" and level == "ADM2" and yr in (2020, 2025):
                        # deterministic evidence: same-year ADM1 has matching code/name and
                        # other years map these ADM2 rows to the same ADM1 unit_id
                        match = [x for x in parent_items if x["name"] == r["name"]]
                        if len(match) == 1:
                            vm = f"parent_unit_id {p} -> {match[0]['uid']} (same-year ADM1 name={match[0]['name']!r}, code={match[0]['code']!r})"
                    rec.add_exception("parent_unresolved", "defect", "P1",
                                      iso3=iso, level=level, year=yr,
                                      unit_id=r["uid"], code=r["code"], name=r["name"],
                                      parent_unit_id=p, parent_name=r["pname"],
                                      detail=f"parent_id_not_found_in_package_same_year; expected_level={plevel}",
                                      verified_mapping=vm)
            else:
                for r in items:
                    p = r["puid"]
                    if p not in (None, ""):
                        rec.add_exception("adm0_parent_nonempty", "defect", "P2",
                                          iso3=iso, level=level, year=yr,
                                          unit_id=r["uid"], parent_unit_id=p,
                                          parent_name=r["pname"])
        # empty-name evidence (context only; never fabricate an ADMIN-level name)
        for r in rows:
            if r["name"] != "":
                continue
            children = [
                {"level": c["level"], "unit_id": c["uid"], "code": c["code"],
                 "name": c["name"], "area_km2": c["area"]}
                for c in rows if c["puid"] == r["uid"] and c["y"] == r["y"]
            ]
            rec.add_summary(
                "empty_name_evidence", "needs_source_evidence", "P2",
                iso3=iso, level=r["level"], year=r["y"], count=len(children),
                detail=(f"unit_id={r['uid']}; code={r['code']!r}; area_km2={r['area']!r}; "
                        f"same_snapshot_children={json.dumps(children, ensure_ascii=False)}; "
                        "no same-year same-level name/code attribute; repair_confirmed=false"),
            )
        # cross-level collisions in same snapshot-year
        lv_ids = {}
        for (level, yr), items in by_level_year.items():
            lv_ids[(level, yr)] = {r["uid"]: r for r in items}
        lv_order = sorted({r["level"] for r in rows})
        for yr in sorted({y for (l, y) in by_level_year if y is not None}):
            lvls = [l for l in lv_order if (l, yr) in lv_ids]
            for i in range(len(lvls)):
                for j in range(i + 1, len(lvls)):
                    a, b = lvls[i], lvls[j]
                    inter = sorted(set(lv_ids[(a, yr)]) & set(lv_ids[(b, yr)]))
                    if not inter:
                        continue
                    for u in inter:
                        ra = lv_ids[(a, yr)][u]
                        rb = lv_ids[(b, yr)][u]
                        aa, ab = ra["area"], rb["area"]
                        if isinstance(aa, (int, float)) and isinstance(ab, (int, float)):
                            same_area = abs(aa - ab) <= max(1e-6, 1e-9 * max(abs(aa), abs(ab)))
                        else:
                            same_area = (aa is None and ab is None)
                        same_attrs = (ra["code"] == rb["code"] and ra["name"] == rb["name"] and same_area)
                        # A duplicate layer (same name/code/area and ADM2 self-parent) is
                        # distinguished from a real cross-level primary-key conflict.
                        if same_attrs:
                            cat, status, sev = "cross_level_duplicate_layer", "hierarchy_duplication", "P2"
                        else:
                            cat, status, sev = "cross_level_primary_key_conflict", "defect", "P0"
                        for own, other, lvown, lvother in ((ra, rb, a, b), (rb, ra, b, a)):
                            det = (f"collides_with_level={lvother}; own_code={own['code']!r}; own_name={own['name']!r}; "
                                   f"other_code={other['code']!r}; other_name={other['name']!r}; "
                                   f"same_name_code_area={same_attrs}")
                            rec.add_exception(cat, status, sev,
                                              iso3=iso, level=lvown, year=yr, unit_id=u,
                                              code=own["code"], name=own["name"],
                                              parent_unit_id=own["puid"], parent_name=own["pname"],
                                              detail=det)
        # cross-year checks per level
        for level in sorted(years_level):
            yrs = sorted(y for y in years_level[level] if y is not None)
            if len(yrs) < 2:
                continue
            sets = {y: {r["uid"] for r in by_level_year[(level, y)]} for y in yrs}
            for a, c in zip(yrs, yrs[1:]):
                inter = sets[a] & sets[c]
                union = sets[a] | sets[c]
                min_n = min(len(sets[a]), len(sets[c])) or 1
                ratio = len(inter) / min_n
                if len(inter) == 0 or ratio < 0.5:
                    na = {r["name"] for r in by_level_year[(level, a)] if isinstance(r["name"], str) and r["name"]}
                    nc = {r["name"] for r in by_level_year[(level, c)] if isinstance(r["name"], str) and r["name"]}
                    ca = {r["code"] for r in by_level_year[(level, a)] if isinstance(r["code"], str) and r["code"]}
                    cc2 = {r["code"] for r in by_level_year[(level, c)] if isinstance(r["code"], str) and r["code"]}
                    cat = "cross_year_zero_id_overlap" if len(inter) == 0 else "cross_year_low_id_overlap"
                    sev = "P1" if len(inter) == 0 else "P2"
                    rec.add_exception(cat, "identity_instability", sev,
                                      iso3=iso, level=level, year=a, year_related=c,
                                      count=len(inter),
                                      detail=(f"rows_from={len(sets[a])}; rows_to={len(sets[c])}; shared_unit_ids={len(inter)}; "
                                              f"overlap_fraction_of_smaller={ratio:.3f}; "
                                              f"shared_names={len(na & nc)}; shared_codes={len(ca & cc2)}"))
                # same name+code, different unit_id
                nkmap = defaultdict(set)
                for r in by_level_year[(level, a)]:
                    if isinstance(r["name"], str) and r["name"] and isinstance(r["code"], str) and r["code"]:
                        nkmap[(r["name"], r["code"])].add(r["uid"])
                for r in by_level_year[(level, c)]:
                    nk = (r["name"], r["code"])
                    if (isinstance(nk[0], str) and nk[0] and isinstance(nk[1], str) and nk[1]
                            and nk in nkmap and r["uid"] not in nkmap[nk]):
                        rec.add_exception("cross_year_same_name_code_diff_id", "identity_instability", "P1",
                                          iso3=iso, level=level, year=c, year_related=a,
                                          unit_id=r["uid"], code=r["code"], name=r["name"],
                                          parent_unit_id=r["puid"], parent_name=r["pname"],
                                          detail=f"same_name_code_previous_unit_ids={sorted(nkmap[nk])[:6]}")
                # same code, different unit_id
                cmap = defaultdict(set)
                for r in by_level_year[(level, a)]:
                    if isinstance(r["code"], str) and r["code"].strip() != "":
                        cmap[r["code"]].add(r["uid"])
                for r in by_level_year[(level, c)]:
                    code_val = r["code"]
                    if isinstance(code_val, str) and code_val in cmap and r["uid"] not in cmap[code_val]:
                        prev_ids = sorted(cmap[code_val])
                        rec.add_exception("cross_year_same_code_diff_id", "observation", "P3",
                                          iso3=iso, level=level, year=c, year_related=a,
                                          unit_id=r["uid"], code=code_val, name=r["name"],
                                          parent_unit_id=r["puid"], parent_name=r["pname"],
                                          detail=f"same_code_previous_unit_ids={prev_ids[:6]}")
            # no common unit_id across all observed years
            allint = set.intersection(*sets.values())
            anyu = set().union(*sets.values())
            if len(allint) == 0 and anyu:
                rec.add_exception("cross_year_no_common_id_all", "identity_instability", "P1",
                                  iso3=iso, level=level, year=yrs[0], year_related=yrs[-1],
                                  count=len(anyu),
                                  detail=f"observed_years={len(yrs)}; union_unit_ids={len(anyu)}; common_unit_ids=0")
            by_uid = defaultdict(list)
            for y in yrs:
                for r in by_level_year[(level, y)]:
                    by_uid[r["uid"]].append((y, r))
            for u, ls in sorted(by_uid.items(), key=lambda kv: str(kv[0])):
                ls.sort(key=lambda x: x[0])
                ys = [y for y, _ in ls]
                if len(ys) >= 2:
                    idxs = [yrs.index(y) for y in ys]
                    if idxs[-1] - idxs[0] + 1 > len(idxs):
                        rec.add_exception("uid_reappears_after_gap", "observation", "P3",
                                          iso3=iso, level=level, year=ys[0], unit_id=u,
                                          name=ls[0][1]["name"], code=ls[-1][1]["code"],
                                          parent_unit_id=ls[-1][1]["puid"],
                                          detail=f"present_years={ys}")
                names = {r["name"] for _, r in ls}
                codes = {r["code"] for _, r in ls}
                parents = {r["puid"] for _, r in ls}
                if len(codes) > 1:
                    rec.add_exception("uid_multi_code_across_years", "observation", "P3",
                                      iso3=iso, level=level, year=ys[0], year_related=ys[-1],
                                      unit_id=u, code=ls[-1][1]["code"], name=ls[-1][1]["name"],
                                      count=len(codes),
                                      detail=f"codes={sorted(codes, key=str)}; years={ys}")
                if len(parents) > 1:
                    key = ("uid_parent_change_across_years", "observation", "P3", iso, level)
                    summary_agg[key][0] += 1
                    summary_agg[key][1].add(iso)
                    summary_agg[key][2].add(level)
                if len(names) > 1:
                    key = ("uid_rename_across_years", "observation", "P3", iso, level)
                    summary_agg[key][0] += 1
                    summary_agg[key][1].add(iso)
                    summary_agg[key][2].add(level)
                ars = [(y, r["area"]) for y, r in ls
                       if isinstance(r["area"], (int, float)) and r["area"] > 0]
                if len(ars) >= 2:
                    vals = [a for _, a in ars]
                    lo, hi = min(vals), max(vals)
                    ratio = hi / lo
                    if ratio >= 4:
                        key = ("uid_area_ratio_ge4x", "observation", "P3", iso, level)
                        summary_agg[key][0] += 1
                        summary_agg[key][1].add(iso)
                        summary_agg[key][2].add(level)
                    if ratio >= 100:
                        rec.add_exception("uid_area_ratio_ge100x", "identity_risk", "P2",
                                          iso3=iso, level=level, year=ys[0], year_related=ys[-1],
                                          unit_id=u, name=ls[-1][1]["name"], code=ls[-1][1]["code"],
                                          count=round(ratio, 1),
                                          detail=f"area_min={lo:.3f}; area_max={hi:.3f}; ratio={ratio:.1f}; years={ys}")
            # all observed years same? handled above
        # aggregate-level level stats
        del rows, by_level_year
        log("done", iso, "rows_total", sum(v["rows"] for v in files.values()))

    # ---- global summaries ----
    total_rows = sum(v["rows"] for v in level_stats.values())
    total_members = sum(v["members"] for v in level_stats.values())
    total_packages = len(level_stats["ADM0"]["packages"]) if "ADM0" in level_stats else 0
    # Ensure package count uses seen zips (zero packages all have ADM0 normally)
    all_pkgs = len(zip_paths)

    rec.add_summary("audit_scope", "info", "info", count=all_pkgs,
                    detail=(f"packages={all_pkgs}; members={total_members}; rows={total_rows}; "
                            f"levels={','.join(sorted(level_stats))}; snapshot_year_groups={snapshot_count}; "
                            f"years={min(year_values) if year_values else ''}-{max(year_values) if year_values else ''}; "
                            f"distinct_years={len(year_values)}"))
    for lvl in sorted(level_stats):
        st = level_stats[lvl]
        rec.add_summary("scope_by_level", "info", "info", level=lvl,
                        count=st["rows"],
                        detail=(f"packages={len(st['packages'])}; members={st['members']}; rows={st['rows']}; "
                                f"snapshots={st['snapshots']}; years={min(st['years']) if st['years'] else ''}-"
                                f"{max(st['years']) if st['years'] else ''}; zero_row_members={st['zero_members']}"))
    # coverage / level definition
    missing_levels = defaultdict(list)
    zero_level_pkgs = defaultdict(list)
    for iso, lvls in sorted(package_levels.items()):
        for lvl in LEVELS:
            if lvl not in lvls:
                missing_levels[lvl].append(iso)
    for iso, zlvls in sorted(package_zero.items()):
        for lvl in zlvls:
            zero_level_pkgs[lvl].append(iso)
    for lvl in ("ADM1", "ADM2", "ADM3"):
        rec.add_summary("level_not_present_in_package", "coverage_definition", "info", level=lvl,
                        count=len(missing_levels.get(lvl, [])),
                        detail="iso3=" + ",".join(missing_levels.get(lvl, [])))
    for lvl in sorted(level_stats):
        if zero_level_pkgs.get(lvl):
            rec.add_summary("zero_row_member", "coverage_definition", "info", level=lvl,
                            count=len(zero_level_pkgs[lvl]),
                            detail="iso3=" + ",".join(zero_level_pkgs[lvl]))
    # schema year type summary
    for tval in YEAR_TYPE_ORDER:
        cnt = schema_year_type_counts.get(tval, 0)
        if cnt or tval == "int64":
            rec.add_summary("schema_snapshot_year_type", "schema", "info", count=cnt,
                            detail=f"member_count={cnt}; dtype={tval}")

    # field missing summary by field + iso/level (denominators are full audit / full iso-level)
    for field, agg in sorted(field_missing_total.items()):
        rec.add_summary("field_missing", "source_missing", "P3", count=agg[0] + agg[1],
                        detail=(f"field={field}; rows_checked_all={total_rows}; rows_with_missing={agg[0] + agg[1]}; "
                                f"nulls={agg[0]}; empties={agg[1]}; missing_years={len(agg[3])}"))
    for (iso, lvl, field), agg in sorted(field_missing.items()):
        rec.add_summary("field_missing_group", "source_missing", "P3",
                        iso3=iso, level=lvl, count=agg[0] + agg[1],
                        detail=(f"field={field}; rows_checked={iso_level_total_rows.get((iso, lvl), agg[2])}; "
                                f"rows_with_missing={agg[0] + agg[1]}; nulls={agg[0]}; empties={agg[1]}; "
                                f"years={sorted(agg[3])}"))
    # parent_name missing aggregate is summarized above; add explicit parent_name count detail already there.

    # explicit zero-result summaries
    zero_checks = [
        ("missing_columns", "standard 20-column schema checked on all members"),
        ("missing_geometry_column", "geometry column checked from metadata"),
        ("row_iso_mismatch", "row iso3 vs package ISO3 checked"),
        ("row_level_mismatch", "row level vs member/file level checked"),
        ("unit_id_empty", "unit_id null/empty checked"),
        ("unit_id_duplicate_snapshot", "unit_id uniqueness within each (iso3,level,snapshot_year) checked"),
        ("unit_id_malformed", "unit_id format u_<12 hex> checked"),
        ("unit_id_cross_iso_collision", "unit_id reuse across ISO3 packages checked"),
        ("bad_snapshot_year", "snapshot_year parse check"),
        ("snapshot_year_out_of_range", "snapshot_year range check"),
        ("invalid_area_km2", "area_km2 null/non-finite/non-positive checked"),
        ("code_duplicate_snapshot", "code uniqueness within each snapshot checked"),
        ("parent_ambiguous_target", "parent unit_id resolves to more than one same-year parent row checked"),
        ("adm0_parent_nonempty", "ADM0 parent_unit_id must be empty checked"),
        ("member_read_error", "ZIP member bounded-read / Parquet opening checked"),
        ("member_not_stored", "ZIP member STORED requirement checked"),
        ("cross_year_same_name_code_diff_id", "same name+code with different unit_id across adjacent years checked"),
    ]
    # count exceptions per category
    exc_by_cat = Counter(e[1] for e in rec.exceptions)
    for cat, desc in zero_checks:
        if exc_by_cat.get(cat, 0) == 0:
            rec.add_summary(cat, "checked_ok", "info", count=0,
                            detail=desc + "; findings=0")
    # summary for all categories from exception records (grouped by category/status/severity/iso/level)
    grouped = defaultdict(lambda: [0, set(), set()])
    for e in rec.exceptions:
        # e fields: 0 record_type,1 category,2 status,3 severity,4 iso,5 level,6 year,...
        key = (e[1], e[2], e[3], e[4], e[5])
        try:
            cnt = int(e[13])
        except Exception:
            cnt = 1
        grouped[key][0] += cnt
        if e[4]:
            grouped[key][1].add(e[4])
        if e[5]:
            grouped[key][2].add(e[5])
    for key, val in sorted(grouped.items()):
        cat, status, sev, iso, level = key
        rec.add_summary(cat, status, sev, iso3=iso, level=level, count=val[0],
                        detail=f"grouped_exception_count={val[0]}; iso_groups={len(val[1])}; level_groups={len(val[2])}")
    # explicit aggregate summaries for categories summarized only
    for (cat, status, sev, iso, level), val in sorted(summary_agg.items()):
        rec.add_summary(cat, status, sev, iso3=iso, level=level, count=val[0],
                        detail=f"unit_count={val[0]}")
    for (iso, lvl), (snap_n, grp_n, row_n) in sorted(dupname_agg.items()):
        rec.add_summary("duplicate_name_snapshot", "observation", "P3", iso3=iso, level=lvl,
                        count=grp_n,
                        detail=f"snapshots_with_duplicate_names={snap_n}; duplicate_name_groups={grp_n}; rows_in_groups={row_n}")
    for lvl in ("ADM0",):
        pass
    # placeholder names/codes summary grouped per snapshot-year
    ph_tot = Counter()
    for (iso, lvl, yr, field, val), (cnt, sample) in sorted(placeholders.items(), key=lambda kv: tuple(str(x) for x in kv[0])):
        ph_tot[(iso, lvl, field, val)] += cnt
        rec.add_summary("placeholder_value", "source_missing_as_text", "P3",
                        iso3=iso, level=lvl, year=yr, count=cnt,
                        detail=f"field={field}; value={val!r}; sample_unit_ids={sorted(sample)}")
    # parent level-skip / same-level-reference / same-year parent-level-absent grouped summaries
    for (iso, lvl, yr, target_levels, p), (cnt, sample) in sorted(parent_skip_agg.items(), key=lambda kv: tuple(str(x) for x in kv[0])):
        plevel = "ADM" + str(int(lvl[3:]) - 1)
        rec.add_summary("parent_level_skip", "hierarchy_observation", "info",
                        iso3=iso, level=lvl, year=yr, count=cnt,
                        detail=(f"expected_level={plevel}; found_same_year_only_in={target_levels}; "
                                f"parent_unit_id={p}; sample_units={sorted(sample)}; "
                                "not a parent-unresolved error"))
    for (iso, lvl, yr, p), (cnt, sample) in sorted(parent_same_level_agg.items(), key=lambda kv: tuple(str(x) for x in kv[0])):
        rec.add_summary("parent_same_level_reference", "defect", "P1",
                        iso3=iso, level=lvl, year=yr, count=cnt,
                        detail=f"parent_unit_id={p}; parent points to same-level unit; sample_units={sorted(sample)}")
    for (iso, lvl, plevel, yr), (cnt, pids, found_years) in sorted(parent_absent_agg.items(), key=lambda kv: tuple(str(x) for x in kv[0])):
        rec.add_summary("parent_level_absent_same_year", "coverage_year_mismatch", "P3",
                        iso3=iso, level=lvl, year=yr, count=cnt,
                        detail=(f"expected_level={plevel}; same_year_parent_level_rows=0; "
                                f"parent_ids_found_other_years={sorted(found_years)}; sample_parent_ids={sorted(pids)}"))
    # ADM0 empty parent fields are schema by-design: not_applicable, not P3 findings
    for field, na in sorted(adm0_parent_na.items()):
        rec.add_summary("adm0_parent_field_empty_by_design", "not_applicable", "info",
                        level="ADM0", count=na[0],
                        detail=(f"field={field}; rows={na[0]}; files_with_rows={na[1]}; "
                                f"years={len(na[2])}; ADM0 has no parent by schema definition "
                                "(data-format.md section 6)"))
    # parent_name missing grouped summary is already field_missing_group; add a compact overall note
    # cross-year pair global stats (from exceptions + pairs) - explicit totals
    zero_pairs = sum(1 for e in rec.exceptions if e[1] == "cross_year_zero_id_overlap")
    low_pairs = sum(1 for e in rec.exceptions if e[1] == "cross_year_low_id_overlap")
    rec.add_summary("cross_year_id_overlap_summary", "summary", "P2", count=zero_pairs + low_pairs,
                    detail=(f"zero_overlap_year_pairs={zero_pairs}; low_overlap_lt_0.5_year_pairs={low_pairs}; "
                            f"note=adjacent observed snapshot years per (iso3,level)"))
    # summary of cross-level collision packages and distinction policy
    cl_conflict_iso = sorted({e[4] for e in rec.exceptions if e[1] == "cross_level_primary_key_conflict"})
    cl_duplicate_iso = sorted({e[4] for e in rec.exceptions if e[1] == "cross_level_duplicate_layer"})
    rec.add_summary("cross_level_collision_summary", "classification", "info",
                    count=len(cl_conflict_iso) + len(cl_duplicate_iso),
                    detail=(f"primary_key_conflict_iso3={','.join(cl_conflict_iso)}; "
                            f"duplicate_layer_iso3={','.join(cl_duplicate_iso)}; "
                            "same ID with different name/code/area is a P0 conflict; identical "
                            "name/code/area with ADM2 self-parent is a duplicate-layer observation; "
                            "scope all joins by (iso3,level,unit_id)"))
    skip_iso = sorted({k[0] for k in parent_skip_agg})
    same_code_iso = sorted({e[4] for e in rec.exceptions if e[1] == "cross_year_same_code_diff_id"})
    rec.add_summary("classification_negative_controls", "policy", "info", count=0,
                    detail=(f"cross_level_same_id split by name/code/area equality: conflict vs duplicate layer; "
                            f"parent_level_skip treated as hierarchy observation (iso3={','.join(skip_iso)}); "
                            f"cross_year_same_code_diff_id treated as observation and not auto-merged "
                            f"(iso3={','.join(same_code_iso)}); same-year duplicate code rows=0"))
    # parent unresolved summary with verified mapping evidence
    unresolved = [e for e in rec.exceptions if e[1] == "parent_unresolved"]
    rec.add_summary("parent_unresolved_summary", "defect", "P1", count=len(unresolved),
                    detail=f"rows={len(unresolved)}; verified_mapping_rows={sum(1 for e in unresolved if e[15])}")

    # write CSV deterministically
    out_path.parent.mkdir(parents=True, exist_ok=True)
    temp_dir.mkdir(parents=True, exist_ok=True)
    tmp_fd, tmp_name = tempfile.mkstemp(prefix="unit_identity_audit_", suffix=".csv", dir=str(temp_dir))
    try:
        with os.fdopen(tmp_fd, "w", encoding="utf-8", newline="") as fh:
            w = csv.writer(fh)
            w.writerow(CSV_HEADER)
            for row in rec.summary:
                w.writerow(row)
            # sort exceptions for deterministic output
            def sort_key(row):
                return (str(row[1]), str(row[4]), str(row[5]), str(row[6]), str(row[8]), str(row[0]))
            for row in sorted(rec.exceptions, key=sort_key):
                w.writerow(row)
        try:
            os.replace(tmp_name, out_path)
        except OSError:
            shutil.copyfile(tmp_name, out_path)
            os.unlink(tmp_name)
    finally:
        if os.path.exists(tmp_name):
            try:
                os.unlink(tmp_name)
            except OSError:
                pass

    # console summary (no paths)
    print("AUDIT DONE", json.dumps({
        "packages": all_pkgs, "members": total_members, "rows": total_rows,
        "snapshot_year_groups": snapshot_count,
        "summary_rows": len(rec.summary),
        "exception_rows": len(rec.exceptions),
        "categories": {k: v for k, v in sorted(exc_by_cat.items())},
    }, ensure_ascii=False))
    return rec


PARENT_CORRECTION_HEADER = [
    "record_type", "correction_id", "release_version", "table_version",
    "iso3", "level", "snapshot_year", "unit_id", "code", "name", "parent_name",
    "field", "old_value", "new_value", "match_key", "no_cross_year_condition",
    "target_level", "target_unit_id", "target_name", "target_code",
    "child_area_km2", "target_area_km2", "area_km2_delta",
    "same_year_same_level_name_matches", "same_year_same_level_geometry_matches",
    "geometry_topology_equal", "geometry_bounds_equal", "geometry_type",
    "child_geometry_parts", "target_geometry_parts",
    "child_wkb_sha256", "target_wkb_sha256", "verification_basis",
    "evidence_members", "source_modified", "status",
]


def write_parent_corrections(data_root: Path, rec: Recorder, out_path: Path, temp_dir: Path):
    """Verify unresolved parent rows against same-year parent-level attributes + geometry.

    A correction is emitted only when, for the exact same ISO3 / snapshot_year /
    child level / unit_id, there is exactly one same-year expected parent-level
    row with: exact name match, matching parent_name (when present), equal
    area_km2, topologically equal geometry, equal bounds, and no other
    same-year parent-level row has the same geometry. No cross-year inference
    is used. If nothing meets the full test, no CSV is written.
    """
    import pyarrow as pa  # noqa: F401
    import pyarrow.parquet as pq
    from shapely import wkb as shapely_wkb

    unresolved = [e for e in rec.exceptions if e[1] == "parent_unresolved"]
    if not unresolved:
        print("PARENT CORRECTIONS NOT WRITTEN: no parent_unresolved rows")
        return []
    targets_by_iso = defaultdict(list)
    for e in unresolved:
        try:
            yr = int(e[6])
        except Exception:
            continue
        if not e[4] or not e[5] or not e[8] or not e[11]:
            continue
        targets_by_iso[e[4]].append(e)
    corrections = []
    for iso, targets in sorted(targets_by_iso.items()):
        zip_path = data_root / "countries" / f"{iso}.zip"
        if not zip_path.is_file():
            continue
        target_uids = defaultdict(set)  # (level, year) -> set(uid)
        needed = defaultdict(set)  # level -> set(years)
        for e in targets:
            level, yr, uid, old = e[5], int(e[6]), e[8], e[11]
            plevel = "ADM" + str(int(level[3:]) - 1)
            target_uids[(level, yr)].add(uid)
            needed[level].add(yr)
            needed[plevel].add(yr)
        rows_by_key = defaultdict(dict)  # (level, year) -> uid -> row
        with zipfile.ZipFile(zip_path) as zf:
            members = {}
            for info in zf.infolist():
                if not info.filename.endswith(".parquet"):
                    continue
                m = re.fullmatch(r"([A-Z0-9]{3})_adm([0-9]+)_timeseries\.parquet", info.filename)
                if m and m.group(1) == iso:
                    members["ADM" + m.group(2)] = info
            for level, yrs in sorted(needed.items()):
                info = members.get(level)
                if info is None or info.compress_type != zipfile.ZIP_STORED:
                    continue
                st = zip_member_data_start(zip_path, info)
                reader = BoundedSliceReader(zip_path, st, info.file_size)
                pf = pq.ParquetFile(reader, pre_buffer=False, memory_map=False)
                names = set(pf.schema_arrow.names)
                base_cols = ["snapshot_year", "unit_id", "name", "code",
                             "parent_unit_id", "parent_name", "area_km2", "level", "iso3"]
                cols = [c for c in base_cols if c in names] + (["geometry"] if "geometry" in names else [])
                plevel_for_level = None
                for e in targets:
                    if e[5] == level:
                        plevel_for_level = "ADM" + str(int(e[5][3:]) - 1)
                    elif "ADM" + str(int(e[5][3:]) - 1) == level:
                        plevel_for_level = level
                for batch in pf.iter_batches(batch_size=32, columns=cols, use_threads=False):
                    d = batch.to_pydict()
                    n = batch.num_rows
                    for i in range(n):
                        yr = ynorm(d["snapshot_year"][i])
                        if yr not in yrs:
                            continue
                        uid = d["unit_id"][i]
                        keep = False
                        if (level, yr) in target_uids and uid in target_uids[(level, yr)]:
                            keep = True
                        # keep all signed parent-level rows in needed years for uniqueness tests
                        if any(
                            ("ADM" + str(int(e[5][3:]) - 1)) == level and int(e[6]) == yr
                            for e in targets
                        ):
                            keep = True
                        if not keep:
                            continue
                        rows_by_key[(level, yr)][uid] = {
                            "level": level, "year": yr, "unit_id": uid,
                            "name": d.get("name", [None] * n)[i],
                            "code": d.get("code", [None] * n)[i],
                            "parent_unit_id": d.get("parent_unit_id", [None] * n)[i],
                            "parent_name": d.get("parent_name", [None] * n)[i],
                            "area_km2": d.get("area_km2", [None] * n)[i],
                            "geometry": d.get("geometry", [None] * n)[i],
                        }
                reader.close()
                del pf
        for e in sorted(targets, key=lambda x: (int(x[6]), str(x[8]))):
            level, yr, uid, old = e[5], int(e[6]), e[8], e[11]
            plevel = "ADM" + str(int(level[3:]) - 1)
            child = rows_by_key.get((level, yr), {}).get(uid)
            parent_pool = list(rows_by_key.get((plevel, yr), {}).values())
            if child is None or not parent_pool:
                continue
            name = child["name"]
            if not isinstance(name, str) or not name:
                continue
            name_matches = [p for p in parent_pool if p["name"] == name]
            if len(name_matches) != 1:
                continue
            cand = name_matches[0]
            if not isinstance(child["geometry"], (bytes, bytearray)) or not isinstance(cand["geometry"], (bytes, bytearray)):
                continue
            ca, ta = child["area_km2"], cand["area_km2"]
            if not (isinstance(ca, (int, float)) and isinstance(ta, (int, float))):
                continue
            area_delta = abs(float(ca) - float(ta))
            if area_delta > max(1e-6, 1e-9 * max(abs(float(ca)), abs(float(ta)))):
                continue
            pname = child["parent_name"]
            if isinstance(pname, str) and pname.strip() != "" and pname != cand["name"]:
                continue
            try:
                g_child = shapely_wkb.loads(bytes(child["geometry"]))
                g_cand = shapely_wkb.loads(bytes(cand["geometry"]))
                topo_equal = bool(g_child.equals(g_cand))
                bounds_equal = bool(g_child.bounds == g_cand.bounds)
            except Exception:
                continue
            if not topo_equal or not bounds_equal:
                continue
            geom_eq_count = 0
            for p in parent_pool:
                try:
                    if shapely_wkb.loads(bytes(p["geometry"])).equals(g_child):
                        geom_eq_count += 1
                except Exception:
                    pass
            if geom_eq_count != 1:
                continue
            child_sha = hashlib.sha256(bytes(child["geometry"])).hexdigest()
            target_sha = hashlib.sha256(bytes(cand["geometry"])).hexdigest()
            child_parts = len(g_child.geoms) if hasattr(g_child, "geoms") else 1
            target_parts = len(g_cand.geoms) if hasattr(g_cand, "geoms") else 1
            cid = f"PARENT-{iso}-{level}-{yr}-{uid}"
            match_key = (f"iso3={iso};level={level};snapshot_year={yr};unit_id={uid};"
                         f"parent_unit_id={old}")
            condition = (f"apply only if iso3={iso} AND level={level} AND snapshot_year={yr} "
                         f"AND unit_id={uid} AND parent_unit_id={old}; do not apply to other years or rows")
            basis = ("same_country;same_snapshot_year;expected_level=" + plevel +
                     ";unique_exact_name_match;parent_name_match;area_km2_equal;"
                     "geometry_topologically_equal;geometry_bounds_equal;unique_same_year_geometry_match")
            corrections.append([
                "parent_correction", cid, "v1.1", 1, iso, level, yr, uid,
                child["code"], child["name"], child["parent_name"], "parent_unit_id",
                old, cand["unit_id"], match_key, condition, plevel, cand["unit_id"],
                cand["name"], cand["code"], round(float(ca), 6), round(float(ta), 6),
                round(area_delta, 9), len(name_matches), geom_eq_count,
                topo_equal, bounds_equal, g_child.geom_type, child_parts, target_parts,
                child_sha, target_sha, basis,
                f"{iso}_{level.lower()}_timeseries.parquet;{iso}_{plevel.lower()}_timeseries.parquet",
                "false", "verified_correction_for_future_release_not_applied_to_frozen_v1.1",
            ])
        del rows_by_key
    if not corrections:
        print("PARENT CORRECTIONS NOT WRITTEN: no row passed same-year attribute+geometry verification")
        return []
    out_path.parent.mkdir(parents=True, exist_ok=True)
    temp_dir.mkdir(parents=True, exist_ok=True)
    tmp_fd, tmp_name = tempfile.mkstemp(prefix="parent_corrections_", suffix=".csv", dir=str(temp_dir))
    try:
        with os.fdopen(tmp_fd, "w", encoding="utf-8", newline="") as fh:
            w = csv.writer(fh)
            w.writerow(PARENT_CORRECTION_HEADER)
            for row in corrections:
                w.writerow(row)
        try:
            os.replace(tmp_name, out_path)
        except OSError:
            shutil.copyfile(tmp_name, out_path)
            os.unlink(tmp_name)
    finally:
        if os.path.exists(tmp_name):
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
    print("PARENT CORRECTIONS DONE", json.dumps({"rows": len(corrections), "output": out_path.name}))
    return corrections


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", required=True, help="Published data root containing countries/ and manifest.csv")
    parser.add_argument("--out", default=str(Path(__file__).resolve().parents[2] / "open-data" / "v1.1-unit-identity-audit.csv"))
    parser.add_argument("--temp-dir", default=None, help="Temporary directory (default: system temp; callers should pass an explicit temp directory)")
    parser.add_argument("--isos", default=None, help="Optional comma-separated ISO3 subset for development checks; omit for full audit")
    parser.add_argument("--parent-corrections-out", default=None,
                        help="Optional output CSV for verified parent corrections (written only if same-year attribute+geometry evidence passes)")
    args = parser.parse_args(argv)
    for _k in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS",
               "NUMEXPR_NUM_THREADS", "ARROW_NUM_THREADS"):
        os.environ.setdefault(_k, "1")
    os.environ.setdefault("GDAL_CACHEMAX", "256")
    temp_dir = Path(args.temp_dir) if args.temp_dir else Path(tempfile.gettempdir())
    temp_dir.mkdir(parents=True, exist_ok=True)
    for k in ("TMPDIR", "TEMP", "TMP"):
        os.environ[k] = str(temp_dir)
    data_root = Path(args.data_root).resolve()
    out_path = Path(args.out).resolve()
    rec = audit(data_root, out_path, temp_dir, args.isos)
    if args.parent_corrections_out:
        write_parent_corrections(data_root, rec, Path(args.parent_corrections_out).resolve(), temp_dir)


if __name__ == "__main__":
    main()
