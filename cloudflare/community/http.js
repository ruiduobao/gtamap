// HTTP helpers for the community Pages Function: query parsing, strict JSON
// body parsing, same-origin write protection and JSON/error responses.

import { MAX_REQUEST_BYTES, JSON_MAX_DEPTH } from "./constants.js";
import { ApiError } from "./errors.js";

const DIGITS_RE = /^[0-9]+$/;
export const SERVICE_DISCOVERY_LINK = '</openapi.json>; rel="service-desc"; type="application/json", </api.md>; rel="service-doc"; type="text/markdown"';
export const PUBLIC_CORS_HEADERS = Object.freeze({
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers": "Link",
});

export class QueryParams {
  constructor(searchParams) {
    this.map = new Map();
    for (const [key, value] of searchParams) {
      if (!this.map.has(key)) this.map.set(key, []);
      this.map.get(key).push(value);
    }
  }

  str(name, options = {}) {
    const required = options.required !== false;
    const defaultValue = Object.prototype.hasOwnProperty.call(options, "defaultValue") ? options.defaultValue : null;
    const code = options.code || "invalid_query";
    const vals = this.map.get(name);
    if (vals === undefined) {
      if (required) throw new ApiError(400, code, `Missing query parameter: ${name}`);
      return defaultValue;
    }
    if (vals.length !== 1) {
      throw new ApiError(400, code, `Duplicate query parameter: ${name}`);
    }
    return vals[0];
  }

  int(name, options = {}) {
    const required = options.required !== false;
    const defaultValue = Object.prototype.hasOwnProperty.call(options, "defaultValue") ? options.defaultValue : null;
    const minv = options.min;
    const maxv = options.max;
    const code = options.code || "invalid_query";
    const raw = this.str(name, { required, defaultValue, code });
    if (raw === null && !this.map.has(name)) return defaultValue;
    if (typeof raw === "number") return raw;
    const text = String(raw).trim();
    if (!DIGITS_RE.test(text) || text.length > 12) {
      throw new ApiError(400, code, `${name} must be a non-negative integer`);
    }
    const value = Number(text);
    if (minv !== undefined && minv !== null && value < minv) {
      throw new ApiError(400, code, `${name} must be at least ${minv}`);
    }
    if (maxv !== undefined && maxv !== null && value > maxv) {
      throw new ApiError(400, code, `${name} must be at most ${maxv}`);
    }
    return value;
  }
}

function invalidJson(message, kind = "syntax") {
  const err = new Error(message);
  err.kind = kind;
  return err;
}

/**
 * Strict JSON parser: rejects duplicate object keys, non-finite numbers,
 * excessive nesting, trailing garbage and non-standard tokens. Returns plain
 * objects with source key order (later canonical hashing sorts keys itself).
 */
export function parseJsonStrict(text) {
  let i = 0;
  const n = text.length;
  const numberRe = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;

  function skipWs() {
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13) i += 1;
      else break;
    }
  }

  function parseString() {
    if (text[i] !== '"') throw invalidJson("expected string");
    const start = i;
    i += 1;
    while (i < n) {
      const c = text[i];
      if (c === "\\") {
        i += 2;
        if (i > n) throw invalidJson("unterminated escape");
        continue;
      }
      if (c === '"') {
        i += 1;
        const raw = text.slice(start, i);
        try {
          return JSON.parse(raw);
        } catch {
          throw invalidJson("invalid string");
        }
      }
      i += 1;
    }
    throw invalidJson("unterminated string");
  }

  function parseNumber() {
    numberRe.lastIndex = i;
    const m = numberRe.exec(text);
    if (!m || m.index !== i) throw invalidJson("invalid number");
    i += m[0].length;
    const value = Number(m[0]);
    if (!Number.isFinite(value)) {
      throw invalidJson("non-finite JSON number", "nonfinite");
    }
    return value;
  }

  function parseValue(depth) {
    if (depth > JSON_MAX_DEPTH) throw invalidJson("nesting too deep", "depth");
    skipWs();
    if (i >= n) throw invalidJson("unexpected end of input");
    const c = text[i];
    if (c === '"') return parseString();
    if (c === "{") return parseObject(depth + 1);
    if (c === "[") return parseArray(depth + 1);
    if (c === "-" || (c >= "0" && c <= "9")) return parseNumber();
    if (text.startsWith("true", i)) { i += 4; return true; }
    if (text.startsWith("false", i)) { i += 5; return false; }
    if (text.startsWith("null", i)) { i += 4; return null; }
    throw invalidJson("unexpected token");
  }

  function parseObject(depth) {
    i += 1;
    skipWs();
    const obj = {};
    const keys = new Set();
    if (text[i] === "}") {
      i += 1;
      return obj;
    }
    while (true) {
      skipWs();
      if (text[i] !== '"') throw invalidJson("expected object key");
      const key = parseString();
      if (keys.has(key)) throw invalidJson("duplicate JSON key", "duplicate");
      keys.add(key);
      skipWs();
      if (text[i] !== ":") throw invalidJson("expected ':'");
      i += 1;
      const value = parseValue(depth);
      Object.defineProperty(obj, key, {
        value, enumerable: true, configurable: true, writable: true,
      });
      skipWs();
      const c = text[i];
      if (c === ",") {
        i += 1;
        continue;
      }
      if (c === "}") {
        i += 1;
        return obj;
      }
      throw invalidJson("expected ',' or '}'");
    }
  }

  function parseArray(depth) {
    i += 1;
    skipWs();
    const arr = [];
    if (text[i] === "]") {
      i += 1;
      return arr;
    }
    while (true) {
      arr.push(parseValue(depth));
      skipWs();
      const c = text[i];
      if (c === ",") {
        i += 1;
        continue;
      }
      if (c === "]") {
        i += 1;
        return arr;
      }
      throw invalidJson("expected ',' or ']'");
    }
  }

  skipWs();
  if (i >= n) throw invalidJson("empty JSON input");
  const value = parseValue(0);
  skipWs();
  if (i !== n) throw invalidJson("trailing data");
  return value;
}

// Stream-read the body with a hard byte cap. This matters when Content-Length
// is absent (chunked / streamed requests): never buffer an unbounded body on
// the Workers Free memory/CPU budget. The reader is cancelled as soon as the
// cap is crossed.
async function readBodyWithLimit(request, maxBytes) {
  if (!request.body) return new Uint8Array(0);
  let reader;
  try {
    reader = request.body.getReader();
  } catch {
    throw new ApiError(400, "invalid_request", "Could not read request body.");
  }
  const chunks = [];
  let total = 0;
  while (true) {
    let step;
    try {
      step = await reader.read();
    } catch {
      throw new ApiError(400, "invalid_request", "Could not read request body.");
    }
    if (step.done) break;
    const value = step.value;
    if (!value || value.byteLength === 0) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      try {
        await reader.cancel();
      } catch {
        // ignore cancel errors
      }
      throw new ApiError(413, "payload_too_large", `Request body exceeds ${maxBytes} bytes.`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function readJsonBody(request, options = {}) {
  const allowEmpty = !!options.allowEmpty;
  const maxBytes = options.maxBytes || MAX_REQUEST_BYTES;
  const contentType = request.headers.get("content-type") || "";
  const mediaType = contentType.split(";", 1)[0].trim().toLowerCase();
  if (mediaType !== "application/json") {
    throw new ApiError(415, "unsupported_media_type", "Content-Type must be application/json.");
  }
  const clHeader = request.headers.get("content-length");
  if (clHeader !== null) {
    const cl = clHeader.trim();
    if (!DIGITS_RE.test(cl) || cl.length > 12) {
      throw new ApiError(400, "invalid_request", "Content-Length is invalid.");
    }
    if (Number(cl) > maxBytes) {
      throw new ApiError(413, "payload_too_large", `Request body exceeds ${maxBytes} bytes.`);
    }
  }
  const buffer = await readBodyWithLimit(request, maxBytes);
  if (buffer.length === 0) {
    if (allowEmpty) return {};
    throw new ApiError(400, "invalid_json", "Request body must be a JSON object.");
  }
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    throw new ApiError(400, "invalid_json", "Request body must be UTF-8 JSON.");
  }
  let obj;
  try {
    obj = parseJsonStrict(text);
  } catch (err) {
    if (err && err.kind === "duplicate") {
      throw new ApiError(400, "invalid_json", "Duplicate JSON keys are not allowed.");
    }
    if (err && err.kind === "nonfinite") {
      throw new ApiError(400, "invalid_json", "NaN/Infinity are not allowed in JSON.");
    }
    throw new ApiError(400, "invalid_json", "Request body is not valid JSON.");
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    throw new ApiError(400, "invalid_json", "JSON body must be an object.");
  }
  return obj;
}

export function validateHostHeader(request, url) {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ApiError(403, "invalid_host", "Unsupported request scheme.");
  }
  const hostHeader = request.headers.get("host");
  if (hostHeader !== null) {
    const normalized = hostHeader.trim().toLowerCase();
    if (!normalized || normalized !== url.host.toLowerCase()) {
      throw new ApiError(403, "invalid_host", "Host header is not allowed for this service.");
    }
  }
}

function originOf(raw) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) return null;
  return parsed.origin;
}

export function validateWriteOrigin(request, url) {
  const secFetch = request.headers.get("sec-fetch-site");
  if (secFetch !== null) {
    const v = secFetch.trim().toLowerCase();
    if (v !== "same-origin" && v !== "none") {
      throw new ApiError(403, "cross_origin_forbidden", "Cross-site write requests are not allowed.");
    }
  }
  const originHeader = request.headers.get("origin");
  const referer = request.headers.get("referer");
  const raw = originHeader !== null ? originHeader : referer;
  if (!raw) {
    throw new ApiError(403, "cross_origin_forbidden", "Write requests must include a same-origin Origin or Referer header.");
  }
  const origin = originOf(raw);
  if (!origin) {
    throw new ApiError(403, "cross_origin_forbidden", "Write request origin is invalid.");
  }
  if (origin !== url.origin) {
    throw new ApiError(403, "cross_origin_forbidden", "Write request origin does not match this service.");
  }
}

export function jsonResponse(payload, status = 200, options = {}) {
  const headers = new Headers();
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  if (options.setCookie) headers.set("Set-Cookie", options.setCookie);
  if (options.headers) {
    for (const [k, v] of Object.entries(options.headers)) {
      if (v === undefined || v === null) continue;
      headers.set(k, String(v));
    }
  }
  headers.set("Link", SERVICE_DISCOVERY_LINK);
  const payloadObj = payload === undefined ? {} : payload;
  const text = JSON.stringify(payloadObj);
  if (options.head) {
    headers.set("Content-Length", String(new TextEncoder().encode(text).length));
    return new Response(null, { status, headers });
  }
  return new Response(text, { status, headers });
}

export function apiErrorResponse(err, method = "GET", options = {}) {
  const headers = new Headers();
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  if (err.headers) {
    for (const [k, v] of Object.entries(err.headers)) {
      if (v === undefined || v === null) continue;
      headers.set(k, String(v));
    }
  }
  if (options.cors) {
    for (const [k, v] of Object.entries(PUBLIC_CORS_HEADERS)) headers.set(k, v);
  }
  headers.set("Link", SERVICE_DISCOVERY_LINK);
  const text = JSON.stringify(err.payload());
  if (method === "HEAD") {
    headers.set("Content-Length", String(new TextEncoder().encode(text).length));
    return new Response(null, { status: err.status, headers });
  }
  return new Response(text, { status: err.status, headers });
}

export function preflightResponse() {
  const headers = new Headers();
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Methods", "GET");
  headers.set("Access-Control-Allow-Headers", "Accept, Content-Type");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Vary", "Origin, Access-Control-Request-Method, Access-Control-Request-Headers");
  return new Response(null, { status: 204, headers });
}
