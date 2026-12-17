// Read-only local preview: public website files plus the configured v1.1 data root.
import http from 'node:http';
import { createReadStream, statSync, existsSync } from 'node:fs';
import { resolve, extname, sep, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(process.env.GTAMAP_SITE_ROOT || sourceRoot);
const data = resolve(process.env.GTAMAP_DATA_ROOT || process.argv[2] || resolve(root, 'data'));
const port = Number(process.env.PORT || 8099);
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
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
const ROOT_FILES = new Set([
  'catalog.json', 'dataset.json', 'openapi.json', 'citation.bib', 'citation.ris', 'llms.txt',
  'robots.txt', 'sitemap.xml', 'favicon.ico', 'favicon.svg', 'CITATION.cff', 'LICENSE',
]);
const ROOT_MD = new Set(['README.md', 'DATA_RIGHTS.md', 'THIRD_PARTY_NOTICES.md', 'api.md']);
const VENDOR_FILES = new Set(['assets/vendor/sqljs/LICENSE']);
const OPEN_DATA_EXTS = new Set(['.csv', '.json', '.md', '.parquet']);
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
    if (!DATA_EXTS.has(extname(data_parts[data_parts.length - 1]).toLowerCase())) return null;
    return resolve(data, ...data_parts);
  }
  if (!parts.length) return resolve(root, 'index.html');
  // Only the generated directory indexes and JSON endpoints are public.
  const countryLocales = 'zh|ja|fr|ko|pt|de|hi|es';
  if (/^\/countries\/?$/.test(path) || path === '/countries/index.html') {
    return resolve(root, 'countries', 'index.html');
  }
  const countryLocaleDir = new RegExp('^/countries/(' + countryLocales + ')(?:/?|/index\.html)$').exec(path);
  if (countryLocaleDir) return resolve(root, 'countries', countryLocaleDir[1], 'index.html');
  const countryLocalePage = new RegExp('^/countries/(' + countryLocales + ')/([a-z]{3})(?:/?|/index\.html)$').exec(path);
  if (countryLocalePage) return resolve(root, 'countries', countryLocalePage[1], countryLocalePage[2], 'index.html');
  const countryPage = /^\/countries\/([a-z]{3})(?:\/?|\/index\.html)$/.exec(path);
  if (countryPage) return resolve(root, 'countries', countryPage[1], 'index.html');
  if (path === '/api/v1/countries.json') return resolve(root, 'api', 'v1', 'countries.json');
  const countryApi = /^\/api\/v1\/countries\/([a-z]{3})\.json$/.exec(path);
  if (countryApi) return resolve(root, 'api', 'v1', 'countries', countryApi[1] + '.json');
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
    if (!ASSET_EXTS.has(extname(last).toLowerCase()) && !VENDOR_FILES.has(rel)) return null;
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

http.createServer((req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const inData = url.pathname.startsWith('/data/');
    const base = inData ? data : root;
    let file = publicFile(url.pathname, inData);
    if (!file || (file !== base && !file.startsWith(base + sep))) { res.writeHead(404); res.end('Not found'); return; }
    if (!existsSync(file) && !extname(file)) file += '.html';
    const stat = statSync(file); if (!stat.isFile()) throw new Error('Not a file');
    const ext = extname(file).toLowerCase();
    const ctype = ext === '' ? 'text/plain; charset=utf-8' : (types[ext] || 'application/octet-stream');
    res.writeHead(200, { 'Content-Type': ctype, 'Content-Length': stat.size });
    if (req.method === 'HEAD') res.end(); else createReadStream(file).pipe(res);
  } catch { res.writeHead(404); res.end('Not found'); }
}).listen(port, '127.0.0.1', () => console.log(`Preview http://127.0.0.1:${port} — site root: ${root}, data root: ${data}, no Range (GeoJSON fallback)`));
