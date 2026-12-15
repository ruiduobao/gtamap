/*!
 * GTAmap · 反馈 / 数据纠错表单脚本
 * 零依赖 · 纯静态 · 零构建（原生 ES5 语法，兼容所有现代浏览器）
 *
 * 三种提交方案（本文件全部实现）：
 *   默认（零配置）：把反馈内容保存在本机浏览器并生成 Markdown，可复制或导出 JSON；
 *   方案 B（推荐上线用）：在 CONFIG.FORM_ENDPOINT 填入 Formspree / Getform 端点，走 fetch POST
 *   方案 C（进阶）：自建 Cloudflare Workers + D1/KV，把 Worker URL 填进同一个 FORM_ENDPOINT 即可
 *
 * 站长只需要改下面 DEFAULT_CONFIG 里的 4 个值（或改 feedback.html 里 1 行 data 属性）。
 * 详细步骤见 docs/FEEDBACK_SETUP.md
 */
(function () {
  'use strict';

  /* ==========================================================================
   * 1. 配置区 —— 站长只改这里
   * ======================================================================== */
  var DEFAULT_CONFIG = {
    /* 【方案 B / C 开关】留空 = 本地保存 + 复制/导出（若配置了真实公开仓库则走 GitHub 预填）
       填入后 = 走 POST 提交，例如站点自有的 Formspree / Getform / Workers 端点；
       请只填写你确认归属且允许跨域（CORS）返回 JSON 的站点级配置。 */
    FORM_ENDPOINT: '',

    /* 【方案 A 可选】公开反馈仓库的所有者 / 仓库名。
       留空 = 不生成任何外部反馈链接，报告保存在浏览器本地并可复制/导出；
       只有确认真实公开仓库后才填写，不要把用户名占位符写进公开页面。 */
    GITHUB_OWNER: '',
    GITHUB_REPO: 'gtamap',

    /* 方案 A 自动附加的 Issue 标签（需在仓库里先建好同名标签，不存在会被忽略） */
    GITHUB_LABELS: 'feedback',

    /* 品牌名，显示在生成内容的标题里 */
    BRAND: 'GTAmap',

    /* 描述最小长度（字符） */
    MIN_DESC_LEN: 15,

    /* 本地最多保留多少条记录 */
    MAX_RECORDS: 200,

    /* 反垃圾：1 小时内最多提交次数（超出会被拦截，提示改用 GitHub 直提） */
    RATE_LIMIT_MAX: 6,
    RATE_LIMIT_WINDOW_MS: 60 * 60 * 1000,

    /* GitHub Issue 预填 URL 的保守长度上限（超长会截断正文并保留完整复制文本） */
    MAX_URL_LENGTH: 7000
  };

  var CONFIG = (function () {
    var c = {}, k;
    for (k in DEFAULT_CONFIG) {
      if (Object.prototype.hasOwnProperty.call(DEFAULT_CONFIG, k)) { c[k] = DEFAULT_CONFIG[k]; }
    }
    /* 允许在 feedback.html 里用一行 <script> 覆盖，例如：
       <script>window.GTAMAP_FEEDBACK_CONFIG={FORM_ENDPOINT:'<site-level endpoint URL>'};</script> */
    var over = window.GTAMAP_FEEDBACK_CONFIG;
    if (over && typeof over === 'object') {
      for (k in over) {
        if (Object.prototype.hasOwnProperty.call(over, k) && over[k] !== undefined && over[k] !== null) {
          c[k] = over[k];
        }
      }
    }
    return c;
  })();

  var STORAGE_DRAFT = 'gtamap.feedback.draft.v1';
  var STORAGE_LOG = 'gtamap.feedback.log.v1';

  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/;
  var DOMAIN_RE = /^[\w-]+(\.[\w-]+)+([/?#].*)?$/;

  /* 需要指明国家/地区的反馈类型 */
  var DATA_TYPES = { '数据纠错': 1, '缺少国家或年份': 1, '边界不准确': 1, '属性或代码错误': 1 };

  function tr(key, params, fallback) {
    if (typeof window.t === 'function') {
      var value = window.t(key, params);
      if (value !== key) return value;
    }
    return fallback || key;
  }
  function isZh() {
    try { return !window.GTAMAP_I18N || window.GTAMAP_I18N.getLang() === 'zh'; }
    catch (e) { return true; }
  }
  function countryLabel(country) {
    return isZh() ? (country.zh + ' (' + country.iso3 + ')') : (country.en + ' (' + country.iso3 + ')');
  }
  function statusLabel(status) {
    var keys = { draft: 'fb.status.draft', pending: 'fb.status.pending', saved: 'fb.status.saved',
      issue_opened: 'fb.status.issueOpened', confirmed: 'fb.status.confirmed', sent: 'fb.status.sent', failed: 'fb.status.failed' };
    return keys[status] ? tr(keys[status], null, status) : tr('fb.history.unknown', null, 'Unknown');
  }

  /* 只有明确配置了真实公开仓库时才生成 GitHub URL；未配置时返回空字符串。 */
  function configuredGithubBase() {
    var owner = String(CONFIG.GITHUB_OWNER || '').trim();
    var repo = String(CONFIG.GITHUB_REPO || '').trim();
    if (!owner || !repo) return '';
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner) || !/^[A-Za-z0-9._-]+$/.test(repo)) return '';
    if (/^your[_-]/i.test(owner)) return '';
    return 'https://github.com/' + owner + '/' + repo + '/issues/new';
  }
  function feedbackTypeLabel(type) {
    var keys = {
      '数据纠错': 'fb.type.dataError', '缺少国家或年份': 'fb.type.missing', '边界不准确': 'fb.type.boundary',
      '属性或代码错误': 'fb.type.attribute', '功能建议': 'fb.type.feature', '其他': 'fb.type.other'
    };
    return keys[type] ? tr(keys[type], null, type) : tr('fb.history.uncategorised', null, 'Uncategorised');
  }

  /* ==========================================================================
   * 2. 国家/地区数据（ISO3 | 中文名 | 英文名）
   *    可自由增删；输入框允许任意文本，未命中列表也能提交。
   * ======================================================================== */
  var COUNTRY_RAW = [
    'AFG|阿富汗|Afghanistan', 'ALB|阿尔巴尼亚|Albania', 'DZA|阿尔及利亚|Algeria',
    'AND|安道尔|Andorra', 'AGO|安哥拉|Angola', 'ATG|安提瓜和巴布达|Antigua and Barbuda',
    'ARG|阿根廷|Argentina', 'ARM|亚美尼亚|Armenia', 'AUS|澳大利亚|Australia',
    'AUT|奥地利|Austria', 'AZE|阿塞拜疆|Azerbaijan', 'BHS|巴哈马|Bahamas',
    'BHR|巴林|Bahrain', 'BGD|孟加拉国|Bangladesh', 'BRB|巴巴多斯|Barbados',
    'BLR|白俄罗斯|Belarus', 'BEL|比利时|Belgium', 'BLZ|伯利兹|Belize',
    'BEN|贝宁|Benin', 'BTN|不丹|Bhutan', 'BOL|玻利维亚|Bolivia',
    'BIH|波黑|Bosnia and Herzegovina', 'BWA|博茨瓦纳|Botswana', 'BRA|巴西|Brazil',
    'BRN|文莱|Brunei', 'BGR|保加利亚|Bulgaria', 'BFA|布基纳法索|Burkina Faso',
    'BDI|布隆迪|Burundi', 'CPV|佛得角|Cabo Verde', 'KHM|柬埔寨|Cambodia',
    'CMR|喀麦隆|Cameroon', 'CAN|加拿大|Canada', 'CAF|中非|Central African Republic',
    'TCD|乍得|Chad', 'CHL|智利|Chile', 'CHN|中国|China',
    'COL|哥伦比亚|Colombia', 'COM|科摩罗|Comoros', 'COG|刚果（布）|Congo',
    'COD|刚果（金）|DR Congo', 'CRI|哥斯达黎加|Costa Rica', 'CIV|科特迪瓦|Cote d Ivoire',
    'HRV|克罗地亚|Croatia', 'CUB|古巴|Cuba', 'CYP|塞浦路斯|Cyprus',
    'CZE|捷克|Czechia', 'DNK|丹麦|Denmark', 'DJI|吉布提|Djibouti',
    'DMA|多米尼克|Dominica', 'DOM|多米尼加|Dominican Republic', 'ECU|厄瓜多尔|Ecuador',
    'EGY|埃及|Egypt', 'SLV|萨尔瓦多|El Salvador', 'GNQ|赤道几内亚|Equatorial Guinea',
    'ERI|厄立特里亚|Eritrea', 'EST|爱沙尼亚|Estonia', 'SWZ|斯威士兰|Eswatini',
    'ETH|埃塞俄比亚|Ethiopia', 'FJI|斐济|Fiji', 'FIN|芬兰|Finland',
    'FRA|法国|France', 'GAB|加蓬|Gabon', 'GMB|冈比亚|Gambia',
    'GEO|格鲁吉亚|Georgia', 'DEU|德国|Germany', 'GHA|加纳|Ghana',
    'GRC|希腊|Greece', 'GRD|格林纳达|Grenada', 'GTM|危地马拉|Guatemala',
    'GIN|几内亚|Guinea', 'GNB|几内亚比绍|Guinea-Bissau', 'GUY|圭亚那|Guyana',
    'HTI|海地|Haiti', 'HND|洪都拉斯|Honduras', 'HUN|匈牙利|Hungary',
    'ISL|冰岛|Iceland', 'IND|印度|India', 'IDN|印度尼西亚|Indonesia',
    'IRN|伊朗|Iran', 'IRQ|伊拉克|Iraq', 'IRL|爱尔兰|Ireland',
    'ISR|以色列|Israel', 'ITA|意大利|Italy', 'JAM|牙买加|Jamaica',
    'JPN|日本|Japan', 'JOR|约旦|Jordan', 'KAZ|哈萨克斯坦|Kazakhstan',
    'KEN|肯尼亚|Kenya', 'KIR|基里巴斯|Kiribati', 'PRK|朝鲜|North Korea',
    'KOR|韩国|South Korea', 'KWT|科威特|Kuwait', 'KGZ|吉尔吉斯斯坦|Kyrgyzstan',
    'LAO|老挝|Laos', 'LVA|拉脱维亚|Latvia', 'LBN|黎巴嫩|Lebanon',
    'LSO|莱索托|Lesotho', 'LBR|利比里亚|Liberia', 'LBY|利比亚|Libya',
    'LIE|列支敦士登|Liechtenstein', 'LTU|立陶宛|Lithuania', 'LUX|卢森堡|Luxembourg',
    'MDG|马达加斯加|Madagascar', 'MWI|马拉维|Malawi', 'MYS|马来西亚|Malaysia',
    'MDV|马尔代夫|Maldives', 'MLI|马里|Mali', 'MLT|马耳他|Malta',
    'MHL|马绍尔群岛|Marshall Islands', 'MRT|毛里塔尼亚|Mauritania', 'MUS|毛里求斯|Mauritius',
    'MEX|墨西哥|Mexico', 'FSM|密克罗尼西亚|Micronesia', 'MDA|摩尔多瓦|Moldova',
    'MCO|摩纳哥|Monaco', 'MNG|蒙古|Mongolia', 'MNE|黑山|Montenegro',
    'MAR|摩洛哥|Morocco', 'MOZ|莫桑比克|Mozambique', 'MMR|缅甸|Myanmar',
    'NAM|纳米比亚|Namibia', 'NRU|瑙鲁|Nauru', 'NPL|尼泊尔|Nepal',
    'NLD|荷兰|Netherlands', 'NZL|新西兰|New Zealand', 'NIC|尼加拉瓜|Nicaragua',
    'NER|尼日尔|Niger', 'NGA|尼日利亚|Nigeria', 'MKD|北马其顿|North Macedonia',
    'NOR|挪威|Norway', 'OMN|阿曼|Oman', 'PAK|巴基斯坦|Pakistan',
    'PLW|帕劳|Palau', 'PSE|巴勒斯坦|Palestine', 'PAN|巴拿马|Panama',
    'PNG|巴布亚新几内亚|Papua New Guinea', 'PRY|巴拉圭|Paraguay', 'PER|秘鲁|Peru',
    'PHL|菲律宾|Philippines', 'POL|波兰|Poland', 'PRT|葡萄牙|Portugal',
    'QAT|卡塔尔|Qatar', 'ROU|罗马尼亚|Romania', 'RUS|俄罗斯|Russia',
    'RWA|卢旺达|Rwanda', 'KNA|圣基茨和尼维斯|Saint Kitts and Nevis', 'LCA|圣卢西亚|Saint Lucia',
    'VCT|圣文森特和格林纳丁斯|Saint Vincent and the Grenadines', 'WSM|萨摩亚|Samoa',
    'SMR|圣马力诺|San Marino', 'STP|圣多美和普林西比|Sao Tome and Principe',
    'SAU|沙特阿拉伯|Saudi Arabia', 'SEN|塞内加尔|Senegal', 'SRB|塞尔维亚|Serbia',
    'SYC|塞舌尔|Seychelles', 'SLE|塞拉利昂|Sierra Leone', 'SGP|新加坡|Singapore',
    'SVK|斯洛伐克|Slovakia', 'SVN|斯洛文尼亚|Slovenia', 'SLB|所罗门群岛|Solomon Islands',
    'SOM|索马里|Somalia', 'ZAF|南非|South Africa', 'SSD|南苏丹|South Sudan',
    'ESP|西班牙|Spain', 'LKA|斯里兰卡|Sri Lanka', 'SDN|苏丹|Sudan',
    'SUR|苏里南|Suriname', 'SWE|瑞典|Sweden', 'CHE|瑞士|Switzerland',
    'SYR|叙利亚|Syria', 'TWN|中国台湾|Taiwan', 'TJK|塔吉克斯坦|Tajikistan',
    'TZA|坦桑尼亚|Tanzania', 'THA|泰国|Thailand', 'TLS|东帝汶|Timor-Leste',
    'TGO|多哥|Togo', 'TON|汤加|Tonga', 'TTO|特立尼达和多巴哥|Trinidad and Tobago',
    'TUN|突尼斯|Tunisia', 'TUR|土耳其|Turkey', 'TKM|土库曼斯坦|Turkmenistan',
    'TUV|图瓦卢|Tuvalu', 'UGA|乌干达|Uganda', 'UKR|乌克兰|Ukraine',
    'ARE|阿联酋|United Arab Emirates', 'GBR|英国|United Kingdom', 'USA|美国|United States',
    'URY|乌拉圭|Uruguay', 'UZB|乌兹别克斯坦|Uzbekistan', 'VUT|瓦努阿图|Vanuatu',
    'VAT|梵蒂冈|Vatican City', 'VEN|委内瑞拉|Venezuela', 'VNM|越南|Viet Nam',
    'YEM|也门|Yemen', 'ZMB|赞比亚|Zambia', 'ZWE|津巴布韦|Zimbabwe',
    /* 属地与非主权实体（数据集里常见，必需） */
    'GRL|格陵兰|Greenland', 'FRO|法罗群岛|Faroe Islands', 'HKG|中国香港|Hong Kong',
    'MAC|中国澳门|Macao', 'PRI|波多黎各|Puerto Rico', 'VIR|美属维尔京群岛|U.S. Virgin Islands',
    'GUM|关岛|Guam', 'ASM|美属萨摩亚|American Samoa', 'MNP|北马里亚纳群岛|Northern Mariana Islands',
    'UMI|美国本土外小岛屿|U.S. Minor Outlying Islands', 'ABW|阿鲁巴|Aruba', 'CUW|库拉索|Curacao',
    'SXM|荷属圣马丁|Sint Maarten', 'BES|博奈尔、圣尤斯特歇斯和萨巴|Bonaire, Sint Eustatius and Saba',
    'CYM|开曼群岛|Cayman Islands', 'BMU|百慕大|Bermuda', 'GIB|直布罗陀|Gibraltar',
    'FLK|福克兰群岛（马尔维纳斯）|Falkland Islands', 'TCA|特克斯和凯科斯群岛|Turks and Caicos Islands',
    'VGB|英属维尔京群岛|British Virgin Islands', 'AIA|安圭拉|Anguilla', 'MSR|蒙特塞拉特|Montserrat',
    'JEY|泽西岛|Jersey', 'GGY|根西岛|Guernsey', 'IMN|马恩岛|Isle of Man',
    'GLP|瓜德罗普|Guadeloupe', 'MTQ|马提尼克|Martinique', 'GUF|法属圭亚那|French Guiana',
    'REU|留尼汪|Reunion', 'MYT|马约特|Mayotte', 'BLM|圣巴泰勒米|Saint Barthelemy',
    'MAF|法属圣马丁|Saint Martin', 'SPM|圣皮埃尔和密克隆|Saint Pierre and Miquelon',
    'WLF|瓦利斯和富图纳|Wallis and Futuna', 'PYF|法属波利尼西亚|French Polynesia',
    'NCL|新喀里多尼亚|New Caledonia', 'COK|库克群岛|Cook Islands', 'NIU|纽埃|Niue',
    'TKL|托克劳|Tokelau', 'PCN|皮特凯恩群岛|Pitcairn Islands', 'SHN|圣赫勒拿|Saint Helena',
    'IOT|英属印度洋领地|British Indian Ocean Territory',
    'SGS|南乔治亚和南桑威奇群岛|South Georgia and the South Sandwich Islands',
    'ATF|法属南部领地|French Southern Territories', 'ATA|南极洲|Antarctica',
    'ESH|西撒哈拉|Western Sahara', 'XKX|科索沃|Kosovo', 'SJM|斯瓦尔巴和扬马延|Svalbard and Jan Mayen',
    'ALA|奥兰群岛|Aland Islands', 'BVT|布韦岛|Bouvet Island',
    'HMD|赫德岛和麦克唐纳群岛|Heard Island and McDonald Islands', 'CXR|圣诞岛|Christmas Island',
    'CCK|科科斯（基林）群岛|Cocos (Keeling) Islands', 'NFK|诺福克岛|Norfolk Island'
  ];

  var COUNTRIES = (function () {
    var out = [];
    for (var i = 0; i < COUNTRY_RAW.length; i++) {
      var p = COUNTRY_RAW[i].split('|');
      if (p.length === 3) {
        out.push({ iso3: p[0], zh: p[1], en: p[2], search: (p[0] + ' ' + p[1] + ' ' + p[2]).toLowerCase() });
      }
    }
    return out;
  })();

  var COUNTRY_BY_ISO = (function () {
    var m = {};
    for (var i = 0; i < COUNTRIES.length; i++) { m[COUNTRIES[i].iso3] = COUNTRIES[i]; }
    return m;
  })();

  /* ==========================================================================
   * 3. 小工具
   * ======================================================================== */
  function $(id) { return document.getElementById(id); }

  function val(id) {
    var el = $(id);
    return el ? String(el.value || '').trim() : '';
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function fmtTime(ts) {
    var d = new Date(ts);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
      ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function fmtTimeUTC(ts) {
    var d = new Date(ts);
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()) +
      ' ' + pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes()) + ' UTC';
  }

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function uid() {
    return 'fb-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
  }

  /* 把用户输入整理成可点击链接；裸域名自动补 https:// */
  function normalizeUrl(raw) {
    var s = String(raw || '').trim();
    if (!s) { return { ok: true, url: '' }; }
    if (/^https?:\/\//i.test(s)) { return { ok: true, url: s }; }
    if (DOMAIN_RE.test(s) && s.indexOf(' ') === -1) { return { ok: true, url: 'https://' + s }; }
    return { ok: false, url: s };
  }

  function selectAll(el) {
    if (!el) { return; }
    try { el.focus(); el.select(); } catch (e) { /* ignore */ }
  }

  var toastFn = null;
  function toast(msg) {
    if (toastFn) { toastFn(msg); } else { announce(msg); }
  }

  function announce(msg) {
    var live = $('fb-live');
    if (live) {
      live.textContent = '';
      window.setTimeout(function () { live.textContent = msg; }, 30);
    }
  }

  function copyText(text, onDone, onFail) {
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', 'readonly');
      ta.className = 'fb-visually-hidden';
      document.body.appendChild(ta);
      var ok = false;
      try { ta.select(); ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      if (ok) { onDone && onDone(); } else { onFail && onFail(); }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { onDone && onDone(); }, fallback);
    } else {
      fallback();
    }
  }

  function download(filename, text, mime) {
    var blob = new Blob([text], { type: mime || 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    window.setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1000);
  }

  /* ==========================================================================
   * 4. localStorage：草稿 + 历史
   * ======================================================================== */
  var storageOK = (function () {
    try {
      window.localStorage.setItem('__fb_t', '1');
      window.localStorage.removeItem('__fb_t');
      return true;
    } catch (e) { return false; }
  })();

  function readJSON(key, dft) {
    if (!storageOK) { return dft; }
    try {
      var raw = window.localStorage.getItem(key);
      if (!raw) { return dft; }
      var v = JSON.parse(raw);
      return (v === null || v === undefined) ? dft : v;
    } catch (e) { return dft; }
  }

  function writeJSON(key, v) {
    if (!storageOK) { return false; }
    try { window.localStorage.setItem(key, JSON.stringify(v)); return true; }
    catch (e) { return false; }
  }

  function loadLog() {
    var arr = readJSON(STORAGE_LOG, []);
    return Object.prototype.toString.call(arr) === '[object Array]' ? arr : [];
  }

  function saveLog(arr) {
    if (arr.length > CONFIG.MAX_RECORDS) {
      arr = arr.slice(arr.length - CONFIG.MAX_RECORDS);
    }
    writeJSON(STORAGE_LOG, arr);
    return arr;
  }

  function upsertRecord(rec) {
    var log = loadLog(), i, found = false;
    for (i = 0; i < log.length; i++) {
      if (log[i] && log[i].id === rec.id) { log[i] = rec; found = true; break; }
    }
    if (!found) { log.push(rec); }
    return saveLog(log);
  }

  function removeRecord(id) {
    var log = loadLog(), out = [], i;
    for (i = 0; i < log.length; i++) { if (log[i] && log[i].id !== id) { out.push(log[i]); } }
    return saveLog(out);
  }

  /* ==========================================================================
   * 5. 状态
   * ======================================================================== */
  var el = {};                 // DOM 缓存
  var captcha = { a: 0, b: 0, answer: 0 };
  var loadedAt = Date.now();
  var lastRecord = null;       // 最近一次提交的完整记录
  var lastMarkdown = '';
  var lastIssueUrl = '';

  /* ==========================================================================
   * 6. 国家/地区可搜索下拉
   * ======================================================================== */
  function searchCountries(q) {
    var s = String(q || '').trim().toLowerCase();
    var out = [], i, c;
    if (!s) { return []; }
    /* 优先：ISO3 前缀 > 中文包含 > 英文包含 */
    for (i = 0; i < COUNTRIES.length; i++) {
      c = COUNTRIES[i];
      if (c.iso3.toLowerCase().indexOf(s) === 0) { out.push({ c: c, r: 0 }); }
    }
    for (i = 0; i < COUNTRIES.length; i++) {
      c = COUNTRIES[i];
      if (c.zh.indexOf(s) !== -1 && c.iso3.toLowerCase().indexOf(s) !== 0) { out.push({ c: c, r: 1 }); }
    }
    for (i = 0; i < COUNTRIES.length; i++) {
      c = COUNTRIES[i];
      if (c.en.toLowerCase().indexOf(s) !== -1 && c.zh.indexOf(s) === -1) { out.push({ c: c, r: 2 }); }
    }
    var res = [];
    for (i = 0; i < out.length && res.length < 40; i++) { res.push(out[i].c); }
    return res;
  }

  function resolveCountry(raw) {
    var s = String(raw || '').trim();
    if (!s) { return { raw: '', iso3: '', zh: '', en: '', label: '', matched: false }; }
    var iso = s.match(/\b([A-Za-z]{3})\b/);
    var label = s.replace(/[（(]\s*[A-Za-z]{3}\s*[)）]\s*$/, '').trim();
    if (iso && COUNTRY_BY_ISO[iso[1].toUpperCase()]) {
      var c1 = COUNTRY_BY_ISO[iso[1].toUpperCase()];
      return { raw: s, iso3: c1.iso3, zh: c1.zh, en: c1.en, label: countryLabel(c1), matched: true };
    }
    var low = s.toLowerCase();
    for (var i = 0; i < COUNTRIES.length; i++) {
      var c = COUNTRIES[i];
      if (c.zh.toLowerCase() === low || c.en.toLowerCase() === low || label.toLowerCase() === c.zh.toLowerCase()) {
        return { raw: s, iso3: c.iso3, zh: c.zh, en: c.en, label: countryLabel(c), matched: true };
      }
    }
    return { raw: s, iso3: '', zh: label || s, en: '', label: label || s, matched: false };
  }

  function initCountryPicker() {
    var input = el.country, menu = el.countryMenu;
    var items = [], active = -1;

    function close() {
      menu.hidden = true;
      menu.textContent = '';
      items = [];
      active = -1;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    }

    function highlight() {
      var lis = menu.children, i;
      for (i = 0; i < lis.length; i++) {
        lis[i].setAttribute('aria-selected', i === active ? 'true' : 'false');
        lis[i].className = 'fb-combobox__opt' + (i === active ? ' is-active' : '');
      }
      if (active >= 0 && lis[active]) {
        input.setAttribute('aria-activedescendant', lis[active].id);
        if (lis[active].scrollIntoView) {
          lis[active].scrollIntoView({ block: 'nearest' });
        }
      }
    }

    function open(list) {
      items = list;
      active = -1;
      if (!list.length) { close(); return; }
      var html = '', i, c;
      for (i = 0; i < list.length; i++) {
        c = list[i];
        html += '<li class="fb-combobox__opt" id="fb-country-opt-' + i + '" role="option" aria-selected="false" data-iso="' +
          esc(c.iso3) + '"><span class="fb-combobox__iso">' + esc(c.iso3) + '</span>' +
          (isZh() ? '<span class="fb-combobox__zh">' + esc(c.zh) + '</span><span class="fb-combobox__en">' + esc(c.en) + '</span>' :
            '<span class="fb-combobox__en">' + esc(c.en) + '</span>') + '</li>';
      }
      menu.innerHTML = html;
      menu.hidden = false;
      input.setAttribute('aria-expanded', 'true');
    }

    function pick(i) {
      if (i < 0 || i >= items.length) { return; }
      var c = items[i];
      input.value = countryLabel(c);
      close();
      updateCountryMatch();
      saveDraftSoon();
    }

    input.addEventListener('input', function () {
      updateCountryMatch();
      open(searchCountries(input.value));
      saveDraftSoon();
    });

    input.addEventListener('keydown', function (e) {
      var k = e.key;
      if (k === 'ArrowDown') {
        e.preventDefault();
        if (menu.hidden) { open(searchCountries(input.value)); }
        else if (items.length) { active = (active + 1) % items.length; highlight(); }
      } else if (k === 'ArrowUp') {
        e.preventDefault();
        if (!menu.hidden && items.length) { active = (active - 1 + items.length) % items.length; highlight(); }
      } else if (k === 'Enter') {
        if (!menu.hidden && active >= 0) { e.preventDefault(); pick(active); }
        else if (!menu.hidden && items.length === 1) { e.preventDefault(); pick(0); }
        else { close(); }
      } else if (k === 'Escape') {
        if (!menu.hidden) { e.preventDefault(); close(); }
      } else if (k === 'Tab') {
        close();
      }
    });

    menu.addEventListener('mousedown', function (e) {
      /* 阻止失焦，保证 click 能取到目标 */
      e.preventDefault();
      var li = e.target;
      while (li && li !== menu && !li.getAttribute('data-iso')) { li = li.parentNode; }
      if (li && li !== menu) {
        var iso = li.getAttribute('data-iso'), i;
        for (i = 0; i < items.length; i++) { if (items[i].iso3 === iso) { pick(i); break; } }
      }
    });

    input.addEventListener('blur', function () {
      window.setTimeout(close, 120);
      updateCountryMatch();
    });

    document.addEventListener('click', function (e) {
      if (e.target !== input && !menu.contains(e.target)) { close(); }
    });
  }

  function updateCountryMatch() {
    var out = el.countryMatch;
    if (!out) { return; }
    var r = resolveCountry(val('fb-country'));
    if (!r.raw) { out.textContent = ''; out.className = 'fb-match'; return; }
    if (r.matched) {
      out.textContent = tr('fb.match.ok', {
        zh: isZh() ? r.zh : r.en,
        en: r.en,
        iso: r.iso3
      }, 'Recognised: ' + r.en + ' · ISO3 ' + r.iso3);
      out.className = 'fb-match fb-match--ok';
    } else {
      out.textContent = tr('fb.match.warn', null, 'No standard ISO3 matched.');
      out.className = 'fb-match fb-match--warn';
    }
  }

  /* ==========================================================================
   * 7. 反垃圾
   * ======================================================================== */
  function newCaptcha() {
    captcha.a = 2 + Math.floor(Math.random() * 8);   // 2..9
    captcha.b = 2 + Math.floor(Math.random() * 8);   // 2..9
    captcha.answer = captcha.a + captcha.b;
    if (el.captchaQ) { el.captchaQ.textContent = captcha.a + ' + ' + captcha.b; }
    if (el.captcha) { el.captcha.value = ''; }
  }

  function honeypotTripped() {
    return val('fb-website') !== '' || val('fb-company') !== '';
  }

  function recentCount() {
    var log = loadLog(), now = Date.now(), n = 0, i;
    for (i = 0; i < log.length; i++) {
      var t = log[i] && log[i].createdAt ? Number(log[i].createdAt) : 0;
      if (t && now - t < CONFIG.RATE_LIMIT_WINDOW_MS && log[i].status !== 'draft') { n++; }
    }
    return n;
  }

  /* ==========================================================================
   * 8. 校验
   * ======================================================================== */
  var ERROR_MAP = {
    'fb-type-fieldset': 'fb-error-type',
    'fb-desc': 'fb-error-desc',
    'fb-country': 'fb-error-country',
    'fb-year': 'fb-error-year',
    'fb-evidence': 'fb-error-evidence',
    'fb-screenshot': 'fb-error-screenshot',
    'fb-contact': 'fb-error-contact',
    'fb-consent': 'fb-error-consent',
    'fb-captcha': 'fb-error-captcha'
  };

  function clearErrors() {
    var k;
    for (k in ERROR_MAP) {
      if (!Object.prototype.hasOwnProperty.call(ERROR_MAP, k)) { continue; }
      var msg = $(ERROR_MAP[k]);
      if (msg) { msg.hidden = true; msg.textContent = ''; }
    }
    var marked = document.querySelectorAll('.is-invalid');
    for (var i = 0; i < marked.length; i++) { marked[i].className = marked[i].className.replace(/\s*is-invalid/g, ''); marked[i].removeAttribute('aria-invalid'); }
    if (el.errorSummary) { el.errorSummary.hidden = true; }
    if (el.errorSummaryList) { el.errorSummaryList.innerHTML = ''; }
  }

  function setError(fieldId, msg) {
    var msgEl = $(ERROR_MAP[fieldId]);
    if (msgEl) { msgEl.textContent = msg; msgEl.hidden = false; }
    var target = $(fieldId);
    if (target) {
      if (target.tagName === 'FIELDSET') {
        var first = target.querySelector('input, select, textarea');
        if (first) { first.className += ' is-invalid'; first.setAttribute('aria-invalid', 'true'); }
      } else {
        target.className += ' is-invalid';
        target.setAttribute('aria-invalid', 'true');
      }
    }
  }

  function getRadio(name) {
    var list = document.getElementsByName(name);
    for (var i = 0; i < list.length; i++) { if (list[i].checked) { return list[i].value; } }
    return '';
  }

  function validate() {
    clearErrors();
    var errors = [];
    var type = getRadio('fb-type');
    var desc = val('fb-desc');
    var countryRaw = val('fb-country');
    var yearRaw = val('fb-year');
    var evidence = normalizeUrl(val('fb-evidence'));
    var shot = normalizeUrl(val('fb-screenshot'));
    var email = val('fb-contact');

    if (!type) { errors.push({ field: 'fb-type-fieldset', msg: tr('fb.err.type', null, 'Please choose a feedback type.') }); }

    if (!desc) {
      errors.push({ field: 'fb-desc', msg: tr('fb.err.desc', null, 'Please describe the problem.') });
    } else if (desc.length < CONFIG.MIN_DESC_LEN) {
      errors.push({ field: 'fb-desc', msg: tr('fb.err.descShort', { n: desc.length, min: CONFIG.MIN_DESC_LEN },
        'Description too short (' + desc.length + ' characters, at least ' + CONFIG.MIN_DESC_LEN + ').') });
    }

    if (DATA_TYPES[type] && !countryRaw) {
      errors.push({ field: 'fb-country', msg: tr('fb.err.country', null, 'Please name the country or territory involved.') });
    }

    if (yearRaw) {
      var y = Number(yearRaw);
      if (!isFinite(y) || y < 1900 || y > 2100 || Math.floor(y) !== y) {
        errors.push({ field: 'fb-year', msg: tr('fb.err.year', null, 'Enter an integer year from 1900 to 2100.') });
      }
    }

    if (!evidence.ok) { errors.push({ field: 'fb-evidence', msg: tr('fb.err.evidence', null, 'Enter a full evidence URL beginning with http or https.') }); }
    if (!shot.ok) { errors.push({ field: 'fb-screenshot', msg: tr('fb.err.screenshot', null, 'Enter a direct image URL beginning with http or https.') }); }
    if (email && !EMAIL_RE.test(email)) { errors.push({ field: 'fb-contact', msg: tr('fb.err.email', null, 'Enter a valid email address.') }); }

    if (!el.consent.checked) {
      errors.push({ field: 'fb-consent', msg: tr('fb.err.consent', null, 'Please confirm that your content may be shown publicly in a GitHub issue.') });
    }

    if (String(el.captcha.value).trim() === '' || Number(el.captcha.value) !== captcha.answer) {
      errors.push({ field: 'fb-captcha', msg: tr('fb.err.captcha', { a: captcha.a, b: captcha.b }, 'Incorrect answer (' + captcha.a + ' + ' + captcha.b + ').') });
    }

    if (errors.length) {
      var html = '', i;
      for (i = 0; i < errors.length; i++) {
        html += '<li><a href="#' + esc(errors[i].field) + '">' + esc(errors[i].msg) + '</a></li>';
      }
      if (el.errorSummaryList) { el.errorSummaryList.innerHTML = html; }
      if (el.errorSummary) {
        el.errorSummary.hidden = false;
        el.errorSummary.focus();
      }
      for (i = 0; i < errors.length; i++) { setError(errors[i].field, errors[i].msg); }
      announce(tr('fb.announce.errors', { n: errors.length }, 'The form has ' + errors.length + ' item(s) to fix.'));
      return { ok: false, errors: errors };
    }
    return { ok: true, errors: [] };
  }

  /* ==========================================================================
   * 9. 生成 Markdown / Issue URL
   * ======================================================================== */
  function buildRecord() {
    var type = getRadio('fb-type');
    var c = resolveCountry(val('fb-country'));
    var ev = normalizeUrl(val('fb-evidence'));
    var sc = normalizeUrl(val('fb-screenshot'));
    var now = Date.now();
    return {
      id: uid(),
      createdAt: now,
      updatedAt: now,
      status: 'pending',
      type: type,
      countryRaw: val('fb-country'),
      countryLabel: c.label,
      iso3: c.iso3,
      countryMatched: c.matched,
      level: val('fb-level'),
      year: val('fb-year') ? Number(val('fb-year')) : '',
      description: val('fb-desc'),
      evidence: ev.url,
      screenshot: sc.url,
      contact: val('fb-contact'),
      consent: !!el.consent.checked,
      pageUrl: location.href,
      userAgent: navigator.userAgent,
      elapsedMs: Date.now() - loadedAt,
      mode: CONFIG.FORM_ENDPOINT ? 'endpoint' : (configuredGithubBase() ? 'github' : 'local'),
      endpoint: CONFIG.FORM_ENDPOINT || '',
      issueUrl: '',
      error: ''
    };
  }

  function shortText(s, n) {
    s = String(s || '').replace(/\s+/g, ' ').trim();
    return s.length > n ? s.slice(0, n) + '…' : s;
  }

  function buildTitle(rec) {
    var parts = ['[' + rec.type + ']'];
    if (rec.countryLabel) { parts.push(rec.countryLabel); }
    if (rec.level) { parts.push(rec.level); }
    if (rec.year) { parts.push(String(rec.year)); }
    var head = parts.join(' ');
    var brief = shortText(rec.description, 40);
    var t = head + (brief ? ' — ' + brief : '');
    return t.length > 120 ? t.slice(0, 119) + '…' : t;
  }

  function buildMarkdown(rec) {
    var L = [];
    L.push('### ' + CONFIG.BRAND + ' 反馈');
    L.push('');
    L.push('| 字段 | 值 |');
    L.push('| --- | --- |');
    L.push('| 反馈类型 | ' + rec.type + ' |');
    L.push('| 涉及国家/地区 | ' + (rec.countryLabel || '（未填写）') + (rec.iso3 ? '' : ' ⚠️ 未匹配标准 ISO3') + ' |');
    L.push('| 行政层级 | ' + (rec.level || '（未指定）') + ' |');
    L.push('| 数据年份 | ' + (rec.year === '' ? '（未指定）' : rec.year) + ' |');
    L.push('| 联系方式 | ' + (rec.contact ? rec.contact : '（未提供）') + ' |');
    L.push('| 提交时间 | ' + fmtTime(rec.createdAt) + ' (' + fmtTimeUTC(rec.createdAt) + ') |');
    L.push('| 提交页面 | ' + rec.pageUrl + ' |');
    L.push('| 记录 ID | `' + rec.id + '` |');
    L.push('');
    L.push('#### 问题描述');
    L.push('');
    L.push(rec.description);
    L.push('');
    if (rec.evidence) {
      L.push('#### 证据链接（官方来源）');
      L.push('');
      L.push('- ' + rec.evidence);
      L.push('');
    }
    if (rec.screenshot) {
      L.push('#### 截图 / 附件（图床直链）');
      L.push('');
      L.push('- ' + rec.screenshot);
      L.push('');
    }
    L.push('---');
    L.push('<sub>由 ' + CONFIG.BRAND + ' 反馈表单生成 · record `' + rec.id + '`</sub>');
    return L.join('\n');
  }

  function buildIssueUrl(rec, md) {
    var base = configuredGithubBase();
    if (!base) return '';
    var title = buildTitle(rec);
    var body = md;
    var url = base + '?title=' + encodeURIComponent(title) + '&body=' + encodeURIComponent(body);
    if (CONFIG.GITHUB_LABELS) {
      url += '&labels=' + encodeURIComponent(CONFIG.GITHUB_LABELS);
    }
    /* 超长保护：截断正文并加说明，完整内容仍可复制 */
    if (url.length > CONFIG.MAX_URL_LENGTH) {
      var over = url.length - CONFIG.MAX_URL_LENGTH;
      var keep = Math.max(200, body.length - over - 120);
      body = body.slice(0, keep) +
        '\n\n> ⚠️ 内容过长，此处已截断。完整内容请见反馈页面「复制完整内容」得到的文本。记录 ID：`' + rec.id + '`';
      url = base + '?title=' + encodeURIComponent(shortText(title, 100)) + '&body=' + encodeURIComponent(body) +
        (CONFIG.GITHUB_LABELS ? '&labels=' + encodeURIComponent(CONFIG.GITHUB_LABELS) : '');
    }
    return url;
  }

  /* ==========================================================================
   * 10. 提交（方案 A / B / C）
   * ======================================================================== */
  function setBusy(busy) {
    el.submit.disabled = !!busy;
    el.submit.textContent = busy ? tr('fb.status.pending', null, 'Submitting…') : tr('fb.submit', null, 'Submit feedback');
    el.submit.setAttribute('aria-busy', busy ? 'true' : 'false');
  }

  function showResult(kind, title, text, opts) {
    opts = opts || {};
    el.result.hidden = false;
    el.result.className = 'fb-result fb-result--' + kind;
    el.resultTitle.textContent = title;
    el.resultText.innerHTML = text;

    el.issueLink.hidden = !opts.issueUrl;
    if (opts.issueUrl) { el.issueLink.href = opts.issueUrl; }

    el.copyMd.hidden = !opts.markdown;
    el.downloadOne.hidden = !opts.record;
    el.confirmSent.hidden = !opts.canConfirm;
    el.retry.hidden = !opts.canRetry;

    if (opts.markdown) {
      el.resultMarkdown.value = opts.markdown;
      el.resultDetails.hidden = false;
    } else {
      el.resultDetails.hidden = true;
      el.resultMarkdown.value = '';
    }

    el.result.scrollIntoView({ behavior: 'smooth', block: 'start' });
    announce(title + '。' + (opts.announce || ''));
  }

  function hideResult() {
    el.result.hidden = true;
    el.resultDetails.hidden = true;
    el.resultMarkdown.value = '';
  }

  function successGithub(rec, md, url) {
    lastMarkdown = md;
    lastIssueUrl = url;
    rec.status = 'issue_opened';
    rec.issueUrl = url;
    rec.updatedAt = Date.now();
    upsertRecord(rec);
    renderHistory();
    clearDraft();

    showResult('success', tr('fb.result.githubTitle', null, 'GitHub submission page generated'), [
      tr('fb.result.github1', null, 'A new tab should have opened with the title and body pre-filled.'),
      tr('fb.result.github2', null, 'Review the content on GitHub and submit the issue.'),
      tr('fb.result.github3', null, 'If the new tab did not open, use the button below or copy the full content.')
    ].join('<br>'), {
      issueUrl: url,
      markdown: md,
      record: rec,
      canConfirm: true,
      canRetry: false,
      announce: tr('fb.announce.github', null, 'Click Submit new issue on the opened GitHub page to finish.')
    });
    openIssueTab(url);
  }

  function successLocal(rec, md) {
    lastMarkdown = md;
    lastIssueUrl = '';
    rec.status = 'saved';
    rec.issueUrl = '';
    rec.markdown = md;
    rec.updatedAt = Date.now();
    upsertRecord(rec);
    renderHistory();
    clearDraft();

    showResult('success', tr('fb.result.localTitle', null, 'Saved locally — copy or download to send'), [
      tr('fb.result.local1', null, 'No public feedback repository is configured on this site, so no external page was opened.'),
      tr('fb.result.local2', null, 'Your report is stored in this browser and the full <b>Markdown</b> is ready below.'),
      tr('fb.result.local3', null, 'Use “Copy the full content” or “Download this record as JSON”, or check the local history at the bottom of the page.')
    ].join('<br>'), {
      markdown: md,
      record: rec,
      canConfirm: false,
      canRetry: false,
      announce: tr('fb.announce.local', null, 'Saved locally; copy the Markdown or download the JSON record to send it.')
    });
  }

  function openIssueTab(url) {
    var a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.style.display = 'none';
    document.body.appendChild(a);
    try { a.click(); } catch (e) { /* 被拦截时用户仍可用页面上的按钮 */ }
    window.setTimeout(function () { document.body.removeChild(a); }, 1000);
  }

  function failure(rec, md, reason) {
    lastMarkdown = md;
    rec.status = 'failed';
    rec.error = reason;
    rec.updatedAt = Date.now();
    upsertRecord(rec);
    renderHistory();
    showResult('error', tr('fb.result.failTitle', null, 'Submission failed, but your content is saved'), [
      tr('fb.result.fail1', { reason: esc(reason) }, 'Reason: ' + esc(reason)),
      tr('fb.result.fail2', null, 'Your content is saved in this browser; nothing was lost.'),
      tr('fb.result.fail3', null, 'Retry, copy the full content, or download the record as JSON.')
    ].join('<br>'), {
      markdown: md,
      record: rec,
      canRetry: true,
      announce: tr('fb.announce.failed', null, 'Submission failed; content saved locally.')
    });
  }

  function postToEndpoint(rec, md) {
    var payload = {
      _subject: '[' + CONFIG.BRAND + ' 反馈] ' + buildTitle(rec),
      type: rec.type,
      country: rec.countryLabel,
      iso3: rec.iso3,
      level: rec.level,
      year: rec.year === '' ? '' : rec.year,
      description: rec.description,
      evidence: rec.evidence,
      screenshot: rec.screenshot,
      contact: rec.contact,
      submitted_at: new Date(rec.createdAt).toISOString(),
      page_url: rec.pageUrl,
      record_id: rec.id,
      markdown: md
    };

    function doFormPost() {
      /* 兜底：部分服务更偏好表单编码 / multipart */
      var fd = new FormData();
      for (var k in payload) {
        if (Object.prototype.hasOwnProperty.call(payload, k)) { fd.append(k, payload[k]); }
      }
      return window.fetch(CONFIG.FORM_ENDPOINT, {
        method: 'POST',
        headers: { 'Accept': 'application/json' },
        body: fd
      });
    }

    return window.fetch(CONFIG.FORM_ENDPOINT, {
      method: 'POST',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function (res) {
      if (res.ok) { return res; }
      /* 4xx/5xx 再试一次表单编码 */
      return doFormPost().then(function (res2) {
        if (res2.ok) { return res2; }
        throw new Error('接收端返回 HTTP ' + res2.status);
      }, function () {
        throw new Error('接收端返回 HTTP ' + res.status);
      });
    });
  }

  function handleSubmit(e) {
    if (e && e.preventDefault) { e.preventDefault(); }

    /* 反垃圾 1：honeypot */
    if (honeypotTripped()) {
      announce(tr('fb.announce.blocked', null, 'Submission blocked: clear the hidden fields and try again.'));
      showResult('error', tr('fb.result.blockedTitle', null, 'Submission blocked'),
        tr('fb.result.blocked', null, 'A hidden form field was filled. Reload and try again; clear the Website/Company fields if your password manager filled them.'), {});
      return;
    }

    var res = validate();
    if (!res.ok) {
      el.errorSummary.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    /* 反垃圾 2：频率限制 */
    var n = recentCount();
    if (n >= CONFIG.RATE_LIMIT_MAX) {
      var issuesBase = configuredGithubBase();
      if (issuesBase) {
        showResult('error', tr('fb.result.rateTitle', null, 'Too many submissions'),
          tr('fb.result.rate', { n: n, max: CONFIG.RATE_LIMIT_MAX, url: esc(issuesBase) },
            'You have submitted ' + n + ' reports in the past hour (limit ' + CONFIG.RATE_LIMIT_MAX + '). Please try again later, or open an issue on <a href="' + issuesBase + '">GitHub</a>.'), {});
      } else {
        showResult('error', tr('fb.result.rateTitle', null, 'Too many submissions'),
          tr('fb.result.rateNoLink', { n: n, max: CONFIG.RATE_LIMIT_MAX },
            'You have submitted ' + n + ' reports in the past hour (limit ' + CONFIG.RATE_LIMIT_MAX + '). Please try again later; your existing reports remain in local history where you can copy or export them.'), {});
      }
      return;
    }

    var rec = buildRecord();
    var md = buildMarkdown(rec);

    /* 【本地留存】先写 localStorage，再谈提交 —— 网络失败也不丢 */
    rec.markdown = md;
    upsertRecord(rec);
    renderHistory();
    lastRecord = rec;
    lastMarkdown = md;

    if (CONFIG.FORM_ENDPOINT) {
      setBusy(true);
      postToEndpoint(rec, md).then(function () {
        setBusy(false);
        rec.status = 'sent';
        rec.markdown = md;
        rec.updatedAt = Date.now();
        upsertRecord(rec);
        renderHistory();
        clearDraft();
        showResult('success', tr('fb.result.sentTitle', null, 'Submitted successfully'),
          tr('fb.result.sent', null, 'Thanks! Your content has been sent to the receiver.') +
          (rec.contact ? tr('fb.result.sentContact', null, ' We will contact you if needed.') :
            tr('fb.result.sentNoContact', { id: esc(rec.id) }, ' (No contact details were provided; record ID: <code>' + esc(rec.id) + '</code>.)')), {
          markdown: md,
          record: rec,
          canRetry: false,
          announce: tr('fb.announce.sent', null, 'Submitted successfully.')
        });
      }, function (err) {
        setBusy(false);
        rec.mode = 'local';
        rec.issueUrl = '';
        rec.error = String(err && err.message ? err.message : err);
        rec.updatedAt = Date.now();
        upsertRecord(rec);
        lastIssueUrl = '';
        /* 方案 B 失败 → 若配置了真实 GitHub 仓库则降级预填；否则保留本地内容 */
        var url = buildIssueUrl(rec, md);
        if (url) {
          rec.mode = 'github-fallback';
          rec.issueUrl = url;
          upsertRecord(rec);
          lastIssueUrl = url;
          showResult('warn', tr('fb.result.warnTitle', null, 'Receiver unavailable — switched to GitHub pre-fill'), [
            tr('fb.result.warn1', { reason: esc(rec.error) }, 'Reason: ' + esc(rec.error)),
            tr('fb.result.warn2', null, 'A pre-filled GitHub issue link has been generated.'),
            tr('fb.result.warn3', null, 'Open the pre-filled GitHub page, review it, and submit the issue.'),
            tr('fb.result.warn4', null, 'Your content is also saved in this browser history.')
          ].join('<br>'), {
            issueUrl: url,
            markdown: md,
            record: rec,
            canConfirm: true,
            canRetry: true,
            announce: tr('fb.announce.warn', null, 'Fell back to the GitHub pre-fill route.')
          });
          openIssueTab(url);
        } else {
          showResult('warn', tr('fb.result.warnLocalTitle', null, 'Receiver unavailable — saved locally'), [
            tr('fb.result.warn1', { reason: esc(rec.error) }, 'Reason: ' + esc(rec.error)),
            tr('fb.result.warnLocal2', null, 'No public feedback repository is configured, so no GitHub link was generated.'),
            tr('fb.result.warnLocal3', null, 'Your content is stored in this browser; use “Copy the full content” to retry or download the JSON record.'),
            tr('fb.result.warn4', null, 'Your content is also saved in this browser history.')
          ].join('<br>'), {
            markdown: md,
            record: rec,
            canRetry: true,
            announce: tr('fb.announce.local', null, 'Saved locally; copy the Markdown or download the JSON record to send it.')
          });
        }
      });
      return;
    }

    /* 方案 A：仅当配置了真实公开仓库时走 GitHub Issues 预填；否则本地保存 */
    var urlA = buildIssueUrl(rec, md);
    if (urlA) {
      rec.issueUrl = urlA;
      rec.markdown = md;
      successGithub(rec, md, urlA);
    } else {
      rec.issueUrl = '';
      rec.markdown = md;
      successLocal(rec, md);
    }
  }

  /* ==========================================================================
   * 11. 历史记录渲染
   * ======================================================================== */
  function statusClass(s) {
    if (s === 'sent' || s === 'confirmed') { return 'fb-chip fb-chip--ok'; }
    if (s === 'failed') { return 'fb-chip fb-chip--bad'; }
    if (s === 'pending') { return 'fb-chip fb-chip--busy'; }
    return 'fb-chip';
  }

  function renderHistory() {
    var log = loadLog();
    var list = el.historyList;
    if (!list) { return; }
    el.historyCount.textContent = String(log.length);

    /* 草稿提示 */
    var draft = readJSON(STORAGE_DRAFT, null);
    if (draft && draft.description && el.draftNote) {
      el.draftNote.hidden = false;
      el.draftNote.textContent = tr('fb.draft.restored', { time: fmtTime(draft.savedAt || Date.now()) },
        'Restored your saved draft from ' + fmtTime(draft.savedAt || Date.now()) + '.');
    }

    if (!log.length) {
      list.innerHTML = '';
      el.historyEmpty.hidden = false;
      return;
    }
    el.historyEmpty.hidden = true;

    var html = '', i;
    for (i = log.length - 1; i >= 0; i--) {
      var r = log[i];
      if (!r) { continue; }
      html += '<li class="fb-hist" data-id="' + esc(r.id) + '">' +
        '<div class="fb-hist__head">' +
        '<span class="' + statusClass(r.status) + '">' + esc(statusLabel(r.status)) + '</span>' +
        '<span class="fb-hist__time">' + esc(fmtTime(r.createdAt)) + '</span>' +
        '</div>' +
        '<div class="fb-hist__title">' + esc(feedbackTypeLabel(r.type)) +
        (r.countryLabel ? ' · ' + esc(r.iso3 && COUNTRY_BY_ISO[r.iso3] ? countryLabel(COUNTRY_BY_ISO[r.iso3]) : r.countryLabel) : '') +
        (r.level ? ' · ' + esc(r.level) : '') +
        (r.year ? ' · ' + esc(String(r.year)) : '') +
        '</div>' +
        '<p class="fb-hist__desc">' + esc(shortText(r.description, 120)) + '</p>' +
        (r.error ? '<p class="fb-hist__err">原因：' + esc(r.error) + '</p>' : '') +
        '<div class="fb-hist__acts">' +
        '<button type="button" class="fb-btn fb-btn--sm" data-act="copy">' + esc(tr('fb.history.act.copy', null, 'Copy content')) + '</button>' +
        '<button type="button" class="fb-btn fb-btn--sm" data-act="fill">' + esc(tr('fb.history.act.fill', null, 'Fill into the form')) + '</button>' +
        (r.issueUrl ? '<a class="fb-btn fb-btn--sm" href="' + esc(r.issueUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(tr('fb.history.act.open', null, 'Open link')) + '</a>' : '') +
        '<button type="button" class="fb-btn fb-btn--sm" data-act="json">' + esc(tr('fb.history.act.json', null, 'Export this one')) + '</button>' +
        '<button type="button" class="fb-btn fb-btn--sm fb-btn--danger" data-act="del">' + esc(tr('fb.history.act.del', null, 'Delete')) + '</button>' +
        '</div></li>';
    }
    list.innerHTML = html;
  }

  function findRecord(id) {
    var log = loadLog();
    for (var i = 0; i < log.length; i++) { if (log[i] && log[i].id === id) { return log[i]; } }
    return null;
  }

  function markdownOf(rec) {
    return rec.markdown || buildMarkdown(rec);
  }

  function onHistoryClick(e) {
    var btn = e.target;
    while (btn && btn.tagName !== 'BUTTON') { btn = btn.parentNode; }
    if (!btn) { return; }
    var li = btn;
    while (li && li.getAttribute && !li.getAttribute('data-id')) { li = li.parentNode; }
    if (!li || !li.getAttribute) { return; }
    var id = li.getAttribute('data-id');
    var rec = findRecord(id);
    if (!rec) { return; }
    var act = btn.getAttribute('data-act');

    if (act === 'copy') {
      copyText(markdownOf(rec), function () { toast(tr('fb.toast.copied', null, 'Copied to the clipboard')); }, function () {
        toast(tr('fb.toast.copyFail', null, 'Copy failed — select and copy the text manually.'));
      });
    } else if (act === 'fill') {
      fillForm(rec);
      toast(tr('fb.toast.filled', null, 'Filled back into the form'));
      window.scrollTo({ top: 0, behavior: 'smooth' });
      var d = $('fb-desc');
      if (d) { d.focus(); }
    } else if (act === 'json') {
      download('gtamap-feedback-' + rec.id + '.json', JSON.stringify(rec, null, 2));
    } else if (act === 'del') {
      if (window.confirm(tr('fb.confirm.delete', null, 'Delete this local record? This cannot be undone.'))) {
        removeRecord(id);
        renderHistory();
        toast(tr('fb.toast.deleted', null, 'Deleted 1 record'));
      }
    }
  }

  function fillForm(rec) {
    if (!rec) { return; }
    var radios = document.getElementsByName('fb-type'), i;
    for (i = 0; i < radios.length; i++) { radios[i].checked = (radios[i].value === rec.type); }
    el.country.value = rec.countryRaw || rec.countryLabel || '';
    el.level.value = rec.level || '';
    el.year.value = rec.year === '' || rec.year === undefined ? '' : rec.year;
    el.desc.value = rec.description || '';
    el.evidence.value = rec.evidence || '';
    el.screenshot.value = rec.screenshot || '';
    el.contact.value = rec.contact || '';
    updateCount();
    updateCountryMatch();
    saveDraftSoon();
  }

  /* ==========================================================================
   * 12. 草稿自动保存
   * ======================================================================== */
  var draftTimer = null;

  function collectForm() {
    return {
      savedAt: Date.now(),
      type: getRadio('fb-type'),
      country: val('fb-country'),
      level: val('fb-level'),
      year: val('fb-year'),
      description: val('fb-desc'),
      evidence: val('fb-evidence'),
      screenshot: val('fb-screenshot'),
      contact: val('fb-contact')
    };
  }

  function hasContent(d) {
    return !!(d.type || d.country || d.level || d.year || d.description || d.evidence || d.screenshot || d.contact);
  }

  function saveDraftSoon() {
    if (draftTimer) { window.clearTimeout(draftTimer); }
    draftTimer = window.setTimeout(function () {
      var d = collectForm();
      if (hasContent(d)) { writeJSON(STORAGE_DRAFT, d); }
      else { if (storageOK) { try { window.localStorage.removeItem(STORAGE_DRAFT); } catch (e2) { /* ignore */ } } }
    }, 600);
  }

  function clearDraft() {
    if (storageOK) { try { window.localStorage.removeItem(STORAGE_DRAFT); } catch (e) { /* ignore */ } }
    if (el.draftNote) { el.draftNote.hidden = true; }
  }

  function restoreDraft() {
    var d = readJSON(STORAGE_DRAFT, null);
    if (!d || !hasContent(d)) { return; }
    var radios = document.getElementsByName('fb-type'), i;
    for (i = 0; i < radios.length; i++) { radios[i].checked = (radios[i].value === d.type); }
    el.country.value = d.country || '';
    el.level.value = d.level || '';
    el.year.value = d.year || '';
    el.desc.value = d.description || '';
    el.evidence.value = d.evidence || '';
    el.screenshot.value = d.screenshot || '';
    el.contact.value = d.contact || '';
    updateCount();
    updateCountryMatch();
    if (el.draftNote && (d.description || d.country)) {
      el.draftNote.hidden = false;
      el.draftNote.innerHTML = esc(tr('fb.draft.restored', { time: fmtTime(d.savedAt || Date.now()) },
        'Restored your saved draft from ' + fmtTime(d.savedAt || Date.now()) + '.')) +
        ' <button type="button" class="fb-btn fb-btn--link" id="fb-draft-discard">' +
        esc(tr('fb.draft.discard', null, 'Discard the draft and clear')) + '</button>';
      var btn = $('fb-draft-discard');
      if (btn) {
        btn.addEventListener('click', function () {
          clearDraft();
          el.form.reset();
          updateCount();
          updateCountryMatch();
          el.draftNote.hidden = true;
          toast(tr('fb.toast.draftCleared', null, 'Form and draft cleared'));
        });
      }
    }
  }

  /* ==========================================================================
   * 13. 历史工具栏
   * ======================================================================== */
  function exportAll() {
    var log = loadLog();
    if (!log.length) { toast(tr('fb.toast.noRecords', null, 'There is nothing to export yet.')); return; }
    var payload = {
      exported_at: new Date().toISOString(),
      site: CONFIG.BRAND,
      page: location.href,
      count: log.length,
      records: log
    };
    var d = new Date();
    download('gtamap-feedback-' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) +
      '-' + pad2(d.getHours()) + pad2(d.getMinutes()) + '.json', JSON.stringify(payload, null, 2));
    announce(tr('fb.toast.exported', { n: log.length }, 'Exported ' + log.length + ' record(s).'));
  }

  function copyAll() {
    var log = loadLog();
    if (!log.length) { toast(tr('fb.toast.noRecordsCopy', null, 'There is nothing to copy yet.')); return; }
    var parts = [], i;
    for (i = log.length - 1; i >= 0; i--) {
      parts.push('<!-- Record ' + (i + 1) + ' / status: ' + statusLabel(log[i].status) + ' -->');
      parts.push(markdownOf(log[i]));
      parts.push('');
    }
    copyText(parts.join('\n'), function () { toast(tr('fb.toast.copiedAll', { n: log.length }, 'Copied ' + log.length + ' record(s).')); },
      function () { toast(tr('fb.toast.copyAllFail', null, 'Copy failed; please use Export JSON.')); });
  }

  function clearAll() {
    var log = loadLog();
    if (!log.length) { toast(tr('fb.toast.historyEmpty', null, 'History is already empty.')); return; }
    if (!window.confirm(tr('fb.confirm.clearAll', { n: log.length }, 'Clear all ' + log.length + ' feedback records? This cannot be undone.'))) { return; }
    writeJSON(STORAGE_LOG, []);
    renderHistory();
    toast(tr('fb.toast.cleared', null, 'History cleared'));
  }

  /* ==========================================================================
   * 14. 其他交互
   * ======================================================================== */
  function updateCount() {
    var n = val('fb-desc').length;
    var num = $('fb-desc-count-num');
    if (num) { num.textContent = String(n); }
    var unit = $('fb-desc-count-unit');
    if (unit) unit.textContent = tr('fb.counter.unit', { n: n }, n + ' characters');
    var min = $('fb-desc-count-min');
    if (min) min.textContent = tr('fb.counter.min', { min: CONFIG.MIN_DESC_LEN }, ' (at least ' + CONFIG.MIN_DESC_LEN + ' characters)');
    var wrap = $('fb-desc-count');
    if (wrap) {
      wrap.className = 'fb-counter' + (n > 0 && n < CONFIG.MIN_DESC_LEN ? ' is-short' : (n >= CONFIG.MIN_DESC_LEN ? ' is-ok' : ''));
    }
  }

  function toasts() {
    var box = document.createElement('div');
    box.className = 'fb-toast';
    box.setAttribute('role', 'status');
    box.setAttribute('aria-live', 'polite');
    document.body.appendChild(box);
    var timer = null;
    toastFn = function (msg) {
      box.textContent = msg;
      box.className = 'fb-toast is-on';
      announce(msg);
      if (timer) { window.clearTimeout(timer); }
      timer = window.setTimeout(function () { box.className = 'fb-toast'; }, 2600);
    };
  }

  function bindEvents() {
    el.form.addEventListener('submit', handleSubmit);

    el.form.addEventListener('input', function (e) {
      var t = e.target;
      if (!t || !t.id) { return; }
      if (t.id === 'fb-desc') { updateCount(); }
      if (t.id === 'fb-country') { updateCountryMatch(); }
      /* 边打字边存草稿（防抖），保证任何情况下内容都不丢 */
      if (t.id !== 'fb-captcha' && t.id !== 'fb-website' && t.id !== 'fb-company') { saveDraftSoon(); }
    });
    el.form.addEventListener('change', function (e) {
      var t = e.target;
      if (t && (t.name === 'fb-type' || t.id === 'fb-captcha')) { /* 类型改变时清掉旧错误 */ }
      if (t && t.id === 'fb-captcha') { var m = $('fb-error-captcha'); if (m) { m.hidden = true; } }
      saveDraftSoon();
    });

    el.reset.addEventListener('click', function () {
      if (!window.confirm(tr('fb.confirm.reset', null, 'Clear the current form? Saved history is not affected.'))) { return; }
      el.form.reset();
      newCaptcha();
      clearErrors();
      clearDraft();
      hideResult();
      updateCount();
      updateCountryMatch();
      toast(tr('fb.toast.formCleared', null, 'Form cleared'));
    });

    el.captchaRefresh.addEventListener('click', function () { newCaptcha(); $('fb-captcha').focus(); });

    el.historyExport.addEventListener('click', exportAll);
    el.historyCopy.addEventListener('click', copyAll);
    el.historyClear.addEventListener('click', clearAll);
    el.historyList.addEventListener('click', onHistoryClick);

    /* 结果面板按钮 */
    el.copyMd.addEventListener('click', function () {
      var ta = el.resultMarkdown;
      copyText(ta.value, function () { toast(tr('fb.toast.mdCopied', null, 'Full content copied to the clipboard')); },
        function () { selectAll(ta); toast(tr('fb.toast.mdCopyFail', null, 'Automatic copy failed; the text is selected. Press Ctrl/Cmd+C.')); });
    });
    el.downloadOne.addEventListener('click', function () {
      if (!lastRecord) { return; }
      download('gtamap-feedback-' + lastRecord.id + '.json', JSON.stringify(lastRecord, null, 2));
    });
    el.confirmSent.addEventListener('click', function () {
      var log = loadLog(), target = null, i;
      for (i = log.length - 1; i >= 0; i--) {
        if (log[i] && (log[i].status === 'issue_opened')) { target = log[i]; break; }
      }
      if (!target) { toast(tr('fb.toast.noPending', null, 'No record is waiting for confirmation.')); return; }
      target.status = 'confirmed';
      target.updatedAt = Date.now();
      upsertRecord(target);
      renderHistory();
      showResult('success', tr('fb.result.confirmedTitle', null, 'Marked as submitted'),
        tr('fb.result.confirmed', null, 'Thank you! This report is marked as submitted.<br>You can add more information by commenting on the same issue.'), {
        markdown: markdownOf(target),
        record: target,
        announce: tr('fb.announce.confirmed', null, 'Marked as submitted.')
      });
    });
    el.retry.addEventListener('click', function () {
      handleSubmit(null);
    });

    /* 离开页面时保存草稿 */
    window.addEventListener('beforeunload', function () {
      var d = collectForm();
      if (hasContent(d)) { writeJSON(STORAGE_DRAFT, d); }
    });

    /* 快捷键：Ctrl/Cmd + Enter 提交 */
    el.desc.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        handleSubmit(null);
      }
    });
  }

  /* ==========================================================================
   * 15. 初始化
   * ======================================================================== */
  function init() {
    el.form = $('feedback-form');
    if (!el.form) { return; }

    el.result = $('fb-result');
    el.resultTitle = $('fb-result-title');
    el.resultText = $('fb-result-text');
    el.resultMarkdown = $('fb-result-markdown');
    el.resultDetails = $('fb-result-details');
    el.issueLink = $('fb-issue-link');
    el.copyMd = $('fb-copy-md');
    el.downloadOne = $('fb-download-one');
    el.confirmSent = $('fb-confirm-sent');
    el.retry = $('fb-retry');

    el.errorSummary = $('fb-error-summary');
    el.errorSummaryList = $('fb-error-summary-list');
    el.draftNote = $('fb-draft-note');

    el.country = $('fb-country');
    el.countryMenu = $('fb-country-menu');
    el.countryMatch = $('fb-country-match');
    el.level = $('fb-level');
    el.year = $('fb-year');
    el.desc = $('fb-desc');
    el.evidence = $('fb-evidence');
    el.screenshot = $('fb-screenshot');
    el.contact = $('fb-contact');
    el.consent = $('fb-consent');
    el.captcha = $('fb-captcha');
    el.captchaQ = $('fb-captcha-q');
    el.captchaRefresh = $('fb-captcha-refresh');
    el.submit = $('fb-submit');
    el.reset = $('fb-reset');

    el.historyList = $('fb-history-list');
    el.historyCount = $('fb-history-count');
    el.historyEmpty = $('fb-history-empty');
    el.historyExport = $('fb-history-export');
    el.historyCopy = $('fb-history-copy');
    el.historyClear = $('fb-history-clear');

    toasts();
    newCaptcha();
    if (el.countryMenu) { initCountryPicker(); }
    restoreDraft();
    bindEvents();
    renderHistory();
    updateCount();

    function updateModeNote() {
      var note = $('fb-mode-note');
      if (!note) return;
      note.textContent = CONFIG.FORM_ENDPOINT
        ? tr('fb.mode.endpoint', null, 'Submission mode: configured form endpoint')
        : (configuredGithubBase()
          ? tr('fb.mode.github', null, 'Submission mode: GitHub issue pre-fill; submit once on GitHub to finish.')
          : tr('fb.mode.local', null, 'Submission mode: saved locally in this browser; copy the Markdown or download JSON to send it.'));
    }
    updateModeNote();
    document.addEventListener('gtamap:langchange', function () {
      if (el.country) {
        var matched = resolveCountry(el.country.value);
        if (matched.matched) el.country.value = matched.label;
      }
      updateCount();
      updateCountryMatch();
      renderHistory();
      updateModeNote();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
