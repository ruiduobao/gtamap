// Dedicated regression test for assets/js/raw-geometry.js
// Run from the repository root with: node scripts/raw_geometry_test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(here, '..');
const MODULE_PATH = path.join(site, 'assets/js/raw-geometry.js');
const CODE = fs.readFileSync(MODULE_PATH, 'utf8');
const PROD_ZIP = 'https://data.gtamapdata.org/data/packages/v1.1/countries/BRA.zip';
const LOCAL_ZIP = 'http://127.0.0.1:28789/data/packages/v1.1/countries/BRA.zip';
const MANIFEST_URL = '/assets/data/raw-geometry/v1/index.json';
const GLOBAL_POLICY_URL = '/assets/data/global-detail-policy.json';

function manifest(extra = {}) {
  return {
    v: 1,
    crs: 'EPSG:4326',
    complete: true,
    shards: [
      { level: 'adm1', year: 2025, iso3: 'BRA', path: 'adm1/2025/BRA.json', bbox: [-74, -34, -34, 6] },
      { level: 'adm1', year: 2020, iso3: 'BRA', path: 'adm1/2020/BRA.json', bbox: [-74, -34, -34, 6] },
      { level: 'adm0', year: 2025, iso3: 'BRA', path: 'adm0/2025/BRA.json', bbox: [-74, -34, -34, 6] },
      { level: 'adm1', year: 2025, iso3: 'FJI', path: 'adm1/2025/FJI.json', bbox: [177, -20, -178, -15] }
    ],
    ...extra
  };
}

function braShard(level, year, extra = {}) {
  return {
    v: 1,
    level,
    year,
    iso3: 'BRA',
    zipUrl: 'https://evil.example/ignored.zip',
    parquetStart: 12345,
    parquetLength: 67890,
    memberCrc: 277726242,
    unitCount: 3,
    crs: 'EPSG:4326',
    compression: 'ZSTD',
    groups: [
      { rowGroup: 0, geometryOffset: 13000, geometryLength: 500, numValues: 2 },
      { rowGroup: 1, geometryOffset: 14000, geometryLength: 600, numValues: 1 }
    ],
    units: [
      { unit_id: 'u_bra_1', iso3: 'BRA', name: 'Unit 1', bbox: [-50, -20, -40, -10], g: 0, r: 0 },
      { unit_id: 'u_bra_2', iso3: 'BRA', name: 'Unit 2', bbox: [-45, -25, -35, -15], g: 0, r: 1 },
      { unit_id: 'u_bra_3', iso3: 'BRA', name: 'Unit 3', bbox: [-60, -30, -55, -25], g: 1, r: 0 }
    ],
    ...extra
  };
}

function fjiShard() {
  return {
    v: 1,
    level: 'adm1',
    year: 2025,
    iso3: 'FJI',
    parquetStart: 22222,
    parquetLength: 33333,
    crs: 'EPSG:4326',
    compression: 'ZSTD',
    groups: [{ rowGroup: 0, geometryOffset: 23000, geometryLength: 700, numValues: 1 }],
    units: [{ unit_id: 'u_fji_1', iso3: 'FJI', bbox: [177, -20, -178, -15], g: 0, r: 0 }]
  };
}

function bra2020Shard() {
  return {
    v: 1,
    level: 'adm1',
    year: 2020,
    iso3: 'BRA',
    parquetStart: 51234,
    parquetLength: 11111,
    crs: 'EPSG:4326',
    compression: 'ZSTD',
    groups: [{ rowGroup: 0, geometryOffset: 52000, geometryLength: 400, numValues: 1 }],
    units: [{ unit_id: 'u_bra_1', iso3: 'BRA', bbox: [-50, -20, -40, -10], g: 0, r: 0 }]
  };
}

function braAdm0Shard() {
  return {
    v: 1,
    level: 'adm0',
    year: 2025,
    iso3: 'BRA',
    parquetStart: 9000,
    parquetLength: 8000,
    crs: 'EPSG:4326',
    compression: 'ZSTD',
    groups: [{ rowGroup: 0, geometryOffset: 10000, geometryLength: 300, numValues: 1 }],
    units: [{ unit_id: 'u_bra_0', iso3: 'BRA', bbox: [-74, -34, -34, 6], g: 0, r: 0 }]
  };
}

function routes(overrides = {}) {
  const base = {
    [MANIFEST_URL]: manifest(),
    '/assets/data/raw-geometry/v1/adm1/2025/BRA.json': braShard('adm1', 2025),
    '/assets/data/raw-geometry/v1/adm1/2020/BRA.json': bra2020Shard(),
    '/assets/data/raw-geometry/v1/adm0/2025/BRA.json': braAdm0Shard(),
    '/assets/data/raw-geometry/v1/adm1/2025/FJI.json': fjiShard()
  };
  return { ...base, ...overrides };
}

function makeFetch(routeMap, log = []) {
  return async function fetch(url, opts) {
    log.push({ url, opts });
    const entry = routeMap[url];
    if (entry === undefined) {
      return { ok: false, status: 404, json: async () => { throw new Error('not found'); } };
    }
    if (entry instanceof Error) throw entry;
    if (typeof entry === 'function') return entry(url, opts);
    return { ok: true, status: 200, json: async () => entry };
  };
}

function createHarness(opts = {}) {
  const calls = [];
  const fetchLog = [];
  const decoderBehavior = opts.decoderBehavior || (() => {});
  const geometryFor = opts.geometryFor || ((args) => ({
    type: 'Polygon',
    coordinates: [[
      [-50.1234567890123, -20.9876543210987],
      [-40.0000000000001, -20.9876543210987],
      [-40.0000000000001, -10.0000000000002],
      [-50.1234567890123, -10.0000000000002],
      [-50.1234567890123, -20.9876543210987]
    ]]
  }));
  const reader = {
    readGeometry(args) {
      calls.push(args);
      decoderBehavior(args);
      const g = geometryFor(args);
      if (g instanceof Error) return Promise.reject(g);
      if (g && typeof g.then === 'function') return g;
      return Promise.resolve(g);
    }
  };
  const sandbox = {
    console,
    Promise,
    URL,
    setTimeout,
    clearTimeout,
    AbortController,
    DOMException,
    Map,
    Set,
    fetch: makeFetch(opts.routes || routes(), fetchLog),
    GTAMAP_PARQUET_READER: opts.noDecoder ? undefined : reader
  };
  sandbox.window = sandbox;
  const hostname = opts.hostname || 'gtamapdata.org';
  const port = opts.port ? String(opts.port) : '';
  const scheme = opts.scheme || (port ? 'http' : 'https');
  const hostWithPort = hostname + (port ? ':' + port : '');
  sandbox.location = {
    hostname,
    port,
    protocol: scheme + ':',
    href: `${scheme}://${hostWithPort}/map`,
    origin: `${scheme}://${hostWithPort}`
  };
  if (opts.config) sandbox.GTAMAP_RAW_GEOMETRY_CONFIG = opts.config;
  vm.createContext(sandbox);
  vm.runInContext(CODE, sandbox, { filename: 'raw-geometry.js' });
  return { sandbox, api: sandbox.GTAMAP_RAW_GEOMETRY, calls, fetchLog };
}

async function testCapabilitiesAndManifest() {
  const { api, sandbox } = createHarness();
  const before = api.capabilities();
  assert.equal(before.decoder, true);
  assert.equal(before.fullPrecision, true);
  assert.equal(before.production, true);
  assert.equal(before.indexLoaded, false);
  assert.equal(before.indexUrl, MANIFEST_URL);
  assert.equal(before.zipBase, 'https://data.gtamapdata.org/data/packages/v1.1/countries/');
  const res = await api.queryViewport({ level: 'adm1', year: 2025, bbox: [-48, -22, -42, -12] });
  assert.equal(res.type, 'FeatureCollection');
  assert.equal(res.quality, 'full');
  assert.equal(res.complete, true);
  assert.equal(res.features.length, 2);
  const after = api.capabilities();
  assert.equal(after.indexLoaded, true);
  assert.equal(after.indexComplete, true);
  assert.equal(after.indexShards, 4);
  assert.ok(sandbox.GTAMAP_RAW_GEOMETRY === api);
}

async function testViewportStrictFilteringAndArgs() {
  const { api, calls } = createHarness();
  const res = await api.queryViewport({ level: 'adm1', year: 2025, bbox: [-48, -22, -42, -12] });
  assert.deepEqual(Array.from(res.features, f => f.properties.unit_id).sort(), ['u_bra_1', 'u_bra_2']);
  assert.equal(calls.length, 2);
  const byUnit = Object.fromEntries(res.features.map(f => [f.properties.unit_id, f]));
  assert.equal(byUnit.u_bra_1.properties.iso3, 'BRA');
  assert.equal(byUnit.u_bra_1.properties.level, 'ADM1');
  assert.equal(byUnit.u_bra_1.properties.snapshot_year, 2025);
  assert.equal(byUnit.u_bra_1.properties.sourceYear, 2025);
  assert.equal(byUnit.u_bra_1.properties.requestedYear, 2025);
  assert.equal(byUnit.u_bra_1.properties.exactYear, true);
  assert.equal(byUnit.u_bra_1.properties.scope, 'country_native');
  assert.equal(byUnit.u_bra_1.properties.name, 'Unit 1');
  assert.equal(byUnit.u_bra_1.id, 'u_bra_1');
  assert.equal(res.requestedYear, 2025);
  assert.equal(res.scope, 'country_native');
  assert.equal(res.yearRule, 'max_le_requested');
  const c1 = calls.find(c => c.rowWithinGroup === 0);
  const c2 = calls.find(c => c.rowWithinGroup === 1);
  assert.equal(c1.url, PROD_ZIP);
  assert.equal(c1.parquetStart, 12345);
  assert.equal(c1.parquetLength, 67890);
  assert.equal(c1.rowGroup, 0);
  assert.equal(c1.geometryOffset, 13000);
  assert.equal(c1.geometryLength, 500);
  assert.equal(c1.numValues, 2);
  assert.equal(c2.url, PROD_ZIP);
  assert.equal(c2.rowWithinGroup, 1);
  // no coordinate rounding/simplification
  assert.deepEqual(byUnit.u_bra_1.geometry.coordinates, [[
    [-50.1234567890123, -20.9876543210987],
    [-40.0000000000001, -20.9876543210987],
    [-40.0000000000001, -10.0000000000002],
    [-50.1234567890123, -10.0000000000002],
    [-50.1234567890123, -20.9876543210987]
  ]]);
}

async function testYearStrictAndIso3() {
  const { api, calls } = createHarness();
  const res2020 = await api.queryViewport({ level: 'adm1', year: 2020, bbox: [-48, -22, -42, -12] });
  assert.equal(res2020.features.length, 1);
  assert.equal(res2020.features[0].properties.unit_id, 'u_bra_1');
  assert.equal(res2020.features[0].properties.snapshot_year, 2020);
  assert.equal(calls[0].parquetStart, 51234);
  assert.equal(calls[0].geometryOffset, 52000);

  const { api: api2, calls: calls2 } = createHarness();
  const resFji = await api2.queryViewport({ level: 'adm1', year: 2025, iso3: 'FJI', bbox: [178, -20, 180, -15] });
  assert.equal(resFji.features.length, 1);
  assert.equal(resFji.features[0].properties.unit_id, 'u_fji_1');
  assert.equal(resFji.features[0].properties.iso3, 'FJI');
  assert.equal(calls2.length, 1);
  assert.equal(calls2[0].url, 'https://data.gtamapdata.org/data/packages/v1.1/countries/FJI.zip');
  assert.equal(calls2[0].rowWithinGroup, 0);

  const resBra = await api2.queryViewport({ level: 'adm1', year: 2025, iso3: 'BRA', bbox: [178, -20, 180, -15] });
  assert.equal(resBra.features.length, 0);
  assert.equal(resBra.complete, true);
}

async function testAntimeridianAndBboxValidation() {
  const { api } = createHarness();
  assert.equal(api.__test.bboxIntersects([177, -20, -178, -15], [178, -20, 180, -15]), true);
  assert.equal(api.__test.bboxIntersects([177, -20, -178, -15], [-180, -20, -179, -15]), true);
  assert.equal(api.__test.bboxIntersects([177, -20, -178, -15], [0, -20, 10, -15]), false);
  await assert.rejects(() => api.queryViewport({ level: 'adm1', year: 2025, bbox: [0, 30, 10, 20] }), e => e.code === 'BAD_REQUEST');
  await assert.rejects(() => api.queryViewport({ level: 'adm9', year: 2025, bbox: [0, 0, 1, 1] }), e => e.code === 'BAD_REQUEST');
  await assert.rejects(() => api.queryViewport({ level: 'adm1', year: 2025, bbox: [0, 0, 181, 1] }), e => e.code === 'BAD_REQUEST');
}

async function testPartialDecodeCompleteness() {
  const { api } = createHarness({
    decoderBehavior(args) {
      if (args.rowWithinGroup === 1) throw new Error('simulated range failure');
    }
  });
  const res = await api.queryViewport({ level: 'adm1', year: 2025, bbox: [-48, -22, -42, -12] });
  assert.equal(res.quality, 'unavailable');
  assert.equal(res.complete, false);
  assert.equal(res.features.length, 1);
  assert.equal(res.features[0].properties.unit_id, 'u_bra_1');
  assert.ok(Array.isArray(res.errors));
  assert.equal(res.errors.length, 1);
  assert.equal(res.errors[0].code, 'DECODE_FAILED');
  assert.equal(res.errors[0].unit_id, 'u_bra_2');
}

async function testShardMismatchMakesIncomplete() {
  const bad = braShard('adm1', 2025, { year: 2024 });
  const { api } = createHarness({
    routes: routes({ '/assets/data/raw-geometry/v1/adm1/2025/BRA.json': bad })
  });
  const res = await api.queryViewport({ level: 'adm1', year: 2025, bbox: [-48, -22, -42, -12] });
  assert.equal(res.features.length, 0);
  assert.equal(res.complete, false);
  assert.equal(res.errors.length, 1);
  assert.match(res.errors[0].message, /mismatch/i);
}

async function testViewportLimitsAndExclude() {
  const dense = createHarness();
  const tooMany = await dense.api.queryViewport({
    level: 'adm1', year: 2025, bbox: [-48, -22, -42, -12], maxFeatures: 1
  });
  assert.equal(tooMany.features.length, 0);
  assert.equal(tooMany.complete, false);
  assert.equal(tooMany.tooDense, true);
  assert.equal(tooMany.quality, 'unavailable');
  assert.equal(tooMany.candidateCount, 2);
  assert.equal(dense.calls.length, 0);

  const heavy = createHarness();
  const tooHeavy = await heavy.api.queryViewport({
    level: 'adm1', year: 2025, bbox: [-48, -22, -42, -12], maxBytes: 999
  });
  assert.equal(tooHeavy.features.length, 0);
  assert.equal(tooHeavy.complete, false);
  assert.equal(tooHeavy.tooDense, true);
  assert.equal(tooHeavy.quality, 'unavailable');
  assert.equal(tooHeavy.geometryRequestBytes, 1000);
  assert.equal(tooHeavy.limit, 'maxBytes');
  assert.equal(heavy.calls.length, 0);

  const excluded = createHarness();
  const res = await excluded.api.queryViewport({
    level: 'adm1', year: 2025, bbox: [-80, -40, 180, 55], excludeIso3: ['FJI']
  });
  assert.equal(res.policyBlocked, true);
  assert.equal(res.complete, false);
  assert.equal(res.quality, 'unavailable');
  assert.equal(res.skippedDecode, true);
  assert.equal(res.features.length, 0);
  assert.equal(excluded.calls.length, 0);
  assert.ok(!excluded.fetchLog.some(x => x.url.endsWith('/FJI.json')));

  const partial = await excluded.api.queryViewport({
    level: 'adm1', year: 2025, bbox: [-80, -40, 180, 55], excludeIso3: ['FJI'],
    allowPartial: true
  });
  assert.equal(partial.policyBlocked, true);
  assert.equal(partial.complete, false);
  assert.equal(partial.quality, 'unavailable');
  assert.equal(partial.features.length, 3);
  assert.equal(excluded.calls.length, 3);
  assert.ok(partial.features.every(f => f.properties.iso3 === 'BRA'));
  assert.ok(excluded.calls.every(c => !c.url.endsWith('/FJI.zip')));
  assert.ok(!excluded.fetchLog.some(x => x.url.endsWith('/FJI.json')));

  const allExcluded = createHarness();
  const empty = await allExcluded.api.queryViewport({
    level: 'adm1', year: 2025, iso3: 'FJI', bbox: [178, -20, 180, -15], excludeIso3: ['fji']
  });
  assert.equal(empty.policyBlocked, true);
  assert.equal(empty.complete, false);
  assert.equal(empty.quality, 'unavailable');
  assert.equal(empty.features.length, 0);
  assert.equal(allExcluded.calls.length, 0);

  const noMatch = createHarness();
  const none = await noMatch.api.queryViewport({
    level: 'adm1', year: 2025, iso3: 'BRA', bbox: [0, 0, 1, 1]
  });
  assert.equal(none.features.length, 0);
  assert.equal(none.complete, true);
  assert.notEqual(none.quality, 'full');
  assert.equal(none.policyBlocked, false);
}

async function testPartialShardFailureSkipsDecodeByDefault() {
  const { api, calls } = createHarness({
    routes: routes({
      '/assets/data/raw-geometry/v1/adm1/2025/BRA.json': new Error('simulated BRA shard outage')
    })
  });
  const skipped = await api.queryViewport({
    level: 'adm1', year: 2025, bbox: [-80, -40, 180, 55]
  });
  assert.equal(skipped.features.length, 0);
  assert.equal(skipped.complete, false);
  assert.equal(skipped.quality, 'unavailable');
  assert.equal(skipped.skippedDecode, true);
  assert.equal(skipped.policyBlocked, false);
  assert.equal(skipped.errors.length, 1);
  assert.equal(calls.length, 0);

  const partial = await api.queryViewport({
    level: 'adm1', year: 2025, bbox: [-80, -40, 180, 55], explicitFullViewport: true
  });
  assert.equal(partial.features.length, 1);
  assert.equal(partial.features[0].properties.iso3, 'FJI');
  assert.equal(partial.complete, false);
  assert.equal(partial.quality, 'unavailable');
  assert.equal(partial.errors.length, 1);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.endsWith('/FJI.zip'));
}

async function testSensitiveCountryBBoxDoesNotBlockEuropeOrUS() {
  const tinyShard = (iso, bbox, unitId) => ({
    v: 1, level: 'adm1', year: 2025, iso3: iso,
    parquetStart: 1000, parquetLength: 500, crs: 'EPSG:4326', compression: 'ZSTD',
    groups: [{ rowGroup: 0, geometryOffset: 1100, geometryLength: 100, numValues: 1 }],
    units: [{ unit_id: unitId, iso3: iso, name: iso, bbox, g: 0, r: 0 }]
  });
  const doc = {
    v: 1, complete: true,
    files: [
      { path: 'adm1/2025/DEU.json', level: 'adm1', year: 2025, iso3: 'DEU', bbox: [5.8, 47.2, 15.1, 55.1] },
      { path: 'adm1/2025/USA.json', level: 'adm1', year: 2025, iso3: 'USA', bbox: [-125, 24, -66, 50] },
      { path: 'adm1/2025/CHN.json', level: 'adm1', year: 2025, iso3: 'CHN', bbox: [73, 18, 135, 54] }
    ]
  };
  const { api, calls, fetchLog } = createHarness({
    routes: routes({
      [MANIFEST_URL]: doc,
      '/assets/data/raw-geometry/v1/adm1/2025/DEU.json': tinyShard('DEU', [5.8, 47.2, 15.1, 55.1], 'u_deu'),
      '/assets/data/raw-geometry/v1/adm1/2025/USA.json': tinyShard('USA', [-125, 24, -66, 50], 'u_usa'),
      '/assets/data/raw-geometry/v1/adm1/2025/CHN.json': tinyShard('CHN', [73, 18, 135, 54], 'u_chn')
    })
  });
  const excludeIso3 = ['CHN', 'TWN', 'IND', 'JPN'];
  const eu = await api.queryViewport({ level: 'adm1', year: 2025, bbox: [6, 48, 12, 53], excludeIso3 });
  assert.equal(eu.policyBlocked, false);
  assert.equal(eu.complete, true);
  assert.equal(eu.quality, 'full');
  assert.equal(eu.features.length, 1);
  assert.equal(eu.features[0].properties.iso3, 'DEU');
  const us = await api.queryViewport({ level: 'adm1', year: 2025, bbox: [-120, 30, -80, 45], excludeIso3 });
  assert.equal(us.policyBlocked, false);
  assert.equal(us.complete, true);
  assert.equal(us.quality, 'full');
  assert.equal(us.features.length, 1);
  assert.equal(us.features[0].properties.iso3, 'USA');
  assert.equal(calls.length, 2);
  assert.ok(calls.every(c => !c.url.endsWith('/CHN.zip')));
  assert.ok(!fetchLog.some(x => x.url.endsWith('/CHN.json')));
}

async function testPointAndLineWkbArePassedThrough() {
  const shard = {
    v: 1, level: 'adm1', year: 2025, iso3: 'TST',
    parquetStart: 100, parquetLength: 200, crs: 'EPSG:4326', compression: 'ZSTD',
    groups: [{ rowGroup: 0, geometryOffset: 110, geometryLength: 50, numValues: 2 }],
    units: [
      { unit_id: 'u_pt', iso3: 'TST', name: 'Point unit', bbox: [10, 50, 10, 50], g: 0, r: 0 },
      { unit_id: 'u_line', iso3: 'TST', name: 'Line unit', bbox: [0, 0, 2, 2], g: 0, r: 1 }
    ]
  };
  const doc = {
    v: 1, complete: true,
    files: [{ path: 'adm1/2025/TST.json', level: 'adm1', year: 2025, iso3: 'TST', bbox: [0, 0, 10, 50] }]
  };
  const { api, calls } = createHarness({
    routes: routes({
      [MANIFEST_URL]: doc,
      '/assets/data/raw-geometry/v1/adm1/2025/TST.json': shard
    }),
    geometryFor(args) {
      if (args.rowWithinGroup === 0) return { type: 'Point', coordinates: [10.123456789, 50.987654321] };
      return { type: 'LineString', coordinates: [[0, 0], [1.123456789, 2.987654321]] };
    }
  });
  const res = await api.queryViewport({ level: 'adm1', year: 2025, bbox: [-1, -1, 11, 51] });
  assert.equal(res.complete, true);
  assert.equal(res.quality, 'full');
  assert.equal(res.features.length, 2);
  const point = res.features.find(f => f.geometry.type === 'Point');
  const line = res.features.find(f => f.geometry.type === 'LineString');
  assert.deepEqual(point.geometry.coordinates, [10.123456789, 50.987654321]);
  assert.deepEqual(line.geometry.coordinates, [[0, 0], [1.123456789, 2.987654321]]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].geometryOffset, 110);
  assert.equal(calls[1].geometryOffset, 110);
}

async function testFeatureProvenanceDefaultsAndOverrides() {
  const manifestDoc = {
    v: 1, complete: true,
    files: [{ path: 'adm1/2025/MDA.json', level: 'adm1', year: 2025, iso3: 'MDA', bbox: [26, 45, 31, 49] }]
  };
  const shard = {
    v: 1, level: 'adm1', year: 2025, iso3: 'MDA', memberCrc: 987654321, unitCount: 2,
    parquetStart: 100, parquetLength: 200, crs: 'EPSG:4326', compression: 'ZSTD',
    groups: [{ rowGroup: 0, geometryOffset: 110, geometryLength: 100, numValues: 2 }],
    units: [
      { unit_id: 'u_mda_1', iso3: 'MDA', name: 'MDA Unit 1', bbox: [26, 45, 28, 47], g: 0, r: 0 },
      { unit_id: 'u_mda_2', iso3: 'MDA', name: 'MDA Unit 2', bbox: [28, 47, 30, 49], g: 0, r: 1 }
    ]
  };
  const provenance = {
    v: 1, iso3: 'MDA', scope: 'country_native',
    sources: [
      {
        geom_origin: 'official_actual', src_vintage: '2025', src_id: 'SRC-MDA-A',
        src_name: 'MDA source A', src_url: 'https://example.test/mda-a',
        src_license: 'CC BY 4.0', date_precision: 'year', src_type: 'official', conf_grade: 'A',
        conf_note: 'Official geometry; no simplification.'
      },
      {
        geom_origin: 'dissolved_from_official', src_vintage: '2024', src_id: 'SRC-MDA-B',
        src_name: 'MDA source B', src_url: 'https://example.test/mda-b',
        src_license: 'Government open data', date_precision: 'year',
        src_type: 'official_via_aggregator', conf_grade: 'B',
        conf_note: 'Aggregated from the official source.'
      }
    ],
    snapshots: {
      'adm1/2025': { default: 0, overrides: { u_mda_2: 1 }, units: 2, memberCrc: 987654321 }
    }
  };
  const { api, calls, fetchLog } = createHarness({
    routes: routes({
      [MANIFEST_URL]: manifestDoc,
      '/assets/data/raw-geometry/v1/adm1/2025/MDA.json': shard,
      '/assets/data/feature-provenance/v1/MDA.json': provenance
    })
  });
  const res = await api.queryViewport({ level: 'adm1', year: 2025, bbox: [26, 45, 31, 49] });
  assert.equal(res.complete, true);
  assert.equal(res.features.length, 2);
  const defaultUnit = res.features.find(f => f.properties.unit_id === 'u_mda_1');
  const overrideUnit = res.features.find(f => f.properties.unit_id === 'u_mda_2');
  assert.equal(defaultUnit.properties.geom_origin, 'official_actual');
  assert.equal(defaultUnit.properties.src_id, 'SRC-MDA-A');
  assert.equal(defaultUnit.properties.src_name, 'MDA source A');
  assert.equal(defaultUnit.properties.src_url, 'https://example.test/mda-a');
  assert.equal(defaultUnit.properties.src_license, 'CC BY 4.0');
  assert.equal(defaultUnit.properties.src_vintage, '2025');
  assert.equal(defaultUnit.properties.date_precision, 'year');
  assert.equal(defaultUnit.properties.src_type, 'official');
  assert.equal(defaultUnit.properties.conf_grade, 'A');
  assert.equal(defaultUnit.properties.conf_note, 'Official geometry; no simplification.');
  assert.equal(overrideUnit.properties.geom_origin, 'dissolved_from_official');
  assert.equal(overrideUnit.properties.src_id, 'SRC-MDA-B');
  assert.equal(overrideUnit.properties.src_vintage, '2024');
  assert.equal(overrideUnit.properties.src_type, 'official_via_aggregator');
  assert.equal(overrideUnit.properties.conf_grade, 'B');
  assert.equal(overrideUnit.properties.conf_note, 'Aggregated from the official source.');
  assert.equal(overrideUnit.properties.snapshot_year, 2025);
  assert.equal(overrideUnit.properties.geometry_quality, 'full');
  const provenanceUrl = '/assets/data/feature-provenance/v1/MDA.json';
  assert.equal(fetchLog.filter(x => x.url === provenanceUrl).length, 1);

  const got = await api.getFeature({ unit_id: 'u_mda_2', level: 'adm1', year: 2025, iso3: 'MDA' });
  assert.equal(got.feature.properties.src_id, 'SRC-MDA-B');
  assert.equal(got.feature.properties.geom_origin, 'dissolved_from_official');
  assert.equal(got.feature.properties.snapshot_year, 2025);
  assert.equal(fetchLog.filter(x => x.url === provenanceUrl).length, 1);
  assert.equal(calls.length, 2);
}

async function testProvenanceMissingOrMismatchedKeepsGeometry() {
  const missing = createHarness();
  const noFile = await missing.api.queryViewport({ level: 'adm1', year: 2025, bbox: [-48, -22, -42, -12] });
  assert.equal(noFile.complete, true);
  assert.equal(noFile.quality, 'full');
  assert.equal(noFile.features.length, 2);
  assert.equal(noFile.features[0].properties.src_id, undefined);
  assert.equal(noFile.features[0].properties.geometry_quality, 'full');
  assert.equal(noFile.features[0].properties.snapshot_year, 2025);

  const badDoc = {
    v: 1, iso3: 'BRA', scope: 'country_native',
    sources: [{
      geom_origin: 'official_actual', src_vintage: '2025', src_id: 'SRC-WRONG',
      src_name: 'Wrong source', src_url: 'https://example.test/wrong', src_license: 'None',
      date_precision: 'year', src_type: 'official', conf_grade: 'D'
    }],
    snapshots: {
      'adm1/2025': { default: 0, overrides: {}, units: 999, memberCrc: 277726242 }
    }
  };
  const { api } = createHarness({
    routes: routes({ '/assets/data/feature-provenance/v1/BRA.json': badDoc })
  });
  const res = await api.queryViewport({ level: 'adm1', year: 2025, bbox: [-48, -22, -42, -12] });
  assert.equal(res.complete, true);
  assert.equal(res.features.length, 2);
  assert.equal(res.features[0].properties.src_id, undefined);
  assert.equal(res.features[0].properties.geom_origin, undefined);
  assert.equal(res.features[0].properties.snapshot_year, 2025);
  assert.equal(res.features[0].geometry.type, 'Polygon');
}

async function testGlobalViewPolicyFailureBlocksWithoutGeometry() {
  const { api, calls, fetchLog } = createHarness();
  const res = await api.queryViewport({
    level: 'adm1', year: 2025, bbox: [-48, -22, -42, -12], globalView: true
  });
  assert.equal(res.policyBlocked, true);
  assert.equal(res.globalViewBlocked, true);
  assert.equal(res.complete, false);
  assert.equal(res.quality, 'unavailable');
  assert.equal(res.skippedDecode, true);
  assert.equal(res.skippedReason, 'global_policy_unavailable');
  assert.equal(res.features.length, 0);
  assert.equal(calls.length, 0);
  assert.ok(fetchLog.some(x => x.url === GLOBAL_POLICY_URL));
  assert.ok(!fetchLog.some(x => x.url.endsWith('/BRA.json')));
}

async function testGlobalViewUnapprovedActualYearAndCrossLayerBlock() {
  const unapproved = createHarness({
    routes: routes({
      [GLOBAL_POLICY_URL]: { v: 1, allowed: { 'adm1/2025': ['DEU'] } }
    })
  });
  const blocked = await unapproved.api.queryViewport({
    level: 'adm1', year: 2025, bbox: [-48, -22, -42, -12], globalView: true
  });
  assert.equal(blocked.policyBlocked, true);
  assert.equal(blocked.globalViewBlocked, true);
  assert.equal(blocked.complete, false);
  assert.equal(blocked.quality, 'unavailable');
  assert.equal(blocked.skippedReason, 'global_policy_unapproved');
  assert.equal(blocked.features.length, 0);
  assert.equal(unapproved.calls.length, 0);
  assert.ok(!unapproved.fetchLog.some(x => x.url.endsWith('/BRA.json')));

  const luxManifest = {
    v: 1, complete: true,
    files: [{ path: 'adm1/2023/LUX.json', level: 'adm1', year: 2023, iso3: 'LUX', bbox: [5.7, 49.4, 6.5, 50.2] }]
  };
  const luxShard = {
    v: 1, level: 'adm1', year: 2023, iso3: 'LUX',
    parquetStart: 1000, parquetLength: 500, memberCrc: 11, unitCount: 1,
    crs: 'EPSG:4326', compression: 'ZSTD',
    groups: [{ rowGroup: 0, geometryOffset: 1100, geometryLength: 100, numValues: 1 }],
    units: [{ unit_id: 'u_lux_1', iso3: 'LUX', name: 'Luxembourg', bbox: [5.8, 49.5, 6.4, 50.1], g: 0, r: 0 }]
  };
  const wrongYear = createHarness({
    routes: routes({
      [MANIFEST_URL]: luxManifest,
      '/assets/data/raw-geometry/v1/adm1/2023/LUX.json': luxShard,
      [GLOBAL_POLICY_URL]: { v: 1, allowed: { 'adm1/2025': ['LUX'] } }
    })
  });
  const wrongYearRes = await wrongYear.api.queryViewport({
    level: 'adm1', year: 2025, bbox: [5, 49, 7, 51], globalView: true
  });
  assert.equal(wrongYearRes.globalViewBlocked, true);
  assert.equal(wrongYearRes.skippedReason, 'global_policy_unapproved');
  assert.equal(wrongYear.calls.length, 0);
  assert.ok(!wrongYear.fetchLog.some(x => x.url.endsWith('/LUX.json')));

  const fraManifest = {
    v: 1, complete: true,
    files: [{ path: 'adm0/2025/FRA.json', level: 'adm0', year: 2025, iso3: 'FRA', bbox: [-5, 41, 10, 51] }]
  };
  const fraShard = {
    v: 1, level: 'adm0', year: 2025, iso3: 'FRA',
    parquetStart: 2000, parquetLength: 500, memberCrc: 12, unitCount: 1,
    crs: 'EPSG:4326', compression: 'ZSTD',
    groups: [{ rowGroup: 0, geometryOffset: 2100, geometryLength: 100, numValues: 1 }],
    units: [{ unit_id: 'u_fra_shared', iso3: 'FRA', name: 'France', bbox: [-5, 41, 10, 51], g: 0, r: 0 }]
  };
  const crossLayer = createHarness({
    routes: routes({
      [MANIFEST_URL]: fraManifest,
      '/assets/data/raw-geometry/v1/adm0/2025/FRA.json': fraShard,
      [GLOBAL_POLICY_URL]: { v: 1, allowed: { 'adm1/2025': ['FRA'] } }
    })
  });
  const crossRes = await crossLayer.api.queryViewport({
    level: 'adm0', year: 2025, bbox: [-4, 42, 9, 50], globalView: true
  });
  assert.equal(crossRes.globalViewBlocked, true);
  assert.equal(crossRes.skippedReason, 'global_policy_unapproved');
  assert.equal(crossLayer.calls.length, 0);
  assert.ok(!crossLayer.fetchLog.some(x => x.url.endsWith('/FRA.json')));
}

async function testGlobalViewAllowedCountryLoads() {
  const { api, calls } = createHarness({
    routes: routes({
      [GLOBAL_POLICY_URL]: { v: 1, allowed: { 'adm1/2025': ['bra', 'DEU'] } }
    })
  });
  const res = await api.queryViewport({
    level: 'adm1', year: 2025, bbox: [-48, -22, -42, -12], globalView: true
  });
  assert.equal(res.policyBlocked, false);
  assert.equal(res.globalViewBlocked, false);
  assert.equal(res.complete, true);
  assert.equal(res.quality, 'full');
  assert.equal(res.features.length, 2);
  assert.equal(calls.length, 2);
}

async function testGlobalViewDoesNotAffectCountryOriginals() {
  const policy = { v: 1, allowed: { 'adm1/2025': ['DEU'] } };
  const { api, fetchLog } = createHarness({
    routes: routes({ [GLOBAL_POLICY_URL]: policy })
  });
  const direct = await api.getFeature({ unit_id: 'u_bra_2', level: 'adm1', year: 2025, iso3: 'BRA' });
  assert.equal(direct.sourceYear, 2025);
  assert.equal(direct.feature.properties.geometry_quality, 'full');
  const plain = await api.queryViewport({ level: 'adm1', year: 2025, bbox: [-48, -22, -42, -12] });
  assert.equal(plain.complete, true);
  assert.equal(plain.features.length, 2);
  assert.equal(fetchLog.filter(x => x.url === GLOBAL_POLICY_URL).length, 0);

  const luxManifest = {
    v: 1, complete: true,
    files: [{ path: 'adm1/2023/LUX.json', level: 'adm1', year: 2023, iso3: 'LUX', bbox: [5.7, 49.4, 6.5, 50.2] }]
  };
  const luxShard = {
    v: 1, level: 'adm1', year: 2023, iso3: 'LUX',
    parquetStart: 1000, parquetLength: 500, memberCrc: 11, unitCount: 1,
    crs: 'EPSG:4326', compression: 'ZSTD',
    groups: [{ rowGroup: 0, geometryOffset: 1100, geometryLength: 100, numValues: 1 }],
    units: [{ unit_id: 'u_lux_1', iso3: 'LUX', name: 'Luxembourg', bbox: [5.8, 49.5, 6.4, 50.1], g: 0, r: 0 }]
  };
  const crossYear = createHarness({
    routes: routes({
      [MANIFEST_URL]: luxManifest,
      '/assets/data/raw-geometry/v1/adm1/2023/LUX.json': luxShard,
      [GLOBAL_POLICY_URL]: policy
    })
  });
  const got = await crossYear.api.getFeature({ unit_id: 'u_lux_1', level: 'adm1', year: 2025, iso3: 'LUX' });
  assert.equal(got.sourceYear, 2023);
  assert.equal(got.exactYear, false);
  assert.equal(got.feature.properties.geometry_quality, 'full');
}

async function testGetFeature() {
  const { api, calls, fetchLog } = createHarness();
  const res = await api.getFeature({ unit_id: 'u_bra_2', level: 'adm1', year: 2025, iso3: 'bra' });
  assert.equal(res.quality, 'full');
  assert.equal(typeof res.source, 'string');
  assert.equal(res.source, PROD_ZIP);
  assert.equal(res.feature.id, 'u_bra_2');
  assert.equal(res.feature.properties.unit_id, 'u_bra_2');
  assert.equal(res.feature.properties.iso3, 'BRA');
  assert.equal(res.feature.properties.level, 'ADM1');
  assert.equal(res.feature.properties.snapshot_year, 2025);
  assert.equal(res.feature.properties.sourceYear, 2025);
  assert.equal(res.feature.properties.requestedYear, 2025);
  assert.equal(res.feature.properties.exactYear, true);
  assert.equal(res.feature.properties.scope, 'country_native');
  assert.equal(res.feature.properties.geometry_quality, 'full');
  assert.equal(res.feature.properties.geometry_source, PROD_ZIP);
  assert.equal(res.feature.properties.name, 'Unit 2');
  assert.equal(res.sourceYear, 2025);
  assert.equal(res.requestedYear, 2025);
  assert.equal(res.exactYear, true);
  assert.equal(res.scope, 'country_native');
  assert.equal(res.yearRule, 'exact_year');
  assert.equal(res.sourceRange.url, PROD_ZIP);
  assert.equal(res.sourceRange.parquetStart, 12345);
  assert.equal(res.sourceRange.parquetLength, 67890);
  assert.equal(res.sourceRange.rowGroup, 0);
  assert.equal(res.sourceRange.geometryOffset, 13000);
  assert.equal(res.sourceRange.geometryLength, 500);
  assert.equal(res.sourceRange.numValues, 2);
  assert.equal(res.sourceRange.rowWithinGroup, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].rowWithinGroup, 1);
  // A direct getFeature uses the manifest to select the actual shard year.
  assert.equal(fetchLog.filter(x => x.url === MANIFEST_URL).length, 1);

  const res2020 = await api.getFeature({ unit_id: 'u_bra_1', level: 'adm1', year: 2020, iso3: 'BRA' });
  assert.equal(res2020.feature.properties.snapshot_year, 2020);
  assert.equal(res2020.sourceRange.parquetStart, 51234);
  assert.equal(res2020.sourceRange.geometryOffset, 52000);

  const res2021 = await api.getFeature({ unit_id: 'u_bra_1', level: 'adm1', year: 2021, iso3: 'BRA' });
  assert.equal(res2021.sourceYear, 2020);
  assert.equal(res2021.requestedYear, 2021);
  assert.equal(res2021.exactYear, false);
  assert.equal(res2021.yearRule, 'max_le_requested');
  assert.equal(res2021.feature.properties.snapshot_year, 2020);
  assert.equal(res2021.feature.properties.requestedYear, 2021);
  assert.equal(res2021.feature.properties.exactYear, false);
  assert.equal(res2021.sourceRange.parquetStart, 51234);

  const explicit = await api.getFeature({ unit_id: 'u_bra_1', level: 'adm1', year: 2025, iso3: 'BRA', geom_year: 2020 });
  assert.equal(explicit.sourceYear, 2020);
  assert.equal(explicit.requestedYear, 2025);
  assert.equal(explicit.exactYear, false);
  assert.equal(explicit.yearRule, 'explicit_geom_year');
  assert.equal(explicit.geomYear, 2020);
  assert.equal(explicit.sourceRange.parquetStart, 51234);

  const vintage = await api.getFeature({ unit_id: 'u_bra_1', level: 'adm1', year: 2025, iso3: 'BRA', vintage_year: 2020 });
  assert.equal(vintage.sourceYear, 2020);
  assert.equal(vintage.yearRule, 'explicit_vintage_year');
  assert.equal(vintage.vintageYear, 2020);

  const missingExplicit = await api.getFeature({ unit_id: 'u_bra_1', level: 'adm1', year: 2021, iso3: 'BRA', geom_year: 2021 });
  assert.equal(missingExplicit.sourceYear, 2020);
  assert.equal(missingExplicit.requestedYear, 2021);
  assert.equal(missingExplicit.exactYear, false);
  assert.equal(missingExplicit.yearRule, 'max_le_requested');
  assert.equal(missingExplicit.sourceRange.parquetStart, 51234);

  const futureExplicit = await api.getFeature({ unit_id: 'u_bra_1', level: 'adm1', year: 2025, iso3: 'BRA', geom_year: 2026 });
  assert.equal(futureExplicit.sourceYear, 2025);
  assert.equal(futureExplicit.requestedYear, 2025);
  assert.equal(futureExplicit.exactYear, true);
  assert.equal(futureExplicit.yearRule, 'exact_year');
  assert.equal(futureExplicit.geomYear, undefined);
  await assert.rejects(
    () => api.getFeature({ unit_id: 'u_missing', level: 'adm1', year: 2025, iso3: 'BRA' }),
    e => e.code === 'FEATURE_NOT_FOUND'
  );
}

async function testManifestShapeAndLatestYear() {
  const manifestDoc = {
    v: 1,
    crs: 'EPSG:4326',
    indexBase: 'assets/data/raw-geometry/v1/',
    levels: { adm1: { years: [2023, 2025], countries: 2, files: 2, units: 2 } },
    countries: {
      BRA: { name: 'Brazil', levels: { adm1: { years: [2025], files: { 2025: 'adm1/2025/BRA.json' }, units: 1, bbox: [-74, -34, -34, 6] } } },
      LUX: { name: 'Luxembourg', levels: { adm1: { years: [2023], files: { 2023: 'adm1/2023/LUX.json' }, units: 1, bbox: [5.7, 49.4, 6.5, 50.2] } } }
    },
    files: [
      { path: 'adm1/2025/BRA.json', level: 'adm1', year: 2025, iso3: 'BRA', units: 1, bytes: 10, bbox: [-74, -34, -34, 6] },
      { path: 'adm1/2023/LUX.json', level: 'adm1', year: 2023, iso3: 'LUX', units: 1, bytes: 10, bbox: [5.7, 49.4, 6.5, 50.2] }
    ]
  };
  const luxShard = {
    v: 1, level: 'adm1', year: 2023, iso3: 'LUX', name: 'Luxembourg',
    parquetStart: 7000, parquetLength: 8000, crs: 'EPSG:4326', compression: 'ZSTD',
    groups: [{ rowGroup: 0, geometryOffset: 7100, geometryLength: 200, numValues: 1 }],
    units: [{ unit_id: 'u_lux_1', iso3: 'LUX', name: 'Luxembourg', bbox: [5.8, 49.5, 6.4, 50.1], g: 0, r: 0 }]
  };
  const { api, calls, fetchLog } = createHarness({
    routes: routes({
      [MANIFEST_URL]: manifestDoc,
      '/assets/data/raw-geometry/v1/adm1/2023/LUX.json': luxShard
    })
  });
  const res = await api.queryViewport({ level: 'adm1', year: 2025, bbox: [-80, -40, 10, 55] });
  assert.equal(res.features.length, 4);
  assert.equal(res.complete, true);
  assert.equal(res.quality, 'full');
  assert.equal(res.requestedYear, 2025);
  assert.equal(res.scope, 'country_native');
  assert.equal(res.yearRule, 'max_le_requested');
  assert.deepEqual(Array.from(res.sourceYears), [2023, 2025]);
  const lux = res.features.find(f => f.properties.iso3 === 'LUX');
  const bra = res.features.find(f => f.properties.iso3 === 'BRA');
  assert.equal(lux.properties.sourceYear, 2023);
  assert.equal(lux.properties.requestedYear, 2025);
  assert.equal(lux.properties.exactYear, false);
  assert.equal(lux.properties.snapshot_year, 2023);
  assert.equal(lux.properties.name, 'Luxembourg');
  assert.equal(lux.properties.scope, 'country_native');
  assert.equal(bra.properties.sourceYear, 2025);
  assert.equal(bra.properties.exactYear, true);
  // LUX has no 2025 shard; its 2023 geometry must be reported as 2023, not 2025.
  const luxCall = calls.find(c => c.url.endsWith('/LUX.zip'));
  assert.ok(luxCall);
  assert.equal(luxCall.parquetStart, 7000);
  assert.equal(luxCall.geometryOffset, 7100);

  const got = await api.getFeature({ unit_id: 'u_lux_1', level: 'adm1', year: 2025, iso3: 'LUX' });
  assert.equal(got.sourceYear, 2023);
  assert.equal(got.requestedYear, 2025);
  assert.equal(got.exactYear, false);
  assert.equal(got.yearRule, 'max_le_requested');
  assert.equal(got.scope, 'country_native');
  assert.equal(got.feature.properties.sourceYear, 2023);
  assert.equal(got.feature.properties.exactYear, false);
  assert.equal(got.feature.properties.geometry_quality, 'full');
  assert.equal(got.feature.properties.geometry_source, 'https://data.gtamapdata.org/data/packages/v1.1/countries/LUX.zip');
  assert.equal(got.feature.properties.scope, 'country_native');
  assert.ok(!fetchLog.some(x => x.url.endsWith('/adm1/2025/LUX.json')));

  const gotFallback = await api.getFeature({
    unit_id: 'u_lux_1', level: 'adm1', year: 2025, iso3: 'LUX', geom_year: 2024
  });
  assert.equal(gotFallback.sourceYear, 2023);
  assert.equal(gotFallback.requestedYear, 2025);
  assert.equal(gotFallback.exactYear, false);
  assert.equal(gotFallback.yearRule, 'max_le_requested');
  assert.ok(!fetchLog.some(x => x.url.endsWith('/adm1/2024/LUX.json')));
}

async function testGetFeatureExactShardFallbackWhenManifestUnavailable() {
  const { api, calls, fetchLog } = createHarness({
    routes: routes({ [MANIFEST_URL]: new Error('simulated manifest outage') })
  });
  const res = await api.getFeature({ unit_id: 'u_bra_2', level: 'adm1', year: 2025, iso3: 'BRA' });
  assert.equal(res.sourceYear, 2025);
  assert.equal(res.requestedYear, 2025);
  assert.equal(res.exactYear, true);
  assert.equal(res.sourceRange.parquetStart, 12345);
  assert.equal(res.feature.properties.geometry_quality, 'full');
  assert.equal(res.feature.properties.geometry_source, PROD_ZIP);
  assert.equal(calls.length, 1);
  assert.ok(fetchLog.some(x => x.url === MANIFEST_URL));
}

async function testGetFeatureWithoutIso3SearchesShards() {
  const { api, fetchLog } = createHarness();
  const res = await api.getFeature({ unit_id: 'u_bra_2', level: 'adm1', year: 2025 });
  assert.equal(res.feature.properties.iso3, 'BRA');
  assert.equal(res.source, PROD_ZIP);
  assert.ok(fetchLog.some(x => x.url === MANIFEST_URL));
  assert.ok(fetchLog.some(x => x.url.endsWith('/adm1/2025/BRA.json')));
  assert.ok(fetchLog.some(x => x.url.endsWith('/adm1/2025/FJI.json')));
}

async function testLocalMirrorAndProductionLock() {
  const local = createHarness({ hostname: 'localhost' });
  const localRes = await local.api.getFeature({ unit_id: 'u_bra_2', level: 'adm1', year: 2025, iso3: 'BRA' });
  assert.equal(localRes.source, LOCAL_ZIP);
  assert.equal(local.api.capabilities().localMirror, true);
  assert.equal(local.api.capabilities().production, false);
  assert.equal(local.api.capabilities().zipBase, 'http://127.0.0.1:28789/data/packages/v1.1/countries/');

  const prod = createHarness({ hostname: 'gtamapdata.org', config: { dataBase: 'https://evil.example/', localDataBase: 'https://evil.example/local/' } });
  const prodRes = await prod.api.getFeature({ unit_id: 'u_bra_2', level: 'adm1', year: 2025, iso3: 'BRA' });
  assert.equal(prodRes.source, PROD_ZIP);
  assert.equal(prod.api.capabilities().zipBase, 'https://data.gtamapdata.org/data/packages/v1.1/countries/');
}

async function testLocalPreviewDataBaseByPort() {
  const standalone = createHarness({ hostname: 'localhost', port: '8099' });
  const standaloneRes = await standalone.api.getFeature({ unit_id: 'u_bra_2', level: 'adm1', year: 2025, iso3: 'BRA' });
  assert.equal(standaloneRes.source, 'http://localhost:8099/data/countries/BRA.zip');
  assert.equal(standalone.calls[0].url, 'http://localhost:8099/data/countries/BRA.zip');
  assert.equal(standalone.api.capabilities().zipBase, 'http://localhost:8099/data/countries/');

  const wrangler = createHarness({ hostname: 'localhost', port: '28790' });
  const wranglerRes = await wrangler.api.getFeature({ unit_id: 'u_bra_2', level: 'adm1', year: 2025, iso3: 'BRA' });
  assert.equal(wranglerRes.source, 'http://127.0.0.1:28789/data/packages/v1.1/countries/BRA.zip');
  assert.equal(wrangler.calls[0].url, 'http://127.0.0.1:28789/data/packages/v1.1/countries/BRA.zip');

  const prod = createHarness({ hostname: 'gtamapdata.org', port: '8099' });
  const prodRes = await prod.api.getFeature({ unit_id: 'u_bra_2', level: 'adm1', year: 2025, iso3: 'BRA' });
  assert.equal(prodRes.source, PROD_ZIP);
  assert.equal(prod.calls[0].url, PROD_ZIP);
}

async function testAbortAndDecoderMissing() {
  const { api } = createHarness({
    geometryFor(args) {
      if (args.rowWithinGroup === 0) return new Promise(() => {}); // never resolves
      return { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] };
    }
  });
  const ctrl = new AbortController();
  const p = api.queryViewport({ level: 'adm1', year: 2025, bbox: [-48, -22, -42, -12], signal: ctrl.signal });
  setTimeout(() => ctrl.abort(), 10);
  await assert.rejects(() => p, e => e.name === 'AbortError');

  const { api: noDecoder } = createHarness({ noDecoder: true });
  await assert.rejects(
    () => noDecoder.queryViewport({ level: 'adm1', year: 2025, bbox: [-48, -22, -42, -12] }),
    e => e.code === 'DECODER_UNAVAILABLE'
  );
  await assert.rejects(
    () => noDecoder.getFeature({ unit_id: 'u_bra_2', level: 'adm1', year: 2025, iso3: 'BRA' }),
    e => e.code === 'DECODER_UNAVAILABLE'
  );
}

async function testConcurrencyCap() {
  let active = 0;
  let peak = 0;
  const { api } = createHarness({
    config: { maxConcurrent: 2 },
    geometryFor(args) {
      active++;
      peak = Math.max(peak, active);
      return new Promise(resolve => setTimeout(() => {
        active--;
        resolve({ type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] });
      }, 15));
    }
  });
  const res = await api.queryViewport({ level: 'adm1', year: 2025, iso3: 'BRA', bbox: [-100, -80, 100, 80] });
  assert.equal(res.features.length, 3);
  assert.ok(peak <= 2, `peak concurrency ${peak} exceeded 2`);
}

async function main() {
  const tests = [
    testCapabilitiesAndManifest,
    testViewportStrictFilteringAndArgs,
    testYearStrictAndIso3,
    testAntimeridianAndBboxValidation,
    testPartialDecodeCompleteness,
    testShardMismatchMakesIncomplete,
    testViewportLimitsAndExclude,
    testPartialShardFailureSkipsDecodeByDefault,
    testSensitiveCountryBBoxDoesNotBlockEuropeOrUS,
    testPointAndLineWkbArePassedThrough,
    testFeatureProvenanceDefaultsAndOverrides,
    testProvenanceMissingOrMismatchedKeepsGeometry,
    testGlobalViewPolicyFailureBlocksWithoutGeometry,
    testGlobalViewUnapprovedActualYearAndCrossLayerBlock,
    testGlobalViewAllowedCountryLoads,
    testGlobalViewDoesNotAffectCountryOriginals,
    testGetFeature,
    testGetFeatureExactShardFallbackWhenManifestUnavailable,
    testManifestShapeAndLatestYear,
    testGetFeatureWithoutIso3SearchesShards,
    testLocalMirrorAndProductionLock,
    testLocalPreviewDataBaseByPort,
    testAbortAndDecoderMissing,
    testConcurrencyCap
  ];
  for (const t of tests) {
    console.log('run -', t.name);
    try {
      await t();
    } catch (err) {
      throw new Error(t.name + ': ' + (err && err.message ? err.message : String(err)));
    }
    console.log('ok -', t.name);
  }
  console.log(`\n${tests.length} tests passed`);
  return tests.length;
}

export { main };

if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('/raw_geometry_test.mjs')) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
