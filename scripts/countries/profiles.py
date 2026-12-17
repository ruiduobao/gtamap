"""Load compact country profiles from the published v1.1 indexes.

Source licenses are the per-source strings recorded in the source-terms index;
these statements do not establish a license for a whole country package.
"""

import csv
import json
import re
from pathlib import Path
from urllib.parse import urlsplit


_ISO = re.compile(r"[A-Z]{3}\Z")
_SHA256 = re.compile(r"[0-9a-f]{64}\Z")
_LEVELS = ("0", "1", "2", "3")


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate JSON key: {key!r}")
        result[key] = value
    return result


def _csv_rows(path, fields):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        if reader.fieldnames is None or len(reader.fieldnames) != len(set(reader.fieldnames)):
            raise ValueError(f"invalid CSV header: {path}")
        if not set(fields).issubset(reader.fieldnames):
            raise ValueError(f"missing columns in {path}: {sorted(set(fields) - set(reader.fieldnames))}")
        for line, row in enumerate(reader, 2):
            if None in row or any(value is None for value in row.values()):
                raise ValueError(f"invalid CSV row {path}:{line}")
            yield row


def _iso(value):
    if not isinstance(value, str) or not _ISO.fullmatch(value):
        raise ValueError(f"invalid ISO3: {value!r}")
    return value


def _index(rows, label):
    result = {}
    for row in rows:
        iso = _iso(row["iso3"])
        if iso in result:
            raise ValueError(f"duplicate {label} ISO3: {iso}")
        result[iso] = row
    return result


def _bytes(value, label):
    if isinstance(value, str) and re.fullmatch(r"[0-9]+", value):
        value = int(value)
    if type(value) is not int or value <= 0:
        raise ValueError(f"invalid {label} bytes: {value!r}")
    return value


def _http_url(value):
    if not isinstance(value, str) or value != value.strip() or any(c.isspace() or ord(c) < 32 for c in value):
        return False
    try:
        parts = urlsplit(value)
        return parts.scheme in ("http", "https") and bool(parts.hostname) and not parts.username and not parts.password and parts.port != 0
    except ValueError:
        return False


def _country_names(path):
    """Read the maintained snapshot as data, without executing JavaScript."""
    text = path.read_text(encoding="utf-8-sig")
    match = re.search(r"window\.GTAMAP_COUNTRIES\s*=\s*(\[.*?\])\s*;", text, re.DOTALL)
    if not match:
        raise ValueError(f"country name snapshot missing or invalid: {path}")
    entries = json.loads(match.group(1), object_pairs_hook=_unique_object)
    if not isinstance(entries, list):
        raise ValueError("invalid country name snapshot")
    names = {}
    for entry in entries:
        if not isinstance(entry, dict) or not isinstance(entry.get("i"), str):
            raise ValueError("invalid country name entry")
        iso = entry["i"]
        if iso in names:
            raise ValueError(f"duplicate country name: {iso}")
        en, zh = entry.get("en"), entry.get("zh")
        if not isinstance(en, str) or not en.strip() or not isinstance(zh, str):
            raise ValueError(f"invalid country names: {iso}")
        names[iso] = (en.strip(), zh.strip() or None)
    return names


def _levels(value, iso):
    if not isinstance(value, dict) or set(value) != set(_LEVELS):
        raise ValueError(f"invalid levels for {iso}")
    result = {}
    for level in _LEVELS:
        item = value[level]
        if not isinstance(item, dict) or set(item) != {"status", "rows", "years"}:
            raise ValueError(f"invalid level {iso}/{level}")
        status, rows, years = item["status"], item["rows"], item["years"]
        if not isinstance(years, list) or any(type(year) is not int for year in years):
            raise ValueError(f"invalid years for {iso}/{level}")
        if len(years) != len(set(years)):
            raise ValueError(f"duplicate years for {iso}/{level}")
        if status == "features":
            valid = type(rows) is int and rows > 0 and bool(years)
        elif status == "zero_rows_file":
            valid = type(rows) is int and rows == 0 and not years
        elif status == "no_file":
            valid = rows is None and not years
        else:
            valid = False
        if not valid:
            raise ValueError(f"invalid status/rows/years for {iso}/{level}")
        result[level] = {"status": status, "rows": rows, "years": list(years)}
    return result


def load_profiles(source_root: Path) -> tuple[str, list[dict]]:
    """Return the release version and ISO-sorted, validated profile records."""
    root = Path(source_root)
    with (root / "assets/country-coverage.json").open(encoding="utf-8-sig") as stream:
        coverage = json.load(stream, object_pairs_hook=_unique_object)
    if not isinstance(coverage, dict) or not isinstance(coverage.get("release_version"), str) or not coverage["release_version"].strip():
        raise ValueError("invalid coverage release_version")
    countries = coverage.get("countries")
    if not isinstance(countries, dict):
        raise ValueError("invalid coverage countries")
    for iso in countries:
        _iso(iso)
    manifests = _index(_csv_rows(root / "data/country_manifest.csv", ("iso3", "zip_bytes", "entity_type", "label_cn", "label_en")), "manifest")
    packages = _index(_csv_rows(root / "open-data/v1.1-country-packages.csv", ("iso3", "entity_type", "zip_bytes", "zip_sha256", "download_url")), "package")
    keys = set(countries)
    if len(keys) != 244 or set(manifests) != keys or set(packages) != keys:
        raise ValueError("coverage, manifest and package ISO3 sets must match exactly 244 keys")

    sources = {iso: set() for iso in keys}
    source_keys = set()
    for row in _csv_rows(root / "open-data/v1.1-source-terms.csv", ("iso3", "level", "src_id", "src_name", "src_license", "rows")):
        iso = _iso(row["iso3"])
        if iso not in keys or row["level"] not in ("ADM0", "ADM1", "ADM2", "ADM3"):
            raise ValueError(f"invalid source country or level: {iso}/{row['level']}")
        source_keys.add(iso)
        name, license_text = row["src_name"].strip(), row["src_license"].strip()
        if name:
            sources[iso].add((name, license_text or ""))
    if source_keys != keys:
        raise ValueError("source terms ISO3 set does not match country keys")

    names = _country_names(root / "assets/js/countries.js")
    profiles = []
    for iso in sorted(keys):
        country, manifest, package = countries[iso], manifests[iso], packages[iso]
        if not isinstance(country, dict):
            raise ValueError(f"invalid coverage record: {iso}")
        size = _bytes(country.get("zip_bytes"), iso)
        if size != _bytes(manifest["zip_bytes"], iso) or size != _bytes(package["zip_bytes"], iso):
            raise ValueError(f"package byte mismatch: {iso}")
        entity_type = manifest["entity_type"]
        if entity_type not in ("country", "region") or entity_type != package["entity_type"]:
            raise ValueError(f"entity type mismatch: {iso}")
        snapshot_en, snapshot_zh = names.get(iso, (None, None))
        name = manifest["label_en"].strip() or snapshot_en or country.get("name")
        if not isinstance(name, str) or not name.strip() or name.strip().upper() == iso or "*" in name:
            raise ValueError(f"invalid name: {iso}")
        name_zh = manifest["label_cn"].strip() or snapshot_zh
        sha256, download_url = package["zip_sha256"], package["download_url"]
        if not _SHA256.fullmatch(sha256) or not _http_url(download_url):
            raise ValueError(f"invalid package checksum or URL: {iso}")
        lower = iso.lower()
        profiles.append({
            "release_version": coverage["release_version"],
            "iso3": iso,
            "name": name,
            "name_zh": name_zh,
            "entity_type": entity_type,
            "page_url": f"/countries/{lower}/",
            "api_url": f"/api/v1/countries/{lower}.json",
            "package": {"download_url": download_url, "bytes": size, "sha256": sha256},
            "levels": _levels(country.get("levels"), iso),
            "sources": [{"name": name, "url": None, "license": license_text or None} for name, license_text in sorted(sources[iso])],
        })
    return coverage["release_version"], profiles
