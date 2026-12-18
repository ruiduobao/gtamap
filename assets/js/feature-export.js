/* Single-feature exports. Input coordinates are WGS 84 (EPSG:4326) longitude/latitude.
   GeoJSON, GPKG and SHP write the geometry exactly as supplied: no simplification,
   clipping, densification or coordinate rounding. SHP stores Float64 shape points and
   a UTF-8 DBF plus attributes.json (full, untruncated property values and field map).
   GPKG uses sql.js and OGC GeoPackageBinary / WKB encoding with srs_id 4326.
   SVG is a screen-space illustration only: the supplied WGS 84 geometry is projected
   with the shared Equal Earth (EPSG:8857) helper GTAMAP_EQUAL_EARTH_GEOMETRY.projectGeometry,
   then uniformly (equal-scale) fitted into a 1200x900 viewBox and rounded to 4 screen
   decimals. Metadata states the visual path explicitly and embeds the complete original
   feature (Float64 coordinates) for traceability. When the shared helper is unavailable
   or declines a geometry, the legacy equirectangular fit is kept and labelled as fallback;
   unsupported geometry types are still rejected exactly as before. */
(function (root) {
  'use strict';
  var WKT = 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433],AUTHORITY["EPSG","4326"]]';
  var PROJECT_URL = 'https://gtamapdata.org/';
  var PROJECT_LICENSE = 'CC BY 4.0';
  var PROJECT_LICENSE_URL = 'https://creativecommons.org/licenses/by/4.0/';
  var PROJECT_LICENSE_NOTE = 'GTAmap project licence (CC BY 4.0) applies to GTAmap original content, metadata and documentation; third-party data and geometry retain their own source licences.';
  var encoder = new TextEncoder();
  var sqlPromise;
  var scriptBase = new URL('.', document.currentScript.src);
  function sqlite() {
    if (!sqlPromise) sqlPromise = new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = new URL('../vendor/sqljs/sql-wasm.js', scriptBase).href;
      script.onload = function () {
        root.initSqlJs({ locateFile: function (file) { return new URL('../vendor/sqljs/' + file, scriptBase).href; } }).then(resolve, reject);
      };
      script.onerror = function () { script.remove(); reject(new Error('SQLite exporter unavailable')); };
      document.head.appendChild(script);
    }).catch(function (err) { sqlPromise = null; throw err; });
    return sqlPromise;
  }
  function propertiesOf(feature) {
    return feature && feature.properties && typeof feature.properties === 'object' ? feature.properties : {};
  }
  /* Export basenames keep identity (ISO3 + human-readable name + level + year +
     unit UID) while staying safe on Windows/macOS/Linux and inside ZIP/GPKG.
     Unicode letters/numbers/marks are preserved (e.g. Côte d’Ivoire, 中国); path
     separators, control characters, reserved punctuation and whitespace collapse
     to a single underscore. */
  var UNSAFE_FILENAME_RE;
  try { UNSAFE_FILENAME_RE = new RegExp('[^\\p{L}\\p{N}\\p{M}]+', 'gu'); }
  catch (err) { UNSAFE_FILENAME_RE = /[^A-Za-z0-9]+/g; }
  var RESERVED_WIN_NAME_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
  function safeFilenamePart(value, maxChars) {
    var s = String(value === null || value === undefined ? '' : value);
    try { if (typeof s.normalize === 'function') s = s.normalize('NFKC'); } catch (err) { /* keep original */ }
    s = s.replace(UNSAFE_FILENAME_RE, '_');
    s = s.replace(/_+/g, '_').replace(/^[_.-]+|[_.-]+$/g, '');
    if (!s) return '';
    var limit = maxChars || 64;
    var chars = Array.from(s);
    if (chars.length > limit) {
      s = chars.slice(0, limit).join('').replace(/[_.-]+$/g, '');
    }
    if (RESERVED_WIN_NAME_RE.test(s)) s = '_' + s;
    return s;
  }
  function filenameParts(feature, opts) {
    opts = opts || {};
    var p = (feature && feature.properties && typeof feature.properties === 'object')
      ? feature.properties
      : (feature && typeof feature === 'object' && !Array.isArray(feature) ? feature : {});
    var iso3 = safeFilenamePart(String(p.iso3 || opts.iso3 || '').trim().toUpperCase(), 8).toUpperCase();
    var rawName = p.name !== undefined && p.name !== null ? p.name : (opts.name !== undefined && opts.name !== null ? opts.name : '');
    var name = safeFilenamePart(rawName, 64);
    var levelRaw = String(opts.level || p.level || '').trim().toLowerCase();
    if (/^[0-2]$/.test(levelRaw)) levelRaw = 'adm' + levelRaw;
    var level = safeFilenamePart(levelRaw, 12).toLowerCase();
    var yearRaw = opts.year !== undefined && opts.year !== null && opts.year !== ''
      ? opts.year
      : (p.requested_year !== undefined && p.requested_year !== null && p.requested_year !== ''
        ? p.requested_year
        : (p.snapshot_year !== undefined && p.snapshot_year !== null && p.snapshot_year !== ''
          ? p.snapshot_year : p.source_year));
    var year = String(yearRaw === null || yearRaw === undefined ? '' : yearRaw).replace(/[^0-9]/g, '').slice(0, 8);
    var uidRaw = p.unit_id !== undefined && p.unit_id !== null && p.unit_id !== ''
      ? p.unit_id
      : (p.unitId !== undefined && p.unitId !== null && p.unitId !== ''
        ? p.unitId
        : (p.id !== undefined && p.id !== null && p.id !== '' ? p.id : (opts.unit_id || '')));
    var uid = safeFilenamePart(uidRaw, 48);
    return { iso3: iso3, name: name, level: level, year: year, uid: uid };
  }
  function buildBasename(feature, opts) {
    opts = opts && typeof opts === 'object' ? opts : {};
    var c = filenameParts(feature, opts);
    var parts = ['gtamap'];
    if (c.iso3) parts.push(c.iso3);
    if (c.name && c.name.toUpperCase() !== c.iso3) parts.push(c.name);
    if (c.level) parts.push(c.level);
    if (c.year) parts.push(c.year);
    if (c.uid) parts.push(c.uid);
    if (parts.length === 1) parts.push('feature');
    var out = parts.join('_');
    var chars = Array.from(out);
    if (chars.length > 180) out = chars.slice(0, 180).join('').replace(/[_.-]+$/g, '');
    return out || 'gtamap_feature';
  }
  function buildFilename(feature, opts) {
    if (typeof opts === 'string') opts = { format: opts };
    opts = opts || {};
    var format = String(opts.format || '').trim().toLowerCase();
    var base = buildBasename(feature, opts);
    if (!format) return base;
    if (format === 'shp') return base + '_shp.zip';
    return base + '.' + safeFilenamePart(format, 12).toLowerCase();
  }
  function pickFirst(feature, keys) {
    var p = propertiesOf(feature);
    for (var i = 0; i < keys.length; i++) {
      var pv = p[keys[i]];
      if (pv !== undefined && pv !== null && pv !== '') return pv;
    }
    for (var j = 0; j < keys.length; j++) {
      var fv = feature ? feature[keys[j]] : undefined;
      if (fv !== undefined && fv !== null && fv !== '') return fv;
    }
    return null;
  }
  function provenanceOf(feature) {
    var p = propertiesOf(feature);
    function pick(key) { return p[key] === undefined ? null : p[key]; }
    return {
      geometry_quality: pick('geometry_quality'),
      geometry_source: pick('geometry_source'),
      geometry_scope: pick('geometry_scope'),
      boundary_view: pick('boundary_view'),
      explicit_original: pick('explicit_original'),
      snapshot_year: pick('snapshot_year'),
      requested_year: pickFirst(feature, ['requested_year', 'requestedYear']),
      source_year: pick('source_year'),
      level: pick('level'),
      name: pick('name'),
      iso3: pick('iso3'),
      unit_id: pick('unit_id'),
      src_id: pick('src_id'),
      src_name: pick('src_name'),
      src_url: pick('src_url'),
      src_license: pick('src_license'),
      src_vintage: pick('src_vintage'),
      src_type: pick('src_type'),
      geom_origin: pick('geom_origin'),
      conf_grade: pick('conf_grade'),
      license: pick('license')
    };
  }
  function sourceLicenseOf(feature) {
    return pickFirst(feature, ['src_license', 'license']);
  }
  function researchYearOf(feature) {
    // Actual data/snapshot year only; never fall back to the requested selection year.
    return pickFirst(feature, ['snapshot_year', 'source_year', 'year']);
  }
  function metadataValueText(v) {
    return v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
  function exportMetadata(feature) {
    var prov = provenanceOf(feature);
    return {
      project: 'GTAmap',
      project_url: PROJECT_URL,
      project_license: PROJECT_LICENSE,
      project_license_url: PROJECT_LICENSE_URL,
      project_license_note: PROJECT_LICENSE_NOTE,
      research_year: researchYearOf(feature),
      snapshot_year: prov.snapshot_year,
      requested_year: prov.requested_year,
      geometry_quality: prov.geometry_quality,
      geometry_source: prov.geometry_source,
      geometry_scope: prov.geometry_scope,
      boundary_view: prov.boundary_view,
      explicit_original: prov.explicit_original,
      source_license: sourceLicenseOf(feature),
      provenance: prov
    };
  }
  function bounds(geometry) {
    var box = [Infinity, Infinity, -Infinity, -Infinity];
    function walk(coords) {
      if (typeof coords[0] === 'number') {
        if (!Number.isFinite(coords[0]) || !Number.isFinite(coords[1])) throw new Error('Invalid coordinates');
        box[0] = Math.min(box[0], coords[0]); box[1] = Math.min(box[1], coords[1]);
        box[2] = Math.max(box[2], coords[0]); box[3] = Math.max(box[3], coords[1]);
      } else coords.forEach(walk);
    }
    if (geometry.type === 'GeometryCollection') geometry.geometries.forEach(function (g) {
      var b = bounds(g); box[0] = Math.min(box[0], b[0]); box[1] = Math.min(box[1], b[1]);
      box[2] = Math.max(box[2], b[2]); box[3] = Math.max(box[3], b[3]);
    }); else walk(geometry.coordinates);
    if (!box.every(Number.isFinite)) throw new Error('Empty geometry');
    return box;
  }
  function collection(feature) {
    var meta = exportMetadata(feature);
    return {
      type: 'FeatureCollection',
      name: 'GTAmap selected administrative unit',
      project: meta.project,
      project_url: meta.project_url,
      project_license: meta.project_license,
      project_license_url: meta.project_license_url,
      research_year: meta.research_year,
      snapshot_year: meta.snapshot_year,
      requested_year: meta.requested_year,
      geometry_quality: meta.geometry_quality,
      geometry_source: meta.geometry_source,
      geometry_scope: meta.geometry_scope,
      boundary_view: meta.boundary_view,
      explicit_original: meta.explicit_original,
      source_license: meta.source_license,
      provenance: meta.provenance,
      metadata: meta,
      features: [feature]
    };
  }
  function xml(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]; }); }
  function projectedPoint(v) {
    return Array.isArray(v) && v.length >= 2 && typeof v[0] === 'number' && typeof v[1] === 'number' && Number.isFinite(v[0]) && Number.isFinite(v[1]);
  }
  function projectedRing(v) {
    return Array.isArray(v) && v.length >= 3 && v.every(projectedPoint);
  }
  function projectedPolygon(v) {
    return Array.isArray(v) && v.length >= 1 && v.every(projectedRing);
  }
  /* Shared helper contract: GTAMAP_EQUAL_EARTH_GEOMETRY.projectGeometry(geometry)
     returns an EPSG:8857 metre GeoJSON Polygon or MultiPolygon (holes, multiparts,
     ring order preserved). No speculative {projected}/{polygons}/bare-array unwrapping:
     a helper revision or malformed output is surfaced as a labelled fallback instead
     of silently guessing. */
  function equalEarthPolygons(geometry) {
    var mod = root.GTAMAP_EQUAL_EARTH_GEOMETRY;
    if (!mod || typeof mod.projectGeometry !== 'function') return { polygons: null, reason: 'shared Equal Earth geometry helper unavailable' };
    var out;
    try {
      out = mod.projectGeometry(geometry);
    } catch (err) {
      return { polygons: null, reason: 'shared Equal Earth geometry helper error: ' + String(err && err.message || err) };
    }
    if (!out || (out.type !== 'Polygon' && out.type !== 'MultiPolygon') || !Array.isArray(out.coordinates) || !out.coordinates.length) {
      return { polygons: null, reason: 'shared Equal Earth geometry helper did not return a GeoJSON Polygon/MultiPolygon' };
    }
    var polygons = out.type === 'Polygon' ? [out.coordinates] : out.coordinates;
    if (!polygons.every(projectedPolygon)) {
      return { polygons: null, reason: 'shared Equal Earth geometry helper returned invalid projected polygon coordinates' };
    }
    return { polygons: polygons, reason: null };
  }
  function boundsOfPolygons(polygons) {
    var box = [Infinity, Infinity, -Infinity, -Infinity];
    polygons.forEach(function (poly) {
      poly.forEach(function (ring) {
        ring.forEach(function (p) {
          if (!projectedPoint(p)) throw new Error('Invalid projected coordinates');
          box[0] = Math.min(box[0], p[0]); box[1] = Math.min(box[1], p[1]);
          box[2] = Math.max(box[2], p[0]); box[3] = Math.max(box[3], p[1]);
        });
      });
    });
    if (!box.every(Number.isFinite)) throw new Error('Empty projected geometry');
    return box;
  }
  function svg(feature) {
    var geometry = feature.geometry, properties = propertiesOf(feature);
    if (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') throw new Error('SVG supports only Polygon and MultiPolygon geometry; ' + geometry.type + ' is not supported and no parts were dropped silently');
    var w = 1200, h = 900, pad = 24;
    var projection = equalEarthPolygons(geometry);
    var projected = projection.polygons;
    var equalEarth = !!projected;
    var fallbackReason = equalEarth ? null : projection.reason;
    var polygons, b;
    if (equalEarth) {
      polygons = projected;
      b = boundsOfPolygons(polygons);
    } else {
      polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
      b = bounds(geometry);
    }
    var scale = Math.min((w - 2 * pad) / Math.max(b[2] - b[0], 1e-9), (h - 2 * pad) / Math.max(b[3] - b[1], 1e-9));
    var centerX = (b[0] + b[2]) / 2, centerY = (b[1] + b[3]) / 2;
    function point(p) { return [(w / 2 + (p[0] - centerX) * scale).toFixed(4), (h / 2 - (p[1] - centerY) * scale).toFixed(4)].join(','); }
    function ring(r) { return r.map(function (p, i) { return (i ? 'L' : 'M') + point(p); }).join('') + 'Z'; }
    var path = polygons.map(function (p) { return p.map(ring).join(''); }).join('');
    var ringCount = 0, pointCount = 0;
    polygons.forEach(function (p) { ringCount += p.length; p.forEach(function (r) { pointCount += r.length; }); });
    var helper = root.GTAMAP_EQUAL_EARTH_GEOMETRY;
    var helperVersion = (helper && helper.version) || null;
    var projectionText = equalEarth
      ? 'Equal Earth (WGS 84 / Equal Earth Greenwich, EPSG:8857; method EPSG:1078) projected by GTAMAP_EQUAL_EARTH_GEOMETRY.projectGeometry, then uniformly fitted to feature extent, y axis inverted, 1200x900 viewBox with 24px padding'
      : 'Equirectangular fitted to feature extent, y axis inverted, 1200x900 viewBox with 24px padding (legacy fallback: ' + (fallbackReason || 'shared Equal Earth helper unavailable') + ')';
    var visualProjection = equalEarth ? {
      crs: 'EPSG:8857',
      name: 'Equal Earth',
      method: 'EPSG:1078 Equal Earth',
      units: 'metre',
      helper: 'GTAMAP_EQUAL_EARTH_GEOMETRY.projectGeometry',
      helper_version: helperVersion,
      fit: 'uniform (equal-scale) fit',
      scale_px_per_metre: scale,
      center_metres: [centerX, centerY],
      projected_bounds_metres: b,
      dateline_policy: 'delegated to the shared Equal Earth geometry helper; SVG adds no extra unwrapping'
    } : {
      crs: 'none (legacy equirectangular longitude/latitude fit)',
      name: 'Equirectangular (legacy fallback)',
      units: 'degree',
      fallback: true,
      fallback_reason: fallbackReason,
      fit: 'uniform (equal-scale) fit',
      scale_px_per_degree: scale,
      center_degrees: [centerX, centerY],
      bounds_degrees: b,
      dateline_policy: 'raw longitude/latitude, no dateline unwrapping (legacy behaviour)'
    };
    var visualPath = {
      coordinate_space: 'SVG user units (pixels), viewBox 0 0 1200 900',
      source_crs: 'EPSG:4326',
      source_geometry: 'complete original feature geometry embedded in metadata.feature with unmodified Float64 coordinates',
      projection: visualProjection,
      fit: { view_box: [0, 0, w, h], padding_px: pad, uniform_scale: true, y_axis: 'inverted for SVG' },
      coordinate_rounding: 'path coordinates rounded to 4 decimal places in SVG user units',
      part_count: polygons.length,
      ring_count: ringCount,
      point_count: pointCount
    };
    var note = 'Rendering only. Path coordinates are SVG screen units produced from the original EPSG:4326 geometry via ' + (equalEarth ? 'Equal Earth (EPSG:8857)' : 'a legacy equirectangular fallback') + ', uniformly fitted into a 1200x900 viewBox and rounded to 4 decimal places; they are not WGS 84 longitude/latitude and must not be used for measurement, area calculation or GIS analysis. The complete original feature geometry (EPSG:4326, Float64 coordinates) is embedded in metadata.feature. Use the GeoJSON, GPKG or SHP export for data.';
    var meta = exportMetadata(feature);
    var metadata = {
      source: meta.project_url,
      export_format: 'svg',
      kind: 'screen-rendering',
      crs: 'none (SVG screen coordinates, not geographic)',
      source_crs: 'EPSG:4326',
      projection: projectionText,
      projection_crs: equalEarth ? 'EPSG:8857' : null,
      visual_path: visualPath,
      coordinate_space: 'SVG user units (pixels), viewBox 0 0 1200 900',
      coordinate_rounding: 'path coordinates rounded to 4 decimal places in SVG user units',
      note: note,
      project: meta.project,
      project_url: meta.project_url,
      project_license: meta.project_license,
      project_license_url: meta.project_license_url,
      project_license_note: meta.project_license_note,
      research_year: meta.research_year,
      snapshot_year: meta.snapshot_year,
      requested_year: meta.requested_year,
      geometry_quality: meta.geometry_quality,
      geometry_source: meta.geometry_source,
      geometry_scope: meta.geometry_scope,
      boundary_view: meta.boundary_view,
      explicit_original: meta.explicit_original,
      source_license: meta.source_license,
      provenance: meta.provenance,
      metadata: meta,
      feature: feature
    };
    return new Blob(['<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900"><title>' + xml(properties.name || properties.iso3 || 'GTAmap') + '</title><desc>' + xml(note) + '</desc><metadata>' + xml(JSON.stringify(metadata)) + '</metadata><path d="' + path + '" fill="#0b6b6b" fill-rule="evenodd" stroke="#063f3f" stroke-width="1" vector-effect="non-scaling-stroke"/></svg>'], { type: 'image/svg+xml;charset=utf-8' });
  }
  function concat(parts) { var size = parts.reduce(function (n, p) { return n + p.length; }, 0), bytes = new Uint8Array(size), at = 0; parts.forEach(function (p) { bytes.set(p, at); at += p.length; }); return bytes; }
  function crc32(bytes) { var crc = -1; for (var i = 0; i < bytes.length; i++) { crc ^= bytes[i]; for (var j = 0; j < 8; j++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); } return (crc ^ -1) >>> 0; }
  function zip(files) {
    var locals = [], directory = [], offset = 0;
    Object.keys(files).forEach(function (name) {
      var data = typeof files[name] === 'string' ? encoder.encode(files[name]) : files[name], n = encoder.encode(name), crc = crc32(data);
      var head = new Uint8Array(30), v = new DataView(head.buffer);
      v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x800, true); v.setUint16(12, 33, true);
      v.setUint32(14, crc, true); v.setUint32(18, data.length, true); v.setUint32(22, data.length, true); v.setUint16(26, n.length, true);
      locals.push(head, n, data);
      var c = new Uint8Array(46), d = new DataView(c.buffer);
      d.setUint32(0, 0x02014b50, true); d.setUint16(4, 20, true); d.setUint16(6, 20, true); d.setUint16(8, 0x800, true); d.setUint16(14, 33, true);
      d.setUint32(16, crc, true); d.setUint32(20, data.length, true); d.setUint32(24, data.length, true); d.setUint16(28, n.length, true); d.setUint32(42, offset, true);
      directory.push(c, n); offset += head.length + n.length + data.length;
    });
    var central = concat(directory), end = new Uint8Array(22), e = new DataView(end.buffer), count = Object.keys(files).length;
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, count, true); e.setUint16(10, count, true); e.setUint32(12, central.length, true); e.setUint32(16, offset, true);
    return new Blob(locals.concat([central, end]), { type: 'application/zip' });
  }
  function dbfFieldName(key, used) {
    var base = String(key).replace(/[^A-Za-z0-9_]/g, '_').slice(0, 10) || 'field';
    if (!used[base.toLowerCase()]) { used[base.toLowerCase()] = true; return base; }
    for (var n = 1; n < 10000; n++) {
      var suffix = '_' + n;
      var candidate = base.slice(0, Math.max(0, 10 - suffix.length)) + suffix;
      if (!used[candidate.toLowerCase()]) { used[candidate.toLowerCase()] = true; return candidate; }
    }
    throw new Error('Too many DBF fields');
  }
  function dbf(properties) {
    var used = {}, mapping = {}, fields = Object.keys(properties).map(function (key) {
      var name = dbfFieldName(key, used);
      mapping[name] = key;
      var value = properties[key], isNumber = typeof value === 'number' && Number.isFinite(value);
      var text;
      if (value === null || value === undefined) text = '';
      else if (typeof value === 'object') text = JSON.stringify(value);
      else text = String(value);
      var type = 'C', decimals = 0, width;
      if (isNumber) {
        // Keep the exact shortest round-trip decimal when a valid DBF numeric field can hold it.
        var numeric = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(text);
        var dec = numeric && text.indexOf('.') !== -1 ? text.length - text.indexOf('.') - 1 : 0;
        if (numeric && text.length <= 20 && dec <= 15) { type = 'N'; decimals = dec; width = 20; }
      }
      var encoded = encoder.encode(text);
      if (type === 'N') {
        if (encoded.length > width) throw new Error('DBF numeric value does not fit');
      } else {
        width = Math.min(254, Math.max(1, encoded.length));
        while (encoded.length > width) { text = Array.from(text).slice(0, -1).join(''); encoded = encoder.encode(text); }
      }
      return { name: name, bytes: encoded, width: width, type: type, decimals: decimals };
    });
    if (!fields.length) fields = [{ name: 'feature_id', bytes: encoder.encode('1'), width: 1, type: 'N', decimals: 0 }];
    var headerLength = 33 + fields.length * 32, recordLength = 1 + fields.reduce(function (n, f) { return n + f.width; }, 0);
    if (recordLength > 65535) throw new Error('DBF record too wide');
    var bytes = new Uint8Array(headerLength + recordLength + 1), view = new DataView(bytes.buffer), now = new Date();
    bytes[0] = 3; bytes[1] = now.getUTCFullYear() - 1900; bytes[2] = now.getUTCMonth() + 1; bytes[3] = now.getUTCDate();
    view.setUint32(4, 1, true); view.setUint16(8, headerLength, true); view.setUint16(10, recordLength, true);
    var pos = headerLength + 1; bytes[headerLength] = 32;
    fields.forEach(function (f, i) { var at = 32 + i * 32; bytes.set(encoder.encode(f.name), at); bytes[at + 11] = f.type.charCodeAt(0); bytes[at + 16] = f.width; bytes[at + 17] = f.decimals; bytes.fill(32, pos, pos + f.width); bytes.set(f.bytes, pos + (f.type === 'N' ? f.width - f.bytes.length : 0)); pos += f.width; });
    bytes[headerLength - 1] = 13; bytes[bytes.length - 1] = 26;
    return { bytes: bytes, mapping: mapping };
  }
  function shp(feature, name) {
    var geometry = feature.geometry, properties = propertiesOf(feature);
    if (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') throw new Error('SHP supports only Polygon and MultiPolygon geometry; ' + geometry.type + ' is not supported and no parts were dropped silently');
    var polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    var parts = [], points = [];
    polygons.forEach(function (polygon) {
      if (!Array.isArray(polygon) || !polygon.length) throw new Error('Empty polygon');
      polygon.forEach(function (original, index) {
        if (!Array.isArray(original) || original.length < 3) throw new Error('SHP polygon ring requires at least 3 vertices');
        var ring = original.map(function (p) { return [p[0], p[1]]; });
        if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) ring.push(ring[0].slice());
        if (ring.length < 4) throw new Error('SHP polygon ring requires at least 3 distinct vertices');
        var area = 0; for (var i = 0; i < ring.length - 1; i++) area += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
        if ((index === 0 && area > 0) || (index > 0 && area < 0)) ring.reverse();
        parts.push(points.length); points = points.concat(ring);
      });
    });
    if (!parts.length) throw new Error('Empty polygon');
    var b = bounds(geometry), contentLength = 44 + parts.length * 4 + points.length * 16;
    function header(length) { var bytes = new Uint8Array(length), v = new DataView(bytes.buffer); v.setInt32(0, 9994); v.setInt32(24, length / 2); v.setInt32(28, 1000, true); v.setInt32(32, 5, true); b.forEach(function (n, i) { v.setFloat64(36 + i * 8, n, true); }); return bytes; }
    var shape = header(108 + contentLength), sv = new DataView(shape.buffer);
    sv.setInt32(100, 1); sv.setInt32(104, contentLength / 2); sv.setInt32(108, 5, true);
    b.forEach(function (n, i) { sv.setFloat64(112 + i * 8, n, true); });
    sv.setInt32(144, parts.length, true); sv.setInt32(148, points.length, true);
    parts.forEach(function (n, i) { sv.setInt32(152 + i * 4, n, true); });
    points.forEach(function (p, i) { var at = 152 + parts.length * 4 + i * 16; sv.setFloat64(at, p[0], true); sv.setFloat64(at + 8, p[1], true); });
    var index = header(108), iv = new DataView(index.buffer); iv.setInt32(100, 50); iv.setInt32(104, contentLength / 2);
    var base = safeFilenamePart(name, 140) || buildBasename(feature, {}) || 'gtamap_feature', table = dbf(properties), files = {};
    var meta = exportMetadata(feature);
    files[base + '.shp'] = shape; files[base + '.shx'] = index; files[base + '.dbf'] = table.bytes; files[base + '.prj'] = WKT; files[base + '.cpg'] = 'UTF-8';
    files['attributes.json'] = JSON.stringify({
      format: 'ESRI Shapefile',
      crs: 'EPSG:4326',
      crs_wkt: WKT,
      project: meta.project,
      project_url: meta.project_url,
      project_license: meta.project_license,
      project_license_url: meta.project_license_url,
      project_license_note: meta.project_license_note,
      research_year: meta.research_year,
      snapshot_year: meta.snapshot_year,
      requested_year: meta.requested_year,
      geometry_quality: meta.geometry_quality,
      geometry_source: meta.geometry_source,
      geometry_scope: meta.geometry_scope,
      boundary_view: meta.boundary_view,
      explicit_original: meta.explicit_original,
      source_license: meta.source_license,
      provenance: meta.provenance,
      metadata: meta,
      fields: table.mapping,
      properties: properties
    }, null, 2);
    return zip(files);
  }
  function wkb(geometry) {
    var parts = [];
    function integer(n) { var bytes = new Uint8Array(4); new DataView(bytes.buffer).setUint32(0, n, true); parts.push(bytes); }
    function point(p) { var bytes = new Uint8Array(16), v = new DataView(bytes.buffer); v.setFloat64(0, p[0], true); v.setFloat64(8, p[1], true); parts.push(bytes); }
    function write(g) {
      var types = { Point: 1, LineString: 2, Polygon: 3, MultiPoint: 4, MultiLineString: 5, MultiPolygon: 6, GeometryCollection: 7 };
      if (!types[g.type]) throw new Error('Unsupported geometry type for GPKG: ' + String(g && g.type));
      parts.push(new Uint8Array([1])); integer(types[g.type]);
      if (g.type === 'Point') point(g.coordinates);
      else if (g.type === 'LineString') { integer(g.coordinates.length); g.coordinates.forEach(point); }
      else if (g.type === 'Polygon') { integer(g.coordinates.length); g.coordinates.forEach(function (ring) { integer(ring.length); ring.forEach(point); }); }
      else { var children = g.type === 'GeometryCollection' ? g.geometries : g.coordinates.map(function (coords) { return { type: g.type.slice(5), coordinates: coords }; }); integer(children.length); children.forEach(write); }
    }
    write(geometry); return concat(parts);
  }
  async function gpkg(feature, name) {
    var SQL = await sqlite(), db = new SQL.Database(), geometry = feature.geometry, properties = propertiesOf(feature), b = bounds(geometry), type = geometry.type.toUpperCase();
    try {
      db.run("PRAGMA application_id=1196444487; PRAGMA user_version=10300; PRAGMA foreign_keys=ON; CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT NOT NULL,srs_id INTEGER PRIMARY KEY,organization TEXT NOT NULL,organization_coordsys_id INTEGER NOT NULL,definition TEXT NOT NULL,description TEXT); CREATE TABLE gpkg_contents (table_name TEXT NOT NULL PRIMARY KEY,data_type TEXT NOT NULL,identifier TEXT UNIQUE,description TEXT DEFAULT '',last_change DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),min_x DOUBLE,min_y DOUBLE,max_x DOUBLE,max_y DOUBLE,srs_id INTEGER,CONSTRAINT fk_gc_r_srs_id FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys(srs_id)); CREATE TABLE gpkg_geometry_columns (table_name TEXT NOT NULL,column_name TEXT NOT NULL,geometry_type_name TEXT NOT NULL,srs_id INTEGER NOT NULL,z TINYINT NOT NULL,m TINYINT NOT NULL,CONSTRAINT pk_geom_cols PRIMARY KEY(table_name,column_name),CONSTRAINT uk_gc_table_name UNIQUE(table_name),CONSTRAINT fk_gc_tn FOREIGN KEY(table_name) REFERENCES gpkg_contents(table_name),CONSTRAINT fk_gc_srs FOREIGN KEY(srs_id) REFERENCES gpkg_spatial_ref_sys(srs_id)); CREATE TABLE gtamap_export_metadata (key TEXT PRIMARY KEY,value TEXT NOT NULL);");
      db.run('INSERT INTO gpkg_spatial_ref_sys VALUES (?,?,?,?,?,?)', ['WGS 84',4326,'EPSG',4326,WKT,'Longitude/latitude']);
      [-1,0].forEach(function (id) { db.run('INSERT INTO gpkg_spatial_ref_sys VALUES (?,?,?,?,?,?)', ['Undefined ' + (id === -1 ? 'Cartesian' : 'geographic'),id,'NONE',id,'undefined','Undefined coordinate reference system']); });
      var keys = Object.keys(properties), used = { fid: true, geom: true };
      var fields = keys.map(function (key, i) {
        var field = key === '' ? 'attribute_' + i : String(key);
        while (used[field.toLowerCase()]) field = 'attribute_' + i + '_' + field;
        used[field.toLowerCase()] = true; return field;
      });
      function quote(s) { return '"' + s.replace(/"/g, '""') + '"'; }
      var types = keys.map(function (key) { var v = properties[key]; return typeof v === 'number' && Number.isFinite(v) ? (Number.isInteger(v) ? 'INTEGER' : 'REAL') : typeof v === 'boolean' ? 'BOOLEAN' : 'TEXT'; });
      db.run('CREATE TABLE features (fid INTEGER PRIMARY KEY AUTOINCREMENT, geom ' + type + fields.map(function (f, i) { return ',' + quote(f) + ' ' + types[i]; }).join('') + ')');
      var meta = exportMetadata(feature), prov = meta.provenance;
      var description = 'GTAmap single-feature export' +
        '; project_license=' + meta.project_license +
        '; project_license_url=' + meta.project_license_url +
        '; research_year=' + metadataValueText(meta.research_year) +
        '; snapshot_year=' + metadataValueText(meta.snapshot_year) +
        '; requested_year=' + metadataValueText(meta.requested_year) +
        '; source_license=' + metadataValueText(meta.source_license) +
        '; geometry_quality=' + (prov.geometry_quality === null ? 'unspecified' : String(prov.geometry_quality)) +
        (prov.geometry_source === null ? '' : '; geometry_source=' + String(prov.geometry_source)) +
        '; geometry_scope=' + (prov.geometry_scope === null ? 'unspecified' : String(prov.geometry_scope)) +
        '; boundary_view=' + (prov.boundary_view === null ? 'unspecified' : String(prov.boundary_view)) +
        '; explicit_original=' + (prov.explicit_original === null ? 'unspecified' : String(prov.explicit_original)) +
        '; geometry stored verbatim as supplied by the caller; exporter adds no simplification, clipping or coordinate rounding.';
      meta.provenance = prov;
      var gpkgName = safeFilenamePart(name, 140) || buildBasename(feature, {}) || 'gtamap_feature';
      db.run('INSERT INTO gpkg_contents (table_name,data_type,identifier,description,last_change,min_x,min_y,max_x,max_y,srs_id) VALUES (?,?,?,?,?,?,?,?,?,?)', ['features','features',gpkgName,description,new Date().toISOString(),b[0],b[1],b[2],b[3],4326]);
      db.run('INSERT INTO gpkg_geometry_columns VALUES (?,?,?,?,?,?)', ['features','geom',type,4326,0,0]);
      var metaRows = [
        ['project', meta.project],
        ['project_url', meta.project_url],
        ['project_license', meta.project_license],
        ['project_license_url', meta.project_license_url],
        ['project_license_note', meta.project_license_note],
        ['research_year', metadataValueText(meta.research_year)],
        ['snapshot_year', metadataValueText(meta.snapshot_year)],
        ['requested_year', metadataValueText(meta.requested_year)],
        ['geometry_quality', metadataValueText(meta.geometry_quality)],
        ['geometry_source', metadataValueText(meta.geometry_source)],
        ['geometry_scope', metadataValueText(meta.geometry_scope)],
        ['boundary_view', metadataValueText(meta.boundary_view)],
        ['explicit_original', metadataValueText(meta.explicit_original)],
        ['source_license', metadataValueText(meta.source_license)],
        ['provenance', JSON.stringify(meta.provenance)],
        ['metadata', JSON.stringify(meta)]
      ];
      metaRows.forEach(function (row) { db.run('INSERT INTO gtamap_export_metadata VALUES (?,?)', row); });
      var header = new Uint8Array(8); header.set([71,80,0,1]); new DataView(header.buffer).setInt32(4,4326,true);
      var geomBlob = concat([header, wkb(geometry)]);
      var values = keys.map(function (key) { var v = properties[key]; return v === null || v === undefined ? null : typeof v === 'object' ? JSON.stringify(v) : typeof v === 'boolean' ? Number(v) : (typeof v === 'number' && !Number.isFinite(v) ? String(v) : v); });
      db.run('INSERT INTO features (geom' + fields.map(function (f) { return ',' + quote(f); }).join('') + ') VALUES (' + [geomBlob].concat(values).map(function () { return '?'; }).join(',') + ')', [geomBlob].concat(values));
      return new Blob([db.export()], { type: 'application/geopackage+sqlite3' });
    } finally { db.close(); }
  }
  root.GTAMAP_FEATURE_EXPORT = {
    warmup: function () { sqlite().catch(function () { /* A click retries initialization. */ }); },
    safeFilenamePart: safeFilenamePart,
    buildBasename: buildBasename,
    buildFilename: buildFilename,
    create: async function (feature, format, name) {
      if (!feature || !feature.geometry || typeof feature.geometry.type !== 'string') throw new Error('Missing feature geometry');
      bounds(feature.geometry);
      var exportName = name || buildBasename(feature, { level: feature.properties && feature.properties.level, year: feature.properties && (feature.properties.requested_year || feature.properties.snapshot_year) });
      if (format === 'geojson') return new Blob([JSON.stringify(collection(feature))], { type: 'application/geo+json;charset=utf-8' });
      if (format === 'svg') return svg(feature);
      if (format === 'shp') return shp(feature, exportName);
      if (format === 'gpkg') return gpkg(feature, exportName);
      throw new Error('Unknown export format');
    }
  };
})(window);
