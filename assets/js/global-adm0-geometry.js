/* ==========================================================================
   GTAmap — global CN_standard ADM0 raw geometry loader
   Contract:
     window.GTAMAP_GLOBAL_ADM0.getFeature({iso3, unit_id, year, signal?})

   Source is fixed to the official published global ADM0 GeoParquet:
     https://data.gtamapdata.org/data/packages/v1.1/global/{year}/gtamap_adm0_{year}.geoparquet
   and the site index generated for it:
     /assets/data/global-adm0/v1/index.json
   The index unit's exact byte range is read through GTAMAP_PARQUET_READER.readGeometry
   with parquetStart = 0. Nothing is simplified, clipped, rounded, truncated, or
   silently replaced with a country-package original.
   ========================================================================== */
(function (global) {
  'use strict';

  var VERSION = '20261217-global-adm0-1';
  var INDEX_URL = '/assets/data/global-adm0/v1/index.json';
  var SCOPE = 'CN_standard';
  var OFFICIAL_DATA_BASE = 'https://data.gtamapdata.org/data/packages/v1.1/global/';
  /* One compressed ADM0 geometry chunk can decode to several times its byte
   * size in JS objects. Refuse to decode anything above this per-unit budget;
   * the result is explicitly degraded and keeps the official source link. */
  var MAX_UNIT_GEOMETRY_BYTES = 24 * 1024 * 1024;
  var GEOMETRY_TYPES = {
    Point: true, MultiPoint: true, LineString: true, MultiLineString: true,
    Polygon: true, MultiPolygon: true, GeometryCollection: true
  };

  var indexPromise = null;
  var indexState = null;
  var readQueue = Promise.resolve();

  function own(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function isArray(v) { return Object.prototype.toString.call(v) === '[object Array]'; }

  function makeError(code, message, details) {
    var e = new Error(message || code);
    e.name = 'GTAMapGlobalAdm0Error';
    e.code = code || 'GLOBAL_ADM0_ERROR';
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
      Promise.resolve(promise).then(function (value) {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      }, function (err) {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      });
    });
  }

  function toFiniteNumber(v) {
    if (typeof v === 'number') return isFinite(v) ? v : NaN;
    if (typeof v === 'string' && v.replace(/\s+/g, '') !== '') {
      var n = Number(v);
      return isFinite(n) ? n : NaN;
    }
    return NaN;
  }

  function isSafeInteger(v) {
    return typeof v === 'number' && isFinite(v) && Math.floor(v) === v &&
      Math.abs(v) <= 9007199254740991;
  }

  function toSafeInteger(v) {
    var n = toFiniteNumber(v);
    return (isFinite(n) && Math.floor(n) === n && Math.abs(n) <= 9007199254740991) ? n : NaN;
  }

  function normIso(v) {
    return String(v == null ? '' : v).trim().toUpperCase();
  }

  function normUnitId(v) {
    if (v === undefined || v === null) return '';
    return String(v).trim();
  }

  function normYear(v) {
    var n = toFiniteNumber(v);
    if (!isFinite(n) || Math.floor(n) !== n) return NaN;
    if (n < 1000 || n > 9999) return NaN;
    return n;
  }

  function officialUrl(year) {
    return OFFICIAL_DATA_BASE + year + '/gtamap_adm0_' + year + '.geoparquet';
  }

  function copyOwn(dst, src) {
    if (!src || typeof src !== 'object' || isArray(src)) return dst;
    var keys = Object.keys(src);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (k === '__proto__') continue;
      dst[k] = src[k];
    }
    return dst;
  }

  function fetchIndexJson(url) {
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
      if (isAbortError(err)) throw err;
      throw makeError('FETCH_FAILED', 'Failed to load ' + url + ': ' +
        (err && err.message ? err.message : String(err)));
    });
  }

  function normalizeIndexTop(raw) {
    if (!raw || typeof raw !== 'object' || isArray(raw)) {
      throw makeError('INDEX_INVALID', 'Global ADM0 index must be a JSON object');
    }
    if (raw.v !== 1) {
      throw makeError('INDEX_INVALID', 'Global ADM0 index must have v=1', { v: raw.v });
    }
    if (raw.scope !== SCOPE) {
      throw makeError('SCOPE_MISMATCH',
        'Global ADM0 index scope must be ' + SCOPE + ', got ' + String(raw.scope),
        { expected: SCOPE, got: raw.scope });
    }
    if (!raw.years || typeof raw.years !== 'object' || isArray(raw.years)) {
      throw makeError('INDEX_INVALID', 'Global ADM0 index must contain a years object');
    }
    return raw;
  }

  function loadIndex(signal) {
    if (indexState) return Promise.resolve(indexState);
    if (!indexPromise) {
      indexPromise = fetchIndexJson(INDEX_URL).then(function (raw) {
        var normalized = normalizeIndexTop(raw);
        indexState = normalized;
        return normalized;
      }).catch(function (err) {
        indexPromise = null;
        if (isAbortError(err)) throw err;
        if (err && (err.code === 'SCOPE_MISMATCH' || err.code === 'INDEX_INVALID')) throw err;
        throw makeError('INDEX_UNAVAILABLE',
          'Global ADM0 index unavailable: ' + (err && err.message ? err.message : String(err)),
          { url: INDEX_URL, status: err && err.status });
      });
    }
    return raceSignal(indexPromise, signal);
  }

  function getYearEntry(index, year) {
    var key = String(year);
    if (!own(index.years, key)) {
      throw makeError('FEATURE_NOT_FOUND', 'No global ADM0 index for year ' + year,
        { year: year, scope: SCOPE });
    }
    var raw = index.years[key];
    if (!raw || typeof raw !== 'object' || isArray(raw)) {
      throw makeError('INDEX_INVALID', 'Invalid global ADM0 year entry for ' + key);
    }
    var expectedUrl = officialUrl(year);
    if (typeof raw.url !== 'string' || raw.url !== expectedUrl) {
      throw makeError('SOURCE_MISMATCH',
        'Global ADM0 source URL must be exactly ' + expectedUrl,
        { expected: expectedUrl, got: raw.url });
    }
    var bytes = toSafeInteger(raw.bytes);
    if (!isFinite(bytes) || bytes <= 0) {
      throw makeError('INDEX_INVALID', 'Invalid global ADM0 file bytes for ' + key, { bytes: raw.bytes });
    }
    var sha = typeof raw.sha256 === 'string' ? raw.sha256.trim() : '';
    if (!/^[0-9a-fA-F]{64}$/.test(sha)) {
      throw makeError('INDEX_INVALID', 'Invalid global ADM0 sha256 for ' + key);
    }
    if (!isArray(raw.units)) {
      throw makeError('INDEX_INVALID', 'Missing global ADM0 units for ' + key);
    }
    return {
      year: year,
      url: expectedUrl,
      bytes: bytes,
      sha256: sha.toLowerCase(),
      units: raw.units
    };
  }

  function safeUnitField(value, name, min) {
    var n = toSafeInteger(value);
    if (!isFinite(n) || n < min) {
      throw makeError('INDEX_INVALID', 'Invalid unit ' + name + ' in global ADM0 index', { field: name });
    }
    return n;
  }

  function selectUnit(yearInfo, iso3, unitId) {
    var matches = [];
    var units = yearInfo.units;
    for (var i = 0; i < units.length; i++) {
      var raw = units[i];
      if (!raw || typeof raw !== 'object' || isArray(raw)) continue;
      if (typeof raw.unit_id !== 'string' || raw.unit_id !== unitId) continue;
      matches.push(raw);
    }
    if (!matches.length) {
      throw makeError('FEATURE_NOT_FOUND',
        'No global ADM0 unit_id ' + unitId + ' in year ' + yearInfo.year,
        { iso3: iso3, unit_id: unitId, year: yearInfo.year, scope: SCOPE });
    }
    if (matches.length > 1) {
      throw makeError('AMBIGUOUS_FEATURE',
        'unit_id is not unique in global ADM0 year ' + yearInfo.year + ': ' + unitId,
        { unit_id: unitId, year: yearInfo.year });
    }
    var unit = matches[0];
    if (typeof unit.iso3 !== 'string' || unit.iso3 !== iso3) {
      if (String(unit.iso3 == null ? '' : unit.iso3).trim().toUpperCase() !== iso3) {
        throw makeError('ISO3_MISMATCH',
          'unit_id ' + unitId + ' belongs to iso3 ' + String(unit.iso3) + ', not ' + iso3,
          { requested: iso3, unit_iso3: unit.iso3, unit_id: unitId });
      }
      throw makeError('INDEX_INVALID',
        'Global ADM0 unit iso3 must be uppercase: ' + String(unit.iso3));
    }
    var props = unit.properties;
    if (!props || typeof props !== 'object' || isArray(props)) {
      throw makeError('INDEX_INVALID', 'Global ADM0 unit properties must be an object',
        { unit_id: unitId, iso3: iso3 });
    }
    if (own(props, 'unit_id') && String(props.unit_id) !== unitId) {
      throw makeError('INDEX_INVALID', 'Unit properties.unit_id does not match unit_id',
        { unit_id: unitId, properties_unit_id: props.unit_id });
    }
    if (own(props, 'iso3') && String(props.iso3).trim().toUpperCase() !== iso3) {
      throw makeError('INDEX_INVALID', 'Unit properties.iso3 does not match iso3',
        { iso3: iso3, properties_iso3: props.iso3 });
    }
    if (own(props, 'snapshot_year') &&
        String(props.snapshot_year).trim() !== String(yearInfo.year)) {
      throw makeError('YEAR_MISMATCH',
        'Unit properties.snapshot_year does not match requested year ' + yearInfo.year,
        { year: yearInfo.year, snapshot_year: props.snapshot_year, unit_id: unitId });
    }

    var rowGroup = safeUnitField(unit.rowGroup, 'rowGroup', 0);
    var rowWithinGroup = safeUnitField(unit.rowWithinGroup, 'rowWithinGroup', 0);
    var geometryOffset = safeUnitField(unit.geometryOffset, 'geometryOffset', 0);
    var geometryLength = safeUnitField(unit.geometryLength, 'geometryLength', 1);
    var numValues = safeUnitField(unit.numValues, 'numValues', 1);
    if (rowWithinGroup >= numValues) {
      throw makeError('INDEX_INVALID', 'rowWithinGroup out of range for numValues',
        { rowWithinGroup: rowWithinGroup, numValues: numValues });
    }
    if (geometryOffset + geometryLength > yearInfo.bytes ||
        geometryOffset + geometryLength > 9007199254740991) {
      throw makeError('INDEX_INVALID', 'Geometry byte range is outside the global ADM0 file',
        { geometryOffset: geometryOffset, geometryLength: geometryLength, bytes: yearInfo.bytes });
    }

    var propsCopy = {};
    copyOwn(propsCopy, props);
    return {
      iso3: iso3,
      unitId: unitId,
      rowGroup: rowGroup,
      rowWithinGroup: rowWithinGroup,
      geometryOffset: geometryOffset,
      geometryLength: geometryLength,
      numValues: numValues,
      properties: propsCopy
    };
  }

  function validateOptions(opts) {
    opts = opts || {};
    if (typeof opts !== 'object' || isArray(opts)) {
      throw makeError('BAD_REQUEST', 'getFeature requires an options object');
    }
    var iso3 = normIso(opts.iso3);
    if (!/^[A-Z]{3}$/.test(iso3)) {
      throw makeError('BAD_REQUEST', 'iso3 must be a three-letter ISO3 code');
    }
    var unitId = normUnitId(opts.unit_id);
    if (!unitId) {
      throw makeError('BAD_REQUEST', 'unit_id is required');
    }
    var year = normYear(opts.year);
    if (!isFinite(year)) {
      throw makeError('BAD_REQUEST', 'year must be a four-digit integer');
    }
    var signal = opts.signal;
    if (signal !== undefined && signal !== null && typeof signal !== 'object') {
      throw makeError('BAD_REQUEST', 'signal must be an AbortSignal');
    }
    return { iso3: iso3, unitId: unitId, year: year, signal: signal || null };
  }

  function getReader() {
    var reader = global.GTAMAP_PARQUET_READER;
    if (!reader || typeof reader.readGeometry !== 'function') {
      throw makeError('DECODER_UNAVAILABLE', 'GTAMAP_PARQUET_READER.readGeometry is unavailable');
    }
    return reader;
  }

  /* Serialize actual geometry reads: a slow/giant decode must never overlap
   * with another decode in the same page. Callers that abort while queued are
   * rejected promptly and never invoke readGeometry. */
  function enqueueRead(task, signal) {
    if (isAborted(signal)) return Promise.reject(abortError());
    var run = readQueue.then(function () {
      if (isAborted(signal)) throw abortError();
      return task();
    });
    readQueue = run.then(function () { return null; }, function () { return null; });
    return raceSignal(run, signal);
  }

  function normalizeDecoded(result) {
    if (!result || typeof result !== 'object') {
      throw makeError('DECODE_INVALID', 'reader returned no geometry');
    }
    var geometry = null;
    var decodedProps = null;
    if (result.type === 'Feature' && result.geometry && typeof result.geometry === 'object') {
      geometry = result.geometry;
      decodedProps = result.properties || null;
    } else if (result.geometry && typeof result.geometry === 'object') {
      geometry = result.geometry;
      decodedProps = result.properties || null;
    } else {
      geometry = result;
    }
    if (!geometry || typeof geometry !== 'object' || !GEOMETRY_TYPES[geometry.type]) {
      throw makeError('DECODE_INVALID', 'reader returned an invalid GeoJSON geometry');
    }
    return { geometry: geometry, properties: decodedProps };
  }

  function buildFeature(unit, decoded, req, url) {
    var props = {};
    copyOwn(props, unit.properties);
    copyOwn(props, decoded.properties);
    props.unit_id = unit.unitId;
    props.iso3 = unit.iso3;
    if (!own(props, 'level')) props.level = 'ADM0';
    if (!own(props, 'snapshot_year') ||
        String(props.snapshot_year).trim() !== String(req.year)) {
      props.snapshot_year = req.year;
    }
    props.sourceYear = req.year;
    props.requestedYear = req.year;
    props.exactYear = true;
    props.scope = SCOPE;
    props.geometry_quality = 'full';
    props.geometry_source = url;
    var feature = { type: 'Feature', properties: props, geometry: decoded.geometry };
    if (unit.unitId) feature.id = unit.unitId;
    return feature;
  }

  function makeSourceRange(unit, yearInfo) {
    return {
      url: yearInfo.url,
      parquetStart: 0,
      parquetLength: yearInfo.bytes,
      rowGroup: unit.rowGroup,
      geometryOffset: unit.geometryOffset,
      geometryLength: unit.geometryLength,
      numValues: unit.numValues,
      rowWithinGroup: unit.rowWithinGroup
    };
  }

  function buildDegradedResult(unit, yearInfo, req) {
    var url = yearInfo.url;
    return {
      feature: null,
      quality: 'unavailable',
      scope: SCOPE,
      source: url,
      sourceUrl: url,
      officialUrl: url,
      sourceYear: req.year,
      requestedYear: req.year,
      exactYear: true,
      yearRule: 'exact_year',
      iso3: unit.iso3,
      unit_id: unit.unitId,
      degraded: true,
      degradedReason: 'GEOMETRY_BUDGET_EXCEEDED',
      skippedDecode: true,
      skippedReason: 'unit_geometry_budget_exceeded',
      reason: 'unit_geometry_budget_exceeded',
      limit: 'unitGeometryBytes',
      geometryLength: unit.geometryLength,
      geometryRequestBytes: unit.geometryLength,
      maxBytes: MAX_UNIT_GEOMETRY_BYTES,
      maxUnitGeometryBytes: MAX_UNIT_GEOMETRY_BYTES,
      sourceRange: makeSourceRange(unit, yearInfo),
      message: 'Global ADM0 unit geometry length ' + unit.geometryLength +
        ' exceeds safe unit budget ' + MAX_UNIT_GEOMETRY_BYTES +
        '; refusing to decode. Official source: ' + url
    };
  }

  function getFeature(opts) {
    var req;
    try {
      req = validateOptions(opts);
    } catch (err) {
      return Promise.reject(err);
    }
    var signal = req.signal;
    if (isAborted(signal)) return Promise.reject(abortError());

    return loadIndex(signal).then(function (index) {
      if (isAborted(signal)) throw abortError();
      var yearInfo = getYearEntry(index, req.year);
      var unit = selectUnit(yearInfo, req.iso3, req.unitId);

      if (unit.geometryLength > MAX_UNIT_GEOMETRY_BYTES) {
        return buildDegradedResult(unit, yearInfo, req);
      }

      var sourceUrl = yearInfo.url;
      return enqueueRead(function () {
        if (isAborted(signal)) throw abortError();
        var reader = getReader();
        var callArgs = {
          url: sourceUrl,
          parquetStart: 0,
          parquetLength: yearInfo.bytes,
          rowGroup: unit.rowGroup,
          rowWithinGroup: unit.rowWithinGroup,
          geometryOffset: unit.geometryOffset,
          geometryLength: unit.geometryLength,
          numValues: unit.numValues
        };
        if (signal) callArgs.signal = signal;
        return Promise.resolve().then(function () {
          return reader.readGeometry(callArgs);
        });
      }, signal).then(function (rawDecoded) {
        if (isAborted(signal)) throw abortError();
        var decoded = normalizeDecoded(rawDecoded);
        var feature = buildFeature(unit, decoded, req, sourceUrl);
        return {
          feature: feature,
          quality: 'full',
          source: sourceUrl,
          sourceYear: req.year,
          requestedYear: req.year,
          exactYear: true,
          scope: SCOPE,
          yearRule: 'exact_year',
          sourceRange: makeSourceRange(unit, yearInfo)
        };
      }, function (err) {
        if (isAbortError(err) || isAborted(signal)) throw abortError();
        if (err && (err.code === 'DECODE_INVALID' || err.code === 'DECODER_UNAVAILABLE')) throw err;
        if (err && err.name === 'GTAMapGlobalAdm0Error') throw err;
        throw makeError('DECODE_FAILED',
          'Failed to decode global ADM0 ' + unit.iso3 + '/' + unit.unitId + ': ' +
          (err && err.message ? err.message : String(err)),
          { iso3: unit.iso3, unit_id: unit.unitId, year: req.year, source: sourceUrl });
      });
    });
  }

  function capabilities() {
    var reader = global.GTAMAP_PARQUET_READER;
    return {
      version: VERSION,
      available: !!(reader && typeof reader.readGeometry === 'function'),
      decoder: !!(reader && typeof reader.readGeometry === 'function'),
      indexUrl: INDEX_URL,
      scope: SCOPE,
      fullPrecision: true,
      serialized: true,
      maxUnitGeometryBytes: MAX_UNIT_GEOMETRY_BYTES,
      indexLoaded: !!indexState,
      officialSourceTemplate: OFFICIAL_DATA_BASE + '{year}/gtamap_adm0_{year}.geoparquet'
    };
  }

  function resetForTests() {
    indexPromise = null;
    indexState = null;
    readQueue = Promise.resolve();
  }

  global.GTAMAP_GLOBAL_ADM0 = {
    version: VERSION,
    capabilities: capabilities,
    getFeature: getFeature,
    __test: {
      reset: resetForTests,
      officialUrl: officialUrl,
      maxUnitGeometryBytes: MAX_UNIT_GEOMETRY_BYTES
    }
  };
})(typeof window !== 'undefined' ? window : this);
