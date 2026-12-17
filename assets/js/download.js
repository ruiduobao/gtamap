/* ==========================================================================
   GTAmap 数据下载页 / GTAmap download page
   依赖 / depends on: assets/js/main.js (window.GTAMAP), assets/js/countries.js
   所有数据读取均优雅降级：读取失败 → 内置快照 + 页面提示。
   Every data load degrades gracefully: failure → built-in snapshot + notice.
   ========================================================================== */
(function () {
  'use strict';

  var G = window.GTAMAP;
  if (!G) { return; }

  var COUNTRIES = window.GTAMAP_COUNTRIES || [];
  var CONTINENTS = window.GTAMAP_CONTINENTS || {};
  var SRC_TYPE_ZH = window.GTAMAP_SRC_TYPE || {};

  function tr(key, params, fallback) {
    if (typeof window.t === 'function') {
      var value = window.t(key, params);
      if (value !== key) return value;
    }
    return fallback || key;
  }
  function currentLang() {
    try { return window.GTAMAP_I18N ? window.GTAMAP_I18N.getLang() : 'zh'; }
    catch (e) { return 'zh'; }
  }

  /* ----------------------------------------------------------------------
     配置 / Configuration
     统一下载基址常量 / single source of truth for every download URL。
     由 <body data-download-base="..."> 提供，支持三种取值：
        'data/'                              → 本地 / 自托管（默认，开箱可用）
        'auto'                               → 按域名自动判断：生产域名走 R2，
                                                其他（本地 / 预览 / 自托管）走 data/
        'https://data.gtamapdata.org/data/packages/' → 强制指定（R2 自定义域）
     ⚠ 'auto' 只有在 R2 已上传好数据后再启用，否则链接会 404；
       部署顺序见 deploy/cloudflare.md。
     ---------------------------------------------------------------------- */
  var DATA_HOST = 'data.gtamapdata.org';                       /* R2 自定义域 */
  var R2_BASE = 'https://' + DATA_HOST + '/data/packages/v1.1/'; /* 当前发布版 R2 key 前缀 */
  var PROD_HOSTS = ['gtamapdata.org', 'www.gtamapdata.org'];    /* 站点正式域名 */

  function resolveBase(declared) {
    var v = (declared || '').trim();
    if (!v) return 'data/';
    if (v.toLowerCase() !== 'auto') return v;
    try {
      var host = String(window.location.hostname || '').toLowerCase();
      if (PROD_HOSTS.indexOf(host) !== -1) return R2_BASE;
    } catch (e) { /* 极旧引擎：退回本地基址 */ }
    return 'data/';
  }

  var BASE = resolveBase(document.body && document.body.getAttribute('data-download-base'));
  /* 供页面/测试/部署自检读取当前生效基址 */
  window.GTAMAP_DOWNLOAD_BASE = BASE;

  /* 页面「读取」用的基址 / base for files the page *reads* (manifest, index, stats).
     与下载基址分开是有意的：这批文件是站点资产，通常随站点一起部署；
     下载 payload（zip / geojson / csv / pmtiles）才需要随时切到 R2。
     若你把整棵 data/ 树都镜像到了 R2，加上 data-meta-base="<R2 基址>" 即可。 */
  var META = (document.body && document.body.getAttribute('data-meta-base')) || 'data/';

  /* 带宽假设：用于「预计耗时」估算（50 Mbps） */
  var BW_MBPS = 50;

  function joinUrl(base, path) {
    if (!path) return '';
    if (/^https?:\/\//i.test(path)) return path;
    if (!base) return path;
    return base.replace(/\/+$/, '') + '/' + String(path).replace(/^\/+/, '');
  }

  /** 页面读取用的地址（默认 data/，与下载基址解耦） */
  function metaUrl(path) { return joinUrl(META, path); }

  /* ----------------------------------------------------------------------
     本站实际提供的全球文件表（体积为真实值，取自 data/ 目录实测）
     Files actually hosted on this site, with their real on-disk sizes.
     ⚠ 路径必须与 data/ 下的真实文件一致，否则链接 404。
     ---------------------------------------------------------------------- */
  var ANCHOR_UNITS = {
    2000: { adm0: 243, adm1: 3486, adm2: 57085 },
    2010: { adm0: 243, adm1: 3486, adm2: 55511 },
    2020: { adm0: 243, adm1: 3476, adm2: 54942 },
    2025: { adm0: 243, adm1: 3492, adm2: 55075 }
  };

  var BUILTIN_GLOBAL = [
    { year: 2000, level: 'adm0', bytes: 979852 },
    { year: 2000, level: 'adm1', bytes: 8987402 },
    { year: 2010, level: 'adm0', bytes: 980250 },
    { year: 2010, level: 'adm1', bytes: 13090346 },
    { year: 2020, level: 'adm0', bytes: 972543 },
    { year: 2020, level: 'adm1', bytes: 6828340 },
    { year: 2025, level: 'adm0', bytes: 874563 },
    { year: 2025, level: 'adm1', bytes: 162862622 },
    { year: 2025, level: 'adm2', bytes: 3214202, units: 7281, continent: 'africa' },
    { year: 2025, level: 'adm2', bytes: 4615264, units: 10906, continent: 'asia' },
    { year: 2025, level: 'adm2', bytes: 7412600, units: 18138, continent: 'europe' },
    { year: 2025, level: 'adm2', bytes: 11897946, units: 8415, continent: 'north_america' },
    { year: 2025, level: 'adm2', bytes: 700762, units: 1396, continent: 'oceania' },
    { year: 2025, level: 'adm2', bytes: 3425, units: 7, continent: 'other' },
    { year: 2025, level: 'adm2', bytes: 3499331, units: 8932, continent: 'south_america' }
  ].map(function (r) {
    var base = 'web/global_' + r.level + '_' + r.year;
    return {
      year: r.year,
      level: r.level,
      continent: r.continent || '',
      parquetPath: r.continent ? base + '_' + r.continent + '.geojson' : base + '.geojson',
      gpkgPath: '',
      format: 'geojson',
      bytes: r.bytes,
      gpkgBytes: 0,
      sha256: '',
      units: r.units || (!r.continent ? (ANCHOR_UNITS[r.year] || {})[r.level] : null)
    };
  });

  /* 内置事件库清单（真实数字，取自 data/events_summary.csv） */
  var BUILTIN_EVENTS = {
    total: 20006,
    datasets: 176,        // 数据集总数（含空表）
    nonEmptyDatasets: 80, // events_summary.csv 中 events > 0 的数据集数
    library: {
      name: 'all_events.csv',
      path: 'all_events.csv',
      bytes: 5946889,
      sha256: ''
    },
    top: [
      { dataset: 'BR_timeline', iso3: 'BRA', events: 3876, note: '巴西市镇新设/合并' },
      { dataset: 'FRA_timeline', iso3: 'FRA', events: 3782, note: '法国市镇合并（communes nouvelles）' },
      { dataset: 'JPN_timeline', iso3: 'JPN', events: 1819, note: '日本平成大合并' },
      { dataset: 'IRN_osm', iso3: 'IRN', events: 1586, note: 'OSM 历史管线（置信度 C）' },
      { dataset: 'EU_NUTS3', iso3: 'EU', events: 1154, note: 'Eurostat NUTS3 版本变更' },
      { dataset: 'TUR_timeline', iso3: 'TUR', events: 719, note: '土耳其大区/省调整' },
      { dataset: 'NGA_timeline', iso3: 'NGA', events: 648, note: '尼日利亚地方政区调整' },
      { dataset: 'NOR_timeline', iso3: 'NOR', events: 536, note: '挪威特伦德拉格改革' },
      { dataset: 'KAZ_osm', iso3: 'KAZ', events: 486, note: 'OSM 历史管线（置信度 C）' },
      { dataset: 'EST_timeline', iso3: 'EST', events: 458, note: '爱沙尼亚 2017 改革（213→79）' },
      { dataset: 'CHN_timeline', iso3: 'CHN', events: 408, note: '中国民政部批准文号' },
      { dataset: 'AUT_timeline', iso3: 'AUT', events: 403, note: '奥地利市镇合并' },
      { dataset: 'CUB_osm', iso3: 'CUB', events: 299, note: 'OSM 历史管线（置信度 C）' },
      { dataset: 'CHE_timeline', iso3: 'CHE', events: 276, note: '瑞士市镇合并' },
      { dataset: 'PRK_osm', iso3: 'PRK', events: 275, note: 'OSM 历史管线（置信度 C）' },
      { dataset: 'ROU_timeline', iso3: 'ROU', events: 236, note: '罗马尼亚行政改革' },
      { dataset: 'EU_NUTS2', iso3: 'EU', events: 223, note: 'Eurostat NUTS2 版本变更' },
      { dataset: 'MLI_timeline', iso3: 'MLI', events: 174, note: '马里 2023 改革（ADM2 53→160）' },
      { dataset: 'NLD_timeline', iso3: 'NLD', events: 162, note: '荷兰市镇合并' },
      { dataset: 'DEU_timeline', iso3: 'DEU', events: 143, note: '德国县市调整' }
    ]
  };

  /* ----------------------------------------------------------------------
     状态 / State
     ---------------------------------------------------------------------- */
  var state = {
    all: [],
    shown: [],
    q: '',
    cont: 'ALL',
    sort: 'recommend',
    source: 'builtin',
    limit: 60,
    hideBig: false,
    activeIso: '',
    globalRows: [],
    globalSource: 'builtin'
  };

  var els = {};

  /* ----------------------------------------------------------------------
     展示辅助 / Presentation helpers
     ---------------------------------------------------------------------- */

  /** 按 50 Mbps 估算下载耗时 / estimated download time at 50 Mbps */
  function etaText(bytes) {
    var b = Number(bytes);
    if (!isFinite(b) || b <= 0) return '';
    var sec = b * 8 / (BW_MBPS * 1e6);           // 秒
    if (sec < 1) return tr('download.eta.underSecond', null, '<1 秒');
    if (sec < 60) return tr('download.eta.seconds', { n: G.fmtInt(Math.round(sec)) }, Math.round(sec) + ' 秒');
    if (sec < 3600) {
      var mins = G.fmtNum ? G.fmtNum(sec / 60, 1) : (sec / 60).toFixed(sec < 600 ? 1 : 0);
      return tr('download.eta.minutes', { n: mins }, mins + ' 分钟');
    }
    var hours = G.fmtNum ? G.fmtNum(sec / 3600, 1) : (sec / 3600).toFixed(1);
    return tr('download.eta.hours', { n: hours }, hours + ' 小时');
  }

  /** 「打开方式」一句话 / one-line "how to open" */
  function openHint(row) {
    if (row.bytes && row.bytes > 1024 * 1024 * 1024) {
      return tr('download.open.large', null, '解压后用 QGIS 3.28+ 或 Python geopandas 读取 Parquet');
    }
    if (row.levels && row.levels.length > 1) {
      return tr('download.open.multiple', null, '解压后用 QGIS 3.28+ 或 Python geopandas 打开（Excel 不支持 Parquet）');
    }
    return tr('download.open.simple', null, '解压后用 QGIS 3.28+ 或 Python geopandas 打开');
  }

  /* 由 scripts/build_country_zip_contents.ps1 读取 ZIP 中央目录生成。 */
  var ZIP_CONTENTS = null;

  /** 包内文件清单：优先使用真实 ZIP 清单，缺失时明确退回推定。 */
  function zipFileList(row) {
    var exact = ZIP_CONTENTS && ZIP_CONTENTS[row.iso3];
    if (Array.isArray(exact)) return exact.slice();
    var out = [];
    var levels = row.levels || [];
    levels.forEach(function (lv) {
      var code = String(lv).toUpperCase();
      out.push(row.iso3 + '_' + code.toLowerCase() + '_timeseries.parquet');
    });

    // `files` excludes README.txt. Only infer names supported by metadata;
    // leftover attachments may be OSM events or additional admin levels.
    var declared = Number(row.zipFiles);
    var eventCount = Number(row.events);
    var payloadCount = Number.isFinite(declared) && declared > 0
      ? Math.max(declared, levels.length)
      : levels.length + (eventCount > 0 ? 1 : 0) + (row.iso3 === 'CHN' ? 1 : 0);
    var remaining = Math.max(0, payloadCount - out.length);
    if (row.iso3 === 'CHN' && remaining > 0) {
      out.push('CHN_south_china_sea_claim_line.gpkg');
      remaining--;
    }
    if (eventCount > 0 && remaining > 0) {
      out.push(row.iso3 + '_timeline_events.csv');
      remaining--;
    }
    out.unknownCount = remaining;
    out.packageFileCount = out.length + remaining + 1; // payload + README.txt
    out.push('README.txt');
    return out;
  }

  /* ----------------------------------------------------------------------
     归一化：内置快照 → 统一行结构
     ---------------------------------------------------------------------- */
  function fromBuiltin(c) {
    var lv = c.lv || [];
    return {
      iso3: c.i,
      zh: c.zh,
      en: c.en,
      cont: c.c || 'XX',
      levels: lv,
      levelCount: lv.length,
      y0: c.y0,
      y1: c.y1,
      years: c.years,
      rows: c.rows,
      bytes: c.mb ? Math.round(c.mb * 1048576) : 0,
      mb: c.mb,
      grade: c.g || '',
      grades: c.gs || (c.g ? [c.g] : []),
      events: c.ev || 0,
      srcType: c.src || '',
      sha256: '',
      zipPath: 'countries/' + c.i + '.zip',
      zipFiles: lv.length + (c.ev ? 1 : 0),
      pathInferred: true,
      available: null
    };
  }

  /* ----------------------------------------------------------------------
     归一化：data/country_manifest.csv → 统一行结构
     表头容错：接受多种列名写法。
     ---------------------------------------------------------------------- */
  var ALIAS = {
    iso3: ['iso3', 'iso', 'code', 'country_code', 'adm0_code'],
    zh: ['name_zh', 'zh', 'name_cn', 'country_zh', 'name_zh_cn', 'cn_name'],
    en: ['name_en', 'en', 'english', 'name', 'country', 'country_name'],
    cont: ['continent', 'region', 'continent_code'],
    levels: ['levels', 'level', 'level_count', 'n_levels', 'layers', 'adm_levels'],
    y0: ['year_start', 'y0', 'start_year', 'first_year', 'year_min', 'min_year'],
    y1: ['year_end', 'y1', 'end_year', 'last_year', 'year_max', 'max_year'],
    years: ['years', 'year_count', 'n_years', 'n_snapshots'],
    rows: ['rows', 'total_rows', 'n_rows', 'row_count', 'features'],
    events: ['events', 'event_count', 'n_events'],
    grade: ['conf_grade', 'grade', 'confidence', 'conf'],
    bytes: ['size_bytes', 'bytes', 'zip_bytes', 'file_bytes'],
    mb: ['size_mb', 'mb', 'size', 'zip_mb'],
    zipPath: ['zip_path', 'path', 'file', 'url', 'download', 'download_path', 'filename', 'package'],
    zipFiles: ['files', 'file_count', 'n_files', 'num_files'],
    sha256: ['sha256', 'sha', 'sha_256', 'checksum', 'hash'],
    srcType: ['src_type', 'source_type', 'source', 'geom_origin']
  };

  function fromManifestRow(row) {
    var iso3 = G.pick(row, ALIAS.iso3).toUpperCase();
    if (!/^[A-Z]{2,4}$/.test(iso3)) return null;
    var builtin = null;
    for (var i = 0; i < COUNTRIES.length; i++) {
      if (COUNTRIES[i].i === iso3) { builtin = COUNTRIES[i]; break; }
    }
    var rawLevels = G.pick(row, ALIAS.levels);
    var levels = [];
    if (rawLevels) {
      levels = rawLevels.split(/[;,|\/]\s*/).map(function (s) { return s.trim(); }).filter(Boolean);
    } else if (builtin) {
      levels = builtin.lv || [];
    } else if (/^\d+$/.test(rawLevels)) {
      levels = [];
    }
    var levelCount = levels.length;
    if (!levelCount && /^\d+$/.test(rawLevels)) levelCount = Number(rawLevels);
    var bytes = G.pickNum(row, ALIAS.bytes, null);
    var mb = G.pickNum(row, ALIAS.mb, null);
    if (bytes === null && mb !== null) bytes = Math.round(mb * 1048576);
    if (mb === null && bytes !== null) mb = bytes / 1048576;
    var grade = G.pick(row, ALIAS.grade).toUpperCase().replace(/[^ABCD]/g, '') || (builtin ? builtin.g : '');
    var zipPath = G.pick(row, ALIAS.zipPath);
    return {
      iso3: iso3,
      zh: G.pick(row, ALIAS.zh) || (builtin ? builtin.zh : iso3),
      en: G.pick(row, ALIAS.en) || (builtin ? builtin.en : iso3),
      cont: (G.pick(row, ALIAS.cont) || (builtin ? builtin.c : 'XX')).toUpperCase().slice(0, 2),
      levels: levels,
      levelCount: levelCount,
      y0: G.pickNum(row, ALIAS.y0, builtin ? builtin.y0 : null),
      y1: G.pickNum(row, ALIAS.y1, builtin ? builtin.y1 : null),
      years: G.pickNum(row, ALIAS.years, builtin ? builtin.years : null),
      rows: G.pickNum(row, ALIAS.rows, builtin ? builtin.rows : null),
      bytes: bytes,
      mb: mb,
      grade: grade.charAt(0),
      grades: grade ? grade.split('') : [],
      events: G.pickNum(row, ALIAS.events, builtin ? builtin.ev : 0),
      srcType: G.pick(row, ALIAS.srcType) || (builtin ? builtin.src : ''),
      sha256: G.pick(row, ALIAS.sha256),
      zipPath: zipPath || ('countries/' + iso3 + '.zip'),
      zipFiles: G.pickNum(row, ALIAS.zipFiles, null),
      pathInferred: !zipPath,
      available: null
    };
  }

  /* ----------------------------------------------------------------------
     渲染：国家列表
     ---------------------------------------------------------------------- */
  function levelLabel(row) {
    if (row.levels && row.levels.length) {
      var codes = row.levels.map(function (s) {
        return String(s).toUpperCase().replace(/^ADM(\d)$/, 'ADM$1');
      });
      return codes.join(' / ');
    }
    if (row.levelCount) return tr('download.levelCount', { n: row.levelCount }, row.levelCount + ' 级');
    return '—';
  }

  function yearLabel(row) {
    if (row.y0 && row.y1) {
      return (row.y0 === row.y1) ? String(row.y0) : row.y0 + '–' + row.y1;
    }
    if (row.years) return tr('download.periodCount', { n: row.years }, row.years + ' 期');
    return '—';
  }

  function gradeBadge(g) {
    if (!g || 'ABCD'.indexOf(g) < 0) return '<span class="faint">—</span>';
    var m = G.gradeMeta[g];
    return '<span class="badge badge-' + g.toLowerCase() + '" title="' +
      G.escapeHtml(m ? m.label + ' — ' + m.desc : g) + '">' + g + '</span>';
  }

  function shaCell(row, isGlobalMember) {
    if (G.isRealHash(row.sha256)) {
      return '<button type="button" class="copy-btn-inline" data-copy-text="' + G.escapeHtml(row.sha256) +
        '" title="' + G.escapeHtml(row.sha256) + '">' + G.escapeHtml(G.shortHash(row.sha256)) + ' ⧉</button>';
    }
    if (row.sha256) return '<span class="faint small">' + G.escapeHtml(G.shortHash(row.sha256, 12)) + '</span>';
    var key = isGlobalMember ? 'download.sha.memberManifest' : 'download.sha.noZipHash';
    var titleKey = isGlobalMember ? 'download.sha.memberManifestTitle' : 'download.sha.noZipHashTitle';
    var fallback = isGlobalMember ? 'Member hash in manifest.csv' : 'No whole-ZIP SHA-256';
    var titleFallback = isGlobalMember
      ? 'This global GeoParquet is listed as an unpacked member in manifest.csv (701 hashed members of 712 records)'
      : 'country_manifest.csv gives zip_bytes only; manifest.csv lists hashes for unpacked members, not ZIP containers. Whole-ZIP SHA-256 is in open-data/v1.1-country-packages.csv.';
    return '<span class="faint small" title="' + G.escapeHtml(tr(titleKey, null, titleFallback)) + '">' +
      G.escapeHtml(tr(key, null, fallback)) + '</span>';
  }

  /** 体积 + 预计耗时 / size with estimated download time */
  function sizeCell(row) {
    var sizeHtml;
    if (row.bytes) sizeHtml = '<span class="nowrap">' + G.fmtBytes(row.bytes) + '</span>';
    else if (row.mb) sizeHtml = '<span class="nowrap">' + G.fmtMb(row.mb) + '</span>';
    else return '<span class="faint">—</span>';
    var eta = etaText(row.bytes || (row.mb ? row.mb * 1048576 : 0));
    if (eta) sizeHtml += '<div class="small faint eta" title="' + G.escapeHtml(tr('download.eta.title', null, '按 50 Mbps 估算')) + '">' +
      G.escapeHtml(tr('download.eta.approx', { value: eta }, '约 ' + eta)) + '</div>';
    return sizeHtml;
  }

  function downloadButton(row) {
    var path = row.zipPath;
    if (!path) {
      return '<span class="faint small">' + G.escapeHtml(tr('download.btn.unpackaged', null, '未打包')) + '</span>';
    }
    var url = joinUrl(BASE, path);
    var size = row.bytes ? G.fmtBytes(row.bytes) : tr('download.download.unknownSize', null, 'unknown size');
    var title = tr('download.download.title', { path: path, size: size },
      'Download ' + path + ' (' + size + '); file availability is checked first');
    return '<a class="btn btn-sm" href="' + G.escapeHtml(url) + '" data-dl-link="' + G.escapeHtml(path) +
      '" rel="noopener" download title="' + G.escapeHtml(title) + '">' + G.escapeHtml(tr('common.download', null, '下载')) + '</a>' +
      '<div class="small faint" style="margin-top:0.2rem">' + G.escapeHtml(path) + '</div>';
  }

  function renderCountries() {
    var tbody = els.countryBody;
    if (!tbody) return;
    var list = filterSort(state.all);
    state.shown = list;
    var slice = list.slice(0, state.limit);

    if (!list.length) {
      tbody.innerHTML = '';
      if (els.countryEmpty) els.countryEmpty.hidden = false;
      if (els.countryMore) els.countryMore.hidden = true;
      updateCount(0);
      return;
    }
    if (els.countryEmpty) els.countryEmpty.hidden = true;

    var isZh = currentLang() === 'zh';
    var html = slice.map(function (r) {
      /* The country manifest currently supplies Chinese and English names only. */
      var primary = isZh ? (r.zh || r.en || r.iso3) : (r.en || r.zh || r.iso3);
      var secondary = isZh ? r.en : '';
      var prevLabel = tr('common.view', null, '预览');
      var tip = tr('download.btn.previewTitle', { name: primary }, 'Preview the package contents for ' + primary);
      return '<tr' + (state.activeIso === r.iso3 ? ' class="is-active-row"' : '') + '>' +
        '<td class="row-title">' +
          '<button type="button" class="copy-btn-inline" data-preview-iso="' + G.escapeHtml(r.iso3) +
            '" aria-label="' + G.escapeHtml(tip) + '">' + G.escapeHtml(prevLabel) + '</button> ' +
          G.escapeHtml(primary) +
          '<span class="iso">' + G.escapeHtml(r.iso3) + '</span>' +
          (secondary && secondary !== primary ? '<div class="small faint">' + G.escapeHtml(secondary) + '</div>' : '') +
        '</td>' +
        '<td><span class="nowrap">' + G.escapeHtml(G.continentName(r.cont)) + '</span></td>' +
        '<td>' + G.escapeHtml(levelLabel(r)) + '</td>' +
        '<td class="nowrap">' + G.escapeHtml(yearLabel(r)) + '</td>' +
        '<td class="num">' + (r.years ? G.fmtInt(r.years) : '—') + '</td>' +
        '<td class="num">' + (r.rows ? G.fmtInt(r.rows) : '—') + '</td>' +
        '<td class="num">' + (r.events ? G.fmtInt(r.events) : '<span class="faint">0</span>') + '</td>' +
        '<td class="num">' + sizeCell(r) + '</td>' +
        '<td>' + gradeBadge(r.grade) + '</td>' +
        '<td class="small muted">' + G.escapeHtml(openHint(r)) + '</td>' +
        '<td>' + shaCell(r, false) + '</td>' +
        '<td>' + downloadButton(r) + '</td>' +
        '</tr>';
    }).join('');
    tbody.innerHTML = html;

    if (els.countryMore) {
      var rest = list.length - slice.length;
      els.countryMore.hidden = rest <= 0;
      if (rest > 0 && els.countryMoreBtn) {
        els.countryMoreBtn.textContent = tr('download.moreCount', { n: G.fmtInt(rest) }, 'Show more (' + G.fmtInt(rest) + ' remaining)');
      }
    }
    updateCount(list.length, slice.length);
    G.initCopyButtons(tbody);
  }

  function updateCount(total, shown) {
    if (!els.countriesCount) return;
    if (!total) {
      els.countriesCount.innerHTML = tr('download.count.none', null, '<strong>0</strong> matching results');
      return;
    }
    els.countriesCount.innerHTML = tr('download.count.total', { n: G.fmtInt(total) }, 'Matched <strong>' + G.fmtInt(total) + '</strong> countries/territories') +
      (shown !== undefined && shown < total
        ? tr('download.count.shown', { n: G.fmtInt(shown) }, ', showing the first ' + G.fmtInt(shown))
        : '');
  }

  /* 推荐顺序：先把"最常被下载的通用包"排在前面，其余按体积升序（小文件先试） */
  var RECOMMEND_FIRST = ['CHN', 'USA', 'BRA', 'JPN', 'IND', 'DEU', 'FRA', 'GBR', 'RUS', 'IDN',
    'CAN', 'AUS', 'MEX', 'ITA', 'ESP', 'NLD', 'KOR', 'ZAF', 'VNM', 'THA', 'EU'];

  function recommendRank(iso3) {
    var i = RECOMMEND_FIRST.indexOf(iso3);
    return i < 0 ? RECOMMEND_FIRST.length : i;
  }

  function filterSort(list) {
    var q = state.q.trim().toLowerCase();
    var out = list.filter(function (r) {
      if (state.cont !== 'ALL' && r.cont !== state.cont) return false;
      if (state.hideBig && (r.bytes || 0) > 1024 * 1024 * 1024) return false;
      if (!q) return true;
      return (r.iso3 || '').toLowerCase().indexOf(q) >= 0 ||
        (r.zh || '').toLowerCase().indexOf(q) >= 0 ||
        (r.en || '').toLowerCase().indexOf(q) >= 0;
    });
    var by = state.sort;
    out.sort(function (a, b) {
      switch (by) {
        case 'years': return (b.years || 0) - (a.years || 0) || a.iso3.localeCompare(b.iso3);
        case 'size': return (b.bytes || 0) - (a.bytes || 0) || a.iso3.localeCompare(b.iso3);
        case 'size-asc': return (a.bytes || Infinity) - (b.bytes || Infinity) || a.iso3.localeCompare(b.iso3);
        case 'events': return (b.events || 0) - (a.events || 0) || a.iso3.localeCompare(b.iso3);
        case 'rows': return (b.rows || 0) - (a.rows || 0) || a.iso3.localeCompare(b.iso3);
        case 'name':
          try { return String(a.zh || a.en).localeCompare(String(b.zh || b.en), 'zh-CN'); }
          catch (e) { return String(a.zh).localeCompare(String(b.zh)); }
        case 'recommend':
          return recommendRank(a.iso3) - recommendRank(b.iso3) ||
            (b.years || 0) - (a.years || 0) || a.iso3.localeCompare(b.iso3);
        default: return a.iso3.localeCompare(b.iso3);
      }
    });
    return out;
  }

  /* ----------------------------------------------------------------------
     洲筛选按钮 / Continent pills
     ---------------------------------------------------------------------- */
  function renderContinentPills() {
    var box = els.contPills;
    if (!box) return;
    var counts = {};
    state.all.forEach(function (r) { counts[r.cont] = (counts[r.cont] || 0) + 1; });
    var order = ['AF', 'AS', 'EU', 'NA', 'SA', 'OC', 'AN', 'XX'];
    var html = ['<button type="button" class="pill" data-cont="ALL" aria-pressed="true">' + G.escapeHtml(tr('download.pill.all', null, '全部')) + ' <span class="count">' +
      G.fmtInt(state.all.length) + '</span></button>'];
    order.forEach(function (code) {
      if (!counts[code]) return;
      html.push('<button type="button" class="pill" data-cont="' + code + '" aria-pressed="false">' +
        G.escapeHtml(G.continentName(code)) + ' <span class="count">' + G.fmtInt(counts[code]) + '</span></button>');
    });
    box.innerHTML = html.join('');
    box.onclick = function (e) {
      var btn = e.target.closest ? e.target.closest('[data-cont]') : null;
      if (!btn) return;
      state.cont = btn.getAttribute('data-cont');
      state.limit = 60;
      Array.prototype.forEach.call(box.querySelectorAll('.pill'), function (p) {
        p.setAttribute('aria-pressed', p === btn ? 'true' : 'false');
      });
      renderCountries();
    };
  }

  /* ----------------------------------------------------------------------
     渲染：全球锚点年表
     ---------------------------------------------------------------------- */
  function normalizeGlobalFiles(list) {
    var out = [];
    (list || []).forEach(function (item) {
      if (!item) return;
      var path = item.path || item.file || item.name || item.url || '';
      var year = item.year || item.snapshot_year;
      var level = item.level || item.adm_level;
      var m = /global[\/\\](\d{4})[\/\\]gtamap_(adm\d)_\1\.(geoparquet|gpkg|shp\.zip)/i.exec(path);
      if (m) { year = Number(m[1]); level = m[2].toLowerCase(); }
      if (!year || !level) return;
      var fmt = /\.gpkg$/i.test(path) ? 'gpkg' : (/\.shp\.zip$/i.test(path) ? 'shp' : 'geoparquet');
      out.push({
        year: Number(year),
        level: String(level).toLowerCase(),
        path: path,
        format: fmt,
        bytes: G.pickNum(item, ['bytes', 'size_bytes', 'size'], 0),
        sha256: G.pick(item, ['sha256', 'sha', 'checksum'], ''),
        units: null
      });
    });
    return out;
  }

  function renderGlobal() {
    var tbody = els.globalBody;
    if (!tbody) return;
    var rows = state.globalRows.slice();
    var byKey = {};
    rows.forEach(function (r) { byKey[r.year + '|' + r.level] = r; });

    // 以 4 个锚点年 × 三级为骨架，缺失的格子显示“未发布”
    var years = [2000, 2010, 2020, 2025];
    var levels = ['adm0', 'adm1', 'adm2'];
    var html = '';
    years.forEach(function (y) {
      levels.forEach(function (lv) {
        var r = byKey[y + '|' + lv];
        var units = (ANCHOR_UNITS[y] || {})[lv];
        if (!r) {
          html += '<tr class="is-missing">' +
            '<td class="row-title">' + y + '</td>' +
            '<td>' + lv.toUpperCase() + '</td>' +
            '<td><span class="faint">' + G.escapeHtml(tr('download.global.notFound', null, 'Not found in data/index.json')) + '</span></td>' +
            '<td class="num">' + (units ? G.fmtInt(units) : '—') + '</td>' +
            '<td class="num"><span class="faint">—</span></td>' +
            '<td><span class="faint">—</span></td>' +
            '<td>' + gradeBadge('A') + '</td>' +
            '<td><span class="faint">—</span></td>' +
            '</tr>';
          return;
        }
        var primaryPath = r.path || ('global/' + y + '/gtamap_' + lv + '_' + y + '.geoparquet');
        var isPrimary = !/\.gpkg$/i.test(primaryPath);
        html += '<tr>' +
          '<td class="row-title">' + y + '</td>' +
          '<td>' + lv.toUpperCase() + '</td>' +
          '<td><span class="file-path">' + G.escapeHtml(primaryPath) + '</span>' +
            (r.format !== 'geoparquet' ? ' <span class="tag">' + G.escapeHtml(r.format) + '</span>' : '') + '</td>' +
          '<td class="num">' + (units ? G.fmtInt(units) : '—') + '</td>' +
          '<td class="num">' + (r.bytes ? G.fmtBytes(r.bytes) : '<span class="faint">—</span>') + '</td>' +
          '<td>' + shaCell(r, true) + '</td>' +
          '<td>' + gradeBadge('A') + '</td>' +
            '<td><a class="btn btn-sm" href="' + G.escapeHtml(joinUrl(BASE, primaryPath)) +
            '" target="_blank" rel="noopener" download>' + G.escapeHtml(tr('common.download', null, '下载')) + '</a></td>' +
          '</tr>';
      });
    });
    tbody.innerHTML = html;
    G.initCopyButtons(tbody);

    // GPKG 附加行（仅有部分年份发布）
    if (els.globalExtra) {
      var gpkg = state.globalRows.filter(function (r) { return /\.gpkg$/i.test(r.path || ''); });
      if (gpkg.length) {
        els.globalExtra.innerHTML = tr('download.global.gpkgExtra', null, '<strong>另有 GPKG 版本</strong>：') +
          gpkg.map(function (r) {
            var b = Number(r.bytes);
            var size = (r.bytes !== null && r.bytes !== undefined && r.bytes !== '' && isFinite(b) && b >= 0)
              ? ' (' + (b === 0 ? '0 B' : G.fmtBytes(b)) + ')' : '';
            return '<a href="' + G.escapeHtml(joinUrl(BASE, r.path)) + '" target="_blank" rel="noopener">' +
              r.year + '/' + r.level.toUpperCase() + '</a>' + size;
          }).join(', ') + '.';
      } else {
        els.globalExtra.innerHTML = tr('download.global.gpkgNone', null,
          '<strong>关于格式</strong>：全球锚点年以 GeoParquet 发布；部分年份另附 GPKG 版本。');
      }
    }
  }

  /* The static web-release table predates the dynamic index renderer. Keep its
     visible ETA labels in the selected locale as well. */
  function localizeStaticEta() {
    Array.prototype.forEach.call(document.querySelectorAll('#global-formats .eta:not([data-i18n])'), function (node) {
      var source = node.getAttribute('data-eta-source');
      if (!source) {
        source = node.textContent || '';
        node.setAttribute('data-eta-source', source);
      }
      var m = /(<?)\s*([\d.,]+)(?:\s*[–—-]\s*([\d.,]+))?\s*(?:秒|seconds?|s)/i.exec(source);
      if (!m) return;
      var n = (m[1] || '') + m[2] + (m[3] ? '–' + m[3] : '');
      var unit = tr('download.eta.seconds', { n: n }, n + ' seconds');
      var hasRate = /\bMbps\b|\bMbit\/s\b/i.test(source);
      var label = hasRate
        ? tr('download.global.eta', { value: unit }, '50 Mbps · about ' + unit)
        : tr('download.eta.approx', { value: unit }, 'About ' + unit);
      node.textContent = label;
      node.removeAttribute('lang');
      node.title = label;
      node.setAttribute('aria-label', label);
    });
  }

  /* ----------------------------------------------------------------------
     渲染：事件库 / Events
     ---------------------------------------------------------------------- */
  function renderEvents() {
    var box = els.eventsTop;
    if (!box) return;
    var ev = BUILTIN_EVENTS;
    box.innerHTML = ev.top.map(function (r) {
      var name = G.countryName(r.iso3, currentLang() === 'zh' ? 'zh' : 'en');
      var note = currentLang() === 'zh' ? r.note : tr('download.events.note.generic');
      return '<tr>' +
        '<td class="row-title"><span class="mono">' + G.escapeHtml(r.dataset) + '</span></td>' +
        '<td>' + G.escapeHtml(name) + '<span class="iso">' + G.escapeHtml(r.iso3) + '</span></td>' +
        '<td class="num">' + G.fmtInt(r.events) + '</td>' +
        '<td class="small muted">' + G.escapeHtml(note) + '</td>' +
        '</tr>';
    }).join('');

    if (els.eventsCount) els.eventsCount.textContent = G.fmtInt(ev.total);
    if (els.eventsDatasets) els.eventsDatasets.textContent = G.fmtInt(ev.nonEmptyDatasets || ev.datasets);
  }

  /* ----------------------------------------------------------------------
     数据加载 / Data loading
     ---------------------------------------------------------------------- */
  function loadCountryData() {
    return G.fetchText(metaUrl('country_manifest.csv'), 8000).then(function (text) {
      var rows = text ? G.parseCSV(text) : [];
      var parsed = [];
      rows.forEach(function (r) {
        var n = fromManifestRow(r);
        if (n) parsed.push(n);
      });
      if (parsed.length >= 5) {
        state.source = 'manifest';
        state.all = parsed;
      } else {
        state.source = 'builtin';
        state.all = COUNTRIES.map(fromBuiltin);
      }
      return state.source;
    });
  }

  function loadZipContents() {
    return G.fetchJSON(metaUrl('country_zip_contents.json'), 6000).then(function (json) {
      ZIP_CONTENTS = json && json.countries && typeof json.countries === 'object' ? json.countries : null;
      return ZIP_CONTENTS ? 'exact' : 'inferred';
    });
  }

  function loadGlobalIndex() {
    // download.html 的全球表已改为静态 HTML（列出本站真实文件并标注格式/体积/打开方式），
    // 页面里没有 #global-tbody 时就不必再请求索引。
    if (!document.getElementById('global-tbody')) return Promise.resolve('skipped');
    return G.fetchJSON(metaUrl('index.json'), 6000).then(function (json) {
      var list = [];
      if (json) {
        if (Array.isArray(json)) list = json;
        else if (Array.isArray(json.files)) list = json.files;
        else if (Array.isArray(json.global)) list = json.global;
        else if (json.packages && Array.isArray(json.packages.global)) list = json.packages.global;
        else if (Array.isArray(json.entries)) list = json.entries;
      }
      var norm = normalizeGlobalFiles(list);
      if (norm.length) {
        state.globalRows = norm;
        state.globalSource = 'index';
      } else {
        state.globalRows = BUILTIN_GLOBAL.map(function (r) {
          return { year: r.year, level: r.level, path: r.parquetPath, format: r.format || 'geoparquet', bytes: r.bytes, sha256: r.sha256, units: r.units };
        });
        state.globalSource = 'builtin';
      }
      return state.globalSource;
    });
  }

  /* ----------------------------------------------------------------------
     顶部数据来源提示 / Data-source banner
     ---------------------------------------------------------------------- */
  function renderSourceNotices() {
    var box = els.sourceNotice;
    if (!box) return;
    box.innerHTML = '';
    var items = [];
    if (state.source === 'manifest') {
      items.push('<p class="notice notice-ok"><span class="notice-icon" aria-hidden="true">✓</span><span>' +
        tr('download.notice.manifest', { n: G.fmtInt(state.all.length) },
          'Country list loaded from <code>data/country_manifest.csv</code> ({n} entries).') + '</span></p>');
    } else {
      var reason = G.isFileProtocol()
        ? tr('download.notice.builtinFile', null,
          ' (<code>file://</code> blocks local reads; use a static HTTP server to load the live list)')
        : '';
      items.push('<p class="notice notice-warn"><span class="notice-icon" aria-hidden="true">!</span><span>' +
        tr('download.notice.builtin', { n: G.fmtInt(state.all.length), reason: reason },
          '<strong>Using the built-in snapshot.</strong> Could not read <code>data/country_manifest.csv</code>{reason}; the bundled country list may predate the current release ({n} entries).') +
        '</span></p>');
    }
    if (state.globalSource === 'builtin' && els.globalBody) {
      items.push('<p class="notice notice-info"><span class="notice-icon" aria-hidden="true">i</span><span>' +
        tr('download.notice.globalIndexFallback', null,
          'The <strong>sizes</strong> shown for global anchor-year files are the actual site file sizes. <code>data/index.json</code> was unavailable, so individual SHA-256 values are not shown.') +
        '</span></p>');
    }
    box.innerHTML = items.join('');
  }

  /* ----------------------------------------------------------------------
     引用 / Citation
     ---------------------------------------------------------------------- */
  var CITATION = {
    version: 'v1.1',
    year: '2026',
    title: 'GTAmap v1.1: Global Multi-year Administrative Divisions Dataset (2000–2026)',
    url: 'https://gtamapdata.org/'
  };

  function initCitation() {
    var bib = document.getElementById('cite-bibtex');
    if (bib) {
      bib.textContent = [
        '@dataset{gtamap_v1_1_2026,',
        '  title     = {' + CITATION.title + '},',
        '  author    = {{GTAmap Project}},',
        '  year      = {' + CITATION.year + '},',
        '  version   = {1.1},',
        '  url       = {' + CITATION.url + '},',
        '  note      = {No GTAmap DOI has been assigned; cite the project URL and release version}',
        '}'
      ].join('\n');
    }
    var txt = document.getElementById('cite-text');
    if (txt) {
      var english = 'GTAmap Project. (' + CITATION.year + '). ' + CITATION.title +
        ' [Data set]. Version 1.1. ' + CITATION.url;
      var chinese = 'GTAmap 项目组. (' + CITATION.year + '). GTAmap v1.1 全球多年度行政区划数据集（2000–2026）[数据集]. ' +
        '版本 1.1. ' + CITATION.url;
      txt.textContent = currentLang() === 'zh' ? english + '\n\n' + chinese : english;
    }
  }

  /* Compact first-screen selector. Research files are published on R2 even
     when the page's configurable base points to a local mirror. */
  var RESEARCH_BYTES = {
    2000: [521681753, 755279343, 1682321676],
    2010: [581734521, 819178693, 1821253335],
    2020: [646818488, 892281215, 2018936790],
    2025: [1027982658, 1296226235, 2599136737]
  };
  function simpleText(key, fallback) { return tr('simple.download.' + key, null, fallback); }
  function simpleLink(path, label, bytes, absolute) {
    var url = absolute || joinUrl(BASE, path);
    return '<div class="file-row"><span><strong>' + G.escapeHtml(label) + '</strong> <span class="file-meta">· ' + G.escapeHtml(G.fmtBytes(bytes)) + '</span></span>' +
      '<a class="btn btn-sm" href="' + G.escapeHtml(url) + '" data-dl-link="' + G.escapeHtml(absolute || path) + '" aria-label="' + G.escapeHtml(simpleText('download', 'Download') + ' ' + label) + '" download>' + G.escapeHtml(simpleText('download', 'Download')) + '</a></div>';
  }
  function renderSimpleGlobal() {
    var result = document.getElementById('simple-global-result');
    if (!result) return;
    var year = document.getElementById('simple-year').value;
    var level = document.getElementById('simple-level').value.toLowerCase();
    var n = Number(level.slice(-1));
    var path = 'global/' + year + '/gtamap_' + level + '_' + year + '.geoparquet';
    var html = '';
    BUILTIN_GLOBAL.filter(function (r) { return String(r.year) === year && r.level === level; }).forEach(function (r) {
      var suffix = r.continent ? ' · ' + r.continent.replace(/_/g, ' ') : '';
      html += simpleLink(r.parquetPath, 'GeoJSON · ' + simpleText('simplified', 'Simplified') + suffix, r.bytes);
    });
    html += simpleLink(path, 'GeoParquet · ' + simpleText('research', 'Research resolution'), RESEARCH_BYTES[year][n], R2_BASE + path);
    result.innerHTML = html;
  }
  var simpleCountryLimit = 8;
  function renderSimpleCountries() {
    var input = document.getElementById('simple-country-search');
    var result = document.getElementById('simple-country-results');
    if (!input || !result) return;
    var q = input.value.trim().toLocaleLowerCase();
    var rows = state.all.filter(function (r) {
      return !q || [r.iso3, r.zh, r.en].some(function (v) { return String(v || '').toLocaleLowerCase().indexOf(q) !== -1; });
    });
    var more = document.getElementById('simple-country-more');
    if (more) more.hidden = rows.length <= simpleCountryLimit;
    if (!rows.length) { result.textContent = simpleText('noResults', 'No matching countries or territories.'); return; }
    result.innerHTML = rows.slice(0, simpleCountryLimit).map(function (r) {
      var name = currentLang() === 'zh' ? (r.zh || r.en) : (r.en || r.zh);
      var size = r.bytes ? G.fmtBytes(r.bytes) : simpleText('sizeUnknown', 'Size unavailable');
      if (state.source !== 'manifest' && r.bytes) size = simpleText('approx', 'Approx.') + ' ' + size;
      var path = r.zipPath || ('countries/' + r.iso3 + '.zip');
      var title = G.escapeHtml(name || r.iso3);
      if (/^[A-Z]{3}$/.test(r.iso3)) {
        title = '<a href="/countries/' + r.iso3.toLowerCase() + '/">' + title + ' · Details</a>';
      }
      return '<div class="file-row"><span><strong>' + title + '</strong> · ' + G.escapeHtml(r.iso3) + ' <span class="file-meta">· ZIP · ' + G.escapeHtml(size) + '</span></span><a class="btn btn-sm" href="' + G.escapeHtml(joinUrl(BASE, path)) + '" data-dl-link="' + G.escapeHtml(path) + '" aria-label="' + G.escapeHtml(simpleText('download', 'Download') + ' ' + (name || r.iso3) + ' ' + r.iso3 + ' ZIP') + '" download>' + G.escapeHtml(simpleText('download', 'Download')) + '</a></div>';
    }).join('');
  }
  function syncSimpleScope(initial) {
    var hash = window.location.hash.slice(1);
    var scopes = ['global', 'countries', 'events'];
    if (scopes.indexOf(hash) !== -1 || !hash) {
      var active = hash || 'global';
      scopes.forEach(function (id) {
        var panel = document.getElementById(id);
        if (panel) panel.hidden = id !== active;
        var link = document.querySelector('.scope-links a[href="#' + id + '"]');
        if (link) {
          if (id === active) link.setAttribute('aria-current', 'page');
          else link.removeAttribute('aria-current');
        }
      });
      if (initial && active === 'countries' && new URLSearchParams(window.location.search).get('iso3')) {
        var input = document.getElementById('simple-country-search');
        if (input) input.focus({ preventScroll: true });
      }
      return;
    }
    // Legacy technical anchors remain directly reachable inside the collapsed details.
    var details = document.getElementById('download-details');
    var target = document.getElementById(hash);
    if (details && target && details.contains(target)) {
      var wasClosed = !details.open;
      details.open = true;
      if (wasClosed) requestAnimationFrame(function () { target.scrollIntoView(); });
    }
  }
  function initSimpleDownload() {
    var year = document.getElementById('simple-year');
    var level = document.getElementById('simple-level');
    var search = document.getElementById('simple-country-search');
    var more = document.getElementById('simple-country-more');
    if (!year || !level || !search) return;
    var iso = new URLSearchParams(window.location.search).get('iso3');
    if (iso && /^[a-z]{3}$/i.test(iso)) search.value = iso.toUpperCase();
    year.addEventListener('change', renderSimpleGlobal);
    level.addEventListener('change', renderSimpleGlobal);
    search.addEventListener('input', function () { simpleCountryLimit = 8; renderSimpleCountries(); });
    if (more) more.addEventListener('click', function () {
      simpleCountryLimit += 20;
      renderSimpleCountries();
      if (more.hidden) search.focus({ preventScroll: true });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.scope-links a'), function (link) {
      link.addEventListener('click', function (event) {
        event.preventDefault();
        var hash = link.getAttribute('href');
        if (window.location.hash !== hash) window.history.pushState(null, '', hash);
        syncSimpleScope(false);
      });
    });
    window.addEventListener('hashchange', function () {
      syncSimpleScope(false);
      var id = window.location.hash.slice(1);
      if (['global', 'countries', 'events'].indexOf(id) !== -1) {
        requestAnimationFrame(function () { document.getElementById(id).scrollIntoView(); });
      }
    });
    document.addEventListener('gtamap:langchange', function () { renderSimpleGlobal(); renderSimpleCountries(); });
    renderSimpleGlobal();
    renderSimpleCountries();
    syncSimpleScope(true);
    if (iso && window.location.hash === '#countries') {
      window.addEventListener('load', function () {
        if (window.location.hash === '#countries') search.focus({ preventScroll: true });
      }, { once: true });
    }
  }

  /* ----------------------------------------------------------------------
     启动 / Boot
     ---------------------------------------------------------------------- */
  function boot() {
    els = {
      countryBody: document.getElementById('country-tbody'),
      countryEmpty: document.getElementById('country-empty'),
      countryMore: document.getElementById('country-more'),
      countryMoreBtn: document.getElementById('country-more-btn'),
      countriesCount: document.getElementById('countries-count'),
      contPills: document.getElementById('cont-pills'),
      search: document.getElementById('country-search'),
      sort: document.getElementById('country-sort'),
      hideBig: document.getElementById('hide-big'),
      globalBody: document.getElementById('global-tbody'),
      globalExtra: document.getElementById('global-extra'),
      eventsTop: document.getElementById('events-top'),
      eventsCount: document.getElementById('events-count'),
      eventsDatasets: document.getElementById('events-datasets'),
      sourceNotice: document.getElementById('source-notice')
    };

    initCitation();
    state.all = COUNTRIES.map(fromBuiltin);
    initSimpleDownload();

    if (els.search) {
      els.search.addEventListener('input', function () {
        state.q = els.search.value || '';
        state.limit = 60;
        renderCountries();
      });
      els.search.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { els.search.value = ''; state.q = ''; renderCountries(); }
      });
    }
    if (els.sort) {
      els.sort.addEventListener('change', function () {
        state.sort = els.sort.value;
        state.limit = 60;
        renderCountries();
      });
    }
    if (els.countryMoreBtn) {
      els.countryMoreBtn.addEventListener('click', function () {
        state.limit += 120;
        renderCountries();
      });
    }
    if (els.hideBig) {
      els.hideBig.addEventListener('change', function () {
        state.hideBig = !!els.hideBig.checked;
        state.limit = 60;
        renderCountries();
      });
    }

    initCountryTableInteractions();
    initQuickJump();
    rewriteStaticLinks(document);   /* 手写链接统一走 BASE（部署切 R2 只改一行） */
    initDownloadGuard();

    renderEvents();
    renderGlobal();
    localizeStaticEta();

    Promise.all([loadCountryData(), loadGlobalIndex(), loadZipContents()]).then(function () {
      renderContinentPills();
      renderCountries();
      renderSimpleCountries();
      renderGlobal();
      renderSourceNotices();
      G.initCopyButtons(document);
      if (window.GTAMAP_GUIDE && window.GTAMAP_GUIDE.onCountriesReady) {
        window.GTAMAP_GUIDE.onCountriesReady(state.all);
      }
    });
  }

  /* ----------------------------------------------------------------------
     国家表交互：预览按钮 / Row preview buttons
     点击行内「预览」→ 通知 download-guide.js 展示预览面板。
     ---------------------------------------------------------------------- */
  function initCountryTableInteractions() {
    var tbody = els.countryBody;
    if (!tbody) return;
    tbody.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-preview-iso]') : null;
      if (!btn) return;
      showPreview(btn.getAttribute('data-preview-iso'));
    });
  }

  function showPreview(iso3) {
    if (!iso3) return;
    state.activeIso = iso3;
    var row = null;
    for (var i = 0; i < state.all.length; i++) {
      if (state.all[i].iso3 === iso3) { row = state.all[i]; break; }
    }
    if (!row) return;
    renderCountries();
    if (window.GTAMAP_GUIDE && window.GTAMAP_GUIDE.showCountry) {
      window.GTAMAP_GUIDE.showCountry(row, { base: BASE, zipFileList: zipFileList,
        zipListExact: !!(ZIP_CONTENTS && ZIP_CONTENTS[row.iso3]), etaText: etaText });
    }
  }

  /* ----------------------------------------------------------------------
     快捷入口：点一下就把搜索框填好 / Quick-jump pills
     ---------------------------------------------------------------------- */
  function initQuickJump() {
    var box = document.querySelector('.quick-jump');
    if (!box || !els.search) return;
    box.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-jump-search]') : null;
      if (!btn) return;
      els.search.value = btn.getAttribute('data-jump-search');
      state.q = els.search.value;
      state.limit = 60;
      renderCountries();
      els.search.focus();
    });
  }

  /* ----------------------------------------------------------------------
     下载兜底：点击下载前先探测文件是否存在 / HEAD probe before download
     存在 → 正常下载；404 → 显示替代方案，不把用户丢进错误页。
     ---------------------------------------------------------------------- */
  function probe(url, timeoutMs) {
    return new Promise(function (resolve) {
      if (typeof fetch !== 'function') { resolve('unknown'); return; }
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; resolve('unknown'); } }, timeoutMs || 8000);
      fetch(url, { method: 'HEAD', cache: 'no-store' })
        .then(function (r) {
          if (done) return;
          done = true; clearTimeout(timer);
          resolve(r && r.ok ? 'ok' : (r && r.status === 404 ? 'missing' : 'unknown'));
        })
        .catch(function () {
          if (done) return;
          done = true; clearTimeout(timer);
          resolve('unknown');   // 跨域 / 网络异常：不阻断下载，交给浏览器
        });
    });
  }

  /* ----------------------------------------------------------------------
     静态链接统一走基址 / route hand-written <a href="data/..."> through BASE
     HTML 里保留 href="data/..." 作为「无 JS」回退；有 JS 时改写为 BASE+相对路径，
     于是部署到 R2 只需改 <body data-download-base> 一行，不必再全文替换 href。
     ---------------------------------------------------------------------- */
  function rewriteStaticLinks(scope) {
    var links = (scope || document).querySelectorAll('a[data-dl-path]');
    Array.prototype.forEach.call(links, function (a) {
      var p = a.getAttribute('data-dl-path');
      if (!p) return;
      a.setAttribute('href', joinUrl(BASE, p));
      /* 一并纳入「下载兜底」：点击时先探测，404 时给替代方案而不是丢进错误页 */
      a.setAttribute('data-dl-link', p);
    });
  }

  function initDownloadGuard() {
    document.addEventListener('click', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a[data-dl-link]') : null;
      if (!a) return;
      var url = a.getAttribute('href');
      if (!url) return;
      // 已确认过 / 之前探测不可用 → 直接走浏览器
      if (a.getAttribute('data-probe') === 'ok' || a.getAttribute('data-probe') === 'skip') return;
      e.preventDefault();
      var label = a.textContent;
      a.textContent = tr('download.guide.check.checking', null, 'Checking…');
      a.setAttribute('aria-busy', 'true');
      probe(url, 8000).then(function (st) {
        a.textContent = label;
        a.removeAttribute('aria-busy');
        if (st === 'missing') {
          a.setAttribute('data-probe', 'skip');
          showDownloadTrouble(a.getAttribute('data-dl-link'), url);
          return;
        }
        a.setAttribute('data-probe', 'ok');
        /* 重新派发点击而不是 location.assign：这样 <a download> 的
           「下载」语义与 target 行为原样保留（跨域 R2 时尤其重要）。 */
        a.click();
      });
    });
  }

  function showDownloadTrouble(path, url) {
    var box = document.getElementById('dl-trouble-live');
    if (!box) return;
    var isZip = /\.zip$/i.test(path || '');
    var isBig = /countries\//.test(path || '');
    box.hidden = false;
    var smallUrl = joinUrl(BASE, 'events_summary.csv');
    var manifestUrl = joinUrl(BASE, 'country_manifest.csv');
    box.innerHTML = '<div class="notice notice-warn"><span class="notice-icon" aria-hidden="true">!</span><div>' +
      '<p><strong>' + tr('download.trouble.titleMissing', { path: G.escapeHtml(path || url) }, 'This file is not available: <code>' + G.escapeHtml(path || url) + '</code>') + '</strong></p>' +
      '<p>' + tr('download.trouble.intro', null, 'The site returned HTTP 404. Possible causes and alternatives:') + '</p>' +
      '<ul class="check-list">' +
      '<li><strong>' + tr('download.trouble.accessTitle', null, 'Check how you opened the page') + '</strong>: ' +
        tr('download.trouble.accessBody', null, 'Opening the page with file:// blocks local file requests. Use an HTTP server or the live site.') + '</li>' +
      '<li><strong>' + tr('download.trouble.smallTitle', null, 'Test a small file first') + '</strong>: ' +
        '<a href="' + G.escapeHtml(smallUrl) + '" data-dl-path="events_summary.csv" data-dl-link="events_summary.csv" download>events_summary.csv</a>' +
        tr('download.trouble.smallBody', null, ' (1.7 KB). If it downloads, the network works and the issue is specific to the missing file.') + '</li>' +
      (isBig ? '<li>' + tr('download.trouble.manifest', null, 'Check the ISO3 code in country_manifest.csv.') +
        ' <a href="' + G.escapeHtml(manifestUrl) + '" data-dl-path="country_manifest.csv" data-dl-link="country_manifest.csv" download>country_manifest.csv</a></li>' : '') +
      (isZip ? '<li>' + tr('download.trouble.resume', null, 'For large files, use a resumable downloader such as curl or aria2; see command-line instructions.') + '</li>' : '') +
      '<li>' + tr('download.trouble.release', null, 'This file may not yet be part of the published release. See the release status table for alternatives.') + '</li>' +
      '<li>' + tr('download.trouble.feedback', null, 'Still stuck? Visit the feedback page and include the full direct link below.') + '</li>' +
      '</ul>' +
      '<p class="small muted" style="margin:0">' + G.escapeHtml(tr('download.trouble.directUrl', null, 'Direct URL:')) + ' <code>' + G.escapeHtml(url) + '</code><br>' +
      G.escapeHtml(tr('download.trouble.base', null, 'Current download base:')) + ' <code>' + G.escapeHtml(BASE) + '</code><br>' +
      tr('download.trouble.baseHint', null, 'If R2 was enabled recently, confirm that this file has been uploaded under that base URL.') + '</p>' +
      '<p style="margin:0.6rem 0 0"><button type="button" class="btn btn-sm" id="dl-retry">' +
        G.escapeHtml(tr('download.trouble.retry', null, 'Retry this file')) + '</button></p>' +
      '</div></div>';
    var retry = document.getElementById('dl-retry');
    if (retry) {
      retry.addEventListener('click', function () {
        var a = document.querySelector('a[data-dl-link="' + String(path || '').replace(/"/g, '\\"') + '"]');
        if (a) { a.removeAttribute('data-probe'); a.click(); }
        else { window.location.assign(url); }
      });
    }
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  /* ----------------------------------------------------------------------
     对外接口 / Public API（供 assets/js/download-guide.js 调用）
     ---------------------------------------------------------------------- */
  window.GTAMAP_DL = {
    /** 统一下载基址，便于其他脚本拼接下载地址 */
    base: BASE,
    /** 页面读取（清单/索引）用的基址，通常与 BASE 相同 */
    metaBase: META,
    /** 基址相对路径 → 完整下载地址 */
    fileUrl: function (path) { return joinUrl(BASE, path); },
    /** 手动触发静态链接改址（动态插入的链接可再调一次） */
    rewriteLinks: rewriteStaticLinks,
    /** 按 ISO3 高亮表格行并打开预览面板 */
    showCountry: showPreview,
    /** 关闭预览时清除行高亮 */
    clearActive: function () {
      state.activeIso = '';
      renderCountries();
    },
    /** 当前的归一化国家清单（download-guide 用它填国家选择器） */
    rows: function () { return state.all; },
    joinUrl: joinUrl,
    etaText: etaText,
    zipFileList: zipFileList
  };

  /* 语言切换后重绘动态内容（表格行、洲筛选条、事件表、全球文件表）
     注：i18n.js 未加载时不会有该事件，此处零成本。 */
  try {
    document.addEventListener('gtamap:langchange', function () {
      try { renderContinentPills(); } catch (e) { /* 忽略 */ }
      try { renderCountries(); } catch (e) { /* 忽略 */ }
      try { renderGlobal(); } catch (e) { /* 忽略 */ }
      try { renderEvents(); } catch (e) { /* 忽略 */ }
      try { renderSourceNotices(); } catch (e) { /* 忽略 */ }
      try { localizeStaticEta(); } catch (e) { /* 忽略 */ }
    });
  } catch (e) { /* 忽略 */ }
})();
