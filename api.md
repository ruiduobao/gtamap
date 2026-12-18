# GTAmap API guide for AI agents

This guide describes the Cloudflare Pages Functions contract, including local Wrangler/Workerd deployments. The older standalone `community/server.py` Python demo is not an equivalent implementation: routes, authentication, CORS, feedback and GitHub support can differ. Paths are relative to the deployment origin; production and each preview or local deployment must be checked separately. [`/openapi.json`](/openapi.json) describes the Pages contract; documentation does not establish online availability.

**License:** GTAmap project-created API documentation, metadata, catalog and software are licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Third-party and upstream data/geometry retain their source-specific licenses (for example GADM non-commercial/redistribution-restricted; OSM ODbL); per-feature `src_license` is authoritative, and no blanket CC BY applies to third-party data packages.

> **Check availability before acting.** A static-only deployment does not expose the community API and may return 404 for `/api/community/*`. Always begin with `GET /api/community/status` and inspect `available`, `baseline_available`, `frozen`, the level-by-year `matrix`, and `community.writable` when present. Feedback routes have their own `GET /api/community/feedback/status`; optional GitHub sign-in has `GET /api/community/github/status`. Do not infer availability from this document.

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
| `/open-data/coverage_latam2_addendum.csv` | Public 30-data-row addendum table (1,671 bytes; columns `snapshot_year,level,iso3,geom_origin,event_coverage,conf_grade,units`) mirroring the 712th release member `countries/coverage_latam2_addendum.csv` at `https://data.gtamapdata.org/data/packages/v1.1/countries/coverage_latam2_addendum.csv` (same SHA-256 `42bc0358fc20e7b1213e2951dee1b58246f4b1ada181a5a34feeaff6c82e974b`). The existing `open-data/v1.1-assets.csv` intentionally remains at 68 items; use this addendum link for the extra release member. |
| `/data/stats.json` | Release statistics: `version`, `generated`, `countries`, `country_zips`, `timeseries_rows`, `files`, `size_gb`, `anchors`, `levels`, `adm2_units_2025`, and related totals. |
| `/data/index.json` | Generated data-tree inventory: `generated` and `files[]` with `path` and `bytes`. It includes non-public research paths; use `catalog.json` for public download URLs. |
| `/open-data/v1.1-source-terms.csv` | Aggregated provenance/licence counts by `iso3`, `level`, `src_id`, `src_name`, `src_license`, and `rows`. Counts are an index, not a legal conclusion or a replacement for per-feature fields. Blank/`NULL` `src_license` values are preserved as `NULL` and never imputed; do not fabricate aggregate totals or statistical coverage from this table. |
| `/open-data/v1.1-country-year-coverage.csv` | Release-gated v1.1 static CSV for country-package coverage with header `iso3,level,year,features` (`level` uses `ADM0`–`ADM3`; package snapshot years span the 1986–2026 union, with 89 entities having a single snapshot; `features` is the row/feature count). `year` is a package snapshot label/lookup key, not necessarily an actual observation, and does not establish the geometry acquisition year; the v1.1 release label/date (2026-09-29) does not prove an independent annual survey, and the four anchor years (2000, 2010, 2020, 2025) are not same-year measurements. Release validation must confirm the file exists before it is treated as online. |
| `/open-data/v1.1-country-year-provenance.csv` | Release-gated v1.1 static CSV with geometry provenance evidence, header `iso3,level,year,geom_origin,src_vintage,features` (`level` uses `ADM0`–`ADM3`). Use it to distinguish official/original, GADM fallback, OSM, dissolved variants and `current_carried_back` geometry; never treat the release date, `year` or a listed coverage row as the actual geometry year or a legal effective date. Release validation must confirm the file exists before it is treated as online. |
| `/assets/data/raw-geometry/v1/index.json` | Release-gated client-side full-resolution raw-geometry index contract (not an `/api/community/*` route), emitted by `scripts/site_data/build_raw_geometry_index.py`: top-level `v:1`, `scope:"country_native"`, `generated`, `crs:"EPSG:4326"`, `zipUrlBase`, `indexBase:"assets/data/raw-geometry/v1/"`, `levels`, `countries` and flat `files[]` entries with `path` (`adm{0,1,2}/{year}/{ISO3}.json`), `level` (`adm0`/`adm1`/`adm2`), `year`, `scope`, `iso3`, `units`, `bytes` and `bbox`. Each shard JSON declares `v`, `scope`, `level`, `year`, `snapshotYear`, `sourceYear`, `yearBasis`, `iso3`, `name`, `zipUrl`, `parquetMember`, `parquetStart`, `parquetLength`, `memberCrc`, `crs` (`EPSG:4326`), `compression`, `nullCount`, `nullGeometryUnits`, `bbox`, `groups[]` (`rowGroup`, `geometryOffset`, `geometryLength`, `numValues`, …) and `units[]` (`unit_id`, `iso3`, `name`, `bbox`, `g`, `r`). `year`/`snapshotYear`/`sourceYear` are package snapshot lookup labels, not a separate geometry acquisition year. The index and every referenced shard must exist and pass release validation; the web client reads public country ZIP members from the data domain and remains subject to those packages' layered terms. |
| `/assets/data/feature-provenance/v1/{ISO3}.json` | Per-country original-source provenance index for CID matching of real source fields; the v1.1 release contains 244 files with actual uppercase ISO3 filenames (for example `/assets/data/feature-provenance/v1/BRA.json`). Top-level object has `v: 1`, uppercase `iso3`, `scope: "country_native"`, `sources[]` (records carrying `geom_origin`, `date_precision`, `src_id`, `src_name`, `src_url`, `src_license`, `src_vintage`, `src_type`, `conf_grade`, `conf_note`), and `snapshots` keyed by an actual snapshot such as `"adm1/2025"`, each containing `default` (integer), `overrides` (object), `units` (integer) and `memberCrc` (integer). Based on actual snapshots; it does not replace per-feature `src_vintage` or other `src_*` fields from the package (those remain authoritative), and upstream source terms still apply. 404 means unavailable in a deployment. |
| `/assets/data/global-adm0/v1/index.json` | Static global ADM0 geometry locator index with `v: 1`, `scope: "CN_standard"` and `years` for the four published global ADM0 GeoParquet objects (`2000`, `2010`, `2020`, `2025`); each year provides `url`, `bytes`, `sha256` and `units[]` (`iso3`, `unit_id`, `rowGroup`, `rowWithinGroup`, `geometryOffset`, `geometryLength`, `numValues`, `properties`). It is built only from those four global ADM0 objects, mixes no country-package geometry, fabricates no bbox, and does not establish automatic coverage for every region; a year is available only when present in `years`. |
| `/assets/data/global-detail-policy.json` | Static fail-closed detail policy with `v: 1`, `allowed` (mapping of level/year keys such as `adm0/2000` to approved ISO3 lists) and `audit`. Only combinations explicitly listed in `allowed` are approved for global detail; it is not automatic coverage of all regions, and unapproved layers/countries must be treated as blocked/unavailable. |
| `/assets/data/equal-earth/v1/index.json` | Public manifest for the native EPSG:8857 (WGS 84 / Equal Earth Greenwich) map, with versioned chunks under `/data/equal-earth/v1.1/`. Top level: `schema: 1`, `tile_format: "MVT"`, `data_version: "v1.1"`, `projection: "EPSG:8857"`, `tile_grid` (`extent`: `[-20037508.342789244, -20037508.342789244, 20037508.342789244, 20037508.342789244]` in EPSG:8857 metres, `tile_size: 256`, `minzoom: 0`, `maxzoom: 8`) and `files[]` (`key`, `level`, `year`, optional `continent`, `unit_count`, EPSG:4326 `bbox` (`null` when `empty_placeholder`), `empty_placeholder`, `source_sha256`, `file_size`, `sha256`, `chunk_size: 1048576`, `chunks[]` with relative `path` `chunks/<key>/<nnnn>.bin`, `size` and `sha256`). Chunk paths resolve against `/data/equal-earth/v1.1/` (non-final chunks are 1 MiB); the map client validates projection, grid, sizes and SHA-256. Display tiles derive from the frozen web overview (`source_sha256`); GIS release packages remain EPSG:4326. The 17 legacy offline PMTiles under `/data/pmtiles/map/` are not part of this manifest and remain EPSG:3857 (Web Mercator). Static file, no query parameters, no API route; 404 means unavailable. |
| `/open-data/v1.1-unit-identity-audit.csv` | Static research-audit CSV: header `record_type,category,status,severity,iso3,level,year,year_related,unit_id,code,name,parent_unit_id,parent_name,count,detail,verified_mapping`. Contains audit scope/coverage summaries and unit-identity findings, including cross-level duplicate `unit_id` evidence (for example FRA); use the canonical join key `(scope, iso3, level, snapshot_year, unit_id)` and do not treat `unit_id` alone as globally unique. Public static file; no write API; 404 means unavailable. |
| `/open-data/v1.1-temporal-quality.csv` | Static research-audit CSV: header `iso3,level,year,metric,value`. `level` uses `ADM0`–`ADM3`; `year` is `0` for entity-level metrics or a package snapshot year for snapshot-level metrics; `metric` is a named count/reconciliation indicator (for example `feature_count`, `snapshot_year_count`, `anchor_year_missing`, `same_calendar_year_features`) and `value` is numeric. This is an audit table, not a substitute for per-feature provenance or `src_vintage`. Public static file; no write API; 404 means unavailable. |
| `/open-data/v1.1-geometry-quality.csv` | Static research-audit CSV recording per-package/level/snapshot geometry scan evidence and flags; header includes `scan_scope`, `iso3`, `level`, `year`, `parquet_member`, `rows`, `geometry_checked_rows`, WKB/ring/collection and GEOS check counts, bbox/CRS/metadata flags, vertex/key checks, anomaly identifiers and `coverage_match`/`manifest_rows_match`/`expected_year_listed`. It is audit evidence, not a fabricated total or complete coverage guarantee; skipped GEOS checks remain explicit. Public static file; no write API; 404 means unavailable. |
| `/open-data/v1.1-parent-corrections.csv` | Static research-audit correction table (`record_type=parent_correction`): header includes `correction_id`, `release_version`, `table_version`, `iso3`, `level`, `snapshot_year`, `unit_id`, `code`, `name`, `parent_name`, `field`, `old_value`, `new_value`, `match_key`, target fields, geometry evidence hashes, `evidence_members`, `source_modified` and `status`. Rows record verified parent corrections for a future release with `source_modified=false` and status `verified_correction_for_future_release_not_applied_to_frozen_v1.1`; they do not modify the frozen v1.1 or imply a new R2 URL. Public static file; no write API; 404 means unavailable. |
| `/open-data/v1.1-global-adm1-corrections.csv` | Static global ADM1 PRI correction record CSV (four anchor rows: 2000/2010/2020/2025); header includes `correction_id`, `release`, `layer`, `anchor_year`, `iso3`, `unit_id`, `unit_name`, `issue_code`, `action`, `source_rows_before`, `kept_rows`, `removed_rows`, `missing`, kept-source evidence, source/corrected paths/bytes/SHA-256, `affected_web_file`, web feature counts, verification/country-member evidence, cross-ISO overlap fields and bilingual notes. Records the verified same-unit PRI time correction (kept rows 0/0/1/1); original v1.1 packages remain v1.1, no new R2 URL is assumed, and USA Puerto Rico (u_222853f1568c) is separate from PRI (u_90e016649460) and must not be summed across ISO. Public static file; no write API; 404 means unavailable. |
| `/open-data/v1.1-global-overlap.csv` | Static research-audit overlap/deduplication table: header includes `overlap_group_id`, `snapshot_year`, `level`, `iso3`, `unit_id`, `name`, `parent_unit_id`, `area_km2`, `source_file`, `source_row_index`, `row_key`, `original_role`, `overlap_granularity`, `overlap_relation`, `stat_keep_flag`, `stat_dedup_scope`, counterpart fields, group counts, `attribute_evidence`, `geometry_evidence`, `spatial_assertion` and `notes`. Flags are statistical deduplication guidance only; they do not change ownership or original ISO3 files, and do not justify invented sums or complete coverage claims. Public static file; no write API; 404 means unavailable. |
| `/data/all_events.csv` | Public static change-event records (20,006 rows at v1.1) assembled from per-dataset event tables, with `dataset`, `event_id`, `effective_date`, `detail`, `source`, `legal_reference`, and related fields. Not community revision history; an event date can be a legal effective date or an observation date. |

The official static `_headers` policy specifies anonymous CORS with `Access-Control-Allow-Origin: *` for the generated country JSON endpoints, `/assets/country-coverage.json`, `/catalog.json`, `/dataset.json`, `/llms.txt`, `/openapi.json`, `/api.md`, the four previously published public CSV tables above, `/data/index.json`, `/data/stats.json`, `/assets/data/equal-earth/v1/index.json`, `/data/equal-earth/*`, and the other listed public JSON/CSV assets under `/data/`. The country JSON rules also expose `Link`; the local Node preview does not apply `_headers`. Package URLs point to the separate data domain, whose CORS policy must be checked independently for browser downloads. Public downloads need no account. Web-map GeoJSON and PMTiles are simplified/generalized; the `/map` view uses native EPSG:8857 Equal Earth display tiles from `/assets/data/equal-earth/v1/index.json` (chunks under `/data/equal-earth/v1.1/`), while the 17 legacy offline PMTiles under `/data/pmtiles/map/` remain EPSG:3857; use country packages for research-resolution geometry. Full-resolution ("raw") vector geometry is not an `/api/community/*` route: the web client reads the public country ZIP members from the data domain and remains subject to those packages' layered terms; API and preview layers return simplified preview geometry; the `/map` selection/export path uses the verifiable release-precision geometry, with ADM0 defaulting to the global `CN_standard` scope, `country_native` original geometry on explicit request where applicable, and ordinary ADM1/ADM2 following the existing detail policy, while the simplified preview remains the fallback when that release geometry is unavailable or policy-restricted.

> **Release-gated assets:** `/open-data/v1.1-country-year-coverage.csv`, `/open-data/v1.1-country-year-provenance.csv` and `/assets/data/raw-geometry/v1/index.json` (plus the shard JSON files it references) are part of this release's contract, but they must exist in the staged release and pass release validation before being advertised as online. A 404 means unavailable, not empty data. Browser CORS for the two new CSVs and the raw index depends on the deployed `_headers` policy and is not implied by the older four-table policy. Do not claim these files or raw geometry are live until validation confirms them; their release label/date (2026-09-29) is not a geometry acquisition/vintage date.

> **Global ADM1 PRI erratum:** The v1.1 global ADM1 anchor files contain a verified PRI duplication defect (`unit_id u_90e016649460`). The public deterministic correction script is https://github.com/ruiduobao/gtamap/blob/main/scripts/site_data/correct_global_adm1.py (kept rows 0/0/1/1 for 2000/2010/2020/2025). Correction records are in `/open-data/v1.1-global-adm1-corrections.csv`; original v1.1 packages remain version v1.1, and no new R2 URL is assumed. The separate USA ADM1 entity `u_222853f1568c` ("Puerto Rico") and PRI unit `u_90e016649460` overlap spatially and must not be double-counted.

### Brazil: discovery, release evidence, and community reads

The generated directory and profiles describe the published release, including countries and regions. These endpoints are generated into every staged site and are available on the current deployment. Resolve root-relative `api_url` and `page_url` against the deployment origin; preserve the profile's absolute `package.download_url`, which points to the original package on the data domain. This standard-library example requests the BRA profile and reads the package and its package snapshot years directly from its JSON. Set `GTAMAP_BASE` to a deployment or staged preview that contains the generated files.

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
    print("ADM" + level, info["status"], "rows:", info["rows"], "snapshot years:", info["years"])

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

The package inventory gives a checksum for the entire ZIP; compare it with the SHA-256 of the downloaded bytes. The release member manifest provides separate hashes and `years_covered` for individual files. Coverage `years` are discrete package snapshot years for each level (not necessarily actual observations), not an annual sequence or legal effective dates; the 1986–2026 span is a union across packages, 89 entities have a single snapshot, and the four anchor years (2000, 2010, 2020, 2025) are not same-year measurements. `features`, `zero_rows_file`, and `no_file` distinguish populated, empty, and absent level files. Check the exact release and level before comparison; the community status matrix instead describes availability of simplified web layers and may cover fewer years.

Community `/units` merges the web baseline with community overlays; `/unit` defaults to the current effective version, while `version=0` requests the published web baseline when one exists. `/history` lists community revisions, and `/recent` lists latest community records across units; neither is the release change-event library. For published event evidence, follow `all_events.csv` and `events_summary.csv` in `/catalog.json` or `/open-data/v1.1-assets.csv`, and inspect source references and confidence in the relevant records. An event date may be a legal effective date or an observation date depending on its source; OSM dates can indicate when a change appeared in OSM, not when it legally took effect. Do not infer legal dates or continuous coverage from snapshot years or revision timestamps.

For development, run `python scripts/countries/build.py --source-root <site-root> --output-root <staging-dist>`, then run `GTAMAP_SITE_ROOT=<staging-dist> node scripts/preview_site.mjs` from the source checkout and open `http://127.0.0.1:8099/countries/` or set `GTAMAP_BASE=http://127.0.0.1:8099` for the example; use a separate staging directory, distinct from the source root. The builder generates country pages, JSON and sitemap only, so use a prepared staging site if other assets are needed; the Node preview serves static files and has no community API. For a standalone smoke build in an empty directory, validate with `python -I -B scripts/countries/verify.py --source-root <repo> --output-root <staging-dist> --allow-source-fallback`; strict verification (without that flag) expects a complete staged site tree with static assets and docs, as assembled by `scripts/deploy/build_pages_stage.ps1`. See [the staging guide](scripts/deploy/README.md).

## 2. Community read API

Anonymous `GET` endpoints. Responses are JSON, send `Cache-Control: no-store`, and include `Link: </openapi.json>; rel="service-desc"; type="application/json", </api.md>; rel="service-doc"; type="text/markdown"`. The seven public read routes (`status`, `health`, `context`, `units`, `unit`, `history`, `recent`) return `Access-Control-Allow-Origin: *` with `Access-Control-Expose-Headers: Link` (including error responses) and no credential allowance. `/api/community/me` and all POST routes are not CORS-enabled. Feedback submissions are private same-origin routes documented in section 4 and are never CORS-enabled.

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

Use the canonical join key `(scope, iso3, level, snapshot_year, unit_id)`, not names; never join on `unit_id` alone because the same `unit_id` can occur at different levels (for example `FRA` has cross-level duplicate IDs). List rows are summaries: call `/unit` for one feature or `/history` for revision metadata. `context` is the ADM0 locator collection; do not use it as a complete dataset or as a source of full research resolution geometry. The Cloudflare status includes `community: {storage, binding, storage_available, writable}`. Local applicability means a same-origin Pages/Workerd deployment such as Wrangler local; the standalone Python demo is not contract-equivalent and must not be used to verify Pages behavior.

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
- **Snapshot year vs geometry year:** `snapshot_year` (and the `year` column of the two release-gated country-year CSVs) is a package snapshot label/lookup key, not necessarily an actual observation; the v1.1 release label/date (2026-09-29) is not the geometry acquisition year and does not prove an independent annual survey or same-year measurement. The 1986–2026 span is the union of package snapshot years, 89 entities have a single snapshot, and the four anchor years (2000, 2010, 2020, 2025) are not same-year measurements. Use `geom_origin`/`src_vintage` from features and the release-gated country-year coverage/provenance CSVs; never turn a snapshot year into a legal effective date or treat `current_carried_back` geometry as a historical observation.
- **Feature provenance index:** `/assets/data/feature-provenance/v1/{ISO3}.json` (uppercase real ISO3; 244 files) supports CID matching against actual snapshot source fields through `default`/`overrides`/`units`/`memberCrc` under `snapshots` such as `adm1/2025`. It is based on actual snapshots and does not replace per-feature `src_vintage` or other package `src_*` provenance fields.
- **Global ADM0 and detail policy scope:** `/assets/data/global-adm0/v1/index.json` covers only the four published global ADM0 GeoParquet objects (`2000`, `2010`, `2020`, `2025`, `scope: "CN_standard"`) and mixes no country-package geometry; `/assets/data/global-detail-policy.json` is a fail-closed allowlist (`allowed` by `level/year` to approved ISO3 lists). Neither guarantees automatic coverage of all regions; unapproved combinations are blocked/unavailable.
- **Geometry rules and size errors:** WGS 84 (EPSG:4326), positions as `[longitude, latitude]`; GeoJSON `Polygon` or `MultiPolygon`; every linear ring closed; no self-intersections, zero-area rings, or overlapping polygon interiors/parts. For the Pages/Workerd deployment, enforce at most 1,500,000 bytes of packed geometry, 5,000 polygons, 20,000 rings, 300,000 positions, and 2 MiB per complete HTTP request. **Invalid geometry returns 400 `invalid_geometry`; exceeding the Worker community-geometry limits (bytes, polygons, rings, or positions) returns 400 `geometry_too_large`; only a complete HTTP request body over 2 MiB returns 413 `payload_too_large`.**

## 3. Authentication and programmatic writes

Reads are anonymous. Register or log in to obtain a session cookie; writes are same-origin only. Access to an API is not authorization to change data: the write sample below is an isolated demo, and any real change to shared or production data requires explicit authorization from the user/data owner. Supply real credentials only from an environment variable or secret store.

- **Register:** `POST /api/community/register` accepts JSON with `password` plus `email` and/or `username`; at least one of `email`, `username` is required, and unknown fields are rejected. Supplying `email` registers an unverified login identifier; `username` is optional and, if omitted, the server generates a public handle such as `user_1a2b3c4d`. Usernames are 3–32 characters matching `[A-Za-z0-9][A-Za-z0-9_.-]{2,31}`; emails are NFKC-normalized, trimmed, lowercased, at most 254 characters, and must be a conventional address; both must be unique case-insensitively. Passwords are 8–128 characters (at most 512 UTF-8 bytes), must not be blank, and new registrations reject common/weak passwords. No verification message is sent and there is no email-based recovery. Success is HTTP 200 with `{"username": "..."}` (the public handle; the email is never echoed) and sets the session cookie immediately.
- **Login:** `POST /api/community/login` accepts JSON with `password` plus exactly one of `email`, `username`, or `identifier`; `identifier` is treated as an email when it contains `@` and as a username otherwise. Supplying more than one identity field is rejected with 400 `invalid_request`. Email and username accounts both work, and existing legacy username accounts keep signing in by username; registering an email never merges with or takes over an existing username. Success is HTTP 200 with `{"username": "..."}` (public handle only) and `Set-Cookie`; the email is never returned. The cookie is `HttpOnly`, `SameSite=Lax`, `Path=/`, seven-day lifetime, and `Secure` on HTTPS. A browser manages the cookie; a Python client should use a cookie jar. `GET /api/community/me` returns `{"username": "..."}` or `{"username": null}` without CORS access.
- **Logout:** `POST /api/community/logout` accepts `{}` (an empty body with `Content-Type: application/json` is also allowed), clears the session cookie, and returns HTTP 200 `{}`. The same-origin rule still applies.
- **Rate limits:** Registration and login are rate-limited in D1 using private keyed HMAC-SHA-256 bucket keys (server-side private secret; never raw emails, usernames, or IPs); login counts both identity and client IP, registration counts client IP, over a 15-minute window by default. Exceeding a limit returns HTTP 429 `{"error": "rate_limited", ...}` with a `Retry-After` header in seconds.
- **Write-origin rule:** every `POST` is checked for same-origin access. Send `Origin` (or `Referer`) equal to the deployment origin; if `Sec-Fetch-Site` is present it must be `same-origin` or `none`. Cross-site browser writes are rejected with 403. A Python client must set `Origin` explicitly. This is CSRF protection, not a substitute for the session cookie.
- **Changes:** `POST /api/community/changes` requires JSON fields `year`, `level`, `unit_id`, `expected_version`, `name`, `iso3`, `source_url`, `comment`, and optional `geometry`; unknown fields are rejected. `unit_id` must be present: either an existing string ID or explicit JSON `null` for a new unit. `source_url` must be an absolute `http(s)` URL; `comment` is 1–2000 characters. For an update, set `expected_version` to the version the client read. For a create, use `unit_id: null`, `expected_version: 0`, and include `geometry`. Success is HTTP 200 with `{"unit_id": "...", "version": N}`.
- **Concurrency:** `expected_version` is the optimistic lock. If another client has advanced the unit, the server returns 409 `version_conflict` with `expected_version`, `current_version`, and current metadata; it does not overwrite. Re-read `/unit`, merge deliberately, and submit again with the new version.
- **Idempotency (optional, recommended):** add the optional `Idempotency-Key` header to `/changes`. Allowed keys are 1–128 ASCII characters: first character alphanumeric, then letters, digits, `_`, `.`, `:`, or `-`. Keep one key for one logical request and reuse it for network retries with the same body. The same user/key/body returns the stored success; the same key with a different body returns 409 `idempotency_key_conflict`. Use a fresh key for a new logical edit. If omitted, retries are not deduplicated.
- **Protection:** CHN and TWN are always read-only; units with non-polygon protected geometry, ambiguous IDs, or a globally frozen service are also read-only. Check `editable`/`editable_reason` on `/unit` and namespace `community.writable` and `frozen` on `/status`. A rejected write returns 401 (no session), 403 (`cross_origin_forbidden`, `frozen_jurisdiction`, `protected_geometry`, `service_frozen`), 409 (conflict), 400/413 (validation/size), or 503 (dependency unavailable). There is no account role or admin bypass exposed by this API.

### Optional GitHub sign-in

GitHub OAuth sign-in is optional and becomes available only after both deployment configuration and D1 migrations are applied. `GET /api/community/github/status` returns `{"enabled": false}` with HTTP 200 unless all of these are available: `COMMUNITY_GITHUB_CLIENT_ID`, `COMMUNITY_GITHUB_CLIENT_SECRET` (keep it in Pages secrets, never in the repository), `COMMUNITY_PUBLIC_ORIGIN` set to the exact HTTPS site origin (production: `https://gtamapdata.org`), and the D1 migrations including `github_identities` and `github_oauth_states`. When unavailable, `GET /api/community/github/start`, the canonical callback `GET /api/auth/callback/github`, and the retired legacy callback wrapper return 404 and the frontend hides the button. Do not claim GitHub sign-in is active for a deployment until `status` reports `enabled: true`.

All four GitHub routes are GET only (other methods return 405 `method_not_allowed` with `Allow: GET`), send `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`, and never send CORS headers. `status` returns HTTP 200 `{"enabled": false}` when configuration/migrations are unavailable or the request is not on the configured HTTPS origin. When configuration/migrations are unavailable, `start`, the canonical callback and the legacy wrapper return 404; otherwise a mismatched or non-HTTPS origin returns 403 `invalid_origin` (start also returns 403 `cross_origin_forbidden` for cross-site initiation).

Register the GitHub OAuth App callback URL as `https://gtamapdata.org/api/auth/callback/github` (or the exact configured HTTPS origin plus `/api/auth/callback/github`) before enabling. The legacy `/api/community/github/callback` route is retired pre-cutover compatibility: it never exchanges codes or consumes state, only clears the legacy state cookie and redirects existing attempts to `/login?github_error=state` so they restart on the canonical callback. New integrations use the canonical callback.

- **Start:** `GET /api/community/github/start` is same-origin only. It accepts at most one `next` query parameter containing a same-site relative URL (an absolute path beginning with `/`, for example `/map?year=2025#focus`); the server safely normalizes it—preserving query and fragment while rejecting other origins, protocol-relative or backslash values, control characters, dot-segment escapes, encoded `/api` and `/login` routes, and values over 2048 characters—and uses `/community` when `next` is absent, duplicated, or invalid. It creates a short-lived one-time state plus PKCE S256 verifier, stores the normalized return path with the canonical callback URI, sets the `Secure`, `HttpOnly`, `SameSite=Lax` `rdb_community_github_state` cookie with `Path=/api/auth/callback/github`, and redirects (302) to GitHub's authorize endpoint with `redirect_uri=https://<origin>/api/auth/callback/github`. A missing, duplicated, over-2048-character or unsafe `next` falls back to `/community` instead of returning 400. No email scope is requested.
- **Callback (canonical):** `GET /api/auth/callback/github` (production URL `https://gtamapdata.org/api/auth/callback/github`) validates and atomically consumes the one-time state with the browser-bound cookie only when the stored redirect URI is this canonical callback, exchanges the code with the PKCE verifier using that same callback URI, and reads only GitHub's numeric user id. It creates or reuses a user linked via `github_identities` (new public handle `gh_<12 hex>`), sets the normal session cookie, clears the state cookie, and returns 302 to the normalized `next` target (default `/community`); failures return 302 to `/login?github_error=denied|state|provider|storage`—preserving the safe normalized target as `&next=` when a valid state was consumed and it differs from `/community`—and clear the state cookie. It never requests, reads or stores email and never merges an existing account. Pre-cutover state rows bound to the old callback URI are rejected without consumption.
- **Legacy callback compatibility:** `GET /api/community/github/callback` remains only as a retired wrapper for old callback URLs. When configuration and migrations are usable it clears only the legacy `Path=/api/community/github` state cookie and returns 302 to `/login?github_error=state`; it performs no code exchange, GitHub request, state consumption or session creation, so an existing authorization attempt must restart from `/api/community/github/start`. Existing register/login/logout/session APIs are unchanged.

## 4. Feedback and clue submissions (private, no CORS)

Feedback/clue routes live under `/api/community/feedback` (both `/api/community/feedback` and a trailing slash are accepted; subpath trailing slashes are normalized). They are same-origin/private API routes, not public community reads: no `Access-Control-Allow-Origin`, no CORS preflight, and responses use `Cache-Control: no-store`. JSON responses include the standard discovery `Link`. All `POST` routes enforce the same-origin rule. Errors use the same `{"error","message", ...}` shape.

Start with `GET /api/community/feedback/status`. It never writes and returns `available`, `initialized`, `authenticated`, `username`, `can_review`, `limits`, `allowed_extensions`, `types` and `levels`. `available` requires the `COMMUNITY_DB` binding, base `meta.schema_version=1` and an unfrozen service; `initialized` reports whether the feedback tables exist; `can_review` is true only for an available, initialized deployment and a valid session whose `users.id` is explicitly listed in D1 `feedback_admins`. No email is ever returned. Limits are `max_files=3`, `max_file_bytes=4194304`, `max_total_bytes=8388608`, `chunk_size=524288`, `max_chunks_per_file=8`, `max_description_chars=5000`, `upload_ttl_seconds=86400`. Allowed extensions: `png`, `jpg`, `jpeg`, `webp`, `gif`, `pdf`, `txt`, `csv`, `json`, `geojson`, `zip`; feedback types: `data_error`, `missing`, `boundary`, `attribute`, `feature`, `other`; levels: `adm0`, `adm1`, `adm2`.

### Uploading attachments (chunked, private)

Attachments are optional (0–3 per submission) and uploaded directly before submitting:

1. `POST /api/community/feedback/uploads` — JSON max 256 KiB: `{"filename": "...", "size_bytes": N, "content_type": "...", "sha256": "..."}` (`content_type` and `sha256` optional). The filename is 1–120 characters, NFC/trimmed, with no path separators or control characters, and its extension must be allowlisted; `size_bytes` is 1–4194304. Response 201: `{"upload_id":"up_<24 hex>","upload_token":"...","chunk_size":524288,"chunk_count":N,"status":"init","expires_at":"..."}`. Retain `upload_token` privately; it is returned only here and stored hashed by the server.
2. `POST /api/community/feedback/uploads/{upload_id}/chunks/{index}` — header `X-Upload-Token: <upload_token>`; `Content-Type: application/octet-stream` is required; optional `X-Chunk-SHA256` (64 hex). The body is the raw binary chunk (not multipart/JSON/base64); `index` is 0-based. Every non-final chunk must be exactly 524,288 bytes; the final chunk is the remainder (1–524,288 bytes). Re-sending the same index overwrites it idempotently. Response 200: `{"upload_id","index","received_chunks","chunk_count","status":"uploading"}`.
3. `GET /api/community/feedback/uploads/{upload_id}` — header `X-Upload-Token`; returns progress including `received_indexes` so a client can resume by sending only missing indexes.
4. `POST /api/community/feedback/uploads/{upload_id}/complete` — header `X-Upload-Token`; body `{}` (or empty body with `Content-Type: application/json`). Verifies all chunks, chunk sizes, per-chunk and whole-file SHA-256, and magic-byte/UTF-8/JSON content rules, then marks `status: "ready"`. Idempotent when already ready. Errors include 409 `upload_incomplete`, 422 `checksum_mismatch`, 422 `invalid_file_content`, 410 `upload_expired`.
5. `POST /api/community/feedback/uploads/{upload_id}/abort` — header `X-Upload-Token`; body `{}`; deletes pending metadata/chunks and returns `{"upload_id","status":"aborted"}`. An attached upload cannot be aborted (409 `upload_already_attached`).

Uploads are private and expire after 24 hours. They are subject to per-client private keyed HMAC quotas and global capacity; over limit returns 429 `rate_limited` or `capacity_reached` with `Retry-After`.

### Submitting and reading a receipt

`POST /api/community/feedback` (also accepts a trailing slash) requires both headers:

- `Idempotency-Key: <1–128 chars, [A-Za-z0-9][A-Za-z0-9_.:-]*>`
- `X-Receipt-Token: <32–128 chars from [A-Za-z0-9_-]>` — generated by the client from at least 32 cryptographically random bytes (for example base64url) once per draft and kept locally. It is accepted only in this header, never in a query parameter or logs; the server stores only its SHA-256 and never returns the receipt token.

JSON body max 256 KiB (unknown fields rejected):

| Field | Requirement |
|---|---|
| `feedback_type` | Required: `data_error`, `missing`, `boundary`, `attribute`, `feature`, `other`. |
| `description` | String 0–5000 chars; non-empty required for text-only submissions; may be empty/omitted for file-only. |
| `attachments` | Optional array 0–3 of `{"upload_id":"up_...","upload_token":"..."}`; each upload must be ready, unexpired and token-matching. |
| `consent` | Required `true`. |
| `iso3` | Optional 3 uppercase letters. |
| `country` | Optional string 1–100 chars. |
| `level` | Optional `adm0`, `adm1`, `adm2` (empty string/null treated as null). |
| `year` | Optional integer 1900–2100. |
| `source_url` | Optional absolute `http(s)` URL, at most 2048 chars. |
| `contact_email` | Optional valid email at most 254 chars; private to reviewers only, never in status/receipts/downloads/logs. |
| `website`, `company` | Optional honeypots; any non-empty value returns 400 `spam_detected`. |

Provide a non-empty description or at least one attachment; both empty returns 400 `empty_submission`. On first creation returns HTTP 201 (same-key replay HTTP 200):

```json
{"receipt_id":"fb_<24 hex>","received_at":"...","status":"new","attachments":[{"attachment_id":"att_<24 hex>","filename":"...","size_bytes":N,"content_type":"...","sha256":"..."}]}
```

The response contains no token. Retry the same `Idempotency-Key` + `X-Receipt-Token` + canonical body after a network failure to recover the same `receipt_id` (HTTP 200), even if uploads were already attached; replay is checked before attachment state. The same `Idempotency-Key` with a different body or different `X-Receipt-Token` returns 409 `idempotency_key_conflict`.

Read the receipt with `GET /api/community/feedback/receipts/{receipt_id}` and header `X-Receipt-Token`. A wrong or missing token returns 404 `receipt_not_found` (no existence leak). The receipt includes `receipt_id`, `received_at`, `updated_at`, `status`, `feedback_type`, `iso3`, `country`, `level`, `year`, `description`, `source_url` and attachment metadata; it never includes `contact_email`, review notes, receipt token or upload tokens.

### Private attachment download and reviewer endpoints

- **Download:** `GET /api/community/feedback/attachments/{attachment_id}/download` is authorized only for (a) a valid session cookie whose `users.id` is in `feedback_admins`, or (b) a matching `X-Receipt-Token` header. It is never public, never inline and never CORS-enabled. Success is 200 with `Content-Type: application/octet-stream`, `Content-Disposition: attachment; filename="..."; filename*=UTF-8''...`, `Content-Length`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer` and `X-Frame-Options: DENY`. Unauthorized with no session/token returns 401 `auth_required`; an authenticated non-reviewer or mismatched token returns 403 `forbidden`; missing attachment returns 404 `attachment_not_found`.
- **Reviewer authorization:** reviewer status is an explicit D1 row in `feedback_admins(user_id INTEGER PRIMARY KEY, created_at TEXT)` matching `users.id`. There is no `users.role` column, no username/environment auto-grant, no public endpoint to claim reviewer access, and the server never trusts a client-supplied role. No session returns 401 `auth_required`; a logged-in non-reviewer returns 403 `maintainer_required`.
- **List:** `GET /api/community/feedback/reports?status=&limit=&before=` — reviewer only. `status` is optional: `new`, `triaged`, `accepted`, `rejected`, `spam`, `duplicate`; `limit` defaults to 20 (max 100); `before` is an optional ISO UTC seconds cursor `YYYY-MM-DDTHH:MM:SSZ`. Response `{items:[...]}` includes `contact_email` and `submitter_username` for reviewers.
- **Detail:** `GET /api/community/feedback/reports/{receipt_id}` — reviewer only. Returns full metadata including `contact_email`, `submitter_username`, attachment metadata with `created_at`, and the immutable `review_log`.
- **Review:** `POST /api/community/feedback/reports/{receipt_id}/review` — reviewer only, same-origin, JSON `{"status":"...","note":"..."}` (`note` optional, at most 2000 chars). Returns 200 `{"receipt_id","status","updated_at"}` and appends an immutable `feedback_review_log` entry.

### Privacy, file content and limits

- `contact_email` is stored only for reviewer list/detail and is never included in status, receipt lookup, download, logs or error responses.
- No request bodies, emails, upload tokens or receipt tokens are logged; raw IPs are not stored (rate limits use private keyed HMAC-SHA-256 digests). Tokens are stored only as SHA-256 hashes. Do not put either token in a query string or log it.
- Files are accepted only with the allowlisted extensions and are verified on complete (magic bytes for images/PDF/ZIP, valid UTF-8 without NUL for text, valid JSON for JSON/GeoJSON). SVG/HTML/JS/WASM/executable content is rejected. ZIP files are stored as-is and never unpacked or served inline.
- Feedback writes use per-client private keyed HMAC quotas: submit 5/10 min and 30/day, upload init 20/hour, chunks 300/hour and 64 MiB/hour, completion 120/hour, and review writes 300/hour. Exceeding a limit returns 429 `rate_limited` with `Retry-After`. Feedback GET requests do not write rate-limit counters to D1.

## 5. Runnable Python example

The example is a Python client for the Pages API (including Wrangler local), not the standalone Python demo server. It uses only the Python standard library. It first checks the read API and shows a summary search. The write block is disabled unless **both** a preview/local origin (`GTAMAP_WRITE_BASE`) and real account credentials (`GTAMAP_USERNAME`, `GTAMAP_PASSWORD`) are supplied from the environment. It accepts `GTAMAP_WRITE_BASE` only when it is exactly `https://community-online-preview.gtamap-7wu.pages.dev` or a loopback origin (`http://127.0.0.1:PORT`, `http://localhost:PORT`, or `https://...` loopback) with no userinfo, path, query, or fragment; production and other Pages origins are refused. It never embeds or prints a password. Use an isolated preview or a local test instance; do not use a shared production database. For a local unpublished example, register an account as described above and pass its values through the environment. The write block is a synthetic demonstration only; actual business edits require explicit authorization from the user/data owner for the target deployment and data.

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
