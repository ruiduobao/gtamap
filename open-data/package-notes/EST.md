# EST package notes (GTAmap v1.1)

GTAmap v1.1 country package for **Estonia (EST)**. This page supplements the frozen package archive without changing any ZIP bytes.

## Package

- Download: https://data.gtamapdata.org/data/packages/v1.1/countries/EST.zip
- Version and release date: v1.1 (2026-09-29)
- Archive: 166,429,437 bytes; SHA-256 `38e95af978b51b59405bffc8ee5f900719892cf6efc2abf957480e9a35ed016b`
- Confirmed labels: English `Estonia`; Chinese `爱沙尼亚`
- Coverage: ADM0, ADM1 and ADM2 (no ADM3 member).

## Actual members

| Member | Bytes | SHA-256 | Rows | Levels | Snapshot years |
|---|---:|---|---:|---|---|
| `EST_adm0_timeseries.parquet` | 44,620,315 | `fdfef373baa57e2e672180796bbae58e2dd4de473cb12024a392ff24ad546788` | 30 | ADM0 | 1994, 1997, 1999–2026 |
| `EST_adm1_timeseries.parquet` | 45,941,792 | `615744744d1bf334560a64791c8de0322eb9dcb81a6258b9fb6afd6c71837960` | 450 | ADM1 | 1994, 1997, 1999–2026 |
| `EST_adm2_timeseries.parquet` | 75,856,058 | `74104c68baeb738b480a51e5fa4149714709791bcf524eb8d55662be4eead32a` | 5,561 | ADM2 | 1994, 1997, 1999–2026 |
| `EST_timeline_events.csv` | 137,847 | `e55266a1ea3542ae9b7457a33652634bcbbfaeae19c31cf478dae678bbfea188` | 458 | events | 1997-01-01 to 2026-01-01 |
| `README.txt` | 875 | `745b2f35b10081dc3056b7d30c6de93420559f6f26c72bdf50f9aadca56b4eca` | — | metadata | — |

The manifest `files` count is 4 (four non-README data/event members). The 30 snapshot years are 1994, 1997 and 1999–2026; 1995, 1996 and 1998 are absent and gaps are not filled.

## Reading examples

```python
import geopandas as gpd
import pandas as pd

df = gpd.read_parquet('EST_adm2_timeseries.parquet')
df_2010 = df[df.snapshot_year == 2010]

events = pd.read_csv('EST_timeline_events.csv', encoding='utf-8-sig')
```

`EST_timeline_events.csv` is UTF-8 with BOM and CRLF line endings; use `encoding='utf-8-sig'`. It has 458 rows and 11 columns: `event_id, event_type, effective_date, date_precision, date_basis, detail, source, legal_reference, confidence, from_snapshot, to_snapshot`. Confidence values are `high` (25) and `medium` (433); `date_precision` is `year` and `date_basis` is `source_date` for all rows.

## Fields and types

GeoParquet, 20 columns in standard order, CRS WGS 84 (EPSG:4326), geometry encoded as WKB with GeoArrow extension `geoarrow.wkb`.

- `snapshot_year`: `int64`
- `area_km2`: `double`
- `geometry`: `binary` (WKB)
- All other fields: `string` — `iso3`, `level`, `unit_id`, `name`, `code`, `parent_unit_id`, `parent_name`, `geom_origin`, `date_precision`, `src_id`, `src_name`, `src_url`, `src_license`, `src_vintage`, `src_type`, `conf_grade`, `conf_note`

Machine-readable field, event, revision and citation metadata: [`EST.json`](/open-data/package-notes/EST.json).

## Source terms

All parquet rows record Maa- ja Ruumiamet historical administrative divisions:

- `src_id`: `SRC-EST-MAAAMET-<src_vintage>` (one source record per snapshot year)
- `src_name`: `Maa- ja Ruumiamet（爱沙尼亚土地与空间局）Geoportaal 历史行政区划`
- `src_url`: https://geoportaal.maaamet.ee/est/ruumiandmed/haldus-ja-asustusjaotus/ajalooline-haldusjaotus-p827.html
- `src_license`: `Maa-amet avaandmed（开放数据）`
- `src_type`: `official`
- `date_precision`: `year`
- `conf_grade`: `A`
- `geom_origin`: ADM0/ADM1 `dissolved_from_official_simplified_1e-4deg`; ADM2 `official_actual_simplified_1e-4deg`
- `src_vintage`: equals the snapshot year for these rows

The geometry and event source content retain the original Maa-amet terms recorded in `src_license` and the event `source` / `legal_reference` columns. Only GTAmap project-created documentation, arrangement and metadata are offered under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/); the per-feature `src_license` is authoritative.

## Published geometry erratum — v1.1-est-geometry-erratum

A separate released erratum corrects geometry collection structure in the EST ADM1 layer. See the [v1.1-est-geometry-erratum release manifest](/open-data/v1.1-est-geometry-erratum-release-manifest.json) for the full scope (`est_country_package_geometry_corrected` / `est_adm1_layer_geometry_corrected`).

- Revised country package: [EST.zip (revised)](https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/EST.zip) — 161,374,523 bytes; SHA-256 `21237a1262215314e76afbed3e44723491c1d50a620e3847d51f3ad80d1a0a4d`.
- Revised ADM1 layer: [EST_adm1_timeseries.parquet (revised)](https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/EST_adm1_timeseries.parquet) — 40,885,750 bytes; SHA-256 `5bd6f232602a0856337188c5484ee33e4e0e4b306cb2ebeda1e45d83e8466c96`.
- Change: 90 ADM1 rows previously stored as mixed `GeometryCollection` values are now `MultiPolygon` preserving the original Polygon parts; non-polygon LineString/Point components were removed. Row count, identities, attributes, CRS and source fields are unchanged. The other 360 pure-polygon ADM1 rows are byte-identical; ADM0, ADM2, the events CSV and README.txt are unchanged.
- The frozen v1.1 original remains available at [EST.zip (frozen v1.1)](https://data.gtamapdata.org/data/packages/v1.1/countries/EST.zip) — 166,429,437 bytes; SHA-256 `38e95af978b51b59405bffc8ee5f900719892cf6efc2abf957480e9a35ed016b` — and was not modified.
- Old v1.1 byte offsets apply only to the frozen v1.1 `EST.zip`. Do not apply them to the revised ZIP or standalone revised ADM1 layer: the ADM1 member changed from 45,941,792 to 40,885,750 bytes, altering ZIP offsets.

## Citation

GTAmap Project. (2026). *GTAmap v1.1: Global Multi-year Administrative Divisions Dataset (2000–2026)* [Data set]. Version 1.1. https://gtamapdata.org/

Record the release version (v1.1), administrative level, snapshot year and access date. No GTAmap DOI has been assigned yet; cite the project URL and release version. The archive and rows above are unchanged.

## Data notes

- ADM0 `code` is blank in all 30 rows; ADM0 `parent_unit_id` and `parent_name` are blank by design (ADM0 has no parent).
- In ADM2, `parent_name` is blank in 4,436 of 5,561 rows although `parent_unit_id` is populated; use `parent_unit_id` for joins.
- Snapshot years are package labels, not necessarily same-year observations or legal effective dates. The observed `geom_origin` strings include the simplification suffix shown above.
- The bundled `README.txt` in the frozen archive is retained unchanged. It still presents earlier Zenodo-not-published wording; use the source terms, no-DOI status and citation on this page. The frozen v1.1 archive and member hashes above remain unchanged; the separate published geometry erratum is detailed above.

Related files: [package-notes index](/open-data/package-notes/index.json) · [release manifest](/open-data/v1.1-est-geometry-erratum-release-manifest.json) · [trusted country labels](/open-data/country-name-labels-244.csv) · [country packages](/open-data/v1.1-country-packages.csv) · [source terms](/open-data/v1.1-source-terms.csv) · [geometry quality](/open-data/v1.1-geometry-quality.csv) · [DATA_RIGHTS.md](/DATA_RIGHTS.md)
