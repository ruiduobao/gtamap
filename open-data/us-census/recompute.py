#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Verify or exactly re-extract the 12 published GTAmap v1.1 US Census members.

The 12 members are byte-identical extractions of members of the published
country ZIPs (countries/PRI.zip, ASM.zip, GUM.zip, MNP.zip).  MANIFEST.csv is
the sole expected-value list (bytes, SHA-256, container ZIP and member path).

Design constraints:
  - Python standard library only; Python -I safe; single process.
  - 4 MiB streaming reads; geometry is never parsed or loaded into memory.
  - verify never writes anywhere and never modifies its inputs.
  - When checking against country ZIPs, only the 12 listed member streams and
    the 4 whole-ZIP hashes are read; no other member is decompressed/extracted.
  - extract writes every selected member to a temporary staging directory,
    verifies bytes + SHA-256, and only then atomically moves complete files
    into OUT.  On any error the staging directory is removed and no partial
    output file is left behind.

Usage (run from the repository root, or use absolute paths):
  python -I open-data/us-census/recompute.py verify
  python -I open-data/us-census/recompute.py verify \
      --zip-dir /path/to/v1.1/countries
  python -I open-data/us-census/recompute.py extract OUT_DIR \
      --zip-dir /path/to/v1.1/countries
  python -I open-data/us-census/recompute.py extract OUT_DIR \
      --zip-dir /path/to/v1.1/countries --only PRI:adm2
"""

import argparse
import csv
import hashlib
import os
import shutil
import sys
import tempfile
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
MANIFEST_PATH = os.path.join(HERE, "MANIFEST.csv")
CHUNK = 4 * 1024 * 1024


def sha256_stream(fh):
    h = hashlib.sha256()
    n = 0
    while True:
        chunk = fh.read(CHUNK)
        if not chunk:
            break
        h.update(chunk)
        n += len(chunk)
    return n, h.hexdigest()


def sha256_file(path):
    with open(path, "rb") as fh:
        return sha256_stream(fh)


def load_manifest():
    with open(MANIFEST_PATH, "r", encoding="utf-8", newline="") as fh:
        rows = list(csv.DictReader(fh))
    if len(rows) != 12:
        raise SystemExit("MANIFEST.csv must contain 12 rows, found %d" % len(rows))
    for r in rows:
        for key in ("iso3", "level", "member", "path", "bytes", "sha256",
                    "zip_path", "zip_bytes", "zip_sha256", "zip_member"):
            if not r.get(key):
                raise SystemExit("MANIFEST.csv missing %s in row %r" % (key, r))
    return rows


def resolve_zip(zip_dir, row):
    candidates = [
        os.path.join(zip_dir, row["zip_path"].replace("/", os.sep)),
        os.path.join(zip_dir, "%s.zip" % row["iso3"]),
    ]
    for p in candidates:
        if os.path.isfile(p):
            return p
    raise FileNotFoundError(
        "country ZIP for %s not found in %s (looked for %s)"
        % (row["iso3"], zip_dir, " or ".join(candidates))
    )


def check_row_local(row, repo_dir, errors):
    path = os.path.join(repo_dir, row["path"].replace("/", os.sep))
    label = row["path"]
    if not os.path.isfile(path):
        errors.append("%s: missing local file" % label)
        return 0
    size = os.path.getsize(path)
    if size != int(row["bytes"]):
        errors.append("%s: local bytes %d != manifest %s" % (label, size, row["bytes"]))
    n, digest = sha256_file(path)
    if digest != row["sha256"]:
        errors.append("%s: local SHA-256 %s != manifest %s" % (label, digest, row["sha256"]))
    return n


def verify_zip_rows(rows, zip_dir, errors):
    checked_zips = {}
    total_members = 0
    for row in rows:
        zp = resolve_zip(zip_dir, row)
        iso = row["iso3"]
        if zp not in checked_zips:
            zsize, zsha = sha256_file(zp)
            if zsize != int(row["zip_bytes"]):
                errors.append("%s: ZIP bytes %d != manifest %s" % (row["zip_path"], zsize, row["zip_bytes"]))
            if zsha != row["zip_sha256"]:
                errors.append("%s: ZIP SHA-256 %s != manifest %s" % (row["zip_path"], zsha, row["zip_sha256"]))
            checked_zips[zp] = (zsize, zsha)
            print("ZIP %s: %d bytes, %s" % (row["zip_path"], zsize, zsha))
        try:
            with zipfile.ZipFile(zp) as z:
                names = z.namelist()
                member = row["zip_member"]
                if names.count(member) != 1:
                    errors.append("%s: member %s found %d times in ZIP" % (row["zip_path"], member, names.count(member)))
                    continue
                with z.open(member) as fh:
                    n, digest = sha256_stream(fh)
            if n != int(row["bytes"]):
                errors.append("%s: member bytes %d != manifest %s" % (row["path"], n, row["bytes"]))
            if digest != row["sha256"]:
                errors.append("%s: member SHA-256 %s != manifest %s" % (row["path"], digest, row["sha256"]))
            total_members += 1
            print("MEMBER %s :: %s: %d bytes, %s" % (row["zip_path"], row["zip_member"], n, digest))
        except (OSError, zipfile.BadZipFile, KeyError) as exc:
            errors.append("%s: cannot read member %s: %s" % (row["zip_path"], row["zip_member"], exc))
    return total_members


def cmd_verify(args):
    rows = load_manifest()
    errors = []
    local_count = 0
    if not args.skip_local:
        for row in rows:
            check_row_local(row, args.repo_dir, errors)
            local_count += 1
    zip_count = 0
    if args.zip_dir:
        zip_count = verify_zip_rows(rows, args.zip_dir, errors)
    if errors:
        print("\nFAILED (%d errors):" % len(errors), file=sys.stderr)
        for e in errors:
            print("  - " + e, file=sys.stderr)
        return 1
    print("\nOK: %d local member(s) and %d ZIP member(s) verified; inputs unchanged."
          % (local_count, zip_count))
    return 0


def cmd_extract(args):
    rows = load_manifest()
    if not args.zip_dir:
        raise SystemExit("extract requires --zip-dir")
    selected = rows
    if args.only:
        wanted = set()
        for spec in args.only:
            if ":" not in spec:
                raise SystemExit("--only expects ISO:LEVEL, e.g. PRI:adm2")
            iso, lvl = spec.split(":", 1)
            wanted.add((iso.upper(), "ADM" + lvl.strip().upper().replace("ADM", "")))
        known = {(r["iso3"], r["level"]) for r in rows}
        unknown = wanted - known
        if unknown:
            raise SystemExit("unknown --only selection: %s" % ", ".join("%s:%s" % x for x in sorted(unknown)))
        selected = [r for r in rows if (r["iso3"], r["level"]) in wanted]
        if not selected:
            raise SystemExit("no rows selected")

    out_dir = os.path.abspath(args.out_dir)
    out_existed = os.path.isdir(out_dir)
    if os.path.exists(out_dir) and not out_existed:
        raise SystemExit("output path exists and is not a directory: %s" % out_dir)
    os.makedirs(out_dir, exist_ok=True)
    staging = tempfile.mkdtemp(prefix=".us-census-extract-", dir=out_dir)
    moved = False
    try:
        checked_zips = {}
        staged = []
        for row in selected:
            zp = resolve_zip(args.zip_dir, row)
            if zp not in checked_zips:
                zsize, zsha = sha256_file(zp)
                if zsize != int(row["zip_bytes"]):
                    raise RuntimeError("%s: ZIP bytes %d != manifest %s" % (row["zip_path"], zsize, row["zip_bytes"]))
                if zsha != row["zip_sha256"]:
                    raise RuntimeError("%s: ZIP SHA-256 %s != manifest %s" % (row["zip_path"], zsha, row["zip_sha256"]))
                checked_zips[zp] = (zsize, zsha)
            member = row["zip_member"]
            stage_path = os.path.join(staging, row["path"].replace("/", os.sep))
            os.makedirs(os.path.dirname(stage_path), exist_ok=True)
            h = hashlib.sha256()
            n = 0
            with zipfile.ZipFile(zp) as z:
                names = z.namelist()
                if names.count(member) != 1:
                    raise RuntimeError("%s: member %s found %d times in ZIP" % (row["zip_path"], member, names.count(member)))
                with z.open(member) as src, open(stage_path, "wb") as dst:
                    while True:
                        chunk = src.read(CHUNK)
                        if not chunk:
                            break
                        dst.write(chunk)
                        h.update(chunk)
                        n += len(chunk)
            if n != int(row["bytes"]):
                raise RuntimeError("%s: extracted bytes %d != manifest %s" % (row["path"], n, row["bytes"]))
            if h.hexdigest() != row["sha256"]:
                raise RuntimeError("%s: extracted SHA-256 %s != manifest %s" % (row["path"], h.hexdigest(), row["sha256"]))
            staged.append((row, stage_path))

        # All selected members verified in staging; now publish complete files.
        for row, stage_path in staged:
            final_path = os.path.join(out_dir, row["path"].replace("/", os.sep))
            os.makedirs(os.path.dirname(final_path), exist_ok=True)
            os.replace(stage_path, final_path)
            moved = True
            print("EXTRACTED %s: %d bytes, %s" % (row["path"], int(row["bytes"]), row["sha256"]))
        shutil.rmtree(staging)
        print("\nOK: %d member(s) extracted to %s; inputs unchanged." % (len(staged), out_dir))
        return 0
    except BaseException:
        shutil.rmtree(staging, ignore_errors=True)
        if not moved and not out_existed:
            try:
                os.rmdir(out_dir)
            except OSError:
                pass
        raise


def build_parser():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = ap.add_subparsers(dest="command", required=True)

    pv = sub.add_parser("verify", help="verify local files and/or country ZIP members (read-only)")
    pv.add_argument("--repo-dir", default=HERE,
                    help="directory containing MANIFEST.csv and data/ (default: %(default)s)")
    pv.add_argument("--zip-dir", default=None,
                    help="directory containing the country ZIPs (e.g. .../data/countries)")
    pv.add_argument("--skip-local", action="store_true",
                    help="skip local data/ file checks; only verify country ZIPs")
    pv.set_defaults(func=cmd_verify)

    pe = sub.add_parser("extract", help="exactly re-extract selected members from country ZIPs")
    pe.add_argument("out_dir", help="output directory; data/<ISO>/<member> is written")
    pe.add_argument("--zip-dir", required=True,
                    help="directory containing the country ZIPs (e.g. .../data/countries)")
    pe.add_argument("--only", action="append", default=None,
                    help="restrict to ISO:LEVEL (repeatable), e.g. --only PRI:adm2")
    pe.set_defaults(func=cmd_extract)
    return ap


def main(argv=None):
    args = build_parser().parse_args(argv)
    try:
        return args.func(args)
    except (OSError, RuntimeError, zipfile.BadZipFile) as exc:
        print("ERROR: %s" % exc, file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
