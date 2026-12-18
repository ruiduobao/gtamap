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

  /* Page-local copy for download.html (shared i18n files are frozen; keys here override on this page only) */
  var PAGE_I18N = {
    "simple.download.adm1ErrataLink": {
      "en": "PRI erratum",
      "zh": "PRI 勘误",
      "ja": "PRI 正誤表",
      "fr": "Erratum PRI",
      "ko": "PRI 정오표",
      "pt": "Errata PRI",
      "de": "PRI-Erratum",
      "hi": "PRI शुद्धिपत्र",
      "es": "Errata PRI"
    },
    "download.global.adm1CountsNote": {
      "en": "Original v1.1 ADM1 row counts (linked files, SHA-256 unchanged): 2000 <strong>3,486</strong>, 2010 <strong>3,486</strong>, 2020 <strong>3,476</strong>, 2025 <strong>3,492</strong>. PRI-corrected research counts are 3,471 / 3,471 / 3,462 / 3,478; see the <a href=\"#global-adm1-errata\">PRI erratum</a>.",
      "zh": "原始 v1.1 ADM1 行数（以下链接文件，SHA-256 不变）：2000 <strong>3,486</strong>、2010 <strong>3,486</strong>、2020 <strong>3,476</strong>、2025 <strong>3,492</strong>。PRI 修正后的研究计数为 3,471 / 3,471 / 3,462 / 3,478；见 <a href=\"#global-adm1-errata\">PRI 勘误</a>。",
      "ja": "元の v1.1 ADM1 行数（リンク先ファイル、SHA-256 不変）：2000 <strong>3,486</strong>、2010 <strong>3,486</strong>、2020 <strong>3,476</strong>、2025 <strong>3,492</strong>。PRI 修正後の研究カウントは 3,471 / 3,471 / 3,462 / 3,478。<a href=\"#global-adm1-errata\">PRI 正誤表</a>を参照。",
      "fr": "Nombres de lignes ADM1 v1.1 d'origine (fichiers liés, SHA-256 inchangé) : 2000 <strong>3,486</strong>, 2010 <strong>3,486</strong>, 2020 <strong>3,476</strong>, 2025 <strong>3,492</strong>. Les comptes de recherche corrigés PRI sont 3,471 / 3,471 / 3,462 / 3,478 ; voir l'<a href=\"#global-adm1-errata\">erratum PRI</a>.",
      "ko": "원본 v1.1 ADM1 행 수(연결 파일, SHA-256 불변): 2000 <strong>3,486</strong>, 2010 <strong>3,486</strong>, 2020 <strong>3,476</strong>, 2025 <strong>3,492</strong>. PRI 수정 연구 개수는 3,471 / 3,471 / 3,462 / 3,478입니다. <a href=\"#global-adm1-errata\">PRI 정오표</a>를 참조하세요.",
      "pt": "Contagens de linhas ADM1 v1.1 originais (arquivos vinculados, SHA-256 inalterado): 2000 <strong>3,486</strong>, 2010 <strong>3,486</strong>, 2020 <strong>3,476</strong>, 2025 <strong>3,492</strong>. As contagens de pesquisa corrigidas PRI são 3,471 / 3,471 / 3,462 / 3,478; veja a <a href=\"#global-adm1-errata\">errata PRI</a>.",
      "de": "Ursprüngliche v1.1-ADM1-Zeilenzahlen (verlinkte Dateien, SHA-256 unverändert): 2000 <strong>3,486</strong>, 2010 <strong>3,486</strong>, 2020 <strong>3,476</strong>, 2025 <strong>3,492</strong>. PRI-korrigierte Forschungswerte sind 3,471 / 3,471 / 3,462 / 3,478; siehe <a href=\"#global-adm1-errata\">PRI-Erratum</a>.",
      "hi": "मूल v1.1 ADM1 पंक्ति संख्या (लिंक की गई फ़ाइलें, SHA-256 अपरिवर्तित): 2000 <strong>3,486</strong>, 2010 <strong>3,486</strong>, 2020 <strong>3,476</strong>, 2025 <strong>3,492</strong>। PRI-संशोधित शोध संख्याएँ 3,471 / 3,471 / 3,462 / 3,478 हैं; <a href=\"#global-adm1-errata\">PRI शुद्धिपत्र</a> देखें।",
      "es": "Recuentos de filas ADM1 v1.1 originales (archivos enlazados, SHA-256 sin cambios): 2000 <strong>3,486</strong>, 2010 <strong>3,486</strong>, 2020 <strong>3,476</strong>, 2025 <strong>3,492</strong>. Los recuentos de investigación corregidos PRI son 3,471 / 3,471 / 3,462 / 3,478; véase la <a href=\"#global-adm1-errata\">errata PRI</a>."
    },
    "download.global.anchorNote": {
      "en": "Anchor year = target snapshot year; individual geometries may come from nearby years. Research GeoParquet records the actual vintage_year / geom_year per feature.",
      "zh": "锚点年 = 目标快照年；单个要素的几何可能来自邻近年份。研究级 GeoParquet 用 vintage_year / geom_year 记录每个要素的真实几何年份。",
      "ja": "アンカー年 = 目標スナップショット年。個別ジオメトリは近接年から来る場合があります。研究用 GeoParquet は各フィーチャの実際の vintage_year / geom_year を記録します。",
      "fr": "Année d'ancrage = année cible de l'instantané ; certaines géométries peuvent provenir d'années voisines. Le GeoParquet de recherche enregistre les champs réels vintage_year / geom_year par entité.",
      "ko": "기준 연도 = 목표 스냅샷 연도이며 개별 지오메트리는 인접 연도에서 올 수 있습니다. 연구용 GeoParquet은 각 피처의 실제 vintage_year / geom_year를 기록합니다.",
      "pt": "Ano-âncora = ano-alvo do instantâneo; geometrias individuais podem vir de anos próximos. O GeoParquet de pesquisa registra os campos reais vintage_year / geom_year por feição.",
      "de": "Ankerjahr = Ziel-Schnappschussjahr; einzelne Geometrien können aus benachbarten Jahren stammen. Forschungs-GeoParquet speichert die tatsächlichen vintage_year-/geom_year-Felder je Feature.",
      "hi": "एंकर वर्ष = लक्ष्य स्नैपशॉट वर्ष; व्यक्तिगत ज्यामिति आसपास के वर्षों से हो सकती है। शोध GeoParquet प्रत्येक फ़ीचर के वास्तविक vintage_year / geom_year दर्ज करता है।",
      "es": "Año ancla = año objetivo de la instantánea; las geometrías individuales pueden provenir de años cercanos. El GeoParquet de investigación registra los campos reales vintage_year / geom_year por entidad."
    },
    "download.trouble.rangeNote": {
      "en": "Transfer behavior measured on 2026-12-18 with 6 package objects (JPN, BRA, CHN, USA, NOR, EST) and 31 header/small-range requests; no complete package was downloaded. HEAD returned 200. Middle/tail byte ranges returned 206 and adjacent ranges could be spliced; the first 0–255 byte request returned 200 on JPN, BRA, CHN, USA and NOR with a cold cache (EST returned 206). Other narrow-range probes on 10 level objects returned 206. Range support depends on the CDN cache key and client; use a browser download manager or a retry-capable client and do not assume every interrupted transfer can resume.",
      "zh": "2026-12-18 对 6 个包对象（JPN、BRA、CHN、USA、NOR、EST）做了 31 次头部/小范围请求的实测，未完整下载任何包。HEAD 返回 200；中间与尾段字节范围返回 206，相邻范围可拼接；冷缓存下 JPN、BRA、CHN、USA、NOR 的首段 0–255 请求返回 200（EST 返回 206）；另对 10 个层级对象的窄范围探测返回 206。因此范围支持取决于 CDN 缓存键与客户端；请使用浏览器下载管理器或可重试客户端，不要假定每次中断都可续传。",
      "ja": "Transfer behavior measured on 2026-12-18 with 6 package objects (JPN, BRA, CHN, USA, NOR, EST) and 31 header/small-range requests; no complete package was downloaded. HEAD returned 200. Middle/tail byte ranges returned 206 and adjacent ranges could be spliced; the first 0–255 byte request returned 200 on JPN, BRA, CHN, USA and NOR with a cold cache (EST returned 206). Other narrow-range probes on 10 level objects returned 206. Range support depends on the CDN cache key and client; use a browser download manager or a retry-capable client and do not assume every interrupted transfer can resume.",
      "fr": "Transfer behavior measured on 2026-12-18 with 6 package objects (JPN, BRA, CHN, USA, NOR, EST) and 31 header/small-range requests; no complete package was downloaded. HEAD returned 200. Middle/tail byte ranges returned 206 and adjacent ranges could be spliced; the first 0–255 byte request returned 200 on JPN, BRA, CHN, USA and NOR with a cold cache (EST returned 206). Other narrow-range probes on 10 level objects returned 206. Range support depends on the CDN cache key and client; use a browser download manager or a retry-capable client and do not assume every interrupted transfer can resume.",
      "ko": "Transfer behavior measured on 2026-12-18 with 6 package objects (JPN, BRA, CHN, USA, NOR, EST) and 31 header/small-range requests; no complete package was downloaded. HEAD returned 200. Middle/tail byte ranges returned 206 and adjacent ranges could be spliced; the first 0–255 byte request returned 200 on JPN, BRA, CHN, USA and NOR with a cold cache (EST returned 206). Other narrow-range probes on 10 level objects returned 206. Range support depends on the CDN cache key and client; use a browser download manager or a retry-capable client and do not assume every interrupted transfer can resume.",
      "pt": "Transfer behavior measured on 2026-12-18 with 6 package objects (JPN, BRA, CHN, USA, NOR, EST) and 31 header/small-range requests; no complete package was downloaded. HEAD returned 200. Middle/tail byte ranges returned 206 and adjacent ranges could be spliced; the first 0–255 byte request returned 200 on JPN, BRA, CHN, USA and NOR with a cold cache (EST returned 206). Other narrow-range probes on 10 level objects returned 206. Range support depends on the CDN cache key and client; use a browser download manager or a retry-capable client and do not assume every interrupted transfer can resume.",
      "de": "Transfer behavior measured on 2026-12-18 with 6 package objects (JPN, BRA, CHN, USA, NOR, EST) and 31 header/small-range requests; no complete package was downloaded. HEAD returned 200. Middle/tail byte ranges returned 206 and adjacent ranges could be spliced; the first 0–255 byte request returned 200 on JPN, BRA, CHN, USA and NOR with a cold cache (EST returned 206). Other narrow-range probes on 10 level objects returned 206. Range support depends on the CDN cache key and client; use a browser download manager or a retry-capable client and do not assume every interrupted transfer can resume.",
      "hi": "Transfer behavior measured on 2026-12-18 with 6 package objects (JPN, BRA, CHN, USA, NOR, EST) and 31 header/small-range requests; no complete package was downloaded. HEAD returned 200. Middle/tail byte ranges returned 206 and adjacent ranges could be spliced; the first 0–255 byte request returned 200 on JPN, BRA, CHN, USA and NOR with a cold cache (EST returned 206). Other narrow-range probes on 10 level objects returned 206. Range support depends on the CDN cache key and client; use a browser download manager or a retry-capable client and do not assume every interrupted transfer can resume.",
      "es": "Transfer behavior measured on 2026-12-18 with 6 package objects (JPN, BRA, CHN, USA, NOR, EST) and 31 header/small-range requests; no complete package was downloaded. HEAD returned 200. Middle/tail byte ranges returned 206 and adjacent ranges could be spliced; the first 0–255 byte request returned 200 on JPN, BRA, CHN, USA and NOR with a cold cache (EST returned 206). Other narrow-range probes on 10 level objects returned 206. Range support depends on the CDN cache key and client; use a browser download manager or a retry-capable client and do not assume every interrupted transfer can resume."
    },
    "download.adm1Compare.caption": {
      "en": "Global ADM1 source vs research revision (EPSG:4326 GeoParquet; old v1.1 R2 links preserved unchanged)",
      "zh": "全球 ADM1 源文件与研究修订对照（EPSG:4326 GeoParquet；旧 v1.1 R2 链接原样保留）",
      "ja": "グローバル ADM1 元ファイルと研究改訂の対照（EPSG:4326 GeoParquet；旧 v1.1 R2 リンクは不変）",
      "fr": "ADM1 mondial : source vs révision de recherche (GeoParquet EPSG:4326 ; anciens liens R2 v1.1 inchangés)",
      "ko": "글로벌 ADM1 원본 vs 연구 수정 대조(EPSG:4326 GeoParquet; 기존 v1.1 R2 링크 유지)",
      "pt": "ADM1 global: fonte vs revisão de pesquisa (GeoParquet EPSG:4326; links R2 v1.1 antigos preservados)",
      "de": "Globales ADM1: Quelle vs Forschungsrevision (EPSG:4326 GeoParquet; alte v1.1-R2-Links unverändert)",
      "hi": "वैश्विक ADM1 स्रोत बनाम शोध संशोधन (EPSG:4326 GeoParquet; पुराने v1.1 R2 लिंक अपरिवर्तित)",
      "es": "ADM1 global: fuente vs revisión de investigación (GeoParquet EPSG:4326; enlaces R2 v1.1 antiguos sin cambios)"
    },
    "download.adm1Compare.year": {
      "en": "Anchor year",
      "zh": "锚点年",
      "ja": "アンカー年",
      "fr": "Année d’ancrage",
      "ko": "기준 연도",
      "pt": "Ano-âncora",
      "de": "Ankerjahr",
      "hi": "एंकर वर्ष",
      "es": "Año ancla"
    },
    "download.adm1Compare.original": {
      "en": "Original v1.1 source (frozen R2)",
      "zh": "原始 v1.1 源文件（冻结 R2）",
      "ja": "元の v1.1 ソース（固定 R2）",
      "fr": "Source v1.1 d’origine (R2 figé)",
      "ko": "원본 v1.1 소스(고정 R2)",
      "pt": "Fonte v1.1 original (R2 congelado)",
      "de": "Original v1.1-Quelle (eingefrorenes R2)",
      "hi": "मूल v1.1 स्रोत (स्थिर R2)",
      "es": "Fuente v1.1 original (R2 congelado)"
    },
    "download.adm1Compare.revision": {
      "en": "Research revision (GitHub Release, 2026-12-18)",
      "zh": "研究修订（GitHub Release，2026-12-18）",
      "ja": "研究改訂（GitHub Release、2026-12-18）",
      "fr": "Révision de recherche (GitHub Release, 2026-12-18)",
      "ko": "연구 수정(GitHub Release, 2026-12-18)",
      "pt": "Revisão de pesquisa (GitHub Release, 2026-12-18)",
      "de": "Forschungsrevision (GitHub Release, 2026-12-18)",
      "hi": "शोध संशोधन (GitHub Release, 2026-12-18)",
      "es": "Revisión de investigación (GitHub Release, 2026-12-18)"
    },
    "download.adm1Compare.note": {
      "en": "Research revision files are public GitHub Release attachments with filename <code>Content-Disposition: attachment</code> headers (release <a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-adm1-erratum\">v1.1-adm1-erratum</a>, published 2026-12-18; verified anonymously with a 302→206 range request). Old v1.1 R2 objects remain unchanged. Verify sizes and SHA-256 against the <a href=\"/open-data/v1.1-adm1-erratum-release-manifest.json\" download>release manifest</a> and <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-adm1-erratum/SHA256SUMS\" download>SHA256SUMS</a>. Web map display counts 3,471 / 3,471 / 3,461 / 3,477 remove all 15 PRI rows and are not interchangeable with the research GeoParquet counts above.",
      "zh": "研究修订文件为公开发布的 GitHub Release 资产，带文件名 <code>Content-Disposition: attachment</code> 响应头（发布 <a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-adm1-erratum\">v1.1-adm1-erratum</a>，2026-12-18 发布；匿名 302→206 范围请求已核验）。旧 v1.1 R2 对象保持不变。请用<a href=\"/open-data/v1.1-adm1-erratum-release-manifest.json\" download>发布清单</a>与 <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-adm1-erratum/SHA256SUMS\" download>SHA256SUMS</a> 核对大小与 SHA-256。网页地图显示计数 3,471 / 3,471 / 3,461 / 3,477 去除了全部 15 条 PRI 行，不可与上述研究 GeoParquet 计数混用。",
      "ja": "Research revision files are public GitHub Release attachments with filename <code>Content-Disposition: attachment</code> headers (release <a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-adm1-erratum\">v1.1-adm1-erratum</a>, published 2026-12-18; verified anonymously with a 302→206 range request). Old v1.1 R2 objects remain unchanged. Verify sizes and SHA-256 against the <a href=\"/open-data/v1.1-adm1-erratum-release-manifest.json\" download>release manifest</a> and <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-adm1-erratum/SHA256SUMS\" download>SHA256SUMS</a>. Web map display counts 3,471 / 3,471 / 3,461 / 3,477 remove all 15 PRI rows and are not interchangeable with the research GeoParquet counts above.",
      "fr": "Research revision files are public GitHub Release attachments with filename <code>Content-Disposition: attachment</code> headers (release <a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-adm1-erratum\">v1.1-adm1-erratum</a>, published 2026-12-18; verified anonymously with a 302→206 range request). Old v1.1 R2 objects remain unchanged. Verify sizes and SHA-256 against the <a href=\"/open-data/v1.1-adm1-erratum-release-manifest.json\" download>release manifest</a> and <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-adm1-erratum/SHA256SUMS\" download>SHA256SUMS</a>. Web map display counts 3,471 / 3,471 / 3,461 / 3,477 remove all 15 PRI rows and are not interchangeable with the research GeoParquet counts above.",
      "ko": "Research revision files are public GitHub Release attachments with filename <code>Content-Disposition: attachment</code> headers (release <a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-adm1-erratum\">v1.1-adm1-erratum</a>, published 2026-12-18; verified anonymously with a 302→206 range request). Old v1.1 R2 objects remain unchanged. Verify sizes and SHA-256 against the <a href=\"/open-data/v1.1-adm1-erratum-release-manifest.json\" download>release manifest</a> and <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-adm1-erratum/SHA256SUMS\" download>SHA256SUMS</a>. Web map display counts 3,471 / 3,471 / 3,461 / 3,477 remove all 15 PRI rows and are not interchangeable with the research GeoParquet counts above.",
      "pt": "Research revision files are public GitHub Release attachments with filename <code>Content-Disposition: attachment</code> headers (release <a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-adm1-erratum\">v1.1-adm1-erratum</a>, published 2026-12-18; verified anonymously with a 302→206 range request). Old v1.1 R2 objects remain unchanged. Verify sizes and SHA-256 against the <a href=\"/open-data/v1.1-adm1-erratum-release-manifest.json\" download>release manifest</a> and <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-adm1-erratum/SHA256SUMS\" download>SHA256SUMS</a>. Web map display counts 3,471 / 3,471 / 3,461 / 3,477 remove all 15 PRI rows and are not interchangeable with the research GeoParquet counts above.",
      "de": "Research revision files are public GitHub Release attachments with filename <code>Content-Disposition: attachment</code> headers (release <a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-adm1-erratum\">v1.1-adm1-erratum</a>, published 2026-12-18; verified anonymously with a 302→206 range request). Old v1.1 R2 objects remain unchanged. Verify sizes and SHA-256 against the <a href=\"/open-data/v1.1-adm1-erratum-release-manifest.json\" download>release manifest</a> and <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-adm1-erratum/SHA256SUMS\" download>SHA256SUMS</a>. Web map display counts 3,471 / 3,471 / 3,461 / 3,477 remove all 15 PRI rows and are not interchangeable with the research GeoParquet counts above.",
      "hi": "Research revision files are public GitHub Release attachments with filename <code>Content-Disposition: attachment</code> headers (release <a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-adm1-erratum\">v1.1-adm1-erratum</a>, published 2026-12-18; verified anonymously with a 302→206 range request). Old v1.1 R2 objects remain unchanged. Verify sizes and SHA-256 against the <a href=\"/open-data/v1.1-adm1-erratum-release-manifest.json\" download>release manifest</a> and <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-adm1-erratum/SHA256SUMS\" download>SHA256SUMS</a>. Web map display counts 3,471 / 3,471 / 3,461 / 3,477 remove all 15 PRI rows and are not interchangeable with the research GeoParquet counts above.",
      "es": "Research revision files are public GitHub Release attachments with filename <code>Content-Disposition: attachment</code> headers (release <a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-adm1-erratum\">v1.1-adm1-erratum</a>, published 2026-12-18; verified anonymously with a 302→206 range request). Old v1.1 R2 objects remain unchanged. Verify sizes and SHA-256 against the <a href=\"/open-data/v1.1-adm1-erratum-release-manifest.json\" download>release manifest</a> and <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-adm1-erratum/SHA256SUMS\" download>SHA256SUMS</a>. Web map display counts 3,471 / 3,471 / 3,461 / 3,477 remove all 15 PRI rows and are not interchangeable with the research GeoParquet counts above."
    },
    "download.adm1Overview": {
      "en": "<strong>Lightweight 2025 ADM1 overview:</strong> <a href=\"/open-data/v1.1-global-adm1-2025-overview.geojson\" download=\"v1.1-global-adm1-2025-overview.geojson\">v1.1-global-adm1-2025-overview.geojson</a> — 16.98 MB · 3,477 units · EPSG:4326 · simplified cartographic preview (minimum area, holes and detail generalized; not for measurement). Compare with the original 162.86 MB web GeoJSON (3,492 rows) and research GeoParquet (3,478 rows).",
      "zh": "<strong>2025 ADM1 轻量概览：</strong><a href=\"/open-data/v1.1-global-adm1-2025-overview.geojson\" download=\"v1.1-global-adm1-2025-overview.geojson\">v1.1-global-adm1-2025-overview.geojson</a> — 16.98 MB · 3,477 个单元 · EPSG:4326 · 简化制图预览（最小面积、洞与细节已概化；不用于量算）。可与原始 162.86 MB 网页 GeoJSON（3,492 行）及研究 GeoParquet（3,478 行）对照。",
      "ja": "<strong>Lightweight 2025 ADM1 overview:</strong> <a href=\"/open-data/v1.1-global-adm1-2025-overview.geojson\" download=\"v1.1-global-adm1-2025-overview.geojson\">v1.1-global-adm1-2025-overview.geojson</a> — 16.98 MB · 3,477 units · EPSG:4326 · simplified cartographic preview (minimum area, holes and detail generalized; not for measurement). Compare with the original 162.86 MB web GeoJSON (3,492 rows) and research GeoParquet (3,478 rows).",
      "fr": "<strong>Lightweight 2025 ADM1 overview:</strong> <a href=\"/open-data/v1.1-global-adm1-2025-overview.geojson\" download=\"v1.1-global-adm1-2025-overview.geojson\">v1.1-global-adm1-2025-overview.geojson</a> — 16.98 MB · 3,477 units · EPSG:4326 · simplified cartographic preview (minimum area, holes and detail generalized; not for measurement). Compare with the original 162.86 MB web GeoJSON (3,492 rows) and research GeoParquet (3,478 rows).",
      "ko": "<strong>Lightweight 2025 ADM1 overview:</strong> <a href=\"/open-data/v1.1-global-adm1-2025-overview.geojson\" download=\"v1.1-global-adm1-2025-overview.geojson\">v1.1-global-adm1-2025-overview.geojson</a> — 16.98 MB · 3,477 units · EPSG:4326 · simplified cartographic preview (minimum area, holes and detail generalized; not for measurement). Compare with the original 162.86 MB web GeoJSON (3,492 rows) and research GeoParquet (3,478 rows).",
      "pt": "<strong>Lightweight 2025 ADM1 overview:</strong> <a href=\"/open-data/v1.1-global-adm1-2025-overview.geojson\" download=\"v1.1-global-adm1-2025-overview.geojson\">v1.1-global-adm1-2025-overview.geojson</a> — 16.98 MB · 3,477 units · EPSG:4326 · simplified cartographic preview (minimum area, holes and detail generalized; not for measurement). Compare with the original 162.86 MB web GeoJSON (3,492 rows) and research GeoParquet (3,478 rows).",
      "de": "<strong>Lightweight 2025 ADM1 overview:</strong> <a href=\"/open-data/v1.1-global-adm1-2025-overview.geojson\" download=\"v1.1-global-adm1-2025-overview.geojson\">v1.1-global-adm1-2025-overview.geojson</a> — 16.98 MB · 3,477 units · EPSG:4326 · simplified cartographic preview (minimum area, holes and detail generalized; not for measurement). Compare with the original 162.86 MB web GeoJSON (3,492 rows) and research GeoParquet (3,478 rows).",
      "hi": "<strong>Lightweight 2025 ADM1 overview:</strong> <a href=\"/open-data/v1.1-global-adm1-2025-overview.geojson\" download=\"v1.1-global-adm1-2025-overview.geojson\">v1.1-global-adm1-2025-overview.geojson</a> — 16.98 MB · 3,477 units · EPSG:4326 · simplified cartographic preview (minimum area, holes and detail generalized; not for measurement). Compare with the original 162.86 MB web GeoJSON (3,492 rows) and research GeoParquet (3,478 rows).",
      "es": "<strong>Lightweight 2025 ADM1 overview:</strong> <a href=\"/open-data/v1.1-global-adm1-2025-overview.geojson\" download=\"v1.1-global-adm1-2025-overview.geojson\">v1.1-global-adm1-2025-overview.geojson</a> — 16.98 MB · 3,477 units · EPSG:4326 · simplified cartographic preview (minimum area, holes and detail generalized; not for measurement). Compare with the original 162.86 MB web GeoJSON (3,492 rows) and research GeoParquet (3,478 rows)."
    },
    "simple.download.overviewLabel": {
      "en": "GeoJSON · Lightweight overview (cartographic)",
      "zh": "GeoJSON · 轻量概览（制图用）",
      "ja": "GeoJSON・軽量概覧（地図用）",
      "fr": "GeoJSON · Aperçu léger (cartographique)",
      "ko": "GeoJSON · 경량 개요(지도용)",
      "pt": "GeoJSON · Visão geral leve (cartográfico)",
      "de": "GeoJSON · Leichtgewicht-Übersicht (kartografisch)",
      "hi": "GeoJSON · हल्का अवलोकन (कार्टोग्राफिक)",
      "es": "GeoJSON · Vista general ligera (cartográfica)"
    },
    "simple.download.overviewMeta": {
      "en": "16.98 MB · 3,477 units · EPSG:4326",
      "zh": "16.98 MB · 3,477 个单元 · EPSG:4326",
      "ja": "16.98 MB · 3,477 ユニット · EPSG:4326",
      "fr": "16,98 Mo · 3 477 unités · EPSG:4326",
      "ko": "16.98 MB · 3,477개 단위 · EPSG:4326",
      "pt": "16,98 MB · 3.477 unidades · EPSG:4326",
      "de": "16,98 MB · 3.477 Einheiten · EPSG:4326",
      "hi": "16.98 MB · 3,477 इकाइयाँ · EPSG:4326",
      "es": "16,98 MB · 3.477 unidades · EPSG:4326"
    },
    "download.trouble.largeInfo": {
      "en": "This file is too large to prepare inside the browser. Use the direct URL below with a browser download manager (right-click → Save Link As…), IDM, aria2 or curl -L -O; or choose the smaller Web GeoJSON / per-level files.",
      "zh": "该文件过大，无法在浏览器内预处理。请用下方直链配合浏览器下载管理器（右键 → 链接另存为…）、IDM、aria2 或 curl -L -O；或改用较小的 Web GeoJSON / 分层文件。",
      "ja": "このファイルは大きすぎるためブラウザ内で準備できません。下の直接 URL をブラウザのダウンロードマネージャー（右クリック → リンクを別名保存…）、IDM、aria2、curl -L -O で使用するか、より小さい Web GeoJSON / 階層別ファイルを選んでください。",
      "fr": "Ce fichier est trop volumineux pour être préparé dans le navigateur. Utilisez l’URL directe ci-dessous avec un gestionnaire de téléchargement (clic droit → Enregistrer le lien sous…), IDM, aria2 ou curl -L -O, ou choisissez les fichiers Web GeoJSON / par niveau plus petits.",
      "ko": "이 파일은 너무 커서 브라우저에서 준비할 수 없습니다. 아래 직접 URL을 브라우저 다운로드 관리자(우클릭 → 링크 다른 이름으로 저장…), IDM, aria2 또는 curl -L -O와 함께 사용하거나 더 작은 Web GeoJSON/레벨별 파일을 선택하세요.",
      "pt": "Este arquivo é grande demais para ser preparado no navegador. Use a URL direta abaixo com um gerenciador de downloads (clique direito → Salvar link como…), IDM, aria2 ou curl -L -O; ou escolha os arquivos Web GeoJSON / por nível menores.",
      "de": "Diese Datei ist zu groß, um sie im Browser vorzubereiten. Verwenden Sie die direkte URL unten mit einem Download-Manager (Rechtsklick → Link speichern unter…), IDM, aria2 oder curl -L -O; oder wählen Sie die kleineren Web-GeoJSON-/Ebenendateien.",
      "hi": "यह फ़ाइल ब्राउज़र में तैयार करने के लिए बहुत बड़ी है। नीचे दिए प्रत्यक्ष URL को ब्राउज़र डाउनलोड मैनेजर (दायाँ क्लिक → लिंक को इस रूप में सहेजें…), IDM, aria2 या curl -L -O के साथ उपयोग करें; या छोटी Web GeoJSON / स्तर-वार फ़ाइलें चुनें।",
      "es": "Este archivo es demasiado grande para prepararlo en el navegador. Use la URL directa de abajo con un gestor de descargas (clic derecho → Guardar enlace como…), IDM, aria2 o curl -L -O; o elija los archivos Web GeoJSON / por nivel más pequeños."
    },
    "download.trouble.largeFailed": {
      "en": "This file could not be prepared inside the browser. Copy the direct URL below into a browser download manager or retry.",
      "zh": "无法在浏览器内准备该文件。请复制下方直链到浏览器下载管理器，或重试。",
      "ja": "このファイルはブラウザ内で準備できませんでした。下の直接 URL をブラウザのダウンロードマネージャーにコピーするか、再試行してください。",
      "fr": "Ce fichier n’a pas pu être préparé dans le navigateur. Copiez l’URL directe ci-dessous dans un gestionnaire de téléchargement ou réessayez.",
      "ko": "브라우저에서 이 파일을 준비할 수 없었습니다. 아래 직접 URL을 복사해 다운로드 관리자에서 사용하거나 다시 시도하세요.",
      "pt": "Não foi possível preparar este arquivo no navegador. Copie a URL direta abaixo para um gerenciador de downloads ou tente novamente.",
      "de": "Diese Datei konnte im Browser nicht vorbereitet werden. Kopieren Sie die direkte URL unten in einen Download-Manager oder versuchen Sie es erneut.",
      "hi": "यह फ़ाइल ब्राउज़र में तैयार नहीं हो सकी। नीचे दिए प्रत्यक्ष URL को कॉपी करके डाउनलोड मैनेजर में उपयोग करें या पुनः प्रयास करें।",
      "es": "No se pudo preparar este archivo en el navegador. Copie la URL directa de abajo en un gestor de descargas o inténtelo de nuevo."
    },
    "download.trouble.titleNetwork": {
      "en": "The download could not be started",
      "zh": "无法开始下载",
      "ja": "ダウンロードを開始できませんでした",
      "fr": "Le téléchargement n’a pas pu démarrer",
      "ko": "다운로드를 시작할 수 없습니다",
      "pt": "Não foi possível iniciar o download",
      "de": "Der Download konnte nicht gestartet werden",
      "hi": "डाउनलोड शुरू नहीं हो सका",
      "es": "No se pudo iniciar la descarga"
    },
    "download.trouble.networkIntro": {
      "en": "The browser could not fetch this file (network or cross-origin restriction). Check your connection and retry, or copy the direct URL below.",
      "zh": "浏览器无法获取该文件（网络或跨域限制）。请检查网络后重试，或复制下方直链。",
      "ja": "ブラウザがこのファイルを取得できませんでした（ネットワークまたはクロスオリジン制限）。接続を確認して再試行するか、下の直接 URL をコピーしてください。",
      "fr": "Le navigateur n’a pas pu récupérer ce fichier (réseau ou restriction cross-origin). Vérifiez votre connexion et réessayez, ou copiez l’URL directe ci-dessous.",
      "ko": "브라우저가 이 파일을 가져오지 못했습니다(네트워크 또는 교차 출처 제한). 연결을 확인하고 다시 시도하거나 아래 직접 URL을 복사하세요.",
      "pt": "O navegador não conseguiu buscar este arquivo (rede ou restrição cross-origin). Verifique sua conexão e tente novamente, ou copie a URL direta abaixo.",
      "de": "Der Browser konnte diese Datei nicht abrufen (Netzwerk- oder Cross-Origin-Beschränkung). Prüfen Sie Ihre Verbindung und versuchen Sie es erneut oder kopieren Sie die direkte URL unten.",
      "hi": "ब्राउज़र इस फ़ाइल को प्राप्त नहीं कर सका (नेटवर्क या क्रॉस-ऑरिजिन प्रतिबंध)। कनेक्शन जाँचें और पुनः प्रयास करें, या नीचे दिया प्रत्यक्ष URL कॉपी करें।",
      "es": "El navegador no pudo obtener este archivo (red o restricción de origen cruzado). Compruebe su conexión y vuelva a intentarlo, o copie la URL directa de abajo."
    },
    "download.trouble.copyLink": {
      "en": "Copy direct link",
      "zh": "复制直链",
      "ja": "直接リンクをコピー",
      "fr": "Copier le lien direct",
      "ko": "직접 링크 복사",
      "pt": "Copiar link direto",
      "de": "Direkten Link kopieren",
      "hi": "प्रत्यक्ष लिंक कॉपी करें",
      "es": "Copiar enlace directo"
    },
    "simple.download.snapshotNote": {
      "en": "Anchor years (2000/2010/2020/2025) are target snapshot years assembled from each country's closest official basemap; individual features may come from nearby years. Research GeoParquet records the actual vintage_year / geom_year for each feature.",
      "zh": "锚点年（2000/2010/2020/2025）是目标快照年，由各国最接近该年的官方底图拼合；单个要素的几何可能来自邻近年份。研究级 GeoParquet 用 vintage_year / geom_year 记录每个要素的真实几何年份。"
    },
    "simple.download.adm1ErrataGuide": {
      "en": "Global ADM1 (2000/2010/2020/2025): original v1.1 files contain 3,486 / 3,486 / 3,476 / 3,492 rows; 2000/2010 have no contemporaneous PRI source and 2020/2025 repeat 15 PRI rows from 2011–2025. Research-corrected GeoParquet (EPSG:4326) has 3,471 / 3,471 / 3,462 / 3,478 rows (kept PRI rows 0/0/1/1). Web map display deduplicates all 15 PRI rows and shows 3,471 / 3,471 / 3,461 / 3,477, so it is not interchangeable with the research GeoParquet counts. Do not double-count USA (u_222853f1568c) and PRI (u_90e016649460). Old v1.1 R2 downloads are preserved with unchanged SHA-256.",
      "zh": "全球 ADM1（2000/2010/2020/2025）：原始 v1.1 文件行数为 3,486 / 3,486 / 3,476 / 3,492；2000/2010 无同期 PRI 来源，2020/2025 重复收录 2011–2025 的 15 条 PRI 行。研究修正 GeoParquet（EPSG:4326）行数为 3,471 / 3,471 / 3,462 / 3,478（PRI 保留 0/0/1/1 行）。网页地图显示去除全部 15 条 PRI 行，为 3,471 / 3,471 / 3,461 / 3,477，不可与研究 GeoParquet 计数混用。全球统计中 USA（u_222853f1568c）与 PRI（u_90e016649460）勿双计。旧 v1.1 R2 下载保留，SHA-256 不变。",
      "ja": "グローバル ADM1（2000/2010/2020/2025）：元の v1.1 ファイルは 3,486 / 3,486 / 3,476 / 3,492 行。2000/2010 は同時期の PRI 出典がなく、2020/2025 は 2011–2025 の PRI 15 行を重複しています。研究修正 GeoParquet は 3,471 / 3,471 / 3,462 / 3,478 行（PRI 保持 0/0/1/1）。ウェブ地図表示は PRI 15 行すべてを除外し 3,471 / 3,471 / 3,461 / 3,477。混用しないでください。USA（u_222853f1568c）と PRI（u_90e016649460）を二重計上しないでください。旧 v1.1 R2 ダウンロードは SHA-256 不変で保持されています。",
      "fr": "ADM1 mondial (2000/2010/2020/2025) : les fichiers v1.1 d’origine contiennent 3,486 / 3,486 / 3,476 / 3,492 lignes ; 2000/2010 n’ont pas de source PRI contemporaine et 2020/2025 répètent 15 lignes PRI de 2011–2025. Le GeoParquet corrigé recherche (EPSG:4326) a 3,471 / 3,471 / 3,462 / 3,478 lignes (lignes PRI conservées 0/0/1/1). La carte web déduplique les 15 lignes PRI et affiche 3,471 / 3,471 / 3,461 / 3,477 ; ne pas mélanger. Ne comptez pas deux fois USA (u_222853f1568c) et PRI (u_90e016649460). Les téléchargements R2 v1.1 d’origine restent inchangés (SHA-256).",
      "ko": "글로벌 ADM1(2000/2010/2020/2025): 원본 v1.1 파일은 3,486 / 3,486 / 3,476 / 3,492행입니다. 2000/2010은 동시기 PRI 출처가 없고 2020/2025는 2011–2025 PRI 15행을 중복 포함합니다. 연구 수정 GeoParquet(EPSG:4326)은 3,471 / 3,471 / 3,462 / 3,478행(PRI 유지 0/0/1/1)입니다. 웹 지도 표시는 PRI 15행을 모두 제거해 3,471 / 3,471 / 3,461 / 3,477이며 혼용하면 안 됩니다. USA(u_222853f1568c)와 PRI(u_90e016649460)를 이중 집계하지 마세요. 기존 v1.1 R2 다운로드는 SHA-256 불변으로 보존됩니다.",
      "pt": "ADM1 global (2000/2010/2020/2025): os arquivos v1.1 originais têm 3,486 / 3,486 / 3,476 / 3,492 linhas; 2000/2010 não têm fonte PRI contemporânea e 2020/2025 repetem 15 linhas PRI de 2011–2025. O GeoParquet de pesquisa corrigido (EPSG:4326) tem 3,471 / 3,471 / 3,462 / 3,478 linhas (linhas PRI mantidas 0/0/1/1). O mapa web remove as 15 linhas PRI e mostra 3,471 / 3,471 / 3,461 / 3,477; não misture. Não conte USA (u_222853f1568c) e PRI (u_90e016649460) em dobro. Downloads R2 v1.1 antigos preservados com SHA-256 inalterado.",
      "de": "Globales ADM1 (2000/2010/2020/2025): Original-v1.1-Dateien haben 3,486 / 3,486 / 3,476 / 3,492 Zeilen; 2000/2010 haben keine zeitgleiche PRI-Quelle, 2020/2025 wiederholen 15 PRI-Zeilen aus 2011–2025. Forschungs-korrigiertes GeoParquet (EPSG:4326) hat 3,471 / 3,471 / 3,462 / 3,478 Zeilen (PRI-Zeilen 0/0/1/1). Die Webkarte entfernt alle 15 PRI-Zeilen und zeigt 3,471 / 3,471 / 3,461 / 3,477; nicht mischen. USA (u_222853f1568c) und PRI (u_90e016649460) nicht doppelt zählen. Alte v1.1-R2-Downloads bleiben mit unverändertem SHA-256 erhalten.",
      "hi": "वैश्विक ADM1 (2000/2010/2020/2025): मूल v1.1 फ़ाइलों में 3,486 / 3,486 / 3,476 / 3,492 पंक्तियाँ हैं; 2000/2010 में समकालीन PRI स्रोत नहीं है और 2020/2025 में 2011–2025 की 15 PRI पंक्तियाँ दोहराई गई हैं। शोध-संशोधित GeoParquet (EPSG:4326) में 3,471 / 3,471 / 3,462 / 3,478 पंक्तियाँ हैं (PRI पंक्तियाँ 0/0/1/1)। वेब मानचित्र सभी 15 PRI पंक्तियाँ हटाकर 3,471 / 3,471 / 3,461 / 3,477 दिखाता है; इन्हें न मिलाएँ। USA (u_222853f1568c) और PRI (u_90e016649460) को दो बार न गिनें। पुराने v1.1 R2 डाउनलोड SHA-256 अपरिवर्तित रहते हैं।",
      "es": "ADM1 global (2000/2010/2020/2025): los archivos v1.1 originales tienen 3,486 / 3,486 / 3,476 / 3,492 filas; 2000/2010 carecen de fuente PRI contemporánea y 2020/2025 repiten 15 filas PRI de 2011–2025. El GeoParquet de investigación corregido (EPSG:4326) tiene 3,471 / 3,471 / 3,462 / 3,478 filas (filas PRI conservadas 0/0/1/1). El mapa web elimina las 15 filas PRI y muestra 3,471 / 3,471 / 3,461 / 3,477; no mezclar. No cuente dos veces USA (u_222853f1568c) y PRI (u_90e016649460). Las descargas R2 v1.1 antiguas se conservan con SHA-256 sin cambios."
    },
    "simple.download.adm1Entries": {
      "en": "Entrances: <a href=\"map.html\">revised web view</a> · <a href=\"/open-data/v1.1-global-adm1-corrections.csv\" download>errata CSV</a> + <a href=\"https://github.com/ruiduobao/gtamap/blob/main/scripts/site_data/correct_global_adm1.py\">correction script</a> (reproducible research correction) · <a href=\"#global-formats\">original v1.1 downloads (SHA-256 unchanged)</a>",
      "zh": "入口：<a href=\"map.html\">修订后的网页视图</a> · <a href=\"/open-data/v1.1-global-adm1-corrections.csv\" download>实证勘误 CSV</a> + <a href=\"https://github.com/ruiduobao/gtamap/blob/main/scripts/site_data/correct_global_adm1.py\">修复脚本</a>（可复现研究修正）· <a href=\"#global-formats\">原始 v1.1 下载（SHA-256 不变）</a>"
    },
    "download.before.trouble": {
      "en": "Every download link points to a real published GTAmap file. Before handing off, the page checks that the file exists; if not, it explains the problem and offers alternatives right there. See the troubleshooting section.",
      "zh": "每个下载链接都指向真实发布的 GTAmap 文件。页面会在交给浏览器前检查文件是否存在；若缺失，会就地说明原因并给出替代方案。详见故障排查章节。"
    },
    "download.release.switchBase": {
      "en": "<strong>Downloads are live:</strong> links on this page point to the published GTAmap v1.1 files. No account or setup is required.",
      "zh": "<strong>下载已上线：</strong>本页链接指向已发布的 GTAmap v1.1 文件，无需账号或额外设置。"
    },
    "download.trouble.lead": {
      "en": "Every download link points to a published GTAmap v1.1 file. When you click, the page checks availability with a lightweight request; if the file is missing, it states the reason and an alternative right there.",
      "zh": "每个下载链接都指向已发布的 GTAmap v1.1 文件。点击时，页面会先用轻量请求检查可用性；若文件缺失，会就地说明原因并给出替代方案。"
    },
    "download.trouble.step1": {
      "en": "<strong>Use the live site over HTTP(S).</strong> If you saved the page locally, opening the HTML file directly from disk can block data requests; use the live site or a local HTTP server.",
      "zh": "<strong>通过 HTTP(S) 访问站点。</strong>若把页面保存到本地，直接从磁盘打开 HTML 可能阻止数据请求；请使用线上站点或本地 HTTP 服务。"
    },
    "download.trouble.step3": {
      "en": "<strong>Use a download manager for large files.</strong> Japan is 7.35 GB and Brazil is 3.08 GB. Browser download managers or retry-capable clients (IDM, aria2, curl) help with interruptions; whether a transfer can resume depends on the server’s byte-range response, so retry or restart may be required.",
      "zh": "<strong>大文件请使用下载管理器。</strong>日本包 7.35 GB、巴西包 3.08 GB。浏览器下载管理器或可重试客户端（IDM、aria2、curl）有助于应对中断；能否续传取决于服务器的字节范围响应，可能需要重试或重新开始。"
    },
    "download.trouble.cliTitle": {
      "en": "Downloading large files (recommended for files over 1 GB)",
      "zh": "大文件下载（建议超过 1 GB 时使用）"
    },
    "download.trouble.bashLabel": {
      "en": "bash / Git Bash — simple download",
      "zh": "bash / Git Bash — 简单下载"
    },
    "download.trouble.powershellLabel": {
      "en": "PowerShell — simple download",
      "zh": "PowerShell — 简单下载"
    },
    "download.trouble.urlNote": {
      "en": "These commands download the China package (CHN.zip). For a different country, copy the full HTTPS link from the download list. Add <code>-C -</code> only if the server supports byte ranges; transfer and resume behavior depends on the CDN cache and browser.",
      "zh": "这些命令下载中国包（CHN.zip）。其他国家请从下载列表复制完整 HTTPS 链接。仅当服务器支持字节范围时才加 <code>-C -</code>；传输与续传行为取决于 CDN 缓存与浏览器。"
    },
    "download.verify.webLead": {
      "en": "Checksums cover different scopes. <code>country_manifest.csv</code> gives exact <code>zip_bytes</code> for the 244 country ZIPs (whole-ZIP SHA-256 values are in <a href=\"open-data/v1.1-country-packages.csv\">open-data/v1.1-country-packages.csv</a>). The site manifest <code>data/manifest.csv</code> (generated 2026-09-29 05:10:57 +08:00) lists 712 unpacked member paths with 701 non-empty SHA-256 values (683 country + 6 crosswalk + 12 global Parquet/GeoParquet; 11 non-Parquet rows are empty). The public publication manifest <a href=\"open-data/v1.1-release-members.csv\">open-data/v1.1-release-members.csv</a> (generated 2026-09-29 12:10:26 +08:00) has SHA-256 for all 712 members. Neither lists ZIP, web GeoJSON or PMTiles hashes.",
      "zh": "校验范围不同。<code>country_manifest.csv</code> 给出 244 个国家 ZIP 的精确 <code>zip_bytes</code>（整 ZIP 的 SHA-256 见 <a href=\"open-data/v1.1-country-packages.csv\">open-data/v1.1-country-packages.csv</a>）。站点清单 <code>data/manifest.csv</code>（生成于 2026-09-29 05:10:57 +08:00）列出 712 条解包成员路径，其中 701 条 SHA-256 非空（683 个国家 + 6 个 crosswalk + 12 个全球 Parquet/GeoParquet；11 条非 Parquet 记录为空）。公开发布清单 <a href=\"open-data/v1.1-release-members.csv\">open-data/v1.1-release-members.csv</a>（生成于 2026-09-29 12:10:26 +08:00）为全部 712 个成员提供 SHA-256。两者都不包含 ZIP、网页 GeoJSON 或 PMTiles 哈希。"
    },
    "download.verify.note": {
      "en": "Scope note: <code>manifest.csv</code> is the site staging manifest (generated 2026-09-29 05:10:57) with 712 records (683 country Parquet + 6 crosswalk Parquet + 12 global GeoParquet + 8 CSV + 2 Markdown + 1 GPKG). Its 701 non-empty SHA-256 values cover 683 country Parquet + 6 crosswalk Parquet + 12 global GeoParquet members; the 11 non-Parquet entries have empty SHA-256. It contains no <code>countries/*.zip</code>, web GeoJSON or PMTiles entries. Member paths use backslashes (staging paths), not flat ZIP names; match extracted member filenames by <code>iso3</code> and basename. <code>open-data/v1.1-release-members.csv</code> is the public publication manifest with 712/712 SHA-256 values.",
      "zh": "范围说明：<code>manifest.csv</code> 是站点暂存清单（生成于 2026-09-29 05:10:57），共 712 条记录（683 个国家 Parquet + 6 个 crosswalk Parquet + 12 个全球 GeoParquet + 8 个 CSV + 2 个 Markdown + 1 个 GPKG）。其中 701 条非空 SHA-256 覆盖 683 个国家 Parquet + 6 个 crosswalk Parquet + 12 个全球 GeoParquet 成员；11 条非 Parquet 记录 SHA-256 为空。它不包含 <code>countries/*.zip</code>、网页 GeoJSON 或 PMTiles 条目。成员路径使用反斜杠（暂存路径），并非扁平 ZIP 文件名；请按 <code>iso3</code> 与 basename 匹配解压后的成员文件名。<code>open-data/v1.1-release-members.csv</code> 是公开发布清单，712/712 条均有 SHA-256。"
    },
    "download.release.row.manifest": {
      "en": "<th scope=\"row\" class=\"row-title\">Member checksum manifest</th><td>CSV · SHA-256</td><td class=\"num\">712 member records · 701 hashes (site manifest)</td><td><span class=\"badge badge-a\">Available</span></td><td class=\"small muted\"><a href=\"https://data.gtamapdata.org/data/packages/v1.1/manifest.csv\" data-dl-path=\"manifest.csv\">Download manifest.csv</a> · public release manifest with 712/712 hashes: <a href=\"open-data/v1.1-release-members.csv\">v1.1-release-members.csv</a></td>",
      "zh": "<th scope=\"row\" class=\"row-title\">成员校验清单</th><td>CSV · SHA-256</td><td class=\"num\">712 条成员记录 · 701 个哈希（站点清单）</td><td><span class=\"badge badge-a\">可用</span></td><td class=\"small muted\"><a href=\"https://data.gtamapdata.org/data/packages/v1.1/manifest.csv\" data-dl-path=\"manifest.csv\">下载 manifest.csv</a> · 712/712 个哈希的公开发布清单：<a href=\"open-data/v1.1-release-members.csv\">v1.1-release-members.csv</a></td>"
    },
    "download.release.row.events": {
      "en": "<th scope=\"row\" class=\"row-title\">Full event library</th><td>CSV</td><td class=\"num\">20,006 events · 5.95 MB</td><td><span class=\"badge badge-a\">Available</span></td><td class=\"small muted\"><a href=\"#events\">Event library</a></td>",
      "zh": "<th scope=\"row\" class=\"row-title\">完整事件库</th><td>CSV</td><td class=\"num\">20,006 条事件 · 5.95 MB</td><td><span class=\"badge badge-a\">可用</span></td><td class=\"small muted\"><a href=\"#events\">事件库</a></td>"
    },
    "download.start.s3.meta": {
      "en": "CSV · 5.95 MB (~1 s at 50 Mbps) · opens in Excel / WPS / pandas · download it when you need to know why a boundary changed in a given year.",
      "zh": "CSV · 5.95 MB（50 Mbps 约 1 秒）· 可用 Excel / WPS / pandas 打开 · 需要了解某年边界为何变化时使用。"
    },
    "download.events.stat.entitiesNote": {
      "en": "Including EU NUTS; 80 public event datasets contain all 20,006 events.",
      "zh": "含 EU NUTS；80 个公开事件数据集包含全部 20,006 条事件。"
    },
    "download.api.lead": {
      "en": "This site is <strong>purely static with no backend</strong>: every list and figure is read from files under <code>data/</code>. If a read fails it falls back to the built-in snapshot bundled with the site (no error, just a note at the top of the page).",
      "zh": "本站为<strong>纯静态、无后端</strong>：所有列表与数字均读取 <code>data/</code> 下的文件。读取失败时会回退到随站内置快照（不报错，仅在页面顶部提示）。"
    },
    "download.api.r1.missing": {
      "en": "Use the built-in figures",
      "zh": "使用内置数字"
    },
    "download.api.r2.missing": {
      "en": "Use the built-in country snapshot",
      "zh": "使用内置国家清单快照"
    },
    "download.api.r3.missing": {
      "en": "Use the built-in size table (without SHA)",
      "zh": "使用内置体积表（不含 SHA）"
    },
    "download.api.events.missing": {
      "en": "Use the built-in top-20 event summary",
      "zh": "使用内置前 20 事件摘要"
    },
    "download.api.allEvents.missing": {
      "en": "Not read by the page; this is a download-only file",
      "zh": "页面不读取；仅供下载"
    },
    "download.api.pmtiles.missing": {
      "en": "Offline packages are unaffected; the online map uses its own EPSG:8857 manifest",
      "zh": "离线包不受影响；在线地图使用自有的 EPSG:8857 清单"
    },
    "download.api.footnote": {
      "en": "All three interfaces tolerate alternative column names (for example <code>size_bytes</code> / <code>bytes</code> / <code>size_mb</code>), and Chinese headers do not break parsing. Country ZIP downloads use <code>countries/&lt;ISO3&gt;.zip</code>.",
      "zh": "三个接口均兼容备选列名（如 <code>size_bytes</code> / <code>bytes</code> / <code>size_mb</code>），中文表头不会破坏解析。国家 ZIP 下载路径为 <code>countries/&lt;ISO3&gt;.zip</code>。"
    },
    "download.api.local": {
      "en": "<strong>Opening locally</strong>: if you double-click <code>index.html</code> (<code>file://</code>), browsers block local JSON/CSV reads for security, so the page automatically uses its built-in snapshot and says so. To see live data, serve the site root with any static server (for example <code>python -m http.server 8000</code>).",
      "zh": "<strong>本地打开</strong>：若直接双击 <code>index.html</code>（<code>file://</code>），浏览器会因安全限制阻止本地 JSON/CSV 读取，页面会自动使用内置快照并提示。要查看实时数据，请用任意静态服务器（例如 <code>python -m http.server 8000</code>）托管站点根目录。"
    },
    "download.adm0ScopeNote": {
      "en": "<strong>2000 ADM0 scope:</strong> the research file (521,681,753 B; 243 rows) is unchanged; its single GeometryCollection row is Malaysia <code>u_b31571446dff</code> (mixed, <code>geom_year=2023</code>). Separately, the country-package quality audit (distinct from the global ADM0 243 rows): across the 816 <code>partial_vertex_budget</code> groups, 177,689 rows were structurally WKB-scanned and 174,429 eligible geometries were GEOS-checked; 3,259 budget-exceeded geometries were structurally scanned but not GEOS-measured (plus 1 empty geometry). Budget skipping does not assert them valid or invalid. See the <a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.md\" download>scope erratum</a> (<a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.csv\" download>CSV</a>, <a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.json\" download>JSON</a>).",
      "zh": "<strong>2000 ADM0 范围说明：</strong>研究文件（521,681,753 B；243 行）未替换；唯一 GeometryCollection 行为马来西亚 <code>u_b31571446dff</code>（混合，<code>geom_year=2023</code>）。另注：以下 816 组属国别包质量审计范围（与上述全球 ADM0 243 行分开）：816 个 <code>partial_vertex_budget</code> 分组共完成 177,689 行结构 WKB 扫描，其中 174,429 个符合条件几何完成 GEOS 校验；3,259 个超预算几何仅完成结构扫描、未做 GEOS 实测（另有 1 个空几何）。预算跳过本身不表示其有效或无效。详见<a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.md\" download>范围勘误</a> (<a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.csv\" download>CSV</a>, <a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.json\" download>JSON</a>)。",
      "ja": "<strong>2000 ADM0 スコープ：</strong>研究ファイル（521,681,753 B；243 行）は未変更です。唯一の GeometryCollection 行はマレーシア <code>u_b31571446dff</code>（mixed、<code>geom_year=2023</code>）。別注：以下 816 組は国別パッケージ品質監査の範囲です（上記のグローバル ADM0 243 行とは別）：816 個の <code>partial_vertex_budget</code> グループで 177,689 行を構造 WKB スキャンし、対象 174,429 ジオメトリを GEOS で検査しました。3,259 ジオメトリは予算超過のため構造スキャンのみで GEOS 未実測です（別に空ジオメトリ 1 件）。予算超過は有効・無効を断定しません。<a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.md\" download>範囲正誤表</a> (<a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.csv\" download>CSV</a>, <a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.json\" download>JSON</a>)を参照。",
      "fr": "<strong>Portée ADM0 2000 :</strong> le fichier de recherche (521,681,753 B ; 243 lignes) est inchangé ; sa seule ligne GeometryCollection est la Malaisie <code>u_b31571446dff</code> (mixte, <code>geom_year=2023</code>). À part : l’audit qualité des paquets pays (distinct des 243 lignes ADM0 mondiales) porte sur les 816 groupes <code>partial_vertex_budget</code>, 177 689 lignes ont été analysées structurellement en WKB et 174 429 géométries éligibles vérifiées par GEOS ; 3 259 géométries au-delà du budget ont été analysées structurellement mais non mesurées par GEOS (plus 1 géométrie vide). Le dépassement de budget ne les déclare ni valides ni invalides. Voir l’<a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.md\" download>erratum de portée</a> (<a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.csv\" download>CSV</a>, <a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.json\" download>JSON</a>).",
      "ko": "<strong>2000 ADM0 범위:</strong> 연구 파일(521,681,753 B; 243행)은 변경되지 않았습니다. 유일한 GeometryCollection 행은 말레이시아 <code>u_b31571446dff</code>(혼합, <code>geom_year=2023</code>)입니다. 별도: 아래 816개 그룹은 국가별 패키지 품질 감사 범위입니다(위 글로벌 ADM0 243행과 구분): 816개 <code>partial_vertex_budget</code> 그룹에서 177,689행을 구조 WKB로 스캔하고 174,429개 대상 지오메트리를 GEOS로 검사했습니다. 3,259개 예산 초과 지오메트리는 구조 스캔만 하고 GEOS로 측정하지 않았습니다(빈 지오메트리 1개 별도). 예산 초과는 유효/무효를 단정하지 않습니다. <a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.md\" download>범위 정오표</a> (<a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.csv\" download>CSV</a>, <a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.json\" download>JSON</a>)를 참조하세요.",
      "pt": "<strong>Escopo ADM0 2000:</strong> o arquivo de pesquisa (521.681.753 B; 243 linhas) está inalterado; sua única linha GeometryCollection é a Malásia <code>u_b31571446dff</code> (mista, <code>geom_year=2023</code>). À parte: a auditoria de qualidade dos pacotes de países (distinta das 243 linhas globais ADM0) abrange os 816 grupos <code>partial_vertex_budget</code>, 177.689 linhas foram varridas estruturalmente em WKB e 174.429 geometrias elegíveis verificadas por GEOS; 3.259 geometrias acima do orçamento foram varridas estruturalmente mas não medidas por GEOS (mais 1 geometria vazia). Exceder o orçamento não as declara válidas nem inválidas. Veja a <a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.md\" download>errata de escopo</a> (<a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.csv\" download>CSV</a>, <a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.json\" download>JSON</a>).",
      "de": "<strong>ADM0-2000-Geltungsbereich:</strong> die Forschungsdatei (521.681.753 B; 243 Zeilen) ist unverändert; ihre einzige GeometryCollection-Zeile ist Malaysia <code>u_b31571446dff</code> (gemischt, <code>geom_year=2023</code>). Getrennt davon: Die Qualitätsprüfung der Länderpakete (unabhängig von den 243 globalen ADM0-Zeilen) umfasst die 816 <code>partial_vertex_budget</code>-Gruppen wurden 177.689 Zeilen strukturell per WKB gescannt und 174.429 geeignete Geometrien mit GEOS geprüft; 3.259 Geometrien über dem Budget wurden strukturell gescannt, aber nicht mit GEOS gemessen (plus 1 leere Geometrie). Budgetüberschreitung erklärt sie weder für gültig noch ungültig. Siehe <a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.md\" download>Scope-Erratum</a> (<a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.csv\" download>CSV</a>, <a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.json\" download>JSON</a>).",
      "hi": "<strong>2000 ADM0 दायरा:</strong> शोध फ़ाइल (521,681,753 B; 243 पंक्तियाँ) अपरिवर्तित है; इसकी एकमात्र GeometryCollection पंक्ति मलेशिया <code>u_b31571446dff</code> (मिश्रित, <code>geom_year=2023</code>) है। अलग से: ये समूह देश-पैकेज गुणवत्ता ऑडिट के दायरे हैं (ऊपर की वैश्विक ADM0 243 पंक्तियों से अलग): 816 <code>partial_vertex_budget</code> समूहों में 177,689 पंक्तियाँ संरचनात्मक WKB स्कैन तथा 174,429 पात्र ज्यामितियाँ GEOS-जाँची गईं; 3,259 बजट-अधिक ज्यामितियाँ संरचनात्मक रूप से स्कैन हुईं पर GEOS-मापी नहीं गईं (साथ में 1 रिक्त ज्यामिति)। बजट छूट उन्हें वैध या अवैध नहीं कहती। <a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.md\" download>दायरा शुद्धिपत्र</a> (<a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.csv\" download>CSV</a>, <a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.json\" download>JSON</a>) देखें।",
      "es": "<strong>Alcance ADM0 2000:</strong> el archivo de investigación (521.681.753 B; 243 filas) no cambia; su única fila GeometryCollection es Malasia <code>u_b31571446dff</code> (mixta, <code>geom_year=2023</code>). Por separado: la auditoría de calidad de paquetes de país (distinta de las 243 filas globales ADM0) abarca los 816 grupos <code>partial_vertex_budget</code>, 177.689 filas se escanearon estructuralmente en WKB y 174.429 geometrías elegibles se comprobaron con GEOS; 3.259 geometrías por encima del presupuesto se escanearon estructuralmente pero no se midieron con GEOS (más 1 geometría vacía). Superar el presupuesto no las declara válidas ni inválidas. Véase la <a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.md\" download>errata de alcance</a> (<a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.csv\" download>CSV</a>, <a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.json\" download>JSON</a>)."
    },
    "download.estErratum": {
      "en": "<strong>Estonia (EST) geometry revision:</strong> original v1.1 EST.zip (166,429,437 B; SHA-256 unchanged) contains 90 ADM1 GeometryCollection rows with non-polygon parts. The research revision published 2026-12-18 keeps the same 450 ADM1 rows / 15 units and replaces those 90 rows with polygonal geometry (360 pure-polygon rows byte-identical; 0 non-polygon parts remain). Old R2 objects and raw-detail offsets apply only to the original package; do not apply them to the revised ZIP or standalone layer.",
      "zh": "<strong>爱沙尼亚（EST）几何修订：</strong>原始 v1.1 EST.zip（166,429,437 B；SHA-256 不变）含 90 条带非多边形部件的 ADM1 GeometryCollection 行。2026-12-18 发布的研究修订保留相同 450 条 ADM1 行 / 15 个单元，并将这 90 行替换为多边形几何（360 条纯多边形行逐字节一致；剩余非多边形部件为 0）。旧 R2 对象与 raw-detail 偏移仅适用于原始包；请勿用于修订 ZIP 或独立图层。",
      "ja": "エストニア（EST）ジオメトリ改訂：元の v1.1 EST.zip（166,429,437 B；SHA-256 不変）には非ポリゴン部品を持つ ADM1 GeometryCollection 行が 90 件あります。2026-12-18 公開の研究改訂は同じ 450 ADM1 行 / 15 ユニットを維持し、これら 90 行をポリゴン形状に置換しました（360 の純ポリゴン行はバイト一致；非ポリゴン部品は 0）。旧 R2 オブジェクトと raw-detail オフセットは元のパッケージにのみ適用され、改訂 ZIP や単独レイヤーには適用できません。",
      "fr": "Révision géométrique de l’Estonie (EST) : le EST.zip v1.1 d’origine (166 429 437 B ; SHA-256 inchangé) contient 90 lignes ADM1 GeometryCollection avec des parties non polygonales. La révision de recherche publiée le 2026-12-18 conserve les mêmes 450 lignes ADM1 / 15 unités et remplace ces 90 lignes par une géométrie polygonale (360 lignes purement polygonales identiques octet pour octet ; 0 partie non polygonale restante). Les anciens objets R2 et décalages raw-detail ne s’appliquent qu’au paquet d’origine ; ne les appliquez pas au ZIP révisé ni à la couche autonome.",
      "ko": "에스토니아(EST) 지오메트리 수정: 원본 v1.1 EST.zip(166,429,437 B; SHA-256 불변)에는 비다각형 구성요소가 있는 ADM1 GeometryCollection 행 90개가 있습니다. 2026-12-18에 공개된 연구 수정은 동일한 450개 ADM1 행/15개 단위를 유지하고 이 90개 행을 다각형 지오메트리로 교체했습니다(순수 다각형 행 360개는 바이트 동일; 남은 비다각형 구성요소 0개). 기존 R2 객체와 raw-detail 오프셋은 원본 패키지에만 적용되며 수정 ZIP이나 독립 레이어에는 적용하지 마세요.",
      "pt": "Revisão geométrica da Estônia (EST): o EST.zip v1.1 original (166.429.437 B; SHA-256 inalterado) contém 90 linhas ADM1 GeometryCollection com partes não poligonais. A revisão de pesquisa publicada em 2026-12-18 mantém as mesmas 450 linhas ADM1 / 15 unidades e substitui essas 90 linhas por geometria poligonal (360 linhas puramente poligonais idênticas byte a byte; 0 partes não poligonais restantes). Objetos R2 antigos e deslocamentos raw-detail aplicam-se apenas ao pacote original; não os aplique ao ZIP revisado nem à camada autônoma.",
      "de": "Estland-(EST-)Geometrierevision: Das ursprüngliche v1.1 EST.zip (166.429.437 B; SHA-256 unverändert) enthält 90 ADM1-GeometryCollection-Zeilen mit nicht-polygonalen Teilen. Die am 2026-12-18 veröffentlichte Forschungsrevision behält dieselben 450 ADM1-Zeilen / 15 Einheiten und ersetzt diese 90 Zeilen durch polygonale Geometrie (360 reine Polygonzeilen byteidentisch; 0 nicht-polygonale Teile verbleiben). Alte R2-Objekte und raw-detail-Offsets gelten nur für das Originalpaket; wenden Sie sie nicht auf das revidierte ZIP oder die eigenständige Ebene an.",
      "hi": "एस्टोनिया (EST) ज्यामिति संशोधन: मूल v1.1 EST.zip (166,429,437 B; SHA-256 अपरिवर्तित) में गैर-बहुभुज भागों वाली 90 ADM1 GeometryCollection पंक्तियाँ हैं। 2026-12-18 को प्रकाशित शोध संशोधन वही 450 ADM1 पंक्तियाँ / 15 इकाइयाँ रखता है और उन 90 पंक्तियों को बहुभुज ज्यामिति से बदलता है (360 शुद्ध-बहुभुज पंक्तियाँ बाइट-समान; शेष गैर-बहुभुज भाग 0)। पुराने R2 ऑब्जेक्ट और raw-detail ऑफ़सेट केवल मूल पैकेज पर लागू होते हैं; उन्हें संशोधित ZIP या एकल परत पर न लगाएँ।",
      "es": "Revisión geométrica de Estonia (EST): el EST.zip v1.1 original (166.429.437 B; SHA-256 sin cambios) contiene 90 filas ADM1 GeometryCollection con partes no poligonales. La revisión de investigación publicada el 2026-12-18 mantiene las mismas 450 filas ADM1 / 15 unidades y sustituye esas 90 filas por geometría poligonal (360 filas puramente poligonales idénticas byte a byte; 0 partes no poligonales restantes). Los objetos R2 antiguos y los desplazamientos raw-detail solo se aplican al paquete original; no los aplique al ZIP revisado ni a la capa independiente."
    },
    "download.estErratumNote": {
      "en": "Verify against the <a href=\"/open-data/v1.1-est-geometry-erratum-release-manifest.json\" download>EST revision manifest</a>, <a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-est-geometry-erratum\">release page</a>, and <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/SHA256SUMS\" download>SHA256SUMS</a>. Builder/verifier: <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/revise_est_adm1.py\" download>revise_est_adm1.py</a>, <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/verify_est_revision.py\" download>verify_est_revision.py</a>. The standalone layer is byte-identical to the EST.zip member.",
      "zh": "请用 <a href=\"/open-data/v1.1-est-geometry-erratum-release-manifest.json\" download>EST 修订清单</a>、<a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-est-geometry-erratum\">发布页</a> 与 <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/SHA256SUMS\" download>SHA256SUMS</a> 核对。构建/验证脚本：<a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/revise_est_adm1.py\" download>revise_est_adm1.py</a>、<a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/verify_est_revision.py\" download>verify_est_revision.py</a>。独立图层与 EST.zip 成员逐字节一致。",
      "ja": "詳細は <a href=\"/open-data/v1.1-est-geometry-erratum-release-manifest.json\" download>EST 改訂マニフェスト</a>、<a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-est-geometry-erratum\">リリースページ</a>、<a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/SHA256SUMS\" download>SHA256SUMS</a> で確認してください。ビルダー/検証: <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/revise_est_adm1.py\" download>revise_est_adm1.py</a>、<a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/verify_est_revision.py\" download>verify_est_revision.py</a>。単独レイヤーは EST.zip のメンバーとバイト一致です。",
      "fr": "Vérifiez avec le <a href=\"/open-data/v1.1-est-geometry-erratum-release-manifest.json\" download>manifeste de révision EST</a>, la <a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-est-geometry-erratum\">page de version</a> et <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/SHA256SUMS\" download>SHA256SUMS</a>. Générateur/vérificateur : <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/revise_est_adm1.py\" download>revise_est_adm1.py</a>, <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/verify_est_revision.py\" download>verify_est_revision.py</a>. La couche autonome est identique octet pour octet au membre de EST.zip.",
      "ko": "<a href=\"/open-data/v1.1-est-geometry-erratum-release-manifest.json\" download>EST 수정 매니페스트</a>, <a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-est-geometry-erratum\">릴리스 페이지</a>, <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/SHA256SUMS\" download>SHA256SUMS</a>로 확인하세요. 빌더/검증: <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/revise_est_adm1.py\" download>revise_est_adm1.py</a>, <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/verify_est_revision.py\" download>verify_est_revision.py</a>. 독립 레이어는 EST.zip 구성원과 바이트 동일합니다.",
      "pt": "Verifique no <a href=\"/open-data/v1.1-est-geometry-erratum-release-manifest.json\" download>manifesto de revisão EST</a>, na <a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-est-geometry-erratum\">página de lançamento</a> e <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/SHA256SUMS\" download>SHA256SUMS</a>. Construtor/verificador: <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/revise_est_adm1.py\" download>revise_est_adm1.py</a>, <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/verify_est_revision.py\" download>verify_est_revision.py</a>. A camada autônoma é idêntica byte a byte ao membro do EST.zip.",
      "de": "Prüfen Sie mit dem <a href=\"/open-data/v1.1-est-geometry-erratum-release-manifest.json\" download>EST-Revisionsmanifest</a>, der <a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-est-geometry-erratum\">Release-Seite</a> und <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/SHA256SUMS\" download>SHA256SUMS</a>. Builder/Verifier: <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/revise_est_adm1.py\" download>revise_est_adm1.py</a>, <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/verify_est_revision.py\" download>verify_est_revision.py</a>. Die eigenständige Ebene ist byteidentisch mit dem EST.zip-Mitglied.",
      "hi": "<a href=\"/open-data/v1.1-est-geometry-erratum-release-manifest.json\" download>EST संशोधन मैनिफ़ेस्ट</a>, <a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-est-geometry-erratum\">रिलीज़ पृष्ठ</a> और <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/SHA256SUMS\" download>SHA256SUMS</a> से सत्यापित करें। बिल्डर/सत्यापनकर्ता: <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/revise_est_adm1.py\" download>revise_est_adm1.py</a>, <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/verify_est_revision.py\" download>verify_est_revision.py</a>। एकल परत EST.zip सदस्य के बाइट-समान है।",
      "es": "Verifique con el <a href=\"/open-data/v1.1-est-geometry-erratum-release-manifest.json\" download>manifiesto de revisión EST</a>, la <a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-est-geometry-erratum\">página de lanzamiento</a> y <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/SHA256SUMS\" download>SHA256SUMS</a>. Generador/verificador: <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/revise_est_adm1.py\" download>revise_est_adm1.py</a>, <a href=\"https://github.com/ruiduobao/gtamap/releases/download/v1.1-est-geometry-erratum/verify_est_revision.py\" download>verify_est_revision.py</a>. La capa independiente es idéntica byte a byte al miembro de EST.zip."
    },
    "download.estCompare.caption": {
      "en": "Estonia (EST) source vs research revision",
      "zh": "爱沙尼亚（EST）源文件与研究修订对照",
      "ja": "エストニア（EST）元ファイルと研究改訂の対照",
      "fr": "Estonie (EST) : source vs révision de recherche",
      "ko": "에스토니아(EST) 원본 vs 연구 수정",
      "pt": "Estônia (EST): fonte vs revisão de pesquisa",
      "de": "Estland (EST): Quelle vs Forschungsrevision",
      "hi": "एस्टोनिया (EST) स्रोत बनाम शोध संशोधन",
      "es": "Estonia (EST): fuente vs revisión de investigación"
    },
    "download.estCompare.asset": {
      "en": "Asset",
      "zh": "资产",
      "ja": "アセット",
      "fr": "Actif",
      "ko": "자산",
      "pt": "Ativo",
      "de": "Asset",
      "hi": "संपत्ति",
      "es": "Activo"
    },
    "download.estCompare.original": {
      "en": "Original v1.1 source (frozen R2)",
      "zh": "原始 v1.1 源文件（冻结 R2）",
      "ja": "元の v1.1 ソース（固定 R2）",
      "fr": "Source v1.1 d’origine (R2 figé)",
      "ko": "원본 v1.1 소스(고정 R2)",
      "pt": "Fonte v1.1 original (R2 congelado)",
      "de": "Original v1.1-Quelle (eingefrorenes R2)",
      "hi": "मूल v1.1 स्रोत (स्थिर R2)",
      "es": "Fuente v1.1 original (R2 congelado)"
    },
    "download.estCompare.revision": {
      "en": "Research revision (GitHub Release, 2026-12-18)",
      "zh": "研究修订（GitHub Release，2026-12-18）",
      "ja": "研究改訂（GitHub Release、2026-12-18）",
      "fr": "Révision de recherche (GitHub Release, 2026-12-18)",
      "ko": "연구 수정(GitHub Release, 2026-12-18)",
      "pt": "Revisão de pesquisa (GitHub Release, 2026-12-18)",
      "de": "Forschungsrevision (GitHub Release, 2026-12-18)",
      "hi": "शोध संशोधन (GitHub Release, 2026-12-18)",
      "es": "Revisión de investigación (GitHub Release, 2026-12-18)"
    },
    "simple.download.etaAt50": {
      "en": "Estimated at 50 Mbps: {value}",
      "zh": "按 50 Mbps 估算：{value}",
      "ja": "50 Mbps で推定：{value}",
      "fr": "Estimé à 50 Mbps : {value}",
      "ko": "50 Mbps 기준 추정: {value}",
      "pt": "Estimado a 50 Mbps: {value}",
      "de": "Geschätzt bei 50 Mbps: {value}",
      "hi": "50 Mbps पर अनुमानित: {value}",
      "es": "Estimado a 50 Mbps: {value}"
    },
    "download.unit.rows": {
      "en": "rows",
      "zh": "行",
      "ja": "行",
      "fr": "lignes",
      "ko": "행",
      "pt": "linhas",
      "de": "Zeilen",
      "hi": "पंक्तियाँ",
      "es": "filas"
    },
    "download.unit.units": {
      "en": "units",
      "zh": "个单元",
      "ja": "ユニット",
      "fr": "unités",
      "ko": "개 단위",
      "pt": "unidades",
      "de": "Einheiten",
      "hi": "इकाइयाँ",
      "es": "unidades"
    },
    "download.estOrigAdm1": {
      "en": "Inside original EST.zip (90 GeometryCollection rows)",
      "zh": "原始 EST.zip 内含（90 条 GeometryCollection 行）",
      "ja": "元の EST.zip 内（90 GeometryCollection 行）",
      "fr": "Dans le EST.zip d’origine (90 lignes GeometryCollection)",
      "ko": "원본 EST.zip 포함(90개 GeometryCollection 행)",
      "pt": "Dentro do EST.zip original (90 linhas GeometryCollection)",
      "de": "In originaler EST.zip (90 GeometryCollection-Zeilen)",
      "hi": "मूल EST.zip में (90 GeometryCollection पंक्तियाँ)",
      "es": "Dentro del EST.zip original (90 filas GeometryCollection)"
    },
    "simple.download.intro": {
      "en": "Latest GTAmap data, ready to download.",
      "zh": "最新版 GTAmap 数据，直接下载。",
      "ja": "最新の GTAmap データをダウンロードできます。",
      "fr": "Dernières données GTAmap prêtes à être téléchargées.",
      "ko": "최신 GTAmap 데이터를 바로 다운로드하세요.",
      "pt": "Dados GTAmap mais recentes prontos para download.",
      "de": "Neueste GTAmap-Daten zum Download bereit.",
      "hi": "नवीनतम GTAmap डेटा डाउनलोड के लिए तैयार है।",
      "es": "Datos GTAmap más recientes listos para descargar."
    },
    "simple.download.revisionsTitle": {
      "en": "Data revision notes (research use)",
      "zh": "数据修订说明（研究用）",
      "ja": "データ改訂説明（研究用）",
      "fr": "Notes de révision des données (recherche)",
      "ko": "데이터 수정 설명(연구용)",
      "pt": "Notas de revisão de dados (pesquisa)",
      "de": "Daten revisionshinweise (Forschung)",
      "hi": "डेटा संशोधन नोट्स (शोध हेतु)",
      "es": "Notas de revisión de datos (investigación)"
    },
    "simple.download.latestButton": {
      "en": "Download latest GTAmap data",
      "zh": "下载最新版 GTAmap 数据",
      "ja": "最新版 GTAmap データをダウンロード",
      "fr": "Télécharger les dernières données GTAmap",
      "ko": "최신 GTAmap 데이터 다운로드",
      "pt": "Baixar dados GTAmap mais recentes",
      "de": "Neueste GTAmap-Daten herunterladen",
      "hi": "नवीनतम GTAmap डेटा डाउनलोड करें",
      "es": "Descargar datos GTAmap más recientes"
    },
    "simple.download.revAdm1": {
      "en": "<a href=\"/open-data/v1.1-global-adm1-corrections.csv\" download=\"\">Global ADM1 corrections</a> — research revision counts 3,471 / 3,471 / 3,462 / 3,478; see <a href=\"/open-data/v1.1-adm1-erratum-release-manifest.json\" download=\"\">manifest</a>.",
      "zh": "<a href=\"/open-data/v1.1-global-adm1-corrections.csv\" download=\"\">全球 ADM1 勘误</a> — 研究修订计数 3,471 / 3,471 / 3,462 / 3,478；见<a href=\"/open-data/v1.1-adm1-erratum-release-manifest.json\" download=\"\">清单</a>。",
      "ja": "<a href=\"/open-data/v1.1-global-adm1-corrections.csv\" download=\"\">グローバル ADM1 正誤表</a> — 研究改訂数 3,471 / 3,471 / 3,462 / 3,478；<a href=\"/open-data/v1.1-adm1-erratum-release-manifest.json\" download=\"\">マニフェスト</a>を参照。",
      "fr": "<a href=\"/open-data/v1.1-global-adm1-corrections.csv\" download=\"\">Corrections ADM1 mondiales</a> — comptes révisés 3 471 / 3 471 / 3 462 / 3 478 ; voir le <a href=\"/open-data/v1.1-adm1-erratum-release-manifest.json\" download=\"\">manifeste</a>.",
      "ko": "<a href=\"/open-data/v1.1-global-adm1-corrections.csv\" download=\"\">글로벌 ADM1 정오표</a> — 연구 수정 개수 3,471 / 3,471 / 3,462 / 3,478; <a href=\"/open-data/v1.1-adm1-erratum-release-manifest.json\" download=\"\">매니페스트</a> 참조.",
      "pt": "<a href=\"/open-data/v1.1-global-adm1-corrections.csv\" download=\"\">Correções ADM1 globais</a> — contagens revisadas 3.471 / 3.471 / 3.462 / 3.478; veja o <a href=\"/open-data/v1.1-adm1-erratum-release-manifest.json\" download=\"\">manifesto</a>.",
      "de": "<a href=\"/open-data/v1.1-global-adm1-corrections.csv\" download=\"\">Globale ADM1-Korrekturen</a> — Forschungszahlen 3.471 / 3.471 / 3.462 / 3.478; siehe <a href=\"/open-data/v1.1-adm1-erratum-release-manifest.json\" download=\"\">Manifest</a>.",
      "hi": "<a href=\"/open-data/v1.1-global-adm1-corrections.csv\" download=\"\">वैश्विक ADM1 सुधार</a> — शोध संख्याएँ 3,471 / 3,471 / 3,462 / 3,478; <a href=\"/open-data/v1.1-adm1-erratum-release-manifest.json\" download=\"\">मैनिफ़ेस्ट</a> देखें।",
      "es": "<a href=\"/open-data/v1.1-global-adm1-corrections.csv\" download=\"\">Correcciones ADM1 globales</a> — recuentos revisados 3.471 / 3.471 / 3.462 / 3.478; véase el <a href=\"/open-data/v1.1-adm1-erratum-release-manifest.json\" download=\"\">manifiesto</a>."
    },
    "simple.download.revEst": {
      "en": "<a href=\"/open-data/v1.1-est-geometry-erratum-release-manifest.json\" download=\"\">Estonia geometry correction</a> — revised EST.zip and ADM1 layer; see <a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-est-geometry-erratum\">release</a>.",
      "zh": "<a href=\"/open-data/v1.1-est-geometry-erratum-release-manifest.json\" download=\"\">爱沙尼亚几何修订</a> — 修订版 EST.zip 与 ADM1 图层；见<a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-est-geometry-erratum\">发布页</a>。",
      "ja": "<a href=\"/open-data/v1.1-est-geometry-erratum-release-manifest.json\" download=\"\">エストニア形状修正</a> — 改訂版 EST.zip と ADM1 レイヤー。<a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-est-geometry-erratum\">リリース</a>を参照。",
      "fr": "<a href=\"/open-data/v1.1-est-geometry-erratum-release-manifest.json\" download=\"\">Correction géométrique Estonie</a> — EST.zip et couche ADM1 révisés ; voir la <a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-est-geometry-erratum\">version</a>.",
      "ko": "<a href=\"/open-data/v1.1-est-geometry-erratum-release-manifest.json\" download=\"\">에스토니아 지오메트리 수정</a> — 수정 EST.zip 및 ADM1 레이어; <a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-est-geometry-erratum\">릴리스</a> 참조.",
      "pt": "<a href=\"/open-data/v1.1-est-geometry-erratum-release-manifest.json\" download=\"\">Correção geométrica da Estônia</a> — EST.zip e camada ADM1 revisados; veja o <a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-est-geometry-erratum\">lançamento</a>.",
      "de": "<a href=\"/open-data/v1.1-est-geometry-erratum-release-manifest.json\" download=\"\">Estland-Geometriekorrektur</a> — überarbeitete EST.zip und ADM1-Ebene; siehe <a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-est-geometry-erratum\">Release</a>.",
      "hi": "<a href=\"/open-data/v1.1-est-geometry-erratum-release-manifest.json\" download=\"\">एस्टोनिया ज्यामिति संशोधन</a> — संशोधित EST.zip और ADM1 परत; <a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-est-geometry-erratum\">रिलीज़</a> देखें।",
      "es": "<a href=\"/open-data/v1.1-est-geometry-erratum-release-manifest.json\" download=\"\">Corrección geométrica de Estonia</a> — EST.zip y capa ADM1 revisados; véase el <a href=\"https://github.com/ruiduobao/gtamap/releases/tag/v1.1-est-geometry-erratum\">lanzamiento</a>."
    },
    "simple.download.revScope": {
      "en": "<a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.md\" download=\"\">Geometry-quality scope note</a> — 816 budget groups, 3,259 GEOS-unmeasured geometries; 2000 ADM0 has one mixed MYS GeometryCollection.",
      "zh": "<a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.md\" download=\"\">几何质量范围说明</a> — 816 个预算分组、3,259 个未做 GEOS 实测几何；2000 ADM0 有一条混合 MYS GeometryCollection。",
      "ja": "<a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.md\" download=\"\">形状品質の範囲説明</a> — 816 予算グループ、3,259 件の GEOS 未測定形状。2000 ADM0 に混在 MYS GeometryCollection が 1 件。",
      "fr": "<a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.md\" download=\"\">Note de portée qualité géométrique</a> — 816 groupes budgétaires, 3 259 géométries non mesurées par GEOS ; un GeometryCollection MYS mixte dans ADM0 2000.",
      "ko": "<a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.md\" download=\"\">지오메트리 품질 범위 설명</a> — 816개 예산 그룹, 3,259개 GEOS 미측정 지오메트리; 2000 ADM0에 혼합 MYS GeometryCollection 1개.",
      "pt": "<a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.md\" download=\"\">Nota de escopo da qualidade geométrica</a> — 816 grupos orçamentais, 3.259 geometrias não medidas por GEOS; ADM0 2000 tem um GeometryCollection MYS misto.",
      "de": "<a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.md\" download=\"\">Hinweis zum Geometriequalitäts-Umfang</a> — 816 Budgetgruppen, 3.259 nicht mit GEOS gemessene Geometrien; ADM0 2000 enthält eine gemischte MYS GeometryCollection.",
      "hi": "<a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.md\" download=\"\">ज्यामिति गुणवत्ता दायरा नोट</a> — 816 बजट समूह, 3,259 GEOS-अमापित ज्यामितियाँ; 2000 ADM0 में एक मिश्रित MYS GeometryCollection।",
      "es": "<a href=\"/open-data/v1.1-geometry-quality-budget-scope-erratum.md\" download=\"\">Nota de alcance de calidad geométrica</a> — 816 grupos de presupuesto, 3.259 geometrías no medidas por GEOS; ADM0 2000 tiene una GeometryCollection MYS mixta."
    },
    "simple.download.revOriginal": {
      "en": "<a href=\"#global-formats\">Historical v1.1 originals</a> — only if you need to check frozen source files.",
      "zh": "如需核对历史原件，见<a href=\"#global-formats\">冻结 v1.1 原件</a>。",
      "ja": "<a href=\"#global-formats\">過去の v1.1 原件</a> — 凍結済みソースファイルの確認が必要な場合のみ。",
      "fr": "<a href=\"#global-formats\">Originaux v1.1 historiques</a> — uniquement pour vérifier les fichiers sources gelés.",
      "ko": "<a href=\"#global-formats\">과거 v1.1 원본</a> — 고정 원본 파일을 확인해야 할 때만.",
      "pt": "<a href=\"#global-formats\">Originais v1.1 históricos</a> — apenas se precisar verificar arquivos congelados.",
      "de": "<a href=\"#global-formats\">Historische v1.1-Originale</a> — nur wenn eingefrorene Quelldateien geprüft werden sollen.",
      "hi": "<a href=\"#global-formats\">ऐतिहासिक v1.1 मूल</a> — केवल तभी जब स्थिर स्रोत फ़ाइलें जाँचनी हों।",
      "es": "<a href=\"#global-formats\">Originales v1.1 históricos</a> — solo si necesita verificar archivos congelados."
    },
    "simple.download.latestLabel": {
      "en": "Latest release file",
      "zh": "最新版数据文件",
      "ja": "最新リリースファイル",
      "fr": "Dernier fichier de version",
      "ko": "최신 릴리스 파일",
      "pt": "Arquivo da versão mais recente",
      "de": "Neueste Releasedatei",
      "hi": "नवीनतम रिलीज़ फ़ाइल",
      "es": "Archivo de la última versión"
    },
    "simple.download.revOverview": {
      "en": "<a href=\"/open-data/v1.1-global-adm1-2025-overview.geojson\" download=\"v1.1-global-adm1-2025-overview.geojson\">2025 ADM1 lightweight overview</a> · 16.98 MB · 3,477 units · cartographic preview only",
      "zh": "<a href=\"/open-data/v1.1-global-adm1-2025-overview.geojson\" download=\"v1.1-global-adm1-2025-overview.geojson\">2025 ADM1 轻量概览</a> · 16.98 MB · 3,477 个单元 · 仅制图预览",
      "ja": "<a href=\"/open-data/v1.1-global-adm1-2025-overview.geojson\" download=\"v1.1-global-adm1-2025-overview.geojson\">2025 ADM1 軽量概覧</a> · 16.98 MB · 3,477 ユニット · 地図プレビュー専用",
      "fr": "<a href=\"/open-data/v1.1-global-adm1-2025-overview.geojson\" download=\"v1.1-global-adm1-2025-overview.geojson\">Aperçu léger ADM1 2025</a> · 16,98 Mo · 3 477 unités · aperçu cartographique uniquement",
      "ko": "<a href=\"/open-data/v1.1-global-adm1-2025-overview.geojson\" download=\"v1.1-global-adm1-2025-overview.geojson\">2025 ADM1 경량 개요</a> · 16.98 MB · 3,477개 단위 · 지도 미리보기 전용",
      "pt": "<a href=\"/open-data/v1.1-global-adm1-2025-overview.geojson\" download=\"v1.1-global-adm1-2025-overview.geojson\">Visão geral leve ADM1 2025</a> · 16,98 MB · 3.477 unidades · apenas prévia cartográfica",
      "de": "<a href=\"/open-data/v1.1-global-adm1-2025-overview.geojson\" download=\"v1.1-global-adm1-2025-overview.geojson\">ADM1-Leichtübersicht 2025</a> · 16,98 MB · 3.477 Einheiten · nur kartografische Vorschau",
      "hi": "<a href=\"/open-data/v1.1-global-adm1-2025-overview.geojson\" download=\"v1.1-global-adm1-2025-overview.geojson\">2025 ADM1 हल्का अवलोकन</a> · 16.98 MB · 3,477 इकाइयाँ · केवल कार्टोग्राफिक पूर्वावलोकन",
      "es": "<a href=\"/open-data/v1.1-global-adm1-2025-overview.geojson\" download=\"v1.1-global-adm1-2025-overview.geojson\">Vista general ligera ADM1 2025</a> · 16,98 MB · 3.477 unidades · solo vista previa cartográfica"
    }
  };
  function interpLocal(v, params) {
    if (params && v && v.indexOf('{') >= 0) {
      v = v.replace(/\{(\w+)\}/g, function (m, k) { return params[k] !== undefined ? params[k] : m; });
    }
    return v;
  }
  function tr(key, params, fallback) {
    var row = PAGE_I18N[key];
    var lang = currentLang();
    if (row && Object.prototype.hasOwnProperty.call(row, lang)) return interpLocal(row[lang], params);
    if (typeof window.t === 'function') {
      var value = window.t(key, params);
      if (value !== key) return value;
    }
    if (row && row.en !== undefined) return interpLocal(row.en, params);
    return fallback || key;
  }
  function applyPageI18n() {
    var lang = currentLang();
    var nodes = document.querySelectorAll('[data-i18n],[data-i18n-html]');
    Array.prototype.forEach.call(nodes, function (node) {
      var key = node.getAttribute('data-i18n') || node.getAttribute('data-i18n-html');
      var row = PAGE_I18N[key];
      if (!row) return;
      var v = Object.prototype.hasOwnProperty.call(row, lang) ? row[lang] : null;
      if (v === null) {
        if (typeof window.t === 'function' && window.t(key) !== key) return; /* shared translation exists */
        if (row.en === undefined) return;
        v = row.en;
      }
      if (node.hasAttribute('data-i18n-html')) node.innerHTML = v; else node.textContent = v;
    });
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

  /* Cloudflare Preview serves these small files with the same frozen bytes as the
     published release (verified 17-path contract). Preview uses them same-origin;
     ADM1 web files, ZIPs, PMTiles and research Parquet stay on R2. */
  var PREVIEW_SAME_ORIGIN = {
    'web/global_adm0_2000.geojson': 1,
    'web/global_adm0_2010.geojson': 1,
    'web/global_adm0_2020.geojson': 1,
    'web/global_adm0_2025.geojson': 1,
    'web/global_adm2_2025_africa.geojson': 1,
    'web/global_adm2_2025_asia.geojson': 1,
    'web/global_adm2_2025_europe.geojson': 1,
    'web/global_adm2_2025_north_america.geojson': 1,
    'web/global_adm2_2025_oceania.geojson': 1,
    'web/global_adm2_2025_other.geojson': 1,
    'web/global_adm2_2025_south_america.geojson': 1,
    'all_events.csv': 1,
    'events_summary.csv': 1,
    'manifest.csv': 1,
    'country_manifest.csv': 1,
    'index.json': 1,
    'stats.json': 1
  };

  function isPreviewHost(host) {
    return host === 'gtamap-7wu.pages.dev' || /\.gtamap-7wu\.pages\.dev$/i.test(host);
  }
  function resolveMode(declared) {
    var v = (declared || '').trim();
    if (!v) return { kind: 'local', base: 'data/' };
    if (v.toLowerCase() !== 'auto') return { kind: 'fixed', base: v };
    try {
      var host = String(window.location.hostname || '').toLowerCase();
      if (PROD_HOSTS.indexOf(host) !== -1) return { kind: 'prod', base: R2_BASE };
      if (isPreviewHost(host)) return { kind: 'preview', base: 'data/' };
    } catch (e) { /* 极旧引擎：退回本地基址 */ }
    return { kind: 'local', base: 'data/' };
  }

  var MODE = resolveMode(document.body && document.body.getAttribute('data-download-base'));
  var BASE = MODE.base;
  function downloadUrl(path, absolute) {
    if (absolute) return absolute;
    if (MODE.kind === 'preview') {
      if (Object.prototype.hasOwnProperty.call(PREVIEW_SAME_ORIGIN, normKey(path))) return 'data/' + normKey(path);
      return joinUrl(R2_BASE, path);
    }
    return joinUrl(BASE, path);
  }
  /* 供页面/测试/部署自检读取当前生效基址 */
  window.GTAMAP_DOWNLOAD_BASE = BASE;

  /* 页面「读取」用的基址 / base for files the page *reads* (manifest, index, stats).
     与下载基址分开是有意的：这批文件是站点资产，通常随站点一起部署；
     下载 payload（zip / geojson / csv / pmtiles）才需要随时切到 R2。
     若你把整棵 data/ 树都镜像到了 R2，加上 data-meta-base="<R2 基址>" 即可。 */
  var META = (document.body && document.body.getAttribute('data-meta-base')) || 'data/';

  /* 带宽假设：用于「预计耗时」估算（50 Mbps） */
  var BW_MBPS = 50;
  var BLOB_LIMIT = 25 * 1024 * 1024;
  var SIZE_MAP = {};

  function normKey(path) {
    var v = String(path || '').split('#')[0].split('?')[0];
    v = v.replace(/^https?:\/\/[^/]+\/data\/packages\/v1\.1\//, '');
    v = v.replace(/^https?:\/\/[^/]+\//, '');
    return v.replace(/^\/+/, '');
  }
  function rememberSize(path, bytes) {
    var b = Number(bytes);
    if (!isFinite(b) || b < 0) return;
    var k = normKey(path);
    if (!k) return;
    SIZE_MAP[k] = b;
    SIZE_MAP[k.toLowerCase()] = b;
  }
  function knownSize(path, link) {
    if (link && link.getAttribute) {
      var dv = link.getAttribute('data-dl-bytes');
      if (dv !== null && dv !== '') {
        var nb = Number(dv);
        if (isFinite(nb) && nb >= 0) return nb;
      }
    }
    var k = normKey(path);
    if (Object.prototype.hasOwnProperty.call(SIZE_MAP, k)) return SIZE_MAP[k];
    var kl = k.toLowerCase();
    return Object.prototype.hasOwnProperty.call(SIZE_MAP, kl) ? SIZE_MAP[kl] : null;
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
  function continentLabel(key) {
    var map = {
      africa: 'map.continent.africa', asia: 'map.continent.asia', europe: 'map.continent.europe',
      north_america: 'map.continent.northAmerica', south_america: 'map.continent.southAmerica',
      oceania: 'map.continent.oceania', other: 'map.continent.other'
    };
    var k = map[key];
    if (k) return tr(k, null, String(key).replace(/_/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); }));
    return String(key || '').replace(/_/g, ' ');
  }
  rememberSize('all_events.csv', 5946889);
  rememberSize('country_manifest.csv', 12034);
  rememberSize('events_summary.csv', 1677);
  rememberSize('manifest.csv', 110551);
  rememberSize('pmtiles/index.json', 9802);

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
    { year: 2000, level: 'adm0', bytes: 979852, path: 'web/global_adm0_2000.geojson' },
    { year: 2000, level: 'adm1', bytes: 8987402, path: 'web/global_adm1_2000.geojson' },
    { year: 2010, level: 'adm0', bytes: 980250, path: 'web/global_adm0_2010.geojson' },
    { year: 2010, level: 'adm1', bytes: 13090346, path: 'web/global_adm1_2010.geojson' },
    { year: 2020, level: 'adm0', bytes: 972543, path: 'web/global_adm0_2020.geojson' },
    { year: 2020, level: 'adm1', bytes: 6828340, path: 'web/global_adm1_2020.geojson' },
    { year: 2025, level: 'adm0', bytes: 874563, path: 'web/global_adm0_2025.geojson' },
    { year: 2025, level: 'adm1', bytes: 162862622, path: 'web/global_adm1_2025.geojson' },
    { year: 2025, level: 'adm2', bytes: 3214202, units: 7281, continent: 'africa', path: 'web/global_adm2_2025_africa.geojson' },
    { year: 2025, level: 'adm2', bytes: 4615264, units: 10906, continent: 'asia', path: 'web/global_adm2_2025_asia.geojson' },
    { year: 2025, level: 'adm2', bytes: 7412600, units: 18138, continent: 'europe', path: 'web/global_adm2_2025_europe.geojson' },
    { year: 2025, level: 'adm2', bytes: 11897946, units: 8415, continent: 'north_america', path: 'web/global_adm2_2025_north_america.geojson' },
    { year: 2025, level: 'adm2', bytes: 700762, units: 1396, continent: 'oceania', path: 'web/global_adm2_2025_oceania.geojson' },
    { year: 2025, level: 'adm2', bytes: 3425, units: 7, continent: 'other', path: 'web/global_adm2_2025_other.geojson' },
    { year: 2025, level: 'adm2', bytes: 3499331, units: 8932, continent: 'south_america', path: 'web/global_adm2_2025_south_america.geojson' }
  ].map(function (r) {
    return {
      year: r.year,
      level: r.level,
      continent: r.continent || '',
      parquetPath: r.path,
      format: 'geojson',
      bytes: r.bytes,
      sha256: '',
      units: r.units || (!r.continent ? (ANCHOR_UNITS[r.year] || {})[r.level] : null)
    };
  });
  BUILTIN_GLOBAL.forEach(function (r) { rememberSize(r.parquetPath, r.bytes); });

  /* 内置事件库清单（真实数字，取自 data/events_summary.csv） */
  var BUILTIN_EVENTS = {
    total: 20006,
    datasets: 80,         // 公开事件数据集（events_summary.csv 中 events > 0 的数据集）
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
    if (row.bytes) sizeHtml = '<span class="nowrap">' + fmtBytes(row.bytes) + '</span>';
    else if (row.mb) sizeHtml = '<span class="nowrap">' + G.fmtMb(row.mb) + '</span>';
    else return '<span class="faint">—</span>';
    var eta = etaText(row.bytes || (row.mb ? row.mb * 1000000 : 0));
    if (eta) sizeHtml += '<div class="small faint eta" title="' + G.escapeHtml(tr('download.eta.title', null, '按 50 Mbps 估算')) + '">' +
      G.escapeHtml(tr('download.eta.approx', { value: eta }, '约 ' + eta)) + '</div>';
    return sizeHtml;
  }

  function downloadButton(row) {
    var path = row.zipPath;
    if (!path) {
      return '<span class="faint small">' + G.escapeHtml(tr('download.btn.unpackaged', null, '未打包')) + '</span>';
    }
    var url = downloadUrl(path);
    var size = row.bytes ? fmtBytes(row.bytes) : tr('download.download.unknownSize', null, 'unknown size');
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
          '<td class="num">' + (r.bytes ? fmtBytes(r.bytes) : '<span class="faint">—</span>') + '</td>' +
          '<td>' + shaCell(r, true) + '</td>' +
          '<td>' + gradeBadge('A') + '</td>' +
            '<td><a class="btn btn-sm" href="' + G.escapeHtml(downloadUrl(primaryPath)) +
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
              ? ' (' + (b === 0 ? '0 B' : fmtBytes(b)) + ')' : '';
            return '<a href="' + G.escapeHtml(downloadUrl(r.path)) + '" target="_blank" rel="noopener">' +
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
      node.title = tr('download.eta.title', null, 'Estimated at 50 Mbps');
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
        if (n) { parsed.push(n); rememberSize(n.zipPath, n.bytes); rememberSize('countries/' + n.iso3 + '.zip', n.bytes); }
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
  var RESEARCH_PATHS = {
    2000: ['global/2000/gtamap_adm0_2000.geoparquet', 'global/2000/gtamap_adm1_2000.geoparquet', 'global/2000/gtamap_adm2_2000.geoparquet'],
    2010: ['global/2010/gtamap_adm0_2010.geoparquet', 'global/2010/gtamap_adm1_2010.geoparquet', 'global/2010/gtamap_adm2_2010.geoparquet'],
    2020: ['global/2020/gtamap_adm0_2020.geoparquet', 'global/2020/gtamap_adm1_2020.geoparquet', 'global/2020/gtamap_adm2_2020.geoparquet'],
    2025: ['global/2025/gtamap_adm0_2025.geoparquet', 'global/2025/gtamap_adm1_2025.geoparquet', 'global/2025/gtamap_adm2_2025.geoparquet']
  };
  Object.keys(RESEARCH_BYTES).forEach(function (y) {
    RESEARCH_BYTES[y].forEach(function (b, i) { rememberSize(RESEARCH_PATHS[y][i], b); });
  });
  function simpleText(key, fallback) { return tr('simple.download.' + key, null, fallback); }
  function simpleLink(path, label, bytes, absolute) {
    var url = absolute || downloadUrl(path);
    var b = Number(bytes);
    var hasSize = isFinite(b) && b > 0;
    var meta = hasSize ? fmtBytes(b) : simpleText('sizeUnknown', 'Size unavailable');
    var eta = hasSize ? etaText(b) : '';
    var etaVal = eta ? (eta.charAt(0) === '<' ? eta : tr('download.eta.approx', { value: eta }, 'About ' + eta)) : '';
    var etaHtml = etaVal ? G.escapeHtml(tr('simple.download.etaAt50', { value: etaVal }, 'Estimated at 50 Mbps: ' + etaVal)) : '';
    var metaHtml = G.escapeHtml(meta) + (etaHtml ? ' · ' + etaHtml : '');
    return '<div class="file-row"><span><strong>' + G.escapeHtml(label) + '</strong> <span class="file-meta">· ' + metaHtml + '</span></span>' +
      '<a class="btn btn-sm" href="' + G.escapeHtml(url) + '" data-dl-link="' + G.escapeHtml(absolute || path) + '"' +
      (hasSize ? ' data-dl-bytes="' + Math.round(b) + '"' : '') +
      ' aria-label="' + G.escapeHtml(simpleText('download', 'Download') + ' ' + label) + '" download>' + G.escapeHtml(simpleText('download', 'Download')) + '</a></div>';
  }
  var REVISION_ADM1 = {
    2000: { url: 'https://github.com/ruiduobao/gtamap/releases/download/v1.1-adm1-erratum/gtamap_adm1_2000.geoparquet', bytes: 770861678, rows: 3471 },
    2010: { url: 'https://github.com/ruiduobao/gtamap/releases/download/v1.1-adm1-erratum/gtamap_adm1_2010.geoparquet', bytes: 834999274, rows: 3471 },
    2020: { url: 'https://github.com/ruiduobao/gtamap/releases/download/v1.1-adm1-erratum/gtamap_adm1_2020.geoparquet', bytes: 908435614, rows: 3462 },
    2025: { url: 'https://github.com/ruiduobao/gtamap/releases/download/v1.1-adm1-erratum/gtamap_adm1_2025.geoparquet', bytes: 1312946021, rows: 3478 }
  };
  function latestGlobalTarget(year, level) {
    var n = Number(String(level).slice(-1));
    if (level === 'adm1' && REVISION_ADM1[year]) {
      var rev = REVISION_ADM1[year];
      return {
        label: 'ADM1 first-level',
        url: rev.url, bytes: rev.bytes, rows: rev.rows,
        dataPath: rev.url, downloadName: rev.url.split('/').pop()
      };
    }
    var path = 'global/' + year + '/gtamap_' + level + '_' + year + '.geoparquet';
    if (String(year) === '2025' && level === 'adm1') path = 'global/2025/gtamap_adm1_2025.geoparquet';
    var bytes = RESEARCH_BYTES[year][n];
    rememberSize(path, bytes);
    return {
      label: (level === 'adm0' ? 'ADM0 country/territory' : level === 'adm1' ? 'ADM1 first-level' : level === 'adm2' ? 'ADM2 second-level' : level.toUpperCase()),
      url: R2_BASE + path, bytes: bytes, rows: null,
      dataPath: path, downloadName: path.split('/').pop()
    };
  }
  function renderSimpleGlobal() {
    var result = document.getElementById('simple-global-result');
    if (!result) return;
    var year = document.getElementById('simple-year').value;
    var level = document.getElementById('simple-level').value.toLowerCase();
    var t = latestGlobalTarget(year, level);
    var cta = document.getElementById('latest-main-cta');
    var meta = simpleText('latestLabel', 'Latest release file') + ' · ' + fmtBytes(t.bytes);
    if (t.rows) meta += ' · ' + G.fmtInt(t.rows);
    var html = '<div class="file-row"><span><strong>' + G.escapeHtml(t.label) + '</strong> <span class="file-meta">· ' +
      G.escapeHtml(meta) + '</span></span>' +
      '<a class="btn btn-primary btn-sm" href="' + G.escapeHtml(t.url) + '" data-dl-link="' + G.escapeHtml(t.dataPath) + '" data-dl-bytes="' + t.bytes + '" download="' + G.escapeHtml(t.downloadName) + '">' +
      G.escapeHtml(simpleText('download', 'Download')) + '</a></div>';
    result.innerHTML = html;
    if (cta) {
      cta.href = t.url;
      cta.setAttribute('download', t.downloadName);
      cta.setAttribute('data-dl-link', t.dataPath);
      cta.setAttribute('data-dl-bytes', String(t.bytes));
      cta.textContent = tr('simple.download.latestButton', null, 'Download latest GTAmap data');
    }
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
      var size = r.bytes ? fmtBytes(r.bytes) : simpleText('sizeUnknown', 'Size unavailable');
      if (state.source !== 'manifest' && r.bytes) size = simpleText('approx', 'Approx.') + ' ' + size;
      var path = r.zipPath || ('countries/' + r.iso3 + '.zip');
      var title = G.escapeHtml(name || r.iso3);
      if (/^[A-Z]{3}$/.test(r.iso3)) {
        title = '<a href="/countries/' + r.iso3.toLowerCase() + '/">' + title + ' · ' + G.escapeHtml(tr('simple.events.details', null, 'Details')) + '</a>';
      }
      return '<div class="file-row"><span><strong>' + title + '</strong> · ' + G.escapeHtml(r.iso3) + ' <span class="file-meta">· ZIP · ' + G.escapeHtml(size) + '</span></span><a class="btn btn-sm" href="' + G.escapeHtml(downloadUrl(path)) + '" data-dl-link="' + G.escapeHtml(path) + '" aria-label="' + G.escapeHtml(simpleText('download', 'Download') + ' ' + (name || r.iso3) + ' ' + r.iso3 + ' ZIP') + '" download>' + G.escapeHtml(simpleText('download', 'Download')) + '</a></div>';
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
    document.addEventListener('gtamap:langchange', function () {
      applyPageI18n();
      var c = document.getElementById('latest-main-cta'); if (c) c.textContent = tr('simple.download.latestButton', null, 'Download latest GTAmap data');
      renderSimpleGlobal(); renderSimpleCountries();
    });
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
    applyPageI18n();
    var ctaNode = document.getElementById('latest-main-cta');
    if (ctaNode) ctaNode.textContent = tr('simple.download.latestButton', null, 'Download latest GTAmap data');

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
          resolve(r && r.ok ? 'ok' : (r && (r.status === 404 || r.status === 410) ? 'missing' : 'unknown'));
        })
        .catch(function () {
          if (done) return;
          done = true; clearTimeout(timer);
          resolve('unknown');   /* 跨域 / 网络异常：不阻断下载，交给浏览器 */
        });
    });
  }

  function rewriteStaticLinks(scope) {
    var links = (scope || document).querySelectorAll('a[data-dl-path]');
    Array.prototype.forEach.call(links, function (a) {
      var p = a.getAttribute('data-dl-path');
      if (!p) return;
      a.setAttribute('href', downloadUrl(p));
      a.setAttribute('data-dl-link', p);
    });
  }

  function filenameFromPath(path) {
    var v = String(path || '').split('#')[0].split('?')[0];
    var seg = v.split('/');
    var name = seg[seg.length - 1] || 'download';
    try { return decodeURIComponent(name); } catch (e) { return name; }
  }
  function isNativeExt(path) {
    return /\.(zip|pmtiles|geoparquet|parquet|gpkg)$/i.test(normKey(path));
  }
  function isInlineExt(path) {
    return /\.(geojson|csv|json|md|txt|ris|bib|cff)$/i.test(normKey(path));
  }
  function triggerBlobDownload(blob, filename) {
    var objUrl = URL.createObjectURL(blob);
    var tmp = document.createElement('a');
    tmp.href = objUrl;
    tmp.download = filename || 'download';
    tmp.rel = 'noopener';
    tmp.style.display = 'none';
    document.body.appendChild(tmp);
    tmp.click();
    setTimeout(function () {
      try { tmp.remove(); URL.revokeObjectURL(objUrl); } catch (e) { /* ignore */ }
    }, 60000);
  }
  function blobDownload(a, url, path) {
    if (a.getAttribute('data-busy') === '1') return;
    var label = a.textContent;
    a.setAttribute('data-busy', '1');
    a.setAttribute('aria-busy', 'true');
    a.textContent = tr('download.guide.check.checking', null, 'Checking…');
    fetch(url, { credentials: 'omit', redirect: 'follow' })
      .then(function (resp) {
        if (!resp.ok) {
          var err = new Error('HTTP ' + resp.status);
          err.status = resp.status;
          throw err;
        }
        return resp.blob();
      })
      .then(function (blob) {
        triggerBlobDownload(blob, filenameFromPath(path));
      })
      .catch(function (err) {
        if (err && err.status) {
          a.setAttribute('data-probe', 'skip');
          showDownloadTrouble(path, url, false);
        } else {
          showDownloadTrouble(path, url, true);
        }
      })
      .then(function () {
        a.textContent = label;
        a.removeAttribute('aria-busy');
        a.removeAttribute('data-busy');
      });
  }

  function streamSave(a, url, path, filename) {
    if (typeof window.showSaveFilePicker !== 'function') return false;
    if (a.getAttribute('data-busy') === '1') return true;
    var label = a.textContent;
    a.setAttribute('data-busy', '1');
    a.setAttribute('aria-busy', 'true');
    a.textContent = tr('download.guide.check.checking', null, 'Checking…');
    var picker;
    try {
      picker = window.showSaveFilePicker({ suggestedName: filename });
    } catch (err) {
      a.textContent = label;
      a.removeAttribute('aria-busy');
      a.removeAttribute('data-busy');
      if (err && err.name === 'AbortError') return true;
      return false;
    }
    picker.then(function (handle) {
      return fetch(url, { credentials: 'omit', redirect: 'follow' }).then(function (resp) {
        if (!resp.ok) {
          var err = new Error('HTTP ' + resp.status);
          err.status = resp.status;
          throw err;
        }
        if (!resp.body) throw new Error('No response stream');
        return handle.createWritable().then(function (writable) {
          return resp.body.pipeTo(writable);
        });
      });
    }).catch(function (err) {
      if (err && err.name === 'AbortError') return;
      if (err && (err.status === 401 || err.status === 403 || err.status === 404 || err.status === 410)) {
        a.setAttribute('data-probe', 'skip');
        showDownloadTrouble(path, url, false);
      } else {
        showLargeNotice(url, path, knownSize(path, a), true);
      }
    }).then(function () {
      a.textContent = label;
      a.removeAttribute('aria-busy');
      a.removeAttribute('data-busy');
    });
    return true;
  }

  function showLargeNotice(url, path, size, failed) {
    var box = document.getElementById('dl-trouble-live');
    if (!box) return;
    var sizeTxt = (size !== null && isFinite(Number(size)) && Number(size) >= 0) ? fmtBytes(size) : '';
    var msg;
    if (failed) {
      msg = tr('download.trouble.largeFailed', null,
        'This file could not be prepared inside the browser' + (sizeTxt ? ' (' + sizeTxt + ')' : '') +
        '. Copy the direct URL below into a browser download manager or retry.');
    } else {
      msg = tr('download.trouble.largeInfo', null,
        'This file' + (sizeTxt ? ' (' + sizeTxt + ')' : '') +
        ' is too large to prepare inside the browser. Use the direct URL below with a browser download manager (right-click → Save Link As…), IDM, aria2 or curl -L -O; or choose the smaller Web GeoJSON / per-level files.');
    }
    box.hidden = false;
    box.innerHTML = '<div class="notice notice-info"><span class="notice-icon" aria-hidden="true">i</span><div>' +
      '<p><strong>' + G.escapeHtml(msg) + '</strong></p>' +
      '<p class="small muted" style="margin:0.5rem 0">' + G.escapeHtml(tr('download.trouble.directUrl', null, 'Direct URL:')) +
        ' <code>' + G.escapeHtml(url) + '</code></p>' +
      '<p style="margin:0.6rem 0 0"><button type="button" class="btn btn-sm" data-copy-text="' + G.escapeHtml(url) + '">' +
        G.escapeHtml(tr('download.trouble.copyLink', null, 'Copy direct link')) + '</button></p>' +
      '</div></div>';
    if (G.initCopyButtons) G.initCopyButtons(box);
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function initDownloadGuard() {
    document.addEventListener('click', function (e) {
      if (e.defaultPrevented || (e.button !== undefined && e.button !== 0) || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      var a = e.target && e.target.closest ? e.target.closest('a[data-dl-link]') : null;
      if (!a) return;
      if (a.getAttribute('data-fallback') === '1') return;
      var url = a.getAttribute('href');
      if (!url) return;
      var path = a.getAttribute('data-dl-link') || '';
      /* ZIP / PMTiles / Parquet: browser-native downloads (verified release objects);
         do not add a HEAD probe before the user's single GET. */
      if (isNativeExt(path)) return;
      e.preventDefault();
      var size = knownSize(path, a);
      if (size !== null && size <= BLOB_LIMIT) {
        blobDownload(a, url, path);
        return;
      }
      if (size !== null && size > BLOB_LIMIT) {
        if (streamSave(a, url, path, filenameFromPath(path))) return;
        showLargeNotice(url, path, size, false);
        return;
      }
      showLargeNotice(url, path, null, false);
    });
  }

  function showDownloadTrouble(path, url, network) {
    var box = document.getElementById('dl-trouble-live');
    if (!box) return;
    var isZip = /\.zip$/i.test(path || '');
    var isBig = /countries\//.test(path || '');
    box.hidden = false;
    var smallUrl = downloadUrl('events_summary.csv');
    var manifestUrl = downloadUrl('country_manifest.csv');
    var title = network
      ? tr('download.trouble.titleNetwork', null, 'The download could not be started')
      : tr('download.trouble.titleMissing', { path: G.escapeHtml(path || url) }, 'This file is not available: <code>' + G.escapeHtml(path || url) + '</code>');
    var intro = network
      ? tr('download.trouble.networkIntro', null, 'The browser could not fetch this file (network or cross-origin restriction). Check your connection and retry, or copy the direct URL below.')
      : tr('download.trouble.intro', null, 'The site returned HTTP 404. Possible causes and alternatives:');
    box.innerHTML = '<div class="notice notice-warn"><span class="notice-icon" aria-hidden="true">!</span><div>' +
      '<p><strong>' + title + '</strong></p>' +
      '<p>' + intro + '</p>' +
      (network ? '' : '<ul class="check-list">' +
      '<li><strong>' + tr('download.trouble.accessTitle', null, 'Check how you opened the page') + '</strong>: ' +
        tr('download.trouble.accessBody', null, 'Opening the page with file:// blocks local file requests. Use an HTTP server or the live site.') + '</li>' +
      '<li><strong>' + tr('download.trouble.smallTitle', null, 'Test a small file first') + '</strong>: ' +
        '<a href="' + G.escapeHtml(smallUrl) + '" data-dl-path="events_summary.csv" data-dl-link="events_summary.csv" download>events_summary.csv</a>' +
        tr('download.trouble.smallBody', null, ' (1.7 KB). If it downloads, the network works and the issue is specific to the missing file.') + '</li>' +
      (isBig ? '<li>' + tr('download.trouble.manifest', null, 'Check the ISO3 code in country_manifest.csv.') +
        ' <a href="' + G.escapeHtml(manifestUrl) + '" data-dl-path="country_manifest.csv" data-dl-link="country_manifest.csv" download>country_manifest.csv</a></li>' : '') +
      (isZip ? '<li>' + tr('download.trouble.resume', null, 'For large files, use a browser download manager or a retry-capable client; resume support depends on the server response.') + '</li>' : '') +
      '<li>' + tr('download.trouble.release', null, 'This file may not yet be part of the published release. See the release status table for alternatives.') + '</li>' +
      '<li>' + tr('download.trouble.feedback', null, 'Still stuck? Visit the feedback page and include the full direct link below.') + '</li>' +
      '</ul>') +
      '<p class="small muted" style="margin:0">' + G.escapeHtml(tr('download.trouble.directUrl', null, 'Direct URL:')) + ' <code>' + G.escapeHtml(url) + '</code></p>' +
      '<p style="margin:0.6rem 0 0"><button type="button" class="btn btn-sm" data-copy-text="' + G.escapeHtml(url) + '">' +
        G.escapeHtml(tr('download.trouble.copyLink', null, 'Copy direct link')) + '</button>' +
        (network ? '' : ' <button type="button" class="btn btn-sm" id="dl-retry">' +
          G.escapeHtml(tr('download.trouble.retry', null, 'Retry this file')) + '</button>') + '</p>' +
      '</div></div>';
    var retry = document.getElementById('dl-retry');
    if (retry) {
      retry.addEventListener('click', function () {
        var a = document.querySelector('a[data-dl-link="' + String(path || '').replace(/"/g, '\\"') + '"]');
        if (a) { a.removeAttribute('data-probe'); a.click(); }
        else { window.location.assign(url); }
      });
    }
    if (G.initCopyButtons) G.initCopyButtons(box);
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
    fileUrl: function (path) { return downloadUrl(path); },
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
      try { applyPageI18n(); } catch (e) { /* 忽略 */ }
      try { renderContinentPills(); } catch (e) { /* 忽略 */ }
      try { renderCountries(); } catch (e) { /* 忽略 */ }
      try { renderGlobal(); } catch (e) { /* 忽略 */ }
      try { renderEvents(); } catch (e) { /* 忽略 */ }
      try { renderSourceNotices(); } catch (e) { /* 忽略 */ }
      try { localizeStaticEta(); } catch (e) { /* 忽略 */ }
    });
  } catch (e) { /* 忽略 */ }
})();
