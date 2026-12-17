#!/usr/bin/env python3
"""Lightweight negative tests for the country page verifier and sitemap writer."""
import csv
import json
import os
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path
from urllib.parse import urlsplit

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import sitemap  # noqa: E402
import verify  # noqa: E402

_DEFAULT_TEMP = "Z:/tmp/gtamap-verify-tests" if Path("Z:/tmp").is_dir() else str(
    Path(tempfile.gettempdir()) / "gtamap-verify-tests")
TEMP_ROOT = Path(os.environ.get("GTAMAP_TEST_TMP", _DEFAULT_TEMP))
TEMP_ROOT.mkdir(parents=True, exist_ok=True)
ORIGIN = "https://gtamapdata.org"


def parse_html(text):
    page = verify.Page()
    page.feed(text)
    page.close()
    return page


def language_nav(current, targets, mutations=None):
    mutations = mutations or {}
    links = []
    for loc in verify.LANGS:
        attrs = {
            "href": urlsplit(targets[loc]).path,
            "hreflang": verify.HTML_LANG[loc],
            "lang": verify.HTML_LANG[loc],
        }
        if loc == current:
            attrs["aria-current"] = "page"
        attrs.update(mutations.get(loc, {}))
        attrs = {key: value for key, value in attrs.items() if value is not None}
        links.append("<a {0}>{1}</a>".format(
            " ".join('{}="{}"'.format(key, value) for key, value in attrs.items()),
            verify.LANG_NAMES[loc] if hasattr(verify, "LANG_NAMES") else loc))
    return '<nav class="country-languages">{}</nav>'.format("".join(links))


class HreflangTests(unittest.TestCase):
    def test_duplicate_hreflang_is_rejected(self):
        page = parse_html(
            '<link rel="alternate" hreflang="en" href="https://e/a">'
            '<link rel="alternate" hreflang="en" href="https://e/b">')
        with self.assertRaisesRegex(verify.VerificationError, "duplicate hreflang"):
            verify.check_hreflangs(page, {"en": "https://e/b"}, "page")

    def test_missing_hreflang_is_rejected(self):
        page = parse_html('<link rel="alternate" hreflang="en" href="https://e/a">')
        with self.assertRaisesRegex(verify.VerificationError, "missing hreflang"):
            verify.check_hreflangs(page, {"en": "https://e/a", "fr": "https://e/fr"}, "page")


class LanguageNavTests(unittest.TestCase):
    def setUp(self):
        self.base = f"{ORIGIN}/countries/fr/usa/"
        self.targets = {loc: self.base.replace("/fr/", "/" if loc == "en" else f"/{loc}/")
                        for loc in verify.LANGS}

    def test_valid_nav_passes(self):
        page = parse_html(language_nav("fr", self.targets))
        verify.check_language_nav(page, self.base, "fr", self.targets, "page")

    def test_wrong_hreflang_rejected(self):
        page = parse_html(language_nav("fr", self.targets, {"fr": {"hreflang": "de"}}))
        with self.assertRaisesRegex(verify.VerificationError, "hreflang"):
            verify.check_language_nav(page, self.base, "fr", self.targets, "page")

    def test_wrong_lang_rejected(self):
        page = parse_html(language_nav("fr", self.targets, {"fr": {"lang": "de"}}))
        with self.assertRaisesRegex(verify.VerificationError, "lang"):
            verify.check_language_nav(page, self.base, "fr", self.targets, "page")

    def test_missing_aria_current_rejected(self):
        page = parse_html(language_nav("fr", self.targets, {"fr": {"aria-current": None}}))
        with self.assertRaisesRegex(verify.VerificationError, "aria-current"):
            verify.check_language_nav(page, self.base, "fr", self.targets, "page")

    def test_extra_aria_current_rejected(self):
        page = parse_html(language_nav("fr", self.targets, {"en": {"aria-current": "page"}}))
        with self.assertRaisesRegex(verify.VerificationError, "aria-current"):
            verify.check_language_nav(page, self.base, "fr", self.targets, "page")

    def test_wrong_target_rejected(self):
        page = parse_html(language_nav("fr", self.targets, {"de": {"href": "/countries/zz/usa/"}}))
        with self.assertRaisesRegex(verify.VerificationError, "unexpected target"):
            verify.check_language_nav(page, self.base, "fr", self.targets, "page")


class DirectoryTests(unittest.TestCase):
    def test_exact_links_and_localized_names_pass(self):
        html = (
            '<a href="/countries/usa/">United States <span>USA</span></a>'
            '<a href="/countries/bra/">Brazil <span>BRA</span></a>')
        verify.check_directory_entries(parse_html(html), "en", f"{ORIGIN}/countries/",
                                       {"USA": "United States", "BRA": "Brazil"}, "dir")

    def test_extra_country_link_rejected(self):
        html = (
            '<a href="/countries/usa/">United States <span>USA</span></a>'
            '<a href="/countries/bra/">Brazil <span>BRA</span></a>'
            '<a href="/countries/zzz/">Extra <span>ZZZ</span></a>')
        with self.assertRaisesRegex(verify.VerificationError, "link set mismatch"):
            verify.check_directory_entries(parse_html(html), "en", f"{ORIGIN}/countries/",
                                           {"USA": "United States", "BRA": "Brazil"}, "dir")

    def test_wrong_localized_name_rejected(self):
        html = '<a href="/countries/zh/usa/">Estados Unidos <span>USA</span></a>'
        with self.assertRaisesRegex(verify.VerificationError, "localized directory name"):
            verify.check_directory_entries(parse_html(html), "zh", f"{ORIGIN}/countries/zh/",
                                           {"USA": "美国"}, "dir")

    def test_duplicate_country_link_rejected(self):
        html = ('<a href="/countries/usa/">United States <span>USA</span></a>' * 2)
        with self.assertRaisesRegex(verify.VerificationError, "duplicate country links"):
            verify.check_directory_entries(parse_html(html), "en", f"{ORIGIN}/countries/",
                                           {"USA": "United States"}, "dir")


class HanTests(unittest.TestCase):
    def test_language_switch_label_is_exempt(self):
        page = parse_html(
            '<html><head><title>English</title></head><body>'
            '<nav class="country-languages"><a href="/countries/zh/">简体中文</a></nav>'
            '<p>ok</p></body></html>')
        verify.check_no_han(page, "page")

    def test_han_in_visible_attribute_and_jsonld_is_rejected(self):
        cases = {
            "visible": '<p>中文</p>',
            "title": '<title>中文</title>',
            "meta": '<meta name="description" content="中文">',
            "aria-label": '<main aria-label="中文"></main>',
            "alt": '<img alt="中文">',
            "jsonld": '<script type="application/ld+json">{"description": "中文"}</script>',
            "extended": '<p>\U00020000</p>',
        }
        for label, snippet in cases.items():
            with self.subTest(label=label):
                page = parse_html('<html><head></head><body>{}</body></html>'.format(snippet))
                with self.assertRaisesRegex(verify.VerificationError, "untranslated Han"):
                    verify.check_no_han(page, label)


class I18nTests(unittest.TestCase):
    def valid_i18n(self):
        return {
            "languages": list(verify.LANGS),
            "source_names": {"source": ["name {}".format(i) for i in range(9)]},
            "source_licenses": {"license": ["license {}".format(i) for i in range(9)]},
        }

    def test_valid_translations_pass(self):
        verify.validate_i18n(self.valid_i18n())

    def test_empty_translation_rejected(self):
        data = self.valid_i18n()
        data["source_names"]["source"][3] = ""
        with self.assertRaisesRegex(verify.VerificationError, "non-empty string"):
            verify.validate_i18n(data)

    def test_whitespace_translation_rejected(self):
        data = self.valid_i18n()
        data["source_licenses"]["license"][8] = "   "
        with self.assertRaisesRegex(verify.VerificationError, "non-empty string"):
            verify.validate_i18n(data)

    def test_wrong_translation_count_rejected(self):
        data = self.valid_i18n()
        data["source_names"]["source"].pop()
        with self.assertRaisesRegex(verify.VerificationError, "must have 9 translations"):
            verify.validate_i18n(data)


class SitemapTests(unittest.TestCase):
    def write_source(self, root, body):
        root.mkdir(parents=True, exist_ok=True)
        (root / "sitemap.xml").write_text(
            '<?xml version="1.0" encoding="UTF-8"?>\n'
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
            '{}</urlset>'.format(body), encoding="utf-8")

    def test_alias_conflict_raises_and_keeps_source(self):
        with tempfile.TemporaryDirectory(dir=TEMP_ROOT) as tmp:
            source, output = Path(tmp) / "src", Path(tmp) / "out"
            self.write_source(source, "<url><loc>https://gtamapdata.org/</loc></url>"
                                      "<url><loc>https://gtamapdata.org/countries/usa/index.html</loc></url>")
            with self.assertRaisesRegex(ValueError, "conflicts with existing sitemap alias"):
                sitemap.write_sitemap(source, output, [{"iso3": "USA"}])
            self.assertFalse((output / "sitemap.xml").exists())

    def test_source_entries_preserved_and_pages_added(self):
        with tempfile.TemporaryDirectory(dir=TEMP_ROOT) as tmp:
            source, output = Path(tmp) / "src", Path(tmp) / "out"
            self.write_source(source, "<!-- keep-comment -->"
                                      "<url><loc>https://gtamapdata.org/</loc></url>")
            sitemap.write_sitemap(source, output, [{"iso3": "USA"}])
            text = (output / "sitemap.xml").read_text(encoding="utf-8")
            self.assertIn("keep-comment", text)
            ns = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
            locs = [node.text for node in ET.fromstring(text).findall(ns + "url/" + ns + "loc")]
            self.assertIn("https://gtamapdata.org/", locs)
            self.assertEqual(len(locs), 1 + 9 + 9)
            self.assertEqual(locs.count("https://gtamapdata.org/countries/usa/"), 1)

    def test_existing_exact_canonical_entry_preserved(self):
        with tempfile.TemporaryDirectory(dir=TEMP_ROOT) as tmp:
            source, output = Path(tmp) / "src", Path(tmp) / "out"
            self.write_source(source, "<url><loc>https://gtamapdata.org/</loc></url>"
                                      "<url><loc>https://gtamapdata.org/countries/usa/</loc></url>")
            sitemap.write_sitemap(source, output, [{"iso3": "USA"}])
            ns = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
            locs = [node.text for node in ET.parse(output / "sitemap.xml").getroot()
                    .findall(ns + "url/" + ns + "loc")]
            self.assertEqual(locs.count("https://gtamapdata.org/countries/usa/"), 1)

    def test_verifier_detects_alias_collision(self):
        locs = ["https://gtamapdata.org/countries/usa/",
                "https://gtamapdata.org/countries/usa/index.html"]
        with self.assertRaisesRegex(verify.VerificationError, "alias collision"):
            verify.validate_sitemap_aliases(locs)


class CoverageYearTests(unittest.TestCase):
    def levels(self):
        return {
            "0": {"status": "features", "rows": 2, "years": [2010, 2020]},
            "1": {"status": "features", "rows": 3, "years": [2020]},
            "2": {"status": "no_file", "rows": None, "years": []},
            "3": {"status": "no_file", "rows": None, "years": []},
        }

    def rows_html(self, adm0="2 rows; observed snapshot years: 2010, 2020",
                  adm1="3 rows; observed snapshot years: 2020"):
        return ("<table><tr><th>Level</th><th>Years</th></tr>"
                "<tr><th>ADM0</th><td>{}</td></tr>"
                "<tr><th>ADM1</th><td>{}</td></tr>"
                "<tr><th>ADM2</th><td>No file; no observed years</td></tr>"
                "<tr><th>ADM3</th><td>No file; no observed years</td></tr></table>").format(adm0, adm1)

    def test_valid_per_level_years_pass(self):
        verify.check_coverage_rows(parse_html(self.rows_html()), self.levels(), "page")

    def test_same_year_from_other_level_does_not_mask_missing_year(self):
        page = parse_html(self.rows_html(adm1="No file; no observed years"))
        with self.assertRaisesRegex(verify.VerificationError, "ADM1 coverage years"):
            verify.check_coverage_rows(page, self.levels(), "page")

    def test_missing_year_in_own_level_rejected(self):
        page = parse_html(self.rows_html(adm0="2 rows; observed snapshot years: 2020"))
        with self.assertRaisesRegex(verify.VerificationError, "ADM0 coverage years"):
            verify.check_coverage_rows(page, self.levels(), "page")

    def test_row_count_equal_to_year_does_not_false_positive(self):
        levels = self.levels()
        levels["0"] = {"status": "features", "rows": 2020, "years": [2020]}
        page = parse_html(self.rows_html(adm0="2020 rows; observed snapshot years: 2020",
                                         adm1="3 rows; observed snapshot years: 2020"))
        verify.check_coverage_rows(page, levels, "page")


class DynamicCountTests(unittest.TestCase):
    def make_fixture(self, root, stats_count=3):
        (root / "data").mkdir(parents=True)
        (root / "assets").mkdir(parents=True)
        (root / "open-data").mkdir(parents=True)
        no_file = {"status": "no_file", "rows": None, "years": []}
        levels = lambda first: {"0": first, "1": dict(no_file), "2": dict(no_file), "3": dict(no_file)}
        coverage = {
            "release_version": "vtest",
            "countries": {
                "TWN": {"name": "Taiwan test", "zip_bytes": 100,
                        "levels": levels({"status": "features", "rows": 2, "years": [2018, 2022]})},
                "BRA": {"name": "Brazil", "zip_bytes": 200,
                        "levels": levels({"status": "features", "rows": 1, "years": [2020]})},
                "NOR": {"name": "Norway", "zip_bytes": 300, "levels": levels(dict(no_file))},
            },
        }
        (root / "assets/country-coverage.json").write_text(json.dumps(coverage), encoding="utf-8")
        (root / "data/stats.json").write_text(json.dumps(
            {"version": "vtest", "country_zips": stats_count}), encoding="utf-8")
        manifest = [
            {"iso3": "TWN", "zip_bytes": "100", "entity_type": "region", "label_cn": "中国台湾地区", "label_en": "China Taiwan region"},
            {"iso3": "BRA", "zip_bytes": "200", "entity_type": "country", "label_cn": "", "label_en": "Brazil"},
            {"iso3": "NOR", "zip_bytes": "300", "entity_type": "country", "label_cn": "", "label_en": "Norway"},
        ]
        with (root / "data/country_manifest.csv").open("w", encoding="utf-8", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=["iso3", "zip_bytes", "entity_type", "label_cn", "label_en"])
            writer.writeheader()
            writer.writerows(manifest)
        packages = [
            {"iso3": "TWN", "entity_type": "region", "zip_bytes": "100", "zip_sha256": "a" * 64,
             "download_url": "https://data.example/TWN.zip"},
            {"iso3": "BRA", "entity_type": "country", "zip_bytes": "200", "zip_sha256": "b" * 64,
             "download_url": "https://data.example/BRA.zip"},
            {"iso3": "NOR", "entity_type": "country", "zip_bytes": "300", "zip_sha256": "c" * 64,
             "download_url": "https://data.example/NOR.zip"},
        ]
        with (root / "open-data/v1.1-country-packages.csv").open("w", encoding="utf-8", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=["iso3", "entity_type", "zip_bytes", "zip_sha256", "download_url"])
            writer.writeheader()
            writer.writerows(packages)
        lines = [
            "# fixture manifest",
            "path,n_rows,years_covered",
            "countries/TWN/TWN_adm0_timeseries.parquet,2,2018;2022",
            "countries/BRA/BRA_adm0_timeseries.parquet,1,2020",
        ]
        (root / "data/manifest.csv").write_text("\n".join(lines) + "\n", encoding="utf-8")

    def test_three_country_fixture_is_accepted_without_244_constant(self):
        with tempfile.TemporaryDirectory(dir=TEMP_ROOT) as tmp:
            root = Path(tmp) / "source"
            self.make_fixture(root, stats_count=3)
            version, countries, packages, coverage = verify.read_inputs(root)
            self.assertEqual(version, "vtest")
            self.assertEqual(len(countries), 3)
            self.assertEqual(len(packages), 3)
            self.assertEqual(len(coverage), 3)

    def test_stats_count_mismatch_is_rejected(self):
        with tempfile.TemporaryDirectory(dir=TEMP_ROOT) as tmp:
            root = Path(tmp) / "source"
            self.make_fixture(root, stats_count=2)
            with self.assertRaisesRegex(verify.VerificationError, "expected 3 packages"):
                verify.read_inputs(root)


if __name__ == "__main__":
    unittest.main(verbosity=2)
