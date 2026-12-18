/* ==========================================================================
   GTAmap — Equal Earth 主地图适配器 / Equal Earth main-map adapter
   --------------------------------------------------------------------------
   Copyright GTAmap Project. Original code licensed under CC BY 4.0
   (see LICENSE at the repository root; third-party components excluded).

   运行依赖（由 map.html / 部署方按序加载）：
     window.ol                        OpenLayers 10.6.1 全局 UMD（Canvas）
     window.GTAMAP_EQUAL_EARTH           投影核心（equal-earth.js）
     window.GTAMAP_EQUAL_EARTH_GEOMETRY 几何投影（equal-earth-geometry.js）
     window.GTAMAP_EQUAL_EARTH_TILES     原生瓦片（equal-earth-tiles.js）
     window.GTAMAP_EQUAL_EARTH_RASTER    原生 3857 栅格（equal-earth-raster.js）
     window.pmtiles                      PMTiles v3.2.0（TILES open 需要）

   职责边界：
     - 不重复实现投影/瓦片/栅格；只把 MapLibre 形状调用面接到 OL。
     - 显示副本经 projectGeometry；查询/导出保留原始 WGS84 对象。
     - 原生 tilegrid 只取 configure 后的 manifest tile_grid 常量。
     - 世界域外点击无命中，不 clamp 成经纬点；不引入投影 wrap。
   ========================================================================== */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module && typeof module.exports === 'object') {
    module.exports = api;
  }
  if (root && !root.GTAMAP_EQUAL_EARTH_MAP) root.GTAMAP_EQUAL_EARTH_MAP = api.MAP;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var VERSION = '0.2.0';
  var DEG = Math.PI / 180;
  var RAD = 180 / Math.PI;

  function isFiniteNumber(v) { return typeof v === 'number' && isFinite(v); }
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function toNumber(v, d) { var n = Number(v); return isFinite(n) ? n : d; }

  function deps(opts) {
    opts = opts || {};
    var ol = opts.ol || (root && root.ol) || (root && root.window && root.window.ol);
    var ee = opts.core || (root && root.GTAMAP_EQUAL_EARTH);
    var geo = opts.geometry || (root && root.GTAMAP_EQUAL_EARTH_GEOMETRY);
    var tiles = opts.tiles || (root && root.GTAMAP_EQUAL_EARTH_TILES);
    var raster = opts.raster || (root && root.GTAMAP_EQUAL_EARTH_RASTER);
    if (!ol) throw new Error('GTAMAP_EQUAL_EARTH_MAP: OpenLayers (window.ol) is required');
    if (!ee) throw new Error('GTAMAP_EQUAL_EARTH_MAP: GTAMAP_EQUAL_EARTH is required');
    if (!geo) throw new Error('GTAMAP_EQUAL_EARTH_MAP: GTAMAP_EQUAL_EARTH_GEOMETRY is required');
    if (!raster || typeof raster.ensureProjection !== 'function') {
      throw new Error('GTAMAP_EQUAL_EARTH_MAP: GTAMAP_EQUAL_EARTH_RASTER.ensureProjection is required');
    }
    return { ol: ol, ee: ee, geo: geo, tiles: tiles, raster: raster };
  }

  /* ======================================================================
     表达式 / 过滤器（实际调用方子集）
     ====================================================================== */
  function evalExpression(expr, ctx) {
    if (expr === null || expr === undefined) return expr;
    if (!Array.isArray(expr)) return expr;
    var op = expr[0];
    switch (op) {
      case 'zoom': return ctx && isFiniteNumber(ctx.zoom) ? ctx.zoom : 0;
      case 'get': {
        var p = ctx && ctx.properties ? ctx.properties : {};
        return p[expr[1]];
      }
      case 'has': {
        var p2 = ctx && ctx.properties ? ctx.properties : {};
        return Object.prototype.hasOwnProperty.call(p2, expr[1]);
      }
      case 'to-string': return String(evalExpression(expr[1], ctx));
      case 'to-number': return Number(evalExpression(expr[1], ctx));
      case 'upcase': return String(evalExpression(expr[1], ctx)).toUpperCase();
      case 'downcase': return String(evalExpression(expr[1], ctx)).toLowerCase();
      case 'number': return Number(evalExpression(expr[1], ctx));
      case 'literal': return expr[1];
      case 'concat': {
        var out = '';
        for (var i = 1; i < expr.length; i++) out += String(evalExpression(expr[i], ctx));
        return out;
      }
      case 'match': {
        var key = evalExpression(expr[1], ctx);
        for (var m = 2; m + 1 < expr.length; m += 2) {
          if (String(key) === String(expr[m])) return evalExpression(expr[m + 1], ctx);
        }
        return (expr.length % 2 === 1) ? evalExpression(expr[expr.length - 1], ctx) : undefined;
      }
      case 'case': {
        for (var c = 1; c + 1 < expr.length - 1; c += 2) {
          if (evalFilter(expr[c], ctx && ctx.properties)) return evalExpression(expr[c + 1], ctx);
        }
        return evalExpression(expr[expr.length - 1], ctx);
      }
      case 'interpolate': {
        var input = Number(evalExpression(expr[2], ctx));
        var stops = [];
        for (var s = 3; s + 1 < expr.length; s += 2) stops.push([Number(expr[s]), expr[s + 1]]);
        if (!stops.length) return undefined;
        if (!isFinite(input)) return evalExpression(stops[0][1], ctx);
        if (input <= stops[0][0]) return evalExpression(stops[0][1], ctx);
        for (var k = 0; k + 1 < stops.length; k++) {
          var a = stops[k], b = stops[k + 1];
          if (input >= a[0] && input <= b[0]) {
            var t = (input - a[0]) / (b[0] - a[0] || 1);
            var av = Number(evalExpression(a[1], ctx));
            var bv = Number(evalExpression(b[1], ctx));
            if (isFinite(av) && isFinite(bv)) return av + (bv - av) * t;
            return t < 0.5 ? evalExpression(a[1], ctx) : evalExpression(b[1], ctx);
          }
        }
        return evalExpression(stops[stops.length - 1][1], ctx);
      }
      case 'step': {
        var inp = Number(evalExpression(expr[1], ctx));
        var prev = expr[2];
        for (var q = 3; q < expr.length - 1; q += 2) {
          if (inp >= Number(expr[q])) prev = expr[q + 1];
        }
        return evalExpression(prev, ctx);
      }
      case 'all': {
        for (var a2 = 1; a2 < expr.length; a2++) if (!evalFilter(expr[a2], ctx && ctx.properties)) return false;
        return true;
      }
      case 'any': {
        for (var a3 = 1; a3 < expr.length; a3++) if (evalFilter(expr[a3], ctx && ctx.properties)) return true;
        return false;
      }
      case '!': return !evalFilter(expr[1], ctx && ctx.properties);
      default: return undefined;
    }
  }

  function compareOp(op, a, b) {
    switch (op) {
      case '==': return a == b; // eslint-disable-line eqeqeq
      case '!=': return a != b; // eslint-disable-line eqeqeq
      case '<': return a < b;
      case '>': return a > b;
      case '<=': return a <= b;
      case '>=': return a >= b;
      default: return false;
    }
  }

  function evalFilter(filter, properties) {
    if (!Array.isArray(filter) || !filter.length) return true;
    var op = filter[0];
    if (op === 'all' || op === 'any' || op === '!') {
      return !!evalExpression(filter, { properties: properties });
    }
    if (op === 'has') return Object.prototype.hasOwnProperty.call(properties || {}, filter[1]);
    if (op === '!has') return !Object.prototype.hasOwnProperty.call(properties || {}, filter[1]);
    if (['==', '!=', '<', '>', '<=', '>='].indexOf(op) >= 0) {
      return compareOp(op, evalExpression(filter[1], { properties: properties }), filter[2]);
    }
    return true;
  }

  function colorWithAlpha(ol, color, opacity) {
    opacity = toNumber(opacity, 1);
    if (opacity >= 1 || !color || typeof color !== 'string') return color;
    try {
      if (ol && ol.color && ol.color.asArray && ol.color.asString) {
        var src = ol.color.asArray(color);
        if (src && src.length >= 3) {
          var arr = src.slice();                       /* asArray 可能返回缓存数组 */
          arr[3] = clamp((isFinite(arr[3]) ? arr[3] : 1) * opacity, 0, 1);
          return ol.color.asString(arr);
        }
      }
    } catch (e) { /* ignore */ }
    return color;
  }

  /* ======================================================================
     LngLatBounds / 范围工具
     ====================================================================== */
  function LngLatBounds(sw, ne) {
    var w, s, e, n;
    if (sw && typeof sw.getWest === 'function') {
      w = sw.getWest(); s = sw.getSouth(); e = sw.getEast(); n = sw.getNorth();
    } else if (Array.isArray(sw)) {
      if (Array.isArray(sw[0])) { w = sw[0][0]; s = sw[0][1]; e = sw[1][0]; n = sw[1][1]; }
      else { w = sw[0]; s = sw[1]; e = sw[2]; n = sw[3]; }
    }
    if (ne) { e = ne[0]; n = ne[1]; }
    if (![w, s, e, n].every(isFinite)) { w = -180; s = -90; e = 180; n = 90; }
    this._w = w; this._s = clamp(s, -90, 90); this._e = e; this._n = clamp(n, -90, 90);
  }
  LngLatBounds.prototype.getWest = function () { return this._w; };
  LngLatBounds.prototype.getSouth = function () { return this._s; };
  LngLatBounds.prototype.getEast = function () { return this._e; };
  LngLatBounds.prototype.getNorth = function () { return this._n; };
  LngLatBounds.prototype.toArray = function () { return [[this._w, this._s], [this._e, this._n]]; };
  LngLatBounds.prototype.toString = function () { return '[[' + this._w + ',' + this._s + '],[' + this._e + ',' + this._n + ']]'; };

  function normalizeBounds(bounds) {
    if (bounds instanceof LngLatBounds) return bounds;
    if (bounds && typeof bounds.getWest === 'function') {
      return new LngLatBounds([bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()]);
    }
    if (Array.isArray(bounds)) {
      if (Array.isArray(bounds[0])) return new LngLatBounds(bounds[0], bounds[1]);
      return new LngLatBounds(bounds);
    }
    return null;
  }

  function boundsObject(b) {
    return {
      getWest: function () { return b[0]; },
      getSouth: function () { return b[1]; },
      getEast: function () { return b[2]; },
      getNorth: function () { return b[3]; },
      toArray: function () { return [[b[0], b[1]], [b[2], b[3]]]; },
      toString: function () { return JSON.stringify([[b[0], b[1]], [b[2], b[3]]]); }
    };
  }

  /** native tilegrid 的单个 tile 实际范围（含 overzoom 外推）。 */
  function nativeTileExtent(grid, z, x, y) {
    var extent = grid.extent;
    var tileSize = toNumber(grid.tile_size, 256);
    var width = extent[2] - extent[0];
    var res = width / (tileSize * Math.pow(2, z));
    var x0 = extent[0] + x * tileSize * res;
    var y1 = extent[3] - y * tileSize * res;
    return [x0, y1 - tileSize * res, x0 + tileSize * res, y1];
  }

  /* 逆变换极点吸附容差 = 半格（实际 MVT extent=4096 的量化步长一半），随 tile zoom 收紧。 */
  var MVT_TILE_EXTENT = 4096;
  function snapForTileZ(z) {
    var W = 2 * 20037508.342789244;
    var step = W / (Math.pow(2, Math.max(0, z)) * MVT_TILE_EXTENT);
    return Math.max(1e-3, step * 0.5);
  }
  function snapForResolution(res) {
    if (!isFinite(res) || res <= 0) return undefined;
    return Math.max(1e-3, (res * 256 / MVT_TILE_EXTENT) * 0.5);
  }

  /* 可正确取消的请求持有者：rec.abort 保存 AbortController（signal 仅是派生只读对象）。 */
  function makeAbortHolder() {
    var ac = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    return { controller: ac, signal: ac ? ac.signal : undefined };
  }
  function abortHolder(holder) {
    if (!holder || !holder.controller) return;
    try {
      if (typeof holder.controller.abort === 'function') holder.controller.abort();
    } catch (e) { /* ignore */ }
  }
  function isStale(rec, epoch) { return !rec || rec.disposed === true || epoch !== rec.generation; }

  /* ======================================================================
     适配器
     ====================================================================== */
  function create(opts) {
    opts = opts || {};
    var D = deps(opts);
    var ol = D.ol, EE = D.ee, GEO = D.geo, TILES = D.tiles, RASTER = D.raster;
    var CRS = EE.CRS;
    var EXTENT = EE.EXTENT;

    try { RASTER.ensureProjection(ol); } catch (e) {
      throw new Error('GTAMAP_EQUAL_EARTH_MAP: projection registration failed · ' + (e && e.message || e));
    }

    /* manifest 配置（可选；矢量源加载前必须已配置） */
    if (opts.manifest) {
      if (!TILES || typeof TILES.configure !== 'function') {
        throw new Error('GTAMAP_EQUAL_EARTH_MAP: GTAMAP_EQUAL_EARTH_TILES is required for manifest');
      }
      TILES.configure(opts.manifest, opts.chunkBaseUrl || opts.chunkBase || '', {
        pmtiles: opts.pmtiles || (root && root.pmtiles)
      });
    }

    var container = typeof opts.container === 'string'
      ? (root.document ? root.document.getElementById(opts.container) : null)
      : opts.container;
    if (!container) throw new Error('GTAMAP_EQUAL_EARTH_MAP: container not found');

    /* 相机约束用有限扩展 extent（真实 EE.EXTENT 仍用于 fit/bounds/域判定）：
       padding 可让 center 越过世界边界约半屏留白，但 pan 有限且不制造远空白。
       分辨率体系由 P07 注册的 EPSG:8857 原投影 extent 决定（不设 maxResolution，
       以免锁死 padding fit 所需的更小缩放）；zoom 0/7/8 与改前参考逐值一致。 */
    var WORLD_W = EXTENT[2] - EXTENT[0];
    var WORLD_H = EXTENT[3] - EXTENT[1];
    var CAMERA_EXTENT = [
      EXTENT[0] - 0.5 * WORLD_W, EXTENT[1] - 1.5 * WORLD_H,
      EXTENT[2] + 0.5 * WORLD_W, EXTENT[3] + 1.5 * WORLD_H
    ];
    var center = opts.center ? [toNumber(opts.center[0], 30), toNumber(opts.center[1], 28)] : [30, 28];
    var view = new ol.View({
      projection: CRS,
      center: EE.forward(center),
      zoom: toNumber(opts.zoom, 1.4),
      minZoom: toNumber(opts.minZoom, 0.8),
      maxZoom: toNumber(opts.maxZoom, 18),
      extent: CAMERA_EXTENT.slice(),
      constrainResolution: false,
      enableRotation: false,
      showFullExtent: true,
      constrainOnlyCenter: true
    });

    var controls = [];
    try {
      if (ol.control && ol.control.Zoom) controls.push(new ol.control.Zoom());
      if (ol.control && ol.control.Control && root.document) {
        var resetEl = root.document.createElement('div');
        resetEl.className = 'ol-zoom-extent ol-unselectable ol-control';
        var resetBtn = root.document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.title = 'Reset view';
        resetBtn.setAttribute('aria-label', 'Reset view');
        resetBtn.textContent = '\u2302';
        resetBtn.addEventListener('click', function (e) {
          if (e && e.preventDefault) e.preventDefault();
          fitWorld({});
        });
        resetEl.appendChild(resetBtn);
        controls.push(new ol.control.Control({ element: resetEl }));
      }
    } catch (e) { /* controls are an affordance, never fatal */ }

    var map = new ol.Map({
      target: container,
      view: view,
      layers: [],
      controls: controls,
      interactions: (ol.interaction && typeof ol.interaction.defaults === 'function') ? ol.interaction.defaults() : undefined,
      maxTilesLoading: 24
    });

    var geoJsonFormat = new ol.format.GeoJSON();

    var state = {
      sources: Object.create(null),
      layers: Object.create(null),
      order: [],
      loadEmitted: false,
      idleTimer: null,
      listeners: Object.create(null),
      styleLoaded: false
    };

    var api = { version: VERSION, CRS: CRS, _state: state };

    /* ---------------- 事件 ---------------- */
    function on(type, fn) {
      if (typeof fn !== 'function') return function () {};
      var list = state.listeners[type] || (state.listeners[type] = []);
      list.push({ fn: fn, once: false });
      return function () { off(type, fn); };
    }
    function once(type, fn) {
      if (typeof fn !== 'function') return function () {};
      var list = state.listeners[type] || (state.listeners[type] = []);
      list.push({ fn: fn, once: true });
      return function () { off(type, fn); };
    }
    function off(type, fn) {
      var list = state.listeners[type];
      if (!list) return;
      for (var i = list.length - 1; i >= 0; i--) if (!fn || list[i].fn === fn) list.splice(i, 1);
    }
    function emit(type, ev) {
      var list = state.listeners[type];
      if (!list || !list.length) return;
      var copy = list.slice();
      for (var i = 0; i < copy.length; i++) {
        try { copy[i].fn(ev || {}); } catch (e) {
          if (root.console && root.console.error) root.console.error('[GTAmap equal-earth] listener error:', e);
        }
        if (copy[i].once) off(type, copy[i].fn);
      }
    }

    function sourceLoading(id) {
      emit('sourcedata', { target: api, sourceId: id, isSourceLoaded: false, source: state.sources[id] ? state.sources[id].wrapper : null });
    }
    function sourceReady(id) {
      emit('sourcedata', { target: api, sourceId: id, isSourceLoaded: true, source: state.sources[id] ? state.sources[id].wrapper : null });
    }
    function anySourceLoading() {
      var ids = Object.keys(state.sources);
      for (var i = 0; i < ids.length; i++) {
        var rec = state.sources[ids[i]];
        if (!rec.loaded) return true;
        try { if (rec.olSource && typeof rec.olSource.getTilesLoading === 'function' && rec.olSource.getTilesLoading() > 0) return true; } catch (e) { /* ignore */ }
      }
      return false;
    }

    function archiveKeyFor(rec) {
      try {
        if (rec.pmtiles && rec.pmtiles.entry && rec.pmtiles.entry.key) return rec.pmtiles.entry.key;
      } catch (e) { /* ignore */ }
      var s = String(rec.spec.url || '').replace(/^pmtiles:\/\//, '').split('?')[0].split('#')[0];
      var parts = s.split('/').filter(function (p) { return !!p; });
      var base = parts.length ? parts[parts.length - 1] : s;
      return base.replace(/\.pmtiles$/i, '');
    }
    function tileErrorEvent(rec, url, message) {
      var key = archiveKeyFor(rec);
      var archive = rec.spec.url;
      return {
        target: api, sourceId: rec.id,
        error: { message: String(message), archive: archive, key: key },
        tile: { url: url, archive: archive, key: key },
        url: url, archive: archive, key: key
      };
    }
    function setTileErrorState(tile) {
      try {
        var errorState = (ol.TileState && ol.TileState.ERROR !== undefined) ? ol.TileState.ERROR : 3;
        tile.setState(errorState);
      } catch (e) { /* ignore */ }
    }

    /* ---------------- 背景 ---------------- */
    function applyBackground(model) {
      var color = model.paint && model.paint['background-color'];
      if (typeof color === 'string') {
        try { container.style.backgroundColor = color; } catch (e) { /* ignore */ }
      }
    }

    /* ---------------- 几何输出 ---------------- */
    function clampGeometryLonLat(g) {
      if (!g || !Array.isArray(g.coordinates)) return g;
      (function walk(c) {
        if (!Array.isArray(c)) return;
        if (typeof c[0] === 'number') {
          c[0] = clamp(c[0], -180, 180);
          c[1] = clamp(c[1], -90, 90);
          return;
        }
        for (var i = 0; i < c.length; i++) walk(c[i]);
      })(g.coordinates);
      return g;
    }
    function geometryToGeoJson4326(geom, unprojectOptions) {
      if (!geom) return null;
      try {
        var obj = geoJsonFormat.writeGeometryObject(geom, { dataProjection: CRS, featureProjection: CRS });
        return clampGeometryLonLat(GEO.unprojectGeometry(obj, unprojectOptions));
      } catch (e) { return null; }
    }

    /* OL Feature.getProperties() 会混入 geometry/内部键；查询与导出只保留业务属性。 */
    function featureProperties(feature) {
      var p = {};
      var raw = null;
      try { raw = feature.getProperties() || {}; } catch (e) { return p; }
      for (var k in raw) {
        if (!Object.prototype.hasOwnProperty.call(raw, k)) continue;
        if (k === 'geometry') continue;
        p[k] = raw[k];
      }
      return p;
    }

    function featureToResult(feature, model, opts2) {
      opts2 = opts2 || {};
      var props = featureProperties(feature);
      var out = {
        type: 'Feature',
        properties: props,
        /* 始终返回显示副本反解的新 4326 几何；不引用/序列化原件对象 */
        geometry: geometryToGeoJson4326(feature.getGeometry(), opts2.unproject),
        layer: model ? { id: model.id, type: model.type, source: model.source } : undefined,
        source: model ? model.source : undefined,
        sourceLayer: model ? model.sourceLayer : undefined
      };
      try {
        var fid = feature.getId ? feature.getId() : undefined;
        if (fid !== undefined && fid !== null) out.id = fid;
        else if (props.unit_id !== undefined) out.id = props.unit_id;
      } catch (e) { if (props.unit_id !== undefined) out.id = props.unit_id; }
      return out;
    }

    /* ---------------- 源 ---------------- */
    /* 一次性构建显示副本 + ol.Feature→原 feature 映射；projectGeometry 保持 FC 顺序/无丢失。 */
    function buildGeoJsonDisplay(fc) {
      var original = [];
      if (fc && Array.isArray(fc.features)) original = fc.features.slice();
      else if (fc && fc.type === 'Feature') original = [fc];
      var projected = GEO.projectGeometry(fc);
      if (!projected) throw new Error('GTAMAP_EQUAL_EARTH_MAP: projectGeometry returned null');
      var display = geoJsonFormat.readFeatures(projected, { dataProjection: CRS, featureProjection: CRS });
      if (display.length !== original.length) {
        throw new Error('GTAMAP_EQUAL_EARTH_MAP: display/original feature count mismatch · ' +
          display.length + ' vs ' + original.length);
      }
      var olToOriginal = new Map();
      for (var i = 0; i < display.length; i++) olToOriginal.set(display[i], original[i]);
      return { original: original, display: display, olToOriginal: olToOriginal };
    }

    function makeGeoJsonSource(rec, spec) {
      var built = buildGeoJsonDisplay(spec.data || { type: 'FeatureCollection', features: [] });
      rec.originalFeatures = built.original;
      rec.displayFeatures = built.display;
      rec.olToOriginal = built.olToOriginal;
      var olSource = new ol.source.Vector({ features: built.display });
      olSource.on('change', function () {
        if (!rec.loaded) { rec.loaded = true; sourceReady(rec.id); }
      });
      return olSource;
    }

    function makeVectorSource(rec, spec, existingPmtiles) {
      if (!TILES || typeof TILES.open !== 'function') {
        throw new Error('GTAMAP_EQUAL_EARTH_MAP: vector source requires configured GTAMAP_EQUAL_EARTH_TILES');
      }
      var grid;
      try { grid = typeof TILES.tileGrid === 'function' ? TILES.tileGrid() : (TILES.constants || null); }
      catch (e) { grid = null; }
      if (!grid || !grid.extent) {
        throw new Error('GTAMAP_EQUAL_EARTH_MAP: tile grid is not configured (call TILES.configure)');
      }
      rec.grid = grid;
      var tileGrid = ol.tilegrid.createXYZ({
        extent: grid.extent.slice(),
        tileSize: toNumber(grid.tile_size, 256),
        minZoom: toNumber(grid.minzoom, 0),
        maxZoom: toNumber(grid.maxzoom, 8)
      });
      var format = new ol.format.MVT({
        featureProjection: CRS,
        featureClass: ol.Feature
      });
      rec.pmtiles = existingPmtiles || TILES.open(spec.url, { pmtiles: opts.pmtiles || (root && root.pmtiles) });
      rec.format = format;
      rec.tileGrid = tileGrid;

      var olSource = new ol.source.VectorTile({
        projection: CRS,
        format: format,
        tileGrid: tileGrid,
        cacheSize: 256,
        transition: 0,
        tileUrlFunction: function (tileCoord) {
          if (!tileCoord) return undefined;
          return 'pmtiles://' + encodeURIComponent(String(rec.spec.url)) + '/' + tileCoord[0] + '/' + tileCoord[1] + '/' + tileCoord[2];
        },
        tileLoadFunction: function (tile, url) {
          var coord = tile.tileCoord;
          if (!coord) { tile.setFeatures([]); return; }
          var z = coord[0], x = coord[1], y = coord[2];
          var epoch = rec.generation;
          var maxZoom = toNumber(grid.maxzoom, 8);
          var pz = Math.min(z, maxZoom);
          var shift = z - pz;
          var px = shift > 0 ? Math.floor(x / Math.pow(2, shift)) : x;
          var py = shift > 0 ? Math.floor(y / Math.pow(2, shift)) : y;
          /* 实际取到的 native tile（parent 时用 parent 范围，不用 child 范围） */
          var targetExtent = nativeTileExtent(grid, pz, px, py);

          rec.pending++;
          rec.started = true;
          rec.pmtiles.getZxy(pz, px, py, rec.signal).then(onTile).catch(onErr);

          function onTile(r) {
            if (isStale(rec, epoch)) return;
            rec.pending--;
            /* 合法 undefined = 该 tile 不存在，属合法空 tile（成功） */
            if (r === undefined) {
              tile.setFeatures([]);
              cachePut(rec, z, x, y, []);
              rec.cleanLoads++;
              maybeReady(rec);
              return;
            }
            var feats;
            try {
              if (!r || !r.data || !r.data.byteLength) throw new Error('empty or invalid tile payload');
              feats = format.readFeatures(r.data, { extent: targetExtent, featureProjection: CRS });
            } catch (err) {
              /* 解码失败不是合法空：tile ERROR + error 批次，绝不 setFeatures([]) */
              rec.errorTiles++;
              rec.loaded = false;
              setTileErrorState(tile);
              emit('error', tileErrorEvent(rec, url, 'MVT decode: ' + String(err && err.message || err)));
              maybeReady(rec);
              return;
            }
            if (isStale(rec, epoch)) return;
            tile.setFeatures(feats);
            cachePut(rec, z, x, y, feats);
            rec.cleanLoads++;
            maybeReady(rec);
          }
          function onErr(err) {
            if (isStale(rec, epoch)) return;
            rec.pending--;
            rec.errorTiles++;
            rec.loaded = false;
            setTileErrorState(tile);
            emit('error', tileErrorEvent(rec, url, String(err && err.message || err)));
            maybeReady(rec);
          }
        }
      });

      olSource.on('change', function () {
        maybeReady(rec);
      });
      olSource.on('tileloadend', function () { maybeReady(rec); });
      olSource.on('tileloaderror', function () { maybeReady(rec); });
      return olSource;
    }

    function makeRasterSource(rec, spec) {
      rec.olSource = RASTER.createSource(Object.assign({}, spec, { ol: ol, id: rec.id, sourceId: rec.id }));
      /* 真实 ready 语义：raster tracker 的 gtamapstatus + OL 原生事件；
         任一路径先标记 started，避免 32 tile 已加载仍停留 loading。 */
      rec.olSource.on('tileloadstart', function () { rec.started = true; maybeReady(rec); });
      rec.olSource.on('gtamapstatus', function (ev) {
        var st = (ev && ev.state) || {};
        if (st.started > 0) rec.started = true;
        if (st.status === 'ready') {
          rec.errorTiles = 0;
          rec.cleanLoads = Math.max(rec.cleanLoads, 1);
          if (!rec.loaded) { rec.loaded = true; sourceReady(rec.id); }
        } else if ((st.status === 'error' || st.status === 'reference-error') && !rec.loaded) { maybeReady(rec); }
      });
      rec.olSource.on('change', function () { maybeReady(rec); });
      rec.olSource.on('tileloadend', function () { rec.cleanLoads++; maybeReady(rec); });
      rec.olSource.on('tileloaderror', function () {
        rec.errorTiles++;
        emit('error', {
          target: api, sourceId: rec.id,
          error: { message: 'raster tile error' },
          tile: { url: Array.isArray(spec.tiles) ? spec.tiles[0] : (spec.url || '') },
          url: Array.isArray(spec.tiles) ? spec.tiles[0] : (spec.url || '')
        });
        maybeReady(rec);
      });
      return rec.olSource;
    }

    function maybeReady(rec) {
      var st = 'ready';
      try { st = rec.olSource && rec.olSource.getState ? rec.olSource.getState() : 'ready'; } catch (e) { /* ignore */ }
      var loading = rec.pending > 0;
      try {
        if (!loading && rec.olSource && typeof rec.olSource.getTilesLoading === 'function') {
          loading = rec.olSource.getTilesLoading() > 0;
        }
      } catch (e) { /* ignore */ }
      /* vector：必须本批至少一次真实成功（含合法 undefined 空 tile）且无 error 才 ready */
      var cleanOk = rec.type !== 'vector' || rec.cleanLoads > 0;
      if (st === 'ready' && !loading && rec.started && rec.errorTiles === 0 && cleanOk && !rec.loaded) {
        rec.loaded = true;
        sourceReady(rec.id);
      }
    }

    function cachePut(rec, z, x, y, features) {
      var key = z + '/' + x + '/' + y;
      var bytes = 0;
      for (var i = 0; i < features.length; i++) {
        var flat = null;
        try {
          var g = features[i].getGeometry();
          flat = g && g.getFlatCoordinates ? g.getFlatCoordinates() : null;
        } catch (e) { flat = null; }
        bytes += flat ? flat.length * 8 : 1024;
      }
      rec.tileBytes += bytes;
      rec.tileCache.set(key, { z: z, x: x, y: y, features: features, bytes: bytes });
      while (rec.tileBytes > rec.tileByteLimit && rec.tileCache.keys().length > 1) {
        var old = rec.tileCache.keys()[0];
        var entry = rec.tileCache.get(old);
        if (entry) rec.tileBytes -= entry.bytes;
        rec.tileCache.map.delete(old);
        var oi = rec.tileCache.order.indexOf(old);
        if (oi >= 0) rec.tileCache.order.splice(oi, 1);
      }
    }

    function makeWrapper(rec) {
      var w = {
        id: rec.id,
        type: rec.spec.type,
        loaded: function () { return !!rec.loaded; },
        getState: function () { try { return rec.olSource.getState(); } catch (e) { return 'undefined'; } },
        /* 供上层区分「真正失败」与「块请求仍在途」；不把 pending 当 missing。 */
        getLoadState: function () {
          var tilesLoading = 0, sourceState = '';
          try { if (rec.olSource && typeof rec.olSource.getTilesLoading === 'function') tilesLoading = rec.olSource.getTilesLoading(); } catch (e) { /* ignore */ }
          try { if (rec.olSource && typeof rec.olSource.getState === 'function') sourceState = rec.olSource.getState(); } catch (e) { /* ignore */ }
          return {
            loaded: !!rec.loaded,
            started: !!rec.started,
            pending: Number(rec.pending) || 0,
            errorTiles: Number(rec.errorTiles) || 0,
            cleanLoads: Number(rec.cleanLoads) || 0,
            tilesLoading: Number(tilesLoading) || 0,
            sourceState: sourceState,
            disposed: !!rec.disposed
          };
        },
        _rec: rec
      };
      if (rec.spec.type === 'geojson') {
        w.setData = function (data) {
          /* 先生成新投影副本与映射；成功后才原子替换，失败保留旧数据。 */
          var built = buildGeoJsonDisplay(data || { type: 'FeatureCollection', features: [] });
          rec.originalFeatures = built.original;
          rec.displayFeatures = built.display;
          rec.olToOriginal = built.olToOriginal;
          rec.olSource.clear(true);
          rec.olSource.addFeatures(built.display);
          if (!rec.loaded) { rec.loaded = true; sourceReady(rec.id); }
        };
      } else if (rec.spec.type === 'vector') {
        w.setUrl = function (url) {
          var next;
          try {
            next = TILES.open(url, { pmtiles: opts.pmtiles || (root && root.pmtiles) });
          } catch (e) {
            /* 新档不可用时保持旧档，但必须明确报错，不静默沿用旧数据冒充新 URL */
            throw new Error('GTAMAP_EQUAL_EARTH_MAP: setUrl open failed · ' + url + ' · ' + (e && e.message || e));
          }
          /* 先真正 abort 旧请求 + dispose 旧档，再原子换源；重建 OL 源以强制重取（含同 URL 重试） */
          abortHolder(rec.abort);
          try { if (rec.pmtiles && rec.pmtiles.source && typeof rec.pmtiles.source.dispose === 'function') rec.pmtiles.source.dispose(); } catch (e) { /* ignore */ }
          rec.generation++;
          rec.pending = 0;
          rec.loaded = false;
          rec.started = false;
          rec.errorTiles = 0;
          rec.cleanLoads = 0;
          rec.tileCache.clear();
          rec.tileBytes = 0;
          rec.pmtiles = next;
          rec.spec.url = url;
          rec.abort = makeAbortHolder();
          rec.signal = rec.abort.signal;
          sourceLoading(rec.id);
          var oldSource = rec.olSource;
          rec.olSource = makeVectorSource(rec, rec.spec, next);
          Object.keys(state.layers).forEach(function (lid) {
            var m = state.layers[lid];
            if (m && m.source === rec.id && m.olLayer && typeof m.olLayer.setSource === 'function') {
              m.olLayer.setSource(rec.olSource);
            }
          });
          try { if (oldSource && oldSource.dispose) oldSource.dispose(); } catch (e) { /* ignore */ }
          try { rec.olSource.refresh(); } catch (e) { /* ignore */ }
          try { if (typeof map.renderSync === 'function') map.renderSync(); else map.render(); } catch (e) { /* ignore */ }
        };
        w.setAttribution = function () { /* no-op */ };
      }
      return w;
    }

    function addSource(id, spec) {
      if (!id || typeof id !== 'string') throw new Error('GTAMAP_EQUAL_EARTH_MAP: addSource requires id');
      if (state.sources[id]) throw new Error('GTAMAP_EQUAL_EARTH_MAP: source already exists · ' + id);
      if (!spec || !spec.type) throw new Error('GTAMAP_EQUAL_EARTH_MAP: source requires type');
      var rec = {
        id: id,
        spec: Object.assign({}, spec),
        type: spec.type,
        olSource: null,
        wrapper: null,
        loaded: false,
        pending: 0,
        started: false,
        errorTiles: 0,
        cleanLoads: 0,
        generation: 0,
        disposed: false,
        abort: null,
        signal: undefined,
        tileCache: new BoundedCache(256),
        tileBytes: 0,
        tileByteLimit: 24 * 1024 * 1024,
        displayFeatures: [],
        originalFeatures: [],
        olToOriginal: null,
        pmtiles: null,
        grid: null,
        format: null,
        tileGrid: null
      };
      rec.abort = makeAbortHolder();
      rec.signal = rec.abort.signal;
      rec.wrapper = makeWrapper(rec);
      state.sources[id] = rec;
      if (spec.type === 'geojson') {
        rec.olSource = makeGeoJsonSource(rec, spec);
      } else if (spec.type === 'vector') {
        if (!spec.url) throw new Error('GTAMAP_EQUAL_EARTH_MAP: vector source requires url');
        sourceLoading(id);
        rec.olSource = makeVectorSource(rec, spec);
      } else if (spec.type === 'raster') {
        rec.olSource = makeRasterSource(rec, spec);
        maybeReady(rec);
      } else {
        throw new Error('GTAMAP_EQUAL_EARTH_MAP: unsupported source type · ' + spec.type);
      }
      return rec.wrapper;
    }

    function getSource(id) { return state.sources[id] ? state.sources[id].wrapper : undefined; }
    function removeSource(id) {
      var rec = state.sources[id];
      if (!rec) return;
      rec.disposed = true;
      abortHolder(rec.abort);
      rec.tileCache.clear();
      if (rec.olSource && rec.olSource.destroy) { try { rec.olSource.destroy(); } catch (e) { /* ignore */ } }
      delete state.sources[id];
    }

    /* ---------------- 图层 ---------------- */
    function styleFunction(model) {
      return function (feature) {
        if (!model.visible) return null;
        var props = featureProperties(feature);
        if (model.filter && !evalFilter(model.filter, props)) return null;
        var ctx = { properties: props, zoom: view.getZoom() };
        var paint = model.paint || {};
        var style = {};
        if (model.type === 'fill') {
          var fc = paint['fill-color'] !== undefined ? evalExpression(paint['fill-color'], ctx) : undefined;
          var fo = paint['fill-opacity'] !== undefined ? evalExpression(paint['fill-opacity'], ctx) : undefined;
          if (fc === undefined && fo === undefined) return null;
          style.fill = new ol.style.Fill({ color: colorWithAlpha(ol, fc === undefined ? '#000000' : fc, fo) });
        } else if (model.type === 'line') {
          var lc = paint['line-color'] !== undefined ? evalExpression(paint['line-color'], ctx) : undefined;
          var lw = paint['line-width'] !== undefined ? evalExpression(paint['line-width'], ctx) : undefined;
          var lo = paint['line-opacity'] !== undefined ? evalExpression(paint['line-opacity'], ctx) : undefined;
          if (lc === undefined && lw === undefined) return null;
          style.stroke = new ol.style.Stroke({
            color: colorWithAlpha(ol, lc === undefined ? '#000000' : lc, lo),
            width: toNumber(lw, 1),
            lineCap: 'round',
            lineJoin: 'round'
          });
        } else {
          return null;
        }
        return new ol.style.Style(style);
      };
    }

    function buildOlLayer(model) {
      if (model.type === 'background') { applyBackground(model); return null; }
      var src = state.sources[model.source];
      if (!src) throw new Error('GTAMAP_EQUAL_EARTH_MAP: layer source missing · ' + model.source);

      if (model.type === 'raster') {
        var rasterLayer = RASTER.createLayer(src.olSource, {
          ol: ol,
          id: model.id,
          visible: model.visible,
          role: 'base'
        }, api);
        if (rasterLayer && rasterLayer.setZIndex) rasterLayer.setZIndex(model.zIndex || 0);
        return rasterLayer;
      }

      var isVector = src.type === 'vector';
      if (isVector && model.sourceLayer) {
        if (src.sourceLayer && src.sourceLayer !== model.sourceLayer) {
          throw new Error('GTAMAP_EQUAL_EARTH_MAP: conflicting source-layer · ' + src.id);
        }
        src.sourceLayer = model.sourceLayer;
      }

      if (isVector) {
        return new ol.layer.VectorTile({
          source: src.olSource,
          style: styleFunction(model),
          visible: model.visible,
          declutter: false,
          renderMode: 'hybrid'
        });
      }
      return new ol.layer.Vector({
        source: src.olSource,
        style: styleFunction(model),
        visible: model.visible
      });
    }

    function addLayer(layer, beforeId) {
      if (!layer || !layer.id) throw new Error('GTAMAP_EQUAL_EARTH_MAP: layer requires id');
      if (state.layers[layer.id]) throw new Error('GTAMAP_EQUAL_EARTH_MAP: layer already exists · ' + layer.id);
      var model = {
        id: layer.id,
        type: layer.type,
        source: layer.source,
        sourceLayer: layer['source-layer'] || null,
        paint: Object.assign({}, layer.paint || {}),
        layout: Object.assign({}, layer.layout || {}),
        filter: layer.filter || null,
        visible: !(layer.layout && layer.layout.visibility === 'none'),
        olLayer: null,
        zIndex: toNumber(layer.zIndex, 0)
      };
      model.olLayer = buildOlLayer(model);
      state.layers[model.id] = model;
      var idx = beforeId ? state.order.indexOf(beforeId) : -1;
      if (idx < 0) state.order.push(model.id);
      else state.order.splice(idx, 0, model.id);
      if (model.olLayer) {
        var coll = map.getLayers();
        var beforeModel = beforeId ? state.layers[beforeId] : null;
        if (beforeModel && beforeModel.olLayer) {
          var pos = coll.getArray().indexOf(beforeModel.olLayer);
          if (pos >= 0) coll.insertAt(pos, model.olLayer); else coll.push(model.olLayer);
        } else {
          coll.push(model.olLayer);
        }
      }
      return model;
    }

    function removeLayer(id) {
      var model = state.layers[id];
      if (!model) return;
      if (model.olLayer) {
        var arr = map.getLayers().getArray();
        var pos = arr.indexOf(model.olLayer);
        if (pos >= 0) map.getLayers().remove(model.olLayer);
        try { model.olLayer.dispose(); } catch (e) { /* ignore */ }
      }
      var oi = state.order.indexOf(id);
      if (oi >= 0) state.order.splice(oi, 1);
      delete state.layers[id];
    }

    function moveLayer(id, beforeId) {
      var from = state.order.indexOf(id);
      if (from < 0) return;
      state.order.splice(from, 1);
      var to = beforeId ? state.order.indexOf(beforeId) : -1;
      if (to < 0) state.order.push(id); else state.order.splice(to, 0, id);
      reorderOlLayers();
    }

    function reorderOlLayers() {
      var coll = map.getLayers();
      var desired = state.order.map(function (id) { return state.layers[id]; })
        .filter(function (m) { return m && m.olLayer; })
        .map(function (m) { return m.olLayer; });
      var keep = coll.getArray().slice();
      for (var i = 0; i < keep.length; i++) if (desired.indexOf(keep[i]) < 0) coll.remove(keep[i]);
      coll.clear();
      for (var j = 0; j < desired.length; j++) coll.push(desired[j]);
    }

    function getLayer(id) { return state.layers[id]; }

    function setPaintProperty(id, prop, value) {
      var model = state.layers[id];
      if (!model) return;
      model.paint[prop] = value;
      if (model.type === 'background') { applyBackground(model); return; }
      if (model.type === 'raster' && prop === 'raster-opacity' && model.olLayer && model.olLayer.setOpacity) {
        model.olLayer.setOpacity(toNumber(value, 1));
      }
      if (model.olLayer && typeof model.olLayer.changed === 'function') model.olLayer.changed();
    }

    function setLayoutProperty(id, prop, value) {
      var model = state.layers[id];
      if (!model) return;
      model.layout[prop] = value;
      if (prop === 'visibility') {
        model.visible = value !== 'none';
        if (model.olLayer && model.olLayer.setVisible) model.olLayer.setVisible(model.visible);
      }
    }

    /* ---------------- 相机 ---------------- */
    function getCanvas() {
      var vp = map.getViewport();
      if (!vp) return null;
      /* 多 canvas 时取 DOM 末位（最上层），cursor 不会落到被覆盖的底层 canvas */
      var list = vp.querySelectorAll ? vp.querySelectorAll('canvas') : null;
      if (list && list.length) return list[list.length - 1];
      var c = vp.querySelector ? vp.querySelector('canvas') : null;
      return c || vp;
    }

    function getBounds() {
      var size = map.getSize();
      if (!size || !size[0] || !size[1]) return null;
      var extent = view.calculateExtent(size);
      var b = EE.geographicBounds(extent);
      if (!b) return null;                       /* 全外域：不回世界、不伪造 */
      return boundsObject(b);
    }

    function getZoom() { return view.getZoom(); }
    function setZoom(z) { view.setZoom(toNumber(z, view.getZoom())); }
    function getCenter() {
      var c = view.getCenter();
      if (!c) return null;
      return EE.inverse(c);
    }
    function project(lngLat) {
      if (!Array.isArray(lngLat) || lngLat.length < 2) return null;
      var xy = EE.forward([Number(lngLat[0]), Number(lngLat[1])]);
      if (!xy || !isFinite(xy[0]) || !isFinite(xy[1])) return null;
      return map.getPixelFromCoordinate(xy);
    }
    function unproject(point) {
      if (!point) return null;
      var px = Array.isArray(point) ? point : [toNumber(point.x, NaN), toNumber(point.y, NaN)];
      var coord = map.getCoordinateFromPixel(px);
      if (!coord) return null;
      return EE.inverse(coord);
    }

    function paddingToOl(padding) {
      if (padding === undefined || padding === null) return undefined;
      if (typeof padding === 'number') return [padding, padding, padding, padding];
      if (Array.isArray(padding)) {
        if (padding.length === 4) return padding.slice();
        if (padding.length === 2) return [padding[0], padding[1], padding[0], padding[1]];
        return undefined;
      }
      if (typeof padding === 'object') {
        return [toNumber(padding.top, 0), toNumber(padding.right, 0), toNumber(padding.bottom, 0), toNumber(padding.left, 0)];
      }
      return undefined;
    }

    /** padding 导致需要比当前 minZoom 更小的缩放时，临时降低 View minZoom 以完成真实 fit；
        只放到足够容纳该 extent 的层级，不无限缩小、不改投影 EXTENT。 */
    function ensureFitMinZoom(extent, fitOpts) {
      var size = fitOpts.size || map.getSize();
      var pad = fitOpts.padding || [0, 0, 0, 0];
      var availW = Math.max(1, size[0] - pad[1] - pad[3]);
      var availH = Math.max(1, size[1] - pad[0] - pad[2]);
      var ew = Math.abs(extent[2] - extent[0]);
      var eh = Math.abs(extent[3] - extent[1]);
      var needRes = Math.max(ew / availW, eh / availH);
      if (!isFinite(needRes) || needRes <= 0) return;
      if (typeof view.getResolutionForZoom === 'function' && typeof view.getMinZoom === 'function') {
        var zNeed = typeof view.getZoomForResolution === 'function'
          ? view.getZoomForResolution(needRes)
          : Math.log(view.getResolutionForZoom(0) / needRes) / Math.LN2;
        if (isFinite(zNeed) && zNeed < view.getMinZoom() - 1e-9) {
          try { view.setMinZoom(zNeed); } catch (e) { /* ignore */ }
        }
      }
    }

    function fitBounds(bounds, options) {
      options = options || {};
      var nb = normalizeBounds(bounds);
      if (!nb) return;
      var extent = EE.projectBounds([nb.getWest(), nb.getSouth(), nb.getEast(), nb.getNorth()]);
      if (!extent || !isFinite(extent[0])) return;
      var fitOpts = {
        padding: paddingToOl(options.padding),
        duration: toNumber(options.duration, 0),
        size: map.getSize()
      };
      /* 限制放大到 maxZoom：分辨率不得低于 r(maxZoom) → minResolution */
      if (isFiniteNumber(options.maxZoom)) fitOpts.minResolution = view.getResolutionForZoom(toNumber(options.maxZoom, view.getMaxZoom()));
      /* 限制缩小到 minZoom：分辨率不得高于 r(minZoom) → maxResolution */
      if (isFiniteNumber(options.minZoom)) fitOpts.maxResolution = view.getResolutionForZoom(toNumber(options.minZoom, view.getMinZoom()));
      ensureFitMinZoom(extent, fitOpts);
      view.fit(extent, fitOpts);
    }

    /* 初始/复位默认留白：上留控件、下留状态/署名，移动端按短边收缩。 */
    function worldPadding() {
      var size = map.getSize();
      var w = size && size[0] ? size[0] : 960;
      var h = size && size[1] ? size[1] : 540;
      var base = clamp(Math.round(Math.min(w, h) * 0.035), 12, 32);
      return [base + 12, base, base + 32, base];
    }

    function fitWorld(options) {
      options = options || {};
      var opts2 = {
        padding: options.padding !== undefined ? paddingToOl(options.padding) : worldPadding(),
        duration: toNumber(options.duration, 0),
        size: map.getSize()
      };
      ensureFitMinZoom(EXTENT.slice(), opts2);
      view.fit(EXTENT.slice(), opts2);
    }
    function reset() { fitWorld({}); }

    /** 投影范围直接 fit（用完整投影轮廓，避免地理 bbox 放大/丢面积）。 */
    function fitExtent(extent, options) {
      options = options || {};
      if (!Array.isArray(extent) || extent.length < 4 || !extent.slice(0, 4).every(isFinite)) return;
      var fitOpts = {
        padding: paddingToOl(options.padding),
        duration: toNumber(options.duration, 0),
        size: map.getSize()
      };
      if (isFiniteNumber(options.maxZoom)) fitOpts.minResolution = view.getResolutionForZoom(toNumber(options.maxZoom, view.getMaxZoom()));
      if (isFiniteNumber(options.minZoom)) fitOpts.maxResolution = view.getResolutionForZoom(toNumber(options.minZoom, view.getMinZoom()));
      ensureFitMinZoom(extent, fitOpts);
      view.fit(extent.slice(0, 4), fitOpts);
    }

    /* ---------------- 查询 ---------------- */
    function pointToPixel(point) {
      if (Array.isArray(point)) return [toNumber(point[0], NaN), toNumber(point[1], NaN)];
      if (point && isFiniteNumber(point.x) && isFiniteNumber(point.y)) return [point.x, point.y];
      return null;
    }

    function queryRenderedFeatures(point, options) {
      options = options || {};
      var px = pointToPixel(point);
      if (!px || !isFinite(px[0]) || !isFinite(px[1])) return [];
      var coord = map.getCoordinateFromPixel(px);
      if (!coord) return [];
      /* 世界域外：无命中，不 clamp */
      var ll = EE.inverse(coord);
      if (!ll || !isFinite(ll[0]) || !isFinite(ll[1])) return [];

      var allowed = Object.create(null);
      var ids = Array.isArray(options.layers) && options.layers.length ? options.layers : state.order;
      for (var i = 0; i < ids.length; i++) {
        var m = state.layers[ids[i]];
        if (!m || !m.olLayer || !m.visible) continue;
        if (m.type !== 'fill' && m.type !== 'line') continue;
        allowed[m.id] = m;
      }
      var allowedOl = [];
      Object.keys(allowed).forEach(function (id) { allowedOl.push(allowed[id].olLayer); });
      if (!allowedOl.length) return [];

      var out = [];
      var propertiesOnly = options.propertiesOnly === true;
      var snap = propertiesOnly ? undefined : snapForResolution(view.getResolution());
      var unprojectOpts = snap !== undefined ? { snapPoleMeters: snap } : undefined;
      try {
        map.forEachFeatureAtPixel(px, function (feature, olLayer) {
          var model = null;
          Object.keys(allowed).forEach(function (id) { if (allowed[id].olLayer === olLayer) model = allowed[id]; });
          if (!model) return;
          var src = state.sources[model.source];
          var orig = (src && src.type === 'geojson' && src.olToOriginal) ? src.olToOriginal.get(feature) : null;
          if (propertiesOnly) {
            /* hover 快速路径：只返回身份/属性，不做几何逆变换 */
            var hp = orig ? Object.assign({}, orig.properties || {}) : featureProperties(feature);
            var hres = { type: 'Feature', properties: hp,
              layer: { id: model.id, type: model.type, source: model.source },
              source: model.source, sourceLayer: model.sourceLayer };
            if (orig && orig.id !== undefined) hres.id = orig.id;
            else if (hp.unit_id !== undefined) hres.id = hp.unit_id;
            out.push(hres);
            return;
          }
          if (orig) {
            /* GeoJSON 原件：返回原 WGS84 geometry 引用，不复制、不逆投影 */
            var ores = { type: 'Feature', properties: orig.properties || {}, geometry: orig.geometry || null,
              layer: { id: model.id, type: model.type, source: model.source },
              source: model.source, sourceLayer: model.sourceLayer };
            if (orig.id !== undefined) ores.id = orig.id;
            else if (orig.properties && orig.properties.unit_id !== undefined) ores.id = orig.properties.unit_id;
            out.push(ores);
            return;
          }
          /* 矢量碎片才做真实逆变换（带 tile-zoom 半格容差） */
          out.push(featureToResult(feature, model, { unproject: unprojectOpts }));
        }, { layerFilter: function (l) { return allowedOl.indexOf(l) >= 0; } });
      } catch (e) { return []; }
      return out;
    }

    function querySourceFeatures(sourceId, options) {
      options = options || {};
      var rec = state.sources[sourceId];
      if (!rec) return [];
      var model = { id: sourceId, type: rec.type, source: sourceId, sourceLayer: rec.sourceLayer || null };
      if (rec.type === 'geojson') {
        return (rec.originalFeatures || []).map(function (f) {
          return { type: 'Feature', id: f.id, properties: f.properties || {}, geometry: f.geometry || null };
        });
      }
      if (rec.type !== 'vector') return [];
      var out = [];
      rec.tileCache.forEach(function (entry) {
        var feats = entry.features || [];
        var unprojectOpts = { snapPoleMeters: snapForTileZ(entry.z) };
        for (var i = 0; i < feats.length; i++) {
          var r = featureToResult(feats[i], model, { unproject: unprojectOpts });
          if (r.geometry) out.push(r);
        }
      });
      return out;
    }

    function isSourceLoaded(id) {
      var rec = state.sources[id];
      return !!(rec && rec.loaded);
    }
    function isStyleLoaded() { return state.styleLoaded; }

    function getStyle() {
      var sources = {};
      Object.keys(state.sources).forEach(function (id) {
        var rec = state.sources[id];
        sources[id] = Object.assign({}, rec.spec, { type: rec.type });
      });
      var layers = state.order.map(function (id) {
        var m = state.layers[id];
        if (!m) return null;
        var o = { id: m.id, type: m.type };
        if (m.type !== 'background') {
          o.source = m.source;
          if (m.sourceLayer) o['source-layer'] = m.sourceLayer;
        }
        if (m.filter) o.filter = m.filter;
        if (m.paint && Object.keys(m.paint).length) o.paint = Object.assign({}, m.paint);
        if (m.layout && Object.keys(m.layout).length) o.layout = Object.assign({}, m.layout);
        return o;
      }).filter(Boolean);
      return { version: 8, sources: sources, layers: layers };
    }

    function applyStyle(style) {
      if (!style || !Array.isArray(style.layers)) return;
      var srcObjs = style.sources || {};
      Object.keys(srcObjs).forEach(function (id) {
        if (state.sources[id]) return;
        addSource(id, srcObjs[id]);
      });
      style.layers.forEach(function (layer) {
        if (state.layers[layer.id]) return;
        addLayer(layer);
      });
    }

    /* ---------------- OL -> MapLibre 事件 ---------------- */
    /* OL 事件是 MapBrowserEvent：直接用 ev.pixel / ev.coordinate（DOM 事件仅作 fallback）。 */
    function eventPixel(ev) {
      if (ev && Array.isArray(ev.pixel) && ev.pixel.length >= 2 && isFinite(ev.pixel[0]) && isFinite(ev.pixel[1])) {
        return [ev.pixel[0], ev.pixel[1]];
      }
      var dom = ev && ev.originalEvent ? ev.originalEvent : ev;
      if (dom && typeof map.getEventPixel === 'function') {
        try {
          var p = map.getEventPixel(dom);
          if (p && isFinite(p[0]) && isFinite(p[1])) return [p[0], p[1]];
        } catch (e) { /* ignore */ }
      }
      return null;
    }
    function eventCoord(ev, px) {
      if (ev && Array.isArray(ev.coordinate) && ev.coordinate.length >= 2 && isFinite(ev.coordinate[0]) && isFinite(ev.coordinate[1])) {
        return [ev.coordinate[0], ev.coordinate[1]];
      }
      return px ? map.getCoordinateFromPixel(px) : null;
    }
    map.on('click', function (ev) {
      var px = eventPixel(ev);
      if (!px) return;
      var coord = eventCoord(ev, px);
      var ll = coord ? EE.inverse(coord) : null;
      emit('click', { target: api, point: { x: px[0], y: px[1] }, lngLat: ll ? [ll[0], ll[1]] : null, originalEvent: ev });
    });
    map.on('moveend', function (ev) { emit('moveend', { target: api, originalEvent: ev }); });
    map.on('pointermove', function (ev) {
      var px = eventPixel(ev);
      if (!px) return;
      var coord = eventCoord(ev, px);
      var ll = coord ? EE.inverse(coord) : null;
      emit('mousemove', { target: api, point: { x: px[0], y: px[1] }, lngLat: ll ? [ll[0], ll[1]] : null, originalEvent: ev });
    });

    map.on('postrender', function () {
      if (!state.loadEmitted) {
        state.loadEmitted = true;
        state.styleLoaded = true;
        emit('load', { target: api });
      }
      if (!anySourceLoading()) {
        if (state.idleTimer) return;
        state.idleTimer = setTimeout(function () { state.idleTimer = null; emit('idle', { target: api }); }, 60);
      } else if (state.idleTimer) {
        clearTimeout(state.idleTimer);
        state.idleTimer = null;
      }
    });

    if (opts.style) applyStyle(opts.style);
    if (opts.center === undefined && opts.zoom === undefined && opts.resolution === undefined) fitWorld({ padding: opts.padding });

    /* ---------------- 表面 ---------------- */
    api.on = on;
    api.once = once;
    api.off = off;
    api.emit = emit;
    api.getStyle = getStyle;
    api.isStyleLoaded = isStyleLoaded;
    api.addSource = addSource;
    api.removeSource = removeSource;
    api.getSource = getSource;
    api.addLayer = addLayer;
    api.removeLayer = removeLayer;
    api.moveLayer = moveLayer;
    api.getLayer = getLayer;
    api.setPaintProperty = setPaintProperty;
    api.setLayoutProperty = setLayoutProperty;
    api.getCanvas = getCanvas;
    api.getBounds = getBounds;
    api.getZoom = getZoom;
    api.setZoom = setZoom;
    api.getCenter = getCenter;
    api.project = project;
    api.unproject = unproject;
    api.fitBounds = fitBounds;
    api.fitExtent = fitExtent;
    api.fitWorld = fitWorld;
    api.reset = reset;
    api.getWorldOutline = function (step) { return EE.worldOutline(step); };
    api.queryRenderedFeatures = queryRenderedFeatures;
    api.querySourceFeatures = querySourceFeatures;
    api.isSourceLoaded = isSourceLoaded;
    api.getMap = function () { return map; };
    api.getView = function () { return view; };
    api.getViewport = function () { return map.getViewport(); };
    api.destroy = function () {
      Object.keys(state.sources).forEach(function (id) {
        state.sources[id].disposed = true;
        abortHolder(state.sources[id].abort);
      });
      try { map.setTarget(null); } catch (e) { /* ignore */ }
      try { map.dispose(); } catch (e) { /* ignore */ }
    };
    api._internals = {
      evalExpression: evalExpression,
      evalFilter: evalFilter,
      normalizeBounds: normalizeBounds,
      boundsObject: boundsObject,
      nativeTileExtent: nativeTileExtent,
      snapForTileZ: snapForTileZ,
      snapForResolution: snapForResolution,
      makeAbortHolder: makeAbortHolder,
      abortHolder: abortHolder,
      isStale: isStale,
      LngLatBounds: LngLatBounds,
      geometryToGeoJson4326: geometryToGeoJson4326,
      CRS: CRS
    };

    return api;
  }

  /* 有界缓存（几何字节上限） */
  function BoundedCache(limit) {
    this.limit = limit || 256;
    this.map = new Map();
    this.order = [];
  }
  BoundedCache.prototype.has = function (k) { return this.map.has(k); };
  BoundedCache.prototype.get = function (k) {
    if (!this.map.has(k)) return undefined;
    var v = this.map.get(k);
    var idx = this.order.indexOf(k);
    if (idx >= 0) this.order.splice(idx, 1);
    this.order.push(k);
    return v;
  };
  BoundedCache.prototype.set = function (k, v) {
    if (this.map.has(k)) {
      var i = this.order.indexOf(k);
      if (i >= 0) this.order.splice(i, 1);
    }
    this.map.set(k, v);
    this.order.push(k);
    while (this.order.length > this.limit) {
      var old = this.order.shift();
      this.map.delete(old);
    }
  };
  BoundedCache.prototype.clear = function () { this.map.clear(); this.order.length = 0; };
  BoundedCache.prototype.forEach = function (fn) {
    var self = this;
    this.order.forEach(function (k) { fn(self.map.get(k), k); });
  };
  BoundedCache.prototype.keys = function () { return this.order.slice(); };

  var MAP = {
    VERSION: VERSION,
    create: create,
    LngLatBounds: LngLatBounds,
    _internals: {
      evalExpression: evalExpression,
      evalFilter: evalFilter,
      normalizeBounds: normalizeBounds,
      boundsObject: boundsObject,
      nativeTileExtent: nativeTileExtent,
      snapForTileZ: snapForTileZ,
      snapForResolution: snapForResolution,
      makeAbortHolder: makeAbortHolder,
      abortHolder: abortHolder,
      isStale: isStale,
      LngLatBounds: LngLatBounds,
      BoundedCache: BoundedCache
    }
  };

  return { MAP: MAP, VERSION: VERSION };
}));
