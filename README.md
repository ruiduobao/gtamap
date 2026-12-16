# GTAmap · 全球多年度行政区划数据

在地图上查看不同时期的行政边界，下载研究数据，或提交有来源的社区修订。**v1.1** 提供 **244 个国家和地区的数据包**。

[在线地图](https://gtamapdata.org/map) · [下载数据](https://gtamapdata.org/download) · [参与修订](https://gtamapdata.org/community) · [中文指南](https://gtamapdata.org/docs/zh/getting-started)

[![GTAmap 2025 年世界地图，巴西选区显示属性和导出面板](assets/readme/map-brazil.webp)](https://gtamapdata.org/map)

*按年份和层级浏览边界。点选区划即可查看属性，并导出 SHP、GeoPackage、SVG 或 GeoJSON。*

| [![社区编辑器中的巴西边界、编辑面板和原版记录](assets/readme/community-editor.webp)](assets/readme/community-editor.webp) | [![数据下载页上的逐国包与全球快照入口](assets/readme/download.webp)](assets/readme/download.webp) |
|:---:|:---:|
| 查阅历史或登录提交修订。 [打开编辑器](https://gtamapdata.org/community) | 按国家或全球快照查找文件。 [打开下载页](https://gtamapdata.org/download) |

Explore historical boundaries, download GeoParquet and contribute sourced revisions. [Getting started in English](https://gtamapdata.org/docs/en/getting-started)

## 数据速览

- **年份与层级**　全球研究数据在 **2000、2010、2020、2025** 年提供 ADM0–ADM2，共 12 个 GeoParquet 快照。国家包按实际观察年收录，合计跨 1986–2026 年，各包覆盖不同。 [逐国覆盖清单](assets/country-coverage.json)
- **研究下载**　国家包和全球快照采用 GeoParquet，记录快照年、来源和置信度。另有 20,006 条变更事件。v1.1 完整成员清单的 712 条记录均有 SHA-256，站点轻量清单有 701 条摘要。 [完整成员清单](open-data/v1.1-release-members.csv) · [站点清单](data/manifest.csv) · [字段字典](https://gtamapdata.org/docs/zh/data-format)
- **地图与社区**　网页使用简化边界。地图和社区的 ADM0、ADM1 覆盖四个锚点年，ADM2 提供 2025 年。社区独立记录修订，发布原版可回查。CHN、TWN 在社区中为只读。 [覆盖与使用说明](https://gtamapdata.org/docs/zh/getting-started)

## API 与引用

公开查询免登录，Agent 可用 GTAmap 账号提交社区修订。OpenAPI 3.1 描述了 17 项读取和编辑相关操作。 [API 指南](https://gtamapdata.org/api.md) · [OpenAPI](https://gtamapdata.org/openapi.json) · [llms.txt](https://gtamapdata.org/llms.txt) · [API 源码](cloudflare/community/)

引用时请记录数据版本、行政层级、年份与访问日期。 [CITATION.cff](CITATION.cff) · [BibTeX](citation.bib) · [RIS](citation.ris)

> GTAmap Project. (2026). *GTAmap v1.1: Global Multi-year Administrative Divisions Dataset (2000–2026)* [Data set]. Version 1.1. https://gtamapdata.org/

原创代码采用 Apache-2.0。可授权的项目文档和目录采用 CC BY 4.0，第三方数据和几何沿用各自来源条款。 [代码许可](LICENSE) · [数据权利](DATA_RIGHTS.md) · [来源与署名](https://gtamapdata.org/docs/zh/attribution)

## 仓库与开发

仓库提供网站源码、公开元数据，以及来自美国普查局 TIGER/Line 的 12 个发行研究文件样例。 [样例与复算说明](open-data/us-census/README.md) · [Cloudflare 部署文档](scripts/deploy/README.md)

<details>
<summary>本地预览与测试</summary>

静态预览使用 Node.js 20 或以上。社区编辑器使用 Python 3.10 或以上，测试依赖包括 pytest。

```bash
node scripts/preview_site.mjs                     # http://127.0.0.1:8099/
python -m venv .venv                              # 激活环境后运行后续命令
python -m pip install "shapely>=2,<3" "pytest>=7,<9"
python -I community/server.py --host 127.0.0.1 --port 8765 --data-root ./data --db ../gtamap-community.sqlite3

python -I -B community/test_server.py
python -I -B -m pytest -q -p no:cacheprovider community/test_baseline.py
node scripts/community_i18n_test.mjs
```

完整发行查询、Web 图层下载和备份回滚步骤见[原版复现说明](https://github.com/ruiduobao/gtamap/blob/4de55e6c96f816ef561d884840f8793b8a63aaaf/README.md)。第三方组件的署名集中在[第三方声明](THIRD_PARTY_NOTICES.md)。

</details>
