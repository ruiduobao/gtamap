"""Targeted regression tests for the read-only release baseline adapter."""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import baseline


def _square(x: float, y: float, size: float) -> list[list[float]]:
    return [
        [x, y],
        [x + size, y],
        [x + size, y + size],
        [x, y + size],
        [x, y],
    ]


def _feature(
    unit_id: str,
    iso3: str,
    name: str,
    geometry: dict,
    **extra_props,
) -> dict:
    props = {
        "unit_id": unit_id,
        "iso3": iso3,
        "name": name,
        "conf_grade": "A",
        "political_view": "international_default",
        "disputed": False,
    }
    props.update(extra_props)
    return {"type": "Feature", "properties": props, "geometry": geometry}


def _write_geojson(path: Path, features: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {"type": "FeatureCollection", "features": features}
    path.write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )


def _write_stats(root: Path, stats: dict) -> None:
    root.mkdir(parents=True, exist_ok=True)
    (root / "stats.json").write_text(
        json.dumps(stats, ensure_ascii=False, indent=1), encoding="utf-8"
    )


def _run_concurrent(callables: list) -> list:
    """Start callables at a barrier and return results in order."""

    barrier = threading.Barrier(len(callables))
    results: list = [None] * len(callables)
    errors: list[tuple[int, BaseException]] = []

    def target(index: int, fn) -> None:
        try:
            barrier.wait(timeout=5)
            results[index] = fn()
        except BaseException as exc:  # pragma: no cover - surfaced below
            errors.append((index, exc))

    threads = [
        threading.Thread(target=target, args=(i, fn), daemon=True)
        for i, fn in enumerate(callables)
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=10)
        assert not thread.is_alive(), "concurrent worker did not finish"
    assert not errors, f"concurrent workers failed: {errors!r}"
    return results


def _real_v1_1_data_ready() -> bool:
    root = Path(
        os.environ.get("RDB_BASELINE_DATA_ROOT")
        or os.environ.get("GTAMAP_DATA_ROOT")
        or Path(__file__).resolve().parent.parent / "data"
    )
    stats_path, web = root / "stats.json", root / "web"
    if not stats_path.is_file() or not web.is_dir():
        return False
    try:
        stats = json.loads(stats_path.read_text(encoding="utf-8"))
    except Exception:
        return False
    if stats.get("version") != "v1.1":
        return False
    return all(
        not Path(str(item)).name.endswith(".geojson")
        or (web / Path(str(item)).name).is_file()
        for item in stats.get("map_files", [])
    )


requires_real_data = pytest.mark.skipif(
    not _real_v1_1_data_ready(),
    reason="complete public v1.1 web data is not present under data/",
)


@pytest.fixture()
def release_root(tmp_path: Path) -> Path:
    root = tmp_path / "fixture_v11"
    web = root / "web"

    alpha_geom = {
        "type": "MultiPolygon",
        "coordinates": [
            [_square(0, 0, 10), _square(2, 2, 4)],
            [_square(20, 20, 2)],
        ],
    }
    beta_geom = {"type": "Polygon", "coordinates": [_square(-10, -10, 3)]}
    gc_geom = {
        "type": "GeometryCollection",
        "geometries": [
            {"type": "Polygon", "coordinates": [_square(30, 30, 5)]},
            {"type": "MultiPolygon", "coordinates": [[[_square(40, 40, 5)]]]},
        ],
    }

    _write_geojson(
        web / "global_adm0_2000.geojson",
        [
            _feature(
                "u_a0_2000",
                "OLD",
                "Oldland",
                {"type": "Polygon", "coordinates": [_square(0, 0, 1)]},
            )
        ],
    )
    _write_geojson(
        web / "global_adm0_2025.geojson",
        [
            _feature(
                "u_a0_alpha",
                "FRL",
                "Fäkeländ 省",
                alpha_geom,
                area_km2=123.4,
                src_name='Braces {Fäke} "quoted"\tline',
            ),
            _feature("u_a0_beta", "BET", 'Bêta "Tab\tLand"', beta_geom),
        ],
    )
    _write_geojson(
        web / "global_adm1_2025.geojson",
        [
            _feature(
                "u_a1_dup",
                "DUP",
                "Dup Province",
                {"type": "Polygon", "coordinates": [_square(50, 50, 5)]},
                parent_unit_id="u_a0_alpha",
            ),
            _feature(
                "u_a1_dup",
                "DUP",
                "Dup Province",
                {"type": "Polygon", "coordinates": [_square(60, 60, 5)]},
                parent_unit_id="u_a0_alpha",
            ),
            _feature(
                "u_a1_gc",
                "GCL",
                "庄园省",
                gc_geom,
                parent_unit_id="u_a0_alpha",
            ),
            _feature(
                "u_a1_ok",
                "FRL",
                "Région Fäkeländ",
                {"type": "Polygon", "coordinates": [_square(70, 10, 5)]},
                parent_unit_id="u_a0_alpha",
            ),
        ],
    )
    _write_geojson(
        web / "global_adm2_2025_asia.geojson",
        [
            _feature(
                "u_a2_asia",
                "JPN",
                "東京都",
                {
                    "type": "MultiPolygon",
                    "coordinates": [
                        [_square(130, 30, 2)],
                        [_square(135, 35, 1)],
                    ],
                },
                parent_unit_id="u_a1_ok",
            )
        ],
    )
    _write_geojson(
        web / "global_adm2_2025_europe.geojson",
        [
            _feature(
                "u_a2_eu",
                "FRL",
                "Fäkeländ District",
                {"type": "Polygon", "coordinates": [_square(5, 45, 2)]},
                parent_unit_id="u_a1_ok",
            )
        ],
    )
    # Complete seven-shard ADM2 fixture; the other five shards are empty but
    # present so availability reports the layer as complete, not partial.
    for region in baseline.ADM2_SPLIT_PARTS:
        if region in ("asia", "europe"):
            continue
        _write_geojson(web / f"global_adm2_2025_{region}.geojson", [])
    _write_stats(
        root,
        {
            "version": "v1.1",
            "generated": "2026-09-30",
            "anchors": [2000, 2025],
            "map_files": [
                "global_adm0_2000.geojson",
                "global_adm0_2025.geojson",
                "global_adm1_2025.geojson",
            ]
            + [
                f"global_adm2_2025_{region}.geojson"
                for region in baseline.ADM2_SPLIT_PARTS
            ],
        },
    )
    return root


def test_fixture_root_and_availability_matrix(release_root: Path) -> None:
    adapter = baseline.Baseline(release_root)
    assert adapter.version == "v1.1"
    assert adapter.anchors == (2000, 2025)

    availability = adapter.availability()
    assert availability["version"] == "v1.1"
    assert availability["geometry_quality"] == "preview"
    matrix = availability["matrix"]

    assert matrix[0][2000]["available"] is True
    assert matrix[0][2025]["available"] is True
    assert matrix[1][2000]["available"] is False
    assert matrix[1][2025]["available"] is True
    assert matrix[2][2000]["available"] is False
    assert matrix[2][2025]["available"] is True
    assert matrix[2][2025]["complete"] is True
    assert matrix[2][2025]["partial"] is False
    assert matrix[2][2025]["missing_parts"] == []
    assert matrix[2][2025]["split_by_continent"] is True
    assert [p["region"] for p in matrix[2][2025]["parts"]] == list(
        baseline.ADM2_SPLIT_PARTS
    )
    assert all(p["present"] for p in matrix[2][2025]["parts"])
    assert len(matrix[2][2025]["files"]) == 7


def test_fixture_search_and_unicode_accent_matching(release_root: Path) -> None:
    adapter = baseline.Baseline(release_root)

    results = adapter.search(2025, 0, "fakeland", limit=10)
    names = [r["name"] for r in results]
    assert "Fäkeländ 省" in names
    assert all(r["version"] == 0 for r in results)
    assert all(r["geometry_quality"] == "preview" for r in results)

    # Chinese characters and native diacritics are preserved, not transliterated.
    assert adapter.search(2025, 0, "省", limit=10)[0]["name"] == "Fäkeländ 省"
    assert adapter.search(2025, 1, "庄园", limit=10)[0]["name"] == "庄园省"
    assert adapter.search(2025, 0, "FRL", limit=10)[0]["iso3"] == "FRL"
    assert adapter.search(2025, 0, "beta", limit=10)[0]["iso3"] == "BET"

    # Split ADM2 files are searched together.
    asia = adapter.search(2025, 2, "東京", limit=10)
    europe = adapter.search(2025, 2, "Fäkeländ", limit=10)
    assert [r["unit_id"] for r in asia] == ["u_a2_asia"]
    assert [r["unit_id"] for r in europe] == ["u_a2_eu"]

    # Limit and empty query semantics.
    assert len(adapter.search(2025, 0, "", limit=1)) == 1
    assert adapter.search(2025, 0, "", limit=0) == []
    assert adapter.search(2025, 0, "does-not-exist", limit=10) == []


def test_fixture_get_preserves_real_feature_and_geometry(release_root: Path) -> None:
    adapter = baseline.Baseline(release_root)

    feature = adapter.get(2025, 0, "u_a0_alpha")
    assert feature is not None
    assert feature["type"] == "Feature"
    props = feature["properties"]
    assert props["unit_id"] == "u_a0_alpha"
    assert props["name"] == "Fäkeländ 省"
    assert props["area_km2"] == 123.4
    assert props["geometry_quality"] == "preview"
    assert props["snapshot_year"] == 2025
    assert props["level"] == 0
    geometry = feature["geometry"]
    assert geometry["type"] == "MultiPolygon"
    assert len(geometry["coordinates"]) == 2
    # Multi-part and hole are kept verbatim in get().
    assert len(geometry["coordinates"][0]) == 2
    assert geometry["coordinates"][0][1] == _square(2, 2, 4)

    gc_feature = adapter.get(2025, 1, "u_a1_gc")
    assert gc_feature is not None
    assert gc_feature["properties"]["name"] == "庄园省"
    assert gc_feature["geometry"] == {
        "type": "GeometryCollection",
        "geometries": [
            {"type": "Polygon", "coordinates": [_square(30, 30, 5)]},
            {"type": "MultiPolygon", "coordinates": [[[_square(40, 40, 5)]]]},
        ],
    }

    escaped = adapter.get(2025, 0, "u_a0_beta")
    assert escaped is not None
    assert escaped["properties"]["name"] == 'Bêta "Tab\tLand"'

    assert adapter.get(2025, 0, "missing-id") is None


def test_fixture_duplicate_ids_not_silently_picked(release_root: Path) -> None:
    adapter = baseline.Baseline(release_root)

    assert adapter.search(2025, 1, "Dup", limit=10) == []
    with pytest.raises(baseline.AmbiguousUnitIdError) as exc_info:
        adapter.get(2025, 1, "u_a1_dup")
    err = exc_info.value
    assert isinstance(err, baseline.BaselineError)
    assert err.unit_id == "u_a1_dup"
    assert err.year == 2025
    assert err.level == 1
    assert err.count == 2

    ambiguities = adapter.ambiguities(2025, 1)
    assert len(ambiguities) == 1
    assert ambiguities[0]["unit_id"] == "u_a1_dup"
    assert ambiguities[0]["count"] == 2
    assert ambiguities[0]["files"] == ["web/global_adm1_2025.geojson"]


def test_fixture_context_is_loose_preview_with_multipart_and_holed(release_root: Path) -> None:
    adapter = baseline.Baseline(release_root)

    context = adapter.context(2025)
    assert context["type"] == "FeatureCollection"
    assert len(context["features"]) == 2
    by_id = {f["properties"]["unit_id"]: f for f in context["features"]}

    alpha = by_id["u_a0_alpha"]
    assert alpha["type"] == "Feature"
    props = alpha["properties"]
    assert set(props) >= {
        "unit_id",
        "name",
        "iso3",
        "level",
        "snapshot_year",
        "geometry_quality",
    }
    assert props["name"] == "Fäkeländ 省"
    assert props["iso3"] == "FRL"
    assert props["level"] == 0
    assert props["snapshot_year"] == 2025
    assert props["geometry_quality"] == "preview"
    assert alpha["geometry"]["type"] == "MultiPolygon"
    assert len(alpha["geometry"]["coordinates"]) == 2
    assert len(alpha["geometry"]["coordinates"][0]) == 2  # significant hole kept

    year_2000 = adapter.context(2000)
    assert [f["properties"]["unit_id"] for f in year_2000["features"]] == ["u_a0_2000"]


def test_fixture_unavailable_and_invalid_queries(release_root: Path) -> None:
    adapter = baseline.Baseline(release_root)

    with pytest.raises(baseline.UnavailableDataError) as exc_info:
        adapter.search(2000, 1, "x")
    assert exc_info.value.year == 2000
    assert exc_info.value.level == 1

    with pytest.raises(baseline.UnavailableDataError):
        adapter.get(2000, 2, "u_a2_eu")
    with pytest.raises(baseline.UnavailableDataError):
        adapter.context(1999)

    with pytest.raises(baseline.InvalidQueryError):
        adapter.search(2025, 9, "x")
    with pytest.raises(baseline.InvalidQueryError):
        adapter.search(2025, 0, "x", limit=-1)
    with pytest.raises(baseline.InvalidQueryError):
        adapter.search(2025, 0, 123)  # type: ignore[arg-type]
    with pytest.raises(baseline.InvalidQueryError):
        adapter.get(2025, 0, None)  # type: ignore[arg-type]


def test_fixture_braces_and_escaped_properties_roundtrip(release_root: Path) -> None:
    adapter = baseline.Baseline(release_root)
    raw = (release_root / "web" / "global_adm0_2025.geojson").read_text(encoding="utf-8")
    # Fixture really contains literal braces and JSON-escaped quote/tab.
    assert "{Fäke}" in raw
    assert '\\"quoted\\"' in raw
    assert "\\t" in raw

    feature = adapter.get(2025, 0, "u_a0_alpha")
    assert feature is not None
    assert feature["properties"]["src_name"] == 'Braces {Fäke} "quoted"\tline'
    assert feature["properties"]["name"] == "Fäkeländ 省"
    assert feature["properties"]["geometry_quality"] == "preview"
    assert adapter.search(2025, 0, "Fäke", limit=10)[0]["name"] == "Fäkeländ 省"


def test_fixture_concurrent_first_search_get_single_flight_and_isolation(
    release_root: Path,
) -> None:
    adapter = baseline.Baseline(release_root)
    original_build = adapter._build_index
    build_calls: list[tuple[int, int]] = []
    calls_lock = threading.Lock()

    def slow_build(year, level, files):
        with calls_lock:
            build_calls.append((year, level))
        time.sleep(0.05)
        return original_build(year, level, files)

    adapter._build_index = slow_build  # type: ignore[method-assign]
    search_results, gc_feature = _run_concurrent(
        [
            lambda: adapter.search(2025, 1, "", limit=100),
            lambda: adapter.get(2025, 1, "u_a1_gc"),
        ]
    )

    assert build_calls == [(2025, 1)]  # exactly one scan, no duplicate/partial
    assert {item["unit_id"] for item in search_results} == {"u_a1_gc", "u_a1_ok"}
    assert gc_feature is not None
    assert gc_feature["geometry"]["type"] == "GeometryCollection"
    assert gc_feature["properties"]["name"] == "庄园省"

    # Caller mutation of returned objects must not poison the cached index.
    search_results[0]["name"] = "MUTATED"
    search_results.append({"unit_id": "fake"})
    gc_feature["properties"]["name"] = "MUTATED"
    gc_feature["geometry"]["geometries"].clear()

    fresh = adapter.search(2025, 1, "", limit=100)
    assert {item["unit_id"]: item["name"] for item in fresh} == {
        "u_a1_gc": "庄园省",
        "u_a1_ok": "Région Fäkeländ",
    }
    fresh_gc = adapter.get(2025, 1, "u_a1_gc")
    assert fresh_gc is not None
    assert fresh_gc["properties"]["name"] == "庄园省"
    assert len(fresh_gc["geometry"]["geometries"]) == 2


def test_fixture_concurrent_first_context_single_build_and_cache_isolation(
    release_root: Path,
) -> None:
    adapter = baseline.Baseline(release_root)
    original_build = adapter._build_context
    build_calls: list[int] = []
    calls_lock = threading.Lock()

    def slow_build(year):
        with calls_lock:
            build_calls.append(year)
        time.sleep(0.05)
        return original_build(year)

    adapter._build_context = slow_build  # type: ignore[method-assign]
    first, second = _run_concurrent(
        [lambda: adapter.context(2025), lambda: adapter.context(2025)]
    )
    assert build_calls == [2025]
    assert len(first["features"]) == len(second["features"]) == 2

    # Mutate one response deeply; the other response and cached copy stay intact.
    first["features"][0]["properties"]["name"] = "MUTATED"
    first["features"][0]["geometry"]["coordinates"].clear()
    first["features"].append(
        {"type": "Feature", "properties": {"unit_id": "fake"}, "geometry": None}
    )
    second_by_id = {f["properties"]["unit_id"]: f for f in second["features"]}
    assert second_by_id["u_a0_alpha"]["properties"]["name"] == "Fäkeländ 省"
    assert len(second_by_id["u_a0_alpha"]["geometry"]["coordinates"]) == 2

    third = adapter.context(2025)
    assert len(third["features"]) == 2
    third_by_id = {f["properties"]["unit_id"]: f for f in third["features"]}
    assert third_by_id["u_a0_alpha"]["properties"]["name"] == "Fäkeländ 省"
    assert len(third_by_id["u_a0_alpha"]["geometry"]["coordinates"]) == 2

    # Availability cache is also returned as a defensive copy.
    availability = adapter.availability()
    availability["matrix"][2][2025]["available"] = False
    availability["matrix"][2][2025]["files"].clear()
    fresh_availability = adapter.availability()
    assert fresh_availability["matrix"][2][2025]["available"] is True
    assert len(fresh_availability["matrix"][2][2025]["files"]) == 7


def test_fixture_partial_adm2_missing_shard_is_marked_and_rejected(
    release_root: Path, tmp_path: Path
) -> None:
    partial = tmp_path / "partial_v11"
    shutil.copytree(release_root, partial)
    missing_shard = partial / "web" / "global_adm2_2025_europe.geojson"
    missing_shard.unlink()

    # Even though stats.json still declares the file, the adapter opens and
    # exposes a clear partial/missing-shard matrix cell instead of serving 6/7
    # shards as if ADM2 2025 were complete.
    adapter = baseline.Baseline(partial)
    availability = adapter.availability()
    cell = availability["matrix"][2][2025]
    assert cell["available"] is False
    assert cell["complete"] is False
    assert cell["partial"] is True
    assert cell["missing_parts"] == ["europe"]
    assert cell["missing_files"] == ["web/global_adm2_2025_europe.geojson"]
    assert "europe" in cell["reason"]
    assert cell["split_by_continent"] is True
    assert len(cell["files"]) == 6
    assert any(
        p["region"] == "europe" and p["present"] is False
        for p in cell["parts"]
    )
    assert availability["matrix"][0][2025]["available"] is True
    assert availability["matrix"][1][2025]["available"] is True

    with pytest.raises(baseline.UnavailableDataError) as exc_info:
        adapter.search(2025, 2, "")
    err = exc_info.value
    assert err.year == 2025 and err.level == 2
    assert err.missing_parts == ["europe"]
    assert "europe" in str(err)

    with pytest.raises(baseline.UnavailableDataError) as get_exc:
        adapter.get(2025, 2, "u_a2_asia")
    assert get_exc.value.missing_parts == ["europe"]
    assert "incomplete" in str(get_exc.value)

    # Without declared map_files the expected seven-part contract still detects
    # the missing shard from the directory contents.
    stats_path = partial / "stats.json"
    stats = json.loads(stats_path.read_text(encoding="utf-8"))
    stats.pop("map_files", None)
    stats_path.write_text(json.dumps(stats), encoding="utf-8")
    adapter_no_decl = baseline.Baseline(partial)
    cell_no_decl = adapter_no_decl.availability()["matrix"][2][2025]
    assert cell_no_decl["available"] is False
    assert cell_no_decl["partial"] is True
    assert cell_no_decl["missing_parts"] == ["europe"]


def test_fixture_adapter_is_read_only(release_root: Path) -> None:
    def snapshot(root: Path) -> dict[str, tuple[int, str]]:
        return {
            p.relative_to(root).as_posix(): (
                p.stat().st_size,
                hashlib.sha256(p.read_bytes()).hexdigest(),
            )
            for p in sorted(root.rglob("*"))
            if p.is_file()
        }

    before = snapshot(release_root)
    adapter = baseline.Baseline(release_root)
    adapter.availability()
    adapter.search(2025, 1, "")
    adapter.get(2025, 0, "u_a0_alpha")
    adapter.context(2025)
    adapter.ambiguities(2025, 1)
    assert snapshot(release_root) == before


def test_legacy_v10_root_rejected_explicitly(tmp_path: Path) -> None:
    legacy = tmp_path / "legacy_v10"
    (legacy / "web").mkdir(parents=True)
    _write_stats(
        legacy,
        {
            "countries": 232,
            "country_zips": 233,
            "timeseries_rows": 518916,
        },
    )
    with pytest.raises(baseline.OutdatedDataRootError) as exc_info:
        baseline.Baseline(legacy)
    assert isinstance(exc_info.value, baseline.DataRootError)
    assert exc_info.value.actual_version is None


def test_bad_roots_rejected(tmp_path: Path) -> None:
    missing = tmp_path / "missing_root"
    with pytest.raises(baseline.DataRootError):
        baseline.Baseline(missing)

    no_stats = tmp_path / "no_stats"
    (no_stats / "web").mkdir(parents=True)
    with pytest.raises(baseline.DataRootError):
        baseline.Baseline(no_stats)

    future = tmp_path / "future"
    _write_stats(future, {"version": "v2.0"})
    (future / "web").mkdir(parents=True)
    with pytest.raises(baseline.DataRootError):
        baseline.Baseline(future)

    incomplete = tmp_path / "incomplete"
    (incomplete / "web").mkdir(parents=True)
    _write_stats(
        incomplete,
        {
            "version": "v1.1",
            "anchors": [2025],
            "map_files": ["global_adm0_2000.geojson", "global_adm0_2025.geojson"],
        },
    )
    _write_geojson(
        incomplete / "web" / "global_adm0_2025.geojson",
        [
            _feature(
                "u_only",
                "ONL",
                "Only",
                {"type": "Polygon", "coordinates": [_square(0, 0, 1)]},
            )
        ],
    )
    with pytest.raises(baseline.DataRootError):
        baseline.Baseline(incomplete)


@requires_real_data
def test_real_default_root_and_four_anchor_matrix() -> None:
    adapter = baseline.Baseline()  # local default authoritative v1.1 root
    assert adapter.version == "v1.1"
    assert adapter.anchors == (2000, 2010, 2020, 2025)

    availability = adapter.availability()
    matrix = availability["matrix"]
    for year in (2000, 2010, 2020, 2025):
        assert matrix[0][year]["available"] is True
        assert matrix[1][year]["available"] is True
        assert adapter.search(year, 0, "France", limit=5)
    for year in (2000, 2010, 2020):
        assert matrix[2][year]["available"] is False
    assert matrix[2][2025]["available"] is True
    assert matrix[2][2025]["split_by_continent"] is True
    assert len(matrix[2][2025]["files"]) >= 6
    assert availability["geometry_quality"] == "preview"


def test_default_root_discovery_rejects_legacy_v10_fixture(tmp_path: Path) -> None:
    """No-argument normal entry: cwd/default-root discovery rejects a v1.0 tree.

    Unlike ``test_legacy_v10_root_rejected_explicitly`` (which passes an
    explicit path), this runs the copied baseline from a temporary site tree
    with cwd at its root and no data-root argument or environment override.
    """

    site = tmp_path
    (site / "community").mkdir(parents=True)
    shutil.copy2(Path(baseline.__file__), site / "community" / "baseline.py")
    legacy = site / "data"
    (legacy / "web").mkdir(parents=True)
    _write_stats(
        legacy,
        {
            "countries": 232,
            "country_zips": 233,
            "timeseries_rows": 518916,
        },
    )
    probe = (
        "import sys\n"
        f"sys.path.insert(0, {str(site / 'community')!r})\n"
        "import baseline\n"
        "try:\n"
        "    baseline.Baseline()\n"
        "except baseline.OutdatedDataRootError as exc:\n"
        "    assert isinstance(exc, baseline.DataRootError)\n"
        "    assert exc.actual_version is None\n"
        "    print(exc.path)\n"
        "except Exception as exc:\n"
        "    raise SystemExit('WRONG_ERROR ' + type(exc).__name__ + ': ' + str(exc))\n"
        "else:\n"
        "    raise SystemExit('NO_ERROR')\n"
    )
    env = os.environ.copy()
    for key in ("RDB_BASELINE_DATA_ROOT", "GTAMAP_DATA_ROOT"):
        env.pop(key, None)
    proc = subprocess.run(
        [sys.executable, "-I", "-c", probe],
        cwd=str(site),
        env=env,
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert proc.stdout.strip() == str(legacy.resolve())


@requires_real_data
def test_real_non_chn_entities_and_geometry_quality() -> None:
    adapter = baseline.Baseline()

    # France ADM0 (non-CHN entity 1)
    fra_results = adapter.search(2025, 0, "FRA", limit=10)
    fra = next(item for item in fra_results if item["iso3"] == "FRA")
    assert fra["version"] == 0
    assert fra["geometry_quality"] == "preview"
    fra_feature = adapter.get(2025, 0, fra["unit_id"])
    assert fra_feature is not None
    assert fra_feature["properties"]["name"] == "France"
    assert fra_feature["properties"]["iso3"] == "FRA"
    assert fra_feature["properties"]["geometry_quality"] == "preview"
    assert fra_feature["geometry"]["type"] in ("Polygon", "MultiPolygon")

    # Estonia ADM1 GeometryCollection source stays readable as-is (non-CHN entity 2)
    est_results = adapter.search(2025, 1, "Harju maakond", limit=10)
    assert est_results
    est = est_results[0]
    assert est["iso3"] == "EST"
    est_feature = adapter.get(2025, 1, est["unit_id"])
    assert est_feature is not None
    assert est_feature["properties"]["name"] == "Harju maakond"
    assert est_feature["geometry"]["type"] == "GeometryCollection"
    assert est_feature["geometry"]["geometries"]

    # French ADM1 with accents (non-CHN entity 3)
    idf_results = adapter.search(2025, 1, "Île-de-France", limit=10)
    assert idf_results and idf_results[0]["iso3"] == "FRA"
    idf_feature = adapter.get(2025, 1, idf_results[0]["unit_id"])
    assert idf_feature is not None
    assert idf_feature["properties"]["name"] == "Île-de-France"
    assert idf_feature["properties"]["level"] == 1

    # Brazil ADM2 across continent files (non-CHN entity 4)
    bra_results = adapter.search(2025, 2, "São Paulo", limit=10)
    sao = next(item for item in bra_results if item["name"] == "São Paulo" and item["iso3"] == "BRA")
    bra_feature = adapter.get(2025, 2, sao["unit_id"])
    assert bra_feature is not None
    assert bra_feature["properties"]["iso3"] == "BRA"
    assert bra_feature["properties"]["geometry_quality"] == "preview"
    assert bra_feature["geometry"]["type"] in ("Polygon", "MultiPolygon")


@requires_real_data
def test_real_duplicate_ids_are_excluded_and_raise_ambiguity() -> None:
    adapter = baseline.Baseline()
    ambiguous = adapter.ambiguities(2025, 1)
    assert ambiguous, "v1.1 ADM1 is expected to contain the historical duplicate id"
    item = ambiguous[0]
    assert item["count"] >= 2

    with pytest.raises(baseline.AmbiguousUnitIdError) as exc_info:
        adapter.get(2025, 1, item["unit_id"])
    assert exc_info.value.count == item["count"]

    results = adapter.search(2025, 1, item["name"], limit=200)
    assert all(r["unit_id"] != item["unit_id"] for r in results)


@requires_real_data
def test_real_escaped_properties_and_read_only() -> None:
    adapter = baseline.Baseline()
    tracked = [
        adapter.data_root / "stats.json",
        adapter.data_root / "web" / "global_adm1_2025.geojson",
        adapter.data_root / "web" / "global_adm2_2025_south_america.geojson",
    ]
    before = {
        str(p): (p.stat().st_size, p.stat().st_mtime_ns) for p in tracked
    }

    # Real GeoJSON has a JSON-escaped tab in Hà Nội's name (all ADM1 anchors).
    hanoi_results = adapter.search(2025, 1, "Hà Nội", limit=10)
    hanoi = next(item for item in hanoi_results if item["name"] == "Hà Nội\t")
    hanoi_feature = adapter.get(2025, 1, hanoi["unit_id"])
    assert hanoi_feature is not None
    assert hanoi_feature["properties"]["name"] == "Hà Nội\t"
    assert hanoi_feature["properties"]["geometry_quality"] == "preview"
    assert hanoi_feature["geometry"]["type"] in ("Polygon", "MultiPolygon")

    # Real GeoJSON has escaped double quotes in two ADM2 names.
    lagoon_results = adapter.search(2025, 2, "Lagoa Mirim", limit=10)
    lagoon = next(
        item for item in lagoon_results if item["name"] == 'Área Operacional "Lagoa Mirim"'
    )
    lagoon_feature = adapter.get(2025, 2, lagoon["unit_id"])
    assert lagoon_feature is not None
    assert lagoon_feature["properties"]["name"] == 'Área Operacional "Lagoa Mirim"'
    assert lagoon_feature["properties"]["geometry_quality"] == "preview"
    assert lagoon_feature["geometry"]["type"] == "MultiPolygon"

    # Missing id path returns None; duplicate path is already covered above.
    assert adapter.get(2025, 0, "u_missing_real_check") is None

    after = {
        str(p): (p.stat().st_size, p.stat().st_mtime_ns) for p in tracked
    }
    assert after == before


@requires_real_data
def test_real_concurrent_first_search_get_context_single_flight() -> None:
    adapter = baseline.Baseline()
    original_build_index = adapter._build_index
    original_build_context = adapter._build_context
    index_calls: list[tuple[int, int]] = []
    context_calls: list[int] = []
    calls_lock = threading.Lock()

    def slow_build_index(year, level, files):
        with calls_lock:
            index_calls.append((year, level))
        time.sleep(0.05)
        return original_build_index(year, level, files)

    def slow_build_context(year):
        with calls_lock:
            context_calls.append(year)
        time.sleep(0.05)
        return original_build_context(year)

    adapter._build_index = slow_build_index  # type: ignore[method-assign]
    adapter._build_context = slow_build_context  # type: ignore[method-assign]

    search_result, hanoi_feature = _run_concurrent(
        [
            lambda: adapter.search(2025, 1, "", limit=5),
            lambda: adapter.get(2025, 1, "u_cf15f8afbf75"),
        ]
    )
    assert index_calls.count((2025, 1)) == 1
    assert len(search_result) == 5
    assert hanoi_feature is not None
    assert hanoi_feature["properties"]["name"] == "Hà Nội\t"
    assert hanoi_feature["geometry"]["type"] in ("Polygon", "MultiPolygon")

    ctx_a, ctx_b = _run_concurrent(
        [lambda: adapter.context(2025), lambda: adapter.context(2025)]
    )
    assert context_calls.count(2025) == 1
    assert len(ctx_a["features"]) == 243
    assert len(ctx_b["features"]) == 243
    ctx_a["features"][0]["properties"]["name"] = "MUTATED"
    ctx_b_names = {f["properties"]["unit_id"]: f["properties"]["name"] for f in ctx_b["features"]}
    assert "MUTATED" not in ctx_b_names.values()
    ctx_c = adapter.context(2025)
    assert {f["properties"]["unit_id"]: f["properties"]["name"] for f in ctx_c["features"]} == ctx_b_names
    # All ADM1 loads are still preview quality; GeometryCollection source is
    # readable as-is and unchanged by the read-only adapter.
    est = adapter.search(2025, 1, "Harju maakond", limit=10)[0]
    est_feature = adapter.get(2025, 1, est["unit_id"])
    assert est_feature is not None
    assert est_feature["geometry"]["type"] == "GeometryCollection"
    assert est_feature["properties"]["geometry_quality"] == "preview"


@requires_real_data
def test_real_unavailable_combinations_and_default_context() -> None:
    adapter = baseline.Baseline()

    with pytest.raises(baseline.UnavailableDataError):
        adapter.search(2000, 2, "x")
    with pytest.raises(baseline.UnavailableDataError):
        adapter.get(2010, 2, "anything")
    with pytest.raises(baseline.UnavailableDataError):
        adapter.search(1999, 0, "x")
    with pytest.raises(baseline.InvalidQueryError):
        adapter.search(2025, 4, "x")

    context = adapter.context(2025)
    assert context["type"] == "FeatureCollection"
    assert len(context["features"]) == 243
    ids = set()
    multipart = 0
    holes = 0
    for feature in context["features"]:
        props = feature["properties"]
        assert set(props) >= {
            "unit_id",
            "name",
            "iso3",
            "level",
            "snapshot_year",
            "geometry_quality",
        }
        assert props["level"] == 0
        assert props["snapshot_year"] == 2025
        assert props["geometry_quality"] == "preview"
        ids.add(props["unit_id"])
        geom = feature["geometry"]
        if geom["type"] == "MultiPolygon":
            multipart += 1
            for poly in geom["coordinates"]:
                if len(poly) > 1:
                    holes += len(poly) - 1
        elif geom["type"] == "Polygon":
            if len(geom["coordinates"]) > 1:
                holes += len(geom["coordinates"]) - 1
    assert len(ids) == 243
    assert multipart > 0
    assert holes > 0  # significant holes survive loose context simplification

    serialized = json.dumps(context, ensure_ascii=False)
    assert len(serialized.encode("utf-8")) < 300_000
