#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Website production data builder for GTAmap.

Refactored from the historical site-workspace ``build_site_data.py``
(2026-09-30 revision, v1.0 defaults plus the v1.1 ADM1-2025 direct path).
All paths are now explicit CLI arguments and the tool refuses to write inside
its read-only source/events trees.

Outputs under ``--output-root``:
  1) ``web/global_*.geojson`` - simplified map layers:
     ADM0/ADM1 for 2000, 2010, 2020, 2025 and ADM2 2025 split by continent.
     Pipeline: make_valid -> drop tiny parts (keep largest per feature) ->
     per-part simplify -> optional point cap -> coordinate rounding.
  2) ``countries/{ISO3}.zip`` - per-country packages. Parquet/GPKG members are
     copied with STORED, CSV/README members with DEFLATED; a README.txt is
     generated.  Output is guarded against overwriting the read-only source.
  3) ``country_manifest.csv``, ``events_summary.csv``, ``stats.json``,
     ``index.json``, optional ``all_events.csv`` and a copy of the release
     ``manifest.csv``.

Usage:
  python scripts/site_data/build_site_data.py all \
      --source-root /path/to/source --output-root /path/to/site-data \
      --events-root /path/to/events --temp-dir /path/to/tmp [--version v1.1]

  # or a single phase / selector
  python scripts/site_data/build_site_data.py web adm1_2025 \
      --source-root ... --output-root ... --temp-dir ... [--force]

Historical caveat: this generator is the existing production algorithm, not
a claim of byte-identical reproduction of every published v1.1 artifact.
Generated dates/order metadata and ZIP timestamps depend on the run.
"""
from __future__ import annotations

import argparse
import gc
import io
import json
import os
import re
import shutil
import struct
import sys
import time
import zipfile

_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)
import common  # noqa: E402

YEARS = [2000, 2010, 2020, 2025]

# ---- simplification parameters (historically tuned) ----
# tol: topology-preserving simplify tolerance (degrees);
# min_area: tiny-part filter threshold (deg^2);
# rp: coordinate decimal places;
# small_area/small_tol: aggressive DP simplify for non-largest parts;
# max_pts: per-feature point cap (bisection DP tolerance).
PARAMS = {
    "adm0": dict(tol=0.25, min_area=0.15, rp=3, small_area=0.15, small_tol=0.15,
                 max_pts=800, chunk=50),
    "adm1": dict(tol=0.05, min_area=0.0005, rp=4, small_area=0.002, small_tol=0.05,
                 chunk=500),
    "adm2": dict(tol=0.1, min_area=0.0002, rp=4, small_area=0.0005, small_tol=0.05,
                 chunk=500),
}
ADM0_COLS = ["iso3", "name", "conf_grade", "src_name", "unit_id", "area_km2",
             "political_view", "disputed"]
ADM1_COLS = ["unit_id", "iso3", "name", "parent_unit_id", "conf_grade", "area_km2",
             "political_view", "disputed"]
ADM2_COLS = ["unit_id", "iso3", "name", "parent_unit_id", "conf_grade",
             "political_view", "disputed"]

# ISO3 -> continent (kept from the original script; unlisted -> other).
_CONT_GROUPS = {
    "africa": "AGO BDI BEN BFA BWA CAF CIV CMR COD COG COM CPV DJI DZA EGY ERI ETH "
              "GAB GHA GIN GMB GNB GNQ KEN LBR LBY LSO MAR MDG MLI MOZ MRT MUS MWI "
              "MYT NAM NER NGA REU RWA SDN SEN SHN SLE SOM SSD STP SWZ SYC TCD TGO "
              "TUN TZA UGA ZAF ZMB ZWE",
    "asia": "AFG ARE ARM AZE BGD BHR BRN BTN CHN GEO IDN IND IRN IRQ ISR JOR JPN "
            "KAZ KGZ KHM KOR KWT LAO LBN LKA MDV MMR MNG MYS NPL OMN PAK PHL PRK "
            "QAT SAU SGP SYR THA TJK TKM TLS TUR TWN UZB VNM YEM PSE",
    "europe": "ALB AND AUT BEL BGR BIH BLR CHE CYP CZE DEU DNK ESP EST FIN FRO FRA "
              "GBR GIB GRC HRV HUN IRL ISL ITA LIE LTU LUX LVA MCO MDA MKD MLT "
              "MNE NLD NOR POL PRT ROU RUS SMR SRB SVK SVN SWE UKR VAT XKX IMN GGY",
    "north_america": "AIA ATG BHS BLZ BMU BRB CAN CUW CYM CRI CUB DMA DOM GRD GTM "
                     "HND HTI JAM KNA LCA MEX MSR NIC PAN PRI SLV SPM TTO TCA "
                     "VGB VIR BLM ABW BES GLP MTQ USA",
    "south_america": "ARG BOL BRA CHL COL ECU FLK GUF GUY PER PRY SUR URY VEN",
    "oceania": "ASM AUS COK FJI FSM GUM KIR MHL MNP NRU NZL NIU PLW PCN PYF SLB "
               "TKL TON TUV VUT WLF WSM NCL PNG",
    "antarctica": "ATA",
}
ISO_CONT = {}
for _c, _l in _CONT_GROUPS.items():
    for _i in _l.split():
        ISO_CONT[_i] = _c
CONT_ORDER = ["africa", "asia", "europe", "north_america", "south_america",
              "oceania", "antarctica", "other"]

# Cartographic policy labels retained from the original generator.
REGION_LABEL = {
    "TWN": ("中国台湾地区", "China Taiwan region",
            "本数据包为**中国台湾地区**的区域数据，台湾是中国的一个省级行政单元，\n"
            "不作为独立国家实体呈现。全球底图见 global 数据（台湾已并入中国）。\n"
            "This package covers the **China Taiwan region**; Taiwan is an administrative\n"
            "province of China and is not presented as a separate country entity.\n"),
}
NON_COUNTRY = {"TWN"}


def log(*args):
    print(f"[{time.strftime('%H:%M:%S')}]", *args, flush=True)


# ---------------------------------------------------------------- geometry
def _flatten_polygons(arr):
    import numpy as np
    import shapely

    parts, idx = shapely.get_parts(arr, return_index=True)
    for _ in range(6):
        coll = np.isin(shapely.get_type_id(parts), [6, 7])
        if not coll.any():
            break
        sub, sub_i = shapely.get_parts(parts[coll], return_index=True)
        parts = np.concatenate([parts[~coll], sub])
        idx = np.concatenate([idx[~coll], idx[coll][sub_i]])
    return parts, idx


def clean_geoms(arr, min_area):
    """Extract polygon parts, drop parts below ``min_area`` (deg^2).

    If every part of a feature is filtered, keep its largest polygon part so
    small island states survive.
    """
    import numpy as np
    import pandas as pd
    import shapely

    parts, flat_i = _flatten_polygons(arr)
    is_poly = shapely.get_type_id(parts) == 3
    areas = shapely.area(parts)
    keep = is_poly & (areas >= min_area)
    if not keep.all():
        df = pd.DataFrame({"i": flat_i, "a": np.where(is_poly, areas, np.nan),
                           "keep": keep})
        nkeep = df.groupby("i")["keep"].transform("sum")
        empty = df[(nkeep == 0) & df["a"].notna()]
        if len(empty):
            df.loc[empty.groupby("i")["a"].idxmax(), "keep"] = True
        k = df["keep"].values
        parts, flat_i = parts[k], flat_i[k]
    order = np.argsort(flat_i, kind="stable")
    flat_i, parts = flat_i[order], parts[order]
    uniq = np.unique(flat_i)
    geoms = shapely.multipolygons(parts, indices=np.searchsorted(uniq, flat_i))
    return geoms, uniq


def make_valid_safe(arr):
    """force_2d then make_valid; fall back feature-by-feature on GEOS errors."""
    import numpy as np
    import shapely

    arr = shapely.force_2d(arr)
    bad = ~shapely.is_valid(arr)
    if not bad.any():
        return arr
    arr = arr.copy()
    try:
        arr[bad] = shapely.make_valid(arr[bad])
    except shapely.errors.GEOSException:
        for i in np.where(bad)[0]:
            try:
                arr[i] = shapely.make_valid(arr[i])
            except shapely.errors.GEOSException:
                arr[i] = None
    return arr


def simplify_by_part(geoms, tol, small_area=None, small_tol=None):
    """Simplify each part; small non-largest parts use non-topological DP."""
    import numpy as np
    import pandas as pd
    import shapely

    parts, idx = shapely.get_parts(geoms, return_index=True)
    if small_area is not None and small_tol is not None:
        a = shapely.area(parts)
        rank = pd.Series(a).groupby(idx).rank(ascending=False, method="first").values
        small = (a < small_area) & (rank > 1)
        if small.any():
            out = parts.copy()
            out[small] = shapely.simplify(parts[small], tolerance=small_tol,
                                          preserve_topology=False)
            parts = out
    parts = shapely.simplify(parts, tolerance=tol, preserve_topology=True)
    ok = ~(shapely.is_empty(parts) | shapely.is_missing(parts))
    parts, idx = parts[ok], idx[ok]
    order = np.argsort(idx, kind="stable")
    parts, idx = parts[order], idx[order]
    uniq = np.unique(idx)
    out = shapely.multipolygons(parts, indices=np.searchsorted(uniq, idx))
    return out, uniq


def cap_points(geoms, max_pts, tol_lo=0.2, tol_hi=4.0, iters=7):
    """Bisect DP tolerance for features exceeding ``max_pts`` vertices."""
    import numpy as np
    import shapely

    geoms = geoms.copy()
    n = len(geoms)
    lo = np.full(n, tol_lo)
    hi = np.full(n, tol_hi)
    best = np.array([None] * n, dtype=object)
    for _ in range(iters):
        npts = shapely.get_num_coordinates(geoms)
        over = (npts > max_pts) & ~shapely.is_missing(geoms)
        if not over.any():
            break
        mid = (lo + hi) / 2.0
        cand = shapely.simplify(geoms[over], tolerance=mid[over], preserve_topology=False)
        cidx = np.where(over)[0]
        okc = ~(shapely.is_missing(cand) | shapely.is_empty(cand))
        for k, i in enumerate(cidx):
            if not okc[k]:
                continue
            c = cand[k]
            if shapely.get_num_coordinates(c) <= max_pts:
                best[i] = c
                hi[i] = mid[i]
            else:
                lo[i] = mid[i]
    for i in range(n):
        if best[i] is not None:
            geoms[i] = best[i]
    return geoms


def to_geojson(gdf, path, tol, keep_cols, min_area, rp=4, small_area=None,
               small_tol=None, max_pts=None, chunk=200, temp_dir=None):
    """In-memory GeoDataFrame path (legacy helper; kept for completeness)."""
    import numpy as np
    import shapely

    if temp_dir is None:
        raise ValueError("temp_dir is required")
    t0 = time.time()
    arr_all = np.asarray(gdf.geometry.values, dtype=object)
    n = len(gdf)
    g_parts, i_parts = [], []
    for s in range(0, n, chunk):
        arr = make_valid_safe(arr_all[s:s + chunk])
        geoms, idx = clean_geoms(arr, min_area)
        geoms, idx = simplify_by_part(geoms, tol, small_area, small_tol)
        if max_pts:
            geoms = cap_points(geoms, max_pts)
        coords = shapely.get_coordinates(geoms)
        np.round(coords, rp, out=coords)
        geoms = shapely.set_coordinates(geoms, coords)
        ok = ~(shapely.is_empty(geoms) | shapely.is_missing(geoms))
        if ok.any():
            g_parts.append(geoms[ok])
            i_parts.append(idx[ok] + s)
    geoms = np.concatenate(g_parts) if g_parts else np.array([], dtype=object)
    idx = np.concatenate(i_parts) if i_parts else np.array([], dtype=int)
    if len(geoms) == 0:
        raise RuntimeError(f"no valid geometries rendered for {path}; refusing empty GeoJSON")
    props = gdf.iloc[idx][[c for c in keep_cols if c in gdf.columns]].reset_index(drop=True)
    props = json.loads(props.to_json(orient="records", force_ascii=False))
    gj = shapely.to_geojson(geoms)
    feats = ",".join(
        '{"type":"Feature","properties":%s,"geometry":%s}' % (json.dumps(p, ensure_ascii=False), g)
        for p, g in zip(props, gj))
    with common.temp_workspace(temp_dir, "web", ".geojson") as tmp_path:
        with open(tmp_path, "w", encoding="utf-8") as f:
            f.write('{"type":"FeatureCollection","features":[' + feats + "]}")
        common.commit_file(tmp_path, path)
    mb = os.path.getsize(path) / 1e6
    log(f"  {os.path.basename(path)}: {len(geoms)} 要素, {mb:.1f} MB, {time.time()-t0:.0f}s")
    return mb


def _render_batch(tbl, keep_cols, tol, min_area, rp, small_area, small_tol, max_pts):
    """Render one bounded Arrow batch; return (iso3, feature-json) pairs."""
    import numpy as np
    import pandas as pd  # noqa: F401  (kept for the to_json path)
    import shapely

    wkb = np.asarray(tbl.column("geometry").to_pylist(), dtype=object)
    geoms = make_valid_safe(shapely.from_wkb(wkb))
    del wkb
    geoms, idx = clean_geoms(geoms, min_area)
    if len(geoms) == 0:
        return []
    geoms, idx = simplify_by_part(geoms, tol, small_area, small_tol)
    if max_pts:
        geoms = cap_points(geoms, max_pts)
    coords = shapely.get_coordinates(geoms)
    np.round(coords, rp, out=coords)
    geoms = shapely.set_coordinates(geoms, coords)
    ok = ~(shapely.is_empty(geoms) | shapely.is_missing(geoms))
    if not ok.any():
        return []
    geoms = geoms[ok]
    idx = idx[ok]

    attrs = [c for c in keep_cols if c in tbl.column_names]
    rows = tbl.drop_columns(["geometry"]).to_pandas().iloc[idx][attrs].reset_index(drop=True)
    props = json.loads(rows.to_json(orient="records", force_ascii=False))
    iso3 = rows["iso3"].astype(str).tolist()
    geometries = shapely.to_geojson(geoms)
    return [(iso, '{"type":"Feature","properties":%s,"geometry":%s}' %
             (json.dumps(prop, ensure_ascii=False), geom))
            for iso, prop, geom in zip(iso3, props, geometries)]


def _wkb_uint(view, offset, endian):
    if offset + 4 > len(view):
        raise ValueError("Truncated WKB integer")
    return struct.unpack_from(endian + "I", view, offset)[0], offset + 4


def _wkb_header(view, offset):
    if offset + 5 > len(view):
        raise ValueError("Truncated WKB geometry header")
    order = view[offset]
    if order not in (0, 1):
        raise ValueError(f"Invalid WKB byte order: {order}")
    endian = "<" if order == 1 else ">"
    raw_type = struct.unpack_from(endian + "I", view, offset + 1)[0]
    offset += 5
    has_z = bool(raw_type & 0x80000000)
    has_m = bool(raw_type & 0x40000000)
    has_srid = bool(raw_type & 0x20000000)
    kind = raw_type & 0x1FFFFFFF
    if kind >= 3000:
        kind -= 3000
        has_z, has_m = True, True
    elif kind >= 2000:
        kind -= 2000
        has_m = True
    elif kind >= 1000:
        kind -= 1000
        has_z = True
    if has_srid:
        _, offset = _wkb_uint(view, offset, endian)
    return endian, kind, 2 + int(has_z) + int(has_m), offset


def _wkb_sequence_json(view, offset, count, dims, endian, tol, rp, closed=False):
    import numpy as np
    import shapely

    nbytes = count * dims * 8
    if offset + nbytes > len(view):
        raise ValueError("Truncated WKB coordinate sequence")
    dtype = np.dtype(endian + "f8")
    coords = np.frombuffer(view, dtype=dtype, count=count * dims, offset=offset).reshape(count, dims)
    xy = coords[:, :2]
    if count <= (4 if closed else 2):
        out = xy
        points = ["[" + format(float(p[0]), f".{rp}f") + "," +
                  format(float(p[1]), f".{rp}f") + "]" for p in out]
        return "[" + ",".join(points) + "]", offset + nbytes

    # A few national polygons contain multi-million-vertex rings. Feeding an
    # entire ring to GEOS can exceed the workstation memory budget; simplify
    # overlapping coordinate windows independently and join at shared ends.
    window = 32768
    step = window - 1
    pieces, out_count, last = [], 0, None
    for start in range(0, count - 1, step):
        segment = xy[start:min(count, start + window)]
        line = shapely.linestrings(segment)
        simplified = shapely.simplify(line, tolerance=tol, preserve_topology=False)
        out = shapely.get_coordinates(simplified)
        begin = 1 if last is not None and len(out) and np.array_equal(out[0], last) else 0
        if begin < len(out):
            chunk = ["[" + format(float(p[0]), f".{rp}f") + "," +
                     format(float(p[1]), f".{rp}f") + "]" for p in out[begin:]]
            pieces.append(",".join(chunk))
            out_count += len(chunk)
            last = out[-1]
        del line, simplified, out, segment

    if closed and out_count < 4:
        sample_n = min(count, 64)
        sample_idx = np.linspace(0, count - 1, num=sample_n, dtype=np.int64)
        sample = xy[sample_idx]
        points = ["[" + format(float(p[0]), f".{rp}f") + "," +
                  format(float(p[1]), f".{rp}f") + "]" for p in sample]
        return "[" + ",".join(points) + "]", offset + nbytes
    return "[" + ",".join(pieces) + "]", offset + nbytes


def _wkb_payload(view, offset, tol, rp):
    endian, kind, dims, offset = _wkb_header(view, offset)
    if kind == 1:
        import numpy as np

        nbytes = dims * 8
        if offset + nbytes > len(view):
            raise ValueError("Truncated WKB point")
        vals = np.frombuffer(view, dtype=np.dtype(endian + "f8"), count=dims, offset=offset)
        payload = ("[" + format(float(vals[0]), f".{rp}f") + "," +
                   format(float(vals[1]), f".{rp}f") + "]")
        return kind, payload, offset + nbytes
    if kind in (2, 3):
        if kind == 2:
            count, offset = _wkb_uint(view, offset, endian)
            payload, offset = _wkb_sequence_json(view, offset, count, dims, endian, tol, rp)
            return kind, payload, offset
        ring_count, offset = _wkb_uint(view, offset, endian)
        rings = []
        for _ in range(ring_count):
            count, offset = _wkb_uint(view, offset, endian)
            ring, offset = _wkb_sequence_json(view, offset, count, dims, endian, tol, rp, closed=True)
            rings.append(ring)
        return kind, "[" + ",".join(rings) + "]", offset
    if kind in (4, 5, 6, 7):
        count, offset = _wkb_uint(view, offset, endian)
        items = []
        expected = {4: 1, 5: 2, 6: 3}.get(kind)
        for _ in range(count):
            child_kind, child_payload, offset = _wkb_payload(view, offset, tol, rp)
            if kind == 7:
                child_name = {1: "Point", 2: "LineString", 3: "Polygon",
                              4: "MultiPoint", 5: "MultiLineString", 6: "MultiPolygon",
                              7: "GeometryCollection"}.get(child_kind)
                if child_name is None:
                    raise ValueError(f"Unsupported WKB geometry type: {child_kind}")
                key = "geometries" if child_kind == 7 else "coordinates"
                items.append('{"type":"' + child_name + '","' + key + '":' + child_payload + "}")
            else:
                if child_kind != expected:
                    raise ValueError(f"Unexpected child WKB type {child_kind} in multi-geometry {kind}")
                items.append(child_payload)
        return kind, "[" + ",".join(items) + "]", offset
    raise ValueError(f"Unsupported WKB geometry type: {kind}")


def _wkb_write_sequence(view, offset, count, dims, endian, tol, rp, out, closed=False):
    import numpy as np
    import shapely

    nbytes = count * dims * 8
    if offset + nbytes > len(view):
        raise ValueError("Truncated WKB coordinate sequence")
    dtype = np.dtype(endian + "f8")
    coords = np.frombuffer(view, dtype=dtype, count=count * dims, offset=offset).reshape(count, dims)
    xy = coords[:, :2]
    ring_pos = out.tell()
    out.write("[")
    emitted, comma = 0, False

    def emit(points):
        nonlocal emitted, comma
        for point in points:
            if comma:
                out.write(",")
            out.write("[" + format(float(point[0]), f".{rp}f") + "," +
                      format(float(point[1]), f".{rp}f") + "]")
            emitted += 1
            comma = True

    threshold = 4 if closed else 2
    if count <= threshold:
        emit(xy)
    elif count <= 32768:
        line = shapely.linestrings(np.ascontiguousarray(xy))
        simplified = shapely.simplify(line, tolerance=tol, preserve_topology=False)
        emit(shapely.get_coordinates(simplified))
    else:
        window = 32768
        step = window - 1
        last = None
        for start in range(0, count - 1, step):
            segment = np.ascontiguousarray(xy[start:min(count, start + window)])
            line = shapely.linestrings(segment)
            simplified = shapely.simplify(line, tolerance=tol, preserve_topology=False)
            points = shapely.get_coordinates(simplified)
            begin = 1 if last is not None and len(points) and np.array_equal(points[0], last) else 0
            emit(points[begin:])
            if len(points):
                last = np.array(points[-1], copy=True)
            del segment, line, simplified, points

    if closed and emitted < 4:
        out.seek(ring_pos)
        out.truncate()
        out.write("[")
        emitted, comma = 0, False
        sample_idx = np.linspace(0, count - 1, num=min(count, 64), dtype=np.int64)
        emit(xy[sample_idx])
    out.write("]")
    return offset + nbytes


def _wkb_write_coordinates(view, offset, kind, dims, endian, tol, rp, out):
    import numpy as np

    if kind == 1:
        nbytes = dims * 8
        if offset + nbytes > len(view):
            raise ValueError("Truncated WKB point")
        vals = np.frombuffer(view, dtype=np.dtype(endian + "f8"), count=dims, offset=offset)
        if not np.isfinite(vals[:2]).all():
            out.write("null")
        else:
            out.write("[" + format(float(vals[0]), f".{rp}f") + "," +
                      format(float(vals[1]), f".{rp}f") + "]")
        return offset + nbytes
    if kind == 2:
        count, offset = _wkb_uint(view, offset, endian)
        return _wkb_write_sequence(view, offset, count, dims, endian, tol, rp, out)
    if kind == 3:
        ring_count, offset = _wkb_uint(view, offset, endian)
        out.write("[")
        for ring_index in range(ring_count):
            if ring_index:
                out.write(",")
            count, offset = _wkb_uint(view, offset, endian)
            offset = _wkb_write_sequence(view, offset, count, dims, endian,
                                         tol, rp, out, closed=True)
        out.write("]")
        return offset
    if kind in (4, 5, 6):
        count, offset = _wkb_uint(view, offset, endian)
        out.write("[")
        expected = {4: 1, 5: 2, 6: 3}[kind]
        for item_index in range(count):
            if item_index:
                out.write(",")
            child_endian, child_kind, child_dims, child_offset = _wkb_header(view, offset)
            if child_kind != expected:
                raise ValueError(f"Unexpected child WKB type {child_kind} in multi-geometry {kind}")
            offset = _wkb_write_coordinates(view, child_offset, child_kind, child_dims,
                                            child_endian, tol, rp, out)
        out.write("]")
        return offset
    raise ValueError(f"Unsupported WKB coordinate geometry type: {kind}")


def _wkb_write_object(view, offset, tol, rp, out):
    endian, kind, dims, offset = _wkb_header(view, offset)
    name = {1: "Point", 2: "LineString", 3: "Polygon", 4: "MultiPoint",
            5: "MultiLineString", 6: "MultiPolygon", 7: "GeometryCollection"}.get(kind)
    if name is None:
        raise ValueError(f"Unsupported WKB geometry type: {kind}")
    if kind == 7:
        count, offset = _wkb_uint(view, offset, endian)
        out.write('{"type":"GeometryCollection","geometries":[')
        for item_index in range(count):
            if item_index:
                out.write(",")
            _, offset = _wkb_write_object(view, offset, tol, rp, out)
        out.write("]}")
    else:
        out.write('{"type":"' + name + '","coordinates":')
        offset = _wkb_write_coordinates(view, offset, kind, dims, endian, tol, rp, out)
        out.write("}")
    return kind, offset


def _wkb_geojson_to(wkb, tol, rp, out):
    view = memoryview(wkb)
    _, end = _wkb_write_object(view, 0, tol, rp, out)
    if end != len(view):
        raise ValueError(f"WKB parser stopped at {end} of {len(view)} bytes")


def _wkb_geojson(wkb, tol, rp):
    target = io.StringIO()
    _wkb_geojson_to(wkb, tol, rp, target)
    return target.getvalue()


def _render_batch_direct(tbl, keep_cols, tol, rp):
    """Render v1.1 ADM1 using per-feature WKB streaming for oversized rows.

    Small rows retain the established Shapely path. Very large polygon rows
    are simplified one ring at a time so a single global feature cannot
    inflate a whole-geometry GEOS topology workspace. The canonical Parquet is
    read-only; this is a generalized web preview only.
    """
    import numpy as np
    import shapely

    wkb = tbl.column("geometry").to_pylist()
    attrs = [c for c in keep_cols if c in tbl.column_names]
    props = tbl.select(attrs).to_pylist()
    iso3 = [str(row.get("iso3") or "") for row in props]
    features = []
    for i, binary in enumerate(wkb):
        if binary is None:
            geom_json = "null"
        elif len(binary) >= 8 * 1024 * 1024:
            # Release QA_GATE is the validity authority. This path avoids
            # constructing or buffering a multi-million-vertex feature.
            geom_json = ("__wkb__", json.dumps(props[i], ensure_ascii=False), binary)
        else:
            geom = shapely.from_wkb([binary])
            if not bool(shapely.is_valid(geom)[0]):
                raise ValueError(f"Release-gated ADM1 geometry invalid at batch row {i}")
            geom = shapely.simplify(geom, tolerance=tol, preserve_topology=True)
            coords = shapely.get_coordinates(geom)
            np.round(coords, rp, out=coords)
            geom = shapely.set_coordinates(geom, coords)
            geom_json = shapely.to_geojson(geom)[0]
        if isinstance(geom_json, tuple) and geom_json[0] == "__wkb__":
            features.append((iso3[i], geom_json))
        else:
            features.append((iso3[i], '{"type":"Feature","properties":%s,"geometry":%s}' %
                             (json.dumps(props[i], ensure_ascii=False), geom_json)))
    return features


def to_geojson_from_parquet(src, path, tol, keep_cols, min_area, rp=4,
                            small_area=None, small_tol=None, max_pts=None,
                            batch_size=32, direct=False, temp_dir=None,
                            level=None, anchor_year=None):
    """Stream GeoParquet in bounded batches and atomically publish GeoJSON."""
    import pyarrow as pa
    import pyarrow.parquet as pq

    if temp_dir is None:
        raise ValueError("temp_dir is required")
    validate_global_web_source(src, level=level, anchor_year=anchor_year)
    t0 = time.time()
    cols = list(dict.fromkeys(keep_cols + ["geometry"]))
    pf = pq.ParquetFile(src, pre_buffer=False) if direct else pq.ParquetFile(src)
    count = 0
    with common.temp_workspace(temp_dir, "web", ".geojson") as tmp_path:
        with open(tmp_path, "w", encoding="utf-8") as out:
            out.write('{"type":"FeatureCollection","features":[')
            first = True
            for batch in pf.iter_batches(batch_size=batch_size, columns=cols, use_threads=False):
                tbl = pa.Table.from_batches([batch])
                if direct:
                    features = _render_batch_direct(tbl, keep_cols, tol, rp)
                else:
                    features = _render_batch(tbl, keep_cols, tol, min_area, rp,
                                             small_area, small_tol, max_pts)
                del tbl, batch
                for _, feature in features:
                    if not first:
                        out.write(",")
                    if isinstance(feature, tuple) and feature[0] == "__wkb__":
                        _, properties_json, binary = feature
                        out.write('{"type":"Feature","properties":' + properties_json +
                                  ',"geometry":')
                        _wkb_geojson_to(binary, tol, rp, out)
                        out.write("}")
                    else:
                        out.write(feature)
                    first = False
                    count += 1
                del features
                gc.collect()
            out.write("]}")
        if count == 0:
            raise RuntimeError(f"no features produced from {src}; refusing to publish empty GeoJSON")
        common.commit_file(tmp_path, path)
    mb = os.path.getsize(path) / 1e6
    log(f"  {os.path.basename(path)}: {count} 要素, {mb:.1f} MB, {time.time()-t0:.0f}s")
    return mb


def to_geojson_by_continent(src, out_dir, year, tol, keep_cols, min_area, rp=4,
                            small_area=None, small_tol=None, max_pts=None,
                            batch_size=64, selected_continents=None,
                            temp_dir=None):
    """Read ADM2 once, transform small batches, stream features by continent."""
    import pyarrow as pa
    import pyarrow.parquet as pq

    if temp_dir is None:
        raise ValueError("temp_dir is required")
    validate_global_web_source(src, level="adm2", anchor_year=year)
    if selected_continents is not None:
        unknown = [c for c in selected_continents if c not in CONT_ORDER]
        if unknown:
            raise ValueError(f"unknown continent selector(s): {unknown}; expected one of {CONT_ORDER}")
    os.makedirs(out_dir, exist_ok=True)
    t0 = time.time()
    pf = pq.ParquetFile(src)
    cols = list(dict.fromkeys(keep_cols + ["geometry"]))

    # Keep one temp file per continent in temp_dir until the single streaming
    # read finishes, then commit them atomically.
    temp_root = common.ensure_dir(temp_dir)
    import tempfile
    work_dir = tempfile.mkdtemp(prefix="gtamap-adm2-", dir=temp_root)
    streams, paths, counts, first = {}, {}, {}, {}
    try:
        output_continents = selected_continents or CONT_ORDER
        for cont in output_continents:
            path = os.path.join(out_dir, f"global_adm2_{year}_{cont}.geojson")
            tmp_path = os.path.join(work_dir, f"global_adm2_{year}_{cont}.geojson")
            paths[cont] = (path, tmp_path)
            streams[cont] = open(tmp_path, "w", encoding="utf-8")
            streams[cont].write('{"type":"FeatureCollection","features":[')
            counts[cont], first[cont] = 0, True

        for batch in pf.iter_batches(batch_size=batch_size, columns=cols, use_threads=False):
            tbl = pa.Table.from_batches([batch])
            features = _render_batch(tbl, keep_cols, tol, min_area, rp,
                                     small_area, small_tol, max_pts)
            del tbl, batch
            for iso, feature in features:
                cont = ISO_CONT.get(iso, "other")
                if cont not in streams:
                    continue
                stream = streams[cont]
                if not first[cont]:
                    stream.write(",")
                stream.write(feature)
                first[cont] = False
                counts[cont] += 1
            del features
            gc.collect()

        for stream in streams.values():
            stream.write("]}")
            stream.close()
        if sum(counts.values()) == 0:
            raise RuntimeError(f"no features produced from {src}; refusing to publish empty GeoJSON")
        for cont, (path, tmp_path) in paths.items():
            if counts[cont]:
                common.commit_file(tmp_path, path)
                mb = os.path.getsize(path) / 1e6
                log(f"  {os.path.basename(path)}: {counts[cont]} 要素, {mb:.1f} MB")
            else:
                if os.path.exists(tmp_path):
                    os.remove(tmp_path)
                if os.path.exists(path):
                    os.remove(path)
    except BaseException:
        for stream in streams.values():
            if not stream.closed:
                stream.close()
        shutil.rmtree(work_dir, ignore_errors=True)
        raise
    finally:
        for stream in streams.values():
            if not stream.closed:
                stream.close()
        shutil.rmtree(work_dir, ignore_errors=True)
    log(f"  ADM2 分洲流式导出完成: {sum(counts.values())} 要素, {time.time()-t0:.0f}s")


# ------------------------------------------------------------------- web
def parse_web_selector(only):
    """Validate the optional web selector; None means all configured layers."""
    if only is None:
        return None
    if only in ("adm0", "adm1", "adm2"):
        return only
    m = re.fullmatch(r"(adm0|adm1)_(\d{4})", only)
    if m and int(m.group(2)) in YEARS:
        return only
    m = re.fullmatch(r"adm2_2025_([a-z_]+)", only)
    if m and m.group(1) in CONT_ORDER:
        return only
    raise ValueError(
        f"unknown web selector {only!r}; expected adm0|adm1|adm2|adm0_YYYY|adm1_YYYY|adm2_2025_<continent>")


GLOBAL_ANCHOR_KEY_COLUMNS = ("snapshot_year", "iso3", "unit_id")
GLOBAL_IDENTITY_COLUMNS = ("iso3", "unit_id")
# Columns present in the full research global schema that are dropped by the
# legacy web/PMTiles derived cache. Their presence without snapshot_year means
# a raw research input missing its required temporal column -> reject.
GLOBAL_RAW_RESEARCH_MARKERS = ("geom_year", "vintage_year", "std_level",
                               "shape_id", "src_vintage")


def _infer_global_anchor_context(src, level=None, anchor_year=None):
    """Infer (level, anchor_year) for standard global/<year>/gtamap_*.geoparquet paths."""
    base = os.path.basename(str(src))
    m = re.search(r"(adm[012])[_-](\d{4})", base, re.I)
    if level is None and m:
        level = m.group(1).lower()
    if anchor_year is None and m:
        anchor_year = int(m.group(2))
    if anchor_year is None:
        parent = os.path.basename(os.path.dirname(str(src)))
        if re.fullmatch(r"\d{4}", parent):
            anchor_year = int(parent)
    if level is None:
        m2 = re.search(r"(adm[012])", base, re.I)
        if m2:
            level = m2.group(1).lower()
    return (level, int(anchor_year) if anchor_year is not None else None)


def _normalize_snapshot_year(value):
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, int):
        return str(value)
    text = str(value).strip()
    return text if re.fullmatch(r"\d{4}", text) else None


def _global_anchor_fix_hint(src, level, anchor_year):
    target_year = anchor_year if anchor_year is not None else "<锚点年>"
    target_level = level if level is not None else "<层>"
    target = f"global/{target_year}/gtamap_{target_level}_{target_year}.geoparquet"
    return (
        f"修正提示: 从国家包按 (iso3, snapshot_year, unit_id) 重新生成 {target}，"
        f"仅保留 snapshot_year=={target_year} 行，且同层同快照同国 unit_id 唯一且非空；"
        f"不要原地修改既有发行/冻结包。已知 v1.1 PRI ADM1 缺陷可用独立修补器 "
        f"scripts/site_data/correct_global_adm1.py 输出到新目录后重跑；"
        f"复验: python -I scripts/site_data/test_global_anchor_validation.py"
    )


def validate_global_web_source(src, level=None, anchor_year=None):
    """Validate one Global-staging GeoParquet before any Global→web conversion write.

    Raw research global anchors must use the real schema with
    ``snapshot_year``/``iso3``/``unit_id``/``geometry`` and every
    ``snapshot_year`` must equal the anchor year. A column-reduced legacy
    derived input (e.g. the 7-column web/PMTiles cache without
    ``snapshot_year``) is accepted only when an anchor marker is available
    (explicit level + anchor year or standard global/<year>/gtamap_*_<year>
    path) and verifiable identity columns (``iso3``, ``unit_id``) exist.
    In both cases a new build is rejected before any output/temp write when:
      * raw research schema markers are present but snapshot_year is missing;
      * any snapshot_year is missing/invalid or differs from the anchor year;
      * unit_id (or iso3) is empty/null;
      * the same unit_id repeats within one layer, snapshot and country
        (``(iso3, unit_id)``). Reusing a unit_id across different layers is
        allowed because validation is scoped to this layer+anchor file.
    """
    import pyarrow.parquet as pq

    src = os.path.abspath(str(src))
    if not os.path.isfile(src):
        raise FileNotFoundError(f"global web source not found: {src}")
    level, anchor_year = _infer_global_anchor_context(src, level, anchor_year)
    pf = pq.ParquetFile(src, pre_buffer=False)
    names = pf.schema_arrow.names
    missing = [c for c in GLOBAL_IDENTITY_COLUMNS + ("geometry",) if c not in names]
    has_snapshot_year = "snapshot_year" in names
    raw_markers = [c for c in GLOBAL_RAW_RESEARCH_MARKERS if c in names]
    if not has_snapshot_year:
        if raw_markers:
            missing.append("snapshot_year")
        elif level not in ("adm0", "adm1", "adm2") or anchor_year is None:
            # Reduced legacy inputs are only compatible when the anchor marker
            # can be verified and identity columns are present.
            missing.append("snapshot_year")
    if missing:
        raise ValueError(
            f"global anchor schema invalid: {src} missing required column(s) {missing}; "
            f"expected raw research schema snapshot_year/iso3/unit_id/geometry "
            f"or anchor-marked derived schema with iso3/unit_id/geometry"
            + (f" (raw markers present: {raw_markers})" if raw_markers else "")
            + ". " + _global_anchor_fix_hint(src, level, anchor_year))
    if int(pf.metadata.num_rows) <= 0:
        raise ValueError(f"global anchor source is empty: {src}; "
                         + _global_anchor_fix_hint(src, level, anchor_year))
    read_cols = list(GLOBAL_IDENTITY_COLUMNS) + (["snapshot_year"] if has_snapshot_year else [])
    seen = {}
    years_seen = set()
    total_rows = 0
    bad_year = []
    bad_year_count = 0
    mismatch = []
    mismatch_count = 0
    empty_unit_count = 0
    empty_unit_sample = []
    empty_iso_count = 0
    empty_iso_sample = []
    for batch in pf.iter_batches(batch_size=65536,
                                 columns=read_cols,
                                 use_threads=False):
        sy = batch.column("snapshot_year").to_pylist() if has_snapshot_year else None
        isos = batch.column("iso3").to_pylist()
        uids = batch.column("unit_id").to_pylist()
        total_rows += len(isos)
        for i, (raw_iso, raw_uid) in enumerate(zip(isos, uids)):
            raw_year = sy[i] if sy is not None else anchor_year
            iso = "" if raw_iso is None else str(raw_iso).strip()
            uid = "" if raw_uid is None else str(raw_uid).strip()
            yr = _normalize_snapshot_year(raw_year) if has_snapshot_year else None
            if has_snapshot_year:
                if yr is None:
                    bad_year_count += 1
                    if len(bad_year) < 5:
                        bad_year.append((iso, uid, raw_year))
                else:
                    years_seen.add(yr)
                    if anchor_year is not None and int(yr) != int(anchor_year):
                        mismatch_count += 1
                        if len(mismatch) < 5:
                            mismatch.append((iso, uid, yr))
            if not uid:
                empty_unit_count += 1
                if len(empty_unit_sample) < 5:
                    empty_unit_sample.append(iso)
                continue
            if not iso:
                empty_iso_count += 1
                if len(empty_iso_sample) < 5:
                    empty_iso_sample.append(uid)
                continue
            key = (iso, uid)
            seen[key] = seen.get(key, 0) + 1
    hint = _global_anchor_fix_hint(src, level, anchor_year)
    if bad_year_count:
        raise ValueError(
            f"global anchor snapshot_year invalid/missing: {bad_year_count} row(s) "
            f"in {src} (sample={bad_year[:3]}); expected one 4-digit year. " + hint)
    if anchor_year is not None and mismatch_count:
        raise ValueError(
            f"global anchor snapshot_year mismatch: expected {anchor_year}, found "
            f"{mismatch_count} row(s) with other year(s) {sorted(years_seen)} in {src} "
            f"(sample={mismatch[:3]}). " + hint)
    if anchor_year is None and len(years_seen) > 1:
        raise ValueError(
            f"global anchor mixes snapshot_year values {sorted(years_seen)} in {src}; "
            f"one file must be one anchor snapshot. " + hint)
    if empty_unit_count:
        raise ValueError(
            f"global anchor has {empty_unit_count} empty/null unit_id row(s) in {src} "
            f"(iso3 sample={empty_unit_sample[:3]}). " + hint)
    if empty_iso_count:
        raise ValueError(
            f"global anchor has {empty_iso_count} empty/null iso3 row(s) in {src} "
            f"(unit_id sample={empty_iso_sample[:3]}). " + hint)
    dups = sorted(((k, v) for k, v in seen.items() if v > 1),
                  key=lambda kv: (-kv[1], kv[0]))
    if dups:
        examples = ", ".join(f"{iso}/{uid} x{cnt}" for (iso, uid), cnt in dups[:5])
        excess = sum(cnt - 1 for _, cnt in dups)
        raise ValueError(
            f"global anchor duplicate unit_id in same layer/snapshot/country: "
            f"{len(dups)} group(s), {excess} excess row(s), e.g. {examples}; "
            f"file={src} (level={level}, anchor={anchor_year}). " + hint)
    return {"rows": total_rows, "unique_units": len(seen),
            "anchor_year": anchor_year, "level": level,
            "schema": "raw_research" if has_snapshot_year else "reduced_derived"}


def _web_level_work(source_root, only):
    """List (level, year, source_path) for adm0/adm1 targets; strict on missing inputs."""
    if only is None:
        levels, years = ("adm0", "adm1"), YEARS
    elif only in ("adm0", "adm1"):
        levels, years = (only,), YEARS
    elif only.startswith(("adm0_", "adm1_")):
        lv, ys = only.split("_")
        levels, years = (lv,), (int(ys),)
    else:
        return []
    work = []
    missing = []
    for lv in levels:
        for y in years:
            p = os.path.join(source_root, "global", str(y), f"gtamap_{lv}_{y}.geoparquet")
            if not os.path.isfile(p):
                missing.append(p)
            else:
                work.append((lv, y, p))
    if missing:
        raise FileNotFoundError("missing source geoparquet(s) for web: " + ", ".join(missing))
    return work


def validate_web_inputs(source_root, only):
    """Preflight source inputs for the web phase (no writes)."""
    sel = parse_web_selector(only)
    level_work = _web_level_work(source_root, sel)
    for lv, y, p in level_work:
        validate_global_web_source(p, level=lv, anchor_year=y)
    if sel is None or sel == "adm2" or sel.startswith("adm2_2025_"):
        p = os.path.join(source_root, "global", "2025", "gtamap_adm2_2025.geoparquet")
        if not os.path.isfile(p):
            raise FileNotFoundError(f"missing source geoparquet for web: {p}")
        validate_global_web_source(p, level="adm2", anchor_year=2025)


def build_web(source_root, out_web, temp_dir, version="v1.1", only=None, force=False):
    sel = parse_web_selector(only)
    level_work = _web_level_work(source_root, sel)
    adm2_work = None
    if sel is None or sel == "adm2" or sel.startswith("adm2_2025_"):
        p = os.path.join(source_root, "global", "2025", "gtamap_adm2_2025.geoparquet")
        if not os.path.isfile(p):
            raise FileNotFoundError(f"missing source geoparquet for web: {p}")
        adm2_work = p

    # Validate every selected global anchor before creating output dirs or
    # touching existing published GeoJSON (fail before any write).
    for lv, y, p in level_work:
        validate_global_web_source(p, level=lv, anchor_year=y)
    if adm2_work:
        validate_global_web_source(adm2_work, level="adm2", anchor_year=2025)

    os.makedirs(out_web, exist_ok=True)
    for lv, y, p in level_work:
        pr = PARAMS[lv]
        cols = ADM0_COLS if lv == "adm0" else ADM1_COLS
        out_path = os.path.join(out_web, f"global_{lv}_{y}.geojson")
        # 2025 ADM1 has exceptionally large source geometries. Keep that export
        # at one feature per batch to stay below the production memory ceiling.
        batch_size = 1 if (lv == "adm1" and y == 2025) else 2
        direct = (version == "v1.1" and lv == "adm1" and y == 2025)
        to_geojson_from_parquet(
            p, out_path, pr["tol"], cols, pr["min_area"], pr["rp"],
            pr.get("small_area"), pr.get("small_tol"), pr.get("max_pts"),
            batch_size=batch_size, direct=direct, temp_dir=temp_dir,
            level=lv, anchor_year=y)

    if adm2_work:
        pr = PARAMS["adm2"]
        if sel and sel.startswith("adm2_2025_"):
            selected = [sel[len("adm2_2025_"):]]
        elif force:
            selected = None
        else:
            selected = [c for c in CONT_ORDER
                        if not os.path.exists(os.path.join(out_web, f"global_adm2_2025_{c}.geojson"))]
        if selected == []:
            log("  ADM2 GeoJSON 已存在；跳过（使用 --force 重建）")
        else:
            to_geojson_by_continent(
                adm2_work, out_web, 2025, pr["tol"], ADM2_COLS, pr["min_area"], pr["rp"],
                pr.get("small_area"), pr.get("small_tol"), pr.get("max_pts"),
                batch_size=4, selected_continents=selected, temp_dir=temp_dir)
    log("web 完成")


# ------------------------------------------------------------- country zip
def country_files(source_root, events_root, iso):
    d = os.path.join(source_root, "countries", iso)
    if not os.path.isdir(d):
        return []
    fs = []
    for f in sorted(os.listdir(d)):
        if f.endswith((".parquet", ".gpkg")):
            fs.append(os.path.join(d, f))
    if events_root:
        ev = os.path.join(events_root, f"{iso}_timeline_events.csv")
        if os.path.exists(ev):
            fs.append(ev)
        evp = os.path.join(events_root, f"{iso}_osm_events.csv")
        if os.path.exists(evp):
            fs.append(evp)
    return fs


def readme_txt(iso, files):
    import pyarrow.parquet as pq

    rows = []
    for f in files:
        if f.endswith(".parquet"):
            try:
                n = pq.ParquetFile(f).metadata.num_rows
                rows.append(f"  {os.path.basename(f)}  ({n:,} 行)")
            except Exception:
                rows.append(f"  {os.path.basename(f)}")
        else:
            rows.append(f"  {os.path.basename(f)}")
    lbl = REGION_LABEL.get(iso)
    head = (f"GTAmap — {lbl[0]}（{lbl[1]}）行政区划时间序列"
            if lbl else f"GTAmap — {iso} 行政区划时间序列")
    extra = ("\n" + lbl[2]) if lbl else ""
    return f"""{head}
生成日期: {time.strftime('%Y-%m-%d')}
{extra}
内容:
{chr(10).join(rows)}

读取方式:
  import geopandas as gpd, pandas as pd
  df = gpd.read_parquet('{iso}_adm2_timeseries.parquet')
  df_2010 = df[df.snapshot_year == 2010]

字段: snapshot_year, iso3, level, unit_id, name, code, parent_unit_id, parent_name,
      area_km2, geom_origin, date_precision, src_id, src_name, src_url, src_license,
      src_vintage, src_type, conf_grade, conf_note, geometry
说明: geom_origin=official_actual 为真实官方几何；conf_grade A/B/C/D 为置信度
      （A 官方直采 / B 官方经聚合器 / C OSM / D 派生）
许可与引用: GTAmap 项目原创内容（文档、编排与代码）按 CC BY 4.0 许可（https://creativecommons.org/licenses/by/4.0/）；包内几何与事件等原始数据保留各自来源条款，见逐要素 src_id/src_name/src_url/src_license 与发行清单。GTAmap 尚无已分配 DOI；引用请注明版本与 https://gtamapdata.org/。
"""


def _add_file(z, f):
    """Parquet/GPKG is already compressed -> STORED; CSV/text -> DEFLATED."""
    zi = zipfile.ZipInfo.from_file(f, os.path.basename(f))
    zi.compress_type = (zipfile.ZIP_STORED
                        if f.endswith((".parquet", ".gpkg")) else zipfile.ZIP_DEFLATED)
    zi.external_attr = 0o644 << 16
    with open(f, "rb") as src, z.open(zi, "w") as dst:
        shutil.copyfileobj(src, dst, 1 << 24)


def _list_country_source_dirs(source_root):
    src_countries = os.path.join(source_root, "countries")
    if not os.path.isdir(src_countries):
        raise FileNotFoundError(f"missing countries source directory: {src_countries}")
    isos = sorted(x for x in os.listdir(src_countries)
                  if os.path.isdir(os.path.join(src_countries, x)))
    if not isos:
        raise ValueError(f"no country directories under {src_countries}")
    bad = [x for x in isos if not re.fullmatch(r"[A-Z]{3}", x)]
    if bad:
        raise ValueError(f"invalid country directory name(s): {bad[:10]}")
    return src_countries, isos


def validate_zips_inputs(source_root, events_root):
    """Preflight source inputs for the zips phase (no writes)."""
    _, isos = _list_country_source_dirs(source_root)
    empty = [iso for iso in isos if not country_files(source_root, events_root, iso)]
    if empty:
        raise FileNotFoundError(
            "country source directory(ies) have no .parquet/.gpkg files: " + ", ".join(empty[:10]))
    g0 = os.path.join(source_root, "global", "2025", "gtamap_adm0_2025.geoparquet")
    if not os.path.isfile(g0):
        raise FileNotFoundError(f"missing source geoparquet for country names: {g0}")
    return isos


def build_zips(source_root, events_root, out_root, temp_dir, force=False):
    import pandas as pd

    isos = validate_zips_inputs(source_root, events_root)
    g0_path = os.path.join(source_root, "global", "2025", "gtamap_adm0_2025.geoparquet")
    g0 = pd.read_parquet(g0_path, columns=["iso3", "name"])
    if not {"iso3", "name"}.issubset(g0.columns):
        raise ValueError(f"country name source missing iso3/name columns: {g0_path}")

    ctr = os.path.join(out_root, "countries")
    os.makedirs(ctr, exist_ok=True)
    log(f"国家数: {len(isos)}")
    rows = []
    for i, iso in enumerate(isos, 1):
        zpath = os.path.join(ctr, f"{iso}.zip")
        files = country_files(source_root, events_root, iso)
        if not files:
            raise FileNotFoundError(f"{iso}: no parquet/gpkg source files in country directory")
        if force or not os.path.exists(zpath):
            with common.temp_workspace(temp_dir, f"zip-{iso}", ".zip") as tmp:
                with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
                    for f in files:
                        _add_file(z, f)
                    z.writestr("README.txt", readme_txt(iso, files))
                common.commit_file(tmp, zpath)
        sz = os.path.getsize(zpath)
        rows.append({"iso3": iso, "zip_bytes": sz, "files": len(files)})
        if i % 20 == 0 or i == len(isos):
            log(f"  {i}/{len(isos)} 已完成，累计 {sum(r['zip_bytes'] for r in rows)/1e9:.1f} GB")
    if not rows:
        raise RuntimeError("no country packages were built; refusing empty country_manifest.csv")
    mf = pd.DataFrame(rows, columns=["iso3", "zip_bytes", "files"])
    mf = mf.merge(g0.rename(columns={"name": "country_name"}), on="iso3", how="left")
    mf["country_name"] = mf["country_name"].fillna("")
    mf["entity_type"] = mf.iso3.apply(lambda x: "region" if x in NON_COUNTRY else "country")
    mf["label_cn"] = mf.iso3.apply(lambda x: REGION_LABEL[x][0] if x in REGION_LABEL else "")
    mf["label_en"] = mf.iso3.apply(lambda x: REGION_LABEL[x][1] if x in REGION_LABEL else "")
    mf.loc[mf.iso3.isin(REGION_LABEL), "country_name"] = mf.loc[
        mf.iso3.isin(REGION_LABEL), "iso3"].map(lambda x: REGION_LABEL[x][0])
    common.write_dataframe_csv_atomic(
        mf, os.path.join(out_root, "country_manifest.csv"), temp_dir,
        index=False, encoding="utf-8-sig")
    log(f"country_manifest.csv 完成，zip 总量 {mf.zip_bytes.sum()/1e9:.2f} GB；"
        f"国家 {int((mf.entity_type=='country').sum())}，区域 {int((mf.entity_type=='region').sum())}")
    return mf


# --------------------------------------------------------------- metadata
def _skip_in_scan(path, temp_dir, output_root):
    # Exclude the temp tree only when it is nested inside the output root.
    if common.is_within(output_root, temp_dir) and common.is_within(temp_dir, path):
        return True
    name = os.path.basename(path)
    return name.endswith((".tmp", ".part"))


def load_release_manifest(source_root, version):
    """Validate and load <source-root>/manifest.csv (per-member staging manifest)."""
    import pandas as pd

    path = os.path.join(source_root, "manifest.csv")
    if not os.path.isfile(path):
        raise FileNotFoundError(f"source manifest.csv not found: {path}")
    with open(path, encoding="utf-8-sig") as fh:
        lines = fh.read().splitlines()
    first_idx = next((i for i, line in enumerate(lines) if line.strip()), None)
    if first_idx is None or not lines[first_idx].lstrip().startswith("#"):
        raise ValueError("source manifest.csv missing leading '# gtamap_<version>_staging' header line")
    first = lines[first_idx]
    m = re.search(r"\bgtamap_(v\d+(?:\.\d+)*)_staging\b", first)
    if not m or m.group(1) != version:
        raise ValueError(
            f"source manifest.csv declares {m.group(1) if m else None!r}, expected {version!r}")
    expected = ["path", "bytes", "sha256", "n_rows", "iso3", "level",
                "years_covered", "area_sum_km2", "note"]
    rows = pd.read_csv(path, skiprows=1)
    if list(rows.columns)[:len(expected)] != expected:
        raise ValueError(f"source manifest.csv unexpected columns: {list(rows.columns)[:10]}")
    mf = re.search(r"\bfiles=(\d+)\b", first)
    if mf and int(mf.group(1)) != len(rows):
        raise ValueError(f"source manifest.csv header files={mf.group(1)} != parsed rows={len(rows)}")
    mt = re.search(r"\btotal_bytes=(\d+)\b", first)
    if mt:
        total = int(pd.to_numeric(rows["bytes"], errors="coerce").fillna(0).sum())
        if int(mt.group(1)) != total:
            raise ValueError(
                f"source manifest.csv header total_bytes={mt.group(1)} != sum of row bytes={total}")
    if rows["path"].astype(str).duplicated().any():
        raise ValueError("source manifest.csv contains duplicate paths")
    return rows


def validate_meta_inputs(source_root, events_root, version):
    """Preflight meta phase inputs (manifest + events when provided)."""
    load_release_manifest(source_root, version)
    if events_root is not None:
        if not os.path.isdir(events_root):
            raise NotADirectoryError(f"Events root does not exist: {events_root}")
        ev_files = [f for f in sorted(os.listdir(events_root)) if f.endswith("_events.csv")]
        if not ev_files:
            raise FileNotFoundError(f"no *_events.csv files in events_root: {events_root}")


def build_meta(source_root, events_root, out_root, out_web, version, temp_dir):
    import pandas as pd

    source_rows = load_release_manifest(source_root, version)
    mfp = os.path.join(out_root, "country_manifest.csv")
    if not os.path.isfile(mfp):
        raise FileNotFoundError(f"missing country_manifest.csv; run zips phase first: {mfp}")
    if not os.path.isdir(out_web) or not any(
            n.endswith(".geojson") for n in os.listdir(out_web)):
        raise FileNotFoundError(f"missing web GeoJSON outputs; run web phase first: {out_web}")

    evs = pd.DataFrame([], columns=["iso3", "dataset", "events"])
    if events_root is not None:
        if not os.path.isdir(events_root):
            raise NotADirectoryError(f"Events root does not exist: {events_root}")
        ev_files = [f for f in sorted(os.listdir(events_root)) if f.endswith("_events.csv")]
        if not ev_files:
            raise FileNotFoundError(f"no *_events.csv files in events_root: {events_root}")
        ev_rows, all_ev = [], []
        for f in ev_files:
            iso = f.split("_")[0]
            d = pd.read_csv(os.path.join(events_root, f), encoding="utf-8-sig")
            if len(d) == 0:
                continue
            ev_rows.append({"iso3": iso, "dataset": f.replace("_events.csv", ""),
                            "events": len(d)})
            d["dataset"] = f.replace("_events.csv", "")
            all_ev.append(d)
        evs = pd.DataFrame(ev_rows, columns=["iso3", "dataset", "events"])
        if not evs.empty:
            evs = evs.sort_values("events", ascending=False)
        common.write_dataframe_csv_atomic(
            evs, os.path.join(out_root, "events_summary.csv"), temp_dir,
            index=False, encoding="utf-8-sig")
        common.write_text_atomic(
            os.path.join(out_web, "events_summary.json"),
            json.dumps(evs.to_dict("records"), ensure_ascii=False, indent=1),
            temp_dir)
        if all_ev:
            common.write_dataframe_csv_atomic(
                pd.concat(all_ev, ignore_index=True),
                os.path.join(out_root, "all_events.csv"), temp_dir,
                index=False, encoding="utf-8-sig")

    release_manifest = os.path.join(source_root, "manifest.csv")
    common.copy_file_atomic(release_manifest, os.path.join(out_root, "manifest.csv"), temp_dir)

    normalized_paths = source_rows.path.fillna("").astype(str).str.replace("\\", "/", regex=False)
    anchors = sorted({int(m.group(1)) for p in normalized_paths
                      if (m := re.match(r"^global/(\d{4})/", p))})
    stats = {"version": version, "generated": time.strftime("%Y-%m-%d"),
             "anchors": anchors}

    mfd = pd.read_csv(mfp)
    if len(mfd) == 0:
        raise ValueError(f"country_manifest.csv is empty: {mfp}")
    stats["country_zips"] = int(len(mfd))
    if "entity_type" in mfd.columns:
        stats["countries"] = int((mfd.entity_type == "country").sum())
        stats["regions"] = int((mfd.entity_type == "region").sum())
        stats["regions_note"] = ("TWN = 中国台湾地区（China Taiwan region），"
                                 "不作为独立国家实体计入 countries")
    else:
        stats["countries"] = int(len(mfd))
    stats["size_gb"] = round(float(pd.to_numeric(mfd.get("zip_bytes", 0),
                                                 errors="coerce").sum()) / 1e9, 2)

    country_mask = normalized_paths.str.startswith("countries/") & normalized_paths.str.endswith(".parquet")
    stats["timeseries_rows"] = int(pd.to_numeric(
        source_rows.loc[country_mask, "n_rows"], errors="coerce").fillna(0).sum())
    global_parquet_mask = normalized_paths.str.match(
        r"^global/\d{4}/gtamap_adm[0-2]_\d{4}\.geoparquet$")
    stats["global_geoparquet_files"] = int(global_parquet_mask.sum())
    stats["global_geoparquet_bytes"] = int(pd.to_numeric(
        source_rows.loc[global_parquet_mask, "bytes"], errors="coerce").fillna(0).sum())
    stats["global_geoparquet_gb"] = round(stats["global_geoparquet_bytes"] / 1e9, 2)
    global_2025 = source_rows.loc[normalized_paths.str.match(
        r"^global/2025/gtamap_adm[0-2]_2025\.geoparquet$")]
    if not global_2025.empty:
        lv = {}
        for row in global_2025.itertuples(index=False):
            if pd.isna(row.n_rows):
                continue
            key = str(row.path).replace("\\", "/").split("gtamap_")[1].split("_")[0]
            lv[key] = int(row.n_rows)
        stats["levels"] = dict(sorted(lv.items()))
    inv_path = os.path.join(source_root, "country_timeseries_inventory.csv")
    if os.path.exists(inv_path):
        inv = pd.read_csv(inv_path)
        row_cols = [c for c in inv.columns if c.endswith("_rows")]
        if not row_cols:
            raise ValueError(f"inventory has no *_rows columns: {inv_path}")
        stats.setdefault("countries", int(len(inv)))
        stats["timeseries_rows"] = int(inv[row_cols].sum().sum())
    adm2_path = os.path.join(source_root, "global", "2025", "gtamap_adm2_2025.geoparquet")
    if os.path.exists(adm2_path):
        g = pd.read_parquet(adm2_path, columns=["conf_grade", "geom_origin", "iso3"])
        stats["adm2_units_2025"] = int(len(g))
        stats["adm2_official"] = int((g.geom_origin != "current_carried_back").sum())
        stats["grade_dist"] = {str(k): int(v) for k, v in sorted(g.conf_grade.value_counts().items())}
        del g
        gc.collect()
    if events_root is not None:
        stats["events_total"] = int(evs.events.sum()) if not evs.empty else 0
        stats["event_datasets"] = sum(
            1 for name in os.listdir(events_root)
            if name.endswith("_events.csv") and name != "all_events.csv")
    stats["map_files"] = sorted(os.listdir(out_web))
    publish_files = []
    for root, _, names in os.walk(out_root):
        for name in names:
            p = os.path.join(root, name)
            if _skip_in_scan(p, temp_dir, out_root):
                continue
            if name.lower().endswith((".zip", ".geojson", ".pmtiles", ".csv", ".json")):
                publish_files.append(p)
    global_files = int(stats.get("global_geoparquet_files", 0))
    global_bytes = int(stats.get("global_geoparquet_bytes", 0))
    stats["files"] = len(publish_files) + global_files
    stats["size_gb"] = round(
        (sum(os.path.getsize(path) for path in publish_files) + global_bytes) / 1e9, 2)
    common.write_text_atomic(
        os.path.join(out_root, "stats.json"),
        json.dumps(stats, ensure_ascii=False, indent=1), temp_dir)
    log(f"stats.json: {stats}")

    idx = []
    for root, _, files in os.walk(out_root):
        for fn in files:
            p = os.path.join(root, fn)
            if _skip_in_scan(p, temp_dir, out_root):
                continue
            rel = os.path.relpath(p, out_root).replace("\\", "/")
            if rel.endswith((".zip", ".geojson", ".json", ".csv")):
                idx.append({"path": rel, "bytes": os.path.getsize(p)})
    for row in source_rows.to_dict("records"):
        path = str(row.get("path", "") or "").replace("\\", "/")
        if path:
            idx.append({"path": path, "bytes": int(row.get("bytes", 0) or 0),
                        "sha256": str(row.get("sha256", "") or "")})
    common.write_text_atomic(
        os.path.join(out_root, "index.json"),
        json.dumps({"generated": time.strftime("%Y-%m-%d %H:%M"), "files": idx},
                   ensure_ascii=False, indent=1),
        temp_dir)
    log(f"index.json: {len(idx)} 文件")


def main(argv=None):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    ap = argparse.ArgumentParser(
        description="GTAmap website data builder (explicit input/output/temp paths)")
    ap.add_argument("phase", nargs="?", default="all",
                    choices=("all", "web", "zips", "meta"))
    ap.add_argument("selector", nargs="?", default=None,
                    help="optional web selector: adm0, adm1, adm2, adm0_2010, adm2_2025_asia ...")
    ap.add_argument("--source-root", required=True,
                    help="read-only release staging root (global/, countries/<ISO>/, manifest.csv, stats.json)")
    ap.add_argument("--output-root", required=True,
                    help="writable site data root (contains web/, countries/, metadata)")
    ap.add_argument("--events-root", default=None,
                    help="optional read-only events directory")
    ap.add_argument("--temp-dir", required=True,
                    help="writable temporary directory (outside read-only inputs)")
    ap.add_argument("--version", default=None,
                    help="optional assertion equal to source stats.json version (default: use source version)")
    ap.add_argument("--force", action="store_true",
                    help="rebuild ADM2 layers / existing country ZIPs")
    args = ap.parse_args(argv)

    source_root = common.norm(args.source_root)
    output_root = common.norm(args.output_root)
    temp_dir = common.norm(args.temp_dir)
    events_root = common.norm(args.events_root) if args.events_root else None
    try:
        if events_root and not os.path.isdir(events_root):
            raise NotADirectoryError(f"Events root does not exist: {events_root}")
        common.validate_paths(
            [source_root, events_root],
            {"output-root": (output_root, "dir"), "temp-dir": (temp_dir, "dir")})
        version = common.resolve_release_version(source_root, args.version)
        if args.phase in ("web", "all"):
            validate_web_inputs(source_root, args.selector)
        if args.phase in ("zips", "all"):
            validate_zips_inputs(source_root, events_root)
        if args.phase in ("meta", "all"):
            validate_meta_inputs(source_root, events_root, version)
        common.set_runtime_limits(temp_dir)
        out_web = os.path.join(output_root, "web")

        log(f"== build_site_data phase={args.phase} selector={args.selector} "
            f"version={version} force={args.force} ==")
        if args.phase in ("web", "all"):
            log(f"== web 简化数据(only={args.selector}, force={args.force}) ==")
            build_web(source_root, out_web, temp_dir, version=version,
                      only=args.selector, force=args.force)
        if args.phase in ("zips", "all"):
            log("== 国家 zip 包 ==")
            build_zips(source_root, events_root, output_root, temp_dir, force=args.force)
        if args.phase in ("meta", "all"):
            log("== 元数据 ==")
            build_meta(source_root, events_root, output_root, out_web,
                       version, temp_dir)
        log("DONE")
        return 0
    except Exception as exc:
        log(f"ERROR: {type(exc).__name__}: {exc}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
