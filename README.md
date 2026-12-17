# GTAmap · Global Historical Administrative Boundaries

Explore administrative boundaries across years, download research data, and contribute revisions backed by sources. **GTAmap v1.1** includes **244 country and territory packages**.

[Explore the map](https://gtamapdata.org/map) · [Countries and territories](https://gtamapdata.org/countries/) · [Download data](https://gtamapdata.org/download) · [Contribute a revision](https://gtamapdata.org/community) · [Getting started](https://gtamapdata.org/docs/en/getting-started) · [Chinese guide](https://gtamapdata.org/docs/zh/getting-started)

[![GTAmap world map for 2025 with Brazil selected and its export options visible](assets/readme/map-brazil.webp)](https://gtamapdata.org/map)

*Choose a year and administrative level. Select a boundary to inspect its attributes or export it as SHP, GeoPackage, SVG, or GeoJSON.*

| [![Brazil in the community editor with the editing panel and published baseline visible](assets/readme/community-editor.webp)](assets/readme/community-editor.webp) | [![Download page with entry points for country packages and global snapshots](assets/readme/download.webp)](assets/readme/download.webp) |
|:---:|:---:|
| Read revision history or sign in to submit an edit. [Open the editor](https://gtamapdata.org/community) | Find files by country or global snapshot. [Open downloads](https://gtamapdata.org/download) |

## Data at a glance

- Global research snapshots cover **2000, 2010, 2020, and 2025** at ADM0–ADM2, available as 12 GeoParquet files. Each country or territory package contains snapshots for its own observed years. The collection spans 1986–2026. [Coverage by country and territory](assets/country-coverage.json)
- GeoParquet files record snapshot years, provenance, and confidence. The release also includes 20,006 change events. The full release manifest includes SHA-256 checksums for all 712 members. The website manifest includes 701 checksums. [Release member manifest](open-data/v1.1-release-members.csv) · [Website manifest](data/manifest.csv) · [Field dictionary](https://gtamapdata.org/docs/en/data-format)
- The interactive map and community editor use simplified boundaries. ADM0 and ADM1 cover all four anchor years. ADM2 is available for 2025. Community revisions are stored separately, and readers can retrieve the published baseline as version `v0`. `CHN` and `TWN` are read-only in the community editor. [Map and data guide](https://gtamapdata.org/docs/en/getting-started)

## API and citation

Public queries are available without an account. Country profiles show downloadable packages and discrete observed snapshot years by administrative level. Legal effective dates are recorded separately in the event data. Community queries return a separate overlay on the simplified web baseline. Scripts and agents can sign in with a GTAmap account to submit revisions. [Country directory](https://gtamapdata.org/countries/) · Localized directory and detail pages under `/countries/{zh,ja,fr,ko,pt,de,hi,es}/` and `/countries/{zh,ja,fr,ko,pt,de,hi,es}/{iso3}/` (English `/countries/` and `/countries/{iso3}/` remain x-default); API JSON keeps the original English `page_url` and raw `sources[].name` / `sources[].license` values, because localization applies to HTML display only · [Directory JSON](https://gtamapdata.org/api/v1/countries.json) · [Brazil profile](https://gtamapdata.org/api/v1/countries/bra.json) · [API guide](https://gtamapdata.org/api.md) · [OpenAPI](https://gtamapdata.org/openapi.json) · [llms.txt](https://gtamapdata.org/llms.txt) · [API source](cloudflare/community/)

For a reproducible citation, record the release version, administrative level, snapshot year, and access date. [CITATION.cff](CITATION.cff) · [BibTeX](citation.bib) · [RIS](citation.ris)

> GTAmap Project. (2026). *GTAmap v1.1: Global Multi-year Administrative Divisions Dataset (2000–2026)* [Data set]. Version 1.1. https://gtamapdata.org/

Original code is licensed under Apache-2.0. Project documentation and catalog content use CC BY 4.0 where GTAmap holds the rights. Third-party data and geometries retain their source terms. [Code license](LICENSE) · [Data rights](DATA_RIGHTS.md) · [Source attribution](https://gtamapdata.org/docs/en/attribution)

## Repository and development

This repository includes the website source, public metadata, and 12 research files derived from the U.S. Census Bureau’s TIGER/Line data. [Sample files and reproducibility](open-data/us-census/README.md) · [Cloudflare deployment](scripts/deploy/README.md)

<details>
<summary>Local preview and tests</summary>

The static preview uses Node.js 20 or later. The community editor uses Python 3.10 or later. Create and activate the virtual environment before installing the Python dependencies.

```bash
node scripts/preview_site.mjs  # http://127.0.0.1:8099/
python -m venv .venv
python -m pip install "shapely>=2,<3" "pytest>=7,<9"
python -I community/server.py --host 127.0.0.1 --port 8765 --data-root ./data --db ../gtamap-community.sqlite3

python -I -B community/test_server.py
python -I -B -m pytest -q -p no:cacheprovider community/test_baseline.py
node scripts/community_i18n_test.mjs
```

The original setup guide documents full-release queries, web layer downloads, backups, and rollback. [Original reproducibility guide](https://github.com/ruiduobao/gtamap/blob/4de55e6c96f816ef561d884840f8793b8a63aaaf/README.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)

</details>
