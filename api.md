# GTAmap API guide for AI agents

This guide is for automated clients that need to discover, read, or propose edits through the GTAmap website. Paths below are relative to the deployment origin. The canonical site is `https://gtamapdata.org`; a preview or local test uses its own origin. The machine-readable definition is published separately at [`/openapi.json`](/openapi.json); this page explains the operating contract and safe workflow.

> **Check availability before acting.** A static-only deployment does not expose the community API and may return 404 for `/api/community/*`. Always begin with `GET /api/community/status` and inspect `available`, `baseline_available`, `frozen`, the level-by-year `matrix`, and `community.writable` when present. Do not infer availability from this document.

## 1. Public discovery files (read-only, no account)

These are static files, not `/api/community/*` routes. They do not take query parameters.

| GET path | Content and use |
|---|---|
| `/api/v1/countries.json` | Generated country and territory directory: `schema_version`, `release_version`, `count`, and `countries[]` entries with `iso3`, names, `entity_type`, `page_url`, and `api_url`. An entry may represent a country or a region; check `entity_type`. |
| `/api/v1/countries/bra.json` | Generated release profile for Brazil (`BRA`), with `package.download_url`, `package.bytes`, `package.sha256`, and `levels` keyed by `"0"`–`"3"` containing `status`, `rows`, and `years`; follow an entry's `api_url` for another country or region. The English human-readable directory is `/countries/`. The same country and directory pages are also generated as static localized HTML routes `/countries/<lang>/` and `/countries/<lang>/<iso3>/` for `zh`, `ja`, `fr`, `ko`, `pt`, `de`, `hi` and `es`, with reciprocal canonical/hreflang links; the English `/countries/<iso3>/` path remains the x-default. API JSON keeps the original English `page_url` and raw `sources[].name` / `sources[].license` values; localization applies to HTML display only. Both API endpoints (directory and detail JSON), and the localized HTML routes, are generated into every staged site and are available on the current deployment. |
| `/catalog.json` | Machine-readable v1.1 file catalog: `version`, `updated`, `base_url`, `dataset_url`, `stats`, `geometry_crs`, `source_terms`, `checksum_manifest`, `verification_tables`, and `files[]`. Each file has `path`, `bytes`, `url`, `media_type`, and `geometry` (simplified web geometry, generalized tiles, or research package). Follow `files[].url` for downloads. |
| `/dataset.json` | Schema.org `Dataset` JSON-LD: title, version, temporal and spatial coverage, creator, citation, access conditions, and `distribution[]` with `contentUrl`, `encodingFormat`, and `contentSize`. |
| `/open-data/v1.1-assets.csv` | Public asset inventory (69 data rows at v1.1). Columns include `asset_id`, `category`, `release_path`, `canonical_url`, `media_type`, `bytes`, `sha256`, `availability`, and `verification_status`. Use it to choose and verify a downloadable asset. |
| `/open-data/v1.1-release-members.csv` | Complete member manifest (712 release members at v1.1; all carry SHA-256). The first line is a `#` metadata comment; the CSV header is on line 2. Columns include `path`, `bytes`, `sha256`, `n_rows`, `iso3`, `level`, and `years_covered`. |
| `/open-data/v1.1-country-packages.csv` | Country ZIP inventory (244 rows at v1.1): `iso3`, `entity_type`, `zip_bytes`, `zip_sha256`, `download_url`. Use this for whole-ZIP validation, not member-level hashes. |
| `/data/stats.json` | Release statistics: `version`, `generated`, `countries`, `country_zips`, `timeseries_rows`, `files`, `size_gb`, `anchors`, `levels`, `adm2_units_2025`, and related totals. |
| `/data/index.json` | Generated data-tree inventory: `generated` and `files[]` with `path` and `bytes`. It includes non-public research paths; use `catalog.json` for public download URLs. |
| `/open-data/v1.1-source-terms.csv` | Aggregated provenance/licence counts by `iso3`, `level`, `src_id`, `src_name`, `src_license`, and `rows`. Counts are an index, not a legal conclusion or a replacement for per-feature fields. |
| `/data/all_events.csv` | Public static change-event records (20,006 rows at v1.1) assembled from per-dataset event tables, with `dataset`, `event_id`, `effective_date`, `detail`, `source`, `legal_reference`, and related fields. Not community revision history; an event date can be a legal effective date or an observation date. |

The official static `_headers` policy specifies anonymous CORS with `Access-Control-Allow-Origin: *` for the generated country JSON endpoints, `/assets/country-coverage.json`, `/catalog.json`, `/dataset.json`, `/llms.txt`, `/openapi.json`, `/api.md`, the four public CSV tables above, `/data/index.json`, `/data/stats.json`, and the other listed public JSON/CSV assets under `/data/`. The country JSON rules also expose `Link`; the local Node preview does not apply `_headers`. Package URLs point to the separate data domain, whose CORS policy must be checked independently for browser downloads. Public downloads need no account. Web-map GeoJSON and PMTiles are simplified/generalized; use country packages for research-resolution geometry.

### Brazil: discovery, release evidence, and community reads

The generated directory and profiles describe the published release, including countries and regions. These endpoints are generated into every staged site and are available on the current deployment. Resolve root-relative `api_url` and `page_url` against the deployment origin; preserve the profile's absolute `package.download_url`, which points to the original package on the data domain. This standard-library example requests the BRA profile and reads the package and observed years directly from its JSON. Set `GTAMAP_BASE` to a deployment or staged preview that contains the generated files.

```python
import json
import os
from urllib.error import HTTPError
from urllib.parse import urljoin, urlencode
from urllib.request import urlopen

base = os.environ.get("GTAMAP_BASE", "https://gtamapdata.org").rstrip("/") + "/"

def get(path):
    with urlopen(urljoin(base, path), timeout=30) as response:
        return response.read().decode("utf-8-sig")

directory = json.loads(get("/api/v1/countries.json"))
bra = next(item for item in directory["countries"] if item["iso3"] == "BRA")
print("directory entry:", bra)
profile = json.loads(get(bra["api_url"]))  # /api/v1/countries/bra.json
package = profile["package"]
print("release:", profile["release_version"], "entity:", profile["entity_type"])
print("package:", urljoin(base, package["download_url"]), "bytes:", package["bytes"], "SHA-256:", package["sha256"])
for level, info in profile["levels"].items():
    print("ADM" + level, info["status"], "rows:", info["rows"], "observed years:", info["years"])

try:
    status = json.loads(get("/api/community/status"))
except HTTPError as error:
    if error.code != 404:
        raise
    status = {}  # Static preview has no community API.
if status.get("available") and status.get("matrix", {}).get("0", {}).get("2025", {}).get("available"):
    def community(path, params):
        return json.loads(get(path + "?" + urlencode(params)))
    scope = {"year": 2025, "level": 0}
    units = community("/api/community/units", {**scope, "q": "BRA", "limit": 10})
    print("BRA matches:", units)
    match = next((item for item in units["items"] if item.get("iso3") == "BRA"), None)
    if match:
        identity = {**scope, "id": match["unit_id"]}
        print("current unit:", community("/api/community/unit", identity))
        print("community history:", community("/api/community/history", identity))
    print("recent community revisions:", community("/api/community/recent", {**scope, "limit": 10}))
```

The package inventory gives a checksum for the entire ZIP; compare it with the SHA-256 of the downloaded bytes. The release member manifest provides separate hashes and `years_covered` for individual files. Coverage `years` are discrete observed snapshot years for each level, not an annual sequence or legal effective dates. `features`, `zero_rows_file`, and `no_file` distinguish populated, empty, and absent level files. Check the exact release and level before comparison; the community status matrix instead describes availability of simplified web layers and may cover fewer years.

Community `/units` merges the web baseline with community overlays; `/unit` defaults to the current effective version, while `version=0` requests the published web baseline when one exists. `/history` lists community revisions, and `/recent` lists latest community records across units; neither is the release change-event library. For published event evidence, follow `all_events.csv` and `events_summary.csv` in `/catalog.json` or `/open-data/v1.1-assets.csv`, and inspect source references and confidence in the relevant records. An event date may be a legal effective date or an observation date depending on its source; OSM dates can indicate when a change appeared in OSM, not when it legally took effect. Do not infer legal dates or continuous coverage from snapshot years or revision timestamps.

For development, run `python scripts/countries/build.py --source-root <site-root> --output-root <staging-dist>`, then run `GTAMAP_SITE_ROOT=<staging-dist> node scripts/preview_site.mjs` from the source checkout and open `http://127.0.0.1:8099/countries/` or set `GTAMAP_BASE=http://127.0.0.1:8099` for the example; use a separate staging directory, distinct from the source root. The builder generates country pages, JSON and sitemap only, so use a prepared staging site if other assets are needed; the Node preview serves static files and has no community API. For a standalone smoke build in an empty directory, validate with `python -I -B scripts/countries/verify.py --source-root <repo> --output-root <staging-dist> --allow-source-fallback`; strict verification (without that flag) expects a complete staged site tree with static assets and docs, as assembled by `scripts/deploy/build_pages_stage.ps1`. See [the staging guide](scripts/deploy/README.md).

## 2. Community read API

Anonymous `GET` endpoints. Responses are JSON, send `Cache-Control: no-store`, and include `Link: </openapi.json>; rel="service-desc"; type="application/json", </api.md>; rel="service-doc"; type="text/markdown"`. The seven public read routes (`status`, `health`, `context`, `units`, `unit`, `history`, `recent`) return `Access-Control-Allow-Origin: *` with `Access-Control-Expose-Headers: Link` (including error responses) and no credential allowance. `/api/community/me` and all POST routes are not CORS-enabled.

| GET path | Query | Returns |
|---|---|---|
| `/api/community/status` | none | `available`, `baseline_available`, `years`, `levels`, `matrix`, `view`, `frozen`, `version`, `generated`, `geometry_quality`, `anchors`, and `community: {storage, binding, storage_available, writable}`. `available` requires both the published baseline and community storage. `writable` means storage exists and the service is not frozen; it does not make every unit editable. |
| `/api/community/context` | `year` | A GeoJSON `FeatureCollection` of ADM0 locator features for that year (`level` 0 only). It is not a list of all units. |
| `/api/community/units` | `year`, `level`, optional `q`, optional `limit` | `{items: [...]}` of merged effective unit summaries. `q` is optional, max 100 characters; `limit` is 1–1000 (default 100). Items include `unit_id`, `name`, `iso3`, `version`, `snapshot_year`, `level`, `geometry_quality`, `origin` (`baseline` or `community`), `editable`, and sometimes `editable_reason` or `ambiguous`. No geometry is included. |
| `/api/community/unit` | `year`, `level`, `id`, optional `version` | One GeoJSON `Feature` plus `version`, `current_version`, `is_latest`, `geometry_quality`, `geometry_source`, `editable`, `editable_reason`, `frozen`, `has_baseline`, `unit_id`, `year`, `level`, `username`, `source_url`, `comment`, and `created_at`. `version` defaults to the current version; `version=0` reads the published baseline when it exists. |
| `/api/community/history` | `year`, `level`, `id` | `{items: [...]}` of community revisions, newest first. Items contain version/parent, author, timestamp, action, name, source, comment, `geometry_changed`, quality, geometry SHA-256, and changed fields. The v0 baseline is not an item; read it with `/api/community/unit?...&version=0`. |
| `/api/community/recent` | optional `year`, optional `level`, optional `limit` | `{items: [...]}` of recent effective community records (latest revision per unit), newest first. `limit` is 1–200 (default 20). No geometry is included. |
| `/api/community/health` | none | Service health object with `baseline.available`, `storage.available`, `storage.binding`, and `schema_version`; HTTP 503 when unavailable. |

`level` is `0` (ADM0), `1` (ADM1), or `2` (ADM2). A required query parameter is checked once; duplicate parameters are rejected with HTTP 400. `year` and `level` must be supported by `status.matrix`. All errors have the shape `{"error": "<code>", "message": "<text>"}`, with extra fields such as `current_version` on conflicts. Malformed/non-object JSON, duplicate object keys, non-finite numbers, or trailing data return 400 `invalid_json`; a POST without `Content-Type: application/json` returns 415 `unsupported_media_type`; unknown fields return 400 `unknown_field`; oversized requests return 413 `payload_too_large`.

Use `unit_id`, not names, as the identity key. List rows are summaries: call `/unit` for one feature or `/history` for revision metadata. `context` is the ADM0 locator collection; do not use it as a complete dataset or as a source of full research resolution geometry. The Cloudflare status includes `community: {storage, binding, storage_available, writable}`; local applicability here means a same-origin local Pages/Workerd-style deployment. An independent Python server may have compatibility differences and may omit that object; in that case its local fallback write check is `available && !frozen`, not the full Pages/Workerd status contract.

### Version and geometry semantics

- **Version matrix:** Read `status.years`, `status.levels`, and `status.matrix[level][year].available` before choosing a scope. `matrix` is a JSON object keyed by string levels (`"0"`, `"1"`, `"2"`), each keyed by string years. Each cell is an object; an unavailable cell has `"available": false` and a `reason` (for example `"not_published"`). The real shape is abridged as:
  ```json
  {"matrix": {
    "0": {"2000": {"available": true, "complete": true, "files": ["global_adm0_2000.geojson"]}, "2025": {"available": true, "...": "..."}},
    "1": {"2000": {"available": true, "complete": true, "files": ["global_adm1_2000.geojson"]}, "2025": {"available": true, "...": "..."}},
    "2": {"2000": {"available": false, "reason": "not_published"}, "2025": {"available": true, "files": ["global_adm2_2025_africa.geojson", "..."]}}
  }}
  ```
  In the current v1.1 view, ADM0 and ADM1 are published for 2000, 2010, 2020, and 2025; ADM2 is published for 2025 only. Do not assume every level exists for every year.
- **Versions:** `version=0` is the published baseline and exists only for a published unit. Community revisions start at `version=1`; a new custom unit starts at v1 and has no v0. `/unit` returns the latest by default; `/history` lists community revisions newest first. There is no API endpoint to delete a revision or roll back; submit a new revision instead.
- **Geometry quality:** `preview` is the simplified/clipped web baseline; `full` is a quality label for a complete source geometry when supplied as such; `community` is geometry accepted through the community edit API. The v1.1 web baseline currently reports `preview`. A complete `Polygon`/`MultiPolygon` submitted through `/changes` becomes `community`; omit `geometry` on an update to keep the existing geometry and quality. Preview geometry is not vertex-editable in the UI, but an API client can replace it with a complete polygon. Do not treat preview geometry as research resolution; country packages are the research geometry.
- **Geometry rules and size errors:** WGS 84 (EPSG:4326), positions as `[longitude, latitude]`; GeoJSON `Polygon` or `MultiPolygon`; every linear ring closed; no self-intersections, zero-area rings, or overlapping polygon interiors/parts. For the Pages/Workerd deployment, enforce at most 1,500,000 bytes of packed geometry, 5,000 polygons, 20,000 rings, 300,000 positions, and 2 MiB per complete HTTP request. **Invalid geometry returns 400 `invalid_geometry`; exceeding the Worker community-geometry limits (bytes, polygons, rings, or positions) returns 400 `geometry_too_large`; only a complete HTTP request body over 2 MiB returns 413 `payload_too_large`.**

## 3. Authentication and programmatic writes

Reads are anonymous. Register or log in to obtain a session cookie; writes are same-origin only. Access to an API is not authorization to change data: the write sample below is an isolated demo, and any real change to shared or production data requires explicit authorization from the user/data owner. Supply real credentials only from an environment variable or secret store.

- **Register:** `POST /api/community/register` with JSON `{"username": "...", "password": "..."}`. On success (HTTP 200) it creates the account, returns `{"username": "..."}`, and sets the session cookie immediately. Usernames are 3–32 characters matching `[A-Za-z0-9][A-Za-z0-9_.-]{2,31}`; passwords are 8–128 characters (at most 512 UTF-8 bytes) and must not be blank. Unknown fields are rejected.
- **Login:** `POST /api/community/login` with the same two fields. Success is HTTP 200 with `{"username": "..."}` and `Set-Cookie`. The cookie is `HttpOnly`, `SameSite=Lax`, `Path=/`, seven-day lifetime, and `Secure` on HTTPS. A browser manages the cookie; a Python client should use a cookie jar. `GET /api/community/me` returns `{"username": "..."}` or `{"username": null}` without CORS access.
- **Logout:** `POST /api/community/logout` accepts `{}` (an empty body with `Content-Type: application/json` is also allowed), clears the session cookie, and returns HTTP 200 `{}`. The same-origin rule still applies.
- **Write-origin rule:** every `POST` is checked for same-origin access. Send `Origin` (or `Referer`) equal to the deployment origin; if `Sec-Fetch-Site` is present it must be `same-origin` or `none`. Cross-site browser writes are rejected with 403. A Python client must set `Origin` explicitly. This is CSRF protection, not a substitute for the session cookie.
- **Changes:** `POST /api/community/changes` requires JSON fields `year`, `level`, `unit_id`, `expected_version`, `name`, `iso3`, `source_url`, `comment`, and optional `geometry`; unknown fields are rejected. `unit_id` must be present: either an existing string ID or explicit JSON `null` for a new unit. `source_url` must be an absolute `http(s)` URL; `comment` is 1–2000 characters. For an update, set `expected_version` to the version the client read. For a create, use `unit_id: null`, `expected_version: 0`, and include `geometry`. Success is HTTP 200 with `{"unit_id": "...", "version": N}`.
- **Concurrency:** `expected_version` is the optimistic lock. If another client has advanced the unit, the server returns 409 `version_conflict` with `expected_version`, `current_version`, and current metadata; it does not overwrite. Re-read `/unit`, merge deliberately, and submit again with the new version.
- **Idempotency (optional, recommended):** add the optional `Idempotency-Key` header to `/changes`. Allowed keys are 1–128 ASCII characters: first character alphanumeric, then letters, digits, `_`, `.`, `:`, or `-`. Keep one key for one logical request and reuse it for network retries with the same body. The same user/key/body returns the stored success; the same key with a different body returns 409 `idempotency_key_conflict`. Use a fresh key for a new logical edit. If omitted, retries are not deduplicated.
- **Protection:** CHN and TWN are always read-only; units with non-polygon protected geometry, ambiguous IDs, or a globally frozen service are also read-only. Check `editable`/`editable_reason` on `/unit` and namespace `community.writable` and `frozen` on `/status`. A rejected write returns 401 (no session), 403 (`cross_origin_forbidden`, `frozen_jurisdiction`, `protected_geometry`, `service_frozen`), 409 (conflict), 400/413 (validation/size), or 503 (dependency unavailable). There is no account role or admin bypass exposed by this API.

## 4. Runnable Python example

The example uses only the Python standard library. It first checks the read API and shows a summary search. The write block is disabled unless **both** a preview/local origin (`GTAMAP_WRITE_BASE`) and real account credentials (`GTAMAP_USERNAME`, `GTAMAP_PASSWORD`) are supplied from the environment. It accepts `GTAMAP_WRITE_BASE` only when it is exactly `https://community-online-preview.gtamap-7wu.pages.dev` or a loopback origin (`http://127.0.0.1:PORT`, `http://localhost:PORT`, or `https://...` loopback) with no userinfo, path, query, or fragment; production and other Pages origins are refused. It never embeds or prints a password. Use an isolated preview or a local test instance; do not use a shared production database. For a local unpublished example, register an account as described above and pass its values through the environment. The write block is a synthetic demonstration only; actual business edits require explicit authorization from the user/data owner for the target deployment and data.

A direct read-only HTTP check (set `GTAMAP_BASE` to the deployment origin if it is not production):

```sh
curl -sS -H 'Accept: application/json' "${GTAMAP_BASE:-https://gtamapdata.org}/api/community/status"
```

```python
#!/usr/bin/env python3
import json
import os
import sys
import uuid
from http.cookiejar import CookieJar
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPCookieProcessor, Request, build_opener


def call(opener, base, method, path, body=None, headers=None):
    h = {"Accept": "application/json", "User-Agent": "GTAmap-agent-example/1.0"}
    data = None
    if body is not None:
        h["Content-Type"] = "application/json"
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
    if headers:
        h.update(headers)
    req = Request(base + path, data=data, headers=h, method=method)
    try:
        with opener.open(req, timeout=20) as response:
            raw = response.read()
            return response.status, json.loads(raw) if raw else None
    except HTTPError as error:
        raw = error.read()
        return error.code, json.loads(raw) if raw else None


PREVIEW_ORIGIN = "https://community-online-preview.gtamap-7wu.pages.dev"


def allowed_write_origin(origin):
    if origin == PREVIEW_ORIGIN:
        return True
    parts = urlsplit(origin)
    return (
        parts.scheme in {"http", "https"}
        and parts.hostname in {"127.0.0.1", "localhost", "::1"}
        and parts.username is None and parts.password is None
        and not parts.path and not parts.query and not parts.fragment
    )


def main():
    write_base = os.environ.get("GTAMAP_WRITE_BASE", "").strip().rstrip("/")
    if write_base and not allowed_write_origin(write_base):
        sys.exit("GTAMAP_WRITE_BASE must be exactly the isolated preview origin "
                 "https://community-online-preview.gtamap-7wu.pages.dev or an "
                 "http(s) loopback origin without userinfo, path, query, or fragment.")
    base = (os.environ.get("GTAMAP_BASE") or write_base or "https://gtamapdata.org").rstrip("/")
    anon = build_opener()

    code, catalog = call(anon, base, "GET", "/catalog.json")
    print("catalog", code, catalog.get("version") if isinstance(catalog, dict) else None)

    code, status = call(anon, base, "GET", "/api/community/status")
    print("community", code, {k: status.get(k) for k in ("available", "baseline_available", "frozen")}
          if isinstance(status, dict) else status)
    if code != 200 or not isinstance(status, dict) or not status.get("available"):
        print("Community API is not available here; stopping before any write.")
        return

    query = urlencode({"year": 2025, "level": 0, "q": "FRA", "limit": 2})
    code, units = call(anon, base, "GET", "/api/community/units?" + query)
    print("units", code, [item["unit_id"] for item in units.get("items", [])] if code == 200 else units)

    if not write_base:
        print("Read-only run. Set GTAMAP_WRITE_BASE (preview or local test) to exercise a write.")
        return

    code, status = call(anon, write_base, "GET", "/api/community/status")
    if not isinstance(status, dict):
        sys.exit("Preview status is not JSON; stop.")
    community = status.get("community")
    writable = community.get("writable") if isinstance(community, dict) else (status.get("available") and not status.get("frozen"))
    if code != 200 or not writable or status.get("frozen"):
        sys.exit("This preview is not writable; stop.")

    username = os.environ.get("GTAMAP_USERNAME", "")
    password = os.environ.get("GTAMAP_PASSWORD", "")
    if not username or not password:
        sys.exit("Set GTAMAP_USERNAME and GTAMAP_PASSWORD for the preview account.")

    jar = CookieJar()
    auth = build_opener(HTTPCookieProcessor(jar))
    origin = {"Origin": write_base}
    code, body = call(auth, write_base, "POST", "/api/community/login",
                      {"username": username, "password": password}, origin)
    if code != 200:
        sys.exit("login failed: %s %s" % (code, body))

    # Creating a new custom unit: expected_version is 0 and geometry is required.
    # Reuse this key and the same body only when retrying this exact logical write.
    edit = {
        "year": 2025,
        "level": 0,
        "unit_id": None,
        "expected_version": 0,
        "name": "Agent demo polygon",
        "iso3": "FRA",
        "source_url": "https://example.org/agent-demo",
        "comment": "Isolated preview demo; not published data",
        "geometry": {
            "type": "Polygon",
            "coordinates": [[[2.0, 48.0], [2.0, 49.0], [3.0, 49.0], [3.0, 48.0], [2.0, 48.0]]]
        }
    }
    key = "agent-demo-" + uuid.uuid4().hex
    code, result = call(auth, write_base, "POST", "/api/community/changes", edit,
                        {**origin, "Idempotency-Key": key})
    print("change", code, result)
    if code == 200:
        query = urlencode({"year": 2025, "level": 0, "id": result["unit_id"]})
        code, unit = call(anon, write_base, "GET", "/api/community/unit?" + query)
        print("new unit", code, {k: unit.get(k) for k in
                                 ("unit_id", "version", "geometry_quality", "geometry_source")}
              if code == 200 else unit)


if __name__ == "__main__":
    main()
```

Run it read-only against a deployment (or the local preview) first:

```sh
GTAMAP_BASE=http://127.0.0.1:28791 python3 gtamap_agent_example.py
```

For an isolated preview write, use the exact preview origin and a real account from your environment/secret store, never from this file or a checked-in test fixture:

```sh
GTAMAP_WRITE_BASE=https://community-online-preview.gtamap-7wu.pages.dev \
GTAMAP_USERNAME='your-account' GTAMAP_PASSWORD='read-from-secret-store' \
python3 gtamap_agent_example.py
```

For a local loopback test, set `GTAMAP_WRITE_BASE` to that test server's origin instead (for example `http://127.0.0.1:PORT`, with no path, query, fragment, or userinfo).

The example creates a synthetic FRA ADM0 polygon only on the explicitly supplied preview/local origin. To update an existing unit instead, keep the same field contract, supply the existing `unit_id`, set `expected_version` to the version you just read, and omit `geometry` to preserve the current geometry (or send a complete polygon to replace it). A successful write is not a publication: read it back with `/unit` and `/history`, and treat community data separately from the published baseline.
