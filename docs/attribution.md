# 引用与许可 / Attribution & License

> 使用 GTAmap 发表成果时请引用本数据集，并写明实际使用的版本号（当前为 v1.1）。GTAmap 尚无已分配的 DOI。
>
> **GTAmap 项目原创内容统一采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 许可：** 网站与 GitHub 仓库中的项目原创内容（公开文档、说明、目录编排、覆盖统计与软件）统一适用 CC BY 4.0。第三方数据与边界几何保留其原始来源条款（`src_license`）与条件，不在项目 CC BY 4.0 授权范围内，也不存在覆盖全库第三方数据的单一 CC BY 许可（GADM 派生要素受非商业及再分发限制，OSM 派生数据适用 ODbL，各国官方/聚合来源各自条款）。逐要素 <code>src_license</code> 为权威依据（见 §3、§4）。

## 1. 引用格式 / Citation

GTAmap v1.1 尚无已确认的 Zenodo 记录或 DOI。正式引用时请写明实际使用的版本号（当前为 v1.1）；待真实归档记录发布后再补记录 URL 与 DOI，不要编造或代入其他数据集的 DOI（例如 CTAmap 的 DOI 仅属于 CTAmap）。

### 1.1 BibTeX

```bibtex
@dataset{gtamap_v1_1_2026,
  author = {{GTAmap Project}},
  title = {GTAmap v1.1: Global Multi-year Administrative Divisions Dataset (2000--2026)},
  year = {2026},
  version = {1.1},
  url = {https://gtamapdata.org/},
  note = {Record administrative level, snapshot year and access date. DOI pending.}
}
```

### 1.2 APA（第 7 版）

> GTAmap Project. (2026). *GTAmap v1.1: Global multi-year administrative divisions dataset (2000–2026)* (Version 1.1) [Data set]. https://gtamapdata.org/

### 1.3 GB/T 7714—2015

> GTAmap Project. GTAmap v1.1: 全球多年度行政区划数据集（2000–2026）[DS/OL]. (2026-09-29). https://gtamapdata.org/ （请补实际访问日期）。

### 1.4 论文方法节的推荐表述

> 行政区划边界来自 GTAmap v1.1（GTAmap Project, 2026）。该版本包含 244 个逐国/区域包目录及 243 个全球 ADM0 实体；具体年份、层级与来源因国家而异。本文仅使用置信度为 A/B 级（`conf_grade ∈ {A, B}`）且几何来源为真实官方（`geom_origin = official_actual`）的要素。

## 2. 项目原创贡献的许可（已确定）

| 对象 | 许可 | 范围与条件 |
|---|---|---|
| 站点与 GitHub 原创软件、构建与整理脚本 | **[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)** | 项目原创代码与内容统一采用 CC BY 4.0（署名、附许可链接、注明修改）；第三方依赖除外（例如 `assets/vendor/` 适用其自身许可）。 |
| 原创文档、说明、目录编排、覆盖统计 | **[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)** | 署名、保留许可链接、注明修改；不覆盖文档中引用的第三方数据、许可原文、图件或代码。覆盖统计等事实性汇总在可受版权保护的范围内适用。 |
| 项目原创的数据整理贡献 | **[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)** | 仅限项目方可授权且不吞并第三方权利的部分（如自主设计的字段结构、来源追踪、校核记录与原创整理）。若文件或记录整体是第三方数据的复制、改编或数据库衍生品，则不能只贴 CC BY 4.0。 |
| 国家/地区包、全球几何、网页预览和瓦片 | **不纳入项目 CC BY 4.0；逐来源确认** | 混合权利：含大量第三方边界几何，保留各自原始 `src_license` 来源条款；受限部分未取得再分发授权前不得按开放许可再分发。 |
| 第三方数据与服务条款 | **随来源条款（保留原始 `src_license`）** | 第三方权利保留；项目自身许可不覆盖、不替代上游条款，也不授予第三方数据的任何权利。 |

**机器可读许可链接：** 站点公开页面通过 `<link rel="license" href="https://creativecommons.org/licenses/by/4.0/">` 与 Schema.org JSON-LD `license` 标明项目内容许可；国家/地区目录页、详情页及国家 JSON 均显式给出项目 CC BY 4.0 许可与第三方来源条款说明，同时保留逐来源 `src_license` 原值，不把上游数据统一标为 CC BY。

**推荐署名：** `GTAmap Project (2026), GTAmap v1.1, https://gtamapdata.org/`（项目原创内容与软件采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)）；使用了哪些来源须同时保留 `src_name`、`src_url`、`src_license` 等溯源字段并遵守对应条款。

## 3. 逐来源权利与限制（重要）

来源构成、记录数与许可字段统计请以公开清单 `open-data/v1.1-source-terms.csv`、`open-data/v1.1-assets.csv` 及实际发布文件为准；不同历史文档中的 GADM 计数口径互相冲突，本页不把未经逐要素复核的数字写成许可结论。每个要素均保留 `src_name / src_url / src_license`，追溯到底层来源时按这些字段与上游当前条款核对。

- **GADM 派生几何**：`geom_origin = official_via_gadm_anchor` 的要素及 GADM 来源内容受 GADM 许可约束。GADM 官方许可仅允许学术及其他非商业用途，未经事先许可不得再分发或商用（[GADM 许可](https://gadm.org/license.html)）。GTAmap 不能仅通过标注“非商业”就公开作为开放数据再分发含 GADM 内容的国家包；如要整体开放发布，需取得 GADM 明确许可，或从开放交付物中剔除相关内容并重新生成、核验包与清单。筛选 `geom_origin != "official_via_gadm_anchor"` 只是数据处理提示，不能替代发布方对全部上游权利的核查。
- **OpenStreetMap 派生几何**：`src_type = osm` 的来源按 **ODbL 1.0** 提供（[OSM 版权与许可](https://www.openstreetmap.org/copyright)、[ODbL 1.0 全文](https://opendatacommons.org/licenses/odbl/1-0/)）。衍生数据库需同样开放（share-alike），并署名 “© OpenStreetMap contributors”；不能用 CC BY 4.0 单独替代 ODbL 义务，也不得将含 OSM 派生数据的整包仅标为 CC BY 4.0。
- **各国官方与聚合来源**：各国统计/测绘机构、UN OCHA（COD-AB）、geoBoundaries 等来源条款各不相同，多数要求署名，部分限制再分发或商用。`src_license` 中摘录的 “CC BY / OGL / 公共领域” 等字样不能视为整库已完成合规核查的证明；再分发或商用前请按 `src_url` 查阅原提供方当前条款。
- **全球研究层与网页/瓦片几何**：全球层与中国国家制图标准派生表述相关，其公开复用条件尚待确认；公开可访问不等于取得开放再分发授权，简化也不消除来源权利。在确认前不纳入项目 CC BY 4.0，并单独列出其来源构成与适用要求。
- **事件表**：项目对事件整理、字段结构与注释的原创贡献按 CC BY 4.0 授权；底层官方记录、第三方记述及地理关联数据可能另有权利，无法剥离的部分逐来源补注，不以 CC BY 4.0 覆盖第三方文本或几何。

## 4. 公开校验与文件范围（整包 ≠ 成员）

- `data/manifest.csv`：**研究产物/staging 成员清单**，共 712 条记录（689 个 Parquet + 12 个全球 GeoParquet + 8 个 CSV + 2 个 Markdown + 1 个 GPKG）。其中 701 条有非空 SHA-256（683 个国家/crosswalk Parquet 成员 + 12 个全球 GeoParquet 成员）；11 条非 Parquet 条目没有哈希。路径是解包后的成员路径（使用反斜杠），**没有**任何 `countries/*.zip`、15 个网页 GeoJSON 或 17 个 PMTiles 的哈希。它不能校验整 ZIP 容器是否被替换或篡改。
- `data/country_manifest.csv`：244 条国家/地区包记录，提供 `zip_bytes` 等字节信息，**不含**整 ZIP SHA-256。
- `open-data/v1.1-country-packages.csv`：逐国家/地区 ZIP 的规范下载 URL、整 ZIP 字节数与**整 ZIP SHA-256**（整包容器校验）。
- `open-data/v1.1-release-members.csv`：全部 712 个成员的完整 SHA-256 清单（712/712，与 CDN `data/manifest.csv` 的 701/712 不同）。
- 使用方式：先按 `open-data/v1.1-country-packages.csv` 或 `country_manifest.csv` 核对 ZIP 整包字节数/整包 SHA-256；解包后按成员文件名（ZIP 内为扁平文件名，清单成员路径为 staging 路径）对应到成员清单，再核对成员 SHA-256。不要把两类清单混用。

## 5. 声明 / Disclaimer

- GTAmap 是**科研整理成果，不是任何国家的官方发布**。边界与名称**不构成对主权、领土或边界的任何立场或主张**。
- 争议地区（如 TWN、PSE、XKX、COD、ESH 等实体）按“实体（entity）”中性表述收录，仅反映来源数据现状。
- 数据按“现状”提供，不作任何明示或默示的准确性担保；法定用途请以官方发布为准。
- 引用本数据集的同时，若使用了 GADM / OSM / OCHA 等上游数据，请一并致谢并遵守其条款。
