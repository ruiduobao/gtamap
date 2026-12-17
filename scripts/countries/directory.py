"""Render the static country and territory directory."""

from html import escape


def _letter(name: str) -> str:
    """Grouping key: initial A-Z, everything else under '#'. Returns '' when absent."""
    first = name[:1].upper()
    return first if "A" <= first <= "Z" else "#"


def render_directory(release_version: str, profiles: list[dict]) -> str:
    """Return a crawlable directory of country and territory pages."""
    clean = sorted(
        (p for p in profiles if str(p.get("name") or "").strip()),
        key=lambda p: (str(p["name"]).casefold(), str(p.get("iso3") or "")),
    )
    groups: dict[str, list[dict]] = {}
    for profile in clean:
        groups.setdefault(_letter(str(profile["name"])), []).append(profile)

    order = sorted(groups, key=lambda k: (k == "#", k))
    nav = " ".join(
        f'<a href="#letter-{escape(k.lower(), quote=True)}">{escape(k)}</a>'
        for k in order
    )
    sections = []
    for key in order:
        items = "\n".join(
            f'      <li><a href="{escape(str(p.get("page_url") or ""), quote=True)}">'
            f'{escape(str(p["name"]))}'
            + (f' <span lang="zh">{escape(str(p.get("name_zh")))}</span>' if p.get("name_zh") else "")
            + f' <span class="country-code">{escape(str(p.get("iso3") or ""))}</span></a></li>'
            for p in groups[key]
        )
        label = escape(key)
        aria = ' aria-label="Other"' if key == "#" else ""
        sections.append(
            f'    <section class="country-group" id="letter-{escape(key.lower(), quote=True)}">\n'
            f'      <h2{aria}>{label}</h2>\n      <ul class="country-directory">\n{items}\n      </ul>\n    </section>'
        )
    body = "\n".join(sections) if sections else "<p>No countries or territories available.</p>"
    version = escape(str(release_version))
    count = len(clean)
    return f'''<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Countries and territories | GTAmap</title>
  <meta name="description" content="Browse GTAmap administrative boundary data for {count} countries and territories by name and ISO3 code.">
  <link rel="canonical" href="https://gtamapdata.org/countries/">
  <link rel="stylesheet" href="/assets/css/style.css">
  <link rel="stylesheet" href="/assets/css/country-pages.css">
</head>
<body>
  <main class="country-page container" id="main">
    <nav class="country-actions" aria-label="Directory navigation">
      <a href="/">GTAmap home</a>
      <a href="/api/v1/countries.json">Countries API (JSON)</a>
    </nav>
    <h1>Countries and territories</h1>
    <p>Browse all {count} countries and territories in GTAmap {version}, listed by name and ISO3 code.</p>
    <nav class="country-letter-nav" aria-label="Jump to letter">
      {nav}
    </nav>
{body}
  </main>
</body>
</html>'''
