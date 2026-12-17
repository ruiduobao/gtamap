#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Rebuild open-data/v1.1-temporal-quality.csv from the published v1.1 CSV tables.

Scope
-----
This script audits temporal coverage and provenance metadata using ONLY the
already-generated public tables (it does not re-read country ZIPs or Parquet):

  open-data/v1.1-country-year-coverage.csv
  open-data/v1.1-country-year-provenance.csv
  open-data/v1.1-source-terms.csv
  open-data/v1.1-release-members.csv   (formal release-member manifest)

It cross-checks every (iso3, level, year) combination, every (iso3, level)
source-terms group, and the release-manifest country-parquet rows, then emits a
small long-format quality table.  It never creates or changes historical years
and never edits source packages.

Output schema (UTF-8, LF, header exactly):
  iso3,level,year,metric,value

  * iso3   : uppercase ISO3 / territory code from the published tables.
  * level  : ADM0 | ADM1 | ADM2 | ADM3.
  * year   : integer snapshot-label year for per-snapshot metrics and
             anchor_year_missing rows; year=0 is a sentinel for structural
             (per iso3+level) metrics that are not tied to one snapshot year.
  * metric : lowercase snake_case metric name defined below.
  * value  : integer (feature/row counts or 0/1 flags).  No floats/strings.

Definitions: per-snapshot metrics (year = published snapshot label)
-------------------------------------------------------------------
feature_count
    Feature/row count from v1.1-country-year-coverage.csv for this key.  It is
    the number of rows in the published country package for that snapshot label;
    it is NOT a count of independent annual observations.
provenance_row_count
    Number of aggregated rows in v1.1-country-year-provenance.csv for this key
    (normally 1; 2 for the MDA ADM1/ADM2 2024 rows that mix official_actual and
    official_via_gadm_anchor features, so provenance is intentionally not 1:1).
same_calendar_year_features
    Provenance feature rows whose src_vintage begins with a parseable calendar
    year (YYYY, YYYY-MM or YYYY-MM-DD, validated month/day ranges) equal to the
    snapshot year.  IMPORTANT: same-year is only a metadata coincidence.  It
    does NOT prove an independent annual survey, a measurement in that year,
    an actual geometry acquisition date, or a legal effective date; anchor and
    backfill rows can also be same-year.  Never market this metric as "measured".
non_same_calendar_year_features
    feature_count - same_calendar_year_features (earlier source year, later
    source year, unparsed text, or blank vintage).
earlier_source_year_features  (继承/沿用较早来源年)
    Parseable vintage year < snapshot year: the geometry's recorded source year
    is earlier than the snapshot label (source reused forward in time).  This
    includes anchor/backfill rows; use anchor/backfill metrics to separate them.
later_source_year_features  (后期来源)
    Parseable vintage year > snapshot year: a later source is used for an
    earlier snapshot label (for example a 2026 vintage on a 2018/2021 snapshot).
    This includes carried-back/anchor rows; see
    non_special_later_source_features for late reuse outside those origins.
inherited_non_special_features
    earlier_source_year_features whose geom_origin is neither
    official_via_gadm_anchor nor current_carried_back (true inherited/earlier
    source-year reuse outside the explicitly flagged anchor/backfill origins).
non_special_later_source_features
    later_source_year_features whose geom_origin is neither
    official_via_gadm_anchor nor current_carried_back.
unparsed_vintage_features / vintage_text_features
    Nonblank src_vintage that is not a machine-parseable YYYY, YYYY-MM or
    YYYY-MM-DD date (the two metrics have the same value; text is kept as an
    explicit date-semantics granularity label).  Such rows are excluded from
    earlier/later/same calendar-year counts.
blank_vintage_features
    Rows with empty/whitespace-only src_vintage (currently 0).
vintage_month_features / vintage_day_features
    Parseable YYYY-MM / YYYY-MM-DD vintage rows (date granularity available in
    the published provenance table; day-level is not asserted to equal a legal
    effective date).  Exact 4-digit YYYY vintage features are the remainder:
    feature_count - month - day - text - blank (and are not emitted as a
    separate metric).
anchor_features
    Features with geom_origin == official_via_gadm_anchor (GADM version-anchor
    fallback, not a year-by-year observation series).
backfill_features
    Features with geom_origin == current_carried_back (baseline geometry
    carried back to historical snapshot labels; not real historical geometry).

Definitions: per-group structural metrics (year = 0)
----------------------------------------------------
feature_total                      Sum of coverage features for this iso3+level.
snapshot_year_count                Number of distinct published coverage years.
snapshot_year_min / snapshot_year_max
                                   Earliest/latest coverage year; 0 when none.
internal_missing_year_count        Count of missing integer years strictly between
                                   min and max (0 for 0/1-year groups; not an
                                   anchor-coverage count).
provenance_row_count_total         Number of provenance rows for the group.
provenance_reconciles              1 iff provenance keys and per-key feature
                                   sums reconcile with coverage (0-row groups: 1).
multi_provenance_year_count        Number of snapshot years having >1 provenance
                                   row (e.g. MDA ADM1/ADM2 2024).
source_terms_entry_count           Number of rows in v1.1-source-terms.csv for the
                                   group (includes zero-row placeholder entries).
source_terms_row_count             Sum of source-terms rows for the group.
source_terms_reconciles            1 iff source_terms_row_count == feature_total.
source_terms_distinct_source_ids   Distinct nonblank src_id values for the group.
source_terms_license_covered_features
                                   Source-terms features with a nonblank
                                   src_license (upstream terms coverage).
source_terms_license_missing_features / source_terms_id_missing_features /
source_terms_name_missing_features
                                   Source-terms feature rows missing the
                                   corresponding field (MDA ADM1/ADM2 have
                                   blank license on 4 GADM 4.1 features).
source_terms_gadm_license_features Source-terms feature rows whose src_license
                                   contains "GADM" (restrictive GADM terms;
                                   informative, not a legal determination).
manifest_member_present            1 iff the formal release manifest contains
                                   countries/<ISO3>/<ISO3>_adm<N>_timeseries.parquet.
manifest_n_rows                    n_rows from that manifest row (0 if blank/absent).
manifest_zero_row_file             1 iff a manifest member exists with n_rows=0
                                   (11 ADM2 files at v1.1; these have no coverage
                                   or provenance rows).
manifest_rows_match                1 iff manifest n_rows == feature_total.
manifest_years_match               1 iff manifest years_covered set == published
                                   coverage year set for the group.
anchor_year_missing (year = anchor year)
                                   Value 1 emitted once for every iso3+level whose
                                   published coverage lacks that global anchor
                                   year (default anchors 2000, 2010, 2020, 2025).
                                   Presence is simply a coverage row for that year;
                                   for zero-row groups all anchors are missing.
                                   Anchor years are exposed; 2026 is a published
                                   package label in some packages but not an
                                   official global anchor (see --anchor-years).

Limitations / available upstream metadata
-----------------------------------------
* Only the generated public CSV tables are read; no country ZIP/Parquet is
  reopened, so row-level src_url, src_type, date_precision and conf_grade are
  not re-derived here.  Upstream terms and date semantics are audited from the
  available fields: src_id/src_name/src_license and rows
  (v1.1-source-terms.csv) and src_vintage (v1.1-country-year-provenance.csv).
  The formal-manifest member/year/n_rows closure plus source-terms coverage
  are the available data-definition/licence (DDL) coverage indicators.
* source_terms_gadm_license_features flags rows whose recorded licence contains
  "GADM"; it is a metadata summary, not a legal clearance or permission.
* year=0 metrics and sparse metrics are audit summaries, not replacements for
  the full per-feature provenance table; use both together with `unit_id`.

Emission / determinism rules
----------------------------
* Every coverage (iso3, level, year) key emits the two dense metrics:
  feature_count and same_calendar_year_features.  Other per-snapshot metrics
  (including non_same_calendar_year_features, date granularity, anchor/backfill,
  earlier/later source) are emitted only when > 0; absence means 0.
  provenance_row_count is emitted only when it differs from the normal value 1
  (absent means 1).  All values are exact counts from the public CSVs.
* Every iso3+level group in the union of coverage keys, source-terms groups and
  formal manifest country-parquet members emits these dense year=0 metrics:
  feature_total, snapshot_year_count, snapshot_year_min, snapshot_year_max,
  internal_missing_year_count, provenance_reconciles, source_terms_reconciles,
  source_terms_distinct_source_ids, source_terms_license_covered_features,
  source_terms_license_missing_features, source_terms_gadm_license_features,
  manifest_member_present, manifest_zero_row_file, manifest_rows_match,
  manifest_years_match.
  multi_provenance_year_count, source_terms_id_missing_features and
  source_terms_name_missing_features are emitted only when > 0.
* Output is sorted by (iso3, level order ADM0..ADM3, year, metric); rows are
  deterministic for identical input bytes.  The script performs structural
  closure checks and writes atomically; it fails without writing on mismatch.

Usage
-----
  python -I scripts/site_data/audit_temporal_sources.py \
      [--coverage PATH] [--provenance PATH] [--source-terms PATH] \
      [--release-members PATH] [--out PATH] [--temp-dir DIR] \
      [--anchor-years 2000,2010,2020,2025]

Without path flags, inputs/output resolve relative to the repository root
(three parents above this script), so the script is portable across checkouts.
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import re
import sys
import tempfile
from collections import defaultdict
from pathlib import Path

LEVELS = ("ADM0", "ADM1", "ADM2", "ADM3")
LEVEL_INDEX = {level: index for index, level in enumerate(LEVELS)}
DEFAULT_ANCHOR_YEARS = (2000, 2010, 2020, 2025)
COVERAGE_HEADER = ["iso3", "level", "year", "features"]
PROVENANCE_HEADER = ["iso3", "level", "year", "geom_origin", "src_vintage", "features"]
SOURCE_TERMS_HEADER = ["iso3", "level", "src_id", "src_name", "src_license", "rows"]
RELEASE_HEADER = [
    "path",
    "bytes",
    "sha256",
    "n_rows",
    "iso3",
    "level",
    "years_covered",
    "area_sum_km2",
    "note",
]
OUTPUT_HEADER = ["iso3", "level", "year", "metric", "value"]

COUNTRY_MEMBER_RE = re.compile(
    r"^countries/([A-Z0-9]{3})/([A-Z0-9]{3})_adm([0-9]+)_timeseries\.parquet$",
    re.IGNORECASE,
)
YEAR_RE = re.compile(r"^[0-9]{4}$")
MONTH_RE = re.compile(r"^([0-9]{4})-([0-9]{2})$")
DAY_RE = re.compile(r"^([0-9]{4})-([0-9]{2})-([0-9]{2})$")
YEAR_SPLIT_RE = re.compile(r"[;,\s]+")
SHA256_RE = re.compile(r"^[0-9a-fA-F]{64}$")
DRIVE_PATH_RE = re.compile(r"(?i)(?:^|[^a-z0-9])[a-z]:[\\/]")
PRIVATE_PATH_RE = re.compile(
    r"(?i)(?:[/\\](?:users|home|appdata|volumes|mnt)[/\\]|/documents and settings/|\\documents and settings\\)"
)


def fail(message: str) -> None:
    raise ValueError(message)


def read_csv_rows(path: Path, required_header: list[str] | None = None) -> list[dict[str, str]]:
    if not path.is_file():
        fail(f"input CSV not found: {path}")
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        rows = list(csv.reader(handle))
    if not rows:
        fail(f"input CSV is empty: {path}")
    start = 0
    if rows[0] and rows[0][0].lstrip().startswith("#"):
        start = 1
    if start >= len(rows):
        fail(f"input CSV has no header: {path}")
    header = [cell.strip() for cell in rows[start]]
    if required_header is not None and header != required_header:
        fail(f"unexpected header in {path.name}: {header!r}")
    data = [dict(zip(header, row)) for row in rows[start + 1 :] if any(cell.strip() for cell in row)]
    if not data:
        fail(f"input CSV has no data rows: {path}")
    return data


def parse_int(value: object, field: str, *, allow_blank: bool = False) -> int | None:
    text = str(value if value is not None else "").strip()
    if text == "":
        if allow_blank:
            return None
        fail(f"blank integer in {field}")
    try:
        number = int(text)
    except (TypeError, ValueError):
        fail(f"invalid integer in {field}: {text!r}")
    if number < 0:
        fail(f"negative integer in {field}: {number}")
    return number


def normalize_level(value: object) -> str:
    level = str(value or "").strip().upper()
    if level not in LEVELS:
        fail(f"unexpected administrative level: {value!r}")
    return level


def normalize_iso3(value: object) -> str:
    iso3 = str(value or "").strip().upper()
    if not re.fullmatch(r"[A-Z0-9]{3}", iso3):
        fail(f"unexpected iso3 value: {value!r}")
    return iso3


def normalize_year(value: object, field: str = "year") -> int:
    year = parse_int(value, field)
    assert year is not None
    if year < 1800 or year > 2200:
        fail(f"{field} out of range: {year}")
    return year


def check_public_text(value: str, field: str) -> str:
    text = str(value or "")
    if any(ord(char) < 32 for char in text):
        fail(f"control character in {field}")
    if "\\" in text or DRIVE_PATH_RE.search(text) or PRIVATE_PATH_RE.search(text):
        fail(f"path-like value in {field}")
    return text


def parse_vintage(value: object) -> tuple[str, int | None]:
    """Return (granularity, year) for a src_vintage string.

    Granularity is one of: year | month | day | text | blank.  Only strict
    machine-readable YYYY, YYYY-MM (month 01-12) and YYYY-MM-DD (month 01-12,
    day 01-31) forms yield a year; all other nonblank strings are 'text'.
    """
    text = str(value if value is not None else "").strip()
    if not text:
        return "blank", None
    if YEAR_RE.fullmatch(text):
        return "year", int(text)
    match = MONTH_RE.fullmatch(text)
    if match and 1 <= int(match.group(2)) <= 12:
        return "month", int(match.group(1))
    match = DAY_RE.fullmatch(text)
    if match and 1 <= int(match.group(2)) <= 12 and 1 <= int(match.group(3)) <= 31:
        return "day", int(match.group(1))
    return "text", None


def parse_manifest_years(value: object) -> set[int]:
    years: set[int] = set()
    for token in YEAR_SPLIT_RE.split(str(value or "").strip()):
        if not token:
            continue
        if not YEAR_RE.fullmatch(token):
            fail(f"unparseable manifest years_covered token: {token!r}")
        years.add(int(token))
    return years


def parse_anchor_years(value: str) -> tuple[int, ...]:
    anchor_years: list[int] = []
    for token in str(value or "").split(","):
        token = token.strip()
        if not token:
            continue
        if not YEAR_RE.fullmatch(token):
            fail(f"invalid anchor year: {token!r}")
        anchor_years.append(int(token))
    if not anchor_years or len(set(anchor_years)) != len(anchor_years):
        fail("--anchor-years must contain unique comma-separated years")
    return tuple(sorted(anchor_years))


def load_coverage(path: Path) -> dict[tuple[str, str, int], int]:
    coverage: dict[tuple[str, str, int], int] = {}
    for row in read_csv_rows(path, COVERAGE_HEADER):
        iso3 = normalize_iso3(row["iso3"])
        level = normalize_level(row["level"])
        year = normalize_year(row["year"])
        features = parse_int(row["features"], "coverage features")
        assert features is not None
        if features <= 0:
            fail(f"non-positive coverage features for {iso3} {level} {year}")
        key = (iso3, level, year)
        if key in coverage:
            fail(f"duplicate coverage key: {key}")
        coverage[key] = features
    return coverage


def load_provenance(
    path: Path, coverage: dict[tuple[str, str, int], int]
) -> tuple[dict[tuple[str, str, int], list[dict[str, object]]], int]:
    by_key: dict[tuple[str, str, int], list[dict[str, object]]] = defaultdict(list)
    seen_keys: set[tuple[str, str, int, str, str]] = set()
    total = 0
    for row in read_csv_rows(path, PROVENANCE_HEADER):
        iso3 = normalize_iso3(row["iso3"])
        level = normalize_level(row["level"])
        year = normalize_year(row["year"])
        origin = check_public_text(str(row["geom_origin"]).strip(), "geom_origin")
        vintage = check_public_text(str(row["src_vintage"]).strip(), "src_vintage")
        features = parse_int(row["features"], "provenance features")
        assert features is not None
        if features <= 0:
            fail(f"non-positive provenance features for {iso3} {level} {year}")
        key = (iso3, level, year)
        if key not in coverage:
            fail(f"provenance key missing from coverage: {key}")
        pk = (iso3, level, year, origin, vintage)
        if pk in seen_keys:
            fail(f"duplicate provenance key: {pk}")
        seen_keys.add(pk)
        granularity, vintage_year = parse_vintage(vintage)
        by_key[key].append(
            {
                "origin": origin,
                "vintage": vintage,
                "features": features,
                "granularity": granularity,
                "vintage_year": vintage_year,
            }
        )
        total += features
    if set(by_key) != set(coverage):
        missing = sorted(set(coverage) - set(by_key))[:5]
        extra = sorted(set(by_key) - set(coverage))[:5]
        fail(f"coverage/provenance key sets differ: missing={missing} extra={extra}")
    for key, features in coverage.items():
        if sum(int(item["features"]) for item in by_key[key]) != features:
            fail(f"coverage/provenance feature sum mismatch for {key}")
    summed = sum(int(item["features"]) for items in by_key.values() for item in items)
    if summed != total:
        fail("provenance total does not close")
    return by_key, total


def load_source_terms(
    path: Path,
) -> tuple[
    dict[tuple[str, str], list[dict[str, object]]],
    dict[tuple[str, str], int],
]:
    groups: dict[tuple[str, str], list[dict[str, object]]] = defaultdict(list)
    totals: dict[tuple[str, str], int] = defaultdict(int)
    for row in read_csv_rows(path, SOURCE_TERMS_HEADER):
        iso3 = normalize_iso3(row["iso3"])
        level = normalize_level(row["level"])
        src_id = check_public_text(str(row["src_id"]).strip(), "src_id")
        src_name = check_public_text(str(row["src_name"]).strip(), "src_name")
        src_license = check_public_text(str(row["src_license"]).strip(), "src_license")
        rows = parse_int(row["rows"], "source-terms rows")
        assert rows is not None
        key = (iso3, level)
        groups[key].append(
            {
                "src_id": src_id,
                "src_name": src_name,
                "src_license": src_license,
                "rows": rows,
            }
        )
        totals[key] += rows
    if not groups:
        fail("source-terms CSV is empty")
    return groups, totals


def load_release_manifest(
    path: Path,
) -> dict[tuple[str, str], dict[str, object]]:
    members: dict[tuple[str, str], dict[str, object]] = {}
    rows = read_csv_rows(path)
    if not rows:
        fail("release manifest is empty")
    # Ensure the formal manifest exposes the temporal columns we audit.
    for column in ("path", "n_rows", "years_covered", "sha256"):
        if column not in rows[0]:
            fail(f"release manifest missing column: {column}")
    for row in rows:
        raw_path = str(row.get("path", "")).strip().replace("\\", "/")
        match = COUNTRY_MEMBER_RE.fullmatch(raw_path)
        if not match:
            continue
        iso3 = normalize_iso3(match.group(1))
        member_iso3 = normalize_iso3(match.group(2))
        if iso3 != member_iso3:
            fail(f"manifest member ISO mismatch: {raw_path}")
        level = f"ADM{int(match.group(3))}"
        if level not in LEVELS:
            fail(f"unexpected manifest level: {level}")
        key = (iso3, level)
        if key in members:
            fail(f"duplicate manifest member: {key}")
        n_rows_raw = parse_int(row.get("n_rows", ""), "manifest n_rows", allow_blank=True)
        n_rows = n_rows_raw if n_rows_raw is not None else 0
        years = parse_manifest_years(row.get("years_covered", ""))
        sha256 = str(row.get("sha256", "")).strip()
        members[key] = {
            "path": raw_path,
            "n_rows": n_rows,
            "years": years,
            "sha256": sha256,
        }
    if not members:
        fail("release manifest has no country timeseries members")
    return members


def validate_and_reconcile(
    coverage: dict[tuple[str, str, int], int],
    provenance: dict[tuple[str, str, int], list[dict[str, object]]],
    source_terms: dict[tuple[str, str], list[dict[str, object]]],
    source_term_totals: dict[tuple[str, str], int],
    manifest: dict[tuple[str, str], dict[str, object]],
) -> tuple[dict[tuple[str, str], set[int]], set[tuple[str, str]]]:
    coverage_years: dict[tuple[str, str], set[int]] = defaultdict(set)
    coverage_totals: dict[tuple[str, str], int] = defaultdict(int)
    for (iso3, level, year), features in coverage.items():
        coverage_years[(iso3, level)].add(year)
        coverage_totals[(iso3, level)] += features

    coverage_groups = set(coverage_totals)
    source_groups = set(source_terms)
    manifest_groups = set(manifest)
    if not coverage_groups <= source_groups:
        fail(f"source-terms missing coverage groups: {sorted(coverage_groups - source_groups)[:5]}")
    if not coverage_groups <= manifest_groups:
        fail(f"release manifest missing coverage groups: {sorted(coverage_groups - manifest_groups)[:5]}")

    # Zero-row manifest files must not have coverage/source-terms positive rows;
    # source-terms placeholders are allowed only with rows=0.
    for key in sorted((source_groups | manifest_groups) - coverage_groups):
        term_total = source_term_totals.get(key, 0)
        if key not in manifest_groups:
            fail(f"source-terms group has no coverage or manifest member: {key}")
        if term_total != 0:
            fail(f"non-coverage group has positive source-terms rows: {key}")
        if manifest[key]["n_rows"] != 0:
            fail(f"non-coverage manifest member is not zero-row: {key}")

    for key, terms in source_terms.items():
        if key in coverage_groups and source_term_totals[key] != coverage_totals[key]:
            fail(
                f"source-terms row sum {source_term_totals[key]} != coverage {coverage_totals[key]} for {key}"
            )
        for term in terms:
            if not term["src_id"] and int(term["rows"]) > 0:
                # Empty id is a data-quality finding, not a closure failure.
                continue

    for key, member in manifest.items():
        expected_rows = coverage_totals.get(key, 0)
        expected_years = coverage_years.get(key, set())
        if int(member["n_rows"]) != expected_rows:
            fail(f"manifest n_rows {member['n_rows']} != coverage {expected_rows} for {key}")
        if set(member["years"]) != expected_years:
            fail(
                f"manifest years_covered {sorted(member['years'])} != coverage {sorted(expected_years)} for {key}"
            )
        if member["n_rows"] > 0 and len(str(member["sha256"])) != 64:
            fail(f"manifest member missing 64-hex sha256: {key}")
    if sum(coverage_totals.values()) != sum(int(item["features"]) for items in provenance.values() for item in items):
        fail("coverage total differs from provenance total")
    return coverage_years, coverage_groups


def emit_metric(rows: list[tuple[str, str, int, str, int]], iso3: str, level: str, year: int, metric: str, value: int) -> None:
    rows.append((iso3, level, year, metric, int(value)))


def build_rows(
    coverage: dict[tuple[str, str, int], int],
    provenance: dict[tuple[str, str, int], list[dict[str, object]]],
    source_terms: dict[tuple[str, str], list[dict[str, object]]],
    source_term_totals: dict[tuple[str, str], int],
    manifest: dict[tuple[str, str], dict[str, object]],
    coverage_years: dict[tuple[str, str], set[int]],
    anchor_years: tuple[int, ...],
) -> list[tuple[str, str, int, str, int]]:
    rows: list[tuple[str, str, int, str, int]] = []

    # Per-snapshot metrics.
    for key in sorted(coverage):
        iso3, level, year = key
        feature_count = coverage[key]
        items = provenance[key]
        same = earlier = later = unparsed = blank = 0
        month = day = text = 0
        origins = defaultdict(int)
        non_special_earlier = 0
        non_special_later = 0
        for item in items:
            features = int(item["features"])
            granularity = str(item["granularity"])
            vintage_year = item["vintage_year"]
            origin = str(item["origin"])
            origins[origin] += features
            if granularity == "blank":
                blank += features
            elif granularity == "text":
                unparsed += features
                text += features
            else:
                if granularity == "month":
                    month += features
                elif granularity == "day":
                    day += features
                assert isinstance(vintage_year, int)
                if vintage_year == year:
                    same += features
                elif vintage_year < year:
                    earlier += features
                    if origin not in ("official_via_gadm_anchor", "current_carried_back"):
                        non_special_earlier += features
                else:
                    later += features
                    if origin not in ("official_via_gadm_anchor", "current_carried_back"):
                        non_special_later += features

        emit_metric(rows, iso3, level, year, "feature_count", feature_count)
        emit_metric(rows, iso3, level, year, "same_calendar_year_features", same)

        # Anomaly/date-granularity metrics are sparse (omitted when zero).
        sparse = (
            ("non_same_calendar_year_features", feature_count - same),
            ("earlier_source_year_features", earlier),
            ("later_source_year_features", later),
            ("unparsed_vintage_features", unparsed),
            ("blank_vintage_features", blank),
            ("vintage_month_features", month),
            ("vintage_day_features", day),
            ("vintage_text_features", text),
            ("anchor_features", origins.get("official_via_gadm_anchor", 0)),
            ("backfill_features", origins.get("current_carried_back", 0)),
            ("inherited_non_special_features", non_special_earlier),
            ("non_special_later_source_features", non_special_later),
        )
        for metric, value in sparse:
            if value:
                emit_metric(rows, iso3, level, year, metric, value)
        if len(items) != 1:
            emit_metric(rows, iso3, level, year, "provenance_row_count", len(items))

    # Structural per-group metrics (year=0 sentinel).
    all_groups = set(coverage_years) | set(source_terms) | set(manifest)
    for key in sorted(all_groups):
        iso3, level = key
        years = coverage_years.get(key, set())
        features_total = sum(
            count for (iso, lvl, _year), count in coverage.items() if (iso, lvl) == key
        )
        group_prov_rows = 0
        multi_year_count = 0
        prov_reconciles = 1
        for year in years:
            items = provenance.get((iso3, level, year), [])
            group_prov_rows += len(items)
            if len(items) > 1:
                multi_year_count += 1
            if sum(int(item["features"]) for item in items) != coverage[(iso3, level, year)]:
                prov_reconciles = 0
        if not years and (iso3, level) in {
            (k[0], k[1]) for k in provenance if k[0] == iso3 and k[1] == level
        }:
            prov_reconciles = 0

        terms = source_terms.get(key, [])
        term_total = source_term_totals.get(key, 0)
        ids = {str(term["src_id"]) for term in terms if str(term["src_id"]).strip()}
        license_missing = sum(int(term["rows"]) for term in terms if not str(term["src_license"]).strip())
        id_missing = sum(int(term["rows"]) for term in terms if not str(term["src_id"]).strip())
        name_missing = sum(int(term["rows"]) for term in terms if not str(term["src_name"]).strip())
        gadm_license = sum(
            int(term["rows"]) for term in terms if "gadm" in str(term["src_license"]).lower()
        )
        license_covered = features_total - license_missing

        member = manifest.get(key)
        member_present = 1 if member is not None else 0
        manifest_n_rows = int(member["n_rows"]) if member is not None else 0
        manifest_zero = 1 if member is not None and manifest_n_rows == 0 else 0
        manifest_rows_match = (
            1 if member is not None and manifest_n_rows == features_total else 0
        )
        manifest_years_match = (
            1 if member is not None and set(member["years"]) == years else 0
        )

        min_year = min(years) if years else 0
        max_year = max(years) if years else 0
        internal_missing = (
            len(range(min_year, max_year + 1)) - len(years) if len(years) > 1 else 0
        )
        group_metrics = (
            ("feature_total", features_total),
            ("snapshot_year_count", len(years)),
            ("snapshot_year_min", min_year),
            ("snapshot_year_max", max_year),
            ("internal_missing_year_count", internal_missing),
            ("provenance_reconciles", prov_reconciles),
            ("source_terms_reconciles", 1 if term_total == features_total else 0),
            ("source_terms_distinct_source_ids", len(ids)),
            ("source_terms_license_covered_features", license_covered),
            ("source_terms_license_missing_features", license_missing),
            ("source_terms_gadm_license_features", gadm_license),
            ("manifest_member_present", member_present),
            ("manifest_zero_row_file", manifest_zero),
            ("manifest_rows_match", manifest_rows_match),
            ("manifest_years_match", manifest_years_match),
        )
        for metric, value in group_metrics:
            emit_metric(rows, iso3, level, 0, metric, value)
        for metric, value in (
            ("multi_provenance_year_count", multi_year_count),
            ("source_terms_id_missing_features", id_missing),
            ("source_terms_name_missing_features", name_missing),
        ):
            if value:
                emit_metric(rows, iso3, level, 0, metric, value)

        for anchor_year in anchor_years:
            if anchor_year not in years:
                emit_metric(rows, iso3, level, anchor_year, "anchor_year_missing", 1)

    rows.sort(
        key=lambda item: (
            item[0],
            LEVEL_INDEX[item[1]],
            item[2],
            item[3],
        )
    )
    # Deterministic duplicate guard (same metric/key should never collide).
    seen: set[tuple[str, str, int, str]] = set()
    for iso3, level, year, metric, _value in rows:
        identity = (iso3, level, year, metric)
        if identity in seen:
            fail(f"duplicate output metric key: {identity}")
        seen.add(identity)
    return rows


def atomic_write_csv(
    path: Path,
    header: list[str],
    rows: list[tuple[str, str, int, str, int]],
    temp_dir: Path | None,
) -> None:
    if path.exists() and path.is_dir():
        fail(f"output path is a directory: {path}")
    if not path.parent.is_dir():
        fail(f"output directory does not exist: {path.parent}")
    staging_dir = temp_dir if temp_dir is not None else path.parent
    if not staging_dir.is_dir():
        fail(f"temporary directory does not exist: {staging_dir}")
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{path.name}.", suffix=".tmp", dir=staging_dir
    )
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as handle:
            writer = csv.writer(handle, lineterminator="\n")
            writer.writerow(header)
            for iso3, level, year, metric, value in rows:
                writer.writerow([iso3, level, year, metric, value])
        os.replace(tmp_name, path)
    except BaseException:
        try:
            os.unlink(tmp_name)
        except FileNotFoundError:
            pass
        raise


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    script_root = Path(__file__).resolve().parents[2]
    open_data = script_root / "open-data"
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--coverage", default=str(open_data / "v1.1-country-year-coverage.csv"))
    parser.add_argument("--provenance", default=str(open_data / "v1.1-country-year-provenance.csv"))
    parser.add_argument("--source-terms", default=str(open_data / "v1.1-source-terms.csv"))
    parser.add_argument("--release-members", default=str(open_data / "v1.1-release-members.csv"))
    parser.add_argument("--out", default=str(open_data / "v1.1-temporal-quality.csv"))
    parser.add_argument("--temp-dir", default=None, help="staging directory for atomic output write")
    parser.add_argument(
        "--anchor-years",
        default=",".join(str(year) for year in DEFAULT_ANCHOR_YEARS),
        help="comma-separated global anchor years (default: 2000,2010,2020,2025)",
    )
    return parser.parse_args(argv)


def build(args: argparse.Namespace) -> dict[str, object]:
    anchor_years = parse_anchor_years(args.anchor_years)
    coverage = load_coverage(Path(args.coverage))
    provenance, provenance_total = load_provenance(Path(args.provenance), coverage)
    source_terms, source_term_totals = load_source_terms(Path(args.source_terms))
    manifest = load_release_manifest(Path(args.release_members))
    coverage_years, _groups = validate_and_reconcile(
        coverage,
        provenance,
        source_terms,
        source_term_totals,
        manifest,
    )
    rows = build_rows(
        coverage,
        provenance,
        source_terms,
        source_term_totals,
        manifest,
        coverage_years,
        anchor_years,
    )
    out_path = Path(args.out)
    atomic_write_csv(out_path, OUTPUT_HEADER, rows, Path(args.temp_dir) if args.temp_dir else None)

    total_features = sum(coverage.values())
    same_features = sum(
        value for (iso3, level, year, metric, value) in rows
        if metric == "same_calendar_year_features" and year != 0
    )
    return {
        "status": "ok",
        "output_rows": len(rows),
        "output_metrics": len({row[3] for row in rows}),
        "iso3_count": len({row[0] for row in rows}),
        "level_count": len({row[1] for row in rows}),
        "coverage_keys": len(coverage),
        "feature_total": total_features,
        "provenance_total": provenance_total,
        "same_calendar_year_features": same_features,
        "non_same_calendar_year_features": total_features - same_features,
        "anchor_years": list(anchor_years),
        "manifest_country_members": len(manifest),
        "source_terms_groups": len(source_terms),
    }


def main(argv: list[str] | None = None) -> int:
    try:
        summary = build(parse_args(argv))
    except Exception as error:  # noqa: BLE001 - report failure without leaving partial output
        print(json.dumps({"status": "error", "error": str(error)}, ensure_ascii=False), file=sys.stderr)
        return 1
    print(json.dumps(summary, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
