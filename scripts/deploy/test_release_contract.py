#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Release contract checks: Pages config, OpenAPI license and Equal Earth admission."""
from __future__ import annotations

import contextlib
import csv
import hashlib
import io
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
SITE = HERE.parent.parent
PROD = "11111111-1111-4111-8111-111111111111"
PREV = "22222222-2222-4222-8222-222222222222"
CC_URL = "https://creativecommons.org/licenses/by/4.0/"

EE_H = 20037508.342789244
EE_CHUNK_SIZE = 1048576
EE_EMPTY_SHA = hashlib.sha256(b"").hexdigest()
EE_ANCHOR_YEARS = (2000, 2010, 2020, 2025)
EE_CONTINENTS = (
    "africa",
    "asia",
    "europe",
    "north_america",
    "south_america",
    "oceania",
    "other",
)

_VERIFY_MODULE = None


def _verify_module():
    global _VERIFY_MODULE
    if _VERIFY_MODULE is None:
        import importlib.util

        spec = importlib.util.spec_from_file_location(
            "verify_release_under_test", HERE / "verify_release.py"
        )
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        _VERIFY_MODULE = mod
    return _VERIFY_MODULE


def existing_config(placement_root, placement_preview):
    return {
        "name": "gtamap-test",
        "pages_build_output_dir": "./dist",
        "compatibility_date": "2026-09-27",
        "placement": placement_root,
        "d1_databases": [
            {
                "binding": "COMMUNITY_DB",
                "database_name": "gtamap-prod",
                "database_id": PROD,
                "migrations_dir": "cloudflare/community/migrations",
            }
        ],
        "env": {
            "preview": {
                "placement": placement_preview,
                "d1_databases": [
                    {
                        "binding": "COMMUNITY_DB",
                        "database_name": "gtamap-preview",
                        "database_id": PREV,
                        "migrations_dir": "cloudflare/community/migrations",
                    }
                ],
            }
        },
    }


def run_config(existing: dict, work: Path) -> tuple[int, str, Path]:
    cfg = work / "existing.json"
    out = work / "wrangler.json"
    cfg.write_text(json.dumps(existing, indent=2) + "\n", encoding="utf-8")
    cmd = [
        sys.executable, "-I", "-B", str(HERE / "pages_config.py"),
        "--template", str(HERE / "wrangler.pages.template.json"),
        "--output", str(out),
        "--project-name", "gtamap-test",
        "--existing-config", str(cfg),
        "--production-d1-id", PROD,
        "--production-d1-name", "gtamap-prod",
        "--preview-d1-id", PREV,
        "--preview-d1-name", "gtamap-preview",
    ]
    proc = subprocess.run(cmd, cwd=work, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60)
    return proc.returncode, (proc.stdout or "") + (proc.stderr or ""), out


class PagesConfigCompatibilityTests(unittest.TestCase):
    def test_empty_placement_removed_and_bindings_preserved(self):
        with tempfile.TemporaryDirectory() as td:
            rc, log, out = run_config(existing_config({}, {}), Path(td))
            self.assertEqual(rc, 0, log)
            cfg = json.loads(out.read_text(encoding="utf-8"))
            self.assertNotIn("placement", cfg)
            self.assertNotIn("placement", cfg.get("env", {}).get("preview", {}))
            self.assertEqual(cfg["d1_databases"][0]["database_id"], PROD)
            self.assertEqual(cfg["env"]["preview"]["d1_databases"][0]["database_id"], PREV)
            self.assertNotEqual(PROD.lower(), PREV.lower())
            self.assertEqual(cfg["compatibility_date"], "2026-09-27")

    def test_nonempty_placement_preserved(self):
        with tempfile.TemporaryDirectory() as td:
            rc, log, out = run_config(existing_config({"mode": "smart"}, {"mode": "smart"}), Path(td))
            self.assertEqual(rc, 0, log)
            cfg = json.loads(out.read_text(encoding="utf-8"))
            self.assertEqual(cfg.get("placement"), {"mode": "smart"})
            self.assertEqual(cfg["env"]["preview"].get("placement"), {"mode": "smart"})


class OpenApiLicenseTests(unittest.TestCase):
    def test_info_license_is_machine_readable_cc_by_4(self):
        doc = json.loads((SITE / "openapi.json").read_text(encoding="utf-8-sig"))
        self.assertTrue(str(doc.get("openapi", "")).startswith("3."))
        lic = doc.get("info", {}).get("license")
        self.assertIsInstance(lic, dict)
        self.assertEqual(lic.get("name"), "CC BY 4.0")
        self.assertEqual(lic.get("url"), CC_URL)
        self.assertTrue(doc.get("paths"))
        self.assertTrue(doc.get("components"))


class AuthRouteContractTests(unittest.TestCase):
    """Exact login callback allowlist, router closure and CORS isolation."""

    COMMUNITY_HANDLER = "functions/api/community/[[path]].js"
    AUTH_HANDLER = "functions/api/auth/callback/github.js"
    AUTH_ROUTE = "/api/auth/callback/github"

    def _assert_exit(self, func, *args, needle=None):
        err = io.StringIO()
        with self.assertRaises(SystemExit) as ctx:
            with contextlib.redirect_stderr(err):
                func(*args)
        self.assertNotEqual(ctx.exception.code, 0)
        if needle is not None:
            self.assertIn(needle, err.getvalue())

    def _route_fixture(
        self,
        td,
        *,
        include=None,
        exclude=None,
        stage_auth=False,
        extra_app=None,
        extra_file=None,
    ):
        mod = _verify_module()
        root = Path(td)
        dist = root / "dist"
        dist.mkdir(parents=True, exist_ok=True)
        if include is None:
            include = ["/api/community/*"] + ([self.AUTH_ROUTE] if stage_auth else [])
        exclude_rules = [] if exclude is None else exclude
        (dist / "_routes.json").write_text(
            json.dumps(
                {"version": 1, "include": include, "exclude": exclude_rules},
                indent=2,
            )
            + "\n",
            encoding="utf-8",
        )
        app_files = [self.COMMUNITY_HANDLER]
        if stage_auth:
            app_files.append(self.AUTH_HANDLER)
        if extra_app:
            app_files.extend(extra_app)
        targets = list(app_files)
        if extra_file:
            targets.append(extra_file)
        for rel in targets:
            target = root / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text("export default {}\n", encoding="utf-8")
        return mod, root, {"app_files": app_files}

    def test_route_templates_lock_exact_allowlist(self):
        root_doc = json.loads((SITE / "_routes.json").read_text(encoding="utf-8"))
        template_doc = json.loads((HERE / "_routes.json").read_text(encoding="utf-8"))
        self.assertEqual(root_doc, template_doc)
        self.assertEqual(
            root_doc,
            {
                "version": 1,
                "include": ["/api/community/*", self.AUTH_ROUTE],
                "exclude": [],
            },
        )

    def test_release_include_lists_exact_auth_handler_only(self):
        entries = []
        for raw in (HERE / "release_include.txt").read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#"):
                continue
            entries.append(line)
        self.assertIn(self.COMMUNITY_HANDLER, entries)
        auth_entries = [line for line in entries if line.startswith("functions/api/auth/")]
        self.assertEqual(auth_entries, [self.AUTH_HANDLER])

    def test_valid_community_only_still_passes(self):
        with tempfile.TemporaryDirectory() as td:
            mod, root, info = self._route_fixture(td)
            mod.check_routes(root, info)

    def test_valid_with_exact_auth_callback_passes(self):
        with tempfile.TemporaryDirectory() as td:
            mod, root, info = self._route_fixture(td, stage_auth=True)
            self.assertIn(self.AUTH_HANDLER, info["app_files"])
            mod.check_routes(root, info)

    def test_missing_auth_route_fails_router_closure(self):
        with tempfile.TemporaryDirectory() as td:
            mod, root, info = self._route_fixture(
                td, include=["/api/community/*"], stage_auth=True
            )
            self._assert_exit(
                mod.check_routes,
                root,
                info,
                needle="does not include the exact route /api/auth/callback/github",
            )

    def test_auth_route_without_handler_fails_closure(self):
        with tempfile.TemporaryDirectory() as td:
            mod, root, info = self._route_fixture(
                td,
                include=["/api/community/*", self.AUTH_ROUTE],
                stage_auth=False,
            )
            self._assert_exit(
                mod.check_routes,
                root,
                info,
                needle="missing from release-info app_files",
            )

    def test_other_routes_are_rejected(self):
        cases = (
            ("/api/auth/*", "outside exact auth callback"),
            ("/api/auth", "outside exact auth callback"),
            ("/api/auth/callback", "outside exact auth callback"),
            ("/api/auth/callback/github/", "outside exact auth callback"),
            ("/api/auth/callback/github/extra", "outside exact auth callback"),
            ("/api/auth/callback/github2", "outside exact auth callback"),
            ("/api/admin/callback", "outside exact auth callback"),
            ("/*", "broader than /api/community"),
            ("/api/*", "broader than /api/community"),
        )
        for bad_rule, needle in cases:
            with self.subTest(bad_rule=bad_rule):
                with tempfile.TemporaryDirectory() as td:
                    mod, root, info = self._route_fixture(
                        td,
                        include=["/api/community/*", bad_rule],
                        stage_auth=True,
                    )
                    self._assert_exit(mod.check_routes, root, info, needle=needle)

    def test_exclude_rules_blocking_auth_callback_rejected(self):
        blocking = (
            self.AUTH_ROUTE,
            "/api/auth/*",
            "/api/auth/callback/*",
            "/api/*",
            "/*",
            "/api/auth/callback/gith*",
            "/api/auth/callback/github*",
        )
        with tempfile.TemporaryDirectory() as td:
            for rule in blocking:
                with self.subTest(rule=rule):
                    mod, root, info = self._route_fixture(
                        td, stage_auth=True, exclude=[rule]
                    )
                    self._assert_exit(
                        mod.check_routes,
                        root,
                        info,
                        needle="exclude rule must not block exact auth callback",
                    )

    def test_unrelated_exclude_rules_preserved(self):
        allowed = (
            ["/assets/*"],
            ["/data/*", "/open-data/*"],
            ["/api/community/feedback/uploads/*"],
            ["/api/auth/other/*"],
            ["/api/auth/callback/github/"],
            ["/api/auth/callback/github-extra"],
        )
        with tempfile.TemporaryDirectory() as td:
            for rules in allowed:
                with self.subTest(exclude=rules):
                    mod, root, info = self._route_fixture(
                        td, stage_auth=True, exclude=rules
                    )
                    mod.check_routes(root, info)

    def test_community_route_remains_required(self):
        for include in (
            [self.AUTH_ROUTE],
            ["/api/community/status", self.AUTH_ROUTE],
        ):
            with self.subTest(include=include):
                with tempfile.TemporaryDirectory() as td:
                    mod, root, info = self._route_fixture(
                        td, include=include, stage_auth=True
                    )
                    self._assert_exit(
                        mod.check_routes,
                        root,
                        info,
                        needle="does not include /api/community/*",
                    )

    def test_non_exact_auth_handler_paths_rejected(self):
        for bad_path in (
            "functions/api/auth/other.js",
            "functions/api/auth/callback/github.mjs",
            "functions/api/auth/callback/github.js.bak",
            "functions/api/auth2/callback/github.js",
        ):
            with self.subTest(bad_path=bad_path):
                with tempfile.TemporaryDirectory() as td:
                    mod, root, info = self._route_fixture(td, extra_app=[bad_path])
                    self._assert_exit(
                        mod.check_routes,
                        root,
                        info,
                        needle="app file outside allowed app roots",
                    )

    def test_unexpected_auth_file_in_release_tree_rejected(self):
        with tempfile.TemporaryDirectory() as td:
            mod, root, info = self._route_fixture(td, extra_file=self.AUTH_HANDLER)
            self._assert_exit(
                mod.check_routes,
                root,
                info,
                needle="do not equal release-info app_files manifest",
            )

    def test_private_header_cors_isolation(self):
        mod = _verify_module()
        mod.validate_private_header_isolation({"_headers": SITE / "_headers"})
        for pattern in (
            "/api/auth/*",
            self.AUTH_ROUTE,
            "/api/*",
            "/*",
        ):
            with self.subTest(pattern=pattern):
                with tempfile.TemporaryDirectory() as td:
                    header = Path(td) / "_headers"
                    header.write_text(
                        f"{pattern}\n  Access-Control-Allow-Origin: *\n",
                        encoding="utf-8",
                    )
                    self._assert_exit(
                        mod.validate_private_header_isolation,
                        {"_headers": header},
                        needle="CORS rule must not cover",
                    )
        with tempfile.TemporaryDirectory() as td:
            header = Path(td) / "_headers"
            header.write_text(
                f"{self.AUTH_ROUTE}\n  Cache-Control: no-store\n",
                encoding="utf-8",
            )
            mod.validate_private_header_isolation({"_headers": header})


class NewStaticResourceContractTests(unittest.TestCase):
    """Site-revision static assets: /api page, open-data notes/QA/manifests."""

    def _assert_exit(self, func, *args, needle=None):
        err = io.StringIO()
        with self.assertRaises(SystemExit) as ctx:
            with contextlib.redirect_stderr(err):
                func(*args)
        self.assertNotEqual(ctx.exception.code, 0)
        if needle is not None:
            self.assertIn(needle, err.getvalue())

    def _header_rules(self, mod):
        rules = []
        for rule_path, content_type, extra in mod.ADDITIONAL_OPEN_DATA_EXACT_RULES.values():
            rules.append((rule_path, content_type, extra))
        for rule_path, content_type in mod.OPEN_DATA_PACKAGE_NOTE_HEADER_RULES.values():
            rules.append((rule_path, content_type, ()))
        rule_path, content_type = mod.OPEN_DATA_COUNTRY_CSV_HEADER_RULE
        rules.append((rule_path, content_type, ()))
        return rules

    def _headers_without(self, mod, td, broken_rule, *, omit_cors=False, omit_extra=False):
        lines = []
        for rule_path, content_type, extra in self._header_rules(mod):
            lines.append(rule_path)
            lines.append(f"  Content-Type: {content_type}")
            if not (rule_path == broken_rule and omit_cors):
                lines.append("  Access-Control-Allow-Origin: *")
            if not (rule_path == broken_rule and omit_extra):
                lines.extend(f"  {line}" for line in extra)
            lines.append("")
        path = Path(td) / "_headers"
        path.write_text("\n".join(lines) + "\n", encoding="utf-8")
        return path

    def _write_fixture(self, td):
        root = Path(td)
        files = {}

        def put(rel, content):
            target = root / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(content.encode("utf-8") if isinstance(content, str) else content)
            files[rel] = target
            return target

        put("open-data/country-name-labels-244.csv", "iso3,label_en,label_cn\nABW,Aruba,阿鲁巴\n")
        put("open-data/package-notes/ABW.md", "# ABW package notes\n")
        put("open-data/package-notes/ABW.json", '{"schema":"gtamap.package_note/1","iso3":"ABW"}\n')
        put("open-data/package-notes/index.json", '{"schema":"gtamap.package_note_index/1"}\n')
        put(
            "open-data/v1.1-geometry-quality-budget-scope-erratum.csv",
            "iso3,level,year,parquet_member\nEST,ADM1,2000,x\n",
        )
        put(
            "open-data/v1.1-geometry-quality-budget-scope-erratum.json",
            '{"schema":"gtamap.geometry_quality_scope_erratum/1"}\n',
        )
        put("open-data/v1.1-geometry-quality-budget-scope-erratum.md", "# Geometry quality erratum\n")
        put(
            "open-data/v1.1-adm1-erratum-release-manifest.json",
            '{"schema":"gtamap.revision_release_manifest/1"}\n',
        )
        put(
            "open-data/v1.1-est-geometry-erratum-release-manifest.json",
            '{"schema":"gtamap.revision_release_manifest/1"}\n',
        )
        overview_data = '{"type":"FeatureCollection","features":[]}\n'
        overview_path = put("open-data/v1.1-global-adm1-2025-overview.geojson", overview_data)
        overview_bytes = overview_path.read_bytes()
        put(
            "open-data/v1.1-global-adm1-2025-overview.json",
            json.dumps(
                {
                    "schema": 1,
                    "path": "open-data/v1.1-global-adm1-2025-overview.geojson",
                    "bytes": len(overview_bytes),
                    "sha256": hashlib.sha256(overview_bytes).hexdigest(),
                },
                indent=2,
            )
            + "\n",
        )
        put("open-data/countries/ABW-source-terms.csv", "iso3,name,license\nABW,Test,CC BY 4.0\n")
        manifest_rows = (
            ("/open-data/package-notes/ABW.md", "text/markdown; charset=utf-8"),
            ("/open-data/package-notes/ABW.json", "application/json; charset=utf-8"),
            ("/open-data/country-name-labels-244.csv", "text/csv; charset=utf-8"),
        )
        buffer = io.StringIO()
        writer = csv.writer(buffer, lineterminator="\n")
        writer.writerow(["path", "bytes", "sha256", "media_type", "description"])
        for api_path, media_type in manifest_rows:
            data = files[api_path.lstrip("/")].read_bytes()
            writer.writerow([
                api_path,
                len(data),
                hashlib.sha256(data).hexdigest(),
                media_type,
                "fixture",
            ])
        put("open-data/package-notes/MANIFEST.csv", buffer.getvalue())
        files["_headers"] = SITE / "_headers"
        return root, files

    def test_new_header_rules_locked_in_both_templates(self):
        root_text = (SITE / "_headers").read_text(encoding="utf-8")
        template_text = (HERE / "_headers").read_text(encoding="utf-8")
        self.assertEqual(root_text, template_text)
        mod = _verify_module()
        for rule_path, content_type, extra in self._header_rules(mod):
            with self.subTest(rule=rule_path):
                block = mod._header_rule_block(root_text, rule_path)
                self.assertTrue(mod._block_has_header(block, f"Content-Type: {content_type}"))
                self.assertTrue(mod._block_has_header(block, "Access-Control-Allow-Origin: *"))
                for line in extra:
                    self.assertTrue(mod._block_has_header(block, line))

    def test_new_open_data_fixture_passes_headers_and_manifest(self):
        mod = _verify_module()
        with tempfile.TemporaryDirectory() as td:
            _, files = self._write_fixture(td)
            mod.validate_additional_open_data_assets(files)

    def test_package_note_manifest_tamper_fails(self):
        mod = _verify_module()
        with tempfile.TemporaryDirectory() as td:
            _, files = self._write_fixture(td)
            manifest = files["open-data/package-notes/MANIFEST.csv"]
            rows = list(csv.reader(io.StringIO(manifest.read_text(encoding="utf-8-sig"))))
            rows[1][2] = "0" * 64
            buffer = io.StringIO()
            csv.writer(buffer, lineterminator="\n").writerows(rows)
            manifest.write_text("\ufeff" + buffer.getvalue(), encoding="utf-8")
            self._assert_exit(
                mod.validate_additional_open_data_assets,
                files,
                needle="SHA256 mismatch",
            )
        with tempfile.TemporaryDirectory() as td:
            _, files = self._write_fixture(td)
            files.pop("open-data/package-notes/ABW.json")
            self._assert_exit(
                mod.validate_additional_open_data_assets,
                files,
                needle="lists missing file",
            )

    def test_missing_cors_or_disposition_fails(self):
        mod = _verify_module()
        with tempfile.TemporaryDirectory() as td:
            _, files = self._write_fixture(td)
            files["_headers"] = self._headers_without(
                mod, td, "/open-data/package-notes/*.json", omit_cors=True
            )
            self._assert_exit(
                mod.validate_additional_open_data_assets,
                files,
                needle="missing exact Access-Control-Allow-Origin",
            )
        with tempfile.TemporaryDirectory() as td:
            _, files = self._write_fixture(td)
            files["_headers"] = self._headers_without(
                mod,
                td,
                "/open-data/v1.1-global-adm1-2025-overview.geojson",
                omit_extra=True,
            )
            self._assert_exit(
                mod.validate_additional_open_data_assets,
                files,
                needle="missing exact Content-Disposition",
            )

    def test_invalid_new_json_fails(self):
        mod = _verify_module()
        with tempfile.TemporaryDirectory() as td:
            _, files = self._write_fixture(td)
            files["open-data/v1.1-adm1-erratum-release-manifest.json"].write_text(
                "{not-json\n", encoding="utf-8"
            )
            self._assert_exit(
                mod.validate_additional_open_data_assets,
                files,
                needle="cannot parse open-data/v1.1-adm1-erratum-release-manifest.json",
            )

    def test_overview_metadata_hash_mismatch_fails(self):
        mod = _verify_module()
        with tempfile.TemporaryDirectory() as td:
            _, files = self._write_fixture(td)
            meta_path = files["open-data/v1.1-global-adm1-2025-overview.json"]
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            meta["sha256"] = "0" * 64
            meta_path.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
            self._assert_exit(
                mod.validate_additional_open_data_assets,
                files,
                needle="SHA256 mismatch",
            )

    def test_github_release_attachments_forbidden_in_dist(self):
        mod = _verify_module()
        for rel in (
            "open-data/attachments/gtamap_adm1_2000.geoparquet",
            "open-data/attachments/EST.zip",
            "open-data/attachments/global_adm1_2000.parquet",
        ):
            with self.subTest(rel=rel):
                with tempfile.TemporaryDirectory() as td:
                    dist = Path(td) / "dist"
                    target = dist / rel
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(b"x")
                    self._assert_exit(
                        mod.inventory,
                        dist,
                        needle="forbidden file extension in dist",
                    )

    def test_current_site_new_static_files_match_gate(self):
        mod = _verify_module()
        files = {"_headers": SITE / "_headers"}
        exact = mod.ADDITIONAL_OPEN_DATA_EXACT_RULES
        for rel in exact:
            if (SITE / rel).is_file():
                files[rel] = SITE / rel
        notes_dir = SITE / "open-data" / "package-notes"
        if notes_dir.is_dir():
            for path in notes_dir.rglob("*"):
                if path.is_file():
                    files[path.relative_to(SITE).as_posix()] = path
        mod.validate_additional_open_data_assets(files)
        if (SITE / "api.html").is_file():
            for rel in ("assets/css/api.css", "assets/js/api-page.js"):
                self.assertTrue((SITE / rel).is_file(), rel)
        overview = SITE / "open-data/v1.1-global-adm1-2025-overview.geojson"
        if overview.is_file():
            self.assertLessEqual(overview.stat().st_size, mod.MAX_FILE_BYTES)


# ---------------------------------------------------------------------------
# Equal Earth projection manifest / chunk admission fixtures (small, synthetic)
# ---------------------------------------------------------------------------


def _pmtiles_v3_header(**overrides) -> bytes:
    fields = {
        "magic": b"PMTiles",
        "version": 3,
        "root_off": 127,
        "root_len": 1,
        "meta_off": 128,
        "meta_len": 0,
        "leaf_off": 128,
        "leaf_len": 0,
        "data_off": 128,
        "data_len": 1,
        "addressed": 1,
        "entries": 1,
        "contents": 1,
        "clustered": 1,
        "internal_comp": 1,
        "tile_comp": 1,
        "tile_type": 1,
        "min_zoom": 0,
        "max_zoom": 0,
        "min_lon": 0,
        "min_lat": 0,
        "max_lon": 0,
        "max_lat": 0,
        "center_zoom": 0,
        "center_lon": 0,
        "center_lat": 0,
    }
    fields.update(overrides)
    head = bytearray(127)
    head[0:7] = fields["magic"][:7].ljust(7, b"\0")
    head[7] = fields["version"]
    struct.pack_into(
        "<8Q",
        head,
        8,
        fields["root_off"],
        fields["root_len"],
        fields["meta_off"],
        fields["meta_len"],
        fields["leaf_off"],
        fields["leaf_len"],
        fields["data_off"],
        fields["data_len"],
    )
    struct.pack_into("<3Q", head, 72, fields["addressed"], fields["entries"], fields["contents"])
    head[96] = fields["clustered"]
    head[97] = fields["internal_comp"]
    head[98] = fields["tile_comp"]
    head[99] = fields["tile_type"]
    head[100] = fields["min_zoom"]
    head[101] = fields["max_zoom"]
    struct.pack_into(
        "<4i", head, 102, fields["min_lon"], fields["min_lat"], fields["max_lon"], fields["max_lat"]
    )
    head[118] = fields["center_zoom"]
    struct.pack_into("<2i", head, 119, fields["center_lon"], fields["center_lat"])
    return bytes(head)


def _pmtiles_payload(pad_to: int = 0, extra: bytes = b"", header_overrides=None) -> bytes:
    header = _pmtiles_v3_header(**(header_overrides or {}))
    payload = header + b"R" + b"D"
    if pad_to and len(payload) < pad_to:
        payload += b"\0" * (pad_to - len(payload))
    return payload + extra


def _ee_manifest(files, **overrides):
    doc = {
        "schema": 1,
        "tile_format": "MVT",
        "projection": "EPSG:8857",
        "data_version": "v1.1",
        "tile_grid": {
            "extent": [-EE_H, -EE_H, EE_H, EE_H],
            "tile_size": 256,
            "minzoom": 0,
            "maxzoom": 8,
        },
        "files": files,
    }
    doc.update(overrides)
    return doc


def _ee_file_entry(
    root: Path,
    key: str,
    level: str,
    year: int,
    payloads,
    *,
    seq_width: int = 0,
    continent=None,
    unit_count: int = 1,
    **overrides,
):
    chunks = []
    concat = b""
    for index, payload in enumerate(payloads):
        seq = str(index).zfill(seq_width) if seq_width else str(index)
        rel = f"chunks/{key}/{seq}.bin"
        path = root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(payload)
        chunks.append(
            {
                "path": rel,
                "size": len(payload),
                "sha256": hashlib.sha256(payload).hexdigest(),
            }
        )
        concat += payload
    entry = {
        "key": key,
        "level": level,
        "year": year,
        "unit_count": unit_count,
        "bbox": [-140.0, -70.0, -50.0, 20.0],
        "empty_placeholder": False,
        "source_sha256": hashlib.sha256(key.encode("utf-8")).hexdigest(),
        "file_size": len(concat),
        "sha256": hashlib.sha256(concat).hexdigest(),
        "chunk_size": EE_CHUNK_SIZE,
        "chunks": chunks,
    }
    if continent is not None:
        entry["continent"] = continent
    entry.update(overrides)
    return entry


def _complete_entries(root: Path, *, empty_continent=None, seq_width=0, payload_factory=None):
    payload_factory = payload_factory or (lambda key, level, year, continent: [_pmtiles_payload()])
    files = []
    for year in EE_ANCHOR_YEARS:
        for level in ("adm0", "adm1"):
            key = f"{level}_{year}"
            files.append(
                _ee_file_entry(
                    root,
                    key,
                    level,
                    year,
                    payload_factory(key, level, year, None),
                    seq_width=seq_width,
                )
            )
    for continent in EE_CONTINENTS:
        key = f"adm2_2025_{continent}"
        if continent == empty_continent:
            entry = _ee_file_entry(root, key, "adm2", 2025, [], continent=continent)
            entry["empty_placeholder"] = True
            entry["bbox"] = None
            files.append(entry)
        else:
            files.append(
                _ee_file_entry(
                    root,
                    key,
                    "adm2",
                    2025,
                    payload_factory(key, "adm2", 2025, continent),
                    continent=continent,
                    seq_width=seq_width,
                )
            )
    return files


def _run_ee(root: Path, manifest_path: Path) -> tuple[int, str]:
    proc = subprocess.run(
        [
            sys.executable,
            "-I",
            "-B",
            str(HERE / "verify_release.py"),
            "--equal-earth-root",
            str(root),
            "--equal-earth-manifest",
            str(manifest_path),
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=180,
    )
    return proc.returncode, (proc.stdout or "") + (proc.stderr or "")


class EqualEarthRootTests(unittest.TestCase):
    def _fixture(self, td, **complete_kwargs):
        root = Path(td) / "ee-root"
        root.mkdir()
        files = _complete_entries(root, **complete_kwargs)
        manifest_path = Path(td) / "index.json"
        self._rewrite(manifest_path, _ee_manifest(files))
        return root, manifest_path, files

    def _rewrite(self, manifest_path: Path, manifest: dict) -> None:
        manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

    def _expect_fail(self, root: Path, manifest_path: Path, needle: str) -> str:
        rc, log = _run_ee(root, manifest_path)
        self.assertNotEqual(rc, 0, log)
        self.assertIn(needle, log)
        return log

    def test_valid_complete_root_passes(self):
        with tempfile.TemporaryDirectory() as td:
            root, mp, _ = self._fixture(td)
            rc, log = _run_ee(root, mp)
            self.assertEqual(rc, 0, log)
            self.assertIn("EQUAL EARTH ROOT VERIFY PASS", log)
            self.assertIn("files=15", log)

    def test_zero_padded_seq_and_multi_chunk_concat(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td) / "ee-root"
            root.mkdir()
            big = _pmtiles_payload(pad_to=EE_CHUNK_SIZE, extra=b"tail")

            def factory(key, level, year, continent):
                if key == "adm0_2000":
                    return [big[:EE_CHUNK_SIZE], big[EE_CHUNK_SIZE:]]
                return [_pmtiles_payload()]

            files = _complete_entries(root, seq_width=3, payload_factory=factory)
            mp = Path(td) / "index.json"
            self._rewrite(mp, _ee_manifest(files))
            rc, log = _run_ee(root, mp)
            self.assertEqual(rc, 0, log)

    def test_empty_placeholder_passes(self):
        with tempfile.TemporaryDirectory() as td:
            root, mp, _ = self._fixture(td, empty_continent="other")
            rc, log = _run_ee(root, mp)
            self.assertEqual(rc, 0, log)

    def test_empty_entry_requires_null_bbox(self):
        with tempfile.TemporaryDirectory() as td:
            root, mp, files = self._fixture(td, empty_continent="other")
            for entry in files:
                if entry["empty_placeholder"]:
                    entry["bbox"] = [-1000.0, -1000.0, 1000.0, 1000.0]
            self._rewrite(mp, _ee_manifest(files))
            self._expect_fail(root, mp, "empty_placeholder bbox must be null")

    def test_meter_bbox_rejected(self):
        with tempfile.TemporaryDirectory() as td:
            root, mp, files = self._fixture(td)
            files[0]["bbox"] = [-20037508.342789244, -20037508.342789244, 20037508.342789244, 20037508.342789244]
            self._rewrite(mp, _ee_manifest(files))
            self._expect_fail(root, mp, "bbox must be EPSG:4326 degrees")

    def test_reversed_bbox_rejected(self):
        with tempfile.TemporaryDirectory() as td:
            root, mp, files = self._fixture(td)
            files[0]["bbox"] = [10.0, -20.0, -10.0, 40.0]
            self._rewrite(mp, _ee_manifest(files))
            self._expect_fail(root, mp, "bbox is reversed")

    def test_out_of_range_bbox_rejected(self):
        with tempfile.TemporaryDirectory() as td:
            root, mp, files = self._fixture(td)
            files[0]["bbox"] = [-181.0, -70.0, -50.0, 20.0]
            self._rewrite(mp, _ee_manifest(files))
            self._expect_fail(root, mp, "bbox must be EPSG:4326 degrees")

    def test_bbox_float_tolerance_allowed(self):
        with tempfile.TemporaryDirectory() as td:
            root, mp, files = self._fixture(td)
            files[0]["bbox"] = [
                -180.0 - 5e-7,
                -90.0 - 5e-7,
                180.0 + 5e-7,
                90.0 + 5e-7,
            ]
            self._rewrite(mp, _ee_manifest(files))
            rc, log = _run_ee(root, mp)
            self.assertEqual(rc, 0, log)

    def test_missing_required_identity_fails(self):
        with tempfile.TemporaryDirectory() as td:
            root, mp, files = self._fixture(td)
            files = [f for f in files if f["key"] != "adm2_2025_other"]
            self._rewrite(mp, _ee_manifest(files))
            self._expect_fail(root, mp, "not the complete full equal-earth manifest")

    def test_unexpected_identity_fails(self):
        with tempfile.TemporaryDirectory() as td:
            root, mp, files = self._fixture(td)
            files.append(_ee_file_entry(root, "adm0_2011", "adm0", 2011, [_pmtiles_payload()]))
            self._rewrite(mp, _ee_manifest(files))
            self._expect_fail(root, mp, "not the complete full equal-earth manifest")

    def test_missing_chunk_fails(self):
        with tempfile.TemporaryDirectory() as td:
            root, mp, _ = self._fixture(td)
            (root / "chunks" / "adm0_2000" / "0.bin").unlink()
            self._expect_fail(root, mp, "missing chunk")

    def test_extra_chunk_fails(self):
        with tempfile.TemporaryDirectory() as td:
            root, mp, _ = self._fixture(td)
            (root / "chunks" / "adm0_2000" / "1.bin").write_bytes(b"extra")
            self._expect_fail(root, mp, "unexpected extra chunk")

    def test_root_extra_entry_fails(self):
        with tempfile.TemporaryDirectory() as td:
            root, mp, _ = self._fixture(td)
            (root / "notes.txt").write_text("not allowed", encoding="utf-8")
            self._expect_fail(root, mp, "unexpected entry")

    def test_root_manifest_mismatch_fails(self):
        with tempfile.TemporaryDirectory() as td:
            root, mp, _ = self._fixture(td)
            (root / "index.json").write_text("{}\n", encoding="utf-8")
            self._expect_fail(root, mp, "does not match the tracked manifest")

    def test_duplicate_key_fails(self):
        with tempfile.TemporaryDirectory() as td:
            root, mp, files = self._fixture(td)
            files.append(_ee_file_entry(root, "adm0_2000", "adm0", 2000, [_pmtiles_payload()]))
            self._rewrite(mp, _ee_manifest(files))
            self._expect_fail(root, mp, "duplicates key")

    def test_chunk_seq_must_equal_index(self):
        with tempfile.TemporaryDirectory() as td:
            root, mp, files = self._fixture(td)
            files[0]["chunks"][0]["path"] = "chunks/adm0_2000/5.bin"
            self._rewrite(mp, _ee_manifest(files))
            self._expect_fail(root, mp, "must equal its array index")

    def test_size_tamper_fails(self):
        with tempfile.TemporaryDirectory() as td:
            root, mp, _ = self._fixture(td)
            (root / "chunks" / "adm0_2000" / "0.bin").write_bytes(b"short")
            self._expect_fail(root, mp, "chunk size mismatch")

    def test_chunk_sha_tamper_fails(self):
        with tempfile.TemporaryDirectory() as td:
            root, mp, files = self._fixture(td)
            files[0]["chunks"][0]["sha256"] = "0" * 64
            self._rewrite(mp, _ee_manifest(files))
            self._expect_fail(root, mp, "chunk SHA256 mismatch")

    def test_archive_concat_sha_tamper_fails(self):
        with tempfile.TemporaryDirectory() as td:
            root, mp, files = self._fixture(td)
            files[0]["sha256"] = "0" * 64
            self._rewrite(mp, _ee_manifest(files))
            self._expect_fail(root, mp, "archive concatenation SHA256 mismatch")

    def test_path_escape_fails(self):
        with tempfile.TemporaryDirectory() as td:
            root, mp, files = self._fixture(td)
            files[0]["chunks"][0]["path"] = "chunks/../escape.bin"
            self._rewrite(mp, _ee_manifest(files))
            self._expect_fail(root, mp, "path must be chunks/<key>/<idx>.bin")

    def test_symlink_escape_fails(self):
        with tempfile.TemporaryDirectory() as td:
            root, mp, _ = self._fixture(td)
            outside = Path(td) / "outside.bin"
            chunk = root / "chunks" / "adm0_2000" / "0.bin"
            outside.write_bytes(chunk.read_bytes())
            chunk.unlink()
            try:
                os.symlink(outside, chunk)
            except (OSError, NotImplementedError) as exc:
                self.skipTest(f"symlink creation not permitted: {exc}")
            self._expect_fail(root, mp, "symlink")

    def test_schema_bool_and_fraction_rejected(self):
        with tempfile.TemporaryDirectory() as td:
            root, mp, files = self._fixture(td)
            for bad_schema in (True, 1.0, "1", "MVT", 2):
                self._rewrite(mp, _ee_manifest(files, schema=bad_schema))
                self._expect_fail(root, mp, "schema must be the integer number 1")

    def test_tile_format_projection_version_and_grid(self):
        with tempfile.TemporaryDirectory() as td:
            root, mp, files = self._fixture(td)
            self._rewrite(mp, _ee_manifest(files, tile_format="GeoJSON"))
            self._expect_fail(root, mp, "tile_format must be MVT")
            self._rewrite(mp, _ee_manifest(files, projection="EPSG:4326"))
            self._expect_fail(root, mp, "projection must be EPSG:8857")
            self._rewrite(mp, _ee_manifest(files, data_version="v1.0"))
            self._expect_fail(root, mp, "data_version must be v1.1")
            bad_grid = dict(_ee_manifest(files)["tile_grid"])
            bad_grid["extent"] = [-1.0, -1.0, 1.0, 1.0]
            self._rewrite(mp, _ee_manifest(files, tile_grid=bad_grid))
            self._expect_fail(root, mp, "tile_grid.extent")

    def test_unsafe_integer_fails(self):
        with tempfile.TemporaryDirectory() as td:
            root, mp, files = self._fixture(td)
            files[0]["file_size"] = 9007199254740992
            self._rewrite(mp, _ee_manifest(files))
            self._expect_fail(root, mp, "safe integer")

    def test_non_empty_archive_requires_pmtiles_v3_header(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td) / "ee-root"
            root.mkdir()
            bad_payloads = {
                "short": [b"short"],
                "magic": [_pmtiles_payload(header_overrides={"magic": b"NotPMT"})],
                "version": [_pmtiles_payload(header_overrides={"version": 2})],
                "bounds": [_pmtiles_payload(header_overrides={"root_off": 10_000})],
                "tile_type": [_pmtiles_payload(header_overrides={"tile_type": 2})],
            }
            needles = {
                "short": "smaller than the 127-byte v3 header",
                "magic": "PMTiles magic is missing",
                "version": "spec version must be 3",
                "bounds": "outside the archive",
                "tile_type": "tile type must be 1 (MVT)",
            }
            for name, payload in bad_payloads.items():
                files = _complete_entries(
                    root,
                    payload_factory=lambda key, level, year, continent, p=payload: (
                        p if key == "adm0_2000" else [_pmtiles_payload()]
                    ),
                )
                mp = Path(td) / f"index-{name}.json"
                self._rewrite(mp, _ee_manifest(files))
                self._expect_fail(root, mp, needles[name])

    def test_headers_lock_equal_earth_routes(self):
        root_text = (SITE / "_headers").read_text(encoding="utf-8")
        template_text = (HERE / "_headers").read_text(encoding="utf-8")
        self.assertEqual(root_text, template_text)
        self.assertIn("/assets/data/equal-earth/v1/index.json", root_text)
        self.assertIn("/data/equal-earth/*", root_text)
        self.assertIn("Content-Type: application/octet-stream", root_text)


class EqualEarthPublishedReferenceTests(unittest.TestCase):
    """Exercise validate_equal_earth_dist / headers on a staged dist tree."""

    def _dist_fixture(self, td):
        base = Path(td) / "src-root"
        base.mkdir()
        files = _complete_entries(base)
        manifest = _ee_manifest(files)
        dist = Path(td) / "dist"
        manifest_target = dist / "assets" / "data" / "equal-earth" / "v1" / "index.json"
        manifest_target.parent.mkdir(parents=True, exist_ok=True)
        manifest_target.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        chunk_target = dist / "data" / "equal-earth" / "v1.1"
        chunk_target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(base / "chunks", chunk_target / "chunks")
        for rel in _verify_module().EQUAL_EARTH_REQUIRED_FILES:
            required = dist / rel
            required.parent.mkdir(parents=True, exist_ok=True)
            if not required.exists():
                required.write_bytes(b"runtime")
        info = {
            "equal_earth_included": True,
            "equal_earth_manifest": "assets/data/equal-earth/v1/index.json",
            "equal_earth_projection": "EPSG:8857",
            "equal_earth_file_count": len(files),
            "equal_earth_chunk_count": sum(len(f["chunks"]) for f in files),
            "equal_earth_bytes": sum(f["file_size"] for f in files),
        }
        return dist, info, files

    def _files_map(self, dist: Path) -> dict:
        return {
            p.relative_to(dist).as_posix(): p
            for p in dist.rglob("*")
            if p.is_file()
        }

    def _assert_exit(self, func, *args, needle=None):
        err = io.StringIO()
        with self.assertRaises(SystemExit) as ctx:
            with contextlib.redirect_stderr(err):
                func(*args)
        self.assertNotEqual(ctx.exception.code, 0)
        if needle is not None:
            self.assertIn(needle, err.getvalue())

    def test_published_manifest_references_chunks(self):
        mod = _verify_module()
        with tempfile.TemporaryDirectory() as td:
            dist, info, files = self._dist_fixture(td)
            summary = mod.validate_equal_earth_dist(dist, self._files_map(dist), info)
            self.assertEqual(summary["files"], 15)
            self.assertEqual(summary["chunks"], sum(len(f["chunks"]) for f in files))

    def test_published_missing_chunk_fails(self):
        mod = _verify_module()
        with tempfile.TemporaryDirectory() as td:
            dist, info, _ = self._dist_fixture(td)
            (dist / "data" / "equal-earth" / "v1.1" / "chunks" / "adm0_2000" / "0.bin").unlink()
            self._assert_exit(
                mod.validate_equal_earth_dist,
                dist,
                self._files_map(dist),
                info,
                needle="missing chunk",
            )

    def test_published_extra_chunk_fails(self):
        mod = _verify_module()
        with tempfile.TemporaryDirectory() as td:
            dist, info, _ = self._dist_fixture(td)
            extra = dist / "data" / "equal-earth" / "v1.1" / "chunks" / "adm0_2000" / "1.bin"
            extra.write_bytes(b"extra")
            self._assert_exit(
                mod.validate_equal_earth_dist,
                dist,
                self._files_map(dist),
                info,
                needle="unexpected extra chunk",
            )

    def test_published_chunk_tamper_fails(self):
        mod = _verify_module()
        with tempfile.TemporaryDirectory() as td:
            dist, info, _ = self._dist_fixture(td)
            chunk = dist / "data" / "equal-earth" / "v1.1" / "chunks" / "adm0_2000" / "0.bin"
            data = bytearray(chunk.read_bytes())
            data[-1] ^= 0xFF
            chunk.write_bytes(bytes(data))
            self._assert_exit(
                mod.validate_equal_earth_dist,
                dist,
                self._files_map(dist),
                info,
                needle="chunk SHA256 mismatch",
            )

    def test_published_unversioned_path_fails(self):
        mod = _verify_module()
        with tempfile.TemporaryDirectory() as td:
            dist, info, _ = self._dist_fixture(td)
            stray = dist / "data" / "equal-earth" / "v1" / "chunks" / "x" / "0.bin"
            stray.parent.mkdir(parents=True, exist_ok=True)
            stray.write_bytes(b"x")
            self._assert_exit(
                mod.validate_equal_earth_dist,
                dist,
                self._files_map(dist),
                info,
                needle="outside the versioned chunk path",
            )

    def test_missing_required_runtime_vendor_license_fails(self):
        mod = _verify_module()
        for rel in (
            "assets/vendor/openlayers/LICENSE",
            "assets/vendor/openlayers/THIRD_PARTY_LICENSES.txt",
            "assets/vendor/polygon-clipping/LICENSE",
            "assets/vendor/polygon-clipping/THIRD_PARTY_LICENSES.txt",
        ):
            with tempfile.TemporaryDirectory() as td:
                dist, info, _ = self._dist_fixture(td)
                (dist / rel).unlink()
                self._assert_exit(
                    mod.validate_equal_earth_dist,
                    dist,
                    self._files_map(dist),
                    info,
                    needle="required runtime/vendor/license files missing",
                )

    def test_runtime_without_manifest_fails(self):
        mod = _verify_module()
        with tempfile.TemporaryDirectory() as td:
            dist = Path(td) / "dist"
            runtime = dist / "assets" / "js" / "equal-earth.js"
            runtime.parent.mkdir(parents=True, exist_ok=True)
            runtime.write_text("runtime", encoding="utf-8")
            self._assert_exit(
                mod.validate_equal_earth_dist,
                dist,
                self._files_map(dist),
                {},
                needle="runtime present but the projection manifest is missing",
            )

    def test_manifest_missing_but_included_fails(self):
        mod = _verify_module()
        with tempfile.TemporaryDirectory() as td:
            dist, info, _ = self._dist_fixture(td)
            (dist / "assets" / "data" / "equal-earth" / "v1" / "index.json").unlink()
            self._assert_exit(
                mod.validate_equal_earth_dist,
                dist,
                self._files_map(dist),
                info,
                needle="disagrees with dist equal-earth manifest",
            )

    def test_legacy_release_without_equal_earth_passes(self):
        mod = _verify_module()
        with tempfile.TemporaryDirectory() as td:
            dist = Path(td) / "dist"
            dist.mkdir()
            (dist / "index.html").write_text("ok", encoding="utf-8")
            self.assertIsNone(
                mod.validate_equal_earth_dist(dist, self._files_map(dist), {})
            )

    def test_equal_earth_headers_validator(self):
        mod = _verify_module()
        mod.validate_equal_earth_headers({"_headers": HERE / "_headers"}, True)
        stripped = Path(tempfile.mkdtemp()) / "_headers"
        stripped.write_text("/*\n  X-Content-Type-Options: nosniff\n", encoding="utf-8")
        self._assert_exit(
            mod.validate_equal_earth_headers,
            {"_headers": stripped},
            True,
            needle="exactly one rule block",
        )


class InventoryProbeTests(unittest.TestCase):
    """Regression for inventory() forbidden-directory pruning probes."""

    def _assert_exit(self, func, *args, needle=None):
        err = io.StringIO()
        with self.assertRaises(SystemExit) as ctx:
            with contextlib.redirect_stderr(err):
                func(*args)
        self.assertNotEqual(ctx.exception.code, 0)
        if needle is not None:
            self.assertIn(needle, err.getvalue())

    def test_normal_dist_inventory_includes_all_files(self):
        mod = _verify_module()
        with tempfile.TemporaryDirectory() as td:
            dist = Path(td) / "dist"
            (dist / "assets" / "js").mkdir(parents=True)
            (dist / "index.html").write_text("ok", encoding="utf-8")
            (dist / "assets" / "js" / "app.js").write_text("ok", encoding="utf-8")
            files = mod.inventory(dist)
            self.assertEqual(set(files), {"index.html", "assets/js/app.js"})

    def test_forbidden_dirs_not_pruned(self):
        mod = _verify_module()
        for probe in (".git/config", ".wrangler/state/v3/d1.sqlite"):
            with tempfile.TemporaryDirectory() as td:
                dist = Path(td) / "dist"
                dist.mkdir()
                target = dist / probe
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text("real", encoding="utf-8")
                self._assert_exit(
                    mod.inventory,
                    dist,
                    needle="forbidden path component in dist",
                )

    def test_symlink_directory_rejected(self):
        mod = _verify_module()
        with tempfile.TemporaryDirectory() as td:
            outside = Path(td) / "outside"
            outside.mkdir()
            (outside / "secret.txt").write_text("x", encoding="utf-8")
            dist = Path(td) / "dist"
            dist.mkdir()
            try:
                os.symlink(outside, dist / "linked")
            except (OSError, NotImplementedError) as exc:
                self.skipTest(f"symlink creation not permitted: {exc}")
            self._assert_exit(mod.inventory, dist, needle="symlink in release dist")


if __name__ == "__main__":
    unittest.main(verbosity=2)
