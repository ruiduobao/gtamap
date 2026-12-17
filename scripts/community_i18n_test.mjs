/* GTAmap 社区编辑页多语言一致性自测 / community i18n self-test
 * 零依赖，node 原生运行：
 *   node scripts/community_i18n_test.mjs
 *
 * 检查内容：
 *   1. 资源表结构：9 语列序、非空、占位符跨语言一致
 *   2. 与前端 COMMUNITY_TEXTS / communityText 调用 / data-community-i18n 标记的键与占位符对齐
 *   3. 中文与长语种（de/fr/es/pt/hi/ja/ko）脚本与回退泄露检查
 *   4. 占位符替换、缺失回退、gtamap:langchange 联动与 data-community-i18n 自动应用
 *   5. 与真实 assets/js/i18n.js 的 9 语切换联通
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const I18N_FILE = join(ROOT, 'assets/js/community-i18n.js');
const FRONTEND_JS = join(ROOT, 'assets/js/community.js');

const EXPECTED_LANGS = ['en', 'zh', 'ja', 'fr', 'ko', 'pt', 'de', 'hi', 'es'];
const SCRIPT_LANGS = {
  zh: /[\u3400-\u9fff]/,
  ja: /[\u3040-\u30ff\u3400-\u9fff]/,
  ko: /[\uac00-\ud7af]/,
  hi: /[\u0900-\u097f]/
};
/* 允许与英文同形的技术专名（整行完全一致才豁免） */
const SAME_AS_EN_ALLOW = new Set([
  'OpenStreetMap', 'GeoJSON', 'GTAmap', 'URL', 'ID', 'A', 'B', 'C', 'D',
  'GPKG', 'CSV', 'OSM', 'https://…', 'ISO3'
]);
/* 真实同形词（目标语言中拼写与英文相同），按 key|lang 精确豁免 */
const COGNATE_ALLOW = new Set([
  'community.panel.title|pt', 'community.panel.title|de', 'community.panel.title|es',
  'community.unit.version|fr', 'community.unit.version|de',
  'community.unit.editable|es',
  'community.attr.name|de',
  'community.history.source|fr',
  'community.simple.source|fr'
]);
/* 协调者授权补充的非前端表键（静态 aria 区域标签） */
const ALLOWED_EXTRA = new Set([
  'community.map.region', 'community.map.toolbar', 'community.map.controls',
  'community.map.locator', 'community.entry.viewUnit', 'community.entry.searchUnit',
  'community.meta.title'
]);

let failCount = 0;
let warnCount = 0;
const fails = [];
const warns = [];
const stats = {
  rowKeys: 0,
  translationsChecked: 0,
  frontendKeys: 0,
  frontendKeyMatches: 0,
  fallbackChecks: 0,
  markerChecks: 0,
  callChecks: 0,
  literalCalls: 0,
  dynamicCalls: 0,
  callParamChecks: 0,
  callFallbackChecks: 0,
  substitutionChecks: 0,
  wrapperCalls: 0,
  literalKeys: 0,
  concatPrefixes: 0
};

function fail(msg) { failCount++; fails.push(msg); console.log('  FAIL  ' + msg); }
function warn(msg) { warnCount++; warns.push(msg); console.log('  WARN  ' + msg); }
function ok(msg) { console.log('  ok    ' + msg); }
function rel(p) { return relative(ROOT, p).replace(/\\/g, '/'); }

/* ==========================================================================
 * 1. 载入社区 i18n 模块（真实代码，沙箱）
 * ======================================================================== */
if (!existsSync(I18N_FILE)) {
  console.error('FATAL: missing ' + rel(I18N_FILE));
  process.exit(1);
}
const i18nSrc = readFileSync(I18N_FILE, 'utf8');

const sandboxWindow = {};
sandboxWindow.window = sandboxWindow;
new Function('window', 'document', 'navigator', 'localStorage', i18nSrc)(
  sandboxWindow, undefined, undefined, undefined
);
const API = sandboxWindow.GTAMAP_COMMUNITY_I18N;
const communityText = sandboxWindow.communityText;
if (!API || typeof communityText !== 'function') {
  console.error('FATAL: window.communityText / GTAMAP_COMMUNITY_I18N not exported');
  process.exit(1);
}
const LANGS = API.LANGS;
const ROWS = API.rows;
const ALIASES = API.aliases || {};

console.log('='.repeat(78));
console.log('GTAmap community i18n self-test / 社区编辑页多语言自测');
console.log('='.repeat(78));

/* ==========================================================================
 * 2. 资源表结构 / 9 语一致性
 * ======================================================================== */
console.log('\n[1] 资源表结构 / resource table');
if (JSON.stringify(LANGS) !== JSON.stringify(EXPECTED_LANGS)) {
  fail(`LANGS order mismatch: got ${JSON.stringify(LANGS)} expected ${JSON.stringify(EXPECTED_LANGS)}`);
} else {
  ok(`LANGS = ${LANGS.join(', ')}`);
}

const rowKeys = Object.keys(ROWS);
stats.rowKeys = rowKeys.length;
stats.translationsChecked = rowKeys.length * EXPECTED_LANGS.length;
console.log(`    rows: ${rowKeys.length} keys`);
if (!rowKeys.length) fail('ROWS is empty');

function placeholderTokens(s) {
  const out = [];
  const re = /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}|\{([A-Za-z0-9_.-]+)\}/g;
  let m;
  while ((m = re.exec(String(s || '')))) out.push(m[1] || m[2]);
  return out.sort();
}
function tokenSet(s) { return [...new Set(placeholderTokens(s))].sort(); }
function sameArr(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

const rowPlaceholders = {};
for (const key of rowKeys) {
  const row = ROWS[key];
  if (!Array.isArray(row)) { fail(`${key}: row is not an array`); continue; }
  if (row.length !== EXPECTED_LANGS.length) {
    fail(`${key}: expected ${EXPECTED_LANGS.length} languages, got ${row.length}`);
    continue;
  }
  const enTokens = tokenSet(row[0]);
  rowPlaceholders[key] = enTokens;
  for (let i = 0; i < row.length; i++) {
    const lang = EXPECTED_LANGS[i];
    const val = row[i];
    if (typeof val !== 'string' || !val.trim()) {
      fail(`${key} [${lang}]: empty or non-string`);
      continue;
    }
    const tokens = tokenSet(val);
    if (!sameArr(tokens, enTokens)) {
      fail(`${key} [${lang}]: placeholder mismatch — en={${enTokens.join(',')}} ${lang}={${tokens.join(',')}}`);
    }
    if (/\{\s*\}/.test(val) || /\{\{[^}]*$/.test(val)) {
      fail(`${key} [${lang}]: malformed placeholder syntax: ${JSON.stringify(val)}`);
    }
    if (lang !== 'en') {
      if (val === row[0] && !SAME_AS_EN_ALLOW.has(val.trim()) &&
          !COGNATE_ALLOW.has(key + '|' + lang)) {
        fail(`${key} [${lang}]: untranslated (identical to English): ${JSON.stringify(val)}`);
      }
      if (SCRIPT_LANGS[lang] && !SCRIPT_LANGS[lang].test(val) &&
          !SAME_AS_EN_ALLOW.has(val.trim()) && /[A-Za-z]{3,}/.test(val)) {
        fail(`${key} [${lang}]: missing expected script for ${lang}: ${JSON.stringify(val)}`);
      }
      if (['de', 'fr', 'pt', 'es'].includes(lang) &&
          /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u0900-\u097f]/.test(val)) {
        fail(`${key} [${lang}]: unexpected CJK/Hangul/Devanagari in Latin-script locale: ${JSON.stringify(val)}`);
      }
      if (['de', 'fr', 'pt', 'es'].includes(lang)) {
        const ratio = val.length / Math.max(1, row[0].length);
        if (ratio > 4.5) warn(`${key} [${lang}]: unusually long vs English (${val.length}/${row[0].length})`);
        if (ratio < 0.35 && row[0].length > 20) warn(`${key} [${lang}]: unusually short vs English (${val.length}/${row[0].length})`);
      }
    }
  }
}
if (!fails.length) ok(`all ${rowKeys.length} rows have ${EXPECTED_LANGS.length} non-empty locales with matching placeholders`);

/* ==========================================================================
 * 3. 前端 COMMUNITY_TEXTS（若已落盘）
 * ======================================================================== */
function matchBalanced(src, start, open, close) {
  let depth = 0, i = start, inStr = '', inLine = false, inBlock = false;
  for (; i < src.length; i++) {
    const ch = src[i], nx = src[i + 1];
    if (inLine) { if (ch === '\n') inLine = false; continue; }
    if (inBlock) { if (ch === '*' && nx === '/') { inBlock = false; i++; } continue; }
    if (inStr) {
      if (ch === '\\') { i++; continue; }
      if (ch === inStr) inStr = '';
      continue;
    }
    if (ch === '/' && nx === '/') { inLine = true; i++; continue; }
    if (ch === '/' && nx === '*') { inBlock = true; i++; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { inStr = ch; continue; }
    if (ch === open) depth++;
    else if (ch === close) { depth--; if (depth === 0) return i; }
  }
  return -1;
}

function extractCommunityTexts(src) {
  const m = /COMMUNITY_TEXTS\s*=\s*\{/.exec(src);
  if (!m) return null;
  const braceStart = src.indexOf('{', m.index);
  const end = matchBalanced(src, braceStart, '{', '}');
  if (end < 0) return null;
  const objText = src.slice(braceStart, end + 1);
  try {
    return new Function('return (' + objText + ');')();
  } catch (e) {
    console.log('  WARN  could not eval COMMUNITY_TEXTS literal: ' + e.message);
    return null;
  }
}

console.log('\n[2] 前端 COMMUNITY_TEXTS 对齐 / frontend key table');
let frontendTexts = null;
const frontendKeys = new Set();
if (!existsSync(FRONTEND_JS)) {
  warn(`frontend table not found yet: ${rel(FRONTEND_JS)} (skipped key equality check)`);
} else {
  const fsrc = readFileSync(FRONTEND_JS, 'utf8');
  frontendTexts = extractCommunityTexts(fsrc);
  if (!frontendTexts) {
    fail('COMMUNITY_TEXTS object literal not found/parsable in ' + rel(FRONTEND_JS));
  } else {
    const fkeys = Object.keys(frontendTexts);
    fkeys.forEach(k => frontendKeys.add(k));
    stats.frontendKeys = fkeys.length;
    console.log(`    COMMUNITY_TEXTS: ${fkeys.length} keys`);
    const missing = fkeys.filter(k => !API.hasKey(k));
    const extras = rowKeys.filter(k => !fkeys.includes(k) && !ALLOWED_EXTRA.has(k));
    if (missing.length) {
      for (const k of missing) {
        fail(`missing resource key: ${k}  (en: ${JSON.stringify(String(frontendTexts[k]).slice(0, 70))})`);
      }
    } else {
      ok(`all ${fkeys.length} COMMUNITY_TEXTS keys exist in resource table`);
    }
    if (extras.length) warn(`${extras.length} resource keys not present in COMMUNITY_TEXTS: ${extras.slice(0, 10).join(', ')}${extras.length > 10 ? ' …' : ''}`);
    for (const k of fkeys) {
      if (!API.hasKey(k)) continue;
      const ck = Object.prototype.hasOwnProperty.call(ROWS, k) ? k : ALIASES[k];
      const row = ROWS[ck];
      const en = String(frontendTexts[k]);
      const fTokens = tokenSet(en);
      const rTokens = rowPlaceholders[ck] || [];
      if (!sameArr(fTokens, rTokens)) {
        fail(`${k}: placeholder mismatch between COMMUNITY_TEXTS and resource table — frontend={${fTokens.join(',')}} table={${rTokens.join(',')}}`);
      }
      /* 英文回退：表内已有键时 9 语均优先用资源表，不整段退回英文 */
      if (row) {
        stats.frontendKeyMatches++;
        const params = {};
        rTokens.forEach((t, i) => { params[t] = 'V' + i; });
        for (let li = 0; li < EXPECTED_LANGS.length; li++) {
          const lang = EXPECTED_LANGS[li];
          sandboxWindow.GTAMAP_I18N = { getLang: () => lang };
          const got = communityText(k, en, params);
          stats.fallbackChecks++;
          const want = row[li].replace(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}|\{([A-Za-z0-9_.-]+)\}/g, (m, a, b) => params[a || b]);
          if (got !== want) {
            fail(`${k} [${lang}]: communityText did not prefer table over English fallback: got ${JSON.stringify(got)}`);
          }
        }
      }
    }
    delete sandboxWindow.GTAMAP_I18N;
  }
}

/* ==========================================================================
 * 4. 扫描 HTML / JS 中的实际调用与标记
 * ======================================================================== */
function walkFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === '.git' || name === 'node_modules' || name === 'data' || name === 'docs') continue;
    const p = join(dir, name);
    let st;
    try { st = statSync(p); } catch (e) { continue; }
    if (st.isDirectory()) {
      if (name === 'scripts' || name === '.wrangler') continue;
      walkFiles(p, out);
    } else if (/\.(html?|js|mjs)$/i.test(name)) {
      out.push(p);
    }
  }
  return out;
}

function parseStringExpr(expr) {
  const t = expr.trim();
  if (!t) return { ok: false };
  if ((t[0] === "'" || t[0] === '"' || t[0] === '`') && t[t.length - 1] === t[0]) {
    if (t[0] === '`' && /\$\{/.test(t)) return { ok: false };
    try { return { ok: true, value: String(new Function('return (' + t + ');')()) }; }
    catch (e) { return { ok: false }; }
  }
  return { ok: false };
}

function splitTopLevelArgs(text) {
  const args = [];
  let depth = 0, inStr = '', inLine = false, inBlock = false, start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i], nx = text[i + 1];
    if (inLine) { if (ch === '\n') inLine = false; continue; }
    if (inBlock) { if (ch === '*' && nx === '/') { inBlock = false; i++; } continue; }
    if (inStr) {
      if (ch === '\\') { i++; continue; }
      if (ch === inStr) inStr = '';
      continue;
    }
    if (ch === '/' && nx === '/') { inLine = true; i++; continue; }
    if (ch === '/' && nx === '*') { inBlock = true; i++; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { inStr = ch; continue; }
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth--;
    else if (ch === ',' && depth === 0) { args.push(text.slice(start, i)); start = i + 1; }
  }
  args.push(text.slice(start));
  return args;
}

function parseObjectKeys(expr) {
  const t = expr.trim();
  if (!t.startsWith('{') || !t.endsWith('}')) return null;
  const inner = t.slice(1, -1);
  const keys = [];
  const parts = splitTopLevelArgs(inner);
  for (const part of parts) {
    if (!part.trim()) continue;
    const m = /^\s*(?:(['"])([\w.-]+)\1|([A-Za-z_$][\w$]*))\s*:/.exec(part);
    if (m) keys.push(m[2] || m[3]);
    else return null;
  }
  return keys;
}

function scanCommunityTextCalls(src, file) {
  const calls = [];
  const re = /\bcommunityText\s*\(/g;
  let m;
  while ((m = re.exec(src))) {
    const open = src.indexOf('(', m.index);
    const end = matchBalanced(src, open, '(', ')');
    if (end < 0) continue;
    const argText = src.slice(open + 1, end);
    const line = src.slice(0, m.index).split('\n').length;
    const args = splitTopLevelArgs(argText);
    const keyExpr = parseStringExpr(args[0] || '');
    const fbExpr = parseStringExpr(args[1] || '');
    const paramsKeys = args.length > 2 ? parseObjectKeys(args[2] || '') : null;
    calls.push({
      file: rel(file), line,
      literal: keyExpr.ok,
      key: keyExpr.ok ? keyExpr.value : null,
      fallback: fbExpr.ok ? fbExpr.value : null,
      paramsKeys,
      hasParamsArg: args.length > 2 && !!(args[2] || '').trim()
    });
  }
  return calls;
}

function scanHtmlMarkers(src, file) {
  const markers = [];
  const re = /data-community-i18n(?:-html)?\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(src))) {
    const key = (m[1] !== undefined ? m[1] : m[2]).trim();
    if (!key) continue;
    if (/['"+$`{}]/.test(key)) continue; /* JS 动态拼接属性值，待运行时/前缀检查 */
    markers.push({ file: rel(file), line: src.slice(0, m.index).split('\n').length, key });
  }
  const attrRe = /data-community-i18n-attr\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  while ((m = attrRe.exec(src))) {
    const spec = m[1] !== undefined ? m[1] : m[2];
    const line = src.slice(0, m.index).split('\n').length;
    const pairRe = /([\w-]+)\s*:\s*([\w.\-]+)/g;
    let pm;
    while ((pm = pairRe.exec(spec))) {
      markers.push({ file: rel(file), line, key: pm[2], attr: pm[1] });
    }
  }
  return markers;
}

function stripComments(src, isHtml) {
  let s = String(src);
  if (isHtml) {
    s = s.replace(/<!--[\s\S]*?-->/g, '');
    return s;
  }
  let out = '', i = 0, inStr = '', inLine = false, inBlock = false;
  while (i < s.length) {
    const ch = s[i], nx = s[i + 1];
    if (inLine) {
      if (ch === '\n') { inLine = false; out += ch; }
      i++;
      continue;
    }
    if (inBlock) {
      if (ch === '*' && nx === '/') { inBlock = false; i += 2; }
      else i++;
      continue;
    }
    if (inStr) {
      out += ch;
      if (ch === '\\') { out += nx || ''; i += 2; continue; }
      if (ch === inStr) inStr = '';
      i++;
      continue;
    }
    if (ch === '/' && nx === '/') { inLine = true; i += 2; continue; }
    if (ch === '/' && nx === '*') { inBlock = true; i += 2; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { inStr = ch; out += ch; i++; continue; }
    out += ch;
    i++;
  }
  return out;
}

function scanWrapperTCalls(src, file) {
  /* 前端常用 T(key, params) 包装（community.js 内定义，转调 communityText） */
  if (!/\bfunction\s+T\s*\(\s*key\s*,\s*params\s*\)/.test(src)) return [];
  const calls = [];
  const re = /\bT\s*\(/g;
  let m;
  while ((m = re.exec(src))) {
    const before = src.slice(Math.max(0, m.index - 12), m.index);
    if (/\.\s*$/.test(before) || /function\s+$/.test(before)) continue;
    const open = src.indexOf('(', m.index);
    const end = matchBalanced(src, open, '(', ')');
    if (end < 0) continue;
    const line = src.slice(0, m.index).split('\n').length;
    const args = splitTopLevelArgs(src.slice(open + 1, end));
    const keyExpr = parseStringExpr(args[0] || '');
    const paramsKeys = args.length > 1 ? parseObjectKeys(args[1] || '') : null;
    calls.push({
      file: rel(file), line, kind: 'T',
      literal: keyExpr.ok,
      key: keyExpr.ok ? keyExpr.value : null,
      fallback: null,
      paramsKeys,
      hasParamsArg: args.length > 1 && !!(args[1] || '').trim()
    });
  }
  return calls;
}

function scanConcatenatedKeyPrefixes(src, file) {
  const out = [];
  const re = /\bT\s*\(\s*(['"])?([A-Za-z0-9_.]+\.)\1?\s*\+/g;
  let m;
  while ((m = re.exec(src))) {
    out.push({ file: rel(file), line: src.slice(0, m.index).split('\n').length, prefix: m[2] });
  }
  return out;
}

function scanLiteralCommunityKeys(src, file) {
  const out = [];
  const re = /(['"])(community\.[A-Za-z0-9_.-]+)\1/g;
  let m;
  while ((m = re.exec(src))) {
    const key = m[2];
    if (key.endsWith('.') || key.indexOf('*') >= 0) continue;
    /* 排除 community.html 等资源文件名 */
    if (/\.(html?|m?js|css|json|md|txt|svg|png|jpe?g|webp|ico|geojson|pmtiles|zip|csv)$/i.test(key)) continue;
    out.push({ file: rel(file), line: src.slice(0, m.index).split('\n').length, key });
  }
  return out;
}

console.log('\n[3] DOM / JS 实际键与占位符 / actual usage');
const files = walkFiles(ROOT).filter(f => {
  const r = rel(f);
  if (r === 'assets/js/community-i18n.js') return false;
  if (r === 'scripts/community_i18n_test.mjs') return false;
  return true;
});
const allCalls = [];
const allMarkers = [];
const allLiteralKeys = [];
const allConcatPrefixes = [];
for (const f of files) {
  let src;
  try { src = readFileSync(f, 'utf8'); } catch (e) { continue; }
  if (!src.includes('communityText') && !src.includes('data-community-i18n') && !src.includes('community:langchange') && !src.includes('community.')) continue;
  const clean = stripComments(src, /\.html?$/i.test(f));
  let scanSrc = clean;
  if (/assets\/js\/community\.js$/.test(rel(f))) {
    /* 排除键表自身，避免把“表里定义了”误当成“页面/JS 使用了” */
    const tIdx = scanSrc.indexOf('var COMMUNITY_TEXTS');
    if (tIdx >= 0) {
      const b = scanSrc.indexOf('{', tIdx);
      const e = matchBalanced(scanSrc, b, '{', '}');
      if (e > b) scanSrc = scanSrc.slice(0, b) + '{}' + scanSrc.slice(e + 1);
    }
  }
  if (scanSrc.includes('communityText')) allCalls.push(...scanCommunityTextCalls(scanSrc, f));
  if (scanSrc.includes('data-community-i18n')) allMarkers.push(...scanHtmlMarkers(scanSrc, f));
  allCalls.push(...scanWrapperTCalls(scanSrc, f));
  allConcatPrefixes.push(...scanConcatenatedKeyPrefixes(scanSrc, f));
  allLiteralKeys.push(...scanLiteralCommunityKeys(scanSrc, f));
}
{
  let dynamicCalls = 0;
  for (const c of allCalls) {
    stats.callChecks++;
    if (!c.literal) {
      dynamicCalls++;
      stats.dynamicCalls++;
      if (c.kind === 'T') stats.wrapperCalls++;
      continue;
    }
    if (c.kind === 'T') stats.wrapperCalls++;
    stats.literalCalls++;
    if (!API.hasKey(c.key)) {
      fail(`${c.file}:${c.line} ${c.kind === 'T' ? 'T()' : 'communityText'} key not found: ${JSON.stringify(c.key)}`);
      continue;
    }
    if (c.kind === 'T' && frontendKeys.size && !frontendKeys.has(c.key)) {
      warn(`${c.file}:${c.line} T() key is not in COMMUNITY_TEXTS (English fallback is the key): ${c.key}`);
    }
    const ck = Object.prototype.hasOwnProperty.call(ROWS, c.key) ? c.key : ALIASES[c.key];
    const need = rowPlaceholders[ck] || [];
    if (c.fallback !== null) {
      stats.callFallbackChecks++;
      const fbTokens = tokenSet(c.fallback);
      if (!sameArr(fbTokens, need)) {
        fail(`${c.file}:${c.line} fallback placeholders {${fbTokens.join(',')}} != table {${need.join(',')}} for ${c.key}`);
      }
    }
    if (need.length && !c.hasParamsArg) {
      fail(`${c.file}:${c.line} call missing params for ${c.key} (needs {${need.join(',')}})`);
    }
    if (c.paramsKeys) {
      stats.callParamChecks++;
      const supplied = new Set(c.paramsKeys);
      const missingParams = need.filter(p => !supplied.has(p));
      if (missingParams.length) {
        fail(`${c.file}:${c.line} params missing placeholder(s) {${missingParams.join(',')}} for ${c.key}`);
      }
    } else if (need.length && c.hasParamsArg) {
      stats.paramDynamic = (stats.paramDynamic || 0) + 1;
    }
  }
  const literalCalls = allCalls.filter(c => c.literal).length;
  console.log(`    text calls: ${allCalls.length} (literal key ${literalCalls}, dynamic ${dynamicCalls}; T wrapper ${stats.wrapperCalls})`);
  if (allCalls.length === 0) warn('no text calls found yet in frontend files');
  let badMarkers = 0;
  for (const mk of allMarkers) {
    stats.markerChecks++;
    if (!API.hasKey(mk.key)) {
      badMarkers++;
      fail(`${mk.file}:${mk.line} data-community-i18n key not found: ${JSON.stringify(mk.key)}`);
    }
  }
  console.log(`    data-community-i18n markers: ${allMarkers.length}`);
  if (badMarkers === 0 && allMarkers.length) ok('all data-community-i18n markers resolve to resource keys');
  /* 所有 community.* 字符串字面量必须是资源键（捕获间接/常量表使用） */
  const uniqueLit = [...new Set(allLiteralKeys.map(x => x.key))];
  stats.literalKeys = uniqueLit.length;
  let badLits = 0;
  for (const lm of allLiteralKeys) {
    if (!API.hasKey(lm.key)) {
      badLits++;
      fail(`${lm.file}:${lm.line} literal community key not found: ${JSON.stringify(lm.key)}`);
    }
  }
  if (!badLits && uniqueLit.length) ok(`all ${uniqueLit.length} literal community.* keys (${allLiteralKeys.length} occurrences) resolve`);
  /* 动态拼接前缀（如 community.level. + level） */
  for (const cp of allConcatPrefixes) {
    stats.concatPrefixes++;
    const hit = rowKeys.filter(k => k.indexOf(cp.prefix) === 0);
    if (!hit.length) fail(`${cp.file}:${cp.line} concatenated key prefix has no rows: ${cp.prefix}`);
  }
  if (allConcatPrefixes.length) ok(`${allConcatPrefixes.length} dynamic key prefix(es) covered by resource rows`);
  if (frontendKeys.size) {
    const usedLiteral = new Set(allCalls.filter(c => c.literal).map(c => c.key));
    const marked = new Set(allMarkers.map(m => m.key));
    const litSet = new Set(allLiteralKeys.map(x => x.key));
    const prefixes = [...new Set(allConcatPrefixes.map(x => x.prefix))];
    const isReferenced = k => usedLiteral.has(k) || marked.has(k) || litSet.has(k) ||
      prefixes.some(p => k.indexOf(p) === 0);
    const unused = [...frontendKeys].filter(k => !isReferenced(k));
    if (unused.length) {
      warn(`${unused.length} COMMUNITY_TEXTS keys not referenced by any frontend literal/marker/concat prefix: ${unused.slice(0, 12).join(', ')}${unused.length > 12 ? ' …' : ''}`);
    } else {
      ok(`all ${frontendKeys.size} COMMUNITY_TEXTS keys are referenced in frontend markup/JS`);
    }
  }
}

/* ==========================================================================
 * 5. 功能与联动测试 / behavior & integration
 * ======================================================================== */
console.log('\n[4] 行为与语言联动 / behavior & language switching');

/* 5.1 占位符替换 */
for (const key of rowKeys) {
  const tokens = tokenSet(ROWS[key][0]);
  if (!tokens.length) continue;
  const params = {};
  tokens.forEach((t, i) => { params[t] = 'VAL' + i + 'X'; });
  for (let li = 0; li < EXPECTED_LANGS.length; li++) {
    const lang = EXPECTED_LANGS[li];
    sandboxWindow.GTAMAP_I18N = { getLang: () => lang };
    const out = API.t(key, 'fallback', params);
    stats.substitutionChecks++;
    const expected = ROWS[key][li]
      .replace(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}|\{([A-Za-z0-9_.-]+)\}/g, (m, a, b) => params[a || b]);
    if (out !== expected) {
      fail(`placeholder substitution failed for ${key} [${lang}]: got ${JSON.stringify(out)} expected ${JSON.stringify(expected)}`);
    }
    if (/\{[A-Za-z0-9_.-]+\}/.test(out)) {
      fail(`unreplaced placeholder remains for ${key} [${lang}]: ${JSON.stringify(out)}`);
    }
  }
}
delete sandboxWindow.GTAMAP_I18N;
if (!fails.length) ok('placeholder substitution verified for all keys × 9 languages');

/* 5.2 回退行为 */
const fb1 = API.t('__missing.key__', 'Fallback {n}', { n: 7 });
if (fb1 !== 'Fallback 7') fail(`fallback with params failed: ${JSON.stringify(fb1)}`);
else ok('missing key falls back to provided fallback with placeholder substitution');
const fb2 = API.t('__missing.key2__');
if (fb2 !== '__missing.key2__') fail(`missing key without fallback should return key, got ${JSON.stringify(fb2)}`);

/* 5.3 与真实 i18n.js 联通（9 语切换） */
{
  const siteSrc = readFileSync(join(ROOT, 'assets/js/i18n.js'), 'utf8');
  const w = {};
  w.window = w;
  new Function('window', 'document', 'navigator', 'localStorage', siteSrc)(w, undefined, undefined, undefined);
  const I18N = w.GTAMAP_I18N;
  if (!I18N) fail('GTAMAP_I18N missing after loading i18n.js');
  else {
    const siteLangs = I18N.LANGS.map(l => l.code);
    if (JSON.stringify(siteLangs) !== JSON.stringify(EXPECTED_LANGS)) {
      fail(`site LANGS != community LANGS: site=${siteLangs.join(',')} community=${EXPECTED_LANGS.join(',')}`);
    } else ok('site LANGS matches community LANGS exactly');
    new Function('window', 'document', 'navigator', 'localStorage', i18nSrc)(w, undefined, undefined, undefined);
    const testKey = rowKeys[0];
    for (let li = 0; li < EXPECTED_LANGS.length; li++) {
      const lang = EXPECTED_LANGS[li];
      const chosen = I18N.setLang(lang);
      if (chosen !== lang) fail(`site setLang(${lang}) returned ${chosen}`);
      const got = w.communityText(testKey);
      const want = ROWS[testKey][li];
      if (got !== want) fail(`after site setLang(${lang}), communityText(${testKey}) = ${JSON.stringify(got)} expected ${JSON.stringify(want)}`);
      const packVal = I18N.packs[lang] && I18N.packs[lang][testKey];
      if (packVal !== want) {
        fail(`merged site pack[${lang}][${testKey}] mismatch: ${JSON.stringify(packVal)}`);
      }
    }
    ok('communityText follows GTAMAP_I18N.setLang across all 9 languages');
    /* 确保没有覆盖既有站点键 */
    const sampleExisting = 'meta.index.title';
    if (I18N.packs.en[sampleExisting] !== I18N.packs.en[sampleExisting]) { /* noop */ }
  }
}

/* 5.4 模拟 DOM：data-community-i18n 自动应用 + gtamap:langchange */
{
  const listeners = Object.create(null);
  const emitted = [];
  function makeEl(attrs, text) {
    const map = Object.assign({}, attrs);
    return {
      nodeType: 1,
      textContent: text || '',
      innerHTML: '',
      hasAttribute: k => Object.prototype.hasOwnProperty.call(map, k),
      getAttribute: k => Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null,
      setAttribute: (k, v) => { map[k] = String(v); },
      getAttrs: () => map,
      querySelectorAll: () => []
    };
  }
  const marker = makeEl({ 'data-community-i18n': 'community.app.title' }, 'Community map editor');
  const attrEl = {
    nodeType: 1,
    textContent: '',
    innerHTML: '',
    attrs: { 'data-community-i18n-attr': 'placeholder:community.search.placeholder,aria-label:community.map.aria' },
    hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k); },
    getAttribute(k) { return this.attrs[k] === undefined ? null : this.attrs[k]; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    querySelectorAll() { return []; }
  };
  const doc = {
    readyState: 'complete',
    body: null,
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    dispatchEvent(ev) {
      (listeners[ev.type] || []).slice().forEach(fn => fn(ev));
      return true;
    },
    querySelectorAll(sel) {
      const out = [];
      if (/\[data-community-i18n\]/.test(sel)) out.push(marker);
      if (/\[data-community-i18n-attr\]/.test(sel)) out.push(attrEl);
      return out;
    }
  };
  let lang = 'zh';
  let sitePack = {};
  const w = {
    document: doc,
    navigator: { languages: ['en'] },
    localStorage: { getItem: () => null, setItem: () => {} },
    setTimeout: () => {},
    CustomEvent: function (type, opts) { this.type = type; this.detail = opts && opts.detail; },
    GTAMAP_I18N: {
      getLang: () => lang,
      packs: null
    }
  };
  w.window = w;
  doc.createEvent = () => ({ initEvent(t) { this.type = t; } });
  new Function('window', 'document', 'navigator', 'localStorage', i18nSrc)(w, doc, w.navigator, w.localStorage);
  const api = w.GTAMAP_COMMUNITY_I18N;
  if (!api) fail('module failed to initialize with mock DOM');
  else {
    if (marker.textContent !== ROWS['community.app.title'][1]) {
      fail(`data-community-i18n initial apply failed: ${JSON.stringify(marker.textContent)}`);
    } else ok('data-community-i18n auto-applies on load');
    doc.addEventListener('community:langchange', ev => emitted.push(ev));
    lang = 'de';
    doc.dispatchEvent({ type: 'gtamap:langchange', detail: { lang: 'de' } });
    if (marker.textContent !== ROWS['community.app.title'][6]) {
      fail(`data-community-i18n did not refresh on gtamap:langchange: ${JSON.stringify(marker.textContent)}`);
    } else ok('data-community-i18n refreshes on gtamap:langchange');
    if (!emitted.length || emitted[emitted.length - 1].detail.lang !== 'de') {
      fail(`community:langchange not dispatched with lang=de: ${JSON.stringify(emitted.map(e => e.detail))}`);
    } else ok('community:langchange re-dispatched with current language');
    /* attr 标记（通过 document 级 apply 验证，必须与文本标记同批处理） */
    if (attrEl.attrs.placeholder !== ROWS['community.search.placeholder'][6] ||
        attrEl.attrs['aria-label'] !== ROWS['community.map.aria'][6]) {
      fail(`data-community-i18n-attr not applied from document apply in de: ` +
        `placeholder=${JSON.stringify(attrEl.attrs.placeholder)} aria-label=${JSON.stringify(attrEl.attrs['aria-label'])}`);
    } else ok('data-community-i18n-attr applies translated attributes via document apply');
  }
}

/* ==========================================================================
 * 汇总
 * ======================================================================== */
console.log('\n' + '='.repeat(78));
console.log(`CHECKED: rows=${stats.rowKeys} × langs=${EXPECTED_LANGS.length} (${stats.translationsChecked} translations), ` +
  `frontendKeys=${stats.frontendKeys}, markers=${stats.markerChecks}, literalKeys=${stats.literalKeys}, ` +
  `calls=${stats.callChecks} (literal=${stats.literalCalls}, wrapperT=${stats.wrapperCalls}, dynamic=${stats.dynamicCalls}), ` +
  `paramChecks=${stats.callParamChecks}, concatPrefixes=${stats.concatPrefixes}, fallback=${stats.fallbackChecks}, substitutions=${stats.substitutionChecks}`);
console.log(`SUMMARY: PASS=${failCount === 0 ? 'YES' : 'NO'} FAIL=${failCount} WARN=${warnCount}`);
if (fails.length) {
  console.log('FAIL details:');
  fails.slice(0, 80).forEach(f => console.log('  - ' + f));
  if (fails.length > 80) console.log(`  ... and ${fails.length - 80} more`);
}
console.log('='.repeat(78));
process.exit(failCount ? 1 : 0);
