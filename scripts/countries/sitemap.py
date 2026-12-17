"""Merge the existing sitemap with canonical localized country pages."""

from pathlib import Path
from urllib.parse import urljoin, urlsplit
import xml.etree.ElementTree as ET

from country_i18n import LANGS, directory_url, page_url


_NAMESPACE = "http://www.sitemaps.org/schemas/sitemap/0.9"
_URL = f"{{{_NAMESPACE}}}url"
_LOC = f"{{{_NAMESPACE}}}loc"


def _page_key(url: str) -> tuple[str, str, str]:
    """Identify common static-host aliases without changing existing entries."""
    parts = urlsplit(url)
    path = parts.path or "/"
    if path.endswith("/index.html"):
        path = path[:-len("index.html")]
    elif path.endswith(".html"):
        path = path[:-len(".html")]
    path = path.rstrip("/") or "/"
    return parts.scheme.lower(), parts.netloc.lower(), path


def write_sitemap(source_root: Path, output_root: Path, profiles: list[dict]) -> None:
    """Preserve the source sitemap and add every localized directory and country page."""
    parser = ET.XMLParser(target=ET.TreeBuilder(insert_comments=True))
    tree = ET.parse(source_root / "sitemap.xml", parser=parser)
    root = tree.getroot()
    if root.tag != f"{{{_NAMESPACE}}}urlset":
        raise ValueError("source sitemap must be a sitemap urlset")

    locations = [node.text.strip() for node in root.findall(f"{_URL}/{_LOC}")
                 if node.text and node.text.strip()]
    if not locations:
        raise ValueError("source sitemap has no canonical URLs")
    origin = urlsplit(locations[0])
    if origin.scheme not in ("http", "https") or not origin.netloc:
        raise ValueError("source sitemap must contain absolute canonical URLs")
    base = f"{origin.scheme}://{origin.netloc}/"
    seen = {}
    for existing in locations:
        seen.setdefault(_page_key(existing), []).append(existing)

    pages = []
    for locale in LANGS:
        pages.append(directory_url(locale))
        pages.extend(page_url(profile["iso3"], locale) for profile in profiles)
    for page in pages:
        if not isinstance(page, str) or not page.strip():
            raise ValueError("country page_url must be a non-empty string")
        url = urljoin(base, page.strip())
        parts = urlsplit(url)
        if (parts.scheme.lower(), parts.netloc.lower()) != (origin.scheme.lower(), origin.netloc.lower()):
            raise ValueError(f"country page URL is outside the canonical origin: {page}")
        if parts.query or parts.fragment:
            raise ValueError(f"country page URL must not contain a query or fragment: {page}")
        key = _page_key(url)
        if key in seen:
            if url in seen[key]:
                # Preserve the exact existing source entry; do not add a duplicate.
                continue
            raise ValueError(f"country page URL conflicts with existing sitemap alias {seen[key][0]!r}: {url}")
        entry = ET.SubElement(root, _URL)
        ET.SubElement(entry, _LOC).text = url
        seen[key] = [url]

    ET.register_namespace("", _NAMESPACE)
    output_root.mkdir(parents=True, exist_ok=True)
    tree.write(output_root / "sitemap.xml", encoding="utf-8", xml_declaration=True)
