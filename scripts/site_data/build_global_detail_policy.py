#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build the strict allow-list for replacing global overview features with
country_native full-resolution geometry in map viewports.

Policy version: 1
Contract: {"v": 1, "allowed": {"<level>/<year>": ["ISO3", ...]}, "audit": {...}}

Why this is an allow-list
-------------------------
The global overview is the publication anchor.  Paths for the read-only web
and country inputs are explicit CLI arguments; the script embeds no machine
path in its output.  A country package may replace the global overview only
when the same country, level and representative year can be proven to
describe the same complete unit set without changing political or temporal
meaning. Anything that cannot be proven is disabled; no heuristic cross-walk,
fallback year or partial replacement is permitted.

A key (level, year, ISO3) is allowed only when ALL of the following hold:
  1. A real global web anchor exists for that level/year and contains the ISO.
  2. Global features have unique unit_ids, no duplicate ISO records beyond the
     expected child rows, no `disputed` flag, and every feature uses
     `political_view == "international_default"`.
  3. The ISO is not in a known claim/conflict group (ARG/FLK/SGS, ESH/MAR,
     CHN/TWN/IND/JPN) and is not flagged disputed/non-default in ANY global
     anchor year/level (sticky policy sensitivity).
  4. A country_native shard exists at the exact same year (no latest<=year
     fallback) and its complete unit_id set AND row count equal the global
     anchor's set and count; neither side may contain duplicate unit_ids.
  5. Every native row for that year passes provenance checks:
       - same iso3/level/snapshot_year;
       - geom_origin is a trusted official geometry origin (never
         `current_carried_back`, research or derived/clip origins);
       - src_type is official/direct or an official UN/GADM/aggregator path;
       - conf_grade is A or B;
       - src_vintage is present, its 4-digit year equals the snapshot year,
         and is never later than it (no backfill);
       - src_name is present; for ADM0 it must equal the global src_name.
  6. Geometry/source agreement is evidenced without loading big geometries:
       - ADM0/ADM1: per-unit area_km2 from global properties equals the native
         Parquet area_km2 within max(0.001 km2, 1e-6 relative);
       - ADM2: the global anchor has no area_km2 property, so its actual
         fields are used: per-unit parent_unit_id must equal the native
         Parquet parent_unit_id;
       - per-unit global and native conf_grade are equal;
       - aggregate native bbox is close to the global web anchor bbox
         (max coordinate delta <= 0.75 degrees; web generalization may shrink
         small islands, but a 27-degree claim-driven bbox expansion like
         ARG vs South Sandwich is rejected). Native bboxes come from the raw
         geometry index; global bboxes are computed from anchor GeoJSON.

Only non-geometry columns are read from country Parquet members. Global
GeoJSON is streamed feature-by-feature (one feature at a time) so memory stays
far below the 1.5 GiB limit. Inputs are read-only; only --output is written.
"""
from __future__ import annotations

import argparse
import collections
import gc
import io
import json
import math
import os
import re
import time
import zipfile
from pathlib import Path

for _k in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS",
           "NUMEXPR_NUM_THREADS", "ARROW_NUM_THREADS"):
    os.environ.setdefault(_k, "1")

import pyarrow.parquet as pq

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_WEB_DIR = None  # required CLI argument; no machine-specific path baked in
DEFAULT_COUNTRY_DIR = None  # required CLI argument; no machine-specific path baked in
DEFAULT_RAW_INDEX_ROOT = REPO_ROOT / "assets" / "data" / "raw-geometry"
DEFAULT_OUTPUT = REPO_ROOT / "assets" / "data" / "global-detail-policy.json"

POLICY_VERSION = 1
YEAR_LEVELS = {
    "adm0": (2000, 2010, 2020, 2025),
    "adm1": (2000, 2010, 2020, 2025),
    "adm2": (2025,),
}
# Sticky conflict groups: any member can contaminate a viewport with overlapping
# claims, so none of these countries may replace the global anchor.
KNOWN_CONFLICT_GROUPS = (
    frozenset(("ARG", "FLK", "SGS")),
    frozenset(("ESH", "MAR")),
    frozenset(("PRI", "USA")),
    frozenset(("FRA",)),  # ADM1 overseas UID churn and ADM0 overseas bbox mismatch
    frozenset(("CHN", "TWN", "IND", "JPN")),
)
KNOWN_CONFLICT_ISOS = frozenset().union(*KNOWN_CONFLICT_GROUPS)

TRUSTED_GEOM_ORIGINS = frozenset((
    "official_actual",
    "dissolved_from_official",
    "official_via_gadm_anchor",
    "official_actual_simplified_1e-4deg",
    "dissolved_from_official_simplified_1e-4deg",
))
TRUSTED_SRC_TYPES = frozenset((
    "official",
    "official_via_un",
    "official_via_gadm",
    "official_via_aggregator",
    "official_mirror",
    "official_via_vendor",
    "official_via_gov_partner",
))
TRUSTED_GRADES = frozenset(("A", "B"))

AREA_REL_TOL = 1e-6
AREA_ABS_TOL_KM2 = 1e-3
BBOX_MAX_DELTA_DEG = 0.75

NATIVE_COLUMNS = (
    "snapshot_year", "iso3", "level", "unit_id", "name", "parent_unit_id", "area_km2",
    "geom_origin", "date_precision", "src_id", "src_name", "src_url",
    "src_license", "src_vintage", "src_type", "conf_grade",
)


def log(*args):
    print(time.strftime("%H:%M:%S"), *args, flush=True)


def _die(msg):
    raise SystemExit(f"ERROR: {msg}")


def _is_true(v):
    if v is True or v == 1:
        return True
    return isinstance(v, str) and v.strip().lower() in ("true", "1", "yes")


def _as_year(v):
    if isinstance(v, bool) or v is None:
        return None
    if isinstance(v, int):
        return v
    if isinstance(v, float) and v.is_integer():
        return int(v)
    m = re.search(r"(?<!\d)(19|20)\d{2}(?!\d)", str(v))
    return int(m.group(0)) if m else None


# ---------------------------------------------------------------------------
# Streaming GeoJSON feature reader (one feature object at a time)
# ---------------------------------------------------------------------------
def iter_geojson_features(path):
    """Yield feature dicts without loading the complete GeoJSON file."""
    dec = json.JSONDecoder()
    chunk_size = 1024 * 1024
    with open(path, "r", encoding="utf-8") as fh:
        buf = ""
        pos = 0
        while True:
            i = buf.find('"features"', pos)
            if i >= 0:
                j = buf.find("[", i + 10)
                if j >= 0:
                    pos = j + 1
                    break
            chunk = fh.read(chunk_size)
            if not chunk:
                _die(f"no features array in {path}")
            buf += chunk
        while True:
            while True:
                while pos < len(buf) and buf[pos] in " \t\r\n,":
                    pos += 1
                if pos < len(buf):
                    break
                chunk = fh.read(chunk_size)
                if not chunk:
                    return
                buf += chunk
            if buf[pos] == "]":
                return
            if buf[pos] != "{":
                _die(f"expected feature object in {path}")
            start = pos
            scan = start
            depth = 0
            in_str = False
            esc = False
            while True:
                if scan >= len(buf):
                    chunk = fh.read(chunk_size)
                    if not chunk:
                        _die(f"unterminated feature in {path}")
                    buf += chunk
                    continue
                c = buf[scan]
                if in_str:
                    if esc:
                        esc = False
                    elif c == "\\":
                        esc = True
                    elif c == '"':
                        in_str = False
                else:
                    if c == '"':
                        in_str = True
                    elif c == "{":
                        depth += 1
                    elif c == "}":
                        depth -= 1
                        if depth == 0:
                            break
                scan += 1
            yield dec.decode(buf[start:scan + 1])
            pos = scan + 1
            if pos > 4 * 1024 * 1024:
                buf = buf[pos:]
                pos = 0


def _geometry_bbox(geom):
    """Bounding box of a GeoJSON geometry; None when empty/invalid."""
    if not isinstance(geom, dict):
        return None
    coords = geom.get("coordinates")
    if coords is None:
        gs = geom.get("geometries")
        boxes = [_geometry_bbox(g) for g in gs] if isinstance(gs, list) else []
        boxes = [b for b in boxes if b]
        if not boxes:
            return None
        return [min(b[0] for b in boxes), min(b[1] for b in boxes),
                max(b[2] for b in boxes), max(b[3] for b in boxes)]
    minx = miny = math.inf
    maxx = maxy = -math.inf
    stack = [coords]
    while stack:
        c = stack.pop()
        if isinstance(c, (list, tuple)):
            if (len(c) >= 2 and isinstance(c[0], (int, float)) and not isinstance(c[0], bool)
                    and isinstance(c[1], (int, float)) and not isinstance(c[1], bool)):
                x, y = float(c[0]), float(c[1])
                if math.isfinite(x) and math.isfinite(y):
                    minx = min(minx, x); maxx = max(maxx, x)
                    miny = min(miny, y); maxy = max(maxy, y)
            else:
                stack.extend(c)
    if not math.isfinite(minx):
        return None
    return [minx, miny, maxx, maxy]


def _union_bbox(boxes):
    boxes = [b for b in boxes if b]
    if not boxes:
        return None
    return [min(b[0] for b in boxes), min(b[1] for b in boxes),
            max(b[2] for b in boxes), max(b[3] for b in boxes)]


def _load_global_anchors(web_dir):
    """Return {(level, year): {iso: anchor}} from real global web GeoJSON."""
    anchors = {}
    files = []
    for level in ("adm0", "adm1"):
        for year in YEAR_LEVELS[level]:
            p = web_dir / f"global_{level}_{year}.geojson"
            if p.is_file():
                files.append((level, year, p))
    for p in sorted(web_dir.glob("global_*.geojson")):
        if re.fullmatch(r"global_adm[01]_\d{4}\.geojson", p.name):
            continue
        files.append(("adm2", 2025, p))
    seen_files = set()
    for level, year, path in files:
        rp = os.path.normcase(os.path.abspath(str(path)))
        if rp in seen_files:
            continue
        seen_files.add(rp)
        key = (level, year)
        by_iso = anchors.setdefault(key, {})
        count = 0
        for feat in iter_geojson_features(path):
            props = feat.get("properties") or {}
            iso = str(props.get("iso3") or "").strip().upper()
            uid = str(props.get("unit_id") or "").strip()
            if not iso or not uid:
                continue
            if level == "adm2" and not props.get("parent_unit_id"):
                continue
            count += 1
            rec = {
                "uid": uid,
                "name": props.get("name"),
                "iso3": iso,
                "disputed": props.get("disputed"),
                "political_view": props.get("political_view"),
                "boundary_view": props.get("boundary_view"),
                "country_native": props.get("country_native"),
                "parent_unit_id": props.get("parent_unit_id"),
                "area_km2": props.get("area_km2"),
                "conf_grade": props.get("conf_grade"),
                "src_name": props.get("src_name"),
                "bbox": _geometry_bbox(feat.get("geometry")),
            }
            a = by_iso.get(iso)
            if a is None:
                a = {"iso": iso, "features": [], "uids": collections.Counter(),
                     "bboxes": [], "area_sum": 0.0}
                by_iso[iso] = a
            a["features"].append(rec)
            a["uids"][uid] += 1
            if rec["bbox"]:
                a["bboxes"].append(rec["bbox"])
            if isinstance(rec["area_km2"], (int, float)) and not isinstance(rec["area_km2"], bool):
                a["area_sum"] += float(rec["area_km2"])
        log(f"global anchor {level}/{year}: {path.name} features={count}")
    for by_iso in anchors.values():
        for a in by_iso.values():
            feats = a["features"]
            a["count"] = len(feats)
            a["dup_uids"] = sorted(k for k, n in a["uids"].items() if n > 1)
            a["disputed_any"] = any(_is_true(f.get("disputed")) for f in feats)
            views = set()
            for f in feats:
                pv = str(f.get("political_view") or "").strip().lower()
                bv = str(f.get("boundary_view") or "").strip().lower()
                if pv:
                    views.add(pv)
                if bv:
                    views.add(bv)
                if _is_true(f.get("country_native")):
                    views.add("country_native")
            a["views"] = sorted(views)
            a["bbox"] = _union_bbox(a["bboxes"])
            a["missing_area"] = any(
                not isinstance(f.get("area_km2"), (int, float)) or isinstance(f.get("area_km2"), bool)
                for f in feats)
    return anchors


# ---------------------------------------------------------------------------
# Native Parquet bounded slice reader (non-geometry columns only)
# ---------------------------------------------------------------------------
class BoundedSliceReader(io.RawIOBase):
    def __init__(self, path, start, length):
        super().__init__()
        self._fh = open(path, "rb")
        self._start = int(start)
        self._length = int(length)
        self._pos = 0
        self._fh.seek(self._start)

    def readable(self):
        return True

    def seekable(self):
        return True

    def writable(self):
        return False

    def tell(self):
        return self._pos

    def seek(self, offset, whence=io.SEEK_SET):
        if whence == io.SEEK_SET:
            pos = int(offset)
        elif whence == io.SEEK_CUR:
            pos = self._pos + int(offset)
        elif whence == io.SEEK_END:
            pos = self._length + int(offset)
        else:
            raise ValueError("invalid whence")
        if pos < 0:
            raise ValueError("negative seek position")
        self._pos = min(pos, self._length)
        self._fh.seek(self._start + self._pos)
        return self._pos

    def read(self, size=-1):
        if size is None or size < 0:
            size = self._length - self._pos
        else:
            size = min(int(size), self._length - self._pos)
        if size <= 0:
            return b""
        data = self._fh.read(size)
        self._pos += len(data)
        return data

    def readinto(self, b):
        data = self.read(len(b))
        b[:len(data)] = data
        return len(data)

    def close(self):
        if not self.closed:
            try:
                self._fh.close()
            finally:
                super().close()


def _read_native_rows(zip_path, shard, target_years):
    """Read non-geometry columns from one country level Parquet member."""
    member = shard.get("parquetMember")
    start = int(shard.get("parquetStart"))
    length = int(shard.get("parquetLength"))
    if not member or length <= 0:
        raise ValueError("shard lacks parquetMember/parquetLength")
    with zipfile.ZipFile(zip_path, "r") as zf:
        info = zf.getinfo(member)
    if info.compress_type != zipfile.ZIP_STORED:
        raise ValueError(f"{member} is not STORED")
    if int(info.file_size) != length:
        raise ValueError(f"{member} size {info.file_size} != shard {length}")
    reader = BoundedSliceReader(zip_path, start, length)
    try:
        pf = pq.ParquetFile(reader, pre_buffer=False, memory_map=False)
        names = set(pf.schema_arrow.names)
        missing = [c for c in NATIVE_COLUMNS if c not in names]
        if missing:
            raise ValueError(f"{member} missing columns {missing}")
        rows_by_year = {int(y): [] for y in target_years}
        wanted = set(rows_by_year)
        for batch in pf.iter_batches(batch_size=2048, columns=list(NATIVE_COLUMNS), use_threads=False):
            cols = {c: batch.column(c).to_pylist() for c in NATIVE_COLUMNS}
            for i in range(batch.num_rows):
                y = _as_year(cols["snapshot_year"][i])
                if y not in wanted:
                    continue
                row = {c: cols[c][i] for c in NATIVE_COLUMNS}
                row["snapshot_year"] = y
                rows_by_year[y].append(row)
        return rows_by_year, pf.metadata.num_rows
    finally:
        reader.close()


def _load_raw_index(root):
    p = root / "v1" / "index.json"
    with open(p, "r", encoding="utf-8") as fh:
        doc = json.load(fh)
    if not isinstance(doc, dict) or doc.get("v") != 1 or doc.get("scope") != "country_native":
        _die(f"invalid raw-geometry index: {p}")
    return doc


def _load_shard(raw_root, rel_path, iso, level, year):
    p = raw_root / "v1" / rel_path
    with open(p, "r", encoding="utf-8") as fh:
        d = json.load(fh)
    if (d.get("iso3") != iso or d.get("level") != level or int(d.get("year", -1)) != year
            or int(d.get("snapshotYear", -1)) != year):
        raise ValueError(f"shard identity mismatch {p}")
    if d.get("scope") != "country_native":
        raise ValueError(f"shard scope not country_native: {p}")
    return d


def _area_close(g, n):
    if not isinstance(g, (int, float)) or isinstance(g, bool) or not math.isfinite(float(g)):
        return False
    if not isinstance(n, (int, float)) or isinstance(n, bool) or not math.isfinite(float(n)):
        return False
    tol = max(AREA_ABS_TOL_KM2, max(abs(float(g)), abs(float(n))) * AREA_REL_TOL)
    return abs(float(g) - float(n)) <= tol


def _bbox_delta(a, b):
    if not a or not b:
        return math.inf
    return max(abs(float(x) - float(y)) for x, y in zip(a, b))


def _iso_sticky_sensitive(anchors):
    """ISOs excluded at every key, not only the year where they are flagged.

    Beyond explicit claim groups and policy-view/disputed flags, any ISO that
    has a duplicate unit_id anywhere in any global anchor is distrusted for all
    levels/years (e.g. PRI ADM1 has 15 rows sharing one unit_id in every year).
    """
    bad = set(KNOWN_CONFLICT_ISOS)
    for by_iso in anchors.values():
        for iso, a in by_iso.items():
            if a.get("disputed_any"):
                bad.add(iso)
            if a.get("dup_uids"):
                bad.add(iso)
            views = set(a.get("views") or [])
            if views and views != {"international_default"}:
                bad.add(iso)
    return bad


def build_policy(web_dir, country_dir, raw_root):
    if not web_dir.is_dir():
        _die(f"web dir missing: {web_dir}")
    if not country_dir.is_dir():
        _die(f"country dir missing: {country_dir}")
    anchors = _load_global_anchors(web_dir)
    raw_index = _load_raw_index(raw_root)
    sticky_sensitive = _iso_sticky_sensitive(anchors)
    countries = raw_index.get("countries") or {}

    keys = [(level, y) for level in ("adm0", "adm1", "adm2") for y in YEAR_LEVELS[level]]
    allowed = collections.OrderedDict()
    rejected = collections.OrderedDict()
    allowed_evidence = collections.OrderedDict()

    for level, year in keys:
        key_name = f"{level}/{year}"
        by_iso = anchors.get((level, year), {})
        native_exact = {}
        for iso, centry in countries.items():
            cinfo = (centry.get("levels") or {}).get(level) or {}
            rel = (cinfo.get("files") or {}).get(str(year))
            if rel:
                native_exact[iso] = rel
        candidate_isos = sorted(set(countries) | set(by_iso) | set(native_exact))
        reasons = collections.OrderedDict()
        allowed_list = []
        evidence = collections.OrderedDict()
        for iso in candidate_isos:
            a = by_iso.get(iso)
            if iso in sticky_sensitive:
                if iso in KNOWN_CONFLICT_ISOS:
                    reasons[iso] = "known_conflict_or_claim_group"
                elif a is not None and a.get("disputed_any"):
                    reasons[iso] = "global_disputed"
                elif a is not None and a.get("views") and set(a["views"]) != {"international_default"}:
                    reasons[iso] = "global_non_international_view"
                else:
                    reasons[iso] = "sticky_policy_or_duplicate_conflict"
                continue
            if a is None:
                reasons[iso] = "no_global_anchor"
                continue
            if a.get("disputed_any"):
                reasons[iso] = "global_disputed"
                continue
            if a.get("views") and set(a["views"]) != {"international_default"}:
                reasons[iso] = "global_non_international_view"
                continue
            if a.get("dup_uids"):
                reasons[iso] = "global_duplicate_uid:" + ",".join(a["dup_uids"][:3])
                continue
            if not a.get("features"):
                reasons[iso] = "empty_global_anchor"
                continue
            if a.get("missing_area") and level != "adm2":
                reasons[iso] = "global_missing_area"
                continue
            if level == "adm2" and any(not f.get("parent_unit_id") for f in a["features"]):
                reasons[iso] = "global_adm2_missing_parent_uid"
                continue
            if not native_exact.get(iso):
                reasons[iso] = "no_native_exact_year_shard"
                continue
            zip_path = country_dir / f"{iso}.zip"
            if not zip_path.is_file():
                reasons[iso] = "native_zip_missing"
                continue
            try:
                shard = _load_shard(raw_root, native_exact[iso], iso, level, year)
                rows_by_year, _total_rows = _read_native_rows(zip_path, shard, (year,))
            except Exception as exc:
                reasons[iso] = "native_read_error:" + str(exc)[:160]
                continue
            rows = rows_by_year.get(year) or []
            if not rows:
                reasons[iso] = "native_rows_missing"
                continue
            native_uids = collections.Counter(r.get("unit_id") for r in rows)
            if any((not k or n > 1) for k, n in native_uids.items()):
                reasons[iso] = "native_duplicate_or_missing_uid"
                continue
            shard_uids = collections.Counter(str(u.get("unit_id") or "") for u in shard.get("units") or [])
            if set(shard_uids) != set(native_uids) or sum(shard_uids.values()) != len(rows):
                reasons[iso] = "native_index_parquet_uid_mismatch"
                continue
            g_uids = a["uids"]
            if set(g_uids) != set(native_uids) or sum(g_uids.values()) != len(rows):
                g_n, n_n = sum(g_uids.values()), len(rows)
                if set(g_uids) != set(native_uids):
                    onlyg = sorted(set(g_uids) - set(native_uids))[:3]
                    onlyn = sorted(set(native_uids) - set(g_uids))[:3]
                    reasons[iso] = (f"uid_set_mismatch:global={g_n},native={n_n}:"
                                    f"g_only={','.join(onlyg)}:n_only={','.join(onlyn)}")
                else:
                    reasons[iso] = f"row_count_mismatch:global={g_n},native={n_n}"
                continue
            if any(str(r.get("iso3") or "").upper() != iso
                   or str(r.get("level") or "").lower() != level
                   or _as_year(r.get("snapshot_year")) != year for r in rows):
                reasons[iso] = "native_row_identity_mismatch"
                continue
            bad_origin = sorted(set(str(r.get("geom_origin")) for r in rows
                                    if r.get("geom_origin") not in TRUSTED_GEOM_ORIGINS))
            if bad_origin:
                reasons[iso] = "untrusted_geom_origin:" + ",".join(bad_origin[:3])
                continue
            bad_type = sorted(set(str(r.get("src_type")) for r in rows
                                  if r.get("src_type") not in TRUSTED_SRC_TYPES))
            if bad_type:
                reasons[iso] = "untrusted_src_type:" + ",".join(bad_type[:3])
                continue
            bad_grade = sorted(set(str(r.get("conf_grade")) for r in rows
                                   if r.get("conf_grade") not in TRUSTED_GRADES))
            if bad_grade:
                reasons[iso] = "low_confidence_grade:" + ",".join(bad_grade[:3])
                continue
            bad_vintage = []
            for r in rows:
                vy = _as_year(r.get("src_vintage"))
                if vy is None:
                    bad_vintage.append("missing")
                elif vy > year:
                    bad_vintage.append(f"future:{vy}")
                elif vy != year:
                    bad_vintage.append(f"not_exact:{vy}")
            if bad_vintage:
                reasons[iso] = "vintage_not_exact_or_backfill:" + ",".join(sorted(set(bad_vintage))[:3])
                continue
            missing_src = sum(1 for r in rows if not str(r.get("src_name") or "").strip())
            if missing_src:
                reasons[iso] = f"native_missing_src_name:{missing_src}"
                continue
            if level == "adm0":
                gsrc = {str(f.get("src_name") or "").strip() for f in a["features"]}
                nsrc = {str(r.get("src_name") or "").strip() for r in rows}
                if gsrc != nsrc:
                    reasons[iso] = "adm0_src_name_mismatch"
                    continue
            by_uid_n = {r["unit_id"]: r for r in rows}
            area_bad = []
            grade_bad = []
            for f in a["features"]:
                nr = by_uid_n.get(f["uid"])
                if nr is None:
                    area_bad.append("missing_uid")
                    continue
                if level != "adm2" and not _area_close(f.get("area_km2"), nr.get("area_km2")):
                    area_bad.append(f"{f['uid']}:{f.get('area_km2')}!={nr.get('area_km2')}")
                    continue
                if level == "adm2" and str(f.get("parent_unit_id") or "") != str(nr.get("parent_unit_id") or ""):
                    grade_bad.append(f"{f['uid']}:parent={f.get('parent_unit_id')}!={nr.get('parent_unit_id')}")
                    continue
                if str(f.get("conf_grade") or "") != str(nr.get("conf_grade") or ""):
                    grade_bad.append(f"{f['uid']}:{f.get('conf_grade')}!={nr.get('conf_grade')}")
            if area_bad:
                reasons[iso] = "area_mismatch:" + ";".join(area_bad[:2])[:140]
                continue
            if grade_bad:
                reasons[iso] = "conf_grade_mismatch:" + ";".join(grade_bad[:2])[:140]
                continue
            native_bbox = _union_bbox([u.get("bbox") for u in (shard.get("units") or [])])
            gbbox = a.get("bbox")
            if not native_bbox or not gbbox:
                reasons[iso] = "bbox_unavailable"
                continue
            bd = _bbox_delta(gbbox, native_bbox)
            if bd > BBOX_MAX_DELTA_DEG:
                reasons[iso] = f"bbox_mismatch:delta={bd:.4f}"
                continue
            allowed_list.append(iso)
            evidence[iso] = {
                "units": len(rows),
                "area_sum": round(float(a.get("area_sum", 0.0)), 4) if level != "adm2" else None,
                "parent_uid_checked": level == "adm2",
                "bbox_delta": round(float(bd), 6),
                "geom_origins": sorted(set(str(r.get("geom_origin")) for r in rows)),
                "src_types": sorted(set(str(r.get("src_type")) for r in rows)),
                "conf_grades": sorted(set(str(r.get("conf_grade")) for r in rows)),
            }
        allowed[key_name] = allowed_list
        if reasons:
            rejected[key_name] = reasons
        if evidence:
            allowed_evidence[key_name] = evidence
        log(f"policy {key_name}: allowed={len(allowed_list)} rejected={len(reasons)}")
        gc.collect()

    return {
        "v": POLICY_VERSION,
        "allowed": allowed,
        "audit": {
            "criteria": {
                "policy_version": POLICY_VERSION,
                "years": {k: list(v) for k, v in YEAR_LEVELS.items()},
                "known_conflict_groups": [sorted(g) for g in KNOWN_CONFLICT_GROUPS],
                "trusted_geom_origins": sorted(TRUSTED_GEOM_ORIGINS),
                "trusted_src_types": sorted(TRUSTED_SRC_TYPES),
                "trusted_conf_grades": sorted(TRUSTED_GRADES),
                "area_rel_tol": AREA_REL_TOL,
                "area_abs_tol_km2": AREA_ABS_TOL_KM2,
                "bbox_max_delta_deg": BBOX_MAX_DELTA_DEG,
                "adm2_geometry_check": "parent_unit_id equality + bbox + provenance (global ADM2 has no area_km2 property)",
                "requires_exact_native_year": True,
                "requires_exact_uid_set_and_count": True,
                "requires_international_default_and_not_disputed": True,
                "requires_no_duplicate_uid": True,
                "requires_vintage_eq_snapshot_year": True,
            },
            "sticky_sensitive_isos": sorted(sticky_sensitive),
            "counts": {
                "allowed_total": sum(len(v) for v in allowed.values()),
                "by_key": {k: len(v) for k, v in allowed.items()},
            },
            "rejected": rejected,
            "allowed_evidence": allowed_evidence,
        },
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--web-dir", type=Path, required=True)
    ap.add_argument("--country-dir", type=Path, required=True)
    ap.add_argument("--raw-index-root", type=Path, default=DEFAULT_RAW_INDEX_ROOT)
    ap.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    ap.add_argument("--pretty", action="store_true", help="pretty-print JSON")
    args = ap.parse_args(argv)
    doc = build_policy(args.web_dir, args.country_dir, args.raw_index_root)
    out = args.output
    out.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(doc, ensure_ascii=False, indent=2 if args.pretty else None,
                      separators=None if args.pretty else (",", ":"))
    tmp = out.with_name(out.name + ".tmp")
    with open(tmp, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(text)
        fh.write("\n")
    os.replace(tmp, out)
    log(f"wrote {out} bytes={len(text.encode('utf-8'))} allowed_total={doc['audit']['counts']['allowed_total']}")


if __name__ == "__main__":
    main()
