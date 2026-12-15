#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build the per-country coverage manifest for the v1.1 release.

Read-only inputs (never written):
  <data-root>/country_manifest.csv     -- 244 country packages
  <data-root>/stats.json               -- release version + aggregate invariants
  <data-root>/countries/<ISO3>.zip     -- published packages (central directory only)
  <data-root>/country_zip_contents.json-- published member list (optional cross-check)
  <data-root>/web/global_adm0_<year>.geojson -- published ADM0 baseline names (optional)
  <release-manifest>                   -- per-parquet n_rows / years_covered evidence

Output (only file this script writes):
  assets/country-coverage.json (or --output)
  The website-owned coverage manifest is kept under assets/, not data/.

Contract:
  {"release_version": "v1.1",
   "countries": {"FRA": {"name": "...", "zip_bytes": 12345,
                          "levels": {"0": {"status": "features|zero_rows_file|no_file",
                                           "rows": <int|null>, "years": [...]},
                                     "1": ..., "2": ..., "3": ...}}}}

Rules:
  - Missing parquet member in ZIP  -> status "no_file",        rows=null, years=[]
  - Parquet with n_rows == 0       -> status "zero_rows_file", rows=0,    years=[]
  - Parquet with n_rows >  0       -> status "features",       rows=n,    years=[observed years]
  - Years come only from release-manifest years_covered (observed list, never a min/max range).
  - Strict cross-validation before publishing:
      * both manifests, stats.json, ZIP central directories and member paths/sizes must agree;
      * release-manifest header is parsed exactly: '# gtamap_<version>_staging',
        files=<N>, total_bytes=<N> are required and compared exactly to stats.version
        and to the parsed rows (no substring matching);
      * release-manifest path directory ISO, filename ISO, iso3/level columns and ZIP
        member name must all agree;
      * missing ZIP / missing manifest row / duplicate rows / illegal or unknown n_rows /
        positive rows with no years / zero rows with years / len(years) > n_rows /
        size or member-set mismatch are explicit FAILURES.  On failure the previous
        output file is left untouched;
      * zero_rows_file members are verified cheaply: exact sha256 against the manifest
        row (stdlib streaming) plus parquet footer num_rows == 0 when pyarrow is
        available (the empty files are tiny).
  - Normal cost is CSV parsing + ZIP central directories + a few small web ADM0 files.
    No parquet member is decompressed; never expands ZIP payloads.
  - Names: package country_name/label_en when valid, else the published ADM0 baseline
    gazetteer (unanimous across its anchor years), else ISO3 fallback.  Corrupt names
    (e.g. containing '*') are rejected and reported, never shipped blindly.
  - Deterministic: sorted ISO3, sorted years, fixed key order, atomic replace.

Run:  python -I scripts/build_country_coverage.py
      [--data-root DIR] [--release-manifest FILE] [--output FILE]
"""

import argparse
import csv
import hashlib
import io
import json
import os
import re
import sys
import tempfile
import tracemalloc
import zipfile

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_DATA_ROOT = os.path.join(REPO_ROOT, "data")
DEFAULT_RELEASE_MANIFEST = os.path.join(REPO_ROOT, "data", "manifest.csv")
DEFAULT_OUTPUT = os.path.join(REPO_ROOT, "assets", "country-coverage.json")

LEVELS = (0, 1, 2, 3)
ISO_RE = re.compile(r"^[A-Z]{3}$")
ZIP_ENTRY_RE = re.compile(r"^([A-Z]{3})_adm([0-3])_timeseries\.parquet$")
REL_PATH_RE = re.compile(r"^countries/([A-Z]{3})/([A-Z]{3})_adm([0-3])_timeseries\.parquet$")
YEAR_TOKEN_RE = re.compile(r"^-?\d{1,4}$")
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
VERSION_TOKEN_RE = re.compile(r"(?:^|[\s|(])gtamap_(v\d+(?:\.\d+)*)_staging\b")
EXPECTED_REL_COLUMNS = ["path", "bytes", "sha256", "n_rows", "iso3", "level",
                        "years_covered", "area_sum_km2", "note"]
YEARS_MIN, YEARS_MAX = 1800, 2100
ZERO_ROW_FOOTER_MAX_BYTES = 16 * 1024 * 1024
GAZETTEER_ANCHORS = ("2000", "2010", "2020", "2025")


class BuildError(Exception):
    """Validation failed; the output file was not touched."""

    def __init__(self, errors):
        self.errors = list(errors)
        super().__init__("%d validation error(s)" % len(self.errors))


def parse_args(argv=None):
    p = argparse.ArgumentParser(description="Build assets/country-coverage.json from the v1.1 release inputs.")
    p.add_argument("--data-root", default=DEFAULT_DATA_ROOT,
                   help="v1.1 data directory containing country_manifest.csv, stats.json, countries/")
    p.add_argument("--release-manifest", default=DEFAULT_RELEASE_MANIFEST,
                   help="release manifest.csv (read-only)")
    p.add_argument("--output", default=DEFAULT_OUTPUT,
                   help="output JSON path (replaced atomically only on success)")
    return p.parse_args(argv)


def is_valid_name(nm, iso):
    """A display name is valid when it is non-empty, not a bare ISO3, and not corrupt."""
    if not isinstance(nm, str):
        return False
    s = nm.strip()
    if not s or s.upper() == iso.upper():
        return False
    if "*" in s or any(ord(c) < 32 for c in s):
        return False
    return True


def parse_years(raw, label, errors):
    raw = (raw or "").strip()
    if not raw:
        return []
    ys = []
    for tok in raw.split(";"):
        tok = tok.strip()
        if not tok:
            continue
        if not YEAR_TOKEN_RE.fullmatch(tok):
            errors.append("%s: non-integer year token %r" % (label, tok))
            continue
        y = int(tok)
        if not (YEARS_MIN <= y <= YEARS_MAX):
            errors.append("%s: implausible year %d" % (label, y))
        ys.append(y)
    if len(set(ys)) != len(ys):
        errors.append("%s: duplicate years in years_covered %r" % (label, raw))
    return sorted(set(ys))


def load_stats(data_root, errors):
    path = os.path.join(data_root, "stats.json")
    try:
        with open(path, encoding="utf-8") as f:
            st = json.load(f)
    except Exception as exc:  # noqa: BLE001
        errors.append("stats.json unreadable at %s: %s" % (path, exc))
        return None
    if not isinstance(st, dict):
        errors.append("stats.json is not an object")
        return None
    ver = st.get("version")
    if not isinstance(ver, str) or not re.fullmatch(r"v\d+\.\d+(?:\.\d+)?", ver.strip()):
        errors.append("stats.json version missing/invalid: %r" % (ver,))
    for key in ("country_zips", "countries", "regions", "timeseries_rows"):
        if not isinstance(st.get(key), int):
            errors.append("stats.json field %r missing/non-integer: %r" % (key, st.get(key)))
    return st


def load_country_manifest(data_root, stats, errors):
    path = os.path.join(data_root, "country_manifest.csv")
    rows = {}
    try:
        with open(path, encoding="utf-8-sig", newline="") as f:
            for r in csv.DictReader(f):
                iso = (r.get("iso3") or "").strip()
                if not ISO_RE.fullmatch(iso):
                    errors.append("country_manifest.csv bad iso3: %r" % iso)
                    continue
                if iso in rows:
                    errors.append("country_manifest.csv duplicate iso3: %s" % iso)
                    continue
                clean = {k: (v or "").strip() for k, v in r.items()}
                for field in ("zip_bytes", "files"):
                    try:
                        clean[field] = int(clean.get(field, ""))
                        if clean[field] < 0:
                            raise ValueError
                    except ValueError:
                        errors.append("country_manifest.csv %s: bad %s=%r" % (iso, field, r.get(field)))
                rows[iso] = clean
    except Exception as exc:  # noqa: BLE001
        errors.append("country_manifest.csv unreadable at %s: %s" % (path, exc))
        return {}
    if stats:
        if len(rows) != stats.get("country_zips"):
            errors.append("country_manifest rows=%d != stats.country_zips=%r" % (len(rows), stats.get("country_zips")))
        ent = {}
        for r in rows.values():
            ent[r.get("entity_type", "")] = ent.get(r.get("entity_type", ""), 0) + 1
        if ent.get("country", 0) != stats.get("countries") or ent.get("region", 0) != stats.get("regions"):
            errors.append("country_manifest entity_type counts %r != stats countries=%r regions=%r"
                          % (ent, stats.get("countries"), stats.get("regions")))
    return rows


def parse_manifest_header(line, stats, errors):
    """Parse and strictly verify the leading '# gtamap_<version>_staging ...' declaration."""
    info = {"declared_version": None, "files": None, "total_bytes": None}
    m = VERSION_TOKEN_RE.search(line.strip())
    if not m:
        errors.append("release manifest header lacks exact 'gtamap_<version>_staging' declaration: %r"
                      % line.strip()[:140])
    else:
        info["declared_version"] = m.group(1)
        if stats and isinstance(stats.get("version"), str):
            if m.group(1) != stats["version"].strip():
                errors.append("release manifest declares version %r != stats.version %r"
                              % (m.group(1), stats["version"]))
    mf = re.search(r"\bfiles=(\d+)\b", line)
    if not mf:
        errors.append("release manifest header missing files=<N>: %r" % line.strip()[:140])
    else:
        info["files"] = int(mf.group(1))
    mt = re.search(r"\btotal_bytes=(\d+)\b", line)
    if not mt:
        errors.append("release manifest header missing total_bytes=<N>: %r" % line.strip()[:140])
    else:
        info["total_bytes"] = int(mt.group(1))
    return info


def load_release_manifest(path, country_rows, stats, errors):
    """Returns (all_paths, country_idx[(iso, lvl)] -> {bytes, rows, years, sha256}, header)."""
    rel = {}
    try:
        with open(path, encoding="utf-8-sig") as f:
            lines = f.read().splitlines()
    except Exception as exc:  # noqa: BLE001
        errors.append("release manifest unreadable at %s: %s" % (path, exc))
        return rel, {}, {}

    first_idx = next((i for i, line in enumerate(lines) if line.strip()), None)
    if first_idx is None:
        errors.append("release manifest is empty: %s" % path)
        return rel, {}, {}
    header_info = {"declared_version": None, "files": None, "total_bytes": None}
    first_line = lines[first_idx]
    if not first_line.lstrip().startswith("#"):
        errors.append("release manifest missing leading '# gtamap_<version>_staging' header line (first line %r)"
                      % first_line[:100])
    else:
        header_info = parse_manifest_header(first_line, stats, errors)

    saw_col_header = False
    sum_bytes = 0
    try:
        rows_iter = list(csv.reader(lines[first_idx + 1:]))
    except Exception as exc:  # noqa: BLE001
        errors.append("release manifest CSV unreadable: %s" % exc)
        return rel, {}, header_info
    for row in rows_iter:
        if not row or not any(c.strip() for c in row):
            continue
        first_tok = row[0].strip().lstrip('"')
        if first_tok.startswith("#"):
            continue
        if first_tok == "path":
            if saw_col_header:
                errors.append("release manifest duplicate column header row")
            saw_col_header = True
            cols = [c.strip().strip('"') for c in row]
            if cols[:len(EXPECTED_REL_COLUMNS)] != EXPECTED_REL_COLUMNS:
                errors.append("release manifest unexpected columns: %r" % (cols[:10],))
            continue
        if not saw_col_header:
            errors.append("release manifest missing column header row before data: %r" % (first_tok[:100],))
            saw_col_header = True
        if len(row) < 9:
            errors.append("release manifest short row: %r" % (first_tok,))
            continue
        p = first_tok.replace("\\", "/")
        if p in rel:
            errors.append("release manifest duplicate path: %s" % p)
            continue
        rel[p] = row
        try:
            b = int(row[1].strip())
            if b < 0:
                raise ValueError
            sum_bytes += b
        except ValueError:
            errors.append("release manifest %s: bad bytes %r" % (p, row[1]))
    if not saw_col_header:
        errors.append("release manifest missing column header row")
    if header_info.get("files") is not None and header_info["files"] != len(rel):
        errors.append("release manifest header files=%d != parsed rows=%d" % (header_info["files"], len(rel)))
    if header_info.get("total_bytes") is not None and header_info["total_bytes"] != sum_bytes:
        errors.append("release manifest header total_bytes=%d != sum of row bytes=%d"
                      % (header_info["total_bytes"], sum_bytes))

    idx = {}
    for p, row in rel.items():
        if not p.endswith(".parquet"):
            continue
        try:
            nbytes = int(row[1].strip())
        except ValueError:
            continue  # already reported above
        if nbytes < 0:
            continue
        m = REL_PATH_RE.match(p)
        if not m:
            if p.startswith("countries/"):
                errors.append("release manifest unexpected country parquet path: %s" % p)
            continue  # global / crosswalk parquet: not a country package member
        iso, plvl, lvl = m.group(1), m.group(2), int(m.group(3))
        label = "%s (adm%d)" % (iso, lvl)
        if plvl != iso:
            errors.append("release manifest %s: path directory ISO %r != filename ISO %r" % (p, iso, plvl))
            continue
        if row[4].strip() != iso or row[5].strip() != "ADM%d" % lvl:
            errors.append("release manifest %s: iso3/level tag mismatch (%r/%r)" % (label, row[4], row[5]))
        sha = row[2].strip().lower()
        if not SHA256_RE.fullmatch(sha):
            errors.append("release manifest %s: malformed sha256 %r" % (label, row[2]))
        if iso not in country_rows:
            errors.append("release manifest %s: iso3 not in country_manifest" % label)
        if (iso, lvl) in idx:
            errors.append("release manifest duplicate (iso, level): %s" % label)
            continue
        raw_rows = row[3].strip()
        if not re.fullmatch(r"\d+", raw_rows):
            errors.append("release manifest %s: illegal/unknown n_rows %r" % (label, row[3]))
            continue
        n_rows = int(raw_rows)
        years = parse_years(row[6], label, errors)
        if n_rows == 0 and years:
            errors.append("release manifest %s: n_rows=0 but years_covered non-empty %r" % (label, row[6]))
        if n_rows > 0 and not years:
            errors.append("release manifest %s: n_rows=%d but years_covered is empty" % (label, n_rows))
        if len(years) > n_rows:
            errors.append("release manifest %s: len(years)=%d > n_rows=%d (physically impossible)"
                          % (label, len(years), n_rows))
        idx[(iso, lvl)] = {"bytes": nbytes, "rows": n_rows, "years": years,
                           "sha256": sha, "path": p}
    return rel, idx, header_info


def load_zip_contents(data_root, country_rows, errors):
    """Optional third list: country_zip_contents.json. Returns {iso: set(names)} or None."""
    path = os.path.join(data_root, "country_zip_contents.json")
    if not os.path.isfile(path):
        return None
    try:
        with open(path, encoding="utf-8") as f:
            d = json.load(f)
        countries = d.get("countries")
        if not isinstance(countries, dict):
            raise ValueError("missing 'countries' object")
    except Exception as exc:  # noqa: BLE001
        errors.append("country_zip_contents.json unreadable: %s" % exc)
        return None
    if set(countries) != set(country_rows):
        errors.append("country_zip_contents.json iso set differs from country_manifest: missing=%s extra=%s"
                      % (sorted(set(country_rows) - set(countries))[:8],
                         sorted(set(countries) - set(country_rows))[:8]))
    out = {}
    for iso, names in countries.items():
        if not isinstance(names, list) or any(not isinstance(n, str) for n in names):
            errors.append("country_zip_contents.json %s: malformed member list" % iso)
            continue
        out[iso] = set(names)
    return out


def load_gazetteer(data_root, country_rows, errors):
    """Iso3 -> candidate real names from published small ADM0 web geojsons (anchor years)."""
    web = os.path.join(data_root, "web")
    per_iso = {}
    anchors_found = []
    for yr in GAZETTEER_ANCHORS:
        p = os.path.join(web, "global_adm0_%s.geojson" % yr)
        if not os.path.isfile(p):
            continue
        try:
            with open(p, encoding="utf-8") as f:
                gj = json.load(f)
            feats = gj.get("features")
            if not isinstance(feats, list):
                raise ValueError("no features list")
        except Exception as exc:  # noqa: BLE001
            errors.append("gazetteer %s unreadable: %s" % (p, exc))
            continue
        anchors_found.append(yr)
        for ft in feats:
            props = (ft or {}).get("properties") or {}
            iso = props.get("iso3")
            nm = props.get("name")
            if isinstance(iso, str) and iso in country_rows and isinstance(nm, str):
                per_iso.setdefault(iso, {}).setdefault(yr, set()).add(nm.strip())
    return per_iso, anchors_found


def resolve_names(country_rows, gaz, errors):
    names = {}
    stats = {"package": 0, "gazetteer": 0, "iso_fallback": 0}
    iso_fallback_list = []
    gazetteer_list = []
    rejected_raw = {}
    for iso in sorted(country_rows):
        rec = country_rows[iso]
        chosen = None
        src = None
        raw_pkg = None
        for field in ("country_name", "label_en"):
            val = (rec.get(field) or "").strip()
            if val:
                if raw_pkg is None:
                    raw_pkg = val
                if is_valid_name(val, iso):
                    chosen, src = val, "package:" + field
                    break
        if chosen is None and raw_pkg is not None and not is_valid_name(raw_pkg, iso) and raw_pkg.upper() != iso.upper():
            rejected_raw[iso] = raw_pkg
        if chosen is None and iso in gaz:
            cands = set()
            for _yr, vals in gaz[iso].items():
                for v in vals:
                    if is_valid_name(v, iso):
                        cands.add(v)
            if len(cands) == 1:
                chosen, src = next(iter(cands)), "gazetteer"
                gazetteer_list.append([iso, chosen])
            elif len(cands) > 1:
                errors.append("gazetteer name conflict for %s: %r" % (iso, sorted(cands)))
                names[iso] = (None, "conflict")
                continue
        if chosen is None:
            chosen, src = iso, "iso_fallback"
            iso_fallback_list.append(iso)
        names[iso] = (chosen, src)
        stats[src.split(":")[0]] += 1
    stats["iso_fallback_list"] = iso_fallback_list
    stats["gazetteer_list"] = gazetteer_list
    stats["rejected_raw_names"] = rejected_raw
    return names, stats


def verify_zero_row_member(zf, info, row, iso, lvl, errors):
    """Low-cost conclusive checks for empty files: exact sha256 vs manifest,
    plus parquet footer num_rows when pyarrow is available (files are tiny)."""
    sha_ok = False
    dig = hashlib.sha256()
    with zf.open(info) as fh:
        while True:
            chunk = fh.read(65536)
            if not chunk:
                break
            dig.update(chunk)
    if dig.hexdigest() != row["sha256"]:
        errors.append("%s adm%d: zero-row member sha256=%s != release manifest sha256=%s"
                      % (iso, lvl, dig.hexdigest()[:16], row["sha256"][:16]))
    else:
        sha_ok = True
    footer_ok = False
    if info.file_size <= ZERO_ROW_FOOTER_MAX_BYTES:
        data = zf.read(info)
        try:
            import pyarrow.parquet as pq
        except Exception:  # noqa: BLE001 - optional dependency, sha check already conclusive for bytes
            return sha_ok, footer_ok
        try:
            n = int(pq.ParquetFile(io.BytesIO(data)).metadata.num_rows)
        except Exception as exc:  # noqa: BLE001
            errors.append("%s adm%d: zero-row member parquet footer unreadable: %s" % (iso, lvl, exc))
            return sha_ok, footer_ok
        if n != 0:
            errors.append("%s adm%d: declared zero_rows_file but parquet footer num_rows=%d" % (iso, lvl, n))
        else:
            footer_ok = True
    return sha_ok, footer_ok


def build(data_root, release_manifest_path, output_path):
    errors = []
    rel_summary = {}

    stats = load_stats(data_root, errors)
    version = stats.get("version") if isinstance(stats, dict) else None
    country_rows = load_country_manifest(data_root, stats, errors)
    rel_all, rel_idx, rel_header = load_release_manifest(release_manifest_path, country_rows, stats, errors)
    contents = load_zip_contents(data_root, country_rows, errors)
    gaz, gaz_anchors = load_gazetteer(data_root, country_rows, errors)

    # Cross-check: zip files on disk == manifest iso set
    countries_dir = os.path.join(data_root, "countries")
    if os.path.isdir(countries_dir):
        disk_zips = {}
        for fn in os.listdir(countries_dir):
            if fn.lower().endswith(".zip"):
                disk_zips[fn[:-4]] = os.path.join(countries_dir, fn)
        missing_disk = sorted(set(country_rows) - set(disk_zips))
        extra_disk = sorted(set(disk_zips) - set(country_rows))
        if missing_disk:
            errors.append("missing ZIP on disk for: %s" % ", ".join(missing_disk[:10]))
        if extra_disk:
            errors.append("unexpected ZIP on disk not in country_manifest: %s" % ", ".join(extra_disk[:10]))
    else:
        errors.append("countries directory missing: %s" % countries_dir)
        disk_zips = {}

    countries_out = {}
    total_parquet = 0
    total_rows = 0
    files_col_ok = 0
    zip_size_ok = 0
    contents_ok = 0
    zero_sha_ok = 0
    zero_footer_ok = 0

    for iso in sorted(country_rows):
        rec = country_rows[iso]
        zp = disk_zips.get(iso)
        if not zp:
            continue
        disk_bytes = os.path.getsize(zp)
        if isinstance(rec.get("zip_bytes"), int):
            if rec["zip_bytes"] != disk_bytes:
                errors.append("%s: country_manifest zip_bytes=%d != disk %d" % (iso, rec["zip_bytes"], disk_bytes))
            else:
                zip_size_ok += 1
        try:
            zf = zipfile.ZipFile(zp)
        except Exception as exc:  # noqa: BLE001
            errors.append("%s: ZIP unreadable: %s" % (iso, exc))
            continue
        with zf:
            infos = zf.infolist()
            names = [i.filename for i in infos]
            if len(set(names)) != len(names):
                dup = sorted({n for n in names if names.count(n) > 1})
                errors.append("%s: duplicate ZIP member names: %s" % (iso, dup[:5]))
            non_readme = sum(1 for n in names if n != "README.txt")
            if isinstance(rec.get("files"), int):
                if rec["files"] != non_readme:
                    errors.append("%s: country_manifest files=%d != ZIP non-README members=%d"
                                  % (iso, rec["files"], non_readme))
                else:
                    files_col_ok += 1
            if contents is not None and iso in contents:
                if contents[iso] != set(names):
                    errors.append("%s: country_zip_contents.json differs from ZIP central directory" % iso)
                else:
                    contents_ok += 1

            pq_entries = {}
            for info in infos:
                fn = info.filename
                if not fn.endswith(".parquet"):
                    continue
                m = ZIP_ENTRY_RE.match(fn)
                if not m or m.group(1) != iso:
                    errors.append("%s: unexpected parquet member name %r" % (iso, fn))
                    continue
                lvl = int(m.group(2))
                if lvl in pq_entries:
                    errors.append("%s: duplicate adm%d parquet member" % (iso, lvl))
                    continue
                pq_entries[lvl] = info

            # Manifest rows for this iso must match ZIP parquet members one-to-one.
            manifest_lvls = {lvl for (i2, lvl) in rel_idx if i2 == iso}
            for lvl in sorted(manifest_lvls - set(pq_entries)):
                errors.append("%s: release manifest lists adm%d parquet but ZIP has no such member" % (iso, lvl))
            for lvl in sorted(set(pq_entries) - manifest_lvls):
                errors.append("%s: ZIP has adm%d parquet member %s but release manifest has no row"
                              % (iso, lvl, pq_entries[lvl].filename))

            levels = {}
            for lvl in LEVELS:
                info = pq_entries.get(lvl)
                if info is None:
                    levels[str(lvl)] = {"status": "no_file", "rows": None, "years": []}
                    continue
                total_parquet += 1
                row = rel_idx.get((iso, lvl))
                if row is None:
                    # Already reported as missing manifest row; keep placeholder, build will fail.
                    levels[str(lvl)] = {"status": "no_file", "rows": None, "years": []}
                    continue
                if row["bytes"] != info.file_size:
                    errors.append("%s adm%d: release manifest bytes=%d != ZIP central dir uncompressed=%d"
                                  % (iso, lvl, row["bytes"], info.file_size))
                if row["rows"] == 0:
                    s_ok, f_ok = verify_zero_row_member(zf, info, row, iso, lvl, errors)
                    if s_ok:
                        zero_sha_ok += 1
                    if f_ok:
                        zero_footer_ok += 1
                    levels[str(lvl)] = {"status": "zero_rows_file", "rows": 0, "years": []}
                else:
                    total_rows += row["rows"]
                    levels[str(lvl)] = {"status": "features", "rows": row["rows"], "years": row["years"]}
            countries_out[iso] = {"name": None, "zip_bytes": disk_bytes, "levels": levels}

    if stats and isinstance(stats.get("timeseries_rows"), int) and not errors:
        if total_rows != stats["timeseries_rows"]:
            errors.append("sum of release-manifest n_rows=%d != stats.timeseries_rows=%d"
                          % (total_rows, stats["timeseries_rows"]))

    names, name_stats = resolve_names(country_rows, gaz, errors)
    for iso in countries_out:
        countries_out[iso]["name"] = names.get(iso, (None, "missing"))[0]

    if errors:
        raise BuildError(errors)

    payload = {"release_version": version, "countries": {k: countries_out[k] for k in sorted(countries_out)}}
    blob = (json.dumps(payload, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    out_sha = hashlib.sha256(blob).hexdigest()

    # Atomic write: only reached after all validations passed.
    out_dir = os.path.dirname(os.path.abspath(output_path))
    os.makedirs(out_dir, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=out_dir, prefix=".country-coverage.", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(blob)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, output_path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise

    lvl_stat = {str(L): {"features": 0, "zero_rows_file": 0, "no_file": 0} for L in LEVELS}
    zero_row_files = 0
    for c in countries_out.values():
        for L in map(str, LEVELS):
            lvl_stat[L][c["levels"][L]["status"]] += 1
        zero_row_files += sum(1 for L in map(str, LEVELS)
                              if c["levels"][L]["status"] == "zero_rows_file")
    full012 = sum(1 for c in countries_out.values()
                  if all(c["levels"][str(L)]["status"] == "features" for L in (0, 1, 2)))
    summary = {
        "release_version": version,
        "gazetteer_anchors": gaz_anchors,
        "countries": len(countries_out),
        "parquet_members": total_parquet,
        "rows_total": total_rows,
        "levels": lvl_stat,
        "zero_row_files": zero_row_files,
        "countries_full_L0_L1_L2": full012,
        "names": {
            "package": name_stats["package"],
            "gazetteer": name_stats["gazetteer"],
            "iso_fallback": name_stats["iso_fallback"],
            "iso_fallback_list": name_stats["iso_fallback_list"],
            "gazetteer_list": name_stats["gazetteer_list"],
            "rejected_raw_names": name_stats["rejected_raw_names"],
        },
        "cross_checks": {
            "zip_size_matches": zip_size_ok,
            "files_column_matches": files_col_ok,
            "zip_contents_matches": contents_ok,
            "release_manifest_paths": len(rel_all),
            "country_parquet_rows": len(rel_idx),
            "release_manifest_header_version": rel_header.get("declared_version"),
            "zero_row_sha256_matches": zero_sha_ok,
            "zero_row_footer_verified": zero_footer_ok,
        },
        "output_sha256": out_sha,
        "output_bytes": len(blob),
    }
    return summary


def main(argv=None):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:  # noqa: BLE001
        pass
    args = parse_args(argv)
    tracemalloc.start()
    try:
        summary = build(args.data_root, args.release_manifest, args.output)
    except BuildError as exc:
        tracemalloc.stop()
        print("BUILD FAILED: %d validation error(s); output NOT modified: %s"
              % (len(exc.errors), args.output), file=sys.stderr)
        for e in exc.errors[:60]:
            print("  - " + e, file=sys.stderr)
        if len(exc.errors) > 60:
            print("  ... (%d more)" % (len(exc.errors) - 60), file=sys.stderr)
        return 2
    _, peak = tracemalloc.get_traced_memory()
    tracemalloc.stop()
    print("SUMMARY " + json.dumps(summary, ensure_ascii=False, sort_keys=True))
    print("wrote %s (%d bytes, sha256=%s)" % (args.output, summary["output_bytes"], summary["output_sha256"]))
    print("INFO peak_traced_python_mb=%.2f" % (peak / (1024.0 * 1024.0)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
