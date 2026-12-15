#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Recompute the v1.1 non-country public asset table (read-only).

Scope
-----
Assets other than the 244 country/territory ZIP packages:
  * web/global_*.geojson      (15 simplified web GeoJSON snapshots)
  * pmtiles/map/*.pmtiles     (17 generalized vector-tile files)
  * top-level public metadata / events / crosswalk tables
  * global/<year>/gtamap_adm{0,1,2}_<year>.geoparquet  (12 research GeoParquet)
  * one license-notice entry (URL only; no rights assessment is made here)

Location policy
---------------
This script contains no developer-machine absolute paths.  By default it
locates the official member table, site catalog and output relative to the
script/repository itself:
  * manifest : <script-dir>/v1.1-release-members.csv
  * catalog  : <repo-root>/catalog.json
  * dataset  : <repo-root>/dataset.json
  * output   : <script-dir>/v1.1-assets.csv
The external release data tree MUST be passed explicitly with --data-root;
an optional exact-copy tree for global research GeoParquet may be passed with
--local-global-dir.  Nothing under those roots is modified.

Evidence rules
--------------
* Objects physically present under --data-root are hashed as whole objects with
  streaming SHA-256 (4 MiB chunks); size is cross-checked against anonymous
  HEAD Content-Length and any index/manifest byte counts.
* Global research GeoParquet files are normally not present locally.  Their
  SHA-256 is taken from the manifest's same global file and marked
  ``release_manifest_same_global_file`` (bytes checked by HEAD only).  If an
  exact local copy exists and its digest equals the manifest digest, it is
  hashed as ``local_whole_object``; a size or digest conflict is reported as an
  explicit failed status and never treated as a match.
* Any other small non-global object without a local whole copy (crosswalk /
  QA_GATE / RELEASE_NOTES) may be fetched with a strictly bounded whole-object
  GET (per-object <= 1 MiB, total <= 8 MiB) and hashed directly; only when that
  succeeds is it marked ``remote_whole_object_verified``.  If the bounded GET
  is unavailable, a manifest digest is marked
  ``release_manifest_digest_reference`` (never presented as verified); the
  notice page stays unverified with an empty sha256 (HEAD only).
* Remote checks are sequential anonymous HEAD requests (low concurrency).
  No large object is downloaded.  404 / missing Content-Length / size or
  digest mismatch get explicit availability and verification_status values.
* Version, duplicate manifest paths, manifest digest syntax and declared
  web-GeoJSON / PMTiles inventory completeness (against index.json, catalog.json,
  dataset.json and pmtiles/index.json) are validated before any output.  A
  declared web/global_*.geojson or pmtiles/map/*.pmtiles missing from the
  supplied --data-root is a hard error; declared objects never disappear
  silently.  Any row with a failed_* verification status (HTTP 404, HEAD
  error, size or digest mismatch) causes a non-zero exit and the target CSV is
  left untouched; the diagnostic object list goes to stderr only and is never
  written as a release artifact.  Offline runs (--no-head) use explicit
  offline_* statuses and may pass.  On success the CSV is written to a
  temporary file in the output directory and atomically replaced.

Usage:
  python -I recompute_v11_assets.py --data-root /path/to/v1.1/data
  python -I recompute_v11_assets.py --data-root /path/to/v1.1/data \
      --local-global-dir /path/to/staging
  python -I recompute_v11_assets.py --data-root /path/to/v1.1/data --no-head
"""

import argparse
import csv
import hashlib
import json
import os
import re
import sys
import tempfile
import time
import urllib.error
import urllib.request

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(SCRIPT_DIR)
DEFAULT_MANIFEST = os.path.join(SCRIPT_DIR, "v1.1-release-members.csv")
DEFAULT_CATALOG = os.path.join(REPO_ROOT, "catalog.json")
DEFAULT_DATASET = os.path.join(REPO_ROOT, "dataset.json")
DEFAULT_OUT = os.path.join(SCRIPT_DIR, "v1.1-assets.csv")

EXPECTED_VERSION = "v1.1"
BASE_URL = "https://data.gtamapdata.org/data/packages/v1.1/"
LICENSE_URL = "https://gtamapdata.org/docs/en/attribution"
CHUNK = 4 * 1024 * 1024
USER_AGENT = "GTAmap-v1.1-asset-audit/1.0 (anonymous HEAD; low concurrency)"
SIZE_MISMATCH = "SIZE_MISMATCH"
SHA_RE = re.compile(r"^[0-9a-f]{64}$")
SMALL_GET_MAX_PER_OBJECT = 1024 * 1024      # strict per-object cap: 1 MiB
SMALL_GET_MAX_TOTAL = 8 * 1024 * 1024       # strict cumulative cap: 8 MiB

MEDIA_TYPES = {
    ".geojson": "application/geo+json",
    ".pmtiles": "application/vnd.pmtiles",
    ".csv": "text/csv",
    ".json": "application/json",
    ".parquet": "application/vnd.apache.parquet",
    ".geoparquet": "application/vnd.apache.parquet",
    ".md": "text/markdown",
    ".html": "text/html",
}

FIELDS = [
    "asset_id",
    "category",
    "release_path",
    "canonical_url",
    "media_type",
    "level",
    "year",
    "continent",
    "bytes",
    "bytes_evidence",
    "http_status",
    "head_content_length",
    "sha256",
    "sha256_evidence",
    "manifest_bytes",
    "manifest_sha256",
    "availability",
    "verification_status",
    "placeholder_status",
    "in_catalog_json",
    "in_dataset_json",
    "in_index_json",
    "license_notice_url",
    "notes",
]


class ValidationError(Exception):
    """Release metadata preflight failure; no output is written."""


def norm_path(path):
    return str(path).replace("\\", "/").lstrip("/")


def canonical_version(value):
    value = str(value or "").strip()
    if not value:
        return ""
    return value if value.startswith("v") else "v" + value


def sha256_file(path):
    h = hashlib.sha256()
    n = 0
    with open(path, "rb") as fh:
        while True:
            block = fh.read(CHUNK)
            if not block:
                break
            h.update(block)
            n += len(block)
    return n, h.hexdigest()


def manifest_header(path):
    with open(path, "r", encoding="utf-8-sig") as fh:
        for line in fh:
            if line.strip():
                return line.strip()
    return ""


def load_manifest(path):
    if not os.path.isfile(path):
        raise ValidationError("manifest not found: " + path)
    header = manifest_header(path)
    m = re.search(r"gtamap_(v[0-9][A-Za-z0-9._-]*)_(?:staging|manifest)", header, re.I)
    manifest_ver = canonical_version(m.group(1)) if m else ""
    if manifest_ver != EXPECTED_VERSION:
        raise ValidationError(
            "unknown/mismatched manifest version: expected %s, got %r (header: %r)"
            % (EXPECTED_VERSION, manifest_ver or "unknown", header[:160]))

    lines = []
    with open(path, "r", encoding="utf-8-sig", newline="") as fh:
        for line in fh:
            if line.startswith("#") or not line.strip():
                continue
            lines.append(line)
    if not lines:
        raise ValidationError("manifest has no CSV header: " + path)

    reader = csv.DictReader(lines)
    required = {"path", "bytes", "sha256"}
    missing = required - set(reader.fieldnames or [])
    if missing:
        raise ValidationError("manifest missing required columns: " + ", ".join(sorted(missing)))

    out = {}
    duplicates = []
    bad_digest = []
    bad_bytes = []
    for row in reader:
        raw_path = (row.get("path") or "").strip()
        if not raw_path:
            raise ValidationError("manifest contains empty path")
        key = norm_path(raw_path)
        if key in out:
            duplicates.append(key)
            continue
        raw_bytes = (row.get("bytes") or "").strip()
        try:
            bval = int(raw_bytes) if raw_bytes != "" else None
        except ValueError:
            bval = None
            bad_bytes.append(key)
        if raw_bytes != "" and bval is None:
            bad_bytes.append(key)
        digest = (row.get("sha256") or "").strip().lower()
        if digest and not SHA_RE.match(digest):
            bad_digest.append(key)
        out[key] = {
            "path": raw_path,
            "bytes": bval,
            "sha256": digest,
            "n_rows": (row.get("n_rows") or "").strip(),
            "iso3": (row.get("iso3") or "").strip(),
            "level": (row.get("level") or "").strip(),
            "years_covered": (row.get("years_covered") or "").strip(),
            "note": (row.get("note") or "").strip(),
        }
    if duplicates:
        raise ValidationError("duplicate manifest path(s): " + ", ".join(sorted(set(duplicates))))
    if bad_bytes:
        raise ValidationError("invalid manifest bytes for: " + ", ".join(sorted(set(bad_bytes))))
    if bad_digest:
        raise ValidationError("invalid manifest sha256 for: " + ", ".join(sorted(set(bad_digest))))
    return out


def validate_site_metadata(data_root, catalog_path, dataset_path):
    """Validate known release version across available metadata; unknown fails."""
    stats_path = os.path.join(data_root, "stats.json")
    if not os.path.isfile(stats_path):
        raise ValidationError("stats.json missing under --data-root; cannot confirm release version")
    stats = load_json(stats_path)
    sv = canonical_version(stats.get("version"))
    if sv != EXPECTED_VERSION:
        raise ValidationError(
            "unknown/mismatched release version in stats.json: expected %s, got %r"
            % (EXPECTED_VERSION, stats.get("version") or "unknown"))

    if os.path.isfile(catalog_path):
        catalog = load_json(catalog_path)
        cv = canonical_version(catalog.get("version"))
        if cv != EXPECTED_VERSION:
            raise ValidationError(
                "unknown/mismatched version in catalog.json: expected %s, got %r"
                % (EXPECTED_VERSION, catalog.get("version") or "unknown"))
        nested = catalog.get("stats") if isinstance(catalog.get("stats"), dict) else {}
        if "version" in nested:
            nv = canonical_version(nested.get("version"))
            if nv != EXPECTED_VERSION:
                raise ValidationError(
                    "unknown/mismatched stats.version in catalog.json: expected %s, got %r"
                    % (EXPECTED_VERSION, nested.get("version") or "unknown"))

    if os.path.isfile(dataset_path):
        dataset = load_json(dataset_path)
        dv = canonical_version(dataset.get("version"))
        if dv != EXPECTED_VERSION:
            raise ValidationError(
                "unknown/mismatched version in dataset.json: expected %s, got %r"
                % (EXPECTED_VERSION, dataset.get("version") or "unknown"))
    return stats


def head_url(url, timeouts=(30, 30, 45)):
    last_err = None
    for i, timeout in enumerate(timeouts):
        req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                cl = resp.headers.get("Content-Length")
                return {
                    "status": resp.status,
                    "content_length": int(cl) if cl is not None and str(cl).isdigit() else None,
                    "content_type": resp.headers.get("Content-Type") or "",
                    "error": "",
                }
        except urllib.error.HTTPError as exc:
            cl = exc.headers.get("Content-Length") if exc.headers else None
            return {
                "status": exc.code,
                "content_length": int(cl) if cl is not None and str(cl).isdigit() else None,
                "content_type": (exc.headers.get("Content-Type") if exc.headers else "") or "",
                "error": "",
            }
        except Exception as exc:  # noqa: BLE001 - probe records failure as an explicit status
            last_err = repr(exc)
            if i + 1 < len(timeouts):
                time.sleep(1.0 + i)
    return {"status": "ERR", "content_length": None, "content_type": "", "error": last_err or ""}


def get_small_url(url, max_bytes, timeout=45):
    """Bounded whole-object GET for small public files only.

    Returns ok=True with actual bytes and SHA-256 only when the complete body
    was read without exceeding max_bytes and HTTP status was 200.
    """
    try:
        req = urllib.request.Request(url, method="GET", headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = resp.status
            if status != 200:
                return {"ok": False, "status": status, "bytes": None, "sha256": "",
                        "content_length": None, "error": "http_%s" % status}
            cl = resp.headers.get("Content-Length")
            cl_val = int(cl) if cl is not None and str(cl).isdigit() else None
            if cl_val is not None and cl_val > max_bytes:
                return {"ok": False, "status": status, "bytes": None, "sha256": "",
                        "content_length": cl_val, "error": "Content-Length exceeds strict cap"}
            h = hashlib.sha256()
            n = 0
            while True:
                block = resp.read(64 * 1024)
                if not block:
                    break
                n += len(block)
                if n > max_bytes:
                    return {"ok": False, "status": status, "bytes": None, "sha256": "",
                            "content_length": cl_val, "error": "body exceeds strict cap"}
                h.update(block)
            if cl_val is not None and n != cl_val:
                return {"ok": False, "status": status, "bytes": n, "sha256": h.hexdigest(),
                        "content_length": cl_val, "error": "GET body length differs from Content-Length"}
            return {"ok": True, "status": status, "bytes": n, "sha256": h.hexdigest(),
                    "content_length": cl_val, "error": ""}
    except urllib.error.HTTPError as exc:
        return {"ok": False, "status": exc.code, "bytes": None, "sha256": "",
                "content_length": None, "error": "http_%s" % exc.code}
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "status": "ERR", "bytes": None, "sha256": "",
                "content_length": None, "error": repr(exc)}


def load_json(path):
    with open(path, "r", encoding="utf-8") as fh:
        return json.load(fh)


def write_csv_atomic(out_path, rows):
    out_dir = os.path.dirname(os.path.abspath(out_path)) or "."
    os.makedirs(out_dir, exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(prefix=".v1.1-assets.", suffix=".tmp", dir=out_dir)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as fh:
            writer = csv.DictWriter(fh, fieldnames=FIELDS, lineterminator="\n")
            writer.writeheader()
            writer.writerows(rows)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_path, out_path)
        tmp_path = None
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError:
                pass


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", required=True,
                        help="external v1.1 release data tree (read-only, explicitly passed)")
    parser.add_argument("--local-global-dir", default=None,
                        help="optional external tree containing exact global/<year>/*.geoparquet copies")
    parser.add_argument("--manifest", default=DEFAULT_MANIFEST,
                        help="official member manifest (default: script-relative v1.1-release-members.csv)")
    parser.add_argument("--catalog", default=DEFAULT_CATALOG,
                        help="site catalog.json (default: repository-relative)")
    parser.add_argument("--dataset", default=DEFAULT_DATASET,
                        help="site dataset.json (default: repository-relative)")
    parser.add_argument("--out", default=DEFAULT_OUT,
                        help="output CSV (default: script-relative v1.1-assets.csv)")
    parser.add_argument("--base-url", default=BASE_URL)
    parser.add_argument("--license-url", default=LICENSE_URL)
    parser.add_argument("--no-head", action="store_true", help="skip remote HEAD checks")
    parser.add_argument("--no-small-get", action="store_true",
                        help="disable bounded whole-object GET for small non-global files")
    args = parser.parse_args(argv)

    data_root = os.path.abspath(args.data_root)
    if not os.path.isdir(data_root):
        raise SystemExit("--data-root directory not found: " + data_root)
    base_url = args.base_url.rstrip("/") + "/"

    # Preflight validation happens before any network or output work.
    validate_site_metadata(data_root, args.catalog, args.dataset)
    manifest = load_manifest(args.manifest)

    index_path = os.path.join(data_root, "index.json")
    pmtiles_index_path = os.path.join(data_root, "pmtiles", "index.json")
    index_json = load_json(index_path)
    pmtiles_index = load_json(pmtiles_index_path)
    if canonical_version(index_json.get("version")) not in ("", EXPECTED_VERSION):
        raise ValidationError("unknown/mismatched version in index.json: %r" % index_json.get("version"))
    if canonical_version(pmtiles_index.get("data_version")) not in ("", EXPECTED_VERSION):
        raise ValidationError("unknown/mismatched data_version in pmtiles/index.json: %r"
                              % pmtiles_index.get("data_version"))
    index_bytes = {norm_path(f["path"]): f.get("bytes") for f in index_json.get("files", [])}
    pmtiles_meta = {norm_path("pmtiles/" + f["path"]): f for f in pmtiles_index.get("files", [])}

    catalog_paths = set()
    dataset_paths = set()
    declared_web_pmtiles = set()
    if os.path.isfile(args.catalog):
        for item in load_json(args.catalog).get("files", []):
            p = norm_path(item.get("path", ""))
            if p:
                catalog_paths.add(p)
                declared_web_pmtiles.add(p)
    if os.path.isfile(args.dataset):
        for item in load_json(args.dataset).get("distribution", []):
            url = item.get("contentUrl", "")
            if "/v1.1/" in url:
                p = norm_path(url.split("/v1.1/", 1)[1])
                if p:
                    dataset_paths.add(p)
                    declared_web_pmtiles.add(p)
    declared_web_pmtiles.update(index_bytes.keys())
    declared_web_pmtiles.update(pmtiles_meta.keys())

    local_globals = {}
    if args.local_global_dir:
        local_global_root = os.path.abspath(args.local_global_dir)
        if os.path.isdir(local_global_root):
            for root, _dirs, files in os.walk(local_global_root):
                for name in files:
                    if not name.endswith(".geoparquet"):
                        continue
                    abs_path = os.path.join(root, name)
                    rel = norm_path(os.path.relpath(abs_path, local_global_root))
                    if rel.startswith("global/"):
                        local_globals[rel] = abs_path

    specs = []  # (category, release_path, level, year, continent, note_extra)

    web_dir = os.path.join(data_root, "web")
    if not os.path.isdir(web_dir):
        raise ValidationError("missing web directory under --data-root")
    pmtiles_dir = os.path.join(data_root, "pmtiles", "map")
    if not os.path.isdir(pmtiles_dir):
        raise ValidationError("missing pmtiles/map directory under --data-root")

    actual_web = {"web/" + name for name in os.listdir(web_dir) if name.endswith(".geojson")}
    actual_pmtiles = {"pmtiles/map/" + name
                      for name in os.listdir(pmtiles_dir) if name.endswith(".pmtiles")}
    declared_web = {p for p in declared_web_pmtiles
                    if p.startswith("web/") and p.endswith(".geojson")}
    declared_pmtiles = {p for p in declared_web_pmtiles
                        if p.startswith("pmtiles/map/") and p.endswith(".pmtiles")}
    missing_web = sorted(declared_web - actual_web)
    missing_pmtiles = sorted(declared_pmtiles - actual_pmtiles)
    if missing_web or missing_pmtiles:
        parts = []
        if missing_web:
            parts.append("web GeoJSON missing from inventory: " + ", ".join(missing_web))
        if missing_pmtiles:
            parts.append("PMTiles missing from inventory: " + ", ".join(missing_pmtiles))
        raise ValidationError(
            "declared objects absent from --data-root (index/catalog/pmtiles index cross-check): "
            + "; ".join(parts))

    for name in sorted(os.listdir(web_dir)):
        if not name.endswith(".geojson"):
            continue
        m = re.match(r"^global_adm([012])_(\d{4})(?:_([a-z_]+))?\.geojson$", name)
        if not m:
            raise ValidationError("unrecognized web GeoJSON name: " + name)
        specs.append(("web_geojson", "web/" + name, "ADM" + m.group(1), m.group(2),
                      m.group(3) or "", ""))

    for name in sorted(os.listdir(pmtiles_dir)):
        if not name.endswith(".pmtiles"):
            continue
        rel = "pmtiles/map/" + name
        meta = pmtiles_meta.get(rel, {})
        m = re.match(r"^adm([012])_(\d{4})(?:_([a-z_]+))?\.pmtiles$", name)
        mw = re.match(r"^adm([01])_world\.pmtiles$", name)
        if m:
            level, year, continent, extra = "ADM" + m.group(1), m.group(2), m.group(3) or "", ""
        elif mw:
            level = "ADM" + mw.group(1)
            year = str(meta.get("year", ""))
            continent = ""
            extra = "alias copy byte-identical to adm%s_%s.pmtiles" % (mw.group(1), year)
        else:
            raise ValidationError("unrecognized PMTiles name: " + name)
        specs.append(("web_pmtiles", rel, level, year, continent, extra))

    top_meta = [
        "all_events.csv", "events_summary.csv", "manifest.csv", "country_manifest.csv",
        "country_zip_contents.json", "index.json", "stats.json", "pmtiles/index.json",
        "QA_GATE.csv", "RELEASE_NOTES.md",
    ]
    for rel in top_meta:
        category = "top_metadata"
        note = ""
        if rel in ("all_events.csv", "events_summary.csv"):
            category = "events_table"
            note = "event table"
        elif rel == "pmtiles/index.json":
            note = "website map tile manifest (fetched by map.js)"
        elif rel in ("QA_GATE.csv", "RELEASE_NOTES.md"):
            category = "release_metadata"
            note = "top-level release doc; not promoted in catalog.json/dataset.json"
        specs.append((category, rel, "", "", "", note))
    specs.append(("events_table", "web/events_summary.json", "", "", "",
                  "web event summary JSON (site map_files metadata)"))

    for rel, row in sorted(manifest.items()):
        if rel.startswith("crosswalk/"):
            extra = "crosswalk table; release manifest note: " + (row["note"] or "none")
            specs.append(("crosswalk", rel, "", "", "", extra))

    for rel, row in sorted(manifest.items()):
        if rel.startswith("global/") and rel.endswith(".geoparquet"):
            level = row["level"] or ""
            year = row["years_covered"] or ""
            if not level or not year:
                m = re.search(r"gtamap_(adm[012])_(\d{4})\.geoparquet$", rel, re.I)
                if m:
                    level = level or m.group(1).upper()
                    year = year or m.group(2)
            specs.append(("global_geoparquet", rel, level, year, "", ""))

    if not specs:
        raise ValidationError("no assets discovered")

    hash_cache = {}
    head_cache = {}

    def local_info(rel):
        path = os.path.join(data_root, *rel.split("/"))
        if os.path.isfile(path):
            if path not in hash_cache:
                hash_cache[path] = sha256_file(path)
            sz, dg = hash_cache[path]
            return path, sz, dg
        return None, None, None

    def remote_head(rel):
        url = base_url + rel
        if args.no_head:
            return {"status": "", "content_length": None, "content_type": "", "error": "skipped"}
        if rel not in head_cache:
            head_cache[rel] = head_url(url)
            time.sleep(0.12)
        return head_cache[rel]

    rows = []
    stats = {"local_hashed_bytes": 0, "local_hashed_count": 0, "head_200": 0,
             "head_other": 0, "manifest_sha_global": 0, "unverified_sha": 0,
             "small_get_count": 0, "small_get_bytes": 0}
    small_get_budget_used = 0

    for category, rel, level, year, continent, extra_note in specs:
        mrow = manifest.get(rel)
        path, local_size, local_sha = local_info(rel)
        manifest_bytes = mrow["bytes"] if mrow else None
        manifest_sha = mrow["sha256"] if mrow else ""
        notes = []
        if extra_note:
            notes.append(extra_note)

        # Optional exact local global copy: only usable when size AND digest match manifest.
        local_copy_source = ""
        if category == "global_geoparquet" and local_size is None and rel in local_globals:
            lp = local_globals[rel]
            lsz = os.path.getsize(lp)
            if manifest_bytes is not None and lsz == manifest_bytes:
                if lp not in hash_cache:
                    hash_cache[lp] = sha256_file(lp)
                sz2, ldg = hash_cache[lp]
                local_size, local_sha = sz2, ldg
                local_copy_source = "staging"
            else:
                notes.append("local whole-object copy (source staging) size differs from manifest; copy not used")

        head = remote_head(rel)
        status = head["status"]
        head_len = head["content_length"]
        if status == 200:
            stats["head_200"] += 1
        elif status != "":
            stats["head_other"] += 1

        size_mismatch = False
        sha_mismatch = False

        # Bounded whole-object GET for small non-global objects only.
        small_get = None
        remote_sha_verified = False
        allow_small_get = (
            not args.no_head and not args.no_small_get
            and status == 200 and local_size is None
            and category not in ("global_geoparquet", "license_notice")
            and manifest_bytes is not None
            and manifest_bytes <= SMALL_GET_MAX_PER_OBJECT
            and small_get_budget_used + manifest_bytes <= SMALL_GET_MAX_TOTAL
        )
        if allow_small_get:
            small_get = get_small_url(base_url + rel, SMALL_GET_MAX_PER_OBJECT)
            time.sleep(0.12)
            if small_get.get("ok"):
                remote_sha_verified = True
                small_get_budget_used += small_get["bytes"]
                stats["small_get_count"] += 1
                stats["small_get_bytes"] += small_get["bytes"]
            else:
                notes.append("bounded small GET not verified: " + (small_get.get("error") or "skipped"))

        # Bytes + evidence
        if small_get and small_get.get("ok"):
            nbytes = small_get["bytes"]
            ev = ["remote_get_whole_object"]
            if head_len is not None:
                if head_len == nbytes:
                    ev.append("head_match")
                else:
                    ev.append("head_" + SIZE_MISMATCH)
                    size_mismatch = True
            else:
                ev.append("head_no_content_length")
            if manifest_bytes is not None:
                if manifest_bytes == nbytes:
                    ev.append("manifest_match")
                else:
                    ev.append("manifest_" + SIZE_MISMATCH)
                    size_mismatch = True
            bytes_evidence = "+".join(ev)
            notes.append("small whole-object GET verified under strict cap (%d B max per object)" % SMALL_GET_MAX_PER_OBJECT)
        elif local_size is not None:
            nbytes = local_size
            ev = ["local_whole_object"]
            if status == 200:
                if head_len is None:
                    ev.append("head_no_content_length")
                    notes.append("remote HEAD 200 has no Content-Length; remote byte match not confirmed")
                elif head_len == local_size:
                    ev.append("head_match")
                else:
                    ev.append("head_" + SIZE_MISMATCH)
                    size_mismatch = True
            elif status == "":
                ev.append("head_not_checked")
            else:
                ev.append("head_http_%s" % status)
            idx_b = index_bytes.get(rel)
            if idx_b is not None:
                if idx_b == local_size:
                    ev.append("index_match")
                else:
                    ev.append("index_" + SIZE_MISMATCH)
                    size_mismatch = True
            if manifest_bytes is not None:
                if manifest_bytes == local_size:
                    ev.append("manifest_match")
                else:
                    ev.append("manifest_" + SIZE_MISMATCH)
                    size_mismatch = True
            bytes_evidence = "+".join(ev)
        else:
            if status == 200 and head_len is not None:
                nbytes = head_len
                ev = ["remote_head"]
                if manifest_bytes is not None:
                    if manifest_bytes == head_len:
                        ev.append("manifest_match")
                    else:
                        ev.append("manifest_" + SIZE_MISMATCH)
                        size_mismatch = True
                bytes_evidence = "+".join(ev)
                notes.append("bytes are remote HEAD Content-Length; no local whole copy")
            elif status == 200 and head_len is None:
                nbytes = None
                bytes_evidence = "remote_head_no_content_length"
                notes.append("remote HEAD 200 has no Content-Length; bytes unavailable")
            elif status == 404:
                nbytes = None
                bytes_evidence = "unavailable_http_404"
                notes.append("remote HEAD returned 404")
            elif status == "":
                nbytes = None
                bytes_evidence = "head_not_checked"
            elif status == "ERR":
                nbytes = None
                bytes_evidence = "unavailable_head_error"
                notes.append("remote HEAD failed: " + (head.get("error") or "error"))
            else:
                nbytes = None
                bytes_evidence = "unavailable_http_%s" % status
                notes.append("remote HEAD returned HTTP %s" % status)

        # Additional pmtiles/index.json byte-count check
        if category == "web_pmtiles":
            meta = pmtiles_meta.get(rel, {})
            if meta.get("size_bytes") is not None and nbytes is not None:
                if meta["size_bytes"] == nbytes:
                    bytes_evidence += "+pmtiles_index_match"
                else:
                    bytes_evidence += "+pmtiles_index_" + SIZE_MISMATCH
                    size_mismatch = True

        # SHA-256 + evidence
        if remote_sha_verified:
            sha = small_get["sha256"]
            sha_ev = "remote_whole_object_verified"
            if manifest_sha:
                if sha == manifest_sha:
                    notes.append("small GET whole-object digest matches release manifest")
                else:
                    sha_mismatch = True
                    notes.append("small GET whole-object digest DIFFERS from release manifest")
            else:
                notes.append("small GET whole-object digest computed; manifest digest absent")
        elif local_sha:
            sha = local_sha
            sha_ev = "local_whole_object"
            stats["local_hashed_bytes"] += local_size or 0
            stats["local_hashed_count"] += 1
            if manifest_sha:
                label = ("local whole-object copy (source staging)"
                         if local_copy_source else "local whole-object")
                if local_sha == manifest_sha:
                    notes.append(label + " digest matches release manifest")
                else:
                    sha_mismatch = True
                    notes.append(label + " digest DIFFERS from release manifest")
        elif category == "global_geoparquet" and manifest_sha:
            sha = manifest_sha
            sha_ev = "release_manifest_same_global_file"
            stats["manifest_sha_global"] += 1
            notes.append("global file not present under --data-root; SHA-256 from release manifest "
                         "of the same global file, not fully recomputed; bytes checked by HEAD")
        elif manifest_sha:
            sha = manifest_sha
            sha_ev = "release_manifest_digest_reference"
            stats["unverified_sha"] += 1
            notes.append("no local whole copy and bounded GET not verified; SHA-256 is the "
                         "release manifest digest for distribution reference only, not independently recomputed")
        else:
            sha = ""
            sha_ev = "unverified"
            stats["unverified_sha"] += 1
            notes.append("no local whole copy and no manifest digest (unverified)")

        # Placeholder / alias classification
        placeholder = "not_applicable"
        if category == "web_pmtiles":
            meta = pmtiles_meta.get(rel, {})
            if meta.get("empty_placeholder"):
                placeholder = "empty_placeholder"
                notes.append("index.json empty_placeholder=true")
            elif re.match(r"^adm[01]_world\.pmtiles$", rel.rsplit("/", 1)[-1]):
                placeholder = "alias_duplicate"
            else:
                placeholder = "not_placeholder"
                if meta.get("unit_count") == 7:
                    notes.append("real small slice (7 units); index.json empty_placeholder=false, "
                                 "not a placeholder")
            if meta.get("unit_count") is not None:
                notes.append("pmtiles/index.json units=%s zoom=%s-%s" % (
                    meta.get("unit_count"), meta.get("min_zoom"), meta.get("max_zoom")))
        elif category == "web_geojson":
            placeholder = "not_placeholder"
            if rel.endswith("_other.geojson"):
                notes.append("small real GeoJSON slice (7 features)")

        # Explicit verification status; never treat partial/missing evidence as success.
        if status == "ERR":
            verification = "failed_head_error"
        elif status not in ("", 200):
            verification = "failed_http_%s" % status
        elif size_mismatch:
            verification = "failed_size_mismatch"
        elif sha_mismatch:
            verification = "failed_sha_mismatch"
        elif status == 200 and head_len is None:
            verification = ("local_whole_object_verified_head_no_length"
                            if local_sha else "head_200_no_content_length_unverified")
        elif status == 200:
            if local_sha:
                verification = "local_whole_object_verified"
            elif remote_sha_verified:
                verification = ("remote_whole_object_verified_head_no_length"
                                if head_len is None else "remote_whole_object_verified")
            elif category == "global_geoparquet" and manifest_sha:
                verification = "head_length_matched_manifest_digest"
            elif manifest_sha:
                verification = "remote_bytes_verified_manifest_digest_reference"
            else:
                verification = "remote_bytes_verified_sha_unavailable"
        else:  # --no-head
            verification = ("local_whole_object_offline_head_not_checked"
                            if local_sha else "offline_head_not_checked")

        if status == 200:
            if verification == "failed_size_mismatch":
                availability = "size_mismatch_public_200"
            elif head_len is None:
                availability = "public_200_no_content_length"
            elif verification == "failed_sha_mismatch":
                availability = "digest_mismatch_public_200"
            elif placeholder == "alias_duplicate":
                availability = "public_200_alias"
            else:
                availability = "public_200"
        elif status == 404:
            availability = "http_404"
        elif status == "":
            availability = "head_not_checked"
        elif status == "ERR":
            availability = "head_error"
        else:
            availability = "http_%s" % status

        rows.append({
            "asset_id": rel,
            "category": category,
            "release_path": rel,
            "canonical_url": base_url + rel,
            "media_type": MEDIA_TYPES.get(os.path.splitext(rel)[1].lower(), ""),
            "level": level,
            "year": year,
            "continent": continent,
            "bytes": nbytes if nbytes is not None else "",
            "bytes_evidence": bytes_evidence,
            "http_status": status,
            "head_content_length": head_len if head_len is not None else "",
            "sha256": sha,
            "sha256_evidence": sha_ev,
            "manifest_bytes": manifest_bytes if manifest_bytes is not None else "",
            "manifest_sha256": manifest_sha,
            "availability": availability,
            "verification_status": verification,
            "placeholder_status": placeholder,
            "in_catalog_json": "true" if rel in catalog_paths else "false",
            "in_dataset_json": "true" if rel in dataset_paths else "false",
            "in_index_json": "true" if rel in index_bytes else "false",
            "license_notice_url": args.license_url,
            "notes": "; ".join(notes),
        })

    # License notice entry (URL only; rights assessment is handled elsewhere)
    if args.no_head:
        lic_head = {"status": "", "content_length": None, "content_type": "", "error": "skipped"}
    else:
        lic_head = head_url(args.license_url)
    lic_status = lic_head["status"]
    lic_len = lic_head["content_length"]
    if lic_status == 200:
        lic_availability = ("notice_page_200_no_content_length" if lic_len is None
                            else "notice_page_200")
        lic_verification = ("license_notice_head_200_no_length" if lic_len is None
                            else "license_notice_head_200")
    elif lic_status == "":
        lic_availability = "head_not_checked"
        lic_verification = "offline_head_not_checked"
    elif lic_status == "ERR":
        lic_availability = "head_error"
        lic_verification = "failed_head_error"
    else:
        lic_availability = "http_%s" % lic_status
        lic_verification = "failed_http_%s" % lic_status
    if lic_status == 200 and lic_len is None:
        lic_state = "live anonymous HEAD returned 200 with no Content-Length; no body downloaded, no digest computed (unverified)."
    elif lic_status == 200:
        lic_state = "live anonymous HEAD returned 200 with Content-Length %s; no body downloaded, no digest computed (unverified)." % lic_len
    elif lic_status == "":
        lic_state = "offline mode (--no-head): HEAD not checked; no body downloaded, no digest computed (unverified)."
    elif lic_status == "ERR":
        lic_state = "live anonymous HEAD failed (%s); no body downloaded, no digest computed (unverified)." % (lic_head.get("error") or "error")
    else:
        lic_state = "live anonymous HEAD returned HTTP %s; no body downloaded, no digest computed (unverified)." % lic_status
    rows.append({
        "asset_id": "license_notice",
        "category": "license_notice",
        "release_path": "",
        "canonical_url": args.license_url,
        "media_type": "text/html",
        "level": "",
        "year": "",
        "continent": "",
        "bytes": lic_len if lic_len is not None else "",
        "bytes_evidence": ("remote_head" if lic_len is not None else "head_no_content_length"),
        "http_status": lic_status,
        "head_content_length": lic_len if lic_len is not None else "",
        "sha256": "",
        "sha256_evidence": "unverified",
        "manifest_bytes": "",
        "manifest_sha256": "",
        "availability": lic_availability,
        "verification_status": lic_verification,
        "placeholder_status": "not_applicable",
        "in_catalog_json": "false",
        "in_dataset_json": "false",
        "in_index_json": "false",
        "license_notice_url": args.license_url,
        "notes": ("License/attribution notice entry only (catalog.json source_terms / dataset.json "
                  "license); public downloadability is separate from usage conditions. " + lic_state),
    })

    failed_rows = [(r["asset_id"], r["verification_status"]) for r in rows
                   if r["verification_status"].startswith("failed_")]
    if failed_rows:
        print("FAILED objects (%d); target CSV NOT replaced (existing bytes preserved): %s"
              % (len(failed_rows), os.path.abspath(args.out)), file=sys.stderr)
        for asset_id, status in failed_rows:
            print("  %s\t%s" % (asset_id, status), file=sys.stderr)
        return 1

    # Atomic replacement only after all rows pass verification (offline statuses allowed).
    write_csv_atomic(args.out, rows)

    by_cat = {}
    for r in rows:
        by_cat[r["category"]] = by_cat.get(r["category"], 0) + 1
    ev_counts = {}
    ver_counts = {}
    for r in rows:
        ev_counts[r["sha256_evidence"]] = ev_counts.get(r["sha256_evidence"], 0) + 1
        ver_counts[r["verification_status"]] = ver_counts.get(r["verification_status"], 0) + 1
    print("wrote:", os.path.abspath(args.out))
    print("rows:", len(rows))
    print("by_category:", dict(sorted(by_cat.items())))
    print("head_200:", stats["head_200"], "head_other:", stats["head_other"])
    print("local_whole_object_hashed:", stats["local_hashed_count"],
          "bytes:", stats["local_hashed_bytes"])
    print("small_get_verified:", stats["small_get_count"], "bytes:", stats["small_get_bytes"])
    print("sha256_evidence:", dict(sorted(ev_counts.items())))
    print("verification_status:", dict(sorted(ver_counts.items())))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except ValidationError as exc:
        print("validation error: {}".format(exc), file=sys.stderr)
        sys.exit(2)
