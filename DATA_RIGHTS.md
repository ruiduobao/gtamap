# GTAmap v1.1 数据来源、许可与复用说明

> 核查日期：2026-12-15；许可口径更新：2026-12-17。本文说明 GTAmap v1.1 哪些部分可以由项目方许可、哪些权利属于第三方，以及公开文件实际能核验什么；不是法律意见。
>
> **项目自有内容统一采用 CC BY 4.0。** GTAmap 项目自有数据、汇编/整理、原创代码与网站文档按 Creative Commons Attribution 4.0 International（CC BY 4.0，根目录 `LICENSE` 提供正式全文，<https://creativecommons.org/licenses/by/4.0/>）许可。国家/地区包、全球几何和网页预览中的第三方内容与源数据仍按来源分别适用其原条款，不由项目许可重新授权；逐要素 `src_license`、上游原文及第 5 节为准。既往以 Apache-2.0 发布的副本仍按 Apache-2.0 适用，本次变更不撤销既有授予。GTAmap v1.1 尚无已分配的 GTAmap DOI。

## 1. 权利范围和许可口径

| 对象 | 项目方能否授权 | 本项目口径 | 主要限制 |
|---|---|---|---|
| 站点、构建和整理脚本等原创代码 | 可以，仅限项目原创部分 | **CC BY 4.0**（根目录 `LICENSE` 提供正式全文；第三方依赖除外） | 保留署名、许可链接和修改说明；第三方组件按自身许可（例如 `assets/vendor/sqljs/LICENSE`）；不得把 CC BY 4.0 套用到第三方代码、字体、底图或数据。此前按 Apache-2.0 发布的副本仍适用 Apache-2.0，不撤销既有授予。 |
| 原创文档、说明文字、目录编排、覆盖统计 | 可以，仅限项目方享有权利的原创表达、选择和编排 | **CC BY 4.0** | 署名、附许可链接、注明是否修改。不覆盖文档中引用的第三方数据、地图、条款原文或商标。 |
| 项目原创的整理元数据与索引 | 可以，仅限原创整理、字段结构、校核记录和统计；不吞并被描述数据的上游权利 | **CC BY 4.0** | 例如 `stats.json`、`catalog.json`、`country_manifest.csv`、`country_zip_contents.json`、`open-data/v1.1-country-packages.csv`、`open-data/v1.1-source-terms.csv` 中属于项目原创的编排和统计部分。这些文件不是底层几何的开放许可。 |
| 项目原创的事件整理、注释或派生计算 | 仅限项目方可授权且能与第三方内容分开的原创贡献 | **CC BY 4.0**（仅限可分离的原创部分） | 底层官方记录、第三方文字、来源几何及其组合若含第三方权利，不因项目整理而变成项目方可单独许可的内容；无法分离时不得整体标为 CC BY 4.0。 |
| 国家/地区 ZIP、全球 GeoParquet、网页 GeoJSON、PMTiles、包内 README 中引用的几何和事件 | 不能整体授权；大量内容属于第三方或权利不明 | **项目自有且可分离的部分纳入 CC BY 4.0；第三方来源内容不纳入**；逐来源遵守条款 | GADM 派生部分受限；OSM 派生部分有 ODbL 义务；中国包含 CTAmap 来源；官方/聚合来源和全球层的许可状态须逐项核对。详见第 5 节。 |
| 第三方依赖、字体、底图、瓦片和引用材料 | 不能授权 | 适用各自许可 | 保留原权利声明和许可文本，不用 GTAmap 的许可替代。 |

**可直接引用的项目声明：**

```text
GTAmap project-owned data, compilations, code and website documentation: CC BY 4.0
(https://creativecommons.org/licenses/by/4.0/; full legal text in the repository LICENSE).
Third-party data, geometries, software and other third-party materials retain their own
source terms and are not relicensed by GTAmap; inspect the per-feature provenance fields
and DATA_RIGHTS.md.
```

原创部分的推荐署名：`GTAmap Project (2026), GTAmap v1.1, https://gtamapdata.org/, licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).` 如修改了原创内容，应注明修改；如使用了数据，还应同时保留 `src_name`、`src_url`、`src_license` 等溯源字段并遵守对应上游条款。

## 2. 面向普通用户：许可明确开放的部分和入口

以下列出普通用户可复用的项目自有内容（统一 CC BY 4.0）和已核验来源的研究子集。第三方数据仍按各自上游条款；项目 CC BY 4.0 不覆盖第三方权利，也不表示国家包或全球几何整体开放。

| 可复用部分 | 具体入口 | 许可 | 使用限制 |
|---|---|---|---|
| 站点原创说明和文档 | `https://gtamapdata.org/`、`https://gtamapdata.org/about`、`https://gtamapdata.org/download`、`https://gtamapdata.org/docs/en/attribution` 及公开仓库中的原创文档 | CC BY 4.0 | 仅限项目原创文字和编排；页面展示的地图、引用的第三方材料、数据接口和第三方商标不属于该许可范围。 |
| 原创覆盖统计和目录元数据 | `https://data.gtamapdata.org/data/packages/v1.1/stats.json`、`https://gtamapdata.org/catalog.json`、`https://data.gtamapdata.org/data/packages/v1.1/country_manifest.csv`、`https://data.gtamapdata.org/data/packages/v1.1/country_zip_contents.json` | CC BY 4.0（仅原创编排和统计部分） | 统计数字和目录本身不授予其中所列 ZIP、GeoJSON、Parquet 或 PMTiles 的复用权。`catalog.json` 在站点根目录，不在 `data.gtamapdata.org/data/packages/v1.1/` 下。 |
| 整包校验与逐来源索引 | [国家包清单](open-data/v1.1-country-packages.csv)（整 ZIP 字节数、SHA-256、规范 URL）、[正式成员清单](open-data/v1.1-release-members.csv)、[资产清单](open-data/v1.1-assets.csv)、[逐来源计数](open-data/v1.1-source-terms.csv) | CC BY 4.0（仅项目原创索引整理部分） | 索引用于核验和溯源；计数不是许可结论，也不能替代逐要素 `src_license/src_url` 和上游原文核查。 |
| 美国普查局来源研究子集 | [子目录说明与下载](open-data/us-census/README.md)、[12 个成员清单](open-data/us-census/MANIFEST.csv) | GTAmap 原创整理按 CC BY 4.0；美国联邦原始作品为公共领域，详见子目录 | 仅覆盖 PRI、ASM、GUM、MNP 的 12 个指定成员，保留来源、商标和引用声明；不覆盖其他包或附属对象。 |
| 项目原创源代码 | 仓库源码树及根目录 [LICENSE](LICENSE) | CC BY 4.0 | 第三方依赖除外，保留署名、许可链接和修改说明；旧版 Apache-2.0 副本不撤销；不授予第三方代码或数据包权利。 |

**直接使用开放研究数据：** 可从[美国普查局子集说明](open-data/us-census/README.md)进入 12 个成员的下载链接，并按[清单](open-data/us-census/MANIFEST.csv)核验字节数和 SHA-256。子目录说明分别列出美国联邦原始作品与 GTAmap 原创整理的权利、来源引用和商标声明，以及年份、层级和几何使用限制。

**使用其他数据包前：** 先读包内 `README.txt` 和每要素的 `src_name`、`src_url`、`src_license`，再判断能否复制、改编、再分发或商用。不要把整 ZIP、全球 GeoParquet、网页 GeoJSON 或 PMTiles 当作已确认整体开放的数据。对 GADM、OSM、CTAmap 或各国官方来源的使用，分别参见第 5 节。

## 3. 公开地址、文件与数量口径

以下为 2026-12-15 的匿名访问记录，是当时的状态；初次检查以 HEAD 和小型文本 GET 为主。后续发行核验对 244 个 ZIP 逐包核对公网 HEAD 长度，并对较小的 BVT、SXM 两包另做公网完整 GET；没有因此取得其他公网 ZIP 的完整字节。

| 用途 | 地址/模式 | 核验结果 |
|---|---|---|
| 站点首页 | `https://gtamapdata.org/` | 200 |
| 下载页 | `https://gtamapdata.org/download` | 200（`/download.html` 跳转至此） |
| 当前来源/许可说明页 | `https://gtamapdata.org/docs/en/attribution` | 200 |
| 数据集元数据 | `https://gtamapdata.org/dataset.json` | 200 |
| 文件目录元数据 | `https://gtamapdata.org/catalog.json` | 200 |
| 数据分发根地址 | `https://data.gtamapdata.org/data/packages/v1.1/` | 下列具体对象可访问 |
| 国家/地区 ZIP | `https://data.gtamapdata.org/data/packages/v1.1/countries/{ISO3}.zip` | 例如 `AFG.zip` 200、14,896,473 字节；`CHN.zip` 200、2,472,040,215 字节；均与 `country_manifest.csv` 一致 |
| 网页简化 GeoJSON | `https://data.gtamapdata.org/data/packages/v1.1/web/{name}.geojson` | 例如 `global_adm1_2025.geojson` 200、162,862,622 字节 |
| 研究级全球 GeoParquet | `https://data.gtamapdata.org/data/packages/v1.1/global/{year}/gtamap_adm0_{year}.geoparquet`；ADM1、ADM2 将文件名中的 `adm0` 分别换为 `adm1`、`adm2`（`year` 为 2000、2010、2020、2025） | 12 个地址全部 200；抽样 `2025/gtamap_adm2_2025.geoparquet` 为 2,599,136,737 字节，与清单一致 |
| 地图 PMTiles | `https://data.gtamapdata.org/data/packages/v1.1/pmtiles/map/{name}.pmtiles` | 例如 `adm0_2000.pmtiles` 200、22,466,207 字节，与 `catalog.json` 一致 |
| 公开成员校验清单 | `https://data.gtamapdata.org/data/packages/v1.1/manifest.csv` | 200、110,551 字节；与发布侧 `data/manifest.csv` 逐字节相同（见第 4 节） |
| 国家包字节清册 | `https://data.gtamapdata.org/data/packages/v1.1/country_manifest.csv` | 200、12,034 字节；与发布侧 `data/country_manifest.csv` 相同 |
| 统计和目录内容 | `https://data.gtamapdata.org/data/packages/v1.1/stats.json`、`https://gtamapdata.org/catalog.json` | `stats.json` 200、1,282 字节，与发布侧 `data/stats.json` 同哈希；`catalog.json` 200，含 280 项且 `doi: null` |

**必须分开的数量口径：**

- **国家包下载量**：244 个国家/地区 ZIP 的容器字节之和为 **27,875,457,063 字节**（十进制 27.875 GB；25.961 GiB）。这是 `country_manifest.csv` 中 244 个 `zip_bytes` 的和，不包含全球 GeoParquet、网页 GeoJSON 或 PMTiles。
- **发行成员总量**：公开 `manifest.csv` 所列 712 个解包/发行成员的字节之和为 **42,540,806,182 字节**（十进制 42.54 GB；39.62 GiB）。其中 683 个国家成员 Parquet 合计 27,874,625,963 字节，12 个全球 GeoParquet 合计 14,662,831,444 字节；它们不是 ZIP 容器的大小。
- **站点统计字段**：`stats.json` 自报 `country_zips: 244`、`size_gb: 43.01`、`timeseries_rows: 511244`、`global_geoparquet_files: 12`、`global_geoparquet_bytes: 14662831444`、`files: 297`。这些是站点自己的统计口径，`size_gb: 43.01` 不能当作 244 个 ZIP 的合计，也不能说成研究发行清单的总量。
- 2026-12-15 的检查中，12 个全球研究级 GeoParquet 地址均返回 200；`dataset.json` 与 `catalog.json` 当时各列 280 项（4 个顶层 CSV、244 个 ZIP、15 个 GeoJSON、17 个 PMTiles），未列出上述 12 个全球 GeoParquet；`catalog.json` 的 `doi` 为 `null`。网页 GeoJSON 和 PMTiles 的具体对象与可访问性见 [资产清单](open-data/v1.1-assets.csv)，不要将目录条目数视为逐项完整下载或哈希验证结果。
- [美国普查局子集](open-data/us-census/README.md)随仓库提供 4 个属地（PRI、ASM、GUM、MNP）各 ADM0、ADM1、ADM2 的 **12 个完整 GeoParquet 成员，1,620 条跨年记录、82,494,397 字节**。它们是国家 ZIP 成员的原样副本；来源字段逐行指向 US Census TIGER/Line，GTAmap 几何存在融合或整理。该范围不含包内其他对象。来源、年度覆盖、权利、已知几何和层级限制见子目录说明及 [成员清单](open-data/us-census/MANIFEST.csv)。

## 4. 校验清单：两份同名清单与 712/701 的真实关系

### 4.1 不要把两份 `manifest.csv` 混为一件

| 文件 | 大小与 SHA-256 | 表头身份 | 行数与摘要 | 是否等于公开端点 |
|---|---|---|---|---|
| [官网版本 `data/manifest.csv`](data/manifest.csv) | 110,551 字节；`9f2c68b7af7d810dadcb01b2fe790275f739ba6c1ead461d1f81b6741fe42c07` | `gtamap_v1.1_staging manifest ... single-pass sha256+parquet-meta` | 712 行；701 行有 SHA-256，11 行空白 | **是**：公开 `.../v1.1/manifest.csv` 的大小和 SHA-256 完全一致 |
| [正式成员清单 `open-data/v1.1-release-members.csv`](open-data/v1.1-release-members.csv)（发布侧 `release/manifest.csv`） | 122,688 字节；`f0492b2d2b65582acd356276541f5a08318a45043a8f9da9c2fb06296df66b8c` | `gtamap_v1.1_staging publication manifest ... sha256=all files` | 712 行；712 行均有 SHA-256（比上一份多填了 11 个非 Parquet 的哈希）；路径和字节值相同 | **否**：公开端点提供的是上面的 110,551 字节版本，不是这份 publication manifest |

公开端点还与发布侧 `data/` 下的 `country_manifest.csv`、`country_zip_contents.json`、`index.json`、`stats.json`、`events_summary.csv` 逐一 SHA-256 相同。也就是说，公开 `manifest.csv` 对应的是发布侧 **数据目录的 staging 清单**，不是 `release/` 目录的同名 publication manifest。

### 4.2 712 项与 701 个摘要

公开 `manifest.csv` 跳过首行 `#` 注释后的表头为：

`path,bytes,sha256,n_rows,iso3,level,years_covered,area_sum_km2,note`

- **712 条记录 = 701 个 Parquet-format 项 + 11 个非 Parquet 元数据/附属项。**
- **701 个有摘要的项**全部是 Parquet 格式：689 个 `.parquet` + 12 个 `.geoparquet`。按顶层目录分：683 个 `countries/` 下国家成员 Parquet、6 个 `crosswalk/` 下 Parquet、12 个 `global/` 下 GeoParquet。
- **11 个无摘要项**全部是 `note=non_parquet`：8 个 CSV、2 个 Markdown、1 个 GPKG（即 `countries/CHN/CHN_south_china_sea_claim_line.gpkg`）。
- 6 个 `crosswalk/` Parquet 的 SHA-256 均有效，只是 `n_rows` 为空并标注 `parquet_meta_failed:ArrowInvalid`；这是行数元数据读取失败，不是缺少校验摘要。
- 清单路径是解包后的成员路径，不是 ZIP 内路径；`release/manifest.csv` 虽然给 11 个非 Parquet 项也补了 SHA-256，但同样没有 244 个 ZIP 容器本身的条目。

### 4.3 当前能验证到哪一级

- 解包后优先使用[正式 712 项成员清单](open-data/v1.1-release-members.csv)逐项核对字节数和 SHA-256；[官网 701 项有哈希的清单](data/manifest.csv)可核对其中 701 个 Parquet 格式成员。12 个全球 GeoParquet 可按 `global/` 路径对应。
- 验证完整 ZIP 应使用[国家包清单](open-data/v1.1-country-packages.csv)的 `zip_bytes` 和 `zip_sha256`。244 个摘要来自对本地实际发行 ZIP 的完整字节计算；2026-12-15 已逐包核对公网 HEAD 长度，另对 BVT、SXM 做公网完整 GET 并核对整包摘要。其余公网 ZIP 的 HEAD 只验证长度，不证明公网内容与本地文件逐字节相同；使用者下载后应自行计算 SHA-256。
- 成员清单不含 ZIP 容器，也不覆盖 15 个网页 GeoJSON、17 个 PMTiles 或公开元数据文件本身。整包清单与成员清单用途不同；仅核对长度无法确认文件内容。

## 5. 第三方来源：限制、义务和缺口

### 5.1 GADM

GADM 官方许可页（`https://gadm.org/license.html`，2026-12-15 核验返回 200）原文：

> “The data are freely available for academic use and other non-commercial use. Redistribution or commercial use is not allowed without prior permission.”

该页还说明：用 GADM 数据制作地图用于学术文章是允许的，文章及其中的地图可按开放许可发表；**奥地利（Austria）适用不同的许可——Creative Commons Attribution-ShareAlike 2.0（来源：Government of Austria）**。因此不能把 GADM 概括成单一的无条件非商业许可。

GTAmap 的公开归属说明表示数据中存在 GADM 回退/派生要素。[逐来源 CSV](open-data/v1.1-source-terms.csv) 中，对 `src_id`、`src_name`、`src_license` 任一字段做不区分大小写的 `GADM` 子串筛选，得到 **126 个 ISO、250 个 ISO×层组合、17,006 条跨年记录**。这是明确标记出的记录下界：来源标注可能不完整或存在其他表述；跨年记录不等于独立地理单元数，筛选也不构成权利或法律结论。

对实际使用的 GADM 来源要素：

- 学术和其他非商业用途本身不等于取得再分发许可；**未经 GADM 事先许可不得再分发或商用**，公开 ZIP 或全球层可下载也不构成许可。
- 不能只加一个“非商业”标签就宣称可依 CC BY 或任何开放许可发布含 GADM 几何的整包；奥地利要素还须按 BY-SA 2.0 单独核对。
- 在将整库作为开放数据发布前，应取得 GADM 明确许可，或移除相应几何并以可兼容的开放来源替换，随后重新生成、复核和披露。GTAmap 没有声称已经取得这种许可。具体受影响要素应以每个交付物中的 `src_name`、`src_url`、`src_license`、`geom_origin` 和相关原始许可为准。

### 5.2 CTAmap（中国包来源）

Zenodo API 记录（`https://zenodo.org/api/records/20234673`，2026-12-15 返回 200）显示：

- DOI：`10.5281/zenodo.20234673`（记录概念 DOI 为 `10.5281/zenodo.20234672`）；DOI 链接 `https://doi.org/10.5281/zenodo.20234673` 返回 200 并转到 `https://zenodo.org/records/20234673`。
- 标题：*CTAmap: A continuous vector dataset of Chinese administrative divisions from 2000 to 2026*；发布日期 2026-05-16；作者：Cheng, Rui；Hu, Yunfeng；Xiao, Chiwei；Wang, Yanjun。
- `license.id` 为 **`cc-by-4.0`**；记录的 `version` 字段为空。

结论和缺口：

- **CTAmap 记录自身声明 CC BY 4.0。** [逐来源 CSV](open-data/v1.1-source-terms.csv) 中，中国的四个成员合计 88,209 条跨年来源记录的 `src_license` 提及 CC BY；这是来源字段统计，不能扩展为中国 ZIP 中所有附属对象或全部内容均获 CC BY 授权。GTAmap 不能把 CTAmap 的数据改称为项目自有，也不能用 GTAmap 的声明替代 CTAmap 的署名和 CC BY 4.0 条件；使用相应来源时应保留 CTAmap 作者、标题、DOI、许可链接及修改说明。
- **这个 DOI 是 CTAmap 的，不是 GTAmap 的。** 不得把它填作 GTAmap 的 DOI 或 GTAmap 数据的 Zenodo 记录；GTAmap 目前没有已分配 DOI。
- 现有站点文档将中国包来源写为 CTAmap v2.1，但 Zenodo 元数据未填写 `version`；包装与记录版本之间的对应关系仍需按版本/内容核对，不能写成逐字节已核。
- 2026-12-15 抽查的 CHN、AFG、ABW 包 `README.txt` 未完整列出具体来源许可。CHN 四个时序成员的来源记录标注 `SRC-CHN-CTAMAP` / `CC BY 4.0`，行数分别为 27、918、9,945、77,319；[下载 CHN 包](https://data.gtamapdata.org/data/packages/v1.1/countries/CHN.zip)。这些标注只覆盖四个成员，**不自动覆盖包内 GPKG、事件 CSV 或全球层**，也不证明与 CTAmap 记录逐字节相同。使用时结合逐要素来源、上游记录及实际修改核对，并按适用许可保留署名、许可链接和修改说明。
- [CTAmap 原始记录及作者](https://doi.org/10.5281/zenodo.20234673)和 [CC BY 4.0 署名与修改要求](https://creativecommons.org/licenses/by/4.0/)可直接查阅。GTAmap 与该记录间的具体修改尚未由上述证据逐项核实；请依据实际处理记录说明已知修改，不要将来源标注当作完整修改记录。

建议的 CTAmap 引用（依据上述记录元数据）：`Cheng, Rui; Hu, Yunfeng; Xiao, Chiwei; Wang, Yanjun (2026). CTAmap: A continuous vector dataset of Chinese administrative divisions from 2000 to 2026 [Data set]. Zenodo. https://doi.org/10.5281/zenodo.20234673 (CC BY 4.0).`

### 5.3 OpenStreetMap（OSM）

[OSM 官方版权页](https://www.openstreetmap.org/copyright)说明 OpenStreetMap 数据按 **Open Database License (ODbL)** 提供，OSM 的文档采用 CC BY-SA 2.0。应按实际使用形式区分 [ODbL 1.0 正式条款](https://opendatacommons.org/licenses/odbl/1-0/)中的数据库与产生的作品：

- **署名与提示**：使用 OSM 数据时保留 `© OpenStreetMap contributors` 署名并说明数据按 ODbL 提供。ODbL §4.3 要求公开使用由数据库产生的作品（Produced Work，例如渲染地图）时，以合理方式提示其来源及 ODbL；具体展示方式可参照 [OSMF 署名指南](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines)。
- **衍生数据库**：公开使用衍生数据库（Derivative Database），或公开使用由其产生的作品时，§4.4 要求该衍生数据库按 ODbL、符合条款的后续版本或兼容许可提供；§4.6 还要求向使用者提供机器可读的衍生数据库、全部变更，或制作变更的方法，并满足其中的费用条件。
- **地图等产生的作品**：ODbL 不要求所有渲染地图或其他 Produced Work 本身均以 ODbL 或同一许可发布；但来源提示及适用的衍生数据库开放义务仍须履行。具体结果是否构成衍生数据库，应依据实际处理和发布形式判断。不能以 CC BY 4.0 取代适用的 ODbL 数据库义务。

### 5.4 各国官方、联合国及聚合器来源（含未知项）

公开版本按 `src_name`、`src_url`、`src_license`、`src_vintage`、`geom_origin`、`conf_grade` 等字段记录逐要素来源。各国统计/测绘机构、UN OCHA/COD-AB、geoBoundaries 等来源的许可并不相同：有的要求署名，有的要求相同方式共享，有的限制商用或再分发，也有未记录完整的情况。本次没有逐要素全量审计，因此不能把 `src_license` 中简写的 “CC BY”“OGL”“公共领域”等标签当成所有要素均已验证可商用的证明。对限制不明或受限的要素，应向原发布者核对当前条款、取得许可或使用可兼容的开放替换数据。

### 5.5 边界表达/官方制图要求与数据版权是两件事

- **数据版权与数据库许可**决定数据能否复制、改编、再分发；GADM、CTAmap、OSM 等条款属于这一层。
- **官方制图、边界表达和地图发布要求**可能规范地图如何展示或使用；这是另一层，不当然等于数据版权许可。GTAmap 现有说明把全球层表述为“中国国家制图标准派生几何”，但本次核查没有取得第一手法律文件证明该制图标准本身创设、转移或限制了数据版权/数据库权利。因此本文不把“国家制图标准”写成某一版权许可，也不据此断言它必然禁止数据开放；应把这一制图/表达要求单独披露和核对。
- 同样，CC BY 等开放数据许可不能豁免使用者所在地适用的地图发布、边界表达或行业合规要求。全球层的公开可访问性也不表示其全部第三方几何已确认可整体开放；在来源清查前，全球层不纳入项目 CC BY 4.0 范围。

## 6. 权利与事实的第一手来源

| 依据 | 链接 | 2026-12-15 访问 | 支持的要点 |
|---|---|---|---|
| GADM 官方许可 | `https://gadm.org/license.html` | 200，正文已读取 | 学术/非商业可免费使用；再无事先许可不得再分发或商用；奥地利例外为 CC BY-SA 2.0。 |
| OSM 官方版权/许可页 | [OpenStreetMap 版权页](https://www.openstreetmap.org/copyright)；[OSMF 署名指南](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines) | 版权页 2026-12-15 返回 200 | OSM 数据按 ODbL；署名指引；OSM 文档为 CC BY-SA 2.0。 |
| ODbL 1.0 全文 | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) | 200，正文已读取 | §4.3 产生的作品提示；§4.4 衍生数据库许可；§4.6 提供衍生数据库或变更。 |
| CTAmap Zenodo DOI | `https://doi.org/10.5281/zenodo.20234673` | 200，跳转 `https://zenodo.org/records/20234673` | CTAmap 的 DOI；不能当作 GTAmap DOI。 |
| CTAmap Zenodo API | `https://zenodo.org/api/records/20234673` | 200，元数据已读取 | 标题、作者、发布日期、`cc-by-4.0`、概念 DOI、空 `version`。 |
| CC BY 4.0 | `https://creativecommons.org/licenses/by/4.0/` | 200 | 项目自有数据、汇编、原创代码与网站文档的统一许可文本（正式原文）。 |
| Apache License 2.0 | `https://www.apache.org/licenses/LICENSE-2.0` | 200 | 历史版本代码许可文本；旧版授予不追溯撤销，仍按原条款适用。 |
| GTAmap 站点及元数据 | `https://gtamapdata.org/`、`/about`、`/download`、`/docs/en/attribution`、`/dataset.json`、`/catalog.json` | 均 200 | 项目自述、来源说明、当前目录与 `doi: null`。 |
| GTAmap 分发文件 | 见第 3 节的具体地址及[资产清单](open-data/v1.1-assets.csv) | 2026-12-15 按第 3 节所列范围核验 | 区分目录记录、抽样 HEAD、逐包 HEAD 和完整 GET；各自不代表其他对象已完整验证。 |
| US Census TIGER/Line 官方文件 | [2025 技术文档第 1 章](https://www2.census.gov/geo/pdfs/maps-data/data/tiger/tgrshp2025/TGRSHP2025_TechDoc_Ch1.pdf)；[子集说明](open-data/us-census/README.md) | 子目录记录了 2026-12-15 的核验 | 联邦作品及商标、引用、精度和边界用途说明；本子集逐行来源和派生范围。 |

如网站旧页面、旧译文或包内说明与本文存在差异，请结合正式仓库 [LICENSE](LICENSE)、逐要素来源及各来源权利人的原始条款核对；网站的可下载状态或单个许可徽章不构成对全库第三方内容的再授权。
