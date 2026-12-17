"""Render a static GTAmap country or territory dataset page for one locale."""

import html
import json
import re
from urllib.parse import urlsplit

from country_i18n import (HTML_LANG, LANGS, LANG_NAMES, LICENSE_NAME, LICENSE_URL, SITE, UI,
                          YEAR_PROVENANCE_PATH, directory_url, page_url)
from country_names import display_lang as localized_lang
from country_names import display_name as localized_name
from source_terms_i18n import localize_license, localize_name


def _text(value):
    return "" if value is None else str(value)


def _escape(value):
    return html.escape(_text(value), quote=True)


def _http_url(value):
    value = _text(value).strip()
    try:
        parts = urlsplit(value)
        if parts.scheme.lower() in ("http", "https") and parts.netloc and not any(c.isspace() or ord(c) < 32 for c in value):
            return value
    except ValueError:
        pass
    return ""


def _api_url(value):
    value = _text(value).strip()
    try:
        parts = urlsplit(value)
        if any(c.isspace() or ord(c) < 32 or c == "\\" for c in value):
            return ""
        if not parts.scheme and not parts.netloc and value.startswith("/") and not value.startswith("//"):
            return value
        if parts.scheme == "https" and parts.netloc.lower() == "gtamapdata.org":
            return value
    except ValueError:
        pass
    return ""


def _fmt(locale, key, **fields):
    return UI[locale][key].format(**fields)


def _license_html(locale):
    anchor = '<a href="{}" rel="license">{}</a>'.format(_escape(LICENSE_URL), _escape(LICENSE_NAME))
    return _escape(UI[locale]["project_license"]).replace("{license}", anchor)


def _alternates(iso):
    links = []
    for loc in LANGS:
        links.append('<link rel="alternate" hreflang="{}" href="{}">'.format(
            HTML_LANG[loc], _escape(SITE + page_url(iso, loc))))
    links.append('<link rel="alternate" hreflang="x-default" href="{}">'.format(
        _escape(SITE + page_url(iso, "en"))))
    return "".join(links)


def _language_nav(iso, locale):
    items = []
    for loc in LANGS:
        current = ' aria-current="page"' if loc == locale else ""
        items.append('<a href="{}" hreflang="{}" lang="{}"{}>{}</a>'.format(
            page_url(iso, loc), HTML_LANG[loc], HTML_LANG[loc], current, _escape(LANG_NAMES[loc])))
    return '<nav class="country-languages" aria-label="{}">{}</nav>'.format(
        _escape(UI[locale]["language"]), "".join(items))


def render_country(profile: dict, locale: str = "en") -> str:
    """Return a complete HTML document for the supplied profile and locale."""
    if locale not in LANGS:
        raise ValueError("unsupported country locale: {}".format(locale))
    iso = _text(profile.get("iso3")).upper()
    if not re.fullmatch(r"[A-Z]{3}", iso):
        raise ValueError("iso3 must contain three ASCII letters")
    if _text(profile.get("page_url")) != "/countries/" + iso.lower() + "/":
        raise ValueError("page_url must be the canonical lowercase ISO3 country path")
    canonical = SITE + page_url(iso, locale)
    name = _text(profile.get("name")).strip() or iso
    local_name = localized_name(profile, locale)
    display_name_html = _escape(local_name)
    display_lang_tag = localized_lang(profile, locale)
    entity = "territory" if iso == "TWN" else (_text(profile.get("entity_type")).strip() or "country or territory")
    entity_label = UI[locale]["territory"] if entity == "region" else UI[locale].get(entity, entity)
    version = _text(profile.get("release_version")).strip()
    package = profile.get("package") or {}
    download_url = _http_url(package.get("download_url"))
    size = package.get("bytes")
    sha = _text(package.get("sha256")).strip()
    levels = profile.get("levels") or {}

    level_rows = []
    description_parts = []
    for level in ("0", "1", "2", "3"):
        item = levels.get(level) or {}
        status, years, rows = item.get("status"), item.get("years") or [], item.get("rows")
        years_text = ", ".join(_text(year) for year in years)
        if status == "features":
            detail = _fmt(locale, "features", rows=_text(rows) if rows is not None else "?", years=years_text or "-")
        elif status == "zero_rows_file":
            detail = UI[locale]["zero"]
        elif status == "no_file":
            detail = UI[locale]["nofile"]
        else:
            detail = UI[locale]["unspecified"]
        description_parts.append("ADM{}: {}".format(level, detail))
        level_rows.append('<tr><th scope="row">ADM{}</th><td>{}</td></tr>'.format(level, _escape(detail)))

    coverage_note = UI[locale]["coverage_note"].rstrip()
    note_end = "" if coverage_note.endswith((".", "。", "।")) else "."
    if locale in ("zh", "ja"):
        description = "{}（{}）— GTAmap {}。{}{}{}".format(
            local_name, iso, version or "v1.1", coverage_note, note_end,
            "；".join(description_parts))
    else:
        description = "{} ({}) — GTAmap {}. {}{} {}".format(
            local_name, iso, version or "v1.1", coverage_note, note_end,
            "; ".join(description_parts))
    if len(description) > 5000:
        description = description[:4999].rstrip() + "…"
    meta_description = _fmt(locale, "meta_desc", name=local_name, iso=iso, version=version or "v1.1")
    if len(meta_description) > 160:
        meta_description = meta_description[:159].rstrip() + "…"
    title = _fmt(locale, "title", name=local_name, iso=iso)
    if len(title) > 60:
        title = _fmt(locale, "title_short", name=local_name, iso=iso)
    api_url = _api_url(profile.get("api_url"))
    alternate = ('<link rel="alternate" type="application/json" href="{}">'.format(_escape(api_url))
                 if api_url else "")

    attribution_path = "/docs/{}/attribution".format(locale)
    dataset = {
        "@context": "https://schema.org", "@type": "Dataset",
        "@id": canonical + "#dataset", "url": canonical, "name": title, "description": description,
        "inLanguage": HTML_LANG[locale],
        "creator": {"@type": "Organization", "name": "GTAmap Project", "url": SITE + "/"},
        "isPartOf": {"@id": SITE + "/#dataset"}, "spatialCoverage": {"@type": "Place", "name": local_name},
        "license": LICENSE_URL,
        "usageInfo": SITE + attribution_path,
    }
    if version:
        dataset["version"] = version
    if download_url:
        distribution = {"@type": "DataDownload", "contentUrl": download_url,
                        "encodingFormat": "application/zip", "name": iso + " GeoParquet ZIP"}
        if isinstance(size, int) and not isinstance(size, bool) and size >= 0:
            distribution["contentSize"] = "{} bytes".format(size)
        dataset["distribution"] = [distribution]
    json_ld = json.dumps(dataset, ensure_ascii=False, separators=(",", ":"))
    json_ld = json_ld.replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")

    if download_url:
        action = '<a class="button" href="{}">{}</a>'.format(_escape(download_url), _escape(UI[locale]["download"]))
        package_details = [UI[locale]["format"]]
        if isinstance(size, int) and not isinstance(size, bool) and size >= 0:
            package_details.append(_fmt(locale, "size", size=format(size, ",")))
        package_details.append(_fmt(locale, "sha", sha=sha) if sha else "SHA-256: —")
        package_html = "<p>" + "<br>".join(_escape(part) for part in package_details) + "</p>"
    else:
        action = "<p>{}</p>".format(_escape(UI[locale]["unspecified"]))
        package_details = []
        if isinstance(size, int) and not isinstance(size, bool) and size >= 0:
            package_details.append(_fmt(locale, "size", size=format(size, ",")))
        if sha:
            package_details.append(_fmt(locale, "sha", sha=sha))
        package_html = "<p>" + "<br>".join(_escape(part) for part in package_details) + "</p>" if package_details else ""

    source_items = []
    for source in profile.get("sources") or []:
        if not isinstance(source, dict):
            continue
        raw_name = _text(source.get("name")).strip()
        source_name = localize_name(raw_name, locale) or UI[locale]["no_sources"]
        source_url = _http_url(source.get("url"))
        label = _escape(source_name)
        if source_url:
            label = '<a href="{}">{}</a>'.format(_escape(source_url), label)
        raw_license = _text(source.get("license")).strip()
        if raw_license:
            license_text = localize_license(raw_license, locale) or raw_license
            label += " — " + _escape(license_text)
        source_items.append("<li>" + label + "</li>")
    sources_html = "<ul>" + "".join(source_items) + "</ul>" if source_items else "<p>{}</p>".format(_escape(UI[locale]["no_sources"]))
    api_link = '<a href="{}">{}</a> · '.format(_escape(api_url), _escape(UI[locale]["api"])) if api_url else ""
    boundary_suffix = {"zh": "行政区划边界", "ja": "の行政境界", "fr": "— limites administratifs", "ko": "행정 경계", "pt": "— limites administrativos", "de": "— Verwaltungsgrenzen", "hi": "प्रशासनिक सीमाएँ", "es": "— límites administrativos", "en": "administrative boundaries"}[locale]
    sentence_end = {"zh": "。", "ja": "。", "hi": "।"}.get(locale, ".")
    terms_space = "" if locale in ("zh", "ja") else " "

    return '''<!doctype html>
<html lang="{html_lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title><meta name="description" content="{meta_description}">
<link rel="canonical" href="{canonical}">{alternates}{alternate}
<link rel="license" href="{license_url}">
<link rel="stylesheet" href="/assets/css/style.css?v=20261217-r2"><link rel="stylesheet" href="/assets/css/country-pages.css?v=20261217-r2">
<script type="application/ld+json">{json_ld}</script></head>
<body><main class="country-page container" lang="{html_lang}">
<nav aria-label="{breadcrumb}"><a href="/">GTAmap</a> / <a href="{dir_url}">{countries_label}</a> / {_iso}</nav>
{language_nav}
<header><h1><span lang="{display_lang}">{display_name}</span> {boundary_suffix}</h1><p>{entity_label} · {_iso} · GTAmap {version}</p></header>
<section class="country-actions" aria-label="{download}">{action}{package_html}<p>{api_link}<a href="{dir_url}">{browse}</a> · <a href="/feedback?iso3={_iso}">{feedback}</a></p></section>
<section class="country-cover"><h2>{coverage}</h2><p>{coverage_note}</p><p class="year-provenance">{year_note} <a href="{year_provenance_path}">{year_provenance_label}</a></p><table><thead><tr><th scope="col">{level}</th><th scope="col">{coverage_years}</th></tr></thead><tbody>{level_rows}</tbody></table></section>
<section class="country-sources compact"><h2>{sources}</h2>{sources_html}<p class="project-license">{license_html}</p><p>v1.1 <a href="/open-data/v1.1-source-terms.csv">{source_terms}</a> · <a href="{attribution_path}">{attribution}</a>{sentence_end}{terms_space}{terms_note}</p></section>
</main></body></html>'''.format(
        html_lang=HTML_LANG[locale], title=_escape(title), meta_description=_escape(meta_description),
        canonical=_escape(canonical), alternates=_alternates(iso), alternate=alternate,
        json_ld=json_ld, breadcrumb=_escape(UI[locale]["breadcrumb"]), dir_url=directory_url(locale),
        countries_label=_escape(UI[locale]["browse"]), _iso=_escape(iso), language_nav=_language_nav(iso, locale),
        display_lang=_escape(display_lang_tag), display_name=display_name_html, boundary_suffix=_escape(boundary_suffix),
        entity_label=_escape(entity_label), version=_escape(version), download=_escape(UI[locale]["download"]),
        action=action, package_html=package_html, api_link=api_link, browse=_escape(UI[locale]["browse"]),
        feedback=_escape(UI[locale]["feedback"]),
        coverage=_escape(UI[locale]["coverage"]), coverage_note=_escape(UI[locale]["coverage_note"]),
        year_note=_escape(UI[locale]["year_note"]), year_provenance_path=_escape(YEAR_PROVENANCE_PATH),
        year_provenance_label=_escape(UI[locale]["year_provenance"]),
        level=_escape(UI[locale]["level"]), coverage_years=_escape(UI[locale]["coverage_years"]),
        level_rows="".join(level_rows), sources=_escape(UI[locale]["sources"]), sources_html=sources_html,
        source_terms=_escape(UI[locale]["source_terms"]), attribution=_escape(UI[locale]["attribution"]),
        license_url=_escape(LICENSE_URL), license_html=_license_html(locale),
        attribution_path=_escape(attribution_path), sentence_end=_escape(sentence_end),
        terms_space=terms_space, terms_note=_escape(UI[locale]["terms_note"]))
