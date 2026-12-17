"""Render the static country and territory directory for one locale."""

from html import escape

from country_i18n import HTML_LANG, LANGS, LANG_NAMES, SITE, UI, directory_url, page_url


def _letter(name: str) -> str:
    first = name[:1].upper()
    return first if "A" <= first <= "Z" else "#"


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


def _display_name(profile, locale):
    if locale == "zh" and str(profile.get("name_zh") or "").strip():
        return str(profile["name_zh"]).strip()
    return str(profile["name"])


def render_directory(release_version: str, profiles: list[dict], locale: str = "en") -> str:
    """Return a crawlable directory of country and territory pages."""
    if locale not in LANGS:
        raise ValueError("unsupported directory locale: {}".format(locale))
    clean = sorted(
        (p for p in profiles if str(p.get("name") or "").strip()),
        key=lambda p: (_display_name(p, locale).casefold(), str(p.get("iso3") or "")),
    )
    groups: dict[str, list[dict]] = {}
    for profile in clean:
        groups.setdefault(_letter(_display_name(profile, locale)), []).append(profile)

    order = sorted(groups, key=lambda key: (key == "#", key))
    nav = " ".join(
        '<a href="#letter-{}">{}</a>'.format(escape(key.lower(), quote=True), escape(key))
        for key in order
    )
    sections = []
    for key in order:
        items = []
        for p in groups[key]:
            iso = str(p.get("iso3") or "")
            name = _display_name(p, locale)
            name_html = escape(name)
            if locale != "zh" and p.get("name_zh") and p["name_zh"] != name:
                name_html += ' <span lang="zh">{}</span>'.format(escape(str(p["name_zh"])))
            items.append(
                '      <li><a href="{}"{}>{} <span class="country-code">{}</span></a></li>'.format(
                    escape(page_url(iso, locale), quote=True),
                    ' lang="zh"' if locale == "zh" else "",
                    name_html, escape(iso)))
        label = escape(key)
        aria = ' aria-label="{}"'.format(escape(UI[locale]["other"])) if key == "#" else ""
        sections.append(
            '    <section class="country-group" id="letter-{}">\n'
            '      <h2{}>{}</h2>\n      <ul class="country-directory">\n{}\n      </ul>\n    </section>'.format(
                escape(key.lower(), quote=True), aria, label, "\n".join(items)))
    body = "\n".join(sections) if sections else "<p>{}</p>".format(escape(UI[locale]["no_sources"]))
    version, count = escape(str(release_version)), len(clean)
    ui = UI[locale]
    canonical = SITE + directory_url(locale)
    return '''<!doctype html>
<html lang="{html_lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{title}</title>
  <meta name="description" content="{desc}">
  <link rel="canonical" href="{canonical}">{alternates}
  <link rel="stylesheet" href="/assets/css/style.css">
  <link rel="stylesheet" href="/assets/css/country-pages.css?v=20261217-i18n1">
</head>
<body>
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
  </main>
</body>
</html>'''.format(
        html_lang=HTML_LANG[locale], title=escape(ui["dir_title"]), desc=escape(ui["dir_desc"].format(count=count)),
        canonical=escape(canonical), alternates=_alternates(), breadcrumb=escape(ui["breadcrumb"]),
        home=escape(ui["dir_home"]), api=escape(ui["dir_api"]), language_nav=_language_nav(locale),
        heading=escape(ui["browse"]), intro=escape(ui["dir_intro"].format(count=count, version=version)),
        jump=escape(ui["dir_jump"]), nav=nav, body=body)
