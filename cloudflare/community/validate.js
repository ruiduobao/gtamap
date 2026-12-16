// Runtime-neutral field validators (same error codes and bounds as
// community/server.py). Geometry is validated separately in geometry.js.

import {
  USERNAME_RE, ISO3_RE, UNIT_ID_RE,
  MIN_USERNAME_LEN, MAX_USERNAME_LEN,
  MIN_PASSWORD_LEN, MAX_PASSWORD_LEN, MAX_PASSWORD_UTF8_BYTES,
  MAX_NAME_LEN, MAX_COMMENT_LEN, MAX_SOURCE_URL_LEN, MAX_Q_LEN,
} from "./constants.js";
import { ApiError } from "./errors.js";
import { utf8Length } from "./util.js";

export function isInt(value) {
  return typeof value === "number" && Number.isInteger(value) && Number.isFinite(value);
}

function codePointLength(text) {
  return [...text].length;
}

function hasForbiddenControl(text, allowLayout = false) {
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp < 32 || cp === 127) {
      if (allowLayout && (ch === "\n" || ch === "\r" || ch === "\t")) continue;
      return true;
    }
  }
  return false;
}

export function validateUsername(raw) {
  if (typeof raw !== "string") {
    throw new ApiError(400, "invalid_username", "username must be a string");
  }
  const username = raw.trim();
  if (!USERNAME_RE.test(username)) {
    throw new ApiError(
      400,
      "invalid_username",
      `username must be ${MIN_USERNAME_LEN}-${MAX_USERNAME_LEN} characters: letters, digits, '_', '.', '-', starting with a letter or digit`
    );
  }
  return username;
}

export function validatePassword(raw) {
  if (typeof raw !== "string") {
    throw new ApiError(400, "invalid_password", "password must be a string");
  }
  const length = codePointLength(raw);
  if (length < MIN_PASSWORD_LEN || length > MAX_PASSWORD_LEN) {
    throw new ApiError(400, "invalid_password", `password must be ${MIN_PASSWORD_LEN}-${MAX_PASSWORD_LEN} characters`);
  }
  if (!raw.trim()) {
    throw new ApiError(400, "invalid_password", "password must not be blank");
  }
  if (utf8Length(raw) > MAX_PASSWORD_UTF8_BYTES) {
    throw new ApiError(400, "invalid_password", "password is too long when UTF-8 encoded");
  }
  return raw;
}

export function validateName(raw) {
  if (typeof raw !== "string") {
    throw new ApiError(400, "invalid_name", "name must be a string");
  }
  const name = raw.normalize("NFC").trim();
  const length = codePointLength(name);
  if (length < 1 || length > MAX_NAME_LEN) {
    throw new ApiError(400, "invalid_name", `name must be 1-${MAX_NAME_LEN} characters`);
  }
  if (hasForbiddenControl(name)) {
    throw new ApiError(400, "invalid_name", "name must not contain control characters");
  }
  return name;
}

export function validateIso3(raw) {
  if (typeof raw !== "string") {
    throw new ApiError(400, "invalid_iso3", "iso3 must be a string");
  }
  const iso3 = raw.trim();
  if (!ISO3_RE.test(iso3)) {
    throw new ApiError(400, "invalid_iso3", "iso3 must be exactly 3 uppercase ASCII letters");
  }
  return iso3;
}

export function validateSourceUrl(raw) {
  if (typeof raw !== "string") {
    throw new ApiError(400, "invalid_source_url", "source_url must be a string");
  }
  const url = raw.trim();
  const length = codePointLength(url);
  if (length < 1 || length > MAX_SOURCE_URL_LEN) {
    throw new ApiError(400, "invalid_source_url", `source_url must be 1-${MAX_SOURCE_URL_LEN} characters`);
  }
  if (/\s/.test(url) || hasForbiddenControl(url)) {
    throw new ApiError(400, "invalid_source_url", "source_url must not contain whitespace or control characters");
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new ApiError(400, "invalid_source_url", "source_url is not a valid URL");
  }
  const scheme = parsed.protocol.toLowerCase();
  if ((scheme !== "http:" && scheme !== "https:") || !parsed.hostname) {
    throw new ApiError(400, "invalid_source_url", "source_url must be an http:// or https:// URL");
  }
  return url;
}

export function validateComment(raw) {
  if (typeof raw !== "string") {
    throw new ApiError(400, "invalid_comment", "comment must be a string");
  }
  const comment = raw.normalize("NFC").trim();
  const length = codePointLength(comment);
  if (length < 1 || length > MAX_COMMENT_LEN) {
    throw new ApiError(400, "invalid_comment", `comment must be 1-${MAX_COMMENT_LEN} characters`);
  }
  if (hasForbiddenControl(comment, true)) {
    throw new ApiError(400, "invalid_comment", "comment contains control characters");
  }
  return comment;
}

export function validateUnitId(raw) {
  if (typeof raw !== "string" || !UNIT_ID_RE.test(raw)) {
    throw new ApiError(400, "invalid_unit_id", "unit_id has an invalid format");
  }
  return raw;
}

export function validateQ(raw) {
  if (raw === null || raw === undefined) return "";
  if (typeof raw !== "string") {
    throw new ApiError(400, "invalid_query", "q must be text");
  }
  const q = raw.trim();
  const length = codePointLength(q);
  if (length > MAX_Q_LEN) {
    throw new ApiError(400, "invalid_query", `q must be at most ${MAX_Q_LEN} characters`);
  }
  if (hasForbiddenControl(q, true)) {
    throw new ApiError(400, "invalid_query", "q contains control characters");
  }
  return q;
}
