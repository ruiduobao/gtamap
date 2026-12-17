#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build lightweight raw-geometry range index for GTAmap v1.1 country packages.

Input: published country ZIPs under <data-root>/countries/<ISO3>.zip, plus the
parquet row manifest.  Each ZIP stores its *.parquet members uncompressed
(ZIP method 0 / STORED), so a byte range in the ZIP is a byte range in the
parquet member.  For every (level, year, iso3) we emit a small JSON with, per
row group, the absolute ZIP offset/length of the geometry column chunk and,
per unit, original-precision bbox plus (group, rowWithinGroup) coordinates.
No parquet footer is needed by the consumer.

Output: <out-root>/v1/{level}/{year}/{ISO3}.json and <out-root>/v1/index.json
Default out-root: <repo>/assets/data/raw-geometry (relative to this script).

Run isolated (data root and any temp env are supplied by the caller):
  python -I -X utf8 -u build_raw_geometry_index.py --data-root <published/data> --sample ABW
  python -I -X utf8 -u build_raw_geometry_index.py --data-root <published/data>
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
import tempfile
import time
import zipfile
from pathlib import Path

# Keep process bounded and single-threaded in this shared workstation session.
for _k in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS",
           "NUMEXPR_NUM_THREADS", "ARROW_NUM_THREADS"):
    os.environ.setdefault(_k, "1")
os.environ.setdefault("GDAL_CACHEMAX", "256")
for _k in ("TMPDIR", "TEMP", "TMP"):
    os.environ.setdefault(_k, tempfile.gettempdir())

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUT_ROOT = REPO_ROOT / "assets" / "data" / "raw-geometry"
DEFAULT_ZIP_BASE = "https://data.gtamapdata.org/data/packages/v1.1/countries/"
LEVELS = ("adm0", "adm1", "adm2")
BATCH_ROWS = {"adm0": 1, "adm1": 8, "adm2": 64}
MAX_FILE_BYTES = 25 * 1024 * 1024  # hard requirement: each JSON < 25 MiB


def log(*args):
    print(time.strftime("%H:%M:%S"), *args, flush=True)


def rss_mib():
    try:
        import psutil
        return psutil.Process(os.getpid()).memory_info().rss / (1024 * 1024)
    except Exception:
        return -1.0


def parse_manifest(data_root: Path, manifest_path: Path | None = None):
    """Parse the parquet row manifest with csv.DictReader (BOM/quoted fields).

    data/manifest.csv and release/manifest.csv carry the same 712 rows; the
    data-root manifest is the release staging manifest with rows/n_rows/years.
    """
    manifest = manifest_path or (data_root / "manifest.csv")
    text = manifest.read_text(encoding="utf-8-sig")
    lines = text.splitlines()
    header_idx = next(
        (i for i, line in enumerate(lines) if line.lstrip("\ufeff").startswith('"path"')
         or line.lstrip("\ufeff").startswith("path,")),
        None,
    )
    if header_idx is None:
        raise ValueError(f"cannot find path header in {manifest}")
    reader = csv.DictReader(io.StringIO("\n".join(lines[header_idx:])))
    out = {}
    for row in reader:
        path = (row.get("path") or "").strip()
        if not (path.startswith("countries\\") and path.endswith(".parquet")):
            continue
        seg = path.split("\\")
        if len(seg) < 3:
            continue
        iso3 = seg[1]
        stem = seg[2]
        if not stem.startswith(iso3 + "_"):
            continue
        lvl_tok = stem[len(iso3) + 1:].split("_")[0]
        if lvl_tok not in LEVELS:
            continue
        raw_years = (row.get("years_covered") or "").strip()
        years = sorted({int(x) for x in raw_years.split(";") if x.strip()}) if raw_years else []
        n_rows_raw = (row.get("n_rows") or "").strip()
        rec = out.setdefault(iso3, {"iso3": iso3, "levels": {}})
        rec["levels"][lvl_tok] = {
            "member": stem,
            "years": years,
            "n_rows": int(n_rows_raw) if n_rows_raw else 0,
        }
    # country names (optional display only)
    cm = data_root / "country_manifest.csv"
    if cm.is_file():
        with open(cm, "r", encoding="utf-8-sig", newline="") as fh:
            for vals in csv.DictReader(fh):
                iso3 = (vals.get("iso3") or "").strip()
                if iso3 in out:
                    out[iso3]["name"] = (vals.get("country_name") or iso3).strip()
    return out


def zip_member_data_start(zip_path: Path, info: zipfile.ZipInfo):
    """Absolute byte offset of member payload in the ZIP (handles local extra)."""
    with open(zip_path, "rb") as fh:
        fh.seek(info.header_offset)
        hdr = fh.read(30)
        if len(hdr) != 30:
            raise ValueError(f"short local header in {zip_path}")
        sig, _ver, _flags, _method, _mt, _md, _crc, _cs, _us, nlen, elen = struct.unpack(
            "<IHHHHHIIIHH", hdr
        )
        if sig != 0x04034B50:
            raise ValueError(f"bad local header signature {sig:#x} in {zip_path}")
        start = info.header_offset + 30 + nlen + elen
        fh.seek(start)
        if fh.read(4) != b"PAR1":
            raise ValueError(f"member {info.filename} at {start} is not parquet")
        return start


class BoundedSliceReader(io.RawIOBase):
    """Seekable read-only view of [start, start+length) in the raw ZIP file.

    Using the raw file with an explicit slice avoids ZipExtFile seek behaviour
    that can rewind/re-read a large STORED member from its beginning.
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


def member_signature(zip_path: Path, info: zipfile.ZipInfo):
    """Invalidate stale incremental JSONs when member bytes/offset/length move."""
    return {
        "memberCrc": int(info.CRC) & 0xFFFFFFFF,
        "parquetStart": int(zip_member_data_start(zip_path, info)),
        "parquetLength": int(info.file_size),
    }


def geometry_chunk_meta(md, geom_idx: int, rgi: int, parquet_start: int,
                        parquet_length: int, optional: bool):
    rgmd = md.row_group(rgi)
    cg = rgmd.column(geom_idx)
    if str(cg.physical_type) != "BYTE_ARRAY":
        raise ValueError(f"row group {rgi}: geometry physical_type={cg.physical_type}, expected BYTE_ARRAY")
    if str(cg.compression) != "ZSTD":
        raise ValueError(f"row group {rgi}: geometry compression={cg.compression}, expected ZSTD")
    if not optional:
        raise ValueError(f"row group {rgi}: geometry column is REQUIRED, expected OPTIONAL")
    if int(cg.num_values) != int(rgmd.num_rows):
        raise ValueError(
            f"row group {rgi}: geometry num_values={cg.num_values} != row count {rgmd.num_rows}"
        )
    dp_off = cg.data_page_offset
    if dp_off is None or dp_off < 0:
        raise ValueError(f"invalid data_page_offset {dp_off} at row group {rgi}")
    cands = [int(dp_off)]
    doff = cg.dictionary_page_offset
    if doff is not None and doff >= 0:
        cands.append(int(doff))
    rel = min(cands)
    length = int(cg.total_compressed_size)
    if rel < 0 or length <= 0 or rel + length > parquet_length:
        raise ValueError(
            f"row group {rgi}: geometry chunk rel={rel} length={length} outside member length={parquet_length}"
        )
    abs_off = int(parquet_start + rel)
    if abs_off < parquet_start or abs_off + length > parquet_start + parquet_length:
        raise ValueError(f"row group {rgi}: geometry chunk absolute range outside member")
    stats = cg.statistics
    null_count = None
    if stats is not None and getattr(stats, "null_count", None) is not None:
        null_count = int(stats.null_count)
    return {
        "rowGroup": int(rgi),
        "geometryOffset": abs_off,
        "geometryLength": length,
        "numValues": int(cg.num_values),
        "nullCount": null_count,
        "compression": "ZSTD",
        "physicalType": "BYTE_ARRAY",
        "optional": True,
    }


def wkb_bounds(value):
    """Read polygon WKB coordinates in place without constructing GEOS geometry."""
    if value is None:
        return None
    view = memoryview(value)
    limits = [float('inf'), float('inf'), float('-inf'), float('-inf')]

    def unpack(fmt, pos):
        size = struct.calcsize(fmt)
        if pos + size > len(view):
            raise ValueError('truncated WKB')
        return struct.unpack_from(fmt, view, pos), pos + size

    def geometry(pos):
        (byte_order,), pos = unpack('B', pos)
        if byte_order not in (0, 1):
            raise ValueError('invalid WKB byte order')
        endian = '<' if byte_order == 1 else '>'
        (typ,), pos = unpack(endian + 'I', pos)
        has_z, has_m = bool(typ & 0x80000000), bool(typ & 0x40000000)
        has_srid = bool(typ & 0x20000000)
        base = typ & 0x0fffffff
        if base >= 3000:
            base -= 3000
            has_z = has_m = True
        elif base >= 2000:
            base -= 2000
            has_m = True
        elif base >= 1000:
            base -= 1000
            has_z = True
        if has_srid:
            (_,), pos = unpack(endian + 'I', pos)
        dimension = 2 + int(has_z) + int(has_m)
        stride = 8 * dimension

        def sequence(pos, count):
            if count > (len(view) - pos) // stride:
                raise ValueError('truncated WKB coordinate sequence')
            if count:
                coords = np.frombuffer(view, dtype=endian + 'f8',
                                       count=count * dimension, offset=pos).reshape(count, dimension)
                xy = coords[:, :2]
                low = xy.min(axis=0)
                high = xy.max(axis=0)
                # WKB represents an empty point using NaN coordinates.
                if base == 1 and count == 1 and np.isnan(xy).all():
                    return pos + stride
                if not np.isfinite(low).all() or not np.isfinite(high).all():
                    raise ValueError('non-finite WKB coordinate')
                limits[0] = min(limits[0], float(low[0]))
                limits[1] = min(limits[1], float(low[1]))
                limits[2] = max(limits[2], float(high[0]))
                limits[3] = max(limits[3], float(high[1]))
            return pos + count * stride

        if base == 1:
            return sequence(pos, 1)
        if base == 2:
            (count,), pos = unpack(endian + 'I', pos)
            return sequence(pos, count)
        if base == 3:
            (rings,), pos = unpack(endian + 'I', pos)
            if rings > (len(view) - pos) // 4:
                raise ValueError('truncated WKB polygon ring count')
            for _ in range(rings):
                (count,), pos = unpack(endian + 'I', pos)
                pos = sequence(pos, count)
            return pos
        if base in (4, 5, 6, 7):
            (count,), pos = unpack(endian + 'I', pos)
            if count > (len(view) - pos) // 5:
                raise ValueError('truncated WKB geometry collection count')
            for _ in range(count):
                pos = geometry(pos)
            return pos
        raise ValueError(f'unsupported WKB geometry type {base}')

    end = geometry(0)
    if end != len(view):
        raise ValueError('unexpected trailing WKB bytes')
    return None if limits[0] == float('inf') else limits


def make_bbox(b):
    if b is None:
        return None
    vals = [float(x) for x in b]
    if any(not np.isfinite(x) for x in vals):
        return None
    return [round(vals[0], 7), round(vals[1], 7), round(vals[2], 7), round(vals[3], 7)]


def union_bbox(a, b):
    if b is None:
        return a
    if a is None:
        return list(b)
    return [min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])]


def selected_years(rec_level, level, adm2_only_2025: bool, year_filter):
    years = list(rec_level["years"])
    if year_filter is not None:
        years = [y for y in years if y in year_filter]
    elif adm2_only_2025 and level == "adm2":
        years = [y for y in years if y == 2025]
    return years


def process_parquet(zip_path: Path, member: str, iso3: str, level: str,
                    target_years, country_name=None, zip_base=DEFAULT_ZIP_BASE):
    """Stream one parquet member once; return {year: file_dict}."""
    reader = None
    try:
        with zipfile.ZipFile(zip_path) as zf:
            info = zf.getinfo(member)
        if info.compress_type != zipfile.ZIP_STORED:
            raise ValueError(f"{member} is not STORED (method={info.compress_type})")
        parquet_start = zip_member_data_start(zip_path, info)
        parquet_length = int(info.file_size)
        sig = member_signature(zip_path, info)
        # Bounded raw-file slice: no ZipExtFile seek / rewind of large STORED members.
        reader = BoundedSliceReader(zip_path, parquet_start, parquet_length)
        pf = pq.ParquetFile(reader, pre_buffer=False, memory_map=False)
        names = pf.schema_arrow.names
        if "geometry" not in names:
            raise ValueError(f"{member}: no geometry column")
        md = pf.metadata  # materialise once; avoids re-parsing huge footers (e.g. BRA ADM2)
        if md.num_row_groups == 0:
            return {}
        geom_idx = names.index("geometry")
        geom_field = pf.schema_arrow.field("geometry")
        optional = bool(geom_field.nullable)
        if not optional:
            raise ValueError(f"{member}: geometry is REQUIRED, expected OPTIONAL")
        try:
            col_schema = pf.schema.column(geom_idx)
            max_def = getattr(col_schema, "max_definition_level", None)
            if max_def is not None and int(max_def) <= 0:
                raise ValueError(f"{member}: geometry max_definition_level=0, expected OPTIONAL")
        except ValueError:
            raise
        except Exception:
            pass
        first_cg = md.row_group(0).column(geom_idx)
        if str(first_cg.physical_type) != "BYTE_ARRAY" or str(first_cg.compression) != "ZSTD":
            raise ValueError(
                f"{member}: geometry column type/compression="
                f"{first_cg.physical_type}/{first_cg.compression}, expected BYTE_ARRAY/ZSTD"
            )
        compression = str(first_cg.compression)
        # Validate every non-empty geometry chunk; zero-row groups are legal and
        # carry no units (but must still agree with num_values == 0).
        gmeta = {}
        for i in range(md.num_row_groups):
            rgmd_i = md.row_group(i)
            if int(rgmd_i.num_rows) == 0:
                if int(rgmd_i.column(geom_idx).num_values) != 0:
                    raise ValueError(
                        f"row group {i}: empty group has geometry num_values="
                        f"{rgmd_i.column(geom_idx).num_values}"
                    )
                continue
            gmeta[i] = geometry_chunk_meta(md, geom_idx, i, parquet_start, parquet_length, optional)
        rg_rows = [md.row_group(i).num_rows for i in range(md.num_row_groups)]
        prefix = [0]
        for n in rg_rows:
            prefix.append(prefix[-1] + n)
        target_set = set(int(y) for y in target_years)
        out = {}
        gmap = {}  # year -> {rgi: g_index}
        cols = ["snapshot_year", "unit_id", "iso3", "name", "geometry"]
        batch_size = BATCH_ROWS.get(level, 128)
        seen_years = set()
        row_cursor = 0
        rg_ptr = 0
        for batch in pf.iter_batches(batch_size=batch_size, columns=cols, use_threads=False):
            n = batch.num_rows
            if n == 0:
                continue
            sy = batch.column("snapshot_year").to_numpy(zero_copy_only=False)
            uid = batch.column("unit_id").to_pylist()
            bins = batch.column("iso3").to_pylist()
            nms = batch.column("name").to_pylist()
            geom_col = batch.column("geometry")
            # Arrow buffer is exposed through a memoryview without copying WKB.
            null_mask = geom_col.is_null().to_numpy(zero_copy_only=False)
            for i in range(n):
                gidx = row_cursor + i
                while gidx >= prefix[rg_ptr + 1]:
                    rg_ptr += 1
                rgi = rg_ptr
                yr = int(sy[i])
                if yr not in target_set:
                    continue
                seen_years.add(yr)
                if rgi not in gmeta:
                    gmeta[rgi] = geometry_chunk_meta(
                        md, geom_idx, rgi, parquet_start, parquet_length, optional
                    )
                ymap = gmap.setdefault(yr, {})
                if rgi not in ymap:
                    yd = out.setdefault(
                        yr, {"groups": [], "units": [], "bbox": None, "nullGeometryUnits": 0}
                    )
                    ymap[rgi] = len(yd["groups"])
                    yd["groups"].append(gmeta[rgi])
                yd = out[yr]
                is_null = bool(null_mask[i])
                bb = None if is_null else make_bbox(wkb_bounds(geom_col[i].as_buffer()))
                entry = {
                    "unit_id": str(uid[i]),
                    "iso3": str(bins[i]),
                    "name": "" if nms[i] is None else str(nms[i]),
                    "bbox": bb,
                    "g": ymap[rgi],
                    "r": int(gidx - prefix[rgi]),
                }
                if is_null:
                    entry["nullGeometry"] = True
                    yd["nullGeometryUnits"] += 1
                yd["units"].append(entry)
                yd["bbox"] = union_bbox(yd["bbox"], bb)
            row_cursor += n
            del geom_col, null_mask, batch
            if row_cursor % (batch_size * 32) == 0:
                pa.default_memory_pool().release_unused()
        del pf, md, rg_rows
        missing = target_set - seen_years
        if missing:
            raise ValueError(f"{iso3} {level}: target years missing from parquet: {sorted(missing)}")
        zip_url = zip_base + f"{iso3}.zip"
        result = {}
        for yr in sorted(out):
            yd = out[yr]
            doc = {
                "v": 1,
                "scope": "country_native",
                "level": level,
                "year": int(yr),
                "snapshotYear": int(yr),
                "sourceYear": int(yr),
                "yearBasis": "package snapshot_year",
                "iso3": iso3,
                "name": country_name or iso3,
                "zipUrl": zip_url,
                "parquetMember": member,
                "parquetStart": parquet_start,
                "parquetLength": parquet_length,
                "memberCrc": sig["memberCrc"],
                "crs": "EPSG:4326",
                "compression": compression,
                "nullCount": (sum(g["nullCount"] for g in yd["groups"])
                              if all(g["nullCount"] is not None for g in yd["groups"]) else None),
                "nullGeometryUnits": int(yd["nullGeometryUnits"]),
                "bbox": yd["bbox"],
                "groups": yd["groups"],
                "units": yd["units"],
            }
            result[yr] = doc
        return result
    finally:
        if reader is not None:
            reader.close()
        gc.collect()
        try:
            pa.default_memory_pool().release_unused()
        except Exception:
            pass


def load_valid_existing(path: Path, level: str, year: int, iso3: str, expected_sig: dict):
    """Return parsed doc only if complete, schema-valid and source signature matches."""
    try:
        if path.stat().st_size >= MAX_FILE_BYTES:
            return None
        fd = json.loads(path.read_text(encoding="utf-8"))
        if (fd.get("v") != 1 or fd.get("level") != level or int(fd.get("year", -1)) != int(year)
                or fd.get("iso3") != iso3
                or not isinstance(fd.get("groups"), list) or not isinstance(fd.get("units"), list)):
            return None
        if not fd["units"]:
            return None
        # Member CRC / length / offset changed -> force regeneration.
        if (int(fd.get("memberCrc", -1)) != int(expected_sig["memberCrc"])
                or int(fd.get("parquetStart", -1)) != int(expected_sig["parquetStart"])
                or int(fd.get("parquetLength", -1)) != int(expected_sig["parquetLength"])):
            return None
        if fd.get("compression") != "ZSTD":
            return None
        for g in fd["groups"]:
            if (g.get("compression") != "ZSTD" or g.get("physicalType") != "BYTE_ARRAY"
                    or g.get("optional") is not True or "nullCount" not in g
                    or int(g.get("numValues", -1)) <= 0):
                return None
        return fd
    except Exception:
        return None


def write_json_checked(path: Path, doc):
    path.parent.mkdir(parents=True, exist_ok=True)
    data = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(data) >= MAX_FILE_BYTES:
        # Drop display names first (allowed optional field) and retry once.
        for u in doc.get("units", []):
            u.pop("name", None)
        data = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(data) >= MAX_FILE_BYTES:
        raise ValueError(f"{path} is {len(data)} bytes >= 25 MiB limit")
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_bytes(data)
    os.replace(tmp, path)
    return len(data)


def build_index(countries_docs, level_counts, out_root: Path, generated: str,
                zip_base: str, filename="index.json"):
    """countries_docs: iso3 -> {name, levels: {level: {years: {year: {path,bytes,units,bbox}}}}}"""
    doc_countries = {}
    files_flat = []
    for iso3 in sorted(countries_docs):
        cdoc = countries_docs[iso3]
        clv = {}
        for level in LEVELS:
            ldata = cdoc.get("levels", {}).get(level)
            if not ldata:
                continue
            files_map = {}
            bbox = None
            total_units = 0
            total_bytes = 0
            for yr in sorted(ldata["years"]):
                fd = ldata["years"][yr]
                files_map[str(yr)] = fd["path"]
                bbox = union_bbox(bbox, fd.get("bbox"))
                total_units += fd["units"]
                total_bytes += fd["bytes"]
                files_flat.append({
                    "path": fd["path"], "level": level, "year": int(yr),
                    "scope": "country_native",
                    "iso3": iso3, "units": fd["units"], "bytes": fd["bytes"],
                    "bbox": fd.get("bbox"),
                })
            clv[level] = {
                "years": sorted(ldata["years"]),
                "files": files_map,
                "units": total_units,
                "bytes": total_bytes,
                "bbox": bbox,
            }
        doc_countries[iso3] = {"name": cdoc.get("name", iso3), "levels": clv}
    levels_summary = {}
    for level, years in level_counts.items():
        levels_summary[level] = {
            "years": sorted(years),
            "countries": sum(1 for c in doc_countries.values() if level in c["levels"]),
            "files": sum(len(c["levels"][level]["files"]) for c in doc_countries.values() if level in c["levels"]),
            "units": sum(c["levels"][level]["units"] for c in doc_countries.values() if level in c["levels"]),
        }
    if not files_flat:
        raise ValueError("No index files generated; refusing to write an empty manifest")
    index = {
        "v": 1,
        "scope": "country_native",
        "generated": generated,
        "crs": "EPSG:4326",
        "zipUrlBase": zip_base,
        "indexBase": "assets/data/raw-geometry/v1/",
        "levels": levels_summary,
        "countries": doc_countries,
        "files": files_flat,
    }
    out_path = out_root / "v1" / filename
    out_path.parent.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(index, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    tmp = out_path.with_suffix(".json.tmp")
    tmp.write_bytes(raw)
    os.replace(tmp, out_path)
    return out_path, len(raw)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--data-root", type=Path, required=True,
                    help="published data root containing countries/*.zip and manifest.csv")
    ap.add_argument("--manifest", type=Path, default=None,
                    help="explicit row manifest (default: <data-root>/manifest.csv)")
    ap.add_argument("--out-root", type=Path, default=DEFAULT_OUT_ROOT)
    ap.add_argument("--zip-base", default=DEFAULT_ZIP_BASE)
    ap.add_argument("--sample", default=None, help="comma ISO3 list")
    ap.add_argument("--iso-list-file", type=Path, default=None,
                    help="optional newline ISO3 list for batched runs")
    ap.add_argument("--adm2-only-2025", action="store_true",
                    help="restrict ADM2 to 2025 (default: every observed year)")
    ap.add_argument("--years", default=None, help="comma year filter for all levels")
    ap.add_argument("--force", action="store_true", help="overwrite existing JSON")
    ap.add_argument("--index-only", action="store_true",
                    help="rebuild v1/index.json from existing per-file JSONs")
    args = ap.parse_args(argv)

    manifest = parse_manifest(args.data_root, args.manifest)
    year_filter = None
    if args.years:
        year_filter = {int(x) for x in args.years.split(",") if x.strip()}

    iso_scope = sorted(manifest)
    if args.sample:
        want = {x.strip().upper() for x in args.sample.split(",") if x.strip()}
        iso_scope = [i for i in iso_scope if i in want]
    elif args.iso_list_file:
        want = {l.strip().upper() for l in args.iso_list_file.read_text(encoding="utf-8").splitlines() if l.strip()}
        iso_scope = [i for i in iso_scope if i in want]

    out_root = args.out_root
    v1 = out_root / "v1"
    generated = time.strftime("%Y-%m-%dT%H:%M:%S%z")
    countries_docs = {}
    level_years = {l: set() for l in LEVELS}

    if args.index_only:
        # Rebuild index from existing per-file JSONs: v1/{level}/{year}/{ISO3}.json
        for level in LEVELS:
            ldir = v1 / level
            if not ldir.is_dir():
                continue
            for ydir in sorted(ldir.iterdir()):
                if not ydir.is_dir():
                    continue
                for fp in sorted(ydir.glob("*.json")):
                    iso3 = fp.stem
                    fd = json.loads(fp.read_text(encoding="utf-8"))
                    yr = int(fd["year"])
                    rel = f"{level}/{yr}/{iso3}.json"
                    c = countries_docs.setdefault(iso3, {"name": fd.get("name", iso3), "levels": {}})
                    lv = c["levels"].setdefault(level, {"years": {}})
                    lv["years"][yr] = {
                        "path": rel, "bytes": fp.stat().st_size,
                        "units": len(fd.get("units", [])), "bbox": fd.get("bbox"),
                    }
                    level_years[level].add(yr)
        idx_path, idx_bytes = build_index(countries_docs, level_years, out_root, generated,
                                          args.zip_base)
        log(f"index rebuilt {idx_path} bytes={idx_bytes}")
        return 0

    sample_mode = bool(args.sample or args.iso_list_file)
    sample_path = v1 / "_sample_index.json"
    t_start = time.time()
    for i, iso3 in enumerate(iso_scope, 1):
        rec = manifest[iso3]
        zip_path = args.data_root / "countries" / f"{iso3}.zip"
        cdoc = {"name": rec.get("name", iso3), "levels": {}}
        for level in LEVELS:
            linfo = rec["levels"].get(level)
            if not linfo:
                continue
            target_years = selected_years(linfo, level, args.adm2_only_2025, year_filter)
            if not target_years:
                continue
            # Current member signature (CRC + length + offset) invalidates stale increments.
            with zipfile.ZipFile(zip_path) as zf_sig:
                info_sig = zf_sig.getinfo(linfo["member"])
            expected_sig = member_signature(zip_path, info_sig)
            # skip already generated in resume mode (no --force)
            pending_years = []
            existing_docs = {}
            for y in target_years:
                p = v1 / level / str(y) / f"{iso3}.json"
                fd = None if args.force else load_valid_existing(
                    p, level, int(y), iso3, expected_sig
                )
                if fd is None:
                    pending_years.append(y)
                else:
                    existing_docs[int(y)] = fd
                    level_years[level].add(int(y))
            if not pending_years:
                # preserve valid existing files in the manifest (resume / incremental run)
                for y, fd in existing_docs.items():
                    p = v1 / level / str(y) / f"{iso3}.json"
                    lv = cdoc["levels"].setdefault(level, {"years": {}})
                    lv["years"][int(y)] = {
                        "path": f"{level}/{y}/{iso3}.json", "bytes": p.stat().st_size,
                        "units": len(fd.get("units", [])), "bbox": fd.get("bbox"),
                    }
                continue
            t0 = time.time()
            docs = process_parquet(
                zip_path=zip_path, member=linfo["member"], iso3=iso3, level=level,
                target_years=pending_years, country_name=rec.get("name"),
                zip_base=args.zip_base,
            )
            # include already valid existing years in the manifest too
            for y, fd in existing_docs.items():
                p = v1 / level / str(y) / f"{iso3}.json"
                lv0 = cdoc["levels"].setdefault(level, {"years": {}})
                lv0["years"][int(y)] = {
                    "path": f"{level}/{y}/{iso3}.json", "bytes": p.stat().st_size,
                    "units": len(fd.get("units", [])), "bbox": fd.get("bbox"),
                }
            lv = cdoc["levels"].setdefault(level, {"years": {}})
            for yr, doc in docs.items():
                rel = f"{level}/{yr}/{iso3}.json"
                nbytes = write_json_checked(v1 / level / str(yr) / f"{iso3}.json", doc)
                lv["years"][int(yr)] = {
                    "path": rel, "bytes": nbytes,
                    "units": len(doc["units"]), "bbox": doc.get("bbox"),
                }
                level_years[level].add(int(yr))
            log(f"[{i}/{len(iso_scope)}] {iso3} {level} years={sorted(docs)} "
                f"units={sum(len(d['units']) for d in docs.values())} "
                f"sec={time.time()-t0:.1f} rss={rss_mib():.0f}MiB")
            del docs
            gc.collect()
            pa.default_memory_pool().release_unused()
        countries_docs[iso3] = cdoc

    if sample_mode:
        idx_path, idx_bytes = build_index(countries_docs, level_years, out_root, generated,
                                          args.zip_base, filename="_sample_index.json")
        log(f"sample index {idx_path} bytes={idx_bytes}")
    else:
        idx_path, idx_bytes = build_index(countries_docs, level_years, out_root, generated,
                                          args.zip_base)
        log(f"index {idx_path} bytes={idx_bytes} groups={len(level_years)}")
    log(f"done total_sec={time.time()-t_start:.1f} rss={rss_mib():.0f}MiB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
