#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Validate the public v1.1 country-year coverage and provenance CSV files.

Checks package/member/row closure against the release manifest, exact schemas,
unique keys, coverage-to-provenance reconciliation, and absence of local paths.

Usage:
  python -I validate_country_year_coverage.py \
      --data-root <GTAMAP_DATA_ROOT> \
      --manifest <GTAMAP_MANIFEST_CSV> \
      --out-dir <SITE_OPEN_DATA_DIR>
"""
from __future__ import annotations

import argparse
import csv
import json
import re
import sys
import zipfile
from collections import defaultdict
from pathlib import Path

LEVELS = ("ADM0", "ADM1", "ADM2", "ADM3")
ZIP_RE = re.compile(r"^([A-Z0-9]{3})\.zip$", re.IGNORECASE)
MEMBER_RE = re.compile(r"^([A-Z0-9]{3})_adm([0-9]+)_timeseries\.parquet$", re.IGNORECASE)
MANIFEST_RE = re.compile(
    r"^countries[\\/]([A-Z0-9]{3})[\\/]([A-Z0-9]{3})_adm([0-9]+)_timeseries\.parquet$",
    re.IGNORECASE,
)
DRIVE_PATH_RE = re.compile(r"(?i)(?:^|[^a-z0-9])[a-z]:[\\/]")
PRIVATE_PATH_RE = re.compile(
    r"(?i)(?:[/\\](?:users|home|appdata|volumes|mnt)[/\\]|/documents and settings/|\\documents and settings\\)"
)
COVERAGE_HEADER = ["iso3", "level", "year", "features"]
PROVENANCE_HEADER = ["iso3", "level", "year", "geom_origin", "src_vintage", "features"]


def fail(message: str) -> None:
    raise ValueError(message)


def read_release_manifest(path: Path) -> list[dict[str, str]]:
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        rows = list(csv.reader(handle))
    if not rows:
        fail("release manifest is empty")
    start = 1 if rows[0] and rows[0][0].lstrip().startswith("#") else 0
    if start >= len(rows):
        fail("release manifest has no header")
    header = [cell.strip() for cell in rows[start]]
    return [dict(zip(header, row)) for row in rows[start + 1 :] if row]


def read_country_isos(data_root: Path) -> set[str]:
    with (data_root / "country_manifest.csv").open(
        "r", encoding="utf-8-sig", newline=""
    ) as handle:
        rows = list(csv.DictReader(handle))
    isos = [str(row.get("iso3", "")).strip().upper() for row in rows]
    if not isos or any(not iso for iso in isos) or len(set(isos)) != len(isos):
        fail("country_manifest.csv has invalid iso3 values")
    return set(isos)


def parse_int(value: str, field: str) -> int:
    try:
        number = int(str(value).strip())
    except (TypeError, ValueError):
        fail(f"invalid integer in {field}")
    if str(number) != str(value).strip():
        fail(f"non-canonical integer in {field}")
    return number


def check_public_text(value: str, field: str) -> str:
    if value != value.strip():
        fail(f"untrimmed value in {field}")
    if any(ord(char) < 32 for char in value):
        fail(f"control character in {field}")
    if "\\" in value or DRIVE_PATH_RE.search(value) or PRIVATE_PATH_RE.search(value):
        fail(f"path-like value in {field}")
    if len(value) > 120:
        fail(f"unexpectedly long value in {field}")
    return value


def read_csv(path: Path, expected_header: list[str]) -> list[list[str]]:
    with path.open("r", encoding="utf-8", newline="") as handle:
        rows = list(csv.reader(handle))
    if not rows or rows[0] != expected_header:
        fail(f"unexpected header in {path.name}")
    if any(len(row) != len(expected_header) for row in rows[1:]):
        fail(f"wrong column count in {path.name}")
    return rows[1:]


def parse_manifest_expected(
    rows: list[dict[str, str]],
) -> tuple[set[tuple[str, str]], int]:
    members: set[tuple[str, str]] = set()
    total_rows = 0
    for row in rows:
        match = MANIFEST_RE.fullmatch((row.get("path") or "").strip())
        if not match:
            continue
        iso = match.group(1).upper()
        member_iso = match.group(2).upper()
        if iso != member_iso:
            fail(f"manifest ISO mismatch for {iso}")
        level = f"ADM{int(match.group(3))}"
        key = (iso, level)
        if key in members:
            fail(f"duplicate manifest member {iso} {level}")
        members.add(key)
        raw_rows = (row.get("n_rows") or "").strip()
        if not raw_rows:
            fail(f"missing manifest n_rows for {iso} {level}")
        total_rows += int(raw_rows)
    return members, total_rows


def classify_provenance_category(origin: str, vintage: str, year: int) -> str:
    inherited_tokens = (
        "inherit",
        "carry",
        "carried",
        "anchor",
        "backfill",
        "forward",
        "nearest",
        "propagat",
    )
    if any(token in origin.lower() for token in inherited_tokens):
        return "inheritance_or_anchor"
    if re.fullmatch(r"[0-9]{4}", vintage) and int(vintage) == year:
        return "source_vintage_same_year"
    return "other_or_unknown"


def validate(args: argparse.Namespace) -> dict[str, object]:
    data_root = Path(args.data_root)
    manifest_path = Path(args.manifest)
    out_dir = Path(args.out_dir)
    country_isos = read_country_isos(data_root)
    manifest_members, manifest_rows = parse_manifest_expected(
        read_release_manifest(manifest_path)
    )

    countries_dir = data_root / "countries"
    zip_paths = {
        match.group(1).upper(): path
        for path in countries_dir.glob("*.zip")
        if (match := ZIP_RE.fullmatch(path.name))
    }
    if set(zip_paths) != country_isos:
        fail("country_manifest.csv and countries/*.zip do not match")
    zip_members: set[tuple[str, str]] = set()
    for iso, zip_path in zip_paths.items():
        with zipfile.ZipFile(zip_path) as archive:
            for name in archive.namelist():
                match = MEMBER_RE.fullmatch(name)
                if not match:
                    continue
                if match.group(1).upper() != iso:
                    fail(f"member ISO mismatch in {iso} ZIP")
                level = f"ADM{int(match.group(2))}"
                if level not in LEVELS or (iso, level) in zip_members:
                    fail(f"invalid or duplicate member in {iso} ZIP")
                zip_members.add((iso, level))

    if len(zip_paths) != args.expect_packages:
        fail(f"package count {len(zip_paths)} != expected {args.expect_packages}")
    if len(zip_members) != args.expect_files or len(manifest_members) != args.expect_files:
        fail("parquet member count does not match expected")
    if manifest_rows != args.expect_rows:
        fail(f"manifest row total {manifest_rows} != expected {args.expect_rows}")
    if zip_members != manifest_members:
        fail("ZIP members and manifest members differ")

    coverage: dict[tuple[str, str, int], int] = {}
    coverage_rows_by_level = defaultdict(int)
    coverage_keys_by_level = defaultdict(int)
    for row in read_csv(out_dir / "v1.1-country-year-coverage.csv", COVERAGE_HEADER):
        iso = check_public_text(row[0], "iso3")
        level = check_public_text(row[1], "level")
        year = parse_int(row[2], "year")
        features = parse_int(row[3], "features")
        if iso not in country_isos or level not in LEVELS:
            fail("invalid country or level in coverage")
        if year < 1800 or year > 2200:
            fail("year out of range in coverage")
        if features <= 0:
            fail("non-positive features in coverage")
        key = (iso, level, year)
        if key in coverage:
            fail("duplicate coverage key")
        coverage[key] = features
        coverage_rows_by_level[level] += features
        coverage_keys_by_level[level] += 1

    provenance: dict[tuple[str, str, int, str, str], int] = {}
    provenance_by_coverage: dict[tuple[str, str, int], int] = defaultdict(int)
    provenance_rows_by_level = defaultdict(int)
    provenance_keys_by_level = defaultdict(int)
    exact_year_rows = 0
    same_vintage_category_rows = 0
    inheritance_or_anchor_rows = 0
    other_or_unknown_rows = 0
    empty_origin_rows = 0
    empty_vintage_rows = 0
    for row in read_csv(
        out_dir / "v1.1-country-year-provenance.csv", PROVENANCE_HEADER
    ):
        iso = check_public_text(row[0], "iso3")
        level = check_public_text(row[1], "level")
        year = parse_int(row[2], "year")
        origin = check_public_text(row[3], "geom_origin")
        vintage = check_public_text(row[4], "src_vintage")
        features = parse_int(row[5], "features")
        if iso not in country_isos or level not in LEVELS:
            fail("invalid country or level in provenance")
        if year < 1800 or year > 2200:
            fail("year out of range in provenance")
        if features <= 0:
            fail("non-positive features in provenance")
        key = (iso, level, year, origin, vintage)
        if key in provenance:
            fail("duplicate provenance key")
        provenance[key] = features
        provenance_by_coverage[(iso, level, year)] += features
        provenance_rows_by_level[level] += features
        provenance_keys_by_level[level] += 1
        if origin == "":
            empty_origin_rows += features
        if vintage == "":
            empty_vintage_rows += features
        category = classify_provenance_category(origin, vintage, year)
        if category == "source_vintage_same_year":
            same_vintage_category_rows += features
        elif category == "inheritance_or_anchor":
            inheritance_or_anchor_rows += features
        else:
            other_or_unknown_rows += features
        if re.fullmatch(r"[0-9]{4}", vintage) and int(vintage) == year:
            exact_year_rows += features

    coverage_total = sum(coverage.values())
    provenance_total = sum(provenance.values())
    if coverage_total != args.expect_rows or provenance_total != args.expect_rows:
        fail("output row totals do not match expected")
    if (
        same_vintage_category_rows
        + inheritance_or_anchor_rows
        + other_or_unknown_rows
        != provenance_total
    ):
        fail("provenance-category split does not close")
    if same_vintage_category_rows != args.expect_same_vintage_category_rows:
        fail(
            f"same-vintage category rows {same_vintage_category_rows} != expected "
            f"{args.expect_same_vintage_category_rows}"
        )
    non_same_rows = inheritance_or_anchor_rows + other_or_unknown_rows
    if non_same_rows != args.expect_non_same_vintage_category_rows:
        fail(
            f"non-same-vintage category rows {non_same_rows} != expected "
            f"{args.expect_non_same_vintage_category_rows}"
        )
    if exact_year_rows != args.expect_src_vintage_exact_rows:
        fail(
            f"raw src_vintage exact-year rows {exact_year_rows} != expected "
            f"{args.expect_src_vintage_exact_rows}"
        )
    if set(coverage) != set(provenance_by_coverage):
        fail("coverage and provenance key sets differ")
    for key, count in coverage.items():
        if provenance_by_coverage[key] != count:
            fail(f"coverage/provenance total mismatch for {key}")

    by_level = {}
    for level in LEVELS:
        by_level[level] = {
            "rows": int(coverage_rows_by_level[level]),
            "coverage_primary_keys": int(coverage_keys_by_level[level]),
            "provenance_primary_keys": int(provenance_keys_by_level[level]),
        }

    return {
        "status": "ok",
        "packages": len(zip_paths),
        "parquet_files": len(zip_members),
        "rows": coverage_total,
        "coverage_rows": len(coverage),
        "provenance_rows": len(provenance),
        "by_level": by_level,
        "src_vintage_exact_year_rows": exact_year_rows,
        "same_vintage_category_rows": same_vintage_category_rows,
        "inheritance_or_anchor_rows": inheritance_or_anchor_rows,
        "other_or_unknown_rows": other_or_unknown_rows,
        "empty_geom_origin_rows": empty_origin_rows,
        "empty_src_vintage_rows": empty_vintage_rows,
    }


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", required=True)
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--out-dir", required=True)
    parser.add_argument("--expect-packages", type=int, default=244)
    parser.add_argument("--expect-files", type=int, default=683)
    parser.add_argument("--expect-rows", type=int, default=511244)
    parser.add_argument("--expect-src-vintage-exact-rows", type=int, default=457395)
    parser.add_argument("--expect-same-vintage-category-rows", type=int, default=440572)
    parser.add_argument("--expect-non-same-vintage-category-rows", type=int, default=70672)
    return parser.parse_args()


def main() -> int:
    try:
        summary = validate(parse_args())
    except Exception as error:  # noqa: BLE001
        print(json.dumps({"status": "error", "error": str(error)}, ensure_ascii=False), file=sys.stderr)
        return 1
    print(json.dumps(summary, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
