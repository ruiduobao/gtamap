/*!
 * map-claim-line.js — 中国南海主张线（十段线）图层 + 制图标准图例
 * ---------------------------------------------------------------------------
 * 独立的加法式模块：不修改 map.js 的任何内部实现，只依赖 map.js 暴露的
 * window.GTAMAP_MAP 句柄（map.js 内 `window.GTAMAP_MAP = map;`）。
 *
 * 数据：data/web/china_claim_line.geojson（由 scripts/build_claim_line.py 生成）
 *
 * 用法（在 map.html 中 map.js 之后加一行即可）：
 *     <script src="assets/js/map-claim-line.js"></script>
 *
 * 行为：
 *   1. 地图就绪后加入红色虚线图层 gta-claim-line（默认开启）；
 *   2. 在工具栏「图层与筛选」面板中加入开关（原生 seg/card 样式，自注入少量 CSS）；
 *   3. 右侧显示「制图标准」图例，随图层开关联动；
 *   4. 图层始终置于最上层（监听 idle 重新置顶），与 ADM 层切换/回退互不干扰。
 *
 * 声明：十段线是中国官方主张线，非行政边界。本图层仅用于科学研究的制图表达，
 *       不代表对任何争议的政治立场（详见 docs/制图标准与边界政策.md）。
 */
(function () {
  'use strict';

  var DATA_URL = 'data/web/china_claim_line.geojson';
  var SRC_ID = 'gta-claim-line-src';
  var LAYER_ID = 'gta-claim-line';
  var HALO_ID = 'gta-claim-line-halo';
  var STYLE_ID = 'gta-claim-line-style';
  var TOGGLE_ID = 'gta-claim-line-toggle';

  function tr(key, fallback) {
    return typeof window.t === 'function' ? window.t(key) : fallback;
  }
  var LEGEND_ID = 'gta-claim-standard-legend';
  var DEFAULT_ON = true;
  var RED = '#d81e06';

  var state = { map: null, ready: false, on: DEFAULT_ON, added: false, warned: false };

  /* ----------------------------- 样式注入 ----------------------------- */
  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var css = [
      '.gta-claim-toggle{display:flex;align-items:center;gap:.5rem;cursor:pointer;',
      ' font-size:.875rem;line-height:1.3;user-select:none}',
      '.gta-claim-toggle input{width:1rem;height:1rem;accent-color:' + RED + ';cursor:pointer}',
      '.gta-claim-swatch{display:inline-block;width:22px;height:0;border-top:2px dashed ' + RED + ';',
      ' vertical-align:middle}',
      '#' + LEGEND_ID + '{position:absolute;left:12px;bottom:12px;z-index:5;max-width:340px;',
      ' background:rgba(255,255,255,.94);border:1px solid rgba(0,0,0,.12);border-radius:8px;',
      ' padding:.6rem .7rem;font-size:.78rem;line-height:1.45;box-shadow:0 2px 10px rgba(0,0,0,.12)}',
      'html[data-theme="dark"] #' + LEGEND_ID + '{background:rgba(28,32,36,.94);color:#e8eaed;',
      ' border-color:rgba(255,255,255,.16)}',
      '#' + LEGEND_ID + ' .gta-legend-title{font-weight:600;display:flex;align-items:center;gap:.4rem;',
      ' margin-bottom:.35rem}',
      '#' + LEGEND_ID + ' .gta-legend-note{opacity:.82}',
      '#' + LEGEND_ID + ' .gta-legend-close{position:absolute;top:2px;right:4px;border:0;background:none;',
      ' cursor:pointer;font-size:1rem;line-height:1;padding:.15rem .3rem;color:inherit;opacity:.6}',
      '#' + LEGEND_ID + ' .gta-legend-close:hover{opacity:1}'
    ].join('');
    var el = document.createElement('style');
    el.id = STYLE_ID;
    el.textContent = css;
    document.head.appendChild(el);
  }

  /* ------------------------------ 数据源 ------------------------------ */
  function addLayers(map) {
    if (map.getSource(SRC_ID)) return;
    map.addSource(SRC_ID, { type: 'geojson', data: DATA_URL });
    // 白色描边提高在深色底图上的可读性
    map.addLayer({
      id: HALO_ID, type: 'line', source: SRC_ID,
      layout: { 'line-cap': 'round', 'line-join': 'round', visibility: state.on ? 'visible' : 'none' },
      paint: { 'line-color': 'rgba(255,255,255,.85)', 'line-width': 4.2, 'line-dasharray': [2, 1.4] }
    });
    map.addLayer({
      id: LAYER_ID, type: 'line', source: SRC_ID,
      layout: { 'line-cap': 'round', 'line-join': 'round', visibility: state.on ? 'visible' : 'none' },
      paint: { 'line-color': RED, 'line-width': 2, 'line-dasharray': [2, 1.4] }
    });
    state.added = true;
  }

  function raiseLayers(map) {
    if (!state.added) return;
    try {
      if (map.getLayer(HALO_ID)) map.moveLayer(HALO_ID);
      if (map.getLayer(LAYER_ID)) map.moveLayer(LAYER_ID);
    } catch (e) { /* 图层尚未就绪时忽略 */ }
  }

  function setVisibility(on) {
    state.on = !!on;
    var map = state.map;
    if (!map) return;
    [HALO_ID, LAYER_ID].forEach(function (id) {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', state.on ? 'visible' : 'none');
    });
    var legend = document.getElementById(LEGEND_ID);
    if (legend) legend.hidden = !state.on;
  }

  /* ------------------------------ 图例 ------------------------------ */
  function buildLegend(container) {
    if (document.getElementById(LEGEND_ID)) return;
    var box = document.createElement('div');
    box.id = LEGEND_ID;
    box.setAttribute('role', 'note');
    box.innerHTML =
      '<button type="button" class="gta-legend-close" id="gta-claim-close" aria-label="' + tr('map.claim.close', 'Close legend') + '">×</button>' +
      '<div class="gta-legend-title"><span class="gta-claim-swatch"></span>' +
      '<span id="gta-claim-legend-title">' + tr('map.claim.legend', 'Claim line') + '</span></div>' +
      '<div class="gta-legend-note" id="gta-claim-legend-note">' + tr('map.claim.note', 'This map uses a cartographic convention; it is not a determination of sovereignty.') + '</div>';
    container.appendChild(box);
    box.querySelector('.gta-legend-close').addEventListener('click', function () {
      box.hidden = true;
    });
    box.hidden = !state.on;
  }

  /* ------------------------------ 开关 ------------------------------ */
  function buildToggle() {
    var body = document.getElementById('map-toolbar-body');
    if (!body || document.getElementById(TOGGLE_ID)) return;
    var group = document.createElement('div');
    group.className = 'map-ctrl-group';
    group.innerHTML =
      '<span class="map-ctrl-label" id="label-claim">' + tr('map.claim.label', 'Cartographic standard') + '</span>' +
      '<label class="gta-claim-toggle" for="' + TOGGLE_ID + '-cb">' +
      '<input type="checkbox" id="' + TOGGLE_ID + '-cb"' + (ON() ? ' checked' : '') + '>' +
      '<span><span class="gta-claim-swatch" aria-hidden="true"></span> <span id="gta-claim-toggle-name">' + tr('map.claim.toggle', 'Ten-dash line') + '</span></span></label>';
    body.appendChild(group);
    group.querySelector('input').addEventListener('change', function (ev) {
      setVisibility(ev.target.checked);
      var legend = document.getElementById(LEGEND_ID);
      if (legend && ev.target.checked) legend.hidden = false;
    });
  }

  function ON() { return state.on; }

  function localizeClaimUi() {
    var close = document.getElementById('gta-claim-close');
    var title = document.getElementById('gta-claim-legend-title');
    var note = document.getElementById('gta-claim-legend-note');
    var label = document.getElementById('label-claim');
    var toggle = document.getElementById('gta-claim-toggle-name');
    if (close) close.setAttribute('aria-label', tr('map.claim.close', 'Close legend'));
    if (title) title.textContent = tr('map.claim.legend', 'Claim line');
    if (note) note.textContent = tr('map.claim.note', 'This map uses a cartographic convention; it is not a determination of sovereignty.');
    if (label) label.textContent = tr('map.claim.label', 'Cartographic standard');
    if (toggle) toggle.textContent = tr('map.claim.toggle', 'Ten-dash line');
  }

  /* ------------------------------ 启动 ------------------------------ */
  function attach(map) {
    if (state.ready) return;
    state.map = map;
    state.ready = true;
    injectStyle();
    function go() {
      raiseLayers(map);
      addLayers(map);
      raiseLayers(map);
      buildToggle();
      var shell = document.getElementById('map-shell') || map.getContainer().parentNode;
      if (shell) buildLegend(shell);
    }
    if (map.isStyleLoaded && map.isStyleLoaded()) go();
    else map.once('load', go);
    map.on('idle', function () { raiseLayers(map); });
    // 数据加载失败（离线预览等）不抛异常，仅在控制台提示
    map.on('error', function (e) {
      var m = e && e.error && e.error.message ? e.error.message : '';
      if (m && m.indexOf('china_claim_line') >= 0 && !state.warned) {
        state.warned = true;
        console.warn('[GTAmap] 十段线图层数据不可用 / claim line data unavailable:', m);
      }
    });
  }

  document.addEventListener('gtamap:langchange', localizeClaimUi);

  function waitForMap(tries) {
    if (window.GTAMAP_MAP) { attach(window.GTAMAP_MAP); return; }
    if ((tries || 0) > 120) return;                       // ~30s 后放弃（不阻塞页面）
    setTimeout(function () { waitForMap((tries || 0) + 1); }, 250);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { waitForMap(0); });
  } else {
    waitForMap(0);
  }

  // 供调试/自动化测试使用
  window.GTAMAP_CLAIM_LINE = {
    show: function () { setVisibility(true); },
    hide: function () { setVisibility(false); },
    isOn: function () { return state.on; }
  };
})();
