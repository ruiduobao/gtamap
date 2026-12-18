#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""GTAmap PMTiles static tile asset builder.

Refactored from the historical site-workspace ``build_pmtiles.py``
(2026-09-30 revision, which produced the v1.1 index with data_version=v1.1
when run with explicit environment overrides).  The algorithm is kept:
GeoParquet -> bounded streaming read -> pre-simplify -> GeoDataFrame ->
GDAL MVT driver -> MBTiles (z0..maxzoom, gzip) -> pmtiles v3 conversion.

All inputs, outputs and temporary files are explicit.  Intermediate MBTiles
and PMTiles files are written in ``--temp-dir`` and published atomically; the
read-only source tree is never written.

Expected source layout:
  <source-root>/global/<year>/gtamap_adm{0,1,2}_<year>.geoparquet

Outputs:
  <out-dir>/{key}.pmtiles
  <index> (default: <out-dir>/../index.json)
  optional log file via --log (stdout only when omitted)

Usage:
  python scripts/site_data/build_pmtiles.py \
      --source-root /path/to/source --out-dir /path/to/pmtiles/map \
      --temp-dir /path/to/tmp [--index ...] [--log ...] \
      [--version v1.1] [--only adm0_2025 ...] [--maxzoom 8] [--force]

Historical caveat: metadata timestamps, generator path and ordering are
run-dependent; this is not a byte-for-byte rebuild claim for v1.1.
"""
from __future__ import annotations

import argparse
import gc
import gzip
import json
import logging
import os
import shutil
import sys
import time
from datetime import datetime, timezone

_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)
import common  # noqa: E402

# --------------------------------------------------------------------------
# Configuration (set explicitly by configure()/CLI; no workstation paths)
# --------------------------------------------------------------------------
SOURCE_ROOT = None
SRC_BASE = None
OUT_DIR = None
INDEX_PATH = None
LOG_PATH = None
TEMP_DIR = None
DATA_VERSION = "v1.1"

YEARS = [2000, 2010, 2020, 2025]
SNAPSHOT_YEAR = 2025
MAXZOOM_DEFAULT = 8
CONTINENTS = ["africa", "asia", "europe", "north_america", "south_america",
              "oceania", "other"]

ATTRS_COMMON = ["unit_id", "iso3", "name", "conf_grade",
                "political_view", "disputed"]
ATTRS_ADM0 = ATTRS_COMMON + ["src_name"]

SIMPLE = {
    "adm0": {"presimplify": 0.0015, "gdal_simplification": 0.00030},
    "adm1": {"presimplify": 0.0010, "gdal_simplification": 0.00020},
    "adm2": {"presimplify": 0.0007, "gdal_simplification": 0.00012},
}
SIZE_TARGET_MB = 100

_ISO_CONTINENT = {
    "africa": [
        "AGO", "BDI", "BEN", "BFA", "BWA", "CAF", "CIV", "CMR", "COD", "COG",
        "COM", "CPV", "DJI", "DZA", "EGY", "ERI", "ETH", "GAB", "GHA", "GIN",
        "GMB", "GNB", "GNQ", "KEN", "LBR", "LBY", "LSO", "MAR", "MDG", "MLI",
        "MOZ", "MRT", "MUS", "MWI", "MYT", "NAM", "NER", "NGA", "REU", "RWA",
        "SDN", "SEN", "SHN", "SLE", "SOM", "SSD", "STP", "SWZ", "SYC", "TCD",
        "TGO", "TUN", "TZA", "UGA", "ZAF", "ZMB", "ZWE",
    ],
    "asia": [
        "AFG", "ARE", "ARM", "AZE", "BGD", "BRN", "BTN", "CHN", "GEO", "IDN",
        "IND", "IRN", "IRQ", "ISR", "JOR", "JPN", "KAZ", "KGZ", "KHM", "KOR",
        "KWT", "LAO", "LBN", "LKA", "MMR", "MNG", "MYS", "MDV", "NPL", "OMN",
        "PAK", "PHL", "PRK", "PSE", "QAT", "SAU", "SGP", "SYR", "THA",
        "TJK", "TKM", "TLS", "TUR", "TWN", "UZB", "VNM", "YEM", "BHR",
    ],
    "europe": [
        "ALB", "AND", "AUT", "BEL", "BGR", "BIH", "BLR", "CHE", "CYP", "CZE",
        "DEU", "DNK", "ESP", "EST", "FIN", "FRA", "FRO", "GBR", "GGY", "GIB",
        "GRC", "HRV", "HUN", "IMN", "IRL", "ISL", "ITA", "LIE", "LTU", "LUX",
        "LVA", "MCO", "MDA", "MKD", "MLT", "MNE", "NLD", "NOR", "POL", "PRT",
        "ROU", "RUS", "SRB", "SVK", "SVN", "SWE", "UKR", "VAT", "XKX",
    ],
    "north_america": [
        "ABW", "AIA", "ATG", "BES", "BHS", "BLM", "BLZ", "BMU", "BRB", "CAN",
        "CRI", "CUB", "CUW", "CYM", "DMA", "DOM", "GLP", "GRD", "GRL", "GTM",
        "HND", "HTI", "JAM", "KNA", "LCA", "MSR", "MTQ", "MEX", "NIC", "PAN",
        "PRI", "SLV", "TCA", "TTO", "USA", "VCT", "VGB", "VIR",
    ],
    "south_america": [
        "ARG", "BOL", "BRA", "CHL", "COL", "ECU", "FLK", "GUF", "GUY", "PER",
        "PRY", "SUR", "URY", "VEN",
    ],
    "oceania": [
        "ASM", "AUS", "COK", "FJI", "FSM", "GUM", "KIR", "MHL", "MNP", "NCL",
        "NIU", "NRU", "NZL", "PCN", "PLW", "PNG", "PYF", "SLB", "TKL", "TON",
        "TUV", "VUT", "WLF", "WSM",
    ],
    "other": [
        "ATA", "ATF",
    ],
}
ISO3_CONTINENT = {}
for _cont, _codes in _ISO_CONTINENT.items():
    for _c in _codes:
        ISO3_CONTINENT[_c] = _cont

log = logging.getLogger("build_pmtiles")


def configure(source_root, out_dir, temp_dir, version,
              index_path=None, log_path=None):
    global SOURCE_ROOT, SRC_BASE, OUT_DIR, INDEX_PATH, LOG_PATH, TEMP_DIR, DATA_VERSION
    SOURCE_ROOT = common.norm(source_root)
    SRC_BASE = os.path.join(SOURCE_ROOT, "global")
    OUT_DIR = common.norm(out_dir)
    TEMP_DIR = common.norm(temp_dir)
    DATA_VERSION = version
    INDEX_PATH = common.norm(index_path) if index_path else os.path.join(
        os.path.dirname(OUT_DIR), "index.json")
    LOG_PATH = common.norm(log_path) if log_path else None


def setup_logging(log_path=None):
    """Configure stdout logging and optionally a file handler."""
    os.makedirs(OUT_DIR, exist_ok=True)
    log.setLevel(logging.INFO)
    for handler in list(log.handlers):
        log.removeHandler(handler)
        try:
            handler.close()
        except Exception:
            pass
    fmt = logging.Formatter("%(asctime)s %(levelname)s %(message)s", "%H:%M:%S")
    sh = logging.StreamHandler(sys.stdout)
    sh.setFormatter(fmt)
    log.addHandler(sh)
    target = log_path if log_path is not None else LOG_PATH
    if target:
        os.makedirs(os.path.dirname(common.norm(target)), exist_ok=True)
        fh = logging.FileHandler(target, encoding="utf-8")
        fh.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
        log.addHandler(fh)


# --------------------------------------------------------------------------
# Loading / preprocessing
# --------------------------------------------------------------------------
def _fix_collection(geoms):
    """Extract polygonal parts from GeometryCollection values in place."""
    import numpy as np
    import shapely

    types = shapely.get_type_id(geoms)
    gc_mask = types == 7
    if gc_mask.any():
        for i in np.where(gc_mask)[0]:
            g = geoms[i]
            if g is None:
                continue
            polys = [p for p in g.geoms
                     if p is not None and p.geom_type in ("Polygon", "MultiPolygon")]
            geoms[i] = shapely.MultiPolygon(
                [part for p in polys
                 for part in (p.geoms if p.geom_type == "MultiPolygon" else [p])]
            ) if polys else None
    return geoms


def _source_path(year, level):
    level_n = level.replace("adm", "")
    return os.path.join(SRC_BASE, str(year), f"gtamap_adm{level_n}_{year}.geoparquet")


def load_level(year: int, level: str, continent: str = None,
               batch_size: int = 64):
    """Stream geoparquet batches -> minimal attributes + polygons -> presimplify."""
    import geopandas as gpd
    import numpy as np
    import pandas as pd
    import pyarrow as pa
    import pyarrow.parquet as pq
    import shapely

    src = _source_path(year, level)
    attrs = ATTRS_ADM0 if level == "adm0" else ATTRS_COMMON
    tol = SIMPLE[level]["presimplify"]

    t0 = time.time()
    pf = pq.ParquetFile(src)
    attr_rows, wkb_out = [], []
    n_in = 0
    for batch in pf.iter_batches(batch_size=batch_size, columns=attrs + ["geometry"],
                                 use_threads=False):
        tbl = pa.Table.from_batches([batch])
        if continent is not None:
            iso3s = tbl.column("iso3").to_pylist()
            keep_continent = [ISO3_CONTINENT.get(str(iso3), "other") == continent
                              for iso3 in iso3s]
            tbl = tbl.filter(pa.array(keep_continent))
            if tbl.num_rows == 0:
                del tbl, batch
                continue
        attr_rows.append(tbl.drop_columns(["geometry"]).to_pandas())
        geoms = shapely.from_wkb(np.asarray(tbl.column("geometry").to_pylist(),
                                            dtype=object))
        del tbl
        geoms = _fix_collection(geoms)
        geoms = shapely.simplify(geoms, tol, preserve_topology=False)
        wkb_out.append(shapely.to_wkb(geoms))
        n_in += len(geoms)
        del geoms, batch
    if attr_rows:
        df = pd.concat(attr_rows, ignore_index=True)
        del attr_rows
        wkb = np.concatenate(wkb_out)
        del wkb_out
        gc.collect()
        geoms = shapely.from_wkb(wkb)
        del wkb
        keep = ~shapely.is_missing(geoms) & ~shapely.is_empty(geoms)
        df = df.loc[pd.Series(keep, index=df.index)].reset_index(drop=True)
        geoms = geoms[keep]
        for c in attrs:
            df[c] = df[c].astype("object").where(df[c].notna(), None)
        gdf = gpd.GeoDataFrame(df, geometry=geoms, crs="EPSG:4326")
        del geoms, df
        gc.collect()
    else:
        gdf = gpd.GeoDataFrame({c: [] for c in attrs},
                               geometry=gpd.GeoSeries([], crs="EPSG:4326"))
        gdf = gdf.set_crs("EPSG:4326", allow_override=True)

    log.info("  %s %s%s: %d/%d units, %d vertices, %.1fs",
             year, level, f"/{continent}" if continent else "",
             len(gdf), n_in, int(np.sum(shapely.get_num_coordinates(gdf.geometry))),
             time.time() - t0)
    return gdf


def _wait_for_memory(required_gb):
    """Optional memory wait; disabled unless GTAMAP_PMTILES_MIN_AVAILABLE_GB is set."""
    if required_gb is None:
        return
    try:
        import psutil
    except Exception:
        return
    for _ in range(20):
        if psutil.virtual_memory().available / 1e9 >= required_gb:
            return
        time.sleep(10)


def write_pmtiles(gdf, out_path: str, layer: str, maxzoom: int, mvt_extent=None) -> dict:
    """GeoDataFrame -> MBTiles (GDAL MVT) -> PMTiles v3 via temp_dir."""
    if TEMP_DIR is None:
        raise ValueError("configure()/TEMP_DIR is required")

    with common.temp_workspace(TEMP_DIR, f"{layer}-mvt", ".mbtiles") as mbt:
        out_tmp = os.path.join(os.path.dirname(mbt), "tiles.pmtiles")
        pyogrio = __import__("pyogrio")
        pyogrio.set_gdal_config_options({
            "GDAL_CACHEMAX": 256,
            "GDAL_NUM_THREADS": "2",
            "CPL_DEBUG": "OFF",
        })

        t0 = time.time()
        opts = {
            "MAXZOOM": maxzoom,
            "MINZOOM": 0,
            "SIMPLIFICATION": SIMPLE[layer]["gdal_simplification"],
        }
        if mvt_extent is not None:
            if not isinstance(mvt_extent, int) or mvt_extent <= 0:
                raise ValueError("mvt_extent must be a positive integer")
            opts["EXTENT"] = mvt_extent
        last_err = None
        retry_sleep = float(os.environ.get("GTAMAP_PMTILES_RETRY_SLEEP", "60"))
        for attempt in range(3):
            if attempt:
                log.info("  retry %d after failure (%s), sleep %.0fs ...",
                         attempt, str(last_err)[:100], retry_sleep)
                time.sleep(retry_sleep)
            _wait_for_memory(
                float(os.environ["GTAMAP_PMTILES_MIN_AVAILABLE_GB"])
                if os.environ.get("GTAMAP_PMTILES_MIN_AVAILABLE_GB") else None)
            try:
                if attempt == 0:
                    try:
                        gdf.to_file(mbt, driver="MVT", layer=layer, index=False,
                                    NAME=os.path.basename(out_path)[:-len(".pmtiles")],
                                    DESCRIPTION="GTAmap global administrative boundaries",
                                    **opts)
                    except ValueError as e:
                        log.info("  extended MVT options rejected (%s)", str(e)[:80])
                        if os.path.exists(mbt):
                            os.remove(mbt)
                        gdf.to_file(mbt, driver="MVT", layer=layer, index=False, **opts)
                else:
                    if os.path.exists(mbt):
                        os.remove(mbt)
                    gdf.to_file(mbt, driver="MVT", layer=layer, index=False, **opts)
                last_err = None
                break
            except MemoryError as e:
                last_err = e
                gc.collect()
            except Exception as e:  # noqa: BLE001
                last_err = e
                gc.collect()
        if last_err is not None:
            raise RuntimeError(f"MVT write failed after retries: {last_err}")

        from pmtiles.convert import mbtiles_to_pmtiles
        mbtiles_to_pmtiles(mbt, out_tmp, maxzoom=maxzoom)
        common.commit_file(out_tmp, out_path)
    log.info("  wrote %s (%.1f MB) in %.1fs",
             os.path.basename(out_path), os.path.getsize(out_path) / 1e6,
             time.time() - t0)
    return {}


def write_empty_pmtiles(path: str, name: str, maxzoom: int) -> None:
    """Write a valid but empty PMTiles v3 placeholder (root directory non-empty)."""
    from pmtiles.tile import serialize_header, serialize_directory, Compression, TileType
    from pmtiles.reader import Reader, MmapSource

    if TEMP_DIR is None:
        raise ValueError("configure()/TEMP_DIR is required")
    root = serialize_directory([])
    meta = gzip.compress(json.dumps({
        "name": name, "format": "pbf", "vector_layers": [],
        "description": "empty placeholder tileset (no units in this continent)",
        "empty": True,
    }).encode(), mtime=0)
    root_offset = 127
    metadata_offset = root_offset + len(root)
    tail_offset = metadata_offset + len(meta)
    header = {
        "spec_version": 3, "clustered": True,
        "internal_compression": Compression.GZIP,
        "tile_compression": Compression.GZIP, "tile_type": TileType.MVT,
        "min_zoom": 0, "max_zoom": maxzoom,
        "min_lon_e7": -1800000000, "min_lat_e7": -900000000,
        "max_lon_e7": 1800000000, "max_lat_e7": 900000000,
        "center_zoom": maxzoom, "center_lon_e7": 0, "center_lat_e7": 0,
        "addressed_tiles_count": 0, "tile_entries_count": 0,
        "tile_contents_count": 0,
        "root_offset": root_offset, "root_length": len(root),
        "metadata_offset": metadata_offset, "metadata_length": len(meta),
        "leaf_directory_offset": tail_offset, "leaf_directory_length": 0,
        "tile_data_offset": tail_offset, "tile_data_length": 0,
    }
    with common.temp_workspace(TEMP_DIR, "empty-pmtiles", ".pmtiles") as tmp:
        with open(tmp, "wb") as f:
            f.write(serialize_header(header))
            f.write(root)
            f.write(meta)
        with open(tmp, "rb") as f:
            h = Reader(MmapSource(f)).header()
        assert h["root_length"] > 0, h
        assert h["tile_data_offset"] >= h["metadata_offset"] + h["metadata_length"], h
        common.commit_file(tmp, path)
    log.info("  wrote EMPTY placeholder %s (%d bytes, root=%dB, meta=%dB)",
             os.path.basename(path), os.path.getsize(path), len(root), len(meta))


def read_pmtiles_stats(path: str) -> dict:
    from pmtiles.reader import Reader, MmapSource
    with open(path, "rb") as f:
        r = Reader(MmapSource(f))
        h = dict(r.header())
        try:
            meta = r.metadata() or {}
        except Exception:
            meta = {}
    return {
        "min_zoom": h.get("min_zoom"),
        "max_zoom": h.get("max_zoom"),
        "bbox": [round(h.get("min_lon_e7", 0) / 1e7, 6),
                 round(h.get("min_lat_e7", 0) / 1e7, 6),
                 round(h.get("max_lon_e7", 0) / 1e7, 6),
                 round(h.get("max_lat_e7", 0) / 1e7, 6)],
        "tile_type": "MVT",
        "compression": str(h.get("tile_compression")).split(".")[-1],
        "spec_version": h.get("version", h.get("spec_version", 3)),
        "name": meta.get("name", os.path.basename(path)),
    }


def count_units(year: int, level: str, continent: str = None) -> int:
    import pyarrow.parquet as pq
    src = _source_path(year, level)
    col = pq.ParquetFile(src).read(columns=["iso3"]).column("iso3").to_pylist()
    if continent is None:
        return len(col)
    return sum(1 for c in col if ISO3_CONTINENT.get(c, "other") == continent)


def task_list():
    tasks = []
    for cont in CONTINENTS:
        tasks.append((f"adm2_2025_{cont}",
                      {"year": 2025, "level": "adm2", "continent": cont}))
    for lvl in ("adm1", "adm0"):
        for y in YEARS:
            tasks.append((f"{lvl}_{y}", {"year": y, "level": lvl}))
        tasks.append((f"{lvl}_world",
                      {"copy_from": f"{lvl}_{SNAPSHOT_YEAR}", "year": SNAPSHOT_YEAR,
                       "level": lvl, "note": "当前快照（=2025）"}))
    return tasks


def preflight_tasks(selected_keys):
    """Validate source inputs/dependencies for selected tasks before any output is created."""
    task_map = dict(task_list())
    selected = set(selected_keys)
    missing, errs = [], []
    for key in selected_keys:
        meta = task_map[key]
        if "copy_from" in meta:
            src_key = meta["copy_from"]
            if src_key not in task_map:
                errs.append(f"{key}: unknown copy_from task {src_key!r}")
                continue
            src_pmt = os.path.join(OUT_DIR, src_key + ".pmtiles")
            if src_key not in selected and not os.path.isfile(src_pmt):
                errs.append(f"{key}: dependency {src_key}.pmtiles missing and not selected")
            sp = _source_path(SNAPSHOT_YEAR, meta["level"])
            if not os.path.isfile(sp):
                missing.append(sp)
        else:
            sp = _source_path(meta["year"], meta["level"])
            if not os.path.isfile(sp):
                missing.append(sp)
    if missing:
        uniq = sorted(set(missing))
        raise FileNotFoundError("missing source geoparquet(s): " + ", ".join(uniq[:8])
                                + (f" ... (+{len(uniq) - 8} more)" if len(uniq) > 8 else ""))
    if errs:
        raise RuntimeError("; ".join(errs))


def select_task_keys(only):
    """Validate an optional --only selection against the canonical task list."""
    task_keys = [k for k, _ in task_list()]
    if only is None:
        return task_keys
    if not only:
        raise ValueError("--only requires at least one task key")
    unknown = [k for k in only if k not in task_keys]
    if unknown:
        raise ValueError(f"unknown task key(s): {unknown}; valid keys: {', '.join(task_keys)}")
    wanted = set(only)
    return [k for k in task_keys if k in wanted]


def build_task(key: str, meta: dict, maxzoom: int, force: bool) -> dict:
    out_path = os.path.join(OUT_DIR, key + ".pmtiles")
    if "copy_from" in meta:
        src_path = os.path.join(OUT_DIR, meta["copy_from"] + ".pmtiles")
        if not os.path.exists(src_path):
            raise RuntimeError(f"依赖文件缺失: {src_path}")
        if force or not os.path.exists(out_path):
            with common.temp_workspace(TEMP_DIR, "copy-pmtiles", ".pmtiles") as tmp:
                shutil.copyfile(src_path, tmp)
                common.commit_file(tmp, out_path)
            log.info("[%s] copied from %s", key, meta["copy_from"])
        stats = read_pmtiles_stats(out_path)
        return {"key": key, "path": "map/" + key + ".pmtiles",
                "level": meta["level"], "year": meta["year"],
                "unit_count": count_units(SNAPSHOT_YEAR, meta["level"]),
                "size_bytes": os.path.getsize(out_path), **stats}

    gdf = load_level(meta["year"], meta["level"], meta.get("continent"))
    unit_count = len(gdf)
    if unit_count == 0:
        if meta.get("continent") is None:
            raise RuntimeError(f"{key}: zero units in source layer; refusing empty tileset")
        write_empty_pmtiles(out_path, key, maxzoom)
        stats = read_pmtiles_stats(out_path)
        return {"key": key, "path": "map/" + key + ".pmtiles",
                "level": meta["level"], "year": meta["year"],
                "continent": meta.get("continent"), "unit_count": 0,
                "empty_placeholder": True,
                "valid_empty_tileset": True,
                "removed": False,
                "note": ("该大洲在本层级无单元，文件为合法空切片集（root 目录非空、区段无重叠）。"),
                "size_bytes": os.path.getsize(out_path), **stats}
    write_pmtiles(gdf, out_path, meta["level"], maxzoom)
    del gdf
    gc.collect()
    stats = read_pmtiles_stats(out_path)
    return {"key": key, "path": "map/" + key + ".pmtiles",
            "level": meta["level"], "year": meta["year"],
            "continent": meta.get("continent"),
            "unit_count": unit_count, "size_bytes": os.path.getsize(out_path),
            **stats}


def main(argv=None):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    ap = argparse.ArgumentParser(description="GTAmap PMTiles builder")
    ap.add_argument("--source-root", required=True,
                    help="read-only release data root (contains global/)")
    ap.add_argument("--out-dir", required=True,
                    help="writable PMTiles output directory")
    ap.add_argument("--temp-dir", required=True,
                    help="writable temporary directory (outside source)")
    ap.add_argument("--index", default=None,
                    help="index.json path (default: <out-dir>/../index.json)")
    ap.add_argument("--log", default=None,
                    help="optional log file path (default: stdout only)")
    ap.add_argument("--version", default=None,
                    help="optional assertion equal to source stats.json version (default: use source version)")
    ap.add_argument("--force", action="store_true", help="强制重建（默认跳过已存在）")
    ap.add_argument("--only", nargs="*", default=None,
                    help="只构建指定任务 key（如 adm0_2025 adm2_2025_asia）")
    ap.add_argument("--maxzoom", type=int, default=MAXZOOM_DEFAULT)
    args = ap.parse_args(argv)

    source_root = common.norm(args.source_root)
    out_dir = common.norm(args.out_dir)
    temp_dir = common.norm(args.temp_dir)
    index_path = common.norm(args.index) if args.index else os.path.join(
        os.path.dirname(out_dir), "index.json")
    log_path = common.norm(args.log) if args.log else None
    try:
        writable = {"out-dir": (out_dir, "dir"), "index": (index_path, "file"),
                    "temp-dir": (temp_dir, "dir")}
        if log_path:
            writable["log"] = (log_path, "file")
        common.validate_paths([source_root], writable)
        version = common.resolve_release_version(source_root, args.version)
        if not (0 <= args.maxzoom <= 16):
            raise ValueError(f"--maxzoom must be between 0 and 16, got {args.maxzoom}")
        tasks = task_list()
        selected_keys = select_task_keys(args.only)
        configure(source_root, out_dir, temp_dir, version=version,
                  index_path=index_path, log_path=log_path)
        preflight_tasks(selected_keys)
        common.set_runtime_limits(temp_dir)
        common.ensure_dir(out_dir)
        common.ensure_dir(temp_dir)
        setup_logging(log_path)
    except Exception as exc:
        print(f"ERROR: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 1

    t_start = time.time()
    log.info("=== GTAmap PMTiles build start (version=%s, maxzoom=%d) ===",
             version, args.maxzoom)

    results, failed = [], []
    selected_set = set(selected_keys)
    for key, meta in task_list():
        if key not in selected_set:
            continue
        out_path = os.path.join(OUT_DIR, key + ".pmtiles")
        try:
            if os.path.exists(out_path) and os.path.getsize(out_path) > 0 \
                    and not args.force and "copy_from" not in meta:
                log.info("[%s] exists, skip (use --force to rebuild)", key)
                stats = read_pmtiles_stats(out_path)
                n = count_units(meta["year"], meta["level"], meta.get("continent"))
                results.append({"key": key, "path": "map/" + key + ".pmtiles",
                                "level": meta["level"], "year": meta["year"],
                                "continent": meta.get("continent"),
                                "unit_count": n,
                                "empty_placeholder": n == 0,
                                "size_bytes": os.path.getsize(out_path), **stats})
                continue
            log.info("[%s] building...", key)
            results.append(build_task(key, meta, args.maxzoom, args.force))
        except Exception as e:
            log.error("[%s] FAILED: %s", key, e)
            failed.append(key)

    if failed:
        log.error("FAILED tasks: %s; index.json NOT written", ", ".join(failed))
        return 1
    if not results:
        log.error("no tasks produced results; index.json NOT written")
        return 1
    total_mb = sum(r["size_bytes"] for r in results) / 1e6
    index = {
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "generator": "scripts/site_data/build_pmtiles.py",
        "data_version": DATA_VERSION,
        "source": f"GTAmap {DATA_VERSION} global geoparquet (gtamap_adm{{0,1,2}}_{{year}}.geoparquet)",
        "tile_format": {"type": "MVT", "compression": "gzip",
                        "spec": "PMTiles v3", "tile_extent": 4096},
        "zoom_range": [0, args.maxzoom],
        "layers": {"adm0": ["unit_id", "iso3", "name", "conf_grade", "src_name",
                            "political_view", "disputed"],
                   "adm1": ["unit_id", "iso3", "name", "conf_grade",
                            "political_view", "disputed"],
                   "adm2": ["unit_id", "iso3", "name", "conf_grade",
                            "political_view", "disputed"]},
        "cartographic_standard": {
            "global_basemap": "CN_standard（中国国家制图标准）",
            "per_country_packages": "各国官方口径（未统一改写）",
            "other_disputes": "国际实际控制惯例",
            "note": "political_view / disputed 为制图口径披露字段，见 docs/制图标准与边界政策.md",
        },
        "snapshot_year": SNAPSHOT_YEAR,
        "total_size_mb": round(total_mb, 1),
        "files": sorted(results, key=lambda r: (r["level"], str(r["year"]),
                                                r.get("continent") or "")),
    }
    common.write_text_atomic(INDEX_PATH, json.dumps(index, ensure_ascii=False, indent=2), TEMP_DIR)
    log.info("index.json written: %s", INDEX_PATH)

    log.info("=== done: %d files, %.1f MB total, %.1fs ===",
             len(results), total_mb, time.time() - t_start)
    return 0


if __name__ == "__main__":
    sys.exit(main())
