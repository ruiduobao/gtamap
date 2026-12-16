#!/usr/bin/env python3
"""Build the static same-origin baseline slices for the GTAmap community editor.

Reads the published GTAmap v1.1 *web* GeoJSON layers read-only and writes a
small, sharded, static asset tree that a Cloudflare Worker can read without
loading the 162 MB ADM1 2025 source or the 14 GB GeoParquet release.

Design:
- Stable ``unit_id`` / properties / geometry bytes are copied verbatim from
  the published web layer for normal units.  Ambiguous duplicate ids keep the
  Python baseline semantics (excluded from search, ``get`` reports ambiguity).
- Geometry is stored in small byte shards (target 256 KiB) addressed by a
  sharded unit map, so ``get`` fetches only one small file for normal units.
- Search uses per-layer metadata chunks plus a compact folded-token 1/2/3-gram
  posting index bucketed into small JSON files.  Search ranking/filtering is
  verified in the Worker with the same NFKC/casefold/accent rules as
  ``community/baseline.py``; the index only narrows candidates.
- The real oversized features in the published web layer (15 features >2 MB)
  are stored as explicitly marked, derived and (where needed) repaired display
  copies validated as areal, non-empty and ``is_valid`` with Shapely; the
  public release package still carries the original geometry.  Before/after
  area, bbox, byte sizes and repair operations are recorded in the manifest.

Output is intended for a deploy/publish staging directory, not Git.
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import sys
import time
import unicodedata
from collections import Counter
from pathlib import Path
from typing import Any, Iterable

BUILD_SCHEMA = 1
EXPECTED_VERSION = "v1.1"
SUPPORTED_LEVELS = (0, 1, 2)

# Storage layout constants shared with cloudflare/community/baseline.mjs.
META_CHUNK = 256
UNIT_BUCKETS = 64
INDEX_BUCKETS = {1: 16, 2: 32, 3: 64}

TARGET_GEOM_SHARD_BYTES = 256 * 1024
# Only features above this raw size get the explicitly labelled browse
# simplification.  In the published v1.1 web data this fires for 15 features
# (recorded with before/after metrics in manifest.display_simplified_units).
MAX_INLINE_FEATURE_BYTES = 2 * 1024 * 1024
DISPLAY_SIMPLIFY_TOLERANCE = 0.01
DISPLAY_MIN_POLYGON_AREA = 1e-4
DISPLAY_MIN_HOLE_AREA = 1e-4
DISPLAY_COORD_DECIMALS = 4

DEFAULT_DATA_ROOT = Path(
    os.environ.get("GTAMAP_DATA_ROOT")
    or (Path(__file__).resolve().parent.parent / "data")
)

FNV_OFFSET = 2166136261
FNV_PRIME = 16777619


def fnv1a(text: str) -> int:
    h = FNV_OFFSET
    for ch in text:
        h ^= ord(ch)
        h = (h * FNV_PRIME) & 0xFFFFFFFF
    return h


def load_baseline_module(path: Path):
    if not path.is_file():
        raise SystemExit(f"baseline module not found: {path}")
    spec = importlib.util.spec_from_file_location("gtamap_baseline_build", str(path))
    if spec is None or spec.loader is None:
        raise SystemExit(f"cannot load baseline module: {path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules["gtamap_baseline_build"] = module
    spec.loader.exec_module(module)
    return module


def write_json(path: Path, value: Any) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(
        value, ensure_ascii=False, separators=(",", ":"), allow_nan=False
    ).encode("utf-8")
    path.write_bytes(raw)
    return len(raw)


def normalize_text(value: Any) -> str:
    if value is None:
        return ""
    return unicodedata.normalize("NFKC", str(value)).casefold().strip()


def strip_accents(text: str) -> str:
    return "".join(
        ch for ch in unicodedata.normalize("NFKD", text) if not unicodedata.combining(ch)
    )


def folded_tokens(row: dict[str, Any]) -> set[str]:
    tokens: set[str] = set()
    for field in ("name", "iso3", "unit_id"):
        folded = strip_accents(normalize_text(row.get(field)))
        for token in folded.split():
            if token:
                tokens.add(token)
    return tokens


def normalized_tokens(row: dict[str, Any]) -> set[str]:
    tokens: set[str] = set()
    for field in ("name", "iso3", "unit_id"):
        normalized = normalize_text(row.get(field))
        for token in normalized.split():
            if token:
                tokens.add(token)
    return tokens


def iter_grams(token: str, length: int) -> Iterable[str]:
    if len(token) < length:
        return
    for i in range(len(token) - length + 1):
        yield token[i : i + length]


def shoelace_area_abs(ring: list[list[Any]]) -> float:
    if len(ring) < 4:
        return 0.0
    total = 0.0
    for i in range(len(ring) - 1):
        try:
            x1, y1 = float(ring[i][0]), float(ring[i][1])
            x2, y2 = float(ring[i + 1][0]), float(ring[i + 1][1])
        except (IndexError, TypeError, ValueError):
            continue
        total += x1 * y2 - x2 * y1
    return abs(total) / 2.0


def _round_ring(ring: Any, ndigits: int) -> list[list[float]]:
    out: list[list[float]] = []
    for pos in ring:
        try:
            out.append([round(float(pos[0]), ndigits), round(float(pos[1]), ndigits)])
        except (IndexError, TypeError, ValueError):
            continue
    return out


try:
    import shapely as _shapely
    from shapely.validation import explain_validity as _shapely_explain_validity
    from shapely.geometry import (
        MultiPolygon as _ShapelyMultiPolygon,
        Polygon as _ShapelyPolygon,
        mapping as _shapely_mapping,
        shape as _shapely_shape,
    )

    SHAPELY_AVAILABLE = True
except Exception:  # pragma: no cover
    _shapely = None
    _ShapelyMultiPolygon = None
    _ShapelyPolygon = None
    _shapely_mapping = None
    _shapely_shape = None
    _shapely_explain_validity = None
    SHAPELY_AVAILABLE = False


def _extract_polygon_coords(geometry: dict[str, Any]) -> list[list[list[list[Any]]]]:
    if not isinstance(geometry, dict):
        return []
    gtype = geometry.get("type")
    if gtype == "Polygon":
        coords = geometry.get("coordinates") or []
        return [coords] if coords else []
    if gtype == "MultiPolygon":
        return [poly for poly in (geometry.get("coordinates") or []) if poly]
    if gtype == "GeometryCollection":
        out: list[list[list[list[Any]]]] = []
        for sub in geometry.get("geometries") or []:
            out.extend(_extract_polygon_coords(sub))
        return out
    return []


def _shapely_polygonal_parts(geom: Any) -> list[Any]:
    if geom is None or geom.is_empty:
        return []
    if geom.geom_type == "Polygon":
        return [geom]
    if geom.geom_type == "MultiPolygon":
        return [part for part in geom.geoms if not part.is_empty]
    if geom.geom_type == "GeometryCollection":
        out: list[Any] = []
        for sub in geom.geoms:
            out.extend(_shapely_polygonal_parts(sub))
        return out
    return []


def _repair_polygonal_parts(geom: Any, operations: set[str], tag: str) -> list[Any]:
    if geom is None or geom.is_empty:
        return []
    if geom.is_valid:
        return [p for p in _shapely_polygonal_parts(geom) if not p.is_empty]
    operations.add(f"make_valid_{tag}")
    try:
        fixed = _shapely.make_valid(geom)
    except Exception:
        fixed = geom.buffer(0)
        operations.add(f"buffer0_{tag}")
    parts = [p for p in _shapely_polygonal_parts(fixed) if not p.is_empty]
    if not parts:
        try:
            fixed = geom.buffer(0)
            operations.add(f"buffer0_{tag}")
            parts = [p for p in _shapely_polygonal_parts(fixed) if not p.is_empty]
        except Exception:
            parts = []
    return parts


def _rounded_ring_coords(coords: Any) -> list[list[float]]:
    out: list[list[float]] = []
    for pos in coords:
        try:
            out.append(
                [
                    round(float(pos[0]), DISPLAY_COORD_DECIMALS),
                    round(float(pos[1]), DISPLAY_COORD_DECIMALS),
                ]
            )
        except (IndexError, TypeError, ValueError):
            continue
    return out


def _build_display_geometry(geometry: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    """Simplify/repair an oversized geometry into a valid areal display preview.

    The source geometry is never modified.  Every retained polygon is
    simplified with Shapely ``preserve_topology=True``, rounded, then the whole
    result is repaired (make_valid/unary_union when needed) and validated as a
    non-empty Polygon/MultiPolygon with ``is_valid=True`` before returning.
    """
    if not SHAPELY_AVAILABLE:
        raise RuntimeError(
            "Shapely is required to build a validated display preview for oversized features"
        )
    source_shapes = _extract_polygon_coords(geometry)
    if not source_shapes:
        raise ValueError("oversized feature has no polygon coordinates to derive a display preview")

    try:
        source_shape = _shapely_shape(geometry)
        source_bbox = [float(v) for v in source_shape.bounds]
        source_shapely_valid = bool(source_shape.is_valid)
        source_shapely_area = float(source_shape.area)
    except Exception:
        source_bbox = None
        source_shapely_valid = None
        source_shapely_area = None

    operations: set[str] = set()
    kept_parts: list[Any] = []
    source_polygons = 0
    source_outer_area = 0.0
    kept_source_outer_area = 0.0
    skipped_polygons = 0

    for poly in source_shapes:
        if not isinstance(poly, list) or not poly:
            continue
        shell = poly[0]
        if not isinstance(shell, list) or len(shell) < 4:
            continue
        try:
            shell_area = shoelace_area_abs(shell)
        except Exception:
            continue
        source_polygons += 1
        source_outer_area += shell_area
        if shell_area < DISPLAY_MIN_POLYGON_AREA:
            skipped_polygons += 1
            continue
        kept_source_outer_area += shell_area
        holes = [
            ring
            for ring in poly[1:]
            if isinstance(ring, list) and shoelace_area_abs(ring) > DISPLAY_MIN_HOLE_AREA
        ]
        try:
            pg = _ShapelyPolygon(shell, holes)
        except Exception:
            skipped_polygons += 1
            continue
        for part in _repair_polygonal_parts(pg, operations, "polygon"):
            if part.area < DISPLAY_MIN_POLYGON_AREA * 0.5:
                continue
            try:
                simplified = part.simplify(
                    DISPLAY_SIMPLIFY_TOLERANCE, preserve_topology=True
                )
                operations.add("simplify_preserve_topology")
            except Exception:
                simplified = part
            for sub in _shapely_polygonal_parts(simplified):
                rings = [_rounded_ring_coords(sub.exterior.coords)]
                for interior in sub.interiors:
                    ring = _rounded_ring_coords(interior.coords)
                    if len(ring) >= 4 and shoelace_area_abs(ring) > DISPLAY_MIN_HOLE_AREA:
                        rings.append(ring)
                if len(rings[0]) < 4:
                    continue
                try:
                    rebuilt = _ShapelyPolygon(rings[0], rings[1:])
                except Exception:
                    continue
                if rebuilt.is_valid:
                    kept_parts.append(rebuilt)
                else:
                    operations.add("make_valid_rounded")
                    try:
                        fixed = _shapely.make_valid(rebuilt)
                    except Exception:
                        fixed = rebuilt.buffer(0)
                        operations.add("buffer0_rounded")
                    for sub2 in _shapely_polygonal_parts(fixed):
                        if sub2.is_empty or sub2.area < DISPLAY_MIN_POLYGON_AREA * 0.25:
                            continue
                        r2 = [_rounded_ring_coords(sub2.exterior.coords)]
                        for interior in sub2.interiors:
                            ring = _rounded_ring_coords(interior.coords)
                            if len(ring) >= 4 and shoelace_area_abs(ring) > DISPLAY_MIN_HOLE_AREA:
                                r2.append(ring)
                        try:
                            rebuilt2 = _ShapelyPolygon(r2[0], r2[1:])
                        except Exception:
                            continue
                        if rebuilt2.is_valid and not rebuilt2.is_empty:
                            kept_parts.append(rebuilt2)
                        else:
                            operations.add("dropped_invalid_part")

    operations.add("coordinate_rounding")
    if not kept_parts:
        raise ValueError("display abstraction dropped every polygon")

    combined = _ShapelyMultiPolygon(kept_parts)
    if not combined.is_valid:
        operations.add("make_valid_overall")
        try:
            fixed = _shapely.make_valid(combined)
        except Exception:
            fixed = combined.buffer(0)
            operations.add("buffer0_overall")
        parts = [p for p in _shapely_polygonal_parts(fixed) if not p.is_empty]
        if len(parts) > 1:
            try:
                combined = _shapely.union_all(parts)
                operations.add("unary_union")
            except Exception:
                combined = _ShapelyMultiPolygon(parts)
        elif parts:
            combined = parts[0]
        else:
            combined = None
        if combined is not None and not combined.is_valid:
            combined = _shapely.make_valid(combined)
            parts = [p for p in _shapely_polygonal_parts(combined) if not p.is_empty]
            combined = (
                _ShapelyMultiPolygon(parts)
                if len(parts) > 1
                else (parts[0] if parts else None)
            )

    if combined is None or combined.is_empty:
        raise ValueError("display abstraction produced an empty geometry")
    parts = _shapely_polygonal_parts(combined)
    if len(parts) == 1:
        final_geom = parts[0]
    elif parts:
        final_geom = _ShapelyMultiPolygon(parts)
    else:
        raise ValueError("display abstraction is not polygonal")
    if not final_geom.is_valid:
        operations.add("buffer0_overall")
        repaired = final_geom.buffer(0)
        parts = _shapely_polygonal_parts(repaired)
        if not parts:
            raise ValueError("display abstraction could not be repaired into polygons")
        final_geom = parts[0] if len(parts) == 1 else _ShapelyMultiPolygon(parts)

    out_geom = json.loads(json.dumps(_shapely_mapping(final_geom), ensure_ascii=False))
    validated = _shapely_shape(out_geom)
    if (
        validated.is_empty
        or validated.geom_type not in ("Polygon", "MultiPolygon")
        or not validated.is_valid
    ):
        raise ValueError(
            "final display geometry failed Shapely validation: "
            + str(_shapely_explain_validity(validated))
        )

    stored_bbox = [float(v) for v in validated.bounds]
    stored_area = float(validated.area)
    area_ratio = (stored_area / source_outer_area) if source_outer_area > 0 else None
    bbox_delta = None
    if source_bbox is not None:
        bbox_delta = max(
            abs(stored_bbox[i] - source_bbox[i]) for i in range(4)
        )
    repair_ops = sorted(
        op
        for op in operations
        if op.startswith("make_valid")
        or op.startswith("buffer0")
        or op == "unary_union"
    )
    repair_applied = bool(repair_ops)
    info = {
        "source_geometry_type": geometry.get("type"),
        "display_geometry_type": out_geom.get("type"),
        "source_polygons": source_polygons,
        "display_polygons": len(_shapely_polygonal_parts(validated)),
        "source_polygons_below_area_threshold": skipped_polygons,
        "source_area_deg2": round(source_outer_area, 10),
        "source_kept_polygon_area_deg2": round(kept_source_outer_area, 10),
        "source_shapely_area_deg2": (
            round(source_shapely_area, 10)
            if source_shapely_area is not None
            else None
        ),
        "display_area_deg2": round(stored_area, 10),
        "area_delta_deg2": round(stored_area - source_outer_area, 10),
        "area_ratio": round(area_ratio, 8) if area_ratio is not None else None,
        "source_bbox": source_bbox,
        "display_bbox": stored_bbox,
        "bbox_max_delta_deg": round(bbox_delta, 10) if bbox_delta is not None else None,
        "source_shapely_valid": source_shapely_valid,
        "simplification_tolerance_deg": DISPLAY_SIMPLIFY_TOLERANCE,
        "min_polygon_area_deg2": DISPLAY_MIN_POLYGON_AREA,
        "min_hole_area_deg2": DISPLAY_MIN_HOLE_AREA,
        "coordinate_decimals": DISPLAY_COORD_DECIMALS,
        "processing_operations": sorted(operations),
        "repair_operations": repair_ops,
        "repair_applied": repair_applied,
        "shapely_valid": True,
        "kind": (
            "simplified_repaired_display_preview"
            if repair_applied
            else "simplified_display_preview"
        ),
    }
    return out_geom, info


def simplify_oversized_feature(
    raw: bytes,
    *,
    unit_id: str,
    year: int,
    level: int,
    baseline_module: Any,
) -> tuple[bytes, dict[str, Any]]:
    """Return an explicitly marked, validated display copy for an oversized feature."""
    feature = json.loads(raw.decode("utf-8"))
    if not isinstance(feature, dict) or feature.get("type") != "Feature":
        raise ValueError(f"oversized stored object is not a Feature: {unit_id}")
    geometry = feature.get("geometry")
    if not isinstance(geometry, dict):
        raise ValueError(f"oversized feature has no geometry: {unit_id}")

    out_geom, metrics = _build_display_geometry(geometry)
    props = feature.get("properties")
    props = dict(props) if isinstance(props, dict) else {}
    props["unit_id"] = unit_id
    props["geometry_quality"] = "preview"
    props["geometry_simplified"] = True
    props["geometry_repaired"] = bool(metrics["repair_applied"])
    props["geometry_simplification"] = metrics["kind"]
    props["geometry_processing_operations"] = metrics["processing_operations"]
    props["geometry_repair_operations"] = metrics["repair_operations"]
    props["geometry_simplification_tolerance"] = DISPLAY_SIMPLIFY_TOLERANCE
    props["geometry_simplification_note"] = (
        "Derived browse-preview copy of an oversized published preview feature; "
        "geometry was simplified and, where needed, repaired for display. It is "
        "not the authoritative source geometry; the public release package retains "
        "the original geometry."
    )
    props["geometry_source_bytes"] = len(raw)
    if metrics.get("area_ratio") is not None:
        props["geometry_area_ratio"] = metrics["area_ratio"]
    props["geometry_validation"] = "shapely_is_valid"
    props.setdefault("snapshot_year", year)
    props.setdefault("level", level)

    out_feature = {
        "type": "Feature",
        "properties": props,
        "geometry": out_geom,
    }
    if "id" in feature:
        out_feature["id"] = feature["id"]
    data = json.dumps(
        out_feature, ensure_ascii=False, separators=(",", ":"), allow_nan=False
    ).encode("utf-8")

    # Validate the exact bytes that will be served, not just the in-memory shape.
    stored_feature = json.loads(data.decode("utf-8"))
    stored_shape = _shapely_shape(stored_feature["geometry"])
    if (
        stored_shape.is_empty
        or stored_shape.geom_type not in ("Polygon", "MultiPolygon")
        or not stored_shape.is_valid
    ):
        raise ValueError(f"served display copy failed Shapely validation: {unit_id}")

    info = {
        **metrics,
        "unit_id": unit_id,
        "name": props.get("name", ""),
        "iso3": props.get("iso3", ""),
        "year": year,
        "level": level,
        "source_bytes": len(raw),
        "stored_bytes": len(data),
        "geometry_quality": "preview",
        "shapely_valid": True,
        "source_kind": "published v1.1 web preview feature",
    }
    return data, info


class ShardWriter:
    def __init__(self, directory: Path, target_bytes: int) -> None:
        self.directory = directory
        self.directory.mkdir(parents=True, exist_ok=True)
        self.target_bytes = target_bytes
        self.index = -1
        self.offset = 0
        self.fh = None
        self.files: list[dict[str, Any]] = []

    def _open(self) -> None:
        self.index += 1
        self.offset = 0
        path = self.directory / f"{self.index:04d}.bin"
        self.fh = open(path, "wb")
        self.files.append({"name": path.name, "bytes": 0, "offset": 0})

    def _close(self) -> None:
        if self.fh is not None:
            self.fh.close()
            self.fh = None

    def add(self, data: bytes) -> tuple[int, int]:
        if self.fh is None:
            self._open()
        elif (
            self.offset > 0
            and self.offset + len(data) > self.target_bytes
        ):
            self._close()
            self._open()
        offset = self.offset
        self.fh.write(data)
        self.offset += len(data)
        self.files[-1]["bytes"] = self.offset
        return self.index, offset

    def close(self) -> list[dict[str, Any]]:
        self._close()
        return self.files


def scan_layer_metadata(
    files: list[Path], baseline_module: Any
) -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]], int, list[int]]:
    """Return all valid records, ambiguous unit ids, invalid count, per-file counts."""
    records: list[dict[str, Any]] = []
    counts: Counter[str] = Counter()
    per_file = [0] * len(files)
    invalid = 0
    for file_idx, path in enumerate(files):
        for start, end, props in baseline_module._iter_feature_metadata(path):
            uid = props.get("unit_id")
            if not isinstance(uid, str) or not uid:
                invalid += 1
                continue
            per_file[file_idx] += 1
            name = props.get("name")
            iso3 = props.get("iso3")
            parent = props.get("parent_unit_id")
            conf = props.get("conf_grade")
            rec = {
                "unit_id": uid,
                "name": name if isinstance(name, str) else "",
                "iso3": iso3 if isinstance(iso3, str) else "",
                "parent_unit_id": parent if isinstance(parent, str) else None,
                "conf_grade": conf if isinstance(conf, str) else None,
                "disputed": props.get("disputed"),
                "file_idx": file_idx,
                "offset": start,
                "length": end - start,
            }
            records.append(rec)
            counts[uid] += 1

    ambiguous_ids = {uid for uid, n in counts.items() if n > 1}
    ambiguous: dict[str, dict[str, Any]] = {}
    for rec in records:
        uid = rec["unit_id"]
        if uid in ambiguous_ids and uid not in ambiguous:
            ambiguous[uid] = {
                "count": counts[uid],
                "iso3": rec["iso3"],
                "name": rec["name"],
            }
    unique = [rec for rec in records if rec["unit_id"] not in ambiguous_ids]
    unique.sort(key=lambda r: (r["iso3"], r["name"], r["unit_id"]))
    return unique, ambiguous, invalid, per_file


def _add_posting(table: dict[str, list[int]], key: str, idx: int) -> None:
    postings = table.get(key)
    if postings is None:
        table[key] = [idx]
    elif postings[-1] != idx:
        postings.append(idx)


def _write_bucketed_json(
    directory: Path, table: dict[str, list[int]], bucket_count: int
) -> None:
    buckets: list[dict[str, list[int]]] = [dict() for _ in range(bucket_count)]
    for key, ids in table.items():
        buckets[fnv1a(key) % bucket_count][key] = ids
    directory.mkdir(parents=True, exist_ok=True)
    for bucket_idx, bucket in enumerate(buckets):
        write_json(directory / f"{bucket_idx:02d}.json", bucket)


def build_search_index(
    layer_dir: Path, unique: list[dict[str, Any]]
) -> dict[str, int]:
    """Write metadata plus folded/normalized token and short-query indexes.

    - ``grams/<L>``: folded-token 1/2/3-gram postings (accent-insensitive).
    - ``norm/<L>``: normalized-token 1/2/3-gram postings (exact accents).
    - ``prefix/<L>``: normalized-field prefixes of length 1/2/3.
    - ``exact/<bucket>``: normalized field values of length <= 3.
    The extra normalized/prefix/short-exact indexes let single-token queries
    of at most 3 code points resolve ranks 0..3 directly in id order without
    loading the full metadata set.
    """
    meta_rows = [
        [
            rec["unit_id"],
            rec["name"],
            rec["iso3"],
            rec["parent_unit_id"],
            rec["conf_grade"],
            rec["disputed"],
        ]
        for rec in unique
    ]
    meta_dir = layer_dir / "meta"
    meta_dir.mkdir(parents=True, exist_ok=True)
    meta_chunks = 0
    for start in range(0, len(meta_rows), META_CHUNK):
        write_json(meta_dir / f"{meta_chunks:04d}.json", meta_rows[start : start + META_CHUNK])
        meta_chunks += 1
    write_json(layer_dir / "meta-all.json", meta_rows)

    folded_grams: dict[int, dict[str, list[int]]] = {1: {}, 2: {}, 3: {}}
    norm_grams: dict[int, dict[str, list[int]]] = {1: {}, 2: {}, 3: {}}
    prefix_maps: dict[int, dict[str, list[int]]] = {1: {}, 2: {}, 3: {}}
    exact_short: dict[str, list[int]] = {}

    for idx, rec in enumerate(unique):
        for token in sorted(folded_tokens(rec)):
            for length in (1, 2, 3):
                for gram in iter_grams(token, length):
                    _add_posting(folded_grams[length], gram, idx)
        for token in sorted(normalized_tokens(rec)):
            for length in (1, 2, 3):
                for gram in iter_grams(token, length):
                    _add_posting(norm_grams[length], gram, idx)
        for field in ("name", "iso3", "unit_id"):
            normalized = normalize_text(rec.get(field))
            cps = list(normalized)
            if not cps:
                continue
            for length in (1, 2, 3):
                if len(cps) >= length:
                    _add_posting(prefix_maps[length], "".join(cps[:length]), idx)
            if len(cps) <= 3:
                _add_posting(exact_short, normalized, idx)

    for length, bucket_count in INDEX_BUCKETS.items():
        _write_bucketed_json(
            layer_dir / "grams" / str(length),
            folded_grams[length],
            bucket_count,
        )
        _write_bucketed_json(
            layer_dir / "norm" / str(length),
            norm_grams[length],
            bucket_count,
        )
        _write_bucketed_json(
            layer_dir / "prefix" / str(length),
            prefix_maps[length],
            bucket_count,
        )
    _write_bucketed_json(layer_dir / "exact", exact_short, UNIT_BUCKETS)
    return {
        "entries": len(meta_rows),
        "meta_chunks": meta_chunks,
        "uniq_grams_1": len(folded_grams[1]),
        "uniq_grams_2": len(folded_grams[2]),
        "uniq_grams_3": len(folded_grams[3]),
        "uniq_norm_1": len(norm_grams[1]),
        "uniq_norm_2": len(norm_grams[2]),
        "uniq_norm_3": len(norm_grams[3]),
        "uniq_prefix_1": len(prefix_maps[1]),
        "uniq_prefix_2": len(prefix_maps[2]),
        "uniq_prefix_3": len(prefix_maps[3]),
        "uniq_exact_short": len(exact_short),
    }


def write_geometry_and_unit_maps(
    layer_dir: Path,
    files: list[Path],
    unique: list[dict[str, Any]],
    ambiguous: dict[str, dict[str, Any]],
    *,
    level: int,
    year: int,
    baseline_module: Any,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], int]:
    unique_by_id = {rec["unit_id"]: rec for rec in unique}
    writer = ShardWriter(layer_dir / "geom", TARGET_GEOM_SHARD_BYTES)
    unit_map: dict[str, list[int]] = {}
    simplified_units: list[dict[str, Any]] = []

    for file_idx, path in enumerate(files):
        with open(path, "rb") as fh:
            for start, end, props in baseline_module._iter_feature_metadata(path):
                uid = props.get("unit_id")
                if uid not in unique_by_id:
                    # Ambiguous duplicate ids are intentionally not addressable
                    # via get(); the public source remains complete.
                    continue
                fh.seek(start)
                raw = fh.read(end - start)
                if len(raw) > MAX_INLINE_FEATURE_BYTES:
                    data, info = simplify_oversized_feature(
                        raw,
                        unit_id=uid,
                        year=year,
                        level=level,
                        baseline_module=baseline_module,
                    )
                    simplified_units.append(info)
                else:
                    data = raw
                shard_idx, offset = writer.add(data)
                unit_map[uid] = [shard_idx, offset, len(data)]

    shard_files = writer.close()
    missing = set(unique_by_id) - set(unit_map)
    if missing:
        raise RuntimeError(
            f"geometry pass did not address {len(missing)} unique units, e.g. {sorted(missing)[:3]}"
        )

    bucket_files = [
        {"units": {}, "ambiguous": {}} for _ in range(UNIT_BUCKETS)
    ]
    for uid, loc in unit_map.items():
        bucket_files[fnv1a(uid) % UNIT_BUCKETS]["units"][uid] = loc
    for uid, info in ambiguous.items():
        bucket_files[fnv1a(uid) % UNIT_BUCKETS]["ambiguous"][uid] = info
    units_dir = layer_dir / "units"
    units_dir.mkdir(parents=True, exist_ok=True)
    for idx, bucket in enumerate(bucket_files):
        write_json(units_dir / f"{idx:02d}.json", bucket)

    return shard_files, simplified_units, len(unit_map)


def plan_layers(availability: dict[str, Any], web_dir: Path) -> list[dict[str, Any]]:
    matrix = availability["matrix"]
    layers: list[dict[str, Any]] = []
    for level in SUPPORTED_LEVELS:
        per_year = matrix.get(level)
        if not isinstance(per_year, dict):
            continue
        for year in availability["anchors"]:
            cell = per_year.get(year)
            if not isinstance(cell, dict) or not cell.get("available"):
                continue
            rel_files = cell.get("files") or []
            files = [web_dir / Path(item).name for item in rel_files]
            for path in files:
                if not path.is_file():
                    raise SystemExit(
                        f"matrix cell level={level}, year={year} declares missing source file: {path}"
                    )
            layers.append(
                {
                    "key": f"adm{level}-{year}",
                    "level": level,
                    "year": year,
                    "files": files,
                    "source_files": [p.name for p in files],
                }
            )
    return layers


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--data-root",
        type=Path,
        default=DEFAULT_DATA_ROOT,
        help="published data root (default: GTAMAP_DATA_ROOT env or repo data/)",
    )
    parser.add_argument(
        "--out",
        type=Path,
        required=True,
        help="new output directory; must not exist and must not be inside --data-root",
    )
    parser.add_argument(
        "--baseline-py",
        type=Path,
        default=Path(__file__).resolve().parent.parent / "community" / "baseline.py",
    )
    args = parser.parse_args(argv)

    data_root = args.data_root.expanduser().resolve()
    out_root = args.out.expanduser().resolve()

    if out_root == data_root or data_root in out_root.parents:
        raise SystemExit(
            "refusing to write output inside the source data root: "
            f"out={out_root}, data_root={data_root}"
        )
    if out_root.exists():
        raise SystemExit(
            f"output directory already exists; choose a new directory: {out_root}"
        )

    baseline_module = load_baseline_module(args.baseline_py)
    out_root.mkdir(parents=True, exist_ok=False)

    started = time.time()
    adapter = baseline_module.Baseline(data_root)
    availability = adapter.availability()
    if availability.get("version") != EXPECTED_VERSION:
        raise SystemExit(f"unexpected release version: {availability.get('version')!r}")
    web_dir = data_root / "web"
    layers = plan_layers(availability, web_dir)

    print(
        f"Building GTAmap {availability.get('version')} baseline "
        f"({len(layers)} layer cells) -> {out_root}",
        flush=True,
    )

    # Context layers: precomputed with the exact published adapter simplifier.
    context_dir = out_root / "context"
    context_dir.mkdir(parents=True, exist_ok=True)
    for year in availability["anchors"]:
        context = adapter.context(year)
        size = write_json(context_dir / f"adm0_{year}.json", context)
        print(f"  context adm0 {year}: {len(context['features'])} features, {size} bytes", flush=True)

    # Availability matrix used by the Worker (string keys after JSON encoding).
    availability_out = {
        "version": availability["version"],
        "generated": availability.get("generated"),
        "anchors": list(availability["anchors"]),
        "levels": list(availability["levels"]),
        "geometry_quality": availability["geometry_quality"],
        "matrix": availability["matrix"],
        "notes": list(availability.get("notes") or [])
        + [
            "Cloud static slices mirror the published v1.1 web preview layers; "
            "oversized preview features are served as explicitly marked, derived "
            "and repaired display copies validated with Shapely, while the public "
            "release package retains the original geometry."
        ],
    }
    write_json(out_root / "availability.json", availability_out)

    manifest_layers: dict[str, Any] = {}
    total_geom_shards = 0
    total_geom_bytes = 0
    for layer in layers:
        key = layer["key"]
        level = layer["level"]
        year = layer["year"]
        files = layer["files"]
        layer_dir = out_root / "layers" / key
        layer_dir.mkdir(parents=True, exist_ok=True)
        t0 = time.time()
        unique, ambiguous, invalid, per_file = scan_layer_metadata(files, baseline_module)
        search_info = build_search_index(layer_dir, unique)
        shard_files, simplified_units, addressed = write_geometry_and_unit_maps(
            layer_dir,
            files,
            unique,
            ambiguous,
            level=level,
            year=year,
            baseline_module=baseline_module,
        )
        geom_bytes = sum(item["bytes"] for item in shard_files)
        total_geom_shards += len(shard_files)
        total_geom_bytes += geom_bytes
        layer_info = {
            "key": key,
            "level": level,
            "year": year,
            "source_files": layer["source_files"],
            "source_features": sum(per_file),
            "entries": search_info["entries"],
            "ambiguous_ids": {
                uid: info for uid, info in sorted(ambiguous.items())
            },
            "invalid_features": invalid,
            "meta_chunk": META_CHUNK,
            "meta_chunks": search_info["meta_chunks"],
            "meta_all": "meta-all.json",
            "unit_buckets": UNIT_BUCKETS,
            "index_buckets": {str(k): v for k, v in INDEX_BUCKETS.items()},
            "uniq_grams": {
                "1": search_info["uniq_grams_1"],
                "2": search_info["uniq_grams_2"],
                "3": search_info["uniq_grams_3"],
            },
            "geometry_shards": len(shard_files),
            "geometry_bytes": geom_bytes,
            "addressed_units": addressed,
            "simplified_units": simplified_units,
        }
        write_json(layer_dir / "layer.json", layer_info)
        manifest_layers[key] = {
            **layer_info,
            "source_file_counts": {
                layer["source_files"][i]: per_file[i] for i in range(len(files))
            },
            "geom_shard_files": [item["name"] for item in shard_files],
        }
        print(
            f"  layer {key}: {sum(per_file)} features, {addressed} unique, "
            f"{len(ambiguous)} ambiguous id(s), {len(shard_files)} geom shard(s) "
            f"({geom_bytes} bytes), {search_info['meta_chunks']} meta chunk(s), "
            f"{time.time() - t0:.2f}s",
            flush=True,
        )

    # Count generated files/bytes (manifest itself excluded then added).
    file_count = 0
    byte_count = 0
    for path in out_root.rglob("*"):
        if path.is_file():
            file_count += 1
            byte_count += path.stat().st_size

    manifest = {
        "schema": BUILD_SCHEMA,
        "builder": "scripts/build_community_baseline.py",
        "release": {
            "version": availability["version"],
            "generated": availability.get("generated"),
            "anchors": list(availability["anchors"]),
            "levels": list(availability["levels"]),
            "geometry_quality": availability["geometry_quality"],
        },
        "storage": {
            "url_base": "/data/community-baseline/v1.1/",
            "meta_chunk": META_CHUNK,
            "unit_buckets": UNIT_BUCKETS,
            "index_buckets": {str(k): v for k, v in INDEX_BUCKETS.items()},
            "hash": "fnv1a-32",
        },
        "layers": manifest_layers,
        "display_simplified_units": [
            info
            for layer in manifest_layers.values()
            for info in layer.get("simplified_units", [])
        ],
        "totals": {
            "layers": len(manifest_layers),
            "geometry_shards": total_geom_shards,
            "geometry_bytes": total_geom_bytes,
            "files_before_manifest": file_count,
            "bytes_before_manifest": byte_count,
        },
        "build_seconds": round(time.time() - started, 2),
    }
    write_json(out_root / "manifest.json", manifest)

    # Reproducible summary digest of all generated files (useful as build evidence).
    digest_lines: list[str] = []
    for path in sorted(out_root.rglob("*")):
        if not path.is_file() or path.name == "SHA256SUMS":
            continue
        h = hashlib.sha256(path.read_bytes()).hexdigest()
        digest_lines.append(f"{h}  {path.relative_to(out_root).as_posix()}")
    (out_root / "SHA256SUMS").write_bytes(
        ("\n".join(digest_lines) + "\n").encode("utf-8")
    )
    all_files = sum(1 for p in out_root.rglob("*") if p.is_file())
    print(
        f"Done: {all_files} files, {sum(p.stat().st_size for p in out_root.rglob('*') if p.is_file())} bytes, "
        f"{manifest['build_seconds']}s",
        flush=True,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
