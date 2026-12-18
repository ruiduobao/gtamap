/* Country/territory directory enhancement: accessible search by localized
   names/aliases/ISO3, entity-type filter from data-entity-type, A-Z / Z-A
   sorting, live status and empty state. Progressive enhancement only: it never
   removes or rewrites the static links. */
(function () {
  'use strict';

  var DOC = document;

  var STRINGS = {
    en: {
      searchLabel: 'Search countries and territories',
      searchPlaceholder: 'Search by country name or ISO3 code (e.g. Brazil / BRA)',
      typeLabel: 'Filter by type',
      typeAll: 'All types',
      typeCountry: 'Countries',
      typeRegion: 'Regions',
      sortLabel: 'Sort order',
      sortAZ: 'A–Z',
      sortZA: 'Z–A',
      statusAll: 'Showing all {total} countries and territories',
      statusFiltered: 'Showing {shown} of {total} countries and territories',
      emptyTitle: 'No matching countries/territories',
      emptyHint: 'Try clearing the search or setting the type filter back to “All types”.',
      clear: 'Clear search',
      reset: 'Clear search and filters'
    },
    zh: {
      searchLabel: '搜索国家和地区',
      searchPlaceholder: '搜索国家名或 ISO3 码（如 巴西 / BRA / Brazil）',
      typeLabel: '按类型筛选',
      typeAll: '全部类型',
      typeCountry: '国家',
      typeRegion: '地区',
      sortLabel: '排序方式',
      sortAZ: 'A–Z',
      sortZA: 'Z–A',
      statusAll: '显示全部 {total} 个国家和地区',
      statusFiltered: '显示 {total} 个国家和地区中的 {shown} 个',
      emptyTitle: '没有匹配的国家/区域',
      emptyHint: '试试清空搜索，或把类型筛选取回「全部类型」。',
      clear: '清空搜索',
      reset: '清空搜索和筛选'
    },
    ja: {
      searchLabel: '国・地域を検索',
      searchPlaceholder: '国名または ISO3 コードで検索（例：Brazil / BRA）',
      typeLabel: '種別で絞り込む',
      typeAll: 'すべての種別',
      typeCountry: '国',
      typeRegion: '地域',
      sortLabel: '並べ替え',
      sortAZ: 'A–Z',
      sortZA: 'Z–A',
      statusAll: '全 {total} の国・地域を表示',
      statusFiltered: '{total} の国・地域のうち {shown} を表示',
      emptyTitle: '該当する国・地域がありません',
      emptyHint: '検索語を消すか、種別フィルターを「すべての種別」に戻してみてください。',
      clear: '検索をクリア',
      reset: '検索とフィルターをクリア'
    },
    fr: {
      searchLabel: 'Rechercher des pays et territoires',
      searchPlaceholder: 'Rechercher par nom de pays ou code ISO3 (ex. Brazil / BRA)',
      typeLabel: 'Filtrer par type',
      typeAll: 'Tous les types',
      typeCountry: 'Pays',
      typeRegion: 'Territoires',
      sortLabel: 'Ordre de tri',
      sortAZ: 'A–Z',
      sortZA: 'Z–A',
      statusAll: 'Affichage des {total} pays et territoires',
      statusFiltered: 'Affichage de {shown} sur {total} pays et territoires',
      emptyTitle: 'Aucun pays/territoire correspondant',
      emptyHint: 'Essayez d’effacer la recherche ou de remettre le filtre de type sur « Tous les types ».',
      clear: 'Effacer la recherche',
      reset: 'Effacer la recherche et les filtres'
    },
    ko: {
      searchLabel: '국가 및 지역 검색',
      searchPlaceholder: '국가명 또는 ISO3 코드로 검색(예: Brazil / BRA)',
      typeLabel: '유형으로 필터',
      typeAll: '모든 유형',
      typeCountry: '국가',
      typeRegion: '지역',
      sortLabel: '정렬 순서',
      sortAZ: 'A–Z',
      sortZA: 'Z–A',
      statusAll: '전체 {total}개 국가/지역 표시',
      statusFiltered: '{total}개 국가/지역 중 {shown}개 표시',
      emptyTitle: '일치하는 국가/지역이 없습니다',
      emptyHint: '검색어를 지우거나 유형 필터를 “모든 유형”으로 되돌려 보세요.',
      clear: '검색 지우기',
      reset: '검색 및 필터 지우기'
    },
    pt: {
      searchLabel: 'Pesquisar países e territórios',
      searchPlaceholder: 'Pesquisar por nome do país ou código ISO3 (ex.: Brazil / BRA)',
      typeLabel: 'Filtrar por tipo',
      typeAll: 'Todos os tipos',
      typeCountry: 'Países',
      typeRegion: 'Territórios',
      sortLabel: 'Ordem de classificação',
      sortAZ: 'A–Z',
      sortZA: 'Z–A',
      statusAll: 'Mostrando todos os {total} países e territórios',
      statusFiltered: 'Mostrando {shown} de {total} países e territórios',
      emptyTitle: 'Nenhum país/território correspondente',
      emptyHint: 'Tente limpar a busca ou voltar o filtro de tipo para “Todos os tipos”.',
      clear: 'Limpar pesquisa',
      reset: 'Limpar pesquisa e filtros'
    },
    de: {
      searchLabel: 'Länder und Gebiete suchen',
      searchPlaceholder: 'Nach Ländername oder ISO3-Code suchen (z. B. Brazil / BRA)',
      typeLabel: 'Nach Typ filtern',
      typeAll: 'Alle Typen',
      typeCountry: 'Länder',
      typeRegion: 'Gebiete',
      sortLabel: 'Sortierung',
      sortAZ: 'A–Z',
      sortZA: 'Z–A',
      statusAll: 'Alle {total} Länder und Gebiete werden angezeigt',
      statusFiltered: '{shown} von {total} Ländern und Gebieten werden angezeigt',
      emptyTitle: 'Keine passenden Länder/Gebiete',
      emptyHint: 'Leeren Sie die Suche oder setzen Sie den Typfilter auf „Alle Typen“ zurück.',
      clear: 'Suche löschen',
      reset: 'Suche und Filter löschen'
    },
    hi: {
      searchLabel: 'देश और क्षेत्र खोजें',
      searchPlaceholder: 'देश के नाम या ISO3 कोड से खोजें (जैसे Brazil / BRA)',
      typeLabel: 'प्रकार के अनुसार फ़िल्टर करें',
      typeAll: 'सभी प्रकार',
      typeCountry: 'देश',
      typeRegion: 'क्षेत्र',
      sortLabel: 'क्रमबद्ध करें',
      sortAZ: 'A–Z',
      sortZA: 'Z–A',
      statusAll: 'सभी {total} देश/क्षेत्र दिखाए जा रहे हैं',
      statusFiltered: '{total} देशों/क्षेत्रों में से {shown} दिखाए जा रहे हैं',
      emptyTitle: 'कोई मेल खाता देश/क्षेत्र नहीं',
      emptyHint: 'खोज हटाएँ या प्रकार फ़िल्टर को “सभी प्रकार” पर लौटाएँ।',
      clear: 'खोज साफ़ करें',
      reset: 'खोज और फ़िल्टर साफ़ करें'
    },
    es: {
      searchLabel: 'Buscar países y territorios',
      searchPlaceholder: 'Busque por nombre de país o código ISO3 (p. ej. Brasil / BRA)',
      typeLabel: 'Filtrar por tipo',
      typeAll: 'Todos los tipos',
      typeCountry: 'Países',
      typeRegion: 'Territorios',
      sortLabel: 'Orden de clasificación',
      sortAZ: 'A–Z',
      sortZA: 'Z–A',
      statusAll: 'Mostrando todos los {total} países y territorios',
      statusFiltered: 'Mostrando {shown} de {total} países y territorios',
      emptyTitle: 'No hay países/territorios coincidentes',
      emptyHint: 'Pruebe a borrar la búsqueda o a devolver el filtro de tipo a «Todos los tipos».',
      clear: 'Borrar búsqueda',
      reset: 'Borrar búsqueda y filtros'
    }
  };

  function locale() {
    var raw = (DOC.documentElement.getAttribute('lang') || 'en').toLowerCase();
    var base = raw.split('-')[0];
    return STRINGS[base] ? base : 'en';
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function format(template, values) {
    return String(template).replace(/\{(\w+)\}/g, function (match, key) {
      return Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match;
    });
  }

  function normalize(value) {
    var text = String(value == null ? '' : value);
    try { text = text.normalize('NFKD'); } catch (e) { /* older engines */ }
    text = text.replace(/[\u0300-\u036f]/g, '').toLowerCase();
    try {
      text = text.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ');
    } catch (e) {
      text = text.replace(/[^0-9a-z\u00c0-\u024f\u0400-\u04ff\u0900-\u097f\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+/g, ' ');
    }
    return text.replace(/\s+/g, ' ').trim();
  }

  var CJK_TOKEN = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;

  function tokenMatches(item, token) {
    if (CJK_TOKEN.test(token)) return item.search.indexOf(token) !== -1;
    return item.padded.indexOf(' ' + token) !== -1;
  }

  function toolsMarkup(s) {
    return '<div class="country-directory-search">' +
      '<label class="country-directory-label" for="country-directory-search">' + escapeHtml(s.searchLabel) + '</label>' +
      '<div class="country-directory-search-row">' +
      '<input id="country-directory-search" class="country-directory-input" type="search" inputmode="search" ' +
      'autocomplete="off" spellcheck="false" placeholder="' + escapeHtml(s.searchPlaceholder) + '" ' +
      'aria-describedby="country-directory-status" aria-keyshortcuts="/" data-directory-search>' +
      '<button type="button" class="country-directory-clear" data-directory-clear hidden>' + escapeHtml(s.clear) + '</button>' +
      '</div></div>' +
      '<div class="country-directory-filter">' +
      '<label class="country-directory-label" for="country-directory-type">' + escapeHtml(s.typeLabel) + '</label>' +
      '<select id="country-directory-type" class="country-directory-select" data-directory-type>' +
      '<option value="">' + escapeHtml(s.typeAll) + '</option>' +
      '<option value="country">' + escapeHtml(s.typeCountry) + '</option>' +
      '<option value="region">' + escapeHtml(s.typeRegion) + '</option>' +
      '</select></div>' +
      '<div class="country-directory-filter country-directory-sort">' +
      '<label class="country-directory-label" for="country-directory-sort">' + escapeHtml(s.sortLabel) + '</label>' +
      '<select id="country-directory-sort" class="country-directory-select" data-directory-sort>' +
      '<option value="az">' + escapeHtml(s.sortAZ) + '</option>' +
      '<option value="za">' + escapeHtml(s.sortZA) + '</option>' +
      '</select></div>' +
      '<p class="country-directory-status" id="country-directory-status" data-directory-status ' +
      'role="status" aria-live="polite" aria-atomic="true"></p>' +
      '<div class="country-directory-empty" data-directory-empty hidden>' +
      '<p class="country-directory-empty-title">' + escapeHtml(s.emptyTitle) + '</p>' +
      '<p class="country-directory-empty-hint">' + escapeHtml(s.emptyHint) + '</p>' +
      '<button type="button" class="country-directory-reset" data-directory-reset>' + escapeHtml(s.reset) + '</button>' +
      '</div>';
  }

  function ensureTools(root, s) {
    var tools = root.querySelector('[data-directory-tools]');
    if (!tools) {
      tools = DOC.createElement('div');
      tools.className = 'country-directory-tools';
      tools.setAttribute('data-directory-tools', '');
      tools.setAttribute('role', 'search');
      tools.setAttribute('aria-label', s.searchLabel);
      tools.innerHTML = toolsMarkup(s);
      var anchor = root.querySelector('.country-letter-nav');
      if (anchor && anchor.parentNode === root) root.insertBefore(tools, anchor);
      else {
        var firstGroup = root.querySelector('.country-group');
        if (firstGroup && firstGroup.parentNode === root) root.insertBefore(tools, firstGroup);
        else root.appendChild(tools);
      }
    } else {
      tools.hidden = false;
      if (!tools.getAttribute('role')) tools.setAttribute('role', 'search');
      if (!tools.getAttribute('aria-label')) tools.setAttribute('aria-label', s.searchLabel);
      if (!tools.querySelector('[data-directory-search]')) tools.innerHTML = toolsMarkup(s);
    }
    var search = tools.querySelector('[data-directory-search]');
    var type = tools.querySelector('[data-directory-type]');
    var sort = tools.querySelector('[data-directory-sort]');
    var status = tools.querySelector('[data-directory-status]');
    var empty = tools.querySelector('[data-directory-empty]');
    var clear = tools.querySelector('[data-directory-clear]');
    var reset = tools.querySelector('[data-directory-reset]');
    if (!search.id) search.id = 'country-directory-search';
    if (!type.id) type.id = 'country-directory-type';
    if (!sort) {
      var sortWrap = DOC.createElement('div');
      sortWrap.className = 'country-directory-filter country-directory-sort';
      sortWrap.innerHTML = '<label class="country-directory-label" for="country-directory-sort">' +
        escapeHtml(s.sortLabel) + '</label><select id="country-directory-sort" class="country-directory-select" ' +
        'data-directory-sort><option value="az">' + escapeHtml(s.sortAZ) + '</option>' +
        '<option value="za">' + escapeHtml(s.sortZA) + '</option></select>';
      if (status && status.parentNode === tools) tools.insertBefore(sortWrap, status);
      else tools.appendChild(sortWrap);
      sort = sortWrap.querySelector('[data-directory-sort]');
    }
    if (!sort.id) sort.id = 'country-directory-sort';
    if (!status) {
      status = DOC.createElement('p');
      status.className = 'country-directory-status';
      status.id = 'country-directory-status';
      status.setAttribute('data-directory-status', '');
      status.setAttribute('role', 'status');
      status.setAttribute('aria-live', 'polite');
      status.setAttribute('aria-atomic', 'true');
      tools.appendChild(status);
    }
    if (!clear) {
      clear = DOC.createElement('button');
      clear.type = 'button';
      clear.className = 'country-directory-clear';
      clear.setAttribute('data-directory-clear', '');
      clear.textContent = s.clear;
      search.parentNode.appendChild(clear);
    }
    if (!empty) {
      empty = DOC.createElement('div');
      empty.className = 'country-directory-empty';
      empty.setAttribute('data-directory-empty', '');
      empty.innerHTML = '<p class="country-directory-empty-title">' + escapeHtml(s.emptyTitle) + '</p>' +
        '<p class="country-directory-empty-hint">' + escapeHtml(s.emptyHint) + '</p>';
      tools.appendChild(empty);
    }
    if (!reset) {
      reset = DOC.createElement('button');
      reset.type = 'button';
      reset.className = 'country-directory-reset';
      reset.setAttribute('data-directory-reset', '');
      reset.textContent = s.reset;
      empty.appendChild(reset);
    }
    return { tools: tools, search: search, type: type, sort: sort, status: status, empty: empty, clear: clear, reset: reset };
  }

  function collectItems(root) {
    var items = [];
    var lis = root.querySelectorAll('.country-directory > li');
    for (var i = 0; i < lis.length; i++) {
      var li = lis[i];
      var link = li.querySelector('a');
      if (!link) continue;
      var codeEl = li.querySelector('.country-code') || link.querySelector('.country-code');
      var iso = (codeEl ? codeEl.textContent : (li.getAttribute('data-iso3') || link.getAttribute('data-iso3') || '')).trim().toUpperCase();
      var nameEl = li.querySelector('.country-name');
      var name;
      if (nameEl) name = nameEl.textContent.trim();
      else {
        var clone = link.cloneNode(true);
        var codes = clone.querySelectorAll('.country-code');
        for (var j = 0; j < codes.length; j++) codes[j].parentNode.removeChild(codes[j]);
        name = clone.textContent.replace(/\s+/g, ' ').trim();
      }
      var rawSearch = li.getAttribute('data-search') || link.getAttribute('data-search') || '';
      var otherNames = li.getAttribute('data-names') || link.getAttribute('data-names') || '';
      var entity = (li.getAttribute('data-entity-type') || link.getAttribute('data-entity-type') || '').trim().toLowerCase();
      if (entity !== 'region') entity = 'country';
      var haystack = normalize(rawSearch + ' ' + otherNames + ' ' + name + ' ' + iso);
      items.push({
        li: li, link: link, iso: iso, isoLower: iso.toLowerCase(), name: name, entity: entity,
        search: haystack, padded: ' ' + haystack
      });
    }
    return items;
  }

  function initDirectory(root) {
    if (root.getAttribute('data-directory-ready') === '1') return;
    if (!root.querySelector('.country-directory')) return;
    root.setAttribute('data-directory-ready', '1');
    var s = STRINGS[locale()];
    var controls = ensureTools(root, s);
    var search = controls.search;
    var typeSelect = controls.type;
    var sortSelect = controls.sort;
    var statusEl = controls.status;
    var emptyEl = controls.empty;
    var clearBtn = controls.clear;
    var resetBtn = controls.reset;
    var items = collectItems(root);
    var total = items.length;
    var groups = [];
    var sections = root.querySelectorAll('.country-group');
    for (var g = 0; g < sections.length; g++) {
      var section = sections[g];
      groups.push({
        section: section,
        key: (section.id || '').replace(/^letter-/, ''),
        items: [],
        originalIndex: g
      });
    }
    for (var k = 0; k < items.length; k++) {
      var itemSection = items[k].li.closest ? items[k].li.closest('.country-group') : null;
      for (var m = 0; m < groups.length; m++) {
        if (groups[m].section === itemSection) { groups[m].items.push(items[k]); break; }
      }
    }
    var marker = DOC.createComment('country-directory-groups-end');
    if (groups.length) {
      var lastSection = groups[groups.length - 1].section;
      lastSection.parentNode.insertBefore(marker, lastSection.nextSibling);
    }
    var letterNav = root.querySelector('.country-letter-nav');
    var letterLinks = Array.prototype.slice.call(root.querySelectorAll('.country-letter-nav a[href^="#letter-"]'));
    var form = search.form;

    function applySort() {
      if (!groups.length) return;
      var mode = sortSelect && sortSelect.value === 'za' ? 'za' : 'az';
      var ordered = groups.slice().sort(function (a, b) {
        if (a.key === '#') return 1;
        if (b.key === '#') return -1;
        var diff = a.originalIndex - b.originalIndex;
        return mode === 'za' ? -diff : diff;
      });
      for (var gi = 0; gi < ordered.length; gi++) {
        marker.parentNode.insertBefore(ordered[gi].section, marker);
      }
      for (var gj = 0; gj < ordered.length; gj++) {
        var group = ordered[gj];
        var its = group.items.slice();
        if (mode === 'za') its.reverse();
        if (!its.length) continue;
        var ul = its[0].li.parentNode;
        for (var ii = 0; ii < its.length; ii++) ul.appendChild(its[ii].li);
      }
      if (letterNav) {
        for (var li = 0; li < ordered.length; li++) {
          var href = '#' + ordered[li].section.id;
          for (var ll = 0; ll < letterLinks.length; ll++) {
            if (letterLinks[ll].getAttribute('href') === href) {
              letterNav.appendChild(letterLinks[ll]);
              break;
            }
          }
        }
      }
    }

    function apply() {
      var query = normalize(search.value);
      var tokens = query ? query.split(' ').filter(function (t) { return !!t; }) : [];
      var type = typeSelect ? typeSelect.value : '';
      var isoExact = tokens.length === 1 && /^[a-z]{3}$/.test(tokens[0]) ? tokens[0] : '';
      var hasExactIso = false;
      if (isoExact) {
        for (var im = 0; im < items.length; im++) {
          if (items[im].isoLower === isoExact) { hasExactIso = true; break; }
        }
      }
      var shown = 0;
      for (var i = 0; i < items.length; i++) {
        var item = items[i];
        var ok;
        if (hasExactIso) {
          ok = item.isoLower === isoExact && (!type || item.entity === type);
        } else {
          ok = !type || item.entity === type;
          if (ok) {
            for (var t = 0; t < tokens.length; t++) {
              if (!tokenMatches(item, tokens[t])) { ok = false; break; }
            }
          }
        }
        item.li.hidden = !ok;
        if (ok) shown++;
      }
      for (var gi = 0; gi < groups.length; gi++) {
        var entry = groups[gi];
        var any = false;
        for (var ii = 0; ii < entry.items.length; ii++) {
          if (!entry.items[ii].li.hidden) { any = true; break; }
        }
        entry.section.hidden = !any;
      }
      for (var li = 0; li < letterLinks.length; li++) {
        var link = letterLinks[li];
        var href = link.getAttribute('href') || '';
        var id = href.charAt(0) === '#' ? href.slice(1) : '';
        var targetSection = id ? DOC.getElementById(id) : null;
        if (targetSection && targetSection.classList.contains('country-group')) link.hidden = targetSection.hidden;
      }
      var active = tokens.length > 0 || !!type;
      statusEl.textContent = active
        ? format(s.statusFiltered, { shown: shown, total: total })
        : format(s.statusAll, { total: total });
      emptyEl.hidden = shown !== 0;
      clearBtn.hidden = !search.value;
    }

    function bindOnce(el, event, fn) {
      if (!el || el.getAttribute('data-directory-bound-' + event)) return;
      el.setAttribute('data-directory-bound-' + event, '1');
      el.addEventListener(event, fn);
    }

    bindOnce(search, 'input', apply);
    bindOnce(search, 'search', apply);
    bindOnce(search, 'keydown', function (event) {
      if (event.key === 'Escape' && search.value) {
        event.preventDefault();
        event.stopPropagation();
        search.value = '';
        apply();
      } else if (event.key === 'Enter') {
        event.preventDefault();
      }
    });
    bindOnce(clearBtn, 'click', function () {
      search.value = '';
      apply();
      search.focus();
    });
    bindOnce(resetBtn, 'click', function () {
      search.value = '';
      if (typeSelect) typeSelect.value = '';
      apply();
      search.focus();
    });
    bindOnce(typeSelect, 'change', apply);
    bindOnce(sortSelect, 'change', function () { applySort(); apply(); });
    if (form) bindOnce(form, 'submit', function (event) { event.preventDefault(); apply(); });

    if (!DOC.documentElement.getAttribute('data-directory-shortcut-bound')) {
      DOC.documentElement.setAttribute('data-directory-shortcut-bound', '1');
      DOC.addEventListener('keydown', function (event) {
        if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
        var target = event.target;
        var tag = target && target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (target && target.isContentEditable)) return;
        var input = DOC.querySelector('.country-page [data-directory-search]') ||
          DOC.querySelector('[data-directory-search]');
        if (!input) return;
        event.preventDefault();
        input.focus();
        if (input.select) input.select();
      });
    }

    root.setAttribute('data-directory-count', String(total));
    applySort();
    apply();
  }

  function init() {
    var roots = DOC.querySelectorAll('.country-page');
    if (!roots.length) roots = [DOC.body];
    for (var i = 0; i < roots.length; i++) initDirectory(roots[i]);
  }

  if (DOC.readyState === 'loading') DOC.addEventListener('DOMContentLoaded', init);
  else init();
})();
