/* Regenerate only website discovery artifacts and static HTML, never source data.
   Usage: GTAMAP_DATA_ROOT=/path/to/v1.1/data node scripts/build_discovery.mjs
          (or pass the data root as the first argument)
   Build dependency: jsdom (install locally, e.g. npm install --no-save jsdom). */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import vm from 'node:vm';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { JSDOM } = createRequire(import.meta.url)('jsdom');
const data = resolve(process.argv[2] || process.env.GTAMAP_DATA_ROOT || join(root, 'data'));
const read = p => readFileSync(join(root, p), 'utf8');
const write = (p, value) => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), value, 'utf8'); };
const stats = JSON.parse(readFileSync(join(data, 'stats.json'), 'utf8'));
const index = JSON.parse(readFileSync(join(data, 'index.json'), 'utf8'));
if (stats.version !== 'v1.1' || stats.country_zips !== 244) throw new Error('Unexpected release metadata; review before publishing');
const anchorCounts = {};
for (const line of readFileSync(join(data, 'manifest.csv'), 'utf8').split(/\r?\n/)) {
  const match = line.match(/^global[\\/](\d{4})[\\/].*gtamap_adm([012])_\d{4}\.geoparquet,\d+,[0-9a-f]{64},(\d+),/i);
  if (match) (anchorCounts[match[1]] ||= {})['adm' + match[2]] = Number(match[3]);
}
if (Object.keys(anchorCounts).length !== 4 || Object.values(anchorCounts).some(v => ['adm0','adm1','adm2'].some(k => !v[k]))) {
  throw new Error('Expected 12 global anchor-year rows in manifest.csv');
}
const sha256File = p => createHash('sha256').update(readFileSync(p)).digest('hex');
const eventsSummaryRows = (() => {
  try {
    return readFileSync(join(data, 'events_summary.csv'), 'utf8').replace(/^\uFEFF/, '')
      .split(/\r?\n/).slice(1).filter(line => line.trim()).length;
  } catch { return null; }
})();
const publishedEventDatasets = eventsSummaryRows && eventsSummaryRows > 0 ? eventsSummaryRows : stats.event_datasets;
const eventsTotalDisplay = Number(stats.events_total || 0).toLocaleString('en-US');
// Counts below are audited from the v1.1 2025 GeoParquet geom_origin column.
const officialActual2025 = { adm0: 232, adm1: 3420, adm2: 54151 };
const countryGradeCounts = { A: 52, B: 169, C: 20, D: 2 };
const publicStats = {
  ...stats,
  event_datasets: publishedEventDatasets,
  event_datasets_note: 'event_datasets counts the published non-empty datasets in data/events_summary.csv; it is not the broader EVT source-table scope that includes empty tables.',
  adm2_not_current_carried_back_units_2025: stats.adm2_official,
  adm2_official_actual_units_2025: officialActual2025.adm2,
  geometry_count_note: 'adm2_not_current_carried_back_units_2025 includes all 2025 ADM2 geometries whose geom_origin is not current_carried_back; it is broader than official_actual. adm2_official_actual_units_2025 counts only geom_origin=official_actual.'
};
delete publicStats.adm2_official;
if (anchorCounts['2025'].adm0 !== 243 || anchorCounts['2025'].adm1 !== 3492 || anchorCounts['2025'].adm2 !== 55075) {
  throw new Error('v1.1 anchor counts changed; re-audit related page copy before publishing');
}
const site = 'https://gtamapdata.org';
const base = 'https://data.gtamapdata.org/data/packages/v1.1/';
const githubRepo = 'https://github.com/ruiduobao/gtamap';
const githubLink = `<a class="github-link" href="${githubRepo}" target="_blank" rel="noopener noreferrer" aria-label="GTAmap on GitHub" title="GTAmap on GitHub"><svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true" focusable="false"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.012 8.012 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg></a>`;
const date = '2026-09-30';
const revisionManifests = (() => {
  const found = [];
  try {
    const od = join(root, 'open-data');
    for (const name of readdirSync(od).sort()) {
      if (!name.endsWith('-release-manifest.json')) continue;
      try {
        const doc = JSON.parse(readFileSync(join(od, name), 'utf8'));
        if (!doc || doc.status !== 'published_verified' || doc.draft === true) continue;
        found.push({
          id: typeof doc.release_id === 'string' && doc.release_id ? doc.release_id : name.replace(/-release-manifest\.json$/, ''),
          url: 'open-data/' + name,
          parent_release: typeof doc.parent_release_id === 'string' ? doc.parent_release_id : null,
          release_date: typeof doc.release_date === 'string' ? doc.release_date : null,
          status: doc.status,
          release_url: typeof doc.github_release_url === 'string' ? doc.github_release_url : null
        });
      } catch {}
    }
  } catch {}
  return found;
})();
const revisionManifestBlock = revisionManifests.map(m =>
  `- [Revision release manifest: ${m.id}](${m.url}): published revision release${m.release_date ? ` (release_date ${m.release_date})` : ''}${m.parent_release ? `, parent ${m.parent_release}` : ''}${m.release_url ? `, release page ${m.release_url}` : ''}. Lists verified public asset URLs, byte sizes, SHA-256 values, scope and per-asset src_license notices; old v1.1 raw objects and original R2 links remain unchanged.`
).join('\n') + (revisionManifests.length ? '\n' : '');
const overviewRel = 'open-data/v1.1-global-adm1-2025-overview.geojson';
const overviewManifestRel = 'open-data/v1.1-global-adm1-2025-overview.json';
let overviewDiscovery = null;
const overviewAbs = join(root, overviewRel);
const overviewManifestAbs = join(root, overviewManifestRel);
if (existsSync(overviewAbs) || existsSync(overviewManifestAbs)) {
  if (!existsSync(overviewAbs) || !existsSync(overviewManifestAbs)) {
    throw new Error('Incomplete 2025 ADM1 overview staging: both ' + overviewRel + ' and ' + overviewManifestRel + ' are required');
  }
  const overviewManifest = JSON.parse(readFileSync(overviewManifestAbs, 'utf8'));
  const overviewBytes = statSync(overviewAbs).size;
  const overviewSha = sha256File(overviewAbs);
  if (overviewManifest.bytes !== overviewBytes || overviewManifest.sha256 !== overviewSha) {
    throw new Error('2025 ADM1 overview manifest mismatch: manifest bytes/sha256 do not match staged ' + overviewRel);
  }
  if (overviewManifest.path !== overviewRel) {
    throw new Error('2025 ADM1 overview manifest path mismatch: ' + overviewManifest.path);
  }
  overviewDiscovery = {
    path: overviewRel,
    manifest_path: overviewManifestRel,
    url: site + '/' + overviewRel,
    manifest_url: site + '/' + overviewManifestRel,
    bytes: overviewManifest.bytes,
    sha256: overviewManifest.sha256,
    format: 'GeoJSON',
    crs: overviewManifest.crs,
    level: overviewManifest.level,
    year: overviewManifest.year,
    feature_count: overviewManifest.feature_count,
    scope: overviewManifest.status,
    geometry_quality: overviewManifest.geometry_quality
  };
}
const overviewManifestBlock = overviewDiscovery
  ? `- [2025 ADM1 lightweight overview](${overviewDiscovery.path}) and [overview manifest](${overviewDiscovery.manifest_path}): ${overviewDiscovery.bytes.toLocaleString('en-US')} bytes, ${overviewDiscovery.feature_count.toLocaleString('en-US')} units, ${overviewDiscovery.crs} simplified cartographic preview (not for measurement; compare with original web GeoJSON raw rows 3,492 and corrected research rows 3,478). SHA-256: ${overviewDiscovery.sha256}.
`
  : '';
const dataset = {
  '@context': 'https://schema.org', '@type': 'Dataset', '@id': site + '/#dataset',
  name: 'GTAmap v1.1: Global Multi-year Administrative Divisions Dataset',
  description: 'Global administrative boundaries: 244 packages (243 country/territory entities + 1 region, China Taiwan region, TWN) with source-specific time coverage. Package snapshot years span the 1986–2026 union across all packages, with 89 entities having a single snapshot; these are package snapshot labels, not necessarily actual observations, and gaps are left unfilled. Four global anchor years (2000, 2010, 2020, 2025) are release anchor snapshots, not same-year measurements. Feature-level provenance and confidence, and documented change-event tables (20,006 events across 80 published non-empty datasets). Online map display tiles are derived from the generalized web overview (native EPSG:8857 Equal Earth tiles from /assets/data/equal-earth/v1/index.json); downloadable web GeoJSON and the 17 frozen v1.1 offline PMTiles remain simplified/generalized (the PMTiles are EPSG:3857). Map selection and export prefer verifiable WGS 84 (EPSG:4326) release-precision originals where available (ADM0 defaults to the global CN_standard scope, country_native original geometry on explicit request where applicable, ordinary ADM1/ADM2 follow the detail policy), falling back to the simplified preview when unavailable or policy-restricted; country GeoParquet packages provide research geometry.',
  url: site + '/', version: '1.1', datePublished: '2026-09-29', dateModified: date, temporalCoverage: '1986/2026',
  creator: { '@type': 'Organization', name: 'GTAmap Project', url: site + '/' },
  keywords: ['administrative boundaries', 'GeoParquet', 'historical GIS', 'boundary changes', 'ADM0', 'ADM1', 'ADM2'],
  spatialCoverage: { '@type': 'Place', name: 'Global' },
  inLanguage: ['en', 'zh', 'ja', 'fr', 'ko', 'pt', 'de', 'hi', 'es'],
  license: 'https://creativecommons.org/licenses/by/4.0/',
  conditionsOfAccess: 'GTAmap project-created content and software are licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Public download does not grant third-party rights: third-party and upstream data/geometry retain their source-specific terms (e.g. GADM non-commercial/redistribution-restricted; OSM ODbL); no blanket CC BY applies to third-party data packages.',
  citation: 'GTAmap Project. (2026). GTAmap v1.1: Global Multi-year Administrative Divisions Dataset (2000–2026) [Data set]. Version 1.1. ' + site + '/',
  distribution: []
};
// Public website payloads: country ZIPs, web geometry, map tiles and event CSVs.
// Raw research-tree files in index.json are deliberately not advertised as live downloads.
const files = index.files.filter(f => /^(countries\/[A-Z0-9]{3}\.zip|web\/global_.*\.geojson|pmtiles\/map\/.*\.pmtiles|all_events\.csv|events_summary\.csv|country_manifest\.csv|manifest\.csv)$/.test(f.path) && f.bytes > 1024);
for (const name of readdirSync(join(data, 'pmtiles/map'))) {
  const path = 'pmtiles/map/' + name, bytes = statSync(join(data, path)).size;
  if (name.endsWith('.pmtiles') && bytes > 1024 && !files.some(f => f.path === path)) files.push({ path, bytes });
}
const mime = p => p.endsWith('.zip') ? 'application/zip' : p.endsWith('.geojson') ? 'application/geo+json' : p.endsWith('.csv') ? 'text/csv' : 'application/vnd.pmtiles';
dataset.distribution = files.map(f => ({ '@type': 'DataDownload', name: f.path, contentUrl: base + f.path, encodingFormat: mime(f.path), contentSize: String(f.bytes) + ' bytes' }));
dataset.distribution.push({ '@type': 'DataDownload', name: 'assets/data/equal-earth/v1/index.json', contentUrl: site + '/assets/data/equal-earth/v1/index.json', encodingFormat: 'application/json', description: 'Static Equal Earth (EPSG:8857) map-display tile manifest. Display tiles are derived from the frozen web overview; GIS release packages and /map selection/export originals remain WGS 84 (EPSG:4326). The 17 frozen v1.1 offline PMTiles are EPSG:3857.' });
write('dataset.json', JSON.stringify(dataset, null, 2) + '\n');
write('catalog.json', JSON.stringify({ schema_version: '1.0', version: '1.1', updated: date, base_url: base, dataset_url: site + '/dataset.json', discovery: { urls_origin: 'site-root-relative (https://gtamapdata.org)', countries_page: '/countries/', country_page_template: '/countries/{iso3}/', countries_index_json: '/api/v1/countries.json', country_detail_json_template: '/api/v1/countries/{iso3}.json', country_detail_json_example: '/api/v1/countries/bra.json', country_url_iso3_case: 'lowercase', country_json_iso3_field_case: 'uppercase', release_version_field: 'release_version', release_version_example: 'v1.1', openapi: '/openapi.json', api_guide: '/api.md', country_year_coverage: 'open-data/v1.1-country-year-coverage.csv', country_year_provenance: 'open-data/v1.1-country-year-provenance.csv', coverage_latam2_addendum: 'open-data/coverage_latam2_addendum.csv', raw_geometry_index: '/assets/data/raw-geometry/v1/index.json', feature_provenance_index: '/assets/data/feature-provenance/v1/{ISO3}.json', geometry_quality: 'open-data/v1.1-geometry-quality.csv', unit_identity_audit: 'open-data/v1.1-unit-identity-audit.csv', temporal_quality: 'open-data/v1.1-temporal-quality.csv', parent_corrections: 'open-data/v1.1-parent-corrections.csv', global_overlap: 'open-data/v1.1-global-overlap.csv', global_adm1_corrections: 'open-data/v1.1-global-adm1-corrections.csv', global_adm0_index: '/assets/data/global-adm0/v1/index.json', global_detail_policy: '/assets/data/global-detail-policy.json', equal_earth_manifest: '/assets/data/equal-earth/v1/index.json', ...(overviewDiscovery ? { overview_geojson_2025_adm1: overviewDiscovery, overview_geojson_2025_adm1_manifest: '/open-data/v1.1-global-adm1-2025-overview.json' } : {}), revision_manifests: revisionManifests, release_contract_date: '2026-09-29' }, stats: publicStats, geometry_crs: 'EPSG:4326', geometry_crs_scope: 'Research GIS release members only (country packages, global GeoParquet and simplified web GeoJSON); online Equal Earth display tiles use EPSG:8857, and the 17 frozen v1.1 offline PMTiles use EPSG:3857.', doi: null, citation: dataset.citation, source_terms: site + '/docs/en/attribution', license: 'https://creativecommons.org/licenses/by/4.0/', license_note: 'GTAmap project-created content and software are licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Third-party and upstream data/geometry retain their source-specific terms (e.g. GADM non-commercial/redistribution-restricted; OSM ODbL); per-feature src_license is authoritative. No blanket CC BY applies to third-party data packages.', checksum_manifest: base + 'manifest.csv', checksum_scope: 'manifest.csv lists 712 unpacked member paths; 701 carry SHA-256 (683 country + 6 crosswalk + 12 global = 701); no country ZIP, web GeoJSON or PMTiles hashes. Country ZIP sizes are in country_manifest.csv; whole-ZIP SHA-256 values are in open-data/v1.1-country-packages.csv; all 712 member hashes are in open-data/v1.1-release-members.csv. Repository-relative paths resolve from the site root; upstream v1.1 data objects remain at their verified data.gtamapdata.org URLs.', country_manifest: base + 'country_manifest.csv', verification_tables: { country_packages: 'open-data/v1.1-country-packages.csv', release_members: 'open-data/v1.1-release-members.csv', assets: 'open-data/v1.1-assets.csv', source_terms: 'open-data/v1.1-source-terms.csv', country_year_coverage: 'open-data/v1.1-country-year-coverage.csv', country_year_provenance: 'open-data/v1.1-country-year-provenance.csv', coverage_latam2_addendum: 'open-data/coverage_latam2_addendum.csv', geometry_quality: 'open-data/v1.1-geometry-quality.csv', geometry_quality_budget_scope_erratum: 'open-data/v1.1-geometry-quality-budget-scope-erratum.json', unit_identity_audit: 'open-data/v1.1-unit-identity-audit.csv', temporal_quality: 'open-data/v1.1-temporal-quality.csv', parent_corrections: 'open-data/v1.1-parent-corrections.csv', global_overlap: 'open-data/v1.1-global-overlap.csv', global_adm1_corrections: 'open-data/v1.1-global-adm1-corrections.csv', us_census_readme: 'open-data/us-census/README.md' }, files: files.map(f => ({ ...f, url: base + f.path, media_type: mime(f.path), geometry: f.path.startsWith('web/') ? 'simplified web geometry' : f.path.endsWith('.pmtiles') ? 'generalized vector tiles' : f.path.endsWith('.zip') ? 'country research geometry, see bundled README' : null, ...(f.path.endsWith('.pmtiles') ? { crs: 'EPSG:3857' } : {}) })) }, null, 2) + '\n');
write('citation.bib', `@dataset{gtamap_v1_1_2026,
  author = {{GTAmap Project}},
  title = {GTAmap v1.1: Global Multi-year Administrative Divisions Dataset (2000--2026)},
  year = {2026},
  version = {1.1},
  url = {https://gtamapdata.org/},
  note = {Record administrative level, snapshot year and access date. No GTAmap DOI has been assigned yet; cite the project URL together with release version v1.1.}
}\n`);
write('citation.ris', 'TY  - DATA\nAU  - GTAmap Project\nTI  - GTAmap v1.1: Global Multi-year Administrative Divisions Dataset (2000–2026)\nPY  - 2026\nDA  - 2026/09/29\nET  - 1.1\nUR  - https://gtamapdata.org/\nN1  - Record administrative level, snapshot year and access date. No GTAmap DOI has been assigned yet; cite the project URL together with release version v1.1.\nER  - \n');
write('CITATION.cff', 'cff-version: 1.2.0\nmessage: "Please cite this dataset and record the version, administrative level, year and access date. No GTAmap DOI has been assigned yet; cite the project URL together with release version v1.1."\ntype: dataset\ntitle: "GTAmap v1.1: Global Multi-year Administrative Divisions Dataset (2000–2026)"\nauthors:\n  - name: "GTAmap Project"\nversion: "1.1"\ndate-released: "2026-09-29"\nurl: "https://gtamapdata.org/"\n');
write('llms.txt', `# GTAmap

> Global multi-year administrative boundaries for research. Public release: v1.1, 2026-09-29. 244 packages (243 country/territory entities + 1 region, China Taiwan region, TWN). Package snapshot years vary by country and are not necessarily actual observations: their 1986–2026 span is a union, 89 entities have a single snapshot, and the four anchor years (2000, 2010, 2020, 2025) are not same-year measurements; do not infer uniform annual coverage.

## Discover and download
- [Countries](/countries/): human-readable directory; each entry's root-relative \`page_url\` is \`/countries/{iso3}/\`, using a lowercase path segment, for example \`/countries/bra/\`. The [country index](/api/v1/countries.json) has \`countries[]\` entries with uppercase \`iso3\` fields (for example \`BRA\`), \`name\`, \`name_zh\`, \`entity_type\`, \`page_url\` and \`api_url\`; check \`entity_type\` (country or region). Follow \`api_url\` for \`/api/v1/countries/{iso3}.json\`; paths are lowercase (for example \`/api/v1/countries/bra.json\`), while returned \`iso3\` fields are uppercase. Each detail profile contains \`schema_version\`, \`release_version\` (this release: \`v1.1\`), \`package\` (\`download_url\`, \`bytes\`, \`sha256\`), \`levels\` keyed \`"0"\`–\`"3"\` with \`status\`, \`rows\` and \`years\`, plus \`sources\` (\`name\`, \`url\`, \`license\`). The \`years\` lists are package snapshot years, not necessarily actual observations. The same pages are generated at \`/countries/{lang}/\` and \`/countries/{lang}/{iso3}/\` for \`zh\`, \`ja\`, \`fr\`, \`ko\`, \`pt\`, \`de\`, \`hi\` and \`es\` with reciprocal canonical/hreflang links; English \`/countries/{iso3}/\` is x-default. API JSON keeps the original English page_url and raw source name/license values; localization applies to HTML display only. These generated discovery paths are included in every staged site; check \`/openapi.json\` and \`/api.md\` for the current contract and availability.
- [Machine-readable file catalog](${site}/catalog.json): direct public URLs, sizes, member-level SHA-256 notes, CRS, geometry type, version and statistics.
- [Schema.org Dataset metadata](${site}/dataset.json): creator, scope and downloadable distributions.
- [Download data](${site}/download): country ZIPs and global web snapshots.
- [Map](https://gtamapdata.org/map): native WGS 84 / Equal Earth Greenwich (EPSG:8857) map; select a feature and click SHP, GPKG, SVG or GeoJSON (SHP packaged as ZIP). GeoJSON/GPKG/SHP exports keep EPSG:4326 data and SVG uses Equal Earth. Exports use the verifiable release-precision geometry for the selected unit: ADM0 defaults to the global \`CN_standard\` scope, \`country_native\` original geometry is used on explicit request where applicable, and ordinary ADM1/ADM2 follow the existing detail policy; the generalized web-map preview remains the fallback when that release geometry is unavailable or policy-restricted (loaded vector tiles can be clipped and generalized). Use country packages for research resolution.
- [Equal Earth map manifest](/assets/data/equal-earth/v1/index.json): public map-tile manifest with \`schema: 1\`, \`tile_format: "MVT"\`, \`data_version: "v1.1"\`, \`projection: "EPSG:8857"\`, \`tile_grid\` (EPSG:8857 metric extent ±20037508.342789244 m, \`tile_size: 256\`, \`minzoom: 0\`, \`maxzoom: 8\`) and \`files[]\` (\`key\`, \`level\`, \`year\`, optional \`continent\`, \`unit_count\`, EPSG:4326 \`bbox\` (\`null\` for \`empty_placeholder\`), \`empty_placeholder\`, \`source_sha256\`, \`file_size\`, \`sha256\`, \`chunk_size: 1048576\`, \`chunks[]\` with relative \`path\` \`chunks/<key>/<nnnn>.bin\`, \`size\` and \`sha256\`). Versioned chunks are served under \`/data/equal-earth/v1.1/\` (fixed 1 MiB pieces; the final chunk may be shorter) and validated against the manifest. Display tiles derive from the frozen web overview (\`source_sha256\`); GIS release packages remain EPSG:4326. The 17 legacy offline PMTiles under \`/data/pmtiles/map/\` are not part of this manifest and remain EPSG:3857 (Web Mercator). 404 means unavailable.
- [Member checksums](${base}manifest.csv): 701 of 712 unpacked member paths carry SHA-256; this is not a whole-ZIP hash list.
- [Change-event library](${base}all_events.csv): ${eventsTotalDisplay} events across ${publishedEventDatasets} published non-empty datasets; per-dataset counts are in [events_summary.csv](${base}events_summary.csv). Event dates may be legal effective dates or observation/mapping dates depending on source; OSM-derived dates are not automatically legal effective dates.
- [Whole-ZIP checksums](open-data/v1.1-country-packages.csv): 244 package ZIPs (243 country/territory entities + 1 region, TWN) with exact bytes and whole-ZIP SHA-256.
- [Complete member checksums](open-data/v1.1-release-members.csv): all 712 release members with SHA-256.
- [Asset inventory](open-data/v1.1-assets.csv): verified local/remote asset rows including the 12 global GeoParquet files.
- [Source terms index](open-data/v1.1-source-terms.csv): per-source field and licence counts.
- [Country-year coverage](open-data/v1.1-country-year-coverage.csv): release-gated v1.1 coverage table with header \`iso3,level,year,features\` (\`level\` is \`ADM0\`–\`ADM3\`; package snapshot years span the 1986–2026 union, with 89 entities having a single snapshot; \`features\` is the row/feature count). \`year\` is a package snapshot label, not necessarily an actual observation or the actual geometry acquisition year; the v1.1 release label/date (2026-09-29) does not prove an independent annual survey, and the four anchor years (2000, 2010, 2020, 2025) are not same-year measurements. Use only after release validation confirms the file exists.
- [Country-year provenance](open-data/v1.1-country-year-provenance.csv): release-gated v1.1 evidence table with header \`iso3,level,year,geom_origin,src_vintage,features\` (\`level\` is \`ADM0\`–\`ADM3\`). Use it to distinguish official/original, GADM fallback, OSM, dissolved variants and \`current_carried_back\` geometry; never equate the release date, \`year\` or a coverage row with geometry year or legal effective date. Use only after release validation confirms the file exists.
- [Raw geometry index](/assets/data/raw-geometry/v1/index.json): release-gated client-side full-resolution geometry index contract (not an API route), emitted by \`scripts/site_data/build_raw_geometry_index.py\`: top-level \`v\`, \`scope\`, \`generated\`, \`crs\`, \`zipUrlBase\`, \`indexBase\`, \`levels\`, \`countries\` and flat \`files[]\` (\`path\`, \`level\`, \`year\`, \`scope\`, \`iso3\`, \`units\`, \`bytes\`, \`bbox\`) pointing to \`adm{0,1,2}/{year}/{ISO3}.json\` shard JSON with \`snapshotYear\`/\`sourceYear\`/\`yearBasis\`, EPSG:4326 \`parquetStart\`/\`parquetLength\`, row \`groups\` and \`units\`; \`year\` is a package snapshot lookup label, not a separate geometry acquisition year. Requires public country packages on the data domain; use only after the index and every referenced shard exist and pass release validation.
- [Feature provenance index](assets/data/feature-provenance/v1/BRA.json): 244 per-package files keyed by uppercase ISO3 (e.g. BRA.json); CID matching of real source fields through snapshots (e.g. adm1/2025) with default, overrides, units and memberCrc; based on actual snapshots, does not replace src_vintage; NULL src_license is preserved.
- [Coverage addendum](open-data/coverage_latam2_addendum.csv): 30-row addendum mirroring release member countries/coverage_latam2_addendum.csv; the existing v1.1-assets.csv remains at 68 items.
- [Geometry quality audit](open-data/v1.1-geometry-quality.csv): per-package geometry scan evidence and flags; not a fabricated total or complete coverage guarantee.
- [Unit identity audit](open-data/v1.1-unit-identity-audit.csv): identity and scope findings, including cross-level duplicate unit_id evidence; use the canonical join key and do not invent totals.
- [Temporal quality audit](open-data/v1.1-temporal-quality.csv): per-scope temporal audit metrics; not per-feature provenance or src_vintage.
- [Parent corrections](open-data/v1.1-parent-corrections.csv): verified parent corrections for a future release with source_modified=false; frozen v1.1 is unchanged and no new R2 URL is assumed.
- [Global ADM1 corrections](open-data/v1.1-global-adm1-corrections.csv): four-anchor PRI correction records (kept rows 0/0/1/1); original v1.1 packages remain v1.1, no new R2 URL is assumed, and USA Puerto Rico must not be summed with PRI.
${revisionManifestBlock}${overviewManifestBlock}- [Global overlap audit](open-data/v1.1-global-overlap.csv): statistical overlap/deduplication flags only; ownership and original ISO3 files are unchanged, and sums/coverage must not be fabricated.
- [Rights-clear US Census subset](open-data/us-census/README.md): 12 verbatim TIGER/Line members with manifest and reuse notes.

## Agent and API
- [API guide for agents](${site}/api.md): discovery, read routes, versioning, geometry rules, email/username auth, optional GitHub sign-in, private feedback/clue uploads, safe write workflow and a runnable Python example.
- [OpenAPI description](${site}/openapi.json): machine-readable API definition (maintained separately).
- Country discovery and public community reads require no API key or account. Follow \`/openapi.json\` and \`/api.md\` for the actual API contract and availability.
- Public reads (no account): \`GET /api/community/status\`, \`/context\`, \`/units\`, \`/unit\`, \`/history\`, \`/recent\` on the site origin. Start with \`status\` for live availability and the level x year matrix. These anonymous GET routes allow CORS \`*\` and expose their \`Link\` headers for \`/openapi.json\` (service-desc) and \`/api.md\` (service-doc); \`/me\` and POST routes are not CORS-enabled. The existing public discovery assets listed in the deployed \`_headers\` policy allow anonymous CORS \`*\`; the release-gated country-year CSVs and raw-geometry index must pass release validation and their deployed header policy must be confirmed before relying on browser access.
- Programmatic writes use the same origin: \`POST /api/community/register\` accepts JSON \`{email, password}\` and/or \`{username, password}\` (email and/or username required; email-only gets a generated public \`user_*\` handle) and \`POST /api/community/login\` accepts \`password\` plus exactly one of \`email\`, \`username\` or \`identifier\`; both return \`{username}\` and establish an HttpOnly session cookie. Emails are unverified, never returned by the API, and there is no email verification or recovery. Registration and login may return 429 \`rate_limited\` with \`Retry-After\`. \`POST /api/community/changes\` requires a same-origin \`Origin\` (or \`Referer\`), the session cookie and an \`expected_version\`; the optional \`Idempotency-Key\` enables safe retries. Use only an isolated demo or local test with a real account supplied from environment variables; never embed credentials. Actual business writes require explicit user authorization. CHN/TWN are always read-only.
- Feedback and clues: private same-origin \`/api/community/feedback\` routes (no CORS; attachments never public). Start with \`GET /api/community/feedback/status\`; upload files as 512 KiB raw \`application/octet-stream\` chunks using one-time \`X-Upload-Token\`, then submit with required \`Idempotency-Key\` and client-generated 32-128 char \`X-Receipt-Token\` (header only, never query or logs; no receipt token in responses). Receipt lookup and private downloads require the same \`X-Receipt-Token\`. Reviewer endpoints require a session whose \`users.id\` is explicitly listed in D1 \`feedback_admins\` (401/403 otherwise; no auto-grant). Limits, allowed extensions/types are in status; \`contact_email\` is reviewer-only.
- Optional GitHub sign-in: available only after deployment configuration and D1 migrations are applied (\`COMMUNITY_GITHUB_CLIENT_ID\`, \`COMMUNITY_GITHUB_CLIENT_SECRET\` (secret), \`COMMUNITY_PUBLIC_ORIGIN\` (production \`https://gtamapdata.org\`), and the \`github_identities\`/\`github_oauth_states\` tables); \`GET /api/community/github/status\` returns \`{enabled:false}\` when unavailable. Canonical callback: \`https://gtamapdata.org/api/auth/callback/github\`; the retired \`/api/community/github/callback\` wrapper only clears the legacy state cookie and redirects to \`/login?github_error=state\` so old attempts restart (no code exchange or state consumption). \`GET /api/community/github/start\` accepts at most one same-site relative \`next\` path (absolute path beginning with \`/\`, valid up to 2048 chars; safely normalized, default \`/community\`, invalid/duplicate/over-limit values fall back and are not 400), sets \`rdb_community_github_state\` with \`Path=/api/auth/callback/github\`, and binds only a GitHub numeric id; email is never requested, read, stored or matched. All GitHub routes are GET-only, same-origin, use \`Cache-Control: no-store\` and never send CORS headers; unavailable start/callbacks return 404 while \`status\` returns HTTP 200 \`{enabled:false}\`.

## Documentation and citation
- [Quick start](${site}/docs/en/getting-started)
- [Fields and formats](${site}/docs/en/data-format)
- [Methods](${site}/docs/en/methods)
- [Attribution and source terms](${site}/docs/en/attribution): GTAmap project-created content and software are CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/); preserve src_name, src_url and src_license because third-party and upstream data/geometry retain source-specific terms (no blanket CC BY applies to data packages).
- [BibTeX](${site}/citation.bib)
- [RIS](${site}/citation.ris)
- [Citation File Format](${site}/CITATION.cff)
- [Corrections](${site}/feedback)

## Data interpretation
Original country-package GeoParquet fields include \`snapshot_year\`, \`iso3\`, \`level\`, \`unit_id\`, \`name\`, \`code\`, \`parent_unit_id\`, \`parent_name\`, \`area_km2\`, \`geom_origin\`, \`date_precision\`, \`src_id\`, \`src_name\`, \`src_url\`, \`src_license\`, \`src_vintage\`, \`src_type\`, \`conf_grade\`, \`conf_note\` and \`geometry\`; \`iso3\` values are uppercase. Available snapshot years are package snapshot labels for each country and level, not necessarily actual observations; the union spans 1986–2026, 89 entities have a single snapshot, gaps are not filled, and the four anchor years (2000, 2010, 2020, 2025) are not same-year measurements. Coordinate reference system: EPSG:4326. ADM2 web snapshots: 2025. Join with the canonical key \`(scope, iso3, level, snapshot_year, unit_id)\`, not names; \`unit_id\` alone is not unique across levels (for example \`FRA\` has duplicate values across levels), and record provenance. Country and global source conventions may differ. Confidence is expressed by conf_grade A–D. Event dates with OSM provenance are mapping dates, not automatically legal effective dates. The v1.1 release label/date (2026-09-29) and \`snapshot_year\` do not establish the actual geometry acquisition/vintage year or actual observation; see the country-year coverage and provenance CSVs and use \`geom_origin\`/\`src_vintage\` evidence.

There is no confirmed GTAmap DOI yet. Use the release v1.1 citation with the project URL. https://zenodo.org/ is only the repository homepage, not a GTAmap dataset record. This static catalog is not the community query API; use /api/community/* (see /api.md and /openapi.json for details). No account is required for public downloads. Bulk files support HTTP Range.
`);
const context = { window: {}, document: undefined };
vm.createContext(context);
// Mirror homepage script order so the shared home-atlas dictionary (SITE_COPY) is visible.
vm.runInContext(read('assets/js/i18n.js'), context);
vm.runInContext(read('assets/js/home-atlas.js'), context);
vm.runInContext(read('assets/js/i18n-extra.js'), context);
vm.runInContext(read('assets/js/docs-locales.js'), context);
const api = context.window.GTAMAP_I18N;
const localized = context.window.GTAMAP_DOCS_LOCALIZED;
const docsHtml = read('docs.html');
const docsList = vm.runInContext('(' + docsHtml.match(/var DOCS = (\[[\s\S]*?\]);/)[1] + ')', context);
context.DOCS = docsList; context.slugCount = {}; context.idSeq = 0;
context.tr = (k, params, fallback) => api.packs.en[k] || fallback || k;
vm.runInContext(docsHtml.slice(docsHtml.indexOf('  function escapeHtml(s)'), docsHtml.indexOf('  /* ---------------- 侧栏目录')), context);
const escape = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const footerTemplate = (docsHtml.match(/<footer class="site-footer">[\s\S]*?<\/footer>/) || [''])[0];
const relFromDocs = href => href
  .replace(/^\/docs\?doc=/, '../../docs.html?doc=')
  .replace(/^([^/:#?]+\.html)([?#].*)?$/, '../../$1$2');
function localizedDocsFooter(pack) {
  let footer = footerTemplate;
  footer = footer.replace(/(<([a-z0-9]+)\b[^>]*\bdata-i18n-html="([^"]+)"[^>]*>)([\s\S]*?)(<\/\2>)/gi, (m, open, tag, key, inner, close) => {
    const value = pack[key];
    return value === undefined ? m : open + value + close;
  });
  footer = footer.replace(/(<([a-z0-9]+)\b[^>]*\bdata-i18n="([^"]+)"[^>]*>)([\s\S]*?)(<\/\2>)/gi, (m, open, tag, key, inner, close) => {
    const value = pack[key];
    return value === undefined ? m : open + escape(value) + close;
  });
  footer = footer.replace(/href="([^"]*)"/g, (m, href) => `href="${relFromDocs(href)}"`);
  return footer;
}
const docUrls = [];
for (const doc of docsList) for (const language of api.LANGS) {
  const lang = language.code, pack = api.packs[lang], title = pack[doc.key], path = `docs/${lang}/${doc.slug}`;
  let markdown = lang === 'zh' ? read('docs/' + doc.file) : localized[doc.slug][lang];
  context.slugCount = {}; context.idSeq = 0;
  let body = context.renderMarkdown(markdown).replace(/>复制<\/button>/g, '>' + escape(pack['docs.copyCode']) + '</button>');
  body = body.replace(/href="docs\.html\?doc=([^"#]+)([^"]*)"/g, (_, slug, hash) => `href="../../docs/${lang}/${slug}.html${hash}"`);
  body = body.replace(/href="(index|download|about|feedback|map|docs)\.html/g, 'href="../../$1.html');
  body = body.replace(/href="\.\.\/(index|download|about|feedback|map|docs)\.html/g, 'href="../../$1.html');
  if (doc.slug === 'getting-started' && lang !== 'en') body += `<h2>${escape(pack['download.quick.title'] || pack['docs.doc.gettingStarted'])}</h2><pre><code>import geopandas as gpd\ngdf = gpd.read_parquet("AFG_adm1_timeseries.parquet")\nprint(gdf[["unit_id", "snapshot_year", "name"]].head())</code></pre><p><a href="../../map.html">SHP · GPKG · SVG · GeoJSON</a> · <a href="../../download.html">${escape(pack['footer.l.download'])}</a></p>`;
  if (doc.slug === 'attribution') body += `<pre><code>${escape(read('citation.bib'))}</code></pre><p><a href="../../citation.bib" download>BibTeX</a> · <a href="../../citation.ris" download>RIS</a> · <a href="../../CITATION.cff" download>CITATION.cff</a></p>`;
  const alternates = api.LANGS.map(l => `<link rel="alternate" hreflang="${l.htmlLang}" href="${site}/docs/${l.code}/${doc.slug}">`).join('\n');
  const nav = docsList.map(d => `<li><a href="../../docs/${lang}/${d.slug}.html"${d.slug === doc.slug ? ' aria-current="page"' : ''}>${escape(pack[d.key])}</a></li>`).join('');
  const versions = api.LANGS.map(l => `<a href="../../docs/${l.code}/${doc.slug}.html" lang="${l.htmlLang}">${escape(l.name)}</a>`).join(' · ');
  const structured = { '@context': 'https://schema.org', '@type': 'TechArticle', headline: title, inLanguage: language.htmlLang, url: site + '/' + path, dateModified: date, license: 'https://creativecommons.org/licenses/by/4.0/', about: { '@id': site + '/#dataset' }, publisher: dataset.creator };
  write(path + '.html', `<!doctype html><html lang="${language.htmlLang}"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)} · GTAmap</title><meta name="description" content="${escape(markdown.replace(/^# [^\n]+\n+/, '').slice(0, 180))}"><link rel="canonical" href="${site}/${path}">${alternates}<link rel="alternate" hreflang="x-default" href="${site}/docs/en/${doc.slug}"><link rel="license" href="https://creativecommons.org/licenses/by/4.0/"><link rel="icon" href="../../favicon.svg"><link rel="stylesheet" href="../../assets/css/style.css"><link rel="stylesheet" href="../../assets/css/polish.css?v=20260930-discovery4"><script type="application/ld+json">${JSON.stringify(structured)}</script></head><body><header class="site-header"><div class="container"><a class="site-brand" href="../../index.html">GTAmap</a><nav><a href="../../download.html">${escape(pack['footer.l.download'])}</a> · <a href="../../map.html">${escape(pack['footer.l.map'])}</a> · <a href="../../docs.html">${escape(pack['footer.l.docs'])}</a> · <a href="/api">API</a> · ${githubLink}</nav></div></header><main class="container section"><nav aria-label="Language">${versions}</nav><nav class="doc-static-links"><ul>${nav}</ul></nav><article class="prose">${body}</article></main>\n${localizedDocsFooter(pack)}\n</body></html>\n`);
  docUrls.push(site + '/' + path);
}
const pages = ['index', 'download', 'map', 'docs', 'about', 'feedback', '404'];
for (const page of pages) {
  const dom = new JSDOM(read(page + '.html'), { url: site + (page === 'index' ? '/' : '/' + page), runScripts: 'outside-only' });
  const window = dom.window, document = window.document;
  // Preserve English source fallbacks for page-local keys absent from shared i18n packs.
  const sourceI18n = Array.from(document.querySelectorAll('[data-i18n],[data-i18n-html]')).map(el => ({
    el,
    key: el.getAttribute('data-i18n') || el.getAttribute('data-i18n-html'),
    html: el.hasAttribute('data-i18n-html'),
    text: el.textContent,
    markup: el.innerHTML
  }));
  window.localStorage.setItem('gtamap_lang', 'en');
  window.eval(read('assets/js/i18n.js'));
  if (page === 'index') {
    // The homepage loads home-atlas.js between i18n.js and i18n-extra.js.
    window.eval(read('assets/js/home-atlas.js'));
  }
  window.eval(read('assets/js/i18n-extra.js'));
  if (page === 'about' && existsSync(join(root, 'assets/js/about.js'))) {
    // Page-scoped i18n overrides (loaded by about.html after i18n-extra.js).
    window.eval(read('assets/js/about.js'));
  }
  window.GTAMAP_I18N.setLang('en');
  for (const item of sourceI18n) {
    if (!item.el.isConnected) continue;
    const original = item.html ? item.markup : item.text;
    if (!original || !original.trim() || original.trim() === item.key) continue;
    const leaked = item.html
      ? (item.el.innerHTML.trim() === item.key || item.el.textContent.trim() === item.key)
      : item.el.textContent.trim() === item.key;
    if (!leaked) continue;
    if (item.html) item.el.innerHTML = item.markup; else item.el.textContent = item.text;
  }
  document.querySelectorAll('script[src*="i18n-extra.js"]').forEach(s => { s.src = 'assets/js/i18n-extra.js?v=20260930-discovery4'; });
  document.querySelectorAll('link[href*="polish.css"]').forEach(l => { l.href = 'assets/css/polish.css?v=20260930-discovery4'; });
  document.querySelectorAll('script[src^="assets/js/main.js"]').forEach(s => { s.src = 'assets/js/main.js?v=20260930-release4'; });
  const url = site + (page === 'index' ? '/' : '/' + page);
  document.querySelector('link[rel="canonical"]').href = url;
  document.querySelector('meta[property="og:url"]').content = url;
  document.querySelectorAll('[data-discovery-meta]').forEach(n => n.remove());
  const alternate = document.createElement('link'); alternate.rel = 'alternate'; alternate.type = 'application/ld+json'; alternate.href = 'dataset.json'; alternate.setAttribute('data-discovery-meta',''); document.head.appendChild(alternate);
  const serviceDesc = document.createElement('link'); serviceDesc.rel = 'service-desc'; serviceDesc.type = 'application/json'; serviceDesc.href = 'openapi.json'; serviceDesc.setAttribute('data-discovery-meta',''); document.head.appendChild(serviceDesc);
  const serviceDoc = document.createElement('link'); serviceDoc.rel = 'service-doc'; serviceDoc.type = 'text/markdown'; serviceDoc.href = 'api.md'; serviceDoc.setAttribute('data-discovery-meta',''); document.head.appendChild(serviceDoc);
  const metadata = document.createElement('script'); metadata.type = 'application/ld+json'; metadata.setAttribute('data-discovery-meta','');
  metadata.textContent = JSON.stringify(page === 'index' || page === 'download' ? { ...dataset, distribution: dataset.distribution.filter(d => /global_adm[01]_2025|countries\/AFG/.test(d.name)) } : { '@context': 'https://schema.org', '@type': 'WebPage', url, name: document.title, isPartOf: { '@type': 'WebSite', name: 'GTAmap', url: site + '/' }, about: { '@id': site + '/#dataset' } }); document.head.appendChild(metadata);
  if (page === 'docs') {
    document.querySelectorAll('[data-static-docs]').forEach(n => n.remove());
    const links = document.createElement('nav'); links.className = 'container doc-static-links'; links.setAttribute('data-static-docs','');
    links.innerHTML = `<p data-i18n="docs.static">Read without JavaScript</p><ul>${docsList.map(d => `<li><a data-static-doc="${d.slug}" href="docs/en/${d.slug}.html">${escape(api.packs.en[d.key])}</a></li>`).join('')}</ul>`;
    document.querySelector('main').prepend(links);
  }
  if (page === 'download') {
    document.querySelectorAll('a[data-dl-path]').forEach(a => { a.href = base + a.dataset.dlPath; });
    for (const id of ['trouble','verify','api']) {
      const container = document.querySelector('#' + id + ' > .container');
      if (!container || container.querySelector(':scope > details[data-progressive]')) continue;
      const details = document.createElement('details'); details.setAttribute('data-progressive','');
      const summary = document.createElement('summary'); summary.setAttribute('data-i18n','site.details'); summary.textContent = 'More details'; details.appendChild(summary);
      [...container.children].filter(n => !n.classList.contains('section-head')).forEach(n => details.appendChild(n)); container.appendChild(details);
    }
  }
  if (page === 'index') {
    document.querySelectorAll('section[aria-labelledby="h-anchors"] tbody tr').forEach(row => {
      const year = row.querySelector('th')?.textContent.trim();
      const values = anchorCounts[year];
      if (!values) return;
      ['adm0','adm1','adm2'].forEach((level, i) => {
        const cell = row.cells[i + 1];
        if (cell) cell.textContent = values[level].toLocaleString('en-US');
      });
    });
    document.querySelectorAll('[data-grade-count]').forEach(node => {
      const count = countryGradeCounts[node.getAttribute('data-grade-count')];
      if (count !== undefined) node.textContent = `${count} countries`;
    });
  }
  if (page === 'about') {
    const scaleRows = document.querySelectorAll('#scale .table-wrap > table tbody tr');
    if (scaleRows.length >= 3) {
      ['adm0','adm1','adm2'].forEach((level, i) => {
        const total = stats.levels[level], actual = officialActual2025[level], cells = scaleRows[i].querySelectorAll('td');
        cells[0].textContent = total.toLocaleString('en-US');
        cells[1].textContent = actual.toLocaleString('en-US');
        cells[2].textContent = `${(actual / total * 100).toFixed(1)}%`;
      });
    }
    const statCards = document.querySelectorAll('#scale .grid.grid-4 .stat-card .stat-value');
    [stats.country_zips, stats.timeseries_rows, stats.events_total, `${stats.size_gb.toFixed(2)} GB`].forEach((value, i) => {
      if (statCards[i]) statCards[i].textContent = typeof value === 'number' ? value.toLocaleString('en-US') : value;
    });
    document.querySelectorAll('#grades > .container > .table-wrap > table tbody tr').forEach((row, i) => {
      const level = ['A','B','C','D'][i], count = countryGradeCounts[level], cell = row.querySelector('td.num');
      if (cell && count !== undefined) cell.textContent = count.toLocaleString('en-US');
    });
  }
  for (const [key, content] of Object.entries({ citation_title: dataset.name, citation_author: 'GTAmap Project', citation_publication_date: '2026/09/29', citation_online_date: '2026/09/29' })) {
    document.querySelectorAll('meta[name="' + key + '"]').forEach(n => n.remove());
    if (page === 'index' || page === 'download') { const m = document.createElement('meta'); m.name = key; m.content = content; document.head.appendChild(m); }
  }
  write(page + '.html', dom.serialize()); window.close();
}
const urls = pages.filter(p => p !== '404').map(p => site + (p === 'index' ? '/' : '/' + p)).concat(docUrls);
write('sitemap.xml', '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls.map(url => `<url><loc>${url}</loc><lastmod>${date}</lastmod></url>`).join('\n') + '\n</urlset>\n');
console.log(`Discovery built: ${files.length} public payloads, ${docUrls.length} localized static documents, ${urls.length} canonical URLs. Core pages contain English text before JavaScript.`);
