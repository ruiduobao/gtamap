// Thin helpers around the D1 binding (env.COMMUNITY_DB). D1 exposes
// prepare/bind/first/all/run/batch; batch() is one SQLite transaction.

import { ApiError, storageUnavailable } from "./errors.js";

export function requireDb(env) {
  const db = env && env.COMMUNITY_DB;
  if (!db || typeof db.prepare !== "function") {
    throw new ApiError(
      503,
      "storage_unavailable",
      "Community storage is temporarily unavailable. Please try again shortly."
    );
  }
  return db;
}

export function bindStatement(db, sql, params = []) {
  const stmt = db.prepare(sql);
  if (!params || params.length === 0) return stmt;
  return stmt.bind(...params);
}

function wrapStorageError(err) {
  if (err instanceof ApiError) return err;
  return storageUnavailable();
}

export async function d1First(db, sql, params = []) {
  try {
    const stmt = bindStatement(db, sql, params);
    return await stmt.first();
  } catch (err) {
    throw wrapStorageError(err);
  }
}

export async function d1All(db, sql, params = []) {
  try {
    const stmt = bindStatement(db, sql, params);
    const result = await stmt.all();
    if (result && Array.isArray(result.results)) return result.results;
    return [];
  } catch (err) {
    throw wrapStorageError(err);
  }
}

export async function d1Run(db, sql, params = []) {
  try {
    const stmt = bindStatement(db, sql, params);
    return await stmt.run();
  } catch (err) {
    throw wrapStorageError(err);
  }
}

export function d1ErrorText(err) {
  if (!err) return "";
  const parts = [];
  if (typeof err.message === "string") parts.push(err.message);
  if (err.cause && typeof err.cause.message === "string") parts.push(err.cause.message);
  try {
    parts.push(String(err));
  } catch {
    // ignore
  }
  return parts.join(" | ");
}

export function isConstraintError(err) {
  const text = d1ErrorText(err);
  return /UNIQUE constraint failed|constraint failed|revisions are immutable|revision parent version mismatch|PRIMARY KEY/i.test(text);
}

export function isUniqueError(err) {
  return /UNIQUE constraint failed|PRIMARY KEY/i.test(d1ErrorText(err));
}

export function isImmutableError(err) {
  return /revisions are immutable/i.test(d1ErrorText(err));
}
