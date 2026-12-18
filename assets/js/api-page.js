/* ==========================================================================
   GTAmap — /api 人用 API 页交互脚本
   Dedicated behaviour for api.html:
   - highlight the active contents link while scrolling
   - perform an anonymous, read-only status check against /api/community/status
   No dependencies, no Markdown fetching/rendering, no innerHTML: every
   response is written with textContent so untrusted data is never parsed as
   HTML.
   ========================================================================== */
(function () {
  'use strict';

  /* ----------------------------------------------------------------------
     固定英文文案键 / Stable English labels for shared i18n elements
     ----------------------------------------------------------------------
     Register a few page-specific keys in the in-memory English pack so the
     shared i18n auto-translator leaves these technical labels untouched while
     header/footer continue to follow the site language. The markup also keeps
     data-i18n-en fallbacks, so the page remains readable if this script fails. */
  function registerApiStrings() {
    var I = window.GTAMAP_I18N;
    if (!I || !I.packs) return false;
    var en = I.packs.en || (I.packs.en = {});
    var strings = {
      'api.nav.quickstart': 'Quick start',
      'api.nav.feedback': 'Feedback',
      'api.h.quickstart': 'Quick start',
      'api.toc.title': 'Contents'
    };
    for (var key in strings) {
      if (Object.prototype.hasOwnProperty.call(strings, key) && !Object.prototype.hasOwnProperty.call(en, key)) {
        en[key] = strings[key];
      }
    }
    return true;
  }

  if (registerApiStrings() && document.readyState !== 'loading' &&
      window.GTAMAP_I18N && typeof window.GTAMAP_I18N.apply === 'function') {
    try { window.GTAMAP_I18N.apply(); } catch (e) { /* ignore */ }
  }

  /* ----------------------------------------------------------------------
     目录高亮 / Active table-of-contents link
     ---------------------------------------------------------------------- */
  function initToc() {
    var links = Array.prototype.slice.call(document.querySelectorAll('.api-toc a[href^="#"]'));
    if (!links.length) return;

    var items = [];
    links.forEach(function (link) {
      var id = decodeURIComponent(String(link.getAttribute('href') || '').slice(1));
      var section = id ? document.getElementById(id) : null;
      if (section) items.push({ link: link, section: section });
    });
    if (!items.length) return;

    function setActive(id) {
      items.forEach(function (item) {
        var on = item.section.id === id;
        item.link.classList.toggle('is-active', on);
        if (on) item.link.setAttribute('aria-current', 'location');
        else item.link.removeAttribute('aria-current');
      });
    }

    function update() {
      var threshold = 110;
      var current = items[0];
      for (var i = 0; i < items.length; i++) {
        var top = items[i].section.getBoundingClientRect().top;
        if (top <= threshold) current = items[i];
        else break;
      }
      if (current) setActive(current.section.id);
    }

    var ticking = false;
    function schedule() {
      if (ticking) return;
      ticking = true;
      var raf = window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
      raf(function () {
        ticking = false;
        update();
      });
    }

    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    window.addEventListener('hashchange', schedule);
    items.forEach(function (item) {
      item.link.addEventListener('click', function () { setActive(item.section.id); });
    });
    update();
  }

  /* ----------------------------------------------------------------------
     部署状态检查 / Read-only deployment status check
     ---------------------------------------------------------------------- */
  function initStatusCheck() {
    var button = document.querySelector('[data-api-check-btn]');
    var output = document.getElementById('api-check-output');
    if (!button || !output) return;

    function setOutput(text) {
      output.textContent = text;
    }

    function check() {
      if (typeof window.fetch !== 'function') {
        setOutput('This browser does not provide fetch(); open /api/community/status manually to inspect the response.');
        return;
      }

      button.disabled = true;
      setOutput('Checking /api/community/status…');

      var options = {
        method: 'GET',
        credentials: 'omit',
        cache: 'no-store',
        headers: { 'Accept': 'application/json' }
      };

      var controller = null;
      var timeoutId = null;
      function clearTimer() {
        if (timeoutId !== null) {
          window.clearTimeout(timeoutId);
          timeoutId = null;
        }
      }
      function finish() {
        clearTimer();
        button.disabled = false;
      }

      if (typeof AbortController === 'function') {
        controller = new AbortController();
        options.signal = controller.signal;
        timeoutId = window.setTimeout(function () {
          timeoutId = null;
          try { controller.abort(); } catch (e) { /* ignore */ }
        }, 12000);
      }

      try {
        fetch('/api/community/status', options)
          .then(function (response) {
            clearTimer();
            return response.text().then(function (text) {
              return { response: response, text: text };
            });
          })
          .then(function (result) {
            var response = result.response;
            var text = result.text || '';
            if (response.status === 404) {
              setOutput(
                'HTTP 404 — the community API is not available on this deployment ' +
                '(for example, a static-only preview). Public discovery files remain available.\n' +
                'Read /api/community/status on a deployment with Functions enabled.'
              );
              return;
            }

            var parsed = null;
            try { parsed = JSON.parse(text); } catch (e) { parsed = null; }

            if (!response.ok) {
              var detail = '';
              if (parsed && typeof parsed === 'object') {
                if (parsed.error) detail += ' · ' + String(parsed.error);
                if (parsed.message) detail += '\n' + String(parsed.message);
              } else if (text) {
                detail += '\n' + text.slice(0, 400);
              }
              setOutput('HTTP ' + response.status + detail);
              return;
            }

            if (parsed && typeof parsed === 'object') {
              setOutput(JSON.stringify(parsed, null, 2));
            } else {
              setOutput('Response was not JSON:\n' + (text ? text.slice(0, 400) : '(empty body)'));
            }
          })
          .catch(function (error) {
            clearTimer();
            var message = error && error.name === 'AbortError'
              ? 'Request timed out after 12 seconds.'
              : 'Request failed: ' + (error && error.message ? error.message : String(error));
            setOutput(message);
          })
          .then(finish);
      } catch (error) {
        finish();
        setOutput('Request failed: ' + (error && error.message ? error.message : String(error)));
      }
    }

    button.addEventListener('click', check);
  }

  function boot() {
    initToc();
    initStatusCheck();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
