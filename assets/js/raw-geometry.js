/* ==========================================================================
   GTAmap — full-resolution geometry loader / 原始精度几何加载器
   Contract:
     window.GTAMAP_RAW_GEOMETRY.capabilities()
     window.GTAMAP_RAW_GEOMETRY.queryViewport({level, year, bbox, iso3?, signal?})
     window.GTAMAP_RAW_GEOMETRY.getFeature({unit_id, level, year, iso3?, signal?})

   Source: public country ZIP packages on data.gtamapdata.org. The ZIP member
   is a GeoParquet file; A28's window.GTAMAP_PARQUET_READER reads the exact
   byte range and returns the original WKB geometry. This module never
   simplifies, clips, rounds, or substitutes web-map GeoJSON.
   ========================================================================== */
(function (global) {
  'use strict';

  var VERSION = '20261217-raw1';
  var DATA_BASE = 'https://data.gtamapdata.org/data/packages/v1.1/';
  var LOCAL_DATA_BASE = 'http://127.0.0.1:28789/data/packages/v1.1/';
  var INDEX_ROOT = '/assets/data/raw-geometry/v1/';
  var PROVENANCE_ROOT = '/assets/data/feature-provenance/v1/';
  var GLOBAL_DETAIL_POLICY_URL = '/assets/data/global-detail-policy.json';
  var MAX_PROVENANCE_CACHE = 24;
  var PROVENANCE_FIELDS = [
    'geom_origin', 'src_vintage', 'src_id', 'src_name', 'src_url',
    'src_license', 'date_precision', 'src_type', 'conf_grade', 'conf_note'
  ];
  var MANIFEST_NAME = 'index.json';
  var PROD_HOSTS = { 'gtamapdata.org': true, 'www.gtamapdata.org': true };
  var GEOMETRY_TYPES = {
    Point: true, MultiPoint: true, LineString: true, MultiLineString: true,
    Polygon: true, MultiPolygon: true, GeometryCollection: true
  };
  var MAX_CONCURRENT_DEFAULT = 4;
  var MAX_INDEX_CONCURRENT = 6;
  var MAX_GEOMETRY_CACHE = 512;
  var MAX_GEOMETRY_CACHE_BYTES = 64 * 1024 * 1024;
  var MAX_GEOMETRY_CACHE_ITEM_BYTES = 16 * 1024 * 1024;

  var manifestPromise = null;
  var manifestState = null;
  var shardCache = new Map();
  var geometryCache = new Map();
  var geometryCacheBytes = 0;
  var provenanceCache = new Map();
  var provenancePromises = new Map();

  function cfg() {
    var c = global.GTAMAP_RAW_GEOMETRY_CONFIG;
    return (c && typeof c === 'object') ? c : {};
  }

  function hostname() {
    try {
      return String((global.location && global.location.hostname) || '').toLowerCase();
    } catch (e) {
      return '';
    }
  }

  function isLocalHost() {
    var h = hostname();
    return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
  }

  function isProdHost() {
    return PROD_HOSTS[hostname()] === true;
  }

  function normalizeBase(base) {
    var s = String(base || '');
    if (!s) return '';
    return s.replace(/\/+$/, '') + '/';
  }

  function localPagePort() {
    try {
      return String((global.location && global.location.port) || '');
    } catch (e) {
      return '';
    }
  }

  function localOrigin() {
    try {
      var loc = global.location || {};
      if (loc.origin) return String(loc.origin);
      var scheme = loc.protocol || 'http:';
      var host = loc.hostname || '';
      var port = loc.port ? ':' + loc.port : '';
      return host ? scheme + '//' + host + port : '';
    } catch (e) {
      return '';
    }
  }

  function localDataBase() {
    var c = cfg();
    if (c.localDataBase) return normalizeBase(c.localDataBase);
    // The standalone Node preview (port 8099) serves country ZIPs from the
    // same origin at /data/countries/. Wrangler previews keep the 28789 mirror.
    if (localPagePort() === '8099') {
      var origin = localOrigin();
      if (origin) return normalizeBase(origin + '/data/');
    }
    return normalizeBase(LOCAL_DATA_BASE);
  }

  function dataBase() {
    var c = cfg();
    if (isLocalHost()) return localDataBase();
    if (isProdHost()) return DATA_BASE;
    return normalizeBase(c.dataBase || DATA_BASE);
  }

  function zipBase() {
    return dataBase() + 'countries/';
  }

  function indexRoot() {
    var c = cfg();
    var root = String(c.indexRoot || INDEX_ROOT);
    if (root.charAt(0) !== '/' && !/^https?:\/\//i.test(root)) root = '/' + root;
    return normalizeBase(root);
  }

  function manifestUrl() {
    var c = cfg();
    if (c.indexUrl) return resolveIndexPath(c.indexUrl);
    return indexRoot() + MANIFEST_NAME;
  }

  function resolveIndexPath(path) {
    var s = String(path || '');
    if (/^https?:\/\//i.test(s)) return s;
    if (s.charAt(0) === '/') return s;
    if (s.indexOf('assets/data/raw-geometry/') === 0) return '/' + s;
    return indexRoot() + s.replace(/^\.?\//, '');
  }

  function provenanceRoot() {
    var c = cfg();
    var root = String(c.provenanceRoot || PROVENANCE_ROOT);
    if (root.charAt(0) !== '/' && !/^https?:\/\//i.test(root)) root = '/' + root;
    return normalizeBase(root);
  }

  function provenanceUrl(iso3) {
    return provenanceRoot() + normIso(iso3) + '.json';
  }

  function normalizeProvenanceDoc(raw, iso) {
    if (!raw || typeof raw !== 'object') return null;
    if (Number(raw.v) !== 1) return null;
    if (normIso(raw.iso3) !== iso) return null;
    if (raw.scope && String(raw.scope) !== 'country_native') return null;
    if (!Array.isArray(raw.sources) || !raw.sources.length) return null;
    if (!raw.snapshots || typeof raw.snapshots !== 'object' || Array.isArray(raw.snapshots)) return null;
    return raw;
  }

  function cacheProvenanceDoc(iso, doc) {
    if (provenanceCache.has(iso)) provenanceCache.delete(iso);
    provenanceCache.set(iso, doc);
    while (provenanceCache.size > MAX_PROVENANCE_CACHE) {
      var first = provenanceCache.keys().next();
      if (first.done) break;
      provenanceCache.delete(first.value);
    }
  }

  function loadProvenance(iso3, signal) {
    var iso = normIso(iso3);
    if (!iso) return Promise.resolve(null);
    if (provenanceCache.has(iso)) return Promise.resolve(provenanceCache.get(iso));
    var inflight = provenancePromises.get(iso);
    if (inflight) return raceSignal(inflight, signal);
    var url = provenanceUrl(iso);
    var p = fetchJson(url).then(function (raw) {
      var doc = normalizeProvenanceDoc(raw, iso);
      if (doc) cacheProvenanceDoc(iso, doc);
      return doc;
    }, function (err) {
      if (isAbortError(err)) throw err;
      return null;
    });
    provenancePromises.set(iso, p);
    p.then(function () {
      if (provenancePromises.get(iso) === p) provenancePromises.delete(iso);
    }, function () {
      if (provenancePromises.get(iso) === p) provenancePromises.delete(iso);
    });
    return raceSignal(p, signal);
  }

  function findProvenanceSource(doc, shard, unit) {
    if (!doc || !shard || !unit) return null;
    if (normIso(doc.iso3) !== normIso(shard.iso3)) return null;
    if (shard.memberCrc === undefined || shard.memberCrc === null) return null;
    if (shard.unitCount === undefined || shard.unitCount === null) return null;
    // Actual snapshot year, not the requested anchor year.
    var snap = doc.snapshots[shard.level + '/' + shard.year];
    if (!snap || typeof snap !== 'object') return null;
    if (snap.memberCrc === undefined || snap.memberCrc === null) return null;
    if (String(snap.memberCrc) !== String(shard.memberCrc)) return null;
    if (snap.units === undefined || snap.units === null) return null;
    if (Number(snap.units) !== Number(shard.unitCount)) return null;
    var sources = doc.sources;
    if (!Array.isArray(sources)) return null;
    var idx = toInteger(snap.default);
    if (!isFinite(idx) || idx < 0 || idx >= sources.length) return null;
    var overrides = snap.overrides;
    if (overrides !== undefined && overrides !== null) {
      if (typeof overrides !== 'object' || Array.isArray(overrides)) return null;
      if (own(overrides, unit.unitId)) {
        idx = toInteger(overrides[unit.unitId]);
        if (!isFinite(idx) || idx < 0 || idx >= sources.length) return null;
      }
    }
    var source = sources[idx];
    return (source && typeof source === 'object') ? source : null;
  }

  function applyProvenance(props, source) {
    if (!source || typeof source !== 'object') return props;
    for (var i = 0; i < PROVENANCE_FIELDS.length; i++) {
      var key = PROVENANCE_FIELDS[i];
      if (source[key] !== undefined) props[key] = source[key];
    }
    return props;
  }

  function globalPolicyUrl() {
    var c = cfg();
    return c.globalPolicyUrl ? String(c.globalPolicyUrl) : GLOBAL_DETAIL_POLICY_URL;
  }

  function normalizeGlobalPolicy(raw) {
    if (!raw || typeof raw !== 'object' || Number(raw.v) !== 1) return null;
    var allowed = raw.allowed;
    if (!allowed || typeof allowed !== 'object' || Array.isArray(allowed)) return null;
    var out = {};
    for (var key in allowed) {
      if (!own(allowed, key)) continue;
      var k = String(key).trim();
      if (!k) continue;
      var set = {};
      var list = allowed[key];
      if (Array.isArray(list)) {
        for (var i = 0; i < list.length; i++) {
          var iso = normIso(list[i]);
          if (iso) set[iso] = true;
        }
      }
      out[k] = set;
    }
    return out;
  }

  function loadGlobalPolicy(signal) {
    var p = fetchJson(globalPolicyUrl()).then(function (raw) {
      return normalizeGlobalPolicy(raw);
    }, function (err) {
      if (isAbortError(err)) throw err;
      return null;
    });
    return raceSignal(p, signal);
  }

  function globalPolicyAllows(policy, shard) {
    if (!policy || !shard) return false;
    var set = policy[shard.level + '/' + shard.year];
    return !!(set && set[shard.iso3]);
  }

  function normIso(v) {
    return String(v == null ? '' : v).trim().toUpperCase();
  }

  function canonicalZipUrl(iso3) {
    var iso = normIso(iso3);
    return iso ? zipBase() + iso + '.zip' : '';
  }

  function makeError(code, message, details) {
    var e = new Error(message || code);
    e.name = 'GTAMapRawGeometryError';
    e.code = code || 'RAW_GEOMETRY_ERROR';
    if (details !== undefined) e.details = details;
    return e;
  }

  function abortError() {
    var e = new Error('The operation was aborted.');
    e.name = 'AbortError';
    e.code = 'ABORT_ERR';
    return e;
  }

  function isAbortError(err) {
    return !!(err && (err.name === 'AbortError' || err.code === 'ABORT_ERR'));
  }

  function isAborted(signal) {
    return !!(signal && signal.aborted);
  }

  function raceSignal(promise, signal) {
    if (!signal) return Promise.resolve(promise);
    if (isAborted(signal)) return Promise.reject(abortError());
    if (typeof signal.addEventListener !== 'function') return Promise.resolve(promise);
    return new Promise(function (resolve, reject) {
      var settled = false;
      function cleanup() {
        try { signal.removeEventListener('abort', onAbort); } catch (e) { /* ignore */ }
      }
      function onAbort() {
        if (settled) return;
        settled = true;
        cleanup();
        reject(abortError());
      }
      signal.addEventListener('abort', onAbort, { once: true });
      Promise.resolve(promise).then(function (v) {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(v);
      }, function (err) {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      });
    });
  }

  function firstDefined() {
    for (var i = 0; i < arguments.length; i++) {
      var v = arguments[i];
      if (v !== undefined && v !== null) return v;
    }
    return undefined;
  }

  function own(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function extend(dst, src) {
    if (!src || typeof src !== 'object') return dst;
    for (var k in src) {
      if (own(src, k)) dst[k] = src[k];
    }
    return dst;
  }

  function copyOwn(dst, src) {
    if (!src || typeof src !== 'object' || Array.isArray(src)) return dst;
    for (var k in src) {
      if (own(src, k)) dst[k] = src[k];
    }
    return dst;
  }

  function toFiniteNumber(v) {
    if (typeof v === 'number') return isFinite(v) ? v : NaN;
    if (typeof v === 'string' && v.replace(/\s+/g, '') !== '') {
      var n = Number(v);
      return isFinite(n) ? n : NaN;
    }
    return NaN;
  }

  function toInteger(v) {
    var n = toFiniteNumber(v);
    return (isFinite(n) && Math.floor(n) === n) ? n : NaN;
  }

  function normLevel(v) {
    var s = String(v == null ? '' : v).trim().toLowerCase();
    if (s === 'adm0' || s === 'adm1' || s === 'adm2') return s;
    return '';
  }

  function normYear(v) {
    var n = toInteger(v);
    return isFinite(n) ? n : NaN;
  }

  function normUnitId(v) {
    if (v === undefined || v === null) return '';
    return String(v);
  }

  function normBbox(v) {
    var w, s, e, n;
    if (Array.isArray(v) && v.length === 4) {
      w = toFiniteNumber(v[0]);
      s = toFiniteNumber(v[1]);
      e = toFiniteNumber(v[2]);
      n = toFiniteNumber(v[3]);
    } else if (v && typeof v === 'object') {
      w = toFiniteNumber(firstDefined(v.west, v.minx, v.minX, v.xmin, v.left, v[0]));
      s = toFiniteNumber(firstDefined(v.south, v.miny, v.minY, v.ymin, v.bottom, v[1]));
      e = toFiniteNumber(firstDefined(v.east, v.maxx, v.maxX, v.xmax, v.right, v[2]));
      n = toFiniteNumber(firstDefined(v.north, v.maxy, v.maxY, v.ymax, v.top, v[3]));
    } else {
      return null;
    }
    if (![w, s, e, n].every(isFinite)) return null;
    if (w < -180 || w > 180 || e < -180 || e > 180) return null;
    if (s < -90 || s > 90 || n < -90 || n > 90) return null;
    if (s > n) return null;
    return [w, s, e, n];
  }

  function lonIntervals(w, e) {
    if (w <= e) return [[w, e]];
    return [[w, 180], [-180, e]];
  }

  function bboxIntersects(a, b) {
    if (!a || !b) return false;
    if (a[3] < b[1] || b[3] < a[1]) return false;
    var ar = lonIntervals(a[0], a[2]);
    var br = lonIntervals(b[0], b[2]);
    for (var i = 0; i < ar.length; i++) {
      for (var j = 0; j < br.length; j++) {
        if (ar[i][0] <= br[j][1] && br[j][0] <= ar[i][1]) return true;
      }
    }
    return false;
  }

  function payloadComplete(raw) {
    if (!raw || typeof raw !== 'object') return true;
    if (raw.complete === false || raw.partial === true || raw.truncated === true) return false;
    if (raw.index_complete === false || raw.indexComplete === false) return false;
    if (raw.coverage && raw.coverage.complete === false) return false;
    return true;
  }

  function isShardLike(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
    return !!(firstDefined(o.level, o.adm_level, o.admin_level) !== undefined ||
      firstDefined(o.year, o.snapshot_year, o.snapshotYear) !== undefined ||
      firstDefined(o.iso3, o.iso) !== undefined ||
      firstDefined(o.path, o.url, o.file, o.href, o.shard) !== undefined);
  }

  function parseShardPath(path) {
    var m = String(path || '').match(/(adm[0-2])\/(\d{4})\/([A-Za-z]{3})\.json(?:$|\?)/);
    if (!m) return null;
    return { level: normLevel(m[1]), year: Number(m[2]), iso3: normIso(m[3]) };
  }

  function normalizeShardDescriptor(raw, ctx) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    ctx = ctx || {};
    var path = firstDefined(raw.path, raw.url, raw.file, raw.href, raw.shard, raw.index);
    var fromPath = parseShardPath(path) || {};
    var level = normLevel(firstDefined(raw.level, raw.adm_level, raw.admin_level, ctx.level, fromPath.level));
    var year = normYear(firstDefined(raw.year, raw.snapshot_year, raw.snapshotYear, ctx.year, fromPath.year));
    var iso3 = normIso(firstDefined(raw.iso3, raw.iso, ctx.iso3, fromPath.iso3));
    if (!level || !isFinite(year) || !iso3) return null;
    if (!path) path = level + '/' + year + '/' + iso3 + '.json';
    var unitCount = toInteger(firstDefined(raw.units, raw.unit_count, raw.unitCount));
    return {
      level: level,
      year: year,
      iso3: iso3,
      path: String(path),
      url: resolveIndexPath(path),
      bbox: normBbox(firstDefined(raw.bbox, raw.bounds, raw.extent)),
      unitCount: isFinite(unitCount) ? unitCount : null
    };
  }

  function collectShards(node, ctx, out) {
    if (Array.isArray(node)) {
      for (var i = 0; i < node.length; i++) collectShards(node[i], ctx, out);
      return;
    }
    if (!node || typeof node !== 'object') return;
    if (isShardLike(node)) {
      out.push(normalizeShardDescriptor(node, ctx));
      return;
    }
    for (var k in node) {
      if (!own(node, k)) continue;
      var v = node[k];
      var c = ctx;
      var lv = normLevel(k);
      if (lv) {
        c = extend({}, ctx); c.level = lv;
      } else if (/^\d{4}$/.test(k)) {
        c = extend({}, ctx); c.year = Number(k);
      } else if (/^[A-Z]{3}$/.test(k)) {
        c = extend({}, ctx); c.iso3 = k;
      }
      collectShards(v, c, out);
    }
  }

  function normalizeManifest(raw) {
    var collected = [];
    if (Array.isArray(raw)) {
      collectShards(raw, {}, collected);
    } else if (raw && typeof raw === 'object') {
      var lists = [raw.shards, raw.files, raw.index, raw.items, raw.entries];
      var sawList = false;
      for (var i = 0; i < lists.length; i++) {
        if (Array.isArray(lists[i])) {
          sawList = true;
          collectShards(lists[i], {}, collected);
        }
      }
      if (!sawList) collectShards(raw, {}, collected);
    }
    var byKey = new Map();
    var byLevelYear = new Map();
    var byLevel = new Map();
    var byLevelIso3 = new Map();
    var shards = [];
    var invalid = 0;
    for (var j = 0; j < collected.length; j++) {
      var d = collected[j];
      if (!d) { invalid++; continue; }
      var key = d.level + '|' + d.year + '|' + d.iso3;
      if (byKey.has(key)) continue;
      byKey.set(key, d);
      shards.push(d);
      var ly = d.level + '|' + d.year;
      var arr = byLevelYear.get(ly);
      if (!arr) { arr = []; byLevelYear.set(ly, arr); }
      arr.push(d);
      var lv = d.level;
      var larr = byLevel.get(lv);
      if (!larr) { larr = []; byLevel.set(lv, larr); }
      larr.push(d);
      var lik = d.level + '|' + d.iso3;
      var iarr = byLevelIso3.get(lik);
      if (!iarr) { iarr = []; byLevelIso3.set(lik, iarr); }
      iarr.push(d);
    }
    var complete = payloadComplete(raw) && invalid === 0;
    if (raw && typeof raw === 'object') {
      var expected = toInteger(firstDefined(raw.count, raw.shard_count, raw.shardCount, raw.expected));
      if (isFinite(expected) && shards.length < expected) complete = false;
    }
    return {
      raw: raw,
      shards: shards,
      byKey: byKey,
      byLevelYear: byLevelYear,
      byLevel: byLevel,
      byLevelIso3: byLevelIso3,
      complete: complete,
      hasShardList: shards.length > 0,
      invalidCount: invalid
    };
  }

  function normalizeGroup(raw, index) {
    if (!raw || typeof raw !== 'object') {
      throw makeError('INDEX_INVALID', 'group ' + index + ' is not an object');
    }
    var rowGroup = toInteger(firstDefined(raw.rowGroup, raw.row_group, raw.rowgroup, raw.rg));
    var geometryOffset = toInteger(firstDefined(raw.geometryOffset, raw.geometry_offset, raw.geomOffset, raw.geom_offset, raw.offset, raw.start));
    var geometryLength = toInteger(firstDefined(raw.geometryLength, raw.geometry_length, raw.geomLength, raw.geom_length, raw.length, raw.size));
    var numValues = toInteger(firstDefined(raw.numValues, raw.num_values, raw.num, raw.count));
    if (!isFinite(rowGroup) || rowGroup < 0) throw makeError('INDEX_INVALID', 'group ' + index + ' has invalid rowGroup');
    if (!isFinite(geometryOffset) || geometryOffset < 0) throw makeError('INDEX_INVALID', 'group ' + index + ' has invalid geometryOffset');
    if (!isFinite(geometryLength) || geometryLength <= 0) throw makeError('INDEX_INVALID', 'group ' + index + ' has invalid geometryLength');
    if (!isFinite(numValues) || numValues <= 0) numValues = null;
    var extras = {};
    var known = {
      rowGroup: true, row_group: true, rowgroup: true, rg: true,
      geometryOffset: true, geometry_offset: true, geomOffset: true, geom_offset: true, offset: true, start: true,
      geometryLength: true, geometry_length: true, geomLength: true, geom_length: true, length: true, size: true,
      numValues: true, num_values: true, num: true, count: true
    };
    for (var k in raw) {
      if (own(raw, k) && !known[k]) extras[k] = raw[k];
    }
    return {
      rowGroup: rowGroup,
      geometryOffset: geometryOffset,
      geometryLength: geometryLength,
      numValues: numValues,
      extras: extras
    };
  }

  function normalizeUnit(raw, shardIso3, groupCount) {
    if (!raw || typeof raw !== 'object') return null;
    var unitId = normUnitId(firstDefined(raw.unit_id, raw.unitId, raw.id));
    if (!unitId) return null;
    var iso3 = normIso(firstDefined(raw.iso3, raw.iso, shardIso3));
    if (!iso3) return null;
    if (shardIso3 && iso3 !== shardIso3) return null;
    var bbox = normBbox(firstDefined(raw.bbox, raw.bounds, raw.extent));
    if (!bbox) return null;
    var g = toInteger(firstDefined(raw.g, raw.group, raw.groupIndex, raw.group_index));
    var r = toInteger(firstDefined(raw.r, raw.rowWithinGroup, raw.row_within_group, raw.rowInGroup, raw.row_in_group, raw.row));
    if (!isFinite(g) || g < 0 || g >= groupCount) return null;
    if (!isFinite(r) || r < 0) return null;
    var props = {};
    if (raw.name !== undefined && raw.name !== null) props.name = String(raw.name);
    if (raw.properties && typeof raw.properties === 'object') copyOwn(props, raw.properties);
    return {
      unitId: unitId,
      iso3: iso3,
      bbox: bbox,
      g: g,
      r: r,
      name: (raw.name !== undefined && raw.name !== null) ? String(raw.name) : '',
      properties: (raw.properties && typeof raw.properties === 'object') || raw.name !== undefined ? props : null
    };
  }

  function normalizeShard(raw, expected) {
    if (!raw || typeof raw !== 'object') throw makeError('INDEX_INVALID', 'shard is not an object');
    var level = normLevel(firstDefined(raw.level, expected.level));
    var year = normYear(firstDefined(raw.year, raw.snapshot_year, raw.snapshotYear, expected.year));
    var iso3 = normIso(firstDefined(raw.iso3, expected.iso3));
    if (level !== expected.level || year !== expected.year || iso3 !== expected.iso3) {
      throw makeError('INDEX_MISMATCH', 'shard identity mismatch: expected ' +
        expected.level + '/' + expected.year + '/' + expected.iso3 + ', got ' +
        level + '/' + year + '/' + iso3);
    }
    var crs = raw.crs ? String(raw.crs).trim().toUpperCase() : 'EPSG:4326';
    if (crs !== 'EPSG:4326') throw makeError('INDEX_INVALID', 'unsupported CRS ' + crs);
    var parquetStart = toInteger(firstDefined(raw.parquetStart, raw.parquet_start, raw.start, raw.offset));
    var parquetLength = toInteger(firstDefined(raw.parquetLength, raw.parquet_length, raw.length, raw.size));
    if (!isFinite(parquetStart) || parquetStart < 0) throw makeError('INDEX_INVALID', 'invalid parquetStart');
    if (!isFinite(parquetLength) || parquetLength <= 0) throw makeError('INDEX_INVALID', 'invalid parquetLength');
    if (!Array.isArray(raw.groups)) throw makeError('INDEX_INVALID', 'missing groups');
    if (!Array.isArray(raw.units)) throw makeError('INDEX_INVALID', 'missing units');
    var groups = [];
    for (var i = 0; i < raw.groups.length; i++) groups.push(normalizeGroup(raw.groups[i], i));
    var units = [];
    var invalidUnits = 0;
    for (var j = 0; j < raw.units.length; j++) {
      var u = normalizeUnit(raw.units[j], iso3, groups.length);
      if (u) units.push(u); else invalidUnits++;
    }
    var complete = payloadComplete(raw) && invalidUnits === 0;
    var expectedUnits = toInteger(firstDefined(raw.unit_count, raw.unitCount, raw.count));
    if (isFinite(expectedUnits) && units.length < expectedUnits) complete = false;
    var rawUnitCount = toInteger(firstDefined(raw.unitCount, raw.unit_count, raw.units_count));
    if (!isFinite(rawUnitCount) || rawUnitCount < 0) rawUnitCount = raw.units.length;
    var memberCrc = firstDefined(raw.memberCrc, raw.member_crc, raw.crc);
    if (memberCrc === undefined) memberCrc = null;
    return {
      level: level,
      year: year,
      iso3: iso3,
      parquetStart: parquetStart,
      parquetLength: parquetLength,
      groups: groups,
      units: units,
      unitCount: rawUnitCount,
      memberCrc: memberCrc,
      scope: 'country_native',
      complete: complete,
      invalidUnits: invalidUnits,
      raw: raw
    };
  }

  function fetchJson(url) {
    if (typeof global.fetch !== 'function') {
      return Promise.reject(makeError('FETCH_UNAVAILABLE', 'fetch is unavailable'));
    }
    return Promise.resolve().then(function () {
      return global.fetch(url, { credentials: 'same-origin' });
    }).then(function (res) {
      if (!res || !res.ok) {
        var status = res ? res.status : 0;
        var e = makeError('HTTP_ERROR', 'HTTP ' + status + ' for ' + url);
        e.status = status;
        throw e;
      }
      return res.json();
    }).catch(function (err) {
      if (err && err.code) throw err;
      throw makeError('FETCH_FAILED', 'Failed to load ' + url + ': ' + (err && err.message ? err.message : String(err)));
    });
  }

  function loadManifest(signal) {
    if (manifestState) return Promise.resolve(manifestState);
    if (!manifestPromise) {
      var url = manifestUrl();
      manifestPromise = fetchJson(url).then(function (raw) {
        manifestState = normalizeManifest(raw);
        return manifestState;
      }).catch(function (err) {
        manifestPromise = null;
        throw makeError('INDEX_UNAVAILABLE', 'Raw geometry index unavailable: ' + (err && err.message ? err.message : String(err)), { url: url });
      });
    }
    return raceSignal(manifestPromise, signal);
  }

  function directShard(level, year, iso3) {
    return {
      level: level,
      year: year,
      iso3: iso3,
      path: level + '/' + year + '/' + iso3 + '.json',
      url: resolveIndexPath(level + '/' + year + '/' + iso3 + '.json'),
      bbox: null,
      unitCount: null
    };
  }

  function loadShard(shard, signal) {
    var key = shard.level + '|' + shard.year + '|' + shard.iso3;
    var p = shardCache.get(key);
    if (!p) {
      p = fetchJson(shard.url).then(function (raw) {
        return { ok: true, shard: normalizeShard(raw, shard) };
      }).catch(function (err) {
        return { ok: false, error: err };
      });
      shardCache.set(key, p);
      p.then(function (res) {
        if (!res.ok) shardCache.delete(key);
      });
    }
    return raceSignal(p, signal);
  }

  function maxConcurrent() {
    var n = toInteger(cfg().maxConcurrent);
    if (!isFinite(n) || n < 1) n = MAX_CONCURRENT_DEFAULT;
    if (n > 16) n = 16;
    return n;
  }

  function mapLimit(items, limit, fn, signal) {
    return new Promise(function (resolve, reject) {
      if (!items || !items.length) { resolve([]); return; }
      if (isAborted(signal)) { reject(abortError()); return; }
      var results = new Array(items.length);
      var next = 0, active = 0, done = 0, failed = false;
      function cleanup() {
        if (signal && typeof signal.removeEventListener === 'function') {
          try { signal.removeEventListener('abort', onAbort); } catch (e) { /* ignore */ }
        }
      }
      function fail(err) {
        if (failed) return;
        failed = true;
        cleanup();
        reject(err);
      }
      function onAbort() { fail(abortError()); }
      if (signal && typeof signal.addEventListener === 'function') {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      function launch() {
        while (!failed && active < limit && next < items.length) {
          (function (i) {
            active++;
            Promise.resolve().then(function () { return fn(items[i], i); }).then(function (value) {
              active--;
              results[i] = value;
              done++;
              if (failed) return;
              if (done === items.length) {
                cleanup();
                resolve(results);
              } else {
                launch();
              }
            }, function (err) {
              active--;
              fail(err);
            });
          })(next++);
        }
      }
      launch();
    });
  }

  function getReader() {
    var reader = global.GTAMAP_PARQUET_READER;
    if (!reader || typeof reader.readGeometry !== 'function') {
      throw makeError('DECODER_UNAVAILABLE', 'GTAMAP_PARQUET_READER.readGeometry is unavailable');
    }
    return reader;
  }

  function geometryCacheKey(entry) {
    return [
      entry.zipUrl, entry.parquetStart, entry.parquetLength,
      entry.rowGroup, entry.geometryOffset, entry.geometryLength,
      entry.numValues, entry.rowWithinGroup
    ].join('|');
  }

  function estimateGeometryBytes(geometry) {
    var numbers = 0;
    function count(v) {
      if (typeof v === 'number') { numbers++; return; }
      if (Array.isArray(v)) {
        for (var i = 0; i < v.length; i++) count(v[i]);
        return;
      }
      if (!v || typeof v !== 'object') return;
      for (var k in v) {
        if (own(v, k) && k !== 'type') count(v[k]);
      }
    }
    try { count(geometry); } catch (e) { /* conservative fallback below */ }
    return Math.max(64, numbers * 16 + 64);
  }

  function cacheGetGeometry(key) {
    if (!geometryCache.has(key)) return null;
    var entry = geometryCache.get(key);
    geometryCache.delete(key);
    geometryCache.set(key, entry);
    return entry.value;
  }

  function cacheSetGeometry(key, value) {
    var weight = estimateGeometryBytes(value && value.geometry);
    if (weight > MAX_GEOMETRY_CACHE_ITEM_BYTES) return;
    if (geometryCache.has(key)) {
      var previous = geometryCache.get(key);
      geometryCacheBytes -= previous.weight;
      geometryCache.delete(key);
    }
    geometryCache.set(key, { value: value, weight: weight });
    geometryCacheBytes += weight;
    while (geometryCache.size > MAX_GEOMETRY_CACHE ||
           geometryCacheBytes > MAX_GEOMETRY_CACHE_BYTES) {
      var first = geometryCache.keys().next();
      if (first.done) break;
      var oldest = geometryCache.get(first.value);
      geometryCache.delete(first.value);
      geometryCacheBytes -= oldest ? oldest.weight : 0;
    }
    if (geometryCacheBytes < 0) geometryCacheBytes = 0;
  }

  function normalizeDecoded(result, entry) {
    if (!result || typeof result !== 'object') {
      throw makeError('DECODE_INVALID', 'decoder returned no geometry');
    }
    var geometry = null;
    var properties = null;
    if (result.type === 'Feature') {
      geometry = result.geometry;
      properties = result.properties || null;
    } else if (result.geometry && typeof result.geometry === 'object') {
      geometry = result.geometry;
      properties = result.properties || null;
    } else {
      geometry = result;
    }
    if (!geometry || typeof geometry !== 'object' || !GEOMETRY_TYPES[geometry.type]) {
      throw makeError('DECODE_INVALID', 'decoder returned an invalid GeoJSON geometry');
    }
    var bytes = null;
    if (result.bytes !== undefined && result.bytes !== null) {
      var b = toFiniteNumber(result.bytes);
      if (isFinite(b) && b >= 0) bytes = b;
    }
    return { geometry: geometry, properties: properties, bytes: bytes };
  }

  function decodeEntry(entry, signal) {
    if (isAborted(signal)) return Promise.reject(abortError());
    var key = geometryCacheKey(entry);
    var cached = cacheGetGeometry(key);
    if (cached) return Promise.resolve(cached);
    var reader = getReader();
    var args = {
      url: entry.zipUrl,
      parquetStart: entry.parquetStart,
      parquetLength: entry.parquetLength,
      rowGroup: entry.rowGroup,
      geometryOffset: entry.geometryOffset,
      geometryLength: entry.geometryLength,
      numValues: entry.numValues,
      rowWithinGroup: entry.rowWithinGroup
    };
    if (entry.groupExtras) extend(args, entry.groupExtras);
    return mapLimit([entry], maxConcurrent(), function () {
      if (isAborted(signal)) throw abortError();
      var callArgs = extend({}, args);
      if (signal) callArgs.signal = signal;
      return Promise.resolve().then(function () {
        return reader.readGeometry(callArgs);
      }).then(function (res) {
        return normalizeDecoded(res, entry);
      }, function (err) {
        if (isAbortError(err)) throw err;
        if (err && err.code) throw err;
        throw makeError('DECODE_FAILED', 'Failed to decode ' + entry.unitId + ': ' + (err && err.message ? err.message : String(err)), { unit_id: entry.unitId });
      });
    }, signal).then(function (results) {
      var decoded = results[0];
      cacheSetGeometry(key, decoded);
      return decoded;
    });
  }

  function unitToEntry(shard, unit, requestedYear) {
    var group = shard.groups[unit.g];
    if (!group) throw makeError('INDEX_INVALID', 'unit references missing group ' + unit.g);
    return {
      zipUrl: canonicalZipUrl(shard.iso3),
      parquetStart: shard.parquetStart,
      parquetLength: shard.parquetLength,
      rowGroup: group.rowGroup,
      geometryOffset: group.geometryOffset,
      geometryLength: group.geometryLength,
      numValues: group.numValues,
      groupExtras: group.extras,
      rowWithinGroup: unit.r,
      unitId: unit.unitId,
      iso3: unit.iso3,
      name: unit.name || '',
      level: shard.level,
      year: shard.year,
      sourceYear: shard.year,
      requestedYear: (requestedYear === undefined || requestedYear === null) ? shard.year : requestedYear,
      scope: shard.scope || 'country_native',
      bbox: unit.bbox,
      properties: unit.properties
    };
  }

  function buildFeature(entry, decoded, provenanceSource) {
    var props = {};
    copyOwn(props, entry.properties);
    copyOwn(props, decoded.properties);
    if (!own(props, 'unit_id')) props.unit_id = entry.unitId;
    if (!own(props, 'iso3')) props.iso3 = entry.iso3;
    if (!own(props, 'name') && entry.name) props.name = entry.name;
    if (!own(props, 'level')) props.level = String(entry.level).toUpperCase();
    if (!own(props, 'snapshot_year')) props.snapshot_year = entry.sourceYear;
    if (!own(props, 'sourceYear')) props.sourceYear = entry.sourceYear;
    if (!own(props, 'requestedYear')) props.requestedYear = entry.requestedYear;
    if (!own(props, 'exactYear')) props.exactYear = Number(entry.sourceYear) === Number(entry.requestedYear);
    if (!own(props, 'scope')) props.scope = entry.scope || 'country_native';
    props.geometry_quality = 'full';
    if (!own(props, 'geometry_source') && entry.zipUrl) props.geometry_source = entry.zipUrl;
    if (entry.geomYear !== undefined && entry.geomYear !== null && !own(props, 'geomYear')) props.geomYear = entry.geomYear;
    if (entry.vintageYear !== undefined && entry.vintageYear !== null && !own(props, 'vintageYear')) props.vintageYear = entry.vintageYear;
    applyProvenance(props, provenanceSource);
    var feature = { type: 'Feature', properties: props, geometry: decoded.geometry };
    if (entry.unitId !== undefined && entry.unitId !== null && entry.unitId !== '') feature.id = entry.unitId;
    return feature;
  }

  function validateViewportOptions(opts) {
    opts = opts || {};
    var level = normLevel(opts.level);
    if (!level) throw makeError('BAD_REQUEST', 'level must be adm0, adm1 or adm2');
    var year = normYear(opts.year);
    if (!isFinite(year)) throw makeError('BAD_REQUEST', 'year must be an integer');
    var bbox = normBbox(opts.bbox);
    if (!bbox) throw makeError('BAD_REQUEST', 'bbox must be [west,south,east,north] in EPSG:4326');
    var iso3 = opts.iso3 ? normIso(opts.iso3) : '';
    var maxFeatures = null;
    if (opts.maxFeatures !== undefined && opts.maxFeatures !== null && opts.maxFeatures !== '') {
      maxFeatures = toInteger(opts.maxFeatures);
      if (!isFinite(maxFeatures) || maxFeatures < 0) throw makeError('BAD_REQUEST', 'maxFeatures must be a non-negative integer');
    }
    var maxBytes = null;
    if (opts.maxBytes !== undefined && opts.maxBytes !== null && opts.maxBytes !== '') {
      maxBytes = toInteger(opts.maxBytes);
      if (!isFinite(maxBytes) || maxBytes < 0) throw makeError('BAD_REQUEST', 'maxBytes must be a non-negative integer');
    }
    var excludeIso3 = {};
    var rawExclude = opts.excludeIso3;
    if (typeof rawExclude === 'string') rawExclude = [rawExclude];
    if (Array.isArray(rawExclude)) {
      for (var i = 0; i < rawExclude.length; i++) {
        var ex = normIso(rawExclude[i]);
        if (ex) excludeIso3[ex] = true;
      }
    }
    return {
      level: level, year: year, bbox: bbox, iso3: iso3,
      maxFeatures: maxFeatures, maxBytes: maxBytes,
      excludeIso3: excludeIso3,
      // Explicit opt-in for callers that want partial/incomplete results even
      // when pre-decode policy or shard completeness already says the map
      // cannot display them. Map viewport requests do not set this.
      allowPartial: opts.allowPartial === true || opts.explicitFullViewport === true ||
        opts.fullViewport === true || opts.allowIncomplete === true,
      globalView: opts.globalView === true,
      signal: opts.signal
    };
  }

  function validateFeatureOptions(opts) {
    opts = opts || {};
    var unitId = normUnitId(opts.unit_id);
    if (!unitId) throw makeError('BAD_REQUEST', 'unit_id is required');
    var level = normLevel(opts.level);
    if (!level) throw makeError('BAD_REQUEST', 'level must be adm0, adm1 or adm2');
    var year = normYear(opts.year);
    if (!isFinite(year)) throw makeError('BAD_REQUEST', 'year must be an integer');
    var iso3 = opts.iso3 ? normIso(opts.iso3) : '';
    var geomYear = null;
    if (opts.geom_year !== undefined && opts.geom_year !== null && opts.geom_year !== '') {
      geomYear = normYear(opts.geom_year);
      if (!isFinite(geomYear)) throw makeError('BAD_REQUEST', 'geom_year must be an integer');
    }
    var vintageYear = null;
    if (opts.vintage_year !== undefined && opts.vintage_year !== null && opts.vintage_year !== '') {
      vintageYear = normYear(opts.vintage_year);
      if (!isFinite(vintageYear)) throw makeError('BAD_REQUEST', 'vintage_year must be an integer');
    }
    return {
      unitId: unitId, level: level, year: year, iso3: iso3,
      geomYear: geomYear, vintageYear: vintageYear,
      allowFutureYear: opts.allow_future_year === true,
      signal: opts.signal
    };
  }

  function selectLatestShards(manifest, level, requestedYear, iso3, bbox) {
    var out = [];
    if (iso3) {
      var list = manifest.byLevelIso3.get(level + '|' + iso3) || [];
      var best = null;
      for (var i = 0; i < list.length; i++) {
        if (list[i].year <= requestedYear && (!best || list[i].year > best.year)) best = list[i];
      }
      if (best && (!best.bbox || !bbox || bboxIntersects(best.bbox, bbox))) out.push(best);
      return out;
    }
    var all = manifest.byLevel.get(level) || [];
    var bestByIso = {};
    for (var j = 0; j < all.length; j++) {
      var s = all[j];
      if (s.year > requestedYear) continue;
      var cur = bestByIso[s.iso3];
      if (!cur || s.year > cur.year) bestByIso[s.iso3] = s;
    }
    var keys = Object.keys(bestByIso).sort();
    for (var k = 0; k < keys.length; k++) {
      var sh = bestByIso[keys[k]];
      if (sh.bbox && bbox && !bboxIntersects(sh.bbox, bbox)) continue;
      out.push(sh);
    }
    return out;
  }

  function selectExactShards(manifest, level, year, iso3) {
    if (iso3) {
      var exact = manifest.byKey.get(level + '|' + year + '|' + iso3);
      return exact ? [exact] : [];
    }
    var all = manifest.byLevel.get(level) || [];
    var out = [];
    for (var i = 0; i < all.length; i++) {
      if (all[i].year === year) out.push(all[i]);
    }
    return out;
  }

  function queryViewport(opts) {
    var req;
    try {
      req = validateViewportOptions(opts);
    } catch (err) {
      return Promise.reject(err);
    }
    var signal = req.signal;
    if (isAborted(signal)) return Promise.reject(abortError());

    function baseResult(extra) {
      var out = {
        type: 'FeatureCollection',
        features: [],
        quality: 'unavailable',
        complete: false,
        policyBlocked: false,
        globalViewBlocked: false,
        requestedYear: req.year,
        scope: 'country_native',
        yearRule: 'max_le_requested'
      };
      for (var k in extra) if (own(extra, k)) out[k] = extra[k];
      return out;
    }

    var policyPromise = req.globalView ? loadGlobalPolicy(signal) : Promise.resolve(null);
    return policyPromise.then(function (globalPolicy) {
      if (req.globalView && !globalPolicy) {
        return baseResult({
          quality: 'unavailable',
          complete: false,
          policyBlocked: true,
          globalViewBlocked: true,
          skippedDecode: true,
          skippedReason: 'global_policy_unavailable'
        });
      }
      return loadManifest(signal).then(function (manifest) {
      // The published anchor year is a representative snapshot: for each
      // country/level use the latest observed year <= the requested year.
      // Never substitute a newer year, and always expose the real sourceYear.
      var selected = selectLatestShards(manifest, req.level, req.year, req.iso3, req.bbox);
      var manifestComplete = manifest.complete;
      if (!selected.length && req.iso3 && !manifest.hasShardList) {
        selected = [directShard(req.level, req.year, req.iso3)];
      }

      // Exclude explicitly sensitive countries, and for a global detail view
      // also require same level/year/country approval from global-detail-policy.
      var policyBlocked = false;
      var globalViewBlocked = false;
      var shards = [];
      for (var si = 0; si < selected.length; si++) {
        if (req.excludeIso3[selected[si].iso3]) {
          policyBlocked = true;
          continue;
        }
        if (req.globalView && !globalPolicyAllows(globalPolicy, selected[si])) {
          globalViewBlocked = true;
          policyBlocked = true;
          continue;
        }
        shards.push(selected[si]);
      }

      // Global-view approvals are fail-closed: never fall back to a country
      // original for an unapproved layer/year/country, even with partial opt-in.
      if (globalViewBlocked) {
        return baseResult({
          quality: 'unavailable',
          complete: false,
          policyBlocked: true,
          globalViewBlocked: true,
          skippedDecode: true,
          skippedReason: 'global_policy_unapproved'
        });
      }

      // A policy-excluded candidate makes the map discard the whole viewport;
      // no shard (and therefore no geometry) needs loading unless the caller
      // explicitly asked for partial/full-viewport work.
      if (policyBlocked && !req.allowPartial) {
        return baseResult({
          quality: 'unavailable',
          complete: false,
          policyBlocked: true,
          skippedDecode: true,
          skippedReason: 'policy_blocked'
        });
      }

      return mapLimit(shards, MAX_INDEX_CONCURRENT, function (sh) {
        return loadShard(sh, signal);
      }, signal).then(function (loaded) {
        var units = [];
        var failures = [];
        for (var i = 0; i < loaded.length; i++) {
          var item = loaded[i];
          if (!item || !item.ok) {
            failures.push({ code: 'SHARD_UNAVAILABLE', shard: shards[i] ? shards[i].path : '', message: item && item.error ? item.error.message : 'shard unavailable' });
            continue;
          }
          var shard = item.shard;
          if (!shard.complete) manifestComplete = false;
          for (var j = 0; j < shard.units.length; j++) {
            var unit = shard.units[j];
            if (req.iso3 && unit.iso3 !== req.iso3) continue;
            if (!bboxIntersects(unit.bbox, req.bbox)) continue;
            units.push({ shard: shard, unit: unit });
          }
        }

        // If policy exclusion or a shard/manifest failure already makes a
        // complete displayable viewport impossible, do not spend geometry
        // range requests on features the map will discard. Callers that
        // explicitly request partial/full-viewport work can opt in.
        var preDecodeIncomplete = policyBlocked || failures.length > 0 || !manifestComplete;
        if (preDecodeIncomplete && !req.allowPartial) {
          var skipped = baseResult({
            quality: 'unavailable',
            complete: false,
            policyBlocked: policyBlocked,
            skippedDecode: true,
            skippedReason: policyBlocked ? 'policy_blocked' : 'pre_incomplete'
          });
          if (failures.length) skipped.errors = failures;
          return skipped;
        }

        if (!units.length) {
          var empty = baseResult({
            quality: 'unavailable',
            complete: manifestComplete && failures.length === 0 && !policyBlocked,
            policyBlocked: policyBlocked
          });
          if (failures.length) empty.errors = failures;
          return empty;
        }

        // Budget is checked after index units are known and before any
        // A28 readGeometry call, so an over-dense viewport costs zero geometry
        // range requests and is never downloaded only to be discarded.
        var geometryRequestBytes = 0;
        for (var bi = 0; bi < units.length; bi++) {
          var grp = units[bi].shard.groups[units[bi].unit.g];
          geometryRequestBytes += (grp && isFinite(grp.geometryLength)) ? grp.geometryLength : 0;
        }
        var tooMany = req.maxFeatures !== null && units.length > req.maxFeatures;
        var tooHeavy = req.maxBytes !== null && geometryRequestBytes > req.maxBytes;
        if (tooMany || tooHeavy) {
          return baseResult({
            quality: 'unavailable',
            complete: false,
            tooDense: true,
            policyBlocked: policyBlocked,
            candidateCount: units.length,
            geometryRequestBytes: geometryRequestBytes,
            limit: tooMany ? 'maxFeatures' : 'maxBytes'
          });
        }

        var provenanceDocs = {};
        var provenanceIso = {};
        for (var pi = 0; pi < units.length; pi++) provenanceIso[units[pi].unit.iso3] = true;
        return mapLimit(Object.keys(provenanceIso), Math.min(4, MAX_INDEX_CONCURRENT), function (iso) {
          return loadProvenance(iso, signal).then(function (doc) {
            provenanceDocs[iso] = doc;
            return true;
          });
        }, signal).then(function () {
          var results = new Array(units.length);
          var decodeFailures = [];
          return mapLimit(units, maxConcurrent(), function (candidate, idx) {
            var entry = unitToEntry(candidate.shard, candidate.unit, req.year);
            return decodeEntry(entry, signal).then(function (decoded) {
              var source = findProvenanceSource(provenanceDocs[entry.iso3], candidate.shard, candidate.unit);
              results[idx] = buildFeature(entry, decoded, source);
              return true;
            }, function (err) {
              if (isAbortError(err) || isAborted(signal)) throw err;
              decodeFailures.push({
                code: err && err.code ? err.code : 'DECODE_FAILED',
                unit_id: entry.unitId,
                iso3: entry.iso3,
                message: err && err.message ? err.message : String(err)
              });
              return false;
            });
          }, signal).then(function () {
            if (isAborted(signal)) throw abortError();
            var features = [];
            var sourceYearSet = {};
            for (var k = 0; k < results.length; k++) {
              if (!results[k]) continue;
              features.push(results[k]);
              var sy = results[k].properties ? results[k].properties.sourceYear : null;
              if (sy !== undefined && sy !== null) sourceYearSet[String(sy)] = true;
            }
            var errors = failures.concat(decodeFailures);
            var complete = manifestComplete && errors.length === 0 && !policyBlocked;
            var out = baseResult({
              features: features,
              quality: (complete && features.length) ? 'full' : 'unavailable',
              complete: complete,
              policyBlocked: policyBlocked,
              sourceYears: Object.keys(sourceYearSet).map(Number).sort(function (a, b) { return a - b; })
            });
            if (errors.length) out.errors = errors;
            return out;
          });
        });
      });
    });
    });
  }

  function findUnitsInShard(shard, unitId) {
    var out = [];
    for (var i = 0; i < shard.units.length; i++) {
      if (shard.units[i].unitId === unitId) out.push(shard.units[i]);
    }
    return out;
  }

  function getFeature(opts) {
    var req;
    try {
      req = validateFeatureOptions(opts);
    } catch (err) {
      return Promise.reject(err);
    }
    var signal = req.signal;
    if (isAborted(signal)) return Promise.reject(abortError());

    function decodeMatch(shard, unit, requestedYear, rule) {
      var entry = unitToEntry(shard, unit, requestedYear);
      entry.geomYear = (rule === 'explicit_geom_year' && req.geomYear !== null &&
        (req.allowFutureYear || req.geomYear <= req.year)) ? req.geomYear : null;
      entry.vintageYear = (rule === 'explicit_vintage_year' && req.vintageYear !== null &&
        (req.allowFutureYear || req.vintageYear <= req.year)) ? req.vintageYear : null;
      var provenancePromise = loadProvenance(entry.iso3, signal).then(function (doc) {
        return findProvenanceSource(doc, shard, unit);
      }, function (err) {
        if (isAbortError(err) || isAborted(signal)) throw err;
        return null;
      });
      return Promise.all([decodeEntry(entry, signal), provenancePromise]).then(function (results) {
        var decoded = results[0];
        var provenanceSource = results[1];
        var feature = buildFeature(entry, decoded, provenanceSource);
        var out = {
          feature: feature,
          quality: 'full',
          source: entry.zipUrl,
          sourceYear: entry.sourceYear,
          requestedYear: entry.requestedYear,
          exactYear: Number(entry.sourceYear) === Number(entry.requestedYear),
          scope: entry.scope,
          yearRule: rule,
          sourceRange: {
            url: entry.zipUrl,
            parquetStart: entry.parquetStart,
            parquetLength: entry.parquetLength,
            rowGroup: entry.rowGroup,
            geometryOffset: entry.geometryOffset,
            geometryLength: entry.geometryLength,
            numValues: entry.numValues,
            rowWithinGroup: entry.rowWithinGroup
          }
        };
        if (entry.geomYear !== null) out.geomYear = entry.geomYear;
        if (entry.vintageYear !== null) out.vintageYear = entry.vintageYear;
        if (decoded.bytes !== null) out.bytes = decoded.bytes;
        return out;
      });
    }

    function matchOrNull(shard, requestedYear, rule) {
      var matches = findUnitsInShard(shard, req.unitId);
      if (!matches.length) return null;
      if (matches.length > 1) throw makeError('AMBIGUOUS_FEATURE', 'unit_id is not unique in shard: ' + req.unitId);
      return decodeMatch(shard, matches[0], requestedYear, rule);
    }

    function manifestOrNull() {
      if (manifestState) return Promise.resolve(manifestState);
      return loadManifest(signal).then(function (manifest) {
        return manifest;
      }, function (err) {
        if (isAbortError(err) || isAborted(signal)) throw err;
        return null;
      });
    }

    /** Confirmed representative-year rule: max(snapshot_year<=requested), same UID only. */
    function resolveLatest() {
      if (req.iso3) {
        function loadExactRequested() {
          return loadShard(directShard(req.level, req.year, req.iso3), signal).then(function (res) {
            if (!res.ok) {
              if (res.error && res.error.status === 404) {
                throw makeError('FEATURE_NOT_FOUND', 'No raw geometry for ' + req.level + '/' + req.year + '/' + req.iso3);
              }
              throw res.error || makeError('INDEX_UNAVAILABLE', 'shard unavailable');
            }
            var ms = findUnitsInShard(res.shard, req.unitId);
            if (!ms.length) {
              throw makeError('FEATURE_NOT_FOUND', 'unit_id not found in ' + req.level + '/' + req.year + '/' + req.iso3);
            }
            if (ms.length > 1) throw makeError('AMBIGUOUS_FEATURE', 'unit_id is not unique in shard: ' + req.unitId);
            return decodeMatch(res.shard, ms[0], req.year, 'exact_year');
          });
        }
        return loadManifest(signal).then(function (manifest) {
          var latest = selectLatestShards(manifest, req.level, req.year, req.iso3, null);
          if (!latest.length) {
            throw makeError('FEATURE_NOT_FOUND', 'No raw geometry for ' + req.level + '/' + req.year + '/' + req.iso3);
          }
          return loadShard(latest[0], signal).then(function (r2) {
            if (!r2.ok) throw r2.error || makeError('INDEX_UNAVAILABLE', 'shard unavailable');
            var ms = findUnitsInShard(r2.shard, req.unitId);
            if (!ms.length) {
              throw makeError('FEATURE_NOT_FOUND', 'unit_id not found in latest ' + req.level + '/' + r2.shard.year + '/' + req.iso3);
            }
            if (ms.length > 1) throw makeError('AMBIGUOUS_FEATURE', 'unit_id is not unique in shard: ' + req.unitId);
            var rule = Number(r2.shard.year) === Number(req.year) ? 'exact_year' : 'max_le_requested';
            return decodeMatch(r2.shard, ms[0], req.year, rule);
          });
        }, function (err) {
          if (isAbortError(err) || isAborted(signal)) throw err;
          // Index globally unavailable: retain exact requested-shard ability.
          return loadExactRequested();
        });
      }
      return loadManifest(signal).then(function (manifest) {
        var shards = selectLatestShards(manifest, req.level, req.year, '', null);
        if (!shards.length) throw makeError('FEATURE_NOT_FOUND', 'No raw geometry index for ' + req.level + '/' + req.year);
        return mapLimit(shards, MAX_INDEX_CONCURRENT, function (shard) {
          return loadShard(shard, signal);
        }, signal).then(function (loaded) {
          var matches = [];
          var shardErrors = [];
          for (var i = 0; i < loaded.length; i++) {
            if (!loaded[i] || !loaded[i].ok) {
              shardErrors.push(loaded[i] && loaded[i].error ? loaded[i].error : makeError('SHARD_UNAVAILABLE', 'shard unavailable'));
              continue;
            }
            var units = findUnitsInShard(loaded[i].shard, req.unitId);
            for (var j = 0; j < units.length; j++) matches.push({ shard: loaded[i].shard, unit: units[j] });
          }
          if (!matches.length) {
            if (shardErrors.length) throw makeError('INDEX_INCOMPLETE', 'unit_id not found and one or more shards failed to load');
            throw makeError('FEATURE_NOT_FOUND', 'unit_id not found: ' + req.unitId);
          }
          if (matches.length > 1) throw makeError('AMBIGUOUS_FEATURE', 'unit_id is not unique for ' + req.level + '/' + req.year + ': ' + req.unitId);
          var m = matches[0];
          var rule = Number(m.shard.year) === Number(req.year) ? 'exact_year' : 'max_le_requested';
          return decodeMatch(m.shard, m.unit, req.year, rule);
        });
      });
    }

    // Explicit geom_year/vintage_year must not silently deliver a future
    // geometry by default. A future explicit year is ignored unless the caller
    // opts in with allow_future_year:true; normal year matching then applies.
    var explicit = [];
    if (req.geomYear !== null && (req.allowFutureYear || req.geomYear <= req.year)) {
      explicit.push({ year: req.geomYear, rule: 'explicit_geom_year' });
    }
    if (req.vintageYear !== null &&
        (req.allowFutureYear || req.vintageYear <= req.year) &&
        req.vintageYear !== req.geomYear) {
      explicit.push({ year: req.vintageYear, rule: 'explicit_vintage_year' });
    }

    if (explicit.length) {
      if (req.iso3) {
        return manifestOrNull().then(function (manifest) {
          return (function tryNext(i) {
            if (i >= explicit.length) return resolveLatest();
            var ex = explicit[i];
            var sh = null;
            if (manifest) {
              var listed = selectExactShards(manifest, req.level, ex.year, req.iso3);
              if (!listed.length) return tryNext(i + 1);
              sh = listed[0];
            } else {
              // Index globally unavailable: retain exact explicit shard ability.
              sh = directShard(req.level, ex.year, req.iso3);
            }
            return loadShard(sh, signal).then(function (res) {
              if (!res.ok) {
                if (res.error && res.error.status === 404) return tryNext(i + 1);
                throw res.error || makeError('INDEX_UNAVAILABLE', 'shard unavailable');
              }
              var m = matchOrNull(res.shard, req.year, ex.rule);
              if (!m) return tryNext(i + 1);
              return m;
            });
          })(0);
        });
      }
      return loadManifest(signal).then(function (manifest) {
        var shards = [];
        var ruleByKey = {};
        for (var i = 0; i < explicit.length; i++) {
          var list = selectExactShards(manifest, req.level, explicit[i].year, '');
          for (var j = 0; j < list.length; j++) {
            var key = list[j].level + '|' + list[j].year + '|' + list[j].iso3;
            if (ruleByKey[key]) continue;
            ruleByKey[key] = explicit[i].rule;
            shards.push(list[j]);
          }
        }
        if (!shards.length) return resolveLatest();
        return mapLimit(shards, MAX_INDEX_CONCURRENT, function (shard) {
          return loadShard(shard, signal);
        }, signal).then(function (loaded) {
          var matches = [];
          var shardErrors = [];
          for (var i = 0; i < loaded.length; i++) {
            if (!loaded[i] || !loaded[i].ok) {
              shardErrors.push(loaded[i] && loaded[i].error ? loaded[i].error : makeError('SHARD_UNAVAILABLE', 'shard unavailable'));
              continue;
            }
            var units = findUnitsInShard(loaded[i].shard, req.unitId);
            for (var j = 0; j < units.length; j++) matches.push({ shard: loaded[i].shard, unit: units[j] });
          }
          if (!matches.length) return resolveLatest();
          if (matches.length > 1) throw makeError('AMBIGUOUS_FEATURE', 'unit_id is not unique for explicit year(s): ' + req.unitId);
          var m = matches[0];
          var mk = m.shard.level + '|' + m.shard.year + '|' + m.shard.iso3;
          return decodeMatch(m.shard, m.unit, req.year, ruleByKey[mk] || 'explicit_year');
        });
      });
    }

    return resolveLatest();
  }

  function capabilities() {
    var reader = global.GTAMAP_PARQUET_READER;
    var decoder = !!(reader && typeof reader.readGeometry === 'function');
    return {
      version: VERSION,
      available: decoder,
      decoder: decoder,
      indexUrl: manifestUrl(),
      indexRoot: indexRoot(),
      indexLoaded: !!manifestState,
      indexComplete: manifestState ? manifestState.complete : null,
      indexShards: manifestState ? manifestState.shards.length : 0,
      dataBase: dataBase(),
      zipBase: zipBase(),
      localMirror: isLocalHost(),
      production: isProdHost(),
      fullPrecision: true,
      scope: 'country_native',
      yearRule: 'max_le_requested',
      maxConcurrent: maxConcurrent(),
      geometryCacheEntries: geometryCache.size,
      geometryCacheBytes: geometryCacheBytes,
      geometryCacheMaxBytes: MAX_GEOMETRY_CACHE_BYTES
    };
  }

  function resetForTests() {
    manifestPromise = null;
    manifestState = null;
    shardCache = new Map();
    geometryCache = new Map();
    geometryCacheBytes = 0;
    provenanceCache = new Map();
    provenancePromises = new Map();
  }

  var api = {
    version: VERSION,
    capabilities: capabilities,
    queryViewport: queryViewport,
    getFeature: getFeature,
    __test: {
      reset: resetForTests,
      bboxIntersects: bboxIntersects,
      normBbox: normBbox,
      canonicalZipUrl: canonicalZipUrl,
      manifestUrl: manifestUrl,
      indexRoot: indexRoot
    }
  };

  global.GTAMAP_RAW_GEOMETRY = api;
})(typeof window !== 'undefined' ? window : this);
