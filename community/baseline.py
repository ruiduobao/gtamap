"""Read-only release baseline adapter for the local shared boundary editor.

The adapter reads the published *web* GeoJSON layer of a GTAmap release.  The
web layer is a simplified preview export, so every geometry surfaced by this
module is marked ``geometry_quality='preview'``.  It is intentionally not a
replacement for the authoritative full-resolution release packages.

Only a v1.1 release root is accepted.  Legacy v1.0 roots (or a root whose
``stats.json`` lacks a version) are rejected explicitly instead of silently
falling back to older data.  Large GeoJSON files are scanned as byte streams;
only feature properties are decoded while indexing, and full geometry is read
for a single requested feature (or for the tiny ADM0 context layer).
"""

from __future__ import annotations

import copy
import json
import os
import re
import threading
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterator

DEFAULT_DATA_ROOT = Path(__file__).resolve().parent.parent / "data"

EXPECTED_VERSION = "v1.1"
SUPPORTED_LEVELS = (0, 1, 2)
GEOMETRY_QUALITY = "preview"
DEFAULT_SEARCH_LIMIT = 50
CONTEXT_TOLERANCE = 0.20
CONTEXT_COORD_DECIMALS = 3
# Loose map context omits sub-threshold interior rings (tiny lakes/islands in
# the preview mesh).  Large holes are preserved and get() never prunes rings.
CONTEXT_MIN_HOLE_AREA = 1e-4
# The v1.1 ADM2 web layer is published as seven continent/other shards.  A
# shard set is only complete when every expected part is present.
ADM2_SPLIT_PARTS: tuple[str, ...] = (
    "africa",
    "asia",
    "europe",
    "north_america",
    "oceania",
    "other",
    "south_america",
)

# Matches '"', '{', '}' and '\' in a byte stream.  We deliberately do not
# match '[' or ']' because coordinate arrays contain millions of them.
_STRUCTURAL_RE = re.compile(b"[" + bytes([0x22, 0x7B, 0x7D, 0x5C, 0x5C]) + b"]")
_CHUNK_SIZE = 1 << 20


class BaselineError(Exception):
    """Base class for all adapter errors."""


class DataRootError(BaselineError):
    """The supplied data root is missing, incomplete or not a supported release."""


class InvalidQueryError(BaselineError, ValueError):
    """A year/level/limit/query argument is not valid for the adapter API."""


class UnavailableDataError(BaselineError, LookupError):
    """The release does not publish web GeoJSON for the requested combination."""

    def __init__(
        self,
        message: str,
        *,
        year: int | None = None,
        level: int | None = None,
        missing_parts: list[str] | tuple[str, ...] | None = None,
    ) -> None:
        super().__init__(message)
        self.year = year
        self.level = level
        self.missing_parts = list(missing_parts or [])


class OutdatedDataRootError(DataRootError):
    """The root is a legacy v1.0 tree rather than the authoritative v1.1 release."""

    def __init__(
        self,
        path: str | Path,
        actual_version: Any = None,
        message: str | None = None,
    ) -> None:
        self.path = str(path)
        self.actual_version = actual_version
        if message is None:
            found = "no version field" if actual_version is None else f"version={actual_version!r}"
            message = (
                f"Data root {self.path} is not authoritative GTAmap v1.1 "
                f"(stats.json has {found}); legacy v1.0 data is not used as a fallback."
            )
        super().__init__(message)


class AmbiguousUnitIdError(BaselineError, LookupError):
    """A unit_id occurs more than once in the requested release layer."""

    def __init__(
        self,
        unit_id: str,
        *,
        year: int,
        level: int,
        count: int,
        iso3: str | None = None,
        name: str | None = None,
    ) -> None:
        self.unit_id = unit_id
        self.year = year
        self.level = level
        self.count = count
        self.iso3 = iso3
        self.name = name
        label = f"{iso3 or '?'} {name or '?'}".strip()
        super().__init__(
            f"Ambiguous unit_id {unit_id!r} ({label}) at year={year}, level={level}: "
            f"{count} duplicate features; refusing to silently return the first one."
        )


@dataclass(slots=True)
class _IndexEntry:
    unit_id: str
    name: str
    iso3: str
    parent_unit_id: str | None
    conf_grade: str | None
    disputed: Any
    political_view: Any
    area_km2: Any
    src_name: Any
    file_idx: int
    offset: int
    length: int


@dataclass(slots=True)
class _LevelIndex:
    year: int
    level: int
    files: tuple[Path, ...]
    entries: list[_IndexEntry]
    by_id: dict[str, _IndexEntry]
    ambiguous: dict[str, list[_IndexEntry]]
    invalid_features: int

    def public_meta(self, entry: _IndexEntry) -> dict[str, Any]:
        return {
            "unit_id": entry.unit_id,
            "name": entry.name,
            "iso3": entry.iso3,
            "version": 0,
            "level": self.level,
            "year": self.year,
            "snapshot_year": self.year,
            "parent_unit_id": entry.parent_unit_id,
            "conf_grade": entry.conf_grade,
            "disputed": entry.disputed,
            "geometry_quality": GEOMETRY_QUALITY,
        }


def _iter_feature_metadata(path: Path) -> Iterator[tuple[int, int, dict[str, Any]]]:
    """Yield ``(start_byte, end_byte_exclusive, properties)`` for each feature.

    The stream scanner finds feature objects and decodes only their
    ``properties`` object.  Geometry bytes are skipped without being parsed or
    loaded into memory.
    """

    with open(path, "rb") as fh:
        buf = fh.read(_CHUNK_SIZE)
        bracket = -1
        while True:
            idx = buf.find(b'"features"')
            if idx != -1:
                bracket = buf.find(b"[", idx + 10)
                if bracket != -1:
                    break
            more = fh.read(_CHUNK_SIZE)
            if not more:
                raise DataRootError(
                    f"GeoJSON file {path} has no parseable features array."
                )
            buf += more

        chunk = buf[bracket + 1 :]
        base = bracket + 1

        depth = 0
        in_string = False
        escape = False
        collecting_token = False
        token_buf = bytearray()
        pending_props = False
        capturing_props = False
        props_buf = bytearray()
        feature_start: int | None = None
        feature_props: dict[str, Any] | None = None
        done = False

        while chunk and not done:
            pos = 0
            for match in _STRUCTURAL_RE.finditer(chunk):
                p = match.start()
                ch = chunk[p]
                if p > pos:
                    if collecting_token:
                        token_buf.extend(chunk[pos:p])
                    if capturing_props:
                        props_buf.extend(chunk[pos:p])
                    if in_string and escape:
                        # The escaped character was ordinary text (e.g. \t or
                        # \uXXXX body); an escape only covers the next character.
                        escape = False

                if in_string:
                    if capturing_props:
                        props_buf.append(ch)
                    if escape:
                        escape = False
                    elif ch == 0x5C:  # backslash
                        escape = True
                    elif ch == 0x22:  # closing quote
                        in_string = False
                        if collecting_token:
                            collecting_token = False
                            token = bytes(token_buf)
                            token_buf.clear()
                            if depth == 1 and token == b"properties":
                                pending_props = True
                else:
                    if ch == 0x22:  # opening quote
                        if capturing_props:
                            props_buf.append(ch)
                        in_string = True
                        escape = False
                        if depth == 1 and not capturing_props and not pending_props:
                            collecting_token = True
                            token_buf.clear()
                    elif ch == 0x7B:  # '{'
                        depth += 1
                        if depth == 1:
                            feature_start = base + p
                            feature_props = None
                            pending_props = False
                            collecting_token = False
                            token_buf.clear()
                            capturing_props = False
                            props_buf.clear()
                        elif depth == 2 and pending_props:
                            pending_props = False
                            capturing_props = True
                            props_buf.clear()
                            props_buf.append(ch)
                        elif capturing_props:
                            props_buf.append(ch)
                    elif ch == 0x7D:  # '}'
                        if capturing_props:
                            props_buf.append(ch)
                        depth -= 1
                        if capturing_props and depth == 1:
                            capturing_props = False
                            raw_props = bytes(props_buf)
                            try:
                                parsed = json.loads(raw_props.decode("utf-8"))
                            except Exception as exc:
                                raise DataRootError(
                                    f"Invalid properties JSON in {path}: {exc}"
                                ) from exc
                            feature_props = parsed if isinstance(parsed, dict) else {}
                        if depth == 0:
                            end = base + p + 1
                            if feature_start is not None:
                                yield (
                                    feature_start,
                                    end,
                                    feature_props if isinstance(feature_props, dict) else {},
                                )
                                feature_start = None
                        elif depth < 0:
                            done = True
                            break
                    else:
                        # Backslash outside a string is not valid JSON; keep it
                        # only if we are capturing a properties object.
                        if capturing_props:
                            props_buf.append(ch)
                pos = p + 1

            if done:
                break
            if pos < len(chunk):
                if collecting_token:
                    token_buf.extend(chunk[pos:])
                if capturing_props:
                    props_buf.extend(chunk[pos:])
            base += len(chunk)
            chunk = fh.read(_CHUNK_SIZE)


def _normalize_text(value: Any) -> str:
    if value is None:
        return ""
    return unicodedata.normalize("NFKC", str(value)).casefold().strip()


def _strip_accents(value: str) -> str:
    decomposed = unicodedata.normalize("NFKD", value)
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch))


def _round_coord(coord: list[Any]) -> list[Any]:
    result: list[Any] = []
    for value in coord:
        if isinstance(value, bool):
            result.append(value)
            continue
        try:
            number = round(float(value), CONTEXT_COORD_DECIMALS)
        except (TypeError, ValueError):
            result.append(value)
            continue
        if number == 0:
            number = 0.0
        result.append(number)
    return result


def _point_segment_distance_sq(
    point: list[Any], start: list[Any], end: list[Any]
) -> float:
    px, py = float(point[0]), float(point[1])
    ax, ay = float(start[0]), float(start[1])
    bx, by = float(end[0]), float(end[1])
    dx = bx - ax
    dy = by - ay
    if dx == 0 and dy == 0:
        return (px - ax) ** 2 + (py - ay) ** 2
    t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)
    if t < 0.0:
        t = 0.0
    elif t > 1.0:
        t = 1.0
    qx = ax + t * dx
    qy = ay + t * dy
    return (px - qx) ** 2 + (py - qy) ** 2


def _douglas_peucker(points: list[list[Any]], tolerance: float) -> list[list[Any]]:
    if len(points) <= 2:
        return [list(p) for p in points]
    tol_sq = tolerance * tolerance
    keep = [False] * len(points)
    keep[0] = True
    keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        first, last = stack.pop()
        if last - first <= 1:
            continue
        max_dist = -1.0
        max_idx = first
        a = points[first]
        b = points[last]
        for idx in range(first + 1, last):
            dist = _point_segment_distance_sq(points[idx], a, b)
            if dist > max_dist:
                max_dist = dist
                max_idx = idx
        if max_dist > tol_sq:
            keep[max_idx] = True
            stack.append((first, max_idx))
            stack.append((max_idx, last))
    return [list(points[i]) for i, keep_it in enumerate(keep) if keep_it]


def _simplify_ring(ring: list[list[Any]], tolerance: float) -> list[list[Any]]:
    if not ring:
        return []
    if len(ring) <= 4:
        return [_round_coord(p) for p in ring]
    closed = (
        len(ring) > 1
        and len(ring[0]) >= 2
        and len(ring[-1]) >= 2
        and ring[0][0] == ring[-1][0]
        and ring[0][1] == ring[-1][1]
    )
    work = ring[:-1] if closed else ring[:]
    if len(work) <= 3:
        return [_round_coord(p) for p in ring]
    simplified = _douglas_peucker(work, tolerance)
    if closed:
        if len(simplified) < 3:
            return [_round_coord(p) for p in ring]
        simplified.append([simplified[0][0], simplified[0][1]])
    elif len(simplified) < 2:
        return [_round_coord(p) for p in ring]
    return [_round_coord(p) for p in simplified]


def _ring_area_abs(ring: list[list[Any]]) -> float:
    if len(ring) < 4:
        return 0.0
    total = 0.0
    for idx in range(len(ring) - 1):
        try:
            x1, y1 = float(ring[idx][0]), float(ring[idx][1])
            x2, y2 = float(ring[idx + 1][0]), float(ring[idx + 1][1])
        except (IndexError, TypeError, ValueError):
            continue
        total += x1 * y2 - x2 * y1
    return abs(total) / 2.0


def _simplify_polygon(
    polygon: list[list[list[Any]]],
    tolerance: float,
    min_hole_area: float = 0.0,
) -> list[list[list[Any]]]:
    if not polygon:
        return []
    result = [_simplify_ring(polygon[0], tolerance)]
    for hole in polygon[1:]:
        if min_hole_area > 0.0 and _ring_area_abs(hole) <= min_hole_area:
            continue
        result.append(_simplify_ring(hole, tolerance))
    return result


def _simplify_line(line: list[list[Any]], tolerance: float) -> list[list[Any]]:
    if not line:
        return []
    if len(line) <= 2:
        return [_round_coord(p) for p in line]
    return [_round_coord(p) for p in _douglas_peucker(line, tolerance)]


def _simplify_geometry(
    geometry: Any, tolerance: float, min_hole_area: float = 0.0
) -> Any:
    if not isinstance(geometry, dict):
        return geometry
    geom_type = geometry.get("type")
    if geom_type == "Polygon":
        coords = geometry.get("coordinates") or []
        return {
            "type": "Polygon",
            "coordinates": _simplify_polygon(coords, tolerance, min_hole_area),
        }
    if geom_type == "MultiPolygon":
        coords = geometry.get("coordinates") or []
        return {
            "type": "MultiPolygon",
            "coordinates": [
                _simplify_polygon(poly, tolerance, min_hole_area) for poly in coords
            ],
        }
    if geom_type == "GeometryCollection":
        return {
            "type": "GeometryCollection",
            "geometries": [
                _simplify_geometry(sub, tolerance, min_hole_area)
                for sub in (geometry.get("geometries") or [])
            ],
        }
    if geom_type == "LineString":
        coords = geometry.get("coordinates") or []
        return {
            "type": "LineString",
            "coordinates": _simplify_line(coords, tolerance),
        }
    if geom_type == "MultiLineString":
        coords = geometry.get("coordinates") or []
        return {
            "type": "MultiLineString",
            "coordinates": [_simplify_line(line, tolerance) for line in coords],
        }
    return copy.deepcopy(geometry)


def _resolve_data_root(data_root: str | os.PathLike[str] | None) -> Path:
    if data_root is not None:
        path = Path(data_root).expanduser().resolve()
        if not path.is_dir():
            raise DataRootError(f"Data root does not exist or is not a directory: {path}")
        return path
    env_root = os.environ.get("RDB_BASELINE_DATA_ROOT") or os.environ.get(
        "GTAMAP_DATA_ROOT"
    )
    if env_root:
        path = Path(env_root).expanduser().resolve()
        if not path.is_dir():
            raise DataRootError(
                f"Configured data root does not exist or is not a directory: {path}"
            )
        return path
    if DEFAULT_DATA_ROOT.is_dir():
        return DEFAULT_DATA_ROOT.resolve()
    raise DataRootError(
        "No default GTAmap v1.1 data root was found; pass data_root or set "
        "RDB_BASELINE_DATA_ROOT (or GTAMAP_DATA_ROOT)."
    )


def _load_release_stats(root: Path) -> dict[str, Any]:
    stats_path = root / "stats.json"
    if not stats_path.is_file():
        raise DataRootError(f"Missing stats.json in data root: {root}")
    try:
        stats = json.loads(stats_path.read_text(encoding="utf-8"))
    except Exception as exc:
        raise DataRootError(f"Cannot parse stats.json in {root}: {exc}") from exc
    if not isinstance(stats, dict):
        raise DataRootError(f"stats.json in {root} is not a JSON object.")

    version = stats.get("version")
    if version != EXPECTED_VERSION:
        if version is None or str(version).strip().lower() in {
            "v1.0",
            "1.0",
            "v1.0.0",
            "1.0.0",
        }:
            raise OutdatedDataRootError(str(root), actual_version=version)
        raise DataRootError(
            f"Unsupported release version {version!r} in {stats_path}; "
            f"expected {EXPECTED_VERSION!r}."
        )

    web_dir = root / "web"
    if not web_dir.is_dir():
        raise DataRootError(f"Missing web/ directory in data root: {root}")

    anchors_raw = stats.get("anchors")
    if anchors_raw is not None:
        if not isinstance(anchors_raw, list) or not all(
            isinstance(y, int) and not isinstance(y, bool) for y in anchors_raw
        ):
            raise DataRootError(f"Invalid anchors in stats.json: {anchors_raw!r}")
        if not anchors_raw:
            raise DataRootError("stats.json declares no anchor years.")
        stats["_anchors"] = sorted(dict.fromkeys(anchors_raw))
    else:
        years: set[int] = set()
        for p in web_dir.glob("global_adm*_*.geojson"):
            parts = p.stem.split("_")
            if len(parts) >= 3 and parts[1].startswith("adm"):
                try:
                    years.add(int(parts[2]))
                except ValueError:
                    pass
        if not years:
            raise DataRootError(
                f"stats.json has no anchors and no web GeoJSON anchor files were found in {root}."
            )
        stats["_anchors"] = sorted(years)

    map_files = stats.get("map_files")
    if isinstance(map_files, list):
        missing_other: list[str] = []
        missing_adm2: list[str] = []
        adm2_shard_re = re.compile(r"^global_adm2_\d+_[a-z_]+\.geojson$")
        for item in map_files:
            if not isinstance(item, str):
                continue
            name = Path(item).name
            if name.endswith(".geojson") and not (web_dir / name).is_file():
                # Missing ADM2 shards are reported as a partial/incomplete
                # matrix cell (availability + GET refusal) rather than causing
                # the whole adapter to fail before diagnostics can be read.
                if adm2_shard_re.match(name):
                    missing_adm2.append(name)
                else:
                    missing_other.append(name)
        if missing_other:
            raise DataRootError(
                f"Release declares web map files that are missing: {missing_other}; "
                "refusing to serve a partial baseline."
            )
        stats["_missing_declared_adm2"] = sorted(set(missing_adm2))
    else:
        stats["_missing_declared_adm2"] = []
    return stats


def _part_region(filename: str, year: int) -> str:
    prefix = f"global_adm2_{year}_"
    if filename.startswith(prefix) and filename.endswith(".geojson"):
        return filename[len(prefix) : -len(".geojson")]
    return ""


class Baseline:
    """Read-only adapter for one release data root."""

    def __init__(self, data_root: str | os.PathLike[str] | None = None) -> None:
        self.data_root = _resolve_data_root(data_root)
        stats = _load_release_stats(self.data_root)
        self.version: str = stats["version"]
        self.generated: str | None = stats.get("generated")
        self.anchors: tuple[int, ...] = tuple(stats["_anchors"])
        self._stats = stats
        self._lock = threading.RLock()
        self._indexes: dict[tuple[int, int], _LevelIndex] = {}
        self._availability_cache: dict[str, Any] | None = None
        self._context_cache: dict[int, dict[str, Any]] = {}

    # ------------------------------------------------------------------ paths
    def _files_for(self, level: int, year: int) -> list[Path]:
        web_dir = self.data_root / "web"
        if not web_dir.is_dir():
            return []
        if level == 0:
            candidates = [web_dir / f"global_adm0_{year}.geojson"]
        elif level == 1:
            candidates = [web_dir / f"global_adm1_{year}.geojson"]
        else:
            direct = web_dir / f"global_adm2_{year}.geojson"
            split = sorted(web_dir.glob(f"global_adm2_{year}_*.geojson"))
            candidates = ([direct] if direct.is_file() else []) + split
        seen: set[Path] = set()
        result: list[Path] = []
        for path in candidates:
            if path.is_file() and path not in seen:
                seen.add(path)
                result.append(path)
        return result

    def _relative_file(self, path: Path) -> str:
        try:
            return path.relative_to(self.data_root).as_posix()
        except ValueError:
            return path.name

    def _adm2_plan(self, year: int) -> dict[str, Any]:
        """Describe the ADM2 shard set for ``year`` and detect missing shards."""

        web_dir = self.data_root / "web"
        direct = web_dir / f"global_adm2_{year}.geojson"
        split = sorted(
            p for p in web_dir.glob(f"global_adm2_{year}_*.geojson") if p.is_file()
        )
        if direct.is_file() and not split:
            return {
                "mode": "unsplit",
                "files": [direct],
                "complete": True,
                "partial": False,
                "missing_parts": [],
                "missing_files": [],
                "present_map": {},
                "extras": [],
            }
        if not split:
            return {
                "mode": "none",
                "files": [],
                "complete": False,
                "partial": False,
                "missing_parts": [],
                "missing_files": [],
                "present_map": {},
                "extras": [],
            }
        present_map: dict[str, Path] = {}
        extras: list[Path] = []
        for path in split:
            region = _part_region(path.name, year)
            if region in ADM2_SPLIT_PARTS:
                present_map.setdefault(region, path)
            else:
                extras.append(path)
        missing_parts = [r for r in ADM2_SPLIT_PARTS if r not in present_map]
        missing_files = [
            f"web/global_adm2_{year}_{r}.geojson" for r in missing_parts
        ]
        # Also honor a declared-but-absent shard whose filename is nonstandard.
        for name in self._stats.get("_missing_declared_adm2", []):
            if not name.startswith(f"global_adm2_{year}_"):
                continue
            region = name[len(f"global_adm2_{year}_") : -len(".geojson")]
            if region not in ADM2_SPLIT_PARTS and region not in missing_parts:
                missing_parts.append(region)
                missing_files.append(f"web/{name}")
        files = [present_map[r] for r in ADM2_SPLIT_PARTS if r in present_map]
        files.extend(extras)
        complete = not missing_parts
        return {
            "mode": "split",
            "files": files,
            "complete": complete,
            "partial": bool(files) and not complete,
            "missing_parts": missing_parts,
            "missing_files": missing_files,
            "present_map": present_map,
            "extras": extras,
        }

    # ------------------------------------------------------------- validation
    def _validate_level(self, level: Any) -> int:
        if isinstance(level, bool) or not isinstance(level, int) or level not in SUPPORTED_LEVELS:
            raise InvalidQueryError(
                f"level must be one of {SUPPORTED_LEVELS}, got {level!r}."
            )
        return level

    def _validate_year(self, year: Any) -> int:
        if isinstance(year, bool) or not isinstance(year, int):
            raise InvalidQueryError(f"year must be an integer, got {year!r}.")
        if year not in self.anchors:
            raise UnavailableDataError(
                f"year={year} is not a published anchor year; available anchors: {list(self.anchors)}.",
                year=year,
                level=None,
            )
        return year

    def _require_files(self, year: Any, level: Any) -> tuple[int, int, list[Path]]:
        level_i = self._validate_level(level)
        year_i = self._validate_year(year)
        if level_i == 2:
            plan = self._adm2_plan(year_i)
            if not plan["files"]:
                available_years = [
                    y for y in self.anchors if self._files_for(level_i, y)
                ]
                raise UnavailableDataError(
                    f"No web GeoJSON is published for level={level_i}, year={year_i}; "
                    f"available years for level {level_i}: {available_years}.",
                    year=year_i,
                    level=level_i,
                )
            if not plan["complete"]:
                missing_label = ", ".join(plan["missing_parts"]) or "unknown"
                missing_files = ", ".join(plan["missing_files"])
                raise UnavailableDataError(
                    f"ADM2 web layer for year={year_i} is incomplete/partial: "
                    f"missing continent part(s) [{missing_label}] "
                    f"({missing_files or 'missing shard files'}); refusing to serve "
                    "partial shards as the complete ADM2 layer.",
                    year=year_i,
                    level=level_i,
                    missing_parts=plan["missing_parts"],
                )
            return year_i, level_i, list(plan["files"])
        files = self._files_for(level_i, year_i)
        if not files:
            available_years = [
                y for y in self.anchors if self._files_for(level_i, y)
            ]
            raise UnavailableDataError(
                f"No web GeoJSON is published for level={level_i}, year={year_i}; "
                f"available years for level {level_i}: {available_years}.",
                year=year_i,
                level=level_i,
            )
        return year_i, level_i, files

    # ----------------------------------------------------------- availability
    def availability(self) -> dict[str, Any]:
        """Return the honest availability matrix of the web baseline layer.

        Matrix keys are ``level`` and ``year`` (JSON serialisation turns them
        into string keys).  Unpublished combinations are ``available: false``.
        """

        with self._lock:
            if self._availability_cache is not None:
                return copy.deepcopy(self._availability_cache)
            matrix: dict[int, dict[int, dict[str, Any]]] = {}
            missing_combo = False
            for level in SUPPORTED_LEVELS:
                per_year: dict[int, dict[str, Any]] = {}
                for year in self.anchors:
                    if level == 2:
                        plan = self._adm2_plan(year)
                        if not plan["files"]:
                            missing_combo = True
                            entry = {
                                "available": False,
                                "complete": False,
                                "partial": False,
                                "files": [],
                                "split_by_continent": False,
                                "missing_parts": [],
                                "missing_files": [],
                                "reason": "not_published",
                            }
                        else:
                            split = plan["mode"] == "split"
                            entry = {
                                "available": plan["complete"],
                                "complete": plan["complete"],
                                "partial": plan["partial"],
                                "files": [
                                    self._relative_file(p) for p in plan["files"]
                                ],
                                "split_by_continent": split,
                                "missing_parts": list(plan["missing_parts"]),
                                "missing_files": list(plan["missing_files"]),
                            }
                            if split:
                                entry["expected_files"] = [
                                    f"web/global_adm2_{year}_{r}.geojson"
                                    for r in ADM2_SPLIT_PARTS
                                ]
                                parts = []
                                for region in ADM2_SPLIT_PARTS:
                                    path = plan["present_map"].get(region)
                                    parts.append(
                                        {
                                            "file": (
                                                self._relative_file(path)
                                                if path is not None
                                                else f"web/global_adm2_{year}_{region}.geojson"
                                            ),
                                            "region": region,
                                            "present": path is not None,
                                        }
                                    )
                                for extra in plan["extras"]:
                                    parts.append(
                                        {
                                            "file": self._relative_file(extra),
                                            "region": _part_region(extra.name, year),
                                            "present": True,
                                        }
                                    )
                                entry["parts"] = parts
                            if not plan["complete"]:
                                missing_combo = True
                                entry["reason"] = (
                                    "missing_continent_parts: "
                                    + ",".join(plan["missing_parts"])
                                )
                    else:
                        files = self._files_for(level, year)
                        if files:
                            entry = {
                                "available": True,
                                "complete": True,
                                "partial": False,
                                "files": [
                                    self._relative_file(p) for p in files
                                ],
                                "split_by_continent": False,
                                "missing_parts": [],
                                "missing_files": [],
                            }
                        else:
                            missing_combo = True
                            entry = {
                                "available": False,
                                "complete": False,
                                "partial": False,
                                "files": [],
                                "split_by_continent": False,
                                "missing_parts": [],
                                "missing_files": [],
                                "reason": "not_published",
                            }
                    per_year[year] = entry
                matrix[level] = per_year
            notes = [
                "Web GeoJSON files are simplified preview exports "
                "(geometry_quality='preview'); they are not authoritative full geometry.",
                "context(year) returns a loosely simplified ADM0 outline layer for map selection; "
                "sub-threshold tiny interior rings may be omitted there, while get() keeps all rings.",
                "Continent-split ADM2 is complete only when all seven expected shard files are "
                "present; incomplete shard sets are marked available=false/partial=true with "
                "missing_parts/missing_files and are rejected by search/get.",
            ]
            if missing_combo:
                notes.append(
                    "Unpublished or incomplete year/level combinations are marked "
                    "available=false and raise UnavailableDataError, never a silent empty, "
                    "partial or fallback result."
                )
            result = {
                "data_root": str(self.data_root),
                "version": self.version,
                "generated": self.generated,
                "anchors": list(self.anchors),
                "levels": list(SUPPORTED_LEVELS),
                "geometry_quality": GEOMETRY_QUALITY,
                "matrix": matrix,
                "notes": notes,
            }
            self._availability_cache = result
            return copy.deepcopy(result)

    # --------------------------------------------------------------- indexing
    def _build_index(
        self, year: int, level: int, files: list[Path]
    ) -> _LevelIndex:
        entries: list[_IndexEntry] = []
        by_id: dict[str, _IndexEntry] = {}
        ambiguous: dict[str, list[_IndexEntry]] = {}
        invalid = 0
        for file_idx, path in enumerate(files):
            for offset, end, props in _iter_feature_metadata(path):
                unit_id = props.get("unit_id")
                if not isinstance(unit_id, str) or not unit_id:
                    invalid += 1
                    continue
                name = props.get("name")
                iso3 = props.get("iso3")
                parent = props.get("parent_unit_id")
                conf = props.get("conf_grade")
                entry = _IndexEntry(
                    unit_id=unit_id,
                    name=name if isinstance(name, str) else "",
                    iso3=iso3 if isinstance(iso3, str) else "",
                    parent_unit_id=parent if isinstance(parent, str) else None,
                    conf_grade=conf if isinstance(conf, str) else None,
                    disputed=props.get("disputed"),
                    political_view=props.get("political_view"),
                    area_km2=props.get("area_km2"),
                    src_name=props.get("src_name"),
                    file_idx=file_idx,
                    offset=offset,
                    length=end - offset,
                )
                entries.append(entry)
                if unit_id in ambiguous:
                    ambiguous[unit_id].append(entry)
                elif unit_id in by_id:
                    first = by_id.pop(unit_id)
                    ambiguous[unit_id] = [first, entry]
                else:
                    by_id[unit_id] = entry
        return _LevelIndex(
            year=year,
            level=level,
            files=tuple(files),
            entries=entries,
            by_id=by_id,
            ambiguous=ambiguous,
            invalid_features=invalid,
        )

    def _get_index(self, year: Any, level: Any) -> _LevelIndex:
        year_i, level_i, files = self._require_files(year, level)
        key = (year_i, level_i)
        with self._lock:
            cached = self._indexes.get(key)
            if cached is not None:
                return cached
            # Build while holding the lock: concurrent first callers wait for
            # the complete index instead of scanning twice or seeing a partial.
            built = self._build_index(year_i, level_i, files)
            self._indexes[key] = built
            return built

    def _read_feature(self, index: _LevelIndex, entry: _IndexEntry) -> dict[str, Any]:
        path = index.files[entry.file_idx]
        with open(path, "rb") as fh:
            fh.seek(entry.offset)
            raw = fh.read(entry.length)
        try:
            feature = json.loads(raw.decode("utf-8"))
        except Exception as exc:
            raise DataRootError(f"Cannot parse feature {entry.unit_id} from {path}: {exc}") from exc
        if not isinstance(feature, dict) or feature.get("type") != "Feature":
            raise DataRootError(
                f"Stored object for unit_id {entry.unit_id!r} in {path} is not a GeoJSON Feature."
            )
        props = feature.get("properties")
        if isinstance(props, dict) and props.get("unit_id") not in (None, entry.unit_id):
            raise DataRootError(
                f"Feature unit_id mismatch in {path}: expected {entry.unit_id!r}, "
                f"got {props.get('unit_id')!r}."
            )
        return feature

    def ambiguities(
        self, year: int | None = None, level: int | None = None
    ) -> list[dict[str, Any]]:
        """Report duplicate-unit_id diagnostics for the requested layer(s).

        Duplicate ids are excluded from ``search`` and raise
        ``AmbiguousUnitIdError`` from ``get``; this helper exposes them for
        status/diagnostic surfaces without picking a first record.
        """

        years = [self._validate_year(year)] if year is not None else list(self.anchors)
        levels = [self._validate_level(level)] if level is not None else list(SUPPORTED_LEVELS)
        found: list[dict[str, Any]] = []
        for year_i in years:
            for level_i in levels:
                if level_i == 2:
                    plan = self._adm2_plan(year_i)
                    if not plan["files"] or not plan["complete"]:
                        continue
                elif not self._files_for(level_i, year_i):
                    continue
                index = self._get_index(year_i, level_i)
                for unit_id in sorted(index.ambiguous):
                    entries = index.ambiguous[unit_id]
                    first = entries[0]
                    files = sorted(
                        {
                            self._relative_file(index.files[e.file_idx])
                            for e in entries
                        }
                    )
                    found.append(
                        {
                            "year": year_i,
                            "level": level_i,
                            "unit_id": unit_id,
                            "count": len(entries),
                            "iso3": first.iso3,
                            "name": first.name,
                            "files": files,
                        }
                    )
        return found

    # ------------------------------------------------------------------ search
    @staticmethod
    def _match_rank(
        q_norm: str,
        q_fold: str,
        q_tokens: list[str],
        entry: _IndexEntry,
    ) -> int | None:
        name = _normalize_text(entry.name)
        iso3 = _normalize_text(entry.iso3)
        unit_id = _normalize_text(entry.unit_id)
        if q_norm == name or q_norm == iso3 or q_norm == unit_id:
            return 0
        if name.startswith(q_norm) or iso3.startswith(q_norm) or unit_id.startswith(q_norm):
            return 1
        if q_norm in name or q_norm in iso3 or q_norm in unit_id:
            return 2
        if q_fold:
            name_f = _strip_accents(name)
            iso_f = _strip_accents(iso3)
            unit_f = _strip_accents(unit_id)
            if q_fold in name_f or q_fold in iso_f or q_fold in unit_f:
                return 3
        if len(q_tokens) > 1:
            blob = f"{name} {iso3} {unit_id}"
            if all(token in blob for token in q_tokens):
                return 4
        return None

    def search(
        self,
        year: int,
        level: int,
        q: str,
        limit: int = DEFAULT_SEARCH_LIMIT,
    ) -> list[dict[str, Any]]:
        """Search units by name/iso3/unit_id in the lightweight metadata index."""

        if isinstance(limit, bool) or not isinstance(limit, int):
            raise InvalidQueryError(f"limit must be an integer, got {limit!r}.")
        if limit < 0:
            raise InvalidQueryError(f"limit must be >= 0, got {limit}.")
        if q is None:
            q = ""
        if not isinstance(q, str):
            raise InvalidQueryError(f"q must be a string, got {type(q).__name__}.")
        index = self._get_index(year, level)
        if limit == 0:
            return []

        q_norm = _normalize_text(q)
        q_fold = _strip_accents(q_norm)
        q_tokens = q_norm.split()

        ranked: list[tuple[int, str, str, str, _IndexEntry]] = []
        for entry in index.entries:
            if entry.unit_id in index.ambiguous:
                continue
            if q_norm:
                rank = self._match_rank(q_norm, q_fold, q_tokens, entry)
                if rank is None:
                    continue
            else:
                rank = 0
            ranked.append(
                (rank, entry.iso3, entry.name, entry.unit_id, entry)
            )
        ranked.sort(key=lambda item: (item[0], item[1], item[2], item[3]))
        return [index.public_meta(item[4]) for item in ranked[:limit]]

    # --------------------------------------------------------------------- get
    def get(self, year: int, level: int, unit_id: str) -> dict[str, Any] | None:
        """Return the real GeoJSON Feature for one unit, or ``None`` if absent."""

        if not isinstance(unit_id, str):
            raise InvalidQueryError(f"unit_id must be a string, got {type(unit_id).__name__}.")
        index = self._get_index(year, level)
        if not unit_id:
            return None
        if unit_id in index.ambiguous:
            entries = index.ambiguous[unit_id]
            first = entries[0]
            raise AmbiguousUnitIdError(
                unit_id,
                year=index.year,
                level=index.level,
                count=len(entries),
                iso3=first.iso3,
                name=first.name,
            )
        entry = index.by_id.get(unit_id)
        if entry is None:
            return None
        feature = self._read_feature(index, entry)
        props = feature.get("properties")
        if isinstance(props, dict):
            props = dict(props)
            feature["properties"] = props
        else:
            props = {}
            feature["properties"] = props
        props["geometry_quality"] = GEOMETRY_QUALITY
        props["snapshot_year"] = index.year
        props["level"] = index.level
        return feature

    # ----------------------------------------------------------------- context
    def _build_context(self, year: int) -> dict[str, Any]:
        index = self._get_index(year, 0)
        features: list[dict[str, Any]] = []
        handles: dict[int, Any] = {}
        try:
            for entry in index.entries:
                if entry.unit_id in index.ambiguous:
                    continue
                file_idx = entry.file_idx
                fh = handles.get(file_idx)
                if fh is None:
                    fh = open(index.files[file_idx], "rb")
                    handles[file_idx] = fh
                fh.seek(entry.offset)
                raw = fh.read(entry.length)
                try:
                    feature = json.loads(raw.decode("utf-8"))
                except Exception as exc:
                    raise DataRootError(
                        f"Cannot parse context feature {entry.unit_id} in {index.files[file_idx]}: {exc}"
                    ) from exc
                if not isinstance(feature, dict) or feature.get("type") != "Feature":
                    raise DataRootError(
                        f"Context object {entry.unit_id!r} is not a GeoJSON Feature."
                    )
                orig_props = feature.get("properties")
                if not isinstance(orig_props, dict):
                    orig_props = {}
                features.append(
                    {
                        "type": "Feature",
                        "properties": {
                            "unit_id": entry.unit_id,
                            "name": orig_props.get("name", entry.name),
                            "iso3": orig_props.get("iso3", entry.iso3),
                            "level": 0,
                            "snapshot_year": year,
                            "geometry_quality": GEOMETRY_QUALITY,
                        },
                        "geometry": _simplify_geometry(
                            feature.get("geometry"),
                            CONTEXT_TOLERANCE,
                            CONTEXT_MIN_HOLE_AREA,
                        ),
                    }
                )
        finally:
            for fh in handles.values():
                fh.close()
        return {"type": "FeatureCollection", "features": features}

    def context(self, year: int) -> dict[str, Any]:
        """Return a simplified global ADM0 outline FeatureCollection for ``year``."""

        year_i = self._validate_year(year)
        files = self._files_for(0, year_i)
        if not files:
            raise UnavailableDataError(
                f"No ADM0 context outline is published for year={year_i}.",
                year=year_i,
                level=0,
            )
        with self._lock:
            cached = self._context_cache.get(year_i)
            if cached is None:
                # Single-flight build under the lock; callers only ever receive
                # a deep copy so mutating a response cannot poison the cache.
                cached = self._build_context(year_i)
                self._context_cache[year_i] = cached
            return copy.deepcopy(cached)
