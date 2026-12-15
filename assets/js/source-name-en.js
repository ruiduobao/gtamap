/* English display labels for source metadata in map feature popups.
   The underlying GeoJSON/PMTiles properties are intentionally left untouched. */
(function (root) {
  'use strict';

  var replacements = [
    ['DANE MGN', 'DANE National Geostatistical Framework'],
    ['CDGE 官方 ArcGIS Online 组织直采', 'CDGE direct download from its official ArcGIS Online organization'],
    ['瑞士联邦地形局', 'Swiss Federal Office of Topography'],
    ['官方市镇边界', 'official municipal boundaries'],
    ['Esri 哥伦比亚 DatosAbiertos 镜像', 'Esri Colombia DatosAbiertos mirror'],
    ['西班牙国家地理院与国家统计局', 'Spanish National Geographic Institute and National Statistics Institute'],
    ['Esri España 镜像', 'Esri Spain mirror'],
    ['爱沙尼亚土地与空间局', 'Estonian Land and Spatial Board'],
    ['历史行政区划', 'historical administrative divisions'],
    ['法国国家地理信息局', 'French National Geographic Institute'],
    ['1 月 1 日状态', 'as of January 1'],
    ['英国国家统计局地理门户', 'UK Office for National Statistics geography portal'],
    ['国家法定边界', 'statutory national boundaries'],
    ['意大利国家统计局官方边界', 'official boundaries from the Italian National Institute of Statistics'],
    ['HNIT-Baltic 基于 geoportal.lt 官方数据的成果', 'HNIT-Baltic product based on official geoportal.lt data'],
    ['地方议会层', 'local council level'],
    ['NSO 口径', 'NSO definition'],
    ['soum 边界', 'soum boundaries'],
    ['77 县边界', '77 district boundaries'],
    ['源：尼泊尔政府', 'source: Government of Nepal'],
    ['葡萄牙国土总局官方行政底图', 'official administrative map from the Portuguese Directorate-General for Territory'],
    ['经 Esri Portugal 镜像', 'mirrored by Esri Portugal'],
    ['2026 现状', 'current as of 2026'],
    ['省/县界', 'provincial/county boundaries'],
    ['gbHumanitarian 2020，官方 pcode', 'gbHumanitarian 2020, official p-code'],
    ['市政边界', 'municipal boundaries'],
    ['土耳其省/县界', 'Turkish provincial/county boundaries'],
    ['OSM 经 geoBoundaries', 'OSM via geoBoundaries'],
    ['API Découpage administratif', 'Administrative Boundary API'],
    ['Administration du cadastre et de la topographie', 'Administration of Cadastre and Topography'],
    ['Biroul Naţional de Statistică al Republicii Moldova', 'National Bureau of Statistics of the Republic of Moldova'],
    ['ČÚZK RÚIAN', 'Czech Office for Surveying, Mapping and Cadastre (ČÚZK) RÚIAN'],
    ['DANE Marco Geoestadístico Nacional', 'DANE National Geostatistical Framework'],
    ['DGT Carta Administrativa Oficial de Portugal', 'Portugal Official Administrative Map'],
    ['GUGiK PRG', 'GUGiK PRG'],
    ['IGN《Capas SIG》', 'IGN GIS Layers'],
    ['ISTAT Confini delle unità amministrative a fini statistici', 'ISTAT Statistical Administrative Unit Boundaries'],
    ['LĢIA/CSB Ģeneralizētas teritoriālo vienību robežas', 'Latvia Geospatial Information Agency / Central Statistical Bureau generalized territorial-unit boundaries'],
    ['Lietuvos Respublikos savivaldybės', 'Municipalities of the Republic of Lithuania'],
    ['Maa- ja Ruumiamet', 'Estonian Land and Spatial Board'],
    ['Statistiska centralbyrån (SCB) Digitala gränser', 'Statistics Sweden (SCB) Digital Boundaries'],
    ['Danmarks Administrative Geografiske Inddeling', 'Danish Administrative Geographic Division'],
    ['Register prostorskih enot', 'Spatial Units Register'],
    ['National Land Numerical Information', 'National Land Numerical Information'],
    ['ΥΠΕΝ', 'YPEN'],
    ['Περιφέρειες / Περιφερειακές Ενότητες', 'Regions / Regional Units'],
    ['菲律宾行政区划边界', 'Philippine administrative boundaries'],
    ['马来西亚政府开放数据', 'Malaysian government open data'],
    ['蒙古', 'Mongolia'],
    ['尼泊尔', 'Nepal'],
    ['斯里兰卡调查部', 'Sri Lanka Survey Department'],
    ['希腊环境与能源部', 'Greek Ministry of Environment and Energy'],
    ['澳大利亚统计局', 'Australian Bureau of Statistics'],
    ['罗马尼亚行政单元', 'Romanian administrative units'],
    ['法国政府', 'French government'],
    ['人口普查', 'census'],
    ['哥伦比亚', 'Colombia'],
    ['葡萄牙国土总局', 'Portuguese Directorate-General for Territory'],
    ['GUGiK PRG 国家边界登记册', 'GUGiK PRG National Boundary Register'],
    ['行政区划边界', 'administrative boundaries'],
    ['行政区划', 'administrative divisions'],
    ['行政区域数据', 'administrative-area data'],
    ['行政区域', 'administrative areas'],
    ['行政单元', 'administrative units'],
    ['行政边界', 'administrative boundaries'],
    ['官方数字边界', 'official digital boundaries'],
    ['国家信息中心', 'National Informatics Centre'],
    ['国家地理信息局', 'National Geographic Information Agency'],
    ['国家统计局地理门户', 'national statistics office geography portal'],
    ['印度尼西亚中央统计局', 'Statistics Indonesia'],
    ['国家统计局', 'national statistics office'],
    ['政府开放数据', 'government open data'],
    ['官方开放数据', 'official open data'],
    ['官方直采', 'directly sourced from the official provider'],
    ['官方边界', 'official boundaries'],
    ['官方数据', 'official data'],
    ['国土数値情報', 'National Land Numerical Information'],
    ['行政区域データ', 'administrative-area data'],
    ['年版', ' edition'],
    ['现行版', 'current release'],
    ['替代源', 'fallback source'],
    ['经 HDX', 'via HDX'],
    ['经 geoBoundaries', 'via geoBoundaries'],
    ['基于', 'based on'],
    ['官方民政部沿革重建', 'official administrative-history reconstruction by the Ministry of Civil Affairs'],
    ['沿革重建', 'administrative-history reconstruction'],
    ['国家边界登记册', 'national boundary register'],
    ['开放 API', 'open API'],
    ['开放数据', 'open data'],
    ['行政区', 'administrative area'],
    ['区界', 'district boundaries'],
    ['边界', 'boundaries'],
    ['上游=', 'upstream: '],
    ['上游', 'upstream'],
    ['源：', 'source: '],
    ['县', 'districts'],
    ['省', 'province'],
    ['希腊', 'Greece'],
    ['菲律宾', 'Philippines'],
    ['马来西亚', 'Malaysia'],
    ['斯里兰卡', 'Sri Lanka'],
    ['罗马尼亚', 'Romania'],
    ['法国', 'France'],
    ['西班牙', 'Spain'],
    ['印度', 'India'],
    ['瑞士', 'Switzerland'],
    ['爱沙尼亚', 'Estonia'],
    ['新西兰', 'New Zealand'],
    ['爱尔兰', 'Ireland'],
    ['斯洛伐克', 'Slovakia'],
    ['中国', 'China'],
    ['官方', 'official'],
    ['数据', 'data'],
    ['版', 'edition']
  ];

  var exact = {
    'GADM（替代源）': 'GADM (fallback source)',
    'GADM(替代源)': 'GADM (fallback source)',
    'GADM (替代源)': 'GADM (fallback source)',
    'CTAmap v2.1 (Cheng et al., 2000–2026 官方民政部沿革重建)': 'CTAmap v2.1 (Cheng et al., 2000–2026; official administrative-history reconstruction by the Ministry of Civil Affairs)',
    'IGN BDDAE / INE Padrón（西班牙国家地理院与国家统计局，经 Esri España 镜像）': 'IGN BDDAE / INE Census Register (Spanish National Geographic Institute and National Statistics Institute; mirrored by Esri Spain)',
    'MLIT 国土数値情報 行政区域データ N03 2000年版（官方直采）': 'MLIT National Land Numerical Information, administrative-area dataset N03, 2000 edition (direct from the official provider)',
    'MLIT 国土数値情報 行政区域データ N03 2010年版（官方直采）': 'MLIT National Land Numerical Information, administrative-area dataset N03, 2010 edition (direct from the official provider)',
    'MLIT 国土数値情報 行政区域データ N03 2020年版（官方直采）': 'MLIT National Land Numerical Information, administrative-area dataset N03, 2020 edition (direct from the official provider)',
    'MLIT 国土数値情報 行政区域データ N03 2025年版（官方直采）': 'MLIT National Land Numerical Information, administrative-area dataset N03, 2025 edition (direct from the official provider)',
    '蒙古 soum 边界（COD cod-ab-mng，源：NSO Mongolia 2020-10-19）': 'Mongolia soum boundaries (COD cod-ab-mng; source: NSO Mongolia, 2020-10-19)',
    '尼泊尔 77 县边界（npl_bnd_political_admin2，源：尼泊尔政府）': 'Nepal 77 district boundaries (npl_bnd_political_admin2; source: Government of Nepal)',
    '土耳其省/县界（OSM 经 geoBoundaries gbOpen 2021）': 'Turkey provincial and district boundaries (OSM via geoBoundaries gbOpen, 2021)'
  };

  var nonEnglishScript = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af\u0370-\u03ff\u0400-\u04ff]/;

  function sourceNameEnglish(input) {
    var original = String(input == null ? '' : input).trim();
    if (!original) return '';
    if (Object.prototype.hasOwnProperty.call(exact, original)) return exact[original];

    var value = original
      .replace(/[（]/g, '(').replace(/[）]/g, ')').replace(/[，、]/g, ', ')
      .replace(/[：]/g, ': ').replace(/[／]/g, '/');
    replacements.forEach(function (pair) {
      value = value.split(pair[0]).join(pair[1]);
    });
    value = value.replace(/([A-Za-z0-9])\(/g, '$1 (').replace(/\s+/g, ' ').replace(/\s+([,.;:)])/g, '$1')
      .replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').trim();

    /* Never leak untranslated CJK/Greek/Cyrillic source text into the popup. */
    if (nonEnglishScript.test(value)) return 'Source name recorded in non-English metadata';
    return value || 'Source name recorded in dataset metadata';
  }

  root.GTAMAP_SOURCE_NAME_EN = sourceNameEnglish;
  if (typeof module === 'object' && module.exports) module.exports = sourceNameEnglish;
})(typeof window !== 'undefined' ? window : globalThis);
