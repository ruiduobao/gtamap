/* Generate the nine-language display map for raw source metadata.
   Raw src_name/src_license in the release CSV and JSON API stay untouched. */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const require = createRequire(import.meta.url);
const english = require(resolve(root, 'assets/js/source-name-en.js'));
const fixes = JSON.parse(readFileSync(resolve(here, 'source-name-fixes.json'), 'utf8'));
const licData = JSON.parse(readFileSync(resolve(here, 'licenses-i18n.json'), 'utf8'));
const LANGS = ['en', 'zh', 'ja', 'fr', 'ko', 'pt', 'de', 'hi', 'es'];
const LOC = ['en', 'ja', 'fr', 'ko', 'pt', 'de', 'hi', 'es'];
const HAN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

function parseCsv(text) {
  const rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') { if (quoted && text[i + 1] === '"') { cell += '"'; i++; } else quoted = !quoted; }
    else if (c === ',' && !quoted) { row.push(cell); cell = ''; }
    else if ((c === '\n' || c === '\r') && !quoted) {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); if (row.some(Boolean)) rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); if (row.some(Boolean)) rows.push(row); }
  const head = rows.shift().map(x => x.replace(/^\uFEFF/, ''));
  return rows.map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

const k = (en, ja, fr, ko, pt, de, hi, es) => ({ en, ja, fr, ko, pt, de, hi, es });
const W = {
  direct: k('directly sourced from the official provider', '公式提供元から直接取得', 'issu directement de la source officielle', '공식 제공처에서 직접 수집', 'obtido diretamente da fonte oficial', 'direkt von der offiziellen Quelle', 'आधिकारिक प्रदाता से सीधे प्राप्त', 'obtenido directamente de la fuente oficial'),
  fallback: k('fallback source', '代替ソース', 'source de repli', '대체 출처', 'fonte alternativa', 'Ausweichquelle', 'वैकल्पिक स्रोत', 'fuente alternativa'),
  current: k('current edition', '現行版', 'édition en vigueur', '현재판', 'versão atual', 'aktuelle Fassung', 'वर्तमान संस्करण', 'versión vigente'),
  edition: k('edition', '年版', 'édition', '년판', 'edição', 'Ausgabe', 'संस्करण', 'edición'),
  viaHdx: k('via HDX', 'HDX経由', 'par HDX', 'HDX 경유', 'através do HDX', 'über HDX', 'HDX के माध्यम से', 'vía HDX'),
  abs: k('Australian Bureau of Statistics official digital boundaries', 'オーストラリア統計局の公式デジタル境界', 'limites numériques officielles de l’Australian Bureau of Statistics', '호주 통계청 공식 디지털 경계', 'limites digitais oficiais da Australian Bureau of Statistics', 'offizielle digitale Grenzen des Australian Bureau of Statistics', 'ऑस्ट्रेलियाई सांख्यिकी ब्यूरो की आधिकारिक डिजिटल सीमाएँ', 'límites digitales oficiales de la Oficina Australiana de Estadística'),
  swiss: k('Swiss Federal Office of Topography official municipal boundaries', 'スイス連邦地形局の公式市町村境界', 'limites municipales officielles de l’Office fédéral de topographie suisse', '스위스 연방 지형국 공식 기초자치단체 경계', 'limites municipais oficiais do Departamento Federal de Topografia da Suíça', 'offizielle Gemeindegrenzen des Schweizer Bundesamts für Landestopografie', 'स्विस संघीय स्थलाकृति कार्यालय की आधिकारिक नगरपालिका सीमाएँ', 'límites municipales oficiales de la Oficina Federal de Topografía de Suiza'),
  ignFr: k('French National Institute of Geographic and Forest Information official administrative boundaries, as of 1 January', 'フランス国立地理・森林情報院の公式行政境界、1月1日時点', 'limites administratives officielles de l’Institut national de l’information géographique et forestière, au 1ᵉʳ janvier', '프랑스 국립지리산림정보원 공식 행정 경계, 1월 1일 기준', 'limites administrativas oficiais do Instituto Nacional de Informação Geográfica e Florestal da França, em 1.º de janeiro', 'offizielle Verwaltungsgrenzen des französischen Nationalinstituts für Geografie- und Forstinformation, Stand 1. Januar', 'फ्रांसीसी राष्ट्रीय भौगोलिक एवं वन सूचना संस्थान की आधिकारिक प्रशासनिक सीमाएँ, 1 जनवरी की स्थिति', 'límites administrativos oficiales del Instituto Nacional de Información Geográfica y Forestal de Francia, al 1 de enero'),
  official: k('official boundaries', '公式境界', 'limites officielles', '공식 경계', 'limites oficiais', 'offizielle Grenzen', 'आधिकारिक सीमाएँ', 'límites oficiales'),
  openAttr: k('open data (attribution)', 'オープンデータ（出典表示）', 'données ouvertes (attribution)', '오픈 데이터(출처 표시)', 'dados abertos (atribuição)', 'offene Daten (Namensnennung)', 'खुला डेटा (श्रेय)', 'datos abiertos (atribución)'),
  gadm: k('GADM academic/non-commercial restrictions', 'GADM 学術・非商用制限', 'Restrictions académiques/non commerciales GADM', 'GADM 학술·비상업 제한', 'Restrições acadêmicas/não comerciais GADM', 'GADM akademische/nichtgewerbliche Beschränkungen', 'GADM शैक्षणिक/गैर-व्यावसायिक प्रतिबंध', 'Restricciones académicas/no comerciales de GADM'),
  gadmInternal: k('GADM academic/non-commercial restrictions (internal-only release)', 'GADM 学術・非商用制限（内部版のみ）', 'Restrictions académiques/non commerciales GADM (version interne uniquement)', 'GADM 학술·비상업 제한(내부용 버전만)', 'Restrições acadêmicas/não comerciais GADM (versão apenas interna)', 'GADM akademische/nichtgewerbliche Beschränkungen (nur interne Fassung)', 'GADM शैक्षणिक/गैर-व्यावसायिक प्रतिबंध (केवल आंतरिक संस्करण)', 'Restricciones académicas/no comerciales de GADM (versión solo interna)')
};

function mlit(y, l) {
  const d = W.direct[l];
  const map = {
    en: `MLIT National Land Numerical Information, administrative-area dataset N03, ${y} edition (${d})`,
    ja: `MLIT 国土数値情報 行政区域データ N03 ${y}年版（${d}）`,
    fr: `MLIT Informations numériques nationales sur les terres, données de zone administrative N03, édition ${y} (${d})`,
    ko: `MLIT 국토수치정보 행정구역 데이터 N03 ${y}년판(${d})`,
    pt: `MLIT Informações Numéricas Nacionais do Território, dados de área administrativa N03, edição ${y} (${d})`,
    de: `MLIT Nationale numerische Landinformationen, Verwaltungsgebietsdaten N03, Ausgabe ${y} (${d})`,
    hi: `MLIT राष्ट्रीय भूमि संख्यात्मक सूचना, प्रशासनिक क्षेत्र डेटा N03, ${y} संस्करण (${d})`,
    es: `MLIT Información Numérica Nacional del Territorio, datos de área administrativa N03, edición ${y} (${d})`
  };
  return map[l];
}

function patterned(raw, l) {
  let m;
  if ((m = /^IBGE Malha Municipal (\d{4})（官方直采）$/.exec(raw))) return `IBGE Malha Municipal ${m[1]} (${W.direct[l]})`;
  if ((m = /^US Census Bureau TIGER\/Line (\d{4})（官方直采）$/.exec(raw))) return `US Census Bureau TIGER/Line ${m[1]} (${W.direct[l]})`;
  if ((m = /^MLIT 国土数値情報 行政区域データ N03 (\d{4})年版（官方直采）$/.exec(raw))) return mlit(m[1], l);
  if ((m = /^IGN ADMIN EXPRESS COG (\d{4})（法国国家地理信息局官方行政边界，1 月 1 日状态）$/.exec(raw))) return `IGN ADMIN EXPRESS COG ${m[1]} (${W.ignFr[l]})`;
  if ((m = /^OCHA COD-AB (.+?)（现行版）$/.exec(raw))) return `OCHA COD-AB ${m[1]} (${W.current[l]})`;
  if ((m = /^OCHA COD-AB (.+?)（(\d{4}) 版）$/.exec(raw))) return `OCHA COD-AB ${m[1]} (${m[2]} ${W.edition[l]})`;
  if ((m = /^OCHA COD-AB (.+?)（经 HDX）$/.exec(raw))) return `OCHA COD-AB ${m[1]} (${W.viaHdx[l]})`;
  if ((m = /^geoBoundaries gbOpen ([A-Z]{3})（(\d{4}) 版）$/.exec(raw))) return `geoBoundaries gbOpen ${m[1]} (${m[2]} ${W.edition[l]})`;
  if ((m = /^ABS ASGS LGA (\d{4})（澳大利亚统计局官方数字边界）$/.exec(raw))) return `ABS ASGS LGA ${m[1]} (${W.abs[l]})`;
  if ((m = /^swisstopo swissBOUNDARIES3D (\d{4}-\d{2})（瑞士联邦地形局官方市镇边界）$/.exec(raw))) return `swisstopo swissBOUNDARIES3D ${m[1]} (${W.swiss[l]})`;
  if (raw === 'GADM（替代源）' || raw === 'GADM (替代源)') return `GADM (${W.fallback[l]})`;
  if (raw === 'GADM v4.1（替代源）') return `GADM v4.1 (${W.fallback[l]})`;
  return '';
}

const PHRASES = {
  '官方直采': ['directly sourced from the official provider', '公式提供元から直接取得', 'issu directement de la source officielle', '공식 제공처에서 직접 수집', 'obtido diretamente da fonte oficial', 'direkt von der offiziellen Quelle', 'आधिकारिक प्रदाता से सीधे प्राप्त', 'obtenido directamente de la fuente oficial'],
  '替代源': ['fallback source', '代替ソース', 'source de repli', '대체 출처', 'fonte alternativa', 'Ausweichquelle', 'वैकल्पिक स्रोत', 'fuente alternativa'],
  '现行版': ['current edition', '現行版', 'édition en vigueur', '현재판', 'versão atual', 'aktuelle Fassung', 'वर्तमान संस्करण', 'versión vigente'],
  '独立单元': ['independent unit', '独立単位', 'unité indépendante', '독립 단위', 'unidade independente', 'eigenständige Einheit', 'स्वतंत्र इकाई', 'unidad independiente'],
  '官方边界': ['official boundaries', '公式境界', 'limites officielles', '공식 경계', 'limites oficiais', 'offizielle Grenzen', 'आधिकारिक सीमाएँ', 'límites oficiales'],
  '官方数据': ['official data', '公式データ', 'données officielles', '공식 데이터', 'dados oficiais', 'offizielle Daten', 'आधिकारिक डेटा', 'datos oficiales'],
  '官方开放数据': ['official open data', '公式オープンデータ', 'données ouvertes officielles', '공식 오픈 데이터', 'dados abertos oficiais', 'offizielle offene Daten', 'आधिकारिक खुला डेटा', 'datos abiertos oficiales'],
  '开放数据': ['open data', 'オープンデータ', 'données ouvertes', '오픈 데이터', 'dados abertos', 'offene Daten', 'खुला डेटा', 'datos abiertos'],
  '开放 API': ['open API', 'オープン API', 'API ouverte', '오픈 API', 'API aberta', 'offene API', 'खुला API', 'API abierta'],
  '国家法定边界': ['statutory national boundaries', '法定の国家境界', 'limites nationales légales', '법정 국가 경계', 'limites nacionais legais', 'gesetzliche Staatsgrenzen', 'वैधानिक राष्ट्रीय सीमाएँ', 'límites nacionales legales'],
  '官方数字边界': ['official digital boundaries', '公式デジタル境界', 'limites numériques officielles', '공식 디지털 경계', 'limites digitais oficiais', 'offizielle digitale Grenzen', 'आधिकारिक डिजिटल सीमाएँ', 'límites digitales oficiales'],
  '行政区划边界': ['administrative boundaries', '行政区画の境界', 'limites administratives', '행정구역 경계', 'limites administrativos', 'Verwaltungsgrenzen', 'प्रशासनिक सीमाएँ', 'límites administrativos'],
  '行政区划': ['administrative divisions', '行政区画', 'divisions administratives', '행정구역', 'divisões administrativas', 'Verwaltungsgliederungen', 'प्रशासनिक प्रभाग', 'divisiones administrativas'],
  '行政区域': ['administrative areas', '行政区域', 'zones administratives', '행정구역', 'áreas administrativas', 'Verwaltungsgebiete', 'प्रशासनिक क्षेत्र', 'áreas administrativas'],
  '行政单元': ['administrative units', '行政単位', 'unités administratives', '행정 단위', 'unidades administrativas', 'Verwaltungseinheiten', 'प्रशासनिक इकाइयाँ', 'unidades administrativas'],
  '行政边界': ['administrative boundaries', '行政境界', 'limites administratives', '행정 경계', 'limites administrativos', 'Verwaltungsgrenzen', 'प्रशासनिक सीमाएँ', 'límites administrativos'],
  '市政边界': ['municipal boundaries', '市町村境界', 'limites municipales', '지방자치단체 경계', 'limites municipais', 'Gemeindegrenzen', 'नगरपालिका सीमाएँ', 'límites municipales'],
  '市镇边界': ['municipal boundaries', '市町村境界', 'limites municipales', '지방자치단체 경계', 'limites municipais', 'Gemeindegrenzen', 'नगरपालिका सीमाएँ', 'límites municipales'],
  '边界': ['boundaries', '境界', 'limites', '경계', 'limites', 'Grenzen', 'सीमाएँ', 'límites'],
  '上游=': ['upstream: ', '上流: ', 'amont : ', '상류: ', 'a montante: ', 'vorgelagert: ', 'अपस्ट्रीम: ', 'aguas arriba: '],
  '上游': ['upstream', '上流', 'amont', '상류', 'a montante', 'vorgelagert', 'अपस्ट्रीम', 'aguas arriba'],
  '源：': ['source: ', '出典: ', 'source : ', '출처: ', 'fonte: ', 'Quelle: ', 'स्रोत: ', 'fuente: '],
  '经 HDX': ['via HDX', 'HDX経由', 'par HDX', 'HDX 경유', 'através do HDX', 'über HDX', 'HDX के माध्यम से', 'vía HDX'],
  '经 geoBoundaries': ['via geoBoundaries', 'geoBoundaries経由', 'par geoBoundaries', 'geoBoundaries 경유', 'através do geoBoundaries', 'über geoBoundaries', 'geoBoundaries के माध्यम से', 'vía geoBoundaries'],
  '镜像': ['mirror', 'ミラー', 'miroir', '미러', 'espelho', 'Spiegel', 'मिरर', 'espejo'],
  '现状': ['current status', '現状', 'état actuel', '현황', 'situação atual', 'aktueller Stand', 'वर्तमान स्थिति', 'situación actual'],
  '普查年': ['census year', '国勢調査年', 'année de recensement', '인구조사 연도', 'ano do censo', 'Volkszählungsjahr', 'जनगणना वर्ष', 'año del censo'],
  '人口普查': ['census', '国勢調査', 'recensement', '인구조사', 'censo', 'Volkszählung', 'जनगणना', 'censo'],
  '国家信息中心': ['National Informatics Centre', '国立情報センター', 'Centre national d’informatique', '국립정보센터', 'Centro Nacional de Informática', 'Nationales Informatikzentrum', 'राष्ट्रीय सूचना विज्ञान केंद्र', 'Centro Nacional de Informática'],
  '国家边界登记册': ['national boundary register', '国家境界登録簿', 'registre national des limites', '국가 경계 등록부', 'registo nacional de limites', 'nationales Grenzregister', 'राष्ट्रीय सीमा रजिस्टर', 'registro nacional de límites'],
  '地方议会层': ['local council level', '地方議会レベル', 'niveau des conseils locaux', '지방의회 단위', 'nível do conselho local', 'Ebene der Kommunalräte', 'स्थानीय परिषद स्तर', 'nivel de consejo local'],
  '历史行政区划': ['historical administrative divisions', '歴史的行政区画', 'divisions administratives historiques', '역사적 행정구역', 'divisões administrativas históricas', 'historische Verwaltungsgliederungen', 'ऐतिहासिक प्रशासनिक प्रभाग', 'divisiones administrativas históricas'],
  '国土数値情報': ['National Land Numerical Information', '国土数値情報', 'Informations numériques nationales sur les terres', '국토수치정보', 'Informações Numéricas Nacionais do Território', 'Nationale numerische Landinformationen', 'राष्ट्रीय भूमि संख्यात्मक सूचना', 'Información Numérica Nacional del Territorio'],
  '行政区域データ': ['administrative-area data', '行政区域データ', 'données de zone administrative', '행정구역 데이터', 'dados de área administrativa', 'Verwaltungsgebietsdaten', 'प्रशासनिक क्षेत्र डेटा', 'datos de área administrativa'],
  '官方/COD-AB 快照': ['official COD-AB snapshot', '公式COD-ABスナップショット', 'instantané officiel COD-AB', '공식 COD-AB 스냅샷', 'instantâneo oficial COD-AB', 'offizieller COD-AB-Schnappschuss', 'आधिकारिक COD-AB स्नैपशॉट', 'instantánea oficial COD-AB'],
  '官方/COD-AB 序列': ['official COD-AB series', '公式COD-AB系列', 'série officielle COD-AB', '공식 COD-AB 시리즈', 'série oficial COD-AB', 'offizielle COD-AB-Reihe', 'आधिकारिक COD-AB श्रृंखला', 'serie oficial COD-AB'],
  '年版边界': ['edition boundaries', '年版境界', 'limites de l’édition', '연도판 경계', 'limites da edição', 'Grenzen der Ausgabe', 'संस्करण सीमाएँ', 'límites de la edición'],
  '版对比': ['edition comparison', '年版比較', 'comparaison d’éditions', '판 비교', 'comparação de edições', 'Ausgabenvergleich', 'संस्करण तुलना', 'comparación de ediciones'],
  '行政改革市镇对应表': ['administrative-reform municipality crosswalk', '行政改革による市町村対応表', 'table de correspondance des municipalités issues de la réforme administrative', '행정개혁 지방자치단체 대응표', 'tabela de correspondência de municípios da reforma administrativa', 'Zuordnungstabelle der Gemeinden nach der Verwaltungsreform', 'प्रशासनिक सुधार नगरपालिका क्रॉसवॉक', 'tabla de correspondencia municipal de la reforma administrativa'],
  '民政部区划变更文件': ['Ministry of Civil Affairs boundary-change documents', '民政部の行政区画変更文書', 'documents de modification des limites du ministère des Affaires civiles', '민정부 구역 변경 문서', 'documentos de alteração de limites do Ministério de Assuntos Civis', 'Grenzänderungsdokumente des Ministeriums für zivile Angelegenheiten', 'नागरिक मामलों के मंत्रालय के सीमा-परिवर्तन दस्तावेज़', 'documentos de cambio de límites del Ministerio de Asuntos Civiles'],
  '快照对比': ['snapshot comparison', 'スナップショット比較', 'comparaison d’instantanés', '스냅샷 비교', 'comparação de instantâneos', 'Schnappschussvergleich', 'स्नैपशॉट तुलना', 'comparación de instantáneas'],
  '年份快照': ['year snapshot', '年スナップショット', 'instantané annuel', '연도 스냅샷', 'instantâneo anual', 'Jahresschnappschuss', 'वर्ष स्नैपशॉट', 'instantánea anual'],
  '快照': ['snapshot', 'スナップショット', 'instantané', '스냅샷', 'instantâneo', 'Schnappschuss', 'स्नैपशॉट', 'instantánea'],
  '序列': ['series', '系列', 'série', '시리즈', 'série', 'Reihe', 'श्रृंखला', 'serie'],
  '历史版': ['historical edition', '過去版', 'édition historique', '이전 판', 'edição histórica', 'historische Ausgabe', 'ऐतिहासिक संस्करण', 'edición histórica'],
  '官方': ['official', '公式', 'officiel', '공식', 'oficial', 'offiziell', 'आधिकारिक', 'oficial'],
  '年度版': ['annual edition', '年度版', 'édition annuelle', '연도판', 'edição anual', 'Jahresausgabe', 'वार्षिक संस्करण', 'edición anual'],
  '年版界限': ['edition boundary', '年版境界', 'limite de l’édition', '연도판 경계', 'limite da edição', 'Grenze der Ausgabe', 'संस्करण सीमा', 'límite de la edición'],
  '官方分类变更记录': ['official classification-change records', '公式分類変更記録', 'registres officiels des changements de classification', '공식 분류 변경 기록', 'registos oficiais de alteração de classificação', 'amtliche Klassifikationsänderungen', 'आधिकारिक वर्गीकरण-परिवर्तन रिकॉर्ड', 'registros oficiales de cambio de clasificación']
};
const p8 = (...xs) => xs;
Object.assign(PHRASES, {
  '罗马尼亚': p8('Romania', 'ルーマニア', 'Roumanie', '루마니아', 'Roménia', 'Rumänien', 'रोमानिया', 'Rumanía'),
  '法国政府': p8('Government of France', 'フランス政府', 'Gouvernement français', '프랑스 정부', 'Governo da França', 'Französische Regierung', 'फ़्रांस सरकार', 'Gobierno de Francia'),
  '数据': p8('data', 'データ', 'données', '데이터', 'dados', 'Daten', 'डेटा', 'datos'),
  '海岸线': p8('coastline', '海岸線', 'trait de côte', '해안선', 'linha de costa', 'Küstenlinie', 'तटरेखा', 'línea de costa'),
  '全国': p8('national', '全国', 'national', '전국', 'nacional', 'national', 'राष्ट्रीय', 'nacional'),
  '印度尼西亚中央统计局': p8('Statistics Indonesia', 'インドネシア中央統計局', 'Statistics Indonesia', '인도네시아 중앙통계청', 'Statistics Indonesia', 'Statistikbehörde Indonesiens', 'सांख्यिकी इंडोनेशिया', 'Statistics Indonesia'),
  '民政部沿革重建': p8('Ministry of Civil Affairs historical reconstruction', '民政部の沿革再構築', 'reconstruction historique du ministère des Affaires civiles', '민정부 연혁 재구성', 'reconstrução histórica do Ministério de Assuntos Civis', 'historische Rekonstruktion des Ministeriums für zivile Angelegenheiten', 'नागरिक मामलों के मंत्रालय का ऐतिहासिक पुनर्निर्माण', 'reconstrucción histórica del Ministerio de Asuntos Civiles'),
  '哥伦比亚': p8('Colombia', 'コロンビア', 'Colombie', '콜롬비아', 'Colômbia', 'Kolumbien', 'कोलंबिया', 'Colombia'),
  '托管层': p8('custodian layer', '管理レイヤー', 'couche de dépôt', '보관 레이어', 'camada de custódia', 'Verwahrungsebene', 'संरक्षक परत', 'capa de custodia'),
  '组织直采': p8('directly sourced by the organization', '組織による直接取得', 'issu directement de l’organisation', '조직 직접 수집', 'obtido diretamente da organização', 'direkt von der Organisation bezogen', 'संगठन द्वारा सीधे प्राप्त', 'obtenido directamente de la organización'),
  '葡萄牙国土总局': p8('Directorate-General for the Territory (Portugal)', 'ポルトガル国土総局', 'Direction générale du territoire (Portugal)', '포르투갈 국토총국', 'Direção-Geral do Território (Portugal)', 'Generaldirektion für das Territorium (Portugal)', 'पुर्तगाल भूभाग महानिदेशालय', 'Dirección General del Territorio (Portugal)'),
  '行政底图': p8('administrative basemap', '行政ベースマップ', 'fond de carte administratif', '행정 기본도', 'mapa de base administrativo', 'administrative Basiskarte', 'प्रशासनिक आधार मानचित्र', 'mapa base administrativo'),
  '经 Esri Portugal 镜像': p8('mirrored via Esri Portugal', 'Esri Portugal 経由のミラー', 'miroir via Esri Portugal', 'Esri Portugal 경유 미러', 'espelho via Esri Portugal', 'Spiegel über Esri Portugal', 'Esri Portugal के माध्यम से मिरर', 'espejo vía Esri Portugal'),
  '保加利亚': p8('Bulgaria', 'ブルガリア', 'Bulgarie', '불가리아', 'Bulgária', 'Bulgarien', 'बुल्गारिया', 'Bulgaria'),
  '克罗地亚': p8('Croatia', 'クロアチア', 'Croatie', '크로아티아', 'Croácia', 'Kroatien', 'क्रोएशिया', 'Croacia'),
  '北塞浦路斯': p8('Northern Cyprus', '北キプロス', 'Chypre du Nord', '북키프로스', 'Chipre do Norte', 'Nordzypern', 'उत्तरी साइप्रस', 'Chipre del Norte'),
  '按国际默认并入塞浦路斯': p8('merged into Cyprus by international default', '国際的既定によりキプロスに編入', 'rattaché à Chypre par défaut international', '국제적 기본에 따라 키프로스에 병합', 'integrado em Chipre por padrão internacional', 'nach internationaler Vorgabe in Zypern eingegliedert', 'अंतरराष्ट्रीय डिफ़ॉल्ट से साइप्रस में विलय', 'integrado en Chipre por defecto internacional'),
  '圣皮埃尔和密克隆': p8('Saint Pierre and Miquelon', 'サンピエール島・ミクロン島', 'Saint-Pierre-et-Miquelon', '생피에르미클롱', 'São Pedro e Miquelão', 'Saint-Pierre und Miquelon', 'सेंट पियरे और मिकेलॉन', 'San Pedro y Miquelón'),
  '圣马丁': p8('Saint Martin', 'サン・マルタン', 'Saint-Martin', '생마르탱', 'São Martinho', 'Saint-Martin', 'सेंट मार्टिन', 'San Martín'),
  '法属': p8('French', 'フランス領', 'français', '프랑스령', 'francês', 'französisch', 'फ़्रांसीसी', 'francés'),
  '荷属': p8('Dutch', 'オランダ領', 'néerlandais', '네덜란드령', 'neerlandês', 'niederländisch', 'डच', 'neerlandés'),
  '布韦岛': p8('Bouvet Island', 'ブーベ島', 'Île Bouvet', '부베섬', 'Ilha Bouvet', 'Bouvetinsel', 'बौवेट द्वीप', 'Isla Bouvet'),
  '斯瓦尔巴和扬马延': p8('Svalbard and Jan Mayen', 'スヴァールバル諸島およびヤンマイエン島', 'Svalbard et Jan Mayen', '스발바르 및 얀마옌', 'Svalbard e Jan Mayen', 'Svalbard und Jan Mayen', 'स्वालबार्ड और जान मायेन', 'Svalbard y Jan Mayen'),
  '法属南方和南极领地': p8('French Southern and Antarctic Lands', 'フランス領南方・南極地域', 'Terres australes et antarctiques françaises', '프랑스령 남방 및 남극 지역', 'Terras Austrais e Antárticas Francesas', 'Französische Süd- und Antarktisgebiete', 'फ़्रांसीसी दक्षिणी और अंटार्कटिक भूमि', 'Tierras Australes y Antárticas Francesas'),
  '泽西岛': p8('Jersey', 'ジャージー島', 'Jersey', '저지섬', 'Jersey', 'Jersey', 'जर्सी', 'Jersey'),
  '美国本土外小岛屿': p8('United States Minor Outlying Islands', 'アメリカ合衆国領有小離島', 'Îles mineures éloignées des États-Unis', '미국령 군소 제도', 'Ilhas Menores Distantes dos EUA', 'Kleinere Amerikanische Überseeinseln', 'संयुक्त राज्य के छोटे दूरस्थ द्वीप', 'Islas Ultramarinas Menores de EE. UU.'),
  '英属印度洋领地': p8('British Indian Ocean Territory', 'イギリス領インド洋地域', 'Territoire britannique de l’océan Indien', '영국령 인도양 지역', 'Território Britânico do Oceano Índico', 'Britisches Territorium im Indischen Ozean', 'ब्रिटिश हिंद महासागर क्षेत्र', 'Territorio Británico del Océano Índico'),
  '英属基地区': p8('British Sovereign Base Areas', 'イギリス主権基地地域', 'Zones de souveraineté britannique', '영국 주권 기지 지역', 'Áreas de Base Soberana Britânica', 'Britische Souveräne Militärbasen', 'ब्रिटिश संप्रभु आधार क्षेत्र', 'Bases Soberanas Británicas'),
  '西撒哈拉': p8('Western Sahara', '西サハラ', 'Sahara occidental', '서사하라', 'Sara Ocidental', 'Westsahara', 'पश्चिमी सहारा', 'Sahara Occidental'),
  '州/LGA': p8('state/LGA', '州/LGA', 'État/LGA', '주/LGA', 'estado/LGA', 'Staat/LGA', 'राज्य/LGA', 'estado/LGA'),
  '口径': p8('definition', '定義', 'définition', '기준', 'definição', 'Definition', 'परिभाषा', 'definición'),
  '省/县界': p8('provincial/district boundaries', '省/県境界', 'limites provinciaux/de district', '성/현 경계', 'limites provinciais/distritais', 'Provinz-/Bezirksgrenzen', 'प्रांतीय/ज़िला सीमाएँ', 'límites provinciales/de distrito'),
  '土耳其省': p8('Turkey provinces', 'トルコの県', 'provinces turques', '튀르키예 주', 'províncias da Turquia', 'türkische Provinzen', 'तुर्की के प्रांत', 'provincias de Turquía'),
  '土耳其省/县界': p8('Turkey provincial/district boundaries', 'トルコの県/郡境界', 'limites provinciales/de district de Turquie', '튀르키예 성/현 경계', 'limites provinciais/distritais da Turquia', 'türkische Provinz-/Bezirksgrenzen', 'तुर्की की प्रांतीय/ज़िला सीमाएँ', 'límites provinciales/de distrito de Turquía'),
  '副县': p8('sub-county', '副郡', 'sous-comté', '부군', 'subcondado', 'Unterbezirk', 'उप-काउंटी', 'subcondado'),
  '县': p8('district', '郡', 'district', '군', 'distrito', 'Bezirk', 'ज़िला', 'distrito'),
  '县界': p8('county boundaries', '郡境', 'limites de comté', '카운티 경계', 'limites de condado', 'County-Grenzen', 'काउंटी सीमाएँ', 'límites de condado'),
  '省界': p8('provincial boundaries', '省境', 'limites provinciales', '성 경계', 'limites provinciais', 'Provinzgrenzen', 'प्रांतीय सीमाएँ', 'límites provinciales'),
  '经 Esri España 镜像': p8('mirrored via Esri Spain', 'Esri España 経由のミラー', 'miroir via Esri España', 'Esri España 경유 미러', 'espelho via Esri España', 'Spiegel über Esri España', 'Esri España के माध्यम से मिरर', 'espejo vía Esri España'),
  '西班牙国家地理院与国家统计局': p8('National Geographic Institute and National Statistics Institute of Spain', 'スペイン国立地理院・国立統計局', 'Institut géographique national et Institut national de la statistique d’Espagne', '스페인 국립지리원 및 국가통계청', 'Instituto Geográfico Nacional e Instituto Nacional de Estatística de Espanha', 'Nationales Geografieinstitut und Nationales Statistikamt Spaniens', 'स्पेन का राष्ट्रीय भूगोल संस्थान और राष्ट्रीय सांख्यिकी संस्थान', 'Instituto Geográfico Nacional y Instituto Nacional de Estadística de España'),
  '意大利国家统计局': p8('Italian National Institute of Statistics', 'イタリア国立統計研究所', 'Institut national de la statistique italien', '이탈리아 국가통계연구소', 'Instituto Nacional de Estatística Italiano', 'Italienisches Nationales Statistikinstitut', 'इतालवी राष्ट्रीय सांख्यिकी संस्थान', 'Instituto Nacional de Estadística de Italia'),
  '基于': p8('based on', '基づく', 'basé sur', '기반', 'com base em', 'basierend auf', 'पर आधारित', 'basado en'),
  '的成果': p8('product', '成果', 'résultat', '결과물', 'resultado', 'Ergebnis', 'परिणाम', 'resultado'),
  '爱沙尼亚土地与空间局': p8('Estonian Land and Space Board', 'エストニア土地・空間局', 'Conseil estonien de la terre et de l’espace', '에스토니아 토지·공간위원회', 'Conselho Estónio da Terra e do Espaço', 'Estnisches Land- und Raumamt', 'एस्टोनियाई भूमि एवं अंतरिक्ष बोर्ड', 'Consejo Estonio de Tierra y Espacio'),
  '印度': p8('India', 'インド', 'Inde', '인도', 'Índia', 'Indien', 'भारत', 'India'),
  '英国国家统计局地理门户': p8('UK Office for National Statistics Open Geography Portal', '英国国家統計局地理ポータル', 'portail géographique ouvert de l’Office national de la statistique du Royaume-Uni', '영국 국가통계청 공개 지리 포털', 'portal geográfico aberto do Instituto Nacional de Estatística do Reino Unido', 'Open-Geografieportal des britischen nationalen Statistikamts', 'यूके राष्ट्रीय सांख्यिकी कार्यालय का खुला भूगोल पोर्टल', 'portal geográfico abierto de la Oficina Nacional de Estadística del Reino Unido'),
  '以色列区': p8('Israel districts', 'イスラエルの郡', 'districts israéliens', '이스라엘 구', 'distritos de Israel', 'israelische Bezirke', 'इज़राइल के ज़िले', 'distritos de Israel'),
  '分区': p8('subdistricts', '分区', 'sous-districts', '분구', 'subdistritos', 'Unterbezirke', 'उप-ज़िले', 'subdistritos'),
  'Wikimedia 源': p8('Wikimedia source', 'Wikimedia 出典', 'source Wikimedia', 'Wikimedia 출처', 'fonte Wikimedia', 'Wikimedia-Quelle', 'Wikimedia स्रोत', 'fuente Wikimedia'),
  '尼泊尔': p8('Nepal', 'ネパール', 'Népal', '네팔', 'Nepal', 'Nepal', 'नेपाल', 'Nepal'),
  '尼泊尔政府': p8('Government of Nepal', 'ネパール政府', 'Gouvernement du Népal', '네팔 정부', 'Governo do Nepal', 'Regierung Nepals', 'नेपाल सरकार', 'Gobierno de Nepal'),
  '希腊环境与能源部': p8('Ministry of Environment and Energy of Greece', 'ギリシャ環境・エネルギー省', 'ministère de l’Environnement et de l’Énergie de Grèce', '그리스 환경에너지부', 'Ministério do Ambiente e Energia da Grécia', 'griechisches Ministerium für Umwelt und Energie', 'यूनान का पर्यावरण एवं ऊर्जा मंत्रालय', 'Ministerio de Medio Ambiente y Energía de Grecia'),
  '摩洛哥南部省份': p8('southern provinces of Morocco', 'モロッコ南部諸州', 'provinces du sud du Maroc', '모로코 남부 주', 'províncias do sul de Marrocos', 'südliche Provinzen Marokkos', 'मोरक्को के दक्षिणी प्रांत', 'provincias del sur de Marruecos'),
  '按 GADM 4.1 西撒哈拉边界裁切': p8('clipped to the GADM 4.1 Western Sahara boundary', 'GADM 4.1 西サハラ境界でクリップ', 'découpé selon la limite du Sahara occidental GADM 4.1', 'GADM 4.1 서사하라 경계로 자름', 'recortado segundo o limite do Saara Ocidental GADM 4.1', 'auf die GADM-4.1-Grenze Westsaharas zugeschnitten', 'GADM 4.1 पश्चिमी सहारा सीमा पर क्लिप', 'recortado según el límite del Sahara Occidental GADM 4.1'),
  '摩洛哥大区': p8('regions of Morocco', 'モロッコの地域', 'régions du Maroc', '모로코 대구', 'regiões de Marrocos', 'Regionen Marokkos', 'मोरक्को के क्षेत्र', 'regiones de Marruecos'),
  '斯里兰卡调查部区界': p8('Survey Department of Sri Lanka district boundaries', 'スリランカ測量局の郡境界', 'limites de district du Département des levés topographiques du Sri Lanka', '스리랑카 측량국 군 경계', 'limites distritais do Departamento de Levantamentos do Sri Lanka', 'Bezirksgrenzen des Vermessungsamts Sri Lanka', 'श्रीलंका सर्वेक्षण विभाग की ज़िला सीमाएँ', 'límites de distrito del Departamento de Topografía de Sri Lanka'),
  '泰国': p8('Thailand', 'タイ', 'Thaïlande', '태국', 'Tailândia', 'Thailand', 'थाईलैंड', 'Tailandia'),
  '菲律宾': p8('Philippines', 'フィリピン', 'Philippines', '필리핀', 'Filipinas', 'Philippinen', 'फ़िलीपींस', 'Filipinas'),
  '蒙古': p8('Mongolia', 'モンゴル', 'Mongolie', '몽골', 'Mongólia', 'Mongolei', 'मंगोलिया', 'Mongolia'),
  '越南': p8('Vietnam', 'ベトナム', 'Viêt Nam', '베트남', 'Vietnã', 'Vietnam', 'वियतनाम', 'Vietnam'),
  '越南政府': p8('Government of Vietnam', 'ベトナム政府', 'Gouvernement du Viet Nam', '베트남 정부', 'Governo do Vietnã', 'Regierung Vietnams', 'वियतनाम सरकार', 'Gobierno de Vietnam'),
  '马来西亚政府': p8('Government of Malaysia', 'マレーシア政府', 'Gouvernement malaisien', '말레이시아 정부', 'Governo da Malásia', 'Regierung Malaysias', 'मलेशिया सरकार', 'Gobierno de Malasia'),
  'MIMU/UN 支持': p8('supported by MIMU/UN', 'MIMU/UN による支援', 'soutenu par MIMU/UN', 'MIMU/UN 지원', 'apoiado por MIMU/UN', 'unterstützt von MIMU/UN', 'MIMU/UN द्वारा समर्थित', 'apoyado por MIMU/UN'),
  '越南 34 个省级行政单位（由 2020 年 COD-AB 省级几何按 Nghị quyết 202/2025/QH15 合并清单并集派生）': p8(
    'Vietnam 34 provincial-level administrative units (derived from the union of 2020 COD-AB provincial geometries using the merged list in Nghị quyết 202/2025/QH15)',
    'ベトナム 34 の省級行政単位（2020 年 COD-AB の省級ジオメトリを Nghị quyết 202/2025/QH15 の統合リストに従って結合し派生）',
    'Vietnam 34 unités administratives de niveau provincial (dérivées de l’union des géométries provinciales COD-AB 2020 selon la liste fusionnée de la Nghị quyết 202/2025/QH15)',
    '베트남 34개 성급 행정 단위(2020년 COD-AB 성급 지오메트리를 Nghị quyết 202/2025/QH15 통합 목록에 따라 병합하여 파생)',
    'Vietnã 34 unidades administrativas de nível provincial (derivadas da união das geometrias provinciais COD-AB de 2020 conforme a lista consolidada da Nghị quyết 202/2025/QH15)',
    'Vietnam 34 Verwaltungseinheiten auf Provinzebene (abgeleitet aus der Vereinigung der COD-AB-Provinzgeometrien 2020 gemäß der konsolidierten Liste in Nghị quyết 202/2025/QH15)',
    'वियतनाम के 34 प्रांतीय-स्तरीय प्रशासनिक इकाइयाँ (2020 COD-AB प्रांतीय ज्यामिति को Nghị quyết 202/2025/QH15 की मर्ज सूची के अनुसार संयोजित कर व्युत्पन्न)',
    'Vietnam 34 unidades administrativas de nivel provincial (derivadas de la unión de las geometrías provinciales COD-AB 2020 según la lista fusionada de la Nghị quyết 202/2025/QH15)'
  )
});
const PKEYS = Object.keys(PHRASES).sort((a, b) => b.length - a.length);

const PHRASES9 = Object.fromEntries(Object.entries(PHRASES).map(([key, vals]) => {
  if (!Array.isArray(vals) || vals.length !== LOC.length) throw new Error(`phrase ${key}: expected ${LOC.length} values, got ${vals && vals.length}`);
  return [key, [vals[0], key, ...vals.slice(1)]];
}));
for (const [key, vals] of Object.entries(PHRASES9)) {
  if (vals.length !== LANGS.length || vals[1] !== key || vals.some(x => typeof x !== 'string' || !x.trim())) {
    throw new Error(`phrase ${key}: bad nine-language row`);
  }
}

function untranslatedHan(raw) {
  let v = raw;
  for (const key of PKEYS) if (v.includes(key)) v = v.split(key).join('');
  v = v.replace(/(\d{4})\s*(?:年)?版/g, '').replace(/[\s,，、；;：:（）()/@《》–—-]/g, '');
  return HAN.test(v);
}

const NAME_OVERRIDES = {};
Object.assign(NAME_OVERRIDES, {
  'GADM 4.1（西撒哈拉独立单元，ADM0/ADM1）': k(
    'GADM 4.1 (Western Sahara, separate unit, ADM0/ADM1)',
    'GADM 4.1 (西サハラ独立単位, ADM0/ADM1)',
    'GADM 4.1 (Sahara occidental, unité indépendante, ADM0/ADM1)',
    'GADM 4.1 (서사하라, 독립 단위, ADM0/ADM1)',
    'GADM 4.1 (Sara Ocidental, unidade independente, ADM0/ADM1)',
    'GADM 4.1 (Westsahara, eigenständige Einheit, ADM0/ADM1)',
    'GADM 4.1 (पश्चिमी सहारा, स्वतंत्र इकाई, ADM0/ADM1)',
    'GADM 4.1 (Sahara Occidental, unidad independiente, ADM0/ADM1)'
  ),
  'US Census TIGER/Line（Guam county subdivisions）': k(
    'US Census TIGER/Line (Guam county subdivisions)',
    'US Census TIGER/Line (Guam county subdivisions)',
    'US Census TIGER/Line (Guam county subdivisions)',
    'US Census TIGER/Line (Guam county subdivisions)',
    'US Census TIGER/Line (Guam county subdivisions)',
    'US Census TIGER/Line (Guam county subdivisions)',
    'US Census TIGER/Line (Guam county subdivisions)',
    'US Census TIGER/Line (Guam county subdivisions)'
  ),
  'BIG Ina-GeoPortal 全国行政区划 Kabupaten/Kota（edisi Juni 2026，官方直采）': k(
    'BIG Ina-GeoPortal national administrative divisions Kabupaten/Kota (edisi Juni 2026, directly sourced from the official provider)',
    'BIG Ina-GeoPortal 全国行政区画 Kabupaten/Kota (edisi Juni 2026, 公式提供元から直接取得)',
    'BIG Ina-GeoPortal divisions administratives nationales Kabupaten/Kota (edisi Juni 2026, issu directement de la source officielle)',
    'BIG Ina-GeoPortal 전국 행정구역 Kabupaten/Kota (edisi Juni 2026, 공식 제공처에서 직접 수집)',
    'BIG Ina-GeoPortal divisões administrativas nacionais Kabupaten/Kota (edisi Juni 2026, obtido diretamente da fonte oficial)',
    'BIG Ina-GeoPortal nationale Verwaltungsgliederungen Kabupaten/Kota (edisi Juni 2026, direkt von der offiziellen Quelle)',
    'BIG Ina-GeoPortal राष्ट्रीय प्रशासनिक प्रभाग Kabupaten/Kota (edisi Juni 2026, आधिकारिक प्रदाता से सीधे प्राप्त)',
    'BIG Ina-GeoPortal divisiones administrativas nacionales Kabupaten/Kota (edisi Juni 2026, obtenido directamente de la fuente oficial)'
  ),
  '以色列区/分区（geoBoundaries gbOpen 2021，Wikimedia 源）': k(
    'Israel districts/subdistricts (geoBoundaries gbOpen 2021, Wikimedia source)',
    'イスラエルの郡/分区 (geoBoundaries gbOpen 2021, Wikimedia 出典)',
    'districts israéliens/sous-districts (geoBoundaries gbOpen 2021, source Wikimedia)',
    '이스라엘 구/분구 (geoBoundaries gbOpen 2021, Wikimedia 출처)',
    'distritos de Israel/subdistritos (geoBoundaries gbOpen 2021, fonte Wikimedia)',
    'israelische Bezirke/Unterbezirke (geoBoundaries gbOpen 2021, Wikimedia-Quelle)',
    'इज़राइल के ज़िले/उप-ज़िले (geoBoundaries gbOpen 2021, Wikimedia स्रोत)',
    'distritos de Israel/subdistritos (geoBoundaries gbOpen 2021, fuente Wikimedia)'
  ),
  'ISTAT Confini delle unità amministrative a fini statistici（意大利国家统计局官方边界）': k(
    'ISTAT Statistical Administrative Unit Boundaries (official boundaries from the Italian National Institute of Statistics)',
    'ISTAT Confini delle unità amministrative a fini statistici (イタリア国立統計研究所の公式境界)',
    'ISTAT Confini delle unità amministrative a fini statistici (limites officielles de l’Institut national de la statistique italien)',
    'ISTAT Confini delle unità amministrative a fini statistici (이탈리아 국가통계연구소 공식 경계)',
    'ISTAT Confini delle unità amministrative a fini statistici (limites oficiais do Instituto Nacional de Estatística Italiano)',
    'ISTAT Confini delle unità amministrative a fini statistici (offizielle Grenzen des Italienischen Nationalen Statistikinstituts)',
    'ISTAT Confini delle unità amministrative a fini statistici (इतालवी राष्ट्रीय सांख्यिकी संस्थान की आधिकारिक सीमाएँ)',
    'ISTAT Confini delle unità amministrative a fini statistici (límites oficiales del Instituto Nacional de Estadística de Italia)'
  ),
  'IEBC 县/副县边界（OCHA ROSEA / HDX，gbHumanitarian 2018）': k(
    'IEBC county/sub-county boundaries (OCHA ROSEA / HDX, gbHumanitarian 2018)',
    'IEBC 郡/副郡境界 (OCHA ROSEA / HDX, gbHumanitarian 2018)',
    'IEBC limites de district/sous-comté (OCHA ROSEA / HDX, gbHumanitarian 2018)',
    'IEBC 군/부군 경계 (OCHA ROSEA / HDX, gbHumanitarian 2018)',
    'IEBC limites de distrito/subcondado (OCHA ROSEA / HDX, gbHumanitarian 2018)',
    'IEBC Bezirks-/Unterbezirksgrenzen (OCHA ROSEA / HDX, gbHumanitarian 2018)',
    'IEBC ज़िला/उप-काउंटी सीमाएँ (OCHA ROSEA / HDX, gbHumanitarian 2018)',
    'IEBC límites de distrito/subcondado (OCHA ROSEA / HDX, gbHumanitarian 2018)'
  ),
  'IEBC 副县边界（OCHA ROSEA）+ RCMRD 县界（gbOpen 2020）': k(
    'IEBC sub-county boundaries (OCHA ROSEA) + RCMRD county boundaries (gbOpen 2020)',
    'IEBC 副郡境界 (OCHA ROSEA) + RCMRD 郡境 (gbOpen 2020)',
    'IEBC limites de sous-comté (OCHA ROSEA) + RCMRD limites de comté (gbOpen 2020)',
    'IEBC 부군 경계 (OCHA ROSEA) + RCMRD 카운티 경계 (gbOpen 2020)',
    'IEBC limites de subcondado (OCHA ROSEA) + RCMRD limites de condado (gbOpen 2020)',
    'IEBC Unterbezirksgrenzen (OCHA ROSEA) + RCMRD County-Grenzen (gbOpen 2020)',
    'IEBC उप-काउंटी सीमाएँ (OCHA ROSEA) + RCMRD काउंटी सीमाएँ (gbOpen 2020)',
    'IEBC límites de subcondado (OCHA ROSEA) + RCMRD límites de condado (gbOpen 2020)'
  ),
  '马来西亚政府开放数据 data.gov.my 行政区划边界 admin_2_district（DOSM 行政区划）': k(
    'Malaysian government open data data.gov.my administrative boundaries admin_2_district (DOSM administrative divisions)',
    'マレーシア政府オープンデータ data.gov.my 行政区画の境界 admin_2_district (DOSM 行政区画)',
    'Gouvernement malaisien – données ouvertes data.gov.my limites administratives admin_2_district (DOSM divisions administratives)',
    '말레이시아 정부 오픈 데이터 data.gov.my 행정구역 경계 admin_2_district (DOSM 행정구역)',
    'Governo da Malásia – dados abertos data.gov.my limites administrativos admin_2_district (DOSM divisões administrativas)',
    'Regierung Malaysias – offene Daten data.gov.my Verwaltungsgrenzen admin_2_district (DOSM Verwaltungsgliederungen)',
    'मलेशिया सरकार खुला डेटा data.gov.my प्रशासनिक सीमाएँ admin_2_district (DOSM प्रशासनिक प्रभाग)',
    'Gobierno de Malasia – datos abiertos data.gov.my límites administrativos admin_2_district (DOSM divisiones administrativas)'
  ),
  '尼泊尔 77 县边界（npl_bnd_political_admin2，源：尼泊尔政府）': k(
    'Nepal 77 district boundaries (npl_bnd_political_admin2; source: Government of Nepal)',
    'ネパール 77 郡境界 (npl_bnd_political_admin2, 出典: ネパール政府)',
    'Népal 77 limites de district (npl_bnd_political_admin2, source : Gouvernement du Népal)',
    '네팔 77 군 경계 (npl_bnd_political_admin2, 출처: 네팔 정부)',
    'Nepal 77 limites de distrito (npl_bnd_political_admin2, fonte: Governo do Nepal)',
    'Nepal 77 Bezirksgrenzen (npl_bnd_political_admin2, Quelle: Regierung Nepals)',
    'नेपाल 77 ज़िला सीमाएँ (npl_bnd_political_admin2, स्रोत: नेपाल सरकार)',
    'Nepal 77 límites de distrito (npl_bnd_political_admin2, fuente: Gobierno de Nepal)'
  ),
  '菲律宾行政区划边界（OCHA COD-AB，上游=NAMRIA + PSA）': k(
    'Philippine administrative boundaries (OCHA COD-AB, upstream: NAMRIA + PSA)',
    'フィリピン行政区画の境界 (OCHA COD-AB, 上流: NAMRIA + PSA)',
    'Limites administratives des Philippines (OCHA COD-AB, amont : NAMRIA + PSA)',
    '필리핀 행정구역 경계 (OCHA COD-AB, 상류: NAMRIA + PSA)',
    'Limites administrativos das Filipinas (OCHA COD-AB, a montante: NAMRIA + PSA)',
    'Verwaltungsgrenzen der Philippinen (OCHA COD-AB, vorgelagert: NAMRIA + PSA)',
    'फ़िलीपींस की प्रशासनिक सीमाएँ (OCHA COD-AB, अपस्ट्रीम: NAMRIA + PSA)',
    'Límites administrativos de Filipinas (OCHA COD-AB, aguas arriba: NAMRIA + PSA)'
  ),
  '菲律宾行政区划边界（OCHA COD-AB: phl_admbnda_adm2_psa_namria_20231106，上游=NAMRIA + PSA）': k(
    'Philippine administrative boundaries (OCHA COD-AB: phl_admbnda_adm2_psa_namria_20231106, upstream: NAMRIA + PSA)',
    'フィリピン行政区画の境界 (OCHA COD-AB: phl_admbnda_adm2_psa_namria_20231106, 上流: NAMRIA + PSA)',
    'Limites administratives des Philippines (OCHA COD-AB: phl_admbnda_adm2_psa_namria_20231106, amont : NAMRIA + PSA)',
    '필리핀 행정구역 경계 (OCHA COD-AB: phl_admbnda_adm2_psa_namria_20231106, 상류: NAMRIA + PSA)',
    'Limites administrativos das Filipinas (OCHA COD-AB: phl_admbnda_adm2_psa_namria_20231106, a montante: NAMRIA + PSA)',
    'Verwaltungsgrenzen der Philippinen (OCHA COD-AB: phl_admbnda_adm2_psa_namria_20231106, vorgelagert: NAMRIA + PSA)',
    'फ़िलीपींस की प्रशासनिक सीमाएँ (OCHA COD-AB: phl_admbnda_adm2_psa_namria_20231106, अपस्ट्रीम: NAMRIA + PSA)',
    'Límites administrativos de Filipinas (OCHA COD-AB: phl_admbnda_adm2_psa_namria_20231106, aguas arriba: NAMRIA + PSA)'
  ),
  '泰国行政区划边界（OCHA COD-AB: tha_admbnda_adm2_rtsd_20190221，上游=Royal Thai Survey Department）': k(
    'Thailand administrative boundaries (OCHA COD-AB: tha_admbnda_adm2_rtsd_20190221, upstream: Royal Thai Survey Department)',
    'タイ行政区画の境界 (OCHA COD-AB: tha_admbnda_adm2_rtsd_20190221, 上流: Royal Thai Survey Department)',
    'Limites administratives de Thaïlande (OCHA COD-AB: tha_admbnda_adm2_rtsd_20190221, amont : Royal Thai Survey Department)',
    '태국 행정구역 경계 (OCHA COD-AB: tha_admbnda_adm2_rtsd_20190221, 상류: Royal Thai Survey Department)',
    'Limites administrativos da Tailândia (OCHA COD-AB: tha_admbnda_adm2_rtsd_20190221, a montante: Royal Thai Survey Department)',
    'Verwaltungsgrenzen Thailands (OCHA COD-AB: tha_admbnda_adm2_rtsd_20190221, vorgelagert: Royal Thai Survey Department)',
    'थाईलैंड की प्रशासनिक सीमाएँ (OCHA COD-AB: tha_admbnda_adm2_rtsd_20190221, अपस्ट्रीम: Royal Thai Survey Department)',
    'Límites administrativos de Tailandia (OCHA COD-AB: tha_admbnda_adm2_rtsd_20190221, aguas arriba: Royal Thai Survey Department)'
  ),
  '越南行政区划边界（OCHA COD-AB，上游=OCHA ROAP + 越南政府）': k(
    'Vietnam administrative boundaries (OCHA COD-AB, upstream: OCHA ROAP + Government of Vietnam)',
    'ベトナム行政区画の境界 (OCHA COD-AB, 上流: OCHA ROAP + ベトナム政府)',
    'Limites administratives du Viêt Nam (OCHA COD-AB, amont : OCHA ROAP + Gouvernement du Viet Nam)',
    '베트남 행정구역 경계 (OCHA COD-AB, 상류: OCHA ROAP + 베트남 정부)',
    'Limites administrativos do Vietnã (OCHA COD-AB, a montante: OCHA ROAP + Governo do Vietnã)',
    'Verwaltungsgrenzen Vietnams (OCHA COD-AB, vorgelagert: OCHA ROAP + Regierung Vietnams)',
    'वियतनाम की प्रशासनिक सीमाएँ (OCHA COD-AB, अपस्ट्रीम: OCHA ROAP + वियतनाम सरकार)',
    'Límites administrativos de Vietnam (OCHA COD-AB, aguas arriba: OCHA ROAP + Gobierno de Vietnam)'
  ),
  'BPS 行政区划边界（OCHA COD-AB: idn_admbnda_adm2_bps_20200401，上游=印度尼西亚中央统计局 BPS）': k(
    'BPS administrative boundaries (OCHA COD-AB: idn_admbnda_adm2_bps_20200401, upstream: Statistics Indonesia BPS)',
    'BPS 行政区画の境界 (OCHA COD-AB: idn_admbnda_adm2_bps_20200401, 上流: インドネシア中央統計局 BPS)',
    'BPS limites administratives (OCHA COD-AB: idn_admbnda_adm2_bps_20200401, amont : Statistics Indonesia BPS)',
    'BPS 행정구역 경계 (OCHA COD-AB: idn_admbnda_adm2_bps_20200401, 상류: 인도네시아 중앙통계청 BPS)',
    'BPS limites administrativos (OCHA COD-AB: idn_admbnda_adm2_bps_20200401, a montante: Statistics Indonesia BPS)',
    'BPS Verwaltungsgrenzen (OCHA COD-AB: idn_admbnda_adm2_bps_20200401, vorgelagert: Statistikbehörde Indonesiens BPS)',
    'BPS प्रशासनिक सीमाएँ (OCHA COD-AB: idn_admbnda_adm2_bps_20200401, अपस्ट्रीम: सांख्यिकी इंडोनेशिया BPS)',
    'BPS límites administrativos (OCHA COD-AB: idn_admbnda_adm2_bps_20200401, aguas arriba: Statistics Indonesia BPS)'
  )
});
for (const ver of ['2014-03-06','2015-06-08','2016-07-07','2018-06-08','2020-07-27','2024-03-07']) {
  NAME_OVERRIDES[`ANCPI 罗马尼亚行政单元 (INSPIRE AdministrativeUnit) ${ver}`] = k(
    `ANCPI Romanian administrative units (INSPIRE AdministrativeUnit) ${ver}`,
    `ANCPI ルーマニア行政単位 (INSPIRE AdministrativeUnit) ${ver}`,
    `ANCPI unités administratives roumaines (INSPIRE AdministrativeUnit) ${ver}`,
    `ANCPI 루마니아 행정 단위 (INSPIRE AdministrativeUnit) ${ver}`,
    `ANCPI unidades administrativas da Roménia (INSPIRE AdministrativeUnit) ${ver}`,
    `ANCPI rumänische Verwaltungseinheiten (INSPIRE AdministrativeUnit) ${ver}`,
    `ANCPI रोमानिया की प्रशासनिक इकाइयाँ (INSPIRE AdministrativeUnit) ${ver}`,
    `ANCPI unidades administrativas de Rumanía (INSPIRE AdministrativeUnit) ${ver}`
  );
}
function normalizeNameSpacing(s, l) {
  if (l === 'zh') return s;
  return String(s)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/([^\s(])\(/g, '$1 (')
    .replace(/\)(?=[^\s,.;:)\]])/g, ') ')
    .replace(/\)\s*\+\s*/g, ') + ')
    .replace(/([^\s(])"/g, '$1 "')
    .replace(/"([^\s,.;:)])/g, '" $1')
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
function appendTranslated(out, piece, l) {
  if (!piece) return out;
  const prev = out.length ? out[out.length - 1] : '';
  const next = piece[0];
  const isWord = ch => /[A-Za-zÀ-ÿ0-9\u0400-\u04ff\u0900-\u097f\uac00-\ud7af]/.test(ch) || HAN.test(ch);
  let sep = '';
  if (prev && isWord(prev) && isWord(next)) {
    if (l === 'ja') {
      if (/[A-Za-zÀ-ÿ0-9]/.test(prev) || /[A-Za-zÀ-ÿ0-9]/.test(next)) sep = ' ';
    } else {
      sep = ' ';
    }
  }
  return out + sep + piece;
}
function generic(raw, l) {
  if (l === 'en') return raw;
  const i = LOC.indexOf(l);
  if (i < 0) throw new Error(`unknown locale ${l}`);
  let v = '';
  for (let pos = 0; pos < raw.length;) {
    let matched = '';
    for (const key of PKEYS) {
      if (raw.startsWith(key, pos)) { matched = key; break; }
    }
    if (matched) {
      v = appendTranslated(v, PHRASES[matched][i], l);
      pos += matched.length;
      continue;
    }
    const ch = raw[pos++];
    if (ch === '（') v += '(';
    else if (ch === '）') v += ')';
    else if (ch === '，') v += ', ';
    else if (ch === '：') v += ': ';
    else if (ch === '《') v += '"';
    else if (ch === '》') v += '"';
    else v += ch;
  }
  v = v.replace(/(\d{4})\s*年版/g, (_, y) => l === 'ja' ? y + '年版' : y + ' ' + W.edition[l]);
  v = v.replace(/(\d{4})\s*版/g, (_, y) => l === 'ja' ? y + '年版' : y + ' ' + W.edition[l]);
  return normalizeNameSpacing(v, l);
}

function displayName(raw, l, enCanonical) {
  if (l === 'zh') return raw;
  const override = NAME_OVERRIDES[raw];
  if (override) return normalizeNameSpacing(override[l], l);
  if (l === 'en') return normalizeNameSpacing(enCanonical, l);
  const p = patterned(raw, l);
  if (p) return normalizeNameSpacing(p, l);
  if (HAN.test(raw)) {
    const g = generic(raw, l);
    if (g && !untranslatedHan(raw)) return normalizeNameSpacing(g, l);
  }
  return normalizeNameSpacing(enCanonical, l);
}

const LICENSES = {
  'CC BY 3.0 IGO（OCHA COD/FOD Registry）+ 派生': k('CC BY 3.0 IGO (OCHA COD/FOD Registry) + derived', 'CC BY 3.0 IGO（OCHA COD/FOD Registry）＋派生', 'CC BY 3.0 IGO (OCHA COD/FOD Registry) + dérivé', 'CC BY 3.0 IGO(OCHA COD/FOD Registry) + 파생', 'CC BY 3.0 IGO (OCHA COD/FOD Registry) + derivado', 'CC BY 3.0 IGO (OCHA COD/FOD Registry) + abgeleitet', 'CC BY 3.0 IGO (OCHA COD/FOD Registry) + व्युत्पन्न', 'CC BY 3.0 IGO (OCHA COD/FOD Registry) + derivado'),
  'CC BY 3.0 IGO（OCHA COD，源机构：National Statistics Office of Mongolia）': k('CC BY 3.0 IGO (OCHA COD; source agency: National Statistics Office of Mongolia)', 'CC BY 3.0 IGO（OCHA COD、出典機関：モンゴル国家統計局）', 'CC BY 3.0 IGO (OCHA COD ; organisme source : Office national de statistique de Mongolie)', 'CC BY 3.0 IGO(OCHA COD, 출처 기관: 몽골 국가통계청)', 'CC BY 3.0 IGO (OCHA COD; órgão de origem: Instituto Nacional de Estatística da Mongólia)', 'CC BY 3.0 IGO (OCHA COD; Quellbehörde: Nationales Statistikamt der Mongolei)', 'CC BY 3.0 IGO (OCHA COD; स्रोत एजेंसी: मंगोलिया का राष्ट्रीय सांख्यिकी कार्यालय)', 'CC BY 3.0 IGO (OCHA COD; organismo de origen: Oficina Nacional de Estadística de Mongolia)'),
  'CC BY 3.0 IGO（OCHA COD，源机构：Survey Department of Sri Lanka）': k('CC BY 3.0 IGO (OCHA COD; source agency: Survey Department of Sri Lanka)', 'CC BY 3.0 IGO（OCHA COD、出典機関：スリランカ測量局）', 'CC BY 3.0 IGO (OCHA COD ; organisme source : Département des levés topographiques du Sri Lanka)', 'CC BY 3.0 IGO(OCHA COD, 출처 기관: 스리랑카 측량국)', 'CC BY 3.0 IGO (OCHA COD; órgão de origem: Departamento de Levantamentos do Sri Lanka)', 'CC BY 3.0 IGO (OCHA COD; Quellbehörde: Vermessungsamt Sri Lanka)', 'CC BY 3.0 IGO (OCHA COD; स्रोत एजेंसी: श्रीलंका सर्वेक्षण विभाग)', 'CC BY 3.0 IGO (OCHA COD; organismo de origen: Departamento de Topografía de Sri Lanka)'),
  'CC BY 3.0 IGO（联合国/尼泊尔政府）': k('CC BY 3.0 IGO (United Nations / Government of Nepal)', 'CC BY 3.0 IGO（国際連合／ネパール政府）', 'CC BY 3.0 IGO (Nations Unies / Gouvernement du Népal)', 'CC BY 3.0 IGO(국제연합/네팔 정부)', 'CC BY 3.0 IGO (Nações Unidas / Governo do Nepal)', 'CC BY 3.0 IGO (Vereinte Nationen / Regierung Nepals)', 'CC BY 3.0 IGO (संयुक्त राष्ट्र/नेपाल सरकार)', 'CC BY 3.0 IGO (Naciones Unidas / Gobierno de Nepal)'),
  'CC BY 4.0（GURS 公开数据）': k('CC BY 4.0 (GURS public data)', 'CC BY 4.0（GURS 公開データ）', 'CC BY 4.0 (données publiques GURS)', 'CC BY 4.0(GURS 공개 데이터)', 'CC BY 4.0 (dados públicos GURS)', 'CC BY 4.0 (GURS öffentliche Daten)', 'CC BY 4.0 (GURS सार्वजनिक डेटा)', 'CC BY 4.0 (datos públicos GURS)'),
  'CC BY-IGO（OCHA/HDX 人道主义数据许可）': k('CC BY-IGO (OCHA/HDX humanitarian data licence)', 'CC BY-IGO（OCHA/HDX 人道データライセンス）', 'CC BY-IGO (licence de données humanitaires OCHA/HDX)', 'CC BY-IGO(OCHA/HDX 인도적 데이터 라이선스)', 'CC BY-IGO (licença de dados humanitários OCHA/HDX)', 'CC BY-IGO (OCHA/HDX-Lizenz für humanitäre Daten)', 'CC BY-IGO (OCHA/HDX मानवीय डेटा लाइसेंस)', 'CC BY-IGO (licencia de datos humanitarios OCHA/HDX)'),
  'CC0 / 卢森堡开放数据': k('CC0 / Luxembourg open data', 'CC0 / ルクセンブルクのオープンデータ', 'CC0 / données ouvertes du Luxembourg', 'CC0 / 룩셈부르크 오픈 데이터', 'CC0 / dados abertos de Luxemburgo', 'CC0 / offene Daten Luxemburgs', 'CC0 / लक्ज़मबर्ग खुला डेटा', 'CC0 / datos abiertos de Luxemburgo'),
  'DANE 开放数据（Ley 1712 de 2014 透明与公共信息获取）': k('DANE open data (Ley 1712 de 2014, transparency and access to public information)', 'DANE オープンデータ（Ley 1712 de 2014、透明性と公共情報へのアクセス）', 'Données ouvertes DANE (Ley 1712 de 2014, transparence et accès à l’information publique)', 'DANE 오픈 데이터(Ley 1712 de 2014, 투명성 및 공공정보 접근)', 'Dados abertos do DANE (Ley 1712 de 2014, transparência e acesso à informação pública)', 'DANE offene Daten (Ley 1712 de 2014, Transparenz und Zugang zu öffentlichen Informationen)', 'DANE खुला डेटा (Ley 1712 de 2014, पारदर्शिता एवं सार्वजनिक सूचना तक पहुँच)', 'Datos abiertos del DANE (Ley 1712 de 2014, transparencia y acceso a la información pública)'),
  'DGT CAOP 开放数据（署名）；Esri Portugal 分发': k('DGT CAOP open data (attribution); distributed by Esri Portugal', 'DGT CAOP オープンデータ（出典表示）；Esri Portugal 配布', 'Données ouvertes DGT CAOP (attribution) ; distribuées par Esri Portugal', 'DGT CAOP 오픈 데이터(출처 표시); Esri Portugal 배포', 'Dados abertos DGT CAOP (atribuição); distribuídos por Esri Portugal', 'DGT CAOP offene Daten (Namensnennung); vertrieben von Esri Portugal', 'DGT CAOP खुला डेटा (श्रेय); Esri Portugal द्वारा वितरित', 'Datos abiertos DGT CAOP (atribución); distribuidos por Esri Portugal'),
  'Eurostat GISCO（CC BY 4.0，上游 DGU）': k('Eurostat GISCO (CC BY 4.0, upstream DGU)', 'Eurostat GISCO（CC BY 4.0、上流 DGU）', 'Eurostat GISCO (CC BY 4.0, amont DGU)', 'Eurostat GISCO(CC BY 4.0, 상류 DGU)', 'Eurostat GISCO (CC BY 4.0, a montante DGU)', 'Eurostat GISCO (CC BY 4.0, vorgelagert DGU)', 'Eurostat GISCO (CC BY 4.0, अपस्ट्रीम DGU)', 'Eurostat GISCO (CC BY 4.0, aguas arriba DGU)'),
  'Eurostat GISCO（CC BY 4.0，上游 АГКК）': k('Eurostat GISCO (CC BY 4.0, upstream AGKK)', 'Eurostat GISCO（CC BY 4.0、上流 АГКК）', 'Eurostat GISCO (CC BY 4.0, amont АГКК)', 'Eurostat GISCO(CC BY 4.0, 상류 АГКК)', 'Eurostat GISCO (CC BY 4.0, a montante АГКК)', 'Eurostat GISCO (CC BY 4.0, vorgelagert АГКК)', 'Eurostat GISCO (CC BY 4.0, अपस्ट्रीम АГКК)', 'Eurostat GISCO (CC BY 4.0, aguas arriba АГКК)'),
  'GADM license（学术用途）': k('GADM license (academic use)', 'GADM ライセンス（学術利用）', 'Licence GADM (usage académique)', 'GADM 라이선스(학술 용도)', 'Licença GADM (uso acadêmico)', 'GADM-Lizenz (akademische Nutzung)', 'GADM लाइसेंस (शैक्षणिक उपयोग)', 'Licencia GADM (uso académico)'),
  'GADM 学术/非商业限制': W.gadm,
  'GADM 学术/非商业限制（仅内部版）': W.gadmInternal,
  'IBGE 开放数据（署名）': k('IBGE open data (attribution)', 'IBGE オープンデータ（出典表示）', 'Données ouvertes IBGE (attribution)', 'IBGE 오픈 데이터(출처 표시)', 'Dados abertos IBGE (atribuição)', 'IBGE offene Daten (Namensnennung)', 'IBGE खुला डेटा (श्रेय)', 'Datos abiertos IBGE (atribución)'),
  'IDE Chile 开放数据（署名；SUBDERE/IGM/DIFROL/INE 联合成果）': k('IDE Chile open data (attribution; joint product of SUBDERE/IGM/DIFROL/INE)', 'IDE Chile オープンデータ（出典表示；SUBDERE/IGM/DIFROL/INE 共同成果）', 'Données ouvertes IDE Chile (attribution ; produit conjoint SUBDERE/IGM/DIFROL/INE)', 'IDE Chile 오픈 데이터(출처 표시; SUBDERE/IGM/DIFROL/INE 공동 성과)', 'Dados abertos IDE Chile (atribuição; produto conjunto SUBDERE/IGM/DIFROL/INE)', 'IDE Chile offene Daten (Namensnennung; Gemeinschaftsprodukt von SUBDERE/IGM/DIFROL/INE)', 'IDE Chile खुला डेटा (श्रेय; SUBDERE/IGM/DIFROL/INE संयुक्त उत्पाद)', 'Datos abiertos IDE Chile (atribución; producto conjunto SUBDERE/IGM/DIFROL/INE)'),
  'IDE MINAGRI / ODEPA 开放数据（署名）': k('IDE MINAGRI / ODEPA open data (attribution)', 'IDE MINAGRI / ODEPA オープンデータ（出典表示）', 'Données ouvertes IDE MINAGRI / ODEPA (attribution)', 'IDE MINAGRI / ODEPA 오픈 데이터(출처 표시)', 'Dados abertos IDE MINAGRI / ODEPA (atribuição)', 'IDE MINAGRI / ODEPA offene Daten (Namensnennung)', 'IDE MINAGRI / ODEPA खुला डेटा (श्रेय)', 'Datos abiertos IDE MINAGRI / ODEPA (atribución)'),
  'IGN 开放数据（阿根廷国家地理院，署名）': k('IGN open data (National Geographic Institute of Argentina, attribution)', 'IGN オープンデータ（アルゼンチン国立地理院、出典表示）', 'Données ouvertes IGN (Institut géographique national d’Argentine, attribution)', 'IGN 오픈 데이터(아르헨티나 국립지리원, 출처 표시)', 'Dados abertos IGN (Instituto Geográfico Nacional da Argentina, atribuição)', 'IGN offene Daten (Nationales Geografieinstitut Argentiniens, Namensnennung)', 'IGN खुला डेटा (अर्जेंटीना राष्ट्रीय भूगोल संस्थान, श्रेय)', 'Datos abiertos IGN (Instituto Geográfico Nacional de Argentina, atribución)'),
  'IGN/INE 开放数据（署名）；Esri España 分发': k('IGN/INE open data (attribution); distributed by Esri España', 'IGN/INE オープンデータ（出典表示）；Esri España 配布', 'Données ouvertes IGN/INE (attribution) ; distribuées par Esri España', 'IGN/INE 오픈 데이터(출처 표시); Esri España 배포', 'Dados abertos IGN/INE (atribuição); distribuídos por Esri España', 'IGN/INE offene Daten (Namensnennung); vertrieben von Esri España', 'IGN/INE खुला डेटा (श्रेय); Esri España द्वारा वितरित', 'Datos abiertos IGN/INE (atribución); distribuidos por Esri España'),
  'ISTAT 开放数据（署名）': k('ISTAT open data (attribution)', 'ISTAT オープンデータ（出典表示）', 'Données ouvertes ISTAT (attribution)', 'ISTAT 오픈 데이터(출처 표시)', 'Dados abertos ISTAT (atribuição)', 'ISTAT offene Daten (Namensnennung)', 'ISTAT खुला डेटा (श्रेय)', 'Datos abiertos ISTAT (atribución)'),
  'LMÍ 开放数据（CC BY 4.0）': k('LMÍ open data (CC BY 4.0)', 'LMÍ オープンデータ（CC BY 4.0）', 'Données ouvertes LMÍ (CC BY 4.0)', 'LMÍ 오픈 데이터(CC BY 4.0)', 'Dados abertos LMÍ (CC BY 4.0)', 'LMÍ offene Daten (CC BY 4.0)', 'LMÍ खुला डेटा (CC BY 4.0)', 'Datos abiertos LMÍ (CC BY 4.0)'),
  'Latvijas atvērto datu portāls（开放数据）': k('Latvijas atvērto datu portāls (open data)', 'Latvijas atvērto datu portāls（オープンデータ）', 'Latvijas atvērto datu portāls (données ouvertes)', 'Latvijas atvērto datu portāls(오픈 데이터)', 'Latvijas atvērto datu portāls (dados abertos)', 'Latvijas atvērto datu portāls (offene Daten)', 'Latvijas atvērto datu portāls (खुला डेटा)', 'Latvijas atvērto datu portāls (datos abiertos)'),
  'Licence Ouverte 2.0 / Etalab（法国 IGN）': k('Licence Ouverte 2.0 / Etalab (IGN France)', 'Licence Ouverte 2.0 / Etalab（フランス IGN）', 'Licence Ouverte 2.0 / Etalab (IGN France)', 'Licence Ouverte 2.0 / Etalab(프랑스 IGN)', 'Licence Ouverte 2.0 / Etalab (IGN França)', 'Licence Ouverte 2.0 / Etalab (IGN Frankreich)', 'Licence Ouverte 2.0 / Etalab (फ्रांस IGN)', 'Licence Ouverte 2.0 / Etalab (IGN Francia)'),
  'Maa-amet avaandmed（开放数据）': k('Maa-amet avaandmed (open data)', 'Maa-amet avaandmed（オープンデータ）', 'Maa-amet avaandmed (données ouvertes)', 'Maa-amet avaandmed(오픈 데이터)', 'Maa-amet avaandmed (dados abertos)', 'Maa-amet avaandmed (offene Daten)', 'Maa-amet avaandmed (खुला डेटा)', 'Maa-amet avaandmed (datos abiertos)'),
  'OCHA COD-AB 公开人道数据（HDX；UN 机构汇编，署名）': k('OCHA COD-AB public humanitarian data (HDX; UN agency compilation, attribution)', 'OCHA COD-AB 公開人道データ（HDX；国連機関の編集、出典表示）', 'Données humanitaires publiques OCHA COD-AB (HDX ; compilation d’agences de l’ONU, attribution)', 'OCHA COD-AB 공개 인도적 데이터(HDX; UN 기관 편집, 출처 표시)', 'Dados humanitários públicos OCHA COD-AB (HDX; compilação de agências da ONU, atribuição)', 'OCHA COD-AB öffentliche humanitäre Daten (HDX; UN-Agenturübersicht, Namensnennung)', 'OCHA COD-AB सार्वजनिक मानवीय डेटा (HDX; UN एजेंसी संकलन, श्रेय)', 'Datos humanitarios públicos OCHA COD-AB (HDX; recopilación de organismos de la ONU, atribución)'),
  'SCB 开放数据 CC0': k('SCB open data CC0', 'SCB オープンデータ CC0', 'Données ouvertes SCB CC0', 'SCB 오픈 데이터 CC0', 'Dados abertos SCB CC0', 'SCB offene Daten CC0', 'SCB खुला डेटा CC0', 'Datos abiertos SCB CC0'),
  'SSB 开放数据（CC BY 4.0）': k('SSB open data (CC BY 4.0)', 'SSB オープンデータ（CC BY 4.0）', 'Données ouvertes SSB (CC BY 4.0)', 'SSB 오픈 데이터(CC BY 4.0)', 'Dados abertos SSB (CC BY 4.0)', 'SSB offene Daten (CC BY 4.0)', 'SSB खुला डेटा (CC BY 4.0)', 'Datos abiertos SSB (CC BY 4.0)'),
  'Slovak 开放数据（国家测绘局 ZBGIS 公开服务）': k('Slovak open data (National Survey Office ZBGIS public service)', 'Slovak オープンデータ（国家測量局 ZBGIS 公開サービス）', 'Données ouvertes slovaques (service public ZBGIS de l’Office national de topographie)', 'Slovak 오픈 데이터(국가측량국 ZBGIS 공개 서비스)', 'Dados abertos eslovacos (serviço público ZBGIS do Instituto Nacional de Topografia)', 'Slowakische offene Daten (öffentlicher Dienst ZBGIS des nationalen Vermessungsamts)', 'स्लोवाक खुला डेटा (राष्ट्रीय सर्वेक्षण कार्यालय ZBGIS सार्वजनिक सेवा)', 'Datos abiertos eslovacos (servicio público ZBGIS de la Oficina Nacional de Topografía)'),
  'Statistics Finland 开放数据（CC BY 4.0）': k('Statistics Finland open data (CC BY 4.0)', 'Statistics Finland オープンデータ（CC BY 4.0）', 'Données ouvertes de Statistics Finland (CC BY 4.0)', 'Statistics Finland 오픈 데이터(CC BY 4.0)', 'Dados abertos do Statistics Finland (CC BY 4.0)', 'Statistics Finland offene Daten (CC BY 4.0)', 'Statistics Finland खुला डेटा (CC BY 4.0)', 'Datos abiertos de Statistics Finland (CC BY 4.0)'),
  'US Census Bureau 公共领域（Public Domain）': k('US Census Bureau public domain', 'US Census Bureau パブリックドメイン', 'Domaine public du US Census Bureau', 'US Census Bureau 퍼블릭 도메인', 'Domínio público do US Census Bureau', 'US Census Bureau gemeinfrei', 'US Census Bureau सार्वजनिक डोमेन', 'Dominio público del US Census Bureau'),
  'US Census Bureau 公开数据（美国联邦政府作品，公共领域）': k('US Census Bureau public data (US federal government work, public domain)', 'US Census Bureau 公開データ（米国連邦政府著作物、パブリックドメイン）', 'Données publiques du US Census Bureau (œuvre du gouvernement fédéral des États-Unis, domaine public)', 'US Census Bureau 공개 데이터(미국 연방정부 저작물, 퍼블릭 도메인)', 'Dados públicos do US Census Bureau (obra do governo federal dos EUA, domínio público)', 'US Census Bureau öffentliche Daten (Werk der US-Bundesregierung, gemeinfrei)', 'US Census Bureau सार्वजनिक डेटा (अमेरिकी संघीय सरकारी कार्य, सार्वजनिक डोमेन)', 'Datos públicos del US Census Bureau (obra del gobierno federal de EE. UU., dominio público)'),
  'swisstopo Open Data (OGD – 开放数据，署名)': k('swisstopo Open Data (OGD – open data, attribution)', 'swisstopo Open Data（OGD – オープンデータ、出典表示）', 'swisstopo Open Data (OGD – données ouvertes, attribution)', 'swisstopo Open Data(OGD – 오픈 데이터, 출처 표시)', 'swisstopo Open Data (OGD – dados abertos, atribuição)', 'swisstopo Open Data (OGD – offene Daten, Namensnennung)', 'swisstopo Open Data (OGD – खुला डेटा, श्रेय)', 'swisstopo Open Data (OGD – datos abiertos, atribución)'),
  '丹麦官方开放数据（CC BY 4.0）': k('Danish official open data (CC BY 4.0)', 'デンマーク公式オープンデータ（CC BY 4.0）', 'Données ouvertes officielles du Danemark (CC BY 4.0)', '덴마크 공식 오픈 데이터(CC BY 4.0)', 'Dados abertos oficiais da Dinamarca (CC BY 4.0)', 'Dänische offizielle offene Daten (CC BY 4.0)', 'डेनमार्क का आधिकारिक खुला डेटा (CC BY 4.0)', 'Datos abiertos oficiales de Dinamarca (CC BY 4.0)'),
  '印度尼西亚政府开放数据（BIG 地理空间信息服务）': k('Government of Indonesia open data (BIG geospatial information service)', 'インドネシア政府オープンデータ（BIG 地理空間情報サービス）', 'Données ouvertes du gouvernement indonésien (service d’information géospatiale BIG)', '인도네시아 정부 오픈 데이터(BIG 지리공간 정보 서비스)', 'Dados abertos do governo da Indonésia (serviço de informações geoespaciais BIG)', 'Offene Daten der Regierung Indonesiens (BIG-Geoinformationsdienst)', 'इंडोनेशिया सरकार खुला डेटा (BIG भू-स्थानिक सूचना सेवा)', 'Datos abiertos del Gobierno de Indonesia (servicio de información geoespacial BIG)'),
  '印度政府开放数据（NIC Bharat Maps）': k('Government of India open data (NIC Bharat Maps)', 'インド政府オープンデータ（NIC Bharat Maps）', 'Données ouvertes du gouvernement indien (NIC Bharat Maps)', '인도 정부 오픈 데이터(NIC Bharat Maps)', 'Dados abertos do governo da Índia (NIC Bharat Maps)', 'Offene Daten der Regierung Indiens (NIC Bharat Maps)', 'भारत सरकार खुला डेटा (NIC Bharat Maps)', 'Datos abiertos del Gobierno de India (NIC Bharat Maps)'),
  '国土数値情報ダウンロードサービス利用約款（政府標準利用規約 第2.0版準拠 / CC BY 4.0 互換）': k('National Land Numerical Information download terms of use (Government Standard Terms of Use v2.0 / CC BY 4.0 compatible)', '国土数値情報ダウンロードサービス利用約款（政府標準利用規約 第2.0版準拠 / CC BY 4.0 互換）', 'Conditions d’utilisation du service de téléchargement des informations numériques nationales sur les terres (conditions standard du gouvernement v2.0 / compatible CC BY 4.0)', '국토수치정보 다운로드 서비스 이용약관(정부표준이용규약 제2.0판 준거 / CC BY 4.0 호환)', 'Termos de uso do download de Informações Numéricas Nacionais do Território (Termos Padrão do Governo v2.0 / compatível com CC BY 4.0)', 'Nutzungsbedingungen für den Download Nationaler numerischer Landinformationen (Standardnutzungsbedingungen der Regierung v2.0 / CC BY 4.0-kompatibel)', 'राष्ट्रीय भूमि संख्यात्मक सूचना डाउनलोड सेवा की उपयोग शर्तें (सरकारी मानक उपयोग शर्तें v2.0 / CC BY 4.0 अनुरूप)', 'Condiciones de uso de la descarga de Información Numérica Nacional del Territorio (Condiciones estándar del Gobierno v2.0 / compatible con CC BY 4.0)'),
  '希腊政府公开地图服务（许可未明示；按公开政府数据引用）': k('Greek government public map service (licence not stated; cited as public government data)', 'ギリシャ政府公開地図サービス（ライセンス不明記；公開政府データとして引用）', 'Service cartographique public du gouvernement grec (licence non précisée ; cité comme données publiques)', '그리스 정부 공개 지도 서비스(라이선스 미명시; 공개 정부 데이터로 인용)', 'Serviço público de mapas do governo grego (licença não indicada; citado como dados públicos governamentais)', 'Öffentlicher Kartendienst der griechischen Regierung (Lizenz nicht angegeben; als öffentliche Regierungsdaten zitiert)', 'ग्रीस सरकारी सार्वजनिक मानचित्र सेवा (लाइसेंस अघोषित; सार्वजनिक सरकारी डेटा के रूप में उद्धृत)', 'Servicio público de mapas del Gobierno de Grecia (licencia no indicada; citado como datos públicos gubernamentales)'),
  '摩尔多瓦官方统计开放数据': k('Official statistical open data of Moldova', 'モルドバの公式統計オープンデータ', 'Données ouvertes officielles des statistiques de Moldavie', '몰도바 공식 통계 오픈 데이터', 'Dados abertos estatísticos oficiais da Moldávia', 'Offene Daten der amtlichen Statistik Moldaus', 'मोल्दोवा का आधिकारिक सांख्यिकीय खुला डेटा', 'Datos abiertos oficiales de estadística de Moldavia'),
  '马来西亚政府开放数据（data.gov.my，CC BY 4.0）': k('Malaysian government open data (data.gov.my, CC BY 4.0)', 'マレーシア政府オープンデータ（data.gov.my、CC BY 4.0）', 'Données ouvertes du gouvernement malaisien (data.gov.my, CC BY 4.0)', '말레이시아 정부 오픈 데이터(data.gov.my, CC BY 4.0)', 'Dados abertos do governo da Malásia (data.gov.my, CC BY 4.0)', 'Offene Daten der malaysischen Regierung (data.gov.my, CC BY 4.0)', 'मलेशियाई सरकार खुला डेटा (data.gov.my, CC BY 4.0)', 'Datos abiertos del Gobierno de Malasia (data.gov.my, CC BY 4.0)')
};

const csv = parseCsv(readFileSync(resolve(root, 'open-data/v1.1-source-terms.csv'), 'utf8'));
const rawNames = [...new Set(csv.map(r => (r.src_name || '').trim()).filter(Boolean))];
const rawLicenses = [...new Set(csv.map(r => (r.src_license || '').trim()).filter(Boolean))];
const sourceNames = {}, sourceLicenses = {};
for (const raw of rawNames) {
  const en = fixes[raw] || english(raw);
  const values = LANGS.map(l => displayName(raw, l, en));
  values[LANGS.indexOf('zh')] = raw;
  sourceNames[raw] = values;
}
for (const raw of rawLicenses) {
  const reviewed = licData[raw];
  const ex = LICENSES[raw];
  const values = LANGS.map((l, i) => {
    if (reviewed && typeof reviewed[l] === 'string' && reviewed[l].trim()) return reviewed[l];
    if (l === 'zh') return raw;
    if (ex) return ex[l];
    if (!HAN.test(raw)) return raw;
    const clean = generic(raw, l);
    return (l === 'ja' || HAN.test(clean)) ? generic(raw, 'en') : clean;
  });
  if (raw.startsWith('国土数値情報ダウンロードサービス利用約款')) {
    const translated = LICENSES[raw];
    if (translated) for (const l of ['en','fr','ko','pt','de','hi','es']) values[LANGS.indexOf(l)] = translated[l];
  }
  sourceLicenses[raw] = values;
}
const KANA = /[\u3040-\u30ff]/;
const HANGUL = /[\uac00-\ud7af\u1100-\u11ff]/;
const DEVA = /[\u0900-\u097f]/;
function assertLocalized(label, values, raw) {
  if (!Array.isArray(values) || values.length !== LANGS.length) throw new Error(`${label}: expected ${LANGS.length} values`);
  LANGS.forEach((l, i) => {
    const s = String(values[i] ?? '');
    if (!s.trim()) throw new Error(`${label} [${l}] is empty: ${raw}`);
    if (l === 'zh') return;
    if (l !== 'ja' && HAN.test(s)) throw new Error(`${label} [${l}] has Han residue: ${raw}`);
    if (l !== 'ja' && KANA.test(s)) throw new Error(`${label} [${l}] has kana residue: ${raw}`);
    if (l !== 'ko' && HANGUL.test(s)) throw new Error(`${label} [${l}] has Hangul residue: ${raw}`);
    if (l !== 'hi' && DEVA.test(s)) throw new Error(`${label} [${l}] has Devanagari residue: ${raw}`);
  });
}
for (const [raw, values] of Object.entries(sourceNames)) assertLocalized('source_names', values, raw);
for (const [raw, values] of Object.entries(sourceLicenses)) assertLocalized('source_licenses', values, raw);
for (const [key, values] of Object.entries(PHRASES9)) {
  if (values.length !== LANGS.length || values[1] !== key) throw new Error(`phrases: bad nine-language row for ${key}`);
  assertLocalized('phrases', values, key);
}
// Guard against the old LOC-index drift: every shared wording must match its exact locale slot.
for (const [phrasesKey, w] of [['官方直采', W.direct], ['替代源', W.fallback], ['现行版', W.current], ['经 HDX', W.viaHdx]]) {
  for (const l of LOC) {
    const got = PHRASES[phrasesKey][LOC.indexOf(l)];
    if (got !== w[l]) throw new Error(`locale drift for ${phrasesKey} [${l}]: ${got} != ${w[l]}`);
  }
}

function assertSourceTermsRegression() {
  const fail = msg => { throw new Error(`source-terms regression: ${msg}`); };
  const examples = {
    'GADM 4.1（西撒哈拉独立单元，ADM0/ADM1）': [['fr', 'Sahara occidental, unité indépendante'], ['pt', 'Sara Ocidental, unidade independente'], ['de', 'Westsahara, eigenständige Einheit'], ['es', 'Sahara Occidental, unidad independiente'], ['hi', 'पश्चिमी सहारा, स्वतंत्र इकाई'], ['ko', '서사하라, 독립 단위']],
    'US Census TIGER/Line（Guam county subdivisions）': [['en', 'US Census TIGER/Line (Guam county subdivisions)'], ['fr', 'US Census TIGER/Line (Guam county subdivisions)'], ['ja', 'US Census TIGER/Line (Guam county subdivisions)']],
    'BIG Ina-GeoPortal 全国行政区划 Kabupaten/Kota（edisi Juni 2026，官方直采）': [['fr', 'divisions administratives nationales'], ['pt', 'divisões administrativas nacionais'], ['de', 'nationale Verwaltungsgliederungen'], ['es', 'divisiones administrativas nacionales']],
    '以色列区/分区（geoBoundaries gbOpen 2021，Wikimedia 源）': [['fr', 'districts israéliens/sous-districts ('], ['pt', 'distritos de Israel/subdistritos (']],
    'ISTAT Confini delle unità amministrative a fini statistici（意大利国家统计局官方边界）': [['fr', 'limites officielles de l’Institut national de la statistique italien'], ['pt', 'limites oficiais do Instituto Nacional de Estatística Italiano'], ['de', 'offizielle Grenzen des Italienischen Nationalen Statistikinstituts'], ['es', 'límites oficiales del Instituto Nacional de Estadística de Italia'], ['ko', '이탈리아 국가통계연구소 공식 경계'], ['hi', 'इतालवी राष्ट्रीय सांख्यिकी संस्थान की आधिकारिक सीमाएँ']],
    'IEBC 县/副县边界（OCHA ROSEA / HDX，gbHumanitarian 2018）': [['fr', 'limites de district/sous-comté'], ['pt', 'limites de distrito/subcondado'], ['de', 'Bezirks-/Unterbezirksgrenzen'], ['es', 'límites de distrito/subcondado']],
    'IEBC 副县边界（OCHA ROSEA）+ RCMRD 县界（gbOpen 2020）': [['fr', 'limites de sous-comté'], ['pt', 'limites de subcondado'], ['de', 'Unterbezirksgrenzen'], ['es', 'límites de subcondado']],
    '马来西亚政府开放数据 data.gov.my 行政区划边界 admin_2_district（DOSM 行政区划）': [['fr', 'Gouvernement malaisien – données ouvertes'], ['pt', 'Governo da Malásia – dados abertos'], ['de', 'Regierung Malaysias – offene Daten'], ['es', 'Gobierno de Malasia – datos abiertos']],
    '尼泊尔 77 县边界（npl_bnd_political_admin2，源：尼泊尔政府）': [['fr', 'Népal 77 limites de district'], ['pt', 'Nepal 77 limites de distrito'], ['de', 'Nepal 77 Bezirksgrenzen'], ['es', 'Nepal 77 límites de distrito']],
    '菲律宾行政区划边界（OCHA COD-AB，上游=NAMRIA + PSA）': [['fr', 'Limites administratives des Philippines'], ['pt', 'Limites administrativos das Filipinas'], ['de', 'Verwaltungsgrenzen der Philippinen'], ['es', 'Límites administrativos de Filipinas']],
    '菲律宾行政区划边界（OCHA COD-AB: phl_admbnda_adm2_psa_namria_20231106，上游=NAMRIA + PSA）': [['fr', 'phl_admbnda_adm2_psa_namria_20231106'], ['de', 'Verwaltungsgrenzen der Philippinen'], ['es', 'Límites administrativos de Filipinas']],
    '泰国行政区划边界（OCHA COD-AB: tha_admbnda_adm2_rtsd_20190221，上游=Royal Thai Survey Department）': [['fr', 'Limites administratives de Thaïlande'], ['pt', 'Limites administrativos da Tailândia'], ['de', 'Verwaltungsgrenzen Thailands'], ['es', 'Límites administrativos de Tailandia']],
    '越南行政区划边界（OCHA COD-AB，上游=OCHA ROAP + 越南政府）': [['fr', 'Limites administratives du Viêt Nam'], ['pt', 'Limites administrativos do Vietnã'], ['de', 'Verwaltungsgrenzen Vietnams'], ['es', 'Límites administrativos de Vietnam']]
  };
  for (const ver of ['2014-03-06','2015-06-08','2016-07-07','2018-06-08','2020-07-27','2024-03-07']) {
    examples[`ANCPI 罗马尼亚行政单元 (INSPIRE AdministrativeUnit) ${ver}`] = [
      ['fr', `ANCPI unités administratives roumaines (INSPIRE AdministrativeUnit) ${ver}`],
      ['pt', `ANCPI unidades administrativas da Roménia (INSPIRE AdministrativeUnit) ${ver}`],
      ['de', `ANCPI rumänische Verwaltungseinheiten (INSPIRE AdministrativeUnit) ${ver}`],
      ['es', `ANCPI unidades administrativas de Rumanía (INSPIRE AdministrativeUnit) ${ver}`],
      ['hi', `ANCPI रोमानिया की प्रशासनिक इकाइयाँ (INSPIRE AdministrativeUnit) ${ver}`]
    ];
  }
  if (Object.keys(examples).length !== 19) fail('expected 19 confirmed examples');
  for (const [raw, rows] of Object.entries(examples)) {
    const vals = sourceNames[raw];
    if (!vals) fail(`missing 19-example key: ${raw}`);
    for (const [l, expected] of rows) {
      const v = vals[LANGS.indexOf(l)];
      if (!v || !v.includes(expected)) fail(`19-example mismatch ${raw} [${l}]: ${v}`);
    }
  }
  const saharaGlue = /occidentalunité|Ocidentalunidade|Westsaharaeigenständige|Occidentalunidad|सहारास्वतंत्र|서사하라독립/;
  const yearRe = /\d{4}-\d{2}-\d{2}|\d{4}/g;
  for (const [raw, vals] of Object.entries(sourceNames)) {
    for (const l of LANGS) {
      if (l === 'zh') continue;
      const v = vals[LANGS.indexOf(l)];
      if (/[A-Za-zÀ-ÿ0-9]\(/.test(v)) fail(`missing space before "(": ${raw} [${l}] => ${v}`);
      if (saharaGlue.test(v)) fail(`glued Sahara label: ${raw} [${l}] => ${v}`);
      for (const y of new Set(raw.match(yearRe) || [])) if (!v.includes(y)) fail(`year/date token lost: ${raw} [${l}] missing ${y}`);
    }
  }
  const ibgeKeys = Object.keys(sourceNames).filter(k => /^IBGE Malha Municipal \d{4}（官方直采）$/.test(k));
  if (!ibgeKeys.length) fail('IBGE Malha Municipal labels missing');
  for (const raw of ibgeKeys) {
    const y = raw.match(/\d{4}/)[0];
    for (const l of LANGS) {
      const v = sourceNames[raw][LANGS.indexOf(l)];
      if (!v.includes(`IBGE Malha Municipal ${y}`)) fail(`IBGE brand/year lost: ${raw} [${l}] => ${v}`);
      if (l !== 'zh' && !v.includes(`IBGE Malha Municipal ${y} (`)) fail(`IBGE parentheses spacing: ${raw} [${l}] => ${v}`);
    }
  }
  const ibgeLic = sourceLicenses['IBGE 开放数据（署名）'];
  if (!ibgeLic || ibgeLic.length !== LANGS.length || ibgeLic.some(v => !v.includes('IBGE'))) fail('IBGE license keyword missing');
  const bpsRaw = 'BPS 行政区划边界（OCHA COD-AB: idn_admbnda_adm2_bps_20200401，上游=印度尼西亚中央统计局 BPS）';
  if (!sourceNames[bpsRaw]) fail('BPS key missing');
  for (const l of LANGS) {
    const v = sourceNames[bpsRaw][LANGS.indexOf(l)];
    if (/BPS\)\s*BPS/.test(v) || (v.match(/\bBPS\b/g) || []).length !== 2) fail(`BPS duplicate/missing [${l}] => ${v}`);
  }
  const cc = sourceLicenses['CC BY 4.0'];
  if (!cc || cc.length !== LANGS.length || cc.some(v => v !== 'CC BY 4.0')) fail('CC BY 4.0 license keyword must be exact in nine locales');
  const licKeyword = /CC BY(?:-IGO)?(?: 4\.0| 3\.0 IGO| 3\.0)?|CC0(?: 1\.0)?|ODbL(?: 1\.0)?|GADM(?: 4\.1)?|OGL-ROU-1\.0/g;
  for (const [raw, vals] of Object.entries(sourceLicenses)) {
    const tokens = raw.match(licKeyword) || [];
    for (const l of LANGS) {
      const v = vals[LANGS.indexOf(l)];
      for (const token of tokens) {
        if (['CC BY', 'CC0', 'ODbL', 'GADM'].includes(token)) continue;
        if (!v.includes(token)) fail(`license keyword lost: ${raw} [${l}] missing ${token}`);
      }
    }
  }
}
assertSourceTermsRegression();

const data = { schema_version: 1, languages: LANGS, source_names: sourceNames, source_licenses: sourceLicenses, phrases: PHRASES9 };
const out = resolve(root, 'assets/data/source-terms-i18n.json');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(data), 'utf8');
const js = `/* Generated from scripts/countries/build_source_terms_i18n.mjs; raw release metadata stays untouched. */
(function(root){'use strict';var data=${JSON.stringify(data)};
function idx(lang){lang=String(lang||'en').toLowerCase().split('-')[0];var i=data.languages.indexOf(lang);return i<0?0:i;}
function text(v,lang){var s=String(v||''),i=idx(lang);if(i===1)return s;var ks=Object.keys(data.phrases).sort(function(a,b){return b.length-a.length;});for(var j=0;j<ks.length;j++)s=s.split(ks[j]).join(data.phrases[ks[j]][i]);return s;}
root.GTAMAP_SOURCE_I18N={data:data,name:function(v,lang){var i=idx(lang);return (data.source_names[v]||[])[i]||String(v||'');},license:function(v,lang){var i=idx(lang);return (data.source_licenses[v]||[])[i]||String(v||'');},text:text};
if(typeof module==='object'&&module.exports)module.exports=root.GTAMAP_SOURCE_I18N;})(typeof window!=='undefined'?window:globalThis);
`;
writeFileSync(resolve(root, 'assets/js/source-terms-i18n.js'), js, 'utf8');
console.log('generated', rawNames.length, 'source names and', rawLicenses.length, 'licenses');
for (const l of LOC) {
  const i = LANGS.indexOf(l);
  const badN = Object.entries(sourceNames).filter(([, v]) => HAN.test(v[i]));
  const badL = Object.entries(sourceLicenses).filter(([, v]) => HAN.test(v[i]));
  console.log(l, 'Han names', badN.length, 'Han licenses', badL.length, badN.slice(0, 2).map(x => x[0].slice(0, 35)));
}
