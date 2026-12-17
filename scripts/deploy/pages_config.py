#!/usr/bin/env python3
"""Generate an isolated Cloudflare Pages Wrangler config for a release root.

- Starts from scripts/deploy/wrangler.pages.template.json.
- Optionally merges settings from `wrangler pages download config <project>`
  so existing project settings are preserved.
- Writes `wrangler.json` (JSON, highest-precedence Wrangler config filename)
  into the release project root, with a relative `pages_build_output_dir`.
- Injects the production D1 binding at the top level and the same binding name
  under env.preview pointing at a distinct preview database.  Database IDs are
  injected through CLI arguments / preserved existing config, never hard-coded.
- Refuses shared production/preview database IDs.
"""

from __future__ import annotations

import argparse
import copy
import json
import re
import sys
import tomllib
from pathlib import Path

UUID_RE = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
)
NON_INHERITABLE_KEYS = (
    "vars",
    "kv_namespaces",
    "r2_buckets",
    "d1_databases",
    "durable_objects",
    "services",
    "queues",
    "analytics_engine_datasets",
    "vectorize",
    "hyperdrive",
    "ai",
    "mtls_certificates",
    "browser",
    "version_metadata",
)


def fail(message: str) -> "NoReturn":
    print(f"CONFIG FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)


def load_existing(path: Path) -> dict:
    try:
        text = path.read_text(encoding="utf-8-sig")
    except Exception as exc:
        fail(f"cannot read existing config {path}: {exc}")
    if text.lstrip().startswith("{") or path.suffix.lower() in (".json", ".jsonc"):
        try:
            value = json.loads(text)
        except Exception as exc:
            fail(f"existing JSON config is not parseable: {exc}")
    else:
        try:
            value = tomllib.loads(text)
        except Exception as exc:
            fail(f"existing TOML config is not parseable: {exc}")
    if not isinstance(value, dict):
        fail("existing config is not an object")
    # Wrangler 4.173.1 rejects an empty placement object during
    # "Processing wrangler.json configuration". Drop only empty placements at
    # the root and env.* levels; preserve non-empty placement and D1 bindings.
    if isinstance(value.get("placement"), dict) and not value["placement"]:
        del value["placement"]
    env_obj = value.get("env")
    if isinstance(env_obj, dict):
        for _env_name, env_value in list(env_obj.items()):
            if (
                isinstance(env_value, dict)
                and isinstance(env_value.get("placement"), dict)
                and not env_value["placement"]
            ):
                del env_value["placement"]
    return value


def validate_uuid(value: str, label: str) -> str:
    value = value.strip()
    if value and not UUID_RE.match(value):
        fail(f"{label} is not a UUID: {value!r}")
    return value


def upsert_d1(entries: object, binding: str, db_id: str, db_name: str) -> list[dict]:
    if entries is None:
        result: list[dict] = []
    elif isinstance(entries, list):
        result = [copy.deepcopy(item) for item in entries if isinstance(item, dict)]
    else:
        fail("d1_databases must be a list")

    found = None
    for index, item in enumerate(result):
        if item.get("binding") == binding:
            found = index
            break

    if found is None:
        if not db_id:
            return result
        result.append(
            {
                "binding": binding,
                "database_name": db_name or binding,
                "database_id": db_id,
                "migrations_dir": "cloudflare/community/migrations",
            }
        )
        return result

    item = result[found]
    if db_id:
        item["database_id"] = db_id
    if db_name:
        item["database_name"] = db_name
    elif not item.get("database_name"):
        item["database_name"] = binding
    if not item.get("migrations_dir"):
        item["migrations_dir"] = "cloudflare/community/migrations"
    return result


def effective_d1_id(config: dict, env_name: str, binding: str) -> str:
    env = config.get("env")
    env_obj = env.get(env_name) if isinstance(env, dict) else None
    if isinstance(env_obj, dict) and isinstance(env_obj.get("d1_databases"), list):
        entries = env_obj["d1_databases"]
    elif env_name == "production":
        entries = config.get("d1_databases")
    else:
        # Pages env.preview does not inherit top-level non-inheritable bindings.
        entries = None
    if not isinstance(entries, list):
        return ""
    for item in entries:
        if isinstance(item, dict) and item.get("binding") == binding:
            value = item.get("database_id")
            return value.strip() if isinstance(value, str) else ""
    return ""


def main(argv: list[str] | None = None) -> int:
    script_dir = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--template",
        type=Path,
        default=script_dir / "wrangler.pages.template.json",
    )
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--project-name", default="gtamap")
    parser.add_argument("--existing-config", type=Path)
    parser.add_argument("--compatibility-date", default="")
    parser.add_argument("--d1-binding", default="COMMUNITY_DB")
    parser.add_argument("--production-d1-id", default="")
    parser.add_argument("--production-d1-name", default="")
    parser.add_argument("--preview-d1-id", default="")
    parser.add_argument("--preview-d1-name", default="")
    parser.add_argument("--require-production-d1", action="store_true")
    parser.add_argument("--require-preview-d1", action="store_true")
    parser.add_argument("--local-mode", action="store_true")
    args = parser.parse_args(argv)

    production_id = validate_uuid(args.production_d1_id, "--production-d1-id")
    preview_id = validate_uuid(args.preview_d1_id, "--preview-d1-id")
    if args.local_mode:
        if not preview_id and production_id:
            preview_id = production_id
        if not production_id and preview_id:
            production_id = preview_id
    if (not args.local_mode) and production_id and preview_id and production_id.lower() == preview_id.lower():
        fail("production and preview D1 database IDs must be different")

    try:
        template = json.loads(args.template.read_text(encoding="utf-8"))
    except Exception as exc:
        fail(f"cannot read config template {args.template}: {exc}")
    if not isinstance(template, dict):
        fail("config template is not a JSON object")

    template["name"] = args.project_name
    if str(template.get("compatibility_date", "")).startswith("__"):
        template["compatibility_date"] = "2026-09-27"
    if str(template.get("compatibility_date", "")) == "__COMPATIBILITY_DATE__":
        template["compatibility_date"] = "2026-09-27"
    template["pages_build_output_dir"] = "./dist"

    if args.existing_config:
        config = load_existing(args.existing_config)
        for key, value in template.items():
            if key not in config:
                config[key] = copy.deepcopy(value)
    else:
        config = copy.deepcopy(template)

    config["name"] = args.project_name
    config["pages_build_output_dir"] = "./dist"
    if args.compatibility_date:
        config["compatibility_date"] = args.compatibility_date
    elif not config.get("compatibility_date"):
        config["compatibility_date"] = "2026-09-27"

    binding = args.d1_binding.strip()
    if not binding:
        fail("D1 binding name must not be empty")

    if production_id or args.production_d1_name:
        config["d1_databases"] = upsert_d1(
            config.get("d1_databases"),
            binding,
            production_id,
            args.production_d1_name.strip(),
        )
    elif isinstance(config.get("d1_databases"), list):
        # Preserve an existing production binding, but normalise database_name.
        config["d1_databases"] = upsert_d1(
            config.get("d1_databases"),
            binding,
            "",
            args.production_d1_name.strip(),
        )

    env = config.setdefault("env", {})
    if not isinstance(env, dict):
        fail("existing config env must be an object")

    if args.local_mode:
        # Local test config: the single top-level binding is the local-only
        # placeholder; do not duplicate it into env.preview and never treat
        # this file as a remote deployment config.
        pass
    elif preview_id or args.preview_d1_name:
        if "preview" not in env:
            preview_env: dict = {}
            for key in NON_INHERITABLE_KEYS:
                if key in config:
                    preview_env[key] = copy.deepcopy(config[key])
            env["preview"] = preview_env
        preview_env = env.get("preview")
        if not isinstance(preview_env, dict):
            fail("existing env.preview must be an object")
        preview_env["d1_databases"] = upsert_d1(
            preview_env.get("d1_databases"),
            binding,
            preview_id,
            args.preview_d1_name.strip(),
        )
    elif "preview" in env and isinstance(env.get("preview"), dict):
        preview_env = env["preview"]
        if isinstance(preview_env.get("d1_databases"), list):
            preview_env["d1_databases"] = upsert_d1(
                preview_env.get("d1_databases"),
                binding,
                "",
                args.preview_d1_name.strip(),
            )

    production_env = env.get("production")
    if isinstance(production_env, dict) and (
        production_id or args.production_d1_name
    ):
        production_env["d1_databases"] = upsert_d1(
            production_env.get("d1_databases"),
            binding,
            production_id,
            args.production_d1_name.strip(),
        )

    # If the env object became empty and was not from an existing config, drop it.
    if not env and not (args.existing_config and "env" in load_existing(args.existing_config)):
        config.pop("env", None)

    text = json.dumps(config, ensure_ascii=False, indent=2) + "\n"
    for token in ("__PROJECT_NAME__", "__COMPATIBILITY_DATE__"):
        if token in text:
            fail(f"template placeholder {token} was not replaced")

    effective_production = effective_d1_id(config, "production", binding)
    effective_preview = effective_d1_id(config, "preview", binding)
    if (not args.local_mode) and effective_production and effective_preview and effective_production.lower() == effective_preview.lower():
        fail("effective production and preview D1 bindings point at the same database")
    if args.require_production_d1 and not effective_production:
        fail(f"production D1 binding {binding} is required (pass --production-d1-id or preserve existing config)")
    if args.require_preview_d1 and not effective_preview:
        fail(f"preview D1 binding {binding} is required (pass --preview-d1-id or preserve existing config)")

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(text, encoding="utf-8")
    print(
        "CONFIG OK: "
        f"output={args.output} "
        f"compatibility_date={config.get('compatibility_date')} "
        f"production_d1={'present' if effective_production else 'absent'} "
        f"preview_d1={'present' if effective_preview else 'absent'} "
        f"local_mode={'yes' if args.local_mode else 'no'} "
        f"distinct={'local' if args.local_mode else ('yes' if (effective_production and effective_preview and effective_production.lower() != effective_preview.lower()) else ('n/a' if not (effective_production and effective_preview) else 'NO'))}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
