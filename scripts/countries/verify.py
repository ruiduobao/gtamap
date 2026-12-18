#!/usr/bin/env python3
"""Verify generated country pages and APIs against the published release metadata.

Usage: python -I -B verify.py --source-root REPO --output-root DIST
The output-root must be a complete staged site tree (the deployment staging
script copies static assets before running build.py). For a standalone smoke
build produced by build.py into an empty directory, add --allow-source-fallback.
This verifier reads local files only and does not write to either tree.
"""
import argparse
import csv
import json
import re
import sys
import xml.etree.ElementTree as ET
from collections import Counter
from html.parser import HTMLParser
from functools import lru_cache
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit

LANGS = ('en','zh','ja','fr','ko','pt','de','hi','es')
HTML_LANG = {'en':'en','zh':'zh-CN','ja':'ja','fr':'fr','ko':'ko','pt':'pt-BR','de':'de','hi':'hi','es':'es'}
LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/"
LICENSE_ID = "CC-BY-4.0"
YEAR_PROVENANCE_PATH = "/open-data/v1.1-country-year-provenance.csv"
# Han ideographs, including extensions B-H and compatibility supplements.
HAN_RE = re.compile(
    "[\u3005\u3007\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff"
    "\U00020000-\U0002a6df\U0002a700-\U0002ebef"
    "\U0002f800-\U0002fa1f\U00030000-\U000323af]"
)
COUNTRY_PAGE_PATH_RE = re.compile(r"^/countries/(?:[a-z]{2}/)?[a-z]{3}/$")


class VerificationError(Exception):
    pass


def require(condition, message):
    if not condition:
        raise VerificationError(message)


def norm_text(value):
    return " ".join(str(value).split())


def iter_json_strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for key, item in value.items():
            if isinstance(key, str):
                yield key
            yield from iter_json_strings(item)
    elif isinstance(value, list):
        for item in value:
            yield from iter_json_strings(item)


def check_no_han(page, path_label):
    candidates = list(page.text) + list(page.attrs_text)
    for block in page.jsonld:
        candidates.extend(iter_json_strings(block))
    for value in candidates:
        if HAN_RE.search(value):
            raise VerificationError(f"{path_label}: untranslated Han characters in visible/attribute/JSON-LD text")


def check_license_metadata(page, base_url, path_label):
    license_links = {urljoin(base_url, href) for href in page.license_links}
    require(license_links == {LICENSE_URL},
            f"{path_label}: expected exactly one machine-readable CC BY 4.0 license link, got {sorted(license_links)}")
    anchor_links = {urljoin(base_url, href) for href in page.links}
    require(LICENSE_URL in anchor_links, f"{path_label}: clickable CC BY 4.0 license link missing")
    visible = norm_text(" ".join(page.text))
    require("CC BY 4.0" in visible, f"{path_label}: visible CC BY 4.0 licence text missing")


def validate_json_license(document, path_label):
    require(isinstance(document, dict), f"{path_label}: expected an object")
    require(document.get("license") == LICENSE_URL,
            f"{path_label}: license must be {LICENSE_URL}")
    require(document.get("license_id") == LICENSE_ID,
            f"{path_label}: license_id must be {LICENSE_ID}")
    note = document.get("license_note")
    require(isinstance(note, str) and note.strip() and "src_license" in note and "third-party" in note.lower(),
            f"{path_label}: license_note must explain that third-party data retains src_license")
    attribution = document.get("attribution_url")
    require(isinstance(attribution, str) and attribution.endswith("/docs/en/attribution"),
            f"{path_label}: attribution_url must point to the English attribution document")


def validate_year_metadata(document, path_label):
    require(isinstance(document, dict), f"{path_label}: expected an object")
    basis = document.get("year_basis")
    require(isinstance(basis, str) and "Package snapshot years" in basis
            and "backfill" in basis.lower() and "not annual independent observations" in basis.lower(),
            f"{path_label}: year_basis must describe package snapshot years, backfill and non-independent observations")
    provenance = document.get("year_provenance")
    require(isinstance(provenance, str) and provenance.endswith(YEAR_PROVENANCE_PATH),
            f"{path_label}: year_provenance must point to {YEAR_PROVENANCE_PATH}")


def check_hreflangs(page, expected, path_label):
    actual = list(page.hreflangs)
    counts = Counter(lang for lang, _ in actual)
    duplicates = sorted(lang for lang, count in counts.items() if count > 1)
    require(not duplicates, f"{path_label}: duplicate hreflang alternates: {duplicates}")
    actual_map = {}
    for lang, href in actual:
        actual_map[lang] = href
    missing = sorted(set(expected) - set(actual_map))
    extra = sorted(set(actual_map) - set(expected))
    require(not missing, f"{path_label}: missing hreflang alternates: {missing}")
    require(not extra, f"{path_label}: unexpected hreflang alternates: {extra}")
    require(actual_map == expected, f"{path_label}: hreflang alternates mismatch")


def check_language_nav(page, base_url, current_locale, targets, path_label):
    require(page.lang_nav_count == 1, f"{path_label}: expected exactly one country-languages nav, got {page.lang_nav_count}")
    target_by_url = {url: loc for loc, url in targets.items()}
    nav_anchors = [anchor for anchor in page.anchors if anchor["in_lang_nav"]]
    require(len(nav_anchors) == len(targets), f"{path_label}: language nav expected {len(targets)} links, got {len(nav_anchors)}")
    seen = set()
    for anchor in nav_anchors:
        attrs = anchor["attrs"]
        absolute = urljoin(base_url, anchor["href"])
        require(absolute in target_by_url, f"{path_label}: language nav links to unexpected target {anchor['href']!r}")
        loc = target_by_url[absolute]
        require(loc not in seen, f"{path_label}: duplicate language nav target for {loc}")
        seen.add(loc)
        require(attrs.get("hreflang") == HTML_LANG[loc], f"{path_label}: language nav {loc} hreflang {attrs.get('hreflang')!r} != {HTML_LANG[loc]!r}")
        require(attrs.get("lang") == HTML_LANG[loc], f"{path_label}: language nav {loc} lang {attrs.get('lang')!r} != {HTML_LANG[loc]!r}")
        expected_current = "page" if loc == current_locale else None
        require(attrs.get("aria-current") == expected_current, f"{path_label}: language nav {loc} aria-current {attrs.get('aria-current')!r} != {expected_current!r}")
    require(seen == set(targets), f"{path_label}: language nav missing targets: {sorted(set(targets) - seen)}")


def check_directory_entries(page, locale, base_url, expected_names, path_label):
    base = urlsplit(base_url)
    origin_root = f"{base.scheme}://{base.netloc}/"
    expected = {origin_root + (f"countries/{iso.lower()}/" if locale == "en" else f"countries/{locale}/{iso.lower()}/"): iso
                for iso in expected_names}
    entries = []
    for anchor in page.anchors:
        if anchor["in_lang_nav"]:
            continue
        absolute = urljoin(base_url, anchor["href"])
        parsed = urlsplit(absolute)
        if parsed.scheme not in ("http", "https") or parsed.netloc.lower() != base.netloc.lower():
            continue
        if COUNTRY_PAGE_PATH_RE.fullmatch(unquote(parsed.path)):
            entries.append((absolute, anchor))
    actual_urls = [absolute for absolute, _ in entries]
    require(len(actual_urls) == len(set(actual_urls)), f"{path_label}: duplicate country links in directory")
    require(set(actual_urls) == set(expected), f"{path_label}: directory country link set mismatch (missing {len(set(expected) - set(actual_urls))}, unexpected {len(set(actual_urls) - set(expected))})")
    for absolute, anchor in entries:
        iso = expected[absolute]
        display_name = expected_names[iso]
        actual_text = norm_text(" ".join(anchor["text"]))
        expected_text = norm_text(f"{display_name} {iso}")
        require(actual_text == expected_text, f"{path_label}: localized directory name for {iso} is {actual_text!r}, expected {expected_text!r}")


_SOURCE_YEAR_RE = re.compile(r"(?<!\d)((?:19|20)\d{2})(?!\d)")


def _source_year_ranges(years):
    values = sorted(set(int(y) for y in years))
    if not values:
        return ""
    parts = []
    start = prev = values[0]
    for year in values[1:]:
        if year == prev + 1:
            prev = year
            continue
        parts.append(str(start) if start == prev else "{}\u2013{}".format(start, prev))
        start = prev = year
    parts.append(str(start) if start == prev else "{}\u2013{}".format(start, prev))
    return ", ".join(parts)


def expected_source_groups(profile, loc, source_name_i18n, source_license_i18n):
    """Mirror render.py's annual-source aggregation for verification."""
    index = LANGS.index(loc)
    grouped = {}
    order = []
    for source in profile.get("sources", []):
        if not isinstance(source, dict):
            continue
        raw_name = str(source.get("name") or "").strip()
        raw_license = str(source.get("license") or "").strip()
        url = source.get("url")
        found = sorted({int(m.group(1)) for m in _SOURCE_YEAR_RE.finditer(raw_name)})
        key = (_SOURCE_YEAR_RE.sub("{Y}", raw_name), raw_license, url) if len(found) == 1 else (raw_name, raw_license, url)
        if key not in grouped:
            grouped[key] = {"raw_name": raw_name, "license": raw_license, "years": set(), "count": 0}
            order.append(key)
        grouped[key]["count"] += 1
        if len(found) == 1:
            grouped[key]["years"].add(found[0])
    result = []
    for key in order:
        item = grouped[key]
        years = sorted(item["years"])
        localized = source_name_i18n[item["raw_name"]][index]
        if item["count"] > 1 and years:
            label = _source_year_ranges(years)
            first = str(years[0])
            localized = localized.replace(first, label, 1) if first in localized else f"{localized} ({label})"
        license_text = source_license_i18n[item["license"]][index] if item["license"] else ""
        result.append((localized, license_text))
    return result


def validate_i18n(i18n, path_label="source-terms-i18n.json"):
    require(isinstance(i18n, dict), f"{path_label}: expected an object")
    require(i18n.get("languages") == list(LANGS), f"{path_label}: language order mismatch")
    maps = {}
    for field in ("source_names", "source_licenses"):
        mapping = i18n.get(field)
        require(isinstance(mapping, dict), f"{path_label}: missing {field} map")
        for raw, translations in mapping.items():
            require(isinstance(raw, str) and raw.strip(), f"{path_label}: {field} has an empty source key")
            require(isinstance(translations, list) and len(translations) == len(LANGS), f"{path_label}: {field}[{raw[:60]}] must have {len(LANGS)} translations")
            for index, value in enumerate(translations):
                require(isinstance(value, str) and value.strip(), f"{path_label}: {field}[{raw[:60]}] translation for {LANGS[index]} must be a non-empty string")
        maps[field] = mapping
    return maps["source_names"], maps["source_licenses"]


def sitemap_alias_key(url):
    parts = urlsplit(url)
    path = parts.path or "/"
    if path.endswith("/index.html"):
        path = path[:-len("index.html")]
    elif path.endswith(".html"):
        path = path[:-len(".html")]
    path = path.rstrip("/") or "/"
    return parts.scheme.lower(), parts.netloc.lower(), path


def validate_sitemap_aliases(locs, path_label="sitemap.xml"):
    seen = {}
    for loc in locs:
        key = sitemap_alias_key(loc)
        require(key not in seen, f"{path_label}: alias collision between {seen.get(key)!r} and {loc!r}")
        seen[key] = loc


def check_coverage_rows(page, levels, path_label):
    all_years = {str(year) for level in levels.values() for year in level["years"]}
    for level in "0123":
        expected_years = {str(year) for year in levels[level]["years"]}
        rows = [row for row in page.rows if row and row[0].strip().upper() == f"ADM{level}"]
        require(len(rows) == 1, f"{path_label}: expected exactly one ADM{level} coverage row, got {len(rows)}")
        row_text = " ".join(rows[0])
        if levels[level].get("status") == "features" and isinstance(levels[level].get("rows"), int) and levels[level]["rows"] > 0:
            value = levels[level]["rows"]
            row_text = re.sub(r"(?<!\d)(?:" + re.escape(str(value)) + "|" + re.escape(format(value, ",")) + r")(?!\d)", " ", row_text, count=1)
        present = {year for year in all_years if re.search(r"(?<!\d)" + re.escape(year) + r"(?!\d)", row_text)}
        require(present == expected_years, f"{path_label}: ADM{level} coverage years {sorted(present)} != expected {sorted(expected_years)}")


def load_json(path):
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as exc:
        raise VerificationError(f"{path}: cannot read JSON: {exc}") from exc


def load_csv(path, skip_header=False):
    try:
        with path.open(encoding="utf-8-sig", newline="") as stream:
            if skip_header:
                next(stream)
            return list(csv.DictReader(stream))
    except (OSError, StopIteration, csv.Error) as exc:
        raise VerificationError(f"{path}: cannot read CSV: {exc}") from exc


class Page(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.links = []
        self.anchors = []
        self.canonicals = []
        self.license_links = []
        self.jsonld = []
        self.text = []
        self.attrs_text = []
        self.rows = []
        self.html_lang = None
        self.hreflangs = []
        self.lang_nav_count = 0
        self._script = None
        self._hidden = 0
        self._nav_stack = []
        self._in_lang_nav = False
        self._anchor_stack = []
        self._row = None
        self._cell = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "html":
            self.html_lang = attrs.get("lang")
        for value in attrs.values():
            if value is not None:
                self.attrs_text.append(value)
        if tag == "nav":
            is_lang_nav = "country-languages" in attrs.get("class", "").split()
            if is_lang_nav:
                self.lang_nav_count += 1
            self._nav_stack.append(is_lang_nav)
            self._in_lang_nav = any(self._nav_stack)
        if tag == "a" and attrs.get("href"):
            self.links.append(attrs["href"])
            anchor = {"href": attrs["href"], "attrs": attrs, "text": [], "in_lang_nav": self._in_lang_nav}
            self.anchors.append(anchor)
            self._anchor_stack.append(anchor)
        if tag == "tr":
            self._row = []
        if tag in ("th", "td") and self._row is not None:
            self._cell = []
        rel = attrs.get("rel", "").lower().split()
        if tag == "link" and "canonical" in rel:
            self.canonicals.append(attrs.get("href", ""))
        if tag == "link" and "license" in rel:
            self.license_links.append(attrs.get("href", ""))
        if tag == "link" and "alternate" in rel and attrs.get("hreflang"):
            self.hreflangs.append((attrs["hreflang"], attrs.get("href", "")))
        if tag in ("script", "style", "template"):
            self._hidden += 1
        if tag == "script" and attrs.get("type", "").lower().split(";")[0].strip() == "application/ld+json":
            self._script = []

    def handle_data(self, data):
        if self._script is not None:
            self._script.append(data)
        if self._anchor_stack:
            self._anchor_stack[-1]["text"].append(data)
        if self._cell is not None:
            self._cell.append(data)
        if not self._hidden and not self._in_lang_nav:
            self.text.append(data)

    def handle_endtag(self, tag):
        if tag == "a" and self._anchor_stack:
            self._anchor_stack.pop()
        if tag in ("th", "td") and self._cell is not None and self._row is not None:
            self._row.append(norm_text("".join(self._cell)))
            self._cell = None
        if tag == "tr" and self._row is not None:
            self.rows.append(self._row)
            self._row = None
        if tag == "script" and self._script is not None:
            try:
                self.jsonld.append(json.loads("".join(self._script)))
            except ValueError as exc:
                raise VerificationError(f"invalid JSON-LD: {exc}") from exc
            self._script = None
        if tag == "nav" and self._nav_stack:
            self._nav_stack.pop()
            self._in_lang_nav = any(self._nav_stack)
        if tag in ("script", "style", "template") and self._hidden:
            self._hidden -= 1


def datasets(value):
    if isinstance(value, list):
        for item in value:
            yield from datasets(item)
    elif isinstance(value, dict):
        typ = value.get("@type", [])
        if isinstance(typ, str):
            typ = [typ]
        if isinstance(typ, list) and any(t in ("Dataset", "https://schema.org/Dataset", "http://schema.org/Dataset") for t in typ):
            yield value
        if "@graph" in value:
            yield from datasets(value["@graph"])


@lru_cache(maxsize=65536)
def local_file(root, url, fallback=None):
    path = unquote(urlsplit(url).path)
    require(path.startswith("/"), f"not an absolute local path: {url}")
    parts = path.split("/")
    require(not any(part in ("..", ".") or "\\" in part for part in parts), f"unsafe local path: {url}")
    target = root.joinpath(*[part for part in parts if part])
    candidates = [target / "index.html"] if path.endswith("/") else [target, target / "index.html", target.with_name(target.name + ".html")]
    for candidate in candidates:
        if candidate.is_file() and candidate.resolve().is_relative_to(root.resolve()):
            return candidate
    if fallback is not None and not path.startswith(("/countries/", "/api/v1/countries")):
        return local_file(fallback, url)
    raise VerificationError(f"internal link does not resolve to a static file (404): {url}")


def parse_page(path):
    parser = Page()
    try:
        parser.feed(path.read_text(encoding="utf-8-sig"))
        parser.close()
    except (OSError, UnicodeError, ValueError, VerificationError) as exc:
        raise VerificationError(f"{path}: {exc}") from exc
    return parser


def read_inputs(root):
    stats = load_json(root / "data/stats.json")
    coverage = load_json(root / "assets/country-coverage.json")
    countries = load_csv(root / "data/country_manifest.csv")
    packages = load_csv(root / "open-data/v1.1-country-packages.csv")
    manifest = load_csv(root / "data/manifest.csv", skip_header=True)
    require(isinstance(stats, dict), "stats.json: expected an object")
    version = stats.get("version")
    require(isinstance(version, str) and version, "stats.json: missing version")
    require(isinstance(coverage, dict) and coverage.get("release_version") == version and isinstance(coverage.get("countries"), dict), "country-coverage.json: invalid version or countries")
    def indexed(rows, label):
        result = {}
        for row in rows:
            iso = row.get("iso3", "")
            require(bool(re.fullmatch(r"[A-Z]{3}", iso)) and iso not in result, f"{label}: invalid or duplicate ISO3 {iso!r}")
            result[iso] = row
        return result
    countries = indexed(countries, "country_manifest.csv")
    packages = indexed(packages, "country-packages.csv")
    require(len(countries) > 0 and set(countries) == set(packages) == set(coverage["countries"]), "source ISO3 sets do not match")
    require(stats.get("country_zips") == len(countries), f"stats.json: expected {len(countries)} packages, got {stats.get('country_zips')!r}")
    members = {}
    for row in manifest:
        path = row.get("path", "").replace("\\", "/")
        match = re.fullmatch(r"countries/([A-Z]{3})/([A-Z]{3})_adm([0-3])_timeseries\.parquet", path, re.I)
        if not match:
            continue
        iso, name_iso, level = match.groups()
        iso, name_iso = iso.upper(), name_iso.upper()
        require(iso == name_iso and iso in countries and (iso, level) not in members, f"manifest.csv: invalid or duplicate member {path}")
        try:
            rows = int(row["n_rows"])
            years = sorted(int(y) for y in row["years_covered"].split(";") if y.strip())
        except (KeyError, ValueError) as exc:
            raise VerificationError(f"manifest.csv: invalid rows/years in {path}: {exc}") from exc
        require(rows >= 0 and len(years) == len(set(years)) and bool(years) == (rows > 0), f"manifest.csv: inconsistent rows/years in {path}")
        members[iso, level] = {"status": "features" if rows else "zero_rows_file", "rows": rows, "years": years}
    for iso, country in countries.items():
        package = packages[iso]
        cov = coverage["countries"][iso]
        require(isinstance(cov, dict) and isinstance(cov.get("levels"), dict) and set(cov["levels"]) == set("0123"), f"{iso}: invalid coverage levels")
        require(package.get("entity_type") == country.get("entity_type"), f"{iso}: source entity type mismatch")
        try:
            size = int(package["zip_bytes"])
            require(size == int(country["zip_bytes"]) == cov.get("zip_bytes") and size > 0, f"{iso}: source ZIP size mismatch")
        except (KeyError, ValueError) as exc:
            raise VerificationError(f"{iso}: invalid ZIP size: {exc}") from exc
        require(bool(re.fullmatch(r"[0-9a-f]{64}", package.get("zip_sha256", ""))), f"{iso}: invalid ZIP hash")
        require(urlsplit(package.get("download_url", "")).scheme == "https", f"{iso}: invalid package URL")
        for level in "0123":
            expected = members.get((iso, level), {"status": "no_file", "rows": None, "years": []})
            require(cov["levels"][level] == expected, f"{iso} ADM{level}: coverage differs from observed release manifest")
    require(countries.get("TWN", {}).get("entity_type") == "region" and {"BRA", "NOR"} <= countries.keys(), "sample entities TWN/BRA/NOR missing or TWN is not a region")
    return version, countries, packages, coverage["countries"]


def check_page(path, expected_url, origin, root, levels=None, download=None, sha256=None, fallback=None):
    page = parse_page(path)
    require(page.canonicals == [expected_url], f"{path}: expected exactly one canonical {expected_url!r}, got {page.canonicals!r}")
    check_license_metadata(page, expected_url, str(path))
    for link in page.links:
        absolute = urljoin(expected_url, link)
        parsed = urlsplit(absolute)
        if parsed.scheme in ("http", "https") and parsed.netloc.lower() == origin:
            local_file(root, absolute, fallback)
    if levels is not None:
        check_coverage_rows(page, levels, str(path))
        visible = " ".join(page.text)
        require(any(urljoin(expected_url, link) == download for link in page.links), f"{path}: package download link missing from HTML")
        require(sha256 in visible, f"{path}: package SHA-256 missing from visible HTML")
        found = [dataset for block in page.jsonld for dataset in datasets(block)]
        require(found, f"{path}: Dataset JSON-LD missing")
        require(any(isinstance(d.get("description"), str) and len(" ".join(d["description"].split())) >= 50 for d in found), f"{path}: Dataset JSON-LD description missing or shorter than 50 characters")
    return page


def verify(source, root, allow_source_fallback=False):
    version, countries, packages, coverage = read_inputs(source)
    snapshot_path = source / "assets/js/countries.js"
    try:
        text = snapshot_path.read_text(encoding="utf-8-sig")
        match = re.search(r"window\.GTAMAP_COUNTRIES\s*=\s*(\[.*?\])\s*;", text, re.DOTALL)
        require(match is not None, f"{snapshot_path}: country snapshot missing")
        snapshot = json.loads(match.group(1))
    except (OSError, ValueError) as exc:
        raise VerificationError(f"{snapshot_path}: invalid country snapshot: {exc}") from exc
    require(isinstance(snapshot, list), f"{snapshot_path}: expected country array")
    names = {}
    for entry in snapshot:
        require(isinstance(entry, dict) and isinstance(entry.get("i"), str) and isinstance(entry.get("en"), str) and entry["en"].strip() and isinstance(entry.get("zh"), str), f"{snapshot_path}: invalid country name entry")
        iso = entry["i"]
        require(iso not in names, f"{snapshot_path}: duplicate name for {iso}")
        names[iso] = (entry["en"].strip(), entry["zh"].strip() or None)
    require(countries["TWN"].get("label_en", "").strip() == "China Taiwan region" and countries["TWN"].get("label_cn", "").strip() == "中国台湾地区", "TWN: official labels missing or changed")
    source_terms = {iso: set() for iso in countries}
    for row in load_csv(source / "open-data/v1.1-source-terms.csv"):
        iso = row.get("iso3")
        require(iso in source_terms, f"source terms: unknown ISO3 {iso!r}")
        name = row.get("src_name", "").strip()
        if name:
            source_terms[iso].add((name, row.get("src_license", "").strip() or None))
    fallback = source if allow_source_fallback else None
    directory = load_json(root / "api/v1/countries.json")
    require(isinstance(directory, dict) and directory.get("schema_version") and directory.get("release_version") == version, "countries.json: missing schema_version or incorrect release_version")
    validate_json_license(directory, "countries.json")
    validate_year_metadata(directory, "countries.json")
    entries = directory.get("countries")
    expected_count = len(countries)
    require(isinstance(entries, list) and directory.get("count") == len(entries) == expected_count, f"countries.json: expected count and list of {expected_count}")
    by_iso = {}
    fields = ("iso3", "name", "name_zh", "entity_type", "page_url", "api_url")
    for item in entries:
        require(isinstance(item, dict) and all(key in item for key in fields), "countries.json: incomplete directory entry")
        iso = item["iso3"]
        require(isinstance(iso, str) and iso in countries and iso not in by_iso, f"countries.json: unknown or duplicate ISO3 {iso!r}")
        snapshot_en, snapshot_zh = names.get(iso, (None, None))
        expected_name = countries[iso].get("label_en", "").strip() or snapshot_en or coverage[iso]["name"]
        require(isinstance(item["name"], str) and item["name"] == expected_name, f"{iso}: incorrect name")
        label = countries[iso].get("label_cn", "").strip() or snapshot_zh
        require(item["name_zh"] == label, f"{iso}: Chinese label differs from source")
        require(item["entity_type"] == countries[iso]["entity_type"], f"{iso}: incorrect entity_type")
        require(isinstance(item["page_url"], str) and isinstance(item["api_url"], str), f"{iso}: invalid page/API URL")
        require(urlsplit(item["page_url"]).path == f"/countries/{iso.lower()}/", f"{iso}: incorrect page_url")
        by_iso[iso] = item
    require(set(by_iso) == set(countries), "directory ISO3 set differs from source")
    sitemap_path = root / "sitemap.xml"
    try:
        xml = ET.parse(sitemap_path).getroot()
    except (OSError, ET.ParseError) as exc:
        raise VerificationError(f"{sitemap_path}: {exc}") from exc
    ns = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
    require(xml.tag == ns + "urlset", "sitemap.xml: expected sitemap urlset")
    locs = [element.text or "" for element in xml.findall(ns + "url/" + ns + "loc")]
    require(len(locs) == len(set(locs)), "sitemap.xml: duplicate URLs")
    validate_sitemap_aliases(locs, "sitemap.xml")
    dir_path = "/countries/"
    directory_urls = [loc for loc in locs if urlsplit(loc).path == dir_path]
    require(len(directory_urls) == 1, "sitemap.xml: missing or duplicate /countries/ URL")
    directory_url = directory_urls[0]
    base = urlsplit(directory_url)
    require(base.scheme in ("http", "https") and base.netloc and not base.query and not base.fragment, "sitemap.xml: invalid directory URL")
    origin = base.netloc.lower()
    origin_root = f"{base.scheme}://{base.netloc}/"
    for relative in ("assets/data/source-terms-i18n.json", "assets/data/country-names-i18n.json"):
        if not (root / relative).is_file() and not allow_source_fallback:
            raise VerificationError(
                f"{relative}: missing from output-root; output-root must be a complete staged site tree "
                "(copy assets/docs before build.py), or use --allow-source-fallback for a standalone smoke verify")
    i18n_path = root / "assets/data/source-terms-i18n.json"
    if not i18n_path.is_file() and allow_source_fallback:
        i18n_path = source / "assets/data/source-terms-i18n.json"
    i18n = load_json(i18n_path)
    source_name_i18n, source_license_i18n = validate_i18n(i18n, str(i18n_path))
    names_path = root / "assets/data/country-names-i18n.json"
    if not names_path.is_file() and allow_source_fallback:
        names_path = source / "assets/data/country-names-i18n.json"
    name_payload = load_json(names_path)
    require(name_payload.get("languages") == list(LANGS), "country-names-i18n.json: language order mismatch")
    country_name_i18n = name_payload.get("names")
    require(isinstance(country_name_i18n, dict) and set(country_name_i18n) == set(countries), "country-names-i18n.json: country set mismatch")
    for iso, row in country_name_i18n.items():
        require(isinstance(row, dict), f"country-names-i18n.json: invalid row for {iso}")
        for loc in LANGS:
            require(isinstance(row.get(loc), str) and row[loc].strip(), f"country-names-i18n.json: missing {loc} name for {iso}")
    for loc in LANGS:
        attribution_url = origin_root + f"docs/{loc}/attribution"
        attribution_path = local_file(root, attribution_url, fallback)
        attribution_page = parse_page(attribution_path)
        check_license_metadata(attribution_page, attribution_url, str(attribution_path))
        require(any(isinstance(block, dict) and block.get("license") == LICENSE_URL for block in attribution_page.jsonld),
                f"{attribution_path}: machine-readable JSON-LD license missing or not {LICENSE_URL}")
    term_rows = load_csv(source / "open-data/v1.1-source-terms.csv")
    for entry in term_rows:
        raw_name, raw_license = entry.get("src_name", "").strip(), entry.get("src_license", "").strip()
        if raw_name:
            require(raw_name in source_name_i18n and len(source_name_i18n[raw_name]) == 9, f"source-terms-i18n.json: missing name {raw_name[:60]}")
        if raw_license:
            require(raw_license in source_license_i18n and len(source_license_i18n[raw_license]) == 9, f"source-terms-i18n.json: missing license {raw_license[:60]}")
    def loc_dir(loc):
        return origin_root + ("countries/" if loc == "en" else f"countries/{loc}/")
    def loc_page(iso, loc):
        return origin_root + (f"countries/{iso.lower()}/" if loc == "en" else f"countries/{loc}/{iso.lower()}/")
    expected_dirs = {loc_dir(loc) for loc in LANGS}
    expected_urls = set(expected_dirs) | {loc_page(iso, loc) for iso in countries for loc in LANGS}
    actual_urls = {loc for loc in locs if urlsplit(loc).path.startswith(dir_path)}
    require(actual_urls == expected_urls, f"sitemap.xml: localized country URL set mismatch (missing {len(expected_urls - actual_urls)}, unexpected {len(actual_urls - expected_urls)})")
    try:
        source_sitemap = ET.parse(source / "sitemap.xml").getroot()
    except (OSError, ET.ParseError) as exc:
        raise VerificationError(f"source sitemap.xml: {exc}") from exc
    require(source_sitemap.tag == ns + "urlset", "source sitemap.xml: expected sitemap urlset")
    original_urls = {element.text for element in source_sitemap.findall(ns + "url/" + ns + "loc") if element.text}
    require(bool(original_urls) and original_urls <= set(locs), "sitemap.xml: existing authoritative URLs are missing")
    require(all(urlsplit(url).scheme == base.scheme and urlsplit(url).netloc.lower() == origin for url in original_urls), "sitemap.xml: country origin differs from source sitemap")

    def check_locale_page(file_path, loc, expected_url, iso, item, package, levels):
        page = check_page(file_path, expected_url, origin, root, levels=levels, download=package["download_url"], sha256=package["zip_sha256"], fallback=fallback)
        require(page.html_lang == HTML_LANG[loc], f"{file_path}: html lang {page.html_lang!r} != {HTML_LANG[loc]!r}")
        expected_alternates = {HTML_LANG[l]: loc_page(iso, l) for l in LANGS}
        expected_alternates["x-default"] = loc_page(iso, "en")
        check_hreflangs(page, expected_alternates, str(file_path))
        check_language_nav(page, expected_url, loc, {l: loc_page(iso, l) for l in LANGS}, str(file_path))
        if loc not in ("zh", "ja"):
            check_no_han(page, str(file_path))
        api_url = origin_root + item["api_url"].lstrip("/")
        require(api_url in {urljoin(expected_url, link) for link in page.links}, f"{iso}/{loc}: profile API link missing from HTML")
        profile = load_json(local_file(root, api_url))
        visible = norm_text(" ".join(page.text))
        local_name = country_name_i18n[iso][loc]
        require(local_name in visible, f"{file_path}: localized country name missing: {local_name}")
        provenance_url = origin_root + YEAR_PROVENANCE_PATH.lstrip("/")
        require(provenance_url in {urljoin(expected_url, link) for link in page.links},
                f"{file_path}: year provenance link missing: {provenance_url}")
        require("current_carried_back" in visible,
                f"{file_path}: backfill/provenance wording missing from visible content")
        if loc == "en":
            require("Package snapshot years" in visible,
                    f"{file_path}: package snapshot years wording missing from visible content")
        dataset_items = [d for block in page.jsonld for d in datasets(block)]
        require(any(isinstance(d.get("spatialCoverage"), dict) and d["spatialCoverage"].get("name") == local_name
                    for d in dataset_items), f"{file_path}: localized JSON-LD spatialCoverage.name missing: {local_name}")
        attribution_url = origin_root + f"docs/{loc}/attribution"
        require(any(d.get("license") == LICENSE_URL for d in dataset_items),
                f"{file_path}: JSON-LD license does not match {LICENSE_URL}")
        require(any(d.get("usageInfo") == attribution_url for d in dataset_items),
                f"{file_path}: JSON-LD usageInfo does not match {attribution_url}")
        require(attribution_url in {urljoin(expected_url, link) for link in page.links},
                f"{file_path}: localized attribution link missing: {attribution_url}")
        for expected_name, expected_license in expected_source_groups(profile, loc, source_name_i18n, source_license_i18n):
            expected_name = norm_text(expected_name)
            require(expected_name in visible, f"{file_path}: localized source name missing: {expected_name[:80]}")
            if expected_license:
                expected_license = norm_text(expected_license)
                require(expected_license in visible, f"{file_path}: localized license missing: {expected_license[:80]}")
        return page

    for loc in LANGS:
        rel_dir = "countries/index.html" if loc == "en" else f"countries/{loc}/index.html"
        directory_page = check_page(root / rel_dir, loc_dir(loc), origin, root, fallback=fallback)
        require(directory_page.html_lang == HTML_LANG[loc], f"{rel_dir}: html lang mismatch")
        check_hreflangs(directory_page, {**{HTML_LANG[l]: loc_dir(l) for l in LANGS}, "x-default": loc_dir("en")}, str(rel_dir))
        check_language_nav(directory_page, loc_dir(loc), loc, {l: loc_dir(l) for l in LANGS}, str(rel_dir))
        expected_names = {iso: country_name_i18n[iso][loc] for iso in by_iso}
        check_directory_entries(directory_page, loc, loc_dir(loc), expected_names, str(rel_dir))
        require(any(isinstance(block, dict) and block.get("@type") == "CollectionPage" and block.get("license") == LICENSE_URL
                    for block in directory_page.jsonld),
                f"{rel_dir}: CollectionPage JSON-LD license missing or not {LICENSE_URL}")
        if loc not in ("zh", "ja"):
            check_no_han(directory_page, str(rel_dir))

    for iso, item in by_iso.items():
        api_url = urljoin(directory_url, item["api_url"])
        require(urlsplit(api_url).netloc.lower() == origin, f"{iso}: profile API must be same-origin")
        profile = load_json(local_file(root, api_url))
        require(isinstance(profile, dict), f"{iso}: profile is not an object")
        validate_json_license(profile, f"{iso}: profile")
        validate_year_metadata(profile, f"{iso}: profile")
        for field in fields:
            require(profile.get(field) == item[field], f"{iso}: profile {field} differs from directory")
        require(profile.get("schema_version") == directory["schema_version"] and profile.get("release_version") == version, f"{iso}: profile version mismatch")
        package = packages[iso]
        expected_package = {"download_url": package["download_url"], "bytes": int(package["zip_bytes"]), "sha256": package["zip_sha256"]}
        require(profile.get("package") == expected_package, f"{iso}: profile package differs from whole-ZIP metadata")
        require(profile.get("levels") == coverage[iso]["levels"], f"{iso}: profile levels differ from observed coverage")
        sources = profile.get("sources")
        require(isinstance(sources, list), f"{iso}: sources must be an array")
        for entry in sources:
            require(isinstance(entry, dict) and all(k in entry for k in ("name", "url", "license")) and isinstance(entry["name"], str) and bool(entry["name"]) and (entry["url"] is None or isinstance(entry["url"], str)) and (entry["license"] is None or isinstance(entry["license"], str)), f"{iso}: invalid source entry")
            require(not entry["url"] or urlsplit(entry["url"]).scheme in ("http", "https"), f"{iso}: invalid source URL")
        actual_terms = [(entry["name"], entry["license"]) for entry in sources]
        require(len(actual_terms) == len(set(actual_terms)) and set(actual_terms) == source_terms[iso], f"{iso}: profile sources differ from source-terms evidence")
        for loc in LANGS:
            page_path = root / "countries" / ("" if loc == "en" else loc) / iso.lower() / "index.html"
            check_locale_page(page_path, loc, loc_page(iso, loc), iso, item, package, coverage[iso]["levels"])
    mode = " (smoke: source fallback enabled for other static links)" if allow_source_fallback else ""
    print(f"PASS: {len(by_iso)} country profiles and {len(LANGS)} locales ({len(by_iso)*len(LANGS)} pages), localized directories and sitemap match {version} release metadata{mode}")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-root", type=Path, required=True)
    parser.add_argument("--output-root", type=Path, required=True)
    parser.add_argument("--allow-source-fallback", action="store_true", help="standalone build.py smoke only: resolve missing non-country static assets and links against source root")
    args = parser.parse_args(argv)
    try:
        verify(args.source_root, args.output_root, args.allow_source_fallback)
    except (VerificationError, OSError, UnicodeError, TypeError, KeyError) as exc:
        print(f"FAIL: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
