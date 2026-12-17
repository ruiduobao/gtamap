"""Localized display names for country pages and directories."""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

from country_i18n import HTML_LANG, LANGS

DATA = Path(__file__).resolve().parents[2] / "assets/data/country-names-i18n.json"


@lru_cache(maxsize=1)
def _names() -> dict[str, dict[str, str]]:
    payload = json.loads(DATA.read_text(encoding="utf-8"))
    if payload.get("languages") != list(LANGS):
        raise ValueError("country-names-i18n.json: language order mismatch")
    names = payload.get("names")
    if not isinstance(names, dict):
        raise ValueError("country-names-i18n.json: missing names map")
    return names


def display_name(profile: dict, locale: str) -> str:
    """Return the localized display name without modifying raw API fields."""
    if locale not in LANGS:
        raise ValueError(f"unsupported locale: {locale}")
    iso = str(profile.get("iso3") or "").upper()
    localized = _names().get(iso, {}).get(locale, "").strip()
    if localized:
        return localized
    if locale == "zh":
        return str(profile.get("name_zh") or profile.get("name") or "").strip()
    return str(profile.get("name") or "").strip()


def display_lang(profile: dict, locale: str) -> str:
    """Return the language tag that actually describes display_name()."""
    iso = str(profile.get("iso3") or "").upper()
    if _names().get(iso, {}).get(locale, "").strip():
        return HTML_LANG[locale]
    return "zh-CN" if locale == "zh" and profile.get("name_zh") else "en"
