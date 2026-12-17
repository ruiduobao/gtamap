/* Home atlas hero i18n. Applies data-atlas-i18n / -html / -attr keys for the hero. */
(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : {});
  var doc = root.document;

  var TEXTS = {
    en: {
      'home.lede': 'See what a place looked like in a given year, where its boundary came from, and what changed — built for research, statistical alignment and mapping.',
      'home.communityCta': 'Community map editor',
      'home.mapCaption': 'Schematic global land outline from Natural Earth (public domain), for orientation only — not the 2025 ADM0 boundaries. Open the <a href="map.html">2025 map explorer →</a>',
      'home.anchorNote': {
        strong: 'Four global anchor years: 2000 / 2010 / 2020 / 2025.',
        text: ' The project focuses on 2000 onward, but observed snapshot years across all packages span 1986 (Norway) to 2026. Each country holds discrete observed years — many only 1–2 vintages, with gaps left unfilled — so check each country’s actual years before a cross-country annual comparison.'
      },
      'home.mapAlt': 'Schematic world land outline from Natural Earth (public domain) used as the homepage illustration; it is not the GTAmap 2025 administrative boundaries.'
    },
    zh: {
      'home.lede': '查看某地在特定年份的边界面貌、边界来源及其变化——服务于研究、统计口径对齐与制图。',
      'home.communityCta': '社区地图编辑器',
      'home.mapCaption': 'Natural Earth 公共领域全球陆地轮廓示意图，仅用于版面示意，不是 2025 年 ADM0 边界。打开 <a href="map.html">2025 地图浏览 →</a>',
      'home.anchorNote': {
        strong: '四个全球锚点年：2000 / 2010 / 2020 / 2025。',
        text: ' 项目着重 2000 年以来，但全部数据包的实际快照年份最早为 1986 年（挪威）、最晚到 2026 年。各国年份离散分布——许多包仅含 1–2 个版本，缺口不填补——跨国逐年比较前请先核对各国实际年份。'
      },
      'home.mapAlt': 'Natural Earth 公共领域全球陆地轮廓示意图，用作首页配图；并非 GTAmap 2025 年行政区划边界。'
    },
    ja: {
      'home.lede': 'ある場所が特定の年にどのような境界だったか、その出典、そして何が変わったかを、研究・統計の整合・地図作成のためにご覧いただけます。',
      'home.communityCta': 'コミュニティ地図エディター',
      'home.mapCaption': 'Natural Earth（パブリックドメイン）の世界の陸地輪郭の模式図で、紙面用のイメージであり 2025 年の ADM0 境界ではありません。<a href="map.html">2025 年地図ビューアー →</a>',
      'home.anchorNote': {
        strong: '世界基準年は 2000 / 2010 / 2020 / 2025 の 4 つ。',
        text: ' プロジェクトは2000年以降を重視していますが、全パッケージの実際のスナップショット年は1986年（ノルウェー）から2026年まで及びます。各国の観測年は離散的で、1〜2年版しかない国も多く、欠落年は補いません。国をまたぐ年次比較の前に各国の実際の年を確認してください。'
      },
      'home.mapAlt': 'Natural Earth（パブリックドメイン）の世界陸地輪郭模式図で、ホームページ用の挿絵です。GTAmap 2025 年の行政界ではありません。'
    },
    fr: {
      'home.lede': 'Voyez à quoi ressemblait un lieu une année donnée, d’où vient sa limite et ce qui a changé — pour la recherche, l’alignement statistique et la cartographie.',
      'home.communityCta': 'Éditeur de carte communautaire',
      'home.mapCaption': 'Contour schématique des terres mondiales issu de Natural Earth (domaine public), pour l’illustration uniquement — pas les limites ADM0 2025. Ouvrir l’<a href="map.html">explorateur cartographique 2025 →</a>',
      'home.anchorNote': {
        strong: 'Quatre années de référence mondiales : 2000 / 2010 / 2020 / 2025.',
        text: ' Le projet met l’accent sur 2000 et après, mais les années d’instantané réellement observées dans tous les paquets vont de 1986 (Norvège) à 2026. Chaque pays possède des années d’observation discrètes — beaucoup seulement 1 à 2 versions, sans combler les lacunes ; vérifiez les années réelles de chaque pays avant une comparaison annuelle entre pays.'
      },
      'home.mapAlt': 'Contour schématique des terres mondiales issu de Natural Earth (domaine public), utilisé comme illustration d’accueil ; ce ne sont pas les limites administratives GTAmap 2025.'
    },
    ko: {
      'home.lede': '특정 연도에 한 지역의 경계가 어땠는지, 그 출처는 무엇인지, 무엇이 바뀌었는지 확인하세요 — 연구, 통계 정합, 지도 제작을 위해 제공합니다.',
      'home.communityCta': '커뮤니티 지도 편집기',
      'home.mapCaption': 'Natural Earth(퍼블릭 도메인)의 세계 육지 윤곽 개략도로, 홈페이지 삽화용이며 2025년 ADM0 경계가 아닙니다. <a href="map.html">2025 지도 탐색기 →</a>',
      'home.anchorNote': {
        strong: '전 세계 기준연도 4개: 2000 / 2010 / 2020 / 2025.',
        text: ' 프로젝트는 2000년 이후에 중점을 두지만, 전체 패키지의 실제 스냅샷 연도는 1986년(노르웨이)부터 2026년까지입니다. 각 국가의 관측 연도는 불연속적이며, 1~2개 버전만 있는 국가도 많고 빈 연도는 채우지 않습니다. 국가 간 연도별 비교 전에 각국의 실제 연도를 확인하세요.'
      },
      'home.mapAlt': 'Natural Earth(퍼블릭 도메인) 세계 육지 윤곽 개략도로 홈페이지 삽화에 사용되며, GTAmap 2025년 행정 경계가 아닙니다.'
    },
    pt: {
      'home.lede': 'Veja como um lugar era em determinado ano, de onde veio sua delimitação e o que mudou — para pesquisa, alinhamento estatístico e mapeamento.',
      'home.communityCta': 'Editor de mapas comunitário',
      'home.mapCaption': 'Contorno esquemático das terras globais da Natural Earth (domínio público), apenas ilustrativo — não são os limites ADM0 de 2025. Abrir o <a href="map.html">explorador de mapas de 2025 →</a>',
      'home.anchorNote': {
        strong: 'Quatro anos de referência globais: 2000 / 2010 / 2020 / 2025.',
        text: ' O projeto concentra-se em 2000 em diante, mas os anos de instantâneo realmente observados em todos os pacotes vão de 1986 (Noruega) a 2026. Cada país tem anos observados discretos — muitos apenas 1–2 versões, sem preencher lacunas —, então verifique os anos reais de cada país antes de uma comparação anual entre países.'
      },
      'home.mapAlt': 'Contorno esquemático das terras globais da Natural Earth (domínio público) usado como ilustração da página inicial; não são os limites administrativos GTAmap de 2025.'
    },
    de: {
      'home.lede': 'Sehen Sie, wie ein Ort in einem bestimmten Jahr aussah, woher seine Grenze stammt und was sich geändert hat — für Forschung, statistische Abstimmung und Kartierung.',
      'home.communityCta': 'Community-Karteneditor',
      'home.mapCaption': 'Schematische globale Landumrisse von Natural Earth (gemeinfrei), nur zur Veranschaulichung — nicht die ADM0-Grenzen 2025. <a href="map.html">Kartenexplorer 2025 öffnen →</a>',
      'home.anchorNote': {
        strong: 'Vier globale Referenzjahre: 2000 / 2010 / 2020 / 2025.',
        text: ' Der Schwerpunkt des Projekts liegt ab 2000, doch die tatsächlich beobachteten Snapshot-Jahre aller Pakete reichen von 1986 (Norwegen) bis 2026. Jedes Land hat diskrete Beobachtungsjahre — viele nur 1–2 Versionen, Lücken bleiben ungefüllt; prüfen Sie vor einem länderübergreifenden Jahresvergleich die tatsächlichen Jahre jedes Landes.'
      },
      'home.mapAlt': 'Schematische Welt-Landumrisse von Natural Earth (gemeinfrei) als Startseiten-Illustration; es sind nicht die GTAmap-Verwaltungsgrenzen 2025.'
    },
    hi: {
      'home.lede': 'देखें कि किसी स्थान की सीमा किसी वर्ष कैसी थी, वह कहाँ से आई और क्या बदला — शोध, सांख्यिकीय तुलना और मानचित्रण के लिए।',
      'home.communityCta': 'समुदाय मानचित्र संपादक',
      'home.mapCaption': 'Natural Earth (सार्वजनिक डोमेन) की वैश्विक भूमि रूपरेखा का योजनात्मक चित्र, केवल संकेतार्थ — यह 2025 ADM0 सीमाएँ नहीं हैं। <a href="map.html">2025 मानचित्र अन्वेषक खोलें →</a>',
      'home.anchorNote': {
        strong: 'चार वैश्विक आधार वर्ष: 2000 / 2010 / 2020 / 2025।',
        text: ' परियोजना का ज़ोर 2000 के बाद पर है, लेकिन सभी पैकेजों के वास्तविक स्नैपशॉट वर्ष 1986 (नॉर्वे) से 2026 तक फैले हैं। प्रत्येक देश के अवलोकित वर्ष असंतत हैं — कई में केवल 1–2 संस्करण, और अंतराल नहीं भरे जाते — इसलिए देशों के बीच वार्षिक तुलना से पहले हर देश के वास्तविक वर्ष जाँचें।'
      },
      'home.mapAlt': 'Natural Earth (सार्वजनिक डोमेन) की वैश्विक भूमि रूपरेखा का योजनात्मक चित्र, होमपेज चित्रण हेतु; यह GTAmap 2025 प्रशासनिक सीमाएँ नहीं हैं।'
    },
    es: {
      'home.lede': 'Mira cómo era un lugar en un año concreto, de dónde procede su límite y qué cambió, para investigación, alineación estadística y cartografía.',
      'home.communityCta': 'Editor de mapas comunitario',
      'home.mapCaption': 'Contorno esquemático de las tierras globales de Natural Earth (dominio público), solo ilustrativo — no son los límites ADM0 de 2025. Abrir el <a href="map.html">explorador de mapas de 2025 →</a>',
      'home.anchorNote': {
        strong: 'Cuatro años de referencia globales: 2000 / 2010 / 2020 / 2025.',
        text: ' El proyecto se centra en 2000 en adelante, pero los años de instantánea realmente observados en todos los paquetes van de 1986 (Noruega) a 2026. Cada país tiene años observados discretos — muchos solo 1–2 versiones, sin rellenar huecos —, así que comprueba los años reales de cada país antes de una comparación anual entre países.'
      },
      'home.mapAlt': 'Contorno esquemático de las tierras globales de Natural Earth (dominio público) usado como ilustración de portada; no son los límites administrativos de GTAmap 2025.'
    }
  };

  /* Homepage data corrections (published v1.1 figures, verified 2026-12-15). */
  var SITE_COPY = {
    en: {
      'home.scaleNote': 'Scale: 297 published resources totalling about 43.0 GB (244 country/region packages, 12 global GeoParquet files, 15 GeoJSON previews, 17 PMTiles and 9 other release files: event tables, indexes and manifests). Country packages range from 12.9 KB to 7.35 GB; each item shows its actual size and estimated download time.',
      'home.coverageNote': "Coverage is uneven: 1986–2026 is the union of observed snapshot years across all packages (Norway starts in 1986), while the project focuses on 2000 onward. By package union, 89 of 244 packages have a single snapshot year and 173 have only 1–2; only five exceed 26 years. Years are discrete and gaps are not filled; check the download guide before cross-country annual analysis.",
      'footer.tagline': 'Global multi-year administrative divisions (focus 2000 onward; observed years 1986–2026 overall). Primarily ADM0–ADM2 with actual coverage varying by country/region and year; China additionally has ADM3. Per-feature provenance, event-driven.',
      'home.metaDesc': 'GTAmap v1.1 provides global administrative-division time series: 244 country/region packages, primarily ADM0–ADM2 with actual coverage varying by country/region and year (China additionally has ADM3), and 20,006 documented change events. The project focuses on 2000 onward; observed snapshot years across all packages span 1986–2026, countries hold discrete years, and the four global anchor years are 2000, 2010, 2020 and 2025.',
      'home.chnStep1': 'Download the <a href="download.html">China package</a> (<code>data/countries/CHN.zip</code>, 2,472,040,215 bytes ≈ 2.30 GiB); the ZIP holds 7 flat files: <code>CHN_adm0_timeseries.parquet</code>–<code>CHN_adm3_timeseries.parquet</code>, <code>CHN_timeline_events.csv</code>, <code>CHN_south_china_sea_claim_line.gpkg</code> and <code>README.txt</code> — the README lists row counts and fields.',
      'home.chnTip1': 'CHN.zip (2.30 GiB; 2,472,040,215 bytes): ADM0–ADM3, 27 years (2000–2026), 408 events with approval references, plus one South China Sea claim-line GPKG.'
    },
    zh: {
      'home.scaleNote': '规模：297 项已发布资源，合计约 43.0 GB（244 个国家/区域包、12 个全球 GeoParquet、15 个 GeoJSON 预览文件、17 个 PMTiles 和 9 个其他发布文件：事件表、索引和清单）。国家包从 12.9 KB 到 7.35 GB；每项均标注实测体积与预计下载时间。',
      'home.coverageNote': "年份覆盖并不均匀：1986–2026 是全部数据包实际快照年份的并集（挪威从 1986 年起），项目着重 2000 年以来；按包并集计，244 个包中 89 个仅有单年快照，173 个仅含 1–2 个快照年份，只有 5 个超过 26 年。年份离散、缺口不填补；跨国逐年分析前请先查看下载指南。",
      'footer.tagline': '全球多年度行政区划（着重 2000 年以来；全包实际观察年份 1986–2026）。以 ADM0–ADM2 为主，实际覆盖因国家/地区和年份而异（中国另有 ADM3）；逐要素来源与事件驱动。',
      'home.metaDesc': 'GTAmap v1.1 提供全球行政区划时间序列：244 个国家/区域包，以 ADM0–ADM2 为主（实际覆盖因国家/地区和年份而异；中国另有 ADM3），以及 20,006 条有据可查的变更事件。项目着重 2000 年以来；全部数据包的实际观察年份跨度为 1986–2026，各国年份离散分布，四个全球锚点年为 2000、2010、2020、2025。',
      'home.chnStep1': '下载<a href="download.html">中国包</a>（<code>data/countries/CHN.zip</code>，2,472,040,215 字节，约 2.30 GiB）；ZIP 内含 7 个根目录文件：<code>CHN_adm0_timeseries.parquet</code>–<code>CHN_adm3_timeseries.parquet</code>、<code>CHN_timeline_events.csv</code>、<code>CHN_south_china_sea_claim_line.gpkg</code> 和 <code>README.txt</code>；<code>README.txt</code> 写明每个文件的行数与字段。',
      'home.chnTip1': '<code>CHN.zip</code>（2.30 GiB；2,472,040,215 字节）：ADM0–ADM3 四级，2000–2026 共 27 年，含 408 条带批准文号的事件；另附南海断续线 GPKG。'
    },
    ja: {
      'home.scaleNote': '規模：公開リソース297件、合計約43.0 GB（国・地域パッケージ244件、全球GeoParquet 12件、GeoJSONプレビュー15件、PMTiles 17件、その他リリースファイル9件：イベント表・索引・マニフェスト）。国別パッケージは12.9 KB～7.35 GBで、各項目に実測サイズと所要時間の目安を表示します。',
      'home.coverageNote': "年次カバレッジには偏りがあります。1986–2026年は全パッケージの実際のスナップショット年の和集合で（ノルウェーは1986年開始）、プロジェクトは2000年以降を重視しています。パッケージ単位の和集合で、244パッケージ中89件は単一スナップショット年のみ、173件は1～2年のみで、26年を超えるのは5件です。年は離散的で欠落年は補いません。国横断分析の前にダウンロードガイドをご確認ください。",
      'footer.tagline': '世界の多年度行政区分（2000年以降を重視、全パッケージの実際の観測年は1986–2026）。主にADM0～ADM2で、実際の収録範囲は国・地域や年によって異なります（中国にはADM3もあり）。フィーチャ単位の出典、イベント駆動。',
      'home.metaDesc': 'GTAmap v1.1 は世界の行政区分時系列を提供します。国・地域パッケージ244件、主にADM0～ADM2（実際の収録範囲は国・地域や年によって異なり、中国にはADM3もあり）、記録された変更イベント20,006件を収録。プロジェクトは2000年以降を重視していますが、全パッケージの実際の観測年は1986–2026年に及び、各国の年は連続せず離散的に存在します。世界基準年は2000 / 2010 / 2020 / 2025です。',
      'home.chnStep1': '<a href="download.html">中国パッケージ</a>（<code>data/countries/CHN.zip</code>、2,472,040,215 バイト、約 2.30 GiB）をダウンロードします。ZIP には 7 つの直下ファイル（<code>CHN_adm0_timeseries.parquet</code>～<code>CHN_adm3_timeseries.parquet</code>、<code>CHN_timeline_events.csv</code>、<code>CHN_south_china_sea_claim_line.gpkg</code>、<code>README.txt</code>）が入り、<code>README.txt</code> に行数とフィールドが記載されています。',
      'home.chnTip1': '<code>CHN.zip</code>（2.30 GiB、2,472,040,215 バイト）：ADM0～ADM3、2000～2026年の27年分、承認文書番号付きイベント408件を収録。南シナ海主張線のGPKGも1点付属します。'
    },
    fr: {
      'home.scaleNote': 'Échelle : 297 ressources publiées pour environ 43,0 Go (244 paquets pays/régions, 12 GeoParquet mondiaux, 15 aperçus GeoJSON, 17 PMTiles et 9 autres fichiers de publication : tables d’événements, index et manifestes). Les paquets varient de 12,9 Ko à 7,35 Go ; chaque élément indique sa taille réelle et le temps de téléchargement estimé.',
      'home.coverageNote': "La couverture est inégale : 1986–2026 est l’union des années d’instantané réellement observées dans tous les paquets (la Norvège commence en 1986), tandis que le projet met l’accent sur 2000 et après. Par union des paquets, 89 des 244 paquets n’ont qu’une année d’instantané et 173 n’en ont que 1 à 2 ; seuls cinq dépassent 26 ans. Les années sont discrètes et les lacunes ne sont pas comblées ; consultez le guide de téléchargement avant une analyse annuelle transnationale.",
      'footer.tagline': 'Divisions administratives mondiales pluriannuelles (accent sur 2000 et après ; années observées 1986–2026 au total). Principalement ADM0–ADM2, couverture réelle variable selon le pays/la région et l’année (la Chine comporte en outre ADM3) ; provenance par entité, piloté par les événements.',
      'home.metaDesc': 'GTAmap v1.1 fournit des séries temporelles de divisions administratives mondiales : 244 paquets pays/régions, principalement ADM0–ADM2 (couverture réelle variable selon le pays/la région et l’année ; la Chine comporte en outre ADM3) et 20 006 événements de changement documentés. Le projet met l’accent sur 2000 et après ; les années réellement observées dans l’ensemble des paquets vont de 1986 à 2026, les pays ont des années discrètes et les quatre années de référence mondiales sont 2000, 2010, 2020 et 2025.',
      'home.chnStep1': 'Téléchargez le <a href="download.html">paquet Chine</a> (<code>data/countries/CHN.zip</code>, 2,472,040,215 octets ≈ 2.30 GiB) ; le ZIP contient 7 fichiers à la racine : <code>CHN_adm0_timeseries.parquet</code> à <code>CHN_adm3_timeseries.parquet</code>, <code>CHN_timeline_events.csv</code>, <code>CHN_south_china_sea_claim_line.gpkg</code> et <code>README.txt</code> — le README indique le nombre de lignes et les champs.',
      'home.chnTip1': '<code>CHN.zip</code> (2.30 GiB ; 2,472,040,215 octets) : ADM0 à ADM3, 27 années (2000–2026), 408 événements avec références aux actes d’approbation, plus un GPKG de la ligne de revendication en mer de Chine méridionale.'
    },
    ko: {
      'home.scaleNote': '규모: 공개 리소스 297개, 총 약 43.0GB(국가·지역 패키지 244개, 글로벌 GeoParquet 12개, GeoJSON 미리보기 15개, PMTiles 17개, 기타 릴리스 파일 9개: 이벤트 표, 인덱스, 매니페스트). 국가 패키지는 12.9KB~7.35GB이며 각 항목에 실제 크기와 예상 다운로드 시간이 표시됩니다.',
      'home.coverageNote': "연도 범위는 고르지 않습니다. 1986–2026은 전체 패키지의 실제 스냅샷 연도를 합친 범위(노르웨이는 1986년 시작)이며 프로젝트는 2000년 이후에 중점을 둡니다. 패키지별 합집합 기준으로 244개 중 89개는 단일 스냅샷 연도만, 173개는 1–2개 연도만 있으며 26년을 넘는 것은 5개뿐입니다. 연도는 불연속적이며 빈 연도는 채우지 않습니다. 국가 간 연간 분석 전에 다운로드 안내를 확인하세요.",
      'footer.tagline': '전 세계 다년도 행정구역(2000년 이후 중심, 전체 패키지 실제 관측 연도 1986–2026). 주로 ADM0–ADM2이며 실제 포함 범위는 국가/지역과 연도에 따라 다릅니다(중국에는 ADM3도 있음). 피처별 출처, 이벤트 기반.',
      'home.metaDesc': 'GTAmap v1.1은 전 세계 행정구역 시계열을 제공합니다. 국가/지역 패키지 244개, 주로 ADM0–ADM2(실제 포함 범위는 국가/지역과 연도에 따라 다르며 중국에는 ADM3도 있음), 문서화된 변경 이벤트 20,006건을 담고 있습니다. 프로젝트는 2000년 이후에 중점을 두지만, 전체 패키지의 실제 관측 연도는 1986–2026년이며 각 국가의 연도는 불연속적으로 존재합니다. 전 세계 기준연도는 2000, 2010, 2020, 2025년입니다.',
      'home.chnStep1': '<a href="download.html">중국 패키지</a>(<code>data/countries/CHN.zip</code>, 2,472,040,215바이트 ≈ 2.30 GiB)를 내려받습니다. ZIP에는 최상위 파일 7개(<code>CHN_adm0_timeseries.parquet</code>~<code>CHN_adm3_timeseries.parquet</code>, <code>CHN_timeline_events.csv</code>, <code>CHN_south_china_sea_claim_line.gpkg</code>, <code>README.txt</code>)가 들어 있으며, <code>README.txt</code>에 행 수와 필드가 적혀 있습니다.',
      'home.chnTip1': '<code>CHN.zip</code>(2.30 GiB, 2,472,040,215바이트): ADM0–ADM3, 2000–2026년 27개 연도, 승인 문서 번호가 포함된 이벤트 408건과 남중국해 주장선 GPKG 1개가 들어 있습니다.'
    },
    pt: {
      'home.scaleNote': 'Escala: 297 recursos publicados, no total cerca de 43,0 GB (244 pacotes de países/regiões, 12 GeoParquet globais, 15 prévias GeoJSON, 17 PMTiles e 9 outros arquivos de publicação: tabelas de eventos, índices e manifestos). Os pacotes variam de 12,9 KB a 7,35 GB; cada item informa o tamanho real e o tempo estimado de download.',
      'home.coverageNote': "A cobertura é desigual: 1986–2026 é a união dos anos de instantâneo realmente observados em todos os pacotes (a Noruega começa em 1986), enquanto o projeto concentra-se em 2000 em diante. Pela união dos pacotes, 89 dos 244 pacotes têm apenas um ano de instantâneo e 173 têm apenas 1–2; somente cinco ultrapassam 26 anos. Os anos são discretos e as lacunas não são preenchidas; consulte o guia de downloads antes de uma análise anual entre países.",
      'footer.tagline': 'Divisões administrativas globais plurianuais (foco em 2000 em diante; anos observados 1986–2026 no total). Principalmente ADM0–ADM2, com cobertura real variando por país/região e ano (a China inclui ainda ADM3); proveniência por feição, orientado a eventos.',
      'home.metaDesc': 'O GTAmap v1.1 fornece séries temporais globais de divisões administrativas: 244 pacotes de países/regiões, principalmente ADM0–ADM2 (cobertura real variando por país/região e ano; a China inclui ainda ADM3) e 20.006 eventos de mudança documentados. O projeto concentra-se em 2000 em diante; os anos realmente observados nos pacotes variam de 1986 a 2026, os países têm anos discretos e os quatro anos de referência globais são 2000, 2010, 2020 e 2025.',
      'home.chnStep1': 'Descarregue o <a href="download.html">pacote da China</a> (<code>data/countries/CHN.zip</code>, 2,472,040,215 bytes ≈ 2.30 GiB); o ZIP contém 7 arquivos na raiz: <code>CHN_adm0_timeseries.parquet</code>–<code>CHN_adm3_timeseries.parquet</code>, <code>CHN_timeline_events.csv</code>, <code>CHN_south_china_sea_claim_line.gpkg</code> e <code>README.txt</code> — o README indica o número de linhas e os campos.',
      'home.chnTip1': '<code>CHN.zip</code> (2.30 GiB; 2,472,040,215 bytes): ADM0–ADM3, 27 anos (2000–2026), 408 eventos com referências aos atos de aprovação e um GPKG da linha de reivindicação no Mar do Sul da China.'
    },
    de: {
      'home.scaleNote': 'Umfang: 297 veröffentlichte Ressourcen mit insgesamt etwa 43,0 GB (244 Länder-/Regionspakete, 12 globale GeoParquet-Dateien, 15 GeoJSON-Vorschauen, 17 PMTiles und 9 weitere Release-Dateien: Ereignistabellen, Indizes und Manifeste). Länderpakete reichen von 12,9 KB bis 7,35 GB; jedes Element nennt seine tatsächliche Größe und die geschätzte Downloadzeit.',
      'home.coverageNote': "Die Abdeckung ist ungleichmäßig: 1986–2026 ist die Vereinigung der tatsächlich beobachteten Snapshot-Jahre aller Pakete (Norwegen beginnt 1986), während der Schwerpunkt des Projekts ab 2000 liegt. Nach Paket-Vereinigung haben 89 von 244 Paketen nur ein Snapshot-Jahr und 173 nur 1–2; nur fünf überschreiten 26 Jahre. Jahre sind diskret und Lücken bleiben ungefüllt; prüfen Sie vor länderübergreifenden Jahresanalysen den Download-Leitfaden.",
      'footer.tagline': 'Globale mehrjährige Verwaltungsgliederungen (Schwerpunkt ab 2000; beobachtete Jahre insgesamt 1986–2026). Überwiegend ADM0–ADM2, tatsächliche Abdeckung variiert je nach Land/Region und Jahr (China umfasst zusätzlich ADM3); Provenienz je Feature, ereignisbasiert.',
      'home.metaDesc': 'GTAmap v1.1 bietet globale Zeitreihen administrativer Gliederungen: 244 Länder-/Regionspakete, überwiegend ADM0–ADM2 (tatsächliche Abdeckung variiert je nach Land/Region und Jahr; China umfasst zusätzlich ADM3) und 20.006 dokumentierte Änderungsereignisse. Der Schwerpunkt des Projekts liegt ab 2000; die tatsächlich beobachteten Jahre aller Pakete reichen von 1986 bis 2026, die Länder haben diskrete Jahre, und die vier globalen Referenzjahre sind 2000, 2010, 2020 und 2025.',
      'home.chnStep1': 'Laden Sie das <a href="download.html">China-Paket</a> herunter (<code>data/countries/CHN.zip</code>, 2,472,040,215 Bytes ≈ 2.30 GiB); das ZIP enthält 7 Dateien auf der obersten Ebene: <code>CHN_adm0_timeseries.parquet</code>–<code>CHN_adm3_timeseries.parquet</code>, <code>CHN_timeline_events.csv</code>, <code>CHN_south_china_sea_claim_line.gpkg</code> und <code>README.txt</code> — die README nennt Zeilenzahlen und Felder.',
      'home.chnTip1': '<code>CHN.zip</code> (2.30 GiB; 2,472,040,215 Bytes): ADM0–ADM3, 27 Jahre (2000–2026), 408 Ereignisse mit Verweisen auf Genehmigungsdokumente sowie eine GPKG-Datei zur Anspruchslinie im Südchinesischen Meer.'
    },
    hi: {
      'home.scaleNote': 'आकार: 297 प्रकाशित संसाधन, कुल लगभग 43.0 GB (244 देश/क्षेत्र पैकेज, 12 वैश्विक GeoParquet फ़ाइलें, 15 GeoJSON पूर्वावलोकन, 17 PMTiles और 9 अन्य रिलीज़ फ़ाइलें: घटना तालिकाएँ, इंडेक्स और मैनिफ़ेस्ट)। देश पैकेज 12.9 KB से 7.35 GB तक हैं; हर आइटम वास्तविक आकार और अनुमानित डाउनलोड समय दिखाता है।',
      'home.coverageNote': "कवरेज असमान है: 1986–2026 सभी पैकेजों के वास्तविक स्नैपशॉट वर्षों का संघ है (नॉर्वे 1986 से शुरू), जबकि परियोजना का ज़ोर 2000 के बाद पर है। पैकेज-संघ के अनुसार 244 में से 89 पैकेजों में केवल एक स्नैपशॉट वर्ष है और 173 में केवल 1–2; केवल पाँच 26 वर्ष से अधिक हैं। वर्ष असंतत हैं और अंतराल नहीं भरे जाते; देशों के बीच वार्षिक विश्लेषण से पहले डाउनलोड मार्गदर्शिका देखें।",
      'footer.tagline': 'वैश्विक बहुवर्षीय प्रशासनिक प्रभाग (2000 के बाद पर ज़ोर; कुल मिलाकर अवलोकित वर्ष 1986–2026)। मुख्यतः ADM0–ADM2, वास्तविक कवरेज देश/क्षेत्र और वर्ष के अनुसार भिन्न (चीन में ADM3 भी है); प्रति-फ़ीचर स्रोत, घटना-आधारित।',
      'home.metaDesc': 'GTAmap v1.1 वैश्विक प्रशासनिक-प्रभाग समय-श्रृंखलाएँ प्रदान करता है: 244 देश/क्षेत्र पैकेज, मुख्यतः ADM0–ADM2 (वास्तविक कवरेज देश/क्षेत्र और वर्ष के अनुसार भिन्न; चीन में ADM3 भी है) और 20,006 दर्ज परिवर्तन घटनाएँ। परियोजना का ज़ोर 2000 के बाद पर है; सभी पैकेजों के वास्तविक अवलोकित वर्ष 1986–2026 तक फैले हैं, देशों के वर्ष अलग-अलग/असंतत हैं, और चार वैश्विक आधार वर्ष 2000, 2010, 2020, 2025 हैं।',
      'home.chnStep1': '<a href="download.html">चीन पैकेज</a> डाउनलोड करें (<code>data/countries/CHN.zip</code>, 2,472,040,215 बाइट्स ≈ 2.30 GiB); ZIP में शीर्ष स्तर की 7 फ़ाइलें हैं: <code>CHN_adm0_timeseries.parquet</code>–<code>CHN_adm3_timeseries.parquet</code>, <code>CHN_timeline_events.csv</code>, <code>CHN_south_china_sea_claim_line.gpkg</code> और <code>README.txt</code> — README में प्रत्येक फ़ाइल की पंक्ति-संख्या और फ़ील्ड दर्ज हैं।',
      'home.chnTip1': '<code>CHN.zip</code> (2.30 GiB; 2,472,040,215 बाइट्स): ADM0–ADM3, 27 वर्ष (2000–2026), अनुमोदन-संदर्भ वाले 408 घटनाक्रम और दक्षिण चीन सागर दावा-रेखा की एक GPKG फ़ाइल।'
    },
    es: {
      'home.scaleNote': 'Escala: 297 recursos publicados, en total unos 43,0 GB (244 paquetes de países/regiones, 12 GeoParquet globales, 15 vistas previas GeoJSON, 17 PMTiles y 9 archivos adicionales de publicación: tablas de eventos, índices y manifiestos). Los paquetes van de 12,9 KB a 7,35 GB; cada elemento indica su tamaño real y el tiempo estimado de descarga.',
      'home.coverageNote': "La cobertura es desigual: 1986–2026 es la unión de los años de instantánea realmente observados en todos los paquetes (Noruega empieza en 1986), mientras que el proyecto se centra en 2000 en adelante. Por unión de paquetes, 89 de los 244 paquetes tienen un solo año de instantánea y 173 tienen solo 1–2; únicamente cinco superan 26 años. Los años son discretos y los huecos no se rellenan; consulte la guía de descarga antes de un análisis anual entre países.",
      'footer.tagline': 'Divisiones administrativas globales plurianuales (énfasis en 2000 en adelante; años observados 1986–2026 en total). Principalmente ADM0–ADM2, con cobertura real variable según el país/región y el año (China incluye además ADM3); procedencia por entidad, basado en eventos.',
      'home.metaDesc': 'GTAmap v1.1 ofrece series temporales globales de divisiones administrativas: 244 paquetes de países/regiones, principalmente ADM0–ADM2 (la cobertura real varía según el país/región y el año; China incluye además ADM3) y 20.006 eventos de cambio documentados. El proyecto se centra en 2000 en adelante; los años realmente observados en todos los paquetes abarcan de 1986 a 2026, los países tienen años discretos y los cuatro años de referencia globales son 2000, 2010, 2020 y 2025.',
      'home.chnStep1': 'Descargue el <a href="download.html">paquete de China</a> (<code>data/countries/CHN.zip</code>, 2,472,040,215 bytes ≈ 2.30 GiB); el ZIP contiene 7 archivos en la raíz: <code>CHN_adm0_timeseries.parquet</code>–<code>CHN_adm3_timeseries.parquet</code>, <code>CHN_timeline_events.csv</code>, <code>CHN_south_china_sea_claim_line.gpkg</code> y <code>README.txt</code>: el README indica el número de filas y los campos.',
      'home.chnTip1': '<code>CHN.zip</code> (2.30 GiB; 2,472,040,215 bytes): ADM0–ADM3, 27 años (2000–2026), 408 eventos con referencias a documentos de aprobación y un GPKG de la línea de reclamación del mar de China Meridional.'
    }
  };

  Object.keys(SITE_COPY).forEach(function (lang) {
    if (!TEXTS[lang]) return;
    Object.keys(SITE_COPY[lang]).forEach(function (key) { TEXTS[lang][key] = SITE_COPY[lang][key]; });
  });

  var LANGS = ['en', 'zh', 'ja', 'fr', 'ko', 'pt', 'de', 'hi', 'es'];
  var DEFAULT_LANG = 'en';

  function normalizeLang(raw) {
    if (typeof raw !== 'string') return '';
    var base = raw.toLowerCase().replace(/_/g, '-').split('-')[0];
    return base && Object.prototype.hasOwnProperty.call(TEXTS, base) ? base : '';
  }

  function detectLang() {
    var site = root.GTAMAP_I18N;
    if (site && typeof site.getLang === 'function') {
      try {
        var siteLang = normalizeLang(site.getLang());
        if (siteLang) return siteLang;
      } catch (e) { /* ignore */ }
    }
    try {
      var docLang = normalizeLang(doc && doc.documentElement && doc.documentElement.lang);
      if (docLang) return docLang;
    } catch (e2) { /* ignore */ }
    try {
      var nav = root.navigator || {};
      var list = (nav.languages && nav.languages.length) ? nav.languages : [nav.language || ''];
      for (var i = 0; i < list.length; i++) {
        var nl = normalizeLang(list[i]);
        if (nl) return nl;
      }
    } catch (e3) { /* ignore */ }
    return DEFAULT_LANG;
  }

  function lookup(lang, key) {
    var pack = TEXTS[lang] || TEXTS[DEFAULT_LANG];
    if (pack && Object.prototype.hasOwnProperty.call(pack, key)) return pack[key];
    var fallback = TEXTS[DEFAULT_LANG];
    if (fallback && Object.prototype.hasOwnProperty.call(fallback, key)) return fallback[key];
    return '';
  }

  /* Register corrected copy in the shared i18n packs as early as possible, so
     standard data-i18n elements and GTAMAP_I18N.setLang() both see it. */
  function installPackCopy() {
    var api = root.GTAMAP_I18N;
    if (!api || !api.packs) return false;
    var changed = false;
    Object.keys(SITE_COPY).forEach(function (lang) {
      if (!api.packs[lang]) return;
      Object.keys(SITE_COPY[lang]).forEach(function (key) {
        if (api.packs[lang][key] !== SITE_COPY[lang][key]) {
          api.packs[lang][key] = SITE_COPY[lang][key];
          changed = true;
        }
      });
    });
    return changed;
  }

  function renderAnchorNote(el, value) {
    if (!el || !doc) return;
    while (el.firstChild) el.removeChild(el.firstChild);
    if (value && typeof value === 'object') {
      var strong = doc.createElement('strong');
      strong.textContent = value.strong || '';
      el.appendChild(strong);
      if (value.text) el.appendChild(doc.createTextNode(value.text));
    } else if (typeof value === 'string') {
      el.innerHTML = value;
    }
  }

  function apply(scope) {
    if (!doc) return;
    var container = scope && typeof scope.querySelectorAll === 'function' ? scope : doc;
    var lang = detectLang();

    var textNodes = container.querySelectorAll('[data-atlas-i18n]');
    for (var i = 0; i < textNodes.length; i++) {
      var el = textNodes[i];
      var key = el.getAttribute('data-atlas-i18n');
      var val = lookup(lang, key);
      if (val && typeof val === 'string') el.textContent = val;
    }

    var htmlNodes = container.querySelectorAll('[data-atlas-i18n-html]');
    for (var j = 0; j < htmlNodes.length; j++) {
      var hel = htmlNodes[j];
      var hkey = hel.getAttribute('data-atlas-i18n-html');
      var hval = lookup(lang, hkey);
      if (hval) renderAnchorNote(hel, hval);
    }

    var attrNodes = container.querySelectorAll('[data-atlas-i18n-attr]');
    for (var k = 0; k < attrNodes.length; k++) {
      var ael = attrNodes[k];
      var spec = ael.getAttribute('data-atlas-i18n-attr');
      if (!spec) continue;
      var pairs = spec.split(',');
      for (var p = 0; p < pairs.length; p++) {
        var pair = pairs[p].split(':');
        if (pair.length < 2) continue;
        var attrName = pair[0].replace(/^\s+|\s+$/g, '');
        var akey = pair.slice(1).join(':').replace(/^\s+|\s+$/g, '');
        if (!attrName || !akey) continue;
        var aval = lookup(lang, akey);
        if (aval && typeof aval === 'string') ael.setAttribute(attrName, aval);
      }
    }

    /* Keep the country directory entry on the same locale route as the
       generated country pages: /countries/ for English, /countries/{lang}/
       otherwise (mirrors scripts/countries/country_i18n.py directory_url). */
    var directoryLinks = container.querySelectorAll('[data-country-directory-link]');
    var directoryUrl = lang === 'en' ? '/countries/' : '/countries/' + lang + '/';
    for (var d = 0; d < directoryLinks.length; d++) {
      directoryLinks[d].setAttribute('href', directoryUrl);
    }
  }

  function revealHashTarget() {
    if (!doc || !root.location.hash) return;
    var id;
    try { id = decodeURIComponent(root.location.hash.slice(1)); } catch (e) { return; }
    var target = doc.getElementById(id);
    if (!target) return;
    var parent = target.parentElement;
    var opened = false;
    while (parent) {
      if (parent.tagName === 'DETAILS' && !parent.open) {
        parent.open = true;
        opened = true;
      }
      parent = parent.parentElement;
    }
    if (opened) target.scrollIntoView();
  }

  if (root.addEventListener) {
    root.addEventListener('hashchange', revealHashTarget);
    root.addEventListener('load', function () {
      var id;
      try { id = decodeURIComponent(root.location.hash.slice(1)); } catch (e) { return; }
      var target = id && doc.getElementById(id);
      var details = doc.getElementById('home-details');
      if (target && details && details.contains(target)) target.scrollIntoView();
    });
  }

  function init() {
    revealHashTarget();
    if (installPackCopy() && root.GTAMAP_I18N && typeof root.GTAMAP_I18N.apply === 'function') {
      try { root.GTAMAP_I18N.apply(); } catch (e) { /* ignore */ }
    }
    apply(doc);
    /* Re-apply once site i18n and dynamic DOM are ready. */
    try {
      root.setTimeout(function () { apply(doc); }, 0);
    } catch (e2) { /* ignore */ }
  }

  /* Register the language listener immediately rather than waiting for
     DOMContentLoaded, so an early programmatic setLang() is not missed. */
  if (doc && doc.addEventListener) {
    doc.addEventListener('gtamap:langchange', function () { apply(doc); });
  }

  var packsChanged = installPackCopy();
  if (packsChanged && doc && doc.readyState !== 'loading' && root.GTAMAP_I18N && typeof root.GTAMAP_I18N.apply === 'function') {
    try { root.GTAMAP_I18N.apply(); } catch (e3) { /* ignore */ }
  }

  if (doc) {
    if (doc.readyState === 'loading') {
      doc.addEventListener('DOMContentLoaded', init);
    } else {
      init();
    }
  }

  root.HomeAtlasI18n = {
    LANGS: LANGS.slice(),
    DEFAULT_LANG: DEFAULT_LANG,
    TEXTS: TEXTS,
    SITE_COPY: SITE_COPY,
    normalizeLang: normalizeLang,
    getLang: detectLang,
    installPackCopy: installPackCopy,
    apply: apply
  };
})();
