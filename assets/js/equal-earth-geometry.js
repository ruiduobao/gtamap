/* ==========================================================================
   GTAmap — Equal Earth 几何投影 / Equal Earth geometry projection
   --------------------------------------------------------------------------
   依赖共享公式模块 GTAMAP_EQUAL_EARTH（assets/js/equal-earth.js）。
   本模块只做“显示副本”的投影：不修改源对象、不简化源顶点、不猜测真实界线。

   合同：
     GTAMAP_EQUAL_EARTH_GEOMETRY.projectGeometry(geometry, options?)
       -> EPSG:8857 米制 GeoJSON 显示副本。支持 Point / MultiPoint / LineString /
          MultiLineString / Polygon / MultiPolygon / GeometryCollection /
          Feature / FeatureCollection。保留孔、多部件、顺序、属性与 id。
     GTAMAP_EQUAL_EARTH_GEOMETRY.unprojectGeometry(geometry, options?)
       -> WGS84 副本（仅用于瓦片预览；近界量化可用 options.snapPoleMeters 处理）。
     GTAMAP_EQUAL_EARTH_GEOMETRY.projectFeature / unprojectFeature
     GTAMAP_EQUAL_EARTH_GEOMETRY.projectFeatureCollection / unprojectFeatureCollection
     GTAMAP_EQUAL_EARTH_GEOMETRY.getFormula() / setFormula(f)
     GTAMAP_EQUAL_EARTH_GEOMETRY.VERSION

   输入合同：标准 WGS84 GeoJSON，经度在 [-180,180]（1e-12 浮点容差内钳到 ±180，
             实质越界明确报错），纬度在 [-90,90]（钳制）；源对象不被修改。
   缺失 GTAMAP_EQUAL_EARTH 时抛出明确错误；本模块不包含任何内部近似公式回退。
   unprojectGeometry 默认 snapPoleMeters=0（不吸附）；仅 tile 派生反解
             按 z 显式传入量化容差。

   处理顺序（每个多边形）：
     1) 归一化：丢弃非有限点、纬度钳到 ±90、经度按输入合同处理、强制闭合，
        并保留每个有效源顶点（不简化）；
     2) 判定：真实跨缝（非极盖）边 -> 地理坐标条带裁剪；极盖闭合边 -> 不解包直接投影；
        其余（含已按日界线切分的普通环）-> 不重复拆分，直接投影；
     3) 跨缝：在 unwrapped 地理坐标中用 polygon-clipping 按所有相交的 360° 经度条带
        （带世界纬界 [-90,90]）裁剪，洞与外环同一基准；每片平移 -360k 回 [-180,180]；
     4) 长段自适应加密（极盖闭合边不加密，避免直线极线爆炸）；
     5) 调用 GTAMAP_EQUAL_EARTH.forward 逐点投影。跨缝裁剪必须在地理坐标进行，
        不能投影后水平平移。

   极盖闭合边（两端 |lat| >= poleLatThreshold 且 |Δlon| > 180，例如 ATA 主环的
   (180,-90) ↔ (-180,-90)）不是跨缝跳跃，必须保留；它投影为真实地图边界上的极线。
   ========================================================================== */
(function (root, factory) {
  'use strict';
  if (typeof define === 'function' && define.amd) {
    define([], factory);
  } else if (typeof module === 'object' && module && typeof module.exports === 'object') {
    module.exports = factory();
  } else {
    root.GTAMAP_EQUAL_EARTH_GEOMETRY = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis :
  (typeof self !== 'undefined' ? self : this), function () {
  'use strict';

  var VERSION = '0.1.0';

  var DEFAULTS = {
    densify: true,              /* 长段自适应加密 */
    maxSegmentMeters: 200000,   /* 超过该投影长度则细分 */
    clip: true,                 /* 真实跨缝时是否做地理条带裁剪 */
    crossSeamThreshold: 180,    /* |Δlon| 超过该值视为跨缝 */
    poleLatThreshold: 89.999,   /* 两端都 >= 该纬度时视为极盖闭合边 */
    /* 仅 tile 派生反解显式按 z 传入量化容差（半格米数）。
       一般 unprojectGeometry 默认 0：不把原件近极细节钳到 ±90。 */
    snapPoleMeters: 0
  };

  var _formula = null;
  var _formulaPinned = false;

  function globalObj() {
    /* UMD 工厂内 this 不可靠，优先 globalThis。 */
    if (typeof globalThis !== 'undefined') return globalThis;
    if (typeof self !== 'undefined') return self;
    if (typeof window !== 'undefined') return window;
    return null;
  }

  function assertFormula(f) {
    if (!f || typeof f.forward !== 'function' || typeof f.inverse !== 'function') {
      throw new Error(
        'GTAMAP_EQUAL_EARTH_GEOMETRY: 需要共享公式模块 GTAMAP_EQUAL_EARTH ' +
        '(请先加载 assets/js/equal-earth.js，期望 window.GTAMAP_EQUAL_EARTH.forward/inverse)'
      );
    }
    return f;
  }

  function getFormula() {
    if (_formulaPinned && _formula) return _formula;
    var g = globalObj();
    var f = g && g.GTAMAP_EQUAL_EARTH;
    if (!f) {
      throw new Error(
        'GTAMAP_EQUAL_EARTH_GEOMETRY: 缺少 GTAMAP_EQUAL_EARTH；' +
        '本模块只调用精确的 EPSG:8857 公式，不做内部回退。'
      );
    }
    return assertFormula(f);
  }

  /* 测试/集成注入点：显式指定公式模块（不是备用近似公式）。 */
  function setFormula(f) {
    assertFormula(f);
    _formula = f;
    _formulaPinned = true;
    return f;
  }

  function normalizeOptions(options) {
    var o = {};
    var k;
    for (k in DEFAULTS) if (Object.prototype.hasOwnProperty.call(DEFAULTS, k)) o[k] = DEFAULTS[k];
    if (options) {
      for (k in options) if (Object.prototype.hasOwnProperty.call(options, k)) o[k] = options[k];
    }
    return o;
  }

  /* ------------------------------------------------------------------
     深拷贝（GeoJSON 值为 JSON 安全）；不修改源对象
     ------------------------------------------------------------------ */
  function deepClone(v) {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) {
      var a = new Array(v.length);
      for (var i = 0; i < v.length; i++) a[i] = deepClone(v[i]);
      return a;
    }
    var o = {};
    for (var k in v) if (Object.prototype.hasOwnProperty.call(v, k)) o[k] = deepClone(v[k]);
    return o;
  }

  function isPosition(p) {
    return Array.isArray(p) && p.length >= 2 &&
      typeof p[0] === 'number' && isFinite(p[0]) &&
      typeof p[1] === 'number' && isFinite(p[1]);
  }

  /* 输入合同：标准 GeoJSON 经度在 [-180,180]。
     - |lon| <= 180 + 1e-12：浮点误差，钳到 ±180（保留 ±180 极线）；
     - |lon| > 180 + 1e-12：实质越界，明确报错，不静默钳成 180。 */
  var LON_TOLERANCE = 1e-12;

  function normalizeLon(lon) {
    if (lon > 180 + LON_TOLERANCE || lon < -180 - LON_TOLERANCE) {
      throw new Error(
        'GTAMAP_EQUAL_EARTH_GEOMETRY: 经度超出标准 GeoJSON 范围 [-180,180]：' + lon +
        '（实质越界不做静默钳制）'
      );
    }
    if (lon > 180) return 180;
    if (lon < -180) return -180;
    return lon;
  }

  /* 归一化环：丢弃非有限点、纬度钳到 ±90、经度钳到 [-180,180]、强制闭合。
     不简化、不丢弃有效源顶点。 */
  function normalizeRing(ring, o) {
    var pts = [];
    for (var i = 0; i < ring.length; i++) {
      var p = ring[i];
      if (!Array.isArray(p) || p.length < 2) continue;
      var lon = Number(p[0]);
      var lat = Number(p[1]);
      if (!isFinite(lon) || !isFinite(lat)) continue;
      if (lat > 90) lat = 90; else if (lat < -90) lat = -90;
      pts.push([normalizeLon(lon), lat]);
    }
    if (pts.length >= 2) {
      var first = pts[0];
      var last = pts[pts.length - 1];
      if (first[0] !== last[0] || first[1] !== last[1]) pts.push([first[0], first[1]]);
    }
    return pts;
  }

  /* ------------------------------------------------------------------
     环：解包
     ------------------------------------------------------------------ */
  function unwrapRing(ring, o) {
    var pts = normalizeRing(ring, o);
    var n = pts.length;
    if (n < 2) return { points: pts, didUnwrap: false, hasPolarEdge: false };

    var threshold = Number(o.crossSeamThreshold) || 180;
    var poleThreshold = Number(o.poleLatThreshold) || 89.999;
    var offset = 0;
    var didUnwrap = false;
    var hasPolarEdge = false;
    var out = [pts[0].slice()];

    for (var i = 1; i < n; i++) {
      var prev = pts[i - 1];
      var cur = pts[i];
      var dLon = cur[0] - prev[0];
      var poleEdge = Math.abs(prev[1]) >= poleThreshold &&
                     Math.abs(cur[1]) >= poleThreshold &&
                     Math.abs(dLon) > threshold;
      if (poleEdge) {
        /* 极盖闭合边：不是跨缝跳跃，保持原样（不改变 offset）。 */
        hasPolarEdge = true;
      } else if (Math.abs(dLon) > threshold) {
        if (dLon > threshold) offset -= 360;
        else offset += 360;
        didUnwrap = true;
      }
      out.push([cur[0] + offset, cur[1]]);
    }
    return { points: out, didUnwrap: didUnwrap, hasPolarEdge: hasPolarEdge };
  }

  /* ------------------------------------------------------------------
     环：长段自适应加密（在 lon/lat 空间线性插值，投影在后续统一进行）
     ------------------------------------------------------------------ */
  function densifyRing(points, formula, o) {
    if (!points || !points.length) return points || [];
    if (!o.densify) return points;
    var maxSeg = Number(o.maxSegmentMeters);
    if (!(maxSeg > 0)) return points;
    var poleThreshold = Number(o.poleLatThreshold) || 89.999;

    var out = [points[0]];
    for (var i = 1; i < points.length; i++) {
      var a = points[i - 1];
      var b = points[i];
      if (a[0] === b[0] && a[1] === b[1]) continue;

      /* 极盖闭合边是直线地图边界，不加密。 */
      var poleEdge = Math.abs(a[1]) >= poleThreshold && Math.abs(b[1]) >= poleThreshold;
      if (poleEdge) { out.push(b); continue; }

      var pa = formula.forward(a);
      var pb = formula.forward(b);
      var dx = pb[0] - pa[0];
      var dy = pb[1] - pa[1];
      var dist = Math.sqrt(dx * dx + dy * dy);
      if (dist > maxSeg && dist > 0) {
        var parts = Math.ceil(dist / maxSeg);
        for (var k = 1; k < parts; k++) {
          var t = k / parts;
          out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        }
      }
      out.push(b);
    }
    return out;
  }

  /* 内部名称必须与导出的 projectRing(ring, options) 区分，避免函数提升覆盖。 */
  function forwardRing(points, formula) {
    var out = new Array(points.length);
    for (var i = 0; i < points.length; i++) out[i] = formula.forward(points[i]);
    return out;
  }

  /* ------------------------------------------------------------------
     地理坐标（unwrapped）中的跨缝条带裁剪
     ------------------------------------------------------------------ */
  function lonCenter(points) {
    var lo = Infinity, hi = -Infinity;
    for (var i = 0; i < points.length; i++) {
      var x = points[i][0];
      if (x < lo) lo = x;
      if (x > hi) hi = x;
    }
    return lo > hi ? 0 : (lo + hi) / 2;
  }

  /* 同一个多边形的所有环共用同一 unwrapped 基准：孔按外环中心对齐到最近的 360° 分支。 */
  function unwrapPolygonRings(rings, o) {
    var out = [];
    var anyUnwrap = false;
    var anyPolar = false;
    var outerCenter = 0;
    for (var i = 0; i < rings.length; i++) {
      var raw = rings[i];
      if (!Array.isArray(raw) || raw.length < 2) { out.push([]); continue; }
      var unw = unwrapRing(raw, o);
      anyUnwrap = anyUnwrap || unw.didUnwrap;
      anyPolar = anyPolar || unw.hasPolarEdge;
      if (i === 0) {
        outerCenter = lonCenter(unw.points);
        out.push(unw.points);
      } else {
        var pts = unw.points;
        var c = lonCenter(pts);
        var k = Math.round((outerCenter - c) / 360);
        if (k !== 0) {
          for (var j = 0; j < pts.length; j++) pts[j][0] += 360 * k;
        }
        out.push(pts);
      }
    }
    return { rings: out, didUnwrap: anyUnwrap, hasPolarEdge: anyPolar };
  }

  /* 第 k 条 360° 经度条带：[360k-180, 360k+180] × [-90,90]。 */
  function stripRect(k) {
    var c = 360 * k;
    return [[c - 180, -90], [c + 180, -90], [c + 180, 90], [c - 180, 90], [c - 180, -90]];
  }

  function translateRing(ring, deltaLon) {
    var out = new Array(ring.length);
    for (var i = 0; i < ring.length; i++) out[i] = [ring[i][0] + deltaLon, ring[i][1]];
    return out;
  }

  function translatePolygon(poly, deltaLon) {
    var out = [];
    for (var i = 0; i < poly.length; i++) out.push(translateRing(poly[i], deltaLon));
    return out;
  }

  function requirePolygonClipping() {
    var g = globalObj();
    var pc = g && (g.polygonClipping || g.PolygonClip);
    if (!pc || typeof pc.intersection !== 'function') {
      throw new Error(
        'GTAMAP_EQUAL_EARTH_GEOMETRY: 跨缝多边形需要 polygon-clipping' +
        '（assets/vendor/polygon-clipping/polygon-clipping.umd.min.js）'
      );
    }
    return pc;
  }

  /* 在 unwrapped 地理坐标中按所有相交的 360° 条带裁剪；每片平移 -360k 回 [-180,180]。
     返回 MultiPolygon（lon/lat），洞与外环同一基准。 */
  function clipPolygonGeographic(rings, o) {
    var pc = requirePolygonClipping();
    var lo = Infinity, hi = -Infinity;
    var i, j;
    for (i = 0; i < rings.length; i++) {
      for (j = 0; j < rings[i].length; j++) {
        var x = rings[i][j][0];
        if (x < lo) lo = x;
        if (x > hi) hi = x;
      }
    }
    if (lo > hi) return [];
    var subject = [];
    for (i = 0; i < rings.length; i++) {
      if (rings[i].length >= 3) subject.push(rings[i]);
    }
    if (!subject.length) return [];

    var kMin = Math.floor((lo + 180) / 360);
    var kMax = Math.floor((hi + 180 - 1e-9) / 360);
    var result = [];
    for (var k = kMin; k <= kMax; k++) {
      var pieces = pc.intersection([subject], [stripRect(k)]);
      if (!pieces || !pieces.length) continue;
      for (var p = 0; p < pieces.length; p++) {
        result.push(translatePolygon(pieces[p], -360 * k));
      }
    }
    return result;
  }

  /* ------------------------------------------------------------------
     Polygon（外环 + 孔）-> MultiPolygon（每个元素是 [外环, 孔...]）
     ------------------------------------------------------------------ */
  function projectPolygon(rings, formula, o) {
    var analysis = unwrapPolygonRings(rings, o);

    /* 真实跨缝（且不含极盖闭合边）：在地理坐标按 360° 条带裁剪，每片平移回
       [-180,180] 后再加密/投影。 */
    if (analysis.didUnwrap && !analysis.hasPolarEdge && o.clip !== false) {
      var pieces = clipPolygonGeographic(analysis.rings, o);
      var clipped = [];
      for (var p = 0; p < pieces.length; p++) {
        var poly = [];
        for (var r = 0; r < pieces[p].length; r++) {
          var dense = densifyRing(pieces[p][r], formula, o);
          poly.push(forwardRing(dense, formula));
        }
        if (poly.length && poly[0].length >= 3) clipped.push(poly);
      }
      return clipped;
    }

    /* 直接投影：无跨缝，或含极盖闭合边（不解包、不拆分已切分的普通环）。 */
    var projected = [];
    for (var i = 0; i < rings.length; i++) {
      if (!Array.isArray(rings[i]) || rings[i].length < 2) { projected.push([]); continue; }
      var valid = normalizeRing(rings[i], o);
      var dense = densifyRing(valid, formula, o);
      projected.push(forwardRing(dense, formula));
    }
    var clean = [];
    for (i = 0; i < projected.length; i++) {
      if (projected[i].length >= 3) clean.push(projected[i]);
    }
    return clean.length ? [clean] : [];
  }

  /* ------------------------------------------------------------------
     坐标投影 / 反投影
     ------------------------------------------------------------------ */
  function projectCoord(p, formula) {
    if (!isPosition(p)) {
      return (p == null || (Array.isArray(p) && p.length === 0)) ? [] : [NaN, NaN];
    }
    var lon = normalizeLon(p[0]);
    var lat = p[1];
    if (lat > 90) lat = 90; else if (lat < -90) lat = -90;
    var xy = formula.forward([lon, lat]);
    return [xy[0], xy[1]];
  }

  function unprojectCoord(p, formula, o) {
    if (!isPosition(p)) {
      return (p == null || (Array.isArray(p) && p.length === 0)) ? [] : [NaN, NaN];
    }
    var x = p[0], y = p[1];
    if (!isFinite(x) || !isFinite(y)) return [NaN, NaN];
    /* 近界量化（preview 专用）：|y| 距极线在容差内则吸附到极线，单位是米。 */
    var snap = Number(o.snapPoleMeters) || 0;
    var maxAbsY = formula.MAX_Y_METRES;
    if (maxAbsY && snap > 0 && Math.abs(Math.abs(y) - maxAbsY) <= snap) {
      y = y >= 0 ? maxAbsY : -maxAbsY;
    }
    var ll = formula.inverse([x, y]);
    if (!ll && typeof formula.inverseUnbounded === 'function') {
      ll = formula.inverseUnbounded([x, y]);
    }
    if (!ll) return [NaN, NaN];
    var lon = ll[0], lat = ll[1];
    if (lon > 180) lon = 180; else if (lon < -180) lon = -180;
    if (lat > 90) lat = 90; else if (lat < -90) lat = -90;
    return [lon, lat];
  }

  function flattenCoords(coordinates, out) {
    if (!Array.isArray(coordinates)) return;
    if (coordinates.length >= 2 && typeof coordinates[0] === 'number') {
      out.push(coordinates[0], coordinates[1]);
      return;
    }
    for (var i = 0; i < coordinates.length; i++) flattenCoords(coordinates[i], out);
  }

  function bboxFromFlat(flat) {
    if (flat.length < 2) return null;
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var i = 0; i < flat.length; i += 2) {
      var x = flat[i], y = flat[i + 1];
      if (!isFinite(x) || !isFinite(y)) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (minX > maxX) return null;
    return [minX, minY, maxX, maxY];
  }

  /* 收集（已投影）几何的坐标；GeometryCollection 递归。 */
  function collectGeometryCoords(geom, flat) {
    if (!geom) return;
    if (geom.type === 'GeometryCollection') {
      var gs = geom.geometries || [];
      for (var i = 0; i < gs.length; i++) collectGeometryCoords(gs[i], flat);
      return;
    }
    flattenCoords(geom.coordinates, flat);
  }

  function copyGeometryBBox(src, geom) {
    var flat = [];
    collectGeometryCoords(geom, flat);
    var bb = bboxFromFlat(flat);
    if (bb) src.bbox = bb;
  }

  function copyListBBox(src, list, getGeom) {
    var flat = [];
    for (var i = 0; i < list.length; i++) collectGeometryCoords(getGeom(list[i]), flat);
    var bb = bboxFromFlat(flat);
    if (bb) src.bbox = bb;
  }

  /* ------------------------------------------------------------------
     主递归
     ------------------------------------------------------------------ */
  function projectGeometry(geometry, options) {
    if (!geometry) return null;
    var o = normalizeOptions(options);
    var formula = o.formula || getFormula();
    assertFormula(formula);
    var t = geometry.type;

    if (t === 'FeatureCollection') {
      var fc = { type: 'FeatureCollection' };
      if (Array.isArray(geometry.features)) {
        fc.features = geometry.features.map(function (f) { return projectGeometry(f, o); });
      }
      if (geometry.bbox && fc.features) {
        copyListBBox(fc, fc.features, function (f) { return f && f.geometry; });
      }
      return fc;
    }
    if (t === 'Feature') {
      var out = { type: 'Feature' };
      if (geometry.properties !== undefined) out.properties = deepClone(geometry.properties);
      if (geometry.id !== undefined) out.id = geometry.id;
      out.geometry = geometry.geometry ? projectGeometry(geometry.geometry, o) : null;
      if (geometry.bbox) copyGeometryBBox(out, out.geometry);
      return out;
    }
    if (t === 'GeometryCollection') {
      var gc = { type: 'GeometryCollection' };
      gc.geometries = Array.isArray(geometry.geometries)
        ? geometry.geometries.map(function (g) { return projectGeometry(g, o); })
        : [];
      if (geometry.bbox && gc.geometries) {
        copyListBBox(gc, gc.geometries, function (g) { return g; });
      }
      return gc;
    }

    var coords;
    switch (t) {
      case 'Point':
        coords = projectCoord(geometry.coordinates, formula);
        return { type: 'Point', coordinates: coords };
      case 'MultiPoint':
      case 'LineString':
        coords = (Array.isArray(geometry.coordinates) ? geometry.coordinates : [])
          .map(function (p) { return projectCoord(p, formula); });
        return { type: t, coordinates: coords };
      case 'MultiLineString':
        coords = (Array.isArray(geometry.coordinates) ? geometry.coordinates : [])
          .map(function (line) {
            return (Array.isArray(line) ? line : [])
              .map(function (p) { return projectCoord(p, formula); });
          });
        return { type: 'MultiLineString', coordinates: coords };
      case 'Polygon': {
        var polys = projectPolygon(
          Array.isArray(geometry.coordinates) ? geometry.coordinates : [], formula, o);
        var g = {};
        if (polys.length === 1) { g.type = 'Polygon'; g.coordinates = polys[0]; }
        else if (polys.length > 1) { g.type = 'MultiPolygon'; g.coordinates = polys; }
        else { g.type = 'Polygon'; g.coordinates = []; }
        if (geometry.bbox) copyGeometryBBox(g, g);
        return g;
      }
      case 'MultiPolygon': {
        var all = [];
        coords = Array.isArray(geometry.coordinates) ? geometry.coordinates : [];
        for (var i = 0; i < coords.length; i++) {
          var part = projectPolygon(coords[i], formula, o);
          for (var k = 0; k < part.length; k++) all.push(part[k]);
        }
        var gm = { type: 'MultiPolygon', coordinates: all };
        if (geometry.bbox) copyGeometryBBox(gm, gm);
        return gm;
      }
      default:
        /* 未知类型：原样浅拷贝，不伪造坐标。 */
        var shallow = {};
        for (var key in geometry) {
          if (Object.prototype.hasOwnProperty.call(geometry, key)) shallow[key] = geometry[key];
        }
        return shallow;
    }
  }

  function unprojectGeometry(geometry, options) {
    if (!geometry) return null;
    var o = normalizeOptions(options);
    var formula = o.formula || getFormula();
    assertFormula(formula);
    var t = geometry.type;

    if (t === 'FeatureCollection') {
      var fc = { type: 'FeatureCollection' };
      fc.features = Array.isArray(geometry.features)
        ? geometry.features.map(function (f) { return unprojectGeometry(f, o); })
        : [];
      return fc;
    }
    if (t === 'Feature') {
      var out = { type: 'Feature' };
      if (geometry.properties !== undefined) out.properties = deepClone(geometry.properties);
      if (geometry.id !== undefined) out.id = geometry.id;
      out.geometry = geometry.geometry ? unprojectGeometry(geometry.geometry, o) : null;
      return out;
    }
    if (t === 'GeometryCollection') {
      return {
        type: 'GeometryCollection',
        geometries: Array.isArray(geometry.geometries)
          ? geometry.geometries.map(function (g) { return unprojectGeometry(g, o); })
          : []
      };
    }

    var coords;
    switch (t) {
      case 'Point':
        return { type: 'Point', coordinates: unprojectCoord(geometry.coordinates, formula, o) };
      case 'MultiPoint':
      case 'LineString':
        coords = (Array.isArray(geometry.coordinates) ? geometry.coordinates : [])
          .map(function (p) { return unprojectCoord(p, formula, o); });
        return { type: t, coordinates: coords };
      case 'MultiLineString':
        coords = (Array.isArray(geometry.coordinates) ? geometry.coordinates : [])
          .map(function (line) {
            return (Array.isArray(line) ? line : [])
              .map(function (p) { return unprojectCoord(p, formula, o); });
          });
        return { type: 'MultiLineString', coordinates: coords };
      case 'Polygon':
        return {
          type: 'Polygon',
          coordinates: (Array.isArray(geometry.coordinates) ? geometry.coordinates : [])
            .map(function (ring) {
              return (Array.isArray(ring) ? ring : [])
                .map(function (p) { return unprojectCoord(p, formula, o); });
            })
        };
      case 'MultiPolygon':
        return {
          type: 'MultiPolygon',
          coordinates: (Array.isArray(geometry.coordinates) ? geometry.coordinates : [])
            .map(function (poly) {
              return (Array.isArray(poly) ? poly : [])
                .map(function (ring) {
                  return (Array.isArray(ring) ? ring : [])
                    .map(function (p) { return unprojectCoord(p, formula, o); });
                });
            })
        };
      default:
        var shallow = {};
        for (var key in geometry) {
          if (Object.prototype.hasOwnProperty.call(geometry, key)) shallow[key] = geometry[key];
        }
        return shallow;
    }
  }

  /* ------------------------------------------------------------------
     便捷封装
     ------------------------------------------------------------------ */
  function projectFeature(feature, options) { return projectGeometry(feature, options); }
  function unprojectFeature(feature, options) { return unprojectGeometry(feature, options); }
  function projectFeatureCollection(fc, options) { return projectGeometry(fc, options); }
  function unprojectFeatureCollection(fc, options) { return unprojectGeometry(fc, options); }

  /* 调试/测试用：投影单个环（不解包裁剪，仅解包 + 加密 + forward）。 */
  function projectRing(ring, options) {
    var o = normalizeOptions(options);
    var formula = o.formula || getFormula();
    assertFormula(formula);
    if (!Array.isArray(ring)) return [];
    var unw = unwrapRing(ring, o);
    var dense = densifyRing(unw.points, formula, o);
    return forwardRing(dense, formula);
  }

  var api = {
    version: VERSION,
    VERSION: VERSION,
    formula: null,
    EXTENT: null,
    GRID_EXTENT: null,
    projectGeometry: projectGeometry,
    unprojectGeometry: unprojectGeometry,
    projectFeature: projectFeature,
    unprojectFeature: unprojectFeature,
    projectFeatureCollection: projectFeatureCollection,
    unprojectFeatureCollection: unprojectFeatureCollection,
    projectRing: projectRing,
    getFormula: getFormula,
    setFormula: setFormula,
    DEFAULTS: Object.freeze(deepClone(DEFAULTS))
  };

  /* 若加载期全局已存在，则暴露其只读常量；否则在首次调用时再取。 */
  try {
    var f0 = globalObj() && globalObj().GTAMAP_EQUAL_EARTH;
    if (f0) {
      api.formula = f0;
      api.EXTENT = f0.EXTENT || null;
      api.GRID_EXTENT = f0.GRID_EXTENT || null;
    }
  } catch (e) { /* 忽略：延迟到调用期报错 */ }

  return Object.freeze(api);
}));
