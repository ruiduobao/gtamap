/* ==========================================================================
   GTAmap 官方事件检索 / Official event lookup (download.html#events)
   挂载点 / mount: <div id="official-event-browser"></div>
   依赖 / depends on: main.js 的 window.GTAMAP.parseCSV（download.js 之前已加载）、
   download.js 的 window.GTAMAP_DL（base / joinUrl）。
   策略 / policy: 不预取 5.7 MB all_events.csv；仅当用户提交非空查询时才
   fetch 一次（GTAMAP_DL.base → GTAMAP_DOWNLOAD_BASE → data/，实际地址），
   结果上限 20 行；source / legal_reference 按纯文本渲染，仅完整 http(s)
   链接可点击；失败可重试。i18n 键前缀 simple.events.*，英文回退内置。
   ========================================================================== */
(function () {
  'use strict';

  var CAP = 20;
  var PROD_DATA_HOST = 'https://data.gtamapdata.org'; /* 与 download.js 的 DATA_HOST 一致 */

  function boot() {
    var root = document.getElementById('official-event-browser');
    var G = window.GTAMAP;
    /* 解析器唯一来源：main.js 导出（与 download.js 的守卫方式一致） */
    if (!root || !G || typeof G.parseCSV !== 'function') { return; }

    var FIELDS = ['event_id', 'dataset', 'event_type', 'detail', '_name', 'source', 'legal_reference'];

    var labels = {
      label: 'Event ID, place name, or document number',
      search: 'Search events',
      hint: 'Type an ID, place name, or document number.',
      loading: 'Loading events…',
      failed: 'Could not load events. Try again.',
      retry: 'Retry',
      empty: 'No matching events.',
      date: 'Recorded date',
      source: 'Source',
      legal: 'Legal reference',
      basis: 'Date basis',
      precision: 'Date precision',
      details: 'Details',
      originalZh: 'Original text (Chinese)',
      shown: 'Showing up to ' + CAP + ' matching events.'
    };
    function tr(name) {
      var key = 'simple.events.' + name;
      var value = typeof window.t === 'function' ? window.t(key) : key;
      return value && value !== key ? value : labels[name];
    }
    function el(tag) {
      return document.createElement(tag);
    }
    function uiLang() {
      return (window.GTAMAP_I18N && typeof window.GTAMAP_I18N.getLang === 'function' && window.GTAMAP_I18N.getLang()) ||
        String(document.documentElement.lang || 'en').split('-')[0].toLowerCase();
    }
    function hasHan(text) {
      return /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(String(text || ''));
    }
    function hasKana(text) {
      return /[\u3040-\u30ff]/.test(String(text || ''));
    }
    function needsChineseTag(text) {
      return uiLang() !== 'zh' && hasHan(text) && !hasKana(text);
    }
    function originalTag() {
      var tag = el('span');
      tag.className = 'event-original-tag';
      tag.textContent = tr('originalZh') + ' ';
      return tag;
    }
    function eventSourceText(raw) {
      var value = String(raw || '');
      if (!value) return '';
      var lang = uiLang();
      var helper = window.GTAMAP_SOURCE_I18N;
      if (!helper) return value;
      if (helper.data && helper.data.source_names && Object.prototype.hasOwnProperty.call(helper.data.source_names, value)) return helper.name(value, lang);
      if (typeof helper.text === 'function') return helper.text(value, lang);
      return value;
    }
    function value(row, key) {
      var v = row[key];
      return v === undefined || v === null ? '' : String(v).trim();
    }

    var form = el('form');
    var caption = el('span');
    var input = el('input');
    var submit = el('button');
    var status = el('p');
    var retry = el('button');
    var results = el('div');
    var rows = null, pending = null, state = 'hint';

    caption.textContent = tr('label');
    caption.style.display = 'block';
    input.type = 'search';
    input.className = 'input';
    input.autocomplete = 'off';
    input.setAttribute('aria-label', tr('label'));
    submit.type = 'submit';
    submit.className = 'btn btn-primary btn-sm';
    submit.style.marginTop = '0.6rem';
    submit.textContent = tr('search');
    var label = el('label');
    label.style.display = 'block';
    label.appendChild(caption);
    label.appendChild(input);
    form.appendChild(label);
    form.appendChild(submit);

    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    retry.type = 'button';
    retry.className = 'btn btn-sm';
    retry.textContent = tr('retry');
    retry.hidden = true;

    root.appendChild(form);
    root.appendChild(status);
    root.appendChild(retry);
    root.appendChild(results);

    function eventUrl() {
      var dl = window.GTAMAP_DL;
      var base = (dl && dl.base) || window.GTAMAP_DOWNLOAD_BASE || 'data/';
      var href = (dl && typeof dl.joinUrl === 'function')
        ? dl.joinUrl(base, 'all_events.csv')
        : String(base).replace(/\/?$/, '/') + 'all_events.csv';
      var u = new URL(href, window.location.href);
      if (!/^https?:$/.test(u.protocol) || u.username || u.password ||
          (u.origin !== window.location.origin && u.origin !== PROD_DATA_HOST)) {
        throw new Error('Untrusted event data address');
      }
      return u.href;
    }
    function setState(next) {
      state = next;
      status.textContent = next === 'shownOk' ? '' : tr(next);
      retry.hidden = next !== 'failed';
      submit.disabled = next === 'loading';
    }
    function load() {
      if (rows) { runQuery(); return; }
      if (pending) { return; }
      setState('loading');
      pending = Promise.resolve().then(function () {
        return fetch(eventUrl(), { credentials: 'omit', redirect: 'error' });
      }).then(function (response) {
        if (!response.ok) { throw new Error('HTTP ' + response.status); }
        return response.text();
      }).then(function (text) {
        var parsed = G.parseCSV(text);
        if (!parsed.length || !(('event_id') in parsed[0]) || !(('dataset') in parsed[0])) {
          throw new Error('Unexpected event CSV header');
        }
        rows = parsed;
        pending = null;
        runQuery();
      }).catch(function () {
        pending = null;
        setState('failed');
      });
    }
    function line(container, labelKey, text, allowLink, originalZh) {
      if (!text) { return; }
      var p = el('p');
      p.style.overflowWrap = 'anywhere';
      p.style.margin = '0.3rem 0 0';
      var strong = el('strong');
      strong.textContent = tr(labelKey) + ': ';
      p.appendChild(strong);
      var showZh = originalZh && needsChineseTag(text);
      if (showZh) { p.appendChild(originalTag()); }
      var linked = false;
      if (allowLink && /^https?:\/\/\S+$/i.test(text)) {
        try {
          var u = new URL(text);
          if (/^https?:$/.test(u.protocol) && !u.username && !u.password) {
            var a = el('a');
            a.href = u.href;
            a.textContent = text;
            a.rel = 'noopener noreferrer';
            p.appendChild(a);
            linked = true;
          }
        } catch (e) { /* 保持纯文本 */ }
      }
      if (!linked) {
        var span = el('span');
        if (showZh) { span.lang = 'zh'; }
        span.textContent = text;
        p.appendChild(span);
      }
      container.appendChild(p);
    }
    function renderRow(row) {
      var article = el('article');
      article.style.margin = '0.75rem 0';
      var head = el('p');
      head.style.margin = '0';
      var id = value(row, 'event_id');
      var idEl = el('strong');
      idEl.textContent = id || '—';
      head.appendChild(idEl);
      var date = value(row, 'effective_date');
      if (date) {
        head.appendChild(document.createTextNode(' · '));
        var dateEl = el('span');
        dateEl.textContent = tr('date') + ' ' + date;
        var basis = value(row, 'date_basis');
        var precision = value(row, 'date_precision');
        var tip = tr('date');
        if (basis) { tip += ' · ' + tr('basis') + ': ' + basis; }
        if (precision) { tip += ' · ' + tr('precision') + ': ' + precision; }
        dateEl.title = tip;
        dateEl.setAttribute('aria-label', tip);
        head.appendChild(dateEl);
      }
      head.style.overflowWrap = 'anywhere';
      article.appendChild(head);
      line(article, 'source', eventSourceText(value(row, 'source')), true);
      line(article, 'legal', value(row, 'legal_reference'), true, true);
      var extraBasis = value(row, 'date_basis');
      var extraPrecision = value(row, 'date_precision');
      var detail = value(row, 'detail');
      if (extraBasis || extraPrecision || detail) {
        var box = el('details');
        var summary = el('summary');
        summary.textContent = tr('details');
        box.appendChild(summary);
        line(box, 'basis', extraBasis, false);
        line(box, 'precision', extraPrecision, false);
        if (detail) {
          var p = el('p');
          p.style.overflowWrap = 'anywhere';
          p.style.margin = '0.3rem 0 0';
          var showZh = needsChineseTag(detail);
          if (showZh) { p.appendChild(originalTag()); }
          var detailSpan = el('span');
          if (showZh) { detailSpan.lang = 'zh'; }
          detailSpan.textContent = detail;
          p.appendChild(detailSpan);
          box.appendChild(p);
        }
        article.appendChild(box);
      }
      results.appendChild(article);
    }
    function runQuery() {
      results.textContent = '';
      var q = input.value.trim().toLowerCase();
      if (!q) { setState('hint'); return; }
      if (!rows) { load(); return; }
      var matches = [], truncated = false, i, f;
      for (i = 0; i < rows.length; i++) {
        var row = rows[i], hay = '';
        for (f = 0; f < FIELDS.length; f++) { hay += value(row, FIELDS[f]).toLowerCase() + ' '; }
        if (hay.indexOf(q) !== -1) {
          if (matches.length < CAP) { matches.push(row); }
          else { truncated = true; break; }
        }
      }
      setState(truncated ? 'shown' : (matches.length ? 'shownOk' : 'empty'));
      for (i = 0; i < matches.length; i++) { renderRow(matches[i]); }
    }
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      runQuery();
    });
    retry.addEventListener('click', load);
    try {
      document.addEventListener('gtamap:langchange', function () {
        caption.textContent = tr('label');
        input.setAttribute('aria-label', tr('label'));
        submit.textContent = tr('search');
        retry.textContent = tr('retry');
        if (rows) { runQuery(); } else { setState(state); }
      });
    } catch (e) { /* i18n.js 未加载时零成本 */ }
    setState('hint');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
