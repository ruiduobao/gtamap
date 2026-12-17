/* ==========================================================================
   GTAmap — 地图浏览页脚本 / Map explorer script
   依赖：MapLibre GL JS 4.7.1、pmtiles 3.2.0（同源 assets/vendor/，见 map.html；不可用时降级 SVG）
   数据（首选）：data/pmtiles/map/*.pmtiles —— 矢量瓦片（PMTiles v3，z0–z8，HTTP Range 按需读取）
   数据（回退）：data/web/global_adm0_<year>.geojson
                data/web/global_adm1_<year>.geojson
                data/web/global_adm2_2025_<continent>.geojson
   设计要点：
   - PMTiles 优先：pmtiles 库缺失 / index.json 不可用 / 分片 404 / 矢量源加载超时
     → 自动回退到 GeoJSON（原逻辑完整保留，可独立工作）；
   - 所有 fetch 均带「探测 → 失败延时重试一次 → 优雅降级」策略，无未捕获异常；
   - ADM2 仅 2025：选择其他年份时提示并自动回退 ADM1；PMTiles 下按大洲分 source 懒加载（空占位分片自动跳过）；
   - PMTiles 层级/年份切换用 source.setUrl()（原地换 URL，层与 paint 不动）；
     GeoJSON 模式沿用 source.setData()。
   ========================================================================== */
(function () {
  'use strict';

  /* ======================================================================
     〇、运行模式与 PMTiles 常量
     ====================================================================== */
  var PROD_HOSTS = ['gtamapdata.org', 'www.gtamapdata.org'];
  var ON_PRODUCTION = PROD_HOSTS.indexOf(String(window.location.hostname || '').toLowerCase()) !== -1;
  var R2_DATA_BASE = 'https://data.gtamapdata.org/data/packages/v1.1/';
  var PMTILES_BASE = ON_PRODUCTION
    ? R2_DATA_BASE + 'pmtiles/map/'
    : 'data/pmtiles/map/';                        // 生产走 R2；本地/预览仍读站内
  var PMTILES_INDEX_URL = ON_PRODUCTION
    ? R2_DATA_BASE + 'pmtiles/index.json'
    : 'data/pmtiles/index.json';                  // 清单与生产瓦片来自同一版
  var LOCAL_GEOJSON_BASE = 'data/web/';
  var R2_GEOJSON_BASE = R2_DATA_BASE + 'web/';
  var GEOJSON_BASE = ON_PRODUCTION
    ? R2_GEOJSON_BASE
    : LOCAL_GEOJSON_BASE;                         // 非 ADM0 的 GeoJSON 回退沿用原路径（生产走 R2）
  var PMTILES_MAXZOOM = 8;                       // 瓦片只到 z8，更高缩放由 MapLibre overzoom
  var VECTOR_LOAD_TIMEOUT_MS = 12000;            // 矢量源加载看门狗（超时即回退）
  var VECTOR_ERROR_GRACE_MS = 2500;              // 收到瓦片错误后加速判定
  var ADM2_SRC = 'gta-adm2-';                    // ADM2 每大洲一个 source：gta-adm2-<continent>

  /* --------------------------------------------------------------------
     DOM
     -------------------------------------------------------------------- */
  function $(id) { return document.getElementById(id); }

  var el = {
    map: $('map'),
    shell: $('map-shell'),
    status: $('map-status'),
    statusText: $('map-status-text'),
    retry: $('map-retry'),
    legend: $('map-legend'),
    legendList: $('map-legend-list'),
    legendHead: null, // 初始化后填充（图例标题，用于标注「当前视图估算」）
    legendClose: $('map-legend-close'),
    panel: $('map-panel'),
    panelTitle: $('map-panel-title'),
    panelBody: $('map-panel-body'),
    panelClose: $('map-panel-close'),
    toast: $('map-toast'),
    search: $('map-search'),
    searchResults: $('map-search-results'),
    toolbarBody: $('map-toolbar-body'),
    toolbarToggle: document.querySelector('[data-toolbar-toggle]'),
    communityEntry: $('map-community-entry')
  };
  if (el.legend) el.legendHead = el.legend.querySelector('.map-legend-head > span');

  var LEVEL_NAMES = {
    adm0: { tag: 'ADM0', key: 'level.adm0.name' },
    adm1: { tag: 'ADM1', key: 'level.adm1.name' },
    adm2: { tag: 'ADM2', key: 'level.adm2.name' }
  };
  var LEVELS = ['adm0', 'adm1', 'adm2'];
  var YEARS = [2000, 2010, 2020, 2025];
  var ADM2_ONLY_YEAR = 2025;
  var CONTINENTS = ['africa', 'asia', 'europe', 'north_america', 'south_america', 'oceania', 'other'];
  var CONTINENT_KEYS = {
    africa: 'map.continent.africa', asia: 'map.continent.asia', europe: 'map.continent.europe',
    north_america: 'map.continent.northAmerica', south_america: 'map.continent.southAmerica',
    oceania: 'map.continent.oceania', other: 'map.continent.other'
  };
  /* 多语言桥接：key 缺失或 i18n.js 未加载时返回原中英双语文案，绝不把 key 名显示给用户 */
  /* 本地降级提示的专用九语查找（不依赖 i18n.js 新增键；语言沿用 GTAMAP_I18N） */
  var MAP_LOCAL_TEXTS = {
    'map.msg.localReady': {
      en: 'Basemap unavailable — local search active: {tag} · {year} · {count} units. Search by name/ISO3 or pick a result for details.',
      zh: '底图不可用 — 本地检索已启用：{tag} · {year} · {count} 个单元。可按名称/ISO3 搜索或选择结果查看详情。',
      ja: 'ベースマップを利用できません — ローカル検索を有効にしました：{tag} · {year} · {count} ユニット。名前/ISO3 で検索するか、結果を選んで詳細を表示してください。',
      fr: 'Fond de carte indisponible — recherche locale active : {tag} · {year} · {count} unités. Recherchez par nom/ISO3 ou choisissez un résultat pour les détails.',
      ko: '기본 지도를 사용할 수 없습니다 — 로컬 검색이 활성화되었습니다: {tag} · {year} · {count}개 단위. 이름/ISO3로 검색하거나 결과를 선택해 세부 정보를 확인하세요.',
      pt: 'Mapa base indisponível — pesquisa local ativa: {tag} · {year} · {count} unidades. Pesquise por nome/ISO3 ou escolha um resultado para ver detalhes.',
      de: 'Basiskarte nicht verfügbar — lokale Suche aktiv: {tag} · {year} · {count} Einheiten. Nach Name/ISO3 suchen oder ein Ergebnis für Details wählen.',
      hi: 'आधार मानचित्र उपलब्ध नहीं — स्थानीय खोज सक्रिय: {tag} · {year} · {count} इकाइयाँ। नाम/ISO3 से खोजें या विवरण के लिए परिणाम चुनें।',
      es: 'Mapa base no disponible — búsqueda local activa: {tag} · {year} · {count} unidades. Busque por nombre/ISO3 o elija un resultado para ver detalles.'
    },
    'map.msg.localLocatorReady': {
      en: 'Basemap unavailable — local search active ({count} countries at ADM0). Search a name or ISO3 and pick a result for details.',
      zh: '底图不可用 — 本地检索已启用（ADM0 共 {count} 个国家/地区）。可按名称或 ISO3 搜索并选择结果查看详情。',
      ja: 'ベースマップを利用できません — ローカル検索を有効にしました（ADM0 {count} か国/地域）。名前または ISO3 で検索し、結果を選んで詳細を表示してください。',
      fr: 'Fond de carte indisponible — recherche locale active ({count} pays en ADM0). Recherchez un nom ou un ISO3 et choisissez un résultat pour les détails.',
      ko: '기본 지도를 사용할 수 없습니다 — 로컬 검색이 활성화되었습니다(ADM0 {count}개 국가/지역). 이름 또는 ISO3를 검색하고 결과를 선택해 세부 정보를 확인하세요.',
      pt: 'Mapa base indisponível — pesquisa local ativa ({count} países em ADM0). Pesquise por nome ou ISO3 e escolha um resultado para ver detalhes.',
      de: 'Basiskarte nicht verfügbar — lokale Suche aktiv ({count} Länder auf ADM0). Nach Name oder ISO3 suchen und ein Ergebnis für Details wählen.',
      hi: 'आधार मानचित्र उपलब्ध नहीं — स्थानीय खोज सक्रिय (ADM0 में {count} देश/क्षेत्र)। नाम या ISO3 खोजें और विवरण के लिए परिणाम चुनें।',
      es: 'Mapa base no disponible — búsqueda local activa ({count} países en ADM0). Busque un nombre o ISO3 y elija un resultado para ver detalles.'
    },
    'map.msg.localHigher': {
      en: 'Basemap unavailable — local ADM0 search active ({count} countries). Search names via on-demand lookup or open the community editor at {tag} · {year} for unit details.',
      zh: '底图不可用 — 本地 ADM0 检索已启用（{count} 个国家/地区）。可按需查询名称，或通过社区编辑器链接查看 {tag} · {year} 的单元详情。',
      ja: 'ベースマップを利用できません — ローカル ADM0 検索を有効にしました（{count} か国/地域）。名前はオンデマンド検索するか、{tag} · {year} のコミュニティエディターでユニット詳細を確認してください。',
      fr: 'Fond de carte indisponible — recherche locale ADM0 active ({count} pays). Recherchez les noms à la demande ou ouvrez l’éditeur communautaire à {tag} · {year} pour les détails.',
      ko: '기본 지도를 사용할 수 없습니다 — 로컬 ADM0 검색이 활성화되었습니다({count}개 국가/지역). 이름을 온디맨드로 검색하거나 {tag} · {year} 커뮤니티 편집기에서 단위 세부 정보를 여세요.',
      pt: 'Mapa base indisponível — pesquisa local ADM0 ativa ({count} países). Pesquise nomes sob demanda ou abra o editor comunitário em {tag} · {year} para ver detalhes das unidades.',
      de: 'Basiskarte nicht verfügbar — lokale ADM0-Suche aktiv ({count} Länder). Namen bei Bedarf suchen oder den Community-Editor unter {tag} · {year} für Einheitendetails öffnen.',
      hi: 'आधार मानचित्र उपलब्ध नहीं — स्थानीय ADM0 खोज सक्रिय ({count} देश/क्षेत्र)। नाम ऑन-डिमांड खोजें या {tag} · {year} पर कम्युनिटी संपादक में इकाई विवरण देखें।',
      es: 'Mapa base no disponible — búsqueda local ADM0 activa ({count} países). Busque nombres a pedido o abra el editor comunitario en {tag} · {year} para ver los detalles de las unidades.'
    },
    'map.msg.svgReady': {
      en: 'Map rendering unavailable — showing {year} ADM0 boundaries ({count} countries/regions). Search by name or ISO3 and pick a result for details.',
      zh: '地图渲染不可用 — 已显示 {year} 年 ADM0 边界（共 {count} 个国家/地区）。可按名称或 ISO3 搜索并选择结果查看详情。',
      ja: '地図を描画できません — {year} 年の ADM0 境界を表示しています（{count} か国/地域）。名前または ISO3 で検索し、結果を選んで詳細を表示してください。',
      fr: 'Rendu cartographique indisponible — affichage des limites ADM0 de {year} ({count} pays/régions). Recherchez par nom ou ISO3 et choisissez un résultat pour les détails.',
      ko: '지도를 렌더링할 수 없습니다 — {year} ADM0 경계를 표시합니다({count}개 국가/지역). 이름 또는 ISO3로 검색하고 결과를 선택해 세부 정보를 확인하세요.',
      pt: 'Renderização do mapa indisponível — exibindo limites ADM0 de {year} ({count} países/regiões). Pesquise por nome ou ISO3 e escolha um resultado para detalhes.',
      de: 'Kartendarstellung nicht verfügbar — zeigt ADM0-Grenzen von {year} ({count} Länder/Regionen). Nach Name oder ISO3 suchen und ein Ergebnis für Details wählen.',
      hi: 'मानचित्र प्रदर्शन उपलब्ध नहीं — {year} की ADM0 सीमाएँ दिखाई जा रही हैं ({count} देश/क्षेत्र)। नाम या ISO3 से खोजें और विवरण के लिए परिणाम चुनें।',
      es: 'No se puede renderizar el mapa — mostrando límites ADM0 de {year} ({count} países/regiones). Busque por nombre o ISO3 y elija un resultado para ver detalles.'
    },
    'map.msg.svgHigher': {
      en: 'Map rendering unavailable — showing {year} ADM0 boundaries ({count} countries/regions). {tag} units: use search or the community editor.',
      zh: '地图渲染不可用 — 已显示 {year} 年 ADM0 边界（共 {count} 个国家/地区）。{tag} 单元请使用搜索或社区编辑器查看。',
      ja: '地図を描画できません — {year} 年の ADM0 境界を表示しています（{count} か国/地域）。{tag} ユニットは検索またはコミュニティエディターで確認してください。',
      fr: 'Rendu cartographique indisponible — affichage des limites ADM0 de {year} ({count} pays/régions). Unités {tag} : utilisez la recherche ou l’éditeur communautaire.',
      ko: '지도를 렌더링할 수 없습니다 — {year} ADM0 경계를 표시합니다({count}개 국가/지역). {tag} 단위는 검색 또는 커뮤니티 편집기에서 확인하세요.',
      pt: 'Renderização do mapa indisponível — exibindo limites ADM0 de {year} ({count} países/regiões). Unidades {tag}: use a pesquisa ou o editor comunitário.',
      de: 'Kartendarstellung nicht verfügbar — zeigt ADM0-Grenzen von {year} ({count} Länder/Regionen). {tag}-Einheiten: Suche oder Community-Editor verwenden.',
      hi: 'मानचित्र प्रदर्शन उपलब्ध नहीं — {year} की ADM0 सीमाएँ दिखाई जा रही हैं ({count} देश/क्षेत्र)। {tag} इकाइयाँ: खोज या कम्युनिटी संपादक का उपयोग करें।',
      es: 'No se puede renderizar el mapa — mostrando límites ADM0 de {year} ({count} países/regiones). Unidades {tag}: use la búsqueda o el editor comunitario.'
    },
    'map.msg.adm0Fallback': {
      en: '{tag} unavailable — falling back to {year} ADM0 boundaries ({count} countries/regions). Search {tag} units on demand or open the community editor.',
      zh: '{tag} 不可用 — 已回退显示 {year} 年 ADM0 边界（共 {count} 个国家/地区）。可按需搜索 {tag} 单元或打开社区编辑器。',
      ja: '{tag} を利用できません — {year} 年の ADM0 境界へフォールバックしました（{count} か国/地域）。{tag} ユニットはオンデマンド検索またはコミュニティエディターで確認してください。',
      fr: '{tag} indisponible — repli sur les limites ADM0 de {year} ({count} pays/régions). Recherchez les unités {tag} à la demande ou ouvrez l’éditeur communautaire.',
      ko: '{tag}을(를) 사용할 수 없습니다 — {year} ADM0 경계로 대체했습니다({count}개 국가/지역). {tag} 단위를 온디맨드로 검색하거나 커뮤니티 편집기를 여세요.',
      pt: '{tag} indisponível — exibindo limites ADM0 de {year} como alternativa ({count} países/regiões). Pesquise unidades {tag} sob demanda ou abra o editor comunitário.',
      de: '{tag} nicht verfügbar — Rückfall auf ADM0-Grenzen von {year} ({count} Länder/Regionen). {tag}-Einheiten bei Bedarf suchen oder den Community-Editor öffnen.',
      hi: '{tag} उपलब्ध नहीं — {year} की ADM0 सीमाओं पर लौटा गया ({count} देश/क्षेत्र)। {tag} इकाइयाँ ऑन-डिमांड खोजें या कम्युनिटी संपादक खोलें।',
      es: '{tag} no disponible — se muestran límites ADM0 de {year} ({count} países/regiones). Busque unidades {tag} a pedido o abra el editor comunitario.'
    },
    'map.msg.localLoading': {
      en: 'Basemap unavailable — loading {year} ADM0 boundaries…',
      zh: '底图不可用 — 正在加载 {year} 年 ADM0 边界…',
      ja: 'ベースマップを利用できません — {year} 年の ADM0 境界を読み込んでいます…',
      fr: 'Fond de carte indisponible — chargement des limites ADM0 de {year}…',
      ko: '기본 지도를 사용할 수 없습니다 — {year} ADM0 경계를 불러오는 중…',
      pt: 'Mapa base indisponível — carregando limites ADM0 de {year}…',
      de: 'Basiskarte nicht verfügbar — ADM0-Grenzen von {year} werden geladen…',
      hi: 'आधार मानचित्र उपलब्ध नहीं — {year} की ADM0 सीमाएँ लोड हो रही हैं…',
      es: 'Mapa base no disponible — cargando límites ADM0 de {year}…'
    },
    'map.msg.localFailed': {
      en: 'Basemap unavailable and {year} ADM0 data could not be loaded ({msg}).',
      zh: '底图不可用，且 {year} 年 ADM0 数据无法加载（{msg}）。',
      ja: 'ベースマップを利用できず、{year} 年の ADM0 データも読み込めませんでした（{msg}）。',
      fr: 'Fond de carte indisponible et les données ADM0 de {year} n’ont pas pu être chargées ({msg}).',
      ko: '기본 지도를 사용할 수 없고 {year} ADM0 데이터도 불러오지 못했습니다({msg}).',
      pt: 'Mapa base indisponível e não foi possível carregar os dados ADM0 de {year} ({msg}).',
      de: 'Basiskarte nicht verfügbar und ADM0-Daten von {year} konnten nicht geladen werden ({msg}).',
      hi: 'आधार मानचित्र उपलब्ध नहीं और {year} की ADM0 डेटा लोड नहीं हो सकी ({msg})।',
      es: 'Mapa base no disponible y no se pudieron cargar los datos ADM0 de {year} ({msg}).'
    },
    'map.search.loading': {
      en: 'Searching…', zh: '正在搜索…', ja: '検索中…', fr: 'Recherche…', ko: '검색 중…',
      pt: 'Pesquisando…', de: 'Suche…', hi: 'खोज की जा रही है…', es: 'Buscando…'
    }
  };

  function tr(key, fallback, params) {
    var out = '';
    if (typeof window.t === 'function') {
      try { var v = window.t(key, params); if (typeof v === 'string' && v && v !== key) out = v; } catch (e) { /* 降级 */ }
    }
    if (!out) {
      var row = MAP_LOCAL_TEXTS[key];
      if (row) {
        var lang = 'en';
        try { if (window.GTAMAP_I18N && window.GTAMAP_I18N.getLang) lang = window.GTAMAP_I18N.getLang() || 'en'; } catch (e) { /* ignore */ }
        out = row[lang] || row.en || fallback || key;
      } else {
        out = fallback || key;
      }
    }
    if (params && typeof out === 'string') {
      out = out.replace(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}|\{([A-Za-z0-9_.-]+)\}/g, function (m, a, b) {
        var k = a || b;
        return (params[k] !== undefined && params[k] !== null) ? String(params[k]) : m;
      });
    }
    return out;
  }
  function localizeContinent(code) {
    var key = CONTINENT_KEYS[String(code || '').toLowerCase()];
    var fallback = String(code || '').replace(/_/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); });
    return key ? tr(key, fallback) : fallback;
  }

  function isKnownReadonlyFeature(props, feature) {
    props = props || {};
    var iso = props.iso3 ? String(props.iso3).trim().toUpperCase() : '';
    if (iso === 'CHN' || iso === 'TWN') return true;
    if (props.restricted === true || props.frozen === true || props.editable === false || props.protected === true || props.ambiguous === true) return true;
    var reason = String(props.editable_reason || '');
    if (reason === 'frozen_jurisdiction' || reason === 'protected_geometry' || reason === 'ambiguous_unit_id') return true;
    var gtype = feature && feature.geometry && feature.geometry.type ? String(feature.geometry.type) : '';
    var ptype = String(props.geometry_type || props.geom_type || '');
    if (gtype && gtype !== 'Polygon' && gtype !== 'MultiPolygon') return true;
    if (ptype && ptype !== 'Polygon' && ptype !== 'MultiPolygon') return true;
    return false;
  }

  function buildCommunityUrl(level, year, props, mode) {
    var params = new URLSearchParams();
    params.set('year', String(year));
    params.set('level', String(level));
    var uid = props && props.unit_id ? String(props.unit_id).trim() : '';
    var iso = props && props.iso3 ? String(props.iso3).trim() : '';
    var q = props && props.name ? String(props.name).trim() : '';
    if (mode === 'search' || !uid) {
      if (iso) params.set('iso3', iso);
      if (!q) q = iso;
      if (q) params.set('q', q);
    } else {
      params.set('id', uid);
      if (iso) params.set('iso3', iso);
    }
    return 'community.html?' + params.toString();
  }

  function communityEntryInfo(level, year, props, feature) {
    var uid = props && props.unit_id ? String(props.unit_id).trim() : '';
    if (!uid) {
      return {
        mode: 'search', key: 'community.entry.searchUnit', fallback: 'Search in community editor →',
        url: buildCommunityUrl(level, year, props, 'search')
      };
    }
    if (isKnownReadonlyFeature(props, feature)) {
      return {
        mode: 'view', key: 'community.entry.viewUnit', fallback: 'View in community editor →',
        url: buildCommunityUrl(level, year, props, 'view')
      };
    }
    return {
      mode: 'edit', key: 'community.entry.editUnit', fallback: 'Edit in community editor →',
      url: buildCommunityUrl(level, year, props, 'edit')
    };
  }

  function updateCommunityEntry() {
    if (!el.communityEntry) return;
    el.communityEntry.href = buildCommunityUrl(state.level, state.year, null, 'map');
  }

  var RETRY_DELAY_MS = 8000; // 数据生成中的场景：失败后等待一次再重试（GeoJSON 回退路径）

  var GRADE_COLORS = { A: '#2e7d32', B: '#1565c0', C: '#ef6c00', D: '#c62828' };
  var GRADE_FALLBACK_COLOR = '#8a97a3';
  var GRADE_OPACITY = { A: 0.72, B: 0.6, C: 0.46, D: 0.38 };
  var GRADE_DEFAULT_OPACITY = 0.5;
  var GRADE_MODE_OPACITY = 0.55;
  var MONO_FILL = '#0b6b6b';
  var HIGHLIGHT_COLOR = '#b45309';

  var GRADE_META = { A: 'grade.a.short', B: 'grade.b.short', C: 'grade.c.short', D: 'grade.d.short' };

  /* --------------------------------------------------------------------
     状态
     -------------------------------------------------------------------- */
  var state = {
    level: 'adm0',
    year: 2025,
    colorMode: 'mono',
    reqId: 0,            // 请求令牌：防止慢请求覆盖新选择（GeoJSON 路径）
    map: null,
    mapReady: false,
    degraded: false,     // 底图/WebGL 不可用时的本地搜索降级态
    mode: 'geojson',     // 'pmtiles' | 'geojson'
    fallbackDone: false, // 已回退过，避免循环
    missingContinents: {}, // PMTiles 下未就绪（缺失）的大洲
    basemapAdded: false,
    adm0Fallback: false, // GeoJSON 回退中高一级不可用，正显示同年 ADM0（保留原层级选择）
    vectorUrls: {}       // PMTiles sourceId → 当前 URL（自行记账，判断是否需要 setUrl）
  };
  var fatalKey = '';
  var currentPanel = null;

  var pmtilesLibOk = false;   // pmtiles 库可用且协议注册成功
  var pmtilesIndex = null;    // data/pmtiles/index.json 内容
  var pmtilesIndexPromise = null;
  var vectorWatchdog = null;  // 矢量源加载看门狗 timer
  var basemapWatchdog = null; // 底图/MapLibre load 看门狗（超时进入本地搜索降级）
  var adm2Skip = {};          // 空占位分片（index.json empty_placeholder，无内容，不建 source）

  /** cache[key] = { fc, count, missing, grades, index }（仅 GeoJSON 回退路径使用）
      key 形如 "adm0_2025" / "adm2_2025" */
  var cache = {};

  function cacheKey(level, year) {
    return level === 'adm2' ? 'adm2_' + ADM2_ONLY_YEAR : level + '_' + year;
  }

  /** 实际显示的数据层级：高一级 GeoJSON 不可用而回退同年 ADM0 时仍明确为 ADM0 */
  function displayedLevel() {
    return state.adm0Fallback ? 'adm0' : state.level;
  }

  /* --------------------------------------------------------------------
     小工具
     -------------------------------------------------------------------- */
  function delay(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function escapeHtml(s) {
    if (s === null || s === undefined) return '';
    return String(s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function normGrade(v) {
    var s = v === null || v === undefined ? '' : String(v).trim().toUpperCase();
    return GRADE_COLORS.hasOwnProperty(s) ? s : '';
  }

  function fmtInt(n) {
    var v = Number(n);
    if (!isFinite(v)) return '—';
    try { return new Intl.NumberFormat('zh-CN').format(v); }
    catch (e) { return String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  }

  function fmtArea(v) {
    var n = Number(v);
    if (!isFinite(n) || n <= 0) return '—';
    var s;
    try { s = n.toLocaleString('zh-CN', { maximumFractionDigits: 1 }); }
    catch (e) { s = String(Math.round(n)); }
    return s + ' km²';
  }

  /* ======================================================================
     一、PMTiles 能力检测 / 协议注册 / 路径规约
     ====================================================================== */
  function pmtilesSupported() {
    if (window.__PMTILES_LOAD_FAILED__) return false;                 // map.html 中的脚本失败标记
    if (typeof window.pmtiles === 'undefined' || !window.pmtiles ||
        typeof window.pmtiles.Protocol !== 'function') return false;
    return typeof window.maplibregl !== 'undefined' && typeof maplibregl.addProtocol === 'function';
  }

  /** 注册 pmtiles:// 协议（仅一次，需在 addSource 之前） */
  function registerPmtilesProtocol() {
    try {
      var protocol = new pmtiles.Protocol();            // v3.x API
      maplibregl.addProtocol('pmtiles', protocol.tile);
      return true;
    } catch (err) {
      console.warn('[GTAmap map] pmtiles 协议注册失败 / protocol registration failed:', err);
      return false;
    }
  }

  /** 单文件层（ADM0/ADM1）URL：data/pmtiles/map/adm<level>_<year>.pmtiles */
  function pmtilesUrlFor(level, year) {
    return 'pmtiles://' + PMTILES_BASE + 'adm' + String(level).slice(3) + '_' + year + '.pmtiles';
  }

  /** ADM2 分洲 URL：data/pmtiles/map/adm2_2025_<continent>.pmtiles */
  function pmtilesAdm2Url(continent) {
    return 'pmtiles://' + PMTILES_BASE + 'adm2_2025_' + continent + '.pmtiles';
  }

  /** 读取 index.json（清单：unit_count / zoom / bbox），失败 → 上层回退 GeoJSON */
  function loadPmtilesIndex() {
    if (pmtilesIndexPromise) return pmtilesIndexPromise;
    pmtilesIndexPromise = fetch(PMTILES_INDEX_URL, { cache: 'no-cache' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status + ' · ' + PMTILES_INDEX_URL);
        return res.json();
      })
      .then(function (json) {
        if (!json || !Array.isArray(json.files)) throw new Error('invalid pmtiles index · ' + PMTILES_INDEX_URL);
        pmtilesIndex = json;
        // 空占位分片（如 adm2_2025_other：placeholder 文件不含任何瓦片）不建 source，
        // 否则会被误判为「缺失大洲」，且 pmtiles 库无法解析该占位文件头。
        (json.files || []).forEach(function (f) {
          if (f.level === 'adm2' && (f.empty_placeholder === true || Number(f.unit_count) === 0)) {
            adm2Skip[f.continent] = true;
          }
        });
        return json;
      });
    return pmtilesIndexPromise;
  }

  /** 从 index.json 汇总某层某年的单元数（排除 *_world 副本，剔除缺失大洲） */
  function vectorUnitCount(level, year) {
    if (!pmtilesIndex || !Array.isArray(pmtilesIndex.files)) return null;
    var total = 0;
    pmtilesIndex.files.forEach(function (f) {
      if (f.level !== level) return;
      if (/_world$/.test(String(f.key || ''))) return;          // world 是 2025 的副本，避免重复计数
      if (level === 'adm2') {
        if (state.missingContinents[f.continent]) return;
      } else if (Number(f.year) !== Number(year)) return;
      total += Number(f.unit_count) || 0;
    });
    return total;
  }

  /* ======================================================================
     二、状态条 / Toast
     ====================================================================== */
  function setStatus(kind, text, showRetry) {
    if (!el.status || !el.statusText) return;
    el.status.setAttribute('data-state', kind);
    el.statusText.textContent = text;
    if (el.retry) el.retry.hidden = !showRetry;
  }

  var toastTimer = null;
  function showToast(text) {
    if (!el.toast) return;
    el.toast.textContent = text;
    el.toast.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.hidden = true; }, 6500);
  }

  function showFatal(key) {
    fatalKey = key;
    setStatus('error', tr(key, 'Map unavailable.'), false);
    if (el.shell) el.shell.classList.remove('has-map');
  }

  /* ----------------------------------------------------------------------
     本地搜索/详情降级：不依赖 WebGL、MapLibre load 或外部瓦片
     ---------------------------------------------------------------------- */
  function updateDegradedStatus() {
    if (!state.degraded || state.mapReady) return;
    var g = gazetteer[state.year];
    if (g && g.length) {
      renderDegradedSvg(g, state.year);
      if (state.level === 'adm0') {
        setStatus('error', tr('map.msg.svgReady',
          'Map rendering unavailable — showing {year} ADM0 boundaries ({count} countries/regions). Search by name or ISO3 and pick a result for details.',
          { year: state.year, count: fmtInt(g.length) }), false);
      } else {
        var lv = LEVEL_NAMES[state.level];
        setStatus('error', tr('map.msg.svgHigher',
          'Map rendering unavailable — showing {year} ADM0 boundaries ({count} countries/regions). {tag} units: use search or the community editor.',
          { year: state.year, count: fmtInt(g.length), tag: lv.tag }), false);
      }
      return;
    }
    if (g && !g.length) {
      clearDegradedSvg();
      setStatus('error', tr('map.msg.localFailed',
        'Basemap unavailable and {year} ADM0 data could not be loaded ({msg}).',
        { year: state.year, msg: gazetteerErrors[state.year] || 'ADM0' }), false);
      return;
    }
    clearDegradedSvg();
    setStatus('loading', tr('map.msg.localLoading', 'Basemap unavailable — loading {year} ADM0 boundaries…',
      { year: state.year }), false);
  }

  /* ----------------------------------------------------------------------
     ADM0 GeoJSON（本站优先，R2 后备）→ 可点选 SVG 降级渲染（MapLibre/WebGL 不可用时）
     仅绘制对应年份 ADM0；所有交互与详情面板保持不变。
     ---------------------------------------------------------------------- */
  var svgView = { year: null, items: null };

  function svgHost() {
    var host = document.getElementById('map-svg-fallback');
    if (!host && el.shell) {
      host = document.createElement('div');
      host.id = 'map-svg-fallback';
      host.className = 'map-svg-fallback';
      host.hidden = true;
      el.shell.insertBefore(host, el.map ? el.map.nextSibling : el.shell.firstChild);
    }
    return host;
  }

  function svgRoot() {
    var host = document.getElementById('map-svg-fallback');
    return host ? host.querySelector('svg.map-svg') : null;
  }

  function clearDegradedSvg() {
    var host = document.getElementById('map-svg-fallback');
    if (host) { host.innerHTML = ''; host.hidden = true; }
    if (svgView.year !== null) { svgView.year = null; svgView.items = null; }
  }

  function svgProject(lon, lat) {
    var x = (Number(lon) + 180) / 360 * 1000;
    var y = (90 - Number(lat)) / 180 * 500;
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
  }

  function ringToSvgPath(ring, out) {
    if (!ring || ring.length < 2) return;
    var prevLon = null, prevLat = null;
    for (var i = 0; i < ring.length; i++) {
      var pt = ring[i];
      if (!pt || pt.length < 2) continue;
      var lon = Number(pt[0]), lat = Number(pt[1]);
      if (!isFinite(lon) || !isFinite(lat)) continue;
      var xy = svgProject(lon, lat);
      // 跨 180° 的极点段（如 ATA 环在 (180,-90)↔(-180,-90) 是同一地理点）不应断开重闭，
      // 否则极区会被斜线切出缺口；沿线框底/顶边相连可保留完整极区与来源样式。
      var wrapsDateline = prevLon !== null && Math.abs(lon - prevLon) > 180;
      var atPole = prevLat !== null && Math.abs(prevLat) >= 89.999 && Math.abs(lat) >= 89.999;
      var cmd = (prevLon === null || (wrapsDateline && !atPole)) ? 'M' : 'L';
      out.push(cmd + xy[0] + ' ' + xy[1]);
      prevLon = lon;
      prevLat = lat;
    }
    out.push('Z');
  }

  function geometryToSvgPath(geom) {
    if (!geom) return '';
    var polys = [];
    if (geom.type === 'Polygon') polys = [geom.coordinates];
    else if (geom.type === 'MultiPolygon') polys = geom.coordinates || [];
    else return '';
    var out = [];
    for (var i = 0; i < polys.length; i++) {
      var poly = polys[i];
      if (!poly) continue;
      for (var r = 0; r < poly.length; r++) ringToSvgPath(poly[r], out);
    }
    return out.join(' ');
  }

  function renderDegradedSvg(items, year) {
    var host = svgHost();
    if (!host || !items || !items.length) return;
    if (svgView.year === year && svgView.items === items && svgRoot()) return;
    var parts = [];
    var label = 'ADM0 · ' + year + ' — GTAmap administrative boundaries';
    parts.push('<svg class="map-svg' + (state.colorMode === 'grade' ? ' is-grade' : '') +
      '" viewBox="0 0 1000 500" preserveAspectRatio="xMidYMid meet" role="img" aria-label="' +
      escapeHtml(label) + '">');
    parts.push('<rect class="map-svg-bg" x="0" y="0" width="1000" height="500"></rect>');
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var f = it && it.feature;
      if (!f || !f.geometry) continue;
      var d = geometryToSvgPath(f.geometry);
      if (!d) continue;
      var p = f.properties || {};
      var grade = normGrade(p.conf_grade);
      var attrs = ' data-idx="' + i + '"';
      if (p.unit_id) attrs += ' data-unit-id="' + escapeHtml(p.unit_id) + '"';
      if (p.iso3) attrs += ' data-iso3="' + escapeHtml(p.iso3) + '"';
      if (p.name) attrs += ' data-name="' + escapeHtml(p.name) + '"';
      if (grade) attrs += ' data-grade="' + grade + '"';
      parts.push('<path class="map-svg-country" fill-rule="evenodd"' + attrs + ' d="' + d + '"><title>' +
        escapeHtml(p.name || p.iso3 || '') + '</title></path>');
    }
    parts.push('</svg>');
    host.innerHTML = parts.join('');
    host.hidden = false;
    svgView.year = year;
    svgView.items = items;
    if (el.shell) el.shell.setAttribute('data-map-state', 'degraded');
    updateSvgColorMode();
  }

  function updateSvgColorMode() {
    var svg = svgRoot();
    if (svg) svg.classList.toggle('is-grade', state.colorMode === 'grade');
  }

  function clearSvgSelection() {
    var svg = svgRoot();
    if (!svg) return;
    var prev = svg.querySelectorAll('.map-svg-country.is-selected');
    for (var i = 0; i < prev.length; i++) prev[i].classList.remove('is-selected');
  }

  function highlightSvgFeature(feature) {
    var svg = svgRoot();
    if (!svg) return;
    var props = (feature && feature.properties) ? feature.properties : (feature || {});
    var uid = props.unit_id ? String(props.unit_id) : '';
    var iso = props.iso3 ? String(props.iso3) : '';
    var name = props.name ? String(props.name) : '';
    var paths = svg.querySelectorAll('.map-svg-country');
    var found = null;
    for (var i = 0; i < paths.length; i++) {
      var elp = paths[i];
      if (uid && elp.getAttribute('data-unit-id') === uid) { found = elp; break; }
      if (iso && elp.getAttribute('data-iso3') === iso && (!name || elp.getAttribute('data-name') === name)) { found = elp; break; }
    }
    clearSvgSelection();
    if (found) found.classList.add('is-selected');
  }

  function bindSvgInteractions() {
    if (!el.shell) return;
    el.shell.addEventListener('click', function (ev) {
      if (!state.degraded || state.mapReady || !svgView.items) return;
      var t = ev.target;
      while (t && t !== el.shell && !(t.classList && t.classList.contains('map-svg-country'))) t = t.parentNode;
      if (!t || t === el.shell) return;
      var idx = Number(t.getAttribute('data-idx'));
      var it = svgView.items[idx];
      if (!it || !it.feature) return;
      clearSvgSelection();
      t.classList.add('is-selected');
      showFeaturePanel(it.props || it.feature.properties || {}, 'adm0', svgView.year || state.year, it.feature);
    });
  }

  function enterDegradedMode(reason) {
    if (state.mapReady) return;
    state.degraded = true;
    if (el.shell) {
      el.shell.classList.remove('has-map');
      el.shell.setAttribute('data-map-state', 'degraded');
    }
    if (reason) console.warn('[GTAmap map] entering local search mode:', reason);
    // 降级只加载小体积 ADM0 地名册（~1 MB），不自动下载 ADM1/ADM2 全量 GeoJSON。
    ensureGazetteer(state.year);
    updateDegradedStatus();
  }

  /** 高一层按需查询：SVG 降级或 WebGL GeoJSON 的 ADM0 兜底均保留按需查询/编辑入口 */
  function needsOnDemandSearch(level) {
    return level !== 'adm0' && (state.degraded || state.adm0Fallback);
  }

  /* 降级时更高层按需查询轻量后端（失败/静态站点静默回退到 ADM0 地名册与编辑器链接） */
  var apiSearch = { reqId: 0, key: '', q: '', items: [] };
  function requestCommunitySearch(level, year, q) {
    if (!q || level === 'adm0') return Promise.resolve([]);
    var rid = ++apiSearch.reqId;
    var apiLevel = level === 'adm1' ? 1 : level === 'adm2' ? 2 : 0;
    var key = level + '|' + year;
    var url = '/api/community/units?year=' + encodeURIComponent(String(year)) +
      '&level=' + apiLevel + '&q=' + encodeURIComponent(q) + '&limit=12';
    return fetch(url, { headers: { 'Accept': 'application/json' } })
      .then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
      .then(function (json) {
        var items = [];
        var rows = (json && json.items) || [];
        for (var i = 0; i < rows.length; i++) {
          var row = rows[i] || {};
          if (!row.unit_id) continue;
          var props = {
            unit_id: row.unit_id, iso3: row.iso3 || '', name: row.name || '',
            snapshot_year: row.snapshot_year != null ? row.snapshot_year : year,
            geometry_quality: row.geometry_quality || 'preview'
          };
          if (row.editable === false) props.editable = false;
          if (row.editable_reason) props.editable_reason = row.editable_reason;
          if (row.ambiguous === true) props.ambiguous = true;
          items.push({
            name: String(props.name), iso3: String(props.iso3), level: level,
            year: Number(props.snapshot_year) || year, feature: null, props: props
          });
        }
        if (rid === apiSearch.reqId) {
          apiSearch.key = key; apiSearch.q = q; apiSearch.items = items;
        }
        return items;
      })
      .catch(function () {
        if (rid === apiSearch.reqId) { apiSearch.key = key; apiSearch.q = q; apiSearch.items = []; }
        return [];
      });
  }

  /* ======================================================================
     三、GeoJSON 数据加载（回退路径，原逻辑完整保留）
     ====================================================================== */
  /** ADM0 GeoJSON：始终优先本站 data/web/，R2 仅作后备（搜索与回退共用） */
  function adm0UrlsFor(year) {
    var file = 'global_adm0_' + year + '.geojson';
    return [LOCAL_GEOJSON_BASE + file, R2_GEOJSON_BASE + file];
  }

  function urlsFor(level, year) {
    if (level === 'adm0') return adm0UrlsFor(year);
    if (level === 'adm1') return [GEOJSON_BASE + 'global_adm1_' + year + '.geojson'];
    return CONTINENTS.map(function (c) {
      return { url: GEOJSON_BASE + 'global_adm2_2025_' + c + '.geojson', continent: c };
    });
  }

  /** 校验并返回 FeatureCollection；任何失败都抛错（由上层捕获） */
  function fetchGeoJSON(url) {
    return fetch(url, { cache: 'no-cache' }).then(function (res) {
      if (!res.ok) {
        var err = new Error('HTTP ' + res.status + ' · ' + url);
        err.notFound = res.status === 404;
        throw err;
      }
      return res.json();
    }).then(function (json) {
      if (!json || json.type !== 'FeatureCollection' || !Array.isArray(json.features)) {
        throw new Error('invalid GeoJSON · ' + url);
      }
      return json;
    });
  }

  /** 依次尝试候选 URL，首个成功即返回（本站优先，R2 后备） */
  function fetchGeoJSONFirst(urls) {
    var list = Array.isArray(urls) ? urls : [urls];
    var lastErr = null;
    function step(i) {
      if (i >= list.length) return Promise.reject(lastErr || new Error('GeoJSON unavailable'));
      return fetchGeoJSON(list[i]).catch(function (err) {
        lastErr = err;
        return step(i + 1);
      });
    }
    return step(0);
  }

  /**
   * 单文件层（ADM0/ADM1）：fetch 探测，失败延时重试一次，再失败抛错降级。
   */
  function loadSingle(urls, isRetry) {
    var list = Array.isArray(urls) ? urls : [urls];
    return fetchGeoJSONFirst(list).catch(function (err) {
      if (!isRetry) {
        return delay(RETRY_DELAY_MS).then(function () { return loadSingle(list, true); });
      }
      throw err;
    });
  }

  /**
   * ADM2：分洲并发加载；全部失败时同样重试一次；
   * 部分成功则合并成功部分，并把缺失大洲记入 missing。
   */
  function loadAdm2(isRetry) {
    var jobs = urlsFor('adm2').map(function (item) {
      return fetchGeoJSON(item.url).then(
        function (fc) { return { ok: true, fc: fc, continent: item.continent }; },
        function (err) { return { ok: false, err: err, continent: item.continent, url: item.url }; }
      );
    });
    return Promise.all(jobs).then(function (results) {
      var ok = [], failed = [];
      results.forEach(function (r) { (r.ok ? ok : failed).push(r); });
      if (ok.length === 0) {
        if (!isRetry) return delay(RETRY_DELAY_MS).then(function () { return loadAdm2(true); });
        var e = new Error('HTTP ' + (failed[0] && failed[0].err && failed[0].err.notFound ? '404' : 'error') + ' · all continent files');
        throw e;
      }
      var merged = { type: 'FeatureCollection', features: [] };
      ok.forEach(function (r) {
        for (var i = 0; i < r.fc.features.length; i++) merged.features.push(r.fc.features[i]);
      });
      return { fc: merged, missing: failed.map(function (r) { return r.continent; }) };
    });
  }

  function loadLevel(level, year, isRetry) {
    if (level === 'adm2') return loadAdm2(isRetry);
    return loadSingle(urlsFor(level, year), isRetry).then(function (fc) { return { fc: fc, missing: [] }; });
  }

  /** 汇总各级置信度计数（GeoJSON FeatureCollection） */
  function countGrades(fc) {
    var g = { A: 0, B: 0, C: 0, D: 0, other: 0 };
    var feats = (fc && fc.features) || [];
    for (var i = 0; i < feats.length; i++) {
      var p = feats[i] && feats[i].properties || {};
      var k = normGrade(p.conf_grade);
      if (k) g[k]++; else g.other++;
    }
    return g;
  }

  /** 汇总置信度计数（要素数组 + unit_id 去重，PMTiles 视口估算用） */
  function countGradesOfFeatures(feats) {
    var g = { A: 0, B: 0, C: 0, D: 0, other: 0 };
    var seen = {};
    for (var i = 0; i < feats.length; i++) {
      var p = (feats[i] && feats[i].properties) || {};
      var key = p.unit_id || (String(p.iso3 || '') + '|' + String(p.name || ''));
      if (key && seen[key]) continue;             // 同一单元可能被瓦片边界切碎成多片
      if (key) seen[key] = 1;
      var k = normGrade(p.conf_grade);
      if (k) g[k]++; else g.other++;
    }
    return g;
  }

  /* ======================================================================
     四、地图初始化
     ====================================================================== */
  /** 参考底图（Esri）只作可选增强：在 map load 后叠加，失败/被阻断不影响行政层与交互 */
  function ensureBasemap(map) {
    if (!map || state.basemapAdded) return;
    state.basemapAdded = true;
    try {
      map.addSource('esri', {
        type: 'raster',
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}'],
        tileSize: 256,
        maxzoom: 16,
        attribution: '© Esri · HERE · Garmin · © OpenStreetMap contributors · and the GIS user community'
      });
      map.addLayer({ id: 'esri', type: 'raster', source: 'esri' });
    } catch (err) {
      console.warn('[GTAmap map] Esri 参考底图叠加失败（不影响行政层）:', err);
    }
  }

  function initMap() {
    if (window.__MAPLIBRE_LOAD_FAILED__ || typeof window.maplibregl === 'undefined') {
      showFatal('map.msg.libFail');
      enterDegradedMode('lib');
      return;
    }
    try {
      var map = new maplibregl.Map({
        container: 'map',
        style: {
          version: 8,
          sources: {},
          layers: [
            { id: 'bg', type: 'background', paint: { 'background-color': '#dfe6ec' } }
          ]
        },
        center: [30, 28],
        zoom: 1.4,
        minZoom: 0.8,
        maxZoom: 12,
        attributionControl: { compact: true },
        hash: false
      });
      state.map = map;
      window.GTAMAP_MAP = map; // 调试/自动化测试句柄
      if (basemapWatchdog) clearTimeout(basemapWatchdog);
      basemapWatchdog = setTimeout(function () {
        basemapWatchdog = null;
        if (!state.mapReady) enterDegradedMode('map load timeout');
      }, 4000);

      map.on('error', function (e) {
        // 底图瓦片等运行时错误只记录，不冒泡为未捕获异常
        var msg = e && e.error && e.error.message ? e.error.message : String(e && e.error || e || '');
        if (msg) console.warn('[GTAmap map] runtime:', msg);
        // 矢量瓦片出错（404 / 服务端不支持 Range 等）→ 加速看门狗判定，尽早回退
        if (state.mode === 'pmtiles' && vectorWatchdog && looksLikePmtilesError(msg)) {
          armVectorWatchdog(VECTOR_ERROR_GRACE_MS);
        }
      });

      map.on('idle', function () {
        // 按置信度着色时，图例计数为「当前视口估算」，随视图变化刷新
        if (state.mode !== 'pmtiles' || state.colorMode !== 'grade') return;
        if (legendTimer) clearTimeout(legendTimer);
        legendTimer = setTimeout(refreshLegend, 220);
      });

      map.on('load', function () {
        if (basemapWatchdog) { clearTimeout(basemapWatchdog); basemapWatchdog = null; }
        state.mapReady = true;
        state.degraded = false;
        fatalKey = '';
        clearDegradedSvg();
        if (el.shell) {
          el.shell.classList.add('has-map');
          el.shell.setAttribute('data-map-state', 'normal');
        }
        ensureBasemap(map);
        bindMapEvents(map);
        bootstrapData();
      });
    } catch (err) {
      showFatal('map.msg.initFail');
      enterDegradedMode('map init exception');
      console.warn('[GTAmap map] init failed:', err);
    }
  }

  function looksLikePmtilesError(msg) {
    if (!msg) return false;
    return /pmtiles|Byte Serving|Bad response code|Invalid PMTiles|adm[0-9]_\d{4}|adm2_2025/i.test(msg);
  }

  /* ======================================================================
     五、启动数据：优先 PMTiles，失败回退 GeoJSON
     ====================================================================== */
  var layersBuilt = { data: false, highlight: false, labels: false };

  function bootstrapData() {
    if (pmtilesLibOk && !state.fallbackDone) {
      state.mode = 'pmtiles';
      setStatus('loading', tr('map.msg.tileIndex', 'Loading the vector tile index…'), false);
      loadPmtilesIndex().then(function () {
        buildDataLayers(state.map);
        ensureHighlightLayers(state.map);
        ensureLabelOverlay(state.map);
        selectVector(state.level, state.year);
      }).catch(function (err) {
        console.warn('[GTAmap map] PMTiles 清单不可用，回退 GeoJSON:', err);
        enableGeojsonMode('矢量瓦片清单 index.json 不可用');
      });
      return;
    }
    // 无 pmtiles 库（或已回退过）：走原有 GeoJSON 路径
    enableGeojsonMode(null);
  }

  /** 切到 GeoJSON 模式并建层加载（首次启动与运行期回退共用） */
  function enableGeojsonMode(reason) {
    state.mode = 'geojson';
    state.missingContinents = {};
    disarmVectorWatchdog();
    try {
      buildDataLayers(state.map);
      ensureHighlightLayers(state.map);
      ensureLabelOverlay(state.map);
    } catch (err) {
      console.warn('[GTAmap map] GeoJSON 建层失败:', err);
    }
    if (reason) console.warn('[GTAmap map] 使用 GeoJSON 回退 / fallback:', reason);
    loadData();
  }

  /** 运行期回退：拆除 PMTiles 层与 source，改用 GeoJSON（原逻辑） */
  function fallbackToGeojson(reason) {
    if (state.mode !== 'pmtiles' || state.fallbackDone) return;
    state.fallbackDone = true;
    disarmVectorWatchdog();
    console.warn('[GTAmap map] PMTiles 不可用，回退 GeoJSON / falling back:', reason);

    var map = state.map;
    // 此刻 state.mode 仍为 'pmtiles'，id 工具函数返回的正是 PMTiles 层/源名
    var layerIdsToRemove = [];
    var sourceIdsToRemove = [];
    LEVELS.forEach(function (lvl) {
      layerIdsToRemove = layerIdsToRemove.concat(fillIds(lvl), lineIds(lvl));
      sourceIdsToRemove = sourceIdsToRemove.concat(sourceIds(lvl));
    });
    layerIdsToRemove.forEach(function (id) { removeLayerSafe(map, id); });
    sourceIdsToRemove.forEach(function (id) { removeSourceSafe(map, id); });

    state.vectorUrls = {};
    delete cache[cacheKey(state.level, state.year)]; // 保证回退后重新拉取 GeoJSON
    showToast(tr('map.toast.fallback', 'Vector tiles are unavailable — falling back to GeoJSON.'));
    enableGeojsonMode(reason);
  }

  /* ======================================================================
     六、图层构建（PMTiles / GeoJSON 两套）+ 可见性 + 着色
     ====================================================================== */
  var EMPTY_FC = { type: 'FeatureCollection', features: [] };
  var GRADE_MATCH_KEY = ['upcase', ['to-string', ['get', 'conf_grade']]];

  /** 需要建 source 的 ADM2 大洲（剔除 index.json 标记为空占位的分片） */
  function adm2Continents() {
    return CONTINENTS.filter(function (c) { return !adm2Skip[c]; });
  }

  /** 某层级对应的 source id 列表：PMTiles 下 ADM2 为大洲分片（每洲一个） */
  function sourceIds(level) {
    if (state.mode === 'pmtiles' && level === 'adm2') {
      return adm2Continents().map(function (c) { return ADM2_SRC + c; });
    }
    return ['gta-' + level];
  }

  function fillIds(level) { return sourceIds(level).map(function (s) { return s + '-fill'; }); }
  function lineIds(level) { return sourceIds(level).map(function (s) { return s + '-line'; }); }
  function layerIds(level) { return fillIds(level).concat(lineIds(level)); }

  function fillColorExpr() {
    if (state.colorMode === 'grade') {
      return ['match', GRADE_MATCH_KEY,
        'A', GRADE_COLORS.A, 'B', GRADE_COLORS.B, 'C', GRADE_COLORS.C, 'D', GRADE_COLORS.D,
        GRADE_FALLBACK_COLOR];
    }
    return MONO_FILL;
  }

  function fillOpacityExpr() {
    if (state.colorMode === 'grade') return GRADE_MODE_OPACITY;
    return ['match', GRADE_MATCH_KEY,
      'A', GRADE_OPACITY.A, 'B', GRADE_OPACITY.B, 'C', GRADE_OPACITY.C, 'D', GRADE_OPACITY.D,
      GRADE_DEFAULT_OPACITY];
  }

  function removeLayerSafe(map, id) {
    try { if (map && map.getLayer(id)) map.removeLayer(id); } catch (e) { /* ignore */ }
  }
  function removeSourceSafe(map, id) {
    try { if (map && map.getSource(id)) map.removeSource(id); } catch (e) { /* ignore */ }
  }

  /** 新增的图层放到高亮层之下，保持「数据 < 高亮 < 注记」的叠放顺序 */
  function moveBelowHighlight(map, id) {
    try {
      if (map.getLayer('gta-highlight-fill')) map.moveLayer(id, 'gta-highlight-fill');
    } catch (e) { /* ignore */ }
  }

  /**
   * 建一组 fill + line 图层。
   * sourceLayer：PMTiles 矢量源必填（adm0/adm1/adm2）；GeoJSON 源传 null。
   */
  function addDataLayerPair(map, sourceId, sourceDef, sourceLayer) {
    map.addSource(sourceId, sourceDef);
    var fill = {
      id: sourceId + '-fill',
      type: 'fill',
      source: sourceId,
      paint: {
        'fill-color': fillColorExpr(),
        'fill-opacity': fillOpacityExpr()
      }
    };
    var line = {
      id: sourceId + '-line',
      type: 'line',
      source: sourceId,
      paint: {
        'line-color': state.colorMode === 'grade' ? 'rgba(22, 34, 48, 0.55)' : 'rgba(12, 34, 40, 0.45)',
        'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.4, 5, 0.8, 9, 1.4]
      }
    };
    if (sourceLayer) { fill['source-layer'] = sourceLayer; line['source-layer'] = sourceLayer; }
    map.addLayer(fill);
    map.addLayer(line);
    moveBelowHighlight(map, fill.id);
    moveBelowHighlight(map, line.id);
  }

  /** 按当前模式建数据层 */
  function buildDataLayers(map) {
    if (state.mode === 'pmtiles') {
      ['adm0', 'adm1'].forEach(function (lvl) {
        var sid = 'gta-' + lvl;
        var url = pmtilesUrlFor(lvl, state.year);
        addDataLayerPair(map, sid, { type: 'vector', url: url, maxzoom: PMTILES_MAXZOOM }, lvl);
        state.vectorUrls[sid] = url;
      });
      CONTINENTS.forEach(function (c) {
        if (adm2Skip[c]) return;                      // 空占位分片：无内容，跳过
        var sid = ADM2_SRC + c;
        var url = pmtilesAdm2Url(c);
        addDataLayerPair(map, sid, { type: 'vector', url: url, maxzoom: PMTILES_MAXZOOM }, 'adm2');
        state.vectorUrls[sid] = url;
      });
    } else {
      LEVELS.forEach(function (lvl) {
        addDataLayerPair(map, 'gta-' + lvl, { type: 'geojson', data: EMPTY_FC }, null);
      });
    }
    layersBuilt.data = true;
    applyVisibility();
  }

  /** 选中高亮（独立空 source，点击时写入完整要素几何） */
  function ensureHighlightLayers(map) {
    if (layersBuilt.highlight) return;
    map.addSource('gta-highlight', { type: 'geojson', data: EMPTY_FC });
    map.addLayer({
      id: 'gta-highlight-fill',
      type: 'fill',
      source: 'gta-highlight',
      paint: { 'fill-color': HIGHLIGHT_COLOR, 'fill-opacity': 0.12 }
    });
    map.addLayer({
      id: 'gta-highlight-line',
      type: 'line',
      source: 'gta-highlight',
      paint: { 'line-color': HIGHLIGHT_COLOR, 'line-width': 2.4, 'line-opacity': 0.95 }
    });
    layersBuilt.highlight = true;
  }

  /** 在数据层之上再叠一层地名注记，保证可读性（Esri Light Gray Reference） */
  function ensureLabelOverlay(map) {
    if (layersBuilt.labels) return;
    map.addSource('esri-labels', {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      maxzoom: 16
    });
    map.addLayer({ id: 'esri-labels', type: 'raster', source: 'esri-labels' });
    layersBuilt.labels = true;
  }

  /** 层级可见性（PMTiles 下 ADM2 需同时切换 7 组层） */
  function applyVisibility() {
    if (!state.map || !state.mapReady) return;
    var shown = displayedLevel();
    LEVELS.forEach(function (lvl) {
      var v = lvl === shown ? 'visible' : 'none';
      layerIds(lvl).forEach(function (id) {
        try { state.map.setLayoutProperty(id, 'visibility', v); } catch (e) { /* 层未就绪时忽略 */ }
      });
    });
  }

  function applyColors() {
    updateSvgColorMode();
    if (!state.map || !state.mapReady) return;
    LEVELS.forEach(function (lvl) {
      fillIds(lvl).forEach(function (id) {
        try {
          state.map.setPaintProperty(id, 'fill-color', fillColorExpr());
          state.map.setPaintProperty(id, 'fill-opacity', fillOpacityExpr());
        } catch (e) { /* ignore */ }
      });
      lineIds(lvl).forEach(function (id) {
        try {
          state.map.setPaintProperty(id, 'line-color',
            state.colorMode === 'grade' ? 'rgba(22, 34, 48, 0.55)' : 'rgba(12, 34, 40, 0.45)');
        } catch (e) { /* ignore */ }
      });
    });
    refreshLegend();
  }

  /* ======================================================================
     七、PMTiles 矢量源：加载看门狗 / 层级与年份切换 / 状态条
     ====================================================================== */
  function isSourceReady(sid) {
    var src = state.map && state.map.getSource(sid);
    return !!(src && typeof src.loaded === 'function' && src.loaded());
  }

  function disarmVectorWatchdog() {
    if (vectorWatchdog) { clearTimeout(vectorWatchdog); vectorWatchdog = null; }
  }

  function armVectorWatchdog(ms) {
    disarmVectorWatchdog();
    vectorWatchdog = setTimeout(function () {
      vectorWatchdog = null;
      if (state.mode !== 'pmtiles' || !state.map || !state.mapReady) return;
      var level = state.level;
      var ids = sourceIds(level);
      var notReady = ids.filter(function (id) { return !isSourceReady(id); });
      if (!notReady.length) { onVectorReady(level, state.year); return; }
      if (level === 'adm2' && notReady.length < ids.length) {
        // 部分分洲不可用：沿用 GeoJSON 版语义（提示缺失大洲，显示其余大洲）
        state.missingContinents = {};
        notReady.forEach(function (id) { state.missingContinents[id.slice(ADM2_SRC.length)] = true; });
        onVectorReady(level, state.year);
        return;
      }
      // ADM0/ADM1 不可用，或 ADM2 全部分片失败 → 回退 GeoJSON
      fallbackToGeojson('矢量瓦片加载失败或超时 / vector tiles failed to load: ' + notReady.join(', '));
    }, ms);
  }

  /** 等待若干矢量源就绪（TileJSON 载入完成），超时给 false（失败交由看门狗统一处理） */
  function whenSourcesReady(ids, timeoutMs, cb) {
    var done = false;
    var timer = setTimeout(function () { finish(false); }, timeoutMs);
    function allReady() {
      for (var i = 0; i < ids.length; i++) { if (!isSourceReady(ids[i])) return false; }
      return true;
    }
    function check() { if (!done && allReady()) finish(true); }
    function finish(ok) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (state.map) { state.map.off('sourcedata', check); state.map.off('idle', check); }
      cb(ok);
    }
    state.map.on('sourcedata', check);
    state.map.on('idle', check);
    check();
  }

  /** 等待当前视口的瓦片真正画出来（状态条「加载中」只到此刻为止；超时也放行） */
  function whenTilesReady(ids, timeoutMs, cb) {
    var done = false;
    var timer = setTimeout(finish, timeoutMs);
    var poll = setInterval(function () {
      if (done) return;
      var ok = true;
      for (var i = 0; i < ids.length; i++) {
        try { if (!state.map.isSourceLoaded(ids[i])) { ok = false; break; } }
        catch (e) { ok = false; break; }
      }
      if (ok) finish();
    }, 200);
    function finish() {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearInterval(poll);
      cb();
    }
  }

  /** 年份切换：vector source 原地换 URL（setUrl 内部会重载 TileJSON 并清空瓦片） */
  function updateVectorUrl(level, year) {
    if (state.mode !== 'pmtiles' || level === 'adm2') return;  // ADM2 无年份维度
    var sid = 'gta-' + level;
    var url = pmtilesUrlFor(level, year);
    if (state.vectorUrls[sid] === url) return;                 // 已指向正确文件（重试走 forceReloadVector）
    var src = state.map && state.map.getSource(sid);
    if (!src || typeof src.setUrl !== 'function') return;
    state.vectorUrls[sid] = url;
    src.setUrl(url);
  }

  /** 重试：强制重新加载当前层级的矢量源 */
  function forceReloadVector() {
    var level = state.level;
    state.missingContinents = {};
    if (level !== 'adm2') {
      var sid = 'gta-' + level;
      var src = state.map && state.map.getSource(sid);
      var url = pmtilesUrlFor(level, state.year);
      state.vectorUrls[sid] = url;   // 先记账，避免 selectVector 里再 setUrl 一次
      if (src && typeof src.setUrl === 'function') src.setUrl(url);
    } else {
      adm2Continents().forEach(function (c) {
        var s = state.map && state.map.getSource(ADM2_SRC + c);
        if (s && typeof s.setUrl === 'function') s.setUrl(pmtilesAdm2Url(c));
      });
    }
    selectVector(level, state.year);
  }

  /** 切换/加载矢量数据集（PMTiles 路径） */
  function selectVector(level, year) {
    if (state.mode !== 'pmtiles' || !state.map || !state.mapReady) return;
    updateVectorUrl(level, year);
    applyVisibility();
    clearHighlight();

    var name = LEVEL_NAMES[level];
    setStatus('loading', tr('map.msg.loadingTiles', 'Loading vector tiles · {tag} · {year}…',
      { tag: name.tag, year: year }), false);
    armVectorWatchdog(VECTOR_LOAD_TIMEOUT_MS);
    refreshLegend();

    whenSourcesReady(sourceIds(level), 8000, function (ok) {
      if (!ok || state.mode !== 'pmtiles') return;   // 超时交由看门狗统一处理（含部分缺失）
      // 元数据就绪后再等瓦片画出来，状态条才从「加载中」转为「就绪」
      whenTilesReady(sourceIds(level), 6000, function () {
        if (state.mode !== 'pmtiles') return;
        onVectorReady(level, year);
      });
    });
  }

  /** 矢量源就绪：写状态条（单元数取 index.json 预生成值）+ 刷新图例 */
  function onVectorReady(level, year) {
    if (state.mode !== 'pmtiles') return;
    disarmVectorWatchdog();
    if (level === 'adm2') {
      var missing = {};
      adm2Continents().forEach(function (c) { if (!isSourceReady(ADM2_SRC + c)) missing[c] = true; });
      state.missingContinents = missing;
    }
    var count = vectorUnitCount(level, year);
    var name = LEVEL_NAMES[level];
    var msg = tr('map.msg.ready', '{tag} · {year} · {count} units · vector tiles', {
      tag: name.tag, year: year, count: count === null ? '—' : fmtInt(count)
    });
    var miss = Object.keys(state.missingContinents);
    if (level === 'adm2' && miss.length) {
      setStatus('error', msg + ' · ' + tr('map.msg.missing', 'missing: {list}', {
        list: miss.map(localizeContinent).join(', ')
      }) + ' ' + tr('map.msg.partial', '(Some files are unavailable; remaining areas are shown.)'), true);
    } else {
      setStatus('ok', msg + ' · ' + tr('map.msg.clickHint', 'click for details'), false);
    }
    refreshLegend();
  }

  /* ======================================================================
     八、GeoJSON 数据应用（回退路径）
     ====================================================================== */
  function applyDataset(level, year, entry) {
    if (!state.map || !state.mapReady || state.mode !== 'geojson') return;
    var src = state.map.getSource('gta-' + level);
    if (src && typeof src.setData === 'function') src.setData(entry.fc);

    applyVisibility();
    clearHighlight();
    updateLegend(entry);

    var name = LEVEL_NAMES[level];
    var count = entry.fc.features ? entry.fc.features.length : 0;
    if (state.adm0Fallback && state.level !== 'adm0') {
      var reqName = LEVEL_NAMES[state.level];
      setStatus('error', tr('map.msg.adm0Fallback',
        '{tag} unavailable — falling back to {year} ADM0 boundaries ({count} countries/regions). Search {tag} units on demand or open the community editor.',
        { tag: reqName.tag, year: year, count: fmtInt(count) }), false);
      return;
    }
    var msg = tr('map.msg.readyFeatures', '{tag} · {year} · {count} features', {
      tag: name.tag, year: year, count: fmtInt(count)
    });
    if (entry.missing && entry.missing.length) {
      msg += ' · ' + tr('map.msg.missing', 'missing: {list}', {
        list: entry.missing.map(localizeContinent).join(', ')
      });
      setStatus('error', msg + ' ' + tr('map.msg.partial', '(Some files are unavailable; remaining areas are shown.)'), false);
    } else {
      setStatus('ok', msg + ' · ' + tr('map.msg.clickHint', 'click for details'), false);
    }
  }

  /** GeoJSON 模式切换/失败时清空旧数据源，避免旧年要素按新年被点选 */
  function clearGeojsonSources() {
    if (!state.map || !state.mapReady || state.mode !== 'geojson') return;
    LEVELS.forEach(function (lvl) {
      try {
        var src = state.map.getSource('gta-' + lvl);
        if (src && typeof src.setData === 'function') src.setData(EMPTY_FC);
      } catch (e) { /* ignore */ }
    });
  }

  /**
   * 数据加载总入口：
   * PMTiles 模式 → setUrl 切换；GeoJSON 模式 → fetch + setData（含重试与降级）
   */
  function loadData() {
    if (!state.map || !state.mapReady) {
      state.degraded = true;
      if (el.shell) {
        el.shell.classList.remove('has-map');
        el.shell.setAttribute('data-map-state', 'degraded');
      }
      // 降级只使用小 ADM0 地名册 + 已加载索引；更高层走按需 API 或编辑器链接。
      ensureGazetteer(state.year);
      updateDegradedStatus();
      return;
    }
    if (state.mode === 'pmtiles') { selectVector(state.level, state.year); return; }

    var level = state.level, year = state.year;
    var id = ++state.reqId;
    var name = LEVEL_NAMES[level];

    closePanel();
    clearGeojsonSources();
    setStatus('loading', tr('map.msg.loadingData',
      'Loading {tag} · {year} (global files are large; the first load may take tens of seconds)…',
      { tag: name.tag, year: year }), false);

    function loadEntry(lvl) {
      var key = cacheKey(lvl, year);
      if (cache[key]) return Promise.resolve(cache[key]);
      return loadLevel(lvl, year).then(function (entry) {
        entry.count = entry.fc.features ? entry.fc.features.length : 0;
        entry.grades = countGrades(entry.fc);
        entry.index = null; // 搜索索引惰性构建
        cache[key] = entry;
        return entry;
      });
    }

    // 生产网页层 global_adm1_2025.geojson 约 162 MB：绝不自动整包拉取，直接同年 ADM0 兜底
    var skipLarge = level === 'adm1' && Number(year) === 2025;
    var initial = (level !== 'adm0' && skipLarge)
      ? Promise.resolve(null)
      : loadEntry(level).catch(function (err) {
          if (level === 'adm0') throw err;
          return null; // 更高层不可用 → 交给下方同年 ADM0 兜底
        });

    initial.then(function (entry) {
      if (entry) return { entry: entry, level: level };
      return loadEntry('adm0').then(function (adm0Entry) {
        return { entry: adm0Entry, level: 'adm0' };
      });
    }).then(function (result) {
      if (id !== state.reqId) return; // 期间用户已切换，丢弃
      // 保持 state.level 为原选择层级（按需查询/编辑入口仍指向它），图层与状态明确显示 ADM0 兜底
      state.adm0Fallback = result.level !== level;
      applyDataset(result.level, year, result.entry);
    }).catch(function (err) {
      if (id !== state.reqId) return;
      state.adm0Fallback = false;
      var msg = (err && err.message) ? err.message : String(err);
      setStatus('error', tr('map.msg.dataUnavailable',
        'Data not available ({msg}). Please try again later.', { msg: msg }), true);
    });
  }

  /* ======================================================================
     九、图例（PMTiles 下为视口估算；GeoJSON 下为全量统计）
     ====================================================================== */
  var legendTimer = null;

  function refreshLegend() {
    if (!el.legend || !el.legendList) return;
    if (state.colorMode !== 'grade') { updateLegend(null); return; }   // 单色模式：隐藏图例
    if (state.mode === 'pmtiles') {
      updateLegend({ grades: countGradesOfFeatures(renderedFeatures(state.level)), approx: true });
      return;
    }
    updateLegend(cache[cacheKey(displayedLevel(), state.year)]);
  }

  function updateLegend(entry) {
    if (!el.legend || !el.legendList) return;
    if (state.colorMode !== 'grade') { el.legend.hidden = true; return; }
    el.legend.hidden = false;

    if (el.legendHead) {
      el.legendHead.textContent = (entry && entry.approx)
        ? tr('map.legend.titleInView', 'Confidence (in view)')
        : tr('map.legend.title', 'Confidence');
    }

    var g = (entry && entry.grades) || { A: 0, B: 0, C: 0, D: 0, other: 0 };
    var html = '';
    ['A', 'B', 'C', 'D'].forEach(function (k) {
      html += '<li>' +
        '<span class="map-legend-swatch" style="background:' + GRADE_COLORS[k] + '"></span>' +
        '<span class="map-legend-label">' + k + ' · ' + escapeHtml(tr(GRADE_META[k], GRADE_META[k])) + '</span>' +
        '<span class="map-legend-count">' + fmtInt(g[k]) + '</span></li>';
    });
    if (g.other > 0) {
      html += '<li>' +
        '<span class="map-legend-swatch" style="background:' + GRADE_FALLBACK_COLOR + '"></span>' +
        '<span class="map-legend-label">' + tr('map.legend.other', 'Other') + '</span>' +
        '<span class="map-legend-count">' + fmtInt(g.other) + '</span></li>';
    }
    el.legendList.innerHTML = html;
  }

  /* ======================================================================
     十、矢量要素读取（PMTiles：querySourceFeatures / queryRenderedFeatures）
     ====================================================================== */
  /** 已渲染瓦片中的要素（仅 PMTiles 模式；隐藏的 source 可能尚未加载，返回空） */
  function renderedFeatures(level) {
    var out = [];
    if (state.mode !== 'pmtiles' || !state.map || !state.mapReady) return out;
    sourceIds(level).forEach(function (sid) {
      if (!isSourceReady(sid)) return;
      var feats;
      try { feats = state.map.querySourceFeatures(sid, { sourceLayer: level }); }
      catch (e) { return; }
      for (var i = 0; i < feats.length; i++) out.push(feats[i]);
    });
    return out;
  }

  /**
   * 把瓦片裁剪出的碎片按 unit_id 合并成索引项：
   * 名称/ISO3 取任一碎片，几何取包围盒最大的碎片（跨瓦片单元会被切成多片）。
   */
  function mergedFeatureIndex(level, year) {
    var byId = {};
    var order = [];
    renderedFeatures(level).forEach(function (f) {
      var p = f.properties || {};
      var key = p.unit_id || (String(p.iso3 || '') + '|' + String(p.name || ''));
      if (!key) return;
      var bb = bboxOfFeature(f);
      var area = bb ? (bb[2] - bb[0]) * (bb[3] - bb[1]) : -1;
      var item = byId[key];
      if (!item) {
        byId[key] = {
          name: String(p.name || ''), iso3: String(p.iso3 || ''),
          level: level, year: year, feature: f, props: p, bbox: bb, _area: area
        };
        order.push(key);
        return;
      }
      if (bb) {
        if (!item.bbox) item.bbox = bb.slice();
        else {
          item.bbox[0] = Math.min(item.bbox[0], bb[0]);
          item.bbox[1] = Math.min(item.bbox[1], bb[1]);
          item.bbox[2] = Math.max(item.bbox[2], bb[2]);
          item.bbox[3] = Math.max(item.bbox[3], bb[3]);
        }
      }
      if (area > item._area) { item.feature = f; item._area = area; }  // 取最大的一片做高亮
    });
    return order.map(function (k) { return byId[k]; });
  }

  function renderedFeatureByUnitId(level, unitId) {
    if (!unitId || state.mode !== 'pmtiles') return null;
    var items = mergedFeatureIndex(level, level === 'adm2' ? ADM2_ONLY_YEAR : state.year);
    for (var i = 0; i < items.length; i++) {
      if (items[i].props && items[i].props.unit_id === unitId) return cleanFeature(items[i].feature);
    }
    return null;
  }

  /** queryRenderedFeatures 返回的要素带 layer/source 等附加字段，写入 geojson source 前先净化 */
  function cleanFeature(f) {
    if (!f || !f.geometry) return null;
    var out = { type: 'Feature', properties: f.properties || {}, geometry: f.geometry };
    if (f.id !== undefined) out.id = f.id;
    return out;
  }

  function queryVisible(point) {
    if (!state.map || !state.mapReady) return [];
    var layers = fillIds(displayedLevel()).filter(function (id) { return !!state.map.getLayer(id); });
    if (!layers.length) return [];
    try {
      return state.map.queryRenderedFeatures(point, { layers: layers });
    } catch (e) {
      return [];
    }
  }

  /** 地图事件只绑定一次（层重建不影响） */
  function bindMapEvents(map) {
    map.on('click', onMapClick);
    var rafId = null;
    map.on('mousemove', function (e) {
      if (rafId) return;                     // 逐帧节流：ADM2 有 7 组层，避免每次移动都全量查询
      var point = e.point;
      rafId = requestAnimationFrame(function () {
        rafId = null;
        map.getCanvas().style.cursor = queryVisible(point).length ? 'pointer' : '';
      });
    });
  }

  /* ======================================================================
     十一、点击查询 + 高亮
     ====================================================================== */
  function currentEntry() { return cache[cacheKey(displayedLevel(), state.year)]; }

  function findFeatureByUnitId(entry, unitId) {
    if (!entry || !entry.fc || !unitId) return null;
    var feats = entry.fc.features || [];
    for (var i = 0; i < feats.length; i++) {
      var p = feats[i] && feats[i].properties || {};
      if (p.unit_id === unitId) return feats[i];
    }
    return null;
  }

  function sameFeatureProperties(candidate, selected) {
    var p = candidate || {};
    var s = selected || {};
    if (s.unit_id) return String(p.unit_id || '') === String(s.unit_id);
    return !!(s.iso3 && s.name && String(p.iso3 || '') === String(s.iso3) && String(p.name || '') === String(s.name));
  }

  /** Combine the selected unit's currently loaded vector-tile polygon fragments for export. */
  function mergeVectorFeatureFragments(features, props) {
    var polygons = [];
    var seen = Object.create(null);
    var fallback = null;
    function addPolygon(coords) {
      if (!Array.isArray(coords) || !coords.length) return;
      var key = JSON.stringify(coords);
      if (seen[key]) return;
      seen[key] = true;
      polygons.push(coords);
    }
    (features || []).forEach(function (f) {
      if (!f || !f.geometry) return;
      if (!fallback) fallback = f;
      if (f.geometry.type === 'Polygon') addPolygon(f.geometry.coordinates);
      else if (f.geometry.type === 'MultiPolygon') {
        (f.geometry.coordinates || []).forEach(addPolygon);
      }
    });
    if (!polygons.length) return cleanFeature(fallback);
    var geometry = polygons.length === 1
      ? { type: 'Polygon', coordinates: polygons[0] }
      : { type: 'MultiPolygon', coordinates: polygons };
    return { type: 'Feature', properties: props || (fallback && fallback.properties) || {}, geometry: geometry };
  }

  /** Prefer full GeoJSON already loaded; otherwise export available PMTiles geometry. */
  function featureForSelection(level, props, fallback) {
    var exact = findFeatureByUnitId(currentEntry(), props && props.unit_id);
    if (exact) return cleanFeature(exact);
    if (state.mode === 'pmtiles' && props) {
      var fragments = renderedFeatures(level).filter(function (f) {
        return sameFeatureProperties(f && f.properties, props);
      });
      if (fragments.length) return mergeVectorFeatureFragments(fragments, props);
      var indexed = renderedFeatureByUnitId(level, props.unit_id);
      if (indexed) return indexed;
    }
    return cleanFeature(fallback);
  }

  function safeFilenamePart(value) {
    return String(value || '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64);
  }

  async function downloadSelectedFeature(panel, format, button) {
    if (!panel || !panel.feature || !panel.feature.geometry) {
      showToast(tr('map.feature.downloadError', 'The selected feature could not be downloaded.'));
      return;
    }
    try {
      var feature = cleanFeature(panel.feature);
      feature.properties = Object.assign({}, panel.feature.properties || panel.props || {});
      feature.properties.snapshot_year = panel.year;
      feature.properties.level = panel.level;
      var idPart = safeFilenamePart(panel.props && (panel.props.unit_id || panel.props.iso3 || panel.props.name)) || 'feature';
      var basename = 'gtamap_' + idPart + '_' + panel.level + '_' + panel.year;
      var filename = basename + (format === 'shp' ? '_shp.zip' : '.' + format);
      if (button) { button.disabled = true; button.setAttribute('aria-busy', 'true'); }
      showToast(tr('map.feature.preparing', 'Preparing {format}…', { format: format.toUpperCase() }));
      var blob = await window.GTAMAP_FEATURE_EXPORT.create(feature, format, basename);
      var url = URL.createObjectURL(blob);
      var link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 30000);
      showToast(tr('map.feature.downloaded', 'Downloading {file}.', { file: filename }));
    } catch (err) {
      showToast(tr('map.feature.downloadError', 'The selected feature could not be downloaded.'));
    } finally {
      if (button) { button.disabled = false; button.removeAttribute('aria-busy'); }
    }
  }

  function clearHighlight() {
    clearSvgSelection();
    if (!state.map || !state.mapReady) return;
    try {
      var src = state.map.getSource('gta-highlight');
      if (src) src.setData(EMPTY_FC);
    } catch (e) { /* ignore */ }
  }

  function setHighlight(feature) {
    if (feature) highlightSvgFeature(feature);
    if (!state.map || !state.mapReady || !feature) return;
    try {
      var src = state.map.getSource('gta-highlight');
      if (src) src.setData({ type: 'FeatureCollection', features: [feature] });
    } catch (e) { /* ignore */ }
  }

  function gradeBadgeHtml(grade) {
    var g = normGrade(grade);
    if (!g) return '<span class="badge badge-neutral">' + tr('grade.unknown', 'Unknown') + '</span>';
    return '<span class="badge badge-' + g.toLowerCase() + '">' + g + ' · ' + escapeHtml(tr(GRADE_META[g], '')) + '</span>';
  }

  /** 构建上级名称索引（parent_unit_id → name），仅当前数据集 */
  var parentNames = null;
  var parentKey = '';
  function getParentNames(entry, key) {
    if (parentKey === key && parentNames) return parentNames;
    parentNames = {};
    parentKey = key;
    if (entry && entry.fc && entry.fc.features) {
      entry.fc.features.forEach(function (f) {
        var p = f.properties || {};
        if (p.unit_id) parentNames[p.unit_id] = p.name || '';
      });
    }
    return parentNames;
  }

  function showFeaturePanel(props, level, year, feature) {
    if (!el.panel || !el.panelBody) return;
    currentPanel = { props: props, level: level, year: year, feature: cleanFeature(feature) };
    var name = LEVEL_NAMES[level] || LEVEL_NAMES[state.level];
    var rows = '';

    function row(label, valueHtml) {
      rows += '<div class="map-prop"><dt>' + label + '</dt><dd>' + valueHtml + '</dd></div>';
    }

    el.panelTitle.textContent = props.name || tr('map.panel.unnamed', '(未命名 / unnamed)');

    row(tr('map.row.name', '名称 / Name'), '<strong>' + escapeHtml(props.name || '—') + '</strong>');
    if (props.iso3) row('ISO3', '<span class="tag">' + escapeHtml(props.iso3) + '</span>');
    row(tr('map.row.level', 'Level'), name.tag + ' · ' + tr(name.key, name.tag));
    row(tr('map.row.year', 'Year'), String(year));
    var rawSourceName = String(props.src_name || '').trim();
    var sourceName = rawSourceName;
    if (rawSourceName) {
      var sourceLang = (window.GTAMAP_I18N && typeof window.GTAMAP_I18N.getLang === 'function' && window.GTAMAP_I18N.getLang()) ||
        String(document.documentElement.lang || 'en').split('-')[0].toLowerCase();
      if (window.GTAMAP_SOURCE_I18N && typeof window.GTAMAP_SOURCE_I18N.name === 'function') sourceName = window.GTAMAP_SOURCE_I18N.name(rawSourceName, sourceLang);
      else if (sourceLang !== 'zh' && typeof window.GTAMAP_SOURCE_NAME_EN === 'function') sourceName = window.GTAMAP_SOURCE_NAME_EN(rawSourceName);
    }
    var sourceUrl = String(props.src_url || '').trim();
    var safeSourceUrl = '';
    try {
      var parsedSourceUrl = new URL(sourceUrl);
      if (parsedSourceUrl.protocol === 'http:' || parsedSourceUrl.protocol === 'https:') safeSourceUrl = parsedSourceUrl.href;
    } catch (e) { /* No usable source URL. */ }
    if (sourceName || safeSourceUrl) {
      var sourceHtml = sourceName ? escapeHtml(sourceName) : '';
      if (safeSourceUrl) {
        sourceHtml += (sourceHtml ? ' · ' : '') + '<a href="' + escapeHtml(safeSourceUrl) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(tr('simple.map.sourceLink', 'Source link')) + '</a>';
      }
      row(tr('map.row.source', 'Source'), sourceHtml);
    }
    var mainRows = rows;
    rows = '';

    var area = Number(props.area_km2);
    row(tr('map.row.area', '面积 / Area'), isFinite(area) && area > 0
      ? '<span class="num">' + fmtArea(area) + '</span>' : '—');

    row(tr('map.row.grade', '置信度 / Grade'), gradeBadgeHtml(props.conf_grade));

    if (props.parent_unit_id) {
      var names = getParentNames(currentEntry(), cacheKey(displayedLevel(), state.year));
      var pn = names[props.parent_unit_id];
      row(tr('map.row.parent', 'Parent unit'), pn ? escapeHtml(pn) : '<span class="mono">' + escapeHtml(props.parent_unit_id) + '</span>');
    }

    if (props.unit_id) row('unit_id', '<span class="tag">' + escapeHtml(props.unit_id) + '</span>');

    var detailRows = rows;
    el.panelBody.innerHTML = mainRows;
    var entryInfo = communityEntryInfo(level, year, props, feature);
    var actions = document.createElement('div');
    actions.className = 'map-panel-actions';
    function action(url, label, primary) {
      var link = document.createElement('a');
      link.className = 'btn btn-sm' + (primary ? ' btn-primary' : '');
      link.href = url;
      link.textContent = label;
      actions.appendChild(link);
    }
    if (entryInfo.mode === 'edit') {
      action(entryInfo.url, tr('simple.map.edit', 'Edit'), true);
    } else if (entryInfo.mode === 'search') {
      action(entryInfo.url, tr('simple.map.searchCommunity', 'Search in community'), false);
    }
    if (props.unit_id && String(props.unit_id).trim()) {
      action(buildCommunityUrl(level, year, props, 'view') + '#history', tr('simple.map.history', 'History & sources'), false);
    }
    var iso = String(props.iso3 || '').trim().toUpperCase();
    if (/^[A-Z]{3}$/.test(iso)) {
      action('download.html?iso3=' + encodeURIComponent(iso) + '#countries', tr('simple.map.countryPackage', 'Download country package'), false);
    }
    el.panelBody.appendChild(actions);
    if (currentPanel.feature) {
      var selectedPanel = currentPanel;
      var exportDetails = document.createElement('details');
      exportDetails.className = 'map-feature-details';
      var heading = document.createElement('summary');
      heading.textContent = tr('simple.map.exportFeature', 'Export this feature');
      exportDetails.appendChild(heading);
      var buttons = document.createElement('div');
      buttons.className = 'map-export-formats';
      ['shp', 'gpkg', 'svg', 'geojson'].forEach(function (format) {
        var button = document.createElement('button');
        button.type = 'button'; button.className = 'btn btn-sm map-feature-download';
        button.dataset.exportFormat = format;
        button.textContent = format === 'shp' ? 'SHP (.zip)' : format === 'gpkg' ? 'GPKG' : format === 'svg' ? 'SVG' : 'GeoJSON';
        button.setAttribute('aria-label', tr('map.feature.formatLabel', 'Download as {format}', { format: button.textContent }));
        button.addEventListener('click', function () { downloadSelectedFeature(selectedPanel, format, button); });
        buttons.appendChild(button);
      });
      exportDetails.appendChild(buttons);
      var downloadNote = document.createElement('p');
      downloadNote.className = 'map-feature-download-note';
      downloadNote.textContent = tr('map.feature.downloadNote', 'Export uses web-map geometry. In vector-tile mode it is generalized and may be clipped to loaded tiles; use the country package for full-resolution data.');
      exportDetails.appendChild(downloadNote);
      el.panelBody.appendChild(exportDetails);
      window.GTAMAP_FEATURE_EXPORT.warmup();
    }
    var details = document.createElement('details');
    details.className = 'map-feature-details';
    var summary = document.createElement('summary');
    summary.textContent = tr('simple.map.attributes', 'More attributes');
    details.appendChild(summary);
    var attributes = document.createElement('dl');
    attributes.innerHTML = detailRows; details.appendChild(attributes);
    el.panelBody.appendChild(details);
    el.panel.hidden = false;
  }

  function closePanel() {
    currentPanel = null;
    if (el.panel) el.panel.hidden = true;
    clearHighlight();
  }

  function onMapClick(e) {
    var feats = queryVisible(e.point);
    if (!feats || !feats.length) { closePanel(); return; }

    var hit = feats[0];
    var props = hit.properties || {};
    var level = displayedLevel();
    var year = level === 'adm2' ? ADM2_ONLY_YEAR : state.year;

    // queryRenderedFeatures 返回的是瓦片裁剪几何；优先用完整要素做高亮
    var full = featureForSelection(level, props, hit);
    setHighlight(full);
    showFeaturePanel(props, level, year, full);
  }

  /* ======================================================================
     十二、搜索（国家名 / ISO3 → flyTo）
     ====================================================================== */
  function bboxOfFeature(f) {
    var b = [Infinity, Infinity, -Infinity, -Infinity];
    function walk(c) {
      if (!c) return;
      if (typeof c[0] === 'number') {
        var x = c[0], y = c[1];
        if (x < b[0]) b[0] = x;
        if (y < b[1]) b[1] = y;
        if (x > b[2]) b[2] = x;
        if (y > b[3]) b[3] = y;
        return;
      }
      for (var i = 0; i < c.length; i++) walk(c[i]);
    }
    try { walk(f.geometry && f.geometry.coordinates); } catch (e) { /* ignore */ }
    return isFinite(b[0]) ? b : null;
  }

  /** 惰性构建搜索索引（一次线性扫描，不遍历顶点，代价小；GeoJSON 路径使用） */
  function getSearchIndex(entry, level, year) {
    if (!entry) return [];
    if (entry.index) return entry.index;
    var idx = [];
    var feats = (entry.fc && entry.fc.features) || [];
    for (var i = 0; i < feats.length; i++) {
      var f = feats[i];
      var p = (f && f.properties) || {};
      if (!p.name && !p.iso3) continue;
      idx.push({
        name: String(p.name || ''),
        iso3: String(p.iso3 || ''),
        level: level,
        year: year,
        feature: f,
        props: p
      });
    }
    entry.index = idx;
    return idx;
  }

  /* --- ADM0 搜索底册（PMTiles 模式下惰性拉取小体积 GeoJSON，仅用于全局国家名搜索；
         拉取失败则退化为「当前已渲染要素」搜索，不影响页面其它功能）------------- */
  var gazetteer = {};
  var gazetteerPending = {};
  var gazetteerErrors = {};

  function ensureGazetteer(year) {
    if (gazetteer[year]) return Promise.resolve(gazetteer[year]);
    if (gazetteerPending[year]) return gazetteerPending[year];
    var urls = adm0UrlsFor(year);
    gazetteerPending[year] = fetchGeoJSONFirst(urls).then(function (fc) {
      var idx = [];
      (fc.features || []).forEach(function (f) {
        var p = (f && f.properties) || {};
        if (!p.name && !p.iso3) return;
        idx.push({
          name: String(p.name || ''), iso3: String(p.iso3 || ''),
          level: 'adm0', year: year, feature: f, props: p
        });
      });
      gazetteer[year] = idx;
      gazetteerPending[year] = null;
      if (state.degraded && !state.mapReady) updateDegradedStatus();
      // 底册到位后若搜索框仍有内容，刷新一次结果
      if (el.search && el.search.value.trim()) {
        var q = el.search.value.trim();
        renderSearchResults(searchAll(q), q);
      }
      return idx;
    }).catch(function (err) {
      console.warn('[GTAmap map] 搜索底册不可用（不影响地图）:', err);
      gazetteerErrors[year] = (err && err.message) ? err.message : String(err || '');
      gazetteer[year] = [];
      gazetteerPending[year] = null;
      if (state.degraded && !state.mapReady) updateDegradedStatus();
      if (el.search && el.search.value.trim()) {
        var q = el.search.value.trim();
        renderSearchResults(searchAll(q), q);
      }
      return [];
    });
    return gazetteerPending[year];
  }

  /** 搜索候选：PMTiles → 已渲染要素（当前层级优先）+ ADM0 底册 */
  function vectorSearchCandidates() {
    var items = [];
    items = items.concat(mergedFeatureIndex(state.level, state.level === 'adm2' ? ADM2_ONLY_YEAR : state.year));
    if (gazetteer[state.year]) items = items.concat(gazetteer[state.year]);
    if (state.level !== 'adm0') items = items.concat(mergedFeatureIndex('adm0', state.year));
    return items;
  }

  /** 搜索候选：GeoJSON → 当前层级 + ADM0 兜底（原逻辑） */
  function geojsonSearchCandidates() {
    var items = [];
    var keys = [cacheKey(state.level, state.year), cacheKey('adm0', state.year)];
    for (var ki = 0; ki < keys.length; ki++) {
      var lvl = keys[ki].indexOf('adm2') === 0 ? 'adm2' : keys[ki].split('_')[0];
      var yr = Number(keys[ki].split('_')[1]) || state.year;
      items = items.concat(getSearchIndex(cache[keys[ki]], lvl, yr));
    }
    if (gazetteer[state.year]) items = items.concat(gazetteer[state.year]);
    return items;
  }

  function rankSearch(items, q) {
    var qL = String(q || '').toLowerCase();
    var seen = {};
    var out = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var uid = it.props.unit_id || (it.name + '|' + it.iso3);
      if (seen[uid]) continue;
      seen[uid] = true;
      var nL = it.name.toLowerCase();
      var score = -1;
      if (it.iso3 && it.iso3.toLowerCase() === qL) score = 3;
      else if (qL && nL.indexOf(qL) === 0) score = 2;
      else if (qL && nL.indexOf(qL) !== -1) score = 1;
      else if (it.iso3 && it.iso3.toLowerCase().indexOf(qL) === 0) score = 1;
      if (score < 0) continue;
      it._score = score + (it.level === state.level ? 0.5 : 0); // 当前层级微加权
      out.push(it);
    }
    out.sort(function (a, b) { return b._score - a._score; });
    return out.slice(0, 12);
  }

  /** 跨数据集搜索：当前层级优先，ADM0 兜底 */
  function searchAll(q) {
    var items = state.mode === 'pmtiles' ? vectorSearchCandidates() : geojsonSearchCandidates();
    if (apiSearch.key === state.level + '|' + state.year && apiSearch.q === q && apiSearch.items.length) {
      items = items.concat(apiSearch.items);
    }
    return rankSearch(items, q);
  }

  function renderSearchResults(items, q) {
    if (!el.searchResults) return;
    if (!q) { el.searchResults.hidden = true; el.searchResults.innerHTML = ''; return; }
    if (!items.length) {
      el.searchResults.innerHTML = '<div class="map-search-empty">' +
        escapeHtml(tr('map.search.noMatch', 'No matches for “{q}”', { q: q })) + '</div>';
      el.searchResults.hidden = false;
      return;
    }
    var html = '';
    items.forEach(function (it, i) {
      var meta = LEVEL_NAMES[it.level];
      html += '<button type="button" class="map-search-item' + (i === 0 ? ' is-active' : '') + '" data-idx="' + i + '">' +
        '<span class="s-name">' + escapeHtml(it.name || it.iso3) + '</span>' +
        '<span class="s-tags">' +
        (it.iso3 ? '<span class="s-tag">' + escapeHtml(it.iso3) + '</span>' : '') +
        '<span class="s-tag">' + meta.tag + ' · ' + it.year + '</span>' +
        '</span></button>';
    });
    el.searchResults.innerHTML = html;
    el.searchResults.hidden = false;
    var btns = el.searchResults.querySelectorAll('.map-search-item');
    Array.prototype.forEach.call(btns, function (btn) {
      btn.addEventListener('click', function () {
        var it = items[Number(btn.getAttribute('data-idx'))] || items[0];
        selectSearchResult(it);
      });
    });
  }

  function selectSearchResult(it) {
    if (!it) return;
    if (el.searchResults) el.searchResults.hidden = true;

    var b = it.bbox || bboxOfFeature(it.feature);
    var maxZoom = it.level === 'adm0' ? 7 : it.level === 'adm1' ? 9 : 11;
    if (state.map && state.mapReady) {
      try {
        if (b) {
          state.map.fitBounds(
            new maplibregl.LngLatBounds([b[0], b[1]], [b[2], b[3]]),
            { padding: 42, duration: 1200, maxZoom: maxZoom }
          );
        } else {
          state.map.easeTo({ zoom: Math.max(state.map.getZoom(), maxZoom - 2), duration: 900 });
        }
      } catch (e) { /* ignore */ }
    }

    // 若该单元恰好在当前显示的数据集中，顺便高亮（PMTiles 下用瓦片里的碎片几何）
    var full = featureForSelection(it.level, it.props, it.feature);
    showFeaturePanel(it.props, it.level, it.year, full || it.feature);
    if (full) setHighlight(full);
  }

  function bindSearch() {
    if (!el.search || !el.searchResults) return;
    var timer = null;

    el.search.addEventListener('input', function () {
      var q = el.search.value.trim();
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () {
        if (!q) { renderSearchResults([], ''); return; }
        var reqLevel = state.level, reqYear = state.year;
        ensureGazetteer(state.year); // 始终独立加载本地 ADM0 搜索底册（不依赖 WebGL/瓦片）
        if (needsOnDemandSearch(reqLevel)) {
          requestCommunitySearch(reqLevel, reqYear, q).then(function () {
            if (el.search && el.search.value.trim() === q && state.level === reqLevel && state.year === reqYear) {
              renderSearchResults(searchAll(q), q);
            }
          });
        }
        var items = searchAll(q);
        if (!items.length && gazetteerPending[state.year]) {
          el.searchResults.innerHTML = '<div class="map-search-empty">' +
            escapeHtml(tr('map.search.loading', 'Searching…')) + '</div>';
          el.searchResults.hidden = false;
          return;
        }
        renderSearchResults(items, q);
      }, 140);
    });

    el.search.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        var q = el.search.value.trim();
        if (!q) return;
        var available = searchAll(q);
        if (state.level === 'adm0' && available.length) {
          selectSearchResult(available[0]);
          return;
        }
        var pending = ensureGazetteer(state.year);
        if (needsOnDemandSearch(state.level)) {
          pending = Promise.all([pending, requestCommunitySearch(state.level, state.year, q)]);
        }
        pending.then(function () {
          var items = searchAll(q);
          if (items.length) selectSearchResult(items[0]);
          el.searchResults.hidden = true;
        });
      } else if (ev.key === 'Escape') {
        el.searchResults.hidden = true;
      }
    });

    document.addEventListener('click', function (ev) {
      if (el.searchResults.hidden) return;
      if (el.searchResults.contains(ev.target) || ev.target === el.search) return;
      el.searchResults.hidden = true;
    });
  }

  /* ======================================================================
     十三、工具栏绑定
     ====================================================================== */
  function syncButtons() {
    var levelBtns = document.querySelectorAll('[data-level]');
    Array.prototype.forEach.call(levelBtns, function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-level') === state.level));
    });
    var yearBtns = document.querySelectorAll('[data-year-btn]');
    Array.prototype.forEach.call(yearBtns, function (b) {
      b.setAttribute('aria-pressed', String(Number(b.getAttribute('data-year-btn')) === state.year));
    });
    var colorBtns = document.querySelectorAll('[data-color]');
    Array.prototype.forEach.call(colorBtns, function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-color') === state.colorMode));
    });
  }

  /** 选择变化总入口：处理 ADM2 年份约束，然后加载数据 */
  function setSelection(level, year) {
    if (level === 'adm2' && year !== ADM2_ONLY_YEAR) {
      showToast(tr('map.toast.adm2Only', 'ADM2 is only available for {adm2year} — showing ADM1 ({year}) instead.', {
        adm2year: ADM2_ONLY_YEAR, year: year
      }));
      level = 'adm1';
    }
    state.level = level;
    state.year = year;
    state.adm0Fallback = false;
    syncButtons();
    updateCommunityEntry();
    ensureGazetteer(state.year);
    closePanel();
    if (el.legend && state.colorMode === 'grade') el.legend.hidden = true; // 加载完成后重建
    loadData();
  }

  function bindToolbar() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-level]'), function (b) {
      b.addEventListener('click', function () {
        setSelection(b.getAttribute('data-level'), state.year);
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-year-btn]'), function (b) {
      b.addEventListener('click', function () {
        setSelection(state.level, Number(b.getAttribute('data-year-btn')));
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-color]'), function (b) {
      b.addEventListener('click', function () {
        state.colorMode = b.getAttribute('data-color');
        syncButtons();
        applyColors();
      });
    });

    if (el.toolbarToggle && el.toolbarBody) {
      el.toolbarToggle.addEventListener('click', function () {
        var open = el.toolbarBody.classList.toggle('is-open');
        el.toolbarToggle.setAttribute('aria-expanded', String(open));
        el.toolbarToggle.textContent = open
          ? tr('map.toolbar.hide', '⚙ Hide filters ▴')
          : tr('map.toolbar.toggle', '⚙ Layers & filters ▾');
      });
    }

    if (el.panelClose) el.panelClose.addEventListener('click', closePanel);
    if (el.legendClose) el.legendClose.addEventListener('click', function () {
      if (el.legend) el.legend.hidden = true;
    });
    if (el.retry) el.retry.addEventListener('click', function () {
      if (state.mode === 'pmtiles') { forceReloadVector(); return; } // 强制重新拉取矢量瓦片
      delete cache[cacheKey(state.level, state.year)];              // GeoJSON：强制重新拉取
      loadData();
    });

    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && el.panel && !el.panel.hidden) closePanel();
    });
  }

  /* ======================================================================
     十四、启动
     ====================================================================== */
  function init() {
    updateCommunityEntry();
    if (location.protocol === 'file:') {
      showFatal('map.msg.fileProtocol');
      return; // file:// 下无法 fetch，直接降级
    }
    bindToolbar();
    bindSearch();
    bindSvgInteractions();
    syncButtons();
    if (el.shell) el.shell.setAttribute('data-map-state', 'initializing');
    // 本地 ADM0 搜索底册独立于 WebGL/MapLibre/外部瓦片先启动
    ensureGazetteer(state.year);

    // PMTiles 协议必须在创建地图/添加 source 之前注册
    pmtilesLibOk = pmtilesSupported() && registerPmtilesProtocol();
    if (!pmtilesLibOk) {
      console.warn('[GTAmap map] pmtiles 不可用，使用 GeoJSON 数据源 / using GeoJSON source');
    }
    initMap();
  }

  if (window.GTAMAP_I18N && window.GTAMAP_I18N.onLangChange) {
    window.GTAMAP_I18N.onLangChange(function () {
      if (el.toolbarToggle && el.toolbarBody) {
        var isOpen = el.toolbarBody.classList.contains('is-open');
        el.toolbarToggle.textContent = isOpen
          ? tr('map.toolbar.hide', '⚙ Hide filters ▴')
          : tr('map.toolbar.toggle', '⚙ Layers & filters ▾');
      }
      if (el.legend && !el.legend.hidden) refreshLegend();
      var selectedPanel = currentPanel;
      if (el.search && el.search.value.trim()) {
        renderSearchResults(searchAll(el.search.value.trim()), el.search.value.trim());
      }
      if (state.mapReady) loadData();
      else if (state.degraded) updateDegradedStatus();
      else if (fatalKey) showFatal(fatalKey);
      if (selectedPanel) {
        showFeaturePanel(selectedPanel.props, selectedPanel.level, selectedPanel.year, selectedPanel.feature);
        if (selectedPanel.feature) setHighlight(selectedPanel.feature);
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
