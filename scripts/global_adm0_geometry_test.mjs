#!/usr/bin/env node
// Regression and acceptance test for assets/js/global-adm0-geometry.js
// Run from the repository root with: node scripts/global_adm0_geometry_test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(here, '..');
const MODULE_PATH = path.join(site, 'assets/js/global-adm0-geometry.js');
const READER_PATH = path.join(site, 'assets/js/geo-parquet-reader.js');
const DEPS_ENTRY = path.join(site, 'assets/vendor/geo-parquet/entry-1.0.0.js');
const REAL_INDEX_PATH = path.join(site, 'assets/data/global-adm0/v1/index.json');
const CODE = fs.readFileSync(MODULE_PATH, 'utf8');
const READER_CODE = fs.readFileSync(READER_PATH, 'utf8');
const INDEX_URL = '/assets/data/global-adm0/v1/index.json';
const OFFICIAL_2025 = 'https://data.gtamapdata.org/data/packages/v1.1/global/2025/gtamap_adm0_2025.geoparquet';

function makeUnit(overrides = {}) {
  const iso3 = overrides.iso3 || 'ABW';
  const unit_id = overrides.unit_id || 'u_abw_1';
  const base = {
    iso3,
    unit_id,
    rowGroup: 0,
    rowWithinGroup: 0,
    geometryOffset: 3118,
    geometryLength: 10998,
    numValues: 1,
    properties: {
      unit_id,
      iso3,
      name: `Unit ${iso3}`,
      snapshot_year: '2025',
      political_view: 'international_default',
      src_id: `SRC-${iso3}-TEST`,
      src_name: 'Test source',
      src_url: 'https://example.invalid/source',
      src_license: 'Test licence',
      src_vintage: '2025',
      geom_origin: 'official_actual',
      disputed: false
    }
  };
  return {
    ...base,
    ...overrides,
    properties: overrides.properties === undefined ? base.properties : overrides.properties
  };
}

function makeIndex(units, year = 2025, entryOverrides = {}) {
  const entry = {
    url: OFFICIAL_2025,
    bytes: 1000000,
    sha256: 'a'.repeat(64),
    units,
    ...entryOverrides
  };
  return { v: 1, scope: 'CN_standard', years: { [String(year)]: entry } };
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

const DEFAULT_GEOMETRY = {
  type: 'Polygon',
  coordinates: [[
    [-70.12345678901234, 12.98765432109876],
    [-69.00000000000011, 12.98765432109876],
    [-69.00000000000011, 13.00000000000022],
    [-70.12345678901234, 13.00000000000022],
    [-70.12345678901234, 12.98765432109876]
  ]]
};

function createHarness(opts = {}) {
  const calls = [];
  const fetchLog = [];
  const reader = opts.reader === undefined ? {
    readGeometry(args) {
      calls.push(args);
      const g = opts.geometryFor ? opts.geometryFor(args) : DEFAULT_GEOMETRY;
      if (g instanceof Error) return Promise.reject(g);
      if (g && typeof g.then === 'function') return g;
      return Promise.resolve(g);
    }
  } : opts.reader;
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
    fetch: opts.fetch || makeFetch(opts.routes || {}, fetchLog),
    GTAMAP_PARQUET_READER: opts.noDecoder ? undefined : reader
  };
  sandbox.window = sandbox;
  sandbox.location = {
    hostname: 'gtamapdata.org',
    port: '',
    protocol: 'https:',
    href: 'https://gtamapdata.org/map',
    origin: 'https://gtamapdata.org'
  };
  if (opts.GTAMAP_PARQUET_DEPS) sandbox.GTAMAP_PARQUET_DEPS = opts.GTAMAP_PARQUET_DEPS;
  vm.createContext(sandbox);
  if (opts.withReader) {
    vm.runInContext(READER_CODE, sandbox, { filename: 'geo-parquet-reader.js' });
  }
  vm.runInContext(CODE, sandbox, { filename: 'global-adm0-geometry.js' });
  return { sandbox, api: sandbox.GTAMAP_GLOBAL_ADM0, calls, fetchLog };
}

function routeIndex(index) {
  return { [INDEX_URL]: index };
}

async function expectReject(promise, code) {
  let caught = null;
  try { await promise; } catch (err) { caught = err; }
  assert.ok(caught, 'expected rejection');
  if (code !== undefined) assert.equal(caught.code, code, `expected code ${code}, got ${caught.code}: ${caught.message}`);
  return caught;
}

async function testFullSuccess() {
  const unit = makeUnit();
  const index = makeIndex([unit], 2025, { bytes: 1000000, sha256: 'A'.repeat(64) });
  const h = createHarness({ routes: routeIndex(index) });
  const ctrl = new AbortController();
  const res = await h.api.getFeature({ iso3: 'abw', unit_id: 'u_abw_1', year: 2025, signal: ctrl.signal });

  assert.equal(res.quality, 'full');
  assert.equal(res.scope, 'CN_standard');
  assert.equal(res.sourceYear, 2025);
  assert.equal(res.requestedYear, 2025);
  assert.equal(res.exactYear, true);
  assert.equal(res.yearRule, 'exact_year');
  assert.equal(res.source, OFFICIAL_2025);
  assert.deepEqual(JSON.parse(JSON.stringify(res.sourceRange)), {
    url: OFFICIAL_2025,
    parquetStart: 0,
    parquetLength: 1000000,
    rowGroup: 0,
    geometryOffset: 3118,
    geometryLength: 10998,
    numValues: 1,
    rowWithinGroup: 0
  });
  assert.equal(res.feature.type, 'Feature');
  assert.equal(res.feature.id, 'u_abw_1');
  assert.equal(res.feature.properties.unit_id, 'u_abw_1');
  assert.equal(res.feature.properties.iso3, 'ABW');
  assert.equal(res.feature.properties.name, 'Unit ABW');
  assert.equal(res.feature.properties.level, 'ADM0');
  assert.equal(res.feature.properties.snapshot_year, '2025');
  assert.equal(res.feature.properties.sourceYear, 2025);
  assert.equal(res.feature.properties.requestedYear, 2025);
  assert.equal(res.feature.properties.exactYear, true);
  assert.equal(res.feature.properties.scope, 'CN_standard');
  assert.equal(res.feature.properties.geometry_quality, 'full');
  assert.equal(res.feature.properties.geometry_source, OFFICIAL_2025);
  assert.equal(res.feature.properties.political_view, 'international_default');
  assert.deepEqual(res.feature.geometry, DEFAULT_GEOMETRY);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].url, OFFICIAL_2025);
  assert.equal(h.calls[0].parquetStart, 0);
  assert.equal(h.calls[0].parquetLength, 1000000);
  assert.equal(h.calls[0].rowGroup, 0);
  assert.equal(h.calls[0].rowWithinGroup, 0);
  assert.equal(h.calls[0].geometryOffset, 3118);
  assert.equal(h.calls[0].geometryLength, 10998);
  assert.equal(h.calls[0].numValues, 1);
  assert.equal(h.calls[0].signal, ctrl.signal);
  assert.equal(h.calls[0].allowFooterFallback, undefined);
  assert.equal(h.fetchLog.length, 1);
  assert.equal(h.fetchLog[0].url, INDEX_URL);
  console.log('PASS full success: strict identity, exact year, official source, parquetStart=0, no truncation');
}

async function testMissingAndNoFallback() {
  const unit = makeUnit();
  const index = makeIndex([unit]);
  // Missing unit in an existing year.
  let h = createHarness({ routes: routeIndex(index) });
  let err = await expectReject(h.api.getFeature({ iso3: 'ABW', unit_id: 'u_missing', year: 2025 }), 'FEATURE_NOT_FOUND');
  assert.equal(h.calls.length, 0);
  assert.deepEqual(h.fetchLog.map(x => x.url), [INDEX_URL]);

  // Missing year must not fall back to another year or a country package.
  h = createHarness({ routes: routeIndex(index) });
  await expectReject(h.api.getFeature({ iso3: 'ABW', unit_id: 'u_abw_1', year: 2024 }), 'FEATURE_NOT_FOUND');
  assert.equal(h.calls.length, 0);
  assert.deepEqual(h.fetchLog.map(x => x.url), [INDEX_URL]);

  // Missing index route.
  h = createHarness({ routes: {} });
  await expectReject(h.api.getFeature({ iso3: 'ABW', unit_id: 'u_abw_1', year: 2025 }), 'INDEX_UNAVAILABLE');
  assert.equal(h.calls.length, 0);
  assert.deepEqual(h.fetchLog.map(x => x.url), [INDEX_URL]);

  // Bad request inputs.
  h = createHarness({ routes: routeIndex(index) });
  await expectReject(h.api.getFeature({ iso3: 'AB', unit_id: 'u_abw_1', year: 2025 }), 'BAD_REQUEST');
  await expectReject(h.api.getFeature({ iso3: 'ABW', unit_id: '', year: 2025 }), 'BAD_REQUEST');
  await expectReject(h.api.getFeature({ iso3: 'ABW', unit_id: 'u_abw_1', year: 2025.5 }), 'BAD_REQUEST');
  assert.equal(h.calls.length, 0);
  console.log('PASS missing unit/year/index and invalid requests; no implicit fallback');
}

async function testWrongScopeAndSource() {
  const unit = makeUnit();
  // Wrong index scope (country_native).
  let h = createHarness({ routes: routeIndex({ ...makeIndex([unit]), scope: 'country_native' }) });
  await expectReject(h.api.getFeature({ iso3: 'ABW', unit_id: 'u_abw_1', year: 2025 }), 'SCOPE_MISMATCH');
  assert.equal(h.calls.length, 0);
  assert.deepEqual(h.fetchLog.map(x => x.url), [INDEX_URL]);

  // Index entry tries to point at a country package ZIP.
  h = createHarness({
    routes: routeIndex(makeIndex([unit], 2025, {
      url: 'https://data.gtamapdata.org/data/packages/v1.1/countries/ABW.zip'
    }))
  });
  await expectReject(h.api.getFeature({ iso3: 'ABW', unit_id: 'u_abw_1', year: 2025 }), 'SOURCE_MISMATCH');
  assert.equal(h.calls.length, 0);
  assert.deepEqual(h.fetchLog.map(x => x.url), [INDEX_URL]);

  // Requested iso3 does not own this unit_id.
  h = createHarness({ routes: routeIndex(makeIndex([unit])) });
  await expectReject(h.api.getFeature({ iso3: 'USA', unit_id: 'u_abw_1', year: 2025 }), 'ISO3_MISMATCH');
  assert.equal(h.calls.length, 0);

  // Unit metadata year does not match index year.
  const wrongYearUnit = makeUnit({
    properties: { ...makeUnit().properties, snapshot_year: '2020' }
  });
  h = createHarness({ routes: routeIndex(makeIndex([wrongYearUnit])) });
  await expectReject(h.api.getFeature({ iso3: 'ABW', unit_id: 'u_abw_1', year: 2025 }), 'YEAR_MISMATCH');
  assert.equal(h.calls.length, 0);

  // Byte range outside the published file.
  const badRange = makeUnit({ geometryOffset: 999000, geometryLength: 5000 });
  h = createHarness({ routes: routeIndex(makeIndex([badRange])) });
  await expectReject(h.api.getFeature({ iso3: 'ABW', unit_id: 'u_abw_1', year: 2025 }), 'INDEX_INVALID');
  assert.equal(h.calls.length, 0);

  // Decoder missing on a valid in-budget unit fails explicitly.
  h = createHarness({ routes: routeIndex(makeIndex([unit])), noDecoder: true });
  await expectReject(h.api.getFeature({ iso3: 'ABW', unit_id: 'u_abw_1', year: 2025 }), 'DECODER_UNAVAILABLE');
  console.log('PASS wrong scope/source, identity mismatch, year mismatch, range bounds, missing decoder');
}

async function testBudgetDegrade() {
  const big = makeUnit({
    iso3: 'CAN',
    unit_id: 'u_can_big',
    rowGroup: 42,
    geometryOffset: 1000,
    geometryLength: 190 * 1024 * 1024,
    numValues: 1,
    properties: {
      unit_id: 'u_can_big',
      iso3: 'CAN',
      name: 'Canada',
      snapshot_year: '2025'
    }
  });
  const index = makeIndex([big], 2025, { bytes: 300 * 1024 * 1024 });
  const h = createHarness({ routes: routeIndex(index) });
  const res = await h.api.getFeature({ iso3: 'CAN', unit_id: 'u_can_big', year: 2025 });
  assert.notEqual(res.quality, 'full');
  assert.equal(res.quality, 'unavailable');
  assert.equal(res.scope, 'CN_standard');
  assert.equal(res.feature, null);
  assert.equal(res.degraded, true);
  assert.equal(res.degradedReason, 'GEOMETRY_BUDGET_EXCEEDED');
  assert.equal(res.skippedDecode, true);
  assert.equal(res.skippedReason, 'unit_geometry_budget_exceeded');
  assert.equal(res.limit, 'unitGeometryBytes');
  assert.equal(res.source, OFFICIAL_2025);
  assert.equal(res.sourceUrl, OFFICIAL_2025);
  assert.equal(res.officialUrl, OFFICIAL_2025);
  assert.equal(res.sourceYear, 2025);
  assert.equal(res.requestedYear, 2025);
  assert.equal(res.exactYear, true);
  assert.equal(res.geometryLength, 190 * 1024 * 1024);
  assert.equal(res.maxBytes, 24 * 1024 * 1024);
  assert.equal(res.sourceRange.url, OFFICIAL_2025);
  assert.equal(res.sourceRange.parquetStart, 0);
  assert.equal(h.calls.length, 0, 'over-budget unit must never call readGeometry');
  console.log('PASS over-budget unit explicitly degraded; no decode; official link retained');
}

async function testSerialization() {
  const abw = makeUnit();
  const nru = makeUnit({
    iso3: 'NRU',
    unit_id: 'u_nru_1',
    rowGroup: 10,
    properties: {
      unit_id: 'u_nru_1',
      iso3: 'NRU',
      name: 'Nauru',
      snapshot_year: '2025'
    }
  });
  const calls = [];
  let active = 0;
  let maxActive = 0;
  const reader = {
    readGeometry(args) {
      calls.push(args.url + '|' + args.geometryOffset);
      active += 1;
      if (active > maxActive) maxActive = active;
      return new Promise((resolve) => {
        setTimeout(() => {
          active -= 1;
          resolve(DEFAULT_GEOMETRY);
        }, 25);
      });
    }
  };
  const h = createHarness({ routes: routeIndex(makeIndex([abw, nru])), reader });
  const [r1, r2] = await Promise.all([
    h.api.getFeature({ iso3: 'ABW', unit_id: 'u_abw_1', year: 2025 }),
    h.api.getFeature({ iso3: 'NRU', unit_id: 'u_nru_1', year: 2025 })
  ]);
  assert.equal(r1.quality, 'full');
  assert.equal(r2.quality, 'full');
  assert.equal(maxActive, 1);
  assert.equal(calls.length, 2);
  assert.ok(calls[0].startsWith(OFFICIAL_2025 + '|3118'));
  assert.ok(calls[1].startsWith(OFFICIAL_2025 + '|3118'));
  console.log('PASS concurrent reads serialized (maxActive=1)');
}

async function testCancellation() {
  const unit = makeUnit();
  const index = makeIndex([unit]);

  // Pre-aborted signal: no fetch, no decoder.
  let h = createHarness({ routes: routeIndex(index) });
  const pre = new AbortController();
  pre.abort();
  let err = await expectReject(h.api.getFeature({ iso3: 'ABW', unit_id: 'u_abw_1', year: 2025, signal: pre.signal }), 'ABORT_ERR');
  assert.equal(err.name, 'AbortError');
  assert.equal(h.fetchLog.length, 0);
  assert.equal(h.calls.length, 0);

  // Abort during an active read: reader receives the signal and rejects; caller gets AbortError.
  const controller = new AbortController();
  let sawSignal = null;
  const reader = {
    readGeometry(args) {
      sawSignal = args.signal;
      return new Promise((resolve, reject) => {
        args.signal.addEventListener('abort', () => {
          const e = new Error('aborted');
          e.name = 'AbortError';
          reject(e);
        }, { once: true });
      });
    }
  };
  h = createHarness({ routes: routeIndex(index), reader });
  const pending = h.api.getFeature({ iso3: 'ABW', unit_id: 'u_abw_1', year: 2025, signal: controller.signal });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(sawSignal, controller.signal);
  controller.abort();
  err = await expectReject(pending, 'ABORT_ERR');
  assert.equal(err.name, 'AbortError');

  // Abort while queued behind an active read: queued call never invokes readGeometry.
  const c1 = new AbortController();
  const c2 = new AbortController();
  const started = [];
  let releaseFirst;
  const queueReader = {
    readGeometry(args) {
      started.push(args);
      if (started.length === 1) {
        return new Promise((resolve) => { releaseFirst = () => resolve(DEFAULT_GEOMETRY); });
      }
      return Promise.resolve(DEFAULT_GEOMETRY);
    }
  };
  h = createHarness({ routes: routeIndex(index), reader: queueReader });
  const p1 = h.api.getFeature({ iso3: 'ABW', unit_id: 'u_abw_1', year: 2025, signal: c1.signal });
  const p2 = h.api.getFeature({ iso3: 'ABW', unit_id: 'u_abw_1', year: 2025, signal: c2.signal });
  await new Promise((r) => setTimeout(r, 0));
  c2.abort();
  err = await expectReject(p2, 'ABORT_ERR');
  assert.equal(err.name, 'AbortError');
  assert.equal(started.length, 1, 'queued aborted call must not start');
  releaseFirst();
  const ok1 = await p1;
  assert.equal(ok1.quality, 'full');
  assert.equal(started.length, 1);
  console.log('PASS cancellation: pre-abort, in-flight abort, queued abort');
}

function loadRealIndexAndLightUnit() {
  if (!fs.existsSync(REAL_INDEX_PATH)) return null;
  const index = JSON.parse(fs.readFileSync(REAL_INDEX_PATH, 'utf8'));
  if (!index.years || !index.years['2025']) return null;
  const entry = index.years['2025'];
  const units = entry.units || [];
  const light = units.slice().sort((a, b) => a.geometryLength - b.geometryLength)[0];
  if (!light) return null;
  return { index, entry, light, year: 2025 };
}

async function testRealIndexInstance() {
  const real = loadRealIndexAndLightUnit();
  if (!real) {
    console.log('SKIP real index instance: real index not present');
    return;
  }
  const { index, entry, light, year } = real;
  assert.equal(index.v, 1);
  assert.equal(index.scope, 'CN_standard');
  assert.equal(entry.url, OFFICIAL_2025);
  assert.equal(String(light.properties.snapshot_year), String(year));

  // Real index instance, mocked decoder: verify identity + exact transmitted byte offsets.
  let h = createHarness({ routes: routeIndex(index) });
  let res = await h.api.getFeature({ iso3: light.iso3, unit_id: light.unit_id, year });
  assert.equal(res.quality, 'full');
  assert.equal(res.scope, 'CN_standard');
  assert.equal(res.exactYear, true);
  assert.equal(res.sourceYear, year);
  assert.equal(res.requestedYear, year);
  assert.equal(res.source, entry.url);
  assert.equal(res.feature.properties.unit_id, light.unit_id);
  assert.equal(res.feature.properties.iso3, light.iso3);
  assert.equal(res.feature.properties.scope, 'CN_standard');
  assert.equal(res.feature.properties.geometry_quality, 'full');
  assert.equal(res.feature.properties.geometry_source, entry.url);
  assert.equal(JSON.stringify(res.sourceRange), JSON.stringify({
    url: entry.url,
    parquetStart: 0,
    parquetLength: entry.bytes,
    rowGroup: light.rowGroup,
    geometryOffset: light.geometryOffset,
    geometryLength: light.geometryLength,
    numValues: light.numValues,
    rowWithinGroup: light.rowWithinGroup
  }));
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].url, entry.url);
  assert.equal(h.calls[0].parquetStart, 0);
  assert.equal(h.calls[0].parquetLength, entry.bytes);
  assert.equal(h.calls[0].rowGroup, light.rowGroup);
  assert.equal(h.calls[0].rowWithinGroup, light.rowWithinGroup);
  assert.equal(h.calls[0].geometryOffset, light.geometryOffset);
  assert.equal(h.calls[0].geometryLength, light.geometryLength);
  assert.equal(h.calls[0].numValues, light.numValues);

  // Real index instance negatives: wrong year, UID, ISO and scope never decode.
  h = createHarness({ routes: routeIndex(index) });
  await expectReject(h.api.getFeature({ iso3: light.iso3, unit_id: light.unit_id, year: 2024 }), 'FEATURE_NOT_FOUND');
  assert.equal(h.calls.length, 0);

  h = createHarness({ routes: routeIndex(index) });
  await expectReject(h.api.getFeature({ iso3: light.iso3, unit_id: light.unit_id + '_missing', year }), 'FEATURE_NOT_FOUND');
  assert.equal(h.calls.length, 0);

  const otherIso = light.iso3 === 'USA' ? 'CAN' : 'USA';
  h = createHarness({ routes: routeIndex(index) });
  await expectReject(h.api.getFeature({ iso3: otherIso, unit_id: light.unit_id, year }), 'ISO3_MISMATCH');
  assert.equal(h.calls.length, 0);

  const wrongScope = { ...index, scope: 'country_native' };
  h = createHarness({ routes: routeIndex(wrongScope) });
  await expectReject(h.api.getFeature({ iso3: light.iso3, unit_id: light.unit_id, year }), 'SCOPE_MISMATCH');
  assert.equal(h.calls.length, 0);

  console.log(`PASS real index instance ${light.iso3}/${light.unit_id}: year/UID/ISO/scope + offsets; negatives rejected`);
}

async function testLiveLightweightUnit() {
  const real = loadRealIndexAndLightUnit();
  if (!real) {
    console.log('SKIP live lightweight unit: real index not present');
    return;
  }
  const { index, entry, light, year } = real;
  const realFetch = globalThis.fetch.bind(globalThis);
  const deps = await import(pathToFileURL(DEPS_ENTRY).href);
  const fetchWrapper = async (url, opts) => {
    if (url === INDEX_URL) {
      return { ok: true, status: 200, json: async () => index };
    }
    return realFetch(url, opts);
  };
  const h = createHarness({
    fetch: fetchWrapper,
    reader: undefined,
    withReader: true,
    GTAMAP_PARQUET_DEPS: deps
  });
  assert.ok(h.sandbox.GTAMAP_PARQUET_READER, 'real reader loaded');
  const liveCalls = [];
  const realReader = h.sandbox.GTAMAP_PARQUET_READER;
  h.sandbox.GTAMAP_PARQUET_READER = {
    readGeometry(args) {
      liveCalls.push(args);
      return realReader.readGeometry(args);
    },
    clearCache: realReader.clearCache,
    cacheStats: realReader.cacheStats
  };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  let res;
  try {
    res = await h.api.getFeature({
      iso3: light.iso3,
      unit_id: light.unit_id,
      year,
      signal: ctrl.signal
    });
  } catch (err) {
    clearTimeout(timer);
    // Offline/network failures are reported as a skip; protocol/validation failures fail.
    const msg = String(err && err.message || err);
    if (err && (err.code === 'INDEX_UNAVAILABLE' || err.code === 'FETCH_FAILED' ||
        err.code === 'HTTP_ERROR' || /fetch failed|network|ENOTFOUND|EAI_AGAIN|timeout|aborted/i.test(msg))) {
      console.log('SKIP live lightweight unit: network unavailable (' + msg + ')');
      return;
    }
    throw err;
  }
  clearTimeout(timer);
  assert.equal(res.quality, 'full');
  assert.equal(res.scope, 'CN_standard');
  assert.equal(res.exactYear, true);
  assert.equal(res.requestedYear, year);
  assert.equal(res.sourceYear, year);
  assert.equal(res.source, entry.url);
  assert.equal(res.sourceRange.parquetStart, 0);
  assert.equal(res.sourceRange.parquetLength, entry.bytes);
  assert.equal(res.sourceRange.geometryLength, light.geometryLength);
  assert.equal(res.sourceRange.geometryOffset, light.geometryOffset);
  assert.equal(res.sourceRange.rowGroup, light.rowGroup);
  assert.equal(res.sourceRange.rowWithinGroup, light.rowWithinGroup);
  assert.equal(res.sourceRange.numValues, light.numValues);
  assert.equal(res.feature.properties.iso3, light.iso3);
  assert.equal(res.feature.properties.unit_id, light.unit_id);
  assert.equal(res.feature.properties.scope, 'CN_standard');
  assert.equal(res.feature.properties.geometry_quality, 'full');
  assert.equal(res.feature.properties.sourceYear, year);
  assert.equal(res.feature.properties.requestedYear, year);
  assert.equal(res.feature.properties.exactYear, true);
  assert.equal(liveCalls.length, 1);
  assert.equal(liveCalls[0].url, entry.url);
  assert.equal(liveCalls[0].parquetStart, 0);
  assert.equal(liveCalls[0].parquetLength, entry.bytes);
  assert.equal(liveCalls[0].rowGroup, light.rowGroup);
  assert.equal(liveCalls[0].rowWithinGroup, light.rowWithinGroup);
  assert.equal(liveCalls[0].geometryOffset, light.geometryOffset);
  assert.equal(liveCalls[0].geometryLength, light.geometryLength);
  assert.equal(liveCalls[0].numValues, light.numValues);
  assert.equal(liveCalls[0].signal, ctrl.signal);
  assert.ok(res.feature.geometry && (res.feature.geometry.type === 'Polygon' || res.feature.geometry.type === 'MultiPolygon'),
    'decoded lightweight unit geometry is polygon/multipolygon');
  assert.ok(Array.isArray(res.feature.geometry.coordinates) && res.feature.geometry.coordinates.length > 0);
  console.log(`PASS live lightweight unit ${light.iso3}/${light.unit_id} (${light.geometryLength} bytes) via real reader`);
}

async function main() {
  await testFullSuccess();
  await testMissingAndNoFallback();
  await testWrongScopeAndSource();
  await testBudgetDegrade();
  await testSerialization();
  await testCancellation();
  await testRealIndexInstance();
  await testLiveLightweightUnit();
  console.log('ALL GLOBAL ADM0 GEOMETRY TESTS PASSED');
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
