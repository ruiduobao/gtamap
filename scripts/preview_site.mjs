// Read-only local preview: public website files plus the configured v1.1 data root.
import http from 'node:http';
import { createReadStream, statSync, existsSync, realpathSync } from 'node:fs';
import { resolve, extname, sep, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(process.env.GTAMAP_SITE_ROOT || sourceRoot);
const data = resolve(process.env.GTAMAP_DATA_ROOT || process.argv[2] || resolve(root, 'data'));
const port = Number(process.env.PORT || 8099);
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8', '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.bib': 'text/plain; charset=utf-8',
  '.ris': 'application/x-research-info-systems; charset=utf-8',
  '.cff': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8', '.zip': 'application/zip',
  '.pmtiles': 'application/octet-stream', '.parquet': 'application/octet-stream',
};
const ALLOWED_MJS = 'assets/vendor/geo-parquet/fzstd-0.1.1/esm/index.mjs';
const ROOT_FILES = new Set([
  'catalog.json', 'dataset.json', 'openapi.json', 'citation.bib', 'citation.ris', 'llms.txt',
  'robots.txt', 'sitemap.xml', 'favicon.ico', 'favicon.svg', 'CITATION.cff', 'LICENSE',
]);
const ROOT_MD = new Set(['README.md', 'DATA_RIGHTS.md', 'THIRD_PARTY_NOTICES.md', 'api.md']);
const VENDOR_FILES = new Set(['assets/vendor/sqljs/LICENSE', ALLOWED_MJS]);
const OPEN_DATA_EXTS = new Set(['.csv', '.json', '.md', '.parquet', '.geojson']);
const ASSET_EXTS = new Set([
  '.js', '.css', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico',
  '.woff', '.woff2', '.ttf', '.otf', '.wasm', '.json', '.geojson', '.txt', '.map',
]);
const DATA_FILES = new Set([
  'stats.json', 'index.json', 'manifest.csv', 'country_manifest.csv',
  'country_zip_contents.json', 'all_events.csv', 'events_summary.csv',
]);
const DATA_DIRS = new Set(['web', 'pmtiles', 'countries', 'packages', 'global']);
const DATA_EXTS = new Set([
  '.json', '.csv', '.geojson', '.pmtiles', '.zip', '.parquet', '.geoparquet',
  '.txt', '.md', '.png', '.jpg', '.jpeg', '.webp', '.svg',
]);

function publicFile(urlPath, inData) {
  let path;
  try { path = decodeURIComponent(urlPath); } catch { return null; }
  if (path.includes('\0') || path.includes('\\')) return null;
  const segments = path.split('/');
  if (segments.some(s => s === '..' || s === '.' || (s.startsWith('.') && s !== ''))) return null;
  const parts = segments.filter(Boolean);
  if (inData) {
    if (!parts.length || parts[0] !== 'data') return null;
    const data_parts = parts.slice(1);
    if (!data_parts.length) return null;
    if (data_parts.length === 1 ? !DATA_FILES.has(data_parts[0]) : !DATA_DIRS.has(data_parts[0])) return null;
    if (data_parts[0] === 'countries'
      && (data_parts.length !== 2 || !/^[A-Za-z0-9_-]+\.zip$/.test(data_parts[1]))) return null;
    if (!DATA_EXTS.has(extname(data_parts[data_parts.length - 1]).toLowerCase())) return null;
    return resolve(data, ...data_parts);
  }
  if (!parts.length) return resolve(root, 'index.html');
  // Only the generated directory indexes and JSON endpoints are public.
  const countryLocales = 'zh|ja|fr|ko|pt|de|hi|es';
  if (/^\/countries\/?$/.test(path) || path === '/countries/index.html') {
    return resolve(root, 'countries', 'index.html');
  }
  const countryLocaleDir = new RegExp('^/countries/(' + countryLocales + ')(?:/?|/index\\.html)$').exec(path);
  if (countryLocaleDir) return resolve(root, 'countries', countryLocaleDir[1], 'index.html');
  const countryLocalePage = new RegExp('^/countries/(' + countryLocales + ')/([a-z]{3})(?:/?|/index\\.html)$').exec(path);
  if (countryLocalePage) return resolve(root, 'countries', countryLocalePage[1], countryLocalePage[2], 'index.html');
  const countryPage = /^\/countries\/([a-z]{3})(?:\/?|\/index\.html)$/.exec(path);
  if (countryPage) return resolve(root, 'countries', countryPage[1], 'index.html');
  if (path === '/api/v1/countries.json') return resolve(root, 'api', 'v1', 'countries.json');
  const countryApi = /^\/api\/v1\/countries\/([a-z]{3})\.json$/.exec(path);
  if (countryApi) return resolve(root, 'api', 'v1', 'countries', countryApi[1] + '.json');
  // Human-readable API guide: clean /api serves the static root api.html.
  // This does not shadow /api/v1/* static endpoints above or the separate
  // Cloudflare Functions route /api/community/* (not simulated by this preview).
  if (/^\/api\/?$/.test(path)) return resolve(root, 'api.html');
  const first = parts[0];
  if (first === 'countries' || first === 'api') return null;
  if (parts.length === 1) {
    if (first.endsWith('.html') || ROOT_FILES.has(first) || ROOT_MD.has(first)) return resolve(root, first);
    if (!first.includes('.')) return resolve(root, first + '.html');
    return null;
  }
  if (first === 'assets') {
    const last = parts[parts.length - 1];
    const rel = parts.join('/');
    if (last.toLowerCase().endsWith('.bak')) return null;
    const ext = extname(last).toLowerCase();
    // Only the single reviewed fzstd ESM module may be served as .mjs.
    if (ext === '.mjs' && rel !== ALLOWED_MJS) return null;
    if (!ASSET_EXTS.has(ext) && !VENDOR_FILES.has(rel)) return null;
    return resolve(root, ...parts);
  }
  if (first === 'docs') {
    if (!['.html', '.md'].includes(extname(parts[parts.length - 1]).toLowerCase())) return null;
    return resolve(root, ...parts);
  }
  if (first === 'open-data') {
    if (!OPEN_DATA_EXTS.has(extname(parts[parts.length - 1]).toLowerCase())) return null;
    return resolve(root, ...parts);
  }
  return null;
}

function parseRange(header, size) {
  if (typeof header !== 'string') return null;
  const value = header.trim();
  if (!value.toLowerCase().startsWith('bytes=')) return null;
  const spec = value.slice('bytes='.length).trim();
  if (spec.includes(',')) return null; // reject multi-range instead of downgrading
  const match = /^([0-9]*)-([0-9]*)$/.exec(spec);
  if (!match) return null;
  if (size <= 0) return null;
  const startText = match[1];
  const endText = match[2];
  if (startText === '' && endText === '') return null;
  const sizeBig = BigInt(size);
  if (startText === '') {
    const suffix = BigInt(endText);
    if (suffix <= 0n) return null;
    let start = sizeBig - suffix;
    if (start < 0n) start = 0n;
    return [Number(start), size - 1];
  }
  const startBig = BigInt(startText);
  if (startBig >= sizeBig) return null;
  let endBig = endText === '' ? sizeBig - 1n : BigInt(endText);
  if (endBig < startBig) return null;
  if (endBig >= sizeBig) endBig = sizeBig - 1n;
  return [Number(startBig), Number(endBig)];
}

function insideBase(baseReal, fileReal) {
  if (fileReal === baseReal) return true;
  if (process.platform === 'win32') {
    return fileReal.toLowerCase().startsWith((baseReal + sep).toLowerCase());
  }
  return fileReal.startsWith(baseReal + sep);
}

http.createServer((req, res) => {
  try {
    const method = req.method || 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, {
        'Allow': 'GET, HEAD',
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Length': '0',
      });
      res.end();
      return;
    }
    const url = new URL(req.url, 'http://localhost');
    const inData = url.pathname.startsWith('/data/');
    const base = inData ? data : root;
    let file = publicFile(url.pathname, inData);
    if (!file || (file !== base && !file.startsWith(base + sep))) { res.writeHead(404); res.end('Not found'); return; }
    if (!existsSync(file) && !extname(file)) file += '.html';
    const stat = statSync(file); if (!stat.isFile()) throw new Error('Not a file');
    // Resolve symlinks so public paths can never escape the selected tree.
    const baseReal = realpathSync(base);
    const fileReal = realpathSync(file);
    if (!insideBase(baseReal, fileReal)) { res.writeHead(404); res.end('Not found'); return; }
    const size = stat.size;
    const ext = extname(file).toLowerCase();
    const ctype = ext === '' ? 'text/plain; charset=utf-8' : (types[ext] || 'application/octet-stream');
    let status = 200;
    let start = 0;
    let end = size - 1;
    const rangeHeader = req.headers.range;
    if (rangeHeader !== undefined) {
      const parsed = parseRange(String(rangeHeader), size);
      if (!parsed) {
        res.writeHead(416, {
          'Content-Length': '0',
          'Content-Range': `bytes */${size}`,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-cache',
        });
        res.end();
        return;
      }
      [start, end] = parsed;
      status = 206;
    }
    const length = size === 0 ? 0 : end - start + 1;
    const headers = {
      'Content-Type': ctype,
      'Content-Length': String(length),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-cache',
    };
    if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    res.writeHead(status, headers);
    if (method === 'HEAD' || length === 0) { res.end(); return; }
    const stream = createReadStream(file, { start, end, highWaterMark: 64 * 1024 });
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  } catch { res.writeHead(404); res.end('Not found'); }
}).listen(port, '127.0.0.1', () => console.log(`Preview http://127.0.0.1:${port} — site root: ${root}, data root: ${data}, read-only Range`));
