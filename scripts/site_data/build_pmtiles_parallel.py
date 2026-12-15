#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Parallel entry point for build_pmtiles.py (same rules as the serial builder).

Reuses build_pmtiles.py's task list, version binding, input preflight, MVT/PMTiles
conversion and empty-tileset rules:
  * wave 1: ADM2 2025 per continent (all seven continents, including ``other``),
    ADM1/ADM0 per year;
  * wave 2: copy ``*_world.pmtiles`` from the 2025 snapshot after wave 1.

A continent with genuinely zero units gets a valid empty PMTiles placeholder;
non-continent layers with zero units are rejected (same as serial).  No task is
marked "removed".  Version comes from <source-root>/stats.json (asserted against
manifest.csv when present); ``--version`` is only an optional assertion.
On any preflight failure nothing is created; on any task failure or empty result
``index.json`` is NOT rewritten (previous file stays intact).
"""
from __future__ import annotations

import argparse
import gc
import json
import logging
import os
import sys
import time
import traceback
from collections import deque
from concurrent.futures import (FIRST_COMPLETED, BrokenExecutor,
                                ProcessPoolExecutor, wait)
from datetime import datetime, timezone

_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)
import common  # noqa: E402
import build_pmtiles as bpm  # noqa: E402

WORKER_HARD_CAP = 8
_CFG = {}


def plog(*args):
    print(f"[{time.strftime('%H:%M:%S')}]", *args, flush=True)


def _worker_init(cfg):
    global _CFG
    _CFG = cfg
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    common.set_runtime_limits(cfg["temp_dir"])
    bpm.configure(cfg["source_root"], cfg["out_dir"], cfg["temp_dir"],
                  version=cfg["version"], index_path=cfg.get("index"),
                  log_path=cfg.get("log"))
    bpm.log.setLevel(logging.INFO)
    for h in list(bpm.log.handlers):
        bpm.log.removeHandler(h)
    h = logging.StreamHandler(sys.stdout)
    h.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s", "%H:%M:%S"))
    bpm.log.addHandler(h)


def _peak_mb():
    try:
        import psutil
        mi = psutil.Process().memory_info()
        v = getattr(mi, "peak_wset", None) or mi.rss
        return round(v / 2 ** 20, 1)
    except Exception:
        return -1.0


def _w_pmtiles(task):
    key, level, year = task["key"], task["level"], task["year"]
    cont = task.get("continent")
    out_path = os.path.join(bpm.OUT_DIR, key + ".pmtiles")
    force = task["force"]
    maxzoom = task["maxzoom"]

    if os.path.exists(out_path) and os.path.getsize(out_path) > 0 and not force:
        stats = bpm.read_pmtiles_stats(out_path)
        n = bpm.count_units(year, level, cont)
        return {"status": "skipped", "key": key, "path": "map/" + key + ".pmtiles",
                "level": level, "year": year, "continent": cont,
                "unit_count": n, "empty_placeholder": n == 0,
                "size_bytes": os.path.getsize(out_path), **stats}

    os.makedirs(bpm.OUT_DIR, exist_ok=True)
    gdf = bpm.load_level(year, level, cont, batch_size=int(task.get("batch") or 256))
    unit_count = len(gdf)
    if unit_count == 0:
        if cont is None:
            raise RuntimeError(f"{key}: zero units in source layer; refusing empty tileset")
        bpm.write_empty_pmtiles(out_path, key, maxzoom)
        stats = bpm.read_pmtiles_stats(out_path)
        del gdf
        gc.collect()
        return {"status": "ok", "key": key, "path": "map/" + key + ".pmtiles",
                "level": level, "year": year, "continent": cont, "unit_count": 0,
                "empty_placeholder": True, "valid_empty_tileset": True,
                "size_bytes": os.path.getsize(out_path), **stats,
                "note": "该大洲在本层级无单元，文件为合法空切片集"}
    bpm.write_pmtiles(gdf, out_path, level, maxzoom)
    del gdf
    gc.collect()
    stats = bpm.read_pmtiles_stats(out_path)
    return {"status": "ok", "key": key, "path": "map/" + key + ".pmtiles",
            "level": level, "year": year, "continent": cont,
            "unit_count": unit_count, "size_bytes": os.path.getsize(out_path), **stats}


def _w_copy(task):
    meta = {"copy_from": task["copy_from"], "year": task["year"],
            "level": task["level"], "note": "当前快照（=2025）"}
    res = bpm.build_task(task["key"], meta, task["maxzoom"], task["force"])
    res["status"] = "ok"
    res["key"] = task["key"]
    return res


_TASKS = {"build": _w_pmtiles, "copy": _w_copy}


def _run_one(task):
    fn = _TASKS[task["kind"]]
    t0 = time.time()
    last_err, last_tb = None, ""
    for attempt in range(int(task.get("retries", 2)) + 1):
        tt = dict(task)
        if attempt and tt.get("batch"):
            tt["batch"] = max(16, int(tt["batch"]) >> attempt)
        if attempt:
            bpm.log.info("  [retry %d] %s after %s: %s", attempt, task["key"],
                         type(last_err).__name__, str(last_err)[:120])
            time.sleep(2 * attempt)
        try:
            res = fn(tt)
            res["key"] = task["key"]
            res["attempts"] = attempt + 1
            res["sec"] = round(time.time() - t0, 1)
            res["pid"] = os.getpid()
            res["peak_mb"] = _peak_mb()
            return res
        except BaseException as e:  # noqa: BLE001
            last_err, last_tb = e, traceback.format_exc()
            gc.collect()
    return {"key": task["key"], "status": "failed",
            "error": f"{type(last_err).__name__}: {last_err}", "traceback": last_tb,
            "attempts": int(task.get("retries", 2)) + 1, "sec": round(time.time() - t0, 1),
            "pid": os.getpid(), "peak_mb": _peak_mb()}


def task_list(selected_keys, force=False, maxzoom=8):
    keys = set(selected_keys)
    wave1, wave2 = [], []
    for cont in bpm.CONTINENTS:
        key = f"adm2_2025_{cont}"
        if key not in keys:
            continue
        src = os.path.join(bpm.SRC_BASE, "2025", "gtamap_adm2_2025.geoparquet")
        gb = os.path.getsize(src) / 2 ** 30 if os.path.exists(src) else 2.6
        wave1.append({"key": key, "kind": "build", "level": "adm2", "year": 2025,
                      "continent": cont, "force": force, "maxzoom": maxzoom,
                      "retries": 2, "batch": 256,
                      "weight": round(min(1.0 + gb * 0.5, 2.6), 2)})
    for lvl in ("adm1", "adm0"):
        for y in bpm.YEARS:
            key = f"{lvl}_{y}"
            if key not in keys:
                continue
            src = os.path.join(bpm.SRC_BASE, str(y), f"gtamap_{lvl}_{y}.geoparquet")
            gb = os.path.getsize(src) / 2 ** 30 if os.path.exists(src) else 1.0
            wave1.append({"key": key, "kind": "build", "level": lvl, "year": y,
                          "force": force, "maxzoom": maxzoom, "retries": 2, "batch": 256,
                          "weight": round(1.2 + gb * 2.6, 2)})
        key = f"{lvl}_world"
        if key not in keys:
            continue
        wave2.append({"key": key, "kind": "copy", "level": lvl, "year": bpm.SNAPSHOT_YEAR,
                      "copy_from": f"{lvl}_{bpm.SNAPSHOT_YEAR}", "force": force,
                      "maxzoom": maxzoom, "retries": 2, "weight": 0.3})
    wave1.sort(key=lambda t: -t["weight"])
    return wave1, wave2


def run_parallel(tasks, workers, budget_gb, cfg, title):
    if not tasks:
        plog(f"{title}: 无任务")
        return [], []
    plog(f"{title}: {len(tasks)} 个任务，workers={workers}，内存预算={budget_gb} GB")
    results, failures = [], []
    remaining = deque(tasks)
    inflight = {}
    done_n = 0
    t_start = time.time()
    pool = None
    try:
        while remaining or inflight:
            if pool is None:
                pool = ProcessPoolExecutor(max_workers=workers,
                                           initializer=_worker_init,
                                           initargs=(cfg,))
            while remaining and len(inflight) < workers:
                cur = sum(t["weight"] for t in inflight.values())
                nxt = remaining[0]
                if inflight and cur + nxt["weight"] > budget_gb:
                    break
                remaining.popleft()
                inflight[pool.submit(_run_one, nxt)] = nxt
            done, _ = wait(list(inflight), return_when=FIRST_COMPLETED)
            broken = False
            for fut in done:
                task = inflight.pop(fut)
                try:
                    res = fut.result()
                except BrokenExecutor as e:
                    broken = True
                    res = {"key": task["key"], "status": "failed",
                           "error": f"BrokenProcessPool: {e}"}
                    remaining.appendleft(task)
                except BaseException as e:  # noqa: BLE001
                    res = {"key": task["key"], "status": "failed",
                           "error": f"{type(e).__name__}: {e}"}
                if res.get("status") == "failed":
                    failures.append(res)
                    plog(f"  [FAIL] {res['key']}: {res.get('error')}")
                    continue
                results.append(res)
                done_n += 1
                plog(f"  [{done_n}/{len(tasks)}] {res['key']}: {res['status']} "
                     f"{res.get('unit_count','')} units "
                     f"{res.get('size_bytes',0)/1e6:.1f}MB  {res['sec']}s pid={res['pid']}")
            if broken:
                for f2, t2 in list(inflight.items()):
                    f2.cancel()
                    remaining.appendleft(t2)
                inflight.clear()
                try:
                    pool.shutdown(wait=False, cancel_futures=True)
                except Exception:  # noqa: BLE001
                    pass
                pool = None
    finally:
        if pool is not None:
            pool.shutdown(wait=True)
    plog(f"{title} 完成: {len(results)} 成功 / {len(failures)} 失败，"
         f"耗时 {time.time()-t_start:.0f}s")
    return results, failures


def main(argv=None):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    ap = argparse.ArgumentParser(description="GTAmap PMTiles builder (parallel)")
    ap.add_argument("--source-root", required=True)
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--temp-dir", required=True)
    ap.add_argument("--index", default=None,
                    help="index.json path (default: <out-dir>/../index.json)")
    ap.add_argument("--log", default=None, help="optional parent log file path")
    ap.add_argument("--version", default=None,
                    help="optional assertion equal to source stats.json version")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--only", nargs="*", default=None)
    ap.add_argument("--maxzoom", type=int, default=bpm.MAXZOOM_DEFAULT)
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--mem-budget", type=float, default=24.0)
    ap.add_argument("--report", default=None,
                    help="report JSON path (default: <temp-dir>/parallel_failures_pmtiles.json)")
    args = ap.parse_args(argv)

    source_root = common.norm(args.source_root)
    out_dir = common.norm(args.out_dir)
    temp_dir = common.norm(args.temp_dir)
    index_path = common.norm(args.index) if args.index else os.path.join(
        os.path.dirname(out_dir), "index.json")
    log_path = common.norm(args.log) if args.log else None
    report_path = common.norm(args.report) if args.report else os.path.join(
        temp_dir, "parallel_failures_pmtiles.json")
    try:
        writable = {"out-dir": (out_dir, "dir"), "index": (index_path, "file"),
                    "temp-dir": (temp_dir, "dir"), "report": (report_path, "file")}
        if log_path:
            writable["log"] = (log_path, "file")
        common.validate_paths([source_root], writable)
        version = common.resolve_release_version(source_root, args.version)
        if not (0 <= args.maxzoom <= 16):
            raise ValueError(f"--maxzoom must be between 0 and 16, got {args.maxzoom}")
        selected_keys = bpm.select_task_keys(args.only)
        configure_kwargs = dict(version=version, index_path=index_path, log_path=log_path)
        bpm.configure(source_root, out_dir, temp_dir, **configure_kwargs)
        bpm.preflight_tasks(selected_keys)
        common.set_runtime_limits(temp_dir)
        common.ensure_dir(out_dir)
        common.ensure_dir(temp_dir)
        bpm.setup_logging(log_path)
    except Exception as exc:
        print(f"ERROR: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 1

    workers = max(1, min(args.workers, WORKER_HARD_CAP))
    if args.workers > WORKER_HARD_CAP:
        plog(f"workers 上限 {WORKER_HARD_CAP}（请求 {args.workers}，已截断）")

    cfg = {"source_root": source_root, "out_dir": out_dir,
           "temp_dir": temp_dir, "version": version,
           "index": index_path, "log": log_path}
    t_start = time.time()
    bpm.log.info("=== GTAmap PMTiles build start (parallel, version=%s, maxzoom=%d, workers=%d) ===",
                 version, args.maxzoom, workers)
    wave1, wave2 = task_list(selected_keys, args.force, args.maxzoom)
    if not wave1 and not wave2:
        bpm.log.error("没有匹配的任务（--only %s）", args.only)
        return 1
    if wave2:
        bpm.log.info("调度：第一波 %d 个建文件任务 → 第二波 %d 个 world 拷贝任务",
                     len(wave1), len(wave2))
    all_res, all_fail = [], []
    r, f = run_parallel(wave1, workers, args.mem_budget, cfg, "pmtiles(第一波)")
    all_res += r
    all_fail += f
    if wave2 and not all_fail:
        r2, f2 = run_parallel(wave2, max(1, min(workers, len(wave2))),
                              args.mem_budget, cfg, "pmtiles(第二波 world 拷贝)")
        all_res += r2
        all_fail += f2
    for failure in all_fail:
        bpm.log.error("[%s] FAILED: %s", failure["key"], failure.get("error"))

    if all_fail or not all_res:
        bpm.log.error("build failed or produced no results; index.json NOT written")
        rep = {
            "generated": time.strftime("%Y-%m-%d %H:%M:%S"),
            "script": os.path.abspath(__file__),
            "version": version,
            "only": args.only, "workers": workers, "mem_budget_gb": args.mem_budget,
            "maxzoom": args.maxzoom, "force": args.force,
            "elapsed_sec": round(time.time() - t_start, 1),
            "files_ok": len(all_res), "index_written": False,
            "failures": [{k: v for k, v in f.items() if k != "traceback"} for f in all_fail],
        }
        try:
            common.write_text_atomic(report_path, json.dumps(rep, ensure_ascii=False, indent=1),
                                     temp_dir)
        except Exception:  # noqa: BLE001
            pass
        return 1

    total_mb = sum(r.get("size_bytes", 0) for r in all_res) / 1e6
    index = {
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "generator": "scripts/site_data/build_pmtiles.py",
        "generator_parallel": "scripts/site_data/build_pmtiles_parallel.py",
        "data_version": bpm.DATA_VERSION,
        "source": f"GTAmap {bpm.DATA_VERSION} global geoparquet (gtamap_adm{{0,1,2}}_{{year}}.geoparquet)",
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
        "snapshot_year": bpm.SNAPSHOT_YEAR,
        "total_size_mb": round(total_mb, 1),
        "files": sorted(all_res, key=lambda r: (
            r.get("level", ""), str(r.get("year", "")), r.get("continent") or "")),
    }
    for r in index["files"]:
        for k in ("status", "sec", "pid", "peak_mb", "attempts"):
            r.pop(k, None)
    common.write_text_atomic(bpm.INDEX_PATH,
                             json.dumps(index, ensure_ascii=False, indent=2), temp_dir)
    bpm.log.info("index.json written: %s", bpm.INDEX_PATH)

    rep = {
        "generated": time.strftime("%Y-%m-%d %H:%M:%S"),
        "script": os.path.abspath(__file__),
        "version": version,
        "only": args.only, "workers": workers, "mem_budget_gb": args.mem_budget,
        "maxzoom": args.maxzoom, "force": args.force,
        "elapsed_sec": round(time.time() - t_start, 1),
        "files_ok": len(all_res),
        "files_skipped": len([r for r in all_res if r.get("status") == "skipped"]),
        "index_written": True,
        "peak_parent_mb": _peak_mb(), "peak_worker_mb": max(
            [r.get("peak_mb", 0) for r in all_res] or [0]),
        "failures": [],
    }
    try:
        common.write_text_atomic(report_path, json.dumps(rep, ensure_ascii=False, indent=1),
                                 temp_dir)
    except Exception as e:  # noqa: BLE001
        bpm.log.warning("写 %s 失败: %s", report_path, e)

    bpm.log.info("=== done: %d files, %.1f MB total, %.1fs ===",
                 len(all_res), total_mb, time.time() - t_start)
    return 0


if __name__ == "__main__":
    sys.exit(main())
