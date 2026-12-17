#!/usr/bin/env python3
"""Generate checked-in CLDR display names for the nine country-page locales.

The raw API keeps the authoritative English `name` and original `name_zh`.
This table is only used by the localized HTML directory and country pages.
"""
from __future__ import annotations

import json
from pathlib import Path

from babel import Locale
import pycountry

import profiles as profile_loader
from country_i18n import LANGS

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "assets/data/country-names-i18n.json"

TWN_NAMES = {
    "en": "China Taiwan region",
    "zh": "中国台湾地区",
    "ja": "中国台湾地域",
    "fr": "région de Taïwan (Chine)",
    "ko": "중국 타이완 지역",
    "pt": "região de Taiwan (China)",
    "de": "Region Taiwan (China)",
    "hi": "चीन का ताइवान क्षेत्र",
    "es": "región de Taiwán (China)",
}


def main() -> None:
    _, profiles = profile_loader.load_profiles(ROOT)
    territories = {loc: Locale.parse(loc).territories for loc in LANGS}
    names: dict[str, dict[str, str]] = {}
    for profile in profiles:
        iso = profile["iso3"]
        if iso == "TWN":
            names[iso] = {loc: TWN_NAMES[loc] for loc in LANGS}
            continue
        country = pycountry.countries.get(alpha_3=iso)
        alpha2 = country.alpha_2 if country else ("XK" if iso == "XKX" else None)
        row = {"en": str(profile["name"]).strip()}
        for loc in LANGS[1:]:
            value = territories[loc].get(alpha2) if alpha2 else None
            row[loc] = str(value).strip() if value else ""
        # Prefer the authoritative project Chinese name when present; CLDR fills
        # the twelve profiles whose source manifest leaves label_cn empty.
        name_zh = str(profile.get("name_zh") or "").strip()
        if name_zh:
            row["zh"] = name_zh
        missing = [loc for loc in LANGS if not row.get(loc)]
        if missing:
            # A locale may legally share the English spelling, so fall back to
            # the authoritative English name only when CLDR has no entry.
            for loc in missing:
                row[loc] = row["en"]
        names[iso] = {loc: row[loc] for loc in LANGS}

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(
        json.dumps({"languages": list(LANGS), "names": names}, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
        newline="\n",
    )
    print(f"wrote {OUTPUT} ({len(names)} names x {len(LANGS)} locales)")


if __name__ == "__main__":
    main()
