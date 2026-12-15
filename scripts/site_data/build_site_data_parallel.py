#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Parallel entry point for build_site_data.py (same rules as the serial builder).

Reuses build_site_data.py geometry/simplification/zip/README/meta functions and
common.py version binding and path safety.  All paths are explicit; failure
reports default to --temp-dir.  Behaviour aligned with the serial builder:
  * source version comes from <source-root>/stats.json (asserted against
    manifest.csv when present); --version is an optional assertion;
  * --only phases and --web-filter are validated before any output is created;
  * source inputs are preflighted (web layers, countries/<ISO>/, manifest,
    optional events root) and an empty/missing input never produces empty
    artifacts or a success exit;
  * zero-feature web output is rejected; a zero-unit continent GeoJSON shard is
    not published (while other continents succeed), matching serial behaviour;
  * failures stop later phases and never write success metadata.
"""
from __future__ import annotations

import argparse
import gc
import json
import os
import sys
import time
import traceback
from collections import deque
from concurrent.futures import (FIRST_COMPLETED, BrokenExecutor,
                                ProcessPoolExecutor, wait)

_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)
import common  # noqa: E402
import build_site_data as bsd  # noqa: E402

MIN_VALID_BYTES = 1024
WORKER_HARD_CAP = 8
_CFG = {}


def log(*args):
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


def _skip_ok(path, force):
    return (not force) and os.path.exists(path) and os.path.getsize(path) > MIN_VALID_BYTES


def _peak_mb():
    try:
        import psutil
        mi = psutil.Process().memory_info()
        v = getattr(mi, "peak_wset", None) or mi.rss
        return round(v / 2 ** 20, 1)
    except Exception:
        return -1.0


def _w_web_level(task):
    lv, y = task["level"], task["year"]
    cfg = _CFG
    pr = bsd.PARAMS[lv]
    cols = bsd.ADM0_COLS if lv == "adm0" else bsd.ADM1_COLS
    src = os.path.join(cfg["source_root"], "global", str(y), f"gtamap_{lv}_{y}.geoparquet")
    out = os.path.join(cfg["out_web"], f"global_{lv}_{y}.geojson")
    if not os.path.isfile(src):
        raise FileNotFoundError(f"missing source geoparquet: {src}")
    if _skip_ok(out, task["force"]):
        return {"status": "skipped", "size_mb": round(os.path.getsize(out) / 1e6, 2),
                "produced": False, "message": "已存在，跳过（--force 可重建）"}
    os.makedirs(cfg["out_web"], exist_ok=True)
    batch_size = 1 if (lv == "adm1" and y == 2025) else int(task.get("batch") or 8)
    direct = (cfg["version"] == "v1.1" and lv == "adm1" and y == 2025)
    mb = bsd.to_geojson_from_parquet(
        src, out, pr["tol"], cols, pr["min_area"], pr["rp"],
        pr.get("small_area"), pr.get("small_tol"), pr.get("max_pts"),
        batch_size=batch_size, direct=direct, temp_dir=cfg["temp_dir"])
    return {"status": "ok", "size_mb": round(mb, 2), "produced": True}


def _w_web_continent(task):
    import numpy as np
    import pyarrow as pa
    import pyarrow.parquet as pq

    cont = task["continent"]
    cfg = _CFG
    pr = bsd.PARAMS["adm2"]
    src = os.path.join(cfg["source_root"], "global", "2025", "gtamap_adm2_2025.geoparquet")
    out = os.path.join(cfg["out_web"], f"global_adm2_2025_{cont}.geojson")
    if not os.path.isfile(src):
        raise FileNotFoundError(f"missing source geoparquet: {src}")
    if _skip_ok(out, task["force"]):
        return {"status": "skipped", "size_mb": round(os.path.getsize(out) / 1e6, 2),
                "produced": False, "message": "已存在，跳过（--force 可重建）"}
    os.makedirs(cfg["out_web"], exist_ok=True)
    cols = list(dict.fromkeys(bsd.ADM2_COLS + ["geometry"]))
    rgs = task.get("row_groups")
    bs = int(task.get("batch") or 64)
    pf = pq.ParquetFile(src)
    if rgs is None:
        rgs = list(range(pf.metadata.num_row_groups))
    n = 0
    t0 = time.time()
    with common.temp_workspace(cfg["temp_dir"], f"adm2-{cont}", ".geojson") as tmp:
        with open(tmp, "w", encoding="utf-8") as fh:
            fh.write('{"type":"FeatureCollection","features":[')
            first = True
            for rg in rgs:
                for batch in pf.iter_batches(batch_size=bs, row_groups=[rg],
                                             columns=cols, use_threads=False):
                    tbl = pa.Table.from_batches([batch])
                    del batch
                    iso = tbl.column("iso3").to_pylist()
                    mask = np.fromiter(
                        (bsd.ISO_CONT.get(str(x), "other") == cont for x in iso),
                        dtype=bool, count=len(iso))
                    del iso
                    if not mask.any():
                        del tbl, mask
                        continue
                    if not mask.all():
                        tbl = tbl.filter(pa.array(mask))
                    del mask
                    feats = bsd._render_batch(tbl, bsd.ADM2_COLS, pr["tol"],
                                              pr["min_area"], pr["rp"],
                                              pr.get("small_area"), pr.get("small_tol"),
                                              pr.get("max_pts"))
                    del tbl
                    for _iso, feat in feats:
                        if not first:
                            fh.write(",")
                        fh.write(feat)
                        first = False
                        n += 1
                    del feats
                    gc.collect()
            fh.write("]}")
        if n:
            common.commit_file(tmp, out)
            mb = os.path.getsize(out) / 1e6
        else:
            mb = 0.0
            if os.path.exists(out):
                os.remove(out)
    log(f"  {os.path.basename(out)}: {n} 要素, {mb:.1f} MB, {time.time()-t0:.0f}s")
    if n == 0:
        return {"status": "empty", "count": 0, "size_mb": 0.0, "produced": False}
    return {"status": "ok", "count": n, "size_mb": round(mb, 2), "produced": True}


def _w_zip(task):
    iso = task["iso"]
    cfg = _CFG
    zpath = os.path.join(cfg["output_root"], "countries", f"{iso}.zip")
    files = bsd.country_files(cfg["source_root"], cfg.get("events_root"), iso)
    if not files:
        raise FileNotFoundError(f"{iso}: no parquet/gpkg source files")
    if _skip_ok(zpath, task["force"]):
        return {"status": "skipped", "size": os.path.getsize(zpath), "files": len(files)}
    os.makedirs(os.path.dirname(zpath), exist_ok=True)
    t0 = time.time()
    import zipfile
    with common.temp_workspace(cfg["temp_dir"], f"zip-{iso}", ".zip") as tmp:
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
            for f in files:
                bsd._add_file(z, f)
            z.writestr("README.txt", bsd.readme_txt(iso, files))
        common.commit_file(tmp, zpath)
    return {"status": "ok", "size": os.path.getsize(zpath), "files": len(files),
            "sec_io": round(time.time() - t0, 1)}


_TASKS = {"web_level": _w_web_level, "web_continent": _w_web_continent, "zip": _w_zip}


def _run_one(task):
    fn = _TASKS[task["fn"]]
    t0 = time.time()
    last_err, last_tb = None, ""
    for attempt in range(int(task.get("retries", 2)) + 1):
        tt = dict(task)
        if attempt and "batch" in tt and tt["batch"]:
            tt["batch"] = max(1, int(tt["batch"]) >> attempt)
        if attempt:
            log(f"  [retry {attempt}] {task['key']} after {type(last_err).__name__}: "
                f"{str(last_err)[:120]}")
            time.sleep(2 * attempt)
        try:
            res = fn(tt)
            res.setdefault("status", "ok")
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
            "error": f"{type(last_err).__name__}: {last_err}",
            "traceback": last_tb, "attempts": int(task.get("retries", 2)) + 1,
            "sec": round(time.time() - t0, 1), "pid": os.getpid(),
            "peak_mb": _peak_mb()}


# ------------------------------------------------------------- task builders
def web_level_tasks(cfg, only, force, batches):
    tasks = []
    for y in bsd.YEARS:
        for lv in ("adm0", "adm1"):
            if only and only not in (lv, f"{lv}_{y}"):
                continue
            src = os.path.join(cfg["source_root"], "global", str(y),
                               f"gtamap_{lv}_{y}.geoparquet")
            gb = os.path.getsize(src) / 2 ** 30 if os.path.exists(src) else 1.0
            tasks.append({
                "key": f"{lv}_{y}", "fn": "web_level", "level": lv, "year": y,
                "batch": batches[lv], "force": force, "retries": 2,
                "weight": round(1.2 + gb * 4.5, 2),
            })
    tasks.sort(key=lambda t: -t["weight"])
    return tasks


def _scan_continent_rowgroups(src):
    import pyarrow.parquet as pq
    cont_rgs = {}
    try:
        pf = pq.ParquetFile(src)
        for i in range(pf.metadata.num_row_groups):
            col = pf.read_row_group(i, columns=["iso3"]).column("iso3").to_pylist()
            for c in {bsd.ISO_CONT.get(str(x), "other") for x in col}:
                cont_rgs.setdefault(c, []).append(i)
    except Exception as e:  # noqa: BLE001
        log(f"  row group 预扫描失败（改用全量扫描）: {e}")
        return None
    return cont_rgs


def web_continent_tasks(cfg, only, force):
    src = os.path.join(cfg["source_root"], "global", "2025", "gtamap_adm2_2025.geoparquet")
    if not os.path.isfile(src):
        raise FileNotFoundError(f"missing source geoparquet: {src}")
    selected = None
    if only and only.startswith("adm2_2025_"):
        selected = [only[len("adm2_2025_"):]]
    elif not force:
        selected = [c for c in bsd.CONT_ORDER
                    if not os.path.exists(os.path.join(cfg["out_web"],
                                                       f"global_adm2_2025_{c}.geojson"))]
    conts = selected if selected is not None else bsd.CONT_ORDER
    mapping = _scan_continent_rowgroups(src)
    tasks = []
    for c in conts:
        rgs = None if mapping is None else mapping.get(c, [])
        n_rg = len(rgs) if rgs is not None else "all"
        gb = (len(rgs) * 0.12 + 0.6) if isinstance(n_rg, int) else 2.4
        tasks.append({
            "key": f"adm2_2025_{c}", "fn": "web_continent", "continent": c,
            "row_groups": rgs, "batch": 64, "force": force, "retries": 2,
            "weight": round(min(gb, 2.4), 2),
        })
    tasks.sort(key=lambda t: -t["weight"])
    return tasks


def zip_tasks(cfg, isos, force):
    root = os.path.join(cfg["source_root"], "countries")
    if not os.path.isdir(root):
        raise FileNotFoundError(f"missing countries source directory: {root}")
    all_isos = sorted(d for d in os.listdir(root)
                      if os.path.isdir(os.path.join(root, d)))
    if isos:
        want = {s.strip().upper() for s in isos if s.strip()}
        all_isos = [i for i in all_isos if i in want]
    tasks = []
    total_gb = 0.0
    for iso in all_isos:
        files = bsd.country_files(cfg["source_root"], cfg.get("events_root"), iso)
        if not files:
            raise FileNotFoundError(f"country source directory has no .parquet/.gpkg files: {iso}")
        gb = sum(os.path.getsize(f) for f in files) / 2 ** 30
        total_gb += gb
        tasks.append({"key": iso, "fn": "zip", "iso": iso, "force": force,
                      "retries": 2, "weight": round(0.4 + min(gb, 8.0) * 0.15, 2)})
    tasks.sort(key=lambda t: -t["weight"])
    log(f"  国家数: {len(tasks)}（源数据合计 {total_gb:.1f} GB）")
    return tasks


# ---------------------------------------------------------------- scheduler
def run_parallel(tasks, workers, budget_gb, cfg, title):
    if not tasks:
        log(f"{title}: 无任务")
        return [], []
    log(f"{title}: {len(tasks)} 个任务，workers={workers}，内存预算={budget_gb} GB，"
        f"申报内存合计={sum(t['weight'] for t in tasks):.1f} GB")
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
                    log(f"  [FAIL] {res['key']}: {res.get('error')}")
                else:
                    results.append(res)
                    done_n += 1
                    log(f"  [{done_n}/{len(tasks)}] {res['key']}: {res['status']}"
                        + (f" {res.get('count')}要素" if res.get("count") is not None else "")
                        + (f" {res.get('size_mb')}MB" if res.get("size_mb") is not None else "")
                        + (f" zip={res.get('size',0)/1e6:.1f}MB" if res.get("size") else "")
                        + f"  {res['sec']}s pid={res['pid']}")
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
    log(f"{title} 完成: {len(results)} 成功 / {len(failures)} 失败，"
        f"耗时 {time.time()-t_start:.0f}s")
    return results, failures


def _parse_phases(raw):
    parts = [p.strip() for p in raw.split(",") if p.strip()]
    if not parts:
        raise ValueError("--only requires one of all|web|zips|meta")
    allowed = {"all", "web", "zips", "meta"}
    bad = [p for p in parts if p not in allowed]
    if bad:
        raise ValueError(f"unknown --only phase(s): {bad}; valid: all,web,zips,meta")
    if "all" in parts:
        out = ["web", "zips", "meta"]
        for p in parts:
            if p != "all" and p not in out:
                out.append(p)
        return out
    out = []
    for p in parts:
        if p not in out:
            out.append(p)
    return out


def main(argv=None):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    ap = argparse.ArgumentParser(
        description="GTAmap site data builder (parallel; reuses build_site_data.py)")
    ap.add_argument("--source-root", required=True)
    ap.add_argument("--output-root", required=True)
    ap.add_argument("--events-root", default=None)
    ap.add_argument("--temp-dir", required=True)
    ap.add_argument("--version", default=None,
                    help="optional assertion equal to source stats.json version")
    ap.add_argument("--only", default="all",
                    help="all | web | zips | meta (comma combinations allowed)")
    ap.add_argument("--web-filter", default=None,
                    help="web subset: adm0 / adm1 / adm2 / adm0_2010 / adm2_2025_asia ...")
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--mem-budget", type=float, default=24.0)
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--isos", default=None, help="comma-separated ISO3 subset for zips")
    ap.add_argument("--adm0-batch", type=int, default=2)
    ap.add_argument("--adm1-batch", type=int, default=8)
    ap.add_argument("--no-manifest", action="store_true")
    ap.add_argument("--report", default=None,
                    help="failure report JSON path (default: <temp-dir>/parallel_failures.json)")
    args = ap.parse_args(argv)

    source_root = common.norm(args.source_root)
    output_root = common.norm(args.output_root)
    temp_dir = common.norm(args.temp_dir)
    events_root = common.norm(args.events_root) if args.events_root else None
    report_path = common.norm(args.report) if args.report else os.path.join(
        temp_dir, "parallel_failures.json")
    try:
        if events_root and not os.path.isdir(events_root):
            raise NotADirectoryError(f"Events root does not exist: {events_root}")
        common.validate_paths(
            [source_root, events_root],
            {"output-root": (output_root, "dir"), "temp-dir": (temp_dir, "dir"),
             "report": (report_path, "file")})
        version = common.resolve_release_version(source_root, args.version)
        phases = _parse_phases(args.only)
        if args.web_filter is not None:
            bsd.parse_web_selector(args.web_filter)
        requested_isos = None
        if args.isos is not None:
            requested_isos = [s.strip().upper() for s in args.isos.split(",") if s.strip()]
            if not requested_isos:
                raise ValueError("--isos requires at least one ISO3")
        if "web" in phases:
            bsd.validate_web_inputs(source_root, args.web_filter)
        if "zips" in phases:
            bsd.validate_zips_inputs(source_root, events_root)
            if requested_isos:
                _, all_isos = bsd._list_country_source_dirs(source_root)
                unknown = [x for x in requested_isos if x not in all_isos]
                if unknown:
                    raise ValueError(f"unknown ISO3 in --isos: {unknown}")
        if "meta" in phases:
            bsd.validate_meta_inputs(source_root, events_root, version)
        common.set_runtime_limits(temp_dir)
    except Exception as exc:
        log(f"ERROR: {type(exc).__name__}: {exc}")
        return 1

    workers = max(1, min(args.workers, WORKER_HARD_CAP))
    if args.workers > WORKER_HARD_CAP:
        log(f"workers 上限 {WORKER_HARD_CAP}（请求 {args.workers}，已截断）")

    out_web = os.path.join(output_root, "web")
    cfg = {"source_root": source_root, "output_root": output_root,
           "out_web": out_web, "events_root": events_root,
           "temp_dir": temp_dir, "version": version}
    log(f"== build_site_data_parallel: only={phases} version={version} "
        f"workers={workers} mem_budget={args.mem_budget}GB force={args.force} ==")
    log(f"   SRC={source_root}")
    log(f"   DST={output_root}")
    t_all = time.time()
    all_res, all_fail = [], []

    if "web" in phases:
        log("== web 简化数据 ==")
        web_res = []
        tasks = web_level_tasks(cfg, args.web_filter, args.force,
                                {"adm0": args.adm0_batch, "adm1": args.adm1_batch})
        r, f = run_parallel(tasks, workers, args.mem_budget, cfg, "web(adm0/adm1)")
        web_res += r
        all_res += r
        all_fail += f
        if not args.web_filter or args.web_filter == "adm2" \
                or args.web_filter.startswith("adm2_"):
            tasks = web_continent_tasks(cfg, args.web_filter, args.force)
            r, f = run_parallel(tasks, workers, args.mem_budget, cfg, "web(adm2 分洲)")
            web_res += r
            all_res += r
            all_fail += f
        if not all_fail:
            contributing = any(
                x.get("status") == "skipped" or x.get("produced") is True for x in web_res)
            if not contributing:
                all_fail.append({"key": "web", "status": "failed",
                                 "error": "no web outputs produced for the selected scope"})
                log("  [FAIL] web: no web outputs produced for the selected scope")

    if "zips" in phases and not all_fail:
        log("== 国家 zip 包 ==")
        tasks = zip_tasks(cfg, requested_isos, args.force)
        if not tasks:
            all_fail.append({"key": "zips", "status": "failed", "error": "no zip tasks"})
        else:
            r, f = run_parallel(tasks, workers, args.mem_budget, cfg, "zips")
            all_res += r
            all_fail += f
        if not all_fail and not args.no_manifest:
            log("  → 调用 build_zips() 生成 country_manifest.csv（已存在的 zip 直接跳过）")
            try:
                bsd.build_zips(source_root, events_root, output_root, temp_dir, force=False)
            except BaseException as e:  # noqa: BLE001
                log(f"  [FAIL] build_zips() 生成 manifest: {type(e).__name__}: {e}")
                all_fail.append({"key": "country_manifest", "status": "failed",
                                 "error": f"{type(e).__name__}: {e}"})

    if "meta" in phases and not all_fail:
        log("== 元数据 ==")
        try:
            bsd.build_meta(source_root, events_root, output_root, out_web, version, temp_dir)
            all_res.append({"key": "meta", "status": "ok", "sec": 0, "pid": os.getpid(),
                            "peak_mb": _peak_mb()})
        except BaseException as e:  # noqa: BLE001
            all_fail.append({"key": "meta", "status": "failed",
                             "error": f"{type(e).__name__}: {e}",
                             "traceback": traceback.format_exc()})
            log(f"  [FAIL] meta: {type(e).__name__}: {e}")

    peak_worker = max([r.get("peak_mb", 0) for r in all_res] or [0])
    report = {
        "generated": time.strftime("%Y-%m-%d %H:%M:%S"),
        "script": os.path.abspath(__file__),
        "version": version, "only": phases, "web_filter": args.web_filter,
        "workers": workers, "mem_budget_gb": args.mem_budget,
        "force": args.force, "elapsed_sec": round(time.time() - t_all, 1),
        "tasks_ok": len([r for r in all_res if r.get("status") in ("ok", "skipped")]),
        "tasks_skipped": len([r for r in all_res if r.get("status") == "skipped"]),
        "success": not all_fail,
        "peak_parent_mb": _peak_mb(), "peak_worker_mb": round(peak_worker, 1),
        "failures": [{k: v for k, v in f.items() if k != "traceback"} for f in all_fail],
    }
    try:
        common.write_text_atomic(report_path, json.dumps(report, ensure_ascii=False, indent=1),
                                 temp_dir)
    except Exception as e:  # noqa: BLE001
        log(f"  写 {report_path} 失败: {e}")

    log(f"==== 全部结束: {len(all_res)} 成功 / {len(all_fail)} 失败，"
        f"总耗时 {time.time()-t_all:.0f}s ====")
    if all_fail:
        log(f"     失败清单已写入 {report_path}")
    return 1 if all_fail else 0


if __name__ == "__main__":
    sys.exit(main())
