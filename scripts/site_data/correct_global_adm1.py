#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Deterministic, streaming erratum applier for the v1.1 global ADM1 PRI defect.

Verified v1.1 formal source defect (checked against the public release-members
table and the PRI country package ``PRI_adm1_timeseries.parquet``):

* every formal global ADM1 anchor file (2000/2010/2020/2025) contains 15 rows
  with ``unit_id = u_90e016649460`` and ``iso3 = PRI``;
* those 15 rows are the country-package snapshots 2011..2025 (distinct WKB
  geometry bytes, src_vintage and src_id), all relabelled to the anchor year;
* the patch keeps only the same-UID time-correct rows: 0 rows for 2000,
  0 rows for 2010 (explicitly missing; no PRI snapshot <= anchor year), and
  exactly 1 matching row for 2020 and 2025.  Total kept = 0/0/1/1.

All non-target rows, their field values, WKB geometry bytes, Arrow schema and
GeoParquet ``geo`` metadata are preserved byte-for-byte logically.  The input
is never modified and outputs may not be written inside the source tree.

Same-domain overlap warning: ``iso3=USA`` also has a separate ADM1 entity
``u_222853f1568c`` named "Puerto Rico".  It is a different entity/ID and is
never modified here; PRI and USA Puerto Rico geometries overlap spatially and
must not be summed directly across the two ISO labels.

Only Python 3.12 + pyarrow is required.  Single process, offline, streaming.
"""
from __future__ import annotations

import argparse
import csv
import gc
import hashlib
import json
import os
import sys
import tempfile
import zipfile

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_RELEASE_MEMBERS = os.path.abspath(
    os.path.join(HERE, "..", "..", "open-data", "v1.1-release-members.csv"))
DEFAULT_COUNTRY_PACKAGES = os.path.abspath(
    os.path.join(HERE, "..", "..", "open-data", "v1.1-country-packages.csv"))

TARGET_ISO3 = "PRI"
TARGET_UNIT_ID = "u_90e016649460"
TARGET_SRC_PREFIX = "SRC-PRI-TIGER-"
OVERLAP_UNIT_ID = "u_222853f1568c"
OVERLAP_ISO3 = "USA"
DEFAULT_YEARS = (2000, 2010, 2020, 2025)
EXPECTED_SRC_VINTAGES = [str(y) for y in range(2011, 2026)]
COUNTRY_MEMBER = "PRI_adm1_timeseries.parquet"
COUNTRY_MANIFEST_REL = "countries/PRI/PRI_adm1_timeseries.parquet"


class CorrectionError(RuntimeError):
    """Raised when an input does not match the verified defect signature."""


def _trim_working_set() -> None:
    """Trim file-backed mapped pages from the Windows working set.

    The source files use a very large dictionary-encoded geometry page; with
    ``memory_map=True`` its compressed pages can otherwise accumulate in the
    working set while the decoded dictionary stays in the Arrow heap.  Trimming
    keeps RSS below the 2 GiB ceiling without changing any data.
    """
    if os.name != "nt":
        return
    try:
        import ctypes
        k32 = ctypes.windll.kernel32
        k32.GetCurrentProcess.restype = ctypes.c_void_p
        psapi = ctypes.windll.psapi
        psapi.EmptyWorkingSet.argtypes = [ctypes.c_void_p]
        psapi.EmptyWorkingSet.restype = ctypes.c_bool
        psapi.EmptyWorkingSet(ctypes.c_void_p(k32.GetCurrentProcess()))
    except Exception:
        pass


def sha256_file(path: str, chunk_size: int = 8 * 1024 * 1024) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        while True:
            chunk = fh.read(chunk_size)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def norm(path: str) -> str:
    return os.path.abspath(os.path.expanduser(str(path)))


def same_path(a: str, b: str) -> bool:
    try:
        return os.path.samefile(a, b)
    except OSError:
        return os.path.normcase(norm(a)) == os.path.normcase(norm(b))


def is_within(parent: str, child: str) -> bool:
    p = os.path.normcase(os.path.realpath(norm(parent)))
    c = os.path.normcase(os.path.realpath(norm(child)))
    try:
        return os.path.commonpath([p, c]) == p
    except ValueError:  # different drive on Windows
        return False


def load_csv_table(path: str) -> dict:
    """Read a public manifest-like CSV, tolerating leading '#' comment lines."""
    if not os.path.isfile(path):
        raise CorrectionError(f"verification table not found: {path}")
    with open(path, encoding="utf-8-sig", newline="") as fh:
        lines = [line for line in fh if line.strip() and not line.lstrip().startswith("#")]
    reader = csv.DictReader(lines)
    if not reader.fieldnames:
        raise CorrectionError(f"verification table has no header: {path}")
    rows = {}
    for row in reader:
        # Accept both quoted public CSV and unquoted manifest rows.
        key = (row.get("path") or row.get("member") or "").strip().replace("\\", "/")
        if key:
            rows[key] = {k: (v if v is not None else "") for k, v in row.items() if k}
    return rows


def resolve_verification_paths(args) -> tuple:
    members_path = args.release_members or DEFAULT_RELEASE_MEMBERS
    packages_path = args.country_packages or DEFAULT_COUNTRY_PACKAGES
    return members_path, packages_path


def verify_source_against_release(path: str, rel: str, members: dict) -> dict:
    size = os.path.getsize(path)
    digest = sha256_file(path)
    entry = members.get(rel)
    if entry is None:
        # Missing matching member is never bypassed.
        raise CorrectionError(f"release-members table has no entry for {rel}")
    exp_size = int(entry["bytes"])
    exp_sha = entry["sha256"].strip().lower()
    if exp_size != size:
        raise CorrectionError(
            f"source bytes mismatch for {rel}: got {size}, expected {exp_size}")
    if exp_sha != digest:
        raise CorrectionError(
            f"source sha256 mismatch for {rel}: got {digest}, expected {exp_sha}")
    return {"bytes": size, "sha256": digest, "verified": True,
            "expected_sha256": exp_sha}


def load_zip_metadata(packages_path: str, iso3: str) -> dict:
    if not os.path.isfile(packages_path):
        raise CorrectionError(f"country-packages table not found: {packages_path}")
    with open(packages_path, encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            if (row.get("iso3") or "").strip() == iso3:
                return {
                    "zip_bytes": int(row["zip_bytes"]),
                    "zip_sha256": row["zip_sha256"].strip().lower(),
                }
    raise CorrectionError(f"country-packages table has no entry for {iso3}")


def load_country_evidence(country_path: str, members: dict,
                          packages_path: str) -> dict:
    """Load PRI country adm1 rows with strict size/hash checks before reading."""
    if not os.path.isfile(country_path):
        raise FileNotFoundError(country_path)
    entry = members.get(COUNTRY_MANIFEST_REL)
    if entry is None:
        raise CorrectionError(
            f"release-members table has no entry for {COUNTRY_MANIFEST_REL}")
    exp_member_bytes = int(entry["bytes"])
    exp_member_sha = entry["sha256"].strip().lower()

    lower = country_path.lower()
    if lower.endswith(".zip"):
        meta = load_zip_metadata(packages_path, TARGET_ISO3)
        actual_size = os.path.getsize(country_path)
        if actual_size != meta["zip_bytes"]:
            raise CorrectionError(
                f"PRI.zip bytes mismatch: got {actual_size}, expected {meta['zip_bytes']}")
        zip_sha = sha256_file(country_path)
        if zip_sha != meta["zip_sha256"]:
            raise CorrectionError(
                f"PRI.zip sha256 mismatch: got {zip_sha}, expected {meta['zip_sha256']}")
        with zipfile.ZipFile(country_path) as zf:
            try:
                info = zf.getinfo(COUNTRY_MEMBER)
            except KeyError:
                raise CorrectionError(f"PRI.zip has no member {COUNTRY_MEMBER}")
            if info.file_size != exp_member_bytes:
                raise CorrectionError(
                    f"PRI.zip member declared size {info.file_size} != expected {exp_member_bytes}")
            # Bounded read: never trust the archive metadata alone.
            with zf.open(info) as mf:
                data = mf.read(exp_member_bytes + 1)
        if len(data) != exp_member_bytes:
            raise CorrectionError(
                f"PRI.zip member bytes {len(data)} != expected {exp_member_bytes}")
        member_sha = hashlib.sha256(data).hexdigest()
        if member_sha != exp_member_sha:
            raise CorrectionError(
                f"PRI.zip member sha256 mismatch: got {member_sha}, expected {exp_member_sha}")
        table = pq.read_table(pa.BufferReader(data))
        package_info = {
            "path": os.path.basename(country_path),
            "zip_sha256": zip_sha,
            "zip_bytes": actual_size,
            "member": COUNTRY_MEMBER,
            "member_sha256": member_sha,
            "member_bytes": len(data),
        }
    else:
        actual_size = os.path.getsize(country_path)
        if actual_size != exp_member_bytes:
            raise CorrectionError(
                f"PRI country parquet bytes mismatch: got {actual_size}, expected {exp_member_bytes}")
        digest = sha256_file(country_path)
        if digest != exp_member_sha:
            raise CorrectionError(
                f"PRI country parquet sha256 mismatch: got {digest}, expected {exp_member_sha}")
        table = pq.read_table(country_path)
        package_info = {
            "path": os.path.basename(country_path),
            "member_sha256": digest,
            "member_bytes": actual_size,
        }

    rows = table.to_pylist()
    if len(rows) != 15:
        raise CorrectionError(f"expected 15 PRI country rows, got {len(rows)}")
    evidence = {}
    for row in rows:
        year = int(row["snapshot_year"])
        if row.get("unit_id") != TARGET_UNIT_ID or row.get("iso3") != TARGET_ISO3:
            raise CorrectionError("country package contains a non-target row")
        if row.get("src_vintage") != str(year):
            raise CorrectionError(f"country package src_vintage mismatch at {year}")
        geom = row["geometry"]
        evidence[year] = {
            "snapshot_year": year,
            "src_vintage": str(row["src_vintage"]),
            "src_id": row.get("src_id"),
            "geom_sha256": hashlib.sha256(geom).hexdigest(),
            "geom_bytes": len(geom),
            "area_km2": row.get("area_km2"),
        }
    if sorted(evidence) != list(range(2011, 2026)):
        raise CorrectionError("country package does not cover exactly 2011..2025")
    package_info["geom_sha256_by_year"] = {
        str(y): evidence[y]["geom_sha256"] for y in sorted(evidence)}
    return {"rows": evidence, "info": package_info}


def input_paths_for(args) -> dict:
    paths = {}
    if args.source_root:
        root = norm(args.source_root)
        for year in args.years:
            paths[int(year)] = os.path.join(
                root, "global", str(year), f"gtamap_adm1_{year}.geoparquet")
    for item in args.input or []:
        if "=" not in item:
            raise CorrectionError(f"--input expects YEAR=PATH, got {item!r}")
        y, p = item.split("=", 1)
        paths[int(y)] = norm(p)
    for year in args.years:
        if int(year) not in paths:
            raise CorrectionError(f"no input path supplied for anchor {year}")
    return paths


def inspect_source(path: str, year: int, evidence: dict) -> dict:
    """Validate the exact known defect signature without reading geometry bytes."""
    if not os.path.isfile(path):
        raise FileNotFoundError(path)
    pf = pq.ParquetFile(path)
    cols = ["unit_id", "iso3", "snapshot_year", "src_vintage", "src_id",
            "geom_year", "geom_origin", "shape_id", "vintage_year", "name"]
    have = set(pf.schema_arrow.names)
    missing = [c for c in cols if c not in have]
    if missing:
        raise CorrectionError(f"{path} is missing expected columns: {missing}")
    table = pf.read(columns=cols)
    d = table.to_pydict()
    n = len(d["unit_id"])
    targets = []
    for i in range(n):
        if d["unit_id"][i] == TARGET_UNIT_ID and d["iso3"][i] == TARGET_ISO3:
            targets.append(i)
    if len(targets) != 15:
        raise CorrectionError(
            f"{os.path.basename(path)}: expected 15 target PRI rows, found {len(targets)}; "
            "this is not the known defect signature; refusing to fabricate a patch")
    if any(d["snapshot_year"][i] != str(year) for i in targets):
        raise CorrectionError(
            f"{os.path.basename(path)}: target rows have unexpected snapshot_year; "
            "refusing to fabricate a patch")
    vintages = sorted(d["src_vintage"][i] for i in targets)
    if vintages != EXPECTED_SRC_VINTAGES:
        raise CorrectionError(
            f"{os.path.basename(path)}: target src_vintage set is {vintages}, "
            "expected 2011..2025")
    for i in targets:
        expected_id = TARGET_SRC_PREFIX + d["src_vintage"][i]
        if d["src_id"][i] != expected_id:
            raise CorrectionError(
                f"{os.path.basename(path)}: src_id {d['src_id'][i]!r} != {expected_id!r}")
    ev = evidence["rows"]
    for i in targets:
        y = int(d["src_vintage"][i])
        if d["src_id"][i] != ev[y]["src_id"]:
            raise CorrectionError("country evidence src_id mismatch")
    selected = None
    if year in (2020, 2025):
        if vintages.count(str(year)) != 1:
            raise CorrectionError(f"expected exactly one {year} source row")
        selected = {
            "src_vintage": str(year),
            "src_id": d["src_id"][targets[vintages.index(str(year))]],
            "geom_origin": d["geom_origin"][targets[vintages.index(str(year))]],
            "snapshot_year": d["snapshot_year"][targets[vintages.index(str(year))]],
        }
    # The overlapping USA Puerto Rico row is a different entity and must remain untouched.
    overlap_rows = [
        i for i in range(n)
        if d["unit_id"][i] == OVERLAP_UNIT_ID and d["iso3"][i] == OVERLAP_ISO3
    ]
    return {
        "path": path,
        "year": year,
        "rows": n,
        "target_indices": targets,
        "target_vintages": vintages,
        "selected_row": selected,
        "overlap_rows": len(overlap_rows),
        "schema": pf.schema_arrow,
        "kv_metadata": dict(pf.metadata.metadata or {}),
        "num_row_groups": pf.metadata.num_row_groups,
    }


def process_file(info: dict, output_path: str, evidence: dict,
                 batch_size: int) -> dict:
    """Stream input to a new parquet file applying the deterministic patch."""
    src = info["path"]
    year = info["year"]
    # memory_map keeps the large dictionary page file-backed instead of copying
    # the whole compressed chunk into the Arrow heap; use_threads=False avoids
    # parallel decode copies.  With batch_size=1 the dictionary still fits
    # comfortably below the 2 GiB single-process ceiling for all four anchors.
    pf = pq.ParquetFile(src, memory_map=True)
    schema = info["schema"]
    orig_rows = info["rows"]
    target_count = len(info["target_indices"])

    out_dir = os.path.dirname(output_path)
    os.makedirs(out_dir, exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(dir=out_dir, prefix=".gtamap-part-", suffix=".tmp")
    os.close(fd)

    kept = 0
    removed = 0
    seen_target = 0
    batch_no = 0
    kept_geom_hashes = []
    removed_geom_hashes = []
    try:
        with pq.ParquetWriter(tmp_path, schema, compression="ZSTD",
                              version="2.6") as writer:
            for batch in pf.iter_batches(batch_size=batch_size, use_threads=False):
                batch_no += 1
                if batch.schema != schema:
                    batch = pa.RecordBatch.from_arrays(
                        [batch.column(i) for i in range(batch.num_columns)], schema=schema)
                unit = batch.column(batch.schema.get_field_index("unit_id"))
                iso = batch.column(batch.schema.get_field_index("iso3"))
                tmask = pc.fill_null(
                    pc.and_(pc.equal(unit, pa.scalar(TARGET_UNIT_ID)),
                            pc.equal(iso, pa.scalar(TARGET_ISO3))),
                    False)
                if not pc.any(tmask).as_py():
                    writer.write_batch(batch)
                    if batch_no % 16 == 0:
                        _trim_working_set()
                    if batch_no % 128 == 0:
                        gc.collect()
                        pa.default_memory_pool().release_unused()
                    continue

                geom_col = batch.column(batch.schema.get_field_index("geometry"))
                vintage_col = batch.column(batch.schema.get_field_index("src_vintage"))
                srcid_col = batch.column(batch.schema.get_field_index("src_id"))
                snap_col = batch.column(batch.schema.get_field_index("snapshot_year"))
                tmask_py = tmask.to_pylist()

                keep_flags = [True] * batch.num_rows
                for i in range(batch.num_rows):
                    if not tmask_py[i]:
                        continue
                    seen_target += 1
                    v = vintage_col[i].as_py()
                    sid = srcid_col[i].as_py()
                    snap = snap_col[i].as_py()
                    if snap != str(year):
                        raise CorrectionError(f"unexpected snapshot_year {snap!r} in {src}")
                    if sid != TARGET_SRC_PREFIX + str(v):
                        raise CorrectionError(f"unexpected src_id {sid!r} in {src}")
                    gbytes = geom_col[i].as_py()
                    gsha = hashlib.sha256(gbytes).hexdigest()
                    ev = evidence["rows"].get(int(v))
                    if ev is None or ev["geom_sha256"] != gsha or ev["geom_bytes"] != len(gbytes):
                        raise CorrectionError(
                            f"geometry of row src_vintage={v} does not match PRI country evidence")
                    keep = (year in (2020, 2025) and v == str(year))
                    if keep:
                        keep_flags[i] = True
                        kept += 1
                        kept_geom_hashes.append(gsha)
                    else:
                        keep_flags[i] = False
                        removed += 1
                        removed_geom_hashes.append(gsha)

                if all(keep_flags):
                    writer.write_batch(batch)
                else:
                    filtered = batch.filter(pa.array(keep_flags, type=pa.bool_()))
                    if filtered.num_rows:
                        writer.write_batch(filtered)
                if batch_no % 16 == 0:
                    _trim_working_set()
                if batch_no % 128 == 0:
                    gc.collect()
                    pa.default_memory_pool().release_unused()
        if seen_target != target_count:
            raise CorrectionError(
                f"target row count changed during streaming: saw {seen_target}, expected {target_count}")
        expected_kept = 1 if year in (2020, 2025) else 0
        if kept != expected_kept:
            raise CorrectionError(
                f"{os.path.basename(src)}: kept {kept} rows, expected {expected_kept}")
        if kept + removed != target_count:
            raise CorrectionError("kept + removed != target count")
        os.replace(tmp_path, output_path)
        tmp_path = None
    finally:
        if tmp_path and os.path.exists(tmp_path):
            os.remove(tmp_path)

    out_pf = pq.ParquetFile(output_path)
    out_kv = dict(out_pf.metadata.metadata or {})
    if out_kv != info["kv_metadata"]:
        raise CorrectionError("output parquet key-value metadata differs from source")
    if out_pf.schema_arrow != schema:
        raise CorrectionError("output Arrow schema differs from source")
    if out_pf.metadata.num_rows != orig_rows - removed:
        raise CorrectionError("output row count mismatch")
    return {
        "kept_rows": kept,
        "removed_rows": removed,
        "output_rows": out_pf.metadata.num_rows,
        "kept_geometry_sha256": kept_geom_hashes,
        "removed_geometry_sha256": removed_geom_hashes,
        "output_bytes": os.path.getsize(output_path),
        "output_sha256": sha256_file(output_path),
    }


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        description="Apply the verified v1.1 global ADM1 PRI duplication erratum "
                    "(same-UID time correction only: kept rows 0/0/1/1).")
    p.add_argument("--source-root", help="staging-like root with global/<year>/ files")
    p.add_argument("--input", action="append", metavar="YEAR=PATH",
                   help="explicit input file (repeatable; alternative to --source-root)")
    p.add_argument("--output-root", help="fresh output root (required unless --dry-run)")
    p.add_argument("--release-members", "--manifest", dest="release_members",
                   help="public release-members/manifest CSV "
                        "(default: open-data/v1.1-release-members.csv)")
    p.add_argument("--country-packages", dest="country_packages",
                   help="public country-packages CSV for PRI.zip size/SHA "
                        "(default: open-data/v1.1-country-packages.csv)")
    p.add_argument("--country-zip", help="PRI.zip country package (verified evidence)")
    p.add_argument("--country-parquet", help="extracted PRI_adm1_timeseries.parquet")
    p.add_argument("--years", nargs="+", type=int, default=list(DEFAULT_YEARS))
    p.add_argument("--dry-run", action="store_true",
                   help="validate and print plan only; write nothing")
    p.add_argument("--force", action="store_true",
                   help="allow replacing existing output files (never input)")
    p.add_argument("--batch-size", type=int, default=1,
                   help="rows per streaming batch (default 1 for low memory)")
    p.add_argument("--report", help="optional JSON report path")
    return p


def main(argv=None) -> int:
    args = build_parser().parse_args(argv)
    try:
        if not args.source_root and not args.input:
            raise CorrectionError("provide --source-root or at least one --input YEAR=PATH")
        if args.country_zip and args.country_parquet:
            raise CorrectionError("provide only one of --country-zip/--country-parquet")
        if not args.dry_run:
            if not args.output_root:
                raise CorrectionError("--output-root is required unless --dry-run")
            if args.source_root and is_within(args.source_root, args.output_root):
                raise CorrectionError("refusing to write output inside the read-only source root")

        members_path, packages_path = resolve_verification_paths(args)
        members = load_csv_table(members_path)
        country_path = args.country_zip or args.country_parquet
        if not country_path:
            raise CorrectionError(
                "PRI country evidence is required: pass --country-zip or --country-parquet")
        evidence = load_country_evidence(country_path, members, packages_path)

        paths = input_paths_for(args)
        infos = {}
        inputs_report = {}
        for year in args.years:
            src = paths[int(year)]
            out = None
            if args.output_root:
                out = os.path.join(norm(args.output_root), "global", str(year),
                                   f"gtamap_adm1_{year}.geoparquet")
                if same_path(src, out):
                    raise CorrectionError(f"refusing in-place rewrite of {src}")
            rel = f"global/{year}/gtamap_adm1_{year}.geoparquet"
            verify = verify_source_against_release(src, rel, members)
            info = inspect_source(src, int(year), evidence)
            info["verify"] = verify
            info["rel"] = rel
            infos[int(year)] = info
            inputs_report[int(year)] = {
                "rel_path": rel,
                "bytes": verify["bytes"],
                "sha256": verify["sha256"],
                "verified": verify["verified"],
                "input_rows": info["rows"],
                "target_rows": len(info["target_indices"]),
                "target_src_vintages": info["target_vintages"],
                "selected_row": info["selected_row"],
                "overlap_usa_puerto_rico_rows": info["overlap_rows"],
                "action": (
                    f"keep_{year}_drop_other_14" if year in (2020, 2025)
                    else "drop_all_15_explicit_missing"),
                "kept_expected": 1 if year in (2020, 2025) else 0,
            }

        report = {
            "correction": "v1.1-global-adm1-pri-duplicate",
            "target_unit_id": TARGET_UNIT_ID,
            "target_iso3": TARGET_ISO3,
            "kept_rows_by_year": {str(y): (1 if y in (2020, 2025) else 0)
                                  for y in args.years},
            "cross_iso_overlap_note": (
                "USA u_222853f1568c (iso3=USA, name=Puerto Rico) is a separate "
                "same-domain ADM1 entity; it is never modified here. PRI and USA "
                "Puerto Rico overlap spatially and must not be summed across ISO."),
            "dry_run": bool(args.dry_run),
            "verification_table": os.path.basename(members_path),
            "country_evidence": evidence["info"] if evidence else None,
            "years": inputs_report,
        }
        if args.dry_run:
            print(json.dumps(report, ensure_ascii=False, indent=2))
            return 0

        # Preflight outputs before creating anything; never overwrite same-source data.
        out_paths = {}
        for year, info in infos.items():
            out = os.path.join(norm(args.output_root), "global", str(year),
                               f"gtamap_adm1_{year}.geoparquet")
            if os.path.exists(out) and not args.force:
                raise CorrectionError(f"output already exists (use --force): {out}")
            if same_path(info["path"], out):
                raise CorrectionError("refusing in-place rewrite")
            out_paths[year] = out

        for year in args.years:
            info = infos[int(year)]
            out = out_paths[year]
            result = process_file(info, out, evidence, args.batch_size)
            report["years"][int(year)].update({
                "output_rel_path": f"global/{year}/gtamap_adm1_{year}.geoparquet",
                "output_bytes": result["output_bytes"],
                "output_sha256": result["output_sha256"],
                "output_rows": result["output_rows"],
                "kept_rows": result["kept_rows"],
                "removed_rows": result["removed_rows"],
                "kept_geometry_sha256": result["kept_geometry_sha256"],
                "removed_geometry_sha256": result["removed_geometry_sha256"],
            })

        if args.report:
            report_path = norm(args.report)
            os.makedirs(os.path.dirname(report_path) or ".", exist_ok=True)
            tmp = report_path + ".tmp"
            with open(tmp, "w", encoding="utf-8", newline="\n") as fh:
                json.dump(report, fh, ensure_ascii=False, indent=2)
                fh.write("\n")
            os.replace(tmp, report_path)
        print(json.dumps(report, ensure_ascii=False, indent=2))
        return 0
    except (CorrectionError, FileNotFoundError, OSError, ValueError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    except Exception as exc:  # noqa: BLE001 - CLI boundary
        print(f"ERROR: unexpected failure: {exc}", file=sys.stderr)
        return 3


if __name__ == "__main__":
    raise SystemExit(main())
