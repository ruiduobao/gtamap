/* About page copy refresh for GTAmap v1.1.
   Page-scoped i18n overrides only (loaded by about.html after i18n-extra.js).
   Column order follows GTAMAP_I18N.LANGS: en, zh, ja, fr, ko, pt, de, hi, es. */
(function () {
  'use strict';
  var api = window.GTAMAP_I18N;
  if (!api || !api.packs) return;
  var rows = {
    'about.scale.lead': [
      'The data is “full coverage at graded precision”: all 243 country/territory entities plus 1 region package (China Taiwan region, TWN) — 244 packages in total — are present, and precision is stated honestly package by package.',
      '数据是“全覆盖、分级精度”：243 个国家/地区实体加 1 个地区包（中国台湾地区，TWN）——共 244 个包——全部有收录，精度则逐包如实标注。',
      'データは「全カバー、精度は段階的」です。243 の国・地域エンティティに 1 つの地域パッケージ（中国台湾地域、TWN）を加えた計 244 パッケージをすべて収録し、精度はパッケージごとに正直に示します。',
      'Les données sont « à couverture complète et précision graduée » : les 243 entités pays/territoires plus 1 paquet de région (région de Taïwan, Chine, TWN) — 244 paquets au total — sont présents, et la précision est annoncée honnêtement paquet par paquet.',
      '데이터는 “전면 커버, 단계별 정밀도”입니다. 243개 국가/지역 실체에 1개 지역 패키지(중국 타이완 지역, TWN)를 더한 총 244개 패키지를 모두 담고 정밀도는 패키지마다 솔직히 표기합니다.',
      'Os dados são “cobertura total com precisão graduada”: as 243 entidades país/território mais 1 pacote de região (região de Taiwan, China, TWN) — 244 pacotes no total — estão presentes, e a precisão é declarada honestamente pacote por pacote.',
      'Die Daten sind „vollständig abgedeckt bei abgestufter Genauigkeit“: Alle 243 Länder-/Gebietseinheiten plus 1 Regionalpaket (Region Taiwan, China, TWN) – insgesamt 244 Pakete – sind vorhanden; die Genauigkeit wird Paket für Paket offen angegeben.',
      'डेटा “पूर्ण कवरेज, स्तरित सटीकता” है: सभी 243 देश/क्षेत्र इकाइयाँ और 1 क्षेत्र पैकेज (चीन ताइवान क्षेत्र, TWN) — कुल 244 पैकेज — मौजूद हैं, और सटीकता प्रत्येक पैकेज के लिए ईमानदारी से बताई गई है।',
      'Los datos son «cobertura completa con precisión graduada»: las 243 entidades país/territorio más 1 paquete de región (región de Taiwán, China, TWN) — 244 paquetes en total — están presentes, y la precisión se declara con honestidad paquete por paquete.'
    ],
    'about.scale.caption': ["Global unit counts and real-geometry coverage in the 2025 anchor snapshot (v1.1 raw manifest rows)", "2025 锚点快照的全球单元数与真实几何覆盖率（v1.1 清单原始行）", "2025 アンカースナップショットの世界のユニット数と実ジオメトリ収録率（v1.1 マニフェスト生行）", "Nombre d’unités mondiales et couverture en géométrie réelle dans l’instantané d’ancrage 2025 (lignes brutes du manifeste v1.1)", "2025 기준 스냅샷 전 세계 단위 수와 실제 지오메트리 범위(v1.1 매니페스트 원시 행)", "Contagens globais de unidades e cobertura de geometria real na instantânea âncora 2025 (linhas brutas do manifesto v1.1)", "Globale Einheitenzahlen und Abdeckung mit echter Geometrie im Anker-Snapshot 2025 (Rohmanifest-Zeilen v1.1)", "2025 एंकर स्नैपशॉट में वैश्विक इकाई संख्याएँ और वास्तविक ज्यामिति कवरेज (v1.1 मूल मेनिफेस्ट पंक्तियाँ)", "Recuentos globales de unidades y cobertura de geometría real en la instantánea ancla 2025 (filas brutas del manifiesto v1.1)"],
    'about.scale.coverageNote': ["Global 2025 anchor snapshot, raw v1.1 manifest rows (243 / 3,492 / 55,075; 58,810 total; a release anchor, not a same-year measurement for every unit). Real-geometry counts are the published 2025 GeoParquet audit values: ADM0 232 / ADM1 3,420 / ADM2 54,151, giving 95.5% / 97.9% / 98.3% over those raw-row denominators (see <a href=\"catalog.json\"><code>catalog.json</code></a> and <a href=\"docs.html?doc=methods\">Methods</a>). <code>conf_grade</code> is a separate source-provenance score and does not replace this geometry count (see the next table). PRI ADM1: raw 2025 = 3,492; revised = 3,478 (index); default map display = 3,477; 97.9% uses raw 3,492. Source: 2025 global GeoParquet audit and raw v1.1 manifest rows.", "2025 全球锚点快照，v1.1 清单原始行（243 / 3,492 / 55,075；合计 58,810 行；属发布锚点，不代表每个单元都在同年实测）。真实几何采用已发布的 2025 GeoParquet 审核数值：ADM0 232 / ADM1 3,420 / ADM2 54,151，以上述原始行分母计算得 95.5% / 97.9% / 98.3%（见 <a href=\"catalog.json\"><code>catalog.json</code></a> 与 <a href=\"docs.html?doc=methods\">方法学摘要</a>）。<code>conf_grade</code> 是独立的来源置信度字段，不替代该几何计数（见下表）。PRI ADM1：2025 原始 3,492；修正 3,478（索引）；地图默认显示 3,477；97.9% 采用原始 3,492。来源：2025 全球 GeoParquet 审计与 v1.1 原始清单行。", "2025 年世界アンカースナップショット、v1.1 マニフェスト生行（243 / 3,492 / 55,075、合計 58,810 行。リリース用アンカーであり、全ユニットが同年実測という意味ではありません）。実ジオメトリは公開済みの 2025 GeoParquet 監査値（ADM0 232 / ADM1 3,420 / ADM2 54,151）を用い、上記の生行分母で 95.5% / 97.9% / 98.3% となります（<a href=\"catalog.json\"><code>catalog.json</code></a> と <a href=\"docs.html?doc=methods\">Methods</a> を参照）。<code>conf_grade</code> は別個の出典・信頼度スコアであり、この幾何件数の代わりではありません（次表参照）。PRI ADM1：2025 生 = 3,492、修正 = 3,478（索引）、地図既定表示 = 3,477。97.9% は生 3,492 を使用。出典：2025 年世界 GeoParquet 監査および v1.1 生マニフェスト行。", "Instantané d’ancrage mondial 2025, lignes brutes du manifeste v1.1 (243 / 3 492 / 55 075 ; 58 810 au total ; ancrage de publication, pas une mesure de la même année pour chaque unité). Les comptes de géométrie réelle sont les valeurs d’audit GeoParquet 2025 publiées : ADM0 232 / ADM1 3 420 / ADM2 54 151, soit 95,5 % / 97,9 % / 98,3 % sur ces dénominateurs de lignes brutes (voir <a href=\"catalog.json\"><code>catalog.json</code></a> et <a href=\"docs.html?doc=methods\">Methods</a>). <code>conf_grade</code> est un score distinct de provenance de source et ne remplace pas ce compte géométrique (voir le tableau suivant). PRI ADM1 : brut 2025 = 3 492 ; révisé = 3 478 (index) ; affichage carte par défaut = 3 477 ; 97,9 % utilise le brut 3 492. Source : audit GeoParquet mondial 2025 et lignes brutes du manifeste v1.1.", "2025 전 세계 기준 앵커 스냅샷, v1.1 매니페스트 원시 행(243 / 3,492 / 55,075; 합계 58,810행; 릴리스 기준 앵커이며 모든 단위가 같은 해에 실측되었다는 뜻은 아님). 실제 지오메트리 수치는 공개된 2025 GeoParquet 감사 값(ADM0 232 / ADM1 3,420 / ADM2 54,151)이며, 위 원시 행 분모로 95.5% / 97.9% / 98.3%입니다(<a href=\"catalog.json\"><code>catalog.json</code></a> 및 <a href=\"docs.html?doc=methods\">Methods</a> 참조). <code>conf_grade</code>는 별도의 출처 신뢰도 점수로 이 지오메트리 집계를 대체하지 않습니다(아래 표 참조). PRI ADM1: 2025 원시 = 3,492; 수정 = 3,478(색인); 지도 기본 표시 = 3,477; 97.9%는 원시 3,492 사용. 출처: 2025 전 세계 GeoParquet 감사 및 v1.1 원시 매니페스트 행.", "Instantânea âncora global de 2025, linhas brutas do manifesto v1.1 (243 / 3.492 / 55.075; 58.810 no total; referência de release, não uma medição do mesmo ano para cada unidade). As contagens de geometria real são os valores publicados da auditoria GeoParquet 2025: ADM0 232 / ADM1 3.420 / ADM2 54.151, resultando em 95,5% / 97,9% / 98,3% sobre esses denominadores de linhas brutas (veja <a href=\"catalog.json\"><code>catalog.json</code></a> e <a href=\"docs.html?doc=methods\">Methods</a>). <code>conf_grade</code> é uma pontuação separada de proveniência da fonte e não substitui essa contagem geométrica (veja a tabela seguinte). PRI ADM1: bruto 2025 = 3.492; revisado = 3.478 (índice); exibição padrão do mapa = 3.477; 97,9% usa o bruto 3.492. Fonte: auditoria GeoParquet global de 2025 e linhas brutas do manifesto v1.1.", "Globaler Anker-Snapshot 2025, Rohzeilen des v1.1-Manifests (243 / 3.492 / 55.075; insgesamt 58.810; Release-Anker, keine Messung desselben Jahres für jede Einheit). Die Werte für echte Geometrie sind die veröffentlichten GeoParquet-Auditwerte 2025: ADM0 232 / ADM1 3.420 / ADM2 54.151, also 95,5 % / 97,9 % / 98,3 % über diese Rohzeilen-Nenner (siehe <a href=\"catalog.json\"><code>catalog.json</code></a> und <a href=\"docs.html?doc=methods\">Methods</a>). <code>conf_grade</code> ist eine separate Quellenherkunftsbewertung und ersetzt diese Geometriezählung nicht (siehe nächste Tabelle). PRI ADM1: roh 2025 = 3.492; korrigiert = 3.478 (Index); Standardkartenanzeige = 3.477; 97,9 % nutzt roh 3.492. Quelle: globales GeoParquet-Audit 2025 und Rohmanifest-Zeilen v1.1.", "वैश्विक 2025 एंकर स्नैपशॉट, v1.1 मेनिफ़ेस्ट की मूल पंक्तियाँ (243 / 3,492 / 55,075; कुल 58,810; यह रिलीज़ एंकर है, हर इकाई के लिए उसी वर्ष का मापन नहीं)। वास्तविक ज्यामिति की संख्याएँ प्रकाशित 2025 GeoParquet ऑडिट मान हैं: ADM0 232 / ADM1 3,420 / ADM2 54,151, जो इन मूल-पंक्ति हरों पर 95.5% / 97.9% / 98.3% देती हैं (<a href=\"catalog.json\"><code>catalog.json</code></a> और <a href=\"docs.html?doc=methods\">Methods</a> देखें)। <code>conf_grade</code> एक अलग स्रोत-प्रामाणिकता स्कोर है और इस ज्यामिति गणना का विकल्प नहीं है (अगली तालिका देखें)। PRI ADM1: मूल 2025 = 3,492; संशोधित = 3,478 (इंडेक्स); मानचित्र डिफ़ॉल्ट दिखावट = 3,477; 97.9% मूल 3,492 का उपयोग करता है। स्रोत: 2025 वैश्विक GeoParquet ऑडिट और v1.1 मूल मेनिफ़ेस्ट पंक्तियाँ।", "Instantánea ancla global de 2025, filas brutas del manifiesto v1.1 (243 / 3.492 / 55.075; 58.810 en total; ancla de publicación, no una medición del mismo año para cada unidad). Los recuentos de geometría real son los valores de auditoría GeoParquet 2025 publicados: ADM0 232 / ADM1 3.420 / ADM2 54.151, que dan 95,5% / 97,9% / 98,3% sobre esos denominadores de filas brutas (véase <a href=\"catalog.json\"><code>catalog.json</code></a> y <a href=\"docs.html?doc=methods\">Methods</a>). <code>conf_grade</code> es una puntuación separada de procedencia de la fuente y no sustituye este recuento geométrico (véase la tabla siguiente). PRI ADM1: bruto 2025 = 3.492; revisado = 3.478 (índice); visualización predeterminada del mapa = 3.477; 97,9% usa el bruto 3.492. Fuente: auditoría GeoParquet global de 2025 y filas brutas del manifiesto v1.1."],
    'about.scale.stat.packages': [
      'Time-series packages',
      '时间序列包',
      '時系列パッケージ',
      'Paquets de séries temporelles',
      '시계열 패키지',
      'Pacotes de séries temporais',
      'Zeitreihenpakete',
      'समय-श्रृंखला पैकेज',
      'Paquetes de series temporales'
    ],
    'about.scale.stat.packagesNote': [
      '244 packages: 243 country/territory entities + 1 region (China Taiwan region, TWN)',
      '244 个包：243 个国家/地区实体 + 1 个地区（中国台湾地区，TWN）',
      '244 パッケージ：243 の国・地域エンティティ + 1 地域（中国台湾地域、TWN）',
      '244 paquets : 243 entités pays/territoires + 1 région (région de Taïwan, Chine, TWN)',
      '244개 패키지: 243개 국가/지역 실체 + 1개 지역(중국 타이완 지역, TWN)',
      '244 pacotes: 243 entidades país/território + 1 região (região de Taiwan, China, TWN)',
      '244 Pakete: 243 Länder-/Gebietseinheiten + 1 Region (Region Taiwan, China, TWN)',
      '244 पैकेज: 243 देश/क्षेत्र इकाइयाँ + 1 क्षेत्र (चीन ताइवान क्षेत्र, TWN)',
      '244 paquetes: 243 entidades país/territorio + 1 región (región de Taiwán, China, TWN)'
    ],
    'about.scale.lead2': [
      'GTAmap covers “the globe”, but <strong>not “the globe year by year”</strong>. The number of package snapshot years varies enormously: 5 packages have 27–34 snapshot years, while most have only 1–5. Counts are distinct package snapshot years across all levels; a snapshot label is not necessarily an actual annual observation (some are backfilled or GADM anchors), and gaps are left unfilled. The table below groups all 244 packages by number of snapshot years — use it to judge whether a package supports year-by-year analysis.',
      'GTAmap 覆盖“全球”，但<strong>不是“全球逐年”</strong>。各包的快照年数差异极大：5 个包有 27–34 个快照年，多数包只有 1–5 个。计数为各包所有层级去重后的快照年数；快照标签不一定代表真实年度观测（部分为回填或 GADM 锚点），且缺口不插值。下表按快照年数对全部 244 个包分组，请据此判断某个包能否用于逐年分析。',
      'GTAmap は「世界」をカバーしますが、<strong>「世界を毎年」カバーするわけではありません</strong>。パッケージごとのスナップショット年数は大きく異なり、5 パッケージが 27～34 年、大半は 1～5 年です。件数は全階層を通じたパッケージごとの重複除去したスナップショット年数であり、スナップショットのラベルは必ずしも実際の年次観測ではありません（一部は遡及充填や GADM アンカー）。欠落は補間しません。下表は全 244 パッケージをスナップショット年数で分類したものなので、年次分析に使えるかの判断にご利用ください。',
      'GTAmap couvre « le monde », mais <strong>pas « le monde année par année »</strong>. Le nombre d’années d’instantané par paquet varie énormément : 5 paquets ont 27–34 années, la plupart seulement 1–5. Les comptes sont les années d’instantané distinctes par paquet, tous niveaux confondus ; une étiquette d’instantané n’est pas nécessairement une observation annuelle réelle (certaines sont rétro-remplies ou des ancrages GADM) et les lacunes ne sont pas comblées. Le tableau regroupe les 244 paquets par nombre d’années — utilisez-le pour juger si un paquet permet une analyse annuelle.',
      'GTAmap은 “전 세계”를 다루지만 <strong>“매년 전 세계”를 다루지는 않습니다</strong>. 패키지별 스냅샷 연도 수는 크게 달라 5개 패키지는 27–34개 연도, 대부분은 1–5개뿐입니다. 집계는 모든 수준을 합쳐 패키지별 중복을 제거한 스냅샷 연도 수이며, 스냅샷 라벨이 반드시 실제 연도 관측은 아닙니다(일부는 소급 채움 또는 GADM 앵커). 빈틈은 채우지 않습니다. 아래 표는 244개 패키지를 스냅샷 연도 수로 묶은 것이니 연도별 분석 가능 여부 판단에 사용하세요.',
      'O GTAmap cobre “o globo”, mas <strong>não “o globo ano a ano”</strong>. O número de anos de instantâneo por pacote varia muito: 5 pacotes têm 27–34 anos, a maioria apenas 1–5. As contagens são anos de instantâneo distintos por pacote, em todos os níveis; um rótulo de instantâneo não é necessariamente uma observação anual real (alguns são preenchidos retrospectivamente ou âncoras GADM), e lacunas não são preenchidas. A tabela agrupa os 244 pacotes pelo número de anos — use-a para julgar se um pacote permite análise anual.',
      'GTAmap deckt „die Erde“ ab, aber <strong>nicht „die Erde Jahr für Jahr“</strong>. Die Zahl der Snapshot-Jahre pro Paket variiert stark: 5 Pakete haben 27–34 Snapshot-Jahre, die meisten nur 1–5. Gezählt werden distincte Snapshot-Jahre pro Paket über alle Ebenen; ein Snapshot-Label ist nicht unbedingt eine echte Jahresbeobachtung (manche sind rückwärts gefüllt oder GADM-Anker), und Lücken werden nicht interpoliert. Die Tabelle gruppiert alle 244 Pakete nach Snapshot-Jahren — nutzen Sie sie zur Beurteilung, ob ein Paket Jahresanalysen trägt.',
      'GTAmap “वैश्विक” कवरेज देता है, पर <strong>“हर वर्ष वैश्विक” नहीं</strong>। प्रति पैकेज स्नैपशॉट वर्षों की संख्या बहुत भिन्न है: 5 पैकेजों में 27–34 स्नैपशॉट वर्ष हैं, अधिकांश में केवल 1–5। गणनाएँ सभी स्तरों में पैकेज-वार अलग-अलग स्नैपशॉट वर्ष हैं; स्नैपशॉट लेबल ज़रूरी नहीं कि वास्तविक वार्षिक अवलोकन हो (कुछ बैकफ़िल या GADM एंकर हैं), और रिक्त स्थान भरे नहीं जाते। नीचे की तालिका सभी 244 पैकेजों को स्नैपशॉट वर्षों की संख्या से समूहित करती है — इससे तय करें कि कोई पैकेज वर्ष-दर-वर्ष विश्लेषण के लिए उपयुक्त है या नहीं।',
      'GTAmap cubre «el globo», pero <strong>no «el globo año tras año»</strong>. El número de años de instantánea por paquete varía enormemente: 5 paquetes tienen 27–34 años, la mayoría solo 1–5. Los recuentos son años de instantánea distintos por paquete, en todos los niveles; una etiqueta de instantánea no es necesariamente una observación anual real (algunas son rellenos retroactivos o anclas GADM), y los huecos no se rellenan. La tabla agrupa los 244 paquetes por número de años — úsela para juzgar si un paquete admite análisis anual.'
    ],
    'about.scale.caption2': [
      'Temporal coverage of the v1.1 release by package snapshot years (denominator: 244 packages)',
      'v1.1 各包快照年数的时间覆盖（分母：244 个包）',
      'v1.1 のパッケージ別スナップショット年数による時間範囲（分母：244 パッケージ）',
      'Couverture temporelle de la version v1.1 par années d’instantané des paquets (dénominateur : 244 paquets)',
      '패키지별 스냅샷 연도에 따른 v1.1 시간 범위(분모: 244개 패키지)',
      'Cobertura temporal da versão v1.1 por anos de instantâneo dos pacotes (denominador: 244 pacotes)',
      'Zeitliche Abdeckung der Version v1.1 nach Snapshot-Jahren der Pakete (Nenner: 244 Pakete)',
      'पैकेज स्नैपशॉट वर्षों के अनुसार v1.1 की कालिक कवरेज (हर: 244 पैकेज)',
      'Cobertura temporal de la versión v1.1 por años de instantánea de los paquetes (denominador: 244 paquetes)'
    ],
    'about.scale.foot': [
      'Source: <code>assets/country-coverage.json</code> (v1.1, 244 packages). Counts are distinct package snapshot years per package across ADM0–ADM3, not counts of actual annual observations; the separate 2025 global anchor layer is not included. The superseded v1.0 baseline (233 packages, 518,916 rows) is recorded in Version history.',
      '来源：<code>assets/country-coverage.json</code>（v1.1，244 个包）。计数为各包 ADM0–ADM3 去重后的快照年数，并非真实年度观测数；单独的 2025 全球锚点层不在此表内。已被取代的 v1.0 基线（233 个包、518,916 行）见版本历史。',
      '出典：<code>assets/country-coverage.json</code>（v1.1、244 パッケージ）。件数は各パッケージの ADM0–ADM3 を通じた重複除去スナップショット年数であり、実際の年次観測数ではありません。別枠の 2025 年世界アンカー層は含みません。置き換えられた v1.0 基準（233 パッケージ、518,916 行）はバージョン履歴に記載しています。',
      'Source : <code>assets/country-coverage.json</code> (v1.1, 244 paquets). Les comptes sont les années d’instantané distinctes par paquet, ADM0–ADM3 confondus, pas des observations annuelles réelles ; la couche d’ancrage mondiale 2025 séparée n’est pas incluse. La référence v1.0 remplacée (233 paquets, 518 916 lignes) est consignée dans l’historique des versions.',
      '출처: <code>assets/country-coverage.json</code>(v1.1, 244개 패키지). 집계는 패키지별 ADM0–ADM3를 합쳐 중복을 제거한 스냅샷 연도 수이며 실제 연도 관측 수가 아닙니다. 별도의 2025 전 세계 기준 연도 레이어는 포함하지 않습니다. 대체된 v1.0 기준(233개 패키지, 518,916행)은 버전 기록에 있습니다.',
      'Fonte: <code>assets/country-coverage.json</code> (v1.1, 244 pacotes). As contagens são anos de instantâneo distintos por pacote em ADM0–ADM3, não observações anuais reais; a camada separada de âncora global de 2025 não está incluída. A linha de base v1.0 substituída (233 pacotes, 518.916 linhas) está no Histórico de versões.',
      'Quelle: <code>assets/country-coverage.json</code> (v1.1, 244 Pakete). Gezählt werden distincte Snapshot-Jahre pro Paket über ADM0–ADM3, keine echten Jahresbeobachtungen; die separate globale Anker-Ebene 2025 ist nicht enthalten. Die abgelöste v1.0-Basis (233 Pakete, 518.916 Zeilen) steht in der Versionshistorie.',
      'स्रोत: <code>assets/country-coverage.json</code> (v1.1, 244 पैकेज)। गणनाएँ प्रति पैकेज ADM0–ADM3 में अलग-अलग स्नैपशॉट वर्ष हैं, वास्तविक वार्षिक अवलोकन नहीं; अलग 2025 वैश्विक एंकर परत इसमें शामिल नहीं है। प्रतिस्थापित v1.0 आधार (233 पैकेज, 518,916 पंक्तियाँ) संस्करण इतिहास में दर्ज है।',
      'Fuente: <code>assets/country-coverage.json</code> (v1.1, 244 paquetes). Los recuentos son años de instantánea distintos por paquete en ADM0–ADM3, no observaciones anuales reales; la capa separada de ancla global de 2025 no se incluye. La línea base v1.0 sustituida (233 paquetes, 518.916 filas) figura en el Historial de versiones.'
    ],
    'about.scale.dist3.note': [
      'France 10, Latvia 14, Finland 14, Portugal 13, Switzerland 11, etc.',
      '法国 10、拉脱维亚 14、芬兰 14、葡萄牙 13、瑞士 11 期等',
      'フランス 10、ラトビア 14、フィンランド 14、ポルトガル 13、スイス 11 年など',
      'France 10, Lettonie 14, Finlande 14, Portugal 13, Suisse 11, etc.',
      '프랑스 10, 라트비아 14, 핀란드 14, 포르투갈 13, 스위스 11 등',
      'França 10, Letônia 14, Finlândia 14, Portugal 13, Suíça 11, etc.',
      'Frankreich 10, Lettland 14, Finnland 14, Portugal 13, Schweiz 11 usw.',
      'फ़्रांस 10, लातविया 14, फ़िनलैंड 14, पुर्तगाल 13, स्विट्ज़रलैंड 11 आदि',
      'Francia 10, Letonia 14, Finlandia 14, Portugal 13, Suiza 11, etc.'
    ],
    'about.grades.caption': [
      'Number of country/territory entities per grade with typical sources (v1.1 2025 snapshot; 243 entities)',
      'A–D 四级来源的国家/地区实体数量与典型来源（v1.1 2025 快照；243 个实体）',
      '等級別の国・地域エンティティ数と代表的な出典（v1.1 2025 スナップショット、243 エンティティ）',
      'Nombre d’entités pays/territoires par note avec sources typiques (instantané v1.1 2025 ; 243 entités)',
      '등급별 국가/지역 실체 수와 대표 출처(v1.1 2025 스냅샷, 243개 실체)',
      'Número de entidades país/território por grau com fontes típicas (instantâneo v1.1 2025; 243 entidades)',
      'Anzahl der Länder-/Gebietseinheiten je Grad mit typischen Quellen (v1.1-Snapshot 2025; 243 Einheiten)',
      'ग्रेड-वार देश/क्षेत्र इकाइयों की संख्या और सामान्य स्रोत (v1.1 2025 स्नैपशॉट; 243 इकाइयाँ)',
      'Número de entidades país/territorio por grado con fuentes típicas (instantánea v1.1 2025; 243 entidades)'
    ],
    'about.grades.typ.a': [
      'National statistical and mapping agencies (e.g., IBGE, US Census TIGER, MLIT, CTAmap, IGN, BKG)',
      '国家统计与测绘机构（如 IBGE、美国 Census TIGER、日本 MLIT、CTAmap、法国 IGN、德国 BKG）',
      '各国の統計・地図機関（例：IBGE、米国 Census TIGER、MLIT、CTAmap、IGN、BKG）',
      'Instituts nationaux de statistique et de cartographie (p. ex. IBGE, US Census TIGER, MLIT, CTAmap, IGN, BKG)',
      '국가 통계·측지 기관(예: IBGE, 미국 Census TIGER, MLIT, CTAmap, IGN, BKG)',
      'Órgãos nacionais de estatística e mapeamento (ex.: IBGE, US Census TIGER, MLIT, CTAmap, IGN, BKG)',
      'Nationale Statistik- und Kartierungsbehörden (z. B. IBGE, US Census TIGER, MLIT, CTAmap, IGN, BKG)',
      'राष्ट्रीय सांख्यिकी और मानचित्रण संस्थाएँ (जैसे IBGE, US Census TIGER, MLIT, CTAmap, IGN, BKG)',
      'Organismos nacionales de estadística y cartografía (p. ej., IBGE, US Census TIGER, MLIT, CTAmap, IGN, BKG)'
    ],
    'about.grades.typ.b': [
      'OCHA COD-AB, geoBoundaries and other aggregators; GADM version anchors',
      'OCHA COD-AB、geoBoundaries 等聚合器；GADM 版本锚点',
      'OCHA COD-AB、geoBoundaries などの集約元、GADM バージョンアンカー',
      'OCHA COD-AB, geoBoundaries et autres agrégateurs ; ancrages de version GADM',
      'OCHA COD-AB, geoBoundaries 등 집계기관, GADM 버전 앵커',
      'OCHA COD-AB, geoBoundaries e outros agregadores; âncoras de versão GADM',
      'OCHA COD-AB, geoBoundaries und andere Aggregatoren; GADM-Versionsanker',
      'OCHA COD-AB, geoBoundaries और अन्य एग्रीगेटर; GADM संस्करण एंकर',
      'OCHA COD-AB, geoBoundaries y otros agregadores; anclas de versión GADM'
    ],
    'about.grades.typ.c': [
      'OSM full-history pipeline or third-party digitisation',
      'OSM 全历史管线或第三方数字化',
      'OSM フルヒストリー処理または第三者によるデジタル化',
      'Chaîne d’historique complet OSM ou numérisation tierce',
      'OSM 전체 이력 파이프라인 또는 제3자 디지털화',
      'Pipeline de histórico completo do OSM ou digitalização de terceiros',
      'OSM-Vollhistorien-Pipeline oder Digitalisierung durch Dritte',
      'OSM पूर्ण-इतिहास पाइपलाइन या तृतीय-पक्ष डिजिटलीकरण',
      'Flujo de historial completo de OSM o digitalización de terceros'
    ],
    'about.grades.typ.d': [
      'Derived, composite or research-inferred geometry',
      '派生、合成或研究推断的几何',
      '派生・合成または研究による推定ジオメトリ',
      'Géométrie dérivée, composite ou inférée par la recherche',
      '파생·합성 또는 연구 추론 지오메트리',
      'Geometria derivada, composta ou inferida por pesquisa',
      'Abgeleitete, zusammengesetzte oder forschungsseitig inferierte Geometrie',
      'व्युत्पन्न, संयुक्त या शोध-अनुमानित ज्यामिति',
      'Geometría derivada, compuesta o inferida por investigación'
    ],
    'about.grades.caliber': ["The table assigns each of the 243 country/territory entities (excluding the separate TWN region package) its most conservative grade across ADM0–ADM2 in the 2025 v1.1 snapshot. The 2025 ADM2 feature counts use the separate 55,075-feature denominator: A 31,452 · B 20,183 · C 2,815 · D 625; use each feature’s <code>conf_grade</code>. <code>conf_grade</code> records source provenance/confidence; real-geometry coverage is the separate published 2025 audit count in the scale table (grade A/B is not an official-geometry total).", "本表按 2025 年 v1.1 快照，给 243 个国家/地区实体（不含单独的 TWN 地区包）赋予 ADM0–ADM2 中最保守的等级。2025 年 ADM2 要素等级采用独立的 55,075 要素分母：A 31,452 · B 20,183 · C 2,815 · D 625；分析时请使用要素自身的 <code>conf_grade</code>。<code>conf_grade</code> 记录来源/置信度；真实几何覆盖率是“规模与覆盖”表中独立的已发布 2025 审核数值（A/B 级不是官方几何总量）。", "本表は 2025 年 v1.1 スナップショットで、243 の国・地域エンティティ（別枠の TWN 地域パッケージを除く）に ADM0–ADM2 で最も保守的な等級を割り当てます。2025 年 ADM2 の要素等級は別の 55,075 要素分母を用い、A 31,452 · B 20,183 · C 2,815 · D 625 です。分析には各要素の <code>conf_grade</code> を使用してください。<code>conf_grade</code> は出典・信頼度を記録するもので、実ジオメトリ収録率は「規模と範囲」表の別個の公開済み 2025 年監査値です（A/B 等級は公式ジオメトリ総量ではありません）。", "Le tableau attribue à chacune des 243 entités pays/territoires (hors le paquet de région TWN distinct) sa note la plus prudente sur ADM0–ADM2 dans l’instantané v1.1 2025. Les comptes des objets ADM2 2025 utilisent le dénominateur séparé de 55 075 objets : A 31 452 · B 20 183 · C 2 815 · D 625 ; utilisez le <code>conf_grade</code> de chaque objet. <code>conf_grade</code> enregistre provenance/confiance de la source ; la couverture en géométrie réelle est le compte d’audit 2025 publié séparé dans le tableau d’échelle (les notes A/B ne sont pas un total de géométrie officielle).", "이 표는 2025 v1.1 스냅샷에서 243개 국가/지역 실체(별도 TWN 지역 패키지 제외)에 ADM0–ADM2 중 가장 보수적인 등급을 부여합니다. 2025년 ADM2 피처 등급은 별도의 55,075개 피처 분모를 사용하며 A 31,452 · B 20,183 · C 2,815 · D 625입니다. 분석에는 각 피처의 <code>conf_grade</code>를 사용하세요. <code>conf_grade</code>는 출처/신뢰도를 기록하며, 실제 지오메트리 범위는 “규모와 범위” 표의 별도 공개 2025 감사 수치입니다(A/B 등급은 공식 지오메트리 총계가 아님).", "A tabela atribui a cada uma das 243 entidades país/território (excluindo o pacote separado da região TWN) seu grau mais conservador em ADM0–ADM2 no instantâneo v1.1 2025. As contagens de feições ADM2 de 2025 usam o denominador separado de 55.075 feições: A 31.452 · B 20.183 · C 2.815 · D 625; use o <code>conf_grade</code> de cada feição. <code>conf_grade</code> registra proveniência/confiança da fonte; a cobertura de geometria real é a contagem de auditoria 2025 publicada separadamente na tabela de escala (graus A/B não são um total de geometria oficial).", "Die Tabelle ordnet jeder der 243 Länder-/Gebietseinheiten (ohne das separate TWN-Regionalpaket) im v1.1-Snapshot 2025 den vorsichtigsten Grad über ADM0–ADM2 zu. Die ADM2-Objektzahlen 2025 nutzen den separaten Nenner von 55.075 Objekten: A 31.452 · B 20.183 · C 2.815 · D 625; nutzen Sie den <code>conf_grade</code> jedes Objekts. <code>conf_grade</code> erfasst Quellenherkunft/Vertrauen; die Abdeckung mit echter Geometrie ist die separate veröffentlichte Audit-Zahl 2025 in der Maßstabstabelle (A/B-Grade sind keine offizielle Geometrie-Gesamtzahl).", "तालिका 2025 v1.1 स्नैपशॉट में प्रत्येक 243 देश/क्षेत्र इकाई (अलग TWN क्षेत्र पैकेज को छोड़कर) को ADM0–ADM2 में सबसे सतर्क ग्रेड देती है। 2025 ADM2 फ़ीचर गणनाएँ अलग 55,075-फ़ीचर हर का उपयोग करती हैं: A 31,452 · B 20,183 · C 2,815 · D 625; विश्लेषण के लिए प्रत्येक फ़ीचर का <code>conf_grade</code> उपयोग करें। <code>conf_grade</code> स्रोत प्रामाणिकता/विश्वास दर्ज करता है; वास्तविक ज्यामिति कवरेज “पैमाना और कवरेज” तालिका में अलग प्रकाशित 2025 ऑडिट संख्या है (A/B ग्रेड आधिकारिक ज्यामिति का कुल नहीं हैं)।", "La tabla asigna a cada una de las 243 entidades país/territorio (excluido el paquete separado de la región TWN) su grado más conservador en ADM0–ADM2 en la instantánea v1.1 2025. Los recuentos de entidades ADM2 de 2025 usan el denominador separado de 55.075 entidades: A 31.452 · B 20.183 · C 2.815 · D 625; use el <code>conf_grade</code> de cada entidad. <code>conf_grade</code> registra procedencia/confianza de la fuente; la cobertura de geometría real es el recuento de auditoría 2025 publicado por separado en la tabla de escala (los grados A/B no son un total de geometría oficial)."],
    'about.grades.caption2': [
      'Source channel distribution (<code>src_type</code>; v1.1 per-country provenance index; 244 packages; a package may use several channels)',
      '来源通道分布（<code>src_type</code> 字段；v1.1 逐国来源索引；244 个包；一个包可用多个通道）',
      '出典チャネル分布（<code>src_type</code>、v1.1 国別出典索引、244 パッケージ。1 パッケージが複数チャネルを使う場合があります）',
      'Répartition des canaux de source (<code>src_type</code> ; index de provenance par pays v1.1 ; 244 paquets ; un paquet peut utiliser plusieurs canaux)',
      '출처 채널 분포(<code>src_type</code>; v1.1 국가별 출처 색인; 244개 패키지; 한 패키지가 여러 채널을 쓸 수 있음)',
      'Distribuição de canais de fonte (<code>src_type</code>; índice de proveniência por país v1.1; 244 pacotes; um pacote pode usar vários canais)',
      'Quellkanal-Verteilung (<code>src_type</code>; v1.1-Herkunftsindex je Land; 244 Pakete; ein Paket kann mehrere Kanäle nutzen)',
      'स्रोत चैनल वितरण (<code>src_type</code>; v1.1 देश-वार स्रोत सूचकांक; 244 पैकेज; एक पैकेज कई चैनल उपयोग कर सकता है)',
      'Distribución de canales de fuente (<code>src_type</code>; índice de procedencia por país v1.1; 244 paquetes; un paquete puede usar varios canales)'
    ],
    'about.grades.chan.unNote': [
      'Official data via UN / OCHA aggregator',
      '经联合国 / OCHA 聚合器转载的官方数据',
      '国連 / OCHA 集約元経由の公式データ',
      'Données officielles via un agrégateur ONU / OCHA',
      'UN / OCHA 집계기관 경유 공식 데이터',
      'Dados oficiais via agregador ONU / OCHA',
      'Offizielle Daten über UN-/OCHA-Aggregator',
      'संयुक्त राष्ट्र / OCHA एग्रीगेटर के माध्यम से आधिकारिक डेटा',
      'Datos oficiales mediante agregador ONU / OCHA'
    ],
    'about.grades.chan.gadmNote': [
      'GADM fallback source records (channel count; see geometry provenance below)',
      'GADM 回退来源记录（通道计数；几何来源见下表）',
      'GADM フォールバック出典レコード（チャネル数。ジオメトリ出典は下記参照）',
      'Enregistrements de source de repli GADM (compte par canal ; voir la provenance géométrique ci-dessous)',
      'GADM 대체 출처 레코드(채널 집계; 지오메트리 출처는 아래 참조)',
      'Registros de fonte alternativa GADM (contagem por canal; veja a proveniência geométrica abaixo)',
      'GADM-Ersatzquellen-Datensätze (Kanalzählung; Geometrieherkunft siehe unten)',
      'GADM फ़ॉलबैक स्रोत रिकॉर्ड (चैनल गणना; ज्यामिति स्रोत नीचे देखें)',
      'Registros de fuente alternativa GADM (recuento por canal; véase la procedencia geométrica abajo)'
    ],
    'about.grades.chan.officialNote': [
      'Direct official national source',
      '国家官方直采来源',
      '国家公式源の直接取得',
      'Source officielle nationale directe',
      '국가 공식 직접 출처',
      'Fonte oficial nacional direta',
      'Direkte nationale offizielle Quelle',
      'सीधा आधिकारिक राष्ट्रीय स्रोत',
      'Fuente oficial nacional directa'
    ],
    'about.grades.chan.researchNote': [
      'Research-derived boundary geometry',
      '研究派生的边界几何',
      '研究由来の境界ジオメトリ',
      'Géométrie de frontière dérivée de la recherche',
      '연구 파생 경계 지오메트리',
      'Geometria de fronteira derivada de pesquisa',
      'Forschungsseitig abgeleitete Grenzgeometrie',
      'शोध-व्युत्पन्न सीमा ज्यामिति',
      'Geometría de frontera derivada de investigación'
    ],
    'about.grades.chOther': [
      'Other (mirrors / wikis / vendors / government partners / GADM fallback / OSM / unknown)',
      '其他（镜像 / 维基 / 供应商 / 政府伙伴 / GADM 回退 / OSM / 未知）',
      'その他（ミラー / Wiki / ベンダー / 政府パートナー / GADM フォールバック / OSM / 不明）',
      'Autres (miroirs / wikis / fournisseurs / partenaires publics / repli GADM / OSM / inconnu)',
      '기타(미러 / 위키 / 벤더 / 정부 파트너 / GADM 대체 / OSM / 미상)',
      'Outros (espelhos / wikis / fornecedores / parceiros públicos / alternativa GADM / OSM / desconhecido)',
      'Sonstige (Spiegel / Wikis / Anbieter / Regierungspartner / GADM-Ersatz / OSM / unbekannt)',
      'अन्य (मिरर / विकी / विक्रेता / सरकारी साझेदार / GADM फ़ॉलबैक / OSM / अज्ञात)',
      'Otros (espejos / wikis / proveedores / socios públicos / alternativa GADM / OSM / desconocido)'
    ],
    'about.grades.chOtherNote': [
      'Occasional or exceptional sources; per-feature <code>src_name</code> identifies them.',
      '零星或特殊来源；逐要素 <code>src_name</code> 可查具体来源。',
      '散発的・例外的な出典。各要素の <code>src_name</code> で特定できます。',
      'Sources occasionnelles ou exceptionnelles ; <code>src_name</code> par objet permet de les identifier.',
      '산발적이거나 예외적인 출처; 피처별 <code>src_name</code>으로 확인할 수 있습니다.',
      'Fontes ocasionais ou excepcionais; o <code>src_name</code> por feição as identifica.',
      'Gelegentliche oder Ausnahmequellen; <code>src_name</code> je Objekt benennt sie.',
      'कभी-कभार या अपवादस्वरूप स्रोत; प्रति-फ़ीचर <code>src_name</code> से पता चलता है।',
      'Fuentes ocasionales o excepcionales; el <code>src_name</code> por entidad las identifica.'
    ],
    'about.grades.chanNote': [
      'Source: <code>assets/data/feature-provenance/v1/*.json</code> (v1.1, 244 packages, 1,715 source records). Counts are packages with at least one source record of that <code>src_type</code>; a package may use several channels, so rows do not sum to 244. This is a source-channel count, not a <code>geom_origin</code> feature count.',
      '来源：<code>assets/data/feature-provenance/v1/*.json</code>（v1.1，244 个包，1,715 条来源记录）。计数为至少有一条该 <code>src_type</code> 来源记录的包数；一个包可使用多个通道，因此各行之和不等于 244。这是来源通道计数，不是 <code>geom_origin</code> 要素计数。',
      '出典：<code>assets/data/feature-provenance/v1/*.json</code>（v1.1、244 パッケージ、1,715 出典レコード）。件数はその <code>src_type</code> の出典レコードを 1 件以上持つパッケージ数です。1 パッケージが複数チャネルを使えるため行の合計は 244 になりません。これは出典チャネルの件数で、<code>geom_origin</code> の要素数ではありません。',
      'Source : <code>assets/data/feature-provenance/v1/*.json</code> (v1.1, 244 paquets, 1 715 enregistrements de source). Les comptes sont les paquets ayant au moins un enregistrement de ce <code>src_type</code> ; un paquet peut utiliser plusieurs canaux, donc les lignes ne totalisent pas 244. Il s’agit d’un compte de canaux de source, pas d’objets <code>geom_origin</code>.',
      '출처: <code>assets/data/feature-provenance/v1/*.json</code>(v1.1, 244개 패키지, 1,715개 출처 레코드). 집계는 해당 <code>src_type</code> 출처 레코드가 하나 이상 있는 패키지 수입니다. 한 패키지가 여러 채널을 쓸 수 있어 행 합계는 244가 아닙니다. 출처 채널 집계이며 <code>geom_origin</code> 피처 집계가 아닙니다.',
      'Fonte: <code>assets/data/feature-provenance/v1/*.json</code> (v1.1, 244 pacotes, 1.715 registros de fonte). As contagens são pacotes com pelo menos um registro desse <code>src_type</code>; um pacote pode usar vários canais, então as linhas não somam 244. É uma contagem de canais de fonte, não de feições <code>geom_origin</code>.',
      'Quelle: <code>assets/data/feature-provenance/v1/*.json</code> (v1.1, 244 Pakete, 1.715 Quellendatensätze). Gezählt werden Pakete mit mindestens einem Quelldatensatz dieses <code>src_type</code>; ein Paket kann mehrere Kanäle nutzen, daher summieren sich die Zeilen nicht auf 244. Dies ist eine Quellkanal-, keine <code>geom_origin</code>-Objektzählung.',
      'स्रोत: <code>assets/data/feature-provenance/v1/*.json</code> (v1.1, 244 पैकेज, 1,715 स्रोत रिकॉर्ड)। गणनाएँ वे पैकेज हैं जिनमें उस <code>src_type</code> का कम से कम एक स्रोत रिकॉर्ड है; एक पैकेज कई चैनल उपयोग कर सकता है, इसलिए पंक्तियाँ 244 तक नहीं जुड़तीं। यह स्रोत-चैनल गणना है, <code>geom_origin</code> फ़ीचर गणना नहीं।',
      'Fuente: <code>assets/data/feature-provenance/v1/*.json</code> (v1.1, 244 paquetes, 1.715 registros de fuente). Los recuentos son paquetes con al menos un registro de ese <code>src_type</code>; un paquete puede usar varios canales, por lo que las filas no suman 244. Es un recuento de canales de fuente, no de entidades <code>geom_origin</code>.'
    ],
    'about.grades.chan.count.un': ['90', '90', '90', '90', '90', '90', '90', '90', '90'],
    'about.grades.chan.count.gadm': ['124', '124', '124', '124', '124', '124', '124', '124', '124'],
    'about.grades.chan.count.official': ['60', '60', '60', '60', '60', '60', '60', '60', '60'],
    'about.grades.chan.count.research': ['17', '17', '17', '17', '17', '17', '17', '17', '17'],
    'about.scale.th.units': ["Units (raw manifest rows)", "单元数（清单原始行）", "ユニット数（生マニフェスト行）", "Unités (lignes brutes du manifeste)", "단위 수(원시 매니페스트 행)", "Unidades (linhas brutas do manifesto)", "Einheiten (Rohmanifest-Zeilen)", "इकाइयाँ (मूल मेनिफेस्ट पंक्तियाँ)", "Unidades (filas brutas del manifiesto)"],
    'about.scale.th.real': ["of which real geometry", "其中真实几何", "うち実ジオメトリ", "dont géométrie réelle", "실제 지오메트리", "dos quais geometria real", "davon echte Geometrie", "जिनमें वास्तविक ज्यामिति", "de los cuales geometría real"],
    'about.scale.stat.size': ["Site release resources (stats.json)", "站点发布资源（stats.json）", "サイト公開リソース（stats.json）", "Ressources publiées du site (stats.json)", "사이트 공개 리소스(stats.json)", "Recursos publicados do site (stats.json)", "Veröffentlichte Site-Ressourcen (stats.json)", "साइट रिलीज़ संसाधन (stats.json)", "Recursos publicados del sitio (stats.json)"],
    'about.scale.stat.sizeNote': ["<a href=\"data/stats.json\"><code>data/stats.json</code></a> (generated 2026-09-30) reports <code>size_gb: 43.01</code> decimal GB (40.06 GiB) across 297 published site resources (file-level release union). Separately, the 712 release members total 42.54 GB decimal (39.62 GiB), and the 244 country ZIP containers total 27.88 GB. Legacy site manifest <a href=\"data/manifest.csv\"><code>data/manifest.csv</code></a> (generated 2026-09-29) has 712 rows with 701 SHA-256 hashes (11 non-Parquet entries empty). Publication member table <a href=\"open-data/v1.1-release-members.csv\"><code>open-data/v1.1-release-members.csv</code></a> (generated 2026-09-29; released 2026-09-29) has 712 rows with all 712 SHA-256 hashes.", "<a href=\"data/stats.json\"><code>data/stats.json</code></a>（2026-09-30 生成）报告 <code>size_gb: 43.01</code> 十进制 GB（40.06 GiB），覆盖 297 个已发布站点资源（文件级发布并集）。另：712 个发布成员合计 42.54 GB 十进制（39.62 GiB），244 个国家包 ZIP 容器合计 27.88 GB。旧站清单 <a href=\"data/manifest.csv\"><code>data/manifest.csv</code></a>（2026-09-29 生成）712 行、701 条 SHA-256（11 个非 Parquet 条目为空）。发布成员表 <a href=\"open-data/v1.1-release-members.csv\"><code>open-data/v1.1-release-members.csv</code></a>（2026-09-29 生成；2026-09-29 发布）712 行、712 条 SHA-256 全部有值。", "<a href=\"data/stats.json\"><code>data/stats.json</code></a>（2026-09-30 生成）は <code>size_gb: 43.01</code> 十進 GB（40.06 GiB）を 297 件の公開サイトリソース（ファイル単位のリリース集合）について報告しています。別に、712 のリリースメンバー合計は 42.54 GB 十進（39.62 GiB）、244 の国別 ZIP コンテナ合計は 27.88 GB です。旧サイト一覧 <a href=\"data/manifest.csv\"><code>data/manifest.csv</code></a>（2026-09-29 生成）は 712 行、SHA-256 701 件（非 Parquet 11 件は空）。公開メンバー表 <a href=\"open-data/v1.1-release-members.csv\"><code>open-data/v1.1-release-members.csv</code></a>（2026-09-29 生成、2026-09-29 リリース）は 712 行、SHA-256 は 712 件すべて有効です。", "<a href=\"data/stats.json\"><code>data/stats.json</code></a> (généré le 2026-09-30) rapporte <code>size_gb: 43.01</code> Go décimaux (40,06 Gio) pour 297 ressources publiées du site (union de fichiers de la version). Séparément, les 712 membres de publication totalisent 42,54 Go décimaux (39,62 Gio) et les 244 conteneurs ZIP nationaux 27,88 Go. L’ancien manifeste du site <a href=\"data/manifest.csv\"><code>data/manifest.csv</code></a> (généré le 2026-09-29) compte 712 lignes avec 701 hachages SHA-256 (11 entrées non Parquet vides). La table des membres de publication <a href=\"open-data/v1.1-release-members.csv\"><code>open-data/v1.1-release-members.csv</code></a> (généré le 2026-09-29 ; publié le 2026-09-29) compte 712 lignes avec les 712 hachages SHA-256.", "<a href=\"data/stats.json\"><code>data/stats.json</code></a>(2026-09-30 생성)는 297개 공개 사이트 리소스(파일 단위 릴리스 합집합)에 대해 <code>size_gb: 43.01</code> 십진 GB(40.06 GiB)를 보고합니다. 별도로 712개 릴리스 구성원 합계는 42.54 GB 십진(39.62 GiB), 244개 국가별 ZIP 컨테이너 합계는 27.88 GB입니다. 레거시 사이트 매니페스트 <a href=\"data/manifest.csv\"><code>data/manifest.csv</code></a>(2026-09-29 생성)는 712행, SHA-256 701개(비 Parquet 11항목 빈 값)입니다. 공개 구성원 표 <a href=\"open-data/v1.1-release-members.csv\"><code>open-data/v1.1-release-members.csv</code></a>(2026-09-29 생성; 2026-09-29 릴리스)는 712행, SHA-256 712개 모두 있습니다.", "<a href=\"data/stats.json\"><code>data/stats.json</code></a> (gerado em 2026-09-30) informa <code>size_gb: 43.01</code> GB decimais (40,06 GiB) em 297 recursos publicados do site (união de arquivos da versão). Separadamente, os 712 membros de publicação somam 42,54 GB decimais (39,62 GiB) e os 244 contêineres ZIP nacionais somam 27,88 GB. Manifesto legado do site <a href=\"data/manifest.csv\"><code>data/manifest.csv</code></a> (gerado em 2026-09-29) tem 712 linhas com 701 hashes SHA-256 (11 entradas não Parquet vazias). Tabela de membros de publicação <a href=\"open-data/v1.1-release-members.csv\"><code>open-data/v1.1-release-members.csv</code></a> (gerado em 2026-09-29; lançado em 2026-09-29) tem 712 linhas com todos os 712 hashes SHA-256.", "<a href=\"data/stats.json\"><code>data/stats.json</code></a> (erzeugt 2026-09-30) meldet <code>size_gb: 43.01</code> dezimale GB (40,06 GiB) über 297 veröffentlichte Site-Ressourcen (dateibasierte Release-Vereinigung). Separat summieren sich die 712 Release-Mitglieder auf 42,54 GB dezimal (39,62 GiB) und die 244 Länder-ZIP-Container auf 27,88 GB. Altes Site-Manifest <a href=\"data/manifest.csv\"><code>data/manifest.csv</code></a> (erzeugt 2026-09-29) hat 712 Zeilen mit 701 SHA-256-Hashes (11 Nicht-Parquet-Einträge leer). Publikationsmitgliedertabelle <a href=\"open-data/v1.1-release-members.csv\"><code>open-data/v1.1-release-members.csv</code></a> (erzeugt 2026-09-29; veröffentlicht 2026-09-29) hat 712 Zeilen mit allen 712 SHA-256-Hashes.", "<a href=\"data/stats.json\"><code>data/stats.json</code></a> (2026-09-30 को निर्मित) 297 प्रकाशित साइट संसाधनों (फ़ाइल-स्तरीय रिलीज़ संघ) के लिए <code>size_gb: 43.01</code> दशमलव GB (40.06 GiB) बताता है। अलग से, 712 प्रकाशन सदस्यों का योग 42.54 GB दशमलव (39.62 GiB) और 244 देश ZIP कंटेनरों का योग 27.88 GB है। लेगेसी साइट मेनिफ़ेस्ट <a href=\"data/manifest.csv\"><code>data/manifest.csv</code></a> (2026-09-29 को निर्मित) में 712 पंक्तियाँ और 701 SHA-256 हैश हैं (11 गैर-Parquet प्रविष्टियाँ खाली)। प्रकाशन सदस्य तालिका <a href=\"open-data/v1.1-release-members.csv\"><code>open-data/v1.1-release-members.csv</code></a> (2026-09-29 को निर्मित; 2026-09-29 को रिलीज़) में 712 पंक्तियाँ और सभी 712 SHA-256 हैश हैं।", "<a href=\"data/stats.json\"><code>data/stats.json</code></a> (generado el 2026-09-30) informa <code>size_gb: 43.01</code> GB decimales (40,06 GiB) en 297 recursos publicados del sitio (unión de archivos de la versión). Por separado, los 712 miembros de publicación suman 42,54 GB decimales (39,62 GiB) y los 244 contenedores ZIP nacionales suman 27,88 GB. Manifiesto heredado del sitio <a href=\"data/manifest.csv\"><code>data/manifest.csv</code></a> (generado el 2026-09-29) tiene 712 filas con 701 hashes SHA-256 (11 entradas no Parquet vacías). La tabla de miembros de publicación <a href=\"open-data/v1.1-release-members.csv\"><code>open-data/v1.1-release-members.csv</code></a> (generado el 2026-09-29; publicado el 2026-09-29) tiene 712 filas con los 712 hashes SHA-256."],
    'about.credits.note': ["<strong>Figures on this page</strong>: v1.1 release metadata (released 2026-09-29; statistics/catalog updated 2026-09-30) from <a href=\"data/manifest.csv\"><code>data/manifest.csv</code></a> (generated 2026-09-29; legacy site manifest 701/712 hashes), <a href=\"open-data/v1.1-release-members.csv\"><code>open-data/v1.1-release-members.csv</code></a> (generated 2026-09-29; 712/712 hashes), <a href=\"data/stats.json\"><code>data/stats.json</code></a> (generated 2026-09-30), <a href=\"assets/country-coverage.json\"><code>assets/country-coverage.json</code></a>, <a href=\"open-data/v1.1-country-year-provenance.csv\"><code>open-data/v1.1-country-year-provenance.csv</code></a> and the per-country feature-provenance index. Denominators: 244 packages (243 country/territory entities + 1 region TWN) for package/time-coverage tables; 243 entities for the grade table; 55,075 ADM2 features for feature-grade counts; 511,244 rows for provenance shares. Historical nodes: v1.0 released 2026-09-26; internal v0.3–v0.1 dated 2026-09 (see Version history).", "<strong>本页数字口径</strong>：v1.1 发布元数据（发行 2026-09-29；统计/目录更新 2026-09-30），来源为 <a href=\"data/manifest.csv\"><code>data/manifest.csv</code></a>（2026-09-29 生成；旧站清单 701/712 条哈希）、<a href=\"open-data/v1.1-release-members.csv\"><code>open-data/v1.1-release-members.csv</code></a>（2026-09-29 生成；712/712 条哈希）、<a href=\"data/stats.json\"><code>data/stats.json</code></a>（2026-09-30 生成）、<a href=\"assets/country-coverage.json\"><code>assets/country-coverage.json</code></a>、<a href=\"open-data/v1.1-country-year-provenance.csv\"><code>open-data/v1.1-country-year-provenance.csv</code></a> 及逐国要素来源索引。分母：包/时间覆盖表为 244 个包（243 个国家/地区实体 + 1 个地区 TWN）；等级表为 243 个实体；要素等级计数为 55,075 个 ADM2 要素；来源占比为 511,244 行。历史节点：v1.0 发行 2026-09-26；内部版本 v0.3–v0.1 为 2026-09（见版本历史）。", "<strong>このページの数値</strong>：v1.1 リリースメタデータ（2026-09-29 リリース、統計・カタログ更新 2026-09-30）。出所は <a href=\"data/manifest.csv\"><code>data/manifest.csv</code></a>（2026-09-29 生成、旧サイト一覧 701/712 ハッシュ）、<a href=\"open-data/v1.1-release-members.csv\"><code>open-data/v1.1-release-members.csv</code></a>（2026-09-29 生成、712/712 ハッシュ）、<a href=\"data/stats.json\"><code>data/stats.json</code></a>（2026-09-30 生成）、<a href=\"assets/country-coverage.json\"><code>assets/country-coverage.json</code></a>、<a href=\"open-data/v1.1-country-year-provenance.csv\"><code>open-data/v1.1-country-year-provenance.csv</code></a> および国別フィーチャー出典索引です。分母：パッケージ・時間範囲表は 244 パッケージ（243 の国・地域エンティティ + 1 地域 TWN）、等級表は 243 エンティティ、フィーチャー等級は 55,075 ADM2 フィーチャー、出典割合は 511,244 行。歴史：v1.0 は 2026-09-26 リリース、内部 v0.3–v0.1 は 2026-09（バージョン履歴参照）。", "<strong>Chiffres de cette page</strong> : métadonnées de la version v1.1 (publiée le 2026-09-29 ; statistiques/catalogue mis à jour le 2026-09-30) issues de <a href=\"data/manifest.csv\"><code>data/manifest.csv</code></a> (généré le 2026-09-29 ; ancien manifeste du site 701/712 hachages), <a href=\"open-data/v1.1-release-members.csv\"><code>open-data/v1.1-release-members.csv</code></a> (généré le 2026-09-29 ; 712/712 hachages), <a href=\"data/stats.json\"><code>data/stats.json</code></a> (généré le 2026-09-30), <a href=\"assets/country-coverage.json\"><code>assets/country-coverage.json</code></a>, <a href=\"open-data/v1.1-country-year-provenance.csv\"><code>open-data/v1.1-country-year-provenance.csv</code></a> et de l’index de provenance par pays. Dénominateurs : 244 paquets (243 entités pays/territoires + 1 région TWN) pour les tableaux de paquets/couverture temporelle ; 243 entités pour le tableau des notes ; 55 075 objets ADM2 pour les notes par objet ; 511 244 lignes pour les parts de provenance. Jalons historiques : v1.0 publiée le 2026-09-26 ; versions internes v0.3–v0.1 datées 2026-09 (voir Historique des versions).", "<strong>이 페이지의 수치</strong>: v1.1 릴리스 메타데이터(2026-09-29 릴리스, 통계/카탈로그 2026-09-30 갱신)로 <a href=\"data/manifest.csv\"><code>data/manifest.csv</code></a>(2026-09-29 생성; 레거시 사이트 매니페스트 701/712 해시), <a href=\"open-data/v1.1-release-members.csv\"><code>open-data/v1.1-release-members.csv</code></a>(2026-09-29 생성; 712/712 해시), <a href=\"data/stats.json\"><code>data/stats.json</code></a>(2026-09-30 생성), <a href=\"assets/country-coverage.json\"><code>assets/country-coverage.json</code></a>, <a href=\"open-data/v1.1-country-year-provenance.csv\"><code>open-data/v1.1-country-year-provenance.csv</code></a> 및 국가별 피처 출처 색인에서 산출합니다. 분모: 패키지/시간 범위 표는 244개 패키지(243개 국가/지역 실체 + 1개 지역 TWN), 등급 표는 243개 실체, 피처 등급은 55,075개 ADM2 피처, 출처 비율은 511,244행입니다. 역사 노드: v1.0은 2026-09-26 릴리스, 내부 v0.3–v0.1은 2026-09(버전 기록 참조).", "<strong>Números desta página</strong>: metadados da versão v1.1 (lançada em 2026-09-29; estatísticas/catálogo atualizados em 2026-09-30) de <a href=\"data/manifest.csv\"><code>data/manifest.csv</code></a> (gerado em 2026-09-29; manifesto legado do site 701/712 hashes), <a href=\"open-data/v1.1-release-members.csv\"><code>open-data/v1.1-release-members.csv</code></a> (gerado em 2026-09-29; 712/712 hashes), <a href=\"data/stats.json\"><code>data/stats.json</code></a> (gerado em 2026-09-30), <a href=\"assets/country-coverage.json\"><code>assets/country-coverage.json</code></a>, <a href=\"open-data/v1.1-country-year-provenance.csv\"><code>open-data/v1.1-country-year-provenance.csv</code></a> e do índice de proveniência por país. Denominadores: 244 pacotes (243 entidades país/território + 1 região TWN) para tabelas de pacotes/cobertura temporal; 243 entidades para a tabela de graus; 55.075 feições ADM2 para graus por feição; 511.244 linhas para participações de proveniência. Marcos históricos: v1.0 lançada em 2026-09-26; versões internas v0.3–v0.1 datadas de 2026-09 (ver Histórico de versões).", "<strong>Zahlen auf dieser Seite</strong>: v1.1-Release-Metadaten (veröffentlicht 2026-09-29; Statistik/Katalog aktualisiert 2026-09-30) aus <a href=\"data/manifest.csv\"><code>data/manifest.csv</code></a> (erzeugt 2026-09-29; altes Site-Manifest 701/712 Hashes), <a href=\"open-data/v1.1-release-members.csv\"><code>open-data/v1.1-release-members.csv</code></a> (erzeugt 2026-09-29; 712/712 Hashes), <a href=\"data/stats.json\"><code>data/stats.json</code></a> (erzeugt 2026-09-30), <a href=\"assets/country-coverage.json\"><code>assets/country-coverage.json</code></a>, <a href=\"open-data/v1.1-country-year-provenance.csv\"><code>open-data/v1.1-country-year-provenance.csv</code></a> und dem Länder-Herkunftsindex. Nenner: 244 Pakete (243 Länder-/Gebietseinheiten + 1 Region TWN) für Paket-/Zeitabdeckungstabellen; 243 Einheiten für die Gradtabelle; 55.075 ADM2-Objekte für Objektgrade; 511.244 Zeilen für Herkunftsanteile. Historische Meilensteine: v1.0 veröffentlicht 2026-09-26; interne v0.3–v0.1 datiert 2026-09 (siehe Versionshistorie).", "<strong>इस पृष्ठ की संख्याएँ</strong>: v1.1 रिलीज़ मेटाडेटा (2026-09-29 को रिलीज़; सांख्यिकी/कैटलॉग 2026-09-30 को अद्यतन) <a href=\"data/manifest.csv\"><code>data/manifest.csv</code></a> (2026-09-29 को निर्मित; लेगेसी साइट मेनिफ़ेस्ट 701/712 हैश), <a href=\"open-data/v1.1-release-members.csv\"><code>open-data/v1.1-release-members.csv</code></a> (2026-09-29 को निर्मित; 712/712 हैश), <a href=\"data/stats.json\"><code>data/stats.json</code></a> (2026-09-30 को निर्मित), <a href=\"assets/country-coverage.json\"><code>assets/country-coverage.json</code></a>, <a href=\"open-data/v1.1-country-year-provenance.csv\"><code>open-data/v1.1-country-year-provenance.csv</code></a> और देश-वार फ़ीचर स्रोत सूचकांक से। हर: पैकेज/कालिक कवरेज तालिकाओं के लिए 244 पैकेज (243 देश/क्षेत्र इकाइयाँ + 1 क्षेत्र TWN); ग्रेड तालिका के लिए 243 इकाइयाँ; फ़ीचर ग्रेड के लिए 55,075 ADM2 फ़ीचर; स्रोत हिस्सेदारी के लिए 511,244 पंक्तियाँ। ऐतिहासिक नोड: v1.0 2026-09-26 को रिलीज़; आंतरिक v0.3–v0.1 2026-09 (संस्करण इतिहास देखें)।", "<strong>Cifras de esta página</strong>: metadatos de la versión v1.1 (publicada el 2026-09-29; estadísticas/catálogo actualizados el 2026-09-30) de <a href=\"data/manifest.csv\"><code>data/manifest.csv</code></a> (generado el 2026-09-29; manifiesto heredado del sitio 701/712 hashes), <a href=\"open-data/v1.1-release-members.csv\"><code>open-data/v1.1-release-members.csv</code></a> (generado el 2026-09-29; 712/712 hashes), <a href=\"data/stats.json\"><code>data/stats.json</code></a> (generado el 2026-09-30), <a href=\"assets/country-coverage.json\"><code>assets/country-coverage.json</code></a>, <a href=\"open-data/v1.1-country-year-provenance.csv\"><code>open-data/v1.1-country-year-provenance.csv</code></a> y el índice de procedencia por país. Denominadores: 244 paquetes (243 entidades país/territorio + 1 región TWN) para tablas de paquetes/cobertura temporal; 243 entidades para la tabla de grados; 55.075 entidades ADM2 para grados por entidad; 511.244 filas para proporciones de procedencia. Hitos históricos: v1.0 publicada el 2026-09-26; versiones internas v0.3–v0.1 fechadas en 2026-09 (véase Historial de versiones)."],
    'about.limits.c2.body': [
      'Where historical official sources are unavailable, some features use two version anchors rather than annual observations, marked <code>date_precision=version_year</code> (v1.1: <code>official_via_gadm_anchor</code> covers 126 entities / 16,846 features). Together with <code>current_carried_back</code>, they account for 20,694 of 511,244 rows (4.05%); inspect date and source fields before time-series analysis.',
      '历史官方来源不可用时，部分要素采用两个版本锚点而非逐年观测，并标记为 <code>date_precision=version_year</code>（v1.1：<code>official_via_gadm_anchor</code> 覆盖 126 个实体 / 16,846 个要素）。它们与 <code>current_carried_back</code> 合计占 511,244 行中的 20,694 行（4.05%）；开展时间序列分析前请检查日期精度与来源字段。',
      '過去の公式出典が得られない場合、一部のフィーチャーは年次観測ではなく 2 つのバージョンアンカーを使い、<code>date_precision=version_year</code> と記録します（v1.1：<code>official_via_gadm_anchor</code> は 126 エンティティ / 16,846 フィーチャー）。<code>current_carried_back</code> と合わせて 511,244 行中 20,694 行（4.05%）を占めます。時系列分析の前に日付精度と出典フィールドを確認してください。',
      'Lorsque les sources officielles historiques manquent, certains objets utilisent deux ancrages de version plutôt que des observations annuelles, marqués <code>date_precision=version_year</code> (v1.1 : <code>official_via_gadm_anchor</code> couvre 126 entités / 16 846 objets). Avec <code>current_carried_back</code>, ils représentent 20 694 lignes sur 511 244 (4,05 %) ; vérifiez date et source avant toute analyse temporelle.',
      '역사적 공식 출처가 없을 때 일부 피처는 연도 관측 대신 두 버전 앵커를 사용하며 <code>date_precision=version_year</code>로 표시됩니다(v1.1: <code>official_via_gadm_anchor</code> 126개 실체 / 16,846개 피처). <code>current_carried_back</code>과 합쳐 511,244행 중 20,694행(4.05%)을 차지합니다. 시계열 분석 전에 날짜 정밀도와 출처 필드를 확인하세요.',
      'Quando fontes oficiais históricas não estão disponíveis, algumas feições usam dois pontos de âncora de versão em vez de observações anuais, marcadas <code>date_precision=version_year</code> (v1.1: <code>official_via_gadm_anchor</code> cobre 126 entidades / 16.846 feições). Junto com <code>current_carried_back</code>, representam 20.694 de 511.244 linhas (4,05%); verifique data e fonte antes da análise temporal.',
      'Wo historische offizielle Quellen fehlen, nutzen einige Objekte zwei Versionsanker statt jährlicher Beobachtungen, markiert mit <code>date_precision=version_year</code> (v1.1: <code>official_via_gadm_anchor</code> umfasst 126 Einheiten / 16.846 Objekte). Zusammen mit <code>current_carried_back</code> sind das 20.694 von 511.244 Zeilen (4,05 %); prüfen Sie Datum und Quelle vor Zeitreihenanalysen.',
      'जहाँ ऐतिहासिक आधिकारिक स्रोत उपलब्ध नहीं हैं, वहाँ कुछ फ़ीचर वार्षिक अवलोकनों के बजाय दो संस्करण एंकर उपयोग करते हैं और <code>date_precision=version_year</code> से चिह्नित हैं (v1.1: <code>official_via_gadm_anchor</code> 126 इकाइयाँ / 16,846 फ़ीचर)। <code>current_carried_back</code> के साथ मिलकर ये 511,244 पंक्तियों में से 20,694 (4.05%) हैं; समय-श्रृंखला विश्लेषण से पहले तिथि और स्रोत फ़ील्ड जाँचें।',
      'Cuando faltan fuentes oficiales históricas, algunas entidades usan dos anclas de versión en lugar de observaciones anuales, marcadas <code>date_precision=version_year</code> (v1.1: <code>official_via_gadm_anchor</code> cubre 126 entidades / 16.846 entidades). Junto con <code>current_carried_back</code>, suman 20.694 de 511.244 filas (4,05%); revise fecha y fuente antes del análisis temporal.'
    ],
    'about.gaps.c1.title': [
      'Back-fill to fix (20 entities)',
      '回填待补（20 个实体）',
      '埋め戻しの修正（20 エンティティ）',
      'Rétro-remplissages à corriger (20 entités)',
      '되메움 보완(20개 실체)',
      'Preenchimentos a corrigir (20 entidades)',
      'Rückwärtsfüllung zu korrigieren (20 Einheiten)',
      'बैकफ़िल सुधार (20 इकाइयाँ)',
      'Rellenos por corregir (20 entidades)'
    ],
    'about.gaps.c2.title': [
      'GADM version-anchor fallback (126 entities)',
      'GADM 版本锚点回退（126 个实体）',
      'GADM バージョンアンカーによる代替（126 エンティティ）',
      'Repli sur les ancrages de version GADM (126 entités)',
      'GADM 버전 앵커 대체(126개 실체)',
      'Alternativa por âncoras de versão GADM (126 entidades)',
      'GADM-Versionsanker-Ersatz (126 Einheiten)',
      'GADM संस्करण-एंकर फ़ॉलबैक (126 इकाइयाँ)',
      'Alternativa con anclas de versión GADM (126 entidades)'
    ],
    'about.gaps.c2.body': [
      'Where official sources are unreachable or restricted, 126 entities / 16,846 features use two GADM version anchors (≈2018 / ≈2022) marked <code>date_precision=version_year</code>; this is not an annual series and the GADM licence is non-commercial.',
      '官方源不可达或受限时，126 个实体 / 16,846 个要素采用两个 GADM 版本锚点（≈2018 / ≈2022），标注 <code>date_precision=version_year</code>；这不是逐年序列，且 GADM 许可仅限非商业使用。',
      '公式出典が到達不能または制限されている場合、126 エンティティ / 16,846 フィーチャーが 2 つの GADM バージョンアンカー（≈2018 / ≈2022）を使い、<code>date_precision=version_year</code> と記録します。年次系列ではなく、GADM ライセンスは非商業限定です。',
      'Lorsque les sources officielles sont inaccessibles ou restreintes, 126 entités / 16 846 objets utilisent deux ancrages de version GADM (≈2018 / ≈2022) marqués <code>date_precision=version_year</code> ; ce n’est pas une série annuelle et la licence GADM est non commerciale.',
      '공식 출처에 접근할 수 없거나 제한된 곳은 126개 실체 / 16,846개 피처가 두 GADM 버전 앵커(≈2018 / ≈2022)를 사용하며 <code>date_precision=version_year</code>로 표시됩니다. 연도별 시계열이 아니고 GADM 라이선스는 비상업용입니다.',
      'Onde as fontes oficiais estão inacessíveis ou restritas, 126 entidades / 16.846 feições usam duas âncoras de versão GADM (≈2018 / ≈2022) marcadas <code>date_precision=version_year</code>; isso não é uma série anual e a licença GADM é não comercial.',
      'Wo offizielle Quellen nicht erreichbar oder eingeschränkt sind, nutzen 126 Einheiten / 16.846 Objekte zwei GADM-Versionsanker (≈2018 / ≈2022), markiert mit <code>date_precision=version_year</code>; das ist keine Jahresreihe und die GADM-Lizenz ist nicht kommerziell.',
      'जहाँ आधिकारिक स्रोत पहुँच से बाहर या प्रतिबंधित हैं, वहाँ 126 इकाइयाँ / 16,846 फ़ीचर दो GADM संस्करण एंकर (≈2018 / ≈2022) उपयोग करते हैं और <code>date_precision=version_year</code> से चिह्नित हैं; यह वार्षिक श्रृंखला नहीं है और GADM लाइसेंस गैर-वाणिज्यिक है।',
      'Donde las fuentes oficiales son inaccesibles o restringidas, 126 entidades / 16.846 entidades usan dos anclas de versión GADM (≈2018 / ≈2022) marcadas <code>date_precision=version_year</code>; no es una serie anual y la licencia GADM es no comercial.'
    ],
    'about.gaps.c2.note': [
      'Together with <code>current_carried_back</code> (20 entities / 3,848 features), these account for 20,694 of 511,244 rows (4.05%) in v1.1.',
      '它们与 <code>current_carried_back</code>（20 个实体 / 3,848 个要素）合计占 v1.1 的 511,244 行中的 20,694 行（4.05%）。',
      '<code>current_carried_back</code>（20 エンティティ / 3,848 フィーチャー）と合わせ、v1.1 の 511,244 行中 20,694 行（4.05%）を占めます。',
      'Avec <code>current_carried_back</code> (20 entités / 3 848 objets), ils représentent 20 694 lignes sur 511 244 (4,05 %) dans v1.1.',
      '<code>current_carried_back</code>(20개 실체 / 3,848개 피처)와 합쳐 v1.1의 511,244행 중 20,694행(4.05%)을 차지합니다.',
      'Junto com <code>current_carried_back</code> (20 entidades / 3.848 feições), somam 20.694 de 511.244 linhas (4,05%) na v1.1.',
      'Zusammen mit <code>current_carried_back</code> (20 Einheiten / 3.848 Objekte) sind das 20.694 von 511.244 Zeilen (4,05 %) in v1.1.',
      '<code>current_carried_back</code> (20 इकाइयाँ / 3,848 फ़ीचर) के साथ मिलकर ये v1.1 की 511,244 पंक्तियों में से 20,694 (4.05%) हैं।',
      'Junto con <code>current_carried_back</code> (20 entidades / 3.848 objetos), suman 20.694 de 511.244 filas (4,05%) en v1.1.'
    ],
    'about.gaps.c3.title': [
      'Grade D geometry to review (2 entities; 625 ADM2 features)',
      '待复核的 D 级几何（2 个实体；625 个 ADM2 要素）',
      '確認が必要なグレード D 形状（2 エンティティ、625 ADM2 フィーチャー）',
      'Géométrie de note D à vérifier (2 entités ; 625 objets ADM2)',
      '검토할 D등급 지오메트리(2개 실체; 625개 ADM2 피처)',
      'Geometria de grau D a revisar (2 entidades; 625 feições ADM2)',
      'Grad-D-Geometrie zu prüfen (2 Einheiten; 625 ADM2-Objekte)',
      'समीक्षा हेतु ग्रेड D ज्यामिति (2 इकाइयाँ; 625 ADM2 फ़ीचर)',
      'Geometría de grado D a revisar (2 entidades; 625 entidades ADM2)'
    ],
    'about.gaps.c3.body': [
      'In the 2025 v1.1 snapshot, 2 of 243 country/territory entities have grade D as their most conservative grade across ADM0–ADM2, and 625 of 55,075 ADM2 features are grade D. Filter <code>conf_grade == "D"</code> to review them.',
      '在 2025 年 v1.1 快照中，243 个国家/地区实体有 2 个以 D 级为 ADM0–ADM2 最保守等级，55,075 个 ADM2 要素中有 625 个为 D 级。可用 <code>conf_grade == "D"</code> 筛选复核。',
      '2025 年 v1.1 スナップショットでは、243 の国・地域エンティティのうち 2 つが ADM0–ADM2 で最も保守的な等級が D で、55,075 の ADM2 フィーチャーのうち 625 が D です。<code>conf_grade == "D"</code> で絞り込んで確認してください。',
      'Dans l’instantané v1.1 2025, 2 des 243 entités pays/territoires ont la note D comme note la plus prudente sur ADM0–ADM2, et 625 des 55 075 objets ADM2 sont de note D. Filtrez <code>conf_grade == "D"</code> pour les examiner.',
      '2025 v1.1 스냅샷에서 243개 국가/지역 실체 중 2개가 ADM0–ADM2에서 가장 보수적인 등급이 D이고, 55,075개 ADM2 피처 중 625개가 D등급입니다. <code>conf_grade == "D"</code>로 걸러 검토하세요.',
      'No instantâneo v1.1 2025, 2 das 243 entidades país/território têm grau D como grau mais conservador em ADM0–ADM2, e 625 das 55.075 feições ADM2 são grau D. Filtre <code>conf_grade == "D"</code> para revisá-las.',
      'Im v1.1-Snapshot 2025 haben 2 der 243 Länder-/Gebietseinheiten Grad D als vorsichtigsten Grad über ADM0–ADM2, und 625 der 55.075 ADM2-Objekte haben Grad D. Filtern Sie mit <code>conf_grade == "D"</code> zur Prüfung.',
      '2025 v1.1 स्नैपशॉट में 243 देश/क्षेत्र इकाइयों में से 2 का ADM0–ADM2 में सबसे सतर्क ग्रेड D है, और 55,075 ADM2 फ़ीचरों में से 625 ग्रेड D हैं। समीक्षा के लिए <code>conf_grade == "D"</code> फ़िल्टर करें।',
      'En la instantánea v1.1 de 2025, 2 de las 243 entidades país/territorio tienen grado D como su grado más conservador en ADM0–ADM2, y 625 de las 55.075 entidades ADM2 son de grado D. Filtre <code>conf_grade == "D"</code> para revisarlas.'
    ],
    'about.gaps.caption': [
      'Five substitute routes for entities whose official source is unreachable',
      '官方源不可达实体的五条替代路径',
      '公式出典が到達不能なエンティティ向けの 5 つの代替経路',
      'Cinq voies de substitution pour les entités dont la source officielle est inaccessible',
      '공식 출처에 접근할 수 없는 실체를 위한 다섯 가지 대체 경로',
      'Cinco rotas alternativas para entidades cuja fonte oficial está inacessível',
      'Fünf Ersatzwege für Einheiten, deren offizielle Quelle nicht erreichbar ist',
      'उन इकाइयों के लिए पाँच वैकल्पिक मार्ग जिनका आधिकारिक स्रोत पहुँच से बाहर है',
      'Cinco rutas alternativas para entidades cuya fuente oficial es inaccesible'
    ],
    'about.gaps.r4.applies': [
      'Small dependencies / overseas territories',
      '小型属地 / 海外领地',
      '小規模な属領・海外領土',
      'Petites dépendances / territoires d’outre-mer',
      '소규모 속령 / 해외 영토',
      'Pequenas dependências / territórios ultramarinos',
      'Kleine Nebengebiete / Überseegebiete',
      'छोटी निर्भरताएँ / विदेशी क्षेत्र',
      'Pequeñas dependencias / territorios de ultramar'
    ],
    'about.gaps.r5.applies': [
      'Sources needing an API key, login or official account',
      '需要 API Key、登录或官方账号的来源',
      'API キー・ログイン・公式アカウントが必要な出典',
      'Sources nécessitant une clé API, un identifiant ou un compte officiel',
      'API 키, 로그인 또는 공식 계정이 필요한 출처',
      'Fontes que exigem chave de API, login ou conta oficial',
      'Quellen, die API-Schlüssel, Login oder offizielles Konto erfordern',
      'API कुंजी, लॉगिन या आधिकारिक खाता आवश्यक करने वाले स्रोत',
      'Fuentes que requieren clave de API, inicio de sesión o cuenta oficial'
    ],
    'about.history.lead': [
      'Release history of GTAmap: current v1.1 (2026-09-29) first, then earlier milestones.',
      'GTAmap 发布历史：先列当前 v1.1（2026-09-29），再列早期里程碑。',
      'GTAmap のリリース履歴：現行 v1.1（2026-09-29）を先頭に、以前のマイルストーンを続けます。',
      'Historique des versions de GTAmap : v1.1 actuelle (2026-09-29) d’abord, puis les jalons antérieurs.',
      'GTAmap 릴리스 기록: 현재 v1.1(2026-09-29)을 먼저, 이어서 이전 이정표를 표시합니다.',
      'Histórico de versões do GTAmap: v1.1 atual (2026-09-29) primeiro, depois os marcos anteriores.',
      'Versionshistorie von GTAmap: zuerst das aktuelle v1.1 (2026-09-29), danach frühere Meilensteine.',
      'GTAmap का रिलीज़ इतिहास: पहले वर्तमान v1.1 (2026-09-29), फिर पहले के माइलस्टोन।',
      'Historial de versiones de GTAmap: primero la v1.1 actual (2026-09-29), luego los hitos anteriores.'
    ],
    'about.history.v11.title': [
      'v1.1 — data revision release',
      'v1.1 — 数据修订版发布',
      'v1.1 — データ改訂版リリース',
      'v1.1 — publication de révision des données',
      'v1.1 — 데이터 개정 릴리스',
      'v1.1 — lançamento de revisão de dados',
      'v1.1 — Datenrevisionsversion',
      'v1.1 — डेटा संशोधन रिलीज़',
      'v1.1 — publicación de revisión de datos'
    ],
    'about.history.v11.b1': [
      '244 time-series packages (243 country/territory entities + 1 region: China Taiwan region, TWN), 683 GeoParquet members and <strong>511,244 rows</strong>; 12 global anchor-year GeoParquet files (2000 / 2010 / 2020 / 2025 × ADM0/1/2).',
      '244 个时间序列包（243 个国家/地区实体 + 1 个地区：中国台湾地区，TWN）、683 个 GeoParquet 成员、<strong>511,244 行</strong>；12 个全球锚点年 GeoParquet 文件（2000 / 2010 / 2020 / 2025 × ADM0/1/2）。',
      '244 の時系列パッケージ（243 の国・地域エンティティ + 1 地域：中国台湾地域、TWN）、683 の GeoParquet メンバー、<strong>511,244 行</strong>、12 の世界アンカー年 GeoParquet ファイル（2000 / 2010 / 2020 / 2025 × ADM0/1/2）。',
      '244 paquets de séries temporelles (243 entités pays/territoires + 1 région : région de Taïwan, Chine, TWN), 683 membres GeoParquet et <strong>511 244 lignes</strong> ; 12 fichiers GeoParquet d’années d’ancrage mondiales (2000 / 2010 / 2020 / 2025 × ADM0/1/2).',
      '244개 시계열 패키지(243개 국가/지역 실체 + 1개 지역: 중국 타이완 지역, TWN), 683개 GeoParquet 구성원, <strong>511,244행</strong>; 12개 전 세계 기준 연도 GeoParquet 파일(2000 / 2010 / 2020 / 2025 × ADM0/1/2).',
      '244 pacotes de séries temporais (243 entidades país/território + 1 região: região de Taiwan, China, TWN), 683 membros GeoParquet e <strong>511.244 linhas</strong>; 12 arquivos GeoParquet de anos-âncora globais (2000 / 2010 / 2020 / 2025 × ADM0/1/2).',
      '244 Zeitreihenpakete (243 Länder-/Gebietseinheiten + 1 Region: Region Taiwan, China, TWN), 683 GeoParquet-Mitglieder und <strong>511.244 Zeilen</strong>; 12 globale Ankerjahr-GeoParquet-Dateien (2000 / 2010 / 2020 / 2025 × ADM0/1/2).',
      '244 समय-श्रृंखला पैकेज (243 देश/क्षेत्र इकाइयाँ + 1 क्षेत्र: चीन ताइवान क्षेत्र, TWN), 683 GeoParquet सदस्य और <strong>511,244 पंक्तियाँ</strong>; 12 वैश्विक एंकर-वर्ष GeoParquet फ़ाइलें (2000 / 2010 / 2020 / 2025 × ADM0/1/2)।',
      '244 paquetes de series temporales (243 entidades país/territorio + 1 región: región de Taiwán, China, TWN), 683 miembros GeoParquet y <strong>511.244 filas</strong>; 12 archivos GeoParquet de años ancla globales (2000 / 2010 / 2020 / 2025 × ADM0/1/2).'
    ],
    'about.history.v11.b2': [
      '2025 global snapshot: ADM0 243 · ADM1 3,492 raw manifest (3,478 after the PRI erratum) · ADM2 55,075; 2025 ADM2 feature grades A 31,452 · B 20,183 · C 2,815 · D 625.',
      '2025 全球快照：ADM0 243 · ADM1 原始清单 3,492（PRI 勘误后 3,478）· ADM2 55,075；2025 年 ADM2 要素等级 A 31,452 · B 20,183 · C 2,815 · D 625。',
      '2025 年世界スナップショット：ADM0 243 · ADM1 生マニフェスト 3,492（PRI 正誤後 3,478）· ADM2 55,075。2025 年 ADM2 フィーチャー等級は A 31,452 · B 20,183 · C 2,815 · D 625。',
      'Instantané mondial 2025 : ADM0 243 · ADM1 3 492 au manifeste brut (3 478 après l’erratum PRI) · ADM2 55 075 ; notes des objets ADM2 2025 : A 31 452 · B 20 183 · C 2 815 · D 625.',
      '2025 전 세계 스냅샷: ADM0 243 · ADM1 원시 매니페스트 3,492(PRI 정정 후 3,478) · ADM2 55,075; 2025년 ADM2 피처 등급 A 31,452 · B 20,183 · C 2,815 · D 625.',
      'Instantâneo global de 2025: ADM0 243 · ADM1 3.492 no manifesto bruto (3.478 após a errata PRI) · ADM2 55.075; graus das feições ADM2 de 2025: A 31.452 · B 20.183 · C 2.815 · D 625.',
      'Globaler Snapshot 2025: ADM0 243 · ADM1 3.492 im Rohmanifest (3.478 nach dem PRI-Erratum) · ADM2 55.075; ADM2-Objektgrade 2025: A 31.452 · B 20.183 · C 2.815 · D 625.',
      '2025 वैश्विक स्नैपशॉट: ADM0 243 · ADM1 मूल मेनिफ़ेस्ट 3,492 (PRI सुधार के बाद 3,478) · ADM2 55,075; 2025 ADM2 फ़ीचर ग्रेड A 31,452 · B 20,183 · C 2,815 · D 625।',
      'Instantánea global de 2025: ADM0 243 · ADM1 3.492 en el manifiesto bruto (3.478 tras la errata PRI) · ADM2 55.075; grados de entidades ADM2 de 2025: A 31.452 · B 20.183 · C 2.815 · D 625.'
    ],
    'about.history.v11.b3': ["Event library: <strong>20,006 events</strong> across 80 published non-empty event datasets (<code>data/events_summary.csv</code>). Release member manifest: 712 members (42.54 GB decimal / 39.62 GiB), all 712 SHA-256 hashes in <code>open-data/v1.1-release-members.csv</code>; site resources: 297 files, 43.01 GB decimal (40.06 GiB) per <code>data/stats.json</code>.", "事件库：<strong>20,006 条事件</strong>，分布于 80 个已发布非空事件数据集（<code>data/events_summary.csv</code>）。发布成员清单：712 个成员（42.54 GB 十进制 / 39.62 GiB），<code>open-data/v1.1-release-members.csv</code> 中 712 条 SHA-256 全部有值；站点资源：297 个文件，按 <code>data/stats.json</code> 为 43.01 GB 十进制（40.06 GiB）。", "イベントライブラリ：<strong>20,006 件</strong>のイベントが 80 件の公開済み非空イベントデータセット（<code>data/events_summary.csv</code>）に収録。リリースメンバーマニフェスト：712 メンバー（42.54 GB 十進 / 39.62 GiB）、<code>open-data/v1.1-release-members.csv</code> に SHA-256 712 件すべて有効。サイトリソース：297 ファイル、<code>data/stats.json</code> で 43.01 GB 十進（40.06 GiB）。", "Bibliothèque d’événements : <strong>20 006 événements</strong> dans 80 jeux de données publiés non vides (<code>data/events_summary.csv</code>). Manifeste des membres de publication : 712 membres (42,54 Go décimaux / 39,62 Gio), les 712 hachages SHA-256 dans <code>open-data/v1.1-release-members.csv</code> ; ressources du site : 297 fichiers, 43,01 Go décimaux (40,06 Gio) selon <code>data/stats.json</code>.", "이벤트 라이브러리: <strong>20,006개 이벤트</strong>가 게시된 비어 있지 않은 이벤트 데이터셋 80개(<code>data/events_summary.csv</code>)에 수록. 릴리스 구성원 매니페스트: 712개 구성원(42.54 GB 십진 / 39.62 GiB), <code>open-data/v1.1-release-members.csv</code>에 SHA-256 712개 모두 있음; 사이트 리소스: 297개 파일, <code>data/stats.json</code> 기준 43.01 GB 십진(40.06 GiB).", "Biblioteca de eventos: <strong>20.006 eventos</strong> em 80 conjuntos de dados publicados não vazios (<code>data/events_summary.csv</code>). Manifesto de membros de publicação: 712 membros (42,54 GB decimais / 39,62 GiB), todos os 712 hashes SHA-256 em <code>open-data/v1.1-release-members.csv</code>; recursos do site: 297 arquivos, 43,01 GB decimais (40,06 GiB) conforme <code>data/stats.json</code>.", "Ereignisbibliothek: <strong>20.006 Ereignisse</strong> in 80 veröffentlichten nichtleeren Ereignisdatensätzen (<code>data/events_summary.csv</code>). Release-Mitgliedermanifest: 712 Mitglieder (42,54 GB dezimal / 39,62 GiB), alle 712 SHA-256-Hashes in <code>open-data/v1.1-release-members.csv</code>; Site-Ressourcen: 297 Dateien, 43,01 GB dezimal (40,06 GiB) laut <code>data/stats.json</code>.", "घटना संग्रह: <strong>20,006 घटनाएँ</strong> 80 प्रकाशित गैर-रिक्त घटना डेटासेट (<code>data/events_summary.csv</code>) में। रिलीज़ सदस्य मेनिफ़ेस्ट: 712 सदस्य (42.54 GB दशमलव / 39.62 GiB), <code>open-data/v1.1-release-members.csv</code> में सभी 712 SHA-256 हैश; साइट संसाधन: 297 फ़ाइलें, <code>data/stats.json</code> के अनुसार 43.01 GB दशमलव (40.06 GiB)।", "Biblioteca de eventos: <strong>20.006 eventos</strong> en 80 conjuntos de datos publicados no vacíos (<code>data/events_summary.csv</code>). Manifiesto de miembros de publicación: 712 miembros (42,54 GB decimales / 39,62 GiB), los 712 hashes SHA-256 en <code>open-data/v1.1-release-members.csv</code>; recursos del sitio: 297 archivos, 43,01 GB decimales (40,06 GiB) según <code>data/stats.json</code>."],
    'about.history.v11.b4': [
      'Rebuilt 411 structurally damaged packages, added 12 Brazil crosswalk files and China ADM3, and completed the v1.1 acceptance gate (GREEN).',
      '重建 411 个结构损坏的包，新增 12 个巴西沿革 crosswalk 文件和中国 ADM3，并完成 v1.1 验收门禁（GREEN）。',
      '構造破損の 411 パッケージを再構築し、ブラジルの沿革 crosswalk 12 ファイルと中国 ADM3 を追加。v1.1 受入ゲート（GREEN）を完了しました。',
      '411 paquets structurellement endommagés reconstruits, 12 fichiers crosswalk du Brésil et l’ADM3 chinois ajoutés, et contrôle d’acceptation v1.1 terminé (VERT).',
      '구조적으로 손상된 411개 패키지를 재구축하고 브라질 연혁 crosswalk 12개 파일과 중국 ADM3를 추가했으며 v1.1 승인 게이트(GREEN)를 완료했습니다.',
      '411 pacotes estruturalmente danificados reconstruídos, 12 arquivos crosswalk do Brasil e ADM3 da China adicionados, e validação de aceitação v1.1 concluída (VERDE).',
      '411 strukturell beschädigte Pakete neu erstellt, 12 Brasilien-Crosswalk-Dateien und China-ADM3 ergänzt sowie das v1.1-Abnahmetor abgeschlossen (GRÜN).',
      '411 संरचनात्मक रूप से क्षतिग्रस्त पैकेज पुनर्निर्मित, 12 ब्राज़ील crosswalk फ़ाइलें और चीन ADM3 जोड़े गए, और v1.1 स्वीकृति गेट (GREEN) पूरा हुआ।',
      '411 paquetes estructuralmente dañados reconstruidos, 12 archivos crosswalk de Brasil y ADM3 de China añadidos, y control de aceptación v1.1 completado (VERDE).'
    ],
    'about.history.v10.title': [
      'v1.0 — first global release',
      'v1.0 — 首个全球发布',
      'v1.0 — 初の世界リリース',
      'v1.0 — première publication mondiale',
      'v1.0 — 첫 전 세계 릴리스',
      'v1.0 — primeiro lançamento global',
      'v1.0 — erste globale Veröffentlichung',
      'v1.0 — पहला वैश्विक रिलीज़',
      'v1.0 — primera publicación global'
    ],
    'about.history.v10.b1': [
      '<strong>233</strong> time-series packages (232 entities + EU NUTS) and <strong>518,916 rows</strong> across 658 GeoParquet files (historical v1.0 counts; superseded by v1.1).',
      '<strong>233</strong> 个时间序列包（232 个实体 + EU NUTS）、658 个 GeoParquet 文件、<strong>518,916 行</strong>（v1.0 历史计数，已被 v1.1 取代）。',
      '時系列パッケージ <strong>233</strong>（232 エンティティ + EU NUTS）、658 GeoParquet ファイル、<strong>518,916 行</strong>（v1.0 の履歴値。v1.1 で置換済み）。',
      '<strong>233</strong> paquets de séries temporelles (232 entités + EU NUTS) et <strong>518 916 lignes</strong> dans 658 fichiers GeoParquet (comptes historiques v1.0, remplacés par v1.1).',
      '시계열 패키지 <strong>233</strong>개(232개 실체 + EU NUTS), GeoParquet 파일 658개, <strong>518,916행</strong>(v1.0 역사 집계, v1.1로 대체됨).',
      '<strong>233</strong> pacotes de séries temporais (232 entidades + EU NUTS) e <strong>518.916 linhas</strong> em 658 arquivos GeoParquet (contagens históricas v1.0, substituídas pela v1.1).',
      '<strong>233</strong> Zeitreihenpakete (232 Einheiten + EU NUTS) und <strong>518.916 Zeilen</strong> in 658 GeoParquet-Dateien (historische v1.0-Zahlen, durch v1.1 abgelöst).',
      '<strong>233</strong> समय-श्रृंखला पैकेज (232 इकाइयाँ + EU NUTS) और 658 GeoParquet फ़ाइलों में <strong>518,916 पंक्तियाँ</strong> (v1.0 ऐतिहासिक गणनाएँ; v1.1 द्वारा प्रतिस्थापित)।',
      '<strong>233</strong> paquetes de series temporales (232 entidades + EU NUTS) y <strong>518.916 filas</strong> en 658 archivos GeoParquet (recuentos históricos v1.0, sustituidos por v1.1).'
    ],
    'about.history.v10.b2': [
      'Event library: 19,952 events; 4 global anchor years (2000 / 2010 / 2020 / 2025) × ADM0/1/2; 2025 snapshot ADM0 232 (100% real geometry), ADM1 3,440 (99.6%), ADM2 55,137 (98.3%).',
      '事件库 19,952 条；4 个全球锚点年（2000 / 2010 / 2020 / 2025）× ADM0/1/2；2025 快照 ADM0 232（真实几何 100%）、ADM1 3,440（99.6%）、ADM2 55,137（98.3%）。',
      'イベントライブラリ 19,952 件、4 つの世界アンカー年（2000 / 2010 / 2020 / 2025）× ADM0/1/2。2025 スナップショットは ADM0 232（実形状 100%）、ADM1 3,440（99.6%）、ADM2 55,137（98.3%）。',
      'Bibliothèque d’événements : 19 952 événements ; 4 années d’ancrage mondiales (2000 / 2010 / 2020 / 2025) × ADM0/1/2 ; instantané 2025 : ADM0 232 (100 % géométrie réelle), ADM1 3 440 (99,6 %), ADM2 55 137 (98,3 %).',
      '이벤트 라이브러리 19,952건; 전 세계 기준 연도 4개(2000 / 2010 / 2020 / 2025) × ADM0/1/2; 2025 스냅샷 ADM0 232(실제 지오메트리 100%), ADM1 3,440(99.6%), ADM2 55,137(98.3%).',
      'Biblioteca de eventos: 19.952 eventos; 4 anos-âncora globais (2000 / 2010 / 2020 / 2025) × ADM0/1/2; instantâneo 2025: ADM0 232 (100% geometria real), ADM1 3.440 (99,6%), ADM2 55.137 (98,3%).',
      'Ereignisbibliothek: 19.952 Ereignisse; 4 globale Ankerjahre (2000 / 2010 / 2020 / 2025) × ADM0/1/2; Snapshot 2025: ADM0 232 (100 % echte Geometrie), ADM1 3.440 (99,6 %), ADM2 55.137 (98,3 %).',
      'घटना संग्रह: 19,952 घटनाएँ; 4 वैश्विक एंकर वर्ष (2000 / 2010 / 2020 / 2025) × ADM0/1/2; 2025 स्नैपशॉट ADM0 232 (100% वास्तविक ज्यामिति), ADM1 3,440 (99.6%), ADM2 55,137 (98.3%)।',
      'Biblioteca de eventos: 19.952 eventos; 4 años ancla globales (2000 / 2010 / 2020 / 2025) × ADM0/1/2; instantánea 2025: ADM0 232 (100% geometría real), ADM1 3.440 (99,6%), ADM2 55.137 (98,3%).'
    ],
    'about.history.v10.b3': [
      'Long sequences included China 27 years (2000–2026, CTAmap v2.1), Norway 34, Estonia 30, Brazil 18, Japan 22, Germany 19 and the United States 16; release package 48.1 GB / 706 files with SHA-256 checksums.',
      '长序列包括中国 27 年（2000–2026，CTAmap v2.1）、挪威 34 年、爱沙尼亚 30 年、巴西 18 年、日本 22 年、德国 19 年、美国 16 年；发布包 48.1 GB / 706 文件，附 SHA-256 校验。',
      '長系列は中国 27 年（2000–2026、CTAmap v2.1）、ノルウェー 34 年、エストニア 30 年、ブラジル 18 年、日本 22 年、ドイツ 19 年、米国 16 年。リリースパッケージは 48.1 GB / 706 ファイル、SHA-256 チェックサム付き。',
      'Séries longues : Chine 27 ans (2000–2026, CTAmap v2.1), Norvège 34, Estonie 30, Brésil 18, Japon 22, Allemagne 19 et États-Unis 16 ; paquet de publication 48,1 Go / 706 fichiers avec sommes SHA-256.',
      '장기 시계열: 중국 27년(2000–2026, CTAmap v2.1), 노르웨이 34년, 에스토니아 30년, 브라질 18년, 일본 22년, 독일 19년, 미국 16년; 릴리스 패키지 48.1 GB / 706개 파일, SHA-256 체크섬 포함.',
      'Séries longas: China 27 anos (2000–2026, CTAmap v2.1), Noruega 34, Estônia 30, Brasil 18, Japão 22, Alemanha 19 e Estados Unidos 16; pacote de release 48,1 GB / 706 arquivos com checksums SHA-256.',
      'Lange Reihen: China 27 Jahre (2000–2026, CTAmap v2.1), Norwegen 34, Estland 30, Brasilien 18, Japan 22, Deutschland 19 und USA 16; Release-Paket 48,1 GB / 706 Dateien mit SHA-256-Prüfsummen.',
      'लंबी श्रृंखलाएँ: चीन 27 वर्ष (2000–2026, CTAmap v2.1), नॉर्वे 34, एस्टोनिया 30, ब्राज़ील 18, जापान 22, जर्मनी 19 और अमेरिका 16; रिलीज़ पैकेज 48.1 GB / 706 फ़ाइलें SHA-256 चेकसम के साथ।',
      'Series largas: China 27 años (2000–2026, CTAmap v2.1), Noruega 34, Estonia 30, Brasil 18, Japón 22, Alemania 19 y Estados Unidos 16; paquete de publicación 48,1 GB / 706 archivos con sumas SHA-256.'
    ],
    'about.history.v03.title': [
      'v0.3 — global expansion and fallback system (internal)',
      'v0.3 — 全球推进与回退体系（内部版本）',
      'v0.3 — 世界展開とフォールバック体系（内部版）',
      'v0.3 — expansion mondiale et système de repli (interne)',
      'v0.3 — 전 세계 확장 및 대체 체계(내부 버전)',
      'v0.3 — expansão global e sistema de alternativa (interno)',
      'v0.3 — globale Erweiterung und Ersatzsystem (intern)',
      'v0.3 — वैश्विक विस्तार और फ़ॉलबैक प्रणाली (आंतरिक)',
      'v0.3 — expansión global y sistema alternativo (interno)'
    ],
    'about.history.v03.b1': [
      'Moved from national pilots to a global three-layer source structure: direct official → aggregators (OCHA COD-AB, geoBoundaries) → OSM/GADM fallback.',
      '从国家试点转向全球三层来源结构：官方直采 → 聚合器（OCHA COD-AB、geoBoundaries）→ OSM/GADM 回退。',
      '国別パイロットから世界規模の 3 層出典構造へ移行：公式直接取得 → 集約元（OCHA COD-AB、geoBoundaries）→ OSM/GADM フォールバック。',
      'Passage des pilotes nationaux à une structure mondiale de sources à trois niveaux : officiel direct → agrégateurs (OCHA COD-AB, geoBoundaries) → repli OSM/GADM.',
      '국가별 시범에서 전 세계 3계층 출처 구조로 전환: 공식 직접 → 집계기관(OCHA COD-AB, geoBoundaries) → OSM/GADM 대체.',
      'Passou de pilotos nacionais para uma estrutura global de fontes em três camadas: oficial direto → agregadores (OCHA COD-AB, geoBoundaries) → alternativa OSM/GADM.',
      'Wechsel von nationalen Pilotprojekten zu einer globalen dreistufigen Quellenstruktur: direkt offiziell → Aggregatoren (OCHA COD-AB, geoBoundaries) → OSM/GADM-Ersatz.',
      'राष्ट्रीय पायलटों से वैश्विक तीन-स्तरीय स्रोत संरचना की ओर: सीधा आधिकारिक → एग्रीगेटर (OCHA COD-AB, geoBoundaries) → OSM/GADM फ़ॉलबैक।',
      'Se pasó de pilotos nacionales a una estructura global de fuentes en tres capas: oficial directo → agregadores (OCHA COD-AB, geoBoundaries) → alternativa OSM/GADM.'
    ],
    'about.history.v03.b2': [
      'Established the 2026 baseline geometry, GADM dual anchors (≈2018 / ≈2022), <code>current_carried_back</code> backfill, the 8-field provenance schema and multi-channel event extraction (official diffs, legal registers, OSM history).',
      '建立 2026 基准几何、GADM 双锚点（≈2018 / ≈2022）、<code>current_carried_back</code> 回填、8 字段来源规范，以及多通道事件抽取（官方序列 diff、法规清单、OSM 历史）。',
      '2026 年基準形状、GADM 二重アンカー（≈2018 / ≈2022）、<code>current_carried_back</code> 埋め戻し、8 フィールド出典仕様、多チャネルイベント抽出（公式 diff、法令リスト、OSM 履歴）を確立しました。',
      'Mise en place de la géométrie de référence 2026, des doubles ancrages GADM (≈2018 / ≈2022), du remplissage <code>current_carried_back</code>, du schéma de provenance à 8 champs et de l’extraction multicanale d’événements (diffs officiels, registres juridiques, historique OSM).',
      '2026 기준 지오메트리, GADM 이중 앵커(≈2018 / ≈2022), <code>current_carried_back</code> 소급 채움, 8필드 출처 스키마, 다채널 이벤트 추출(공식 diff, 법령 목록, OSM 이력)을 확립했습니다.',
      'Estabeleceu a geometria-base de 2026, as âncoras duplas GADM (≈2018 / ≈2022), o preenchimento <code>current_carried_back</code>, o esquema de proveniência de 8 campos e a extração de eventos em vários canais (diffs oficiais, registros legais, histórico OSM).',
      'Etablierte die Basisgeometrie 2026, doppelte GADM-Anker (≈2018 / ≈2022), <code>current_carried_back</code>-Rückfüllung, das 8-Feld-Herkunftsschema und multikanalige Ereignisextraktion (amtliche Diffs, Rechtsregister, OSM-Historie).',
      '2026 आधार ज्यामिति, GADM दोहरे एंकर (≈2018 / ≈2022), <code>current_carried_back</code> बैकफ़िल, 8-फ़ील्ड स्रोत स्कीमा और बहु-चैनल घटना निष्कर्षण (आधिकारिक diff, कानूनी सूचियाँ, OSM इतिहास) स्थापित किए।',
      'Se estableció la geometría base de 2026, los anclas dobles GADM (≈2018 / ≈2022), el relleno <code>current_carried_back</code>, el esquema de procedencia de 8 campos y la extracción multicanal de eventos (diffs oficiales, registros legales, historial OSM).'
    ],
    'about.history.v02.title': [
      'v0.2 — multi-country expansion and provenance spec (internal)',
      'v0.2 — 多国扩展与溯源规范（内部版本）',
      'v0.2 — 多国展開と出典仕様（内部版）',
      'v0.2 — extension multi-pays et spécification de provenance (interne)',
      'v0.2 — 다국가 확장 및 출처 규격(내부 버전)',
      'v0.2 — expansão multi-país e especificação de proveniência (interno)',
      'v0.2 — Mehrländer-Erweiterung und Herkunftsspezifikation (intern)',
      'v0.2 — बहु-देश विस्तार और स्रोत विनिर्देश (आंतरिक)',
      'v0.2 — expansión multipaís y especificación de procedencia (interno)'
    ],
    'about.history.v02.b1': [
      'Expanded coverage from pilot countries to major countries; defined the event model with <code>from_snapshot</code> → <code>to_snapshot</code>, three confidence tiers and <code>legal_reference</code>.',
      '覆盖从试点国家扩展至主要国家；定义事件模型：<code>from_snapshot</code> → <code>to_snapshot</code>、三档置信度与 <code>legal_reference</code>。',
      '対象をパイロット国から主要国へ拡大。イベントモデルとして <code>from_snapshot</code> → <code>to_snapshot</code>、3 段階の信頼度、<code>legal_reference</code> を定義しました。',
      'Extension de la couverture des pays pilotes aux principaux pays ; définition du modèle d’événement avec <code>from_snapshot</code> → <code>to_snapshot</code>, trois niveaux de confiance et <code>legal_reference</code>.',
      '시범 국가에서 주요 국가로 범위를 확장하고 <code>from_snapshot</code> → <code>to_snapshot</code>, 세 단계 신뢰도, <code>legal_reference</code>로 이벤트 모델을 정의했습니다.',
      'Cobertura ampliada de países-piloto para principais países; definição do modelo de evento com <code>from_snapshot</code> → <code>to_snapshot</code>, três níveis de confiança e <code>legal_reference</code>.',
      'Abdeckung von Pilotländern auf wichtige Länder erweitert; Ereignismodell mit <code>from_snapshot</code> → <code>to_snapshot</code>, drei Vertrauensstufen und <code>legal_reference</code> definiert.',
      'कवरेज पायलट देशों से प्रमुख देशों तक बढ़ाया; <code>from_snapshot</code> → <code>to_snapshot</code>, तीन विश्वास स्तर और <code>legal_reference</code> के साथ घटना मॉडल परिभाषित किया।',
      'Cobertura ampliada de países piloto a países principales; se definió el modelo de evento con <code>from_snapshot</code> → <code>to_snapshot</code>, tres niveles de confianza y <code>legal_reference</code>.'
    ],
    'about.history.v02.b2': [
      'Set the A–D provenance/confidence criteria, introduced <code>area_km2</code> in EPSG:6933, and added EU NUTS 1/2/3 six editions (2003–2021; 1,460 events).',
      '确立 A–D 来源/置信度判据，引入 EPSG:6933 的 <code>area_km2</code>，并纳入欧盟 NUTS 1/2/3 六个版本（2003–2021；1,460 条事件）。',
      'A–D の出典・信頼度基準を策定し、EPSG:6933 の <code>area_km2</code> を導入。EU NUTS 1/2/3 の 6 版（2003–2021、1,460 イベント）を追加しました。',
      'Définition des critères de provenance/confiance A–D, introduction d’<code>area_km2</code> en EPSG:6933 et ajout des six éditions EU NUTS 1/2/3 (2003–2021 ; 1 460 événements).',
      'A–D 출처/신뢰도 기준을 정하고 EPSG:6933의 <code>area_km2</code>를 도입했으며 EU NUTS 1/2/3 6개 판(2003–2021; 1,460개 이벤트)을 추가했습니다.',
      'Definição dos critérios de proveniência/confiança A–D, introdução de <code>area_km2</code> em EPSG:6933 e adição das seis edições EU NUTS 1/2/3 (2003–2021; 1.460 eventos).',
      'A–D-Herkunfts-/Vertrauenskriterien festgelegt, <code>area_km2</code> in EPSG:6933 eingeführt und sechs EU-NUTS-1/2/3-Ausgaben (2003–2021; 1.460 Ereignisse) ergänzt.',
      'A–D स्रोत/विश्वास मानदंड तय किए, EPSG:6933 में <code>area_km2</code> पेश किया, और EU NUTS 1/2/3 के छह संस्करण (2003–2021; 1,460 घटनाएँ) जोड़े।',
      'Se fijaron los criterios de procedencia/confianza A–D, se introdujo <code>area_km2</code> en EPSG:6933 y se añadieron seis ediciones EU NUTS 1/2/3 (2003–2021; 1.460 eventos).'
    ],
    'about.history.v01.title': [
      'v0.1 — Brazil pilot and event engine (internal)',
      'v0.1 — 巴西试点与事件引擎（内部版本）',
      'v0.1 — ブラジルパイロットとイベントエンジン（内部版）',
      'v0.1 — pilote Brésil et moteur d’événements (interne)',
      'v0.1 — 브라질 시범 및 이벤트 엔진(내부 버전)',
      'v0.1 — piloto Brasil e mecanismo de eventos (interno)',
      'v0.1 — Brasilien-Pilot und Ereignis-Engine (intern)',
      'v0.1 — ब्राज़ील पायलट और घटना इंजन (आंतरिक)',
      'v0.1 — piloto Brasil y motor de eventos (interno)'
    ],
    'about.history.v01.b1': [
      'Built the Brazil IBGE annual malha pilot and extracted events by diffing adjacent official boundaries; first event library: 5,336 records.',
      '以巴西 IBGE 逐年 malha 建立试点，通过相邻官方边界 diff 抽取事件；首个事件库 5,336 条记录。',
      'ブラジル IBGE の年次 malha でパイロットを構築し、隣接する公式境界の diff でイベントを抽出。最初のイベントライブラリは 5,336 件です。',
      'Construction du pilote brésilien sur les malha annuelles de l’IBGE et extraction d’événements par comparaison des limites officielles adjacentes ; première bibliothèque : 5 336 enregistrements.',
      '브라질 IBGE 연도별 malha로 시범을 구축하고 인접 공식 경계 diff로 이벤트를 추출했습니다. 첫 이벤트 라이브러리는 5,336개 레코드입니다.',
      'Piloto brasileiro com as malhas anuais do IBGE e extração de eventos por diff de fronteiras oficiais adjacentes; primeira biblioteca de eventos: 5.336 registros.',
      'Brasilien-Pilot mit den jährlichen IBGE-malha aufgebaut und Ereignisse durch Diff benachbarter amtlicher Grenzen extrahiert; erste Ereignisbibliothek: 5.336 Datensätze.',
      'ब्राज़ील IBGE की वार्षिक malha से पायलट बनाया और आसन्न आधिकारिक सीमाओं के diff से घटनाएँ निकालीं; पहला घटना संग्रह: 5,336 रिकॉर्ड।',
      'Se construyó el piloto brasileño con las malha anuales del IBGE y se extrajeron eventos comparando límites oficiales adyacentes; primera biblioteca de eventos: 5.336 registros.'
    ],
    'about.history.v01.b2': [
      'Designed <code>unit_id</code> stable IDs, adopted GeoParquet as primary distribution, WGS 84 and SHA-256 manifests.',
      '设计 <code>unit_id</code> 稳定 ID，确定 GeoParquet 为主要分发格式、WGS 84 与 SHA-256 清单。',
      '<code>unit_id</code> の安定 ID を設計し、GeoParquet を主配布形式、WGS 84 と SHA-256 マニフェストを採用しました。',
      'Conception des identifiants stables <code>unit_id</code>, adoption de GeoParquet comme format principal, de WGS 84 et des manifestes SHA-256.',
      '<code>unit_id</code> 안정 ID를 설계하고 GeoParquet을 주 배포 형식, WGS 84와 SHA-256 매니페스트를 채택했습니다.',
      'Desenho de IDs estáveis <code>unit_id</code>, adoção do GeoParquet como formato principal, WGS 84 e manifestos SHA-256.',
      'Stabile <code>unit_id</code>-IDs entworfen, GeoParquet als Hauptformat, WGS 84 und SHA-256-Manifeste eingeführt.',
      '<code>unit_id</code> स्थिर ID डिज़ाइन किए, GeoParquet को मुख्य वितरण प्रारूप, WGS 84 और SHA-256 मेनिफ़ेस्ट अपनाए।',
      'Se diseñaron IDs estables <code>unit_id</code>, se adoptó GeoParquet como formato principal, WGS 84 y manifiestos SHA-256.'
    ],
  };

  var langs = api.LANGS.map(function (x) { return x.code; });
  Object.keys(rows).forEach(function (key) {
    if (rows[key].length !== langs.length) throw new Error('about.js language count mismatch: ' + key);
    langs.forEach(function (lang, i) { api.packs[lang][key] = rows[key][i]; });
  });

  /* Small cross-language textual fixes that need no retranslation. */
  langs.forEach(function (lang) {
    var p = api.packs[lang] || {};
    if (p['about.scale.stat.eventsNote']) p['about.scale.stat.eventsNote'] = p['about.scale.stat.eventsNote'].replace('177', '80');
    ['about.gaps.notice', 'about.credits.contact1', 'about.credits.contact2', 'about.credits.contact3'].forEach(function (key) {
      if (p[key]) p[key] = p[key].replace(/href="\/feedback\.html"/g, 'href="feedback.html"');
    });
  });

  if (typeof api.apply === 'function') api.apply();
})();
