# site_data — 网站数据构建脚本（历史工具收尾版）

本目录收尾的三个脚本及小型回归，均从只读的 `F:\RDB_WORLD\scripts`（2026-09-30 网站数据脚本）整理而来：

- `common.py`：路径安全校验、源发行版本绑定、F 盘临时工作区与原子发布。
- `build_site_data.py`：合成 `web/*.geojson`、国家 `countries/*.zip` 以及元数据（`country_manifest.csv`、`events_summary.*`、`stats.json`、`index.json` 等）。
- `build_pmtiles.py`：由 `global/<year>/gtamap_adm{0,1,2}_<year>.geoparquet` 生成 PMTiles v3 与 `pmtiles/index.json`。
- `build_pmtiles_parallel.py`：并行入口，复用 `build_pmtiles.py` 的任务表、版本绑定、输入预检、转换与空切片规则（`--workers` 上限 8，支持 `--mem-budget`/`--report`）。
- `build_site_data_parallel.py`：并行入口，复用 `build_site_data.py` 的几何/简化/ZIP/README/元数据函数与预检规则（`--only`/`--web-filter`/`--isos`，支持 `--workers`/`--mem-budget`/`--report`）。
- `test_site_data_regression.py`：使用真实的小合成 GeoParquet / staging 目录 / ZIP / PMTiles 走四个 CLI 的回归（测试数据仅用于验证，不构成任何 v1.1 发布数字）。

> 本说明与返工仅覆盖上述文件；同目录其他成员文件（如 `render_home_map.py`、`*_parallel.py`）不在本次范围内，未改动。

## 与只读原脚本比对

**保留**：几何简化流程与历史阈值（`clean_geoms` / `make_valid_safe` / `simplify_by_part` / `cap_points`、ADM0/ADM1/ADM2 `PARAMS`）、各层属性列集、ISO3→大洲映射与顺序、TWN 区域口径与区域 README 模板、ADM2 按洲流式写出、ADM1-2025 直写 WKB 路径、Zip STORED/DEFLATED 规则、`country_manifest`/元数据统计字段形状、PMTiles 的 MVT→MBTiles→PMTiles v3 流程、预简化/GDAL 简化参数、属性集、`*_world` 复制任务与空大洲合法空切片集。

**改动/新增**：
- 去除所有工作站绝对路径与硬编码 D/F 临时目录；输入、输出、临时目录全部由 CLI 显式传入，并拒绝写入只读输入树；临时目录由调用者指定（建议 F 盘）。
- 发行版本严格绑定源 `stats.json` 的 `version`，并与 `manifest.csv` 首行 `gtamap_<version>_staging` 声明一致；`--version` 仅作为可选断言（不等即失败），不再用默认 `v1.1` 给任意输入贴版本。
- 写路径按实际类型校验：`output-root`/`out-dir`/`temp-dir` 必须是目录（已有普通文件则失败），`index`/`log` 必须是文件路径（已有目录则失败）；`commit_file` 仅对真正跨设备错误降级复制，权限/锁等其他 `OSError` 原样抛出。
- 输入预检与防空成品：缺失源文件、未知 selector、国家源目录为空或无 `.parquet/.gpkg`、GeoJSON 零要素、`meta` 阶段缺少前置 web/zips 输出、空 `events-root` 等均失败且不创建空产物；未提供 `--events-root` 时不再写空 `events_summary.*`/`all_events.csv`，也不伪造 0 事件统计。
- `stats.json` 不再吞异常写半成品（无 `error` 字段兜底）；`anchors` 由源 `manifest.csv` 中实际存在的 `global/<year>/` 推导，`level`/`grade_dist` 排序稳定。
- `build_pmtiles` 未知/空 `--only`、缺失源 GeoParquet、失败的依赖复制、越界 `--maxzoom` 均在创建输出前失败；任何任务失败或零结果时不写 `index.json`。非大洲任务的零单元拒绝生成空切片集（大洲任务源数据确实零单元时保留历史合法空切片集）。
- 输出经临时目录原子发布。

## 依赖

Python 3.12；`numpy`、`pandas`、`pyarrow`、`shapely`、`geopandas`、`pyogrio`（GDAL 需带 `MVT` 驱动）、`pmtiles`（`pmtiles.convert.mbtiles_to_pmtiles` 与 reader）。`psutil` 仅用于可选内存等待（环境变量 `GTAMAP_PMTILES_MIN_AVAILABLE_GB` 启用）。全部为单进程/受限线程（`OMP/MKL=1`、`GDAL_CACHEMAX=256`），临时文件写入 `--temp-dir`。

## 输入布局（历史 staging 形态）

`build_site_data.py` 需要：
```
<source-root>/
  stats.json                      # {"version": "v1.1", ...}
  manifest.csv                    # 首行 "# gtamap_v1.1_staging manifest | ... | files=N | total_bytes=M | ..."
                                  # 9 列: path,bytes,sha256,n_rows,iso3,level,years_covered,area_sum_km2,note
  global/<year>/gtamap_adm{0,1,2}_<year>.geoparquet
  countries/<ISO3>/*.parquet | *.gpkg    # 逐国 staging 目录（不是已打包的 countries/*.zip）
  country_timeseries_inventory.csv       # 可选
<events-root>/{ISO}_{timeline,osm}_events.csv  # 可选
```
`build_pmtiles.py` 需要同一 `source-root` 的 `stats.json` 与 `global/<year>/gtamap_adm{0,1,2}_<year>.geoparquet`（`manifest.csv` 存在时版本声明须一致）。

## 正常使用命令

以下命令可在任意工作目录执行（`python -I`）：

```bash
python -I scripts/site_data/build_site_data.py all \
  --source-root /path/to/staging-v1.1 \
  --output-root /path/to/site-data \
  --events-root /path/to/events \
  --temp-dir /path/to/tmp-on-F [--version v1.1] [--force]

# 单阶段 / selector
python -I scripts/site_data/build_site_data.py web adm1_2025 --source-root ... --output-root ... --temp-dir ...
python -I scripts/site_data/build_site_data.py web adm0        --source-root ... --output-root ... --temp-dir ...
python -I scripts/site_data/build_site_data.py web adm2_2025_asia --source-root ... --output-root ... --temp-dir ...
python -I scripts/site_data/build_site_data.py zips --source-root ... --output-root ... --temp-dir ...
python -I scripts/site_data/build_site_data.py meta --source-root ... --output-root ... --temp-dir ...

python -I scripts/site_data/build_pmtiles.py \
  --source-root /path/to/staging-v1.1 \
  --out-dir /path/to/site-data/pmtiles/map \
  --temp-dir /path/to/tmp-on-F \
  [--index /path/to/site-data/pmtiles/index.json] [--log ...] \
  [--only adm0_2025 adm2_2025_asia ...] [--maxzoom 8] [--force]

# 并行入口（串行校验规则一致；Windows 子进程）
python -I scripts/site_data/build_site_data_parallel.py all \
  --source-root /path/to/staging-v1.1 --output-root /path/to/site-data \
  --events-root /path/to/events --temp-dir /path/to/tmp-on-F \
  [--workers 1|2] [--version v1.1] [--web-filter adm1_2025] [--isos AFG,KEN] [--force]
python -I scripts/site_data/build_pmtiles_parallel.py \
  --source-root /path/to/staging-v1.1 --out-dir /path/to/site-data/pmtiles/map \
  --temp-dir /path/to/tmp-on-F --workers 1 \
  [--index ...] [--only adm0_2025 adm2_2025_other ...] [--maxzoom 8] [--force]
```
并行入口与串行共享同一套规则：版本均由 `common.resolve_release_version` 绑定源 `stats.json`/`manifest.csv`；输入、阶段、selector（`--web-filter`）、ISO 子集和任务 key（`--only`）在任何输出创建前预检；`other` 大洲与其他大洲一样按真实数据构建（不存在“永久 removed”分支），仅当源数据确实零单元时生成合法空 PMTiles 占位；任何失败/空源/零产出都不写成功 `index.json` 或 `stats.json`，失败报告默认写入 `--temp-dir`；输出/索引/临时/报告路径均不得落在只读源树内。并行站点构建中若某阶段失败会停止后续阶段，零要素 web 输出视为失败。
阶段依赖：`meta` 需要已有 `web/*.geojson` 与 `country_manifest.csv`（通常先跑 `web`/`zips` 或 `all`）。`build_pmtiles --only` 子集模式会按所选任务写 `index.json`；`*_world` 需要 `adm{0,1}_2025.pmtiles` 已存在或同时在本次选择中。

## 历史工具可复现范围与限制

- 这些脚本是**发布站点数据加工器**：把已处理好的全球 GeoParquet / 逐国 staging 成员转换成简化 GeoJSON、国家 ZIP 包、元数据与 PMTiles；**不是**从原始行政边界/OSM/PDF 重建全球数据的流水线，不声称可完整复建全球数据集。
- 网站发布数据根（`countries/*.zip` + 国家级 Parquet 成员）不是 `build_site_data.py zips` 所需的 `countries/<ISO3>/` 目录布局；如只有发布 ZIP，需要先按 staging 目录展开才能复用打包阶段。
- 生成日期、日志时间、ZIP 成员 mtime、`stats.json` 的 `generated`、`index.json` 时间戳、PMTiles 元数据等随运行变化；不是逐字节复现 v1.1 产物的声明。
- `build_meta` 的 `index.json` 会附加源 `manifest.csv` 的成员行（内含 ZIP 内虚拟成员路径），与历史脚本一致，不等同于磁盘独立文件清单。
- 回归测试输出全部写入临时目录（默认 `F:/gtamap_tmp`，可用 `GTAMAP_TEST_TMP` 覆盖）并清理；其合成样例仅用于验证行为，不能当作 v1.1 数字或发布产物。

## 小型回归

```bash
python -I scripts/site_data/test_site_data_regression.py
```
覆盖：`common.validate_paths` 类型负例（输出指定为已有普通文件/文件路径为目录/写入源目录）与 `commit_file` 非跨设备错误传播、跨设备降级；合成 staging 源经 `build_site_data all` 产出真实 GeoJSON/ZIP/元数据（含公开区域、可选 events 与无 events 不产生空文件）；空源、版本不匹配、非法 selector、缺失 geoparquet、零要素 GeoJSON、缺 `countries/`、空 ISO 目录、无前置输出的 `meta`、空 events 根等失败且不留空产物；合成 `build_site_data`/`build_pmtiles` 经由 `build_pmtiles.py`（GDAL MVT→MBTiles→PMTiles v3）生成可被 `pmtiles.reader` 读取的 PMTiles 与 `index.json`（含 `*_world` 复制与空大洲合法占位），以及未知任务/版本/缺失输入/缺失复制依赖/越界 maxzoom/输出路径为文件/零单元全球层等失败时不写/不改写 `index.json`；两个并行入口以真实 Windows 子进程 `--workers 1` 跑通：`build_pmtiles_parallel.py` 对含真实 `other` 类小要素（ATA）的切片生成非空 PMTiles/索引/report 且不再出现 removed 标记，空大洲仍为合法空占位，未知/空 `--only`、版本不符、缺输入、缺失复制依赖、空源、输出写入源树等失败时哨兵 `index.json` 保留；`build_site_data_parallel.py` 完成真实 GeoJSON/ZIP/meta 构建（`other` 对应 `antarctica` 分洲），非法 selector/阶段、版本不符、缺输入、空源、输出为已有普通文件、写入源树、零要素 web 运行等失败时哨兵输出树逐字节保留。
