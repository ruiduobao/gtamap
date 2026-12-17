// Feedback attachment file policy for the Cloudflare Pages Function.
// Runtime-neutral ESM (workerd + Node tests). No third-party dependencies.
//
// Design constraints:
// - Attachments are stored privately in D1 as BLOB chunks (512 KiB max per row).
// - Only a small allowlist of non-executable file types is accepted; the type
//   is derived from the filename extension and verified again by magic bytes /
//   UTF-8 validation when the upload is finalized.
// - Download responses always use application/octet-stream + attachment
//   disposition, so accepted content is never rendered inline.

import { ApiError } from "./errors.js";
import { utf8Length } from "./util.js";

export const FEEDBACK_CHUNK_BYTES = 512 * 1024;
export const FEEDBACK_MAX_FILE_BYTES = 4 * 1024 * 1024;
export const FEEDBACK_MAX_FILES = 3;
export const FEEDBACK_MAX_TOTAL_BYTES = 8 * 1024 * 1024;
export const FEEDBACK_MAX_CHUNKS_PER_FILE = Math.ceil(FEEDBACK_MAX_FILE_BYTES / FEEDBACK_CHUNK_BYTES);
export const FEEDBACK_UPLOAD_TTL_SECONDS = 24 * 3600;
export const FEEDBACK_MAX_FILENAME_CHARS = 120;
export const FEEDBACK_MAX_FILENAME_BYTES = 240;
export const FEEDBACK_MAX_JSON_BYTES = 256 * 1024;

// Extension -> canonical media type. Anything not listed here is rejected.
export const FEEDBACK_EXTENSION_TYPES = Object.freeze({
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  pdf: "application/pdf",
  txt: "text/plain",
  csv: "text/csv",
  json: "application/json",
  geojson: "application/geo+json",
  zip: "application/zip",
});
export const FEEDBACK_ALLOWED_EXTENSIONS = Object.freeze(
  Object.keys(FEEDBACK_EXTENSION_TYPES)
);

// Accepted declared types per extension in addition to canonical + octet-stream.
const DECLARED_TYPE_ALIASES = Object.freeze({
  png: ["image/png"],
  jpg: ["image/jpeg", "image/jpg"],
  jpeg: ["image/jpeg", "image/jpg"],
  webp: ["image/webp"],
  gif: ["image/gif"],
  pdf: ["application/pdf"],
  txt: ["text/plain"],
  csv: ["text/csv", "text/plain"],
  json: ["application/json", "text/plain"],
  geojson: ["application/geo+json", "application/json", "text/plain"],
  zip: ["application/zip", "application/x-zip-compressed"],
});

const TEXT_EXTENSIONS = new Set(["txt", "csv", "json", "geojson"]);
const JSON_EXTENSIONS = new Set(["json", "geojson"]);

export const UPLOAD_ID_RE = /^up_[a-f0-9]{24}$/;
export const ATTACHMENT_ID_RE = /^att_[a-f0-9]{24}$/;
export const RECEIPT_ID_RE = /^fb_[a-f0-9]{24}$/;
export const SHA256_HEX_RE = /^[a-f0-9]{64}$/;

export function codePointLength(text) {
  return [...text].length;
}

export function hasForbiddenControl(text, allowLayout = false) {
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp < 32 || cp === 127) {
      if (allowLayout && (ch === "\n" || ch === "\r" || ch === "\t")) continue;
      return true;
    }
  }
  return false;
}

export function timingSafeEqualStrings(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function validateFilename(raw) {
  if (typeof raw !== "string") {
    throw new ApiError(400, "invalid_filename", "filename must be a string.");
  }
  const filename = raw.normalize("NFC").trim();
  const length = codePointLength(filename);
  if (length < 1 || length > FEEDBACK_MAX_FILENAME_CHARS) {
    throw new ApiError(
      400,
      "invalid_filename",
      `filename must be 1-${FEEDBACK_MAX_FILENAME_CHARS} characters.`
    );
  }
  if (utf8Length(filename) > FEEDBACK_MAX_FILENAME_BYTES) {
    throw new ApiError(400, "invalid_filename", "filename is too long when UTF-8 encoded.");
  }
  if (/[\\/]/.test(filename) || hasForbiddenControl(filename)) {
    throw new ApiError(400, "invalid_filename", "filename must not contain path separators or control characters.");
  }
  if (filename === "." || filename === "..") {
    throw new ApiError(400, "invalid_filename", "filename is not allowed.");
  }
  const dot = filename.lastIndexOf(".");
  if (dot <= 0 || dot === filename.length - 1) {
    throw new ApiError(400, "invalid_filename", "filename must include an allowed extension.");
  }
  const extension = filename.slice(dot + 1).toLowerCase();
  const contentType = FEEDBACK_EXTENSION_TYPES[extension];
  if (!contentType) {
    throw new ApiError(
      400,
      "invalid_file_type",
      `File extension .${extension} is not allowed. Allowed: ${FEEDBACK_ALLOWED_EXTENSIONS.join(", ")}.`,
      { allowed_extensions: FEEDBACK_ALLOWED_EXTENSIONS }
    );
  }
  return { filename, extension, contentType };
}

export function validateDeclaredContentType(raw, extension, canonicalType) {
  if (raw === null || raw === undefined || raw === "") return canonicalType;
  if (typeof raw !== "string") {
    throw new ApiError(400, "invalid_content_type", "content_type must be a string.");
  }
  const trimmed = raw.trim();
  if (!trimmed) return canonicalType;
  if (trimmed.length > 100 || hasForbiddenControl(trimmed)) {
    throw new ApiError(400, "invalid_content_type", "content_type is invalid.");
  }
  const mediaType = trimmed.split(";", 1)[0].trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(mediaType)) {
    throw new ApiError(400, "invalid_content_type", "content_type must be a media type.");
  }
  if (mediaType === "application/octet-stream") return canonicalType;
  const aliases = DECLARED_TYPE_ALIASES[extension] || [canonicalType];
  if (!aliases.includes(mediaType)) {
    throw new ApiError(
      400,
      "invalid_content_type",
      `content_type ${mediaType} does not match the .${extension} file type.`
    );
  }
  return canonicalType;
}

export function validateSizeBytes(raw) {
  if (typeof raw !== "number" || !Number.isInteger(raw) || !Number.isFinite(raw)) {
    throw new ApiError(400, "invalid_size", "size_bytes must be an integer.");
  }
  if (raw < 1 || raw > FEEDBACK_MAX_FILE_BYTES) {
    throw new ApiError(
      400,
      "invalid_size",
      `size_bytes must be between 1 and ${FEEDBACK_MAX_FILE_BYTES}.`
    );
  }
  return raw;
}

export function validateOptionalSha256(raw, field = "sha256") {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string") {
    throw new ApiError(400, "invalid_sha256", `${field} must be a string.`);
  }
  const value = raw.trim().toLowerCase();
  if (!SHA256_HEX_RE.test(value)) {
    throw new ApiError(400, "invalid_sha256", `${field} must be 64 hexadecimal characters.`);
  }
  return value;
}

export function validateChunkSha256Header(raw) {
  if (raw === null || raw === undefined) return null;
  const value = String(raw).trim().toLowerCase();
  if (!SHA256_HEX_RE.test(value)) {
    throw new ApiError(400, "invalid_sha256", "X-Chunk-SHA256 must be 64 hexadecimal characters.");
  }
  return value;
}

export async function sha256HexBytes(bytes) {
  const view = bytes instanceof Uint8Array
    ? bytes
    : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const digest = await crypto.subtle.digest("SHA-256", view);
  const out = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < out.length; i += 1) hex += out[i].toString(16).padStart(2, "0");
  return hex;
}

export function concatBytes(parts) {
  let total = 0;
  for (const part of parts) total += part.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

export function expectedChunkSize(fileSize, chunkSize, chunkCount, index) {
  if (index < chunkCount - 1) return chunkSize;
  return fileSize - chunkSize * (chunkCount - 1);
}

// D1 may return BLOB values as ArrayBuffer (workerd) or Uint8Array (Node
// sqlite / local adapters); normalize both without copying where possible.
export function toUint8Array(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (Array.isArray(value)) return Uint8Array.from(value);
  throw new Error("unsupported blob value");
}

function startsWithAscii(bytes, offset, text) {
  if (bytes.length < offset + text.length) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

/**
 * Validate the finalized file content for the allowlisted extension.
 * Throws ApiError(422, "invalid_file_content") when the bytes do not match.
 */
export function validateFileContent(extension, bytes) {
  const fail = (detail) => {
    throw new ApiError(
      422,
      "invalid_file_content",
      `File content does not match the declared .${extension} type: ${detail}.`
    );
  };
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) fail("empty content");
  if (extension === "png") {
    const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (bytes.length < sig.length || sig.some((b, i) => bytes[i] !== b)) fail("not a PNG signature");
    return;
  }
  if (extension === "jpg" || extension === "jpeg") {
    if (bytes.length < 3 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) fail("not a JPEG signature");
    return;
  }
  if (extension === "gif") {
    if (!startsWithAscii(bytes, 0, "GIF87a") && !startsWithAscii(bytes, 0, "GIF89a")) fail("not a GIF signature");
    return;
  }
  if (extension === "webp") {
    if (bytes.length < 12 || !startsWithAscii(bytes, 0, "RIFF") || !startsWithAscii(bytes, 8, "WEBP")) {
      fail("not a WebP signature");
    }
    return;
  }
  if (extension === "pdf") {
    if (!startsWithAscii(bytes, 0, "%PDF-")) fail("not a PDF signature");
    return;
  }
  if (extension === "zip") {
    if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) fail("not a ZIP signature");
    const kind = (bytes[2] << 8) | bytes[3];
    if (kind !== 0x0304 && kind !== 0x0506 && kind !== 0x0708) fail("not a ZIP signature");
    return;
  }
  if (TEXT_EXTENSIONS.has(extension)) {
    // Reject NUL bytes and require valid UTF-8 for text-like submissions.
    for (let i = 0; i < bytes.length; i += 1) {
      if (bytes[i] === 0) fail("binary data in text file");
    }
    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      fail("not valid UTF-8");
    }
    if (JSON_EXTENSIONS.has(extension)) {
      try {
        JSON.parse(text);
      } catch {
        fail("not valid JSON");
      }
    }
    return;
  }
  fail("unsupported extension");
}

export function asciiSafeFilename(filename) {
  const cleaned = String(filename || "")
    .replace(/[\r\n"]/g, "_")
    .replace(/[^\x20-\x7e]/g, "_")
    .trim();
  return cleaned || "attachment";
}

export function contentDisposition(filename) {
  const fallback = asciiSafeFilename(filename).slice(0, 120);
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (c) => (
    "%" + c.charCodeAt(0).toString(16).toUpperCase()
  ));
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
