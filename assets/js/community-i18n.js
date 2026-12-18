/* ==========================================================================
   GTAmap 社区编辑页多语言资源 / Community editor i18n
   --------------------------------------------------------------------------
   调用约定 / Call convention:
     window.communityText(key, fallback, params)
       key      资源键（见下方 ROWS；支持 ALIASES 别名）
       fallback 键缺失时的回退文案（通常为英文草稿文案），可为省略/空
       params   占位符对象，如 { n: 3, name: 'A' }，替换 {n} / {{n}} 风格占位符

   语言 / Languages (顺序即列顺序):
     en (default), zh, ja, fr, ko, pt, de, hi, es
   与站点框架联通 / Site integration:
     · 读取 window.GTAMAP_I18N.getLang()（同一 select[data-lang-select] 选择器）
     · 监听 document 上的 'gtamap:langchange'，重绘本模块标记并派发
       'community:langchange'
     · 可将本表合并进 GTAMAP_I18N.packs（仅添加缺失键，不覆盖既有站点键）
   可选 DOM 标记 / Optional markup:
     data-community-i18n="key" data-community-i18n-fallback="text"
     data-community-i18n-html="key" data-community-i18n-html-fallback="html"
     data-community-i18n-attr="placeholder:key,title:key,aria-label:key"
   零依赖、零构建、ES5 语法。本文件不修改 i18n.js / i18n-extra.js。
   ========================================================================== */
(function (global) {
  'use strict';

  var LANGS = ['en', 'zh', 'ja', 'fr', 'ko', 'pt', 'de', 'hi', 'es'];
  var DEFAULT_LANG = 'en';
  var LANG_INDEX = { en: 0, zh: 1, ja: 2, fr: 3, ko: 4, pt: 5, de: 6, hi: 7, es: 8 };
  var STORAGE_KEY = 'gtamap_lang';

  /* 行数组列顺序：en, zh, ja, fr, ko, pt, de, hi, es */
  var ROWS = {
    /* ---------- 应用与入口 / app & entry ---------- */
    'community.app.title': [
      'Community map editor',
      '社区地图编辑器',
      'コミュニティ地図エディター',
      'Éditeur cartographique communautaire',
      '커뮤니티 지도 편집기',
      'Editor de mapas comunitário',
      'Community-Karteneditor',
      'कम्युनिटी मानचित्र संपादक',
      'Editor de mapas comunitario'
    ],
    'community.meta.title': [
      'Community map editor · GTAmap',
      '社区地图编辑器 · GTAmap',
      'コミュニティ地図エディター · GTAmap',
      'Éditeur cartographique communautaire · GTAmap',
      '커뮤니티 지도 편집기 · GTAmap',
      'Editor de mapas comunitário · GTAmap',
      'Community-Karteneditor · GTAmap',
      'कम्युनिटी मानचित्र संपादक · GTAmap',
      'Editor de mapas comunitario · GTAmap'
    ],
    'community.meta.desc': [
      'Inspect and edit GTAmap administrative units: attributes, boundaries, sources and version history on a coordinate map.',
      '在坐标地图上查看并编辑 GTAmap 行政单元：属性、边界、来源与版本历史。',
      '座標地図上で GTAmap の行政ユニットを確認・編集します。属性、境界、出典、バージョン履歴に対応。',
      'Consultez et modifiez les unités administratives GTAmap sur une carte : attributs, limites, sources et historique des versions.',
      '좌표 지도에서 GTAmap 행정 단위의 속성, 경계, 출처 및 버전 기록을 확인하고 편집합니다.',
      'Consulte e edite unidades administrativas do GTAmap em um mapa de coordenadas: atributos, limites, fontes e histórico de versões.',
      'GTAmap-Verwaltungseinheiten auf einer Koordinatenkarte prüfen und bearbeiten: Attribute, Grenzen, Quellen und Versionsverlauf.',
      'निर्देशांक मानचित्र पर GTAmap प्रशासनिक इकाइयों को देखें और संपादित करें: विशेषताएँ, सीमाएँ, स्रोत और संस्करण इतिहास।',
      'Consulte y edite unidades administrativas de GTAmap en un mapa de coordenadas: atributos, límites, fuentes e historial de versiones.'
    ],
    'community.nav.map': [
      'Map explorer',
      '地图浏览',
      '地図エクスプローラー',
      'Explorateur de carte',
      '지도 탐색',
      'Explorador de mapas',
      'Karten-Explorer',
      'मानचित्र अन्वेषक',
      'Explorador de mapas'
    ],
    'community.entry.map': [
      'Community map editor →',
      '社区地图编辑器 →',
      'コミュニティ地図エディター →',
      'Éditeur cartographique communautaire →',
      '커뮤니티 지도 편집기 →',
      'Editor de mapas comunitário →',
      'Community-Karteneditor →',
      'कम्युनिटी मानचित्र संपादक →',
      'Editor de mapas comunitario →'
    ],
    'community.entry.mapSub': [
      'Shared boundary & attribute editing',
      '共享边界与属性编辑',
      '共有の境界・属性編集',
      'Édition partagée des limites et attributs',
      '공유 경계 및 속성 편집',
      'Edição compartilhada de limites e atributos',
      'Gemeinsame Bearbeitung von Grenzen und Attributen',
      'साझा सीमा और विशेषता संपादन',
      'Edición compartida de límites y atributos'
    ],
    'community.entry.editUnit': [
      'Edit in community editor →',
      '在社区编辑器中编辑 →',
      'コミュニティエディターで編集 →',
      'Modifier dans l’éditeur communautaire →',
      '커뮤니티 편집기에서 편집 →',
      'Editar no editor comunitário →',
      'Im Community-Editor bearbeiten →',
      'कम्युनिटी संपादक में संपादित करें →',
      'Editar en el editor comunitario →'
    ],
    'community.entry.viewUnit': [
      'View in community editor →',
      '在社区编辑器中查看 →',
      'コミュニティエディターで表示 →',
      'Voir dans l’éditeur communautaire →',
      '커뮤니티 편집기에서 보기 →',
      'Ver no editor comunitário →',
      'Im Community-Editor ansehen →',
      'कम्युनिटी संपादक में देखें →',
      'Ver en el editor comunitario →'
    ],
    'community.entry.searchUnit': [
      'Search in community editor →',
      '去社区编辑器搜索 →',
      'コミュニティエディターで検索 →',
      'Rechercher dans l’éditeur communautaire →',
      '커뮤니티 편집기에서 검색 →',
      'Pesquisar no editor comunitário →',
      'Im Community-Editor suchen →',
      'कम्युनिटी संपादक में खोजें →',
      'Buscar en el editor comunitario →'
    ],
    'community.skip': [
      'Skip to map',
      '跳转到地图',
      '地図へスキップ',
      'Aller à la carte',
      '지도로 건너뛰기',
      'Ir para o mapa',
      'Zum Kartenbereich springen',
      'मानचित्र पर जाएँ',
      'Saltar al mapa'
    ],

    /* ---------- 连接与横幅 / connection & banners ---------- */
    'community.conn.loading': [
      'Connecting…',
      '正在连接…',
      '接続中…',
      'Connexion…',
      '연결 중…',
      'Conectando…',
      'Verbinden…',
      'कनेक्ट हो रहा है…',
      'Conectando…'
    ],
    'community.conn.ok': [
      'Shared editing online',
      '共享编辑在线',
      '共有編集オンライン',
      'Édition partagée en ligne',
      '공유 편집 온라인',
      'Edição compartilhada on-line',
      'Gemeinsame Bearbeitung online',
      'साझा संपादन ऑनलाइन',
      'Edición compartida en línea'
    ],
    'community.conn.static': [
      'Static site · read-only',
      '静态站点 · 只读',
      '静的サイト · 読み取り専用',
      'Site statique · lecture seule',
      '정적 사이트 · 읽기 전용',
      'Site estático · somente leitura',
      'Statische Website · schreibgeschützt',
      'स्थिर साइट · केवल पढ़ने योग्य',
      'Sitio estático · solo lectura'
    ],
    'community.conn.offline': [
      'Offline · read-only',
      '离线 · 只读',
      'オフライン · 読み取り専用',
      'Hors ligne · lecture seule',
      '오프라인 · 읽기 전용',
      'Off-line · somente leitura',
      'Offline · schreibgeschützt',
      'ऑफ़लाइन · केवल पढ़ने योग्य',
      'Sin conexión · solo lectura'
    ],
    'community.conn.unavailable': [
      'Read-only · editing unavailable',
      '只读 · 编辑暂不可用',
      '読み取り専用 · 編集利用不可',
      'Lecture seule · édition indisponible',
      '읽기 전용 · 편집 사용 불가',
      'Somente leitura · edição indisponível',
      'Schreibgeschützt · Bearbeitung nicht verfügbar',
      'केवल-पढ़ने योग्य · संपादन अनुपलब्ध',
      'Solo lectura · edición no disponible'
    ],
    'community.banner.static': [
      'Static site: no editing backend is connected. Browsing is read-only; changes cannot be saved.',
      '静态站点：未连接编辑后端。当前仅可浏览，更改无法保存。',
      '静的サイトです：編集バックエンドが接続されていません。閲覧は読み取り専用で、変更は保存できません。',
      'Site statique : aucun backend d’édition n’est connecté. La consultation est en lecture seule ; les modifications ne peuvent pas être enregistrées.',
      '정적 사이트입니다. 편집 백엔드가 연결되지 않았습니다. 읽기 전용으로만 탐색할 수 있으며 변경 사항을 저장할 수 없습니다.',
      'Site estático: nenhum backend de edição está conectado. A navegação é somente leitura; alterações não podem ser salvas.',
      'Statische Website: Kein Bearbeitungs-Backend verbunden. Das Stöbern ist schreibgeschützt; Änderungen können nicht gespeichert werden.',
      'स्थिर साइट: कोई संपादन बैकएंड कनेक्ट नहीं है। ब्राउज़ करना केवल-पढ़ने योग्य है; परिवर्तन सहेजे नहीं जा सकते।',
      'Sitio estático: no hay un backend de edición conectado. La navegación es de solo lectura; los cambios no se pueden guardar.'
    ],
    'community.banner.offline': [
      'Cannot reach the editing server. Your draft stays in this tab.',
      '无法连接到编辑服务器。草稿仅保留在当前标签页中。',
      '編集サーバーに接続できません。下書きはこのタブ内に保持されます。',
      'Impossible de joindre le serveur d’édition. Votre brouillon reste dans cet onglet.',
      '편집 서버에 연결할 수 없습니다. 초안은 이 탭에만 유지됩니다.',
      'Não é possível alcançar o servidor de edição. Seu rascunho permanece nesta aba.',
      'Der Bearbeitungsserver ist nicht erreichbar. Ihr Entwurf bleibt in diesem Tab.',
      'संपादन सर्वर से संपर्क नहीं हो सका। आपका ड्राफ़्ट इसी टैब में रहेगा।',
      'No se puede contactar con el servidor de edición. Tu borrador permanece en esta pestaña.'
    ],
    'community.banner.unavailable': [
      'Editing service unavailable — browsing is read-only.',
      '编辑服务不可用——当前仅可只读浏览。',
      '編集サービスを利用できません — 閲覧は読み取り専用です。',
      'Service d’édition indisponible — la consultation est en lecture seule.',
      '편집 서비스를 사용할 수 없습니다 — 읽기 전용으로만 탐색할 수 있습니다.',
      'Serviço de edição indisponível — a navegação é somente leitura.',
      'Bearbeitungsdienst nicht verfügbar — das Stöbern ist schreibgeschützt.',
      'संपादन सेवा उपलब्ध नहीं है — ब्राउज़ करना केवल-पढ़ने योग्य है।',
      'Servicio de edición no disponible: la navegación es de solo lectura.'
    ],
    'community.banner.local': [
      'Showing published web boundary layer served by this site (read-only).',
      '正在显示本站提供的已发布网页边界图层（只读）。',
      'このサイトが提供する公開ウェブ境界レイヤーを表示中（読み取り専用）。',
      'Affichage de la couche de limites web publiée servie par ce site (lecture seule).',
      '이 사이트에서 제공하는 게시된 웹 경계 레이어를 표시 중(읽기 전용).',
      'Exibindo a camada de limites web publicada servida por este site (somente leitura).',
      'Anzeige der von dieser Website bereitgestellten veröffentlichten Web-Grenzschicht (schreibgeschützt).',
      'इस साइट द्वारा उपलब्ध प्रकाशित वेब सीमा परत दिखाई जा रही है (केवल पढ़ने योग्य)।',
      'Mostrando la capa de límites web publicada servida por este sitio (solo lectura).'
    ],
    'community.retry': [
      'Retry',
      '重试',
      '再試行',
      'Réessayer',
      '다시 시도',
      'Tentar novamente',
      'Erneut versuchen',
      'पुनः प्रयास करें',
      'Reintentar'
    ],

    /* ---------- 层级、年份、搜索 / level, year & search ---------- */
    'community.level.label': [
      'Level',
      '层级',
      'レベル',
      'Niveau',
      '레벨',
      'Nível',
      'Ebene',
      'स्तर',
      'Nivel'
    ],
    'community.level.adm0': [
      'Country / territory (ADM0)',
      '国家/地区（ADM0）',
      '国・地域（ADM0）',
      'Pays / territoire (ADM0)',
      '국가/지역(ADM0)',
      'País / território (ADM0)',
      'Land / Gebiet (ADM0)',
      'देश / क्षेत्र (ADM0)',
      'País / territorio (ADM0)'
    ],
    'community.level.adm1': [
      'First-level (ADM1)',
      '一级行政区（ADM1）',
      '第1級行政区（ADM1）',
      'Premier niveau (ADM1)',
      '1급 행정구역(ADM1)',
      'Primeiro nível (ADM1)',
      'Erste Ebene (ADM1)',
      'प्रथम स्तर (ADM1)',
      'Primer nivel (ADM1)'
    ],
    'community.level.adm2': [
      'Second-level (ADM2)',
      '二级行政区（ADM2）',
      '第2級行政区（ADM2）',
      'Deuxième niveau (ADM2)',
      '2급 행정구역(ADM2)',
      'Segundo nível (ADM2)',
      'Zweite Ebene (ADM2)',
      'द्वितीय स्तर (ADM2)',
      'Segundo nivel (ADM2)'
    ],
    'community.year.label': [
      'Year',
      '年份',
      '年',
      'Année',
      '연도',
      'Ano',
      'Jahr',
      'वर्ष',
      'Año'
    ],
    'community.search.label': [
      'Search units',
      '搜索单元',
      'ユニットを検索',
      'Rechercher des unités',
      '단위 검색',
      'Pesquisar unidades',
      'Einheiten suchen',
      'इकाइयाँ खोजें',
      'Buscar unidades'
    ],
    'community.search.placeholder': [
      'Name, unit_id or ISO3…',
      '名称、unit_id 或 ISO3…',
      '名称、unit_id、ISO3…',
      'Nom, unit_id ou ISO3…',
      '이름, unit_id 또는 ISO3…',
      'Nome, unit_id ou ISO3…',
      'Name, unit_id oder ISO3…',
      'नाम, unit_id या ISO3…',
      'Nombre, unit_id o ISO3…'
    ],
    'community.search.empty': [
      'No matching units in {level} · {year}.',
      '{level} · {year} 中没有匹配的单元。',
      '{level} · {year} に一致するユニットはありません。',
      'Aucune unité correspondante en {level} · {year}.',
      '{level} · {year}에 일치하는 단위가 없습니다.',
      'Nenhuma unidade correspondente em {level} · {year}.',
      'Keine passenden Einheiten in {level} · {year}.',
      '{level} · {year} में कोई मेल खाती इकाई नहीं।',
      'No hay unidades coincidentes en {level} · {year}.'
    ],
    'community.search.error': [
      'Search failed — check your connection and retry.',
      '搜索失败——请检查网络连接后重试。',
      '検索に失敗しました — 接続を確認して再試行してください。',
      'Échec de la recherche — vérifiez votre connexion et réessayez.',
      '검색에 실패했습니다 — 연결을 확인하고 다시 시도하세요.',
      'Falha na pesquisa — verifique sua conexão e tente novamente.',
      'Suche fehlgeschlagen — Verbindung prüfen und erneut versuchen.',
      'खोज विफल — कनेक्शन जाँचें और फिर प्रयास करें।',
      'Error de búsqueda: comprueba la conexión e inténtalo de nuevo.'
    ],

    /* ---------- 地图 / map ---------- */
    'community.map.region': [
      'Map',
      '地图',
      '地図',
      'Carte',
      '지도',
      'Mapa',
      'Karte',
      'मानचित्र',
      'Mapa'
    ],
    'community.map.toolbar': [
      'Map layers and search',
      '地图图层与搜索',
      '地図レイヤーと検索',
      'Calques et recherche de la carte',
      '지도 레이어 및 검색',
      'Camadas e pesquisa do mapa',
      'Kartenebenen und Suche',
      'मानचित्र परतें और खोज',
      'Capas y búsqueda del mapa'
    ],
    'community.map.controls': [
      'Map controls',
      '地图控制',
      '地図コントロール',
      'Commandes de la carte',
      '지도 컨트롤',
      'Controles do mapa',
      'Kartensteuerung',
      'मानचित्र नियंत्रण',
      'Controles del mapa'
    ],
    'community.map.aria': [
      'Administrative boundaries coordinate map',
      '行政区划边界坐标地图',
      '行政境界の座標地図',
      'Carte de coordonnées des limites administratives',
      '행정 경계 좌표 지도',
      'Mapa de coordenadas de limites administrativos',
      'Koordinatenkarte der Verwaltungsgrenzen',
      'प्रशासनिक सीमाओं का निर्देशांक मानचित्र',
      'Mapa de coordenadas de límites administrativos'
    ],
    'community.map.locator': [
      'Showing countries as a locator; {level} boundaries are not available.',
      '当前仅以国家轮廓定位；{level} 边界不可用。',
      '国をロケーターとして表示しています。{level} の境界は利用できません。',
      'Affichage des pays comme repères ; les limites {level} ne sont pas disponibles.',
      '국가를 위치 안내로 표시 중입니다. {level} 경계를 사용할 수 없습니다.',
      'Mostrando países como referência; os limites de {level} não estão disponíveis.',
      'Länder werden als Orientierung angezeigt; {level}-Grenzen sind nicht verfügbar.',
      'देशों को स्थान-सूचक के रूप में दिखाया जा रहा है; {level} सीमाएँ उपलब्ध नहीं हैं।',
      'Mostrando países como referencia; los límites de {level} no están disponibles.'
    ],
    'community.map.locatorStatic': [
      'Selected level {level} cannot be queried in static mode. Showing same-origin published ADM0 countries as a locator only ({year}).',
      '静态模式下无法查询所选层级 {level}。当前仅将同源已发布的 ADM0 国家作为定位底图显示（{year}）。',
      '静的モードでは選択したレベル {level} を検索できません。同じオリジンの公開 ADM0 国をロケーターとしてのみ表示しています（{year}）。',
      'Le niveau sélectionné {level} ne peut pas être interrogé en mode statique. Affichage uniquement des pays ADM0 publiés de même origine comme repères ({year}).',
      '정적 모드에서는 선택한 수준 {level}을(를) 조회할 수 없습니다. 동일 출처의 게시된 ADM0 국가를 위치 안내로만 표시합니다({year}).',
      'O nível selecionado {level} não pode ser consultado no modo estático. Exibindo apenas países ADM0 publicados de mesma origem como referência ({year}).',
      'Die ausgewählte Ebene {level} kann im statischen Modus nicht abgefragt werden. Es werden nur veröffentlichte ADM0-Länder derselben Herkunft als Orientierung angezeigt ({year}).',
      'स्थिर मोड में चयनित स्तर {level} की खोज नहीं की जा सकती। केवल समान-मूल के प्रकाशित ADM0 देशों को स्थान-सूचक के रूप में दिखाया जा रहा है ({year})।',
      'El nivel seleccionado {level} no se puede consultar en modo estático. Solo se muestran los países ADM0 publicados del mismo origen como referencia ({year}).'
    ],
    'community.map.selectedNote': [
      'Backdrop: published ADM0 locator. Outlined shape: this unit at version {version}.',
      '背景：已发布的 ADM0 定位底图。轮廓：此单元在版本 {version} 的形状。',
      '背景：公開済み ADM0 ロケーター。輪郭：バージョン {version} のこのユニット。',
      'Arrière-plan : repère ADM0 publié. Contour : cette unité à la version {version}.',
      '배경: 게시된 ADM0 위치 안내. 윤곽: 버전 {version}의 이 단위.',
      'Plano de fundo: referência ADM0 publicada. Contorno: esta unidade na versão {version}.',
      'Hintergrund: veröffentlichter ADM0-Locator. Umriss: diese Einheit in Version {version}.',
      'पृष्ठभूमि: प्रकाशित ADM0 स्थान-सूचक। रूपरेखा: संस्करण {version} में यह इकाई।',
      'Fondo: localizador ADM0 publicado. Contorno: esta unidad en la versión {version}.'
    ],
    'community.map.loading': [
      'Loading boundaries…',
      '正在加载边界…',
      '境界を読み込み中…',
      'Chargement des limites…',
      '경계 불러오는 중…',
      'Carregando limites…',
      'Grenzen werden geladen…',
      'सीमाएँ लोड हो रही हैं…',
      'Cargando límites…'
    ],
    'community.map.empty': [
      'No units for {level} · {year}.',
      '{level} · {year} 没有单元。',
      '{level} · {year} のユニットはありません。',
      'Aucune unité pour {level} · {year}.',
      '{level} · {year}에 단위가 없습니다.',
      'Nenhuma unidade para {level} · {year}.',
      'Keine Einheiten für {level} · {year}.',
      '{level} · {year} के लिए कोई इकाई नहीं।',
      'No hay unidades para {level} · {year}.'
    ],
    'community.map.error': [
      'Boundaries unavailable for {level} · {year}. Try another year or level, or Retry.',
      '{level} · {year} 的边界不可用。请尝试其他年份或层级，或重试。',
      '{level} · {year} の境界を利用できません。別の年やレベルを試すか、再試行してください。',
      'Limites indisponibles pour {level} · {year}. Essayez une autre année ou un autre niveau, ou réessayez.',
      '{level} · {year}의 경계를 사용할 수 없습니다. 다른 연도나 수준을 선택하거나 다시 시도하세요.',
      'Limites indisponíveis para {level} · {year}. Tente outro ano ou nível, ou tente novamente.',
      'Grenzen für {level} · {year} nicht verfügbar. Versuchen Sie ein anderes Jahr oder eine andere Ebene, oder wiederholen Sie.',
      '{level} · {year} की सीमाएँ उपलब्ध नहीं हैं। दूसरा वर्ष या स्तर आज़माएँ, या पुनः प्रयास करें।',
      'Límites no disponibles para {level} · {year}. Prueba otro año o nivel, o reintenta.'
    ],
    'community.map.coords': [
      'Lon {lon} · Lat {lat}',
      '经度 {lon} · 纬度 {lat}',
      '経度 {lon} · 緯度 {lat}',
      'Longitude {lon} · Latitude {lat}',
      '경도 {lon} · 위도 {lat}',
      'Longitude {lon} · Latitude {lat}',
      'Länge {lon} · Breite {lat}',
      'देशांतर {lon} · अक्षांश {lat}',
      'Longitud {lon} · Latitud {lat}'
    ],
    'community.map.zoomIn': [
      'Zoom in',
      '放大',
      '拡大',
      'Zoom avant',
      '확대',
      'Aproximar',
      'Vergrößern',
      'ज़ूम इन करें',
      'Acercar'
    ],
    'community.map.zoomOut': [
      'Zoom out',
      '缩小',
      '縮小',
      'Zoom arrière',
      '축소',
      'Afastar',
      'Verkleinern',
      'ज़ूम आउट करें',
      'Alejar'
    ],
    'community.map.fit': [
      'Fit view',
      '适应视图',
      'ビューに合わせる',
      'Ajuster la vue',
      '보기에 맞추기',
      'Ajustar visualização',
      'Ansicht anpassen',
      'दृश्य में फ़िट करें',
      'Ajustar vista'
    ],
    'community.map.basemap': [
      'Basemap', '底图', 'ベースマップ', 'Fond de carte', '배경 지도', 'Mapa base', 'Basiskarte', 'आधार मानचित्र', 'Mapa base'
    ],
    'community.feedback': [
      'Feedback', '反馈', 'フィードバック', 'Retour', '피드백', 'Comentários', 'Rückmeldung', 'फ़ीडबैक', 'Comentarios'
    ],
    'community.license.contribution': [
      'Original contributions are offered under CC BY 4.0. Submit only content you have the right to provide, and keep each source’s original licence.',
      '原创贡献按 CC BY 4.0 提供。请仅提交您有权提供的内容，并保留各来源的原始许可。',
      '独自の貢献は CC BY 4.0 で提供されます。提供する権利のある内容のみを提出し、各出典の元のライセンスを保持してください。',
      'Les contributions originales sont proposées sous CC BY 4.0. Ne soumettez que du contenu que vous avez le droit de fournir et conservez la licence d’origine de chaque source.',
      '독자적 기여는 CC BY 4.0으로 제공됩니다. 제공할 권리가 있는 내용만 제출하고 각 출처의 원래 라이선스를 유지하세요.',
      'As contribuições originais são oferecidas sob CC BY 4.0. Envie apenas conteúdo que você tem o direito de fornecer e mantenha a licença original de cada fonte.',
      'Eigene Beiträge werden unter CC BY 4.0 bereitgestellt. Reichen Sie nur Inhalte ein, die Sie bereitstellen dürfen, und behalten Sie die ursprüngliche Lizenz jeder Quelle bei.',
      'मूल योगदान CC BY 4.0 के अंतर्गत प्रस्तुत किए जाते हैं। केवल वही सामग्री भेजें जिसे प्रदान करने का आपको अधिकार है, और प्रत्येक स्रोत का मूल लाइसेंस बनाए रखें।',
      'Las contribuciones originales se ofrecen bajo CC BY 4.0. Envía solo contenido que tengas derecho a proporcionar y conserva la licencia original de cada fuente.'
    ],
    'community.legend.selected': [
      'Selected',
      '已选中',
      '選択中',
      'Sélectionné',
      '선택됨',
      'Selecionado',
      'Ausgewählt',
      'चयनित',
      'Seleccionado'
    ],
    'community.legend.draft': [
      'Unsaved draft',
      '未保存草稿',
      '未保存の下書き',
      'Brouillon non enregistré',
      '저장하지 않은 초안',
      'Rascunho não salvo',
      'Ungespeicherter Entwurf',
      'असहेजा ड्राफ़्ट',
      'Borrador sin guardar'
    ],
    'community.legend.readonly': [
      'Read-only (CHN/TWN)',
      '只读（CHN/TWN）',
      '読み取り専用（CHN/TWN）',
      'Lecture seule (CHN/TWN)',
      '읽기 전용(CHN/TWN)',
      'Somente leitura (CHN/TWN)',
      'Schreibgeschützt (CHN/TWN)',
      'केवल-पढ़ने योग्य (CHN/TWN)',
      'Solo lectura (CHN/TWN)'
    ],
    'community.hover.readonly': [
      'read-only',
      '只读',
      '読み取り専用',
      'lecture seule',
      '읽기 전용',
      'somente leitura',
      'schreibgeschützt',
      'केवल-पढ़ने योग्य',
      'solo lectura'
    ],

    /* ---------- 绘制与面板 / draw & panel ---------- */
    'community.draw.hint': [
      'Click the map to add vertices',
      '点击地图添加顶点',
      '地図をクリックして頂点を追加',
      'Cliquez sur la carte pour ajouter des sommets',
      '지도를 클릭하여 꼭짓점 추가',
      'Clique no mapa para adicionar vértices',
      'Auf die Karte klicken, um Eckpunkte hinzuzufügen',
      'शीर्ष जोड़ने के लिए मानचित्र पर क्लिक करें',
      'Haz clic en el mapa para añadir vértices'
    ],
    'community.draw.undo': [
      'Undo',
      '撤销',
      '元に戻す',
      'Annuler',
      '실행 취소',
      'Desfazer',
      'Rückgängig',
      'पूर्ववत करें',
      'Deshacer'
    ],
    'community.draw.finish': [
      'Finish',
      '完成',
      '完了',
      'Terminer',
      '완료',
      'Concluir',
      'Fertig stellen',
      'पूरा करें',
      'Finalizar'
    ],
    'community.draw.cancel': [
      'Cancel',
      '取消',
      'キャンセル',
      'Annuler',
      '취소',
      'Cancelar',
      'Abbrechen',
      'रद्द करें',
      'Cancelar'
    ],
    'community.panel.show': [
      'Edit panel',
      '编辑面板',
      '編集パネル',
      'Panneau d’édition',
      '편집 패널',
      'Painel de edição',
      'Bearbeitungsbereich',
      'संपादन पैनल',
      'Panel de edición'
    ],
    'community.panel.hide': [
      'Hide editor',
      '隐藏编辑器',
      'エディターを隠す',
      'Masquer l’éditeur',
      '편집기 숨기기',
      'Ocultar editor',
      'Editor ausblenden',
      'संपादक छिपाएँ',
      'Ocultar editor'
    ],
    'community.panel.title': [
      'Editor',
      '编辑器',
      'エディター',
      'Éditeur',
      '편집기',
      'Editor',
      'Editor',
      'संपादक',
      'Editor'
    ],
    'community.panel.selectTitle': [
      'Select a unit',
      '选择一个单元',
      'ユニットを選択',
      'Sélectionner une unité',
      '단위 선택',
      'Selecione uma unidade',
      'Einheit auswählen',
      'इकाई चुनें',
      'Seleccione una unidad'
    ],
    'community.panel.selectHint': [
      'Click a unit on the map or search to inspect and edit it.',
      '点击地图上的单元或通过搜索找到并编辑它。',
      '地図上でユニットをクリックするか検索して、内容を確認・編集します。',
      'Cliquez sur une unité de la carte ou recherchez-la pour la consulter et la modifier.',
      '지도에서 단위를 클릭하거나 검색하여 확인하고 편집하세요.',
      'Clique em uma unidade no mapa ou pesquise para inspecionar e editar.',
      'Klicken Sie auf eine Einheit auf der Karte oder suchen Sie, um sie zu prüfen und zu bearbeiten.',
      'किसी इकाई पर क्लिक करें या खोजकर उसे देखें और संपादित करें।',
      'Haz clic en una unidad del mapa o búscala para inspeccionarla y editarla.'
    ],
    'community.panel.new': [
      'New polygon',
      '新建多边形',
      '新しいポリゴン',
      'Nouveau polygone',
      '새 다각형',
      'Novo polígono',
      'Neues Polygon',
      'नया बहुभुज',
      'Nuevo polígono'
    ],
    'community.panel.cancel': [
      'Cancel',
      '取消',
      'キャンセル',
      'Annuler',
      '취소',
      'Cancelar',
      'Abbrechen',
      'रद्द करें',
      'Cancelar'
    ],
    /* ---------- 登录与会话 / auth & session ---------- */
    'community.auth.signIn': [
      'Sign in',
      '登录',
      'サインイン',
      'Se connecter',
      '로그인',
      'Entrar',
      'Anmelden',
      'साइन इन करें',
      'Iniciar sesión'
    ],
    'community.auth.signOut': [
      'Sign out',
      '退出登录',
      'サインアウト',
      'Se déconnecter',
      '로그아웃',
      'Sair',
      'Abmelden',
      'साइन आउट करें',
      'Cerrar sesión'
    ],
    'community.auth.register': [
      'Create account',
      '注册账户',
      'アカウントを作成',
      'Créer un compte',
      '계정 만들기',
      'Criar conta',
      'Konto erstellen',
      'खाता बनाएँ',
      'Crear cuenta'
    ],
    'community.auth.signedInAs': [
      'Signed in as {username}',
      '已登录为 {username}',
      '{username} としてサインイン中',
      'Connecté en tant que {username}',
      '{username}(으)로 로그인됨',
      'Conectado como {username}',
      'Angemeldet als {username}',
      '{username} के रूप में साइन इन',
      'Sesión iniciada como {username}'
    ],
    'community.auth.switchToRegister': [
      'New here? Create an account',
      '新用户？注册账户',
      '初めてですか？アカウントを作成',
      'Nouveau ici ? Créez un compte',
      '처음이신가요? 계정 만들기',
      'Novo por aqui? Crie uma conta',
      'Neu hier? Konto erstellen',
      'नए हैं? खाता बनाएँ',
      '¿Eres nuevo? Crea una cuenta'
    ],
    'community.auth.switchToLogin': [
      'Already registered? Sign in',
      '已注册？登录',
      '登録済みですか？サインイン',
      'Déjà inscrit ? Connectez-vous',
      '이미 가입하셨나요? 로그인',
      'Já tem conta? Entre',
      'Bereits registriert? Anmelden',
      'पहले से पंजीकृत? साइन इन करें',
      '¿Ya tienes cuenta? Inicia sesión'
    ],
    'community.auth.username': [
      'Username',
      '用户名',
      'ユーザー名',
      'Nom d’utilisateur',
      '사용자 이름',
      'Nome de usuário',
      'Benutzername',
      'उपयोगकर्ता नाम',
      'Nombre de usuario'
    ],
    'community.auth.password': [
      'Password',
      '密码',
      'パスワード',
      'Mot de passe',
      '비밀번호',
      'Senha',
      'Passwort',
      'पासवर्ड',
      'Contraseña'
    ],
    'community.auth.hint': [
      'Sign in with your email, or with your existing username, and your password. New accounts use email and password.',
      '使用邮箱或已有用户名和密码登录。新账户使用邮箱和密码。',
      'メールアドレス、または既存のユーザー名とパスワードでサインインします。新規アカウントはメールとパスワードを使用します。',
      'Connectez-vous avec votre e-mail, ou votre nom d’utilisateur existant, et votre mot de passe. Les nouveaux comptes utilisent l’e-mail et le mot de passe.',
      '이메일 또는 기존 사용자 이름과 비밀번호로 로그인하세요. 새 계정은 이메일과 비밀번호를 사용합니다.',
      'Entre com seu e-mail, ou seu nome de usuário existente, e sua senha. Novas contas usam e-mail e senha.',
      'Melden Sie sich mit Ihrer E-Mail oder Ihrem bestehenden Benutzernamen und Ihrem Passwort an. Neue Konten verwenden E-Mail und Passwort.',
      'अपने ईमेल या मौजूदा उपयोगकर्ता नाम और पासवर्ड से साइन इन करें। नए खाते ईमेल और पासवर्ड का उपयोग करते हैं।',
      'Inicia sesión con tu correo, o con tu usuario existente, y tu contraseña. Las cuentas nuevas usan correo y contraseña.'
    ],
    'community.auth.close': [
      'Close',
      '关闭',
      '閉じる',
      'Fermer',
      '닫기',
      'Fechar',
      'Schließen',
      'बंद करें',
      'Cerrar'
    ],
    'community.auth.loginRequired': [
      'Sign in to edit attributes or geometry.',
      '登录后才能编辑属性或几何。',
      '属性やジオメトリを編集するにはサインインしてください。',
      'Connectez-vous pour modifier les attributs ou la géométrie.',
      '속성 또는 지오메트리를 편집하려면 로그인하세요.',
      'Entre para editar atributos ou geometria.',
      'Melden Sie sich an, um Attribute oder Geometrie zu bearbeiten.',
      'विशेषताएँ या ज्यामिति संपादित करने के लिए साइन इन करें।',
      'Inicia sesión para editar atributos o geometría.'
    ],
    'community.auth.sessionExpired': [
      'Your session expired. Sign in again — your draft is kept.',
      '会话已过期，请重新登录——草稿会保留。',
      'セッションの有効期限が切れました。再度サインインしてください — 下書きは保持されます。',
      'Votre session a expiré. Reconnectez-vous — votre brouillon est conservé.',
      '세션이 만료되었습니다. 다시 로그인하세요 — 초안은 유지됩니다.',
      'Sua sessão expirou. Entre novamente — seu rascunho foi mantido.',
      'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an — Ihr Entwurf bleibt erhalten.',
      'आपका सत्र समाप्त हो गया। फिर से साइन इन करें — आपका ड्राफ़्ट सुरक्षित है।',
      'Tu sesión ha caducado. Inicia sesión de nuevo: tu borrador se conserva.'
    ],
    'community.auth.error': [
      'Sign-in failed. Please try again.',
      '登录失败，请重试。',
      'サインインに失敗しました。もう一度お試しください。',
      'Échec de la connexion. Veuillez réessayer.',
      '로그인에 실패했습니다. 다시 시도하세요.',
      'Falha ao entrar. Tente novamente.',
      'Anmeldung fehlgeschlagen. Bitte erneut versuchen.',
      'साइन इन विफल। कृपया फिर प्रयास करें।',
      'No se pudo iniciar sesión. Inténtalo de nuevo.'
    ],
    'community.auth.busy': [
      'Please wait…',
      '请稍候…',
      'お待ちください…',
      'Veuillez patienter…',
      '잠시 기다려 주세요…',
      'Aguarde…',
      'Bitte warten…',
      'कृपया प्रतीक्षा करें…',
      'Espera un momento…'
    ],
    'community.auth.signedOut': [
      'Signed out.',
      '已退出登录。',
      'サインアウトしました。',
      'Déconnecté.',
      '로그아웃되었습니다.',
      'Desconectado.',
      'Abgemeldet.',
      'साइन आउट हो गया।',
      'Sesión cerrada.'
    ],
    'community.auth.identifier': [
      'Email or username',
      '邮箱或用户名',
      'メールまたはユーザー名',
      'E-mail ou nom d’utilisateur',
      '이메일 또는 사용자 이름',
      'E-mail ou nome de usuário',
      'E-Mail oder Benutzername',
      'ईमेल या उपयोगकर्ता नाम',
      'Correo o nombre de usuario'
    ],
    'community.auth.email': [
      'Email',
      '邮箱',
      'メール',
      'E-mail',
      '이메일',
      'E-mail',
      'E-Mail',
      'ईमेल',
      'Correo'
    ],
    'community.auth.nickname': [
      'Display name (optional)',
      '显示名称（可选）',
      '表示名（任意）',
      'Nom affiché (facultatif)',
      '표시 이름(선택)',
      'Nome de exibição (opcional)',
      'Anzeigename (optional)',
      'प्रदर्शित नाम (वैकल्पिक)',
      'Nombre visible (opcional)'
    ],
    'community.auth.hintRegister': [
      'Email and password (8–128 characters). Creating an account signs you in immediately.',
      '邮箱和密码（8–128 个字符）。注册后将立即登录。',
      'メールとパスワード（8～128 文字）。アカウント作成後はすぐにサインインされます。',
      'E-mail et mot de passe (8–128 caractères). La création du compte vous connecte immédiatement.',
      '이메일과 비밀번호(8–128자). 계정을 만들면 즉시 로그인됩니다.',
      'E-mail e senha (8–128 caracteres). Criar uma conta já faz login imediatamente.',
      'E-Mail und Passwort (8–128 Zeichen). Nach der Registrierung sind Sie sofort angemeldet.',
      'ईमेल और पासवर्ड (8–128 वर्ण)। खाता बनाते ही आप तुरंत साइन इन हो जाते हैं।',
      'Correo y contraseña (8–128 caracteres). Al crear la cuenta se inicia sesión de inmediato.'
    ],
    'community.auth.nicknameHint': [
      'Optional. 3–32 letters, digits, _ . - · If blank, the server assigns a name.',
      '可选。3–32 个字母、数字、_ . - · 留空则由服务器分配名称。',
      '任意。英字・数字・_ . - 3～32 文字 · 空欄の場合はサーバーが名前を割り当てます。',
      'Facultatif. 3–32 lettres, chiffres, _ . - · Si vide, le serveur attribue un nom.',
      '선택 사항. 영문자·숫자·_ . - 3–32자 · 비워 두면 서버가 이름을 지정합니다.',
      'Opcional. 3–32 letras, dígitos, _ . - · Se vazio, o servidor atribui um nome.',
      'Optional. 3–32 Buchstaben, Ziffern, _ . - · Leer lassen, dann vergibt der Server einen Namen.',
      'वैकल्पिक। 3–32 अक्षर, अंक, _ . - · खाली छोड़ने पर सर्वर नाम देगा।',
      'Opcional. 3–32 letras, dígitos, _ . - · Si se deja vacío, el servidor asigna un nombre.'
    ],
    'community.auth.errorInvalidEmail': [
      'Enter a valid email address (name@example.org).',
      '请输入有效的邮箱地址（如 name@example.org）。',
      '有効なメールアドレスを入力してください（例: name@example.org）。',
      'Saisissez une adresse e-mail valide (name@example.org).',
      '올바른 이메일 주소를 입력하세요(예: name@example.org).',
      'Informe um endereço de e-mail válido (name@example.org).',
      'Geben Sie eine gültige E-Mail-Adresse ein (name@example.org).',
      'मान्य ईमेल पता दर्ज करें (name@example.org)।',
      'Introduce una dirección de correo válida (name@example.org).'
    ],
    'community.auth.errorInvalidUsername': [
      'Username: 3–32 letters, digits, _ . - (must start with a letter or digit).',
      '用户名：3–32 个字母、数字、_ . -（须以字母或数字开头）。',
      'ユーザー名：3～32 文字の英字・数字・_ . -（英字または数字で始まる必要があります）。',
      'Nom d’utilisateur : 3–32 lettres, chiffres, _ . - (doit commencer par une lettre ou un chiffre).',
      '사용자 이름: 영문자·숫자·_ . - 3–32자(영문자 또는 숫자로 시작해야 함).',
      'Nome de usuário: 3–32 letras, dígitos, _ . - (deve começar com letra ou dígito).',
      'Benutzername: 3–32 Buchstaben, Ziffern, _ . - (muss mit Buchstabe oder Ziffer beginnen).',
      'उपयोगकर्ता नाम: 3–32 अक्षर, अंक, _ . - (अक्षर या अंक से शुरू होना चाहिए)।',
      'Usuario: 3–32 letras, dígitos, _ . - (debe empezar con letra o dígito).'
    ],
    'community.auth.errorInvalidPassword': [
      'Password must be 8–128 characters and not easy to guess.',
      '密码须为 8–128 个字符，且不能过于简单。',
      'パスワードは 8～128 文字で、推測されにくいものにしてください。',
      'Le mot de passe doit comporter 8–128 caractères et ne pas être facile à deviner.',
      '비밀번호는 8–128자여야 하며 추측하기 쉬우면 안 됩니다.',
      'A senha deve ter 8–128 caracteres e não ser fácil de adivinhar.',
      'Das Passwort muss 8–128 Zeichen lang und nicht leicht zu erraten sein.',
      'पासवर्ड 8–128 वर्णों का होना चाहिए और आसानी से अनुमानित नहीं होना चाहिए।',
      'La contraseña debe tener 8–128 caracteres y no ser fácil de adivinar.'
    ],
    'community.auth.errorIdentifierRequired': [
      'Enter your email or username.',
      '请输入邮箱或用户名。',
      'メールアドレスまたはユーザー名を入力してください。',
      'Saisissez votre e-mail ou nom d’utilisateur.',
      '이메일 또는 사용자 이름을 입력하세요.',
      'Informe seu e-mail ou nome de usuário.',
      'Geben Sie Ihre E-Mail oder Ihren Benutzernamen ein.',
      'अपना ईमेल या उपयोगकर्ता नाम दर्ज करें।',
      'Introduce tu correo o usuario.'
    ],
    'community.auth.errorPasswordRequired': [
      'Enter your password.',
      '请输入密码。',
      'パスワードを入力してください。',
      'Saisissez votre mot de passe.',
      '비밀번호를 입력하세요.',
      'Informe sua senha.',
      'Geben Sie Ihr Passwort ein.',
      'अपना पासवर्ड दर्ज करें।',
      'Introduce tu contraseña.'
    ],
    'community.auth.errorInvalidCredentials': [
      'Incorrect email/username or password.',
      '邮箱/用户名或密码不正确。',
      'メールアドレス/ユーザー名またはパスワードが正しくありません。',
      'E-mail/nom d’utilisateur ou mot de passe incorrect.',
      '이메일/사용자 이름 또는 비밀번호가 올바르지 않습니다.',
      'E-mail/nome de usuário ou senha incorretos.',
      'E-Mail/Benutzername oder Passwort ist falsch.',
      'ईमेल/उपयोगकर्ता नाम या पासवर्ड गलत है।',
      'Correo/usuario o contraseña incorrectos.'
    ],
    'community.auth.errorEmailTaken': [
      'That email is already registered. Sign in instead.',
      '该邮箱已注册，请直接登录。',
      'このメールアドレスは既に登録されています。サインインしてください。',
      'Cet e-mail est déjà enregistré. Connectez-vous plutôt.',
      '이미 등록된 이메일입니다. 대신 로그인하세요.',
      'Esse e-mail já está registrado. Entre em vez disso.',
      'Diese E-Mail ist bereits registriert. Melden Sie sich stattdessen an.',
      'यह ईमेल पहले से पंजीकृत है। इसके बजाय साइन इन करें।',
      'Ese correo ya está registrado. Inicia sesión en su lugar.'
    ],
    'community.auth.errorUsernameTaken': [
      'That display name is already taken. Choose another.',
      '该显示名称已被占用，请换一个。',
      'この表示名は既に使われています。別の名前にしてください。',
      'Ce nom affiché est déjà pris. Choisissez-en un autre.',
      '이미 사용 중인 표시 이름입니다. 다른 이름을 선택하세요.',
      'Esse nome de exibição já está em uso. Escolha outro.',
      'Dieser Anzeigename ist bereits vergeben. Wählen Sie einen anderen.',
      'यह प्रदर्शित नाम पहले से लिया गया है। दूसरा चुनें।',
      'Ese nombre visible ya está en uso. Elige otro.'
    ],
    'community.auth.errorRequest': [
      'Check the form and try again.',
      '请检查填写内容后重试。',
      '入力内容を確認して再度お試しください。',
      'Vérifiez le formulaire et réessayez.',
      '입력 내용을 확인한 후 다시 시도하세요.',
      'Verifique o formulário e tente novamente.',
      'Prüfen Sie das Formular und versuchen Sie es erneut.',
      'फ़ॉर्म जाँचें और फिर प्रयास करें।',
      'Revisa el formulario e inténtalo de nuevo.'
    ],
    'community.auth.errorRateLimited': [
      'Too many attempts. Wait a moment and try again.',
      '尝试次数过多，请稍后再试。',
      '試行回数が多すぎます。少し待ってから再度お試しください。',
      'Trop de tentatives. Patientez un instant puis réessayez.',
      '시도 횟수가 너무 많습니다. 잠시 후 다시 시도하세요.',
      'Muitas tentativas. Aguarde um momento e tente novamente.',
      'Zu viele Versuche. Warten Sie einen Moment und versuchen Sie es erneut.',
      'बहुत अधिक प्रयास। थोड़ी देर प्रतीक्षा करें और फिर प्रयास करें।',
      'Demasiados intentos. Espera un momento e inténtalo de nuevo.'
    ],
    'community.auth.errorUnavailable': [
      'Sign-in service is unavailable right now. Try again later.',
      '登录服务暂时不可用，请稍后再试。',
      'サインインサービスは現在利用できません。後でもう一度お試しください。',
      'Le service de connexion est indisponible pour le moment. Réessayez plus tard.',
      '지금은 로그인 서비스를 사용할 수 없습니다. 나중에 다시 시도하세요.',
      'O serviço de login está indisponível no momento. Tente novamente mais tarde.',
      'Der Anmeldedienst ist derzeit nicht verfügbar. Versuchen Sie es später erneut.',
      'साइन-इन सेवा अभी उपलब्ध नहीं है। बाद में प्रयास करें।',
      'El servicio de inicio de sesión no está disponible ahora. Inténtalo más tarde.'
    ],
    'community.auth.errorGeneric': [
      'Sign-in failed. Please try again.',
      '登录失败，请重试。',
      'サインインに失敗しました。もう一度お試しください。',
      'Échec de la connexion. Veuillez réessayer.',
      '로그인에 실패했습니다. 다시 시도하세요.',
      'Falha ao entrar. Tente novamente.',
      'Anmeldung fehlgeschlagen. Bitte erneut versuchen.',
      'साइन इन विफल। कृपया फिर प्रयास करें।',
      'No se pudo iniciar sesión. Inténtalo de nuevo.'
    ],

    /* ---------- 账号页 / account page ---------- */
    'account.meta.title': [
      'Sign in · GTAmap',
      '登录 · GTAmap',
      'サインイン · GTAmap',
      'Connexion · GTAmap',
      '로그인 · GTAmap',
      'Entrar · GTAmap',
      'Anmelden · GTAmap',
      'साइन इन · GTAmap',
      'Iniciar sesión · GTAmap'
    ],
    'account.title': [
      'Account',
      '账户',
      'アカウント',
      'Compte',
      '계정',
      'Conta',
      'Konto',
      'खाता',
      'Cuenta'
    ],
    'account.lede': [
      'Sign in to edit the shared map, or create an account with your email.',
      '登录后即可编辑共享地图，或使用邮箱创建账户。',
      '共有地図を編集するにはサインインするか、メールアドレスでアカウントを作成してください。',
      'Connectez-vous pour modifier la carte partagée, ou créez un compte avec votre e-mail.',
      '공유 지도를 편집하려면 로그인하거나 이메일로 계정을 만드세요.',
      'Entre para editar o mapa compartilhado ou crie uma conta com seu e-mail.',
      'Melden Sie sich an, um die gemeinsame Karte zu bearbeiten, oder erstellen Sie ein Konto mit Ihrer E-Mail.',
      'साझा मानचित्र संपादित करने के लिए साइन इन करें, या अपने ईमेल से खाता बनाएँ।',
      'Inicia sesión para editar el mapa compartido o crea una cuenta con tu correo.'
    ],
    'account.back': [
      'Back',
      '返回',
      '戻る',
      'Retour',
      '뒤로',
      'Voltar',
      'Zurück',
      'वापस',
      'Volver'
    ],
    'account.checking': [
      'Checking sign-in status…',
      '正在检查登录状态…',
      'サインイン状態を確認中…',
      'Vérification de l’état de connexion…',
      '로그인 상태 확인 중…',
      'Verificando o status de login…',
      'Anmeldestatus wird geprüft…',
      'साइन-इन स्थिति जाँची जा रही है…',
      'Comprobando el estado de sesión…'
    ],
    'account.continue': [
      'Continue',
      '继续',
      '続行',
      'Continuer',
      '계속',
      'Continuar',
      'Weiter',
      'जारी रखें',
      'Continuar'
    ],
    'account.signedInTitle': [
      'You are signed in',
      '你已登录',
      'サインイン中です',
      'Vous êtes connecté',
      '로그인되어 있습니다',
      'Você está conectado',
      'Sie sind angemeldet',
      'आप साइन इन हैं',
      'Has iniciado sesión'
    ],
    'account.github.or': [
      'or',
      '或',
      'または',
      'ou',
      '또는',
      'ou',
      'oder',
      'या',
      'o'
    ],
    'account.github.button': [
      'Continue with GitHub',
      '使用 GitHub 继续',
      'GitHub で続行',
      'Continuer avec GitHub',
      'GitHub로 계속',
      'Continuar com GitHub',
      'Mit GitHub fortfahren',
      'GitHub के साथ जारी रखें',
      'Continuar con GitHub'
    ],
    'account.github.errorDenied': [
      'GitHub sign-in was cancelled.',
      '已取消 GitHub 登录。',
      'GitHub サインインがキャンセルされました。',
      'La connexion GitHub a été annulée.',
      'GitHub 로그인이 취소되었습니다.',
      'O login com GitHub foi cancelado.',
      'Die GitHub-Anmeldung wurde abgebrochen.',
      'GitHub साइन-इन रद्द किया गया।',
      'El inicio de sesión con GitHub se canceló.'
    ],
    'account.github.errorState': [
      'GitHub sign-in expired. Please try again.',
      'GitHub 登录已过期，请重试。',
      'GitHub サインインの有効期限が切れました。もう一度お試しください。',
      'La connexion GitHub a expiré. Veuillez réessayer.',
      'GitHub 로그인 시간이 만료되었습니다. 다시 시도하세요.',
      'O login com GitHub expirou. Tente novamente.',
      'Die GitHub-Anmeldung ist abgelaufen. Bitte erneut versuchen.',
      'GitHub साइन-इन समय समाप्त हो गया। फिर प्रयास करें।',
      'El inicio de sesión con GitHub caducó. Inténtalo de nuevo.'
    ],
    'account.github.errorProvider': [
      'GitHub sign-in failed. Please try again or use email.',
      'GitHub 登录失败，请重试或使用邮箱。',
      'GitHub サインインに失敗しました。再試行するか、メールをご利用ください。',
      'La connexion GitHub a échoué. Réessayez ou utilisez l’e-mail.',
      'GitHub 로그인에 실패했습니다. 다시 시도하거나 이메일을 사용하세요.',
      'O login com GitHub falhou. Tente novamente ou use e-mail.',
      'Die GitHub-Anmeldung ist fehlgeschlagen. Erneut versuchen oder E-Mail verwenden.',
      'GitHub साइन-इन विफल। फिर प्रयास करें या ईमेल का उपयोग करें।',
      'El inicio de sesión con GitHub falló. Inténtalo de nuevo o usa el correo.'
    ],
    'account.github.errorStorage': [
      'GitHub sign-in is unavailable right now. Use email instead.',
      'GitHub 登录暂时不可用，请改用邮箱。',
      'GitHub サインインは現在利用できません。メールをご利用ください。',
      'La connexion GitHub est indisponible pour le moment. Utilisez l’e-mail.',
      '지금은 GitHub 로그인을 사용할 수 없습니다. 이메일을 사용하세요.',
      'O login com GitHub está indisponível no momento. Use e-mail.',
      'Die GitHub-Anmeldung ist derzeit nicht verfügbar. Verwenden Sie E-Mail.',
      'GitHub साइन-इन अभी उपलब्ध नहीं है। ईमेल का उपयोग करें।',
      'El inicio de sesión con GitHub no está disponible ahora. Usa el correo.'
    ],

    /* ---------- 单元状态与质量 / unit state & quality ---------- */
    'community.unit.version': [
      'Version {version}',
      '版本 {version}',
      'バージョン {version}',
      'Version {version}',
      '버전 {version}',
      'Versão {version}',
      'Version {version}',
      'संस्करण {version}',
      'Versión {version}'
    ],
    'community.unit.frozen': [
      'Editing is currently frozen; this unit is read-only.',
      '当前处于冻结状态，此单元为只读。',
      '現在編集は凍結されており、このユニットは読み取り専用です。',
      'L’édition est actuellement gelée ; cette unité est en lecture seule.',
      '현재 편집이 동결되어 이 단위는 읽기 전용입니다.',
      'A edição está congelada no momento; esta unidade é somente leitura.',
      'Die Bearbeitung ist derzeit eingefroren; diese Einheit ist schreibgeschützt.',
      'संपादन अभी फ़्रीज़ है; यह इकाई केवल-पढ़ने योग्य है।',
      'La edición está congelada actualmente; esta unidad es de solo lectura.'
    ],
    'community.quality.preview': [
      'Preview geometry',
      '预览几何',
      'プレビュージオメトリ',
      'Géométrie d’aperçu',
      '미리 보기 지오메트리',
      'Geometria de visualização',
      'Vorschaugeometrie',
      'पूर्वावलोकन ज्यामिति',
      'Geometría de vista previa'
    ],
    'community.quality.full': [
      'Full geometry',
      '完整几何',
      '完全なジオメトリ',
      'Géométrie complète',
      '전체 지오메트리',
      'Geometria completa',
      'Vollständige Geometrie',
      'पूर्ण ज्यामिति',
      'Geometría completa'
    ],
    'community.quality.community': [
      'Community geometry',
      '社区几何',
      'コミュニティジオメトリ',
      'Géométrie communautaire',
      '커뮤니티 지오메트리',
      'Geometria da comunidade',
      'Community-Geometrie',
      'कम्युनिटी ज्यामिति',
      'Geometría comunitaria'
    ],
    'community.quality.unknown': [
      'Geometry quality unknown',
      '几何质量未知',
      'ジオメトリ品質は不明',
      'Qualité de la géométrie inconnue',
      '지오메트리 품질 알 수 없음',
      'Qualidade da geometria desconhecida',
      'Geometriequalität unbekannt',
      'ज्यामिति गुणवत्ता अज्ञात',
      'Calidad de la geometría desconocida'
    ],
    'community.unit.editable': [
      'Editable',
      '可编辑',
      '編集可能',
      'Modifiable',
      '편집 가능',
      'Editável',
      'Bearbeitbar',
      'संपादन योग्य',
      'Editable'
    ],
    'community.unit.readonly': [
      'Read-only',
      '只读',
      '読み取り専用',
      'Lecture seule',
      '읽기 전용',
      'Somente leitura',
      'Schreibgeschützt',
      'केवल-पढ़ने योग्य',
      'Solo lectura'
    ],
    'community.unit.readonlyNote': [
      'CHN/TWN units are maintained by the baseline and cannot be edited here.',
      'CHN/TWN 单元由基线数据维护，无法在此编辑。',
      'CHN/TWN ユニットはベースラインで管理されており、ここでは編集できません。',
      'Les unités CHN/TWN sont gérées par la base de référence et ne peuvent pas être modifiées ici.',
      'CHN/TWN 단위는 기준 데이터로 관리되며 여기서 편집할 수 없습니다.',
      'As unidades CHN/TWN são mantidas pela linha de base e não podem ser editadas aqui.',
      'CHN/TWN-Einheiten werden durch die Basislinie gepflegt und können hier nicht bearbeitet werden.',
      'CHN/TWN इकाइयाँ आधार रेखा द्वारा बनाए रखी जाती हैं और यहाँ संपादित नहीं की जा सकतीं।',
      'Las unidades CHN/TWN las mantiene la línea base y no se pueden editar aquí.'
    ],
    'community.unit.readonlyOther': [
      'This unit is read-only.',
      '此单元为只读。',
      'このユニットは読み取り専用です。',
      'Cette unité est en lecture seule.',
      '이 단위는 읽기 전용입니다.',
      'Esta unidade é somente leitura.',
      'Diese Einheit ist schreibgeschützt.',
      'यह इकाई केवल-पढ़ने योग्य है।',
      'Esta unidad es de solo lectura.'
    ],
    'community.version.viewingOld': [
      'Viewing version {version} — read-only.',
      '正在查看版本 {version}——只读。',
      'バージョン {version} を表示中 — 読み取り専用。',
      'Consultation de la version {version} — lecture seule.',
      '버전 {version} 보는 중 — 읽기 전용.',
      'Visualizando a versão {version} — somente leitura.',
      'Version {version} wird angezeigt — schreibgeschützt.',
      'संस्करण {version} देखा जा रहा है — केवल पढ़ने योग्य।',
      'Viendo la versión {version}: solo lectura.'
    ],
    'community.version.backToCurrent': [
      'Back to current version',
      '返回当前版本',
      '現在のバージョンに戻る',
      'Revenir à la version actuelle',
      '현재 버전으로 돌아가기',
      'Voltar à versão atual',
      'Zurück zur aktuellen Version',
      'वर्तमान संस्करण पर वापस जाएँ',
      'Volver a la versión actual'
    ],
    'community.attr.name': [
      'Name',
      '名称',
      '名前',
      'Nom',
      '이름',
      'Nome',
      'Name',
      'नाम',
      'Nombre'
    ],
    'community.attr.iso3': [
      'ISO3',
      'ISO3',
      'ISO3',
      'ISO3',
      'ISO3',
      'ISO3',
      'ISO3',
      'ISO3',
      'ISO3'
    ],
    'community.attr.nameRequired': [
      'Name is required.',
      '名称为必填项。',
      '名前は必須です。',
      'Le nom est obligatoire.',
      '이름은 필수입니다.',
      'O nome é obrigatório.',
      'Name ist erforderlich.',
      'नाम आवश्यक है।',
      'El nombre es obligatorio.'
    ],
    'community.attr.iso3Invalid': [
      'ISO3 must be 3 letters (A–Z).',
      'ISO3 必须为 3 个字母（A–Z）。',
      'ISO3 は 3 文字の英字（A–Z）で入力してください。',
      'ISO3 doit comporter 3 lettres (A–Z).',
      'ISO3는 영문자 3자(A–Z)여야 합니다.',
      'ISO3 deve ter 3 letras (A–Z).',
      'ISO3 muss aus 3 Buchstaben (A–Z) bestehen.',
      'ISO3 में 3 अक्षर (A–Z) होने चाहिए।',
      'ISO3 debe tener 3 letras (A–Z).'
    ],

    /* ---------- 几何 / geometry ---------- */
    'community.geom.title': [
      'Geometry',
      '几何',
      'ジオメトリ',
      'Géométrie',
      '지오메트리',
      'Geometria',
      'Geometrie',
      'ज्यामिति',
      'Geometría'
    ],
    'community.geom.rawShort': [
      'Original vector', '原矢量', '元のベクター', 'Vecteur d’origine', '원본 벡터', 'Vetor original', 'Originalvektor', 'मूल वेक्टर', 'Vector original'
    ],
    'community.geom.rawLoad': [
      'Load original vector (read-only)', '加载原矢量（只读）', '元のベクターを読み込む（読み取り専用）', 'Charger le vecteur d’origine (lecture seule)', '원본 벡터 불러오기(읽기 전용)', 'Carregar vetor original (somente leitura)', 'Originalvektor laden (schreibgeschützt)', 'मूल वेक्टर लोड करें (केवल पढ़ने के लिए)', 'Cargar vector original (solo lectura)'
    ],
    'community.geom.rawHide': [
      'Hide original vector', '隐藏原矢量', '元のベクターを隠す', 'Masquer le vecteur d’origine', '원본 벡터 숨기기', 'Ocultar vetor original', 'Originalvektor ausblenden', 'मूल वेक्टर छिपाएँ', 'Ocultar vector original'
    ],
    'community.geom.rawLoading': [
      'Loading original vector…', '正在加载原矢量…', '元のベクターを読み込み中…', 'Chargement du vecteur d’origine…', '원본 벡터 불러오는 중…', 'Carregando vetor original…', 'Originalvektor wird geladen…', 'मूल वेक्टर लोड हो रहा है…', 'Cargando vector original…'
    ],
    'community.geom.rawUnavailable': [
      'Original vector is unavailable for this unit.', '该单元的原矢量不可用。', 'このユニットの元のベクターは利用できません。', 'Le vecteur d’origine est indisponible pour cette unité.', '이 단위의 원본 벡터를 사용할 수 없습니다.', 'O vetor original não está disponível para esta unidade.', 'Der Originalvektor ist für diese Einheit nicht verfügbar.', 'इस इकाई के लिए मूल वेक्टर उपलब्ध नहीं है।', 'El vector original no está disponible para esta unidad.'
    ],
    'community.geom.source.baseline': [
      'Published baseline', '发布基线', '公開ベースライン', 'Référence publiée', '게시된 기준선', 'Linha de base publicada', 'Veröffentlichte Basis', 'प्रकाशित आधाररेखा', 'Línea base publicada'
    ],
    'community.geom.source.community': [
      'Community revision', '社区修订', 'コミュニティ改訂', 'Révision communautaire', '커뮤니티 개정', 'Revisão da comunidade', 'Community-Überarbeitung', 'कम्युनिटी संशोधन', 'Revisión comunitaria'
    ],
    'community.geom.previewWarning': [
      'Preview geometry (simplified or clipped) cannot be vertex-edited or saved. Redraw the complete polygon or import an exact boundary.',
      '预览几何（简化或裁剪）无法编辑顶点或保存。请重绘完整多边形，或导入精确边界。',
      'プレビュージオメトリ（簡略化またはクリップ済み）は頂点編集も保存もできません。完全なポリゴンを描き直すか、正確な境界をインポートしてください。',
      'La géométrie d’aperçu (simplifiée ou découpée) ne peut être ni modifiée par sommets ni enregistrée. Redessinez le polygone complet ou importez une limite exacte.',
      '미리 보기 지오메트리(단순화 또는 잘림)는 꼭짓점 편집이나 저장을 할 수 없습니다. 전체 다각형을 다시 그리거나 정확한 경계를 가져오세요.',
      'A geometria de visualização (simplificada ou recortada) não pode ser editada por vértices nem salva. Redesenhe o polígono completo ou importe um limite exato.',
      'Vorschaugeometrie (vereinfacht oder zugeschnitten) kann nicht über Eckpunkte bearbeitet oder gespeichert werden. Zeichnen Sie das vollständige Polygon neu oder importieren Sie eine exakte Grenze.',
      'पूर्वावलोकन ज्यामिति (सरलीकृत या क्लिप की गई) को शीर्ष-संपादित या सहेजा नहीं जा सकता। पूरा बहुभुज दोबारा बनाएँ या सटीक सीमा आयात करें।',
      'La geometría de vista previa (simplificada o recortada) no se puede editar por vértices ni guardar. Vuelve a dibujar el polígono completo o importa un límite exacto.'
    ],
    'community.geom.previewStatic': [
      'Preview geometry (simplified or clipped) is read-only in static mode: vertex drag, redraw and GeoJSON import require the editing backend. The published original remains v0.',
      '预览几何（简化或裁剪）在静态模式下为只读：拖动顶点、重绘与导入 GeoJSON 需要编辑后端。发布原件仍为 v0。',
      'プレビュージオメトリ（簡略化またはクリップ済み）は静的モードでは読み取り専用です。頂点ドラッグ、再描画、GeoJSON インポートには編集バックエンドが必要です。公開原本は v0 のままです。',
      'La géométrie d’aperçu (simplifiée ou découpée) est en lecture seule en mode statique : le glisser des sommets, le redessin et l’import GeoJSON exigent le backend d’édition. L’original publié reste en v0.',
      '미리 보기 지오메트리(단순화 또는 잘림)는 정적 모드에서 읽기 전용입니다. 꼭짓점 드래그, 다시 그리기, GeoJSON 가져오기는 편집 백엔드가 필요합니다. 게시된 원본은 v0로 유지됩니다.',
      'A geometria de visualização (simplificada ou recortada) é somente leitura no modo estático: arrastar vértices, redesenhar e importar GeoJSON exigem o backend de edição. O original publicado permanece v0.',
      'Vorschaugeometrie (vereinfacht oder zugeschnitten) ist im statischen Modus schreibgeschützt: Eckpunktziehen, Neuerzeichnen und GeoJSON-Import benötigen das Bearbeitungs-Backend. Das veröffentlichte Original bleibt v0.',
      'पूर्वावलोकन ज्यामिति (सरलीकृत या क्लिप की गई) स्थिर मोड में केवल-पढ़ने योग्य है: शीर्ष खींचना, दोबारा बनाना और GeoJSON आयात के लिए संपादन बैकएंड आवश्यक है। प्रकाशित मूल v0 ही रहता है।',
      'La geometría de vista previa (simplificada o recortada) es de solo lectura en modo estático: arrastrar vértices, redibujar e importar GeoJSON requieren el backend de edición. El original publicado permanece en v0.'
    ],
    'community.geom.previewInfo': [
      'Preview geometry (simplified or clipped) from the published baseline preview; this historical version is read-only.',
      '预览几何（简化或裁剪）来自已发布基线的预览底图；该历史版本为只读。',
      'プレビュージオメトリ（簡略化またはクリップ済み）は公開ベースラインのプレビュー由来です。この履歴バージョンは読み取り専用です。',
      'La géométrie d’aperçu (simplifiée ou découpée) provient de l’aperçu de la base publiée ; cette version historique est en lecture seule.',
      '미리 보기 지오메트리(단순화 또는 잘림)는 게시된 기준선 미리 보기에서 파생됩니다. 이 이전 버전은 읽기 전용입니다.',
      'A geometria de visualização (simplificada ou recortada) deriva da prévia da linha de base publicada; esta versão histórica é somente leitura.',
      'Vorschaugeometrie (vereinfacht oder zugeschnitten) stammt aus der Vorschau der veröffentlichten Basislinie; diese historische Version ist schreibgeschützt.',
      'पूर्वावलोकन ज्यामिति (सरलीकृत या क्लिप की गई) प्रकाशित आधाररेखा पूर्वावलोकन से व्युत्पन्न है; यह ऐतिहासिक संस्करण केवल-पढ़ने योग्य है।',
      'La geometría de vista previa (simplificada o recortada) proviene de la vista previa de la línea base publicada; esta versión histórica es de solo lectura.'
    ],
    'community.geom.editVertices': [
      'Edit vertices',
      '编辑顶点',
      '頂点を編集',
      'Modifier les sommets',
      '꼭짓점 편집',
      'Editar vértices',
      'Eckpunkte bearbeiten',
      'शीर्ष संपादित करें',
      'Editar vértices'
    ],
    'community.geom.stopVertices': [
      'Done',
      '完成',
      '完了',
      'Terminé',
      '완료',
      'Concluído',
      'Fertig',
      'हो गया',
      'Listo'
    ],
    'community.geom.redraw': [
      'Redraw from scratch',
      '从头重绘',
      '最初から描き直す',
      'Redessiner entièrement',
      '처음부터 다시 그리기',
      'Redesenhar do zero',
      'Von Grund auf neu zeichnen',
      'शुरू से दोबारा बनाएँ',
      'Volver a dibujar desde cero'
    ],
    'community.geom.draw': [
      'Draw polygon',
      '绘制多边形',
      'ポリゴンを描く',
      'Dessiner un polygone',
      '다각형 그리기',
      'Desenhar polígono',
      'Polygon zeichnen',
      'बहुभुज बनाएँ',
      'Dibujar polígono'
    ],
    'community.geom.import': [
      'Import GeoJSON',
      '导入 GeoJSON',
      'GeoJSON をインポート',
      'Importer un GeoJSON',
      'GeoJSON 가져오기',
      'Importar GeoJSON',
      'GeoJSON importieren',
      'GeoJSON आयात करें',
      'Importar GeoJSON'
    ],
    'community.geom.reset': [
      'Reset geometry',
      '重置几何',
      'ジオメトリをリセット',
      'Réinitialiser la géométrie',
      '지오메트리 초기화',
      'Redefinir geometria',
      'Geometrie zurücksetzen',
      'ज्यामिति रीसेट करें',
      'Restablecer geometría'
    ],
    'community.geom.clear': [
      'Clear geometry',
      '清空几何',
      'ジオメトリを消去',
      'Effacer la géométrie',
      '지오메트리 지우기',
      'Limpar geometria',
      'Geometrie löschen',
      'ज्यामिति साफ़ करें',
      'Borrar geometría'
    ],
    'community.geom.vertexHint': [
      'Drag handles to move vertices.',
      '拖动控制点移动顶点。',
      'ハンドルをドラッグして頂点を移動します。',
      'Faites glisser les poignées pour déplacer les sommets.',
      '핸들을 드래그하여 꼭짓점을 이동하세요.',
      'Arraste as alças para mover os vértices.',
      'Ziehen Sie die Griffe, um Eckpunkte zu verschieben.',
      'शीर्ष स्थानांतरित करने के लिए हैंडल खींचें।',
      'Arrastra los tiradores para mover los vértices.'
    ],
    'community.geom.vertexLimit': [
      'Showing {shown} of {total} vertices in view — zoom in for more.',
      '当前视图显示 {shown} / {total} 个顶点——放大可显示更多。',
      '表示範囲に {shown} / {total} 頂点を表示中 — 拡大するとさらに表示されます。',
      'Affichage de {shown} sommets sur {total} — zoomez pour en voir davantage.',
      '현재 화면에 {total}개 중 {shown}개 꼭짓점 표시 — 확대하면 더 보입니다.',
      'Mostrando {shown} de {total} vértices na vista — amplie para ver mais.',
      'Anzeige von {shown} von {total} Eckpunkten — zoomen Sie hinein, um mehr zu sehen.',
      'दृश्य में {total} में से {shown} शीर्ष दिख रहे हैं — अधिक देखने के लिए ज़ूम इन करें।',
      'Mostrando {shown} de {total} vértices en la vista: acerca el zoom para ver más.'
    ],
    'community.geom.vertices': [
      '{n} vertices',
      '{n} 个顶点',
      '{n} 頂点',
      '{n} sommets',
      '꼭짓점 {n}개',
      '{n} vértices',
      '{n} Eckpunkte',
      '{n} शीर्ष',
      '{n} vértices'
    ],
    'community.geom.kind.vertex': [
      'Vertex edits',
      '顶点编辑',
      '頂点の編集',
      'Modifications de sommets',
      '꼭짓점 편집',
      'Edições de vértices',
      'Eckpunktbearbeitungen',
      'शीर्ष संपादन',
      'Ediciones de vértices'
    ],
    'community.geom.kind.redraw': [
      'Full redraw',
      '完全重绘',
      '完全な描き直し',
      'Redessin complet',
      '전체 다시 그리기',
      'Redesenho completo',
      'Vollständiges Neuzeichnen',
      'पूरा पुनः आरेखण',
      'Redibujo completo'
    ],
    'community.geom.kind.import': [
      'Imported GeoJSON',
      '导入的 GeoJSON',
      'インポートした GeoJSON',
      'GeoJSON importé',
      '가져온 GeoJSON',
      'GeoJSON importado',
      'Importiertes GeoJSON',
      'आयातित GeoJSON',
      'GeoJSON importado'
    ],
    'community.geom.kind.draw': [
      'Drawn polygon',
      '绘制的多边形',
      '描画したポリゴン',
      'Polygone dessiné',
      '그린 다각형',
      'Polígono desenhado',
      'Gezeichnetes Polygon',
      'बनाया गया बहुभुज',
      'Polígono dibujado'
    ],
    'community.geom.importHint': [
      'Paste or load a Polygon, MultiPolygon, Feature or FeatureCollection. Coordinates are kept exactly.',
      '粘贴或加载 Polygon、MultiPolygon、Feature 或 FeatureCollection，坐标将原样保留。',
      'Polygon、MultiPolygon、Feature、FeatureCollection を貼り付けるか読み込んでください。座標はそのまま保持されます。',
      'Collez ou chargez un Polygon, MultiPolygon, Feature ou FeatureCollection. Les coordonnées sont conservées exactement.',
      'Polygon, MultiPolygon, Feature 또는 FeatureCollection을 붙여넣거나 불러오세요. 좌표는 그대로 유지됩니다.',
      'Cole ou carregue um Polygon, MultiPolygon, Feature ou FeatureCollection. As coordenadas são mantidas exatamente.',
      'Fügen Sie ein Polygon, MultiPolygon, Feature oder FeatureCollection ein oder laden Sie es. Koordinaten bleiben exakt erhalten.',
      'Polygon, MultiPolygon, Feature या FeatureCollection पेस्ट करें या लोड करें। निर्देशांक यथावत रखे जाते हैं।',
      'Pega o carga un Polygon, MultiPolygon, Feature o FeatureCollection. Las coordenadas se conservan exactamente.'
    ],
    'community.geom.importFile': [
      'Choose file',
      '选择文件',
      'ファイルを選択',
      'Choisir un fichier',
      '파일 선택',
      'Escolher arquivo',
      'Datei auswählen',
      'फ़ाइल चुनें',
      'Elegir archivo'
    ],
    'community.geom.importApply': [
      'Use this geometry',
      '使用此几何',
      'このジオメトリを使用',
      'Utiliser cette géométrie',
      '이 지오메트리 사용',
      'Usar esta geometria',
      'Diese Geometrie verwenden',
      'यह ज्यामिति उपयोग करें',
      'Usar esta geometría'
    ],
    'community.geom.importOk': [
      'Valid {type}: {vertices} vertices.',
      '有效的 {type}：{vertices} 个顶点。',
      '有効な {type}：{vertices} 頂点。',
      '{type} valide : {vertices} sommets.',
      '유효한 {type}: 꼭짓점 {vertices}개.',
      '{type} válido: {vertices} vértices.',
      'Gültiges {type}: {vertices} Eckpunkte.',
      'वैध {type}: {vertices} शीर्ष।',
      '{type} válido: {vertices} vértices.'
    ],
    'community.geom.errJson': [
      'Invalid JSON: {msg}',
      'JSON 无效：{msg}',
      'JSON が無効です：{msg}',
      'JSON invalide : {msg}',
      '잘못된 JSON: {msg}',
      'JSON inválido: {msg}',
      'Ungültiges JSON: {msg}',
      'अमान्य JSON: {msg}',
      'JSON no válido: {msg}'
    ],
    'community.geom.errType': [
      'Geometry must be Polygon or MultiPolygon.',
      '几何必须为 Polygon 或 MultiPolygon。',
      'ジオメトリは Polygon または MultiPolygon である必要があります。',
      'La géométrie doit être un Polygon ou un MultiPolygon.',
      '지오메트리는 Polygon 또는 MultiPolygon이어야 합니다.',
      'A geometria deve ser Polygon ou MultiPolygon.',
      'Die Geometrie muss ein Polygon oder MultiPolygon sein.',
      'ज्यामिति Polygon या MultiPolygon होनी चाहिए।',
      'La geometría debe ser Polygon o MultiPolygon.'
    ],
    'community.geom.errEmpty': [
      'No Polygon or MultiPolygon found.',
      '未找到 Polygon 或 MultiPolygon。',
      'Polygon または MultiPolygon が見つかりません。',
      'Aucun Polygon ni MultiPolygon trouvé.',
      'Polygon 또는 MultiPolygon을 찾을 수 없습니다.',
      'Nenhum Polygon ou MultiPolygon encontrado.',
      'Kein Polygon oder MultiPolygon gefunden.',
      'कोई Polygon या MultiPolygon नहीं मिला।',
      'No se encontró ningún Polygon ni MultiPolygon.'
    ],
    'community.geom.errRing': [
      'Polygon {polygon}, ring {ring}: at least 4 positions are required.',
      '多边形 {polygon}，环 {ring}：至少需要 4 个坐标点。',
      'ポリゴン {polygon}、リング {ring}：少なくとも 4 つの位置が必要です。',
      'Polygone {polygon}, anneau {ring} : au moins 4 positions sont requises.',
      '다각형 {polygon}, 링 {ring}: 최소 4개 위치가 필요합니다.',
      'Polígono {polygon}, anel {ring}: são necessárias pelo menos 4 posições.',
      'Polygon {polygon}, Ring {ring}: Mindestens 4 Positionen sind erforderlich.',
      'बहुभुज {polygon}, रिंग {ring}: कम से कम 4 स्थितियाँ आवश्यक हैं।',
      'Polígono {polygon}, anillo {ring}: se requieren al menos 4 posiciones.'
    ],
    'community.geom.errClosed': [
      'Polygon {polygon}, ring {ring}: ring must be closed (first and last positions equal).',
      '多边形 {polygon}，环 {ring}：环必须闭合（首尾坐标一致）。',
      'ポリゴン {polygon}、リング {ring}：リングは閉じている必要があります（最初と最後の位置が同じ）。',
      'Polygone {polygon}, anneau {ring} : l’anneau doit être fermé (première et dernière positions identiques).',
      '다각형 {polygon}, 링 {ring}: 링은 닫혀 있어야 합니다(첫 위치와 마지막 위치 동일).',
      'Polígono {polygon}, anel {ring}: o anel deve estar fechado (primeira e última posições iguais).',
      'Polygon {polygon}, Ring {ring}: Der Ring muss geschlossen sein (erste und letzte Position gleich).',
      'बहुभुज {polygon}, रिंग {ring}: रिंग बंद होनी चाहिए (पहली और अंतिम स्थिति समान)।',
      'Polígono {polygon}, anillo {ring}: el anillo debe estar cerrado (primera y última posiciones iguales).'
    ],
    'community.geom.errCoord': [
      'Invalid coordinate at polygon {polygon}, ring {ring}, position {index}.',
      '多边形 {polygon}，环 {ring}，位置 {index} 的坐标无效。',
      'ポリゴン {polygon}、リング {ring}、位置 {index} の座標が無効です。',
      'Coordonnée invalide au polygone {polygon}, anneau {ring}, position {index}.',
      '다각형 {polygon}, 링 {ring}, 위치 {index}의 좌표가 잘못되었습니다.',
      'Coordenada inválida no polígono {polygon}, anel {ring}, posição {index}.',
      'Ungültige Koordinate bei Polygon {polygon}, Ring {ring}, Position {index}.',
      'बहुभुज {polygon}, रिंग {ring}, स्थिति {index} पर अमान्य निर्देशांक।',
      'Coordenada no válida en el polígono {polygon}, anillo {ring}, posición {index}.'
    ],
    'community.geom.errRange': [
      'Coordinate out of range at polygon {polygon}, ring {ring}, position {index}.',
      '多边形 {polygon}，环 {ring}，位置 {index} 的坐标超出范围。',
      'ポリゴン {polygon}、リング {ring}、位置 {index} の座標が範囲外です。',
      'Coordonnée hors limites au polygone {polygon}, anneau {ring}, position {index}.',
      '다각형 {polygon}, 링 {ring}, 위치 {index}의 좌표가 범위를 벗어났습니다.',
      'Coordenada fora do intervalo no polígono {polygon}, anel {ring}, posição {index}.',
      'Koordinate außerhalb des Bereichs bei Polygon {polygon}, Ring {ring}, Position {index}.',
      'बहुभुज {polygon}, रिंग {ring}, स्थिति {index} पर निर्देशांक सीमा से बाहर है।',
      'Coordenada fuera de rango en el polígono {polygon}, anillo {ring}, posición {index}.'
    ],
    'community.geom.errArea': [
      'Polygon {polygon}, ring {ring} has zero area.',
      '多边形 {polygon}，环 {ring} 的面积为 0。',
      'ポリゴン {polygon}、リング {ring} の面積は 0 です。',
      'Le polygone {polygon}, anneau {ring} a une surface nulle.',
      '다각형 {polygon}, 링 {ring}의 면적이 0입니다.',
      'Polígono {polygon}, anel {ring} tem área zero.',
      'Polygon {polygon}, Ring {ring} hat die Fläche null.',
      'बहुभुज {polygon}, रिंग {ring} का क्षेत्रफल शून्य है।',
      'El polígono {polygon}, anillo {ring} tiene área cero.'
    ],
    'community.geom.errDraw': [
      'Add at least 3 distinct vertices before finishing.',
      '完成前请至少添加 3 个不同的顶点。',
      '完了する前に、異なる頂点を少なくとも 3 つ追加してください。',
      'Ajoutez au moins 3 sommets distincts avant de terminer.',
      '완료하기 전에 서로 다른 꼭짓점을 3개 이상 추가하세요.',
      'Adicione pelo menos 3 vértices distintos antes de concluir.',
      'Fügen Sie vor dem Abschluss mindestens 3 verschiedene Eckpunkte hinzu.',
      'पूरा करने से पहले कम से कम 3 अलग-अलग शीर्ष जोड़ें।',
      'Añade al menos 3 vértices distintos antes de finalizar.'
    ],
    'community.geom.errShape': [
      'Invalid GeoJSON structure.',
      'GeoJSON 结构无效。',
      'GeoJSON の構造が無効です。',
      'Structure GeoJSON invalide.',
      'GeoJSON 구조가 잘못되었습니다.',
      'Estrutura GeoJSON inválida.',
      'Ungültige GeoJSON-Struktur.',
      'अमान्य GeoJSON संरचना।',
      'Estructura GeoJSON no válida.'
    ],
    /* ---------- 来源与说明 / evidence ---------- */
    'community.evidence.title': [
      'Source & comment',
      '来源与说明',
      '出典とコメント',
      'Source et commentaire',
      '출처 및 설명',
      'Fonte e comentário',
      'Quelle und Kommentar',
      'स्रोत और टिप्पणी',
      'Fuente y comentario'
    ],
    'community.evidence.source': [
      'Source URL',
      '来源 URL',
      '出典 URL',
      'URL de la source',
      '출처 URL',
      'URL da fonte',
      'Quell-URL',
      'स्रोत URL',
      'URL de la fuente'
    ],
    'community.evidence.sourcePlaceholder': [
      'https://…',
      'https://…',
      'https://…',
      'https://…',
      'https://…',
      'https://…',
      'https://…',
      'https://…',
      'https://…'
    ],
    'community.evidence.comment': [
      'What changed and why',
      '改了什么及原因',
      '変更内容と理由',
      'Ce qui a changé et pourquoi',
      '무엇이 왜 변경되었는지',
      'O que mudou e por quê',
      'Was sich geändert hat und warum',
      'क्या बदला और क्यों',
      'Qué cambió y por qué'
    ],
    'community.evidence.commentPlaceholder': [
      'Describe the change and the evidence…',
      '描述更改内容及依据…',
      '変更内容と根拠を記入してください…',
      'Décrivez la modification et les preuves…',
      '변경 내용과 근거를 설명하세요…',
      'Descreva a alteração e as evidências…',
      'Beschreiben Sie die Änderung und die Belege…',
      'परिवर्तन और प्रमाण का वर्णन करें…',
      'Describe el cambio y la evidencia…'
    ],
    'community.evidence.required': [
      'Source URL and comment are required.',
      '来源 URL 和说明为必填项。',
      '出典 URL とコメントは必須です。',
      'L’URL de la source et le commentaire sont obligatoires.',
      '출처 URL과 설명은 필수입니다.',
      'URL da fonte e comentário são obrigatórios.',
      'Quell-URL und Kommentar sind erforderlich.',
      'स्रोत URL और टिप्पणी आवश्यक हैं।',
      'El URL de la fuente y el comentario son obligatorios.'
    ],
    'community.evidence.sourceInvalid': [
      'Enter a valid http(s) source URL.',
      '请输入有效的 http(s) 来源 URL。',
      '有効な http(s) の出典 URL を入力してください。',
      'Saisissez une URL de source http(s) valide.',
      '유효한 http(s) 출처 URL을 입력하세요.',
      'Insira uma URL de fonte http(s) válida.',
      'Geben Sie eine gültige http(s)-Quell-URL ein.',
      'मान्य http(s) स्रोत URL दर्ज करें।',
      'Introduce un URL de fuente http(s) válido.'
    ],
    'community.evidence.commentRequired': [
      'Add a comment describing the change.',
      '请添加说明描述此次更改。',
      '変更内容を説明するコメントを追加してください。',
      'Ajoutez un commentaire décrivant la modification.',
      '변경 내용을 설명하는 메모를 추가하세요.',
      'Adicione um comentário descrevendo a alteração.',
      'Fügen Sie einen Kommentar hinzu, der die Änderung beschreibt.',
      'परिवर्तन का वर्णन करने वाली टिप्पणी जोड़ें।',
      'Añade un comentario que describa el cambio.'
    ],

    /* ---------- 保存与预览 / save & preview ---------- */
    'community.save.review': [
      'Preview & save',
      '预览并保存',
      'プレビューして保存',
      'Aperçu et enregistrement',
      '미리 보기 및 저장',
      'Visualizar e salvar',
      'Vorschau und speichern',
      'पूर्वावलोकन और सहेजें',
      'Vista previa y guardar'
    ],
    'community.save.confirm': [
      'Save change',
      '保存更改',
      '変更を保存',
      'Enregistrer la modification',
      '변경 사항 저장',
      'Salvar alteração',
      'Änderung speichern',
      'परिवर्तन सहेजें',
      'Guardar cambio'
    ],
    'community.save.back': [
      'Keep editing',
      '继续编辑',
      '編集を続ける',
      'Continuer à modifier',
      '계속 편집',
      'Continuar editando',
      'Weiter bearbeiten',
      'संपादन जारी रखें',
      'Seguir editando'
    ],
    'community.save.title': [
      'Preview change',
      '预览更改',
      '変更をプレビュー',
      'Aperçu de la modification',
      '변경 사항 미리 보기',
      'Visualizar alteração',
      'Änderung in Vorschau',
      'परिवर्तन का पूर्वावलोकन',
      'Vista previa del cambio'
    ],
    'community.save.newUnit': [
      'New unit',
      '新单元',
      '新しいユニット',
      'Nouvelle unité',
      '새 단위',
      'Nova unidade',
      'Neue Einheit',
      'नई इकाई',
      'Nueva unidad'
    ],
    'community.save.noGeometry': [
      'No geometry change — attributes only',
      '无几何更改——仅属性变更',
      'ジオメトリの変更なし — 属性のみ',
      'Aucune modification de géométrie — attributs uniquement',
      '지오메트리 변경 없음 — 속성만',
      'Nenhuma alteração de geometria — somente atributos',
      'Keine Geometrieänderung — nur Attribute',
      'ज्यामिति में कोई परिवर्तन नहीं — केवल विशेषताएँ',
      'Sin cambios de geometría: solo atributos'
    ],
    'community.save.geometry': [
      '{kind}: {type}, {vertices} vertices',
      '{kind}：{type}，{vertices} 个顶点',
      '{kind}：{type}、{vertices} 頂点',
      '{kind} : {type}, {vertices} sommets',
      '{kind}: {type}, 꼭짓점 {vertices}개',
      '{kind}: {type}, {vertices} vértices',
      '{kind}: {type}, {vertices} Eckpunkte',
      '{kind}: {type}, {vertices} शीर्ष',
      '{kind}: {type}, {vertices} vértices'
    ],
    'community.save.previewKept': [
      'Preview geometry will not be submitted.',
      '预览几何不会被提交。',
      'プレビュージオメトリは送信されません。',
      'La géométrie d’aperçu ne sera pas soumise.',
      '미리 보기 지오메트리는 제출되지 않습니다.',
      'A geometria de visualização não será enviada.',
      'Die Vorschaugeometrie wird nicht eingereicht.',
      'पूर्वावलोकन ज्यामिति सबमिट नहीं की जाएगी।',
      'La geometría de vista previa no se enviará.'
    ],
    'community.save.nothing': [
      'Make a change to attributes or geometry first.',
      '请先对属性或几何进行更改。',
      'まず属性またはジオメトリを変更してください。',
      'Modifiez d’abord les attributs ou la géométrie.',
      '먼저 속성이나 지오메트리를 변경하세요.',
      'Faça primeiro uma alteração nos atributos ou na geometria.',
      'Ändern Sie zuerst Attribute oder Geometrie.',
      'पहले विशेषताओं या ज्यामिति में परिवर्तन करें।',
      'Realiza primero un cambio en los atributos o la geometría.'
    ],
    'community.save.saving': [
      'Saving…',
      '保存中…',
      '保存中…',
      'Enregistrement…',
      '저장 중…',
      'Salvando…',
      'Speichern…',
      'सहेजा जा रहा है…',
      'Guardando…'
    ],
    'community.save.success': [
      'Saved — now version {version}.',
      '已保存——当前为版本 {version}。',
      '保存しました — バージョン {version} になりました。',
      'Enregistré — version {version} maintenant.',
      '저장됨 — 이제 버전 {version}입니다.',
      'Salvo — agora versão {version}.',
      'Gespeichert — jetzt Version {version}.',
      'सहेजा गया — अब संस्करण {version}।',
      'Guardado: ahora versión {version}.'
    ],
    'community.save.error': [
      'Could not save: {msg}',
      '无法保存：{msg}',
      '保存できませんでした：{msg}',
      'Impossible d’enregistrer : {msg}',
      '저장할 수 없습니다: {msg}',
      'Não foi possível salvar: {msg}',
      'Speichern nicht möglich: {msg}',
      'सहेजा नहीं जा सका: {msg}',
      'No se pudo guardar: {msg}'
    ],
    'community.toast.created': [
      'New unit created — version {version}.',
      '已创建新单元——版本 {version}。',
      '新しいユニットを作成しました — バージョン {version}。',
      'Nouvelle unité créée — version {version}.',
      '새 단위가 생성되었습니다 — 버전 {version}.',
      'Nova unidade criada — versão {version}.',
      'Neue Einheit erstellt — Version {version}.',
      'नई इकाई बनाई गई — संस्करण {version}।',
      'Nueva unidad creada: versión {version}.'
    ],
    'community.toast.unsaved': [
      'Unsaved changes. Save or reset before switching units.',
      '有未保存的更改。切换单元前请先保存或重置。',
      '保存されていない変更があります。ユニットを切り替える前に保存またはリセットしてください。',
      'Modifications non enregistrées. Enregistrez ou réinitialisez avant de changer d’unité.',
      '저장하지 않은 변경 사항이 있습니다. 단위를 전환하기 전에 저장하거나 초기화하세요.',
      'Alterações não salvas. Salve ou redefina antes de trocar de unidade.',
      'Ungespeicherte Änderungen. Speichern oder zurücksetzen, bevor Sie die Einheit wechseln.',
      'असहेजे परिवर्तन हैं। इकाई बदलने से पहले सहेजें या रीसेट करें।',
      'Cambios sin guardar. Guarda o restablece antes de cambiar de unidad.'
    ],
    'community.recent.title': [
      'Recent edits',
      '最近编辑',
      '最近の編集',
      'Modifications récentes',
      '최근 편집',
      'Edições recentes',
      'Letzte Bearbeitungen',
      'हाल के संपादन',
      'Ediciones recientes'
    ],
    'community.recent.refresh': [
      'Refresh',
      '刷新',
      '更新',
      'Actualiser',
      '새로고침',
      'Atualizar',
      'Aktualisieren',
      'रीफ़्रेश करें',
      'Actualizar'
    ],
    'community.recent.loading': [
      'Loading recent edits…',
      '正在加载最近编辑…',
      '最近の編集を読み込み中…',
      'Chargement des modifications récentes…',
      '최근 편집 불러오는 중…',
      'Carregando edições recentes…',
      'Letzte Bearbeitungen werden geladen…',
      'हाल के संपादन लोड हो रहे हैं…',
      'Cargando ediciones recientes…'
    ],
    'community.recent.empty': [
      'No recorded edits for {level} · {year} yet.',
      '{level} · {year} 暂无编辑记录。',
      '{level} · {year} の編集記録はまだありません。',
      'Aucune modification enregistrée pour {level} · {year}.',
      '{level} · {year}의 편집 기록이 아직 없습니다.',
      'Nenhuma edição registrada para {level} · {year} ainda.',
      'Noch keine aufgezeichneten Bearbeitungen für {level} · {year}.',
      '{level} · {year} के लिए अभी कोई संपादन रिकॉर्ड नहीं।',
      'Aún no hay ediciones registradas para {level} · {year}.'
    ],
    'community.recent.error': [
      'Recent edits unavailable.',
      '最近编辑不可用。',
      '最近の編集を利用できません。',
      'Modifications récentes indisponibles.',
      '최근 편집을 사용할 수 없습니다.',
      'Edições recentes indisponíveis.',
      'Letzte Bearbeitungen nicht verfügbar.',
      'हाल के संपादन उपलब्ध नहीं हैं।',
      'Ediciones recientes no disponibles.'
    ],
    'community.history.title': [
      'History & contributors',
      '历史与贡献者',
      '履歴と貢献者',
      'Historique et contributeurs',
      '기록 및 기여자',
      'Histórico e colaboradores',
      'Verlauf und Mitwirkende',
      'इतिहास और योगदानकर्ता',
      'Historial y colaboradores'
    ],
    'community.history.publicNote': [
      'Community revisions are publicly readable with contributor, date, source and reason.',
      '社区修订对公众可读，并显示贡献者、日期、来源与理由。',
      'コミュニティ改訂は貢献者・日付・出典・理由とともに公開閲覧できます。',
      'Les révisions communautaires sont lisibles publiquement avec contributeur, date, source et motif.',
      '커뮤니티 개정은 기여자, 날짜, 출처, 이유와 함께 공개적으로 열람할 수 있습니다.',
      'As revisões comunitárias são legíveis publicamente com contribuinte, data, fonte e motivo.',
      'Community-Revisionen sind öffentlich mit Mitwirkendem, Datum, Quelle und Grund lesbar.',
      'कम्युनिटी संशोधन योगदानकर्ता, तिथि, स्रोत और कारण के साथ सार्वजनिक रूप से पढ़े जा सकते हैं।',
      'Las revisiones comunitarias son de lectura pública con colaborador, fecha, fuente y motivo.'
    ],
    'community.history.baseline': [
      'Published original (v0)',
      '发布原件（v0）',
      '公開原本（v0）',
      'Original publié (v0)',
      '게시된 원본(v0)',
      'Original publicado (v0)',
      'Veröffentlichtes Original (v0)',
      'प्रकाशित मूल (v0)',
      'Original publicado (v0)'
    ],
    'community.history.loading': [
      'Loading history…',
      '正在加载历史…',
      '履歴を読み込み中…',
      'Chargement de l’historique…',
      '기록 불러오는 중…',
      'Carregando histórico…',
      'Verlauf wird geladen…',
      'इतिहास लोड हो रहा है…',
      'Cargando historial…'
    ],
    'community.history.empty': [
      'No recorded history yet.',
      '暂无历史记录。',
      '履歴はまだありません。',
      'Aucun historique enregistré pour le moment.',
      '아직 기록이 없습니다.',
      'Nenhum histórico registrado ainda.',
      'Noch kein Verlauf aufgezeichnet.',
      'अभी कोई इतिहास दर्ज नहीं है।',
      'Aún no hay historial registrado.'
    ],
    'community.history.error': [
      'History unavailable.',
      '历史不可用。',
      '履歴を利用できません。',
      'Historique indisponible.',
      '기록을 사용할 수 없습니다.',
      'Histórico indisponível.',
      'Verlauf nicht verfügbar.',
      'इतिहास उपलब्ध नहीं है।',
      'Historial no disponible.'
    ],
    'community.history.current': [
      'current',
      '当前',
      '現在',
      'actuelle',
      '현재',
      'atual',
      'aktuell',
      'वर्तमान',
      'actual'
    ],
    'community.history.viewVersion': [
      'View version {version}',
      '查看版本 {version}',
      'バージョン {version} を表示',
      'Voir la version {version}',
      '버전 {version} 보기',
      'Ver versão {version}',
      'Version {version} ansehen',
      'संस्करण {version} देखें',
      'Ver versión {version}'
    ],
    'community.history.source': [
      'Source',
      '来源',
      '出典',
      'Source',
      '출처',
      'Fonte',
      'Quelle',
      'स्रोत',
      'Fuente'
    ],
    'community.history.noComment': [
      '(no comment)',
      '（无说明）',
      '（コメントなし）',
      '(sans commentaire)',
      '(설명 없음)',
      '(sem comentário)',
      '(kein Kommentar)',
      '(कोई टिप्पणी नहीं)',
      '(sin comentario)'
    ],
    'community.conflict.title': [
      'This unit changed while you were editing',
      '你编辑期间此单元已发生变化',
      '編集中にこのユニットが変更されました',
      'Cette unité a changé pendant votre modification',
      '편집하는 동안 이 단위가 변경되었습니다',
      'Esta unidade mudou enquanto você editava',
      'Diese Einheit wurde während Ihrer Bearbeitung geändert',
      'संपादन के दौरान यह इकाई बदल गई',
      'Esta unidad cambió mientras la editabas'
    ],
    'community.conflict.body': [
      'Your change was not saved. You started from version {ours}; the latest server version is {latest}. Your draft is still here — choose how to continue.',
      '你的更改未保存。你基于版本 {ours} 编辑，而服务器最新版本为 {latest}。草稿仍然保留——请选择如何继续。',
      '変更は保存されませんでした。バージョン {ours} から編集を開始しましたが、サーバーの最新バージョンは {latest} です。下書きは残っています — 続行方法を選んでください。',
      'Votre modification n’a pas été enregistrée. Vous avez commencé à partir de la version {ours} ; la dernière version du serveur est {latest}. Votre brouillon est toujours là — choisissez comment continuer.',
      '변경 사항이 저장되지 않았습니다. 버전 {ours}에서 시작했지만 서버의 최신 버전은 {latest}입니다. 초안은 그대로 있습니다 — 계속할 방법을 선택하세요.',
      'Sua alteração não foi salva. Você começou da versão {ours}; a versão mais recente do servidor é {latest}. Seu rascunho ainda está aqui — escolha como continuar.',
      'Ihre Änderung wurde nicht gespeichert. Sie haben mit Version {ours} begonnen; die neueste Serverversion ist {latest}. Ihr Entwurf ist noch da — wählen Sie, wie Sie fortfahren möchten.',
      'आपका परिवर्तन सहेजा नहीं गया। आपने संस्करण {ours} से शुरू किया था; सर्वर का नवीनतम संस्करण {latest} है। आपका ड्राफ़्ट अभी भी यहाँ है — आगे कैसे बढ़ना है चुनें।',
      'Tu cambio no se guardó. Empezaste desde la versión {ours}; la última versión del servidor es {latest}. Tu borrador sigue aquí: elige cómo continuar.'
    ],
    'community.conflict.keep': [
      'Load latest & keep my edits',
      '加载最新版并保留我的修改',
      '最新版を読み込み、自分の編集を保持',
      'Charger la dernière version et conserver mes modifications',
      '최신 버전을 불러오고 내 편집 유지',
      'Carregar a mais recente e manter minhas edições',
      'Neueste laden und meine Änderungen behalten',
      'नवीनतम लोड करें और मेरे संपादन रखें',
      'Cargar la última y conservar mis cambios'
    ],
    'community.conflict.discard': [
      'Load latest & discard my edits',
      '加载最新版并放弃我的修改',
      '最新版を読み込み、自分の編集を破棄',
      'Charger la dernière version et abandonner mes modifications',
      '최신 버전을 불러오고 내 편집 취소',
      'Carregar a mais recente e descartar minhas edições',
      'Neueste laden und meine Änderungen verwerfen',
      'नवीनतम लोड करें और मेरे संपादन त्यागें',
      'Cargar la última y descartar mis cambios'
    ],
    'community.conflict.copy': [
      'Copy my draft (JSON)',
      '复制我的草稿（JSON）',
      '自分の下書きをコピー（JSON）',
      'Copier mon brouillon (JSON)',
      '내 초안 복사(JSON)',
      'Copiar meu rascunho (JSON)',
      'Meinen Entwurf kopieren (JSON)',
      'मेरा ड्राफ़्ट कॉपी करें (JSON)',
      'Copiar mi borrador (JSON)'
    ],
    'community.conflict.history': [
      'View history',
      '查看历史',
      '履歴を表示',
      'Voir l’historique',
      '기록 보기',
      'Ver histórico',
      'Verlauf ansehen',
      'इतिहास देखें',
      'Ver historial'
    ],
    'community.conflict.remoteGeom': [
      'The latest geometry differs from the geometry your vertex edits started from. Saving will overwrite it with your draft.',
      '最新几何与你开始编辑顶点时的几何不同。保存将用你的草稿覆盖它。',
      '最新のジオメトリは、頂点編集を開始した時点のジオメトリと異なります。保存すると下書きで上書きされます。',
      'La dernière géométrie diffère de celle sur laquelle vos modifications de sommets ont commencé. L’enregistrement l’écrasera avec votre brouillon.',
      '최신 지오메트리가 꼭짓점 편집을 시작한 지오메트리와 다릅니다. 저장하면 초안으로 덮어씁니다.',
      'A geometria mais recente difere da geometria em que suas edições de vértices começaram. Salvar a substituirá pelo seu rascunho.',
      'Die neueste Geometrie unterscheidet sich von der Geometrie, mit der Ihre Eckpunktbearbeitungen begonnen haben. Beim Speichern wird sie durch Ihren Entwurf überschrieben.',
      'नवीनतम ज्यामिति उस ज्यामिति से भिन्न है जिससे आपने शीर्ष संपादन शुरू किया था। सहेजने पर वह आपके ड्राफ़्ट से बदल जाएगी।',
      'La última geometría difiere de aquella con la que empezaron tus ediciones de vértices. Al guardar se sobrescribirá con tu borrador.'
    ],
    'community.conflict.kept': [
      'Latest version loaded; your edits were re-applied. Review and save again.',
      '已加载最新版本，并重新应用了你的修改。请检查后再次保存。',
      '最新版を読み込み、編集内容を再適用しました。確認して再度保存してください。',
      'Dernière version chargée ; vos modifications ont été réappliquées. Vérifiez et enregistrez à nouveau.',
      '최신 버전을 불러오고 편집 내용을 다시 적용했습니다. 확인 후 다시 저장하세요.',
      'Versão mais recente carregada; suas edições foram reaplicadas. Revise e salve novamente.',
      'Neueste Version geladen; Ihre Änderungen wurden erneut angewendet. Prüfen und erneut speichern.',
      'नवीनतम संस्करण लोड हुआ; आपके संपादन फिर से लागू किए गए। जाँचें और दोबारा सहेजें।',
      'Última versión cargada; tus cambios se volvieron a aplicar. Revísalos y guarda de nuevo.'
    ],
    'community.conflict.discarded': [
      'Latest version loaded; local edits discarded.',
      '已加载最新版本，本地修改已放弃。',
      '最新版を読み込み、ローカルの編集を破棄しました。',
      'Dernière version chargée ; modifications locales abandonnées.',
      '최신 버전을 불러오고 로컬 편집을 취소했습니다.',
      'Versão mais recente carregada; edições locais descartadas.',
      'Neueste Version geladen; lokale Änderungen verworfen.',
      'नवीनतम संस्करण लोड हुआ; स्थानीय संपादन त्यागे गए।',
      'Última versión cargada; cambios locales descartados.'
    ],
    'community.conflict.copied': [
      'Draft copied.',
      '草稿已复制。',
      '下書きをコピーしました。',
      'Brouillon copié.',
      '초안이 복사되었습니다.',
      'Rascunho copiado.',
      'Entwurf kopiert.',
      'ड्राफ़्ट कॉपी हो गया।',
      'Borrador copiado.'
    ],

    /* ---------- 错误与提示 / errors ---------- */
    'community.error.ambiguous': [
      'This identifier matches more than one unit. Search by name or unit_id and select the exact unit before saving.',
      '该标识符匹配多个单元。保存前请按名称或 unit_id 搜索并选择确切的单元。',
      'この識別子は複数のユニットに一致します。保存する前に名前または unit_id で検索し、正確なユニットを選択してください。',
      'Cet identifiant correspond à plusieurs unités. Recherchez par nom ou unit_id et sélectionnez l’unité exacte avant d’enregistrer.',
      '이 식별자는 여러 단위와 일치합니다. 저장하기 전에 이름이나 unit_id로 검색하여 정확한 단위를 선택하세요.',
      'Este identificador corresponde a mais de uma unidade. Pesquise por nome ou unit_id e selecione a unidade exata antes de salvar.',
      'Diese Kennung passt zu mehreren Einheiten. Suchen Sie nach Name oder unit_id und wählen Sie vor dem Speichern die genaue Einheit aus.',
      'यह पहचानकर्ता एक से अधिक इकाइयों से मेल खाता है। सहेजने से पहले नाम या unit_id से खोजें और सही इकाई चुनें।',
      'Este identificador coincide con más de una unidad. Busca por nombre o unit_id y selecciona la unidad exacta antes de guardar.'
    ],
    'community.error.tooLarge': [
      'Request too large ({size} MB). Geometry must be ≤6 MB and the whole request ≤8 MB.',
      '请求过大（{size} MB）。几何须 ≤6 MB，整个请求须 ≤8 MB。',
      'リクエストが大きすぎます（{size} MB）。ジオメトリは ≤6 MB、リクエスト全体は ≤8 MB である必要があります。',
      'Requête trop volumineuse ({size} Mo). La géométrie doit être ≤6 Mo et la requête entière ≤8 Mo.',
      '요청이 너무 큽니다({size} MB). 지오메트리는 ≤6 MB, 전체 요청은 ≤8 MB여야 합니다.',
      'Solicitação muito grande ({size} MB). A geometria deve ser ≤6 MB e a solicitação inteira ≤8 MB.',
      'Anfrage zu groß ({size} MB). Die Geometrie muss ≤6 MB und die gesamte Anfrage ≤8 MB sein.',
      'अनुरोध बहुत बड़ा है ({size} MB)। ज्यामिति ≤6 MB और पूरा अनुरोध ≤8 MB होना चाहिए।',
      'Solicitud demasiado grande ({size} MB). La geometría debe ser ≤6 MB y la solicitud completa ≤8 MB.'
    ],
    'community.error.copyFail': [
      'Could not copy automatically — select the draft text manually.',
      '无法自动复制——请手动选择草稿文本。',
      '自動でコピーできませんでした — 下書きのテキストを手動で選択してください。',
      'Impossible de copier automatiquement — sélectionnez le texte du brouillon manuellement.',
      '자동으로 복사할 수 없습니다 — 초안 텍스트를 직접 선택하세요.',
      'Não foi possível copiar automaticamente — selecione o texto do rascunho manualmente.',
      'Automatisches Kopieren nicht möglich — wählen Sie den Entwurfstext manuell aus.',
      'स्वतः कॉपी नहीं हो सका — ड्राफ़्ट टेक्स्ट मैन्युअल रूप से चुनें।',
      'No se pudo copiar automáticamente: selecciona el texto del borrador manualmente.'
    ],
    'community.error.network': [
      'Network error — check your connection.',
      '网络错误——请检查网络连接。',
      'ネットワークエラー — 接続を確認してください。',
      'Erreur réseau — vérifiez votre connexion.',
      '네트워크 오류 — 연결을 확인하세요.',
      'Erro de rede — verifique sua conexão.',
      'Netzwerkfehler — prüfen Sie Ihre Verbindung.',
      'नेटवर्क त्रुटि — अपना कनेक्शन जाँचें।',
      'Error de red: comprueba tu conexión.'
    ],
    'community.error.generic': [
      'Something went wrong. Please try again.',
      '出现了一些问题，请重试。',
      '問題が発生しました。もう一度お試しください。',
      'Un problème est survenu. Veuillez réessayer.',
      '문제가 발생했습니다. 다시 시도하세요.',
      'Algo deu errado. Tente novamente.',
      'Etwas ist schiefgelaufen. Bitte versuchen Sie es erneut.',
      'कुछ गलत हो गया। कृपया पुनः प्रयास करें।',
      'Algo salió mal. Inténtalo de nuevo.'
    ],
    'community.error.unit': [
      'This unit could not be loaded.',
      '无法加载此单元。',
      'このユニットを読み込めませんでした。',
      'Cette unité n’a pas pu être chargée.',
      '이 단위를 불러올 수 없습니다.',
      'Não foi possível carregar esta unidade.',
      'Diese Einheit konnte nicht geladen werden.',
      'यह इकाई लोड नहीं हो सकी।',
      'No se pudo cargar esta unidad.'
    ],
    'community.error.validation': [
      'The server rejected this change: {msg}',
      '服务器拒绝了此更改：{msg}',
      'サーバーがこの変更を拒否しました：{msg}',
      'Le serveur a rejeté cette modification : {msg}',
      '서버가 이 변경 사항을 거부했습니다: {msg}',
      'O servidor rejeitou esta alteração: {msg}',
      'Der Server hat diese Änderung abgelehnt: {msg}',
      'सर्वर ने यह परिवर्तन अस्वीकार किया: {msg}',
      'El servidor rechazó este cambio: {msg}'
    ],
    'community.error.authRequired': [
      'Sign in to save changes.',
      '登录后才能保存更改。',
      '変更を保存するにはサインインしてください。',
      'Connectez-vous pour enregistrer les modifications.',
      '변경 사항을 저장하려면 로그인하세요.',
      'Entre para salvar alterações.',
      'Melden Sie sich an, um Änderungen zu speichern.',
      'परिवर्तन सहेजने के लिए साइन इन करें।',
      'Inicia sesión para guardar los cambios.'
    ],
    'community.error.readonly': [
      'This unit is read-only and cannot be saved.',
      '此单元为只读，无法保存。',
      'このユニットは読み取り専用のため保存できません。',
      'Cette unité est en lecture seule et ne peut pas être enregistrée.',
      '이 단위는 읽기 전용이라 저장할 수 없습니다.',
      'Esta unidade é somente leitura e não pode ser salva.',
      'Diese Einheit ist schreibgeschützt und kann nicht gespeichert werden.',
      'यह इकाई केवल-पढ़ने योग्य है और सहेजी नहीं जा सकती।',
      'Esta unidad es de solo lectura y no se puede guardar.'
    ],
    'community.error.previewBlocked': [
      'Preview geometry cannot be saved directly. Redraw or import a complete boundary first.',
      '预览几何无法直接保存。请先重绘或导入完整边界。',
      'プレビュージオメトリは直接保存できません。先に完全な境界を描き直すかインポートしてください。',
      'La géométrie d’aperçu ne peut pas être enregistrée directement. Redessinez ou importez d’abord une limite complète.',
      '미리 보기 지오메트리는 바로 저장할 수 없습니다. 먼저 전체 경계를 다시 그리거나 가져오세요.',
      'A geometria de visualização não pode ser salva diretamente. Redesenhe ou importe primeiro um limite completo.',
      'Vorschaugeometrie kann nicht direkt gespeichert werden. Zeichnen Sie zuerst eine vollständige Grenze neu oder importieren Sie sie.',
      'पूर्वावलोकन ज्यामिति सीधे सहेजी नहीं जा सकती। पहले पूरी सीमा दोबारा बनाएँ या आयात करें।',
      'La geometría de vista previa no se puede guardar directamente. Vuelve a dibujar o importa primero un límite completo.'
    ],
    'community.error.forbidden': [
      'You do not have permission to change this unit.',
      '你的账户无权更改此单元。',
      'このユニットを変更する権限がありません。',
      'Vous n’avez pas l’autorisation de modifier cette unité.',
      '이 단위를 변경할 권한이 없습니다.',
      'Você não tem permissão para alterar esta unidade.',
      'Sie haben keine Berechtigung, diese Einheit zu ändern.',
      'आपके पास इस इकाई को बदलने की अनुमति नहीं है।',
      'No tienes permiso para cambiar esta unidad.'
    ]
  };

  /* Short labels without a reusable source row (edit-layout / edit-flow / history groups).
     Fallbacks follow each page's actual code; actions stays until the layout rework lands. */
  var SIMPLE_COPY = {
    'community.simple.download': [
      'Download', '下载', 'ダウンロード', 'Télécharger', '다운로드', 'Baixar', 'Herunterladen', 'डाउनलोड', 'Descargar'
    ],
    'community.simple.changes': [
      'Changes', '变更', '変更', 'Modifications', '변경', 'Alterações', 'Änderungen', 'बदलाव', 'Cambios'
    ],
    'community.simple.edit': [
      'Edit', '编辑', '編集', 'Modifier', '편집', 'Editar', 'Bearbeiten', 'संपादित करें', 'Editar'
    ],
    'community.simple.noSource': [
      'No source available', '暂无来源', '出典なし', 'Aucune source disponible', '출처 없음', 'Sem fonte disponível', 'Keine Quelle verfügbar', 'कोई स्रोत उपलब्ध नहीं', 'Sin fuente disponible'
    ],
    'community.simple.geometry': [
      'Boundary tools', '边界工具', '境界ツール', 'Outils de limites', '경계 도구', 'Ferramentas de limites', 'Grenzwerkzeuge', 'सीमा उपकरण', 'Herramientas de límites'
    ],
    'community.simple.baselineSource': [
      'Published baseline source', '发布原件来源', '公開原本の出典', 'Source de l’original publié', '게시 원본 출처', 'Fonte do original publicado', 'Quelle des veröffentlichten Originals', 'प्रकाशित मूल का स्रोत', 'Fuente del original publicado'
    ],
    'community.simple.communitySource': [
      'Community source', '社区来源', 'コミュニティ出典', 'Source communautaire', '커뮤니티 출처', 'Fonte comunitária', 'Community-Quelle', 'कम्युनिटी स्रोत', 'Fuente comunitaria'
    ],
    'community.simple.sourceUnavailable': [
      'Source unavailable', '来源不可用', '出典を利用できません', 'Source indisponible', '출처 사용 불가', 'Fonte indisponível', 'Quelle nicht verfügbar', 'स्रोत उपलब्ध नहीं', 'Fuente no disponible'
    ],
    'community.simple.viewSource': [
      'View source', '查看来源', '出典を見る', 'Voir la source', '출처 보기', 'Ver fonte', 'Quelle ansehen', 'स्रोत देखें', 'Ver fuente'
    ],
    'community.simple.viewVersion': [
      'View version', '查看版本', 'バージョンを表示', 'Voir la version', '버전 보기', 'Ver versão', 'Version ansehen', 'संस्करण देखें', 'Ver versión'
    ],
    'community.simple.noSourceLink': [
      'No source link provided', '未提供来源链接', '出典リンクが未入力です', 'Aucun lien source fourni', '출처 링크가 제공되지 않았습니다', 'Nenhum link da fonte fornecido', 'Kein Quellenlink angegeben', 'कोई स्रोत लिंक प्रदान नहीं किया गया', 'No se proporcionó enlace de fuente'
    ],
    'community.simple.recentScope': [
      'Showing {level} · {year}. Change the year or level in the toolbar to see other changes.',
      '当前显示 {level} · {year}。如需查看其他变更，请在工具栏中更改年份或层级。',
      '{level} · {year} を表示中。他の変更を見るには、ツールバーで年またはレベルを変更してください。',
      'Affichage de {level} · {year}. Modifiez l’année ou le niveau dans la barre d’outils pour voir d’autres modifications.',
      '{level} · {year} 표시 중입니다. 다른 변경 내역을 보려면 도구 모음에서 연도 또는 수준을 변경하세요.',
      'Mostrando {level} · {year}. Altere o ano ou o nível na barra de ferramentas para ver outras alterações.',
      '{level} · {year} wird angezeigt. Ändern Sie Jahr oder Ebene in der Werkzeugleiste, um andere Änderungen zu sehen.',
      '{level} · {year} दिखाए जा रहे हैं। अन्य बदलाव देखने के लिए टूलबार में वर्ष या स्तर बदलें।',
      'Mostrando {level} · {year}. Cambie el año o el nivel en la barra de herramientas para ver otros cambios.'
    ],
    'community.simple.history': [
      'History', '历史', '履歴', 'Historique', '기록', 'Histórico', 'Verlauf', 'इतिहास', 'Historial'
    ],
    'community.simple.details': [
      'Details', '详情', '詳細', 'Détails', '상세', 'Detalhes', 'Einzelheiten', 'विवरण', 'Detalles'
    ],
    'community.simple.exitEdit': [
      'Exit editing', '退出编辑', '編集を終了', 'Quitter l’édition', '편집 종료', 'Sair da edição', 'Bearbeitung beenden', 'संपादन से बाहर निकलें', 'Salir de la edición'
    ]
  };
  Object.keys(SIMPLE_COPY).forEach(function (key) { ROWS[key] = SIMPLE_COPY[key]; });

  /* Short labels reuse the existing translations and remain available to both APIs.
     Trimmed to keys confirmed by the final editor-flow/editor-layout/history frontends. */
  var SIMPLE_ROWS = {
    'community.simple.source': 'community.history.source'
  };
  Object.keys(SIMPLE_ROWS).forEach(function (key) { ROWS[key] = ROWS[SIMPLE_ROWS[key]]; });

  /* 兼容别名（前端使用不同命名时在此映射到规范键） */
  var ALIASES = {};

  function own(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function normalizeLang(raw) {
    if (!raw) return '';
    var s = String(raw).toLowerCase().replace(/_/g, '-');
    var base = s.split('-')[0];
    if (base === 'pt') return 'pt';
    return own(LANG_INDEX, base) ? base : '';
  }

  function detectLang() {
    var site = global.GTAMAP_I18N;
    if (site && typeof site.getLang === 'function') {
      try {
        var siteLang = normalizeLang(site.getLang());
        if (siteLang) return siteLang;
      } catch (e) { /* ignore */ }
    }
    try {
      var saved = normalizeLang(global.localStorage && global.localStorage.getItem(STORAGE_KEY));
      if (saved) return saved;
    } catch (e2) { /* private mode */ }
    try {
      var nav = global.navigator || {};
      var list = (nav.languages && nav.languages.length) ? nav.languages
        : [nav.language || nav.userLanguage || ''];
      for (var i = 0; i < list.length; i++) {
        var c = normalizeLang(list[i]);
        if (c) return c;
      }
    } catch (e3) { /* ignore */ }
    return DEFAULT_LANG;
  }

  function canonicalKey(key) {
    if (typeof key !== 'string' || !key) return '';
    if (own(ROWS, key)) return key;
    if (own(ALIASES, key) && own(ROWS, ALIASES[key])) return ALIASES[key];
    return '';
  }

  function hasKey(key) {
    return !!canonicalKey(key);
  }

  function formatString(tpl, params) {
    if (!params || typeof params !== 'object') return String(tpl);
    return String(tpl).replace(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}|\{([A-Za-z0-9_.-]+)\}/g,
      function (match, doubleKey, singleKey) {
        var name = doubleKey || singleKey;
        if (!own(params, name)) return match;
        var value = params[name];
        return (value === undefined || value === null) ? match : String(value);
      });
  }

  /**
   * communityText(key, fallback, params)
   * 返回当前语言的文案；键缺失时依次回退 en → fallback → key。
   */
  function communityText(key, fallback, params) {
    /* 兼容 communityText(key, params) 调用形态 */
    if (fallback && typeof fallback === 'object' && params === undefined) {
      params = fallback;
      fallback = undefined;
    }
    var resolved = canonicalKey(key);
    var text = '';
    if (resolved) {
      var row = ROWS[resolved];
      var idx = LANG_INDEX[detectLang()];
      if (idx === undefined) idx = 0;
      text = row[idx] || row[0] || '';
    }
    if (!text) {
      if (typeof fallback === 'string' && fallback) text = fallback;
      else if (resolved) text = ROWS[resolved][0] || key;
      else text = (typeof key === 'string') ? key : '';
    }
    return formatString(text, params);
  }

  function apply(root) {
    if (typeof document === 'undefined' || !document) return;
    root = root || document;
    if (!root.querySelectorAll) return;

    var list = [];
    var i;
    if (root.nodeType === 1) {
      if (root.hasAttribute('data-community-i18n') ||
          root.hasAttribute('data-community-i18n-html') ||
          root.hasAttribute('data-community-i18n-attr')) list.push(root);
    }
    var descendants = root.querySelectorAll('[data-community-i18n],[data-community-i18n-html],[data-community-i18n-attr]');
    for (i = 0; i < descendants.length; i++) list.push(descendants[i]);
    for (i = 0; i < list.length; i++) {
      var el = list[i];
      if (el.hasAttribute('data-community-i18n')) {
        var key = el.getAttribute('data-community-i18n');
        if (key) {
          var fb = el.getAttribute('data-community-i18n-fallback') || el.getAttribute('data-community-i18n-en') || '';
          if (hasKey(key) || fb) el.textContent = communityText(key, fb);
        }
      }
      if (el.hasAttribute('data-community-i18n-html')) {
        var hkey = el.getAttribute('data-community-i18n-html');
        if (hkey) {
          var hfb = el.getAttribute('data-community-i18n-html-fallback') || el.getAttribute('data-community-i18n-html-en') || '';
          if (hasKey(hkey) || hfb) el.innerHTML = communityText(hkey, hfb);
        }
      }
      if (el.hasAttribute('data-community-i18n-attr')) {
        var spec = el.getAttribute('data-community-i18n-attr') || '';
        var specRe = /([\w-]+)\s*:\s*([\w.\-]+)/g;
        var m;
        while ((m = specRe.exec(spec))) {
          if (hasKey(m[2])) el.setAttribute(m[1], communityText(m[2]));
        }
      }
    }
  }

  function initObserver() {
    if (typeof document === 'undefined' || !document.body || !global.MutationObserver) return;
    try {
      var obs = new global.MutationObserver(function (records) {
        for (var ri = 0; ri < records.length; ri++) {
          var added = records[ri].addedNodes;
          for (var ai = 0; ai < added.length; ai++) {
            var node = added[ai];
            if (node.nodeType !== 1) continue;
            if (!node.hasAttribute) continue;
            if (node.matches && node.matches('[data-community-i18n],[data-community-i18n-html],[data-community-i18n-attr]') ||
                (node.querySelector && node.querySelector('[data-community-i18n],[data-community-i18n-html],[data-community-i18n-attr]'))) {
              apply(node);
            }
          }
        }
      });
      obs.observe(document.body, { childList: true, subtree: true });
    } catch (e) { /* observer unavailable */ }
  }

  function mergeIntoSite() {
    var site = global.GTAMAP_I18N;
    if (!site || !site.packs) return;
    for (var li = 0; li < LANGS.length; li++) {
      var code = LANGS[li];
      var pack = site.packs[code];
      if (!pack) continue;
      var keys = Object.keys(ROWS);
      for (var ki = 0; ki < keys.length; ki++) {
        var key = keys[ki];
        if (pack[key] === undefined && ROWS[key][li]) pack[key] = ROWS[key][li];
      }
    }
  }

  function emitCommunityLangChange() {
    if (typeof document === 'undefined' || !document.dispatchEvent) return;
    var lang = detectLang();
    var ev;
    try {
      ev = new global.CustomEvent('community:langchange', { detail: { lang: lang } });
    } catch (e) {
      try {
        ev = document.createEvent('Event');
        ev.initEvent('community:langchange', true, true);
        ev.detail = { lang: lang };
      } catch (e2) { return; }
    }
    document.dispatchEvent(ev);
  }

  function onLangChange(fn) {
    if (typeof document === 'undefined' || !document.addEventListener || typeof fn !== 'function') return;
    document.addEventListener('gtamap:langchange', fn);
  }

  /* i18n.js 的自动翻译会把文本恰为 "Level"/"Year" 的 .cm-ctrl-group
     整体 textContent 覆盖，清掉其中 #cm-level-label / #cm-level-seg 等节点。
     在保持 i18n.js 原样的前提下，脚本执行时快照并在 DOMContentLoaded
     初始化阶段（community.js boot 之前）修复被覆盖的控件容器。 */
  var PROTECTED_CTRL_GROUPS = [];
  function snapshotCtrlGroups() {
    if (typeof document === 'undefined' || !document.querySelectorAll) return;
    try {
      var groups = document.querySelectorAll('.cm-ctrl-group');
      for (var i = 0; i < groups.length; i++) {
        var g = groups[i];
        if (g.querySelector && g.querySelector('[data-community-i18n],[data-community-i18n-attr]')) {
          PROTECTED_CTRL_GROUPS.push({ el: g, html: g.innerHTML });
        }
      }
    } catch (e) { /* ignore */ }
  }
  function restoreCtrlGroups() {
    if (!PROTECTED_CTRL_GROUPS.length) return;
    for (var i = 0; i < PROTECTED_CTRL_GROUPS.length; i++) {
      var entry = PROTECTED_CTRL_GROUPS[i];
      var el = entry.el;
      if (!el || !el.parentNode) continue;
      if (!el.querySelector('.cm-ctrl-label, .cm-seg')) {
        el.innerHTML = entry.html;
        if (el.hasAttribute('data-i18n')) el.removeAttribute('data-i18n');
        if (el.hasAttribute('data-i18n-html')) el.removeAttribute('data-i18n-html');
        if (el.hasAttribute('data-i18n-auto')) el.removeAttribute('data-i18n-auto');
      }
    }
  }

  function init() {
    restoreCtrlGroups();
    mergeIntoSite();
    apply(document);
    initObserver();
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('gtamap:langchange', function () {
        restoreCtrlGroups();
        apply(document);
        emitCommunityLangChange();
      });
    }
  }

  if (typeof document !== 'undefined' && document) {
    snapshotCtrlGroups();
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init);
    } else {
      init();
    }
    /* 若本脚本先于 i18n.js 执行，延迟再合并并重绘一次 */
    try {
      global.setTimeout(function () { restoreCtrlGroups(); mergeIntoSite(); apply(document); }, 0);
    } catch (e) { /* ignore */ }
  }

  if (global.GTAMAP_I18N) mergeIntoSite();

  var API = {
    LANGS: LANGS.slice(),
    DEFAULT_LANG: DEFAULT_LANG,
    t: communityText,
    text: communityText,
    getLang: detectLang,
    hasKey: hasKey,
    keys: function () { return Object.keys(ROWS); },
    rows: ROWS,
    aliases: ALIASES,
    apply: apply,
    refresh: function () { apply(typeof document !== 'undefined' ? document : null); },
    onLangChange: onLangChange,
    mergeIntoSite: mergeIntoSite
  };

  global.GTAMAP_COMMUNITY_I18N = API;
  global.communityText = communityText;

})(typeof window !== 'undefined' ? window : this);
