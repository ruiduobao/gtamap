/* Single-feature exports. Coordinates stay in WGS 84; conversion runs in the browser.
   SHP is a ZIP with UTF-8 DBF, projection and original-attribute mapping.
   GPKG uses sql.js and the OGC core feature schema / GeoPackageBinary encoding. */
(function (root) {
  'use strict';
  var WKT = 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433],AUTHORITY["EPSG","4326"]]';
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
  function collection(feature) { return { type: 'FeatureCollection', name: 'GTAmap selected administrative unit', features: [feature] }; }
  function xml(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]; }); }
  function svg(feature) {
    var b = bounds(feature.geometry), w = 1200, h = 900, pad = 24;
    var scale = Math.min((w - 2 * pad) / Math.max(b[2] - b[0], 1e-9), (h - 2 * pad) / Math.max(b[3] - b[1], 1e-9));
    function point(p) { return [(w / 2 + (p[0] - (b[0] + b[2]) / 2) * scale).toFixed(4), (h / 2 - (p[1] - (b[1] + b[3]) / 2) * scale).toFixed(4)].join(','); }
    function ring(r) { return r.map(function (p, i) { return (i ? 'L' : 'M') + point(p); }).join('') + 'Z'; }
    var polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
    if (feature.geometry.type !== 'Polygon' && feature.geometry.type !== 'MultiPolygon') throw new Error('SVG requires polygons');
    var path = polygons.map(function (p) { return p.map(ring).join(''); }).join('');
    return new Blob(['<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900"><title>' + xml(feature.properties.name || 'GTAmap') + '</title><metadata>' + xml(JSON.stringify({ source: 'https://gtamapdata.org/', crs: 'EPSG:4326', projection: 'Equirectangular, fitted to extent', feature: feature })) + '</metadata><path d="' + path + '" fill="#0b6b6b" fill-rule="evenodd" stroke="#063f3f" stroke-width="1" vector-effect="non-scaling-stroke"/></svg>'], { type: 'image/svg+xml;charset=utf-8' });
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
  function dbf(properties) {
    var used = {}, mapping = {}, fields = Object.keys(properties).map(function (key, i) {
      var name = key.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 10) || 'field';
      if (used[name.toLowerCase()]) name = name.slice(0, 5) + '_' + i;
      used[name.toLowerCase()] = true; mapping[name] = key;
      var value = properties[key], numeric = typeof value === 'number' && Number.isFinite(value);
      var text = value === null || value === undefined ? '' : (typeof value === 'object' ? JSON.stringify(value) : String(value));
      if (numeric && !Number.isInteger(value)) text = value.toFixed(8);
      var encoded = encoder.encode(text), width = numeric ? Math.max(20, encoded.length) : Math.min(254, Math.max(1, encoded.length));
      if (numeric && width > 254) throw new Error('DBF value too large');
      while (encoded.length > width) { text = Array.from(text).slice(0, -1).join(''); encoded = encoder.encode(text); }
      return { name: name, bytes: encoded, width: width, type: numeric ? 'N' : 'C', decimals: numeric && !Number.isInteger(value) ? 8 : 0 };
    });
    if (!fields.length) fields = [{ name: 'feature_id', bytes: encoder.encode('1'), width: 1, type: 'N', decimals: 0 }];
    var headerLength = 33 + fields.length * 32, recordLength = 1 + fields.reduce(function (n, f) { return n + f.width; }, 0);
    var bytes = new Uint8Array(headerLength + recordLength + 1), view = new DataView(bytes.buffer), now = new Date();
    bytes[0] = 3; bytes[1] = now.getUTCFullYear() - 1900; bytes[2] = now.getUTCMonth() + 1; bytes[3] = now.getUTCDate();
    view.setUint32(4, 1, true); view.setUint16(8, headerLength, true); view.setUint16(10, recordLength, true);
    var pos = headerLength + 1; bytes[headerLength] = 32;
    fields.forEach(function (f, i) { var at = 32 + i * 32; bytes.set(encoder.encode(f.name), at); bytes[at + 11] = f.type.charCodeAt(0); bytes[at + 16] = f.width; bytes[at + 17] = f.decimals; bytes.fill(32, pos, pos + f.width); bytes.set(f.bytes, pos + (f.type === 'N' ? f.width - f.bytes.length : 0)); pos += f.width; });
    bytes[headerLength - 1] = 13; bytes[bytes.length - 1] = 26;
    return { bytes: bytes, mapping: mapping };
  }
  function shp(feature, name) {
    var geometry = feature.geometry, polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    if (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') throw new Error('SHP requires polygons');
    var parts = [], points = [];
    polygons.forEach(function (polygon) { polygon.forEach(function (original, index) {
      var ring = original.map(function (p) { return [p[0], p[1]]; });
      if (ring.length < 3) return;
      if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) ring.push(ring[0].slice());
      var area = 0; for (var i = 0; i < ring.length - 1; i++) area += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
      if ((index === 0 && area > 0) || (index > 0 && area < 0)) ring.reverse();
      parts.push(points.length); points = points.concat(ring);
    }); });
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
    var table = dbf(feature.properties), files = {};
    files[name + '.shp'] = shape; files[name + '.shx'] = index; files[name + '.dbf'] = table.bytes; files[name + '.prj'] = WKT; files[name + '.cpg'] = 'UTF-8';
    files['attributes.json'] = JSON.stringify({ fields: table.mapping, properties: feature.properties }, null, 2);
    return zip(files);
  }
  function wkb(geometry) {
    var parts = [];
    function integer(n) { var bytes = new Uint8Array(4); new DataView(bytes.buffer).setUint32(0, n, true); parts.push(bytes); }
    function point(p) { var bytes = new Uint8Array(16), v = new DataView(bytes.buffer); v.setFloat64(0, p[0], true); v.setFloat64(8, p[1], true); parts.push(bytes); }
    function write(g) {
      var types = { Point: 1, LineString: 2, Polygon: 3, MultiPoint: 4, MultiLineString: 5, MultiPolygon: 6, GeometryCollection: 7 };
      if (!types[g.type]) throw new Error('Unsupported geometry');
      parts.push(new Uint8Array([1])); integer(types[g.type]);
      if (g.type === 'Point') point(g.coordinates);
      else if (g.type === 'LineString') { integer(g.coordinates.length); g.coordinates.forEach(point); }
      else if (g.type === 'Polygon') { integer(g.coordinates.length); g.coordinates.forEach(function (ring) { integer(ring.length); ring.forEach(point); }); }
      else { var children = g.type === 'GeometryCollection' ? g.geometries : g.coordinates.map(function (coords) { return { type: g.type.slice(5), coordinates: coords }; }); integer(children.length); children.forEach(write); }
    }
    write(geometry); return concat(parts);
  }
  async function gpkg(feature, name) {
    var SQL = await sqlite(), db = new SQL.Database(), b = bounds(feature.geometry), type = feature.geometry.type.toUpperCase();
    try {
      db.run("PRAGMA application_id=1196444487; PRAGMA user_version=10300; PRAGMA foreign_keys=ON; CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT NOT NULL,srs_id INTEGER PRIMARY KEY,organization TEXT NOT NULL,organization_coordsys_id INTEGER NOT NULL,definition TEXT NOT NULL,description TEXT); CREATE TABLE gpkg_contents (table_name TEXT NOT NULL PRIMARY KEY,data_type TEXT NOT NULL,identifier TEXT UNIQUE,description TEXT DEFAULT '',last_change DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),min_x DOUBLE,min_y DOUBLE,max_x DOUBLE,max_y DOUBLE,srs_id INTEGER,CONSTRAINT fk_gc_r_srs_id FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys(srs_id)); CREATE TABLE gpkg_geometry_columns (table_name TEXT NOT NULL,column_name TEXT NOT NULL,geometry_type_name TEXT NOT NULL,srs_id INTEGER NOT NULL,z TINYINT NOT NULL,m TINYINT NOT NULL,CONSTRAINT pk_geom_cols PRIMARY KEY(table_name,column_name),CONSTRAINT uk_gc_table_name UNIQUE(table_name),CONSTRAINT fk_gc_tn FOREIGN KEY(table_name) REFERENCES gpkg_contents(table_name),CONSTRAINT fk_gc_srs FOREIGN KEY(srs_id) REFERENCES gpkg_spatial_ref_sys(srs_id));");
      db.run('INSERT INTO gpkg_spatial_ref_sys VALUES (?,?,?,?,?,?)', ['WGS 84',4326,'EPSG',4326,WKT,'Longitude/latitude']);
      [-1,0].forEach(function (id) { db.run('INSERT INTO gpkg_spatial_ref_sys VALUES (?,?,?,?,?,?)', ['Undefined ' + (id === -1 ? 'Cartesian' : 'geographic'),id,'NONE',id,'undefined','Undefined coordinate reference system']); });
      var keys = Object.keys(feature.properties), used = { fid: true, geom: true };
      var fields = keys.map(function (key, i) { var field = key; while (used[field.toLowerCase()]) field = 'attribute_' + i + '_' + field; used[field.toLowerCase()] = true; return field; });
      function quote(s) { return '"' + s.replace(/"/g, '""') + '"'; }
      var types = keys.map(function (key) { var v = feature.properties[key]; return typeof v === 'number' ? (Number.isInteger(v) ? 'INTEGER' : 'REAL') : typeof v === 'boolean' ? 'BOOLEAN' : 'TEXT'; });
      db.run('CREATE TABLE features (fid INTEGER PRIMARY KEY AUTOINCREMENT, geom ' + type + fields.map(function (f, i) { return ',' + quote(f) + ' ' + types[i]; }).join('') + ')');
      db.run('INSERT INTO gpkg_contents (table_name,data_type,identifier,description,last_change,min_x,min_y,max_x,max_y,srs_id) VALUES (?,?,?,?,?,?,?,?,?,?)', ['features','features',name,'GTAmap web-map geometry; full-resolution data in country packages.',new Date().toISOString(),b[0],b[1],b[2],b[3],4326]);
      db.run('INSERT INTO gpkg_geometry_columns VALUES (?,?,?,?,?,?)', ['features','geom',type,4326,0,0]);
      var header = new Uint8Array(8); header.set([71,80,0,1]); new DataView(header.buffer).setInt32(4,4326,true);
      var values = keys.map(function (key) { var v = feature.properties[key]; return v === null || v === undefined ? null : typeof v === 'object' ? JSON.stringify(v) : typeof v === 'boolean' ? Number(v) : v; });
      db.run('INSERT INTO features (geom' + fields.map(function (f) { return ',' + quote(f); }).join('') + ') VALUES (' + [concat([header,wkb(feature.geometry)])].concat(values).map(function () { return '?'; }).join(',') + ')', [concat([header,wkb(feature.geometry)])].concat(values));
      return new Blob([db.export()], { type: 'application/geopackage+sqlite3' });
    } finally { db.close(); }
  }
  root.GTAMAP_FEATURE_EXPORT = {
    warmup: function () { sqlite().catch(function () { /* A click retries initialization. */ }); },
    create: async function (feature, format, name) {
      bounds(feature.geometry);
      if (format === 'geojson') return new Blob([JSON.stringify(collection(feature))], { type: 'application/geo+json;charset=utf-8' });
      if (format === 'svg') return svg(feature);
      if (format === 'shp') return shp(feature, name);
      if (format === 'gpkg') return gpkg(feature, name);
      throw new Error('Unknown export format');
    }
  };
})(window);
