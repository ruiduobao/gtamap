#!/usr/bin/env node
/*
 * Independent acceptance test for assets/js/geo-parquet-reader.js.
 *
 * Usage:
 *   node scripts/geo-parquet-reader.test.mjs --zip-dir DIR
 *   node scripts/geo-parquet-reader.test.mjs --base-url URL
 *
 * --zip-dir (or env GTAMAP_ZIP_DIR) is required unless --base-url is given.
 * It serves the original country ZIPs over a local HTTP Range server that
 * enforces single-range requests and an 8 MiB per-request cap.
 *
 * Reference digests in geo-parquet-reader-reference.json were produced from
 * the original ZIP members with Python 3.12 / PyArrow 24.0.0 and an
 * independent WKB parser (exact IEEE-754 double coordinates, sha256 over
 * little-endian float64 values). They are not claimed as re-verified after
 * any local test change until the test script is actually run.
 */
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SITE_ROOT = path.resolve(__dirname, '..')
const READER_PATH = path.join(SITE_ROOT, 'assets', 'js', 'geo-parquet-reader.js')
const REFERENCE_PATH = path.join(__dirname, 'geo-parquet-reader-reference.json')
const MAX_RANGE_BYTES = 8 * 1024 * 1024

const args = process.argv.slice(2)
function argValue(name, fallback) {
  const idx = args.indexOf(name)
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1]
  return fallback
}

const zipDir = argValue('--zip-dir', process.env.GTAMAP_ZIP_DIR || null)
let baseUrl = argValue('--base-url', null)
const cases = JSON.parse(fs.readFileSync(REFERENCE_PATH, 'utf8'))

function startRangeServer(dir) {
  return new Promise((resolve, reject) => {
    const requests = []
    const server = http.createServer((req, res) => {
      const pathname = (req.url || '').split('?')[0]
      const match = /^\/data\/packages\/v1\.1\/countries\/([A-Z0-9]{3})\.zip$/.exec(pathname)
      if (!match) {
        res.writeHead(404, { 'Content-Type': 'text/plain' })
        res.end('not found')
        return
      }
      const iso = match[1]
      const filePath = path.join(dir, iso + '.zip')
      let size
      try {
        size = fs.statSync(filePath).size
      } catch {
        res.writeHead(404, { 'Content-Type': 'text/plain' })
        res.end('missing zip')
        return
      }
      const rangeHeader = req.headers.range || ''
      const rm = /^bytes=(\d+)-(\d+)$/.exec(rangeHeader)
      if (!rm) {
        res.writeHead(400, { 'Content-Type': 'text/plain' })
        res.end('single byte range required')
        return
      }
      const start = Number(rm[1])
      const end = Number(rm[2])
      const len = end - start + 1
      if (len <= 0 || len > MAX_RANGE_BYTES || start >= size || end >= size) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}` })
        res.end()
        return
      }
      requests.push({ iso, range: rangeHeader, start, end, len })
      res.writeHead(206, {
        'Content-Type': 'application/zip',
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Content-Length': String(len),
        'Accept-Ranges': 'bytes',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges'
      })
      const stream = fs.createReadStream(filePath, { start, end })
      stream.on('error', () => res.destroy())
      stream.pipe(res)
    })
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port
      resolve({ server, requests, baseUrl: `http://127.0.0.1:${port}/data/packages/v1.1/countries/` })
    })
  })
}

function loadReader() {
  const code = fs.readFileSync(READER_PATH, 'utf8')
  const win = {}
  // Optional hook for non-browser harnesses without dynamic import support.
  if (globalThis.GTAMAP_TEST_DEPS) win.GTAMAP_PARQUET_DEPS = globalThis.GTAMAP_TEST_DEPS
  globalThis.window = win
  globalThis.document = {
    currentScript: { src: pathToFileURL(READER_PATH).href }
  }
  // Execute the ordinary defer-style IIFE in the current realm.
  // eslint-disable-next-line no-new-func
  new Function(code)()
  assert.ok(win.GTAMAP_PARQUET_READER, 'reader exposed window.GTAMAP_PARQUET_READER')
  assert.equal(typeof win.GTAMAP_PARQUET_READER.readGeometry, 'function')
  return win.GTAMAP_PARQUET_READER
}

function analyzeGeometry(geom) {
  let pointCount = 0
  let ringCount = 0
  let first = null
  let last = null
  const bbox = [Infinity, Infinity, -Infinity, -Infinity]
  const pending = []
  const hash = crypto.createHash('sha256')
  const writeBuffer = Buffer.allocUnsafe(8192 * 8)
  let writeOffset = 0

  function flush() {
    if (writeOffset > 0) {
      hash.update(writeBuffer.subarray(0, writeOffset))
      writeOffset = 0
    }
  }
  function position(pos) {
    for (let i = 0; i < pos.length; i++) {
      const v = pos[i]
      assert.equal(typeof v, 'number', 'coordinate is a number')
      writeBuffer.writeDoubleLE(v, writeOffset)
      writeOffset += 8
      if (writeOffset === writeBuffer.length) flush()
    }
    pointCount++
    if (first === null) first = pos.slice()
    last = pos.slice()
    if (pos[0] < bbox[0]) bbox[0] = pos[0]
    if (pos[1] < bbox[1]) bbox[1] = pos[1]
    if (pos[0] > bbox[2]) bbox[2] = pos[0]
    if (pos[1] > bbox[3]) bbox[3] = pos[1]
  }
  function line(lineCoords) {
    for (const p of lineCoords) position(p)
  }
  function polygon(rings) {
    ringCount += rings.length
    for (const ring of rings) line(ring)
  }
  function walk(g) {
    switch (g.type) {
      case 'Point': position(g.coordinates); break
      case 'LineString': line(g.coordinates); break
      case 'Polygon': polygon(g.coordinates); break
      case 'MultiPoint': for (const p of g.coordinates) position(p); break
      case 'MultiLineString': for (const l of g.coordinates) line(l); break
      case 'MultiPolygon': for (const poly of g.coordinates) polygon(poly); break
      case 'GeometryCollection': for (const child of g.geometries) walk(child); break
      default: throw new Error('unexpected geometry type ' + g.type)
    }
  }
  walk(geom)
  flush()
  return {
    pointCount,
    ringCount,
    first,
    last,
    bbox,
    sha256: hash.digest('hex')
  }
}

function sameNumbers(a, b) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false
  return true
}

async function verifyCase(reader, originUrl, c, extra = {}) {
  const url = originUrl + c.iso + '.zip'
  const t0 = performance.now()
  const geom = await reader.readGeometry({
    url,
    parquetStart: c.dataStart,
    parquetLength: c.parquetLength,
    rowGroup: c.rowGroup,
    rowWithinGroup: c.rowWithinGroup,
    geometryOffset: c.geometryOffset,
    geometryLength: c.geometryLength,
    numValues: c.numValues,
    ...extra
  })
  const ms = performance.now() - t0
  assert.equal(geom.type, c.type, `${c.iso} ${c.level} type`)
  const result = analyzeGeometry(geom)
  assert.equal(result.pointCount, c.pointCount, `${c.iso} ${c.level} pointCount`)
  assert.equal(result.ringCount, c.ringCount, `${c.iso} ${c.level} ringCount`)
  assert.equal(result.sha256, c.sha256, `${c.iso} ${c.level} exact coordinate sha256`)
  if (!extra.noFirstLastCheck) {
    assert.ok(sameNumbers(result.first, c.first), `${c.iso} ${c.level} first coordinate`)
    assert.ok(sameNumbers(result.last, c.last), `${c.iso} ${c.level} last coordinate`)
  }
  for (let i = 0; i < 4; i++) {
    assert.equal(result.bbox[i], c.bbox[i], `${c.iso} ${c.level} bbox[${i}]`)
  }
  return { ms, geom }
}

async function expectReject(promise, pattern, name) {
  let threw = false
  try {
    await promise
  } catch (err) {
    threw = true
    if (name) assert.equal(err && err.name, name, 'expected error name')
    if (pattern) assert.match(String(err && err.message), pattern)
    return err
  }
  assert.ok(threw, 'expected rejection')
  return null
}

function getCase(iso, level, rowWithinGroup) {
  const found = cases.find(c => c.iso === iso && c.level === level && c.rowWithinGroup === rowWithinGroup)
  assert.ok(found, `missing reference case ${iso} ${level} r${rowWithinGroup}`)
  return found
}

function encodeVarint(value) {
  const out = []
  let v = value
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80)
    v = Math.floor(v / 128)
  }
  out.push(v)
  return out
}

function zigzag(value) {
  return value >= 0 ? value * 2 : (-value * 2) - 1
}

function zstdRawFrame(data) {
  const parts = [Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0xa0,
    data.length & 255, (data.length >>> 8) & 255,
    (data.length >>> 16) & 255, (data.length >>> 24) & 255])]
  let pos = 0
  while (pos < data.length) {
    const len = Math.min(128 * 1024, data.length - pos)
    const last = pos + len >= data.length ? 1 : 0
    const h = (len << 3) | (0 << 1) | last
    parts.push(Buffer.from([h & 255, (h >>> 8) & 255, (h >>> 16) & 255]))
    parts.push(data.subarray(pos, pos + len))
    pos += len
  }
  return Buffer.concat(parts)
}

function encodeDefLevels(levels) {
  const encoded = []
  for (let i = 0; i < levels.length;) {
    let j = i + 1
    while (j < levels.length && levels[j] === levels[i]) j++
    encoded.push(...encodeVarint((j - i) << 1), levels[i])
    i = j
  }
  const len = Buffer.alloc(4)
  len.writeUInt32LE(encoded.length)
  return Buffer.concat([len, Buffer.from(encoded)])
}

function dataPageHeader(numValues, uncompressedSize, compressedSize) {
  const b = []
  b.push(0x15, ...encodeVarint(zigzag(0))) // field 1 type = DATA_PAGE
  b.push(0x15, ...encodeVarint(zigzag(uncompressedSize))) // field 2
  b.push(0x15, ...encodeVarint(zigzag(compressedSize))) // field 3
  b.push(0x2c) // field 5 data_page_header struct (delta 2)
  b.push(0x15, ...encodeVarint(zigzag(numValues))) // num_values
  b.push(0x15, ...encodeVarint(zigzag(0))) // encoding PLAIN
  b.push(0x15, ...encodeVarint(zigzag(3))) // definition_level_encoding RLE
  b.push(0x15, ...encodeVarint(zigzag(3))) // repetition_level_encoding RLE
  b.push(0x00, 0x00) // end data_page_header, end PageHeader
  return Buffer.from(b)
}

function buildPlainDataPage(levels, definedValues) {
  const parts = [encodeDefLevels(levels)]
  for (const value of definedValues) {
    const len = Buffer.alloc(4)
    len.writeUInt32LE(value.length)
    parts.push(len, value)
  }
  const raw = Buffer.concat(parts)
  const compressed = zstdRawFrame(raw)
  return Buffer.concat([dataPageHeader(levels.length, raw.length, compressed.length), compressed])
}

function wkbHeader(type) {
  const b = Buffer.alloc(5)
  b[0] = 1
  b.writeUInt32LE(type, 1)
  return b
}

function wkbPoint(x, y) {
  const b = Buffer.alloc(21)
  b[0] = 1
  b.writeUInt32LE(1, 1)
  b.writeDoubleLE(x, 5)
  b.writeDoubleLE(y, 13)
  return b
}

function wkbLine(points) {
  const b = Buffer.alloc(9 + points.length * 16)
  b[0] = 1
  b.writeUInt32LE(2, 1)
  b.writeUInt32LE(points.length, 5)
  let off = 9
  for (const [x, y] of points) {
    b.writeDoubleLE(x, off)
    b.writeDoubleLE(y, off + 8)
    off += 16
  }
  return b
}

function wkbPolygon(rings) {
  let size = 9
  for (const ring of rings) size += 4 + ring.length * 16
  const b = Buffer.alloc(size)
  b[0] = 1
  b.writeUInt32LE(3, 1)
  b.writeUInt32LE(rings.length, 5)
  let off = 9
  for (const ring of rings) {
    b.writeUInt32LE(ring.length, off)
    off += 4
    for (const [x, y] of ring) {
      b.writeDoubleLE(x, off)
      b.writeDoubleLE(y, off + 8)
      off += 16
    }
  }
  return b
}

function wkbMulti(type, children) {
  const body = Buffer.concat(children)
  const b = Buffer.alloc(9 + body.length)
  b[0] = 1
  b.writeUInt32LE(type, 1)
  b.writeUInt32LE(children.length, 5)
  body.copy(b, 9)
  return b
}

async function testSyntheticPlainMultiPage(reader) {
  const gcWkb = wkbMulti(7, [
    wkbPoint(1.5, 2.5),
    wkbLine([[0, 0], [1, 1]]),
    wkbPolygon([[[0, 0], [2, 0], [2, 2], [0, 0]]]),
    wkbMulti(5, [
      wkbLine([[3, 3], [4, 4]]),
      wkbLine([[5, 5], [6, 6]])
    ])
  ])
  const multiPolygonWkb = wkbMulti(6, [
    wkbPolygon([[[7, 7], [8, 7], [8, 8], [7, 7]]]),
    wkbPolygon([[[9, 9], [10, 9], [10, 10], [9, 9]]])
  ])
  const emptyPointWkb = wkbPoint(NaN, NaN)
  const multiLineWkb = wkbMulti(5, [
    wkbLine([[-1.25, 0.5], [0.75, 1.5]]),
    wkbLine([[2.5, -3.5], [4.5, 5.5]])
  ])
  const page1 = buildPlainDataPage([1, 1, 1], [gcWkb, multiPolygonWkb, emptyPointWkb])
  const page2 = buildPlainDataPage([1, 0, 1], [multiLineWkb, Buffer.alloc(0)])
  const chunk = Buffer.concat([page1, page2])
  const expected = [
    {
      type: 'GeometryCollection',
      geometries: [
        { type: 'Point', coordinates: [1.5, 2.5] },
        { type: 'LineString', coordinates: [[0, 0], [1, 1]] },
        { type: 'Polygon', coordinates: [[[0, 0], [2, 0], [2, 2], [0, 0]]] },
        { type: 'MultiLineString', coordinates: [[[3, 3], [4, 4]], [[5, 5], [6, 6]]] }
      ]
    },
    {
      type: 'MultiPolygon',
      coordinates: [
        [[[7, 7], [8, 7], [8, 8], [7, 7]]],
        [[[9, 9], [10, 9], [10, 10], [9, 9]]]
      ]
    },
    { type: 'Point', coordinates: [] },
    {
      type: 'MultiLineString',
      coordinates: [
        [[-1.25, 0.5], [0.75, 1.5]],
        [[2.5, -3.5], [4.5, 5.5]]
      ]
    },
    null,
    null
  ]
  function optionsFor(row, url = 'stub://synthetic-plain-multipage.zip') {
    return {
      url,
      parquetStart: 0,
      parquetLength: chunk.length,
      rowGroup: 0,
      rowWithinGroup: row,
      geometryOffset: 0,
      geometryLength: chunk.length,
      numValues: expected.length
    }
  }
  function responseFor(init) {
    const m = /^bytes=(\d+)-(\d+)$/.exec(init.headers.Range)
    const s = Number(m[1])
    const e = Number(m[2])
    const body = chunk.subarray(s, e + 1)
    const headers = new Map([
      ['content-range', `bytes ${s}-${e}/${chunk.length}`],
      ['content-length', String(body.length)]
    ])
    return {
      status: 206,
      headers: { get: k => headers.get(String(k).toLowerCase()) ?? null },
      body: { cancel: () => Promise.resolve() },
      arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)
    }
  }

  reader.clearCache()
  let sequentialFetchCalls = 0
  globalThis.fetch = async (url, init) => {
    sequentialFetchCalls++
    return responseFor(init)
  }
  for (let row = 0; row < expected.length; row++) {
    const geom = await reader.readGeometry(optionsFor(row))
    assert.deepEqual(geom, expected[row], `synthetic PLAIN multi-page row ${row}`)
  }
  assert.equal(sequentialFetchCalls, 1, 'sequential rows of one chunk reuse chunk cache')
  assert.equal(reader.cacheStats().chunkEntries, 1)
  console.log('PASS synthetic PLAIN multi-page + GeometryCollection(lines) + null/empty geometry')

  // Concurrent rows from the same geometry chunk: single HTTP request and single extraction.
  reader.clearCache()
  let concurrentFetchCalls = 0
  globalThis.fetch = async (url, init) => {
    concurrentFetchCalls++
    await new Promise(resolve => setTimeout(resolve, 25))
    return responseFor(init)
  }
  const concurrentRows = [0, 1, 2, 3]
  const concurrentGeoms = await Promise.all(
    concurrentRows.map(row => reader.readGeometry(optionsFor(row)))
  )
  concurrentGeoms.forEach((geom, i) => assert.deepEqual(geom, expected[concurrentRows[i]]))
  assert.equal(concurrentFetchCalls, 1, 'concurrent rows from one chunk share one range fetch')
  console.log('PASS shared chunk concurrent rows (1 HTTP request)')

  // One caller abort must reject only that caller and leave the shared fetch for others.
  reader.clearCache()
  let startedResolve
  const started = new Promise(resolve => { startedResolve = resolve })
  let sharedSignal = null
  let abortFetchCalls = 0
  globalThis.fetch = (url, init) => {
    abortFetchCalls++
    sharedSignal = init.signal
    return new Promise((resolve, reject) => {
      startedResolve()
      const timer = setTimeout(() => resolve(responseFor(init)), 60)
      const onAbort = () => {
        clearTimeout(timer)
        reject(new DOMException('The operation was aborted.', 'AbortError'))
      }
      if (init.signal) {
        if (init.signal.aborted) onAbort()
        else init.signal.addEventListener('abort', onAbort, { once: true })
      }
    })
  }
  const acOne = new AbortController()
  const pAbort = reader.readGeometry({ ...optionsFor(0), signal: acOne.signal })
  const pKeep = reader.readGeometry(optionsFor(1))
  await started
  acOne.abort()
  await expectReject(pAbort, null, 'AbortError')
  assert.deepEqual(await pKeep, expected[1])
  assert.equal(abortFetchCalls, 1)
  assert.equal(sharedSignal.aborted, false, 'remaining caller keeps shared fetch alive')
  console.log('PASS shared chunk single-caller abort preserves other waiter')

  // When every waiter aborts, the shared underlying fetch is cancelled.
  reader.clearCache()
  let allStartedResolve
  const allStarted = new Promise(resolve => { allStartedResolve = resolve })
  let cancelledSignal = null
  let allAbortFetchCalls = 0
  globalThis.fetch = (url, init) => {
    allAbortFetchCalls++
    cancelledSignal = init.signal
    return new Promise((resolve, reject) => {
      allStartedResolve()
      const onAbort = () => reject(new DOMException('The operation was aborted.', 'AbortError'))
      if (init.signal) {
        if (init.signal.aborted) onAbort()
        else init.signal.addEventListener('abort', onAbort, { once: true })
      }
    })
  }
  const acAll = new AbortController()
  const pAll = reader.readGeometry({ ...optionsFor(0), signal: acAll.signal })
  await allStarted
  acAll.abort()
  await expectReject(pAll, null, 'AbortError')
  assert.equal(allAbortFetchCalls, 1)
  assert.equal(cancelledSignal.aborted, true, 'last waiter abort cancels shared fetch')
  console.log('PASS shared chunk all-waiters abort cancels once')

  // Viewport-like burst: concurrency budget limits active range requests to 4.
  reader.clearCache()
  let active = 0
  let maxActive = 0
  let budgetFetchCalls = 0
  globalThis.fetch = async (url, init) => {
    budgetFetchCalls++
    active++
    if (active > maxActive) maxActive = active
    await new Promise(resolve => setTimeout(resolve, 30))
    active--
    return responseFor(init)
  }
  const budgetUrls = Array.from({ length: 10 }, (_, i) => `stub://budget-${i}.zip`)
  const budgetGeoms = await Promise.all(
    budgetUrls.map(url => reader.readGeometry(optionsFor(0, url)))
  )
  budgetGeoms.forEach(geom => assert.deepEqual(geom, expected[0]))
  assert.equal(budgetFetchCalls, 10)
  assert.ok(maxActive <= 4, `viewport concurrency constrained (maxActive=${maxActive})`)
  assert.ok(maxActive > 1, `viewport requests overlapped (maxActive=${maxActive})`)
  console.log('PASS viewport concurrency budget (maxActive=' + maxActive + ' <= 4)')

  // Production-only single retry on transient HTTP 200; every 200 body is cancelled unread.
  {
    const prodUrl = 'https://data.gtamapdata.org/data/packages/v1.1/countries/SYNTH.zip'
    reader.clearCache()
    let calls = 0
    let cancels = 0
    globalThis.fetch = async () => {
      calls++
      return {
        status: 200,
        headers: { get: () => null },
        body: { cancel: () => { cancels++; return Promise.resolve() } },
        arrayBuffer: async () => { throw new Error('200 body must not be read') }
      }
    }
    await expectReject(reader.readGeometry(optionsFor(0, 'stub://no-retry.zip')), /HTTP 200/)
    assert.equal(calls, 1, 'non-production URL must not retry')
    assert.equal(cancels, 1)
  }
  {
    const prodUrl = 'https://data.gtamapdata.org/data/packages/v1.1/countries/SYNTH.zip'
    reader.clearCache()
    let calls = 0
    let cancels = 0
    globalThis.fetch = async (url, init) => {
      calls++
      if (calls === 1) {
        return {
          status: 200,
          headers: { get: () => null },
          body: { cancel: () => { cancels++; return Promise.resolve() } },
          arrayBuffer: async () => { throw new Error('200 body must not be read') }
        }
      }
      return responseFor(init)
    }
    const geom = await reader.readGeometry(optionsFor(0, prodUrl))
    assert.deepEqual(geom, expected[0])
    assert.equal(calls, 2, 'production 200 -> 206 retries once')
    assert.equal(cancels, 1, 'first 200 body cancelled')
    console.log('PASS production 200 -> 206 single retry')
  }
  {
    const prodUrl = 'https://data.gtamapdata.org/data/packages/v1.1/countries/SYNTH.zip'
    reader.clearCache()
    let calls = 0
    let cancels = 0
    globalThis.fetch = async () => {
      calls++
      return {
        status: 200,
        headers: { get: () => null },
        body: { cancel: () => { cancels++; return Promise.resolve() } },
        arrayBuffer: async () => { throw new Error('200 body must not be read') }
      }
    }
    await expectReject(reader.readGeometry(optionsFor(0, prodUrl)), /HTTP 200 after retry/)
    assert.equal(calls, 2, 'continuous 200 stops after one retry')
    assert.equal(cancels, 2, 'both 200 bodies cancelled')
    console.log('PASS production continuous 200 rejects after one retry, both bodies cancelled')
  }
}

async function main() {
  let serverHandle = null
  if (!baseUrl) {
    if (!zipDir) {
      throw new Error('missing sample directory: pass --zip-dir DIR or set GTAMAP_ZIP_DIR (or pass --base-url URL)')
    }
    if (!fs.existsSync(zipDir)) {
      throw new Error(`sample directory not found: ${zipDir}; pass --zip-dir or --base-url`)
    }
    serverHandle = await startRangeServer(zipDir)
    baseUrl = serverHandle.baseUrl
  }
  if (!baseUrl.endsWith('/')) baseUrl += '/'

  const reader = loadReader()
  const realFetch = globalThis.fetch
  const fetchLog = []
  globalThis.fetch = async (url, init) => {
    const range = init && init.headers && init.headers.Range ? String(init.headers.Range) : ''
    fetchLog.push({ url: String(url), range })
    return realFetch(url, init)
  }

  console.log(`origin: ${baseUrl}`)
  const results = []
  for (const c of cases) {
    reader.clearCache()
    const reqBefore = serverHandle ? serverHandle.requests.length : fetchLog.length
    const res = await verifyCase(reader, baseUrl, c)
    const reqAfter = serverHandle ? serverHandle.requests.length : fetchLog.length
    const reqCount = reqAfter - reqBefore
    const expectedMinRequests = c.geometryLength > MAX_RANGE_BYTES
      ? Math.ceil(c.geometryLength / MAX_RANGE_BYTES) : 1
    assert.ok(reqCount >= expectedMinRequests,
      `${c.iso} ${c.level} rg${c.rowGroup} expected >=${expectedMinRequests} range requests, got ${reqCount}`)
    results.push({ ...c, ms: Math.round(res.ms), reqCount })
    console.log(`PASS ${c.iso} ${c.level} rg${c.rowGroup} r${c.rowWithinGroup} ` +
      `${c.type} points=${c.pointCount} rings=${c.ringCount} ` +
      `chunk=${c.geometryLength}B reqs=${reqCount} ${Math.round(res.ms)}ms`)
  }

  // All observed requests must be single-range GETs with <= 8 MiB each.
  for (const item of fetchLog) {
    const m = /^bytes=(\d+)-(\d+)$/.exec(item.range)
    assert.ok(m, 'every request is a single byte range: ' + item.range)
    const len = Number(m[2]) - Number(m[1]) + 1
    assert.ok(len > 0 && len <= MAX_RANGE_BYTES, 'range length <= 8 MiB: ' + len)
  }
  for (const item of (serverHandle ? serverHandle.requests : [])) {
    assert.ok(item.len > 0 && item.len <= MAX_RANGE_BYTES)
  }

  // Cache hit check: repeating a small request must not issue another Range request.
  {
    const c = getCase('ABW', 'adm0', 0)
    reader.clearCache()
    const before = serverHandle ? serverHandle.requests.length : fetchLog.length
    await verifyCase(reader, baseUrl, c)
    const afterFirst = serverHandle ? serverHandle.requests.length : fetchLog.length
    await verifyCase(reader, baseUrl, c)
    const afterSecond = serverHandle ? serverHandle.requests.length : fetchLog.length
    assert.ok(afterFirst > before, 'first request used network')
    assert.equal(afterSecond, afterFirst, 'second request served from cache')
    assert.equal(reader.cacheStats().entries, 1)
    console.log('PASS cache hit (no extra Range request)')
  }

  // Footer fallback path: omit geometry offset/length/numValues and let the reader resolve via footer.
  {
    const c = getCase('ABW', 'adm0', 0)
    reader.clearCache()
    const before = fetchLog.length
    const geom = await reader.readGeometry({
      url: baseUrl + c.iso + '.zip',
      parquetStart: c.dataStart,
      parquetLength: c.parquetLength,
      rowGroup: c.rowGroup,
      rowWithinGroup: c.rowWithinGroup,
      allowFooterFallback: true
    })
    const after = fetchLog.length
    assert.ok(after - before >= 2, 'footer fallback issued footer + geometry range requests')
    assert.equal(analyzeGeometry(geom).sha256, c.sha256, 'footer fallback exact coordinates')
    console.log(`PASS footer fallback ABW adm0 (${after - before} range requests)`)
  }

  // Negative / validation tests use a controlled fetch stub and never touch the network.
  {
    const c = getCase('ABW', 'adm0', 0)
    reader.clearCache()
    const baseOpts = {
      url: 'stub://range-test.zip',
      parquetStart: c.dataStart,
      parquetLength: c.parquetLength,
      rowGroup: c.rowGroup,
      rowWithinGroup: c.rowWithinGroup,
      geometryOffset: c.geometryOffset,
      geometryLength: c.geometryLength,
      numValues: c.numValues
    }

    // Pre-aborted signal rejects without fetching.
    {
      const ac = new AbortController()
      ac.abort()
      let calls = 0
      globalThis.fetch = async () => { calls++; throw new Error('must not fetch') }
      const err = await expectReject(reader.readGeometry({ ...baseOpts, signal: ac.signal }), null, 'AbortError')
      assert.ok(err)
      assert.equal(calls, 0)
      console.log('PASS pre-aborted signal rejects without fetch')
    }

    // Unexpected HTTP 200 is rejected and its body is cancelled (never buffered).
    {
      let arrayBufferCalled = false
      let cancelCalled = false
      globalThis.fetch = async () => ({
        status: 200,
        headers: { get: () => null },
        body: { cancel: () => { cancelCalled = true; return Promise.resolve() } },
        arrayBuffer: async () => { arrayBufferCalled = true; return new ArrayBuffer(16) }
      })
      await expectReject(reader.readGeometry({ ...baseOpts }), /HTTP 200/)
      assert.equal(arrayBufferCalled, false, 'must not read 200 body')
      assert.equal(cancelCalled, true, 'must cancel 200 body')
      console.log('PASS HTTP 200 rejected without reading body')
    }

    // Content-Range mismatch is rejected.
    {
      globalThis.fetch = async (url, init) => {
        const m = /^bytes=(\d+)-(\d+)$/.exec(init.headers.Range)
        const s = Number(m[1]), e = Number(m[2])
        return {
          status: 206,
          headers: {
            get: k => k.toLowerCase() === 'content-range'
              ? `bytes ${s + 1}-${e + 1}/99999999` : String(e - s + 1)
          },
          body: { cancel: () => Promise.resolve() },
          arrayBuffer: async () => new ArrayBuffer(e - s + 1)
        }
      }
      await expectReject(reader.readGeometry({ ...baseOpts }), /Content-Range mismatch/)
      console.log('PASS mismatched Content-Range rejected')
    }

    // Range body length mismatch is rejected.
    {
      globalThis.fetch = async (url, init) => {
        const range = String(init.headers.Range).slice('bytes='.length)
        return {
          status: 206,
          headers: {
            get: k => k.toLowerCase() === 'content-range'
              ? `bytes ${range}/${c.parquetLength}` : null
          },
          body: { cancel: () => Promise.resolve() },
          arrayBuffer: async () => new ArrayBuffer(1)
        }
      }
      const err = await expectReject(reader.readGeometry({ ...baseOpts }), /range response length mismatch/)
      assert.ok(err)
      console.log('PASS truncated range body rejected')
    }

    // Abort while a range request is in flight rejects with AbortError.
    {
      let startedResolve
      const started = new Promise(resolve => { startedResolve = resolve })
      const ac = new AbortController()
      globalThis.fetch = (url, init) => new Promise((resolve, reject) => {
        startedResolve()
        const signal = init && init.signal
        if (!signal) { reject(new Error('signal not passed to fetch')); return }
        if (signal.aborted) {
          reject(new DOMException('The operation was aborted.', 'AbortError'))
          return
        }
        signal.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'))
        }, { once: true })
      })
      const promise = reader.readGeometry({ ...baseOpts, signal: ac.signal })
      await started
      ac.abort()
      await expectReject(promise, null, 'AbortError')
      console.log('PASS in-flight abort rejects with AbortError')
    }

    // Parameter validation.
    {
      globalThis.fetch = async () => { throw new Error('must not fetch') }
      await expectReject(reader.readGeometry({
        ...baseOpts, rowWithinGroup: c.numValues
      }), /rowWithinGroup/)
      await expectReject(reader.readGeometry({
        ...baseOpts, geometryOffset: c.dataStart - 1
      }), /outside the parquet member/)
      await expectReject(reader.readGeometry({
        ...baseOpts, geometryLength: c.parquetLength + 1
      }), /outside the parquet member/)
      // Incomplete index must not silently bypass into footer reads.
      await expectReject(reader.readGeometry({
        url: baseOpts.url,
        parquetStart: c.dataStart,
        parquetLength: c.parquetLength,
        rowGroup: c.rowGroup,
        rowWithinGroup: c.rowWithinGroup,
        geometryOffset: c.geometryOffset,
        geometryLength: c.geometryLength
      }), /incomplete geometry index/)
      await expectReject(reader.readGeometry({
        url: baseOpts.url,
        parquetStart: c.dataStart,
        parquetLength: c.parquetLength,
        rowGroup: c.rowGroup,
        rowWithinGroup: c.rowWithinGroup,
        geometryOffset: c.geometryOffset,
        numValues: c.numValues
      }), /incomplete geometry index/)
      console.log('PASS parameter validation rejects invalid ranges / incomplete index')
    }

    await testSyntheticPlainMultiPage(reader)
  }

  globalThis.fetch = realFetch
  if (serverHandle) {
    await new Promise(resolve => serverHandle.server.close(resolve))
  }
  console.log(`\nALL PASS (${results.length} real-coordinate cases, sha256 exact double comparison)`)
}

try {
  await main()
} catch (err) {
  console.error(err && err.stack ? err.stack : err)
  process.exitCode = 1
}
