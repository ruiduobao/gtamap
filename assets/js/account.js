/* ==========================================================================
   GTAmap — 账号操作前端共用逻辑 / Shared account helpers
   --------------------------------------------------------------------------
   设计 / Design:
     · 只调用已约定的两个认证接口：
         POST /api/community/login    {email,password} 或 {username,password}
         POST /api/community/register {email,password,username?}
         以及 GET /api/community/me、POST /api/community/logout
     · 同一登录字段按是否包含 "@" 判断邮箱或旧用户名，兼容旧账号。
     · 注册只使用邮箱+密码+可选显示名；不在前端从邮箱派生任何展示名。
     · 失败时返回真实错误码对应的九语文案，不伪装成功。
     · next/return 只允许同源站内路径（保留 ? 与 #），拒绝外站、协议、
       协议相对地址与登录页自身，避免回跳循环。
   零依赖、零构建、ES5 语法。
   ========================================================================== */
(function (global) {
  'use strict';

  var API_BASE = '/api/community';
  var DEFAULT_NEXT = 'community.html';
  var MAX_EMAIL_LEN = 254;
  var MIN_PASSWORD_LEN = 8;
  var MAX_PASSWORD_LEN = 128;
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  var USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{2,31}$/;

  var TEXT_FALLBACKS = {
    'community.auth.signIn': 'Sign in',
    'community.auth.signOut': 'Sign out',
    'community.auth.register': 'Create account',
    'community.auth.signedInAs': 'Signed in as {username}',
    'community.auth.switchToRegister': 'New here? Create an account',
    'community.auth.switchToLogin': 'Already registered? Sign in',
    'community.auth.busy': 'Please wait…',
    'community.auth.signedOut': 'Signed out.',
    'community.auth.identifier': 'Email or username',
    'community.auth.email': 'Email',
    'community.auth.nickname': 'Display name (optional)',
    'community.auth.nicknameHint': 'Optional. 3–32 letters, digits, _ . - · If blank, the server assigns a name.',
    'community.auth.hint': 'Sign in with your email, or with your existing username, and your password. New accounts use email and password.',
    'community.auth.hintRegister': 'Email and password (8–128 characters). Creating an account signs you in immediately.',
    'community.auth.error': 'Sign-in failed. Please try again.',
    'community.auth.errorInvalidEmail': 'Enter a valid email address (name@example.org).',
    'community.auth.errorInvalidUsername': 'Username: 3–32 letters, digits, _ . - (must start with a letter or digit).',
    'community.auth.errorInvalidPassword': 'Password must be 8–128 characters and not easy to guess.',
    'community.auth.errorIdentifierRequired': 'Enter your email or username.',
    'community.auth.errorPasswordRequired': 'Enter your password.',
    'community.auth.errorInvalidCredentials': 'Incorrect email/username or password.',
    'community.auth.errorEmailTaken': 'That email is already registered. Sign in instead.',
    'community.auth.errorUsernameTaken': 'That display name is already taken. Choose another.',
    'community.auth.errorRequest': 'Check the form and try again.',
    'community.auth.errorRateLimited': 'Too many attempts. Wait a moment and try again.',
    'community.auth.errorUnavailable': 'Sign-in service is unavailable right now. Try again later.',
    'community.auth.errorGeneric': 'Sign-in failed. Please try again.',
    'community.error.network': 'Network error — check your connection.',
    'community.retry': 'Retry',
    'account.meta.title': 'Sign in · GTAmap',
    'account.title': 'Account',
    'account.lede': 'Sign in to edit the shared map, or create an account with your email.',
    'account.back': 'Back',
    'account.checking': 'Checking sign-in status…',
    'account.continue': 'Continue',
    'account.signedInTitle': 'You are signed in',
    'account.github.or': 'or',
    'account.github.button': 'Continue with GitHub',
    'account.github.errorDenied': 'GitHub sign-in was cancelled.',
    'account.github.errorState': 'GitHub sign-in expired. Please try again.',
    'account.github.errorProvider': 'GitHub sign-in failed. Please try again or use email.',
    'account.github.errorStorage': 'GitHub sign-in is unavailable right now. Use email instead.'
  };
  var GITHUB_STATUS_URL = '/api/community/github/status';
  var GITHUB_START_URL = '/api/community/github/start';
  var GITHUB_ERROR_KEYS = {
    denied: 'account.github.errorDenied',
    state: 'account.github.errorState',
    provider: 'account.github.errorProvider',
    storage: 'account.github.errorStorage'
  };

  function text(key, params) {
    var out = TEXT_FALLBACKS[key] || key;
    if (typeof global.communityText === 'function') {
      try {
        var v = global.communityText(key, out, params);
        if (typeof v === 'string' && v) out = v;
      } catch (e) { /* fallback below */ }
    }
    if (typeof out !== 'string') out = TEXT_FALLBACKS[key] || key;
    if (params) {
      out = out.replace(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}|\{([A-Za-z0-9_.-]+)\}/g, function (m, a, b) {
        var n = a || b;
        return (params[n] !== undefined && params[n] !== null) ? String(params[n]) : m;
      });
    }
    return out;
  }

  function fail(code, messageKey, extra) {
    var out = {
      ok: false,
      code: code || 'error',
      messageKey: messageKey || '',
      message: messageKey ? text(messageKey, extra && extra.params) : ''
    };
    if (extra) {
      for (var k in extra) {
        if (Object.prototype.hasOwnProperty.call(extra, k) && k !== 'params') out[k] = extra[k];
      }
    }
    return out;
  }

  function errorSpec(code, status, serverMessage, retryAfter) {
    if (code === 'invalid_credentials') {
      return fail(code, 'community.auth.errorInvalidCredentials', { status: status, serverMessage: serverMessage });
    }
    if (code === 'invalid_email') {
      return fail(code, 'community.auth.errorInvalidEmail', { status: status, serverMessage: serverMessage });
    }
    if (code === 'invalid_username') {
      return fail(code, 'community.auth.errorInvalidUsername', { status: status, serverMessage: serverMessage });
    }
    if (code === 'invalid_password' || code === 'weak_password') {
      return fail(code, 'community.auth.errorInvalidPassword', { status: status, serverMessage: serverMessage });
    }
    if (code === 'email_taken' || code === 'email_exists') {
      return fail(code, 'community.auth.errorEmailTaken', { status: status, serverMessage: serverMessage });
    }
    if (code === 'username_taken') {
      return fail(code, 'community.auth.errorUsernameTaken', { status: status, serverMessage: serverMessage });
    }
    if (code === 'rate_limited' || code === 'too_many_requests') {
      var p = {};
      if (retryAfter) p.seconds = retryAfter;
      return fail(code, 'community.auth.errorRateLimited', { status: status, serverMessage: serverMessage, params: p, retryAfter: retryAfter || 0 });
    }
    if (code === 'missing_field' || code === 'unknown_field' || code === 'invalid_request' ||
        code === 'invalid_json' || code === 'payload_too_large') {
      return fail(code, 'community.auth.errorRequest', { status: status, serverMessage: serverMessage });
    }
    if (code === 'storage_unavailable' || code === 'internal_error' || code === 'service_unavailable' ||
        code === 'baseline_unavailable' || code === 'baseline_error' || code === 'frozen') {
      return fail(code, 'community.auth.errorUnavailable', { status: status, serverMessage: serverMessage });
    }
    if (code === 'auth_required') {
      return fail(code, 'community.auth.errorInvalidCredentials', { status: status, serverMessage: serverMessage });
    }
    if (status === 429) return fail('rate_limited', 'community.auth.errorRateLimited', { status: status, serverMessage: serverMessage });
    if (status >= 500) return fail(code || 'server_error', 'community.auth.errorUnavailable', { status: status, serverMessage: serverMessage });
    if (serverMessage) return fail(code || 'error', '', { status: status, serverMessage: serverMessage, message: serverMessage });
    return fail(code || 'error', 'community.auth.errorGeneric', { status: status, serverMessage: serverMessage });
  }

  function errorCodeOf(json) {
    if (!json || typeof json !== 'object') return '';
    var cands = [json.error, json.code, json.error && json.error.code, json.detail && json.detail.code, json.detail && json.detail.error];
    for (var i = 0; i < cands.length; i++) {
      if (typeof cands[i] === 'string' && cands[i]) return cands[i];
    }
    return '';
  }

  function serverMessageOf(json) {
    if (!json || typeof json !== 'object') return '';
    if (typeof json.message === 'string' && json.message) return json.message;
    if (typeof json.error === 'string' && json.error && !/^[a-z_]+$/.test(json.error)) return json.error;
    if (json.error && typeof json.error === 'object' && typeof json.error.message === 'string') return json.error.message;
    if (typeof json.detail === 'string') return json.detail;
    if (json.detail && typeof json.detail === 'object' && typeof json.detail.message === 'string') return json.detail.message;
    return '';
  }

  function request(method, path, body, timeoutMs) {
    var controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timedOut = false;
    var timer = setTimeout(function () {
      timedOut = true;
      if (controller) { try { controller.abort(); } catch (e) { /* ignore */ } }
    }, timeoutMs || 12000);
    var opts = {
      method: method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Accept': 'application/json' }
    };
    if (body !== undefined && body !== null && method !== 'GET' && method !== 'HEAD') {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    if (controller) opts.signal = controller.signal;
    return fetch(API_BASE + path, opts).then(function (res) {
      return res.text().then(function (raw) {
        clearTimeout(timer);
        var json = null;
        try { json = JSON.parse(raw); } catch (e) { json = null; }
        return {
          ok: !!res.ok,
          status: res.status,
          json: json,
          text: raw,
          retryAfter: Number(res.headers.get('retry-after')) || 0
        };
      });
    }).catch(function (err) {
      clearTimeout(timer);
      var network = timedOut ? 'timeout' : ((err && err.message) || 'network');
      return { ok: false, status: 0, network: true, error: network, json: null, text: '', retryAfter: 0 };
    });
  }

  function networkFail(res) {
    return fail(res && res.error === 'timeout' ? 'timeout' : 'network', 'community.error.network', {
      network: true,
      timeout: !!(res && res.error === 'timeout')
    });
  }

  function isEmailIdentifier(value) {
    return String(value === null || value === undefined ? '' : value).indexOf('@') !== -1;
  }

  function validateLogin(identifier, password) {
    var id = String(identifier === null || identifier === undefined ? '' : identifier).trim();
    var p = String(password === null || password === undefined ? '' : password);
    if (!id) return fail('identifier_required', 'community.auth.errorIdentifierRequired');
    if (isEmailIdentifier(id)) {
      if (id.length > MAX_EMAIL_LEN || !EMAIL_RE.test(id)) return fail('invalid_email', 'community.auth.errorInvalidEmail');
    } else if (!USERNAME_RE.test(id)) {
      return fail('invalid_username', 'community.auth.errorInvalidUsername');
    }
    if (!p) return fail('password_required', 'community.auth.errorPasswordRequired');
    return { ok: true };
  }

  function validateRegister(email, password, username) {
    var em = String(email === null || email === undefined ? '' : email).trim();
    var p = String(password === null || password === undefined ? '' : password);
    var nick = String(username === null || username === undefined ? '' : username).trim();
    if (!em) return fail('email_required', 'community.auth.errorInvalidEmail');
    if (em.length > MAX_EMAIL_LEN || !EMAIL_RE.test(em)) return fail('invalid_email', 'community.auth.errorInvalidEmail');
    if (!p || !p.trim() || p.length < MIN_PASSWORD_LEN || p.length > MAX_PASSWORD_LEN) {
      return fail('invalid_password', 'community.auth.errorInvalidPassword');
    }
    if (nick && !USERNAME_RE.test(nick)) return fail('invalid_username', 'community.auth.errorInvalidUsername');
    return { ok: true };
  }

  function login(payload) {
    payload = payload || {};
    var identifier = payload.identifier !== undefined ? payload.identifier : payload.email;
    var password = payload.password;
    var valid = validateLogin(identifier, password);
    if (!valid.ok) return Promise.resolve(valid);
    var id = String(identifier).trim();
    var body = isEmailIdentifier(id)
      ? { email: id, password: String(password) }
      : { username: id, password: String(password) };
    return request('POST', '/login', body, 15000).then(function (res) {
      if (res.network) return networkFail(res);
      if (res.ok && res.json && typeof res.json.username === 'string' && res.json.username) {
        return { ok: true, username: res.json.username, status: res.status };
      }
      if (res.ok) return fail('bad_response', 'community.auth.errorUnavailable', { status: res.status });
      var code = errorCodeOf(res.json);
      return errorSpec(code, res.status, serverMessageOf(res.json), res.retryAfter);
    });
  }

  function register(payload) {
    payload = payload || {};
    var email = payload.email;
    var password = payload.password;
    var username = payload.username;
    var valid = validateRegister(email, password, username);
    if (!valid.ok) return Promise.resolve(valid);
    var body = { email: String(email).trim(), password: String(password) };
    var nick = String(username === null || username === undefined ? '' : username).trim();
    if (nick) body.username = nick;
    return request('POST', '/register', body, 18000).then(function (res) {
      if (res.network) return networkFail(res);
      if (res.ok && res.json && typeof res.json.username === 'string' && res.json.username) {
        return { ok: true, username: res.json.username, status: res.status };
      }
      if (res.ok) return fail('bad_response', 'community.auth.errorUnavailable', { status: res.status });
      var code = errorCodeOf(res.json);
      return errorSpec(code, res.status, serverMessageOf(res.json), res.retryAfter);
    });
  }

  function me() {
    return request('GET', '/me', null, 8000).then(function (res) {
      if (res.network) return networkFail(res);
      if (res.ok && res.json && typeof res.json === 'object' && !Array.isArray(res.json) &&
          Object.prototype.hasOwnProperty.call(res.json, 'username')) {
        var raw = res.json.username;
        return { ok: true, username: (typeof raw === 'string' && raw.trim()) ? raw.trim() : null, status: res.status };
      }
      if (res.ok) return fail('bad_response', 'community.auth.errorUnavailable', { status: res.status });
      var code = errorCodeOf(res.json);
      return errorSpec(code, res.status, serverMessageOf(res.json), res.retryAfter);
    });
  }

  function logout() {
    return request('POST', '/logout', {}, 10000).then(function (res) {
      if (res.network) return networkFail(res);
      if (res.ok) return { ok: true, status: res.status };
      var code = errorCodeOf(res.json);
      return errorSpec(code, res.status, serverMessageOf(res.json), res.retryAfter);
    });
  }

  function safeNext(raw, fallback) {
    var fb = fallback || DEFAULT_NEXT;
    var value = (raw === null || raw === undefined) ? '' : String(raw).trim();
    if (!value || value.length > 2048) return fb;
    if (/[\u0000-\u001f\u007f]/.test(value)) return fb;
    if (value.indexOf('\\') !== -1) return fb;
    if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(value)) return fb;
    if (value.charAt(0) === '/' && value.charAt(1) === '/') return fb;
    var origin = (global.location && global.location.origin && global.location.origin !== 'null')
      ? global.location.origin
      : 'https://gtamapdata.org';
    var url;
    try {
      url = new URL(value, origin + '/');
    } catch (e) {
      return fb;
    }
    if (url.origin !== origin) return fb;
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return fb;
    var path = url.pathname;
    /* URL normalisation can turn inputs such as /a/..//outside into //outside;
       a leading double slash would become a protocol-relative navigation. */
    if (path.charAt(0) !== '/' || path.charAt(1) === '/' || path.indexOf('\\') !== -1) return fb;
    var lowerPath = path.toLowerCase();
    if (lowerPath === '/login' || lowerPath === '/login/' || lowerPath === '/login.html' || lowerPath === '/login.html/') return fb;
    var result = path + url.search + url.hash;
    if (result.charAt(0) !== '/' || result.charAt(1) === '/') return fb;
    return result || fb;
  }

  function queryParam(search, name) {
    try {
      var sp = new URLSearchParams(search === undefined ? ((global.location && global.location.search) || '') : search);
      return sp.get(name) || '';
    } catch (e) {
      return '';
    }
  }

  function nextFromSearch(search, fallback) {
    var raw = queryParam(search, 'next');
    if (!raw) raw = queryParam(search, 'return');
    return safeNext(raw, fallback || DEFAULT_NEXT);
  }

  function currentNext(fallback) {
    return nextFromSearch(undefined, fallback || DEFAULT_NEXT);
  }

  function go(next, replace) {
    var target = safeNext(next, DEFAULT_NEXT);
    if (replace && global.location && typeof global.location.replace === 'function') {
      global.location.replace(target);
    } else if (global.location) {
      global.location.href = target;
    }
    return target;
  }

  function loginUrl(next, mode) {
    var target;
    if (next === undefined || next === null || next === '') {
      try {
        target = global.location.pathname + global.location.search + global.location.hash;
      } catch (e) {
        target = DEFAULT_NEXT;
      }
    } else {
      target = next;
    }
    var q = 'next=' + encodeURIComponent(safeNext(target, DEFAULT_NEXT));
    if (mode === 'register') q += '&mode=register';
    return 'login.html?' + q;
  }

  /* ------------------------------------------------------------------------
     Standalone /login page
     ------------------------------------------------------------------------ */
  function initLoginPage() {
    var page = document.getElementById('ac-page');
    if (!page) return;
    var $ = function (id) { return document.getElementById(id); };
    var statusEl = $('ac-status');
    var errorEl = $('ac-error');
    var checkingEl = $('ac-checking');
    var signedInPanel = $('ac-signedin');
    var authPanel = $('ac-auth-panel');
    var signedInText = $('ac-signedin-text');
    var signedInUser = $('ac-signedin-user');
    var tabsEl = $('ac-tabs');
    var loginForm = $('ac-login-form');
    var registerForm = $('ac-register-form');
    var backLink = $('ac-back');
    var continueLink = $('ac-continue');
    var signOutBtn = $('ac-signout');
    var retryBtn = $('ac-retry');
    var toRegisterBtn = $('ac-to-register');
    var toLoginBtn = $('ac-to-login');
    var githubWrap = $('ac-github-wrap');
    var githubBtn = $('ac-github-btn');
    var loginIdInput = $('ac-login-id');
    var loginPassInput = $('ac-login-password');
    var loginSubmit = $('ac-login-submit');
    var regEmailInput = $('ac-register-email');
    var regPassInput = $('ac-register-password');
    var regNickInput = $('ac-register-nickname');
    var regSubmit = $('ac-register-submit');
    var queryNextRaw = queryParam(undefined, 'next') || queryParam(undefined, 'return');
    var nextTarget = safeNext(queryNextRaw, DEFAULT_NEXT);
    var mode = queryParam(undefined, 'mode') === 'register' ? 'register' : 'login';
    var githubErrorKey = GITHUB_ERROR_KEYS[queryParam(undefined, 'github_error')] || '';
    var githubEnabled = false;
    var busy = false;
    var signedInAs = null;
    var lastError = null;
    var statusKey = '';
    var statusParams = null;

    function setStatus(key, params) {
      statusKey = key || '';
      statusParams = params || null;
      if (!statusEl) return;
      if (!key) {
        statusEl.hidden = true;
        statusEl.textContent = '';
        return;
      }
      statusEl.hidden = false;
      statusEl.textContent = text(key, params);
    }
    function setError(key, params, raw) {
      lastError = (key || raw) ? { key: key || '', params: params || null, raw: raw || '' } : null;
      if (!errorEl) return;
      if (!key && !raw) {
        errorEl.hidden = true;
        errorEl.textContent = '';
        return;
      }
      errorEl.hidden = false;
      errorEl.textContent = key ? text(key, params) : String(raw);
    }
    function setChecking(show) {
      if (checkingEl) checkingEl.hidden = !show;
    }
    function showSignedOutView(noticeKey) {
      setChecking(false);
      if (tabsEl) tabsEl.hidden = false;
      if (authPanel) authPanel.hidden = false;
      if (signedInPanel) signedInPanel.hidden = true;
      if (retryBtn) retryBtn.hidden = true;
      setError('');
      setStatus(noticeKey || githubErrorKey || '');
      applyMode(mode, false);
    }
    function showSignedInView(username) {
      signedInAs = username;
      setChecking(false);
      if (tabsEl) tabsEl.hidden = true;
      if (authPanel) authPanel.hidden = true;
      if (signedInPanel) signedInPanel.hidden = false;
      if (retryBtn) retryBtn.hidden = true;
      setError('');
      setStatus('');
      if (signedInUser) signedInUser.textContent = '@' + username;
      if (signedInText) signedInText.textContent = text('community.auth.signedInAs', { username: username });
      if (signOutBtn) signOutBtn.disabled = false;
    }
    function showUnavailable(messageKey) {
      setChecking(false);
      if (tabsEl) tabsEl.hidden = true;
      if (authPanel) authPanel.hidden = true;
      if (signedInPanel) signedInPanel.hidden = true;
      setError(messageKey || 'community.auth.errorUnavailable');
      if (retryBtn) retryBtn.hidden = false;
    }
    function setBusy(isBusy) {
      busy = !!isBusy;
      if (loginSubmit) {
        loginSubmit.disabled = busy;
        loginSubmit.textContent = text(busy ? 'community.auth.busy' : 'community.auth.signIn');
      }
      if (regSubmit) {
        regSubmit.disabled = busy;
        regSubmit.textContent = text(busy ? 'community.auth.busy' : 'community.auth.register');
      }
      if (tabsEl) {
        var btns = tabsEl.querySelectorAll('[data-ac-tab]');
        for (var i = 0; i < btns.length; i++) btns[i].disabled = busy;
      }
      if (signOutBtn) signOutBtn.disabled = busy;
      if (backLink) { /* navigation link stays enabled */ }
    }
    function applyMode(nextMode, focus) {
      mode = nextMode === 'register' ? 'register' : 'login';
      if (loginForm) loginForm.hidden = mode !== 'login';
      if (registerForm) registerForm.hidden = mode !== 'register';
      if (tabsEl) {
        var btns = tabsEl.querySelectorAll('[data-ac-tab]');
        for (var i = 0; i < btns.length; i++) {
          var active = btns[i].getAttribute('data-ac-tab') === mode;
          btns[i].setAttribute('aria-selected', active ? 'true' : 'false');
          btns[i].tabIndex = active ? 0 : -1;
        }
      }
      setError('');
      setBusy(busy);
      if (focus) {
        var input = mode === 'register' ? regEmailInput : loginIdInput;
        if (input) { try { input.focus(); } catch (e) { /* ignore */ } }
      }
    }
    function githubStartHref() {
      return GITHUB_START_URL + '?next=' + encodeURIComponent(safeNext(nextTarget, DEFAULT_NEXT));
    }
    function setGithubVisible(visible) {
      githubEnabled = !!visible;
      if (githubWrap) githubWrap.hidden = !visible;
      if (githubBtn) {
        githubBtn.hidden = !visible;
        if (visible) githubBtn.setAttribute('href', githubStartHref());
      }
    }
    function checkGithub() {
      if (!githubWrap && !githubBtn) return;
      setGithubVisible(false);
      if (typeof fetch !== 'function') return;
      var controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = setTimeout(function () {
        if (controller) { try { controller.abort(); } catch (e) { /* ignore */ } }
      }, 4000);
      var opts = { method: 'GET', credentials: 'same-origin', cache: 'no-store', headers: { 'Accept': 'application/json' } };
      if (controller) opts.signal = controller.signal;
      fetch(GITHUB_STATUS_URL, opts).then(function (res) {
        if (!res.ok) return null;
        return res.text().then(function (raw) {
          try { return JSON.parse(raw); } catch (e) { return null; }
        });
      }).then(function (json) {
        clearTimeout(timer);
        setGithubVisible(!!(json && json.enabled === true));
      }).catch(function () {
        clearTimeout(timer);
        setGithubVisible(false);
      });
    }
    function showResultError(result) {
      if (result && result.messageKey) {
        setError(result.messageKey, result.retryAfter ? { seconds: result.retryAfter } : null);
      } else if (result && result.message) {
        setError('', null, result.message);
      } else {
        setError('community.auth.errorGeneric');
      }
    }
    function refreshTexts() {
      if (signedInAs) {
        if (signedInText) signedInText.textContent = text('community.auth.signedInAs', { username: signedInAs });
      }
      if (lastError && errorEl) {
        if (lastError.key) errorEl.textContent = text(lastError.key, lastError.params);
        else errorEl.textContent = lastError.raw || '';
      }
      if (statusEl && !statusEl.hidden && statusKey) statusEl.textContent = text(statusKey, statusParams);
      if (backLink) backLink.setAttribute('title', text('account.back'));
      if (continueLink) continueLink.textContent = text('account.continue');
      if (signOutBtn) signOutBtn.textContent = text('community.auth.signOut');
      setBusy(busy);
    }

    if (backLink) backLink.setAttribute('href', nextTarget);
    if (continueLink) continueLink.setAttribute('href', nextTarget);
    try {
      document.title = text('account.meta.title');
    } catch (e) { /* ignore */ }

    if (tabsEl) {
      tabsEl.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('[data-ac-tab]') : null;
        if (!btn || busy) return;
        applyMode(btn.getAttribute('data-ac-tab'), true);
      });
    }
    if (toRegisterBtn) {
      toRegisterBtn.addEventListener('click', function () {
        if (!busy) applyMode('register', true);
      });
    }
    if (toLoginBtn) {
      toLoginBtn.addEventListener('click', function () {
        if (!busy) applyMode('login', true);
      });
    }
    if (loginForm) {
      loginForm.addEventListener('submit', function (e) {
        e.preventDefault();
        if (busy) return;
        setError('');
        setStatus('');
        setBusy(true);
        login({ identifier: loginIdInput ? loginIdInput.value : '', password: loginPassInput ? loginPassInput.value : '' })
          .then(function (result) {
            if (result && result.ok && result.username) {
              signedInAs = result.username;
              setBusy(false);
              go(nextTarget, true);
              return;
            }
            setBusy(false);
            showResultError(result);
          });
      });
    }
    if (registerForm) {
      registerForm.addEventListener('submit', function (e) {
        e.preventDefault();
        if (busy) return;
        setError('');
        setStatus('');
        setBusy(true);
        register({
          email: regEmailInput ? regEmailInput.value : '',
          password: regPassInput ? regPassInput.value : '',
          username: regNickInput ? regNickInput.value : ''
        }).then(function (result) {
          if (result && result.ok && result.username) {
            signedInAs = result.username;
            setBusy(false);
            go(nextTarget, true);
            return;
          }
          setBusy(false);
          showResultError(result);
        });
      });
    }
    if (signOutBtn) {
      signOutBtn.addEventListener('click', function () {
        if (busy) return;
        setError('');
        setBusy(true);
        logout().then(function (result) {
          if (result && result.ok) {
            signedInAs = null;
            setBusy(false);
            showSignedOutView('community.auth.signedOut');
            if (loginIdInput) { try { loginIdInput.focus(); } catch (e) { /* ignore */ } }
            return;
          }
          setBusy(false);
          showResultError(result);
        });
      });
    }
    if (retryBtn) {
      retryBtn.addEventListener('click', function () {
        checkSession();
      });
    }
    document.addEventListener('gtamap:langchange', refreshTexts);
    document.addEventListener('community:langchange', refreshTexts);

    function checkSession() {
      setChecking(true);
      if (tabsEl) tabsEl.hidden = true;
      if (authPanel) authPanel.hidden = true;
      if (signedInPanel) signedInPanel.hidden = true;
      if (retryBtn) retryBtn.hidden = true;
      setError('');
      setStatus('');
      me().then(function (result) {
        if (result && result.ok) {
          if (result.username) {
            setStatus('');
            showSignedInView(result.username);
          } else {
            showSignedOutView('');
            if (loginIdInput) { try { loginIdInput.focus(); } catch (e) { /* ignore */ } }
          }
          return;
        }
        setStatus('');
        if (result && result.network) {
          showUnavailable('community.error.network');
        } else if (result && (result.status === 404 || result.status === 405)) {
          showUnavailable('community.auth.errorUnavailable');
        } else {
          showUnavailable((result && result.messageKey) || 'community.auth.errorUnavailable');
        }
      });
    }

    applyMode(mode, false);
    checkGithub();
    checkSession();
  }

  var API = {
    API_BASE: API_BASE,
    DEFAULT_NEXT: DEFAULT_NEXT,
    EMAIL_RE: EMAIL_RE,
    USERNAME_RE: USERNAME_RE,
    text: text,
    isEmailIdentifier: isEmailIdentifier,
    validateLogin: validateLogin,
    validateRegister: validateRegister,
    login: login,
    register: register,
    me: me,
    logout: logout,
    safeNext: safeNext,
    nextFromSearch: nextFromSearch,
    currentNext: currentNext,
    go: go,
    loginUrl: loginUrl
  };
  global.GTAMAP_ACCOUNT = API;

  function boot() {
    initLoginPage();
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
  }
})(typeof window !== 'undefined' ? window : this);
