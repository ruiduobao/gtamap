/* ==========================================================================
   GTAmap — 共享在线底图模块 / Shared basemap module
   --------------------------------------------------------------------------
   Copyright GTAmap Project. Original code licensed under CC BY 4.0
   (see LICENSE at the repository root; third-party components excluded).
   无构建依赖、无第三方运行时、无 API key。公开入口：window.GTamapBasemaps。
   地图页（MapLibre）与社区编辑页（SVG/bridge）共用同一套底图清单、切换控件、
   键盘交互、记忆、主题、署名与失败降级。

   Contract (v1.0.0):
     GTamapBasemaps.catalog                      frozen descriptors
     GTamapBasemaps.get(id)                      frozen descriptor | null
     GTamapBasemaps.resolve(id, theme)           fresh public descriptor | null
     GTamapBasemaps.attribution(id, lang)        { text, html, links } | null
     GTamapBasemaps.createController(opts)       Controller

   Descriptor fields used by hosts (see bridge onChange):
     id, group, theme, tiles, tileSize, minzoom, maxzoom,
     attribution, attributionHtml, links, label, note, fallbackId, requiresKey

   Maplibre mode only adds/removes its own `gtamap-basemap-*` raster sources and
   layers (inserted below the first `gta-*` administrative layer). It never calls
   map.setStyle(), never changes the camera, and never touches `gta-*` layers.
   Bridge mode only owns the control UI, state, storage, attribution and status;
   the host renders `desc.tiles` (empty when nothing should be drawn) and keeps
   its own editing, selection and camera logic untouched.
   ========================================================================== */
(function (global) {
  'use strict';

  var VERSION = '1.0.0';
  var DEFAULT_ID = 'light';
  var DEFAULT_STORAGE_KEY = 'gtamap-basemap-v1';
  var LOAD_TIMEOUT_MS = 12000;

  var ESRI_ROOT = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
  var ESRI_TERMS = 'https://www.esri.com/en-us/legal/terms/full-master-agreement';
  var OSM_COPYRIGHT = 'https://www.openstreetmap.org/copyright';
  var BG_LIGHT = '#dfe6ec';
  var BG_DARK = '#0e141b';

  function esriTile(servicePath) {
    /* Esri cached map services use row/col order {z}/{y}/{x}. */
    return ESRI_ROOT + servicePath + '/MapServer/tile/{z}/{y}/{x}';
  }

  function anchor(href, label) {
    return '<a href="' + href + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
  }

  /* Esri service metadata `copyrightText` (checked 2026-12-17):
     Light/Dark Gray: Esri, HERE, Garmin, (c) OpenStreetMap contributors, and the GIS user community
     World Street Map / World Topo Map: long multi-source list
     World Imagery: Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community */
  var CREDITS = {
    neutral: {
      text: 'Esri, HERE, Garmin, \u00a9 OpenStreetMap contributors, and the GIS user community',
      html: anchor(ESRI_TERMS, 'Esri') + ', HERE, Garmin, \u00a9 ' +
        anchor(OSM_COPYRIGHT, 'OpenStreetMap contributors') + ', and the GIS user community',
      links: [
        { label: 'Esri Terms of Use', href: ESRI_TERMS },
        { label: 'OpenStreetMap copyright', href: OSM_COPYRIGHT }
      ]
    },
    streets: {
      text: 'Sources: Esri, HERE, Garmin, USGS, Intermap, INCREMENT P, NRCan, Esri Japan, METI, Esri China (Hong Kong), Esri Korea, Esri (Thailand), NGCC, \u00a9 OpenStreetMap contributors, and the GIS User Community',
      html: 'Sources: ' + anchor(ESRI_TERMS, 'Esri') + ', HERE, Garmin, USGS, Intermap, INCREMENT P, NRCan, Esri Japan, METI, Esri China (Hong Kong), Esri Korea, Esri (Thailand), NGCC, \u00a9 ' +
        anchor(OSM_COPYRIGHT, 'OpenStreetMap contributors') + ', and the GIS User Community',
      links: [
        { label: 'Esri Terms of Use', href: ESRI_TERMS },
        { label: 'OpenStreetMap copyright', href: OSM_COPYRIGHT }
      ]
    },
    terrain: {
      text: 'Sources: Esri, HERE, Garmin, Intermap, increment P Corp., GEBCO, USGS, FAO, NPS, NRCAN, GeoBase, IGN, Kadaster NL, Ordnance Survey, Esri Japan, METI, Esri China (Hong Kong), \u00a9 OpenStreetMap contributors, and the GIS User Community',
      html: 'Sources: ' + anchor(ESRI_TERMS, 'Esri') + ', HERE, Garmin, Intermap, increment P Corp., GEBCO, USGS, FAO, NPS, NRCAN, GeoBase, IGN, Kadaster NL, Ordnance Survey, Esri Japan, METI, Esri China (Hong Kong), \u00a9 ' +
        anchor(OSM_COPYRIGHT, 'OpenStreetMap contributors') + ', and the GIS User Community',
      links: [
        { label: 'Esri Terms of Use', href: ESRI_TERMS },
        { label: 'OpenStreetMap copyright', href: OSM_COPYRIGHT }
      ]
    },
    imagery: {
      text: 'Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community',
      html: 'Source: ' + anchor(ESRI_TERMS, 'Esri') + ', Vantor, Earthstar Geographics, and the GIS User Community',
      links: [
        { label: 'Esri Terms of Use', href: ESRI_TERMS }
      ]
    },
    none: { text: '', html: '', links: [] }
  };

  var NOTES = {
    light: {
      zh: '中性浅色参考底图，含地名注记（Esri Light Gray Base + Reference）',
      en: 'Neutral light reference basemap with place labels (Esri Light Gray Base + Reference)'
    },
    dark: {
      zh: '中性暗色参考底图，含地名注记（Esri Dark Gray Base + Reference）',
      en: 'Neutral dark reference basemap with place labels (Esri Dark Gray Base + Reference)'
    },
    streets: {
      zh: '街道与地名参考底图（Esri World Street Map）',
      en: 'Street and place-label reference basemap (Esri World Street Map)'
    },
    terrain: {
      zh: '带地形阴影、道路和地名注记的地形参考图（Esri World Topo Map）',
      en: 'Terrain reference with shaded relief, roads and place labels (Esri World Topo Map)'
    },
    imagery: {
      zh: '纯卫星影像，不含叠加注记（Esri World Imagery）',
      en: 'Satellite imagery only, no label overlay (Esri World Imagery)'
    },
    none: {
      zh: '不加载任何外部瓦片，仅显示 GTAmap 行政区图层',
      en: 'No external tiles; shows GTAmap administrative layers only'
    }
  };

  var TEXT = {
    zh: {
      label: '底图', light: '浅色', dark: '暗色', streets: '街道', terrain: '地形',
      imagery: '卫星影像', none: '无底图', loading: '正在加载底图…',
      error: '底图不可用，已隐藏。', offline: '离线，未加载底图。', retry: '重试'
    },
    en: {
      label: 'Basemap', light: 'Light', dark: 'Dark', streets: 'Streets', terrain: 'Terrain',
      imagery: 'Satellite', none: 'No basemap', loading: 'Loading basemap\u2026',
      error: 'Basemap unavailable; hidden.', offline: 'Offline; basemap not loaded.', retry: 'Retry'
    },
    ja: {
      label: 'ベースマップ', light: 'ライト', dark: 'ダーク', streets: '街道', terrain: '地形',
      imagery: '衛星画像', none: 'ベースマップなし', loading: 'ベースマップを読み込み中…',
      error: 'ベースマップを利用できません（非表示）。', offline: 'オフラインのため読み込みません。', retry: '再試行'
    },
    fr: {
      label: 'Fond de carte', light: 'Clair', dark: 'Sombre', streets: 'Rues', terrain: 'Relief',
      imagery: 'Satellite', none: 'Aucun fond', loading: 'Chargement du fond de carte…',
      error: 'Fond de carte indisponible (masqué).', offline: 'Hors ligne ; fond non chargé.', retry: 'Réessayer'
    },
    ko: {
      label: '기본 지도', light: '라이트', dark: '다크', streets: '거리', terrain: '지형',
      imagery: '위성', none: '기본 지도 없음', loading: '기본 지도 불러오는 중…',
      error: '기본 지도를 사용할 수 없습니다(숨김).', offline: '오프라인이라 불러오지 않았습니다.', retry: '다시 시도'
    },
    pt: {
      label: 'Mapa base', light: 'Claro', dark: 'Escuro', streets: 'Ruas', terrain: 'Relevo',
      imagery: 'Satélite', none: 'Sem mapa base', loading: 'Carregando mapa base…',
      error: 'Mapa base indisponível (ocultado).', offline: 'Offline; mapa base não carregado.', retry: 'Tentar novamente'
    },
    de: {
      label: 'Basiskarte', light: 'Hell', dark: 'Dunkel', streets: 'Straßen', terrain: 'Gelände',
      imagery: 'Satellit', none: 'Keine Basiskarte', loading: 'Basiskarte wird geladen…',
      error: 'Basiskarte nicht verfügbar (ausgeblendet).', offline: 'Offline; Basiskarte nicht geladen.', retry: 'Erneut versuchen'
    },
    hi: {
      label: 'आधार मानचित्र', light: 'हल्का', dark: 'गहरा', streets: 'सड़कें', terrain: 'भूभाग',
      imagery: 'उपग्रह', none: 'आधार मानचित्र नहीं', loading: 'आधार मानचित्र लोड हो रहा है…',
      error: 'आधार मानचित्र उपलब्ध नहीं (छिपा हुआ)।', offline: 'ऑफ़लाइन; आधार मानचित्र लोड नहीं हुआ।', retry: 'पुनः प्रयास'
    },
    es: {
      label: 'Mapa base', light: 'Claro', dark: 'Oscuro', streets: 'Calles', terrain: 'Relieve',
      imagery: 'Satélite', none: 'Sin mapa base', loading: 'Cargando mapa base…',
      error: 'Mapa base no disponible (oculto).', offline: 'Sin conexión; mapa base no cargado.', retry: 'Reintentar'
    }
  };

  function cloneLinks(links) {
    var out = [];
    for (var i = 0; i < links.length; i++) out.push({ label: links[i].label, href: links[i].href });
    return out;
  }

  function makeDescriptor(id, group, theme, tiles, creditKey, maxzoom) {
    var credit = CREDITS[creditKey];
    return Object.freeze({
      id: id,
      group: group,
      theme: theme,
      tiles: Object.freeze(tiles.slice()),
      tileSize: 256,
      minzoom: 0,
      /* Verified 2026-12-17: Light/Dark Gray turn into constant blank tiles at z17
         (content z0-z16); Street/Topo/Imagery have content at z19, blank at z20. */
      maxzoom: tiles.length ? (maxzoom || 19) : 0,
      attribution: credit.text,
      attributionHtml: credit.html,
      links: Object.freeze(cloneLinks(credit.links).map(function (l) { return Object.freeze(l); })),
      label: Object.freeze({ zh: TEXT.zh[id], en: TEXT.en[id] }),
      note: Object.freeze({ zh: NOTES[id].zh, en: NOTES[id].en }),
      fallbackId: 'none',
      requiresKey: false
    });
  }

  var CATALOG = Object.freeze([
    makeDescriptor('light', 'neutral', 'light',
      [esriTile('Canvas/World_Light_Gray_Base'), esriTile('Canvas/World_Light_Gray_Reference')], 'neutral', 16),
    makeDescriptor('dark', 'neutral', 'dark',
      [esriTile('Canvas/World_Dark_Gray_Base'), esriTile('Canvas/World_Dark_Gray_Reference')], 'neutral', 16),
    makeDescriptor('streets', 'streets', 'light',
      [esriTile('World_Street_Map')], 'streets', 19),
    makeDescriptor('terrain', 'terrain', 'light',
      [esriTile('World_Topo_Map')], 'terrain', 19),
    makeDescriptor('imagery', 'imagery', 'neutral',
      [esriTile('World_Imagery')], 'imagery', 19),
    makeDescriptor('none', 'none', 'auto', [], 'none', 0)
  ]);

  var BY_ID = {};
  for (var ci = 0; ci < CATALOG.length; ci++) BY_ID[CATALOG[ci].id] = CATALOG[ci];

  function get(id) {
    if (typeof id !== 'string') return null;
    return BY_ID.hasOwnProperty(id) ? BY_ID[id] : null;
  }

  function normalizeLang(lang) {
    var s = String(lang || '').toLowerCase();
    if (s.indexOf('zh') === 0) return 'zh';
    if (s.indexOf('en') === 0) return 'en';
    if (s.indexOf('ja') === 0) return 'ja';
    if (s.indexOf('fr') === 0) return 'fr';
    if (s.indexOf('ko') === 0) return 'ko';
    if (s.indexOf('pt') === 0) return 'pt';
    if (s.indexOf('de') === 0) return 'de';
    if (s.indexOf('hi') === 0) return 'hi';
    if (s.indexOf('es') === 0) return 'es';
    return 'en';
  }

  function detectLang(explicit) {
    if (explicit && explicit !== 'auto') return normalizeLang(explicit);
    try {
      if (global.GTAMAP_I18N && typeof global.GTAMAP_I18N.getLang === 'function') {
        var il = global.GTAMAP_I18N.getLang();
        if (il) return normalizeLang(il);
      }
    } catch (e) { /* ignore */ }
    try {
      var hl = global.document && global.document.documentElement
        ? global.document.documentElement.getAttribute('lang') : '';
      if (hl) return normalizeLang(hl);
    } catch (e2) { /* ignore */ }
    try {
      if (global.navigator && global.navigator.language) return normalizeLang(global.navigator.language);
    } catch (e3) { /* ignore */ }
    return 'en';
  }

  function detectSystemTheme() {
    try {
      if (global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
    } catch (e) { /* ignore */ }
    return 'light';
  }

  function resolveTheme(theme) {
    if (theme === 'dark') return 'dark';
    if (theme === 'light') return 'light';
    try {
      var attr = global.document && global.document.documentElement
        ? global.document.documentElement.getAttribute('data-theme') : '';
      if (attr === 'dark' || attr === 'light') return attr;
    } catch (e) { /* ignore */ }
    return detectSystemTheme();
  }

  function clonePublic(desc, includeTiles) {
    if (!desc) return null;
    return {
      id: desc.id,
      group: desc.group,
      theme: desc.theme,
      tiles: includeTiles ? desc.tiles.slice() : [],
      tileSize: desc.tileSize,
      minzoom: desc.minzoom,
      maxzoom: desc.maxzoom,
      attribution: desc.attribution,
      attributionHtml: desc.attributionHtml,
      links: cloneLinks(desc.links),
      label: { zh: desc.label.zh, en: desc.label.en },
      note: { zh: desc.note.zh, en: desc.note.en },
      fallbackId: desc.fallbackId,
      requiresKey: desc.requiresKey
    };
  }

  function resolve(id, theme) {
    if (id === 'auto') id = resolveTheme(theme) === 'dark' ? 'dark' : 'light';
    var desc = get(id);
    return desc ? clonePublic(desc, true) : null;
  }

  function attribution(id, lang) {
    var desc = get(id);
    if (!desc) return null;
    return {
      text: desc.attribution,
      html: desc.attributionHtml,
      links: cloneLinks(desc.links)
    };
  }

  function resolveEl(value) {
    if (!value) return null;
    if (typeof value === 'string') {
      try {
        if (global.document && typeof global.document.querySelector === 'function') {
          return global.document.querySelector(value) || global.document.getElementById(value);
        }
      } catch (e) {
        try { return global.document.getElementById(value); } catch (e2) { return null; }
      }
      return null;
    }
    return value;
  }

  function isOnline() {
    try {
      if (global.navigator && global.navigator.onLine === false) return false;
    } catch (e) { /* ignore */ }
    return true;
  }

  function readStored(key) {
    if (!key) return null;
    try {
      var v = global.localStorage ? global.localStorage.getItem(key) : null;
      return v && get(v) ? v : null;
    } catch (e) { return null; }
  }

  function writeStored(key, id) {
    if (!key) return false;
    try {
      global.localStorage.setItem(key, id);
      return true;
    } catch (e) { return false; }
  }

  var domCounter = 0;

  function createController(opts) {
    opts = opts || {};
    var doc = global.document || null;
    var map = opts.map || null;
    var mode = opts.mode;
    if (!mode) mode = map ? 'maplibre' : 'bridge';
    if (mode !== 'maplibre' && mode !== 'bridge') throw new Error('GTamapBasemaps: invalid mode');
    if (mode === 'maplibre' && (!map || typeof map.addSource !== 'function' || typeof map.addLayer !== 'function')) {
      throw new Error('GTamapBasemaps: maplibre mode requires a MapLibre map');
    }

    var storageKey = opts.storageKey === false || opts.storageKey === null
      ? null : (opts.storageKey || DEFAULT_STORAGE_KEY);
    var timeoutMs = typeof opts.timeoutMs === 'number' && opts.timeoutMs >= 0
      ? opts.timeoutMs : LOAD_TIMEOUT_MS;
    var langInput = opts.lang || 'auto';
    var themeInput = opts.theme || 'auto';

    var stored = readStored(storageKey);
    var initialId = stored || (get(opts.value) ? opts.value : DEFAULT_ID);
    if (!get(initialId)) initialId = DEFAULT_ID;

    var state = {
      id: initialId,
      displayId: 'none',      /* what is actually drawn (none when hidden/error/offline) */
      status: 'idle',         /* idle | loading | ready | error | offline */
      error: '',
      theme: resolveTheme(themeInput),
      lang: detectLang(langInput)
    };

    var destroyed = false;
    var currentLayers = [];
    var currentSources = [];
    var currentTiles = [];      /* 与 currentSources 对齐的瓦片模板，用于按 URL 识别 Base/Reference */
    var listeners = [];
    var watchdog = null;
    var pendingLoad = null;
    var suppressErrors = false;
    var root = null, labelEl = null, optionsEl = null, statusEl = null, retryEl = null;
    var attrEl = null, creditEl = null;
    var buttons = {};
    var buttonOrder = [];
    var attrHost = null;
    var targetEl = null;
    var groupId = 'gtamap-bm-group-' + (++domCounter);
    var labelId = 'gtamap-bm-label-' + domCounter;

    /* ---------------- localization helpers ---------------- */
    function texts() { return TEXT[state.lang] || TEXT.en; }
    function optionTitle(desc) {
      if (state.lang === 'zh') return desc.note.zh;
      return desc.note.en;
    }
    function optionLabel(desc) {
      var t = texts();
      return t[desc.id] || desc.label.en;
    }

    /* ---------------- state notifications ---------------- */
    function snapshot() {
      return {
        id: state.id,
        effectiveId: state.displayId,
        status: state.status,
        error: state.error,
        theme: state.theme,
        lang: state.lang
      };
    }

    function safeCall(fn, a, b) {
      try { fn(a, b); } catch (e) {
        if (global.console && global.console.error) global.console.error('[GTamapBasemaps] callback error:', e);
      }
    }

    function notify() {
      var snap = snapshot();
      var list = listeners.slice();
      for (var i = 0; i < list.length; i++) safeCall(list[i], snap);
      if (typeof opts.onStatus === 'function') safeCall(opts.onStatus, snap);
    }

    function emitChange(reason) {
      if (typeof opts.onChange !== 'function') return;
      var desc = get(state.id);
      var renderable = !!desc && state.status !== 'error' && state.status !== 'offline';
      var pub = clonePublic(desc, renderable);
      safeCall(opts.onChange, pub, {
        reason: reason || 'user',
        persisted: state.lastPersisted === true,
        status: state.status
      });
    }

    /* ---------------- checklist / status ---------------- */
    function cancelWatchdog() {
      if (watchdog) { clearTimeout(watchdog); watchdog = null; }
    }

    function armWatchdog() {
      cancelWatchdog();
      if (timeoutMs <= 0) return;
      watchdog = setTimeout(function () {
        watchdog = null;
        if (destroyed || state.status !== 'loading') return;
        failBasemap('timeout');
      }, timeoutMs);
    }

    function setStatusInternal(status) {
      state.status = status;
      if (status !== 'error' && status !== 'offline') state.error = '';
      updateUI();
    }

    function setDisplayForStatus() {
      if (state.id === 'none' || state.status === 'error' || state.status === 'offline') state.displayId = 'none';
      else state.displayId = state.id;
    }

    /* ---------------- MapLibre backend ---------------- */
    /* 核对 map.js 现有边界层 id：gta-adm0-*, gta-adm1-*, gta-adm2-<continent>-*,
       gta-detail-*, gta-highlight-*；全部以 gta- 开头（bg 为唯一的非边界底层）。
       底图始终插到样式顺序中首个 gta-* 边界层之前，因此位于所有边界/高亮/细节层之下。 */
    function styleBaseId() {
      try {
        var style = typeof map.getStyle === 'function' ? map.getStyle() : null;
        var layers = style && style.layers ? style.layers : [];
        for (var i = 0; i < layers.length; i++) {
          var id = layers[i] && layers[i].id ? String(layers[i].id) : '';
          if (id.indexOf('gta-') === 0) return id;
        }
      } catch (e) { /* ignore */ }
      return null;
    }

    function removeBasemapLayers() {
      if (mode !== 'maplibre' || !map) return;
      suppressErrors = true;
      try {
        for (var i = currentLayers.length - 1; i >= 0; i--) {
          var lid = currentLayers[i];
          try {
            var hasLayer = typeof map.getLayer === 'function' ? !!map.getLayer(lid) : false;
            if (hasLayer) map.removeLayer(lid);
          } catch (e) { /* layer already removed by host style reload */ }
        }
        for (var j = currentSources.length - 1; j >= 0; j--) {
          var sid = currentSources[j];
          try {
            var hasSource = typeof map.getSource === 'function' ? !!map.getSource(sid) : false;
            if (hasSource) map.removeSource(sid);
          } catch (e2) { /* source already removed */ }
        }
      } finally {
        currentLayers = [];
        currentSources = [];
        currentTiles = [];
        suppressErrors = false;
      }
    }

    function addBasemapLayers(desc) {
      if (mode !== 'maplibre' || !map || destroyed) return;
      removeBasemapLayers();
      try {
        var beforeId = styleBaseId();
        var basePrefix = 'gtamap-basemap-' + desc.id;
        for (var i = 0; i < desc.tiles.length; i++) {
          var sid = basePrefix + '-src-' + i;
          var lid = basePrefix + '-lyr-' + i;
          var srcSpec = {
            type: 'raster',
            tiles: [desc.tiles[i]],
            tileSize: desc.tileSize,
            minzoom: desc.minzoom,
            maxzoom: desc.maxzoom
          };
          /* Credit once per preset (base source); secondary reference shares the same credit. */
          if (i === 0) srcSpec.attribution = desc.attribution;
          map.addSource(sid, srcSpec);
          currentSources.push(sid);
          currentTiles.push(desc.tiles[i]);
          var layer = { id: lid, type: 'raster', source: sid };
          if (beforeId) map.addLayer(layer, beforeId);
          else map.addLayer(layer);
          currentLayers.push(lid);
        }
      } catch (err) {
        failBasemap('add failed: ' + (err && err.message ? err.message : String(err)));
      }
    }

    function isSourceReady(sid) {
      try {
        var src = typeof map.getSource === 'function' ? map.getSource(sid) : null;
        return !!(src && typeof src.loaded === 'function' && src.loaded());
      } catch (e) { return false; }
    }

    function sourceIndex(sid) {
      for (var i = 0; i < currentSources.length; i++) {
        if (currentSources[i] === sid) return i;
      }
      return -1;
    }

    function onSourceData(ev) {
      if (destroyed || mode !== 'maplibre' || state.status !== 'loading') return;
      if (!ev || !ev.sourceId || sourceIndex(ev.sourceId) < 0) return;
      var loaded = ev.isSourceLoaded === true;
      if (!loaded) {
        try {
          var src = map.getSource(ev.sourceId);
          loaded = !!(src && typeof src.loaded === 'function' && src.loaded());
        } catch (e) { loaded = false; }
      }
      if (!loaded) return;
      var all = true;
      for (var i = 0; i < currentSources.length; i++) {
        if (!isSourceReady(currentSources[i])) { all = false; break; }
      }
      /* Base tiles being ready is enough for a usable basemap; reference labels may lag.
         A later label error drops only the secondary source (see onMapError). */
      if (!all && currentSources.length > 1 && ev.sourceId !== currentSources[0]) return;
      markReady();
    }

    function dropSourceAt(idx) {
      if (idx < 0 || idx >= currentSources.length) return;
      var lid = currentLayers[idx];
      var sid = currentSources[idx];
      suppressErrors = true;
      try {
        if (lid && typeof map.getLayer === 'function' && map.getLayer(lid)) map.removeLayer(lid);
        if (sid && typeof map.getSource === 'function' && map.getSource(sid)) map.removeSource(sid);
      } catch (e) { /* ignore */ }
      suppressErrors = false;
      currentLayers.splice(idx, 1);
      currentSources.splice(idx, 1);
      currentTiles.splice(idx, 1);
    }

    function onMapError(ev) {
      if (destroyed || suppressErrors || mode !== 'maplibre') return;
      if (state.status !== 'loading' && state.status !== 'ready') return;
      var sid = ev && ev.sourceId ? String(ev.sourceId) : '';
      var msg = ev && ev.error && ev.error.message ? String(ev.error.message) : String(ev && ev.error || ev || '');
      var tileUrl = ev && ev.tile && ev.tile.url ? String(ev.tile.url) : (ev && ev.url ? String(ev.url) : '');
      var idx = sourceIndex(sid);
      if (idx < 0) {
        var text = tileUrl + ' ' + msg;
        for (var k = 0; k < currentTiles.length; k++) {
          var tpl = currentTiles[k] || '';
          var base = tpl.indexOf('/tile/') > 0 ? tpl.slice(0, tpl.indexOf('/tile/')) : tpl;
          if (tpl && ((base && text.indexOf(base) !== -1) || text.indexOf(tpl) !== -1)) { idx = k; break; }
        }
      }
      if (idx < 0 && msg.indexOf('arcgisonline') !== -1 && currentSources.length) {
        /* 无 sourceId/URL 的模糊 Esri 错误：多源时先按可丢弃的 Reference 处理，
           保留 Base；Base 尚未就绪则由看门狗超时兜底。 */
        idx = currentSources.length > 1 ? currentSources.length - 1 : 0;
      }
      if (idx < 0) return;
      if (idx > 0) {
        /* Secondary reference/label raster failed: keep the base basemap usable. */
        if (global.console && global.console.warn) {
          global.console.warn('[GTAmapBasemaps] reference layer failed; base kept:', msg || sid);
        }
        dropSourceAt(idx);
        if (state.status === 'loading') {
          if (currentSources.length && isSourceReady(currentSources[0])) markReady();
          else updateUI();
        } else {
          notify();
        }
        return;
      }
      failBasemap(msg || 'tile error');
    }

    function markReady() {
      if (destroyed || state.status !== 'loading') return;
      cancelWatchdog();
      state.status = 'ready';
      state.error = '';
      setDisplayForStatus();
      updateUI();
      notify();
    }

    function failBasemap(msg) {
      if (destroyed) return;
      cancelWatchdog();
      removeBasemapLayers();
      state.error = msg || 'basemap unavailable';
      state.status = isOnline() ? 'error' : 'offline';
      setDisplayForStatus();
      updateUI();
      notify();
      if (typeof opts.onError === 'function') safeCall(opts.onError, state.error);
      emitChange(state.status);
    }

    function handleOffline() {
      if (destroyed) return;
      cancelWatchdog();
      if (mode === 'maplibre') removeBasemapLayers();
      if (state.id === 'none') {
        state.status = 'idle';
        state.error = '';
        state.displayId = 'none';
        updateUI();
        notify();
        return;
      }
      state.status = 'offline';
      state.error = '';
      state.displayId = 'none';
      updateUI();
      notify();
      emitChange('offline');
    }

    function handleOnline() {
      if (destroyed) return;
      if (state.status === 'offline' && state.id !== 'none') applyBasemap(state.id, 'online', false);
    }

    function addMapListeners() {
      if (mode !== 'maplibre' || !map || typeof map.on !== 'function') return;
      map.on('sourcedata', onSourceData);
      map.on('error', onMapError);
    }

    function removeMapListeners() {
      if (mode !== 'maplibre' || !map || typeof map.off !== 'function') return;
      try { map.off('sourcedata', onSourceData); } catch (e) { /* ignore */ }
      try { map.off('error', onMapError); } catch (e2) { /* ignore */ }
    }

    /* ---------------- background / theme ---------------- */
    function updateBackground() {
      if (mode !== 'maplibre' || !map || opts.manageBackground === false) return;
      try {
        if (typeof map.getLayer === 'function' && map.getLayer('bg') &&
            typeof map.setPaintProperty === 'function') {
          map.setPaintProperty('bg', 'background-color', state.theme === 'dark' ? BG_DARK : BG_LIGHT);
        }
      } catch (e) { /* host style may not have a bg layer */ }
    }

    var themeObserver = null;
    var mediaQuery = null;
    var mediaHandler = null;

    function syncTheme() {
      var next = resolveTheme(themeInput);
      if (next === state.theme) return;
      state.theme = next;
      updateBackground();
      if (root) root.setAttribute('data-theme', state.theme);
      notify();
    }

    function watchTheme() {
      if (!doc || !doc.documentElement) return;
      try {
        if (typeof global.MutationObserver === 'function') {
          themeObserver = new global.MutationObserver(function () { syncTheme(); });
          themeObserver.observe(doc.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
        }
      } catch (e) { /* ignore */ }
      try {
        if (typeof global.matchMedia === 'function') {
          mediaQuery = global.matchMedia('(prefers-color-scheme: dark)');
          mediaHandler = function () { syncTheme(); };
          if (mediaQuery.addEventListener) mediaQuery.addEventListener('change', mediaHandler);
          else if (mediaQuery.addListener) mediaQuery.addListener(mediaHandler);
        }
      } catch (e2) { /* ignore */ }
    }

    function unwatchTheme() {
      try { if (themeObserver) themeObserver.disconnect(); } catch (e) { /* ignore */ }
      themeObserver = null;
      try {
        if (mediaQuery && mediaHandler) {
          if (mediaQuery.removeEventListener) mediaQuery.removeEventListener('change', mediaHandler);
          else if (mediaQuery.removeListener) mediaQuery.removeListener(mediaHandler);
        }
      } catch (e2) { /* ignore */ }
      mediaQuery = null;
      mediaHandler = null;
    }

    /* ---------------- DOM control ---------------- */
    function makeButton(desc) {
      var btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'gtamap-bm-btn';
      btn.setAttribute('role', 'radio');
      btn.setAttribute('data-gtamap-basemap', desc.id);
      btn.setAttribute('data-group-name', desc.group);
      var sw = doc.createElement('span');
      sw.className = 'gtamap-bm-swatch';
      sw.setAttribute('data-bm', desc.id);
      sw.setAttribute('aria-hidden', 'true');
      var tx = doc.createElement('span');
      tx.className = 'gtamap-bm-btn-text';
      btn.appendChild(sw);
      btn.appendChild(tx);
      btn.addEventListener('click', function () {
        if (destroyed) return;
        controller.setBasemap(desc.id, { reason: 'user' });
      });
      buttons[desc.id] = btn;
      buttonOrder.push(desc.id);
      return btn;
    }

    function buildDom() {
      if (!doc) return;
      targetEl = resolveEl(opts.target);
      attrHost = resolveEl(opts.attributionTarget);
      if (targetEl) {
        root = doc.createElement('div');
        root.className = 'gtamap-bm';
        root.setAttribute('data-gtamap-bm', VERSION);
        root.setAttribute('data-theme', state.theme);
        if (opts.showLabel !== false) {
          labelEl = doc.createElement('span');
          labelEl.className = 'gtamap-bm-label';
          labelEl.id = labelId;
          root.appendChild(labelEl);
        }
        optionsEl = doc.createElement('div');
        optionsEl.className = 'gtamap-bm-options';
        optionsEl.id = groupId;
        optionsEl.setAttribute('role', 'radiogroup');
        if (labelEl) optionsEl.setAttribute('aria-labelledby', labelId);
        else optionsEl.setAttribute('aria-label', texts().label);
        for (var i = 0; i < CATALOG.length; i++) optionsEl.appendChild(makeButton(CATALOG[i]));
        optionsEl.addEventListener('keydown', onOptionsKeydown);
        root.appendChild(optionsEl);
        statusEl = doc.createElement('span');
        statusEl.className = 'gtamap-bm-status';
        statusEl.setAttribute('role', 'status');
        statusEl.setAttribute('aria-live', 'polite');
        statusEl.hidden = true;
        root.appendChild(statusEl);
        targetEl.appendChild(root);
      }
      retryEl = doc.createElement('button');
      retryEl.type = 'button';
      retryEl.className = 'gtamap-bm-retry';
      retryEl.hidden = true;
      retryEl.addEventListener('click', function () {
        if (!destroyed) controller.retry();
      });
      if (attrHost) {
        attrEl = doc.createElement('div');
        attrEl.className = 'gtamap-bm-attrib';
        attrEl.setAttribute('role', 'note');
        creditEl = doc.createElement('span');
        creditEl.className = 'gtamap-bm-credit';
        attrEl.appendChild(creditEl);
        attrEl.appendChild(retryEl);
        attrHost.appendChild(attrEl);
      } else if (root) {
        root.appendChild(retryEl);
      }
    }

    function onOptionsKeydown(ev) {
      if (destroyed || !ev) return;
      var key = ev.key;
      var isNext = key === 'ArrowRight' || key === 'ArrowDown';
      var isPrev = key === 'ArrowLeft' || key === 'ArrowUp';
      var isHome = key === 'Home';
      var isEnd = key === 'End';
      if (!isNext && !isPrev && !isHome && !isEnd) return;
      var idx = -1;
      for (var i = 0; i < buttonOrder.length; i++) {
        if (buttonOrder[i] === state.id) { idx = i; break; }
      }
      if (idx < 0) idx = 0;
      var next = idx;
      if (isNext) next = (idx + 1) % buttonOrder.length;
      else if (isPrev) next = (idx - 1 + buttonOrder.length) % buttonOrder.length;
      else if (isHome) next = 0;
      else if (isEnd) next = buttonOrder.length - 1;
      var nextId = buttonOrder[next];
      if (!nextId) return;
      ev.preventDefault();
      var nextBtn = buttons[nextId];
      if (nextBtn && typeof nextBtn.focus === 'function') nextBtn.focus();
      if (nextId !== state.id) controller.setBasemap(nextId, { reason: 'user' });
    }

    function updateControlTexts() {
      var t = texts();
      if (labelEl) labelEl.textContent = t.label;
      if (optionsEl) optionsEl.setAttribute('aria-label', t.label);
      for (var i = 0; i < CATALOG.length; i++) {
        var desc = CATALOG[i];
        var btn = buttons[desc.id];
        if (!btn) continue;
        var tx = btn.querySelector('.gtamap-bm-btn-text');
        if (tx) tx.textContent = optionLabel(desc);
        var title = optionTitle(desc);
        btn.title = optionLabel(desc) + ' — ' + title;
        btn.setAttribute('aria-label', optionLabel(desc) + ' — ' + title);
      }
    }

    function updateUI() {
      if (destroyed) return;
      updateControlTexts();
      for (var i = 0; i < buttonOrder.length; i++) {
        var btn = buttons[buttonOrder[i]];
        if (!btn) continue;
        var active = buttonOrder[i] === state.id;
        btn.setAttribute('aria-checked', active ? 'true' : 'false');
        btn.tabIndex = active ? 0 : -1;
      }
      var t = texts();
      var statusText = '';
      var kind = '';
      if (state.status === 'loading') { statusText = t.loading; kind = 'loading'; }
      else if (state.status === 'error') { statusText = t.error; kind = 'error'; }
      else if (state.status === 'offline') { statusText = t.offline; kind = 'offline'; }
      if (statusEl) {
        statusEl.textContent = statusText;
        statusEl.hidden = !statusText;
        statusEl.setAttribute('data-kind', kind);
        statusEl.title = state.error || '';
      }
      if (retryEl) {
        retryEl.textContent = t.retry;
        retryEl.setAttribute('aria-label', statusText ? (t.retry + ' — ' + statusText) : t.retry);
        retryEl.hidden = !(state.status === 'error' || state.status === 'offline');
      }
      if (root) {
        root.setAttribute('data-active', state.id);
        root.setAttribute('data-status', state.status);
        root.setAttribute('data-theme', state.theme);
        root.setAttribute('data-effective', state.displayId);
      }
      if (attrEl) {
        var desc = get(state.id);
        var show = !!desc && state.id !== 'none' && !!desc.attributionHtml;
        if (creditEl) creditEl.innerHTML = show ? desc.attributionHtml : '';
        attrEl.setAttribute('data-basemap', state.id);
        /* Keep the attribution visible during errors/offline so source credit and retry remain. */
        attrEl.hidden = !show;
      }
    }

    /* ---------------- core transitions ---------------- */
    function applyBasemap(id, reason, didPersist) {
      if (destroyed) return Promise.resolve(false);
      state.lastPersisted = !!didPersist;
      state.id = id;
      state.error = '';
      cancelWatchdog();
      var desc = get(id);
      if (!desc) {
        state.status = 'idle';
        state.displayId = 'none';
        updateUI();
        notify();
        emitChange(reason);
        return Promise.resolve(false);
      }
      if (id === 'none') {
        if (mode === 'maplibre') removeBasemapLayers();
        state.status = 'idle';
        state.displayId = 'none';
        updateBackground();
        updateUI();
        notify();
        emitChange(reason);
        return Promise.resolve(true);
      }
      if (!isOnline()) {
        if (mode === 'maplibre') removeBasemapLayers();
        state.status = 'offline';
        state.displayId = 'none';
        updateBackground();
        updateUI();
        notify();
        emitChange('offline');
        return Promise.resolve(true);
      }
      state.status = 'loading';
      state.displayId = id;
      updateBackground();
      updateUI();
      notify();
      emitChange(reason);
      if (mode === 'bridge') {
        /* Host renders desc.tiles and may report readiness/failure via setStatus().
           Default to ready so hosts that simply render tiles never get stuck in loading. */
        if (state.status === 'loading') {
          state.status = 'ready';
          state.displayId = id;
          updateUI();
          notify();
        }
        return Promise.resolve(true);
      }
      armWatchdog();
      var loadedNow = true;
      try {
        loadedNow = typeof map.isStyleLoaded !== 'function' || map.isStyleLoaded();
      } catch (e) { loadedNow = true; }
      if (!loadedNow && typeof map.once === 'function') {
        pendingLoad = function () {
          pendingLoad = null;
          if (destroyed || state.status !== 'loading') return;
          addBasemapLayers(desc);
        };
        try { map.once('load', pendingLoad); }
        catch (e2) { addBasemapLayers(desc); }
      } else {
        addBasemapLayers(desc);
      }
      return Promise.resolve(true);
    }

    var controller = {
      /* Replace or retry the selected basemap. Resolves true if the id is valid/accepted. */
      setBasemap: function (id, o) {
        if (destroyed) return Promise.resolve(false);
        if (!get(id)) return Promise.resolve(false);
        o = o || {};
        var persist = o.persist !== false;
        var wrote = persist ? writeStored(storageKey, id) : false;
        var same = id === state.id;
        if (same && state.status !== 'error' && state.status !== 'offline' && o.force !== true) {
          return Promise.resolve(true);
        }
        return applyBasemap(id, o.reason || 'user', wrote);
      },
      getBasemap: function () { return state.id; },
      /* dir: 'light' | 'dark' | 'auto' */
      setTheme: function (theme) {
        themeInput = theme || 'auto';
        var next = resolveTheme(themeInput);
        if (next !== state.theme) {
          state.theme = next;
          updateBackground();
          if (root) root.setAttribute('data-theme', state.theme);
          notify();
        } else {
          updateBackground();
        }
      },
      setLang: function (lang) {
        langInput = lang || 'auto';
        state.lang = detectLang(langInput);
        updateUI();
        notify();
      },
      retry: function () {
        if (destroyed || state.id === 'none') return Promise.resolve(true);
        return applyBasemap(state.id, 'retry', false);
      },
      /* Bridge hosts report tile load outcomes here. Maplibre mode manages status itself. */
      setStatus: function (status, message) {
        if (destroyed) return;
        if (mode !== 'bridge') return;
        if (status !== 'idle' && status !== 'loading' && status !== 'ready' &&
            status !== 'error' && status !== 'offline') return;
        if (status === 'loading') { state.status = 'loading'; state.displayId = state.id; }
        else if (status === 'ready') { cancelWatchdog(); state.status = 'ready'; state.error = ''; setDisplayForStatus(); }
        else if (status === 'error') { cancelWatchdog(); state.status = 'error'; state.error = String(message || 'basemap unavailable'); state.displayId = 'none'; }
        else if (status === 'offline') { cancelWatchdog(); state.status = 'offline'; state.error = String(message || ''); state.displayId = 'none'; }
        else { cancelWatchdog(); state.status = 'idle'; state.displayId = state.id === 'none' ? 'none' : state.id; }
        updateUI();
        notify();
      },
      state: snapshot,
      subscribe: function (fn) {
        if (typeof fn !== 'function') return function () {};
        listeners.push(fn);
        return function () {
          for (var i = 0; i < listeners.length; i++) {
            if (listeners[i] === fn) { listeners.splice(i, 1); break; }
          }
        };
      },
      destroy: function () {
        if (destroyed) return;
        destroyed = true;
        cancelWatchdog();
        if (pendingLoad && map && typeof map.off === 'function') {
          try { map.off('load', pendingLoad); } catch (e) { /* ignore */ }
        }
        pendingLoad = null;
        removeMapListeners();
        if (mode === 'maplibre') removeBasemapLayers();
        unwatchTheme();
        try { global.removeEventListener('offline', handleOffline); } catch (e2) { /* ignore */ }
        try { global.removeEventListener('online', handleOnline); } catch (e3) { /* ignore */ }
        try { if (root && root.parentNode) root.parentNode.removeChild(root); } catch (e4) { /* ignore */ }
        try { if (attrEl && attrEl.parentNode) attrEl.parentNode.removeChild(attrEl); } catch (e5) { /* ignore */ }
        try { if (retryEl && retryEl.parentNode) retryEl.parentNode.removeChild(retryEl); } catch (e6) { /* ignore */ }
        root = labelEl = optionsEl = statusEl = retryEl = attrEl = creditEl = null;
        buttons = {};
        buttonOrder = [];
        listeners = [];
        targetEl = null;
        attrHost = null;
      }
    };

    /* ---------------- boot ---------------- */
    buildDom();
    updateUI();
    updateBackground();
    watchTheme();
    addMapListeners();
    try {
      global.addEventListener('offline', handleOffline);
      global.addEventListener('online', handleOnline);
    } catch (e) { /* non-browser harness */ }
    state.lastPersisted = !!stored;
    if (!isOnline() && initialId !== 'none') {
      state.id = initialId;
      state.status = 'offline';
      state.displayId = 'none';
      updateUI();
      notify();
      emitChange('init');
    } else {
      applyBasemap(initialId, 'init', !!stored);
    }

    return controller;
  }

  global.GTamapBasemaps = Object.freeze({
    version: VERSION,
    catalog: CATALOG,
    get: get,
    resolve: resolve,
    attribution: attribution,
    createController: createController
  });
})(typeof window !== 'undefined' ? window : this);
