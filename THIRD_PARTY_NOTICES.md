# Third-Party Notices / 第三方组件声明

更新日期：2026-12-16（Updated: 2026-12-16）

本文件汇总 GTAmap 网站源码中使用的第三方软件、在线服务与生成资源。本站原创代码采用 Apache-2.0（见根目录 [LICENSE](LICENSE)）；第三方组件保留各自许可。数据来源与权利分层见 [DATA_RIGHTS.md](DATA_RIGHTS.md)，不因本文件改变。

This file lists third-party software, online services and generated assets used by the GTAmap website source. Original site code is Apache-2.0 (see root [LICENSE](LICENSE)). Third-party components remain under their own licences. Data rights are described separately in [DATA_RIGHTS.md](DATA_RIGHTS.md).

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
- 加载方式 / Loading: `map.html` 从同源 `assets/vendor/maplibre-gl/` 加载；不再从 unpkg 运行时加载

### PMTiles JS 3.2.0

- 位置 / Location: `assets/vendor/pmtiles/pmtiles.js`
- 许可 / Licence: BSD-3-Clause，全文见随附 [assets/vendor/pmtiles/LICENSE](assets/vendor/pmtiles/LICENSE)
- 版权 / Copyright: Protomaps LLC
- 上游 / Upstream: <https://github.com/protomaps/PMTiles>（固定版本 3.2.0 / pinned 3.2.0）
- 加载方式 / Loading: `map.html` 从同源 `assets/vendor/pmtiles/` 加载；不再从 unpkg 运行时加载

## 运行时从 CDN 加载的库 / Runtime CDN libraries

当前地图页的 MapLibre GL JS 与 PMTiles JS 已随仓库分发（见上节「随库软件 / Vendored software」），地图不再依赖 unpkg 等第三方 CDN。No map library is loaded from a third-party CDN at runtime; the two libraries above are vendored with the repository.

## 地图底图服务 / Basemap services

地图页将 Esri World Light Gray Base 与 World Light Gray Reference 在线服务作为可选参考底图叠加；服务及瓦片不随本仓库分发，加载失败或被网络阻断时，同源行政边界层与交互仍正常显示。官方服务元数据的 `copyrightText` 为：

`Esri, HERE, Garmin, (c) OpenStreetMap contributors, and the GIS user community`

- World Light Gray Base metadata: <https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer?f=pjson>
- World Light Gray Reference metadata: <https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer?f=pjson>
- Esri Terms of Use: <https://www.esri.com/en-us/legal/terms/full-master-agreement>

页面上的底图署名与上述服务版权文字对应；使用时须遵守 Esri 条款及 OpenStreetMap 署名要求。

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
