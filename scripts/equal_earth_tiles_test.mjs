// Portable regression tests for the Equal Earth PMTiles chunk source.
// Run: node scripts/equal_earth_tiles_test.mjs
// Optional fixture: node scripts/equal_earth_tiles_test.mjs --pilot /path/to/index.json
// The optional index's chunk paths are resolved relative to that index.
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { test } from 'node:test';

const site = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const moduleCode = await readFile(path.join(site, 'assets/js/equal-earth-tiles.js'), 'utf8');
const vendorCode = await readFile(path.join(site, 'assets/vendor/pmtiles/pmtiles.js'), 'utf8');
const chunkSize = 1048576;
const extent = 20037508.342789244;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const emptyHash = hash(Buffer.alloc(0));

function browser(fetch) {
  const context = vm.createContext({ URL, Map, Promise, ArrayBuffer, Uint8Array, DataView,
    TextDecoder, TextEncoder, AbortController, crypto: webcrypto, fetch, console,
    location: { href: 'https://example.test/map' } });
  vm.runInContext(vendorCode, context);
  vm.runInContext(moduleCode, context);
  return context.GTAMAP_EQUAL_EARTH_TILES;
}

// Small valid v3 archive with one uncompressed z0 tile and metadata. Extra bytes
// can be appended to exercise real 1 MiB boundaries without writing files.
function archive(size = 256) {
  const tile = Buffer.from('synthetic-tile');
  const metadata = Buffer.from('{"name":"synthetic"}');
  const root = Buffer.from([1, 0, 1, tile.length, 1]);
  const dataOffset = 127 + root.length + metadata.length;
  const b = Buffer.alloc(Math.max(size, dataOffset + tile.length));
  b.write('PMTiles', 0); b[7] = 3;
  const u64 = (offset, value) => b.writeBigUInt64LE(BigInt(value), offset);
  u64(8, 127); u64(16, root.length); u64(24, 127 + root.length);
  u64(32, metadata.length); u64(40, dataOffset); u64(48, 0);
  u64(56, dataOffset); u64(64, tile.length);
  u64(72, 1); u64(80, 1); u64(88, 1);
  b[96] = 1; b[97] = 1; b[98] = 1; b[99] = 1; b[100] = 0; b[101] = 8;
  root.copy(b, 127); metadata.copy(b, 127 + root.length); tile.copy(b, dataOffset);
  for (let i = dataOffset + tile.length; i < b.length; i++) b[i] = i % 251;
  return { bytes: b, tile };
}

function manifest(bytes, key = 'adm0_2025') {
  const chunks = [];
  for (let i = 0; i * chunkSize < bytes.length; i++) {
    const part = bytes.subarray(i * chunkSize, (i + 1) * chunkSize);
    chunks.push({ path: `chunks/${key}/${String(i).padStart(4, '0')}.bin`, size: part.length, sha256: hash(part) });
  }
  return { schema: 1, tile_format: 'MVT', projection: 'EPSG:8857',
    tile_grid: { extent: [-extent, -extent, extent, extent], tile_size: 256, minzoom: 0, maxzoom: 8 },
    files: [{ key, level: 'adm0', year: 2025, unit_count: 1, bbox: [-180, -90, 180, 90],
      empty_placeholder: false, source_sha256: hash(bytes), file_size: bytes.length,
      sha256: hash(bytes), chunk_size: chunkSize, chunks }] };
}

function fakeFetch(bytes, { corrupt = false, delay = 0 } = {}) {
  const calls = [];
  const fetch = (url, options = {}) => {
    calls.push(String(url));
    const match = /\/(\d+)\.bin(?:\?|$)/.exec(String(url));
    if (!match) throw Error(`unexpected URL: ${url}`);
    const i = Number(match[1]);
    const part = Buffer.from(bytes.subarray(i * chunkSize, (i + 1) * chunkSize));
    if (corrupt && part.length) part[0] ^= 255;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve({ ok: true, arrayBuffer: async () =>
        part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength) }), delay);
      options.signal?.addEventListener('abort', () => {
        clearTimeout(timer); reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
      }, { once: true });
    });
  };
  return { fetch, calls };
}

test('short archive header, metadata and z0 work with vendored PMTiles', async () => {
  const { bytes, tile } = archive();
  const net = fakeFetch(bytes);
  const api = browser(net.fetch);
  api.configure(manifest(bytes), 'data/equal-earth/v1.1/');
  const p = api.open('pmtiles://data/equal-earth/v1.1/adm0_2025.pmtiles');
  assert.equal((await p.source.getBytes(0, 16384)).data.byteLength, bytes.length);
  assert.equal((await p.getHeader()).specVersion, 3);
  assert.equal((await p.getMetadata()).name, 'synthetic');
  assert.deepEqual(Buffer.from((await p.getZxy(0, 0, 0)).data), tile);
  assert.equal(net.calls.length, 1);
});

test('cross-chunk bytes and truncated final range', async () => {
  const { bytes } = archive(chunkSize + 137);
  const net = fakeFetch(bytes);
  const api = browser(net.fetch);
  api.configure(manifest(bytes), 'data/equal-earth/v1.1/');
  const source = api.open('adm0_2025').source;
  assert.deepEqual(Buffer.from((await source.getBytes(chunkSize - 20, 80)).data), bytes.subarray(chunkSize - 20, chunkSize + 60));
  assert.deepEqual(Buffer.from((await source.getBytes(bytes.length - 7, 100)).data), bytes.subarray(bytes.length - 7));
  assert.equal(net.calls.length, 2);
});

test('corrupt chunk is rejected by SHA-256', async () => {
  const { bytes } = archive();
  const api = browser(fakeFetch(bytes, { corrupt: true }).fetch);
  api.configure(manifest(bytes), 'data/equal-earth/v1.1/');
  await assert.rejects(api.open('adm0_2025').source.getBytes(0, 16), /sha256 mismatch/i);
});

test('initiator cancellation does not cancel a shared waiter', async () => {
  const { bytes } = archive();
  const net = fakeFetch(bytes, { delay: 40 });
  const api = browser(net.fetch);
  api.configure(manifest(bytes), 'data/equal-earth/v1.1/');
  const source = api.open('adm0_2025').source;
  const controller = new AbortController();
  const first = source.getBytes(0, 16, controller.signal);
  const second = source.getBytes(0, 16);
  controller.abort();
  await assert.rejects(first, err => err.name === 'AbortError');
  assert.deepEqual(Buffer.from((await second).data), bytes.subarray(0, 16));
  assert.equal(net.calls.length, 1);
});

test('archive version key changes and empty placeholder is not openable', async () => {
  const firstBytes = archive().bytes;
  const secondBytes = Buffer.from(firstBytes);
  secondBytes[secondBytes.length - 1] ^= 1;
  const firstManifest = manifest(firstBytes);
  const next = manifest(secondBytes);
  const firstFetch = fakeFetch(firstBytes);
  const secondFetch = fakeFetch(secondBytes);
  const api = browser(firstFetch.fetch);
  api.configure(firstManifest, 'data/equal-earth/v1.1/', { fetch: firstFetch.fetch });
  const first = api.open('adm0_2025').source;
  assert.deepEqual(Buffer.from((await first.getBytes(0, firstBytes.length)).data), firstBytes);
  next.files.push({ key: 'adm2_2025_other', level: 'adm2', year: 2025, continent: 'other',
    unit_count: 0, bbox: null, empty_placeholder: true, source_sha256: emptyHash,
    file_size: 0, sha256: emptyHash, chunk_size: chunkSize, chunks: [] });
  api.configure(next, 'data/equal-earth/v1.1/', { fetch: secondFetch.fetch });
  const second = api.open('adm0_2025').source;
  assert.notEqual(second.getKey(), first.getKey());
  assert.deepEqual(Buffer.from((await second.getBytes(0, secondBytes.length)).data), secondBytes);
  assert.deepEqual(Buffer.from((await first.getBytes(0, firstBytes.length)).data), firstBytes);
  assert.equal(api.entry('adm2_2025_other').empty_placeholder, true);
  assert.throws(() => api.open('adm2_2025_other'), /empty placeholder/i);
});

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--pilot')) {
  throw new Error('Usage: node scripts/equal_earth_tiles_test.mjs [--pilot /path/to/index.json]');
}
if (args.length) {
  test('optional native pilot header, metadata and z0', async () => {
    const indexPath = path.resolve(args[1]);
    const index = JSON.parse(await readFile(indexPath, 'utf8'));
    const calls = [];
    const fetch = async url => {
      const pathname = new URL(url, 'https://example.test/').pathname;
      const marker = pathname.indexOf('/chunks/');
      if (marker < 0) throw Error(`unexpected chunk URL ${url}`);
      const relative = pathname.slice(marker + 1);
      if (!/^chunks\/[A-Za-z0-9_.-]+\/\d+\.bin$/.test(relative)) throw Error('invalid chunk path');
      calls.push(relative);
      const b = await readFile(path.join(path.dirname(indexPath), relative));
      return { ok: true, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) };
    };
    const api = browser(fetch);
    api.configure(index, 'data/equal-earth/v1.1/');
    const entry = index.files.find(f => !f.empty_placeholder);
    assert.ok(entry, 'pilot must contain a nonempty archive');
    const p = api.open(entry.key);
    assert.equal((await p.getHeader()).specVersion, 3);
    assert.ok(await p.getMetadata());
    const tile = await p.getZxy(0, 0, 0);
    if (tile !== undefined) assert.ok(tile.data.byteLength > 0, 'present z0 tile must contain data');
    const expectedPaths = new Set(entry.chunks.map(chunk => chunk.path));
    assert.ok(calls.length > 0, 'reading the archive must request chunks');
    assert.ok(calls.every(call => expectedPaths.has(call)), 'every request must match a manifest chunk');
    console.log(`pilot ${entry.key}: ${new Set(calls).size}/${entry.chunks.length} distinct chunks fetched; z0 ${tile ? 'present' : 'absent'}`);
  });
}
