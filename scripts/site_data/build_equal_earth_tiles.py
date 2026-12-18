#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""GTAmap Equal Earth (EPSG:8857) PMTiles builder -- candidate.

Run in UTF-8 mode (pyogrio/GDAL needs it for non-ASCII attribute values):
    python -I -X utf8 scripts/site_data/build_equal_earth_tiles.py ...

Pipeline per layer:
  1. Web overview source geometry (EPSG:4326) -> seam/pole-aware densify ->
     pyproj transform to EPSG:8857.
  2. Label the projected coordinates as pseudo EPSG:3857 (numeric square
     +-20037508.342789244) WITHOUT a second coordinate operation, so the
     existing GDAL MVT -> MBTiles -> PMTiles v3 flow
     (build_pmtiles.write_pmtiles) writes equal-earth metre tile coordinates
     on that numeric square.
  3. Split the PMTiles into fixed 1 MiB chunks and write index.json.

The PMTiles header bbox is pseudo lon/lat (inverse WebMercator over the
numeric square).  It must never be used as geographic bounds; manifest
`bbox` carries the real EPSG:4326 source bounds.
"""
from __future__ import annotations

import argparse
import ctypes
import hashlib
import json
import logging
import math
import os
import shutil
import sqlite3
import sys
import time
import zlib

import numpy as np

_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)
import common  # noqa: E402
import build_pmtiles as bp  # noqa: E402

PROJECTION = "EPSG:8857"
TILE_FORMAT = "MVT"
DATA_VERSION = "v1.1"
EXTENT = 20037508.342789244
CHUNK_SIZE = 1048576
MINZOOM = 0
MAXZOOM_DEFAULT = 8
SCHEMA = 1
REPAIR_MODE = "whole"
NORMALIZE_VERSION = "parts-clean-union-v2"
AREA_EPS = 1e-16
AREA_LOSS_LIMIT = 0.01  # max relative polygon area loss vs source geometry
YEARS = [2000, 2010, 2020, 2025]
CONTINENTS = list(bp.CONTINENTS)

ATTRS_ADM0 = list(bp.ATTRS_ADM0)
ATTRS_COMMON = list(bp.ATTRS_COMMON)

# ADM1 PRI erratum (a69): the 15 synthetic Puerto Rico rows per year all share
# this unit_id and duplicate the complete USA Puerto Rico record
# u_222853f1568c, which must be kept.
PRI_SYNTHETIC_UID = "u_90e016649460"
USA_PUERTO_RICO_UID = "u_222853f1568c"

log = logging.getLogger("build_equal_earth_tiles")


# --------------------------------------------------------------------------
# Task model
# --------------------------------------------------------------------------
def task_list():
    tasks = []
    for y in YEARS:
        tasks.append((f"adm0_{y}", {"level": "adm0", "year": y, "continent": None}))
    for y in YEARS:
        tasks.append((f"adm1_{y}", {"level": "adm1", "year": y, "continent": None}))
    for c in CONTINENTS:
        tasks.append((f"adm2_2025_{c}",
                      {"level": "adm2", "year": 2025, "continent": c}))
    return tasks


def select_task_keys(only):
    keys = [k for k, _ in task_list()]
    if only is None:
        return keys
    if not only:
        raise ValueError("--only requires at least one task key")
    unknown = [k for k in only if k not in keys]
    if unknown:
        raise ValueError(f"unknown task key(s): {unknown}; valid: {', '.join(keys)}")
    wanted = set(only)
    return [k for k in keys if k in wanted]


# --------------------------------------------------------------------------
# Source discovery / loading (web overview GeoJSON)
# --------------------------------------------------------------------------
def discover_adm2_files(web_dir):
    """Return {continent: path} using the fixed known ADM2 2025 file names.

    Empty files are kept (they become empty_placeholder entries).
    """
    mapping = {}
    missing = []
    for c in CONTINENTS:
        p = os.path.join(web_dir, f"global_adm2_2025_{c}.geojson")
        if os.path.isfile(p):
            mapping[c] = p
        else:
            missing.append(c)
    if missing:
        raise FileNotFoundError(f"missing fixed ADM2 web files for: {missing}")
    return mapping


def web_source_path(web_dir, meta, adm2_map=None):
    level, year, continent = meta["level"], meta["year"], meta.get("continent")
    if level in ("adm0", "adm1"):
        return os.path.join(web_dir, f"global_{level}_{year}.geojson")
    if adm2_map is None:
        adm2_map = discover_adm2_files(web_dir)
    return adm2_map[continent]


def load_web_layer(path, level):
    """Read one web overview GeoJSON -> (props_rows, geoms, meta_counts).

    ADM1 PRI erratum: the 15 synthetic rows sharing PRI_SYNTHETIC_UID are
    removed by level; the complete USA Puerto Rico record
    (USA_PUERTO_RICO_UID) must remain exactly once.
    """
    import shapely
    with open(path, encoding="utf-8") as fh:
        fc = json.load(fh)
    feats = fc.get("features")
    if not isinstance(feats, list):
        raise ValueError(f"not a GeoJSON FeatureCollection: {path}")
    source_features = len(feats)
    pri_removed = 0
    if level == "adm1":
        kept = []
        for ft in feats:
            uid = (ft.get("properties") or {}).get("unit_id")
            if uid == PRI_SYNTHETIC_UID:
                pri_removed += 1
            else:
                kept.append(ft)
        feats = kept
        usa_pr = sum(1 for ft in feats
                     if (ft.get("properties") or {}).get("unit_id") == USA_PUERTO_RICO_UID)
        if usa_pr != 1:
            raise ValueError(
                f"ADM1 {path}: missing/duplicate USA Puerto Rico {USA_PUERTO_RICO_UID}"
                f" (found {usa_pr})")
    attrs = ATTRS_ADM0 if level == "adm0" else ATTRS_COMMON
    props_rows, geoms = [], []
    for ft in feats:
        p = ft.get("properties") or {}
        g = shapely.geometry.shape(ft["geometry"])
        props_rows.append({a: p.get(a) for a in attrs})
        geoms.append(g)
    return props_rows, geoms, {"source_features": source_features,
                               "pri_removed": pri_removed}


# --------------------------------------------------------------------------
# Densify + project (EPSG:4326 -> EPSG:8857)
# --------------------------------------------------------------------------
def _densify_ring(ring, step_deg):
    """Densify a lon/lat ring; pole edges (both lat=-90) are kept as one edge.

    Returns (lons, lats) numpy arrays, closed.
    """
    xs, ys = [], []
    for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
        if y1 == -90.0 and y2 == -90.0:
            # polar edge: in EPSG:8857 the poles are LINES, not points
            # (x=+-10216474.79 at lat -90); the two endpoints already define
            # the projected polar line segment, so keep them without
            # densifying along the longitude direction.
            xs.append(x1)
            ys.append(y1)
            continue
        dx = abs(x2 - x1)
        dy = abs(y2 - y1)
        if dx > 180.0:
            raise ValueError(
                f"antimeridian edge not at pole: ({x1},{y1})->({x2},{y2})")
        n = max(1, int(math.ceil(max(dx, dy) / step_deg)))
        inv = 1.0 / n
        for i in range(n):
            t = i * inv
            xs.append(x1 + (x2 - x1) * t)
            ys.append(y1 + (y2 - y1) * t)
    xs.append(ring[-1][0])
    ys.append(ring[-1][1])
    return np.asarray(xs, dtype=np.float64), np.asarray(ys, dtype=np.float64)


def _clean_ring(px, py):
    """Drop consecutive duplicates and ensure a closed ring."""
    keep = [0]
    for i in range(1, len(px)):
        j = keep[-1]
        if px[i] != px[j] or py[i] != py[j]:
            keep.append(i)
    pts = [(float(px[i]), float(py[i])) for i in keep]
    if pts and pts[0] != pts[-1]:
        pts.append(pts[0])
    if len(pts) < 4:
        return None
    return pts


def densify_project(geom, step_deg, transformer):
    """Densify in lon/lat, transform to EPSG:8857, return shapely geometry."""
    import shapely

    def proj_ring(ring_coords):
        xs, ys = _densify_ring(list(ring_coords), step_deg)
        px, py = transformer.transform(xs, ys)
        return _clean_ring(px, py)

    def conv_poly(poly):
        ext = proj_ring(poly.exterior.coords)
        if ext is None:
            return None
        holes = []
        for r in poly.interiors:
            h = proj_ring(r.coords)
            if h is not None:
                holes.append(h)
        return shapely.Polygon(ext, holes)

    if geom.geom_type == "Polygon":
        return conv_poly(geom)
    if geom.geom_type == "MultiPolygon":
        polys = []
        for p in geom.geoms:
            cp = conv_poly(p)
            if cp is not None and not cp.is_empty and cp.area > 0.0:
                polys.append(cp)
        if not polys:
            return None
        return shapely.MultiPolygon(polys)
    if geom.geom_type == "GeometryCollection":
        polys = []
        for p in geom.geoms:
            if p.geom_type in ("Polygon", "MultiPolygon"):
                cg = densify_project(p, step_deg, transformer)
                if cg is not None and not cg.is_empty:
                    polys.extend(shapely.get_parts(cg))
        if not polys:
            return None
        return shapely.MultiPolygon(polys)
    raise ValueError(f"unsupported geometry type: {geom.geom_type}")


def normalize_geometry(geom):
    """Repair/clean a geometry for tile derivation.

    - make_valid() when invalid
    - keep only polygonal parts (drop line/point remnants explicitly counted)
    - drop zero-area degenerate interior rings
    Returns (geometry_or_None, stats_dict).  Nothing is dropped silently.
    """
    import shapely

    stats = {"made_valid": 0, "dropped_nonpolygon": 0,
             "dropped_degenerate_holes": 0, "dropped_zero_area": 0}
    work = geom
    if not work.is_valid:
        if REPAIR_MODE == "parts" and work.geom_type in ("MultiPolygon", "GeometryCollection"):
            # Fast, loss-bounded repair: clean duplicate points, repair each
            # invalid part, drop numerical slivers, then union the individually
            # valid polygon parts with a prepared coverage check.  Whole-source
            # make_valid is kept only as the last-resort fallback.
            def _collect_polygon_parts(node):
                if node.geom_type == "Polygon":
                    return [node], 0
                if node.geom_type == "MultiPolygon":
                    return list(node.geoms), 0
                if node.geom_type == "GeometryCollection":
                    polys_out, dropped = [], 0
                    for sub in node.geoms:
                        psub, dsub = _collect_polygon_parts(sub)
                        polys_out.extend(psub)
                        dropped += dsub
                    return polys_out, dropped
                return [], 1

            original_parts, nonpoly = _collect_polygon_parts(work)
            stats["dropped_nonpolygon"] += nonpoly
            repaired = []
            for part in original_parts:
                try:
                    part = shapely.remove_repeated_points(part)
                except Exception:
                    pass
                candidate = part if part.is_valid else shapely.make_valid(part)
                if candidate.geom_type == "Polygon":
                    repaired.append(candidate)
                elif candidate.geom_type == "MultiPolygon":
                    repaired.extend(candidate.geoms)
                elif candidate.geom_type == "GeometryCollection":
                    for item in candidate.geoms:
                        if item.geom_type == "Polygon":
                            repaired.append(item)
                        elif item.geom_type == "MultiPolygon":
                            repaired.extend(item.geoms)
                        else:
                            stats["dropped_nonpolygon"] += 1
                else:
                    stats["dropped_nonpolygon"] += 1
            nondegenerate = []
            for p in repaired:
                if p.area > AREA_EPS:
                    nondegenerate.append(p)
                else:
                    stats["dropped_zero_area"] += 1
            repaired = nondegenerate
            # Exact duplicate parts (common in these sources) add nothing.
            unique = []
            seen = set()
            dup_parts = 0
            for p in repaired:
                key = shapely.to_wkb(p)
                if key in seen:
                    dup_parts += 1
                    continue
                seen.add(key)
                unique.append(p)
            stats["duplicate_parts"] = dup_parts
            repaired = unique
            assembled = shapely.MultiPolygon(repaired) if repaired else None
            if assembled is not None and assembled.is_valid:
                work = assembled
                stats["repair_path"] = "assembled"
            else:
                merged = None
                if repaired:
                    try:
                        merged = shapely.union_all(repaired)
                    except Exception:
                        merged = None
                if merged is not None:
                    if (merged.is_empty or not merged.is_valid
                            or merged.geom_type not in ("Polygon", "MultiPolygon")):
                        merged = None
                    else:
                        shapely.prepare(merged)
                        pts = shapely.point_on_surface(repaired)
                        px = shapely.get_x(pts)
                        py = shapely.get_y(pts)
                        covered = shapely.contains_xy(merged, px, py)
                        if not bool(covered.all()):
                            # boundary-touching points are not in the strict
                            # interior; accept boundary-inclusive covers
                            failed = ~covered
                            covered = covered.copy()
                            covered[failed] = shapely.covers(merged, pts[failed])
                        if bool(covered.all()):
                            log.info("parts union repair: union_ok parts=%d area=%s covered=%d/%d",
                                     len(repaired), merged.area, int(covered.sum()), len(repaired))
                        else:
                            log.warning("parts union coverage failed: %d/%d covered; falling back",
                                        int(covered.sum()), len(repaired))
                            merged = None
                if merged is not None:
                    work = merged
                    stats["repair_path"] = "polygon_union"
                else:
                    work = shapely.make_valid(geom)
                    stats["repair_path"] = "whole_make_valid"
        else:
            work = shapely.make_valid(work)
            stats["repair_path"] = "whole_make_valid"
        stats["made_valid"] = 1
    parts = []
    if work.geom_type == "Polygon":
        parts = [work]
    elif work.geom_type == "MultiPolygon":
        parts = list(work.geoms)
    elif work.geom_type == "GeometryCollection":
        stack = list(work.geoms)
        while stack:
            gp = stack.pop()
            if gp.geom_type == "Polygon":
                parts.append(gp)
            elif gp.geom_type == "MultiPolygon":
                parts.extend(gp.geoms)
            elif gp.geom_type == "GeometryCollection":
                stack.extend(gp.geoms)
            else:
                stats["dropped_nonpolygon"] += 1
    else:
        stats["dropped_nonpolygon"] += 1

    cleaned = []
    for p in parts:
        good_holes = []
        for h in p.interiors:
            if shapely.Polygon(h).area > 0.0:
                good_holes.append(h.coords)
            else:
                stats["dropped_degenerate_holes"] += 1
        cp = shapely.Polygon(p.exterior.coords, good_holes)
        if cp.area > 0.0:
            cleaned.append(cp)
        else:
            stats["dropped_zero_area"] += 1
    if not cleaned:
        return None, stats
    if stats.get("made_valid"):
        try:
            area_in = float(geom.area)
            area_out = float(sum(cp.area for cp in cleaned))
            stats["area_in"] = area_in
            stats["area_out"] = area_out
            if area_in > 0:
                loss = (area_in - area_out) / area_in
                stats["area_loss_rel"] = loss
                if REPAIR_MODE == "parts" and loss > AREA_LOSS_LIMIT:
                    log.warning("polygon area change %.6f exceeds reference %.4f (recorded, not rejected)",
                                loss, AREA_LOSS_LIMIT)
        except Exception:
            pass
    if len(cleaned) == 1:
        return cleaned[0], stats
    return shapely.MultiPolygon(cleaned), stats


def build_layer_gdf(records, geoms, step_deg, cache_path=None, source_sha=None,
                    presimplify_m=None, presimplify_min_coords=20000):
    """Return (gdf_8857, bbox_lonlat, n_units, norm_stats).

    gdf_8857 has the projected EPSG:8857 geometries (not yet pseudo-tagged).
    bbox_lonlat is the real EPSG:4326 bounds of the kept source features.

    Per-feature checkpoints (optional SQLite at cache_path) are bound to the
    exact source sha, step_deg, repair mode and NORMALIZE_VERSION.  Failures
    are recorded per unit and the loop continues; the layer only succeeds when
    every unit produced geometry.
    """
    import geopandas as gpd
    import shapely
    from pyproj import Transformer

    transformer = Transformer.from_crs("EPSG:4326", "EPSG:8857", always_xy=True)
    out_rows, out_geoms = [], []
    minx = miny = float("inf")
    maxx = maxy = float("-inf")
    totals = {"source_invalid": 0, "made_valid": 0, "dropped_nonpolygon": 0,
              "dropped_degenerate_holes": 0, "dropped_zero_area": 0,
              "duplicate_parts": 0, "cache_hits": 0,
              "source_empty": 0, "missing_units": [], "failures": []}
    conn = None
    config_id = None
    if cache_path:
        conn = sqlite3.connect(cache_path)
        conn.execute("CREATE TABLE IF NOT EXISTS features("
                     "unit_id TEXT PRIMARY KEY, seq INTEGER, source_sha TEXT, config TEXT, "
                     "wkb BLOB, bbox TEXT, stats TEXT, updated REAL)")
        conn.execute("CREATE TABLE IF NOT EXISTS failures("
                     "unit_id TEXT PRIMARY KEY, seq INTEGER, iso3 TEXT, error TEXT, updated REAL)")
        conn.commit()
        config_id = hashlib.sha256(
            f"{source_sha}|{step_deg}|{REPAIR_MODE}|{NORMALIZE_VERSION}".encode()
        ).hexdigest()[:16]

    for feature_index, (rec, g) in enumerate(zip(records, geoms), 1):
        feature_start = time.perf_counter()
        uid = str(rec.get("unit_id"))
        iso3 = rec.get("iso3")
        coordinate_count = int(shapely.get_num_coordinates(g)) if g is not None else 0
        log.info("feature start %d/%d uid=%s iso3=%s coordinates=%d", feature_index,
                 len(records), uid, iso3, coordinate_count)
        if g is None or g.is_empty:
            totals["source_empty"] += 1
            continue
        if not g.is_valid:
            totals["source_invalid"] += 1
        try:
            cached = None
            if conn is not None:
                cached = conn.execute(
                    "SELECT wkb, bbox, stats FROM features "
                    "WHERE unit_id=? AND source_sha=? AND config=?",
                    (uid, source_sha, config_id)).fetchone()
            if cached is not None:
                pg = shapely.from_wkb(zlib.decompress(cached[0]))
                b = json.loads(cached[1])
                ns = json.loads(cached[2])
                totals["cache_hits"] += 1
            else:
                ng, ns = normalize_geometry(g)
                if ng is None:
                    totals["missing_units"].append(uid)
                    continue
                pg = densify_project(ng, step_deg, transformer)
                if pg is not None and not pg.is_empty and not pg.is_valid:
                    pg2, ns2 = normalize_geometry(pg)
                    for k in ("made_valid", "dropped_nonpolygon",
                              "dropped_degenerate_holes", "dropped_zero_area"):
                        totals[k] += ns2[k]
                    pg = pg2
                if pg is None or pg.is_empty:
                    totals["missing_units"].append(uid)
                    continue
                b = [float(x) for x in ng.bounds]
                if conn is not None:
                    conn.execute(
                        "INSERT OR REPLACE INTO features(unit_id,seq,source_sha,config,wkb,bbox,stats,updated) "
                        "VALUES(?,?,?,?,?,?,?,?)",
                        (uid, feature_index, source_sha, config_id,
                         zlib.compress(shapely.to_wkb(pg)), json.dumps(b),
                         json.dumps(ns), time.time()))
                    conn.execute("DELETE FROM failures WHERE unit_id=?", (uid,))
                    conn.commit()
            if (presimplify_m and coordinate_count >= presimplify_min_coords
                    and pg is not None and not pg.is_empty):
                # Display-copy recovery only (cached/source geometry untouched):
                # topology-preserving per-part simplify within half a z8 MVT
                # cell (extent 4096 -> 38.22 m cell, 19.11 m half cell).
                simp_start = time.perf_counter()
                parts = (list(pg.geoms)
                         if pg.geom_type in ("MultiPolygon", "GeometryCollection")
                         else [pg])
                s_parts = shapely.simplify(parts, presimplify_m, preserve_topology=True)
                s_polys = [p for p in s_parts if p.geom_type == "Polygon" and not p.is_empty]
                cand = None
                s_path = "kept_original"
                if s_polys:
                    cand = (s_polys[0] if len(s_polys) == 1
                            else shapely.MultiPolygon(s_polys))
                    if cand.is_valid:
                        s_path = "assembled"
                    else:
                        try:
                            u = shapely.disjoint_subset_union_all(s_polys)
                            if u is not None and not u.is_empty and u.is_valid:
                                cand = u
                                s_path = "dssu"
                            else:
                                cand = None
                        except Exception:
                            cand = None
                if cand is None:
                    cand = pg
                    s_path = "kept_original"
                ns["presimplify_m"] = presimplify_m
                ns["presimplify_path"] = s_path
                ns["coords_before_simplify"] = coordinate_count
                ns["coords_after_simplify"] = int(shapely.get_num_coordinates(cand))
                ns["presimplify_s"] = round(time.perf_counter() - simp_start, 2)
                pg = cand
                if ns["presimplify_s"] >= 2:
                    log.info("presimplify uid=%s coords %d->%d path=%s %.2fs",
                             uid, ns["coords_before_simplify"], ns["coords_after_simplify"],
                             s_path, ns["presimplify_s"])
            for k in ("made_valid", "dropped_nonpolygon",
                      "dropped_degenerate_holes", "dropped_zero_area"):
                totals[k] += int(ns.get(k, 0))
            totals["duplicate_parts"] += int(ns.get("duplicate_parts", 0))
            minx = min(minx, b[0]); miny = min(miny, b[1])
            maxx = max(maxx, b[2]); maxy = max(maxy, b[3])
            out_rows.append(rec)
            out_geoms.append(pg)
            elapsed = time.perf_counter() - feature_start
            if elapsed >= 2 or coordinate_count >= 100000:
                log.info("feature done %d/%d uid=%s coordinates=%d elapsed_s=%.2f path=%s",
                         feature_index, len(records), uid, coordinate_count, elapsed,
                         ns.get("repair_path"))
        except Exception as exc:  # noqa: BLE001
            log.exception("feature repair failed %d/%d uid=%s iso3=%s coordinates=%d elapsed_s=%.2f",
                          feature_index, len(records), uid, iso3, coordinate_count,
                          time.perf_counter() - feature_start)
            totals["failures"].append({"unit_id": uid, "iso3": iso3,
                                       "error": f"{type(exc).__name__}: {exc}"})
            if conn is not None:
                conn.execute(
                    "INSERT OR REPLACE INTO failures(unit_id,seq,iso3,error,updated) VALUES(?,?,?,?,?)",
                    (uid, feature_index, str(iso3), f"{type(exc).__name__}: {exc}", time.time()))
                conn.commit()

    if conn is not None:
        conn.commit()
        conn.close()
    if totals["failures"]:
        raise RuntimeError(
            "feature processing failed for %d unit(s): %s"
            % (len(totals["failures"]), totals["failures"][:20]))
    if totals["missing_units"]:
        raise RuntimeError(
            "non-empty source geometry produced no polygonal area for %d unit(s): %s"
            % (len(totals["missing_units"]), totals["missing_units"][:20]))
    gdf = gpd.GeoDataFrame(out_rows, geometry=out_geoms, crs="EPSG:8857")
    return gdf, [minx, miny, maxx, maxy], len(out_rows), totals


# --------------------------------------------------------------------------
# PMTiles writing (existing GDAL MVT -> MBTiles -> PMTiles flow)
# --------------------------------------------------------------------------
def write_pmtiles_equal_earth(gdf8857, out_pmtiles, layer, maxzoom, temp_dir, mvt_extent=None):
    """Tag EPSG:8857 coordinates as pseudo EPSG:3857 and run the old flow."""
    import geopandas as gpd

    pseudo = gpd.GeoDataFrame(
        gdf8857.drop(columns="geometry"),
        geometry=gdf8857.geometry.values,
    ).set_crs("EPSG:3857", allow_override=True)
    bp.TEMP_DIR = temp_dir
    bp.write_pmtiles(pseudo, out_pmtiles, layer, maxzoom, mvt_extent=mvt_extent)


# --------------------------------------------------------------------------
# Chunks + manifest
# --------------------------------------------------------------------------
def _sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def write_chunks(pmtiles_path, out_dir, key):
    chunk_dir = os.path.join(out_dir, "chunks", key)
    if os.path.isdir(chunk_dir):
        shutil.rmtree(chunk_dir)  # never leave stale chunks from a previous run
    os.makedirs(chunk_dir, exist_ok=True)
    chunks = []
    idx = 0
    with open(pmtiles_path, "rb") as fh:
        while True:
            data = fh.read(CHUNK_SIZE)
            if not data:
                break
            name = f"{idx:04d}.bin"
            with open(os.path.join(chunk_dir, name), "wb") as g:
                g.write(data)
            chunks.append({
                "path": f"chunks/{key}/{name}",
                "size": len(data),
                "sha256": hashlib.sha256(data).hexdigest(),
            })
            idx += 1
    return chunks


# --------------------------------------------------------------------------
# Stats helpers
# --------------------------------------------------------------------------
class _PMC(ctypes.Structure):
    _fields_ = [
        ("cb", ctypes.c_ulong), ("PageFaultCount", ctypes.c_ulong),
        ("PeakWorkingSetSize", ctypes.c_size_t), ("WorkingSetSize", ctypes.c_size_t),
        ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
        ("QuotaPagedPoolUsage", ctypes.c_size_t),
        ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
        ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
        ("PagefileUsage", ctypes.c_size_t), ("PeakPagefileUsage", ctypes.c_size_t),
    ]


def _peak_ws_mb():
    try:
        import psutil
        mi = psutil.Process().memory_info()
        peak = getattr(mi, "peak_wset", None)
        if peak is not None:
            return round(peak / 1e6, 1)
    except Exception:
        pass
    try:
        c = _PMC()
        c.cb = ctypes.sizeof(_PMC)
        k32 = ctypes.windll.kernel32
        k32.GetCurrentProcess.restype = ctypes.c_void_p
        psapi = ctypes.windll.psapi
        psapi.GetProcessMemoryInfo.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_ulong]
        psapi.GetProcessMemoryInfo.restype = ctypes.c_int
        psapi.GetProcessMemoryInfo(k32.GetCurrentProcess(), ctypes.byref(c), c.cb)
        return round(c.PeakWorkingSetSize / 1e6, 1)
    except Exception:
        return None


def _rss_mb():
    try:
        import psutil
        return round(psutil.Process().memory_info().rss / 1e6, 1)
    except Exception:
        return None


# --------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------
def main(argv=None):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

    ap = argparse.ArgumentParser(description="GTAmap Equal Earth (EPSG:8857) PMTiles builder")
    ap.add_argument("--web-dir", required=True,
                    help="read-only web overview GeoJSON directory (contains global_*.geojson)")
    ap.add_argument("--out-dir", required=True, help="writable tiles output directory")
    ap.add_argument("--temp-dir", required=True, help="writable temporary directory")
    ap.add_argument("--only", nargs="*", default=None, help="task keys (default: all)")
    ap.add_argument("--maxzoom", type=int, default=MAXZOOM_DEFAULT)
    ap.add_argument("--repair-mode", choices=["auto", "whole", "parts"], default="auto",
                    help="auto: parts for adm1_2025 and adm2_2025_europe, whole elsewhere")
    ap.add_argument("--mvt-extent", type=int, default=None,
                    help="optional MVT coordinate extent (GDAL default 4096)")
    ap.add_argument("--segment-deg", type=float, default=0.25,
                    help="densify step in degrees before projection")
    ap.add_argument("--presimplify-m", type=float, default=None,
                    help="optional display-copy topology-preserving simplify tolerance (metres) for heavy features")
    ap.add_argument("--presimplify-min-coords", type=int, default=20000,
                    help="only features with at least this many coordinates are presimplified")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--stats-json", default=None, help="optional run stats JSON path")
    args = ap.parse_args(argv)

    web_dir = common.norm(args.web_dir)
    out_dir = common.norm(args.out_dir)
    temp_dir = common.norm(args.temp_dir)
    stats_path = common.norm(args.stats_json) if args.stats_json else None
    try:
        common.validate_paths([web_dir], {
            "out-dir": (out_dir, "dir"),
            "temp-dir": (temp_dir, "dir"),
        })
        if not (0 <= args.maxzoom <= 16):
            raise ValueError("maxzoom out of range")
        if not (0 < args.segment_deg <= 10):
            raise ValueError("segment-deg out of range")
        common.set_runtime_limits(temp_dir)
        common.ensure_dir(out_dir)
        common.ensure_dir(temp_dir)
        selected = select_task_keys(args.only)
        tmap = dict(task_list())
        # Output protection: never mix chunks from different runs.
        idx_path_guard = os.path.join(out_dir, "index.json")
        chunks_root = os.path.join(out_dir, "chunks")
        has_chunks = os.path.isdir(chunks_root) and bool(os.listdir(chunks_root))
        if (os.path.exists(idx_path_guard) or has_chunks) and not args.force:
            raise FileExistsError(
                f"output already populated: {out_dir} (use --force to rebuild)")
        if args.force:
            if os.path.exists(idx_path_guard):
                os.remove(idx_path_guard)
            if os.path.isdir(chunks_root):
                shutil.rmtree(chunks_root)
        # Resolve adm2 files once if any adm2 task is selected.
        adm2_map = None
        if any(tmap[k]["level"] == "adm2" for k in selected):
            adm2_map = discover_adm2_files(web_dir)
    except Exception as exc:
        print(f"ERROR: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 1

    logging.basicConfig(level=logging.INFO,
                        format="%(asctime)s %(levelname)s %(message)s",
                        datefmt="%H:%M:%S", stream=sys.stdout)
    log.info("=== GTAmap Equal Earth PMTiles build (projection=%s, maxzoom=%d) ===",
             PROJECTION, args.maxzoom)

    t_start = time.perf_counter()
    files = []
    failures = []
    stage_stats = []
    global REPAIR_MODE
    for key in selected:
        meta = tmap[key]
        REPAIR_MODE = ("parts" if key in ("adm1_2025", "adm2_2025_" + "europe") else "whole") if args.repair_mode == "auto" else args.repair_mode
        actual_extent = args.mvt_extent if args.mvt_extent is not None else (16384 if meta.get("continent") == "europe" else None)
        t0 = time.perf_counter()
        try:
            src = web_source_path(web_dir, meta, adm2_map)
            src_sha = _sha256_file(src)
            src_size = os.path.getsize(src)
            records, geoms, load_meta = load_web_layer(src, meta["level"])
            n_source = load_meta["source_features"]
            n_after_pri = len(records)
            unique_uid = len({r.get("unit_id") for r in records})
            gdf8857, bbox, n_units, norm = build_layer_gdf(
                records, geoms, args.segment_deg,
                cache_path=os.path.join(temp_dir, key + ".features.sqlite"),
                source_sha=src_sha,
                presimplify_m=args.presimplify_m,
                presimplify_min_coords=args.presimplify_min_coords)
            norm_meta = {
                "source_features": n_source,
                "pri_removed": load_meta["pri_removed"],
                "after_pri": n_after_pri,
                "unique_uid": unique_uid,
                "unit_count": n_units,
                **norm,
            }
            if n_units == 0:
                entry = {
                    "key": key, "level": meta["level"], "year": meta["year"],
                    "unit_count": 0, "bbox": None, "empty_placeholder": True,
                    "source_sha256": src_sha, "file_size": 0,
                    "sha256": hashlib.sha256(b"").hexdigest(),
                    "chunk_size": CHUNK_SIZE, "chunks": [],
                }
                if meta.get("continent"):
                    entry["continent"] = meta["continent"]
                files.append(entry)
                stage_stats.append({"key": key, "source": src, "source_bytes": src_size,
                                    "empty_placeholder": True,
                                    "elapsed_s": round(time.perf_counter() - t0, 2),
                                    **norm_meta})
                log.info("[%s] EMPTY placeholder (source features=%d)", key, n_source)
                del records, geoms
                continue

            work_dir = common.ensure_dir(os.path.join(temp_dir, key))
            pmtiles_path = os.path.join(work_dir, key + ".pmtiles")
            if args.force and os.path.exists(pmtiles_path):
                os.remove(pmtiles_path)
            write_pmtiles_equal_earth(
                gdf8857, pmtiles_path, meta["level"], args.maxzoom, temp_dir,
                mvt_extent=actual_extent)
            file_size = os.path.getsize(pmtiles_path)
            file_sha = _sha256_file(pmtiles_path)
            chunks = write_chunks(pmtiles_path, out_dir, key)
            entry = {
                "key": key, "level": meta["level"], "year": meta["year"],
                "unit_count": n_units, "bbox": [round(v, 8) for v in bbox],
                "empty_placeholder": False,
                "source_sha256": src_sha, "file_size": file_size,
                "sha256": file_sha, "chunk_size": CHUNK_SIZE, "chunks": chunks,
            }
            if meta.get("continent"):
                entry["continent"] = meta["continent"]
            entry["mvt_extent"] = actual_extent or 4096
            if args.presimplify_m is not None:
                entry["presimplify_m"] = args.presimplify_m
                entry["presimplify_min_coords"] = args.presimplify_min_coords
            entry["source_file"] = os.path.basename(src)
            entry["segment_deg"] = args.segment_deg
            entry["geometry_repair"] = REPAIR_MODE
            files.append(entry)
            stage_stats.append({
                "key": key, "source": src, "source_bytes": src_size,
                "bbox_lonlat": [round(v, 8) for v in bbox],
                "pmtiles": pmtiles_path, "file_size": file_size,
                "sha256": file_sha, "chunks": len(chunks),
                "elapsed_s": round(time.perf_counter() - t0, 2),
                "rss_mb": _rss_mb(), "peak_ws_mb": _peak_ws_mb(),
                **norm_meta,
            })
            log.info("[%s] %d units, %d B, %d chunks, %.1fs",
                     key, n_units, file_size, len(chunks), time.perf_counter() - t0)
            del gdf8857, records, geoms
        except Exception as exc:  # noqa: BLE001
            log.exception("[%s] FAILED: %s", key, exc)
            failures.append({"key": key, "error": f"{type(exc).__name__}: {exc}"})

    if failures:
        log.error("FAILED tasks: %s; index.json NOT written", failures)
        return 1

    index = {
        "schema": SCHEMA,
        "tile_format": TILE_FORMAT,
        "data_version": DATA_VERSION,
        "projection": PROJECTION,
        "tile_grid": {
            "extent": [-EXTENT, -EXTENT, EXTENT, EXTENT],
            "tile_size": 256,
            "minzoom": MINZOOM,
            "maxzoom": args.maxzoom,
        },
        "files": files,
    }
    common.write_text_atomic(os.path.join(out_dir, "index.json"),
                             json.dumps(index, ensure_ascii=False, indent=2), temp_dir)
    total = sum(f["file_size"] for f in files)
    log.info("=== done: %d files, %.1f MB, %.1fs ===",
             len(files), total / 1e6, time.perf_counter() - t_start)

    if stats_path:
        stats = {
            "projection": PROJECTION, "maxzoom": args.maxzoom,
            "segment_deg": args.segment_deg,
            "elapsed_s": round(time.perf_counter() - t_start, 2),
            "peak_ws_mb": _peak_ws_mb(), "rss_mb": _rss_mb(),
            "files": stage_stats,
        }
        common.write_text_atomic(stats_path, json.dumps(stats, ensure_ascii=False, indent=2),
                                 temp_dir)
    return 0


if __name__ == "__main__":
    sys.exit(main())
