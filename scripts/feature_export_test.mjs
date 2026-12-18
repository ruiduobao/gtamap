// Dedicated regression test for assets/js/feature-export.js
// Run from the repository root with: node scripts/feature_export_test.mjs
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(here, '..');
const exportPath = path.join(site, 'assets/js/feature-export.js');
const equalEarthPath = path.join(site, 'assets/js/equal-earth.js');
const geometryPath = path.join(site, 'assets/js/equal-earth-geometry.js');
const polygonClippingPath = path.join(site, 'assets/vendor/polygon-clipping/polygon-clipping.umd.min.js');
const sqlJsPath = path.join(site, 'assets/vendor/sqljs/sql-wasm.js');
const sqlWasmPath = path.join(site, 'assets/vendor/sqljs/sql-wasm.wasm');
const require = createRequire(import.meta.url);
const initSqlJs = require(sqlJsPath);
const wasmBinary = fs.readFileSync(sqlWasmPath);

/* Explicit external fixture parameters (no absolute-path default): e.g.
   --fixture-root=<dir> / GTAMAP_EQE_FIXTURE_ROOT and --ata-wkb=<file> / GTAMAP_EQE_ATA_WKB. */
function argValue(name) {
  const prefix = '--' + name + '=';
  const hit = process.argv.find(a => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : '';
}

function makeSandbox(options = {}) {
  let appended = null;
  const document = {
    currentScript: { src: pathToFileURL(exportPath).href },
    createElement(tag) {
      return { tagName: tag.toUpperCase(), src: '', onload: null, onerror: null, remove() {} };
    },
    head: {
      appendChild(el) {
        appended = el;
        queueMicrotask(() => { if (appended && appended.onload) appended.onload(); });
      }
    }
  };
  const sandbox = {
    document,
    console,
    TextEncoder,
    TextDecoder,
    Blob,
    URL,
    setTimeout,
    clearTimeout,
    queueMicrotask
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.initSqlJs = function () { return initSqlJs({ wasmBinary }); };
  vm.createContext(sandbox);
  /* Normal browser entry (map.html) loads the shared projection + geometry helper
     before feature-export.js. This integration test requires the real shared
     helper: when it is missing or broken the test fails instead of silently
     verifying against a local substitute. options.equalEarth === false exercises
     the explicitly labelled legacy fallback; options.throwHelper exercises
     helper-failure handling. */
  let helperMode = 'none';
  if (options.equalEarth !== false) {
    const missing = [equalEarthPath, geometryPath, polygonClippingPath].filter(p => !fs.existsSync(p));
    assert.deepEqual(missing, [], 'shared Equal Earth entry files missing: ' + missing.join(', '));
    vm.runInContext(fs.readFileSync(equalEarthPath, 'utf8'), sandbox, { filename: equalEarthPath });
    vm.runInContext(fs.readFileSync(polygonClippingPath, 'utf8'), sandbox, { filename: polygonClippingPath });
    vm.runInContext(fs.readFileSync(geometryPath, 'utf8'), sandbox, { filename: geometryPath });
    const helper = sandbox.GTAMAP_EQUAL_EARTH_GEOMETRY;
    assert.ok(helper && typeof helper.projectGeometry === 'function', 'GTAMAP_EQUAL_EARTH_GEOMETRY.projectGeometry unavailable');
    const probe = helper.projectGeometry({ type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] });
    assert.ok(probe && (probe.type === 'Polygon' || probe.type === 'MultiPolygon') && Array.isArray(probe.coordinates) && probe.coordinates.length,
      'GTAMAP_EQUAL_EARTH_GEOMETRY probe failed (broken geometry helper must fail the test)');
    helperMode = 'p02';
  }
  if (options.throwHelper) {
    sandbox.GTAMAP_EQUAL_EARTH_GEOMETRY = { projectGeometry() { throw new Error('boom-helper'); } };
    helperMode = 'throwing';
  }
  vm.runInContext(fs.readFileSync(exportPath, 'utf8'), sandbox, { filename: exportPath });
  assert.equal(typeof sandbox.GTAMAP_FEATURE_EXPORT.create, 'function');
  sandbox.__helperMode = helperMode;
  return sandbox;
}

async function blobText(blob) { return Buffer.from(await blob.arrayBuffer()).toString('utf8'); }

function parseStoredZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  assert.ok(eocd >= 0, 'ZIP EOCD not found');
  const count = buf.readUInt16LE(eocd + 10);
  const centralOffset = buf.readUInt32LE(eocd + 16);
  let pos = centralOffset;
  const out = new Map();
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(pos), 0x02014b50, 'central directory signature');
    const flags = buf.readUInt16LE(pos + 8);
    assert.equal(flags & 0x800, 0x800, 'UTF-8 filename flag');
    const method = buf.readUInt16LE(pos + 10);
    assert.equal(method, 0, 'stored (uncompressed) ZIP entry expected');
    const crc = buf.readUInt32LE(pos + 16);
    const size = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    assert.equal(buf.readUInt32LE(localOffset), 0x04034b50, 'local header signature');
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const data = buf.subarray(dataStart, dataStart + size);
    assert.equal(zlib.crc32(data), crc, 'CRC mismatch for ' + name);
    out.set(name, data);
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function readShpPolygon(buf) {
  const shape = buf.subarray(0, 100 + 8 + buf.readInt32BE(104) * 2);
  assert.equal(shape.readInt32BE(0), 9994);
  assert.equal(shape.readInt32BE(24) * 2, shape.length, 'SHP file length matches bytes');
  assert.equal(shape.readInt32LE(28), 1000);
  assert.equal(shape.readInt32LE(32), 5, 'Polygon shape type');
  const contentBytes = shape.readInt32BE(104) * 2;
  assert.equal(contentBytes, shape.length - 108);
  const base = 100;
  assert.equal(shape.readInt32LE(base + 8), 5);
  const numParts = shape.readInt32LE(base + 44);
  const numPoints = shape.readInt32LE(base + 48);
  const parts = [];
  for (let i = 0; i < numParts; i++) parts.push(shape.readInt32LE(base + 52 + i * 4));
  const pts = [];
  const pBase = base + 52 + numParts * 4;
  for (let i = 0; i < numPoints; i++) pts.push([shape.readDoubleLE(pBase + i * 16), shape.readDoubleLE(pBase + i * 16 + 8)]);
  const bbox = [shape.readDoubleLE(36), shape.readDoubleLE(44), shape.readDoubleLE(52), shape.readDoubleLE(60)];
  return { parts, pts, bbox };
}

function readDbf(buf) {
  assert.equal(buf[0], 3);
  const headerLength = buf.readUInt16LE(8);
  const recordLength = buf.readUInt16LE(10);
  const fields = [];
  for (let at = 32; at < headerLength - 1; at += 32) {
    let end = at;
    while (end < at + 11 && buf[end] !== 0) end++;
    const name = buf.subarray(at, end).toString('ascii');
    const type = String.fromCharCode(buf[at + 11]);
    const width = buf[at + 16];
    const decimals = buf[at + 17];
    fields.push({ name, type, width, decimals });
  }
  const record = buf.subarray(headerLength, headerLength + recordLength);
  assert.equal(buf[headerLength - 1], 13);
  assert.equal(record[0], 32);
  let off = 1;
  const values = {};
  for (const f of fields) {
    const raw = record.subarray(off, off + f.width).toString('utf8');
    values[f.name] = f.type === 'N' ? raw.trim() : raw.replace(/ +$/, '');
    off += f.width;
  }
  assert.equal(off, recordLength);
  return { fields, values, recordLength };
}

function ringArea(ring) {
  let a = 0;
  for (let i = 0; i < ring.length - 1; i++) a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  return a;
}

function parseWkb(bytes, offset = 0) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset + offset, bytes.byteLength - offset);
  let p = 0;
  const order = dv.getUint8(p++);
  assert.equal(order, 1, 'little-endian WKB');
  const type = dv.getUint32(p, true); p += 4;
  function readPoint() { const x = dv.getFloat64(p, true), y = dv.getFloat64(p + 8, true); p += 16; return [x, y]; }
  function readGeom(t) {
    if (t === 1) return { type: 'Point', coordinates: readPoint() };
    if (t === 2) { const n = dv.getUint32(p, true); p += 4; const c = []; for (let i = 0; i < n; i++) c.push(readPoint()); return { type: 'LineString', coordinates: c }; }
    if (t === 3) {
      const nr = dv.getUint32(p, true); p += 4; const rings = [];
      for (let r = 0; r < nr; r++) { const n = dv.getUint32(p, true); p += 4; const ring = []; for (let i = 0; i < n; i++) ring.push(readPoint()); rings.push(ring); }
      return { type: 'Polygon', coordinates: rings };
    }
    if (t >= 4 && t <= 7) {
      const n = dv.getUint32(p, true); p += 4; const children = [];
      for (let i = 0; i < n; i++) {
        assert.equal(dv.getUint8(p), 1); p += 1;
        const ct = dv.getUint32(p, true); p += 4;
        children.push(readGeom(ct));
      }
      const names = { 4: ['MultiPoint', 'Point'], 5: ['MultiLineString', 'LineString'], 6: ['MultiPolygon', 'Polygon'], 7: ['GeometryCollection', null] };
      if (t === 7) return { type: 'GeometryCollection', geometries: children };
      return { type: names[t][0], coordinates: children.map(c => c.coordinates) };
    }
    throw new Error('unsupported WKB type ' + t);
  }
  const geom = readGeom(type);
  return { geom, consumed: p };
}

function sha256(text) { return crypto.createHash('sha256').update(text).digest('hex'); }

function polygonsOf(geometry) {
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  throw new Error('not a polygon geometry: ' + geometry.type);
}

function polygonsCounts(polygons) {
  return {
    parts: polygons.length,
    rings: polygons.reduce((n, p) => n + p.length, 0),
    points: polygons.reduce((n, p) => n + p.reduce((m, r) => m + r.length, 0), 0)
  };
}

function boundsOfPolygonsForTest(polygons) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const poly of polygons) for (const ring of poly) for (const p of ring) {
    b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]);
    b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]);
  }
  return b;
}

/* Parse the M/L/Z SVG path produced by feature-export.js into screen rings. */
function parseSvgPath(d) {
  const rings = [];
  const ringRe = /M(-?[0-9.]+),(-?[0-9.]+)((?:L-?[0-9.]+,-?[0-9.]+)*)Z/g;
  let m;
  while ((m = ringRe.exec(d))) {
    const pts = [[Number(m[1]), Number(m[2])]];
    const lre = /L(-?[0-9.]+),(-?[0-9.]+)/g;
    let lm;
    while ((lm = lre.exec(m[3]))) pts.push([Number(lm[1]), Number(lm[2])]);
    rings.push(pts);
  }
  return rings;
}

function svgMetadata(svg) {
  const metaMatch = /<metadata>([\s\S]*?)<\/metadata>/.exec(svg);
  assert.ok(metaMatch, 'metadata present');
  return JSON.parse(metaMatch[1].replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
}

/* Recompute the expected SVG path from a projected EPSG:8857 geometry using the
   same uniform (equal-scale) fit and 4-decimal rounding as feature-export.js. */
function expectedSvgPath(projectedGeometry, w = 1200, h = 900, pad = 24) {
  const polygons = polygonsOf(projectedGeometry);
  const [minX, minY, maxX, maxY] = boundsOfPolygonsForTest(polygons);
  const scale = Math.min((w - 2 * pad) / Math.max(maxX - minX, 1e-9), (h - 2 * pad) / Math.max(maxY - minY, 1e-9));
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const point = p => [(w / 2 + (p[0] - cx) * scale).toFixed(4), (h / 2 - (p[1] - cy) * scale).toFixed(4)].join(',');
  const ring = r => r.map((p, i) => (i ? 'L' : 'M') + point(p)).join('') + 'Z';
  return {
    d: polygons.map(p => p.map(ring).join('')).join(''),
    scale, bounds: [minX, minY, maxX, maxY], counts: polygonsCounts(polygons)
  };
}

/* Canonical SHA-256 of polygon coordinates, normalising ring orientation so SHP's
   required outer-CW / hole-CCW winding does not count as a coordinate change.
   Rings are compared in order across all parts (SHP stores a flat part list). */
function canonicalPolygonHash(polygons) {
  const norm = polygons.flat().map(ring => {
    const a = ring.map(p => [p[0], p[1]]);
    const b = a.slice().reverse();
    return JSON.stringify(a) <= JSON.stringify(b) ? a : b;
  });
  return sha256(JSON.stringify(norm));
}

/* Minimal Node WKB decoder for the real ATA fixture (standard WKB Polygon /
   MultiPolygon, little/big endian, optional EWKB SRID). Returns a GeoJSON geometry. */
function decodeWkbGeometry(buf) {
  let p = 0;
  function u8() { return buf.readUInt8(p++); }
  function u32(le) { const v = le ? buf.readUInt32LE(p) : buf.readUInt32BE(p); p += 4; return v; }
  function f64(le) { const v = le ? buf.readDoubleLE(p) : buf.readDoubleBE(p); p += 8; return v; }
  function readGeom() {
    const order = u8();
    assert.ok(order === 0 || order === 1, 'WKB byte order');
    const le = order === 1;
    let type = u32(le);
    if (type & 0x20000000) { type &= 0x1fffffff; p += 4; }
    if (type === 3) {
      const nr = u32(le), rings = new Array(nr);
      for (let r = 0; r < nr; r++) {
        const n = u32(le), ring = new Array(n);
        for (let i = 0; i < n; i++) ring[i] = [f64(le), f64(le)];
        rings[r] = ring;
      }
      return { type: 'Polygon', coordinates: rings };
    }
    if (type === 6) {
      const np = u32(le), polys = new Array(np);
      for (let k = 0; k < np; k++) polys[k] = readGeom().coordinates;
      return { type: 'MultiPolygon', coordinates: polys };
    }
    throw new Error('unsupported WKB geometry type ' + type);
  }
  const geometry = readGeom();
  assert.equal(p, buf.length, 'WKB consumed all bytes');
  return geometry;
}

/* Resource guard for huge fixtures: keep the real original when it fits the measured
   budget; otherwise stride-sample each ring and report it explicitly in the log. */
function downsamplePolygons(polygons, maxPoints) {
  const counts = polygonsCounts(polygons);
  if (counts.points <= maxPoints) return { polygons, downsampled: false, originalPoints: counts.points, stride: 1 };
  const stride = Math.ceil(counts.points / maxPoints);
  const out = polygons.map(poly => poly.map(ring => {
    if (ring.length <= 3) return ring.slice();
    const kept = [];
    for (let i = 0; i < ring.length - 1; i += stride) kept.push(ring[i]);
    kept.push(ring[ring.length - 1]);
    return kept.length >= 3 ? kept : ring.slice();
  }));
  return { polygons: out, downsampled: true, originalPoints: counts.points, stride };
}

const feature = {
  type: 'Feature',
  properties: {
    name: '测试区 Åland',
    unit_id: 'u_test_001',
    iso3: 'TST',
    area_km2: 4672.94561234,
    ratio: 0.1234567890123456,
    count: 1234567890123456,
    tiny: 1e-9,
    big: 1e21,
    empty: null,
    flag: true,
    obj: { a: 1 },
    longNameKeyForField: 'keep-me',
    longText: '中'.repeat(200),
    geometry_quality: 'full',
    geometry_source: 'unit-test-original-parser',
    snapshot_year: 2025,
    requested_year: 2025,
    level: 'adm1',
    src_id: 'SRC-TST-001',
    src_name: 'Test Source Agency',
    src_url: 'https://example.org/tst-2025',
    src_license: 'CC BY-NC 4.0 test-source terms',
    src_vintage: '2025',
    src_type: 'official',
    geom_origin: 'official_actual',
    conf_grade: 'A',
    license: 'third-party-license-field-preserved'
  },
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [100.12345678901234, 20.98765432109876],
        [100.5, 20.98765432109876],
        [100.5, 21.25],
        [100.12345678901234, 21.25],
        [100.12345678901234, 20.98765432109876]
      ],
      [
        [100.2, 21.02],
        [100.2, 21.12],
        [100.3, 21.12],
        [100.3, 21.02],
        [100.2, 21.02]
      ]
    ]
  }
};
const snapshot = JSON.stringify(feature);
const LICENSE_URL = 'https://creativecommons.org/licenses/by/4.0/';
function assertYearMeta(meta, label, expectedSnapshot, expectedRequested, expectedVintage) {
  assert.equal(meta.requested_year, expectedRequested, label + ': requested_year');
  assert.equal(meta.snapshot_year, expectedSnapshot, label + ': snapshot_year');
  assert.equal(meta.research_year, expectedSnapshot, label + ': research_year');
  assert.equal(meta.provenance.requested_year, expectedRequested, label + ': provenance requested_year');
  assert.equal(meta.provenance.snapshot_year, expectedSnapshot, label + ': provenance snapshot_year');
  assert.equal(meta.provenance.src_vintage, expectedVintage, label + ': provenance src_vintage');
  assert.equal(meta.metadata.requested_year, expectedRequested, label + ': metadata requested_year');
  assert.equal(meta.metadata.snapshot_year, expectedSnapshot, label + ': metadata snapshot_year');
}
const sandbox = makeSandbox();
console.log('equal-earth helper mode:', sandbox.__helperMode);
assert.equal(sandbox.__helperMode, 'p02', 'real shared Equal Earth geometry helper required (no reference substitute)');
const API = sandbox.GTAMAP_FEATURE_EXPORT;

async function main() {
  // 1. GeoJSON: exact coordinates and all metadata preserved, no simplification.
  const geoBlob = await API.create(feature, 'geojson', 'gtamap_TST_adm1_2025');
  assert.match(geoBlob.type, /^application\/geo\+json/);
  const geo = JSON.parse(await blobText(geoBlob));
  assert.equal(geo.type, 'FeatureCollection');
  assert.equal(geo.features.length, 1);
  assert.deepEqual(geo.features[0].geometry, feature.geometry);
  assert.deepEqual(geo.features[0].properties, feature.properties);
  assert.equal(geo.features[0].geometry.coordinates.reduce((n, r) => n + r.length, 0), 10);
  assert.equal(geo.project_license, 'CC BY 4.0');
  assert.equal(geo.project_license_url, LICENSE_URL);
  assert.equal(geo.metadata.project_license, 'CC BY 4.0');
  assert.equal(geo.metadata.project_license_url, LICENSE_URL);
  assert.equal(geo.metadata.research_year, 2025);
  assert.equal(geo.geometry_quality, 'full');
  assert.equal(geo.geometry_source, 'unit-test-original-parser');
  assert.equal(geo.source_license, feature.properties.src_license);
  assert.equal(geo.metadata.source_license, feature.properties.src_license);
  assert.equal(geo.metadata.provenance.src_license, feature.properties.src_license);
  assert.equal(geo.metadata.provenance.license, feature.properties.license);
  assert.equal(geo.features[0].properties.src_license, feature.properties.src_license);
  assert.equal(geo.features[0].properties.license, feature.properties.license);
  assert.notEqual(geo.features[0].properties.src_license, 'CC BY 4.0');

  // 2. SHP: stored ZIP with exact Float64 coordinates, WGS84 PRJ, UTF-8 CPG and DBF + full attributes.json.
  const shpBlob = await API.create(feature, 'shp', 'gtamap_TST_adm1_2025');
  const zipFiles = parseStoredZip(Buffer.from(await shpBlob.arrayBuffer()));
  assert.deepEqual([...zipFiles.keys()].sort(), [
    'attributes.json',
    'gtamap_TST_adm1_2025.cpg',
    'gtamap_TST_adm1_2025.dbf',
    'gtamap_TST_adm1_2025.prj',
    'gtamap_TST_adm1_2025.shp',
    'gtamap_TST_adm1_2025.shx'
  ]);
  const prj = zipFiles.get('gtamap_TST_adm1_2025.prj').toString('utf8');
  assert.match(prj, /WGS 84/);
  assert.match(prj, /AUTHORITY\["EPSG","4326"\]/);
  assert.equal(zipFiles.get('gtamap_TST_adm1_2025.cpg').toString('utf8'), 'UTF-8');
  const shp = readShpPolygon(zipFiles.get('gtamap_TST_adm1_2025.shp'));
  assert.equal(shp.parts.length, 2);
  assert.equal(shp.pts.length, 10);
  // outer ring CW (negative area), hole ring CCW (positive area) for shapefile; all input vertices kept.
  const rings = shp.parts.map((start, i) => shp.pts.slice(start, i + 1 < shp.parts.length ? shp.parts[i + 1] : shp.pts.length));
  assert.equal(rings.length, 2);
  assert.ok(ringArea(rings[0]) < 0, 'outer ring clockwise');
  assert.ok(ringArea(rings[1]) > 0, 'hole ring counter-clockwise');
  assert.deepEqual(shp.bbox, [100.12345678901234, 20.98765432109876, 100.5, 21.25]);
  const dbf = readDbf(zipFiles.get('gtamap_TST_adm1_2025.dbf'));
  const byOriginalKey = {};
  for (const [dbfName, origKey] of Object.entries(JSON.parse(zipFiles.get('attributes.json').toString('utf8')).fields)) byOriginalKey[origKey] = dbf.values[dbfName];
  assert.equal(byOriginalKey.name, '测试区 Åland');
  assert.equal(byOriginalKey.unit_id, 'u_test_001');
  assert.equal(byOriginalKey.area_km2, '4672.94561234');
  assert.equal(byOriginalKey.ratio, '0.1234567890123456');
  assert.equal(byOriginalKey.count, '1234567890123456');
  assert.equal(byOriginalKey.tiny, '1e-9');
  assert.equal(byOriginalKey.big, '1e+21');
  assert.equal(byOriginalKey.empty, '');
  assert.equal(byOriginalKey.flag, 'true');
  assert.equal(byOriginalKey.obj, '{"a":1}');
  assert.equal(byOriginalKey.longNameKeyForField, 'keep-me');
  assert.equal(byOriginalKey.src_license, feature.properties.src_license);
  assert.equal(byOriginalKey.license, feature.properties.license);
  const attrs = JSON.parse(zipFiles.get('attributes.json').toString('utf8'));
  assert.deepEqual(attrs.properties, feature.properties);
  assert.equal(attrs.crs, 'EPSG:4326');
  assert.equal(attrs.project_license, 'CC BY 4.0');
  assert.equal(attrs.project_license_url, LICENSE_URL);
  assert.equal(attrs.metadata.project_license_url, LICENSE_URL);
  assert.equal(attrs.research_year, 2025);
  assert.equal(attrs.geometry_quality, 'full');
  assert.equal(attrs.source_license, feature.properties.src_license);
  assert.equal(attrs.provenance.geometry_quality, 'full');
  assert.equal(attrs.provenance.geometry_source, 'unit-test-original-parser');
  assert.equal(attrs.provenance.src_license, feature.properties.src_license);
  assert.equal(attrs.provenance.license, feature.properties.license);
  assert.equal(attrs.provenance.src_url, feature.properties.src_url);
  assert.equal(attrs.metadata.provenance.geometry_quality, 'full');
  assert.ok(attrs.fields.longNameKe === 'longNameKeyForField' || Object.values(attrs.fields).includes('longNameKeyForField'));
  // DBF inherent 254-byte field limit must not split UTF-8; full value remains in attributes.json.
  assert.equal(byOriginalKey.longText, '中'.repeat(84));
  assert.equal(attrs.properties.longText, '中'.repeat(200));

  // 3. SHP must not silently drop a short/degenerate ring.
  await assert.rejects(async () => {
    await API.create({
      type: 'Feature',
      properties: { name: 'bad' },
      geometry: { type: 'MultiPolygon', coordinates: [feature.geometry.coordinates, [[[1, 1], [1, 1]]]] }
    }, 'shp', 'bad');
  }, /ring requires|Empty polygon/i);

  // 4. GPKG: real SQLite/GeoPackage binary, WKB double precision, srs_id 4326, full attributes and provenance.
  const gpkgBlob = await API.create(feature, 'gpkg', 'gtamap_TST_adm1_2025');
  assert.match(gpkgBlob.type, /^application\/geopackage\+sqlite3/);
  const SQL = await initSqlJs({ wasmBinary });
  const gpkgBytes = new Uint8Array(await gpkgBlob.arrayBuffer());
  const db = new SQL.Database(gpkgBytes);
  try {
    const appId = db.exec('PRAGMA application_id')[0].values[0][0];
    assert.equal(Number(appId), 1196444487);
    const srs = db.exec("SELECT organization, organization_coordsys_id, definition FROM gpkg_spatial_ref_sys WHERE srs_id=4326")[0].values[0];
    assert.equal(srs[0], 'EPSG');
    assert.equal(Number(srs[1]), 4326);
    assert.match(srs[2], /WGS 84/);
    const gc = db.exec('SELECT table_name, column_name, geometry_type_name, srs_id, z, m FROM gpkg_geometry_columns')[0].values[0];
    assert.deepEqual(gc.map(String), ['features', 'geom', 'POLYGON', '4326', '0', '0']);
    const contents = db.exec('SELECT table_name, data_type, identifier, description, min_x, min_y, max_x, max_y, srs_id FROM gpkg_contents')[0].values[0];
    assert.equal(contents[0], 'features');
    assert.equal(contents[1], 'features');
    assert.equal(contents[4], 100.12345678901234);
    assert.equal(contents[5], 20.98765432109876);
    assert.equal(contents[6], 100.5);
    assert.equal(contents[7], 21.25);
    assert.equal(Number(contents[8]), 4326);
    assert.match(contents[3], /geometry_quality=full/);
    assert.match(contents[3], /unit-test-original-parser/);
    assert.match(contents[3], /project_license=CC BY 4\.0/);
    assert.match(contents[3], /project_license_url=https:\/\/creativecommons\.org\/licenses\/by\/4\.0\//);
    assert.match(contents[3], /research_year=2025/);
    assert.match(contents[3], /source_license=CC BY-NC 4\.0 test-source terms/);

    const metaRows = Object.fromEntries(db.exec('SELECT key, value FROM gtamap_export_metadata')[0].values.map(r => [r[0], r[1]]));
    assert.equal(metaRows.project_license, 'CC BY 4.0');
    assert.equal(metaRows.project_license_url, LICENSE_URL);
    assert.equal(metaRows.research_year, '2025');
    assert.equal(metaRows.geometry_quality, 'full');
    assert.equal(metaRows.source_license, feature.properties.src_license);
    assert.equal(JSON.parse(metaRows.provenance).geometry_quality, 'full');
    assert.equal(JSON.parse(metaRows.provenance).src_license, feature.properties.src_license);
    assert.equal(JSON.parse(metaRows.provenance).license, feature.properties.license);
    assert.equal(JSON.parse(metaRows.metadata).project_license_url, LICENSE_URL);
    const colNames = db.exec('PRAGMA table_info(features)')[0].values.map(r => r[1]);
    assert.ok(colNames.includes('geometry_quality'));
    assert.ok(colNames.includes('longNameKeyForField'));
    assert.ok(colNames.includes('src_license'));
    assert.ok(colNames.includes('license'));
    const rowStmt = db.prepare('SELECT geom, name, area_km2, ratio, count, tiny, big, empty, flag, obj, longNameKeyForField, longText, geometry_quality, geometry_source, snapshot_year, level, src_license, license FROM features');
    assert.ok(rowStmt.step());
    const row = rowStmt.get();
    rowStmt.free();
    const geomBlob = row[0];
    assert.ok(geomBlob instanceof Uint8Array);
    assert.deepEqual([...geomBlob.slice(0, 8)], [71, 80, 0, 1, 230, 16, 0, 0]);
    const wkbParsed = parseWkb(geomBlob, 8);
    assert.deepEqual(wkbParsed.geom, feature.geometry);
    assert.equal(wkbParsed.consumed, geomBlob.length - 8);
    assert.equal(row[1], '测试区 Åland');
    assert.equal(row[2], 4672.94561234);
    assert.equal(row[3], 0.1234567890123456);
    assert.equal(Number(row[4]), 1234567890123456);
    assert.equal(row[5], 1e-9);
    assert.equal(row[6], 1e21);
    assert.equal(row[7], null);
    assert.equal(Number(row[8]), 1);
    assert.equal(row[9], '{"a":1}');
    assert.equal(row[10], 'keep-me');
    assert.equal(row[11], '中'.repeat(200));
    assert.equal(row[12], 'full');
    assert.equal(row[13], 'unit-test-original-parser');
    assert.equal(Number(row[14]), 2025);
    assert.equal(row[15], 'adm1');
    assert.equal(row[16], feature.properties.src_license);
    assert.equal(row[17], feature.properties.license);
  } finally { db.close(); }

  // 5. GPKG MultiPolygon WKB type/coord fidelity.
  const mp = {
    type: 'Feature',
    properties: { fid: 'property-fid-value', geom: 'property-geom-value', geometry_quality: 'full' },
    geometry: {
      type: 'MultiPolygon',
      coordinates: [
        [[[1.0000000000000002, 2.0000000000000004], [3, 2], [3, 4], [1, 4], [1.0000000000000002, 2.0000000000000004]]],
        [[[5.5, 6.5], [7.5, 6.5], [7.5, 8.5], [5.5, 8.5], [5.5, 6.5]]]
      ]
    }
  };
  const mpBlob = await API.create(mp, 'gpkg', 'mp');
  const mpDb = new SQL.Database(new Uint8Array(await mpBlob.arrayBuffer()));
  try {
    const cols = mpDb.exec('PRAGMA table_info(features)')[0].values.map(r => r[1]);
    assert.ok(cols.includes('fid') && cols.some(c => c !== 'fid' && c.endsWith('fid')), 'no collision with fid');
    const gc = mpDb.exec('SELECT geometry_type_name, srs_id FROM gpkg_geometry_columns')[0].values[0];
    assert.deepEqual(gc.map(String), ['MULTIPOLYGON', '4326']);
    const row = mpDb.exec('SELECT geom FROM features')[0].values[0][0];
    const parsed = parseWkb(row, 8);
    assert.deepEqual(parsed.geom, mp.geometry);
  } finally { mpDb.close(); }

  // 6. SVG: explicitly screen-rendering only; original feature retained in metadata; no false EPSG:4326 claim for path.
  const svgBlob = await API.create(feature, 'svg', 'gtamap_TST_adm1_2025');
  const svg = await blobText(svgBlob);
  assert.match(svg, /<svg[^>]*viewBox="0 0 1200 900"/);
  assert.match(svg, /<desc>Rendering only/);
  const metaMatch = /<metadata>([\s\S]*?)<\/metadata>/.exec(svg);
  assert.ok(metaMatch, 'metadata present');
  const metaText = metaMatch[1].replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const meta = JSON.parse(metaText);
  assert.equal(meta.kind, 'screen-rendering');
  assert.equal(meta.source_crs, 'EPSG:4326');
  assert.match(meta.crs, /screen|not geographic/i);
  assert.doesNotMatch(meta.crs, /^EPSG:4326$/);
  assert.match(meta.note, /not WGS 84 longitude\/latitude/i);
  assert.deepEqual(meta.feature.geometry, feature.geometry);
  assert.deepEqual(meta.feature.properties, feature.properties);
  assert.equal(meta.project_license, 'CC BY 4.0');
  assert.equal(meta.project_license_url, LICENSE_URL);
  assert.equal(meta.metadata.project_license_url, LICENSE_URL);
  assert.equal(meta.research_year, 2025);
  assert.equal(meta.geometry_quality, 'full');
  assert.equal(meta.source_license, feature.properties.src_license);
  assert.equal(meta.metadata.source_license, feature.properties.src_license);
  assert.equal(meta.provenance.geometry_quality, 'full');
  assert.equal(meta.provenance.src_license, feature.properties.src_license);
  assert.equal(meta.provenance.license, feature.properties.license);
  const pathMatch = /<path d="([^"]*)"/.exec(svg);
  assert.ok(pathMatch, 'path d present');
  assert.match(pathMatch[1], /^M[0-9.]+,[0-9.]+L/);
  assert.doesNotMatch(pathMatch[1], /100\.12345678901234|20\.98765432109876/, 'SVG path is screen units, not raw lon/lat');

  // 6a. Equal Earth screen path: real shared EPSG:8857 helper + uniform fit + honest visual metadata.
  assert.equal(sandbox.__helperMode, 'p02', 'real shared Equal Earth geometry helper required');
  const helper = sandbox.GTAMAP_EQUAL_EARTH_GEOMETRY;
  const projectedFeature = helper.projectGeometry(feature.geometry);
  const expectedPath = expectedSvgPath(projectedFeature);
  assert.equal(pathMatch[1], expectedPath.d, 'SVG path equals uniform fit of EPSG:8857 projected geometry');
  assert.match(meta.projection, /Equal Earth/i);
  assert.match(meta.projection, /EPSG:8857/);
  assert.equal(meta.projection_crs, 'EPSG:8857');
  assert.equal(meta.visual_path.projection.crs, 'EPSG:8857');
  assert.equal(meta.visual_path.projection.method, 'EPSG:1078 Equal Earth');
  assert.equal(meta.visual_path.fit.uniform_scale, true);
  assert.equal(meta.visual_path.part_count, expectedPath.counts.parts);
  assert.equal(meta.visual_path.ring_count, expectedPath.counts.rings);
  assert.equal(meta.visual_path.point_count, expectedPath.counts.points);
  assert.ok(Math.abs(meta.visual_path.projection.scale_px_per_metre - expectedPath.scale) < 1e-9, 'reported uniform scale matches fit');
  assert.equal(meta.visual_path.source_crs, 'EPSG:4326');
  assert.match(meta.visual_path.source_geometry, /Float64/);
  assert.equal(sha256(JSON.stringify(meta.feature.geometry)), sha256(JSON.stringify(feature.geometry)), 'original Float64 geometry hash preserved');
  const svgRings = parseSvgPath(pathMatch[1]);
  assert.equal(svgRings.length, 2, 'outer ring + inner hole subpaths preserved');
  const pb = expectedPath.bounds;
  const pathBox = boundsOfPolygonsForTest([svgRings]);
  const projAspect = (pb[2] - pb[0]) / (pb[3] - pb[1]);
  const pathAspect = (pathBox[2] - pathBox[0]) / (pathBox[3] - pathBox[1]);
  assert.ok(Math.abs(projAspect - pathAspect) < 1e-3, 'uniform (equal-scale) fit keeps aspect ratio');
  assert.ok(pathBox[0] >= 23.9 && pathBox[1] >= 23.9 && pathBox[2] <= 1176.1 && pathBox[3] <= 876.1, 'path inside 1200x900 viewBox padding');

  // 6a2. Legacy fallback (no shared helper): explicitly labelled, still usable, original coords untouched.
  const legacySandbox = makeSandbox({ equalEarth: false });
  assert.equal(legacySandbox.__helperMode, 'none');
  const legacySvg = await blobText(await legacySandbox.GTAMAP_FEATURE_EXPORT.create(feature, 'svg', 'legacy'));
  const legacyMeta = svgMetadata(legacySvg);
  assert.equal(legacyMeta.projection_crs, null);
  assert.equal(legacyMeta.visual_path.projection.fallback, true);
  assert.match(legacyMeta.projection, /legacy fallback/i);
  assert.equal(legacyMeta.source_crs, 'EPSG:4326');
  assert.deepEqual(legacyMeta.feature.geometry, feature.geometry);
  const legacyPath = /<path d="([^"]*)"/.exec(legacySvg)[1];
  assert.equal(parseSvgPath(legacyPath).length, 2, 'legacy fallback still draws outer + hole');

  // 6a3. A throwing shared helper also degrades honestly to the labelled legacy fallback.
  const throwingSandbox = makeSandbox({ throwHelper: true });
  assert.equal(throwingSandbox.__helperMode, 'throwing');
  const throwingSvg = await blobText(await throwingSandbox.GTAMAP_FEATURE_EXPORT.create(feature, 'svg', 'throw'));
  const throwingMeta = svgMetadata(throwingSvg);
  assert.equal(throwingMeta.projection_crs, null);
  assert.equal(throwingMeta.visual_path.projection.fallback, true);
  assert.match(throwingMeta.visual_path.projection.fallback_reason, /boom-helper/);
  assert.match(throwingMeta.projection, /legacy fallback/i);
  assert.deepEqual(throwingMeta.feature.geometry, feature.geometry);

  // 6b. Polygon / MultiPolygon / GeometryCollection GeoJSON preserve every part; unsupported formats fail explicitly.
  const multiPolygon = {
    type: 'Feature',
    properties: { name: 'multi', geometry_quality: 'preview', snapshot_year: 2020, license: 'ODbL' },
    geometry: {
      type: 'MultiPolygon',
      coordinates: [
        [[[1, 1], [3, 1], [3, 3], [1, 3], [1, 1]]],
        [[[5, 5], [7, 5], [7, 7], [5, 7], [5, 5]]]
      ]
    }
  };
  const mpGeo = JSON.parse(await blobText(await API.create(multiPolygon, 'geojson', 'multi')));
  assert.deepEqual(mpGeo.features[0].geometry, multiPolygon.geometry);
  assert.equal(mpGeo.features[0].geometry.coordinates.length, 2);
  assert.equal(mpGeo.features[0].properties.geometry_quality, 'preview');
  assert.equal(mpGeo.metadata.provenance.geometry_quality, 'preview');
  assert.equal(mpGeo.source_license, 'ODbL');
  assert.equal(mpGeo.metadata.provenance.license, 'ODbL');
  assert.equal(mpGeo.project_license_url, LICENSE_URL);
  const mpShpZip = parseStoredZip(Buffer.from(await (await API.create(multiPolygon, 'shp', 'multi')).arrayBuffer()));
  const mpShp = readShpPolygon(mpShpZip.get('multi.shp'));
  assert.equal(mpShp.parts.length, 2);
  assert.equal(mpShp.pts.length, 10);
  const mpShpAttrs = JSON.parse(mpShpZip.get('attributes.json').toString('utf8'));
  assert.equal(mpShpAttrs.project_license_url, LICENSE_URL);
  assert.equal(mpShpAttrs.provenance.geometry_quality, 'preview');
  assert.equal(mpShpAttrs.source_license, 'ODbL');
  assert.equal(mpShpAttrs.properties.license, 'ODbL');

  // MultiPolygon SVG keeps both parts under Equal Earth.
  const mpSvg = await blobText(await API.create(multiPolygon, 'svg', 'multi'));
  const mpSvgMeta = svgMetadata(mpSvg);
  const mpSvgPath = /<path d="([^"]*)"/.exec(mpSvg)[1];
  const mpSvgRings = parseSvgPath(mpSvgPath);
  assert.equal(mpSvgRings.length, 2, 'MultiPolygon SVG keeps two parts');
  assert.equal(mpSvgMeta.visual_path.part_count, 2);
  assert.equal(mpSvgMeta.projection_crs, 'EPSG:8857');
  assert.deepEqual(mpSvgMeta.feature.geometry, multiPolygon.geometry);

  const geometryCollection = {
    type: 'Feature',
    properties: { name: '集合 Åland', geometry_quality: 'full', snapshot_year: 2025, license: 'ODbL source license' },
    geometry: {
      type: 'GeometryCollection',
      geometries: [
        { type: 'Polygon', coordinates: feature.geometry.coordinates },
        { type: 'MultiPolygon', coordinates: multiPolygon.geometry.coordinates },
        { type: 'Point', coordinates: [116.39712812345678, 39.91652798765432] }
      ]
    }
  };
  const gcGeo = JSON.parse(await blobText(await API.create(geometryCollection, 'geojson', 'gc')));
  assert.deepEqual(gcGeo.features[0].geometry, geometryCollection.geometry);
  assert.deepEqual(gcGeo.features[0].properties, geometryCollection.properties);
  assert.equal(gcGeo.features[0].geometry.geometries.length, 3);
  assert.equal(gcGeo.metadata.project_license_url, LICENSE_URL);
  assert.equal(gcGeo.source_license, 'ODbL source license');
  assert.equal(gcGeo.metadata.research_year, 2025);
  await assert.rejects(async () => API.create(geometryCollection, 'shp', 'gc'),
    /SHP supports only Polygon and MultiPolygon.*GeometryCollection.*not supported.*no parts were dropped silently/i);
  await assert.rejects(async () => API.create(geometryCollection, 'svg', 'gc'),
    /SVG supports only Polygon and MultiPolygon.*GeometryCollection.*not supported.*no parts were dropped silently/i);
  const gcGpkg = await API.create(geometryCollection, 'gpkg', 'gc');
  const gcDb = new SQL.Database(new Uint8Array(await gcGpkg.arrayBuffer()));
  try {
    const gcType = gcDb.exec('SELECT geometry_type_name, srs_id FROM gpkg_geometry_columns')[0].values[0];
    assert.deepEqual(gcType.map(String), ['GEOMETRYCOLLECTION', '4326']);
    const gcRow = gcDb.exec('SELECT geom, license, geometry_quality FROM features')[0].values[0];
    assert.deepEqual(parseWkb(gcRow[0], 8).geom, geometryCollection.geometry);
    assert.equal(gcRow[1], 'ODbL source license');
    assert.equal(gcRow[2], 'full');
    const gcMeta = Object.fromEntries(gcDb.exec('SELECT key, value FROM gtamap_export_metadata')[0].values.map(r => [r[0], r[1]]));
    assert.equal(gcMeta.project_license_url, LICENSE_URL);
    assert.equal(gcMeta.source_license, 'ODbL source license');
    assert.equal(JSON.parse(gcMeta.metadata).research_year, 2025);
  } finally { gcDb.close(); }

  const noSourceLicense = {
    type: 'Feature',
    properties: { name: 'no license', snapshot_year: 2010, geometry_quality: 'preview' },
    geometry: { type: 'Polygon', coordinates: feature.geometry.coordinates }
  };
  const noLicGeo = JSON.parse(await blobText(await API.create(noSourceLicense, 'geojson', 'n')));
  assert.equal(noLicGeo.project_license, 'CC BY 4.0');
  assert.equal(noLicGeo.project_license_url, LICENSE_URL);
  assert.equal(noLicGeo.source_license, null);
  assert.equal(noLicGeo.metadata.source_license, null);
  assert.equal(noLicGeo.metadata.research_year, 2010);
  assert.deepEqual(noLicGeo.features[0].properties, noSourceLicense.properties);

  // 6c. requested_year / requestedYear alias compatibility across all formats; never overwrite snapshot_year or src_vintage.
  const yearBase = {
    name: 'year alias', unit_id: 'u_year_001', iso3: 'TST', level: 'adm1',
    snapshot_year: 2023, src_vintage: '2019', src_license: 'source-license-retained',
    geometry_quality: 'full', geometry_source: 'raw-source-2019'
  };
  const yearVariants = [
    { label: 'camel', key: 'requestedYear', props: Object.assign({}, yearBase, { requestedYear: 2025 }) },
    { label: 'snake', key: 'requested_year', props: Object.assign({}, yearBase, { requested_year: 2025 }) }
  ];
  for (const variant of yearVariants) {
    const label = variant.label, key = variant.key, props = variant.props;
    const yearFeature = { type: 'Feature', properties: props, geometry: feature.geometry };
    const tag = 'year_' + label;
    const yearGeo = JSON.parse(await blobText(await API.create(yearFeature, 'geojson', tag)));
    assertYearMeta(yearGeo, 'GeoJSON ' + label, 2023, 2025, '2019');
    assert.deepEqual(yearGeo.features[0].properties, props);
    assert.equal(yearGeo.features[0].properties[key], 2025);
    assert.equal(yearGeo.features[0].properties.snapshot_year, 2023);
    assert.equal(yearGeo.features[0].properties.src_vintage, '2019');

    const yearShpZip = parseStoredZip(Buffer.from(await (await API.create(yearFeature, 'shp', tag)).arrayBuffer()));
    const yearAttrs = JSON.parse(yearShpZip.get('attributes.json').toString('utf8'));
    assertYearMeta(yearAttrs, 'SHP ' + label, 2023, 2025, '2019');
    assert.deepEqual(yearAttrs.properties, props);
    const yearDbf = readDbf(yearShpZip.get(tag + '.dbf'));
    const yearDbfByKey = {};
    for (const [dbfName, origKey] of Object.entries(yearAttrs.fields)) yearDbfByKey[origKey] = yearDbf.values[dbfName];
    assert.equal(yearDbfByKey.snapshot_year, '2023');
    assert.equal(yearDbfByKey.src_vintage, '2019');
    assert.equal(yearDbfByKey[key], '2025');

    const yearGpkg = await API.create(yearFeature, 'gpkg', tag);
    const yearDb = new SQL.Database(new Uint8Array(await yearGpkg.arrayBuffer()));
    try {
      const yearRows = yearDb.exec('SELECT * FROM features')[0];
      const yearRow = {};
      yearRows.columns.forEach((c, i) => { yearRow[c] = yearRows.values[0][i]; });
      assert.equal(yearRow.snapshot_year, 2023);
      assert.equal(yearRow.src_vintage, '2019');
      assert.equal(yearRow[key], 2025);
      const yearMetaRows = Object.fromEntries(yearDb.exec('SELECT key, value FROM gtamap_export_metadata')[0].values.map(r => [r[0], r[1]]));
      assert.equal(yearMetaRows.requested_year, '2025');
      assert.equal(yearMetaRows.snapshot_year, '2023');
      assert.equal(yearMetaRows.research_year, '2023');
      const yearProv = JSON.parse(yearMetaRows.provenance);
      assert.equal(yearProv.requested_year, 2025);
      assert.equal(yearProv.snapshot_year, 2023);
      assert.equal(yearProv.src_vintage, '2019');
      assert.equal(JSON.parse(yearMetaRows.metadata).requested_year, 2025);
      const yearDesc = yearDb.exec('SELECT description FROM gpkg_contents')[0].values[0][0];
      assert.match(yearDesc, /requested_year=2025/);
      assert.match(yearDesc, /snapshot_year=2023/);
      assert.doesNotMatch(yearDesc, /snapshot_year=2025/);
    } finally { yearDb.close(); }

    const yearSvg = await blobText(await API.create(yearFeature, 'svg', tag));
    const yearMetaMatch = /<metadata>([\s\S]*?)<\/metadata>/.exec(yearSvg);
    const yearSvgMeta = JSON.parse(yearMetaMatch[1].replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
    assertYearMeta(yearSvgMeta, 'SVG ' + label, 2023, 2025, '2019');
    assert.equal(yearSvgMeta.feature.properties.snapshot_year, 2023);
    assert.equal(yearSvgMeta.feature.properties.src_vintage, '2019');
  }
  const requestedOnly = {
    type: 'Feature',
    properties: { name: 'requested only', requestedYear: 2025, src_vintage: '2018' },
    geometry: feature.geometry
  };
  const reqOnlyGeo = JSON.parse(await blobText(await API.create(requestedOnly, 'geojson', 'req_only')));
  assert.equal(reqOnlyGeo.metadata.requested_year, 2025);
  assert.equal(reqOnlyGeo.metadata.snapshot_year, null);
  assert.equal(reqOnlyGeo.metadata.research_year, null);
  assert.equal(reqOnlyGeo.metadata.provenance.src_vintage, '2018');
  assert.equal(reqOnlyGeo.features[0].properties.snapshot_year, undefined);
  assert.equal(reqOnlyGeo.features[0].properties.requestedYear, 2025);

  // 6c2. geometry_scope / boundary_view / explicit_original provenance (portable small samples).
  // Existing true/false booleans must survive unchanged; unknown must stay null (never invented).
  const scopeVariants = [
    { label: 'scope_false', props: { geometry_scope: 'global_adm0', boundary_view: 'CN_standard', explicit_original: false }, geo: 'global_adm0', view: 'CN_standard', explicit: false },
    { label: 'scope_true', props: { geometry_scope: 'country_package', boundary_view: 'country_native', explicit_original: true }, geo: 'country_package', view: 'country_native', explicit: true },
    { label: 'scope_unknown', props: {}, geo: null, view: null, explicit: null }
  ];
  for (const v of scopeVariants) {
    const tag = v.label;
    const props = Object.assign({
      name: 'scope ' + tag, unit_id: 'u_' + tag, iso3: 'TST', level: 'adm0',
      geometry_quality: 'full', geometry_source: 'scope-test', snapshot_year: 2025
    }, v.props);
    const sf = { type: 'Feature', properties: props, geometry: feature.geometry };
    const expectText = val => val === null ? '' : String(val);

    // GeoJSON: top-level, metadata, provenance and original feature properties.
    const g = JSON.parse(await blobText(await API.create(sf, 'geojson', tag)));
    assert.deepEqual(g.features[0].geometry, feature.geometry, tag + ' GeoJSON geometry unchanged');
    assert.deepEqual(g.features[0].properties, props, tag + ' GeoJSON properties exact');
    for (const [k, exp] of [['geometry_scope', v.geo], ['boundary_view', v.view], ['explicit_original', v.explicit]]) {
      assert.equal(g[k], exp, tag + ' GeoJSON top ' + k);
      assert.equal(g.metadata[k], exp, tag + ' GeoJSON metadata ' + k);
      assert.equal(g.provenance[k], exp, tag + ' GeoJSON provenance ' + k);
      if (exp === null) assert.equal(Object.prototype.hasOwnProperty.call(g.features[0].properties, k), false, tag + ' GeoJSON no invented property ' + k);
    }

    // GPKG: structured metadata rows + provenance/metadata JSON + description + feature columns.
    const gdb = new SQL.Database(new Uint8Array(await (await API.create(sf, 'gpkg', tag)).arrayBuffer()));
    try {
      const rows = Object.fromEntries(gdb.exec('SELECT key, value FROM gtamap_export_metadata')[0].values.map(r => [r[0], r[1]]));
      assert.equal(rows.geometry_scope, expectText(v.geo), tag + ' GPKG geometry_scope row');
      assert.equal(rows.boundary_view, expectText(v.view), tag + ' GPKG boundary_view row');
      assert.equal(rows.explicit_original, expectText(v.explicit), tag + ' GPKG explicit_original row');
      const prov = JSON.parse(rows.provenance), meta = JSON.parse(rows.metadata);
      assert.equal(prov.geometry_scope, v.geo, tag + ' GPKG provenance geometry_scope');
      assert.equal(prov.boundary_view, v.view, tag + ' GPKG provenance boundary_view');
      assert.equal(prov.explicit_original, v.explicit, tag + ' GPKG provenance explicit_original');
      assert.equal(meta.geometry_scope, v.geo, tag + ' GPKG metadata geometry_scope');
      assert.equal(meta.boundary_view, v.view, tag + ' GPKG metadata boundary_view');
      assert.equal(meta.explicit_original, v.explicit, tag + ' GPKG metadata explicit_original');
      const desc = gdb.exec('SELECT description FROM gpkg_contents')[0].values[0][0];
      assert.match(desc, new RegExp('geometry_scope=' + (v.geo === null ? 'unspecified' : v.geo)), tag + ' GPKG description geometry_scope');
      assert.match(desc, new RegExp('boundary_view=' + (v.view === null ? 'unspecified' : v.view)), tag + ' GPKG description boundary_view');
      assert.match(desc, new RegExp('explicit_original=' + (v.explicit === null ? 'unspecified' : String(v.explicit))), tag + ' GPKG description explicit_original');
      const cols = gdb.exec('PRAGMA table_info(features)')[0].values.map(r => r[1]);
      if (v.geo === null) {
        for (const k of ['geometry_scope', 'boundary_view', 'explicit_original']) {
          assert.equal(cols.includes(k), false, tag + ' GPKG no invented column ' + k);
        }
      } else {
        const row = gdb.exec('SELECT geometry_scope, boundary_view, explicit_original FROM features')[0].values[0];
        assert.equal(row[0], v.geo, tag + ' GPKG column geometry_scope');
        assert.equal(row[1], v.view, tag + ' GPKG column boundary_view');
        assert.equal(Number(row[2]), v.explicit ? 1 : 0, tag + ' GPKG column explicit_original');
      }
      const gc = gdb.exec('SELECT srs_id FROM gpkg_geometry_columns')[0].values[0];
      assert.equal(Number(gc[0]), 4326, tag + ' GPKG srs_id unchanged');
    } finally { gdb.close(); }

    // SHP: attributes.json structured fields + provenance/metadata + DBF values; geometry unchanged.
    const sz = parseStoredZip(Buffer.from(await (await API.create(sf, 'shp', tag)).arrayBuffer()));
    const attrs = JSON.parse(sz.get('attributes.json').toString('utf8'));
    const dbf = readDbf(sz.get(tag + '.dbf'));
    const dbfByKey = {};
    for (const [dbfName, origKey] of Object.entries(attrs.fields)) dbfByKey[origKey] = dbf.values[dbfName];
    assert.deepEqual(attrs.properties, props, tag + ' SHP properties exact');
    for (const [k, exp] of [['geometry_scope', v.geo], ['boundary_view', v.view], ['explicit_original', v.explicit]]) {
      assert.equal(attrs[k], exp, tag + ' SHP attributes ' + k);
      assert.equal(attrs.metadata[k], exp, tag + ' SHP metadata ' + k);
      assert.equal(attrs.provenance[k], exp, tag + ' SHP provenance ' + k);
      if (exp === null) assert.equal(Object.values(attrs.fields).includes(k), false, tag + ' SHP no invented field ' + k);
      else assert.equal(dbfByKey[k], String(exp), tag + ' SHP DBF ' + k);
    }
    assert.equal(attrs.crs, 'EPSG:4326', tag + ' SHP CRS unchanged');
    assert.equal(readShpPolygon(sz.get(tag + '.shp')).parts.length, 2, tag + ' SHP rings unchanged');

    // SVG: top-level metadata + nested metadata/provenance + original feature.
    const svgText = await blobText(await API.create(sf, 'svg', tag));
    const sm = svgMetadata(svgText);
    assert.equal(sm.source_crs, 'EPSG:4326', tag + ' SVG source CRS unchanged');
    assert.equal(sm.projection_crs, 'EPSG:8857', tag + ' SVG Equal Earth CRS unchanged');
    assert.deepEqual(sm.feature.properties, props, tag + ' SVG feature properties exact');
    assert.deepEqual(sm.feature.geometry, feature.geometry, tag + ' SVG geometry unchanged');
    for (const [k, exp] of [['geometry_scope', v.geo], ['boundary_view', v.view], ['explicit_original', v.explicit]]) {
      assert.equal(sm[k], exp, tag + ' SVG metadata ' + k);
      assert.equal(sm.metadata[k], exp, tag + ' SVG nested metadata ' + k);
      assert.equal(sm.provenance[k], exp, tag + ' SVG provenance ' + k);
    }
  }

  // 6d. Optional overview-sample regression: LUX/KAZ/Bergstraße/Weimarer Land (hole/multipart).
  // External fixtures are explicit only: set GTAMAP_EQE_FIXTURE_ROOT to a directory
  // containing global_adm0_2025.geojson and the adm2 overview file; skipped otherwise.
  const fixtureRoot = argValue('fixture-root') || process.env.GTAMAP_EQE_FIXTURE_ROOT || '';
  const adm0Fixture = fixtureRoot ? path.join(fixtureRoot, 'global_adm0_2025.geojson') : '';
  if (fixtureRoot && fs.existsSync(adm0Fixture)) {
    const adm0 = JSON.parse(fs.readFileSync(adm0Fixture, 'utf8'));
    const byIso = {};
    for (const f of adm0.features) byIso[String(f.properties.iso3).toUpperCase()] = f;
    let berg = null, weimar = null;
    for (const name of fs.readdirSync(fixtureRoot)) {
      if (!/^global_.*\.geojson$/.test(name)) continue;
      const p = path.join(fixtureRoot, name);
      if (fs.statSync(p).size > 15 * 1024 * 1024) continue;
      const text = fs.readFileSync(p, 'utf8');
      if (text.includes('Bergstraße')) {
        const parsed = JSON.parse(text);
        berg = parsed.features.find(f => String(f.properties.name).includes('Bergstraße'));
        weimar = parsed.features.find(f => String(f.properties.name) === 'Weimarer Land');
        break;
      }
    }
    assert.ok(berg, 'Bergstraße sample present in local adm2 overview');
    assert.ok(weimar, 'Weimarer Land real-hole sample present in local adm2 overview');
    const helper = sandbox.GTAMAP_EQUAL_EARTH_GEOMETRY;
    assert.ok(helper && typeof helper.projectGeometry === 'function', 'shared Equal Earth helper available for real samples');
    const samples = [
      { label: 'LUX', feature: byIso.LUX, expectParts: 1, expectHoles: 1 },
      { label: 'KAZ', feature: byIso.KAZ, expectParts: 1, expectHoles: 0 },
      { label: 'Bergstrasse', feature: berg, expectParts: 2, expectHoles: 0 },
      { label: 'WeimarerLand', feature: weimar, expectParts: 1, expectHoles: 1 }
    ];
    for (const { label, feature: sample, expectParts, expectHoles } of samples) {
      assert.ok(sample && sample.geometry, label + ' sample missing');
      const src = { type: 'Feature', properties: Object.assign({}, sample.properties, { geometry_quality: 'full', snapshot_year: 2025 }), geometry: sample.geometry };
      const inputPolys = polygonsOf(sample.geometry);
      const inputCounts = polygonsCounts(inputPolys);
      assert.equal(inputCounts.parts, expectParts, label + ' input parts');
      assert.equal(inputCounts.rings - inputCounts.parts, expectHoles, label + ' input holes');
      const inputHash = canonicalPolygonHash(inputPolys);
      const inputRawHash = sha256(JSON.stringify(sample.geometry));
      const inputBounds = boundsOfPolygonsForTest(inputPolys);

      // GeoJSON: exact original coordinates (Float64) and hash.
      const geo = JSON.parse(await blobText(await API.create(src, 'geojson', label)));
      assert.deepEqual(geo.features[0].geometry, sample.geometry, label + ' GeoJSON geometry exact');
      assert.equal(canonicalPolygonHash(polygonsOf(geo.features[0].geometry)), inputHash, label + ' GeoJSON hash');
      assert.deepEqual(geo.features[0].properties, src.properties, label + ' GeoJSON properties exact');

      // GPKG: WKB double precision exact geometry and hash.
      const gpkgBlob = await API.create(src, 'gpkg', label);
      const db = new SQL.Database(new Uint8Array(await gpkgBlob.arrayBuffer()));
      try {
        const gc = db.exec('SELECT geometry_type_name, srs_id FROM gpkg_geometry_columns')[0].values[0];
        assert.equal(Number(gc[1]), 4326, label + ' GPKG srs_id');
        const wkbRow = db.exec('SELECT geom FROM features')[0].values[0][0];
        const parsed = parseWkb(wkbRow, 8);
        assert.deepEqual(parsed.geom, sample.geometry, label + ' GPKG geometry exact');
        assert.equal(canonicalPolygonHash(polygonsOf(parsed.geom)), inputHash, label + ' GPKG hash');
      } finally { db.close(); }

      // SHP: all rings/multiparts, exact Float64 coordinates (orientation-normalised hash).
      const shpZip = parseStoredZip(Buffer.from(await (await API.create(src, 'shp', label)).arrayBuffer()));
      const shp = readShpPolygon(shpZip.get(label + '.shp'));
      assert.equal(shp.parts.length, inputCounts.rings, label + ' SHP ring count');
      assert.equal(shp.pts.length, inputCounts.points, label + ' SHP point count');
      const shpRings = shp.parts.map((start, i) => shp.pts.slice(start, i + 1 < shp.parts.length ? shp.parts[i + 1] : shp.pts.length));
      assert.equal(canonicalPolygonHash([shpRings]), inputHash, label + ' SHP hash');
      assert.deepEqual(shp.bbox, inputBounds, label + ' SHP bbox');

      // SVG: Equal Earth EPSG:8857, uniform fit, original Float64 feature retained, parts/rings preserved.
      const svgText = await blobText(await API.create(src, 'svg', label));
      const sm = svgMetadata(svgText);
      assert.equal(sm.source_crs, 'EPSG:4326');
      assert.equal(sm.projection_crs, 'EPSG:8857');
      assert.match(sm.projection, /Equal Earth/);
      assert.deepEqual(sm.feature.geometry, sample.geometry, label + ' SVG metadata original geometry Float64');
      assert.equal(sha256(JSON.stringify(sm.feature.geometry)), inputRawHash, label + ' SVG metadata geometry hash');
      const projected = helper.projectGeometry(sample.geometry);
      const expected = expectedSvgPath(projected);
      const svgPath = /<path d="([^"]*)"/.exec(svgText)[1];
      assert.equal(svgPath, expected.d, label + ' SVG path equals uniform EPSG:8857 fit');
      assert.equal(parseSvgPath(svgPath).length, expected.counts.rings, label + ' SVG subpath count');
      assert.equal(sm.visual_path.part_count, expected.counts.parts, label + ' SVG part_count');
      assert.equal(sm.visual_path.ring_count, expected.counts.rings, label + ' SVG ring_count');
      assert.equal(sm.visual_path.point_count, expected.counts.points, label + ' SVG point_count');
      const ext = sandbox.GTAMAP_EQUAL_EARTH.EXTENT;
      for (const poly of polygonsOf(projected)) for (const ring of poly) for (const p of ring) {
        assert.ok(p[0] >= ext[0] - 1e-3 && p[0] <= ext[2] + 1e-3 && p[1] >= ext[1] - 1e-3 && p[1] <= ext[3] + 1e-3,
          label + ' projected point inside EPSG:8857 extent');
      }
      if (label === 'WeimarerLand') {
        assert.equal(expected.counts.rings, 2, 'real inner hole ring preserved by Equal Earth helper');
        assert.equal(parseSvgPath(svgPath).length, 2, 'real inner hole ring rendered as second SVG subpath');
      }
      if (label === 'LUX') {
        // The overview LUX "hole" is a zero-area repeated-point ring; GIS formats keep it
        // verbatim (asserted above) while the visual projection may drop the degenerate ring.
        assert.ok(expected.counts.rings === 1 || expected.counts.rings === 2, 'LUX hole ring handled without silent area loss');
      }
      console.log(`real sample ${label}: input=${JSON.stringify(inputCounts)} projected=${JSON.stringify(expected.counts)} sha256=${inputHash}`);
    }
  } else {
    console.log('overview fixtures not provided via GTAMAP_EQE_FIXTURE_ROOT; skipped');
  }

  // 6e. Real original ATA fixture (>1M points): one four-format regression pass.
  // External fixture is explicit only (--ata-wkb=<path> or GTAMAP_EQE_ATA_WKB); skipped otherwise.
  // Avoids rescanning local ZIP packages and reads the supplied WKB once.
  const ataWkbPath = argValue('ata-wkb') || process.env.GTAMAP_EQE_ATA_WKB || '';
  if (ataWkbPath && fs.existsSync(ataWkbPath)) {
    const wkbBuf = fs.readFileSync(ataWkbPath);
    const wkbSha = crypto.createHash('sha256').update(wkbBuf).digest('hex');
    const manifestPath = path.join(path.dirname(ataWkbPath), 'manifest.json');
    if (fs.existsSync(manifestPath)) {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      const entry = (manifest.files || []).find(f => path.basename(f.path || '') === path.basename(ataWkbPath));
      if (entry && entry.sha256) assert.equal(wkbSha, entry.sha256, 'ATA WKB matches fixture manifest sha256');
    }
    const decoded = decodeWkbGeometry(wkbBuf);
    assert.ok(decoded.type === 'MultiPolygon' || decoded.type === 'Polygon', 'ATA WKB polygon geometry');
    let ataPolys = polygonsOf(decoded);
    const decodedCounts = polygonsCounts(ataPolys);
    assert.ok(decodedCounts.points > 1000000, 'real ATA fixture has >1M points: ' + decodedCounts.points);
    // Measured full pass peaks ~1.2 GB RSS; keep the original unless far above budget.
    const MAX_FULL_POINTS = 1500000;
    const sampled = downsamplePolygons(ataPolys, MAX_FULL_POINTS);
    ataPolys = sampled.polygons;
    const ataGeometry = { type: decoded.type, coordinates: decoded.type === 'Polygon' ? ataPolys[0] : ataPolys };
    const ataCounts = polygonsCounts(ataPolys);
    const ataRawHash = sha256(JSON.stringify(ataGeometry));
    const ataBounds = boundsOfPolygonsForTest(ataPolys);
    const src = {
      type: 'Feature',
      properties: {
        name: 'Antarctica', iso3: 'ATA', unit_id: 'u_6e421cb214e1',
        geometry_quality: 'full', geometry_source: 'real-original', snapshot_year: 2025,
        src_license: 'GADM academic/non-commercial'
      },
      geometry: ataGeometry
    };
    console.log(`ATA real fixture: bytes=${wkbBuf.length} sha256=${wkbSha} points=${decodedCounts.points} used=${ataCounts.points} downsampled=${sampled.downsampled}${sampled.downsampled ? ' stride=' + sampled.stride : ''}`);

    // 1) GeoJSON: exact original geometry (raw SHA-256) and properties.
    let geoBlob = await API.create(src, 'geojson', 'ata_global_2025');
    let geo = JSON.parse(await blobText(geoBlob));
    let geoGeom = geo.features[0].geometry;
    assert.equal(geoGeom.type, ataGeometry.type, 'ATA GeoJSON type');
    assert.equal(geoGeom.coordinates.length, ataPolys.length, 'ATA GeoJSON part count');
    assert.equal(sha256(JSON.stringify(geoGeom)), ataRawHash, 'ATA GeoJSON geometry raw SHA-256');
    assert.deepEqual(geo.features[0].properties, src.properties, 'ATA GeoJSON properties');
    console.log(`ATA geojson: bytes=${geoBlob.size} rssMB=${(process.memoryUsage().rss / 1048576).toFixed(0)}`);
    geoBlob = null; geo = null; geoGeom = null;

    // 2) GPKG: WKB double precision, srs_id 4326, exact original geometry hash.
    let gpkgBlob = await API.create(src, 'gpkg', 'ata_global_2025');
    let db = new SQL.Database(new Uint8Array(await gpkgBlob.arrayBuffer()));
    try {
      const gc = db.exec('SELECT geometry_type_name, srs_id FROM gpkg_geometry_columns')[0].values[0];
      assert.equal(Number(gc[1]), 4326, 'ATA GPKG srs_id');
      const wkbRow = db.exec('SELECT geom FROM features')[0].values[0][0];
      const parsed = parseWkb(wkbRow, 8);
      assert.equal(parsed.geom.type, ataGeometry.type, 'ATA GPKG type');
      assert.equal(sha256(JSON.stringify(parsed.geom)), ataRawHash, 'ATA GPKG geometry raw SHA-256');
      assert.equal(polygonsCounts(polygonsOf(parsed.geom)).points, ataCounts.points, 'ATA GPKG point count');
    } finally { db.close(); }
    console.log(`ATA gpkg: bytes=${gpkgBlob.size} rssMB=${(process.memoryUsage().rss / 1048576).toFixed(0)}`);
    gpkgBlob = null; db = null;

    // 3) SHP: all parts/points, Float64 coordinates (orientation-normalised hash), bbox.
    let shpBlob = await API.create(src, 'shp', 'ata_global_2025');
    let shpZip = parseStoredZip(Buffer.from(await shpBlob.arrayBuffer()));
    let shp = readShpPolygon(shpZip.get('ata_global_2025.shp'));
    assert.equal(shp.parts.length, ataCounts.rings, 'ATA SHP ring/part count');
    assert.equal(shp.pts.length, ataCounts.points, 'ATA SHP point count');
    let shpRings = shp.parts.map((start, i) => shp.pts.slice(start, i + 1 < shp.parts.length ? shp.parts[i + 1] : shp.pts.length));
    assert.equal(canonicalPolygonHash([shpRings]), canonicalPolygonHash(ataPolys), 'ATA SHP geometry canonical SHA-256');
    assert.deepEqual(shp.bbox, ataBounds, 'ATA SHP bbox');
    console.log(`ATA shp: bytes=${shpBlob.size} rssMB=${(process.memoryUsage().rss / 1048576).toFixed(0)}`);
    shpBlob = null; shpZip = null; shp = null; shpRings = null;

    // 4) SVG: metadata keeps complete original Float64 geometry; EPSG:8857 visual path.
    let svgBlob = await API.create(src, 'svg', 'ata_global_2025');
    let svgText = await blobText(svgBlob);
    let sm = svgMetadata(svgText);
    assert.equal(sm.source_crs, 'EPSG:4326', 'ATA SVG source CRS');
    assert.equal(sm.projection_crs, 'EPSG:8857', 'ATA SVG projection CRS');
    assert.match(sm.projection, /Equal Earth/, 'ATA SVG Equal Earth');
    assert.equal(sm.feature.geometry.type, ataGeometry.type, 'ATA SVG metadata type');
    assert.equal(sm.feature.geometry.coordinates.length, ataPolys.length, 'ATA SVG metadata part count');
    assert.equal(sha256(JSON.stringify(sm.feature.geometry)), ataRawHash, 'ATA SVG metadata original geometry raw SHA-256');
    assert.equal(sm.visual_path.projection.crs, 'EPSG:8857', 'ATA SVG visual projection');
    assert.equal(sm.visual_path.part_count, ataPolys.length, 'ATA SVG projected part_count');
    const ext = sandbox.GTAMAP_EQUAL_EARTH.EXTENT;
    const pb = sm.visual_path.projection.projected_bounds_metres;
    const spanFracX = (pb[2] - pb[0]) / (ext[2] - ext[0]);
    assert.ok(spanFracX > 0.55, 'ATA cross-seam/pole keeps full world-spanning extent: ' + spanFracX.toFixed(4));
    const pathD = /<path d="([^"]*)"/.exec(svgText)[1];
    const subpaths = (pathD.match(/M/g) || []).length;
    assert.equal(subpaths, sm.visual_path.ring_count, 'ATA SVG subpath count matches projected rings');
    assert.ok(Number.isFinite(sm.visual_path.projection.scale_px_per_metre) && sm.visual_path.projection.scale_px_per_metre > 0, 'ATA SVG finite fit scale');
    console.log(`ATA svg: bytes=${svgBlob.size} pathSubpaths=${subpaths} projectedPoints=${sm.visual_path.point_count} spanFracX=${spanFracX.toFixed(4)} rssMB=${(process.memoryUsage().rss / 1048576).toFixed(0)}`);
    svgBlob = null; svgText = null; sm = null;

    console.log(`ATA real fixture pass: sha256=${wkbSha} geometrySha256=${ataRawHash} parts=${ataCounts.parts} rings=${ataCounts.rings} points=${ataCounts.points} downsampled=${sampled.downsampled}`);
  } else {
    console.log('real ATA WKB fixture not provided (--ata-wkb=<path> or GTAMAP_EQE_ATA_WKB); skipped');
  }

  // 7. Large multi-part feature: no recursion/spread stack overflow or SQLite page limitation.
  const largePolygons = [];
  const bigRing = [];
  const BIG_N = 12000;
  for (let i = 0; i <= BIG_N; i++) {
    const a = 2 * Math.PI * (i % BIG_N) / BIG_N;
    bigRing.push([100.1234567890123 + Math.cos(a) * 5.123456789012345, 25.98765432109876 + Math.sin(a) * 4.987654321098765]);
  }
  largePolygons.push([bigRing]);
  const SMALL_PARTS = 100, SMALL_N = 200;
  for (let p = 0; p < SMALL_PARTS; p++) {
    const cx = 120.1 + (p % 10) * 0.5, cy = 25.9 + Math.floor(p / 10) * 0.5, r = 0.12;
    const ring = [];
    for (let i = 0; i <= SMALL_N; i++) {
      const a = 2 * Math.PI * (i % SMALL_N) / SMALL_N;
      ring.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.9]);
    }
    largePolygons.push([ring]);
  }
  const largeFeature = {
    type: 'Feature',
    properties: { name: 'large', unit_id: 'u_large', geometry_quality: 'full', geometry_source: 'test-large' },
    geometry: { type: 'MultiPolygon', coordinates: largePolygons }
  };
  const largePositions = (BIG_N + 1) + SMALL_PARTS * (SMALL_N + 1);
  const lgj = JSON.parse(await blobText(await API.create(largeFeature, 'geojson', 'large')));
  assert.equal(lgj.features[0].geometry.coordinates.reduce((n, p) => n + p.reduce((m, r) => m + r.length, 0), 0), largePositions);
  const lshpZip = parseStoredZip(Buffer.from(await (await API.create(largeFeature, 'shp', 'large')).arrayBuffer()));
  const lshp = readShpPolygon(lshpZip.get('large.shp'));
  assert.equal(lshp.parts.length, SMALL_PARTS + 1);
  assert.equal(lshp.pts.length, largePositions);
  let expectedWkbLen = 1 + 4 + 4;
  for (const poly of largePolygons) for (const ring of poly) expectedWkbLen += 4 + ring.length * 16;
  expectedWkbLen += largePolygons.length * (1 + 4 + 4);
  const lgpkgBlob = await API.create(largeFeature, 'gpkg', 'large');
  const ldb = new SQL.Database(new Uint8Array(await lgpkgBlob.arrayBuffer()));
  try {
    assert.equal(ldb.exec('PRAGMA integrity_check')[0].values[0][0], 'ok');
    const lgeom = ldb.exec('SELECT geom FROM features')[0].values[0][0];
    assert.equal(lgeom.length, 8 + expectedWkbLen);
    assert.equal(ldb.exec('SELECT length(geom) FROM features')[0].values[0][0], 8 + expectedWkbLen);
  } finally { ldb.close(); }

  // 8. Input feature must not be mutated by any exporter.
  assert.equal(JSON.stringify(feature), snapshot);

  console.log('feature-export tests: all checks passed');
}

main().catch(err => { console.error(err); process.exitCode = 1; });
