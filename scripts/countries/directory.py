"""Render the static country and territory directory for one locale."""

from html import escape
import json
import re
import unicodedata

from country_i18n import (HTML_LANG, LANGS, LANG_NAMES, LICENSE_NAME, LICENSE_URL, SITE, UI,
                          attribution_url, directory_url, page_url)
from country_directory_chrome import render_footer, render_header
from country_names import display_lang, display_name

try:
    from pypinyin import Style as _PinyinStyle
    from pypinyin import lazy_pinyin as _lazy_pinyin
    from pypinyin import load_phrases_dict as _load_phrases_dict
except Exception:  # pragma: no cover - exercised when pypinyin is unavailable
    _PinyinStyle = None
    _lazy_pinyin = None
    _load_phrases_dict = None

# Country names whose first character is polyphonic and whose default dictionary
# reading would give the wrong grouping letter (e.g. 秘鲁 Mìlǔ, not Bìlǔ).
if _lazy_pinyin is not None and _load_phrases_dict is not None:
    try:
        _load_phrases_dict({"秘鲁": [["mi4"], ["lu3"]]})
    except Exception:  # pragma: no cover - older/incompatible pypinyin data
        pass

_HAN = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]")


def _letter(name: str) -> str:
    text = str(name or "").strip()
    if not text:
        return "#"
    first = text[:1].upper()
    if "A" <= first <= "Z":
        return first
    # Fold Latin diacritics (É->E, Î->I, Ö->O) so accented display names keep
    # their base-letter group; non-Latin scripts remain in the "#" group.
    base = "".join(
        ch for ch in unicodedata.normalize("NFKD", first)
        if not unicodedata.combining(ch)
    )[:1].upper()
    return base if "A" <= base <= "Z" else "#"


def _zh_initial(profile, name: str) -> str:
    """Return the grouping letter for a Chinese directory display name.

    Uses pypinyin's first letter for Han names. If pypinyin is unavailable or a
    name cannot be converted, falls back to the English name's initial so the
    grouping stays deterministic and every entry remains reachable.
    """
    english = str(profile.get("name") or "")
    text = str(name or "").strip()
    if _lazy_pinyin is None or not text:
        return _letter(english or text)
    if not _HAN.match(text[:1]):
        return _letter(text)
    try:
        initials = _lazy_pinyin(text, style=_PinyinStyle.FIRST_LETTER)
    except Exception:
        return _letter(english or text)
    letter = str(initials[0] if initials else "").strip()[:1].upper()
    return letter if "A" <= letter <= "Z" else _letter(english or text)


def _alternates():
    return "".join(
        '<link rel="alternate" hreflang="{}" href="{}">'.format(
            HTML_LANG[loc], escape(SITE + directory_url(loc)))
        for loc in LANGS
    ) + '<link rel="alternate" hreflang="x-default" href="{}">'.format(escape(SITE + directory_url("en")))


def _language_nav(locale):
    items = []
    for loc in LANGS:
        current = ' aria-current="page"' if loc == locale else ""
        items.append('<a href="{}" hreflang="{}" lang="{}"{}>{}</a>'.format(
            directory_url(loc), HTML_LANG[loc], HTML_LANG[loc], current, escape(LANG_NAMES[loc])))
    return '<nav class="country-languages" aria-label="{}">{}</nav>'.format(
        escape(UI[locale]["language"]), "".join(items))


def _group_key(profile, locale: str, name: str) -> str:
    return _zh_initial(profile, name) if locale == "zh" else _letter(name)


def _license_html(locale):
    anchor = '<a href="{}" rel="license">{}</a>'.format(escape(LICENSE_URL, quote=True), escape(LICENSE_NAME))
    return escape(UI[locale]["project_license"]).replace("{license}", anchor)


def render_directory(release_version: str, profiles: list[dict], locale: str = "en") -> str:
    """Return a crawlable directory of country and territory pages."""
    if locale not in LANGS:
        raise ValueError("unsupported directory locale: {}".format(locale))
    entries = []
    for profile in profiles:
        name = display_name(profile, locale)
        if not name.strip():
            continue
        entries.append((name, profile))
    entries.sort(key=lambda item: (item[0].casefold(), str(item[1].get("iso3") or "")))

    groups: dict[str, list[tuple[str, dict]]] = {}
    for name, profile in entries:
        groups.setdefault(_group_key(profile, locale, name), []).append((name, profile))

    order = sorted(groups, key=lambda key: (key == "#", key))
    nav = " ".join(
        '<a href="#letter-{}">{}</a>'.format(escape(key.lower(), quote=True), escape(key))
        for key in order
    )
    sections = []
    for key in order:
        items = []
        for name, p in groups[key]:
            iso = str(p.get("iso3") or "")
            name_lang = display_lang(p, locale)
            # English alias keeps cross-locale search working; the visible
            # localized name and ISO3 are already present in the link itself.
            search_names = display_name(p, "en")
            entity_type = str(p.get("entity_type") or "country")
            entity_attr = (' data-entity-type="{}"'.format(escape(entity_type, quote=True))
                           if entity_type != "country" else "")
            search_attr = (' data-search="{}"'.format(escape(search_names, quote=True))
                           if locale != "en" and search_names else "")
            items.append(
                '<li{}><a href="{}"{}><span class="country-name">{}</span> <span class="country-code">{}</span></a></li>'.format(
                    entity_attr + search_attr,
                    escape(page_url(iso, locale), quote=True),
                    ' lang="{}"'.format(escape(name_lang, quote=True)) if name_lang else "",
                    escape(name), escape(iso)))
        label = escape(key)
        aria = ' aria-label="{}"'.format(escape(UI[locale]["other"])) if key == "#" else ""
        sections.append(
            '    <section class="country-group" id="letter-{}">\n'
            '      <h2{}>{}</h2>\n      <ul class="country-directory">\n{}\n      </ul>\n    </section>'.format(
                escape(key.lower(), quote=True), aria, label, "\n".join(items)))
    body = "".join(sections) if sections else "<p>{}</p>".format(escape(UI[locale]["no_sources"]))
    version, count = escape(str(release_version)), len(entries)
    ui = UI[locale]
    canonical = SITE + directory_url(locale)
    attribution_path = attribution_url(locale)
    json_ld = {
        "@context": "https://schema.org", "@type": "CollectionPage",
        "url": canonical, "name": ui["dir_title"], "inLanguage": HTML_LANG[locale],
        "license": LICENSE_URL, "isPartOf": {"@id": SITE + "/#dataset"},
        "about": {"@id": SITE + "/#dataset"},
    }
    json_ld_text = json.dumps(json_ld, ensure_ascii=False, separators=(",", ":"))
    json_ld_text = json_ld_text.replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
    return '''<!doctype html>
<html lang="{html_lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{title}</title>
  <meta name="description" content="{desc}">
  <link rel="canonical" href="{canonical}">{alternates}
  <link rel="license" href="{license_url}">
  <link rel="stylesheet" href="/assets/css/style.css?v=20261217-r2">
  <link rel="stylesheet" href="/assets/css/country-pages.css?v=20261217-r2">
  <link rel="stylesheet" href="/assets/css/country-directory.css?v=20261218-m3">
  <script src="/assets/js/country-directory.js?v=20261218-m3" defer></script>
  <script type="application/ld+json">{json_ld}</script>
</head>
<body>
{site_header}
  <main class="country-page container" id="main" lang="{html_lang}">
    <nav class="country-actions" aria-label="{breadcrumb}">
      <a href="/">{home}</a>
      <a href="/api/v1/countries.json">{api}</a>
    </nav>
    {language_nav}
    <h1>{heading}</h1>
    <p>{intro}</p>
    <nav class="country-letter-nav" aria-label="{jump}">
      {nav}
    </nav>
{body}
    <footer class="country-license">
      <p class="project-license">{license_html}</p>
      <p><a href="{attribution_path}">{attribution}</a></p>
    </footer>
  </main>
{site_footer}
</body>
</html>'''.format(
        html_lang=HTML_LANG[locale], title=escape(ui["dir_title"]), desc=escape(ui["dir_desc"].format(count=count)),
        canonical=escape(canonical), alternates=_alternates(), breadcrumb=escape(ui["breadcrumb"]),
        home=escape(ui["dir_home"]), api=escape(ui["dir_api"]), language_nav=_language_nav(locale),
        heading=escape(ui["browse"]), intro=escape(ui["dir_intro"].format(count=count, version=version)),
        jump=escape(ui["dir_jump"]), nav=nav, body=body, license_url=escape(LICENSE_URL, quote=True),
        json_ld=json_ld_text, license_html=_license_html(locale),
        attribution_path=escape(attribution_path, quote=True), attribution=escape(ui["attribution"]),
        site_header=render_header(locale), site_footer=render_footer(locale))
