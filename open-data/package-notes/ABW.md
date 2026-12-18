# ABW package notes (GTAmap v1.1)

GTAmap v1.1 country package for **Aruba (ABW)**. This page supplements the frozen package archive without changing any ZIP bytes.

## Package

- Download: https://data.gtamapdata.org/data/packages/v1.1/countries/ABW.zip
- Version and release date: v1.1 (2026-09-29)
- Archive: 41,982 bytes; SHA-256 `28eea2a820f69de5e8689b879ad334f9be4c5bf84b06bed5222bfaa52358e7de`
- Confirmed labels: English `Aruba`; Chinese `阿鲁巴`
- Coverage: **ADM0 only**. This package has no ADM1 or ADM2 member.

## Actual members

| Member | Bytes | SHA-256 | Rows | Levels | Snapshot years |
|---|---:|---|---:|---|---|
| `ABW_adm0_timeseries.parquet` | 41,179 | `ebcdd08388b83dd002807741c343abc2078b08369f6a217a5e2810b817544ac5` | 2 | ADM0 | 2018, 2022 |
| `README.txt` | 764 | `2cf1722e48a2694dd4c80e4ed657e84c20613fc18b0363788e219d3557a2ad5c` | — | metadata | — |

The manifest `files` count is 1 (the non-README data member).

## Reading example

Run against the frozen `ABW_adm0_timeseries.parquet` member with GeoPandas 1.1.1; it returns 2 rows and 20 columns in EPSG:4326.

```python
import geopandas as gpd

df = gpd.read_parquet('ABW_adm0_timeseries.parquet')
df_2018 = df[df.snapshot_year == 2018]
df_2022 = df[df.snapshot_year == 2022]
print(df[['snapshot_year', 'name', 'unit_id', 'geom_origin', 'conf_grade']])
```

The two rows cover one ADM0 unit (`u_efa775191741`), with geometry types `Polygon` (2018) and `MultiPolygon` (2022).

## Fields and types

GeoParquet, 20 columns in standard order, CRS WGS 84 (EPSG:4326), geometry encoded as WKB with GeoArrow extension `geoarrow.wkb`.

- `snapshot_year`: `int64`
- `area_km2`: `double`
- `geometry`: `binary` (WKB)
- All other fields: `string` — `iso3`, `level`, `unit_id`, `name`, `code`, `parent_unit_id`, `parent_name`, `geom_origin`, `date_precision`, `src_id`, `src_name`, `src_url`, `src_license`, `src_vintage`, `src_type`, `conf_grade`, `conf_note`

Machine-readable field and citation metadata: [`ABW.json`](/open-data/package-notes/ABW.json).

## Source terms

- `src_id`: `SRC-ABW-GADM`
- `src_name`: `GADM（替代源）`
- `src_url`: https://gadm.org/
- `src_license`: `GADM 学术/非商业限制`
- `src_type`: `official_via_gadm`
- `geom_origin`: `official_via_gadm_anchor`
- `date_precision`: `version_year`
- `conf_grade`: `B`
- `src_vintage`: 2018 and 2022 (one row each)
- `conf_note`: `无本国官方多年份序列，采用 GADM 双版本锚点（≈2018/≈2022）`

The GADM-derived geometry retains GADM's original terms (academic/non-commercial use; prior permission required for redistribution or commercial use). See https://gadm.org/license.html and [DATA_RIGHTS.md](/DATA_RIGHTS.md). Only GTAmap project-created documentation, arrangement and metadata are offered under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/); the per-feature `src_license` is authoritative.

## Citation

GTAmap Project. (2026). *GTAmap v1.1: Global Multi-year Administrative Divisions Dataset (2000–2026)* [Data set]. Version 1.1. https://gtamapdata.org/

Record the release version (v1.1), administrative level (ADM0), snapshot year (2018 or 2022) and access date. No GTAmap DOI has been assigned yet; cite the project URL and release version. The archive and rows above are unchanged.

## Data notes

- Snapshot years 2018 and 2022 are GADM dual-version anchor labels (approximately 2018 / approximately 2022), not annual observations; `date_precision` is `version_year`.
- The 2018 row has raw `name = Aruba`; the 2022 row has raw `name = ABW` (a code placeholder). The confirmed display labels are `Aruba` / `阿鲁巴`.
- The bundled `README.txt` in the frozen archive is retained unchanged. Its reading example refers to a member that is not present in this ADM0-only package; use the actual member and example above. Its licensing and citation sentence also predates the current no-DOI wording; use the terms and citation on this page.

Related files: [package-notes index](/open-data/package-notes/index.json) · [trusted country labels](/open-data/country-name-labels-244.csv) · [country packages](/open-data/v1.1-country-packages.csv) · [source terms](/open-data/v1.1-source-terms.csv) · [DATA_RIGHTS.md](/DATA_RIGHTS.md)
