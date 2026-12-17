#!/usr/bin/env python3
"""Automated backend tests for the local community shared-boundary service.

Run:
    python -I community/test_server.py

The suite uses an in-process HTTP server for speed and isolation. Each test
gets a temporary data root, a temporary SQLite database and a temporary log
directory; everything is removed in tearDown(). A separate subprocess test
exercises the documented isolated-mode CLI (`python -I community/server.py`)
without relying on the real release data root. An optional smoke test uses the
real community/baseline.py and the repository data root when available.
"""
from __future__ import annotations

import copy
import ctypes
import hashlib
import http.client
import importlib.util
import json
import math
import os
import re
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unicodedata
import unittest
from pathlib import Path
from urllib.parse import quote

HERE = Path(__file__).resolve().parent
SITE_ROOT = HERE.parent
SERVER_PATH = HERE / "server.py"
REAL_DATA_ROOT = Path(os.environ.get("GTAMAP_DATA_ROOT") or (SITE_ROOT / "data"))
REAL_BASELINE_FILE = HERE / "baseline.py"


def _real_data_available() -> bool:
    if not (REAL_BASELINE_FILE.is_file() and REAL_DATA_ROOT.is_dir()):
        return False
    stats_path, web = REAL_DATA_ROOT / "stats.json", REAL_DATA_ROOT / "web"
    if not stats_path.is_file() or not web.is_dir():
        return False
    try:
        stats = json.loads(stats_path.read_text(encoding="utf-8"))
    except Exception:
        return False
    if stats.get("version") != "v1.1":
        return False
    return (
        (REAL_DATA_ROOT / "pmtiles" / "map" / "adm0_2025.pmtiles").is_file()
        and all(
            not Path(str(item)).name.endswith(".geojson")
            or (web / Path(str(item)).name).is_file()
            for item in stats.get("map_files", [])
        )
    )


def _load_server_module():
    spec = importlib.util.spec_from_file_location("rdb_community_server_under_test", str(SERVER_PATH))
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


srv = _load_server_module()

ENV_KEYS = (
    "RDB_COMMUNITY_FREEZE", "RDB_COMMUNITY_FROZEN_ISO3", "RDB_COMMUNITY_FROZEN_UNITS",
    "RDB_COMMUNITY_QUIET", "RDB_COMMUNITY_SECURE_COOKIE", "RDB_COMMUNITY_DB",
    "RDB_COMMUNITY_BASELINE_FILE", "GTAMAP_DATA_ROOT",
)

POLY_A = {"type": "Polygon", "coordinates": [[[10, 10], [11, 10], [11, 11], [10, 11], [10, 10]]]}
POLY_B = {"type": "Polygon", "coordinates": [[[20, 20], [21, 20], [21, 21], [20, 21], [20, 20]]]}
MULTI_C = {
    "type": "MultiPolygon",
    "coordinates": [
        [[[30, 30], [31, 30], [31, 31], [30, 31], [30, 30]]],
        [[[32, 32], [33, 32], [33, 33], [32, 33], [32, 32]]],
    ],
}
POLY_HOLE = {
    "type": "Polygon",
    "coordinates": [
        [[40, 40], [44, 40], [44, 44], [40, 44], [40, 40]],
        [[41, 41], [43, 41], [43, 43], [41, 43], [41, 41]],
    ],
}
_OMIT = object()


# ---------------------------------------------------------------------------
# Fake baseline (mirrors the real adapter's public contract)
# ---------------------------------------------------------------------------
class BaselineError(Exception):
    pass


class DataRootError(BaselineError):
    pass


class OutdatedDataRootError(DataRootError):
    pass


class InvalidQueryError(BaselineError, ValueError):
    pass


class UnavailableDataError(BaselineError, LookupError):
    pass


class AmbiguousUnitIdError(BaselineError, LookupError):
    pass


def _ring(x, y, size=1.0):
    return [[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]]


def _collect_positions(obj, out):
    if isinstance(obj, list):
        if len(obj) == 2 and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in obj):
            out.append((float(obj[0]), float(obj[1])))
        else:
            for item in obj:
                _collect_positions(item, out)
    elif isinstance(obj, dict):
        if "coordinates" in obj:
            _collect_positions(obj["coordinates"], out)
        if isinstance(obj.get("geometries"), list):
            for sub in obj["geometries"]:
                _collect_positions(sub, out)


def _geometry_bbox(geometry):
    pts = []
    _collect_positions(geometry, pts)
    if not pts:
        return None
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return [min(xs), min(ys), max(xs), max(ys)]


def _feature(uid, iso3, name, geometry, year, level, quality="preview", **extra):
    props = {
        "unit_id": uid,
        "iso3": iso3,
        "name": name,
        "snapshot_year": year,
        "level": level,
        "geometry_quality": quality,
        "conf_grade": "A",
        "src_name": "Fake baseline source",
        "src_license": "CC-BY-4.0",
        "political_view": "CN_standard" if iso3 in ("CHN", "TWN") else "international_default",
        "disputed": False,
        "area_km2": 100.0,
    }
    props.update(extra)
    feat = {"type": "Feature", "properties": props, "geometry": copy.deepcopy(geometry)}
    bbox = _geometry_bbox(geometry)
    if bbox is not None:
        feat["bbox"] = bbox
    return feat


def _fold(text):
    text = unicodedata.normalize("NFKD", str(text)).encode("ascii", "ignore").decode("ascii")
    return text.casefold()


class FakeBaseline:
    """Tiny deterministic baseline matching Baseline(data_root) API."""

    YEARS = (2000, 2010, 2020, 2025)

    def __init__(self, data_root=None):
        self.data_root = Path(data_root) if data_root else (Path(tempfile.gettempdir()) / "gtamap-fake-data")
        self._features = {}
        self._build()

    def _add(self, year, level, uid, iso3, name, geometry, quality="preview", **extra):
        self._features[(year, level, uid)] = _feature(uid, iso3, name, geometry, year, level, quality, **extra)

    def _build(self):
        for year in self.YEARS:
            self._add(year, 0, "u_chn_0", "CHN", "China", {"type": "Polygon", "coordinates": [_ring(100, 20)]})
            self._add(year, 0, "u_twn_0", "TWN", "Taiwan region", {"type": "Polygon", "coordinates": [_ring(120, 22)]})
            self._add(year, 0, "u_usa_0", "USA", "United States", {
                "type": "MultiPolygon", "coordinates": [[_ring(-100, 30)], [_ring(-90, 30)]]
            })
            self._add(year, 0, "u_fra_0", "FRA", "France", {"type": "Polygon", "coordinates": [_ring(2, 46)]}, quality="full")
            self._add(year, 1, "u_fra_1", "FRA", f"Ile-de-France {year}", {"type": "Polygon", "coordinates": [_ring(2, 48)]})
            self._add(year, 1, "u_usa_ca", "USA", f"California {year}", {"type": "Polygon", "coordinates": [_ring(-122, 36)]})
            self._add(year, 1, "u_chn_1", "CHN", "China province", {"type": "Polygon", "coordinates": [_ring(105, 25)]})
            self._add(year, 1, "u_twn_1", "TWN", "Taiwan county", {"type": "Polygon", "coordinates": [_ring(121, 23)]})
        # 2025 names without year suffix for convenience.
        self._add(2025, 1, "u_fra_1", "FRA", "Ile-de-France", {"type": "Polygon", "coordinates": [_ring(2, 48)]})
        self._add(2025, 1, "u_usa_ca", "USA", "California", {"type": "Polygon", "coordinates": [_ring(-122, 36)]})
        # ADM2 only published for 2025.
        gc = {
            "type": "GeometryCollection",
            "geometries": [
                {"type": "Point", "coordinates": [10, 10]},
                {"type": "LineString", "coordinates": [[10, 10], [11, 11]]},
            ],
        }
        self._add(2025, 2, "u_gc_1", "ATA", "Protected GC", gc)
        self._add(2025, 2, "u_bra_2", "BRA", "Brazil ADM2", {"type": "Polygon", "coordinates": [_ring(-50, -15)]})

    def availability(self):
        matrix = {}
        for level in (0, 1, 2):
            per_year = {}
            for year in self.YEARS:
                available = not (level == 2 and year != 2025)
                if available:
                    absolute = str(self.data_root / "web" / f"global_adm{level}_{year}.geojson")
                    entry = {"available": True, "files": [absolute], "split_by_continent": level == 2}
                    if level == 2:
                        entry["parts"] = [{"file": absolute, "region": "oceania"}]
                else:
                    entry = {"available": False, "files": [], "split_by_continent": False, "reason": "not_published"}
                per_year[year] = entry
            matrix[level] = per_year
        return {
            "data_root": str(self.data_root),
            "version": "v1.1-test",
            "generated": "2026-09-30 04:34",
            "anchors": list(self.YEARS),
            "levels": [0, 1, 2],
            "geometry_quality": "preview",
            "matrix": matrix,
            "notes": ["fake baseline for tests"],
        }

    def _validate(self, year, level):
        if year not in self.YEARS:
            raise UnavailableDataError(f"year={year} is not a published anchor year", year=year, level=level)
        if level not in (0, 1, 2):
            raise InvalidQueryError(f"level must be one of (0, 1, 2), got {level!r}")
        if level == 2 and year != 2025:
            raise UnavailableDataError(f"No web GeoJSON for level={level}, year={year}", year=year, level=level)

    def search(self, year, level, q, limit=50):
        self._validate(year, level)
        if not isinstance(limit, int) or isinstance(limit, bool) or limit < 0:
            raise InvalidQueryError("limit must be a non-negative integer")
        q_norm = _fold(q or "").strip()
        tokens = [t for t in q_norm.split() if t]
        ranked = []
        for (fy, fl, uid), feat in self._features.items():
            if fy != year or fl != level or uid == "u_dup":
                continue
            props = feat["properties"]
            blob = _fold(f"{props['name']} {props['iso3']} {uid}")
            if q_norm and not all(tok in blob for tok in tokens):
                continue
            meta = {
                "unit_id": uid,
                "name": props["name"],
                "iso3": props["iso3"],
                "version": 0,
                "level": level,
                "year": year,
                "snapshot_year": year,
                "parent_unit_id": None,
                "conf_grade": props.get("conf_grade"),
                "disputed": props.get("disputed"),
                "geometry_quality": props.get("geometry_quality", "preview"),
            }
            if feat["geometry"]["type"] not in ("Polygon", "MultiPolygon"):
                meta["geometry_type"] = feat["geometry"]["type"]
            ranked.append((meta["iso3"], meta["name"], uid, meta))
        ranked.sort(key=lambda item: (item[0], item[1], item[2]))
        return [item[3] for item in ranked[:limit]]

    def get(self, year, level, unit_id):
        self._validate(year, level)
        if not isinstance(unit_id, str):
            raise InvalidQueryError("unit_id must be a string")
        if unit_id == "u_dup":
            raise AmbiguousUnitIdError("u_dup duplicate features")
        feat = self._features.get((year, level, unit_id))
        return copy.deepcopy(feat) if feat is not None else None

    def context(self, year):
        self._validate(year, 0)
        feat = _feature(
            "u_ctx_0", "USA", "Context outline",
            {"type": "Polygon", "coordinates": [_ring(-100, 30, 20)]},
            year, 0,
        )
        return {"type": "FeatureCollection", "features": [feat]}


# ---------------------------------------------------------------------------
# Fixture / HTTP helpers
# ---------------------------------------------------------------------------
def make_data_root(root: Path) -> Path:
    root.mkdir(parents=True, exist_ok=True)
    (root / "stats.json").write_bytes(b'{"version":"v1.1-test","countries":243}\n')
    (root / "manifest.csv").write_bytes(b"path,bytes,sha256\nstats.json,35,x\n")
    (root / "secret.txt").write_bytes(b"private marker\n")
    (root / "web").mkdir(exist_ok=True)
    (root / "web" / "global_adm0_2025.geojson").write_text(
        '{"type":"FeatureCollection","features":[]}', encoding="utf-8"
    )
    (root / "pmtiles" / "map").mkdir(parents=True, exist_ok=True)
    payload = bytes(((i * 37 + 11) % 256) for i in range(10000))
    (root / "pmtiles" / "map" / "sample.pmtiles").write_bytes(payload)
    (root / "countries").mkdir(exist_ok=True)
    (root / "countries" / "USA.zip").write_bytes(b"PK\x03\x04fake-zip")
    return root


def tree_digest(root: Path):
    items = []
    for path in sorted(root.rglob("*")):
        if path.is_file():
            items.append((path.relative_to(root).as_posix(), hashlib.sha256(path.read_bytes()).hexdigest()))
    return items


class Resp:
    def __init__(self, status, headers, body, set_cookies):
        self.status = status
        self.headers = headers
        self.body = body
        self.set_cookies = set_cookies

    @property
    def text(self):
        return self.body.decode("utf-8", errors="replace")

    def json(self):
        try:
            return json.loads(self.body.decode("utf-8"))
        except Exception as exc:
            raise AssertionError(f"response is not JSON (status={self.status}): {self.body[:300]!r}") from exc


class StartedServer:
    def __init__(self, test, data_root, db_path, baseline):
        self.test = test
        self.service = srv.Service(
            site_root=SITE_ROOT, data_root=data_root, db_path=db_path, baseline=baseline,
        )
        self.service.quiet = True
        self.httpd = srv.make_http_server(("127.0.0.1", 0), self.service)
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(
            target=self.httpd.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True
        )
        self.thread.start()
        self.stopped = False

    def stop(self):
        if self.stopped:
            return
        self.stopped = True
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=5)
        self.service = None


def _rss_bytes():
    """Best-effort current working set on Windows; None elsewhere."""
    try:
        class PROCESS_MEMORY_COUNTERS(ctypes.Structure):
            _fields_ = [
                ("cb", ctypes.c_ulong),
                ("PageFaultCount", ctypes.c_ulong),
                ("PeakWorkingSetSize", ctypes.c_size_t),
                ("WorkingSetSize", ctypes.c_size_t),
                ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                ("PagefileUsage", ctypes.c_size_t),
                ("PeakPagefileUsage", ctypes.c_size_t),
            ]

        counters = PROCESS_MEMORY_COUNTERS()
        counters.cb = ctypes.sizeof(PROCESS_MEMORY_COUNTERS)
        handle = ctypes.windll.kernel32.GetCurrentProcess()
        ok = ctypes.windll.psapi.GetProcessMemoryInfo(handle, ctypes.byref(counters), counters.cb)
        return int(counters.WorkingSetSize) if ok else None
    except Exception:
        return None


class BaseServerTest(unittest.TestCase):
    maxDiff = None
    USE_REAL_BASELINE = False
    PASSWORD = "correct-horse-9"

    def setUp(self):
        self._saved_env = {k: os.environ.get(k) for k in ENV_KEYS}
        for key in ENV_KEYS:
            os.environ.pop(key, None)
        os.environ["RDB_COMMUNITY_QUIET"] = "1"
        self._tmp = tempfile.TemporaryDirectory(prefix="rdb_community_test_")
        self.tmp_path = Path(self._tmp.name)
        self.db_path = self.tmp_path / "db" / "community.sqlite3"
        self.servers = []
        if self.USE_REAL_BASELINE:
            if not _real_data_available():
                self.skipTest("real baseline.py or the complete v1.1 data root is unavailable")
            self.data_root = REAL_DATA_ROOT
            self.start_server(fake=False)
        else:
            self.data_root = make_data_root(self.tmp_path / "data")
            self.start_server()

    def tearDown(self):
        for server in reversed(self.servers):
            try:
                server.stop()
            except Exception:
                pass
        for key, value in self._saved_env.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
        path = self.tmp_path
        for _ in range(40):
            try:
                self._tmp.cleanup()
                break
            except PermissionError:
                time.sleep(0.05)
        self.assertFalse(path.exists(), f"temporary test directory was not cleaned: {path}")

    def start_server(self, fake=True, data_root=None, db_path=None, baseline=None):
        data_root = Path(data_root) if data_root is not None else self.data_root
        db_path = Path(db_path) if db_path is not None else self.db_path
        if fake and baseline is None:
            baseline = FakeBaseline(data_root)
        server = StartedServer(self, data_root, db_path, baseline)
        self.servers.append(server)
        self.server = server
        self.port = server.port
        self.base = f"http://127.0.0.1:{self.port}"
        return server

    def restart_server(self, **kwargs):
        self.server.stop()
        return self.start_server(**kwargs)

    # ---- low-level HTTP ----
    def raw_call(self, method, path, data=None, headers=None, host=None, port=None):
        conn = http.client.HTTPConnection(host or "127.0.0.1", port or self.port, timeout=20)
        try:
            conn.request(method, path, body=data, headers=headers or {})
            resp = conn.getresponse()
            body = resp.read()
            raw_headers = resp.getheaders()
        finally:
            conn.close()
        lower = {k.lower(): v for k, v in raw_headers}
        set_cookies = [v for k, v in raw_headers if k.lower() == "set-cookie"]
        return Resp(resp.status, lower, body, set_cookies)

    def get(self, path, cookie=None, headers=None, host=None):
        hdrs = dict(headers or {})
        if cookie:
            hdrs["Cookie"] = cookie
        return self.raw_call("GET", path, None, hdrs, host=host)

    def head(self, path, cookie=None, headers=None, host=None):
        hdrs = dict(headers or {})
        if cookie:
            hdrs["Cookie"] = cookie
        return self.raw_call("HEAD", path, None, hdrs, host=host)

    def post(self, path, body=None, cookie=None, origin="same", headers=None,
             content_type="application/json", raw_body=None, omit_content_length=False,
             add_content_length=True, host=None):
        hdrs = dict(headers or {})
        if origin == "same":
            hdrs.setdefault("Origin", self.base)
        elif origin is not None:
            hdrs.setdefault("Origin", origin)
        if content_type is not None:
            hdrs.setdefault("Content-Type", content_type)
        if cookie:
            hdrs.setdefault("Cookie", cookie)
        if raw_body is not None:
            data = raw_body
        elif body is not None:
            data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        else:
            data = b""
        if add_content_length and not omit_content_length and not any(k.lower() == "content-length" for k in hdrs):
            hdrs["Content-Length"] = str(len(data))
        return self.raw_call("POST", path, data, hdrs, host=host)

    # ---- API helpers ----
    def register(self, username, password=None):
        password = password or self.PASSWORD
        resp = self.post("/api/community/register", {"username": username, "password": password})
        self.assertEqual(resp.status, 200, f"register failed: {resp.status} {resp.text}")
        self.assertEqual(resp.json(), {"username": username})
        self.assertTrue(resp.set_cookies, "register must set a session cookie")
        set_cookie = resp.set_cookies[-1]
        low = set_cookie.lower()
        self.assertIn("httponly", low)
        self.assertIn("samesite=lax", low)
        self.assertIn("path=/", low)
        self.assertNotIn("secure", low)
        pair = set_cookie.split(";", 1)[0].strip()
        name, _, value = pair.partition("=")
        self.assertEqual(name, srv.SESSION_COOKIE)
        self.assertTrue(value)
        return f"{name}={value}", value

    def login(self, username, password=None):
        password = password or self.PASSWORD
        resp = self.post("/api/community/login", {"username": username, "password": password})
        self.assertEqual(resp.status, 200, f"login failed: {resp.status} {resp.text}")
        self.assertEqual(resp.json()["username"].lower(), username.lower())
        pair = resp.set_cookies[-1].split(";", 1)[0].strip()
        return pair

    def me(self, cookie=None):
        resp = self.get("/api/community/me", cookie=cookie)
        self.assertEqual(resp.status, 200, resp.text)
        return resp.json()

    def change_payload(self, **overrides):
        payload = {
            "year": 2025,
            "level": 1,
            "unit_id": None,
            "expected_version": 0,
            "name": "Shared Island",
            "iso3": "ISL",
            "source_url": "https://example.org/sources/shared-island",
            "comment": "Initial shared boundary from a published source.",
            "geometry": copy.deepcopy(POLY_A),
        }
        for key, value in overrides.items():
            if value is _OMIT:
                payload.pop(key, None)
            else:
                payload[key] = value
        return payload

    def post_change(self, cookie, **overrides):
        return self.post("/api/community/changes", self.change_payload(**overrides), cookie=cookie)

    def create_unit(self, cookie, **overrides):
        resp = self.post_change(cookie, **overrides)
        self.assertEqual(resp.status, 200, f"create failed: {resp.status} {resp.text}")
        data = resp.json()
        self.assertEqual(set(data.keys()), {"unit_id", "version"})
        self.assertRegex(data["unit_id"], r"^c_[0-9a-f]{16}$")
        self.assertEqual(data["version"], 1)
        return data["unit_id"]

    def get_unit(self, year, level, uid, version=None, expect=200):
        path = f"/api/community/unit?year={year}&level={level}&id={uid}"
        if version is not None:
            path += f"&version={version}"
        resp = self.get(path)
        self.assertEqual(resp.status, expect, f"GET {path} -> {resp.status} {resp.text}")
        return resp.json() if expect == 200 else resp

    def history(self, year, level, uid, expect=200):
        resp = self.get(f"/api/community/history?year={year}&level={level}&id={uid}")
        self.assertEqual(resp.status, expect, resp.text)
        return resp.json() if expect == 200 else resp

    def db(self):
        conn = sqlite3.connect(str(self.db_path), timeout=5)
        conn.row_factory = sqlite3.Row
        return conn


# ---------------------------------------------------------------------------
# Tests
# ---------------------------------------------------------------------------
class StatusAndBasicsTests(BaseServerTest):
    def test_status_contract_and_matrix_sanitized(self):
        resp = self.get("/api/community/status")
        self.assertEqual(resp.status, 200)
        self.assertTrue(resp.headers["content-type"].startswith("application/json"))
        self.assertEqual(resp.headers.get("cache-control"), "no-store")
        self.assertEqual(resp.headers.get("x-content-type-options"), "nosniff")
        data = resp.json()
        self.assertIs(data["available"], True)
        self.assertEqual(data["years"], [2000, 2010, 2020, 2025])
        self.assertEqual(data["levels"], [0, 1, 2])
        self.assertEqual(data["view"], "CN_standard")
        self.assertEqual(data["version"], "v1.1-test")
        self.assertEqual(data["generated"], "2026-09-30 04:34")
        self.assertEqual(data["geometry_quality"], "preview")
        self.assertIs(data["frozen"], False)
        matrix = data["matrix"]
        self.assertIs(matrix["0"]["2025"]["available"], True)
        self.assertIs(matrix["2"]["2025"]["available"], True)
        self.assertIs(matrix["2"]["2025"]["split_by_continent"], True)
        self.assertIs(matrix["2"]["2000"]["available"], False)
        self.assertEqual(matrix["2"]["2000"]["reason"], "not_published")
        # Local paths must not leak through status/matrix.
        raw_text = resp.text
        self.assertNotIn(str(self.data_root), raw_text)
        self.assertNotIn(str(self.data_root).replace("\\", "/"), raw_text)
        self.assertNotRegex(raw_text, r"[A-Za-z]:[\\/]")
        self.assertNotIn("data_root", data)
        self.assertEqual(matrix["0"]["2025"]["files"], ["global_adm0_2025.geojson"])
        self.assertEqual(matrix["2"]["2025"]["parts"][0]["file"], "global_adm2_2025.geojson")
        self.assertEqual(
            srv.sanitize_public(
                {
                    "files": [r"C:\Temp\x\web\global_adm0_2025.geojson", "web/global_adm1_2000.geojson"],
                    "file": "C:/Temp/x/web/global_adm2_2025_asia.geojson",
                },
                Path(r"C:\Temp\x\data"),
            ),
            {
                "files": ["global_adm0_2025.geojson", "global_adm1_2000.geojson"],
                "file": "global_adm2_2025_asia.geojson",
            },
        )

    def test_api_routing_methods_host_and_errors(self):
        unknown = self.get("/api/community/nope")
        self.assertEqual(unknown.status, 404)
        self.assertEqual(unknown.json()["error"], "not_found")
        outside = self.get("/api/other/thing")
        self.assertEqual(outside.status, 404)
        self.assertEqual(outside.json()["error"], "not_found")
        for path, method in (("/api/community/status", "POST"), ("/api/community/register", "GET")):
            wrong = self.post(path, {}) if method == "POST" else self.get(path)
            self.assertEqual(wrong.status, 405, path)
            self.assertEqual(wrong.json()["error"], "method_not_allowed")
        put = self.raw_call("PUT", "/api/community/changes", b"{}", {"Content-Type": "application/json"})
        self.assertEqual(put.status, 405)
        options = self.raw_call("OPTIONS", "/api/community/status", None, {})
        self.assertEqual(options.status, 405)
        head_api = self.head("/api/community/status")
        self.assertEqual(head_api.status, 405)

        evil_host = self.get("/api/community/status", host=None, headers={"Host": "evil.example"})
        self.assertEqual(evil_host.status, 403)
        self.assertEqual(evil_host.json()["error"], "invalid_host")
        evil_static = self.get("/index.html", headers={"Host": "evil.example"})
        self.assertEqual(evil_static.status, 403)

    def test_context_contract_and_validation(self):
        ok = self.get("/api/community/context?year=2020")
        self.assertEqual(ok.status, 200)
        data = ok.json()
        self.assertEqual(data["type"], "FeatureCollection")
        self.assertIsInstance(data["features"], list)
        self.assertGreaterEqual(len(data["features"]), 1)
        self.assertEqual(data["features"][0]["type"], "Feature")
        for bad in ("", "?year=1999", "?year=abc", "?year=-1", "?year=2025&year=2020", "?year="):
            resp = self.get("/api/community/context" + bad)
            self.assertEqual(resp.status, 400, bad)
            self.assertIn("error", resp.json())
            self.assertIn("message", resp.json())


class AuthTests(BaseServerTest):
    def test_register_login_logout_me_and_kdf_storage(self):
        self.assertEqual(self.me(), {"username": None})
        self.assertEqual(self.me("rdb_community_session=bogus"), {"username": None})

        cookie, token = self.register("alice")
        self.assertEqual(self.me(cookie), {"username": "alice"})

        dup = self.post("/api/community/register", {"username": "alice", "password": self.PASSWORD})
        self.assertEqual(dup.status, 409)
        self.assertEqual(dup.json()["error"], "username_taken")
        dup_case = self.post("/api/community/register", {"username": "ALICE", "password": self.PASSWORD})
        self.assertEqual(dup_case.status, 409)

        for username in ("ab", "a" * 33, "bad name", "bad!name", "-leading", "名字", 123, None):
            resp = self.post("/api/community/register", {"username": username, "password": self.PASSWORD})
            self.assertEqual(resp.status, 400, f"username {username!r} should fail")
            self.assertEqual(resp.json()["error"], "invalid_username")
        for password in ("short", "x" * 129, "        ", 12345678, None):
            resp = self.post("/api/community/register", {"username": "validname", "password": password})
            self.assertEqual(resp.status, 400, f"password {password!r} should fail")
            self.assertEqual(resp.json()["error"], "invalid_password")

        # Storage must use a real KDF and hash session tokens.
        conn = self.db()
        try:
            users = conn.execute("SELECT username, password_hash FROM users").fetchall()
            self.assertEqual(len(users), 1)
            self.assertEqual(users[0]["username"], "alice")
            self.assertTrue(users[0]["password_hash"].startswith("scrypt$16384$8$1$"))
            self.assertNotIn(self.PASSWORD, users[0]["password_hash"])
            sessions = conn.execute("SELECT token_hash FROM sessions").fetchall()
            self.assertEqual(len(sessions), 1)
            expected_hash = hashlib.sha256(token.encode("ascii")).hexdigest()
            self.assertEqual(sessions[0]["token_hash"], expected_hash)
            self.assertNotEqual(sessions[0]["token_hash"], token)
            self.assertNotIn(token, [r["token_hash"] for r in sessions])
        finally:
            conn.close()

        wrong = self.post("/api/community/login", {"username": "alice", "password": "wrong-password"})
        self.assertEqual(wrong.status, 401)
        unknown = self.post("/api/community/login", {"username": "nobody", "password": self.PASSWORD})
        self.assertEqual(unknown.status, 401)
        self.assertEqual(wrong.json(), unknown.json())
        self.assertEqual(wrong.json()["error"], "invalid_credentials")

        cookie2 = self.login("ALICE")
        self.assertEqual(self.me(cookie2), {"username": "alice"})

        logout = self.post("/api/community/logout", {}, cookie=cookie)
        self.assertEqual(logout.status, 200)
        self.assertEqual(logout.json(), {})
        self.assertIn("max-age=0", logout.set_cookies[-1].lower())
        self.assertEqual(self.me(cookie), {"username": None})
        # logout is idempotent, and the other session remains valid.
        logout2 = self.post("/api/community/logout", {}, cookie=cookie)
        self.assertEqual(logout2.status, 200)
        self.assertEqual(self.me(cookie2), {"username": "alice"})
        bad_logout = self.post("/api/community/logout", {"extra": 1}, cookie=cookie2)
        self.assertEqual(bad_logout.status, 400)

        cookie_bob, _ = self.register("bob_2.x-1")
        self.assertEqual(self.me(cookie_bob), {"username": "bob_2.x-1"})
        self.assertEqual(self.me(cookie2), {"username": "alice"})

    def test_same_origin_write_protection(self):
        counter = [0]

        def body():
            counter[0] += 1
            return {"username": f"originuser{counter[0]}", "password": self.PASSWORD}

        no_origin = self.post("/api/community/register", body(), origin=None)
        self.assertEqual(no_origin.status, 403)
        self.assertEqual(no_origin.json()["error"], "cross_origin_forbidden")

        for origin in (
            "http://evil.example",
            f"https://127.0.0.1:{self.port}",
            f"http://127.0.0.1:{self.port + 1}",
            f"http://localhost:{self.port}",
            "null",
        ):
            resp = self.post("/api/community/register", body(), origin=origin)
            self.assertEqual(resp.status, 403, origin)
            self.assertEqual(resp.json()["error"], "cross_origin_forbidden")

        bad_fetch = self.post("/api/community/register", body(), headers={"Sec-Fetch-Site": "cross-site"})
        self.assertEqual(bad_fetch.status, 403)

        good_referer = self.post(
            "/api/community/register", body(), origin=None,
            headers={"Referer": f"{self.base}/community.html"},
        )
        self.assertEqual(good_referer.status, 200, good_referer.text)
        evil_referer = self.post(
            "/api/community/register", body(), origin=None,
            headers={"Referer": "http://evil.example/steal"},
        )
        self.assertEqual(evil_referer.status, 403)

        same_fetch = self.post(
            "/api/community/register", body(), headers={"Sec-Fetch-Site": "same-origin"},
            origin="same",
        )
        self.assertEqual(same_fetch.status, 200, same_fetch.text)

        # logout is write-protected too.
        no_origin_logout = self.post("/api/community/logout", {}, origin=None)
        self.assertEqual(no_origin_logout.status, 403)


class CreateUpdateHistoryTests(BaseServerTest):
    def test_create_unit_full_contract_and_reads(self):
        alice, _ = self.register("alice")
        uid = self.create_unit(alice, name="New Shared Island", iso3="ISL", geometry=POLY_A)

        unit = self.get_unit(2025, 1, uid)
        self.assertEqual(unit["version"], 1)
        self.assertEqual(unit["current_version"], 1)
        self.assertIs(unit["is_latest"], True)
        self.assertEqual(unit["geometry_quality"], "community")
        self.assertIs(unit["editable"], True)
        self.assertIsNone(unit["editable_reason"])
        self.assertIs(unit["frozen"], False)
        self.assertEqual(unit["username"], "alice")
        self.assertEqual(unit["source_url"], "https://example.org/sources/shared-island")
        self.assertEqual(unit["comment"], "Initial shared boundary from a published source.")
        self.assertRegex(unit["created_at"], r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")
        feat = unit["feature"]
        self.assertEqual(feat["type"], "Feature")
        self.assertEqual(feat["properties"]["name"], "New Shared Island")
        self.assertEqual(feat["properties"]["iso3"], "ISL")
        self.assertEqual(feat["properties"]["unit_id"], uid)
        self.assertEqual(feat["properties"]["snapshot_year"], 2025)
        self.assertEqual(feat["properties"]["level"], 1)
        self.assertEqual(feat["properties"]["geometry_quality"], "community")
        self.assertEqual(feat["geometry"], POLY_A)
        self.assertNotIn("bbox", feat)
        self.assertEqual(unit["geometry_source"], "community")
        props = feat["properties"]
        self.assertEqual(props["geometry_source"], "community")
        self.assertEqual(props["source_url"], "https://example.org/sources/shared-island")
        self.assertEqual(props["username"], "alice")
        self.assertEqual(props["community_version"], 1)
        self.assertTrue(props["comment"])
        for forbidden in ("area_km2", "conf_grade", "src_name", "src_license", "political_view", "disputed"):
            self.assertNotIn(forbidden, props)

        same = self.get_unit(2025, 1, uid, version=1)
        self.assertEqual(same["feature"]["geometry"], POLY_A)
        self.assertEqual(same["version"], 1)

        v0 = self.get_unit(2025, 1, uid, version=0, expect=404)
        self.assertEqual(v0.json()["error"], "version_not_found")
        v2 = self.get_unit(2025, 1, uid, version=2, expect=404)
        self.assertEqual(v2.json()["error"], "version_not_found")

        for q in ("island", "NEW SHARED", "isl", uid[:8]):
            resp = self.get(f"/api/community/units?year=2025&level=1&q={quote(q)}")
            self.assertEqual(resp.status, 200)
            items = resp.json()["items"]
            match = [it for it in items if it["unit_id"] == uid]
            self.assertEqual(len(match), 1, f"q={q} items={items}")
            item = match[0]
            self.assertEqual(item["name"], "New Shared Island")
            self.assertEqual(item["iso3"], "ISL")
            self.assertEqual(item["version"], 1)
            self.assertEqual(item["origin"], "community")
            self.assertEqual(item["geometry_quality"], "community")
            self.assertIs(item["editable"], True)
            self.assertEqual(item["snapshot_year"], 2025)
            self.assertEqual(item["level"], 1)

        base_search = self.get("/api/community/units?year=2025&level=1&q=california").json()["items"]
        self.assertTrue(any(it["unit_id"] == "u_usa_ca" and it["version"] == 0 and it["origin"] == "baseline" for it in base_search))
        empty = self.get("/api/community/units?year=2025&level=1&q=zzzz-no-match").json()["items"]
        self.assertEqual(empty, [])

        hist = self.history(2025, 1, uid)["items"]
        self.assertEqual(len(hist), 1)
        item = hist[0]
        self.assertEqual(item["version"], 1)
        self.assertEqual(item["parent_version"], 0)
        self.assertEqual(item["username"], "alice")
        self.assertEqual(item["action"], "create")
        self.assertIs(item["geometry_changed"], True)
        self.assertEqual(item["geometry_quality"], "community")
        self.assertTrue(item["geometry_sha256"])
        self.assertNotIn("geometry", item)
        self.assertEqual(item["changes"]["name"], {"before": None, "after": "New Shared Island"})
        self.assertEqual(item["changes"]["iso3"], {"before": None, "after": "ISL"})
        self.assertEqual(
            item["changes"]["geometry"],
            {"changed": True, "before_quality": None, "after_quality": "community"},
        )

        recent = self.get("/api/community/recent?year=2025&level=1").json()["items"]
        self.assertEqual(len(recent), 1)
        self.assertEqual(recent[0]["unit_id"], uid)
        self.assertEqual(recent[0]["version"], 1)
        self.assertEqual(recent[0]["username"], "alice")
        self.assertEqual(recent[0]["action"], "create")
        self.assertEqual(recent[0]["year"], 2025)
        self.assertEqual(recent[0]["level"], 1)
        self.assertEqual(recent[0]["geometry_quality"], "community")
        self.assertIs(recent[0]["editable"], True)
        self.assertEqual(self.get("/api/community/recent?limit=1").json()["items"][0]["unit_id"], uid)

        # create validation
        missing_geom = self.post_change(alice, geometry=_OMIT)
        self.assertEqual(missing_geom.status, 400)
        self.assertEqual(missing_geom.json()["error"], "geometry_required")
        bad_expected = self.post_change(alice, expected_version=1)
        self.assertEqual(bad_expected.status, 400)
        self.assertEqual(bad_expected.json()["error"], "invalid_expected_version")

    def test_two_users_metadata_and_boundary_updates_versioning(self):
        alice, _ = self.register("alice")
        bob, _ = self.register("bob")
        uid = self.create_unit(alice, name="Initial Name", geometry=POLY_A)

        # Bob metadata-only update: geometry retained, quality stays community.
        upd = self.post_change(
            bob, unit_id=uid, expected_version=1, name="Renamed Island",
            source_url="https://example.org/v2", comment="Rename only", geometry=_OMIT,
        )
        self.assertEqual(upd.status, 200, upd.text)
        self.assertEqual(upd.json(), {"unit_id": uid, "version": 2})

        latest = self.get_unit(2025, 1, uid)
        self.assertEqual(latest["version"], 2)
        self.assertEqual(latest["current_version"], 2)
        self.assertEqual(latest["username"], "bob")
        self.assertEqual(latest["geometry_quality"], "community")
        self.assertEqual(latest["feature"]["properties"]["name"], "Renamed Island")
        self.assertEqual(latest["feature"]["geometry"], POLY_A)
        lp = latest["feature"]["properties"]
        self.assertEqual(lp["source_url"], "https://example.org/v2")
        self.assertEqual(lp["username"], "bob")
        self.assertEqual(lp["community_version"], 2)
        self.assertEqual(lp["geometry_source"], "community")
        self.assertNotIn("area_km2", lp)

        v1 = self.get_unit(2025, 1, uid, version=1)
        self.assertEqual(v1["version"], 1)
        self.assertEqual(v1["current_version"], 2)
        self.assertIs(v1["is_latest"], False)
        self.assertEqual(v1["username"], "alice")
        self.assertEqual(v1["feature"]["properties"]["name"], "Initial Name")
        self.assertEqual(v1["feature"]["geometry"], POLY_A)

        hist = self.history(2025, 1, uid)["items"]
        self.assertEqual([h["version"] for h in hist], [2, 1])
        self.assertEqual(hist[0]["changes"], {"name": {"before": "Initial Name", "after": "Renamed Island"}})
        self.assertIs(hist[0]["geometry_changed"], False)
        self.assertEqual(hist[0]["username"], "bob")
        self.assertEqual(hist[1]["action"], "create")
        self.assertEqual(hist[1]["username"], "alice")

        # Alice replaces the boundary: full new geometry, community quality.
        replace = self.post_change(
            alice, unit_id=uid, expected_version=2, name="Renamed Island",
            iso3="ISL", source_url="https://example.org/v3", comment="Boundary replacement",
            geometry=MULTI_C,
        )
        self.assertEqual(replace.status, 200, replace.text)
        self.assertEqual(replace.json(), {"unit_id": uid, "version": 3})

        v3 = self.get_unit(2025, 1, uid)
        self.assertEqual(v3["version"], 3)
        self.assertEqual(v3["geometry_quality"], "community")
        self.assertEqual(v3["username"], "alice")
        self.assertEqual(v3["feature"]["geometry"], MULTI_C)
        self.assertEqual(v3["feature"]["properties"]["name"], "Renamed Island")

        v2 = self.get_unit(2025, 1, uid, version=2)
        self.assertEqual(v2["feature"]["geometry"], POLY_A)
        self.assertEqual(v2["feature"]["properties"]["name"], "Renamed Island")
        self.assertEqual(v2["username"], "bob")
        v1b = self.get_unit(2025, 1, uid, version=1)
        self.assertEqual(v1b["feature"]["geometry"], POLY_A)
        self.assertEqual(v1b["feature"]["properties"]["name"], "Initial Name")
        self.assertEqual(v1b["username"], "alice")

        hist3 = self.history(2025, 1, uid)["items"]
        self.assertEqual([h["version"] for h in hist3], [3, 2, 1])
        self.assertIs(hist3[0]["geometry_changed"], True)
        self.assertEqual(
            hist3[0]["changes"]["geometry"],
            {"changed": True, "before_quality": "community", "after_quality": "community"},
        )
        self.assertIs(hist3[1]["geometry_changed"], False)
        self.assertNotIn("geometry", hist3[1]["changes"])
        self.assertTrue(hist3[2]["changes"]["geometry"]["changed"])

        # Stale version (old revision) must be rejected without modifying history.
        stale = self.post_change(
            bob, unit_id=uid, expected_version=1, name="Stale overwrite",
            source_url="https://example.org/stale", comment="Stale", geometry=_OMIT,
        )
        self.assertEqual(stale.status, 409)
        err = stale.json()
        self.assertEqual(err["error"], "version_conflict")
        self.assertIn("latest server version", err["message"].lower() + " " + err["message"].lower())
        self.assertEqual(err["current_version"], 3)
        self.assertEqual(err["expected_version"], 1)
        self.assertEqual(err["unit_id"], uid)
        self.assertEqual(err["year"], 2025)
        self.assertEqual(err["level"], 1)
        self.assertEqual(err["current"]["name"], "Renamed Island")
        self.assertEqual(err["current"]["username"], "alice")
        self.assertEqual(len(self.history(2025, 1, uid)["items"]), 3)
        self.assertEqual(self.get_unit(2025, 1, uid)["version"], 3)

    def test_baseline_metadata_update_retains_geometry_and_quality(self):
        alice, _ = self.register("alice")
        bob, _ = self.register("bob")
        baseline_feat = FakeBaseline(self.data_root).get(2025, 0, "u_fra_0")
        base_geom = baseline_feat["geometry"]
        self.assertEqual(baseline_feat["properties"]["geometry_quality"], "full")

        v0 = self.get_unit(2025, 0, "u_fra_0", version=0)
        self.assertEqual(v0["version"], 0)
        self.assertEqual(v0["current_version"], 0)
        self.assertIs(v0["is_latest"], True)
        self.assertEqual(v0["geometry_quality"], "full")
        self.assertEqual(v0["feature"]["properties"]["name"], "France")
        self.assertIsNone(v0["username"])
        self.assertIs(v0["editable"], True)
        self.assertEqual(v0["feature"]["geometry"], base_geom)
        self.assertEqual(v0["geometry_source"], "baseline")
        base_props = v0["feature"]["properties"]
        self.assertEqual(base_props["geometry_source"], "baseline")
        self.assertEqual(base_props["area_km2"], 100.0)
        self.assertEqual(base_props["conf_grade"], "A")
        self.assertEqual(base_props["src_name"], "Fake baseline source")
        self.assertEqual(base_props["src_license"], "CC-BY-4.0")
        self.assertNotIn("source_url", base_props)
        base_bbox = baseline_feat.get("bbox")
        self.assertIsNotNone(base_bbox, "fake baseline should carry a bbox for this regression")
        self.assertEqual(v0["feature"]["bbox"], base_bbox)
        self.assertEqual(self.history(2025, 0, "u_fra_0")["items"], [])

        upd = self.post_change(
            bob, year=2025, level=0, unit_id="u_fra_0", expected_version=0,
            name="French Republic", iso3="FRA", source_url="https://example.org/fra",
            comment="Official name update", geometry=_OMIT,
        )
        self.assertEqual(upd.status, 200, upd.text)
        self.assertEqual(upd.json(), {"unit_id": "u_fra_0", "version": 1})

        v1 = self.get_unit(2025, 0, "u_fra_0")
        self.assertEqual(v1["version"], 1)
        self.assertEqual(v1["current_version"], 1)
        self.assertEqual(v1["feature"]["properties"]["name"], "French Republic")
        self.assertEqual(v1["feature"]["geometry"], base_geom)
        self.assertEqual(v1["geometry_quality"], "full")  # baseline geometry retained
        self.assertEqual(v1["username"], "bob")
        self.assertEqual(v1["geometry_source"], "baseline")
        p1 = v1["feature"]["properties"]
        self.assertEqual(p1["geometry_quality"], "full")
        self.assertEqual(p1["geometry_source"], "baseline")
        self.assertEqual(p1["area_km2"], 100.0)
        self.assertEqual(p1["conf_grade"], "A")
        self.assertEqual(p1["src_name"], "Fake baseline source")
        self.assertEqual(p1["source_url"], "https://example.org/fra")
        self.assertEqual(p1["username"], "bob")
        self.assertEqual(p1["community_version"], 1)
        self.assertTrue(p1["comment"])
        self.assertEqual(v1["feature"]["bbox"], base_bbox)  # attribute-only keeps baseline bbox

        old0 = self.get_unit(2025, 0, "u_fra_0", version=0)
        self.assertEqual(old0["feature"]["properties"]["name"], "France")
        self.assertEqual(old0["feature"]["geometry"], base_geom)
        self.assertEqual(old0["geometry_quality"], "full")

        hist1 = self.history(2025, 0, "u_fra_0")["items"]
        self.assertEqual(len(hist1), 1)
        self.assertEqual(hist1[0]["changes"], {"name": {"before": "France", "after": "French Republic"}})
        self.assertIs(hist1[0]["geometry_changed"], False)
        self.assertNotIn("geometry", hist1[0]["changes"])

        # Explicit geometry replacement after metadata-only update.
        rep = self.post_change(
            alice, year=2025, level=0, unit_id="u_fra_0", expected_version=1,
            name="French Republic", iso3="FRA", source_url="https://example.org/fra-geom",
            comment="Replace full boundary", geometry=POLY_HOLE,
        )
        self.assertEqual(rep.status, 200, rep.text)
        self.assertEqual(rep.json(), {"unit_id": "u_fra_0", "version": 2})
        v2 = self.get_unit(2025, 0, "u_fra_0")
        self.assertEqual(v2["version"], 2)
        self.assertEqual(v2["geometry_quality"], "community")
        self.assertEqual(v2["geometry_source"], "community")
        self.assertEqual(v2["feature"]["geometry"], POLY_HOLE)
        self.assertEqual(v2["username"], "alice")
        p2 = v2["feature"]["properties"]
        self.assertEqual(p2["geometry_source"], "community")
        self.assertEqual(p2["source_url"], "https://example.org/fra-geom")
        self.assertEqual(p2["username"], "alice")
        self.assertEqual(p2["community_version"], 2)
        self.assertEqual(p2["comment"], "Replace full boundary")
        for forbidden in ("area_km2", "conf_grade", "src_name", "src_license", "political_view", "disputed"):
            self.assertNotIn(forbidden, p2)
        self.assertNotIn("bbox", v2["feature"], "stale baseline bbox must not describe community geometry")
        v1_again = self.get_unit(2025, 0, "u_fra_0", version=1)
        self.assertEqual(v1_again["feature"]["geometry"], base_geom)
        self.assertEqual(v1_again["geometry_quality"], "full")
        self.assertEqual(v1_again["feature"]["properties"]["name"], "French Republic")
        p1b = v1_again["feature"]["properties"]
        self.assertEqual(p1b["geometry_source"], "baseline")
        self.assertEqual(p1b["area_km2"], 100.0)
        self.assertEqual(p1b["src_name"], "Fake baseline source")
        self.assertEqual(p1b["source_url"], "https://example.org/fra")
        self.assertEqual(p1b["community_version"], 1)
        self.assertEqual(v1_again["feature"]["bbox"], base_bbox)
        v0_again = self.get_unit(2025, 0, "u_fra_0", version=0)
        self.assertEqual(v0_again["feature"]["geometry"], base_geom)
        self.assertEqual(v0_again["feature"]["properties"]["name"], "France")
        p0b = v0_again["feature"]["properties"]
        self.assertEqual(p0b["geometry_source"], "baseline")
        self.assertEqual(p0b["area_km2"], 100.0)
        self.assertEqual(p0b["src_name"], "Fake baseline source")
        self.assertNotIn("source_url", p0b)
        self.assertEqual(v0_again["feature"]["bbox"], base_bbox)

        hist2 = self.history(2025, 0, "u_fra_0")["items"]
        self.assertEqual([h["version"] for h in hist2], [2, 1])
        self.assertIs(hist2[0]["geometry_changed"], True)
        self.assertEqual(
            hist2[0]["changes"]["geometry"],
            {"changed": True, "before_quality": "full", "after_quality": "community"},
        )
        self.assertIs(hist2[1]["geometry_changed"], False)

        # New polygon with a hole and boundary-angle coordinates is accepted.
        uid = self.create_unit(
            alice, name="Boundary Edge", iso3="EDG",
            geometry={"type": "Polygon", "coordinates": [
                [[170, 80], [180, 80], [180, 90], [170, 90], [170, 80]],
                [[172, 82], [178, 82], [178, 88], [172, 88], [172, 82]],
            ]},
        )
        self.assertEqual(self.get_unit(2025, 1, uid)["feature"]["geometry"]["type"], "Polygon")

    def test_history_scope_isolation_by_year_and_level(self):
        alice, _ = self.register("alice")
        bob, _ = self.register("bob")

        self.assertEqual(self.history(2025, 1, "u_fra_1")["items"], [])
        before = self.get_unit(2025, 1, "u_fra_1")
        self.assertEqual(before["version"], 0)
        self.assertEqual(before["feature"]["properties"]["name"], "Ile-de-France")

        v1 = self.post_change(
            alice, year=2025, level=1, unit_id="u_fra_1", expected_version=0,
            name="Ile-de-France (shared)", iso3="FRA", source_url="https://example.org/idf",
            comment="Shared metadata update", geometry=_OMIT,
        )
        self.assertEqual(v1.status, 200, v1.text)
        self.assertEqual(v1.json()["version"], 1)

        # 2020 level 1 with the same unit_id is untouched.
        other_year = self.get_unit(2020, 1, "u_fra_1")
        self.assertEqual(other_year["version"], 0)
        self.assertEqual(other_year["feature"]["properties"]["name"], "Ile-de-France 2020")
        self.assertEqual(self.history(2020, 1, "u_fra_1")["items"], [])

        # 2025 level 0 is untouched.
        other_level = self.get_unit(2025, 0, "u_fra_0")
        self.assertEqual(other_level["version"], 0)
        self.assertEqual(other_level["feature"]["properties"]["name"], "France")
        self.assertEqual(self.history(2025, 0, "u_fra_0")["items"], [])

        v2 = self.post_change(
            bob, year=2025, level=1, unit_id="u_fra_1", expected_version=1,
            name="Ile-de-France (shared v2)", iso3="FRA", source_url="https://example.org/idf2",
            comment="Second update", geometry=_OMIT,
        )
        self.assertEqual(v2.status, 200, v2.text)
        self.assertEqual(v2.json()["version"], 2)
        self.assertEqual([h["version"] for h in self.history(2025, 1, "u_fra_1")["items"]], [2, 1])
        self.assertEqual(self.history(2020, 1, "u_fra_1")["items"], [])
        self.assertEqual(self.get_unit(2020, 1, "u_fra_1")["feature"]["properties"]["name"], "Ile-de-France 2020")

    def test_conflict_payload_and_concurrent_optimistic_lock(self):
        alice, _ = self.register("alice")
        bob, _ = self.register("bob")
        first = self.post_change(
            alice, year=2025, level=1, unit_id="u_usa_ca", expected_version=0,
            name="California Alice", iso3="USA", source_url="https://example.org/ca1",
            comment="First update", geometry=_OMIT,
        )
        self.assertEqual(first.status, 200, first.text)
        self.assertEqual(first.json(), {"unit_id": "u_usa_ca", "version": 1})

        stale = self.post_change(
            bob, year=2025, level=1, unit_id="u_usa_ca", expected_version=0,
            name="California Bob", iso3="USA", source_url="https://example.org/ca2",
            comment="Stale update", geometry=_OMIT,
        )
        self.assertEqual(stale.status, 409)
        err = stale.json()
        self.assertEqual(err["error"], "version_conflict")
        self.assertEqual(err["current_version"], 1)
        self.assertEqual(err["expected_version"], 0)
        self.assertEqual(err["current"]["username"], "alice")
        self.assertEqual(err["current"]["name"], "California Alice")
        self.assertIn("not saved", err["message"].lower())
        self.assertEqual(self.get_unit(2025, 1, "u_usa_ca")["version"], 1)
        self.assertEqual(len(self.history(2025, 1, "u_usa_ca")["items"]), 1)

        # Concurrent submissions from the same base version: exactly one wins.
        barrier = threading.Barrier(2)
        results = {}

        def race(name, cookie):
            barrier.wait(timeout=5)
            resp = self.post_change(
                cookie, year=2025, level=1, unit_id="u_usa_ca", expected_version=1,
                name=name, iso3="USA", source_url="https://example.org/race",
                comment=f"Concurrent update by {name}", geometry=_OMIT,
            )
            results[name] = resp

        t1 = threading.Thread(target=race, args=("Race Alice", alice))
        t2 = threading.Thread(target=race, args=("Race Bob", bob))
        t1.start(); t2.start(); t1.join(10); t2.join(10)
        statuses = sorted(r.status for r in results.values())
        self.assertEqual(statuses, [200, 409], {k: (v.status, v.text) for k, v in results.items()})
        winner = next(name for name, resp in results.items() if resp.status == 200)
        loser_resp = next(resp for resp in results.values() if resp.status == 409)
        self.assertEqual(loser_resp.json()["current_version"], 2)
        latest = self.get_unit(2025, 1, "u_usa_ca")
        self.assertEqual(latest["version"], 2)
        self.assertIn(latest["feature"]["properties"]["name"], ("Race Alice", "Race Bob"))
        hist = self.history(2025, 1, "u_usa_ca")["items"]
        self.assertEqual([h["version"] for h in hist], [2, 1])
        self.assertEqual(hist[0]["username"], "alice" if winner == "Race Alice" else "bob")

        # Misc update errors.
        missing = self.post_change(
            bob, year=2025, level=1, unit_id="u_missing", expected_version=0,
            name="Ghost", iso3="USA", geometry=_OMIT,
        )
        self.assertEqual(missing.status, 404)
        self.assertEqual(missing.json()["error"], "unit_not_found")
        for bad_expected in (-1, True, "0", 1.5, None):
            resp = self.post_change(
                bob, year=2025, level=1, unit_id="u_usa_ca", expected_version=bad_expected,
                geometry=_OMIT,
            )
            self.assertEqual(resp.status, 400, repr(bad_expected))
            self.assertEqual(resp.json()["error"], "invalid_expected_version")


    def test_idempotency_key_for_retried_changes(self):
        alice, _ = self.register("alice")
        bob, _ = self.register("bob")
        payload = self.change_payload(name="Idempotent Unit")
        r1 = self.post("/api/community/changes", payload, cookie=alice, headers={"Idempotency-Key": "create-key-001"})
        self.assertEqual(r1.status, 200, r1.text)
        data1 = r1.json()
        self.assertEqual(data1["version"], 1)
        r2 = self.post("/api/community/changes", copy.deepcopy(payload), cookie=alice, headers={"Idempotency-Key": "create-key-001"})
        self.assertEqual(r2.status, 200, r2.text)
        self.assertEqual(r2.json(), data1)
        self.assertEqual(len(self.history(2025, 1, data1["unit_id"])["items"]), 1)
        conn = self.db()
        try:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM units").fetchone()[0], 1)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM revisions").fetchone()[0], 1)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM idempotency_keys").fetchone()[0], 1)
        finally:
            conn.close()

        # Same key, different payload: rejected without writing.
        r3 = self.post("/api/community/changes", self.change_payload(name="Different Name"), cookie=alice, headers={"Idempotency-Key": "create-key-001"})
        self.assertEqual(r3.status, 409)
        self.assertEqual(r3.json()["error"], "idempotency_key_conflict")
        self.assertEqual(len(self.history(2025, 1, data1["unit_id"])["items"]), 1)

        # Invalid header values.
        for key in ("", "bad key!", "k" * 129, "bad/key"):
            bad = self.post("/api/community/changes", self.change_payload(name="Bad Key"), cookie=alice, headers={"Idempotency-Key": key})
            self.assertEqual(bad.status, 400, repr(key))
            self.assertEqual(bad.json()["error"], "invalid_idempotency_key")

        # Keys are scoped per user.
        rb = self.post("/api/community/changes", self.change_payload(name="Bob Idempotent"), cookie=bob, headers={"Idempotency-Key": "create-key-001"})
        self.assertEqual(rb.status, 200, rb.text)
        self.assertNotEqual(rb.json()["unit_id"], data1["unit_id"])

        # Update retry replays the stored response even after version advanced.
        base_update = self.change_payload(
            unit_id=data1["unit_id"], expected_version=1, name="Idempotent Unit v2",
            source_url="https://example.org/v2", comment="Retry-safe update", geometry=_OMIT,
        )
        u1 = self.post("/api/community/changes", base_update, cookie=alice, headers={"Idempotency-Key": "update-key-1"})
        self.assertEqual(u1.status, 200, u1.text)
        self.assertEqual(u1.json(), {"unit_id": data1["unit_id"], "version": 2})
        u2 = self.post("/api/community/changes", copy.deepcopy(base_update), cookie=alice, headers={"Idempotency-Key": "update-key-1"})
        self.assertEqual(u2.status, 200, u2.text)
        self.assertEqual(u2.json(), {"unit_id": data1["unit_id"], "version": 2})
        self.assertEqual(len(self.history(2025, 1, data1["unit_id"])["items"]), 2)
        u3 = self.post(
            "/api/community/changes",
            self.change_payload(unit_id=data1["unit_id"], expected_version=1, name="Other", geometry=_OMIT),
            cookie=alice, headers={"Idempotency-Key": "update-key-1"},
        )
        self.assertEqual(u3.status, 409)
        self.assertEqual(u3.json()["error"], "idempotency_key_conflict")

        # Concurrent retries of the same create with one key create exactly one unit.
        conc_payload = self.change_payload(name="Concurrent Idempotent")
        barrier = threading.Barrier(2)
        results = {}

        def run(i):
            barrier.wait(timeout=5)
            results[i] = self.post(
                "/api/community/changes", copy.deepcopy(conc_payload), cookie=alice,
                headers={"Idempotency-Key": "concurrent-key-1"},
            )

        t1 = threading.Thread(target=run, args=(1,))
        t2 = threading.Thread(target=run, args=(2,))
        t1.start(); t2.start(); t1.join(10); t2.join(10)
        self.assertEqual(sorted(r.status for r in results.values()), [200, 200],
                         {k: (v.status, v.text) for k, v in results.items()})
        self.assertEqual(results[1].json(), results[2].json())
        conc_uid = results[1].json()["unit_id"]
        self.assertEqual(len(self.history(2025, 1, conc_uid)["items"]), 1)
        conn = self.db()
        try:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM units WHERE name='Concurrent Idempotent'").fetchone()[0], 1)
        finally:
            conn.close()


class ProtectionTests(BaseServerTest):
    def test_frozen_chn_twn_and_protected_geometry_collection(self):
        alice, _ = self.register("alice")

        chn = self.get_unit(2025, 0, "u_chn_0")
        self.assertIs(chn["editable"], False)
        self.assertIs(chn["frozen"], True)
        self.assertEqual(chn["editable_reason"], "frozen_jurisdiction")
        self.assertEqual(chn["version"], 0)
        twn = self.get_unit(2025, 1, "u_twn_1")
        self.assertIs(twn["editable"], False)
        self.assertEqual(twn["editable_reason"], "frozen_jurisdiction")
        self.assertEqual(self.get("/api/community/units?year=2025&level=0&q=CHN").json()["items"][0]["editable"], False)

        attacks = [
            dict(year=2025, level=0, unit_id="u_chn_0", name="Changed China", geometry=_OMIT),
            dict(year=2025, level=1, unit_id="u_twn_1", name="Changed TWN", geometry=_OMIT),
            dict(year=2025, level=0, unit_id="u_chn_0", name="Changed China", geometry=POLY_B),
            dict(unit_id=None, iso3="CHN", geometry=POLY_B),
            dict(unit_id=None, iso3="TWN", geometry=POLY_B),
            dict(year=2025, level=0, unit_id="u_usa_0", iso3="CHN", geometry=_OMIT),
            dict(year=2025, level=0, unit_id="u_usa_0", iso3="TWN", geometry=POLY_B),
            dict(year=2025, level=0, unit_id="u_chn_0", iso3="USA", geometry=_OMIT),
        ]
        for overrides in attacks:
            resp = self.post_change(alice, **overrides)
            self.assertEqual(resp.status, 403, f"{overrides}: {resp.status} {resp.text}")
            self.assertEqual(resp.json()["error"], "frozen_jurisdiction", overrides)
        conn = self.db()
        try:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM revisions").fetchone()[0], 0)
        finally:
            conn.close()
        self.assertEqual(self.get_unit(2025, 0, "u_chn_0")["feature"]["properties"]["name"], "China")

        # 2025 GeometryCollection source stays exactly readable and read-only.
        gc = self.get_unit(2025, 2, "u_gc_1")
        self.assertEqual(gc["feature"]["geometry"]["type"], "GeometryCollection")
        self.assertEqual(gc["feature"]["geometry"]["geometries"], [
            {"type": "Point", "coordinates": [10, 10]},
            {"type": "LineString", "coordinates": [[10, 10], [11, 11]]},
        ])
        self.assertEqual(gc["geometry_quality"], "preview")
        self.assertIs(gc["editable"], False)
        self.assertIs(gc["frozen"], True)
        self.assertEqual(gc["editable_reason"], "protected_geometry")
        gc0 = self.get_unit(2025, 2, "u_gc_1", version=0)
        self.assertEqual(gc0["feature"]["geometry"]["type"], "GeometryCollection")
        self.assertEqual(self.history(2025, 2, "u_gc_1")["items"], [])
        units = self.get("/api/community/units?year=2025&level=2&q=Protected").json()["items"]
        self.assertTrue(units)
        self.assertIs(units[0]["editable"], False)
        self.assertEqual(units[0]["editable_reason"], "protected_geometry")
        for overrides in (
            dict(year=2025, level=2, unit_id="u_gc_1", name="Try edit", geometry=_OMIT),
            dict(year=2025, level=2, unit_id="u_gc_1", name="Try edit", geometry=POLY_B),
        ):
            resp = self.post_change(alice, **overrides)
            self.assertEqual(resp.status, 403, resp.text)
            self.assertEqual(resp.json()["error"], "protected_geometry")

        # Ambiguous duplicate unit_id cannot be read/edited as one unit.
        amb = self.get("/api/community/unit?year=2025&level=1&id=u_dup")
        self.assertEqual(amb.status, 409)
        self.assertEqual(amb.json()["error"], "ambiguous_unit_id")
        amb_hist = self.get("/api/community/history?year=2025&level=1&id=u_dup")
        self.assertEqual(amb_hist.status, 409)
        self.assertEqual(amb_hist.json()["error"], "ambiguous_unit_id")
        amb_post = self.post_change(
            alice, year=2025, level=1, unit_id="u_dup", expected_version=0,
            name="Duplicate", iso3="USA", geometry=_OMIT,
        )
        self.assertEqual(amb_post.status, 409)
        self.assertEqual(amb_post.json()["error"], "ambiguous_unit_id")
        self.assertEqual(self.get("/api/community/units?year=2025&level=1&q=Duplicate").json()["items"], [])

    def test_global_freeze_and_thaw(self):
        alice, _ = self.register("alice")
        uid = self.create_unit(alice, name="Before Freeze")
        conn = self.db()
        try:
            conn.execute("UPDATE meta SET value='1' WHERE key='frozen'")
            conn.commit()
        finally:
            conn.close()

        status = self.get("/api/community/status").json()
        self.assertIs(status["frozen"], True)
        unit = self.get_unit(2025, 1, uid)
        self.assertIs(unit["editable"], False)
        self.assertEqual(unit["editable_reason"], "service_frozen")

        blocked_create = self.post_change(alice, name="Blocked Create", geometry=POLY_B)
        self.assertEqual(blocked_create.status, 403)
        self.assertEqual(blocked_create.json()["error"], "service_frozen")
        blocked_update = self.post_change(
            alice, unit_id="u_usa_ca", expected_version=0, name="Blocked Update",
            iso3="USA", geometry=_OMIT,
        )
        self.assertEqual(blocked_update.status, 403)
        self.assertEqual(blocked_update.json()["error"], "service_frozen")

        # Reads, history, recent and auth still work while frozen.
        self.assertEqual(self.get_unit(2025, 1, uid)["version"], 1)
        self.assertEqual(len(self.history(2025, 1, uid)["items"]), 1)
        self.assertTrue(self.get("/api/community/recent").json()["items"])
        self.assertEqual(self.me(alice), {"username": "alice"})
        bob_cookie, _ = self.register("frozenbob")
        self.assertEqual(self.me(bob_cookie), {"username": "frozenbob"})

        # Explicit operator unfreeze.
        conn = self.db()
        try:
            conn.execute("UPDATE meta SET value='0' WHERE key='frozen'")
            conn.commit()
        finally:
            conn.close()
        self.assertIs(self.get("/api/community/status").json()["frozen"], False)
        allowed = self.post_change(alice, unit_id="u_usa_ca", expected_version=0, name="Allowed After Thaw", iso3="USA", geometry=_OMIT)
        self.assertEqual(allowed.status, 200, allowed.text)

        # Environment-level freeze also blocks writes and marks units read-only.
        os.environ["RDB_COMMUNITY_FREEZE"] = "1"
        try:
            self.assertIs(self.get("/api/community/status").json()["frozen"], True)
            self.assertEqual(self.get_unit(2025, 1, uid)["editable_reason"], "service_frozen")
            env_block = self.post_change(alice, name="Env Blocked", geometry=POLY_B)
            self.assertEqual(env_block.status, 403)
            self.assertEqual(env_block.json()["error"], "service_frozen")
        finally:
            os.environ.pop("RDB_COMMUNITY_FREEZE", None)
        self.assertEqual(self.post_change(alice, name="After Env Thaw", geometry=POLY_B).status, 200)


class InputBoundaryTests(BaseServerTest):
    def test_changes_fields_errors_and_unknown_fields(self):
        alice, _ = self.register("alice")
        no_auth = self.post_change(None)
        self.assertEqual(no_auth.status, 401)
        self.assertEqual(no_auth.json()["error"], "auth_required")
        bad_cookie = self.post_change("rdb_community_session=" + "a" * 43)
        self.assertEqual(bad_cookie.status, 401)

        # Missing/unknown fields.
        for field in ("year", "level", "unit_id", "expected_version", "name", "iso3", "source_url", "comment"):
            body = self.change_payload()
            body.pop(field, None)
            resp = self.post("/api/community/changes", body, cookie=alice)
            self.assertEqual(resp.status, 400, f"missing {field}")
            self.assertEqual(resp.json()["error"], "missing_field")
        extra = self.change_payload()
        extra["username"] = "mallory"
        resp = self.post("/api/community/changes", extra, cookie=alice)
        self.assertEqual(resp.status, 400)
        self.assertEqual(resp.json()["error"], "unknown_field")
        extra2 = self.change_payload()
        extra2["geom"] = POLY_B
        resp2 = self.post("/api/community/changes", extra2, cookie=alice)
        self.assertEqual(resp2.status, 400)
        self.assertEqual(resp2.json()["error"], "unknown_field")

        invalid_cases = [
            dict(year=1999, code="invalid_year"),
            dict(year="2025", code="invalid_year"),
            dict(year=True, code="invalid_year"),
            dict(year=2020, level=2, code="level_unavailable"),
            dict(year=2000, level=2, code="level_unavailable"),
            dict(level=3, code="invalid_level"),
            dict(level="1", code="invalid_level"),
            dict(level=False, code="invalid_level"),
            dict(iso3="isl", code="invalid_iso3"),
            dict(iso3="IS", code="invalid_iso3"),
            dict(iso3="ISLA", code="invalid_iso3"),
            dict(iso3="I1L", code="invalid_iso3"),
            dict(name="", code="invalid_name"),
            dict(name="   ", code="invalid_name"),
            dict(name="x" * 201, code="invalid_name"),
            dict(name="bad\nname", code="invalid_name"),
            dict(comment="", code="invalid_comment"),
            dict(comment="   ", code="invalid_comment"),
            dict(comment="x" * 2001, code="invalid_comment"),
            dict(comment="bad\x00comment", code="invalid_comment"),
            dict(source_url="", code="invalid_source_url"),
            dict(source_url="ftp://example.org/x", code="invalid_source_url"),
            dict(source_url="javascript:alert(1)", code="invalid_source_url"),
            dict(source_url="file:///etc/passwd", code="invalid_source_url"),
            dict(source_url="https://example.org/" + "a" * 2100, code="invalid_source_url"),
            dict(unit_id="bad id!", code="invalid_unit_id"),
            dict(unit_id=123, code="invalid_unit_id"),
            dict(expected_version=-1, code="invalid_expected_version"),
            dict(expected_version=True, code="invalid_expected_version"),
            dict(expected_version="0", code="invalid_expected_version"),
            dict(geometry=None, code="invalid_geometry"),
            dict(geometry=_OMIT, code="geometry_required"),
        ]
        for overrides in invalid_cases:
            expected = overrides.pop("code")
            resp = self.post_change(alice, **overrides)
            self.assertEqual(resp.status, 400, f"{overrides} -> {resp.status} {resp.text}")
            self.assertEqual(resp.json()["error"], expected, f"{overrides} -> {resp.text}")

        # Geometry structure / range / validity errors.
        bad_geoms = [
            "not-an-object",
            [],
            {"type": "Point", "coordinates": [1, 2]},
            {"type": "LineString", "coordinates": [[0, 0], [1, 1]]},
            {"type": "Feature", "properties": {}, "geometry": POLY_A},
            {"type": "FeatureCollection", "features": []},
            {"type": "Polygon"},
            {"type": "Polygon", "coordinates": []},
            {"type": "Polygon", "coordinates": [[]]},
            {"type": "Polygon", "coordinates": [[[0, 0], [1, 0], [1, 1]]]},
            {"type": "Polygon", "coordinates": [[[0, 0], [1, 0], [1, 1], [0, 1]]]},
            {"type": "Polygon", "coordinates": [[[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 0, 0]]]},
            {"type": "Polygon", "coordinates": [[[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 0, 1]]]},
            {"type": "Polygon", "coordinates": [[["0", "0"], [1, 0], [1, 1], ["0", "0"]]]},
            {"type": "Polygon", "coordinates": [[[True, 0], [1, 0], [1, 1], [True, 0]]]},
            {"type": "Polygon", "coordinates": [[[180.1, 0], [1, 0], [1, 1], [180.1, 0]]]},
            {"type": "Polygon", "coordinates": [[[0, -90.1], [1, 0], [1, 1], [0, -90.1]]]},
            # bow-tie self-intersection
            {"type": "Polygon", "coordinates": [[[0, 0], [1, 1], [1, 0], [0, 1], [0, 0]]]},
            # zero area
            {"type": "Polygon", "coordinates": [[[0, 0], [1, 1], [2, 2], [0, 0]]]},
            # hole outside shell
            {"type": "Polygon", "coordinates": [
                [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]],
                [[5, 5], [6, 5], [6, 6], [5, 6], [5, 5]],
            ]},
            {"type": "MultiPolygon", "coordinates": []},
            {"type": "MultiPolygon", "coordinates": [[[[0, 0], [1, 1], [1, 0], [0, 1], [0, 0]]]]},
            # overlapping MultiPolygon parts are invalid
            {"type": "MultiPolygon", "coordinates": [
                [[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]],
                [[[1, 1], [3, 1], [3, 3], [1, 3], [1, 1]]],
            ]},
        ]
        for geom in bad_geoms:
            resp = self.post_change(alice, geometry=geom)
            self.assertEqual(resp.status, 400, f"geometry {geom!r} -> {resp.status} {resp.text}")
            self.assertIn(resp.json()["error"], ("invalid_geometry", "geometry_too_large"), resp.text)

        # Too many polygons: rejected before Shapely construction.
        many = {"type": "MultiPolygon", "coordinates": []}
        for i in range(srv.MAX_POLYGONS + 1):
            x = (i % 1000) * 0.1
            y = (i // 1000) * 0.1
            many["coordinates"].append([[[x, y], [x + 0.05, y], [x + 0.05, y + 0.05], [x, y + 0.05], [x, y]]])
        too_many = self.post_change(alice, geometry=many)
        self.assertEqual(too_many.status, 400)
        self.assertEqual(too_many.json()["error"], "geometry_too_large")

        # Too many coordinate positions (direct validator; avoids a multi-MB HTTP body).
        ring = [[i * 0.0001, 0.0] for i in range(srv.MAX_COORDINATES + 1)]
        ring.append(ring[0])
        with self.assertRaises(srv.ApiError) as cm:
            srv.validate_geometry({"type": "Polygon", "coordinates": [ring]})
        self.assertEqual(cm.exception.code, "geometry_too_large")

        # No write happened for any rejected request; only alice's user/session exists.
        conn = self.db()
        try:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM revisions").fetchone()[0], 0)
        finally:
            conn.close()

    def test_http_body_and_query_boundaries(self):
        alice, _ = self.register("alice")
        base_body = self.change_payload()

        wrong_ct = self.post("/api/community/changes", base_body, cookie=alice, content_type="text/plain")
        self.assertEqual(wrong_ct.status, 415)
        self.assertEqual(wrong_ct.json()["error"], "unsupported_media_type")
        missing_ct = self.post("/api/community/changes", base_body, cookie=alice, content_type=None)
        self.assertEqual(missing_ct.status, 415)

        malformed = self.post("/api/community/changes", raw_body=b'{"year":2025,', cookie=alice)
        self.assertEqual(malformed.status, 400)
        self.assertEqual(malformed.json()["error"], "invalid_json")
        array_body = self.post("/api/community/changes", raw_body=b"[1,2,3]", cookie=alice)
        self.assertEqual(array_body.status, 400)
        self.assertEqual(array_body.json()["error"], "invalid_json")
        empty_body = self.post("/api/community/changes", raw_body=b"", cookie=alice)
        self.assertEqual(empty_body.status, 400)
        dup_keys = self.post(
            "/api/community/changes",
            raw_body=b'{"year":2025,"year":2020,"level":1,"unit_id":null,"expected_version":0,"name":"x","iso3":"USA","source_url":"https://example.org","comment":"c","geometry":{"type":"Polygon","coordinates":[[[0,0],[1,0],[1,1],[0,1],[0,0]]]}}',
            cookie=alice,
        )
        self.assertEqual(dup_keys.status, 400)
        self.assertEqual(dup_keys.json()["error"], "invalid_json")
        nan_body = self.post(
            "/api/community/changes",
            raw_body=b'{"year":2025,"level":1,"unit_id":null,"expected_version":0,"name":"x","iso3":"USA","source_url":"https://example.org","comment":"c","geometry":{"type":"Polygon","coordinates":[[[NaN,0],[1,0],[1,1],[0,1],[NaN,0]]]}}',
            cookie=alice,
        )
        self.assertEqual(nan_body.status, 400)
        self.assertEqual(nan_body.json()["error"], "invalid_json")
        inf_body = self.post(
            "/api/community/changes",
            raw_body=b'{"year":Infinity}',
            cookie=alice,
        )
        self.assertEqual(inf_body.status, 400)
        self.assertEqual(inf_body.json()["error"], "invalid_json")
        bool_year_body = self.post(
            "/api/community/changes",
            raw_body=b'{"year":true,"level":1,"unit_id":null,"expected_version":0,"name":"x","iso3":"USA","source_url":"https://example.org","comment":"c","geometry":{"type":"Polygon","coordinates":[[[0,0],[1,0],[1,1],[0,1],[0,0]]]}}',
            cookie=alice,
        )
        self.assertEqual(bool_year_body.status, 400)
        self.assertEqual(bool_year_body.json()["error"], "invalid_year")

        # Missing Content-Length must be refused with 411 (raw socket avoids
        # http.client silently adding Content-Length for a bytes body).
        sock = socket.create_connection(("127.0.0.1", self.port), timeout=5)
        try:
            request = (
                "POST /api/community/register HTTP/1.1\r\n"
                f"Host: 127.0.0.1:{self.port}\r\n"
                f"Origin: http://127.0.0.1:{self.port}\r\n"
                "Content-Type: application/json\r\n"
                "Connection: close\r\n\r\n"
            ).encode("ascii")
            sock.sendall(request)
            sock.settimeout(5)
            data = b""
            while True:
                try:
                    chunk = sock.recv(4096)
                except socket.timeout:
                    break
                if not chunk:
                    break
                data += chunk
        finally:
            sock.close()
        self.assertIn(b"411", data.split(b"\r\n", 1)[0])
        self.assertIn(b"length_required", data)

        # Oversized Content-Length must be refused without reading a body.
        sock = socket.create_connection(("127.0.0.1", self.port), timeout=5)
        try:
            request = (
                "POST /api/community/register HTTP/1.1\r\n"
                f"Host: 127.0.0.1:{self.port}\r\n"
                f"Origin: http://127.0.0.1:{self.port}\r\n"
                "Content-Type: application/json\r\n"
                f"Content-Length: {srv.MAX_REQUEST_BYTES + 1}\r\n"
                "Connection: close\r\n\r\n"
            ).encode("ascii")
            sock.sendall(request)
            sock.settimeout(5)
            data = b""
            while True:
                try:
                    chunk = sock.recv(4096)
                except socket.timeout:
                    break
                if not chunk:
                    break
                data += chunk
        finally:
            sock.close()
        self.assertIn(b"413", data.split(b"\r\n", 1)[0])
        self.assertIn(b"payload_too_large", data)

        # Oversized geometry bytes via many coordinates under request cap is hard to
        # keep cheap; validate_geometry enforces the byte cap directly.
        pad_ring = [[i * 0.0000001234567, 1.2345678901234] for i in range(299000)]
        pad_ring.append(pad_ring[0])
        big_geom = {"type": "Polygon", "coordinates": [pad_ring]}
        packed = json.dumps(big_geom, separators=(",", ":")).encode("utf-8")
        self.assertGreater(len(packed), srv.MAX_GEOMETRY_BYTES)
        self.assertLessEqual(len(pad_ring), srv.MAX_COORDINATES)
        with self.assertRaises(srv.ApiError) as cm:
            srv.validate_geometry(big_geom)
        self.assertEqual(cm.exception.code, "geometry_too_large")

        # Query boundaries.
        query_cases = [
            "/api/community/units",
            "/api/community/units?year=2025",
            "/api/community/units?level=1",
            "/api/community/units?year=1999&level=1",
            "/api/community/units?year=2020&level=2",
            "/api/community/units?year=2025&level=3",
            "/api/community/units?year=2025&level=1&limit=0",
            "/api/community/units?year=2025&level=1&limit=1001",
            "/api/community/units?year=2025&level=1&limit=abc",
            "/api/community/units?year=2025&level=1&q=" + "a" * (srv.MAX_Q_LEN + 1),
            "/api/community/units?year=2025&year=2020&level=1",
            "/api/community/unit?year=2025&level=1",
            "/api/community/unit?year=2025&level=1&id=bad%20id",
            "/api/community/unit?year=2025&level=1&id=u_usa_ca&version=-1",
            "/api/community/unit?year=2025&level=1&id=u_usa_ca&version=abc",
            "/api/community/unit?year=2025&level=1&id=u_usa_ca&version=1&version=2",
            "/api/community/history?year=2025&level=1",
            "/api/community/history?year=2025&level=2&id=u_gc_1&x=1",  # extra unknown params ignored; 2025 level2 OK
            "/api/community/recent?year=1999",
            "/api/community/recent?level=4",
            "/api/community/recent?limit=0",
            "/api/community/recent?limit=201",
            "/api/community/context?year=1999",
        ]
        for path in query_cases:
            resp = self.get(path)
            if path.endswith("id=u_gc_1&x=1"):
                self.assertEqual(resp.status, 200, path)
            else:
                self.assertEqual(resp.status, 400, f"{path} -> {resp.status} {resp.text}")
                self.assertIn("error", resp.json())

        self.assertEqual(self.get("/api/community/unit?year=2025&level=1&id=u_nope").status, 404)
        self.assertEqual(self.get("/api/community/history?year=2025&level=1&id=u_nope").status, 404)
        self.assertEqual(self.get("/api/community/unit?year=2025&level=1&id=u_usa_ca&version=99").status, 404)

        # Long URL boundary.
        long_path = "/index.html?" + "a" * 5000
        self.assertEqual(self.get(long_path).status, 414)

    def test_resource_budget_large_valid_geometry(self):
        alice, _ = self.register("alice")
        n = 20000
        ring = []
        for i in range(n):
            ang = 2 * math.pi * i / n
            ring.append([10 + 5 * math.cos(ang), 45 + 5 * math.sin(ang)])
        ring.append(ring[0])
        geom = {"type": "Polygon", "coordinates": [ring]}
        cpu0 = time.process_time()
        wall0 = time.time()
        resp = self.post("/api/community/changes", self.change_payload(geometry=geom), cookie=alice)
        cpu_delta = time.process_time() - cpu0
        wall_delta = time.time() - wall0
        self.assertEqual(resp.status, 200, resp.text)
        self.assertLess(cpu_delta, 5.0, f"large geometry validation CPU {cpu_delta:.3f}s exceeds 5s")
        self.assertLess(wall_delta, 10.0, f"large geometry validation wall time {wall_delta:.3f}s")
        rss = _rss_bytes()
        if rss is not None:
            self.assertLess(rss, 4 * 1024 ** 3, f"working set {rss} exceeds 4 GiB")


class AttributionAndPersistenceTests(BaseServerTest):
    def test_attribution_comes_from_session_not_request(self):
        alice, alice_cookie_token = self.register("alice")
        bob, _ = self.register("bob")

        # Forged headers must not change attribution.
        resp = self.post(
            "/api/community/changes", self.change_payload(name="Attribution Test"),
            cookie=alice, headers={"X-User": "mallory", "X-Username": "mallory", "X-Forwarded-User": "mallory"},
        )
        self.assertEqual(resp.status, 200, resp.text)
        uid = resp.json()["unit_id"]
        unit = self.get_unit(2025, 1, uid)
        self.assertEqual(unit["username"], "alice")
        hist = self.history(2025, 1, uid)["items"]
        self.assertEqual([h["username"] for h in hist], ["alice"])

        # Body username field is rejected, never silently ignored.
        rejected = self.post_change(bob, unit_id=uid, expected_version=1, username="alice", geometry=_OMIT)
        self.assertEqual(rejected.status, 400)
        self.assertEqual(rejected.json()["error"], "unknown_field")
        self.assertEqual(self.get_unit(2025, 1, uid)["version"], 1)

        upd = self.post(
            "/api/community/changes",
            self.change_payload(unit_id=uid, expected_version=1, name="Bob Rename", geometry=_OMIT),
            cookie=bob, headers={"X-User": "alice"},
        )
        self.assertEqual(upd.status, 200, upd.text)
        hist2 = self.history(2025, 1, uid)["items"]
        self.assertEqual([h["username"] for h in hist2], ["bob", "alice"])
        self.assertEqual(self.get_unit(2025, 1, uid, version=1)["username"], "alice")
        self.assertEqual(self.get_unit(2025, 1, uid, version=2)["username"], "bob")
        self.assertEqual(self.me(alice), {"username": "alice"})
        self.assertEqual(self.me(bob), {"username": "bob"})

    def test_persistence_restart_immutability_and_data_root_unchanged(self):
        alice, alice_token = self.register("alice")
        bob, bob_token = self.register("bob")
        uid = self.create_unit(alice, name="Persistent Unit", geometry=POLY_A)
        upd = self.post_change(
            bob, unit_id=uid, expected_version=1, name="Persistent Unit v2",
            source_url="https://example.org/v2", comment="Second version", geometry=_OMIT,
        )
        self.assertEqual(upd.status, 200, upd.text)
        before_digest = tree_digest(self.data_root)

        # Inspect stored rows and immutability triggers.
        conn = self.db()
        try:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM revisions").fetchone()[0], 2)
            rev_rows = conn.execute(
                "SELECT * FROM revisions WHERE unit_id = ? ORDER BY version", (uid,)
            ).fetchall()
            self.assertEqual([r["version"] for r in rev_rows], [1, 2])
            self.assertEqual([r["username"] for r in rev_rows], ["alice", "bob"])
            self.assertEqual(rev_rows[0]["name"], "Persistent Unit")
            self.assertEqual(rev_rows[1]["name"], "Persistent Unit v2")
            self.assertIsNotNone(rev_rows[0]["geometry_json"])
            self.assertIsNone(rev_rows[1]["geometry_json"])
            for statement in (
                "UPDATE revisions SET name='hacked' WHERE id = ?",
                "DELETE FROM revisions WHERE id = ?",
            ):
                with self.assertRaises(sqlite3.Error):
                    conn.execute(statement, (rev_rows[0]["id"],))
            conn.rollback()
            users = conn.execute("SELECT username, password_hash FROM users ORDER BY username").fetchall()
            self.assertEqual([u["username"] for u in users], ["alice", "bob"])
            self.assertTrue(all(u["password_hash"].startswith("scrypt$") for u in users))
            sess = conn.execute("SELECT token_hash FROM sessions").fetchall()
            self.assertNotIn(alice_token, [s["token_hash"] for s in sess])
            self.assertIn(hashlib.sha256(alice_token.encode("ascii")).hexdigest(), [s["token_hash"] for s in sess])
        finally:
            conn.close()

        # Restart with the same DB and data root.
        self.restart_server()
        self.assertEqual(self.me(alice), {"username": "alice"})
        self.assertEqual(self.me(bob), {"username": "bob"})
        bob2 = self.login("bob")
        alice2 = self.login("alice")
        self.assertEqual(self.me(bob2), {"username": "bob"})
        self.assertEqual(self.me(alice2), {"username": "alice"})

        latest = self.get_unit(2025, 1, uid)
        self.assertEqual(latest["version"], 2)
        self.assertEqual(latest["username"], "bob")
        self.assertEqual(latest["feature"]["properties"]["name"], "Persistent Unit v2")
        self.assertEqual(latest["feature"]["geometry"], POLY_A)
        old = self.get_unit(2025, 1, uid, version=1)
        self.assertEqual(old["username"], "alice")
        self.assertEqual(old["feature"]["properties"]["name"], "Persistent Unit")
        self.assertEqual(old["feature"]["geometry"], POLY_A)
        hist = self.history(2025, 1, uid)["items"]
        self.assertEqual([(h["version"], h["username"]) for h in hist], [(2, "bob"), (1, "alice")])
        recent = self.get("/api/community/recent").json()["items"]
        self.assertEqual(recent[0]["unit_id"], uid)
        self.assertEqual(recent[0]["version"], 2)
        self.assertEqual(tree_digest(self.data_root), before_digest)

    def test_baseline_pin_in_meta_and_mismatch_refusal(self):
        alice, _ = self.register("alice")
        uid = self.create_unit(alice, name="Pinned Unit")
        conn = self.db()
        try:
            meta = {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM meta").fetchall()}
            self.assertEqual(meta.get("baseline_version"), "v1.1-test")
            files = json.loads(meta["baseline_file_hashes"])
            self.assertEqual(files["stats.json"], hashlib.sha256((self.data_root / "stats.json").read_bytes()).hexdigest())
            self.assertEqual(files["manifest.csv"], hashlib.sha256((self.data_root / "manifest.csv").read_bytes()).hexdigest())
            self.assertIsNone(files["index.json"])
        finally:
            conn.close()

        # Same release root restarts cleanly.
        self.restart_server()
        self.assertEqual(self.get_unit(2025, 1, uid)["version"], 1)

        # Different release fingerprint (same version string) must refuse.
        other_root = make_data_root(self.tmp_path / "other_release")
        (other_root / "stats.json").write_bytes(b'{"version":"v1.1-test","countries":244}\n')
        with self.assertRaises(RuntimeError) as cm:
            srv.Service(site_root=SITE_ROOT, data_root=other_root, db_path=self.db_path, baseline=FakeBaseline(other_root))
        msg = str(cm.exception).lower()
        self.assertIn("fingerprint mismatch", msg)
        self.assertIn("stats.json", msg)
        self.assertIn("refusing", msg)

        # Different baseline version string must refuse, naming both versions.
        class VersionMismatchBaseline(FakeBaseline):
            def availability(self):
                data = super().availability()
                data["version"] = "v1.2"
                return data

        with self.assertRaises(RuntimeError) as cm2:
            srv.Service(site_root=SITE_ROOT, data_root=self.data_root, db_path=self.db_path,
                        baseline=VersionMismatchBaseline(self.data_root))
        msg2 = str(cm2.exception)
        self.assertIn("Baseline release mismatch", msg2)
        self.assertIn("v1.1-test", msg2)
        self.assertIn("v1.2", msg2)

        # Existing pin and data remain intact after refused startups.
        self.assertEqual(self.get_unit(2025, 1, uid)["version"], 1)
        self.assertEqual(len(self.history(2025, 1, uid)["items"]), 1)

        # A database with revisions but missing pin metadata is refused too.
        self.server.stop()
        conn = self.db()
        try:
            conn.execute("DELETE FROM meta WHERE key IN ('baseline_version','baseline_file_hashes')")
            conn.commit()
        finally:
            conn.close()
        with self.assertRaises(RuntimeError) as cm3:
            srv.Service(site_root=SITE_ROOT, data_root=self.data_root, db_path=self.db_path,
                        baseline=FakeBaseline(self.data_root))
        self.assertIn("no baseline pin", str(cm3.exception).lower())


class StaticAndCliTests(BaseServerTest):
    def test_static_allowlist_privacy_and_path_traversal(self):
        root = self.get("/")
        self.assertEqual(root.status, 200)
        self.assertIn("text/html", root.headers["content-type"])
        self.assertGreater(len(root.body), 1000)
        self.assertEqual(self.get("/index.html").status, 200)
        self.assertEqual(self.get("/map").status, 200)
        self.assertEqual(self.get("/community.html").status, 200)
        self.assertEqual(self.get("/assets/css/style.css").status, 200)
        wasm = self.get("/assets/vendor/sqljs/sql-wasm.wasm")
        self.assertEqual(wasm.status, 200)
        self.assertIn("application/wasm", wasm.headers["content-type"])
        self.assertEqual(self.get("/docs/zh/faq.html").status, 200)
        self.assertEqual(self.get("/docs/faq.md").status, 200)
        self.assertEqual(self.get("/robots.txt").status, 200)
        self.assertEqual(self.get("/citation.bib").status, 200)
        for public_path in (
            "/README.md", "/DATA_RIGHTS.md",
            "/open-data/v1.1-country-packages.csv", "/open-data/v1.1-source-terms.csv",
            "/open-data/v1.1-release-members.csv",
            "/open-data/us-census/data/PRI/PRI_adm1_timeseries.parquet",
            "/docs/" + quote("制图标准与边界政策.md"),
        ):
            self.assertEqual(self.get(public_path).status, 200, public_path)

        # Exact public whitelist files behind dotted/extensionless names, the
        # vendored sql.js licence linked from THIRD_PARTY_NOTICES.md, and the
        # normal /about -> about.html fallback: GET/HEAD byte and length checks.
        for path, rel in (
            ("/LICENSE", "LICENSE"),
            ("/THIRD_PARTY_NOTICES.md", "THIRD_PARTY_NOTICES.md"),
            ("/assets/vendor/sqljs/LICENSE", "assets/vendor/sqljs/LICENSE"),
            ("/about", "about.html"),
        ):
            expected = (SITE_ROOT / rel).read_bytes()
            got = self.get(path)
            self.assertEqual(got.status, 200, path)
            self.assertEqual(got.body, expected, path)
            self.assertEqual(got.headers["content-length"], str(len(expected)), path)
            head = self.head(path)
            self.assertEqual(head.status, 200, path)
            self.assertEqual(head.body, b"", path)
            self.assertEqual(head.headers["content-length"], str(len(expected)), path)
            if rel.endswith("LICENSE"):
                self.assertIn("text/plain", got.headers["content-type"], path)
        notices = self.get("/THIRD_PARTY_NOTICES.md").body.decode("utf-8")
        self.assertIn("[assets/vendor/sqljs/LICENSE](assets/vendor/sqljs/LICENSE)", notices)

        self.assertEqual(self.get("/nonexistent-page.html").status, 404)
        self.assertEqual(self.get("/assets/js/does-not-exist.js").status, 404)

        private_paths = [
            "/STATUS.md", "/BLOCKERS.md", "/MANIFEST.csv", "/predeploy_gate.ps1",
            "/.gitignore", "/.git/config", "/.git/HEAD",
            "/community/server.py", "/community/test_server.py", "/community/README.md",
            "/scripts/preview_site.mjs", "/deploy/README.md",
            "/open-data/recompute_open_data.py", "/scripts/build_country_coverage.py",
            "/assets/js/map.js.bak", "/assets/js/pmtiles_notes.md",
            "/assets/vendor/sqljs/LICENSE.bak", "/assets/vendor/sqljs/NOTICE",
            "/assets/vendor/sqljs/README", "/docs/SITE_DIAGNOSIS.md",
            "/docs/FEEDBACK_SETUP.md", "/docs/cartographic_standard_frontend_notes.md",
            "/data/secret.txt", "/data/manifest.csv.bak",
        ]
        for path in private_paths:
            resp = self.get(path)
            self.assertEqual(resp.status, 404, f"{path} leaked with status {resp.status}")

        traversal = [
            "/assets/..%2fSTATUS.md",
            "/assets/%2e%2e/STATUS.md",
            "/data/web/%2e%2e/%2e%2e/manifest.csv",
            "/data/web/..%5c..%5cSTATUS.md",
            "/%2e%2e/STATUS.md",
            "/data/secret.txt%00.js",
        ]
        for path in traversal:
            resp = self.get(path)
            self.assertIn(resp.status, (400, 403, 404), f"{path} -> {resp.status}")
            self.assertNotIn(b"RDB_WORLD", resp.body[:200])

        public_data = self.data_root / "global" / "2025"
        public_data.mkdir(parents=True, exist_ok=True)
        (public_data / "gtamap_adm0_2025.geoparquet").write_bytes(b"PAR1" + bytes(16))
        (public_data / "not-a-release.txt").write_text("not public research data", encoding="utf-8")
        self.assertEqual(self.get("/data/global/2025/gtamap_adm0_2025.geoparquet").status, 200)
        self.assertEqual(self.get("/data/global/2025/not-a-release.txt").status, 404)
        self.assertEqual(self.get("/open-data/example/sample.parquet").status, 404)
        self.assertEqual(self.get("/data/web/global_adm0_2025.geojson").status, 200)

        # Same GET/HEAD contract for the Node read-only preview (skip only when
        # Node is not installed in the test environment).
        node = shutil.which("node")
        if node:
            preview = SITE_ROOT / "scripts" / "preview_site.mjs"
            with socket.socket() as probe_sock:
                probe_sock.bind(("127.0.0.1", 0))
                node_port = probe_sock.getsockname()[1]
            env = os.environ.copy()
            env["PORT"] = str(node_port)
            env["GTAMAP_DATA_ROOT"] = str(self.data_root)
            proc = subprocess.Popen(
                [node, str(preview)], cwd=str(SITE_ROOT), env=env,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
            try:
                deadline = time.time() + 10
                while True:
                    try:
                        if self.raw_call("GET", "/", port=node_port).status == 200:
                            break
                    except OSError:
                        pass
                    if time.time() > deadline:
                        self.fail("Node preview did not start")
                    time.sleep(0.05)
                for path, rel in (
                    ("/LICENSE", "LICENSE"),
                    ("/THIRD_PARTY_NOTICES.md", "THIRD_PARTY_NOTICES.md"),
                    ("/assets/vendor/sqljs/LICENSE", "assets/vendor/sqljs/LICENSE"),
                    ("/about", "about.html"),
                ):
                    expected = (SITE_ROOT / rel).read_bytes()
                    got = self.raw_call("GET", path, port=node_port)
                    self.assertEqual(got.status, 200, "node " + path)
                    self.assertEqual(got.body, expected, "node " + path)
                    self.assertEqual(got.headers["content-length"], str(len(expected)), "node " + path)
                    head = self.raw_call("HEAD", path, port=node_port)
                    self.assertEqual(head.status, 200, "node " + path)
                    self.assertEqual(head.body, b"", "node " + path)
                    self.assertEqual(head.headers["content-length"], str(len(expected)), "node " + path)
                    if rel.endswith("LICENSE"):
                        self.assertIn("text/plain", got.headers["content-type"], "node " + path)
                for path in (
                    "/community/server.py",
                    "/assets/vendor/sqljs/LICENSE.bak",
                    "/assets/vendor/sqljs/README",
                    "/data/secret.txt",
                    "/data/web/../../STATUS.md",
                    "/assets/../STATUS.md",
                ):
                    self.assertEqual(
                        self.raw_call("GET", path, port=node_port).status, 404,
                        "node " + path,
                    )

                # The single reviewed fzstd ESM module is public with JS MIME;
                # every other .mjs path stays rejected.
                mjs_rel = "assets/vendor/geo-parquet/fzstd-0.1.1/esm/index.mjs"
                mjs_expected = (SITE_ROOT / mjs_rel).read_bytes()
                got = self.raw_call("GET", "/" + mjs_rel, port=node_port)
                self.assertEqual(got.status, 200, "node " + mjs_rel)
                self.assertEqual(
                    got.headers["content-type"], "text/javascript; charset=utf-8",
                    "node " + mjs_rel,
                )
                self.assertEqual(got.body, mjs_expected, "node " + mjs_rel)
                head = self.raw_call("HEAD", "/" + mjs_rel, port=node_port)
                self.assertEqual(head.status, 200, "node head " + mjs_rel)
                self.assertEqual(head.body, b"", "node head " + mjs_rel)
                self.assertEqual(
                    head.headers["content-length"], str(len(mjs_expected)),
                    "node head " + mjs_rel,
                )
                for path in (
                    "/assets/vendor/geo-parquet/entry-1.0.0.mjs",
                    "/assets/vendor/geo-parquet/fzstd-0.1.1/esm/other.mjs",
                    "/assets/js/evil.mjs",
                    "/assets/vendor/geo-parquet/fzstd-0.1.1/esm/index.mjs.bak",
                ):
                    self.assertEqual(
                        self.raw_call("GET", path, port=node_port).status, 404,
                        "node " + path,
                    )

                # Node preview maps /data/* to the real data root layout and
                # implements the same single-range 206/416/HEAD contract.
                usa_expected = (self.data_root / "countries" / "USA.zip").read_bytes()
                got = self.raw_call("GET", "/data/countries/USA.zip", port=node_port)
                self.assertEqual(got.status, 200)
                self.assertEqual(got.body, usa_expected)
                self.assertEqual(got.headers["accept-ranges"], "bytes")
                pm_expected = (self.data_root / "pmtiles" / "map" / "sample.pmtiles").read_bytes()
                pm_size = len(pm_expected)
                pm_path = "/data/pmtiles/map/sample.pmtiles"
                head = self.raw_call("HEAD", pm_path, port=node_port)
                self.assertEqual(head.status, 200)
                self.assertEqual(head.body, b"")
                self.assertEqual(head.headers["content-length"], str(pm_size))
                self.assertEqual(head.headers["accept-ranges"], "bytes")
                for header, start, end in (
                    ("bytes=0-9", 0, 9),
                    ("bytes=100-199", 100, 199),
                    ("bytes=9900-", 9900, pm_size - 1),
                    ("bytes=-50", pm_size - 50, pm_size - 1),
                    ("bytes=9900-999999", 9900, pm_size - 1),
                ):
                    rng = self.raw_call("GET", pm_path, headers={"Range": header}, port=node_port)
                    self.assertEqual(rng.status, 206, f"node {header}")
                    self.assertEqual(rng.body, pm_expected[start:end + 1], f"node {header}")
                    self.assertEqual(
                        rng.headers["content-range"], f"bytes {start}-{end}/{pm_size}",
                        f"node {header}",
                    )
                    self.assertEqual(
                        rng.headers["content-length"], str(end - start + 1),
                        f"node {header}",
                    )
                    self.assertEqual(rng.headers["accept-ranges"], "bytes")
                head_range = self.raw_call(
                    "HEAD", pm_path, headers={"Range": "bytes=10-19"}, port=node_port
                )
                self.assertEqual(head_range.status, 206)
                self.assertEqual(head_range.body, b"")
                self.assertEqual(head_range.headers["content-range"], f"bytes 10-19/{pm_size}")
                self.assertEqual(head_range.headers["content-length"], "10")
                for header in (
                    f"bytes={pm_size}-", "bytes=5-3", "bytes=0-1,3-4", "bytes=abc",
                    "bytes=-0", "items=0-1", "bytes=-",
                ):
                    bad = self.raw_call("GET", pm_path, headers={"Range": header}, port=node_port)
                    self.assertEqual(bad.status, 416, f"node {header}")
                    self.assertEqual(bad.body, b"", f"node 416 body {header}")
                    self.assertEqual(
                        bad.headers.get("content-range"), f"bytes */{pm_size}",
                        f"node {header}",
                    )
                    self.assertEqual(bad.headers.get("accept-ranges"), "bytes", f"node {header}")
                self.assertEqual(
                    self.raw_call("POST", "/data/countries/USA.zip", data=b"x", port=node_port).status,
                    405,
                    "node preview rejects writes",
                )
                self.assertEqual(
                    self.raw_call("GET", "/data/countries/MISSING.zip", port=node_port).status,
                    404,
                )
            finally:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=5)

        post_static = self.post("/data/stats.json", {})
        self.assertEqual(post_static.status, 405)

    def test_node_preview_jpn_large_country_zip_offset(self):
        node = shutil.which("node")
        jpn = REAL_DATA_ROOT / "countries" / "JPN.zip"
        if not node or not jpn.is_file():
            self.skipTest("Node preview or real v1.1 country ZIPs are unavailable")
        size = jpn.stat().st_size
        offset = 5_000_000_000
        if size <= offset:
            self.skipTest("JPN.zip is too small for the >4 GiB offset check")
        preview = SITE_ROOT / "scripts" / "preview_site.mjs"
        with socket.socket() as probe_sock:
            probe_sock.bind(("127.0.0.1", 0))
            node_port = probe_sock.getsockname()[1]
        env = os.environ.copy()
        env["PORT"] = str(node_port)
        env["GTAMAP_DATA_ROOT"] = str(REAL_DATA_ROOT)
        proc = subprocess.Popen(
            [node, str(preview)], cwd=str(SITE_ROOT), env=env,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        try:
            deadline = time.time() + 10
            while True:
                try:
                    if self.raw_call("GET", "/", port=node_port).status == 200:
                        break
                except OSError:
                    pass
                if time.time() > deadline:
                    self.fail("Node preview did not start")
                time.sleep(0.05)
            path = "/data/countries/JPN.zip"
            head = self.raw_call("HEAD", path, port=node_port)
            self.assertEqual(head.status, 200)
            self.assertEqual(head.headers["content-length"], str(size))
            self.assertEqual(head.headers["accept-ranges"], "bytes")
            length = 4096
            with jpn.open("rb") as fh:
                fh.seek(offset)
                expected = fh.read(length)
            rng = self.raw_call(
                "GET", path,
                headers={"Range": f"bytes={offset}-{offset + length - 1}"},
                port=node_port,
            )
            self.assertEqual(rng.status, 206)
            self.assertEqual(rng.headers["content-range"], f"bytes {offset}-{offset + length - 1}/{size}")
            self.assertEqual(rng.headers["content-length"], str(length))
            self.assertEqual(rng.body, expected)
            with jpn.open("rb") as fh:
                fh.seek(size - 17)
                expected_tail = fh.read()
            tail = self.raw_call(
                "GET", path, headers={"Range": f"bytes={size - 17}-"}, port=node_port
            )
            self.assertEqual(tail.status, 206)
            self.assertEqual(tail.body, expected_tail)
            self.assertEqual(tail.headers["content-range"], f"bytes {size - 17}-{size - 1}/{size}")
            oversize = self.raw_call(
                "GET", path, headers={"Range": f"bytes={size}-"}, port=node_port
            )
            self.assertEqual(oversize.status, 416)
            self.assertEqual(oversize.body, b"")
            self.assertEqual(oversize.headers["content-range"], f"bytes */{size}")

            # A plain GET must stream instead of buffering a multi-GB ZIP:
            # first bytes arrive promptly and disconnecting leaves the server alive.
            with jpn.open("rb") as fh:
                expected_first = fh.read(1024)
            started = time.monotonic()
            conn = http.client.HTTPConnection("127.0.0.1", node_port, timeout=10)
            try:
                conn.request("GET", path)
                resp = conn.getresponse()
                self.assertEqual(resp.status, 200)
                self.assertEqual(resp.getheader("content-length"), str(size))
                first = resp.read(1024)
            finally:
                conn.close()
            self.assertEqual(first, expected_first)
            self.assertLess(time.monotonic() - started, 5.0)
            time.sleep(0.05)
            self.assertEqual(self.raw_call("HEAD", path, port=node_port).status, 200)
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=5)

    def test_node_preview_missing_data_root_and_mjs_whitelist(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("Node is unavailable")
        missing = self.tmp_path / "missing-data-root"
        self.assertFalse(missing.exists())
        preview = SITE_ROOT / "scripts" / "preview_site.mjs"
        with socket.socket() as probe_sock:
            probe_sock.bind(("127.0.0.1", 0))
            node_port = probe_sock.getsockname()[1]
        env = os.environ.copy()
        env["PORT"] = str(node_port)
        env["GTAMAP_DATA_ROOT"] = str(missing)
        proc = subprocess.Popen(
            [node, str(preview)], cwd=str(SITE_ROOT), env=env,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        try:
            deadline = time.time() + 10
            while True:
                try:
                    if self.raw_call("GET", "/", port=node_port).status == 200:
                        break
                except OSError:
                    pass
                if time.time() > deadline:
                    self.fail("Node preview did not start")
                time.sleep(0.05)
            mjs_rel = "assets/vendor/geo-parquet/fzstd-0.1.1/esm/index.mjs"
            expected = (SITE_ROOT / mjs_rel).read_bytes()
            got = self.raw_call("GET", "/" + mjs_rel, port=node_port)
            self.assertEqual(got.status, 200)
            self.assertEqual(got.headers["content-type"], "text/javascript; charset=utf-8")
            self.assertEqual(got.body, expected)
            self.assertEqual(self.raw_call("HEAD", "/" + mjs_rel, port=node_port).status, 200)
            for path in (
                "/assets/vendor/geo-parquet/entry-1.0.0.mjs",
                "/assets/vendor/geo-parquet/fzstd-0.1.1/esm/other.mjs",
                "/assets/vendor/geo-parquet/fzstd-0.1.1/esm/index.mjs.bak",
                "/assets/js/evil.mjs",
                "/preview.mjs",
            ):
                self.assertEqual(
                    self.raw_call("GET", path, port=node_port).status, 404, "node " + path
                )
                self.assertEqual(
                    self.raw_call("HEAD", path, port=node_port).status, 404, "node head " + path
                )
            # With a missing data root every /data request is 404: never fall
            # back to the checkout's data/ and never serve private files.
            self.assertTrue((SITE_ROOT / "data" / "stats.json").is_file())
            for path in (
                "/data/stats.json",
                "/data/countries/JPN.zip",
                "/data/countries/USA.zip",
                "/data/secret.txt",
                "/data/../STATUS.md",
                "/data/%2e%2e/STATUS.md",
                "/assets/..%2fSTATUS.md",
                "/scripts/preview_site.mjs",
                "/community/server.py",
            ):
                self.assertEqual(
                    self.raw_call("GET", path, port=node_port).status, 404, "node " + path
                )
            self.assertEqual(
                self.raw_call("POST", "/data/stats.json", data=b"x", port=node_port).status,
                405,
            )
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=5)

    def test_data_mapping_head_range_206_and_416(self):
        stats = self.get("/data/stats.json")
        self.assertEqual(stats.status, 200)
        self.assertEqual(stats.body, (self.data_root / "stats.json").read_bytes())
        self.assertEqual(self.get("/data/manifest.csv").status, 200)
        self.assertEqual(self.get("/data/countries/USA.zip").status, 200)
        geojson = self.get("/data/web/global_adm0_2025.geojson")
        self.assertEqual(geojson.status, 200)
        self.assertIn("application/geo+json", geojson.headers["content-type"])

        expected = (self.data_root / "pmtiles" / "map" / "sample.pmtiles").read_bytes()
        size = len(expected)
        path = "/data/pmtiles/map/sample.pmtiles"

        head = self.head(path)
        self.assertEqual(head.status, 200)
        self.assertEqual(head.body, b"")
        self.assertEqual(head.headers["content-length"], str(size))
        self.assertEqual(head.headers["accept-ranges"], "bytes")

        full = self.get(path)
        self.assertEqual(full.status, 200)
        self.assertEqual(full.body, expected)
        self.assertEqual(full.headers["accept-ranges"], "bytes")

        cases = [
            ("bytes=0-9", 0, 9),
            ("bytes=100-199", 100, 199),
            ("bytes=9900-", 9900, size - 1),
            ("bytes=-50", size - 50, size - 1),
            ("bytes=9900-999999", 9900, size - 1),
        ]
        for header, start, end in cases:
            resp = self.get(path, headers={"Range": header})
            self.assertEqual(resp.status, 206, f"{header}: {resp.status}")
            self.assertEqual(resp.body, expected[start:end + 1], header)
            self.assertEqual(resp.headers["content-range"], f"bytes {start}-{end}/{size}", header)
            self.assertEqual(resp.headers["content-length"], str(end - start + 1), header)
            self.assertEqual(resp.headers["accept-ranges"], "bytes")

        head_range = self.head(path, headers={"Range": "bytes=10-19"})
        self.assertEqual(head_range.status, 206)
        self.assertEqual(head_range.body, b"")
        self.assertEqual(head_range.headers["content-range"], f"bytes 10-19/{size}")
        self.assertEqual(head_range.headers["content-length"], "10")

        for header in (
            f"bytes={size}-", "bytes=5-3", "bytes=0-1,3-4", "bytes=abc", "bytes=-0",
            "items=0-1", "bytes=-", "bytes=0-1, 2-3",
        ):
            resp = self.get(path, headers={"Range": header})
            self.assertEqual(resp.status, 416, f"{header}: {resp.status}")
            self.assertEqual(resp.headers.get("content-range"), f"bytes */{size}", header)
            self.assertEqual(resp.body, b"", f"416 must not return the full body for {header}")
            self.assertEqual(resp.headers.get("accept-ranges"), "bytes")

        # A non-pmtiles static file also supports correct range semantics.
        idx = (SITE_ROOT / "index.html").read_bytes()
        r = self.get("/index.html", headers={"Range": "bytes=0-15"})
        self.assertEqual(r.status, 206)
        self.assertEqual(r.body, idx[:16])

    def test_default_db_path_outside_site_tree(self):
        path = srv.default_db_path(SITE_ROOT)
        self.assertFalse(srv._is_relative_to(path.resolve(), SITE_ROOT.resolve()))
        self.assertEqual(path.name, "community.sqlite3")

    def test_temp_cwd_default_db_outside_tree_and_not_downloadable(self):
        with tempfile.TemporaryDirectory(prefix="gtamap_portable_defaults_") as td:
            tmp = Path(td)
            site = tmp / "site"
            (site / "community").mkdir(parents=True)
            (site / "index.html").write_text("<!doctype html><title>portable</title>", encoding="utf-8")
            shutil.copy2(SERVER_PATH, site / "community" / "server.py")
            data_root = make_data_root(tmp / "data")
            cwd = tmp / "empty-cwd"
            cwd.mkdir()
            stub = tmp / "stub_baseline.py"
            stub.write_text(
                "class Baseline:\n"
                "    def __init__(self, data_root=None):\n"
                "        self.data_root = data_root\n"
                "    def availability(self):\n"
                "        return {'version':'v1.1-stub','generated':'2026-01-01','anchors':[2025],"
                "'geometry_quality':'preview','matrix':{'0':{'2025':{'available':True,'files':['web/global_adm0_2025.geojson'],'split_by_continent':False}},"
                "'1':{'2025':{'available':True,'files':[],'split_by_continent':False}},"
                "'2':{'2025':{'available':False,'files':[],'split_by_continent':False,'reason':'not_published'}}}}\n"
                "    def search(self, year, level, q, limit=50):\n"
                "        return []\n"
                "    def get(self, year, level, unit_id):\n"
                "        return None\n"
                "    def context(self, year):\n"
                "        return {'type':'FeatureCollection','features':[]}\n",
                encoding="utf-8",
            )
            log_path = tmp / "default.log"
            env = os.environ.copy()
            for key in ENV_KEYS:
                env.pop(key, None)
            env["RDB_COMMUNITY_QUIET"] = "1"
            env["RDB_COMMUNITY_BASELINE_FILE"] = str(stub)
            log_f = open(log_path, "w", encoding="utf-8")
            proc = subprocess.Popen(
                [
                    sys.executable, "-I", str(site / "community" / "server.py"),
                    "--host", "127.0.0.1", "--port", "0",
                    "--data-root", str(data_root),
                ],
                stdout=subprocess.DEVNULL, stderr=log_f, cwd=str(cwd), env=env,
            )
            port = None
            try:
                deadline = time.time() + 12
                while time.time() < deadline:
                    log_f.flush()
                    text = log_path.read_text(encoding="utf-8", errors="replace")
                    match = re.search(r"listening on http://127\.0\.0\.1:(\d+)", text)
                    if match:
                        port = int(match.group(1))
                        break
                    if proc.poll() is not None:
                        break
                    time.sleep(0.05)
                log_f.flush()
                log_text = log_path.read_text(encoding="utf-8", errors="replace")
                self.assertIsNotNone(port, "server did not report a listening port:\n" + log_text)
                expected_db = (tmp / "site_community" / "community.sqlite3").resolve()
                db_match = re.search(r"^database: (.+)$", log_text, re.MULTILINE)
                self.assertIsNotNone(db_match, log_text)
                self.assertEqual(Path(db_match.group(1).strip()).resolve(), expected_db)
                self.assertFalse(srv._is_relative_to(expected_db, site.resolve()))
                self.assertTrue(expected_db.is_file(), "default database was not created")
                self.assertEqual(list(cwd.iterdir()), [], "default run wrote into the caller cwd")

                # Create a real local account over HTTP, then confirm no DB/WAL
                # can be downloaded through the statically served site.
                origin = f"http://127.0.0.1:{port}"
                reg = self.raw_call(
                    "POST", "/api/community/register",
                    json.dumps({"username": "portable_user", "password": self.PASSWORD}).encode("utf-8"),
                    {"Content-Type": "application/json", "Origin": origin},
                    port=port,
                )
                self.assertEqual(reg.status, 200, reg.text)
                self.assertEqual(self.raw_call("GET", "/index.html", None, {}, port=port).status, 200)
                sqlite_magic = b"SQLite format 3\x00"
                for path in (
                    "/community.sqlite3",
                    "/../site_community/community.sqlite3",
                    "/data/../site_community/community.sqlite3",
                    "/data/..%2fsite_community%2fcommunity.sqlite3",
                    "/data/../site_community/community.sqlite3-wal",
                    "/data/../site_community/community.sqlite3-shm",
                    "/data/../community/server.py",
                ):
                    resp = self.raw_call("HEAD" if path.endswith("sqlite3") else "GET", path, None, {}, port=port)
                    self.assertNotEqual(resp.status, 200, f"{path} unexpectedly served")
                    self.assertFalse(resp.body.startswith(sqlite_magic), f"{path} leaked SQLite bytes")
                leaked = [
                    p.relative_to(site).as_posix() for p in site.rglob("*")
                    if p.is_file() and (".sqlite3" in p.name.lower() or p.name.endswith(("-wal", "-shm")) or p.suffix == ".py")
                ]
                self.assertEqual(leaked, ["community/server.py"])
            finally:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except Exception:
                    proc.kill()
                    proc.wait(timeout=5)
                log_f.close()

    def test_metadata_only_release_degraded_start_create_history_and_pin(self):
        with tempfile.TemporaryDirectory(prefix="gtamap_metadata_only_") as td:
            tmp = Path(td)
            data_root = tmp / "data"
            data_root.mkdir()
            for name in srv.BASELINE_PIN_FILES:
                source = SITE_ROOT / "data" / name
                self.assertTrue(source.is_file(), f"clean checkout metadata missing: {name}")
                shutil.copy2(source, data_root / name)
            self.start_server(
                fake=False, data_root=data_root,
                db_path=tmp / "degraded" / "community.sqlite3", baseline=None,
            )

            status = self.get("/api/community/status")
            self.assertEqual(status.status, 200, status.text)
            data = status.json()
            self.assertIs(data["available"], False)
            self.assertIs(data["baseline_available"], False)
            self.assertEqual(data["version"], "v1.1")
            self.assertEqual(data["years"], [2000, 2010, 2020, 2025])
            self.assertEqual(data["levels"], [0, 1, 2])
            self.assertIs(data["matrix"]["0"]["2025"]["available"], False)
            self.assertIn("web layers are unavailable", data["unavailable_reason"])
            self.assertNotIn(str(tmp), status.text)
            self.assertNotIn("data_root", data)

            ctx = self.get("/api/community/context?year=2025")
            self.assertEqual(ctx.status, 503)
            self.assertEqual(ctx.json()["error"], "baseline_unavailable")
            self.assertIn("web layers are unavailable", ctx.json()["message"])

            alice, _ = self.register("degraded_user")
            uid = self.create_unit(
                alice, year=2025, level=0, name="Standalone demo", iso3="FRA",
                source_url="https://example.org/standalone", comment="Create in metadata-only mode",
                geometry=POLY_A,
            )
            unit = self.get_unit(2025, 0, uid)
            self.assertEqual(unit["version"], 1)
            self.assertEqual(unit["geometry_quality"], "community")
            self.assertEqual(unit["feature"]["geometry"], POLY_A)
            hist = self.history(2025, 0, uid)
            self.assertEqual(len(hist["items"]), 1)
            self.assertEqual(hist["items"][0]["action"], "create")

            # Metadata-only update of the community-created unit and history both work.
            updated = self.post_change(
                alice, year=2025, level=0, unit_id=uid, expected_version=1,
                name="Standalone demo updated", iso3="FRA", geometry=_OMIT,
            )
            self.assertEqual(updated.status, 200, updated.text)
            self.assertEqual(updated.json()["version"], 2)
            unit2 = self.get_unit(2025, 0, uid)
            self.assertEqual(unit2["feature"]["properties"]["name"], "Standalone demo updated")
            self.assertEqual(unit2["feature"]["geometry"], POLY_A)
            self.assertEqual(len(self.history(2025, 0, uid)["items"]), 2)

            # Missing baseline is reported honestly; nothing is fabricated or downgraded.
            missing_read = self.get_unit(2025, 0, "u_missing_baseline", expect=503)
            self.assertEqual(missing_read.json()["error"], "baseline_unavailable")
            missing_write = self.post_change(
                alice, year=2025, level=0, unit_id="u_missing_baseline",
                expected_version=0, geometry=POLY_A,
            )
            self.assertEqual(missing_write.status, 503)
            self.assertEqual(missing_write.json()["error"], "baseline_unavailable")

            # A wrong release version is never accepted as metadata-only degraded mode.
            bad_root = tmp / "bad_version"
            shutil.copytree(data_root, bad_root)
            (bad_root / "stats.json").write_text('{"version":"v1.0"}', encoding="utf-8")
            with self.assertRaises(Exception) as bad_exc:
                srv.Service(site_root=SITE_ROOT, data_root=bad_root, db_path=tmp / "bad.sqlite3")
            self.assertIn("v1.0", str(bad_exc.exception))

            # Existing pin still blocks a changed release identity in degraded mode.
            changed_root = tmp / "changed_metadata"
            shutil.copytree(data_root, changed_root)
            with (changed_root / "manifest.csv").open("ab") as fh:
                fh.write(b"\n")
            with self.assertRaises(RuntimeError) as pin_exc:
                srv.Service(
                    site_root=SITE_ROOT, data_root=changed_root,
                    db_path=self.server.service.db_path,
                )
            self.assertIn("fingerprint mismatch", str(pin_exc.exception).lower())

    def test_cli_isolated_mode_with_fake_baseline(self):
        with tempfile.TemporaryDirectory(prefix="rdb_community_cli_") as td:
            tmp = Path(td)
            data_root = make_data_root(tmp / "data")
            db_path = tmp / "db" / "cli.sqlite3"
            stub = tmp / "stub_baseline.py"
            stub.write_text(
                "class Baseline:\n"
                "    def __init__(self, data_root=None):\n"
                "        self.data_root = data_root\n"
                "    def availability(self):\n"
                "        return {'version':'v1.1-stub','generated':'2026-01-01','anchors':[2025],"
                "'geometry_quality':'preview','matrix':{'0':{'2025':{'available':True,'files':['web/global_adm0_2025.geojson'],'split_by_continent':False}},"
                "'1':{'2025':{'available':True,'files':[],'split_by_continent':False}},"
                "'2':{'2025':{'available':False,'files':[],'split_by_continent':False,'reason':'not_published'}}}}\n"
                "    def search(self, year, level, q, limit=50):\n"
                "        return []\n"
                "    def get(self, year, level, unit_id):\n"
                "        return None\n"
                "    def context(self, year):\n"
                "        return {'type':'FeatureCollection','features':[]}\n",
                encoding="utf-8",
            )
            log_path = tmp / "cli.log"
            log_f = open(log_path, "w", encoding="utf-8")
            env = os.environ.copy()
            for key in ENV_KEYS:
                env.pop(key, None)
            env["RDB_COMMUNITY_QUIET"] = "1"
            env["RDB_COMMUNITY_BASELINE_FILE"] = str(stub)
            proc = subprocess.Popen(
                [
                    sys.executable, "-I", str(SERVER_PATH),
                    "--host", "127.0.0.1", "--port", "0",
                    "--db", str(db_path), "--data-root", str(data_root),
                ],
                stdout=subprocess.DEVNULL, stderr=log_f, cwd=str(tmp), env=env,
            )
            port = None
            try:
                deadline = time.time() + 12
                while time.time() < deadline:
                    log_f.flush()
                    text = log_path.read_text(encoding="utf-8", errors="replace")
                    match = re.search(r"listening on http://127\.0\.0\.1:(\d+)", text)
                    if match:
                        port = int(match.group(1))
                        break
                    if proc.poll() is not None:
                        break
                    time.sleep(0.05)
                self.assertIsNotNone(port, "server did not report a listening port:\n" + log_path.read_text(encoding="utf-8", errors="replace"))
                status = self.raw_call("GET", "/api/community/status", None, {}, port=port)
                self.assertEqual(status.status, 200, status.text)
                data = status.json()
                self.assertEqual(data["view"], "CN_standard")
                self.assertEqual(data["years"], [2025])
                self.assertEqual(data["matrix"]["0"]["2025"]["available"], True)
                stats = self.raw_call("GET", "/data/stats.json", None, {}, port=port)
                self.assertEqual(stats.status, 200)
                self.assertEqual(stats.body, (data_root / "stats.json").read_bytes())
                private = self.raw_call("GET", "/STATUS.md", None, {}, port=port)
                self.assertEqual(private.status, 404)
                origin = f"http://127.0.0.1:{port}"
                reg = self.raw_call(
                    "POST", "/api/community/register",
                    json.dumps({"username": "cli_user", "password": self.PASSWORD}).encode("utf-8"),
                    {"Content-Type": "application/json", "Origin": origin},
                    port=port,
                )
                self.assertEqual(reg.status, 200, reg.text)
                self.assertEqual(reg.json(), {"username": "cli_user"})
            finally:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except Exception:
                    proc.kill()
                    proc.wait(timeout=5)
                log_f.close()
            # Cleanup the temporary CLI database directory explicitly.
            for _ in range(20):
                try:
                    import shutil
                    shutil.rmtree(tmp, ignore_errors=False)
                    break
                except PermissionError:
                    time.sleep(0.05)
        self.assertFalse(tmp.exists())


class RealBaselineSmokeTests(BaseServerTest):
    USE_REAL_BASELINE = True

    def test_real_release_status_baseline_reads_freeze_and_static(self):
        status = self.get("/api/community/status")
        self.assertEqual(status.status, 200, status.text)
        data = status.json()
        self.assertIs(data["available"], True)
        self.assertEqual(data["years"], [2000, 2010, 2020, 2025])
        self.assertEqual(data["levels"], [0, 1, 2])
        self.assertEqual(data["view"], "CN_standard")
        self.assertEqual(data["version"], "v1.1")
        self.assertEqual(data["geometry_quality"], "preview")
        self.assertIs(data["matrix"]["2"]["2020"]["available"], False)
        self.assertIs(data["matrix"]["2"]["2025"]["available"], True)
        raw = status.text
        self.assertNotIn("D:\\GTAmap", raw)
        self.assertNotIn("D:/GTAmap", raw)
        self.assertNotRegex(raw, r"[A-Za-z]:[\\/]")
        self.assertEqual(self.get("/api/community/units?year=2020&level=2").status, 400)

        context = self.get("/api/community/context?year=2025")
        self.assertEqual(context.status, 200, context.text[:300])
        ctx = context.json()
        self.assertEqual(ctx["type"], "FeatureCollection")
        self.assertGreater(len(ctx["features"]), 100)

        fra_list = self.get("/api/community/units?year=2025&level=0&q=FRA&limit=10").json()["items"]
        fra = next(it for it in fra_list if it["iso3"] == "FRA")
        self.assertEqual(fra["version"], 0)
        self.assertEqual(fra["origin"], "baseline")
        fra_unit = self.get_unit(2025, 0, fra["unit_id"])
        self.assertEqual(fra_unit["version"], 0)
        self.assertEqual(fra_unit["geometry_quality"], "preview")
        self.assertIn(fra_unit["feature"]["geometry"]["type"], ("Polygon", "MultiPolygon"))
        self.assertEqual(fra_unit["feature"]["properties"]["name"], "France")
        self.assertIs(fra_unit["editable"], True)

        alice, _ = self.register("realuser")

        # Real baseline properties are preserved for the baseline surface.
        base_props = fra_unit["feature"]["properties"]
        self.assertEqual(base_props["geometry_source"], "baseline")
        self.assertIn("area_km2", base_props)
        self.assertIn("conf_grade", base_props)
        self.assertIn("src_name", base_props)
        base_geom = fra_unit["feature"]["geometry"]
        base_area = base_props["area_km2"]
        base_src = base_props["src_name"]

        # Metadata-only edit keeps baseline geometry and its measurements.
        meta_upd = self.post_change(
            alice, year=2025, level=0, unit_id=fra["unit_id"], expected_version=0,
            name="France", iso3="FRA", source_url="https://example.org/fra-meta",
            comment="Metadata only edit on real baseline", geometry=_OMIT,
        )
        self.assertEqual(meta_upd.status, 200, meta_upd.text)
        self.assertEqual(meta_upd.json(), {"unit_id": fra["unit_id"], "version": 1})
        m1 = self.get_unit(2025, 0, fra["unit_id"])
        self.assertEqual(m1["feature"]["geometry"], base_geom)
        self.assertEqual(m1["geometry_quality"], "preview")
        mp1 = m1["feature"]["properties"]
        self.assertEqual(mp1["geometry_source"], "baseline")
        self.assertEqual(mp1["area_km2"], base_area)
        self.assertEqual(mp1["conf_grade"], base_props["conf_grade"])
        self.assertEqual(mp1["src_name"], base_src)
        self.assertEqual(mp1["source_url"], "https://example.org/fra-meta")

        # Replacing geometry strips old baseline measurement/endorsement fields.
        rep = self.post_change(
            alice, year=2025, level=0, unit_id=fra["unit_id"], expected_version=1,
            name="France", iso3="FRA", source_url="https://example.org/fra-shape",
            comment="Community shape replacement", geometry=POLY_A,
        )
        self.assertEqual(rep.status, 200, rep.text)
        m2 = self.get_unit(2025, 0, fra["unit_id"])
        self.assertEqual(m2["version"], 2)
        self.assertEqual(m2["geometry_quality"], "community")
        self.assertEqual(m2["geometry_source"], "community")
        mp2 = m2["feature"]["properties"]
        self.assertEqual(mp2["geometry_source"], "community")
        self.assertEqual(mp2["source_url"], "https://example.org/fra-shape")
        self.assertEqual(mp2["username"], "realuser")
        if "bbox" in fra_unit["feature"]:
            self.assertNotIn("bbox", m2["feature"])
            self.assertEqual(m1["feature"].get("bbox"), fra_unit["feature"].get("bbox"))
        for key in ("area_km2", "conf_grade", "src_name", "src_license", "political_view", "disputed"):
            self.assertNotIn(key, mp2)
        old0 = self.get_unit(2025, 0, fra["unit_id"], version=0)
        self.assertEqual(old0["feature"]["geometry"], base_geom)
        self.assertEqual(old0["feature"]["properties"]["area_km2"], base_area)
        self.assertEqual(old0["feature"]["properties"]["src_name"], base_src)
        old1 = self.get_unit(2025, 0, fra["unit_id"], version=1)
        self.assertEqual(old1["feature"]["geometry"], base_geom)
        self.assertEqual(old1["feature"]["properties"]["area_km2"], base_area)
        self.assertEqual(old1["feature"]["properties"]["source_url"], "https://example.org/fra-meta")

        chn_list = self.get("/api/community/units?year=2025&level=0&q=CHN&limit=10").json()["items"]
        chn = next(it for it in chn_list if it["iso3"] == "CHN")
        chn_unit = self.get_unit(2025, 0, chn["unit_id"])
        self.assertIs(chn_unit["editable"], False)
        self.assertEqual(chn_unit["editable_reason"], "frozen_jurisdiction")
        chn_post = self.post_change(
            alice, year=2025, level=0, unit_id=chn["unit_id"], expected_version=0,
            name="Nope", iso3="CHN", geometry=_OMIT,
        )
        self.assertEqual(chn_post.status, 403)
        self.assertEqual(chn_post.json()["error"], "frozen_jurisdiction")

        harju_list = self.get("/api/community/units?year=2025&level=1&q=Harju%20maakond&limit=10").json()["items"]
        harju = next(it for it in harju_list if it["iso3"] == "EST")
        harju_unit = self.get_unit(2025, 1, harju["unit_id"])
        self.assertEqual(harju_unit["feature"]["geometry"]["type"], "GeometryCollection")
        self.assertIs(harju_unit["editable"], False)
        self.assertEqual(harju_unit["editable_reason"], "protected_geometry")
        harju_post = self.post_change(
            alice, year=2025, level=1, unit_id=harju["unit_id"], expected_version=0,
            name="Try edit", iso3="EST", geometry=_OMIT,
        )
        self.assertEqual(harju_post.status, 403)
        self.assertEqual(harju_post.json()["error"], "protected_geometry")

        ambiguous = self.server.service.baseline.ambiguities(2025, 1)
        self.assertTrue(ambiguous)
        amb_id = ambiguous[0]["unit_id"]
        amb = self.get(f"/api/community/unit?year=2025&level=1&id={amb_id}")
        self.assertEqual(amb.status, 409)
        self.assertEqual(amb.json()["error"], "ambiguous_unit_id")

        # Real /data static mapping and multi-MB PMTiles range behavior.
        stats_path = REAL_DATA_ROOT / "stats.json"
        resp = self.get("/data/stats.json")
        self.assertEqual(resp.status, 200)
        self.assertEqual(resp.body, stats_path.read_bytes())
        pm = REAL_DATA_ROOT / "pmtiles" / "map" / "adm0_2025.pmtiles"
        size = pm.stat().st_size
        head = self.head("/data/pmtiles/map/adm0_2025.pmtiles")
        self.assertEqual(head.status, 200)
        self.assertEqual(head.body, b"")
        self.assertEqual(head.headers["content-length"], str(size))
        rng = self.get("/data/pmtiles/map/adm0_2025.pmtiles", headers={"Range": "bytes=0-99"})
        self.assertEqual(rng.status, 206)
        self.assertEqual(len(rng.body), 100)
        self.assertEqual(rng.body, pm.read_bytes()[:100])
        self.assertEqual(rng.headers["content-range"], f"bytes 0-99/{size}")
        multi = self.get("/data/pmtiles/map/adm0_2025.pmtiles", headers={"Range": "bytes=0-1,2-3"})
        self.assertEqual(multi.status, 416)
        self.assertEqual(multi.headers["content-range"], f"bytes */{size}")
        self.assertEqual(multi.body, b"")
        private_real = self.get("/data/../STATUS.md")
        self.assertIn(private_real.status, (400, 404))


if __name__ == "__main__":
    unittest.main(verbosity=2)
