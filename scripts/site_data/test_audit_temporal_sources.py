#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Regression tests for audit_temporal_sources.py.

Run:
  python -I -B scripts/site_data/test_audit_temporal_sources.py \
      [--temp-dir DIR] [--site-root DIR]

The test has two parts:
  1. Synthetic fixture covering day/month/literal-4-digit vintage formats,
     mixed origins, anchor/backfill rows, unparsed text, zero-row manifest
     files, source-terms licence gaps, missing anchors, and negative cases
     (bad manifest n_rows / years_covered / missing member / non-zero rows in
     a non-coverage group).  Failures must not overwrite an existing output.
  2. Independent real-table verification of the published v1.1 CSVs:
     package-level single-snapshot count (89) vs ADM0-level single year (90,
     ARM differs because ARM ADM2 has four backfilled years), same-calendar-
     year 506864, legacy exact-4-digit same-year 457395, and legacy
     same-vintage category 440572.  Explains the legacy CSV differences:
       457395 - 440572 = 16823 = same-year anchor (16770) + same-year
       backfill (53), because the legacy classifier tests inheritance tokens
       before vintage;
       506864 - 457395 = 49469 = same-year month (485) + same-year day
       (48984), because the audit metric also accepts date-like vintages.
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from collections import defaultdict
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_SITE_ROOT = SCRIPT_DIR.parents[1]
AUDIT_SCRIPT = SCRIPT_DIR / "audit_temporal_sources.py"
LEVELS = ("ADM0", "ADM1", "ADM2", "ADM3")
INHERITED_TOKENS = (
    "inherit",
    "carry",
    "carried",
    "anchor",
    "backfill",
    "forward",
    "nearest",
    "propagat",
)


def fail(message: str) -> None:
    raise AssertionError(message)


def write_csv(path: Path, header: list[str], rows: list[list[object]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle, lineterminator="\n")
        writer.writerow(header)
        for row in rows:
            writer.writerow(row)


def run_audit(
    *,
    coverage: Path,
    provenance: Path,
    source_terms: Path,
    release_members: Path,
    out: Path,
    temp_dir: Path,
    extra: list[str] | None = None,
) -> subprocess.CompletedProcess[str]:
    command = [
        sys.executable,
        "-I",
        "-B",
        str(AUDIT_SCRIPT),
        "--coverage",
        str(coverage),
        "--provenance",
        str(provenance),
        "--source-terms",
        str(source_terms),
        "--release-members",
        str(release_members),
        "--out",
        str(out),
        "--temp-dir",
        str(temp_dir),
    ]
    if extra:
        command.extend(extra)
    return subprocess.run(command, text=True, capture_output=True)


def read_metrics(path: Path) -> dict[tuple[str, str, str, str], int]:
    with path.open("r", encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        if reader.fieldnames != ["iso3", "level", "year", "metric", "value"]:
            fail(f"unexpected output header: {reader.fieldnames!r}")
        metrics: dict[tuple[str, str, str, str], int] = {}
        for row in reader:
            key = (row["iso3"], row["level"], row["year"], row["metric"])
            if key in metrics:
                fail(f"duplicate metric key: {key}")
            metrics[key] = int(row["value"])
    return metrics


def metric(
    metrics: dict[tuple[str, str, str, str], int],
    iso3: str,
    level: str,
    year: int | str,
    name: str,
) -> int:
    return metrics.get((iso3, level, str(year), name), 0)


def build_fixture(root: Path) -> dict[str, Path]:
    coverage = root / "coverage.csv"
    provenance = root / "provenance.csv"
    source_terms = root / "source_terms.csv"
    release_members = root / "release_members.csv"

    # AAA: ADM0 has 3 snapshot years; ADM1 has 2; ADM2 is an explicit zero-row
    # manifest/source-terms placeholder with no coverage or provenance rows.
    write_csv(
        coverage,
        ["iso3", "level", "year", "features"],
        [
            ["AAA", "ADM0", "2000", "4"],
            ["AAA", "ADM0", "2010", "3"],
            ["AAA", "ADM0", "2011", "2"],
            ["AAA", "ADM1", "2010", "5"],
            ["AAA", "ADM1", "2025", "2"],
        ],
    )
    write_csv(
        provenance,
        ["iso3", "level", "year", "geom_origin", "src_vintage", "features"],
        [
            # Literal 4-digit year same as snapshot.
            ["AAA", "ADM0", "2000", "official_actual", "2000", "1"],
            # Day-level same calendar year.
            ["AAA", "ADM0", "2000", "official_actual", "2000-05-01", "1"],
            # Mixed origin, earlier source year (inherited non-special).
            ["AAA", "ADM0", "2000", "dissolved_from_official", "1999", "1"],
            # Backfill with later source year (late source).
            ["AAA", "ADM0", "2000", "current_carried_back", "2020", "1"],
            # Month-level same calendar year.
            ["AAA", "ADM0", "2010", "official_actual", "2010-07", "1"],
            # Anchor row, later source year than snapshot.
            ["AAA", "ADM0", "2010", "official_via_gadm_anchor", "2022", "1"],
            # Unparseable text vintage (literal date text, not machine date).
            [
                "AAA",
                "ADM0",
                "2010",
                "official_actual",
                "Heard 2017-2019（AAD 测图）/ McDonald 2020（GA）",
                "1",
            ],
            # Backfill same-year rows: same calendar year is NOT a measurement.
            ["AAA", "ADM0", "2011", "current_carried_back", "2011", "2"],
            # Mixed official + later anchor for ADM1 2010.
            ["AAA", "ADM1", "2010", "official_actual", "2010", "4"],
            ["AAA", "ADM1", "2010", "official_via_gadm_anchor", "2018", "1"],
            # Anchor with earlier source year (2022 vintage reused for 2025).
            ["AAA", "ADM1", "2025", "official_via_gadm_anchor", "2022", "2"],
        ],
    )
    write_csv(
        source_terms,
        ["iso3", "level", "src_id", "src_name", "src_license", "rows"],
        [
            ["AAA", "ADM0", "SRC-AAA-1", "Source One", "CC BY 4.0", "5"],
            ["AAA", "ADM0", "SRC-AAA-2", "GADM 4.1", "GADM 学术/非商业限制", "2"],
            ["AAA", "ADM0", "SRC-AAA-3", "No licence source", "", "2"],
            ["AAA", "ADM1", "SRC-AAA-1", "Source One", "CC BY 4.0", "7"],
            # Zero-row placeholder entry mirrors the 11 published zero-row ADM2s.
            ["AAA", "ADM2", "", "", "", "0"],
        ],
    )
    write_csv(
        release_members,
        [
            "path",
            "bytes",
            "sha256",
            "n_rows",
            "iso3",
            "level",
            "years_covered",
            "area_sum_km2",
            "note",
        ],
        [
            ["countries/AAA/AAA_adm0_timeseries.parquet", "10", "a" * 64, "9", "AAA", "ADM0", "2000;2010;2011", "", ""],
            ["countries/AAA/AAA_adm1_timeseries.parquet", "10", "b" * 64, "7", "AAA", "ADM1", "2010;2025", "", ""],
            ["countries/AAA/AAA_adm2_timeseries.parquet", "10", "c" * 64, "0", "AAA", "ADM2", "", "", ""],
        ],
    )
    return {
        "coverage": coverage,
        "provenance": provenance,
        "source_terms": source_terms,
        "release_members": release_members,
    }


def test_synthetic(temp_root: Path) -> dict[str, object]:
    fixture_root = temp_root / "fixture"
    fixture_root.mkdir(parents=True, exist_ok=True)
    paths = build_fixture(fixture_root)
    out = fixture_root / "out.csv"
    result = run_audit(
        **paths,
        out=out,
        temp_dir=temp_root,
    )
    if result.returncode != 0:
        fail(f"synthetic valid run failed: {result.stdout} {result.stderr}")
    summary = json.loads(result.stdout)
    if summary.get("status") != "ok" or summary.get("feature_total") != 16:
        fail(f"unexpected synthetic summary: {summary}")
    metrics = read_metrics(out)

    # Day / month / literal 4-digit year / text granularity.
    if metric(metrics, "AAA", "ADM0", 2000, "feature_count") != 4:
        fail("ADM0 2000 feature_count mismatch")
    if metric(metrics, "AAA", "ADM0", 2000, "same_calendar_year_features") != 2:
        fail("literal-year + day same-year mismatch")
    if metric(metrics, "AAA", "ADM0", 2000, "vintage_day_features") != 1:
        fail("day granularity mismatch")
    if metric(metrics, "AAA", "ADM0", 2000, "earlier_source_year_features") != 1:
        fail("earlier source year mismatch")
    if metric(metrics, "AAA", "ADM0", 2000, "later_source_year_features") != 1:
        fail("later source year mismatch")
    if metric(metrics, "AAA", "ADM0", 2000, "backfill_features") != 1:
        fail("backfill 2000 mismatch")
    if metric(metrics, "AAA", "ADM0", 2000, "inherited_non_special_features") != 1:
        fail("inherited non-special mismatch")
    if metric(metrics, "AAA", "ADM0", 2000, "provenance_row_count") != 4:
        fail("multi-row provenance_row_count mismatch")
    if metric(metrics, "AAA", "ADM0", 2010, "same_calendar_year_features") != 1:
        fail("month same-year mismatch")
    if metric(metrics, "AAA", "ADM0", 2010, "vintage_month_features") != 1:
        fail("month granularity mismatch")
    if metric(metrics, "AAA", "ADM0", 2010, "anchor_features") != 1:
        fail("anchor 2010 mismatch")
    if metric(metrics, "AAA", "ADM0", 2010, "unparsed_vintage_features") != 1:
        fail("unparsed text mismatch")
    if metric(metrics, "AAA", "ADM0", 2010, "vintage_text_features") != 1:
        fail("text granularity mismatch")
    if metric(metrics, "AAA", "ADM0", 2010, "non_same_calendar_year_features") != 2:
        fail("non-same 2010 mismatch")
    # Backfill same-year demonstrates same_calendar_year != measured.
    if metric(metrics, "AAA", "ADM0", 2011, "same_calendar_year_features") != 2:
        fail("backfill same-year mismatch")
    if metric(metrics, "AAA", "ADM0", 2011, "backfill_features") != 2:
        fail("backfill 2011 mismatch")
    # Mixed origins and anchor earlier-source on ADM1.
    if metric(metrics, "AAA", "ADM1", 2010, "provenance_row_count") != 2:
        fail("mixed provenance row count mismatch")
    if metric(metrics, "AAA", "ADM1", 2010, "same_calendar_year_features") != 4:
        fail("ADM1 same-year mismatch")
    if metric(metrics, "AAA", "ADM1", 2025, "earlier_source_year_features") != 2:
        fail("anchor earlier source mismatch")
    if metric(metrics, "AAA", "ADM1", 2025, "anchor_features") != 2:
        fail("anchor 2025 mismatch")

    # Zero-row file, group metrics, terms/licence coverage, missing anchors.
    if metric(metrics, "AAA", "ADM2", 0, "feature_total") != 0:
        fail("zero-row feature_total mismatch")
    if metric(metrics, "AAA", "ADM2", 0, "manifest_member_present") != 1:
        fail("zero-row manifest member missing")
    if metric(metrics, "AAA", "ADM2", 0, "manifest_zero_row_file") != 1:
        fail("zero-row flag mismatch")
    if metric(metrics, "AAA", "ADM2", 0, "source_terms_reconciles") != 1:
        fail("zero-row source terms reconciles mismatch")
    for anchor_year in (2000, 2010, 2020, 2025):
        if metric(metrics, "AAA", "ADM2", anchor_year, "anchor_year_missing") != 1:
            fail(f"zero-row missed anchor marker {anchor_year}")
    if metric(metrics, "AAA", "ADM0", 0, "feature_total") != 9:
        fail("ADM0 feature_total mismatch")
    if metric(metrics, "AAA", "ADM0", 0, "internal_missing_year_count") != 9:
        fail("ADM0 internal gap mismatch")
    if metric(metrics, "AAA", "ADM0", 0, "source_terms_distinct_source_ids") != 3:
        fail("distinct source ids mismatch")
    if metric(metrics, "AAA", "ADM0", 0, "source_terms_license_covered_features") != 7:
        fail("license covered mismatch")
    if metric(metrics, "AAA", "ADM0", 0, "source_terms_license_missing_features") != 2:
        fail("license missing mismatch")
    if metric(metrics, "AAA", "ADM0", 0, "source_terms_gadm_license_features") != 2:
        fail("GADM licence mismatch")
    if metric(metrics, "AAA", "ADM0", 2020, "anchor_year_missing") != 1:
        fail("ADM0 missing 2020 anchor")
    if metric(metrics, "AAA", "ADM0", 2000, "anchor_year_missing") != 0:
        fail("ADM0 present 2000 anchor wrongly missing")
    if metric(metrics, "AAA", "ADM1", 2000, "anchor_year_missing") != 1:
        fail("ADM1 missing 2000 anchor")
    if metric(metrics, "AAA", "ADM1", 2025, "anchor_year_missing") != 0:
        fail("ADM1 present 2025 anchor wrongly missing")

    # Error cases: each must fail and leave a sentinel output untouched.
    error_cases: list[tuple[str, Path, str]] = []
    with paths["release_members"].open("r", encoding="utf-8", newline="") as handle:
        base_manifest_rows = list(csv.reader(handle))

    def write_manifest_variant(name: str, mutate) -> Path:
        target = fixture_root / name
        rows = [list(row) for row in base_manifest_rows]
        mutate(rows)
        with target.open("w", encoding="utf-8", newline="") as handle:
            csv.writer(handle, lineterminator="\n").writerows(rows)
        return target

    def mutate_rows(rows: list[list[str]]) -> None:
        for row in rows[1:]:
            if row[0].endswith("AAA_adm0_timeseries.parquet"):
                row[3] = "99"

    def mutate_years(rows: list[list[str]]) -> None:
        for row in rows[1:]:
            if row[0].endswith("AAA_adm0_timeseries.parquet"):
                row[6] = "2000;2010"

    def drop_member(rows: list[list[str]]) -> None:
        rows[1:] = [row for row in rows[1:] if not row[0].endswith("AAA_adm1_timeseries.parquet")]

    error_cases.append(
        ("manifest_n_rows", write_manifest_variant("release_bad_rows.csv", mutate_rows), "manifest n_rows")
    )
    error_cases.append(
        (
            "manifest_years",
            write_manifest_variant("release_bad_years.csv", mutate_years),
            "manifest years_covered",
        )
    )
    error_cases.append(
        (
            "missing_member",
            write_manifest_variant("release_missing_member.csv", drop_member),
            "release manifest missing coverage groups",
        )
    )

    sentinel = fixture_root / "sentinel.csv"
    for case_name, bad_manifest, expected_error in error_cases:
        sentinel.write_text("KEEP\n", encoding="utf-8")
        bad_result = run_audit(
            coverage=paths["coverage"],
            provenance=paths["provenance"],
            source_terms=paths["source_terms"],
            release_members=bad_manifest,
            out=sentinel,
            temp_dir=temp_root,
        )
        if bad_result.returncode != 1 or expected_error not in bad_result.stderr:
            fail(f"error case {case_name} did not fail as expected: {bad_result.stderr}")
        if sentinel.read_text(encoding="utf-8") != "KEEP\n":
            fail(f"error case {case_name} overwrote existing output")

    # Non-coverage zero-row group with positive source-terms rows must fail.
    bad_terms = fixture_root / "source_terms_bad.csv"
    with paths["source_terms"].open("r", encoding="utf-8", newline="") as handle:
        term_rows = list(csv.reader(handle))
    for row in term_rows[1:]:
        if row and row[0] == "AAA" and row[1] == "ADM2":
            row[5] = "1"
    with bad_terms.open("w", encoding="utf-8", newline="") as handle:
        csv.writer(handle, lineterminator="\n").writerows(term_rows)
    sentinel.write_text("KEEP\n", encoding="utf-8")
    bad_terms_result = run_audit(
        coverage=paths["coverage"],
        provenance=paths["provenance"],
        source_terms=bad_terms,
        release_members=paths["release_members"],
        out=sentinel,
        temp_dir=temp_root,
    )
    if bad_terms_result.returncode != 1 or "non-coverage group has positive source-terms rows" not in bad_terms_result.stderr:
        fail(f"non-coverage positive terms did not fail: {bad_terms_result.stderr}")
    if sentinel.read_text(encoding="utf-8") != "KEEP\n":
        fail("non-coverage positive terms overwrote existing output")

    # Custom anchors option.
    custom_out = fixture_root / "custom_anchors.csv"
    custom_result = run_audit(
        **paths,
        out=custom_out,
        temp_dir=temp_root,
        extra=["--anchor-years", "2000,2026"],
    )
    if custom_result.returncode != 0:
        fail(f"custom anchor run failed: {custom_result.stderr}")
    custom_metrics = read_metrics(custom_out)
    if metric(custom_metrics, "AAA", "ADM2", 2026, "anchor_year_missing") != 1:
        fail("custom anchor 2026 missing not emitted")
    if metric(custom_metrics, "AAA", "ADM0", 2010, "anchor_year_missing") != 0:
        fail("custom anchors unexpectedly emitted 2010 missing")

    return {"synthetic_rows": len(metrics), "synthetic_errors": len(error_cases) + 1}


def parse_vintage_independent(value: str) -> tuple[str, int | None]:
    text = (value or "").strip()
    if not text:
        return "blank", None
    if re.fullmatch(r"[0-9]{4}", text):
        return "year", int(text)
    match = re.fullmatch(r"([0-9]{4})-([0-9]{2})", text)
    if match and 1 <= int(match.group(2)) <= 12:
        return "month", int(match.group(1))
    match = re.fullmatch(r"([0-9]{4})-([0-9]{2})-([0-9]{2})", text)
    if match and 1 <= int(match.group(2)) <= 12 and 1 <= int(match.group(3)) <= 31:
        return "day", int(match.group(1))
    return "text", None


def legacy_same_vintage_category(origin: str, vintage: str, year: int) -> bool:
    if any(token in origin.lower() for token in INHERITED_TOKENS):
        return False
    if re.fullmatch(r"[0-9]{4}", vintage) and int(vintage) == year:
        return True
    return False


def test_real_tables(site_root: Path, temp_root: Path) -> dict[str, object]:
    open_data = site_root / "open-data"
    coverage_path = open_data / "v1.1-country-year-coverage.csv"
    provenance_path = open_data / "v1.1-country-year-provenance.csv"
    source_terms_path = open_data / "v1.1-source-terms.csv"
    release_path = open_data / "v1.1-release-members.csv"
    for path in (coverage_path, provenance_path, source_terms_path, release_path):
        if not path.is_file():
            fail(f"real input missing: {path}")

    with coverage_path.open("r", encoding="utf-8-sig", newline="") as handle:
        coverage = list(csv.DictReader(handle))
    with provenance_path.open("r", encoding="utf-8-sig", newline="") as handle:
        provenance = list(csv.DictReader(handle))

    years_by_iso: dict[str, set[int]] = defaultdict(set)
    years_by_adm0: dict[str, set[int]] = defaultdict(set)
    for row in coverage:
        year = int(row["year"])
        years_by_iso[row["iso3"]].add(year)
        if row["level"].upper() == "ADM0":
            years_by_adm0[row["iso3"]].add(year)
    package_single = sum(1 for years in years_by_iso.values() if len(years) == 1)
    adm0_single = sum(1 for years in years_by_adm0.values() if len(years) == 1)
    if package_single != 89:
        fail(f"package single-snapshot count {package_single} != 89")
    if adm0_single != 90:
        fail(f"ADM0 single-year count {adm0_single} != 90")
    adm0_only = {
        iso
        for iso, years in years_by_adm0.items()
        if len(years) == 1 and len(years_by_iso[iso]) > 1
    }
    if adm0_only != {"ARM"}:
        fail(f"expected only ARM to differ between package-level 89 and ADM0-level 90: {adm0_only}")

    same_calendar = 0
    exact_year_same = 0
    legacy_same_category = 0
    month_same = 0
    day_same = 0
    anchor_same = 0
    backfill_same = 0
    for row in provenance:
        year = int(row["year"])
        features = int(row["features"])
        vintage = row["src_vintage"].strip()
        origin = row["geom_origin"].strip()
        granularity, parsed_year = parse_vintage_independent(vintage)
        if granularity in ("year", "month", "day"):
            if parsed_year == year:
                same_calendar += features
                if granularity == "month":
                    month_same += features
                elif granularity == "day":
                    day_same += features
            if granularity == "year" and parsed_year == year:
                exact_year_same += features
        if legacy_same_vintage_category(origin, vintage, year):
            legacy_same_category += features
        if origin == "official_via_gadm_anchor" and granularity == "year" and parsed_year == year:
            anchor_same += features
        if origin == "current_carried_back" and granularity == "year" and parsed_year == year:
            backfill_same += features

    if same_calendar != 506864:
        fail(f"same-calendar-year features {same_calendar} != 506864")
    if exact_year_same != 457395:
        fail(f"legacy exact-year same features {exact_year_same} != 457395")
    if legacy_same_category != 440572:
        fail(f"legacy same-vintage category features {legacy_same_category} != 440572")
    if exact_year_same - legacy_same_category != 16823:
        fail("legacy 457395 vs 440572 difference is not 16823")
    if anchor_same + backfill_same != exact_year_same - legacy_same_category:
        fail("legacy difference does not reconcile to same-year anchor + backfill")
    if same_calendar - exact_year_same != 49469:
        fail("same-calendar vs exact-year difference is not 49469")
    if month_same + day_same != same_calendar - exact_year_same:
        fail("same-calendar difference does not reconcile to month + day")
    if month_same != 485 or day_same != 48984:
        fail(f"month/day same-year counts unexpected: {month_same}/{day_same}")

    # Run the audit on real tables into a temporary output and verify key digits.
    real_out = temp_root / "real_temporal_quality.csv"
    result = run_audit(
        coverage=coverage_path,
        provenance=provenance_path,
        source_terms=source_terms_path,
        release_members=release_path,
        out=real_out,
        temp_dir=temp_root,
    )
    if result.returncode != 0:
        fail(f"real audit run failed: {result.stdout} {result.stderr}")
    summary = json.loads(result.stdout)
    expected_summary = {
        "status": "ok",
        "output_rows": 18100,
        "output_metrics": 31,
        "iso3_count": 244,
        "level_count": 4,
        "coverage_keys": 2300,
        "feature_total": 511244,
        "provenance_total": 511244,
        "same_calendar_year_features": 506864,
        "non_same_calendar_year_features": 4380,
        "manifest_country_members": 683,
        "source_terms_groups": 683,
    }
    for key, expected in expected_summary.items():
        if summary.get(key) != expected:
            fail(f"real summary {key}={summary.get(key)!r} != {expected!r}")
    metrics = read_metrics(real_out)

    def total(metric_name: str) -> int:
        return sum(
            value
            for (iso3, level, year, name), value in metrics.items()
            if name == metric_name
        )

    if total("anchor_features") != 16846:
        fail("real anchor features != 16846")
    if total("backfill_features") != 3848:
        fail("real backfill features != 3848")
    if total("later_source_year_features") != 1904:
        fail("real later source features != 1904")
    if total("earlier_source_year_features") != 2472:
        fail("real earlier source features != 2472")
    if total("non_special_later_source_features") != 501:
        fail("real non-special later source features != 501")
    if total("inherited_non_special_features") != 7:
        fail("real inherited non-special features != 7")
    if sum(1 for key in metrics if key[3] == "anchor_year_missing") != 2307:
        fail("real anchor_year_missing rows != 2307")
    if sum(
        1
        for (iso3, level, year, name), value in metrics.items()
        if name == "manifest_zero_row_file" and value == 1
    ) != 11:
        fail("real zero-row manifest files != 11")
    if metric(metrics, "MDA", "ADM1", 0, "source_terms_license_missing_features") != 2:
        fail("real MDA ADM1 blank licence != 2")
    if metric(metrics, "MDA", "ADM2", 0, "source_terms_license_missing_features") != 2:
        fail("real MDA ADM2 blank licence != 2")
    if metric(metrics, "MDA", "ADM1", 0, "multi_provenance_year_count") != 1:
        fail("real MDA ADM1 split provenance != 1")
    if metric(metrics, "MDA", "ADM2", 0, "multi_provenance_year_count") != 1:
        fail("real MDA ADM2 split provenance != 1")

    return {
        "package_single_snapshot": package_single,
        "adm0_single_year": adm0_single,
        "adm0_only_single_difference": sorted(adm0_only),
        "same_calendar_year_features": same_calendar,
        "legacy_exact_year_same": exact_year_same,
        "legacy_same_vintage_category": legacy_same_category,
        "legacy_difference_anchor_plus_backfill": exact_year_same - legacy_same_category,
        "calendar_minus_exact_month_plus_day": same_calendar - exact_year_same,
    }


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site-root", default=str(DEFAULT_SITE_ROOT))
    parser.add_argument(
        "--temp-dir",
        default=os.environ.get("GTAMAP_TEST_TMP") or tempfile.gettempdir(),
        help="temporary directory (default: GTAMAP_TEST_TMP or system temp)",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    temp_root = Path(args.temp_dir)
    temp_root.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix="a49_temporal_test_", dir=temp_root))
    try:
        synthetic = test_synthetic(work)
        real = test_real_tables(Path(args.site_root), work)
    except Exception as error:  # noqa: BLE001
        print(json.dumps({"status": "error", "error": str(error)}, ensure_ascii=False), file=sys.stderr)
        return 1
    finally:
        shutil.rmtree(work, ignore_errors=True)
    print(
        json.dumps(
            {"status": "ok", "synthetic": synthetic, "real": real},
            ensure_ascii=False,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
