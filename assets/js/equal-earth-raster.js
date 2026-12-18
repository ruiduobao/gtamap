/* ==========================================================================
   GTAmap — Equal Earth raster basemap reprojection
   --------------------------------------------------------------------------
   Copyright GTAmap Project. Original code licensed under CC BY 4.0
   (see LICENSE at the repository root; third-party components excluded).

   本模块：把现有 GTamapBasemaps 的 Esri Web Mercator XYZ 栅格（EPSG:3857）
   通过 OpenLayers 10.6.1 raster reprojection 真实绘制到 EPSG:8857 视图。
   不加载 OpenLayers 本体：宿主需先加载 OL 10.6.1（global `ol`）与
   共享投影核心 equal-earth.js（global `GTAMAP_EQUAL_EARTH`）。本模块不
   重复实现投影数学；核心缺失时硬错误，不静默回退。strict inverse 返回
   null 只在 OL transform 边界转换为 [NaN, NaN]。

   公开入口：window.GTAMAP_EQUAL_EARTH_RASTER（CommonJS 亦导出同一对象）。

   Contract (v1.0.0):
     MAX_MERCATOR_LAT                 85.05112878 (Esri Web Mercator 覆盖上限)
     ensureProjection(ol?)            -> ol.proj.Projection (EPSG:8857)
     projectLonLat(lon, lat)          -> [x, y] | null
     unprojectXY(x, y)                -> [lon, lat] | null (严格世界域)
     getFootprintLonLat()             -> [[lon, lat], ...] 开放环
     getFootprintPolygon()            -> [[x, y], ...] EPSG:8857 开放环
     getFootprintExtent()             -> [xmin, ymin, xmax, ymax] EPSG:8857
     createSource(spec)               -> ol.source.XYZ
     createSources(desc, opts?)       -> [{source, spec, index, role, url}, ...]
     createLayer(source, spec?, map?) -> ol.layer.Tile
     createLayers(desc, map?, opts?)  -> [{layer, source, spec, index, role, url}, ...]
     attachFootprintClip(layer, spec?)-> detach()
     detachFootprintClip(layer)       -> boolean
     destroyLayer(map, layer)         -> boolean
     destroyLayers(map, entries)      -> number
     watchSource(source, handlers)    -> unbind()
     getLoadState(source)             -> snapshot
     destroyLayer(map, layer) / destroyLayers(map, entries)

   createSource(spec):
     spec 可以是 GTamapBasemaps descriptor（含 tiles[] / tileSize / minzoom /
     maxzoom / attribution / id），也可以是 {url|tileUrl|tiles, tileIndex,
     tileSize, minZoom, maxZoom, attributions, ...}。
     强制合同：projection='EPSG:3857', crossOrigin='anonymous', wrapX=false,
     tileSize/zoom 来自 spec。多瓦片（light/dark 的 Base + Reference）请用
     createSources() 或为 createSource 指定 tileIndex；tileIndex=0 为 base，
     其余默认 role='reference'（可选、错误不致命）。

   安全变换合同（strict inverse / 3857 transform）：
     ensureProjection() 只注册一次真实 EPSG:8857：global:false（配合 source
     wrapX:false，防止 OpenLayers 复制世界），extent 取 EXTENT；若已
     注册则复用。OL 10.6.1 的 ol/reproj/Triangulation.js 直接访问 transformInv 返回值；
     若 8857->3857 反算返回 null，Triangulation 会抛
     TypeError: Cannot read properties of null (reading 'length')。
     本模块注册的 EPSG:8857<->EPSG:3857 直连变换：
       - 8857 世界域外 / 非有限 -> [NaN, NaN]（绝不返回 null / Infinity）；
       - 合法域内（含 |lat| 85.05112878..90）返回有限安全米制坐标；只有恰好
         ±85.05112878 边界钳到 ±HALF_SIZE，超过该纬度不钳制、不返回 NaN，而
         是有限大 y（极点用 MERCATOR_MAX_Y，非 Infinity）。原因：OL
         Triangulation 在 global:false 大瓦片上的最大细分约 32×32（256px 瓦片
         约 8px），若把 85.051 以上直接返回 NaN，会丢掉极区边缘约 8px 的合法
         瓦片带（合成测试实测 lat 77..85 缺失）；有限大 y 让 OL 正常三角化并
         由源瓦片范围 + Canvas footprint clip 裁到 ±85.05112878，不拉伸。
       - 源瓦片范围与 canvas clip 共同保证 ±85.05112878 之外不出现栅格像素。
     同时注册 8857<->4326 变换（同样以 [NaN, NaN] 表示域外）。严格反算
     若返回 null，本模块负责转换成 [NaN, NaN]；不要直接把 null 交给 OL。

   合法栅格 footprint 与 canvas clip：
     Esri XYZ 瓦片仅覆盖 Web Mercator 世界矩形（经度 ±180°，纬度
     ±85.05112878°）。该矩形在 EPSG:8857 中的像是一条上下由 ±85.05112878
     纬线、左右由 ±180° 经线围成的闭合曲线带（不是矩形）。模块预计算该
     footprint（上下/左右边 1° 采样并显式含精确四角与 lat=0/lon=0，约 1064
     顶点，开放环由 Canvas closePath 闭合，不切对角），并在图层
     prerender/postrender 中
     用 Canvas clip 裁到该 footprint（按当前视图投影逐帧投到像素坐标，支持
     旋转/任意视图投影）。只裁栅格图层；行政矢量图层仍按真实 ±90° 极点绘制，
     不受此裁剪影响。ensureProjection 还把 EPSG:8857 的默认 target tile grid
     extent 设为 footprint 包围盒（256px，maxZoom 22）：目标重投影瓦片不再跨入
     ±85.05112878 以上极帽，避免 OL Triangulation 最大 32×32 细分在边界留下
     约 8px 错位/缺失带；视图 extent 仍是完整世界（矢量瓦片使用自己
     的 tileGrid，不受影响）。地图视图为 EPSG:8857 时，createLayer 还会把
     图层 extent 设为 footprint 包围盒，避免为极区请求/三角化无源瓦片。

   署名与失败降级：
     source 的 attributions 使用 descriptor.attribution（纯文本），并保留
     source.get('gtamapAttributionHtml') 供宿主署名 DOM 使用。模块不触碰
     行政矢量图层；瓦片失败只通过事件/回调通知，由宿主移除底图图层即可，
     行政图层继续显示。

   加载事件（与 GTamapBasemaps bridge controller 对齐）：
     OL 原生 source 事件：tileloadstart / tileloadend / tileloaderror。
     本模块聚合后额外派发（event.target 为 source）：
       'sourcedata'   {sourceId, source, tile, isSourceLoaded, tileLoaded,
                       tileError, state}
       'error'        {sourceId, source, tile, error, url, fatal}
       'gtamapstatus' {state, status, sourceId, source}
     spec 回调：onStatus(state) / onReady(state) / onError(err, info) /
       onReferenceError(info) / onTileError(info) / onTileLoadStart(ev, source) /
       onTileLoad(ev, source) / onTileLoadEnd(ev, source)。
     role='base'（默认）的 tile error 为致命（fatal=true, state.status='error'）；
     role='reference'（或 spec.optional=true）的错误非致命（fatal=false,
     onReferenceError 而非 onError），与 basemaps.js “Reference 失败保留 Base”
     的既有语义一致。
     宿主映射到 GTamapBasemaps.createController({mode:'bridge'}):
       base sourcedata isSourceLoaded=true -> controller.setStatus('ready')
       base error -> controller.setStatus('error', err.message) 并移除底图图层
       reference error -> 仅移除 reference 图层，保留 base，不报 controller error

   主题与层级：
     所有主题（light/dark/streets/terrain/imagery/none）共用同一个 EPSG:8857
     视图与同一套投影/裁剪；底图与行政层坐标一致。none 由 controller 处理，
     不创建 source/layer。
   ========================================================================== */
(function (global) {
  'use strict';

  var VERSION = '1.0.0';
  var PROJECTION_CODE = 'EPSG:8857';
  var SOURCE_PROJECTION_CODE = 'EPSG:3857';
  var GEOGRAPHIC_CODE = 'EPSG:4326';
  var MAX_MERCATOR_LAT = 85.05112878;
  var LAT_EPS = 1e-9;
  var MERCATOR_RADIUS = 6378137;
  var MERCATOR_HALF_SIZE = Math.PI * MERCATOR_RADIUS;
  /* Finite safe upper bound used only at the exact poles (|lat| -> 90):
     never Infinity/NaN, never clamped to the tile-grid edge (no stretching). */
  var MERCATOR_MAX_Y = MERCATOR_RADIUS * Math.log(Math.tan(Math.PI / 2));

  /* ---- shared EPSG:8857 core (equal-earth.js) ----
     No projection math is duplicated here. GTAMAP_EQUAL_EARTH must be loaded
     before this module; missing/invalid core is a hard error, never a silent
     fallback. Strict inverse returning null is converted to [NaN, NaN] only at
     the OpenLayers transform boundary. */
  function requireProjectionCore() {
    var core = global.GTAMAP_EQUAL_EARTH;
    if (!core || typeof core.forward !== 'function' || typeof core.inverse !== 'function' ||
        !core.EXTENT || core.EXTENT.length !== 4) {
      throw new Error('GTAMAP_EQUAL_EARTH_RASTER: GTAMAP_EQUAL_EARTH (equal-earth.js) must be loaded first');
    }
    return core;
  }

  function projectLonLat(lonDeg, latDeg) {
    var lon = Number(lonDeg);
    var lat = Number(latDeg);
    if (!isFinite(lon) || !isFinite(lat) || lat < -90 || lat > 90) return null;
    var core = requireProjectionCore();
    var r = core.forward([lon, lat]);
    if (!r || !isFinite(r[0]) || !isFinite(r[1])) return null;
    return [r[0], r[1]];
  }

  function unprojectXY(x, y) {
    var xn = Number(x);
    var yn = Number(y);
    if (!isFinite(xn) || !isFinite(yn)) return null;
    var core = requireProjectionCore();
    var r = core.inverse([xn, yn]);
    if (!r || !isFinite(r[0]) || !isFinite(r[1])) return null;
    if (r[0] < -180 - 1e-7 || r[0] > 180 + 1e-7 || r[1] < -90 - 1e-7 || r[1] > 90 + 1e-7) return null;
    return [r[0], r[1]];
  }

  /* ---- safe 8857 <-> 3857 / 4326 transforms for OpenLayers ---- */
  function equalEarthToLonLat(coord) {
    if (!coord || coord.length < 2) return [NaN, NaN];
    var ll = unprojectXY(coord[0], coord[1]);
    if (!ll) return [NaN, NaN];
    return [ll[0], ll[1]];
  }

  function lonLatToEqualEarth(coord) {
    if (!coord || coord.length < 2) return [NaN, NaN];
    var xy = projectLonLat(coord[0], coord[1]);
    if (!xy) return [NaN, NaN];
    return [xy[0], xy[1]];
  }

  function equalEarthToMercator(coord) {
    if (!coord || coord.length < 2) return [NaN, NaN];
    var ll = unprojectXY(coord[0], coord[1]);
    if (!ll) return [NaN, NaN];
    var lon = ll[0];
    var lat = ll[1];
    if (!isFinite(lon) || !isFinite(lat)) return [NaN, NaN];
    var x = lon * Math.PI / 180 * MERCATOR_RADIUS;
    var y = MERCATOR_RADIUS * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
    if (!isFinite(y)) y = lat >= 0 ? MERCATOR_MAX_Y : -MERCATOR_MAX_Y;
    if (!isFinite(x)) return [NaN, NaN];
    /* Only the exact legal Web Mercator boundary (±85.05112878) is snapped to
       the tile-grid edge. Latitudes above it stay finite large values (not
       clamped/stretched): OL drops quads outside maxSourceExtent and the canvas
       footprint clip masks everything outside the ±85.05112878 band. */
    if (Math.abs(lat) <= MAX_MERCATOR_LAT + LAT_EPS) {
      if (x > MERCATOR_HALF_SIZE) x = MERCATOR_HALF_SIZE;
      else if (x < -MERCATOR_HALF_SIZE) x = -MERCATOR_HALF_SIZE;
      if (y > MERCATOR_HALF_SIZE) y = MERCATOR_HALF_SIZE;
      else if (y < -MERCATOR_HALF_SIZE) y = -MERCATOR_HALF_SIZE;
    }
    return [x, y];
  }

  function mercatorToEqualEarth(coord) {
    if (!coord || coord.length < 2) return [NaN, NaN];
    var x = coord[0];
    var y = coord[1];
    if (!isFinite(x) || !isFinite(y)) return [NaN, NaN];
    if (Math.abs(x) > MERCATOR_HALF_SIZE + 1e-3 || Math.abs(y) > MERCATOR_HALF_SIZE + 1e-3) {
      return [NaN, NaN];
    }
    var lon = x / MERCATOR_HALF_SIZE * 180;
    var lat = (360 * Math.atan(Math.exp(y / MERCATOR_RADIUS)) / Math.PI) - 90;
    if (!isFinite(lon) || !isFinite(lat)) return [NaN, NaN];
    if (lat > MAX_MERCATOR_LAT + 1e-7) lat = MAX_MERCATOR_LAT;
    else if (lat < -MAX_MERCATOR_LAT - 1e-7) lat = -MAX_MERCATOR_LAT;
    var xy = projectLonLat(lon, lat);
    if (!xy) return [NaN, NaN];
    return [xy[0], xy[1]];
  }

  function hasSafeTransforms(ol) {
    try {
      /* Outside the Equal Earth world -> array [NaN, NaN], never null. */
      var outside = ol.proj.transform([25000000, 0], PROJECTION_CODE, SOURCE_PROJECTION_CODE);
      if (!outside || outside.length < 2 || !Number.isNaN(outside[0]) || !Number.isNaN(outside[1])) return false;
      var outsideGeo = ol.proj.transform([25000000, 0], PROJECTION_CODE, GEOGRAPHIC_CODE);
      if (!outsideGeo || outsideGeo.length < 2 || !Number.isNaN(outsideGeo[0]) || !Number.isNaN(outsideGeo[1])) return false;
      /* Origin -> finite [0, 0] in both target projections. */
      var origin = ol.proj.transform([0, 0], PROJECTION_CODE, GEOGRAPHIC_CODE);
      if (!origin || origin.length < 2 || !isFinite(origin[0]) || !isFinite(origin[1])) return false;
      if (Math.abs(origin[0]) > 1e-6 || Math.abs(origin[1]) > 1e-6) return false;
      var originM = ol.proj.transform([0, 0], PROJECTION_CODE, SOURCE_PROJECTION_CODE);
      if (!originM || originM.length < 2 || !isFinite(originM[0]) || !isFinite(originM[1])) return false;
      /* Pole: finite safe large y beyond the tile-grid edge (not NaN, not clamped). */
      var pole = ol.proj.transform([0, 8392927.598466454], PROJECTION_CODE, SOURCE_PROJECTION_CODE);
      if (!pole || pole.length < 2 || !isFinite(pole[0]) || !isFinite(pole[1])) return false;
      if (Math.abs(pole[1]) <= MERCATOR_HALF_SIZE * 1.01) return false;
      return true;
    } catch (e) {
      return false;
    }
  }

  function ensureRasterTileGrid(ol, proj) {
    /* Raster reprojection target tiles must never cross the ±85.05112878
       footprint edge: OL Triangulation caps at ~32x32 cells per 256px tile,
       so target tiles extending into the polar cap leave an ~8px band with
       inaccurate affine mapping (or NaN-dropped band). Setting the projection
       default tile grid extent to the footprint bbox keeps every target tile
       corner inside the legal Mercator latitude band. Vector tiles pass
       their own tileGrid and are unaffected; view extent stays EE.EXTENT. */
    try {
      if (!ol.tilegrid || typeof ol.tilegrid.createForExtent !== 'function') return;
      if (typeof proj.setDefaultTileGrid !== 'function') return;
      var ext = getFootprintExtent();
      var existing = typeof proj.getDefaultTileGrid === 'function' ? proj.getDefaultTileGrid() : null;
      if (existing && typeof existing.getExtent === 'function') {
        var e = existing.getExtent();
        if (e && !(e[1] < ext[1] - 1000 || e[3] > ext[3] + 1000)) return;
      }
      proj.setDefaultTileGrid(ol.tilegrid.createForExtent(ext, 22, 256));
    } catch (e) { /* non-fatal; clip still masks footprint */ }
  }

  function ensureProjection(olArg) {
    var ol = olArg || global.ol;
    if (!ol || !ol.proj || typeof ol.proj.addProjection !== 'function') {
      throw new Error('GTAMAP_EQUAL_EARTH_RASTER: OpenLayers (global ol) is required');
    }
    var core = requireProjectionCore();
    var proj = ol.proj.get(PROJECTION_CODE);
    if (!proj) {
      var Projection = ol.proj.Projection;
      if (typeof Projection !== 'function') {
        throw new Error('GTAMAP_EQUAL_EARTH_RASTER: ol.proj.Projection is unavailable');
      }
      /* Register once: global:false so OpenLayers never wraps/repeats the
         Equal Earth world; wrapX:false on the XYZ source does the same for the
         Web Mercator source. Callers should reuse this projection if already set. */
      proj = new Projection({
        code: PROJECTION_CODE,
        units: 'm',
        extent: core.EXTENT.slice(),
        global: false,
        worldExtent: [-180, -90, 180, 90],
        metersPerUnit: 1,
        axisOrientation: 'enu'
      });
      ol.proj.addProjection(proj);
    } else if (typeof proj.getExtent === 'function' && !proj.getExtent() && typeof proj.setExtent === 'function') {
      proj.setExtent(core.EXTENT.slice());
    }
    /* Install safe transforms only when the current OL pair is not already
       the safe array/NaN contract (avoids clobbering the adapter's equivalent setup). */
    if (!hasSafeTransforms(ol)) {
      ol.proj.addCoordinateTransforms(PROJECTION_CODE, GEOGRAPHIC_CODE, equalEarthToLonLat, lonLatToEqualEarth);
      ol.proj.addCoordinateTransforms(PROJECTION_CODE, SOURCE_PROJECTION_CODE, equalEarthToMercator, mercatorToEqualEarth);
    }
    ensureRasterTileGrid(ol, proj);
    return proj;
  }

  /* ---- legal Web Mercator source footprint in EPSG:8857 ---- */
  var footprintLonLatCache = null;
  var footprintPolygonCache = null;
  var footprintExtentCache = null;

  function getFootprintLonLat() {
    if (footprintLonLatCache) return footprintLonLatCache;
    var ring = [];
    var latMax = MAX_MERCATOR_LAT;
    var i;
    var n;
    var lon;
    var lat;
    /* top edge: lon -180 -> 180 at +85.05112878 (360 segments, includes lon=0) */
    n = 360;
    for (i = 0; i <= n; i++) {
      lon = -180 + 360 * i / n;
      ring.push([i === 0 ? -180 : (i === n ? 180 : lon), latMax]);
    }
    /* right edge: lat +85.051 -> -85.051 at lon 180 (172 segments, includes lat=0) */
    n = 172;
    for (i = 1; i <= n; i++) {
      lat = i === n / 2 ? 0 : latMax - 2 * latMax * i / n;
      ring.push([180, i === n ? -latMax : lat]);
    }
    /* bottom edge: lon 180 -> -180 at -85.05112878 (includes lon=0) */
    n = 360;
    for (i = 1; i <= n; i++) {
      lon = 180 - 360 * i / n;
      ring.push([i === n ? -180 : lon, -latMax]);
    }
    /* left edge: lat -85.051 -> +85.051 at lon -180 (exclude endpoints already present) */
    n = 172;
    for (i = 1; i < n; i++) {
      lat = i === n / 2 ? 0 : -latMax + 2 * latMax * i / n;
      ring.push([-180, lat]);
    }
    footprintLonLatCache = ring;
    return ring;
  }

  function getFootprintPolygon() {
    if (footprintPolygonCache) return footprintPolygonCache;
    var ll = getFootprintLonLat();
    var out = [];
    for (var i = 0; i < ll.length; i++) {
      var xy = projectLonLat(ll[i][0], ll[i][1]);
      if (xy) out.push([xy[0], xy[1]]);
    }
    footprintPolygonCache = out;
    return out;
  }

  function getFootprintExtent() {
    if (footprintExtentCache) return footprintExtentCache.slice();
    var poly = getFootprintPolygon();
    if (!poly.length) return requireProjectionCore().EXTENT.slice();
    var e = [Infinity, Infinity, -Infinity, -Infinity];
    for (var i = 0; i < poly.length; i++) {
      if (poly[i][0] < e[0]) e[0] = poly[i][0];
      if (poly[i][1] < e[1]) e[1] = poly[i][1];
      if (poly[i][0] > e[2]) e[2] = poly[i][0];
      if (poly[i][1] > e[3]) e[3] = poly[i][1];
    }
    footprintExtentCache = e;
    return e.slice();
  }

  /* ---- canvas footprint clip ---- */
  var footprintByProjection = {};
  var clipDetachMap = (typeof WeakMap === 'function') ? new WeakMap() : null;

  function applyAffine(t, coord) {
    var x = coord[0];
    var y = coord[1];
    coord[0] = t[0] * x + t[2] * y + t[4];
    coord[1] = t[1] * x + t[3] * y + t[5];
    return coord;
  }

  function polygonForProjection(ol, projection) {
    var code = projection && typeof projection.getCode === 'function' ? projection.getCode() : '';
    if (code === PROJECTION_CODE) return getFootprintPolygon();
    if (footprintByProjection.hasOwnProperty(code)) return footprintByProjection[code];
    var lonlat = getFootprintLonLat();
    var out = [];
    for (var i = 0; i < lonlat.length; i++) {
      var c = null;
      try {
        c = ol.proj.transform([lonlat[i][0], lonlat[i][1]], GEOGRAPHIC_CODE, projection);
      } catch (e) { c = null; }
      if (c && isFinite(c[0]) && isFinite(c[1])) out.push([c[0], c[1]]);
    }
    footprintByProjection[code] = out.length >= 3 ? out : null;
    return footprintByProjection[code];
  }

  function attachFootprintClip(layer, spec, olArg) {
    if (!layer || typeof layer.on !== 'function') return function () {};
    spec = spec || {};
    if (spec.clip === false) return function () {};
    var ol = olArg || spec.ol || global.ol;
    if (!ol) return function () {};
    ensureProjection(ol);
    var active = false;
    var savedContext = null;

    function onPreRender(ev) {
      var ctx = ev && ev.context;
      var frameState = ev && ev.frameState;
      if (!ctx || !frameState || !frameState.viewState) return;
      var projection = frameState.viewState.projection;
      var poly = polygonForProjection(ol, projection);
      if (!poly || poly.length < 3) return;
      var c2p = frameState.coordinateToPixelTransform;
      var inv = ev.inversePixelTransform;
      if (!c2p || !inv) return;
      var pts = [];
      for (var i = 0; i < poly.length; i++) {
        var c = [poly[i][0], poly[i][1]];
        applyAffine(c2p, c);
        applyAffine(inv, c);
        if (!isFinite(c[0]) || !isFinite(c[1])) continue;
        pts.push(c);
      }
      if (pts.length < 3) return;
      try {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (var j = 1; j < pts.length; j++) ctx.lineTo(pts[j][0], pts[j][1]);
        ctx.closePath();
        ctx.clip();
        active = true;
        savedContext = ctx;
      } catch (e) {
        active = false;
        savedContext = null;
      }
    }

    function onPostRender(ev) {
      if (!active) return;
      var ctx = (ev && ev.context) || savedContext;
      try {
        if (ctx && typeof ctx.restore === 'function') ctx.restore();
      } catch (e) { /* ignore */ }
      active = false;
      savedContext = null;
    }

    layer.on('prerender', onPreRender);
    layer.on('postrender', onPostRender);
    var detach = function () {
      try { layer.un('prerender', onPreRender); } catch (e) { /* ignore */ }
      try { layer.un('postrender', onPostRender); } catch (e) { /* ignore */ }
      active = false;
      savedContext = null;
    };
    if (clipDetachMap) {
      try { clipDetachMap.set(layer, detach); } catch (e) { /* ignore */ }
    }
    return detach;
  }

  function detachFootprintClip(layer) {
    if (!layer) return false;
    if (clipDetachMap && clipDetachMap.has(layer)) {
      var detach = clipDetachMap.get(layer);
      clipDetachMap.delete(layer);
      try { detach(); } catch (e) { /* ignore */ }
      return true;
    }
    return false;
  }

  /* ---- load-state tracking / MapLibre-compatible bridge events ---- */
  var loadStateMap = (typeof WeakMap === 'function') ? new WeakMap() : null;

  function snapshotOf(state) {
    return {
      pending: state.pending,
      started: state.started,
      loaded: state.loaded,
      errors: state.errors,
      status: state.status,
      ready: state.ready,
      lastError: state.lastError
    };
  }

  function tileUrlOf(tile) {
    if (!tile) return '';
    try {
      if (typeof tile.getKey === 'function') {
        var k = tile.getKey();
        if (typeof k === 'string' && k.indexOf('://') !== -1) return k;
      }
      if (typeof tile.getImage === 'function') {
        var img = tile.getImage();
        if (img && img.src) return String(img.src);
      }
      if (tile.src) return String(tile.src);
    } catch (e) { /* ignore */ }
    return '';
  }

  function tileIdentity(tile) {
    if (!tile) return null;
    try {
      if (tile.tileCoord && tile.tileCoord.length >= 3) {
        return tile.tileCoord[0] + '/' + tile.tileCoord[1] + '/' + tile.tileCoord[2];
      }
    } catch (e) { /* ignore */ }
    try {
      if (typeof tile.getKey === 'function') return String(tile.getKey());
    } catch (e2) { /* ignore */ }
    return null;
  }

  function attachLoadTracker(source, spec) {
    if (!source || typeof source.on !== 'function') return null;
    spec = spec || {};
    var role = spec.role || 'base';
    var optional = spec.optional === true || role === 'reference';
    var sourceId = spec.sourceId || spec.id || ('gtamap-basemap-' + (spec.tileIndex || 0));
    var seenStart = {};
    var seenDone = {};
    var eventSeq = 0;
    var state = {
      pending: 0,
      started: 0,
      loaded: 0,
      errors: 0,
      status: 'idle',
      ready: false,
      lastError: null
    };

    function safeCall(fn, a, b) {
      if (typeof fn !== 'function') return;
      try { fn(a, b); } catch (e) {
        if (global.console && global.console.error) global.console.error('[GTAMAP_EQUAL_EARTH_RASTER] callback error:', e);
      }
    }

    function emitStatus() {
      var snap = snapshotOf(state);
      try { source.set('gtamapLoadState', snap); } catch (e) { /* ignore */ }
      safeCall(spec.onStatus, snap);
      try {
        source.dispatchEvent({
          type: 'gtamapstatus',
          state: snap,
          status: snap.status,
          sourceId: sourceId,
          source: source
        });
      } catch (e) { /* ignore */ }
    }

    function emitSourceData(isLoaded, tile, tileError) {
      try {
        source.dispatchEvent({
          type: 'sourcedata',
          sourceId: sourceId,
          source: source,
          tile: tile || null,
          isSourceLoaded: !!isLoaded,
          tileLoaded: !tileError,
          tileError: !!tileError,
          state: snapshotOf(state)
        });
      } catch (e) { /* ignore */ }
    }

    function onTileLoadStart(ev) {
      state.pending++;
      var key = tileIdentity(ev && ev.tile);
      if (!key) key = 'evt' + (++eventSeq);
      if (!seenStart[key]) {
        seenStart[key] = true;
        state.started++;
      }
      if (state.status === 'idle' || state.status === 'ready' || state.status === 'reference-error') {
        state.status = 'loading';
      }
      emitStatus();
      emitSourceData(false, ev && ev.tile, false);
      safeCall(spec.onTileLoadStart, ev, source);
    }

    function onTileLoadEnd(ev) {
      if (state.pending > 0) state.pending--;
      var key = tileIdentity(ev && ev.tile);
      if (!key) key = 'evt' + (++eventSeq);
      if (!seenDone[key]) {
        seenDone[key] = true;
        state.loaded++;
      }
      if (state.pending === 0) {
        state.status = 'ready';
        state.ready = true;
        state.lastError = null;
      }
      emitStatus();
      emitSourceData(state.pending === 0, ev && ev.tile, false);
      safeCall(spec.onTileLoad, ev, source);
      safeCall(spec.onTileLoadEnd, ev, source);
      if (state.pending === 0) safeCall(spec.onReady, snapshotOf(state));
    }

    function onTileLoadError(ev) {
      if (state.pending > 0) state.pending--;
      var tile = ev && ev.tile;
      var key = tileIdentity(tile);
      if (!key) key = 'evt' + (++eventSeq);
      if (!seenDone[key]) {
        seenDone[key] = true;
        state.errors++;
      }
      var url = tileUrlOf(tile);
      var err = new Error('tile load error' + (url ? ': ' + url : ''));
      state.lastError = err.message;
      if (optional) {
        if (state.loaded === 0 && state.pending === 0) state.status = 'reference-error';
      } else {
        state.status = 'error';
      }
      emitStatus();
      emitSourceData(state.pending === 0, tile, true);
      var info = {
        sourceId: sourceId,
        role: role,
        optional: optional,
        fatal: !optional,
        source: source,
        tile: tile || null,
        url: url,
        error: err,
        state: snapshotOf(state)
      };
      try {
        source.dispatchEvent({
          type: 'error',
          sourceId: sourceId,
          source: source,
          tile: tile || null,
          url: url,
          error: err,
          fatal: !optional
        });
      } catch (e) { /* ignore */ }
      safeCall(spec.onTileError, info);
      if (optional) {
        safeCall(spec.onReferenceError, info);
      } else {
        safeCall(spec.onError, err, info);
      }
    }

    source.on('tileloadstart', onTileLoadStart);
    source.on('tileloadend', onTileLoadEnd);
    source.on('tileloaderror', onTileLoadError);
    var tracker = {
      state: state,
      snapshot: function () { return snapshotOf(state); },
      unbind: function () {
        try { source.un('tileloadstart', onTileLoadStart); } catch (e) { /* ignore */ }
        try { source.un('tileloadend', onTileLoadEnd); } catch (e) { /* ignore */ }
        try { source.un('tileloaderror', onTileLoadError); } catch (e) { /* ignore */ }
      }
    };
    if (loadStateMap) {
      try { loadStateMap.set(source, tracker); } catch (e) { /* ignore */ }
    }
    try { source.set('gtamapLoadState', snapshotOf(state)); } catch (e) { /* ignore */ }
    return tracker;
  }

  function getLoadState(source) {
    if (!source) return null;
    if (loadStateMap && loadStateMap.has(source)) return loadStateMap.get(source).snapshot();
    try {
      if (typeof source.get === 'function') return source.get('gtamapLoadState') || null;
    } catch (e) { /* ignore */ }
    return null;
  }

  function watchSource(source, handlers) {
    handlers = handlers || {};
    if (!source || typeof source.on !== 'function') return function () {};
    var keys = [];
    function bind(type, fn) {
      if (typeof fn !== 'function') return;
      source.on(type, fn);
      keys.push([type, fn]);
    }
    bind('sourcedata', handlers.onSourceData || handlers.sourcedata);
    bind('error', handlers.onError || handlers.error);
    bind('gtamapstatus', handlers.onStatus || handlers.gtamapstatus);
    bind('tileloadstart', handlers.onTileLoadStart);
    bind('tileloadend', handlers.onTileLoadEnd);
    bind('tileloaderror', handlers.onTileLoadError);
    return function () {
      for (var i = 0; i < keys.length; i++) {
        try { source.un(keys[i][0], keys[i][1]); } catch (e) { /* ignore */ }
      }
      keys = [];
    };
  }

  /* ---- spec helpers ---- */
  function numberOr(value, fallback) {
    var n = Number(value);
    return isFinite(n) ? n : fallback;
  }

  function resolveTileUrl(spec) {
    if (typeof spec.url === 'string' && spec.url) return spec.url;
    if (typeof spec.tileUrl === 'string' && spec.tileUrl) return spec.tileUrl;
    var tiles = spec.tiles;
    if (typeof tiles === 'string' && tiles) return tiles;
    if (tiles && typeof tiles.length === 'number' && tiles.length) {
      var idx = typeof spec.tileIndex === 'number' ? spec.tileIndex : 0;
      if (idx < 0 || idx >= tiles.length) idx = 0;
      return String(tiles[idx] || '');
    }
    return '';
  }

  function copyOwn(target, src) {
    if (!src) return target;
    for (var k in src) {
      if (Object.prototype.hasOwnProperty.call(src, k)) target[k] = src[k];
    }
    return target;
  }

  function createSource(spec) {
    spec = spec || {};
    var ol = spec.ol || global.ol;
    if (!ol || !ol.source || typeof ol.source.XYZ !== 'function') {
      throw new Error('GTAMAP_EQUAL_EARTH_RASTER: OpenLayers ol.source.XYZ is required');
    }
    ensureProjection(ol);
    var url = resolveTileUrl(spec);
    var tileUrlFunction = typeof spec.tileUrlFunction === 'function' ? spec.tileUrlFunction : null;
    if (!url && !tileUrlFunction) {
      throw new Error('GTAMAP_EQUAL_EARTH_RASTER: createSource requires a tile URL template or tileUrlFunction');
    }
    var tileSize = numberOr(spec.tileSize, 256);
    var minZoom = numberOr(spec.minzoom, numberOr(spec.minZoom, 0));
    var maxZoom = numberOr(spec.maxzoom, numberOr(spec.maxZoom, 19));
    var attribution = spec.attributions !== undefined ? spec.attributions
      : (spec.attribution !== undefined ? spec.attribution : undefined);
    var role = spec.role || ((typeof spec.tileIndex === 'number' && spec.tileIndex > 0) ? 'reference' : 'base');
    var key = spec.key || ('gtamap-eer:' + (url || 'fn') + ':' + tileSize + ':' + minZoom + ':' + maxZoom);

    var options = {
      projection: SOURCE_PROJECTION_CODE,
      crossOrigin: 'anonymous',
      wrapX: false,
      tileSize: tileSize,
      minZoom: minZoom,
      maxZoom: maxZoom,
      attributions: attribution,
      reprojectionErrorThreshold: numberOr(spec.reprojectionErrorThreshold, 0.5),
      interpolate: spec.interpolate !== undefined ? !!spec.interpolate : true,
      transition: numberOr(spec.transition, 0),
      key: key,
      zDirection: numberOr(spec.zDirection, 0)
    };
    if (tileUrlFunction) options.tileUrlFunction = tileUrlFunction;
    else options.url = url;
    if (typeof spec.tileLoadFunction === 'function') options.tileLoadFunction = spec.tileLoadFunction;
    if (spec.tilePixelRatio !== undefined) options.tilePixelRatio = numberOr(spec.tilePixelRatio, 1);
    if (spec.gutter !== undefined) options.gutter = numberOr(spec.gutter, 0);
    if (spec.attributionsCollapsible !== undefined) options.attributionsCollapsible = !!spec.attributionsCollapsible;

    var source = new ol.source.XYZ(options);
    try {
      source.set('gtamapBasemapId', spec.id || '');
      source.set('gtamapBasemapRole', role);
      source.set('gtamapBasemapOptional', spec.optional === true || role === 'reference');
      source.set('gtamapTileUrl', url || '');
      source.set('gtamapAttributionHtml', spec.attributionHtml || '');
      source.set('gtamapTileIndex', typeof spec.tileIndex === 'number' ? spec.tileIndex : 0);
    } catch (e) { /* ignore */ }
    if (spec.track !== false) attachLoadTracker(source, spec);
    return source;
  }

  function createSources(desc, opts) {
    desc = desc || {};
    opts = opts || {};
    var tiles = [];
    if (typeof desc.tiles === 'string' && desc.tiles) tiles = [desc.tiles];
    else if (desc.tiles && typeof desc.tiles.length === 'number') tiles = desc.tiles.slice();
    else if (typeof desc.url === 'string' && desc.url) tiles = [desc.url];
    else if (typeof opts.url === 'string' && opts.url) tiles = [opts.url];
    if (!tiles.length) return [];
    var out = [];
    for (var i = 0; i < tiles.length; i++) {
      var spec = copyOwn({}, desc);
      copyOwn(spec, opts);
      spec.url = tiles[i];
      spec.tiles = [tiles[i]];
      spec.tileIndex = i;
      spec.role = i === 0 ? 'base' : 'reference';
      spec.optional = i > 0;
      out.push({
        source: createSource(spec),
        spec: spec,
        index: i,
        role: spec.role,
        url: tiles[i]
      });
    }
    return out;
  }

  function createLayer(source, spec, map) {
    spec = spec || {};
    if (!source) throw new Error('GTAMAP_EQUAL_EARTH_RASTER: createLayer requires a source');
    var ol = spec.ol || global.ol;
    if (!ol || !ol.layer || typeof ol.layer.Tile !== 'function') {
      throw new Error('GTAMAP_EQUAL_EARTH_RASTER: OpenLayers ol.layer.Tile is required');
    }
    ensureProjection(ol);
    var role = spec.role || (typeof source.get === 'function' && source.get('gtamapBasemapRole')) || 'base';
    var clipEnabled = spec.clip !== false;
    var options = {
      source: source,
      opacity: numberOr(spec.opacity, 1),
      visible: spec.visible !== false,
      preload: numberOr(spec.preload, 0),
      className: spec.className || 'gtamap-equal-earth-raster',
      properties: {
        gtamapBasemap: true,
        gtamapBasemapId: spec.id || '',
        gtamapBasemapRole: role,
        gtamapRasterReprojected: true,
        gtamapProjection: PROJECTION_CODE,
        gtamapSourceProjection: SOURCE_PROJECTION_CODE
      }
    };
    if (spec.zIndex !== undefined) options.zIndex = numberOr(spec.zIndex, 0);
    if (spec.minZoom !== undefined) options.minZoom = numberOr(spec.minZoom, 0);
    if (spec.maxZoom !== undefined) options.maxZoom = numberOr(spec.maxZoom, 19);
    if (spec.minResolution !== undefined) options.minResolution = numberOr(spec.minResolution, 0);
    if (spec.maxResolution !== undefined) options.maxResolution = numberOr(spec.maxResolution, 0);
    if (spec.extent) options.extent = spec.extent.slice();

    if (!options.extent && clipEnabled && map && typeof map.getView === 'function') {
      try {
        var view = map.getView();
        var vp = view && typeof view.getProjection === 'function' ? view.getProjection() : null;
        var code = vp && typeof vp.getCode === 'function' ? vp.getCode() : '';
        if (code === PROJECTION_CODE) options.extent = getFootprintExtent();
      } catch (e) { /* ignore */ }
    }

    var layer = new ol.layer.Tile(options);
    try {
      layer.set('gtamapBasemapId', spec.id || '');
      layer.set('gtamapBasemapRole', role);
      layer.set('gtamapBasemapOptional', spec.optional === true || role === 'reference');
    } catch (e) { /* ignore */ }
    if (clipEnabled) attachFootprintClip(layer, spec, ol);
    if (spec.addToMap === true && map && typeof map.addLayer === 'function') {
      map.addLayer(layer);
    }
    return layer;
  }

  function createLayers(desc, map, opts) {
    desc = desc || {};
    opts = opts || {};
    var entries = createSources(desc, opts);
    var out = [];
    for (var i = 0; i < entries.length; i++) {
      var spec = copyOwn({}, desc);
      copyOwn(spec, opts);
      spec.url = entries[i].url;
      spec.tiles = [entries[i].url];
      spec.tileIndex = entries[i].index;
      spec.role = entries[i].role;
      spec.optional = entries[i].index > 0;
      var layer = createLayer(entries[i].source, spec, map);
      out.push({
        layer: layer,
        source: entries[i].source,
        spec: spec,
        index: entries[i].index,
        role: entries[i].role,
        url: entries[i].url
      });
    }
    return out;
  }

  function destroyLayer(map, layer) {
    if (!layer) return false;
    detachFootprintClip(layer);
    try {
      if (typeof layer.getSource === 'function') {
        var src = layer.getSource();
        if (src && loadStateMap && loadStateMap.has(src)) {
          var tracker = loadStateMap.get(src);
          if (tracker && typeof tracker.unbind === 'function') tracker.unbind();
          loadStateMap.delete(src);
        }
      }
    } catch (e) { /* ignore */ }
    try {
      if (map && typeof map.removeLayer === 'function') map.removeLayer(layer);
    } catch (e) { /* ignore */ }
    return true;
  }

  function destroyLayers(map, entries) {
    if (!entries) return 0;
    var list = entries;
    if (!list.length && entries.layer) list = [entries];
    var n = 0;
    for (var i = list.length - 1; i >= 0; i--) {
      var item = list[i];
      var layer = item && item.layer ? item.layer : item;
      if (destroyLayer(map, layer)) n++;
    }
    return n;
  }

  var api = {
    version: VERSION,
    PROJECTION_CODE: PROJECTION_CODE,
    SOURCE_PROJECTION_CODE: SOURCE_PROJECTION_CODE,
    MAX_MERCATOR_LAT: MAX_MERCATOR_LAT,
    MERCATOR_HALF_SIZE: MERCATOR_HALF_SIZE,
    ensureProjection: ensureProjection,
    projectLonLat: projectLonLat,
    unprojectXY: unprojectXY,
    getFootprintLonLat: getFootprintLonLat,
    getFootprintPolygon: getFootprintPolygon,
    getFootprintExtent: getFootprintExtent,
    createSource: createSource,
    createSources: createSources,
    createLayer: createLayer,
    createLayers: createLayers,
    attachFootprintClip: attachFootprintClip,
    detachFootprintClip: detachFootprintClip,
    destroyLayer: destroyLayer,
    destroyLayers: destroyLayers,
    watchSource: watchSource,
    getLoadState: getLoadState
  };

  if (typeof module === 'object' && module && typeof module.exports === 'object') {
    module.exports = api;
  }
  global.GTAMAP_EQUAL_EARTH_RASTER = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
