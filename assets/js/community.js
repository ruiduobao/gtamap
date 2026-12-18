/* ==========================================================================
   GTAmap — 社区共享地图编辑页 / Community map editor
   --------------------------------------------------------------------------
   COMMUNITY_TEXTS is the canonical English key table (prefix community.*).
   Dynamic text uses window.communityText(key, fallback, params); static HTML
   uses data-community-i18n="key". No external CDN or build step.
   ========================================================================== */
(function () {
  'use strict';

  var COMMUNITY_TEXTS = {
    'community.app.title': 'Community map editor',
    'community.meta.desc': 'Inspect and edit GTAmap administrative units: attributes, boundaries, sources and version history on a coordinate map.',
    'community.nav.map': 'Map explorer',
    'community.entry.map': 'Community map editor →',
    'community.entry.mapSub': 'Shared boundary & attribute editing',
    'community.entry.editUnit': 'Edit in community editor →',
    'community.entry.viewUnit': 'View in community editor →',
    'community.entry.searchUnit': 'Search in community editor →',
    'community.skip': 'Skip to map',
    'community.conn.loading': 'Connecting…',
    'community.conn.ok': 'Shared editing online',
    'community.conn.static': 'Static site · read-only',
    'community.conn.offline': 'Offline · read-only',
    'community.conn.unavailable': 'Read-only · editing unavailable',
    'community.banner.static': 'Static site: no editing backend is connected. Browsing is read-only; changes cannot be saved.',
    'community.banner.offline': 'Cannot reach the editing server. Your draft stays in this tab.',
    'community.banner.unavailable': 'Editing service unavailable — browsing is read-only.',
    'community.banner.local': 'Showing published web boundary layer served by this site (read-only).',
    'community.retry': 'Retry',
    'community.level.label': 'Level',
    'community.level.adm0': 'Country / territory (ADM0)',
    'community.level.adm1': 'First-level (ADM1)',
    'community.level.adm2': 'Second-level (ADM2)',
    'community.year.label': 'Year',
    'community.search.label': 'Search units',
    'community.search.placeholder': 'Name, unit_id or ISO3…',
    'community.search.empty': 'No matching units in {level} · {year}.',
    'community.search.error': 'Search failed — check your connection and retry.',
    'community.map.aria': 'Administrative boundaries coordinate map',
    'community.map.loading': 'Loading boundaries…',
    'community.map.empty': 'No units for {level} · {year}.',
    'community.map.error': 'Boundaries unavailable for {level} · {year}. Try another year or level, or Retry.',
    'community.map.locator': 'Showing countries as a locator; {level} boundaries are not available.',
    'community.map.locatorStatic': 'Selected level {level} cannot be queried in static mode. Showing same-origin published ADM0 countries as a locator only ({year}).',
    'community.map.selectedNote': 'Backdrop: published ADM0 locator. Outlined shape: this unit at version {version}.',
    'community.map.coords': 'Lon {lon} · Lat {lat}',
    'community.map.zoomIn': 'Zoom in',
    'community.map.zoomOut': 'Zoom out',
    'community.map.fit': 'Fit view',
    'community.map.basemap': 'Basemap',
    'community.feedback': 'Feedback',
    'community.license.contribution': 'Original contributions are offered under CC BY 4.0. Submit only content you have the right to provide, and keep each source’s original licence.',
    'community.legend.selected': 'Selected',
    'community.legend.draft': 'Unsaved draft',
    'community.legend.readonly': 'Read-only (CHN/TWN)',
    'community.hover.readonly': 'read-only',
    'community.draw.hint': 'Click the map to add vertices',
    'community.draw.undo': 'Undo',
    'community.draw.finish': 'Finish',
    'community.draw.cancel': 'Cancel',
    'community.panel.show': 'Edit panel',
    'community.panel.hide': 'Hide editor',
    'community.panel.title': 'Editor',
    'community.panel.selectTitle': 'Select a unit',
    'community.panel.selectHint': 'Click a unit on the map or search to inspect and edit it.',
    'community.panel.new': 'New polygon',
    'community.panel.cancel': 'Cancel',
    'community.simple.edit': 'Edit',
    'community.simple.source': 'Source',
    'community.simple.noSource': 'No source available',
    'community.simple.geometry': 'Boundary tools',
    'community.simple.viewSource': 'View source',
    'community.simple.history': 'History',
    'community.simple.details': 'Details',
    'community.simple.exitEdit': 'Exit editing',
    'community.auth.signIn': 'Sign in',
    'community.auth.signOut': 'Sign out',
    'community.auth.register': 'Create account',
    'community.auth.signedInAs': 'Signed in as {username}',
    'community.auth.switchToRegister': 'New here? Create an account',
    'community.auth.switchToLogin': 'Already registered? Sign in',
    'community.auth.username': 'Username',
    'community.auth.identifier': 'Email or username',
    'community.auth.email': 'Email',
    'community.auth.nickname': 'Display name (optional)',
    'community.auth.password': 'Password',
    'community.auth.hint': 'Sign in with your email, or with your existing username, and your password. New accounts use email and password.',
    'community.auth.hintRegister': 'Email and password (8–128 characters). Creating an account signs you in immediately.',
    'community.auth.nicknameHint': 'Optional. 3–32 letters, digits, _ . - · If blank, the server assigns a name.',
    'community.auth.close': 'Close',
    'community.auth.loginRequired': 'Sign in to edit attributes or geometry.',
    'community.auth.sessionExpired': 'Your session expired. Sign in again — your draft is kept.',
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
    'community.auth.busy': 'Please wait…',
    'community.auth.signedOut': 'Signed out.',
    'community.unit.version': 'Version {version}',
    'community.unit.frozen': 'Editing is currently frozen; this unit is read-only.',
    'community.quality.preview': 'Preview geometry',
    'community.quality.full': 'Full geometry',
    'community.quality.community': 'Community geometry',
    'community.quality.unknown': 'Geometry quality unknown',
    'community.unit.editable': 'Editable',
    'community.unit.readonly': 'Read-only',
    'community.unit.readonlyNote': 'CHN/TWN units are maintained by the baseline and cannot be edited here.',
    'community.unit.readonlyOther': 'This unit is read-only.',
    'community.version.viewingOld': 'Viewing version {version} — read-only.',
    'community.version.backToCurrent': 'Back to current version',
    'community.attr.name': 'Name',
    'community.attr.iso3': 'ISO3',
    'community.attr.nameRequired': 'Name is required.',
    'community.attr.iso3Invalid': 'ISO3 must be 3 letters (A–Z).',
    'community.geom.title': 'Geometry',
    'community.geom.rawShort': 'Original vector',
    'community.geom.rawLoad': 'Load original vector (read-only)',
    'community.geom.rawHide': 'Hide original vector',
    'community.geom.rawLoading': 'Loading original vector…',
    'community.geom.rawUnavailable': 'Original vector is unavailable for this unit.',
    'community.geom.source.baseline': 'Published baseline',
    'community.geom.source.community': 'Community revision',
    'community.geom.previewWarning': 'Preview geometry (simplified or clipped) cannot be vertex-edited or saved. Redraw the complete polygon or import an exact boundary.',
    'community.geom.previewStatic': 'Preview geometry (simplified or clipped) is read-only in static mode: vertex drag, redraw and GeoJSON import require the editing backend. The published original remains v0.',
    'community.geom.previewInfo': 'Preview geometry (simplified or clipped) from the published baseline preview; this historical version is read-only.',
    'community.geom.editVertices': 'Edit vertices',
    'community.geom.stopVertices': 'Done',
    'community.geom.redraw': 'Redraw from scratch',
    'community.geom.draw': 'Draw polygon',
    'community.geom.import': 'Import GeoJSON',
    'community.geom.reset': 'Reset geometry',
    'community.geom.clear': 'Clear geometry',
    'community.geom.vertexHint': 'Drag handles to move vertices.',
    'community.geom.vertexLimit': 'Showing {shown} of {total} vertices in view — zoom in for more.',
    'community.geom.vertices': '{n} vertices',
    'community.geom.kind.vertex': 'Vertex edits',
    'community.geom.kind.redraw': 'Full redraw',
    'community.geom.kind.import': 'Imported GeoJSON',
    'community.geom.kind.draw': 'Drawn polygon',
    'community.geom.importHint': 'Paste or load a Polygon, MultiPolygon, Feature or FeatureCollection. Coordinates are kept exactly.',
    'community.geom.importFile': 'Choose file',
    'community.geom.importApply': 'Use this geometry',
    'community.geom.importOk': 'Valid {type}: {vertices} vertices.',
    'community.geom.errJson': 'Invalid JSON: {msg}',
    'community.geom.errType': 'Geometry must be Polygon or MultiPolygon.',
    'community.geom.errEmpty': 'No Polygon or MultiPolygon found.',
    'community.geom.errRing': 'Polygon {polygon}, ring {ring}: at least 4 positions are required.',
    'community.geom.errClosed': 'Polygon {polygon}, ring {ring}: ring must be closed (first and last positions equal).',
    'community.geom.errCoord': 'Invalid coordinate at polygon {polygon}, ring {ring}, position {index}.',
    'community.geom.errRange': 'Coordinate out of range at polygon {polygon}, ring {ring}, position {index}.',
    'community.geom.errArea': 'Polygon {polygon}, ring {ring} has zero area.',
    'community.geom.errDraw': 'Add at least 3 distinct vertices before finishing.',
    'community.geom.errShape': 'Invalid GeoJSON structure.',
    'community.evidence.title': 'Source & comment',
    'community.evidence.source': 'Source URL',
    'community.evidence.sourcePlaceholder': 'https://…',
    'community.evidence.comment': 'What changed and why',
    'community.evidence.commentPlaceholder': 'Describe the change and the evidence…',
    'community.evidence.required': 'Source URL and comment are required.',
    'community.evidence.sourceInvalid': 'Enter a valid http(s) source URL.',
    'community.evidence.commentRequired': 'Add a comment describing the change.',
    'community.save.review': 'Preview & save',
    'community.save.confirm': 'Save change',
    'community.save.back': 'Keep editing',
    'community.save.title': 'Preview change',
    'community.save.newUnit': 'New unit',
    'community.save.noGeometry': 'No geometry change — attributes only',
    'community.save.geometry': '{kind}: {type}, {vertices} vertices',
    'community.save.previewKept': 'Preview geometry will not be submitted.',
    'community.save.nothing': 'Make a change to attributes or geometry first.',
    'community.save.saving': 'Saving…',
    'community.save.success': 'Saved — now version {version}.',
    'community.save.error': 'Could not save: {msg}',
    'community.toast.created': 'New unit created — version {version}.',
    'community.toast.unsaved': 'Unsaved changes. Save or reset before switching units.',
    'community.recent.title': 'Recent edits',
    'community.recent.refresh': 'Refresh',
    'community.recent.loading': 'Loading recent edits…',
    'community.recent.empty': 'No recorded edits for {level} · {year} yet.',
    'community.recent.error': 'Recent edits unavailable.',
    'community.history.title': 'History & contributors',
    'community.history.publicNote': 'Community revisions are publicly readable with contributor, date, source and reason.',
    'community.history.baseline': 'Published original (v0)',
    'community.history.loading': 'Loading history…',
    'community.history.empty': 'No recorded history yet.',
    'community.history.error': 'History unavailable.',
    'community.history.current': 'current',
    'community.history.viewVersion': 'View version {version}',
    'community.history.source': 'Source',
    'community.history.noComment': '(no comment)',
    'community.conflict.title': 'This unit changed while you were editing',
    'community.conflict.body': 'Your change was not saved. You started from version {ours}; the latest server version is {latest}. Your draft is still here — choose how to continue.',
    'community.conflict.keep': 'Load latest & keep my edits',
    'community.conflict.discard': 'Load latest & discard my edits',
    'community.conflict.copy': 'Copy my draft (JSON)',
    'community.conflict.history': 'View history',
    'community.conflict.remoteGeom': 'The latest geometry differs from the geometry your vertex edits started from. Saving will overwrite it with your draft.',
    'community.conflict.kept': 'Latest version loaded; your edits were re-applied. Review and save again.',
    'community.conflict.discarded': 'Latest version loaded; local edits discarded.',
    'community.conflict.copied': 'Draft copied.',
    'community.error.ambiguous': 'This identifier matches more than one unit. Search by name or unit_id and select the exact unit before saving.',
    'community.error.tooLarge': 'Request too large ({size} MB). Geometry must be ≤6 MB and the whole request ≤8 MB.',
    'community.error.copyFail': 'Could not copy automatically — select the draft text manually.',
    'community.error.network': 'Network error — check your connection.',
    'community.error.generic': 'Something went wrong. Please try again.',
    'community.error.unit': 'This unit could not be loaded.',
    'community.error.validation': 'The server rejected this change: {msg}',
    'community.error.authRequired': 'Sign in to save changes.',
    'community.error.readonly': 'This unit is read-only and cannot be saved.',
    'community.error.previewBlocked': 'Preview geometry cannot be saved directly. Redraw or import a complete boundary first.',
    'community.error.forbidden': 'You do not have permission to change this unit.'
  };
  window.COMMUNITY_TEXTS = COMMUNITY_TEXTS;

  var API_BASE = '/api/community';
  var YEARS_DEFAULT = [2000, 2010, 2020, 2025];
  var LEVELS_DEFAULT = ['adm0', 'adm1', 'adm2'];
  var LEVEL_TAGS = { adm0: 'ADM0', adm1: 'ADM1', adm2: 'ADM2' };
  var LEVEL_TO_API = { adm0: 0, adm1: 1, adm2: 2 };
  var API_TO_LEVEL = { '0': 'adm0', '1': 'adm1', '2': 'adm2' };
  var RESTRICTED_ISO = { CHN: 1, TWN: 1 };
  var MAX_GEOM_BYTES = 6 * 1024 * 1024;
  var MAX_REQ_BYTES = 8 * 1024 * 1024;
  var MAX_HANDLES = 600;
  var WORLD = 16384;
  var CONTINENTS = ['africa', 'asia', 'europe', 'north_america', 'south_america', 'oceania', 'other'];
  var MAX_LOCAL_JSON_BYTES = 30 * 1024 * 1024;

  function $(id) { return document.getElementById(id); }
  function T(key, params) { return communityT(key, COMMUNITY_TEXTS[key], params); }
  function communityT(key, fallback, params) {
    var fb = (fallback === undefined || fallback === null || fallback === '') ? (COMMUNITY_TEXTS[key] || key) : fallback;
    var out = fb;
    var resolved = false;
    if (typeof window.communityText === 'function') {
      try {
        var v = window.communityText(key, fb, params);
        if (typeof v === 'string' && v) { out = v; resolved = true; }
      } catch (e) { /* fallback below */ }
    }
    if ((!resolved || out === fb) && typeof window.t === 'function') {
      try {
        var v2 = window.t(key, params);
        if (typeof v2 === 'string' && v2 && v2 !== key) out = v2;
      } catch (e2) { /* ignore */ }
    }
    if (typeof out !== 'string') out = String(fb);
    if (params) {
      out = out.replace(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}|\{([A-Za-z0-9_.-]+)\}/g, function (m, a, b) {
        var n = a || b;
        return (params[n] !== undefined && params[n] !== null) ? String(params[n]) : m;
      });
    }
    return out;
  }
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function r2(v) { return Math.round(v * 100) / 100; }
  function esc(s) {
    if (s === null || s === undefined) return '';
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function escAttr(s) { return esc(s); }
  function byteLength(str) {
    try {
      if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str).length;
    } catch (e) { /* ignore */ }
    try { return new Blob([str]).size; } catch (e2) { return str.length * 3; }
  }
  function fmtInt(n) {
    var v = Number(n);
    if (!isFinite(v)) return '—';
    try { return new Intl.NumberFormat(undefined).format(v); } catch (e) { return String(v); }
  }
  function formatTime(raw) {
    if (!raw) return '';
    var d = new Date(raw);
    if (isNaN(d.getTime())) return String(raw);
    var lang = 'en';
    try { if (window.GTAMAP_I18N && window.GTAMAP_I18N.getHtmlLang) lang = window.GTAMAP_I18N.getHtmlLang(); } catch (e) { /* ignore */ }
    try {
      return new Intl.DateTimeFormat(lang || undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);
    } catch (e2) { return d.toISOString().slice(0, 16).replace('T', ' '); }
  }
  function isHttpUrl(raw) {
    if (!raw || typeof raw !== 'string') return false;
    var s = raw.trim();
    if (!s || /\s/.test(s)) return false;
    try {
      var u = new URL(s);
      return (u.protocol === 'http:' || u.protocol === 'https:') && !!u.hostname;
    } catch (e) { return false; }
  }
  function normalizeLevel(v) {
    if (v === 0 || v === '0') return 'adm0';
    if (v === 1 || v === '1') return 'adm1';
    if (v === 2 || v === '2') return 'adm2';
    var s = String(v === null || v === undefined ? '' : v).trim().toLowerCase();
    if (s === '0' || s === 'adm0' || s === 'adm_0') return 'adm0';
    if (s === '1' || s === 'adm1' || s === 'adm_1') return 'adm1';
    if (s === '2' || s === 'adm2' || s === 'adm_2') return 'adm2';
    return s;
  }
  function levelToApi(level) {
    if (typeof level === 'number') return level;
    var norm = normalizeLevel(level);
    return LEVEL_TO_API[norm] !== undefined ? LEVEL_TO_API[norm] : 0;
  }
  function isoRestricted(iso3) {
    return !!RESTRICTED_ISO[String(iso3 || '').trim().toUpperCase()];
  }
  function isPolygonal(geom) {
    return !!(geom && (geom.type === 'Polygon' || geom.type === 'MultiPolygon') && Array.isArray(geom.coordinates));
  }
  function cloneGeometry(geom) {
    if (!geom) return null;
    try { return JSON.parse(JSON.stringify(geom)); } catch (e) { return null; }
  }

  /* ----------------------------------------------------------------------
     DOM refs and state
     ---------------------------------------------------------------------- */
  var el = {};
  function cacheEls() {
    el.mapWrap = $('cm-map-wrap');
    el.mapCanvas = $('cm-map-canvas');
    el.basemapLayer = $('cm-basemap-layer');
    el.basemapControl = $('cm-basemap-control');
    el.basemapGroup = $('cm-basemap-group');
    el.basemapAttribution = $('cm-basemap-attribution');
    el.rawLayer = $('cm-raw-layer');
    el.rawGroup = $('cm-raw-group');
    el.rawToggle = $('cm-raw-toggle');
    el.feedbackLink = $('cm-feedback-link');
    el.geomPill = $('cm-geom-pill');
    el.svg = $('cm-map');
    el.world = $('cm-world');
    el.graticule = $('cm-graticule');
    el.context = $('cm-context');
    el.selectedPath = $('cm-selected-ref');
    el.draftPath = $('cm-draft-path');
    el.overlay = $('cm-overlay');
    el.handles = $('cm-handles');
    el.draw = $('cm-draw');
    el.labels = $('cm-labels');
    el.mapStatus = $('cm-map-status');
    el.hover = $('cm-hover');
    el.zoomIn = $('cm-zoom-in');
    el.zoomOut = $('cm-zoom-out');
    el.fit = $('cm-fit');
    el.legend = $('cm-legend');
    el.scale = $('cm-scale');
    el.scaleBar = $('cm-scale-bar');
    el.scaleText = $('cm-scale-text');
    el.coords = $('cm-coords');
    el.drawBar = $('cm-draw-bar');
    el.drawHint = $('cm-draw-hint');
    el.panel = $('cm-panel');
    el.panelToggle = $('cm-panel-toggle');
    el.panelClose = $('cm-panel-close');
    el.panelTitle = $('cm-panel-title');
    el.panelBody = $('cm-panel-body');
    el.conn = $('cm-conn');
    el.connText = $('cm-conn-text');
    el.mapLink = $('cm-map-link');
    el.banner = $('cm-banner');
    el.auth = $('cm-auth');
    el.authDialog = $('cm-auth-dialog');
    el.authForm = $('cm-auth-form');
    el.authTitle = $('cm-auth-title');
    el.authClose = $('cm-auth-close');
    el.authNotice = $('cm-auth-notice');
    el.authError = $('cm-auth-error');
    el.authUser = $('cm-auth-username');
    el.authUserLabel = $('cm-auth-user-label');
    el.authHint = $('cm-auth-hint');
    el.authNicknameWrap = $('cm-auth-nickname-wrap');
    el.authNickname = $('cm-auth-nickname');
    el.authPass = $('cm-auth-password');
    el.authSubmit = $('cm-auth-submit');
    el.authSwitch = $('cm-auth-switch');
    el.authGithub = $('cm-auth-github');
    el.authGithubBtn = $('cm-auth-github-btn');
    el.searchInput = $('cm-search-input');
    el.searchResults = $('cm-search-results');
    el.levelSeg = $('cm-level-seg');
    el.yearSeg = $('cm-year-seg');
    el.newBtn = $('cm-new-btn');
    el.toast = $('cm-toast');
  }

  var state = {
    backend: 'loading',
    status: null,
    available: true,
    frozen: false,
    matrix: null,
    years: YEARS_DEFAULT.slice(),
    levels: LEVELS_DEFAULT.slice(),
    username: null,
    year: 2025,
    level: 'adm0',
    context: { data: null, loading: false, error: null, reqId: 0 },
    viewItems: [],
    locatorMode: false,
    contextLevels: {},
    basemap: { controller: null, desc: null, activeId: 'none', status: 'idle', failedId: '', raf: null, loadTimer: null, tiles: {}, failedLayers: {}, readyMarked: false, lastError: '' },
    raw: { toggle: false, token: 0, key: '', loading: false, error: '', feature: null, meta: null, abort: null },
    selected: null,
    create: null,
    mode: 'browse',
    draw: { points: [], hover: null, error: '', snapshot: null },
    panelOpen: true,
    search: { q: '', items: [], loading: false, error: null, active: -1, timer: null, reqId: 0, open: false },
    recent: { loading: false, items: [], error: null, key: '' },
    history: { loading: false, items: [], error: null, unitId: '' },
    ui: { recentOpen: false, historyOpen: false, importOpen: false, geometryOpen: false },
    auth: { mode: 'login', notice: '', error: '', busy: false, githubEnabled: false, githubChecked: false, githubLoading: false, externalPending: false, externalBusy: false },
    conflict: null,
    reviewOpen: false,
    pendingSummary: null,
    saving: false,
    actionError: '',
    importText: '',
    importStatus: null,
    localMode: false,
    deepLink: {},
    scopeError: '',
    idem: null,
    hoverItem: null,
    hoverEl: null,
    hoverFid: -1,
    vertexInfo: null,
    pendingCreate: false,
    contextPromise: null,
    unitReqId: 0,
    historyReqId: 0,
    recentReqId: 0,
    toastTimer: null,
    langTimer: null
  };
  var view = { scale: 800, cx: 0.5, cy: 0.5, width: 900, height: 600, initialized: false };
  var MAX_SCALE = 900000;

  function cacheKey() { return state.year + '|' + state.level; }

  /* ----------------------------------------------------------------------
     API helpers
     ---------------------------------------------------------------------- */
  function apiUrl(path, params) {
    var url = API_BASE + path;
    if (params) {
      var parts = [];
      for (var k in params) {
        if (!Object.prototype.hasOwnProperty.call(params, k)) continue;
        var v = params[k];
        if (v === undefined || v === null) continue;
        parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(v)));
      }
      if (parts.length) url += (url.indexOf('?') === -1 ? '?' : '&') + parts.join('&');
    }
    return url;
  }
  function apiFetch(method, path, params, body, timeoutMs, extraHeaders) {
    var url = apiUrl(path, params);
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
    if (extraHeaders) {
      for (var hk in extraHeaders) {
        if (Object.prototype.hasOwnProperty.call(extraHeaders, hk)) opts.headers[hk] = extraHeaders[hk];
      }
    }
    if (body !== undefined && body !== null && method !== 'GET' && method !== 'HEAD') {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    if (controller) opts.signal = controller.signal;
    return fetch(url, opts).then(function (res) {
      return res.text().then(function (text) {
        clearTimeout(timer);
        var json = null;
        try { json = JSON.parse(text); } catch (e) { json = null; }
        return {
          ok: !!res.ok, status: res.status, json: json, text: text,
          contentType: res.headers.get('content-type') || ''
        };
      });
    }).catch(function (err) {
      clearTimeout(timer);
      return {
        ok: false, status: 0, network: true, json: null, text: '',
        error: timedOut ? 'timeout' : ((err && err.message) || 'network')
      };
    });
  }
  function extractServerMessage(res) {
    if (!res) return '';
    var j = res.json;
    if (j && typeof j === 'object') {
      if (typeof j.message === 'string' && j.message) return j.message;
      if (typeof j.error === 'string' && j.error && !/^[a-z_]+$/.test(j.error)) return j.error;
      if (j.error && typeof j.error === 'object' && typeof j.error.message === 'string') return j.error.message;
      if (typeof j.detail === 'string') return j.detail;
      if (j.detail && typeof j.detail === 'object' && typeof j.detail.message === 'string') return j.detail.message;
    }
    if (res.text && res.text.length <= 300 && res.text.indexOf('<') === -1) return res.text.trim();
    return '';
  }
  function errorCode(res) {
    if (!res || !res.json) return '';
    var j = res.json, cands = [j.error, j.code, j.error && j.error.code, j.detail && j.detail.code, j.detail && j.detail.error];
    for (var i = 0; i < cands.length; i++) {
      if (typeof cands[i] === 'string' && cands[i]) return cands[i];
    }
    return '';
  }
  function responseCurrentVersion(res) {
    if (!res || !res.json) return null;
    var j = res.json;
    var cands = [j.current_version, j.version, j.current && j.current.version,
      j.error && j.error.current_version, j.detail && j.detail.current_version];
    for (var i = 0; i < cands.length; i++) {
      var n = Number(cands[i]);
      if (cands[i] !== undefined && cands[i] !== null && isFinite(n)) return n;
    }
    return null;
  }

  /* ----------------------------------------------------------------------
     Status / levels / matrix
     ---------------------------------------------------------------------- */
  function normalizeStatus(j) {
    state.status = j || {};
    state.available = state.status.available !== false;
    state.frozen = state.status.frozen === true;
    state.matrix = (state.status.matrix && typeof state.status.matrix === 'object') ? state.status.matrix : null;

    var years = null;
    if (Array.isArray(state.status.years) && state.status.years.length) {
      years = state.status.years;
    } else if (state.matrix) {
      var yk = [];
      Object.keys(state.matrix).forEach(function (k) {
        var v = state.matrix[k];
        if (/^\d{4}$/.test(k)) { yk.push(Number(k)); return; }
        if (v && typeof v === 'object') {
          Object.keys(v).forEach(function (k2) { if (/^\d{4}$/.test(k2)) yk.push(Number(k2)); });
        }
      });
      if (yk.length) years = yk;
    }
    years = (years || YEARS_DEFAULT).map(Number).filter(function (n) { return isFinite(n); });
    var seenY = {};
    years = years.filter(function (n) { if (seenY[n]) return false; seenY[n] = 1; return true; }).sort(function (a, b) { return a - b; });
    if (!years.length) years = YEARS_DEFAULT.slice();
    state.years = years;

    var levels = null;
    if (Array.isArray(state.status.levels)) levels = state.status.levels;
    else if (state.status.levels && typeof state.status.levels === 'object') levels = Object.keys(state.status.levels);
    if ((!levels || !levels.length) && state.matrix) {
      var lk = Object.keys(state.matrix);
      var cand = lk.filter(function (k) { return /^(\d|adm[012])$/i.test(String(k).trim()); });
      if (cand.length) levels = cand;
    }
    if (!levels || !levels.length) levels = LEVELS_DEFAULT.slice();
    var normLevels = [];
    levels.forEach(function (l) {
      var n = normalizeLevel(l);
      if ((n === 'adm0' || n === 'adm1' || n === 'adm2') && normLevels.indexOf(n) === -1) normLevels.push(n);
    });
    if (!normLevels.length) normLevels = LEVELS_DEFAULT.slice();
    normLevels.sort(function (a, b) { return LEVEL_TO_API[a] - LEVEL_TO_API[b]; });
    state.levels = normLevels;
  }
  function statusMatrixLevelEntry(year, level) {
    var m = state.matrix;
    if (!m) return null;
    var apiLevel = String(levelToApi(level));
    var keys = [apiLevel, normalizeLevel(level), (level || '').toUpperCase()];
    // year -> level entry shape
    var yearKeys = [String(year), String(year)];
    for (var yi = 0; yi < yearKeys.length; yi++) {
      if (Object.prototype.hasOwnProperty.call(m, yearKeys[yi])) {
        var yv = m[yearKeys[yi]];
        if (yv && typeof yv === 'object') {
          for (var ki = 0; ki < keys.length; ki++) {
            if (Object.prototype.hasOwnProperty.call(yv, keys[ki])) return yv[keys[ki]];
          }
        }
      }
    }
    // level -> year entry shape
    for (var li = 0; li < keys.length; li++) {
      if (Object.prototype.hasOwnProperty.call(m, keys[li])) {
        var lv = m[keys[li]];
        if (lv && typeof lv === 'object') {
          if (Object.prototype.hasOwnProperty.call(lv, String(year))) return lv[String(year)];
          if (Object.prototype.hasOwnProperty.call(lv, String(level))) return lv[String(level)];
          if (Array.isArray(lv.years)) return lv.years.indexOf(year) !== -1 ? { available: true } : { available: false };
          if (typeof lv.available === 'boolean') return lv;
        }
        return lv;
      }
    }
    return null;
  }
  function entryAvailable(entry) {
    if (entry === null || entry === undefined) return null;
    if (typeof entry === 'boolean') return entry;
    if (typeof entry === 'number') return entry !== 0;
    if (typeof entry === 'string') {
      var s = entry.trim().toLowerCase();
      if (s === 'true' || s === '1' || s === 'available' || s === 'yes') return true;
      if (s === 'false' || s === '0' || s === 'unavailable' || s === 'no' || s === 'not_published') return false;
      return null;
    }
    if (Array.isArray(entry)) return entry.length > 0;
    if (typeof entry === 'object') {
      if (typeof entry.available === 'boolean') return entry.available;
      if (typeof entry.available === 'string') return entryAvailable(entry.available);
      if (typeof entry.reason === 'string' && /not_published|unavailable/i.test(entry.reason)) return false;
      if (Array.isArray(entry.files)) return entry.files.length > 0;
      return true;
    }
    return null;
  }
  function levelAvailable(year, level) {
    var entry = statusMatrixLevelEntry(year, level);
    var av = entryAvailable(entry);
    if (av !== null) return av;
    if (!state.matrix) return level === 'adm2' ? Number(year) === 2025 : LEVELS_DEFAULT.indexOf(level) !== -1;
    // matrix exists but no info for this pair: fall back conservatively
    return level === 'adm2' ? Number(year) === 2025 : true;
  }
  function pickLevelForYear(year, preferred) {
    if (preferred && levelAvailable(year, preferred)) return preferred;
    var order = ['adm1', 'adm0', 'adm2'];
    for (var i = 0; i < order.length; i++) {
      if (state.levels.indexOf(order[i]) !== -1 && levelAvailable(year, order[i])) return order[i];
    }
    for (var j = state.levels.length - 1; j >= 0; j--) {
      if (levelAvailable(year, state.levels[j])) return state.levels[j];
    }
    return state.levels[0] || 'adm0';
  }

  /* ----------------------------------------------------------------------
     URL params
     ---------------------------------------------------------------------- */
  var revisionRequested = null;
  var revisionAnchorPending = '';
  var revisionBaselineEvidence = null;
  var baselineEvidenceToken = 0;
  var baselineEvidenceInflightKey = '';
  function openRevisionAnchor(hash, detailsId) {
    if (window.location.hash !== hash || revisionAnchorPending !== hash) return;
    var details = document.getElementById(detailsId);
    if (!details) return;
    revisionAnchorPending = '';
    if (hash === '#history') state.ui.historyOpen = true;
    else state.ui.recentOpen = true;
    details.open = true;
    ensurePanelOpen();
    var anchor = document.getElementById(hash.slice(1)) || details;
    if (anchor.scrollIntoView) anchor.scrollIntoView({ block: 'start' });
  }
  function requestRevisionAnchor() {
    var hash = window.location.hash;
    revisionAnchorPending = hash === '#history' || hash === '#changes' ? hash : '';
    if (revisionAnchorPending) openRevisionAnchor(hash, hash === '#history' ? 'cm-history-details' : 'cm-recent-details');
  }
  function isCommunityPagePath(path) {
    return /(?:^|\/)community(?:\.html)?\/?$/i.test(String(path || ''));
  }
  function openRevisionLink(url, event) {
    if (state.backend !== 'ok') return false;
    if (!isCommunityPagePath(url.pathname) || !isCommunityPagePath(window.location.pathname)) return false;
    var sp = url.searchParams;
    var id = sp.get('id') || sp.get('unit_id') || '';
    if (!id) return false;
    var ys = sp.get('year');
    if (ys !== null && ys !== '') {
      var yn = Number(ys);
      if (!isFinite(yn) || yn !== Number(state.year)) return false;
    }
    var ls = sp.get('level');
    if (ls !== null && ls !== '') {
      if (normalizeLevel(ls) !== normalizeLevel(state.level)) return false;
    }
    var vs = sp.get('version');
    var ver = null;
    if (vs !== null && vs !== '') {
      if (!/^\d+$/.test(vs)) return false;
      ver = Number(vs);
      if (!Number.isSafeInteger(ver) || ver < 0) return false;
    }
    if (event) event.preventDefault();
    var hash = (url.hash === '#history' || url.hash === '#changes') ? url.hash : '';
    var sameUnit = !!(state.selected && state.selected.unit_id === id);
    var fit = !sameUnit;
    var prevRevision = revisionRequested;
    var prevHref = window.location.pathname + window.location.search + window.location.hash;
    revisionRequested = ver !== null ? { id: id, year: state.year, level: state.level, version: ver } : null;
    try {
      var out = new URLSearchParams();
      out.set('year', String(state.year));
      out.set('level', normalizeLevel(state.level));
      out.set('id', id);
      var iso = sp.get('iso3') || sp.get('iso') || (sameUnit && state.selected.baseIso3) || '';
      if (iso) out.set('iso3', String(iso).toUpperCase());
      if (ver !== null) out.set('version', String(ver));
      var nextParam = sp.get('next') || (state.deepLink && state.deepLink.next) || '';
      if (nextParam) {
        out.set('next', nextParam);
        state.deepLink = state.deepLink || {};
        state.deepLink.next = nextParam;
      }
      if (window.history && history.replaceState) history.replaceState(null, '', url.pathname + '?' + out.toString() + hash);
      else window.location.hash = hash;
    } catch (e) { /* ignore */ }
    if (hash === '#history') state.ui.historyOpen = true;
    else if (hash === '#changes') state.ui.recentOpen = true;
    if (hash) revisionAnchorPending = hash;
    var p = loadUnit(id, { version: ver !== null ? ver : undefined, fit: fit });
    if (p && p.then) {
      p.then(function (ok) {
        if (ok === false) {
          revisionRequested = prevRevision;
          try { if (window.history && history.replaceState) history.replaceState(null, '', prevHref); } catch (e) { /* ignore */ }
          return;
        }
        if (hash) {
          revisionAnchorPending = hash;
          openRevisionAnchor(hash, hash === '#history' ? 'cm-history-details' : 'cm-recent-details');
        }
      });
    }
    return true;
  }
  function bindRevisionAnchors() {
    window.addEventListener('hashchange', requestRevisionAnchor);
    document.addEventListener('click', function (event) {
      var link = event.target && event.target.closest ? event.target.closest('a[href]') : null;
      if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || (link.target && link.target !== '_self')) return;
      if (link.classList.contains('cm-revision-version-link') && !guardSwitch()) { event.preventDefault(); return; }
      var url;
      try { url = new URL(link.href, window.location.href); } catch (e) { return; }
      if (url.origin === window.location.origin && link.classList.contains('cm-revision-version-link') &&
          openRevisionLink(url, event)) {
        return;
      }
      if (url.origin === window.location.origin && url.pathname === window.location.pathname && url.search === window.location.search &&
          url.hash === window.location.hash && (url.hash === '#history' || url.hash === '#changes')) {
        event.preventDefault();
        requestRevisionAnchor();
      }
    }, true);
    revisionAnchorPending = window.location.hash === '#history' || window.location.hash === '#changes' ? window.location.hash : '';
  }
  function revisionLink(unitId, version, year, level, iso) {
    var sp = new URLSearchParams();
    sp.set('year', String(year));
    sp.set('level', normalizeLevel(level));
    sp.set('id', String(unitId));
    if (iso) sp.set('iso3', String(iso).toUpperCase());
    if (version !== null && version !== undefined && version !== '' && /^\d+$/.test(String(version))) sp.set('version', String(version));
    if (state.deepLink && state.deepLink.next) sp.set('next', state.deepLink.next);
    return 'community.html?' + sp.toString() + '#history';
  }
  function localizedSourceName(raw) {
    var value = String(raw || '');
    if (!value) return '';
    var lang = (window.GTAMAP_I18N && typeof window.GTAMAP_I18N.getLang === 'function' && window.GTAMAP_I18N.getLang()) ||
      String(document.documentElement.lang || 'en').split('-')[0].toLowerCase();
    if (window.GTAMAP_SOURCE_I18N && typeof window.GTAMAP_SOURCE_I18N.name === 'function') return window.GTAMAP_SOURCE_I18N.name(value, lang);
    if (lang !== 'zh' && typeof window.GTAMAP_SOURCE_NAME_EN === 'function') return window.GTAMAP_SOURCE_NAME_EN(value);
    return value;
  }
  function revisionSourceHtml(url, baseline, name, known) {
    var label = baseline ? communityT('community.simple.baselineSource', 'Published baseline source') : communityT('community.simple.communitySource', 'Community source');
    var head = esc(label) + (name ? ': ' + esc(localizedSourceName(name)) : '');
    var evidence = '';
    if (isHttpUrl(url)) {
      evidence = '<a href="' + escAttr(url.trim()) + '" target="_blank" rel="noopener noreferrer">' + esc(communityT('community.simple.viewSource', 'View source')) + '</a>';
    } else if (known === false) {
      evidence = esc(communityT('community.simple.sourceUnavailable', 'Source unavailable'));
    } else if (known !== null) {
      evidence = esc(communityT('community.simple.noSourceLink', 'No source link provided'));
    }
    return '<span class="cm-revision-source">' + head + (evidence ? ' · ' + evidence : '') + '</span>';
  }
  function parseUrlParams() {
    var out = {};
    bindRevisionAnchors();
    try {
      var sp = new URLSearchParams(window.location.search || '');
      var id = sp.get('id') || sp.get('unit_id') || '';
      var iso = sp.get('iso') || sp.get('iso3') || '';
      var year = Number(sp.get('year'));
      var level = sp.get('level');
      var version = sp.get('version');
      var q = sp.get('q');
      if (id) out.id = id;
      if (iso) out.iso = iso;
      if (q) out.q = q;
      if (isFinite(year) && year > 1800) out.year = year;
      if (level !== null && level !== '') out.level = normalizeLevel(level);
      var next = sp.get('next') || sp.get('return') || '';
      if (next) out.next = next;
      if (version !== null && /^\d+$/.test(version) && Number.isSafeInteger(Number(version))) {
        out.version = Number(version);
        revisionRequested = { id: id, year: out.year !== undefined ? out.year : 2025, level: out.level || 'adm0', version: out.version };
      }
      if (window.location.hash === '#history') state.ui.historyOpen = true;
      if (window.location.hash === '#changes') state.ui.recentOpen = true;
    } catch (e) { /* ignore */ }
    return out;
  }
  function updateURL() {
    try {
      var sp = new URLSearchParams();
      sp.set('year', String(state.year));
      sp.set('level', normalizeLevel(state.level));
      if (state.deepLink && state.deepLink.next) sp.set('next', state.deepLink.next);
      if (!state.create && state.selected) {
        if (state.selected.unit_id) sp.set('id', state.selected.unit_id);
        if (state.selected.baseIso3) sp.set('iso3', String(state.selected.baseIso3).toUpperCase());
        if (state.selected.viewingOld || (revisionRequested && revisionRequested.id === state.selected.unit_id &&
            Number(revisionRequested.year) === Number(state.year) && normalizeLevel(revisionRequested.level) === normalizeLevel(state.level) &&
            revisionRequested.version === Number(state.selected.version))) sp.set('version', String(state.selected.version));
      } else if (!state.create && state.deepLink && state.deepLink.id && !state.selected) {
        sp.set('id', state.deepLink.id);
        if (state.deepLink.iso) sp.set('iso3', state.deepLink.iso);
        if (state.deepLink.version !== undefined) sp.set('version', String(state.deepLink.version));
      }
      var q = sp.toString();
      if (window.history && history.replaceState) {
        history.replaceState(null, '', window.location.pathname + (q ? '?' + q : '') + window.location.hash);
      }
    } catch (e) { /* ignore */ }
    updateFeedbackLink();
    updateMapLink();
  }
  function updateFeedbackLink() {
    if (!el.feedbackLink) return;
    var iso = '';
    if (state.selected) iso = String(state.selected.baseIso3 || state.selected.iso3 || '').trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(iso)) iso = '';
    var params = [];
    if (iso) params.push('iso3=' + encodeURIComponent(iso));
    params.push('year=' + encodeURIComponent(String(state.year)));
    params.push('level=' + encodeURIComponent(normalizeLevel(state.level)));
    el.feedbackLink.setAttribute('href', '/feedback?' + params.join('&'));
  }
  function safeMapReturnHref() {
    var next = state.deepLink && state.deepLink.next ? String(state.deepLink.next).trim() : '';
    if (!next || next.length > 2048 || next.charAt(0) !== '/' || next.charAt(1) === '/' ||
        next.indexOf('\\') !== -1 || /[\u0000-\u001f\u007f]/.test(next) || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(next)) {
      return 'map.html';
    }
    var u;
    try { u = new URL(next, window.location.origin); } catch (e) { return 'map.html'; }
    if (u.origin !== window.location.origin) return 'map.html';
    if (!/(?:^|\/)(?:map|map\.html)\/?$/i.test(u.pathname)) return 'map.html';
    return u.pathname + u.search + u.hash;
  }
  function updateMapLink() {
    if (!el.mapLink) el.mapLink = document.getElementById('cm-map-link');
    if (el.mapLink) el.mapLink.setAttribute('href', safeMapReturnHref());
  }

  /* ----------------------------------------------------------------------
     Geometry validation
     ---------------------------------------------------------------------- */
  function geomFail(key, params) {
    return { ok: false, key: key, params: params || {}, message: T(key, params || {}) };
  }
  function ringSignedArea(ring) {
    var a = 0;
    for (var i = 0; i < ring.length - 1; i++) {
      a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
    }
    return a / 2;
  }
  function validateGeometry(geom) {
    if (!geom || typeof geom !== 'object') return geomFail('community.geom.errShape');
    var type = geom.type;
    if (type !== 'Polygon' && type !== 'MultiPolygon') return geomFail('community.geom.errType');
    var polys = type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
    if (!Array.isArray(polys) || !polys.length) return geomFail('community.geom.errShape');
    var total = 0;
    for (var p = 0; p < polys.length; p++) {
      var poly = polys[p];
      if (!Array.isArray(poly) || !poly.length) return geomFail('community.geom.errShape');
      for (var r = 0; r < poly.length; r++) {
        var ring = poly[r];
        if (!Array.isArray(ring) || ring.length < 4) return geomFail('community.geom.errRing', { polygon: p + 1, ring: r + 1 });
        for (var i = 0; i < ring.length; i++) {
          var pos = ring[i];
          if (!Array.isArray(pos) || pos.length < 2 || typeof pos[0] !== 'number' || typeof pos[1] !== 'number' || !isFinite(pos[0]) || !isFinite(pos[1])) {
            return geomFail('community.geom.errCoord', { polygon: p + 1, ring: r + 1, index: i + 1 });
          }
          if (pos[0] < -180 || pos[0] > 180 || pos[1] < -90 || pos[1] > 90) {
            return geomFail('community.geom.errRange', { polygon: p + 1, ring: r + 1, index: i + 1 });
          }
        }
        var first = ring[0], last = ring[ring.length - 1];
        if (first[0] !== last[0] || first[1] !== last[1]) return geomFail('community.geom.errClosed', { polygon: p + 1, ring: r + 1 });
        if (Math.abs(ringSignedArea(ring)) < 1e-14) return geomFail('community.geom.errArea', { polygon: p + 1, ring: r + 1 });
        total += ring.length;
      }
    }
    return { ok: true, type: type, vertices: total };
  }
  function geometryVertexCount(geom) {
    if (!geom) return 0;
    var n = 0;
    try {
      if (geom.type === 'Polygon') {
        geom.coordinates.forEach(function (ring) { n += ring.length; });
      } else if (geom.type === 'MultiPolygon') {
        geom.coordinates.forEach(function (poly) { poly.forEach(function (ring) { n += ring.length; }); });
      }
    } catch (e) { /* ignore */ }
    return n;
  }
  function inspectImportMeta(meta, props) {
    if (!props || typeof props !== 'object') return;
    var q = typeof props.geometry_quality === 'string' ? props.geometry_quality.toLowerCase() : '';
    if (q) meta.qualities[q] = true;
    var simp = props.geometry_simplified === true || props.geometry_simplified === 'true' || q === 'preview';
    if (props.geometry_simplification !== undefined && props.geometry_simplification !== null &&
        props.geometry_simplification !== false && props.geometry_simplification !== '') simp = true;
    if (simp) meta.simplified = true;
    if (props.geometry_repaired === true) meta.repaired = true;
    if (!meta.source && typeof props.geometry_source === 'string' && props.geometry_source) meta.source = props.geometry_source;
    if (!meta.quality && q) meta.quality = q;
  }
  function extractGeometryFromJson(obj) {
    if (!obj || typeof obj !== 'object') return geomFail('community.geom.errShape');
    var geom = obj;
    var meta = { simplified: false, repaired: false, qualities: {}, quality: '', source: '' };
    if (obj.type === 'FeatureCollection') {
      if (!Array.isArray(obj.features) || !obj.features.length) return geomFail('community.geom.errEmpty');
      var polys = [];
      var hadPoly = false;
      for (var i = 0; i < obj.features.length; i++) {
        var f = obj.features[i];
        if (!f || typeof f !== 'object' || !f.geometry) return geomFail('community.geom.errShape');
        inspectImportMeta(meta, f.properties);
        var g = f.geometry;
        if (g.type === 'Polygon') {
          if (!Array.isArray(g.coordinates) || !g.coordinates.length) return geomFail('community.geom.errShape');
          polys.push(g.coordinates); hadPoly = true;
        } else if (g.type === 'MultiPolygon') {
          if (!Array.isArray(g.coordinates) || !g.coordinates.length) return geomFail('community.geom.errShape');
          for (var q = 0; q < g.coordinates.length; q++) polys.push(g.coordinates[q]);
          hadPoly = true;
        } else {
          return geomFail('community.geom.errType');
        }
      }
      if (!hadPoly || !polys.length) return geomFail('community.geom.errEmpty');
      geom = polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys };
    } else if (obj.type === 'Feature') {
      if (!obj.geometry) return geomFail('community.geom.errShape');
      inspectImportMeta(meta, obj.properties);
      geom = obj.geometry;
    } else if (obj.type === 'GeometryCollection') {
      return geomFail('community.geom.errType');
    } else if (obj.type !== 'Polygon' && obj.type !== 'MultiPolygon') {
      return geomFail('community.geom.errType');
    }
    var v = validateGeometry(geom);
    if (!v.ok) return v;
    return { ok: true, geometry: geom, type: v.type, vertices: v.vertices, meta: meta, message: T('community.geom.importOk', { type: v.type, vertices: v.vertices }) };
  }
  function parseGeoJsonInput(text) {
    var raw = String(text || '').trim();
    if (!raw) return { ok: false, message: T('community.geom.errJson', { msg: 'empty input' }) };
    var obj;
    try { obj = JSON.parse(raw); } catch (e) { return { ok: false, message: T('community.geom.errJson', { msg: (e && e.message) || 'syntax error' }) }; }
    return extractGeometryFromJson(obj);
  }

  /* ----------------------------------------------------------------------
     Projection, paths, geometry helpers
     ---------------------------------------------------------------------- */
  function lonToX(lon) { return (Number(lon) + 180) / 360; }
  function latToY(lat) {
    var l = clamp(Number(lat), -85.05112878, 85.05112878);
    var s = Math.sin(l * Math.PI / 180);
    return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
  }
  function xToLon(x) { return x * 360 - 180; }
  function yToLat(y) {
    var c = clamp(Number(y), 0, 1);
    return Math.atan(Math.sinh(Math.PI * (1 - 2 * c))) * 180 / Math.PI;
  }
  function screenToLonLat(sx, sy) {
    var xn = view.cx + (sx - view.width / 2) / view.scale;
    var yn = view.cy + (sy - view.height / 2) / view.scale;
    return { lon: xToLon(xn), lat: yToLat(yn) };
  }
  function lonLatToScreen(lon, lat) {
    return {
      x: (lonToX(lon) - view.cx) * view.scale + view.width / 2,
      y: (latToY(lat) - view.cy) * view.scale + view.height / 2
    };
  }
  function buildPathAndBBox(geom) {
    if (!isPolygonal(geom)) return null;
    var polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
    var parts = [];
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    var vertices = 0;
    function addRing(ring) {
      if (!Array.isArray(ring) || ring.length < 3) return;
      var started = false;
      var anchorLon = null;
      for (var i = 0; i < ring.length; i++) {
        var pos = ring[i];
        if (!Array.isArray(pos) || pos.length < 2) continue;
        var lon = Number(pos[0]), lat = Number(pos[1]);
        if (!isFinite(lon) || !isFinite(lat)) continue;
        // Display-only antimeridian handling: keep each ring near its first
        // longitude so a feature crossing +/-180 does not draw across the whole
        // world. Source coordinates stored/drafted/sent are never modified.
        if (anchorLon === null) anchorLon = lon;
        var adjLon = lon;
        while (adjLon - anchorLon > 180) adjLon -= 360;
        while (adjLon - anchorLon < -180) adjLon += 360;
        var xn = lonToX(adjLon), yn = latToY(lat);
        if (xn < minX) minX = xn;
        if (xn > maxX) maxX = xn;
        if (yn < minY) minY = yn;
        if (yn > maxY) maxY = yn;
        var wx = Math.round(xn * WORLD * 100) / 100;
        var wy = Math.round(yn * WORLD * 100) / 100;
        parts.push((started ? 'L' : 'M') + wx + ' ' + wy);
        started = true;
        vertices++;
      }
      if (started) parts.push('Z');
    }
    for (var p = 0; p < polys.length; p++) {
      var poly = polys[p];
      if (!Array.isArray(poly)) continue;
      for (var r = 0; r < poly.length; r++) addRing(poly[r]);
    }
    if (!isFinite(minX) || !parts.length) return null;
    return { d: parts.join(''), bbox: [minX, minY, maxX, maxY], vertices: vertices };
  }
  function geometryPath(geom) {
    var b = buildPathAndBBox(geom);
    return b ? b.d : '';
  }
  function geometryBBox(geom) {
    var b = buildPathAndBBox(geom);
    return b ? b.bbox : null;
  }
  function vertexCountOf(geom) {
    if (!geom) return 0;
    var n = 0;
    try {
      var polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
      polys.forEach(function (poly) { poly.forEach(function (ring) { n += ring.length; }); });
    } catch (e) { /* ignore */ }
    return n;
  }

  /* ----------------------------------------------------------------------
     Map view + rendering
     ---------------------------------------------------------------------- */
  function minScale() { return Math.max(140, Math.min(view.width, view.height) * 0.42); }
  function clampView() {
    view.scale = clamp(view.scale, minScale(), MAX_SCALE);
    view.cx = clamp(view.cx, 0, 1);
    view.cy = clamp(view.cy, 0, 1);
  }
  function resizeMap() {
    var rect = el.mapCanvas.getBoundingClientRect();
    var w = Math.max(240, Math.round(rect.width || 900));
    var h = Math.max(200, Math.round(rect.height || 600));
    view.width = w;
    view.height = h;
    el.svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    clampView();
    applyViewNow();
    renderGraticule();
    renderOverlay();
    updateScaleBar();
  }
  function isHttpsTileTemplate(tpl) {
    return typeof tpl === 'string' && /^https:\/\//i.test(tpl) &&
      /\{z\}/.test(tpl) && /\{x\}/.test(tpl) && /\{y\}/.test(tpl);
  }
  function clearBasemapTiles() {
    if (state.basemap.raf) {
      try { cancelAnimationFrame(state.basemap.raf); } catch (e) { /* ignore */ }
      state.basemap.raf = null;
    }
    if (state.basemap.loadTimer) {
      try { clearTimeout(state.basemap.loadTimer); } catch (e) { /* ignore */ }
      state.basemap.loadTimer = null;
    }
    if (el.basemapLayer) el.basemapLayer.innerHTML = '';
    if (el.mapCanvas) el.mapCanvas.classList.remove('is-basemap-active');
    state.basemap.desc = null;
    state.basemap.tiles = {};
    state.basemap.failedLayers = {};
    state.basemap.readyMarked = false;
  }
  function basemapZoomFor(desc) {
    var ts = Number(desc.tileSize) || 256;
    var minz = isFinite(Number(desc.minzoom)) ? Number(desc.minzoom) : 0;
    var maxz = isFinite(Number(desc.maxzoom)) ? Number(desc.maxzoom) : 19;
    if (maxz < minz) maxz = minz;
    var z = Math.floor(Math.log(Math.max(1, view.scale) / ts) / Math.LN2);
    return clamp(z, minz, maxz);
  }
  function scheduleBasemapTiles() {
    if (!state.basemap.desc || !state.basemap.desc.tiles || !state.basemap.desc.tiles.length) return;
    if (state.basemap.raf) return;
    state.basemap.raf = requestAnimationFrame(function () {
      state.basemap.raf = null;
      renderBasemapTiles();
    });
  }
  function markBasemapReady(desc) {
    if (state.basemap.desc !== desc || state.basemap.readyMarked) return;
    state.basemap.readyMarked = true;
    if (state.basemap.loadTimer) {
      try { clearTimeout(state.basemap.loadTimer); } catch (e) { /* ignore */ }
      state.basemap.loadTimer = null;
    }
    state.basemap.status = 'ready';
    var ctl = state.basemap.controller;
    if (ctl && typeof ctl.setStatus === 'function') {
      try { ctl.setStatus('ready', ''); } catch (e) { /* ignore */ }
    }
  }
  function handleBasemapFailure(message) {
    var failedId = (state.basemap.desc && state.basemap.desc.id) || state.basemap.activeId || '';
    if (failedId && failedId !== 'none') state.basemap.failedId = failedId;
    clearBasemapTiles();
    state.basemap.activeId = 'none';
    state.basemap.status = 'error';
    state.basemap.lastError = message || 'basemap_error';
    var ctl = state.basemap.controller;
    if (ctl && typeof ctl.setStatus === 'function') {
      try {
        var offline = (typeof navigator !== 'undefined' && navigator.onLine === false);
        ctl.setStatus(offline ? 'offline' : 'error', message || '');
      } catch (e) { /* ignore */ }
    }
    updateGeometryPill();
  }
  function renderBasemapTiles() {
    var desc = state.basemap.desc;
    if (!desc || !el.basemapLayer) return;
    var templates = desc.tiles || [];
    if (!templates.length) return;
    var z = basemapZoomFor(desc);
    var scaleDiv = Math.pow(2, z);
    var tilePx = view.scale / scaleDiv;
    var minX = view.cx - (view.width / 2) / view.scale;
    var maxX = view.cx + (view.width / 2) / view.scale;
    var minY = view.cy - (view.height / 2) / view.scale;
    var maxY = view.cy + (view.height / 2) / view.scale;
    var x0 = Math.floor(clamp(minX, 0, 1) * scaleDiv);
    var x1 = Math.floor(clamp(maxX, 0, 1) * scaleDiv - 1e-9);
    var y0 = Math.floor(clamp(minY, 0, 1) * scaleDiv);
    var y1 = Math.floor(clamp(maxY, 0, 1) * scaleDiv - 1e-9);
    x0 = Math.max(0, Math.min(scaleDiv - 1, x0));
    x1 = Math.max(0, Math.min(scaleDiv - 1, x1));
    y0 = Math.max(0, Math.min(scaleDiv - 1, y0));
    y1 = Math.max(0, Math.min(scaleDiv - 1, y1));
    if (x1 < x0 || y1 < y0) return;
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 96) return; // keep DOM bounded at extreme aspect ratios
    if (!state.basemap.failedLayers) state.basemap.failedLayers = {};
    var keep = {};
    for (var ty = y0; ty <= y1; ty++) {
      for (var tx = x0; tx <= x1; tx++) {
        // Each template is a separate overlay layer for the same XYZ tile
        // (e.g. base + reference labels), stacked in descriptor order.
        for (var ti = 0; ti < templates.length; ti++) {
          var key = z + '/' + tx + '/' + ty + '#' + ti;
          if (state.basemap.failedLayers[key]) continue;
          keep[key] = true;
          var img = state.basemap.tiles[key];
          if (!img) {
            (function (tileKey, tileX, tileY, layerIndex, template) {
              var elImg = document.createElement('img');
              elImg.className = 'cm-basemap-tile' + (layerIndex > 0 ? ' is-overlay' : ' is-base');
              elImg.alt = '';
              elImg.decoding = 'async';
              elImg.draggable = false;
              elImg.referrerPolicy = 'no-referrer';
              elImg.style.zIndex = String(layerIndex);
              var url = template.replace(/\{z\}/g, String(z))
                .replace(/\{x\}/g, String(tileX))
                .replace(/\{y\}/g, String(tileY))
                .replace(/\{-y\}/g, String(scaleDiv - 1 - tileY));
              elImg.onload = function () {
                if (state.basemap.desc !== desc || state.basemap.tiles[tileKey] !== elImg) return;
                if (layerIndex === 0) markBasemapReady(desc);
              };
              elImg.onerror = function () {
                if (state.basemap.desc !== desc || state.basemap.tiles[tileKey] !== elImg) return;
                if (layerIndex === 0) {
                  // Base layer failure hides the basemap; reference overlay
                  // failures must never remove a working base layer.
                  handleBasemapFailure('basemap tile failed to load');
                } else {
                  state.basemap.failedLayers[tileKey] = true;
                  delete state.basemap.tiles[tileKey];
                  if (elImg.parentNode) elImg.parentNode.removeChild(elImg);
                }
              };
              elImg.src = url;
              state.basemap.tiles[tileKey] = elImg;
              el.basemapLayer.appendChild(elImg);
            })(key, tx, ty, ti, templates[ti]);
            img = state.basemap.tiles[key];
          }
          if (!img) continue;
          img.style.left = ((tx / scaleDiv - view.cx) * view.scale + view.width / 2).toFixed(2) + 'px';
          img.style.top = ((ty / scaleDiv - view.cy) * view.scale + view.height / 2).toFixed(2) + 'px';
          img.style.width = (tilePx + 0.6).toFixed(2) + 'px';
          img.style.height = (tilePx + 0.6).toFixed(2) + 'px';
        }
      }
    }
    Object.keys(state.basemap.tiles).forEach(function (k) {
      if (keep[k]) return;
      var stale = state.basemap.tiles[k];
      if (stale && stale.parentNode) stale.parentNode.removeChild(stale);
      delete state.basemap.tiles[k];
    });
  }
  function applyBasemapChange(desc, hint) {
    var id = (desc && desc.id) ? String(desc.id) : 'none';
    var reason = hint && hint.reason ? String(hint.reason) : '';
    state.basemap.changeSeen = true;
    if (reason === 'user' || reason === 'retry' || reason === 'init' || reason === 'online') state.basemap.failedId = '';
    if (!desc || id === 'none' || !Array.isArray(desc.tiles) || !desc.tiles.length) {
      clearBasemapTiles();
      state.basemap.activeId = 'none';
      state.basemap.status = 'idle';
      state.basemap.lastError = '';
      updateGeometryPill();
      return;
    }
    if (state.basemap.failedId && state.basemap.failedId === id) {
      clearBasemapTiles();
      state.basemap.activeId = 'none';
      updateGeometryPill();
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      clearBasemapTiles();
      state.basemap.activeId = 'none';
      state.basemap.status = 'offline';
      state.basemap.failedId = id;
      var ctlOff = state.basemap.controller;
      if (ctlOff && typeof ctlOff.setStatus === 'function') {
        try { ctlOff.setStatus('offline', ''); } catch (e) { /* ignore */ }
      }
      updateGeometryPill();
      return;
    }
    var cleanTiles = [];
    for (var i = 0; i < desc.tiles.length; i++) {
      if (isHttpsTileTemplate(desc.tiles[i])) cleanTiles.push(desc.tiles[i]);
    }
    if (!cleanTiles.length) {
      state.basemap.desc = { id: id };
      handleBasemapFailure('invalid basemap tiles');
      return;
    }
    clearBasemapTiles();
    state.basemap.desc = {
      id: id,
      tiles: cleanTiles,
      tileSize: Number(desc.tileSize) || 256,
      minzoom: isFinite(Number(desc.minzoom)) ? Number(desc.minzoom) : 0,
      maxzoom: isFinite(Number(desc.maxzoom)) ? Number(desc.maxzoom) : 19,
      attribution: desc.attribution || '',
      attributionHtml: desc.attributionHtml || ''
    };
    state.basemap.activeId = id;
    state.basemap.status = 'loading';
    state.basemap.readyMarked = false;
    state.basemap.lastError = '';
    if (el.mapCanvas) el.mapCanvas.classList.add('is-basemap-active');
    var currentDesc = state.basemap.desc;
    state.basemap.loadTimer = setTimeout(function () {
      state.basemap.loadTimer = null;
      if (state.basemap.desc === currentDesc && state.basemap.status === 'loading' && !state.basemap.readyMarked) {
        handleBasemapFailure('basemap load timeout');
      }
    }, 12000);
    renderBasemapTiles();
    updateGeometryPill();
  }
  function applyBasemapStatus(st) {
    if (!st || typeof st !== 'object') return;
    var status = String(st.status || '');
    if (status) state.basemap.status = status;
    if (status === 'error' || status === 'offline') {
      if (state.basemap.desc) {
        state.basemap.failedId = state.basemap.desc.id || state.basemap.failedId;
        clearBasemapTiles();
        state.basemap.activeId = 'none';
      }
    }
    updateGeometryPill();
  }
  function initBasemap() {
    var api = window.GTamapBasemaps;
    if (!api || typeof api.createController !== 'function' || !el.basemapControl) return;
    if (el.basemapGroup) el.basemapGroup.hidden = false;
    try {
      var lang = 'auto';
      if (window.GTAMAP_I18N && typeof window.GTAMAP_I18N.getLang === 'function') {
        var l = String(window.GTAMAP_I18N.getLang() || '');
        if (l === 'zh' || l === 'en') lang = l;
      }
      var theme = document.documentElement.getAttribute('data-theme') || 'auto';
      var ctl = api.createController({
        mode: 'bridge',
        target: el.basemapControl,
        attributionTarget: el.basemapAttribution || null,
        showLabel: false,
        value: 'none',
        theme: theme,
        lang: lang,
        storageKey: 'gtamap-basemap-v1',
        onChange: function (desc, hint) { applyBasemapChange(desc, hint); },
        onStatus: function (st) { applyBasemapStatus(st); }
      });
      state.basemap.controller = ctl;
      if (ctl && typeof ctl.setTheme === 'function' && typeof MutationObserver !== 'undefined') {
        try {
          var obs = new MutationObserver(function () {
            var th = document.documentElement.getAttribute('data-theme') || 'auto';
            try { ctl.setTheme(th); } catch (e) { /* ignore */ }
          });
          obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
        } catch (e) { /* ignore */ }
      }
      if (!state.basemap.changeSeen && ctl && typeof ctl.getBasemap === 'function' && typeof api.get === 'function') {
        var cur = '';
        try { cur = ctl.getBasemap() || 'none'; } catch (e) { cur = 'none'; }
        if (cur && cur !== 'none') {
          var d = null;
          try { d = api.get(cur); } catch (e2) { d = null; }
          if (d) applyBasemapChange(d, { reason: 'init', persist: false });
        }
      }
    } catch (e) {
      state.basemap.controller = null;
      if (el.basemapGroup) el.basemapGroup.hidden = true;
    }
  }
  function applyViewNow() {
    if (!el.world) return;
    var k = view.scale / WORLD;
    var tx = view.width / 2 - view.cx * view.scale;
    var ty = view.height / 2 - view.cy * view.scale;
    el.world.setAttribute('transform', 'translate(' + tx.toFixed(3) + ' ' + ty.toFixed(3) + ') scale(' + k.toFixed(8) + ')');
    scheduleBasemapTiles();
  }
  var viewRaf = null;
  function applyView() {
    clampView();
    applyViewNow();
    renderGraticule();
    renderOverlay();
    updateScaleBar();
  }
  function scheduleApplyView() {
    if (viewRaf) return;
    viewRaf = requestAnimationFrame(function () {
      viewRaf = null;
      applyViewNow();
      renderGraticule();
      renderOverlay();
      updateScaleBar();
    });
  }
  function zoomAt(sx, sy, factor) {
    var oldScale = view.scale;
    var newScale = clamp(oldScale * factor, minScale(), MAX_SCALE);
    if (newScale === oldScale) return;
    var wx = view.cx + (sx - view.width / 2) / oldScale;
    var wy = view.cy + (sy - view.height / 2) / oldScale;
    view.scale = newScale;
    view.cx = wx - (sx - view.width / 2) / newScale;
    view.cy = wy - (sy - view.height / 2) / newScale;
    applyView();
  }
  function fitBBox(bbox, pad) {
    if (!bbox || !isFinite(bbox[0]) || !isFinite(bbox[1]) || !isFinite(bbox[2]) || !isFinite(bbox[3])) return;
    var p = pad !== undefined ? pad : Math.min(52, Math.max(18, Math.min(view.width, view.height) * 0.07));
    var bw = Math.max(bbox[2] - bbox[0], 1e-7);
    var bh = Math.max(bbox[3] - bbox[1], 1e-7);
    var s = Math.min((view.width - p * 2) / bw, (view.height - p * 2) / bh);
    view.scale = clamp(s, minScale(), MAX_SCALE);
    view.cx = (bbox[0] + bbox[2]) / 2;
    view.cy = (bbox[1] + bbox[3]) / 2;
    clampView();
    view.initialized = true;
    applyView();
  }
  function fitItems(items) {
    var b = [Infinity, Infinity, -Infinity, -Infinity];
    var any = false;
    (items || []).forEach(function (it) {
      if (!it || !it.bbox) return;
      any = true;
      b[0] = Math.min(b[0], it.bbox[0]); b[1] = Math.min(b[1], it.bbox[1]);
      b[2] = Math.max(b[2], it.bbox[2]); b[3] = Math.max(b[3], it.bbox[3]);
    });
    if (!any) b = [0, 0, 1, 1];
    fitBBox(b, any ? undefined : 26);
  }
  function fitGeometry(geom) {
    var bb = geometryBBox(geom);
    if (bb) fitBBox(bb);
  }

  function fmtStepDeg(deg, step) {
    var a = Math.abs(deg);
    var txt;
    if (step >= 1) txt = String(Math.round(a));
    else txt = a.toFixed(step >= 0.1 ? 1 : 2);
    txt += '°';
    if (deg === 0) return txt;
    return txt + (deg < 0 ? 'W' : 'E');
  }
  function fmtLatDeg(deg, step) {
    var a = Math.abs(deg);
    var txt;
    if (step >= 1) txt = String(Math.round(a));
    else txt = a.toFixed(step >= 0.1 ? 1 : 2);
    txt += '°';
    if (deg === 0) return txt;
    return txt + (deg < 0 ? 'S' : 'N');
  }
  function renderGraticule() {
    if (!el.graticule) return;
    var w = view.width, h = view.height, s = view.scale;
    if (!w || !h || !s) return;
    var pxPerDeg = s / 360;
    var steps = [90, 60, 30, 15, 10, 5, 2, 1, 0.5, 0.25, 0.1, 0.05, 0.02, 0.01, 0.005];
    var step = steps[steps.length - 1];
    for (var si = 0; si < steps.length; si++) {
      if (steps[si] * pxPerDeg >= 72) { step = steps[si]; break; }
    }
    var halfLon = w / (2 * pxPerDeg);
    var centerLon = view.cx * 360 - 180;
    var lonMin = centerLon - halfLon, lonMax = centerLon + halfLon;
    var parts = [], labels = [];
    var startLon = Math.ceil(lonMin / step) * step;
    for (var lon = startLon; lon <= lonMax + 1e-9; lon += step) {
      if (lon < -180 || lon > 180) continue;
      var x = (lonToX(lon) - view.cx) * s + w / 2;
      if (x < -1 || x > w + 1) continue;
      parts.push('M' + r2(x) + ' 0L' + r2(x) + ' ' + r2(h));
      if (x > 28 && x < w - 28) {
        labels.push('<text x="' + r2(x + 3) + '" y="' + (h - 5) + '">' + esc(fmtStepDeg(lon, step)) + '</text>');
      }
    }
    var latTop = yToLat(view.cy - (h / 2) / s);
    var latBottom = yToLat(view.cy + (h / 2) / s);
    var startLat = Math.ceil(latBottom / step) * step;
    for (var lat = startLat; lat <= latTop + 1e-9; lat += step) {
      if (lat < -85 || lat > 85) continue;
      var y = (latToY(lat) - view.cy) * s + h / 2;
      if (y < -1 || y > h + 1) continue;
      parts.push('M0 ' + r2(y) + 'L' + r2(w) + ' ' + r2(y));
      if (y > 18 && y < h - 18) {
        labels.push('<text x="5" y="' + r2(y - 4) + '">' + esc(fmtLatDeg(lat, step)) + '</text>');
      }
    }
    el.graticule.innerHTML = (parts.length ? '<path d="' + parts.join('') + '"></path>' : '') + labels.join('');
  }
  function updateScaleBar() {
    if (!el.scaleBar || !el.scaleText) return;
    var lat = yToLat(view.cy);
    var kmPerPx = 40075.016686 * Math.cos(lat * Math.PI / 180) / view.scale;
    if (!isFinite(kmPerPx) || kmPerPx <= 0) return;
    var raw = kmPerPx * 110;
    var exp = Math.floor(Math.log(raw) / Math.LN10);
    var base = Math.pow(10, exp);
    var frac = raw / base;
    var nice = (frac >= 5 ? 5 : (frac >= 2 ? 2 : 1)) * base;
    var px = clamp(nice / kmPerPx, 24, 200);
    el.scaleBar.style.width = Math.round(px) + 'px';
    var txt;
    if (nice < 1) txt = fmtInt(Math.round(nice * 1000)) + ' m';
    else txt = fmtInt(Math.round(nice * 100) / 100) + ' km';
    el.scaleText.textContent = txt;
  }

  /* ----------------------------------------------------------------------
     Overlay rendering (selected, draft, handles, drawing, labels)
     ---------------------------------------------------------------------- */
  function currentDraftGeometry() {
    if (state.create) return state.create.geometry || null;
    if (state.selected && state.selected.draftGeometry) return state.selected.draftGeometry;
    return null;
  }
  function refreshDraftCache() {
    if (state.create) {
      state.create.d = state.create.geometry ? geometryPath(state.create.geometry) : '';
      state.create.bbox = state.create.geometry ? geometryBBox(state.create.geometry) : null;
      return;
    }
    var s = state.selected;
    if (!s) return;
    if (s.draftGeometry) {
      var built = buildPathAndBBox(s.draftGeometry);
      s.draftD = built ? built.d : '';
      s.draftBBox = built ? built.bbox : null;
    } else {
      s.draftD = '';
      s.draftBBox = null;
    }
  }
  function renderOverlay() {
    if (!el.selectedPath || !el.draftPath) return;
    var s = state.selected;
    var draftGeom = currentDraftGeometry();
    var hasDraft = !!draftGeom;
    if (state.create) {
      el.selectedPath.setAttribute('d', '');
      el.selectedPath.setAttribute('class', 'cm-selected-path');
      el.draftPath.setAttribute('d', state.create.d || '');
    } else if (s) {
      if (state.mode === 'draw' && !hasDraft) {
        el.selectedPath.setAttribute('class', 'cm-ref');
        el.selectedPath.setAttribute('d', s.baseD || '');
      } else if (hasDraft) {
        el.selectedPath.setAttribute('d', '');
        el.selectedPath.setAttribute('class', 'cm-selected-path');
      } else {
        el.selectedPath.setAttribute('class', 'cm-selected-path');
        el.selectedPath.setAttribute('d', s.baseD || '');
      }
      el.draftPath.setAttribute('d', (hasDraft && s.draftD) ? s.draftD : '');
    } else {
      el.selectedPath.setAttribute('d', '');
      el.selectedPath.setAttribute('class', 'cm-selected-path');
      el.draftPath.setAttribute('d', '');
    }
    renderHandles();
    renderDrawOverlay();
    renderLabels();
    updateDrawUI();
    updateMapCursor();
    updateGeometryPill();
  }
  function renderHandles() {
    if (!el.handles) return;
    var s = state.selected;
    state.vertexInfo = null;
    if (!s || state.mode !== 'vertex' || !s.draftGeometry) {
      el.handles.innerHTML = '';
      updateVertexLimitNote();
      return;
    }
    var geom = s.draftGeometry;
    var polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
    var html = [];
    var total = 0, visibleTotal = 0, shown = 0;
    var w = view.width, h = view.height;
    for (var p = 0; p < polys.length; p++) {
      var poly = polys[p];
      if (!Array.isArray(poly)) continue;
      for (var r = 0; r < poly.length; r++) {
        var ring = poly[r];
        if (!Array.isArray(ring)) continue;
        var closed = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
        var end = closed ? ring.length - 1 : ring.length;
        for (var i = 0; i < end; i++) {
          total++;
          var sp = lonLatToScreen(ring[i][0], ring[i][1]);
          if (sp.x < -14 || sp.x > w + 14 || sp.y < -14 || sp.y > h + 14) continue;
          visibleTotal++;
          if (shown >= MAX_HANDLES) continue;
          html.push('<circle r="5" data-handle="1" data-poly="' + p + '" data-ring="' + r + '" data-vert="' + i +
            '" cx="' + r2(sp.x) + '" cy="' + r2(sp.y) + '"></circle>');
          shown++;
        }
      }
    }
    el.handles.innerHTML = html.join('');
    state.vertexInfo = { shown: shown, visibleTotal: visibleTotal, total: total };
    updateVertexLimitNote();
  }
  function updateVertexLimitNote() {
    var note = document.getElementById('cm-vertex-limit-note');
    if (!note) return;
    var vi = state.vertexInfo;
    if (vi && vi.visibleTotal > vi.shown) {
      note.textContent = T('community.geom.vertexLimit', { shown: vi.shown, total: vi.visibleTotal });
    } else {
      note.textContent = '';
    }
  }
  function renderDrawOverlay() {
    if (!el.draw) return;
    if (state.mode !== 'draw') { el.draw.innerHTML = ''; return; }
    var pts = state.draw.points || [];
    var html = [];
    var screenPts = [];
    for (var i = 0; i < pts.length; i++) screenPts.push(lonLatToScreen(pts[i][0], pts[i][1]));
    if (screenPts.length >= 2) {
      var dline = '';
      for (var j = 0; j < screenPts.length; j++) {
        dline += (j === 0 ? 'M' : 'L') + r2(screenPts[j].x) + ' ' + r2(screenPts[j].y);
      }
      if (state.draw.hover) {
        var hp = lonLatToScreen(state.draw.hover.lon, state.draw.hover.lat);
        dline += 'L' + r2(hp.x) + ' ' + r2(hp.y);
      }
      html.push('<path class="cm-draw-line" d="' + dline + '"></path>');
    }
    if (screenPts.length >= 3) {
      var darea = '';
      for (var a = 0; a < screenPts.length; a++) {
        darea += (a === 0 ? 'M' : 'L') + r2(screenPts[a].x) + ' ' + r2(screenPts[a].y);
      }
      var hp2 = state.draw.hover ? lonLatToScreen(state.draw.hover.lon, state.draw.hover.lat) : screenPts[screenPts.length - 1];
      darea += 'L' + r2(hp2.x) + ' ' + r2(hp2.y) + 'Z';
      html.push('<path class="cm-draw-area" d="' + darea + '"></path>');
    }
    for (var k = 0; k < screenPts.length; k++) {
      html.push('<circle class="cm-draw-point' + (k === 0 ? ' is-first' : '') + '" r="' + (k === 0 ? 6 : 4.5) + '" cx="' + r2(screenPts[k].x) + '" cy="' + r2(screenPts[k].y) + '"></circle>');
    }
    el.draw.innerHTML = html.join('');
  }
  function renderLabels() {
    if (!el.labels) return;
    var name = '';
    var bbox = null;
    if (state.create) {
      name = (state.create.name || '').trim();
      bbox = state.create.bbox || null;
    } else if (state.selected) {
      var s = state.selected;
      name = (s.attrName || s.name || '').trim();
      if (!name) name = s.baseIso3 || s.unit_id || '';
      bbox = s.draftBBox || s.baseBBox || null;
      if (!bbox && s.draftGeometry) bbox = geometryBBox(s.draftGeometry);
      if (!bbox && s.baseGeometry) bbox = geometryBBox(s.baseGeometry);
    }
    if (!name || !bbox) { el.labels.innerHTML = ''; return; }
    var cx = (bbox[0] + bbox[2]) / 2;
    var cy = (bbox[1] + bbox[3]) / 2;
    var sx = (cx - view.cx) * view.scale + view.width / 2;
    var sy = (cy - view.cy) * view.scale + view.height / 2;
    if (sx < -80 || sx > view.width + 80 || sy < -30 || sy > view.height + 30) { el.labels.innerHTML = ''; return; }
    el.labels.innerHTML = '<text class="cm-label-text" x="' + r2(sx) + '" y="' + r2(sy) + '" text-anchor="middle">' + esc(name) + '</text>';
  }
  function updateDrawUI() {
    if (!el.drawBar) return;
    var drawing = state.mode === 'draw';
    el.drawBar.hidden = !drawing;
    if (!drawing) return;
    if (el.drawHint) {
      el.drawHint.textContent = state.draw.error || T('community.draw.hint');
      el.drawHint.style.color = state.draw.error ? 'var(--grade-d)' : '';
    }
    var pts = state.draw.points || [];
    var distinct = 0, seen = {};
    for (var i = 0; i < pts.length; i++) {
      var key = pts[i][0].toFixed(6) + ',' + pts[i][1].toFixed(6);
      if (!seen[key]) { seen[key] = 1; distinct++; }
    }
    var undoBtn = el.drawBar.querySelector('[data-act="draw-undo"]');
    var finishBtn = el.drawBar.querySelector('[data-act="draw-finish"]');
    if (undoBtn) undoBtn.disabled = !pts.length;
    if (finishBtn) finishBtn.disabled = distinct < 3;
  }
  function updateMapCursor() {
    if (!el.svg) return;
    el.svg.classList.toggle('is-drawing', state.mode === 'draw');
    el.svg.classList.toggle('is-editing-vertices', state.mode === 'vertex');
  }

  /* ----------------------------------------------------------------------
     Context rendering (map features)
     ---------------------------------------------------------------------- */
  function renderContext(opts) {
    opts = opts || {};
    var data = state.context.data;
    if (!data) { el.context.innerHTML = ''; state.viewItems = []; state.locatorMode = false; updateGeometryPill(); return; }
    if (data.year !== state.year) return;
    var reqLevel = state.level;
    var feats = featuresForLevel(data, reqLevel);
    var levelsPresent = data.levelsPresent || {};
    var locator = false;
    if (!feats.length && reqLevel !== 'adm0' && levelsPresent.adm0) {
      // Context may legitimately provide only ADM0; use countries as a locator backdrop.
      feats = featuresForLevel(data, 'adm0');
      locator = true;
    }
    state.locatorMode = locator;
    var cacheKeyL = reqLevel + (locator ? '|locator' : '');
    var items = data.itemsByLevel[cacheKeyL];
    if (!items) {
      items = buildItems(feats, locator ? 'adm0' : reqLevel, data.source, locator);
      data.itemsByLevel[cacheKeyL] = items;
    }
    state.viewItems = items;
    var parts = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it.d) continue;
      var cls = 'cm-feature' + (it.restricted ? ' is-readonly' : '') + (locator ? ' is-backdrop' : '');
      parts.push('<path class="' + cls + '" data-fid="' + i + '" d="' + it.d + '"></path>');
    }
    el.context.innerHTML = parts.join('');
    state.hoverItem = null;
    state.hoverEl = null;
    state.hoverFid = -1;
    hideHover();
    if (opts.fit) {
      fitItems(items);
    } else if (!view.initialized) {
      fitItems(items);
    }
    renderGraticule();
    renderOverlay();
    updateMapScaleOnly();
    updateMapStatusForContext(items, locator);
  }
  function updateMapScaleOnly() {
    if (el.svg) applyViewNow();
    updateScaleBar();
  }
  function updateMapStatusForContext(items, locator) {
    if (state.context.error) {
      showMapStatus('error', state.context.error, true);
      return;
    }
    if (!items || !items.length) {
      showMapStatus('empty', T('community.map.empty', { level: state.levelLabel || LEVEL_TAGS[state.level] || state.level, year: state.year }), true);
      return;
    }
    if (locator && !state.selected && state.mode !== 'draw') {
      var locKey = state.backend === 'ok' ? 'community.map.locator' : 'community.map.locatorStatic';
      showMapStatus('info', T(locKey, {
        level: state.levelLabel || LEVEL_TAGS[state.level] || state.level,
        year: state.year
      }), false);
      return;
    }
    hideMapStatus();
  }
  function showMapStatus(kind, text, withRetry) {
    if (!el.mapStatus) return;
    el.mapStatus.hidden = false;
    el.mapStatus.setAttribute('data-state', kind === 'error' ? 'error' : kind);
    el.mapStatus.innerHTML = '<span>' + esc(text) + '</span>' +
      (withRetry ? '<button type="button" class="btn btn-sm" data-act="retry-context">' + esc(T('community.retry')) + '</button>' : '');
  }
  function hideMapStatus() {
    if (!el.mapStatus) return;
    el.mapStatus.hidden = true;
    el.mapStatus.innerHTML = '';
  }

  /* ----------------------------------------------------------------------
     Hover tooltip + coords
     ---------------------------------------------------------------------- */
  function itemQualityLabel(q) {
    if (q === 'preview' || q === 'full' || q === 'community') return T('community.quality.' + q);
    if (!q) return '';
    return String(q);
  }
  function showHover(item, sx, sy) {
    if (!el.hover || !item) return;
    var p = item.props || {};
    var meta = [];
    if (item.iso3) meta.push('<span>' + esc(item.iso3) + '</span>');
    meta.push('<span>' + esc(LEVEL_TAGS[item.level] || item.level) + ' · ' + esc(item.year || state.year) + '</span>');
    if (item.unit_id) meta.push('<code>' + esc(item.unit_id) + '</code>');
    if (p.version !== undefined && p.version !== null) meta.push('<span>v' + esc(p.version) + '</span>');
    var q = item.quality || p.geometry_quality || '';
    if (q) meta.push('<span>' + esc(itemQualityLabel(q)) + '</span>');
    if (item.restricted) meta.push('<span class="cm-hover-ro">' + esc(T('community.hover.readonly')) + '</span>');
    if (state.locatorMode) meta.push('<span>' + esc(T('community.level.' + state.level)) + '</span>');
    el.hover.innerHTML = '<div class="cm-hover-name">' + esc(item.name || item.unit_id || '—') + '</div>' +
      '<div class="cm-hover-meta">' + meta.join('') + '</div>';
    el.hover.hidden = false;
    var hw = el.hover.offsetWidth || 200, hh = el.hover.offsetHeight || 44;
    var x = sx + 14, y = sy + 14;
    if (x + hw > view.width - 8) x = Math.max(8, sx - hw - 12);
    if (y + hh > view.height - 8) y = Math.max(8, sy - hh - 12);
    el.hover.style.left = Math.round(x) + 'px';
    el.hover.style.top = Math.round(y) + 'px';
  }
  function hideHover() {
    if (el.hover) el.hover.hidden = true;
    if (state.hoverEl) {
      try { state.hoverEl.classList.remove('is-hover'); } catch (e) { /* ignore */ }
    }
    state.hoverEl = null;
    state.hoverFid = -1;
    state.hoverItem = null;
  }
  function updateCoords(sx, sy) {
    if (!el.coords) return;
    var ll = screenToLonLat(sx, sy);
    el.coords.textContent = T('community.map.coords', {
      lon: ll.lon.toFixed(3) + '°', lat: ll.lat.toFixed(3) + '°'
    });
  }

  /* ----------------------------------------------------------------------
     Pointer interaction: pan, zoom, pinch, click, vertex drag
     ---------------------------------------------------------------------- */
  var activePointers = {};
  var dragState = null;
  var pinchState = null;

  function eventPoint(e) {
    var rect = el.svg.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }
  function featureFromTarget(target) {
    if (!target || !target.getAttribute) return null;
    var fid = target.getAttribute('data-fid');
    if (fid === null || fid === undefined) return null;
    var idx = Number(fid);
    if (!isFinite(idx) || idx < 0 || idx >= state.viewItems.length) return null;
    return state.viewItems[idx] || null;
  }
  function svgPointerDown(e) {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    var pt = eventPoint(e);
    var target = e.target;
    var handle = target && target.closest ? target.closest('[data-handle]') : null;
    if (handle && state.mode === 'vertex' && state.selected && !state.saving) {
      startVertexDrag(e, handle, pt.x, pt.y);
      return;
    }
    activePointers[e.pointerId] = { x: pt.x, y: pt.y };
    var ids = Object.keys(activePointers);
    if (ids.length >= 2) {
      dragState = null;
      hideHover();
      startPinch();
      return;
    }
    dragState = {
      pointerId: e.pointerId, startX: pt.x, startY: pt.y,
      startCx: view.cx, startCy: view.cy, moved: false,
      target: target, vertexDrag: false
    };
  }
  function startPinch() {
    var ids = Object.keys(activePointers);
    if (ids.length < 2) return;
    var a = activePointers[ids[0]], b = activePointers[ids[1]];
    var cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
    var dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    pinchState = {
      startDist: dist, startScale: view.scale,
      worldX: view.cx + (cx - view.width / 2) / view.scale,
      worldY: view.cy + (cy - view.height / 2) / view.scale,
      centerWorld: null
    };
  }
  function windowPointerMove(e) {
    if (activePointers[e.pointerId]) {
      var pt = eventPoint(e);
      activePointers[e.pointerId].x = pt.x;
      activePointers[e.pointerId].y = pt.y;
    }
    if (dragState && dragState.vertexDrag && e.pointerId === dragState.pointerId) {
      onVertexDragMove(e);
      return;
    }
    if (pinchState) {
      var ids = Object.keys(activePointers);
      if (ids.length >= 2) {
        var a = activePointers[ids[0]], b = activePointers[ids[1]];
        var cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
        var dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        var factor = dist / pinchState.startDist;
        var newScale = clamp(pinchState.startScale * factor, minScale(), MAX_SCALE);
        view.scale = newScale;
        view.cx = pinchState.worldX - (cx - view.width / 2) / newScale;
        view.cy = pinchState.worldY - (cy - view.height / 2) / newScale;
        scheduleApplyView();
      }
      return;
    }
    if (dragState && !dragState.vertexDrag && e.pointerId === dragState.pointerId) {
      var p2 = eventPoint(e);
      var dx = p2.x - dragState.startX, dy = p2.y - dragState.startY;
      if (!dragState.moved && Math.hypot(dx, dy) > 4) {
        dragState.moved = true;
        el.svg.classList.add('is-dragging');
        hideHover();
      }
      if (dragState.moved) {
        view.cx = dragState.startCx - dx / view.scale;
        view.cy = dragState.startCy - dy / view.scale;
        clampView();
        scheduleApplyView();
      }
    }
  }
  function windowPointerUp(e) {
    if (dragState && dragState.vertexDrag && e.pointerId === dragState.pointerId) {
      endVertexDrag(e);
      delete activePointers[e.pointerId];
      return;
    }
    if (activePointers[e.pointerId]) delete activePointers[e.pointerId];
    if (Object.keys(activePointers).length < 2) pinchState = null;
    if (dragState && e.pointerId === dragState.pointerId) {
      var ds = dragState;
      dragState = null;
      el.svg.classList.remove('is-dragging');
      if (!ds.moved && !ds.vertexDrag) {
        var pt = eventPoint(e);
        handleMapClick(pt.x, pt.y, ds.target);
      }
    }
  }
  function windowPointerCancel(e) {
    if (activePointers[e.pointerId]) delete activePointers[e.pointerId];
    if (dragState && dragState.vertexDrag && e.pointerId === dragState.pointerId) {
      endVertexDrag(e);
    }
    dragState = null;
    pinchState = null;
    el.svg.classList.remove('is-dragging');
  }
  function svgPointerMove(e) {
    if (dragState && dragState.vertexDrag) return;
    if (dragState && dragState.moved) return;
    var pt = eventPoint(e);
    updateCoords(pt.x, pt.y);
    if (state.mode === 'draw') {
      var ll = screenToLonLat(pt.x, pt.y);
      state.draw.hover = { lon: ll.lon, lat: ll.lat };
      scheduleDrawOverlay();
      hideHover();
      return;
    }
    if (state.mode === 'vertex') {
      // keep map cursor default over handles; no feature hover while editing vertices
      if (!(e.target && e.target.closest && e.target.closest('[data-handle]'))) hideHover();
      return;
    }
    var item = featureFromTarget(e.target);
    if (item && state.hoverItem !== item) {
      hideHover();
      state.hoverItem = item;
      state.hoverFid = Number(e.target.getAttribute('data-fid'));
      state.hoverEl = e.target;
      try { state.hoverEl.classList.add('is-hover'); } catch (err) { /* ignore */ }
      el.svg.classList.add('is-hover-feature');
    }
    if (item) showHover(item, pt.x, pt.y);
    else hideHover();
  }
  function svgPointerLeave() {
    hideHover();
    if (el.svg) el.svg.classList.remove('is-hover-feature');
  }
  function svgWheel(e) {
    e.preventDefault();
    var pt = eventPoint(e);
    var delta = e.deltaY;
    if (e.deltaMode === 1) delta *= 16;
    else if (e.deltaMode === 2) delta *= 120;
    var factor = Math.exp(-delta * 0.0015);
    factor = clamp(factor, 0.5, 2);
    zoomAt(pt.x, pt.y, factor);
  }
  var drawOverlayRaf = null;
  function scheduleDrawOverlay() {
    if (drawOverlayRaf) return;
    drawOverlayRaf = requestAnimationFrame(function () {
      drawOverlayRaf = null;
      renderDrawOverlay();
    });
  }
  function handleMapClick(sx, sy, target) {
    if (state.mode === 'draw') {
      var pts = state.draw.points;
      if (pts.length >= 3) {
        var first = lonLatToScreen(pts[0][0], pts[0][1]);
        if (Math.hypot(first.x - sx, first.y - sy) < 12) {
          finishDraw();
          return;
        }
      }
      if (pts.length) {
        var lastS = lonLatToScreen(pts[pts.length - 1][0], pts[pts.length - 1][1]);
        if (Math.hypot(lastS.x - sx, lastS.y - sy) < 4) return;
      }
      var ll = screenToLonLat(sx, sy);
      if (!isFinite(ll.lon) || !isFinite(ll.lat)) return;
      // Keep the computed double precision; display paths round separately.
      pts.push([clamp(ll.lon, -180, 180), clamp(ll.lat, -85.05112878, 85.05112878)]);
      state.draw.error = '';
      updateDrawUI();
      renderDrawOverlay();
      return;
    }
    if (state.mode === 'vertex') return;
    var item = featureFromTarget(target);
    if (state.locatorMode && item) {
      // ADM0 background click while editing a deeper level: search its child units.
      if (item.iso3) {
        state.search.q = item.iso3;
        if (el.searchInput) el.searchInput.value = item.iso3;
        runSearch(item.iso3);
        if (el.searchInput) el.searchInput.focus();
      }
      return;
    }
    if (item) {
      selectContextItem(item, false);
      return;
    }
    // empty map click: deselect only when clean
    if (state.selected || state.create) {
      if (hasUnsaved()) return;
      clearSelectionState();
      renderPanel();
      renderOverlay();
      updateURL();
      updateMapStatusForContext(state.viewItems, state.locatorMode);
    }
  }
  function svgKeyDown(e) {
    if (e.target !== el.svg) return;
    if (e.key === '+' || e.key === '=') {
      e.preventDefault(); zoomAt(view.width / 2, view.height / 2, 1.35);
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault(); zoomAt(view.width / 2, view.height / 2, 1 / 1.35);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      var stepPx = 70;
      if (e.key === 'ArrowLeft') view.cx -= stepPx / view.scale;
      if (e.key === 'ArrowRight') view.cx += stepPx / view.scale;
      if (e.key === 'ArrowUp') view.cy -= stepPx / view.scale;
      if (e.key === 'ArrowDown') view.cy += stepPx / view.scale;
      clampView();
      applyView();
    } else if (e.key === 'Escape') {
      if (state.mode === 'draw') { cancelDraw(); }
      else if (state.mode === 'vertex') { stopVertexEdit(); }
    }
  }

  /* ----------------------------------------------------------------------
     Vertex drag
     ---------------------------------------------------------------------- */
  var vertexRaf = null;
  var vertexDragPending = null;
  function getRing(geom, polyIdx, ringIdx) {
    try {
      var polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
      return polys[polyIdx][ringIdx];
    } catch (e) { return null; }
  }
  function startVertexDrag(e, handle, sx, sy) {
    var s = state.selected;
    if (!s || !s.draftGeometry || state.mode !== 'vertex' || !canEditSelected()) return;
    var poly = Number(handle.getAttribute('data-poly'));
    var ring = Number(handle.getAttribute('data-ring'));
    var vert = Number(handle.getAttribute('data-vert'));
    var ringArr = getRing(s.draftGeometry, poly, ring);
    if (!ringArr || !ringArr[vert]) return;
    dragState = {
      pointerId: e.pointerId, vertexDrag: true, poly: poly, ring: ring, vert: vert,
      handleEl: handle, moved: false, startX: sx, startY: sy
    };
    try { handle.classList.add('is-active'); } catch (err) { /* ignore */ }
    el.svg.classList.add('is-dragging');
    hideHover();
    e.preventDefault();
    if (e.stopPropagation) e.stopPropagation();
  }
  function onVertexDragMove(e) {
    var s = state.selected;
    if (!s || !s.draftGeometry || !dragState || !dragState.vertexDrag) return;
    var pt = eventPoint(e);
    var ll = screenToLonLat(pt.x, pt.y);
    if (!isFinite(ll.lon) || !isFinite(ll.lat)) return;
    // Only the dragged vertex changes; keep full precision instead of quantizing
    // to a fixed number of decimals, and never touch the other vertices.
    var lon = clamp(ll.lon, -180, 180);
    var lat = clamp(ll.lat, -85.05112878, 85.05112878);
    var ringArr = getRing(s.draftGeometry, dragState.poly, dragState.ring);
    if (!ringArr || !ringArr[dragState.vert]) return;
    var closed = ringArr.length > 1 && ringArr[0][0] === ringArr[ringArr.length - 1][0] && ringArr[0][1] === ringArr[ringArr.length - 1][1];
    ringArr[dragState.vert] = [lon, lat];
    if (closed && dragState.vert === 0) ringArr[ringArr.length - 1] = [lon, lat];
    if (!dragState.moved) dragState.moved = true;
    s.vertexDirty = true;
    if (s.geometryChange === 'none') s.geometryChange = 'vertex';
    vertexDragPending = { lon: lon, lat: lat };
    if (!vertexRaf) {
      vertexRaf = requestAnimationFrame(function () {
        vertexRaf = null;
        var pending = vertexDragPending;
        vertexDragPending = null;
        refreshDraftCache();
        if (el.draftPath) el.draftPath.setAttribute('d', s.draftD || '');
        if (dragState && dragState.handleEl && pending) {
          var sp = lonLatToScreen(pending.lon, pending.lat);
          dragState.handleEl.setAttribute('cx', r2(sp.x));
          dragState.handleEl.setAttribute('cy', r2(sp.y));
        }
        renderLabels();
      });
    }
  }
  function endVertexDrag(e) {
    var ds = dragState;
    if (!ds) return;
    try { if (ds.handleEl) ds.handleEl.classList.remove('is-active'); } catch (err) { /* ignore */ }
    el.svg.classList.remove('is-dragging');
    var moved = ds.moved;
    dragState = null;
    if (moved) {
      refreshDraftCache();
      state.reviewOpen = false;
      state.pendingSummary = null;
      state.actionError = '';
      renderPanel();
      renderOverlay();
    }
  }
  /* __PART1_END__ */
  /* ----------------------------------------------------------------------
     Context data loading
     ---------------------------------------------------------------------- */
  function normalizeFeatureLevel(f) {
    var p = (f && f.properties) || {};
    if (p.level === undefined || p.level === null) return '';
    var n = normalizeLevel(p.level);
    return (n === 'adm0' || n === 'adm1' || n === 'adm2') ? n : '';
  }
  function featuresForLevel(data, level) {
    if (!data || !Array.isArray(data.features)) return [];
    if (data.hasLevel) {
      return data.features.filter(function (f) { return normalizeFeatureLevel(f) === level; });
    }
    return data.assumedLevel === level ? data.features : [];
  }
  function buildItems(features, assumedLevel, source, locator) {
    var items = [];
    for (var i = 0; i < features.length; i++) {
      var feature = features[i];
      if (!feature || !feature.geometry) continue;
      var props = feature.properties || {};
      var lvl = normalizeFeatureLevel(feature) || assumedLevel;
      var iso3 = String(props.iso3 || props.country_iso3 || props.iso_a3 || '').trim().toUpperCase();
      var unitId = String(props.unit_id !== undefined && props.unit_id !== null ? props.unit_id :
        (feature.id !== undefined && feature.id !== null ? feature.id : '')).trim();
      var built = buildPathAndBBox(feature.geometry);
      if (!built) continue;
      var name = String(props.name || iso3 || unitId || '—');
      items.push({
        feature: feature, props: props, unit_id: unitId, iso3: iso3, name: name,
        level: lvl, year: Number(props.snapshot_year) || state.year,
        bbox: built.bbox, d: built.d, vertices: built.vertices,
        restricted: isoRestricted(iso3), quality: props.geometry_quality || '',
        source: source || 'api', locator: !!locator, fid: items.length
      });
    }
    return items;
  }
  function ingestContext(features, year, source, assumedLevel, opts) {
    opts = opts || {};
    var hasLevel = false;
    var levelsPresent = {};
    for (var i = 0; i < features.length; i++) {
      var lv = normalizeFeatureLevel(features[i]);
      if (lv) { hasLevel = true; levelsPresent[lv] = true; }
    }
    if (!hasLevel) levelsPresent[assumedLevel] = true;
    var data = {
      year: year, source: source, features: features, hasLevel: hasLevel,
      levelsPresent: levelsPresent, assumedLevel: assumedLevel, itemsByLevel: {}
    };
    state.context.data = data;
    state.context.error = null;
    state.context.loading = false;
    renderContext({ fit: opts.silent ? false : (opts.fit !== false) });
    return data;
  }
  function fetchLocalJson(url, timeoutMs) {
    var controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timer = setTimeout(function () {
      if (controller) { try { controller.abort(); } catch (e) { /* ignore */ } }
    }, timeoutMs || 18000);
    var opts = { cache: 'no-store', credentials: 'same-origin' };
    if (controller) opts.signal = controller.signal;
    return fetch(url, opts).then(function (res) {
      clearTimeout(timer);
      if (!res.ok) return null;
      var cl = Number(res.headers.get('content-length') || 0);
      if (cl && cl > MAX_LOCAL_JSON_BYTES) {
        try { if (controller) controller.abort(); } catch (e) { /* ignore */ }
        return null;
      }
      return res.text().then(function (text) {
        if (byteLength(text) > MAX_LOCAL_JSON_BYTES) return null;
        try { return JSON.parse(text); } catch (e) { return null; }
      });
    }).catch(function () { clearTimeout(timer); return null; });
  }
  function localUrlsFor(year, level) {
    var base = 'data/web/';
    if (level === 'adm0') return [base + 'global_adm0_' + year + '.geojson'];
    if (level === 'adm1') return [base + 'global_adm1_' + year + '.geojson'];
    if (level === 'adm2') {
      if (Number(year) !== 2025) return [];
      return CONTINENTS.map(function (c) { return base + 'global_adm2_2025_' + c + '.geojson'; });
    }
    return [];
  }
  function loadLocalContext(year, level) {
    var urls = localUrlsFor(year, level);
    if (!urls.length) return Promise.resolve(null);
    return Promise.all(urls.map(function (u) { return fetchLocalJson(u, 20000); })).then(function (results) {
      var merged = [];
      var okFiles = 0;
      var apiLevel = levelToApi(level);
      results.forEach(function (fc) {
        if (!fc || !Array.isArray(fc.features)) return;
        okFiles++;
        for (var i = 0; i < fc.features.length; i++) {
          var f = fc.features[i];
          if (!f || !f.properties) continue;
          if (f.properties.level === undefined || f.properties.level === null) f.properties.level = apiLevel;
          else f.properties.level = levelToApi(normalizeLevel(f.properties.level));
          if (f.properties.snapshot_year === undefined || f.properties.snapshot_year === null) f.properties.snapshot_year = year;
          if (f.properties.geometry_quality === undefined || f.properties.geometry_quality === null) f.properties.geometry_quality = 'preview';
          merged.push(f);
        }
      });
      return merged.length ? merged : null;
    });
  }
  function loadContext(opts) {
    opts = opts || {};
    var year = state.year, level = state.level;
    var reqId = ++state.context.reqId;
    state.context.loading = true;
    state.context.error = null;
    if (!opts.silent) showMapStatus('loading', T('community.map.loading'), false);

    var existing = state.context.data;
    if (existing && existing.year === year && !opts.force) {
      var canReuse = existing.hasLevel || existing.assumedLevel === level;
      if (canReuse) {
        var hasCurrent = featuresForLevel(existing, level).length > 0;
        var canLocate = state.backend === 'ok' && level !== 'adm0' && existing.levelsPresent && existing.levelsPresent.adm0;
        if (hasCurrent || canLocate) {
          state.context.loading = false;
          renderContext({ fit: opts.fit !== false });
          return Promise.resolve(existing);
        }
      }
    }

    if (existing && !opts.silent) {
      state.context.data = null;
      state.viewItems = [];
      state.locatorMode = false;
      state.hoverItem = null;
      hideHover();
      if (el.context) el.context.innerHTML = '';
      renderOverlay();
    }

    var p;
    if (state.backend === 'ok') {
      p = apiFetch('GET', '/context', { year: year }, null, 20000).then(function (res) {
        if (reqId !== state.context.reqId) return null;
        if (res.ok && res.json && Array.isArray(res.json.features)) {
          return ingestContext(res.json.features, year, 'api', level, { fit: opts.fit !== false, silent: opts.silent });
        }
        state.context.loading = false;
        state.context.data = null;
        state.viewItems = [];
        state.locatorMode = false;
        if (el.context) el.context.innerHTML = '';
        if (res.network) state.context.error = T('community.error.network');
        else state.context.error = T('community.map.error', { level: LEVEL_TAGS[level] || level, year: year });
        renderOverlay();
        showMapStatus('error', state.context.error, true);
        return null;
      });
    } else {
      p = loadLocalContext(year, level).then(function (features) {
        if (reqId !== state.context.reqId) return null;
        if (features && features.length) {
          state.localMode = true;
          updateBanner();
          return ingestContext(features, year, 'local', level, { fit: opts.fit !== false, silent: opts.silent });
        }
        if (level !== 'adm0') {
          return loadLocalContext(year, 'adm0').then(function (adm0) {
            if (reqId !== state.context.reqId) return null;
            if (adm0 && adm0.length) {
              state.localMode = true;
              updateBanner();
              return ingestContext(adm0, year, 'local', 'adm0', { fit: opts.fit !== false, silent: opts.silent });
            }
            state.context.loading = false;
            state.context.data = null;
            state.viewItems = [];
            state.locatorMode = false;
            if (el.context) el.context.innerHTML = '';
            state.context.error = T('community.map.error', { level: LEVEL_TAGS[level] || level, year: year });
            renderOverlay();
            showMapStatus('error', state.context.error, true);
            return null;
          });
        }
        state.context.loading = false;
        state.context.data = null;
        state.viewItems = [];
        state.locatorMode = false;
        if (el.context) el.context.innerHTML = '';
        state.context.error = T('community.map.error', { level: LEVEL_TAGS[level] || level, year: year });
        renderOverlay();
        showMapStatus('error', state.context.error, true);
        return null;
      });
    }
    return p.then(function (data) {
      state.context.loading = false;
      return data;
    });
  }

  /* ----------------------------------------------------------------------
     Selection and unit loading
     ---------------------------------------------------------------------- */
  function selectedBaseEditable(s) {
    if (!s) return false;
    if (s.viewingOld) return false;
    if (s.restricted) return false;
    if (s.frozen) return false;
    if (s.serverEditable !== true) return false;
    if (state.backend !== 'ok' || !state.available || state.frozen) return false;
    return true;
  }
  function canEditSelected() {
    return selectedBaseEditable(state.selected) && !!state.username;
  }
  function createAllowed() {
    return state.backend === 'ok' && state.available && !state.frozen && !!state.username;
  }
  function selectedEditableReason(s) {
    if (!s) return '';
    if (s.viewingOld) return 'old';
    if (s.restricted) return 'restricted';
    if (s.editableReason === 'protected_geometry' || s.editableReason === 'ambiguous_unit_id') return 'protected';
    if (s.frozen || state.frozen) return 'frozen';
    if (s.serverEditable !== true) return 'readonly';
    if (state.backend !== 'ok' || !state.available) return 'backend';
    return '';
  }
  function changedGeometry(s) {
    if (!s || !s.draftGeometry) return null;
    if (s.geometryChange === 'redraw' || s.geometryChange === 'import' || s.geometryChange === 'draw') return s.draftGeometry;
    if (s.geometryChange === 'vertex' && s.vertexDirty) {
      if (s.baseQuality === 'preview' || s.geometry_quality === 'preview' || s.geometrySimplified) return null;
      return s.draftGeometry;
    }
    return null;
  }
  function hasUnsaved() {
    if (state.create) {
      var c = state.create;
      return !!(c.name || c.iso3 || c.sourceUrl || c.comment || c.geometry || state.mode === 'draw' || state.importText);
    }
    var s = state.selected;
    if (!s) return false;
    if (state.mode === 'draw') return true;
    if (s.attrName.trim() !== String(s.baseName || '').trim()) return true;
    if (s.attrIso3.trim().toUpperCase() !== String(s.baseIso3 || '').trim().toUpperCase()) return true;
    if (changedGeometry(s)) return true;
    if (s.sourceUrl || s.comment) return true;
    return false;
  }
  function guardSwitch() {
    if (!hasUnsaved()) return true;
    if (state.conflict && state.conflict.kind === 'ambiguous') return true;
    toast(T('community.toast.unsaved'));
    return false;
  }
  function clearSelectionState() {
    state.selected = null;
    state.create = null;
    state.mode = 'browse';
    state.draw.points = [];
    state.draw.hover = null;
    state.draw.error = '';
    state.draw.snapshot = null;
    state.reviewOpen = false;
    state.pendingSummary = null;
    state.conflict = null;
    state.actionError = '';
    state.importText = '';
    state.importStatus = null;
    state.vertexInfo = null;
    state.ui.geometryOpen = false;
    state.history = { loading: false, items: [], error: null, unitId: '' };
    state.resetPanelScroll = true;
    clearRawSelection();
  }
  function fitItem(item) {
    if (item && item.bbox) fitBBox(item.bbox);
  }
  function selectContextItem(item, fit) {
    if (!item) return;
    if (state.locatorMode) return;
    if (state.backend === 'ok' && item.unit_id) {
      loadUnit(item.unit_id, { fit: !!fit });
      return;
    }
    if (!guardSwitch()) return;
    clearSelectionState();
    var geom = item.feature && item.feature.geometry;
    var built = buildPathAndBBox(geom);
    var props = item.props || {};
    var iso3 = String(props.iso3 || '').trim().toUpperCase();
    var restricted = isoRestricted(iso3) || !isPolygonal(geom);
    state.selected = {
      unit_id: item.unit_id || '', iso3: iso3, name: item.name || '',
      version: Number(props.version) || 0, currentVersion: Number(props.version) || 0,
      viewingOld: false, frozen: false, serverEditable: false,
      editableReason: state.backend === 'ok' ? 'readonly' : 'backend',
      restricted: restricted, geometry_quality: props.geometry_quality || 'preview',
      baseQuality: props.geometry_quality || 'preview',
      geometrySource: props.geometry_source === 'community' ? 'community' : 'baseline',
      geometrySimplified: (props.geometry_quality === 'preview' || props.geometry_simplified === true ||
        (props.geometry_simplification !== undefined && props.geometry_simplification !== null &&
         props.geometry_simplification !== false && props.geometry_simplification !== '')),
      feature: item.feature, props: props,
      committedSource: props.source_url || props.boundary_source_url || props.src_url || '', editing: false,
      baseName: item.name || '', baseIso3: iso3,
      baseGeometry: geom || null, baseD: built ? built.d : '', baseBBox: built ? built.bbox : item.bbox || null,
      attrName: item.name || '', attrIso3: iso3, sourceUrl: '', comment: '',
      draftGeometry: null, draftD: '', draftBBox: null, geometryChange: 'none', vertexDirty: false,
      remoteGeomWarn: false
    };
    state.history = { loading: false, items: [], error: T('community.history.error'), unitId: item.unit_id || '' };
    ensurePanelOpen();
    state.resetPanelScroll = true;
    renderPanel();
    updateURL();
    renderOverlay();
    hideHover();
    if (fit) fitItem(item);
    updateMapStatusForContext(state.viewItems, state.locatorMode);
    resetRawForSelection();
    if (state.locatorMode) { /* not reached */ }
  }
  function loadUnit(unitId, opts) {
    opts = opts || {};
    if (!unitId) return Promise.resolve(false);
    if (!opts.force && !guardSwitch()) return Promise.resolve(false);
    if (state.backend !== 'ok') return Promise.resolve(false);
    clearRawSelection();
    var reqId = ++state.unitReqId;
    var params = { year: state.year, level: levelToApi(state.level), id: unitId };
    if (opts.version !== undefined && opts.version !== null) params.version = opts.version;
    return apiFetch('GET', '/unit', params, null, 18000).then(function (res) {
      if (reqId !== state.unitReqId) return false;
      if (res.network) {
        var netMsg = T('community.error.unit') + ' ' + T('community.error.network');
        state.actionError = netMsg;
        toast(netMsg);
        if (!state.selected) { state.resetPanelScroll = true; renderPanel(); }
        return false;
      }
      if (res.status === 409 && errorCode(res) === 'ambiguous_unit_id') {
        var ambMsg = T('community.error.ambiguous');
        state.actionError = ambMsg;
        toast(ambMsg);
        if (!state.selected) { state.resetPanelScroll = true; renderPanel(); }
        return false;
      }
      if (res.status === 401) {
        state.username = null;
        renderAuth();
        openAuth('login', T('community.auth.sessionExpired'));
        return false;
      }
      if (!res.ok || !res.json || !res.json.feature) {
        var msg = res.status === 404 ? T('community.error.unit') : (extractServerMessage(res) || T('community.error.unit'));
        state.actionError = msg;
        toast(msg);
        if (!state.selected) { state.resetPanelScroll = true; renderPanel(); }
        return false;
      }
      var rv = Number(res.json.version);
      if (!isFinite(rv) || rv < 0 || Math.floor(rv) !== rv) {
        var vmsg = T('community.error.unit');
        state.actionError = vmsg;
        toast(vmsg);
        if (!state.selected) { state.resetPanelScroll = true; renderPanel(); }
        return false;
      }
      buildSelectedFromUnit(res.json, unitId, opts);
      return true;
    });
  }
  function buildSelectedFromUnit(j, fallbackId, opts) {
    opts = opts || {};
    var feature = j.feature;
    var props = feature.properties || {};
    var gq = j.geometry_quality || props.geometry_quality || 'preview';
    if (gq !== 'preview' && gq !== 'full' && gq !== 'community') gq = props.geometry_quality || 'preview';
    if (gq !== 'preview' && gq !== 'full' && gq !== 'community') gq = 'preview';
    var version = Number(j.version);
    if (!isFinite(version) || version < 0 || Math.floor(version) !== version) version = 0;
    var rawCur = (j.current_version !== undefined && j.current_version !== null && j.current_version !== '') ? Number(j.current_version) : NaN;
    var hasCur = isFinite(rawCur) && rawCur >= 0 && Math.floor(rawCur) === rawCur;
    var currentVersion = hasCur ? rawCur : version;
    var viewingOld = (j.is_latest !== undefined) ? !j.is_latest : (hasCur ? (version !== currentVersion) : false);
    var editableReason = j.editable_reason || '';
    var iso3 = String(props.iso3 || '').trim().toUpperCase();
    var restricted = isoRestricted(iso3) || !isPolygonal(feature.geometry);
    var serverEditable = j.editable === true && j.frozen !== true;
    var built = buildPathAndBBox(feature.geometry);
    var unitId = String(props.unit_id || j.unit_id || fallbackId || '').trim();
    var geomSource = j.geometry_source || props.geometry_source ||
      ((gq === 'community' || props.geometry_quality === 'community' || (j.has_baseline === false && version > 0)) ? 'community' : 'baseline');
    if (geomSource !== 'community' && geomSource !== 'baseline') geomSource = 'baseline';
    var geomSimplified = (gq === 'preview' || props.geometry_simplified === true ||
      (props.geometry_simplification !== undefined && props.geometry_simplification !== null &&
       props.geometry_simplification !== false && props.geometry_simplification !== ''));
    state.selected = {
      unit_id: unitId, iso3: iso3, name: props.name || '',
      version: version, currentVersion: currentVersion,
      viewingOld: viewingOld, frozen: j.frozen === true, serverEditable: serverEditable,
      hasBaseline: (j.has_baseline === true) ? true : ((j.has_baseline === false) ? false : undefined),
      editableReason: editableReason, restricted: restricted,
      geometry_quality: gq, baseQuality: gq,
      geometrySource: geomSource, geometrySimplified: geomSimplified,
      geometrySimplificationTolerance: props.geometry_simplification_tolerance !== undefined ? props.geometry_simplification_tolerance : null,
      geometryRepaired: props.geometry_repaired === true,
      feature: feature, props: props,
      committedSource: j.source_url || props.source_url || props.boundary_source_url || props.src_url || '',
      committedSourceName: j.source_name || j.src_name || '', editing: false,
      baseName: props.name || '', baseIso3: iso3,
      baseGeometry: feature.geometry || null,
      baseD: built ? built.d : '', baseBBox: built ? built.bbox : null,
      attrName: props.name || '', attrIso3: iso3,
      sourceUrl: '', comment: '',
      draftGeometry: null, draftD: '', draftBBox: null,
      geometryChange: 'none', vertexDirty: false,
      remoteGeomWarn: false
    };
    state.create = null;
    state.mode = 'browse';
    state.draw.points = [];
    state.draw.hover = null;
    state.draw.error = '';
    state.draw.snapshot = null;
    state.reviewOpen = false;
    state.pendingSummary = null;
    state.conflict = null;
    state.actionError = '';
    state.importText = '';
    state.importStatus = null;
    state.vertexInfo = null;
    state.ui.geometryOpen = false;
    state.history = { loading: true, items: [], error: null, unitId: unitId };
    ensurePanelOpen();
    state.resetPanelScroll = true;
    renderPanel();
    updateURL();
    renderOverlay();
    hideHover();
    if (opts.fit && built) fitBBox(built.bbox);
    updateMapStatusForContext(state.viewItems, state.locatorMode);
    resetRawForSelection();
    loadHistory(unitId);
  }

  /* ----------------------------------------------------------------------
     Panel rendering
     ---------------------------------------------------------------------- */
  function qualityLabel(q) {
    if (q === 'preview' || q === 'full' || q === 'community') return T('community.quality.' + q);
    return T('community.quality.unknown');
  }
  function qualityShort(q) {
    if (q === 'preview' || q === 'full' || q === 'community') return T('community.quality.' + q);
    return '—';
  }
  function kindLabelFor(kind) {
    if (kind === 'vertex') return T('community.geom.kind.vertex');
    if (kind === 'redraw') return T('community.geom.kind.redraw');
    if (kind === 'import') return T('community.geom.kind.import');
    if (kind === 'draw') return T('community.geom.kind.draw');
    return '';
  }
  function geometrySourceOf(s) {
    if (!s) return '';
    if (s.geometrySource === 'community' || s.geometrySource === 'baseline') return s.geometrySource;
    if (s.props && (s.props.geometry_source === 'community' || s.props.geometry_source === 'baseline')) return s.props.geometry_source;
    return (s.geometry_quality === 'community' || (s.props && s.props.geometry_quality === 'community')) ? 'community' : 'baseline';
  }
  function selectionKeyOf(s) {
    if (!s || !s.unit_id) return '';
    return String(state.year) + '|' + normalizeLevel(state.level) + '|' + String(s.unit_id);
  }
  function rawAvailable() {
    var api = window.GTAMAP_RAW_GEOMETRY;
    if (!api || typeof api.getFeature !== 'function') return false;
    if (typeof api.capabilities === 'function') {
      try {
        var cap = api.capabilities();
        if (cap && cap.available === false) return false;
      } catch (e) { /* ignore capability probe errors */ }
    }
    return true;
  }
  function updateRawControl() {
    if (!el.rawGroup || !el.rawToggle) return;
    var s = state.selected;
    var can = rawAvailable() && !!s && !!s.unit_id && !state.create;
    el.rawGroup.hidden = !can;
    el.rawToggle.disabled = !can || state.raw.loading;
    el.rawToggle.setAttribute('aria-pressed', state.raw.toggle ? 'true' : 'false');
    el.rawToggle.textContent = state.raw.toggle ? T('community.geom.rawHide') : T('community.geom.rawLoad');
    el.rawToggle.title = T('community.geom.rawLoad');
  }
  function cancelRawLoad() {
    if (state.raw.abort) {
      try { state.raw.abort.abort(); } catch (e) { /* ignore */ }
    }
    state.raw.abort = null;
    state.raw.token += 1;
    state.raw.loading = false;
  }
  function clearRawSelection() {
    cancelRawLoad();
    state.raw.toggle = false;
    state.raw.key = '';
    state.raw.feature = null;
    state.raw.meta = null;
    state.raw.error = '';
    if (el.rawLayer) el.rawLayer.innerHTML = '';
    updateRawControl();
    updateGeometryPill();
  }
  function renderRawLayer() {
    if (!el.rawLayer) return;
    var s = state.selected;
    if (!state.raw.feature || !s || state.raw.key !== selectionKeyOf(s) || !isPolygonal(state.raw.feature.geometry)) {
      el.rawLayer.innerHTML = '';
      return;
    }
    var built = buildPathAndBBox(state.raw.feature.geometry);
    if (!built || !built.d) { el.rawLayer.innerHTML = ''; return; }
    el.rawLayer.innerHTML = '<path class="cm-raw-feature" d="' + built.d + '"></path>';
  }
  function resetRawForSelection() {
    cancelRawLoad();
    state.raw.toggle = false;
    state.raw.key = selectionKeyOf(state.selected);
    state.raw.feature = null;
    state.raw.meta = null;
    state.raw.error = '';
    if (el.rawLayer) el.rawLayer.innerHTML = '';
    updateRawControl();
    updateGeometryPill();
  }
  function loadRawForSelection() {
    if (!state.raw.toggle || !rawAvailable()) { updateRawControl(); return; }
    var s = state.selected;
    if (!s || !s.unit_id) { updateRawControl(); return; }
    var key = selectionKeyOf(s);
    if (state.raw.feature && state.raw.key === key) {
      renderRawLayer(); updateRawControl(); updateGeometryPill();
      return;
    }
    cancelRawLoad();
    var token = state.raw.token;
    var controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    state.raw.abort = controller;
    state.raw.loading = true;
    state.raw.error = '';
    state.raw.key = key;
    state.raw.feature = null;
    state.raw.meta = null;
    if (el.rawLayer) el.rawLayer.innerHTML = '';
    updateRawControl();
    updateGeometryPill();
    var wantedUnit = String(s.unit_id);
    var wantedIso = String(s.baseIso3 || s.iso3 || '').trim().toUpperCase();
    var rawProps = s.props || {};
    var params = {
      unit_id: wantedUnit,
      level: normalizeLevel(state.level),
      year: Number(state.year),
      iso3: wantedIso,
      signal: controller ? controller.signal : undefined
    };
    if (rawProps.geom_year !== undefined && rawProps.geom_year !== null) params.geom_year = rawProps.geom_year;
    if (rawProps.vintage_year !== undefined && rawProps.vintage_year !== null) params.vintage_year = rawProps.vintage_year;
    Promise.resolve().then(function () {
      return window.GTAMAP_RAW_GEOMETRY.getFeature(params);
    }).then(function (res) {
      if (token !== state.raw.token) return;
      var cur = state.selected;
      if (!cur || selectionKeyOf(cur) !== key || String(cur.unit_id) !== wantedUnit) return;
      var feat = res && res.feature;
      if (!feat || !feat.geometry || !isPolygonal(feat.geometry)) throw new Error('invalid raw geometry');
      var props = feat.properties || {};
      var featUnit = String(props.unit_id || feat.id || '').trim();
      if (featUnit && featUnit !== wantedUnit) throw new Error('raw unit mismatch');
      var featIso = String(props.iso3 || '').trim().toUpperCase();
      if (featIso && wantedIso && featIso !== wantedIso) throw new Error('raw iso mismatch');
      state.raw.feature = feat;
      var rawYear = null;
      if (res && res.sourceYear !== undefined && res.sourceYear !== null && res.sourceYear !== '') rawYear = res.sourceYear;
      else if (res && res.source_year !== undefined && res.source_year !== null && res.source_year !== '') rawYear = res.source_year;
      else if (props.snapshot_year !== undefined && props.snapshot_year !== null && props.snapshot_year !== '') rawYear = props.snapshot_year;
      else if (props.geom_year !== undefined && props.geom_year !== null && props.geom_year !== '') rawYear = props.geom_year;
      else if (props.vintage_year !== undefined && props.vintage_year !== null && props.vintage_year !== '') rawYear = props.vintage_year;
      state.raw.meta = {
        quality: (res && res.quality) ? String(res.quality) : 'full',
        source: (res && res.source) ? String(res.source) : '',
        sourceYear: rawYear
      };
      state.raw.loading = false;
      state.raw.abort = null;
      state.raw.error = '';
      renderRawLayer();
      updateRawControl();
      updateGeometryPill();
    }).catch(function (err) {
      if (token !== state.raw.token) return;
      state.raw.loading = false;
      state.raw.abort = null;
      state.raw.feature = null;
      state.raw.meta = null;
      if (err && err.name === 'AbortError') {
        renderRawLayer(); updateRawControl(); updateGeometryPill();
        return;
      }
      state.raw.error = T('community.geom.rawUnavailable');
      if (el.rawLayer) el.rawLayer.innerHTML = '';
      updateRawControl();
      updateGeometryPill();
      toast(state.raw.error);
    });
  }
  function toggleRawLayer() {
    if (!rawAvailable() || !state.selected || !state.selected.unit_id) return;
    state.raw.toggle = !state.raw.toggle;
    if (!state.raw.toggle) {
      cancelRawLoad();
      state.raw.key = selectionKeyOf(state.selected);
      state.raw.feature = null;
      state.raw.meta = null;
      state.raw.error = '';
      if (el.rawLayer) el.rawLayer.innerHTML = '';
      updateRawControl();
      updateGeometryPill();
      return;
    }
    loadRawForSelection();
  }
  function updateGeometryPill() {
    if (!el.geomPill) return;
    var parts = [];
    var s = state.selected;
    var ctxQuality = '';
    var ctxSourceLabel = '';
    if (s) {
      var q = s.geometry_quality || 'preview';
      var src = geometrySourceOf(s) || 'baseline';
      var items = [qualityLabel(q), src === 'community' ? T('community.geom.source.community') : T('community.geom.source.baseline'), T('community.unit.version', { version: s.version })];
      if (s.viewingOld || s.restricted) items.push(T('community.unit.readonly'));
      if (s.draftGeometry && s.geometryChange !== 'none') {
        var kind = kindLabelFor(s.geometryChange);
        items.push((kind ? kind + ' · ' : '') + T('community.geom.vertices', { n: fmtInt(vertexCountOf(s.draftGeometry)) }));
      }
      parts.push('<span class="cm-pill-main" data-geom-quality="' + escAttr(q) + '" data-geom-source="' + escAttr(src) + '" data-geom-version="' + escAttr(String(s.version)) + '">' + esc(items.join(' · ')) + '</span>');
    } else if (state.viewItems && state.viewItems.length) {
      var qs = {};
      var srcs = {};
      for (var i = 0; i < state.viewItems.length; i++) {
        var it = state.viewItems[i] || {};
        var iq = it.quality;
        if (iq) qs[iq] = 1;
        var ip = it.props || {};
        var isrc = ip.geometry_source === 'community' ? 'community' :
          (ip.geometry_source === 'baseline' ? 'baseline' : (iq === 'community' ? 'community' : 'baseline'));
        srcs[isrc] = 1;
      }
      var qkeys = Object.keys(qs);
      var skeys = Object.keys(srcs);
      if (qkeys.length === 1) {
        ctxQuality = qkeys[0];
        if (skeys.length === 1) {
          ctxSourceLabel = skeys[0] === 'community' ? T('community.geom.source.community') : T('community.geom.source.baseline');
        }
        var ctxText = qualityLabel(ctxQuality) + (ctxSourceLabel ? ' · ' + ctxSourceLabel : '');
        parts.push('<span class="cm-pill-main" data-geom-quality="' + escAttr(ctxQuality) +
          '" data-geom-source="' + escAttr(skeys.length === 1 ? skeys[0] : 'mixed') + '">' + esc(ctxText) + '</span>');
      }
    }
    if (state.raw.loading) {
      parts.push('<span class="cm-pill-raw">' + esc(T('community.geom.rawLoading')) + '</span>');
    } else if (state.raw.error) {
      parts.push('<span class="cm-pill-raw">' + esc(state.raw.error) + '</span>');
    } else if (state.raw.feature && s && state.raw.key === selectionKeyOf(s)) {
      var rq = (state.raw.meta && state.raw.meta.quality) ? state.raw.meta.quality : 'full';
      var rawYearTxt = '';
      if (state.raw.meta && state.raw.meta.sourceYear !== undefined && state.raw.meta.sourceYear !== null && state.raw.meta.sourceYear !== '') {
        rawYearTxt = ' · ' + T('community.year.label') + ' ' + state.raw.meta.sourceYear;
      }
      var rawSourceFull = (state.raw.meta && state.raw.meta.source) ? String(state.raw.meta.source) : '';
      var rawSourceName = rawSourceFull ? rawSourceFull.split('/').pop() : '';
      var rsrc = rawSourceName ? ' · ' + rawSourceName : '';
      parts.push('<span class="cm-pill-raw" data-raw-quality="' + escAttr(rq) + '" data-raw-year="' + escAttr(String((state.raw.meta && state.raw.meta.sourceYear) || '')) + '">' +
        esc(T('community.geom.rawShort') + ' · ' + qualityLabel(rq) + ' · ' + T('community.unit.readonly') + rawYearTxt + rsrc) + '</span>');
    }
    if (!parts.length) {
      el.geomPill.hidden = true;
      el.geomPill.innerHTML = '';
      el.geomPill.removeAttribute('title');
      return;
    }
    el.geomPill.innerHTML = parts.join('<span class="cm-pill-sep" aria-hidden="true"> | </span>');
    el.geomPill.hidden = false;
    var tip = '';
    if (s && (s.geometry_quality === 'preview' || s.geometrySimplified)) {
      tip = T('community.geom.previewWarning');
      var psrc = geometrySourceOf(s) || 'baseline';
      tip += ' — ' + (psrc === 'community' ? T('community.geom.source.community') : T('community.geom.source.baseline'));
      if (psrc === 'baseline' && s.props) {
        var bname = s.props.src_name || s.props.source_name || '';
        if (bname && typeof bname === 'string' && !isHttpUrl(bname)) tip += ': ' + localizedSourceName(bname);
      }
    } else if (!s && ctxQuality === 'preview') {
      tip = T('community.geom.previewWarning') + ' — ' +
        (ctxSourceLabel || T('community.geom.source.baseline'));
    }
    if (state.raw.feature && s && state.raw.key === selectionKeyOf(s)) {
      tip += (tip ? ' ' : '') + T('community.geom.rawShort') + ' · ' + T('community.geom.rawLoad');
      if (state.raw.meta && state.raw.meta.source) tip += ' · ' + state.raw.meta.source;
    }
    if (tip) el.geomPill.title = tip;
    else el.geomPill.removeAttribute('title');
  }
  function importDetailsHtml() {
    var status = '';
    if (state.importStatus) {
      status = '<div class="cm-import-status ' + (state.importStatus.ok ? 'is-ok' : 'is-error') + '" id="cm-import-status">' +
        esc(state.importStatus.message) + '</div>';
    }
    return '<details class="cm-details cm-import" id="cm-import-details"' + (state.ui.importOpen ? ' open' : '') + '>' +
      '<summary>' + esc(T('community.geom.import')) + '</summary>' +
      '<div class="cm-details-body">' +
      '<p class="cm-field-hint">' + esc(T('community.geom.importHint')) + '</p>' +
      '<textarea class="input" data-field="import" spellcheck="false" placeholder="' + escAttr(T('community.geom.importHint')) + '">' + esc(state.importText) + '</textarea>' +
      '<div class="cm-import-row"><label class="cm-field-label" for="cm-import-file">' + esc(T('community.geom.importFile')) + '</label>' +
      '<input type="file" id="cm-import-file" class="cm-file-input" accept=".geojson,.json,application/geo+json,application/json"></div>' +
      '<div class="cm-import-row"><button type="button" class="btn btn-sm btn-primary" data-act="apply-import">' + esc(T('community.geom.importApply')) + '</button></div>' +
      status +
      '</div></details>';
  }
  function historySectionHtml() {
    if (!state.selected) return '';
    var items = state.history.items || [];
    var body = '';
    if (state.history.loading) {
      body = '<div class="cm-empty">' + esc(T('community.history.loading')) + '</div>';
    } else if (state.history.error) {
      body = '<div class="cm-empty">' + esc(state.history.error) + '</div>' +
        '<button type="button" class="cm-refresh-btn" data-act="retry-history">' + esc(T('community.retry')) + '</button>';
    } else if (!items.length) {
      body = '<div class="cm-empty">' + esc(T('community.history.empty')) + '</div>';
    } else {
      var lis = [];
      for (var i = 0; i < items.length; i++) {
        var it = items[i] || {};
        var v = Number(it.version);
        var cur = state.selected && isFinite(v) && v === Number(state.selected.currentVersion);
        var head = '';
        if (cur) {
          head += '<span class="cm-history-version" aria-disabled="true" title="' + escAttr(T('community.history.current')) + '">v' + esc(v) + '</span>';
        } else {
          var vTip = T('community.history.viewVersion', { version: v });
          head += '<button type="button" class="cm-history-version" data-act="view-version" data-version="' + escAttr(v) +
            '" title="' + escAttr(vTip) + '" aria-label="' + escAttr(vTip) + '">v' + esc(v) + '</button>';
        }
        head += '<span class="cm-history-user">' + (it.username ? '@' + esc(it.username) : '—') + '</span>';
        if (cur) head += '<span class="cm-history-current-tag">' + esc(T('community.history.current')) + '</span>';
        head += '<span class="cm-history-time">' + esc(formatTime(it.created_at)) + '</span>';
        var diff = [];
        var ch = it.changes || {};
        if (ch.name) {
          diff.push('<span class="cm-diff-tag">' + esc(T('community.attr.name')) + ': <code>' +
            esc(ch.name.before !== null && ch.name.before !== undefined ? ch.name.before : '—') + ' → ' + esc(ch.name.after) + '</code></span>');
        }
        if (ch.iso3) {
          diff.push('<span class="cm-diff-tag">' + esc(T('community.attr.iso3')) + ': <code>' +
            esc(ch.iso3.before !== null && ch.iso3.before !== undefined ? ch.iso3.before : '—') + ' → ' + esc(ch.iso3.after) + '</code></span>');
        }
        if (ch.geometry && ch.geometry.changed) {
          diff.push('<span class="cm-diff-tag">' + esc(T('community.geom.title')) + ': <code>' +
            esc(qualityShort(ch.geometry.before_quality)) + ' → ' + esc(qualityShort(ch.geometry.after_quality)) + '</code></span>');
        } else if (it.geometry_changed) {
          diff.push('<span class="cm-diff-tag">' + esc(T('community.geom.title')) + '</span>');
        }
        var sourceHtml = revisionSourceHtml(v === 0 ? (it.src_url || it.source_url) : it.source_url, v === 0, v === 0 ? it.src_name : '');
        var permalink = revisionLink(state.selected.unit_id, v, state.year, state.level, it.iso3 || state.selected.baseIso3);
        var commentHtml = it.comment ? esc(it.comment) : esc(T('community.history.noComment'));
        lis.push('<li class="cm-history-item' + (cur ? ' is-current' : '') + '">' +
          '<div class="cm-history-head">' + head + '</div>' +
          '<div class="cm-history-comment">' + commentHtml + '</div><div>' + sourceHtml + ' <a class="cm-revision-version-link" href="' + escAttr(permalink) + '">' + esc(communityT('community.simple.viewVersion', 'View version')) + '</a></div>' +
          (diff.length ? '<div class="cm-history-diff">' + diff.join('') + '</div>' : '') +
          '</li>');
      }
      body = '<ul class="cm-history-list">' + lis.join('') + '</ul>';
    }
    var intro = '';
    var baselineRow = '';
    if (state.backend === 'ok') {
      intro = '<p class="cm-field-hint cm-history-public">' + esc(T('community.history.publicNote')) + '</p>';
      var hasV0 = false;
      for (var vi = 0; vi < items.length; vi++) {
        if (Number(items[vi] && items[vi].version) === 0) { hasV0 = true; break; }
      }
      var hasBaseline = false;
      if (state.selected) {
        if (state.selected.hasBaseline === true) hasBaseline = true;
        else if (state.selected.hasBaseline === false) hasBaseline = false;
        else if (Number(state.selected.version) === 0) hasBaseline = true;
        // If the server did not state has_baseline and the unit is not at v0,
        // do not guess a historical baseline from old revision actions.
      }
      if (hasBaseline && !hasV0) {
        var viewingV0 = Number(state.selected.version) === 0;
        var baseKey = String(state.year) + '/' + normalizeLevel(state.level) + '/' + state.selected.unit_id;
        var baseEv = revisionBaselineEvidence && revisionBaselineEvidence.key === baseKey ? revisionBaselineEvidence : null;
        var baseReady = viewingV0 || !!(baseEv && baseEv.status === 'ok');
        var baseFailed = !viewingV0 && !!(baseEv && baseEv.status === 'error');
        var baseProps = viewingV0 ? state.selected.props : (baseReady ? baseEv.props : null);
        var baseKnown = baseReady ? true : (baseFailed ? false : null);
        var baseUrl = baseProps ? (isHttpUrl(baseProps.src_url) ? baseProps.src_url : (isHttpUrl(baseProps.source_url) ? baseProps.source_url : '')) : '';
        baselineRow = '<div class="cm-baseline-row" id="cm-baseline-row">' +
          (viewingV0 ? '<span class="cm-history-version">v0</span>' : '<button type="button" class="cm-history-version" data-act="view-version" data-version="0" title="' +
          escAttr(T('community.history.baseline')) + '" aria-label="' + escAttr(T('community.history.baseline')) + '">v0</button>') +
          '<span class="cm-history-user">' + esc(T('community.history.baseline')) + '</span>' +
          (Number(state.selected.currentVersion) === 0 ? '<span class="cm-history-current-tag">' + esc(T('community.history.current')) + '</span>' : '') +
          revisionSourceHtml(baseUrl, true, baseProps && baseProps.src_name, baseKnown) +
          ' <a class="cm-revision-version-link" href="' + escAttr(revisionLink(state.selected.unit_id, 0, state.year, state.level, state.selected.baseIso3)) + '">' +
          esc(communityT('community.simple.viewVersion', 'View version')) + '</a></div>';
      }
    }
    return '<div id="history"><details class="cm-details" id="cm-history-details"' + (state.ui.historyOpen ? ' open' : '') + '>' +
      '<summary><span>' + esc(T('community.history.title')) + '</span><span class="cm-badge">' + fmtInt(items.length) + '</span></summary>' +
      '<div class="cm-details-body" id="cm-history-body">' + intro + baselineRow + body + '</div></details></div>';
  }
  function updateHistorySection() {
    var slot = document.getElementById('cm-history-section');
    if (!slot) return;
    slot.innerHTML = historySectionHtml();
  }
  function recentDetailsHtml() {
    var items = state.recent.items || [];
    var body = '';
    if (state.recent.loading && !items.length) {
      body = '<div class="cm-empty">' + esc(T('community.recent.loading')) + '</div>';
    } else if (state.recent.error) {
      body = '<div class="cm-empty">' + esc(T('community.recent.error')) + '</div>';
    } else if (!items.length) {
      body = '<div class="cm-empty">' + esc(T('community.recent.empty', { level: LEVEL_TAGS[state.level] || state.level, year: state.year })) + '</div>';
    } else {
      var lis = [];
      for (var i = 0; i < items.length; i++) {
        var it = items[i] || {};
        var uid = it.unit_id || '';
        var ver = (it.version !== undefined && it.version !== null) ? it.version : '';
        var meta = [];
        if (it.iso3) meta.push('<span class="cm-search-tag">' + esc(it.iso3) + '</span>');
        if (it.username) meta.push('<span>@' + esc(it.username) + '</span>');
        if (it.created_at) meta.push('<span>' + esc(formatTime(it.created_at)) + '</span>');
        var title = '';
        if (it.name) title = esc(it.name);
        else if (it.iso3) title = esc(it.iso3);
        else title = esc(uid || '—');
        var srcLink = revisionSourceHtml(it.source_url, false);
        var permalink = uid && /^\d+$/.test(String(ver)) ? revisionLink(uid, ver,
          it.year !== undefined && it.year !== null ? it.year : state.year,
          it.level !== undefined && it.level !== null ? it.level : state.level, it.iso3) : '';
        var sameScope = (it.year === undefined || it.year === null || Number(it.year) === Number(state.year)) &&
          (it.level === undefined || it.level === null || normalizeLevel(it.level) === normalizeLevel(state.level));
        var rowStart = sameScope && uid ? '<button type="button" class="cm-recent-item" data-act="recent-open" data-unit-id="' + escAttr(uid) +
          '" data-version="' + escAttr(ver) + '">' : (permalink ? '<a class="cm-recent-item cm-revision-version-link" href="' + escAttr(permalink) + '">' : '<div class="cm-recent-item">');
        var rowEnd = sameScope && uid ? '</button>' : (permalink ? '</a>' : '</div>');
        lis.push('<li class="cm-recent-row">' + rowStart +
          '<div class="cm-recent-head"><span class="cm-recent-name">' + title + '</span>' +
          (ver !== '' ? '<span class="cm-recent-version">v' + esc(ver) + '</span>' : '') + '</div>' +
          '<div class="cm-recent-meta">' + meta.join('') + '</div>' +
          (it.comment ? '<div class="cm-recent-comment">' + esc(it.comment) + '</div>' : '') +
          rowEnd + srcLink + (permalink && sameScope ? ' <a class="cm-revision-version-link" href="' + escAttr(permalink) + '">' + esc(communityT('community.simple.viewVersion', 'View version')) + '</a>' : '') + '</li>');
      }
      body = '<ul class="cm-recent-list">' + lis.join('') + '</ul>';
    }
    return '<div id="changes"><details class="cm-details" id="cm-recent-details"' + (state.ui.recentOpen ? ' open' : '') + '>' +
      '<summary><span>' + esc(T('community.recent.title')) + '</span>' +
      '<button type="button" class="cm-refresh-btn" data-act="refresh-recent"' + (state.recent.loading ? ' disabled' : '') + '>' +
      esc(T('community.recent.refresh')) + '</button></summary>' +
      '<div class="cm-details-body" id="cm-recent-body"><p class="cm-field-hint">' +
      esc(communityT('community.simple.recentScope', 'Showing {level} · {year}. Change the year or level in the toolbar to see other changes.', { level: LEVEL_TAGS[state.level] || state.level, year: state.year })) + '</p>' + body + '</div></details></div>';
  }
  function recentSectionHtml() {
    return '<div id="cm-recent-section">' + recentDetailsHtml() + '</div>';
  }
  function updateRecentSection() {
    var slot = document.getElementById('cm-recent-section');
    if (!slot) return;
    slot.innerHTML = recentDetailsHtml();
  }
  function conflictHtml() {
    var c = state.conflict;
    if (!c) return '';
    var html = '<div class="cm-conflict" role="alert" tabindex="-1" id="cm-conflict-box">';
    html += '<p class="cm-conflict-title">' + esc(T('community.conflict.title')) + '</p>';
    if (c.kind === 'ambiguous') {
      html += '<p>' + esc(T('community.error.ambiguous')) + '</p>';
      html += '<div class="cm-conflict-actions">' +
        '<button type="button" class="btn btn-primary" data-act="focus-search">' + esc(T('community.search.label')) + '</button>' +
        '<button type="button" class="btn" data-act="conflict-copy">' + esc(T('community.conflict.copy')) + '</button>' +
        (state.selected ? '<button type="button" class="btn" data-act="conflict-discard">' + esc(T('community.conflict.discard')) + '</button>' : '') +
        '</div>';
    } else {
      html += '<p>' + esc(T('community.conflict.body', {
        ours: (c.ours !== undefined && c.ours !== null) ? c.ours : '—',
        latest: (c.latest !== undefined && c.latest !== null) ? c.latest : '—'
      })) + '</p>';
      if (c.remoteGeom) html += '<p>' + esc(T('community.conflict.remoteGeom')) + '</p>';
      html += '<div class="cm-conflict-actions">' +
        '<button type="button" class="btn btn-primary" data-act="conflict-keep">' + esc(T('community.conflict.keep')) + '</button>' +
        '<button type="button" class="btn" data-act="conflict-discard">' + esc(T('community.conflict.discard')) + '</button>' +
        '<button type="button" class="btn" data-act="conflict-copy">' + esc(T('community.conflict.copy')) + '</button>' +
        '<button type="button" class="btn" data-act="conflict-history">' + esc(T('community.conflict.history')) + '</button>' +
        '</div>';
    }
    if (c.showDraftJson) {
      html += '<textarea class="input cm-draft-json" id="cm-draft-json" readonly>' + esc(c.draftJson || '') + '</textarea>';
    }
    html += '</div>';
    return html;
  }
  function contributionLicenseHtml() {
    return '<p class="cm-license-note" id="cm-license-note">' +
      '<span>' + esc(T('community.license.contribution')) + '</span> ' +
      '<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="license noopener noreferrer">CC BY 4.0</a></p>';
  }
  function reviewHtml(summary) {
    if (!summary) return '';
    function row(label, valHtml) {
      return '<div class="cm-review-row"><dt>' + esc(label) + '</dt><dd>' + valHtml + '</dd></div>';
    }
    var rows = '';
    if (summary.isCreate) {
      rows += row(T('community.attr.name'), esc(summary.nameAfter));
      rows += row(T('community.attr.iso3'), esc(summary.isoAfter));
    } else {
      if (summary.nameChanged) {
        rows += row(T('community.attr.name'), esc(summary.nameBefore || '—') + ' → ' + esc(summary.nameAfter));
      }
      if (summary.isoChanged) {
        rows += row(T('community.attr.iso3'), esc(summary.isoBefore || '—') + ' → ' + esc(summary.isoAfter));
      }
    }
    var geomVal;
    if (summary.geometry) {
      geomVal = esc(T('community.save.geometry', {
        kind: T(summary.geometry.kindKey || 'community.geom.kind.draw'),
        type: summary.geometry.type,
        vertices: fmtInt(summary.geometry.vertices)
      }));
    } else {
      geomVal = esc(T('community.save.noGeometry'));
    }
    rows += row(T('community.geom.title'), geomVal);
    rows += row(T('community.evidence.source'),
      isHttpUrl(summary.sourceUrl)
        ? '<a href="' + escAttr(summary.sourceUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(summary.sourceUrl) + '</a>'
        : esc(summary.sourceUrl));
    rows += row(T('community.evidence.comment'), esc(summary.comment));
    var target;
    if (summary.isCreate) {
      target = esc(T('community.save.newUnit')) + ' · ' + esc(LEVEL_TAGS[state.level] || state.level) + ' · ' + esc(state.year);
    } else {
      target = esc(summary.unitName) + ' · <code>' + esc(summary.unitId) + '</code> · v' + esc(summary.baseVersion);
    }
    var previewNote = summary.previewKept ? '<p class="cm-note cm-note-warn">' + esc(T('community.save.previewKept')) + '</p>' : '';
    return '<div class="cm-review" id="cm-review">' +
      '<p class="cm-review-title">' + esc(T('community.save.title')) + '</p>' +
      '<p class="cm-field-hint" style="margin:0 0 .35rem">' + target + '</p>' +
      '<dl class="cm-review-list">' + rows + '</dl>' + previewNote + contributionLicenseHtml() +
      '<div class="cm-actions">' +
      '<button type="button" class="btn btn-primary" data-act="confirm-save"' + (state.saving ? ' disabled' : '') + '>' +
      esc(state.saving ? T('community.save.saving') : T('community.save.confirm')) + '</button>' +
      '<button type="button" class="btn" data-act="cancel-review"' + (state.saving ? ' disabled' : '') + '>' + esc(T('community.save.back')) + '</button>' +
      '</div></div>';
  }
  function renderEmptyPanel() {
    var err = state.actionError ? '<p class="cm-form-error" role="alert">' + esc(state.actionError) + '</p>' : '';
    var newBlocked = newActionBlockedReason();
    return '<div class="cm-empty"><span class="cm-empty-title">' + esc(T('community.panel.selectTitle')) + '</span>' +
      '<span>' + esc(T('community.panel.selectHint')) + '</span></div>' + err +
      '<div class="cm-inline-actions"><button type="button" class="btn btn-sm btn-primary" data-act="new-polygon"' +
      (newBlocked ? ' disabled aria-disabled="true" title="' + escAttr(newBlocked) + '"' : '') + '>+ ' +
      esc(T('community.panel.new')) + '</button></div>' + recentSectionHtml();
  }
  function renderUnitPanel() {
    var s = state.selected;
    if (!s) return '';
    var canEdit = canEditSelected();
    var structural = selectedBaseEditable(s);
    var disabledAttr = canEdit ? '' : ' disabled';
    var badges = ['<span class="cm-badge is-version">v' + esc(s.version) + '</span>'];
    var qClass = s.geometry_quality === 'preview' ? 'is-preview' : (s.geometry_quality === 'full' ? 'is-full' : (s.geometry_quality === 'community' ? 'is-community' : ''));
    badges.push('<span class="cm-badge ' + qClass + '">' + esc(qualityLabel(s.geometry_quality)) + '</span>');
    var srcKey = geometrySourceOf(s) || 'baseline';
    badges.push('<span class="cm-badge cm-badge-source">' +
      esc(srcKey === 'community' ? T('community.geom.source.community') : T('community.geom.source.baseline')) + '</span>');
    if (structural) badges.push('<span class="cm-badge is-editable">' + esc(T('community.unit.editable')) + '</span>');
    else badges.push('<span class="cm-badge is-readonly">' + esc(T('community.unit.readonly')) + '</span>');
    badges.push('<span class="cm-badge">' + esc(LEVEL_TAGS[state.level] || state.level) + ' · ' + esc(state.year) + '</span>');

    var notes = '';
    if (s.viewingOld) {
      notes += '<div class="cm-note cm-note-info"><span>' + esc(T('community.version.viewingOld', { version: s.version })) + '</span>' +
        '<div class="cm-note-row"><button type="button" class="btn btn-sm btn-primary" data-act="back-current">' +
        esc(T('community.version.backToCurrent')) + '</button></div></div>';
    }
    if (s.restricted) {
      notes += '<div class="cm-note cm-note-warn">' + esc(T('community.unit.readonlyNote')) + '</div>';
    } else if (s.editableReason === 'protected_geometry' || s.editableReason === 'ambiguous_unit_id') {
      notes += '<div class="cm-note">' + esc(T('community.unit.readonlyOther')) + '</div>';
    } else if (s.frozen || state.frozen) {
      notes += '<div class="cm-note cm-note-warn">' + esc(T('community.unit.frozen')) + '</div>';
    } else if (s.serverEditable !== true) {
      notes += '<div class="cm-note">' + esc(T('community.unit.readonlyOther')) + '</div>';
    }
    if (state.backend !== 'ok') {
      notes += '<div class="cm-note">' + esc(bannerTextForBackend()) + '</div>';
    } else if (!state.available) {
      notes += '<div class="cm-note cm-note-warn">' + esc(T('community.banner.unavailable')) + '</div>';
    }
    if (state.level !== 'adm0' && state.locatorMode && state.context.data && state.context.data.source === 'api') {
      notes += '<div class="cm-note">' + esc(T('community.map.selectedNote', { version: s.version })) + '</div>';
    }
    var previewNote = s.geometry_quality === 'preview'
      ? '<div class="cm-note cm-note-warn">' +
        esc(T(s.viewingOld ? 'community.geom.previewInfo' : (structural ? 'community.geom.previewWarning' : 'community.geom.previewStatic'))) + '</div>' : '';
    if (s.remoteGeomWarn && !state.conflict) {
      notes += '<div class="cm-note cm-note-warn">' + esc(T('community.conflict.remoteGeom')) + '</div>';
    }

    var source = String(s.committedSource || '').trim();
    var sourceName = s.committedSourceName || '';
    if (!sourceName && s.props) {
      // Baseline src_name only describes the published source; never pair it
      // with a community revision's (or another) source URL.
      var baselineSource = String(s.props.src_url || s.props.boundary_source_url || '').trim();
      if (!source || (baselineSource && source === baselineSource)) {
        sourceName = s.props.src_name || s.props.source_name || s.props.source || '';
      }
    }
    if (typeof sourceName !== 'string' || isHttpUrl(sourceName)) sourceName = '';
    sourceName = localizedSourceName(sourceName.trim());
    var sourceHtml = (sourceName ? esc(sourceName) : '') + (isHttpUrl(source)
      ? (sourceName ? ' · ' : '') + '<a href="' + escAttr(source) + '" target="_blank" rel="noopener noreferrer">' + esc(T('community.simple.viewSource')) + '</a>'
      : (!sourceName ? esc(T('community.simple.noSource')) : ''));
    var summary = '<div class="cm-simple-summary"><p>' + esc(T('community.attr.iso3')) + ': ' + esc(s.baseIso3 || '—') + '</p>' +
      '<p>' + esc(T('community.simple.source')) + ': ' + sourceHtml + '</p>' +
      '<details><summary>' + esc(T('community.simple.details')) + '</summary><code class="cm-unit-id">unit_id: ' + esc(s.unit_id || '—') + '</code></details></div>';
    var head = '<div class="cm-unit-head"><h2 class="cm-unit-name">' + esc(s.name || '—') + '</h2>' +
      '<div class="cm-badges">' + badges.join('') + '</div></div>';
    var historyAction = '<a class="btn btn-sm" href="#history">' + esc(T('community.simple.history')) + '</a>';
    if (!s.editing || !canEdit) {
      var entry = '<div class="cm-entry-actions">' + (structural ? '<button type="button" class="btn btn-primary" data-act="start-edit">' +
        esc(T('community.simple.edit')) + '</button>' : '') + historyAction + '</div>';
      var pending = state.actionError ? '<p class="cm-form-error" role="alert">' + esc(state.actionError) + '</p>' : '';
      if (state.conflict) pending += conflictHtml();
      var readonlyGeometry = !structural && previewNote
        ? '<details class="cm-details cm-geometry-options" id="cm-geometry-options"' +
          (state.ui.geometryOpen ? ' open' : '') + '><summary>' + esc(T('community.simple.geometry')) +
          '</summary><div class="cm-details-body">' + previewNote + '</div></details>' : '';
      return head + notes + summary + entry + pending + readonlyGeometry +
        '<div id="cm-history-section">' + historySectionHtml() + '</div>' + recentSectionHtml();
    }

    var attrsHtml = '<div class="cm-section">' +
      '<div class="cm-field"><label class="cm-field-label" for="cm-attr-name">' + esc(T('community.attr.name')) + '</label>' +
      '<input class="input" id="cm-attr-name" data-field="name" type="text" maxlength="200" autocomplete="off" value="' + escAttr(s.attrName) + '"' + disabledAttr + '></div>' +
      '<div class="cm-field"><label class="cm-field-label" for="cm-attr-iso3">' + esc(T('community.attr.iso3')) + '</label>' +
      '<input class="input" id="cm-attr-iso3" data-field="iso3" type="text" maxlength="3" autocomplete="off" autocapitalize="characters" spellcheck="false" value="' + escAttr(s.attrIso3) + '"' + disabledAttr + '></div>' +
      '</div>';

    var geomHtml = previewNote;
    if (s.draftGeometry) {
      var gType = s.draftGeometry.type || 'Polygon';
      var gVerts = vertexCountOf(s.draftGeometry);
      var gKind = '';
      if (s.geometryChange === 'import') gKind = kindLabelFor('import');
      else if (s.geometryChange === 'redraw') gKind = kindLabelFor('redraw');
      else if (s.geometryChange === 'vertex') gKind = kindLabelFor('vertex');
      else if (s.geometryChange === 'draw') gKind = kindLabelFor('draw');
      geomHtml += '<div class="cm-vertex-status" id="cm-vertex-status">' +
        (gKind ? '<strong>' + esc(gKind) + '</strong> · ' : '') +
        esc(T('community.geom.vertices', { n: fmtInt(gVerts) })) + ' · ' + esc(gType) +
        (state.mode === 'vertex' ? '<br>' + esc(T('community.geom.vertexHint')) + ' <span id="cm-vertex-limit-note"></span>' : '') +
        '</div>';
    } else if (state.mode === 'vertex') {
      geomHtml += '<div class="cm-vertex-status" id="cm-vertex-status">' + esc(T('community.geom.vertexHint')) +
        ' <span id="cm-vertex-limit-note"></span></div>';
    }
    if (canEdit) {
      var actionBtns = [];
      if (state.mode !== 'draw') {
        var canVertex = ((s.geometry_quality !== 'preview' && !s.geometrySimplified) || s.geometryChange === 'import' || s.geometryChange === 'redraw' || !!s.draftGeometry);
        if (canVertex) {
          if (state.mode === 'vertex') {
            actionBtns.push('<button type="button" class="btn btn-sm btn-primary" data-act="stop-vertices">' + esc(T('community.geom.stopVertices')) + '</button>');
          } else {
            actionBtns.push('<button type="button" class="btn btn-sm" data-act="edit-vertices">' + esc(T('community.geom.editVertices')) + '</button>');
          }
        }
        actionBtns.push('<button type="button" class="btn btn-sm" data-act="redraw">' + esc(T('community.geom.redraw')) + '</button>');
        if (s.draftGeometry) {
          actionBtns.push('<button type="button" class="btn btn-sm" data-act="reset-geometry">' + esc(T('community.geom.reset')) + '</button>');
        }
      }
      if (actionBtns.length) geomHtml += '<div class="cm-geo-actions">' + actionBtns.join('') + '</div>';
      if (state.mode !== 'draw') geomHtml += importDetailsHtml();
    }
    var geomSection = '<details class="cm-details cm-geometry-options" id="cm-geometry-options"' +
      (state.ui.geometryOpen || state.mode === 'draw' || state.mode === 'vertex' ? ' open' : '') +
      '><summary>' + esc(T('community.simple.geometry')) + '</summary><div class="cm-details-body">' + geomHtml + '</div></details>';

    var evidenceHtml = '';
    if (structural) {
      evidenceHtml = '<div class="cm-section"><p class="cm-section-title">' + esc(T('community.evidence.title')) + '</p>' +
        '<div class="cm-field"><label class="cm-field-label" for="cm-evidence-source">' + esc(T('community.evidence.source')) + '</label>' +
        '<input class="input" id="cm-evidence-source" data-field="source" type="url" maxlength="2048" autocomplete="off" placeholder="' +
        escAttr(T('community.evidence.sourcePlaceholder')) + '" value="' + escAttr(s.sourceUrl) + '"' + disabledAttr + '></div>' +
        '<div class="cm-field"><label class="cm-field-label" for="cm-evidence-comment">' + esc(T('community.evidence.comment')) + '</label>' +
        '<textarea class="input" id="cm-evidence-comment" data-field="comment" rows="2" maxlength="2000" placeholder="' +
        escAttr(T('community.evidence.commentPlaceholder')) + '"' + disabledAttr + '>' + esc(s.comment) + '</textarea></div></div>';
    }

    var footer = '';
    if (state.actionError) footer += '<p class="cm-form-error" role="alert">' + esc(state.actionError) + '</p>';
    if (state.conflict) {
      footer += conflictHtml();
    } else if (state.reviewOpen && state.pendingSummary) {
      footer += reviewHtml(state.pendingSummary);
    } else if (structural) {
      if (canEdit) {
        var dis = state.saving || state.mode === 'draw';
        footer += '<div class="cm-actions"><button type="button" class="btn btn-primary" data-act="review-save"' +
          (dis ? ' disabled' : '') + (state.mode === 'draw' ? ' title="' + escAttr(T('community.draw.hint')) + '"' : '') + '>' +
          esc(T('community.save.review')) + '</button></div>';
      }
    }

    var editActions = '<div class="cm-entry-actions"><button type="button" class="btn btn-sm" data-act="exit-edit"' +
      (state.saving ? ' disabled' : '') + '>' + esc(T('community.simple.exitEdit')) + '</button>' + historyAction + '</div>';
    return head + notes + summary + editActions + attrsHtml + evidenceHtml + geomSection + contributionLicenseHtml() + footer +
      '<div id="cm-history-section">' + historySectionHtml() + '</div>' + recentSectionHtml();
  }
  function renderCreatePanel() {
    var c = state.create;
    if (!c) return '';
    var canEdit = createAllowed();
    var structural = state.backend === 'ok' && state.available && !state.frozen;
    var disabledAttr = canEdit ? '' : ' disabled';
    var notes = '';
    if (state.backend !== 'ok') notes += '<div class="cm-note">' + esc(bannerTextForBackend()) + '</div>';
    else if (!state.available) notes += '<div class="cm-note cm-note-warn">' + esc(T('community.banner.unavailable')) + '</div>';
    else if (state.frozen) notes += '<div class="cm-note cm-note-warn">' + esc(T('community.unit.frozen')) + '</div>';
    else if (!state.username) {
      notes += '<div class="cm-note cm-note-info"><span>' + esc(T('community.auth.loginRequired')) + '</span>' +
        '<div class="cm-note-row"><button type="button" class="btn btn-sm btn-primary" data-act="open-auth">' +
        esc(T('community.auth.signIn')) + '</button></div></div>';
    }
    var badges = '<span class="cm-badge is-version">' + esc(T('community.save.newUnit')) + '</span>' +
      '<span class="cm-badge">' + esc(LEVEL_TAGS[state.level] || state.level) + ' · ' + esc(state.year) + '</span>';
    var attrsHtml = '<div class="cm-section">' +
      '<div class="cm-field"><label class="cm-field-label" for="cm-attr-name">' + esc(T('community.attr.name')) + '</label>' +
      '<input class="input" id="cm-attr-name" data-field="name" type="text" maxlength="200" autocomplete="off" value="' + escAttr(c.name) + '"' + disabledAttr + '></div>' +
      '<div class="cm-field"><label class="cm-field-label" for="cm-attr-iso3">' + esc(T('community.attr.iso3')) + '</label>' +
      '<input class="input" id="cm-attr-iso3" data-field="iso3" type="text" maxlength="3" autocomplete="off" autocapitalize="characters" spellcheck="false" value="' + escAttr(c.iso3) + '"' + disabledAttr + '></div>' +
      '</div>';
    var geomHtml = '';
    if (c.geometry) {
      var kLabel = c.geometryKind === 'import' ? kindLabelFor('import') : kindLabelFor('draw');
      geomHtml += '<div class="cm-vertex-status" id="cm-vertex-status">' +
        (kLabel ? '<strong>' + esc(kLabel) + '</strong> · ' : '') +
        esc(T('community.geom.vertices', { n: fmtInt(vertexCountOf(c.geometry)) })) + ' · ' + esc(c.geometry.type || 'Polygon') + '</div>';
    }
    if (canEdit && state.mode !== 'draw') {
      var btns = [];
      if (c.geometry) {
        btns.push('<button type="button" class="btn btn-sm" data-act="redraw">' + esc(T('community.geom.redraw')) + '</button>');
        btns.push('<button type="button" class="btn btn-sm" data-act="clear-geometry">' + esc(T('community.geom.clear')) + '</button>');
      } else {
        btns.push('<button type="button" class="btn btn-sm btn-primary" data-act="draw-polygon">' + esc(T('community.geom.draw')) + '</button>');
      }
      geomHtml += '<div class="cm-geo-actions">' + btns.join('') + '</div>' + importDetailsHtml();
    } else if (state.mode === 'draw') {
      geomHtml += '<div class="cm-note cm-note-info">' + esc(T('community.draw.hint')) + '</div>';
    }
    var geomSection = '<details class="cm-details cm-geometry-options" id="cm-geometry-options"' +
      (state.ui.geometryOpen || state.mode === 'draw' || state.mode === 'vertex' ? ' open' : '') +
      '><summary>' + esc(T('community.simple.geometry')) + '</summary><div class="cm-details-body">' + geomHtml + '</div></details>';
    var evidenceHtml = '';
    if (structural) {
      evidenceHtml = '<div class="cm-section"><p class="cm-section-title">' + esc(T('community.evidence.title')) + '</p>' +
        '<div class="cm-field"><label class="cm-field-label" for="cm-evidence-source">' + esc(T('community.evidence.source')) + '</label>' +
        '<input class="input" id="cm-evidence-source" data-field="source" type="url" maxlength="2048" autocomplete="off" placeholder="' +
        escAttr(T('community.evidence.sourcePlaceholder')) + '" value="' + escAttr(c.sourceUrl) + '"' + disabledAttr + '></div>' +
        '<div class="cm-field"><label class="cm-field-label" for="cm-evidence-comment">' + esc(T('community.evidence.comment')) + '</label>' +
        '<textarea class="input" id="cm-evidence-comment" data-field="comment" rows="2" maxlength="2000" placeholder="' +
        escAttr(T('community.evidence.commentPlaceholder')) + '"' + disabledAttr + '>' + esc(c.comment) + '</textarea></div></div>';
    }
    var footer = '';
    if (state.actionError) footer += '<p class="cm-form-error" role="alert">' + esc(state.actionError) + '</p>';
    if (state.conflict) {
      footer += conflictHtml();
    } else if (state.reviewOpen && state.pendingSummary) {
      footer += reviewHtml(state.pendingSummary);
    } else if (structural) {
      var dis = state.saving || state.mode === 'draw' || !state.username;
      footer += '<div class="cm-actions">' +
        '<button type="button" class="btn btn-primary" data-act="review-save"' + (dis ? ' disabled' : '') + '>' + esc(T('community.save.review')) + '</button>' +
        '<button type="button" class="btn" data-act="cancel-create"' + (state.saving ? ' disabled' : '') + '>' + esc(T('community.panel.cancel')) + '</button>' +
        '</div>';
    } else {
      footer += '<div class="cm-actions"><button type="button" class="btn" data-act="cancel-create">' + esc(T('community.panel.cancel')) + '</button></div>';
    }
    return '<div class="cm-unit-head"><h2 class="cm-unit-name">' + esc(T('community.panel.new')) + '</h2>' +
      '<div class="cm-badges">' + badges + '</div></div>' +
      notes + attrsHtml + geomSection + evidenceHtml + contributionLicenseHtml() + footer + recentSectionHtml();
  }
  function renderPanel() {
    if (!el.panelBody) return;
    var scroll = el.panelBody.scrollTop;
    var html;
    if (state.create) html = renderCreatePanel();
    else if (state.selected) html = renderUnitPanel();
    else html = renderEmptyPanel();
    el.panelBody.innerHTML = html;
    updatePanelToggle();
    if (state.resetPanelScroll) {
      state.resetPanelScroll = false;
      el.panelBody.scrollTop = 0;
    } else {
      el.panelBody.scrollTop = scroll;
    }
    updateVertexLimitNote();
    updateDrawUI();
  }
  /* __PART2_END__ */
  /* ----------------------------------------------------------------------
     Panel toggle, banner, connection, toast
     ---------------------------------------------------------------------- */
  function updatePanelToggle() {
    if (el.panel) el.panel.hidden = !state.panelOpen;
    if (el.panelToggle) {
      el.panelToggle.textContent = state.panelOpen ? T('community.panel.hide') : T('community.panel.show');
      el.panelToggle.setAttribute('aria-expanded', state.panelOpen ? 'true' : 'false');
    }
    if (el.panelClose) {
      el.panelClose.setAttribute('aria-label', T('community.panel.hide'));
      el.panelClose.setAttribute('title', T('community.panel.hide'));
    }
  }
  function setPanelOpen(open) {
    state.panelOpen = !!open;
    updatePanelToggle();
    if (typeof requestAnimationFrame !== 'undefined') {
      requestAnimationFrame(function () { resizeMap(); });
    } else {
      resizeMap();
    }
  }
  function ensurePanelOpen() {
    if (!state.panelOpen) setPanelOpen(true);
  }
  function toast(msg) {
    if (!el.toast || !msg) return;
    if (state.toastTimer) clearTimeout(state.toastTimer);
    el.toast.textContent = msg;
    el.toast.hidden = false;
    state.toastTimer = setTimeout(function () {
      if (el.toast) el.toast.hidden = true;
    }, 3800);
  }
  function bannerTextForBackend() {
    if (state.backend === 'static') {
      return T('community.banner.static') + (state.localMode ? ' ' + T('community.banner.local') : '');
    }
    if (state.backend === 'offline') return T('community.banner.offline');
    if (state.backend === 'unavailable') return T('community.banner.unavailable');
    if (state.backend === 'ok') {
      if (!state.available) return T('community.banner.unavailable') + (state.localMode ? ' ' + T('community.banner.local') : '');
      if (state.frozen) return T('community.unit.frozen');
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return T('community.banner.offline');
    }
    return '';
  }
  function bannerInfo() {
    if (state.backend === 'loading') return null;
    if (state.backend === 'static') return { kind: 'static', text: bannerTextForBackend(), retry: true };
    if (state.backend === 'offline') return { kind: 'offline', text: bannerTextForBackend(), retry: true };
    if (state.backend === 'unavailable') return { kind: 'static', text: bannerTextForBackend(), retry: true };
    if (state.backend === 'ok') {
      if (!state.available) return { kind: 'static', text: bannerTextForBackend(), retry: true };
      if (state.frozen) return { kind: 'static', text: bannerTextForBackend(), retry: false };
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return { kind: 'offline', text: T('community.banner.offline'), retry: true };
      }
    }
    return null;
  }
  function updateBanner() {
    if (!el.banner) return;
    var info = bannerInfo();
    if (!info) {
      el.banner.hidden = true;
      el.banner.innerHTML = '';
      el.banner.removeAttribute('data-kind');
      return;
    }
    el.banner.hidden = false;
    el.banner.setAttribute('data-kind', info.kind);
    el.banner.innerHTML = '<span>' + esc(info.text) + '</span>' +
      (info.retry ? '<button type="button" class="btn btn-sm" data-act="retry-connection">' + esc(T('community.retry')) + '</button>' : '');
  }
  function newActionBlockedReason() {
    if (state.backend === 'loading') return T('community.conn.loading');
    if (state.backend !== 'ok') return bannerTextForBackend();
    if (!state.available) return T('community.banner.unavailable');
    if (state.frozen) return T('community.unit.frozen');
    return '';
  }
  function updateNewButton() {
    if (!el.newBtn) return;
    var reason = newActionBlockedReason();
    el.newBtn.disabled = !!reason;
    el.newBtn.setAttribute('aria-disabled', reason ? 'true' : 'false');
    if (reason) el.newBtn.setAttribute('title', reason);
    else el.newBtn.removeAttribute('title');
  }
  function updateConnectionUI() {
    if (!el.conn || !el.connText) return;
    var st, text;
    if (state.backend === 'loading') {
      st = 'loading'; text = T('community.conn.loading');
    } else if (state.backend === 'ok') {
      if (!state.available) {
        st = 'offline'; text = T('community.conn.unavailable');
      } else if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        st = 'offline'; text = T('community.conn.offline');
      } else {
        st = 'ok'; text = T('community.conn.ok');
      }
    } else if (state.backend === 'static') {
      st = 'static'; text = T('community.conn.static');
    } else if (state.backend === 'unavailable') {
      st = 'offline'; text = T('community.conn.unavailable');
    } else {
      st = 'offline'; text = T('community.conn.offline');
    }
    el.conn.setAttribute('data-state', st);
    el.connText.textContent = text;
    updateNewButton();
  }
  function checkStatus() {
    state.backend = 'loading';
    updateConnectionUI();
    updateBanner();
    if (window.location.protocol === 'file:') {
      state.backend = 'static';
      updateConnectionUI();
      updateBanner();
      return Promise.resolve();
    }
    var req;
    try {
      req = apiFetch('GET', '/status', null, null, 9000);
    } catch (e) {
      state.backend = 'offline';
      updateConnectionUI(); updateBanner();
      return Promise.resolve();
    }
    return req.then(function (res) {
      if (res.network) {
        state.backend = 'offline';
        updateConnectionUI(); updateBanner();
        return;
      }
      var j = res.json;
      if (res.ok && j && typeof j === 'object' && !j.error &&
          (Array.isArray(j.years) || j.levels !== undefined || j.matrix !== undefined || 'available' in j)) {
        state.backend = 'ok';
        try {
          normalizeStatus(j);
        } catch (e) {
          state.backend = 'unavailable';
        }
        updateConnectionUI(); updateBanner();
        return;
      }
      if (res.status === 404 || res.status === 405 || (res.ok && !j)) {
        state.backend = 'static';
      } else {
        state.backend = 'unavailable';
      }
      updateConnectionUI(); updateBanner();
    }).catch(function () {
      state.backend = 'offline';
      updateConnectionUI(); updateBanner();
    });
  }
  function loadMe() {
    if (state.backend !== 'ok') return Promise.resolve();
    return apiFetch('GET', '/me', null, null, 8000).then(function (res) {
      if (res.ok && res.json && typeof res.json === 'object' && !Array.isArray(res.json) &&
          Object.prototype.hasOwnProperty.call(res.json, 'username')) {
        var prev = state.username;
        var raw = res.json.username;
        state.username = (typeof raw === 'string' && raw.trim()) ? raw.trim() : null;
        renderAuth();
        if (prev !== state.username && (state.selected || state.create)) renderPanel();
      }
    });
  }
  function retryConnection() {
    checkStatus().then(function () {
      if (state.years.indexOf(Number(state.year)) === -1) {
        state.year = state.years.indexOf(2025) !== -1 ? 2025 : state.years[state.years.length - 1];
      }
      if (state.levels.indexOf(state.level) === -1) state.level = 'adm0';
      if (!levelAvailable(state.year, state.level)) state.level = pickLevelForYear(state.year, state.level);
      renderToolbar();
      loadMe().then(function () {
        renderAuth();
        var p = loadContext({ force: true, fit: !state.selected });
        loadRecent(true);
        if (state.selected && state.selected.unit_id && state.backend === 'ok') {
          loadUnit(state.selected.unit_id, { force: true, fit: false });
        } else {
          renderPanel();
        }
        p.then(function () {
          if (state.deepLink && (state.deepLink.id || state.deepLink.iso) && !state.selected) resolveDeepLink();
        });
      });
    });
  }

  /* ----------------------------------------------------------------------
     Toolbar
     ---------------------------------------------------------------------- */
  function renderToolbar() {
    // Recover if a translation pass or DOM mutation removed the control wrappers.
    if (!el.levelSeg || !el.levelSeg.isConnected || !el.yearSeg || !el.yearSeg.isConnected) {
      try { repairToolbarStructure(); cacheEls(); } catch (e) { /* ignore */ }
    }
    if (el.levelSeg) {
      var lHtml = [];
      state.levels.forEach(function (l) {
        var available = levelAvailable(state.year, l);
        var tip = T('community.level.' + l);
        lHtml.push('<button type="button" class="seg-btn" data-level-btn="' + escAttr(l) +
          '" aria-pressed="' + (l === state.level ? 'true' : 'false') + '" title="' + escAttr(tip) +
          '" aria-label="' + escAttr(tip) + '"' + (available ? '' : ' disabled') + '>' +
          esc(LEVEL_TAGS[l] || l) + '</button>');
      });
      el.levelSeg.innerHTML = lHtml.join('');
      var lgroup = el.levelSeg.closest ? el.levelSeg.closest('.cm-ctrl-group') : null;
      if (lgroup) lgroup.hidden = false;
    }
    if (el.yearSeg) {
      var yHtml = [];
      state.years.forEach(function (y) {
        yHtml.push('<button type="button" class="seg-btn" data-year-btn="' + escAttr(y) +
          '" aria-pressed="' + (Number(y) === Number(state.year) ? 'true' : 'false') + '">' + esc(y) + '</button>');
      });
      el.yearSeg.innerHTML = yHtml.join('');
      var ygroup = el.yearSeg.closest ? el.yearSeg.closest('.cm-ctrl-group') : null;
      if (ygroup) ygroup.hidden = false;
    }
    var lbl = document.getElementById('cm-level-label');
    if (lbl) lbl.textContent = T('community.level.label');
    var ylbl = document.getElementById('cm-year-label');
    if (ylbl) ylbl.textContent = T('community.year.label');
    updateFeedbackLink();
    updateNewButton();
  }
  function resetTransientForScopeChange() {
    state.selected = null;
    state.create = null;
    state.mode = 'browse';
    state.draw = { points: [], hover: null, error: '', snapshot: null };
    state.reviewOpen = false;
    state.pendingSummary = null;
    state.conflict = null;
    state.actionError = '';
    state.importText = '';
    state.importStatus = null;
    state.vertexInfo = null;
    state.ui.geometryOpen = false;
    state.history = { loading: false, items: [], error: null, unitId: '' };
    state.recent = { loading: false, items: [], error: null, key: '' };
    state.resetPanelScroll = true;
    clearRawSelection();
  }
  function setLevel(level) {
    level = normalizeLevel(level);
    if (level === state.level) return;
    if (state.levels.indexOf(level) === -1) return;
    if (!levelAvailable(state.year, level)) return;
    if (!guardSwitch()) return;
    state.scopeError = '';
    state.actionError = '';
    state.level = level;
    resetTransientForScopeChange();
    hideSearchResults();
    updateURL();
    renderToolbar();
    renderPanel();
    renderOverlay();
    loadContext({ fit: true });
    loadRecent(true);
  }
  function setYear(year) {
    year = Number(year);
    if (state.years.indexOf(year) === -1) return;
    if (year === Number(state.year)) return;
    if (!guardSwitch()) return;
    state.scopeError = '';
    state.actionError = '';
    state.year = year;
    if (!levelAvailable(year, state.level)) state.level = pickLevelForYear(year, state.level);
    resetTransientForScopeChange();
    hideSearchResults();
    updateURL();
    renderToolbar();
    renderPanel();
    renderOverlay();
    loadContext({ fit: true });
    loadRecent(true);
  }

  /* ----------------------------------------------------------------------
     Search
     ---------------------------------------------------------------------- */
  function hideSearchResults() {
    state.search.open = false;
    if (el.searchResults) {
      el.searchResults.hidden = true;
      el.searchResults.innerHTML = '';
    }
  }
  function clearSearch() {
    state.search.q = '';
    state.search.items = [];
    state.search.loading = false;
    state.search.error = null;
    state.search.active = -1;
    state.search.open = false;
    if (el.searchInput) el.searchInput.value = '';
    hideSearchResults();
  }
  function renderSearchResults() {
    if (!el.searchResults) return;
    if (!state.search.open || !state.search.q) {
      el.searchResults.hidden = true;
      el.searchResults.innerHTML = '';
      return;
    }
    if (state.search.loading) {
      el.searchResults.hidden = false;
      el.searchResults.innerHTML = '<div class="cm-search-loading">…</div>';
      return;
    }
    if (state.search.error) {
      el.searchResults.hidden = false;
      el.searchResults.innerHTML = '<div class="cm-search-empty">' + esc(state.search.error) + '</div>';
      return;
    }
    var items = state.search.items || [];
    if (!items.length) {
      el.searchResults.hidden = false;
      el.searchResults.innerHTML = '<div class="cm-search-empty">' +
        esc(T('community.search.empty', { level: LEVEL_TAGS[state.level] || state.level, year: state.year })) + '</div>';
      return;
    }
    var html = [];
    items.forEach(function (it, i) {
      var name = it.name || it.iso3 || it.unit_id || '—';
      var meta = [];
      if (it.iso3) meta.push('<span class="cm-search-tag">' + esc(it.iso3) + '</span>');
      if (it.unit_id) meta.push('<span class="cm-search-tag">' + esc(it.unit_id) + '</span>');
      if (it.version !== undefined && it.version !== null) meta.push('<span class="cm-search-tag">v' + esc(it.version) + '</span>');
      html.push('<button type="button" class="cm-search-item' + (i === state.search.active ? ' is-active' : '') +
        '" role="option" data-idx="' + i + '" aria-selected="' + (i === state.search.active ? 'true' : 'false') + '">' +
        '<span class="cm-search-name">' + esc(name) + '</span>' +
        '<span class="cm-search-meta">' + meta.join('') + '</span></button>');
    });
    el.searchResults.innerHTML = html.join('');
    el.searchResults.hidden = false;
    var active = el.searchResults.querySelector('.is-active');
    if (active && active.scrollIntoView) {
      try { active.scrollIntoView({ block: 'nearest' }); } catch (e) { /* ignore */ }
    }
  }
  function runSearch(q) {
    var reqId = ++state.search.reqId;
    state.search.loading = true;
    state.search.error = null;
    state.search.open = true;
    renderSearchResults();
    if (state.backend === 'ok') {
      apiFetch('GET', '/units', { year: state.year, level: levelToApi(state.level), q: q }, null, 12000).then(function (res) {
        if (reqId !== state.search.reqId) return;
        if (res.ok && res.json && Array.isArray(res.json.items)) {
          state.search.items = res.json.items;
          state.search.active = res.json.items.length ? 0 : -1;
        } else {
          state.search.items = [];
          state.search.error = res.network ? T('community.error.network') : T('community.search.error');
        }
        state.search.loading = false;
        state.search.open = true;
        renderSearchResults();
      });
      return;
    }
    var ql = String(q || '').toLowerCase();
    var out = [];
    (state.viewItems || []).forEach(function (it) {
      if (!it) return;
      var hay = (it.name + ' ' + it.unit_id + ' ' + it.iso3).toLowerCase();
      if (hay.indexOf(ql) !== -1) {
        out.push({ unit_id: it.unit_id, name: it.name, iso3: it.iso3, version: it.props && it.props.version, _item: it });
      }
    });
    state.search.items = out.slice(0, 30);
    state.search.active = state.search.items.length ? 0 : -1;
    state.search.loading = false;
    state.search.open = true;
    renderSearchResults();
  }
  function onSearchInput() {
    var q = el.searchInput ? String(el.searchInput.value || '').trim() : '';
    state.search.q = q;
    if (state.search.timer) clearTimeout(state.search.timer);
    if (!q) {
      state.search.reqId++;
      clearSearch();
      return;
    }
    state.search.open = true;
    state.search.loading = true;
    state.search.error = null;
    state.search.active = -1;
    renderSearchResults();
    state.search.timer = setTimeout(function () { runSearch(q); }, 180);
  }
  function onSearchKeyDown(e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!state.search.open || !(state.search.items || []).length) return;
      e.preventDefault();
      var n = state.search.items.length;
      var cur = state.search.active;
      cur = (e.key === 'ArrowDown') ? (cur + 1) % n : (cur - 1 + n) % n;
      state.search.active = cur;
      renderSearchResults();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      var items = state.search.items || [];
      if (!state.search.q) return;
      if (state.search.loading || !items.length) { runSearch(state.search.q); return; }
      var idx = state.search.active >= 0 ? state.search.active : 0;
      if (items[idx]) selectSearchItem(items[idx]);
    } else if (e.key === 'Escape') {
      hideSearchResults();
    }
  }
  function selectSearchItem(item) {
    if (!item) return;
    var localItem = item._item || null;
    var unitId = item.unit_id || '';
    clearSearch();
    if (state.backend === 'ok' && unitId) {
      loadUnit(unitId, { fit: true });
      return;
    }
    if (!guardSwitch()) return;
    if (localItem) { selectContextItem(localItem, true); return; }
    var found = null;
    for (var i = 0; i < state.viewItems.length; i++) {
      var it = state.viewItems[i];
      if (!it) continue;
      if ((unitId && it.unit_id === unitId) ||
          (item.iso3 && it.iso3 === String(item.iso3).toUpperCase() && (!item.name || it.name === item.name))) {
        found = it; break;
      }
    }
    if (found) selectContextItem(found, true);
  }

  /* ----------------------------------------------------------------------
     Recent edits and unit history
     ---------------------------------------------------------------------- */
  function loadRecent(force) {
    var key = cacheKey();
    if (!force && state.recent.key === key && state.recent.loading) return;
    var reqId = ++state.recentReqId;
    state.recent = { loading: true, items: [], error: null, key: key };
    updateRecentSection();
    openRevisionAnchor('#changes', 'cm-recent-details');
    if (window.location.hash === '#changes' && state.contextPromise) {
      state.contextPromise.then(function () {
        setTimeout(function () { openRevisionAnchor('#changes', 'cm-recent-details'); }, 0);
      });
    }
    if (state.backend !== 'ok') {
      state.recent = { loading: false, items: [], error: state.backend === 'loading' ? null : T('community.recent.error'), key: key };
      updateRecentSection();
      return;
    }
    apiFetch('GET', '/recent', { year: state.year, level: levelToApi(state.level), limit: 20 }, null, 12000).then(function (res) {
      if (reqId !== state.recentReqId) return;
      if (key !== cacheKey()) return;
      if (res.ok && res.json && Array.isArray(res.json.items)) {
        state.recent = { loading: false, items: res.json.items, error: null, key: key };
      } else {
        state.recent = { loading: false, items: [], error: T('community.recent.error'), key: key };
      }
      updateRecentSection();
      openRevisionAnchor('#changes', 'cm-recent-details');
    });
  }
  function loadHistory(unitId) {
    var id = unitId || (state.selected && state.selected.unit_id);
    if (!id) return;
    var reqId = ++state.historyReqId;
    state.history = { loading: true, items: [], error: null, unitId: id };
    updateHistorySection();
    openRevisionAnchor('#history', 'cm-history-details');
    if (state.backend !== 'ok') {
      state.history = { loading: false, items: [], error: T('community.history.error'), unitId: id };
      updateHistorySection();
      return;
    }
    var baseYear = state.year, baseLevel = state.level;
    var baseKey = String(baseYear) + '/' + normalizeLevel(baseLevel) + '/' + id;
    if (state.selected && Number(state.selected.version) !== 0 && state.selected.hasBaseline !== false) {
      var ev = revisionBaselineEvidence;
      var needEvidence = !ev || ev.key !== baseKey || ev.status === 'error';
      // Reuse an in-flight request for the same view key; let the newest
      // response settle by generation, independent of historyReqId retries.
      if (needEvidence && baselineEvidenceInflightKey !== baseKey) {
        var evToken = ++baselineEvidenceToken;
        baselineEvidenceInflightKey = baseKey;
        revisionBaselineEvidence = { key: baseKey, status: 'pending', props: null };
        apiFetch('GET', '/unit', { year: baseYear, level: levelToApi(baseLevel), id: id, version: 0 }, null, 18000).then(function (res) {
          if (evToken !== baselineEvidenceToken) return;
          baselineEvidenceInflightKey = '';
          var ok = res.ok && res.json && res.json.feature && res.json.feature.properties;
          revisionBaselineEvidence = { key: baseKey, status: ok ? 'ok' : 'error', props: ok ? res.json.feature.properties : null };
          updateHistorySection();
          openRevisionAnchor('#history', 'cm-history-details');
        }, function () {
          if (evToken !== baselineEvidenceToken) return;
          baselineEvidenceInflightKey = '';
          revisionBaselineEvidence = { key: baseKey, status: 'error', props: null };
          updateHistorySection();
        });
      }
    }
    apiFetch('GET', '/history', { year: state.year, level: levelToApi(state.level), id: id }, null, 12000).then(function (res) {
      if (reqId !== state.historyReqId) return;
      if (!state.selected || state.selected.unit_id !== id) return;
      if (res.ok && res.json && Array.isArray(res.json.items)) {
        state.history = { loading: false, items: res.json.items, error: null, unitId: id };
      } else {
        state.history = { loading: false, items: [], error: T('community.history.error'), unitId: id };
      }
      updateHistorySection();
      openRevisionAnchor('#history', 'cm-history-details');
    });
  }
  function retryHistory() {
    if (state.selected && state.selected.unit_id) loadHistory(state.selected.unit_id);
  }
  function openRecentItem(unitId, version) {
    if (!unitId) return;
    if (state.backend === 'ok') {
      if (!guardSwitch()) return;
      var v = (version !== undefined && version !== null && version !== '') ? Number(version) : null;
      if (v !== null && Number.isSafeInteger(v) && v >= 0) revisionRequested = { id: unitId, year: state.year, level: state.level, version: v };
      loadUnit(unitId, { version: (v !== null && Number.isSafeInteger(v) && v >= 0) ? v : undefined, fit: true });
      return;
    }
    if (!guardSwitch()) return;
    var found = null;
    for (var i = 0; i < state.viewItems.length; i++) {
      if (state.viewItems[i] && state.viewItems[i].unit_id === unitId) { found = state.viewItems[i]; break; }
    }
    if (!found) {
      for (var j = 0; j < state.viewItems.length; j++) {
        if (state.viewItems[j] && state.viewItems[j].uc_id === unitId) { found = state.viewItems[j]; break; }
      }
    }
    if (found) selectContextItem(found, true);
  }
  function viewVersion(version) {
    var s = state.selected;
    if (!s || !s.unit_id) return;
    var v = Number(version);
    if (!Number.isSafeInteger(v) || v < 0 || !guardSwitch()) return;
    revisionRequested = { id: s.unit_id, year: state.year, level: state.level, version: v };
    loadUnit(s.unit_id, { version: v, fit: false });
  }
  function backToCurrent() {
    if (!state.selected || !state.selected.unit_id || !guardSwitch()) return;
    revisionRequested = null;
    loadUnit(state.selected.unit_id, { fit: false });
  }
  function retryContext() {
    if (state.backend !== 'ok') { retryConnection(); return; }
    loadContext({ force: true, fit: !state.selected });
    loadRecent(true);
  }
  function fitCurrentView() {
    if (state.create && state.create.geometry) { fitGeometry(state.create.geometry); return; }
    if (state.selected) {
      var g = state.selected.draftGeometry || state.selected.baseGeometry;
      if (g) { fitGeometry(g); return; }
    }
    if (state.viewItems && state.viewItems.length) { fitItems(state.viewItems); return; }
    fitBBox([0, 0, 1, 1], 22);
  }

  /* ----------------------------------------------------------------------
     Drawing, vertex editing, GeoJSON import
     ---------------------------------------------------------------------- */
  function startNewPolygon() {
    if (state.backend !== 'ok') { toast(bannerTextForBackend()); return; }
    if (!state.available) { toast(T('community.banner.unavailable')); return; }
    if (state.frozen) { toast(T('community.unit.frozen')); return; }
    if (!state.username) {
      state.pendingCreate = true;
      openAuth('login', T('community.auth.loginRequired'));
      return;
    }
    if (!guardSwitch()) return;
    clearSelectionState();
    state.create = { name: '', iso3: '', sourceUrl: '', comment: '', geometry: null, geometryKind: null, d: '', bbox: null };
    state.mode = 'draw';
    state.draw = { points: [], hover: null, error: '', snapshot: null };
    state.reviewOpen = false;
    state.pendingSummary = null;
    state.actionError = '';
    state.importText = '';
    state.importStatus = null;
    state.conflict = null;
    ensurePanelOpen();
    state.resetPanelScroll = true;
    renderPanel();
    updateURL();
    renderOverlay();
    hideHover();
    updateMapStatusForContext(state.viewItems, state.locatorMode);
  }
  function cancelCreate() {
    state.create = null;
    state.selected = null;
    state.mode = 'browse';
    state.draw = { points: [], hover: null, error: '', snapshot: null };
    state.reviewOpen = false;
    state.pendingSummary = null;
    state.actionError = '';
    state.importText = '';
    state.importStatus = null;
    state.conflict = null;
    state.resetPanelScroll = true;
    clearRawSelection();
    renderPanel();
    updateURL();
    renderOverlay();
    hideHover();
    updateMapStatusForContext(state.viewItems, state.locatorMode);
  }
  function startDrawForCreate() {
    if (!state.create || !createAllowed()) return;
    state.draw.snapshot = {
      isCreate: true, geometry: state.create.geometry, geometryKind: state.create.geometryKind,
      draftD: state.create.d, draftBBox: state.create.bbox
    };
    state.create.geometry = null;
    state.create.geometryKind = null;
    state.create.d = '';
    state.create.bbox = null;
    state.mode = 'draw';
    state.draw.points = [];
    state.draw.hover = null;
    state.draw.error = '';
    state.reviewOpen = false;
    state.pendingSummary = null;
    state.actionError = '';
    state.importStatus = null;
    renderPanel();
    renderOverlay();
    hideHover();
  }
  function startRedraw() {
    if (state.create) { startDrawForCreate(); return; }
    var s = state.selected;
    if (!s || !canEditSelected()) return;
    state.draw.snapshot = {
      isCreate: false, draftGeometry: s.draftGeometry, geometryChange: s.geometryChange,
      vertexDirty: s.vertexDirty, draftD: s.draftD, draftBBox: s.draftBBox
    };
    s.draftGeometry = null;
    s.draftD = '';
    s.draftBBox = null;
    s.geometryChange = 'none';
    s.vertexDirty = false;
    state.mode = 'draw';
    state.draw.points = [];
    state.draw.hover = null;
    state.draw.error = '';
    state.reviewOpen = false;
    state.pendingSummary = null;
    state.actionError = '';
    state.importStatus = null;
    renderPanel();
    renderOverlay();
    hideHover();
  }
  function cancelDraw() {
    var snap = state.draw.snapshot;
    if (state.create) {
      if (snap && snap.isCreate) {
        state.create.geometry = snap.geometry || null;
        state.create.geometryKind = snap.geometryKind || null;
        state.create.d = snap.draftD || '';
        state.create.bbox = snap.geometry ? geometryBBox(snap.geometry) : null;
        state.mode = 'browse';
        state.draw = { points: [], hover: null, error: '', snapshot: null };
        state.reviewOpen = false;
        state.actionError = '';
        renderPanel();
        renderOverlay();
        hideHover();
        return;
      }
      cancelCreate();
      return;
    }
    if (state.selected) {
      if (snap) {
        state.selected.draftGeometry = snap.draftGeometry || null;
        state.selected.geometryChange = snap.geometryChange || 'none';
        state.selected.vertexDirty = !!snap.vertexDirty;
        state.selected.draftD = snap.draftD || '';
        state.selected.draftBBox = snap.draftBBox || null;
        if (state.selected.draftGeometry) refreshDraftCache();
      }
      state.mode = 'browse';
      state.draw = { points: [], hover: null, error: '', snapshot: null };
      state.reviewOpen = false;
      state.actionError = '';
      renderPanel();
      renderOverlay();
      hideHover();
      updateMapStatusForContext(state.viewItems, state.locatorMode);
    }
  }
  function undoDraw() {
    if (state.mode !== 'draw') return;
    if (state.draw.points.length) state.draw.points.pop();
    state.draw.error = '';
    updateDrawUI();
    renderDrawOverlay();
  }
  function distinctPointCount(pts) {
    var seen = {}, n = 0;
    for (var i = 0; i < pts.length; i++) {
      var k = pts[i][0].toFixed(6) + ',' + pts[i][1].toFixed(6);
      if (!seen[k]) { seen[k] = 1; n++; }
    }
    return n;
  }
  function finishDraw() {
    var pts = state.draw.points || [];
    if (pts.length < 3 || distinctPointCount(pts) < 3) {
      state.draw.error = T('community.geom.errDraw');
      updateDrawUI();
      return;
    }
    var ring = [];
    for (var i = 0; i < pts.length; i++) ring.push([pts[i][0], pts[i][1]]);
    ring.push([pts[0][0], pts[0][1]]);
    var geom = { type: 'Polygon', coordinates: [ring] };
    var v = validateGeometry(geom);
    if (!v.ok) {
      state.draw.error = v.message;
      updateDrawUI();
      return;
    }
    if (state.create) {
      state.create.geometry = geom;
      state.create.geometryKind = 'draw';
      state.create.d = geometryPath(geom);
      state.create.bbox = geometryBBox(geom);
    } else if (state.selected) {
      state.selected.draftGeometry = geom;
      state.selected.geometryChange = 'redraw';
      state.selected.vertexDirty = false;
      refreshDraftCache();
    }
    state.mode = 'browse';
    state.draw = { points: [], hover: null, error: '', snapshot: null };
    state.reviewOpen = false;
    state.pendingSummary = null;
    state.actionError = '';
    state.importStatus = null;
    renderPanel();
    renderOverlay();
    hideHover();
  }
  function clearCreateGeometry() {
    if (!state.create) return;
    var snap = state.draw.snapshot;
    if (snap && snap.isCreate) {
      // restore previous geometry on cancel if any drawing was in progress
    }
    state.create.geometry = null;
    state.create.geometryKind = null;
    state.create.d = '';
    state.create.bbox = null;
    state.mode = 'browse';
    state.draw = { points: [], hover: null, error: '', snapshot: null };
    state.reviewOpen = false;
    state.pendingSummary = null;
    state.actionError = '';
    state.importStatus = null;
    renderPanel();
    renderOverlay();
  }
  function editVertices() {
    var s = state.selected;
    if (!s || !canEditSelected() || state.mode === 'draw') return;
    if (!s.draftGeometry) {
      if ((s.geometry_quality === 'preview' || s.geometrySimplified) && s.geometryChange === 'none') {
        state.actionError = T('community.error.previewBlocked');
        renderPanel();
        return;
      }
      var clone = cloneGeometry(s.baseGeometry);
      if (!clone) return;
      s.draftGeometry = clone;
      s.geometryChange = 'none';
      s.vertexDirty = false;
      refreshDraftCache();
    }
    state.mode = 'vertex';
    state.reviewOpen = false;
    state.pendingSummary = null;
    state.actionError = '';
    state.importStatus = null;
    renderPanel();
    renderOverlay();
    hideHover();
  }
  function stopVertexEdit() {
    if (state.mode !== 'vertex') return;
    var s = state.selected;
    state.mode = 'browse';
    state.reviewOpen = false;
    state.pendingSummary = null;
    if (s) {
      if (!s.vertexDirty && (s.geometryChange === 'none' || s.geometryChange === 'vertex')) {
        s.draftGeometry = null;
        s.draftD = '';
        s.draftBBox = null;
        s.geometryChange = 'none';
        s.vertexDirty = false;
      }
    }
    renderPanel();
    renderOverlay();
    hideHover();
  }
  function resetGeometry() {
    var s = state.selected;
    if (!s || !canEditSelected()) return;
    s.draftGeometry = null;
    s.draftD = '';
    s.draftBBox = null;
    s.geometryChange = 'none';
    s.vertexDirty = false;
    state.mode = 'browse';
    state.draw = { points: [], hover: null, error: '', snapshot: null };
    state.reviewOpen = false;
    state.pendingSummary = null;
    state.actionError = '';
    state.importStatus = null;
    renderPanel();
    renderOverlay();
    hideHover();
  }
  function applyImport() {
    var ta = document.querySelector('#cm-import-details textarea[data-field="import"]');
    if (ta) state.importText = ta.value;
    var res = parseGeoJsonInput(state.importText);
    if (!res.ok) {
      state.importStatus = { ok: false, message: res.message };
      renderPanel();
      return;
    }
    if (res.meta && res.meta.simplified) {
      // Refuse to turn a simplified/clipped browse layer into an edit:
      // import an authoritative unsimplified boundary instead.
      state.importStatus = { ok: false, message: T('community.error.previewBlocked') };
      renderPanel();
      return;
    }
    if (state.create) {
      if (!createAllowed()) return;
      state.create.geometry = res.geometry;
      state.create.geometryKind = 'import';
      state.create.d = geometryPath(res.geometry);
      state.create.bbox = geometryBBox(res.geometry);
    } else if (state.selected) {
      if (!canEditSelected()) return;
      var s = state.selected;
      s.draftGeometry = res.geometry;
      s.geometryChange = 'import';
      s.vertexDirty = false;
      refreshDraftCache();
    } else {
      return;
    }
    state.mode = 'browse';
    state.draw = { points: [], hover: null, error: '', snapshot: null };
    state.reviewOpen = false;
    state.pendingSummary = null;
    state.actionError = '';
    state.importStatus = { ok: true, message: res.message };
    ensurePanelOpen();
    renderPanel();
    renderOverlay();
    hideHover();
    fitGeometry(res.geometry);
    updateMapStatusForContext(state.viewItems, state.locatorMode);
  }
  function readImportFile(input) {
    var file = input && input.files && input.files[0];
    if (!file) return;
    if (file.size > 12 * 1024 * 1024) {
      state.importStatus = { ok: false, message: T('community.error.tooLarge', { size: (file.size / 1048576).toFixed(1) }) };
      renderPanel();
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      state.importText = String(reader.result || '');
      state.importStatus = null;
      renderPanel();
    };
    reader.onerror = function () {
      state.importStatus = { ok: false, message: T('community.error.generic') };
      renderPanel();
    };
    reader.readAsText(file);
  }

  /* ----------------------------------------------------------------------
     Change validation, preview, save, conflict resolution
     ---------------------------------------------------------------------- */
  function changeFail(key, params, action) {
    return { ok: false, key: key || '', params: params || {}, action: action || '', message: key ? T(key, params || {}) : '' };
  }
  function validateChange() {
    if (state.backend !== 'ok') return { ok: false, message: bannerTextForBackend() };
    if (!state.available) return { ok: false, message: T('community.banner.unavailable') };
    if (state.frozen) return { ok: false, message: T('community.unit.frozen') };
    if (!state.username) return changeFail('community.error.authRequired', {}, 'auth');

    var isCreate = !!state.create;
    var s = state.selected;
    if (!isCreate && !s) return { ok: false, message: T('community.error.generic') };
    if (isCreate) {
      if (!createAllowed()) return { ok: false, message: T('community.error.authRequired'), action: 'auth' };
    } else if (!selectedBaseEditable(s)) {
      var reason = selectedEditableReason(s);
      if (reason === 'old') return { ok: false, message: T('community.version.viewingOld', { version: s.version }) };
      if (reason === 'frozen') return { ok: false, message: T('community.unit.frozen') };
      return { ok: false, message: T('community.error.readonly') };
    }

    var t = isCreate ? state.create : state.selected;
    var name = String((isCreate ? t.name : t.attrName) || '').trim();
    var isoRaw = String((isCreate ? t.iso3 : t.attrIso3) || '').trim().toUpperCase();
    var sourceUrl = String(t.sourceUrl || '').trim();
    var comment = String(t.comment || '').trim();
    if (!name) return changeFail('community.attr.nameRequired');
    if (!/^[A-Z]{3}$/.test(isoRaw)) return changeFail('community.attr.iso3Invalid');
    if (!sourceUrl && !comment) return changeFail('community.evidence.required');
    if (!sourceUrl) return changeFail('community.evidence.required');
    if (!isHttpUrl(sourceUrl)) return changeFail('community.evidence.sourceInvalid');
    if (!comment) return changeFail('community.evidence.commentRequired');

    var geomToSend = null;
    var kindKey = '';
    var nameBefore = '', isoBefore = '', nameChanged = false, isoChanged = false;
    var baseVersion = 0, unitId = '', unitName = '';
    var previewKept = false;

    if (isCreate) {
      if (state.mode === 'draw') return { ok: false, message: T('community.geom.errDraw') };
      if (!t.geometry) return { ok: false, message: T('community.geom.errDraw') };
      var vg = validateGeometry(t.geometry);
      if (!vg.ok) return { ok: false, key: vg.key, params: vg.params, message: vg.message };
      geomToSend = t.geometry;
      kindKey = t.geometryKind === 'import' ? 'community.geom.kind.import' : 'community.geom.kind.draw';
      unitName = name;
    } else {
      nameBefore = String(s.baseName || '');
      isoBefore = String(s.baseIso3 || '').trim().toUpperCase();
      nameChanged = name !== nameBefore.trim();
      isoChanged = isoRaw !== isoBefore;
      geomToSend = changedGeometry(s);
      if (!nameChanged && !isoChanged && !geomToSend) return changeFail('community.save.nothing');
      if (geomToSend) {
        if ((s.baseQuality === 'preview' || s.geometry_quality === 'preview' || s.geometrySimplified) &&
            s.geometryChange === 'vertex') return changeFail('community.error.previewBlocked');
        var vg2 = validateGeometry(geomToSend);
        if (!vg2.ok) return { ok: false, key: vg2.key, params: vg2.params, message: vg2.message };
        if (s.geometryChange === 'import') kindKey = 'community.geom.kind.import';
        else if (s.geometryChange === 'redraw') kindKey = 'community.geom.kind.redraw';
        else if (s.geometryChange === 'draw') kindKey = 'community.geom.kind.draw';
        else kindKey = 'community.geom.kind.vertex';
      }
      previewKept = ((s.baseQuality === 'preview' || s.geometrySimplified) && !geomToSend);
      baseVersion = Number(s.version);
      if (!isFinite(baseVersion)) baseVersion = 0;
      unitId = s.unit_id;
      unitName = s.name || s.baseName || s.unit_id;
    }

    var payload = {
      year: Number(state.year),
      level: levelToApi(state.level),
      unit_id: isCreate ? null : unitId,
      expected_version: isCreate ? 0 : baseVersion,
      name: name,
      iso3: isoRaw,
      source_url: sourceUrl,
      comment: comment
    };
    if (geomToSend) payload.geometry = geomToSend;

    try {
      if (geomToSend) {
        var gBytes = byteLength(JSON.stringify(geomToSend));
        if (gBytes > MAX_GEOM_BYTES) {
          return { ok: false, key: 'community.error.tooLarge', message: T('community.error.tooLarge', { size: (gBytes / 1048576).toFixed(1) }) };
        }
      }
      var reqBytes = byteLength(JSON.stringify(payload));
      if (reqBytes > MAX_REQ_BYTES) {
        return { ok: false, key: 'community.error.tooLarge', message: T('community.error.tooLarge', { size: (reqBytes / 1048576).toFixed(1) }) };
      }
    } catch (e) {
      return { ok: false, message: T('community.error.generic') };
    }

    return {
      ok: true, payload: payload,
      summary: {
        isCreate: isCreate, unitId: unitId, unitName: unitName, baseVersion: baseVersion,
        nameBefore: nameBefore, nameAfter: name, nameChanged: nameChanged,
        isoBefore: isoBefore, isoAfter: isoRaw, isoChanged: isoChanged,
        geometry: geomToSend ? {
          kindKey: kindKey, type: geomToSend.type || 'Polygon', vertices: vertexCountOf(geomToSend)
        } : null,
        previewKept: previewKept, sourceUrl: sourceUrl, comment: comment
      }
    };
  }
  function showChangeError(v) {
    if (!v) return;
    if (v.action === 'auth') {
      state.actionError = v.message || T('community.error.authRequired');
      renderPanel();
      openAuth('login', T('community.auth.loginRequired'));
      return;
    }
    state.actionError = v.message || T('community.error.generic');
    state.reviewOpen = false;
    state.pendingSummary = null;
    renderPanel();
    var errEl = el.panelBody ? el.panelBody.querySelector('.cm-form-error') : null;
    if (errEl && errEl.scrollIntoView) {
      try { errEl.scrollIntoView({ block: 'nearest' }); } catch (e) { /* ignore */ }
    }
  }
  function openReview() {
    if (state.saving) return;
    var v = validateChange();
    if (!v.ok) { showChangeError(v); return; }
    state.actionError = '';
    state.pendingSummary = v.summary;
    state.reviewOpen = true;
    renderPanel();
    var btn = document.querySelector('[data-act="confirm-save"]');
    if (btn) { try { btn.focus(); } catch (e) { /* ignore */ } }
  }
  function closeReview() {
    if (state.saving) return;
    state.reviewOpen = false;
    state.pendingSummary = null;
    state.actionError = '';
    renderPanel();
  }
  function makeIdemKey() {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') return 'gtac-' + window.crypto.randomUUID();
    } catch (e) { /* ignore */ }
    return 'gtac-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  }
  function confirmSave() {
    if (state.saving) return;
    var v = validateChange();
    if (!v.ok) { showChangeError(v); return; }
    var sig = '';
    try { sig = JSON.stringify(v.payload); } catch (e) { sig = ''; }
    if (!state.idem || state.idem.sig !== sig) {
      state.idem = { sig: sig, key: makeIdemKey() };
    }
    state.actionError = '';
    state.pendingSummary = v.summary;
    state.reviewOpen = true;
    state.saving = true;
    renderPanel();
    doSave(v.payload, state.idem.key);
  }
  function doSave(payload, idemKey) {
    var headers = {};
    if (idemKey) headers['Idempotency-Key'] = idemKey;
    apiFetch('POST', '/changes', null, payload, 30000, headers).then(function (res) {
      state.saving = false;
      if (res.ok) {
        state.idem = null;
        handleSaveSuccess(res, payload);
        return;
      }
      if (res.network) {
        state.actionError = T('community.save.error', { msg: T('community.error.network') });
        renderPanel();
        return;
      }
      if (res.status >= 500) {
        var srvMsg = extractServerMessage(res) || T('community.error.generic');
        state.actionError = T('community.save.error', { msg: srvMsg });
        state.reviewOpen = false;
        state.pendingSummary = null;
        renderPanel();
        return;
      }
      state.idem = null;
      if (res.status === 409) {
        handleConflict(res, payload);
        return;
      }
      if (res.status === 401) {
        state.username = null;
        state.reviewOpen = false;
        state.pendingSummary = null;
        state.actionError = T('community.auth.sessionExpired');
        renderAuth();
        renderPanel();
        openAuth('login', T('community.auth.sessionExpired'));
        return;
      }
      var msg = extractServerMessage(res) || T('community.error.generic');
      if (res.status === 400 || res.status === 422) {
        state.actionError = T('community.error.validation', { msg: msg });
      } else {
        state.actionError = T('community.save.error', { msg: msg });
      }
      state.reviewOpen = false;
      state.pendingSummary = null;
      renderPanel();
    });
  }
  function handleSaveSuccess(res, payload) {
    var j = res.json || {};
    var isCreate = payload.unit_id === null;
    var unitId = j.unit_id || payload.unit_id || (state.selected && state.selected.unit_id) || '';
    var version = Number(j.version);
    var versionKnown = isFinite(version) && version >= 0 && Math.floor(version) === version;
    if (!versionKnown) version = state.selected ? Number(state.selected.version) : 0;
    version = isFinite(version) ? version : 0;
    state.reviewOpen = false;
    state.pendingSummary = null;
    state.conflict = null;
    state.actionError = '';
    state.importText = '';
    state.importStatus = null;
    state.saving = false;
    state.mode = 'browse';
    state.draw = { points: [], hover: null, error: '', snapshot: null };
    if (isCreate) {
      state.create = null;
      state.selected = null;
      if (versionKnown) toast(T('community.toast.created', { version: version }));
    } else if (state.selected) {
      var s = state.selected;
      s.draftGeometry = null;
      s.draftD = '';
      s.draftBBox = null;
      s.geometryChange = 'none';
      s.vertexDirty = false;
      s.committedSource = payload.source_url;
      s.committedSourceName = j.source_name || j.src_name || '';
      s.sourceUrl = '';
      s.comment = '';
      s.attrName = payload.name;
      s.attrIso3 = payload.iso3;
      s.baseName = payload.name;
      s.baseIso3 = payload.iso3;
      s.name = payload.name;
      s.iso3 = payload.iso3;
      if (versionKnown) {
        s.version = version;
        s.currentVersion = version;
      }
      s.viewingOld = false;
      s.remoteGeomWarn = false;
      if (payload.geometry) {
        s.baseGeometry = payload.geometry;
        s.baseD = geometryPath(payload.geometry);
        s.baseBBox = geometryBBox(payload.geometry);
        s.geometry_quality = 'community';
        s.baseQuality = 'community';
        s.geometrySource = 'community';
        s.geometrySimplified = false;
        s.geometrySimplificationTolerance = null;
        s.geometryRepaired = false;
      }
      if (versionKnown) toast(T('community.save.success', { version: version }));
    }
    renderPanel();
    renderOverlay();
    updateURL();
    loadContext({ silent: true });
    loadRecent(true);
    if (unitId) {
      loadUnit(unitId, { force: true, fit: isCreate });
    } else {
      renderPanel();
    }
  }
  function handleConflict(res, payload) {
    var code = errorCode(res);
    var curVersion = responseCurrentVersion(res);
    if (code === 'ambiguous_unit_id') {
      state.conflict = {
        kind: 'ambiguous', ours: payload.expected_version, latest: curVersion,
        remoteGeom: false, showDraftJson: false, draftJson: ''
      };
    } else {
      state.conflict = {
        kind: 'version', ours: payload.expected_version, latest: curVersion,
        remoteGeom: false, showDraftJson: false, draftJson: ''
      };
    }
    state.reviewOpen = false;
    state.pendingSummary = null;
    state.actionError = '';
    renderPanel();
    var box = document.getElementById('cm-conflict-box');
    if (box) {
      try { box.focus(); box.scrollIntoView({ block: 'nearest' }); } catch (e) { /* ignore */ }
    }
  }
  function draftJsonForCopy() {
    try {
      var v = validateChange();
      if (v.ok) return JSON.stringify(v.payload, null, 2);
      var isCreate = !!state.create;
      var t = isCreate ? state.create : state.selected;
      if (!t) return '';
      var geom = null;
      if (isCreate) geom = t.geometry || null;
      else geom = changedGeometry(t);
      var payload = {
        year: Number(state.year),
        level: levelToApi(state.level),
        unit_id: isCreate ? null : t.unit_id,
        expected_version: isCreate ? 0 : Number(t.version),
        name: String((isCreate ? t.name : t.attrName) || '').trim(),
        iso3: String((isCreate ? t.iso3 : t.attrIso3) || '').trim().toUpperCase(),
        source_url: String(t.sourceUrl || '').trim(),
        comment: String(t.comment || '').trim()
      };
      if (geom) payload.geometry = geom;
      return JSON.stringify(payload, null, 2);
    } catch (e) { return ''; }
  }
  function copyTextFallback(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.focus(); ta.select();
      var ok = document.execCommand('copy');
      ta.parentNode.removeChild(ta);
      return !!ok;
    } catch (e) { return false; }
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }).catch(function () { return copyTextFallback(text); });
    }
    return Promise.resolve(copyTextFallback(text));
  }
  function conflictCopy() {
    var text = draftJsonForCopy();
    if (!text) return;
    copyText(text).then(function (ok) {
      if (ok) { toast(T('community.conflict.copied')); return; }
      if (state.conflict) {
        state.conflict.showDraftJson = true;
        state.conflict.draftJson = text;
        renderPanel();
        var ta = document.getElementById('cm-draft-json');
        if (ta) { try { ta.focus(); ta.select(); } catch (e) { /* ignore */ } }
      }
      toast(T('community.error.copyFail'));
    });
  }
  function conflictKeep() {
    var s = state.selected;
    if (!s || !state.conflict || state.conflict.kind !== 'version') return;
    var keep = {
      attrName: s.attrName, attrIso3: s.attrIso3, sourceUrl: s.sourceUrl, comment: s.comment,
      draftGeometry: s.draftGeometry, geometryChange: s.geometryChange, vertexDirty: s.vertexDirty
    };
    var oldGeom = s.baseGeometry;
    var oldD = s.baseD;
    apiFetch('GET', '/unit', { year: state.year, level: levelToApi(state.level), id: s.unit_id }, null, 18000).then(function (res) {
      if (!res.ok || !res.json || !res.json.feature) {
        state.actionError = res.network ? T('community.error.network') : T('community.error.unit');
        renderPanel();
        return;
      }
      var j = res.json;
      var feature = j.feature;
      var props = feature.properties || {};
      var gq = j.geometry_quality || props.geometry_quality || 'preview';
      if (gq !== 'preview' && gq !== 'full' && gq !== 'community') gq = 'preview';
      var built = buildPathAndBBox(feature.geometry);
      var remoteChanged = false;
      try { remoteChanged = JSON.stringify(oldGeom || null) !== JSON.stringify(feature.geometry || null); }
      catch (e) { remoteChanged = oldD !== (built ? built.d : ''); }
      var newVersion = Number(j.version);
      if (!isFinite(newVersion) || newVersion < 0 || Math.floor(newVersion) !== newVersion) {
        state.actionError = T('community.error.unit');
        renderPanel();
        return;
      }
      var ckCur = (j.current_version !== undefined && j.current_version !== null && j.current_version !== '') ? Number(j.current_version) : NaN;
      var curVersion = (isFinite(ckCur) && ckCur >= 0 && Math.floor(ckCur) === ckCur) ? ckCur : newVersion;
      var iso3 = String(props.iso3 || '').trim().toUpperCase();
      s.unit_id = String(props.unit_id || j.unit_id || s.unit_id);
      s.iso3 = iso3;
      s.name = props.name || s.name;
      s.version = newVersion;
      s.currentVersion = curVersion;
      s.viewingOld = false;
      s.frozen = j.frozen === true;
      s.serverEditable = j.editable === true && j.frozen !== true;
      if (j.has_baseline === true) s.hasBaseline = true;
      else if (j.has_baseline === false) s.hasBaseline = false;
      s.editableReason = j.editable_reason || '';
      s.restricted = isoRestricted(iso3) || !isPolygonal(feature.geometry);
      s.geometry_quality = gq;
      s.baseQuality = gq;
      var keptSource = j.geometry_source || props.geometry_source ||
        ((gq === 'community' || props.geometry_quality === 'community') ? 'community' : 'baseline');
      if (keptSource !== 'community' && keptSource !== 'baseline') keptSource = 'baseline';
      s.geometrySource = keptSource;
      s.geometrySimplified = (gq === 'preview' || props.geometry_simplified === true ||
        (props.geometry_simplification !== undefined && props.geometry_simplification !== null &&
         props.geometry_simplification !== false && props.geometry_simplification !== ''));
      s.geometrySimplificationTolerance = props.geometry_simplification_tolerance !== undefined ? props.geometry_simplification_tolerance : null;
      s.geometryRepaired = props.geometry_repaired === true;
      s.feature = feature;
      s.props = props;
      s.committedSource = j.source_url || props.source_url || props.boundary_source_url || props.src_url || '';
      s.committedSourceName = j.source_name || j.src_name || '';
      s.baseName = props.name || '';
      s.baseIso3 = props.iso3 || '';
      s.baseGeometry = feature.geometry || null;
      s.baseD = built ? built.d : '';
      s.baseBBox = built ? built.bbox : null;
      s.attrName = keep.attrName;
      s.attrIso3 = keep.attrIso3;
      s.sourceUrl = keep.sourceUrl;
      s.comment = keep.comment;
      s.draftGeometry = keep.draftGeometry;
      s.geometryChange = keep.geometryChange;
      s.vertexDirty = keep.vertexDirty;
      if (s.draftGeometry) refreshDraftCache();
      else { s.draftD = ''; s.draftBBox = null; }
      s.remoteGeomWarn = !!(remoteChanged && s.draftGeometry && (s.geometryChange === 'vertex' || s.vertexDirty));
      state.conflict = null;
      state.reviewOpen = false;
      state.pendingSummary = null;
      state.actionError = '';
      state.mode = 'browse';
      state.draw = { points: [], hover: null, error: '', snapshot: null };
      renderPanel();
      renderOverlay();
      updateURL();
      loadHistory(s.unit_id);
      toast(T('community.conflict.kept'));
    });
  }
  function conflictDiscard() {
    if (state.conflict && state.conflict.kind === 'ambiguous') {
      var uid = state.selected && state.selected.unit_id;
      state.conflict = null;
      state.reviewOpen = false;
      state.pendingSummary = null;
      state.actionError = '';
      if (uid && state.backend === 'ok') {
        loadUnit(uid, { force: true, fit: false });
      } else {
        clearSelectionState();
        renderPanel();
        renderOverlay();
        updateURL();
      }
      toast(T('community.conflict.discarded'));
      return;
    }
    var id = state.selected && state.selected.unit_id;
    state.conflict = null;
    state.reviewOpen = false;
    state.pendingSummary = null;
    state.actionError = '';
    if (!id || state.backend !== 'ok') {
      state.actionError = T('community.error.generic');
      renderPanel();
      return;
    }
    loadUnit(id, { force: true, fit: false });
    loadContext({ silent: true });
    toast(T('community.conflict.discarded'));
  }
  function conflictHistory() {
    if (!state.selected) return;
    state.ui.historyOpen = true;
    var d = document.getElementById('cm-history-details');
    if (d) d.open = true;
    loadHistory(state.selected.unit_id);
    if (d && d.scrollIntoView) {
      try { d.scrollIntoView({ block: 'nearest' }); } catch (e) { /* ignore */ }
    }
  }
  function focusSearch() {
    if (!el.searchInput) return;
    try { el.searchInput.focus(); el.searchInput.select(); } catch (e) { /* ignore */ }
  }

  /* ----------------------------------------------------------------------
     Authentication UI
     ---------------------------------------------------------------------- */
  function editorNextTarget() {
    var path = String((typeof location !== 'undefined' && location.pathname) || '/community');
    if (path.charAt(0) !== '/') path = '/' + path;
    path = path.replace(/^\/+/, '/');
    var search = (typeof location !== 'undefined' && location.search) ? location.search : '';
    var hash = (typeof location !== 'undefined' && location.hash) ? location.hash : '';
    return path + search + hash;
  }
  function githubStartHref() {
    return '/api/community/github/start?next=' + encodeURIComponent(editorNextTarget());
  }
  function renderGithubAuth() {
    if (!el.authGithub) return;
    var show = state.auth.githubEnabled === true && !state.username;
    el.authGithub.hidden = !show;
    if (el.authGithubBtn) {
      el.authGithubBtn.hidden = !show;
      if (show) el.authGithubBtn.setAttribute('href', githubStartHref());
    }
  }
  function checkGithubAuth() {
    if (state.auth.githubChecked || state.auth.githubLoading) return;
    state.auth.githubLoading = true;
    apiFetch('GET', '/github/status', null, null, 4000).then(function (res) {
      state.auth.githubLoading = false;
      state.auth.githubChecked = true;
      state.auth.githubEnabled = !!(res && res.ok && res.json && res.json.enabled === true);
      renderGithubAuth();
    });
  }
  function refreshExternalSession() {
    if (!state.auth.externalPending || state.auth.externalBusy || state.username || state.backend !== 'ok') return;
    state.auth.externalBusy = true;
    var before = state.username;
    loadMe().then(function () {
      state.auth.externalBusy = false;
      if (state.username && state.username !== before) {
        state.auth.externalPending = false;
        if (el.authDialog && el.authDialog.open) closeAuthDialog();
        renderAuth();
        if (state.selected || state.create) renderPanel();
        toast(T('community.auth.signedInAs', { username: state.username }));
      }
    }, function () { state.auth.externalBusy = false; });
  }
  function renderAuth() {
    if (!el.auth) return;
    if (state.username) {
      el.auth.innerHTML = '<span class="cm-user-chip" title="' +
        escAttr(T('community.auth.signedInAs', { username: state.username })) + '">@' + esc(state.username) + '</span>' +
        '<button type="button" class="btn btn-sm" data-act="sign-out">' + esc(T('community.auth.signOut')) + '</button>';
    } else if (state.backend === 'ok' && state.available && !state.frozen) {
      el.auth.innerHTML = '<button type="button" class="btn btn-sm btn-primary" data-act="open-auth">' +
        esc(T('community.auth.signIn')) + '</button>';
    } else {
      el.auth.innerHTML = '';
    }
    renderGithubAuth();
  }
  function renderAuthDialog() {
    if (!el.authDialog) return;
    var isReg = state.auth.mode === 'register';
    if (el.authTitle) el.authTitle.textContent = isReg ? T('community.auth.register') : T('community.auth.signIn');
    if (el.authSubmit) {
      el.authSubmit.textContent = state.auth.busy ? T('community.auth.busy') : (isReg ? T('community.auth.register') : T('community.auth.signIn'));
      el.authSubmit.disabled = !!state.auth.busy;
    }
    if (el.authSwitch) {
      el.authSwitch.textContent = isReg ? T('community.auth.switchToLogin') : T('community.auth.switchToRegister');
      el.authSwitch.disabled = !!state.auth.busy;
    }
    if (el.authClose) el.authClose.setAttribute('aria-label', T('community.auth.close'));
    if (el.authUserLabel) el.authUserLabel.textContent = isReg ? T('community.auth.email') : T('community.auth.identifier');
    if (el.authHint) el.authHint.textContent = isReg ? T('community.auth.hintRegister') : T('community.auth.hint');
    if (el.authUser) {
      el.authUser.setAttribute('type', isReg ? 'email' : 'text');
      el.authUser.setAttribute('name', isReg ? 'email' : 'identifier');
      el.authUser.setAttribute('autocomplete', isReg ? 'email' : 'username');
      el.authUser.setAttribute('inputmode', isReg ? 'email' : 'text');
    }
    if (el.authNicknameWrap) el.authNicknameWrap.hidden = !isReg;
    if (el.authPass) el.authPass.setAttribute('autocomplete', isReg ? 'new-password' : 'current-password');
    if (el.authNotice) {
      if (state.auth.notice) {
        el.authNotice.hidden = false;
        el.authNotice.textContent = state.auth.notice;
      } else {
        el.authNotice.hidden = true;
        el.authNotice.textContent = '';
      }
    }
    if (el.authError) {
      if (state.auth.error) {
        el.authError.hidden = false;
        el.authError.textContent = state.auth.error;
      } else {
        el.authError.hidden = true;
        el.authError.textContent = '';
      }
    }
    renderGithubAuth();
  }
  function openAuth(mode, notice) {
    state.auth.mode = mode === 'register' ? 'register' : 'login';
    state.auth.notice = notice || '';
    state.auth.error = '';
    state.auth.busy = false;
    checkGithubAuth();
    renderAuthDialog();
    if (!el.authDialog) return;
    if (typeof el.authDialog.showModal === 'function') {
      if (!el.authDialog.open) {
        try { el.authDialog.showModal(); } catch (e) { el.authDialog.setAttribute('open', ''); }
      }
    } else {
      el.authDialog.setAttribute('open', '');
    }
    setTimeout(function () {
      if (el.authUser) { try { el.authUser.focus(); } catch (e) { /* ignore */ } }
    }, 30);
  }
  function closeAuthDialog() {
    state.auth.error = '';
    state.auth.notice = '';
    state.auth.busy = false;
    if (!el.authDialog) return;
    if (el.authDialog.open && typeof el.authDialog.close === 'function') {
      try { el.authDialog.close(); } catch (e) { el.authDialog.removeAttribute('open'); }
    } else {
      el.authDialog.removeAttribute('open');
    }
  }
  function switchAuthMode() {
    if (state.auth.busy) return;
    state.auth.mode = state.auth.mode === 'register' ? 'login' : 'register';
    state.auth.error = '';
    state.auth.notice = '';
    renderAuthDialog();
    if (el.authUser) { try { el.authUser.focus(); } catch (e) { /* ignore */ } }
  }
  function submitAuth(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (state.auth.busy) return;
    var u = el.authUser ? el.authUser.value.trim() : '';
    var p = el.authPass ? el.authPass.value : '';
    var nick = el.authNickname ? el.authNickname.value.trim() : '';
    var isReg = state.auth.mode === 'register';
    var acct = window.GTAMAP_ACCOUNT;
    var req;
    state.auth.error = '';
    state.auth.busy = true;
    renderAuthDialog();
    if (acct && typeof acct.login === 'function' && typeof acct.register === 'function') {
      try {
        req = isReg ? acct.register({ email: u, password: p, username: nick }) : acct.login({ identifier: u, password: p });
      } catch (err) {
        req = Promise.resolve({ ok: false, message: T('community.auth.error') });
      }
    } else {
      var body = isReg ? { email: u, password: p } : (u.indexOf('@') !== -1 ? { email: u, password: p } : { username: u, password: p });
      if (isReg && nick) body.username = nick;
      req = apiFetch('POST', isReg ? '/register' : '/login', null, body, 15000).then(function (res) {
        if (res.network) return { ok: false, message: T('community.error.network') };
        if (res.ok && res.json && res.json.username) return { ok: true, username: String(res.json.username) };
        return { ok: false, message: extractServerMessage(res) || T('community.auth.error') };
      });
    }
    req.then(function (result) {
      state.auth.busy = false;
      if (result && result.ok && result.username) {
        state.username = String(result.username);
        state.auth.notice = '';
        state.auth.error = '';
        state.auth.externalPending = false;
        closeAuthDialog();
        renderAuth();
        toast(T('community.auth.signedInAs', { username: state.username }));
        renderPanel();
        if (state.selected && state.selected.editing && canEditSelected()) focusEditor();
        if (state.pendingCreate) {
          state.pendingCreate = false;
          startNewPolygon();
        }
        return;
      }
      state.auth.error = (result && result.message) || T('community.auth.error');
      renderAuthDialog();
    });
  }
  function doLogout() {
    if (!state.username) return;
    var acct = window.GTAMAP_ACCOUNT;
    var req;
    if (acct && typeof acct.logout === 'function') {
      try {
        req = acct.logout();
      } catch (err) {
        req = Promise.resolve({ ok: false, message: T('community.auth.error') });
      }
    } else {
      req = apiFetch('POST', '/logout', null, {}, 10000).then(function (res) {
        if (res.network) return { ok: false, message: T('community.error.network') };
        if (!res.ok) return { ok: false, message: extractServerMessage(res) || T('community.auth.error') };
        return { ok: true };
      });
    }
    req.then(function (result) {
      if (!result || !result.ok) {
        toast((result && result.message) || T('community.auth.error'));
        return;
      }
      state.username = null;
      state.auth.externalPending = false;
      state.reviewOpen = false;
      state.pendingSummary = null;
      renderAuth();
      renderPanel();
      toast(T('community.auth.signedOut'));
    });
  }

  /* ----------------------------------------------------------------------
     Field input + delegated actions
     ---------------------------------------------------------------------- */
  function setFieldValue(field, value) {
    var target = state.create ? state.create : state.selected;
    if (!target) return;
    if (field === 'name') {
      if (state.create) state.create.name = value; else state.selected.attrName = value;
    } else if (field === 'iso3') {
      if (state.create) state.create.iso3 = value; else state.selected.attrIso3 = value;
    } else if (field === 'source') {
      if (state.create) state.create.sourceUrl = value; else state.selected.sourceUrl = value;
    } else if (field === 'comment') {
      if (state.create) state.create.comment = value; else state.selected.comment = value;
    }
    if (field === 'name') {
      var h = el.panelBody ? el.panelBody.querySelector('.cm-unit-name') : null;
      if (h) h.textContent = value || (state.create ? T('community.panel.new') : ((state.selected && (state.selected.unit_id || '—')) || '—'));
      renderLabels();
    }
    if (state.reviewOpen) {
      state.reviewOpen = false;
      state.pendingSummary = null;
      renderPanel();
      restoreFieldFocus(field);
    }
  }
  function restoreFieldFocus(field) {
    var sel = null;
    if (field === 'name') sel = '#cm-attr-name';
    else if (field === 'iso3') sel = '#cm-attr-iso3';
    else if (field === 'source') sel = '#cm-evidence-source';
    else if (field === 'comment') sel = '#cm-evidence-comment';
    if (!sel) return;
    var node = document.querySelector(sel);
    if (node) {
      try { node.focus(); var v = node.value; if (node.setSelectionRange) node.setSelectionRange(v.length, v.length); } catch (e) { /* ignore */ }
    }
  }
  function focusEditor() {
    if (!el.panelBody) return;
    var target = el.panelBody.querySelector('#cm-attr-name:not([disabled])') ||
      el.panelBody.querySelector('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href]');
    if (target) { try { target.focus(); } catch (e) { /* ignore */ } }
  }
  function exitEditing() {
    var s = state.selected;
    if (!s || !s.editing || state.saving) return;
    if (state.conflict || hasUnsaved() || state.importText) {
      toast(T('community.toast.unsaved'));
      return;
    }
    if (state.mode === 'vertex') stopVertexEdit();
    s.editing = false;
    state.reviewOpen = false;
    state.pendingSummary = null;
    renderPanel();
    var button = el.panelBody && el.panelBody.querySelector('[data-act="start-edit"]');
    if (button) { try { button.focus(); } catch (e) { /* ignore */ } }
  }
  function handleAction(act, btn, e) {
    if (!act) return;
    switch (act) {
      case 'new-polygon': startNewPolygon(); break;
      case 'start-edit':
        if (selectedBaseEditable(state.selected)) {
          state.selected.editing = true;
          if (!state.username) openAuth('login', T('community.auth.loginRequired'));
          else { renderPanel(); focusEditor(); }
        }
        break;
      case 'exit-edit': exitEditing(); break;
      case 'open-auth': openAuth('login', ''); break;
      case 'sign-out': doLogout(); break;
      case 'auth-close': closeAuthDialog(); break;
      case 'auth-switch': switchAuthMode(); break;
      case 'edit-vertices': editVertices(); break;
      case 'stop-vertices': stopVertexEdit(); break;
      case 'redraw': startRedraw(); break;
      case 'draw-polygon': startDrawForCreate(); break;
      case 'clear-geometry': clearCreateGeometry(); break;
      case 'reset-geometry': resetGeometry(); break;
      case 'cancel-create': cancelCreate(); break;
      case 'draw-undo': undoDraw(); break;
      case 'draw-finish': finishDraw(); break;
      case 'draw-cancel': cancelDraw(); break;
      case 'apply-import': applyImport(); break;
      case 'review-save': openReview(); break;
      case 'confirm-save': confirmSave(); break;
      case 'cancel-review': closeReview(); break;
      case 'conflict-keep': conflictKeep(); break;
      case 'conflict-discard': conflictDiscard(); break;
      case 'conflict-copy': conflictCopy(); break;
      case 'conflict-history': conflictHistory(); break;
      case 'focus-search': focusSearch(); break;
      case 'back-current': backToCurrent(); break;
      case 'refresh-recent': loadRecent(true); break;
      case 'retry-history': retryHistory(); break;
      case 'retry-context': retryContext(); break;
      case 'retry-connection': retryConnection(); break;
      case 'view-version': viewVersion(btn.getAttribute('data-version')); break;
      case 'recent-open': openRecentItem(btn.getAttribute('data-unit-id'), btn.getAttribute('data-version')); break;
      case 'zoom-in': zoomAt(view.width / 2, view.height / 2, 1.35); break;
      case 'zoom-out': zoomAt(view.width / 2, view.height / 2, 1 / 1.35); break;
      case 'fit-view': fitCurrentView(); break;
      case 'toggle-raw': toggleRawLayer(); break;
      default: break;
    }
  }
  function onDocumentClick(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var actionBtn = t.closest('[data-act]');
    if (actionBtn) {
      e.preventDefault();
      e.stopPropagation();
      handleAction(actionBtn.getAttribute('data-act'), actionBtn, e);
      return;
    }
    var lvlBtn = t.closest('[data-level-btn]');
    if (lvlBtn) {
      e.preventDefault();
      setLevel(lvlBtn.getAttribute('data-level-btn'));
      return;
    }
    var yrBtn = t.closest('[data-year-btn]');
    if (yrBtn) {
      e.preventDefault();
      setYear(Number(yrBtn.getAttribute('data-year-btn')));
      return;
    }
    if (state.search.open && el.searchInput && t !== el.searchInput &&
        !(el.searchResults && el.searchResults.contains(t))) {
      hideSearchResults();
    }
  }
  function onDocumentInput(e) {
    var t = e.target;
    if (!t || !t.getAttribute) return;
    var field = t.getAttribute('data-field');
    if (!field) return;
    if (field === 'import') {
      state.importText = t.value;
      return;
    }
    setFieldValue(field, t.value);
  }
  function onDocumentChange(e) {
    var t = e.target;
    if (t && t.id === 'cm-import-file') readImportFile(t);
  }
  function onDocumentKeyDown(e) {
    if (e.key !== 'Escape') return;
    if (el.authDialog && el.authDialog.open) return;
    var t = e.target;
    var editing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
    if (state.search.open) {
      hideSearchResults();
      return;
    }
    if (state.reviewOpen && !editing) {
      closeReview();
      return;
    }
    if (editing) return;
    if (state.mode === 'draw') { cancelDraw(); return; }
    if (state.mode === 'vertex') { stopVertexEdit(); }
  }

  /* ----------------------------------------------------------------------
     Deep link, static texts, language switch, boot
     ---------------------------------------------------------------------- */
  function openSearchPrefill(q) {
    q = String(q || '').trim();
    if (!q) return;
    if (el.searchInput) el.searchInput.value = q;
    state.search.q = q;
    state.search.open = true;
    state.search.loading = true;
    state.search.error = null;
    state.search.active = -1;
    state.search.items = [];
    renderSearchResults();
    runSearch(q);
    if (el.searchInput) { try { el.searchInput.focus(); } catch (e) { /* ignore */ } }
  }
  function resolveDeepLink() {
    var dl = state.deepLink || {};
    var id = dl.id || '';
    var iso = String(dl.iso || '').trim().toUpperCase();
    var q = String(dl.q || '').trim();
    if (!id && !iso && !q) return;
    if (id) {
      if (state.backend === 'ok') {
        loadUnit(id, { version: dl.version, fit: true });
        return;
      }
      var targetById = null;
      for (var p0 = 0; p0 < state.viewItems.length; p0++) {
        if (state.viewItems[p0] && state.viewItems[p0].unit_id === id) { targetById = state.viewItems[p0]; break; }
      }
      if (targetById) selectContextItem(targetById, true);
      else { state.actionError = T('community.error.unit'); renderPanel(); }
      return;
    }
    if (q) {
      openSearchPrefill(q);
      return;
    }
    // ISO3 deep link without an explicit query: resolve only when unambiguous.
    if (state.backend === 'ok') {
      apiFetch('GET', '/units', { year: state.year, level: levelToApi(state.level), q: iso }, null, 12000).then(function (res) {
        if (res.ok && res.json && Array.isArray(res.json.items)) {
          var items = res.json.items;
          var matches = [];
          for (var i = 0; i < items.length; i++) {
            if (String(items[i].iso3 || '').toUpperCase() === iso) matches.push(items[i]);
          }
          if (matches.length === 1 && matches[0].unit_id) {
            loadUnit(matches[0].unit_id, { fit: true });
          } else if (matches.length > 1) {
            openSearchPrefill(iso);
          } else {
            state.actionError = T('community.error.unit');
            renderPanel();
          }
        } else {
          state.actionError = T('community.error.unit');
          renderPanel();
        }
      });
      return;
    }
    var matchesLocal = [];
    for (var p = 0; p < state.viewItems.length; p++) {
      var it = state.viewItems[p];
      if (it && String(it.iso3 || '').toUpperCase() === iso) matchesLocal.push(it);
    }
    if (matchesLocal.length === 1) selectContextItem(matchesLocal[0], true);
    else if (matchesLocal.length > 1) openSearchPrefill(iso);
    else { state.actionError = T('community.error.unit'); renderPanel(); }
  }
  function applyStatic() {
    var nodes = document.querySelectorAll('[data-community-i18n]');
    for (var i = 0; i < nodes.length; i++) {
      var key = nodes[i].getAttribute('data-community-i18n');
      if (key && Object.prototype.hasOwnProperty.call(COMMUNITY_TEXTS, key)) {
        nodes[i].textContent = T(key);
      }
    }
    var attrs = document.querySelectorAll('[data-community-i18n-attr]');
    for (var j = 0; j < attrs.length; j++) {
      var spec = attrs[j].getAttribute('data-community-i18n-attr') || '';
      var re = /([\w-]+)\s*:\s*([\w.\-]+)/g, m;
      while ((m = re.exec(spec))) {
        if (Object.prototype.hasOwnProperty.call(COMMUNITY_TEXTS, m[2])) {
          attrs[j].setAttribute(m[1], T(m[2]));
        }
      }
    }
    if (el.searchInput) {
      el.searchInput.setAttribute('placeholder', T('community.search.placeholder'));
      el.searchInput.setAttribute('aria-label', T('community.search.label'));
    }
    if (el.zoomIn) {
      el.zoomIn.setAttribute('aria-label', T('community.map.zoomIn'));
      el.zoomIn.setAttribute('title', T('community.map.zoomIn'));
    }
    if (el.zoomOut) {
      el.zoomOut.setAttribute('aria-label', T('community.map.zoomOut'));
      el.zoomOut.setAttribute('title', T('community.map.zoomOut'));
    }
    if (el.fit) {
      el.fit.setAttribute('aria-label', T('community.map.fit'));
      el.fit.setAttribute('title', T('community.map.fit'));
      el.fit.textContent = T('community.map.fit');
    }
    if (el.svg) el.svg.setAttribute('aria-label', T('community.map.aria'));
    if (el.authClose) el.authClose.setAttribute('aria-label', T('community.auth.close'));
    if (el.panelClose) {
      el.panelClose.setAttribute('aria-label', T('community.panel.hide'));
      el.panelClose.setAttribute('title', T('community.panel.hide'));
    }
    updatePanelToggle();
    updateDrawUI();
    updateRawControl();
    updateGeometryPill();
  }
  function scheduleLangChange() {
    if (state.langTimer) clearTimeout(state.langTimer);
    state.langTimer = setTimeout(function () {
      state.langTimer = null;
      onLangChange();
    }, 0);
  }
  function onLangChange() {
    applyStatic();
    if (state.basemap.controller && typeof state.basemap.controller.setLang === 'function') {
      try {
        var l = (window.GTAMAP_I18N && typeof window.GTAMAP_I18N.getLang === 'function') ? window.GTAMAP_I18N.getLang() : 'auto';
        state.basemap.controller.setLang(l === 'zh' || l === 'en' ? l : 'auto');
      } catch (e) { /* ignore */ }
    }
    updateConnectionUI();
    updateBanner();
    updatePanelToggle();
    renderAuth();
    renderToolbar();
    if (el.authDialog && el.authDialog.open) renderAuthDialog();
    renderSearchResults();
    renderPanel();
    updateRecentSection();
    updateHistorySection();
    updateConnectionUI();
    if (state.context.data) updateMapStatusForContext(state.viewItems, state.locatorMode);
    renderOverlay();
    updateDrawUI();
  }
  function bindEvents() {
    document.addEventListener('click', onDocumentClick);
    document.addEventListener('input', onDocumentInput);
    document.addEventListener('change', onDocumentChange);
    document.addEventListener('keydown', onDocumentKeyDown);
    document.addEventListener('gtamap:langchange', scheduleLangChange);
    document.addEventListener('community:langchange', scheduleLangChange);
    window.addEventListener('online', function () { updateConnectionUI(); updateBanner(); if (state.backend === 'offline') retryConnection(); });
    window.addEventListener('offline', function () {
      updateConnectionUI(); updateBanner();
      if (state.basemap.desc) {
        state.basemap.failedId = state.basemap.desc.id || state.basemap.failedId;
        clearBasemapTiles();
        state.basemap.activeId = 'none';
        state.basemap.status = 'offline';
        var bctl = state.basemap.controller;
        if (bctl && typeof bctl.setStatus === 'function') { try { bctl.setStatus('offline', ''); } catch (e) { /* ignore */ } }
        updateGeometryPill();
      }
    });
    window.addEventListener('resize', resizeMap);
    window.addEventListener('pointermove', windowPointerMove, { passive: true });
    window.addEventListener('pointerup', windowPointerUp);
    window.addEventListener('pointercancel', windowPointerCancel);
    if (el.svg) {
      el.svg.addEventListener('pointerdown', svgPointerDown);
      el.svg.addEventListener('pointermove', svgPointerMove, { passive: true });
      el.svg.addEventListener('pointerleave', svgPointerLeave);
      el.svg.addEventListener('wheel', svgWheel, { passive: false });
      el.svg.addEventListener('keydown', svgKeyDown);
      el.svg.addEventListener('dblclick', function (e) {
        if (state.mode === 'draw' || state.mode === 'vertex') return;
        if (e.target && e.target.closest && e.target.closest('[data-handle]')) return;
        var pt = eventPoint(e);
        e.preventDefault();
        zoomAt(pt.x, pt.y, 1.8);
      });
    }
    if (el.panelBody) {
      el.panelBody.addEventListener('toggle', function (e) {
        var t = e.target;
        if (!t || !t.id) return;
        if (t.id === 'cm-geometry-options') state.ui.geometryOpen = t.open;
        else if (t.id === 'cm-import-details') state.ui.importOpen = t.open;
        else if (t.id === 'cm-history-details') state.ui.historyOpen = t.open;
        else if (t.id === 'cm-recent-details') state.ui.recentOpen = t.open;
      }, true);
    }
    if (el.searchInput) {
      el.searchInput.addEventListener('input', onSearchInput);
      el.searchInput.addEventListener('keydown', onSearchKeyDown);
      el.searchInput.addEventListener('focus', function () {
        if (state.search.q && state.search.items && state.search.items.length && state.search.open) renderSearchResults();
      });
    }
    if (el.searchResults) {
      el.searchResults.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('.cm-search-item') : null;
        if (!btn) return;
        var idx = Number(btn.getAttribute('data-idx'));
        var items = state.search.items || [];
        if (isFinite(idx) && items[idx]) selectSearchItem(items[idx]);
      });
    }
    if (el.authForm) el.authForm.addEventListener('submit', submitAuth);
    if (el.authDialog) {
      el.authDialog.addEventListener('click', function (e) {
        if (e.target === el.authDialog) closeAuthDialog();
      });
      el.authDialog.addEventListener('close', function () {
        state.auth.error = '';
        state.auth.notice = '';
        state.auth.busy = false;
      });
    }
    if (el.authGithubBtn) {
      el.authGithubBtn.addEventListener('click', function () {
        state.auth.externalPending = true;
      });
    }
    window.addEventListener('focus', refreshExternalSession);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) refreshExternalSession();
    });
    if (el.panelToggle) el.panelToggle.addEventListener('click', function () { setPanelOpen(!state.panelOpen); });
    if (el.panelClose) el.panelClose.addEventListener('click', function () { setPanelOpen(false); });
    if (typeof ResizeObserver !== 'undefined' && el.mapCanvas) {
      try {
        var ro = new ResizeObserver(function () { resizeMap(); });
        ro.observe(el.mapCanvas);
      } catch (e) { /* ignore */ }
    }
  }
  function repairToolbarStructure() {
    // i18n.js auto-annotation can replace a container whose textContent equals a
    // known site key ("Level" / "Year") before our selectors are filled. Restore
    // the control wrappers using class + data attributes, not HTML markers.
    var groups = document.querySelectorAll('.cm-map-toolbar .cm-ctrl-group');
    if (!groups || !groups.length) return;
    function ensure(group, labelId, segId, labelKey, labelText, i18nKey) {
      if (!group) return;
      if (document.getElementById(labelId) && document.getElementById(segId)) {
        group.removeAttribute('hidden');
        return;
      }
      group.removeAttribute('data-i18n');
      group.removeAttribute('data-i18n-html');
      group.removeAttribute('data-i18n-auto');
      group.innerHTML = '<span class="cm-ctrl-label" id="' + labelId + '" data-community-i18n="' + labelKey +
        '" data-i18n="' + i18nKey + '" data-i18n-en="' + escAttr(labelText) + '">' +
        esc(labelText) + '</span><div class="seg cm-seg" id="' + segId + '" role="group" aria-labelledby="' + labelId + '"></div>';
      group.hidden = false;
    }
    var levelGroup = null, yearGroup = null;
    for (var i = 0; i < groups.length; i++) {
      var attr = groups[i].getAttribute('data-i18n') || '';
      var txt = (groups[i].textContent || '').trim().toLowerCase();
      if (!levelGroup && (groups[i].id === 'cm-level-group' || attr.indexOf('level') !== -1 || txt === 'level' || groups[i].querySelector('#cm-level-seg'))) levelGroup = groups[i];
      else if (!yearGroup && (groups[i].id === 'cm-year-group' || attr.indexOf('year') !== -1 || txt === 'year' || groups[i].querySelector('#cm-year-seg'))) yearGroup = groups[i];
    }
    if (!levelGroup && groups[0]) levelGroup = groups[0];
    if (!yearGroup && groups[1]) yearGroup = groups[1];
    ensure(levelGroup, 'cm-level-label', 'cm-level-seg', 'community.level.label', 'Level', 'community.level.label');
    ensure(yearGroup, 'cm-year-label', 'cm-year-seg', 'community.year.label', 'Year', 'community.year.label');
    // Keep the i18n.js auto-annotator away from the control containers: it must
    // never flatten a wrapper that contains explicit data-i18n children.
    var lspan = levelGroup && levelGroup.querySelector('#cm-level-label');
    if (lspan && !lspan.hasAttribute('data-i18n-en')) lspan.setAttribute('data-i18n-en', 'Level');
    var yspan = yearGroup && yearGroup.querySelector('#cm-year-label');
    if (yspan && !yspan.hasAttribute('data-i18n-en')) yspan.setAttribute('data-i18n-en', 'Year');
  }
  function boot() {
    var dl = {};
    try {
      repairToolbarStructure();
      cacheEls();
      if (el.graticule && el.world && el.graticule.parentNode === el.world) {
        el.world.parentNode.insertBefore(el.graticule, el.world);
      }
      state.panelOpen = window.innerWidth > 980;
      updatePanelToggle();
      bindEvents();
      applyStatic();
      initBasemap();
      updateRawControl();
      renderAuth();
      state.deepLink = parseUrlParams();
      dl = state.deepLink || {};
      var initYear = dl.year !== undefined ? Number(dl.year) : 2025;
      var initLevel = dl.level !== undefined ? normalizeLevel(dl.level) : 'adm0';
      state.year = initYear;
      state.level = initLevel;
      updateMapLink();
      // Render usable default controls while the status check is in flight;
      // the status result re-renders them with the real year/level matrix.
      renderToolbar();
      updateConnectionUI();
      updateBanner();
      resizeMap();
    } catch (e) {
      state.backend = 'offline';
      updateConnectionUI();
      updateBanner();
    }
    state.contextPromise = checkStatus().then(function () {
      var explicitYear = dl.year !== undefined;
      var explicitLevel = dl.level !== undefined;
      var yearKnown = state.years.indexOf(Number(state.year)) !== -1;
      var levelKnown = (state.level === 'adm0' || state.level === 'adm1' || state.level === 'adm2') &&
        state.levels.indexOf(state.level) !== -1;
      var avail = yearKnown && levelKnown && levelAvailable(state.year, state.level);
      if ((explicitYear || explicitLevel) && !avail) {
        state.scopeError = T('community.map.error', {
          level: LEVEL_TAGS[state.level] || String(state.level || '').toUpperCase() || '—',
          year: isFinite(Number(state.year)) ? state.year : ((dl.year !== undefined) ? dl.year : '—')
        });
        state.actionError = state.scopeError;
        state.context.data = null;
        state.viewItems = [];
        state.locatorMode = false;
        if (el.context) el.context.innerHTML = '';
        renderToolbar();
        renderAuth();
        updatePanelToggle();
        renderPanel();
        renderOverlay();
        showMapStatus('error', state.scopeError, false);
        return null;
      }
      state.scopeError = '';
      if (!yearKnown) state.year = state.years.indexOf(2025) !== -1 ? 2025 : state.years[state.years.length - 1];
      if (!levelKnown) state.level = 'adm0';
      if (!levelAvailable(state.year, state.level)) state.level = pickLevelForYear(state.year, state.level);
      renderToolbar();
      renderAuth();
      updatePanelToggle();
      if (state.backend === 'ok') loadMe();
      state.contextPromise = loadContext({ fit: true });
      loadRecent();
      return state.contextPromise.then(function () {
        resizeMap();
        if (state.deepLink && (state.deepLink.id || state.deepLink.q || state.deepLink.iso)) resolveDeepLink();
        else if (!state.selected) renderPanel();
      });
    }).catch(function () {
      if (state.backend === 'loading') state.backend = 'offline';
      updateConnectionUI();
      updateBanner();
      state.actionError = T('community.error.generic');
      if (el.panelBody) renderPanel();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
  /* __PART3_END__ */
})();
