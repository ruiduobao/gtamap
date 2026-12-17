// Runtime-neutral field validators (same error codes and bounds as
// community/server.py). Geometry is validated separately in geometry.js.

import {
  USERNAME_RE, ISO3_RE, UNIT_ID_RE,
  MIN_USERNAME_LEN, MAX_USERNAME_LEN,
  MIN_PASSWORD_LEN, MAX_PASSWORD_LEN, MAX_PASSWORD_UTF8_BYTES,
  MAX_EMAIL_LEN,
  MAX_NAME_LEN, MAX_COMMENT_LEN, MAX_SOURCE_URL_LEN, MAX_Q_LEN,
} from "./constants.js";
import { ApiError } from "./errors.js";
import { utf8Length } from "./util.js";

const EMAIL_LOCAL_RE = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+$/;
const EMAIL_LABEL_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

// Exact-match common passwords plus trivially predictable patterns. Existing
// accounts are never re-validated on login; this only applies to new
// registrations so legacy username/password accounts keep working.
const WEAK_PASSWORDS = new Set([
  "password", "password1", "password12", "password123", "passw0rd", "p@ssw0rd",
  "12345678", "123456789", "1234567890", "qwerty12", "qwerty123", "qwertyui",
  "qwertyuiop", "abc12345", "letmein1", "iloveyou", "admin123", "welcome1",
  "changeme",
]);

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

// Returns the canonical lowercase email used for both storage and lookup.
// The local part is lowercased as part of the account identifier policy, so
// duplicates that differ only by case are rejected consistently.
export function validateEmail(raw) {
  if (typeof raw !== "string") {
    throw new ApiError(400, "invalid_email", "email must be a string");
  }
  const email = raw.normalize("NFKC").trim().toLowerCase();
  if (!email || email.length > MAX_EMAIL_LEN) {
    throw new ApiError(400, "invalid_email", `email must be 1-${MAX_EMAIL_LEN} characters`);
  }
  if (hasForbiddenControl(email) || /\s/.test(email)) {
    throw new ApiError(400, "invalid_email", "email must not contain whitespace or control characters");
  }
  const at = email.indexOf("@");
  if (at <= 0 || at !== email.lastIndexOf("@")) {
    throw new ApiError(400, "invalid_email", "email must be a valid address");
  }
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (local.length > 64 || !EMAIL_LOCAL_RE.test(local) ||
      local.startsWith(".") || local.endsWith(".") || local.includes("..")) {
    throw new ApiError(400, "invalid_email", "email must be a valid address");
  }
  const labels = domain.split(".");
  if (!domain || domain.length > 253 || labels.length < 2 ||
      labels.some((label) => !EMAIL_LABEL_RE.test(label)) ||
      labels[labels.length - 1].length < 2) {
    throw new ApiError(400, "invalid_email", "email must be a valid address");
  }
  return email;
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

function isSequential(text) {
  if (text.length < 2) return false;
  let direction = 0;
  for (let i = 1; i < text.length; i += 1) {
    const delta = text.charCodeAt(i) - text.charCodeAt(i - 1);
    if (delta !== 1 && delta !== -1) return false;
    const sign = delta > 0 ? 1 : -1;
    if (direction === 0) direction = sign;
    else if (direction !== sign) return false;
  }
  return true;
}

function isRepeatedPattern(text) {
  for (let size = 1; size <= text.length / 2; size += 1) {
    if (text.length % size !== 0) continue;
    const unit = text.slice(0, size);
    if (unit.repeat(text.length / size) === text) return true;
  }
  return false;
}

function isWeakPassword(password) {
  const lower = password.toLowerCase();
  if (WEAK_PASSWORDS.has(lower)) return true;
  if (isRepeatedPattern(password)) return true;
  if (/^[\x00-\x7f]+$/.test(lower) && isSequential(lower)) return true;
  return false;
}

export function validateRegistrationPassword(raw) {
  const password = validatePassword(raw);
  if (isWeakPassword(password)) {
    throw new ApiError(
      400,
      "invalid_password",
      "password is too weak; choose a longer, less predictable password"
    );
  }
  return password;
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
