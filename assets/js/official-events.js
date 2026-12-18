/* GTAmap 官方事件检索 / Official event lookup (download.html#events)
   挂载: <div id="official-event-browser"></div>
   依赖: GTAMAP.parseCSV、GTAMAP_DL、GTAMAP_COUNTRIES。
   策略: 仅在提交非空查询时 fetch all_events.csv + events_summary.csv；最多显示 20 行；
   source/legal_reference 纯文本，仅完整 http(s) 链接可点击。匹配顺序：精确事件 ID →
   精确 dataset → 精确地点代码/名称（可逗号/分号/空格分隔多实体；EU 为非国家组）→
   全文检索（<=3 个 ASCII 字符用词边界，避免 CHN/ABW 等子串误配）。每行只归并一次。
   新增可见键的英文回退见 LABELS；九语条目由 T20 写入 i18n-extra.js。 */
(function () {
  'use strict';

  var CAP = 20;
  var PROD_DATA_HOST = 'https://data.gtamapdata.org';
  var CODE_ALIAS = { BR: 'BRA' }; /* events_summary / BUILTIN_EVENTS 已证实映射 */
  var LABELS = {
    label: 'Event ID, place name, or document number',
    search: 'Search events',
    hint: 'Type an ID, place name, or document number.',
    loading: 'Loading events…',
    failed: 'Could not load events. Try again.',
    retry: 'Retry',
    date: 'Recorded date',
    source: 'Source',
    legal: 'Legal reference',
    basis: 'Date basis',
    precision: 'Date precision',
    details: 'Details',
    originalZh: 'Original text (Chinese)',
    /* 新增可见键（交 T20 九语；此处仅英文回退） */
    sourceTranslation: 'Translated source',
    datasets: 'Datasets',
    places: 'Matched places',
    explanation: 'Explanation',
    typeLabel: 'Type',
    confidence: 'Confidence',
    notStated: 'not stated',
    oneEvent: '1 event',
    events: '{n} events',
    showing: 'showing {shown} of {total}',
    noEvents: 'No matching events (0 of {total})',
    noDataset: 'No published event dataset for this place in v1.1.',
    nonStateEU: 'Transnational EU NUTS dataset (non-state); not assigned to a single country.',
    upstreamEurostat: 'Includes upstream Eurostat-sourced dataset(s): {datasets}.',
    sourceChangeNote: 'Source replacement record; not a confirmed administrative change.',
    coverageNote: 'Coverage/limitation note; not an administrative change.',
    lowConfidence: 'low — verify against the cited source'
  };

  function boot() {
    var root = document.getElementById('official-event-browser');
    var G = window.GTAMAP;
    if (!root || !G || typeof G.parseCSV !== 'function') return;

    function el(tag) { return document.createElement(tag); }
    function value(row, key) {
      var v = row[key];
      return v === undefined || v === null ? '' : String(v).trim();
    }
    function uiLang() {
      return (window.GTAMAP_I18N && typeof window.GTAMAP_I18N.getLang === 'function' && window.GTAMAP_I18N.getLang()) ||
        String(document.documentElement.lang || 'en').split('-')[0].toLowerCase();
    }
    function tr(name, params, fallback) {
      var key = 'simple.events.' + name;
      var text = typeof window.t === 'function' ? window.t(key, params) : key;
      if (!text || text === key) {
        text = fallback || LABELS[name] || name;
        if (params) {
          text = String(text).replace(/\{(\w+)\}/g, function (_, k) {
            return params[k] !== undefined && params[k] !== null ? String(params[k]) : '{' + k + '}';
          });
        }
      }
      return text;
    }
    function fmtNum(n) {
      var v = Number(n) || 0;
      if (G && typeof G.fmtInt === 'function') { try { return G.fmtInt(v); } catch (e) { /* fallthrough */ } }
      return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    }
    function needsChineseTag(text) {
      var s = String(text || '');
      return uiLang() !== 'zh' && /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(s) && !/[\u3040-\u30ff]/.test(s);
    }
    function eventSourceText(raw) {
      var text = String(raw || '');
      if (!text) return '';
      var helper = window.GTAMAP_SOURCE_I18N;
      if (!helper) return text;
      var lang = uiLang();
      if (helper.data && helper.data.source_names && Object.prototype.hasOwnProperty.call(helper.data.source_names, text)) return helper.name(text, lang);
      return typeof helper.text === 'function' ? helper.text(text, lang) : text;
    }
    function norm(s) {
      var str = String(s || '');
      try { str = str.normalize('NFKD').replace(/[\u0300-\u036f]/g, ''); } catch (e) { /* old engines */ }
      return str.toLowerCase().replace(/[’']/g, '').replace(/[\s,.;:()（）]+/g, ' ').trim();
    }

    var form = el('form'), caption = el('span'), input = el('input'), submit = el('button');
    var status = el('p'), retry = el('button'), summary = el('div'), results = el('div');
    var rows = null, pending = null, state = 'hint', summaryRows = null;
    var places = {}, placeKeys = {}, datasetMap = {}, datasetCanonical = {}, datasetSourceSample = {};
    var summaryByPlace = {}, rowById = {};

    caption.textContent = tr('label'); caption.style.display = 'block';
    input.type = 'search'; input.className = 'input'; input.autocomplete = 'off';
    input.setAttribute('aria-label', tr('label'));
    submit.type = 'submit'; submit.className = 'btn btn-primary btn-sm'; submit.style.marginTop = '0.6rem';
    submit.textContent = tr('search');
    var label = el('label'); label.style.display = 'block';
    label.appendChild(caption); label.appendChild(input);
    form.appendChild(label); form.appendChild(submit);
    status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    summary.className = 'event-result-summary'; summary.style.margin = '0.6rem 0 0.2rem'; summary.style.fontSize = '0.92rem';
    retry.type = 'button'; retry.className = 'btn btn-sm'; retry.textContent = tr('retry'); retry.hidden = true;
    root.appendChild(form); root.appendChild(status); root.appendChild(retry); root.appendChild(summary); root.appendChild(results);

    /* 地点表：countries.js 已证实代码/名称 + BR->BRA + EU 非国家组 */
    function addAlias(alias, code) {
      var key = norm(alias), list = placeKeys[key] || (placeKeys[key] = []);
      if (key && list.indexOf(code) === -1) list.push(code);
    }
    function buildPlaces() {
      var arr = window.GTAMAP_COUNTRIES || [];
      for (var i = 0; i < arr.length; i++) {
        var c = arr[i] || {}, code = c.i || c.iso3 || '';
        if (!code) continue;
        places[code] = { code: code, en: c.en || code, zh: c.zh || c.en || code, nonState: code === 'EU' || c.c === 'XX' };
        addAlias(code, code);
        addAlias(c.en, code);
        if (c.zh) addAlias(c.zh, code);
      }
      if (places.EU) { addAlias('European Union', 'EU'); addAlias('EU NUTS', 'EU'); addAlias('欧盟', 'EU'); }
      for (var alias in CODE_ALIAS) {
        if (Object.prototype.hasOwnProperty.call(CODE_ALIAS, alias) && places[CODE_ALIAS[alias]]) addAlias(alias, CODE_ALIAS[alias]);
      }
    }
    function placeTitle(p) {
      if (!p) return '';
      var zh = uiLang() === 'zh', name = zh ? (p.zh || p.en) : (p.en || p.zh);
      return zh ? ((name || p.code) + '（' + p.code + '）') : ((name || p.code) + ' (' + p.code + ')');
    }
    function exactPlaces(q) {
      var codes = placeKeys[norm(q)], out = [];
      if (codes) for (var i = 0; i < codes.length; i++) out.push(places[codes[i]]);
      return out;
    }
    function resolvePlaces(q) {
      var one = exactPlaces(q);
      if (one.length) return one;
      if (!/[,，;；、|\s]/.test(q)) return [];
      var parts = q.split(/[,，;；、|\s]+/).filter(function (s) { return s; });
      if (parts.length < 2) return [];
      var out = [], seen = {};
      for (var i = 0; i < parts.length; i++) {
        var hit = exactPlaces(parts[i]);
        if (hit.length !== 1) return [];
        if (!seen[hit[0].code]) { seen[hit[0].code] = true; out.push(hit[0]); }
      }
      return out.length >= 2 ? out : [];
    }

    /* 数据映射 */
    function canonicalFromDataset(dataset) {
      var cached = datasetCanonical[dataset];
      if (cached) return cached;
      var pre = String(dataset || '').split('_')[0].toUpperCase();
      return (datasetCanonical[dataset] = CODE_ALIAS[pre] || pre);
    }
    function prepareRows(parsed) {
      rowById = {}; datasetMap = {}; datasetCanonical = {}; datasetSourceSample = {};
      for (var i = 0; i < parsed.length; i++) {
        var r = parsed[i];
        r._dataset = value(r, 'dataset');
        r._canonical = canonicalFromDataset(r._dataset);
        r._search = [value(r, 'event_id'), r._dataset, value(r, 'event_type'), value(r, 'detail'), value(r, '_name'),
          value(r, 'source'), value(r, 'legal_reference'), value(r, 'confidence'), value(r, 'from_snapshot'),
          value(r, 'to_snapshot'), value(r, '_level'), value(r, '_rel_id')].join('\u0001').toLowerCase();
        datasetMap[r._dataset.toLowerCase()] = r._dataset;
        if (!Object.prototype.hasOwnProperty.call(datasetSourceSample, r._dataset)) datasetSourceSample[r._dataset] = value(r, 'source');
        var id = value(r, 'event_id').toLowerCase();
        if (id && !rowById[id]) rowById[id] = r;
      }
    }
    function prepareSummary(parsed) {
      summaryByPlace = {};
      if (!parsed || !parsed.length) return;
      for (var i = 0; i < parsed.length; i++) {
        var r = parsed[i], ds = value(r, 'dataset');
        if (!ds) continue;
        var code = String(value(r, 'iso3')).toUpperCase();
        if (CODE_ALIAS[code]) code = CODE_ALIAS[code];
        if (!places[code]) {
          var pre = String(ds).split('_')[0].toUpperCase();
          if (places[CODE_ALIAS[pre] || pre]) code = CODE_ALIAS[pre] || pre;
        }
        (summaryByPlace[code] || (summaryByPlace[code] = [])).push({ dataset: ds, events: Number(value(r, 'events')) || 0 });
      }
    }
    function ensureSummaryFallback() {
      if (summaryRows && summaryRows.length) return;
      summaryByPlace = {};
      if (!rows) return;
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i], list = summaryByPlace[r._canonical] || (summaryByPlace[r._canonical] = []), found = null;
        for (var j = 0; j < list.length; j++) if (list[j].dataset === r._dataset) { found = list[j]; break; }
        if (found) found.events += 1; else list.push({ dataset: r._dataset, events: 1 });
      }
    }
    function placeDatasets(code) {
      ensureSummaryFallback();
      return (summaryByPlace[code] || []).map(function (x) { return { dataset: x.dataset, events: x.events }; });
    }
    function datasetCountsFromRows(matched) {
      var map = {}, out = [];
      for (var i = 0; i < matched.length; i++) map[matched[i]._dataset] = (map[matched[i]._dataset] || 0) + 1;
      for (var k in map) if (Object.prototype.hasOwnProperty.call(map, k)) out.push({ dataset: k, events: map[k] });
      out.sort(function (a, b) { return b.events - a.events || a.dataset.localeCompare(b.dataset); });
      return out;
    }

    /* 检索 */
    function hasBoundaryToken(hay, tok) {
      var from = 0, idx;
      while ((idx = hay.indexOf(tok, from)) !== -1) {
        var before = idx === 0 ? '' : hay.charAt(idx - 1), after = hay.charAt(idx + tok.length);
        if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) return true;
        from = idx + tok.length;
      }
      return false;
    }
    function tokenMatches(hay, tok) {
      return /^[a-z0-9]+$/.test(tok) && tok.length <= 3 ? hasBoundaryToken(hay, tok) : hay.indexOf(tok) !== -1;
    }
    function matchTextRows(tokens) {
      var matched = [];
      for (var i = 0; i < rows.length; i++) {
        var hay = rows[i]._search, ok = true;
        for (var t = 0; t < tokens.length; t++) if (!tokenMatches(hay, tokens[t])) { ok = false; break; }
        if (ok) matched.push(rows[i]);
      }
      return matched;
    }
    function executeQuery(raw) {
      var q = String(raw || '').trim();
      if (!q) return { type: 'empty', rows: [], total: 0, query: q, datasets: [] };
      var lower = q.toLowerCase();
      if (Object.prototype.hasOwnProperty.call(rowById, lower)) {
        var one = rowById[lower];
        return { type: 'event', rows: [one], total: 1, query: q, datasets: datasetCountsFromRows([one]) };
      }
      if (Object.prototype.hasOwnProperty.call(datasetMap, lower)) {
        var dsName = datasetMap[lower], dsRows = [];
        for (var di = 0; di < rows.length; di++) if (rows[di]._dataset === dsName) dsRows.push(rows[di]);
        return { type: 'dataset', rows: dsRows, total: dsRows.length, query: q, datasetName: dsName, datasets: datasetCountsFromRows(dsRows) };
      }
      var placeList = resolvePlaces(q);
      if (placeList.length) {
        var codeSet = {}, placesInfo = [], total = 0, matched = [];
        for (var pi = 0; pi < placeList.length; pi++) codeSet[placeList[pi].code] = true;
        for (var ri = 0; ri < rows.length; ri++) if (codeSet[rows[ri]._canonical]) matched.push(rows[ri]);
        for (var pj = 0; pj < placeList.length; pj++) {
          var p = placeList[pj], pRows = [];
          for (var rj = 0; rj < matched.length; rj++) if (matched[rj]._canonical === p.code) pRows.push(matched[rj]);
          var info = { place: p, count: pRows.length, datasets: placeDatasets(p.code) };
          if (!info.datasets.length && pRows.length) info.datasets = datasetCountsFromRows(pRows);
          placesInfo.push(info); total += pRows.length;
        }
        return { type: placeList.length > 1 ? 'multiplace' : 'place', rows: matched, total: total, query: q, places: placesInfo, datasets: [] };
      }
      var tokens = lower.split(/\s+/).filter(function (s) { return s; });
      var textRows = matchTextRows(tokens);
      return { type: 'text', rows: textRows, total: textRows.length, query: q, datasets: datasetCountsFromRows(textRows) };
    }

    /* 结果状态与合并 dataset 标签 */
    function countText(n) { return n === 1 ? tr('oneEvent') : tr('events', { n: fmtNum(n) }); }
    function showingText(shown, total) { return tr('showing', { shown: fmtNum(shown), total: fmtNum(total) }); }
    function statusFor(res) {
      var libTotal = rows ? rows.length : 0;
      if (res.type === 'event') return value(res.rows[0], 'event_id') + ': ' + countText(1) + ' · ' + res.rows[0]._dataset;
      if (res.type === 'dataset') {
        var base = res.datasetName + ': ' + countText(res.total);
        return res.total > CAP ? base + ' · ' + showingText(CAP, res.total) : base;
      }
      if (res.type === 'place' || res.type === 'multiplace') {
        var parts = res.places.map(function (pi) { return placeTitle(pi.place) + ': ' + countText(pi.count); });
        if (!res.total) {
          var titles = res.places.map(function (pi) { return placeTitle(pi.place); }).join('; ');
          return (res.places.length > 1 ? tr('places') + ': ' : '') + titles + ' · ' + tr('noEvents', { total: fmtNum(libTotal) });
        }
        var head = res.places.length > 1 ? tr('places') + ': ' + parts.join('; ') + ' · ' + countText(res.total) : parts[0];
        return res.total > CAP ? head + ' · ' + showingText(CAP, res.total) : head;
      }
      if (!res.total) return '“' + res.query + '” · ' + tr('noEvents', { total: fmtNum(libTotal) });
      var text = '“' + res.query + '” · ' + countText(res.total);
      return res.total > CAP ? text + ' · ' + showingText(CAP, res.total) : text;
    }
    function chip(text, cls, title) {
      var c = el('span');
      c.className = 'badge ' + (cls || 'badge-neutral');
      c.style.margin = '0 0.35rem 0.3rem 0';
      c.textContent = text;
      if (title) c.title = title;
      return c;
    }
    function datasetChip(ds) {
      var c = chip(ds, 'badge-neutral', canonicalFromDataset(ds) === 'EU' ? tr('nonStateEU') : '');
      c.className += ' event-dataset-chip';
      c.setAttribute('data-dataset', ds);
      return c;
    }
    function renderSummary(res) {
      summary.textContent = '';
      if (!res || res.type === 'empty') { summary.hidden = true; return; }
      var placeList = res.places || [], datasets = [], hasEU = false, upstream = [], notes = [];
      if (placeList.length) {
        var pLine = el('p'), pStrong = el('strong');
        pLine.style.margin = '0 0 0.35rem';
        pStrong.textContent = tr('places') + ': ';
        pLine.appendChild(pStrong);
        for (var i = 0; i < placeList.length; i++) {
          var pi = placeList[i];
          if (pi.place.nonState) hasEU = true;
          pLine.appendChild(chip(placeTitle(pi.place) + ' — ' + countText(pi.count), pi.place.nonState ? 'badge-brand' : 'badge-neutral'));
          pLine.appendChild(document.createTextNode(' '));
          for (var j = 0; j < (pi.datasets || []).length; j++) datasets.push(pi.datasets[j]);
        }
        summary.appendChild(pLine);
      } else datasets = res.datasets || [];
      var seen = {}, merged = [];
      for (var k = 0; k < datasets.length; k++) {
        var key = String(datasets[k].dataset).toLowerCase();
        if (!seen[key]) { seen[key] = true; merged.push(datasets[k]); }
      }
      merged.sort(function (a, b) { return b.events - a.events || a.dataset.localeCompare(b.dataset); });
      if (merged.length) {
        var dLine = el('p'), dStrong = el('strong');
        dLine.style.margin = '0 0 0.35rem';
        dStrong.textContent = tr('datasets') + ': ';
        dLine.appendChild(dStrong);
        for (var m = 0; m < merged.length; m++) {
          dLine.appendChild(datasetChip(merged[m].dataset));
          dLine.appendChild(document.createTextNode(' (' + fmtNum(merged[m].events) + ') '));
        }
        summary.appendChild(dLine);
      }
      for (var d = 0; d < merged.length; d++) {
        if (canonicalFromDataset(merged[d].dataset) === 'EU') hasEU = true;
        else if (/eurostat/i.test(datasetSourceSample[merged[d].dataset] || '') && upstream.indexOf(merged[d].dataset) === -1) upstream.push(merged[d].dataset);
      }
      if (hasEU && upstream.length) notes.push(tr('upstreamEurostat', { datasets: upstream.join(', ') }));
      if (hasEU) notes.push(tr('nonStateEU'));
      if ((res.type === 'place' || res.type === 'multiplace') && !res.total) notes.push(tr('noDataset'));
      if (notes.length) {
        var note = el('p');
        note.className = 'small muted'; note.style.margin = '0.15rem 0 0'; note.textContent = notes.join(' ');
        summary.appendChild(note);
      }
      summary.hidden = !(placeList.length || merged.length || notes.length);
    }

    /* 行渲染：保留原文出处 + 简短字段说明 */
    function confidenceClass(conf) {
      var c = String(conf || '').toLowerCase();
      return c === 'high' ? 'badge-a' : c === 'medium' ? 'badge-b' : c === 'low' ? 'badge-c' : 'badge-neutral';
    }
    function explainFor(row) {
      var type = value(row, 'event_type'), conf = value(row, 'confidence'), basis = value(row, 'date_basis'), parts = [];
      if (type === 'source_change') parts.push(tr('sourceChangeNote'));
      else if (type === 'coverage_note') parts.push(tr('coverageNote'));
      else if (type) parts.push(tr('typeLabel') + ': ' + type + '.');
      if (!conf) parts.push(tr('confidence') + ': ' + tr('notStated') + '.');
      else if (conf.toLowerCase() === 'low') parts.push(tr('confidence') + ': ' + tr('lowConfidence') + '.');
      else parts.push(tr('confidence') + ': ' + conf + '.');
      if (basis) parts.push(tr('basis') + ': ' + basis + '.');
      return parts.join(' ');
    }
    function addLine(container, labelText, text, opts) {
      if (!text) return;
      opts = opts || {};
      var p = el('p'), strong = el('strong'), showZh = opts.originalZh && needsChineseTag(text), linked = false;
      p.style.overflowWrap = 'anywhere'; p.style.margin = '0.3rem 0 0';
      if (opts.className) p.className = opts.className;
      strong.textContent = labelText + ': ';
      p.appendChild(strong);
      if (showZh) { var tag = el('span'); tag.className = 'event-original-tag'; tag.textContent = tr('originalZh'); p.appendChild(tag); p.appendChild(document.createTextNode(' ')); }
      if (opts.allowLink && /^https?:\/\/\S+$/i.test(text)) {
        try {
          var u = new URL(text);
          if (/^https?:$/.test(u.protocol) && !u.username && !u.password) {
            var a = el('a'); a.href = u.href; a.textContent = text; a.rel = 'noopener noreferrer';
            p.appendChild(a); linked = true;
          }
        } catch (e) { /* plain text */ }
      }
      if (!linked) { var span = el('span'); if (showZh) span.lang = 'zh'; span.textContent = text; p.appendChild(span); }
      container.appendChild(p);
    }
    function renderRow(row) {
      var article = el('article'), head = el('p'), idEl = el('strong'), date = value(row, 'effective_date');
      article.className = 'event-row';
      article.style.margin = '0.75rem 0'; article.style.paddingTop = '0.65rem'; article.style.borderTop = '1px solid #dce2e8';
      article.setAttribute('data-event-id', value(row, 'event_id'));
      article.setAttribute('data-dataset', row._dataset);
      article.setAttribute('data-event-type', value(row, 'event_type'));
      article.setAttribute('data-confidence', value(row, 'confidence'));
      head.style.margin = '0'; head.style.overflowWrap = 'anywhere';
      idEl.textContent = value(row, 'event_id') || '—'; head.appendChild(idEl);
      if (date) {
        head.appendChild(document.createTextNode(' · '));
        var dateEl = el('span'), tip = tr('date');
        dateEl.textContent = tr('date') + ' ' + date;
        if (value(row, 'date_basis')) tip += ' · ' + tr('basis') + ': ' + value(row, 'date_basis');
        if (value(row, 'date_precision')) tip += ' · ' + tr('precision') + ': ' + value(row, 'date_precision');
        dateEl.title = tip; dateEl.setAttribute('aria-label', tip); head.appendChild(dateEl);
      }
      article.appendChild(head);

      var tags = el('p'), conf = value(row, 'confidence');
      tags.className = 'event-tags'; tags.style.margin = '0.35rem 0 0';
      tags.appendChild(datasetChip(row._dataset)); tags.appendChild(document.createTextNode(' '));
      tags.appendChild(chip(value(row, 'event_type') || '—', 'badge-neutral')); tags.appendChild(document.createTextNode(' '));
      var confChip = chip(tr('confidence') + ': ' + (conf || tr('notStated')), confidenceClass(conf));
      confChip.setAttribute('data-role', 'confidence'); tags.appendChild(confChip);
      article.appendChild(tags);

      var expl = el('p'), explStrong = el('strong'), explSpan = el('span');
      expl.className = 'event-explain'; expl.setAttribute('data-role', 'explain');
      expl.style.margin = '0.35rem 0 0'; expl.style.overflowWrap = 'anywhere';
      explStrong.textContent = tr('explanation') + ': '; expl.appendChild(explStrong);
      explSpan.textContent = explainFor(row); expl.appendChild(explSpan); article.appendChild(expl);

      var rawSource = value(row, 'source'), translated = eventSourceText(rawSource);
      addLine(article, tr('source'), rawSource, { allowLink: true, originalZh: true, className: 'event-source-original' });
      if (translated && translated !== rawSource && uiLang() !== 'zh') addLine(article, tr('sourceTranslation'), translated, { className: 'event-source-translation' });
      addLine(article, tr('legal'), value(row, 'legal_reference'), { allowLink: true, originalZh: true, className: 'event-legal' });
      addLine(article, tr('details'), value(row, 'detail'), { originalZh: true, className: 'event-detail' });
      results.appendChild(article);
    }

    /* 查询流程 */
    function clearOutput() { results.textContent = ''; summary.textContent = ''; summary.hidden = true; }
    function setState(next) {
      state = next;
      submit.disabled = next === 'loading';
      retry.hidden = next !== 'failed';
      if (next === 'hint') {
        clearOutput(); status.textContent = tr('hint');
        ['data-state', 'data-query', 'data-count', 'data-shown'].forEach(function (a) { status.removeAttribute(a); });
      } else if (next === 'loading') {
        clearOutput(); status.textContent = tr('loading'); status.setAttribute('data-state', 'loading');
      } else if (next === 'failed') {
        status.textContent = tr('failed'); status.setAttribute('data-state', 'failed');
      }
    }
    function eventUrl(fileName) {
      var dl = window.GTAMAP_DL, base = (dl && dl.base) || window.GTAMAP_DOWNLOAD_BASE || 'data/';
      var href = (dl && typeof dl.joinUrl === 'function') ? dl.joinUrl(base, fileName) : String(base).replace(/\/?$/, '/') + fileName;
      var u = new URL(href, window.location.href);
      if (!/^https?:$/.test(u.protocol) || u.username || u.password ||
          (u.origin !== window.location.origin && u.origin !== PROD_DATA_HOST)) throw new Error('Untrusted event data address');
      return u.href;
    }
    function parseEvents(text) {
      var parsed = G.parseCSV(text);
      if (!parsed.length || !('event_id' in parsed[0]) || !('dataset' in parsed[0])) throw new Error('Unexpected event CSV header');
      return parsed;
    }
    function load() {
      if (rows) { runQuery(); return; }
      if (pending) {
        if (input.value.trim()) setState('loading');
        return;
      }
      setState('loading');
      var eventsPromise = Promise.resolve().then(function () {
        return fetch(eventUrl('all_events.csv'), { credentials: 'omit', redirect: 'error' });
      }).then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.text(); }).then(parseEvents);
      var summaryPromise = Promise.resolve().then(function () {
        return fetch(eventUrl('events_summary.csv'), { credentials: 'omit', redirect: 'error' });
      }).then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.text(); }).then(function (text) {
        var parsed = G.parseCSV(text);
        return parsed.length && 'dataset' in parsed[0] && 'events' in parsed[0] ? parsed : null;
      }).catch(function () { return null; });
      pending = Promise.all([eventsPromise, summaryPromise]).then(function (parts) {
        rows = parts[0]; summaryRows = parts[1];
        prepareRows(rows); prepareSummary(summaryRows);
        pending = null;
        if (!input.value.trim()) setState('hint'); else runQuery();
      }).catch(function () {
        pending = null;
        if (input.value.trim()) setState('failed'); else setState('hint');
      });
    }
    function runQuery() {
      var q = input.value.trim();
      if (!q) { setState('hint'); return; }
      if (!rows) { load(); return; }
      var res = executeQuery(q);
      clearOutput();
      state = 'done'; submit.disabled = false; retry.hidden = true;
      status.setAttribute('data-state', 'done'); status.setAttribute('data-query', q);
      status.setAttribute('data-count', String(res.total)); status.setAttribute('data-shown', String(Math.min(res.total, CAP)));
      status.textContent = statusFor(res);
      renderSummary(res);
      for (var i = 0; i < Math.min(res.total, CAP); i++) renderRow(res.rows[i]);
    }
    form.addEventListener('submit', function (event) { event.preventDefault(); runQuery(); });
    input.addEventListener('input', function () { if (!input.value.trim()) setState('hint'); });
    retry.addEventListener('click', load);
    try {
      document.addEventListener('gtamap:langchange', function () {
        caption.textContent = tr('label'); input.setAttribute('aria-label', tr('label'));
        submit.textContent = tr('search'); retry.textContent = tr('retry');
        if (rows) runQuery(); else setState(state);
      });
    } catch (e) { /* i18n.js not loaded */ }

    buildPlaces();
    setState('hint');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
