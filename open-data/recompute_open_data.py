#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Recompute the public open-data catalog CSVs from a v1.1 release data root.

Locate the read-only release data explicitly (no machine-specific default):
  --data-root DIR   or environment variable GTAMAP_DATA_ROOT
The release version is strictly bound to v1.1: `stats.json` version,
`manifest.csv` declaration and output names/URLs must all match v1.1 exactly.

Outputs (written only after ALL validations pass; both files updated together):
  v1.1-country-packages.csv  columns: iso3,entity_type,zip_bytes,zip_sha256,download_url
  v1.1-source-terms.csv      columns: iso3,level,src_id,src_name,src_license,rows

Conventions:
  - zip_sha256 is SHA-256 of the entire published ZIP file (not Parquet member hashes);
    it is streamed in 4 MiB chunks.  download_url is the canonical public URL
    https://data.gtamapdata.org/data/packages/v1.1/countries/{ISO3}.zip
  - Each ZIP is reconciled against the per-member manifest (`<data-root>/manifest.csv`):
    duplicate ZIP member names, duplicate (iso, level), missing/extra Parquet members,
    manifest byte/row mismatches and missing source columns abort the build before
    either CSV is replaced (previous two files are preserved byte-for-byte).
  - Source terms are aggregated verbatim from the published time-series Parquet small
    columns src_id / src_name / src_license (batched reads; geometry never read).
    Original rights/license text is reported as published and is NOT a project-wide
    re-license.  Public license links are preserved verbatim; missing evidence stays
    explicitly empty.  Zero-row Parquet members get one explicit row per ISO/level
    with empty source fields and rows=0.
  - Sensitive values (URL credentials, query strings, file/local/LAN hosts or paths)
    are NEVER blanked into fake absence and never printed: the build reports only
    their positions (ISO/level/member/row/field/rule, no raw value) and aborts.
  - Single process; no network access; no temporary data on C:.

Run from any working directory:
  python -I recompute_open_data.py --data-root /path/to/v1.1/data
  GTAMAP_DATA_ROOT=/path/to/v1.1/data python -I recompute_open_data.py
"""

import argparse
import collections
import csv
import hashlib
import ipaddress
import json
import os
import re
import sys
import tempfile
import zipfile
from urllib.parse import urlsplit

import pyarrow.parquet as pq

RELEASE_VERSION = "v1.1"
DOWNLOAD_BASE = "https://data.gtamapdata.org/data/packages/%s/countries" % RELEASE_VERSION
PKG_CSV = "%s-country-packages.csv" % RELEASE_VERSION
SRC_CSV = "%s-source-terms.csv" % RELEASE_VERSION
CHUNK = 4 * 1024 * 1024
BATCH_ROWS = 65536
LEVEL_RE = re.compile(r"^([A-Z]{3})_adm([0-3])_timeseries\.parquet$")
REL_PATH_RE = re.compile(r"^countries/([A-Z]{3})/([A-Z]{3})_adm([0-3])_timeseries\.parquet$")
VERSION_TOKEN_RE = re.compile(r"(?:^|[\s|(])gtamap_(v\d+(?:\.\d+)*)_staging\b")
SRC_FIELDS = ("src_id", "src_name", "src_license")
REL_COLUMNS = ["path", "bytes", "sha256", "n_rows", "iso3", "level",
               "years_covered", "area_sum_km2", "note"]
URL_RE = re.compile(r"[A-Za-z][A-Za-z0-9+.-]*://[^\s<>\"']+")
UNC_RE = re.compile(r"\\\\[A-Za-z0-9_.$-]+\\")
WINPATH_RE = re.compile(r"(?<![A-Za-z0-9])[A-Za-z]:\\[^\s]+")
LOCAL_TOKEN_RE = re.compile(
    r"(?i)\b(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|10(?:\.\d{1,3}){3}"
    r"|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})\b")


def fail(msg):
    raise SystemExit("ERROR: " + msg)


def resolve_data_root(cli_value):
    root = cli_value or os.environ.get("GTAMAP_DATA_ROOT", "")
    root = (root or "").strip()
    if not root:
        fail("no data root given; pass --data-root DIR or set GTAMAP_DATA_ROOT")
    root = os.path.abspath(root)
    for rel in ("stats.json", "country_manifest.csv", "manifest.csv"):
        if not os.path.isfile(os.path.join(root, rel)):
            fail("data root %s is missing %s" % (root, rel))
    if not os.path.isdir(os.path.join(root, "countries")):
        fail("data root %s is missing countries/ directory" % root)
    return root


def inspect_sensitive(value):
    """Return rule tags for sensitive content.  Public license URLs
    (http/https, public host, no credentials, no query) produce no hits."""
    hits = []
    for m in URL_RE.finditer(value):
        url = m.group(0).rstrip(").,;")
        try:
            parts = urlsplit(url)
        except ValueError:
            hits.append("malformed_url")
            continue
        scheme = (parts.scheme or "").lower()
        if scheme not in ("http", "https"):
            hits.append("non_public_scheme")
        if parts.username is not None or parts.password is not None or "@" in parts.netloc:
            hits.append("credentials")
        host = (parts.hostname or "").strip("[]").lower()
        if not host:
            hits.append("local_or_lan_host")
        elif host == "localhost" or host.endswith((".localhost", ".local", ".internal", ".lan", ".home")):
            hits.append("local_or_lan_host")
        else:
            try:
                ip = ipaddress.ip_address(host)
                if not ip.is_global:
                    hits.append("local_or_lan_host")
            except ValueError:
                if "." not in host:
                    hits.append("local_or_lan_host")
        if parts.query:
            hits.append("url_query")
    text = URL_RE.sub(" ", value)
    if UNC_RE.search(text) or WINPATH_RE.search(text):
        hits.append("local_path")
    if LOCAL_TOKEN_RE.search(text):
        hits.append("local_or_lan_token")
    return hits


def parse_manifest(root, country_iso_set):
    """Parse <data-root>/manifest.csv strictly; returns {(iso, level): info}."""
    path = os.path.join(root, "manifest.csv")
    try:
        with open(path, encoding="utf-8-sig") as f:
            lines = f.read().splitlines()
    except OSError as exc:
        fail("manifest.csv unreadable: %s" % exc)
    first_idx = next((i for i, l in enumerate(lines) if l.strip()), None)
    if first_idx is None or not lines[first_idx].lstrip().startswith("#"):
        fail("manifest.csv missing leading '# gtamap_v1.1_staging ...' header line")
    header = lines[first_idx]
    m = VERSION_TOKEN_RE.search(header)
    if not m or m.group(1) != RELEASE_VERSION:
        fail("manifest.csv declares release %r, expected %r"
             % (m.group(1) if m else None, RELEASE_VERSION))
    mf = re.search(r"\bfiles=(\d+)\b", header)
    mt = re.search(r"\btotal_bytes=(\d+)\b", header)
    if not mf or not mt:
        fail("manifest.csv header missing files=/total_bytes= declaration")

    rows = []
    saw_cols = False
    for row in csv.reader(lines[first_idx + 1:]):
        if not row or not any(c.strip() for c in row):
            continue
        tok = row[0].strip().lstrip('"')
        if tok.startswith("#"):
            continue
        if tok == "path":
            cols = [c.strip().strip('"') for c in row]
            if cols[:len(REL_COLUMNS)] != REL_COLUMNS:
                fail("manifest.csv unexpected columns: %r" % (cols[:10],))
            saw_cols = True
            continue
        if not saw_cols:
            fail("manifest.csv missing column header row")
        if len(row) < 9:
            fail("manifest.csv short row: %r" % tok[:100])
        rows.append(row)
    if not saw_cols:
        fail("manifest.csv missing column header row")
    if int(mf.group(1)) != len(rows):
        fail("manifest.csv header files=%s != parsed rows=%d" % (mf.group(1), len(rows)))

    seen_paths = set()
    sum_bytes = 0
    idx = {}
    for row in rows:
        p = row[0].strip().lstrip('"').replace("\\", "/")
        if p in seen_paths:
            fail("manifest.csv duplicate path: %s" % p)
        seen_paths.add(p)
        try:
            nbytes = int(row[1].strip())
            if nbytes < 0:
                raise ValueError
        except ValueError:
            fail("manifest.csv %s: bad bytes %r" % (p, row[1]))
        sum_bytes += nbytes
        if not p.endswith(".parquet"):
            continue
        m2 = REL_PATH_RE.match(p)
        if not m2:
            if p.startswith("countries/"):
                fail("manifest.csv unexpected country parquet path: %s" % p)
            continue
        dir_iso, file_iso, lvl = m2.group(1), m2.group(2), int(m2.group(3))
        if dir_iso != file_iso:
            fail("manifest.csv %s: path directory ISO %r != filename ISO %r" % (p, dir_iso, file_iso))
        iso = dir_iso
        level = "ADM%d" % lvl
        if row[4].strip() != iso or row[5].strip() != level:
            fail("manifest.csv %s: iso3/level columns (%r/%r) disagree with path"
                 % (p, row[4].strip(), row[5].strip()))
        if iso not in country_iso_set:
            fail("manifest.csv %s: ISO not in country_manifest.csv" % p)
        if (iso, level) in idx:
            fail("manifest.csv duplicate (iso, level): %s %s (same-level multiple members)" % (iso, level))
        try:
            n_rows = int(row[3].strip())
            if n_rows < 0:
                raise ValueError
        except ValueError:
            fail("manifest.csv %s: bad n_rows %r" % (p, row[3]))
        idx[(iso, level)] = {"bytes": nbytes, "rows": n_rows, "path": p}
    if int(mt.group(1)) != sum_bytes:
        fail("manifest.csv header total_bytes=%s != sum of row bytes=%d" % (mt.group(1), sum_bytes))
    return idx


def write_pair_atomically(out_dir, items):
    """Prepare every temp file fully, then replace outputs; roll back on error."""
    os.makedirs(out_dir, exist_ok=True)
    temps = []
    try:
        for filename, header, rows in items:
            final = os.path.join(out_dir, filename)
            fd, tmp = tempfile.mkstemp(dir=out_dir, prefix=".open-data.", suffix=".tmp")
            try:
                with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
                    w = csv.writer(f, lineterminator="\n")
                    w.writerow(header)
                    w.writerows(rows)
                    f.flush()
                    os.fsync(f.fileno())
            except BaseException:
                try:
                    os.unlink(tmp)
                except OSError:
                    pass
                raise
            temps.append((tmp, final))
        old = {}
        for _, final in temps:
            if os.path.exists(final):
                with open(final, "rb") as f:
                    old[final] = f.read()
        done = []
        try:
            for tmp, final in temps:
                os.replace(tmp, final)
                done.append(final)
        except BaseException:
            for final in done:
                try:
                    if final in old:
                        with open(final, "wb") as f:
                            f.write(old[final])
                    elif os.path.exists(final):
                        os.unlink(final)
                except OSError:
                    pass
            raise
    finally:
        for tmp, _ in temps:
            if os.path.exists(tmp):
                try:
                    os.unlink(tmp)
                except OSError:
                    pass


def main(argv=None):
    ap = argparse.ArgumentParser(description="Recompute v1.1 open-data CSVs from a release data root.")
    ap.add_argument("--data-root", default=None,
                    help="read-only release data dir (or set GTAMAP_DATA_ROOT)")
    ap.add_argument("--out-dir", default=os.path.dirname(os.path.abspath(__file__)),
                    help="output directory (default: directory containing this script)")
    args = ap.parse_args(argv)

    root = resolve_data_root(args.data_root)
    countries_dir = os.path.join(root, "countries")

    try:
        with open(os.path.join(root, "stats.json"), encoding="utf-8") as f:
            stats = json.load(f)
    except Exception as exc:  # noqa: BLE001
        fail("stats.json unreadable: %s" % exc)
    if stats.get("version") != RELEASE_VERSION:
        fail("stats.json version=%r is not the supported release %r"
             % (stats.get("version"), RELEASE_VERSION))

    with open(os.path.join(root, "country_manifest.csv"), encoding="utf-8-sig", newline="") as f:
        manifest = list(csv.DictReader(f))
    iso_set = set()
    cm = {}
    for r in manifest:
        iso = (r.get("iso3") or "").strip()
        etype = (r.get("entity_type") or "").strip()
        if not re.fullmatch(r"[A-Z]{3}", iso) or iso in iso_set:
            fail("country_manifest.csv bad/duplicate iso3: %r" % iso)
        if etype not in ("country", "region"):
            fail("country_manifest.csv %s bad entity_type %r" % (iso, etype))
        try:
            zb = int((r.get("zip_bytes") or "").strip())
            fc = int((r.get("files") or "").strip())
        except ValueError:
            fail("country_manifest.csv %s bad zip_bytes/files" % iso)
        iso_set.add(iso)
        cm[iso] = {"entity_type": etype, "zip_bytes": zb, "files": fc}
    if len(manifest) != stats.get("country_zips"):
        fail("country_manifest rows=%d != stats.country_zips=%r" % (len(manifest), stats.get("country_zips")))
    ent = collections.Counter(v["entity_type"] for v in cm.values())
    if ent.get("country", 0) != stats.get("countries") or ent.get("region", 0) != stats.get("regions"):
        fail("country_manifest entity_type counts %r disagree with stats" % dict(ent))

    rel_idx = parse_manifest(root, iso_set)
    # Manifest must cover every country/level exactly as published; every ISO must
    # have at least its manifest entries (missing rows are caught against ZIP below).
    manifest_total_rows = sum(v["rows"] for v in rel_idx.values())
    if manifest_total_rows != stats.get("timeseries_rows"):
        fail("manifest.csv n_rows sum=%d != stats.timeseries_rows=%r"
             % (manifest_total_rows, stats.get("timeseries_rows")))

    pkg_rows = []
    total_bytes = 0
    agg = collections.Counter()
    zero_tables = []
    total_rows = 0
    sensitive_locations = []
    empty_license = collections.Counter()

    for iso in sorted(iso_set):
        rec = cm[iso]
        zp = os.path.join(countries_dir, iso + ".zip")
        if not os.path.isfile(zp):
            fail("missing ZIP for %s" % iso)
        disk_bytes = os.path.getsize(zp)
        if disk_bytes != rec["zip_bytes"]:
            fail("%s: country_manifest zip_bytes=%d != disk=%d" % (iso, rec["zip_bytes"], disk_bytes))
        try:
            zf = zipfile.ZipFile(zp)
        except Exception as exc:  # noqa: BLE001
            fail("%s: ZIP unreadable: %s" % (iso, exc))
        with zf:
            infos = zf.infolist()
            names = [i.filename for i in infos]
            if len(set(names)) != len(names):
                dups = sorted({n for n in names if names.count(n) > 1})
                fail("%s: duplicate ZIP member names: %s" % (iso, dups[:5]))
            non_readme = sum(1 for n in names if n != "README.txt")
            if rec["files"] != non_readme:
                fail("%s: country_manifest files=%d != ZIP non-README members=%d"
                     % (iso, rec["files"], non_readme))

            pq_members = {}
            for info in infos:
                if not info.filename.endswith(".parquet"):
                    continue
                m = LEVEL_RE.match(info.filename)
                if not m or m.group(1) != iso:
                    fail("%s: unexpected parquet member %r" % (iso, info.filename))
                level = "ADM" + m.group(2)
                if level in pq_members:
                    fail("%s: multiple parquet members for level %s (same-level)" % (iso, level))
                pq_members[level] = info

            manifest_levels = {lvl for (i2, lvl) in rel_idx if i2 == iso}
            missing = sorted(manifest_levels - set(pq_members))
            extra = sorted(set(pq_members) - manifest_levels)
            if missing:
                fail("%s: ZIP missing manifest member(s): %s" % (iso, ", ".join("%s_adm%s_timeseries.parquet" % (iso, l[-1]) for l in missing)))
            if extra:
                fail("%s: ZIP has extra parquet member(s) not in manifest: %s" % (iso, ", ".join(extra)))

            for level in sorted(pq_members, key=lambda x: int(x[-1])):
                info = pq_members[level]
                mrow = rel_idx[(iso, level)]
                if info.file_size != mrow["bytes"]:
                    fail("%s %s: ZIP uncompressed bytes=%d != manifest bytes=%d"
                         % (iso, level, info.file_size, mrow["bytes"]))
                lvl_num = int(level[-1])
                try:
                    with zf.open(info) as fh:
                        pf = pq.ParquetFile(fh)
                        names_arrow = pf.schema_arrow.names
                        missing_cols = [c for c in SRC_FIELDS if c not in names_arrow]
                        if missing_cols:
                            fail("%s %s: parquet missing source column(s) %s"
                                 % (iso, level, missing_cols))
                        n = int(pf.metadata.num_rows)
                        if n != mrow["rows"]:
                            fail("%s %s: parquet rows=%d != manifest n_rows=%d"
                                 % (iso, level, n, mrow["rows"]))
                        if n == 0:
                            zero_tables.append((iso, level))
                            continue
                        seen_rows = 0
                        for batch in pf.iter_batches(batch_size=BATCH_ROWS, columns=list(SRC_FIELDS)):
                            cols = {c: batch.column(c).to_pylist() for c in SRC_FIELDS}
                            bn = batch.num_rows
                            for i in range(bn):
                                vals = []
                                row_idx = seen_rows + i
                                for c in SRC_FIELDS:
                                    v = cols[c][i]
                                    s = "" if v is None else str(v).strip()
                                    if s:
                                        hits = inspect_sensitive(s)
                                        if hits:
                                            for tag in hits:
                                                sensitive_locations.append(
                                                    "%s/%s %s row=%d field=%s rule=%s"
                                                    % (iso, level, info.filename, row_idx, c, tag))
                                        # NOTE: never blank/alter the value here; build aborts later.
                                    if c == "src_license" and s == "":
                                        empty_license[(iso, level)] += 1
                                    vals.append(s)
                                agg[(iso, level, vals[0], vals[1], vals[2])] += 1
                            seen_rows += bn
                        if seen_rows != n:
                            fail("%s %s: read %d rows, metadata says %d" % (iso, level, seen_rows, n))
                        total_rows += n
                except SystemExit:
                    raise
                except Exception as exc:  # noqa: BLE001
                    fail("%s %s: parquet member unreadable (%s: %s)"
                         % (iso, level, type(exc).__name__, exc))
        # full-ZIP sha256 streamed in 4 MiB chunks
        h = hashlib.sha256()
        with open(zp, "rb") as f:
            while True:
                chunk = f.read(CHUNK)
                if not chunk:
                    break
                h.update(chunk)
        url = "%s/%s.zip" % (DOWNLOAD_BASE, iso)
        pkg_rows.append([iso, rec["entity_type"], disk_bytes, h.hexdigest(), url])
        total_bytes += disk_bytes

    if total_rows != stats.get("timeseries_rows"):
        fail("actual source rows=%d != stats.timeseries_rows=%r"
             % (total_rows, stats.get("timeseries_rows")))
    if sensitive_locations:
        fail("%d sensitive value location(s) found (values withheld; nothing written):\n  %s"
             % (len(sensitive_locations),
                "\n  ".join(sensitive_locations[:20]) +
                ("\n  ... (%d more)" % (len(sensitive_locations) - 20) if len(sensitive_locations) > 20 else "")))

    src_rows = [[k[0], k[1], k[2], k[3], k[4], v] for k, v in agg.items()]
    for iso, level in zero_tables:
        src_rows.append([iso, level, "", "", "", 0])
    src_rows.sort(key=lambda r: (r[0], int(r[1][-1]), r[2] == "", r[2], r[3], r[4]))

    write_pair_atomically(args.out_dir, [
        (PKG_CSV, ["iso3", "entity_type", "zip_bytes", "zip_sha256", "download_url"], pkg_rows),
        (SRC_CSV, ["iso3", "level", "src_id", "src_name", "src_license", "rows"], src_rows),
    ])

    shas = {}
    for fn in (PKG_CSV, SRC_CSV):
        with open(os.path.join(args.out_dir, fn), "rb") as f:
            shas[fn] = hashlib.sha256(f.read()).hexdigest()
    print("version=%s data_root=%s packages=%d package_bytes=%d source_rows_total=%d "
          "source_groups=%d zero_tables=%d license_empty_rows=%d sensitive_hits=%d"
          % (RELEASE_VERSION, root, len(pkg_rows), total_bytes, total_rows, len(agg),
             len(zero_tables), sum(empty_license.values()), len(sensitive_locations)))
    if empty_license:
        print("empty src_license locations: %s" % dict(empty_license))
    for fn, digest in shas.items():
        print("output_sha256 %s %s" % (fn, digest))
    return 0


if __name__ == "__main__":
    sys.exit(main())
