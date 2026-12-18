/* ==========================================================================
   GTAmap — full-resolution selection preview / 原始精度细节预览

   Integration contract (owned by map.js):
     document event: gtamap:selectionchange
       detail = { level, year, unit_id, iso3, geometry_quality:'full',
                  geometry_source, feature, props, reason }
     document event: gtamap:selectionclear

   This module only runs when #map-shell is in the static/degraded state
   (data-map-state="degraded" or no usable map engine at all, i.e. the final
   SVG fallback). When the Canvas / equal-area engine is normal
   (data-map-state="normal", or a usable equal-area map engine), the selected
   feature is already drawn on the map and this card stays hidden, so the
   detail card never duplicates the map.

   The display copy is projected with the shared real EPSG:8857 Equal Earth
   implementation: GTAMAP_EQUAL_EARTH_GEOMETRY.projectGeometry (which calls
   the GTAMAP_EQUAL_EARTH WGS 84 formula) returns the metre-space display
   copy with the antimeridian seam, poles/ATA, holes and multipart preserved.
   Both axes use one proportional scale (equal fit). The original source
   geometry, coordinates, point count, metadata and quality are never edited;
   render point counts are reported separately from source point counts; this
   card does not present itself as a scale map or a measurement/editing tool.
   ========================================================================== */
(function (global) {
  'use strict';

  if (global.GTAMAP_RAW_SVG_DETAIL && global.GTAMAP_RAW_SVG_DETAIL.__rawSvgDetail) return;

  var DOC = global.document || null;
  var VERSION = '20261218-equal-earth-1';
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var PROJECTION = 'EPSG:8857';
  var VIEW_W = 640;
  var VIEW_H = 360;
  var PAD = 22;

  var TEXT = {
    en: {
      title: 'Full-resolution detail',
      full: 'Full resolution',
      source: 'Source',
      note: 'Equal Earth equal-area preview (EPSG:8857) — distances and angles are not preserved; not for measurement or editing.',
      close: 'Close full-resolution detail',
      region: 'Full-resolution geometry preview',
      svgLabel: 'Full-resolution Equal Earth outline of {name}',
      unnamed: 'Unnamed unit'
    },
    zh: {
      title: '原始精度细节',
      full: '原始精度',
      source: '来源',
      note: 'Equal Earth 等面积投影预览（EPSG:8857）——不保持距离与角度，不用于量测或编辑。',
      close: '关闭原始精度细节',
      region: '原始精度几何预览',
      svgLabel: '{name} 的原始精度 Equal Earth 轮廓',
      unnamed: '未命名单元'
    },
    ja: {
      title: '元の解像度の詳細',
      full: '元の解像度',
      source: 'ソース',
      note: 'Equal Earth 等積投影のプレビュー（EPSG:8857）— 距離と角度は保持されず、計測・編集には使えません。',
      close: '元の解像度の詳細を閉じる',
      region: '元の解像度のジオメトリプレビュー',
      svgLabel: '{name} の元の解像度の Equal Earth 輪郭',
      unnamed: '名称未設定の単位'
    },
    fr: {
      title: 'Détail en résolution d’origine',
      full: 'Résolution d’origine',
      source: 'Source',
      note: 'Aperçu équivalent en aire Equal Earth (EPSG:8857) — les distances et les angles ne sont pas conservés ; ni pour mesurer ni pour modifier.',
      close: 'Fermer le détail en résolution d’origine',
      region: 'Aperçu géométrique en résolution d’origine',
      svgLabel: 'Contour Equal Earth en résolution d’origine de {name}',
      unnamed: 'Unité sans nom'
    },
    ko: {
      title: '원본 해상도 상세',
      full: '원본 해상도',
      source: '출처',
      note: 'Equal Earth 등적 면적 투영 미리보기(EPSG:8857) — 거리와 각도는 유지되지 않으며 측정·편집용이 아닙니다.',
      close: '원본 해상도 상세 닫기',
      region: '원본 해상도 지오메트리 미리보기',
      svgLabel: '{name}의 원본 해상도 Equal Earth 윤곽',
      unnamed: '이름 없는 단위'
    },
    pt: {
      title: 'Detalhe em resolução original',
      full: 'Resolução original',
      source: 'Fonte',
      note: 'Prévia de área equivalente Equal Earth (EPSG:8857) — distâncias e ângulos não são preservados; não para medição ou edição.',
      close: 'Fechar detalhe em resolução original',
      region: 'Prévia geométrica em resolução original',
      svgLabel: 'Contorno Equal Earth em resolução original de {name}',
      unnamed: 'Unidade sem nome'
    },
    de: {
      title: 'Detail in Originalauflösung',
      full: 'Originalauflösung',
      source: 'Quelle',
      note: 'Equal-Earth-Flächentreue-Vorschau (EPSG:8857) — Abstände und Winkel bleiben nicht erhalten; nicht zum Messen oder Bearbeiten.',
      close: 'Detail in Originalauflösung schließen',
      region: 'Geometrievorschau in Originalauflösung',
      svgLabel: 'Equal-Earth-Umriss in Originalauflösung von {name}',
      unnamed: 'Unbenannte Einheit'
    },
    hi: {
      title: 'मूल-रिज़ॉल्यूशन विवरण',
      full: 'मूल-रिज़ॉल्यूशन',
      source: 'स्रोत',
      note: 'Equal Earth समान-क्षेत्रफल प्रक्षेपण पूर्वावलोकन (EPSG:8857) — दूरियाँ और कोण संरक्षित नहीं रहते; माप या संपादन के लिए नहीं।',
      close: 'मूल-रिज़ॉल्यूशन विवरण बंद करें',
      region: 'मूल-रिज़ॉल्यूशन ज्यामिति पूर्वावलोकन',
      svgLabel: '{name} की मूल-रिज़ॉल्यूशन Equal Earth रूपरेखा',
      unnamed: 'अनाम इकाई'
    },
    es: {
      title: 'Detalle en resolución original',
      full: 'Resolución original',
      source: 'Fuente',
      note: 'Vista previa de área equivalente Equal Earth (EPSG:8857): no se conservan distancias ni ángulos; no para medición ni edición.',
      close: 'Cerrar detalle en resolución original',
      region: 'Vista previa geométrica en resolución original',
      svgLabel: 'Contorno Equal Earth en resolución original de {name}',
      unnamed: 'Unidad sin nombre'
    }
  };

  var CSS = [
    '.gtamap-raw-detail{margin:.75rem 0 0;padding:0;background:var(--surface,#fff);color:var(--text,#16222e);border:1px solid var(--border-strong,#cbd5df);border-radius:var(--radius,12px);box-shadow:var(--shadow-md,0 8px 24px rgba(22,34,46,.12));overflow:hidden;box-sizing:border-box;font-family:inherit}',
    '.gtamap-raw-detail *,.gtamap-raw-detail *::before,.gtamap-raw-detail *::after{box-sizing:border-box}',
    '.gtamap-raw-detail[hidden],.gtamap-raw-detail [hidden]{display:none!important}',
    '.gtamap-raw-detail__head{display:flex;align-items:flex-start;justify-content:space-between;gap:.75rem;padding:.7rem .85rem .6rem;border-bottom:1px solid var(--border,#dbe3ea);background:var(--surface,#fff)}',
    '.gtamap-raw-detail__eyebrow{margin:0 0 .18rem;color:var(--text-faint,#687785);font-size:.68rem;font-weight:700;letter-spacing:.08em;line-height:1.3;text-transform:uppercase}',
    '.gtamap-raw-detail__heading{margin:0;font-size:1rem;line-height:1.35;font-weight:700;overflow-wrap:anywhere}',
    '.gtamap-raw-detail__name{overflow-wrap:anywhere}',
    '.gtamap-raw-detail__meta{margin-left:.45rem;color:var(--text-muted,#5b6b7a);font-size:.78rem;font-weight:500;white-space:nowrap}',
    '.gtamap-raw-detail__close{appearance:none;flex:none;width:36px;height:36px;display:inline-flex;align-items:center;justify-content:center;padding:0;border:1px solid var(--border-strong,#cbd5df);border-radius:8px;background:var(--surface,#fff);color:var(--text-muted,#5b6b7a);font:inherit;font-size:1.35rem;line-height:1;cursor:pointer}',
    '.gtamap-raw-detail__close:hover{color:var(--brand,#0b6b6b);border-color:var(--brand,#0b6b6b)}',
    '.gtamap-raw-detail__close:focus-visible,.gtamap-raw-detail a:focus-visible{outline:3px solid var(--brand,#0b6b6b);outline-offset:2px}',
    '.gtamap-raw-detail__body{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(180px,.85fr);gap:.85rem;align-items:start;padding:.75rem .85rem .85rem}',
    '.gtamap-raw-detail__map{margin:0;min-width:0;border:1px solid var(--border,#dbe3ea);border-radius:8px;background:var(--surface-2,#edf2f5);overflow:hidden}',
    '.gtamap-raw-detail__svg{display:block;width:100%;height:auto;aspect-ratio:16/9;max-height:310px;background:var(--surface-2,#edf2f5)}',
    '.gtamap-raw-detail__bg{fill:var(--surface-2,#edf2f5)}',
    '.gtamap-raw-detail__shape{fill:#0b6b6b;fill-opacity:.6;stroke:var(--surface,#fff);stroke-width:1.1;stroke-linejoin:round;vector-effect:non-scaling-stroke}',
    '.gtamap-raw-detail__side{min-width:0;display:flex;flex-direction:column;gap:.55rem}',
    '.gtamap-raw-detail__badge{display:inline-flex;align-items:center;width:fit-content;max-width:100%;padding:.2rem .45rem;border-radius:999px;background:var(--brand-soft,#e4f2f1);color:var(--brand,#0b6b6b);font-size:.72rem;font-weight:700;line-height:1.35}',
    '.gtamap-raw-detail__note{margin:0;color:var(--text-muted,#5b6b7a);font-size:.78rem;line-height:1.5}',
    '.gtamap-raw-detail__source{margin:0;display:flex;gap:.4rem;align-items:baseline;min-width:0;color:var(--text-faint,#687785);font-size:.72rem;line-height:1.45}',
    '.gtamap-raw-detail__source-label{flex:none;font-weight:700}',
    '.gtamap-raw-detail__source code{min-width:0;overflow-wrap:anywhere;color:var(--text-muted,#5b6b7a);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.7rem}',
    '@media (max-width:720px){.gtamap-raw-detail__body{grid-template-columns:1fr}.gtamap-raw-detail__svg{max-height:240px}.gtamap-raw-detail__side{gap:.4rem}}',
    '@media (prefers-reduced-motion:reduce){.gtamap-raw-detail *{scroll-behavior:auto!important;transition:none!important;animation:none!important}}'
  ].join('');

  var state = {
    root: null,
    els: null,
    pending: null,
    key: '',
    closedKey: null,
    lang: 'en',
    observer: null,
    listenersBound: false,
    i18nBound: false
  };

  function t(key) {
    var table = TEXT[state.lang] || TEXT.en;
    return table[key] || TEXT.en[key] || key;
  }

  function currentLang() {
    var code = '';
    try {
      if (global.GTAMAP_I18N && typeof global.GTAMAP_I18N.getLang === 'function') code = global.GTAMAP_I18N.getLang();
    } catch (e) { /* ignore */ }
    if (!code && DOC && DOC.documentElement) code = DOC.documentElement.lang || '';
    code = String(code || 'en').toLowerCase().split('-')[0];
    return TEXT[code] ? code : 'en';
  }

  function isFiniteNumber(v) {
    return typeof v === 'number' && isFinite(v);
  }

  function toLonLat(pt) {
    if (!pt || typeof pt.length !== 'number' || pt.length < 2) return null;
    var lon = Number(pt[0]);
    var lat = Number(pt[1]);
    if (!isFinite(lon) || !isFinite(lat)) return null;
    return [lon, lat];
  }

  /* ======================================================================
     Geometry: real EPSG:8857 Equal Earth display copy
     ====================================================================== */

  function collectRawPolygons(geom) {
    var out = [];
    function walk(g) {
      if (!g) return;
      if (g.type === 'Polygon') {
        if (Array.isArray(g.coordinates) && g.coordinates.length) out.push(g.coordinates);
      } else if (g.type === 'MultiPolygon') {
        var polys = g.coordinates || [];
        for (var i = 0; i < polys.length; i++) out.push(polys[i]);
      } else if (g.type === 'GeometryCollection') {
        var list = g.geometries || [];
        for (var j = 0; j < list.length; j++) walk(list[j]);
      }
    }
    walk(geom);
    return out;
  }

  /** Count original WGS84 source vertices/rings/parts (distinct from densified render points). */
  function sourceGeometryCounts(geom) {
    var raw = collectRawPolygons(geom);
    var polygonCount = 0, ringCount = 0, pointCount = 0;
    for (var i = 0; i < raw.length; i++) {
      var poly = raw[i];
      if (!Array.isArray(poly) || !poly.length) continue;
      polygonCount++;
      for (var r = 0; r < poly.length; r++) {
        var ring = poly[r];
        if (!Array.isArray(ring)) continue;
        ringCount++;
        for (var j = 0; j < ring.length; j++) {
          if (toLonLat(ring[j])) pointCount++;
        }
      }
    }
    return { polygonCount: polygonCount, ringCount: ringCount, pointCount: pointCount };
  }

  /**
   * Display copy: GTAMAP_EQUAL_EARTH_GEOMETRY.projectGeometry(geom) (which
   * calls the WGS 84 Equal Earth formula) returns a metric EPSG:8857
   * Polygon / MultiPolygon / GeometryCollection GeoJSON. Rings stay grouped per
   * polygon (outer + holes); the source object is never modified.
   */
  function projectMetricDisplayCopy(geom) {
    var helper = global.GTAMAP_EQUAL_EARTH_GEOMETRY;
    if (!helper || typeof helper.projectGeometry !== 'function') return null;
    var projected;
    try { projected = helper.projectGeometry(geom); } catch (e) { return null; }
    if (!projected) return null;

    var raw = collectRawPolygons(projected);
    var polygons = [];
    for (var i = 0; i < raw.length; i++) {
      var poly = raw[i];
      if (!Array.isArray(poly) || !poly.length) continue;
      var rings = [];
      for (var r = 0; r < poly.length; r++) {
        var ring = poly[r];
        if (!Array.isArray(ring) || ring.length < 3) continue;
        var pts = [];
        for (var j = 0; j < ring.length; j++) {
          var p = ring[j];
          if (!Array.isArray(p) || p.length < 2) continue;
          var x = Number(p[0]);
          var y = Number(p[1]);
          if (!isFinite(x) || !isFinite(y)) continue;
          pts.push([x, y]);
        }
        if (pts.length >= 3) rings.push(pts);
      }
      if (rings.length) polygons.push(rings);
    }
    return polygons.length ? { polygons: polygons, source: 'equal-earth-geometry' } : null;
  }

  function round2(v) {
    return Math.round(v * 100) / 100;
  }

  /**
   * Project Polygon/MultiPolygon to a locally fitted SVG viewBox.
   * Display coordinates come from the real EPSG:8857 Equal Earth metre copy;
   * one scale is used for both axes (proportional fit). Rings stay grouped per
   * polygon and are rendered with fill-rule="evenodd" so holes stay holes.
   */
  function projectGeometry(geom) {
    var sourceCounts = sourceGeometryCounts(geom);
    var empty = {
      ok: false, paths: [], polygonCount: 0, ringCount: 0, pointCount: 0,
      sourcePolygonCount: sourceCounts.polygonCount,
      sourceRingCount: sourceCounts.ringCount,
      sourcePointCount: sourceCounts.pointCount,
      renderPointCount: 0,
      projection: PROJECTION, units: 'metre', source: null
    };
    var display = projectMetricDisplayCopy(geom);
    if (!display || !display.polygons || !display.polygons.length) return empty;

    var polys = display.polygons;
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    var ringCount = 0;
    var pointCount = 0; // render (densified/clipped) points actually drawn
    for (var i = 0; i < polys.length; i++) {
      for (var j = 0; j < polys[i].length; j++) {
        var pts = polys[i][j];
        if (!pts || pts.length < 3) continue;
        ringCount++;
        for (var k = 0; k < pts.length; k++) {
          var x = pts[k][0];
          var y = pts[k][1];
          if (!isFiniteNumber(x) || !isFiniteNumber(y)) continue;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          pointCount++;
        }
      }
    }
    if (!isFinite(minX) || !isFinite(maxX) || !isFinite(minY) || !isFinite(maxY) || !pointCount) {
      return empty;
    }

    var spanX = maxX - minX;
    var spanY = maxY - minY;
    var availW = VIEW_W - PAD * 2;
    var availH = VIEW_H - PAD * 2;
    var scaleX = spanX > 0 ? availW / spanX : Infinity;
    var scaleY = spanY > 0 ? availH / spanY : Infinity;
    var scale = Math.min(scaleX, scaleY);
    if (!isFinite(scale) || scale <= 0) scale = 1;

    // Equal fit: same scale on X and Y, centred in the viewBox.
    var left = (VIEW_W - spanX * scale) / 2;
    var top = (VIEW_H - spanY * scale) / 2;

    function fitPoint(pt) {
      return [
        round2(left + (pt[0] - minX) * scale),
        round2(top + (maxY - pt[1]) * scale)
      ];
    }

    var paths = [];
    for (var p = 0; p < polys.length; p++) {
      var segments = [];
      for (var r = 0; r < polys[p].length; r++) {
        var rg = polys[p][r];
        if (!rg || rg.length < 3) continue;
        var cmds = [];
        var lastX = null, lastY = null;
        for (var q = 0; q < rg.length; q++) {
          var xy = fitPoint(rg[q]);
          if (lastX !== null && Math.abs(xy[0] - lastX) < 0.005 && Math.abs(xy[1] - lastY) < 0.005) continue;
          cmds.push((cmds.length === 0 ? 'M' : 'L') + xy[0] + ' ' + xy[1]);
          lastX = xy[0];
          lastY = xy[1];
        }
        if (cmds.length >= 2) segments.push(cmds.join(' ') + ' Z');
      }
      if (segments.length) paths.push(segments.join(' '));
    }
    if (!paths.length) return empty;
    return {
      ok: true,
      projection: PROJECTION,
      crs: PROJECTION,
      units: 'metre',
      viewBox: '0 0 ' + VIEW_W + ' ' + VIEW_H,
      width: VIEW_W,
      height: VIEW_H,
      paths: paths,
      bounds: [minX, minY, maxX, maxY],
      polygonCount: polys.length,
      ringCount: ringCount,
      /* pointCount/renderPointCount: densified display vertices; sourcePointCount: untouched WGS84 input vertices. */
      pointCount: pointCount,
      renderPointCount: pointCount,
      sourcePolygonCount: sourceCounts.polygonCount,
      sourceRingCount: sourceCounts.ringCount,
      sourcePointCount: sourceCounts.pointCount,
      source: display.source
    };
  }

  function selectionQuality(detail) {
    if (!detail) return '';
    return String(detail.geometry_quality || detail.quality || '').toLowerCase();
  }

  function selectionFeature(detail) {
    if (!detail) return null;
    var f = detail.feature || null;
    if (!f || !f.geometry) return null;
    if (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon' && f.geometry.type !== 'GeometryCollection') return null;
    return f;
  }

  function selectionProps(detail, feature) {
    return (detail && detail.props) || (feature && feature.properties) || {};
  }

  function selectionKey(detail, feature) {
    var props = selectionProps(detail, feature);
    var level = String((detail && detail.level) || '').toLowerCase();
    var year = String((detail && detail.year) != null ? detail.year : (props.snapshot_year != null ? props.snapshot_year : ''));
    var uid = String((detail && detail.unit_id) || props.unit_id || '').trim();
    var iso = String((detail && detail.iso3) || props.iso3 || '').trim().toUpperCase();
    var name = String(props.name || '').trim();
    return [level, year, uid || (iso + '|' + name)].join('|');
  }

  function sourceText(detail, feature) {
    var props = selectionProps(detail, feature);
    var raw = (detail && (detail.geometry_source || detail.source)) || props.geometry_source || '';
    raw = String(raw || '').trim();
    if (!raw) return '';
    var short = raw;
    try { short = decodeURIComponent(raw); } catch (e) { /* keep raw */ }
    var parts = short.split(/[\\/]/);
    short = parts[parts.length - 1] || short;
    if (short.length > 72) short = short.slice(0, 69) + '…';
    return short;
  }

  /** A real equal-area Canvas map engine (OpenLayers EPSG:8857, etc.) is usable. */
  function hasUsableEqualAreaEngine() {
    var candidates = [
      global.GTAMAP_EQUAL_EARTH_ENGINE,
      global.GTAMAP_MAP_ENGINE,
      global.GTAMAP_MAP
    ];
    for (var i = 0; i < candidates.length; i++) {
      var engine = candidates[i];
      if (!engine || (typeof engine !== 'object' && typeof engine !== 'function')) continue;
      /* GTAMAP_EQUAL_EARTH_MAP is the adapter factory module, not a map instance. */
      if (typeof engine.create === 'function' && typeof engine.getView !== 'function' &&
          typeof engine.getLayers !== 'function' && engine.ready !== true && engine.kind !== 'equal-earth') {
        continue;
      }
      if (engine.ready === false) continue;
      if (typeof engine.isReady === 'function') {
        try { if (!engine.isReady()) continue; } catch (e) { /* ignore */ }
      }
      if (typeof engine.getView === 'function' && typeof engine.getLayers === 'function') return true; // OpenLayers Map
      if (engine.projection === PROJECTION || engine.crs === PROJECTION ||
          engine.kind === 'equal-earth' || engine.engine === 'equal-earth') return true;
    }
    return false;
  }

  /**
   * Only the genuine final SVG fallback shows the detail card:
   *  - data-map-state="degraded"    -> yes
   *  - data-map-state="normal"      -> no (Canvas / equal-area map already draws it)
   *  - usable equal-area engine     -> no (do not double-pop the card)
   *  - initializing                 -> no (wait for map.js; observer re-syncs)
   *  - legacy no-map state          -> old no-WebGL/MapLibre fallback preserved
   */
  function isDegraded() {
    if (!DOC) return false;
    var shell = DOC.getElementById('map-shell');
    if (!shell) return false;
    var mapState = String(shell.getAttribute('data-map-state') || '').toLowerCase();
    if (mapState === 'degraded') return true;
    if (mapState === 'normal') return false;
    if (shell.classList && shell.classList.contains('has-map')) return false;
    if (hasUsableEqualAreaEngine()) return false;
    if (mapState === 'initializing') return false;
    return !!(global.__MAPLIBRE_LOAD_FAILED__ || typeof global.maplibregl === 'undefined');
  }

  function injectStyle() {
    if (!DOC || DOC.getElementById('gtamap-raw-detail-style')) return;
    var style = DOC.createElement('style');
    style.id = 'gtamap-raw-detail-style';
    style.textContent = CSS;
    (DOC.head || DOC.documentElement).appendChild(style);
  }

  function buildUI() {
    if (!DOC) return null;
    var shell = DOC.getElementById('map-shell');
    if (!shell || !shell.parentNode) return null;
    if (state.root) return state.root;
    injectStyle();

    var section = DOC.createElement('section');
    section.id = 'gtamap-raw-detail';
    section.className = 'gtamap-raw-detail';
    section.hidden = true;
    section.setAttribute('role', 'region');
    section.setAttribute('data-projection', PROJECTION);

    var head = DOC.createElement('div');
    head.className = 'gtamap-raw-detail__head';
    var headText = DOC.createElement('div');
    var eyebrow = DOC.createElement('p');
    eyebrow.className = 'gtamap-raw-detail__eyebrow';
    eyebrow.textContent = t('title');
    var heading = DOC.createElement('h2');
    heading.className = 'gtamap-raw-detail__heading';
    var nameEl = DOC.createElement('span');
    nameEl.className = 'gtamap-raw-detail__name';
    var metaEl = DOC.createElement('span');
    metaEl.className = 'gtamap-raw-detail__meta';
    heading.appendChild(nameEl);
    heading.appendChild(metaEl);
    headText.appendChild(eyebrow);
    headText.appendChild(heading);

    var close = DOC.createElement('button');
    close.type = 'button';
    close.className = 'gtamap-raw-detail__close';
    close.textContent = '×';
    close.setAttribute('aria-label', t('close'));
    close.title = t('close');
    head.appendChild(headText);
    head.appendChild(close);

    var body = DOC.createElement('div');
    body.className = 'gtamap-raw-detail__body';
    var mapWrap = DOC.createElement('figure');
    mapWrap.className = 'gtamap-raw-detail__map';
    var svg = DOC.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'gtamap-raw-detail__svg');
    svg.setAttribute('viewBox', '0 0 ' + VIEW_W + ' ' + VIEW_H);
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    svg.setAttribute('role', 'img');
    svg.setAttribute('focusable', 'false');
    svg.setAttribute('data-projection', PROJECTION);
    mapWrap.appendChild(svg);

    var side = DOC.createElement('div');
    side.className = 'gtamap-raw-detail__side';
    var badge = DOC.createElement('span');
    badge.className = 'gtamap-raw-detail__badge';
    badge.textContent = t('full');
    var note = DOC.createElement('p');
    note.className = 'gtamap-raw-detail__note';
    note.textContent = t('note');
    var sourceRow = DOC.createElement('p');
    sourceRow.className = 'gtamap-raw-detail__source';
    var sourceLabel = DOC.createElement('span');
    sourceLabel.className = 'gtamap-raw-detail__source-label';
    sourceLabel.textContent = t('source');
    var sourceCode = DOC.createElement('code');
    sourceRow.appendChild(sourceLabel);
    sourceRow.appendChild(sourceCode);
    side.appendChild(badge);
    side.appendChild(note);
    side.appendChild(sourceRow);

    body.appendChild(mapWrap);
    body.appendChild(side);
    section.appendChild(head);
    section.appendChild(body);
    shell.parentNode.insertBefore(section, shell.nextSibling);

    state.root = section;
    state.els = {
      eyebrow: eyebrow,
      name: nameEl,
      meta: metaEl,
      close: close,
      svg: svg,
      badge: badge,
      note: note,
      sourceRow: sourceRow,
      sourceLabel: sourceLabel,
      sourceCode: sourceCode
    };
    close.addEventListener('click', function () {
      state.closedKey = state.key || (state.pending ? selectionKey(state.pending, selectionFeature(state.pending)) : null);
      hide();
    });
    return section;
  }

  function applyLanguage() {
    if (!state.els) return;
    var e = state.els;
    e.eyebrow.textContent = t('title');
    e.badge.textContent = t('full');
    e.note.textContent = t('note');
    e.sourceLabel.textContent = t('source');
    e.close.setAttribute('aria-label', t('close'));
    e.close.title = t('close');
    if (state.root) state.root.setAttribute('aria-label', t('region'));
    if (state.pending) {
      var f = selectionFeature(state.pending);
      var name = currentName(state.pending, f);
      if (e.svg) e.svg.setAttribute('aria-label', t('svgLabel').replace('{name}', name));
    }
  }

  function currentName(detail, feature) {
    var props = selectionProps(detail, feature);
    return String(
      props.name ||
      (detail && (detail.name || detail.iso3 || detail.unit_id)) ||
      (props.iso3 || props.unit_id) ||
      t('unnamed')
    );
  }

  function clearSvg() {
    if (!state.els || !state.els.svg) return;
    var svg = state.els.svg;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
  }

  function renderSvg(projected, label) {
    var svg = state.els.svg;
    clearSvg();
    svg.setAttribute('data-projection', (projected && projected.projection) || PROJECTION);
    svg.setAttribute('data-projection-source', (projected && projected.source) || '');
    var bg = DOC.createElementNS(SVG_NS, 'rect');
    bg.setAttribute('class', 'gtamap-raw-detail__bg');
    bg.setAttribute('x', '0');
    bg.setAttribute('y', '0');
    bg.setAttribute('width', String(VIEW_W));
    bg.setAttribute('height', String(VIEW_H));
    svg.appendChild(bg);
    for (var i = 0; i < projected.paths.length; i++) {
      var path = DOC.createElementNS(SVG_NS, 'path');
      path.setAttribute('class', 'gtamap-raw-detail__shape');
      path.setAttribute('d', projected.paths[i]);
      path.setAttribute('fill-rule', 'evenodd');
      path.setAttribute('clip-rule', 'evenodd');
      path.setAttribute('data-part', String(i + 1));
      svg.appendChild(path);
    }
    svg.setAttribute('aria-label', label);
  }

  function showPending() {
    if (!state.pending || !state.els) return;
    if (!isDegraded()) { hide(); return; }
    var detail = state.pending;
    var feature = selectionFeature(detail);
    if (!feature || selectionQuality(detail) !== 'full') { hide(); return; }
    var projected = projectGeometry(feature.geometry);
    if (!projected || !projected.ok) { hide(); return; }

    var props = selectionProps(detail, feature);
    var name = currentName(detail, feature);
    var level = String(detail.level || '').trim().toUpperCase();
    var year = detail.year != null ? detail.year : props.snapshot_year;
    var meta = [level, year != null ? String(year) : ''].filter(Boolean).join(' · ');
    var source = sourceText(detail, feature);

    state.key = selectionKey(detail, feature);
    state.els.eyebrow.textContent = t('title');
    state.els.name.textContent = name;
    state.els.meta.textContent = meta;
    state.els.badge.textContent = t('full');
    state.els.note.textContent = t('note');
    state.els.sourceLabel.textContent = t('source');
    state.els.sourceRow.hidden = !source;
    if (source) {
      state.els.sourceCode.textContent = source;
      state.els.sourceCode.title = String((detail && detail.geometry_source) || props.geometry_source || source);
    }
    if (state.root) {
      state.root.setAttribute('aria-label', t('region'));
      state.root.setAttribute('data-projection', PROJECTION);
    }
    renderSvg(projected, t('svgLabel').replace('{name}', name));
    state.root.hidden = false;
  }

  function hide() {
    if (state.root) state.root.hidden = true;
  }

  function dropPending() {
    state.pending = null;
    state.key = '';
    clearSvg();
    hide();
  }

  function onSelectionChange(ev) {
    var detail = ev && ev.detail;
    if (!detail || detail.selection === null || detail.reason === 'clear') {
      state.closedKey = null;
      dropPending();
      return;
    }
    if (selectionQuality(detail) !== 'full') {
      state.closedKey = null;
      dropPending();
      return;
    }
    if (!selectionFeature(detail)) {
      state.closedKey = null;
      dropPending();
      return;
    }
    state.pending = detail;
    state.key = selectionKey(detail, selectionFeature(detail));
    if (state.closedKey && state.closedKey === state.key) {
      hide();
      return;
    }
    if (isDegraded()) showPending();
    else hide();
  }

  function onSelectionClear() {
    state.closedKey = null;
    dropPending();
  }

  function syncMapState() {
    if (!state.pending) { hide(); return; }
    if (!isDegraded()) { hide(); return; }
    var key = selectionKey(state.pending, selectionFeature(state.pending));
    if (state.closedKey && state.closedKey === key) { hide(); return; }
    showPending();
  }

  function bindEvents() {
    if (!DOC || state.listenersBound) return;
    state.listenersBound = true;
    DOC.addEventListener('gtamap:selectionchange', onSelectionChange);
    DOC.addEventListener('gtamap:selectionclear', onSelectionClear);
    DOC.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape' || !state.root || state.root.hidden) return;
      state.closedKey = state.key || null;
      hide();
    });
  }

  function bindMapObserver() {
    if (!DOC || !global.MutationObserver || state.observer) return;
    var shell = DOC.getElementById('map-shell');
    if (!shell) return;
    state.observer = new MutationObserver(function () { syncMapState(); });
    state.observer.observe(shell, { attributes: true, attributeFilter: ['data-map-state', 'class'] });
  }

  function bindI18n() {
    if (state.i18nBound) return;
    state.i18nBound = true;
    if (global.GTAMAP_I18N && typeof global.GTAMAP_I18N.onLangChange === 'function') {
      global.GTAMAP_I18N.onLangChange(function () {
        state.lang = currentLang();
        applyLanguage();
        if (state.root && !state.root.hidden) showPending();
      });
    }
  }

  function readCurrentSelection() {
    try {
      if (global.GTAMAP_MAP_SELECTION && typeof global.GTAMAP_MAP_SELECTION.getSelection === 'function') {
        var sel = global.GTAMAP_MAP_SELECTION.getSelection();
        if (sel) onSelectionChange({ detail: sel });
      }
    } catch (e) { /* optional integration */ }
  }

  function init() {
    if (!DOC) return;
    state.lang = currentLang();
    if (!buildUI()) return;
    bindEvents();
    bindMapObserver();
    bindI18n();
    applyLanguage();
    readCurrentSelection();
    syncMapState();
  }

  var api = {
    version: VERSION,
    __rawSvgDetail: true,
    projection: PROJECTION,
    projectGeometry: projectGeometry,
    selectionQuality: selectionQuality,
    selectionFeature: selectionFeature,
    selectionKey: selectionKey,
    isDegraded: isDegraded,
    hasUsableEqualAreaEngine: hasUsableEqualAreaEngine,
    init: init,
    clear: function () { state.closedKey = null; dropPending(); }
  };
  global.GTAMAP_RAW_SVG_DETAIL = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  if (!DOC) return;
  if (DOC.readyState === 'loading') DOC.addEventListener('DOMContentLoaded', init);
  else init();
})(typeof window !== 'undefined' ? window : globalThis);
