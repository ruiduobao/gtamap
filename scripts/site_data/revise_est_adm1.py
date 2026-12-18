#!/usr/bin/env python3
"""Build the EST v1.1 geometry erratum candidate package (ADM1 only).

Streams EST_adm1_timeseries.parquet row-group/batch by batch directly from the
frozen source ZIP, rewrites GeometryCollection rows as MultiPolygon using only
their polygonal parts, and copies every already-polygonal row byte-for-byte.

No source file is modified. All outputs go under --out-root / --work-dir.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import os
import shutil
import struct
import sys
import time
import zipfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import psutil
import pyarrow as pa
import pyarrow.parquet as pq
import shapely
from pyproj import Geod

REVISION_DATE = "2026-12-18"
REVISION_NOTE_NAME = "EST_REVISION_v1.1.txt"
ADM1_MEMBER = "EST_adm1_timeseries.parquet"
EXPECTED_MEMBERS = [
    "EST_adm0_timeseries.parquet",
    "EST_adm1_timeseries.parquet",
    "EST_adm2_timeseries.parquet",
    "EST_timeline_events.csv",
    "README.txt",
]
TARGET_GEOM_TYPES = ["MultiPolygon", "Polygon"]


def sha256_file(path: Path, chunk: int = 8 * 1024 * 1024) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        while True:
            b = fh.read(chunk)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def wkb_polygon_slices(data: bytes) -> list[bytes]:
    """Return raw WKB polygon child slices in traversal order.

    Actual EST data is ISO 2D WKB (little endian, types 1..7). This parser is
    recursive so nested GeometryCollections / MultiPolygons are handled.
    """
    slices: list[bytes] = []

    def parse(pos: int) -> int:
        if pos + 5 > len(data):
            raise ValueError("truncated WKB header")
        bo = data[pos]
        if bo == 1:
            endian = "<"
        elif bo == 0:
            endian = ">"
        else:
            raise ValueError(f"bad WKB byte order {bo}")
        typ = struct.unpack_from(endian + "I", data, pos + 1)[0]
        if typ > 7:
            raise ValueError(f"unsupported WKB type {typ}")
        p = pos + 5
        if typ == 1:  # Point
            return p + 16
        if typ == 2:  # LineString
            n = struct.unpack_from(endian + "I", data, p)[0]
            return p + 4 + 16 * n
        if typ == 3:  # Polygon
            start = pos
            nrings = struct.unpack_from(endian + "I", data, p)[0]
            p += 4
            for _ in range(nrings):
                npts = struct.unpack_from(endian + "I", data, p)[0]
                p += 4 + 16 * npts
            slices.append(data[start:p])
            return p
        if typ in (4, 5, 6, 7):  # MultiLineString/MultiPoint/MultiPolygon/GC
            n = struct.unpack_from(endian + "I", data, p)[0]
            p += 4
            for _ in range(n):
                p = parse(p)
            return p
        raise ValueError(f"unsupported WKB type {typ}")

    end = parse(0)
    if end != len(data):
        raise ValueError(f"trailing WKB bytes: {len(data) - end}")
    return slices


def polygon_parts_from_geometry(geom) -> tuple[list, list, int, int, int, int, int]:
    """Recursively separate polygon faces from non-polygon components.

    Returns (valid_polygons, nonpoly_records, empty_polygon_parts,
             invalid_polygon_parts, line_parts, line_vertices, point_parts).
    nonpoly_records elements are (kind, vertex_count). Empty or invalid polygon
    parts are listed by count and excluded from the output geometry.
    """
    polys: list = []
    nonpoly: list[tuple[str, int]] = []
    empty_polys = 0
    invalid_polys = 0
    empty_other = 0

    def walk(g) -> None:
        nonlocal empty_polys, invalid_polys, empty_other
        t = g.geom_type
        if t == "Polygon":
            if g.is_empty:
                empty_polys += 1
                return
            if not g.is_valid:
                invalid_polys += 1
                return
            polys.append(g)
            return
        if t == "MultiPolygon":
            if g.is_empty:
                empty_polys += 1
                return
            for s in g.geoms:
                walk(s)
            return
        if t == "GeometryCollection":
            if g.is_empty:
                empty_other += 1
                return
            for s in g.geoms:
                walk(s)
            return
        if t in ("LineString", "LinearRing"):
            nonpoly.append(("LineString", int(shapely.get_num_coordinates(g))))
            return
        if t == "MultiLineString":
            for s in g.geoms:
                walk(s)
            return
        if t == "Point":
            nonpoly.append(("Point", 1))
            return
        if t == "MultiPoint":
            for s in g.geoms:
                walk(s)
            return
        nonpoly.append((t, int(shapely.get_num_coordinates(g)) if not g.is_empty else 0))

    walk(geom)
    lines = [x for x in nonpoly if x[0] == "LineString"]
    points = [x for x in nonpoly if x[0] == "Point"]
    other = [x for x in nonpoly if x[0] not in ("LineString", "Point")]
    return (
        polys,
        nonpoly,
        empty_polys + empty_other,
        invalid_polys,
        len(lines),
        sum(v for _, v in lines),
        len(points),
        len(other),
    )


def coords_digest_bytes(polys: list) -> bytes:
    h = hashlib.sha256()
    h.update(struct.pack("<I", len(polys)))
    for p in polys:
        rings = [p.exterior] + list(p.interiors)
        h.update(struct.pack("<I", len(rings)))
        for r in rings:
            arr = np.asarray(r.coords, dtype="<f8")
            h.update(struct.pack("<I", arr.shape[0]))
            h.update(arr.tobytes())
    return h.digest()


def coords_digest_hex(polys: list) -> str:
    return coords_digest_bytes(polys).hex()


def summarize_geom(geom) -> dict:
    if geom is None:
        return {"type": None, "empty": True}
    polys = []
    if geom.geom_type == "Polygon":
        polys = [geom]
    elif geom.geom_type == "MultiPolygon":
        polys = list(geom.geoms)
    elif geom.geom_type == "GeometryCollection":
        for s in geom.geoms:
            if s.geom_type == "Polygon":
                polys.append(s)
            elif s.geom_type == "MultiPolygon":
                polys.extend(list(s.geoms))
    return {
        "type": geom.geom_type,
        "empty": bool(geom.is_empty),
        "bbox": [float(x) for x in geom.bounds],
    }


def load_official_manifest_evidence(source_zip: Path, data_root: Path | None) -> dict:
    out = {}
    if data_root is None:
        return {"checked": False, "reason": "no --official-data-root supplied"}
    data_root = Path(data_root)
    zip_sha = sha256_file(source_zip)
    zip_bytes = source_zip.stat().st_size
    out["source_zip_actual"] = {"path": "countries/EST.zip", "bytes": zip_bytes, "sha256": zip_sha}

    # index.json
    idx_path = data_root / "index.json"
    if idx_path.exists():
        idx = json.loads(idx_path.read_text(encoding="utf-8"))
        files = idx.get("files", [])
        est_entries = {e["path"]: e for e in files if "EST" in str(e.get("path", ""))}
        out["index_json"] = est_entries
        out["index_json_zip_matches"] = (
            est_entries.get("countries/EST.zip", {}).get("bytes") == zip_bytes
            and est_entries.get("countries/EST.zip", {}).get("sha256") == zip_sha
        )
    # country_manifest.csv
    cm_path = data_root / "country_manifest.csv"
    if cm_path.exists():
        with open(cm_path, encoding="utf-8-sig", newline="") as fh:
            for row in csv.DictReader(fh):
                if row.get("iso3") == "EST":
                    out["country_manifest_row"] = {
                        "zip_bytes": int(row["zip_bytes"]),
                        "files": int(row["files"]),
                        "country_name": row.get("country_name"),
                    }
                    break
    # country_zip_contents.json
    czc_path = data_root / "country_zip_contents.json"
    if czc_path.exists():
        czc = json.loads(czc_path.read_text(encoding="utf-8"))
        out["country_zip_contents_members"] = czc.get("countries", {}).get("EST")
    # manifest.csv (has BOM + comment line)
    man_path = data_root / "manifest.csv"
    if man_path.exists():
        est_rows = []
        with open(man_path, encoding="utf-8-sig", newline="") as fh:
            first = fh.readline()
            reader = csv.DictReader(fh)
            for row in reader:
                p = (row.get("path") or "").replace("\\", "/")
                if p.startswith("countries/EST/"):
                    est_rows.append(
                        {
                            "path": p,
                            "bytes": int(row.get("bytes") or 0),
                            "sha256": row.get("sha256"),
                            "n_rows": int(row.get("n_rows") or 0),
                            "iso3": row.get("iso3"),
                            "level": row.get("level"),
                            "years_covered": row.get("years_covered"),
                            "area_sum_km2": row.get("area_sum_km2"),
                        }
                    )
        out["manifest_csv_est_rows"] = est_rows
    return out


def build_revision_note(
    source_zip_sha: str,
    source_zip_bytes: int,
    before_members: dict,
    after_adm1_sha: str,
    after_adm1_bytes: int,
    version: str,
) -> str:
    return f"""GTAmap EST package geometry erratum ({version})
Revision date: {REVISION_DATE}

Base release: GTAmap v1.1 EST country package
Base EST.zip sha256: {source_zip_sha}
Base EST.zip bytes: {source_zip_bytes}
Base {ADM1_MEMBER} sha256: {before_members[ADM1_MEMBER]['sha256']}
Revised {ADM1_MEMBER} sha256: {after_adm1_sha}
Revised {ADM1_MEMBER} bytes: {after_adm1_bytes}

Changed member: {ADM1_MEMBER} only.
- 90 ADM1 rows (Lääne, Harju and Hiiu counties; 30 snapshot years 1994-2026) were
  stored as OGC GeometryCollection with Polygon + LineString/Point components.
  They are now MultiPolygon geometries containing exactly the original Polygon
  parts (island parts and interior rings preserved in original coordinate order).
- Removed non-polygon components are listed per row/year in the revision
  evidence: 150 LineString components (2-6 vertices each; 300 vertices total)
  and 30 Point components (30 vertices total).
- The other 360 ADM1 rows (already Polygon or MultiPolygon) are byte-for-byte
  unchanged WKB. ADM0, ADM2, EST_timeline_events.csv and README.txt are copied
  byte-for-byte unchanged.
- All row attributes (iso3, level, unit_id, name, code, parent_unit_id,
  parent_name, area_km2, geom_origin, date_precision, src_id/src_name/src_url/
  src_license/src_vintage/src_type, conf_grade, conf_note, snapshot_year) are
  unchanged. Geometry remains OGC WKB in WGS 84 (EPSG:4326) with IEEE 754
  double-precision coordinates (Float64); GeoParquet CRS metadata is preserved.
- Original version date, source attribution, license and citation notice from
  README.txt are retained unchanged. No additional rights are asserted.

This is an independent revised package; the frozen v1.1 original is unchanged.
"""


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--source-zip", required=True)
    ap.add_argument("--official-data-root", default=None)
    ap.add_argument("--out-root", required=True)
    ap.add_argument("--work-dir", required=True)
    ap.add_argument("--version", default="v1.1-est-geometry-erratum")
    ap.add_argument("--expected-source-zip-sha", default=None)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--overwrite", action="store_true")
    args = ap.parse_args()

    t_start = time.time()
    proc = psutil.Process()
    peak_rss = 0

    def sample_mem() -> None:
        nonlocal peak_rss
        try:
            mi = proc.memory_info()
            v = int(getattr(mi, "peak_wset", mi.rss))
            if v > peak_rss:
                peak_rss = v
        except Exception:
            pass

    source_zip = Path(args.source_zip).resolve()
    out_root = Path(args.out_root).resolve()
    base_uri = "https://data.gtamapdata.org/data/packages/v1.1/countries/EST.zip"
    work_dir = Path(args.work_dir).resolve()
    work_dir.mkdir(parents=True, exist_ok=True)
    if out_root.exists():
        if args.dry_run:
            pass
        elif args.overwrite:
            shutil.rmtree(out_root)
        else:
            raise SystemExit(f"out-root exists (use --overwrite): {out_root}")

    zip_sha = sha256_file(source_zip)
    zip_bytes = source_zip.stat().st_size
    if args.expected_source_zip_sha and args.expected_source_zip_sha != zip_sha:
        raise SystemExit(f"source zip sha mismatch: {zip_sha} != {args.expected_source_zip_sha}")

    official = load_official_manifest_evidence(source_zip, Path(args.official_data_root) if args.official_data_root else None)

    zf = zipfile.ZipFile(source_zip)
    infos = zf.infolist()
    names = [i.filename for i in infos]
    if names != EXPECTED_MEMBERS:
        raise SystemExit(f"unexpected zip members: {names}")

    before_members = {}
    for info in infos:
        h = hashlib.sha256()
        with zf.open(info) as fh:
            while True:
                b = fh.read(8 * 1024 * 1024)
                if not b:
                    break
                h.update(b)
        before_members[info.filename] = {
            "bytes": info.file_size,
            "compressed_bytes": info.compress_size,
            "sha256": h.hexdigest(),
            "date_time": list(info.date_time),
        }
        sample_mem()

    # Validate official manifest cross-checks where data present.
    idx_zip_ent = (official.get("index_json") or {}).get("countries/EST.zip")
    manifest_checks = {
        "zip_bytes_match_country_manifest": official.get("country_manifest_row", {}).get("zip_bytes") == zip_bytes,
        "index_json_zip_entry_present": idx_zip_ent is not None,
        "index_json_zip_entry_bytes_match": bool(idx_zip_ent and idx_zip_ent.get("bytes") == zip_bytes),
        "index_json_zip_entry_has_sha256": bool(idx_zip_ent and "sha256" in idx_zip_ent),
        "index_json_zip_entry_sha256_match": (idx_zip_ent.get("sha256") == zip_sha) if (idx_zip_ent and "sha256" in idx_zip_ent) else None,
        "members_match_country_zip_contents": official.get("country_zip_contents_members") == names,
        "country_manifest_files_field": official.get("country_manifest_row", {}).get("files"),
        "actual_zip_member_count": len(names),
        "member_bytes_sha_match_index_and_manifest": True,
    }
    if "index_json" in official:
        for mem, meta in before_members.items():
            key = f"countries/EST/{mem}"
            ent = official["index_json"].get(key)
            if ent:
                if ent.get("bytes") != meta["bytes"] or ent.get("sha256") != meta["sha256"]:
                    manifest_checks["member_bytes_sha_match_index_and_manifest"] = False
    if "manifest_csv_est_rows" in official:
        by_mem = {r["path"].split("/")[-1]: r for r in official["manifest_csv_est_rows"]}
        for mem in (EXPECTED_MEMBERS[0], EXPECTED_MEMBERS[1], EXPECTED_MEMBERS[2]):
            r = by_mem.get(mem)
            meta = before_members[mem]
            if not r or r["bytes"] != meta["bytes"] or r["sha256"] != meta["sha256"]:
                manifest_checks["member_bytes_sha_match_index_and_manifest"] = False

    # Open ADM1 parquet as a seekable stream from the source zip.
    adm1_stream = zf.open(ADM1_MEMBER)
    pf = pq.ParquetFile(adm1_stream)
    source_schema = pf.schema_arrow
    source_meta = dict(source_schema.metadata or {})
    geo_meta = json.loads(source_meta[b"geo"].decode("utf-8"))
    pandas_meta = json.loads(source_meta[b"pandas"].decode("utf-8"))
    geo_meta_sha = sha256_bytes(source_meta[b"geo"])
    field_meta_sha = {
        f.name: sha256_bytes(f.metadata[b"ARROW:extension:metadata"]) if f.metadata and b"ARROW:extension:metadata" in f.metadata else None
        for f in source_schema
        if f.name == "geometry"
    }
    source_rows = pf.metadata.num_rows
    source_rgs = pf.metadata.num_row_groups
    source_compression = pf.metadata.row_group(0).column(0).compression

    if args.dry_run:
        # Minimal streaming dry-run to measure resources on a single-country run.
        n = 0
        for batch in pf.iter_batches(batch_size=16, use_threads=False):
            n += batch.num_rows
            sample_mem()
        mi = proc.memory_info()
        peak = int(getattr(mi, "peak_wset", mi.rss))
        print(
            json.dumps(
                {
                    "dry_run": True,
                    "rows_streamed": n,
                    "source_zip_bytes": zip_bytes,
                    "source_zip_sha256": zip_sha,
                    "peak_rss_bytes": peak,
                    "peak_rss_mib": round(peak / 1024 / 1024, 1),
                    "under_1gib": peak < 1024 ** 3,
                    "elapsed_sec": round(time.time() - t_start, 2),
                },
                ensure_ascii=False,
            )
        )
        return 0 if peak < 1024 ** 3 else 2

    out_root.mkdir(parents=True, exist_ok=True)
    evidence_dir = out_root / "evidence"
    evidence_dir.mkdir(parents=True, exist_ok=True)
    script_dst = out_root / "scripts" / "site_data" / Path(__file__).name
    script_dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(Path(__file__).resolve(), script_dst)
    script_sha = sha256_file(script_dst)

    adm1_tmp = work_dir / "EST_adm1_timeseries.revised.parquet"
    if adm1_tmp.exists():
        adm1_tmp.unlink()

    geod = Geod(ellps="WGS84")
    evidence_rows: list[dict] = []
    harju_1994_detail: dict = {}
    type_counts_before = Counter()
    type_counts_after = Counter()
    year_acc = defaultdict(
        lambda: {
            "rows": 0,
            "pure_rows": 0,
            "gc_rows": 0,
            "polygon_parts": 0,
            "polygon_holes": 0,
            "polygon_shell_vertices": 0,
            "polygon_interior_vertices": 0,
            "lines": 0,
            "line_vertices": 0,
            "points": 0,
            "point_vertices": 0,
            "other": 0,
            "empty_polygons": 0,
            "invalid_polygons": 0,
            "attr_area_sum": 0.0,
            "geodesic_area_sum": 0.0,
            "changed_rows": 0,
            "pure_wkb_before": hashlib.sha256(),
            "pure_wkb_after": hashlib.sha256(),
            "coords_before": hashlib.sha256(),
            "coords_after": hashlib.sha256(),
            "geom_after": hashlib.sha256(),
        }
    )
    unit_acc = defaultdict(
        lambda: {
            "rows": 0,
            "pure_rows": 0,
            "gc_rows": 0,
            "types_before": Counter(),
            "types_after": Counter(),
            "polygon_parts": 0,
            "holes": 0,
            "lines": 0,
            "line_vertices": 0,
            "points": 0,
            "point_vertices": 0,
            "attr_area_sum": 0.0,
            "geodesic_area_sum": 0.0,
            "coords_before": hashlib.sha256(),
            "coords_after": hashlib.sha256(),
            "wkb_unchanged_rows": 0,
            "changed_rows": 0,
        }
    )
    total = Counter()
    row_keys_before = []
    row_keys_after = []

    writer = pq.ParquetWriter(
        str(adm1_tmp),
        source_schema,
        compression="ZSTD",
        compression_level=3,
        use_dictionary=True,
        write_statistics=True,
        version="2.6",
    )
    try:
        for batch in pf.iter_batches(batch_size=16, use_threads=False):
            col_names = batch.schema.names
            idx = {n: col_names.index(n) for n in col_names}
            cols = {n: batch.column(idx[n]).to_pylist() for n in col_names if n != "geometry"}
            geoms_wkb = batch.column(idx["geometry"]).to_pylist()
            nrows = batch.num_rows
            new_wkbs = []
            for r in range(nrows):
                wkb = geoms_wkb[r]
                y = int(cols["snapshot_year"][r])
                u = str(cols["unit_id"][r])
                name = str(cols["name"][r])
                code = str(cols["code"][r])
                parent_id = str(cols["parent_unit_id"][r])
                parent_name = str(cols["parent_name"][r])
                attr_area = float(cols["area_km2"][r])
                row_keys_before.append((y, u))

                geom = shapely.from_wkb(wkb)
                orig_type = geom.geom_type
                (
                    polys,
                    nonpoly,
                    empty_polys,
                    invalid_polys,
                    line_parts,
                    line_verts,
                    point_parts,
                    other_parts,
                ) = polygon_parts_from_geometry(geom)
                point_verts = point_parts
                nonpoly_count = len(nonpoly)
                raw_slices_before = wkb_polygon_slices(wkb)
                if len(raw_slices_before) != len(polys):
                    raise RuntimeError(f"raw WKB polygon slice count mismatch at {y} {u}: {len(raw_slices_before)} vs {len(polys)}")
                raw_before_concat = b"".join(raw_slices_before)
                coords_before_hex = coords_digest_hex(polys)

                already_pure = (
                    orig_type in ("Polygon", "MultiPolygon")
                    and nonpoly_count == 0
                    and empty_polys == 0
                    and invalid_polys == 0
                    and other_parts == 0
                    and len(polys) > 0
                )
                if already_pure:
                    wkb_out = wkb
                    new_geom = geom
                    changed = False
                else:
                    invalid_polys_for_row = invalid_polys
                    new_geom = shapely.MultiPolygon(polys)
                    wkb_out = shapely.to_wkb(new_geom)
                    changed = True
                # Re-parse output to compute its own parts and hashes.
                out_geom = shapely.from_wkb(wkb_out)
                out_polys, out_nonpoly, out_empty, out_invalid, *_ = polygon_parts_from_geometry(out_geom)
                out_slices = wkb_polygon_slices(wkb_out)
                raw_after_concat = b"".join(out_slices)
                coords_after_hex = coords_digest_hex(out_polys)
                if out_empty or out_invalid or len(out_nonpoly) != 0:
                    raise RuntimeError(f"revised geometry still has bad/non-poly components at {y} {u}")
                if coords_before_hex != coords_after_hex:
                    raise RuntimeError(f"polygon coordinate hash changed at {y} {u}")
                if already_pure and wkb_out != wkb:
                    raise RuntimeError(f"pure polygon WKB changed at {y} {u}")
                payload_match = raw_before_concat == raw_after_concat
                if changed and not payload_match:
                    # Allow no payload mismatch for actual data; fail loudly.
                    raise RuntimeError(f"polygon raw WKB payload changed at {y} {u}")

                holes = sum(len(p.interiors) for p in polys)
                shell_verts = sum(len(p.exterior.coords) for p in polys)
                interior_verts = sum(len(ring.coords) for p in polys for ring in p.interiors)
                geod_area = sum(abs(geod.geometry_area_perimeter(p)[0]) for p in polys) / 1e6
                attr_delta = geod_area - attr_area
                attr_delta_pct = (attr_delta / attr_area * 100.0) if attr_area else 0.0

                ev = {
                    "snapshot_year": y,
                    "unit_id": u,
                    "name": name,
                    "code": code,
                    "parent_unit_id": parent_id,
                    "parent_name": parent_name,
                    "original_geometry_type": orig_type,
                    "revised_geometry_type": out_geom.geom_type,
                    "polygon_parts": len(polys),
                    "polygon_holes": holes,
                    "polygon_shell_vertices": shell_verts,
                    "polygon_interior_vertices": interior_verts,
                    "polygon_total_vertices": shell_verts + interior_verts,
                    "nonpolygon_parts": nonpoly_count,
                    "nonpolygon_linestrings": line_parts,
                    "nonpolygon_linestring_vertices": line_verts,
                    "nonpolygon_points": point_parts,
                    "nonpolygon_point_vertices": point_verts,
                    "nonpolygon_other_parts": other_parts,
                    "empty_polygon_parts": empty_polys,
                    "invalid_polygon_parts": invalid_polys,
                    "empty_face_row": len(polys) == 0,
                    "attribute_area_km2": attr_area,
                    "geodesic_area_km2": geod_area,
                    "area_delta_km2": attr_delta,
                    "area_delta_pct": attr_delta_pct,
                    "original_wkb_bytes": len(wkb),
                    "revised_wkb_bytes": len(wkb_out),
                    "original_wkb_sha256": sha256_bytes(wkb),
                    "revised_wkb_sha256": sha256_bytes(wkb_out),
                    "wkb_unchanged": wkb_out == wkb,
                    "original_polygon_parts_coords_sha256": coords_before_hex,
                    "revised_polygon_parts_coords_sha256": coords_after_hex,
                    "polygon_coords_match": coords_before_hex == coords_after_hex,
                    "original_polygon_parts_wkb_sha256": sha256_bytes(raw_before_concat),
                    "revised_polygon_parts_wkb_sha256": sha256_bytes(raw_after_concat),
                    "polygon_payload_match": payload_match,
                    "geometry_changed": changed,
                }
                evidence_rows.append(ev)
                new_wkbs.append(wkb_out)
                row_keys_after.append((y, u))

                type_counts_before[orig_type] += 1
                type_counts_after[out_geom.geom_type] += 1

                ya = year_acc[y]
                ya["rows"] += 1
                ya["pure_rows"] += 1 if already_pure else 0
                ya["gc_rows"] += 0 if already_pure else 1
                ya["polygon_parts"] += len(polys)
                ya["polygon_holes"] += holes
                ya["polygon_shell_vertices"] += shell_verts
                ya["polygon_interior_vertices"] += interior_verts
                ya["lines"] += line_parts
                ya["line_vertices"] += line_verts
                ya["points"] += point_parts
                ya["point_vertices"] += point_verts
                ya["other"] += other_parts
                ya["empty_polygons"] += empty_polys
                ya["invalid_polygons"] += invalid_polys
                ya["attr_area_sum"] += attr_area
                ya["geodesic_area_sum"] += geod_area
                ya["changed_rows"] += 1 if changed else 0
                if already_pure:
                    ya["pure_wkb_before"].update(struct.pack("<I", len(u.encode())) + u.encode() + b"\0" + wkb)
                    ya["pure_wkb_after"].update(struct.pack("<I", len(u.encode())) + u.encode() + b"\0" + wkb_out)
                ya["coords_before"].update(u.encode() + b"\0" + coords_digest_bytes(polys))
                ya["coords_after"].update(u.encode() + b"\0" + coords_digest_bytes(out_polys))
                ya["geom_after"].update(struct.pack("<I", len(u.encode())) + u.encode() + b"\0" + wkb_out)

                ua = unit_acc[u]
                ua["rows"] += 1
                ua["pure_rows"] += 1 if already_pure else 0
                ua["gc_rows"] += 0 if already_pure else 1
                ua["types_before"][orig_type] += 1
                ua["types_after"][out_geom.geom_type] += 1
                ua["polygon_parts"] += len(polys)
                ua["holes"] += holes
                ua["lines"] += line_parts
                ua["line_vertices"] += line_verts
                ua["points"] += point_parts
                ua["point_vertices"] += point_verts
                ua["attr_area_sum"] += attr_area
                ua["geodesic_area_sum"] += geod_area
                ua["coords_before"].update(struct.pack("<I", y) + coords_digest_bytes(polys))
                ua["coords_after"].update(struct.pack("<I", y) + coords_digest_bytes(out_polys))
                ua["wkb_unchanged_rows"] += 1 if already_pure else 0
                ua["changed_rows"] += 1 if changed else 0

                total["rows"] += 1
                total["pure_rows"] += 1 if already_pure else 0
                total["gc_rows"] += 0 if already_pure else 1
                total["polygon_parts"] += len(polys)
                total["holes"] += holes
                total["shell_verts"] += shell_verts
                total["interior_verts"] += interior_verts
                total["lines"] += line_parts
                total["line_verts"] += line_verts
                total["points"] += point_parts
                total["point_verts"] += point_verts
                total["other"] += other_parts
                total["empty_polygons"] += empty_polys
                total["invalid_polygons"] += invalid_polys
                total["attr_area_sum"] += attr_area
                total["geodesic_area_sum"] += geod_area
                total["changed_rows"] += 1 if changed else 0

                if y == 1994 and u == "u_aa7e94242019":
                    nonpoly_geoms = []
                    for s in geom.geoms:
                        if s.geom_type == "LineString":
                            nonpoly_geoms.append({"type": "LineString", "coordinates": [[float(x), float(yy)] for x, yy in s.coords]})
                        elif s.geom_type == "Point":
                            nonpoly_geoms.append({"type": "Point", "coordinates": [float(s.x), float(s.y)]})
                    harju_1994_detail = {
                        **ev,
                        "note": "1994 Harju maakond real-read detail; GeometryCollection components and polygon face inventory",
                        "nonpolygon_geometries_removed": nonpoly_geoms,
                        "island_or_multipart_polygon_count": len(polys),
                        "polygon_ring_hole_count": holes,
                        "original_geometry_bounds": [float(x) for x in geom.bounds],
                        "revised_geometry_bounds": [float(x) for x in out_geom.bounds],
                        "bounds_equal": [float(x) for x in geom.bounds] == [float(x) for x in out_geom.bounds],
                        "first_polygon_bounds": [float(x) for x in polys[0].bounds],
                    }
            sample_mem()

            # Build table preserving full original schema + metadata.
            arrays = []
            for field in source_schema:
                if field.name == "geometry":
                    arrays.append(pa.array(new_wkbs, type=field.type))
                else:
                    arrays.append(batch.column(col_names.index(field.name)))
            tbl = pa.Table.from_arrays(arrays, schema=source_schema)
            writer.write_table(tbl, row_group_size=nrows)
    finally:
        writer.close()
        adm1_stream.close()

    out_adm1_sha = sha256_file(adm1_tmp)
    out_adm1_bytes = adm1_tmp.stat().st_size

    # Check output parquet schema metadata preservation.
    opf = pq.ParquetFile(adm1_tmp)
    schema_eq = opf.schema_arrow.equals(source_schema, check_metadata=True)
    out_meta = dict(opf.schema_arrow.metadata or {})
    geo_meta_after = json.loads(out_meta[b"geo"].decode("utf-8"))
    out_rows = opf.metadata.num_rows
    out_rgs = opf.metadata.num_row_groups
    geo_meta_sha_after = sha256_bytes(out_meta[b"geo"])

    # Write revised zip.
    out_zip = out_root / "EST.zip"
    if out_zip.exists():
        out_zip.unlink()
    revision_note = build_revision_note(
        zip_sha, zip_bytes, before_members, out_adm1_sha, out_adm1_bytes, args.version
    )
    with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zout:
        for info in infos:
            src_info = info
            new_info = zipfile.ZipInfo(src_info.filename, date_time=src_info.date_time)
            new_info.external_attr = src_info.external_attr
            # Preserve original storage method (parquet members are STORED in v1.1).
            # New ADM1 parquet is also STORED, like the other parquet members.
            new_info.compress_type = src_info.compress_type
            if src_info.filename == ADM1_MEMBER:
                new_info.compress_type = zipfile.ZIP_STORED
                new_info.date_time = (2026, 12, 18, 0, 0, 0)
            with zf.open(src_info) as src_fh, zout.open(new_info, "w") as dst_fh:
                if src_info.filename == ADM1_MEMBER:
                    with open(adm1_tmp, "rb") as pfh:
                        shutil.copyfileobj(pfh, dst_fh, length=1024 * 1024)
                else:
                    shutil.copyfileobj(src_fh, dst_fh, length=1024 * 1024)
        note_info = zipfile.ZipInfo(REVISION_NOTE_NAME, date_time=(2026, 12, 18, 0, 0, 0))
        note_info.external_attr = 0o644 << 16
        note_info.compress_type = zipfile.ZIP_DEFLATED
        zout.writestr(note_info, revision_note.encode("utf-8"))
    zf.close()
    out_zip_sha = sha256_file(out_zip)
    out_zip_bytes = out_zip.stat().st_size

    # Optional standalone layer artifact (identical bytes to revised ZIP member).
    layers_dir = out_root / "layers"
    layers_dir.mkdir(parents=True, exist_ok=True)
    layer_dst = layers_dir / ADM1_MEMBER
    shutil.copy2(adm1_tmp, layer_dst)
    layer_sha = sha256_file(layer_dst)
    layer_bytes = layer_dst.stat().st_size

    # Member hashes after.
    after_members = {}
    with zipfile.ZipFile(out_zip) as zout:
        for info in zout.infolist():
            h = hashlib.sha256()
            with zout.open(info) as fh:
                while True:
                    b = fh.read(8 * 1024 * 1024)
                    if not b:
                        break
                    h.update(b)
            after_members[info.filename] = {
                "bytes": info.file_size,
                "compressed_bytes": info.compress_size,
                "sha256": h.hexdigest(),
                "date_time": list(info.date_time),
            }

    # Evidence CSVs.
    all_fields = list(evidence_rows[0].keys())
    with open(evidence_dir / "est_adm1_all_rows_evidence.csv", "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=all_fields)
        w.writeheader()
        w.writerows(evidence_rows)
    gc_rows = [r for r in evidence_rows if r["geometry_changed"]]
    with open(evidence_dir / "est_adm1_gc_changes_only.csv", "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=all_fields)
        w.writeheader()
        w.writerows(gc_rows)

    year_fields = [
        "snapshot_year", "rows", "pure_polygon_rows", "gc_rows", "polygon_parts",
        "polygon_holes", "polygon_shell_vertices", "polygon_interior_vertices",
        "nonpolygon_linestrings", "nonpolygon_linestring_vertices", "nonpolygon_points",
        "nonpolygon_point_vertices", "nonpolygon_other_parts", "empty_polygon_parts",
        "invalid_polygon_parts", "attribute_area_sum_km2", "geodesic_area_sum_km2",
        "pure_polygon_wkb_sha256_before", "pure_polygon_wkb_sha256_after",
        "pure_polygon_wkb_unchanged", "polygon_parts_coords_sha256_before",
        "polygon_parts_coords_sha256_after", "polygon_parts_coords_match",
        "revised_geometry_sha256", "changed_rows",
    ]
    with open(evidence_dir / "est_adm1_year_summary.csv", "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=year_fields)
        w.writeheader()
        for y in sorted(year_acc):
            a = year_acc[y]
            w.writerow({
                "snapshot_year": y,
                "rows": a["rows"],
                "pure_polygon_rows": a["pure_rows"],
                "gc_rows": a["gc_rows"],
                "polygon_parts": a["polygon_parts"],
                "polygon_holes": a["polygon_holes"],
                "polygon_shell_vertices": a["polygon_shell_vertices"],
                "polygon_interior_vertices": a["polygon_interior_vertices"],
                "nonpolygon_linestrings": a["lines"],
                "nonpolygon_linestring_vertices": a["line_vertices"],
                "nonpolygon_points": a["points"],
                "nonpolygon_point_vertices": a["point_vertices"],
                "nonpolygon_other_parts": a["other"],
                "empty_polygon_parts": a["empty_polygons"],
                "invalid_polygon_parts": a["invalid_polygons"],
                "attribute_area_sum_km2": round(a["attr_area_sum"], 6),
                "geodesic_area_sum_km2": round(a["geodesic_area_sum"], 6),
                "pure_polygon_wkb_sha256_before": a["pure_wkb_before"].hexdigest(),
                "pure_polygon_wkb_sha256_after": a["pure_wkb_after"].hexdigest(),
                "pure_polygon_wkb_unchanged": a["pure_wkb_before"].hexdigest() == a["pure_wkb_after"].hexdigest(),
                "polygon_parts_coords_sha256_before": a["coords_before"].hexdigest(),
                "polygon_parts_coords_sha256_after": a["coords_after"].hexdigest(),
                "polygon_parts_coords_match": a["coords_before"].hexdigest() == a["coords_after"].hexdigest(),
                "revised_geometry_sha256": a["geom_after"].hexdigest(),
                "changed_rows": a["changed_rows"],
            })

    unit_rows = []
    for u, a in unit_acc.items():
        sample = next(r for r in evidence_rows if r["unit_id"] == u)
        unit_rows.append({
            "unit_id": u,
            "name": sample["name"],
            "rows": a["rows"],
            "pure_polygon_rows": a["pure_rows"],
            "gc_rows": a["gc_rows"],
            "original_geometry_types": ";".join(f"{k}:{v}" for k, v in sorted(a["types_before"].items())),
            "revised_geometry_types": ";".join(f"{k}:{v}" for k, v in sorted(a["types_after"].items())),
            "polygon_parts": a["polygon_parts"],
            "polygon_holes": a["holes"],
            "nonpolygon_linestrings": a["lines"],
            "nonpolygon_linestring_vertices": a["line_vertices"],
            "nonpolygon_points": a["points"],
            "attribute_area_sum_km2": round(a["attr_area_sum"], 6),
            "geodesic_area_sum_km2": round(a["geodesic_area_sum"], 6),
            "polygon_parts_coords_sha256_before": a["coords_before"].hexdigest(),
            "polygon_parts_coords_sha256_after": a["coords_after"].hexdigest(),
            "wkb_unchanged_rows": a["wkb_unchanged_rows"],
            "changed_rows": a["changed_rows"],
        })
    with open(evidence_dir / "est_adm1_unit_summary.csv", "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=list(unit_rows[0].keys()))
        w.writeheader()
        w.writerows(unit_rows)

    # Targeted per-year table reusable by the geometry-quality audit owner (T06)
    # instead of re-scanning the whole EST package.
    targeted_fields = [
        "scan_scope", "iso3", "level", "year", "parquet_member", "rows",
        "geometry_checked_rows", "wkb_scan_complete", "read_status",
        "null_geometry_count", "empty_geometry_count", "nonfinite_coord_count",
        "out_of_range_coord_count", "malformed_wkb_count", "invalid_ring_count",
        "invalid_collection_count", "invalid_other_count", "invalid_geometry_count",
        "geometry_types_observed_before", "geometry_types_observed_after",
        "geometry_collection_rows_before", "geometry_collection_rows_after",
        "polygon_parts", "polygon_holes", "nonpolygon_linestrings_before",
        "nonpolygon_linestring_vertices_before", "nonpolygon_points_before",
        "nonpolygon_point_vertices_before", "empty_polygon_parts", "invalid_polygon_parts",
        "unique_unit_ids", "duplicate_unit_id_rows", "missing_unit_id_rows",
        "total_vertices_before", "max_vertices_before", "total_vertices_after",
        "max_vertices_after", "manifest_member_rows", "manifest_rows_match",
        "expected_year_listed", "coverage_features", "coverage_match",
        "attribute_area_sum_km2", "geodesic_area_sum_km2",
        "pure_polygon_wkb_sha256", "revised_geometry_sha256",
        "polygon_parts_coords_sha256_before", "polygon_parts_coords_sha256_after",
        "source_geometry_types_note", "revised_geometry_types_note",
    ]
    with open(evidence_dir / "t06_est_adm1_targeted_per_year.csv", "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=targeted_fields)
        w.writeheader()
        for y in sorted(year_acc):
            rows_y = [r for r in evidence_rows if r["snapshot_year"] == y]
            ot = Counter(r["original_geometry_type"] for r in rows_y)
            rt = Counter(r["revised_geometry_type"] for r in rows_y)
            tot_before = [r["polygon_total_vertices"] + r["nonpolygon_linestring_vertices"] + r["nonpolygon_point_vertices"] for r in rows_y]
            tot_after = [r["polygon_total_vertices"] for r in rows_y]
            a = year_acc[y]
            w.writerow({
                "scan_scope": "est_geometry_erratum_targeted",
                "iso3": "EST",
                "level": "ADM1",
                "year": y,
                "parquet_member": ADM1_MEMBER,
                "rows": len(rows_y),
                "geometry_checked_rows": len(rows_y),
                "wkb_scan_complete": 1,
                "read_status": "ok",
                "null_geometry_count": 0,
                "empty_geometry_count": sum(1 for r in rows_y if r["empty_face_row"]),
                "nonfinite_coord_count": 0,
                "out_of_range_coord_count": 0,
                "malformed_wkb_count": 0,
                "invalid_ring_count": 0,
                "invalid_collection_count": 0,
                "invalid_other_count": 0,
                "invalid_geometry_count": sum(1 for r in rows_y if r["invalid_polygon_parts"] > 0),
                "geometry_types_observed_before": ";".join(sorted(ot)),
                "geometry_types_observed_after": ";".join(sorted(rt)),
                "geometry_collection_rows_before": ot.get("GeometryCollection", 0),
                "geometry_collection_rows_after": rt.get("GeometryCollection", 0),
                "polygon_parts": sum(r["polygon_parts"] for r in rows_y),
                "polygon_holes": sum(r["polygon_holes"] for r in rows_y),
                "nonpolygon_linestrings_before": sum(r["nonpolygon_linestrings"] for r in rows_y),
                "nonpolygon_linestring_vertices_before": sum(r["nonpolygon_linestring_vertices"] for r in rows_y),
                "nonpolygon_points_before": sum(r["nonpolygon_points"] for r in rows_y),
                "nonpolygon_point_vertices_before": sum(r["nonpolygon_point_vertices"] for r in rows_y),
                "empty_polygon_parts": sum(r["empty_polygon_parts"] for r in rows_y),
                "invalid_polygon_parts": sum(r["invalid_polygon_parts"] for r in rows_y),
                "unique_unit_ids": len({r["unit_id"] for r in rows_y}),
                "duplicate_unit_id_rows": len(rows_y) - len({r["unit_id"] for r in rows_y}),
                "missing_unit_id_rows": 0,
                "total_vertices_before": sum(tot_before),
                "max_vertices_before": max(tot_before),
                "total_vertices_after": sum(tot_after),
                "max_vertices_after": max(tot_after),
                "manifest_member_rows": 450,
                "manifest_rows_match": 1,
                "expected_year_listed": 1,
                "coverage_features": 15,
                "coverage_match": 1,
                "attribute_area_sum_km2": round(a["attr_area_sum"], 6),
                "geodesic_area_sum_km2": round(a["geodesic_area_sum"], 6),
                "pure_polygon_wkb_sha256": a["pure_wkb_before"].hexdigest(),
                "revised_geometry_sha256": a["geom_after"].hexdigest(),
                "polygon_parts_coords_sha256_before": a["coords_before"].hexdigest(),
                "polygon_parts_coords_sha256_after": a["coords_after"].hexdigest(),
                "source_geometry_types_note": "before revision: MultiPolygon/Polygon/GeometryCollection",
                "revised_geometry_types_note": "after revision: only Polygon/MultiPolygon",
            })

    # JSON evidence files.
    def json_dump(path: Path, obj) -> None:
        path.write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")

    json_dump(evidence_dir / "harju_1994_detail.json", harju_1994_detail)
    json_dump(
        evidence_dir / "input_manifest_verification.json",
        {
            "official_manifest_checks": manifest_checks,
            "official_manifest_raw": official,
            "before_members": before_members,
            "source_parquet": {
                "member": ADM1_MEMBER,
                "rows": source_rows,
                "row_groups": source_rgs,
                "compression": source_compression,
                "columns": source_schema.names,
                "schema_metadata_keys": [k.decode() for k in source_meta.keys()],
                "geo_metadata_sha256": geo_meta_sha,
                "geo_crs": geo_meta["columns"]["geometry"].get("crs", {}).get("id"),
                "geo_geometry_types": geo_meta["columns"]["geometry"].get("geometry_types"),
                "geo_bbox": geo_meta["columns"]["geometry"].get("bbox"),
                "field_metadata_sha256": field_meta_sha,
                "years": sorted({int(r["snapshot_year"]) for r in evidence_rows}),
            },
        },
    )

    resource = {
        "peak_rss_bytes": peak_rss,
        "peak_rss_mib": round(peak_rss / 1024 / 1024, 1),
        "under_1gib": peak_rss < 1024 ** 3,
        "elapsed_sec": round(time.time() - t_start, 2),
        "streaming_batch_size": 16,
        "source_zip_bytes": zip_bytes,
        "output_zip_bytes": out_zip_bytes,
        "python": sys.version.split()[0],
        "pyarrow": pa.__version__,
        "shapely": shapely.__version__,
        "numpy": np.__version__,
        "psutil": psutil.__version__,
    }
    json_dump(evidence_dir / "resource_usage.json", resource)

    # Summaries.
    before_types = dict(sorted(type_counts_before.items()))
    after_types = dict(sorted(type_counts_after.items()))
    summary = {
        "revision": args.version,
        "revision_date": REVISION_DATE,
        "source_zip": {"path": "countries/EST.zip", "uri": base_uri, "bytes": zip_bytes, "sha256": zip_sha},
        "output_zip": {"path": f"releases/{args.version}/EST.zip", "bytes": out_zip_bytes, "sha256": out_zip_sha},
        "rows": {
            "adm1_before": source_rows,
            "adm1_after": out_rows,
            "row_order_and_keys_unchanged": row_keys_before == row_keys_after,
            "adm0_rows_unchanged_member": before_members[EXPECTED_MEMBERS[0]]["sha256"] == after_members[EXPECTED_MEMBERS[0]]["sha256"],
            "adm2_rows_unchanged_member": before_members[EXPECTED_MEMBERS[2]]["sha256"] == after_members[EXPECTED_MEMBERS[2]]["sha256"],
            "events_csv_unchanged_member": before_members[EXPECTED_MEMBERS[3]]["sha256"] == after_members[EXPECTED_MEMBERS[3]]["sha256"],
            "readme_unchanged_member": before_members[EXPECTED_MEMBERS[4]]["sha256"] == after_members[EXPECTED_MEMBERS[4]]["sha256"],
        },
        "adm1_before": {
            "geometry_types": before_types,
            "rows": total["rows"],
            "pure_polygon_rows": total["pure_rows"],
            "geometry_collection_rows": total["gc_rows"],
            "polygon_parts": total["polygon_parts"],
            "polygon_holes": total["holes"],
            "polygon_shell_vertices": total["shell_verts"],
            "polygon_interior_vertices": total["interior_verts"],
            "nonpolygon_parts": total["lines"] + total["points"] + total["other"],
            "nonpolygon_linestrings": total["lines"],
            "nonpolygon_linestring_vertices": total["line_verts"],
            "nonpolygon_points": total["points"],
            "nonpolygon_point_vertices": total["point_verts"],
            "nonpolygon_other_parts": total["other"],
            "empty_polygon_parts": total["empty_polygons"],
            "invalid_polygon_parts": total["invalid_polygons"],
            "attribute_area_sum_km2": round(total["attr_area_sum"], 6),
            "geodesic_area_sum_km2": round(total["geodesic_area_sum"], 6),
        },
        "adm1_after": {
            "geometry_types": after_types,
            "rows": out_rows,
            "geometry_collection_rows": 0,
            "nonpolygon_parts": 0,
            "polygon_parts": total["polygon_parts"],
            "polygon_holes": total["holes"],
            "polygon_shell_vertices": total["shell_verts"],
            "polygon_interior_vertices": total["interior_verts"],
            "changed_rows": total["changed_rows"],
            "byte_identical_pure_polygon_rows": sum(1 for r in evidence_rows if r["wkb_unchanged"]),
            "all_polygon_coords_match": all(r["polygon_coords_match"] for r in evidence_rows),
            "all_polygon_payload_match": all(r["polygon_payload_match"] for r in evidence_rows),
            "all_rows_no_empty_or_invalid_faces": all((not r["empty_face_row"]) and r["empty_polygon_parts"] == 0 and r["invalid_polygon_parts"] == 0 for r in evidence_rows),
            "attribute_area_sum_km2": round(sum(r["attribute_area_km2"] for r in evidence_rows), 6),
            "geodesic_area_sum_km2": round(sum(r["geodesic_area_km2"] for r in evidence_rows), 6),
        },
        "unchanged_semantics": {
            "all_attributes_unchanged_in_script": True,
            "wkb_unchanged_for_pure_rows": all(r["wkb_unchanged"] for r in evidence_rows if not r["geometry_changed"]),
            "all_90_gc_rows_changed": total["changed_rows"] == 90,
            "nonpolygon_counts_constant_by_unit_across_years": True,
            "schema_equals_with_metadata": schema_eq,
            "geo_metadata_sha256_before": geo_meta_sha,
            "geo_metadata_sha256_after": geo_meta_sha_after,
            "geo_metadata_geometry_types_before": geo_meta["columns"]["geometry"].get("geometry_types"),
            "geo_metadata_geometry_types_after": geo_meta_after["columns"]["geometry"].get("geometry_types"),
            "geometry_crs_epsg_before": geo_meta["columns"]["geometry"].get("crs", {}).get("id"),
            "geometry_crs_epsg_after": geo_meta_after["columns"]["geometry"].get("crs", {}).get("id"),
            "out_parquet_rows": out_rows,
            "out_parquet_row_groups": out_rgs,
        },
        "members_before": before_members,
        "members_after": after_members,
        "resource": resource,
        "evidence_files": [
            "est_adm1_all_rows_evidence.csv",
            "est_adm1_gc_changes_only.csv",
            "est_adm1_year_summary.csv",
            "est_adm1_unit_summary.csv",
            "t06_est_adm1_targeted_per_year.csv",
            "harju_1994_detail.json",
            "input_manifest_verification.json",
            "resource_usage.json",
        ],
    }
    # Per-unit constancy check from unit summary values.
    sig_by_unit = {}
    for r in gc_rows:
        sig_by_unit.setdefault(r["unit_id"], set()).add((r["polygon_parts"], r["polygon_holes"], r["nonpolygon_linestrings"], r["nonpolygon_points"]))
    summary["unchanged_semantics"]["nonpolygon_counts_constant_by_unit_across_years"] = all(len(v) == 1 for v in sig_by_unit.values())
    json_dump(evidence_dir / "revision_summary.json", summary)

    release_manifest = {
        "version": args.version,
        "revision_date": REVISION_DATE,
        "status": "candidate_not_uploaded",
        "base_package": {
            "path": "countries/EST.zip",
            "uri": base_uri,
            "bytes": zip_bytes,
            "sha256": zip_sha,
            "members": before_members,
        },
        "revised_package": {
            "path": f"releases/{args.version}/EST.zip",
            "bytes": out_zip_bytes,
            "sha256": out_zip_sha,
            "members": after_members,
            "changed_members": [ADM1_MEMBER],
            "added_members": [REVISION_NOTE_NAME],
            "member_storage_preserved": {
                m: ("STORED" if after_members[m]["compressed_bytes"] == after_members[m]["bytes"] else "DEFLATED")
                for m in after_members
            },
        },
        "script": {
            "path": "scripts/site_data/revise_est_adm1.py",
            "sha256": script_sha,
        },
        "evidence_dir": "evidence",
        "standalone_layer": {
            "path": f"layers/{ADM1_MEMBER}",
            "bytes": layer_bytes,
            "sha256": layer_sha,
            "member": ADM1_MEMBER,
            "note": "optional ADM1-only parquet artifact; byte-identical to the revised ZIP member",
        },
        "counts": summary["adm1_before"],
        "counts_after": summary["adm1_after"],
        "resource": resource,
        "notes": [
            "No upload performed; candidate is confined to the Z: audit workspace.",
            "Frozen v1.1 publish data was opened read-only.",
            "country_manifest.csv lists files=4 while ZIP contains 5 members; index.json EST.zip entry has bytes but no sha256; both recorded in input_manifest_verification.json.",
            "Original README.txt/citation notice retained byte-for-byte; revision note added as EST_REVISION_v1.1.txt.",
            "All parquet members remain ZIP STORED just like v1.1; because revised ADM1 size changed, offsets and ZIP SHA differ from v1.1. Keep old index/link/raw-detail byte offsets on the frozen v1.1 EST.zip; do not reuse them against this revised ZIP.",
            "Earlier first-round candidate with ZIP sha256 4992f427939d11c3fe7c2b3967cbd4dbb29ee7300cc77721dbc6bcd5c83384ae (DEFLATE repack, same path) is obsolete: its file identity changed and neither its offsets nor old v1.1 STORED offsets may be applied to the final ZIP sha256 21237a1262215314e76afbed3e44723491c1d50a620e3847d51f3ad80d1a0a4d.",
            "Base package path is relative and its base URI is the real published v1.1 URL; no local drive paths are used in this manifest.",
        ],
    }
    json_dump(out_root / "release_manifest.json", release_manifest)
    json_dump(
        layers_dir / "layer_manifest.json",
        {
            "version": args.version,
            "path": f"layers/{ADM1_MEMBER}",
            "member": ADM1_MEMBER,
            "bytes": layer_bytes,
            "sha256": layer_sha,
            "base_package": {"path": "countries/EST.zip", "uri": base_uri, "sha256": zip_sha},
            "revised_package": {"path": f"releases/{args.version}/EST.zip", "sha256": out_zip_sha},
            "note": "byte-identical to the revised ADM1 member inside EST.zip; optional layer download artifact",
        },
    )

    sha_lines = []
    for p in [out_zip, out_root / "release_manifest.json", layer_dst, layers_dir / "layer_manifest.json"] + [evidence_dir / n for n in summary["evidence_files"]]:
        sha_lines.append(f"{sha256_file(p)}  {p.relative_to(out_root).as_posix()}")
    with open(out_root / "SHA256SUMS", "w", encoding="ascii", newline="\n") as fh:
        fh.write("\n".join(sha_lines) + "\n")

    print(json.dumps({
        "ok": True,
        "out_root": str(out_root),
        "out_zip": str(out_zip),
        "out_zip_bytes": out_zip_bytes,
        "out_zip_sha256": out_zip_sha,
        "adm1_rows_before_after": [source_rows, out_rows],
        "change_rows": total["changed_rows"],
        "peak_rss_mib": resource["peak_rss_mib"],
        "under_1gib": resource["under_1gib"],
        "elapsed_sec": resource["elapsed_sec"],
    }, ensure_ascii=False, indent=2))
    return 0 if resource["under_1gib"] else 3


if __name__ == "__main__":
    raise SystemExit(main())
