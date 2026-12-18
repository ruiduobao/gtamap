# GTAMAP · Global Temporal Administrative Map

Explore administrative boundaries across years, download research data, and contribute revisions backed by sources. **GTAmap v1.1** includes **244 country and territory packages**.

[Explore the map](https://gtamapdata.org/map) · [Countries and territories](https://gtamapdata.org/countries/) · [Download data](https://gtamapdata.org/download) · [Contribute a revision](https://gtamapdata.org/community) · [Getting started](https://gtamapdata.org/docs/en/getting-started) · [Chinese guide](https://gtamapdata.org/docs/zh/getting-started)

[![GTAmap world map for 2025 with Brazil selected and its export options visible](assets/readme/map-brazil.webp)](https://gtamapdata.org/map)

*Choose a year and administrative level. Select a boundary to inspect its attributes or export it as SHP, GeoPackage, SVG, or GeoJSON.*

| [![Brazil in the community editor with the editing panel and published baseline visible](assets/readme/community-editor.webp)](assets/readme/community-editor.webp) | [![Download page with entry points for country packages and global snapshots](assets/readme/download.webp)](assets/readme/download.webp) |
|:---:|:---:|
| Read revision history or sign in to submit an edit. [Open the editor](https://gtamapdata.org/community) | Find files by country or global snapshot. [Open downloads](https://gtamapdata.org/download) |

## Data at a glance

- Global research snapshots cover **2000, 2010, 2020, and 2025** at ADM0–ADM2 in 12 GeoParquet files. Country packages contain their own package snapshot years. The 1986–2026 span is the union of package snapshot years across countries and levels, not annual coverage. [Coverage by country and territory](assets/country-coverage.json)
- GeoParquet files record snapshot years, provenance, and confidence; the release includes 20,006 change events. Checksums cover 712 release members and 701 website members. [Release manifest](open-data/v1.1-release-members.csv) · [Website manifest](data/manifest.csv) · [Field dictionary](https://gtamapdata.org/docs/en/data-format)
- Country-year tables summarize coverage and geometry provenance, including `geom_origin` and `src_vintage`. [Coverage table](open-data/v1.1-country-year-coverage.csv) · [Provenance table](open-data/v1.1-country-year-provenance.csv) · [Raw-geometry index](assets/data/raw-geometry/v1/index.json)
- The web map renders natively in WGS 84 / Equal Earth Greenwich (**EPSG:8857**) from the public manifest [`assets/data/equal-earth/v1/index.json`](assets/data/equal-earth/v1/index.json) and versioned 1 MiB chunks under `data/equal-earth/v1.1/` on a metric tile grid (256 px tiles, zoom 0–8). Display tiles are derived from the frozen web overview; GIS release packages remain EPSG:4326 (WGS 84). The 17 legacy offline PMTiles under `data/pmtiles/map/` remain EPSG:3857 (Web Mercator). The map opens with a generalized overview. Zooming in or selecting a unit loads full-resolution geometry on demand; policy-sensitive areas keep the global overview unless the original country package geometry is explicitly opened. CHN and TWN are read-only in the community editor. [Map guide](https://gtamapdata.org/docs/en/getting-started)
- When joining tables or layers, use `(scope, iso3, level, snapshot_year, unit_id)`; do not join on `unit_id` alone, because the same `unit_id` can occur at different levels (for example `FRA`).

**v1.1 global ADM1 correction:** the four global ADM1 anchor files contain PRI snapshots from 2011–2025 relabelled to the anchor years. The 2000 and 2010 anchors have no same-year PRI row; 2020 and 2025 should keep only the matching-year row. Avoid double-counting USA/PRI in statistics. See the [corrections table](open-data/v1.1-global-adm1-corrections.csv) and [correction script](scripts/site_data/correct_global_adm1.py).

## API and citation

Public queries need no account. Country profiles list downloadable packages and package snapshot years by administrative level. Requested and snapshot years are lookup labels, not necessarily the geometry's actual source year; the map reports the geometry source year (`src_vintage`) separately. Legal effective dates live in the event data. Community edits are stored separately; the published baseline remains public as version `v0`.

Accounts can register with an email and optional username, or with a username only. Email is an unverified login identifier, never returned by the API; there is no verification or recovery flow.

Feedback and clue submissions use private same-origin endpoints with receipt-token lookup and reviewer-only review; uploaded files and contact emails stay private. Optional GitHub sign-in is available only after deployment configuration (`COMMUNITY_GITHUB_CLIENT_ID`, `COMMUNITY_GITHUB_CLIENT_SECRET` as a Pages secret, `COMMUNITY_PUBLIC_ORIGIN`) and D1 migrations are applied; check `GET /api/community/github/status`. The canonical OAuth callback is `/api/auth/callback/github`; the retired `/api/community/github/callback` wrapper only clears the legacy state cookie and redirects to `/login?github_error=state` so in-flight attempts restart (no code exchange or state consumption).

- [API guide](https://gtamapdata.org/api.md) · [OpenAPI](https://gtamapdata.org/openapi.json) · [llms.txt](https://gtamapdata.org/llms.txt) · [API source](cloudflare/community/)
- [Country directory](https://gtamapdata.org/countries/) · [Directory JSON](https://gtamapdata.org/api/v1/countries.json) · [Brazil profile](https://gtamapdata.org/api/v1/countries/bra.json)
- Localized pages: `/countries/{lang}/` and `/countries/{lang}/{iso3}/` for `zh, ja, fr, ko, pt, de, hi, es`; English `/countries/` and `/countries/{iso3}/` remain x-default.
- API JSON keeps English `page_url` and raw `sources[].name` / `sources[].license` values.

For citation, record the release version, administrative level, snapshot year, and access date. No GTAmap DOI has been assigned yet; cite the project URL and release version. [CITATION.cff](CITATION.cff) · [BibTeX](citation.bib) · [RIS](citation.ris)

> GTAmap Project. (2026). *GTAmap v1.1: Global Multi-year Administrative Divisions Dataset (2000–2026)* [Data set]. Version 1.1. https://gtamapdata.org/

The released title keeps “2000–2026”; actual coverage is the union of package snapshot years (1986–2026) by country and level, not a continuous annual series.

## License

GTAmap project-owned data, compilations, code, and website documentation are licensed under the Creative Commons Attribution 4.0 International License (CC BY 4.0): https://creativecommons.org/licenses/by/4.0/. The full legal text is in [LICENSE](LICENSE).

- **You may:** share and adapt GTAmap-owned material for any purpose, including commercially.
- **Conditions:** give appropriate credit, provide a link to the license, and indicate changes.
- **Third-party material:** data, geometries, software, basemaps, and other third-party materials keep their source terms and are not relicensed by GTAmap. See [DATA_RIGHTS.md](DATA_RIGHTS.md), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), and the [source attribution guide](https://gtamapdata.org/docs/en/attribution).
- **Prior grants:** copies previously released under Apache License 2.0 remain under those terms; prior grants are not revoked.

Attribution example: `GTAmap Project (2026), GTAmap v1.1, https://gtamapdata.org/, licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).` Indicate changes. Keep per-feature provenance fields such as `src_name`, `src_url`, and `src_license` when reusing data, and follow upstream terms.

## Repository and development

This repository includes the website source, public metadata, and 12 research files derived from the U.S. Census Bureau’s TIGER/Line data. [Sample files and reproducibility](open-data/us-census/README.md) · [Cloudflare deployment](scripts/deploy/README.md)

**GitHub sign-in deployment (English):** sign-in stays disabled unless every prerequisite is deployed and applied: the GitHub OAuth App callback URL `https://gtamapdata.org/api/auth/callback/github` (the retired `https://gtamapdata.org/api/community/github/callback` wrapper only clears the legacy state cookie and redirects to `/login?github_error=state` so existing attempts restart; it never exchanges codes or consumes state); Pages variables/secrets `COMMUNITY_GITHUB_CLIENT_ID`, `COMMUNITY_GITHUB_CLIENT_SECRET` (keep the secret in Pages secrets, never commit real values), and `COMMUNITY_PUBLIC_ORIGIN` set to the exact HTTPS origin; D1 migrations creating `github_identities` and `github_oauth_states` (including `0004_github_oauth.sql`); and Functions routing for `/api/community/*` plus the exact canonical path `/api/auth/callback/github` (`functions/api/auth/callback/github.js`). `GET /api/community/github/start` accepts at most one same-site relative `next` path (absolute path beginning with `/`, safely normalized, default `/community`; duplicate or unsafe values fall back), and the `rdb_community_github_state` cookie uses exact `Path=/api/auth/callback/github` (the legacy wrapper clears only the old `Path=/api/community/github` cookie). Verify with read-only `GET /api/community/github/status` and do not claim sign-in is enabled until it returns `enabled: true`. GitHub routes are GET-only, same-origin, send `Cache-Control: no-store`, and never send CORS headers; non-GET requests return 405, and when configuration/migrations are unavailable `status` stays HTTP 200 with `enabled: false` while start/callbacks return 404. Public tooling and responses never log or echo OAuth tokens, verifiers, or secrets.

Verify downloaded files offline against the public manifests:

```bash
python -I scripts/site_data/verify_public_downloads.py --root ./downloads --country BVT --complete
```

Replace `BVT` with any ISO3, or use `--path global/2025/gtamap_adm2_2025.geoparquet` or `--complete` for a full mirror. [Download verifier](scripts/site_data/verify_public_downloads.py)

<details>
<summary>Local preview and tests</summary>

For a read-only static preview, point the preview server at the unpacked v1.1 `data` directory (no separate mirror or D1 backend is needed; this preview serves static files only):

```bash
node scripts/preview_site.mjs /path/to/gtamap_v1.1/data
```

The server listens on `http://127.0.0.1:8099/`. The static preview uses Node.js 20 or later. The community editor uses Python 3.10 or later. Create and activate the virtual environment before installing the Python dependencies.

```bash
python -m venv .venv
python -m pip install "shapely>=2,<3" "pytest>=7,<9"
python -I community/server.py --host 127.0.0.1 --port 8765 --data-root ./data --db ../gtamap-community.sqlite3

python -I -B community/test_server.py
python -I -B -m pytest -q -p no:cacheprovider community/test_baseline.py
node scripts/community_i18n_test.mjs
```

The original setup guide documents full-release queries, web layer downloads, backups, and rollback. [Original reproducibility guide](https://github.com/ruiduobao/gtamap/blob/4de55e6c96f816ef561d884840f8793b8a63aaaf/README.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)

</details>
