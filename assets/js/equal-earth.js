/* ==========================================================================
   GTAmap — Equal Earth 投影核心 / Equal Earth projection core
   --------------------------------------------------------------------------
   EPSG:8857 "WGS 84 / Equal Earth Greenwich"，投影方法 EPSG:1078 "Equal Earth"。
   无依赖、无构建、无网络；浏览器全局 window.GTAMAP_EQUAL_EARTH 与 CommonJS
   （module.exports）同一份 UMD 实现。

   公式与 PROJ 9.x 的 src/projections/eqearth.cpp 对齐：
     - WGS 84 椭球：先由大地纬度 sin(phi) 计算 authalic q（Snyder 3-11/3-12），
       再取 sin(beta) = q / qp，其中 qp = q(90°)；
     - Equal Earth 多项式 A1..A4 与 M = sqrt(3)/2；
     - authalic 半径 R = a * sqrt(qp / 2)。
   与 PROJ 唯一的有意差异：forward 不对经度做 ±180° 包裹（PROJ 的 proj_trans
   会先 adjlon 到 [-180,180]），因此 inverseUnbounded 才能把越界经度返回给
   OpenLayers transform；|lon| <= 180 时与 PROJ 逐点一致。

   Contract:
     CRS                     'EPSG:8857'
     EXTENT                  [xmin, ymin, xmax, ymax] 实际投影矩形（米）
     GRID_EXTENT             [-H, -H, H, H]，H = 20037508.342789244（方形网格）
     UNITS                   'metre'
     forward([lon, lat])           -> [x, y]（米）
     inverse([x, y])               -> [lon, lat] | null（超世界域）
     inverseUnbounded([x, y])      -> [lon, lat] | null（仅纬度域外为 null）
     worldOutline(stepDegrees)     -> 闭合米制环 [[x, y], ...]
     projectBounds([w, s, e, n])    -> 保守投影范围 [xmin, ymin, xmax, ymax]
     geographicBounds([xmin, ymin, xmax, ymax]) -> 保守经纬范围 [w, s, e, n]

   极点为线：南北极各映射为一条水平线段，线段半宽 POLE_HALF_WIDTH；
   EPSG:8857 的经度起点固定为 Greenwich（lon_0 = 0）。
   ========================================================================== */
(function (root, factory) {
  'use strict';
  if (typeof define === 'function' && define.amd) {
    define([], factory);
  } else if (typeof module === 'object' && module && typeof module.exports === 'object') {
    module.exports = factory();
  } else {
    root.GTAMAP_EQUAL_EARTH = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis :
  (typeof self !== 'undefined' ? self : this), function () {
  'use strict';

  var VERSION = '0.1.0';

  var CRS = 'EPSG:8857';
  var METHOD = 'Equal Earth';
  var METHOD_CRS = 'EPSG:1078';
  var BASE_CRS = 'EPSG:4326';
  var CRS_NAME = 'WGS 84 / Equal Earth Greenwich';
  var UNITS = 'metre';

  var DEG = Math.PI / 180;
  var RAD = 180 / Math.PI;

  /* ------------------------------------------------------------------
     WGS 84 椭球与 authalic 纬度
     ------------------------------------------------------------------ */
  var SEMI_MAJOR = 6378137.0;
  var INV_FLATTENING = 298.257223563;
  var FLATTENING = 1 / INV_FLATTENING;
  var ECC2 = 2 * FLATTENING - FLATTENING * FLATTENING;
  var ECC = Math.sqrt(ECC2);
  var ONE_ES = 1 - ECC2;
  var THIRD_FLATTENING = FLATTENING / (2 - FLATTENING);

  /* atanh(x) = 0.5 * ln((1+x)/(1-x))，避免依赖 ES2015 Math.atanh。 */
  function atanh(x) {
    return 0.5 * Math.log((1 + x) / (1 - x));
  }

  /* 严格坐标转数值：只接受有限 number 或非空数字字符串；
     null / undefined / '' / 布尔 / 对象一律 NaN（避免 Number(null)→0 伪坐标）。 */
  function toCoord(v) {
    if (typeof v === 'number') return isFinite(v) ? v : NaN;
    if (typeof v === 'string') {
      if (v.trim() === '') return NaN;
      var n = Number(v);
      return isFinite(n) ? n : NaN;
    }
    return NaN;
  }

  /* Snyder (3-11)/(3-12)：q(sin_phi)。e = 0 时退化为 2*sin_phi。 */
  function authalicQ(sinPhi) {
    var eSin = ECC * sinPhi;
    var oneMinus = 1 - eSin * eSin;
    if (oneMinus === 0) return Infinity;
    return ONE_ES * (sinPhi / oneMinus + atanh(eSin) / ECC);
  }

  /* qp = q(90°)，RQDA = R / a = sqrt(qp / 2)。 */
  var QP = authalicQ(1);
  var RQDA = Math.sqrt(QP / 2);
  var AUTHALIC_RADIUS = SEMI_MAJOR * RQDA;

  /* ------------------------------------------------------------------
     Equal Earth 多项式（PROJ eqearth.cpp）
     ------------------------------------------------------------------ */
  var A1 = 1.340264;
  var A2 = -0.081106;
  var A3 = 0.000893;
  var A4 = 0.003796;
  var M = Math.sqrt(3) / 2;

  /* x 分母多项式（也是 y(psi) 的导数） */
  function polyX(psi) {
    var p2 = psi * psi;
    var p6 = p2 * p2 * p2;
    return A1 + 3 * A2 * p2 + p6 * (7 * A3 + 9 * A4 * p2);
  }

  /* y 多项式 */
  function polyY(psi) {
    var p2 = psi * psi;
    var p6 = p2 * p2 * p2;
    return A1 + A2 * p2 + p6 * (A3 + A4 * p2);
  }

  /* 极点：sin(beta)=1 -> psi = asin(M) = pi/3。极线为水平线段。 */
  var POLE_PSI = Math.asin(M);
  var MAX_Y = POLE_PSI * polyY(POLE_PSI);       /* 归一化（R=1）最大 |y| */
  var MAX_Y_METRES = MAX_Y * AUTHALIC_RADIUS;
  var EQUATOR_FACTOR = 1 / (M * A1);            /* x = lon * EQUATOR_FACTOR * R（赤道） */
  var EQUATOR_HALF_WIDTH = Math.PI * EQUATOR_FACTOR * AUTHALIC_RADIUS;
  var POLE_HALF_WIDTH = Math.PI * (Math.cos(POLE_PSI) / (M * polyX(POLE_PSI))) * AUTHALIC_RADIUS;

  var GRID_HALF = 20037508.342789244;           /* Web Mercator 半宽，用作方形网格 */

  var EXTENT = Object.freeze([
    -EQUATOR_HALF_WIDTH, -MAX_Y_METRES, EQUATOR_HALF_WIDTH, MAX_Y_METRES
  ]);
  var GRID_EXTENT = Object.freeze([
    -GRID_HALF, -GRID_HALF, GRID_HALF, GRID_HALF
  ]);

  /* 世界域判定容差（米）。足够小，不影响 1e-3 米级域外用例。 */
  var DOMAIN_TOL = 1e-6;

  /* ------------------------------------------------------------------
     纬度 <-> psi
     ------------------------------------------------------------------ */
  function psiFromLatitude(latRad) {
    var sinPhi = Math.sin(latRad);
    var sinBeta;
    if (ECC2 > 0) {
      sinBeta = authalicQ(sinPhi) / QP;
      if (sinBeta > 1) sinBeta = 1;
      else if (sinBeta < -1) sinBeta = -1;
    } else {
      sinBeta = sinPhi;
    }
    return Math.asin(M * sinBeta);
  }

  /* 由 psi 反算大地纬度：先 asin(sin(psi)/M) 得 authalic 纬度，再牛顿迭代
     解 q(sin_phi) = qp * sin(beta)。对 WGS 84（n≈0.00168）为全精度。 */
  function latitudeFromPsi(psi) {
    var sinBeta = Math.sin(psi) / M;
    if (sinBeta > 1) sinBeta = 1;
    else if (sinBeta < -1) sinBeta = -1;
    var beta = Math.asin(sinBeta);
    if (ECC2 === 0) return beta;

    var target = QP * Math.sin(beta);
    var s = sinBeta; /* 初值：authalic 纬度正弦 */
    if (s > 1) s = 1; else if (s < -1) s = -1;
    for (var i = 0; i < 16; i++) {
      var oneMinus = 1 - ECC2 * s * s;
      var dq = ONE_ES * ((1 + ECC2 * s * s) / (oneMinus * oneMinus) + 1 / oneMinus);
      var ds = (authalicQ(s) - target) / dq;
      s -= ds;
      if (s > 1) s = 1; else if (s < -1) s = -1;
      if (Math.abs(ds) < 1e-15) break;
    }
    return Math.asin(s);
  }

  /* 由归一化 y（y/R）牛顿反解 psi；PROJ 使用同一 y = psi*polyY(psi) 与
     导数 polyX(psi)，迭代上限 12、容差 1e-11。 */
  function psiFromYNorm(yNorm) {
    var yc = yNorm;
    for (var i = 0; i < 16; i++) {
      var f = yc * polyY(yc) - yNorm;
      var fp = polyX(yc);
      var delta = f / fp;
      yc -= delta;
      if (Math.abs(delta) < 1e-15) break;
    }
    return yc;
  }

  function latitudeFromY(yMetres) {
    /* 端点用显式容差保证全世界 y 边界精确落在 ±90°（不被浮点吞掉）。 */
    if (yMetres >= MAX_Y_METRES - DOMAIN_TOL) return Math.PI / 2;
    if (yMetres <= -MAX_Y_METRES + DOMAIN_TOL) return -Math.PI / 2;
    return latitudeFromPsi(psiFromYNorm(yMetres / AUTHALIC_RADIUS));
  }

  /* 经度比例因子：x = lon(rad) * xFactor(lat) */
  function xFactor(latDeg) {
    var psi = psiFromLatitude(latDeg * DEG);
    return Math.cos(psi) / (M * polyX(psi)) * AUTHALIC_RADIUS;
  }

  /* ------------------------------------------------------------------
     正解 / 反解
     ------------------------------------------------------------------ */
  function forward(lonLat) {
    if (!lonLat) return null;
    var lon = toCoord(lonLat[0]);
    var lat = toCoord(lonLat[1]);
    /* 严格拒绝空坐标、非有限值与 |lat| > 90°（纬度没有世界外定义）。 */
    if (!isFinite(lon) || !isFinite(lat) || Math.abs(lat) > 90) return null;
    var lam = lon * DEG;
    var psi = psiFromLatitude(lat * DEG);
    var x = lam * Math.cos(psi) / (M * polyX(psi)) * AUTHALIC_RADIUS;
    var y = psi * polyY(psi) * AUTHALIC_RADIUS;
    return [x, y];
  }

  function inverseCore(x, y, unbounded) {
    var xn = toCoord(x);
    var yn = toCoord(y);
    if (!isFinite(xn) || !isFinite(yn)) return null;

    if (yn > MAX_Y_METRES + DOMAIN_TOL || yn < -MAX_Y_METRES - DOMAIN_TOL) return null;
    var yNorm = yn / AUTHALIC_RADIUS;
    var atPole = false;
    if (yn >= MAX_Y_METRES - DOMAIN_TOL) { yNorm = MAX_Y; atPole = true; }
    else if (yn <= -MAX_Y_METRES + DOMAIN_TOL) { yNorm = -MAX_Y; atPole = true; }

    /* 在极点精确取 psi = ±pi/3，避免 y 反解在极点附近的开方放大。 */
    var psi = atPole ? (yNorm > 0 ? POLE_PSI : -POLE_PSI) : psiFromYNorm(yNorm);
    var cosPsi = Math.cos(psi);
    var xNorm = xn / AUTHALIC_RADIUS;
    var lam = M * xNorm * polyX(psi) / cosPsi;

    if (!unbounded) {
      /* 该纬度处经线 ±180° 对应的最大 |x|；超出即超世界域。 */
      var xMax = Math.PI * cosPsi / (M * polyX(psi)) * AUTHALIC_RADIUS;
      if (Math.abs(xn) > xMax + DOMAIN_TOL) return null;
      if (lam > Math.PI) lam = Math.PI;
      else if (lam < -Math.PI) lam = -Math.PI;
    }

    var lat = atPole ? (yNorm > 0 ? Math.PI / 2 : -Math.PI / 2) : latitudeFromPsi(psi);
    return [lam * RAD, lat * RAD];
  }

  function inverse(xy) {
    if (!xy) return null;
    return inverseCore(xy[0], xy[1], false);
  }

  function inverseUnbounded(xy) {
    if (!xy) return null;
    return inverseCore(xy[0], xy[1], true);
  }

  /* ------------------------------------------------------------------
     世界轮廓（闭合米制环）
     顺序：北极线（-180→180）→ 东缘（90→-90）→ 南极线（180→-180）→
     西缘（-90→90）→ 回到起点。极点映射为水平线段，因此上/下缘是直线。
     ------------------------------------------------------------------ */
  function sampleRange(from, to, step) {
    var out = [];
    var v;
    if (step <= 0 || !isFinite(step)) step = 1;
    if (from <= to) {
      for (v = from; v < to; v += step) out.push(v);
    } else {
      for (v = from; v > to; v -= step) out.push(v);
    }
    out.push(to);
    return out;
  }

  function worldOutline(stepDegrees) {
    var step = stepDegrees === undefined || stepDegrees === null ? 1 : Number(stepDegrees);
    if (!isFinite(step) || step <= 0) step = 1;

    var ring = [];
    var lons = sampleRange(-180, 180, step);
    var lats = sampleRange(90, -90, step);
    var i, n, pt;

    for (i = 0, n = lons.length; i < n; i++) {       /* 北极线 */
      pt = forward([lons[i], 90]);
      ring.push(pt);
    }
    for (i = 0, n = lats.length; i < n; i++) {       /* 东缘 meridian 180 */
      pt = forward([180, lats[i]]);
      ring.push(pt);
    }
    for (i = lons.length - 1; i >= 0; i--) {         /* 南极线 */
      pt = forward([lons[i], -90]);
      ring.push(pt);
    }
    for (i = lats.length - 1; i >= 0; i--) {         /* 西缘 meridian -180 */
      pt = forward([-180, lats[i]]);
      ring.push(pt);
    }

    /* 去掉相邻重复点（角点会被相邻两边各采样一次），并确保闭合。 */
    var clean = [];
    for (i = 0, n = ring.length; i < n; i++) {
      pt = ring[i];
      var prev = clean[clean.length - 1];
      if (!prev || prev[0] !== pt[0] || prev[1] !== pt[1]) clean.push(pt);
    }
    if (clean.length < 2) return clean;
    var first = clean[0];
    var last = clean[clean.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) clean.push([first[0], first[1]]);
    return clean;
  }

  /* ------------------------------------------------------------------
     保守范围
     ------------------------------------------------------------------ */
  /* 输入为弧度；跨越 180° 时拆成 [w,pi] 与 [-pi,e] 两段。 */
  function lonIntervals(wRad, eRad) {
    if (wRad <= eRad) return [[wRad, eRad]];
    return [[wRad, Math.PI], [-Math.PI, eRad]];
  }

  /* 投影范围：y 只依赖纬度；x = lon * xFactor(lat)，xFactor 在赤道最大、
     随 |lat| 增大而减小。对 lon 区间与纬度区间取并集，得到包含实际投影的
     保守（此处为精确包络）矩形。 */
  function projectBounds(bounds) {
    if (!bounds || bounds.length < 4) return null;
    var w = toCoord(bounds[0]);
    var s = toCoord(bounds[1]);
    var e = toCoord(bounds[2]);
    var n = toCoord(bounds[3]);
    if (!isFinite(w) || !isFinite(s) || !isFinite(e) || !isFinite(n)) return null;
    if (s > n) { var t = s; s = n; n = t; }

    var latLo = Math.max(-90, Math.min(90, s));
    var latHi = Math.max(-90, Math.min(90, n));
    var psiLo = psiFromLatitude(latLo * DEG);
    var psiHi = psiFromLatitude(latHi * DEG);
    var yLo = psiLo * polyY(psiLo) * AUTHALIC_RADIUS;
    var yHi = psiHi * polyY(psiHi) * AUTHALIC_RADIUS;

    var fLo = xFactor(latLo);
    var fHi = xFactor(latHi);
    var fMin = Math.min(fLo, fHi);
    var fMax = Math.max(fLo, fHi);
    if (latLo <= 0 && latHi >= 0) fMax = xFactor(0);   /* 赤道在区间内 */

    var intervals = lonIntervals(w * DEG, e * DEG);
    var xMin = Infinity;
    var xMax = -Infinity;
    for (var k = 0; k < intervals.length; k++) {
      var lo = intervals[k][0];
      var hi = intervals[k][1];
      var a;
      var b;
      if (lo <= 0 && hi >= 0) {
        a = lo * fMax;
        b = hi * fMax;
      } else if (lo >= 0) {
        a = lo * fMin;
        b = hi * fMax;
      } else {
        a = lo * fMax;
        b = hi * fMin;
      }
      if (a < xMin) xMin = a;
      if (b > xMax) xMax = b;
    }
    return [xMin, yLo, xMax, yHi];
  }

  /* 经纬范围：y 单调映射纬度；x 与 lon 线性。对投影矩形内任意点，
     |lon| = |x| / xFactor(lat)。与纬度区间求交后按象限定保守包络，
     并把经度 clamp 到 [-180,180]；完全在世界域外返回 null。 */
  function geographicBounds(bounds) {
    if (!bounds || bounds.length < 4) return null;
    var xMin = toCoord(bounds[0]);
    var yMin = toCoord(bounds[1]);
    var xMax = toCoord(bounds[2]);
    var yMax = toCoord(bounds[3]);
    if (!isFinite(xMin) || !isFinite(yMin) || !isFinite(xMax) || !isFinite(yMax)) return null;
    if (xMin > xMax) { var tx = xMin; xMin = xMax; xMax = tx; }
    if (yMin > yMax) { var ty = yMin; yMin = yMax; yMax = ty; }

    /* 纬度：与世界 y 域求交；无交则 null. */
    var yLo = Math.max(yMin, -MAX_Y_METRES);
    var yHi = Math.min(yMax, MAX_Y_METRES);
    if (yLo > yHi) return null;

    var latLo = latitudeFromY(yLo);
    var latHi = latitudeFromY(yHi);
    if (latLo > latHi) { var tl = latLo; latLo = latHi; latHi = tl; }

    /* latitudeFromY 返回弧度，xFactor 期望度，必须换算。 */
    var fLo = xFactor(latLo * RAD);
    var fHi = xFactor(latHi * RAD);
    var fMin = Math.min(fLo, fHi);
    var fMax = Math.max(fLo, fHi);
    if (latLo <= 0 && latHi >= 0) fMax = xFactor(0);

    /* 经度：先与世界在纬度区间内的最大 x 范围求交，无交则 null。 */
    var worldXMax = Math.PI * fMax;
    if (xMin > worldXMax || xMax < -worldXMax) return null;

    var lonMin;
    var lonMax;
    if (xMin >= 0) lonMin = xMin / fMax;
    else lonMin = Math.max(xMin / fMin, -Math.PI);
    if (xMax >= 0) lonMax = Math.min(xMax / fMin, Math.PI);
    else lonMax = xMax / fMax;

    if (lonMin < -Math.PI) lonMin = -Math.PI;
    if (lonMax > Math.PI) lonMax = Math.PI;
    if (lonMin > lonMax) return null;

    return [lonMin * RAD, latLo * RAD, lonMax * RAD, latHi * RAD];
  }

  /* ------------------------------------------------------------------ */
  return Object.freeze({
    version: VERSION,
    CRS: CRS,
    CRS_INFO: Object.freeze({
      code: CRS,
      name: CRS_NAME,
      method: METHOD,
      methodCode: METHOD_CRS,
      base: BASE_CRS,
      units: UNITS,
      longitudeOfOrigin: 0,
      polesAreLines: true
    }),
    METHOD: METHOD,
    METHOD_CRS: METHOD_CRS,
    BASE_CRS: BASE_CRS,
    UNITS: UNITS,

    ELLIPSOID: Object.freeze({
      name: 'WGS 84',
      semiMajorAxis: SEMI_MAJOR,
      inverseFlattening: INV_FLATTENING,
      flattening: FLATTENING,
      eccentricitySquared: ECC2,
      eccentricity: ECC,
      thirdFlattening: THIRD_FLATTENING
    }),

    AUTHALIC_RADIUS: AUTHALIC_RADIUS,
    QP: QP,
    MAX_Y: MAX_Y,
    MAX_Y_METRES: MAX_Y_METRES,
    EQUATOR_HALF_WIDTH: EQUATOR_HALF_WIDTH,
    POLE_HALF_WIDTH: POLE_HALF_WIDTH,
    EXTENT: EXTENT,
    GRID_EXTENT: GRID_EXTENT,

    forward: forward,
    inverse: inverse,
    inverseUnbounded: inverseUnbounded,
    worldOutline: worldOutline,
    projectBounds: projectBounds,
    geographicBounds: geographicBounds,

    /* 诊断/测试辅助（非合同字段） */
    _internals: Object.freeze({
      DEG: DEG,
      RAD: RAD,
      A1: A1, A2: A2, A3: A3, A4: A4, M: M,
      polyX: polyX,
      polyY: polyY,
      psiFromLatitude: psiFromLatitude,
      latitudeFromPsi: latitudeFromPsi,
      psiFromYNorm: psiFromYNorm,
      latitudeFromY: latitudeFromY,
      xFactor: xFactor,
      authalicQ: authalicQ
    })
  });
}));
