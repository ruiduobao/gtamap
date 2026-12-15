/* Homepage country coverage explorer: per-level observed snapshot years.
   Reads assets/country-coverage.json. Self-contained i18n (9 languages) and
   keeps the selected country when the site language changes. */
(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : {});
  var doc = root.document;
  if (!doc) return;

  var DATA_URL = 'assets/country-coverage.json';
  var LANGS = ['en', 'zh', 'ja', 'fr', 'ko', 'pt', 'de', 'hi', 'es'];
  var DEFAULT_LANG = 'en';
  var LEVELS = [
    { key: '0', code: 'ADM0', label: 'level.adm0' },
    { key: '1', code: 'ADM1', label: 'level.adm1' },
    { key: '2', code: 'ADM2', label: 'level.adm2' },
    { key: '3', code: 'ADM3', label: 'level.adm3' }
  ];

  /* ISO 3166-1 alpha-3 -> alpha-2 for every package in the v1.1 coverage
     manifest. Intl.DisplayNames accepts alpha-2 and gives localized names in
     all nine site languages without shipping another name table. */
  var ISO2 = { ABW: 'AW', AFG: 'AF', AGO: 'AO', AIA: 'AI', ALB: 'AL', AND: 'AD', ARE: 'AE',
    ARG: 'AR', ARM: 'AM', ASM: 'AS', ATA: 'AQ', ATF: 'TF', ATG: 'AG', AUS: 'AU', AUT: 'AT',
    AZE: 'AZ', BDI: 'BI', BEL: 'BE', BEN: 'BJ', BES: 'BQ', BFA: 'BF', BGD: 'BD', BGR: 'BG',
    BHR: 'BH', BHS: 'BS', BIH: 'BA', BLM: 'BL', BLR: 'BY', BLZ: 'BZ', BMU: 'BM', BOL: 'BO',
    BRA: 'BR', BRB: 'BB', BRN: 'BN', BTN: 'BT', BVT: 'BV', BWA: 'BW', CAF: 'CF', CAN: 'CA',
    CHE: 'CH', CHL: 'CL', CHN: 'CN', CIV: 'CI', CMR: 'CM', COD: 'CD', COG: 'CG', COK: 'CK',
    COL: 'CO', COM: 'KM', CPV: 'CV', CRI: 'CR', CUB: 'CU', CUW: 'CW', CYM: 'KY', CYP: 'CY',
    CZE: 'CZ', DEU: 'DE', DJI: 'DJ', DMA: 'DM', DNK: 'DK', DOM: 'DO', DZA: 'DZ', ECU: 'EC',
    EGY: 'EG', ERI: 'ER', ESH: 'EH', ESP: 'ES', EST: 'EE', ETH: 'ET', FIN: 'FI', FJI: 'FJ',
    FLK: 'FK', FRA: 'FR', FRO: 'FO', FSM: 'FM', GAB: 'GA', GBR: 'GB', GEO: 'GE', GGY: 'GG',
    GHA: 'GH', GIB: 'GI', GIN: 'GN', GLP: 'GP', GMB: 'GM', GNB: 'GW', GNQ: 'GQ', GRC: 'GR',
    GRD: 'GD', GRL: 'GL', GTM: 'GT', GUF: 'GF', GUM: 'GU', GUY: 'GY', HMD: 'HM', HND: 'HN',
    HRV: 'HR', HTI: 'HT', HUN: 'HU', IDN: 'ID', IMN: 'IM', IND: 'IN', IOT: 'IO', IRL: 'IE',
    IRN: 'IR', IRQ: 'IQ', ISL: 'IS', ISR: 'IL', ITA: 'IT', JAM: 'JM', JEY: 'JE', JOR: 'JO',
    JPN: 'JP', KAZ: 'KZ', KEN: 'KE', KGZ: 'KG', KHM: 'KH', KIR: 'KI', KNA: 'KN', KOR: 'KR',
    KWT: 'KW', LAO: 'LA', LBN: 'LB', LBR: 'LR', LBY: 'LY', LCA: 'LC', LIE: 'LI', LKA: 'LK',
    LSO: 'LS', LTU: 'LT', LUX: 'LU', LVA: 'LV', MAF: 'MF', MAR: 'MA', MCO: 'MC', MDA: 'MD',
    MDG: 'MG', MDV: 'MV', MEX: 'MX', MHL: 'MH', MKD: 'MK', MLI: 'ML', MLT: 'MT', MMR: 'MM',
    MNE: 'ME', MNG: 'MN', MNP: 'MP', MOZ: 'MZ', MRT: 'MR', MSR: 'MS', MTQ: 'MQ', MUS: 'MU',
    MWI: 'MW', MYS: 'MY', MYT: 'YT', NAM: 'NA', NCL: 'NC', NER: 'NE', NGA: 'NG', NIC: 'NI',
    NIU: 'NU', NLD: 'NL', NOR: 'NO', NPL: 'NP', NRU: 'NR', NZL: 'NZ', OMN: 'OM', PAK: 'PK',
    PAN: 'PA', PCN: 'PN', PER: 'PE', PHL: 'PH', PLW: 'PW', PNG: 'PG', POL: 'PL', PRI: 'PR',
    PRK: 'KP', PRT: 'PT', PRY: 'PY', PSE: 'PS', PYF: 'PF', QAT: 'QA', REU: 'RE', ROU: 'RO',
    RUS: 'RU', RWA: 'RW', SAU: 'SA', SDN: 'SD', SEN: 'SN', SGP: 'SG', SGS: 'GS', SHN: 'SH',
    SJM: 'SJ', SLB: 'SB', SLE: 'SL', SLV: 'SV', SMR: 'SM', SOM: 'SO', SPM: 'PM', SRB: 'RS',
    SSD: 'SS', STP: 'ST', SUR: 'SR', SVK: 'SK', SVN: 'SI', SWE: 'SE', SWZ: 'SZ', SXM: 'SX',
    SYC: 'SC', SYR: 'SY', TCA: 'TC', TCD: 'TD', TGO: 'TG', THA: 'TH', TJK: 'TJ', TKL: 'TK',
    TKM: 'TM', TLS: 'TL', TON: 'TO', TTO: 'TT', TUN: 'TN', TUR: 'TR', TUV: 'TV', TWN: 'TW',
    TZA: 'TZ', UGA: 'UG', UKR: 'UA', UMI: 'UM', URY: 'UY', USA: 'US', UZB: 'UZ', VAT: 'VA',
    VCT: 'VC', VEN: 'VE', VGB: 'VG', VIR: 'VI', VNM: 'VN', VUT: 'VU', WLF: 'WF', WSM: 'WS',
    XKX: 'XK', YEM: 'YE', ZAF: 'ZA', ZMB: 'ZM', ZWE: 'ZW'
  };

  /* Keep the site's China mapping standard for Taiwan in every locale. */
  var NAME_OVERRIDES = {
    TWN: {
      en: 'Taiwan, China', zh: '中国台湾地区', ja: '中国台湾地区', fr: 'Taïwan, Chine',
      ko: '중국 타이완', pt: 'Taiwan, China', de: 'Taiwan, China', hi: 'ताइवान, चीन', es: 'Taiwán, China'
    }
  };

  var TEXTS = {
    en: {
      'entry.title': 'Check actual observed years by country and level',
      'entry.hint': 'ADM0–ADM3 · 244 packages · observed 1986–2026 overall · focus 2000+',
      'panel.intro': 'Pick a country or region to see which ADM0–ADM3 files exist in its package and which snapshot years each file actually contains. The project focuses on 2000 onward; observed years across all packages span 1986–2026 and are discrete (gaps are not filled).',
      'search.label': 'Search country or region',
      'search.placeholder': 'Type a name or ISO3 code (e.g. France / FRA)',
      'select.label': 'Country or region',
      'select.placeholder': 'Choose a country or region…',
      'status.loading': 'Loading coverage data…',
      'status.loaded': '{n} countries/regions · release {version}',
      'status.matches': '{n} matching countries/regions',
      'status.noMatches': 'No matching countries/regions',
      'status.error': 'Could not load coverage data (assets/country-coverage.json).',
      'retry': 'Retry',
      'prompt': 'Choose a country or region to see its per-level observed years.',
      'package': 'Package',
      'downloadPage': 'Open the download page by country →',
      'table.caption': 'ADM0–ADM3 package coverage for {name}',
      'table.level': 'Level',
      'table.status': 'Package status',
      'table.rows': 'Rows (all years)',
      'table.years': 'Observed years',
      'level.adm0': 'Country / territory',
      'level.adm1': 'First-level',
      'level.adm2': 'Second-level',
      'level.adm3': 'Third-level',
      'status.features': 'Features',
      'status.zero_rows_file': 'Empty file',
      'status.no_file': 'No file',
      'status.unknown': 'Not reported',
      'caution': '“No file” and “Empty file” describe what this release package contains only. They do not imply that the administrative level does not exist. Years are listed exactly as observed; gaps are not filled. The four global anchor years (2000, 2010, 2020, 2025) are worldwide snapshots, not a guarantee that every package contains them.',
      'table.rowsHint': 'Rows are cumulative across all observed years for that level, not the number of units in a single year.',
      'downloadZip': 'Download ZIP ({size})',
      'downloadZipGeneric': 'Download ZIP'
    },
    zh: {
      'entry.title': '按国家或地区查看逐层真实观察年份',
      'entry.hint': 'ADM0–ADM3 · 244 个包 · 全包实际观察 1986–2026 · 着重 2000 年以来',
      'panel.intro': '选择国家或地区，查看其数据包中 ADM0–ADM3 各层文件是否存在，以及每个文件实际包含哪些快照年份。项目着重 2000 年以来；全部数据包的实际观察年份跨度为 1986–2026，年份离散、缺口不填补。',
      'search.label': '搜索国家或地区',
      'search.placeholder': '输入名称或 ISO3 代码（如 法国 / FRA）',
      'select.label': '国家或地区',
      'select.placeholder': '请选择国家或地区…',
      'status.loading': '正在加载覆盖数据…',
      'status.loaded': '{n} 个国家/地区 · 发布版 {version}',
      'status.matches': '匹配 {n} 个国家/地区',
      'status.noMatches': '没有匹配的国家或地区',
      'status.error': '无法加载覆盖数据（assets/country-coverage.json）。',
      'retry': '重试',
      'prompt': '选择国家或地区，查看各层实际观察年份。',
      'package': '数据包',
      'downloadPage': '打开按国家下载页面 →',
      'table.caption': '{name} 的 ADM0–ADM3 覆盖情况',
      'table.level': '层级',
      'table.status': '包内状态',
      'table.rows': '行数（全部年份）',
      'table.years': '实际观察年份',
      'level.adm0': '国家/地区级',
      'level.adm1': '一级',
      'level.adm2': '二级',
      'level.adm3': '三级',
      'status.features': '有要素',
      'status.zero_rows_file': '空文件',
      'status.no_file': '无文件',
      'status.unknown': '未报告',
      'caution': '“无文件”和“空文件”仅说明此发布包内实际包含的文件情况，不代表该行政层级不存在。年份按实际观察值列出，不补洞、不推断连续。四个全球锚点年（2000、2010、2020、2025）是全球统一快照，不代表每个包都包含这些年份。',
      'table.rowsHint': '行数按该层全部观察年份累计，不是某一年的区划单元数。',
      'downloadZip': '下载 ZIP（{size}）',
      'downloadZipGeneric': '下载 ZIP'
    },
    ja: {
      'entry.title': '国・地域別に階層ごとの実際の観測年を確認',
      'entry.hint': 'ADM0–ADM3 · 244 パッケージ · 全体の観測年 1986–2026 · 2000年以降を重視',
      'panel.intro': '国または地域を選択すると、パッケージ内の ADM0–ADM3 各ファイルの有無と、各ファイルに実際に含まれるスナップショット年を確認できます。プロジェクトは2000年以降を重視し、全パッケージの実際の観測年は1986–2026年に及びます。年は離散的で、欠落年は補いません。',
      'search.label': '国・地域を検索',
      'search.placeholder': '名称または ISO3 コード（例：France / FRA）',
      'select.label': '国・地域',
      'select.placeholder': '国・地域を選択…',
      'status.loading': 'カバレッジデータを読み込み中…',
      'status.loaded': '{n} の国・地域 · リリース {version}',
      'status.matches': '{n} 件の一致',
      'status.noMatches': '一致する国・地域はありません',
      'status.error': 'カバレッジデータを読み込めませんでした（assets/country-coverage.json）。',
      'retry': '再試行',
      'prompt': '国・地域を選択すると、階層ごとの実際の観測年が表示されます。',
      'package': 'パッケージ',
      'downloadPage': '国別ダウンロードページを開く →',
      'table.caption': '{name} の ADM0–ADM3 カバレッジ',
      'table.level': '階層',
      'table.status': 'パッケージ内の状態',
      'table.rows': '行数（全観測年）',
      'table.years': '実際の観測年',
      'level.adm0': '国・地域',
      'level.adm1': '第1階層',
      'level.adm2': '第2階層',
      'level.adm3': '第3階層',
      'status.features': 'フィーチャあり',
      'status.zero_rows_file': '空ファイル',
      'status.no_file': 'ファイルなし',
      'status.unknown': '未報告',
      'caution': '「ファイルなし」「空ファイル」はこのリリースパッケージの内容だけを示すもので、行政階層が存在しないことを意味しません。年は実際に観測された値のみを表示し、欠落年を補いません。世界基準年（2000 / 2010 / 2020 / 2025）は世界共通のスナップショットであり、すべてのパッケージに含まれる保証ではありません。',
      'table.rowsHint': '行数はその階層の全観測年にわたる累計で、単一年の区画数ではありません。',
      'downloadZip': 'ZIP をダウンロード（{size}）',
      'downloadZipGeneric': 'ZIP をダウンロード'
    },
    fr: {
      'entry.title': 'Vérifier les années réellement observées par pays et par niveau',
      'entry.hint': 'ADM0–ADM3 · 244 paquets · observations 1986–2026 au total · accent 2000+',
      'panel.intro': 'Choisissez un pays ou une région pour voir quels fichiers ADM0–ADM3 existent dans son paquet et quelles années d’instantané chacun contient réellement. Le projet met l’accent sur 2000 et après ; les années observées dans tous les paquets vont de 1986 à 2026 et sont discrètes (les lacunes ne sont pas comblées).',
      'search.label': 'Rechercher un pays ou une région',
      'search.placeholder': 'Saisissez un nom ou un code ISO3 (ex. France / FRA)',
      'select.label': 'Pays ou région',
      'select.placeholder': 'Choisissez un pays ou une région…',
      'status.loading': 'Chargement des données de couverture…',
      'status.loaded': '{n} pays/régions · version {version}',
      'status.matches': '{n} pays/régions correspondants',
      'status.noMatches': 'Aucun pays ou région ne correspond',
      'status.error': 'Impossible de charger les données de couverture (assets/country-coverage.json).',
      'retry': 'Réessayer',
      'prompt': 'Choisissez un pays ou une région pour voir les années observées par niveau.',
      'package': 'Paquet',
      'downloadPage': 'Ouvrir la page de téléchargement par pays →',
      'table.caption': 'Couverture ADM0–ADM3 pour {name}',
      'table.level': 'Niveau',
      'table.status': 'Contenu du paquet',
      'table.rows': 'Lignes (toutes années)',
      'table.years': 'Années observées',
      'level.adm0': 'Pays / territoire',
      'level.adm1': 'Premier niveau',
      'level.adm2': 'Deuxième niveau',
      'level.adm3': 'Troisième niveau',
      'status.features': 'Entités',
      'status.zero_rows_file': 'Fichier vide',
      'status.no_file': 'Aucun fichier',
      'status.unknown': 'Non renseigné',
      'caution': '« Aucun fichier » et « Fichier vide » décrivent uniquement le contenu de ce paquet de publication ; ils n’impliquent pas que le niveau administratif n’existe pas. Les années sont indiquées telles qu’observées, sans combler les lacunes. Les quatre années de référence mondiales (2000, 2010, 2020, 2025) sont des instantanés mondiaux et ne sont pas garanties dans chaque paquet.',
      'table.rowsHint': 'Les lignes sont cumulées sur toutes les années observées pour ce niveau ; elles ne représentent pas le nombre d’unités d’une seule année.',
      'downloadZip': 'Télécharger le ZIP ({size})',
      'downloadZipGeneric': 'Télécharger le ZIP'
    },
    ko: {
      'entry.title': '국가/지역별 계층별 실제 관측 연도 확인',
      'entry.hint': 'ADM0–ADM3 · 패키지 244개 · 전체 관측 1986–2026 · 2000년 이후 중심',
      'panel.intro': '국가 또는 지역을 선택하면 해당 패키지에 ADM0–ADM3 파일이 있는지, 각 파일에 실제로 어떤 스냅샷 연도가 포함되어 있는지 확인할 수 있습니다. 프로젝트는 2000년 이후에 중점을 두며, 전체 패키지의 실제 관측 연도는 1986–2026년이고 연도는 불연속적입니다(빈 연도는 채우지 않음).',
      'search.label': '국가/지역 검색',
      'search.placeholder': '이름 또는 ISO3 코드 입력(예: France / FRA)',
      'select.label': '국가 또는 지역',
      'select.placeholder': '국가 또는 지역 선택…',
      'status.loading': '커버리지 데이터 불러오는 중…',
      'status.loaded': '국가/지역 {n}개 · 릴리스 {version}',
      'status.matches': '일치하는 국가/지역 {n}개',
      'status.noMatches': '일치하는 국가/지역이 없습니다',
      'status.error': '커버리지 데이터를 불러올 수 없습니다(assets/country-coverage.json).',
      'retry': '다시 시도',
      'prompt': '국가 또는 지역을 선택하면 계층별 실제 관측 연도가 표시됩니다.',
      'package': '패키지',
      'downloadPage': '국가별 다운로드 페이지 열기 →',
      'table.caption': '{name}의 ADM0–ADM3 커버리지',
      'table.level': '계층',
      'table.status': '패키지 상태',
      'table.rows': '행 수(전체 연도)',
      'table.years': '실제 관측 연도',
      'level.adm0': '국가/지역',
      'level.adm1': '1급',
      'level.adm2': '2급',
      'level.adm3': '3급',
      'status.features': '피처 있음',
      'status.zero_rows_file': '빈 파일',
      'status.no_file': '파일 없음',
      'status.unknown': '미보고',
      'caution': '‘파일 없음’과 ‘빈 파일’은 이 릴리스 패키지의 내용만 설명하며, 해당 행정 계층이 존재하지 않는다는 뜻이 아닙니다. 연도는 관측된 값만 표시하고 빈 연도를 채우지 않습니다. 전 세계 기준연도(2000, 2010, 2020, 2025)는 전 세계 공통 스냅샷이며 모든 패키지에 포함된다는 보장은 없습니다.',
      'table.rowsHint': '행 수는 해당 계층의 모든 관측 연도를 합산한 값이며, 단일 연도의 구역 수가 아닙니다.',
      'downloadZip': 'ZIP 다운로드({size})',
      'downloadZipGeneric': 'ZIP 다운로드'
    },
    pt: {
      'entry.title': 'Ver anos realmente observados por país e nível',
      'entry.hint': 'ADM0–ADM3 · 244 pacotes · observado 1986–2026 no total · foco 2000+',
      'panel.intro': 'Escolha um país ou região para ver quais arquivos ADM0–ADM3 existem no pacote e quais anos de instantâneo cada arquivo contém de fato. O projeto concentra-se em 2000 em diante; os anos observados em todos os pacotes vão de 1986 a 2026 e são discretos (as lacunas não são preenchidas).',
      'search.label': 'Pesquisar país ou região',
      'search.placeholder': 'Digite um nome ou código ISO3 (ex.: França / FRA)',
      'select.label': 'País ou região',
      'select.placeholder': 'Escolha um país ou região…',
      'status.loading': 'Carregando dados de cobertura…',
      'status.loaded': '{n} países/regiões · versão {version}',
      'status.matches': '{n} países/regiões correspondentes',
      'status.noMatches': 'Nenhum país ou região correspondente',
      'status.error': 'Não foi possível carregar os dados de cobertura (assets/country-coverage.json).',
      'retry': 'Tentar novamente',
      'prompt': 'Escolha um país ou região para ver os anos observados por nível.',
      'package': 'Pacote',
      'downloadPage': 'Abrir página de download por país →',
      'table.caption': 'Cobertura ADM0–ADM3 de {name}',
      'table.level': 'Nível',
      'table.status': 'Situação no pacote',
      'table.rows': 'Linhas (todos os anos)',
      'table.years': 'Anos observados',
      'level.adm0': 'País / território',
      'level.adm1': 'Primeiro nível',
      'level.adm2': 'Segundo nível',
      'level.adm3': 'Terceiro nível',
      'status.features': 'Feições',
      'status.zero_rows_file': 'Arquivo vazio',
      'status.no_file': 'Sem arquivo',
      'status.unknown': 'Não informado',
      'caution': '“Sem arquivo” e “Arquivo vazio” descrevem apenas o conteúdo deste pacote de publicação; não implicam que o nível administrativo não exista. Os anos são listados exatamente como observados, sem preencher lacunas. Os quatro anos de referência globais (2000, 2010, 2020, 2025) são instantâneos mundiais e não há garantia de que todos os pacotes os contenham.',
      'table.rowsHint': 'As linhas são acumuladas em todos os anos observados para esse nível, não o número de unidades em um único ano.',
      'downloadZip': 'Baixar ZIP ({size})',
      'downloadZipGeneric': 'Baixar ZIP'
    },
    de: {
      'entry.title': 'Tatsächlich beobachtete Jahre nach Land und Ebene prüfen',
      'entry.hint': 'ADM0–ADM3 · 244 Pakete · beobachtet insgesamt 1986–2026 · Schwerpunkt ab 2000',
      'panel.intro': 'Wählen Sie ein Land oder eine Region, um zu sehen, welche ADM0–ADM3-Dateien im Paket vorhanden sind und welche Snapshot-Jahre jede Datei tatsächlich enthält. Der Schwerpunkt des Projekts liegt ab 2000; die beobachteten Jahre aller Pakete reichen von 1986 bis 2026 und sind diskret (Lücken bleiben ungefüllt).',
      'search.label': 'Land oder Region suchen',
      'search.placeholder': 'Name oder ISO3-Code eingeben (z. B. Frankreich / FRA)',
      'select.label': 'Land oder Region',
      'select.placeholder': 'Land oder Region wählen…',
      'status.loading': 'Abdeckungsdaten werden geladen…',
      'status.loaded': '{n} Länder/Regionen · Version {version}',
      'status.matches': '{n} passende Länder/Regionen',
      'status.noMatches': 'Keine passenden Länder/Regionen',
      'status.error': 'Abdeckungsdaten konnten nicht geladen werden (assets/country-coverage.json).',
      'retry': 'Erneut versuchen',
      'prompt': 'Wählen Sie ein Land oder eine Region, um die beobachteten Jahre je Ebene zu sehen.',
      'package': 'Paket',
      'downloadPage': 'Downloadseite nach Land öffnen →',
      'table.caption': 'ADM0–ADM3-Abdeckung für {name}',
      'table.level': 'Ebene',
      'table.status': 'Paketstatus',
      'table.rows': 'Zeilen (alle Jahre)',
      'table.years': 'Beobachtete Jahre',
      'level.adm0': 'Staat / Gebiet',
      'level.adm1': 'Erste Ebene',
      'level.adm2': 'Zweite Ebene',
      'level.adm3': 'Dritte Ebene',
      'status.features': 'Features',
      'status.zero_rows_file': 'Leere Datei',
      'status.no_file': 'Keine Datei',
      'status.unknown': 'Nicht gemeldet',
      'caution': '„Keine Datei“ und „Leere Datei“ beschreiben nur den Inhalt dieses Release-Pakets; sie bedeuten nicht, dass die Verwaltungsebene nicht existiert. Jahre werden nur wie beobachtet aufgeführt, ohne Lücken zu füllen. Die vier globalen Referenzjahre (2000, 2010, 2020, 2025) sind weltweite Snapshots und nicht in jedem Paket garantiert.',
      'table.rowsHint': 'Die Zeilen sind über alle beobachteten Jahre dieser Ebene summiert und nicht die Anzahl der Einheiten in einem einzelnen Jahr.',
      'downloadZip': 'ZIP herunterladen ({size})',
      'downloadZipGeneric': 'ZIP herunterladen'
    },
    hi: {
      'entry.title': 'देश या क्षेत्र के अनुसार स्तर-वार वास्तविक अवलोकित वर्ष देखें',
      'entry.hint': 'ADM0–ADM3 · 244 पैकेज · कुल अवलोकित 1986–2026 · 2000 के बाद पर ज़ोर',
      'panel.intro': 'कोई देश या क्षेत्र चुनें और देखें कि उसके पैकेज में ADM0–ADM3 की कौन सी फ़ाइलें हैं तथा प्रत्येक फ़ाइल में वास्तव में कौन से स्नैपशॉट वर्ष हैं। परियोजना का ज़ोर 2000 के बाद पर है; सभी पैकेजों के अवलोकित वर्ष 1986–2026 तक फैले हैं और असंतत हैं (अंतराल नहीं भरे जाते)।',
      'search.label': 'देश या क्षेत्र खोजें',
      'search.placeholder': 'नाम या ISO3 कोड लिखें (जैसे France / FRA)',
      'select.label': 'देश या क्षेत्र',
      'select.placeholder': 'देश या क्षेत्र चुनें…',
      'status.loading': 'कवरेज डेटा लोड हो रहा है…',
      'status.loaded': '{n} देश/क्षेत्र · संस्करण {version}',
      'status.matches': '{n} मिलते देश/क्षेत्र',
      'status.noMatches': 'कोई मिलता देश या क्षेत्र नहीं',
      'status.error': 'कवरेज डेटा लोड नहीं हो सका (assets/country-coverage.json)।',
      'retry': 'फिर से प्रयास करें',
      'prompt': 'स्तर-वार वास्तविक अवलोकित वर्ष देखने के लिए देश या क्षेत्र चुनें।',
      'package': 'पैकेज',
      'downloadPage': 'देश के अनुसार डाउनलोड पृष्ठ खोलें →',
      'table.caption': '{name} के लिए ADM0–ADM3 कवरेज',
      'table.level': 'स्तर',
      'table.status': 'पैकेज स्थिति',
      'table.rows': 'पंक्तियाँ (सभी वर्ष)',
      'table.years': 'अवलोकित वर्ष',
      'level.adm0': 'देश / क्षेत्र',
      'level.adm1': 'प्रथम स्तर',
      'level.adm2': 'द्वितीय स्तर',
      'level.adm3': 'तृतीय स्तर',
      'status.features': 'फ़ीचर मौजूद',
      'status.zero_rows_file': 'खाली फ़ाइल',
      'status.no_file': 'फ़ाइल नहीं',
      'status.unknown': 'रिपोर्ट नहीं',
      'caution': '“फ़ाइल नहीं” और “खाली फ़ाइल” केवल इस रिलीज़ पैकेज की सामग्री बताते हैं; इनका अर्थ यह नहीं कि वह प्रशासनिक स्तर मौजूद ही नहीं है। वर्ष केवल अवलोकित रूप में दिए गए हैं, अंतराल भरे नहीं गए हैं। चार वैश्विक आधार वर्ष (2000, 2010, 2020, 2025) वैश्विक स्नैपशॉट हैं, हर पैकेज में उनका होना निश्चित नहीं है।',
      'table.rowsHint': 'पंक्तियाँ उस स्तर के सभी अवलोकित वर्षों के लिए संचयी हैं, किसी एक वर्ष की इकाइयों की संख्या नहीं।',
      'downloadZip': 'ZIP डाउनलोड करें ({size})',
      'downloadZipGeneric': 'ZIP डाउनलोड करें'
    },
    es: {
      'entry.title': 'Consultar los años realmente observados por país y nivel',
      'entry.hint': 'ADM0–ADM3 · 244 paquetes · observado 1986–2026 en total · enfoque 2000+',
      'panel.intro': 'Elija un país o región para ver qué archivos ADM0–ADM3 existen en su paquete y qué años de instantánea contiene realmente cada archivo. El proyecto se centra en 2000 en adelante; los años observados en todos los paquetes abarcan 1986–2026 y son discretos (los huecos no se rellenan).',
      'search.label': 'Buscar país o región',
      'search.placeholder': 'Escriba un nombre o código ISO3 (p. ej., Francia / FRA)',
      'select.label': 'País o región',
      'select.placeholder': 'Elija un país o región…',
      'status.loading': 'Cargando datos de cobertura…',
      'status.loaded': '{n} países/regiones · versión {version}',
      'status.matches': '{n} países/regiones coincidentes',
      'status.noMatches': 'Ningún país o región coincide',
      'status.error': 'No se pudieron cargar los datos de cobertura (assets/country-coverage.json).',
      'retry': 'Reintentar',
      'prompt': 'Elija un país o región para ver los años observados por nivel.',
      'package': 'Paquete',
      'downloadPage': 'Abrir página de descarga por país →',
      'table.caption': 'Cobertura ADM0–ADM3 de {name}',
      'table.level': 'Nivel',
      'table.status': 'Estado del paquete',
      'table.rows': 'Filas (todos los años)',
      'table.years': 'Años observados',
      'level.adm0': 'País / territorio',
      'level.adm1': 'Primer nivel',
      'level.adm2': 'Segundo nivel',
      'level.adm3': 'Tercer nivel',
      'status.features': 'Entidades',
      'status.zero_rows_file': 'Archivo vacío',
      'status.no_file': 'Sin archivo',
      'status.unknown': 'No informado',
      'caution': '«Sin archivo» y «Archivo vacío» describen únicamente el contenido de este paquete de publicación; no implican que el nivel administrativo no exista. Los años se muestran tal como se observaron, sin rellenar huecos. Los cuatro años de referencia globales (2000, 2010, 2020, 2025) son instantáneas mundiales y no están garantizados en todos los paquetes.',
      'table.rowsHint': 'Las filas son acumuladas de todos los años observados para ese nivel, no el número de unidades de un solo año.',
      'downloadZip': 'Descargar ZIP ({size})',
      'downloadZipGeneric': 'Descargar ZIP'
    }
  };

  var EXTRA_TEXT = {
    en: { 'manifestLink': 'Open / save the coverage manifest (JSON)' },
    zh: { 'manifestLink': '打开/保存覆盖清单（JSON）' },
    ja: { 'manifestLink': 'カバレッジ一覧（JSON）を開く／保存' },
    fr: { 'manifestLink': 'Ouvrir / enregistrer le manifeste de couverture (JSON)' },
    ko: { 'manifestLink': '커버리지 목록(JSON) 열기/저장' },
    pt: { 'manifestLink': 'Abrir / salvar o manifesto de cobertura (JSON)' },
    de: { 'manifestLink': 'Abdeckungsmanifest (JSON) öffnen / speichern' },
    hi: { 'manifestLink': 'कवरेज मेनिफ़ेस्ट (JSON) खोलें / सहेजें' },
    es: { 'manifestLink': 'Abrir / guardar el manifiesto de cobertura (JSON)' }
  };
  Object.keys(EXTRA_TEXT).forEach(function (lang) {
    if (!TEXTS[lang]) return;
    Object.keys(EXTRA_TEXT[lang]).forEach(function (key) { TEXTS[lang][key] = EXTRA_TEXT[lang][key]; });
  });

  var state = {
    lang: DEFAULT_LANG,
    loadState: 'idle',
    version: '',
    entries: [],
    byCode: {},
    aliasText: {},
    nameCache: {},
    selected: '',
    query: ''
  };
  var els = {};
  var appRoot = null;
  var scopeRoot = null;

  function normalizeLang(raw) {
    if (typeof raw !== 'string') return '';
    var base = raw.toLowerCase().replace(/_/g, '-').split('-')[0];
    return base && Object.prototype.hasOwnProperty.call(TEXTS, base) ? base : '';
  }

  function detectLang() {
    var api = root.GTAMAP_I18N;
    if (api && typeof api.getLang === 'function') {
      try {
        var siteLang = normalizeLang(api.getLang());
        if (siteLang) return siteLang;
      } catch (e) { /* ignore */ }
    }
    try {
      var docLang = normalizeLang(doc.documentElement && doc.documentElement.lang);
      if (docLang) return docLang;
    } catch (e2) { /* ignore */ }
    return DEFAULT_LANG;
  }

  function t(key, params) {
    var pack = TEXTS[state.lang] || TEXTS[DEFAULT_LANG];
    var val = Object.prototype.hasOwnProperty.call(pack, key) ? pack[key] : TEXTS[DEFAULT_LANG][key];
    if (typeof val !== 'string') return '';
    if (!params) return val;
    return val.replace(/\{(\w+)\}/g, function (m, name) {
      return Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : m;
    });
  }

  var LOCALES = { en: 'en', zh: 'zh-CN', ja: 'ja', fr: 'fr', ko: 'ko', pt: 'pt-BR', de: 'de', hi: 'hi', es: 'es' };

  function localeFor(lang) {
    return LOCALES[lang] || 'en';
  }

  function localeTag() {
    return localeFor(state.lang);
  }

  function fmtInt(n) {
    if (root.GTAMAP_I18N && typeof root.GTAMAP_I18N.fmtInt === 'function') {
      try { return root.GTAMAP_I18N.fmtInt(n); } catch (e) { /* ignore */ }
    }
    var v = Number(n);
    if (!isFinite(v)) return '—';
    try { return new Intl.NumberFormat(localeTag()).format(v); }
    catch (e2) { return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  }

  function fmtBytes(bytes) {
    var b = Number(bytes);
    if (!isFinite(b) || b <= 0) return '';
    var units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
    var i = 0;
    while (b >= 1024 && i < units.length - 1) { b /= 1024; i++; }
    var text;
    if (i === 0) text = String(Math.round(b));
    else if (b >= 100) text = b.toFixed(0);
    else if (b >= 10) text = b.toFixed(1);
    else text = b.toFixed(2);
    return text + ' ' + units[i];
  }

  function normalizeKeyText(s) {
    var out = String(s == null ? '' : s).toLowerCase();
    try { out = out.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (e) { /* ignore */ }
    return out;
  }

  function normalizeYears(raw) {
    if (!Array.isArray(raw)) return [];
    var seen = {};
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var v = raw[i];
      if (typeof v === 'string' && /^\d{4}$/.test(v)) v = Number(v);
      if (typeof v === 'number' && isFinite(v) && Math.floor(v) === v) {
        if (!seen[v]) { seen[v] = true; out.push(v); }
      }
    }
    out.sort(function (a, b) { return a - b; });
    return out;
  }

  /* Group only truly consecutive years. A gap always starts a new run, e.g.
     [1991, 2001..2026] -> "1991, 2001–2026", never "1991–2026". */
  function formatYears(raw) {
    var arr = normalizeYears(raw);
    if (!arr.length) return '—';
    var parts = [];
    var start = arr[0];
    var prev = arr[0];
    for (var i = 1; i < arr.length; i++) {
      var y = arr[i];
      if (y === prev + 1) {
        prev = y;
      } else {
        parts.push(start === prev ? String(start) : start + '–' + prev);
        start = prev = y;
      }
    }
    parts.push(start === prev ? String(start) : start + '–' + prev);
    return parts.join(', ');
  }

  function normalizeStatus(level) {
    var s = level && typeof level.status === 'string' ? level.status : '';
    return (s === 'features' || s === 'zero_rows_file' || s === 'no_file') ? s : 'unknown';
  }

  function normalizeLevel(raw) {
    var lv = raw && typeof raw === 'object' ? raw : {};
    var rows = null;
    if (typeof lv.rows === 'number' && isFinite(lv.rows) && Math.floor(lv.rows) === lv.rows) rows = lv.rows;
    return {
      status: normalizeStatus(lv),
      rows: rows,
      years: normalizeYears(lv.years)
    };
  }

  function normalizeCountry(code, raw) {
    var r = raw && typeof raw === 'object' ? raw : {};
    var levelsRaw = r.levels && typeof r.levels === 'object' ? r.levels : {};
    var name = typeof r.name === 'string' && r.name.replace(/^\s+|\s+$/g, '') ? r.name : code;
    var zipBytes = typeof r.zip_bytes === 'number' && isFinite(r.zip_bytes) && r.zip_bytes >= 0 ? r.zip_bytes : null;
    var levels = {};
    for (var i = 0; i < LEVELS.length; i++) {
      levels[LEVELS[i].key] = normalizeLevel(levelsRaw[LEVELS[i].key]);
    }
    return { code: code, name: name, zipBytes: zipBytes, levels: levels };
  }

  function collectAliases() {
    var map = {};
    var arr = root.GTAMAP_COUNTRIES;
    if (Array.isArray(arr)) {
      for (var i = 0; i < arr.length; i++) {
        var c = arr[i];
        if (c && c.i) {
          map[c.i] = normalizeKeyText([c.zh || '', c.en || ''].join(' '));
        }
      }
    }
    state.aliasText = map;
  }

  function localizedNameFor(code, lang) {
    var over = NAME_OVERRIDES[code];
    if (over && over[lang]) return over[lang];
    var bag = state.nameCache[lang] || (state.nameCache[lang] = {});
    if (Object.prototype.hasOwnProperty.call(bag, code)) return bag[code];
    var name = '';
    var iso2 = ISO2[code];
    if (iso2 && typeof Intl !== 'undefined' && Intl.DisplayNames) {
      try {
        var dn = new Intl.DisplayNames([localeFor(lang)], { type: 'region', fallback: 'none' });
        var got = dn.of(iso2);
        if (got && got !== iso2) name = got;
      } catch (e) { /* keep fallback */ }
    }
    bag[code] = name;
    return name;
  }

  function localizedName(entry, lang) {
    var l = lang || state.lang;
    var localized = localizedNameFor(entry.code, l);
    if (localized) return localized;
    return entry.name && entry.name !== entry.code ? entry.name : entry.code;
  }

  function searchBlob(entry) {
    var parts = [
      entry.code,
      entry.name,
      localizedName(entry, state.lang),
      localizedName(entry, 'en'),
      state.aliasText[entry.code] || ''
    ];
    if (ISO2[entry.code]) parts.push(ISO2[entry.code]);
    return normalizeKeyText(parts.join(' '));
  }

  function sortedEntries() {
    var list = state.entries.slice();
    var collator;
    try { collator = new Intl.Collator(localeTag(), { sensitivity: 'base' }); } catch (e) { collator = null; }
    list.sort(function (a, b) {
      var an = localizedName(a);
      var bn = localizedName(b);
      var cmp = collator ? collator.compare(an, bn) : String(an).localeCompare(String(bn));
      if (cmp !== 0) return cmp;
      return a.code < b.code ? -1 : (a.code > b.code ? 1 : 0);
    });
    return list;
  }

  function getFiltered() {
    var list = sortedEntries();
    var normalizedQuery = normalizeKeyText(state.query);
    var tokens = normalizedQuery.split(/\s+/).filter(function (x) { return !!x; });
    if (!tokens.length) return list;
    var rawQuery = normalizedQuery.replace(/^\s+|\s+$/g, '');
    if (rawQuery) {
      for (var e = 0; e < list.length; e++) {
        if (normalizeKeyText(list[e].code) === rawQuery) return [list[e]];
      }
    }
    return list.filter(function (entry) {
      var blob = searchBlob(entry);
      for (var i = 0; i < tokens.length; i++) {
        if (blob.indexOf(tokens[i]) === -1) return false;
      }
      return true;
    });
  }

  function el(tag, className) {
    var node = doc.createElement(tag);
    if (className) node.className = className;
    return node;
  }

  function clearNode(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function buildUI() {
    if (!appRoot) return;
    clearNode(appRoot);

    var intro = el('p', 'coverage-intro');
    intro.setAttribute('data-cov-i18n', 'panel.intro');
    appRoot.appendChild(intro);

    var controls = el('div', 'coverage-controls');
    var searchField = el('div', 'coverage-field');
    var searchLabel = el('label', 'coverage-label');
    searchLabel.id = 'coverage-search-label';
    searchLabel.setAttribute('for', 'coverage-search');
    searchLabel.setAttribute('data-cov-i18n', 'search.label');
    var searchInput = el('input', 'input');
    searchInput.id = 'coverage-search';
    searchInput.type = 'search';
    searchInput.autocomplete = 'off';
    searchInput.spellcheck = false;
    searchInput.setAttribute('data-cov-placeholder', 'search.placeholder');
    searchField.appendChild(searchLabel);
    searchField.appendChild(searchInput);

    var selectField = el('div', 'coverage-field');
    var selectLabel = el('label', 'coverage-label');
    selectLabel.id = 'coverage-select-label';
    selectLabel.setAttribute('for', 'coverage-select');
    selectLabel.setAttribute('data-cov-i18n', 'select.label');
    var select = el('select', 'select');
    select.id = 'coverage-select';
    selectField.appendChild(selectLabel);
    selectField.appendChild(select);

    controls.appendChild(searchField);
    controls.appendChild(selectField);
    appRoot.appendChild(controls);

    var status = el('p', 'coverage-status small muted');
    status.id = 'coverage-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    appRoot.appendChild(status);

    var result = el('div', 'coverage-result');
    result.id = 'coverage-result';
    result.setAttribute('aria-live', 'polite');
    appRoot.appendChild(result);

    var footer = el('p', 'coverage-footer');
    var dl = el('a', 'btn btn-sm coverage-download-link');
    dl.href = 'download.html#countries';
    dl.setAttribute('data-cov-i18n', 'downloadPage');
    footer.appendChild(dl);
    appRoot.appendChild(footer);

    var caution = el('p', 'coverage-caution small muted');
    caution.setAttribute('data-cov-i18n', 'caution');
    appRoot.appendChild(caution);

    els = {
      intro: intro,
      searchLabel: searchLabel,
      searchInput: searchInput,
      selectLabel: selectLabel,
      select: select,
      status: status,
      result: result,
      footer: footer,
      downloadLink: dl,
      caution: caution
    };

    searchInput.addEventListener('input', onSearchInput);
    select.addEventListener('change', onSelectChange);
    result.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-cov-retry]') : null;
      if (btn) loadData();
    });
  }

  function applyStaticTexts() {
    if (!scopeRoot) return;
    var nodes = scopeRoot.querySelectorAll('[data-cov-i18n]');
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].textContent = t(nodes[i].getAttribute('data-cov-i18n'));
    }
    var attrNodes = scopeRoot.querySelectorAll('[data-cov-placeholder]');
    for (var j = 0; j < attrNodes.length; j++) {
      attrNodes[j].setAttribute('placeholder', t(attrNodes[j].getAttribute('data-cov-placeholder')));
    }
  }

  function rebuildSelect(filtered) {
    if (!els.select) return;
    var list = filtered || getFiltered();
    clearNode(els.select);
    var ph = el('option');
    ph.value = '';
    ph.textContent = t('select.placeholder');
    els.select.appendChild(ph);

    function addEntryOption(entry) {
      var opt = el('option');
      opt.value = entry.code;
      opt.textContent = localizedName(entry) + ' (' + entry.code + ')';
      els.select.appendChild(opt);
    }

    var hasSelected = false;
    if (state.entries.length > 0) {
      for (var i = 0; i < list.length; i++) {
        addEntryOption(list[i]);
        if (list[i].code === state.selected) hasSelected = true;
      }
      /* Never silently drop or replace the current selection because of a
         transient search filter, error or language switch: keep it as an
         explicit option until the user chooses something else. */
      if (state.selected && !hasSelected && state.byCode[state.selected]) {
        addEntryOption(state.byCode[state.selected]);
        hasSelected = true;
      }
    }
    els.select.value = state.selected && hasSelected ? state.selected : '';
  }

  function renderStatus(filtered) {
    if (!els.status) return;
    if (state.loadState === 'idle') {
      els.status.textContent = '';
      return;
    }
    if (state.loadState === 'loading') {
      els.status.textContent = t('status.loading');
      return;
    }
    if (state.loadState === 'error') {
      els.status.textContent = '';
      return;
    }
    var hasQuery = normalizeKeyText(state.query).replace(/\s+/g, '').length > 0;
    if (hasQuery) {
      var list = filtered || getFiltered();
      els.status.textContent = list.length
        ? t('status.matches', { n: fmtInt(list.length) })
        : t('status.noMatches');
    } else {
      els.status.textContent = t('status.loaded', {
        n: fmtInt(state.entries.length),
        version: state.version || 'v1.1'
      });
    }
  }

  function rowsText(level) {
    if (level.status === 'no_file') return '—';
    if (level.rows !== null) return fmtInt(level.rows);
    return '—';
  }

  var DATA_HOST = 'data.gtamapdata.org';
  var R2_BASE = 'https://' + DATA_HOST + '/data/packages/v1.1/';
  var PROD_HOSTS = ['gtamapdata.org', 'www.gtamapdata.org'];

  /* Same deployment/local base convention as download.js: an explicit
     data-download-base wins; 'auto' (and the homepage default) sends the
     production domains to R2 and local/self-hosted previews to ./data/. */
  function resolveBase() {
    var declared = '';
    try {
      if (scopeRoot) declared = scopeRoot.getAttribute('data-download-base') || '';
      if (!declared && appRoot) declared = appRoot.getAttribute('data-download-base') || '';
      if (!declared && doc.body) declared = doc.body.getAttribute('data-download-base') || '';
    } catch (e) { /* ignore */ }
    var v = (declared || 'auto').trim();
    if (!v) return 'data/';
    if (v.toLowerCase() !== 'auto') return v;
    try {
      var host = String((root.location && root.location.hostname) || '').toLowerCase();
      if (PROD_HOSTS.indexOf(host) !== -1) return R2_BASE;
    } catch (e2) { /* ignore */ }
    return 'data/';
  }

  function joinUrl(base, path) {
    if (!path) return '';
    if (/^https?:\/\//i.test(path)) return path;
    if (!base) return path;
    return base.replace(/\/+$/, '') + '/' + String(path).replace(/^\/+/, '');
  }

  function packageUrl(code) {
    return joinUrl(resolveBase(), 'countries/' + code + '.zip');
  }

  function buildResultCard(entry) {
    var card = el('article', 'coverage-card');
    var head = el('div', 'coverage-card-head');
    var nameBox = el('div', 'coverage-country');
    var shownName = localizedName(entry);
    var nameEl = el('strong', 'coverage-country-name');
    nameEl.textContent = shownName;
    var isoEl = el('span', 'coverage-iso');
    isoEl.textContent = entry.code;
    nameBox.appendChild(nameEl);
    nameBox.appendChild(isoEl);
    head.appendChild(nameBox);

    var metaText = t('package') + ': countries/' + entry.code + '.zip';
    var size = entry.zipBytes !== null ? fmtBytes(entry.zipBytes) : '';
    if (size) metaText += ' · ' + size;
    var meta = el('div', 'coverage-meta small muted');
    meta.textContent = metaText;
    head.appendChild(meta);
    card.appendChild(head);

    var wrap = el('div', 'cov-table-wrap');
    var table = el('table', 'data-table cov-table');
    var caption = el('caption', 'visually-hidden');
    caption.textContent = t('table.caption', { name: shownName });
    table.appendChild(caption);

    var thead = el('thead');
    var htr = el('tr');
    var heads = ['table.level', 'table.status', 'table.rows', 'table.years'];
    for (var h = 0; h < heads.length; h++) {
      var th = el('th');
      th.scope = 'col';
      if (h === 2) th.className = 'cov-rows';
      th.textContent = t(heads[h]);
      htr.appendChild(th);
    }
    thead.appendChild(htr);
    table.appendChild(thead);

    var tbody = el('tbody');
    for (var i = 0; i < LEVELS.length; i++) {
      var def = LEVELS[i];
      var level = entry.levels[def.key];
      var tr = el('tr');

      var th = el('th');
      th.scope = 'row';
      th.className = 'cov-level';
      var codeEl = el('span', 'cov-level-code');
      codeEl.textContent = def.code;
      var descEl = el('span', 'cov-level-desc');
      descEl.textContent = t(def.label);
      th.appendChild(codeEl);
      th.appendChild(descEl);
      tr.appendChild(th);

      var statusKey = level.status;
      var stTd = el('td');
      stTd.setAttribute('data-label', t('table.status'));
      var badge = el('span', 'cov-badge cov-badge--' + statusKey);
      badge.textContent = t('status.' + statusKey);
      stTd.appendChild(badge);
      tr.appendChild(stTd);

      var rowsTd = el('td', 'cov-rows');
      rowsTd.setAttribute('data-label', t('table.rows'));
      rowsTd.textContent = rowsText(level);
      tr.appendChild(rowsTd);

      var yearsTd = el('td', 'cov-years');
      yearsTd.setAttribute('data-label', t('table.years'));
      yearsTd.textContent = formatYears(level.years);
      tr.appendChild(yearsTd);

      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
    card.appendChild(wrap);

    var tableNote = el('p', 'cov-table-note small muted');
    tableNote.textContent = t('table.rowsHint');
    card.appendChild(tableNote);

    var actions = el('div', 'coverage-card-actions');
    var zipLink = el('a', 'btn btn-sm coverage-zip-link');
    zipLink.href = packageUrl(entry.code);
    zipLink.setAttribute('data-dl-path', 'countries/' + entry.code + '.zip');
    zipLink.setAttribute('download', '');
    zipLink.rel = 'noopener';
    zipLink.textContent = size ? t('downloadZip', { size: size }) : t('downloadZipGeneric');
    actions.appendChild(zipLink);
    card.appendChild(actions);
    return card;
  }

  function renderResult() {
    if (!els.result) return;
    clearNode(els.result);

    if (state.loadState === 'idle' || state.loadState === 'loading') return;

    if (state.loadState === 'error') {
      var box = el('div', 'notice notice-warn coverage-error');
      var text = el('span', 'coverage-error-text');
      text.textContent = t('status.error');
      var actions = el('span', 'coverage-error-actions');
      var btn = el('button', 'btn btn-sm');
      btn.type = 'button';
      btn.setAttribute('data-cov-retry', '1');
      btn.textContent = t('retry');
      var manifest = el('a', 'coverage-manifest-link');
      manifest.href = DATA_URL;
      manifest.target = '_blank';
      manifest.rel = 'noopener';
      manifest.textContent = t('manifestLink');
      actions.appendChild(btn);
      actions.appendChild(manifest);
      box.appendChild(text);
      box.appendChild(actions);
      els.result.appendChild(box);
      return;
    }

    if (!state.selected) {
      var prompt = el('p', 'coverage-prompt small muted');
      prompt.textContent = t('prompt');
      els.result.appendChild(prompt);
      return;
    }
    var entry = state.byCode[state.selected];
    if (!entry) return;
    els.result.appendChild(buildResultCard(entry));
  }

  function onSearchInput() {
    state.query = els.searchInput.value || '';
    var filtered = getFiltered();
    if (state.loadState === 'ready') {
      var keep = false;
      for (var i = 0; i < filtered.length; i++) {
        if (filtered[i].code === state.selected) { keep = true; break; }
      }
      if (!keep) state.selected = filtered.length ? filtered[0].code : '';
    }
    rebuildSelect(filtered);
    renderStatus(filtered);
    renderResult();
  }

  function onSelectChange() {
    state.selected = els.select.value || '';
    renderResult();
  }

  function onLangChange() {
    state.lang = detectLang();
    applyStaticTexts();
    rebuildSelect();
    renderStatus();
    renderResult();
  }

  function loadData() {
    if (state.loadState === 'loading' || state.loadState === 'ready') return;
    state.loadState = 'loading';
    if (els.select) els.select.disabled = true;
    if (els.searchInput) els.searchInput.disabled = true;
    rebuildSelect();
    renderStatus();
    renderResult();

    if (typeof fetch !== 'function') {
      state.loadState = 'error';
      unlockControls();
      renderStatus();
      renderResult();
      return;
    }

    var done = false;
    var timer = root.setTimeout(function () {
      if (done) return;
      done = true;
      failLoad();
    }, 8000);

    fetch(DATA_URL, { cache: 'no-cache' })
      .then(function (resp) {
        if (!resp || !resp.ok) throw new Error('HTTP ' + (resp ? resp.status : 'error'));
        return resp.json();
      })
      .then(function (json) {
        if (done) return;
        done = true;
        root.clearTimeout(timer);
        try {
          ingest(json);
        } catch (e) {
          failLoad();
          return;
        }
        state.loadState = 'ready';
        unlockControls();
        rebuildSelect();
        renderStatus();
        renderResult();
      })
      .catch(function () {
        if (done) return;
        done = true;
        root.clearTimeout(timer);
        failLoad();
      });
  }

  function unlockControls() {
    if (els.select) els.select.disabled = false;
    if (els.searchInput) els.searchInput.disabled = false;
  }

  function failLoad() {
    state.loadState = 'error';
    unlockControls();
    renderStatus();
    renderResult();
  }

  function ingest(json) {
    if (!json || typeof json !== 'object' || !json.countries || typeof json.countries !== 'object' || Array.isArray(json.countries)) {
      throw new Error('invalid coverage payload');
    }
    var codes = Object.keys(json.countries);
    if (!codes.length) throw new Error('empty coverage payload');
    var entries = [];
    var byCode = {};
    for (var i = 0; i < codes.length; i++) {
      var code = codes[i];
      var entry = normalizeCountry(code, json.countries[code]);
      entries.push(entry);
      byCode[code] = entry;
    }
    state.entries = entries;
    state.byCode = byCode;
    state.version = typeof json.release_version === 'string' ? json.release_version : '';
    collectAliases();
  }

  function hashTargetsCoverage() {
    try {
      var h = (root.location && root.location.hash) || '';
      return decodeURIComponent(h.replace(/^#/, '')) === 'coverage-explorer';
    } catch (e) {
      return false;
    }
  }

  function ensureLoaded() {
    var details = doc.getElementById('coverage-explorer');
    if (!details || !details.open) return;
    if (state.loadState === 'idle') loadData();
  }

  function onDetailsToggle() {
    ensureLoaded();
  }

  function onHashChange() {
    if (!hashTargetsCoverage()) return;
    var details = doc.getElementById('coverage-explorer');
    if (details && !details.open) details.open = true;
    ensureLoaded();
  }

  function init() {
    appRoot = doc.getElementById('coverage-app');
    scopeRoot = doc.getElementById('coverage-explorer') || appRoot;
    if (!appRoot) return;
    var details = doc.getElementById('coverage-explorer');
    if (details && details.addEventListener) details.addEventListener('toggle', onDetailsToggle);
    if (root.addEventListener) root.addEventListener('hashchange', onHashChange);
    state.lang = detectLang();
    buildUI();
    applyStaticTexts();
    state.loadState = 'idle';
    rebuildSelect();
    renderStatus();
    renderResult();
    if (hashTargetsCoverage() && details) {
      details.open = true;
      ensureLoaded();
    }
  }

  if (doc.addEventListener) {
    doc.addEventListener('gtamap:langchange', function () {
      if (!appRoot) return;
      onLangChange();
    });
  }

  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  root.HomeCoverage = {
    LANGS: LANGS.slice(),
    TEXTS: TEXTS,
    DATA_URL: DATA_URL,
    formatYears: formatYears,
    formatBytes: fmtBytes,
    normalizeYears: normalizeYears,
    getState: function () { return state; }
  };
})();
