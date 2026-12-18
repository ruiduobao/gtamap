/* ==========================================================================
   GTAmap — 地图浏览页脚本 / Map explorer script
   默认（唯一）渲染路径：EPSG:8857「WGS 84 / Equal Earth Greenwich」原生 Canvas 地图。
     window.GTAMAP_EQUAL_EARTH / GTAMAP_EQUAL_EARTH_GEOMETRY（共享公式与几何）
     window.GTAMAP_EQUAL_EARTH_TILES.configure(index, 'data/equal-earth/v1.1/') + open(urlOrKey)
     window.GTAMAP_EQUAL_EARTH_MAP.create(opts)（无需 WebGL；真实 MapLibre 形状表面）
     索引：assets/data/equal-earth/v1/index.json；合成 URL：
       pmtiles://data/equal-earth/v1.1/<key>.pmtiles
   降级：只用小体积 ADM0 地理预览或 Equal Earth SVG，严禁整拉 ADM1/ADM2 GeoJSON。
   选中/原件用投影副本显示，原始 feature 保持 EPSG:4326（query/导出不变）。
   ========================================================================== */
(function () {
  'use strict';

  /* ======================================================================
     〇、运行模式与常量
     ====================================================================== */
  var PROD_HOSTS = ['gtamapdata.org', 'www.gtamapdata.org'];
  var ON_PRODUCTION = PROD_HOSTS.indexOf(String(window.location.hostname || '').toLowerCase()) !== -1;
  var R2_DATA_BASE = 'https://data.gtamapdata.org/data/packages/v1.1/';
  var LOCAL_GEOJSON_BASE = 'data/web/';
  var R2_GEOJSON_BASE = R2_DATA_BASE + 'web/';
  var GEOJSON_BASE = ON_PRODUCTION
    ? R2_GEOJSON_BASE
    : LOCAL_GEOJSON_BASE;                         // 非 ADM0 的 GeoJSON 回退沿用原路径（生产走 R2）
  var PMTILES_MAXZOOM = 8;                       // 总览瓦片只到 z8，更高缩放由原始精度细节层承接
  var VECTOR_LOAD_TIMEOUT_MS = 12000;            // 矢量源加载看门狗（仅无在途请求时的失败判定超时）
  var VECTOR_ERROR_GRACE_MS = 2500;              // 收到瓦片错误后加速判定
  var VECTOR_PENDING_POLL_MS = 250;              // 超时时仍有在途块请求：保持 loading 短轮询，不把 pending 当 missing
  var VECTOR_PENDING_MAX_WAIT_MS = 60000;        // 明确在途请求的兜底上限（不是把失败超时整体调大）
  var ADM2_SRC = 'gta-adm2-';                    // ADM2 每大洲一个 source：gta-adm2-<continent>
  var DETAIL_SRC = 'gta-detail';                 // 视口原始精度细节层（独立 GeoJSON source）
  var DETAIL_MIN_ZOOM = 7;                       // 达到该缩放后自动请求可见区域原始精度要素
  var DETAIL_MIN_ZOOM_BY_LEVEL = { adm0: 7, adm1: 8, adm2: 8 }; // 总览 z8 上限后即尝试原始细节；过密/超字节由 queryViewport 预检拦截
  var DETAIL_MAX_FEATURES = { adm0: 500, adm1: 800, adm2: 400 }; // 单视口细节要素上限，控制内存
  var DETAIL_QUERY_MAX_BYTES = 24 * 1024 * 1024; // 单次视口 queryViewport 字节预算（底层预检）
  var DETAIL_EXCLUDE_ISO3 = ['CHN', 'TWN', 'IND', 'JPN']; // 自动视口细节排除的政策敏感国家包
  var FILTERED_OVERVIEW_UNIT_IDS = { 'u_90e016649460': true }; // PRI ADM1 错误重复概览
  var ADM1_LEGACY_INDEX_COUNTS = { '2000': 3486, '2010': 3486, '2020': 3476, '2025': 3492 }; // 旧 v1.1 index 原计数
  var ADM1_OVERVIEW_DEDUPE_DELTA = 15; // 旧计数含 15 个重复 ADM1 概览，显示时扣除一次
  var NO_ORIGINAL_UNIT_YEARS = { 'u_90e016649460': { '2000': true, '2010': true } }; // 这些年份不提供/不自动填原件
  var RAW_CACHE_MAX_BYTES = 24 * 1024 * 1024;    // 前端原始精度缓存字节上限
  var DETAIL_SOURCE_MAXZOOM = 18;                // 细节层 source maxzoom（避免 z8 overzoom 上限）
  var MAP_MAX_ZOOM = 18;                         // 地图最大缩放（原为 12）
  var DETAIL_DEBOUNCE_MS = 180;

  /* --------------------------------------------------------------------
     Equal Earth（EPSG:8857）主路径常量
     -------------------------------------------------------------------- */
  var EE_PROJECTION = 'EPSG:8857';
  var EE_CHUNK_BASE = 'data/equal-earth/v1.1/'; // 分块根路径（chunks/<key>/<n>.bin）
  var EE_INDEX_URL = 'assets/data/equal-earth/v1/index.json'; // tracked manifest
  var EE_SCHEME = 'pmtiles://';                  // 合成 native URL 方案（适配器→tiles reader）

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
      en: 'Map rendering unavailable — loading {year} ADM0 boundaries…',
      zh: '地图渲染不可用 — 正在加载 {year} 年 ADM0 边界…',
      ja: '地図を描画できません — {year} 年の ADM0 境界を読み込んでいます…',
      fr: 'Rendu cartographique indisponible — chargement des limites ADM0 de {year}…',
      ko: '지도 렌더링을 사용할 수 없음 — {year} ADM0 경계를 불러오는 중…',
      pt: 'Renderização do mapa indisponível — carregando limites ADM0 de {year}…',
      de: 'Kartendarstellung nicht verfügbar — ADM0-Grenzen von {year} werden geladen…',
      hi: 'मानचित्र प्रदर्शन उपलब्ध नहीं — {year} की ADM0 सीमाएँ लोड हो रही हैं…',
      es: 'No se puede renderizar el mapa — cargando límites ADM0 de {year}…'
    },
    'map.msg.localFailed': {
      en: 'Map rendering unavailable and {year} ADM0 data could not be loaded ({msg}).',
      zh: '地图渲染不可用，且 {year} 年 ADM0 数据无法加载（{msg}）。',
      ja: '地図を描画できず、{year} 年の ADM0 データも読み込めませんでした（{msg}）。',
      fr: 'Rendu cartographique indisponible et les données ADM0 de {year} n’ont pas pu être chargées ({msg}).',
      ko: '지도 렌더링을 사용할 수 없고 {year} ADM0 데이터도 불러오지 못했습니다({msg}).',
      pt: 'Renderização do mapa indisponível e não foi possível carregar os dados ADM0 de {year} ({msg}).',
      de: 'Kartendarstellung nicht verfügbar und ADM0-Daten von {year} konnten nicht geladen werden ({msg}).',
      hi: 'मानचित्र प्रदर्शन उपलब्ध नहीं और {year} की ADM0 डेटा लोड नहीं हो सकी ({msg})।',
      es: 'No se puede renderizar el mapa y no se pudieron cargar los datos ADM0 de {year} ({msg}).'
    },
    'map.search.loading': {
      en: 'Searching…', zh: '正在搜索…', ja: '検索中…', fr: 'Recherche…', ko: '검색 중…',
      pt: 'Pesquisando…', de: 'Suche…', hi: 'खोज की जा रही है…', es: 'Buscando…'
    },
    'map.quality.overview': { en: "Generalized overview", zh: "概化总览", ja: "概略表示", fr: "Aperçu généralisé", ko: "개괄 보기", pt: "Visão generalizada", de: "Generalisierte Übersicht", hi: "सामान्यीकृत अवलोकन", es: "Vista generalizada" },
    'map.quality.full': { en: "Full resolution (in view)", zh: "原始精度（可见区域）", ja: "元の解像度（表示範囲）", fr: "Résolution d’origine (zone visible)", ko: "원본 정밀도(가시 영역)", pt: "Resolução original (área visível)", de: "Originalauflösung (sichtbarer Bereich)", hi: "मूल रिज़ॉल्यूशन (दृश्य क्षेत्र)", es: "Resolución original (área visible)" },
    'map.quality.fullShort': { en: "Full resolution", zh: "原始精度", ja: "元の解像度", fr: "Résolution d’origine", ko: "원본 정밀도", pt: "Resolução original", de: "Originalauflösung", hi: "मूल रिज़ॉल्यूशन", es: "Resolución original" },
    'map.quality.fullSelected': { en: "Full resolution · selected feature", zh: "原始精度 · 所选要素", ja: "元の解像度 · 選択した要素", fr: "Résolution d’origine · entité sélectionnée", ko: "원본 정밀도 · 선택한 요소", pt: "Resolução original · feição selecionada", de: "Originalauflösung · ausgewähltes Objekt", hi: "मूल रिज़ॉल्यूशन · चयनित फ़ीचर", es: "Resolución original · entidad seleccionada" },
    'map.quality.preview': { en: "Generalized preview", zh: "概化预览", ja: "概略プレビュー", fr: "Aperçu généralisé", ko: "개괄 미리보기", pt: "Prévia generalizada", de: "Generalisierte Vorschau", hi: "सामान्यीकृत पूर्वावलोकन", es: "Vista previa generalizada" },
    'map.quality.loading': { en: "Resolving full-resolution geometry…", zh: "正在解析原始精度几何…", ja: "元の解像度のジオメトリを読み込み中…", fr: "Chargement de la géométrie à résolution d’origine…", ko: "원본 정밀도 지오메트리 불러오는 중…", pt: "Carregando geometria em resolução original…", de: "Geometrie in Originalauflösung wird geladen…", hi: "मूल रिज़ॉल्यूशन ज्यामिति लोड हो रही है…", es: "Cargando geometría en resolución original…" },
    'map.quality.unavailable': { en: "Full-resolution geometry unavailable — overview shown", zh: "原始精度几何不可用 — 已显示概化总览", ja: "元の解像度のジオメトリを利用できません — 概略表示を表示中", fr: "Géométrie à résolution d’origine indisponible — aperçu généralisé affiché", ko: "원본 정밀도 지오메트리를 사용할 수 없음 — 개괄 보기 표시 중", pt: "Geometria em resolução original indisponível — visão generalizada exibida", de: "Geometrie in Originalauflösung nicht verfügbar — generalisierte Übersicht wird angezeigt", hi: "मूल रिज़ॉल्यूशन ज्यामिति उपलब्ध नहीं — सामान्यीकृत अवलोकन दिखाया गया", es: "Geometría en resolución original no disponible — se muestra la vista generalizada" },
    'map.quality.rawReady': { en: "Full resolution · {count} features in view", zh: "原始精度 · 视口内 {count} 个要素", ja: "元の解像度 · 表示範囲に {count} 要素", fr: "Résolution d’origine · {count} entités visibles", ko: "원본 정밀도 · 가시 영역 {count}개 요소", pt: "Resolução original · {count} feições na vista", de: "Originalauflösung · {count} Objekte sichtbar", hi: "मूल रिज़ॉल्यूशन · दृश्य में {count} फ़ीचर", es: "Resolución original · {count} entidades visibles" },
    'map.row.geometry': { en: "Geometry", zh: "几何精度", ja: "ジオメトリ精度", fr: "Précision géométrique", ko: "지오메트리 정밀도", pt: "Precisão geométrica", de: "Geometriepräzision", hi: "ज्यामिति सटीकता", es: "Precisión geométrica" },
    'map.row.geometrySource': { en: "Geometry source", zh: "几何来源", ja: "ジオメトリ出典", fr: "Source géométrique", ko: "지오메트리 출처", pt: "Fonte geométrica", de: "Geometriequelle", hi: "ज्यामिति स्रोत", es: "Fuente geométrica" },
    'map.panel.feedback': { en: "Report / submit a clue", zh: "反馈线索", ja: "フィードバック・手がかりを送る", fr: "Signaler / proposer une piste", ko: "피드백·단서 제출", pt: "Enviar feedback / pista", de: "Hinweis melden / einreichen", hi: "फ़ीडबैक / सुराग भेजें", es: "Enviar comentario / pista" },
    'map.feature.downloadNoteFull': { en: "Export uses full-resolution release-package geometry (original coordinates, not clipped).", zh: "导出使用发布包原始精度几何（原始坐标、未裁剪）。", ja: "書き出しには元の解像度のリリースパッケージのジオメトリ（元の座標・非クリップ）を使用します。", fr: "L’export utilise la géométrie à résolution d’origine du paquet de publication (coordonnées d’origine, non découpée).", ko: "내보내기는 배포 패키지의 원본 정밀도 지오메트리(원래 좌표, 잘리지 않음)를 사용합니다.", pt: "A exportação usa geometria em resolução original do pacote de publicação (coordenadas originais, sem recorte).", de: "Der Export verwendet Geometrie in Originalauflösung aus dem Release-Paket (Originalkoordinaten, nicht beschnitten).", hi: "निर्यात रिलीज़ पैकेज की मूल-रिज़ॉल्यूशन ज्यामिति (मूल निर्देशांक, बिना कटी) का उपयोग करता है।", es: "La exportación usa geometría en resolución original del paquete de publicación (coordenadas originales, sin recortes)." },
    'map.feature.downloadNoteLoading': { en: "Resolving full-resolution geometry for export… If unavailable, the generalized preview is used and labeled.", zh: "正在为导出解析原始精度几何…若不可用，将使用并标注概化预览。", ja: "書き出し用の元の解像度のジオメトリを解決中…利用できない場合は概略プレビューを使用し、明示します。", fr: "Chargement de la géométrie à résolution d’origine pour l’export… Si indisponible, l’aperçu généralisé est utilisé et signalé.", ko: "내보내기용 원본 정밀도 지오메트리를 불러오는 중… 사용할 수 없으면 개괄 미리보기를 사용하고 표시합니다.", pt: "Carregando geometria em resolução original para exportação… Se indisponível, a prévia generalizada é usada e sinalizada.", de: "Geometrie in Originalauflösung für den Export wird geladen… Falls nicht verfügbar, wird die generalisierte Vorschau verwendet und gekennzeichnet.", hi: "निर्यात के लिए मूल-रिज़ॉल्यूशन ज्यामिति लोड हो रही है… उपलब्ध न होने पर सामान्यीकृत पूर्वावलोकन का उपयोग और लेबल किया जाएगा।", es: "Cargando geometría en resolución original para la exportación… Si no está disponible, se usa y etiqueta la vista previa generalizada." },
    'map.feature.downloadNotePreview': { en: "Export uses generalized web-map geometry (not full resolution).", zh: "导出使用概化网页几何（非原始精度）。", ja: "書き出しには概化されたウェブ地図のジオメトリを使用します（元の解像度ではありません）。", fr: "L’export utilise la géométrie généralisée de la carte web (pas la résolution d’origine).", ko: "내보내기는 개괄된 웹 지도 지오메트리를 사용합니다(원본 정밀도 아님).", pt: "A exportação usa geometria generalizada do mapa web (não é resolução original).", de: "Der Export verwendet generalisierte Webkarten-Geometrie (nicht Originalauflösung).", hi: "निर्यात सामान्यीकृत वेब-मैप ज्यामिति का उपयोग करता है (मूल रिज़ॉल्यूशन नहीं)।", es: "La exportación usa geometría generalizada del mapa web (no es resolución original)." },
    'map.toast.rawFallback': { en: "Full-resolution geometry is unavailable for this feature; showing/exporting the generalized preview.", zh: "该要素原始精度几何暂不可用；当前显示/导出为概化预览。", ja: "この要素の元の解像度のジオメトリは利用できません。概略プレビューを表示・書き出しします。", fr: "La géométrie à résolution d’origine est indisponible pour cette entité ; affichage/export de l’aperçu généralisé.", ko: "이 요소의 원본 정밀도 지오메트리를 사용할 수 없어 개괄 미리보기를 표시/내보냅니다.", pt: "Geometria em resolução original indisponível para esta feição; exibindo/exportando a prévia generalizada.", de: "Geometrie in Originalauflösung für dieses Objekt nicht verfügbar; generalisierte Vorschau wird angezeigt/exportiert.", hi: "इस फ़ीचर के लिए मूल-रिज़ॉल्यूशन ज्यामिति उपलब्ध नहीं है; सामान्यीकृत पूर्वावलोकन दिखाया/निर्यात किया जा रहा है।", es: "La geometría en resolución original no está disponible para esta entidad; se muestra/exporta la vista previa generalizada." },
    'map.basemap.aria': { en: "Basemap", zh: "底图", ja: "ベースマップ", fr: "Fond de carte", ko: "기본 지도", pt: "Mapa base", de: "Basiskarte", hi: "आधार मानचित्र", es: "Mapa base" },
    'map.policy.globalAdm0': { en: "Global CN_standard original (global ADM0 file)", zh: "全球 CN_standard 原件（全球 ADM0 文件）", ja: "世界 CN_standard 原件（世界 ADM0 ファイル）", fr: "Original mondial CN_standard (fichier ADM0 global)", ko: "전 세계 CN_standard 원본(전 세계 ADM0 파일)", pt: "Original global CN_standard (arquivo ADM0 global)", de: "Globales CN_standard-Original (globale ADM0-Datei)", hi: "वैश्विक CN_standard मूल (वैश्विक ADM0 फ़ाइल)", es: "Original global CN_standard (archivo ADM0 global)" },
    'map.toast.globalAdm0Fallback': { en: "Global CN_standard ADM0 original is unavailable or failed strict validation — showing global overview preview (not a country package).", zh: "全球 CN_standard ADM0 原件不可用或未通过严格校验 — 当前显示全球总览预览（非国家包）。", ja: "世界 CN_standard ADM0 原件が利用できないか厳密検証に失敗しました — 世界概略プレビューを表示中（国別パッケージではありません）。", fr: "L’original ADM0 mondial CN_standard est indisponible ou a échoué à la validation stricte — aperçu mondial affiché (pas un paquet pays).", ko: "전 세계 CN_standard ADM0 원본을 사용할 수 없거나 엄격 검증에 실패했습니다 — 세계 개요 미리보기 표시 중(국가 패키지 아님).", pt: "O original ADM0 global CN_standard está indisponível ou falhou na validação estrita — exibindo prévia global (não é pacote de país).", de: "Globales CN_standard-ADM0-Original nicht verfügbar oder strikte Prüfung fehlgeschlagen — globale Übersichtsvorschau wird angezeigt (kein Länderpaket).", hi: "वैश्विक CN_standard ADM0 मूल उपलब्ध नहीं या सख़्त सत्यापन विफल — वैश्विक अवलोकन पूर्वावलोकन दिखाया जा रहा है (देश पैकेज नहीं)।", es: "El original ADM0 global CN_standard no está disponible o falló la validación estricta — se muestra la vista previa global (no es un paquete país)." },
    'map.row.sourceYear': { en: "Country package snapshot year", zh: "国家包快照年份", ja: "国別パッケージのスナップショット年", fr: "Année d’instantané du paquet pays", ko: "국가 패키지 스냅샷 연도", pt: "Ano do instantâneo do pacote do país", de: "Snapshot-Jahr des Länderpakets", hi: "देश पैकेज स्नैपशॉट वर्ष", es: "Año de instantánea del paquete del país" },
    'map.row.srcVintage': { en: "Actual source year", zh: "实际来源年", ja: "実際の出典年", fr: "Année source réelle", ko: "실제 출처 연도", pt: "Ano de origem real", de: "Tatsächliches Quelljahr", hi: "वास्तविक स्रोत वर्ष", es: "Año de origen real" },
    'map.row.geomOrigin': { en: "Geometry origin", zh: "几何来源标识", ja: "ジオメトリ出典", fr: "Origine géométrique", ko: "지오메트리 출처", pt: "Origem geométrica", de: "Geometrieherkunft", hi: "ज्यामिति मूल", es: "Origen geométrico" },
    'map.row.srcLicense': { en: "Source licence", zh: "来源许可", ja: "出典ライセンス", fr: "Licence source", ko: "출처 라이선스", pt: "Licença de origem", de: "Quelllizenz", hi: "स्रोत लाइसेंस", es: "Licencia de origen" },
    'map.quality.crossYear': { en: "Full resolution · package snapshot {sourceYear} (requested {year})", zh: "原始精度 · 包快照 {sourceYear}（所选 {year}）", ja: "元の解像度 · パッケージ版 {sourceYear}（選択 {year}）", fr: "Résolution d’origine · instantané du paquet {sourceYear} (demandé {year})", ko: "원본 정밀도 · 패키지 스냅샷 {sourceYear}(선택 {year})", pt: "Resolução original · instantâneo do pacote {sourceYear} (pedido {year})", de: "Originalauflösung · Paket-Snapshot {sourceYear} (angefragt {year})", hi: "मूल रिज़ॉल्यूशन · पैकेज स्नैपशॉट {sourceYear} (अनुरोध {year})", es: "Resolución original · instantánea del paquete {sourceYear} (solicitado {year})" },
    'map.year.sourceYearHint': { en: "Requested year {year}; country package snapshot year {sourceYear} (not the actual source year, not necessarily a same-year snapshot).", zh: "所选年份 {year}；国家包快照年份 {sourceYear}（不等于实际来源年，也不一定是同年快照）。", ja: "選択年 {year}、国別パッケージのスナップショット年 {sourceYear}（実際の出典年ではなく、同年スナップショットとは限りません）。", fr: "Année demandée {year} ; année d’instantané du paquet pays {sourceYear} (pas l’année source réelle, pas nécessairement un instantané de la même année).", ko: "선택 연도 {year}; 국가 패키지 스냅샷 연도 {sourceYear}(실제 출처 연도가 아니며 같은 해 스냅샷이 아닐 수 있음).", pt: "Ano solicitado {year}; ano do instantâneo do pacote do país {sourceYear} (não é o ano de origem real nem necessariamente um instantâneo do mesmo ano).", de: "Angefordertes Jahr {year}; Snapshot-Jahr des Länderpakets {sourceYear} (nicht das tatsächliche Quelljahr, nicht zwingend ein Snapshot desselben Jahres).", hi: "अनुरोधित वर्ष {year}; देश पैकेज स्नैपशॉट वर्ष {sourceYear} (वास्तविक स्रोत वर्ष नहीं, और जरूरी नहीं कि उसी वर्ष का स्नैपशॉट हो)।", es: "Año solicitado {year}; año de instantánea del paquete del país {sourceYear} (no es el año de origen real ni necesariamente una instantánea del mismo año)." },
    'map.quality.policyKept': { en: "Global overview kept for policy-sensitive areas — select a unit to view the original package", zh: "政策敏感区域保留全球总览口径 — 选择单元可显式查看国家包原件", ja: "政策的に敏感な地域は世界概略の基準を維持 — 単位を選択するとパッケージ原件を表示", fr: "Vue d’ensemble mondiale conservée pour les zones sensibles — sélectionnez une unité pour voir l’original du paquet", ko: "정책 민감 지역은 세계 개요 기준 유지 — 단위를 선택하면 국가 패키지 원본 표시", pt: "Visão geral global mantida em áreas sensíveis — selecione uma unidade para ver o original do pacote", de: "Globale Übersicht für politisch sensible Gebiete beibehalten — Einheit wählen, um Original aus dem Paket zu sehen", hi: "नीति-संवेदनशील क्षेत्रों में वैश्विक अवलोकन बनाए रखा — मूल पैकेज देखने के लिए इकाई चुनें", es: "Se mantiene la vista general global en zonas sensibles — seleccione una unidad para ver el original del paquete" },
    'map.quality.tooDense': { en: "Zoom in to load full-resolution geometry for this area (overview shown)", zh: "请放大以加载该区域的原始精度几何（当前显示概化总览）", ja: "この地域の元の解像度のジオメトリを読み込むには拡大してください（概略表示中）", fr: "Zoomez pour charger la géométrie à résolution d’origine de cette zone (aperçu affiché)", ko: "이 지역의 원본 정밀도 지오메트리를 불러오려면 확대하세요(개괄 보기 표시 중)", pt: "Amplie para carregar a geometria em resolução original desta área (visão geral exibida)", de: "Zoomen Sie hinein, um die Originalgeometrie dieses Bereichs zu laden (Übersicht wird angezeigt)", hi: "इस क्षेत्र की मूल-रिज़ॉल्यूशन ज्यामिति लोड करने के लिए ज़ूम इन करें (सामान्यीकृत अवलोकन दिखाया गया)", es: "Amplíe para cargar la geometría en resolución original de esta zona (se muestra la vista general)" },
    'map.action.viewOriginal': { en: "View original country package geometry", zh: "查看国家包原始几何", ja: "国別パッケージの元ジオメトリを表示", fr: "Voir la géométrie originale du paquet pays", ko: "국가 패키지 원본 지오메트리 보기", pt: "Ver geometria original do pacote do país", de: "Originalgeometrie aus dem Länderpaket anzeigen", hi: "मूल देश पैकेज ज्यामिति देखें", es: "Ver geometría original del paquete del país" },
    'map.row.policy': { en: "Boundary view", zh: "边界口径", ja: "境界基準", fr: "Référentiel de limites", ko: "경계 기준", pt: "Referência de limites", de: "Grenzreferenz", hi: "सीमा संदर्भ", es: "Referencia de límites" },
    'map.policy.globalOverview': { en: "Global overview policy (CN_standard); country package originals are not auto-substituted", zh: "全球总览口径（CN_standard）；不会自动替换为国家包原件", ja: "世界概略の基準（CN_standard）。国別パッケージ原件へ自動置換しません", fr: "Référentiel de la vue mondiale (CN_standard) ; les originaux des paquets pays ne sont pas remplacés automatiquement", ko: "세계 개요 기준(CN_standard); 국가 패키지 원본으로 자동 대체하지 않음", pt: "Referência da visão global (CN_standard); originais de pacotes de países não são substituídos automaticamente", de: "Referenz der globalen Übersicht (CN_standard); Originale aus Länderpaketen werden nicht automatisch ersetzt", hi: "वैश्विक अवलोकन मानक (CN_standard); देश पैकेज मूल स्वतः प्रतिस्थापित नहीं होते", es: "Referencia de la vista global (CN_standard); los originales de paquetes país no se sustituyen automáticamente" },
    'map.policy.countryNative': { en: "Country package original (country_native) — may differ from global overview policy", zh: "国家包原件（country_native）— 可能与全球总览制图口径不同", ja: "国別パッケージ原件（country_native）— 世界概略の基準と異なる場合があります", fr: "Original du paquet pays (country_native) — peut différer du référentiel mondial", ko: "국가 패키지 원본(country_native) — 세계 개요 기준과 다를 수 있음", pt: "Original do pacote do país (country_native) — pode diferir da referência global", de: "Original aus dem Länderpaket (country_native) — kann von der globalen Übersichtsreferenz abweichen", hi: "मूल देश पैकेज (country_native) — वैश्विक अवलोकन मानक से भिन्न हो सकता है", es: "Original del paquete país (country_native) — puede diferir de la referencia global" },
    'map.toast.policyPreview': { en: "Policy-sensitive feature: showing/exporting the global overview preview. Use “View original country package geometry” to load the original explicitly.", zh: "政策敏感要素：当前显示/导出为全球总览概化预览。如需原件，请点击“查看国家包原始几何”显式加载。", ja: "政策的に敏感な要素：世界概略のプレビューを表示・書き出しします。原件は「国別パッケージの元ジオメトリを表示」で明示的に読み込んでください。", fr: "Entité sensible : affichage/export de l’aperçu mondial. Utilisez « Voir la géométrie originale du paquet pays » pour charger l’original explicitement.", ko: "정책 민감 요소: 세계 개요 미리보기를 표시/내보냅니다. 원본은 “국가 패키지 원본 지오메트리 보기”로 명시적으로 불러오세요.", pt: "Feição sensível: exibindo/exportando a prévia da visão global. Use “Ver geometria original do pacote do país” para carregar o original explicitamente.", de: "Politisch sensibles Objekt: globale Übersichtsvorschau wird angezeigt/exportiert. Original über „Originalgeometrie aus dem Länderpaket anzeigen“ explizit laden.", hi: "नीति-संवेदनशील फ़ीचर: वैश्विक अवलोकन पूर्वावलोकन दिखाया/निर्यात किया जा रहा है। मूल स्पष्ट रूप से लोड करने के लिए “मूल देश पैकेज ज्यामिति देखें” चुनें।", es: "Entidad sensible: se muestra/exporta la vista previa global. Use “Ver geometría original del paquete del país” para cargar el original explícitamente." },
    'map.projection.equalEarth': {
      en: 'Equal Earth (EPSG:8857)', zh: '等面积投影（EPSG:8857）', ja: '等積投影（EPSG:8857）',
      fr: 'Projection équivalente (EPSG:8857)', ko: '등면적 투영(EPSG:8857)', pt: 'Projeção equivalente (EPSG:8857)',
      de: 'Flächentreue Projektion (EPSG:8857)', hi: 'समान क्षेत्र प्रक्षेपण (EPSG:8857)', es: 'Proyección equivalente (EPSG:8857)'
    },
    'map.msg.eeBounded': {
      en: '{tag} unavailable — showing {year} ADM0 overview (full ADM1/ADM2 files are never downloaded).',
      zh: '{tag} 不可用 — 显示 {year} 年 ADM0 总览（绝不整包下载 ADM1/ADM2）。',
      ja: '{tag} を利用できません — {year} 年の ADM0 概覧を表示中（ADM1/ADM2 の全量ファイルはダウンロードしません）。',
      fr: '{tag} indisponible — affichage de la vue ADM0 {year} (les fichiers ADM1/ADM2 complets ne sont jamais téléchargés).',
      ko: '{tag}을(를) 사용할 수 없습니다 — {year} ADM0 개요 표시 중(ADM1/ADM2 전체 파일은 다운로드하지 않음).',
      pt: '{tag} indisponível — exibindo visão ADM0 de {year} (arquivos ADM1/ADM2 completos nunca são baixados).',
      de: '{tag} nicht verfügbar — ADM0-Übersicht {year} wird angezeigt (vollständige ADM1/ADM2-Dateien werden nie geladen).',
      hi: '{tag} उपलब्ध नहीं — {year} ADM0 अवलोकन दिखाया जा रहा है (पूर्ण ADM1/ADM2 फ़ाइलें कभी डाउनलोड नहीं होतीं)।',
      es: '{tag} no disponible — se muestra la vista ADM0 de {year} (los archivos completos ADM1/ADM2 nunca se descargan).'
    },
    'map.msg.eeBoundedAdm0': {
      en: 'Vector tiles unavailable — showing {year} ADM0 overview. Use Retry to reload native vector tiles.',
      zh: '矢量瓦片不可用 — 当前显示 {year} 年 ADM0 概览。点击“重试”可重新加载原生矢量瓦片。',
      ja: 'ベクタータイルを利用できません — {year} 年の ADM0 概覧を表示中です。「再試行」でネイティブベクタータイルを再読み込みできます。',
      fr: 'Tuiles vectorielles indisponibles — affichage de la vue ADM0 {year}. Utilisez « Réessayer » pour recharger les tuiles vectorielles natives.',
      ko: '벡터 타일을 사용할 수 없습니다 — {year} ADM0 개요 표시 중. ‘다시 시도’로 네이티브 벡터 타일을 다시 불러오세요.',
      pt: 'Camadas vetoriais indisponíveis — exibindo visão ADM0 de {year}. Use “Tentar novamente” para recarregar as camadas vetoriais nativas.',
      de: 'Vektorkacheln nicht verfügbar — ADM0-Übersicht {year} wird angezeigt. Über „Erneut versuchen“ native Vektorkacheln neu laden.',
      hi: 'वेक्टर टाइल उपलब्ध नहीं — {year} ADM0 अवलोकन दिखाया जा रहा है। मूल वेक्टर टाइल पुनः लोड करने के लिए “पुनः प्रयास” चुनें।',
      es: 'Teselas vectoriales no disponibles — se muestra la vista ADM0 de {year}. Use «Reintentar» para recargar las teselas vectoriales nativas.'
    },
    'map.msg.eeBoundedAdm0Failed': {
      en: 'Vector tiles unavailable and {year} ADM0 overview could not be loaded. Use Retry to try again.',
      zh: '矢量瓦片不可用，且 {year} 年 ADM0 概览加载失败。点击“重试”重试。',
      ja: 'ベクタータイルを利用できず、{year} 年の ADM0 概覧も読み込めませんでした。「再試行」で再試行してください。',
      fr: 'Tuiles vectorielles indisponibles et la vue ADM0 {year} n’a pas pu être chargée. Utilisez « Réessayer ».',
      ko: '벡터 타일을 사용할 수 없고 {year} ADM0 개요도 불러오지 못했습니다. ‘다시 시도’를 눌러 재시도하세요.',
      pt: 'Camadas vetoriais indisponíveis e a visão ADM0 de {year} não pôde ser carregada. Use “Tentar novamente”.',
      de: 'Vektorkacheln nicht verfügbar und ADM0-Übersicht {year} konnte nicht geladen werden. Über „Erneut versuchen“ erneut probieren.',
      hi: 'वेक्टर टाइल उपलब्ध नहीं और {year} ADM0 अवलोकन भी लोड नहीं हो सका। पुनः प्रयास के लिए “पुनः प्रयास” चुनें।',
      es: 'Teselas vectoriales no disponibles y no se pudo cargar la vista ADM0 de {year}. Use «Reintentar» para volver a intentarlo.'
    },
    'map.msg.eeLevelMissing': {
      en: '{tag} unavailable in this manifest — showing {year} ADM0 overview (other levels are unaffected).',
      zh: '{tag} 在当前清单中不可用 — 显示 {year} 年 ADM0 总览（其余层级不受影响）。',
      ja: '{tag} はこのマニフェストにありません — {year} 年の ADM0 概覧を表示中（他の階層には影響しません）。',
      fr: '{tag} indisponible dans ce manifeste — affichage de la vue ADM0 {year} (les autres niveaux ne sont pas affectés).',
      ko: '{tag}이(가) 이 매니페스트에 없습니다 — {year} ADM0 개요 표시 중(다른 레벨은 영향 없음).',
      pt: '{tag} indisponível neste manifesto — exibindo visão ADM0 de {year} (os outros níveis não são afetados).',
      de: '{tag} in diesem Manifest nicht verfügbar — ADM0-Übersicht {year} wird angezeigt (andere Ebenen bleiben unberührt).',
      hi: '{tag} इस मैनिफ़ेस्ट में उपलब्ध नहीं है — {year} ADM0 अवलोकन दिखाया जा रहा है (अन्य स्तर प्रभावित नहीं हैं)।',
      es: '{tag} no disponible en este manifiesto — se muestra la vista ADM0 de {year} (los otros niveles no se ven afectados).'
    },
    'map.msg.eeSvgUnavailable': {
      en: 'Projection dependencies are unavailable — the map cannot be drawn.',
      zh: '投影依赖不可用 — 无法绘制地图。',
      ja: '投影依存関係が利用できないため、地図を描画できません。',
      fr: 'Les dépendances de projection sont indisponibles — la carte ne peut pas être dessinée.',
      ko: '투영 종속성을 사용할 수 없어 지도를 그릴 수 없습니다.',
      pt: 'As dependências de projeção estão indisponíveis — o mapa não pode ser desenhado.',
      de: 'Projektionsabhängigkeiten sind nicht verfügbar — die Karte kann nicht gezeichnet werden.',
      hi: 'प्रक्षेपण निर्भरताएँ उपलब्ध नहीं हैं — मानचित्र नहीं बनाया जा सकता।',
      es: 'Las dependencias de proyección no están disponibles — no se puede dibujar el mapa.'
    }
  };

  function tr(key, fallback, params) {
    var out = '';
    /* 本页 9 语 pack 优先：MAP_LOCAL_TEXTS 覆盖 map 页 46 个专用键（不含于 i18n.js，
       仅一个 map.basemap.aria 在冻结的 i18n-extra 中且九语一致）。先查本页 pack 可避免
       为这些键调用共享 window.t 触发 missing key 警告；其余键仍走共享 window.t。 */
    var row = MAP_LOCAL_TEXTS[key];
    if (row) {
      var lang = 'en';
      try { if (window.GTAMAP_I18N && window.GTAMAP_I18N.getLang) lang = window.GTAMAP_I18N.getLang() || 'en'; } catch (e) { /* ignore */ }
      out = row[lang] || row.en || fallback || key;
    } else if (typeof window.t === 'function') {
      try { var v = window.t(key, params); if (typeof v === 'string' && v && v !== key) out = v; } catch (e) { /* 降级 */ }
    }
    if (!out) out = fallback || key;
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

  /* --------------------------------------------------------------------
     九语国家名（/assets/data/country-names-i18n.json）：只读展示与搜索，不改原始数据
     -------------------------------------------------------------------- */
  var COUNTRY_NAMES_URL = '/assets/data/country-names-i18n.json';
  var countryNameState = { names: null, pending: null, failed: false };

  function currentUiLang() {
    var code = '';
    try { if (window.GTAMAP_I18N && typeof window.GTAMAP_I18N.getLang === 'function') code = window.GTAMAP_I18N.getLang(); } catch (e) { /* ignore */ }
    if (!code) code = String((document.documentElement && document.documentElement.lang) || 'en');
    code = String(code || 'en').toLowerCase().split('-')[0];
    return /^(en|zh|ja|fr|ko|pt|de|hi|es)$/.test(code) ? code : 'en';
  }

  function loadCountryNames() {
    if (countryNameState.names) return Promise.resolve(countryNameState.names);
    if (countryNameState.failed) return Promise.resolve(null);
    if (countryNameState.pending) return countryNameState.pending;
    /* map.html 在 <head> 提前发起同一请求，减少首屏中文/日文等本地化名称等待。 */
    var early = (typeof window !== 'undefined') ? window.__GTAMAP_COUNTRY_NAMES_PROMISE__ : null;
    var request = (early && typeof early.then === 'function')
      ? early
      : fetch(COUNTRY_NAMES_URL, { cache: 'no-cache' }).then(function (res) {
          if (!res.ok) throw new Error('HTTP ' + res.status + ' · ' + COUNTRY_NAMES_URL);
          return res.json();
        });
    countryNameState.pending = Promise.resolve(request).then(function (json) {
      if (!json || !json.names || typeof json.names !== 'object') throw new Error('invalid country names · ' + COUNTRY_NAMES_URL);
      countryNameState.names = json.names;
      countryNameState.pending = null;
      if (el.search && el.search.value.trim() && el.searchResults && !el.searchResults.hidden) {
        var q = el.search.value.trim();
        renderSearchResults(searchAll(q), q);
      }
      if (currentPanel && normalizeRawLevel(currentPanel.level) === 'adm0') {
        var panel = currentPanel;
        showFeaturePanel(panel.props, panel.level, panel.year, panel.feature, panelMetaFrom(panel));
      }
      if (state.degraded && !state.mapReady) {
        svgView.year = null; // 强制用九语规范名重绘 SVG 标题
        updateDegradedStatus();
      }
      return countryNameState.names;
    }).catch(function (err) {
      countryNameState.pending = null;
      countryNameState.failed = true;
      console.warn('[GTAmap map] country names unavailable:', err);
      if (el.search && el.search.value.trim() && el.searchResults && !el.searchResults.hidden) {
        var q2 = el.search.value.trim();
        renderSearchResults(searchAll(q2), q2);
      }
      if (currentPanel && normalizeRawLevel(currentPanel.level) === 'adm0') {
        var failedPanel = currentPanel;
        showFeaturePanel(failedPanel.props, failedPanel.level, failedPanel.year, failedPanel.feature, panelMetaFrom(failedPanel));
      }
      return null;
    });
    return countryNameState.pending;
  }

  function localizedCountryName(iso3, lang) {
    var iso = String(iso3 || '').trim().toUpperCase();
    if (!iso || !countryNameState.names) return '';
    var row = countryNameState.names[iso];
    if (!row) return '';
    var l = lang || currentUiLang();
    return String(row[l] || row.en || '').trim();
  }

  function localizedFeatureName(props, level) {
    props = props || {};
    var lv = normalizeRawLevel(level);
    if (lv === 'adm0') {
      var loc = localizedCountryName(props.iso3, currentUiLang());
      if (loc) return loc;
    }
    return String(props.name || props.iso3 || '');
  }

  function matchCountryNameQuery(qLower, iso3) {
    if (!qLower || !iso3) return -1;
    var iso = String(iso3).trim().toUpperCase();
    if (!iso) return -1;
    if (qLower === iso.toLowerCase()) return 3.2;
    var row = countryNameState.names && countryNameState.names[iso];
    if (!row) return -1;
    var best = -1;
    for (var k in row) {
      if (!Object.prototype.hasOwnProperty.call(row, k)) continue;
      var n = String(row[k] || '').trim().toLowerCase();
      if (!n) continue;
      if (n === qLower) return 3.2;
      if (n.indexOf(qLower) === 0) best = Math.max(best, 2);
      else if (qLower.length > 3 && n.indexOf(qLower) !== -1) best = Math.max(best, 1);
    }
    return best;
  }

  function searchDisplayName(it) {
    if (!it) return '';
    var lv = normalizeRawLevel(it.level);
    if (lv === 'adm0') {
      var loc = localizedCountryName(it.iso3, currentUiLang());
      if (loc) return loc;
    }
    return String(it.name || it.iso3 || '');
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
    var entry = el.communityEntry;
    if (!entry) {
      // 顶栏 Edit 链接（community.html?...）未带专用 id 时也同步当前 level/year
      try { entry = document.querySelector('.site-nav a.nav-link[href^="community.html?"]'); } catch (e) { entry = null; }
    }
    if (!entry) return;
    entry.href = buildCommunityUrl(state.level, state.year, null, 'map');
  }

  /* --------------------------------------------------------------------
     选中身份持久化 / Selection identity persistence
     打开面板时写入 URL（id/iso3/name + level/year）和 sessionStorage，返回地图
     （浏览器后退，或社区页顶栏的 Map explorer 链接）时恢复同一 unit/level/year。
     -------------------------------------------------------------------- */
  function persistSelectionState() {
    var panel = currentPanel;
    var uid = panel && panel.props && panel.props.unit_id !== undefined && panel.props.unit_id !== null ? String(panel.props.unit_id).trim() : '';
    var iso = panel && panel.props && panel.props.iso3 !== undefined && panel.props.iso3 !== null ? String(panel.props.iso3).trim().toUpperCase() : '';
    var name = panel && panel.props && panel.props.name !== undefined && panel.props.name !== null ? String(panel.props.name).trim() : '';
    var level = panel ? normalizeRawLevel(panel.level) : normalizeRawLevel(state.level);
    var year = panel ? Number(panel.year) : Number(state.year);
    try {
      if (panel && (uid || iso)) {
        sessionStorage.setItem(SELECTION_STORAGE_KEY, JSON.stringify({ unit_id: uid, iso3: iso, name: name, level: level, year: year }));
      } else if (!panel) {
        sessionStorage.removeItem(SELECTION_STORAGE_KEY);
      }
    } catch (e) { /* storage unavailable */ }
    try {
      var sp = new URLSearchParams(window.location.search || '');
      sp.set('level', level);
      sp.set('year', String(year));
      if (panel && (uid || iso)) {
        if (uid) sp.set('id', uid); else sp.delete('id');
        sp.delete('unit_id');
        if (iso) sp.set('iso3', iso); else sp.delete('iso3');
        sp.delete('iso');
        if (name) sp.set('name', name); else sp.delete('name');
      } else {
        sp.delete('id'); sp.delete('unit_id'); sp.delete('iso3'); sp.delete('iso'); sp.delete('name');
      }
      if (window.history && typeof window.history.replaceState === 'function') {
        var q = sp.toString();
        window.history.replaceState(null, '', window.location.pathname + (q ? '?' + q : '') + (window.location.hash || ''));
      }
    } catch (e) { /* history unavailable */ }
  }

  function readInitialSelectionState() {
    var sp;
    try { sp = new URLSearchParams(window.location.search || ''); } catch (e) { sp = new URLSearchParams(); }
    var rawLevel = String(sp.get('level') || '').toLowerCase();
    var rawYear = Number(sp.get('year'));
    var hasExplicitScope = sp.has('level') || sp.has('year');
    var level = LEVELS.indexOf(rawLevel) !== -1 ? rawLevel : null;
    var year = YEARS.indexOf(rawYear) !== -1 ? rawYear : null;
    if (level && year === null && level === 'adm2') year = ADM2_ONLY_YEAR;
    if (level === 'adm2' && year !== null && year !== ADM2_ONLY_YEAR) level = 'adm1';
    if (level) state.level = level;
    if (year !== null) state.year = year;
    var uid = String(sp.get('id') || sp.get('unit_id') || '').trim();
    var iso = String(sp.get('iso3') || sp.get('iso') || '').trim().toUpperCase();
    var name = String(sp.get('name') || '').trim();
    var rec = null;
    if (!uid && !iso && !hasExplicitScope) {
      try {
        var raw = sessionStorage.getItem(SELECTION_STORAGE_KEY);
        if (raw) rec = JSON.parse(raw);
      } catch (e) { rec = null; }
    }
    if (rec && (rec.unit_id || rec.iso3)) {
      var recLevel = normalizeRawLevel(rec.level);
      var recYear = Number(rec.year);
      if (LEVELS.indexOf(recLevel) !== -1) state.level = recLevel;
      if (YEARS.indexOf(recYear) !== -1) state.year = recYear;
      if (state.level === 'adm2' && state.year !== ADM2_ONLY_YEAR) state.level = 'adm1';
      uid = String(rec.unit_id || '').trim();
      iso = String(rec.iso3 || '').trim().toUpperCase();
      if (!name) name = String(rec.name || '').trim();
    }
    if (uid || iso) pendingRestore = { unitId: uid, iso3: iso, name: name, level: state.level, year: state.year };
  }

  function findRestoreItem(pr) {
    if (!pr) return null;
    function matches(item) {
      if (!item) return false;
      var p = item.props || item.properties || {};
      var uid = String(p.unit_id !== undefined && p.unit_id !== null ? p.unit_id : (item.unit_id || '')).trim();
      var iso = String(p.iso3 !== undefined && p.iso3 !== null ? p.iso3 : (item.iso3 || '')).trim().toUpperCase();
      if (pr.unitId) return uid ? uid === pr.unitId : (!!pr.iso3 && iso === pr.iso3);
      return !!pr.iso3 && iso === pr.iso3;
    }
    var lists = [];
    if (gazetteer[pr.year]) lists.push(gazetteer[pr.year]);
    try { if (state.mode === 'pmtiles' || state.mapReady) lists.push(mergedFeatureIndex(pr.level, pr.year)); } catch (e) { /* ignore */ }
    try {
      var entry = cache[cacheKey(pr.level, pr.year)];
      if (entry) lists.push(getSearchIndex(entry, pr.level, pr.year));
    } catch (e) { /* ignore */ }
    for (var i = 0; i < lists.length; i++) {
      var list = lists[i] || [];
      for (var j = 0; j < list.length; j++) {
        if (matches(list[j])) return list[j];
      }
    }
    return null;
  }

  function openRestoredSelection(pr, item) {
    var props = Object.assign({}, (item && item.props) || {}, {});
    var uid = props.unit_id !== undefined && props.unit_id !== null && props.unit_id !== '' ? String(props.unit_id).trim() : (item && item.unit_id) || pr.unitId || '';
    var iso = String((props.iso3 !== undefined && props.iso3 !== null ? props.iso3 : '') || (item && item.iso3) || pr.iso3 || '').trim().toUpperCase();
    if (!props.name) props.name = (item && item.name) || pr.name || iso || '';
    if (uid) props.unit_id = uid; else if (props.unit_id === undefined) props.unit_id = null;
    if (iso) props.iso3 = iso;
    if (props.snapshot_year === undefined || props.snapshot_year === null || props.snapshot_year === '') props.snapshot_year = pr.year;
    var it = {
      name: props.name || '', iso3: props.iso3 || '',
      unit_id: props.unit_id || '',
      level: pr.level, year: pr.level === 'adm2' ? ADM2_ONLY_YEAR : pr.year,
      props: props, feature: (item && item.feature) || null,
      bbox: (item && item.bbox) || null
    };
    selectSearchResult(it);
  }

  function openRestoredFallback(pr) {
    var props = {
      unit_id: pr.unitId || null,
      iso3: String(pr.iso3 || '').trim().toUpperCase(),
      name: pr.name || pr.iso3 || ''
    };
    openSelection(props, pr.level, pr.year, null, 'preview', false, true);
  }

  var restoreWaitTicks = 0;
  function waitPendingRestore() {
    if (!pendingRestore) return;
    if (!(state.mapReady || state.degraded || fatalKey) && restoreWaitTicks++ < 120) {
      setTimeout(waitPendingRestore, 150);
      return;
    }
    var pr = pendingRestore;
    pendingRestore = null;
    var baseSeq = state.selectionSeq;
    var tries = 0;
    function attempt() {
      if (state.selectionSeq !== baseSeq) return; // 用户已自行选择/关闭，不覆盖
      var item = findRestoreItem(pr);
      if (item) { openRestoredSelection(pr, item); return; }
      if (tries++ < 10) { setTimeout(attempt, 250); return; }
      if (state.selectionSeq !== baseSeq) return;
      openRestoredFallback(pr);
    }
    attempt();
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
  /* 图例口径：PMTiles 视窗只含已加载瓦片的显示单位；显式显示「已加载显示单位 / 清单总数」，
     不把低缩放/未加载部分伪装成清单全量（例如 ADM0 243 总、图例合计 235）。 */
  var LEGEND_SCOPE_TEXT = {
    en: 'Confidence · loaded displayed units in view: {loaded} / {total}',
    zh: '置信度 · 当前视图已加载的显示单位：{loaded} / {total}',
    ja: '信頼度 · 表示範囲で読み込んだ表示単位：{loaded} / {total}',
    fr: 'Confiance · unités affichées chargées dans la vue : {loaded} / {total}',
    ko: '신뢰도 · 현재 화면에 로드된 표시 단위: {loaded} / {total}',
    pt: 'Confiança · unidades exibidas carregadas na vista: {loaded} / {total}',
    de: 'Vertrauen · geladene angezeigte Einheiten in der Ansicht: {loaded} / {total}',
    hi: 'विश्वास · दृश्य में लोड की गई प्रदर्शित इकाइयाँ: {loaded} / {total}',
    es: 'Confianza · unidades mostradas cargadas en la vista: {loaded} / {total}'
  };
  function legendScopeText(loaded, total) {
    var lang = currentUiLang();
    var tpl = LEGEND_SCOPE_TEXT[lang] || LEGEND_SCOPE_TEXT.en;
    return tpl.replace('{loaded}', fmtInt(loaded)).replace('{total}', fmtInt(total));
  }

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
    ee: false,           // 是否走 Equal Earth 原生适配器（Canvas，无需 WebGL）
    projection: null,    // 当前投影 EPSG code（EPSG:8857 / EPSG:3857）
    eeIndex: null,       // Equal Earth manifest（已验证 projection）
    eeChunks: null,      // chunk reader 实例
    eeBounded: false,    // 索引/瓦片失败后的有界 ADM0 预览态
    eeBootSeq: 0,        // 原生 bootstrap 代次（取消过期回调/防重入）
    eeBooting: false,    // 原生 manifest configure 进行中
    degraded: false,     // 底图/WebGL 不可用时的本地搜索降级态
    mode: 'geojson',     // 'pmtiles'（原生矢量）| 'geojson'（有界 ADM0 预览）
    missingContinents: {}, // 原生矢量下未就绪（缺失）的大洲
    missingLevels: {},   // manifest 中缺失的层级（不请求、不阻塞当前可用层）
    basemapAdded: false,
    adm0Fallback: false, // GeoJSON 回退中高一级不可用，正显示同年 ADM0（保留原层级选择）
    vectorUrls: {},      // PMTiles sourceId → 当前 URL（自行记账，判断是否需要 setUrl）
    epoch: 0,            // 选择/年份代次：快速切换时丢弃过期异步回调
    basemapModule: false,
    basemapController: null,
    overviewStatus: null, // 总览状态 {kind,text,retry}，供细节质量提示追加
    selectionSeq: 0,
    selectionAbort: null,
    svgBasemap: null,
    rawCache: {},
    rawCacheBytes: 0,
    detail: {
      active: false, pending: false, error: false, policyBlocked: false, tooDense: false,
      level: null, year: null, key: '', bbox: null, count: 0,
      controller: null, token: 0, timer: null
    }
  };
  var fatalKey = '';
  var currentPanel = null;
  var SELECTION_STORAGE_KEY = 'gtmSel';
  var pendingRestore = null;
  /* 同一次打开/导出的原始精度解析复用同一 Promise，并短暂缓存失败结果，
     避免 repeated 点击导出时每次重走网络、重绘面板（高延迟/折叠问题）。 */
  var rawResolveCache = {};
  var RAW_RESOLVE_FAIL_TTL_MS = 20000;

  var pmtilesIndex = null;    // Equal Earth manifest（configure 后的校验来源）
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
     原始精度几何：GTAMAP_RAW_GEOMETRY 外部加载器契约
     queryViewport({level, year, bbox, iso3?, signal?}) -> {type:'FeatureCollection', features, quality:'full', complete?}
     getFeature({unit_id?, iso3?, level, year, signal?}) -> {feature, quality:'full', source}
     level 小写 adm0/adm1/adm2，year 数字，bbox=[west,south,east,north]；
     只有 quality==='full' 才视为发布包原坐标，前端不做任何二次简化/裁剪。
     -------------------------------------------------------------------- */
  function rawLoader() {
    var loader = window.GTAMAP_RAW_GEOMETRY;
    if (!loader || typeof loader.queryViewport !== 'function' || typeof loader.getFeature !== 'function') return null;
    return loader;
  }

  function normalizeRawLevel(level) {
    var lv = String(level || 'adm0').toLowerCase();
    return LEVELS.indexOf(lv) !== -1 ? lv : 'adm0';
  }

  function rawYearFor(level, year) {
    var lv = normalizeRawLevel(level);
    return Number(lv === 'adm2' ? ADM2_ONLY_YEAR : year);
  }

  function isFilteredOverviewUnit(level, props) {
    if (normalizeRawLevel(level) !== 'adm1' || !props) return false;
    return !!FILTERED_OVERVIEW_UNIT_IDS[String(props.unit_id || '').trim()];
  }

  function unitHasNoOriginal(level, year, props) {
    if (normalizeRawLevel(level) !== 'adm1' || !props) return false;
    var rule = NO_ORIGINAL_UNIT_YEARS[String(props.unit_id || '').trim()];
    return !!(rule && rule[String(rawYearFor('adm1', year))]);
  }

  function rawCacheKey(level, year) {
    var lv = normalizeRawLevel(level);
    return lv + '|' + rawYearFor(lv, year);
  }

  function detailMinZoomFor(level) {
    var lv = normalizeRawLevel(level);
    return DETAIL_MIN_ZOOM_BY_LEVEL[lv] || DETAIL_MIN_ZOOM;
  }

  function detailMaxFeaturesFor(level) {
    var lv = normalizeRawLevel(level);
    return DETAIL_MAX_FEATURES[lv] || 600;
  }

  function isPolygonGeometry(geom) {
    return !!(geom && (geom.type === 'Polygon' || geom.type === 'MultiPolygon'));
  }

  /** 全球总览制图口径敏感要素：不自动用国家包原件替换（可显式查看/导出） */
  function isPolicySensitive(props) {
    if (!props) return false;
    var iso = String(props.iso3 || '').trim().toUpperCase();
    if (iso === 'CHN' || iso === 'TWN' || iso === 'IND' || iso === 'JPN') return true;
    var d = props.disputed;
    if (d === true || d === 1 || d === '1' || String(d || '').trim().toLowerCase() === 'true' || String(d || '').trim().toLowerCase() === 'yes') return true;
    var pv = String(props.political_view || props.boundary_view || '').trim().toLowerCase();
    if (pv === 'country_native' || pv === 'country-native' || props.country_native === true) return true;
    return false;
  }

  function makeFullFeature(f) {
    if (!f || !isPolygonGeometry(f.geometry)) return null;
    var props = Object.assign({}, f.properties || {}, { geometry_quality: 'full' });
    var out = { type: 'Feature', properties: props, geometry: f.geometry };
    if (f.id !== undefined) out.id = f.id;
    return out;
  }

  function normalizeViewportResult(res) {
    if (!res || res.quality !== 'full') return null;
    var fc = null;
    if (Array.isArray(res.features)) fc = res;
    else if (res.data && res.data.type === 'FeatureCollection' && Array.isArray(res.data.features)) fc = res.data;
    else if (res.collection && res.collection.type === 'FeatureCollection' && Array.isArray(res.collection.features)) fc = res.collection;
    if (!fc) return null;
    var out = [];
    for (var i = 0; i < fc.features.length; i++) {
      var nf = makeFullFeature(fc.features[i]);
      if (nf) out.push(nf);
    }
    return { type: 'FeatureCollection', features: out };
  }

  function validYearValue(v) {
    var n = Number(v);
    return (isFinite(n) && n >= 1800 && n <= 2200) ? Math.round(n) : null;
  }

  /** 国家包快照年份（sourceYear）仅来自结果 sourceYear 或 properties.snapshot_year；不混同 src_vintage 实际来源年。 */
  function featureSourceYear(feature, requestedYear) {
    var p = (feature && feature.properties) || {};
    return validYearValue(p.snapshot_year) || validYearValue(requestedYear);
  }

  function normalizeFeatureResult(res, requestedYear) {
    if (!res) return null;
    var quality = res.quality;
    if (quality === undefined && res.feature && res.feature.properties && res.feature.properties.geometry_quality === 'full') quality = 'full';
    if (quality !== 'full') return null;
    var rawFeature = res.type === 'Feature' ? res : res.feature;
    var nf = makeFullFeature(rawFeature);
    if (!nf) return null;
    var reqYr = validYearValue(requestedYear);
    var srcYr = validYearValue(res.sourceYear) || validYearValue(res.source_year) ||
      validYearValue(res.feature && res.feature.properties && res.feature.properties.source_year) ||
      featureSourceYear(nf, reqYr);
    return {
      feature: nf,
      quality: 'full',
      source: res.source || res.geometry_source || res.geometrySource || 'release-package',
      requestedYear: reqYr,
      sourceYear: srcYr || reqYr
    };
  }

  function estimateFeatureBytes(feature) {
    var count = 0;
    function walk(c) {
      if (!c) return;
      if (typeof c[0] === 'number') { count++; return; }
      for (var i = 0; i < c.length; i++) walk(c[i]);
    }
    try { walk(feature && feature.geometry && feature.geometry.coordinates); } catch (e) { /* ignore */ }
    var propLen = 0;
    try { propLen = JSON.stringify((feature && feature.properties) || {}).length * 2; } catch (e) { propLen = 256; }
    return count * 16 + propLen + 96;
  }

  function removeRawCacheEntry(c, entry) {
    if (!c || !entry) return;
    var idx = c.list.indexOf(entry);
    if (idx !== -1) c.list.splice(idx, 1);
    if (entry.unitId && c.byUnit[entry.unitId] === entry) delete c.byUnit[entry.unitId];
    var b = entry.bytes || 0;
    c.bytes = Math.max(0, (c.bytes || 0) - b);
    state.rawCacheBytes = Math.max(0, (state.rawCacheBytes || 0) - b);
  }

  function pruneRawCache() {
    var guard = 0;
    while (state.rawCacheBytes > RAW_CACHE_MAX_BYTES && guard++ < 10000) {
      var oldestKey = null, oldest = null, oldestAt = null;
      var keys = Object.keys(state.rawCache);
      for (var i = 0; i < keys.length; i++) {
        var c = state.rawCache[keys[i]];
        if (!c || !c.list || !c.list.length) continue;
        var first = c.list[0];
        if (!oldest) { oldestKey = keys[i]; oldest = first; }
        // lists preserve insertion order; prune globally by scanning first entries round-robin
        removeRawCacheEntry(c, first);
        break;
      }
      if (!oldest) break;
    }
  }

  function clearViewportRawCache() {
    var keys = Object.keys(state.rawCache);
    for (var k = 0; k < keys.length; k++) {
      var c = state.rawCache[keys[k]];
      if (!c || !c.list || !c.list.length) continue;
      for (var i = c.list.length - 1; i >= 0; i--) {
        if (c.list[i] && c.list[i].scope === 'viewport') removeRawCacheEntry(c, c.list[i]);
      }
    }
  }

  function cacheRawFeatures(level, year, features, opts) {
    opts = opts || {};
    var lv = normalizeRawLevel(level);
    var ry = rawYearFor(lv, year);
    var key = rawCacheKey(lv, ry);
    var c = state.rawCache[key];
    if (!c) c = state.rawCache[key] = { byUnit: {}, list: [], bytes: 0 };
    var scope = opts.scope || 'selection';
    var source = opts.source || null;
    for (var i = 0; i < (features || []).length; i++) {
      var f = features[i];
      if (!f || !f.geometry) continue;
      var p = f.properties || {};
      var uid = p.unit_id ? String(p.unit_id) : '';
      var iso = String(p.iso3 || '').trim().toUpperCase();
      var srcYear = validYearValue(opts.sourceYear);
      if (srcYear === null) srcYear = featureSourceYear(f, ry);
      var bytes = estimateFeatureBytes(f);
      if (bytes > RAW_CACHE_MAX_BYTES) continue;
      if (uid && c.byUnit[uid]) removeRawCacheEntry(c, c.byUnit[uid]);
      var entry = {
        feature: f,
        scope: scope,
        level: lv,
        requestedYear: ry,
        sourceYear: srcYear,
        source: source || p.geometry_source || null,
        unitId: uid,
        iso3: iso,
        name: String(p.name || '').trim(),
        bytes: bytes
      };
      c.list.push(entry);
      c.bytes += bytes;
      state.rawCacheBytes += bytes;
      if (uid) c.byUnit[uid] = entry;
    }
    pruneRawCache();
  }

  function findRawCachedEntry(level, year, props) {
    if (!props) return null;
    var lv = normalizeRawLevel(level);
    var ry = rawYearFor(lv, year);
    var c = state.rawCache[rawCacheKey(lv, ry)];
    if (!c) return null;
    var reqIso = String(props.iso3 || '').trim().toUpperCase();
    var reqUid = (props.unit_id !== undefined && props.unit_id !== null) ? String(props.unit_id).trim() : '';
    var reqExplicit = validYearValue(props.requested_year);
    var reqSpecific = validYearValue(props.geom_year);
    if (reqSpecific === null) reqSpecific = validYearValue(props.vintage_year);
    if (reqSpecific === null) reqSpecific = validYearValue(props.snapshot_year);

    function matches(entry) {
      if (!entry || !entry.feature) return false;
      if (entry.level !== lv) return false;
      if (entry.requestedYear !== ry) return false;
      if (reqExplicit !== null && Number(entry.requestedYear) !== Number(reqExplicit)) return false;
      if (reqIso && String(entry.iso3 || '').toUpperCase() !== reqIso) return false;
      if (reqSpecific !== null && Number(entry.sourceYear) !== Number(reqSpecific)) return false;
      return true;
    }

    if (reqUid) {
      // 有 unit_id 的请求严格只命中同 uid + 同 iso3 + 同显式年份，绝不回退到国家名匹配
      var e = c.byUnit[reqUid];
      return (e && e.unitId === reqUid && matches(e)) ? e : null;
    }
    if (!reqIso) return null;
    var nm = String(props.name || '').trim();
    if (!nm) return null; // 无 uid 且无名称：不回退，避免空名称误命中
    var found = null;
    for (var i = 0; i < c.list.length; i++) {
      var ent = c.list[i];
      if (!matches(ent)) continue;
      var ep = (ent.feature && ent.feature.properties) || {};
      if (String(ep.name || '').trim() !== nm) continue;
      if (found && found !== ent) return null; // 歧义不命中
      found = ent;
    }
    return found;
  }

  function findRawCached(level, year, props) {
    var entry = findRawCachedEntry(level, year, props);
    return entry ? entry.feature : null;
  }

  function validateGlobalAdm0Result(res, iso, uid, year) {
    if (!res || typeof res !== 'object') return null;
    if (res.quality !== 'full' || res.scope !== 'CN_standard') return null;
    if (res.exactYear !== true) return null; // 严格：只接受同年全球核准原件
    var f = res.feature;
    if (!f || !isPolygonGeometry(f.geometry)) return null;
    var p = f.properties || {};
    var fIso = String(p.iso3 || '').trim().toUpperCase();
    var fUid = String(p.unit_id || f.id || '').trim();
    if (!fIso || !fUid || fIso !== iso || fUid !== uid) return null;
    var reqYr = Number(year);
    var rReq = validYearValue(res.requestedYear);
    var rSrc = validYearValue(res.sourceYear);
    if (rReq === null || Number(rReq) !== reqYr || rSrc === null || Number(rSrc) !== reqYr) return null;
    var nf = makeFullFeature(f);
    if (!nf) return null;
    nf.properties.unit_id = uid;
    nf.properties.iso3 = iso;
    return {
      feature: nf,
      quality: 'full',
      source: res.source || res.file || res.path || 'global-adm0-CN_standard',
      scope: 'CN_standard',
      globalFile: true,
      exactYear: true,
      requestedYear: reqYr,
      sourceYear: rSrc
    };
  }

  function resolveGlobalAdm0Feature(lv, yr, props, opts) {
    return Promise.resolve().then(function () {
      var glob = window.GTAMAP_GLOBAL_ADM0;
      if (!glob || typeof glob.getFeature !== 'function') return null;
      var iso = String((props && props.iso3) || '').trim().toUpperCase();
      var uid = String((props && props.unit_id) || '').trim();
      if (!iso || !uid) return null;
      var req = { iso3: iso, unit_id: uid, year: Number(yr) };
      if (opts && opts.signal) req.signal = opts.signal;
      return Promise.resolve(glob.getFeature(req)).then(function (res) {
        return validateGlobalAdm0Result(res, iso, uid, yr);
      }).catch(function (err) {
        if (err && err.name === 'AbortError') return null;
        return null;
      });
    });
  }

  function resolveRawFeature(level, year, props, opts) {
    return Promise.resolve().then(function () {
      var lv = normalizeRawLevel(level);
      var yr = rawYearFor(lv, year);
      var countryPackage = !!(opts && opts.countryPackage);
      // 全球 ADM0 默认使用全球核准 CN_standard 原件；不自动错绑国家包
      if (lv === 'adm0' && !countryPackage) {
        return resolveGlobalAdm0Feature(lv, yr, props, opts);
      }
      var loader = rawLoader();
      if (!loader) return null;
      if (unitHasNoOriginal(lv, yr, props)) return null; // 2000/2010 明确无原件，不自动填
      var cached = findRawCachedEntry(lv, yr, props);
      if (cached) {
        return {
          feature: cached.feature,
          quality: 'full',
          source: cached.source || (cached.feature.properties && cached.feature.properties.geometry_source) || 'release-package',
          scope: 'country_native',
          globalFile: false,
          requestedYear: cached.requestedYear,
          sourceYear: cached.sourceYear,
          cached: true
        };
      }
      var req = { level: lv, year: yr };
      if (props && props.unit_id) req.unit_id = String(props.unit_id);
      if (props && props.iso3) req.iso3 = String(props.iso3);
      if (props && props.geom_year !== undefined && props.geom_year !== null && props.geom_year !== '') req.geom_year = props.geom_year;
      if (props && props.vintage_year !== undefined && props.vintage_year !== null && props.vintage_year !== '') req.vintage_year = props.vintage_year;
      if (opts && opts.signal) req.signal = opts.signal;
      return Promise.resolve(loader.getFeature(req)).then(function (res) {
        var out = normalizeFeatureResult(res, yr);
        if (!out) return null;
        // 严格身份校验：请求了 unit_id / iso3 时，返回要素必须实际携带并严格一致
        // （正常 loader 会补齐这两个字段；缺字段不再视为通过，避免未识别几何被套上请求身份）
        var op = out.feature.properties || {};
        var reqUid = (props && props.unit_id !== undefined && props.unit_id !== null) ? String(props.unit_id).trim() : '';
        var reqIso = (props && props.iso3 !== undefined && props.iso3 !== null) ? String(props.iso3).trim().toUpperCase() : '';
        var gotUid = (op.unit_id !== undefined && op.unit_id !== null) ? String(op.unit_id).trim() : '';
        var gotIso = (op.iso3 !== undefined && op.iso3 !== null) ? String(op.iso3).trim().toUpperCase() : '';
        if (reqUid && gotUid !== reqUid) return null;
        if (reqIso && gotIso !== reqIso) return null;
        out.scope = 'country_native';
        out.globalFile = false;
        cacheRawFeatures(lv, yr, [out.feature], { scope: 'selection', source: out.source, sourceYear: out.sourceYear });
        return out;
      }).catch(function (err) {
        if (err && err.name === 'AbortError') return null;
        return null;
      });
    });
  }

  function rawResolveCacheKey(level, year, props, opts) {
    var lv = normalizeRawLevel(level);
    var ry = rawYearFor(lv, year);
    props = props || {};
    return [lv, ry, String(props.unit_id || '').trim(), String(props.iso3 || '').trim().toUpperCase(), opts && opts.countryPackage ? 'cp' : 'auto'].join('|');
  }
  /* 原始精度解析复用/失败短期缓存：避免同一要素在面板补全和连续导出时重复等待网络。 */
  function resolveRawFeatureCached(level, year, props, opts) {
    var key = rawResolveCacheKey(level, year, props, opts);
    var now = Date.now();
    var entry = rawResolveCache[key];
    if (entry && entry.promise && (entry.pending || entry.ok || (now - entry.ts) < RAW_RESOLVE_FAIL_TTL_MS)) return entry.promise;
    entry = { promise: null, pending: true, ok: false, ts: now };
    rawResolveCache[key] = entry;
    var signal = opts && opts.signal;
    var p = resolveRawFeature(level, year, props, opts).then(function (res) {
      entry.pending = false;
      entry.ok = !!res;
      entry.ts = Date.now();
      if (signal && signal.aborted && rawResolveCache[key] === entry) delete rawResolveCache[key];
      return res;
    }, function () {
      entry.pending = false;
      entry.ok = false;
      entry.ts = Date.now();
      if (signal && signal.aborted && rawResolveCache[key] === entry) delete rawResolveCache[key];
      return null;
    });
    entry.promise = p;
    if (signal && signal.aborted) delete rawResolveCache[key];
    return p;
  }

  function currentRawBBox(map) {
    try {
      // 适配器 getBounds() 已由投影视窗做保守经纬度反解（曲线边界/日界线安全）
      var arr = lngLatBoundsToArray(map.getBounds());
      if (!arr) return null;
      return normalizeGeographicBBox(arr[0], arr[1], arr[2], arr[3]);
    } catch (e) {
      return null;
    }
  }

  function sameRawBBox(a, b) {
    if (!a || !b || a.length !== 4 || b.length !== 4) return false;
    for (var i = 0; i < 4; i++) {
      if (Math.abs(Number(a[i]) - Number(b[i])) > 1e-4) return false;
    }
    return true;
  }

  function setDetailData(fc) {
    if (!state.map || !state.mapReady) return;
    try {
      var src = state.map.getSource(DETAIL_SRC);
      if (src && typeof src.setData === 'function') {
        var data = fc || EMPTY_FC;
        if (state.ee && data && data.features) {
          // 投影显示副本独立于原始 feature；大几何不复制，由适配器只投影一次
          data = { type: 'FeatureCollection', features: data.features.map(displayFeatureCopy).filter(Boolean) };
        }
        src.setData(data);
      }
    } catch (e) { /* ignore */ }
  }

  function cancelDetailTimer() {
    if (state.detail.timer) {
      clearTimeout(state.detail.timer);
      state.detail.timer = null;
    }
  }

  function resetDetail() {
    var d = state.detail;
    cancelDetailTimer();
    if (d.controller) { try { d.controller.abort(); } catch (e) { /* ignore */ } d.controller = null; }
    clearViewportRawCache();
    d.token++;
    d.pending = false;
    d.active = false;
    d.error = false;
    d.policyBlocked = false;
    d.tooDense = false;
    d.level = null;
    d.year = null;
    d.key = '';
    d.bbox = null;
    d.count = 0;
    setDetailData(EMPTY_FC);
    applyVisibility();
    refreshStatusQuality();
  }

  function scheduleDetailRefresh(delayMs) {
    if (!state.mapReady || state.degraded) return;
    cancelDetailTimer();
    var ms = typeof delayMs === 'number' ? delayMs : DETAIL_DEBOUNCE_MS;
    state.detail.timer = setTimeout(function () {
      state.detail.timer = null;
      requestDetailForViewport();
    }, Math.max(0, ms));
  }

  function requestDetailForViewport() {
    var map = state.map;
    if (!map || !state.mapReady || state.degraded) return;
    var level = displayedLevel();
    var year = rawYearFor(level, state.year);
    var loader = rawLoader();
    var d = state.detail;
    if (!loader) {
      if (d.active || d.pending || d.error || d.policyBlocked || d.tooDense) resetDetail();
      return;
    }
    if (typeof map.getZoom === 'function' && map.getZoom() < detailMinZoomFor(level)) {
      if (d.active || d.pending || d.error || d.policyBlocked || d.tooDense) resetDetail();
      return;
    }
    var bbox = currentRawBBox(map);
    if (!bbox) {
      // 无法保守反解视窗（如超世界域）→ 取消在途请求并清掉旧 detail，避免残留错位
      if (d.active || d.pending || d.error || d.policyBlocked || d.tooDense || d.controller) resetDetail();
      return;
    }
    var key = rawCacheKey(level, year);
    if ((d.active || d.policyBlocked || d.tooDense) && !d.error && d.key === key && d.bbox && sameRawBBox(d.bbox, bbox)) return;
    cancelDetailTimer();
    if (d.controller) { try { d.controller.abort(); } catch (e) { /* ignore */ } d.controller = null; }
    var token = ++d.token;
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    d.controller = ctrl;
    d.pending = true;
    d.error = false;
    d.policyBlocked = false;
    d.tooDense = false;
    d.key = key;
    // 新视口请求前清空旧细节数据并恢复总览，避免跨视口残留/空白等待期
    d.active = false;
    setDetailData(EMPTY_FC);
    applyVisibility();
    clearViewportRawCache(); // 不跨视口保留旧原始精度缓存
    var req = {
      level: level,
      year: year,
      bbox: bbox,
      maxFeatures: detailMaxFeaturesFor(level),
      maxBytes: DETAIL_QUERY_MAX_BYTES,
      excludeIso3: DETAIL_EXCLUDE_ISO3.slice(),
      globalView: true
    };
    if (ctrl) req.signal = ctrl.signal;
    refreshStatusQuality();
    function markDetailDense() {
      d.active = false; d.error = false; d.policyBlocked = false; d.tooDense = true;
      d.level = level; d.year = year; d.bbox = bbox; d.key = key; d.count = 0;
      setDetailData(EMPTY_FC);
      applyVisibility();
      refreshStatusQuality();
    }
    function markDetailPolicyBlocked() {
      d.active = false; d.error = false; d.policyBlocked = true; d.tooDense = false;
      d.level = level; d.year = year; d.bbox = bbox; d.key = key; d.count = 0;
      setDetailData(EMPTY_FC);
      applyVisibility();
      refreshStatusQuality();
    }
    function markDetailIncomplete() {
      // complete:false / 部分失败：不覆盖总览，也不得标记为全精度
      d.active = false; d.error = true; d.policyBlocked = false; d.tooDense = false;
      d.level = null; d.year = null; d.bbox = null; d.key = ''; d.count = 0;
      setDetailData(EMPTY_FC);
      applyVisibility();
      refreshStatusQuality();
    }
    Promise.resolve().then(function () {
      return loader.queryViewport(req);
    }).then(function (res) {
      if (token !== state.detail.token) return;
      d.controller = null;
      d.pending = false;
      var curLevel = displayedLevel();
      if (normalizeRawLevel(curLevel) !== level || rawYearFor(curLevel, state.year) !== year) return;
      if (!res || typeof res !== 'object') throw new Error('invalid full-resolution viewport result');
      // 先识别底层预检结果，再解析 features
      if (res.tooDense === true) { markDetailDense(); return; }
      if (res.policyBlocked === true) { markDetailPolicyBlocked(); return; }
      if (res.complete === false || res.partial === true || res.truncated === true ||
          (Array.isArray(res.errors) && res.errors.length) ||
          (Array.isArray(res.decodeFailures) && res.decodeFailures.length) ||
          (res.coverage && res.coverage.complete === false)) {
        markDetailIncomplete();
        return;
      }
      var fc = normalizeViewportResult(res);
      if (!fc) throw new Error('invalid full-resolution viewport result');
      fc.features = fc.features.filter(function (f) { return !isFilteredOverviewUnit(level, f && f.properties); });
      if (!fc.features.length) {
        d.active = false; d.error = false; d.policyBlocked = false; d.tooDense = false; d.level = null; d.year = null;
        d.bbox = null; d.key = ''; d.count = 0;
        setDetailData(EMPTY_FC);
        applyVisibility();
        refreshStatusQuality();
        return;
      }
      // 单视口要素过多（尤其 ADM2）不渲染细节层，保留总览并提示放大，控制内存
      if (fc.features.length > detailMaxFeaturesFor(level)) { markDetailDense(); return; }
      // 政策敏感区域（CHN/TWN/IND/JPN/ disputed / country_native）不自动用国家包原件替换全球总览
      var containsSensitive = level !== 'adm0' && fc.features.some(function (f) { return isPolicySensitive(f && f.properties); });
      if (containsSensitive) { markDetailPolicyBlocked(); return; }
      cacheRawFeatures(level, year, fc.features, { scope: 'viewport' });
      d.active = true;
      d.policyBlocked = false;
      d.tooDense = false;
      d.error = false;
      d.level = level;
      d.year = year;
      d.bbox = bbox;
      d.key = key;
      d.count = fc.features.length;
      setDetailData(fc);
      applyVisibility();
      refreshStatusQuality();
    }).catch(function (err) {
      if (token !== state.detail.token) return;
      if (err && err.name === 'AbortError') return;
      d.controller = null;
      d.pending = false;
      d.error = true;
      d.active = false;
      d.policyBlocked = false;
      d.tooDense = false;
      d.level = null;
      d.year = null;
      d.bbox = null;
      d.key = '';
      d.count = 0;
      setDetailData(EMPTY_FC);
      applyVisibility();
      refreshStatusQuality();
    });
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
     一、合成 native URL 规约
     ====================================================================== */
  /** 单文件层（ADM0/ADM1）合成 native URL：pmtiles://data/equal-earth/v1.1/<key>.pmtiles */
  function pmtilesUrlFor(level, year) {
    return eeNativeUrl('adm' + String(level).slice(3) + '_' + year);
  }

  /** ADM2 分洲合成 native URL：pmtiles://data/equal-earth/v1.1/adm2_2025_<continent>.pmtiles */
  function pmtilesAdm2Url(continent) {
    return eeNativeUrl('adm2_2025_' + continent);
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
    if (level === 'adm1') {
      var legacy = ADM1_LEGACY_INDEX_COUNTS[String(year)];
      // 仅旧 v1.1 发行且原计数吻合时扣减一次；已修正/其他发行 index 不扣减
      if (pmtilesIndex.data_version === 'v1.1' && legacy !== undefined && total === legacy) {
        total -= ADM1_OVERVIEW_DEDUPE_DELTA;
      }
    }
    return total;
  }

  /* ======================================================================
     一·B、Equal Earth 主路径：公式 / 几何 / 分块 / 适配器
     ----------------------------------------------------------------------
     实际模块（map.html 已按顺序加载，缺失时只做有界降级）：
       GTAMAP_EQUAL_EARTH            共享公式（forward/inverse/projectBounds/…）
       GTAMAP_EQUAL_EARTH_GEOMETRY   共享几何（projectGeometry 显示副本）
       GTAMAP_EQUAL_EARTH_TILES      分块读取器 configure(index, base) + open(urlOrKey)
       GTAMAP_EQUAL_EARTH_MAP        原生 OL 适配器 create(opts) -> MapLibre 形状表面
     ====================================================================== */
  function equalEarthCore() {
    var ee = window.GTAMAP_EQUAL_EARTH;
    if (!ee || typeof ee.forward !== 'function' || typeof ee.inverse !== 'function') return null;
    return ee;
  }

  function equalEarthGeometry() {
    var g = window.GTAMAP_EQUAL_EARTH_GEOMETRY;
    if (!g || typeof g.projectGeometry !== 'function') return null;
    return g;
  }

  function equalEarthTiles() {
    var t = window.GTAMAP_EQUAL_EARTH_TILES;
    if (!t || typeof t.configure !== 'function' || typeof t.open !== 'function') return null;
    return t;
  }

  function equalEarthAdapter() {
    var m = window.GTAMAP_EQUAL_EARTH_MAP;
    return (m && typeof m.create === 'function') ? m : null;
  }

  /** 合成 native URL：pmtiles://data/equal-earth/v1.1/<key>.pmtiles（tiles open 按 basename 解析） */
  function eeNativeUrl(key) {
    return EE_SCHEME + EE_CHUNK_BASE + key + '.pmtiles';
  }

  /**
   * manifest 真实验证入口：tiles configure(index, base) 强校验 projection=EPSG:8857、
   * schema、tile_grid、分块与 sha256；失败即拒绝（绝不信任文件名）。
   */
  var eeIndexPromise = null;
  function loadEqualEarthIndex() {
    if (eeIndexPromise) return eeIndexPromise;
    var tiles = equalEarthTiles();
    if (!tiles) return Promise.reject(new Error('GTAMAP_EQUAL_EARTH_TILES unavailable'));
    var p = fetch(EE_INDEX_URL, { cache: 'no-cache' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status + ' · ' + EE_INDEX_URL);
      return res.json();
    }).then(function (json) {
      if (!json || typeof json !== 'object' || !Array.isArray(json.files)) {
        throw new Error('invalid equal-earth index');
      }
      var status = tiles.configure(json, EE_CHUNK_BASE);
      if (!status || status.projection !== EE_PROJECTION) {
        throw new Error('equal-earth projection mismatch: ' +
          (status && status.projection ? status.projection : 'missing'));
      }
      pmtilesIndex = json;              // 复用 vectorUnitCount / adm2Skip 语义
      state.eeIndex = json;
      adm2Skip = {};
      (json.files || []).forEach(function (f) {
        if (f && f.level === 'adm2' && (f.empty_placeholder === true || Number(f.unit_count) === 0)) {
          adm2Skip[f.continent] = true;
        }
      });
      return json;
    });
    eeIndexPromise = p;
    // 只清理仍是当前 promise 的缓存，避免旧请求失败时清掉新请求
    p.catch(function () { if (eeIndexPromise === p) eeIndexPromise = null; });
    return p;
  }

  /** 由适配器真实 create(opts)；不做同义 API 猜测/wrapper。 */
  function createEqualEarthMap() {
    var mod = equalEarthAdapter();
    if (!equalEarthCore() || !mod) return null;
    var map = mod.create({
      container: 'map',
      minZoom: 0,                    // OL 按 extent 计算最大分辨率；0 保证窄屏 fitWorld 完整含两侧世界
      maxZoom: MAP_MAX_ZOOM,
      attributionControl: { compact: true },
      hash: false
    });
    return map || null;
  }

  /* --------------------------------------------------------------------
     投影感知工具
     -------------------------------------------------------------------- */
  function normalizeGeographicBBox(w, s, e, n) {
    if (![w, s, e, n].every(isFinite)) return null;
    var span = e - w;
    if (span >= 360 - 1e-6) {
      return [-180, Math.max(-90, Math.min(90, s)), 180, Math.max(-90, Math.min(90, n))];
    }
    if (span < 0) span = ((span % 360) + 360) % 360;
    if (span >= 360 - 1e-6) {
      return [-180, Math.max(-90, Math.min(90, s)), 180, Math.max(-90, Math.min(90, n))];
    }
    var wNorm = ((w + 180) % 360 + 360) % 360 - 180;
    var eNorm = wNorm + span;
    if (eNorm > 180) eNorm -= 360;
    if (eNorm < -180) eNorm += 360;
    if (wNorm <= -180 + 1e-9) wNorm = -180;
    if (eNorm >= 180 - 1e-9) eNorm = 180;
    return [wNorm, Math.max(-90, Math.min(90, s)), eNorm, Math.max(-90, Math.min(90, n))];
  }

  function lngLatBoundsToArray(b) {
    if (!b) return null;
    if (Array.isArray(b)) return b.length === 4 ? b : null;
    if (typeof b.getWest === 'function') {
      return [Number(b.getWest()), Number(b.getSouth()), Number(b.getEast()), Number(b.getNorth())];
    }
    return null;
  }

  /** 大号几何判定：部件数或顶点数任一超阈值即视为大几何（避免单超大环被反复投影）。
   *  计数到阈值即早退，不会遍历百万点全文。 */
  function geometryIsLargeForDisplay(g) {
    if (!g) return false;
    var polys;
    if (g.type === 'Polygon') polys = [g.coordinates];
    else if (g.type === 'MultiPolygon') polys = g.coordinates || [];
    else return false;
    if (polys.length > 64) return true;
    var count = 0;
    for (var i = 0; i < polys.length; i++) {
      var poly = polys[i];
      if (!poly) continue;
      for (var r = 0; r < poly.length; r++) {
        var ring = poly[r];
        if (!ring) continue;
        count += ring.length;
        if (count > 20000) return true;
      }
    }
    return false;
  }

  /** 显示副本：projectGeometry 已证明 pure（不改源对象），这里只需浅拷贝属性并共享
   *  原 geometry 引用，避免百万点 clone；适配器负责只构建一次投影副本。 */
  function displayFeatureCopy(feature) {
    var f = cleanFeature(feature);
    if (!f) return null;
    return {
      type: 'Feature',
      properties: Object.assign({}, f.properties || {}),
      geometry: f.geometry,
      id: f.id
    };
  }

  /**
   * ADM0 选中预览优先完整地理 feature（gazetteer / 已核地理概览，799 点），
   * 避免把瓦片碎片 merge 成带内部竖线/半岛尖刺的多边形。
   */
  function completeAdm0Feature(props, year) {
    if (!props) return null;
    var reqRaw = Number(year === undefined ? state.year : year);
    var reqYear = rawYearFor('adm0', reqRaw);
    var lists = [];
    if (gazetteer[reqYear]) lists.push(gazetteer[reqYear]);
    if (gazetteer[reqRaw] && reqRaw !== reqYear) lists.push(gazetteer[reqRaw]);
    var uid = props.unit_id ? String(props.unit_id).trim() : '';
    var iso = props.iso3 ? String(props.iso3).trim().toUpperCase() : '';
    var name = props.name ? String(props.name).trim() : '';
    for (var li = 0; li < lists.length; li++) {
      var list = lists[li];
      for (var i = 0; i < list.length; i++) {
        var it = list[i];
        if (!it || !it.feature || !it.feature.geometry) continue;
        var p = it.props || it.feature.properties || {};
        if (uid) {
          // unit_id 有值时严格按 uid 匹配，绝不用不匹配的 iso/name 覆盖
          if (String(p.unit_id || '').trim() === uid) return cleanFeature(it.feature);
          continue;
        }
        if (iso && String(p.iso3 || '').trim().toUpperCase() === iso &&
            (!name || String(p.name || '').trim() === name)) {
          return cleanFeature(it.feature);
        }
      }
    }
    return null;
  }

  function geometryExtent(geom) {
    var ext = [Infinity, Infinity, -Infinity, -Infinity];
    function walk(c) {
      if (!c) return;
      if (typeof c[0] === 'number') {
        var x = Number(c[0]), y = Number(c[1]);
        if (!isFinite(x) || !isFinite(y)) return;
        if (x < ext[0]) ext[0] = x;
        if (y < ext[1]) ext[1] = y;
        if (x > ext[2]) ext[2] = x;
        if (y > ext[3]) ext[3] = y;
        return;
      }
      for (var i = 0; i < c.length; i++) walk(c[i]);
    }
    try {
      if (geom && geom.type === 'Feature') walk(geom.geometry && geom.geometry.coordinates);
      else if (geom) walk(geom.coordinates);
    } catch (e) { return null; }
    return isFinite(ext[0]) ? ext : null;
  }

  /** 优先真实 projected geom extent：小几何由投影后取包络；
   *  大几何（ATA 原件）用保守 projectBounds，避免百万点同步投影。 */
  function projectedFeatureExtent(feature) {
    if (!feature || !feature.geometry) return null;
    var geom = feature.geometry;
    var p02 = equalEarthGeometry();
    if (p02 && !geometryIsLargeForDisplay(geom)) {
      try {
        var pg = p02.projectGeometry(geom, { densify: false });
        var ext = geometryExtent(pg);
        if (ext) return ext;
      } catch (e) { /* fall through */ }
    }
    var bbox = bboxOfFeature(feature);
    var ee = equalEarthCore();
    if (bbox && ee && typeof ee.projectBounds === 'function') return ee.projectBounds(bbox);
    return null;
  }

  /* ======================================================================
     一·C、EPSG:8857 SVG 降级：统一 world viewBox + 完整多部件几何
     ====================================================================== */
  function eeSvgViewBox() {
    var ee = equalEarthCore();
    if (!ee) return '0 0 ' + SVG_VIEW + ' ' + SVG_VIEW;
    var e = ee.EXTENT;
    return e[0] + ' ' + e[1] + ' ' + (e[2] - e[0]) + ' ' + (e[3] - e[1]);
  }

  function eeSvgOrigin() {
    var ee = equalEarthCore();
    return ee ? [ee.EXTENT[0], ee.EXTENT[1]] : [0, 0];
  }

  function eeSvgSize() {
    var ee = equalEarthCore();
    return ee ? [ee.EXTENT[2] - ee.EXTENT[0], ee.EXTENT[3] - ee.EXTENT[1]] : [SVG_VIEW, SVG_VIEW];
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

  /** 总览状态存储 + 追加诚实几何质量后缀（概化总览 / 原始精度(可见区域) / 不可用） */
  function setOverviewStatus(kind, text, showRetry) {
    state.overviewStatus = { kind: kind, text: text, retry: !!showRetry };
    refreshStatusQuality();
  }

  function refreshStatusQuality() {
    var ov = state.overviewStatus;
    if (!ov) return;
    var suffix;
    if (state.detail.active) suffix = tr('map.quality.full', 'Full resolution (in view)');
    else if (state.detail.pending) suffix = tr('map.quality.loading', 'Resolving full-resolution geometry…');
    else if (state.detail.policyBlocked) suffix = tr('map.quality.policyKept', 'Global overview kept for policy-sensitive areas — select a unit to view the original package');
    else if (state.detail.tooDense) suffix = tr('map.quality.tooDense', 'Zoom in to load full-resolution geometry for this area (overview shown)');
    else if (state.detail.error) suffix = tr('map.quality.unavailable', 'Full-resolution geometry unavailable — overview shown');
    else suffix = tr('map.quality.overview', 'Generalized overview');
    if (state.ee && state.projection === EE_PROJECTION) {
      suffix += ' · ' + tr('map.projection.equalEarth', 'Equal Earth (EPSG:8857)');
    }
    setStatus(ov.kind, ov.text + ' · ' + suffix, ov.retry);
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
      // 缺共享公式/几何时 renderDegradedSvg 已清除并写明依赖不可用，绝不再覆盖为“已显示边界”
      if (!equalEarthCore() || !equalEarthGeometry()) return;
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
        'Map rendering unavailable and {year} ADM0 data could not be loaded ({msg}).',
        { year: state.year, msg: gazetteerErrors[state.year] || 'ADM0' }), false);
      return;
    }
    clearDegradedSvg();
    setStatus('loading', tr('map.msg.localLoading', 'Map rendering unavailable — loading {year} ADM0 boundaries…',
      { year: state.year }), false);
  }

  /* ----------------------------------------------------------------------
     ADM0 GeoJSON（本站 → 同源社区基线 → R2 后备）→ 可点选 SVG 降级渲染
     仅绘制对应年份 ADM0；Web Mercator 投影，与 SVG 底图模块同 viewBox。
     ---------------------------------------------------------------------- */
  var SVG_VIEW = 1000;
  var SVG_LAT_MAX = 85.05112878;
  var svgView = { year: null, items: null, lang: '', namesReady: false };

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

  function destroySvgBasemap() {
    if (state.svgBasemap && typeof state.svgBasemap.destroy === 'function') {
      try { state.svgBasemap.destroy(); } catch (e) { /* ignore */ }
    }
    state.svgBasemap = null;
  }

  function clearDegradedSvg() {
    destroySvgBasemap();
    var host = document.getElementById('map-svg-fallback');
    if (host) { host.innerHTML = ''; host.hidden = true; }
    svgView.year = null;
    svgView.items = null;
    svgView.lang = '';
    svgView.namesReady = false;
    if (state.degraded) syncBasemapUiAvailability();
  }

  /**
   * EPSG:8857 SVG 路径：使用共享几何（跨缝裁剪、极盖、多部件、洞一次处理），
   * 再直接输出投影后的米制坐标。缺共享几何时返回空串，绝不静默画 Mercator。
   */
  function round2(n) { return Math.round(n * 100) / 100; }

  function projectedGeometryToPath(geom) {
    if (!geom) return '';
    var polys = [];
    if (geom.type === 'Polygon') polys = [geom.coordinates];
    else if (geom.type === 'MultiPolygon') polys = geom.coordinates || [];
    else return '';
    var out = [];
    for (var i = 0; i < polys.length; i++) {
      var poly = polys[i];
      if (!poly) continue;
      for (var r = 0; r < poly.length; r++) {
        var ring = poly[r];
        if (!ring || ring.length < 2) continue;
        var started = false;
        for (var k = 0; k < ring.length; k++) {
          var pt = ring[k];
          if (!pt || pt.length < 2) continue;
          var x = Number(pt[0]), y = Number(pt[1]);
          if (!isFinite(x) || !isFinite(y)) continue;
          out.push((started ? 'L' : 'M') + round2(x) + ' ' + round2(y));
          started = true;
        }
        if (started) out.push('Z');
      }
    }
    return out.join(' ');
  }

  function geometryToSvgPath(geom) {
    var p02 = equalEarthGeometry();
    if (!p02) return '';
    try {
      var pg = p02.projectGeometry(geom, { densify: true });
      return projectedGeometryToPath(pg);
    } catch (e) {
      return '';
    }
  }

  function mountSvgBasemap(host, svgEl) {
    destroySvgBasemap();
    var mod = window.GTAMAP_SVG_BASEMAP;
    if (!mod || typeof mod.mount !== 'function' || !host || !svgEl) {
      if (state.degraded) syncBasemapUiAvailability();
      return;
    }
    // Equal Earth 下降级绝不挂 Web Mercator SVG 底图（XYZ 瓦片会与 8857 边界错位）；
    // 仅保留等面积行政边界与背景色，六底图由 Canvas 主路径的栅格重投影提供。
    if (equalEarthCore()) {
      if (state.degraded) syncBasemapUiAvailability();
      return;
    }
    var target = $('map-basemap-ui');
    var attr = $('map-basemap-attribution');
    try {
      if (target) {
        target.hidden = false;
        target.setAttribute('aria-label', tr('map.basemap.aria', 'Basemap'));
      }
      if (attr) attr.hidden = false;
      state.svgBasemap = mod.mount({
        host: host,
        svg: svgEl,
        target: target || null,
        attributionTarget: attr || null
      });
    } catch (err) {
      state.svgBasemap = null;
      console.warn('[GTAmap map] SVG basemap mount failed; keeping boundaries and search:', err);
      if (state.degraded) syncBasemapUiAvailability();
    }
  }

  function renderDegradedSvg(items, year) {
    var host = svgHost();
    if (!host || !items || !items.length) return;
    // 最终 SVG 仍必须是 EPSG:8857；缺共享核心/几何时明确失败，绝不静默画 Mercator 并标 8857
    if (!equalEarthCore() || !equalEarthGeometry()) {
      clearDegradedSvg();
      setStatus('error', tr('map.msg.eeSvgUnavailable',
        'Projection dependencies are unavailable — the map cannot be drawn.'), false);
      return;
    }
    var uiLang = currentUiLang();
    var namesReady = !!countryNameState.names;
    if (svgView.year === year && svgView.items === items &&
        svgView.lang === uiLang && svgView.namesReady === namesReady && svgRoot()) return;
    destroySvgBasemap();
    var parts = [];
    var label = 'ADM0 · ' + year + ' — GTAmap administrative boundaries';
    var vb = eeSvgViewBox();
    var org = eeSvgOrigin();
    var sz = eeSvgSize();
    parts.push('<svg class="map-svg' + (state.colorMode === 'grade' ? ' is-grade' : '') +
      '" viewBox="' + vb + '" preserveAspectRatio="xMidYMid meet" role="img" aria-label="' +
      escapeHtml(label) + '">');
    parts.push('<rect class="map-svg-bg" x="' + org[0] + '" y="' + org[1] +
      '" width="' + sz[0] + '" height="' + sz[1] + '"></rect>');
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var f = it && it.feature;
      if (!f || !f.geometry) continue;
      var d = geometryToSvgPath(f.geometry);
      if (!d) continue;
      var p = f.properties || {};
      var grade = normGrade(p.conf_grade);
      var displayName = localizedFeatureName(p, 'adm0') || p.name || p.iso3 || '';
      var attrs = ' data-idx="' + i + '"';
      if (p.unit_id) attrs += ' data-unit-id="' + escapeHtml(p.unit_id) + '"';
      if (p.iso3) attrs += ' data-iso3="' + escapeHtml(p.iso3) + '"';
      if (p.name) attrs += ' data-name="' + escapeHtml(p.name) + '"';
      if (displayName) attrs += ' data-display-name="' + escapeHtml(displayName) + '"';
      if (grade) attrs += ' data-grade="' + grade + '"';
      parts.push('<path class="map-svg-country" fill-rule="evenodd"' + attrs + ' d="' + d + '"><title>' +
        escapeHtml(displayName) + '</title></path>');
    }
    parts.push('</svg>');
    host.innerHTML = parts.join('');
    host.hidden = false;
    svgView.year = year;
    svgView.items = items;
    svgView.lang = uiLang;
    svgView.namesReady = namesReady;
    if (el.shell) el.shell.setAttribute('data-map-state', 'degraded');
    updateSvgColorMode();
    var svgEl = svgRoot();
    if (svgEl) mountSvgBasemap(host, svgEl);
    else if (state.degraded) syncBasemapUiAvailability();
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
      // 无 WebGL 降级路径同样按 ADM0 请求原始精度并派发 selectionchange（供 raw-svg-detail 绘制真实形状）
      openSelection(it.props || it.feature.properties || {}, 'adm0', svgView.year || state.year, it.feature, 'preview');
    });
  }

  function enterDegradedMode(reason) {
    if (state.mapReady) return;
    state.degraded = true;
    if (el.shell) {
      el.shell.classList.remove('has-map');
      el.shell.setAttribute('data-map-state', 'degraded');
    }
    syncBasemapUiAvailability();
    if (reason) console.warn('[GTAmap map] entering local search mode:', reason);
    // 降级只加载小体积 ADM0 地名册（~1 MB），不自动下载 ADM1/ADM2 全量 GeoJSON。
    ensureGazetteer(state.year);
    updateDegradedStatus();
  }

  /** 高一层按需查询：SVG 降级或 WebGL GeoJSON 的 ADM0 兜底均保留按需查询/编辑入口 */
  function needsOnDemandSearch(level) {
    return level !== 'adm0'; // 正常与降级模式都按当前层级查询后端单元，避免层级缺结果
  }

  /* 更高层按需查询轻量后端（失败/静态站点静默回退到 ADM0 地名册与编辑器链接） */
  var apiSearch = { reqId: 0, key: '', q: '', items: [], pending: false };
  function requestCommunitySearch(level, year, q) {
    if (!q || level === 'adm0') return Promise.resolve([]);
    var rid = ++apiSearch.reqId;
    var apiLevel = level === 'adm1' ? 1 : level === 'adm2' ? 2 : 0;
    var key = level + '|' + year;
    apiSearch.key = key; apiSearch.q = q; apiSearch.items = []; apiSearch.pending = true;
    var url = '/api/community/units?year=' + encodeURIComponent(String(year)) +
      '&level=' + apiLevel + '&q=' + encodeURIComponent(q) + '&limit=50';
    return fetch(url, { headers: { 'Accept': 'application/json' } })
      .then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
      .then(function (json) {
        var items = [];
        var rows = (json && json.items) || [];
        for (var i = 0; i < rows.length; i++) {
          var row = rows[i] || {};
          if (!row.unit_id) continue;
          if (isFilteredOverviewUnit(level, { unit_id: row.unit_id })) continue;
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
          apiSearch.key = key; apiSearch.q = q; apiSearch.items = items; apiSearch.pending = false;
        }
        return items;
      })
      .catch(function () {
        if (rid === apiSearch.reqId) { apiSearch.key = key; apiSearch.q = q; apiSearch.items = []; apiSearch.pending = false; }
        return [];
      });
  }

  /* ======================================================================
     三、GeoJSON 数据加载（回退路径，原逻辑完整保留）
     ====================================================================== */
  /** ADM0 GeoJSON：本站 data/web/ → 同源社区基线 context → R2 后备（搜索与回退共用） */
  function adm0UrlsFor(year) {
    var file = 'global_adm0_' + year + '.geojson';
    return [
      LOCAL_GEOJSON_BASE + file,
      '/api/community/context?year=' + encodeURIComponent(String(year)),
      R2_GEOJSON_BASE + file
    ];
  }

  function urlsFor(level, year) {
    if (level === 'adm0') return adm0UrlsFor(year);
    // Equal Earth 主路径严禁整包下载 ADM1/ADM2 GeoJSON（只允许小体积 ADM0 预览）
    if (state.ee) throw new Error('equal-earth: ADM1/ADM2 GeoJSON download disabled');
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
    return loadSingle(urlsFor(level, year), isRetry).then(function (fc) {
      if (level === 'adm1' && fc && Array.isArray(fc.features)) {
        fc = Object.assign({}, fc, {
          features: fc.features.filter(function (f) { return !isFilteredOverviewUnit('adm1', f && f.properties); })
        });
      }
      return { fc: fc, missing: [] };
    });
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
  /** 底图控件可见性：无可用 MapLibre 地图时隐藏空容器，并避免显示未翻译的 key */
  function syncBasemapUiAvailability() {
    var ui = $('map-basemap-ui');
    var attr = $('map-basemap-attribution');
    if (ui) ui.setAttribute('aria-label', tr('map.basemap.aria', 'Basemap'));
    var show = !!((state.mapReady && !state.degraded) || (state.degraded && state.svgBasemap));
    if (!show) {
      if (ui) ui.hidden = true;
      if (attr) attr.hidden = true;
    }
  }

  /** 参考底图：优先使用共享底图模块 GTamapBasemaps（maplibre 模式）；模块缺失时回退旧 Esri 栅格 */
  function ensureBasemap(map) {
    if (!map || state.basemapAdded) return;
    state.basemapAdded = true;
    var target = $('map-basemap-ui');
    var attr = $('map-basemap-attribution');
    if (target) target.setAttribute('aria-label', tr('map.basemap.aria', 'Basemap'));
    if (target && window.GTamapBasemaps && typeof window.GTamapBasemaps.createController === 'function') {
      try {
        state.basemapModule = true;
        if (target) target.hidden = false;
        if (attr) attr.hidden = false;
        state.basemapController = window.GTamapBasemaps.createController({
          map: map,
          mode: 'maplibre',
          target: target,
          attributionTarget: attr || null,
          value: 'streets',
          theme: 'auto',
          lang: 'auto',
          storageKey: 'gtamap-basemap-v1',
          onStatus: function (st) {
            var status = (st && st.status) || 'idle';
            if (el.shell) el.shell.setAttribute('data-basemap-status', status);
            if (status === 'error') console.warn('[GTAmap map] basemap:', (st && st.error) || 'error');
          }
        });
        if (el.shell) el.shell.setAttribute('data-basemap-status', 'loading');
        return;
      } catch (err) {
        state.basemapModule = false;
        state.basemapController = null;
        console.warn('[GTAmap map] GTamapBasemaps 初始化失败，回退旧底图 / basemap fallback:', err);
      }
    }
    if (target) target.hidden = true;
    if (attr) attr.hidden = true;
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
    // 唯一主路径：EPSG:8857 原生 Canvas 适配器（无需 WebGL）
    if (equalEarthAdapter() && equalEarthCore()) {
      try {
        var eeMap = createEqualEarthMap();
        if (eeMap) { activateEqualEarthMap(eeMap); return; }
        console.warn('[GTAmap map] Equal Earth 适配器未返回实例');
      } catch (err) {
        console.warn('[GTAmap map] Equal Earth 初始化失败:', err);
      }
    }
    // 适配器/共享核心不可用：进入 EPSG:8857 SVG 降级（绝不回退 Mercator 主图）
    showFatal('map.msg.initFail');
    enterDegradedMode('equal-earth adapter unavailable');
  }

  /** map / global API 共用的已选要素解析：保留 ctx.countryPackage/signal 与当前 selection scope。
   *  当前面板是显式国家包原件时，未显式指定且同一选中/层级年份不改路由到全球 CN_standard。 */
  function resolveSelectedFeatureApi(ctx) {
    ctx = ctx || {};
    var panel = currentPanel;
    var hasCtxIdentity = !!(ctx.unit_id || ctx.iso3 || ctx.name);
    if (!hasCtxIdentity && !panel) return Promise.resolve(null);
    var level = hasCtxIdentity ? (ctx.level || state.level) : panel.level;
    var year = hasCtxIdentity ? (ctx.year || state.year) : panel.year;
    var props = hasCtxIdentity ? ctx : (panel.props || {});
    var countryPackage = false;
    if (ctx.countryPackage !== undefined) {
      countryPackage = ctx.countryPackage === true;
    } else if (panel && (panel.explicitOriginal || panel.scope === 'country_native')) {
      var sameLevel = normalizeRawLevel(level) === normalizeRawLevel(panel.level);
      var sameYear = Number(year) === Number(panel.year);
      var pUid = String((panel.props && panel.props.unit_id) || '').trim();
      var pIso = String((panel.props && panel.props.iso3) || '').trim().toUpperCase();
      var cUid = String(ctx.unit_id || '').trim();
      var cIso = String(ctx.iso3 || '').trim().toUpperCase();
      var sameIdentity = !hasCtxIdentity || (!!cUid && cUid === pUid) || (!cUid && !!cIso && cIso === pIso);
      countryPackage = sameLevel && sameYear && sameIdentity;
    }
    var opts = { countryPackage: countryPackage };
    if (ctx.signal) opts.signal = ctx.signal;
    var guardSeq = state.selectionSeq;
    var guardToken = panel ? panel.token : null;
    var p = resolveRawFeature(level, year, props, opts);
    if (hasCtxIdentity) return p;   // 显式身份 ctx：返回该身份快照，不受当前面板切换影响
    // 无身份 ctx 是对当前面板的动态查询：迟到结果若已不是当前选择，返回 null
    return p.then(function (res) {
      if (!res) return res;
      if (!currentPanel || currentPanel.token !== guardToken || state.selectionSeq !== guardSeq) return null;
      return res;
    });
  }

  function attachSelectionApiToMap(map) {
    try {
      map.getMapSelection = function () { return selectionPayload(); };
      map.resolveSelectedFeature = function (ctx) { return resolveSelectedFeatureApi(ctx); };
    } catch (e) { /* ignore */ }
  }

  function armMapWatchdog(ms) {
    if (basemapWatchdog) clearTimeout(basemapWatchdog);
    basemapWatchdog = setTimeout(function () {
      basemapWatchdog = null;
      if (!state.mapReady) enterDegradedMode('map load timeout');
    }, ms);
  }

  function onMapRuntimeError(e) {
    // 底图瓦片等运行时错误只记录，不冒泡为未捕获异常
    var msg = e && e.error && e.error.message ? e.error.message : String(e && e.error || e || '');
    if (msg) console.warn('[GTAmap map] runtime:', msg);
    // 矢量瓦片出错（404 / 服务端不支持 Range 等）→ 加速看门狗判定，尽早回退
    if (state.mode === 'pmtiles' && vectorWatchdog && looksLikePmtilesError(msg)) {
      armVectorWatchdog(VECTOR_ERROR_GRACE_MS, state.epoch);
    }
  }

  function onMapIdle() {
    // 按置信度着色时，图例计数为「当前视口估算」，随视图变化刷新
    if (state.mode !== 'pmtiles' || state.colorMode !== 'grade') return;
    if (legendTimer) clearTimeout(legendTimer);
    legendTimer = setTimeout(refreshLegend, 220);
  }

  function handleMapReady() {
    if (state.mapReady) return;
    if (basemapWatchdog) { clearTimeout(basemapWatchdog); basemapWatchdog = null; }
    state.mapReady = true;
    state.degraded = false;
    fatalKey = '';
    clearDegradedSvg();
    if (el.shell) {
      el.shell.classList.add('has-map');
      el.shell.setAttribute('data-map-state', 'normal');
    }
    ensureBasemap(state.map);
    bindMapEvents(state.map);
    bootstrapData();
  }

  function activateEqualEarthMap(map) {
    state.map = map;
    state.ee = true;
    state.projection = EE_PROJECTION;
    state.eeBounded = false;
    try {
      // raw-svg-detail 识别真实等面积引擎的标记（不新增调用面）
      if (map.projection === undefined) map.projection = EE_PROJECTION;
      if (map.crs === undefined) map.crs = EE_PROJECTION;
      if (map.kind === undefined) map.kind = 'equal-earth';
    } catch (e) { /* ignore */ }
    window.GTAMAP_MAP = map; // 调试/自动化测试句柄
    attachSelectionApiToMap(map);
    armMapWatchdog(6000);
    map.on('error', onMapRuntimeError);
    map.on('idle', onMapIdle);
    var ready = function () { handleMapReady(); };
    map.on('load', ready);
    map.on('ready', ready);
    if (map.isReady && map.isReady()) ready();
    else if (map.whenReady) map.whenReady(ready);
  }

  function looksLikePmtilesError(msg) {
    if (!msg) return false;
    return /pmtiles|Byte Serving|Bad response code|Invalid PMTiles|adm[0-9]_\d{4}|adm2_2025/i.test(msg);
  }

  /* ======================================================================
     五、启动数据：优先 PMTiles，失败回退 GeoJSON
     ====================================================================== */
  var layersBuilt = { data: false, highlight: false, labels: false, detail: false };

  /** 拆除所有数据层/source（不含高亮/细节），用于有界回退重建 */
  function removeDataLayersSafe(map) {
    var layerIdsToRemove = [];
    var sourceIdsToRemove = [];
    LEVELS.forEach(function (lvl) {
      layerIdsToRemove.push('gta-' + lvl + '-fill', 'gta-' + lvl + '-line');
      sourceIdsToRemove.push('gta-' + lvl);
      CONTINENTS.forEach(function (c) {
        layerIdsToRemove.push(ADM2_SRC + c + '-fill', ADM2_SRC + c + '-line');
        sourceIdsToRemove.push(ADM2_SRC + c);
      });
    });
    layerIdsToRemove.forEach(function (id) { removeLayerSafe(map, id); });
    sourceIdsToRemove.forEach(function (id) { removeSourceSafe(map, id); delete state.vectorUrls[id]; });
  }

  function bootstrapData() {
    if (state.ee) { bootEqualEarthNative(false); return; }
    boundedEqualEarthFallback('equal-earth adapter unavailable');
  }

  /**
   * 原生 bootstrap / 恢复入口：重新 loadEqualEarthIndex（tiles configure）→ 重建层 → selectVector。
   * refreshIndex=true 时强制重取/重配 manifest（Retry/切层恢复）；seq 防重入并取消旧回调。
   */
  function bootEqualEarthNative(refreshIndex) {
    if (!state.ee || !state.mapReady) return;
    var seq = ++state.eeBootSeq;
    state.epoch++;                       // 让旧 selectVector/watchdog/detail 回调过期
    disarmVectorWatchdog();
    state.eeBooting = true;
    state.eeBounded = false;
    state.overviewStatus = null;
    if (refreshIndex) eeIndexPromise = null;
    setStatus('loading', tr('map.msg.tileIndex', 'Loading the vector tile index…'), false);
    loadEqualEarthIndex().then(function () {
      if (seq !== state.eeBootSeq || !state.mapReady || !state.ee) return;
      state.eeBooting = false;
      state.eeBounded = false;
      state.mode = 'pmtiles';
      state.missingContinents = {};
      state.missingLevels = {};
      state.adm0Fallback = false;
      try {
        if (layersBuilt.data) { removeDataLayersSafe(state.map); layersBuilt.data = false; }
        buildDataLayers(state.map);
        ensureHighlightLayers(state.map);
        ensureDetailLayers(state.map);
        ensureLabelOverlay(state.map);
      } catch (err) {
        console.warn('[GTAmap map] Equal Earth 原生建层失败:', err);
      }
      selectVector(state.level, state.year);
    }).catch(function (err) {
      if (seq !== state.eeBootSeq || !state.mapReady || !state.ee) return;
      state.eeBooting = false;
      console.warn('[GTAmap map] Equal Earth 清单不可用，使用有界 ADM0 预览:', err);
      boundedEqualEarthFallback('矢量瓦片清单不可用 / equal-earth index unavailable');
    });
  }

  /**
   * 有界回退：只使用小体积 ADM0 地理预览（gazetteer / data/web），
   * 绝不整包下载 ADM1/ADM2 GeoJSON；状态条明确标注。
   */
  function boundedEqualEarthFallback(reason) {
    if (!state.ee || !state.mapReady) return;
    state.eeBootSeq++;                   // 取消尚未落地的 boot 回调
    state.eeBooting = false;
    state.mode = 'geojson';
    state.eeBounded = true;
    state.missingContinents = {};
    disarmVectorWatchdog();
    try {
      removeDataLayersSafe(state.map);
      layersBuilt.data = false;
      buildDataLayers(state.map);
      ensureHighlightLayers(state.map);
      ensureDetailLayers(state.map);
      ensureLabelOverlay(state.map);
    } catch (err) {
      console.warn('[GTAmap map] Equal Earth 有界回退建层失败:', err);
    }
    if (reason) console.warn('[GTAmap map] Equal Earth 有界回退:', reason);
    loadBoundedAdm0Preview();
  }

  /** 有界 ADM0 预览加载（仅 gazetteer；ADM1/ADM2 永不在此路径下载）。
   *  异步回调按 epoch/year/mode 守卫，切年或原生恢复后丢弃过期结果。 */
  function loadBoundedAdm0Preview() {
    var year = rawYearFor('adm0', state.year);
    var epoch = state.epoch;
    var reqLevel = state.level;
    ensureGazetteer(year).then(function (idx) {
      if (!state.mapReady) return;
      if (epoch !== state.epoch || year !== rawYearFor('adm0', state.year)) return;
      if (state.mode !== 'geojson' || !state.eeBounded) return;
      var feats = [];
      (idx || []).forEach(function (it) { if (it && it.feature) feats.push(it.feature); });
      if (!feats.length) {
        // gazetteer 失败会 resolve []：不把 0 国当成功概览，明确失败并露出 Retry
        state.overviewStatus = null;
        state.adm0Fallback = false;
        try {
          var srcEmpty = state.map.getSource('gta-adm0');
          if (srcEmpty && typeof srcEmpty.setData === 'function') srcEmpty.setData(EMPTY_FC);
        } catch (e) { /* ignore */ }
        setStatus('error', tr('map.msg.eeBoundedAdm0Failed',
          'Vector tiles unavailable and {year} ADM0 overview could not be loaded. Use Retry to try again.',
          { year: year }), true);
        return;
      }
      var fc = { type: 'FeatureCollection', features: feats };
      var entry = { fc: fc, count: feats.length, missing: [], grades: countGrades(fc), index: null };
      state.adm0Fallback = reqLevel !== 'adm0';
      applyDataset('adm0', year, entry);
      if (reqLevel !== 'adm0') {
        setOverviewStatus('error', tr('map.msg.eeBounded',
          '{tag} unavailable — showing {year} ADM0 overview (full ADM1/ADM2 files are never downloaded).',
          { tag: LEVEL_NAMES[reqLevel].tag, year: year }), true);
      } else {
        // 请求就是 ADM0 但原生矢量仍不可用：明确失败阶段与 Retry（重取 manifest/blocks 恢复 native）
        setOverviewStatus('error', tr('map.msg.eeBoundedAdm0',
          'Vector tiles unavailable — showing {year} ADM0 overview. Use Retry to reload native vector tiles.',
          { year: year }), true);
      }
    }).catch(function (err) {
      if (!state.mapReady) return;
      if (epoch !== state.epoch || year !== rawYearFor('adm0', state.year)) return;
      if (state.mode !== 'geojson' || !state.eeBounded) return;
      state.overviewStatus = null;
      state.adm0Fallback = false;
      setStatus('error', tr('map.msg.dataUnavailable', 'Data not available ({msg}). Please try again later.',
        { msg: (err && err.message) || String(err) }), true);
    });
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

  function sourceBuilt(sid) {
    try { return !!(state.map && state.map.getSource(sid)); } catch (e) { return false; }
  }

  /** 某层级当前已建 source id 列表（懒建：未建/缺失不请求；ADM2 按大洲分片）。
   *  非 ADM2 还要求已记账的 URL 对应当前年份，旧年 source 绝不计入可用。 */
  function sourceIds(level) {
    if (state.mode === 'pmtiles' && level === 'adm2') {
      return adm2Continents().map(function (c) { return ADM2_SRC + c; }).filter(sourceBuilt);
    }
    var sid = 'gta-' + level;
    if (!sourceBuilt(sid)) return [];
    var expected = pmtilesUrlFor(level, state.year);
    var active = state.vectorUrls[sid];
    if (active && active !== expected) return [];
    return [sid];
  }

  /** manifest 中是否存在可用的某层/某年/某洲分片 */
  function manifestHasFile(level, year, continent) {
    if (!pmtilesIndex || !Array.isArray(pmtilesIndex.files)) return false;
    for (var i = 0; i < pmtilesIndex.files.length; i++) {
      var f = pmtilesIndex.files[i];
      if (!f || f.level !== level) continue;
      if (level === 'adm2') {
        if (continent && f.continent !== continent) continue;
      } else if (Number(f.year) !== Number(year)) continue;
      if (f.empty_placeholder === true || Number(f.unit_count) === 0) continue;
      return true;
    }
    return false;
  }

  /** 移除某 source 的填充/线图层与 source，并清掉 URL 记账 */
  function removeLevelSource(map, sid) {
    removeLayerSafe(map, sid + '-fill');
    removeLayerSafe(map, sid + '-line');
    removeSourceSafe(map, sid);
    delete state.vectorUrls[sid];
  }

  /** 对已建 source 换 URL：成功（不抛错）才记账；失败则移除旧 source，避免旧年数据残留。
   *  forceReload=true 用于 Retry：即使 URL 未变也重建 source，真实重取此前失败的块/清除 errorTiles。 */
  function applySourceUrl(map, sid, url, forceReload) {
    var src = map.getSource(sid);
    if (!src || typeof src.setUrl !== 'function') return false;
    if (!forceReload && state.vectorUrls[sid] === url) return true;
    try {
      src.setUrl(url);
      state.vectorUrls[sid] = url;
      return true;
    } catch (e) {
      console.warn('[GTAmap map] source.setUrl 失败，移除旧年 source:', sid, e);
      removeLevelSource(map, sid);
      return false;
    }
  }

  /** 懒建当前 level 所需的原生 source/图层；缺失/旧年不显示、不抛错、不阻挡当前可用层 */
  function ensureLevelLayers(map, level, year) {
    if (state.mode !== 'pmtiles' || !map) return;
    var proj = state.ee ? (state.projection || EE_PROJECTION) : null;
    if (level === 'adm0' || level === 'adm1') {
      var has = manifestHasFile(level, year);
      state.missingLevels[level] = !has;
      var sid = 'gta-' + level;
      var url = pmtilesUrlFor(level, year);
      if (!has) {
        // 新年份 manifest 无该层分片：移除已建旧年 source，绝不让旧年数据冒充新年
        if (map.getSource(sid)) removeLevelSource(map, sid);
        return;
      }
      if (map.getSource(sid)) {
        if (state.vectorUrls[sid] === url) return;
        if (applySourceUrl(map, sid, url)) return;
        // setUrl 失败：旧 source 已被移除，继续重建
      }
      var def = { type: 'vector', url: url, maxzoom: PMTILES_MAXZOOM };
      if (proj) def.projection = proj;
      addDataLayerPair(map, sid, def, level);
      state.vectorUrls[sid] = url;
      return;
    }
    var any = false;
    adm2Continents().forEach(function (c) {
      var sid = ADM2_SRC + c;
      if (!manifestHasFile('adm2', ADM2_ONLY_YEAR, c)) {
        state.missingContinents[c] = true;
        if (map.getSource(sid)) removeLevelSource(map, sid);
        return;
      }
      any = true;
      delete state.missingContinents[c];
      if (map.getSource(sid)) return;
      var url = pmtilesAdm2Url(c);
      var def = { type: 'vector', url: url, maxzoom: PMTILES_MAXZOOM };
      if (proj) def.projection = proj;
      addDataLayerPair(map, sid, def, 'adm2');
      state.vectorUrls[sid] = url;
    });
    state.missingLevels.adm2 = !any;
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

  function lineWidthExpr() {
    return ['interpolate', ['linear'], ['zoom'], 1, 0.4, 5, 0.8, 9, 1.4, 14, 2.1, 18, 3.0];
  }

  function lineColorExpr() {
    return state.colorMode === 'grade' ? 'rgba(22, 34, 48, 0.55)' : 'rgba(12, 34, 40, 0.45)';
  }

  /**
   * 建一组 fill + line 图层。
   * sourceLayer：PMTiles 矢量源必填（adm0/adm1/adm2）；GeoJSON 源传 null。
   * GeoJSON source 显式 tolerance:0，避免 MapLibre 二次简化原始/简化几何。
   */
  function addDataLayerPair(map, sourceId, sourceDef, sourceLayer) {
    if (!sourceLayer && sourceDef && sourceDef.type === 'geojson') {
      sourceDef = Object.assign({}, sourceDef, { tolerance: 0 });
    }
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
        'line-color': lineColorExpr(),
        'line-width': lineWidthExpr()
      }
    };
    if (sourceLayer) { fill['source-layer'] = sourceLayer; line['source-layer'] = sourceLayer; }
    var lvlForSrc = sourceLayer || (sourceId === 'gta-adm1' ? 'adm1' : null);
    if (lvlForSrc === 'adm1') {
      var adm1Filter = ['!=', ['get', 'unit_id'], 'u_90e016649460'];
      fill.filter = adm1Filter;
      line.filter = adm1Filter;
    }
    map.addLayer(fill);
    map.addLayer(line);
    moveBelowHighlight(map, fill.id);
    moveBelowHighlight(map, line.id);
  }

  /** 原始精度细节层：GeoJSON source tolerance:0 + maxzoom 18，叠在总览之上、高亮之下 */
  function ensureDetailLayers(map) {
    if (layersBuilt.detail) return;
    map.addSource(DETAIL_SRC, {
      type: 'geojson',
      data: EMPTY_FC,
      tolerance: 0,
      maxzoom: DETAIL_SOURCE_MAXZOOM,
      buffer: 128
    });
    map.addLayer({
      id: DETAIL_SRC + '-fill',
      type: 'fill',
      source: DETAIL_SRC,
      layout: { visibility: 'none' },
      paint: { 'fill-color': fillColorExpr(), 'fill-opacity': fillOpacityExpr() }
    });
    map.addLayer({
      id: DETAIL_SRC + '-line',
      type: 'line',
      source: DETAIL_SRC,
      layout: { visibility: 'none' },
      paint: { 'line-color': lineColorExpr(), 'line-width': lineWidthExpr() }
    });
    moveBelowHighlight(map, DETAIL_SRC + '-fill');
    moveBelowHighlight(map, DETAIL_SRC + '-line');
    layersBuilt.detail = true;
  }

  /** 按当前模式建数据层（原生矢量只懒建当前层级所需 source） */
  function buildDataLayers(map) {
    if (layersBuilt.data) {                           // 有界回退/重建前先拆除旧数据层
      removeDataLayersSafe(map);
      layersBuilt.data = false;
    }
    var proj = state.ee ? (state.projection || EE_PROJECTION) : null;
    if (state.mode === 'pmtiles') {
      ensureLevelLayers(map, state.level, state.year); // 仅当前层级，缺失不抛错
    } else if (state.ee) {
      // 有界模式只显示 ADM0 预览（不建 ADM1/ADM2 空源）
      var def = { type: 'geojson', data: EMPTY_FC };
      if (proj) def.projection = proj;
      addDataLayerPair(map, 'gta-adm0', def, null);
    } else {
      LEVELS.forEach(function (lvl) {
        var d = { type: 'geojson', data: EMPTY_FC };
        if (proj) d.projection = proj;
        addDataLayerPair(map, 'gta-' + lvl, d, null);
      });
    }
    layersBuilt.data = true;
    applyVisibility();
  }

  /** 选中高亮（独立空 source，点击时写入完整要素几何） */
  function ensureHighlightLayers(map) {
    if (layersBuilt.highlight) return;
    map.addSource('gta-highlight', { type: 'geojson', data: EMPTY_FC, tolerance: 0 });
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
    if (state.basemapModule) { layersBuilt.labels = true; return; }
    map.addSource('esri-labels', {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      maxzoom: 16
    });
    map.addLayer({ id: 'esri-labels', type: 'raster', source: 'esri-labels' });
    layersBuilt.labels = true;
  }

  function detailMatches(level) {
    return !!(state.detail.active && state.detail.level === level &&
      state.detail.year === rawYearFor(level, state.year));
  }

  /** 层级可见性（PMTiles 下 ADM2 需同时切换 7 组层；细节层就绪时隐藏总览轮廓） */
  /** 枚举当前实际已建的数据 fill/line 图层（不含高亮/细节），供 applyVisibility 强制隐藏 */
  function builtDataLayerIds(map) {
    var out = [];
    try {
      var style = typeof map.getStyle === 'function' ? map.getStyle() : null;
      var layers = (style && style.layers) || [];
      for (var i = 0; i < layers.length; i++) {
        var id = layers[i] && layers[i].id ? String(layers[i].id) : '';
        if (!id) continue;
        if (id.indexOf('gta-adm0-') !== 0 && id.indexOf('gta-adm1-') !== 0 && id.indexOf('gta-adm2-') !== 0) continue;
        if (!/-fill$/.test(id) && !/-line$/.test(id)) continue;
        out.push(id);
      }
    } catch (e) { /* ignore */ }
    return out;
  }

  /** 层级可见性：对所有已建数据图层按当前 shown 与有效 active source 强制 visible/none。
   *  旧年/非当前 source 即使仍建着也必须隐藏（实测旧 ADM0 2025 残留缺陷）。 */
  function applyVisibility() {
    if (!state.map || !state.mapReady) return;
    var shown = displayedLevel();
    var detailOn = detailMatches(shown);
    var activeByLevel = {};
    LEVELS.forEach(function (lvl) {
      var map = {};
      sourceIds(lvl).forEach(function (sid) { map[sid] = true; });
      activeByLevel[lvl] = map;
    });
    builtDataLayerIds(state.map).forEach(function (id) {
      var lvl = id.indexOf('gta-adm0-') === 0 ? 'adm0'
        : id.indexOf('gta-adm1-') === 0 ? 'adm1'
        : id.indexOf('gta-adm2-') === 0 ? 'adm2' : null;
      if (!lvl) return;
      var srcId = id.slice(0, id.lastIndexOf('-'));
      var v = (lvl === shown && !detailOn && activeByLevel[lvl][srcId]) ? 'visible' : 'none';
      try { state.map.setLayoutProperty(id, 'visibility', v); } catch (e) { /* 层未就绪时忽略 */ }
    });
    [DETAIL_SRC + '-fill', DETAIL_SRC + '-line'].forEach(function (id) {
      try { state.map.setLayoutProperty(id, 'visibility', detailOn ? 'visible' : 'none'); } catch (e) { /* ignore */ }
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
        try { state.map.setPaintProperty(id, 'line-color', lineColorExpr()); } catch (e) { /* ignore */ }
      });
    });
    try {
      state.map.setPaintProperty(DETAIL_SRC + '-fill', 'fill-color', fillColorExpr());
      state.map.setPaintProperty(DETAIL_SRC + '-fill', 'fill-opacity', fillOpacityExpr());
      state.map.setPaintProperty(DETAIL_SRC + '-line', 'line-color', lineColorExpr());
    } catch (e) { /* ignore */ }
    refreshLegend();
  }

  /* ======================================================================
     七、PMTiles 矢量源：加载看门狗 / 层级与年份切换 / 状态条
     ====================================================================== */
  function isSourceReady(sid) {
    var src = state.map && state.map.getSource(sid);
    return !!(src && typeof src.loaded === 'function' && src.loaded());
  }

  /** 适配器公开的源加载状态；按「在途 pending / 已失败 / 就绪」区分，慢但未失败不能算 missing。 */
  function sourceLoadState(sid) {
    var src = state.map && state.map.getSource(sid);
    if (!src) return null;
    if (typeof src.getLoadState === 'function') {
      try { return src.getLoadState(); } catch (e) { /* fall through */ }
    }
    return {
      loaded: !!(typeof src.loaded === 'function' && src.loaded()),
      started: true, pending: 0, errorTiles: 1, cleanLoads: 0, tilesLoading: 0, sourceState: '', disposed: false
    };
  }
  function isSourcePending(sid) {
    var st = sourceLoadState(sid);
    if (!st || st.disposed) return false;
    return (Number(st.pending) || 0) > 0 || (Number(st.tilesLoading) || 0) > 0;
  }

  function disarmVectorWatchdog() {
    if (vectorWatchdog) { clearTimeout(vectorWatchdog); vectorWatchdog = null; }
  }

  function armVectorWatchdog(ms, epoch, pendingSince) {
    disarmVectorWatchdog();
    var guardEpoch = (epoch === undefined) ? state.epoch : epoch;
    var level = displayedLevel();                    // 缺失层级回退到 ADM0 时按实际显示层判定
    var year = state.year;
    vectorWatchdog = setTimeout(function () {
      vectorWatchdog = null;
      if (state.mode !== 'pmtiles' || !state.map || !state.mapReady) return;
      if (guardEpoch !== state.epoch) return;              // 过期年份/层级切换，忽略
      var ids = sourceIds(level);
      var notReady = ids.filter(function (id) { return !isSourceReady(id); });
      if (!notReady.length) { onVectorReady(level, year, guardEpoch); return; }
      /* 慢网络下块请求可能仍在途（T26 冷缓存 ~15s）：只要存在 pending/tilesLoading，
         就继续诚实 loading 并短轮询，绝不把 pending 说成 missing/部分完成。 */
      var pendingIds = notReady.filter(isSourcePending);
      if (pendingIds.length) {
        var since = pendingSince || Date.now();
        if (Date.now() - since < VECTOR_PENDING_MAX_WAIT_MS) {
          armVectorWatchdog(VECTOR_PENDING_POLL_MS, guardEpoch, since);
          return;
        }
      }
      if (level === 'adm2' && notReady.length < ids.length) {
        // 部分分洲不可用：沿用 GeoJSON 版语义（提示缺失大洲，显示其余大洲）
        state.missingContinents = {};
        notReady.forEach(function (id) { state.missingContinents[id.slice(ADM2_SRC.length)] = true; });
        onVectorReady(level, year, guardEpoch);
        return;
      }
      // ADM0/ADM1 不可用，或 ADM2 全部分片失败 → 有界回退（仅 ADM0 预览，不整拉 GeoJSON）
      boundedEqualEarthFallback('矢量瓦片加载失败或超时 / vector tiles failed to load: ' + notReady.join(', '));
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

  /** 等待当前视口的瓦片真正画出来；超时返回 false（交由 watchdog 真实判定，不再无条件 ready） */
  function whenTilesReady(ids, timeoutMs, cb) {
    var done = false;
    var timer = setTimeout(function () { finish(false); }, timeoutMs);
    var poll = setInterval(function () {
      if (done) return;
      var ok = ids.length > 0;
      for (var i = 0; i < ids.length; i++) {
        try { if (!state.map.isSourceLoaded(ids[i])) { ok = false; break; } }
        catch (e) { ok = false; break; }
      }
      if (ok) finish(true);
    }, 200);
    function finish(ok) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearInterval(poll);
      cb(!!ok);
    }
  }

  /** 重试：强制重新加载当前层级失败的矢量源（ADM2 仅重试失败/缺失的大洲，已就绪区域不重复请求）。
   *  缺层不写账、不抛错（applySourceUrl 失败移除旧源），一律交由 selectVector 按 active manifest 重建/回退。
   *  epoch 在 selectVector 前递增，随后切换层级/年份会让旧重试回调因 epoch 不匹配被丢弃。 */
  function forceReloadVector() {
    var level = state.level;
    var failedContinents = [];
    if (level === 'adm2') {
      failedContinents = adm2Continents().filter(function (c) {
        var sid = ADM2_SRC + c;
        return state.map.getSource(sid) && (!isSourceReady(sid) || state.missingContinents[c] === true);
      });
    }
    state.epoch++;
    state.overviewStatus = null;
    resetDetail();
    state.missingContinents = {};
    state.missingLevels = {};
    if (level !== 'adm2') {
      var sid = 'gta-' + level;
      if (state.map.getSource(sid)) applySourceUrl(state.map, sid, pmtilesUrlFor(level, state.year), true);
    } else {
      failedContinents.forEach(function (c) {
        var sid = ADM2_SRC + c;
        applySourceUrl(state.map, sid, pmtilesAdm2Url(c), true);
      });
    }
    selectVector(level, state.year);
  }

  /** 切换/加载矢量数据集（PMTiles 路径；懒建当前层 source，缺失不阻塞） */
  function selectVector(level, year) {
    if (state.mode !== 'pmtiles' || !state.map || !state.mapReady) return;
    var epoch = state.epoch;
    state.overviewStatus = null;
    resetDetail();
    state.adm0Fallback = false;
    state.missingLevels = state.missingLevels || {};

    ensureLevelLayers(state.map, level, year);

    // 当前层在 manifest 中缺失：不请求；若 ADM0 可用则原生回退并明确标注
    if (!sourceIds(level).length && level !== 'adm0') {
      ensureLevelLayers(state.map, 'adm0', year);
      if (sourceIds('adm0').length) state.adm0Fallback = true;
    }
    var shown = displayedLevel();
    applyVisibility();
    clearHighlight();
    var avail = sourceIds(shown);
    if (!avail.length) {
      // 当前层与 ADM0 都无原生源 → 有界 ADM0 GeoJSON 预览
      boundedEqualEarthFallback('manifest 无可用原生源 / no native source for ' + level);
      return;
    }

    var name = LEVEL_NAMES[level];
    setStatus('loading', tr('map.msg.loadingTiles', 'Loading vector tiles · {tag} · {year}…',
      { tag: name.tag, year: year }), false);
    armVectorWatchdog(VECTOR_LOAD_TIMEOUT_MS, epoch);
    refreshLegend();

    whenSourcesReady(avail, 8000, function (ok) {
      if (!ok || state.mode !== 'pmtiles' || epoch !== state.epoch) return;   // 超时交由看门狗统一处理（含部分缺失）
      // 元数据就绪后再等瓦片画出来；超时不再伪装 ready，交由 watchdog 判定/回退
      whenTilesReady(sourceIds(displayedLevel()), 6000, function (ok) {
        if (state.mode !== 'pmtiles' || epoch !== state.epoch) return;
        if (!ok) return;
        onVectorReady(displayedLevel(), year, epoch);
      });
    });
  }

  /** 矢量源就绪：写状态条（单元数取 index.json 预生成值）+ 刷新图例 */
  function onVectorReady(level, year, epoch) {
    if (state.mode !== 'pmtiles') return;
    if (epoch !== undefined && epoch !== state.epoch) return;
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
    if (state.adm0Fallback && state.level !== 'adm0') {
      var reqName = LEVEL_NAMES[state.level] || name;
      setOverviewStatus('error', tr('map.msg.eeLevelMissing',
        '{tag} unavailable in this manifest — showing {year} ADM0 overview (other levels are unaffected).',
        { tag: reqName.tag, year: year }), true);
    } else if (level === 'adm2' && miss.length) {
      setOverviewStatus('error', msg + ' · ' + tr('map.msg.missing', 'missing: {list}', {
        list: miss.map(localizeContinent).join(', ')
      }) + ' ' + tr('map.msg.partial', '(Some files are unavailable; remaining areas are shown.)'), true);
    } else {
      setOverviewStatus('ok', msg + ' · ' + tr('map.msg.clickHint', 'click for details'), false);
    }
    refreshLegend();
    scheduleDetailRefresh(0);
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
      setOverviewStatus('error', tr('map.msg.adm0Fallback',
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
      setOverviewStatus('error', msg + ' ' + tr('map.msg.partial', '(Some files are unavailable; remaining areas are shown.)'), false);
    } else {
      setOverviewStatus('ok', msg + ' · ' + tr('map.msg.clickHint', 'click for details'), false);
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
    state.overviewStatus = null;
    resetDetail();
    if (state.mode === 'pmtiles') { selectVector(state.level, state.year); return; }
    // Equal Earth 有界模式：切层时尝试恢复原生；只有确实不可用才走小体积 ADM0 预览
    if (state.ee) {
      if (state.eeBounded && !state.eeBooting) {
        bootEqualEarthNative(false);
        return;
      }
      loadBoundedAdm0Preview();
      return;
    }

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
      scheduleDetailRefresh(0);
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
      var lvl = displayedLevel();
      var grades = countGradesOfFeatures(renderedFeatures(lvl));
      var loaded = (grades.A || 0) + (grades.B || 0) + (grades.C || 0) + (grades.D || 0) + (grades.other || 0);
      updateLegend({ grades: grades, approx: true, loaded: loaded, total: vectorUnitCount(lvl, state.year) });
      return;
    }
    updateLegend(cache[cacheKey(displayedLevel(), state.year)]);
  }

  function updateLegend(entry) {
    if (!el.legend || !el.legendList) return;
    if (state.colorMode !== 'grade') { el.legend.hidden = true; return; }
    el.legend.hidden = false;

    var g = (entry && entry.grades) || { A: 0, B: 0, C: 0, D: 0, other: 0 };
    if (el.legendHead) {
      if (entry && entry.approx) {
        var loaded = (entry.loaded === undefined || entry.loaded === null)
          ? ((g.A || 0) + (g.B || 0) + (g.C || 0) + (g.D || 0) + (g.other || 0)) : Number(entry.loaded);
        if (!isFinite(loaded)) loaded = (g.A || 0) + (g.B || 0) + (g.C || 0) + (g.D || 0) + (g.other || 0);
        var total = Number(entry.total);
        if (!isFinite(total)) total = loaded;
        var scopeText = legendScopeText(loaded, total);
        el.legendHead.textContent = scopeText;
        el.legendHead.setAttribute('title', scopeText);
      } else {
        el.legendHead.textContent = tr('map.legend.title', 'Confidence');
        el.legendHead.removeAttribute('title');
      }
    }

    var html = '';
    ['A', 'B', 'C', 'D'].forEach(function (k) {
      var metaKey = GRADE_META[k];
      /* 显式 data-i18n 防止全局自动本地化把动态图例行（尤其 0 计数时）当成翻译文本整行扁平化 */
      html += '<li>' +
        '<span class="map-legend-swatch" style="background:' + GRADE_COLORS[k] + '"></span>' +
        '<span class="map-legend-label">' + k + ' · <span data-i18n="' + metaKey + '">' +
        escapeHtml(tr(metaKey, metaKey)) + '</span></span>' +
        '<span class="map-legend-count">' + fmtInt(g[k]) + '</span></li>';
    });
    if (g.other > 0) {
      html += '<li>' +
        '<span class="map-legend-swatch" style="background:' + GRADE_FALLBACK_COLOR + '"></span>' +
        '<span class="map-legend-label" data-i18n="map.legend.other">' +
        escapeHtml(tr('map.legend.other', 'Other')) + '</span>' +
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

  function queryVisible(point, propertiesOnly) {
    if (!state.map || !state.mapReady) return [];
    var shown = displayedLevel();
    var layers;
    if (detailMatches(shown) && state.map.getLayer(DETAIL_SRC + '-fill')) {
      layers = [DETAIL_SRC + '-fill'];
    } else {
      layers = fillIds(shown).filter(function (id) { return !!state.map.getLayer(id); });
    }
    if (!layers.length) return [];
    try {
      var opts = { layers: layers };
      if (propertiesOnly) opts.propertiesOnly = true;   // mousemove 只需命中属性，避免高 zoom 反投影百万点
      return state.map.queryRenderedFeatures(point, opts);
    } catch (e) {
      return [];
    }
  }

  /** 地图事件只绑定一次（层重建不影响） */
  function bindMapEvents(map) {
    map.on('click', onMapClick);
    map.on('moveend', function () {
      scheduleDetailRefresh(DETAIL_DEBOUNCE_MS);
    });
    var rafId = null;
    map.on('mousemove', function (e) {
      if (rafId) return;                     // 逐帧节流：ADM2 有 7 组层，避免每次移动都全量查询
      var point = e.point;
      rafId = requestAnimationFrame(function () {
        rafId = null;
        map.getCanvas().style.cursor = queryVisible(point, true).length ? 'pointer' : '';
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

  /** Prefer raw-geometry cache, then loaded GeoJSON, otherwise available PMTiles preview geometry. */
  function featureForSelection(level, props, fallback, year) {
    var yr = rawYearFor(level, year === undefined ? state.year : year);
    if (rawLoader() && normalizeRawLevel(level) !== 'adm0' && !isPolicySensitive(props) && !isFilteredOverviewUnit(level, props)) {
      var cachedRaw = findRawCached(level, yr, props);
      if (cachedRaw) return cleanFeature(cachedRaw);
    }
    var exact = findFeatureByUnitId(currentEntry(), props && props.unit_id);
    if (exact) return cleanFeature(exact);
    // ADM0：优先完整 gazetteer / 已核地理预览，绝不 merge 瓦片碎片（内部竖线/半岛尖刺）
    if (normalizeRawLevel(level) === 'adm0') {
      var complete = completeAdm0Feature(props, year);
      if (complete) return complete;
      if (state.mode === 'pmtiles' && props) {
        var one = renderedFeatures(level).filter(function (f) {
          return sameFeatureProperties(f && f.properties, props);
        })[0];
        if (one) return cleanFeature(one);
      }
      return cleanFeature(fallback);
    }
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
    if (!panel || (!panel.feature && !(panel.props && (panel.props.unit_id || panel.props.iso3 || panel.props.name)))) {
      showToast(tr('map.feature.downloadError', 'The selected feature could not be downloaded.'));
      return;
    }
    try {
      var feature = panel.feature ? cleanFeature(panel.feature) : {
        type: 'Feature', properties: Object.assign({}, panel.props || {}), geometry: null
      };
      var quality = panel.quality || 'preview';
      var startedLoading = quality === 'loading';
      var source = panel.source || null;
      var sourceYear = quality === 'full' ? (validYearValue(panel.sourceYear) || featureSourceYear(feature, panel.year)) : null;
      var policySensitive = !!panel.policySensitive;
      var explicitOriginal = !!panel.explicitOriginal;
      var panelLevel = normalizeRawLevel(panel.level);
      var globalDefault = panelLevel === 'adm0' && !explicitOriginal;
      var scope = panel.scope || (quality === 'full' ? (globalDefault ? 'CN_standard' : 'country_native') : null);
      if (button) { button.disabled = true; button.setAttribute('aria-busy', 'true'); }
      if (quality !== 'full' && (rawLoader() || globalDefault)) {
        if (policySensitive && !explicitOriginal && panelLevel !== 'adm0') {
          // 政策敏感要素不静默用 country_native 导出；需先显式查看国家包原件
          showToast(tr('map.toast.policyPreview', 'Policy-sensitive feature: showing/exporting the global overview preview. Use “View original country package geometry” to load the original explicitly.'));
        } else {
          showToast(tr('map.feature.preparing', 'Preparing {format}…', { format: format.toUpperCase() }));
          var res = await resolveRawFeatureCached(panel.level, panel.year, panel.props || (feature && feature.properties) || {}, {
            countryPackage: panelLevel === 'adm0' && explicitOriginal
          });
          if (res && res.feature) {
            var merged = Object.assign({}, (feature && feature.properties) || {}, panel.props || {}, res.feature.properties || {});
            merged.geometry_quality = 'full';
            feature = cleanFeature(res.feature);
            feature.properties = merged;
            quality = 'full';
            source = res.source || null;
            sourceYear = validYearValue(res.sourceYear) || featureSourceYear(feature, panel.year);
            scope = res.scope || (globalDefault ? 'CN_standard' : 'country_native');
            if (currentPanel && currentPanel.token === panel.token) {
              showFeaturePanel(merged, panel.level, panel.year, feature, {
                quality: 'full', source: source, sourceYear: sourceYear, token: panel.token,
                scope: scope, globalFile: !!res.globalFile,
                policySensitive: policySensitive || isPolicySensitive(merged), explicitOriginal: explicitOriginal
              });
              setHighlight(feature);
              dispatchSelectionEvent('select');
            }
          } else {
            if (quality === 'loading') quality = 'preview';
            /* 面板已经是 preview 时不再重绘 DOM（否则导出区会折叠、后续按钮点击空等）；
               仅在 loading→preview 状态迁移时更新面板并提示一次。 */
            if (startedLoading) {
              if (globalDefault) {
                showToast(tr('map.toast.globalAdm0Fallback', 'Global CN_standard ADM0 original is unavailable or failed strict validation — showing global overview preview (not a country package).'));
              } else {
                showToast(tr('map.toast.rawFallback', 'Full-resolution geometry is unavailable for this feature; showing/exporting the generalized preview.'));
              }
              if (currentPanel && currentPanel.token === panel.token) {
                showFeaturePanel(currentPanel.props, currentPanel.level, currentPanel.year, currentPanel.feature, {
                  quality: 'preview', source: null, token: panel.token,
                  policySensitive: policySensitive, explicitOriginal: false
                });
                dispatchSelectionEvent('preview');
              }
            }
          }
        }
      }
      if (!feature || !feature.geometry) throw new Error('Empty geometry');
      if (quality === 'full') {
        // 原件属性优先，绝不被概览属性覆盖；仅补充概览中缺失字段
        feature.properties = Object.assign({}, panel.props || {}, feature.properties || {});
        // 不覆盖原件 snapshot_year；如原值缺失或仅被默认成请求年，采用明确的国家包快照年
        var existingSnapshot = feature.properties.snapshot_year;
        if (existingSnapshot === undefined || existingSnapshot === null || existingSnapshot === '') {
          feature.properties.snapshot_year = sourceYear || panel.year;
        } else if (sourceYear && Number(sourceYear) !== Number(panel.year) && Number(existingSnapshot) === Number(panel.year)) {
          feature.properties.snapshot_year = sourceYear;
        }
        feature.properties.requested_year = panel.year;
      } else {
        feature.properties = Object.assign({}, feature.properties || {}, panel.props || {});
        feature.properties.snapshot_year = panel.year;
        feature.properties.requested_year = panel.year;
      }
      feature.properties.level = panel.level;
      feature.properties.geometry_quality = quality === 'full' ? 'full' : 'preview';
      feature.properties.geometry_source = quality === 'full' ? (source || 'release-package') : 'web-map-generalized';
      if (quality === 'full') {
        feature.properties.geometry_scope = (panelLevel === 'adm0' && scope === 'CN_standard') ? 'global_adm0' : 'country_package';
        feature.properties.boundary_view = scope === 'CN_standard' ? 'CN_standard' : 'country_native';
      } else {
        feature.properties.boundary_view = 'CN_standard';
      }
      // 真实反映本次导出是否由用户显式请求的原件；自动原件/实际回退均为 false
      feature.properties.explicit_original = !!(quality === 'full' && explicitOriginal);
      var exportApi = window.GTAMAP_FEATURE_EXPORT || {};
      var basename = (typeof exportApi.buildBasename === 'function')
        ? exportApi.buildBasename(feature, { level: panel.level, year: panel.year })
        : ('gtamap_' + (safeFilenamePart(panel.props && (panel.props.iso3 || panel.props.unit_id || panel.props.name)) || 'feature') + '_' + panel.level + '_' + panel.year);
      var filename = (typeof exportApi.buildFilename === 'function')
        ? exportApi.buildFilename(feature, { level: panel.level, year: panel.year, format: format })
        : basename + (format === 'shp' ? '_shp.zip' : '.' + format);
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

  var lastHighlightGeom = null;
  var lastHighlightSig = '';

  function clearHighlight() {
    lastHighlightGeom = null;
    lastHighlightSig = '';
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
    var p = feature.properties || {};
    var sig = String(p.unit_id || p.iso3 || '') + '|' + String(p.geometry_quality || '');
    // 同一几何+同一要素重复调用（如语言切换重绘面板）不重复触发适配器投影/拷贝
    if (feature.geometry && lastHighlightGeom === feature.geometry && lastHighlightSig === sig) return;
    lastHighlightGeom = feature.geometry || null;
    lastHighlightSig = sig;
    try {
      var src = state.map.getSource('gta-highlight');
      var copy = displayFeatureCopy(feature);
      if (src && copy) src.setData({ type: 'FeatureCollection', features: [copy] });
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

  /** 从当前面板提取完整渲染元数据；语言/国家名重绘必须原样回传，
   *  否则 scope/explicitOriginal/globalFile 丢失会把 country_native 原件错标为 CN_standard。 */
  function panelMetaFrom(panel) {
    return {
      quality: panel.quality,
      source: panel.source,
      sourceYear: panel.sourceYear,
      token: panel.token,
      hydrating: panel.hydrating,
      policySensitive: panel.policySensitive,
      explicitOriginal: panel.explicitOriginal,
      locateAfterResolve: panel.locateAfterResolve,
      scope: panel.scope,
      globalFile: panel.globalFile
    };
  }

  function showFeaturePanel(props, level, year, feature, meta) {
    if (!el.panel || !el.panelBody) return;
    meta = meta || {};
    var panelToken = (meta.token !== undefined) ? meta.token : (++state.selectionSeq);
    /* 同一选中项的重绘（补全原件、语言切换、导出）保留展开的详情区，避免导出按钮突然折叠。 */
    var samePanelRender = !!(currentPanel && currentPanel.token === panelToken && el.panel && !el.panel.hidden && el.panelBody);
    var prevExportOpen = false, prevAttrsOpen = false;
    if (samePanelRender) {
      var oldExport = el.panelBody.querySelector('.map-feature-export');
      if (oldExport) prevExportOpen = !!oldExport.open;
      var oldAttrs = el.panelBody.querySelector('.map-feature-attrs');
      if (oldAttrs) prevAttrsOpen = !!oldAttrs.open;
    }
    var featureQuality = (feature && feature.properties && feature.properties.geometry_quality) || '';
    var quality = meta.quality || (featureQuality === 'full' ? 'full' : 'preview');
    var geomSource = meta.source || (feature && feature.properties && feature.properties.geometry_source) || null;
    var srcYear = validYearValue(meta.sourceYear) || featureSourceYear(feature, year);
    var policySensitive = (meta.policySensitive !== undefined) ? !!meta.policySensitive : isPolicySensitive(props);
    currentPanel = {
      props: props,
      level: level,
      year: year,
      sourceYear: srcYear,
      feature: cleanFeature(feature),
      quality: quality,
      source: geomSource,
      token: panelToken,
      hydrating: !!meta.hydrating,
      policySensitive: policySensitive,
      explicitOriginal: !!meta.explicitOriginal,
      locateAfterResolve: !!meta.locateAfterResolve,
      scope: meta.scope || ((normalizeRawLevel(level) === 'adm0' && quality === 'full') ? 'CN_standard' : (quality === 'full' ? 'country_native' : null)),
      globalFile: !!meta.globalFile
    };
    var name = LEVEL_NAMES[level] || LEVEL_NAMES[state.level];
    var rows = '';

    function row(label, valueHtml) {
      rows += '<div class="map-prop"><dt>' + label + '</dt><dd>' + valueHtml + '</dd></div>';
    }

    var displayName = localizedFeatureName(props, level);
    var localizedNamesPending = normalizeRawLevel(level) === 'adm0' && currentUiLang() !== 'en' && !countryNameState.names && !countryNameState.failed;
    if (localizedNamesPending) loadCountryNames();
    el.panelTitle.textContent = displayName || (localizedNamesPending ? '…' : tr('map.panel.unnamed', '(未命名 / unnamed)'));

    row(tr('map.row.name', '名称 / Name'), '<strong>' + escapeHtml(displayName || (localizedNamesPending ? '…' : '—')) + '</strong>');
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

    var qualityCls = quality === 'full' ? 'is-full' : (quality === 'loading' ? 'is-loading' : 'is-preview');
    var crossYear = quality === 'full' && srcYear && Number(srcYear) !== Number(year);
    var qualityText = quality === 'full'
      ? (crossYear
        ? tr('map.quality.crossYear', 'Full resolution · source {sourceYear} (requested {year})', { sourceYear: srcYear, year: year })
        : tr('map.quality.fullSelected', 'Full resolution · selected feature'))
      : (quality === 'loading' ? tr('map.quality.loading', 'Resolving full-resolution geometry…') : tr('map.quality.preview', 'Generalized preview'));
    row(tr('map.row.geometry', 'Geometry'), '<span class="map-quality-badge ' + qualityCls + '" data-geometry-quality="' + escapeHtml(quality) + '"' +
      (srcYear ? ' data-source-year="' + escapeHtml(String(srcYear)) + '"' : '') + '>' + escapeHtml(qualityText) + '</span>');
    if (quality === 'full' && srcYear) {
      var srcYearHtml = '<span class="num" data-source-year-value="' + escapeHtml(String(srcYear)) + '">' + escapeHtml(String(srcYear)) + '</span>';
      if (crossYear) srcYearHtml += ' · <span class="map-year-hint">' + escapeHtml(tr('map.year.sourceYearHint',
        'Requested year {year}; original geometry source year {sourceYear} (not a same-year snapshot).',
        { year: year, sourceYear: srcYear })) + '</span>';
      row(tr('map.row.sourceYear', 'Source year'), srcYearHtml);
    }
    if (geomSource) {
      row(tr('map.row.geometrySource', 'Geometry source'), '<span class="mono">' + escapeHtml(String(geomSource)) + '</span>');
    }
    var lvlNormForPolicy = normalizeRawLevel(level);
    if (policySensitive || (lvlNormForPolicy === 'adm0' && quality === 'full')) {
      var viewText;
      if (quality === 'full') {
        viewText = currentPanel.scope === 'CN_standard'
          ? tr('map.policy.globalAdm0', 'Global CN_standard original (global ADM0 file)')
          : tr('map.policy.countryNative', 'Country package original (country_native) — may differ from global overview policy');
      } else {
        viewText = tr('map.policy.globalOverview', 'Global overview policy (CN_standard); country package originals are not auto-substituted');
      }
      row(tr('map.row.policy', 'Boundary view'), escapeHtml(viewText));
    }

    if (props.parent_unit_id) {
      var names = getParentNames(currentEntry(), cacheKey(displayedLevel(), state.year));
      var pn = names[props.parent_unit_id];
      row(tr('map.row.parent', 'Parent unit'), pn ? escapeHtml(pn) : '<span class="mono">' + escapeHtml(props.parent_unit_id) + '</span>');
    }

    if (props.unit_id) row('unit_id', '<span class="tag">' + escapeHtml(props.unit_id) + '</span>');
    var srcVintage = String(props.src_vintage == null ? '' : props.src_vintage).trim();
    if (srcVintage) row(tr('map.row.srcVintage', 'Actual source year'), escapeHtml(srcVintage));
    var geomOrigin = String(props.geom_origin == null ? '' : props.geom_origin).trim();
    if (geomOrigin) row(tr('map.row.geomOrigin', 'Geometry origin'), escapeHtml(geomOrigin));
    var srcLicense = String(props.src_license == null ? '' : props.src_license).trim();
    if (srcLicense) {
      var shownLicense = srcLicense;
      if (window.GTAMAP_SOURCE_I18N && typeof window.GTAMAP_SOURCE_I18N.license === 'function') {
        try {
          var licLang = (window.GTAMAP_I18N && typeof window.GTAMAP_I18N.getLang === 'function' && window.GTAMAP_I18N.getLang()) ||
            String(document.documentElement.lang || 'en').split('-')[0].toLowerCase();
          shownLicense = window.GTAMAP_SOURCE_I18N.license(srcLicense, licLang) || srcLicense;
        } catch (e) { shownLicense = srcLicense; }
      }
      row(tr('map.row.srcLicense', 'Source licence'), escapeHtml(shownLicense));
    }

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
      return link;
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
    var feedbackParams = new URLSearchParams();
    if (/^[A-Z]{3}$/.test(iso)) feedbackParams.set('iso3', iso);
    feedbackParams.set('year', String(year));
    feedbackParams.set('level', String(level || '').toLowerCase());
    var feedbackUrl = '/feedback?' + feedbackParams.toString();
    var feedbackLink = action(feedbackUrl, tr('map.panel.feedback', 'Report / submit a clue'), false);
    feedbackLink.id = 'map-feedback-link';
    feedbackLink.dataset.feedbackContext = feedbackParams.toString();
    var canExplicitCountry = !!rawLoader() && quality !== 'loading' && (
      (policySensitive && quality !== 'full' && normalizeRawLevel(level) !== 'adm0') ||
      (normalizeRawLevel(level) === 'adm0' && !(quality === 'full' && currentPanel.scope === 'country_native'))
    );
    if (canExplicitCountry) {
      var viewOriginalLink = action('#map-panel', tr('map.action.viewOriginal', 'View original country package geometry'), true);
      viewOriginalLink.id = 'map-view-original';
      viewOriginalLink.addEventListener('click', function (ev) {
        ev.preventDefault();
        requestExplicitOriginal(currentPanel);
      });
    }
    el.panelBody.appendChild(actions);
    if (currentPanel.feature) {
      var selectedPanel = currentPanel;
      var exportDetails = document.createElement('details');
      exportDetails.className = 'map-feature-details map-feature-export';
      if (prevExportOpen) exportDetails.open = true;
      exportDetails.addEventListener('toggle', function () {
        if (exportDetails.open && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 760px)').matches) {
          try { exportDetails.scrollIntoView({ block: 'nearest', behavior: 'auto' }); } catch (e) { /* ignore */ }
        }
      });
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
      var noteCls = quality === 'full' ? ' is-full' : (quality === 'loading' ? '' : ' is-preview');
      downloadNote.className = 'map-feature-download-note' + noteCls;
      downloadNote.textContent = quality === 'full'
        ? tr('map.feature.downloadNoteFull', 'Export uses full-resolution release-package geometry (original coordinates, not clipped).')
        : (quality === 'loading'
          ? tr('map.feature.downloadNoteLoading', 'Resolving full-resolution geometry for export… If unavailable, the generalized preview is used and labeled.')
          : tr('map.feature.downloadNotePreview', 'Export uses generalized web-map geometry (not full resolution).'));
      exportDetails.appendChild(downloadNote);
      el.panelBody.appendChild(exportDetails);
      try { if (window.GTAMAP_FEATURE_EXPORT && typeof window.GTAMAP_FEATURE_EXPORT.warmup === 'function') window.GTAMAP_FEATURE_EXPORT.warmup(); } catch (e) { /* ignore */ }
    }
    var details = document.createElement('details');
    details.className = 'map-feature-details map-feature-attrs';
    if (prevAttrsOpen) details.open = true;
    var summary = document.createElement('summary');
    summary.textContent = tr('simple.map.attributes', 'More attributes');
    details.appendChild(summary);
    var attributes = document.createElement('dl');
    attributes.innerHTML = detailRows; details.appendChild(attributes);
    el.panelBody.appendChild(details);
    var panelWasHidden = !!el.panel.hidden;
    el.panel.hidden = false;
    if (panelWasHidden && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 760px)').matches) {
      try { el.panel.scrollIntoView({ block: 'nearest', behavior: 'auto' }); } catch (e) { /* ignore */ }
    }
    persistSelectionState();
  }

  function selectionPayload() {
    if (!currentPanel) return null;
    var p = currentPanel.props || {};
    var f = currentPanel.feature ? cleanFeature(currentPanel.feature) : null;
    if (f) f.properties = Object.assign({}, f.properties || {}, p);
    var q = currentPanel.quality || 'preview';
    var srcYear = q === 'full' ? (validYearValue(currentPanel.sourceYear) || featureSourceYear(f, currentPanel.year)) : null;
    return {
      unit_id: p.unit_id || (f && f.properties && f.properties.unit_id) || null,
      iso3: p.iso3 || (f && f.properties && f.properties.iso3) || '',
      level: currentPanel.level,
      year: currentPanel.year,
      requested_year: currentPanel.year,
      source_year: srcYear,
      geometry_quality: q,
      geometry_source: currentPanel.source || null,
      geometry_scope: currentPanel.scope || null,
      policy_sensitive: !!currentPanel.policySensitive,
      explicit_original: !!currentPanel.explicitOriginal,
      degraded: !!state.degraded,
      map_ready: !!state.mapReady,
      view_mode: state.degraded ? 'svg' : (state.mapReady ? (state.ee ? 'equal-earth' : 'initializing') : 'initializing'),
      projection: state.projection || null,
      feature: f,
      props: p
    };
  }

  function dispatchSelectionEvent(reason) {
    var payload = selectionPayload();
    var detail = payload ? Object.assign({ reason: reason }, payload) : { reason: reason, selection: null };
    try {
      if (typeof CustomEvent === 'function') {
        document.dispatchEvent(new CustomEvent('gtamap:selectionchange', { detail: detail, bubbles: true }));
        if (!payload) document.dispatchEvent(new CustomEvent('gtamap:selectionclear', { detail: detail, bubbles: true }));
      }
    } catch (e) { /* ignore */ }
  }

  function requestExplicitOriginal(panel) {
    if (!panel || !rawLoader()) return;
    var token = ++state.selectionSeq;
    if (state.selectionAbort) { try { state.selectionAbort.abort(); } catch (e) { /* ignore */ } state.selectionAbort = null; }
    showFeaturePanel(panel.props, panel.level, panel.year, panel.feature, {
      quality: 'loading', source: null, token: token,
      policySensitive: !!panel.policySensitive, explicitOriginal: true
    });
    dispatchSelectionEvent('loading');
    hydratePanel(token, panel.props, panel.level, panel.year, { countryPackage: true });
  }

  function fetchBaselinePreviewFeature(level, year, props, sensitive) {
    return Promise.resolve().then(function () {
      if (!props || !props.unit_id) return null;
      var lv = normalizeRawLevel(level);
      var yr = rawYearFor(lv, year);
      var apiLevel = lv === 'adm1' ? 1 : lv === 'adm2' ? 2 : 0;
      var url = '/api/community/unit?year=' + encodeURIComponent(String(yr)) +
        '&level=' + apiLevel + '&id=' + encodeURIComponent(String(props.unit_id)) +
        (sensitive ? '&version=0' : '');
      return fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' }).then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      }).then(function (json) {
        var f = json && json.feature;
        if (!f || !f.geometry || !isPolygonGeometry(f.geometry)) return null;
        var nf = cleanFeature(f);
        if (!nf) return null;
        var fp = nf.properties || {};
        var reqUid = String((props && props.unit_id) || '').trim();
        var reqIso = String((props && props.iso3) || '').trim().toUpperCase();
        if (!reqUid || String(fp.unit_id || '').trim() !== reqUid) return null;
        if (reqIso && String(fp.iso3 || '').trim().toUpperCase() !== reqIso) return null;
        var flv = String(fp.level == null ? '' : fp.level).trim().toLowerCase();
        if (flv === '0') flv = 'adm0'; else if (flv === '1') flv = 'adm1'; else if (flv === '2') flv = 'adm2';
        if (!flv || flv !== lv) return null;
        if (validYearValue(fp.snapshot_year) !== yr) return null;
        nf.properties = Object.assign({}, props || {}, nf.properties || {}, { geometry_quality: 'preview' });
        return {
          feature: nf,
          quality: 'preview',
          source: 'community-baseline-preview',
          requestedYear: yr,
          sourceYear: featureSourceYear(nf, yr)
        };
      }).catch(function () { return null; });
    });
  }

  function applyBaselinePreviewFallback(token, props, level, year, sensitive) {
    var cur = currentPanel;
    if (!cur || cur.token !== token) return;
    if (cur.feature && cur.feature.geometry && !cur.locateAfterResolve) {
      showFeaturePanel(cur.props, cur.level, cur.year, cur.feature, {
        quality: 'preview', source: cur.source || null, token: token,
        policySensitive: sensitive, explicitOriginal: false,
        locateAfterResolve: false
      });
      dispatchSelectionEvent('preview');
      return;
    }
    fetchBaselinePreviewFeature(level, year, props, sensitive).then(function (preview) {
      if (token !== state.selectionSeq || !currentPanel || currentPanel.token !== token) return;
      if (!preview || !preview.feature) {
        showFeaturePanel(currentPanel.props, currentPanel.level, currentPanel.year, currentPanel.feature, {
          quality: 'preview', source: null, token: token,
          policySensitive: sensitive, explicitOriginal: false
        });
        dispatchSelectionEvent('preview');
        return;
      }
      var merged = Object.assign({}, currentPanel.props || {}, preview.feature.properties || {});
      var locPrev = !!currentPanel.locateAfterResolve;
      var prevLevelForFit = currentPanel.level;
      showFeaturePanel(merged, currentPanel.level, currentPanel.year, preview.feature, {
        quality: 'preview', source: preview.source, sourceYear: preview.sourceYear, token: token,
        policySensitive: sensitive, explicitOriginal: false,
        locateAfterResolve: locPrev
      });
      setHighlight(preview.feature);
      if (locPrev) fitSelectionBounds(preview.feature, prevLevelForFit, token);
      dispatchSelectionEvent('preview');
    });
  }

  function hydratePanel(token, props, level, year, opts) {
    opts = opts || {};
    var lv = normalizeRawLevel(level);
    var countryPackage = !!(opts && opts.countryPackage);
    var globalDefault = lv === 'adm0' && !countryPackage;
    var loader = rawLoader();
    var globalMod = (globalDefault && window.GTAMAP_GLOBAL_ADM0 && typeof window.GTAMAP_GLOBAL_ADM0.getFeature === 'function');
    if (!loader && !globalMod) {
      if (globalDefault) showToast(tr('map.toast.globalAdm0Fallback', 'Global CN_standard ADM0 original is unavailable or failed strict validation — showing global overview preview (not a country package).'));
      var sensitiveNoLoader = !!(currentPanel && currentPanel.policySensitive);
      applyBaselinePreviewFallback(token, props, level, year, sensitiveNoLoader);
      return;
    }
    var explicit = !!(currentPanel && currentPanel.explicitOriginal);
    var sensitive = !!(currentPanel && currentPanel.policySensitive);
    if (state.selectionAbort) { try { state.selectionAbort.abort(); } catch (e) { /* ignore */ } state.selectionAbort = null; }
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    state.selectionAbort = ctrl;
    var rawOpts = { countryPackage: countryPackage };
    if (ctrl) rawOpts.signal = ctrl.signal;
    resolveRawFeatureCached(level, year, props || {}, rawOpts).then(function (res) {
      if (token !== state.selectionSeq) return;
      if (!currentPanel || currentPanel.token !== token) return;
      state.selectionAbort = null;
      if (!res || !res.feature) {
        if (globalDefault) {
          showToast(tr('map.toast.globalAdm0Fallback', 'Global CN_standard ADM0 original is unavailable or failed strict validation — showing global overview preview (not a country package).'));
        }
        if (currentPanel && currentPanel.token === token) {
          applyBaselinePreviewFallback(token, props, level, year, sensitive);
        }
        return;
      }
      var resScope = res.scope || (globalDefault ? 'CN_standard' : 'country_native');
      var locateAfterResolve = !!currentPanel.locateAfterResolve;
      var panelLevelForFit = currentPanel.level;
      var merged = Object.assign({}, currentPanel.props || {}, res.feature.properties || {});
      merged.geometry_quality = 'full';
      var f = {
        type: 'Feature',
        properties: Object.assign({}, merged, { geometry_quality: 'full' }),
        geometry: res.feature.geometry
      };
      if (res.feature.id !== undefined) f.id = res.feature.id;
      showFeaturePanel(merged, currentPanel.level, currentPanel.year, f, {
        quality: 'full', source: res.source || null,
        sourceYear: validYearValue(res.sourceYear) || featureSourceYear(res.feature, currentPanel.year),
        token: token,
        scope: resScope,
        globalFile: !!res.globalFile,
        policySensitive: sensitive || isPolicySensitive(merged),
        explicitOriginal: explicit,
        locateAfterResolve: locateAfterResolve
      });
      setHighlight(f);
      if (locateAfterResolve) fitSelectionBounds(f, panelLevelForFit, token);
      dispatchSelectionEvent('full');
    });
  }

  function openSelection(props, level, year, feature, initialQuality, explicitOriginal, locateAfterResolve) {
    var token = ++state.selectionSeq;
    if (state.selectionAbort) { try { state.selectionAbort.abort(); } catch (e) { /* ignore */ } state.selectionAbort = null; }
    var loader = rawLoader();
    var lv = normalizeRawLevel(level);
    var sensitive = isPolicySensitive(props) || isPolicySensitive(feature && feature.properties);
    var explicit = !!explicitOriginal;
    var globalDefault = lv === 'adm0' && !explicit;
    var globalReady = !!(window.GTAMAP_GLOBAL_ADM0 && typeof window.GTAMAP_GLOBAL_ADM0.getFeature === 'function');
    var fq = (feature && feature.properties && feature.properties.geometry_quality) || '';
    var quality = initialQuality || (fq === 'full' ? 'full' : 'preview');
    if (lv === 'adm0' && !explicit) quality = 'preview'; // ADM0 始终走全球核准原件路径
    if (sensitive && quality === 'full' && !explicit && lv !== 'adm0') quality = 'preview';
    var allowAuto = !sensitive || explicit || globalDefault;
    var canAttempt = allowAuto && (!!loader || (globalDefault && globalReady) || globalDefault);
    if (canAttempt && quality !== 'full') quality = 'loading';
    showFeaturePanel(props, level, year, feature, {
      quality: quality,
      source: (feature && feature.properties && feature.properties.geometry_source) || null,
      token: token,
      hydrating: !!(canAttempt && quality === 'loading'),
      policySensitive: sensitive,
      explicitOriginal: explicit,
      locateAfterResolve: !!locateAfterResolve
    });
    if (feature) setHighlight(feature);
    dispatchSelectionEvent(quality === 'loading' ? 'loading' : quality);
    if (canAttempt && quality !== 'full') hydratePanel(token, props, level, year, { countryPackage: explicit && lv === 'adm0' });
    else if ((!feature || !feature.geometry) && (!loader || locateAfterResolve)) applyBaselinePreviewFallback(token, props, level, year, sensitive);
  }

  function closePanel() {
    currentPanel = null;
    state.selectionSeq++;
    if (state.selectionAbort) { try { state.selectionAbort.abort(); } catch (e) { /* ignore */ } state.selectionAbort = null; }
    if (el.panel) el.panel.hidden = true;
    persistSelectionState();
    clearHighlight();
    dispatchSelectionEvent('clear');
  }

  function onMapClick(e) {
    var feats = queryVisible(e.point);
    if (!feats || !feats.length) { closePanel(); return; }

    var hit = feats[0];
    var props = hit.properties || {};
    var level = displayedLevel();
    var year = rawYearFor(level, state.year);
    // 总览/瓦片命中先即时显示，再异步解析原始精度完整几何（失败诚实标注 preview）
    var full = featureForSelection(level, props, hit, year);
    openSelection(props, level, year, full, (props.geometry_quality === 'full' ? 'full' : 'preview'));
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
      if (el.search && el.search.value.trim() && el.searchResults && !el.searchResults.hidden) {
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
      if (el.search && el.search.value.trim() && el.searchResults && !el.searchResults.hidden) {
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
    var qIso = /^[a-z]{3}$/.test(qL) ? qL.toUpperCase() : '';
    var exactIso = !!qIso && items.some(function (it) { return it && it.iso3 && String(it.iso3).toUpperCase() === qIso; });
    var seen = {};
    var out = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it) continue;
      if (isFilteredOverviewUnit(it.level, it.props)) continue;
      if (exactIso && String(it.iso3 || '').toUpperCase() !== qIso) continue;
      var uid = (it.props && it.props.unit_id) || it.unit_id || (it.name + '|' + it.iso3);
      if (seen[uid]) continue;
      seen[uid] = true;
      var nL = String(it.name || '').toLowerCase();
      var score = -1;
      if (it.iso3 && it.iso3.toLowerCase() === qL) score = 3;
      else if (qL && nL.indexOf(qL) === 0) score = 2;
      else if (qL && nL.indexOf(qL) !== -1) score = 1;
      else if (it.iso3 && it.iso3.toLowerCase().indexOf(qL) === 0) score = 1;
      var countryScore = matchCountryNameQuery(qL, it.iso3);
      if (countryScore > score) score = countryScore;
      if (score < 0) continue;
      it._score = score + (it.level === state.level ? 0.5 : 0); // 当前层级微加权
      out.push(it);
    }
    out.sort(function (a, b) { return b._score - a._score; });
    return out;
  }

  /** 跨数据集搜索：当前层级优先；当前层级有结果时不混入低层级；无结果才回退 ADM0 定位国家 */
  function searchAll(q) {
    var items = state.mode === 'pmtiles' ? vectorSearchCandidates() : geojsonSearchCandidates();
    if (apiSearch.key === state.level + '|' + state.year && apiSearch.q === q && apiSearch.items.length) {
      items = items.concat(apiSearch.items);
    }
    var ranked = rankSearch(items, q);
    if (state.level !== 'adm0') {
      var same = ranked.filter(function (it) { return it.level === state.level; });
      if (same.length) return same.slice(0, 50);
      return ranked.filter(function (it) { return it.level === 'adm0'; }).slice(0, 50);
    }
    return ranked.slice(0, 50);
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
      var shownName = searchDisplayName(it) || it.iso3 || '';
      html += '<button type="button" class="map-search-item' + (i === 0 ? ' is-active' : '') + '" data-idx="' + i + '">' +
        '<span class="s-name">' + escapeHtml(shownName) + '</span>' +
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

  // OL padding 顺序为上、右、下、左；根据面板与地图的实际交叠留出可见区域。
  function selectionFitPadding() {
    var padding = [42, 42, 42, 42];
    if (!el.map || !el.panel || el.panel.hidden || !el.map.getBoundingClientRect || !el.panel.getBoundingClientRect) return padding;
    var map = el.map.getBoundingClientRect();
    var panel = el.panel.getBoundingClientRect();
    var width = map.right - map.left, height = map.bottom - map.top;
    if (!(width > 0 && height > 0)) return padding;
    var overlapWidth = Math.max(0, Math.min(map.right, panel.right) - Math.max(map.left, panel.left));
    var overlapHeight = Math.max(0, Math.min(map.bottom, panel.bottom) - Math.max(map.top, panel.top));
    if (overlapWidth > 0 && overlapHeight > 0) {
      if (overlapWidth >= width * 0.6 && panel.bottom >= map.bottom - 32) {
        padding[2] = Math.max(42, map.bottom - Math.max(map.top, panel.top) + 42);
      } else if (panel.left >= map.left + width / 2) {
        padding[1] = Math.max(42, map.right - Math.max(map.left, panel.left) + 42);
      }
    }
    // 极窄视口保留至少 24px 的可用宽高，避免 OL fit 得到非正尺寸。
    padding[3] = Math.min(padding[3], Math.max(0, (width - 24) / 2));
    padding[0] = Math.min(padding[0], Math.max(0, (height - 24) / 2));
    padding[1] = Math.min(padding[1], Math.max(0, width - padding[3] - 24));
    padding[2] = Math.min(padding[2], Math.max(0, height - padding[0] - 24));
    return padding;
  }

  function fitMapBounds(b, level) {
    if (!b || !state.map || !state.mapReady) return;
    var arr = lngLatBoundsToArray(b);
    if (!arr) return;
    var lv = normalizeRawLevel(level);
    var maxZoom = lv === 'adm0' ? 9 : lv === 'adm1' ? 12 : 13;
    try {
      // 适配器 fitBounds 接收经纬 bounds 并保守投影到 EPSG:8857
      state.map.fitBounds(arr, { padding: selectionFitPadding(), duration: 1200, maxZoom: maxZoom });
    } catch (e) { /* ignore */ }
  }

  function fitSelectionBounds(feature, level, token) {
    if (token !== state.selectionSeq || !currentPanel || currentPanel.token !== token) return;
    var lv = normalizeRawLevel(level);
    var maxZoom = lv === 'adm0' ? 9 : lv === 'adm1' ? 12 : 13;
    // 优先真实 projected geom extent：小几何投影包络；大几何（ATA 原件）保守 projectBounds
    try {
      var ext = projectedFeatureExtent(feature);
      if (ext && isFinite(ext[0]) && state.map && typeof state.map.fitExtent === 'function') {
        state.map.fitExtent(ext, { padding: selectionFitPadding(), duration: 1200, maxZoom: maxZoom });
        return;
      }
    } catch (e) { /* fall through */ }
    fitMapBounds(bboxOfFeature(feature), level);
  }

  function isVerifiedImmediateCachedGeometry(f, level, year, selProps) {
    if (!f || !f.geometry || !selProps) return false;
    var p = f.properties || {};
    if (String(p.geometry_quality || '') !== 'full') return false;
    var uid = String(selProps.unit_id || '').trim();
    var iso = String(selProps.iso3 || '').trim().toUpperCase();
    if (!uid || !iso) return false; // 身份不完整时不走即时 bbox，交给同请求路径
    if (String(p.unit_id || '').trim() !== uid) return false;
    if (String(p.iso3 || '').trim().toUpperCase() !== iso) return false;
    var lv = normalizeRawLevel(level);
    var pl = String(p.level == null ? '' : p.level).trim().toLowerCase();
    if (pl === '1') pl = 'adm1'; else if (pl === '2') pl = 'adm2'; else if (pl === '0') pl = 'adm0';
    if (!pl || pl !== lv) return false;
    return validYearValue(p.snapshot_year) === rawYearFor(lv, year);
  }

  function selectSearchResult(it) {
    if (!it) return;
    if (el.searchResults) el.searchResults.hidden = true;
    if (el.search && typeof el.search.blur === 'function') { try { el.search.blur(); } catch (e) { /* ignore */ } }

    // 严格身份选中：补齐 unit_id / iso3 / name / snapshot_year 后再查询原件
    var selProps = Object.assign({}, (it && it.props) || {}, {
      unit_id: (it && it.props && it.props.unit_id) || (it && it.unit_id) || null,
      iso3: (it && it.props && it.props.iso3) || (it && it.iso3) || '',
      name: (it && it.props && it.props.name) || (it && it.name) || ''
    });
    if (selProps.snapshot_year === undefined || selProps.snapshot_year === null || selProps.snapshot_year === '') selProps.snapshot_year = it.year;
    var full = featureForSelection(it.level, selProps, it.feature, it.year);
    var immediateFeature = (full && full.geometry) ? full : it.feature;
    var lv = normalizeRawLevel(it.level);
    var maxZoom = lv === 'adm0' ? 9 : lv === 'adm1' ? 12 : 13;
    var ext = state.ee && immediateFeature && immediateFeature.geometry && state.map &&
      typeof state.map.fitExtent === 'function' ? projectedFeatureExtent(immediateFeature) : null;
    var b = it.bbox || (!ext && bboxOfFeature(immediateFeature || it.feature));
    // 先打开面板再测量，以实际面板尺寸确定 padding；无 bounds 时保持延迟定位。
    // 搜索定位后由原件/基线补全在同 token 下允许一次必要 refit（preview 范围可能小于完整几何，
    // 如 ATA 799 点 vs 1M 点原件）；普通地图点击不传 true，不主动改变视野。
    openSelection(selProps, it.level, it.year, full || it.feature, 'preview', false, true);
    if (ext && isFinite(ext[0])) {
      try {
        state.map.fitExtent(ext, { padding: selectionFitPadding(), duration: 1200, maxZoom: maxZoom });
        return;
      } catch (e) { /* fall through */ }
    }
    if (!b) b = bboxOfFeature(immediateFeature || it.feature);
    if (b) fitMapBounds(b, it.level);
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
        loadCountryNames(); // 九语国家名匹配（未加载时显示“搜索中”，不误报无结果）
        if (needsOnDemandSearch(reqLevel)) {
          requestCommunitySearch(reqLevel, reqYear, q).then(function () {
            if (el.search && el.search.value.trim() === q && state.level === reqLevel && state.year === reqYear &&
                el.searchResults && !el.searchResults.hidden) {
              var got = searchAll(q);
              var namesPending2 = !countryNameState.names && !countryNameState.failed && !!countryNameState.pending;
              if (!got.length && (gazetteerPending[state.year] || namesPending2)) {
                el.searchResults.innerHTML = '<div class="map-search-empty">' +
                  escapeHtml(tr('map.search.loading', 'Searching…')) + '</div>';
                el.searchResults.hidden = false;
                return;
              }
              renderSearchResults(got, q);
            }
          });
        }
        var namesPending = !countryNameState.names && !countryNameState.failed && !!countryNameState.pending;
        var items = searchAll(q);
        var waitingApi = reqLevel !== 'adm0' && apiSearch.key === reqLevel + '|' + reqYear && apiSearch.q === q && apiSearch.pending;
        var hasLevelItems = reqLevel === 'adm0' || items.some(function (it) { return it.level === reqLevel; });
        /* 非英文界面九语国名尚未到位时先显示“搜索中”，避免先闪出英文国名再替换。 */
        var namesPendingLocalized = namesPending && currentUiLang() !== 'en' && items.some(function (it) { return it && normalizeRawLevel(it.level) === 'adm0'; });
        if (((!items.length || (waitingApi && !hasLevelItems)) && (waitingApi || gazetteerPending[state.year] || namesPending)) || namesPendingLocalized) {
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
        var pending = Promise.all([ensureGazetteer(state.year), loadCountryNames()]);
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
    state.epoch++;
    state.level = level;
    state.year = year;
    state.adm0Fallback = false;
    state.overviewStatus = null;
    apiSearch.key = ''; apiSearch.q = ''; apiSearch.items = []; apiSearch.pending = false; apiSearch.reqId++;
    if (el.searchResults) { el.searchResults.hidden = true; el.searchResults.innerHTML = ''; }
    if (el.search && el.search.value.trim()) {
      setTimeout(function () { el.search.dispatchEvent(new Event('input', { bubbles: true })); }, 0);
    }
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
      if (state.ee) {
        if (state.mode === 'pmtiles' && !state.eeBounded) { forceReloadVector(); return; }
        // 有界回退/启动失败：重新 configure/bootstrap native（seq 防重入并取消旧回调）
        bootEqualEarthNative(true);
        return;
      }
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
  function exposeSelectionApi() {
    window.GTAMAP_MAP_SELECTION = {
      getSelection: function () { return selectionPayload(); },
      getMapSelection: function () { return selectionPayload(); },
      resolveFeature: function (ctx) {
        ctx = ctx || {};
        var opts = { countryPackage: ctx.countryPackage === true };
        if (ctx.signal) opts.signal = ctx.signal;
        return resolveRawFeature(ctx.level || state.level, ctx.year || state.year, ctx, opts);
      },
      resolveSelectedFeature: function (ctx) { return resolveSelectedFeatureApi(ctx); }
    };
    window.getMapSelection = window.GTAMAP_MAP_SELECTION.getSelection;
    window.resolveMapSelectionFeature = window.GTAMAP_MAP_SELECTION.resolveSelectedFeature;
  }

  function init() {
    exposeSelectionApi();
    readInitialSelectionState();
    updateCommunityEntry();
    syncBasemapUiAvailability();
    setTimeout(syncBasemapUiAvailability, 0);
    if (location.protocol === 'file:') {
      showFatal('map.msg.fileProtocol');
      return; // file:// 下无法 fetch，直接降级
    }
    bindToolbar();
    bindSearch();
    bindSvgInteractions();
    syncButtons();
    if (el.shell) el.shell.setAttribute('data-map-state', 'initializing');
    // 本地 ADM0 搜索底册与九语国家名独立于地图/外部瓦片先启动
    ensureGazetteer(state.year);
    loadCountryNames();

    initMap();
    waitPendingRestore();
  }

  if (window.GTAMAP_I18N && window.GTAMAP_I18N.onLangChange) {
    window.GTAMAP_I18N.onLangChange(function () {
      syncBasemapUiAvailability();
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
        showFeaturePanel(selectedPanel.props, selectedPanel.level, selectedPanel.year, selectedPanel.feature, panelMetaFrom(selectedPanel));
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
