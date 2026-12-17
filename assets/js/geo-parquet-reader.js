/*!
 * GTAmap GeoParquet geometry reader v1.0.0
 *
 * Copyright GTAmap Project. Original code licensed under CC BY 4.0
 * (see LICENSE at the repository root).
 *
 * Runtime dependencies are vendored, version-pinned, and loaded from the
 * same origin (no third-party CDN):
 *   - hyparquet 1.35.2 (MIT)  https://github.com/hyparam/hyparquet
 *   - fzstd 0.1.1 (MIT)       https://github.com/101arrowz/fzstd
 * License texts are in assets/vendor/geo-parquet/.
 *
 * Public API:
 *   window.GTAMAP_PARQUET_READER.readGeometry({
 *     url, parquetStart, parquetLength, rowGroup, rowWithinGroup,
 *     geometryOffset, geometryLength, numValues, signal
 *   }) -> Promise<GeoJSON geometry>
 *
 * geometryOffset is the absolute byte offset in the ZIP file (including the
 * parquet dictionary page), geometryLength is the parquet column chunk's
 * total_compressed_size, and numValues is the number of geometry values in
 * the row group. All row/row-group indexes are zero-based.
 *
 * geometryOffset, geometryLength and numValues are required for the indexed
 * path; a complete index never reads the parquet footer. Footer resolution
 * exists only behind an explicit allowFooterFallback: true opt-in and keeps
 * its strict footer-size guard.
 */
(function (global) {
  'use strict';

  var VERSION = '1.0.0';
  var ENTRY_RELATIVE_PATH = '../vendor/geo-parquet/entry-1.0.0.js';

  /* Each HTTP request must be a single byte range and at most 8 MiB. */
  var MAX_RANGE_BYTES = 8 * 1024 * 1024;
  var FOOTER_TAIL_BYTES = 256 * 1024;
  var MAX_FOOTER_BYTES = 64 * 1024 * 1024;
  var MAX_CHUNK_BYTES = 512 * 1024 * 1024;
  var MAX_PAGE_UNCOMPRESSED_BYTES = 512 * 1024 * 1024;
  var MAX_TOTAL_UNCOMPRESSED_BYTES = 512 * 1024 * 1024;

  /* Bounds on decoded GeoJSON allocation (JPN ADM0 max ~10.3M points / 165MB WKB fits).
   * Exceeding the budget fails the whole request instead of dropping geometry parts. */
  var MAX_DECODED_POINTS = 12000000;
  var MAX_DECODED_MEMORY_BYTES = 1024 * 1024 * 1024;
  var EST_POINT_BYTES = 64;
  var EST_RING_BYTES = 32;
  var EST_PART_BYTES = 16;

  /* Bounded decoded-geometry LRU cache (estimated output weight). */
  var CACHE_MAX_ENTRIES = 32;
  var CACHE_MAX_WEIGHT = 64 * 1024 * 1024;
  var CACHE_MAX_ITEM_WEIGHT = 16 * 1024 * 1024;

  /* Shared in-flight/decompressed chunk cache for multi-row geometry chunks. */
  var CHUNK_CACHE_MAX_ENTRIES = 24;
  var CHUNK_CACHE_MAX_WEIGHT = 32 * 1024 * 1024;
  var CHUNK_CACHE_MAX_ITEM_WEIGHT = 8 * 1024 * 1024;

  /* Memory-aware scheduling for concurrent requests. */
  var MEM_BUDGET_WEIGHT = 512 * 1024 * 1024;
  var MEM_WEIGHT_FACTOR = 4;
  var MAX_CONCURRENT = 4;

  var SCRIPT_SRC = '';
  try {
    if (typeof document !== 'undefined' && document) {
      if (document.currentScript && document.currentScript.src) {
        SCRIPT_SRC = String(document.currentScript.src);
      } else if (document.getElementsByTagName) {
        var scripts = document.getElementsByTagName('script');
        for (var si = scripts.length - 1; si >= 0; si--) {
          var src = scripts[si] && scripts[si].src;
          if (src && /geo-parquet-reader\.js(?:[?#]|$)/.test(src)) {
            SCRIPT_SRC = String(src);
            break;
          }
        }
      }
    }
  } catch (e) {
    SCRIPT_SRC = '';
  }

  var cache = new Map();
  var cacheWeight = 0;

  var chunkCache = new Map();
  var chunkCacheWeight = 0;
  var chunkJobs = new Map();

  var activeCount = 0;
  var activeWeight = 0;
  var waitQueue = [];

  var deps = null;
  var depsPromise = null;

  function fail(message) {
    var err = new Error('GTAMAP_PARQUET_READER: ' + message);
    err.name = 'GeoParquetReaderError';
    return err;
  }

  function createAbortError(signal) {
    var reason = signal && signal.reason;
    if (reason && typeof reason === 'object' && reason.name === 'AbortError') return reason;
    try {
      if (typeof DOMException !== 'undefined') {
        return new DOMException('The operation was aborted.', 'AbortError');
      }
    } catch (e) { /* ignore */ }
    var err = new Error('The operation was aborted.');
    err.name = 'AbortError';
    if (typeof err.code === 'undefined') err.code = 20;
    return err;
  }

  function throwIfAborted(signal) {
    if (signal && signal.aborted) throw createAbortError(signal);
  }

  function toInteger(value, name, min) {
    if (typeof value === 'string' && value.trim() !== '') value = Number(value);
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
      throw fail(name + ' must be a safe integer');
    }
    if (value < min) throw fail(name + ' must be >= ' + min);
    return value;
  }

  function bigIntToSafeNumber(value, name) {
    if (typeof value === 'bigint') {
      if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw fail(name + ' is outside the safe integer range');
      }
      return Number(value);
    }
    return toInteger(value, name, 0);
  }

  function optionalNonNegativeOffset(value, name) {
    if (value === null || value === undefined) return null;
    if (typeof value === 'bigint') {
      if (value < 0n) return null;
      if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw fail(name + ' is outside the safe integer range');
      }
      return Number(value);
    }
    if (typeof value === 'number') {
      if (!Number.isFinite(value) || value < 0) return null;
      if (!Number.isSafeInteger(value)) throw fail(name + ' must be a safe integer');
      return value;
    }
    if (typeof value === 'string' && value.trim() !== '') {
      var n = Number(value);
      if (!Number.isFinite(n) || n < 0) return null;
      if (!Number.isSafeInteger(n)) throw fail(name + ' must be a safe integer');
      return n;
    }
    throw fail(name + ' has an invalid offset value');
  }

  function resolveEntryUrl() {
    if (typeof global.GTAMAP_PARQUET_DEPS_URL === 'string' && global.GTAMAP_PARQUET_DEPS_URL) {
      return global.GTAMAP_PARQUET_DEPS_URL;
    }
    if (SCRIPT_SRC) {
      try {
        return new URL(ENTRY_RELATIVE_PATH, SCRIPT_SRC).href;
      } catch (e) { /* fall through */ }
    }
    if (typeof location !== 'undefined' && location && location.href) {
      try {
        return new URL('/assets/vendor/geo-parquet/entry-1.0.0.js', location.href).href;
      } catch (e) { /* fall through */ }
    }
    return '/assets/vendor/geo-parquet/entry-1.0.0.js';
  }

  function loadDeps() {
    if (deps) return Promise.resolve(deps);
    if (global.GTAMAP_PARQUET_DEPS) {
      deps = global.GTAMAP_PARQUET_DEPS;
      return Promise.resolve(deps);
    }
    if (depsPromise) return depsPromise;
    var entryUrl = resolveEntryUrl();
    depsPromise = Promise.resolve()
      .then(function () { return import(entryUrl); })
      .then(function (mod) {
        if (!mod || typeof mod.readColumn !== 'function' ||
            typeof mod.parquetMetadata !== 'function' ||
            typeof mod.fzstdDecompress !== 'function') {
          throw fail('invalid geo-parquet dependency module');
        }
        deps = mod;
        return deps;
      })
      .catch(function (err) {
        depsPromise = null;
        if (err && err.name === 'GeoParquetReaderError') throw err;
        throw fail('failed to load geo-parquet dependencies from ' + entryUrl + ': ' +
          (err && err.message ? err.message : String(err)));
      });
    return depsPromise;
  }

  function cancelBody(res) {
    try {
      if (res && res.body && typeof res.body.cancel === 'function') {
        var p = res.body.cancel();
        if (p && typeof p.catch === 'function') p.catch(function () {});
      }
    } catch (e) { /* ignore */ }
  }

  function isFixedProductionRangeUrl(url) {
    try {
      if (typeof url !== 'string') return false;
      var u = new URL(url);
      if (u.protocol !== 'https:' || u.hostname !== 'data.gtamapdata.org') return false;
      if (u.port && u.port !== '443') return false;
      if (u.username || u.password) return false;
      if (u.pathname.indexOf('/data/packages/') !== 0) return false;
      return true;
    } catch (e) {
      return false;
    }
  }

  async function fetchVerifiedRange(url, start, length, signal) {
    throwIfAborted(signal);
    var end = start + length - 1;
    if (!(Number.isSafeInteger(start) && start >= 0 && Number.isSafeInteger(length) && length > 0)) {
      throw fail('invalid range request ' + start + '+' + length);
    }
    if (length > MAX_RANGE_BYTES) throw fail('internal range request exceeds 8 MiB segment limit');
    var fetchFn = (typeof global.fetch === 'function')
      ? global.fetch
      : (typeof fetch === 'function' ? fetch : null);
    if (!fetchFn) throw fail('fetch is unavailable');

    var requestInit = {
      method: 'GET',
      headers: { Range: 'bytes=' + start + '-' + end },
      signal: signal || undefined,
      credentials: 'same-origin'
    };
    var allowRetry = isFixedProductionRangeUrl(url);
    var attempt = 0;
    var res;
    while (true) {
      try {
        res = await fetchFn(url, requestInit);
      } catch (err) {
        if (signal && signal.aborted) throw createAbortError(signal);
        throw err;
      }
      if (res.status !== 206) {
        /* Never read or buffer a non-206 body (especially 200): cancel it immediately. */
        cancelBody(res);
        if (res.status === 200 && allowRetry && attempt === 0) {
          attempt = 1;
          throwIfAborted(signal);
          continue;
        }
        throw fail('expected HTTP 206 for Range bytes=' + start + '-' + end +
          ' but got HTTP ' + res.status + (attempt ? ' after retry' : ''));
      }
      break;
    }

    var contentLength = null;
    var contentRange = null;
    try {
      if (res.headers && typeof res.headers.get === 'function') {
        contentLength = res.headers.get('Content-Length');
        contentRange = res.headers.get('Content-Range');
      }
    } catch (e) { /* ignore header access errors */ }

    if (contentLength !== null && contentLength !== undefined && String(contentLength).trim() !== '') {
      var cl = Number(String(contentLength).trim());
      if (cl !== length) {
        cancelBody(res);
        throw fail('Content-Length mismatch: expected ' + length + ', got ' + contentLength);
      }
    }

    if (contentRange !== null && contentRange !== undefined && String(contentRange).trim() !== '') {
      var match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(String(contentRange).trim());
      if (!match) {
        cancelBody(res);
        throw fail('invalid Content-Range header: ' + contentRange);
      }
      var crStart = Number(match[1]);
      var crEnd = Number(match[2]);
      if (crStart !== start || crEnd !== end) {
        cancelBody(res);
        throw fail('Content-Range mismatch: expected bytes ' + start + '-' + end +
          ', got ' + contentRange);
      }
      if (match[3] !== '*') {
        var total = Number(match[3]);
        if (!Number.isFinite(total) || total < end + 1) {
          cancelBody(res);
          throw fail('invalid Content-Range total: ' + contentRange);
        }
      }
    }
    /* If Content-Range is hidden by CORS, status 206 + exact byteLength below still verify the response. */

    var buffer;
    try {
      buffer = await res.arrayBuffer();
    } catch (err) {
      if (signal && signal.aborted) throw createAbortError(signal);
      throw err;
    }
    if (!buffer || buffer.byteLength !== length) {
      throw fail('range response length mismatch: expected ' + length +
        ', got ' + (buffer ? buffer.byteLength : 0));
    }
    return buffer;
  }

  async function fetchSpan(url, start, length, signal) {
    if (!(Number.isSafeInteger(start) && start >= 0 && Number.isSafeInteger(length) && length > 0)) {
      throw fail('invalid byte span ' + start + '+' + length);
    }
    if (length <= MAX_RANGE_BYTES) {
      return fetchVerifiedRange(url, start, length, signal);
    }
    var out = new Uint8Array(length);
    var pos = 0;
    while (pos < length) {
      throwIfAborted(signal);
      var segLen = Math.min(MAX_RANGE_BYTES, length - pos);
      var seg = await fetchVerifiedRange(url, start + pos, segLen, signal);
      out.set(new Uint8Array(seg), pos);
      pos += segLen;
    }
    return out.buffer;
  }

  async function resolveChunkFromFooter(url, parquetStart, parquetLength, rowGroup,
    rowWithinGroup, provided, signal, loadedDeps) {
    if (parquetLength < 8) throw fail('parquetLength is too small to contain a parquet member');
    var tailLen = Math.min(parquetLength, FOOTER_TAIL_BYTES);
    var tailStart = parquetStart + parquetLength - tailLen;
    var tailBuffer = await fetchVerifiedRange(url, tailStart, tailLen, signal);
    var tail = new Uint8Array(tailBuffer);
    if (tail[tailLen - 4] !== 0x50 || tail[tailLen - 3] !== 0x41 ||
        tail[tailLen - 2] !== 0x52 || tail[tailLen - 1] !== 0x31) {
      throw fail('parquet member does not end with PAR1 magic');
    }
    var tailView = new DataView(tailBuffer);
    var metadataLength = tailView.getUint32(tailLen - 8, true);
    if (metadataLength === 0) throw fail('parquet footer metadata length is zero');
    if (metadataLength > MAX_FOOTER_BYTES) {
      throw fail('parquet footer metadata length ' + metadataLength + ' exceeds limit ' + MAX_FOOTER_BYTES);
    }
    if (metadataLength > parquetLength - 8) {
      throw fail('parquet footer metadata length ' + metadataLength + ' exceeds parquetLength');
    }
    var footerBytes;
    if (metadataLength + 8 <= tailLen) {
      footerBytes = tail.slice(tailLen - metadataLength - 8);
    } else {
      var missingLen = metadataLength - (tailLen - 8);
      var missingStart = parquetStart + parquetLength - 8 - metadataLength;
      var prefixBuffer = await fetchSpan(url, missingStart, missingLen, signal);
      var combined = new Uint8Array(metadataLength + 8);
      combined.set(new Uint8Array(prefixBuffer), 0);
      combined.set(tail, missingLen);
      footerBytes = combined;
    }

    var metadata;
    try {
      metadata = loadedDeps.parquetMetadata(footerBytes);
    } catch (err) {
      throw fail('failed to parse parquet footer: ' + (err && err.message ? err.message : String(err)));
    }
    if (!metadata || !metadata.row_groups) throw fail('parquet footer has no row groups');
    if (rowGroup >= metadata.row_groups.length) {
      throw fail('rowGroup ' + rowGroup + ' out of range (row groups: ' + metadata.row_groups.length + ')');
    }
    var rg = metadata.row_groups[rowGroup];
    var geoName = 'geometry';
    try {
      var kv = metadata.key_value_metadata || [];
      for (var i = 0; i < kv.length; i++) {
        if (kv[i] && kv[i].key === 'geo' && typeof kv[i].value === 'string') {
          var geo = JSON.parse(kv[i].value);
          if (geo && typeof geo.primary_column === 'string' && geo.primary_column) {
            geoName = geo.primary_column;
          }
          break;
        }
      }
    } catch (e) { /* default to geometry */ }

    function findChunk(name) {
      var cols = rg.columns || [];
      for (var ci = 0; ci < cols.length; ci++) {
        var meta = cols[ci] && cols[ci].meta_data;
        if (meta && meta.path_in_schema && meta.path_in_schema.length === 1 &&
            meta.path_in_schema[0] === name) {
          return cols[ci];
        }
      }
      return null;
    }
    var chunk = findChunk(geoName);
    if (!chunk && geoName !== 'geometry') chunk = findChunk('geometry');
    if (!chunk) throw fail('geometry column chunk not found in rowGroup ' + rowGroup);
    var chunkMeta = chunk.meta_data;
    var numValues = bigIntToSafeNumber(chunkMeta.num_values, 'numValues');
    var dataPageOffset = optionalNonNegativeOffset(chunkMeta.data_page_offset, 'data_page_offset');
    var dictOffset = optionalNonNegativeOffset(chunkMeta.dictionary_page_offset, 'dictionary_page_offset');
    var candidateOffsets = [];
    if (dataPageOffset !== null) candidateOffsets.push(dataPageOffset);
    if (dictOffset !== null) candidateOffsets.push(dictOffset);
    if (!candidateOffsets.length) {
      throw fail('geometry chunk has no non-negative page offset');
    }
    var relativeOffset = Math.min.apply(null, candidateOffsets);
    var chunkLength = bigIntToSafeNumber(chunkMeta.total_compressed_size, 'total_compressed_size');
    if (chunkLength <= 0) throw fail('geometry chunk has non-positive size');
    var absOffset = parquetStart + relativeOffset;
    if (absOffset < parquetStart || absOffset + chunkLength > parquetStart + parquetLength) {
      throw fail('geometry chunk lies outside parquet member');
    }
    if (provided.geometryOffset !== null && provided.geometryOffset !== undefined &&
        provided.geometryOffset !== absOffset) {
      throw fail('provided geometryOffset ' + provided.geometryOffset +
        ' disagrees with footer offset ' + absOffset);
    }
    if (provided.geometryLength !== null && provided.geometryLength !== undefined &&
        provided.geometryLength !== chunkLength) {
      throw fail('provided geometryLength ' + provided.geometryLength +
        ' disagrees with footer length ' + chunkLength);
    }
    if (provided.numValues !== null && provided.numValues !== undefined &&
        provided.numValues !== numValues) {
      throw fail('provided numValues ' + provided.numValues +
        ' disagrees with footer num_values ' + numValues);
    }
    if (rowWithinGroup >= numValues) {
      throw fail('rowWithinGroup ' + rowWithinGroup + ' out of range for numValues ' + numValues);
    }
    var repetitionType = 'OPTIONAL';
    try {
      var schema = metadata.schema || [];
      for (var s = 0; s < schema.length; s++) {
        if (schema[s] && schema[s].name === geoName && schema[s].type) {
          if (schema[s].repetition_type === 'REQUIRED') repetitionType = 'REQUIRED';
          break;
        }
      }
    } catch (e) { /* default optional */ }
    return {
      geometryOffset: absOffset,
      geometryLength: chunkLength,
      numValues: numValues,
      repetitionType: repetitionType
    };
  }

  /* Minimal ISO WKB (and common EWKB) decoder producing GeoJSON geometry with full double precision. */
  function parseWkb(bytes, signal) {
    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var state = {
      view: view,
      offset: 0,
      signal: signal || null,
      wkbBytes: bytes.byteLength,
      points: 0,
      rings: 0,
      parts: 0
    };
    var geometry = readWkbGeometry(state, 0);
    if (state.offset !== view.byteLength) {
      throw fail('WKB has ' + (view.byteLength - state.offset) + ' trailing byte(s)');
    }
    return geometry;
  }

  function reserveWkbBudget(state, addPoints, addRings, addParts) {
    state.points += addPoints || 0;
    state.rings += addRings || 0;
    state.parts += addParts || 0;
    if (state.points > MAX_DECODED_POINTS) {
      throw fail('decoded geometry exceeds point budget (' + state.points + ' > ' +
        MAX_DECODED_POINTS + ' points)');
    }
    var estimated = state.wkbBytes + state.points * EST_POINT_BYTES +
      state.rings * EST_RING_BYTES + state.parts * EST_PART_BYTES;
    if (estimated > MAX_DECODED_MEMORY_BYTES) {
      throw fail('decoded geometry exceeds memory budget (estimated ' + estimated +
        ' bytes > ' + MAX_DECODED_MEMORY_BYTES + ' bytes)');
    }
  }

  function wkbEnsure(state, count) {
    if (count < 0 || state.offset + count > state.view.byteLength) {
      throw fail('WKB truncated at byte ' + state.offset + ' (need ' + count + ' more bytes, have ' +
        (state.view.byteLength - state.offset) + ')');
    }
  }

  function wkbCheckAbort(state) {
    if (state.signal && state.signal.aborted) throw createAbortError(state.signal);
  }

  function readWkbUint32(state, littleEndian) {
    wkbEnsure(state, 4);
    var value = state.view.getUint32(state.offset, littleEndian);
    state.offset += 4;
    return value;
  }

  function readWkbPosition(state, littleEndian, dims) {
    wkbCheckAbort(state);
    var byteLen = dims * 8;
    wkbEnsure(state, byteLen);
    var view = state.view;
    var off = state.offset;
    var pos;
    if (dims === 2) {
      pos = [view.getFloat64(off, littleEndian), view.getFloat64(off + 8, littleEndian)];
    } else if (dims === 3) {
      pos = [view.getFloat64(off, littleEndian), view.getFloat64(off + 8, littleEndian),
        view.getFloat64(off + 16, littleEndian)];
    } else {
      pos = new Array(dims);
      for (var d = 0; d < dims; d++) pos[d] = view.getFloat64(off + d * 8, littleEndian);
    }
    state.offset = off + byteLen;
    return pos;
  }

  function readWkbLine(state, littleEndian, dims) {
    var count = readWkbUint32(state, littleEndian);
    wkbEnsure(state, count * dims * 8);
    reserveWkbBudget(state, count, 0, 0);
    var points = new Array(count);
    for (var i = 0; i < count; i++) {
      points[i] = readWkbPosition(state, littleEndian, dims);
    }
    return points;
  }

  function readWkbPolygon(state, littleEndian, dims) {
    var ringCount = readWkbUint32(state, littleEndian);
    wkbEnsure(state, ringCount * 4);
    reserveWkbBudget(state, 0, ringCount, 0);
    var rings = new Array(ringCount);
    for (var r = 0; r < ringCount; r++) {
      wkbCheckAbort(state);
      var pointCount = readWkbUint32(state, littleEndian);
      wkbEnsure(state, pointCount * dims * 8);
      reserveWkbBudget(state, pointCount, 0, 0);
      var ring = new Array(pointCount);
      for (var i = 0; i < pointCount; i++) {
        ring[i] = readWkbPosition(state, littleEndian, dims);
      }
      rings[r] = ring;
    }
    return rings;
  }

  function readWkbGeometry(state, depth) {
    if (depth > 32) throw fail('WKB geometry nesting is too deep');
    wkbCheckAbort(state);
    wkbEnsure(state, 5);
    var byteOrder = state.view.getUint8(state.offset);
    if (byteOrder !== 0 && byteOrder !== 1) throw fail('WKB invalid byte order byte ' + byteOrder);
    var littleEndian = byteOrder === 1;
    state.offset += 1;
    var rawType = state.view.getUint32(state.offset, littleEndian);
    state.offset += 4;

    var baseType;
    var hasZ = false;
    var hasM = false;
    var unsignedType = rawType >>> 0;
    if ((unsignedType & 0xE0000000) !== 0) {
      /* EWKB flags: Z=0x80000000, M=0x40000000, SRID=0x20000000 */
      hasZ = (unsignedType & 0x80000000) !== 0;
      hasM = (unsignedType & 0x40000000) !== 0;
      if ((unsignedType & 0x20000000) !== 0) {
        wkbEnsure(state, 4);
        state.offset += 4;
      }
      baseType = unsignedType & 0x000000FF;
    } else {
      var isoFlags = Math.floor(unsignedType / 1000);
      baseType = unsignedType % 1000;
      if (isoFlags === 1) hasZ = true;
      else if (isoFlags === 2) hasM = true;
      else if (isoFlags === 3) { hasZ = true; hasM = true; }
      else if (isoFlags !== 0) throw fail('WKB unsupported ISO type flags ' + isoFlags);
    }
    var dims = 2 + (hasZ ? 1 : 0) + (hasM ? 1 : 0);

    if (baseType === 1) {
      reserveWkbBudget(state, 1, 0, 0);
      var point = readWkbPosition(state, littleEndian, dims);
      var allNaN = true;
      for (var pi = 0; pi < point.length; pi++) {
        if (!Number.isNaN(point[pi])) { allNaN = false; break; }
      }
      return { type: 'Point', coordinates: allNaN ? [] : point };
    }
    if (baseType === 2) {
      return { type: 'LineString', coordinates: readWkbLine(state, littleEndian, dims) };
    }
    if (baseType === 3) {
      return { type: 'Polygon', coordinates: readWkbPolygon(state, littleEndian, dims) };
    }
    if (baseType === 4 || baseType === 5 || baseType === 6) {
      var childCount = readWkbUint32(state, littleEndian);
      wkbEnsure(state, childCount * 5);
      reserveWkbBudget(state, 0, 0, childCount);
      var coords = new Array(childCount);
      var expectedType = baseType === 4 ? 'Point' : (baseType === 5 ? 'LineString' : 'Polygon');
      var geoType = baseType === 4 ? 'MultiPoint' : (baseType === 5 ? 'MultiLineString' : 'MultiPolygon');
      for (var i = 0; i < childCount; i++) {
        var child = readWkbGeometry(state, depth + 1);
        if (child.type !== expectedType) {
          throw fail('WKB ' + geoType + ' contains ' + child.type + ' child geometry');
        }
        coords[i] = child.coordinates;
      }
      return { type: geoType, coordinates: coords };
    }
    if (baseType === 7) {
      var geoCount = readWkbUint32(state, littleEndian);
      wkbEnsure(state, geoCount * 5);
      reserveWkbBudget(state, 0, 0, geoCount);
      var geometries = new Array(geoCount);
      for (var g = 0; g < geoCount; g++) {
        geometries[g] = readWkbGeometry(state, depth + 1);
      }
      return { type: 'GeometryCollection', geometries: geometries };
    }
    throw fail('WKB unsupported geometry type ' + baseType);
  }

  function validateZstdFrameSize(input, expectedSize, maxSize) {
    if (!input || input.length < 5) throw fail('ZSTD page is too short');
    if (input[0] !== 0x28 || input[1] !== 0xB5 || input[2] !== 0x2F || input[3] !== 0xFD) {
      throw fail('invalid ZSTD frame magic');
    }
    var descriptor = input[4];
    var singleSegment = (descriptor >> 5) & 1;
    var fcsFlag = descriptor >> 6;
    var dictIdFlag = descriptor & 3;
    var fcsOffset = 5 + (singleSegment ? 0 : 1) + [0, 1, 2, 4][dictIdFlag];
    var fcsSize = fcsFlag === 0 ? (singleSegment ? 1 : 0) : [0, 2, 4, 8][fcsFlag];
    if (!fcsSize) return;
    if (input.length < fcsOffset + fcsSize) throw fail('truncated ZSTD frame content size');
    var declared = 0;
    if (fcsSize === 8) {
      var hi = input[fcsOffset + 4] | (input[fcsOffset + 5] << 8) |
        (input[fcsOffset + 6] << 16) | (input[fcsOffset + 7] << 24);
      var lo = (input[fcsOffset] | (input[fcsOffset + 1] << 8) |
        (input[fcsOffset + 2] << 16) | (input[fcsOffset + 3] << 24)) >>> 0;
      if (hi !== 0 || lo > maxSize) {
        throw fail('ZSTD frame content size ' + lo + ' exceeds limit ' + maxSize);
      }
      declared = lo;
    } else {
      for (var i = fcsSize - 1; i >= 0; i--) declared = declared * 256 + input[fcsOffset + i];
      if (fcsFlag === 1) declared += 256;
    }
    if (declared > maxSize) {
      throw fail('ZSTD frame content size ' + declared + ' exceeds limit ' + maxSize);
    }
    if (declared > expectedSize) {
      throw fail('ZSTD frame content size ' + declared +
        ' exceeds parquet page size ' + expectedSize);
    }
  }

  function readGeometryChunk(loadedDeps, buffer, numValues, signal, repetitionType) {
    throwIfAborted(signal);
    var totalUncompressed = 0;
    var schemaPath = [
      { element: { name: 'schema', num_children: 1 }, children: [], path: [], count: 2 },
      {
        element: {
          name: 'geometry',
          type: 'BYTE_ARRAY',
          repetition_type: repetitionType === 'REQUIRED' ? 'REQUIRED' : 'OPTIONAL'
        },
        children: [],
        path: ['geometry'],
        count: 1
      }
    ];
    var columnDecoder = {
      pathInSchema: ['geometry'],
      element: schemaPath[1].element,
      schemaPath: schemaPath,
      type: 'BYTE_ARRAY',
      codec: 'ZSTD',
      compressors: {
        ZSTD: function (input, outputLength) {
          outputLength = Number(outputLength);
          if (!Number.isSafeInteger(outputLength) || outputLength < 0) {
            throw fail('invalid uncompressed page size');
          }
          if (outputLength > MAX_PAGE_UNCOMPRESSED_BYTES) {
            throw fail('uncompressed page size ' + outputLength + ' exceeds limit ' +
              MAX_PAGE_UNCOMPRESSED_BYTES);
          }
          totalUncompressed += outputLength;
          if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES) {
            throw fail('total uncompressed chunk size exceeds limit ' + MAX_TOTAL_UNCOMPRESSED_BYTES);
          }
          validateZstdFrameSize(input, outputLength, MAX_PAGE_UNCOMPRESSED_BYTES);
          var result = loadedDeps.fzstdDecompress(input);
          if (!result || result.length !== outputLength) {
            throw fail('ZSTD decompressed length ' + (result ? result.length : 0) +
              ' does not match parquet page size ' + outputLength);
          }
          return result;
        }
      },
      parsers: {},
      utf8: false
    };
    var reader = { view: new DataView(buffer), offset: 0 };
    var result;
    try {
      result = loadedDeps.readColumn(
        reader,
        { groupStart: 0, selectStart: 0, selectEnd: numValues },
        columnDecoder
      );
    } catch (err) {
      if (err && err.name === 'GeoParquetReaderError') throw err;
      throw fail('failed to decode geometry column chunk: ' +
        (err && err.message ? err.message : String(err)));
    }
    reader = null;
    buffer = null;
    throwIfAborted(signal);

    var values = [];
    var chunks = (result && result.data) ? result.data : [];
    for (var i = 0; i < chunks.length; i++) {
      var chunk = chunks[i];
      if (!chunk) continue;
      for (var j = 0; j < chunk.length; j++) values.push(chunk[j]);
    }
    if (values.length !== numValues) {
      throw fail('geometry value count mismatch: expected ' + numValues + ', decoded ' + values.length);
    }
    return { values: values, uncompressedBytes: totalUncompressed };
  }

  function selectWkbFromChunk(values, rowWithinGroup) {
    var wkb = values[rowWithinGroup];
    if (wkb === null || wkb === undefined) return null;
    if (!(wkb instanceof Uint8Array) && ArrayBuffer.isView(wkb) &&
        wkb.BYTES_PER_ELEMENT === 1) {
      wkb = new Uint8Array(wkb.buffer, wkb.byteOffset, wkb.byteLength);
    }
    if (!(wkb instanceof Uint8Array)) {
      throw fail('geometry row ' + rowWithinGroup + ' is not WKB bytes');
    }
    if (wkb.byteLength === 0) return null;
    return wkb;
  }

  function makeCacheKey(url, offset, length, numValues, rowWithinGroup) {
    return url + '\n' + offset + ':' + length + ':' + numValues + ':' + rowWithinGroup;
  }

  function makeChunkKey(url, offset, length, numValues, repetitionType) {
    return url + '\n' + offset + ':' + length + ':' + numValues + ':' +
      (repetitionType === 'REQUIRED' ? 'R' : 'O');
  }

  function cacheGet(key) {
    if (!cache.has(key)) return undefined;
    var entry = cache.get(key);
    cache.delete(key);
    cache.set(key, entry);
    return entry.geometry;
  }

  function cachePut(key, geometry, wkbBytes) {
    var weight = Math.max(1, wkbBytes * 4);
    if (weight > CACHE_MAX_ITEM_WEIGHT) return;
    if (cache.has(key)) {
      var previous = cache.get(key);
      cacheWeight -= previous.weight;
      cache.delete(key);
    }
    cache.set(key, { geometry: geometry, weight: weight });
    cacheWeight += weight;
    while (cache.size > CACHE_MAX_ENTRIES || cacheWeight > CACHE_MAX_WEIGHT) {
      var oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      var oldest = cache.get(oldestKey);
      cache.delete(oldestKey);
      cacheWeight -= oldest.weight;
    }
  }

  function chunkCacheGet(key) {
    if (!chunkCache.has(key)) return undefined;
    var entry = chunkCache.get(key);
    chunkCache.delete(key);
    chunkCache.set(key, entry);
    return entry;
  }

  function chunkCachePut(key, values, uncompressedBytes) {
    var weight = uncompressedBytes + values.length * 8;
    if (weight > CHUNK_CACHE_MAX_ITEM_WEIGHT) return;
    if (chunkCache.has(key)) {
      var previous = chunkCache.get(key);
      chunkCacheWeight -= previous.weight;
      chunkCache.delete(key);
    }
    chunkCache.set(key, { values: values, weight: weight });
    chunkCacheWeight += weight;
    while (chunkCache.size > CHUNK_CACHE_MAX_ENTRIES || chunkCacheWeight > CHUNK_CACHE_MAX_WEIGHT) {
      var oldestKey = chunkCache.keys().next().value;
      if (oldestKey === undefined) break;
      var oldest = chunkCache.get(oldestKey);
      chunkCache.delete(oldestKey);
      chunkCacheWeight -= oldest.weight;
    }
  }

  function getSharedChunk(chunkKey, factory, signal) {
    throwIfAborted(signal);
    var cached = chunkCacheGet(chunkKey);
    if (cached !== undefined) return Promise.resolve(cached);

    var job = chunkJobs.get(chunkKey);
    if (!job) {
      job = {
        waiters: 0,
        settled: false,
        controller: (typeof AbortController !== 'undefined' && AbortController)
          ? new AbortController()
          : null
      };
      var jobSignal = job.controller ? job.controller.signal : null;
      job.promise = Promise.resolve()
        .then(function () { return factory(jobSignal); })
        .then(function (result) {
          job.settled = true;
          if (chunkJobs.get(chunkKey) === job) chunkJobs.delete(chunkKey);
          if (job.waiters > 0 && result) {
            chunkCachePut(chunkKey, result.values, result.uncompressedBytes);
          }
          return result;
        }, function (err) {
          job.settled = true;
          if (chunkJobs.get(chunkKey) === job) chunkJobs.delete(chunkKey);
          throw err;
        });
      job.promise.catch(function () {});
      chunkJobs.set(chunkKey, job);
    }
    job.waiters++;
    return new Promise(function (resolve, reject) {
      var done = false;
      function cleanup() {
        if (signal && typeof signal.removeEventListener === 'function') {
          signal.removeEventListener('abort', onAbort);
        }
      }
      function onAbort() {
        if (done) return;
        done = true;
        cleanup();
        job.waiters--;
        if (job.waiters <= 0 && !job.settled) {
          if (job.controller) {
            try { job.controller.abort(); } catch (e) { /* ignore */ }
          }
          if (chunkJobs.get(chunkKey) === job) chunkJobs.delete(chunkKey);
        }
        reject(createAbortError(signal));
      }
      if (signal && typeof signal.addEventListener === 'function') {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      job.promise.then(function (result) {
        if (done) return;
        done = true;
        cleanup();
        job.waiters--;
        resolve(result);
      }, function (err) {
        if (done) return;
        done = true;
        cleanup();
        job.waiters--;
        if (signal && signal.aborted) reject(createAbortError(signal));
        else reject(err);
      });
    });
  }

  function clearCache() {
    cache.clear();
    cacheWeight = 0;
    chunkCache.clear();
    chunkCacheWeight = 0;
  }

  function cacheStats() {
    return {
      entries: cache.size,
      weightBytes: cacheWeight,
      chunkEntries: chunkCache.size,
      chunkWeightBytes: chunkCacheWeight
    };
  }

  function canAcquire(weight) {
    if (activeCount >= MAX_CONCURRENT) return false;
    if (activeCount === 0) return true;
    return (activeWeight + weight) <= MEM_BUDGET_WEIGHT;
  }

  function drainWaitQueue() {
    var pending = waitQueue.slice();
    for (var i = 0; i < pending.length; i++) {
      if (pending[i].tryAcquire()) {
        var idx = waitQueue.indexOf(pending[i]);
        if (idx >= 0) waitQueue.splice(idx, 1);
      }
    }
  }

  function acquireBudget(weight, signal) {
    weight = Math.min(MEM_BUDGET_WEIGHT, Math.max(1, weight));
    return new Promise(function (resolve, reject) {
      if (signal && signal.aborted) {
        reject(createAbortError(signal));
        return;
      }
      var settled = false;
      function cleanup() {
        if (signal && typeof signal.removeEventListener === 'function') {
          signal.removeEventListener('abort', onAbort);
        }
      }
      function onAbort() {
        if (settled) return;
        settled = true;
        cleanup();
        var idx = waitQueue.indexOf(waiter);
        if (idx >= 0) waitQueue.splice(idx, 1);
        reject(createAbortError(signal));
      }
      var waiter = {
        tryAcquire: function () {
          if (settled) return true;
          if (!canAcquire(weight)) return false;
          settled = true;
          cleanup();
          activeCount++;
          activeWeight += weight;
          var released = false;
          resolve(function release() {
            if (released) return;
            released = true;
            activeCount--;
            activeWeight -= weight;
            if (activeWeight < 0) activeWeight = 0;
            drainWaitQueue();
          });
          return true;
        }
      };
      if (signal && typeof signal.addEventListener === 'function') {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      if (waiter.tryAcquire()) return;
      waitQueue.push(waiter);
    });
  }

  async function readGeometry(options) {
    if (!options || typeof options !== 'object') {
      throw fail('readGeometry requires an options object');
    }
    var signal = options.signal || null;
    if (signal !== null && typeof signal !== 'object') {
      throw fail('signal must be an AbortSignal');
    }
    throwIfAborted(signal);

    if (typeof options.url !== 'string' || options.url.trim() === '') {
      throw fail('url must be a non-empty string');
    }
    var url = options.url;
    var parquetStart = toInteger(options.parquetStart, 'parquetStart', 0);
    var parquetLength = toInteger(options.parquetLength, 'parquetLength', 1);
    if (parquetStart + parquetLength > Number.MAX_SAFE_INTEGER) {
      throw fail('parquet member span exceeds safe integer range');
    }
    var rowGroup = toInteger(options.rowGroup, 'rowGroup', 0);
    var rowWithinGroup = toInteger(options.rowWithinGroup, 'rowWithinGroup', 0);

    var geometryOffset = options.geometryOffset == null
      ? null : toInteger(options.geometryOffset, 'geometryOffset', 0);
    var geometryLength = options.geometryLength == null
      ? null : toInteger(options.geometryLength, 'geometryLength', 1);
    var numValues = options.numValues == null
      ? null : toInteger(options.numValues, 'numValues', 1);

    var fast = geometryOffset !== null && geometryLength !== null && numValues !== null;
    if (!fast && options.allowFooterFallback !== true) {
      throw fail('incomplete geometry index: geometryOffset, geometryLength and numValues are required (footer fallback is disabled)');
    }

    if (geometryOffset !== null && geometryLength !== null) {
      if (geometryOffset < parquetStart ||
          geometryOffset + geometryLength > parquetStart + parquetLength) {
        throw fail('geometry chunk range is outside the parquet member');
      }
    }
    if (numValues !== null && rowWithinGroup >= numValues) {
      throw fail('rowWithinGroup ' + rowWithinGroup + ' out of range for numValues ' + numValues);
    }

    var key = null;
    if (fast) {
      key = makeCacheKey(url, geometryOffset, geometryLength, numValues, rowWithinGroup);
      var hit = cacheGet(key);
      if (hit !== undefined) return hit;
    }

    throwIfAborted(signal);
    var loadedDeps = await loadDeps();
    throwIfAborted(signal);

    var resolved;
    if (fast) {
      resolved = {
        geometryOffset: geometryOffset,
        geometryLength: geometryLength,
        numValues: numValues,
        repetitionType: 'OPTIONAL'
      };
    } else {
      resolved = await resolveChunkFromFooter(
        url, parquetStart, parquetLength, rowGroup, rowWithinGroup,
        {
          geometryOffset: geometryOffset,
          geometryLength: geometryLength,
          numValues: numValues
        },
        signal, loadedDeps
      );
      throwIfAborted(signal);
      key = makeCacheKey(url, resolved.geometryOffset, resolved.geometryLength,
        resolved.numValues, rowWithinGroup);
      var fallbackHit = cacheGet(key);
      if (fallbackHit !== undefined) return fallbackHit;
    }

    if (resolved.geometryLength > MAX_CHUNK_BYTES) {
      throw fail('geometry chunk length ' + resolved.geometryLength +
        ' exceeds memory limit ' + MAX_CHUNK_BYTES);
    }
    if (rowWithinGroup >= resolved.numValues) {
      throw fail('rowWithinGroup ' + rowWithinGroup + ' out of range for numValues ' + resolved.numValues);
    }

    var weight = resolved.geometryLength * MEM_WEIGHT_FACTOR;
    var release = await acquireBudget(weight, signal);
    try {
      throwIfAborted(signal);
      var chunkKey = makeChunkKey(url, resolved.geometryOffset, resolved.geometryLength,
        resolved.numValues, resolved.repetitionType);
      var chunk = await getSharedChunk(chunkKey, function (jobSignal) {
        return fetchSpan(url, resolved.geometryOffset, resolved.geometryLength, jobSignal)
          .then(function (chunkBuffer) {
            throwIfAborted(jobSignal);
            return readGeometryChunk(loadedDeps, chunkBuffer, resolved.numValues,
              jobSignal, resolved.repetitionType);
          });
      }, signal);
      throwIfAborted(signal);
      var wkb = selectWkbFromChunk(chunk.values, rowWithinGroup);
      var decoded;
      if (wkb === null) {
        decoded = { geometry: null, wkbBytes: 0 };
      } else {
        decoded = { geometry: parseWkb(wkb, signal), wkbBytes: wkb.byteLength };
      }
      throwIfAborted(signal);
      cachePut(key, decoded.geometry, decoded.wkbBytes);
      return decoded.geometry;
    } finally {
      release();
    }
  }

  global.GTAMAP_PARQUET_READER = {
    version: VERSION,
    readGeometry: readGeometry,
    clearCache: clearCache,
    cacheStats: cacheStats
  };
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
