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


def _load_zip_contents(root: Path) -> dict:
    """Read the observed ZIP central-directory member names when available."""
    path = root / "data/country_zip_contents.json"
    if not path.is_file():
        return {}
    with path.open(encoding="utf-8-sig") as stream:
        payload = json.load(stream)
    countries = payload.get("countries") if isinstance(payload, dict) else None
    if not isinstance(countries, dict):
        return {}
    result = {}
    for iso, names in countries.items():
        if isinstance(iso, str) and isinstance(names, list) and all(isinstance(n, str) for n in names):
            result[iso] = names
    return result


def _load_release_members(root: Path) -> dict:
    """Index trusted multi-year layer members from the release manifest."""
    path = root / "open-data/v1.1-release-members.csv"
    if not path.is_file():
        return {}
    with path.open(encoding="utf-8-sig", newline="") as stream:
        lines = [line for line in stream if not line.lstrip().startswith("#")]
    reader = csv.DictReader(lines)
    if reader.fieldnames is None or not {"path", "bytes", "sha256", "n_rows", "level"}.issubset(reader.fieldnames):
        return {}
    result = {}
    for row in reader:
        if None in row or any(value is None for value in row.values()):
            continue
        raw_path = row["path"].replace("\\", "/")
        match = re.fullmatch(r"countries/([A-Z]{3})/([A-Z]{3})_adm([0-3])_timeseries\.parquet", raw_path)
        if not match or match.group(1) != match.group(2):
            continue
        iso, _, level = match.groups()
        try:
            size = int(row["bytes"])
            n_rows = int(row["n_rows"])
            years = sorted({int(y) for y in row["years_covered"].split(";") if y.strip()})
        except (TypeError, ValueError):
            continue
        if not _SHA256.fullmatch(row["sha256"].strip()) or size <= 0:
            continue
        result[(iso, level)] = {
            "name": raw_path.rsplit("/", 1)[1],
            "url": f"https://data.gtamapdata.org/data/packages/v1.1/{raw_path}",
            "bytes": size,
            "sha256": row["sha256"].strip(),
            "n_rows": n_rows,
            "years": years,
        }
    return result


def _load_raw_years(root: Path):
    """Return {(iso, level): set(years)} from the geometry index, or None if absent."""
    path = root / "assets/data/raw-geometry/v1/index.json"
    if not path.is_file():
        return None
    with path.open(encoding="utf-8-sig") as stream:
        payload = json.load(stream)
    files = payload.get("files") if isinstance(payload, dict) else None
    if not isinstance(files, list):
        return None
    result = {}
    for entry in files:
        if not isinstance(entry, dict):
            continue
        iso, level, year = entry.get("iso3"), entry.get("level"), entry.get("year")
        if isinstance(iso, str) and isinstance(level, str) and type(year) is int:
            result.setdefault((iso, level.lower()), set()).add(year)
    return result


def _package_notes(root: Path, iso: str) -> dict:
    """Link only package-note files that actually exist in the source tree."""
    links = {}
    for kind, ext in (("md", ".md"), ("json", ".json")):
        rel = f"open-data/package-notes/{iso}{ext}"
        if (root / rel).is_file():
            links[kind] = "/" + rel
    return links


def _load_revisions(root: Path, iso: str) -> list:
    """Load published, non-frozen revision references as additive API fields."""
    if iso != "EST":
        return []
    path = root / "open-data/v1.1-est-geometry-erratum-release-manifest.json"
    if not path.is_file():
        return []
    with path.open(encoding="utf-8-sig") as stream:
        payload = json.load(stream)
    if not isinstance(payload, dict) or payload.get("release_id") != "v1.1-est-geometry-erratum":
        return []
    if payload.get("status") != "published_verified":
        return []
    assets = payload.get("assets")
    if not isinstance(assets, list):
        return []
    by_role = {a.get("role"): a for a in assets if isinstance(a, dict)}
    selected = []
    for role in ("revised_est_country_package", "standalone_revised_adm1_layer"):
        asset = by_role.get(role)
        if not isinstance(asset, dict) or asset.get("state") != "uploaded":
            return []
        url, sha256, size = asset.get("url"), asset.get("sha256"), asset.get("bytes")
        if not _http_url(url) or not _SHA256.fullmatch(str(sha256)) or _bytes(size, role) <= 0:
            return []
        selected.append({"role": role, "scope": asset.get("scope"), "url": url,
                         "bytes": size, "sha256": sha256})
    frozen = payload.get("frozen_original")
    if not isinstance(frozen, dict):
        frozen_multi = payload.get("frozen_originals") or {}
        frozen = frozen_multi.get("object") if isinstance(frozen_multi, dict) else {}
    original = frozen if isinstance(frozen, dict) else {}
    if not _http_url(original.get("url")) or not _SHA256.fullmatch(str(original.get("sha256"))):
        return []
    revised = by_role["revised_est_country_package"]
    package = selected[0]
    return [{
        "release_id": payload["release_id"],
        "parent_release_id": payload.get("parent_release_id", "v1.1"),
        "status": payload["status"],
        "release_date": payload.get("release_date"),
        "manifest_url": "/open-data/v1.1-est-geometry-erratum-release-manifest.json",
        "release_notes_url": payload.get("release_notes_url") or payload.get("github_release_url"),
        "github_release_url": payload.get("github_release_url"),
        "levels": revised.get("levels"),
        "snapshot_count": revised.get("snapshot_count"),
        "snapshot_years": revised.get("snapshot_years"),
        "row_counts": revised.get("row_counts"),
        "changed_members": revised.get("changed_members"),
        "added_members": revised.get("added_members"),
        "adm1_fix": revised.get("adm1_fix"),
        "assets": selected,
        "original_package": {
            "url": original["url"],
            "bytes": int(original["bytes"]),
            "sha256": original["sha256"],
            "modified_by_this_revision": False,
        },
        "raw_preview_scope_note": (
            "Old exact-year raw-geometry preview links and offsets apply only to the frozen "
            "original v1.1 EST package, not to the revised ZIP or standalone ADM1 layer."
        ),
    }]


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
    zip_contents = _load_zip_contents(root)
    release_members = _load_release_members(root)
    raw_years = _load_raw_years(root)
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
        revisions = _load_revisions(root, iso)
        levels = _levels(country.get("levels"), iso)
        actual_members = zip_contents.get(iso)
        trusted_members = {}
        for level in _LEVELS:
            member = release_members.get((iso, level))
            cov = levels[level]
            if not member or cov["status"] != "features":
                continue
            if not (member["n_rows"] == cov["rows"] and member["years"] == sorted(cov["years"])):
                continue
            if actual_members is not None and member["name"] not in actual_members:
                continue
            trusted_members[level] = member
        level_raw_years = {}
        for level in _LEVELS:
            # Only advertise exact-year preview links when the source tree
            # actually carries the raw-geometry index (the staged release does;
            # sparse checkouts may omit it and must not emit dead links).
            years = sorted(raw_years.get((iso, "adm" + level), set())) if raw_years is not None else []
            level_raw_years[level] = years
        profiles.append({
            "release_version": coverage["release_version"],
            "iso3": iso,
            "name": name,
            "name_zh": name_zh,
            "entity_type": entity_type,
            "page_url": f"/countries/{lower}/",
            "api_url": f"/api/v1/countries/{lower}.json",
            "package": {"download_url": download_url, "bytes": size, "sha256": sha256},
            "levels": levels,
            "sources": [{"name": name, "url": None, "license": license_text or None} for name, license_text in sorted(sources[iso])],
            "_members": trusted_members,
            "_raw_years": level_raw_years,
            "_zip_members": actual_members,
            "_package_notes": _package_notes(root, iso),
            **({"revisions": revisions} if revisions else {}),
        })
    return coverage["release_version"], profiles
