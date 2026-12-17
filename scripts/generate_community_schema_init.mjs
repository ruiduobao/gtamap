// Generates cloudflare/community/schema-init.js from controlled, additive D1
// migrations (0002, 0003 only). 0004_github_oauth.sql is intentionally NOT
// embedded: GitHub OAuth tables are created only after the feature is enabled
// by configuration/operators. The runtime module embeds only fixed
// CREATE TABLE/INDEX IF NOT EXISTS statements; it never reads files, accepts
// SQL text, or exposes an HTTP/admin endpoint.
//
// Usage:
//   node scripts/generate_community_schema_init.mjs [--check] [rootDir]

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ALLOWED_STAGES = [2, 3];
const PROTECTED_OLD_TABLES = new Set([
  "meta",
  "users",
  "sessions",
  "units",
  "revisions",
  "idempotency_keys",
  "d1_migrations",
  "sqlite_sequence",
]);

function fail(message) {
  console.error(`schema-init generator error: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  let check = false;
  let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  for (const arg of argv) {
    if (arg === "--check") check = true;
    else if (!arg.startsWith("--")) root = path.resolve(arg);
    else fail(`unknown option: ${arg}`);
  }
  return { check, root };
}

// Split SQL into statements while ignoring comments and quoted string contents.
// Trigger bodies are kept intact: beginning at CREATE TRIGGER, a stack tracks
// BEGIN/CASE ... END nesting (comparable to sqlite3.complete_statement) so
// inner semicolons do not terminate the statement. Block comments are rejected;
// line comments are discarded.
function splitSql(sql, label) {
  if (sql.includes("/*")) fail(`${label}: block comments are not allowed`);
  const out = [];
  let current = "";
  let inQuote = false;
  let word = "";
  let words = [];
  let isTrigger = false;
  const blockStack = [];

  function flushWord() {
    if (!word) return;
    const upper = word.toUpperCase();
    words.push(upper);
    if (!isTrigger && words.length >= 2 && words[0] === "CREATE" && words[1] === "TRIGGER") {
      isTrigger = true;
    }
    if (isTrigger) {
      if (upper === "BEGIN" || upper === "CASE") blockStack.push(upper);
      else if (upper === "END" && blockStack.length > 0) blockStack.pop();
    }
    word = "";
  }

  function finishStatement() {
    const stmt = current.trim();
    if (stmt) out.push(stmt);
    current = "";
    words = [];
    isTrigger = false;
    blockStack.length = 0;
  }

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (inQuote) {
      current += ch;
      if (ch === "'") {
        if (sql[i + 1] === "'") {
          current += sql[i + 1];
          i += 1;
        } else {
          inQuote = false;
        }
      }
      continue;
    }
    if (ch === "'") {
      flushWord();
      inQuote = true;
      current += ch;
      continue;
    }
    if (ch === "-" && sql[i + 1] === "-") {
      flushWord();
      while (i < sql.length && sql[i] !== "\n") i += 1;
      current += "\n";
      continue;
    }
    if (/[A-Za-z0-9_]/.test(ch)) {
      word += ch;
      current += ch;
      continue;
    }
    flushWord();
    if (ch === ";") {
      if (isTrigger && blockStack.length > 0) {
        current += ch;
        continue;
      }
      finishStatement();
      continue;
    }
    current += ch;
  }
  flushWord();
  if (inQuote) fail(`${label}: unterminated string literal`);
  if (isTrigger && blockStack.length > 0) fail(`${label}: unterminated trigger body`);
  const tail = current.trim();
  if (tail) out.push(tail);
  return out;
}

function stripFkActions(stmt) {
  return stmt.replace(
    /\bON\s+(DELETE|UPDATE)\s+(CASCADE|RESTRICT|NO\s+ACTION|SET\s+NULL|SET\s+DEFAULT)\b/gi,
    " "
  );
}

function validateTrigger(stmt, prefix) {
  const header = stmt.match(
    /^CREATE\s+TRIGGER\s+IF\s+NOT\s+EXISTS\s+([A-Za-z_][A-Za-z0-9_]*)\s+(BEFORE|AFTER)\s+(INSERT|UPDATE|DELETE)\s+ON\s+([A-Za-z_][A-Za-z0-9_]*)\b/i
  );
  if (!header) fail(`${prefix}: trigger must be CREATE TRIGGER IF NOT EXISTS ... BEFORE/AFTER INSERT/UPDATE/DELETE ON <table>`);
  const triggerName = header[1].toLowerCase();
  const target = header[4].toLowerCase();
  if (PROTECTED_OLD_TABLES.has(target)) fail(`${prefix}: trigger refuses to target protected table ${target}`);
  if (triggerName.startsWith("sqlite_")) fail(`${prefix}: reserved trigger name`);
  const rest = stmt.slice(header[0].length);
  const beginIndex = rest.search(/\bBEGIN\b/i);
  if (beginIndex < 0) fail(`${prefix}: trigger missing BEGIN`);
  const whenClause = rest.slice(0, beginIndex);
  const bodyAndEnd = rest.slice(beginIndex + 5);
  const endMatch = bodyAndEnd.match(/^([\s\S]*?)\bEND\s*$/i);
  if (!endMatch) fail(`${prefix}: trigger missing END`);
  const body = endMatch[1];
  if (/;/.test(whenClause.replace(/'(?:[^']|'')*'/g, ""))) {
    fail(`${prefix}: trigger WHEN clause may not contain statements`);
  }
  const forbiddenInTrigger = /\b(DROP|ALTER|INSERT|UPDATE|DELETE|REPLACE|PRAGMA|ATTACH|DETACH|VACUUM|REINDEX|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|CREATE|TEMP|TEMPORARY|ANALYZE|EXEC|EXECUTE|LOAD_EXTENSION)\b/i;
  const whenScrubbed = whenClause.replace(/'(?:[^']|'')*'/g, "''");
  if (forbiddenInTrigger.test(whenScrubbed)) fail(`${prefix}: forbidden keyword in trigger WHEN clause`);
  const bodyStatements = body.split(";").map((s) => s.trim()).filter(Boolean);
  if (bodyStatements.length === 0) fail(`${prefix}: trigger body is empty`);
  for (const part of bodyStatements) {
    if (!/^SELECT\s+RAISE\s*\(\s*ABORT\s*,\s*'(?:[^']|'')*'\s*\)$/i.test(part)) {
      fail(`${prefix}: trigger body may only contain SELECT RAISE(ABORT, '...')`);
    }
  }
}

function validateStatement(stmt, label, index) {
  const prefix = `${label} statement ${index + 1}`;
  if (/^CREATE\s+TRIGGER\b/i.test(stmt)) {
    validateTrigger(stmt, prefix);
    return;
  }
  if (!/^CREATE\s+(TABLE|(?:UNIQUE\s+)?INDEX)\s+IF\s+NOT\s+EXISTS\b/i.test(stmt)) {
    fail(`${prefix}: only CREATE TABLE/INDEX/TRIGGER IF NOT EXISTS is allowed`);
  }
  const scrubbed = stripFkActions(stmt);
  const forbidden = /\b(DROP|ALTER|INSERT|UPDATE|DELETE|REPLACE|PRAGMA|ATTACH|DETACH|TRIGGER|VACUUM|REINDEX|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|SELECT|WITH|VIEW|TEMP|TEMPORARY|ANALYZE|LOAD_EXTENSION|EXEC|EXECUTE)\b/i;
  const match = scrubbed.match(forbidden);
  if (match) fail(`${prefix}: forbidden keyword "${match[1]}"`);
  if (/\bsqlite_/i.test(stmt)) fail(`${prefix}: sqlite_ identifiers are not allowed`);

  const createTable = stmt.match(
    /^CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+["`\[]?([A-Za-z_][A-Za-z0-9_]*)["`\]]?/i
  );
  const createIndex = stmt.match(
    /^CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+["`\[]?([A-Za-z_][A-Za-z0-9_]*)["`\]]?\s+ON\s+["`\[]?([A-Za-z_][A-Za-z0-9_]*)/i
  );
  if (createTable) {
    const name = createTable[1].toLowerCase();
    if (PROTECTED_OLD_TABLES.has(name)) fail(`${prefix}: refuses to create protected table ${name}`);
  } else if (createIndex) {
    const indexName = createIndex[1].toLowerCase();
    const tableName = createIndex[2].toLowerCase();
    if (PROTECTED_OLD_TABLES.has(tableName)) fail(`${prefix}: refuses to index protected table ${tableName}`);
    if (indexName.startsWith("sqlite_")) fail(`${prefix}: reserved index name`);
  } else {
    fail(`${prefix}: could not parse CREATE target`);
  }
}

function readStage(root, version) {
  const dir = path.join(root, "cloudflare", "community", "migrations");
  const files = fs.readdirSync(dir)
    .filter((name) => new RegExp(`^0*${version}_[A-Za-z0-9_-]+\\.sql$`).test(name))
    .sort();
  if (files.length === 0) return null;
  if (files.length > 1) fail(`multiple migration files for stage ${version}: ${files.join(", ")}`);
  const name = files[0];
  const full = path.join(dir, name);
  const raw = fs.readFileSync(full);
  const sql = raw.toString("utf8");
  const statements = splitSql(sql, name);
  if (statements.length === 0) fail(`${name}: no statements`);
  statements.forEach((stmt, i) => validateStatement(stmt, name, i));
  return {
    version,
    file: name,
    sha256: crypto.createHash("sha256").update(raw).digest("hex"),
    statements,
  };
}

function render(stages) {
  const sourceLines = stages.map((s) => `//   ${s.file} sha256=${s.sha256}`).join("\n");
  const entries = stages.map((s) => {
    const body = s.statements.map((stmt) => `      ${JSON.stringify(stmt)},`).join("\n");
    return `  ${s.version}: Object.freeze([\n${body}\n  ]),`;
  }).join("\n");
  const versions = stages.map((s) => s.version).join(", ");
  return `// AUTO-GENERATED by scripts/generate_community_schema_init.mjs. DO NOT EDIT.
// Source migrations (controlled additive DDL only):
${sourceLines}
//
// Runtime contract: fixed CREATE TABLE/INDEX/TRIGGER IF NOT EXISTS statements
// from the controlled migrations above only (triggers restrict RAISE(ABORT)
// guards on new tables). No file I/O, no caller-supplied SQL, no admin/HTTP
// surface, no writes to legacy tables (meta/users/sessions/units/revisions/
// idempotency_keys). Callers invoke ensureCommunitySchema(env, stage) only on
// new-feature write paths; read paths must not call it.

import { requireDb } from "./db.js";
import { ApiError, storageUnavailable } from "./errors.js";

const SCHEMA_STAGES = Object.freeze({
${entries}
});

export const COMMUNITY_SCHEMA_STAGES = Object.freeze([${versions}]);

// Only completed stage numbers are cached per D1 binding. Never retain a
// Promise returned from a D1 call across requests: Workers rejects reusing an
// I/O object from another request's context. Concurrent cold requests simply
// run the same idempotent IF NOT EXISTS batch; D1 serializes writers.
const DONE_STAGES = new WeakMap();

function doneStagesFor(db) {
  let done = DONE_STAGES.get(db);
  if (!done) {
    done = new Set();
    DONE_STAGES.set(db, done);
  }
  return done;
}

function assertStage(stage) {
  if (!Number.isInteger(stage) || !Object.prototype.hasOwnProperty.call(SCHEMA_STAGES, stage)) {
    throw new TypeError("unsupported community schema stage");
  }
}

// Ensures exactly one module's controlled stage (2 = email identity/rate
// limits, 3 = feedback/clues). Stages are independent: callers prepare only
// the module they are about to write. Once a stage is marked done for this
// binding the hot path performs no prepare/batch calls at all.
export async function ensureCommunitySchema(env, stage) {
  assertStage(stage);
  const db = requireDb(env);
  const done = doneStagesFor(db);
  if (done.has(stage)) return;
  if (typeof db.batch !== "function") throw storageUnavailable();
  let statements;
  try {
    statements = SCHEMA_STAGES[stage].map((sql) => db.prepare(sql));
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw storageUnavailable();
  }
  try {
    await db.batch(statements);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw storageUnavailable();
  }
  done.add(stage);
}
`;
}

const { check, root } = parseArgs(process.argv.slice(2));
if (!fs.existsSync(path.join(root, "cloudflare", "community", "migrations"))) {
  fail(`migrations directory not found under ${root}`);
}
const stages = [];
for (const version of ALLOWED_STAGES) {
  const stage = readStage(root, version);
  if (stage) stages.push(stage);
}
if (stages.length === 0) fail("no allowed migration stages found (expected 0002)");
const versions = stages.map((s) => s.version);
for (let i = 1; i < versions.length; i += 1) {
  if (versions[i] !== versions[i - 1] + 1) {
    fail(`schema stages must be contiguous starting at 2; got ${versions.join(", ")}`);
  }
}
if (versions[0] !== 2) fail(`schema stage 2 is required; got ${versions.join(", ")}`);

const target = path.join(root, "cloudflare", "community", "schema-init.js");
const output = render(stages);
if (check) {
  if (!fs.existsSync(target)) fail(`missing generated file: ${target}`);
  if (fs.readFileSync(target, "utf8") !== output) {
    fail(`generated file is stale: run node scripts/generate_community_schema_init.mjs`);
  }
  console.log(`schema-init.js up to date: stages ${versions.join(", ")}`);
} else {
  fs.writeFileSync(target, output, "utf8");
  console.log(`wrote ${target}: stages ${versions.join(", ")}`);
}
