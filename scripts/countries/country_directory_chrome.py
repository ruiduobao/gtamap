# Static site header/footer markup for the localized country/territory directory.
# Directory-specific helper: the directory pages need the same main navigation
# and compact footer as the rest of the site in all nine locales. General
# theme/menu/language-select behavior stays in the shared site scripts; this
# module only emits server-localized links and relies on country-directory.css
# for the responsive directory header layout.
from __future__ import annotations

from html import escape

CHROME = {
  "en": {
    "common.skip": "Skip to main content",
    "common.nav.aria": "Main navigation",
    "footer.tagline": "Global multi-year administrative divisions (2000–2026). Three levels, per-feature provenance, event-driven.",
    "footer.pages": "Pages",
    "footer.data": "Data",
    "footer.docs": "Popular docs",
    "footer.l.home": "Home",
    "footer.l.download": "Download data",
    "footer.l.map": "Map explorer",
    "footer.l.docs": "Documentation",
    "footer.l.about": "About the project",
    "footer.l.feedback": "Feedback & corrections",
    "footer.l.contact": "Report an issue / data correction",
    "footer.l.global": "Global anchor-year packages",
    "footer.l.countries": "Download by country",
    "footer.l.events": "Event library",
    "footer.l.citation": "How to cite",
    "footer.l.license": "Licence",
    "footer.l.gettingStarted": "5-minute quick start",
    "footer.l.glossary": "Glossary",
    "footer.l.faq": "FAQ",
    "footer.bottom.credits": "Credits: national statistical and mapping agencies, UN OCHA, GADM and OpenStreetMap contributors",
    "footer.bottom.license.site": "Project content &amp; code <a href=\"https://creativecommons.org/licenses/by/4.0/\" rel=\"license\">CC BY 4.0</a> · third-party data and geometry retain their source terms (GADM non-commercial; OSM ODbL)",
    "simple.nav.map": "Map",
    "simple.nav.download": "Download",
    "simple.nav.edit": "Edit",
    "simple.nav.changes": "Changes",
    "simple.nav.more": "More",
    "simple.nav.api": "API",
    "simple.home.brandFixed": "GTAMAP",
    "download.wizard.title": "Which file should I get?"
  },
  "zh": {
    "common.skip": "跳到主要内容",
    "common.nav.aria": "主导航",
    "footer.tagline": "全球多年度行政区划数据集（2000–2026）。三级边界、逐要素溯源、事件驱动。",
    "footer.pages": "页面",
    "footer.data": "数据",
    "footer.docs": "热门文档",
    "footer.l.home": "首页",
    "footer.l.download": "数据下载",
    "footer.l.map": "地图浏览",
    "footer.l.docs": "文档中心",
    "footer.l.about": "关于项目",
    "footer.l.feedback": "反馈与纠错",
    "footer.l.contact": "问题反馈 / 数据纠错",
    "footer.l.global": "全球锚点年包",
    "footer.l.countries": "按国家下载",
    "footer.l.events": "事件库",
    "footer.l.citation": "引用方式",
    "footer.l.license": "许可协议",
    "footer.l.gettingStarted": "5 分钟上手",
    "footer.l.glossary": "术语表",
    "footer.l.faq": "常见问题",
    "footer.bottom.credits": "致谢：各国统计与测绘机构、UN OCHA、GADM、OpenStreetMap 贡献者",
    "footer.bottom.license.site": "项目原创内容与代码 <a href=\"https://creativecommons.org/licenses/by/4.0/\" rel=\"license\">CC BY 4.0</a> · 第三方数据与几何保留来源条款（GADM 非商业；OSM ODbL）",
    "simple.nav.map": "地图",
    "simple.nav.download": "下载",
    "simple.nav.edit": "编辑",
    "simple.nav.changes": "变更",
    "simple.nav.more": "更多",
    "simple.nav.api": "API",
    "simple.home.brandFixed": "GTAMAP",
    "download.wizard.title": "我该下哪个？"
  },
  "ja": {
    "common.skip": "本文へスキップ",
    "common.nav.aria": "メインナビゲーション",
    "footer.tagline": "世界多年次行政区画データセット（2000–2026）。3 階層、フィーチャー単位の出典追跡、イベント駆動。",
    "footer.pages": "ページ",
    "footer.data": "データ",
    "footer.docs": "よく使うドキュメント",
    "footer.l.home": "ホーム",
    "footer.l.download": "データダウンロード",
    "footer.l.map": "地図ビューア",
    "footer.l.docs": "ドキュメント",
    "footer.l.about": "プロジェクトについて",
    "footer.l.feedback": "フィードバックと修正",
    "footer.l.contact": "不具合報告 / データ修正",
    "footer.l.global": "世界基準年パッケージ",
    "footer.l.countries": "国別ダウンロード",
    "footer.l.events": "イベントライブラリ",
    "footer.l.citation": "引用方法",
    "footer.l.license": "ライセンス",
    "footer.l.gettingStarted": "5 分でわかる使い方",
    "footer.l.glossary": "用語集",
    "footer.l.faq": "よくある質問",
    "footer.bottom.credits": "謝辞：各国の統計・地図機関、UN OCHA、GADM、OpenStreetMapの貢献者",
    "footer.bottom.license.site": "プロジェクト独自のコンテンツとコード <a href=\"https://creativecommons.org/licenses/by/4.0/\" rel=\"license\">CC BY 4.0</a> · 第三者データと形状は出典条件を保持（GADM 非商業、OSM ODbL）",
    "simple.nav.map": "地図",
    "simple.nav.download": "ダウンロード",
    "simple.nav.edit": "編集",
    "simple.nav.changes": "変更",
    "simple.nav.more": "その他",
    "simple.nav.api": "API",
    "simple.home.brandFixed": "GTAMAP",
    "download.wizard.title": "どれをダウンロードすべき？"
  },
  "fr": {
    "common.skip": "Aller au contenu principal",
    "common.nav.aria": "Navigation principale",
    "footer.tagline": "Divisions administratives mondiales pluriannuelles (2000–2026). Trois niveaux, traçabilité par entité, piloté par les événements.",
    "footer.pages": "Pages",
    "footer.data": "Données",
    "footer.docs": "Documents populaires",
    "footer.l.home": "Accueil",
    "footer.l.download": "Télécharger les données",
    "footer.l.map": "Explorateur cartographique",
    "footer.l.docs": "Documentation",
    "footer.l.about": "À propos du projet",
    "footer.l.feedback": "Retours et corrections",
    "footer.l.contact": "Signaler un problème / corriger une donnée",
    "footer.l.global": "Paquets des années de référence",
    "footer.l.countries": "Télécharger par pays",
    "footer.l.events": "Bibliothèque d’événements",
    "footer.l.citation": "Comment citer",
    "footer.l.license": "Licence",
    "footer.l.gettingStarted": "Prise en main en 5 minutes",
    "footer.l.glossary": "Glossaire",
    "footer.l.faq": "FAQ",
    "footer.bottom.credits": "Crédits : organismes nationaux de statistique et de cartographie, UN OCHA, GADM et contributeurs d’OpenStreetMap",
    "footer.bottom.license.site": "Contenus et code du projet <a href=\"https://creativecommons.org/licenses/by/4.0/\" rel=\"license\">CC BY 4.0</a> · données et géométries tierces selon leurs conditions (GADM non commercial ; OSM ODbL)",
    "simple.nav.map": "Carte",
    "simple.nav.download": "Télécharger",
    "simple.nav.edit": "Modifier",
    "simple.nav.changes": "Modifications",
    "simple.nav.more": "Plus",
    "simple.nav.api": "API",
    "simple.home.brandFixed": "GTAMAP",
    "download.wizard.title": "Quel fichier choisir ?"
  },
  "ko": {
    "common.skip": "본문으로 건너뛰기",
    "common.nav.aria": "주요 내비게이션",
    "footer.tagline": "전 세계 다년도 행정구역 데이터셋(2000–2026). 3단계 경계, 피처별 출처 추적, 이벤트 기반.",
    "footer.pages": "페이지",
    "footer.data": "데이터",
    "footer.docs": "많이 보는 문서",
    "footer.l.home": "홈",
    "footer.l.download": "데이터 다운로드",
    "footer.l.map": "지도 뷰어",
    "footer.l.docs": "문서",
    "footer.l.about": "프로젝트 소개",
    "footer.l.feedback": "피드백 및 정정",
    "footer.l.contact": "문제 신고 / 데이터 정정",
    "footer.l.global": "전 세계 기준연도 패키지",
    "footer.l.countries": "국가별 다운로드",
    "footer.l.events": "이벤트 라이브러리",
    "footer.l.citation": "인용 방법",
    "footer.l.license": "라이선스",
    "footer.l.gettingStarted": "5분 빠른 시작",
    "footer.l.glossary": "용어집",
    "footer.l.faq": "자주 묻는 질문",
    "footer.bottom.credits": "감사: 각국 통계·지도 기관, UN OCHA, GADM, OpenStreetMap 기여자",
    "footer.bottom.license.site": "프로젝트 자체 콘텐츠·코드 <a href=\"https://creativecommons.org/licenses/by/4.0/\" rel=\"license\">CC BY 4.0</a> · 제3자 데이터·지오메트리는 출처 조건 유지(GADM 비상업, OSM ODbL)",
    "simple.nav.map": "지도",
    "simple.nav.download": "다운로드",
    "simple.nav.edit": "편집",
    "simple.nav.changes": "변경",
    "simple.nav.more": "더보기",
    "simple.nav.api": "API",
    "simple.home.brandFixed": "GTAMAP",
    "download.wizard.title": "무엇을 받아야 하나요?"
  },
  "pt": {
    "common.skip": "Ir para o conteúdo principal",
    "common.nav.aria": "Navegação principal",
    "footer.tagline": "Divisões administrativas globais plurianuais (2000–2026). Três níveis, rastreabilidade por feição, orientado a eventos.",
    "footer.pages": "Páginas",
    "footer.data": "Dados",
    "footer.docs": "Documentos populares",
    "footer.l.home": "Início",
    "footer.l.download": "Baixar dados",
    "footer.l.map": "Explorador de mapas",
    "footer.l.docs": "Documentação",
    "footer.l.about": "Sobre o projeto",
    "footer.l.feedback": "Comentários e correções",
    "footer.l.contact": "Relatar um problema / corrigir dados",
    "footer.l.global": "Pacotes de anos-âncora globais",
    "footer.l.countries": "Baixar por país",
    "footer.l.events": "Biblioteca de eventos",
    "footer.l.citation": "Como citar",
    "footer.l.license": "Licença",
    "footer.l.gettingStarted": "Primeiros passos em 5 minutos",
    "footer.l.glossary": "Glossário",
    "footer.l.faq": "Perguntas frequentes",
    "footer.bottom.credits": "Créditos: órgãos nacionais de estatística e cartografia, UN OCHA, GADM e colaboradores do OpenStreetMap",
    "footer.bottom.license.site": "Conteúdo e código do projeto <a href=\"https://creativecommons.org/licenses/by/4.0/\" rel=\"license\">CC BY 4.0</a> · dados e geometria de terceiros mantêm os termos da fonte (GADM não comercial; OSM ODbL)",
    "simple.nav.map": "Mapa",
    "simple.nav.download": "Baixar",
    "simple.nav.edit": "Editar",
    "simple.nav.changes": "Alterações",
    "simple.nav.more": "Mais",
    "simple.nav.api": "API",
    "simple.home.brandFixed": "GTAMAP",
    "download.wizard.title": "Que ficheiro devo escolher?"
  },
  "de": {
    "common.skip": "Zum Hauptinhalt springen",
    "common.nav.aria": "Hauptnavigation",
    "footer.tagline": "Globale mehrjährige administrative Gliederungen (2000–2026). Drei Ebenen, Nachvollziehbarkeit je Objekt, ereignisbasiert.",
    "footer.pages": "Seiten",
    "footer.data": "Daten",
    "footer.docs": "Beliebte Dokumente",
    "footer.l.home": "Startseite",
    "footer.l.download": "Daten herunterladen",
    "footer.l.map": "Kartenexplorer",
    "footer.l.docs": "Dokumentation",
    "footer.l.about": "Über das Projekt",
    "footer.l.feedback": "Feedback und Korrekturen",
    "footer.l.contact": "Problem melden / Daten korrigieren",
    "footer.l.global": "Globale Ankerjahr-Pakete",
    "footer.l.countries": "Download nach Land",
    "footer.l.events": "Ereignisbibliothek",
    "footer.l.citation": "Zitierweise",
    "footer.l.license": "Lizenz",
    "footer.l.gettingStarted": "Schnellstart in 5 Minuten",
    "footer.l.glossary": "Glossar",
    "footer.l.faq": "FAQ",
    "footer.bottom.credits": "Danksagung: nationale Statistik- und Kartierungsstellen, UN OCHA, GADM und Mitwirkende von OpenStreetMap",
    "footer.bottom.license.site": "Projektinhalte und -code <a href=\"https://creativecommons.org/licenses/by/4.0/\" rel=\"license\">CC BY 4.0</a> · Daten und Geometrie Dritter nach Quellbedingungen (GADM nicht-kommerziell; OSM ODbL)",
    "simple.nav.map": "Karte",
    "simple.nav.download": "Download",
    "simple.nav.edit": "Bearbeiten",
    "simple.nav.changes": "Änderungen",
    "simple.nav.more": "Mehr",
    "simple.nav.api": "API",
    "simple.home.brandFixed": "GTAMAP",
    "download.wizard.title": "Welche Datei brauche ich?"
  },
  "hi": {
    "common.skip": "मुख्य सामग्री पर जाएँ",
    "common.nav.aria": "मुख्य नेविगेशन",
    "footer.tagline": "वैश्विक बहुवर्षीय प्रशासनिक प्रभाग (2000–2026)। तीन स्तर, प्रत्येक फ़ीचर की स्रोत-ट्रेसिंग, घटना-आधारित।",
    "footer.pages": "पृष्ठ",
    "footer.data": "डेटा",
    "footer.docs": "लोकप्रिय दस्तावेज़",
    "footer.l.home": "मुखपृष्ठ",
    "footer.l.download": "डेटा डाउनलोड",
    "footer.l.map": "मानचित्र अन्वेषक",
    "footer.l.docs": "दस्तावेज़",
    "footer.l.about": "परियोजना के बारे में",
    "footer.l.feedback": "प्रतिक्रिया और सुधार",
    "footer.l.contact": "समस्या बताएँ / डेटा सुधार",
    "footer.l.global": "वैश्विक आधार वर्ष पैकेज",
    "footer.l.countries": "देश के अनुसार डाउनलोड",
    "footer.l.events": "घटना संग्रह",
    "footer.l.citation": "उद्धरण कैसे दें",
    "footer.l.license": "लाइसेंस",
    "footer.l.gettingStarted": "5 मिनट में शुरुआत",
    "footer.l.glossary": "शब्दावली",
    "footer.l.faq": "सामान्य प्रश्न",
    "footer.bottom.credits": "आभार: राष्ट्रीय सांख्यिकी और मानचित्रण एजेंसियाँ, UN OCHA, GADM और OpenStreetMap योगदानकर्ता",
    "footer.bottom.license.site": "परियोजना की मूल सामग्री व कोड <a href=\"https://creativecommons.org/licenses/by/4.0/\" rel=\"license\">CC BY 4.0</a> · तृतीय-पक्ष डेटा व ज्यामिति स्रोत शर्तें बनाए रखते हैं (GADM गैर-व्यावसायिक; OSM ODbL)",
    "simple.nav.map": "मानचित्र",
    "simple.nav.download": "डाउनलोड",
    "simple.nav.edit": "संपादित करें",
    "simple.nav.changes": "बदलाव",
    "simple.nav.more": "और",
    "simple.nav.api": "API",
    "simple.home.brandFixed": "GTAMAP",
    "download.wizard.title": "मुझे कौन-सी फ़ाइल लेनी चाहिए?"
  },
  "es": {
    "common.skip": "Saltar al contenido principal",
    "common.nav.aria": "Navegación principal",
    "footer.tagline": "Divisiones administrativas mundiales plurianuales (2000–2026). Tres niveles, procedencia por entidad, basadas en eventos.",
    "footer.pages": "Páginas",
    "footer.data": "Datos",
    "footer.docs": "Documentos populares",
    "footer.l.home": "Inicio",
    "footer.l.download": "Descargar datos",
    "footer.l.map": "Explorador de mapas",
    "footer.l.docs": "Documentación",
    "footer.l.about": "Acerca del proyecto",
    "footer.l.feedback": "Comentarios y correcciones",
    "footer.l.contact": "Informar de un problema / corrección de datos",
    "footer.l.global": "Paquetes mundiales por año ancla",
    "footer.l.countries": "Descargar por país",
    "footer.l.events": "Biblioteca de eventos",
    "footer.l.citation": "Cómo citar",
    "footer.l.license": "Licencia",
    "footer.l.gettingStarted": "Inicio rápido en 5 minutos",
    "footer.l.glossary": "Glosario",
    "footer.l.faq": "Preguntas frecuentes",
    "footer.bottom.credits": "Créditos: organismos nacionales de estadística y cartografía, UN OCHA, GADM y colaboradores de OpenStreetMap",
    "footer.bottom.license.site": "Contenido y código del proyecto <a href=\"https://creativecommons.org/licenses/by/4.0/\" rel=\"license\">CC BY 4.0</a> · datos y geometría de terceros conservan los términos de su fuente (GADM no comercial; OSM ODbL)",
    "simple.nav.map": "Mapa",
    "simple.nav.download": "Descargar",
    "simple.nav.edit": "Editar",
    "simple.nav.changes": "Cambios",
    "simple.nav.more": "Más",
    "simple.nav.api": "API",
    "simple.home.brandFixed": "GTAMAP",
    "download.wizard.title": "¿Qué archivo debería descargar?"
  }
}

GITHUB_SVG = (
    '<svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true" focusable="false">'
    '<path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 '
    '0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53'
    '.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 '
    '0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 '
    '2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 '
    '3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.012 8.012 0 0 0 16 8c0-4.42-3.58-8-8-8z">'
    '</path></svg>'
)


def _e(value) -> str:
    return escape(str(value), quote=True)


def render_header(locale: str) -> str:
    # Return the skip link and shared main navigation for one directory locale.
    if locale not in CHROME:
        raise ValueError("unsupported directory chrome locale: {}".format(locale))
    c = CHROME[locale]
    return (
        '<a class="skip-link" href="#main">{skip}</a>\n'
        '<header class="site-header">\n'
        '  <div class="container">\n'
        '    <a class="site-brand" href="/"><span class="brand-mark" aria-hidden="true">GT</span>'
        ' <span>{brand}</span></a>\n'
        '    <nav class="site-nav" id="site-nav" aria-label="{nav_aria}">\n'
        '      <a class="nav-link" href="/map.html">{map}</a>\n'
        '      <a class="nav-link" href="/download.html">{download}</a>\n'
        '      <a class="nav-link" href="/community.html?year=2025&amp;level=adm0">{edit}</a>\n'
        '      <a class="nav-link" href="/community.html#changes">{changes}</a>\n'
        '      <details class="nav-more">\n'
        '        <summary class="nav-link">{more}</summary>\n'
        '        <div class="nav-more-menu">\n'
        '          <a class="nav-link" href="/docs.html">{docs}</a>\n'
        '          <a class="nav-link" href="/about.html">{about}</a>\n'
        '          <a class="nav-link" href="/feedback.html">{feedback}</a>\n'
        '          <a class="nav-link" href="/api">{api}</a>\n'
        '        </div>\n'
        '      </details>\n'
        '      <a class="nav-link github-link" href="https://github.com/ruiduobao/gtamap" '
        'target="_blank" rel="noopener noreferrer" aria-label="GTAmap on GitHub" '
        'title="GTAmap on GitHub">{github}</a>\n'
        '    </nav>\n'
        '  </div>\n'
        '</header>'
    ).format(
        skip=_e(c["common.skip"]), brand=_e(c["simple.home.brandFixed"]),
        nav_aria=_e(c["common.nav.aria"]), map=_e(c["simple.nav.map"]),
        download=_e(c["simple.nav.download"]), edit=_e(c["simple.nav.edit"]),
        changes=_e(c["simple.nav.changes"]), more=_e(c["simple.nav.more"]),
        docs=_e(c["footer.l.docs"]), about=_e(c["footer.l.about"]),
        feedback=_e(c["footer.l.feedback"]), api=_e(c["simple.nav.api"]),
        github=GITHUB_SVG,
    )


def render_footer(locale: str) -> str:
    # Return the shared compact footer for one directory locale.
    if locale not in CHROME:
        raise ValueError("unsupported directory chrome locale: {}".format(locale))
    c = CHROME[locale]
    return (
        '<footer class="site-footer footer-compact">\n'
        '  <div class="container">\n'
        '    <details class="footer-disclosure">\n'
        '      <summary>{more}</summary>\n'
        '      <div class="footer-grid">\n'
        '        <div class="footer-col">\n'
        '          <h3>{brand}</h3>\n'
        '          <p>{tagline}</p>\n'
        '          <div class="footer-cite">GTAmap Project (2026). GTAmap v1.1: Global Multi-year Administrative Divisions Dataset (2000–2026) [Data set].</div>\n'
        '        </div>\n'
        '        <div class="footer-col">\n'
        '          <h3>{pages}</h3>\n'
        '          <ul>\n'
        '            <li><a href="/">{home}</a></li>\n'
        '            <li><a href="/download.html">{download}</a></li>\n'
        '            <li><a href="/map.html">{map}</a></li>\n'
        '            <li><a href="/docs.html">{docs}</a></li>\n'
        '            <li><a href="/about.html">{about}</a></li>\n'
        '            <li><a href="/feedback.html">{feedback}</a></li>\n'
        '          </ul>\n'
        '        </div>\n'
        '        <div class="footer-col">\n'
        '          <h3>{data}</h3>\n'
        '          <ul>\n'
        '            <li><a href="/download.html#global">{global_pkg}</a></li>\n'
        '            <li><a href="/download.html#countries">{countries}</a></li>\n'
        '            <li><a href="/download.html#events">{events}</a></li>\n'
        '            <li><a href="/download.html#citation">{citation}</a></li>\n'
        '            <li><a href="/download.html#license">{license}</a></li>\n'
        '          </ul>\n'
        '        </div>\n'
        '        <div class="footer-col">\n'
        '          <h3>{popular}</h3>\n'
        '          <ul>\n'
        '            <li><a href="/download.html#wizard">{wizard}</a></li>\n'
        '            <li><a href="/docs.html?doc=getting-started">{getting_started}</a></li>\n'
        '            <li><a href="/docs.html?doc=glossary">{glossary}</a></li>\n'
        '            <li><a href="/docs.html?doc=faq">{faq}</a></li>\n'
        '            <li><a href="/feedback.html">{contact}</a></li>\n'
        '          </ul>\n'
        '        </div>\n'
        '      </div>\n'
        '    </details>\n'
        '    <div class="footer-bottom">\n'
        '      <span>© <span data-year="">2026</span> GTAmap Project · <span>{license_site}</span></span>\n'
        '      <span>{credits}</span>\n'
        '    </div>\n'
        '  </div>\n'
        '</footer>'
    ).format(
        more=_e(c["simple.nav.more"]), brand=_e(c["simple.home.brandFixed"]),
        tagline=_e(c["footer.tagline"]), pages=_e(c["footer.pages"]),
        home=_e(c["footer.l.home"]), download=_e(c["footer.l.download"]),
        map=_e(c["footer.l.map"]), docs=_e(c["footer.l.docs"]),
        about=_e(c["footer.l.about"]), feedback=_e(c["footer.l.feedback"]),
        data=_e(c["footer.data"]), global_pkg=_e(c["footer.l.global"]),
        countries=_e(c["footer.l.countries"]), events=_e(c["footer.l.events"]),
        citation=_e(c["footer.l.citation"]), license=_e(c["footer.l.license"]),
        popular=_e(c["footer.docs"]), wizard=_e(c["download.wizard.title"]),
        getting_started=_e(c["footer.l.gettingStarted"]), glossary=_e(c["footer.l.glossary"]),
        faq=_e(c["footer.l.faq"]), contact=_e(c["footer.l.contact"]),
        license_site=c["footer.bottom.license.site"], credits=_e(c["footer.bottom.credits"]),
    )
