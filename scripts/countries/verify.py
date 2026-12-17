#!/usr/bin/env python3
"""Verify generated country pages and APIs against the published release metadata.

Usage: python -I -B verify.py --source-root REPO --output-root DIST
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


class VerificationError(Exception):
    pass


def require(condition, message):
    if not condition:
        raise VerificationError(message)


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
        self.canonicals = []
        self.jsonld = []
        self.text = []
        self.html_lang = None
        self.hreflangs = {}
        self._script = None
        self._hidden = 0
        self._in_lang_nav = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "html":
            self.html_lang = attrs.get("lang")
        if tag == "nav" and "country-languages" in attrs.get("class", "").split():
            self._in_lang_nav = True
        if tag == "a" and attrs.get("href"):
            self.links.append(attrs["href"])
        rel = attrs.get("rel", "").lower().split()
        if tag == "link" and "canonical" in rel:
            self.canonicals.append(attrs.get("href", ""))
        if tag == "link" and "alternate" in rel and attrs.get("hreflang"):
            self.hreflangs[attrs["hreflang"]] = attrs.get("href", "")
        if tag in ("script", "style", "template"):
            self._hidden += 1
        if tag == "script" and attrs.get("type", "").lower().split(";")[0].strip() == "application/ld+json":
            self._script = []

    def handle_data(self, data):
        if self._script is not None:
            self._script.append(data)
        if not self._hidden and not self._in_lang_nav:
            self.text.append(data)

    def handle_endtag(self, tag):
        if tag == "script" and self._script is not None:
            try:
                self.jsonld.append(json.loads("".join(self._script)))
            except ValueError as exc:
                raise VerificationError(f"invalid JSON-LD: {exc}") from exc
            self._script = None
        if tag == "nav" and self._in_lang_nav:
            self._in_lang_nav = False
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
    require(isinstance(stats, dict) and stats.get("country_zips") == 244, "stats.json: expected 244 packages")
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
    require(len(countries) == 244 and set(countries) == set(packages) == set(coverage["countries"]), "source ISO3 sets do not match all 244 packages")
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


def check_page(path, expected_url, origin, root, years=None, download=None, sha256=None, fallback=None):
    page = parse_page(path)
    require(page.canonicals == [expected_url], f"{path}: expected exactly one canonical {expected_url!r}, got {page.canonicals!r}")
    for link in page.links:
        absolute = urljoin(expected_url, link)
        parsed = urlsplit(absolute)
        if parsed.scheme in ("http", "https") and parsed.netloc.lower() == origin:
            local_file(root, absolute, fallback)
    if years is not None:
        visible = " ".join(page.text)
        for year in sorted(years):
            require(re.search(r"(?<!\d)" + str(year) + r"(?!\d)", visible) is not None, f"{path}: observed year {year} missing from visible HTML")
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
    entries = directory.get("countries")
    require(isinstance(entries, list) and directory.get("count") == len(entries) == 244, "countries.json: expected count and list of 244")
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
    dir_path = "/countries/"
    directory_urls = [loc for loc in locs if urlsplit(loc).path == dir_path]
    require(len(directory_urls) == 1, "sitemap.xml: missing or duplicate /countries/ URL")
    directory_url = directory_urls[0]
    base = urlsplit(directory_url)
    require(base.scheme in ("http", "https") and base.netloc and not base.query and not base.fragment, "sitemap.xml: invalid directory URL")
    origin = base.netloc.lower()
    origin_root = f"{base.scheme}://{base.netloc}/"
    i18n_path = root / "assets/data/source-terms-i18n.json"
    if not i18n_path.is_file() and allow_source_fallback:
        i18n_path = source / "assets/data/source-terms-i18n.json"
    i18n = load_json(i18n_path)
    require(i18n.get("languages") == list(LANGS), "source-terms-i18n.json: language order mismatch")
    source_name_i18n, source_license_i18n = i18n.get("source_names", {}), i18n.get("source_licenses", {})
    require(isinstance(source_name_i18n, dict) and isinstance(source_license_i18n, dict), "source-terms-i18n.json: missing maps")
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

    def norm_text(value):
        return " ".join(str(value).split())

    def check_locale_page(file_path, loc, expected_url, iso, item, package, visible_years):
        page = check_page(file_path, expected_url, origin, root, visible_years, package["download_url"], package["zip_sha256"], fallback)
        require(page.html_lang == HTML_LANG[loc], f"{file_path}: html lang {page.html_lang!r} != {HTML_LANG[loc]!r}")
        expected_alternates = {HTML_LANG[l]: loc_page(iso, l) for l in LANGS}
        expected_alternates["x-default"] = loc_page(iso, "en")
        require(page.hreflangs == expected_alternates, f"{file_path}: hreflang alternates mismatch")
        api_url = origin_root + item["api_url"].lstrip("/")
        require(api_url in {urljoin(expected_url, link) for link in page.links}, f"{iso}/{loc}: profile API link missing from HTML")
        profile = load_json(local_file(root, api_url))
        visible = norm_text(" ".join(page.text))
        for source in profile.get("sources", []):
            expected_name = norm_text(source_name_i18n[source["name"]][LANGS.index(loc)])
            require(expected_name in visible, f"{file_path}: localized source name missing: {expected_name[:80]}")
            if source.get("license"):
                expected_license = norm_text(source_license_i18n[source["license"]][LANGS.index(loc)])
                require(expected_license in visible, f"{file_path}: localized license missing: {expected_license[:80]}")
        if loc not in ("zh", "ja"):
            require(not re.search(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]", visible), f"{file_path}: untranslated Han characters on {loc} page")
        return page

    for loc in LANGS:
        rel_dir = "countries/index.html" if loc == "en" else f"countries/{loc}/index.html"
        directory_page = check_page(root / rel_dir, loc_dir(loc), origin, root, fallback=fallback)
        require(directory_page.html_lang == HTML_LANG[loc], f"{rel_dir}: html lang mismatch")
        require(directory_page.hreflangs == {**{HTML_LANG[l]: loc_dir(l) for l in LANGS}, "x-default": loc_dir("en")}, f"{rel_dir}: directory hreflang mismatch")
        directory_links = {urljoin(loc_dir(loc), link) for link in directory_page.links}
        expected_for_locale = {loc_page(iso, loc) for iso in countries}
        require(expected_for_locale <= directory_links, f"{rel_dir}: directory does not link to every country page")

    for iso, item in by_iso.items():
        api_url = urljoin(directory_url, item["api_url"])
        require(urlsplit(api_url).netloc.lower() == origin, f"{iso}: profile API must be same-origin")
        profile = load_json(local_file(root, api_url))
        require(isinstance(profile, dict), f"{iso}: profile is not an object")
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
        visible_years = {year for level in coverage[iso]["levels"].values() for year in level["years"]}
        for loc in LANGS:
            page_path = root / "countries" / ("" if loc == "en" else loc) / iso.lower() / "index.html"
            check_locale_page(page_path, loc, loc_page(iso, loc), iso, item, package, visible_years)
    mode = " (smoke: source fallback enabled for other static links)" if allow_source_fallback else ""
    print(f"PASS: {len(by_iso)} country profiles and {len(LANGS)} locales ({len(by_iso)*len(LANGS)} pages), localized directories and sitemap match {version} release metadata{mode}")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-root", type=Path, required=True)
    parser.add_argument("--output-root", type=Path, required=True)
    parser.add_argument("--allow-source-fallback", action="store_true", help="smoke only: resolve missing non-country static links against source root")
    args = parser.parse_args(argv)
    try:
        verify(args.source_root, args.output_root, args.allow_source_fallback)
    except (VerificationError, OSError, UnicodeError, TypeError, KeyError) as exc:
        print(f"FAIL: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
