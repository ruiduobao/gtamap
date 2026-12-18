#!/usr/bin/env node
/* ==========================================================================
   raw_svg_test.mjs — raw-svg-detail regression suite
   Covers:
     - GTAMAP_EQUAL_EARTH_GEOMETRY.projectGeometry metric display copy
       + GTAMAP_EQUAL_EARTH fallback (real EPSG:8857, no source edits)
     - proportional equal fit, holes, multipart, antimeridian seam, ATA pole line
     - Canvas normal / equal-area engine does NOT pop the degraded detail card
     - real final SVG degraded state still renders the card
     - events, close/Escape, quality guard, source metadata
   No external dependencies; Node >= 18.
   ========================================================================== */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..');
const JS = (name) => path.join(SITE, 'assets', 'js', name);
const VENDOR = path.join(SITE, 'assets', 'vendor');

const EE = require(JS('equal-earth.js'));
let GEO = require(JS('equal-earth-geometry.js'));
const POLY = require(path.join(VENDOR, 'polygon-clipping', 'polygon-clipping.umd.min.js'));

global.GTAMAP_EQUAL_EARTH = EE;
global.polygonClipping = POLY;
global.GTAMAP_EQUAL_EARTH_GEOMETRY = GEO;

const results = [];
function check(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log('PASS', name);
  } catch (e) {
    results.push({ name, ok: false, error: e && e.stack ? e.stack : String(e) });
    console.log('FAIL', name, '-', e && e.message ? e.message : String(e));
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
function near(a, b, tol, msg) { assert(Math.abs(a - b) <= tol, (msg || 'near') + ` got ${a} expected ${b}±${tol}`); }
function assertPathBoundsInside(paths, pad, w, h) {
  const nums = parsePathNums(paths.join(' '));
  assert(nums.length > 0, 'path has coordinates');
  for (let i = 0; i < nums.length; i += 2) {
    assert(nums[i] >= pad - 0.05 && nums[i] <= w - pad + 0.05, `x ${nums[i]} outside [${pad},${w - pad}]`);
    assert(nums[i + 1] >= pad - 0.05 && nums[i + 1] <= h - pad + 0.05, `y ${nums[i + 1]} outside [${pad},${h - pad}]`);
  }
}
function parsePathNums(d) {
  return (String(d).match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
}
function parseSubpaths(d) {
  return String(d).split(/M/).filter((s) => s.trim().length).map((chunk) => {
    const nums = (chunk.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
    const pts = [];
    for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i], nums[i + 1]]);
    return pts;
  });
}
function maxStep(d) {
  let maxDx = 0, maxDy = 0;
  for (const sub of parseSubpaths(d)) {
    for (let i = 1; i < sub.length; i++) {
      maxDx = Math.max(maxDx, Math.abs(sub[i][0] - sub[i - 1][0]));
      maxDy = Math.max(maxDy, Math.abs(sub[i][1] - sub[i - 1][1]));
    }
  }
  return { maxDx, maxDy };
}
function loadFresh() {
  delete global.GTAMAP_RAW_SVG_DETAIL;
  const p = require.resolve(JS('raw-svg-detail.js'));
  delete require.cache[p];
  return require(p);
}

const VIEW_W = 640, VIEW_H = 360, PAD = 22;
const api = loadFresh();
assert(api.projection === 'EPSG:8857', 'exported projection');

const sourceSquare = { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] };
const sourceHole = {
  type: 'Polygon',
  coordinates: [
    [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
    [[3, 3], [7, 3], [7, 7], [3, 7], [3, 3]]
  ]
};
const sourceMulti = {
  type: 'MultiPolygon',
  coordinates: [
    [[[0, 0], [5, 0], [5, 5], [0, 5], [0, 0]]],
    [[[10, 0], [15, 0], [15, 5], [10, 5], [10, 0]]]
  ]
};
const sourceSeam = {
  type: 'Polygon',
  coordinates: [[[179, -10], [-179, -10], [-179, 10], [179, 10], [179, -10]]]
};
const sourceAtaLike = {
  type: 'Polygon',
  coordinates: [[
    [-180, -90], [180, -90],
    [180, -72], [150, -68], [120, -66], [60, -64],
    [0, -66], [-60, -68], [-120, -70], [-180, -72],
    [-180, -90]
  ]]
};

/* ---------------- Geometry: metric display copy + equal fit ---------------- */
let squareResult;
check('projectGeometry is used and returns real EPSG:8857 metre copy', () => {
  squareResult = api.projectGeometry(sourceSquare);
  assert(squareResult.ok, 'ok');
  assert(squareResult.source === 'equal-earth-geometry', 'source should be equal-earth-geometry, got ' + squareResult.source);
  assert(squareResult.projection === 'EPSG:8857', 'projection');
  assert(squareResult.crs === 'EPSG:8857', 'crs');
  assert(squareResult.units === 'metre', 'units');
  assert(squareResult.polygonCount === 1 && squareResult.ringCount === 1, 'counts');
  assert(Array.isArray(squareResult.paths) && squareResult.paths.length === 1, 'one path');
  assert(squareResult.bounds.every((v) => Number.isFinite(v)), 'finite metric bounds');
  assertPathBoundsInside(squareResult.paths, PAD, VIEW_W, VIEW_H);
  // Calls the real WGS 84 Equal Earth formula (not a local approximation).
  near(squareResult.bounds[2], EE.forward([10, 0])[0], 1e-6, 'max X matches Equal Earth forward');
  near(squareResult.bounds[3], EE.forward([0, 10])[1], 1e-6, 'max Y matches Equal Earth forward');
  near(squareResult.bounds[1], 0, 1e-9, 'equator y=0');
});

check('metadata separates densified render points from original source points', () => {
  assert(squareResult.sourcePointCount === 5, 'source square has 5 vertices, got ' + squareResult.sourcePointCount);
  assert(squareResult.sourceRingCount === 1 && squareResult.sourcePolygonCount === 1, 'source counts');
  assert(squareResult.renderPointCount === squareResult.pointCount, 'renderPointCount alias');
  assert(squareResult.renderPointCount > squareResult.sourcePointCount, 'densified render points');
  const hole = api.projectGeometry(sourceHole);
  assert(hole.sourcePointCount === 10 && hole.sourceRingCount === 2, 'hole source counts');
  const ata = api.projectGeometry(sourceAtaLike);
  assert(ata.sourcePointCount === 11, 'ATA-like source vertices, got ' + ata.sourcePointCount);
});

check('equal fit uses one proportional scale on X and Y', () => {
  const r = squareResult;
  const nums = parsePathNums(r.paths[0]);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < nums.length; i += 2) {
    minX = Math.min(minX, nums[i]); maxX = Math.max(maxX, nums[i]);
    minY = Math.min(minY, nums[i + 1]); maxY = Math.max(maxY, nums[i + 1]);
  }
  const mSpanX = r.bounds[2] - r.bounds[0], mSpanY = r.bounds[3] - r.bounds[1];
  const sX = (maxX - minX) / mSpanX, sY = (maxY - minY) / mSpanY;
  assert(Math.abs(sX - sY) / Math.max(sX, sY) < 0.02, `scale mismatch X=${sX} Y=${sY}`);
  near(maxY - minY, VIEW_H - PAD * 2, 0.2, 'height fills available box');
});

check('holes are preserved as separate rings in one evenodd path', () => {
  const r = api.projectGeometry(sourceHole);
  assert(r.ok && r.source === 'equal-earth-geometry', 'p02 used');
  assert(r.polygonCount === 1 && r.ringCount === 2, 'outer + hole rings');
  const subs = parseSubpaths(r.paths[0]);
  assert(subs.length === 2, 'two subpaths (outer + hole), got ' + subs.length);
  assert(r.paths[0].includes('Z M') || /Z\s+M/.test(r.paths[0]), 'closed ring separated from hole');
});

check('multipart polygons stay separate parts/rings', () => {
  const r = api.projectGeometry(sourceMulti);
  assert(r.ok && r.source === 'equal-earth-geometry', 'p02 used');
  assert(r.polygonCount === 2 && r.ringCount === 2, '2 parts, 2 rings');
  assert(r.paths.length === 2, '2 paths');
  assertPathBoundsInside(r.paths, PAD, VIEW_W, VIEW_H);
});

check('antimeridian seam is split at +/-180 with no world-crossing chord', () => {
  const r = api.projectGeometry(sourceSeam);
  assert(r.ok, 'ok');
  assert(r.source === 'equal-earth-geometry', 'p02 used for seam clip, got ' + r.source);
  assert(r.paths.length === 2, 'seam clipped into 2 display parts, got ' + r.paths.length);
  near(Math.abs(r.bounds[0]), EE.EQUATOR_HALF_WIDTH, 5000, 'west bound at world edge');
  near(Math.abs(r.bounds[2]), EE.EQUATOR_HALF_WIDTH, 5000, 'east bound at world edge');
  const { maxDx, maxDy } = maxStep(r.paths.join(' '));
  assert(maxDx < 60 && maxDy < 60, `no chord across world: dx=${maxDx} dy=${maxDy}`);
  assertPathBoundsInside(r.paths, PAD, VIEW_W, VIEW_H);
});

check('ATA-like polar cap keeps pole line, no spike/seam chord', () => {
  const r = api.projectGeometry(sourceAtaLike);
  assert(r.ok && r.source === 'equal-earth-geometry', 'p02 used');
  assert(r.polygonCount === 1 && r.ringCount === 1, 'one ring');
  near(r.bounds[1], -EE.MAX_Y_METRES, 10, 'south bound on Equal Earth pole line');
  const subs = parseSubpaths(r.paths[0]);
  assert(subs.length === 1, 'single outer ring');
  const pts = subs[0];
  let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity;
  for (const [x, y] of pts) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  near(minX, PAD, 0.2, 'wide polar cap fills horizontal padding');
  near(maxX, VIEW_W - PAD, 0.2, 'wide polar cap fills horizontal padding');
  near(minY + maxY, VIEW_H, 0.5, 'equal fit centres vertically');
  assert(maxX - minX > 400, 'polar cap spans wide');
  assert(maxY - minY > 5, 'cap has visible height');
  for (let i = 1; i < pts.length; i++) {
    const dx = Math.abs(pts[i][0] - pts[i - 1][0]);
    const dy = Math.abs(pts[i][1] - pts[i - 1][1]);
    assert(dy < 60, `no vertical spike: dy=${dy}`);
    if (dx > 80) near(pts[i][1], maxY, 0.15, 'long horizontal segment is the pole line');
  }
});

check('missing geometry helper fails closed instead of using a local approximate formula', () => {
  const saved = global.GTAMAP_EQUAL_EARTH_GEOMETRY;
  delete global.GTAMAP_EQUAL_EARTH_GEOMETRY;
  try {
    const r = api.projectGeometry(sourceHole);
    assert(r.ok === false, 'must not draw without the Equal Earth geometry helper');
    assert(r.source === null && r.paths.length === 0, 'no fallback paths');
    assert(r.sourcePointCount === 10, 'source metadata still counted');
  } finally {
    global.GTAMAP_EQUAL_EARTH_GEOMETRY = saved;
  }
});

check('source geometry is never mutated by projection', () => {
  const before = JSON.stringify(sourceAtaLike);
  api.projectGeometry(sourceAtaLike);
  assert(JSON.stringify(sourceAtaLike) === before, 'source geometry unchanged');
});

/* ---------------- DOM / state / event behavior ---------------- */
function makeDom(initialState) {
  const ids = {};
  let doc;
  class El {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase();
      this.attributes = {};
      this.children = [];
      this.parentNode = null;
      this.hidden = false;
      this.textContent = '';
      this.title = '';
      this._listeners = {};
      this._classes = new Set();
      const self = this;
      this.classList = {
        add(c) { self._classes.add(c); self._syncClass(); },
        remove(c) { self._classes.delete(c); self._syncClass(); },
        contains(c) { return self._classes.has(c); },
        toggle(c, force) {
          const on = force === undefined ? !self._classes.has(c) : !!force;
          if (on) self._classes.add(c); else self._classes.delete(c);
          self._syncClass();
          return on;
        }
      };
    }
    _syncClass() { this.attributes['class'] = Array.from(this._classes).join(' '); }
    set className(v) { this._classes = new Set(String(v || '').split(/\s+/).filter(Boolean)); this.attributes['class'] = Array.from(this._classes).join(' '); }
    get className() { return this.attributes['class'] || ''; }
    set id(v) { this.attributes['id'] = String(v); ids[String(v)] = this; }
    get id() { return this.attributes['id'] || ''; }
    setAttribute(k, v) {
      this.attributes[k] = String(v);
      if (k === 'id') ids[String(v)] = this;
      if (k === 'class') this._classes = new Set(String(v).split(/\s+/).filter(Boolean));
    }
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null; }
    removeAttribute(k) { delete this.attributes[k]; }
    appendChild(c) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.children.push(c); return c; }
    insertBefore(c, ref) {
      if (c.parentNode) c.parentNode.removeChild(c);
      c.parentNode = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx < 0) this.children.push(c); else this.children.splice(idx, 0, c);
      return c;
    }
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) { this.children.splice(i, 1); c.parentNode = null; } return c; }
    get firstChild() { return this.children[0] || null; }
    get nextSibling() {
      if (!this.parentNode) return null;
      const i = this.parentNode.children.indexOf(this);
      return i >= 0 ? (this.parentNode.children[i + 1] || null) : null;
    }
    addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); }
    dispatch(type, ev) { (this._listeners[type] || []).forEach((fn) => fn(ev || {})); }
    queryAll(pred, out = []) { if (pred(this)) out.push(this); this.children.forEach((c) => c.queryAll(pred, out)); return out; }
  }
  const parent = new El('main');
  const shell = new El('div');
  shell.id = 'map-shell';
  shell.setAttribute('data-map-state', initialState);
  parent.appendChild(shell);
  const head = new El('head');
  const root = new El('html');
  root.lang = 'en';
  doc = {
    readyState: 'complete',
    documentElement: root,
    head,
    _listeners: {},
    addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); },
    dispatch(type, ev) { (this._listeners[type] || []).forEach((fn) => fn(ev || {})); },
    createElement(tag) { return new El(tag); },
    createElementNS(ns, tag) { return new El(tag); },
    getElementById(id) { return ids[id] || null; }
  };
  // pre-register tree nodes
  head.parentNode = root; root.children.push(head);
  parent.parentNode = root; root.children.push(parent);
  return { doc, shell, parent, root, head, El };
}

const dom = makeDom('normal');
let lang = 'zh';
let langCb = null;
let observerCb = null;
let observed = null;
class FakeMutationObserver {
  constructor(cb) { observerCb = cb; }
  observe(target) { observed = target; }
  disconnect() {}
}
const notify = () => { if (observerCb) observerCb(); };
const fakeI18n = { getLang: () => lang, onLangChange: (cb) => { langCb = cb; } };

global.document = dom.doc;
global.MutationObserver = FakeMutationObserver;
global.GTAMAP_I18N = fakeI18n;
delete global.GTAMAP_MAP_ENGINE;
delete global.GTAMAP_MAP;
delete global.__MAPLIBRE_LOAD_FAILED__;
delete global.maplibregl;
const domApi = loadFresh();

function featureDetail(overrides = {}) {
  const feature = {
    type: 'Feature',
    properties: {
      unit_id: 'ATA-001', iso3: 'ATA', name: '测试区', snapshot_year: 2022,
      geometry_quality: 'full', geometry_source: 'https://data.example/ATA.zip'
    },
    geometry: sourceHole
  };
  return Object.assign({
    level: 'adm0', year: 2022, unit_id: 'ATA-001', iso3: 'ATA',
    geometry_quality: 'full', geometry_source: 'https://data.example/ATA.zip',
    feature, props: feature.properties, reason: 'test'
  }, overrides);
}

function sectionEl() { return dom.doc.getElementById('gtamap-raw-detail'); }
function svgEl() { const s = sectionEl(); return s ? s.queryAll((e) => e.tagName === 'SVG')[0] : null; }
function pathEls() { const s = svgEl(); return s ? s.queryAll((e) => e.tagName === 'PATH') : []; }
function closeBtn() { const s = sectionEl(); return s ? s.queryAll((e) => e.className.includes('gtamap-raw-detail__close'))[0] : null; }

check('init builds the inline card after #map-shell, hidden while normal', () => {
  assert(sectionEl(), 'card built');
  assert(sectionEl().parentNode === dom.parent, 'card inserted after shell');
  assert(sectionEl().hidden === true, 'hidden initially');
  assert(observed === dom.shell, 'observes #map-shell');
});

check('Canvas normal (data-map-state=normal) does NOT pop a duplicate card', () => {
  dom.doc.dispatch('gtamap:selectionchange', { detail: featureDetail() });
  assert(sectionEl().hidden === true, 'card stays hidden in normal state');
  assert(pathEls().length === 0, 'no svg paths drawn in normal state');
  assert(domApi.isDegraded() === false, 'isDegraded false in normal');
});

check('final SVG degraded state renders the card with Equal Earth copy/metadata', () => {
  dom.shell.setAttribute('data-map-state', 'degraded');
  notify();
  assert(sectionEl().hidden === false, 'card visible in degraded');
  const svg = svgEl();
  assert(svg, 'svg exists');
  assert(svg.getAttribute('data-projection') === 'EPSG:8857', 'svg projection');
  assert(svg.getAttribute('data-projection-source') === 'equal-earth-geometry', 'projection source on svg');
  assert(pathEls().length === 1, 'one shape path');
  assert(pathEls()[0].getAttribute('fill-rule') === 'evenodd', 'evenodd for holes');
  assert(parseSubpaths(pathEls()[0].getAttribute('d')).length === 2, 'outer + hole subpaths');
  assert(sectionEl().getAttribute('data-projection') === 'EPSG:8857', 'section projection');
  const note = sectionEl().queryAll((e) => e.className.includes('gtamap-raw-detail__note'))[0].textContent;
  assert(note.includes('Equal Earth') && note.includes('EPSG:8857'), 'truthful note: ' + note);
  assert(note.includes('等面积'), 'localized zh equal-area note');
  assert(!/shape preview only|仅作形状预览/i.test(note), 'old shape-only wording removed');
  const name = sectionEl().queryAll((e) => e.className.includes('gtamap-raw-detail__name'))[0].textContent;
  assert(name === '测试区', 'name shown');
  const source = sectionEl().queryAll((e) => e.tagName === 'CODE')[0].textContent;
  assert(source === 'ATA.zip', 'source filename shown, got ' + source);
  const meta = sectionEl().queryAll((e) => e.className.includes('gtamap-raw-detail__meta'))[0].textContent;
  assert(meta === 'ADM0 · 2022', 'level/year metadata preserved, got ' + meta);
});

check('normal state again hides card (no duplicate when Canvas becomes normal)', () => {
  dom.shell.setAttribute('data-map-state', 'normal');
  notify();
  assert(sectionEl().hidden === true, 'hidden when normal');
});

check('degraded again re-shows card (true final SVG fallback still runs)', () => {
  dom.shell.setAttribute('data-map-state', 'degraded');
  notify();
  assert(sectionEl().hidden === false, 'visible again');
});

check('close button hides and suppresses the same selection', () => {
  closeBtn().dispatch('click');
  assert(sectionEl().hidden === true, 'closed');
  dom.doc.dispatch('gtamap:selectionchange', { detail: featureDetail() });
  assert(sectionEl().hidden === true, 'same selection stays closed');
  dom.doc.dispatch('gtamap:selectionchange', { detail: featureDetail({ unit_id: 'ATA-002' }) });
  assert(sectionEl().hidden === false, 'new selection reopens');
});

check('Escape closes the card', () => {
  dom.doc.dispatch('keydown', { key: 'Escape' });
  assert(sectionEl().hidden === true, 'closed by Escape');
});

check('non-full quality / selectionclear drop the preview', () => {
  dom.doc.dispatch('gtamap:selectionchange', { detail: featureDetail({ geometry_quality: 'preview' }) });
  assert(sectionEl().hidden === true, 'preview quality hidden');
  dom.doc.dispatch('gtamap:selectionchange', { detail: featureDetail() });
  assert(sectionEl().hidden === false, 'full selection visible');
  dom.doc.dispatch('gtamap:selectionclear', {});
  assert(sectionEl().hidden === true, 'cleared');
});

check('all nine languages carry truthful Equal Earth / EPSG:8857 labels', () => {
  const langs = ['en', 'zh', 'ja', 'fr', 'ko', 'pt', 'de', 'hi', 'es'];
  for (const code of langs) {
    lang = code;
    if (langCb) langCb();
    dom.doc.dispatch('gtamap:selectionchange', { detail: featureDetail({ unit_id: 'ATA-001' }) });
    const note = sectionEl().queryAll((e) => e.className.includes('gtamap-raw-detail__note'))[0].textContent;
    assert(/Equal[- ]Earth/.test(note), code + ' note lacks Equal Earth: ' + note);
    assert(note.includes('EPSG:8857'), code + ' note lacks EPSG:8857: ' + note);
    assert(!/shape preview only|仅作形状预览/i.test(note), code + ' stale shape-only wording');
    const svg = svgEl();
    assert(/Equal[- ]Earth/.test(svg.getAttribute('aria-label') || ''), code + ' svg label lacks Equal Earth');
    assert((svg.getAttribute('aria-label') || '').includes('测试区'), code + ' svg label lacks name');
  }
  lang = 'en';
  if (langCb) langCb();
});

check('map-state detection: normal/initializing/engine/legacy/final degraded', () => {
  const shell = dom.shell;
  const prevState = shell.getAttribute('data-map-state');
  shell.setAttribute('data-map-state', 'normal');
  assert(domApi.isDegraded() === false, 'normal -> false');
  shell.setAttribute('data-map-state', 'degraded');
  assert(domApi.isDegraded() === true, 'degraded -> true');
  shell.setAttribute('data-map-state', 'initializing');
  assert(domApi.isDegraded() === false, 'initializing -> false');
  shell.removeAttribute('data-map-state');
  // actual equal-area OpenLayers-like engine
  global.GTAMAP_MAP = { getView() {}, getLayers() {}, isReady() { return true; } };
  assert(domApi.isDegraded() === false, 'usable OL engine -> false');
  delete global.GTAMAP_MAP;
  global.GTAMAP_MAP_ENGINE = { isReady() { return true; }, projection: 'EPSG:8857' };
  assert(domApi.isDegraded() === false, 'usable equal-earth engine -> false');
  delete global.GTAMAP_MAP_ENGINE;
  // adapter factory module is not an active map instance
  global.GTAMAP_EQUAL_EARTH_MAP = { create() { return {}; } };
  assert(domApi.isDegraded() === true, 'factory module alone is not an engine; legacy fallback true');
  delete global.GTAMAP_EQUAL_EARTH_MAP;
  // Canvas normal must stay non-degraded even when WebGL/MapLibre are disabled
  global.__MAPLIBRE_LOAD_FAILED__ = true;
  delete global.maplibregl;
  delete global.WebGLRenderingContext;
  shell.setAttribute('data-map-state', 'normal');
  assert(domApi.isDegraded() === false, 'normal Canvas with WebGL off -> false');
  dom.doc.dispatch('gtamap:selectionchange', { detail: featureDetail({ unit_id: 'ATA-WebGL-Off' }) });
  assert(sectionEl().hidden === true, 'normal Canvas + WebGL off does not pop the card');
  // legacy final fallback with no map state and no maplibre
  shell.removeAttribute('data-map-state');
  assert(domApi.isDegraded() === true, 'legacy no-WebGL/no-state -> true');
  delete global.__MAPLIBRE_LOAD_FAILED__;
  // degraded wins even if an engine exists (true final SVG fallback)
  shell.setAttribute('data-map-state', 'degraded');
  global.GTAMAP_MAP = { getView() {}, getLayers() {} };
  assert(domApi.isDegraded() === true, 'degraded wins -> true');
  delete global.GTAMAP_MAP;
  shell.setAttribute('data-map-state', prevState || 'normal');
});

check('card render leaves source feature geometry/properties unchanged', () => {
  const d = featureDetail();
  const before = JSON.stringify(d.feature);
  dom.shell.setAttribute('data-map-state', 'degraded');
  dom.doc.dispatch('gtamap:selectionchange', { detail: d });
  notify();
  assert(JSON.stringify(d.feature) === before, 'source feature untouched');
  assert(d.geometry_quality === 'full', 'quality metadata untouched');
});

/* ---------------- cleanup ---------------- */
delete global.document;
delete global.MutationObserver;
delete global.GTAMAP_I18N;
delete global.GTAMAP_MAP;
delete global.GTAMAP_MAP_ENGINE;
delete global.GTAMAP_EQUAL_EARTH_MAP;
delete global.maplibregl;
delete global.__MAPLIBRE_LOAD_FAILED__;
global.GTAMAP_EQUAL_EARTH_GEOMETRY = GEO;

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) {
  for (const f of failed) console.error('\nFAILED:', f.name, '\n', f.error);
  process.exit(1);
}
process.exit(0);
