/* ==========================================================================
   GTAmap 下载引导 / GTAmap download guide
   --------------------------------------------------------------------------
   依赖 / depends on: assets/js/main.js (window.GTAMAP)
                     assets/js/download.js（提供统一的下载基址与行数据结构）

   本文件负责三件"让外行也能下对文件"的事 / three things:
     1. 决策树（wizard）：三个问题 → 推荐文件 + 体积 + 预计耗时 + 打开方式
     2. 国家预览（country preview）：选中国家后展示年份数/单元数/文件清单/打开方式
     3. 链接自检（link check）：对代表性文件发 HEAD 请求，明确告知"可下载 / 找不到"

   约定 / conventions
     - 所有下载链接都由 data-download-base 拼出（见 download.html 的 <body>），
       本文件不硬编码任何站点域名。
     - 新增文案同时带 data-i18n / data-i18n-en 属性（见 download.html），
       本文件生成的动态文案集中在 guide.i18n 里，便于 i18n 字典统一抽取。
   ========================================================================== */
(function () {
  'use strict';

  var G = window.GTAMAP;
  if (!G) { return; }

  /* 统一下载基址 / shared download base（与 download.js 同一来源）
     优先复用 download.js 已解析的结果（含 data-download-base="auto" 的域名判断），
     单独加载时退回就地解析，保证两处永远一致。 */
  var BASE = window.GTAMAP_DOWNLOAD_BASE ||
    (function () {
      var declared = (document.body && document.body.getAttribute('data-download-base') || '').trim();
      if (!declared) return 'data/';
      if (declared.toLowerCase() !== 'auto') return declared;
      var host = String(window.location.hostname || '').toLowerCase();
      var official = host === 'gtamapdata.org' || host === 'www.gtamapdata.org' ||
        host === 'gtamap-7wu.pages.dev' || /\.gtamap-7wu\.pages\.dev$/i.test(host);
      return official
        ? 'https://data.gtamapdata.org/data/packages/v1.1/' : 'data/';
    })();

  /* 多语言桥接：i18n.js 未加载或 key 缺失时返回 fallback，绝不把 key 名显示给用户 */
  var GUIDE_I18N = {
    "download.guide.file.adm1Overview": {
      "en": "2025 ADM1 lightweight cartographic overview",
      "zh": "2025 ADM1 轻量制图概览",
      "ja": "2025 ADM1 軽量地図概覧",
      "fr": "Aperçu cartographique léger ADM1 2025",
      "ko": "2025 ADM1 경량 지도 개요",
      "pt": "Visão geral cartográfica leve ADM1 2025",
      "de": "Leichte kartografische ADM1-Übersicht 2025",
      "hi": "2025 ADM1 हल्का कार्टोग्राफिक अवलोकन",
      "es": "Vista general cartográfica ligera ADM1 2025"
    },
    "download.guide.desc.adm1Overview": {
      "en": "16.98 MB · 3,477 units · EPSG:4326 · simplified cartographic preview, not for measurement",
      "zh": "16.98 MB · 3,477 个单元 · EPSG:4326 · 简化制图预览，不用于量算",
      "ja": "16.98 MB · 3,477 ユニット · EPSG:4326 · 簡略地図プレビュー（計測用ではありません）",
      "fr": "16,98 Mo · 3 477 unités · EPSG:4326 · aperçu cartographique simplifié, pas pour la mesure",
      "ko": "16.98 MB · 3,477개 단위 · EPSG:4326 · 단순화 지도 미리보기(측정용 아님)",
      "pt": "16,98 MB · 3.477 unidades · EPSG:4326 · prévia cartográfica simplificada, não para medição",
      "de": "16,98 MB · 3.477 Einheiten · EPSG:4326 · vereinfachte kartografische Vorschau, nicht für Messungen",
      "hi": "16.98 MB · 3,477 इकाइयाँ · EPSG:4326 · सरलीकृत कार्टोग्राफिक पूर्वावलोकन, मापन के लिए नहीं",
      "es": "16,98 MB · 3.477 unidades · EPSG:4326 · vista previa cartográfica simplificada, no para medición"
    },
    "download.guide.open.adm1Overview": {
      "en": "Open in QGIS or a browser; cartographic preview only, not for measurement or fine-scale analysis",
      "zh": "可用 QGIS 或浏览器打开；仅作制图预览，不用于量算或精细分析",
      "ja": "QGIS またはブラウザで開けます。地図プレビュー専用で、計測や詳細分析には使えません",
      "fr": "Ouvrir dans QGIS ou un navigateur ; aperçu cartographique uniquement, pas pour la mesure ni l’analyse fine",
      "ko": "QGIS 또는 브라우저에서 열 수 있습니다. 지도 미리보기 전용이며 측정이나 정밀 분석용이 아닙니다",
      "pt": "Abra no QGIS ou no navegador; apenas prévia cartográfica, não para medição ou análise fina",
      "de": "In QGIS oder einem Browser öffnen; nur kartografische Vorschau, nicht für Messungen oder Detailanalysen",
      "hi": "QGIS या ब्राउज़र में खोलें; केवल कार्टोग्राफिक पूर्वावलोकन, मापन या सूक्ष्म विश्लेषण के लिए नहीं",
      "es": "Abrir en QGIS o un navegador; solo vista previa cartográfica, no para medición ni análisis detallado"
    },
    "download.guide.title.globalCurrent": {
      "en": "Start with these global 2025 GeoJSON files",
      "zh": "先从这里这些 2025 全球 GeoJSON 文件开始",
      "ja": "まずこれらの 2025 グローバル GeoJSON ファイルから",
      "fr": "Commencez par ces fichiers GeoJSON mondiaux 2025",
      "ko": "이 2025 글로벌 GeoJSON 파일부터 시작하세요",
      "pt": "Comece por estes arquivos GeoJSON globais de 2025",
      "de": "Beginnen Sie mit diesen globalen GeoJSON-Dateien 2025",
      "hi": "इन वैश्विक 2025 GeoJSON फ़ाइलों से शुरू करें",
      "es": "Empiece por estos archivos GeoJSON globales de 2025"
    },
    "download.guide.etaAt50": {
      "en": "{value} at 50 Mbps",
      "zh": "50 Mbps 下约 {value}",
      "ja": "50 Mbps で {value}",
      "fr": "{value} à 50 Mbps",
      "ko": "50 Mbps 기준 {value}",
      "pt": "{value} a 50 Mbps",
      "de": "{value} bei 50 Mbps",
      "hi": "50 Mbps पर {value}",
      "es": "{value} a 50 Mbps"
    },
    "download.guide.sub.globalCurrent": {
      "en": "These two original GeoJSON files total about {size} ({etaPhrase}); the 16.98 MB overview is an optional cartographic alternative. For ADM2, see the separate files below.",
      "zh": "这两份原始 GeoJSON 合计约 {size}（{etaPhrase}）；16.98 MB 概览是可选制图替代。ADM2 见下方分区文件。",
      "ja": "これら 2 つの元 GeoJSON は合計約 {size}（{etaPhrase}）。16.98 MB 概覧は地図用の任意代替です。ADM2 は下の個別ファイルを参照してください。",
      "fr": "Ces deux fichiers GeoJSON d’origine totalisent environ {size} ({etaPhrase}) ; l’aperçu de 16,98 Mo est une alternative cartographique facultative. Pour ADM2, voir les fichiers séparés ci-dessous.",
      "ko": "이 두 원본 GeoJSON 파일의 합계는 약 {size}({etaPhrase})입니다. 16.98 MB 개요는 선택적 지도 대안입니다. ADM2는 아래 개별 파일을 참조하세요.",
      "pt": "Estes dois arquivos GeoJSON originais somam cerca de {size} ({etaPhrase}); a visão geral de 16,98 MB é uma alternativa cartográfica opcional. Para ADM2, veja os arquivos separados abaixo.",
      "de": "Diese beiden ursprünglichen GeoJSON-Dateien umfassen zusammen etwa {size} ({etaPhrase}); die 16,98-MB-Übersicht ist eine optionale kartografische Alternative. Für ADM2 siehe die separaten Dateien unten.",
      "hi": "ये दो मूल GeoJSON फ़ाइलें कुल लगभग {size} ({etaPhrase}) हैं; 16.98 MB अवलोकन एक वैकल्पिक कार्टोग्राफिक विकल्प है। ADM2 के लिए नीचे अलग फ़ाइलें देखें।",
      "es": "Estos dos archivos GeoJSON originales suman unos {size} ({etaPhrase}); la vista general de 16,98 MB es una alternativa cartográfica opcional. Para ADM2, vea los archivos separados abajo."
    },
    "download.guide.file.adm1": {
      "en": "Global first-level boundaries · 2025 (original full web GeoJSON)",
      "zh": "2025 全球一级边界（原始完整网页 GeoJSON）",
      "ja": "グローバル一次境界・2025（元の完全 Web GeoJSON）",
      "fr": "Limites mondiales de premier niveau · 2025 (GeoJSON web complet d’origine)",
      "ko": "글로벌 1차 경계 · 2025(원본 전체 웹 GeoJSON)",
      "pt": "Limites globais de primeiro nível · 2025 (GeoJSON web completo original)",
      "de": "Globale Grenzen der ersten Ebene · 2025 (ursprüngliches vollständiges Web-GeoJSON)",
      "hi": "वैश्विक प्रथम-स्तर सीमाएँ · 2025 (मूल पूर्ण वेब GeoJSON)",
      "es": "Límites globales de primer nivel · 2025 (GeoJSON web completo original)"
    }
  };
  function tr(key, fallback, params) {
    var row = GUIDE_I18N[key];
    if (row) {
      var lang = 'en';
      try { lang = (window.GTAMAP_I18N && window.GTAMAP_I18N.getLang && window.GTAMAP_I18N.getLang()) || 'en'; } catch (e) { lang = 'en'; }
      var lv = Object.prototype.hasOwnProperty.call(row, lang) ? row[lang] : row.en;
      if (lv !== undefined && lv !== null) {
        if (params && lv.indexOf('{') >= 0) lv = lv.replace(/\{(\w+)\}/g, function (m, k) { return params[k] !== undefined ? params[k] : m; });
        return lv;
      }
    }
    if (typeof window.t === 'function') {
      try { var v = window.t(key, params); if (v !== key) return v; } catch (e) { /* 降级 */ }
    }
    return fallback;
  }
  function hasKey(key) {
    return tr(key, null) !== null;
  }
  var BW_MBPS = 50;

  function joinUrl(base, path) {
    if (!path) return '';
    if (/^https?:\/\//i.test(path)) return path;
    return String(base || '').replace(/\/+$/, '') + '/' + String(path).replace(/^\/+/, '');
  }
  function fileUrl(path) {
    if (window.GTAMAP_DL && typeof window.GTAMAP_DL.fileUrl === 'function') return window.GTAMAP_DL.fileUrl(path);
    return joinUrl(BASE, path);
  }

  function etaText(bytes) {
    var b = Number(bytes);
    if (!isFinite(b) || b <= 0) return '—';
    var sec = b * 8 / (BW_MBPS * 1e6);
    if (sec < 1) return tr('download.eta.underSecond', '<1 sec');
    if (sec < 60) {
      var seconds = G.fmtInt(Math.round(sec));
      return tr('download.eta.seconds', seconds + ' sec', { n: seconds });
    }
    if (sec < 3600) {
      var minutes = G.fmtInt(Number((sec / 60).toFixed(sec < 600 ? 1 : 0)));
      return tr('download.eta.minutes', minutes + ' min', { n: minutes });
    }
    var hours = G.fmtInt(Number((sec / 3600).toFixed(1)));
    return tr('download.eta.hours', hours + ' hr', { n: hours });
  }

  function fmtBytes(bytes) {
    var b = Number(bytes);
    if (!isFinite(b) || b <= 0) return '—';
    if (b < 1000) return Math.round(b) + ' B';
    if (b < 100000) return (b / 1000).toFixed(1) + ' KB';
    var units = ['MB', 'GB', 'TB'];
    b /= 1e6;
    var i = 0;
    while (b >= 1000 && i < units.length - 1) { b /= 1000; i++; }
    return b.toFixed(2) + ' ' + units[i];
  }
  function continentLabel(code) {
    var keys = {
      NA: 'map.continent.northAmerica', SA: 'map.continent.southAmerica', AF: 'map.continent.africa',
      AS: 'map.continent.asia', EU: 'map.continent.europe', OC: 'map.continent.oceania'
    };
    var fb = { NA: 'North America', SA: 'South America', AF: 'Africa', AS: 'Asia', EU: 'Europe', OC: 'Oceania' };
    if (keys[code]) return tr(keys[code], fb[code] || code);
    return G.continentName(code);
  }

  /* ----------------------------------------------------------------------
     本站真实文件表 / Real files hosted on this site（体积为实测字节数）
     ---------------------------------------------------------------------- */
  var F = {
    adm0: {
      2000: { path: 'web/global_adm0_2000.geojson', bytes: 979852, units: 243 },
      2010: { path: 'web/global_adm0_2010.geojson', bytes: 980250, units: 243 },
      2020: { path: 'web/global_adm0_2020.geojson', bytes: 972543, units: 243 },
      2025: { path: 'web/global_adm0_2025.geojson', bytes: 874563, units: 243 }
    },
    adm1: {
      2000: { path: 'web/global_adm1_2000.geojson', bytes: 8987402, units: 3486 },
      2010: { path: 'web/global_adm1_2010.geojson', bytes: 13090346, units: 3486 },
      2020: { path: 'web/global_adm1_2020.geojson', bytes: 6828340, units: 3476 },
      2025: { path: 'web/global_adm1_2025.geojson', bytes: 162862622, units: 3492 }
    },
    adm2_2025: [
      { path: 'web/global_adm2_2025_europe.geojson', bytes: 7412600, cont: 'EU' },
      { path: 'web/global_adm2_2025_asia.geojson', bytes: 4615264, cont: 'AS' },
      { path: 'web/global_adm2_2025_north_america.geojson', bytes: 11897946, cont: 'NA' },
      { path: 'web/global_adm2_2025_south_america.geojson', bytes: 3499331, cont: 'SA' },
      { path: 'web/global_adm2_2025_africa.geojson', bytes: 3214202, cont: 'AF' },
      { path: 'web/global_adm2_2025_oceania.geojson', bytes: 700762, cont: 'OC' }
    ],
    events: { path: 'all_events.csv', bytes: 5946889 },
    summary: { path: 'events_summary.csv', bytes: 1677 },
    manifest: { path: 'country_manifest.csv', bytes: 12034 }
  };
  var YEARS = [2000, 2010, 2020, 2025];

  // Use the published release metadata for the two latest files, with the
  // matching v1.1 values above as a fallback when JSON-LD is unavailable.
  var currentGlobal = [F.adm0[2025], F.adm1[2025]];
  var discovery = document.querySelector('script[type="application/ld+json"][data-discovery-meta]');
  if (discovery) {
    try {
      var dist = JSON.parse(discovery.textContent).distribution || [];
      currentGlobal.forEach(function (item) {
        var entry = dist.find(function (d) {
          return d.name === item.path && /^(\d+) bytes$/.test(String(d.contentSize));
        });
        if (entry) item.bytes = parseInt(entry.contentSize, 10);
      });
    } catch (e) { /* Keep the published v1.1 fallback. */ }
  }
  function releaseSize(bytes) {
    return (Number(bytes) / 1000000).toFixed(2) + ' MB';
  }
  function currentSummary() {
    var total = currentGlobal[0].bytes + currentGlobal[1].bytes;
    var size = releaseSize(total), eta = etaText(total);
    var etaPhrase = tr('download.guide.etaAt50', eta + ' at 50 Mbps', { value: eta });
    return tr('download.guide.sub.globalCurrent',
      'These two original GeoJSON files total about ' + size + ' (' + etaPhrase + '); the 16.98 MB overview is an optional cartographic alternative. For ADM2, see the separate files below.',
      { size: size, etaPhrase: etaPhrase });
  }
  function updateCurrentSummary() {
    var elem = document.getElementById('global-2025-recommendation');
    if (elem) elem.textContent = 'GeoJSON · ' + currentSummary();
  }

  /* ----------------------------------------------------------------------
     可复制的代码片段 / Copy-paste snippets（与实际路径一致）
     ---------------------------------------------------------------------- */
  var SNIPPET = {
    country: [
      'import geopandas as gpd',
      '',
      '# Download <ISO3>.zip and extract it into the current directory',
      'df = gpd.read_parquet("<ISO3>_adm2_timeseries.parquet")',
      'print(df[df.snapshot_year == 2020][["unit_id", "name", "area_km2"]].head())'
    ].join('\n'),
    global_geo: [
      'import geopandas as gpd',
      '',
      '# Downloaded filename; the self-hosted path is data/web/global_adm1_2025.geojson',
      'world = gpd.read_file("global_adm1_2025.geojson")',
      'grade_a = world[world.conf_grade == "A"]     # official-source features only',
      'grade_a.plot(); grade_a.to_file("adm1_2025.gpkg", driver="GPKG")'
    ].join('\n'),
    events: [
      'import pandas as pd',
      '',
      '# Downloaded filename; the self-hosted path is data/all_events.csv',
      'ev = pd.read_csv("all_events.csv", encoding="utf-8-sig")',
      'chn = ev[ev["dataset"].str.startswith("CHN")]',
      'print(chn[["effective_date", "event_type", "detail"]].head())'
    ].join('\n'),
    parquet_to_gpkg: [
      '# If QGIS cannot open Parquet, convert it to GPKG first',
      'import geopandas as gpd',
      'gpd.read_parquet("CHN_adm2_timeseries.parquet").to_file("chn_adm2.gpkg", driver="GPKG")'
    ].join('\n')
  };

  /* ----------------------------------------------------------------------
     决策树定义 / Wizard definition
     ---------------------------------------------------------------------- */
  var QUESTIONS = {
    1: {
      key: 'scope',
      q: tr('dl.wizard.q1', '① Do you need the whole world, or one country?'),
      hint: tr('dl.wizard.h1', 'This decides whether you are comparing across countries or going deep on one — the most important step.'),
      opts: [
        { v: 'global', icon: '🌍', label: tr('dl.wizard.o11.label', 'Global / cross-country'), desc: tr('dl.wizard.o11.desc', 'Compare several countries together, or make a world map') },
        { v: 'country', icon: '📍', label: tr('dl.wizard.o12.label', 'A single country / territory'), desc: tr('dl.wizard.o12.desc', 'Study one country only and get as many years as possible') }
      ]
    },
    2: {
      key: 'years',
      q: tr('dl.wizard.q2', '② How many years do you need?'),
      hint: tr('dl.wizard.h2', 'GTAmap year coverage varies by country.'),
      opts: [
        { v: 'now', icon: '📌', label: tr('dl.wizard.o21.label', 'Current state only (latest year)'), desc: tr('dl.wizard.o21.desc', 'How the units are drawn today — for a basemap or a statistical frame') },
        { v: 'key', icon: '🗓️', label: tr('dl.wizard.o22.label', 'A few key years'), desc: tr('dl.wizard.o22.desc', 'Such as 2000 / 2010 / 2020 / 2025, for cross-sectional comparison') },
        { v: 'all', icon: '📈', label: tr('dl.wizard.o23.label', 'All years (annual series)'), desc: tr('dl.wizard.o23.desc', 'For time-series analysis or tracing one unit’s history') }
      ]
    },
    3: {
      key: 'tool',
      q: tr('dl.wizard.q3', '③ What will you open it with?'),
      hint: tr('dl.wizard.h3', 'Different formats suit different tools; pick wrong and the file may not open.'),
      opts: [
        { v: 'gis', icon: '🗺️', label: tr('dl.wizard.o31.label', 'QGIS / ArcGIS'), desc: tr('dl.wizard.o31.desc', 'Desktop GIS — drag it in and the map appears') },
        { v: 'code', icon: '🐍', label: tr('dl.wizard.o32.label', 'Python / R'), desc: tr('dl.wizard.o32.desc', 'Read and analyse the data in code') },
        { v: 'nocode', icon: '📊', label: tr('dl.wizard.o33.label', 'Excel / no coding'), desc: tr('dl.wizard.o33.desc', 'Spreadsheets only — show me the least effort route') }
      ]
    }
  };

  /* ----------------------------------------------------------------------
     推荐逻辑 / Recommendation engine
     ---------------------------------------------------------------------- */
  function fmtSize(bytes, path) {
    var eta = etaText(bytes);
    return (currentGlobal.some(function (item) { return item.path === path; }) ? releaseSize(bytes) : fmtBytes(bytes)) + ' (' + tr('download.eta.approx', 'about ' + eta, { value: eta }) + ')';
  }

  function recommend(ans) {
    var openWord = tr('download.guide.open.' + (ans.tool || 'nocode'), 'Open with QGIS or a GIS library');

    /* ---- 全球 + 只要现状 ---- */
    if (ans.scope === 'global' && ans.years === 'now') {
      if (ans.tool === 'gis') openWord = tr('download.guide.open.geojson', 'Drag the GeoJSON file into QGIS or ArcGIS.');
      var files = [
        fileItem(tr('download.guide.file.adm0', 'Global country/territory boundaries · 2025'), F.adm0[2025].path, F.adm0[2025].bytes,
          tr('download.guide.desc.units', G.fmtInt(F.adm0[2025].units) + ' units', { n: G.fmtInt(F.adm0[2025].units) }), openWord),
        fileItem(tr('download.guide.file.adm1', 'Global first-level boundaries · 2025 (original full web GeoJSON)'), F.adm1[2025].path, F.adm1[2025].bytes,
          tr('download.guide.desc.units', G.fmtInt(F.adm1[2025].units) + ' units', { n: G.fmtInt(F.adm1[2025].units) }), openWord),
        {
          label: tr('download.guide.file.adm1Overview', '2025 ADM1 lightweight cartographic overview'),
          path: 'open-data/v1.1-global-adm1-2025-overview.geojson',
          bytes: 16976356,
          desc: tr('download.guide.desc.adm1Overview', '16.98 MB · 3,477 units · EPSG:4326 · simplified cartographic preview, not for measurement'),
          open: tr('download.guide.open.adm1Overview', 'Open in QGIS or a browser; cartographic preview only, not for measurement or fine-scale analysis'),
          url: '/open-data/v1.1-global-adm1-2025-overview.geojson',
          direct: true
        }
      ];
      return {
        title: tr('download.guide.title.globalCurrent', 'Start with these global 2025 GeoJSON files'),
        sub: currentSummary(),
        files: files,
        extraFiles: F.adm2_2025.map(function (c) {
          return fileItem(tr('download.guide.file.adm2', '{year} ADM2 · {continent}', { year: 2025, continent: continentLabel(c.cont) }),
            c.path, c.bytes, tr('download.guide.desc.continentSplit', 'Files split by continent'), openWord);
        }),
        extraTitle: tr('download.global.adm2Title', 'Global ADM2 boundaries'),
        code: ans.tool === 'code' ? SNIPPET.global_geo : '',
        codeLang: 'python',
        note: ans.tool === 'nocode'
          ? tr('download.guide.note.globalCurrentNoCode', 'Excel cannot open GeoJSON. Use free QGIS, or preview the map online first.')
          : tr('download.guide.note.globalCurrent', '2025 is the release baseline and has the strongest geometry coverage.')
      };
    }

    /* ---- 全球 + 关键年份 ---- */
    if (ans.scope === 'global' && ans.years === 'key') {
      var key = [];
      YEARS.forEach(function (y) {
        key.push(fileItem(tr('download.guide.file.yearLevel', '{year} · {level}', { year: y, level: tr('download.guide.level.adm0', 'ADM0 country/territory') }),
          F.adm0[y].path, F.adm0[y].bytes, tr('download.guide.desc.units', '{n} units', { n: G.fmtInt(F.adm0[y].units) }), openWord));
        key.push(fileItem(tr('download.guide.file.yearLevel', '{year} · {level}', { year: y, level: tr('download.guide.level.adm1', 'ADM1 first-level') }),
          F.adm1[y].path, F.adm1[y].bytes, tr('download.guide.desc.units', '{n} units', { n: G.fmtInt(F.adm1[y].units) }), openWord));
      });
      var total = 0;
      key.forEach(function (f) { total += f.bytes; });
      return {
        title: tr('download.guide.title.globalKey', 'Compare global boundaries across four anchor years'),
        sub: tr('download.guide.sub.globalKey', 'Eight ADM0/ADM1 files cover 2000, 2010, 2020 and 2025; about {size}, estimated {eta} at 50 Mbps.',
          { size: fmtBytes(total), eta: etaText(total) }),
        files: key,
        extraFiles: F.adm2_2025.map(function (c) {
          return fileItem(tr('download.guide.file.adm2', '{year} ADM2 · {continent}', { year: 2025, continent: continentLabel(c.cont) }),
            c.path, c.bytes, tr('download.guide.desc.adm2Only', 'Global ADM2 is available for 2025 only'), openWord);
        }),
        extraTitle: tr('download.global.adm2Title', 'Global ADM2 boundaries'),
        code: ans.tool === 'code' ? SNIPPET.global_geo : '',
        codeLang: 'python',
        note: tr('download.guide.note.globalKey', 'Global ADM2 is available only for 2025. For annual coverage, use country packages.')
      };
    }

    /* ---- 全球 + 全部年份 ---- */
    if (ans.scope === 'global' && ans.years === 'all') {
      return {
        title: tr('download.guide.title.globalAnnual', 'A global year-by-year series is not available'),
        sub: tr('download.guide.sub.globalAnnual', 'Year coverage differs greatly by country; most packages contain only one or two snapshots, making a global annual aggregate uneven.'),
        files: [
          fileItem(tr('download.guide.file.eventLibrary', 'Full change-event table'), F.events.path, F.events.bytes,
            tr('download.guide.desc.eventExcel', '20,006 events · opens in Excel'), 'Excel / pandas')
        ],
        altTitle: tr('download.guide.altTitle', 'Suggested alternatives'),
        alts: [
          tr('download.guide.alt1', '<strong>Need annual data for a few countries?</strong> Choose individual countries and download their full time-series packages.'),
          tr('download.guide.alt2', '<strong>Need a global comparison?</strong> Use the eight ADM0/ADM1 files for the four anchor years above.'),
          tr('download.guide.alt3', '<strong>Check coverage first?</strong> See the <a href="about.html#scale">year-count distribution</a> and choose suitable countries.')
        ],
        code: ans.tool === 'code' ? SNIPPET.events : '',
        codeLang: 'python',
        note: tr('download.guide.note.globalAnnual', 'For yearly analysis, use country packages or compare the four global anchor years.')
      };
    }

    /* ---- 单国（任何年份需求）---- */
    var yearsNote = tr('download.guide.years.' + ans.years, 'Use this package for the years you need.');

    return {
      title: tr('download.guide.title.country', 'Download this country’s time-series package (ZIP)'),
      sub: tr('download.guide.sub.country', 'One country ZIP contains all available years and levels plus an event table. {yearNote}', { yearNote: yearsNote }),
      files: [
        {
          label: tr('download.guide.file.countryPackage', 'Country time-series package'),
          isCountryPick: true,
          open: ans.tool === 'gis'
            ? tr('download.guide.open.countryGis', 'After extraction, open Parquet in QGIS 3.28+ or convert to GPKG.')
            : ans.tool === 'code' ? tr('download.guide.open.countryCode', 'Read with geopandas.read_parquet()')
              : tr('download.guide.open.countryNoCode', 'Requires QGIS (free) or Python; Excel cannot open Parquet')
        },
        fileItem(tr('download.guide.file.optionalEventLibrary', 'Optional: full event table'), F.events.path, F.events.bytes,
          tr('download.guide.desc.eventForCountry', 'Download this if you need the evidence behind administrative changes.'), 'Excel / pandas'),
        fileItem(tr('download.guide.file.manifest', 'Country package manifest'), F.manifest.path, F.manifest.bytes,
          tr('download.guide.desc.manifest', 'Exact package byte sizes for checking download completeness'), 'Excel / pandas')
      ],
      countryPick: true,
      code: ans.tool === 'gis' ? SNIPPET.parquet_to_gpkg : SNIPPET.country,
      codeLang: 'python',
      note: ans.tool === 'nocode'
        ? tr('download.guide.note.countryNoCode', 'No code required: install free QGIS 3.28+ and drag the extracted Parquet file into its window.')
        : tr('download.guide.note.countryStandard', 'Year coverage varies by country. Use the preview below to check available years and package size.')
    };
  }

  function fileItem(label, path, bytes, desc, open) {
    return {
      label: label, path: path, bytes: bytes, desc: desc || '', open: open || '',
      url: fileUrl(path)
    };
  }

  /* ----------------------------------------------------------------------
     渲染 / Rendering
     ---------------------------------------------------------------------- */
  var state = { step: 1, ans: { scope: '', years: '', tool: '' }, countryList: [], activeCountry: null, checkResult: null };

  function currentLang() {
    try { return window.GTAMAP_I18N ? window.GTAMAP_I18N.getLang() : 'zh'; }
    catch (e) { return 'zh'; }
  }

  function el(tag, cls, html) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html !== undefined) n.innerHTML = html;
    return n;
  }

  function renderSteps() {
    var box = document.getElementById('wizard-steps');
    if (!box) return;
    Array.prototype.forEach.call(box.children, function (li) {
      var s = Number(li.getAttribute('data-step'));
      li.removeAttribute('aria-current');
      li.classList.toggle('is-done', s < state.step);
      if (s === state.step) li.setAttribute('aria-current', 'step');
    });
  }

  function renderQuestion() {
    var body = document.getElementById('wizard-body');
    if (!body) return;
    var def = QUESTIONS[state.step];
    body.innerHTML = '';

    var q = el('p', 'wizard-q', tr('dl.wizard.q' + state.step, def.q));
    var hint = el('p', 'wizard-hint', tr('dl.wizard.h' + state.step, def.hint));
    body.appendChild(q);
    body.appendChild(hint);

    var opts = el('div', 'wizard-opts');
    def.opts.forEach(function (o, idx) {
      var b = el('button', 'wizard-opt');
      b.type = 'button';
      b.setAttribute('data-value', o.v);
      var okey = 'dl.wizard.o' + state.step + (idx + 1);
      var oLabel = tr(okey + '.label', o.label);
      var oDesc = tr(okey + '.desc', o.desc);
      b.innerHTML = '<span class="opt-icon" aria-hidden="true">' + o.icon + '</span>' +
        '<span><strong>' + G.escapeHtml(oLabel) + '</strong><small>' + G.escapeHtml(oDesc) + '</small></span>';
      b.addEventListener('click', function () { answer(def.key, o.v, oLabel); });
      opts.appendChild(b);
    });
    body.appendChild(opts);

    if (state.step > 1) {
      var nav = el('div', 'wizard-nav');
      var back = el('button', 'btn btn-ghost btn-sm', tr('dl.wizard.back', '← 上一题'));
      back.type = 'button';
      back.addEventListener('click', function () { state.step -= 1; renderSteps(); renderQuestion(); });
      nav.appendChild(back);
      nav.appendChild(el('span', 'wizard-answer', tr('dl.wizard.chosen', '已选：') + answerSummary()));
      body.appendChild(nav);
    }
  }

  function answerSummary() {
    var parts = [];
    if (state.ans.scope) parts.push(tr('dl.wizard.s.' + state.ans.scope, state.ans.scope === 'global' ? '全球' : '单个国家'));
    if (state.ans.years) parts.push(tr('dl.wizard.s.' + state.ans.years, state.ans.years === 'now' ? '只要现状' : state.ans.years === 'key' ? '几个关键年份' : '全部年份'));
    if (state.ans.tool) parts.push(tr('dl.wizard.s.' + state.ans.tool, state.ans.tool === 'gis' ? 'QGIS/ArcGIS' : state.ans.tool === 'code' ? 'Python/R' : '不写代码'));
    return parts.length ? parts.join(' · ') : tr('download.guide.result.emptyChoice', '(none)');
  }

  function answer(key, val, label) {
    state.ans[key] = val;
    if (state.step < 3) {
      state.step += 1;
      renderSteps();
      renderQuestion();
      var first = document.querySelector('#wizard-body .wizard-opt');
      if (first) first.focus();
      return;
    }
    state.step = 4;
    renderSteps();
    renderResult();
  }

  function fileLi(f) {
    var li = el('li');
    var head = '<div class="wf-head"><span class="wf-name">' + G.escapeHtml(f.label) + '</span>' +
      (f.bytes ? '<span class="small muted">' + G.escapeHtml(fmtSize(f.bytes, f.path)) + '</span>' : '') + '</div>';
    var path = f.path ? '<div class="wf-path">' + G.escapeHtml(f.path) + '</div>' : '';
    var meta = f.desc ? '<div class="wf-meta">' + G.escapeHtml(f.desc) + '</div>' : '';
    var open = f.open ? '<div class="wf-open"><strong>' + G.escapeHtml(tr('download.guide.result.openLabel', 'How to open:')) + '</strong> ' + f.open + '</div>' : '';
    var actions = f.url
      ? '<div class="wf-actions"><a class="btn btn-primary btn-sm" href="' + G.escapeHtml(f.url) + '"' +
        (f.direct
          ? ' download="' + G.escapeHtml(String(f.path).split('/').pop()) + '"'
          : ' data-dl-link="' + G.escapeHtml(f.path) + '"' + (Number(f.bytes) > 0 ? ' data-dl-bytes="' + Math.round(Number(f.bytes)) + '"' : '') + ' rel="noopener" download') +
        '>' + G.escapeHtml(tr('download.guide.result.download', 'Download')) + '</a>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-copy-text="' + G.escapeHtml(f.url) + '">' +
          G.escapeHtml(tr('download.guide.result.copyLink', 'Copy direct link')) + '</button></div>'
      : '';
    li.innerHTML = head + path + meta + open + actions;
    return li;
  }

  function renderResult() {
    var body = document.getElementById('wizard-body');
    if (!body) return;
    var rec = recommend(state.ans);
    body.innerHTML = '';

    var wrap = el('div', 'wizard-result');

    var head = el('div');
    head.innerHTML = '<h3>' + G.escapeHtml(rec.title) + '</h3>' +
      '<p class="wr-sub">' + rec.sub + '</p>' +
      '<p class="wizard-answer">' + G.escapeHtml(tr('download.guide.result.yourChoice', 'Your choices:')) +
        ' <b>' + G.escapeHtml(answerSummary()) + '</b></p>';
    wrap.appendChild(head);

    var blk = el('div', 'wr-block');
    blk.appendChild(el('h4', null, tr('download.guide.result.recommended', 'Recommended downloads')));
    var ul = el('ul', 'wizard-files');
    rec.files.forEach(function (f) {
      if (f.isCountryPick) {
        var li = el('li');
        li.innerHTML = '<div class="wf-head"><span class="wf-name">' +
          G.escapeHtml(tr('download.guide.result.countryPackagePrompt', 'Country time-series package (choose a country first)')) + '</span></div>' +
          '<div class="wf-meta">' + G.escapeHtml(tr('download.guide.result.countryHint', 'Enter a country name or ISO3 code below to preview the package contents and size.')) + '</div>' +
          '<div class="wf-actions">' +
          '<label class="visually-hidden" for="wizard-country">' + G.escapeHtml(tr('download.guide.result.countryLabel', 'Choose a country')) + '</label>' +
          '<input class="input" id="wizard-country" list="wizard-country-list" placeholder="' +
            G.escapeHtml(tr('download.guide.result.countryPlaceholder', 'e.g. Japan / JPN')) + '" autocomplete="off" style="max-width:20rem">' +
          '<datalist id="wizard-country-list"></datalist>' +
          '<button type="button" class="btn btn-sm" id="wizard-country-go">' +
            G.escapeHtml(tr('download.guide.result.countryGo', 'Preview package')) + '</button></div>';
        ul.appendChild(li);
      } else {
        ul.appendChild(fileLi(f));
      }
    });
    blk.appendChild(ul);
    wrap.appendChild(blk);

    if (rec.extraFiles && rec.extraFiles.length) {
      var eb = el('div', 'wr-block');
      eb.appendChild(el('h4', null, rec.extraTitle || tr('download.guide.result.optional', 'Optional files')));
      var eul = el('ul', 'wizard-files');
      rec.extraFiles.forEach(function (f) { eul.appendChild(fileLi(f)); });
      eb.appendChild(eul);
      wrap.appendChild(eb);
    }

    if (rec.alts && rec.alts.length) {
      var ab = el('div', 'wr-block');
      ab.appendChild(el('h4', null, rec.altTitle || tr('download.guide.result.alternatives', 'Alternative approaches')));
      var aul = el('ul', 'check-list');
      rec.alts.forEach(function (h) { aul.appendChild(el('li', null, h)); });
      ab.appendChild(aul);
      wrap.appendChild(ab);
    }

    if (rec.code) {
      var cb = el('div', 'wr-block');
      cb.appendChild(el('h4', null, tr('download.guide.result.readyCode', 'Ready-to-run code')));
      var id = 'wizard-code';
      var block = el('div', 'code-block');
      block.innerHTML = '<div class="code-head"><span>' + (rec.codeLang || 'python') + '</span>' +
        '<button class="copy-btn" type="button" data-copy-target="#' + id + '">' +
          G.escapeHtml(tr('download.guide.result.copyCode', 'Copy code')) + '</button></div>' +
        '<pre><code id="' + id + '">' + G.escapeHtml(rec.code) + '</code></pre>';
      cb.appendChild(block);
      wrap.appendChild(cb);
    }

    if (rec.note) {
      wrap.appendChild(el('p', 'wr-note', rec.note));
    }

    var nav = el('div', 'wizard-nav');
    var restart = el('button', 'btn btn-ghost btn-sm', tr('dl.wizard.restart', '↺ 重选'));
    restart.type = 'button';
    restart.addEventListener('click', reset);
    var back = el('button', 'btn btn-sm', tr('download.guide.result.changeQ3', '← Change answer 3'));
    back.type = 'button';
    back.addEventListener('click', function () {
      state.ans.tool = ''; state.step = 3; renderSteps(); renderQuestion();
    });
    nav.appendChild(restart);
    nav.appendChild(back);
    nav.appendChild(el('span', 'wizard-answer', tr('download.guide.result.filesMeta', 'Each file lists its actual size and estimated download time.')));
    wrap.appendChild(nav);

    body.appendChild(wrap);
    G.initCopyButtons(wrap);

    var pick = document.getElementById('wizard-country');
    if (pick) {
      fillCountryDatalist();
      pick.addEventListener('change', function () { gotoCountry(pick.value); });
      pick.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); gotoCountry(pick.value); }
      });
      var go = document.getElementById('wizard-country-go');
      if (go) go.addEventListener('click', function () { gotoCountry(pick.value); });
    }
  }

  function reset() {
    state.step = 1;
    state.ans = { scope: '', years: '', tool: '' };
    renderSteps();
    renderQuestion();
  }

  /* ----------------------------------------------------------------------
     国家选择 → 预览 / Country pick → preview
     ---------------------------------------------------------------------- */
  function currentCountryList() {
    if (state.countryList && state.countryList.length) return state.countryList;
    var raw = window.GTAMAP_COUNTRIES || [];
    return raw.map(function (c) {
      return { iso3: c.i, zh: c.zh, en: c.en, cont: c.c, levels: c.lv || [], years: c.years, y0: c.y0, y1: c.y1,
        rows: c.rows, events: c.ev, bytes: c.mb ? Math.round(c.mb * 1048576) : 0, grade: c.g, zipFiles: (c.lv || []).length + (c.ev ? 1 : 0) };
    });
  }

  function fillCountryDatalist() {
    var dl = document.getElementById('wizard-country-list');
    if (!dl) return;
    var list = currentCountryList().slice().sort(function (a, b) {
      var lang = currentLang();
      try { return String(lang === 'zh' ? a.zh : a.en).localeCompare(String(lang === 'zh' ? b.zh : b.en), lang); } catch (e) { return 0; }
    });
    dl.innerHTML = list.map(function (c) {
      var label = currentLang() === 'zh' ? c.zh : c.en;
      return '<option value="' + G.escapeHtml(label + ' ' + c.iso3) + '"></option>';
    }).join('');
  }

  function findCountry(input) {
    var s = String(input || '').trim();
    if (!s) return null;
    var m = /\b([A-Za-z]{3})\b/.exec(s);
    var iso = m ? m[1].toUpperCase() : '';
    var low = s.toLowerCase();
    var list = currentCountryList();
    for (var i = 0; i < list.length; i++) {
      if (iso && list[i].iso3 === iso) return list[i];
    }
    for (i = 0; i < list.length; i++) {
      if (String(list[i].zh).toLowerCase() === low || String(list[i].en).toLowerCase() === low) return list[i];
    }
    for (i = 0; i < list.length; i++) {
      if (low && (String(list[i].zh).toLowerCase().indexOf(low) >= 0 ||
        String(list[i].en).toLowerCase().indexOf(low) >= 0)) return list[i];
    }
    return null;
  }

  function gotoCountry(input) {
    var c = findCountry(input);
    if (!c) {
      toast(tr('download.guide.countryNotFound', 'Country or territory not found. Try its English name or ISO3 code (for example, Japan / JPN).'));
      return;
    }
    if (window.GTAMAP_DL && window.GTAMAP_DL.showCountry) {
      // 交给 download.js：它会同步高亮表格行并刷新预览面板
      window.GTAMAP_DL.showCountry(c.iso3);
    } else {
      showCountry(c);
    }
  }

  /* ----------------------------------------------------------------------
     预览面板 / Country preview panel
     ---------------------------------------------------------------------- */
  var ZIP_FILE_LIST = null;
  var ZIP_LIST_EXACT = false;
  var ETA = null;

  function showCountry(row, helpers) {
    state.activeCountry = row;
    if (helpers && helpers.zipFileList) ZIP_FILE_LIST = helpers.zipFileList;
    ZIP_LIST_EXACT = !!(helpers && helpers.zipListExact);
    if (helpers && helpers.etaText) ETA = helpers.etaText;

    var box = document.getElementById('country-preview');
    if (!box || !row) return;

    var files = ZIP_FILE_LIST ? ZIP_FILE_LIST(row)
      : (row.levels || []).map(function (lv) { return row.iso3 + '_' + String(lv).toLowerCase() + '_timeseries.parquet'; }).concat(['README.txt']);

    var gradeTxt = row.grade ? ('<span class="badge badge-' + String(row.grade).toLowerCase() + '">' + row.grade + '</span>') : '—';
    var size = row.bytes ? fmtBytes(row.bytes) : (row.mb ? G.fmtMb(row.mb) : '—');
    var eta = row.bytes ? (ETA ? ETA(row.bytes) : etaText(row.bytes)) : '—';
    var yearTxt = (row.y0 && row.y1) ? (row.y0 === row.y1 ? String(row.y0) : row.y0 + '–' + row.y1) : '—';
    var levelTxt = (row.levels && row.levels.length) ? row.levels.map(function (s) { return String(s).toUpperCase(); }).join(' / ')
      : (row.levelCount ? tr('download.preview.levelCount', '{n} levels', { n: G.fmtInt(row.levelCount) }) : '—');
    var isZh = currentLang() === 'zh';
    var countryName = G.countryName(row.iso3, isZh ? 'zh' : 'en') || row.en || row.iso3;
    var fileCount = files.packageFileCount || files.length;
    var unknownFileNote = files.unknownCount
      ? '<li class="muted cp-files-inferred">' + G.escapeHtml(tr(
        'download.guide.preview.additionalFiles', '{n} additional file(s) not inferred; see README.txt.',
        { n: G.fmtInt(files.unknownCount) })) + '</li>'
      : '';
    var fileSummary = tr(ZIP_LIST_EXACT ? 'download.guide.preview.filesExact' : 'download.guide.preview.filesEstimated',
      'Package files ({n}; see README.txt):', { n: G.fmtInt(fileCount) });
    var zipName = tr('download.guide.preview.downloadZip', 'Download {iso3}.zip', { iso3: row.iso3 });
    var zipPath = row.zipPath || ('countries/' + row.iso3 + '.zip');
    var url = fileUrl(zipPath);

    box.innerHTML =
      '<div class="cp-head">' +
        '<h3>' + G.escapeHtml(countryName) +
          ' <span class="mono small muted">' + G.escapeHtml(row.iso3) + '</span>' +
          (isZh && row.en && row.en !== row.zh ? ' <span class="small faint">' + G.escapeHtml(row.en) + '</span>' : '') +
        '</h3>' +
        '<div>' + gradeTxt + ' <button type="button" class="copy-btn-inline" id="cp-close" aria-label="' +
          G.escapeHtml(tr('download.guide.preview.close', 'Close preview')) + '">' + G.escapeHtml(tr('download.guide.preview.close', 'Close preview')) + ' ×</button></div>' +
      '</div>' +
      '<dl class="cp-specs">' +
        '<div><dt>' + G.escapeHtml(tr('download.guide.preview.level', 'Levels')) + '</dt><dd>' + G.escapeHtml(levelTxt) + '</dd></div>' +
        '<div><dt>' + G.escapeHtml(tr('download.guide.preview.yearRange', 'Year range')) + '</dt><dd>' + G.escapeHtml(yearTxt) + '</dd></div>' +
        '<div><dt>' + G.escapeHtml(tr('download.guide.preview.years', 'Number of years')) + '</dt><dd>' + (row.years ? G.fmtInt(row.years) : '—') + '</dd></div>' +
        '<div><dt>' + G.escapeHtml(tr('download.guide.preview.rows', 'Rows (units × years)')) + '</dt><dd>' + (row.rows ? G.fmtInt(row.rows) : '—') + '</dd></div>' +
        '<div><dt>' + G.escapeHtml(tr('download.guide.preview.events', 'Change events')) + '</dt><dd>' + (row.events ? G.fmtInt(row.events) : '0') + '</dd></div>' +
        '<div><dt>' + G.escapeHtml(tr('download.guide.preview.size', 'Package size')) + '</dt><dd>' + G.escapeHtml(size) + '</dd></div>' +
        '<div><dt>' + G.escapeHtml(tr('download.guide.preview.eta', 'Transfer time at 50 Mbps')) + '</dt><dd>' + G.escapeHtml(String(eta)) + '</dd></div>' +
        '<div><dt>' + G.escapeHtml(tr('download.guide.preview.continent', 'Continent')) + '</dt><dd>' + G.escapeHtml(continentLabel(row.cont)) + '</dd></div>' +
      '</dl>' +
      '<p class="small muted" style="margin:0 0 0.4rem">' + fileSummary + '</p>' +
      '<ul class="cp-files">' + files.map(function (f) { return '<li>' + G.escapeHtml(f) + '</li>'; }).join('') + unknownFileNote + '</ul>' +
      '<div class="cp-actions">' +
        '<a class="btn btn-primary btn-sm" href="' + G.escapeHtml(url) + '" data-dl-link="' + G.escapeHtml(zipPath) + '"' + (Number(row.bytes) > 0 ? ' data-dl-bytes="' + Math.round(Number(row.bytes)) + '"' : '') + ' rel="noopener" download>' + G.escapeHtml(zipName) + '</a>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-copy-text="' + G.escapeHtml(url) + '">' + G.escapeHtml(tr('download.guide.result.copyLink', 'Copy direct link')) + '</button>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-copy-text="' + G.escapeHtml(
          'import geopandas as gpd\n\ndf = gpd.read_parquet("' + row.iso3 + '_adm' + Math.max(0, (row.levels || []).length - 1) + '_timeseries.parquet")\nprint(df.snapshot_year.value_counts().sort_index())') + '">' +
            G.escapeHtml(tr('download.guide.preview.copyReadCode', 'Copy reading code')) + '</button>' +
        '<span class="small faint">' + G.escapeHtml(tr('download.guide.preview.path', 'Path:')) + ' <code>' + G.escapeHtml(zipPath) + '</code></span>' +
      '</div>' +
      '<p class="small faint" style="margin:0.7rem 0 0">' + tr('download.guide.preview.openNote', 'After extraction, QGIS 3.28+ can read Parquet directly. See troubleshooting for older versions.') + '</p>';

    box.hidden = false;
    G.initCopyButtons(box);
    var close = document.getElementById('cp-close');
    if (close) {
      close.addEventListener('click', function () {
        box.hidden = true;
        box.innerHTML = '';
        state.activeCountry = null;
        if (window.GTAMAP_DL && window.GTAMAP_DL.clearActive) window.GTAMAP_DL.clearActive();
      });
    }
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  /* ----------------------------------------------------------------------
     链接自检 / Link availability check
     ---------------------------------------------------------------------- */
  /* 自检样本 / Self-check sample
     path     = 「基址相对路径」，由 fileUrl() 拼上 BASE。
     ⚠ 千万不要把 data/ 前缀写进 path：BASE 本身已是 data/，
       会拼成 data/data/... 导致自检把全部链接误报为 404。
     noBase   = true 时 path 相对「页面」而不是下载基址（如文档、站点自身的 md 文件）。
     display  = 仅用于展示（默认同 path）。 */
  var CHECK_SAMPLE = [
    { path: 'countries/AFG.zip', noteKey: 'download.guide.check.sample.countrySmall' },
    { path: 'countries/CHN.zip', noteKey: 'download.guide.check.sample.countryLarge' },
    { path: 'countries/BRA.zip', noteKey: 'download.guide.check.sample.countryBrazil' },
    { path: 'countries/ABW.zip', noteKey: 'download.guide.check.sample.countryTiny' },
    { path: 'web/global_adm0_2025.geojson', noteKey: 'download.guide.check.sample.global' },
    { path: 'web/global_adm2_2025_europe.geojson', noteKey: 'download.guide.check.sample.global' },
    { path: 'all_events.csv', noteKey: 'download.guide.check.sample.events' },
    { path: 'country_manifest.csv', noteKey: 'download.guide.check.sample.manifest' },
    { path: 'pmtiles/map/adm0_2025.pmtiles', noteKey: 'download.guide.check.sample.tiles' },
    { path: 'pmtiles/index.json', noteKey: 'download.guide.check.sample.tileIndex' },
    { path: 'docs/glossary.md', noBase: true, noteKey: 'download.guide.check.sample.doc' }
  ];

  function probe(url, timeoutMs) {
    return new Promise(function (resolve) {
      if (typeof fetch !== 'function') { resolve('unknown'); return; }
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; resolve('unknown'); } }, timeoutMs || 9000);
      fetch(url, { method: 'HEAD', cache: 'no-store' })
        .then(function (r) {
          if (done) return;
          done = true; clearTimeout(timer);
          resolve(r && r.ok ? 'ok' : (r && r.status === 404 ? 'missing' : 'unknown'));
        })
        .catch(function () {
          if (done) return;
          done = true; clearTimeout(timer);
          resolve('unknown');
        });
    });
  }

  function initLinkCheck() {
    var btn = document.getElementById('dl-check-btn');
    var list = document.getElementById('dl-check-list');
    if (!btn || !list) return;
    function renderCheckRows() {
      var result = state.checkResult;
      if (!result) return;
      if (result.fileProtocol) {
        list.innerHTML = '<li class="muted">' + tr('download.guide.check.fileProtocol', 'Use an HTTP server or the live site to run this check.') + '</li>';
        return;
      }
      list.innerHTML = CHECK_SAMPLE.map(function (sample, i) {
        var st = result.states[i] || 'pending';
        if (st === 'pending') return '<li data-check="' + G.escapeHtml(sample.path) + '">… ' + G.escapeHtml(sample.path) + '</li>';
        var mark = st === 'ok' ? '<span class="badge badge-a">' + G.escapeHtml(tr('download.guide.check.ok', 'Available')) + '</span>'
          : st === 'missing' ? '<span class="badge badge-d">' + G.escapeHtml(tr('download.guide.check.missing', 'Not found (404)')) + '</span>'
            : '<span class="badge badge-neutral">' + G.escapeHtml(tr('download.guide.check.unknown', 'Could not determine')) + '</span>';
        return '<li data-check="' + G.escapeHtml(sample.path) + '">' + mark + ' <span class="mono">' +
          G.escapeHtml(sample.display || sample.path) + '</span> <span class="small muted">' +
          G.escapeHtml(tr(sample.noteKey, '')) + '</span></li>';
      }).join('');
    }
    function renderCheckSummary() {
      var result = state.checkResult;
      var summary = document.getElementById('dl-check-summary');
      if (!result || !summary || !result.complete) return;
      var ok = result.states.filter(function (s) { return s === 'ok'; }).length;
      var miss = result.states.filter(function (s) { return s === 'missing'; }).length;
      var unk = result.states.filter(function (s) { return s === 'unknown'; }).length;
      summary.hidden = false;
      summary.innerHTML = '<strong>' + G.escapeHtml(tr('download.guide.check.summary', 'Check complete:')) + '</strong> ' +
        ok + ' ' + G.escapeHtml(tr('download.guide.check.summary.ok', 'available')) + ' · ' +
        miss + ' ' + G.escapeHtml(tr('download.guide.check.summary.missing', 'not found')) + ' · ' +
        unk + ' ' + G.escapeHtml(tr('download.guide.check.summary.unknown', 'could not determine')) + '. ' +
        (miss ? tr('download.guide.check.summary.missingHint', 'For missing files, see troubleshooting.')
          : tr('download.guide.check.summary.allGood', 'Download links are working.')) +
        (unk ? ' ' + tr('download.guide.check.summary.unknownHint', 'Could not determine may indicate network restrictions.') : '');
    }
    state.renderCheckRows = renderCheckRows;
    state.renderCheckSummary = renderCheckSummary;
    btn.addEventListener('click', function () {
      btn.disabled = true;
      btn.textContent = tr('download.guide.check.checking', 'Checking…');
      var oldSummary = document.getElementById('dl-check-summary');
      if (oldSummary) oldSummary.hidden = true;
      state.checkResult = { states: CHECK_SAMPLE.map(function () { return 'pending'; }), complete: false, fileProtocol: false };
      renderCheckRows();
      if (G.isFileProtocol()) {
        state.checkResult.fileProtocol = true;
        renderCheckRows();
        btn.disabled = false;
        btn.textContent = tr('download.guide.check.retry', 'Check again');
        return;
      }
      CHECK_SAMPLE.forEach(function (s, i) {
        var target = s.noBase ? s.path : fileUrl(s.path);
        probe(target).then(function (st) {
          state.checkResult.states[i] = st;
          renderCheckRows();
          if (state.checkResult.states.every(function (value) { return value !== 'pending'; })) {
            state.checkResult.complete = true;
            btn.disabled = false;
            btn.textContent = tr('download.guide.check.retry', 'Check again');
            renderCheckSummary();
          }
        });
      });
    });
  }

  /* ----------------------------------------------------------------------
     轻提示 / Tiny toast（不依赖任何库）
     ---------------------------------------------------------------------- */
  function toast(msg) {
    var box = document.getElementById('wizard-toast');
    if (!box) {
      box = el('div');
      box.id = 'wizard-toast';
      box.setAttribute('role', 'status');
      box.setAttribute('aria-live', 'polite');
      box.style.cssText = 'position:fixed;left:50%;bottom:2rem;transform:translateX(-50%);z-index:9999;' +
        'background:var(--text);color:var(--bg);padding:0.6rem 1rem;border-radius:999px;' +
        'font-size:0.88rem;box-shadow:var(--shadow-md);max-width:90vw;text-align:center';
      document.body.appendChild(box);
    }
    box.textContent = msg;
    box.hidden = false;
    clearTimeout(box.__t);
    box.__t = setTimeout(function () { box.hidden = true; }, 3600);
  }

  /* ----------------------------------------------------------------------
     缺 key 兜底 / Safety net for missing i18n keys
     --------------------------------------------------------------------------
     assets/js/i18n.js 的 t() 在语言包缺 key 时返回 key 本身，applyToNode() 会把
     textContent 直接替换掉——页面上就会出现 “download.start.s1” 这样的键名。
     这里在 i18n 应用**之后**兜一次：凡是 textContent 恰好等于自身 data-i18n key
     的元素，用 data-i18n-en（英文原文）回填，并在控制台列出缺失的 key。
     不改 i18n.js；语言包补齐后此函数自然不再命中任何元素。
     ---------------------------------------------------------------------- */
  function repairMissingI18n() {
    var list = document.querySelectorAll('[data-i18n],[data-i18n-html]');
    var missing = [];
    Array.prototype.forEach.call(list, function (elm) {
      var key = elm.getAttribute('data-i18n') || elm.getAttribute('data-i18n-html');
      if (!key) return;
      if ((elm.textContent || '').trim() !== key) return;   // 已被正常翻译
      missing.push(key);
      var en = elm.getAttribute('data-i18n-en');
      if (!en) return;
      if (elm.hasAttribute('data-i18n-html')) elm.innerHTML = en;
      else elm.textContent = en;
    });
    if (missing.length && window.console && console.warn) {
      console.warn('[i18n] 语言包缺少 ' + missing.length + ' 个 key，已回退到英文原文：' + missing.join(', '));
    }
  }

  /* ----------------------------------------------------------------------
     启动 / Boot
     ---------------------------------------------------------------------- */
  function boot() {
    updateCurrentSummary();
    if (document.getElementById('wizard-body')) {
      renderSteps();
      renderQuestion();
    }
    initLinkCheck();
    /* i18n.js 也在 DOMContentLoaded 上应用翻译，且先于本文件注册，
       故这里排队到下一帧执行，确保读到的是翻译后的文本。 */
    if (window.setTimeout) {
      setTimeout(repairMissingI18n, 0);
      if (window.GTAMAP_I18N && window.GTAMAP_I18N.onLangChange) {
        window.GTAMAP_I18N.onLangChange(function () {
          updateCurrentSummary();
          setTimeout(repairMissingI18n, 0);
          /* 向导是 JS 动态生成的，切语言后必须重绘，否则停留在旧语言 */
          try {
            if (document.getElementById('wizard-body')) {
              if (state.step === 4) { renderSteps(); renderResult(); }
              else { renderSteps(); renderQuestion(); }
            }
            if (state.activeCountry) showCountry(state.activeCountry, {
              zipFileList: ZIP_FILE_LIST, zipListExact: ZIP_LIST_EXACT, etaText: ETA
            });
            fillCountryDatalist();
            if (state.checkResult) {
              var checkBtn = document.getElementById('dl-check-btn');
              if (checkBtn) checkBtn.textContent = state.checkResult.complete || state.checkResult.fileProtocol
                ? tr('download.guide.check.retry', 'Check again')
                : tr('download.guide.check.checking', 'Checking…');
              if (state.renderCheckRows) state.renderCheckRows();
              if (state.renderCheckSummary) state.renderCheckSummary();
            }
          } catch (e) { /* 忽略 */ }
        });
      }
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  /* 对外接口 / public API（供 download.js 调用） */
  window.GTAMAP_GUIDE = {
    showCountry: showCountry,
    onCountriesReady: function (rows) {
      if (Array.isArray(rows) && rows.length) state.countryList = rows;
    },
    recommend: recommend,
    snippet: SNIPPET,
    files: F,
    dataBase: BASE
  };
})();
