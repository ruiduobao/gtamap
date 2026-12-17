"""Render a static GTAmap country or territory dataset page."""

import html
import json
import re
from urllib.parse import urlsplit


_SITE = "https://gtamapdata.org"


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


def render_country(profile: dict) -> str:
    """Return a complete HTML document for the supplied published profile."""
    iso = _text(profile.get("iso3")).upper()
    if not re.fullmatch(r"[A-Z]{3}", iso):
        raise ValueError("iso3 must contain three ASCII letters")
    page_path = _text(profile.get("page_url"))
    if page_path != "/countries/" + iso.lower() + "/":
        raise ValueError("page_url must be the canonical lowercase ISO3 country path")
    canonical = _SITE + page_path
    name = _text(profile.get("name")).strip() or iso
    name_zh = _text(profile.get("name_zh")).strip()
    display_name = _escape(name)
    if name_zh and name_zh != name:
        display_name += ' / <span lang="zh">{}</span>'.format(_escape(name_zh))
    entity = "territory" if iso == "TWN" else (_text(profile.get("entity_type")).strip() or "country or territory")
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
        status = item.get("status")
        years = item.get("years") or []
        years_text = ", ".join(_text(year) for year in years)
        rows = item.get("rows")
        if status == "features":
            row_text = _text(rows) if rows is not None else "unknown"
            year_text = years_text or "not specified"
            detail = "{} rows; observed snapshot years: {}".format(row_text, year_text)
        elif status == "zero_rows_file":
            detail = "File present; 0 rows; no observed years"
        elif status == "no_file":
            detail = "No file; no observed years"
        else:
            detail = "Coverage not specified"
        description_parts.append("ADM{}: {}".format(level, detail))
        level_rows.append("<tr><th scope=\"row\">ADM{}</th><td>{}</td></tr>".format(level, _escape(detail)))

    description = ("{} ({}) administrative boundary snapshots, GTAmap {}. "
                   "Observed snapshot years are not legal effective dates and do not imply continuous annual coverage. {}. {}".format(
                       name, iso, version or "release", "; ".join(description_parts),
                       "Download the GeoParquet ZIP and consult its source terms." if download_url
                       else "Package download details are not available."))
    if len(description) > 5000:
        description = description[:4999].rstrip() + "…"
    meta_description = ("{} ({}) boundary data, GTAmap {}. "
                        "Observed snapshot years are not legal effective dates; "
                        "see coverage and download.").format(name, iso, version or "v1.1")
    full_title = "{} ({}) administrative boundaries | GTAmap".format(name, iso)
    title = full_title
    if len(full_title) > 60:
        title = "{} ({}) | GTAmap".format(name, iso)
    api_url = _api_url(profile.get("api_url"))
    alternate = ('<link rel="alternate" type="application/json" href="{}">'.format(_escape(api_url))
                 if api_url else "")

    dataset = {
        "@context": "https://schema.org", "@type": "Dataset",
        "@id": canonical + "#dataset", "url": canonical,
        "name": title, "description": description,
        "creator": {"@type": "Organization", "name": "GTAmap Project", "url": _SITE + "/"},
        "isPartOf": {"@id": _SITE + "/#dataset"},
        "spatialCoverage": {"@type": "Place", "name": name},
        "license": _SITE + "/docs/en/attribution",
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
        action = '<a class="button" href="{}">Download GeoParquet ZIP</a>'.format(_escape(download_url))
        package_details = ["Format: GeoParquet in ZIP"]
        if isinstance(size, int) and not isinstance(size, bool) and size >= 0:
            package_details.append("Size: {:,} bytes".format(size))
        if sha:
            package_details.append("SHA-256: " + sha)
        else:
            package_details.append("SHA-256: not provided")
        package_html = "<p>" + "<br>".join(_escape(part) for part in package_details) + "</p>"
    else:
        action = "<p>Package download is not available in this profile.</p>"
        package_details = []
        if isinstance(size, int) and not isinstance(size, bool) and size >= 0:
            package_details.append("Size: {:,} bytes".format(size))
        if sha:
            package_details.append("SHA-256: " + sha)
        package_html = "<p>" + "<br>".join(_escape(part) for part in package_details) + "</p>" if package_details else ""

    source_items = []
    for source in profile.get("sources") or []:
        if not isinstance(source, dict):
            continue
        source_name = _text(source.get("name")).strip() or "Unnamed source"
        source_url = _http_url(source.get("url"))
        label = _escape(source_name)
        if source_url:
            label = '<a href="{}">{}</a>'.format(_escape(source_url), label)
        license_text = _text(source.get("license")).strip()
        if license_text:
            label += " — " + _escape(license_text)
        source_items.append("<li>" + label + "</li>")
    sources_html = "<ul>" + "".join(source_items) + "</ul>" if source_items else "<p>No sources are listed in this profile.</p>"
    api_link = '<a href="{}">Country API</a> · '.format(_escape(api_url)) if api_url else ""

    return '''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title><meta name="description" content="{meta_description}">
<link rel="canonical" href="{canonical}">{alternate}
<link rel="stylesheet" href="/assets/css/style.css"><link rel="stylesheet" href="/assets/css/country-pages.css">
<script type="application/ld+json">{json_ld}</script></head>
<body><main class="country-page container">
<nav aria-label="Breadcrumb"><a href="/">GTAmap</a> / <a href="/countries/">Countries and territories</a> / {_iso}</nav>
<header><h1>{display_name} administrative boundaries</h1><p>{entity} · {_iso} · GTAmap {version}</p></header>
<section class="country-actions" aria-label="Download and API">{action}{package_html}<p>{api_link}<a href="/countries/">Browse countries and territories</a></p></section>
<section class="country-cover"><h2>Coverage by administrative level</h2><p>Observed snapshot years are discrete, may have gaps and are not legal effective dates. Coverage differs by level.</p><table><thead><tr><th scope="col">Level</th><th scope="col">Coverage and observed snapshot years</th></tr></thead><tbody>{level_rows}</tbody></table></section>
<section class="country-sources compact"><h2>Sources and attribution</h2>{sources_html}<p>v1.1 <a href="/open-data/v1.1-source-terms.csv">source-terms evidence</a> · <a href="/docs/en/attribution">licence and attribution guidance</a>. Terms vary by source; consult feature-level provenance.</p></section>
</main></body></html>'''.format(title=_escape(title), meta_description=_escape(meta_description), canonical=_escape(canonical),
                                alternate=alternate, json_ld=json_ld, _iso=_escape(iso),
                                display_name=display_name, entity=_escape(entity),
                                version=_escape(version), action=action, package_html=package_html,
                                api_link=api_link, level_rows="".join(level_rows), sources_html=sources_html)
