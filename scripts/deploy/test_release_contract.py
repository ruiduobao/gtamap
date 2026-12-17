#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Release contract checks: Pages config compatibility and OpenAPI license."""
from __future__ import annotations

import json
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


if __name__ == "__main__":
    unittest.main(verbosity=2)
