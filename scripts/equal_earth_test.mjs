#!/usr/bin/env node
/* ==========================================================================
   GTAmap — Equal Earth (EPSG:8857) 轻量回归测试 / lightweight regression test
   Run from the repository root with:  node scripts/equal_earth_test.mjs
   --------------------------------------------------------------------------
   便携、无网络、无绝对盘路径、无大 fixture：仅内联少量离线独立真值。
   防止已出现的具体回归，并覆盖真实几何管线：
     - 数学/单位换算回归（projectBounds、geographicBounds）
     - 严格坐标与两极/域外判定
     - 真·等积（离线 pyproj Geod 独立真值，不靠公式内部自证）
     - 跨缝含洞多边形经真实 equal-earth-geometry.js + polygon-clipping
       的实际米制输出、洞保留、两侧分片、源对象不变、极线保持
   依赖的真实模块：
     assets/js/equal-earth.js            (共享公式, UMD)
     assets/js/equal-earth-geometry.js   (几何投影管线, UMD)
     assets/vendor/polygon-clipping/polygon-clipping.umd.min.js (跨缝裁剪)
   ========================================================================== */
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const EE = require(path.resolve(here, '../assets/js/equal-earth.js'));

const EXT = EE.EXTENT;
const RAD = 180 / Math.PI;
let passed = 0;
const run = (name, fn) => { fn(); passed++; console.log(`ok ${passed} - ${name}`); };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (tol ${tol})`);
const near2 = (a, b, tol, msg) => { near(a[0], b[0], tol, msg + ' [x]'); near(a[1], b[1], tol, msg + ' [y]'); };
const areaOf = (pts) => {
  let a = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
};

/* 离线独立真值（pyproj Geod / WGS84，与脚本同源生成，非被测公式自证） */
const GEOD_RECT_TRUTH = [
  { r: [-10, -10, 10, 10], area: 4899329188055.0205 },
  { r: [10, 20, 30, 50], area: 6006807874037.0957 },
  { r: [-60, 5, -20, 25], area: 9472933540635.0762 },
  { r: [100, -45, 140, -10], area: 15093023038667.8535 }
];
const SEAM_OUTER_AREA = 3173116940865.8125;   // 外环 170..190(=-170) × 40..60
const SEAM_HOLE_AREA = 477850265786.4129;      // 洞 172..178 × 45..55
const SEAM_NET_AREA = SEAM_OUTER_AREA - SEAM_HOLE_AREA;

/* ---- 合同与固定真值（独立 PROJ 生成） ---------------------------------- */
run('CRS/UNITS/GRID_EXTENT 合同', () => {
  assert.equal(EE.CRS, 'EPSG:8857');
  assert.equal(EE.METHOD_CRS, 'EPSG:1078');
  assert.equal(EE.UNITS, 'metre');
  assert.deepEqual([...EE.GRID_EXTENT], [-20037508.342789244, -20037508.342789244, 20037508.342789244, 20037508.342789244]);
});

const TRUTH = [
  { ll: [180, 0], xy: [17243959.06221695, 0] },
  { ll: [-180, 0], xy: [-17243959.06221695, 0] },
  { ll: [0, 90], xy: [0, 8392927.598466456] },
  { ll: [0, -90], xy: [0, -8392927.598466456] },
  { ll: [45, 45], xy: [3698118.687248901, 5466867.760213717] },
  { ll: [180, 90], xy: [10216474.793457044, 8392927.598466456] }
];
run('forward == 独立 PROJ 固定真值', () => {
  for (const t of TRUTH) near2(EE.forward(t.ll), t.xy, 1e-6, `forward ${t.ll}`);
});
run('inverse == 独立 PROJ 固定真值往返', () => {
  for (const t of TRUTH) near2(EE.inverse(t.xy), t.ll, 1e-9, `inverse ${t.ll}`);
});

/* ---- 真·等积（离线 Geod 独立真值，不依赖公式内部） -------------------- */
const projectedRect = (w, s, e, n, step) => {
  const pts = [];
  for (let v = w; v < e; v += step) pts.push(EE.forward([v, s]));
  for (let v = s; v < n; v += step) pts.push(EE.forward([e, v]));
  for (let v = e; v > w; v -= step) pts.push(EE.forward([v, n]));
  for (let v = n; v > s; v -= step) pts.push(EE.forward([w, v]));
  return Math.abs(areaOf(pts));
};
run('等积：投影面积 = 离线 Geod 椭球面积', () => {
  for (const { r, area } of GEOD_RECT_TRUTH) {
    const proj = projectedRect(r[0], r[1], r[2], r[3], 0.25);
    near(proj / area, 1, 1e-5, `area ratio [${r}]`);
  }
});

/* ---- 两极 / 域外 / 严格坐标 ---------------------------------------------- */
run('极点为水平线，反解精确 ±90', () => {
  near(EE.forward([180, 90])[1], EXT[3], 1e-6, 'north y');
  near(EE.forward([180, 90])[0], EE.POLE_HALF_WIDTH, 1e-6, 'pole half width');
  near(EE.forward([-180, 90])[0], -EE.POLE_HALF_WIDTH, 1e-6, 'pole half width');
  assert.ok(EE.POLE_HALF_WIDTH < EE.EQUATOR_HALF_WIDTH, 'poles narrower');
  near(EE.inverse([0, EXT[3]])[1], 90, 1e-12, 'inverse north pole lat');
  near(EE.inverse([0, EXT[1]])[1], -90, 1e-12, 'inverse south pole lat');
});
run('inverse 超世界域 -> null', () => {
  assert.equal(EE.inverse([EXT[2] + 1, 0]), null, 'east');
  assert.equal(EE.inverse([EXT[0] - 1, 0]), null, 'west');
  assert.equal(EE.inverse([0, EXT[3] + 1]), null, 'north');
  assert.equal(EE.inverse([0, EXT[1] - 1]), null, 'south');
  assert.equal(EE.inverse([EE.POLE_HALF_WIDTH + 1, EXT[3]]), null, 'pole line');
  assert.ok(EE.inverse([EXT[2] - 1, 0]), 'inside east');
});
run('inverseUnbounded 越界经度、纬度域外 null', () => {
  const p = EE.inverseUnbounded([EE.GRID_EXTENT[2], 0]);
  assert.ok(p && p[0] > 180, `grid edge lon > 180: ${p && p[0]}`);
  assert.equal(EE.inverseUnbounded([0, EXT[3] + 1]), null, 'lat outside');
});
run('严格拒绝 |lat|>90 与 null/空串伪坐标', () => {
  assert.equal(EE.forward([0, 100]), null);
  assert.equal(EE.forward([0, -90.0001]), null);
  assert.equal(EE.forward([null, 0]), null);
  assert.equal(EE.forward(['', 0]), null);
  assert.equal(EE.forward([false, 0]), null);
  assert.equal(EE.forward([]), null);
  assert.equal(EE.forward(null), null);
  assert.equal(EE.inverse([null, 0]), null);
  assert.equal(EE.inverse(['', 0]), null);
  assert.ok(EE.forward([0, 90]) && EE.forward([0, -90]), 'poles allowed');
});

/* ---- 历史单位换算回归 --------------------------------------------------- */
const contains = (pb, lon, lat) => {
  const p = EE.forward([lon, lat]);
  assert.ok(p, 'point must project');
  assert.ok(p[0] >= pb[0] - 1e-6 && p[0] <= pb[2] + 1e-6, `x ${p[0]} in [${pb[0]},${pb[2]}] (${lon},${lat})`);
  assert.ok(p[1] >= pb[1] - 1e-6 && p[1] <= pb[3] + 1e-6, `y ${p[1]} in [${pb[1]},${pb[3]}] (${lon},${lat})`);
};
run('projectBounds 经度按弧度换算（单位回归）', () => {
  const pb = EE.projectBounds([10, 20, 30, 50]);
  assert.ok(pb[2] < 2e7, `east bound sane (unit bug 曾达 ~1.6e8): ${pb[2]}`);
  for (const [lo, la] of [[10, 20], [30, 20], [10, 50], [30, 50], [20, 35]]) contains(pb, lo, la);
});
run('geographicBounds 纬度→比例因子换算（单位回归）', () => {
  const gb = EE.geographicBounds([0, 0, 5e6, 5e6]);
  const corner = EE.inverseUnbounded([5e6, 5e6]);
  near(gb[2], 59.10435615738579, 1e-6, 'east max lon (单位 bug 曾误为 52.194)');
  near(gb[2], corner[0], 1e-9, 'east max lon == corner inverse');
  near(gb[3], corner[1], 1e-9, 'north max lat == corner inverse');
  assert.ok(gb[0] >= 0 && gb[2] <= 180, `east hemisphere ${gb}`);
  const west = EE.geographicBounds([-5e6, 0, 0, 5e6]);
  assert.ok(west[2] <= 0 && west[0] >= -180, `west hemisphere ${west}`);
});

/* ---- 跨缝保守范围无孔（纯公式） ---------------------------------------- */
run('跨缝 projectBounds/geographicBounds 无孔', () => {
  const seam = [170, -60, -170, 70];
  const pb = EE.projectBounds(seam);
  for (const lat of [-60, -30, 0, 30, 70]) {
    for (const lon of [170, 175, 179.9, 180, -180, -175, -170]) contains(pb, lon, lat);
  }
  const gb = EE.geographicBounds(pb);
  assert.ok(gb[0] <= -170 - 1e-9 && gb[2] >= 170 + 1e-9, `geographicBounds covers both seam wings: ${gb}`);
});

/* ---- worldOutline 闭合与包络 -------------------------------------------- */
run('worldOutline 闭合、达 EXTENT、逆解不越界', () => {
  const ring = EE.worldOutline(15);
  near2(ring[0], ring[ring.length - 1], 0, 'closed');
  const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
  near(Math.max(...xs), EXT[2], 1e-6, 'reaches east');
  near(Math.min(...xs), EXT[0], 1e-6, 'reaches west');
  near(Math.max(...ys), EXT[3], 1e-6, 'reaches north');
  near(Math.min(...ys), EXT[1], 1e-6, 'reaches south');
  for (const p of ring) assert.ok(EE.inverse(p) !== null, `outline point inside: ${p}`);
});

/* ---- 真实几何管线：跨缝 + 洞 + 极线（equal-earth-geometry + clipping） -- */
function loadGeometryPipeline() {
  const GEG = require(path.resolve(here, '../assets/js/equal-earth-geometry.js'));
  let pc = require(path.resolve(here, '../assets/vendor/polygon-clipping/polygon-clipping.umd.min.js'));
  if (pc && !pc.intersection && pc.default && pc.default.intersection) pc = pc.default;
  assert.ok(pc && typeof pc.intersection === 'function', 'polygon-clipping 需暴露 intersection');
  globalThis.polygonClipping = pc;              // 跨缝裁剪从全局解析依赖
  GEG.setFormula(EE);                            // 注入共享公式（不加载近似回退）
  return GEG;
}
run('真实管线：跨缝含洞多边形两侧米制输出、洞保留、源不变、面积=离线Geod', () => {
  const GEG = loadGeometryPipeline();
  const src = {
    type: 'Polygon',
    coordinates: [
      [[170, 40], [170, 60], [-170, 60], [-170, 40], [170, 40]], // 外环跨 180°
      [[172, 45], [172, 55], [178, 55], [178, 45], [172, 45]]    // 洞（本初侧，不切缝）
    ],
    properties: { name: 'seam-hole' }
  };
  const snapshot = JSON.stringify(src);
  const out = GEG.projectGeometry(src);

  assert.equal(JSON.stringify(src), snapshot, '源 GeoJSON 未被修改');
  assert.equal(out.type, 'MultiPolygon', '跨缝裁剪拆成 MultiPolygon');

  let sawPositive = false, sawNegative = false, sawHole = false, net = 0;
  for (const poly of out.coordinates) {
    assert.ok(poly.length >= 1 && poly[0].length >= 4, '每片有外环');
    const outerArea = Math.abs(areaOf(poly[0]));
    assert.ok(outerArea > 1e9, `实际米制（非度/弧度）: ${outerArea}`);
    let holeArea = 0;
    for (let i = 1; i < poly.length; i++) {
      holeArea += Math.abs(areaOf(poly[i]));
      const sameSign = Math.sign(areaOf(poly[i])) === Math.sign(areaOf(poly[0]));
      assert.ok(!sameSign, '洞环方向应与外环相反');
      sawHole = true;
    }
    net += outerArea - holeArea;
    const xs = poly[0].map(p => p[0]);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    assert.ok(xs.every(Number.isFinite) && poly[0].every(p => Number.isFinite(p[1])), '坐标有限');
    if (minX > 0) sawPositive = true;
    if (maxX < 0) sawNegative = true;
  }
  assert.ok(sawPositive && sawNegative, '跨缝两侧均有实际米制分片');
  assert.ok(sawHole, '洞在投影中保留');
  near(net / SEAM_NET_AREA, 1, 5e-4, '投影净面积 = 离线 Geod 净面积');
});
run('真实管线：极盖跨缝多边形极线保持', () => {
  const GEG = loadGeometryPipeline();
  const cap = {
    type: 'Polygon',
    coordinates: [[[160, 70], [-160, 70], [-160, 90], [160, 90], [160, 70]]] // 顶边在北极
  };
  const snapshot = JSON.stringify(cap);
  const out = GEG.projectGeometry(cap);
  assert.equal(JSON.stringify(cap), snapshot, '源不变');
  const polys = out.type === 'MultiPolygon' ? out.coordinates : [out.coordinates];
  assert.equal(polys.length, 1, '极盖顶边是极线闭合边，不被缝拆成两片');
  const ring = polys[0][0];
  assert.ok(ring.every(p => Number.isFinite(p[0]) && Number.isFinite(p[1])), '极线坐标有限');
  const ys = ring.map(p => p[1]);
  near(Math.max(...ys), EXT[3], 1e-6, '极线 y == EXTENT 北界');
  const poleVerts = ring.filter(p => Math.abs(p[1] - EXT[3]) < 1e-6);
  assert.ok(poleVerts.length >= 2, '极线为水平线段（两端点同 y）');
  assert.ok(poleVerts.every(p => Math.abs(p[1] - poleVerts[0][1]) < 1e-9), '极线严格水平');
});

console.log(`\n${passed} passed, 0 failed`);
