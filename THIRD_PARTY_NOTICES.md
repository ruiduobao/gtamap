# Third-Party Notices / 第三方组件声明

更新日期：2026-12-18（Updated: 2026-12-18）

本文件汇总 GTAmap 网站源码中使用的第三方软件、在线服务与生成资源。本站原创代码、原创文档、目录编排与覆盖统计采用 **CC BY 4.0**（见根目录 [LICENSE](LICENSE)）；第三方组件保留各自许可（MIT、BSD-3-Clause、公有领域等），**不因本仓的 CC BY 4.0 而改变许可**。数据来源与权利分层见 [DATA_RIGHTS.md](DATA_RIGHTS.md)，不因本文件改变。

This file lists third-party software, online services and generated assets used by the GTAmap website source. Original GTAmap code, original documentation, catalog arrangement and coverage statistics are licensed under **CC BY 4.0** (see root [LICENSE](LICENSE)); third-party components remain under their own licences (MIT, BSD-3-Clause, public domain, etc.) and are **not relicensed under the repository's CC BY 4.0**. Data rights are described separately in [DATA_RIGHTS.md](DATA_RIGHTS.md).

## 随库软件 / Vendored software

### sql.js 1.13.0

- 位置 / Location: `assets/vendor/sqljs/sql-wasm.js`, `assets/vendor/sqljs/sql-wasm.wasm`
- 许可 / Licence: MIT，全文见随附 [assets/vendor/sqljs/LICENSE](assets/vendor/sqljs/LICENSE)
- 版权 / Copyright: sql.js authors；部分构建脚本来自 Ryusei Yamaguchi
- 上游 / Upstream: <https://github.com/sql-js/sql.js>
- 内嵌 SQLite 核心 / Embedded SQLite core: public domain，<https://sqlite.org/copyright.html>

### MapLibre GL JS 4.7.1

- 位置 / Location: `assets/vendor/maplibre-gl/maplibre-gl.js`, `assets/vendor/maplibre-gl/maplibre-gl.css`
- 许可 / Licence: BSD-3-Clause，全文见随附 [assets/vendor/maplibre-gl/LICENSE.txt](assets/vendor/maplibre-gl/LICENSE.txt)
- 版权 / Copyright: MapLibre contributors
- 上游 / Upstream: <https://github.com/maplibre/maplibre-gl-js>（固定版本 4.7.1 / pinned 4.7.1）
- 加载方式 / Loading: 旧 MapLibre 资产保留在同源 `assets/vendor/maplibre-gl/`，但当前 `map.html` 已不再引用或加载它；MapLibre 初始化与历史回退已移除，`assets/js/map.js` 现仅走 `GTAMAP_EQUAL_EARTH_MAP.create()`（OpenLayers 原生适配器，暴露 MapLibre 形状 API；`basemaps.js` 的 `maplibre` 模式即指该适配面，而非 MapLibre 库）。不再从 unpkg 运行时加载

### PMTiles JS 3.2.0

- 位置 / Location: `assets/vendor/pmtiles/pmtiles.js`
- 许可 / Licence: BSD-3-Clause，全文见随附 [assets/vendor/pmtiles/LICENSE](assets/vendor/pmtiles/LICENSE)
- 版权 / Copyright: Protomaps LLC
- 上游 / Upstream: <https://github.com/protomaps/PMTiles>（固定版本 3.2.0 / pinned 3.2.0）
- 加载方式 / Loading: `map.html` 从同源 `assets/vendor/pmtiles/` 加载；不再从 unpkg 运行时加载

### hyparquet 1.35.2

- 位置 / Location: `assets/vendor/geo-parquet/hyparquet-1.35.2/`、`assets/vendor/geo-parquet/entry-1.0.0.js`、`assets/vendor/geo-parquet/package.json`
- 许可 / Licence: MIT，全文见 [assets/vendor/geo-parquet/LICENSE-hyparquet-1.35.2.txt](assets/vendor/geo-parquet/LICENSE-hyparquet-1.35.2.txt)；**MIT 许可仅适用于上游代码，不按本仓 CC BY 4.0 发布**
- 版权 / Copyright: hyparquet contributors；随库 `src/snappy.js` 另注明 `The MIT License (MIT) / Copyright (c) 2016 Zhipeng Jia`（源自 snappyjs，<https://github.com/zhipeng-jia/snappyjs>）
- 上游 / Upstream: <https://github.com/hyparam/hyparquet>（固定版本 1.35.2 / pinned 1.35.2）
- 加载方式 / Loading: `assets/js/geo-parquet-reader.js` 从同源 `assets/vendor/geo-parquet/` 动态导入；不经第三方 CDN
- 说明 / Note: `entry-1.0.0.js` 与 `package.json` 是本仓的集成入口与版本固定文件，不属于上游发行物；上游源码保留 MIT 许可与版权声明

### fzstd 0.1.1

- 位置 / Location: `assets/vendor/geo-parquet/fzstd-0.1.1/esm/index.mjs`
- 许可 / Licence: MIT，全文见 [assets/vendor/geo-parquet/LICENSE-fzstd-0.1.1.txt](assets/vendor/geo-parquet/LICENSE-fzstd-0.1.1.txt)；**MIT 许可仅适用于上游代码，不按本仓 CC BY 4.0 发布**
- 版权 / Copyright: Copyright (c) 2020 Arjun Barrett
- 上游 / Upstream: <https://github.com/101arrowz/fzstd>（固定版本 0.1.1 / pinned 0.1.1）
- 加载方式 / Loading: 由 `assets/vendor/geo-parquet/entry-1.0.0.js` 从同源 ESM 导入；不经第三方 CDN

### OpenLayers 10.6.1

- 位置 / Location: `assets/vendor/openlayers/ol.js`, `assets/vendor/openlayers/ol.css`, `assets/vendor/openlayers/LICENSE`
- 许可 / Licence: BSD-2-Clause，全文见随附 [assets/vendor/openlayers/LICENSE](assets/vendor/openlayers/LICENSE)
- 版权 / Copyright: Copyright 2005-present, OpenLayers Contributors
- 上游 / Upstream: <https://github.com/openlayers/openlayers>（固定版本 10.6.1 / pinned 10.6.1）
- 获取来源 / Source: npm 官方包 `ol@10.6.1` 的 `dist/ol.js` 与 `ol.css`（jsDelivr 固定版本 CDN 构建：<https://cdn.jsdelivr.net/npm/ol@10.6.1/dist/ol.js>、<https://cdn.jsdelivr.net/npm/ol@10.6.1/ol.css>）；浏览器全量构建，全局 `ol`
- SHA-256: `ol.js` `eb5ceb37f7f15f210e9a9db54e471b994ed1f3b205af73c98a7156c95a911b77`；`ol.css` `abc8afd72cc10bd29cc143f443bae4a6804bd3cb3fb262e6b6a6bc6c924ea34f`
- 说明 / Note: 不引入 proj4 或其他 npm 运行时依赖；等积投影变换由本仓自研公式实现
- 加载方式 / Loading: 当前 `map.html` 从同源加载 `assets/vendor/openlayers/ol.js` 与 `ol.css`（实测引用）；新默认 Equal Earth 地图由 `assets/js/equal-earth-raster.js` 使用全局 `ol`（`ol.source.XYZ` / `ol.layer.Tile`，把 Esri Web Mercator 瓦片重投影到 EPSG:8857）渲染；`ol.js` 与 `ol.css` 从同源 `assets/vendor/openlayers/` 加载，不经第三方 CDN。超过底图 `maxzoom` 的缩放由 OpenLayers 栅格 overzoom 在客户端拉伸最高可用级别，不再请求空白瓦片
- 随包捆绑依赖 / Bundled dependencies: `dist/ol.js` 是全量打包，实际捆绑 earcut 3.0.1（ISC）、rbush 4.0.1（MIT）、quickselect 3.0.0（ISC）、pbf 4.0.1（BSD-3-Clause）、geotiff 2.1.3（MIT）及 geotiff/pbf 的传递依赖（共 15 个包，含 lerc、pako、xml-utils、zstddec 等）；版本由上游 `openlayers/openlayers` 标签 `v10.6.1` 的 `package-lock.json` 锁定。完整版权与许可文本见随附 [assets/vendor/openlayers/THIRD_PARTY_LICENSES.txt](assets/vendor/openlayers/THIRD_PARTY_LICENSES.txt)；压缩 dist 未内嵌这些声明，官方随包 `LICENSE.md`（BSD-2-Clause）保留于 `assets/vendor/openlayers/LICENSE`

### polygon-clipping 0.15.7

- 位置 / Location: `assets/vendor/polygon-clipping/polygon-clipping.umd.min.js`, `assets/vendor/polygon-clipping/LICENSE`
- 许可 / Licence: MIT，全文见随附 [assets/vendor/polygon-clipping/LICENSE](assets/vendor/polygon-clipping/LICENSE)
- 版权 / Copyright: Copyright (c) 2018 Mike Fogel；Copyright (c) 2016 Alexander Milevski（包内含 splaytree 等 MIT 声明）
- 上游 / Upstream: <https://github.com/mfogel/polygon-clipping>（固定版本 0.15.7 / pinned 0.15.7）
- 获取来源 / Source: npm 官方包 `polygon-clipping@0.15.7` 的 `dist/polygon-clipping.umd.min.js`（jsDelivr 固定版本 CDN 构建：<https://cdn.jsdelivr.net/npm/polygon-clipping@0.15.7/dist/polygon-clipping.umd.min.js>）；UMD 全局 `polygonClipping`
- SHA-256: `polygon-clipping.umd.min.js` `7f8619e84a86ce8dd400c9b50430e9c8cf8f26027b19eeb479f109f5c1a9d688`
- 加载方式 / Loading: 当前 `map.html` 从同源加载 `assets/vendor/polygon-clipping/polygon-clipping.umd.min.js`（实测引用），全局 `polygonClipping`；不经第三方 CDN
- 捆绑依赖 / Bundled dependencies: 另有 robust-predicates 3.0.2（Unlicense）与 splaytree 3.1.2（MIT）；splaytree 的 MIT 文本与 Alexander Milevski 版权已包含在随附 `LICENSE` 中，robust-predicates 的 Unlicense 全文与 TypeScript helper（Microsoft，Apache-2.0）文本见 [assets/vendor/polygon-clipping/THIRD_PARTY_LICENSES.txt](assets/vendor/polygon-clipping/THIRD_PARTY_LICENSES.txt)

## 运行时从 CDN 加载的库 / Runtime CDN libraries

当前地图页与 Equal Earth 地图使用的 OpenLayers 10.6.1（`assets/vendor/openlayers/ol.js`、`ol.css`）、polygon-clipping 0.15.7、PMTiles JS 3.2.0 已随仓库分发、从同源加载（见上节「随库软件 / Vendored software」）；MapLibre GL JS 4.7.1 资产仍保留在同源 `assets/vendor/maplibre-gl/`，但当前 `map.html` 已不再加载它（新默认 Equal Earth 地图使用 OpenLayers）；`assets/js/geo-parquet-reader.js` 使用的 hyparquet 1.35.2 与 fzstd 0.1.1 也固化在 `assets/vendor/geo-parquet/` 同源加载。目前没有从 unpkg/jsDelivr 等第三方 CDN 运行时加载的库。No runtime library is loaded from a third-party CDN: OpenLayers 10.6.1, polygon-clipping 0.15.7 and PMTiles JS are vendored and loaded same-origin; MapLibre GL JS assets remain vendored under `assets/vendor/maplibre-gl/` but are no longer loaded by the current `map.html`, and the GeoParquet reader's hyparquet 1.35.2 / fzstd 0.1.1 dependencies are pinned under `assets/vendor/geo-parquet/`.

## 地图底图服务 / Basemap services

地图页与社区编辑页可通过 `assets/js/basemaps.js` 选择以下 Esri ArcGIS Online 公共缓存服务，作为可选参考底图叠加；服务及瓦片不随本仓库分发，均不要求 API key，加载失败、超时、注记缺失或被网络阻断时，底图层隐藏且同源行政边界层、编辑与交互仍正常显示。`none`（无底图）不发起任何外部请求。

The map and community editor can optionally overlay these Esri ArcGIS Online cached services via `assets/js/basemaps.js`. Tiles are not redistributed with this repository and require no API key. On failure, timeout, missing reference labels or blocked network the basemap layers are hidden while the same-origin administrative layers, editing and interactions remain usable. `none` makes no external requests.

以下为 2026-12-17 核对的官方服务元数据 `copyrightText`（页面署名与链接必须保留 / official metadata credits checked 2026-12-17; keep credits and links visible）：

- **Light**（`light`）: Canvas/World_Light_Gray_Base + Canvas/World_Light_Gray_Reference — `Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS user community`
- **Dark**（`dark`）: Canvas/World_Dark_Gray_Base + Canvas/World_Dark_Gray_Reference — `Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS user community`
- **Streets**（`streets`）: World_Street_Map — `Sources: Esri, HERE, Garmin, USGS, Intermap, INCREMENT P, NRCan, Esri Japan, METI, Esri China (Hong Kong), Esri Korea, Esri (Thailand), NGCC, © OpenStreetMap contributors, and the GIS User Community`
- **Terrain**（`terrain`）: World_Topo_Map — `Sources: Esri, HERE, Garmin, Intermap, increment P Corp., GEBCO, USGS, FAO, NPS, NRCAN, GeoBase, IGN, Kadaster NL, Ordnance Survey, Esri Japan, METI, Esri China (Hong Kong), © OpenStreetMap contributors, and the GIS User Community`
- **Satellite imagery**（`imagery`）: World_Imagery — `Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community`

2026-12-17 实测当前主机 `https://server.arcgisonline.com` 上上述 Light/Dark 的 Base、Reference 及 Streets、Terrain、Imagery 共 7 个瓦片 URL（z4 样点）均返回 HTTP 200，内容类型为 `image/jpeg` 或 `image/png`。同一日期实测可用缩放范围（同一伦敦样点，HTTP 200）：Light/Dark Gray 在 z0–z16 有内容，z17–z19 返回空白瓦片，因此 `maxzoom: 16`；World Street Map / World Topo Map / World Imagery 在 z0–z19 有内容，z20+ 为空白，`maxzoom: 19`。超过 `maxzoom` 的更高缩放由客户端 overzoom 拉伸最高可用级别，不再请求空白瓦片：新默认 Equal Earth 地图的 OpenLayers 栅格路径由 OpenLayers overzoom 处理（库与样式同源 `assets/vendor/openlayers/`）；旧 MapLibre 兼容路径已由当前 `map.html` 移除，不再加载。Verified zoom support: Light/Dark Gray content at z0–z16 (blank at z17+ → maxzoom 16, overzoomed client-side); Streets/Terrain/Imagery content at z0–z19 (blank at z20+ → maxzoom 19); overzoom is client-side in the OpenLayers Equal Earth raster path (the legacy MapLibre path is no longer loaded by the current map page).

服务元数据链接 / Service metadata:

- <https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer?f=pjson>
- <https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer?f=pjson>
- <https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer?f=pjson>
- <https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer?f=pjson>
- <https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer?f=pjson>
- <https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer?f=pjson>
- <https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer?f=pjson>

条款与署名 / Terms and attribution:

- Esri Terms of Use（Master Agreement）: <https://www.esri.com/en-us/legal/terms/full-master-agreement>
- OpenStreetMap copyright（ODbL 数据署名）: <https://www.openstreetmap.org/copyright>

页面上的底图署名、控件帮助与链接须与上述服务版权文字对应；使用时须遵守 Esri 条款及 OpenStreetMap 署名要求。其他商用底图（如 CARTO）因需要 API key 而未启用。Basemap credits in the UI must keep these exact credits and links; usage is subject to Esri's terms and OpenStreetMap attribution requirements. Commercial keyed basemaps (e.g. CARTO) are not enabled.

## 首页地图图片 / Homepage map image

`assets/img/atlas-2025.webp` 由 `scripts/build_home_atlas.py` 根据 Natural Earth 1:110m Land 4.1.0 绘制，使用 Equal Earth 等积投影（WGS 84，中央经线 0°，投影坐标横纵等比例），仅包含陆地轮廓，不表示行政边界。Natural Earth 维护者声明其地图数据属于公有领域（public domain）。输入原始 ZIP：<https://naturalearth.s3.amazonaws.com/110m_physical/ne_110m_land.zip>，SHA-256 `1926c621afd6ac67c3f36639bb1236134a48d82226dc675d3e3df53d02d2a3de`。上游说明与使用条款：<https://github.com/nvkelso/natural-earth-vector#readme>；<https://www.naturalearthdata.com/about/terms-of-use/>。原始 ZIP 不随本仓库分发。

The homepage image uses Natural Earth 1:110m Land 4.1.0 in the Equal Earth equal-area projection (WGS 84, central meridian 0°, uniform projected scale). It depicts land, not administrative boundaries. Natural Earth describes its map dataset as public domain. The source ZIP, checksum, upstream README and terms are linked above; the ZIP is not redistributed here.

此次构建使用 Python 3.12.10、Pillow 10.4.0（HPND；<https://python-pillow.org/>）、libwebp 1.4.0（BSD-3-Clause；<https://developers.google.com/speed/webp>）、pyshp 3.0.3（MIT；<https://github.com/GeospatialPython/pyshp>）、pyproj 3.7.1 与 PROJ 9.5.1（均为 MIT；<https://pyproj4.github.io/pyproj/>，<https://proj.org/>）。构建依赖不作为网站运行时组件分发；不同版本可能产生不同的输出字节。This build used the versions listed above; build dependencies are not distributed as website runtime components, and output bytes may vary with versions.

## 字体与图标 / Fonts and icons

- 本仓库不包含第三方字体文件；CSS 使用系统字体栈。
- 站点图标（`favicon.ico`、`favicon.svg`）为项目绘制的经纬线标志。
- 社交分享图 `assets/img/og-cover.png` 由构建时使用的 Pillow 生成；Pillow 不随站点运行时分发（<https://python-pillow.org/>）。

No third-party font files are bundled; CSS uses system fonts. The favicon is a project-drawn graticule mark. The Open Graph image is generated with Pillow at build time; Pillow is not distributed as part of the site runtime.

## 开发、构建与可选依赖 / Development, build and optional dependencies

以下组件由使用者按 README 或脚本需要自行安装，不随本站源码分发，也不纳入本站许可：

- Shapely（BSD-3-Clause）: <https://github.com/shapely/shapely>
- PyArrow（Apache-2.0）: <https://arrow.apache.org/docs/python/>
- NumPy（BSD-3-Clause）: <https://numpy.org/>
- pandas（BSD-3-Clause）: <https://pandas.pydata.org/>
- GeoPandas（BSD-3-Clause）: <https://geopandas.org/>
- psutil（BSD-3-Clause）: <https://github.com/giampaolo/psutil>
- Python pmtiles（BSD-3-Clause）: <https://github.com/protomaps/PMTiles/tree/main/python>
- GDAL（MIT/X11，构建 PMTiles 时由 GeoPandas/MVT 驱动使用）: <https://gdal.org/>
- jsdom（MIT，可选，仅发现文件生成脚本使用）: <https://github.com/jsdom/jsdom>
- Pillow（HPND，构建时生成 og-cover 与首页地图图片）: <https://python-pillow.org/>
- pyshp（MIT，构建时读取 Natural Earth SHP）: <https://github.com/GeospatialPython/pyshp>

These are installed separately by the user, are not redistributed with this repository, and are not covered by the site licence. The data build scripts in `scripts/site_data/`, `open-data/` and the coverage generator import the packages above as needed.
