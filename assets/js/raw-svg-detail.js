/* ==========================================================================
   GTAmap — no-WebGL full-resolution selection preview / 无 WebGL 原始精度细节预览

   Integration contract (owned by map.js):
     document event: gtamap:selectionchange
       detail = { level, year, unit_id, iso3, geometry_quality:'full',
                  geometry_source, feature, props, reason }
     document event: gtamap:selectionclear

   This module only runs when #map-shell is in the static/degraded state
   (data-map-state="degraded" or no usable MapLibre/WebGL map). It renders the
   selected full-resolution Polygon/MultiPolygon in its own inline, closable
   card inserted after #map-shell, so it never overlays the current basemap or
   another projection. It does not edit geometry and does not present itself
   as a scale map or measurement tool.
   ========================================================================== */
(function (global) {
  'use strict';

  if (global.GTAMAP_RAW_SVG_DETAIL && global.GTAMAP_RAW_SVG_DETAIL.__rawSvgDetail) return;

  var DOC = global.document || null;
  var VERSION = '20261217-raw-svg-1';
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var VIEW_W = 640;
  var VIEW_H = 360;
  var PAD = 22;

  var TEXT = {
    en: {
      title: 'Full-resolution detail',
      full: 'Full resolution',
      source: 'Source',
      note: 'Shape preview only — not to scale, not for measurement or editing.',
      close: 'Close full-resolution detail',
      region: 'Full-resolution geometry preview',
      svgLabel: 'Full-resolution outline of {name}',
      unnamed: 'Unnamed unit'
    },
    zh: {
      title: '原始精度细节',
      full: '原始精度',
      source: '来源',
      note: '仅作形状预览，不按比例、不用于量测或编辑。',
      close: '关闭原始精度细节',
      region: '原始精度几何预览',
      svgLabel: '{name} 的原始精度轮廓',
      unnamed: '未命名单元'
    },
    ja: {
      title: '元の解像度の詳細',
      full: '元の解像度',
      source: 'ソース',
      note: '形状プレビューのみ。縮尺どおりではなく、計測・編集には使えません。',
      close: '元の解像度の詳細を閉じる',
      region: '元の解像度のジオメトリプレビュー',
      svgLabel: '{name} の元の解像度の輪郭',
      unnamed: '名称未設定の単位'
    },
    fr: {
      title: 'Détail en résolution d’origine',
      full: 'Résolution d’origine',
      source: 'Source',
      note: 'Aperçu de forme uniquement — pas à l’échelle, ni pour mesurer ni pour modifier.',
      close: 'Fermer le détail en résolution d’origine',
      region: 'Aperçu géométrique en résolution d’origine',
      svgLabel: 'Contour en résolution d’origine de {name}',
      unnamed: 'Unité sans nom'
    },
    ko: {
      title: '원본 해상도 상세',
      full: '원본 해상도',
      source: '출처',
      note: '형태 미리보기 전용 — 축척이 아니며 측정·편집용이 아닙니다.',
      close: '원본 해상도 상세 닫기',
      region: '원본 해상도 지오메트리 미리보기',
      svgLabel: '{name}의 원본 해상도 윤곽',
      unnamed: '이름 없는 단위'
    },
    pt: {
      title: 'Detalhe em resolução original',
      full: 'Resolução original',
      source: 'Fonte',
      note: 'Apenas prévia de forma — sem escala, não para medição ou edição.',
      close: 'Fechar detalhe em resolução original',
      region: 'Prévia geométrica em resolução original',
      svgLabel: 'Contorno em resolução original de {name}',
      unnamed: 'Unidade sem nome'
    },
    de: {
      title: 'Detail in Originalauflösung',
      full: 'Originalauflösung',
      source: 'Quelle',
      note: 'Nur Formvorschau — nicht maßstabsgetreu, nicht zum Messen oder Bearbeiten.',
      close: 'Detail in Originalauflösung schließen',
      region: 'Geometrievorschau in Originalauflösung',
      svgLabel: 'Umriss in Originalauflösung von {name}',
      unnamed: 'Unbenannte Einheit'
    },
    hi: {
      title: 'मूल-रिज़ॉल्यूशन विवरण',
      full: 'मूल-रिज़ॉल्यूशन',
      source: 'स्रोत',
      note: 'केवल आकृति पूर्वावलोकन — पैमाने पर नहीं, माप या संपादन के लिए नहीं।',
      close: 'मूल-रिज़ॉल्यूशन विवरण बंद करें',
      region: 'मूल-रिज़ॉल्यूशन ज्यामिति पूर्वावलोकन',
      svgLabel: '{name} की मूल-रिज़ॉल्यूशन रूपरेखा',
      unnamed: 'अनाम इकाई'
    },
    es: {
      title: 'Detalle en resolución original',
      full: 'Resolución original',
      source: 'Fuente',
      note: 'Solo vista previa de forma; sin escala, no para medición ni edición.',
      close: 'Cerrar detalle en resolución original',
      region: 'Vista previa geométrica en resolución original',
      svgLabel: 'Contorno en resolución original de {name}',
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

  /** Unwrap one ring so consecutive vertices never jump across the antimeridian. */
  function unwrapRing(ring) {
    if (!ring || typeof ring.length !== 'number') return [];
    var out = [];
    var prevLon = null;
    for (var i = 0; i < ring.length; i++) {
      var p = toLonLat(ring[i]);
      if (!p) continue;
      var lon = p[0];
      if (prevLon !== null) {
        var delta = lon - prevLon;
        while (delta > 180) { lon -= 360; delta -= 360; }
        while (delta < -180) { lon += 360; delta += 360; }
      }
      out.push([lon, p[1]]);
      prevLon = lon;
    }
    if (out.length > 3) {
      var first = out[0];
      var last = out[out.length - 1];
      if (Math.abs(first[0] - last[0]) < 1e-9 && Math.abs(first[1] - last[1]) < 1e-9) out.pop();
    }
    return out;
  }

  function meanLon(points) {
    if (!points || !points.length) return 0;
    var sum = 0;
    for (var i = 0; i < points.length; i++) sum += points[i][0];
    return sum / points.length;
  }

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

  function normalizePolygons(geom) {
    var raw = collectRawPolygons(geom);
    var polys = [];
    for (var i = 0; i < raw.length; i++) {
      var poly = raw[i];
      if (!Array.isArray(poly) || !poly.length) continue;
      var outer = unwrapRing(poly[0]);
      if (outer.length < 3) continue;
      var rings = [outer];
      for (var r = 1; r < poly.length; r++) {
        var hole = unwrapRing(poly[r]);
        if (hole.length >= 3) rings.push(hole);
      }
      polys.push(rings);
    }
    return polys;
  }

  function round2(v) {
    return Math.round(v * 100) / 100;
  }

  /**
   * Project Polygon/MultiPolygon into a local, aspect-preserving viewBox.
   * Longitudes are unwrapped per ring and shifted around the largest part so
   * dateline-crossing units stay contiguous. Holes are kept as separate rings
   * inside the same path and rendered with fill-rule="evenodd".
   */
  function projectGeometry(geom) {
    var polys = normalizePolygons(geom);
    if (!polys.length) return { ok: false, paths: [], polygonCount: 0, ringCount: 0, pointCount: 0 };

    // Use the largest outer ring as the longitude reference; this avoids
    // dragging a mainland around the globe because of a tiny outlier island.
    var refLon = meanLon(polys[0][0]);
    var maxPts = polys[0][0].length;
    for (var pi = 0; pi < polys.length; pi++) {
      if (polys[pi][0].length > maxPts) {
        maxPts = polys[pi][0].length;
        refLon = meanLon(polys[pi][0]);
      }
    }

    var shifted = [];
    var minLat = Infinity, maxLat = -Infinity;
    var ringCount = 0;
    var pointCount = 0;
    for (var a = 0; a < polys.length; a++) {
      var shiftedRings = [];
      for (var b = 0; b < polys[a].length; b++) {
        var ring = polys[a][b];
        var shift = Math.round((refLon - meanLon(ring)) / 360) * 360;
        var outRing = [];
        for (var c = 0; c < ring.length; c++) {
          var lon = ring[c][0] + shift;
          var lat = ring[c][1];
          outRing.push([lon, lat]);
          if (lat < minLat) minLat = lat;
          if (lat > maxLat) maxLat = lat;
          pointCount++;
        }
        shiftedRings.push(outRing);
        ringCount++;
      }
      shifted.push(shiftedRings);
    }
    if (!shifted.length || !isFinite(minLat) || !isFinite(maxLat)) {
      return { ok: false, paths: [], polygonCount: 0, ringCount: 0, pointCount: 0 };
    }

    var midLat = (minLat + maxLat) / 2;
    var lonScale = Math.cos(midLat * Math.PI / 180);
    if (!(lonScale > 0.15)) lonScale = 0.15; // keep polar shapes horizontal rather than collapsing
    if (lonScale > 1) lonScale = 1;

    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (var i = 0; i < shifted.length; i++) {
      for (var j = 0; j < shifted[i].length; j++) {
        var pts = shifted[i][j];
        for (var k = 0; k < pts.length; k++) {
          var x = pts[k][0] * lonScale;
          var y = -pts[k][1];
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (!isFinite(minX) || !isFinite(maxX) || !isFinite(minY) || !isFinite(maxY)) {
      return { ok: false, paths: [], polygonCount: 0, ringCount: 0, pointCount: 0 };
    }

    var spanX = maxX - minX;
    var spanY = maxY - minY;
    var availW = VIEW_W - PAD * 2;
    var availH = VIEW_H - PAD * 2;
    var scale = Math.min(
      spanX > 0 ? availW / spanX : Infinity,
      spanY > 0 ? availH / spanY : Infinity
    );
    if (!isFinite(scale) || scale <= 0) scale = 1;
    var left = (VIEW_W - spanX * scale) / 2;
    var top = (VIEW_H - spanY * scale) / 2;

    function projectPoint(pt) {
      return [
        round2(left + (pt[0] * lonScale - minX) * scale),
        round2(top + (-pt[1] - minY) * scale)
      ];
    }

    var paths = [];
    for (var p = 0; p < shifted.length; p++) {
      var segments = [];
      for (var r = 0; r < shifted[p].length; r++) {
        var rg = shifted[p][r];
        var cmds = [];
        var lastX = null, lastY = null;
        for (var q = 0; q < rg.length; q++) {
          var xy = projectPoint(rg[q]);
          if (lastX !== null && Math.abs(xy[0] - lastX) < 0.005 && Math.abs(xy[1] - lastY) < 0.005) continue;
          cmds.push((cmds.length === 0 ? 'M' : 'L') + xy[0] + ' ' + xy[1]);
          lastX = xy[0];
          lastY = xy[1];
        }
        if (cmds.length >= 2) segments.push(cmds.join(' ') + ' Z');
      }
      if (segments.length) paths.push(segments.join(' '));
    }
    if (!paths.length) return { ok: false, paths: [], polygonCount: 0, ringCount: 0, pointCount: 0 };
    return {
      ok: true,
      viewBox: '0 0 ' + VIEW_W + ' ' + VIEW_H,
      width: VIEW_W,
      height: VIEW_H,
      paths: paths,
      polygonCount: shifted.length,
      ringCount: ringCount,
      pointCount: pointCount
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

  function isDegraded() {
    if (!DOC) return false;
    var shell = DOC.getElementById('map-shell');
    if (!shell) return false;
    var mapState = shell.getAttribute('data-map-state');
    if (mapState === 'degraded') return true;
    if (shell.classList && shell.classList.contains('has-map')) return false;
    if (mapState === 'normal') return false;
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
    if (state.root) state.root.setAttribute('aria-label', t('region'));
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
    projectGeometry: projectGeometry,
    selectionQuality: selectionQuality,
    selectionFeature: selectionFeature,
    selectionKey: selectionKey,
    isDegraded: isDegraded,
    init: init,
    clear: function () { state.closedKey = null; dropPending(); }
  };
  global.GTAMAP_RAW_SVG_DETAIL = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  if (!DOC) return;
  if (DOC.readyState === 'loading') DOC.addEventListener('DOMContentLoaded', init);
  else init();
})(typeof window !== 'undefined' ? window : globalThis);
