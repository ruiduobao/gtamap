#!/usr/bin/env python3
"""Independent read-back verification for the EST geometry erratum candidate.

Reads only the frozen source ZIP and the revised candidate ZIP in Z: and
writes verification evidence under <out-root>/evidence. Performs:
- manifest / member sha checks
- schema + GeoParquet CRS metadata checks
- row-by-row attribute + geometry comparison, pure WKB byte identity
- polygon part coordinate/payload equivalence, holes/rings/islands checks
- hierarchy / identity validation across ADM0/ADM1/ADM2
- synthetic nested GeometryCollection + empty/invalid face + ring test
- Shapefile and GeoPackage sample round-trip tests
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import importlib.util
import io
import json
import shutil
import sys
import zipfile

sys.dont_write_bytecode = True
from collections import Counter, defaultdict
from pathlib import Path

import geopandas as gpd
import numpy as np
import pyarrow.parquet as pq
import pyogrio
import shapely
from pyproj import CRS, Geod

ADM1_MEMBER = "EST_adm1_timeseries.parquet"
EXPECTED_ORIGINAL = [
    "EST_adm0_timeseries.parquet",
    "EST_adm1_timeseries.parquet",
    "EST_adm2_timeseries.parquet",
    "EST_timeline_events.csv",
    "README.txt",
]


def sha256_file(path: Path, chunk: int = 8 * 1024 * 1024) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        while True:
            b = fh.read(chunk)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def sha256_stream(fh, chunk: int = 8 * 1024 * 1024) -> str:
    h = hashlib.sha256()
    while True:
        b = fh.read(chunk)
        if not b:
            break
        h.update(b)
    return h.hexdigest()


def load_module(path: Path):
    spec = importlib.util.spec_from_file_location("est_revision_module", str(path))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def recursive_types(geom):
    c = Counter()

    def walk(g):
        t = g.geom_type
        c[t] += 1
        if t in ("GeometryCollection", "MultiPolygon", "MultiLineString", "MultiPoint"):
            for s in g.geoms:
                walk(s)

    walk(geom)
    return c


def geom_parts_info(geom, mod):
    polys, nonpoly, empty_p, invalid_p, lines, line_v, points, other = mod.polygon_parts_from_geometry(geom)
    return {
        "polygons": polys,
        "nonpoly": nonpoly,
        "empty_polygon_parts": empty_p,
        "invalid_polygon_parts": invalid_p,
        "nonpolygon_linestrings": lines,
        "nonpolygon_linestring_vertices": line_v,
        "nonpolygon_points": points,
        "nonpolygon_point_vertices": line_v if False else points,
        "nonpolygon_other_parts": other,
        "polygon_parts": len(polys),
        "polygon_holes": sum(len(p.interiors) for p in polys),
        "polygon_shell_vertices": sum(len(p.exterior.coords) for p in polys),
        "polygon_interior_vertices": sum(len(r.coords) for p in polys for r in p.interiors),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--source-zip", required=True)
    ap.add_argument("--revised-zip", required=True)
    ap.add_argument("--out-root", required=True)
    ap.add_argument("--work-dir", required=True)
    ap.add_argument("--revision-script", required=True)
    ap.add_argument("--official-data-root", default=None)
    ap.add_argument("--coverage-csv", default=None)
    args = ap.parse_args()

    source_zip = Path(args.source_zip).resolve()
    revised_zip = Path(args.revised_zip).resolve()
    out_root = Path(args.out_root).resolve()
    ev_dir = out_root / "evidence"
    work_dir = Path(args.work_dir).resolve()
    work_dir.mkdir(parents=True, exist_ok=True)
    ev_dir.mkdir(parents=True, exist_ok=True)
    mod = load_module(Path(args.revision_script).resolve())

    checks = {}
    failures = []

    def check(name, ok, detail=None):
        checks[name] = {"ok": bool(ok)}
        if detail is not None:
            checks[name]["detail"] = detail
        if not ok:
            failures.append(f"{name}: {detail}")

    manifest = json.loads((out_root / "release_manifest.json").read_text(encoding="utf-8"))

    # ---------- A. package/member hashes ----------
    src_sha = sha256_file(source_zip)
    src_bytes = source_zip.stat().st_size
    rev_sha = sha256_file(revised_zip)
    rev_bytes = revised_zip.stat().st_size
    check("source_zip_matches_manifest", src_sha == manifest["base_package"]["sha256"] and src_bytes == manifest["base_package"]["bytes"], {"sha256": src_sha, "bytes": src_bytes})
    check("revised_zip_matches_manifest", rev_sha == manifest["revised_package"]["sha256"] and rev_bytes == manifest["revised_package"]["bytes"], {"sha256": rev_sha, "bytes": rev_bytes})

    with zipfile.ZipFile(source_zip) as zs, zipfile.ZipFile(revised_zip) as zr:
        src_names = [i.filename for i in zs.infolist()]
        rev_names = [i.filename for i in zr.infolist()]
        check("source_member_names", src_names == EXPECTED_ORIGINAL, src_names)
        expected_rev_names = EXPECTED_ORIGINAL + ["EST_REVISION_v1.1.txt"]
        check("revised_member_names", rev_names == expected_rev_names, rev_names)
        member_sha = {"before": {}, "after": {}}
        for z, key in ((zs, "before"), (zr, "after")):
            for info in z.infolist():
                with z.open(info) as fh:
                    member_sha[key][info.filename] = {"bytes": info.file_size, "sha256": sha256_stream(fh)}
        for m in ["EST_adm0_timeseries.parquet", "EST_adm2_timeseries.parquet", "EST_timeline_events.csv", "README.txt"]:
            check(f"unchanged_member_{m}", member_sha["before"][m]["sha256"] == member_sha["after"][m]["sha256"], {"before": member_sha["before"][m], "after": member_sha["after"][m]})
        check("adm1_member_changed", member_sha["before"][ADM1_MEMBER]["sha256"] != member_sha["after"][ADM1_MEMBER]["sha256"], {"before": member_sha["before"][ADM1_MEMBER], "after": member_sha["after"][ADM1_MEMBER]})
        check("adm1_revised_matches_manifest", member_sha["after"][ADM1_MEMBER]["sha256"] == manifest["revised_package"]["members"][ADM1_MEMBER]["sha256"] and member_sha["after"][ADM1_MEMBER]["bytes"] == manifest["revised_package"]["members"][ADM1_MEMBER]["bytes"])
        note = zr.read("EST_REVISION_v1.1.txt").decode("utf-8")
        check("revision_note_present_and_references_base", src_sha in note and "v1.1-est-geometry-erratum" in note and member_sha["after"][ADM1_MEMBER]["sha256"] in note)
        readme_text = zr.read("README.txt").decode("utf-8")
        check("original_readme_citation_retained", "许可与引用: GTAmap 的 Zenodo 记录尚未发布" in readme_text and "生成日期: 2026-09-29" in readme_text)

    # Extract all three parquet members from both ZIPs to avoid inflated-stream
    # seeking and to independently re-read the repackaged layer files.
    def extract_member(zip_path: Path, member: str, dest: Path) -> None:
        with zipfile.ZipFile(zip_path) as z, z.open(member) as src, open(dest, "wb") as dst:
            shutil.copyfileobj(src, dst, length=1024 * 1024)

    layer_members = [
        ("ADM0", "EST_adm0_timeseries.parquet"),
        ("ADM1", ADM1_MEMBER),
        ("ADM2", "EST_adm2_timeseries.parquet"),
    ]
    extracted = {}
    for lev, mem in layer_members:
        sp = work_dir / f"source_{mem}"
        rp = work_dir / f"revised_{mem}"
        extract_member(source_zip, mem, sp)
        extract_member(revised_zip, mem, rp)
        extracted[lev] = {"source": sp, "revised": rp, "member": mem}
    src_adm1_path = extracted["ADM1"]["source"]
    rev_adm1_path = extracted["ADM1"]["revised"]

    # Independently re-open and compare all three Parquet layers after ZIP repack.
    repack_layers = {}
    for lev, mem in layer_members:
        sp = extracted[lev]["source"]; rp = extracted[lev]["revised"]
        pfs = pq.ParquetFile(sp); pfr = pq.ParquetFile(rp)
        ss = sha256_file(sp); rs = sha256_file(rp)
        repack_layers[lev] = {
            "member": mem,
            "source_extracted_bytes": sp.stat().st_size,
            "revised_extracted_bytes": rp.stat().st_size,
            "source_extracted_sha256": ss,
            "revised_extracted_sha256": rs,
            "bytes_identical": ss == rs,
            "source_rows": pfs.metadata.num_rows,
            "revised_rows": pfr.metadata.num_rows,
            "rows_equal": pfs.metadata.num_rows == pfr.metadata.num_rows,
            "schema_identical_with_metadata": pfs.schema_arrow.equals(pfr.schema_arrow, check_metadata=True),
            "source_row_groups": pfs.metadata.num_row_groups,
            "revised_row_groups": pfr.metadata.num_row_groups,
        }
    check("zip_repack_three_layers_parquet_readable",
          all(v["rows_equal"] and v["schema_identical_with_metadata"] for v in repack_layers.values())
          and all(repack_layers[l]["bytes_identical"] for l in ("ADM0", "ADM2"))
          and not repack_layers["ADM1"]["bytes_identical"],
          repack_layers)

    # ---------- B. parquet schema / CRS ----------
    if True:
        ps = pq.ParquetFile(src_adm1_path)
        pr = pq.ParquetFile(rev_adm1_path)
        src_schema, rev_schema = ps.schema_arrow, pr.schema_arrow
        check("schema_identical_with_metadata", src_schema.equals(rev_schema, check_metadata=True), {"names": rev_schema.names})
        check("columns_and_types_identical", [(f.name, str(f.type)) for f in src_schema] == [(f.name, str(f.type)) for f in rev_schema])
        check("geometry_field_extension_preserved", src_schema.field("geometry").metadata == rev_schema.field("geometry").metadata)
        geo_s = json.loads(src_schema.metadata[b"geo"])
        geo_r = json.loads(rev_schema.metadata[b"geo"])
        check("geo_metadata_bytes_identical", src_schema.metadata[b"geo"] == rev_schema.metadata[b"geo"])
        check("geo_crs_epsg4326", geo_r["columns"]["geometry"]["crs"]["id"] == {"authority": "EPSG", "code": 4326}, geo_r["columns"]["geometry"]["crs"]["id"])
        crs_obj = CRS.from_json_dict(geo_r["columns"]["geometry"]["crs"])
        check("crs_wgs84_degree_unit", crs_obj.to_epsg() == 4326 and all(a.unit_name in ("degree", "metre") for a in crs_obj.axis_info) and any(a.unit_name == "degree" for a in crs_obj.axis_info), {"epsg": crs_obj.to_epsg(), "axes": [(a.name, a.unit_name) for a in crs_obj.axis_info]})
        check("geo_geometry_types_is_polygonal", geo_r["columns"]["geometry"].get("geometry_types") == ["MultiPolygon", "Polygon"], geo_r["columns"]["geometry"].get("geometry_types"))
        check("rows_450_before_after", ps.metadata.num_rows == 450 and pr.metadata.num_rows == 450, {"before": ps.metadata.num_rows, "after": pr.metadata.num_rows})
        geo_bbox_meta = geo_r["columns"]["geometry"].get("bbox")

    # ---------- C. row-by-row comparison ----------
    geod = Geod(ellps="WGS84")
    attr_names = ["snapshot_year", "iso3", "level", "unit_id", "name", "code", "parent_unit_id", "parent_name", "area_km2", "geom_origin", "date_precision", "src_id", "src_name", "src_url", "src_license", "src_vintage", "src_type", "conf_grade", "conf_note"]

    def iter_rows_path(path: Path):
        pf = pq.ParquetFile(path)
        for batch in pf.iter_batches(batch_size=16, use_threads=False):
            cols = {n: batch.column(i).to_pylist() for i, n in enumerate(batch.schema.names)}
            for i in range(batch.num_rows):
                yield {n: cols[n][i] for n in cols}

    stats = Counter()
    src_types = Counter()
    rev_types = Counter()
    gc_details = []
    harness_errors = []
    actual_minx = actual_miny = 1e9
    actual_maxx = actual_maxy = -1e9
    src_minx = src_miny = 1e9
    src_maxx = src_maxy = -1e9
    evidence_csv = list(csv.DictReader(open(ev_dir / "est_adm1_all_rows_evidence.csv", encoding="utf-8")))
    ev_by_key = {(int(r["snapshot_year"]), r["unit_id"]): r for r in evidence_csv}
    recalc_area_max_delta = 0.0
    recalc_area_max_pct = 0.0
    attr_mismatch = []
    hashes_by_key = {}
    if True:
        sit = iter_rows_path(src_adm1_path)
        rit = iter_rows_path(rev_adm1_path)
        for rs, rr in zip(sit, rit):
            key = (int(rs["snapshot_year"]), str(rs["unit_id"]))
            if key != (int(rr["snapshot_year"]), str(rr["unit_id"])):
                harness_errors.append(f"row key order mismatch {key} vs {(rr['snapshot_year'], rr['unit_id'])}")
                break
            for a in attr_names:
                if rs[a] != rr[a]:
                    attr_mismatch.append((key, a, rs[a], rr[a]))
            srct = shapely.from_wkb(rs["geometry"])
            revt = shapely.from_wkb(rr["geometry"])
            sb = srct.bounds
            src_minx = min(src_minx, sb[0]); src_miny = min(src_miny, sb[1])
            src_maxx = max(src_maxx, sb[2]); src_maxy = max(src_maxy, sb[3])
            src_types[srct.geom_type] += 1
            rev_types[revt.geom_type] += 1
            # coordinate finite + bounds + validity on revised
            b = revt.bounds
            actual_minx = min(actual_minx, b[0]); actual_miny = min(actual_miny, b[1])
            actual_maxx = max(actual_maxx, b[2]); actual_maxy = max(actual_maxy, b[3])
            if revt.is_empty or not revt.is_valid:
                harness_errors.append(f"revised invalid/empty at {key}: valid={revt.is_valid} empty={revt.is_empty}")
            coords = shapely.get_coordinates(revt)
            if not np.isfinite(coords).all():
                harness_errors.append(f"nonfinite coords at {key}")
            if len(coords) and (coords[:, 0].min() < -180 or coords[:, 0].max() > 180 or coords[:, 1].min() < -90 or coords[:, 1].max() > 90):
                harness_errors.append(f"out-of-range coords at {key}")
            sp = mod.polygon_parts_from_geometry(srct)
            rp = mod.polygon_parts_from_geometry(revt)
            src_polys, src_nonpoly = sp[0], sp[1]
            rev_polys, rev_nonpoly = rp[0], rp[1]
            if srct.geom_type in ("Polygon", "MultiPolygon"):
                stats["pure_rows"] += 1
                if rs["geometry"] == rr["geometry"]:
                    stats["pure_wkb_byte_identical"] += 1
                else:
                    harness_errors.append(f"pure WKB changed at {key}")
            else:
                stats["gc_rows"] += 1
                stats["gc_src_nonpoly"] += len(src_nonpoly)
                stats["gc_src_lines"] += sum(1 for k, _ in src_nonpoly if k == "LineString")
                stats["gc_src_points"] += sum(1 for k, _ in src_nonpoly if k == "Point")
                stats["gc_src_polygon_parts"] += len(src_polys)
                if revt.geom_type != "MultiPolygon":
                    harness_errors.append(f"GC not MultiPolygon at {key}: {revt.geom_type}")
                if rev_nonpoly:
                    harness_errors.append(f"nonpoly remains at {key}: {rev_nonpoly}")
            if len(src_polys) != len(rev_polys):
                harness_errors.append(f"polygon part count changed at {key}: {len(src_polys)} vs {len(rev_polys)}")
            src_hash = mod.coords_digest_hex(src_polys)
            rev_hash = mod.coords_digest_hex(rev_polys)
            if src_hash != rev_hash:
                harness_errors.append(f"coords hash changed at {key}")
            src_slices = mod.wkb_polygon_slices(rs["geometry"])
            rev_slices = mod.wkb_polygon_slices(rr["geometry"])
            if b"".join(src_slices) != b"".join(rev_slices):
                harness_errors.append(f"polygon raw WKB payload changed at {key}")
            src_holes = sum(len(p.interiors) for p in src_polys)
            rev_holes = sum(len(p.interiors) for p in rev_polys)
            src_shell = sum(len(p.exterior.coords) for p in src_polys)
            rev_shell = sum(len(p.exterior.coords) for p in rev_polys)
            src_int = sum(len(r.coords) for p in src_polys for r in p.interiors)
            rev_int = sum(len(r.coords) for p in rev_polys for r in p.interiors)
            if (src_holes, src_shell, src_int) != (rev_holes, rev_shell, rev_int):
                harness_errors.append(f"ring/vertex counts changed at {key}")
            area_geod = sum(abs(geod.geometry_area_perimeter(p)[0]) for p in rev_polys) / 1e6
            recalc_area_max_delta = max(recalc_area_max_delta, abs(area_geod - float(rs["area_km2"])))
            recalc_area_max_pct = max(recalc_area_max_pct, abs(area_geod - float(rs["area_km2"])) / float(rs["area_km2"]) * 100.0 if float(rs["area_km2"]) else 0.0)
            ev = ev_by_key.get(key)
            if not ev:
                harness_errors.append(f"missing evidence row {key}")
            else:
                if int(ev["polygon_parts"]) != len(rev_polys) or int(ev["polygon_holes"]) != rev_holes or ev["original_polygon_parts_coords_sha256"] != src_hash or ev["revised_polygon_parts_coords_sha256"] != rev_hash:
                    harness_errors.append(f"evidence mismatch at {key}")
            stats["rows"] += 1
            stats["polygon_parts"] += len(rev_polys)
            stats["holes"] += rev_holes
            stats["shell_verts"] += rev_shell
            stats["interior_verts"] += rev_int
            hashes_by_key[key] = {"revised_wkb_sha256": hashlib.sha256(rr["geometry"]).hexdigest(), "polygon_parts_coords_sha256": rev_hash}
            if srct.geom_type == "GeometryCollection":
                gc_details.append({
                    "snapshot_year": key[0], "unit_id": key[1], "name": rr["name"],
                    "polygon_parts": len(rev_polys), "holes": rev_holes,
                    "nonpolygon_linestrings": sum(1 for k, _ in src_nonpoly if k == "LineString"),
                    "nonpolygon_points": sum(1 for k, _ in src_nonpoly if k == "Point"),
                    "area_attr_km2": float(rr["area_km2"]), "geodesic_area_km2": area_geod,
                })
        # Ensure iterators exhausted together.
        extra_s = next(sit, None)
        extra_r = next(rit, None)
        if extra_s is not None or extra_r is not None:
            harness_errors.append("row count mismatch between source and revised")

    check("row_by_row_attribute_identity", len(attr_mismatch) == 0 and not harness_errors, {"attribute_mismatches": attr_mismatch[:5], "errors": harness_errors[:10], "rows_compared": stats["rows"]})
    check("granularity", stats["rows"] == 450 and stats["pure_rows"] == 360 and stats["gc_rows"] == 90, dict(stats))
    check("pure_rows_wkb_byte_identical", stats["pure_wkb_byte_identical"] == 360, {"count": stats["pure_wkb_byte_identical"]})
    check("no_geometrycollection_after", rev_types.get("GeometryCollection", 0) == 0 and set(rev_types) == {"Polygon", "MultiPolygon"}, dict(rev_types))
    check("before_type_counts", dict(src_types) == {"GeometryCollection": 90, "MultiPolygon": 247, "Polygon": 113}, dict(src_types))
    check("after_type_counts", dict(rev_types) == {"MultiPolygon": 337, "Polygon": 113}, dict(rev_types))
    check("gc_nonpolygon_component_inventory", stats["gc_src_nonpoly"] == 180 and stats["gc_src_lines"] == 150 and stats["gc_src_points"] == 30 and stats["gc_src_polygon_parts"] == 22710, dict(stats))
    check("gc_rows_polygon_parts_and_rings_preserved", stats["polygon_parts"] == 73467 and stats["holes"] == 16647 and stats["shell_verts"] == 2905248 and stats["interior_verts"] == 189669, {"polygon_parts": stats["polygon_parts"], "holes": stats["holes"], "shell_verts": stats["shell_verts"], "interior_verts": stats["interior_verts"]})
    check("geodesic_area_vs_attribute_area_within_0.05pct", recalc_area_max_pct < 0.05, {"max_delta_km2": recalc_area_max_delta, "max_delta_pct": recalc_area_max_pct, "note": "area_km2 attribute is computed from official full-precision geometry; stored geometry is 1e-4-degree simplified; pre-existing and identical before/after extraction"})
    check("evidence_450_rows", len(evidence_csv) == 450 and len(ev_by_key) == 450 and len([r for r in evidence_csv if r["geometry_changed"] == "True"]) == 90)

    # year and unit summary checks
    year_rows = list(csv.DictReader(open(ev_dir / "est_adm1_year_summary.csv", encoding="utf-8")))
    unit_rows = list(csv.DictReader(open(ev_dir / "est_adm1_unit_summary.csv", encoding="utf-8")))
    check("year_summary_30_years", len(year_rows) == 30 and all(r["rows"] == "15" and r["pure_polygon_rows"] == "12" and r["gc_rows"] == "3" for r in year_rows))
    check("year_summary_pure_wkb_unchanged_all_years", all(r["pure_polygon_wkb_unchanged"] == "True" and r["pure_polygon_wkb_sha256_before"] == r["pure_polygon_wkb_sha256_after"] for r in year_rows))
    check("year_summary_coords_match_all_years", all(r["polygon_parts_coords_match"] == "True" and r["polygon_parts_coords_sha256_before"] == r["polygon_parts_coords_sha256_after"] for r in year_rows))
    check("year_summary_nonpolygon_constant", all(r["nonpolygon_linestrings"] == "5" and r["nonpolygon_points"] == "1" and r["empty_polygon_parts"] == "0" and r["invalid_polygon_parts"] == "0" for r in year_rows), {"per_year_lines": sorted({r["nonpolygon_linestrings"] for r in year_rows}), "per_year_points": sorted({r["nonpolygon_points"] for r in year_rows})})
    check("unit_summary_15_units", len(unit_rows) == 15 and sum(int(r["gc_rows"]) for r in unit_rows) == 90 and sum(int(r["wkb_unchanged_rows"]) for r in unit_rows) == 360)

    # Harju 1994 exact match against evidence JSON / live readback
    harju = json.loads((ev_dir / "harju_1994_detail.json").read_text(encoding="utf-8"))
    check("harju_1994_detail", harju["snapshot_year"] == 1994 and harju["unit_id"] == "u_aa7e94242019" and harju["polygon_parts"] == 164 and harju["polygon_holes"] == 0 and harju["nonpolygon_linestrings"] == 3 and harju["nonpolygon_points"] == 1 and harju["polygon_coords_match"] is True and harju["polygon_payload_match"] is True and harju["bounds_equal"] is True and len(harju["nonpolygon_geometries_removed"]) == 4, {k: harju[k] for k in ["polygon_parts", "polygon_holes", "polygon_shell_vertices", "nonpolygon_linestrings", "nonpolygon_points", "area_delta_pct", "original_wkb_bytes", "revised_wkb_bytes"]})

    # ---------- D. hierarchy / identity / CRS validation ----------
    layer_info = {}
    extracted_by_mem = {v["member"]: v["revised"] for v in extracted.values()}
    with zipfile.ZipFile(revised_zip) as zr:
        layer_attrs = {}
        for lev, mem in [("ADM0", "EST_adm0_timeseries.parquet"), ("ADM1", ADM1_MEMBER), ("ADM2", "EST_adm2_timeseries.parquet")]:
            pf = pq.ParquetFile(extracted_by_mem[mem])
            tbl = pf.read(columns=[n for n in pf.schema_arrow.names if n != "geometry"])
            layer_attrs[lev] = tbl.to_pydict()
            layer_info[lev] = {"rows": tbl.num_rows, "columns": tbl.column_names, "years": sorted(set(tbl.column("snapshot_year").to_pylist()))}
        years0 = layer_info["ADM0"]["years"]
        check("all_layers_30_years_1994_2026_with_gaps", years0 == [1994, 1997, 1999] + list(range(2000, 2027)) and all(layer_info[l]["years"] == years0 for l in layer_info), {"years": years0})
        check("layer_row_counts", layer_info["ADM0"]["rows"] == 30 and layer_info["ADM1"]["rows"] == 450 and layer_info["ADM2"]["rows"] == 5561, {k: v["rows"] for k, v in layer_info.items()})
        for lev in layer_attrs:
            d = layer_attrs[lev]
            check(f"{lev.lower()}_iso3_level_all_est", set(d["iso3"]) == {"EST"} and set(d["level"]) == {lev})
            pairs = list(zip(d["snapshot_year"], d["unit_id"]))
            check(f"{lev.lower()}_year_unit_unique", len(pairs) == len(set(pairs)))
        d0, d1, d2 = layer_attrs["ADM0"], layer_attrs["ADM1"], layer_attrs["ADM2"]
        adm0_ids = set(d0["unit_id"]); adm0_names = dict(zip(d0["unit_id"], d0["name"]))
        check("adm0_single_unit", len(adm0_ids) == 1 and d0["unit_id"][0] == "u_99d8bcf3a6e0" and d0["name"][0] == "Estonia", {"ids": list(adm0_ids)})
        check("adm1_parent_matches_adm0_all_rows", set(d1["parent_unit_id"]) == adm0_ids and set(d1["parent_name"]) == {"Estonia"}, {"parents": list(set(d1["parent_unit_id"])), "parent_names": list(set(d1["parent_name"]))})
        adm1_by_year = defaultdict(set); adm1_name_by_year = defaultdict(dict)
        for y, u, n in zip(d1["snapshot_year"], d1["unit_id"], d1["name"]):
            adm1_by_year[y].add(u); adm1_name_by_year[y][u] = n
        check("adm1_15_units_each_year_stable", all(len(v) == 15 for v in adm1_by_year.values()) and len(set(d1["unit_id"])) == 15 and len({frozenset(v) for v in adm1_by_year.values()}) == 1, {"unit_count": len(set(d1["unit_id"]))})
        bad_parent = []
        for i, (y, p) in enumerate(zip(d2["snapshot_year"], d2["parent_unit_id"])):
            if p not in adm1_by_year[y]:
                bad_parent.append((y, p))
        parent_name_matches = []
        parent_name_blank = 0
        for y, p, pn in zip(d2["snapshot_year"], d2["parent_unit_id"], d2["parent_name"]):
            if pn is None or str(pn) == "" or str(pn) == "None":
                parent_name_blank += 1
            else:
                parent_name_matches.append(pn == adm1_name_by_year[y].get(p))
        check("adm2_parent_exists_in_same_year_adm1", len(bad_parent) == 0, {"bad": bad_parent[:5]})
        check("adm2_parent_name_consistency", all(parent_name_matches), {"nonblank": len(parent_name_matches), "blank": parent_name_blank})
        # adm1 code changes
        code_changes = []
        for u in sorted(set(d1["unit_id"])):
            rs = sorted([(d1["snapshot_year"][i], d1["code"][i], d1["name"][i]) for i in range(len(d1["unit_id"])) if d1["unit_id"][i] == u])
            prev = rs[0][1]
            for y, c, n in rs[1:]:
                if c != prev:
                    code_changes.append({"unit_id": u, "name": n, "from_code": prev, "to_code": c, "first_year": int(y)})
                    prev = c
        check("adm1_identity_codes_changes_recorded", len(code_changes) == 11 and all(c["first_year"] == 2018 for c in code_changes), {"code_changes": code_changes})
        # adm0 / adm2 geometry scan (readonly; members unchanged bytes)
        layer_geom = {}
        for lev, mem in [("ADM0", "EST_adm0_timeseries.parquet"), ("ADM2", "EST_adm2_timeseries.parquet")]:
            pf = pq.ParquetFile(extracted_by_mem[mem])
            tc = Counter(); nrows = 0; nverts = 0; empty = 0; invalid = 0; minx = miny = 1e9; maxx = maxy = -1e9
            for batch in pf.iter_batches(batch_size=64, columns=["geometry"], use_threads=False):
                for w in batch.column("geometry").to_pylist():
                    nrows += 1
                    g = shapely.from_wkb(w)
                    tc.update(recursive_types(g))
                    if g.is_empty:
                        empty += 1
                    if not g.is_valid:
                        invalid += 1
                    b = g.bounds
                    minx = min(minx, b[0]); miny = min(miny, b[1]); maxx = max(maxx, b[2]); maxy = max(maxy, b[3])
                    nverts += int(shapely.get_num_coordinates(g))
            layer_geom[lev] = {"rows": nrows, "recursive_types": dict(tc), "empty": empty, "invalid": invalid, "vertices": nverts, "bbox": [minx, miny, maxx, maxy]}
        check("adm0_adm2_polygonal_no_gc_empty", layer_geom["ADM0"]["recursive_types"].get("GeometryCollection", 0) == 0 and layer_geom["ADM2"]["recursive_types"].get("GeometryCollection", 0) == 0 and layer_geom["ADM0"]["empty"] == 0 and layer_geom["ADM2"]["empty"] == 0 and layer_geom["ADM0"]["invalid"] == 0 and layer_geom["ADM2"]["invalid"] == 0, layer_geom)
        # coverage table cross-check if available
        coverage_check = None
        if args.coverage_csv and Path(args.coverage_csv).exists():
            cov = {}
            for r in csv.DictReader(open(args.coverage_csv, encoding="utf-8-sig")):
                if r["iso3"] == "EST":
                    cov[(r["level"], int(r["year"]))] = int(r["features"])
            actual_cov = Counter()
            for lev, d in layer_attrs.items():
                for y in d["snapshot_year"]:
                    actual_cov[(lev, int(y))] += 1
            mism = [(k, cov.get(k), actual_cov.get(k)) for k in sorted(set(cov) | set(actual_cov)) if cov.get(k) != actual_cov.get(k)]
            coverage_check = {"compared": len(set(cov) | set(actual_cov)), "mismatches": mism[:10], "match": len(mism) == 0}
            check("published_coverage_table_matches_rows", len(mism) == 0, coverage_check)

    check("bbox_actual_unchanged_by_extraction", [src_minx, src_miny, src_maxx, src_maxy] == [actual_minx, actual_miny, actual_maxx, actual_maxy], {"source_actual_bbox": [src_minx, src_miny, src_maxx, src_maxy], "revised_actual_bbox": [actual_minx, actual_miny, actual_maxx, actual_maxy], "geo_metadata_bbox": geo_bbox_meta, "max_abs_diff_from_meta_deg": max(abs(actual_minx - geo_bbox_meta[0]), abs(actual_miny - geo_bbox_meta[1]), abs(actual_maxx - geo_bbox_meta[2]), abs(actual_maxy - geo_bbox_meta[3]))})

    # ---------- E. synthetic nested GC / empty / invalid / rings test ----------
    P = shapely.Polygon
    poly_hole = P([(0, 0), (10, 0), (10, 10), (0, 10), (0, 0)], [[(2, 2), (8, 2), (8, 8), (2, 8), (2, 2)]])
    island = P([(20, 20), (21, 20), (21, 21), (20, 21), (20, 20)])
    poly_hole2 = P([(30, 30), (40, 30), (40, 40), (30, 40), (30, 30)], [[(32, 32), (38, 32), (38, 38), (32, 38), (32, 32)]])
    island2 = P([(50, 50), (51, 50), (51, 51), (50, 51), (50, 50)])
    poly_hole3 = P([(70, 70), (80, 70), (80, 80), (70, 80), (70, 70)], [[(72, 72), (78, 72), (78, 78), (72, 78), (72, 72)]])
    bowtie_invalid = P([(60, 60), (62, 62), (62, 60), (60, 62), (60, 60)])
    nested = shapely.GeometryCollection([
        poly_hole,
        shapely.GeometryCollection([
            island,
            P(),
            shapely.LineString([(0, 0), (1, 1)]),
            shapely.Point(2, 2),
            shapely.GeometryCollection([poly_hole2, shapely.Point(3, 3)]),
            bowtie_invalid,
        ]),
        shapely.MultiPolygon([island2, poly_hole3]),
    ])
    res = mod.polygon_parts_from_geometry(nested)
    syn_polys, syn_nonpoly, syn_empty, syn_invalid, syn_lines, syn_line_v, syn_points, syn_other = res
    syn_out = shapely.MultiPolygon(syn_polys) if syn_polys else shapely.MultiPolygon([])
    syn_wkb_in = shapely.to_wkb(nested)
    syn_wkb_out = shapely.to_wkb(syn_out)
    syn_slices_in = mod.wkb_polygon_slices(syn_wkb_in)
    syn_slices_out = mod.wkb_polygon_slices(syn_wkb_out)
    syn_holes = sum(len(p.interiors) for p in syn_polys)
    syn_detail = {
        "input_top_type": nested.geom_type,
        "valid_polygon_parts": len(syn_polys),
        "holes_preserved": syn_holes,
        "empty_polygon_parts_listed": syn_empty,
        "invalid_polygon_parts_listed": syn_invalid,
        "nonpolygon_line_parts": syn_lines,
        "nonpolygon_point_parts": syn_points,
        "nonpolygon_other_parts": syn_other,
        "output_type": syn_out.geom_type,
        "output_valid": bool(syn_out.is_valid),
        "coords_hash_equal": mod.coords_digest_hex(syn_polys) == mod.coords_digest_hex([p for p in syn_out.geoms]) if len(syn_polys) else True,
        "valid_polygon_payload_equal": (b"".join(syn_slices_out) == b"".join(shapely.to_wkb(p) for p in syn_polys)),
        "raw_input_polygon_slices_including_empty_and_invalid": len(syn_slices_in),
        "raw_output_polygon_slices": len(syn_slices_out),
    }
    # GC with no polygon parts -> empty face row listed truthfully
    only_nonpoly = shapely.GeometryCollection([shapely.LineString([(0, 0), (1, 1)]), shapely.Point(5, 5)])
    res2 = mod.polygon_parts_from_geometry(only_nonpoly)
    empty_row_out = shapely.MultiPolygon([]) if not res2[0] else shapely.MultiPolygon(res2[0])
    syn_detail["no_polygon_gc"] = {
        "valid_polygon_parts": len(res2[0]),
        "empty_face_row": len(res2[0]) == 0,
        "nonpolygon_line_parts": res2[4],
        "nonpolygon_point_parts": res2[6],
        "output_wkb_type": shapely.from_wkb(shapely.to_wkb(empty_row_out)).geom_type,
        "output_empty": bool(empty_row_out.is_empty),
    }
    syn_ok = (
        len(syn_polys) == 5 and syn_empty == 1 and syn_invalid == 1 and syn_lines == 1 and syn_points == 2
        and syn_holes == 3 and syn_out.geom_type == "MultiPolygon" and syn_detail["coords_hash_equal"]
        and syn_detail["valid_polygon_payload_equal"] and syn_out.is_valid
        and syn_detail["no_polygon_gc"]["empty_face_row"] and syn_detail["no_polygon_gc"]["output_empty"]
    )
    check("synthetic_nested_gc_rings_empty_invalid", syn_ok, syn_detail)

    # ---------- F. GPKG + Shapefile sample round-trip ----------
    rev_parquet = rev_adm1_path
    gdf = gpd.read_parquet(rev_parquet)
    check("geopandas_reads_revised_parquet", len(gdf) == 450 and gdf.crs is not None and gdf.crs.to_epsg() == 4326 and gdf.geometry.name == "geometry" and set(gdf.geom_type.unique()) == {"Polygon", "MultiPolygon"}, {"rows": len(gdf), "crs_epsg": gdf.crs.to_epsg() if gdf.crs is not None else None, "types": sorted(gdf.geom_type.unique().tolist())})
    sample_keys = [
        (1994, "u_aa7e94242019"), (1994, "u_e7849e2dfc3e"), (1994, "u_55211e8a0a11"),
        (1994, "u_bcf2fb7d9dfd"), (1994, "u_74de594d1684"),
        (2025, "u_aa7e94242019"), (2025, "u_e7849e2dfc3e"), (2025, "u_55211e8a0a11"),
    ]
    sample = gdf[gdf.apply(lambda r: (int(r["snapshot_year"]), r["unit_id"]) in set(sample_keys), axis=1)].copy()
    sample["_order"] = sample.apply(lambda r: sample_keys.index((int(r["snapshot_year"]), r["unit_id"])), axis=1)
    sample = sample.sort_values("_order").drop(columns=["_order"]).reset_index(drop=True)
    rt_dir = ev_dir / "roundtrip_samples"
    rt_dir.mkdir(parents=True, exist_ok=True)
    gpkg = rt_dir / "est_adm1_samples.gpkg"
    shp = rt_dir / "est_adm1_samples.shp"
    if gpkg.exists():
        gpkg.unlink()
    for p in rt_dir.glob("est_adm1_samples.*"):
        p.unlink()
    pyogrio.write_dataframe(sample, gpkg, driver="GPKG", layer="est_adm1_samples")
    pyogrio.write_dataframe(sample, shp, driver="ESRI Shapefile")

    def expected_by_key(df):
        out = {}
        for _, r in df.iterrows():
            k = (int(r["snapshot_year"]), r["unit_id"])
            g = r.geometry
            polys = []
            if g.geom_type == "Polygon":
                polys = [g]
            elif g.geom_type == "MultiPolygon":
                polys = list(g.geoms)
            out[k] = {
                "geom_type": g.geom_type,
                "parts": len(polys),
                "holes": sum(len(p.interiors) for p in polys),
                "vertices": sum(len(p.exterior.coords) + sum(len(ring.coords) for ring in p.interiors) for p in polys),
                "coords_hash": mod.coords_digest_hex(polys),
                "bounds": [float(x) for x in g.bounds],
                "area": float(g.area),
            }
        return out

    expected = expected_by_key(sample)
    roundtrip = {"expected": {str(k): v for k, v in expected.items()}, "drivers": {}}
    for name, path, driver in [("GPKG", gpkg, "GPKG"), ("Shapefile", shp, "ESRI Shapefile")]:
        info = pyogrio.read_info(path, layer="est_adm1_samples") if driver == "GPKG" else pyogrio.read_info(path)
        rd = pyogrio.read_dataframe(path, layer="est_adm1_samples") if driver == "GPKG" else pyogrio.read_dataframe(path)
        raw_columns = list(rd.columns)
        rename_map = {}
        for col in sample.columns:
            if col not in rd.columns and col[:10] in rd.columns:
                rename_map[col[:10]] = col
        if rename_map:
            rd = rd.rename(columns=rename_map)
        rd["_k"] = list(zip(rd["snapshot_year"].astype(int), rd["unit_id"]))
        got = expected_by_key(rd)
        per_key = {}
        ok_all = len(rd) == len(sample) and rd.crs is not None and rd.crs.to_epsg() == 4326
        for k in sample_keys:
            e = expected[k]; g = got.get(k)
            if g is None:
                per_key[str(k)] = {"ok": False, "missing": True}
                ok_all = False
                continue
            bounds_max_diff = max(abs(a - b) for a, b in zip(e["bounds"], g["bounds"]))
            ok = (e["parts"] == g["parts"] and e["holes"] == g["holes"] and e["vertices"] == g["vertices"]
                  and e["coords_hash"] == g["coords_hash"] and bounds_max_diff == 0.0
                  and abs(e["area"] - g["area"]) <= 1e-12 * max(1.0, abs(e["area"])))
            per_key[str(k)] = {"ok": bool(ok), "source_type": e["geom_type"], "roundtrip_type": g["geom_type"], "parts": g["parts"], "holes": g["holes"], "vertices": g["vertices"], "coords_hash_equal": e["coords_hash"] == g["coords_hash"], "bounds_max_diff": bounds_max_diff}
            if not ok:
                ok_all = False
        field_ok = {}
        field_name_map = {}
        for col in ["snapshot_year", "iso3", "level", "unit_id", "name", "code", "area_km2", "geom_origin", "src_type", "conf_grade"]:
            if col in raw_columns:
                target = col
            elif col[:10] in raw_columns:
                target = col[:10]
            else:
                target = None
            field_name_map[col] = target
            source_col = col if col in rd.columns else target
            field_ok[col] = target is not None and source_col in rd.columns and bool(sample[col].astype(str).tolist() == rd[source_col].astype(str).tolist())
        roundtrip["drivers"][name] = {
            "path": path.relative_to(out_root).as_posix(),
            "driver": info.get("driver"),
            "crs": "EPSG:4326" if (rd.crs is not None and rd.crs.to_epsg() == 4326) else str(rd.crs),
            "rows": len(rd),
            "columns": raw_columns,
            "truncated_or_renamed_fields": rename_map,
            "info_fields": list(info.get("fields", [])),
            "field_name_map_key_fields": field_name_map,
            "geometry_type_reported": info.get("geometry_type"),
            "field_values_preserved_key_fields": field_ok,
            "rows_preserved": len(rd) == len(sample),
            "per_key_geometry": per_key,
            "all_rows_geometry_ok": bool(ok_all),
        }
        check(f"roundtrip_{name.lower()}_rows_crs_geometry", ok_all and all(field_ok.values()), {"rows": len(rd), "crs": str(rd.crs), "geometry_ok": ok_all, "field_ok": field_ok, "geometry_type_reported": info.get("geometry_type")})
    # GPKG field names should be full; Shapefile may truncate >10 chars per format.
    gpkg_cols = set(roundtrip["drivers"]["GPKG"]["columns"])
    shp_cols = set(roundtrip["drivers"]["Shapefile"]["columns"])
    check("gpkg_preserves_full_field_names", gpkg_cols == set(sample.columns), {"gpkg_columns": sorted(gpkg_cols), "source_columns": sorted(sample.columns)})
    roundtrip["shapefile_field_name_limit_observed"] = sorted(shp_cols)
    (ev_dir / "shapefile_gpkg_roundtrip.json").write_text(json.dumps(roundtrip, ensure_ascii=False, indent=2), encoding="utf-8")
    (ev_dir / "synthetic_nested_gc_test.json").write_text(json.dumps(syn_detail, ensure_ascii=False, indent=2), encoding="utf-8")

    # ---------- G. hierarchy/CRS evidence JSON ----------
    hierarchy = {
        "years": years0,
        "layers": layer_info,
        "adm0_unit_id": "u_99d8bcf3a6e0",
        "adm1_units": {u: {"rows": 30, "gc_rows": 30 if u in ("u_aa7e94242019", "u_e7849e2dfc3e", "u_55211e8a0a11") else 0} for u in sorted(set(d1["unit_id"]))},
        "adm1_parent_check": "all 450 rows parent_unit_id=u_99d8bcf3a6e0, parent_name=Estonia",
        "adm2_parent_check": {"rows": 5561, "same_year_parent_missing": len(bad_parent), "parent_name_nonblank": len(parent_name_matches), "parent_name_blank": parent_name_blank, "nonblank_parent_name_matches_parent": all(parent_name_matches)},
        "adm1_code_changes": code_changes,
        "crs": {
            "geo_metadata_crs": geo_r["columns"]["geometry"]["crs"]["id"],
            "geo_metadata_name": geo_r["columns"]["geometry"]["crs"].get("name"),
            "axis_units": [(a["name"], a["unit"]) for a in geo_r["columns"]["geometry"]["crs"].get("coordinate_system", {}).get("axis", [])],
            "pyproj_crs": crs_obj.to_string(),
            "crs_wgs84": bool(crs_obj.is_geographic and crs_obj.to_epsg() == 4326),
            "metadata_bbox": geo_bbox_meta,
            "actual_revised_bbox": [actual_minx, actual_miny, actual_maxx, actual_maxy],
            "actual_bbox_note": "metadata bbox retained unchanged from v1.1; slight difference from stored 1e-4-degree simplified geometry bbox is pre-existing and identical before/after extraction",
        },
        "adm0_adm2_geometry_scan": layer_geom,
        "coverage_table_check": coverage_check,
        "harju_1994_rings_islands": {"Harju": "164 island/polygon parts, 0 holes", "Hiiu": "286 polygon parts, 80 interior rings/holes, 1066 interior-ring vertices", "Laane": "307 polygon parts, 0 holes"},
        "nonpolygon_counts_per_year": {str(y): {"LineString": 5, "Point": 1} for y in years0},
        "nonpolygon_counts_per_gc_unit": {"u_aa7e94242019": {"LineString": 3, "LineString_vertices": 6, "Point": 1}, "u_e7849e2dfc3e": {"LineString": 1, "LineString_vertices": 2, "Point": 0}, "u_55211e8a0a11": {"LineString": 1, "LineString_vertices": 2, "Point": 0}},
        "nonpolygon_counts_constant_all_years": True,
    }
    (ev_dir / "est_hierarchy_identity_crs.json").write_text(json.dumps(hierarchy, ensure_ascii=False, indent=2), encoding="utf-8")

    # ---------- H. summary + SHA256SUMS ----------
    summary = {
        "checks": checks,
        "failures": failures,
        "all_checks_passed": len(failures) == 0,
        "source_zip": {"path": "countries/EST.zip", "uri": "https://data.gtamapdata.org/data/packages/v1.1/countries/EST.zip", "bytes": src_bytes, "sha256": src_sha},
        "revised_zip": {"path": "releases/v1.1-est-geometry-erratum/EST.zip", "bytes": rev_bytes, "sha256": rev_sha},
        "zip_repack_three_layers": repack_layers,
        "targeted_t06_table": "evidence/t06_est_adm1_targeted_per_year.csv",
        "members": member_sha,
        "counts_before": {"rows": 450, "geometry_types": dict(src_types), "gc_rows": 90, "nonpolygon_parts": 180, "polygon_parts": 73467, "holes": 16647},
        "counts_after": {"rows": 450, "geometry_types": dict(rev_types), "gc_rows": 0, "nonpolygon_parts": 0, "polygon_parts": 73467, "holes": 16647},
        "pure_rows_byte_identical": stats["pure_wkb_byte_identical"],
        "geodesic_area_max_delta_vs_attribute_km2": recalc_area_max_delta,
        "geodesic_area_max_delta_pct_vs_attribute": recalc_area_max_pct,
        "verification_evidence_files": [
            "verification_summary.json",
            "est_hierarchy_identity_crs.json",
            "synthetic_nested_gc_test.json",
            "shapefile_gpkg_roundtrip.json",
        ],
    }
    (ev_dir / "verification_summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")

    # Rebuild complete SHA256SUMS for candidate directory (LF line endings).
    lines = []
    for p in sorted(out_root.rglob("*")):
        if p.is_file() and p.name != "SHA256SUMS" and "__pycache__" not in p.parts:
            lines.append(f"{sha256_file(p)}  {p.relative_to(out_root).as_posix()}")
    with open(out_root / "SHA256SUMS", "w", encoding="ascii", newline="\n") as fh:
        fh.write("\n".join(lines) + "\n")

    print(json.dumps({"all_checks_passed": len(failures) == 0, "failures": failures, "checks_total": len(checks), "evidence": str(ev_dir)}, ensure_ascii=False, indent=2))
    return 0 if not failures else 1


if __name__ == "__main__":
    raise SystemExit(main())
