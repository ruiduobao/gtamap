#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build public, per-country/year v1.1 coverage and provenance CSV files.

The generator reads the published country ZIP packages and the release manifest,
aggregates only observed snapshot-year records, and never emits local paths.
Outputs:
  open-data/v1.1-country-year-coverage.csv
  open-data/v1.1-country-year-provenance.csv

Usage:
  python -I build_country_year_coverage.py \
      --data-root <GTAMAP_DATA_ROOT> \
      --manifest <GTAMAP_MANIFEST_CSV> \
      --out-dir <SITE_OPEN_DATA_DIR> \
      --temp-dir <TEMP_DIR> \
      --evidence-dir <AUDITED_RELEASE_COVERAGE_DIR>
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import re
import struct
import sys
import tempfile
import zipfile
from collections import defaultdict
from pathlib import Path

import pyarrow.parquet as pq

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
PROVENANCE_HEADER = [
    "iso3",
    "level",
    "year",
    "geom_origin",
    "src_vintage",
    "features",
]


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
    if "path" not in header or "n_rows" not in header:
        fail("release manifest is missing path or n_rows")
    return [dict(zip(header, row)) for row in rows[start + 1 :] if row]


def read_country_manifest(data_root: Path) -> set[str]:
    path = data_root / "country_manifest.csv"
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        rows = list(csv.DictReader(handle))
    if not rows:
        fail("country_manifest.csv is empty")
    if "iso3" not in rows[0]:
        fail("country_manifest.csv is missing iso3")
    isos = [str(row["iso3"]).strip().upper() for row in rows]
    if any(not iso for iso in isos):
        fail("country_manifest.csv contains an empty iso3")
    if len(set(isos)) != len(isos):
        fail("country_manifest.csv contains duplicate iso3 values")
    return set(isos)


def level_from_digits(digits: str) -> str:
    return f"ADM{int(digits)}"


class BoundedSliceReader:
    """Read-only bounded file slice without ZipExtFile rewind."""

    def __init__(self, zip_path: Path, start: int, length: int):
        if start < 0 or length < 0:
            fail("invalid bounded ZIP slice")
        self._start = start
        self._length = length
        self._pos = 0
        self._handle = zip_path.open("rb")
        self._handle.seek(start)

    @property
    def closed(self) -> bool:
        return self._handle.closed

    def readable(self) -> bool:
        return True

    def writable(self) -> bool:
        return False

    def seekable(self) -> bool:
        return True

    def tell(self) -> int:
        return self._pos

    def seek(self, offset: int, whence: int = os.SEEK_SET) -> int:
        if whence == os.SEEK_SET:
            target = offset
        elif whence == os.SEEK_CUR:
            target = self._pos + offset
        elif whence == os.SEEK_END:
            target = self._length + offset
        else:
            fail("unsupported seek whence")
        if target < 0 or target > self._length:
            raise OSError("seek outside bounded ZIP member")
        self._pos = target
        self._handle.seek(self._start + target)
        return target

    def read(self, size: int = -1) -> bytes:
        remaining = self._length - self._pos
        if size is None or size < 0:
            wanted = remaining
        else:
            wanted = min(int(size), remaining)
        if wanted <= 0:
            return b""
        data = self._handle.read(wanted)
        self._pos += len(data)
        return data

    def readinto(self, buffer) -> int:
        data = self.read(len(buffer))
        buffer[: len(data)] = data
        return len(data)

    def close(self) -> None:
        if not self._handle.closed:
            self._handle.close()

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, traceback) -> None:
        self.close()


def zip_member_data_start(zip_path: Path, info: zipfile.ZipInfo) -> int:
    if info.flag_bits & 0x1:
        fail("encrypted ZIP member")
    with zip_path.open("rb") as handle:
        handle.seek(info.header_offset)
        header = handle.read(30)
    if len(header) != 30 or header[:4] != b"PK\x03\x04":
        fail("invalid ZIP local header")
    filename_len, extra_len = struct.unpack_from("<HH", header, 26)
    return info.header_offset + 30 + filename_len + extra_len


def member_stream(
    archive: zipfile.ZipFile, zip_path: Path, info: zipfile.ZipInfo
):
    if info.compress_type == zipfile.ZIP_STORED:
        return BoundedSliceReader(
            zip_path, zip_member_data_start(zip_path, info), info.file_size
        )
    return archive.open(info)


def verify_zip_members(
    zip_paths: dict[str, Path], expected_members: dict[tuple[str, str], int]
) -> set[tuple[str, str]]:
    seen: set[tuple[str, str]] = set()
    for iso, zip_path in zip_paths.items():
        with zipfile.ZipFile(zip_path) as archive:
            for name in archive.namelist():
                match = MEMBER_RE.fullmatch(name)
                if not match:
                    continue
                member_iso = match.group(1).upper()
                if member_iso != iso:
                    fail(f"member ISO mismatch in {iso} package")
                level = level_from_digits(match.group(2))
                if level not in LEVELS:
                    fail(f"unexpected level {level} in {iso} package")
                key = (iso, level)
                if key in seen:
                    fail(f"duplicate {level} member in {iso} package")
                if key not in expected_members:
                    fail(f"ZIP member missing from manifest: {iso} {level}")
                seen.add(key)
    if seen != set(expected_members):
        fail("ZIP member set differs from release manifest")
    return seen


def parse_manifest_expected(
    rows: list[dict[str, str]],
) -> tuple[dict[tuple[str, str], int], int, int]:
    expected: dict[tuple[str, str], int] = {}
    total_rows = 0
    for row in rows:
        match = MANIFEST_RE.fullmatch((row.get("path") or "").strip())
        if not match:
            continue
        iso = match.group(1).upper()
        member_iso = match.group(2).upper()
        if iso != member_iso:
            fail(f"release manifest has mismatched ISO in {iso} package")
        level = level_from_digits(match.group(3))
        key = (iso, level)
        if key in expected:
            fail(f"duplicate manifest entry for {iso} {level}")
        raw_rows = (row.get("n_rows") or "").strip()
        if not raw_rows:
            fail(f"missing n_rows for {iso} {level}")
        count = int(raw_rows)
        if count < 0:
            fail(f"negative n_rows for {iso} {level}")
        expected[key] = count
        total_rows += count
    return expected, len(expected), total_rows


def normalize_text(value: object, field_name: str) -> str:
    if value is None:
        return ""
    text = str(value).strip()
    if any(ord(char) < 32 for char in text):
        fail(f"control character in {field_name}")
    if "\\" in text or DRIVE_PATH_RE.search(text) or PRIVATE_PATH_RE.search(text):
        fail(f"path-like value in {field_name}")
    if len(text) > 120:
        fail(f"unexpectedly long value in {field_name}")
    return text


def normalize_year(value: object) -> int:
    if isinstance(value, bool) or value is None:
        fail("invalid null/boolean snapshot_year")
    if isinstance(value, float):
        if not value.is_integer():
            fail("non-integer snapshot_year")
        year = int(value)
    else:
        try:
            year = int(str(value).strip())
        except (TypeError, ValueError):
            fail("unparseable snapshot_year")
    if year < 1800 or year > 2200:
        fail(f"snapshot_year out of range: {year}")
    return year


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


def atomic_write_csv(
    path: Path,
    header: list[str],
    rows: list[list[object]],
    temp_dir: Path,
) -> None:
    if not path.parent.is_dir():
        fail(f"output directory does not exist: {path.parent}")
    if not temp_dir.is_dir():
        fail(f"temporary directory does not exist: {temp_dir}")
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=temp_dir)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as handle:
            writer = csv.writer(handle, lineterminator="\n")
            writer.writerow(header)
            writer.writerows(rows)
        os.replace(tmp_name, path)
    except BaseException:
        try:
            os.unlink(tmp_name)
        except FileNotFoundError:
            pass
        raise


def read_evidence_csv(path: Path, required_columns: set[str]) -> list[dict[str, str]]:
    if not path.is_file():
        fail(f"audited evidence CSV not found: {path.name}")
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        if reader.fieldnames is None:
            fail(f"evidence CSV has no header: {path.name}")
        missing = required_columns - set(reader.fieldnames)
        if missing:
            fail(f"evidence CSV {path.name} missing columns: {','.join(sorted(missing))}")
        rows = list(reader)
    if not rows:
        fail(f"evidence CSV is empty: {path.name}")
    return rows


def parse_nonnegative_int(value: object, field: str, allow_blank: bool = False) -> int | None:
    text = str(value or "").strip()
    if text == "":
        if allow_blank:
            return None
        fail(f"missing integer in {field}")
    try:
        number = int(text)
    except (TypeError, ValueError):
        fail(f"invalid integer in {field}")
    if number < 0:
        fail(f"negative integer in {field}")
    return number


def build_from_evidence(
    args: argparse.Namespace,
    expected_members: dict[tuple[str, str], int],
    manifest_total_rows: int,
    zip_paths: dict[str, Path],
):
    evidence_dir = Path(args.evidence_dir)
    coverage: dict[tuple[str, str, int], int] = defaultdict(int)
    provenance: dict[tuple[str, str, int, str, str], int] = defaultdict(int)
    detail_by_member: dict[tuple[str, str], int] = defaultdict(int)
    same_vintage_category_rows = 0
    inheritance_or_anchor_rows = 0
    other_or_unknown_rows = 0
    raw_src_vintage_exact_year_rows = 0
    empty_origin = 0
    empty_vintage = 0

    detail_rows = read_evidence_csv(
        evidence_dir / "country_origin_vintage_detail.csv",
        {"iso3", "level", "year", "geom_origin", "src_vintage", "rows"},
    )
    detail_total = 0
    for row in detail_rows:
        iso = str(row["iso3"]).strip().upper()
        level = str(row["level"]).strip().upper()
        year = normalize_year(row["year"])
        origin = normalize_text(row["geom_origin"], "geom_origin")
        vintage = normalize_text(row["src_vintage"], "src_vintage")
        count = parse_nonnegative_int(row["rows"], "detail rows")
        if level not in LEVELS or count == 0:
            fail("invalid provenance evidence row")
        key = (iso, level, year)
        provenance_key = (iso, level, year, origin, vintage)
        if provenance_key in provenance:
            fail("duplicate provenance evidence key")
        provenance[provenance_key] = count
        coverage[key] += count
        detail_by_member[(iso, level)] += count
        detail_total += count
        if origin == "":
            empty_origin += count
        if vintage == "":
            empty_vintage += count
        category = classify_provenance_category(origin, vintage, year)
        if category == "source_vintage_same_year":
            same_vintage_category_rows += count
        elif category == "inheritance_or_anchor":
            inheritance_or_anchor_rows += count
        else:
            other_or_unknown_rows += count
        if re.fullmatch(r"[0-9]{4}", vintage) and int(vintage) == year:
            raw_src_vintage_exact_year_rows += count

    package_rows = read_evidence_csv(
        evidence_dir / "country_package_level_year.csv",
        {"iso3", "level", "year", "file_status", "rows"},
    )
    package_positive_total = 0
    package_positive_keys: set[tuple[str, str, int]] = set()
    for row in package_rows:
        iso = str(row["iso3"]).strip().upper()
        level = str(row["level"]).strip().upper()
        year = normalize_year(row["year"])
        status = str(row["file_status"] or "").strip()
        count = parse_nonnegative_int(row["rows"], "package/year rows", allow_blank=True)
        if status == "ok":
            if count is None:
                fail("readable package/year evidence has blank row count")
            if count > 0:
                key = (iso, level, year)
                if key in package_positive_keys or coverage.get(key) != count:
                    fail("package/year evidence does not reconcile with provenance")
                package_positive_keys.add(key)
                package_positive_total += count
        elif count is not None and count > 0:
            fail("non-readable package/year evidence contains positive rows")
    if package_positive_keys != set(coverage):
        fail("positive package/year and provenance key sets differ")
    if package_positive_total != detail_total:
        fail("package/year evidence row total differs from provenance")

    inventory_rows = read_evidence_csv(
        evidence_dir / "country_file_inventory.csv",
        {"iso3", "level", "status", "metadata_rows", "missing_columns"},
    )
    inventory_members: dict[tuple[str, str], int] = {}
    required = {"snapshot_year", "geom_origin", "src_vintage"}
    for row in inventory_rows:
        if str(row["status"] or "").strip() != "ok":
            continue
        iso = str(row["iso3"]).strip().upper()
        level = str(row["level"]).strip().upper()
        key = (iso, level)
        metadata_rows = parse_nonnegative_int(row["metadata_rows"], "inventory metadata_rows")
        if key in inventory_members:
            fail("duplicate readable member in file inventory")
        if key not in expected_members or metadata_rows != expected_members[key]:
            fail("file inventory metadata_rows differs from release manifest")
        missing_columns = {
            item.strip()
            for item in str(row["missing_columns"] or "").split(";")
            if item.strip()
        }
        if metadata_rows > 0 and required & missing_columns:
            fail(f"positive member lacks required provenance columns: {iso} {level}")
        if metadata_rows == 0 and detail_by_member.get(key, 0) != 0:
            fail("zero-row inventory member has positive provenance evidence")
        if metadata_rows > 0 and detail_by_member.get(key, 0) != metadata_rows:
            fail("file inventory metadata_rows differs from provenance evidence")
        inventory_members[key] = metadata_rows
    if len(inventory_members) != len(expected_members):
        fail("readable file inventory count differs from release manifest")
    if detail_total != manifest_total_rows or detail_total != args.expect_rows:
        fail("audited evidence row total differs from release manifest")
    if same_vintage_category_rows + inheritance_or_anchor_rows + other_or_unknown_rows != detail_total:
        fail("audited evidence provenance-category split does not close")

    seen_members = verify_zip_members(zip_paths, expected_members)
    summary = {
        "mode": "audited_csv",
        "same_vintage_category_rows": same_vintage_category_rows,
        "inheritance_or_anchor_rows": inheritance_or_anchor_rows,
        "other_or_unknown_rows": other_or_unknown_rows,
        "raw_src_vintage_exact_year_rows": raw_src_vintage_exact_year_rows,
        "empty_geom_origin_rows": empty_origin,
        "empty_src_vintage_rows": empty_vintage,
    }
    return coverage, provenance, seen_members, detail_total, summary


def build(args: argparse.Namespace) -> dict[str, int]:
    data_root = Path(args.data_root)
    manifest_path = Path(args.manifest)
    out_dir = Path(args.out_dir)
    temp_dir = Path(args.temp_dir)
    countries_dir = data_root / "countries"
    if not countries_dir.is_dir():
        fail("countries directory not found under --data-root")
    if not manifest_path.is_file():
        fail("--manifest file not found")
    if not out_dir.is_dir():
        fail("--out-dir does not exist")
    temp_dir.mkdir(parents=True, exist_ok=True)
    if args.evidence_dir and not Path(args.evidence_dir).is_dir():
        fail("--evidence-dir does not exist")

    expected_isos = read_country_manifest(data_root)
    manifest_rows = read_release_manifest(manifest_path)
    expected_members, manifest_files, manifest_total_rows = parse_manifest_expected(manifest_rows)

    zip_paths = {
        match.group(1).upper(): path
        for path in countries_dir.glob("*.zip")
        if (match := ZIP_RE.fullmatch(path.name))
    }
    if set(zip_paths) != expected_isos:
        missing_zips = sorted(expected_isos - set(zip_paths))
        extra_zips = sorted(set(zip_paths) - expected_isos)
        fail(f"ZIP/package set mismatch: missing={missing_zips[:5]} extra={extra_zips[:5]}")

    coverage: dict[tuple[str, str, int], int] = defaultdict(int)
    provenance: dict[tuple[str, str, int, str, str], int] = defaultdict(int)
    seen_members: set[tuple[str, str]] = set()
    total_rows = 0
    same_vintage_category_rows = 0
    inheritance_or_anchor_rows = 0
    other_or_unknown_rows = 0
    raw_src_vintage_exact_year_rows = 0
    empty_geom_origin_rows = 0
    empty_src_vintage_rows = 0
    mode = "direct_packages"

    if args.evidence_dir:
        (
            coverage,
            provenance,
            seen_members,
            total_rows,
            evidence_stats,
        ) = build_from_evidence(
            args,
            expected_members,
            manifest_total_rows,
            zip_paths,
        )
        raw_src_vintage_exact_year_rows = evidence_stats["raw_src_vintage_exact_year_rows"]
        same_vintage_category_rows = evidence_stats["same_vintage_category_rows"]
        inheritance_or_anchor_rows = evidence_stats["inheritance_or_anchor_rows"]
        other_or_unknown_rows = evidence_stats["other_or_unknown_rows"]
        empty_geom_origin_rows = evidence_stats["empty_geom_origin_rows"]
        empty_src_vintage_rows = evidence_stats["empty_src_vintage_rows"]
        mode = evidence_stats["mode"]
    else:
        for iso in sorted(zip_paths):
            with zipfile.ZipFile(zip_paths[iso]) as archive:
                members: dict[str, zipfile.ZipInfo] = {}
                for info in archive.infolist():
                    match = MEMBER_RE.fullmatch(info.filename)
                    if not match:
                        continue
                    member_iso = match.group(1).upper()
                    if member_iso != iso:
                        fail(f"member ISO mismatch in {iso} package")
                    level = level_from_digits(match.group(2))
                    if level not in LEVELS:
                        fail(f"unexpected level {level} in {iso} package")
                    if level in members:
                        fail(f"duplicate {level} member in {iso} package")
                    members[level] = info

                for level, info in sorted(members.items(), key=lambda item: LEVELS.index(item[0])):
                    key = (iso, level)
                    if key not in expected_members:
                        fail(f"member missing from release manifest: {iso} {level}")
                    seen_members.add(key)
                    stream = member_stream(archive, zip_paths[iso], info)
                    try:
                        parquet = pq.ParquetFile(stream, pre_buffer=False)
                        names = set(parquet.schema_arrow.names)
                        required = {"snapshot_year", "geom_origin", "src_vintage"}
                        missing_columns = required - names
                        metadata_rows = parquet.metadata.num_rows
                        if missing_columns and metadata_rows > 0:
                            fail(
                                f"required columns missing in {iso} {level}: "
                                + ",".join(sorted(missing_columns))
                            )
                        requested_columns = sorted(required & names)
                        counted_rows = 0
                        for batch in parquet.iter_batches(
                            batch_size=65536,
                            columns=requested_columns,
                            use_threads=False,
                        ):
                            data = batch.to_pydict()
                            years = data["snapshot_year"]
                            origins = data["geom_origin"]
                            vintages = data["src_vintage"]
                            for index, raw_year in enumerate(years):
                                year = normalize_year(raw_year)
                                origin = normalize_text(origins[index], "geom_origin")
                                vintage = normalize_text(vintages[index], "src_vintage")
                                coverage[(iso, level, year)] += 1
                                provenance[(iso, level, year, origin, vintage)] += 1
                                if origin == "":
                                    empty_geom_origin_rows += 1
                                if vintage == "":
                                    empty_src_vintage_rows += 1
                                category = classify_provenance_category(
                                    origin, vintage, year
                                )
                                if category == "source_vintage_same_year":
                                    same_vintage_category_rows += 1
                                elif category == "inheritance_or_anchor":
                                    inheritance_or_anchor_rows += 1
                                else:
                                    other_or_unknown_rows += 1
                                if re.fullmatch(r"[0-9]{4}", vintage) and int(vintage) == year:
                                    raw_src_vintage_exact_year_rows += 1
                                counted_rows += 1
                    finally:
                        stream.close()
                    if counted_rows != metadata_rows:
                        fail(f"row count differs from parquet metadata in {iso} {level}")
                    if counted_rows != expected_members[key]:
                        fail(f"row count differs from release manifest in {iso} {level}")
                    total_rows += counted_rows

    if seen_members != set(expected_members):
        missing = sorted(set(expected_members) - seen_members)
        fail(f"release manifest members not found in ZIPs: {missing[:5]}")

    package_count = len(zip_paths)
    file_count = len(seen_members)
    if package_count != args.expect_packages:
        fail(f"package count {package_count} != expected {args.expect_packages}")
    if file_count != args.expect_files or manifest_files != args.expect_files:
        fail(
            f"parquet file count mismatch: zip={file_count} "
            f"manifest={manifest_files} expected={args.expect_files}"
        )
    if total_rows != args.expect_rows or manifest_total_rows != args.expect_rows:
        fail(
            f"row count mismatch: read={total_rows} "
            f"manifest={manifest_total_rows} expected={args.expect_rows}"
        )
    if sum(coverage.values()) != total_rows or sum(provenance.values()) != total_rows:
        fail("aggregation total does not match input row count")
    if same_vintage_category_rows + inheritance_or_anchor_rows + other_or_unknown_rows != total_rows:
        fail("provenance-category split does not close")
    if (
        raw_src_vintage_exact_year_rows < 0
        or raw_src_vintage_exact_year_rows > total_rows
    ):
        fail("raw src_vintage exact-year count is invalid")

    coverage_rows = [
        [iso, level, year, count]
        for (iso, level, year), count in sorted(
            coverage.items(),
            key=lambda item: (item[0][0], LEVELS.index(item[0][1]), item[0][2]),
        )
        if count > 0
    ]
    provenance_rows = [
        [iso, level, year, origin, vintage, count]
        for (iso, level, year, origin, vintage), count in sorted(
            provenance.items(),
            key=lambda item: (
                item[0][0],
                LEVELS.index(item[0][1]),
                item[0][2],
                item[0][3],
                item[0][4],
            ),
        )
        if count > 0
    ]

    if sum(row[3] for row in coverage_rows) != total_rows:
        fail("coverage output does not preserve row total")
    if sum(row[5] for row in provenance_rows) != total_rows:
        fail("provenance output does not preserve row total")

    atomic_write_csv(
        out_dir / "v1.1-country-year-coverage.csv",
        COVERAGE_HEADER,
        coverage_rows,
        temp_dir,
    )
    atomic_write_csv(
        out_dir / "v1.1-country-year-provenance.csv",
        PROVENANCE_HEADER,
        provenance_rows,
        temp_dir,
    )
    return {
        "status": "ok",
        "mode": mode,
        "packages": package_count,
        "parquet_files": file_count,
        "rows": total_rows,
        "coverage_rows": len(coverage_rows),
        "provenance_rows": len(provenance_rows),
        "src_vintage_exact_year_rows": raw_src_vintage_exact_year_rows,
        "same_vintage_category_rows": same_vintage_category_rows,
        "inheritance_or_anchor_rows": inheritance_or_anchor_rows,
        "other_or_unknown_rows": other_or_unknown_rows,
        "empty_geom_origin_rows": empty_geom_origin_rows,
        "empty_src_vintage_rows": empty_src_vintage_rows,
    }


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", required=True, help="v1.1 data directory")
    parser.add_argument("--manifest", required=True, help="v1.1 release manifest CSV")
    parser.add_argument("--out-dir", required=True, help="site open-data directory")
    parser.add_argument("--temp-dir", required=True, help="directory for atomic staging files")
    parser.add_argument(
        "--evidence-dir",
        help="audited release-coverage CSV directory; bypasses full package reads",
    )
    parser.add_argument("--expect-packages", type=int, default=244)
    parser.add_argument("--expect-files", type=int, default=683)
    parser.add_argument("--expect-rows", type=int, default=511244)
    return parser.parse_args()


def main() -> int:
    try:
        summary = build(parse_args())
    except Exception as error:  # noqa: BLE001 - report failure without writing outputs
        print(json.dumps({"status": "error", "error": str(error)}, ensure_ascii=False), file=sys.stderr)
        return 1
    print(json.dumps(summary, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
