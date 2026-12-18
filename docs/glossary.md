# 术语表 / Glossary

> 按主题分组的术语速查。字段级定义见 [data-format](data-format.html)。

## 行政区划与层级

| 术语 | 英文 | 含义 |
|---|---|---|
| ADM0 | ADM level 0 | 国家/地区级单元，如中国、法国 |
| ADM1 | ADM level 1 | 一级行政区（省级）：省、州、大区 |
| ADM2 | ADM level 2 | 二级行政区（地级）：地级市、县、郡、市镇 |
| ADM3 | ADM level 3 | 三级行政区；GTAmap 中仅中国包提供（县级），因 CTAmap 序列比国际惯例多一层 |
| 实体 | entity | 数据集中收录的国家或地区。GTAmap v1.1 收录 243 个 ADM0 实体，**实体 ≠ 主权立场** |
| 微属地 | micro territory | 小型属地/海外领地（如 NIU、PLW、TUV 等 52 个），多无独立官方区划发布 |
| NUTS | Nomenclature of Territorial Units for Statistics | 欧盟统计区划（NUTS 1/2/3），EU 包单独提供 2003–2021 六个版本 |
| 变更事件 | (boundary) change event | 行政建制的新设/撤销/合并/拆分/更名/边界调整/码变更记录 |
| 锚点年 | anchor year | 全球所有实体统一取同一年的快照年（2000/2010/2020/2025），用于跨国比较 |
| 快照年 | snapshot year | 某行边界"生效"的年份（`snapshot_year`），逐国序列的年份集合因国而异 |

## 标识与时间

| 术语 | 英文 | 含义 |
|---|---|---|
| `unit_id` | stable unit ID | 稳定单元 ID（如 `u_b648f09a0282`），同一单元跨年共用，面板数据主键 |
| ISO3 | ISO 3166-1 alpha-3 | 三位字母国家码，如 BRA、CHN |
| `snapshot_year` | snapshot year | 快照年字段 |
| `date_precision` | date precision | 时间精度枚举：day / year / year_start / census_year / version_year / interval |
| `version_year` | version year | 表示"某软件版本年"的精度（如 GADM ≈2018 / ≈2022 双锚点），**不是逐年观测** |

## 来源与置信度

| 术语 | 英文 | 含义 |
|---|---|---|
| `geom_origin` | geometry origin | 几何来源枚举：official_actual / dissolved_from_official / official_via_gadm_anchor / current_carried_back |
| `conf_grade` | confidence grade | 置信度等级 A–D：A 官方直采 / B 官方经聚合 / C OSM 或第三方 / D 派生推断 |
| `src_id … src_type` | provenance fields | 逐要素来源 6 字段：来源 ID、名称、URL、许可、年份、类型 |
| 官方直采 | official (direct) | 直接下载自国家统计/测绘机构的原始边界（A 级） |
| 聚合器 | aggregator | 转载官方数据的国际组织/项目，如 UN OCHA（COD-AB）、geoBoundaries（B 级） |
| GADM | GADM | 全球行政区数据库（gadm.org）；少数来源缺口使用 GADM 版本锚点，具体要素以 `src_name` 与 `geom_origin` 标识 |
| geoBoundaries | geoBoundaries | 全球边界开放数据库（wmgeolab），B 级常用聚合器 |
| COD-AB | Common Operational Dataset – Administrative Boundaries | 联合国 OCHA 维护的行政边界数据集，上游为各国官方 |
| CTAmap | CTAmap | 中国科学院团队维护的中国省市县逐年边界数据集，GTAmap 中国包来源（v2.1，2000–2026） |
| OSM 历史管线 | OSM full-history pipeline | 对 OpenStreetMap 全历史数据做行政边界时间回放的采集通道；日期为映射时间 |
| 回填 | carried back | 用 2026 基准几何填充历史年份（`current_carried_back`），不能当真实历史边界用 |
| 基准年 | baseline year | 2026 年制作的全球当前状态底座，用于对齐与回填 |

## 格式与分发

| 术语 | 英文 | 含义 |
|---|---|---|
| GeoParquet | GeoParquet | 列式地理数据格式，GTAmap 的主要分发格式；读单国包通常数秒 |
| GPKG | GeoPackage | OGC 单文件地理数据库格式；地图中可将当前选中要素直接导出为 GPKG |
| WGS84 / EPSG:4326 | WGS 84 | 经纬度坐标系；研究发布包与 GIS 矢量原件（含 GeoJSON/GPKG/SHP 导出）使用，在线 Equal Earth 展示瓦片为 EPSG:8857，冻结离线 PMTiles 为 EPSG:3857 |
| EPSG:6933 | EPSG:6933 | 等积投影，`area_km2` 的计算基准 |
| `manifest.csv` | manifest | v1.1 发布清单，记录文件的 SHA-256 校验值 |
| SHA-256 | SHA-256 | 文件哈希，用于验证下载完整性 |
| 面板数据 | panel data | 按 unit_id × 年份组织的纵向数据结构，GTAmap 的 `unit_id` 设计即为此服务 |

## 快速对照：一个要素的自述

> "我是 `u_b648f09a0282`（Mâncio Lima 市），2000 年快照（`snapshot_year=2000`，`date_precision=year`），边界来自巴西 IBGE 官方原始文件（`geom_origin=official_actual`，`conf_grade=A`），面积 4,672.9 km²（EPSG:6933），下载地址在 `src_url`。"
