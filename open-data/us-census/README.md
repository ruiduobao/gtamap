# GTAmap v1.1 — US Census TIGER/Line open-data subset (PRI / ASM / GUM / MNP)

本目录是 `open-data/` 下可直接下载、复用和逐字节复算的研究级数据子集。它不是索引，而是从 **GTAmap v1.1 已发布国家/地区 ZIP** 中**原样抽取、未重编码**的 12 个完整 Parquet 成员（每个成员为原发布成员的逐字节副本）：

- **12 个成员**，覆盖 4 个美国联邦属地：**PRI（Puerto Rico）**、**ASM（American Samoa）**、**GUM（Guam）**、**MNP（Northern Mariana Islands）**；每地均齐备 **ADM0 / ADM1 / ADM2** 三层。
- **总字节：82,494,397 bytes（78.67 MiB）**；**总行数：1,620 行**。
- 每行 `src_id` / `src_name` / `src_url` 均为 **US Census Bureau TIGER/Line** 来源；每行 `src_type=official`、`conf_grade=A`；无 GADM、OSM、CTAmap 或其他混合来源行。`MANIFEST.csv` 中 `YYYY` 表示该值随对应行/年份的 `snapshot_year` 与 `src_vintage` 取值（完整逐行值以 Parquet 小字段为准）。
- 文件路径（相对仓库根）：`open-data/us-census/data/{ISO}/{ISO}_adm{0|1|2}_timeseries.parquet`。
- 机器可读清单：本目录 [`MANIFEST.csv`](MANIFEST.csv)（含每项字节数、SHA-256、年份、行数、单位/年、容器 ZIP 及成员路径、来源字段）；复算脚本：[`recompute.py`](recompute.py)。

> 本目录只对此 12 个经 TIGER 来源逐行核验的成员作出权利与复用说明，**不**把 GTAmap v1.1 其他混合来源包（如含 GADM/OSM/CTAmap 的包、中国数据）改授或覆盖。

---

## 1. 成员清单（单位/年、年份、行数、大小、SHA-256）

### PRI — Puerto Rico（15 个逐年快照：2011–2025）

| 成员（相对本目录） | 单位/年 | 观测年（快照） | 行数 | 字节 | SHA-256 |
|---|---:|---|---:|---:|---|
| [`data/PRI/PRI_adm0_timeseries.parquet`](data/PRI/PRI_adm0_timeseries.parquet) | 1 | 2011–2025（逐年） | 15 | 14,912,673 | `f9bbea221328700af70a26bf907f53702290f81abaa50056e7fdc35071de5299` |
| [`data/PRI/PRI_adm1_timeseries.parquet`](data/PRI/PRI_adm1_timeseries.parquet) | 1 | 2011–2025（逐年） | 15 | 3,969,424 | `620e0f7594d0de89586025dfce39149d83b376f516dca7fbbd774e9afc87bd21` |
| [`data/PRI/PRI_adm2_timeseries.parquet`](data/PRI/PRI_adm2_timeseries.parquet) | 78 | 2011–2025（逐年） | 1,170 | 40,153,631 | `1a09d85cb65dbc3accf8414518f8c235d4a16fe0703e412c18bd6c5ce245757f` |

- **PRI ADM2** 是 78 个 **municipio** × 15 年 = **1,170 行**；78 个单位/年的 `unit_id`、名称和 5 位代码（`72001`…`72153`，共 78 个；实测含一个偶数例外 `72054` Florida，其余为奇数 FIPS）在 15 年中均无增减或改名；`parent_unit_id` 全为 `u_fd53aa001906`（Puerto Rico ADM0）。每个年份含 78 个互异几何；全表共 653 个不同几何 WKB 哈希（多年间岛屿/海岸线有更新）。
- **PRI ADM1** 每年只有 **1 行**（`Puerto Rico`，`u_90e016649460`，`code=PRI`，父级为 ADM0 `u_fd53aa001906`），是 **整个属地的融合几何**，**不是**全部 78 个市镇。需要市镇层请使用本目录的 `PRI_adm2_timeseries.parquet`。`PRI_adm1` 的 `conf_note` 写“由同源 ADM0（TIGER 2025）并集派生，用于补全缺失的 ADM1 层级”，但实测 WKB 在 2011、2012、2013–2020、2021–2025 四组年份发生变化，与 ADM0 的年度几何版本一致（2021–2025 年 ADM1 与同年 ADM0 几何相等；2011–2020 年两者仅相差若干细小部件），不能把整列当作单一 TIGER 2025 静态几何重复。`date_precision=version_year`（其余 PRI 成员为 `year`）。
- **PRI ADM0** 每年 1 行（`Puerto Rico`，`u_fd53aa001906`），`geom_origin=dissolved_from_official`；几何版本同样为 2011、2012、2013–2020、2021–2025 四组，`area_km2` 约为 8,931.849 km²（各年小数末位略有差异）。2021 年起从 567 个面片减至 326 个面片，包围盒也缩小（离岸水域范围变化）。

### ASM — American Samoa（6 个双年快照：2014, 2016, 2018, 2020, 2022, 2024）

| 成员（相对本目录） | 单位/年 | 观测年（快照） | 行数 | 字节 | SHA-256 |
|---|---:|---|---:|---:|---|
| [`data/ASM/ASM_adm0_timeseries.parquet`](data/ASM/ASM_adm0_timeseries.parquet) | 1 | 2014, 2016, 2018, 2020, 2022, 2024 | 6 | 2,040,321 | `04488418d464f65798ec7b53f4ee5eeb67a4af8b47b0aa03e3472900f7600a9b` |
| [`data/ASM/ASM_adm1_timeseries.parquet`](data/ASM/ASM_adm1_timeseries.parquet) | 5 | 2014, 2016, 2018, 2020, 2022, 2024 | 30 | 2,160,991 | `dd6414858dc58ccd17fddd81118dccc8032e51a8c87a963f50aa36e9456939cb` |
| [`data/ASM/ASM_adm2_timeseries.parquet`](data/ASM/ASM_adm2_timeseries.parquet) | 16 | 2014, 2016, 2018, 2020, 2022, 2024 | 96 | 2,275,188 | `98cd3b209368359afcf71aa4c5253556e3d165bb4f12392672fe000ac1c00e7f` |

- ADM1 为 5 个单位/年（`Eastern`、`Manu'a`、`Rose Island`、`Swains Island`、`Western`，代码 `60010`–`60050`，`geom_origin=dissolved_from_official`）。
- ADM2 实测为 **16 个单位/年**（`official_actual`）：`Faleasao, Fitiuta, Ituau, Lealataua, Leasina, Ma'oputasi, Ofu, Olosega, Rose Island, Sa'ole, Sua, Swains Island, Ta'u, Tualatai, Tualauta, Vaifanua`（代码 `6001037700` 等）。**`conf_note` 文本写“ADM1=5 县、ADM2=15 county subdivision”，与实测 16 行/年不一致**；请以实际行/代码为准。
- 各层面积合计约 200.5378 km²，年际稳定；2014–2020 年 ADM1/ADM2 的包围盒西界（-171.142°）与 ADM0（-171.090°）略有差异，2022–2024 年三者一致。

### GUM — Guam（6 个双年快照：2014, 2016, 2018, 2020, 2022, 2024）

| 成员（相对本目录） | 单位/年 | 观测年（快照） | 行数 | 字节 | SHA-256 |
|---|---:|---|---:|---:|---|
| [`data/GUM/GUM_adm0_timeseries.parquet`](data/GUM/GUM_adm0_timeseries.parquet) | 1 | 2014, 2016, 2018, 2020, 2022, 2024 | 6 | 1,839,306 | `19cd4444bd2ec05e4540025086458370f29288ee51b2900b7792df71b9df4909` |
| [`data/GUM/GUM_adm1_timeseries.parquet`](data/GUM/GUM_adm1_timeseries.parquet) | 19 | 2014, 2016, 2018, 2020, 2022, 2024 | 114 | 2,818,112 | `bbeac1edc2b3eb55754a58e16db29ff133a4d2dde2999e8949e42c1bead5af7a` |
| [`data/GUM/GUM_adm2_timeseries.parquet`](data/GUM/GUM_adm2_timeseries.parquet) | 19 | 2014, 2016, 2018, 2020, 2022, 2024 | 114 | 2,519,250 | `d327429c4bd3f62017333bd256cfdbd10a4ed4247fa22dfafe0b5ed31b2cf382` |

- **重要限制：GUM ADM1 与 ADM2 是同一套 19 个 village/county subdivision 的重复层级表示**。每年 19 个 ADM1 与 19 个 ADM2 的 `unit_id`、名称、代码、几何逐一相同（`geom_equals=19/19`，逐年成立）；ADM0 的 `conf_note` 也写明关岛只有 19 个 village、无更下级。**不要把 ADM1 与 ADM2 当作两个嵌套层级或相加计数**。
- 6 个快照中每年 19 个单位，但跨年共 **24 个不同 `unit_id`**：2024 年 5 个市镇使用新的 `unit_id`/名称/代码（如 Agat→Hågat、Inarajan→Inalåhan、Merizo→Malesso'、Santa Rita→Sånta Rita-Sumai、Umatac→Humåtak），另有 `Talofofo`→`Talo'fo'fo` 改名（`unit_id` 未变）。面积合计约 544.43–544.45 km²；年际几何版本有变化（如 2014 年 29 个面片、2016–2020 年 30 个、2022–2024 年 29 个）。

### MNP — Northern Mariana Islands（6 个双年快照：2014, 2016, 2018, 2020, 2022, 2024）

| 成员（相对本目录） | 单位/年 | 观测年（快照） | 行数 | 字节 | SHA-256 |
|---|---:|---|---:|---:|---|
| [`data/MNP/MNP_adm0_timeseries.parquet`](data/MNP/MNP_adm0_timeseries.parquet) | 1 | 2014, 2016, 2018, 2020, 2022, 2024 | 6 | 3,260,732 | `0adeb98b37cee671aa9e7af1c4b93cc7549704e95f53010a3b8c10ffbcd4c7d4` |
| [`data/MNP/MNP_adm1_timeseries.parquet`](data/MNP/MNP_adm1_timeseries.parquet) | 4 | 2014, 2016, 2018, 2020, 2022, 2024 | 24 | 3,269,515 | `41753af3f88ac59c13b769d9021441ed369915a4f21b7548532fd28132b96b7b` |
| [`data/MNP/MNP_adm2_timeseries.parquet`](data/MNP/MNP_adm2_timeseries.parquet) | 4 | 2014, 2016, 2018, 2020, 2022, 2024 | 24 | 3,275,254 | `f6b2a6dbcea71ae579459d404da3b71c0cc566d2eeb68b9c2a9e33a62bde776d` |

- **重要限制：MNP ADM1 与 ADM2 同样是同一套 4 个 municipality 的重复层级表示**（`Northern Islands` 69085、`Rota` 69100、`Saipan` 69110、`Tinian` 69120）。每年 ADM1 与 ADM2 的 `unit_id`、名称、代码、几何逐一相同（`geom_equals=4/4`），**不要重复计数或当作两级嵌套**。
- 面积合计约 472.8424 km²（2014–2020）→ 472.8422 km²（2022–2024）；2022 年起面片数由 177 减至 61、包围盒略缩小，几何为年际更新版本，不是单一静态几何。

**合计：12 个 Parquet 成员，1,620 行，82,494,397 bytes。**

---

## 2. 来源字段实测（不是仅凭 `src_license` 推断授权）

逐行（1,620 行）读取小字段核验结果：

| ISO3 | `src_id`（实测） | `src_name`（实测） | `src_url`（实测） | `src_license`（实测） | `src_vintage` | `src_type` / `conf_grade` |
|---|---|---|---|---|---|---|
| PRI | `SRC-PRI-TIGER-YYYY`（15 个年度 ID，各 1 年） | `US Census TIGER/Line County YYYY（Puerto Rico municipio）` | `https://www2.census.gov/geo/tiger/TIGERYYYY/COUNTY/`（目录 URL，非具体文件） | `US Census Bureau 公共领域（Public Domain）` | 与 `snapshot_year` 相同（2011–2025） | `official` / `A` |
| ASM | `SRC-ASM-TIGER`（单一 ID） | `US Census TIGER/Line（American Samoa county / county subdivision）` | `https://www2.census.gov/geo/tiger/`（TIGER 根目录） | 同上 | 2014, 2016, …, 2024 | `official` / `A` |
| GUM | `SRC-GUM-TIGER`（单一 ID） | `US Census TIGER/Line（Guam county subdivisions）` | `https://www2.census.gov/geo/tiger/` | 同上 | 2014, 2016, …, 2024 | `official` / `A` |
| MNP | `SRC-MNP-TIGER`（单一 ID） | `US Census TIGER/Line（Northern Mariana Islands county）` | `https://www2.census.gov/geo/tiger/` | 同上 | 2014, 2016, …, 2024 | `official` / `A` |

- 每个成员内 `src_license` / `src_type` / `conf_grade` / `geom_origin` / `date_precision` 均为单一取值，来源机构单一（美国普查局 TIGER/Line），无跨来源混入。`src_id` 粒度不同：PRI 三个成员各自均有 15 个不同的年度 `src_id`（`SRC-PRI-TIGER-2011`…`SRC-PRI-TIGER-2025`），ASM/GUM/MNP 各成员则分别为单一 `src_id`（`SRC-ASM-TIGER`、`SRC-GUM-TIGER`、`SRC-MNP-TIGER`）。完整逐行原始值见 `MANIFEST.csv` 及 Parquet 小字段。
- `geom_origin`：所有 ADM0/ADM1 为 `dissolved_from_official`；所有 ADM2 为 `official_actual`。`date_precision`：PRI ADM1 为 `version_year`，其余为 `year`。
- PRI 的 `src_url` 字段精确到年度 `COUNTY` 目录；按 TIGER 命名规则推得的原始文件 `tl_YYYY_us_county.zip`（2011–2025 共 15 个）于 2026-12-15 实测 HTTP 200。例如：
  - 2011: <https://www2.census.gov/geo/tiger/TIGER2011/COUNTY/tl_2011_us_county.zip>（Content-Length 73,516,216）
  - 2025: <https://www2.census.gov/geo/tiger/TIGER2025/COUNTY/tl_2025_us_county.zip>（Content-Length 83,989,800；SHA-256 `9c6e9d9076abce2670d1de255de3710c35ecca00a7005d88e012dec52d95f763`）
- ASM/GUM/MNP 的 `src_url` 只记录到 TIGER 根目录，未在行内给出具体年度文件路径；本目录不对其精确上游文件名作超出字段的推断。

---

## 3. 质量、派生关系与已知限制

1. **观测年不是连续年度面板**：PRI 为 2011–2025 逐年 15 个快照（每年 1 个版本年）；ASM/GUM/MNP 仅 2014/2016/2018/2020/2022/2024 六个双年快照，不覆盖 2000–2013 或奇数年。`snapshot_year` 是版本年标签（`date_precision=year` 或 `version_year`），不是调查日/法律生效日。
2. **PRI ADM1 不能当作全部市镇**：每年仅 1 个融合后的 `Puerto Rico` 面；78 个 municipio 在 **PRI ADM2**（78 行/年 × 15 年 = 1,170 行）。PRI ADM1 的 `conf_note` 与实测年度几何版本不一致（见上），使用时应检查 WKB 或按年筛选，不能假定 15 年几何完全相同。
3. **GUM/MNP 的 ADM1 与 ADM2 是重复表示**：`GUM` 19 个 village、`MNP` 4 个 municipality 同时写入 ADM1 和 ADM2，几何/代码/unit_id 相同；不要当作两个不同层级或叠加计数。GUM 跨年有 24 个不同 `unit_id`（5 个 2024 年更名/改码的新 `unit_id` 加 1 个仅改名）。MNP 4 个单位跨年 `unit_id` 稳定。
4. **ASM 的 `conf_note` 与实际行数不一致**：`conf_note` 写“ADM2=15 county（county subdivision）”，实测为 **16 行/年**（含 `Rose Island`、`Swains Island` 等）。请以实际 `unit_id`/`code` 为准。ASM 2014–2020 年 ADM0 与 ADM1/ADM2 的极西包围盒不同（-171.090° vs -171.142°），2022–2024 年一致。
5. **`geom_origin=official_actual` 不等于“逐字节原样 TIGER 几何”**：
   - 将 **PRI ADM2 2025** 与官方 `tl_2025_us_county.zip` 的 78 个 PR county/municipio 对照：78/78 的 GEOID 与名称一致，**32/78 个多边形完全相等**，**46/78 个更小（沿岸水域被裁剪，均为面积缩小）**，几何部件数也可能增加；GTAmap 2025 年 78 个多边形面积合计 **0.7629 deg²**，TIGER 原文件为 **1.1780 deg²**。
   - TIGER 官方 2025 PR 78 县的 `ALAND=8,869.70 km²`、`AWATER=4,921.58 km²`、合计 `13,791.28 km²`；GTAmap 2025 年 `area_km2` 合计 **8,931.85 km²**（接近陆地+内陆水域，而非 TIGER 含近岸水域的全部面积）。因此本目录的几何和 `area_km2` 属于 **GTAmap 基于 TIGER 的裁剪/融合/整理派生结果**，不能当作 Census 官方总面积或法律边界。`conf_note` 中“多边形含沿岸水域，故面积大于陆地面积”的表述对 PR 仅比 ALAND 大约 0.7%，且远小于 TIGER 含水域总面积，需谨慎引用。
   - 本任务仅对 **PRI ADM2 2025** 与官方 TIGER 文件做了几何级对照；2011–2024 年及其他属地的上游几何未逐年重新下载比对（仅核验了年度 URL 可达与 GTAmap 发布成员哈希）。
6. **CRS 标注与源坐标系差异**：Parquet 的 `geo` 元数据（GeoParquet 1.0.0，WKB，`ARROW:extension:name=geoarrow.wkb`）声明 **WGS 84**；但 TIGER/Line 源 shapefile 的 `.prj` 为 **GCS_North_American_1983（NAD83）**。仅对 **2025 年 PRI ADM2** 与 TIGER 2025 county 源做过坐标对照：78 个单元中 32 个多边形数值完全相等，其余为基于同一坐标集的裁剪变小，未观察到坐标数值偏移；但数值相等也可能来自恒等/低精度操作，本任务无法核实 GTAmap 的坐标变换链路，不能据此断定绝对没有做过基准转换，也不建议对所有成员盲目再做一次转换。面向高精度或严格 WGS84/ITRF 用途时，应独立核实数据基准并选择合适的基准转换；不要仅凭元数据假定已完成转换。该对照仅限 2025 PRI ADM2，不外推到其他年份或其他属地成员。
7. **Schema 细节**：12 个文件列结构一致（20 列：`snapshot_year, iso3, level, unit_id, name, code, parent_unit_id, parent_name, area_km2, geom_origin, date_precision, src_id, src_name, src_url, src_license, src_vintage, src_type, conf_grade, conf_note, geometry`）；无空几何，Shapely 校验全部 `is_valid=True`，几何类型为 Polygon/MultiPolygon。**`snapshot_year` 类型不一致**：PRI ADM0 和 PRI ADM2 为 `string`，PRI ADM1 及 ASM/GUM/MNP 为 `int64`（保留原发布 schema，读取时请统一类型）。
8. **`area_sum_km2` 口径**：GTAmap 发布 `manifest.csv` 的 `area_sum_km2` 是所有行（所有年份）的 `area_km2` 求和（例如 PRI 为 133,977.74），**不是**某一年或属地的面积；计算年度面积请按 `snapshot_year` 过滤后求和。
9. **`conf_grade=A` 是 GTAmap 内部置信度字段**，不代表独立第三方精度认证；Census 官方对 TIGER/Line 数据不作精度担保且仅供统计采集/制表使用（见第 4 节官方原文）。本目录不含事件表（`*_timeline_events.csv`）和包内 README。
10. **来源 URL 粒度**：PRI 行内为年度目录 URL，ASM/GUM/MNP 行内为 TIGER 根目录；具体上游文件需按 TIGER 文档定位。`src_license` 字段仅作为发布包内的溯源字段，本目录的权利判断以下节官方条款为准，而不是仅凭该字段。

---

## 4. 来源、权利与引用条件（区分联邦公共领域与 GTAmap 原创整理）

### 4.1 官方条款依据（第一方页面，2026-12-15 核验）

美国普查局 **TIGER/Line Shapefiles Technical Documentation 2025, Chapter 1**（官方 PDF，HTTP 200，150,512 bytes；下载件 SHA-256 `ce40bee768cdb00f9dadc154ca0b1dc6ca91180c1b9362e5d2b70cbea2d75003`）：

<https://www2.census.gov/geo/pdfs/maps-data/data/tiger/tgrshp2025/TGRSHP2025_TechDoc_Ch1.pdf>

原文摘录（§1.1–1.2）：

> “No warranty, expressed or implied, is made with regard to the accuracy of the data in the TIGER/Line Shapefiles, and no liability is assumed by the United States Government in general, or the Census Bureau specifically, as to the positional or attribute accuracy of the data. The boundary information in the TIGER/Line Shapefiles is for statistical data collection and tabulation purposes only. Their depiction and designation for statistical purposes does not constitute a determination of jurisdictional authority or rights of ownership or entitlement and are not legal land descriptions.”

> “TIGER/Line® is a registered trademark of the Census Bureau. TIGER/Line cannot be used as or within the proprietary product names of any commercial product including or otherwise relevant to Census Bureau data and may only be used to refer to the nature of such a product. The Census Bureau requests that any repackaging of the TIGER/Line Shapefile data, documentation, and other files accompanying it for distribution include a conspicuously placed statement to this effect on the product's cover, the first page of the website, or elsewhere of comparable visibility. Further, Census Bureau trademarks, when used in reference to the nature of the product, should be accompanied by the ® (registered) symbol or ™ symbol, where convenient.”

> “Copyright protection is not available for any work of the United States Government (Title 17 U.S.C., Section 105). Thus, you are free to reproduce census materials as you see fit. We would ask, however, that you cite the Census Bureau as the source.”

同时核验了 TIGER/Line Shapefiles 官方入口页 <https://www.census.gov/geographies/mapping-files/time-series/geo/tiger-line-file.html>（HTTP 200）。Census API 的 Terms of Service 页仅适用于 API 服务，不作为本数据集的许可依据。

### 4.2 权利分层

| 组成 | 权利性质 | 复用/引用条件 |
|---|---|---|
| **联邦原始作品**：US Census Bureau TIGER/Line 的县/县辖区几何与属性（用于 PRI、ASM、GUM、MNP 的 4 个美国联邦属地） | 美国联邦政府作品；按上述官方 TIGER/Line 技术文档，美国版权法 17 U.S.C. §105 下不受版权保护（public domain）。本判断限定于美国联邦层面及上述适用属地；其他司法辖区、商标权和可能的数据库权利不在此断言范围内。 | 可自由复制/再分发；请引用 Census Bureau 为来源。再包装分发时请显著保留 TIGER/Line® 商标声明与免责声明，不得将 TIGER/Line 用作商业产品专有名称，也不得暗示 Census Bureau 背书。 |
| **GTAmap 原创整理与派生贡献**：字段结构、`unit_id`、`snapshot_year` 对齐、`area_km2`、`conf_grade/conf_note`、来源追踪、ADM0/ADM1 的官方县单元融合、以及 ADM2 中实测存在的沿海裁剪/几何整理等 | 按仓库根目录 `DATA_RIGHTS.md`，GTAmap 项目对其享有权利的原创数据整理贡献建议采用 **CC BY 4.0**（仅限项目方可授权部分）；底层联邦几何/属性仍为公共领域，不因整理而被“重新许可”或改变其公共领域地位。 | 使用本整理成果时请署名 `GTAmap Project (2026), GTAmap v1.1, https://gtamapdata.org/`，保留来源字段并注明是否修改；同时履行 TIGER/Line 引用与商标声明。 |
| **本目录文档/清单/脚本** | `README.md`、`MANIFEST.csv` 等原创整理文字与清单：按 `DATA_RIGHTS.md` 原创文档/整理贡献 CC BY 4.0 口径；`recompute.py` 原创代码：按 `DATA_RIGHTS.md` 所载项目代码许可口径（Apache-2.0，以仓库根实际 LICENSE 为准）。 | 同项目署名要求；引用官方条款原文时以 Census 原文为准。 |

**重要说明**：以上不是法律意见。`open-data/v1.1-country-packages.csv` 与 `v1.1-source-terms.csv` 等只提供校验/溯源索引，不能把某个字段值当成整库统一许可；本目录只针对已逐行核验为 TIGER 单一来源的 12 个成员，且已用第一方官方文档核实其公共领域声明与使用条件。

### 4.3 建议引用与再分发声明

```text
数据子集引用：
GTAmap Project (2026). GTAmap v1.1: US Census TIGER/Line-based members for
PRI, ASM, GUM, and MNP [Data subset]. https://gtamapdata.org/

上游来源引用：
U.S. Census Bureau. TIGER/Line Shapefiles (2011–2025 county files).
https://www2.census.gov/geo/tiger/
U.S. Census Bureau (2025). TIGER/Line Shapefiles Technical Documentation,
Chapter 1. https://www2.census.gov/geo/pdfs/maps-data/data/tiger/tgrshp2025/TGRSHP2025_TechDoc_Ch1.pdf

再分发/再包装时请附带：
“Includes data from the U.S. Census Bureau TIGER/Line Shapefiles. TIGER/Line® is a
registered trademark of the Census Bureau. This product is not a U.S. Census
Bureau product and is not endorsed by the Census Bureau. TIGER/Line boundaries
are for statistical data collection and tabulation purposes only and are not
legal land descriptions.”
```

---

## 5. 逐字节复算与校验（国家 ZIP → 成员）

12 个成员是 GTAmap v1.1 国家/地区 ZIP 内成员的**原样副本**。对应容器与整包 SHA-256（与 `open-data/v1.1-country-packages.csv` 及发布包 `countries/*.zip` 实测一致）：

| ISO3 | 公开 ZIP（规范 URL 前缀 `https://data.gtamapdata.org/data/packages/v1.1/`） | 容器路径 | ZIP 字节 | ZIP SHA-256 |
|---|---|---|---:|---|
| PRI | `countries/PRI.zip` | `countries/PRI.zip` → `PRI_adm{0,1,2}_timeseries.parquet` | 59,037,235 | `5285de1857f2fb375a8c1b872aac30af1d8ebe511fba633c41418af4d7397e35` |
| ASM | `countries/ASM.zip` | `countries/ASM.zip` → `ASM_adm{0,1,2}_timeseries.parquet` | 6,478,156 | `59aa3cd2328e3344c66159bde6926bf892f379408ef216d3b3fd637f6208fb46` |
| GUM | `countries/GUM.zip` | `countries/GUM.zip` → `GUM_adm{0,1,2}_timeseries.parquet` | 7,178,460 | `3e5cd11c049e6b56e45f72b4397a914050ef963546a64e69adfe5e6aa7e7576d` |
| MNP | `countries/MNP.zip` | `countries/MNP.zip` → `MNP_adm{0,1,2}_timeseries.parquet` | 9,806,809 | `4822e03c44aa2256c7d364a2adf9043fc20fe63ad9977cb4b008f24280ef3ddb` |

ZIP 内成员均为 **STORED（压缩方法 0）**，可流式直接切片读取；`MANIFEST.csv` 记录每个成员的容器路径、字节数和 SHA-256。本任务使用的 v1.1 发布清单 `manifest.csv`（公开对应地址 `https://data.gtamapdata.org/data/packages/v1.1/manifest.csv`）中这 12 个解包后成员的字节数/SHA-256 已逐一核对一致（公开地址本身未在本任务中重新下载全量比对）。

### 最短复算命令

在仓库根目录执行（`recompute.py` 只读输入、4 MiB 流式、不解析几何；校验失败不写半成品）：

```bash
# 1) 校验本目录 12 个文件（只读，不访问 ZIP）
python -I open-data/us-census/recompute.py verify

# 2) 直接从 4 个国家 ZIP 流式核对 12 个成员 + 整 ZIP SHA（不解压其他对象、不落盘）
python -I open-data/us-census/recompute.py verify \
  --zip-dir /path/to/v1.1/countries --skip-local

# 3) 从国家 ZIP 原样重抽取全部 12 个成员到独立目录（临时目录校验通过后才原子落盘）
python -I open-data/us-census/recompute.py extract OUT_DIR \
  --zip-dir /path/to/v1.1/countries

# 4) 只复算单个成员，例如 PRI ADM2（40,153,631 bytes）
python -I open-data/us-census/recompute.py extract OUT_DIR \
  --zip-dir /path/to/v1.1/countries --only PRI:adm2
```

不用脚本时，从公开下载的整包精确取成员（因成员为 STORED，`unzip -p` 直接输出原字节）：

```bash
curl -fsSL https://data.gtamapdata.org/data/packages/v1.1/countries/PRI.zip -o PRI.zip
sha256sum PRI.zip
# 期望 5285de1857f2fb375a8c1b872aac30af1d8ebe511fba633c41418af4d7397e35
unzip -p PRI.zip PRI_adm2_timeseries.parquet > PRI_adm2_timeseries.parquet
sha256sum PRI_adm2_timeseries.parquet
# 期望 1a09d85cb65dbc3accf8414518f8c235d4a16fe0703e412c18bd6c5ce245757f
```

也可以把 `/path/to/v1.1/countries` 换成任何包含 `PRI.zip`/`ASM.zip`/`GUM.zip`/`MNP.zip` 的本地目录。`verify --zip-dir` 仅打开 4 个 ZIP 的这 12 个成员流并校验 4 个整包哈希，不会解压/扫描其他大对象；`extract` 先在 `OUT_DIR/.us-census-extract-*` 暂存并逐个比对字节/SHA，全部成功后才 `os.replace` 到最终路径，失败时清空暂存且不留下输出文件（已实测损坏 ZIP 不会创建输出目录）。

---

## 6. 未纳入的更大对象与同许可公开原件

- **USA 国家包未复制**（整包过大，且不复制整个国家包）：`USA.zip` = 2,406,168,190 bytes，SHA-256 `b365ca21d6817916e93a5145f67f0bf632ce21033bbcb2a854997f3f8a90a19d`，公开地址 `https://data.gtamapdata.org/data/packages/v1.1/countries/USA.zip`。其三个成员同为 TIGER/Line 单一来源，可在需要时从同一主机获取并按公开 `manifest.csv` 校验：
  - `USA_adm0_timeseries.parquet` 139,632,693 bytes，`52449705bb3d17906a0b694f3ad68de6aebdca18ade02d3cf2012e6a850ded81`
  - `USA_adm1_timeseries.parquet` 327,440,519 bytes，`3d2e206719d56111271cf15b315b3afb80a73068e26c7765b93d94df9406d916`
  - `USA_adm2_timeseries.parquet` 1,939,089,793 bytes，`8120628779186bfb0dfcd6117713eb178f9182eb971b30cd2dabe51a2bac3728`
- **VIR、UMI 未纳入**：其 GTAmap 成员在 `src_id`/`src_license` 中记录为 GADM（`SRC-VIR-GADM`、`SRC-UMI-GADM41`，`GADM 学术/非商业限制`），不是 TIGER 单一来源、权利不满足本目录的清晰开放复用标准，故未复制，也不属于本目录授权范围。
- **同许可的上游 TIGER 原件链接**（公共领域、可独立校验；并非本目录文件）：2011–2025 年 `tl_YYYY_us_county.zip` 均已实测 HTTP 200，可直接从 `https://www2.census.gov/geo/tiger/TIGER{年份}/COUNTY/tl_{年份}_us_county.zip` 取得；例如 2025 年文件见 2 节给出的链接与 SHA-256。

---

## 7. 目录与校验文件

```text
open-data/us-census/
  README.md          # 本说明（含成员清单、实测限制、权利与复算）
  MANIFEST.csv       # 12 个成员的机器可读清单（字节/SHA/年份/行数/单位/来源/ZIP）
  recompute.py       # 只读校验与精确重抽取脚本（stdlib only；Python -I 可用）
  data/
    PRI/PRI_adm0_timeseries.parquet
    PRI/PRI_adm1_timeseries.parquet
    PRI/PRI_adm2_timeseries.parquet
    ASM/ASM_adm0_timeseries.parquet
    ASM/ASM_adm1_timeseries.parquet
    ASM/ASM_adm2_timeseries.parquet
    GUM/GUM_adm0_timeseries.parquet
    GUM/GUM_adm1_timeseries.parquet
    GUM/GUM_adm2_timeseries.parquet
    MNP/MNP_adm0_timeseries.parquet
    MNP/MNP_adm1_timeseries.parquet
    MNP/MNP_adm2_timeseries.parquet
```

最终核对（2026-12-15）：12 个本地成员、12 个 ZIP 成员流及 4 个整 ZIP 哈希全部通过 `recompute.py verify`；未修改 `v1.1-*.csv`、其他子目录、中国数据或原发行树；未执行任何远端 git 操作。
