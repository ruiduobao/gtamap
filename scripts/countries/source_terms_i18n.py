"""Read the generated nine-language display map for source metadata."""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

_ROOT = Path(__file__).resolve().parents[2]
_DATA = _ROOT / "assets/data/source-terms-i18n.json"


@lru_cache(maxsize=1)
def _maps():
    with _DATA.open(encoding="utf-8") as stream:
        return json.load(stream)


def _value(kind: str, raw: str, lang: str) -> str:
    raw = "" if raw is None else str(raw)
    data = _maps()
    values = data.get(kind, {}).get(raw)
    if not values:
        return raw
    try:
        index = data["languages"].index(lang)
    except ValueError:
        index = 0
    return values[index] or raw


def localize_name(raw: str, lang: str) -> str:
    return _value("source_names", raw, lang)


def localize_license(raw: str, lang: str) -> str:
    return _value("source_licenses", raw, lang)
