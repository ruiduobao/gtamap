/* ==========================================================================
   GTAmap — Equal Earth 固定分块 PMTiles 读取器 / chunk reader
   UMD 全局 GTAMAP_EQUAL_EARTH_TILES。

   数据形态：一份完整 PMTiles v3 archive 被切成同源固定 1 MiB 块，
   块路径由 manifest 给出（chunks/<key>/<序号>.bin），每块带 size + sha256。
   本模块只按块读取，不做全包拉取，不修改 R2。

   复用 vendored pmtiles 3.2.0 的 Source 合同：
     source.getKey()
     source.getBytes(offset, length, passedSignal, etag)
       -> Promise<{ data: ArrayBuffer, etag?, cacheControl?, expires? }>

   公开 API：
     configure(index, chunkBaseUrl, options?)  校验并切换 manifest（原子替换）
     open(urlOrKey, options?) -> pmtiles.PMTiles 实例（带 .entry/.tileGrid/.source）
     entry(key) / files() / manifest() / projection() / schema() / tileGrid()
     chunkBaseUrl() / isConfigured() / createSource(key, options?) / reset()
     constants（CHUNK_SIZE / EXTENT / TILE_SIZE / MINZOOM / MAXZOOM / PROJECTION）

   安全/正确性要点：
     - manifest 全量强校验：projection=EPSG:8857、schema=MVT、tile_grid 数值方阵、
       tile_size=256、minzoom=0、maxzoom=8；每 file 的 key/level/year/continent/
       unit_count/bbox/empty_placeholder/source_sha256/file_size/sha256/chunk_size/
       chunks(path 约束、size 总和、非末块=1 MiB、sha256)；
     - 块路径限制在 chunks/<key>/ 下，拒绝 .. / 反斜杠 / 控制字符 / 绝对路径；
     - 每次 getBytes 只取覆盖区间所需的块，跨块精确拼装定长 ArrayBuffer；
     - 请求长度 clamp 到 file_size（兼容 getHeader 首端短文件 / 短包）；
     - crypto.subtle 可用时对每块做 SHA-256 强校验（浏览器仅安全上下文可用）；
     - 同块并发共享一个 inflight promise；单个等待者 abort 不会取消共享请求；
     - 每 open 独立 LRU 字节预算缓存；configure 原子切换，旧实例不受影响。
   ========================================================================== */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof define === 'function' && define.amd) {
    define([], function () { return api; });
  }
  if (typeof module === 'object' && module && module.exports) {
    module.exports = api;
  }
  root.GTAMAP_EQUAL_EARTH_TILES = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var VERSION = '1.0.0-candidate';
  var CHUNK_SIZE = 1048576;              // 1 MiB
  var EXTENT = 20037508.342789244;       // EPSG:8857 米制方形范围 ±E
  var TILE_SIZE = 256;
  var MINZOOM = 0;
  var MAXZOOM = 8;
  var PROJECTION = 'EPSG:8857';
  var SCHEMA = 'MVT';
  // 约定：无瓦片空占位为零字节档，sha256 = SHA256(空)。
  var SHA256_EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
  var DEFAULT_CACHE_BYTES = 16 * CHUNK_SIZE;
  var EXTENT_TOL = 1e-6;
  var HEX64 = /^[0-9a-fA-F]{64}$/;
  var KEY_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
  var CONTINENT_RE = /^[A-Za-z][A-Za-z0-9_ -]*$/;
  var LEVELS = { adm0: true, adm1: true, adm2: true };

  var state = {
    configured: false,
    generation: 0,
    manifest: null,
    files: [],
    byKey: Object.create(null),
    projection: null,
    schema: null,
    tileGrid: null,
    chunkBaseUrl: '',
    options: null
  };

  /* ----------------------------------------------------------------------
     小工具
     ---------------------------------------------------------------------- */
  function fail(message) {
    var err = new Error('[equal-earth-tiles] ' + message);
    err.name = 'EqualEarthTilesError';
    return err;
  }

  function isObject(v) {
    return v !== null && typeof v === 'object';
  }

  function isFiniteNumber(v) {
    return typeof v === 'number' && isFinite(v);
  }

  // 严格安全整数：拒绝小数、Infinity、非数字与超范围，绝不静默 floor。
  function toSafeInt(v) {
    if (typeof v === 'number') return Number.isSafeInteger(v) ? v : NaN;
    if (typeof v === 'string' && /^-?\d+$/.test(v.trim())) {
      var n = Number(v.trim());
      return Number.isSafeInteger(n) ? n : NaN;
    }
    return NaN;
  }

  function hex(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) {
      var b = bytes[i] & 0xff;
      s += (b < 16 ? '0' : '') + b.toString(16);
    }
    return s;
  }

  function globalLocation(options) {
    if (options && options.location) return options.location;
    if (typeof location !== 'undefined' && location) return location;
    return null;
  }

  function globalCrypto(options) {
    if (options && options.crypto) return options.crypto;
    if (typeof crypto !== 'undefined' && crypto) return crypto;
    if (root && root.crypto) return root.crypto;
    return null;
  }

  function globalFetch(options) {
    if (options && typeof options.fetch === 'function') return options.fetch;
    if (typeof fetch === 'function') {
      try { return fetch.bind(globalThis); } catch (e) { return fetch; }
    }
    return null;
  }

  function detectPMTiles(options) {
    if (options && options.pmtiles) return options.pmtiles;
    if (root && root.pmtiles && typeof root.pmtiles.PMTiles === 'function') return root.pmtiles;
    if (typeof pmtiles !== 'undefined' && pmtiles && typeof pmtiles.PMTiles === 'function') return pmtiles;
    return null;
  }

  function makeAbortError(url) {
    var err = new Error('[equal-earth-tiles] chunk request aborted · ' + url);
    err.name = 'AbortError';
    return err;
  }

  /* ----------------------------------------------------------------------
     manifest 归一化 / 校验
     ---------------------------------------------------------------------- */
  function normalizeProjection(value) {
    if (typeof value === 'string') {
      var s = value.trim().toUpperCase();
      if (s === 'EPSG:8857') return PROJECTION;
      return null;
    }
    if (isObject(value)) {
      var code = value.code != null ? value.code : (value.epsg != null ? value.epsg : value.name);
      if (code === 8857 || code === '8857') return PROJECTION;
      if (typeof code === 'string' && code.trim().toUpperCase() === 'EPSG:8857') return PROJECTION;
      var nm = String(value.name || '').toLowerCase();
      if (nm.indexOf('equal earth') !== -1 && nm.indexOf('8857') !== -1) return PROJECTION;
    }
    return null;
  }

  // 与构建/发布约定统一：manifest.schema = 1（MVT）+ manifest.tile_format = 'MVT'。
  // 同时兼容早期写法 schema='MVT' / tile_format.type='MVT'，不拒实际 manifest。
  function normalizeSchema(manifest) {
    var tf = manifest.tile_format;
    var tfType = typeof tf === 'string' ? tf : (isObject(tf) ? tf.type : undefined);

    // 约定 schema=1 + tile_format='MVT'。两字段同时存在时必须一致；
    // 仅存在其中之一时也接受（兼容旧 manifest），否则拒绝。
    function classify(v) {
      if (v === undefined || v === null) return null;                 // 缺省
      if (v === 1 || v === '1') return true;
      if (typeof v === 'string' && v.trim().toLowerCase() === 'mvt') return true;
      if (isObject(v) && typeof v.type === 'string' && v.type.trim().toLowerCase() === 'mvt') {
        return true;
      }
      return false;
    }
    var schemaOk = classify(manifest.schema);
    var formatOk = classify(tfType);
    if (schemaOk === null && formatOk === null) return null;
    if (schemaOk === false || formatOk === false) return null;
    return SCHEMA;
  }

  function normalizeExtent(grid) {
    var e = grid.extent;
    var arr;
    if (Array.isArray(e)) {
      arr = e;
    } else if (isObject(e)) {
      if (isFiniteNumber(e.minx) && isFiniteNumber(e.miny) &&
          isFiniteNumber(e.maxx) && isFiniteNumber(e.maxy)) {
        arr = [e.minx, e.miny, e.maxx, e.maxy];
      } else if (isFiniteNumber(e.left) && isFiniteNumber(e.bottom) &&
                 isFiniteNumber(e.right) && isFiniteNumber(e.top)) {
        arr = [e.left, e.bottom, e.right, e.top];
      }
    }
    if (!arr || arr.length !== 4) return null;
    for (var i = 0; i < 4; i++) {
      if (!isFiniteNumber(arr[i])) return null;
    }
    // 必须是非原点对称的数值方场：[-E,-E,+E,+E]
    if (Math.abs(arr[0] + EXTENT) > EXTENT_TOL) return null;
    if (Math.abs(arr[1] + EXTENT) > EXTENT_TOL) return null;
    if (Math.abs(arr[2] - EXTENT) > EXTENT_TOL) return null;
    if (Math.abs(arr[3] - EXTENT) > EXTENT_TOL) return null;
    return [arr[0], arr[1], arr[2], arr[3]];
  }

  function validateTileGrid(manifest) {
    var grid = manifest.tile_grid;
    if (!isObject(grid)) throw fail('tile_grid missing or not an object');
    var extent = normalizeExtent(grid);
    if (!extent) {
      throw fail('tile_grid.extent must be a numeric square [-20037508.342789244,-20037508.342789244,20037508.342789244,20037508.342789244]');
    }
    var tileSize = toSafeInt(grid.tile_size);
    if (tileSize !== TILE_SIZE) throw fail('tile_grid.tile_size must be integer 256 (got ' + grid.tile_size + ')');
    var minzoom = toSafeInt(grid.minzoom);
    var maxzoom = toSafeInt(grid.maxzoom);
    if (minzoom !== MINZOOM) throw fail('tile_grid.minzoom must be integer 0 (got ' + grid.minzoom + ')');
    if (maxzoom !== MAXZOOM) throw fail('tile_grid.maxzoom must be integer 8 (got ' + grid.maxzoom + ')');
    if (!(minzoom <= maxzoom)) throw fail('tile_grid minzoom/maxzoom inverted');
    return { extent: extent, tile_size: TILE_SIZE, minzoom: MINZOOM, maxzoom: MAXZOOM };
  }

  function validateBBox(value, where) {
    if (!Array.isArray(value) || value.length !== 4) throw fail(where + '.bbox must be [minLon,minLat,maxLon,maxLat]');
    var nums = [];
    for (var i = 0; i < 4; i++) {
      if (!isFiniteNumber(value[i])) throw fail(where + '.bbox[' + i + '] is not finite');
      nums.push(value[i]);
    }
    if (nums[0] > nums[2]) throw fail(where + '.bbox minLon > maxLon');
    if (nums[1] > nums[3]) throw fail(where + '.bbox minLat > maxLat');
    if (nums[0] < -180 || nums[2] > 180) throw fail(where + '.bbox longitude out of range');
    if (nums[1] < -90 || nums[3] > 90) throw fail(where + '.bbox latitude out of range');
    return nums;
  }

  // 返回 { path, seq }；序号必须是安全整数，允许前导零，拒绝小数/符号/超范围。
  function validateChunkPath(key, path, where) {
    if (typeof path !== 'string' || path.length === 0) throw fail(where + '.path must be a non-empty string');
    if (/[\0\b\f\n\r\t\\]/.test(path)) throw fail(where + '.path contains forbidden characters');
    if (path.indexOf('..') !== -1) throw fail(where + '.path must not contain ".."');
    if (path.indexOf('?') !== -1 || path.indexOf('#') !== -1) throw fail(where + '.path must not contain query/fragment');
    var prefix = 'chunks/' + key + '/';
    if (path.indexOf(prefix) !== 0) throw fail(where + '.path must start with "' + prefix + '"');
    var rest = path.slice(prefix.length);
    if (!/^\d+\.bin$/.test(rest)) throw fail(where + '.path must match "chunks/<key>/<序号>.bin"');
    if (rest.indexOf('/') !== -1) throw fail(where + '.path has unexpected extra path segments');
    var digits = rest.slice(0, -4);
    var seq = Number(digits);
    if (!Number.isSafeInteger(seq)) throw fail(where + '.path sequence is not a safe integer');
    return { path: path, seq: seq };
  }

  function validateFile(file, index, seenKeys) {
    var where = 'files[' + index + ']';
    if (!isObject(file)) throw fail(where + ' must be an object');

    var key = file.key;
    if (typeof key !== 'string' || !KEY_RE.test(key)) throw fail(where + '.key is invalid');
    if (seenKeys[key]) throw fail('duplicate file key "' + key + '"');
    seenKeys[key] = true;

    var level = typeof file.level === 'string' ? file.level.toLowerCase() : '';
    if (!LEVELS[level]) throw fail(where + '.level must be adm0|adm1|adm2');

    var year = toSafeInt(file.year);
    if (!(year >= 1900 && year <= 2100)) throw fail(where + '.year must be a 4-digit-like integer');

    var continent;
    if (file.continent !== undefined && file.continent !== null) {
      if (typeof file.continent !== 'string' || !CONTINENT_RE.test(file.continent)) {
        throw fail(where + '.continent is invalid');
      }
      continent = file.continent;
    }

    var unitCount = toSafeInt(file.unit_count);
    if (!(unitCount >= 0)) throw fail(where + '.unit_count must be a non-negative integer');

    var emptyPlaceholder = file.empty_placeholder === undefined ? false : file.empty_placeholder;
    if (typeof emptyPlaceholder !== 'boolean') throw fail(where + '.empty_placeholder must be boolean');

    var bbox = null;
    if (file.bbox !== undefined && file.bbox !== null) {
      bbox = validateBBox(file.bbox, where);
    } else if (!emptyPlaceholder) {
      throw fail(where + '.bbox is required');
    }

    if (typeof file.source_sha256 !== 'string' || !HEX64.test(file.source_sha256)) {
      throw fail(where + '.source_sha256 must be 64 hex chars');
    }
    if (typeof file.sha256 !== 'string' || !HEX64.test(file.sha256)) {
      throw fail(where + '.sha256 must be 64 hex chars');
    }

    var fileSize = toSafeInt(file.file_size);
    if (!Number.isSafeInteger(fileSize) || fileSize < 0) {
      throw fail(where + '.file_size must be a non-negative safe integer');
    }
    var chunkSize = toSafeInt(file.chunk_size);
    if (chunkSize !== CHUNK_SIZE) throw fail(where + '.chunk_size must be exactly integer 1048576');
    if (!Array.isArray(file.chunks)) throw fail(where + '.chunks must be an array');

    // 空占位：与构建/发布约定统一为零字节档（sha256=SHA256(empty), chunks=[]）。
    if (emptyPlaceholder) {
      if (unitCount !== 0) throw fail(where + '.empty_placeholder=true requires unit_count=0');
      if (fileSize !== 0) throw fail(where + '.empty_placeholder=true requires file_size=0');
      if (file.chunks.length !== 0) throw fail(where + '.empty_placeholder=true requires chunks=[]');
      if (file.sha256.toLowerCase() !== SHA256_EMPTY) {
        throw fail(where + '.empty_placeholder=true requires sha256=SHA256(empty)');
      }
      return {
        key: key,
        level: level,
        year: year,
        continent: continent,
        unit_count: 0,
        bbox: bbox,
        empty_placeholder: true,
        source_sha256: file.source_sha256.toLowerCase(),
        file_size: 0,
        sha256: SHA256_EMPTY,
        chunk_size: CHUNK_SIZE,
        chunks: []
      };
    }

    // 非空档：PMTiles v3 头固定 127 字节。
    if (fileSize < 127) throw fail(where + '.file_size must be an integer >= 127');
    if (file.chunks.length === 0) throw fail(where + '.chunks must be a non-empty array');
    var expectedCount = Math.ceil(fileSize / CHUNK_SIZE);
    if (file.chunks.length !== expectedCount) {
      throw fail(where + '.chunks length ' + file.chunks.length + ' != ceil(file_size/chunk_size) ' + expectedCount);
    }

    var chunks = [];
    var total = 0;
    for (var i = 0; i < file.chunks.length; i++) {
      var c = file.chunks[i];
      var cwhere = where + '.chunks[' + i + ']';
      if (!isObject(c)) throw fail(cwhere + ' must be an object');
      var parsed = validateChunkPath(key, c.path, cwhere);
      var size = toSafeInt(c.size);
      if (!(size > 0)) throw fail(cwhere + '.size must be a positive integer');
      if (typeof c.sha256 !== 'string' || !HEX64.test(c.sha256)) {
        throw fail(cwhere + '.sha256 must be 64 hex chars');
      }
      if (parsed.seq !== i) {
        throw fail(cwhere + '.path sequence ' + parsed.seq + ' must equal array index ' + i);
      }
      var expectedSize = (i === file.chunks.length - 1)
        ? fileSize - CHUNK_SIZE * (file.chunks.length - 1)
        : CHUNK_SIZE;
      if (size !== expectedSize) {
        throw fail(cwhere + '.size ' + size + ' != expected ' + expectedSize);
      }
      total += size;
      chunks.push({ path: parsed.path, size: size, sha256: c.sha256.toLowerCase() });
    }
    if (total !== fileSize) throw fail(where + '.chunks size sum ' + total + ' != file_size ' + fileSize);

    return {
      key: key,
      level: level,
      year: year,
      continent: continent,
      unit_count: unitCount,
      bbox: bbox,
      empty_placeholder: false,
      source_sha256: file.source_sha256.toLowerCase(),
      file_size: fileSize,
      sha256: file.sha256.toLowerCase(),
      chunk_size: CHUNK_SIZE,
      chunks: chunks
    };
  }

  function validateManifest(manifest) {
    if (!isObject(manifest)) throw fail('manifest must be an object');
    var projection = normalizeProjection(manifest.projection);
    if (projection !== PROJECTION) {
      throw fail('manifest.projection must be EPSG:8857 (WGS 84 / Equal Earth Greenwich)');
    }
    var schema = normalizeSchema(manifest);
    if (schema !== SCHEMA) throw fail('manifest.schema/tile_format.type must be MVT');
    var tileGrid = validateTileGrid(manifest);
    if (!Array.isArray(manifest.files)) throw fail('manifest.files must be an array');

    var seenKeys = Object.create(null);
    var files = [];
    for (var i = 0; i < manifest.files.length; i++) {
      files.push(validateFile(manifest.files[i], i, seenKeys));
    }
    return {
      generated_at: typeof manifest.generated_at === 'string' ? manifest.generated_at : null,
      data_version: manifest.data_version != null ? String(manifest.data_version) : null,
      projection: projection,
      schema: schema,
      tile_grid: tileGrid,
      files: files
    };
  }

  /* ----------------------------------------------------------------------
     chunkBaseUrl 归一化 / 同源约束
     ---------------------------------------------------------------------- */
  function normalizeBaseUrl(base, options) {
    if (typeof base !== 'string' || base.length === 0) {
      throw fail('chunkBaseUrl must be a non-empty string');
    }
    if (/[\0\b\f\n\r\t\\]/.test(base)) throw fail('chunkBaseUrl contains forbidden characters');
    if (base.indexOf('..') !== -1) throw fail('chunkBaseUrl must not contain ".."');
    if (base.indexOf('?') !== -1 || base.indexOf('#') !== -1) {
      throw fail('chunkBaseUrl must not contain query/fragment');
    }
    if (/^\/\//.test(base)) throw fail('chunkBaseUrl must not be protocol-relative');

    var loc = globalLocation(options);
    if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(base)) {
      var url;
      try {
        url = new URL(base);
      } catch (e) {
        throw fail('chunkBaseUrl is not a valid absolute URL');
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw fail('chunkBaseUrl must be http(s)');
      }
      if (loc && loc.href) {
        try {
          if (url.origin !== new URL(loc.href).origin) {
            throw fail('chunkBaseUrl must be same-origin');
          }
        } catch (e) {
          if (e.name === 'EqualEarthTilesError') throw e;
          throw fail('chunkBaseUrl same-origin check failed');
        }
      }
    }
    // 统一为以 '/' 结尾，供字符串拼接
    return base.replace(/\/+$/, '') + '/';
  }

  /* ----------------------------------------------------------------------
     SHA-256（WebCrypto）
     ---------------------------------------------------------------------- */
  function canVerify(cryptoObj) {
    return !!(cryptoObj && cryptoObj.subtle && typeof cryptoObj.subtle.digest === 'function');
  }

  // 安全上下文中必须成功：subtle 不可用或 digest 失败都报错，绝不静默跳过。
  function sha256Hex(cryptoObj, buffer) {
    if (!canVerify(cryptoObj)) {
      return Promise.reject(fail('SHA-256 subsystem unavailable'));
    }
    return Promise.resolve()
      .then(function () { return cryptoObj.subtle.digest('SHA-256', buffer); })
      .then(function (digest) {
        if (!digest) throw fail('SHA-256 digest returned no data');
        return hex(new Uint8Array(digest));
      });
  }

  /* ----------------------------------------------------------------------
     ChunkSource —— 实现 pmtiles 3.2.0 Source 合同
     ---------------------------------------------------------------------- */
  function ChunkSource(entry, options) {
    options = options || {};
    this.entry = entry;
    this.key = entry.key;
    this.chunkBaseUrl = options.chunkBaseUrl || '';
    this.fileSize = entry.file_size;
    this.chunkSize = entry.chunk_size;
    this.chunks = entry.chunks;
    this.fetchImpl = options.fetchImpl || null;
    this.cryptoObj = options.cryptoObj || null;
    this.hashVerification = canVerify(this.cryptoObj);
    this.cacheBytesLimit = Math.max(CHUNK_SIZE, toSafeInt(options.cacheBytes) || DEFAULT_CACHE_BYTES);
    this.cache = new Map();       // index -> { bytes, lastUsed }
    this.cacheBytes = 0;
    this.cacheClock = 0;
    this.inflight = new Map();    // index -> Promise<ArrayBuffer>
    this.generation = options.generation || 0;
    this.disposed = false;
  }

  // 稳定版本键：同 key 但 archive sha 变化时，PMTiles 内部缓存不会混版本。
  ChunkSource.prototype.getKey = function () {
    return this.key + '|sha256=' + this.entry.sha256;
  };

  /** 供测试/诊断：当前缓存字节数与是否启用哈希强校验 */
  ChunkSource.prototype.stats = function () {
    return {
      key: this.key,
      fileSize: this.fileSize,
      chunkSize: this.chunkSize,
      chunks: this.chunks.length,
      cacheBytes: this.cacheBytes,
      cacheBytesLimit: this.cacheBytesLimit,
      cachedChunks: this.cache.size,
      inflightChunks: this.inflight.size,
      hashVerification: this.hashVerification,
      generation: this.generation
    };
  };

  ChunkSource.prototype.dispose = function () {
    this.disposed = true;
    this.cache.clear();
    this.cacheBytes = 0;
    // dispose 取消所有在途共享请求；随后 _getChunk 不再发新请求。
    this.inflight.forEach(function (shared) {
      try { shared.controller.abort(); } catch (e) { /* ignore */ }
    });
    this.inflight.clear();
  };

  ChunkSource.prototype._putCache = function (index, bytes) {
    // dispose 后迟到的完成不得重填缓存。
    if (this.disposed) return;
    var existing = this.cache.get(index);
    if (existing) this.cacheBytes -= existing.bytes.byteLength;
    this.cache.set(index, { bytes: bytes, lastUsed: ++this.cacheClock });
    this.cacheBytes += bytes.byteLength;
    while (this.cacheBytes > this.cacheBytesLimit && this.cache.size > 1) {
      var lruIndex = null;
      var lruUsed = Infinity;
      this.cache.forEach(function (value, key) {
        if (value.lastUsed < lruUsed) {
          lruUsed = value.lastUsed;
          lruIndex = key;
        }
      });
      if (lruIndex === null) break;
      var evicted = this.cache.get(lruIndex);
      this.cacheBytes -= evicted.bytes.byteLength;
      this.cache.delete(lruIndex);
    }
  };

  ChunkSource.prototype._abortRace = function (promise, signal, url) {
    if (!signal) return promise;
    return new Promise(function (resolve, reject) {
      var settled = false;
      function cleanup() {
        if (signal.removeEventListener) signal.removeEventListener('abort', onAbort);
      }
      function onAbort() {
        if (settled) return;
        settled = true;
        cleanup();
        reject(makeAbortError(url));
      }
      if (signal.addEventListener) signal.addEventListener('abort', onAbort, { once: true });
      promise.then(function (bytes) {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(bytes);
      }, function (err) {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      });
    });
  };

  ChunkSource.prototype._fetchChunk = function (index, signal) {
    var self = this;
    var chunk = this.chunks[index];
    // URL 附带已验证 chunk hash，配合 no-cache，避免未来同路径新版本命中旧 immutable 块。
    var url = this.chunkBaseUrl + chunk.path + '?sha256=' + chunk.sha256;

    if (typeof this.fetchImpl !== 'function') {
      return Promise.reject(fail('fetch is unavailable for chunk ' + url));
    }
    if (signal && signal.aborted) return Promise.reject(makeAbortError(url));

    return Promise.resolve()
      .then(function () {
        var fetchOptions = {
          method: 'GET',
          cache: 'no-cache',
          headers: { Accept: 'application/octet-stream', 'Cache-Control': 'no-cache' }
        };
        if (signal) fetchOptions.signal = signal;   // 共享 controller 的 signal
        return self.fetchImpl(url, fetchOptions);
      })
      .then(function (res) {
        if (!res) throw fail('empty response · ' + url);
        if (typeof res.ok === 'boolean' && !res.ok) {
          throw fail('HTTP ' + res.status + (res.statusText ? ' ' + res.statusText : '') + ' · ' + url);
        }
        if (typeof res.arrayBuffer !== 'function') throw fail('response has no arrayBuffer() · ' + url);
        return res.arrayBuffer();
      })
      .then(function (buffer) {
        if (buffer.byteLength !== chunk.size) {
          throw fail('chunk length mismatch · ' + url + ' expected ' + chunk.size + ' got ' + buffer.byteLength);
        }
        return buffer;
      })
      .then(function (buffer) {
        if (!self.hashVerification) return buffer;
        return sha256Hex(self.cryptoObj, buffer).then(function (actual) {
          if (actual === null || actual === undefined) {
            throw fail('SHA-256 verification unavailable · ' + url);
          }
          if (actual.toLowerCase() !== chunk.sha256.toLowerCase()) {
            throw fail('chunk sha256 mismatch · ' + url + ' expected ' + chunk.sha256 + ' got ' + actual);
          }
          return buffer;
        });
      })
      .catch(function (err) {
        if (err && err.name === 'AbortError') throw makeAbortError(url);
        if (err && err.name === 'EqualEarthTilesError') throw err;
        throw fail('network error · ' + url + ' · ' + (err && err.message ? err.message : String(err)));
      });
  };

  // 挂起一个等待者：个人 abort 只影响自己；底层共享 fetch 不受其 signal 控制。
  ChunkSource.prototype._attachWaiter = function (shared, signal, url) {
    var self = this;
    if (signal && signal.aborted) return Promise.reject(makeAbortError(url));
    shared.waiters += 1;
    return new Promise(function (resolve, reject) {
      var settled = false;
      function cleanup() {
        if (signal && signal.removeEventListener) signal.removeEventListener('abort', onAbort);
      }
      function onAbort() {
        if (settled) return;
        settled = true;
        cleanup();
        self._detachWaiter(shared);
        reject(makeAbortError(url));
      }
      if (signal && signal.addEventListener) signal.addEventListener('abort', onAbort, { once: true });
      shared.promise.then(function (bytes) {
        if (settled) return;
        settled = true;
        cleanup();
        self._detachWaiter(shared);
        resolve(bytes);
      }, function (err) {
        if (settled) return;
        settled = true;
        cleanup();
        self._detachWaiter(shared);
        reject(err);
      });
    });
  };

  // 等待者释放：只有最后一个等待者离开且请求尚未完成时，才取消底层共享 fetch。
  ChunkSource.prototype._detachWaiter = function (shared) {
    shared.waiters -= 1;
    if (shared.waiters <= 0 && !shared.settled) {
      try { shared.controller.abort(); } catch (e) { /* ignore */ }
    }
  };

  ChunkSource.prototype._getChunk = function (index, signal) {
    var self = this;
    if (!Number.isSafeInteger(index) || index < 0 || index >= this.chunks.length) {
      return Promise.reject(fail('chunk index out of range: ' + index));
    }
    if (this.disposed) {
      return Promise.reject(fail('chunk source disposed · ' + this.key));
    }
    var url = this.chunkBaseUrl + this.chunks[index].path + '?sha256=' + this.chunks[index].sha256;

    var cached = this.cache.get(index);
    if (cached) {
      cached.lastUsed = ++this.cacheClock;
      if (signal && signal.aborted) return Promise.reject(makeAbortError(url));
      return this._abortRace(Promise.resolve(cached.bytes), signal, url);
    }
    if (signal && signal.aborted) return Promise.reject(makeAbortError(url));

    var shared = this.inflight.get(index);
    if (!shared) {
      // 共享请求使用独立 controller：任一等待者 abort 都不直接取消底层 fetch，
      // 只有最后一个等待者离开时才 abort；dispose 也可通过它取消。
      var controller = new AbortController();
      var promise = this._fetchChunk(index, controller.signal).then(function (bytes) {
        self.inflight.delete(index);
        self._putCache(index, bytes);
        return bytes;
      }, function (err) {
        self.inflight.delete(index);
        throw err;
      });
      shared = { promise: promise, controller: controller, waiters: 0, settled: false };
      promise.then(function () { shared.settled = true; }, function () { shared.settled = true; });
      this.inflight.set(index, shared);
    }
    return this._attachWaiter(shared, signal, url);
  };

  /**
   * pmtiles 3.2.0 Source.getBytes 合同实现。
   * offset/length 单位字节；请求会被 clamp 到 file_size，跨块精确拼装。
   */
  ChunkSource.prototype.getBytes = function (offset, length, signal, etag) {
    var self = this;
    offset = Number(offset);
    length = Number(length);
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0) {
      return Promise.reject(fail('getBytes requires safe integer offset >= 0 and length >= 0'));
    }

    var empty = new ArrayBuffer(0);
    if (offset >= this.fileSize || length === 0) {
      return Promise.resolve({ data: empty, etag: this.entry.sha256 });
    }

    var want = Math.min(length, this.fileSize - offset);
    var first = Math.floor(offset / this.chunkSize);
    var last = Math.floor((offset + want - 1) / this.chunkSize);
    if (last >= this.chunks.length) last = this.chunks.length - 1;

    var chain = Promise.resolve();
    var parts = [];
    for (var i = first; i <= last; i++) {
      (function (chunkIndex) {
        chain = chain.then(function () {
          return self._getChunk(chunkIndex, signal).then(function (bytes) {
            parts.push({ index: chunkIndex, bytes: bytes });
          });
        });
      })(i);
    }

    return chain.then(function () {
      var out = new Uint8Array(want);
      var filled = 0;
      for (var j = 0; j < parts.length; j++) {
        var part = parts[j];
        var chunkStart = part.index * self.chunkSize;
        var from = Math.max(offset, chunkStart) - chunkStart;
        var to = Math.min(offset + want, chunkStart + part.bytes.byteLength) - chunkStart;
        if (to <= from) continue;
        out.set(new Uint8Array(part.bytes, from, to - from), filled);
        filled += to - from;
      }
      if (filled !== want) {
        throw fail('internal chunk assembly error for ' + self.key + ' at ' + offset + '+' + want);
      }
      return { data: out.buffer, etag: self.entry.sha256 };
    });
  };

  /* ----------------------------------------------------------------------
     公开 API
     ---------------------------------------------------------------------- */
  function publicStatus() {
    return {
      configured: state.configured,
      generation: state.generation,
      version: VERSION,
      projection: state.projection,
      schema: state.schema,
      tileGrid: state.tileGrid,
      chunkBaseUrl: state.chunkBaseUrl,
      files: state.files.length,
      hashVerification: canVerify(state.options && state.options.cryptoObj)
    };
  }

  function configure(index, chunkBaseUrl, options) {
    options = isObject(options) ? options : {};
    // 先完整校验，再原子替换；失败时旧配置保持可用（切换隔离）。
    var manifest = validateManifest(index);
    var baseUrl = normalizeBaseUrl(chunkBaseUrl, options);
    var pmtiles = detectPMTiles(options);
    var byKey = Object.create(null);
    for (var i = 0; i < manifest.files.length; i++) byKey[manifest.files[i].key] = manifest.files[i];

    var prevOptions = state.options || {};
    state.manifest = manifest;
    state.files = manifest.files;
    state.byKey = byKey;
    state.projection = manifest.projection;
    state.schema = manifest.schema;
    state.tileGrid = manifest.tile_grid;
    state.chunkBaseUrl = baseUrl;
    state.options = {
      pmtiles: pmtiles,
      fetchImpl: globalFetch(options) || prevOptions.fetchImpl || null,
      cryptoObj: globalCrypto(options) || prevOptions.cryptoObj || null,
      location: globalLocation(options) || prevOptions.location || null,
      cacheBytes: options.cacheBytes !== undefined ? options.cacheBytes : (prevOptions.cacheBytes || DEFAULT_CACHE_BYTES)
    };
    state.configured = true;
    state.generation += 1;
    return publicStatus();
  }

  function reset() {
    state.configured = false;
    state.generation += 1;
    state.manifest = null;
    state.files = [];
    state.byKey = Object.create(null);
    state.projection = null;
    state.schema = null;
    state.tileGrid = null;
    state.chunkBaseUrl = '';
    state.options = null;
  }

  function requireConfigured() {
    if (!state.configured) throw fail('not configured; call configure(index, chunkBaseUrl) first');
  }

  function entryFromInput(input) {
    var s = input == null ? '' : String(input).trim();
    if (!s) return null;
    if (s.indexOf('pmtiles://') === 0) {
      s = s.slice('pmtiles://'.length);
    } else if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(s)) {
      var loc = state.options && state.options.location;
      try {
        var url = new URL(s, loc && loc.href ? loc.href : undefined);
        s = url.pathname;
      } catch (e) {
        // 保留原串，后续按 basename 解析
      }
    }
    s = s.split('#')[0].split('?')[0];
    var parts = s.split('/').filter(function (p) { return p.length > 0; });
    var base = parts.length ? parts[parts.length - 1] : '';
    if (/\.pmtiles$/i.test(base)) base = base.slice(0, base.length - 8);
    if (!base) return null;
    return state.byKey[base] || null;
  }

  function isOpenableEntry(entry, label) {
    if (!entry) throw fail('unknown equal-earth tile set "' + label + '"');
    if (entry.empty_placeholder === true || entry.file_size === 0 || entry.chunks.length === 0) {
      throw fail('empty placeholder tile set "' + entry.key + '" has no archive to open');
    }
    return entry;
  }

  function open(urlOrKey, options) {
    requireConfigured();
    var entry = isOpenableEntry(entryFromInput(urlOrKey), urlOrKey);
    options = isObject(options) ? options : {};
    var impl = detectPMTiles(options) || (state.options && state.options.pmtiles);
    if (!impl || typeof impl.PMTiles !== 'function') {
      throw fail('pmtiles 3.2.0 implementation is unavailable (pass options.pmtiles)');
    }
    var source = new ChunkSource(entry, {
      chunkBaseUrl: state.chunkBaseUrl,
      fetchImpl: state.options.fetchImpl,
      cryptoObj: state.options.cryptoObj,
      cacheBytes: state.options.cacheBytes,
      generation: state.generation
    });
    var instance = new impl.PMTiles(source);
    instance.source = source;
    instance.entry = entry;
    instance.tileGrid = state.tileGrid;
    instance.projection = state.projection;
    instance.schema = state.schema;
    instance.equalEarth = {
      version: VERSION,
      generation: state.generation,
      chunkBaseUrl: state.chunkBaseUrl,
      hashVerification: canVerify(state.options.cryptoObj)
    };
    return instance;
  }

  function createSource(key, options) {
    requireConfigured();
    var entry = typeof key === 'string' ? state.byKey[key] : entryFromInput(key);
    isOpenableEntry(entry, key);
    options = isObject(options) ? options : {};
    return new ChunkSource(entry, {
      chunkBaseUrl: state.chunkBaseUrl,
      fetchImpl: options.fetchImpl || (state.options && state.options.fetchImpl),
      cryptoObj: options.cryptoObj || (state.options && state.options.cryptoObj),
      cacheBytes: options.cacheBytes !== undefined ? options.cacheBytes : (state.options && state.options.cacheBytes),
      generation: state.generation
    });
  }

  return {
    name: 'GTAMAP_EQUAL_EARTH_TILES',
    version: VERSION,
    constants: {
      CHUNK_SIZE: CHUNK_SIZE,
      EXTENT: EXTENT,
      TILE_SIZE: TILE_SIZE,
      MINZOOM: MINZOOM,
      MAXZOOM: MAXZOOM,
      PROJECTION: PROJECTION,
      SCHEMA: SCHEMA,
      SHA256_EMPTY: SHA256_EMPTY
    },
    configure: configure,
    reset: reset,
    open: open,
    createSource: createSource,
    entry: function (key) {
      requireConfigured();
      return state.byKey[key] || null;
    },
    files: function () {
      requireConfigured();
      return state.files.slice();
    },
    manifest: function () {
      requireConfigured();
      return state.manifest;
    },
    projection: function () {
      requireConfigured();
      return state.projection;
    },
    schema: function () {
      requireConfigured();
      return state.schema;
    },
    tileGrid: function () {
      requireConfigured();
      return state.tileGrid;
    },
    chunkBaseUrl: function () {
      requireConfigured();
      return state.chunkBaseUrl;
    },
    isConfigured: function () {
      return state.configured;
    },
    status: publicStatus,
    validateManifest: validateManifest,   // 便于独立测试/上游预检
    _internal: { ChunkSource: ChunkSource, validateBaseUrl: normalizeBaseUrl }
  };
}));
