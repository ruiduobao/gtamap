"""Render a static GTAmap country or territory dataset page for one locale."""

import html
import json
import re
from urllib.parse import urlsplit

from country_i18n import (HTML_LANG, LANGS, LANG_NAMES, LICENSE_NAME, LICENSE_URL, SITE, UI,
                          YEAR_PROVENANCE_PATH, directory_url, page_url)
from country_names import display_lang as localized_lang
from country_names import display_name as localized_name
from source_terms_i18n import localize_license, localize_name


# Extra labels introduced by the M3 country-page layout.  Kept here so the
# existing API/i18n contract in country_i18n.py remains byte-stable.
EXTRA_UI = {
    "en": {
        "map": "Map",
        "map_year": "Map {year}",
        "download_level": "ADM{level} GeoParquet · {size} bytes",
        "full_layer_only": "Full-layer GeoParquet only; no per-year geometry index",
        "span_no_gap": "{level}: {start}–{end} ({count} years); no missing years within span",
        "span_with_gap": "{level}: {start}–{end} ({count} years); missing within span: {years}",
        "zero_span": "{level}: file present; 0 rows; no package snapshot years",
        "no_file_span": "{level}: no file; no package snapshot years",
        "coverage_csv": "Country coverage CSV",
        "provenance_csv": "Country provenance CSV",
        "source_csv": "Country source-terms CSV",
        "package_notes": "Package notes",
        "package_notes_json": "Package notes JSON",
        "revision_heading": "Revision release",
        "revision_status": "Status: {status} ({date})",
        "revision_original": "Original frozen v1.1 package",
        "revision_revised_zip": "Revised package ZIP ({size} bytes)",
        "revision_adm1_layer": "Standalone revised ADM1 GeoParquet ({size} bytes)",
        "revision_manifest": "Release manifest (JSON)",
        "revision_notes": "Release notes",
        "revision_scope": "{release_id}: levels {levels}; {years} snapshot years; rows ADM0 {r0} / ADM1 {r1} / ADM2 {r2}; changed member {changed}; standalone ADM1 layer is byte-identical to the revised ZIP member.",
        "revision_fix": "ADM1 geometry fix: {changed} of {rows} rows changed to polygonal types; {unchanged} rows unchanged.",
        "revision_preview_note": "Exact-year preview links below refer only to the frozen original v1.1 raw-geometry index; old offsets do not apply to the revised ZIP or standalone ADM1 layer.",
        "revision_suffix": "SHA-256: {sha}",
        "year_index_aria": "{year}: exact-year raw-geometry index JSON (not a map preview or single-year GeoParquet)",
        "year_index_note": "Year links point to the exact-year raw-geometry index JSON (geometry index only); they are not map previews or single-year GeoParquet files.",
    },
    "zh": {
        "map": "地图",
        "map_year": "地图 {year}",
        "download_level": "ADM{level} GeoParquet · {size} 字节",
        "full_layer_only": "仅提供全层 GeoParquet；没有逐年几何索引",
        "span_no_gap": "{level}：{start}–{end}（{count} 年）；区间内无缺年",
        "span_with_gap": "{level}：{start}–{end}（{count} 年）；区间内缺年：{years}",
        "zero_span": "{level}：存在文件；0 行；无包快照年份",
        "no_file_span": "{level}：无文件；无包快照年份",
        "coverage_csv": "国别覆盖范围 CSV",
        "provenance_csv": "国别年份出处 CSV",
        "source_csv": "国别来源条款 CSV",
        "package_notes": "包说明",
        "package_notes_json": "包说明 JSON",
        "revision_heading": "修订发布",
        "revision_status": "状态：{status}（{date}）",
        "revision_original": "原版冻结 v1.1 包",
        "revision_revised_zip": "修订包 ZIP（{size} 字节）",
        "revision_adm1_layer": "独立修订 ADM1 GeoParquet（{size} 字节）",
        "revision_manifest": "发布清单（JSON）",
        "revision_notes": "发布说明",
        "revision_scope": "{release_id}：层级 {levels}；{years} 个快照年；行数 ADM0 {r0} / ADM1 {r1} / ADM2 {r2}；变更成员 {changed}；独立 ADM1 层与修订 ZIP 成员字节一致。",
        "revision_fix": "ADM1 几何修正：{rows} 行中 {changed} 行改为多边形类型，{unchanged} 行未变。",
        "revision_preview_note": "下方逐年预览链接仅对应原版冻结 v1.1 的 raw-geometry 索引；旧偏移量不适用于修订 ZIP 或独立 ADM1 层。",
        "revision_suffix": "SHA-256：{sha}",
        "year_index_aria": "{year} 年精确年度原始几何索引 JSON（不是地图预览，也不是单年 GeoParquet）",
        "year_index_note": "年份链接指向精确年度原始几何索引 JSON（仅几何索引）；它们不是地图预览，也不是单年 GeoParquet 文件。",
    },
    "ja": {
        "map": "地図",
        "map_year": "地図 {year}",
        "download_level": "ADM{level} GeoParquet · {size} バイト",
        "full_layer_only": "全レイヤ GeoParquet のみ。年別ジオメトリ索引はありません",
        "span_no_gap": "{level}：{start}–{end}（{count} 年）。期間内の欠損年なし",
        "span_with_gap": "{level}：{start}–{end}（{count} 年）。期間内の欠損年：{years}",
        "zero_span": "{level}：ファイルあり、0 行、パッケージスナップショット年なし",
        "no_file_span": "{level}：ファイルなし、パッケージスナップショット年なし",
        "coverage_csv": "国別カバレッジ CSV",
        "provenance_csv": "国別年別出典 CSV",
        "source_csv": "国別出典条件 CSV",
        "package_notes": "パッケージノート",
        "package_notes_json": "パッケージノート JSON",
        "revision_heading": "改訂リリース",
        "revision_status": "状態：{status}（{date}）",
        "revision_original": "凍結済み原版 v1.1 パッケージ",
        "revision_revised_zip": "改訂パッケージ ZIP（{size} バイト）",
        "revision_adm1_layer": "独立改訂 ADM1 GeoParquet（{size} バイト）",
        "revision_manifest": "リリースマニフェスト（JSON）",
        "revision_notes": "リリースノート",
        "revision_scope": "{release_id}：レベル {levels}、{years} スナップショット年、行数 ADM0 {r0} / ADM1 {r1} / ADM2 {r2}、変更メンバー {changed}、独立 ADM1 レイヤーは改訂 ZIP メンバーとバイト一致。",
        "revision_fix": "ADM1 幾何修正：{rows} 行のうち {changed} 行をポリゴン型に変更、{unchanged} 行は不変。",
        "revision_preview_note": "下表の年別プレビューリンクは凍結済み原版 v1.1 の raw-geometry 索引のみに対応し、旧オフセットは改訂 ZIP や独立 ADM1 レイヤーには適用されません。",
        "revision_suffix": "SHA-256：{sha}",
        "year_index_aria": "{year} 年の年別 raw-geometry 索引 JSON（地図プレビューや単年 GeoParquet ではありません）",
        "year_index_note": "年のリンクは年別 raw-geometry 索引 JSON（ジオメトリ索引のみ）を指します。地図プレビューや単年 GeoParquet ではありません。",
    },
    "fr": {
        "map": "Carte",
        "map_year": "Carte {year}",
        "download_level": "ADM{level} GeoParquet · {size} octets",
        "full_layer_only": "GeoParquet de couche complète uniquement ; pas d’index géométrique annuel",
        "span_no_gap": "{level} : {start}–{end} ({count} ans) ; aucune année manquante dans la plage",
        "span_with_gap": "{level} : {start}–{end} ({count} ans) ; années manquantes dans la plage : {years}",
        "zero_span": "{level} : fichier présent ; 0 ligne ; aucune année d’instantané du paquet",
        "no_file_span": "{level} : aucun fichier ; aucune année d’instantané du paquet",
        "coverage_csv": "CSV de couverture par pays",
        "provenance_csv": "CSV de provenance annuelle par pays",
        "source_csv": "CSV des conditions de source du pays",
        "package_notes": "Notes du paquet",
        "package_notes_json": "Notes du paquet JSON",
        "revision_heading": "Publication révisée",
        "revision_status": "Statut : {status} ({date})",
        "revision_original": "Paquet v1.1 original figé",
        "revision_revised_zip": "ZIP du paquet révisé ({size} octets)",
        "revision_adm1_layer": "GeoParquet ADM1 révisé autonome ({size} octets)",
        "revision_manifest": "Manifeste de publication (JSON)",
        "revision_notes": "Notes de publication",
        "revision_scope": "{release_id} : niveaux {levels} ; {years} années d’instantané ; lignes ADM0 {r0} / ADM1 {r1} / ADM2 {r2} ; membre modifié {changed} ; la couche ADM1 autonome est identique octet pour octet au membre du ZIP révisé.",
        "revision_fix": "Correction géométrique ADM1 : {changed} lignes sur {rows} converties en types polygonaux ; {unchanged} lignes inchangées.",
        "revision_preview_note": "Les liens d’aperçu annuel ci-dessous concernent uniquement l’index raw-geometry du paquet v1.1 original figé ; les anciens décalages ne s’appliquent pas au ZIP révisé ni à la couche ADM1 autonome.",
        "revision_suffix": "SHA-256 : {sha}",
        "year_index_aria": "{year} : index JSON raw-geometry de l’année exacte (pas un aperçu cartographique ni un GeoParquet annuel)",
        "year_index_note": "Les liens d’année pointent vers l’index JSON raw-geometry de l’année exacte (index géométrique uniquement) ; ce ne sont ni des aperçus cartographiques ni des fichiers GeoParquet annuels.",
    },
    "ko": {
        "map": "지도",
        "map_year": "지도 {year}",
        "download_level": "ADM{level} GeoParquet · {size}바이트",
        "full_layer_only": "전체 레이어 GeoParquet만 제공; 연도별 지오메트리 인덱스 없음",
        "span_no_gap": "{level}: {start}–{end} ({count}년); 범위 내 누락 연도 없음",
        "span_with_gap": "{level}: {start}–{end} ({count}년); 범위 내 누락 연도: {years}",
        "zero_span": "{level}: 파일 있음; 0행; 패키지 스냅샷 연도 없음",
        "no_file_span": "{level}: 파일 없음; 패키지 스냅샷 연도 없음",
        "coverage_csv": "국가별 커버리지 CSV",
        "provenance_csv": "국가별 연도 출처 CSV",
        "source_csv": "국가별 출처 조건 CSV",
        "package_notes": "패키지 노트",
        "package_notes_json": "패키지 노트 JSON",
        "revision_heading": "개정 릴리스",
        "revision_status": "상태: {status} ({date})",
        "revision_original": "동결된 원본 v1.1 패키지",
        "revision_revised_zip": "개정 패키지 ZIP ({size}바이트)",
        "revision_adm1_layer": "독립 개정 ADM1 GeoParquet ({size}바이트)",
        "revision_manifest": "릴리스 매니페스트 (JSON)",
        "revision_notes": "릴리스 노트",
        "revision_scope": "{release_id}: 레벨 {levels}; 스냅샷 연도 {years}개; 행 수 ADM0 {r0} / ADM1 {r1} / ADM2 {r2}; 변경 멤버 {changed}; 독립 ADM1 레이어는 개정 ZIP 멤버와 바이트 단위로 동일합니다.",
        "revision_fix": "ADM1 기하 수정: {rows}행 중 {changed}행을 다각형 유형으로 변경; {unchanged}행 변경 없음.",
        "revision_preview_note": "아래 연도별 미리보기 링크는 동결된 원본 v1.1 raw-geometry 인덱스에만 해당하며, 이전 오프셋은 개정 ZIP이나 독립 ADM1 레이어에 적용되지 않습니다.",
        "revision_suffix": "SHA-256: {sha}",
        "year_index_aria": "{year}: 정확 연도 raw-geometry 인덱스 JSON(지도 미리보기 또는 단일 연도 GeoParquet 아님)",
        "year_index_note": "연도 링크는 정확 연도 raw-geometry 인덱스 JSON(기하 인덱스 전용)을 가리킵니다. 지도 미리보기나 단일 연도 GeoParquet 파일이 아닙니다.",
    },
    "pt": {
        "map": "Mapa",
        "map_year": "Mapa {year}",
        "download_level": "ADM{level} GeoParquet · {size} bytes",
        "full_layer_only": "Apenas GeoParquet da camada completa; sem índice geométrico anual",
        "span_no_gap": "{level}: {start}–{end} ({count} anos); nenhum ano ausente no intervalo",
        "span_with_gap": "{level}: {start}–{end} ({count} anos); anos ausentes no intervalo: {years}",
        "zero_span": "{level}: arquivo presente; 0 linhas; sem anos de instantâneo do pacote",
        "no_file_span": "{level}: sem arquivo; sem anos de instantâneo do pacote",
        "coverage_csv": "CSV de cobertura por país",
        "provenance_csv": "CSV de proveniência anual por país",
        "source_csv": "CSV de termos de fonte do país",
        "package_notes": "Notas do pacote",
        "package_notes_json": "Notas do pacote JSON",
        "revision_heading": "Publicação revisada",
        "revision_status": "Status: {status} ({date})",
        "revision_original": "Pacote v1.1 original congelado",
        "revision_revised_zip": "ZIP do pacote revisado ({size} bytes)",
        "revision_adm1_layer": "GeoParquet ADM1 revisado autônomo ({size} bytes)",
        "revision_manifest": "Manifesto de publicação (JSON)",
        "revision_notes": "Notas de publicação",
        "revision_scope": "{release_id}: níveis {levels}; {years} anos de instantâneo; linhas ADM0 {r0} / ADM1 {r1} / ADM2 {r2}; membro alterado {changed}; a camada ADM1 autônoma é idêntica byte a byte ao membro do ZIP revisado.",
        "revision_fix": "Correção geométrica ADM1: {changed} de {rows} linhas alteradas para tipos poligonais; {unchanged} linhas inalteradas.",
        "revision_preview_note": "Os links de pré-visualização anual abaixo referem-se apenas ao índice raw-geometry do pacote v1.1 original congelado; os deslocamentos antigos não se aplicam ao ZIP revisado nem à camada ADM1 autônoma.",
        "revision_suffix": "SHA-256: {sha}",
        "year_index_aria": "{year}: índice JSON raw-geometry do ano exato (não é pré-visualização de mapa nem GeoParquet de ano único)",
        "year_index_note": "Os links de ano apontam para o índice JSON raw-geometry do ano exato (somente índice geométrico); não são pré-visualizações de mapa nem arquivos GeoParquet anuais.",
    },
    "de": {
        "map": "Karte",
        "map_year": "Karte {year}",
        "download_level": "ADM{level} GeoParquet · {size} Bytes",
        "full_layer_only": "Nur vollständiges Schicht-GeoParquet; kein jährlicher Geometrieindex",
        "span_no_gap": "{level}: {start}–{end} ({count} Jahre); keine fehlenden Jahre im Zeitraum",
        "span_with_gap": "{level}: {start}–{end} ({count} Jahre); fehlende Jahre im Zeitraum: {years}",
        "zero_span": "{level}: Datei vorhanden; 0 Zeilen; keine Paket-Snapshot-Jahre",
        "no_file_span": "{level}: keine Datei; keine Paket-Snapshot-Jahre",
        "coverage_csv": "Länder-Abdeckungs-CSV",
        "provenance_csv": "Länder-Jahresherkunft-CSV",
        "source_csv": "Länder-Quellbedingungen-CSV",
        "package_notes": "Paketnotizen",
        "package_notes_json": "Paketnotizen JSON",
        "revision_heading": "Revidierte Veröffentlichung",
        "revision_status": "Status: {status} ({date})",
        "revision_original": "Eingefrorenes Originalpaket v1.1",
        "revision_revised_zip": "Revidierte Paket-ZIP ({size} Bytes)",
        "revision_adm1_layer": "Eigenständige revidierte ADM1-GeoParquet ({size} Bytes)",
        "revision_manifest": "Veröffentlichungsmanifest (JSON)",
        "revision_notes": "Veröffentlichungshinweise",
        "revision_scope": "{release_id}: Ebenen {levels}; {years} Snapshot-Jahre; Zeilen ADM0 {r0} / ADM1 {r1} / ADM2 {r2}; geändertes Mitglied {changed}; die eigenständige ADM1-Schicht ist byteidentisch mit dem Mitglied der revidierten ZIP.",
        "revision_fix": "ADM1-Geometriekorrektur: {changed} von {rows} Zeilen in polygonale Typen geändert; {unchanged} Zeilen unverändert.",
        "revision_preview_note": "Die jährlichen Vorschau-Links unten beziehen sich nur auf den raw-geometry-Index des eingefrorenen Originals v1.1; alte Offsets gelten nicht für die revidierte ZIP oder die eigenständige ADM1-Schicht.",
        "revision_suffix": "SHA-256: {sha}",
        "year_index_aria": "{year}: raw-geometry-Index-JSON des genauen Jahres (keine Kartenansicht, kein GeoParquet für ein Einzeljahr)",
        "year_index_note": "Jahreslinks zeigen auf den raw-geometry-Index-JSON des genauen Jahres (nur Geometrieindex); sie sind keine Kartenansichten und keine GeoParquet-Dateien für ein Einzeljahr.",
    },
    "hi": {
        "map": "मानचित्र",
        "map_year": "मानचित्र {year}",
        "download_level": "ADM{level} GeoParquet · {size} बाइट्स",
        "full_layer_only": "केवल पूर्ण-स्तर GeoParquet; वार्षिक ज्यामिति सूचकांक नहीं",
        "span_no_gap": "{level}: {start}–{end} ({count} वर्ष); अवधि में कोई वर्ष अनुपलब्ध नहीं",
        "span_with_gap": "{level}: {start}–{end} ({count} वर्ष); अवधि में अनुपलब्ध वर्ष: {years}",
        "zero_span": "{level}: फ़ाइल मौजूद; 0 पंक्तियाँ; कोई पैकेज स्नैपशॉट वर्ष नहीं",
        "no_file_span": "{level}: कोई फ़ाइल नहीं; कोई पैकेज स्नैपशॉट वर्ष नहीं",
        "coverage_csv": "देश कवरेज CSV",
        "provenance_csv": "देश वार्षिक स्रोत CSV",
        "source_csv": "देश स्रोत-शर्तें CSV",
        "package_notes": "पैकेज नोट्स",
        "package_notes_json": "पैकेज नोट्स JSON",
        "revision_heading": "संशोधित रिलीज़",
        "revision_status": "स्थिति: {status} ({date})",
        "revision_original": "मूल फ़्रोज़न v1.1 पैकेज",
        "revision_revised_zip": "संशोधित पैकेज ZIP ({size} बाइट्स)",
        "revision_adm1_layer": "स्वतंत्र संशोधित ADM1 GeoParquet ({size} बाइट्स)",
        "revision_manifest": "रिलीज़ मैनिफ़ेस्ट (JSON)",
        "revision_notes": "रिलीज़ नोट्स",
        "revision_scope": "{release_id}: स्तर {levels}; {years} स्नैपशॉट वर्ष; पंक्तियाँ ADM0 {r0} / ADM1 {r1} / ADM2 {r2}; बदला सदस्य {changed}; स्वतंत्र ADM1 परत संशोधित ZIP सदस्य के बाइट-समान है।",
        "revision_fix": "ADM1 ज्यामिति सुधार: {rows} पंक्तियों में से {changed} बहुभुज प्रकारों में बदली गईं; {unchanged} पंक्तियाँ अपरिवर्तित।",
        "revision_preview_note": "नीचे दिए वार्षिक पूर्वावलोकन लिंक केवल फ़्रोज़न मूल v1.1 raw-geometry सूचकांक के लिए हैं; पुराने ऑफ़सेट संशोधित ZIP या स्वतंत्र ADM1 परत पर लागू नहीं होते।",
        "revision_suffix": "SHA-256: {sha}",
        "year_index_aria": "{year}: सटीक वर्ष raw-geometry सूचकांक JSON (मानचित्र पूर्वावलोकन या एकल-वर्ष GeoParquet नहीं)",
        "year_index_note": "वर्ष लिंक सटीक वर्ष raw-geometry सूचकांक JSON (केवल ज्यामिति सूचकांक) की ओर संकेत करते हैं; वे मानचित्र पूर्वावलोकन या एकल-वर्ष GeoParquet फ़ाइलें नहीं हैं।",
    },
    "es": {
        "map": "Mapa",
        "map_year": "Mapa {year}",
        "download_level": "ADM{level} GeoParquet · {size} bytes",
        "full_layer_only": "Solo GeoParquet de capa completa; sin índice geométrico anual",
        "span_no_gap": "{level}: {start}–{end} ({count} años); sin años faltantes en el intervalo",
        "span_with_gap": "{level}: {start}–{end} ({count} años); años faltantes en el intervalo: {years}",
        "zero_span": "{level}: archivo presente; 0 filas; sin años de instantánea del paquete",
        "no_file_span": "{level}: sin archivo; sin años de instantánea del paquete",
        "coverage_csv": "CSV de cobertura por país",
        "provenance_csv": "CSV de procedencia anual por país",
        "source_csv": "CSV de términos de fuente del país",
        "package_notes": "Notas del paquete",
        "package_notes_json": "Notas del paquete JSON",
        "revision_heading": "Publicación revisada",
        "revision_status": "Estado: {status} ({date})",
        "revision_original": "Paquete v1.1 original congelado",
        "revision_revised_zip": "ZIP del paquete revisado ({size} bytes)",
        "revision_adm1_layer": "GeoParquet ADM1 revisado independiente ({size} bytes)",
        "revision_manifest": "Manifiesto de publicación (JSON)",
        "revision_notes": "Notas de publicación",
        "revision_scope": "{release_id}: niveles {levels}; {years} años de instantánea; filas ADM0 {r0} / ADM1 {r1} / ADM2 {r2}; miembro modificado {changed}; la capa ADM1 independiente es idéntica byte a byte al miembro del ZIP revisado.",
        "revision_fix": "Corrección geométrica ADM1: {changed} de {rows} filas cambiadas a tipos poligonales; {unchanged} filas sin cambios.",
        "revision_preview_note": "Los enlaces de vista previa anual de abajo se refieren solo al índice raw-geometry del paquete v1.1 original congelado; los desplazamientos antiguos no se aplican al ZIP revisado ni a la capa ADM1 independiente.",
        "revision_suffix": "SHA-256: {sha}",
        "year_index_aria": "{year}: JSON de índice raw-geometry del año exacto (no es vista previa de mapa ni GeoParquet de un solo año)",
        "year_index_note": "Los enlaces de año apuntan al JSON de índice raw-geometry del año exacto (solo índice geométrico); no son vistas previas de mapa ni archivos GeoParquet de un solo año.",
    },
}

_YEAR_RE = re.compile(r"(?<!\d)((?:19|20)\d{2})(?!\d)")
_MAP_ANCHOR_YEARS = (2000, 2010, 2020, 2025)


def _text(value):
    return "" if value is None else str(value)


def _escape(value):
    return html.escape(_text(value), quote=True)


def _http_url(value):
    value = _text(value).strip()
    try:
        parts = urlsplit(value)
        if parts.scheme.lower() in ("http", "https") and parts.netloc and not any(c.isspace() or ord(c) < 32 for c in value):
            return value
    except ValueError:
        pass
    return ""


def _api_url(value):
    value = _text(value).strip()
    try:
        parts = urlsplit(value)
        if any(c.isspace() or ord(c) < 32 or c == "\\" for c in value):
            return ""
        if not parts.scheme and not parts.netloc and value.startswith("/") and not value.startswith("//"):
            return value
        if parts.scheme == "https" and parts.netloc.lower() == "gtamapdata.org":
            return value
    except ValueError:
        pass
    return ""


def _fmt(locale, key, **fields):
    return UI[locale][key].format(**fields)


def _extra(locale, key, **fields):
    return EXTRA_UI[locale][key].format(**fields)


def _license_html(locale):
    anchor = '<a href="{}" rel="license">{}</a>'.format(_escape(LICENSE_URL), _escape(LICENSE_NAME))
    return _escape(UI[locale]["project_license"]).replace("{license}", anchor)


def _alternates(iso):
    links = []
    for loc in LANGS:
        links.append('<link rel="alternate" hreflang="{}" href="{}">'.format(
            HTML_LANG[loc], _escape(SITE + page_url(iso, loc))))
    links.append('<link rel="alternate" hreflang="x-default" href="{}">'.format(
        _escape(SITE + page_url(iso, "en"))))
    return "".join(links)


def _language_nav(iso, locale):
    items = []
    for loc in LANGS:
        current = ' aria-current="page"' if loc == locale else ""
        items.append('<a href="{}" hreflang="{}" lang="{}"{}>{}</a>'.format(
            page_url(iso, loc), HTML_LANG[loc], HTML_LANG[loc], current, _escape(LANG_NAMES[loc])))
    return '<nav class="country-languages" aria-label="{}">{}</nav>'.format(
        _escape(UI[locale]["language"]), "".join(items))


def _year_ranges(years):
    """Compress sorted integer years into a short range label (e.g. 2010–2025)."""
    values = sorted(set(int(y) for y in years))
    if not values:
        return ""
    parts = []
    start = prev = values[0]
    for year in values[1:]:
        if year == prev + 1:
            prev = year
            continue
        parts.append(str(start) if start == prev else "{}\u2013{}".format(start, prev))
        start = prev = year
    parts.append(str(start) if start == prev else "{}\u2013{}".format(start, prev))
    return ", ".join(parts)


def _source_groups(profile, locale):
    """Aggregate annual source entries that share a provider template and license.

    API JSON keeps every raw source pair; the HTML collapses annual variants
    (for example TIGER/Line 2010..2025) into one line with the year span.
    """
    grouped = {}
    order = []
    for source in profile.get("sources") or []:
        if not isinstance(source, dict):
            continue
        raw_name = _text(source.get("name")).strip()
        raw_license = _text(source.get("license")).strip()
        source_url = _http_url(source.get("url"))
        found = sorted({int(m.group(1)) for m in _YEAR_RE.finditer(raw_name)})
        if len(found) == 1:
            key = (_YEAR_RE.sub("{Y}", raw_name), raw_license, source_url)
        else:
            key = (raw_name, raw_license, source_url)
        if key not in grouped:
            grouped[key] = {"raw_name": raw_name, "license": raw_license,
                            "url": source_url, "years": set(), "count": 0}
            order.append(key)
        grouped[key]["count"] += 1
        if len(found) == 1:
            grouped[key]["years"].add(found[0])
    result = []
    for key in order:
        item = grouped[key]
        years = sorted(item["years"])
        if item["count"] > 1 and years:
            label = _year_ranges(years)
            name_text = localize_name(item["raw_name"], locale) or item["raw_name"]
            first = str(years[0])
            if first in name_text:
                name_text = name_text.replace(first, label, 1)
            else:
                name_text = "{} ({})".format(name_text, label)
        else:
            name_text = localize_name(item["raw_name"], locale) or UI[locale]["no_sources"]
        license_text = ""
        if item["license"]:
            license_text = localize_license(item["license"], locale) or item["license"]
        result.append({"name": name_text, "license": license_text,
                       "url": item["url"], "years": years})
    return result


def _level_years_html(iso, level, years, raw_years, locale):
    """Render real years as labels.

    A year becomes a link only when an exact-year raw-geometry index JSON shard
    exists for it (``/assets/data/raw-geometry/v1/adm{N}/{year}/{ISO}.json``).
    The target is the original raw-geometry index JSON, not a map preview and
    not a single-year GeoParquet file.
    """
    parts = []
    for year in years:
        y = _text(year)
        if level in ("0", "1", "2") and year in raw_years:
            href = "/assets/data/raw-geometry/v1/adm{}/{}/{}.json".format(level, y, iso)
            parts.append('<a href="{}">{}</a>'.format(_escape(href), _escape(y)))
        else:
            parts.append('<span>{}</span>'.format(_escape(y)))
    return ", ".join(parts)


def _revision_html(profile, locale):
    revisions = profile.get("revisions") or []
    if not isinstance(revisions, list) or not revisions:
        return ""
    blocks = []
    for rev in revisions:
        if not isinstance(rev, dict):
            continue
        assets = {a.get("role"): a for a in rev.get("assets") or [] if isinstance(a, dict)}
        pkg = assets.get("revised_est_country_package") or {}
        adm1 = assets.get("standalone_revised_adm1_layer") or {}
        orig = rev.get("original_package") or {}
        if not _http_url(pkg.get("url")) or not _http_url(adm1.get("url")) or not _http_url(orig.get("url")):
            continue
        rows = rev.get("row_counts") or {}
        fix = rev.get("adm1_fix") or {}
        levels = " / ".join(_text(x) for x in (rev.get("levels") or []))
        release_id = _escape(rev.get("release_id"))
        status = _extra(locale, "revision_status", status=_text(rev.get("status")), date=_text(rev.get("release_date")))
        scope = _extra(locale, "revision_scope", release_id=_text(rev.get("release_id")), levels=levels,
                       years=_text(rev.get("snapshot_count")), r0=format(rows.get("ADM0", 0), ","),
                       r1=format(rows.get("ADM1", 0), ","), r2=format(rows.get("ADM2", 0), ","),
                       changed=", ".join(_text(x) for x in (rev.get("changed_members") or [])))
        fix_line = ""
        if fix.get("changed_rows") is not None and fix.get("rows_after") is not None:
            fix_line = '<p class="revision-fix">{}</p>'.format(_escape(_extra(
                locale, "revision_fix", rows=format(fix["rows_after"], ","),
                changed=format(fix.get("changed_rows", 0), ","),
                unchanged=format(fix.get("pure_polygon_rows_byte_identical", 0), ","))))
        pkg_label = _extra(locale, "revision_revised_zip", size=format(pkg["bytes"], ","))
        adm1_label = _extra(locale, "revision_adm1_layer", size=format(adm1["bytes"], ","))
        orig_label = _extra(locale, "revision_original")
        manifest_url = rev.get("manifest_url")
        notes_url = _http_url(rev.get("release_notes_url"))
        meta_parts = []
        if isinstance(manifest_url, str) and manifest_url.startswith("/open-data/"):
            meta_parts.append('<a class="revision-manifest" href="{}">{}</a>'.format(
                _escape(manifest_url), _escape(_extra(locale, "revision_manifest"))))
        if notes_url:
            meta_parts.append('<a class="revision-notes" href="{}">{}</a>'.format(
                _escape(notes_url), _escape(_extra(locale, "revision_notes"))))
        blocks.append(
            '<section class="country-revisions" data-release-id="{}">'
            '<h2>{}</h2><p class="revision-status">{}</p>'
            '<p class="revision-original"><a class="original-package" href="{}" data-bytes="{}" data-sha256="{}">{} · {} bytes</a> · {}</p>'
            '<p class="revision-scope">{}</p>{}'
            '<ul class="revision-assets">'
            '<li><a class="revision-zip" href="{}" data-bytes="{}" data-sha256="{}">{}</a> · {}</li>'
            '<li><a class="revision-adm1" href="{}" data-bytes="{}" data-sha256="{}">{}</a> · {}</li>'
            '{}</ul>'
            '<p class="revision-preview-note">{}</p></section>'.format(
                release_id, _escape(_extra(locale, "revision_heading")), _escape(status),
                _escape(orig["url"]), _escape(orig.get("bytes", "")), _escape(orig.get("sha256", "")),
                _escape(orig_label), format(orig.get("bytes", 0), ","),
                _escape(_extra(locale, "revision_suffix", sha=_text(orig.get("sha256")))),
                _escape(scope), fix_line,
                _escape(pkg["url"]), _escape(pkg["bytes"]), _escape(pkg.get("sha256", "")),
                _escape(pkg_label), _escape(_extra(locale, "revision_suffix", sha=_text(pkg.get("sha256")))),
                _escape(adm1["url"]), _escape(adm1["bytes"]), _escape(adm1.get("sha256", "")),
                _escape(adm1_label), _escape(_extra(locale, "revision_suffix", sha=_text(adm1.get("sha256")))),
                ('<li>' + " · ".join(meta_parts) + '</li>') if meta_parts else "",
                _escape(_extra(locale, "revision_preview_note"))))
    return "".join(blocks)


def render_country(profile: dict, locale: str = "en") -> str:
    """Return a complete HTML document for the supplied profile and locale."""
    if locale not in LANGS:
        raise ValueError("unsupported country locale: {}".format(locale))
    iso = _text(profile.get("iso3")).upper()
    if not re.fullmatch(r"[A-Z]{3}", iso):
        raise ValueError("iso3 must contain three ASCII letters")
    if _text(profile.get("page_url")) != "/countries/" + iso.lower() + "/":
        raise ValueError("page_url must be the canonical lowercase ISO3 country path")
    canonical = SITE + page_url(iso, locale)
    name = _text(profile.get("name")).strip() or iso
    local_name = localized_name(profile, locale)
    display_name_html = _escape(local_name)
    display_lang_tag = localized_lang(profile, locale)
    entity = "territory" if iso == "TWN" else (_text(profile.get("entity_type")).strip() or "country or territory")
    entity_label = UI[locale]["territory"] if entity == "region" else UI[locale].get(entity, entity)
    version = _text(profile.get("release_version")).strip()
    package = profile.get("package") or {}
    download_url = _http_url(package.get("download_url"))
    size = package.get("bytes")
    sha = _text(package.get("sha256")).strip()
    levels = profile.get("levels") or {}
    raw_years_map = profile.get("_raw_years") or {}
    members = profile.get("_members") or {}
    csv_links = profile.get("_csv_links") or {}

    level_rows = []
    gap_items = []
    description_parts = []
    for level in ("0", "1", "2", "3"):
        item = levels.get(level) or {}
        status, years, rows = item.get("status"), item.get("years") or [], item.get("rows")
        years = sorted(set(years))
        raw_years = set(raw_years_map.get(level) or [])
        rows_text = format(rows, ",") if isinstance(rows, int) and not isinstance(rows, bool) else "?"
        years_plain = ", ".join(_text(year) for year in years)
        if status == "features":
            detail_html = _escape(UI[locale]["features"]).replace(
                "{rows}", _escape(rows_text)).replace("{years}", "\x00")
            detail_html = detail_html.replace("\x00", _level_years_html(iso, level, years, raw_years, locale))
            description_parts.append("ADM{}: {}".format(level, _fmt(
                locale, "features", rows=rows_text, years=years_plain or "-")))
            # Internal year-gap summary uses the observed span only.
            start, end = (years[0], years[-1]) if years else ("", "")
            missing = [y for y in range(start, end + 1) if y not in set(years)] if years else []
            if missing:
                gap_items.append(_extra(locale, "span_with_gap", level="ADM" + level,
                                        start=start, end=end, count=len(years),
                                        years=_year_ranges(missing)))
            else:
                gap_items.append(_extra(locale, "span_no_gap", level="ADM" + level,
                                        start=start, end=end, count=len(years)))
        elif status == "zero_rows_file":
            detail_html = _escape(UI[locale]["zero"])
            description_parts.append("ADM{}: {}".format(level, UI[locale]["zero"]))
            gap_items.append(_extra(locale, "zero_span", level="ADM" + level))
        elif status == "no_file":
            detail_html = _escape(UI[locale]["nofile"])
            description_parts.append("ADM{}: {}".format(level, UI[locale]["nofile"]))
            gap_items.append(_extra(locale, "no_file_span", level="ADM" + level))
        else:
            detail_html = _escape(UI[locale]["unspecified"])
            description_parts.append("ADM{}: {}".format(level, UI[locale]["unspecified"]))
            gap_items.append(_extra(locale, "no_file_span", level="ADM" + level))

        options = []
        member = members.get(level)
        if status == "features" and member:
            label = _extra(locale, "download_level", level=level, size=format(member["bytes"], ","))
            options.append('<a class="level-download" href="{}" data-level="adm{}" data-bytes="{}">{}</a>'.format(
                _escape(member["url"]), level, _escape(member["bytes"]), _escape(label)))
        if status == "features" and level in ("0", "1", "2"):
            options.append('<a class="level-map" href="/map.html">{}</a>'.format(
                _escape(_extra(locale, "map"))))
        if status == "features" and level not in ("0", "1", "2"):
            options.append('<span class="level-scope-note">{}</span>'.format(
                _escape(_extra(locale, "full_layer_only"))))
        options_html = '<span class="level-options">' + " ".join(options) + "</span>" if options else ""
        level_rows.append(
            '<tr data-level="{}" data-status="{}"><th scope="row">ADM{}</th><td>{} {}</td></tr>'.format(
                level, _escape(status), level, detail_html, options_html))

    coverage_note = UI[locale]["coverage_note"].rstrip()
    note_end = "" if coverage_note.endswith((".", "。", "।")) else "."
    if locale in ("zh", "ja"):
        description = "{}（{}）— GTAmap {}。{}{}{}".format(
            local_name, iso, version or "v1.1", coverage_note, note_end,
            "；".join(description_parts))
    else:
        description = "{} ({}) — GTAmap {}. {}{} {}".format(
            local_name, iso, version or "v1.1", coverage_note, note_end,
            "; ".join(description_parts))
    if len(description) > 5000:
        description = description[:4999].rstrip() + "…"
    meta_description = _fmt(locale, "meta_desc", name=local_name, iso=iso, version=version or "v1.1")
    if len(meta_description) > 160:
        meta_description = meta_description[:159].rstrip() + "…"
    title = _fmt(locale, "title", name=local_name, iso=iso)
    if len(title) > 60:
        title = _fmt(locale, "title_short", name=local_name, iso=iso)
    api_url = _api_url(profile.get("api_url"))
    alternate = ('<link rel="alternate" type="application/json" href="{}">'.format(_escape(api_url))
                 if api_url else "")

    attribution_path = "/docs/{}/attribution".format(locale)
    dataset = {
        "@context": "https://schema.org", "@type": "Dataset",
        "@id": canonical + "#dataset", "url": canonical, "name": title, "description": description,
        "inLanguage": HTML_LANG[locale],
        "creator": {"@type": "Organization", "name": "GTAmap Project", "url": SITE + "/"},
        "isPartOf": {"@id": SITE + "/#dataset"}, "spatialCoverage": {"@type": "Place", "name": local_name},
        "license": LICENSE_URL,
        "usageInfo": SITE + attribution_path,
    }
    if version:
        dataset["version"] = version
    if download_url:
        distribution = {"@type": "DataDownload", "contentUrl": download_url,
                        "encodingFormat": "application/zip", "name": iso + " GeoParquet ZIP"}
        if isinstance(size, int) and not isinstance(size, bool) and size >= 0:
            distribution["contentSize"] = "{} bytes".format(size)
        dataset["distribution"] = [distribution]
    json_ld = json.dumps(dataset, ensure_ascii=False, separators=(",", ":"))
    json_ld = json_ld.replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")

    if download_url:
        action = '<a class="button" href="{}">{}</a>'.format(_escape(download_url), _escape(UI[locale]["download"]))
        package_details = [UI[locale]["format"]]
        if isinstance(size, int) and not isinstance(size, bool) and size >= 0:
            package_details.append(_fmt(locale, "size", size=format(size, ",")))
        package_details.append(_fmt(locale, "sha", sha=sha) if sha else "SHA-256: —")
        package_html = "<p>" + "<br>".join(_escape(part) for part in package_details) + "</p>"
    else:
        action = "<p>{}</p>".format(_escape(UI[locale]["unspecified"]))
        package_details = []
        if isinstance(size, int) and not isinstance(size, bool) and size >= 0:
            package_details.append(_fmt(locale, "size", size=format(size, ",")))
        if sha:
            package_details.append(_fmt(locale, "sha", sha=sha))
        package_html = "<p>" + "<br>".join(_escape(part) for part in package_details) + "</p>" if package_details else ""

    source_items = []
    for source in _source_groups(profile, locale):
        raw_name = source["name"]
        source_name = raw_name or UI[locale]["no_sources"]
        label = _escape(source_name)
        if source["url"]:
            label = '<a href="{}">{}</a>'.format(_escape(source["url"]), label)
        if source["license"]:
            label += " — " + _escape(source["license"])
        source_items.append("<li>" + label + "</li>")
    sources_html = "<ul>" + "".join(source_items) + "</ul>" if source_items else "<p>{}</p>".format(_escape(UI[locale]["no_sources"]))
    api_link = '<a href="{}">{}</a> · '.format(_escape(api_url), _escape(UI[locale]["api"])) if api_url else ""
    boundary_suffix = {"zh": "行政区划边界", "ja": "の行政境界", "fr": "— limites administratifs", "ko": "행정 경계", "pt": "— limites administrativos", "de": "— Verwaltungsgrenzen", "hi": "प्रशासनिक सीमाएँ", "es": "— límites administrativos", "en": "administrative boundaries"}[locale]
    sentence_end = {"zh": "。", "ja": "。", "hi": "।"}.get(locale, ".")
    terms_space = "" if locale in ("zh", "ja") else " "
    gap_html = "<ul class=\"coverage-gaps\">" + "".join("<li>" + _escape(g) + "</li>" for g in gap_items) + "</ul>"
    has_year_links = any(
        (levels.get(level) or {}).get("status") == "features"
        and set(raw_years_map.get(level) or []) & set((levels.get(level) or {}).get("years") or [])
        for level in ("0", "1", "2")
    )
    year_index_note_html = ('<p class="year-index-note" id="year-index-note">{}</p>'.format(
        _escape(_extra(locale, "year_index_note"))) if has_year_links else "")
    table_aria = ' aria-describedby="year-index-note"' if has_year_links else ""
    csv_parts = []
    if csv_links.get("coverage"):
        csv_parts.append('<a href="{}">{}</a>'.format(_escape(csv_links["coverage"]), _escape(_extra(locale, "coverage_csv"))))
    if csv_links.get("provenance"):
        csv_parts.append('<a href="{}">{}</a>'.format(_escape(csv_links["provenance"]), _escape(_extra(locale, "provenance_csv"))))
    country_csv_html = '<p class="country-data-links">' + " · ".join(csv_parts) + "</p>" if csv_parts else ""
    source_csv_html = ('<p class="source-csv"><a href="{}">{}</a></p>'.format(
        _escape(csv_links["source"]), _escape(_extra(locale, "source_csv"))) if csv_links.get("source") else "")
    package_notes = profile.get("_package_notes") or {}
    note_links = ""
    if package_notes.get("md"):
        note_links += ' · <a class="package-note" href="{}">{}</a>'.format(
            _escape(package_notes["md"]), _escape(_extra(locale, "package_notes")))
    if package_notes.get("json"):
        note_links += ' · <a class="package-note-json" href="{}">{}</a>'.format(
            _escape(package_notes["json"]), _escape(_extra(locale, "package_notes_json")))

    return '''<!doctype html>
<html lang="{html_lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title><meta name="description" content="{meta_description}">
<link rel="canonical" href="{canonical}">{alternates}{alternate}
<link rel="license" href="{license_url}">
<link rel="stylesheet" href="/assets/css/style.css?v=20261217-r2"><link rel="stylesheet" href="/assets/css/country-pages.css?v=20261217-r2">
<script type="application/ld+json">{json_ld}</script></head>
<body><main class="country-page container" lang="{html_lang}">
<nav aria-label="{breadcrumb}"><a href="/">GTAmap</a> / <a href="{dir_url}">{countries_label}</a> / {_iso}</nav>
{language_nav}
<header><h1><span lang="{display_lang}">{display_name}</span> {boundary_suffix}</h1><p>{entity_label} · {_iso} · GTAmap {version}</p></header>
<section class="country-actions" aria-label="{download}">{action}{package_html}<p>{api_link}<a href="{dir_url}">{browse}</a> · <a href="/feedback?iso3={_iso}">{feedback}</a>{note_links}</p></section>
{revision_html}
<section class="country-cover"><h2>{coverage}</h2><p class="coverage-note">{coverage_note} <a href="{year_provenance_path}">{year_provenance_label}</a></p>{year_index_note_html}<table{table_aria}><thead><tr><th scope="col">{level}</th><th scope="col">{coverage_years}</th></tr></thead><tbody>{level_rows}</tbody></table>{gap_html}{country_csv_html}</section>
<section class="country-sources compact"><h2>{sources}</h2>{sources_html}{source_csv_html}<p class="project-license">{license_html}</p><p><a href="/open-data/v1.1-source-terms.csv">{source_terms}</a> · <a href="{attribution_path}">{attribution}</a>{sentence_end}{terms_space}{terms_note}</p></section>
</main></body></html>'''.format(
        html_lang=HTML_LANG[locale], title=_escape(title), meta_description=_escape(meta_description),
        canonical=_escape(canonical), alternates=_alternates(iso), alternate=alternate,
        json_ld=json_ld, breadcrumb=_escape(UI[locale]["breadcrumb"]), dir_url=directory_url(locale),
        countries_label=_escape(UI[locale]["browse"]), _iso=_escape(iso), language_nav=_language_nav(iso, locale),
        display_lang=_escape(display_lang_tag), display_name=display_name_html, boundary_suffix=_escape(boundary_suffix),
        entity_label=_escape(entity_label), version=_escape(version), download=_escape(UI[locale]["download"]),
        action=action, package_html=package_html, api_link=api_link, browse=_escape(UI[locale]["browse"]),
        feedback=_escape(UI[locale]["feedback"]), note_links=note_links,
        coverage=_escape(UI[locale]["coverage"]), coverage_note=_escape(coverage_note),
        year_provenance_path=_escape(YEAR_PROVENANCE_PATH),
        year_provenance_label=_escape(UI[locale]["year_provenance"]),
        level=_escape(UI[locale]["level"]), coverage_years=_escape(UI[locale]["coverage_years"]),
        level_rows="".join(level_rows), gap_html=gap_html, country_csv_html=country_csv_html,
        revision_html=_revision_html(profile, locale), year_index_note_html=year_index_note_html,
        table_aria=table_aria,
        sources=_escape(UI[locale]["sources"]), sources_html=sources_html, source_csv_html=source_csv_html,
        source_terms=_escape(UI[locale]["source_terms"]), attribution=_escape(UI[locale]["attribution"]),
        license_url=_escape(LICENSE_URL), license_html=_license_html(locale),
        attribution_path=_escape(attribution_path), sentence_end=_escape(sentence_end),
        terms_space=terms_space, terms_note=_escape(UI[locale]["terms_note"]))
