// Regression test for assets/js/svg-basemap.js (SVG fallback basemap bridge)
// Run from the repository root with: node scripts/svg_basemap_test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(here, '..');
const MODULE_PATH = path.join(site, 'assets/js/svg-basemap.js');
const BASEMAPS_PATH = path.join(site, 'assets/js/basemaps.js');
const MODULE_CODE = fs.readFileSync(MODULE_PATH, 'utf8');
const BASEMAPS_CODE = fs.readFileSync(BASEMAPS_PATH, 'utf8');
const SVG_NS = 'http://www.w3.org/2000/svg';

/* --------------------------------------------------------------------------
   Tiny DOM sufficient for basemaps.js controller + svg-basemap.js
   -------------------------------------------------------------------------- */
function tokenizeClass(value) {
  return String(value || '').split(/\s+/).filter(Boolean);
}

class FakeClassList {
  constructor(el) { this.el = el; }
  contains(c) { return tokenizeClass(this.el.getAttribute('class')).includes(c); }
  add(c) {
    const list = tokenizeClass(this.el.getAttribute('class'));
    if (!list.includes(c)) list.push(c);
    this.el.setAttribute('class', list.join(' '));
  }
  remove(c) {
    const list = tokenizeClass(this.el.getAttribute('class')).filter((x) => x !== c);
    this.el.setAttribute('class', list.join(' '));
  }
  toggle(c, force) {
    const has = this.contains(c);
    const next = force === undefined ? !has : !!force;
    if (next) this.add(c); else this.remove(c);
    return next;
  }
}

function matchSimpleSelector(el, selector) {
  let s = String(selector || '').trim();
  if (!s) return false;
  const mTag = s.match(/^([a-zA-Z][\w-]*)/);
  if (mTag) {
    if (String(el.tagName || '').toLowerCase() !== mTag[1].toLowerCase()) return false;
    s = s.slice(mTag[0].length);
  }
  while (s.length) {
    if (s[0] === '.') {
      const m = s.match(/^\.([\w-]+)/);
      if (!m || !el.classList.contains(m[1])) return false;
      s = s.slice(m[0].length);
    } else if (s[0] === '#') {
      const m = s.match(/^#([\w-]+)/);
      if (!m || el.getAttribute('id') !== m[1]) return false;
      s = s.slice(m[0].length);
    } else if (s[0] === '[') {
      const close = s.indexOf(']');
      if (close < 0) return false;
      const inner = s.slice(1, close);
      const eq = inner.indexOf('=');
      if (eq < 0) {
        if (!el.hasAttribute(inner)) return false;
      } else {
        const name = inner.slice(0, eq).trim();
        const value = inner.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
        if (String(el.getAttribute(name)) !== value) return false;
      }
      s = s.slice(close + 1);
    } else {
      return false;
    }
  }
  return true;
}

class FakeElement {
  constructor(doc, tag, ns) {
    this.ownerDocument = doc;
    this.nodeType = 1;
    this.tagName = tag;
    this.nodeName = tag;
    this.namespaceURI = ns || null;
    this.attrs = {};
    this.attrsNS = {};
    this.childNodes = [];
    this.parentNode = null;
    this._listeners = {};
    this.classList = new FakeClassList(this);
    this.hidden = false;
    this.textContent = '';
    this.innerHTML = '';
    this.title = '';
    this.tabIndex = 0;
    this.type = '';
    this.disabled = false;
  }
  get id() { return this.attrs.id || ''; }
  set id(v) { this.attrs.id = String(v); }
  get className() { return this.attrs.class || ''; }
  set className(v) { this.attrs.class = String(v); }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
  get nextSibling() {
    if (!this.parentNode) return null;
    const i = this.parentNode.childNodes.indexOf(this);
    return i < 0 ? null : (this.parentNode.childNodes[i + 1] || null);
  }
  get previousSibling() {
    if (!this.parentNode) return null;
    const i = this.parentNode.childNodes.indexOf(this);
    return i <= 0 ? null : this.parentNode.childNodes[i - 1];
  }
  hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name); }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  getAttribute(name) { return this.hasAttribute(name) ? this.attrs[name] : null; }
  setAttributeNS(ns, qname, value) {
    this.attrsNS[qname] = String(value);
    const local = qname.indexOf(':') >= 0 ? qname.split(':')[1] : qname;
    if (local === 'href') this.attrs['xlink:href'] = String(value);
  }
  getAttributeNS(ns, local) {
    for (const key of Object.keys(this.attrsNS)) {
      if (key === local || key.endsWith(':' + local)) return this.attrsNS[key];
    }
    return null;
  }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    this.childNodes.push(child);
    child.parentNode = this;
    return child;
  }
  insertBefore(child, ref) {
    if (!ref) return this.appendChild(child);
    if (child.parentNode) child.parentNode.removeChild(child);
    const idx = this.childNodes.indexOf(ref);
    if (idx < 0) throw new Error('insertBefore reference not a child');
    this.childNodes.splice(idx, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild(child) {
    const idx = this.childNodes.indexOf(child);
    if (idx < 0) throw new Error('removeChild node not a child');
    this.childNodes.splice(idx, 1);
    child.parentNode = null;
    return child;
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  addEventListener(type, fn) {
    if (!this._listeners[type]) this._listeners[type] = [];
    this._listeners[type].push(fn);
  }
  removeEventListener(type, fn) {
    const list = this._listeners[type];
    if (!list) return;
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  }
  dispatchEvent(ev) {
    if (!ev) ev = {};
    if (typeof ev === 'string') ev = { type: ev };
    if (!ev.type) return true;
    if (!ev.target) ev.target = this;
    ev.currentTarget = this;
    if (typeof ev.preventDefault !== 'function') {
      ev.preventDefault = function () { ev.defaultPrevented = true; };
    }
    const list = (this._listeners[ev.type] || []).slice();
    for (const fn of list) fn.call(this, ev);
    const prop = this['on' + ev.type];
    if (typeof prop === 'function') prop.call(this, ev);
    return !ev.defaultPrevented;
  }
  click() { this.dispatchEvent({ type: 'click' }); }
  focus() { this.ownerDocument.activeElement = this; }
  _descendants(out) {
    for (const child of this.childNodes) {
      if (child.nodeType === 1) {
        out.push(child);
        child._descendants(out);
      }
    }
  }
  querySelectorAll(selector) {
    const all = [];
    this._descendants(all);
    return all.filter((el) => matchSimpleSelector(el, selector));
  }
  querySelector(selector) {
    const all = this.querySelectorAll(selector);
    return all.length ? all[0] : null;
  }
}

class FakeDocument {
  constructor(lang) {
    this._listeners = {};
    this.documentElement = new FakeElement(this, 'html');
    this.documentElement.setAttribute('lang', lang || 'en');
    this.body = new FakeElement(this, 'body');
    this.activeElement = null;
    this.readyState = 'complete';
  }
  createElement(tag) { return new FakeElement(this, tag); }
  createElementNS(ns, tag) { return new FakeElement(this, tag, ns); }
  getElementById(id) {
    const all = [];
    this.body._descendants(all);
    for (const el of all) if (el.getAttribute('id') === id) return el;
    return null;
  }
  querySelector(selector) { return this.body.querySelector(selector); }
  querySelectorAll(selector) { return this.body.querySelectorAll(selector); }
  addEventListener(type, fn) {
    if (!this._listeners[type]) this._listeners[type] = [];
    this._listeners[type].push(fn);
  }
  removeEventListener(type, fn) {
    const list = this._listeners[type];
    if (!list) return;
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  }
  dispatchEvent(ev) {
    if (!ev) ev = {};
    if (typeof ev === 'string') ev = { type: ev };
    if (!ev.type) return true;
    if (!ev.target) ev.target = this;
    if (typeof ev.preventDefault !== 'function') {
      ev.preventDefault = function () { ev.defaultPrevented = true; };
    }
    const list = (this._listeners[ev.type] || []).slice();
    for (const fn of list) fn.call(this, ev);
    return !ev.defaultPrevented;
  }
}

function makeStorage(seed) {
  const data = Object.assign({}, seed || {});
  return {
    _data: data,
    getItem(k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
    setItem(k, v) { data[k] = String(v); },
    removeItem(k) { delete data[k]; },
    clear() { for (const k of Object.keys(data)) delete data[k]; }
  };
}

function createEnv(opts = {}) {
  const doc = new FakeDocument(opts.lang || 'en');
  const storage = makeStorage(opts.storage);
  const winListeners = {};
  const logs = { warn: [], error: [], log: [] };
  const fakeConsole = {
    warn(...args) { logs.warn.push(args.map(String).join(' ')); },
    error(...args) { logs.error.push(args.map(String).join(' ')); },
    log(...args) { logs.log.push(args.map(String).join(' ')); }
  };
  const navigator = { onLine: opts.onLine !== false, language: opts.navLang || 'en-US' };
  const matchMedia = () => ({
    matches: false,
    media: '(prefers-color-scheme: dark)',
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {}
  });
  const sandbox = {
    document: doc,
    navigator,
    localStorage: storage,
    console: fakeConsole,
    setTimeout,
    clearTimeout,
    Promise,
    matchMedia,
    addEventListener(type, fn) {
      if (!winListeners[type]) winListeners[type] = [];
      winListeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      const list = winListeners[type];
      if (!list) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  if (opts.i18nLang) sandbox.GTAMAP_I18N = { getLang: () => opts.i18nLang };
  vm.createContext(sandbox);
  if (!opts.skipBasemaps) {
    vm.runInContext(BASEMAPS_CODE, sandbox, { filename: BASEMAPS_PATH });
  }
  vm.runInContext(MODULE_CODE, sandbox, { filename: MODULE_PATH });
  return {
    sandbox,
    doc,
    storage,
    navigator,
    logs,
    dispatchWindow(type, ev) {
      const list = (winListeners[type] || []).slice();
      const event = ev || { type };
      for (const fn of list) fn.call(sandbox, event);
    },
    windowListenerCount(type) { return (winListeners[type] || []).length; }
  };
}

function makeSvgFixture(env, opts = {}) {
  const doc = env.doc;
  const shell = doc.createElement('div');
  shell.id = 'map-shell';
  const host = doc.createElement('div');
  host.id = 'map-svg-fallback';
  host.className = 'map-svg-fallback';
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'map-svg');
  if (opts.viewBox !== null) svg.setAttribute('viewBox', opts.viewBox || '0 0 1000 1000');
  svg.setAttribute('preserveAspectRatio', 'xMidYMid slice');
  svg.setAttribute('role', 'img');

  const bg = doc.createElementNS(SVG_NS, 'rect');
  bg.setAttribute('class', 'map-svg-bg');
  bg.setAttribute('x', '0');
  bg.setAttribute('y', '0');
  bg.setAttribute('width', '1000');
  bg.setAttribute('height', '1000');
  const p1 = doc.createElementNS(SVG_NS, 'path');
  p1.setAttribute('class', 'map-svg-country');
  p1.setAttribute('data-idx', '0');
  p1.setAttribute('d', 'M10 10 L20 20 Z');
  const p2 = doc.createElementNS(SVG_NS, 'path');
  p2.setAttribute('class', 'map-svg-country is-selected');
  p2.setAttribute('data-idx', '1');
  p2.setAttribute('d', 'M30 30 L40 40 Z');
  svg.appendChild(bg);
  svg.appendChild(p1);
  svg.appendChild(p2);

  host.appendChild(svg);
  shell.appendChild(host);

  let target = null;
  let attr = null;
  if (opts.target !== false) {
    target = doc.createElement('div');
    target.id = 'map-basemap-ui';
    target.setAttribute('role', 'group');
    target.hidden = false;
    shell.appendChild(target);
  }
  if (opts.attr !== false) {
    attr = doc.createElement('div');
    attr.id = 'map-basemap-attribution';
    attr.hidden = false;
    shell.appendChild(attr);
  }
  doc.body.appendChild(shell);
  return { shell, host, svg, bg, p1, p2, target, attr };
}

/* --------------------------------------------------------------------------
   Test helpers
   -------------------------------------------------------------------------- */
function domQuery(dom, sel) { return dom.svg.querySelectorAll(sel); }
function tiles(dom) { return domQuery(dom, '.gtamap-svg-bm-tile'); }
function layers(dom) { return domQuery(dom, '.gtamap-svg-bm-layer'); }
function container(dom) { return domQuery(dom, '.gtamap-svg-bm')[0] || null; }
function root(dom) { return dom.target ? dom.target.querySelector('.gtamap-bm') : null; }
function statusEl(dom) {
  const r = root(dom);
  return r ? r.querySelector('.gtamap-bm-status') : null;
}
function labelEl(dom) {
  const r = root(dom);
  return r ? r.querySelector('.gtamap-bm-label') : null;
}
function buttons(dom) {
  return dom.target ? dom.target.querySelectorAll('.gtamap-bm-btn') : [];
}
function btn(dom, id) {
  return buttons(dom).find((b) => b.getAttribute('data-gtamap-basemap') === id) || null;
}
function retryEl(dom) {
  return dom.attr ? dom.attr.querySelector('.gtamap-bm-retry') : null;
}
function creditEl(dom) {
  return dom.attr ? dom.attr.querySelector('.gtamap-bm-credit') : null;
}
function parseTileData(img) {
  const [z, x, y] = String(img.getAttribute('data-tile') || '').split('/').map(Number);
  return { z, x, y };
}
function hrefOf(img) {
  return img.getAttribute('href') || img.getAttribute('xlink:href') || '';
}
function expectedUrls(env, id) {
  const desc = env.sandbox.GTamapBasemaps.get(id);
  const z = 2;
  const n = 1 << z;
  const sets = [];
  for (let li = 0; li < desc.tiles.length; li++) {
    const tpl = String(desc.tiles[li]);
    const urls = [];
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        urls.push(tpl.replace(/\{z\}/g, String(z)).replace(/\{x\}/g, String(x)).replace(/\{y\}/g, String(y)));
      }
    }
    sets.push(urls);
  }
  return { desc, sets };
}
function fire(img, type) { img.dispatchEvent({ type }); }
function flush() { return new Promise((resolve) => setTimeout(resolve, 0)); }
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function defaultKey() { return 'gtamap-basemap-v1'; }
function assertNear(actual, expected, eps = 1e-6, msg = '') {
  assert.ok(Math.abs(actual - expected) <= eps,
    `${msg} expected ${expected} got ${actual} (diff ${Math.abs(actual - expected)})`);
}

const results = [];
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    results.push({ name, ok: true });
    console.log('ok - ' + name);
  } catch (err) {
    failed++;
    results.push({ name, ok: false, error: String(err && err.stack ? err.stack : err) });
    console.log('not ok - ' + name);
    console.log(String(err && err.stack ? err.stack : err).split('\n').slice(0, 6).join('\n'));
  }
}

/* --------------------------------------------------------------------------
   Tests
   -------------------------------------------------------------------------- */
await test('contract: module exposes frozen mount returning destroy instance', async () => {
  const env = createEnv();
  const mod = env.sandbox.GTAMAP_SVG_BASEMAP;
  assert.equal(typeof mod, 'object');
  assert.equal(Object.isFrozen(mod), true);
  assert.equal(typeof mod.mount, 'function');
  assert.equal(typeof mod.version, 'string');
  assert.ok(mod.version.length > 0);

  const dom = makeSvgFixture(env);
  const beforeChildren = dom.svg.childNodes.slice();
  const inst = mod.mount({ host: dom.host, svg: dom.svg, target: dom.target, attributionTarget: dom.attr });
  assert.equal(typeof inst.destroy, 'function');
  await flush();

  assert.ok(root(dom), 'controller UI should be mounted inside target');
  assert.equal(buttons(dom).length, 6, 'six basemap choices');
  const ids = buttons(dom).map((b) => b.getAttribute('data-gtamap-basemap'));
  assert.deepEqual(ids, ['light', 'dark', 'streets', 'terrain', 'imagery', 'none']);
  assert.equal(dom.svg.getAttribute('viewBox'), '0 0 1000 1000');
  assert.equal(dom.svg.getAttribute('preserveAspectRatio'), 'xMidYMid slice');
  assert.equal(dom.p1.parentNode, dom.svg);
  assert.equal(dom.p2.parentNode, dom.svg);
  assert.equal(beforeChildren.includes(dom.p1), true);
  assert.equal(dom.p1.getAttribute('d'), 'M10 10 L20 20 Z');
  assert.equal(dom.svg.querySelectorAll('.map-svg-country').length, 2);
  assert.equal(env.windowListenerCount('offline'), 1);
  assert.equal(env.windowListenerCount('online'), 1);

  inst.destroy();
  inst.destroy();
  assert.equal(container(dom), null);
  assert.equal(root(dom), null);
  assert.equal(env.windowListenerCount('offline'), 0);
  assert.equal(env.windowListenerCount('online'), 0);
});

await test('default streets basemap: 16 XYZ tiles under boundaries, loading -> ready, attribution', async () => {
  const env = createEnv();
  const dom = makeSvgFixture(env);
  const inst = env.sandbox.GTAMAP_SVG_BASEMAP.mount({
    host: dom.host, svg: dom.svg, target: dom.target, attributionTarget: dom.attr
  });
  await flush();

  const cont = container(dom);
  assert.ok(cont, 'basemap group present');
  assert.equal(cont.parentNode, dom.svg);
  /* Inserted after .map-svg-bg and before boundary paths. */
  assert.equal(dom.svg.childNodes[0], dom.bg);
  assert.equal(dom.svg.childNodes[1], cont);
  assert.equal(dom.svg.childNodes[2], dom.p1);
  assert.equal(dom.svg.childNodes[3], dom.p2);
  assert.equal(dom.svg.childNodes.length, 4);
  assert.equal(cont.getAttribute('pointer-events'), 'none');
  assert.equal(cont.getAttribute('aria-hidden'), 'true');
  assert.equal(cont.getAttribute('data-basemap'), 'streets');

  /* status starts loading while tile images are still in flight */
  assert.equal(root(dom).getAttribute('data-status'), 'loading');
  assert.equal(statusEl(dom).hidden, false);
  assert.equal(statusEl(dom).textContent, 'Loading basemap\u2026');
  assert.equal(statusEl(dom).getAttribute('data-kind'), 'loading');
  assert.equal(retryEl(dom).hidden, true);
  assert.equal(dom.host.getAttribute('data-svg-basemap-status'), 'loading');

  const imgs = tiles(dom);
  assert.equal(imgs.length, 16);
  assert.equal(layers(dom).length, 1);
  assert.equal(layers(dom)[0].getAttribute('data-role'), 'base');
  assert.equal(layers(dom)[0].getAttribute('data-layer'), '0');

  const exp = expectedUrls(env, 'streets');
  const seen = new Map();
  for (const img of imgs) {
    const { z, x, y } = parseTileData(img);
    assert.equal(z, 2);
    assert.ok(x >= 0 && x < 4 && y >= 0 && y < 4);
    const key = z + '/' + x + '/' + y;
    assert.equal(seen.has(key), false, 'no duplicate tile coordinate');
    seen.set(key, img);
    assert.equal(hrefOf(img), exp.sets[0][y * 4 + x], 'Esri {z}/{y}/{x} URL substitution');
    assert.equal(img.getAttribute('x'), String(x * 250));
    assert.equal(img.getAttribute('y'), String(y * 250));
    assert.equal(img.getAttribute('width'), '250');
    assert.equal(img.getAttribute('height'), '250');
    assert.equal(img.getAttribute('preserveAspectRatio'), 'none');
    assert.equal(img.getAttribute('pointer-events'), 'none');
    assert.equal(img.getAttribute('aria-hidden'), 'true');
    assert.equal(img.getAttribute('data-layer'), '0');
  }
  assert.equal(seen.size, 16);
  const urls = imgs.map(hrefOf);
  assert.equal(new Set(urls).size, 16, 'tile URLs loaded once each');
  assert.deepEqual(urls.slice().sort(), exp.sets[0].slice().sort());
  /* exact 0..1000 coverage: 4 columns x 4 rows of 250 units */
  const sumW = imgs.filter((i) => parseTileData(i).y === 0).reduce((n, i) => n + Number(i.getAttribute('width')), 0);
  const sumH = imgs.filter((i) => parseTileData(i).x === 0).reduce((n, i) => n + Number(i.getAttribute('height')), 0);
  assert.equal(sumW, 1000);
  assert.equal(sumH, 1000);

  const credit = creditEl(dom);
  assert.ok(credit);
  assert.ok(String(credit.innerHTML).includes('OpenStreetMap'));
  assert.ok(String(credit.innerHTML).includes('Esri'));

  fire(imgs[0], 'load');
  assert.equal(root(dom).getAttribute('data-status'), 'ready');
  assert.equal(statusEl(dom).hidden, true);
  assert.equal(statusEl(dom).textContent, '');
  assert.equal(retryEl(dom).hidden, true);
  assert.equal(dom.host.getAttribute('data-svg-basemap-status'), 'ready');

  inst.destroy();
});

await test('light and dark use Base + Reference layers in order without duplicates', async () => {
  const env = createEnv();
  const dom = makeSvgFixture(env);
  const inst = env.sandbox.GTAMAP_SVG_BASEMAP.mount({
    host: dom.host, svg: dom.svg, target: dom.target, attributionTarget: dom.attr
  });
  await flush();

  for (const id of ['light', 'dark']) {
    const previous = container(dom);
    btn(dom, id).click();
    await flush();
    const cont = container(dom);
    assert.ok(cont);
    assert.equal(cont.getAttribute('data-basemap'), id);
    if (previous) assert.notEqual(cont, previous);
    if (previous) assert.equal(dom.svg.childNodes.includes(previous), false);

    const exp = expectedUrls(env, id);
    assert.equal(exp.sets.length, 2, id + ' has base + reference descriptors');
    const lgs = layers(dom);
    assert.equal(lgs.length, 2);
    assert.equal(lgs[0].getAttribute('data-role'), 'base');
    assert.equal(lgs[1].getAttribute('data-role'), 'reference');
    assert.equal(cont.childNodes[0], lgs[0]);
    assert.equal(cont.childNodes[1], lgs[1]);
    assert.equal(cont.getAttribute('data-layer-count'), '2');

    const imgs = tiles(dom);
    assert.equal(imgs.length, 32);
    const base = imgs.filter((i) => i.getAttribute('data-layer') === '0');
    const ref = imgs.filter((i) => i.getAttribute('data-layer') === '1');
    assert.equal(base.length, 16);
    assert.equal(ref.length, 16);
    assert.deepEqual(Array.from(base, hrefOf).sort(), exp.sets[0].slice().sort());
    assert.deepEqual(Array.from(ref, hrefOf).sort(), exp.sets[1].slice().sort());
    assert.ok(exp.sets[0].every((u) => u.includes('_Base')));
    assert.ok(exp.sets[1].every((u) => u.includes('_Reference')));
    /* base layer group precedes reference layer group: Reference paints on top
       of Base, and both stay beneath the boundary paths. */
    assert.equal(lgs[0].parentNode.childNodes.indexOf(lgs[0]), 0);
    assert.equal(lgs[0].parentNode.childNodes.indexOf(lgs[1]), 1);
    assert.equal(dom.svg.childNodes.indexOf(cont) < dom.svg.childNodes.indexOf(dom.p1), true);
    const urls = imgs.map(hrefOf);
    assert.equal(new Set(urls).size, 32, 'base and reference tiles never duplicated');
    assert.equal(cont.getAttribute('data-basemap'), id);
    assert.ok(String(creditEl(dom).innerHTML).includes('Esri'));

    const firstBase = base[0];
    fire(firstBase, 'load');
    assert.equal(root(dom).getAttribute('data-status'), 'ready');
  }

  inst.destroy();
});

await test('six presets reuse descriptors; repeated selection and language change do not reload tiles', async () => {
  const env = createEnv();
  const dom = makeSvgFixture(env);
  const inst = env.sandbox.GTAMAP_SVG_BASEMAP.mount({
    host: dom.host, svg: dom.svg, target: dom.target, attributionTarget: dom.attr
  });
  await flush();

  /* Same active preset click must not rebuild/reload. */
  const contBefore = container(dom);
  const imgsBefore = tiles(dom);
  btn(dom, 'streets').click();
  await flush();
  assert.equal(container(dom), contBefore);
  assert.deepEqual(tiles(dom), imgsBefore);
  assert.equal(tiles(dom).length, 16);

  /* Language change updates texts only, never tiles. */
  env.doc.dispatchEvent({ type: 'gtamap:langchange', detail: { lang: 'ja' } });
  await flush();
  assert.equal(container(dom), contBefore);
  assert.deepEqual(tiles(dom), imgsBefore);
  env.doc.dispatchEvent({ type: 'gtamap:langchange', detail: { lang: 'en' } });
  await flush();

  const visited = [];
  for (const id of ['light', 'dark', 'streets', 'terrain', 'imagery', 'none']) {
    const b = btn(dom, id);
    assert.ok(b, 'button for ' + id);
    b.click();
    await flush();
    visited.push(id);
    assert.equal(root(dom).getAttribute('data-active'), id);
    assert.equal(b.getAttribute('aria-checked'), 'true');
    for (const other of buttons(dom)) {
      assert.equal(other.getAttribute('aria-checked'), other === b ? 'true' : 'false');
    }

    if (id === 'none') {
      assert.equal(container(dom), null);
      assert.equal(tiles(dom).length, 0);
      assert.equal(root(dom).getAttribute('data-status'), 'idle');
      const attribInner = dom.attr.querySelector('.gtamap-bm-attrib');
      assert.ok(attribInner);
      assert.equal(attribInner.hidden, true);
      assert.equal(String(creditEl(dom).innerHTML), '');
      assert.equal(dom.p1.parentNode, dom.svg);
      assert.equal(dom.p2.parentNode, dom.svg);
      assert.equal(dom.svg.querySelectorAll('.map-svg-country').length, 2);
      continue;
    }

    const exp = expectedUrls(env, id);
    const cont = container(dom);
    assert.ok(cont);
    assert.equal(cont.getAttribute('data-basemap'), id);
    assert.equal(cont.getAttribute('data-layer-count'), String(exp.sets.length));
    const expectedCount = exp.sets.length * 16;
    const imgs = tiles(dom);
    assert.equal(imgs.length, expectedCount);
    const actualUrls = imgs.map(hrefOf).sort();
    const wantedUrls = exp.sets.flat().sort();
    assert.deepEqual(actualUrls, wantedUrls, id + ' URLs match descriptor templates');
    assert.equal(new Set(actualUrls).size, expectedCount, id + ' loads each URL once');
    assert.ok(String(creditEl(dom).innerHTML).includes('Esri'));
    assert.equal(dom.attr.hidden, false);
  }
  assert.deepEqual(visited, ['light', 'dark', 'streets', 'terrain', 'imagery', 'none']);

  inst.destroy();
});

await test('switching races: stale tile load/error events cannot corrupt the new preset', async () => {
  const env = createEnv();
  const dom = makeSvgFixture(env);
  const inst = env.sandbox.GTAMAP_SVG_BASEMAP.mount({
    host: dom.host, svg: dom.svg, target: dom.target, attributionTarget: dom.attr
  });
  await flush();
  const oldStreetTile = tiles(dom)[0];
  const oldContainer = container(dom);

  btn(dom, 'light').click();
  await flush();
  assert.equal(tiles(dom).length, 32);
  assert.equal(dom.svg.childNodes.includes(oldContainer), false);

  /* stale error from the old Streets attempt must be ignored */
  fire(oldStreetTile, 'error');
  assert.equal(root(dom).getAttribute('data-status'), 'loading');
  assert.equal(container(dom).getAttribute('data-basemap'), 'light');
  assert.equal(tiles(dom).length, 32);

  const firstLightTile = tiles(dom)[0];
  fire(firstLightTile, 'load');
  assert.equal(root(dom).getAttribute('data-status'), 'ready');

  /* fast switch light -> terrain; stale light events arrive mid-flight */
  btn(dom, 'terrain').click();
  await flush();
  assert.equal(container(dom).getAttribute('data-basemap'), 'terrain');
  assert.equal(tiles(dom).length, 16);
  fire(firstLightTile, 'load');
  fire(firstLightTile, 'error');
  assert.equal(root(dom).getAttribute('data-status'), 'loading');
  assert.equal(container(dom).getAttribute('data-basemap'), 'terrain');
  const terrainTile = tiles(dom)[0];
  fire(terrainTile, 'load');
  assert.equal(root(dom).getAttribute('data-status'), 'ready');

  /* switching to imagery and immediately destroying: late events are safe */
  btn(dom, 'imagery').click();
  await flush();
  const imageryTile = tiles(dom)[0];
  inst.destroy();
  assert.doesNotThrow(() => { fire(imageryTile, 'load'); fire(imageryTile, 'error'); });
  assert.equal(container(dom), null);
  assert.equal(dom.p1.parentNode, dom.svg);
  assert.equal(dom.p2.parentNode, dom.svg);
});

await test('base tile error hides basemap, keeps SVG boundaries/attribution, retry reloads', async () => {
  const env = createEnv();
  const dom = makeSvgFixture(env);
  const inst = env.sandbox.GTAMAP_SVG_BASEMAP.mount({
    host: dom.host, svg: dom.svg, target: dom.target, attributionTarget: dom.attr
  });
  await flush();
  assert.equal(tiles(dom).length, 16);
  const failedImg = tiles(dom)[0];

  fire(failedImg, 'error');
  assert.equal(container(dom), null, 'broken basemap tiles removed');
  assert.equal(dom.svg.childNodes.length, 3);
  assert.equal(dom.svg.childNodes[0], dom.bg);
  assert.equal(dom.svg.childNodes[1], dom.p1);
  assert.equal(dom.svg.childNodes[2], dom.p2);
  assert.equal(dom.p1.getAttribute('d'), 'M10 10 L20 20 Z');
  assert.equal(dom.p2.classList.contains('is-selected'), true);
  assert.equal(dom.svg.querySelectorAll('.map-svg-country').length, 2);
  assert.equal(dom.svg.getAttribute('viewBox'), '0 0 1000 1000');
  assert.equal(dom.host.hidden, false);
  assert.equal(root(dom).getAttribute('data-status'), 'error');
  assert.equal(statusEl(dom).hidden, false);
  assert.equal(statusEl(dom).textContent, 'Basemap unavailable; hidden.');
  assert.equal(statusEl(dom).getAttribute('data-kind'), 'error');
  assert.equal(retryEl(dom).hidden, false);
  assert.equal(dom.attr.hidden, false);
  assert.ok(String(creditEl(dom).innerHTML).includes('Esri'), 'attribution stays visible during error');

  /* stale events on removed images stay ignored */
  fire(failedImg, 'load');
  fire(failedImg, 'error');
  assert.equal(container(dom), null);
  assert.equal(root(dom).getAttribute('data-status'), 'error');

  /* Retry builds fresh images and recovers */
  retryEl(dom).click();
  await flush();
  assert.equal(tiles(dom).length, 16);
  assert.equal(root(dom).getAttribute('data-status'), 'loading');
  assert.equal(statusEl(dom).textContent, 'Loading basemap\u2026');
  const freshTile = tiles(dom)[0];
  assert.notEqual(freshTile, failedImg);
  fire(failedImg, 'error'); /* stale error from previous attempt */
  assert.equal(root(dom).getAttribute('data-status'), 'loading');
  fire(freshTile, 'load');
  assert.equal(root(dom).getAttribute('data-status'), 'ready');
  assert.equal(statusEl(dom).hidden, true);
  assert.equal(retryEl(dom).hidden, true);
  assert.equal(tiles(dom).length, 16);
  assert.equal(dom.svg.querySelectorAll('.map-svg-country').length, 2);

  inst.destroy();
});

await test('reference layer error drops only labels; base layer stays ready', async () => {
  const env = createEnv();
  const dom = makeSvgFixture(env);
  const inst = env.sandbox.GTAMAP_SVG_BASEMAP.mount({
    host: dom.host, svg: dom.svg, target: dom.target, attributionTarget: dom.attr
  });
  await flush();
  btn(dom, 'light').click();
  await flush();
  assert.equal(tiles(dom).length, 32);

  const refTile = tiles(dom).find((i) => i.getAttribute('data-layer') === '1');
  const baseTiles = tiles(dom).filter((i) => i.getAttribute('data-layer') === '0');
  assert.ok(refTile);
  fire(refTile, 'error');
  /* reference layer group removed while base (16) stays; status still loading */
  assert.equal(layers(dom).length, 1);
  assert.equal(tiles(dom).length, 16);
  assert.ok(tiles(dom).every((i) => i.getAttribute('data-layer') === '0'));
  assert.equal(container(dom).getAttribute('data-layer-count'), '1');
  assert.equal(root(dom).getAttribute('data-status'), 'loading');
  assert.equal(retryEl(dom).hidden, true);
  assert.equal(dom.p1.parentNode, dom.svg);

  fire(baseTiles[0], 'load');
  assert.equal(root(dom).getAttribute('data-status'), 'ready');
  assert.equal(tiles(dom).length, 16);
  fire(refTile, 'error');
  assert.equal(root(dom).getAttribute('data-status'), 'ready');
  assert.equal(tiles(dom).length, 16);

  /* after ready: dark reference failure keeps dark base ready */
  btn(dom, 'dark').click();
  await flush();
  const darkBase = tiles(dom).find((i) => i.getAttribute('data-layer') === '0');
  const darkRef = tiles(dom).find((i) => i.getAttribute('data-layer') === '1');
  fire(darkBase, 'load');
  assert.equal(root(dom).getAttribute('data-status'), 'ready');
  fire(darkRef, 'error');
  assert.equal(root(dom).getAttribute('data-status'), 'ready');
  assert.equal(statusEl(dom).hidden, true);
  assert.equal(retryEl(dom).hidden, true);
  assert.equal(tiles(dom).length, 16);
  assert.equal(dom.p1.parentNode, dom.svg);
  assert.ok(String(creditEl(dom).innerHTML).includes('Esri'));

  inst.destroy();
});

await test('timeout without tile loads degrades to error and keeps SVG; retry works', async () => {
  const env = createEnv();
  const dom = makeSvgFixture(env);
  const inst = env.sandbox.GTAMAP_SVG_BASEMAP.mount({
    host: dom.host, svg: dom.svg, target: dom.target, attributionTarget: dom.attr,
    timeoutMs: 25
  });
  await flush();
  assert.equal(root(dom).getAttribute('data-status'), 'loading');
  await sleep(70);
  assert.equal(root(dom).getAttribute('data-status'), 'error');
  assert.equal(container(dom), null);
  assert.equal(dom.svg.childNodes.length, 3);
  assert.equal(dom.p1.parentNode, dom.svg);
  assert.equal(dom.p2.parentNode, dom.svg);
  assert.equal(retryEl(dom).hidden, false);
  assert.equal(statusEl(dom).textContent, 'Basemap unavailable; hidden.');

  retryEl(dom).click();
  await flush();
  assert.equal(tiles(dom).length, 16);
  assert.equal(root(dom).getAttribute('data-status'), 'loading');
  fire(tiles(dom)[0], 'load');
  assert.equal(root(dom).getAttribute('data-status'), 'ready');
  assert.equal(retryEl(dom).hidden, true);
  assert.equal(dom.p1.parentNode, dom.svg);

  inst.destroy();
});

await test('offline start/offline event/online recovery never touches SVG boundaries', async () => {
  const env = createEnv({ onLine: false });
  const dom = makeSvgFixture(env);
  const inst = env.sandbox.GTAMAP_SVG_BASEMAP.mount({
    host: dom.host, svg: dom.svg, target: dom.target, attributionTarget: dom.attr
  });
  await flush();
  assert.equal(container(dom), null);
  assert.equal(tiles(dom).length, 0);
  assert.equal(root(dom).getAttribute('data-status'), 'offline');
  assert.equal(statusEl(dom).textContent, 'Offline; basemap not loaded.');
  assert.equal(statusEl(dom).getAttribute('data-kind'), 'offline');
  assert.equal(retryEl(dom).hidden, false);
  assert.equal(dom.attr.hidden, false);
  assert.ok(String(creditEl(dom).innerHTML).includes('Esri'));
  assert.equal(dom.p1.parentNode, dom.svg);
  assert.equal(dom.p2.parentNode, dom.svg);

  env.navigator.onLine = true;
  env.dispatchWindow('online');
  await flush();
  assert.equal(tiles(dom).length, 16);
  assert.equal(root(dom).getAttribute('data-status'), 'loading');
  fire(tiles(dom)[0], 'load');
  assert.equal(root(dom).getAttribute('data-status'), 'ready');

  env.navigator.onLine = false;
  env.dispatchWindow('offline');
  await flush();
  assert.equal(container(dom), null);
  assert.equal(root(dom).getAttribute('data-status'), 'offline');
  assert.equal(statusEl(dom).textContent, 'Offline; basemap not loaded.');
  assert.equal(dom.svg.childNodes.length, 3);
  assert.equal(dom.p1.parentNode, dom.svg);
  assert.equal(dom.p2.parentNode, dom.svg);

  env.navigator.onLine = true;
  env.dispatchWindow('online');
  await flush();
  assert.equal(tiles(dom).length, 16);
  fire(tiles(dom)[0], 'load');
  assert.equal(root(dom).getAttribute('data-status'), 'ready');
  assert.equal(dom.p1.parentNode, dom.svg);

  inst.destroy();
});

await test('destroy releases UI, tiles and listeners; remount has no duplicate groups', async () => {
  const env = createEnv();
  const dom = makeSvgFixture(env);
  const mod = env.sandbox.GTAMAP_SVG_BASEMAP;
  const inst = mod.mount({ host: dom.host, svg: dom.svg, target: dom.target, attributionTarget: dom.attr });
  await flush();
  btn(dom, 'terrain').click();
  await flush();
  const staleTile = tiles(dom)[0];
  assert.equal(root(dom) !== null, true);
  assert.equal(retryEl(dom) !== null, true);
  assert.equal(env.storage.getItem(defaultKey()), 'terrain');

  inst.destroy();
  assert.equal(container(dom), null);
  assert.equal(root(dom), null);
  assert.equal(retryEl(dom), null);
  assert.equal(dom.target.querySelector('.gtamap-bm'), null);
  assert.equal(dom.attr.childNodes.length, 0);
  assert.equal(dom.svg.childNodes.length, 3);
  assert.equal(dom.p1.parentNode, dom.svg);
  assert.equal(dom.p2.parentNode, dom.svg);
  assert.equal(env.windowListenerCount('offline'), 0);
  assert.equal(env.windowListenerCount('online'), 0);
  assert.equal(env.storage.getItem(defaultKey()), 'terrain', 'destroy keeps remembered preference');

  /* Late events and language/window events after destroy must be harmless. */
  assert.doesNotThrow(() => {
    fire(staleTile, 'load');
    fire(staleTile, 'error');
    env.doc.dispatchEvent({ type: 'gtamap:langchange', detail: { lang: 'de' } });
    env.dispatchWindow('offline');
    env.dispatchWindow('online');
  });
  assert.equal(container(dom), null);
  assert.equal(root(dom), null);
  inst.destroy();

  /* Remount after destroy: single clean UI, single tile group (terrain restored). */
  const inst2 = mod.mount({ host: dom.host, svg: dom.svg, target: dom.target, attributionTarget: dom.attr });
  await flush();
  assert.equal(dom.target.querySelectorAll('.gtamap-bm').length, 1);
  assert.equal(dom.svg.querySelectorAll('.gtamap-svg-bm').length, 1);
  assert.equal(tiles(dom).length, 16);
  assert.equal(container(dom).getAttribute('data-basemap'), 'terrain');
  assert.equal(buttons(dom).length, 6);
  fire(tiles(dom)[0], 'load');
  assert.equal(root(dom).getAttribute('data-status'), 'ready');
  inst2.destroy();
});

await test('nine languages: labels, status, retry and attribution stay localized live', async () => {
  const L = {
    zh: { label: '底图', light: '浅色', none: '无底图', loading: '正在加载底图…', error: '底图不可用，已隐藏。', offline: '离线，未加载底图。', retry: '重试' },
    en: { label: 'Basemap', light: 'Light', none: 'No basemap', loading: 'Loading basemap…', error: 'Basemap unavailable; hidden.', offline: 'Offline; basemap not loaded.', retry: 'Retry' },
    ja: { label: 'ベースマップ', light: 'ライト', none: 'ベースマップなし', loading: 'ベースマップを読み込み中…', error: 'ベースマップを利用できません（非表示）。', offline: 'オフラインのため読み込みません。', retry: '再試行' },
    fr: { label: 'Fond de carte', light: 'Clair', none: 'Aucun fond', loading: 'Chargement du fond de carte…', error: 'Fond de carte indisponible (masqué).', offline: 'Hors ligne ; fond non chargé.', retry: 'Réessayer' },
    ko: { label: '기본 지도', light: '라이트', none: '기본 지도 없음', loading: '기본 지도 불러오는 중…', error: '기본 지도를 사용할 수 없습니다(숨김).', offline: '오프라인이라 불러오지 않았습니다.', retry: '다시 시도' },
    pt: { label: 'Mapa base', light: 'Claro', none: 'Sem mapa base', loading: 'Carregando mapa base…', error: 'Mapa base indisponível (ocultado).', offline: 'Offline; mapa base não carregado.', retry: 'Tentar novamente' },
    de: { label: 'Basiskarte', light: 'Hell', none: 'Keine Basiskarte', loading: 'Basiskarte wird geladen…', error: 'Basiskarte nicht verfügbar (ausgeblendet).', offline: 'Offline; Basiskarte nicht geladen.', retry: 'Erneut versuchen' },
    hi: { label: 'आधार मानचित्र', light: 'हल्का', none: 'आधार मानचित्र नहीं', loading: 'आधार मानचित्र लोड हो रहा है…', error: 'आधार मानचित्र उपलब्ध नहीं (छिपा हुआ)।', offline: 'ऑफ़लाइन; आधार मानचित्र लोड नहीं हुआ।', retry: 'पुनः प्रयास' },
    es: { label: 'Mapa base', light: 'Claro', none: 'Sin mapa base', loading: 'Cargando mapa base…', error: 'Mapa base no disponible (oculto).', offline: 'Sin conexión; mapa base no cargado.', retry: 'Reintentar' }
  };
  const env = createEnv({ lang: 'en' });
  const dom = makeSvgFixture(env);
  const inst = env.sandbox.GTAMAP_SVG_BASEMAP.mount({
    host: dom.host, svg: dom.svg, target: dom.target, attributionTarget: dom.attr
  });
  await flush();
  fire(tiles(dom)[0], 'load');
  assert.equal(root(dom).getAttribute('data-status'), 'ready');

  const seenLabels = new Set();
  for (const lang of ['zh', 'en', 'ja', 'fr', 'ko', 'pt', 'de', 'hi', 'es']) {
    const exp = L[lang];
    env.doc.dispatchEvent({ type: 'gtamap:langchange', detail: { lang } });
    assert.equal(labelEl(dom).textContent, exp.label, lang + ' label');
    assert.equal(btn(dom, 'light').querySelector('.gtamap-bm-btn-text').textContent, exp.light, lang + ' light');
    assert.equal(btn(dom, 'none').querySelector('.gtamap-bm-btn-text').textContent, exp.none, lang + ' none');
    assert.equal(retryEl(dom).textContent, exp.retry, lang + ' retry');
    assert.equal(btn(dom, 'light').type, 'button');
    assert.equal(btn(dom, 'light').getAttribute('role'), 'radio');
    seenLabels.add(labelEl(dom).textContent);

    /* loading state */
    env.navigator.onLine = false;
    env.dispatchWindow('offline');
    await flush();
    assert.equal(statusEl(dom).textContent, exp.offline, lang + ' offline');
    env.navigator.onLine = true;
    env.dispatchWindow('online');
    await flush();
    assert.equal(statusEl(dom).textContent, exp.loading, lang + ' loading');
    assert.equal(tiles(dom).length, 16);

    /* error state: any base tile error hides basemap but keeps SVG */
    fire(tiles(dom)[0], 'error');
    assert.equal(statusEl(dom).textContent, exp.error, lang + ' error');
    assert.equal(container(dom), null);
    assert.equal(dom.p1.parentNode, dom.svg);
    assert.equal(dom.p2.parentNode, dom.svg);
    assert.equal(retryEl(dom).hidden, false);

    /* retry returns to loading then ready */
    retryEl(dom).click();
    await flush();
    assert.equal(statusEl(dom).textContent, exp.loading, lang + ' retry loading');
    fire(tiles(dom)[0], 'load');
    assert.equal(root(dom).getAttribute('data-status'), 'ready');
    assert.equal(statusEl(dom).hidden, true);
    assert.equal(dom.svg.querySelectorAll('.map-svg-country').length, 2);
  }
  /* pt/es share "Mapa base", so all nine languages yield 8 distinct label texts. */
  assert.equal(seenLabels.size, 8, 'all nine languages render localized labels');

  inst.destroy();
});

await test('touch-safe layer order and map dimensions; SVG attributes and paths untouched', async () => {
  const env = createEnv();
  const dom = makeSvgFixture(env);
  const svgAttrsBefore = Object.assign({}, dom.svg.attrs);
  const pathD = dom.p1.getAttribute('d');
  const inst = env.sandbox.GTAMAP_SVG_BASEMAP.mount({
    host: dom.host, svg: dom.svg, target: dom.target, attributionTarget: dom.attr
  });
  await flush();
  fire(tiles(dom)[0], 'load');

  /* No attributes changed on the host SVG (viewBox, aspect, class, dimensions). */
  assert.deepEqual(dom.svg.attrs, svgAttrsBefore);
  assert.equal(dom.svg.getAttribute('width'), null);
  assert.equal(dom.svg.getAttribute('height'), null);
  assert.equal(dom.host.hidden, false);
  assert.equal(dom.host.getAttribute('class'), 'map-svg-fallback');

  /* Every painted basemap node is non-interactive for touch/click pass-through. */
  const cont = container(dom);
  for (const el of [cont, ...layers(dom), ...tiles(dom)]) {
    assert.equal(el.getAttribute('pointer-events'), 'none');
  }
  for (const img of tiles(dom)) {
    assert.equal(img.getAttribute('aria-hidden'), 'true');
    assert.equal(img.getAttribute('focusable'), 'false');
    assert.equal(img.getAttribute('preserveAspectRatio'), 'none');
    assert.ok(Number(img.getAttribute('width')) > 0);
    assert.ok(Number(img.getAttribute('height')) > 0);
    const { x, y, z } = parseTileData(img);
    assert.ok(x >= 0 && x < (1 << z));
    assert.ok(y >= 0 && y < (1 << z));
    assert.ok(Number(img.getAttribute('x')) >= 0 && Number(img.getAttribute('x')) + Number(img.getAttribute('width')) <= 1000);
    assert.ok(Number(img.getAttribute('y')) >= 0 && Number(img.getAttribute('y')) + Number(img.getAttribute('height')) <= 1000);
  }
  /* Basemap group is the only child between bg rect and country path: below borders. */
  assert.equal(dom.svg.childNodes[0], dom.bg);
  assert.equal(dom.svg.childNodes[1], cont);
  assert.equal(dom.svg.childNodes[2], dom.p1);
  assert.equal(dom.p1.getAttribute('d'), pathD);
  assert.equal(dom.p2.classList.contains('is-selected'), true);
  assert.equal(dom.svg.querySelectorAll('.map-svg-country').length, 2);

  /* No extra overlay nodes injected into the map shell outside target/attr/svg. */
  const shellKids = dom.shell.childNodes;
  assert.ok(shellKids.every((n) => n === dom.host || n === dom.target || n === dom.attr));
  assert.equal(dom.host.childNodes.length, 1);
  assert.equal(dom.host.childNodes[0], dom.svg);

  /* Controller buttons are real buttons, keyboard radiogroup, attribution links. */
  const radio = dom.target.querySelector('.gtamap-bm-options');
  assert.equal(radio.getAttribute('role'), 'radiogroup');
  assert.equal(radio.getAttribute('aria-label'), 'Basemap');
  for (const b of buttons(dom)) {
    assert.equal(b.type, 'button');
    assert.equal(b.getAttribute('role'), 'radio');
    assert.equal(b.getAttribute('aria-checked') === 'true' || b.getAttribute('aria-checked') === 'false', true);
  }
  assert.ok(String(creditEl(dom).innerHTML).includes('target="_blank"'));

  inst.destroy();
});

await test('availability: missing args/module/targets degrade safely; default 1000x1000 without viewBox', async () => {
  /* missing everything */
  const env0 = createEnv();
  const mod0 = env0.sandbox.GTAMAP_SVG_BASEMAP;
  const noArgs = mod0.mount({});
  assert.equal(typeof noArgs.destroy, 'function');
  assert.doesNotThrow(() => noArgs.destroy());
  const noSvg = mod0.mount({ host: {}, svg: null, target: null, attributionTarget: null });
  assert.equal(typeof noSvg.destroy, 'function');
  noSvg.destroy();

  /* missing GTamapBasemaps: no throw, SVG intact, empty UI containers hidden */
  const env1 = createEnv({ skipBasemaps: true });
  const dom1 = makeSvgFixture(env1);
  const mod1 = env1.sandbox.GTAMAP_SVG_BASEMAP;
  let inst1;
  assert.doesNotThrow(() => {
    inst1 = mod1.mount({ host: dom1.host, svg: dom1.svg, target: dom1.target, attributionTarget: dom1.attr });
  });
  assert.equal(typeof inst1.destroy, 'function');
  assert.equal(container(dom1), null);
  assert.equal(dom1.svg.childNodes.length, 3);
  assert.equal(dom1.p1.parentNode, dom1.svg);
  assert.equal(dom1.p2.parentNode, dom1.svg);
  assert.equal(dom1.target.hidden, true);
  assert.equal(dom1.attr.hidden, true);
  assert.doesNotThrow(() => inst1.destroy());

  /* no target / attribution target: tiles still render, nothing throws */
  const env2 = createEnv();
  const dom2 = makeSvgFixture(env2, { target: false, attr: false });
  const inst2 = env2.sandbox.GTAMAP_SVG_BASEMAP.mount({
    host: dom2.host, svg: dom2.svg, target: null, attributionTarget: null
  });
  await flush();
  assert.equal(tiles(dom2).length, 16);
  assert.doesNotThrow(() => fire(tiles(dom2)[0], 'load'));
  assert.equal(container(dom2).getAttribute('data-basemap'), 'streets');
  inst2.destroy();
  assert.equal(container(dom2), null);

  /* svg without viewBox falls back to 0 0 1000 1000 */
  const env3 = createEnv();
  const dom3 = makeSvgFixture(env3, { viewBox: null });
  const inst3 = env3.sandbox.GTAMAP_SVG_BASEMAP.mount({
    host: dom3.host, svg: dom3.svg, target: dom3.target, attributionTarget: dom3.attr
  });
  await flush();
  const imgs = tiles(dom3);
  assert.equal(imgs.length, 16);
  assert.equal(Math.max(...imgs.map((i) => Number(i.getAttribute('x')) + Number(i.getAttribute('width')))), 1000);
  assert.equal(Math.max(...imgs.map((i) => Number(i.getAttribute('y')) + Number(i.getAttribute('height')))), 1000);
  assert.equal(dom3.svg.getAttribute('viewBox'), null);
  inst3.destroy();

  /* string target selectors + stored preference honored (dark Base+Reference) */
  const env4 = createEnv({ storage: { [defaultKey()]: 'dark' } });
  const dom4 = makeSvgFixture(env4);
  const inst4 = env4.sandbox.GTAMAP_SVG_BASEMAP.mount({
    host: dom4.host, svg: dom4.svg, target: '#map-basemap-ui', attributionTarget: '#map-basemap-attribution'
  });
  await flush();
  assert.equal(container(dom4).getAttribute('data-basemap'), 'dark');
  assert.equal(tiles(dom4).length, 32);
  assert.equal(layers(dom4).length, 2);
  inst4.destroy();
});

await test('remount on same main map: late load/error from destroyed mount cannot disturb current layer', async () => {
  const env = createEnv();
  const dom = makeSvgFixture(env);
  const mod = env.sandbox.GTAMAP_SVG_BASEMAP;

  const inst1 = mod.mount({ host: dom.host, svg: dom.svg, target: dom.target, attributionTarget: dom.attr });
  await flush();
  const oldContainer = container(dom);
  const oldImgs = tiles(dom).slice();
  assert.equal(oldImgs.length, 16);
  assert.equal(root(dom).getAttribute('data-status'), 'loading');

  inst1.destroy();
  assert.equal(container(dom), null);
  assert.equal(root(dom), null);
  assert.equal(dom.svg.querySelectorAll('.gtamap-svg-bm').length, 0);

  /* Remount on the very same main map (same host/svg/target/attributionTarget). */
  const inst2 = mod.mount({ host: dom.host, svg: dom.svg, target: dom.target, attributionTarget: dom.attr });
  await flush();
  const cont2 = container(dom);
  const newImgs = tiles(dom).slice();
  assert.ok(cont2);
  assert.notEqual(cont2, oldContainer);
  assert.equal(newImgs.length, 16);
  assert.equal(root(dom).getAttribute('data-status'), 'loading');
  assert.equal(dom.target.querySelectorAll('.gtamap-bm').length, 1);
  assert.equal(dom.svg.querySelectorAll('.gtamap-svg-bm').length, 1);

  /* Deliver late error/load callbacks from the destroyed mount's images. */
  for (const img of oldImgs) { fire(img, 'error'); fire(img, 'load'); }
  assert.equal(container(dom), cont2, 'late old callbacks must not replace/hide the new layer');
  assert.equal(tiles(dom).length, 16);
  assert.deepEqual(tiles(dom), newImgs);
  assert.equal(root(dom).getAttribute('data-status'), 'loading');
  assert.equal(retryEl(dom).hidden, true);
  assert.equal(dom.target.querySelectorAll('.gtamap-bm').length, 1);
  assert.equal(dom.svg.querySelectorAll('.gtamap-svg-bm').length, 1);
  assert.equal(dom.p1.parentNode, dom.svg);
  assert.equal(dom.p2.parentNode, dom.svg);

  fire(newImgs[0], 'load');
  assert.equal(root(dom).getAttribute('data-status'), 'ready');
  for (const img of oldImgs) fire(img, 'error');
  assert.equal(root(dom).getAttribute('data-status'), 'ready');
  assert.equal(container(dom), cont2);
  assert.deepEqual(tiles(dom), newImgs);

  /* map.js-style remount: same host/target, SVG rebuilt (old SVG detached). */
  inst2.destroy();
  const oldImgs2 = newImgs.slice();
  const newSvg = env.doc.createElementNS(SVG_NS, 'svg');
  newSvg.setAttribute('class', 'map-svg');
  newSvg.setAttribute('viewBox', '0 0 1000 1000');
  newSvg.setAttribute('preserveAspectRatio', 'xMidYMid slice');
  const newBg = env.doc.createElementNS(SVG_NS, 'rect');
  newBg.setAttribute('class', 'map-svg-bg');
  newBg.setAttribute('x', '0');
  newBg.setAttribute('y', '0');
  newBg.setAttribute('width', '1000');
  newBg.setAttribute('height', '1000');
  const newP1 = env.doc.createElementNS(SVG_NS, 'path');
  newP1.setAttribute('class', 'map-svg-country');
  newP1.setAttribute('data-idx', '0');
  newP1.setAttribute('d', 'M1 1 L2 2 Z');
  const newP2 = env.doc.createElementNS(SVG_NS, 'path');
  newP2.setAttribute('class', 'map-svg-country is-selected');
  newP2.setAttribute('data-idx', '1');
  newP2.setAttribute('d', 'M3 3 L4 4 Z');
  newSvg.appendChild(newBg);
  newSvg.appendChild(newP1);
  newSvg.appendChild(newP2);
  dom.host.removeChild(dom.svg);
  dom.host.appendChild(newSvg);

  const inst3 = mod.mount({ host: dom.host, svg: newSvg, target: dom.target, attributionTarget: dom.attr });
  await flush();
  const cont3 = newSvg.querySelector('.gtamap-svg-bm');
  const imgs3 = newSvg.querySelectorAll('.gtamap-svg-bm-tile');
  assert.ok(cont3);
  assert.equal(imgs3.length, 16);
  assert.equal(newSvg.querySelectorAll('.gtamap-svg-bm').length, 1);
  assert.equal(cont3.parentNode, newSvg);
  assert.equal(newSvg.childNodes[0], newBg);
  assert.equal(newSvg.childNodes[1], cont3);
  assert.equal(newSvg.childNodes[2], newP1);
  assert.equal(root(dom).getAttribute('data-status'), 'loading');
  assert.equal(dom.target.querySelectorAll('.gtamap-bm').length, 1);

  /* Late events from BOTH earlier mounts must not touch the third mount. */
  for (const img of [...oldImgs, ...oldImgs2]) { fire(img, 'error'); fire(img, 'load'); }
  assert.equal(root(dom).getAttribute('data-status'), 'loading');
  assert.equal(newSvg.querySelector('.gtamap-svg-bm'), cont3);
  assert.equal(newSvg.querySelectorAll('.gtamap-svg-bm-tile').length, 16);
  assert.equal(newSvg.querySelectorAll('.gtamap-svg-bm').length, 1);
  assert.equal(dom.target.querySelectorAll('.gtamap-bm').length, 1);
  fire(imgs3[0], 'load');
  assert.equal(root(dom).getAttribute('data-status'), 'ready');
  assert.equal(newSvg.childNodes.length, 4);
  assert.equal(newP1.parentNode, newSvg);
  assert.equal(newP2.parentNode, newSvg);
  inst3.destroy();
});

await test('rapid consecutive cross-theme and none switches ignore stale callbacks', async () => {
  const env = createEnv();
  const dom = makeSvgFixture(env);
  const inst = env.sandbox.GTAMAP_SVG_BASEMAP.mount({
    host: dom.host, svg: dom.svg, target: dom.target, attributionTarget: dom.attr
  });
  await flush();
  const streetsImgs = tiles(dom).slice();
  const lightBtn = btn(dom, 'light');
  const darkBtn = btn(dom, 'dark');
  const noneBtn = btn(dom, 'none');
  const imageryBtn = btn(dom, 'imagery');
  const terrainBtn = btn(dom, 'terrain');

  /* Rapid light -> dark -> light -> none without awaiting any transition. */
  lightBtn.click();
  const lightImgs = tiles(dom).slice();
  assert.equal(container(dom).getAttribute('data-basemap'), 'light');
  assert.equal(lightImgs.length, 32);
  darkBtn.click();
  const darkImgs = tiles(dom).slice();
  assert.equal(container(dom).getAttribute('data-basemap'), 'dark');
  assert.equal(darkImgs.length, 32);
  lightBtn.click();
  const lightImgs2 = tiles(dom).slice();
  assert.equal(container(dom).getAttribute('data-basemap'), 'light');
  noneBtn.click();
  assert.equal(container(dom), null);
  assert.equal(tiles(dom).length, 0);
  assert.equal(root(dom).getAttribute('data-status'), 'idle');
  assert.equal(dom.attr.querySelector('.gtamap-bm-attrib').hidden, true);

  /* Stale load/error callbacks from every previous attempt after none. */
  for (const img of [...streetsImgs, ...lightImgs, ...darkImgs, ...lightImgs2]) {
    fire(img, 'error');
    fire(img, 'load');
  }
  assert.equal(container(dom), null);
  assert.equal(root(dom).getAttribute('data-status'), 'idle');
  assert.equal(dom.p1.parentNode, dom.svg);
  assert.equal(dom.p2.parentNode, dom.svg);
  await flush();
  assert.equal(container(dom), null);
  assert.equal(root(dom).getAttribute('data-status'), 'idle');

  /* Rapid none -> imagery -> none -> terrain -> dark without awaiting. */
  imageryBtn.click();
  const imageryImgs = tiles(dom).slice();
  assert.equal(container(dom).getAttribute('data-basemap'), 'imagery');
  noneBtn.click();
  assert.equal(container(dom), null);
  terrainBtn.click();
  const terrainImgs = tiles(dom).slice();
  assert.equal(container(dom).getAttribute('data-basemap'), 'terrain');
  darkBtn.click();
  const darkImgs2 = tiles(dom).slice();
  assert.equal(tiles(dom).length, 32);
  assert.equal(container(dom).getAttribute('data-basemap'), 'dark');
  await flush();
  assert.equal(root(dom).getAttribute('data-status'), 'loading');

  /* Old attempts' error/load events must not disturb the final dark layer. */
  for (const img of [...streetsImgs, ...lightImgs, ...darkImgs, ...lightImgs2, ...imageryImgs, ...terrainImgs]) {
    fire(img, 'error');
    fire(img, 'load');
  }
  assert.equal(container(dom).getAttribute('data-basemap'), 'dark');
  assert.equal(tiles(dom).length, 32);
  assert.deepEqual(tiles(dom), darkImgs2);
  assert.equal(root(dom).getAttribute('data-status'), 'loading');
  assert.equal(dom.target.querySelectorAll('.gtamap-bm').length, 1);
  assert.equal(dom.svg.querySelectorAll('.gtamap-svg-bm').length, 1);
  assert.equal(dom.svg.querySelectorAll('.gtamap-svg-bm-layer').length, 2);

  const currentBase = tiles(dom).find((i) => i.getAttribute('data-layer') === '0');
  fire(currentBase, 'load');
  assert.equal(root(dom).getAttribute('data-status'), 'ready');
  fire(darkImgs[0], 'error');
  assert.equal(root(dom).getAttribute('data-status'), 'ready');
  assert.deepEqual(tiles(dom), darkImgs2);

  /* Rapid light -> none after ready; a late error must not revive tiles. */
  lightBtn.click();
  const lightImgs3 = tiles(dom).slice();
  noneBtn.click();
  for (const img of lightImgs3) fire(img, 'error');
  await flush();
  assert.equal(container(dom), null);
  assert.equal(root(dom).getAttribute('data-status'), 'idle');
  assert.equal(dom.svg.querySelectorAll('.gtamap-svg-bm').length, 0);
  assert.equal(dom.p1.parentNode, dom.svg);
  assert.equal(dom.p2.parentNode, dom.svg);
  assert.equal(dom.svg.querySelectorAll('.map-svg-country').length, 2);

  inst.destroy();
});

await test('registration order: background -> base -> reference -> boundaries in real DOM order', async () => {
  const env = createEnv();
  const dom = makeSvgFixture(env);
  const inst = env.sandbox.GTAMAP_SVG_BASEMAP.mount({
    host: dom.host, svg: dom.svg, target: dom.target, attributionTarget: dom.attr
  });
  await flush();
  btn(dom, 'light').click();
  await flush();

  assert.deepEqual(Array.from(dom.svg.childNodes), [dom.bg, container(dom), dom.p1, dom.p2]);
  const cont = container(dom);
  const lgs = Array.from(cont.childNodes);
  assert.equal(lgs.length, 2);
  assert.equal(lgs[0].getAttribute('data-role'), 'base');
  assert.equal(lgs[0].getAttribute('data-layer'), '0');
  assert.equal(lgs[1].getAttribute('data-role'), 'reference');
  assert.equal(lgs[1].getAttribute('data-layer'), '1');

  /* Depth-first document order: 16 base images, then 16 reference images,
     then the two boundary paths registered after the basemap group. */
  const ordered = [];
  (function walk(node) {
    for (const child of node.childNodes) {
      if (child.nodeType === 1 && String(child.getAttribute('class') || '').includes('gtamap-svg-bm-tile')) {
        ordered.push(child);
      }
      walk(child);
    }
  })(dom.svg);
  assert.equal(ordered.length, 32);
  assert.deepEqual(ordered.slice(0, 16).map(hrefOf), Array.from(lgs[0].childNodes).map(hrefOf));
  assert.deepEqual(ordered.slice(16).map(hrefOf), Array.from(lgs[1].childNodes).map(hrefOf));
  assert.ok(ordered.slice(0, 16).every((i) => i.parentNode === lgs[0] &&
    i.getAttribute('data-layer') === '0' && hrefOf(i).includes('_Base')));
  assert.ok(ordered.slice(16).every((i) => i.parentNode === lgs[1] &&
    i.getAttribute('data-layer') === '1' && hrefOf(i).includes('_Reference')));
  /* No boundary path precedes any basemap tile; bg precedes everything. */
  assert.equal(dom.svg.childNodes.indexOf(dom.bg), 0);
  assert.equal(dom.svg.childNodes.indexOf(cont), 1);
  assert.equal(dom.svg.childNodes.indexOf(dom.p1), 2);
  assert.equal(dom.svg.childNodes.indexOf(dom.p2), 3);

  /* Switching to dark keeps the same registered stacking order. */
  btn(dom, 'dark').click();
  await flush();
  const cont2 = container(dom);
  assert.deepEqual(Array.from(dom.svg.childNodes), [dom.bg, cont2, dom.p1, dom.p2]);
  assert.deepEqual(Array.from(cont2.childNodes).map((g) => g.getAttribute('data-role')), ['base', 'reference']);
  const ordered2 = [];
  (function walk2(node) {
    for (const child of node.childNodes) {
      if (child.nodeType === 1 && String(child.getAttribute('class') || '').includes('gtamap-svg-bm-tile')) {
        ordered2.push(child);
      }
      walk2(child);
    }
  })(dom.svg);
  assert.equal(ordered2.length, 32);
  const firstRef = ordered2.findIndex((i) => i.getAttribute('data-layer') === '1');
  assert.equal(firstRef, 16);
  assert.ok(ordered2.slice(0, firstRef).every((i) => hrefOf(i).includes('_Base')));
  assert.ok(ordered2.slice(firstRef).every((i) => hrefOf(i).includes('_Reference')));
  inst.destroy();
});

await test('wide-screen Mercator coordinates: 1600x700 slice viewport aligns XYZ tiles and boundaries', async () => {
  const env = createEnv();
  const dom = makeSvgFixture(env);
  const inst = env.sandbox.GTAMAP_SVG_BASEMAP.mount({
    host: dom.host, svg: dom.svg, target: dom.target, attributionTarget: dom.attr
  });
  await flush();
  const imgs = tiles(dom);
  const MAX_LAT = 85.05112878;
  /* Independent Web Mercator projection into the 0..1000 square. */
  function project(lon, lat) {
    const x = (lon + 180) / 360 * 1000;
    const s = Math.sin(lat * Math.PI / 180);
    const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 1000;
    return [x, y];
  }
  function tileLon(z, x) { return x / (1 << z) * 360 - 180; }
  function tileLat(z, y) {
    const n = Math.PI - 2 * Math.PI * y / (1 << z);
    return 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  }
  const [, yNorth] = project(0, MAX_LAT);
  const [, ySouth] = project(0, -MAX_LAT);
  assertNear(yNorth, 0, 1e-6, 'Mercator north edge');
  assertNear(ySouth, 1000, 1e-6, 'Mercator south edge');
  assertNear(tileLat(2, 0), MAX_LAT, 1e-5, 'tile row 0 north');
  assertNear(tileLat(2, 4), -MAX_LAT, 1e-5, 'tile row 4 south');

  for (const img of imgs) {
    const { z, x, y } = parseTileData(img);
    assert.equal(z, 2);
    const p0 = project(tileLon(z, x), tileLat(z, y));
    const p1 = project(tileLon(z, x + 1), tileLat(z, y + 1));
    const ix = Number(img.getAttribute('x')), iy = Number(img.getAttribute('y'));
    const iw = Number(img.getAttribute('width')), ih = Number(img.getAttribute('height'));
    assertNear(ix, p0[0], 1e-5, `tile ${z}/${x}/${y} left`);
    assertNear(iy, p0[1], 1e-5, `tile ${z}/${x}/${y} top`);
    assertNear(ix + iw, p1[0], 1e-5, `tile ${z}/${x}/${y} right`);
    assertNear(iy + ih, p1[1], 1e-5, `tile ${z}/${x}/${y} bottom`);
  }

  /* Wide 1600x700 screen with preserveAspectRatio=xMidYMid slice:
     world scale = max(1600, 700)/1000 = 1.6, horizontal offset 0, vertical -450. */
  const CW = 1600, CH = 700, V = 1000;
  const scale = Math.max(CW / V, CH / V);
  const tx = (CW - V * scale) / 2;
  const ty = (CH - V * scale) / 2;
  assertNear(scale, 1.6, 1e-9);
  assertNear(tx, 0, 1e-9);
  assertNear(ty, -450, 1e-9);
  function screenRect(img) {
    const x = Number(img.getAttribute('x')), y = Number(img.getAttribute('y'));
    const w = Number(img.getAttribute('width')), h = Number(img.getAttribute('height'));
    return {
      left: tx + x * scale, top: ty + y * scale,
      width: w * scale, height: h * scale,
      right: tx + (x + w) * scale, bottom: ty + (y + h) * scale
    };
  }
  const row0 = imgs.filter((i) => parseTileData(i).y === 0)
    .sort((a, b) => parseTileData(a).x - parseTileData(b).x);
  assert.equal(row0.length, 4);
  assertNear(screenRect(row0[0]).left, 0, 1e-9);
  assertNear(screenRect(row0[3]).right, 1600, 1e-9);
  for (let i = 0; i < row0.length; i++) {
    const r = screenRect(row0[i]);
    assertNear(r.width, 400, 1e-9, 'tile screen width');
    assertNear(r.height, 400, 1e-9, 'tile screen height');
    if (i > 0) assertNear(screenRect(row0[i - 1]).right, r.left, 1e-9);
  }
  /* Rows cover vertically beyond the wide viewport, centered by slice. */
  const col0 = imgs.filter((i) => parseTileData(i).x === 0)
    .sort((a, b) => parseTileData(a).y - parseTileData(b).y);
  assertNear(screenRect(col0[0]).top, -450, 1e-9);
  assertNear(screenRect(col0[3]).bottom, 1150, 1e-9);
  assert.ok(screenRect(col0[0]).top < 0 && screenRect(col0[3]).bottom > CH);

  /* A boundary vertex (Beijing) lies inside its true Mercator tile and on
     the expected wide-screen pixel. */
  const [bx, by] = project(116.4, 39.9);
  const bjTile = imgs.find((img) => {
    const { x, y } = parseTileData(img);
    return bx >= x * 250 && bx < (x + 1) * 250 && by >= y * 250 && by < (y + 1) * 250;
  });
  assert.ok(bjTile);
  assert.equal(bjTile.getAttribute('data-tile'), '2/3/1');
  const bjRect = screenRect(bjTile);
  const sbx = tx + bx * scale, sby = ty + by * scale;
  assert.ok(sbx >= bjRect.left && sbx <= bjRect.right);
  assert.ok(sby >= bjRect.top && sby <= bjRect.bottom);
  assertNear(sbx, 1317.3333333333, 1e-4, 'wide-screen Beijing x');
  assertNear(sby, 156.3064, 0.01, 'wide-screen Beijing y');

  /* The fixture boundary rectangle (viewBox 400..600, 300..400) falls in 2/2/1. */
  const qTile = imgs.find((img) => {
    const { x, y } = parseTileData(img);
    return 500 >= x * 250 && 500 < (x + 1) * 250 && 350 >= y * 250 && 350 < (y + 1) * 250;
  });
  assert.equal(qTile.getAttribute('data-tile'), '2/2/1');
  assert.equal(dom.svg.getAttribute('preserveAspectRatio'), 'xMidYMid slice');
  assert.equal(dom.svg.getAttribute('viewBox'), '0 0 1000 1000');
  assert.ok(dom.svg.childNodes.indexOf(container(dom)) < dom.svg.childNodes.indexOf(dom.p1));

  inst.destroy();
});

console.log(`\n${passed} passed, ${failed} failed`);
const outDir = path.resolve(site, '..', 'tmp', 'a52');
try {
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'svg_basemap_test_result.json'),
    JSON.stringify({ total: passed + failed, passed, failed, results }, null, 2));
} catch (e) { /* result file is optional */ }
if (failed > 0) process.exitCode = 1;
