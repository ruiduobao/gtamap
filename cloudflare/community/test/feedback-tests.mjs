// Dedicated local tests for the feedback / clue API.
// Runs in-process against a real SQLite (node:sqlite) through the existing
// FakeD1 adapter and both migrations (0001 + 0003). No network, no cloud
// resources, no real personal data (example.org / synthetic files only).

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { FakeD1 } from "./helpers.mjs";
import { handleFeedbackRequest } from "../feedback.js";
import { handleCommunityRequest } from "../handler.js";
import { BaselineIsh, makeEnv } from "./helpers.mjs";

const BASE_URL = "https://gtamap.test";
const NOW_MS = Date.parse("2026-12-17T12:00:00Z");
const MIGRATION_0001 = readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8");
const MIGRATION_0003 = readFileSync(new URL("../migrations/0003_feedback.sql", import.meta.url), "utf8");

function sha256HexBuf(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

function newReceiptToken() {
  return randomBytes(32).toString("base64url");
}

function makeSqlite(withFeedback = true) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec(MIGRATION_0001);
  if (withFeedback) sqlite.exec(MIGRATION_0003);
  return sqlite;
}

function makeHarness(options = {}) {
  const sqlite = options.sqlite || makeSqlite(options.withFeedback !== false);
  const d1 = new FakeD1(sqlite);
  const env = { COMMUNITY_DB: d1, ...(options.env || {}) };
  const state = { nowMs: options.nowMs || NOW_MS };

  async function api(method, path, opts = {}) {
    const headers = new Headers(opts.headers || {});
    let body;
    if (opts.json !== undefined) {
      headers.set("Content-Type", "application/json");
      body = JSON.stringify(opts.json);
    } else if (opts.raw !== undefined) {
      headers.set("Content-Type", opts.contentType || "application/octet-stream");
      body = opts.raw;
    }
    if (opts.cookie) headers.set("Cookie", opts.cookie);
    if (opts.ip) headers.set("CF-Connecting-IP", opts.ip);
    if (method === "POST" && opts.origin !== null) {
      headers.set("Origin", opts.origin || BASE_URL);
    }
    if (opts.referer) headers.set("Referer", opts.referer);
    if (opts.secFetchSite !== undefined) headers.set("Sec-Fetch-Site", opts.secFetchSite);
    const url = BASE_URL + "/api/community/feedback" + path;
    const request = new Request(url, { method, headers, body });
    const queryStart = d1.queries.length;
    const result = await handleFeedbackRequest(
      { request, env: opts.env || env },
      { nowMs: () => state.nowMs }
    );
    const querySqls = d1.queries.slice(queryStart);
    const bytes = new Uint8Array(await result.arrayBuffer());
    const responseType = (result.headers.get("content-type") || "").toLowerCase();
    let text = "";
    let json = null;
    if (responseType.startsWith("application/json")) {
      text = new TextDecoder().decode(bytes);
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }
    return {
      status: result.status, headers: result.headers, bytes, text, json,
      queryCount: querySqls.length, querySqls,
    };
  }

  function addUser(username) {
    const passwordHash = "unused-test-password-hash";
    sqlite.prepare(
      "INSERT INTO users(username, username_key, password_hash, created_at) VALUES (?,?,?,?)"
    ).run(username, username.toLowerCase(), passwordHash, "2026-12-17T00:00:00Z");
    const id = sqlite.prepare("SELECT id FROM users WHERE username_key = ?").get(username.toLowerCase()).id;
    const token = randomBytes(32).toString("base64url");
    const tokenHash = sha256HexBuf(Buffer.from(token, "utf8"));
    sqlite.prepare(
      "INSERT INTO sessions(token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)"
    ).run(tokenHash, Number(id), "2026-12-17T00:00:00Z", "2026-12-24T00:00:00Z");
    return { cookie: `rdb_community_session=${token}`, userId: Number(id), username };
  }

  function addAdmin(userId) {
    sqlite.prepare("INSERT OR IGNORE INTO feedback_admins(user_id, created_at) VALUES (?,?)")
      .run(userId, "2026-12-17T00:00:00Z");
  }

  return { sqlite, d1, env, state, api, addUser, addAdmin };
}

function baseSubmission(overrides = {}) {
  return {
    feedback_type: "data_error",
    description: "The western boundary is offset from the official source.",
    country: "Brazil",
    iso3: "BRA",
    level: "adm1",
    year: 2022,
    source_url: "https://example.org/source/ibge-2022",
    consent: true,
    ...overrides,
  };
}

async function submitLead(h, overrides = {}, opts = {}) {
  const key = opts.key || `idem-${randomBytes(8).toString("hex")}`;
  const token = opts.token || newReceiptToken();
  const res = await h.api("POST", opts.path || "", {
    json: { ...baseSubmission(), ...overrides },
    headers: {
      "Idempotency-Key": key,
      "X-Receipt-Token": token,
      ...(opts.cookie ? { Cookie: opts.cookie } : {}),
      ...(opts.headers || {}),
    },
    ip: opts.ip,
    origin: opts.origin,
  });
  return { res, key, token };
}

function pngBytes(extraSize = 0) {
  const sig = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const out = new Uint8Array(sig.length + extraSize);
  out.set(sig, 0);
  for (let i = sig.length; i < out.length; i += 1) out[i] = (i * 31 + 7) & 0xff;
  return out;
}

async function uploadFile(h, { filename = "evidence.png", bytes = pngBytes(16), contentType = "image/png", sha = true } = {}) {
  const digest = sha256HexBuf(Buffer.from(bytes));
  const init = await h.api("POST", "/uploads", {
    json: {
      filename,
      content_type: contentType,
      size_bytes: bytes.byteLength,
      ...(sha ? { sha256: digest } : {}),
    },
  });
  if (init.status !== 201) return { init };
  const { upload_id: uploadId, upload_token: uploadToken, chunk_size: chunkSize, chunk_count: chunkCount } = init.json;
  const chunks = [];
  for (let i = 0; i < chunkCount; i += 1) {
    const start = i * chunkSize;
    const end = Math.min(bytes.byteLength, start + chunkSize);
    chunks.push(bytes.slice(start, end));
  }
  return { init, uploadId, uploadToken, chunks, digest, chunkSize, chunkCount };
}

async function uploadAllChunks(h, up, indexes = null) {
  const results = [];
  const order = indexes || up.chunks.map((_, i) => i);
  for (const i of order) {
    const r = await h.api("POST", `/uploads/${up.uploadId}/chunks/${i}`, {
      raw: up.chunks[i],
      headers: { "X-Upload-Token": up.uploadToken },
    });
    results.push(r);
  }
  return results;
}

function assertNoWriteQueries(res, label) {
  assert.ok(res.queryCount <= 50, `${label} queries=${res.queryCount}`);
  for (const sql of res.querySqls) {
    assert.ok(
      !/^\s*(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|REPLACE)\b/i.test(sql),
      `${label} must not write; saw: ${sql.slice(0, 120)}`
    );
  }
}

function assertPrivateHeaders(headers) {
  assert.equal(headers.get("access-control-allow-origin"), null);
  assert.equal(headers.get("x-content-type-options"), "nosniff");
  assert.equal(headers.get("cache-control"), "private, no-store");
  assert.match(headers.get("content-security-policy") || "", /sandbox/);
  assert.match(headers.get("content-disposition") || "", /^attachment; filename=".+"; filename\*=UTF-8''/);
  assert.equal(headers.get("content-type"), "application/octet-stream");
  assert.equal(headers.get("referrer-policy"), "no-referrer");
}

test("status: base available before feedback tables, initialized false, can_review false, no writes", async () => {
  const sqlite = makeSqlite(false);
  const h = makeHarness({ sqlite });
  const before = h.sqlite.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table'").get().n;
  const res = await h.api("GET", "/status");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("access-control-allow-origin"), null);
  assert.equal(res.json.available, true);
  assert.equal(res.json.initialized, false);
  assert.equal(res.json.authenticated, false);
  assert.equal(res.json.username, null);
  assert.equal(res.json.can_review, false);
  assert.deepEqual(res.json.limits, {
    max_files: 3,
    max_file_bytes: 4194304,
    max_total_bytes: 8388608,
    chunk_size: 524288,
    max_chunks_per_file: 8,
    max_description_chars: 5000,
    upload_ttl_seconds: 86400,
  });
  assert.deepEqual(res.json.allowed_extensions, ["png", "jpg", "jpeg", "webp", "gif", "pdf", "txt", "csv", "json", "geojson", "zip"]);
  assert.deepEqual(res.json.types, ["data_error", "missing", "boundary", "attribute", "feature", "other"]);
  assert.deepEqual(res.json.levels, ["adm0", "adm1", "adm2"]);
  const after = h.sqlite.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table'").get().n;
  assert.equal(after, before, "GET /status must not create tables");

  h.sqlite.exec(MIGRATION_0003);
  const res2 = await h.api("GET", "/status");
  assert.equal(res2.json.available, true);
  assert.equal(res2.json.initialized, true);
  assert.equal(res2.json.can_review, false);

  // Frozen service or missing binding => available false.
  const frozen = makeHarness({ env: { COMMUNITY_FREEZE: "1" } });
  const fr = await frozen.api("GET", "/status");
  assert.equal(fr.status, 200);
  assert.equal(fr.json.available, false);
  assert.equal(fr.json.can_review, false);

  const noDb = makeHarness({ env: { COMMUNITY_DB: undefined } });
  const nd = await noDb.api("GET", "/status");
  assert.equal(nd.status, 200);
  assert.equal(nd.json.available, false);
  assert.equal(nd.json.initialized, false);
  assert.equal(nd.json.can_review, false);
});

test("old community handler routes still behave unchanged (GET /api/community/status)", async () => {
  const sqlite = makeSqlite(false);
  const d1 = new FakeD1(sqlite);
  const env = makeEnv(sqlite);
  env.env.COMMUNITY_DB = d1;
  const baseline = new BaselineIsh();
  const request = new Request(BASE_URL + "/api/community/status");
  const response = await handleCommunityRequest(
    { request, env: { COMMUNITY_DB: d1 } },
    { getBaseline: async () => baseline }
  );
  assert.equal(response.status, 200);
  const json = JSON.parse(await response.text());
  assert.equal(json.community.binding, "COMMUNITY_DB");
  assert.equal(json.community.storage_available, true);
});

test("text-only submission: receipt, privacy, idempotency, receipt token security, reviewer flow", async () => {
  const h = makeHarness();
  const reporter = h.addUser("reporter1");
  const other = h.addUser("other1");
  const reviewer = h.addUser("reviewer1");
  h.addAdmin(reviewer.userId);

  // Missing receipt token and idempotency key rejected.
  const noToken = await h.api("POST", "", {
    json: baseSubmission(),
    headers: { "Idempotency-Key": "k-no-token" },
  });
  assert.equal(noToken.status, 400);
  assert.equal(noToken.json.error, "missing_receipt_token");

  const noKey = await h.api("POST", "", {
    json: baseSubmission(),
    headers: { "X-Receipt-Token": newReceiptToken() },
  });
  assert.equal(noKey.status, 400);
  assert.equal(noKey.json.error, "missing_idempotency_key");

  const first = await submitLead(h, { contact_email: "reporter@example.org" }, { cookie: reporter.cookie, key: "idem-text-001", token: newReceiptToken() });
  assert.equal(first.res.status, 201, first.res.text);
  const receiptId = first.res.json.receipt_id;
  assert.match(receiptId, /^fb_[a-f0-9]{24}$/);
  assert.equal(first.res.json.status, "new");
  assert.match(first.res.json.received_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.equal(first.res.json.receipt_token, undefined, "plaintext receipt token must never be returned");
  assert.deepEqual(first.res.json.attachments, []);
  assert.equal(first.res.headers.get("cache-control"), "no-store");
  assert.equal(first.res.headers.get("access-control-allow-origin"), null);

  // Email is stored privately in D1, never in the submission response/receipt.
  const dbReport = h.sqlite.prepare("SELECT * FROM feedback_reports WHERE receipt_id = ?").get(receiptId);
  assert.equal(dbReport.contact_email, "reporter@example.org");
  assert.equal(dbReport.submitter_user_id, reporter.userId);
  assert.equal(dbReport.submitter_username, "reporter1");
  assert.match(dbReport.receipt_token_hash, /^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(first.res.json).includes("reporter@example.org"));
  assert.ok(!JSON.stringify(first.res.json).includes(first.token));

  // Replay with same key/body/token returns 200 and the same receipt, no token.
  const replay = await submitLead(h, { contact_email: "reporter@example.org" }, { cookie: reporter.cookie, key: "idem-text-001", token: first.token });
  assert.equal(replay.res.status, 200, replay.res.text);
  assert.deepEqual(replay.res.json, first.res.json);
  assert.equal(replay.res.json.receipt_token, undefined);
  const storedIdem = h.sqlite.prepare("SELECT response_json FROM feedback_idempotency WHERE scope = ? AND key_hash = ?")
    .get(`u:${reporter.userId}`, sha256HexBuf(Buffer.from("idem-text-001", "utf8")));
  assert.ok(storedIdem && !storedIdem.response_json.includes(first.token), "plaintext token must not be stored in idempotency response");

  // Different payload with same key => conflict.
  const conflict = await submitLead(h, { description: "A different description for the same key." }, { cookie: reporter.cookie, key: "idem-text-001", token: first.token });
  assert.equal(conflict.res.status, 409);
  assert.equal(conflict.res.json.error, "idempotency_key_conflict");

  // Same key/body but a different receipt token cannot replay the receipt.
  const stolenToken = await submitLead(h, { contact_email: "reporter@example.org" }, { cookie: reporter.cookie, key: "idem-text-001", token: newReceiptToken() });
  assert.equal(stolenToken.res.status, 409);
  assert.equal(stolenToken.res.json.error, "idempotency_key_conflict");

  // Anonymous replay with predictable key + same body but no matching token cannot read receipt.
  const predictableKey = "feedback-20261217-0001";
  const anon1 = await submitLead(h, { iso3: "PER", country: "Peru", source_url: "https://example.org/peru" }, { key: predictableKey });
  assert.equal(anon1.res.status, 201, anon1.res.text);
  const anonReplay = await submitLead(h, { iso3: "PER", country: "Peru", source_url: "https://example.org/peru" }, { key: predictableKey, token: anon1.token });
  assert.equal(anonReplay.res.status, 200);
  assert.equal(anonReplay.res.json.receipt_id, anon1.res.json.receipt_id);
  assert.equal(anonReplay.res.json.receipt_token, undefined);
  const anonSteal = await submitLead(h, { iso3: "PER", country: "Peru", source_url: "https://example.org/peru" }, { key: predictableKey, token: newReceiptToken() });
  assert.equal(anonSteal.res.status, 409);

  // Receipt lookup requires exact token, returns no email/token.
  const receipt = await h.api("GET", `/receipts/${receiptId}`, {
    headers: { "X-Receipt-Token": first.token },
  });
  assert.equal(receipt.status, 200, receipt.text);
  assert.equal(receipt.json.receipt_id, receiptId);
  assert.equal(receipt.json.description, first.res.json.description ?? baseSubmission().description);
  assert.equal(receipt.json.status, "new");
  assert.equal(receipt.json.contact_email, undefined);
  assert.equal(receipt.json.receipt_token, undefined);
  assert.ok(!receipt.text.includes("reporter@example.org"));
  const wrongReceiptTok = await h.api("GET", `/receipts/${receiptId}`, {
    headers: { "X-Receipt-Token": newReceiptToken() },
  });
  assert.equal(wrongReceiptTok.status, 404);
  assert.equal(wrongReceiptTok.json.error, "receipt_not_found");
  const noReceiptTok = await h.api("GET", `/receipts/${receiptId}`);
  assert.equal(noReceiptTok.status, 404);

  // Reviewer endpoints: anonymous 401, ordinary user 403, admin 200.
  const anonList = await h.api("GET", "/reports");
  assert.equal(anonList.status, 401);
  assert.equal(anonList.json.error, "auth_required");
  const otherList = await h.api("GET", "/reports", { cookie: other.cookie });
  assert.equal(otherList.status, 403);
  assert.equal(otherList.json.error, "maintainer_required");
  const anonDetail = await h.api("GET", `/reports/${receiptId}`);
  assert.equal(anonDetail.status, 401);
  const otherDetail = await h.api("GET", `/reports/${receiptId}`, { cookie: other.cookie });
  assert.equal(otherDetail.status, 403);
  const otherReview = await h.api("POST", `/reports/${receiptId}/review`, {
    json: { status: "accepted" }, cookie: other.cookie,
  });
  assert.equal(otherReview.status, 403);

  const list = await h.api("GET", "/reports", { cookie: reviewer.cookie });
  assert.equal(list.status, 200, list.text);
  assert.equal(list.json.items.length, 2);
  const listed = list.json.items.find((item) => item.receipt_id === receiptId);
  assert.ok(listed, "reviewer list should include the reporter receipt");
  assert.equal(listed.contact_email, "reporter@example.org");
  assert.equal(listed.attachment_count, 0);
  assert.equal(listed.receipt_token, undefined);

  const detail = await h.api("GET", `/reports/${receiptId}`, { cookie: reviewer.cookie });
  assert.equal(detail.status, 200, detail.text);
  assert.equal(detail.json.contact_email, "reporter@example.org");
  assert.equal(detail.json.review_log.length, 0);

  const review = await h.api("POST", `/reports/${receiptId}/review`, {
    json: { status: "triaged", note: "Looks reproducible." }, cookie: reviewer.cookie,
  });
  assert.equal(review.status, 200, review.text);
  assert.equal(review.json.status, "triaged");
  const detail2 = await h.api("GET", `/reports/${receiptId}`, { cookie: reviewer.cookie });
  assert.equal(detail2.json.status, "triaged");
  assert.equal(detail2.json.review_log.length, 1);
  assert.equal(detail2.json.review_log[0].from_status, "new");
  assert.equal(detail2.json.review_log[0].to_status, "triaged");
  assert.equal(detail2.json.review_log[0].actor_username, "reviewer1");
  assert.equal(detail2.json.review_log[0].note, "Looks reproducible.");

  // Review log is append-only.
  assert.throws(() => h.sqlite.prepare("UPDATE feedback_review_log SET note = 'x'").run(), /immutable/);
  assert.throws(() => h.sqlite.prepare("DELETE FROM feedback_review_log").run(), /immutable/);

  // Status reflects authenticated reviewer only with explicit D1 admin row.
  const stReporter = await h.api("GET", "/status", { cookie: reporter.cookie });
  assert.equal(stReporter.json.authenticated, true);
  assert.equal(stReporter.json.username, "reporter1");
  assert.equal(stReporter.json.can_review, false);
  const stReviewer = await h.api("GET", "/status", { cookie: reviewer.cookie });
  assert.equal(stReviewer.json.authenticated, true);
  assert.equal(stReviewer.json.can_review, true);
  const stOther = await h.api("GET", "/status", { cookie: other.cookie });
  assert.equal(stOther.json.can_review, false);
});

test("file-only submission: chunked BLOB upload, resume, complete, atomic attach, private download", async () => {
  const h = makeHarness();
  const reviewer = h.addUser("reviewer2");
  h.addAdmin(reviewer.userId);
  const otherUser = h.addUser("ordinary2");
  const bytes = pngBytes(700_000 - 8); // > 1 chunk => 2 chunks (524288 + 175712)
  assert.equal(bytes.byteLength, 700_000);
  const up = await uploadFile(h, { filename: "evidence.png", bytes, contentType: "image/png" });
  assert.equal(up.init.status, 201, up.init.text);
  assert.equal(up.init.json.chunk_size, 524288);
  assert.equal(up.init.json.chunk_count, 2);
  assert.match(up.init.json.upload_id, /^up_[a-f0-9]{24}$/);
  assert.equal(up.init.json.status, "init");

  // Out-of-order chunk 1 first, then resume status, then chunk 0, with an idempotent retry.
  const r1 = await h.api("POST", `/uploads/${up.uploadId}/chunks/1`, {
    raw: up.chunks[1], headers: { "X-Upload-Token": up.uploadToken },
  });
  assert.equal(r1.status, 200, r1.text);
  assert.equal(r1.json.received_chunks, 1);
  let st = await h.api("GET", `/uploads/${up.uploadId}`, { headers: { "X-Upload-Token": up.uploadToken } });
  assert.equal(st.status, 200);
  assert.deepEqual(st.json.received_indexes, [1]);
  assert.equal(st.json.status, "uploading");

  // Complete before all chunks => 409 upload_incomplete, nothing attached yet.
  const early = await h.api("POST", `/uploads/${up.uploadId}/complete`, {
    json: {}, headers: { "X-Upload-Token": up.uploadToken },
  });
  assert.equal(early.status, 409);
  assert.equal(early.json.error, "upload_incomplete");
  assert.equal(early.json.received_chunks, 1);

  const r0 = await h.api("POST", `/uploads/${up.uploadId}/chunks/0`, {
    raw: up.chunks[0], headers: { "X-Upload-Token": up.uploadToken },
  });
  assert.equal(r0.status, 200, r0.text);
  const r0Retry = await h.api("POST", `/uploads/${up.uploadId}/chunks/0`, {
    raw: up.chunks[0], headers: { "X-Upload-Token": up.uploadToken },
  });
  assert.equal(r0Retry.status, 200);
  assert.equal(r0Retry.json.received_chunks, 2);
  st = await h.api("GET", `/uploads/${up.uploadId}`, { headers: { "X-Upload-Token": up.uploadToken } });
  assert.deepEqual(st.json.received_indexes, [0, 1]);

  // Stored chunks are raw BLOBs in D1, no base64 column.
  const chunkRows = h.sqlite.prepare("SELECT chunk_index, typeof(blob_data) AS t, length(blob_data) AS n, sha256 FROM feedback_upload_chunks WHERE upload_id = ? ORDER BY chunk_index").all(up.uploadId);
  assert.equal(chunkRows.length, 2);
  assert.equal(chunkRows[0].t, "blob");
  assert.equal(chunkRows[0].n, 524288);
  assert.equal(chunkRows[1].n, 175712);
  assert.equal(chunkRows[0].sha256, sha256HexBuf(Buffer.from(up.chunks[0])));
  assert.equal(chunkRows[1].sha256, sha256HexBuf(Buffer.from(up.chunks[1])));
  const cols = h.sqlite.prepare("PRAGMA table_info(feedback_upload_chunks)").all().map((c) => c.name);
  assert.ok(cols.includes("blob_data"));
  assert.ok(!cols.includes("data_b64"));

  const complete = await h.api("POST", `/uploads/${up.uploadId}/complete`, {
    json: {}, headers: { "X-Upload-Token": up.uploadToken },
  });
  assert.equal(complete.status, 200, complete.text);
  assert.ok(complete.queryCount <= 50, `complete queries=${complete.queryCount}`);
  assert.equal(complete.json.status, "ready");
  assert.equal(complete.json.sha256, up.digest);
  assert.equal(complete.json.size_bytes, 700_000);
  const completeAgain = await h.api("POST", `/uploads/${up.uploadId}/complete`, {
    json: {}, headers: { "X-Upload-Token": up.uploadToken },
  });
  assert.equal(completeAgain.status, 200);
  assert.equal(completeAgain.json.sha256, up.digest);

  // File-only submission: description omitted; upload+token attached.
  const token = newReceiptToken();
  const submit = await h.api("POST", "", {
    json: {
      feedback_type: "boundary",
      iso3: "BRA",
      level: "adm1",
      year: 2025,
      consent: true,
      attachments: [{ upload_id: up.uploadId, upload_token: up.uploadToken }],
    },
    headers: { "Idempotency-Key": "idem-file-001", "X-Receipt-Token": token },
  });
  assert.equal(submit.status, 201, submit.text);
  assert.equal(submit.json.status, "new");
  assert.equal(submit.json.receipt_token, undefined);
  assert.equal(submit.json.attachments.length, 1);
  const attachment = submit.json.attachments[0];
  assert.match(attachment.attachment_id, /^att_[a-f0-9]{24}$/);
  assert.equal(attachment.filename, "evidence.png");
  assert.equal(attachment.content_type, "image/png");
  assert.equal(attachment.size_bytes, 700_000);
  assert.equal(attachment.sha256, up.digest);
  const uploadRow = h.sqlite.prepare("SELECT status, report_id, expires_at FROM feedback_uploads WHERE upload_id = ?").get(up.uploadId);
  assert.equal(uploadRow.status, "attached");
  assert.equal(uploadRow.report_id, submit.json.receipt_id);
  assert.equal(uploadRow.expires_at, null);

  // Replay after attach succeeds before attachment-state checks; same receipt, no token.
  const replay = await h.api("POST", "", {
    json: {
      feedback_type: "boundary",
      iso3: "BRA",
      level: "adm1",
      year: 2025,
      consent: true,
      attachments: [{ upload_id: up.uploadId, upload_token: up.uploadToken }],
    },
    headers: { "Idempotency-Key": "idem-file-001", "X-Receipt-Token": token },
  });
  assert.equal(replay.status, 200, replay.text);
  assert.deepEqual(replay.json, submit.json);
  assert.equal(replay.json.receipt_token, undefined);

  // A different submission key cannot reuse the already-attached upload.
  const reuse = await h.api("POST", "", {
    json: {
      feedback_type: "boundary",
      consent: true,
      attachments: [{ upload_id: up.uploadId, upload_token: up.uploadToken }],
    },
    headers: { "Idempotency-Key": "idem-file-002", "X-Receipt-Token": newReceiptToken() },
  });
  assert.equal(reuse.status, 409);
  assert.equal(reuse.json.error, "attachment_already_used");

  // Receipt lookup exposes metadata only (no upload/receipt token/email).
  const receipt = await h.api("GET", `/receipts/${submit.json.receipt_id}`, {
    headers: { "X-Receipt-Token": token },
  });
  assert.equal(receipt.status, 200, receipt.text);
  assert.equal(receipt.json.attachments[0].attachment_id, attachment.attachment_id);
  assert.ok(!receipt.text.includes(up.uploadToken));
  assert.ok(!receipt.text.includes(token));
  assert.equal(receipt.json.contact_email, undefined);

  // Private download for receipt holder: exact bytes + attachment-only headers.
  const dlHolder = await h.api("GET", `/attachments/${attachment.attachment_id}/download`, {
    headers: { "X-Receipt-Token": token },
  });
  assert.equal(dlHolder.status, 200, dlHolder.text);
  assert.deepEqual(Buffer.from(dlHolder.bytes), Buffer.from(bytes));
  assertPrivateHeaders(dlHolder.headers);

  // Wrong receipt token / no auth / other ordinary user cannot download.
  const dlWrong = await h.api("GET", `/attachments/${attachment.attachment_id}/download`, {
    headers: { "X-Receipt-Token": newReceiptToken() },
  });
  assert.equal(dlWrong.status, 403);
  const dlAnon = await h.api("GET", `/attachments/${attachment.attachment_id}/download`);
  assert.equal(dlAnon.status, 401);
  const dlOther = await h.api("GET", `/attachments/${attachment.attachment_id}/download`, { cookie: otherUser.cookie });
  assert.equal(dlOther.status, 403);
  const noPublicAttachment = await h.api("GET", `/attachments/${attachment.attachment_id}`);
  assert.equal(noPublicAttachment.status, 404);

  // Reviewer session can download without receipt token.
  const dlReviewer = await h.api("GET", `/attachments/${attachment.attachment_id}/download`, { cookie: reviewer.cookie });
  assert.equal(dlReviewer.status, 200);
  assert.deepEqual(Buffer.from(dlReviewer.bytes), Buffer.from(bytes));
  assertPrivateHeaders(dlReviewer.headers);

  // Reviewer detail lists attachment metadata and no tokens.
  const detail = await h.api("GET", `/reports/${submit.json.receipt_id}`, { cookie: reviewer.cookie });
  assert.equal(detail.status, 200, detail.text);
  assert.equal(detail.json.attachments.length, 1);
  assert.equal(detail.json.attachments[0].size_bytes, 700_000);
  assert.ok(!detail.text.includes(up.uploadToken));
  assert.ok(!detail.text.includes(token));

  // Attached files are never treated as expired: advance > TTL, trigger cleanup
  // with a new upload, and confirm attached rows/chunks/data remain downloadable.
  h.state.nowMs += 24 * 3600 * 1000 + 1000;
  const afterTtlInit = await uploadFile(h, { filename: "after-ttl.png", bytes: pngBytes(12) });
  assert.equal(afterTtlInit.init.status, 201, afterTtlInit.init.text);
  const stillUpload = h.sqlite.prepare("SELECT status, report_id FROM feedback_uploads WHERE upload_id = ?").get(up.uploadId);
  assert.equal(stillUpload.status, "attached");
  assert.equal(stillUpload.report_id, submit.json.receipt_id);
  const stillChunks = h.sqlite.prepare("SELECT COUNT(*) AS n FROM feedback_upload_chunks WHERE upload_id = ?").get(up.uploadId);
  assert.equal(Number(stillChunks.n), 2);
  const dlReviewerLater = await h.api("GET", `/attachments/${attachment.attachment_id}/download`, { cookie: reviewer.cookie });
  assert.equal(dlReviewerLater.status, 200);
  assert.deepEqual(Buffer.from(dlReviewerLater.bytes), Buffer.from(bytes));
  const dlHolderLater = await h.api("GET", `/attachments/${attachment.attachment_id}/download`, {
    headers: { "X-Receipt-Token": token },
  });
  assert.equal(dlHolderLater.status, 200);
  assert.deepEqual(Buffer.from(dlHolderLater.bytes), Buffer.from(bytes));
});

test("maximum 4 MiB file: 8 BLOB chunks, finalize, submit, exact private download", async () => {
  const h = makeHarness();
  const bytes = pngBytes(4 * 1024 * 1024 - 8);
  assert.equal(bytes.byteLength, 4 * 1024 * 1024);
  const up = await uploadFile(h, { filename: "max.png", bytes, contentType: "image/png" });
  assert.equal(up.init.status, 201, up.init.text);
  assert.equal(up.chunkCount, 8);
  assert.equal(up.chunkSize, 524288);
  await uploadAllChunks(h, up);
  const done = await h.api("POST", `/uploads/${up.uploadId}/complete`, {
    json: {}, headers: { "X-Upload-Token": up.uploadToken },
  });
  assert.equal(done.status, 200, done.text);
  assert.ok(done.queryCount <= 50, `4MiB complete queries=${done.queryCount}`);
  assert.equal(done.json.sha256, up.digest);
  const rowSizes = h.sqlite.prepare("SELECT chunk_index, length(blob_data) AS n FROM feedback_upload_chunks WHERE upload_id = ? ORDER BY chunk_index").all(up.uploadId);
  assert.equal(rowSizes.length, 8);
  assert.ok(rowSizes.every((r) => Number(r.n) === 524288));
  assert.ok(rowSizes.every((r) => Number(r.n) < 2 * 1024 * 1024));

  const token = newReceiptToken();
  const submit = await h.api("POST", "", {
    json: {
      feedback_type: "other",
      consent: true,
      attachments: [{ upload_id: up.uploadId, upload_token: up.uploadToken }],
    },
    headers: { "Idempotency-Key": "idem-max-4mib-1", "X-Receipt-Token": token },
  });
  assert.equal(submit.status, 201, submit.text);
  const att = submit.json.attachments[0];
  assert.equal(att.size_bytes, 4 * 1024 * 1024);
  const dl = await h.api("GET", `/attachments/${att.attachment_id}/download`, {
    headers: { "X-Receipt-Token": token },
  });
  assert.equal(dl.status, 200, dl.text);
  assert.equal(dl.bytes.byteLength, 4 * 1024 * 1024);
  assert.equal(sha256HexBuf(Buffer.from(dl.bytes)), up.digest);
  assertPrivateHeaders(dl.headers);
});

test("upload validation: ext allowlist, magic sniffing, checksum, chunk size, token, abort, expiry", async () => {
  const h = makeHarness();

  // Disallowed extensions and bad sizes.
  for (const filename of ["evil.svg", "page.html", "script.js", "run.exe", "noext", "a/b.png"]) {
    const r = await h.api("POST", "/uploads", { json: { filename, size_bytes: 10 } });
    assert.equal(r.status, 400, `${filename}: ${r.text}`);
    assert.ok(["invalid_file_type", "invalid_filename"].includes(r.json.error));
  }
  const tooBig = await h.api("POST", "/uploads", { json: { filename: "big.png", size_bytes: 4 * 1024 * 1024 + 1 } });
  assert.equal(tooBig.status, 400);
  assert.equal(tooBig.json.error, "invalid_size");
  const zero = await h.api("POST", "/uploads", { json: { filename: "zero.png", size_bytes: 0 } });
  assert.equal(zero.status, 400);
  const unknown = await h.api("POST", "/uploads", { json: { filename: "a.png", size_bytes: 1, extra: 1 } });
  assert.equal(unknown.status, 400);
  assert.equal(unknown.json.error, "unknown_field");
  const wrongType = await h.api("POST", "/uploads", { json: { filename: "a.png", size_bytes: 1, content_type: "image/svg+xml" } });
  assert.equal(wrongType.status, 400);
  assert.equal(wrongType.json.error, "invalid_content_type");

  // HTML bytes disguised as .png are rejected at complete.
  const badUp = await uploadFile(h, { filename: "fake.png", bytes: new TextEncoder().encode("<html><body>not png</body></html>") });
  assert.equal(badUp.init.status, 201);
  await uploadAllChunks(h, badUp);
  const badComplete = await h.api("POST", `/uploads/${badUp.uploadId}/complete`, {
    json: {}, headers: { "X-Upload-Token": badUp.uploadToken },
  });
  assert.equal(badComplete.status, 422);
  assert.equal(badComplete.json.error, "invalid_file_content");

  // Declared SHA mismatch is detected at complete.
  const bytes = pngBytes(32);
  const wrongShaInit = await h.api("POST", "/uploads", {
    json: {
      filename: "sha.png", content_type: "image/png", size_bytes: bytes.byteLength,
      sha256: "0".repeat(64),
    },
  });
  assert.equal(wrongShaInit.status, 201, wrongShaInit.text);
  const wrongShaUp = {
    uploadId: wrongShaInit.json.upload_id,
    uploadToken: wrongShaInit.json.upload_token,
    chunks: [bytes],
    chunkSize: wrongShaInit.json.chunk_size,
    chunkCount: wrongShaInit.json.chunk_count,
  };
  await uploadAllChunks(h, wrongShaUp);
  const badSha = await h.api("POST", `/uploads/${wrongShaUp.uploadId}/complete`, {
    json: {}, headers: { "X-Upload-Token": wrongShaUp.uploadToken },
  });
  assert.equal(badSha.status, 422);
  assert.equal(badSha.json.error, "checksum_mismatch");

  // Wrong chunk size, wrong content type, wrong token, out-of-range index.
  const good = await uploadFile(h, { filename: "ok.png", bytes: pngBytes(100) });
  const wrongSize = await h.api("POST", `/uploads/${good.uploadId}/chunks/0`, {
    raw: pngBytes(99), headers: { "X-Upload-Token": good.uploadToken },
  });
  assert.equal(wrongSize.status, 400);
  assert.equal(wrongSize.json.error, "invalid_chunk_size");
  const wrongCt = await h.api("POST", `/uploads/${good.uploadId}/chunks/0`, {
    raw: good.chunks[0], contentType: "image/png", headers: { "X-Upload-Token": good.uploadToken },
  });
  assert.equal(wrongCt.status, 415);
  const wrongTok = await h.api("POST", `/uploads/${good.uploadId}/chunks/0`, {
    raw: good.chunks[0], headers: { "X-Upload-Token": "wrong-token" },
  });
  assert.equal(wrongTok.status, 403);
  assert.equal(wrongTok.json.error, "upload_token_invalid");
  const noTok = await h.api("GET", `/uploads/${good.uploadId}`);
  assert.equal(noTok.status, 401);
  assert.equal(noTok.json.error, "upload_token_required");
  const badIndex = await h.api("POST", `/uploads/${good.uploadId}/chunks/2`, {
    raw: good.chunks[0], headers: { "X-Upload-Token": good.uploadToken },
  });
  assert.equal(badIndex.status, 400);
  assert.equal(badIndex.json.error, "invalid_chunk_index");
  const badId = await h.api("POST", "/uploads/not-an-id/chunks/0", {
    raw: good.chunks[0], headers: { "X-Upload-Token": good.uploadToken },
  });
  assert.equal(badId.status, 400);
  assert.equal(badId.json.error, "invalid_upload_id");

  // Abort deletes pending row/chunks; status becomes 404.
  const abort = await h.api("POST", `/uploads/${good.uploadId}/abort`, {
    json: {}, headers: { "X-Upload-Token": good.uploadToken },
  });
  assert.equal(abort.status, 200);
  assert.equal(abort.json.status, "aborted");
  const gone = await h.api("GET", `/uploads/${good.uploadId}`, { headers: { "X-Upload-Token": good.uploadToken } });
  assert.equal(gone.status, 404);

  // Text formats: valid UTF-8 accepted, invalid UTF-8 / invalid JSON rejected.
  const txt = await uploadFile(h, { filename: "notes.txt", bytes: new TextEncoder().encode("plain notes\n"), contentType: "text/plain" });
  assert.equal(txt.init.status, 201);
  await uploadAllChunks(h, txt);
  const txtDone = await h.api("POST", `/uploads/${txt.uploadId}/complete`, {
    json: {}, headers: { "X-Upload-Token": txt.uploadToken },
  });
  assert.equal(txtDone.status, 200, txtDone.text);
  const badJson = await uploadFile(h, { filename: "bad.geojson", bytes: new TextEncoder().encode("{not json"), contentType: "application/geo+json" });
  await uploadAllChunks(h, badJson);
  const badJsonDone = await h.api("POST", `/uploads/${badJson.uploadId}/complete`, {
    json: {}, headers: { "X-Upload-Token": badJson.uploadToken },
  });
  assert.equal(badJsonDone.status, 422);
  assert.equal(badJsonDone.json.error, "invalid_file_content");

  // Expiry: after 24h the upload is 410 on access; next init cleans it up.
  const exp = await uploadFile(h, { filename: "expiring.png", bytes: pngBytes(10) });
  await uploadAllChunks(h, exp);
  h.state.nowMs += 24 * 3600 * 1000 + 1000;
  const expStatus = await h.api("GET", `/uploads/${exp.uploadId}`, { headers: { "X-Upload-Token": exp.uploadToken } });
  assert.equal(expStatus.status, 410);
  assert.equal(expStatus.json.error, "upload_expired");
  const nextInit = await uploadFile(h, { filename: "later.png", bytes: pngBytes(10) });
  assert.equal(nextInit.init.status, 201);
  const cleaned = h.sqlite.prepare("SELECT 1 AS x FROM feedback_uploads WHERE upload_id = ?").get(exp.uploadId);
  assert.equal(cleaned, undefined);
  const cleanedChunks = h.sqlite.prepare("SELECT COUNT(*) AS n FROM feedback_upload_chunks WHERE upload_id = ?").get(exp.uploadId);
  assert.equal(Number(cleanedChunks.n), 0, "expired pending upload chunks must be deleted");
});

test("submission validation, privacy and anti-abuse: empty/both, honeypot, fields, CORS/origin, limits", async () => {
  const h = makeHarness();

  // Empty submission (no text, no attachments).
  const empty = await h.api("POST", "", {
    json: { feedback_type: "other", consent: true },
    headers: { "Idempotency-Key": "idem-empty-1", "X-Receipt-Token": newReceiptToken() },
  });
  assert.equal(empty.status, 400);
  assert.equal(empty.json.error, "empty_submission");

  const invalids = [
    [{ description: "x", consent: false }, "consent_required"],
    [{ description: "x", feedback_type: "bogus" }, "invalid_feedback_type"],
    [{ description: "x", level: "adm9" }, "invalid_level"],
    [{ description: "x", year: 1800 }, "invalid_year"],
    [{ description: "x", year: "2025" }, "invalid_year"],
    [{ description: "x", source_url: "javascript:alert(1)" }, "invalid_source_url"],
    [{ description: "x", source_url: "ftp://example.org/x" }, "invalid_source_url"],
    [{ description: "x", contact_email: "not-an-email" }, "invalid_email"],
    [{ description: "x", iso3: "bra" }, "invalid_iso3"],
    [{ description: "x", extra: "nope" }, "unknown_field"],
  ];
  let idx = 0;
  for (const [override, code] of invalids) {
    idx += 1;
    const r = await submitLead(h, override, { key: `idem-invalid-${idx}`, token: newReceiptToken() });
    assert.equal(r.res.status, 400, `${code}: ${r.res.text}`);
    assert.equal(r.res.json.error, code);
  }

  // Honeypot filled => rejected as spam.
  const spam = await submitLead(h, { website: "http://spam.example" }, { key: "idem-spam-1" });
  assert.equal(spam.res.status, 400);
  assert.equal(spam.res.json.error, "spam_detected");
  const spamCompany = await submitLead(h, { company: "spam co" }, { key: "idem-spam-2" });
  assert.equal(spamCompany.res.status, 400);
  assert.equal(spamCompany.res.json.error, "spam_detected");

  // Cross-origin write rejected; OPTIONS never gets CORS; /feedback/ trailing slash accepted.
  const cross = await submitLead(h, {}, { key: "idem-cross-1", origin: "https://evil.example" });
  assert.equal(cross.res.status, 403);
  assert.equal(cross.res.json.error, "cross_origin_forbidden");
  const options = await h.api("OPTIONS", "/status", { headers: { Origin: BASE_URL, "Access-Control-Request-Method": "GET" } });
  assert.equal(options.status, 405);
  assert.equal(options.headers.get("access-control-allow-origin"), null);

  const slash = await submitLead(h, {}, { key: "idem-slash-1", path: "/" });
  assert.equal(slash.res.status, 201, slash.res.text);

  // Rate limit submit: 5 per 10 minutes per client IP (already used 1 on this IP above).
  const ip = "203.0.113.7";
  for (let i = 0; i < 5; i += 1) {
    const r = await submitLead(h, { description: `rate test ${i}` }, { key: `idem-rate-${i}`, ip });
    assert.equal(r.res.status, 201, `submit ${i}: ${r.res.text}`);
  }
  const limited = await submitLead(h, { description: "rate test overflow" }, { key: "idem-rate-over", ip });
  assert.equal(limited.res.status, 429);
  assert.equal(limited.res.json.error, "rate_limited");
  assert.ok(Number(limited.res.headers.get("retry-after")) > 0);
  // Different IP unaffected.
  const otherIp = await submitLead(h, { description: "other ip" }, { key: "idem-other-ip", ip: "203.0.113.8" });
  assert.equal(otherIp.res.status, 201);

  // Pending upload capacity per client: 10 active pending uploads then 429.
  const capIp = "203.0.113.9";
  for (let i = 0; i < 10; i += 1) {
    const init = await h.api("POST", "/uploads", {
      json: { filename: `p${i}.png`, size_bytes: 100 }, ip: capIp,
    });
    assert.equal(init.status, 201, `init ${i}: ${init.text}`);
  }
  const capLimited = await h.api("POST", "/uploads", {
    json: { filename: "p-over.png", size_bytes: 100 }, ip: capIp,
  });
  assert.equal(capLimited.status, 429);
  assert.equal(capLimited.json.error, "capacity_reached");
  // Another client can still initialize.
  const otherInit = await h.api("POST", "/uploads", {
    json: { filename: "q.png", size_bytes: 100 }, ip: "203.0.113.10",
  });
  assert.equal(otherInit.status, 201);
});

test("cold start: only first normal write initializes stage 3; old data and four triggers preserved", async () => {
  const sqlite = makeSqlite(false); // legacy DB with 0001 only
  sqlite.prepare("INSERT INTO meta(key, value) VALUES (?, ?)").run("legacy_keep", "keep-value");
  sqlite.prepare(
    "INSERT INTO users(username, username_key, password_hash, created_at) VALUES (?,?,?,?)"
  ).run("legacyuser", "legacyuser", "old-hash", "2026-01-01T00:00:00Z");
  const legacyUserId = Number(sqlite.prepare("SELECT id FROM users WHERE username_key = ?").get("legacyuser").id);
  const h = makeHarness({ sqlite });

  function feedbackTableCount() {
    return Number(sqlite.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name LIKE 'feedback_%'").get().n);
  }
  function feedbackTriggerNames() {
    return sqlite.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'feedback_%' ORDER BY name").all().map((r) => r.name);
  }

  const before = await h.api("GET", "/status");
  assert.equal(before.status, 200);
  assert.equal(before.json.available, true);
  assert.equal(before.json.initialized, false);
  assert.equal(before.json.can_review, false);
  assert.equal(feedbackTableCount(), 0, "GET /status must not create tables");

  // Error and unauthorized paths must not initialize tables either.
  const unauthReports = await h.api("GET", "/reports");
  assert.equal(unauthReports.status, 401);
  assert.equal(unauthReports.json.error, "auth_required");

  // Old 0001-only DB + valid logged-in non-reviewer: GET /reports and detail
  // must be a safe 403 maintainer_required (not 503 from missing admins table)
  // and must not create any feedback table.
  const legacyViewer = h.addUser("legacyviewer");
  const legacyReports = await h.api("GET", "/reports", { cookie: legacyViewer.cookie });
  assert.equal(legacyReports.status, 403, legacyReports.text);
  assert.equal(legacyReports.json.error, "maintainer_required");
  const legacyReportDetail = await h.api("GET", `/reports/fb_${"0".repeat(24)}`, { cookie: legacyViewer.cookie });
  assert.equal(legacyReportDetail.status, 403, legacyReportDetail.text);
  assert.equal(legacyReportDetail.json.error, "maintainer_required");
  assert.equal(feedbackTableCount(), 0, "non-reviewer GET /reports must not create tables");
  assert.deepEqual(feedbackTriggerNames(), []);

  // DB binding unavailable => explicit 503 (not 401/403), no tables.
  const down = makeHarness({ env: { COMMUNITY_DB: undefined } });
  const downNoCookie = await down.api("GET", "/reports");
  assert.equal(downNoCookie.status, 503, downNoCookie.text);
  assert.equal(downNoCookie.json.error, "storage_unavailable");
  const downCookie = await down.api("GET", "/reports", { cookie: legacyViewer.cookie });
  assert.equal(downCookie.status, 503, downCookie.text);
  assert.equal(downCookie.json.error, "storage_unavailable");

  const missingToken = await h.api("POST", "", {
    json: baseSubmission(),
    headers: { "Idempotency-Key": "cold-bad-1" },
  });
  assert.equal(missingToken.status, 400);
  assert.equal(missingToken.json.error, "missing_receipt_token");
  const badUpload = await h.api("POST", "/uploads", { json: { filename: "bad.exe", size_bytes: 10 } });
  assert.equal(badUpload.status, 400);
  assert.equal(feedbackTableCount(), 0, "validation/unauthorized errors must not create tables");
  assert.deepEqual(feedbackTriggerNames(), []);

  const submit = await submitLead(h, { description: "first normal write initializes stage 3" }, { key: "idem-init-1" });
  assert.equal(submit.res.status, 201, submit.res.text);
  assert.ok(submit.res.queryCount <= 50, `cold first submit queries=${submit.res.queryCount}`);
  assert.equal(feedbackTableCount(), 8);
  assert.deepEqual(feedbackTriggerNames(), [
    "feedback_attachments_ready_guard",
    "feedback_chunks_open_guard",
    "feedback_review_log_no_delete",
    "feedback_review_log_no_update",
  ]);
  // Legacy schema/data untouched.
  assert.equal(sqlite.prepare("SELECT value FROM meta WHERE key = 'legacy_keep'").get().value, "keep-value");
  assert.equal(Number(sqlite.prepare("SELECT id FROM users WHERE username_key = 'legacyuser'").get().id), legacyUserId);
  assert.ok(sqlite.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type='trigger' AND name='revisions_no_update'").get());
  assert.ok(sqlite.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type='trigger' AND name='revisions_no_delete'").get());

  const after = await h.api("GET", "/status");
  assert.equal(after.json.initialized, true);
  assert.equal(after.json.available, true);
  // Replay still works after init (cached initializer / idempotent DDL).
  const replay = await h.api("POST", "", {
    json: { ...baseSubmission(), description: "first normal write initializes stage 3" },
    headers: { "Idempotency-Key": "idem-init-1", "X-Receipt-Token": submit.token },
  });
  assert.equal(replay.status, 200, replay.text);
  assert.equal(replay.json.receipt_id, submit.res.json.receipt_id);
});

test("frozen service rejects writes cleanly and status reports unavailable", async () => {
  const frozen = makeHarness({ env: { COMMUNITY_FREEZE: "1" } });
  const fs = await submitLead(frozen, {}, { key: "idem-frozen-1" });
  assert.equal(fs.res.status, 403);
  assert.equal(fs.res.json.error, "service_frozen");
  const st = await frozen.api("GET", "/status");
  assert.equal(st.json.available, false);
  const init = await frozen.api("POST", "/uploads", { json: { filename: "frozen.png", size_bytes: 10 } });
  assert.equal(init.status, 403);
  assert.equal(init.json.error, "service_frozen");
});

test("receipt route without trailing slash and root/trailing variants do not fall through", async () => {
  const h = makeHarness();
  const { res, token } = await submitLead(h, {}, { key: "idem-routes-1" });
  assert.equal(res.status, 201, res.text);
  const receipt = await h.api("GET", `/receipts/${res.json.receipt_id}`, {
    headers: { "X-Receipt-Token": token },
  });
  assert.equal(receipt.status, 200, receipt.text);
  const statusSlash = await h.api("GET", "/status/");
  assert.equal(statusSlash.status, 200);
  const rootGet = await h.api("GET", "");
  assert.equal(rootGet.status, 405, "root feedback only accepts POST; must not be old handler");
  assert.equal(rootGet.json.error, "method_not_allowed");
  const unknown = await h.api("GET", "/does-not-exist");
  assert.equal(unknown.status, 404);
});

test("D1 free-tier query budget: cold first write, chunk, 4MiB complete, bulk cleanup <= 50; all GETs are read-only", async () => {
  // Cold first write in a fresh isolate-equivalent binding: 22 DDL statements +
  // submit queries must stay under 50 (anonymous text-only submit).
  const cold = makeHarness();
  const first = await submitLead(cold, {}, { key: "idem-budget-1" });
  assert.equal(first.res.status, 201, first.res.text);
  assert.ok(first.res.queryCount <= 50, `cold submit queries=${first.res.queryCount}`);

  // Cold upload init + chunk + complete query counts.
  const h = makeHarness();
  const bytes = pngBytes(100);
  const up = await uploadFile(h, { filename: "budget.png", bytes });
  assert.equal(up.init.status, 201, up.init.text);
  assert.ok(up.init.queryCount <= 50, `cold upload init queries=${up.init.queryCount}`);
  const chunkRes = await h.api("POST", `/uploads/${up.uploadId}/chunks/0`, {
    raw: up.chunks[0], headers: { "X-Upload-Token": up.uploadToken },
  });
  assert.equal(chunkRes.status, 200, chunkRes.text);
  assert.ok(chunkRes.queryCount <= 50, `chunk queries=${chunkRes.queryCount}`);
  const completeRes = await h.api("POST", `/uploads/${up.uploadId}/complete`, {
    json: {}, headers: { "X-Upload-Token": up.uploadToken },
  });
  assert.equal(completeRes.status, 200, completeRes.text);
  assert.ok(completeRes.queryCount <= 50, `complete queries=${completeRes.queryCount}`);

  // Bulk cleanup: 20 expired pending uploads + orphan chunks must not cause a
  // per-row query loop. First init in this fresh binding also includes 22 DDL.
  const cleanH = makeHarness();
  const oldIso = "2026-12-16T00:00:00Z";
  const insertUpload = cleanH.sqlite.prepare(
    `INSERT INTO feedback_uploads(
       upload_id, token_hash, filename, content_type, extension, size_bytes, sha256,
       chunk_size, chunk_count, status, client_hash, user_id, report_id,
       created_at, updated_at, completed_at, attached_at, expires_at
     ) VALUES (?,?,?,?,?,?,?,?,?,'uploading',?,NULL,NULL,?,?,NULL,NULL,?)`
  );
  const insertChunk = cleanH.sqlite.prepare(
    "INSERT INTO feedback_upload_chunks(upload_id, chunk_index, size_bytes, sha256, blob_data, created_at) VALUES (?,?,?,?,?,?)"
  );
  const markReady = cleanH.sqlite.prepare("UPDATE feedback_uploads SET status = 'ready' WHERE upload_id = ?");
  for (let i = 0; i < 20; i += 1) {
    const id = `up_${String(i).padStart(24, "0")}`;
    // Seed in real lifecycle order so the unchanged chunk guard trigger allows
    // it: open upload -> insert chunk -> mark ready.
    insertUpload.run(
      id, "0".repeat(64), `exp${i}.png`, "image/png", "png", 10, "1".repeat(64),
      524288, 1, "client", oldIso, oldIso, oldIso
    );
    insertChunk.run(id, 0, 10, sha256HexBuf(Buffer.from("0123456789")), new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), oldIso);
    markReady.run(id);
  }
  const cleanInit = await cleanH.api("POST", "/uploads", {
    json: { filename: "new.png", size_bytes: 10 }, ip: "203.0.113.55",
  });
  assert.equal(cleanInit.status, 201, cleanInit.text);
  assert.ok(cleanInit.queryCount <= 50, `bulk cleanup init queries=${cleanInit.queryCount}`);
  assert.equal(
    Number(cleanH.sqlite.prepare("SELECT COUNT(*) AS n FROM feedback_uploads WHERE upload_id LIKE 'up_0000000000000000000000%'").get().n),
    0,
    "expired pending uploads should be cleaned"
  );
  assert.equal(
    Number(cleanH.sqlite.prepare("SELECT COUNT(*) AS n FROM feedback_upload_chunks WHERE upload_id LIKE 'up_0000000000000000000000%'").get().n),
    0,
    "orphan/expired chunks should be cleaned in the same batch"
  );

  // Every GET route must be read-only (no INSERT/UPDATE/DELETE/CREATE etc).
  const readerH = makeHarness();
  const admin = readerH.addUser("readeradmin");
  readerH.addAdmin(admin.userId);
  const rep = readerH.addUser("readeruser");
  assert.ok(rep.userId > 0);
  const rup = await uploadFile(readerH, { filename: "r.png", bytes: pngBytes(12) });
  await uploadAllChunks(readerH, rup);
  const rcomplete = await readerH.api("POST", `/uploads/${rup.uploadId}/complete`, {
    json: {}, headers: { "X-Upload-Token": rup.uploadToken },
  });
  assert.equal(rcomplete.status, 200, rcomplete.text);
  const rtoken = newReceiptToken();
  const rsubmit = await readerH.api("POST", "", {
    json: {
      feedback_type: "other",
      consent: true,
      attachments: [{ upload_id: rup.uploadId, upload_token: rup.uploadToken }],
    },
    headers: { "Idempotency-Key": "idem-readonly-1", "X-Receipt-Token": rtoken },
  });
  assert.equal(rsubmit.status, 201, rsubmit.text);
  const rAtt = rsubmit.json.attachments[0].attachment_id;

  const statusRes = await readerH.api("GET", "/status");
  assertNoWriteQueries(statusRes, "GET /status");
  const receiptRes = await readerH.api("GET", `/receipts/${rsubmit.json.receipt_id}`, {
    headers: { "X-Receipt-Token": rtoken },
  });
  assert.equal(receiptRes.status, 200, receiptRes.text);
  assertNoWriteQueries(receiptRes, "GET receipt");
  const dlHolderRes = await readerH.api("GET", `/attachments/${rAtt}/download`, {
    headers: { "X-Receipt-Token": rtoken },
  });
  assert.equal(dlHolderRes.status, 200);
  assertNoWriteQueries(dlHolderRes, "GET download holder");
  const dlAdminRes = await readerH.api("GET", `/attachments/${rAtt}/download`, { cookie: admin.cookie });
  assert.equal(dlAdminRes.status, 200);
  assertNoWriteQueries(dlAdminRes, "GET download admin");
  const listRes = await readerH.api("GET", "/reports", { cookie: admin.cookie });
  assert.equal(listRes.status, 200, listRes.text);
  assertNoWriteQueries(listRes, "GET reports list");
  const detailRes = await readerH.api("GET", `/reports/${rsubmit.json.receipt_id}`, { cookie: admin.cookie });
  assert.equal(detailRes.status, 200, detailRes.text);
  assertNoWriteQueries(detailRes, "GET report detail");
  // Unauthorized GET paths also write nothing.
  const unauthDl = await readerH.api("GET", `/attachments/${rAtt}/download`, { cookie: rep.cookie });
  assert.equal(unauthDl.status, 403);
  assertNoWriteQueries(unauthDl, "GET unauthorized download");
});

test("bounded write cleanup removes old rate-limit rows but preserves receipts, idempotency and attached files", async () => {
  const h = makeHarness();
  const up = await uploadFile(h, { filename: "keep.png", bytes: pngBytes(20) });
  await uploadAllChunks(h, up);
  const complete = await h.api("POST", `/uploads/${up.uploadId}/complete`, {
    json: {}, headers: { "X-Upload-Token": up.uploadToken },
  });
  assert.equal(complete.status, 200, complete.text);
  const token = newReceiptToken();
  const submit = await h.api("POST", "", {
    json: {
      feedback_type: "other",
      consent: true,
      attachments: [{ upload_id: up.uploadId, upload_token: up.uploadToken }],
    },
    headers: { "Idempotency-Key": "idem-cleanup-1", "X-Receipt-Token": token },
  });
  assert.equal(submit.status, 201, submit.text);
  const receiptId = submit.json.receipt_id;
  const attachmentId = submit.json.attachments[0].attachment_id;
  // Existing in-flight bot rate buckets (current window must be preserved).
  const nowSec = Math.floor(h.state.nowMs / 1000);
  const insertRate = h.sqlite.prepare(
    "INSERT INTO feedback_rate_limits(bucket, window_start, count, updated_at) VALUES (?,?,?,?)"
  );
  insertRate.run("old-rate-keep-test", nowSec - 3 * 86400, 1, "2026-12-14T00:00:00Z");
  insertRate.run("fresh-rate-keep-test", nowSec, 1, "2026-12-17T12:00:00Z");
  // Trigger cleanup through the normal init write path.
  const initRes = await h.api("POST", "/uploads", {
    json: { filename: "cleanup.png", size_bytes: 10 }, ip: "203.0.113.99",
  });
  assert.equal(initRes.status, 201, initRes.text);
  assert.ok(initRes.queryCount <= 50, `cleanup init queries=${initRes.queryCount}`);
  assert.equal(
    h.sqlite.prepare("SELECT 1 AS x FROM feedback_rate_limits WHERE bucket = 'old-rate-keep-test'").get(),
    undefined,
    "old rate-limit bucket should be deleted"
  );
  assert.ok(
    h.sqlite.prepare("SELECT 1 AS x FROM feedback_rate_limits WHERE bucket = 'fresh-rate-keep-test'").get(),
    "fresh rate-limit bucket must be preserved"
  );

  // Receipt/idempotency/attached rows and private download remain intact.
  assert.ok(h.sqlite.prepare("SELECT 1 AS x FROM feedback_reports WHERE receipt_id = ?").get(receiptId));
  assert.ok(h.sqlite.prepare("SELECT 1 AS x FROM feedback_idempotency WHERE scope = 'anon'").get());
  assert.equal(h.sqlite.prepare("SELECT status FROM feedback_uploads WHERE upload_id = ?").get(up.uploadId).status, "attached");
  const dl = await h.api("GET", `/attachments/${attachmentId}/download`, {
    headers: { "X-Receipt-Token": token },
  });
  assert.equal(dl.status, 200);
  assert.deepEqual(Buffer.from(dl.bytes), Buffer.from(pngBytes(20)));
  const replay = await h.api("POST", "", {
    json: {
      feedback_type: "other",
      consent: true,
      attachments: [{ upload_id: up.uploadId, upload_token: up.uploadToken }],
    },
    headers: { "Idempotency-Key": "idem-cleanup-1", "X-Receipt-Token": token },
  });
  assert.equal(replay.status, 200, replay.text);
  assert.equal(replay.json.receipt_id, receiptId);

  // New submit path also performs bounded cleanup without touching old receipt.
  insertRate.run("old-rate-submit-test", nowSec - 4 * 86400, 1, "2026-12-13T00:00:00Z");
  const second = await submitLead(h, { description: "second normal submit triggers cleanup" }, { key: "idem-cleanup-2" });
  assert.equal(second.res.status, 201, second.res.text);
  assert.equal(
    h.sqlite.prepare("SELECT 1 AS x FROM feedback_rate_limits WHERE bucket = 'old-rate-submit-test'").get(),
    undefined,
    "old rate-limit bucket should be deleted on submit too"
  );
  assert.ok(h.sqlite.prepare("SELECT 1 AS x FROM feedback_reports WHERE receipt_id = ?").get(receiptId));
  const dl2 = await h.api("GET", `/attachments/${attachmentId}/download`, {
    headers: { "X-Receipt-Token": token },
  });
  assert.equal(dl2.status, 200);
  assert.deepEqual(Buffer.from(dl2.bytes), Buffer.from(pngBytes(20)));
});

test("orphan chunk cleanup is bounded per write (100 rows) and keeps attached files/chunks", async () => {
  const h = makeHarness();
  // Attached file that must survive all cleanup passes.
  const keep = await uploadFile(h, { filename: "keep.png", bytes: pngBytes(30) });
  await uploadAllChunks(h, keep);
  const keepComplete = await h.api("POST", `/uploads/${keep.uploadId}/complete`, {
    json: {}, headers: { "X-Upload-Token": keep.uploadToken },
  });
  assert.equal(keepComplete.status, 200, keepComplete.text);
  const keepToken = newReceiptToken();
  const keepSubmit = await h.api("POST", "", {
    json: {
      feedback_type: "other",
      consent: true,
      attachments: [{ upload_id: keep.uploadId, upload_token: keep.uploadToken }],
    },
    headers: { "Idempotency-Key": "idem-orphan-bound-1", "X-Receipt-Token": keepToken },
  });
  assert.equal(keepSubmit.status, 201, keepSubmit.text);
  const keepReceipt = keepSubmit.json.receipt_id;
  const keepAttachment = keepSubmit.json.attachments[0].attachment_id;
  assert.equal(
    Number(h.sqlite.prepare("SELECT COUNT(*) AS n FROM feedback_upload_chunks WHERE upload_id = ?").get(keep.uploadId).n),
    1
  );

  // Seed an expired pending upload with 120 chunks (real trigger order:
  // uploading -> chunks; cleanup removes upload then bounded orphan chunks).
  const oldIso = "2026-12-16T00:00:00Z";
  const orphanUploadId = `up_${"f".repeat(24)}`;
  h.sqlite.prepare(
    `INSERT INTO feedback_uploads(
       upload_id, token_hash, filename, content_type, extension, size_bytes, sha256,
       chunk_size, chunk_count, status, client_hash, user_id, report_id,
       created_at, updated_at, completed_at, attached_at, expires_at
     ) VALUES (?,?,?,?,?,?,?,?,?,'uploading',?,NULL,NULL,?,?,NULL,NULL,?)`
  ).run(
    orphanUploadId, "0".repeat(64), "orphan.png", "image/png", "png", 120, "1".repeat(64),
    524288, 120, "seed-client", oldIso, oldIso, oldIso
  );
  const insertChunk = h.sqlite.prepare(
    "INSERT INTO feedback_upload_chunks(upload_id, chunk_index, size_bytes, sha256, blob_data, created_at) VALUES (?,?,?,?,?,?)"
  );
  for (let i = 0; i < 120; i += 1) {
    insertChunk.run(orphanUploadId, i, 1, "0".repeat(64), new Uint8Array([i & 0xff]), oldIso);
  }
  assert.equal(
    Number(h.sqlite.prepare("SELECT COUNT(*) AS n FROM feedback_upload_chunks WHERE upload_id = ?").get(orphanUploadId).n),
    120
  );

  const firstInit = await h.api("POST", "/uploads", {
    json: { filename: "sweep1.png", size_bytes: 10 }, ip: "203.0.113.77",
  });
  assert.equal(firstInit.status, 201, firstInit.text);
  assert.ok(firstInit.queryCount <= 50, `bounded sweep1 queries=${firstInit.queryCount}`);
  const remainingChunks = Number(
    h.sqlite.prepare("SELECT COUNT(*) AS n FROM feedback_upload_chunks WHERE upload_id = ?").get(orphanUploadId).n
  );
  assert.equal(remainingChunks, 20, "only 100 orphan chunk rows may be deleted per write");
  assert.equal(
    h.sqlite.prepare("SELECT 1 AS x FROM feedback_uploads WHERE upload_id = ?").get(orphanUploadId),
    undefined,
    "expired pending upload row itself is deleted in the same batch"
  );

  const secondInit = await h.api("POST", "/uploads", {
    json: { filename: "sweep2.png", size_bytes: 10 }, ip: "203.0.113.78",
  });
  assert.equal(secondInit.status, 201, secondInit.text);
  assert.equal(
    Number(h.sqlite.prepare("SELECT COUNT(*) AS n FROM feedback_upload_chunks WHERE upload_id = ?").get(orphanUploadId).n),
    0,
    "next write cleans the remaining bounded orphan chunks"
  );

  // Attached upload/chunks, receipt, idempotency and download all preserved.
  assert.equal(h.sqlite.prepare("SELECT status FROM feedback_uploads WHERE upload_id = ?").get(keep.uploadId).status, "attached");
  assert.equal(
    Number(h.sqlite.prepare("SELECT COUNT(*) AS n FROM feedback_upload_chunks WHERE upload_id = ?").get(keep.uploadId).n),
    1
  );
  assert.ok(h.sqlite.prepare("SELECT 1 AS x FROM feedback_reports WHERE receipt_id = ?").get(keepReceipt));
  assert.ok(h.sqlite.prepare("SELECT 1 AS x FROM feedback_idempotency WHERE scope = 'anon'").get());
  const dl = await h.api("GET", `/attachments/${keepAttachment}/download`, {
    headers: { "X-Receipt-Token": keepToken },
  });
  assert.equal(dl.status, 200);
  assert.deepEqual(Buffer.from(dl.bytes), Buffer.from(pngBytes(30)));
  const replay = await h.api("POST", "", {
    json: {
      feedback_type: "other",
      consent: true,
      attachments: [{ upload_id: keep.uploadId, upload_token: keep.uploadToken }],
    },
    headers: { "Idempotency-Key": "idem-orphan-bound-1", "X-Receipt-Token": keepToken },
  });
  assert.equal(replay.status, 200, replay.text);
  assert.equal(replay.json.receipt_id, keepReceipt);
});
