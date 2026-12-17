/* ==========================================================================
   GTAmap — SVG fallback basemap bridge / SVG 降级底图桥接
   --------------------------------------------------------------------------
   Used by the map page's WebGL-less SVG fallback (assets/js/map.js).
   Reuses window.GTamapBasemaps descriptors and its bridge-mode controller:
   6 presets, attribution, theme, localStorage memory, status/retry, keyboard
   and nine-language UI stay in one place. This module only paints the selected
   basemap as SVG <image> tiles beneath the administrative boundary paths
   inside the existing <svg class="map-svg">. The host SVG uses the same Web
   Mercator projection (EPSG:3857) in a 0 0 1000 1000 viewBox, so XYZ tiles
   placed on the [0, 1000] square line up with the projected boundaries.

   Contract:
     window.GTAMAP_SVG_BASEMAP.mount({
       host, svg, target, attributionTarget
     }) -> { destroy() }

   The selected basemap is drawn as two optional layers in descriptor order
   (base first, then reference/labels) inside one <g>, inserted right after
   the SVG background rect and before the first boundary path. All tile
   images are pointer-events:none / aria-hidden so touch, click selection and
   search keep working. Switching basemaps, errors, timeouts, offline events
   and destroy only remove this module's own <g>; the SVG boundaries and the
   rest of the map page are never touched or emptied.
   ========================================================================== */
(function (global) {
  'use strict';

  var VERSION = '1.0.0';
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var XLINK_NS = 'http://www.w3.org/1999/xlink';
  var CONTAINER_CLASS = 'gtamap-svg-bm';
  var WORLD_DEFAULT = 1000;
  /* 4x4 tiles per layer: lightweight (16 requests) yet readable at map sizes. */
  var TILE_ZOOM = 2;
  var DEFAULT_VALUE = 'streets';
  var DEFAULT_TIMEOUT_MS = 12000;

  function isElement(node) {
    if (!node) return false;
    if (node.nodeType === 1) return true;
    if (node.nodeType != null) return false;
    return !!(node.tagName || node.getAttribute);
  }

  function hasClass(el, cls) {
    if (!el) return false;
    var c = null;
    try {
      if (typeof el.getAttribute === 'function') c = el.getAttribute('class');
    } catch (e) { /* ignore */ }
    if (c == null && el.className != null) {
      c = el.className && el.className.baseVal != null ? el.className.baseVal : el.className;
    }
    if (typeof c !== 'string') return false;
    return (' ' + c.replace(/\s+/g, ' ').trim() + ' ').indexOf(' ' + cls + ' ') !== -1;
  }

  function setAttr(el, name, value) {
    if (!el || typeof el.setAttribute !== 'function') return;
    try { el.setAttribute(name, String(value)); } catch (e) { /* ignore */ }
  }

  function removeNode(node) {
    if (!node) return;
    try {
      if (node.parentNode && typeof node.parentNode.removeChild === 'function') {
        node.parentNode.removeChild(node);
        return;
      }
    } catch (e) { /* ignore */ }
    try { if (typeof node.remove === 'function') node.remove(); } catch (e2) { /* ignore */ }
  }

  function makeSvgEl(doc, tag) {
    if (!doc) return null;
    try {
      if (typeof doc.createElementNS === 'function') return doc.createElementNS(SVG_NS, tag);
    } catch (e) { /* ignore */ }
    try {
      if (typeof doc.createElement === 'function') return doc.createElement(tag);
    } catch (e2) { /* ignore */ }
    return null;
  }

  function resolveEl(value, doc) {
    if (!value) return null;
    if (typeof value === 'string') {
      var d = doc || global.document;
      if (!d) return null;
      try {
        if (typeof d.querySelector === 'function') {
          var found = d.querySelector(value);
          if (found) return found;
        }
      } catch (e) { /* ignore */ }
      try {
        if (typeof d.getElementById === 'function') return d.getElementById(value);
      } catch (e2) { /* ignore */ }
      return null;
    }
    return value;
  }

  function worldBox(svg) {
    var vb = '';
    try {
      if (svg && typeof svg.getAttribute === 'function') vb = svg.getAttribute('viewBox') || '';
    } catch (e) { /* ignore */ }
    var parts = String(vb).trim().split(/[\s,]+/);
    if (parts.length === 4) {
      var x = Number(parts[0]), y = Number(parts[1]);
      var w = Number(parts[2]), h = Number(parts[3]);
      if (isFinite(x) && isFinite(y) && w > 0 && h > 0) {
        return { x: x, y: y, w: w, h: h };
      }
    }
    return { x: 0, y: 0, w: WORLD_DEFAULT, h: WORLD_DEFAULT };
  }

  function round6(n) {
    return Math.round(n * 1e6) / 1e6;
  }

  function pickZoom(desc) {
    var min = typeof desc.minzoom === 'number' && isFinite(desc.minzoom) ? desc.minzoom : 0;
    var max = typeof desc.maxzoom === 'number' && isFinite(desc.maxzoom) ? desc.maxzoom : TILE_ZOOM;
    var z = Math.min(TILE_ZOOM, max);
    if (z < min) z = min;
    if (z < 0) z = 0;
    if (z > 20) z = 20;
    return Math.floor(z);
  }

  function buildTileUrl(template, z, x, y) {
    if (typeof template !== 'string' || !template) return '';
    return template
      .replace(/\{z\}/gi, String(z))
      .replace(/\{x\}/gi, String(x))
      .replace(/\{y\}/gi, String(y));
  }

  function setTileHref(img, url) {
    setAttr(img, 'href', url);
    /* Older engines need xlink:href; harmless alongside SVG2 href. */
    try {
      if (typeof img.setAttributeNS === 'function') {
        img.setAttributeNS(XLINK_NS, 'xlink:href', url);
      }
    } catch (e) { /* ignore */ }
  }

  /* Insert directly after the last .map-svg-bg rect and before the first
     boundary path (or any other painted child), so tiles sit below borders. */
  function insertContainer(svg, node) {
    var kids = svg.childNodes || [];
    var lastBg = -1;
    var i;
    for (i = 0; i < kids.length; i++) {
      if (isElement(kids[i]) && hasClass(kids[i], 'map-svg-bg')) lastBg = i;
    }
    var ref = null;
    if (lastBg >= 0) {
      for (i = lastBg + 1; i < kids.length; i++) {
        if (isElement(kids[i])) { ref = kids[i]; break; }
      }
    } else {
      for (i = 0; i < kids.length; i++) {
        if (isElement(kids[i])) { ref = kids[i]; break; }
      }
    }
    if (typeof svg.insertBefore === 'function') {
      svg.insertBefore(node, ref || null);
    } else if (typeof svg.appendChild === 'function') {
      svg.appendChild(node);
    }
  }

  /* Remove any stale basemap groups from this or an earlier mount. */
  function cleanContainers(node) {
    if (!node || !node.childNodes) return;
    var kids = node.childNodes;
    for (var i = kids.length - 1; i >= 0; i--) {
      var child = kids[i];
      if (!isElement(child)) continue;
      if (hasClass(child, CONTAINER_CLASS)) {
        removeNode(child);
        continue;
      }
      cleanContainers(child);
    }
  }

  function mount(opts) {
    opts = opts || {};

    var svgEl = resolveEl(opts.svg, global.document || null);
    var hostEl = resolveEl(opts.host, global.document || null);
    var targetEl = resolveEl(opts.target, global.document || null);
    var attrEl = resolveEl(opts.attributionTarget, global.document || null);
    var doc = (svgEl && svgEl.ownerDocument) || (targetEl && targetEl.ownerDocument) ||
      (attrEl && attrEl.ownerDocument) || global.document || null;

    var timeoutMs = (typeof opts.timeoutMs === 'number' && opts.timeoutMs >= 0)
      ? opts.timeoutMs : DEFAULT_TIMEOUT_MS;

    var destroyed = false;
    var controller = null;
    var tokenSeq = 0;
    var attempt = null;
    var container = null;
    var watchdog = null;
    var pendingChange = null;
    var langListenerAttached = false;
    var listenerDoc = doc || global.document || null;

    function cancelWatchdog() {
      if (watchdog !== null && watchdog !== undefined) {
        try { global.clearTimeout(watchdog); } catch (e) { /* ignore */ }
        watchdog = null;
      }
    }

    function removeContainer() {
      if (container) removeNode(container);
      container = null;
    }

    function defer(fn) {
      if (typeof global.Promise === 'function') {
        global.Promise.resolve().then(fn);
        return;
      }
      if (typeof global.setTimeout === 'function') {
        global.setTimeout(fn, 0);
        return;
      }
      try { fn(); } catch (e) { /* ignore */ }
    }

    function isOffline() {
      try {
        if (global.navigator && global.navigator.onLine === false) return true;
      } catch (e) { /* ignore */ }
      return false;
    }

    function reportFail(message) {
      if (destroyed || !controller) return;
      var msg = message || 'basemap unavailable';
      try {
        controller.setStatus(isOffline() ? 'offline' : 'error', msg);
      } catch (e) { /* ignore */ }
    }

    function dropLayer(att, layer, url) {
      if (!layer || layer.dropped) return;
      layer.dropped = true;
      removeNode(layer.group);
      if (container) {
        var alive = 0;
        for (var i = 0; i < att.layers.length; i++) {
          if (att.layers[i] && !att.layers[i].dropped) alive++;
        }
        setAttr(container, 'data-layer-count', alive);
      }
      try {
        if (global.console && typeof global.console.warn === 'function') {
          global.console.warn('[GTAMAP_SVG_BASEMAP] reference layer failed; base kept:', url || '');
        }
      } catch (e) { /* ignore */ }
    }

    function failAttempt(att, message) {
      if (destroyed || attempt !== att || att.failed) return;
      att.failed = true;
      att.ready = false;
      cancelWatchdog();
      attempt = null;
      /* Remove only our tile group; boundaries, bg rect and selection stay. */
      removeContainer();
      reportFail(message);
      try {
        if (global.console && typeof global.console.warn === 'function') {
          global.console.warn('[GTAMAP_SVG_BASEMAP] basemap hidden; SVG boundaries kept:', message || 'tile error');
        }
      } catch (e) { /* ignore */ }
    }

    function attachTileHandlers(img, att, layer) {
      if (!img || typeof img.addEventListener !== 'function') return;
      img.addEventListener('load', function () {
        if (destroyed || attempt !== att || att.failed) return;
        if (layer.dropped) return;
        layer.loaded++;
        if (layer.index === 0 && !att.ready) {
          att.ready = true;
          cancelWatchdog();
          try {
            if (controller) controller.setStatus('ready');
          } catch (e) { /* ignore */ }
        }
      });
      img.addEventListener('error', function () {
        if (destroyed || attempt !== att || att.failed) return;
        if (layer.dropped) return;
        layer.errored++;
        if (layer.index > 0) {
          /* Reference/label layer failed: keep the base layer usable. */
          dropLayer(att, layer);
          return;
        }
        /* Base layer failure matches the MapLibre path: hide the basemap,
           keep the SVG boundaries, expose Retry through the controller. */
        failAttempt(att, 'tile load failed');
      });
    }

    function startTiles(token, desc, tiles) {
      if (!svgEl || !doc) throw new Error('SVG host unavailable');
      var box = worldBox(svgEl);
      var z = pickZoom(desc);
      var n = 1 << z;
      var spanW = box.w / n;
      var spanH = box.h / n;

      var containerEl = makeSvgEl(doc, 'g');
      if (!containerEl) throw new Error('SVG elements unavailable');
      setAttr(containerEl, 'class', CONTAINER_CLASS);
      setAttr(containerEl, 'data-basemap', desc.id);
      setAttr(containerEl, 'data-tile-zoom', z);
      setAttr(containerEl, 'data-layer-count', tiles.length);
      setAttr(containerEl, 'pointer-events', 'none');
      setAttr(containerEl, 'style', 'pointer-events:none');
      setAttr(containerEl, 'aria-hidden', 'true');
      setAttr(containerEl, 'focusable', 'false');

      var seen = {};
      var layers = [];
      var att = {
        token: token,
        id: desc.id,
        layers: layers,
        ready: false,
        failed: false
      };
      var pendingHrefs = [];

      for (var li = 0; li < tiles.length; li++) {
        var tpl = tiles[li];
        var layerG = makeSvgEl(doc, 'g');
        if (!layerG) throw new Error('SVG layer element unavailable');
        var role = li === 0 ? 'base' : 'reference';
        setAttr(layerG, 'class', 'gtamap-svg-bm-layer gtamap-svg-bm-layer-' + li);
        setAttr(layerG, 'data-layer', li);
        setAttr(layerG, 'data-role', role);
        setAttr(layerG, 'pointer-events', 'none');
        setAttr(layerG, 'style', 'pointer-events:none');
        setAttr(layerG, 'aria-hidden', 'true');
        setAttr(layerG, 'focusable', 'false');
        var layer = {
          index: li,
          role: role,
          group: layerG,
          total: 0,
          loaded: 0,
          errored: 0,
          dropped: false
        };
        layers.push(layer);
        containerEl.appendChild(layerG);

        for (var ty = 0; ty < n; ty++) {
          for (var tx = 0; tx < n; tx++) {
            var url = buildTileUrl(tpl, z, tx, ty);
            if (!url || seen[url]) continue;   /* never load the same tile twice */
            seen[url] = true;
            var img = makeSvgEl(doc, 'image');
            if (!img) throw new Error('SVG image element unavailable');
            setAttr(img, 'class', 'gtamap-svg-bm-tile');
            setAttr(img, 'data-layer', li);
            setAttr(img, 'data-tile', z + '/' + tx + '/' + ty);
            setAttr(img, 'x', round6(box.x + tx * spanW));
            setAttr(img, 'y', round6(box.y + ty * spanH));
            setAttr(img, 'width', round6(spanW));
            setAttr(img, 'height', round6(spanH));
            setAttr(img, 'preserveAspectRatio', 'none');
            /* Touch/click must pass through to .map-svg-country paths. */
            setAttr(img, 'pointer-events', 'none');
            setAttr(img, 'style', 'pointer-events:none');
            setAttr(img, 'aria-hidden', 'true');
            setAttr(img, 'focusable', 'false');
            layerG.appendChild(img);
            layer.total++;
            attachTileHandlers(img, att, layer);
            pendingHrefs.push({ img: img, url: url });
          }
        }
      }

      cleanContainers(svgEl);
      insertContainer(svgEl, containerEl);
      container = containerEl;
      attempt = att;

      /* Start requests only after listeners and geometry are in place. */
      for (var k = 0; k < pendingHrefs.length; k++) {
        if (att.failed) break;
        setTileHref(pendingHrefs[k].img, pendingHrefs[k].url);
      }

      defer(function () {
        if (destroyed || attempt !== att || att.ready || att.failed) return;
        try {
          if (controller) controller.setStatus('loading');
        } catch (e) { /* ignore */ }
      });

      if (timeoutMs > 0 && !att.ready && !att.failed) {
        watchdog = global.setTimeout(function () {
          watchdog = null;
          if (destroyed || attempt !== att || att.ready || att.failed) return;
          failAttempt(att, 'timeout');
        }, timeoutMs);
      }
    }

    function handleChange(desc, meta) {
      if (destroyed) return;
      var token = ++tokenSeq;
      cancelWatchdog();
      attempt = null;
      removeContainer();

      var tiles = desc && desc.tiles && desc.tiles.length ? desc.tiles : [];
      var status = meta && meta.status;
      if (!desc || desc.id === 'none' || !tiles.length || status === 'offline') {
        /* none / offline: controller already shows its own idle/offline state.
           Only our tiles are absent; the SVG boundaries stay untouched. */
        return;
      }
      try {
        startTiles(token, desc, tiles);
      } catch (err) {
        removeContainer();
        attempt = null;
        cancelWatchdog();
        reportFail(err && err.message ? err.message : 'basemap render failed');
      }
    }

    function onChange(desc, meta) {
      if (destroyed) return;
      if (!controller) {
        pendingChange = { desc: desc, meta: meta };
        return;
      }
      handleChange(desc, meta);
    }

    function onStatus(st) {
      if (!hostEl || typeof hostEl.setAttribute !== 'function' || !st) return;
      try {
        if (st.id) hostEl.setAttribute('data-svg-basemap', st.id);
        hostEl.setAttribute('data-svg-basemap-status', st.status || 'idle');
      } catch (e) { /* ignore */ }
    }

    function onLangChange(ev) {
      if (destroyed || !controller) return;
      var lang = ev && ev.detail && ev.detail.lang ? ev.detail.lang : 'auto';
      try { controller.setLang(lang); } catch (e) { /* ignore */ }
    }

    function showUnavailable() {
      try { if (targetEl) targetEl.hidden = true; } catch (e) { /* ignore */ }
      try { if (attrEl) attrEl.hidden = true; } catch (e2) { /* ignore */ }
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      tokenSeq++;
      cancelWatchdog();
      attempt = null;
      pendingChange = null;
      removeContainer();
      if (langListenerAttached && listenerDoc) {
        try { listenerDoc.removeEventListener('gtamap:langchange', onLangChange); } catch (e) { /* ignore */ }
      }
      langListenerAttached = false;
      if (controller) {
        var c = controller;
        controller = null;
        try { c.destroy(); } catch (e2) { /* ignore */ }
      }
    }

    var instance = { destroy: destroy };

    /* Availability: without an SVG host there is nothing safe to paint. */
    if (!svgEl || !doc) return instance;

    var basemaps = global.GTamapBasemaps;
    if (!basemaps || typeof basemaps.createController !== 'function') {
      showUnavailable();
      return instance;
    }

    try {
      var initialValue = (typeof opts.value === 'string' && basemaps.get(opts.value))
        ? opts.value : DEFAULT_VALUE;
      var controllerOpts = {
        mode: 'bridge',
        target: targetEl || null,
        attributionTarget: attrEl || null,
        value: initialValue,
        theme: opts.theme || 'auto',
        lang: opts.lang || 'auto',
        storageKey: opts.storageKey,
        timeoutMs: timeoutMs,
        onChange: onChange,
        onStatus: onStatus
      };
      controller = basemaps.createController(controllerOpts);
    } catch (err) {
      controller = null;
      pendingChange = null;
      showUnavailable();
      try {
        if (global.console && typeof global.console.warn === 'function') {
          global.console.warn('[GTAMAP_SVG_BASEMAP] controller unavailable; SVG boundaries kept:', err);
        }
      } catch (e) { /* ignore */ }
      return instance;
    }

    if (targetEl) { try { targetEl.hidden = false; } catch (e3) { /* ignore */ } }
    if (attrEl) { try { attrEl.hidden = false; } catch (e4) { /* ignore */ } }

    if (listenerDoc && typeof listenerDoc.addEventListener === 'function') {
      try {
        listenerDoc.addEventListener('gtamap:langchange', onLangChange);
        langListenerAttached = true;
      } catch (e5) { /* ignore */ }
    }

    if (pendingChange) {
      var pending = pendingChange;
      pendingChange = null;
      handleChange(pending.desc, pending.meta);
    }

    return instance;
  }

  global.GTAMAP_SVG_BASEMAP = Object.freeze({
    version: VERSION,
    mount: mount
  });
})(typeof window !== 'undefined' ? window : this);
