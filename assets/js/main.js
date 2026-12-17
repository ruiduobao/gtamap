/* ==========================================================================
   GTAmap 官网共享脚本 / GTAmap website shared script
   纯原生 JS，无外部依赖。所有数据读取都做优雅降级（fetch 失败 → 内置快照）。
   Vanilla JS, no dependencies. Every data read degrades gracefully.

   对外暴露 / Public API:  window.GTAMAP
   ========================================================================== */
(function () {
  'use strict';

  /* ----------------------------------------------------------------------
     内置兜底数字 / Built-in fallback figures
     来源：GTAmap v1.1 release manifest（2026-09-29）
     当 data/stats.json 不可用时使用（例如 file:// 直接双击打开）。
     ---------------------------------------------------------------------- */
  var DEFAULTS = {
    version: 'v1.1',
    generated: '2026-09-30',
    countries: 244,
    rows: 511244,
    events: 20006,
    event_datasets: 177,
    files: 297,
    size_gb: 43.01,
    anchors: [2000, 2010, 2020, 2025],
    levels: { adm0: 243, adm1: 3492, adm2: 55075 },
    grades: { A: 52, B: 169, C: 20, D: 2 }
  };

  /* 等级文案来自 i18n（grade.a.label / .short / .desc …），未加载 i18n.js 时回落到中文 */
  var GRADE_FALLBACK = {
    A: { label: 'A 级 · 官方直采', short: 'A', desc: '来自国家统计/测绘机构的官方边界（官方直采）' },
    B: { label: 'B 级 · 官方经聚合', short: 'B', desc: '官方数据经聚合器（如联合国 OCHA）或 GADM 锚点回退' },
    C: { label: 'C 级 · OSM / 第三方', short: 'C', desc: '社区或第三方来源，日期精度常为“映射时间”而非法律生效日' },
    D: { label: 'D 级 · 派生推断', short: 'D', desc: '由其他层级并集或研究方法派生，非独立原始数据' }
  };
  function gradeMeta(g) {
    var fb = GRADE_FALLBACK[g] || { label: g, short: g, desc: '' };
    var lc = String(g).toLowerCase();
    return { label: t('grade.' + lc + '.label') === 'grade.' + lc + '.label' ? fb.label : t('grade.' + lc + '.label'),
             short: t('grade.' + lc + '.short') === 'grade.' + lc + '.short' ? fb.short : t('grade.' + lc + '.short'),
             desc:  t('grade.' + lc + '.desc')  === 'grade.' + lc + '.desc'  ? fb.desc  : t('grade.' + lc + '.desc') };
  }
  var GRADE_META = { A: gradeMeta('A'), B: gradeMeta('B'), C: gradeMeta('C'), D: gradeMeta('D') };

  /* ----------------------------------------------------------------------
     工具函数 / Utilities
     ---------------------------------------------------------------------- */
  function isFileProtocol() {
    return typeof location !== 'undefined' && location.protocol === 'file:';
  }

  function escapeHtml(s) {
    if (s === null || s === undefined) return '';
    return String(s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /* ----------------------------------------------------------------------
     多语言 / i18n bridge
     ----------------------------------------------------------------------
     i18n.js 未加载时全部降级为原文案，绝不抛错（保持零依赖可用性）。 */
  function t(key, params) {
    if (typeof window.t === 'function') {
      try { return window.t(key, params); } catch (e) { /* 降级 */ }
    }
    return key;
  }
  /** i18n.js 加载时优先用它的语言感知数字格式；否则退回 Intl('zh-CN') */
  function fmtInt(n) {
    var v = Number(n);
    if (!isFinite(v)) return '—';
    if (window.GTAMAP_I18N && window.GTAMAP_I18N.fmtInt) {
      try { return window.GTAMAP_I18N.fmtInt(v); } catch (e) { /* 降级 */ }
    }
    try { return new Intl.NumberFormat('zh-CN').format(v); }
    catch (e) { return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  }

  /** 字节 → 人类可读 / bytes to human readable */
  function fmtBytes(bytes) {
    var b = Number(bytes);
    if (!isFinite(b) || b <= 0) return '—';
    var units = ['B', 'KB', 'MB', 'GB', 'TB'];
    var i = 0;
    while (b >= 1024 && i < units.length - 1) { b /= 1024; i++; }
    return (i === 0 ? b : b.toFixed(b >= 100 ? 0 : 1)) + ' ' + units[i];
  }

  function fmtMb(mb) {
    var v = Number(mb);
    if (!isFinite(v) || v <= 0) return '—';
    if (v < 1) return '<1 MB';
    return fmtInt(Math.round(v)) + ' MB';
  }

  /** 截断 SHA-256 便于表格显示 / shorten hash for tables */
  function shortHash(h, n) {
    if (!h) return '';
    var s = String(h).trim();
    var keep = n || 8;
    if (s.length <= keep * 2 + 3 || /^(large|skipped|\(large)/i.test(s)) return s;
    return s.slice(0, keep) + '…' + s.slice(-keep);
  }

  function isRealHash(h) {
    return !!h && /^[0-9a-f]{32,128}$/i.test(String(h).trim());
  }

  /**
   * 取 JSON；失败（含 file:// 下的 CORS 限制、404、超时）统一返回 null。
   * Fetch JSON; any failure (CORS under file://, 404, timeout) yields null.
   */
  function fetchJSON(path, timeoutMs) {
    return new Promise(function (resolve) {
      if (typeof fetch !== 'function') { resolve(null); return; }
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; resolve(null); } }, timeoutMs || 6000);
      fetch(path, { cache: 'no-cache' })
        .then(function (r) { return r && r.ok ? r.json() : null; })
        .then(function (j) { if (!done) { done = true; clearTimeout(timer); resolve(j); } })
        .catch(function () { if (!done) { done = true; clearTimeout(timer); resolve(null); } });
    });
  }

  /** 取文本（CSV 等）；失败返回 null / Fetch text; null on failure */
  function fetchText(path, timeoutMs) {
    return new Promise(function (resolve) {
      if (typeof fetch !== 'function') { resolve(null); return; }
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; resolve(null); } }, timeoutMs || 8000);
      fetch(path, { cache: 'no-cache' })
        .then(function (r) { return r && r.ok ? r.text() : null; })
        .then(function (t) { if (!done) { done = true; clearTimeout(timer); resolve(t); } })
        .catch(function () { if (!done) { done = true; clearTimeout(timer); resolve(null); } });
    });
  }

  /**
   * 极简 CSV 解析（支持引号包裹、双写引号、CRLF、BOM）。
   * Minimal CSV parser (quotes, escaped quotes, CRLF, BOM).
   * 返回对象数组，键取自表头。
   */
  function parseCSV(text) {
    if (!text) return [];
    var s = String(text);
    if (s.charCodeAt(0) === 0xFEFF) s = s.slice(1);
    var rows = [], row = [], field = '', inQuotes = false, i, c;
    for (i = 0; i < s.length; i++) {
      c = s.charAt(i);
      if (inQuotes) {
        if (c === '"') {
          if (s.charAt(i + 1) === '"') { field += '"'; i++; }
          else { inQuotes = false; }
        } else { field += c; }
      } else if (c === '"') {
        inQuotes = true;
      } else if (c === ',') {
        row.push(field); field = '';
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && s.charAt(i + 1) === '\n') i++;
        row.push(field); field = '';
        if (row.length > 1 || (row.length === 1 && row[0] !== '')) rows.push(row);
        row = [];
      } else {
        field += c;
      }
    }
    row.push(field);
    if (row.length > 1 || (row.length === 1 && row[0] !== '')) rows.push(row);
    if (!rows.length) return [];
    var header = rows[0].map(function (h) { return String(h).trim().toLowerCase().replace(/^\ufeff/, ''); });
    var out = [];
    for (i = 1; i < rows.length; i++) {
      var obj = {}, r = rows[i];
      for (var j = 0; j < header.length; j++) obj[header[j]] = r[j] === undefined ? '' : r[j];
      out.push(obj);
    }
    return out;
  }

  /** 从对象里按候选键名取值（兼容多种表头）/ first non-empty value among aliases */
  function pick(obj, keys, fallback) {
    for (var i = 0; i < keys.length; i++) {
      var v = obj[keys[i]];
      if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
    }
    return fallback === undefined ? '' : fallback;
  }

  function pickNum(obj, keys, fallback) {
    var v = pick(obj, keys, '');
    if (v === '') return fallback === undefined ? null : fallback;
    var n = Number(String(v).replace(/[,\s]/g, ''));
    return isFinite(n) ? n : (fallback === undefined ? null : fallback);
  }

  /** 复制到剪贴板（含降级）/ copy to clipboard with fallback */
  function copyText(text) {
    return new Promise(function (resolve) {
      var ok = function () { resolve(true); };
      var fail = function () { resolve(fallbackCopy(text)); };
      if (navigator.clipboard && navigator.clipboard.writeText && !isFileProtocol()) {
        navigator.clipboard.writeText(text).then(ok).catch(fail);
      } else {
        fail();
      }
    });
  }

  function fallbackCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, ta.value.length);
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return !!ok;
    } catch (e) { return false; }
  }

  /** 在容器内插入提示条 / insert a notice banner */
  function notice(container, kind, html) {
    if (!container) return null;
    var iconMap = { info: 'i', warn: '!', ok: '✓' };
    var div = document.createElement('div');
    div.className = 'notice notice-' + (kind || 'info');
    div.setAttribute('role', 'status');
    div.innerHTML = '<span class="notice-icon" aria-hidden="true">' +
      (iconMap[kind] || 'i') + '</span><div>' + html + '</div>';
    container.insertBefore(div, container.firstChild);
    return div;
  }

  /* ----------------------------------------------------------------------
     主题 / Theme（跟随系统 + 手动切换，localStorage 记忆）
     ---------------------------------------------------------------------- */
  var THEME_KEY = 'gtamap-theme';

  function applyTheme(mode) {
    var root = document.documentElement;
    if (mode === 'light' || mode === 'dark') root.setAttribute('data-theme', mode);
    else root.removeAttribute('data-theme');
  }

  function initTheme() {
    var saved = null;
    try { saved = localStorage.getItem(THEME_KEY); } catch (e) { saved = null; }
    if (saved) applyTheme(saved);

    var btn = document.querySelector('[data-theme-toggle]');
    if (!btn) return;
    var order = ['system', 'light', 'dark'];
    var icons = { system: '◐', light: '☀', dark: '☾' };

    function current() {
      try { return localStorage.getItem(THEME_KEY) || 'system'; } catch (e) { return 'system'; }
    }
    function render() {
      var m = current();
      var labels = {
        system: t('common.theme.system') === 'common.theme.system' ? '主题：跟随系统' : t('common.theme.system'),
        light:  t('common.theme.light')  === 'common.theme.light'  ? '主题：浅色'     : t('common.theme.light'),
        dark:   t('common.theme.dark')   === 'common.theme.dark'   ? '主题：深色'     : t('common.theme.dark')
      };
      btn.textContent = icons[m] + ' ' + labels[m];
      btn.setAttribute('aria-label', t('common.theme.switchHint', { label: labels[m] }) === 'common.theme.switchHint' ? labels[m] + '（点击切换）' : t('common.theme.switchHint', { label: labels[m] }));
    }
    btn.addEventListener('click', function () {
      var next = order[(order.indexOf(current()) + 1) % order.length];
      try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* 隐私模式忽略 */ }
      applyTheme(next === 'system' ? null : next);
      render();
    });
    render();
    if (window.GTAMAP_I18N && window.GTAMAP_I18N.onLangChange) {
      window.GTAMAP_I18N.onLangChange(render);
    }
  }

  /* ----------------------------------------------------------------------
     移动端导航 / Mobile nav
     ---------------------------------------------------------------------- */
  function initNav() {
    var toggle = document.querySelector('[data-nav-toggle]');
    var nav = document.getElementById('site-nav');
    if (!toggle || !nav) return;
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('is-open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    nav.addEventListener('click', function (e) {
      if (e.target && e.target.tagName === 'A') {
        nav.classList.remove('is-open');
        toggle.setAttribute('aria-expanded', 'false');
      }
    });
    var more = nav.querySelector('.nav-more');
    document.addEventListener('click', function (e) {
      if (more && !more.contains(e.target)) more.open = false;
    });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (more && more.open) {
        more.open = false;
        more.querySelector('summary').focus();
      } else if (nav.classList.contains('is-open')) {
        nav.classList.remove('is-open');
        toggle.setAttribute('aria-expanded', 'false');
        toggle.focus();
      }
    });
  }

  /* ----------------------------------------------------------------------
     共享入口 / Shared entry: sign-in/account + mobile first-level feedback
     ----------------------------------------------------------------------
     登录入口指向 /login?next=<当前同源路径>；已登录用户在 /api/community/me
     返回 username 时显示 @username，并仍进入 A07 的账号页。
     移动端把 Feedback 从 More 提升到菜单一级；桌面保持原 More 折叠以免溢出。 */
  var ENTRY_LANG_INDEX = { en: 0, zh: 1, ja: 2, fr: 3, ko: 4, pt: 5, de: 6, hi: 7, es: 8 };
  var ENTRY_TEXT = {
    signIn: [
      'Sign in', '登录', 'サインイン', 'Se connecter', '로그인',
      'Entrar', 'Anmelden', 'साइन इन करें', 'Iniciar sesión'
    ],
    signedInAs: [
      'Signed in as {username}', '已登录为 {username}', '{username} としてサインイン中',
      'Connecté en tant que {username}', '{username}(으)로 로그인됨', 'Conectado como {username}',
      'Angemeldet als {username}', '{username} के रूप में साइन इन', 'Sesión iniciada como {username}'
    ]
  };

  function entryLang() {
    var code = '';
    try {
      if (window.GTAMAP_I18N && typeof window.GTAMAP_I18N.getLang === 'function') code = window.GTAMAP_I18N.getLang();
    } catch (e) { /* ignore */ }
    code = String(code || '').split('-')[0].toLowerCase();
    if (ENTRY_LANG_INDEX[code] === undefined) {
      try { code = String(localStorage.getItem('gtamap_lang') || '').toLowerCase(); } catch (e2) { code = ''; }
    }
    if (ENTRY_LANG_INDEX[code] === undefined) {
      code = String(document.documentElement.lang || '').split('-')[0].toLowerCase();
    }
    return ENTRY_LANG_INDEX[code] === undefined ? 'en' : code;
  }

  function entryText(key, params) {
    var row = ENTRY_TEXT[key] || [];
    var value = row[ENTRY_LANG_INDEX[entryLang()]] || row[0] || '';
    if (params) {
      for (var k in params) {
        if (Object.prototype.hasOwnProperty.call(params, k)) {
          value = value.replace(new RegExp('\\{' + k + '\\}', 'g'), String(params[k]));
        }
      }
    }
    return value;
  }

  function isLoginPath() {
    return /(?:^|\/)(?:login|login\.html)\/?$/i.test(String(location.pathname || ''));
  }

  function loginHref() {
    /* Same-origin path only: location.pathname/search/hash never includes
       credentials or another origin. Normalise leading slashes so next can
       never become a protocol-relative URL. Computed at click time so map
       year/level/zoom changes reflected in the URL are preserved. */
    var path = String(location.pathname || '/');
    if (path.charAt(0) !== '/') path = '/' + path;
    path = path.replace(/^\/+/, '/');
    var next = path + (location.search || '') + (location.hash || '');
    return '/login?next=' + encodeURIComponent(next);
  }

  function ensureSharedEntryStyle() {
    if (document.getElementById('gtamap-shared-entry-style')) return;
    var style = document.createElement('style');
    style.id = 'gtamap-shared-entry-style';
    style.textContent =
      '.site-nav .site-entry-feedback-mobile{display:none;}' +
      '.site-nav .site-entry-account{max-width:11rem;overflow:hidden;text-overflow:ellipsis;}' +
      '@media (max-width:900px){' +
        '.site-nav .site-entry-feedback-mobile{display:block;}' +
        '.site-header .site-nav .site-entry-feedback-source{display:none !important;}' +
        '.site-nav .site-entry-account{max-width:none;}' +
      '}';
    (document.head || document.documentElement).appendChild(style);
  }

  function promoteFeedbackEntry(nav) {
    var more = nav.querySelector('.nav-more');
    if (!more) return;
    var menu = more.querySelector('.nav-more-menu') || more;
    var source = menu.querySelector('a[data-i18n="fb.nav.feedback"], a[href$="feedback.html"], a[href="/feedback"], a[href$="/feedback"]');
    if (!source || nav.querySelector('[data-site-entry="feedback-mobile"]')) return;
    var top = source.cloneNode(true);
    source.classList.add('site-entry-feedback-source');
    top.className = (top.className || 'nav-link') + ' site-entry-feedback-mobile';
    top.setAttribute('data-site-entry', 'feedback-mobile');
    if (top.id) top.removeAttribute('id');
    more.parentNode.insertBefore(top, more);
  }

  function initSharedEntry() {
    var nav = document.getElementById('site-nav') || document.querySelector('.site-header .site-nav');
    if (!nav) return;
    if (document.body && document.body.classList.contains('community-page')) return;
    ensureSharedEntryStyle();
    promoteFeedbackEntry(nav);
    if (isLoginPath()) return;
    if (nav.querySelector('[data-site-entry="account"]') || nav.querySelector('a[href*="/login"]')) return;

    var account = document.createElement('a');
    account.className = 'nav-link site-entry-account';
    account.setAttribute('data-site-entry', 'account');
    account.href = loginHref();
    var username = '';
    function syncAccountHref() {
      var href = loginHref();
      if (account.getAttribute('href') !== href) account.setAttribute('href', href);
    }
    ['pointerdown', 'mousedown', 'touchstart', 'focus', 'click'].forEach(function (ev) {
      account.addEventListener(ev, syncAccountHref);
    });
    function paintAccount() {
      if (username) {
        account.textContent = '@' + username;
        account.setAttribute('title', entryText('signedInAs', { username: username }));
        account.setAttribute('aria-label', entryText('signedInAs', { username: username }));
        account.classList.add('is-signed-in');
      } else {
        account.textContent = entryText('signIn');
        account.removeAttribute('title');
        account.setAttribute('aria-label', entryText('signIn'));
        account.classList.remove('is-signed-in');
      }
    }
    paintAccount();
    var github = nav.querySelector('.github-link');
    if (github && github.parentNode === nav) nav.insertBefore(account, github);
    else nav.appendChild(account);

    document.addEventListener('gtamap:langchange', paintAccount);
    function loadMe() {
      if (typeof fetch !== 'function') return;
      try {
        fetch('/api/community/me', { credentials: 'same-origin', cache: 'no-store', headers: { 'Accept': 'application/json' } })
          .then(function (r) { return r && r.ok ? r.json() : null; })
          .then(function (j) {
            username = (j && typeof j.username === 'string' && j.username.trim()) ? j.username.trim() : '';
            paintAccount();
          })
          .catch(function () { username = ''; paintAccount(); });
      } catch (e) { /* ignore */ }
    }
    loadMe();
    window.addEventListener('pageshow', function (ev) { syncAccountHref(); if (ev && ev.persisted) loadMe(); });
    window.addEventListener('popstate', syncAccountHref);
    window.addEventListener('hashchange', syncAccountHref);
  }

  /* ----------------------------------------------------------------------
     复制按钮 / Copy buttons
     用法：<button data-copy-target="#id"> 或 <button data-copy-text="...">
     ---------------------------------------------------------------------- */
  function initCopyButtons(root) {
    var scope = root || document;
    var list = scope.querySelectorAll('[data-copy-target], [data-copy-text]');
    Array.prototype.forEach.call(list, function (btn) {
      if (btn.__gtamapCopyBound) return;
      btn.__gtamapCopyBound = true;
      btn.addEventListener('click', function () {
        var text = btn.getAttribute('data-copy-text');
        if (!text) {
          var sel = btn.getAttribute('data-copy-target');
          var el = sel ? document.querySelector(sel) : null;
          text = el ? (el.innerText || el.textContent || '') : '';
        }
        text = String(text).replace(/\u00a0/g, ' ');
        copyText(text).then(function (ok) {
          var orig = btn.getAttribute('data-label') || btn.textContent;
          if (!btn.getAttribute('data-label')) btn.setAttribute('data-label', orig);
          btn.textContent = ok
            ? (t('common.copied') === 'common.copied' ? '已复制 ✓' : t('common.copied'))
            : (t('common.copyManual') === 'common.copyManual' ? '请手动复制' : t('common.copyManual'));
          btn.classList.toggle('is-done', ok);
          setTimeout(function () {
            btn.textContent = btn.getAttribute('data-label');
            btn.classList.remove('is-done');
          }, 1800);
        });
      });
    });
  }

  /* ----------------------------------------------------------------------
     首页统计数字 / Homepage figures
     读取 data/stats.json，失败则用内置 DEFAULTS。
     ---------------------------------------------------------------------- */
  function initStats() {
    var nodes = document.querySelectorAll('[data-stat]');
    var gradeNodes = document.querySelectorAll('[data-grade-count]');
    if (!nodes.length && !gradeNodes.length) return Promise.resolve(DEFAULTS);
    var statusBox = document.getElementById('stats-status');

    return fetchJSON('data/stats.json').then(function (raw) {
      var s = normalizeStats(raw);
      var live = !!raw;
      Array.prototype.forEach.call(nodes, function (el) {
        var key = el.getAttribute('data-stat');
        var val = s[key];
        if (val === undefined || val === null) return;
        if (key === 'size_gb') el.textContent = val + ' GB';
        else el.textContent = fmtInt(val);
      });
      Array.prototype.forEach.call(gradeNodes, function (el) {
        var g = el.getAttribute('data-grade-count');
        var n = s.grades && s.grades[g];
        if (n === undefined || n === null) return;
        el.textContent = t('common.countries', { n: fmtInt(n) }) === 'common.countries'
          ? fmtInt(n) + ' 国'
          : t('common.countries', { n: fmtInt(n) }).replace('{n}', fmtInt(n));
      });
      if (statusBox) {
        function statMsg() {
          if (live) {
            var liveTxt = t('index.stats.live');
            if (liveTxt === 'index.stats.live') liveTxt = '<span class="tag">实时</span> 数字读取自 <code>data/stats.json</code>';
            var gen = t('index.stats.generated', { date: escapeHtml(s.generated || '') });
            if (gen === 'index.stats.generated') gen = '（生成于 ' + escapeHtml(s.generated || '') + '）';
            return liveTxt + (s.generated ? gen : '');
          }
          var builtin = t('index.stats.builtin', { reason: '' });
          if (builtin === 'index.stats.builtin') {
            return '<span class="tag">内置快照</span> 未能读取 <code>data/stats.json</code>' +
              (isFileProtocol() ? '（<code>file://</code> 下浏览器禁止读取本地 JSON，属正常现象）' : '') +
              '，当前显示随站点内置的 v1.1 快照数字。';
          }
          var fileNote = t('index.stats.builtinFile');
          if (fileNote === 'index.stats.builtinFile') fileNote = '（<code>file://</code> 下浏览器禁止读取本地 JSON，属正常现象）';
          return builtin.replace('{reason}', isFileProtocol() ? fileNote : '');
        }
        statusBox.innerHTML = statMsg();
        /* 语言切换后状态条要跟着变 */
        if (window.GTAMAP_I18N && window.GTAMAP_I18N.onLangChange) {
          window.GTAMAP_I18N.onLangChange(function () {
            statusBox.innerHTML = statMsg();
            document.querySelectorAll('[data-stat]').forEach(function (el) {
              var k = el.getAttribute('data-stat'), v = s[k];
              if (v === undefined || v === null) return;
              el.textContent = (k === 'size_gb') ? v + ' GB' : fmtInt(v);
            });
            document.querySelectorAll('[data-grade-count]').forEach(function (el) {
              var g = el.getAttribute('data-grade-count'), nn = s.grades && s.grades[g];
              if (nn === undefined || nn === null) return;
              el.textContent = t('common.countries', { n: fmtInt(nn) }).replace('{n}', fmtInt(nn));
            });
          });
        }
      }
      return s;
    });
  }

  /** 把各种可能形状的 stats.json 归一化 / normalise flexible stats.json shapes */
  function normalizeStats(raw) {
    var s = {};
    for (var k in DEFAULTS) if (Object.prototype.hasOwnProperty.call(DEFAULTS, k)) s[k] = DEFAULTS[k];
    if (!raw || typeof raw !== 'object') return s;

    function take(obj, keys) {
      for (var i = 0; i < keys.length; i++) {
        var v = obj[keys[i]];
        if (v !== undefined && v !== null && v !== '') {
          var n = Number(v);
          if (isFinite(n)) return n;
        }
      }
      return null;
    }
    var n;
    if ((n = take(raw, ['country_zips', 'package_count', 'packages', 'countries', 'n_countries', 'country_count', 'entities', 'n_entities'])) !== null) s.countries = n;
    if ((n = take(raw, ['rows', 'total_rows', 'timeseries_rows', 'n_rows'])) !== null) s.rows = n;
    if ((n = take(raw, ['events', 'events_total', 'total_events', 'event_count', 'n_events'])) !== null) s.events = n;
    if ((n = take(raw, ['event_datasets', 'events_datasets', 'n_event_datasets', 'datasets'])) !== null) s.event_datasets = n;
    if ((n = take(raw, ['files', 'n_files', 'file_count'])) !== null) s.files = n;
    if (raw.version) s.version = String(raw.version);
    if (raw.generated || raw.date) s.generated = String(raw.generated || raw.date);
    if (Array.isArray(raw.anchors)) s.anchors = raw.anchors;
    if (raw.levels && typeof raw.levels === 'object') {
      ['adm0', 'adm1', 'adm2'].forEach(function (lv) {
        var v = take(raw.levels, [lv, lv.toUpperCase()]);
        if (v !== null) s.levels[lv] = v;
      });
    }
    ['adm0', 'adm1', 'adm2'].forEach(function (lv) {
      var v = take(raw, [lv, lv + '_units', lv.toUpperCase()]);
      if (v !== null) s.levels[lv] = v;
    });
    /* 只接受国家口径的等级计数。grade_dist 是 ADM2 要素计数，不能显示在“国家数”卡片上。 */
    var gsrc = (raw.grade_dist_countries && typeof raw.grade_dist_countries === 'object') ? raw.grade_dist_countries
              : (raw.grades && typeof raw.grades === 'object') ? raw.grades : null;
    if (gsrc) {
      ['A', 'B', 'C', 'D'].forEach(function (g) {
        var v = take(gsrc, [g, g.toLowerCase()]);
        if (v !== null) s.grades[g] = v;
      });
    }
    var gb = take(raw, ['size_gb', 'gb', 'total_gb']);
    if (gb !== null) s.size_gb = Math.round(gb * 10) / 10;
    else {
      var by = take(raw, ['bytes_total', 'total_bytes', 'bytes']);
      if (by !== null && by > 0) s.size_gb = Math.round((by / 1073741824) * 10) / 10;
    }
    return s;
  }

  /* ----------------------------------------------------------------------
     页脚年份 / Footer year
     ---------------------------------------------------------------------- */
  function initFooter() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-year]'), function (el) {
      el.textContent = String(new Date().getFullYear());
    });
  }

  /* ----------------------------------------------------------------------
     启动 / Boot
     ---------------------------------------------------------------------- */
  function boot() {
    initTheme();
    initNav();
    initSharedEntry();
    initCopyButtons(document);
    initFooter();
    initStats();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  /* 对外 API / public API */
  window.GTAMAP = {
    version: 'v1.0',
    defaults: DEFAULTS,
    gradeMeta: GRADE_META,
    gradeMetaOf: gradeMeta,
    t: t,
    isFileProtocol: isFileProtocol,
    fetchJSON: fetchJSON,
    fetchText: fetchText,
    parseCSV: parseCSV,
    pick: pick,
    pickNum: pickNum,
    escapeHtml: escapeHtml,
    fmtInt: fmtInt,
    fmtBytes: fmtBytes,
    fmtMb: fmtMb,
    shortHash: shortHash,
    isRealHash: isRealHash,
    copyText: copyText,
    initCopyButtons: initCopyButtons,
    notice: notice,
    normalizeStats: normalizeStats,
    countryName: function (iso3, lang) {
      var arr = window.GTAMAP_COUNTRIES || [];
      for (var i = 0; i < arr.length; i++) {
        if (arr[i].i === iso3) return lang === 'en' ? arr[i].en : arr[i].zh;
      }
      return iso3;
    },
    continentName: function (code) {
      if (code) {
        var k = 'cont.' + code;
        var v = t(k);
        if (v !== k) return v;
      }
      var m = window.GTAMAP_CONTINENTS || {};
      return m[code] || code || '—';
    }
  };
})();
