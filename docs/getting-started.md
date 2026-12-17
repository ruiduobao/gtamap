# 5 分钟上手 / Getting Started

> 本页带你从零开始：下载一个国家的数据包 → 用 Python 读出某一年的边界 → 做几个最常用的筛选。
> 全程只需要 `geopandas` 与 `pandas`，无需注册、无需 API Key。

## 0. 环境准备

```bash
pip install geopandas pandas pyarrow
```

- Python ≥ 3.9；`pyarrow` 用于读取 Parquet，**必装**。
- 不写代码？用 [QGIS](https://qgis.org)（3.x 及以上）可以直接打开全球锚点年附带的 `.gpkg` 文件，双击图层即可显示。
- 数据格式细节（20 列字段字典、枚举值含义）见 [data-format](data-format.html)。

## 1. 下载一个国家包

进入 [数据下载页](download.html#countries)，按洲筛选或直接搜索国家名（如"巴西"或 `BRA`），点击下载 zip。

解压后的目录结构：

```text
BRA/
├─ BRA_adm0_timeseries.parquet   # 国家面，逐年
├─ BRA_adm1_timeseries.parquet   # 州级，逐年
├─ BRA_adm2_timeseries.parquet   # 市级，逐年（18 个年份，2000–2025）
└─ BRA_events.csv                # 变更事件（3,876 条）
```

> 只想要"全世界同一年"的快照？改下 [全球锚点年包](download.html#global)（2000 / 2010 / 2020 / 2025 × ADM0/1/2，共 12 个文件）。

## 2. 三行代码读出某一年的边界

```python
import geopandas as gpd

bra = gpd.read_parquet("BRA/BRA_adm2_timeseries.parquet")
bra_2010 = bra[bra.snapshot_year == 2010]      # 2010 年的 5,567 个市级边界
bra_2010.plot()                                 # 画出来看看
```

- 每一行 = **某个行政单元在某一年快照的边界**；`snapshot_year` 是筛选时间的唯一入口。
- 坐标系为 WGS84（EPSG:4326），可直接叠加 OSM / 卫星影像。
- 同一单元跨年共用同一个 `unit_id`，所以"追踪一个市 20 年的变化"只需按 `unit_id` 分组。

## 3. 常用筛选示例

### 3.1 只要"真实官方几何"

数据集中约 **4.05%** 的要素来自 GADM 锚点替代（`official_via_gadm_anchor`：126 个实体 / 16,846 个要素）或 2026 基准几何回填（`current_carried_back`：20 个实体 / 3,848 个要素），严格分析时应剔除（逐国出处见 [country-year provenance](/open-data/v1.1-country-year-provenance.csv)）。注意：63 个实体 / 14,921 个要素仅为特定 GADM 许可标签口径，不等于锚点总量；2025 ADM1 未修正原始行数为 3,492，修正口径为 3,478，勿混写。

```python
real = bra[bra.geom_origin == "official_actual"]
```

全球尺度同理：

```python
world = gpd.read_parquet("global/2025/gtamap_adm2_2025.geoparquet")
real = world[world.geom_origin == "official_actual"]   # 98.3% 的 ADM2 保留
```

### 3.2 只要高置信度子集

```python
strict = world[world.conf_grade.isin(["A", "B"])]
```

等级含义：A = 官方直采，B = 官方经聚合器/GADM 回退，C = OSM 等社区源，D = 派生推断。详见 [data-format](data-format.html) 与 [methods](methods.html)。

### 3.3 追踪某个单元的沿革

```python
# 找出 2010 年叫 "Acre" 的州，再看它 20 年的面积变化
u = bra[(bra.level == "ADM1") & (bra.name == "Acre")]
hist = bra[bra.unit_id.isin(u.unit_id)][["snapshot_year", "name", "area_km2"]]
print(hist.sort_values("snapshot_year"))
```

### 3.4 列出某国的变更事件

```python
import pandas as pd

ev = pd.read_csv("BRA/BRA_events.csv")         # 3,876 条
print(ev[ev.event_type != "boundary_adjustment"].head())
# 列：event_id / event_type / effective_date / date_precision / date_basis /
#     detail / source / legal_reference / confidence / from_snapshot / to_snapshot
```

### 3.5 中国的省—地—县三级（2000–2026）

```python
chn = gpd.read_parquet("CHN/CHN_adm3_timeseries.parquet")   # 县级为 ADM3
chn_2000 = chn[chn.snapshot_year == 2000]      # 2000 年的 2,871 个县级单元
```

中国包来自 CTAmap v2.1，覆盖 2000–2026 共 27 个年份，是全国少有的逐年县级序列。

## 4. 下一步

- [数据格式与字段字典](data-format.html)：20 列逐列解释 + `geom_origin` / `conf_grade` / `date_precision` 枚举含义
- [方法学摘要](methods.html)：数据从哪来、事件怎么生成、与 GADM / geoBoundaries 的差异
- [引用与许可](attribution.html)：BibTeX / APA / GB/T 7714 模板，商用前必读
- [FAQ](faq.html)：面积对不上、年份缺失等常见问题
- 发现错误？请到 [反馈页](feedback.html) 提交，或直接去 GitHub 提 Issue。
