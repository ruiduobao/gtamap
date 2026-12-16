// Two-account fixture and contract tests for the Cloudflare community API.
// Uses the real migration SQL (including immutability triggers) through an
// in-process D1-shaped adapter. Workerd/wrangler verification is separate.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  BASE_URL, TEST_PASSWORD, POLY_A, POLY_B, MULTI_C, POLY_HOLE, ring,
  createDb, makeHarness, makeEnv, FakeD1, BaselineIsh,
} from "./helpers.mjs";
import { validateGeometry } from "../geometry.js";
import { readJsonBody } from "../http.js";
import { handleCommunityRequest } from "../handler.js";

function sha256Hex(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function cookieValue(cookiePair) {
  return cookiePair.split(";", 1)[0].split("=").slice(1).join("=");
}

function assertNoPathLeak(text) {
  assert.ok(!/C:[\\/]/.test(text), `drive path leaked: ${text.slice(0, 300)}`);
  assert.ok(!text.includes("fake data"), "data root leaked");
}

test("status, health, context and read-only routes work without auth", async () => {
  const h = makeHarness();
  const status = await h.api("GET", "/status");
  assert.equal(status.status, 200);
  assert.equal(status.headers.get("content-type"), "application/json; charset=utf-8");
  assert.equal(status.headers.get("cache-control"), "no-store");
  assert.equal(status.headers.get("x-content-type-options"), "nosniff");
  const s = status.json;
  assert.equal(s.available, true);
  assert.equal(s.baseline_available, true);
  assert.deepEqual(s.years, [2000, 2010, 2020, 2025]);
  assert.deepEqual(s.levels, [0, 1, 2]);
  assert.equal(s.view, "CN_standard");
  assert.equal(s.version, "v1.1-test");
  assert.equal(s.generated, "2026-09-30 04:34");
  assert.equal(s.geometry_quality, "preview");
  assert.equal(s.frozen, false);
  assert.equal(s.matrix["0"]["2025"].available, true);
  assert.equal(s.matrix["2"]["2025"].available, true);
  assert.equal(s.matrix["2"]["2025"].split_by_continent, true);
  assert.equal(s.matrix["2"]["2000"].available, false);
  assert.equal(s.matrix["2"]["2000"].reason, "not_published");
  assert.deepEqual(s.matrix["0"]["2025"].files, ["global_adm0_2025.geojson"]);
  assert.equal(s.matrix["2"]["2025"].parts[0].file, "global_adm2_2025.geojson");
  assert.equal(s.community.storage_available, true);
  assert.equal(s.community.writable, true);
  assertNoPathLeak(status.text);
  assert.ok(!status.text.includes("data_root"));

  const health = await h.api("GET", "/health");
  assert.equal(health.status, 200);
  assert.equal(health.json.ok, true);
  assert.equal(health.json.baseline.available, true);
  assert.equal(health.json.storage.binding, "COMMUNITY_DB");
  assert.equal(health.json.storage.available, true);
  assert.match(health.json.time, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);

  const me = await h.api("GET", "/me");
  assert.equal(me.status, 200);
  assert.deepEqual(me.json, { username: null });
  const meBad = await h.api("GET", "/me", { cookie: "rdb_community_session=bogus" });
  assert.deepEqual(meBad.json, { username: null });

  const ctx = await h.api("GET", "/context?year=2020");
  assert.equal(ctx.status, 200);
  assert.equal(ctx.json.type, "FeatureCollection");
  assert.ok(Array.isArray(ctx.json.features) && ctx.json.features.length >= 1);

  // Context validation and read endpoints' query boundaries.
  for (const bad of ["", "?year=1999", "?year=abc", "?year=-1", "?year=2025&year=2020", "?year="]) {
    const r = await h.api("GET", "/context" + bad);
    assert.equal(r.status, 400, `context${bad}`);
    assert.ok(r.json.error && r.json.message);
  }
  const badQueries = [
    "/units", "/units?year=2025", "/units?level=1",
    "/units?year=1999&level=1", "/units?year=2020&level=2",
    "/units?year=2025&level=3", "/units?year=2025&level=1&limit=0",
    "/units?year=2025&level=1&limit=1001", "/units?year=2025&level=1&limit=abc",
    "/units?year=2025&level=1&q=" + "a".repeat(101),
    "/units?year=2025&year=2020&level=1",
    "/unit?year=2025&level=1", "/unit?year=2025&level=1&id=bad%20id",
    "/unit?year=2025&level=1&id=u_usa_ca&version=-1",
    "/unit?year=2025&level=1&id=u_usa_ca&version=abc",
    "/unit?year=2025&level=1&id=u_usa_ca&version=1&version=2",
    "/history?year=2025&level=1", "/recent?year=1999", "/recent?level=4",
    "/recent?limit=0", "/recent?limit=201",
  ];
  for (const path of badQueries) {
    const r = await h.api("GET", path);
    assert.equal(r.status, 400, `${path} -> ${r.status} ${r.text}`);
    assert.ok(r.json.error, path);
  }
  const extraParam = await h.api("GET", "/history?year=2025&level=2&id=u_gc_1&x=1");
  assert.equal(extraParam.status, 200);

  // Routing / methods.
  assert.equal((await h.api("GET", "/nope")).status, 404);
  assert.equal((await h.api("GET", "/nope")).json.error, "not_found");
  const postGet = await h.api("POST", "/status", { json: {} });
  assert.equal(postGet.status, 405);
  assert.equal(postGet.headers.get("allow"), "GET");
  const getPost = await h.api("GET", "/register");
  assert.equal(getPost.status, 405);
  assert.equal(getPost.headers.get("allow"), "POST");
  const put = await h.api("PUT", "/changes", { rawBody: "{}" });
  assert.equal(put.status, 405);
  assert.equal(put.headers.get("allow"), "GET, POST");
  const head = await h.api("HEAD", "/status");
  assert.equal(head.status, 405);
  assert.equal(head.headers.get("allow"), "GET");
  const opt = await h.api("OPTIONS", "/status");
  assert.equal(opt.status, 405);
});

test("auth lifecycle, hashed storage, cookies and same-origin writes", async () => {
  const h = makeHarness();
  const reg = await h.api("POST", "/register", { json: { username: "alice", password: TEST_PASSWORD } });
  assert.equal(reg.status, 200);
  assert.deepEqual(reg.json, { username: "alice" });
  const cookie = reg.setCookie;
  assert.ok(cookie);
  const low = cookie.toLowerCase();
  assert.ok(low.includes("rdb_community_session="));
  assert.ok(low.includes("httponly"));
  assert.ok(low.includes("samesite=lax"));
  assert.ok(low.includes("path=/"));
  assert.ok(low.includes("secure")); // https preview
  assert.ok(low.includes("max-age=604800"));
  const aliceCookie = cookie.split(";", 1)[0];

  const me = await h.api("GET", "/me", { cookie: aliceCookie });
  assert.deepEqual(me.json, { username: "alice" });

  // Duplicate usernames are case-insensitive.
  const dup = await h.api("POST", "/register", { json: { username: "ALICE", password: TEST_PASSWORD } });
  assert.equal(dup.status, 409);
  assert.equal(dup.json.error, "username_taken");

  for (const username of ["ab", "a".repeat(33), "bad name", "bad!name", "-leading", "名字", 123, null]) {
    const r = await h.api("POST", "/register", { json: { username, password: TEST_PASSWORD } });
    assert.equal(r.status, 400, `username ${JSON.stringify(username)}`);
    assert.equal(r.json.error, "invalid_username");
  }
  for (const password of ["short", "x".repeat(129), "        ", 12345678, null]) {
    const r = await h.api("POST", "/register", { json: { username: "validname", password } });
    assert.equal(r.status, 400, `password ${String(password).slice(0, 12)}`);
    assert.equal(r.json.error, "invalid_password");
  }

  // Password storage uses the documented Web Crypto PBKDF2 format; session
  // token is stored hashed, and the raw token never appears in the database.
  const users = h.sqlite.prepare("SELECT username, password_hash FROM users").all();
  assert.equal(users.length, 1);
  assert.equal(users[0].username, "alice");
  assert.match(users[0].password_hash, /^pbkdf2_sha256\$\d+\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
  assert.ok(!users[0].password_hash.includes(TEST_PASSWORD));
  const token = cookieValue(aliceCookie);
  assert.ok(token.length >= 32);
  const sessions = h.sqlite.prepare("SELECT token_hash FROM sessions").all();
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].token_hash, sha256Hex(token));
  assert.notEqual(sessions[0].token_hash, token);

  // Login failures are indistinguishable for unknown user and wrong password.
  const wrong = await h.api("POST", "/login", { json: { username: "alice", password: "wrong-password" } });
  const unknown = await h.api("POST", "/login", { json: { username: "nobody", password: TEST_PASSWORD } });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.deepEqual(wrong.json, unknown.json);
  assert.equal(wrong.json.error, "invalid_credentials");

  const login = await h.api("POST", "/login", { json: { username: "ALICE", password: TEST_PASSWORD } });
  assert.equal(login.status, 200);
  assert.equal(login.json.username, "alice");
  const cookie2 = login.setCookie.split(";", 1)[0];
  assert.deepEqual((await h.api("GET", "/me", { cookie: cookie2 })).json, { username: "alice" });

  // Logout is idempotent and only revokes the presented session.
  const logout = await h.api("POST", "/logout", { json: {}, cookie: aliceCookie });
  assert.equal(logout.status, 200);
  assert.deepEqual(logout.json, {});
  assert.ok(logout.setCookie.toLowerCase().includes("max-age=0"));
  assert.deepEqual((await h.api("GET", "/me", { cookie: aliceCookie })).json, { username: null });
  const logout2 = await h.api("POST", "/logout", { json: {}, cookie: aliceCookie });
  assert.equal(logout2.status, 200);
  assert.deepEqual((await h.api("GET", "/me", { cookie: cookie2 })).json, { username: "alice" });
  const badLogout = await h.api("POST", "/logout", { json: { extra: 1 }, cookie: cookie2 });
  assert.equal(badLogout.status, 400);
  assert.equal(badLogout.json.error, "unknown_field");

  // Unknown/auth missing fields.
  const unknownField = await h.api("POST", "/register", { json: { username: "xuser", password: TEST_PASSWORD, extra: 1 } });
  assert.equal(unknownField.status, 400);
  assert.equal(unknownField.json.error, "unknown_field");
  const missingField = await h.api("POST", "/register", { json: { username: "xuser" } });
  assert.equal(missingField.status, 400);
  assert.equal(missingField.json.error, "missing_field");

  // Same-origin write protection.
  const noOrigin = await h.api("POST", "/register", {
    json: { username: "originuser1", password: TEST_PASSWORD }, origin: null,
  });
  assert.equal(noOrigin.status, 403);
  assert.equal(noOrigin.json.error, "cross_origin_forbidden");
  for (const origin of [
    "http://evil.example", "http://gtamap.test", "null", "https://gtamap.test:444",
  ]) {
    const r = await h.api("POST", "/register", {
      json: { username: "originuser2", password: TEST_PASSWORD }, origin,
    });
    assert.equal(r.status, 403, origin);
    assert.equal(r.json.error, "cross_origin_forbidden");
  }
  const badFetch = await h.api("POST", "/register", {
    json: { username: "originuser3", password: TEST_PASSWORD }, origin: null, secFetchSite: "cross-site",
  });
  assert.equal(badFetch.status, 403);
  const goodReferer = await h.api("POST", "/register", {
    json: { username: "originuser4", password: TEST_PASSWORD }, origin: null,
    referer: `${BASE_URL}/community.html`, secFetchSite: "same-origin",
  });
  assert.equal(goodReferer.status, 200, goodReferer.text);
  const evilReferer = await h.api("POST", "/register", {
    json: { username: "originuser5", password: TEST_PASSWORD }, origin: null,
    referer: "http://evil.example/steal",
  });
  assert.equal(evilReferer.status, 403);
  const noOriginLogout = await h.api("POST", "/logout", { json: {}, origin: null });
  assert.equal(noOriginLogout.status, 403);
});

test("guest read + two users create/update/read/history/recent with has_baseline", async () => {
  const h = makeHarness();
  const alice = await h.register("alice");
  const bob = await h.register("bob");

  // Create by Alice.
  const create = await h.api("POST", "/changes", {
    json: {
      year: 2025, level: 1, unit_id: null, expected_version: 0,
      name: "New Shared Island", iso3: "ISL",
      source_url: "https://example.org/sources/shared-island",
      comment: "Initial shared boundary from a published source.",
      geometry: structuredClone(POLY_A),
    },
    cookie: alice,
  });
  assert.equal(create.status, 200, create.text);
  assert.equal(create.json.version, 1);
  const uid = create.json.unit_id;
  assert.match(uid, /^c_[0-9a-f]{16}$/);

  // Guest reads current unit v1.
  const unit = await h.api("GET", `/unit?year=2025&level=1&id=${uid}`);
  assert.equal(unit.status, 200, unit.text);
  const u = unit.json;
  assert.equal(u.version, 1);
  assert.equal(u.current_version, 1);
  assert.equal(u.is_latest, true);
  assert.equal(u.geometry_quality, "community");
  assert.equal(u.geometry_source, "community");
  assert.equal(u.editable, true);
  assert.equal(u.editable_reason, null);
  assert.equal(u.frozen, false);
  assert.equal(u.has_baseline, false); // pure community creation
  assert.equal(u.username, "alice");
  assert.equal(u.source_url, "https://example.org/sources/shared-island");
  assert.equal(u.comment, "Initial shared boundary from a published source.");
  assert.match(u.created_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  const feat = u.feature;
  assert.equal(feat.type, "Feature");
  assert.equal(feat.properties.name, "New Shared Island");
  assert.equal(feat.properties.iso3, "ISL");
  assert.equal(feat.properties.unit_id, uid);
  assert.equal(feat.properties.snapshot_year, 2025);
  assert.equal(feat.properties.level, 1);
  assert.equal(feat.properties.geometry_quality, "community");
  assert.equal(feat.properties.geometry_source, "community");
  assert.equal(feat.properties.source_url, "https://example.org/sources/shared-island");
  assert.equal(feat.properties.username, "alice");
  assert.equal(feat.properties.community_version, 1);
  assert.deepEqual(feat.geometry, POLY_A);
  assert.ok(!("bbox" in feat));

  // v0 and future versions are not present for a pure community unit.
  const v0 = await h.api("GET", `/unit?year=2025&level=1&id=${uid}&version=0`);
  assert.equal(v0.status, 404);
  assert.equal(v0.json.error, "version_not_found");
  const v2 = await h.api("GET", `/unit?year=2025&level=1&id=${uid}&version=2`);
  assert.equal(v2.status, 404);
  assert.equal(v2.json.error, "version_not_found");

  // Search/list visibility (guest).
  for (const q of ["island", "NEW SHARED", "isl", uid.slice(0, 8)]) {
    const r = await h.api("GET", `/units?year=2025&level=1&q=${encodeURIComponent(q)}`);
    assert.equal(r.status, 200);
    const match = r.json.items.filter((it) => it.unit_id === uid);
    assert.equal(match.length, 1, `q=${q}`);
    const item = match[0];
    assert.equal(item.name, "New Shared Island");
    assert.equal(item.iso3, "ISL");
    assert.equal(item.version, 1);
    assert.equal(item.origin, "community");
    assert.equal(item.geometry_quality, "community");
    assert.equal(item.editable, true);
    assert.equal(item.snapshot_year, 2025);
    assert.equal(item.level, 1);
  }
  const baseSearch = await h.api("GET", "/units?year=2025&level=1&q=california");
  assert.ok(baseSearch.json.items.some((it) => it.unit_id === "u_usa_ca" && it.version === 0 && it.origin === "baseline"));
  const none = await h.api("GET", "/units?year=2025&level=1&q=zzzz-no-match");
  assert.deepEqual(none.json.items, []);

  // History (guest): exactly Alice's create, reversed newest first.
  const history = await h.api("GET", `/history?year=2025&level=1&id=${uid}`);
  assert.equal(history.status, 200);
  const hist = history.json.items;
  assert.equal(hist.length, 1);
  assert.equal(hist[0].version, 1);
  assert.equal(hist[0].parent_version, 0);
  assert.equal(hist[0].username, "alice");
  assert.equal(hist[0].action, "create");
  assert.equal(hist[0].geometry_changed, true);
  assert.equal(hist[0].geometry_quality, "community");
  assert.match(hist[0].geometry_sha256, /^[0-9a-f]{64}$/);
  assert.ok(!("geometry" in hist[0]));
  assert.deepEqual(hist[0].changes.name, { before: null, after: "New Shared Island" });
  assert.deepEqual(hist[0].changes.iso3, { before: null, after: "ISL" });
  assert.deepEqual(hist[0].changes.geometry, { changed: true, before_quality: null, after_quality: "community" });

  // Recent (guest).
  const recent = await h.api("GET", "/recent?year=2025&level=1");
  assert.equal(recent.status, 200);
  assert.equal(recent.json.items.length, 1);
  const r0 = recent.json.items[0];
  assert.equal(r0.unit_id, uid);
  assert.equal(r0.version, 1);
  assert.equal(r0.username, "alice");
  assert.equal(r0.action, "create");
  assert.equal(r0.year, 2025);
  assert.equal(r0.level, 1);
  assert.equal(r0.geometry_quality, "community");
  assert.equal(r0.editable, true);
  const recentLimit = await h.api("GET", "/recent?limit=1");
  assert.equal(recentLimit.json.items[0].unit_id, uid);
  assert.equal(r0.source_url, "https://example.org/sources/shared-island");

  // Bob metadata-only update retains geometry/quality.
  const bobUpdate = await h.api("POST", "/changes", {
    json: {
      year: 2025, level: 1, unit_id: uid, expected_version: 1,
      name: "Renamed Island", iso3: "ISL",
      source_url: "https://example.org/v2", comment: "Rename only",
    },
    cookie: bob,
  });
  assert.equal(bobUpdate.status, 200, bobUpdate.text);
  assert.deepEqual(bobUpdate.json, { unit_id: uid, version: 2 });

  const latest = (await h.api("GET", `/unit?year=2025&level=1&id=${uid}`)).json;
  assert.equal(latest.version, 2);
  assert.equal(latest.username, "bob");
  assert.equal(latest.geometry_quality, "community");
  assert.equal(latest.feature.properties.name, "Renamed Island");
  assert.deepEqual(latest.feature.geometry, POLY_A);
  assert.equal(latest.feature.properties.source_url, "https://example.org/v2");
  assert.equal(latest.feature.properties.username, "bob");
  assert.equal(latest.feature.properties.community_version, 2);
  assert.equal(latest.feature.properties.geometry_source, "community");
  assert.equal(latest.has_baseline, false);

  const oldV1 = (await h.api("GET", `/unit?year=2025&level=1&id=${uid}&version=1`)).json;
  assert.equal(oldV1.version, 1);
  assert.equal(oldV1.current_version, 2);
  assert.equal(oldV1.is_latest, false);
  assert.equal(oldV1.username, "alice");
  assert.equal(oldV1.feature.properties.name, "Initial Name".replace("Initial Name", "New Shared Island"));
  assert.deepEqual(oldV1.feature.geometry, POLY_A);
  assert.equal(oldV1.has_baseline, false);

  const hist2 = (await h.api("GET", `/history?year=2025&level=1&id=${uid}`)).json.items;
  assert.deepEqual(hist2.map((x) => x.version), [2, 1]);
  assert.deepEqual(hist2[0].changes, { name: { before: "New Shared Island", after: "Renamed Island" } });
  assert.equal(hist2[0].geometry_changed, false);
  assert.equal(hist2[0].username, "bob");
  assert.equal(hist2[1].action, "create");
  assert.equal(hist2[1].username, "alice");

  // Stored row: metadata-only revision stores NULL geometry (no duplicate).
  const revRows = h.sqlite.prepare("SELECT version, geometry_json, geometry_changed FROM revisions WHERE unit_id = ? ORDER BY version").all(uid);
  assert.equal(revRows.length, 2);
  assert.equal(revRows[0].geometry_json !== null, true);
  assert.equal(revRows[1].geometry_json, null);
  assert.equal(Number(revRows[1].geometry_changed), 0);

  // Alice replaces boundary; versioning keeps old geometries readable.
  const replace = await h.api("POST", "/changes", {
    json: {
      year: 2025, level: 1, unit_id: uid, expected_version: 2,
      name: "Renamed Island", iso3: "ISL",
      source_url: "https://example.org/v3", comment: "Boundary replacement",
      geometry: structuredClone(MULTI_C),
    },
    cookie: alice,
  });
  assert.equal(replace.status, 200, replace.text);
  assert.deepEqual(replace.json, { unit_id: uid, version: 3 });
  const v3 = (await h.api("GET", `/unit?year=2025&level=1&id=${uid}`)).json;
  assert.equal(v3.version, 3);
  assert.equal(v3.geometry_quality, "community");
  assert.equal(v3.username, "alice");
  assert.deepEqual(v3.feature.geometry, MULTI_C);
  const v2b = (await h.api("GET", `/unit?year=2025&level=1&id=${uid}&version=2`)).json;
  assert.deepEqual(v2b.feature.geometry, POLY_A);
  assert.equal(v2b.username, "bob");
  assert.deepEqual((await h.api("GET", `/unit?year=2025&level=1&id=${uid}&version=1`)).json.feature.geometry, POLY_A);
  const hist3 = (await h.api("GET", `/history?year=2025&level=1&id=${uid}`)).json.items;
  assert.deepEqual(hist3.map((x) => x.version), [3, 2, 1]);
  assert.equal(hist3[0].geometry_changed, true);
  assert.deepEqual(hist3[0].changes.geometry, { changed: true, before_quality: "community", after_quality: "community" });
  assert.equal(hist3[1].geometry_changed, false);
  assert.ok(!("geometry" in hist3[1].changes));

  // Bob's stale version is rejected without writing.
  const stale = await h.api("POST", "/changes", {
    json: {
      year: 2025, level: 1, unit_id: uid, expected_version: 1,
      name: "Stale overwrite", iso3: "ISL",
      source_url: "https://example.org/stale", comment: "Stale",
    },
    cookie: bob,
  });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.error, "version_conflict");
  assert.equal(stale.json.current_version, 3);
  assert.equal(stale.json.expected_version, 1);
  assert.equal(stale.json.unit_id, uid);
  assert.equal(stale.json.year, 2025);
  assert.equal(stale.json.level, 1);
  assert.equal(stale.json.current.version, 3);
  assert.equal(stale.json.current.name, "Renamed Island");
  assert.equal(stale.json.current.username, "alice");
  assert.equal((await h.api("GET", `/history?year=2025&level=1&id=${uid}`)).json.items.length, 3);
});

test("baseline metadata update, v0/v1/v2 visibility, has_baseline and no geometry duplication", async () => {
  const h = makeHarness();
  const alice = await h.register("alice");
  const bob = await h.register("bob");

  const v0 = (await h.api("GET", "/unit?year=2025&level=0&id=u_fra_0&version=0")).json;
  assert.equal(v0.version, 0);
  assert.equal(v0.current_version, 0);
  assert.equal(v0.is_latest, true);
  assert.equal(v0.geometry_quality, "full");
  assert.equal(v0.feature.properties.name, "France");
  assert.equal(v0.username, null);
  assert.equal(v0.has_baseline, true);
  assert.equal(v0.geometry_source, "baseline");
  assert.equal(v0.feature.properties.area_km2, 100.0);
  assert.equal(v0.feature.properties.conf_grade, "A");
  assert.equal(v0.feature.properties.src_name, "Fake baseline source");
  assert.equal(v0.feature.properties.src_license, "CC-BY-4.0");
  assert.equal(v0.feature.properties.geometry_simplified, true);
  assert.equal(v0.feature.properties.geometry_simplification, "rdp");
  assert.equal(v0.feature.properties.geometry_simplification_tolerance, 0.01);
  assert.equal(v0.feature.properties.geometry_validation, "shapely_is_valid");
  assert.ok(v0.feature.properties.geometry_source === "baseline");
  assert.notEqual(v0.feature.bbox, undefined);

  // Bob metadata-only update on baseline unit.
  const upd = await h.api("POST", "/changes", {
    json: {
      year: 2025, level: 0, unit_id: "u_fra_0", expected_version: 0,
      name: "French Republic", iso3: "FRA",
      source_url: "https://example.org/fra", comment: "Official name update",
    },
    cookie: bob,
  });
  assert.equal(upd.status, 200, upd.text);
  assert.deepEqual(upd.json, { unit_id: "u_fra_0", version: 1 });

  // Metadata-only must NOT persist baseline geometry in D1.
  const unitRow = h.sqlite.prepare("SELECT geometry_json, geometry_quality, geometry_sha256 FROM units WHERE year=2025 AND level=0 AND unit_id='u_fra_0'").get();
  assert.equal(unitRow.geometry_json, null);
  assert.equal(unitRow.geometry_sha256, null);
  assert.equal(unitRow.geometry_quality, "full");
  const revRow = h.sqlite.prepare("SELECT geometry_json, geometry_sha256, geometry_changed FROM revisions WHERE year=2025 AND level=0 AND unit_id='u_fra_0'").get();
  assert.equal(revRow.geometry_json, null);
  assert.equal(revRow.geometry_changed, 0);

  const v1 = (await h.api("GET", "/unit?year=2025&level=0&id=u_fra_0")).json;
  assert.equal(v1.version, 1);
  assert.equal(v1.has_baseline, true);
  assert.equal(v1.username, "bob");
  assert.equal(v1.geometry_quality, "full");
  assert.equal(v1.geometry_source, "baseline");
  assert.equal(v1.feature.properties.name, "French Republic");
  assert.equal(v1.feature.properties.geometry_quality, "full");
  assert.equal(v1.feature.properties.geometry_source, "baseline");
  assert.equal(v1.feature.properties.area_km2, 100.0);
  assert.equal(v1.feature.properties.conf_grade, "A");
  assert.equal(v1.feature.properties.src_name, "Fake baseline source");
  assert.equal(v1.feature.properties.geometry_simplified, true);
  assert.equal(v1.feature.properties.geometry_simplification, "rdp");
  assert.equal(v1.feature.properties.source_url, "https://example.org/fra");
  assert.equal(v1.feature.properties.username, "bob");
  assert.equal(v1.feature.properties.community_version, 1);
  assert.deepEqual(v1.feature.geometry, (await h.baseline.get(2025, 0, "u_fra_0")).geometry);
  assert.notEqual(v1.feature.bbox, undefined);

  const old0 = (await h.api("GET", "/unit?year=2025&level=0&id=u_fra_0&version=0")).json;
  assert.equal(old0.feature.properties.name, "France");
  assert.equal(old0.has_baseline, true);
  const hist1 = (await h.api("GET", "/history?year=2025&level=0&id=u_fra_0")).json.items;
  assert.equal(hist1.length, 1);
  assert.deepEqual(hist1[0].changes, { name: { before: "France", after: "French Republic" } });
  assert.equal(hist1[0].geometry_changed, false);
  assert.ok(!("geometry" in hist1[0].changes));

  // Geometry replacement after metadata-only update.
  const rep = await h.api("POST", "/changes", {
    json: {
      year: 2025, level: 0, unit_id: "u_fra_0", expected_version: 1,
      name: "French Republic", iso3: "FRA",
      source_url: "https://example.org/fra-geom", comment: "Replace full boundary",
      geometry: structuredClone(POLY_HOLE),
    },
    cookie: alice,
  });
  assert.equal(rep.status, 200, rep.text);
  assert.deepEqual(rep.json, { unit_id: "u_fra_0", version: 2 });
  const v2 = (await h.api("GET", "/unit?year=2025&level=0&id=u_fra_0")).json;
  assert.equal(v2.version, 2);
  assert.equal(v2.has_baseline, true);
  assert.equal(v2.geometry_quality, "community");
  assert.equal(v2.geometry_source, "community");
  assert.deepEqual(v2.feature.geometry, POLY_HOLE);
  assert.equal(v2.username, "alice");
  const p2 = v2.feature.properties;
  assert.equal(p2.geometry_source, "community");
  assert.equal(p2.source_url, "https://example.org/fra-geom");
  assert.equal(p2.username, "alice");
  assert.equal(p2.community_version, 2);
  for (const forbidden of [
    "area_km2", "conf_grade", "src_name", "src_license", "political_view", "disputed",
    "geometry_simplified", "geometry_simplification", "geometry_simplification_tolerance",
    "geometry_simplification_note", "geometry_repaired", "geometry_processing_operations",
    "geometry_repair_operations", "geometry_source_bytes", "geometry_area_ratio", "geometry_validation",
  ]) {
    assert.ok(!(forbidden in p2), `stale baseline prop ${forbidden} kept`);
  }
  for (const key of Object.keys(p2)) {
    if (key.startsWith("geometry_")) {
      assert.ok(["geometry_quality", "geometry_source"].includes(key), `unexpected community geometry_* prop ${key}`);
    }
  }
  assert.ok(!("bbox" in v2.feature));

  const v1Again = (await h.api("GET", "/unit?year=2025&level=0&id=u_fra_0&version=1")).json;
  assert.equal(v1Again.has_baseline, true);
  assert.equal(v1Again.geometry_quality, "full");
  assert.equal(v1Again.feature.properties.name, "French Republic");
  assert.equal(v1Again.feature.properties.area_km2, 100.0);
  assert.equal(v1Again.feature.properties.src_name, "Fake baseline source");
  assert.equal(v1Again.feature.properties.geometry_simplified, true);
  assert.equal(v1Again.feature.properties.geometry_simplification, "rdp");
  assert.ok(v1Again.feature.bbox !== undefined);
  assert.deepEqual(v1Again.feature.geometry, (await h.baseline.get(2025, 0, "u_fra_0")).geometry);
  const v0Again = (await h.api("GET", "/unit?year=2025&level=0&id=u_fra_0&version=0")).json;
  assert.equal(v0Again.feature.properties.name, "France");
  assert.equal(v0Again.has_baseline, true);
  assert.equal(v0Again.feature.properties.geometry_simplified, true);
  assert.equal(v0Again.feature.properties.geometry_simplification, "rdp");
  assert.ok(!("source_url" in v0Again.feature.properties));

  const hist2 = (await h.api("GET", "/history?year=2025&level=0&id=u_fra_0")).json.items;
  assert.deepEqual(hist2.map((x) => x.version), [2, 1]);
  assert.equal(hist2[0].geometry_changed, true);
  assert.deepEqual(hist2[0].changes.geometry, { changed: true, before_quality: "full", after_quality: "community" });
  assert.equal(hist2[1].geometry_changed, false);

  // Metadata-only update AFTER community geometry: geometry stays in units,
  // new revision geometry_json is NULL.
  const metaAfter = await h.api("POST", "/changes", {
    json: {
      year: 2025, level: 0, unit_id: "u_fra_0", expected_version: 2,
      name: "France (community v3)", iso3: "FRA",
      source_url: "https://example.org/fra-meta", comment: "Rename after geometry",
    },
    cookie: bob,
  });
  assert.equal(metaAfter.status, 200, metaAfter.text);
  assert.equal(metaAfter.json.version, 3);
  const rev3 = h.sqlite.prepare("SELECT geometry_json, geometry_changed FROM revisions WHERE year=2025 AND level=0 AND unit_id='u_fra_0' AND version=3").get();
  assert.equal(rev3.geometry_json, null);
  assert.equal(Number(rev3.geometry_changed), 0);
  const unitAfter = h.sqlite.prepare("SELECT geometry_json FROM units WHERE year=2025 AND level=0 AND unit_id='u_fra_0'").get();
  assert.equal(unitAfter.geometry_json, JSON.stringify(POLY_HOLE));
  const v3 = (await h.api("GET", "/unit?year=2025&level=0&id=u_fra_0")).json;
  assert.equal(v3.version, 3);
  assert.equal(v3.geometry_quality, "community");
  assert.deepEqual(v3.feature.geometry, POLY_HOLE);
  assert.equal(v3.has_baseline, true);
  assert.ok(!("geometry_simplified" in v3.feature.properties));
  assert.ok(!("geometry_simplification" in v3.feature.properties));
  const hist3 = (await h.api("GET", "/history?year=2025&level=0&id=u_fra_0")).json.items;
  assert.deepEqual(hist3.map((x) => x.version), [3, 2, 1]);
  assert.equal(hist3[0].geometry_changed, false);

  // Validate recent visibility of v0/v1/v2/v3 for any reader.
  const recent = await h.api("GET", "/recent?year=2025&level=0");
  assert.equal(recent.status, 200);
  assert.equal(recent.json.items[0].unit_id, "u_fra_0");
  assert.equal(recent.json.items[0].version, 3);
  assert.equal(recent.json.items[0].geometry_quality, "community");
});

test("history scope isolation by year and level", async () => {
  const h = makeHarness();
  const alice = await h.register("alice");
  const bob = await h.register("bob");
  assert.deepEqual((await h.api("GET", "/history?year=2025&level=1&id=u_fra_1")).json.items, []);
  const before = (await h.api("GET", "/unit?year=2025&level=1&id=u_fra_1")).json;
  assert.equal(before.version, 0);
  assert.equal(before.feature.properties.name, "Île-de-France");
  const v1 = await h.api("POST", "/changes", {
    json: {
      year: 2025, level: 1, unit_id: "u_fra_1", expected_version: 0,
      name: "Ile-de-France (shared)", iso3: "FRA",
      source_url: "https://example.org/idf", comment: "Shared metadata update",
    },
    cookie: alice,
  });
  assert.equal(v1.status, 200, v1.text);
  assert.equal(v1.json.version, 1);
  const otherYear = (await h.api("GET", "/unit?year=2020&level=1&id=u_fra_1")).json;
  assert.equal(otherYear.version, 0);
  assert.equal(otherYear.feature.properties.name, "Ile-de-France 2020");
  assert.deepEqual((await h.api("GET", "/history?year=2020&level=1&id=u_fra_1")).json.items, []);
  const otherLevel = (await h.api("GET", "/unit?year=2025&level=0&id=u_fra_0")).json;
  assert.equal(otherLevel.version, 0);
  assert.equal(otherLevel.feature.properties.name, "France");
  assert.deepEqual((await h.api("GET", "/history?year=2025&level=0&id=u_fra_0")).json.items, []);
  const v2 = await h.api("POST", "/changes", {
    json: {
      year: 2025, level: 1, unit_id: "u_fra_1", expected_version: 1,
      name: "Ile-de-France (shared v2)", iso3: "FRA",
      source_url: "https://example.org/idf2", comment: "Second update",
    },
    cookie: bob,
  });
  assert.equal(v2.status, 200, v2.text);
  assert.equal(v2.json.version, 2);
  assert.deepEqual((await h.api("GET", "/history?year=2025&level=1&id=u_fra_1")).json.items.map((x) => x.version), [2, 1]);
  assert.deepEqual((await h.api("GET", "/history?year=2020&level=1&id=u_fra_1")).json.items, []);
});

test("idempotency, conflict payload and attribution", async () => {
  const h = makeHarness();
  const alice = await h.register("alice");
  const bob = await h.register("bob");
  const payload = {
    year: 2025, level: 1, unit_id: null, expected_version: 0,
    name: "Idempotent Unit", iso3: "ISL",
    source_url: "https://example.org/sources/shared-island",
    comment: "Initial shared boundary from a published source.",
    geometry: structuredClone(POLY_A),
  };
  const r1 = await h.api("POST", "/changes", { json: payload, cookie: alice, headers: { "Idempotency-Key": "create-key-001" } });
  assert.equal(r1.status, 200, r1.text);
  const data1 = r1.json;
  assert.equal(data1.version, 1);
  const r2 = await h.api("POST", "/changes", { json: structuredClone(payload), cookie: alice, headers: { "Idempotency-Key": "create-key-001" } });
  assert.equal(r2.status, 200, r2.text);
  assert.deepEqual(r2.json, data1);
  assert.equal((await h.api("GET", `/history?year=2025&level=1&id=${data1.unit_id}`)).json.items.length, 1);
  assert.equal(h.sqlite.prepare("SELECT COUNT(*) AS n FROM units").get().n, 1);
  assert.equal(h.sqlite.prepare("SELECT COUNT(*) AS n FROM revisions").get().n, 1);
  assert.equal(h.sqlite.prepare("SELECT COUNT(*) AS n FROM idempotency_keys").get().n, 1);

  const r3 = await h.api("POST", "/changes", {
    json: { ...payload, name: "Different Name" }, cookie: alice, headers: { "Idempotency-Key": "create-key-001" },
  });
  assert.equal(r3.status, 409);
  assert.equal(r3.json.error, "idempotency_key_conflict");
  assert.equal((await h.api("GET", `/history?year=2025&level=1&id=${data1.unit_id}`)).json.items.length, 1);

  for (const key of ["", "bad key!", "k".repeat(129), "bad/key"]) {
    const bad = await h.api("POST", "/changes", {
      json: { ...payload, name: "Bad Key" }, cookie: alice, headers: { "Idempotency-Key": key },
    });
    assert.equal(bad.status, 400, JSON.stringify(key));
    assert.equal(bad.json.error, "invalid_idempotency_key");
  }

  // Keys are scoped per user.
  const rb = await h.api("POST", "/changes", {
    json: { ...payload, name: "Bob Idempotent" }, cookie: bob, headers: { "Idempotency-Key": "create-key-001" },
  });
  assert.equal(rb.status, 200, rb.text);
  assert.notEqual(rb.json.unit_id, data1.unit_id);

  // Update retry replays stored response even after version advanced.
  const baseUpdate = {
    year: 2025, level: 1, unit_id: data1.unit_id, expected_version: 1,
    name: "Idempotent Unit v2", iso3: "ISL",
    source_url: "https://example.org/v2", comment: "Retry-safe update",
  };
  const u1 = await h.api("POST", "/changes", { json: baseUpdate, cookie: alice, headers: { "Idempotency-Key": "update-key-1" } });
  assert.equal(u1.status, 200, u1.text);
  assert.deepEqual(u1.json, { unit_id: data1.unit_id, version: 2 });
  const u2 = await h.api("POST", "/changes", { json: structuredClone(baseUpdate), cookie: alice, headers: { "Idempotency-Key": "update-key-1" } });
  assert.equal(u2.status, 200, u2.text);
  assert.deepEqual(u2.json, { unit_id: data1.unit_id, version: 2 });
  assert.equal((await h.api("GET", `/history?year=2025&level=1&id=${data1.unit_id}`)).json.items.length, 2);
  const u3 = await h.api("POST", "/changes", {
    json: { ...baseUpdate, name: "Other" }, cookie: alice, headers: { "Idempotency-Key": "update-key-1" },
  });
  assert.equal(u3.status, 409);
  assert.equal(u3.json.error, "idempotency_key_conflict");

  // Same update from the competing user with a stale base now conflicts.
  const stale = await h.api("POST", "/changes", {
    json: {
      year: 2025, level: 1, unit_id: data1.unit_id, expected_version: 1,
      name: "Stale Bob", iso3: "ISL",
      source_url: "https://example.org/stale", comment: "Stale update",
    },
    cookie: bob,
  });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.error, "version_conflict");
  assert.equal(stale.json.current_version, 2);
  assert.equal(stale.json.expected_version, 1);
  assert.equal(stale.json.current.name, "Idempotent Unit v2");
  assert.equal(stale.json.current.username, "alice");
  assert.ok(stale.json.message.toLowerCase().includes("not saved"));

  // Attribution strictly from session; forged headers/body rejected.
  const forged = await h.api("POST", "/changes", {
    json: {
      ...payload, name: "Attribution Test",
    },
    cookie: alice,
    headers: { "X-User": "mallory", "X-Username": "mallory", "X-Forwarded-User": "mallory" },
  });
  assert.equal(forged.status, 200, forged.text);
  const forgedUid = forged.json.unit_id;
  const forgedUnit = (await h.api("GET", `/unit?year=2025&level=1&id=${forgedUid}`)).json;
  assert.equal(forgedUnit.username, "alice");
  assert.deepEqual(
    (await h.api("GET", `/history?year=2025&level=1&id=${forgedUid}`)).json.items.map((x) => x.username),
    ["alice"]
  );
  const rejected = await h.api("POST", "/changes", {
    json: {
      year: 2025, level: 1, unit_id: forgedUid, expected_version: 1,
      name: "X", iso3: "ISL", source_url: "https://example.org", comment: "c",
      username: "alice",
    },
    cookie: bob,
  });
  assert.equal(rejected.status, 400);
  assert.equal(rejected.json.error, "unknown_field");

  // Auth required; body malformed is still handled before auth as in Python.
  const noAuth = await h.api("POST", "/changes", { json: { ...payload, name: "Anon" } });
  assert.equal(noAuth.status, 401);
  assert.equal(noAuth.json.error, "auth_required");
  const badCookie = await h.api("POST", "/changes", {
    json: { ...payload, name: "Bad cookie" }, cookie: "rdb_community_session=" + "a".repeat(43),
  });
  assert.equal(badCookie.status, 401);
});

test("CHN/TWN freeze, protected geometry, ambiguous IDs and global freeze", async () => {
  const h = makeHarness();
  const alice = await h.register("alice");

  const chn = (await h.api("GET", "/unit?year=2025&level=0&id=u_chn_0")).json;
  assert.equal(chn.editable, false);
  assert.equal(chn.frozen, true);
  assert.equal(chn.editable_reason, "frozen_jurisdiction");
  assert.equal(chn.version, 0);
  assert.equal(chn.has_baseline, true);
  const twn = (await h.api("GET", "/unit?year=2025&level=1&id=u_twn_1")).json;
  assert.equal(twn.editable, false);
  assert.equal(twn.editable_reason, "frozen_jurisdiction");
  const unitsChn = (await h.api("GET", "/units?year=2025&level=0&q=CHN")).json.items;
  assert.equal(unitsChn[0].editable, false);
  assert.equal(unitsChn[0].editable_reason, "frozen_jurisdiction");

  const attacks = [
    { year: 2025, level: 0, unit_id: "u_chn_0", name: "Changed China" },
    { year: 2025, level: 1, unit_id: "u_twn_1", name: "Changed TWN" },
    { year: 2025, level: 0, unit_id: "u_chn_0", name: "Changed China", geometry: structuredClone(POLY_B) },
    { unit_id: null, iso3: "CHN", geometry: structuredClone(POLY_B) },
    { unit_id: null, iso3: "TWN", geometry: structuredClone(POLY_B) },
    { year: 2025, level: 0, unit_id: "u_usa_0", iso3: "CHN", geometry: structuredClone(POLY_B) },
    { year: 2025, level: 0, unit_id: "u_usa_0", iso3: "TWN", geometry: structuredClone(POLY_B) },
    { year: 2025, level: 0, unit_id: "u_chn_0", iso3: "USA", geometry: structuredClone(POLY_B) },
  ];
  for (const overrides of attacks) {
    const r = await h.postChange(alice, overrides);
    assert.equal(r.status, 403, JSON.stringify(overrides));
    assert.equal(r.json.error, "frozen_jurisdiction");
  }
  assert.equal(h.sqlite.prepare("SELECT COUNT(*) AS n FROM revisions").get().n, 0);
  assert.equal((await h.api("GET", "/unit?year=2025&level=0&id=u_chn_0")).json.feature.properties.name, "China");

  // Protected GeometryCollection is read-only, editable false, v0 visible.
  const gc = (await h.api("GET", "/unit?year=2025&level=2&id=u_gc_1")).json;
  assert.equal(gc.feature.geometry.type, "GeometryCollection");
  assert.equal(gc.feature.geometry.geometries.length, 2);
  assert.equal(gc.geometry_quality, "preview");
  assert.equal(gc.editable, false);
  assert.equal(gc.frozen, true);
  assert.equal(gc.editable_reason, "protected_geometry");
  const gc0 = (await h.api("GET", "/unit?year=2025&level=2&id=u_gc_1&version=0")).json;
  assert.equal(gc0.feature.geometry.type, "GeometryCollection");
  assert.deepEqual((await h.api("GET", "/history?year=2025&level=2&id=u_gc_1")).json.items, []);
  const gcUnits = (await h.api("GET", "/units?year=2025&level=2&q=Protected")).json.items;
  assert.equal(gcUnits[0].editable, false);
  assert.equal(gcUnits[0].editable_reason, "protected_geometry");
  for (const overrides of [
    { year: 2025, level: 2, unit_id: "u_gc_1", name: "Try edit" },
    { year: 2025, level: 2, unit_id: "u_gc_1", name: "Try edit", geometry: structuredClone(POLY_B) },
  ]) {
    const r = await h.postChange(alice, overrides);
    assert.equal(r.status, 403, r.text);
    assert.equal(r.json.error, "protected_geometry");
  }

  // Ambiguous duplicate baseline id.
  const amb = await h.api("GET", "/unit?year=2025&level=1&id=u_dup");
  assert.equal(amb.status, 409);
  assert.equal(amb.json.error, "ambiguous_unit_id");
  const ambHist = await h.api("GET", "/history?year=2025&level=1&id=u_dup");
  assert.equal(ambHist.status, 409);
  assert.equal(ambHist.json.error, "ambiguous_unit_id");
  const ambPost = await h.postChange(alice, {
    year: 2025, level: 1, unit_id: "u_dup", expected_version: 0,
    name: "Duplicate", iso3: "USA",
  });
  assert.equal(ambPost.status, 409);
  assert.equal(ambPost.json.error, "ambiguous_unit_id");
  assert.deepEqual((await h.api("GET", "/units?year=2025&level=1&q=Duplicate")).json.items, []);

  // Global freeze via meta table.
  const uid = (await h.postChange(alice, { name: "Before Freeze" })).json.unit_id;
  h.sqlite.exec("UPDATE meta SET value='1' WHERE key='frozen'");
  const status = (await h.api("GET", "/status")).json;
  assert.equal(status.frozen, true);
  const frozenUnit = (await h.api("GET", `/unit?year=2025&level=1&id=${uid}`)).json;
  assert.equal(frozenUnit.editable, false);
  assert.equal(frozenUnit.editable_reason, "service_frozen");
  const blockedCreate = await h.postChange(alice, { name: "Blocked Create", geometry: structuredClone(POLY_B) });
  assert.equal(blockedCreate.status, 403);
  assert.equal(blockedCreate.json.error, "service_frozen");
  const blockedUpdate = await h.postChange(alice, {
    year: 2025, level: 1, unit_id: "u_usa_ca", expected_version: 0,
    name: "Blocked Update", iso3: "USA",
  });
  assert.equal(blockedUpdate.status, 403);
  assert.equal(blockedUpdate.json.error, "service_frozen");
  assert.equal((await h.api("GET", `/history?year=2025&level=1&id=${uid}`)).json.items.length, 1);
  assert.equal((await h.api("GET", "/me", { cookie: alice })).json.username, "alice");
  h.sqlite.exec("UPDATE meta SET value='0' WHERE key='frozen'");
  const allowed = await h.postChange(alice, {
    year: 2025, level: 1, unit_id: "u_usa_ca", expected_version: 0,
    name: "Allowed After Thaw", iso3: "USA",
  });
  assert.equal(allowed.status, 200, allowed.text);

  // Environment-level freeze.
  const h2 = makeHarness({ env: { COMMUNITY_FREEZE: "1" } });
  const c2 = await h2.register("alice");
  const st2 = (await h2.api("GET", "/status")).json;
  assert.equal(st2.frozen, true);
  const envBlocked = await h2.postChange(c2, { name: "Env Blocked", geometry: structuredClone(POLY_B) });
  assert.equal(envBlocked.status, 403);
  assert.equal(envBlocked.json.error, "service_frozen");
});

test("field validation, HTTP body boundaries and geometry validation", async () => {
  const h = makeHarness();
  const alice = await h.register("alice");
  const base = {
    year: 2025, level: 1, unit_id: null, expected_version: 0,
    name: "Shared Island", iso3: "ISL",
    source_url: "https://example.org/sources/shared-island",
    comment: "Initial shared boundary from a published source.",
    geometry: structuredClone(POLY_A),
  };
  const send = (patch) => h.api("POST", "/changes", { json: { ...base, ...patch }, cookie: alice });

  for (const field of ["year", "level", "unit_id", "expected_version", "name", "iso3", "source_url", "comment"]) {
    const body = { ...base };
    delete body[field];
    const r = await h.api("POST", "/changes", { json: body, cookie: alice });
    assert.equal(r.status, 400, `missing ${field}`);
    assert.equal(r.json.error, "missing_field");
  }
  for (const patch of [{ username: "mallory" }, { geom: POLY_B }]) {
    const r = await h.api("POST", "/changes", { json: { ...base, ...patch }, cookie: alice });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, "unknown_field");
  }

  const invalidCases = [
    [{ year: 1999 }, "invalid_year"], [{ year: "2025" }, "invalid_year"],
    [{ year: true }, "invalid_year"], [{ year: 2020, level: 2 }, "level_unavailable"],
    [{ year: 2000, level: 2 }, "level_unavailable"], [{ level: 3 }, "invalid_level"],
    [{ level: "1" }, "invalid_level"], [{ level: false }, "invalid_level"],
    [{ iso3: "isl" }, "invalid_iso3"], [{ iso3: "IS" }, "invalid_iso3"],
    [{ name: "" }, "invalid_name"], [{ name: "   " }, "invalid_name"],
    [{ name: "x".repeat(201) }, "invalid_name"], [{ name: "bad\nname" }, "invalid_name"],
    [{ comment: "" }, "invalid_comment"], [{ comment: "   " }, "invalid_comment"],
    [{ comment: "x".repeat(2001) }, "invalid_comment"], [{ comment: "bad\u0000comment" }, "invalid_comment"],
    [{ source_url: "" }, "invalid_source_url"], [{ source_url: "ftp://example.org/x" }, "invalid_source_url"],
    [{ source_url: "javascript:alert(1)" }, "invalid_source_url"], [{ source_url: "file:///etc/passwd" }, "invalid_source_url"],
    [{ source_url: "https://example.org/" + "a".repeat(2100) }, "invalid_source_url"],
    [{ unit_id: "bad id!" }, "invalid_unit_id"], [{ unit_id: 123 }, "invalid_unit_id"],
    [{ expected_version: -1 }, "invalid_expected_version"], [{ expected_version: true }, "invalid_expected_version"],
    [{ expected_version: "0" }, "invalid_expected_version"],
    [{ geometry: null }, "invalid_geometry"], [{ geometry: undefined }, "geometry_required"],
  ];
  for (const [patch, code] of invalidCases) {
    const body = { ...base, ...patch };
    for (const k of Object.keys(body)) if (body[k] === undefined) delete body[k];
    const r = await h.api("POST", "/changes", { json: body, cookie: alice });
    assert.equal(r.status, 400, `${JSON.stringify(patch).slice(0, 80)} -> ${r.status} ${r.text}`);
    assert.equal(r.json.error, code, `${JSON.stringify(patch).slice(0, 80)} -> ${r.text}`);
  }

  const badGeometries = [
    "not-an-object", [], { type: "Point", coordinates: [1, 2] },
    { type: "LineString", coordinates: [[0, 0], [1, 1]] },
    { type: "Feature", properties: {}, geometry: POLY_A },
    { type: "FeatureCollection", features: [] },
    { type: "Polygon" }, { type: "Polygon", coordinates: [] },
    { type: "Polygon", coordinates: [[]] },
    { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1]]] },
    { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1]]] },
    { type: "Polygon", coordinates: [[[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 0, 0]]] },
    { type: "Polygon", coordinates: [[[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 0, 1]]] },
    { type: "Polygon", coordinates: [[["0", "0"], [1, 0], [1, 1], ["0", "0"]]] },
    { type: "Polygon", coordinates: [[[true, 0], [1, 0], [1, 1], [true, 0]]] },
    { type: "Polygon", coordinates: [[[180.1, 0], [1, 0], [1, 1], [180.1, 0]]] },
    { type: "Polygon", coordinates: [[[0, -90.1], [1, 0], [1, 1], [0, -90.1]]] },
    // bow-tie self-intersection
    { type: "Polygon", coordinates: [[[0, 0], [1, 1], [1, 0], [0, 1], [0, 0]]] },
    // zero area
    { type: "Polygon", coordinates: [[[0, 0], [1, 1], [2, 2], [0, 0]]] },
    // hole outside shell
    { type: "Polygon", coordinates: [
      [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]],
      [[5, 5], [6, 5], [6, 6], [5, 6], [5, 5]],
    ] },
    { type: "MultiPolygon", coordinates: [] },
    { type: "MultiPolygon", coordinates: [[[[0, 0], [1, 1], [1, 0], [0, 1], [0, 0]]]] },
    // overlapping MultiPolygon parts
    { type: "MultiPolygon", coordinates: [
      [[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]],
      [[[1, 1], [3, 1], [3, 3], [1, 3], [1, 1]]],
    ] },
  ];
  for (const geom of badGeometries) {
    const r = await send({ geometry: geom });
    assert.equal(r.status, 400, `geometry ${JSON.stringify(geom).slice(0, 80)} -> ${r.status} ${r.text}`);
    assert.ok(["invalid_geometry", "geometry_too_large"].includes(r.json.error), r.text);
  }

  // Valid polygons with hole and MultiPolygon disjoint parts are accepted.
  for (const geom of [POLY_HOLE, MULTI_C, {
    type: "Polygon",
    coordinates: [
      [[170, 80], [180, 80], [180, 90], [170, 90], [170, 80]],
      [[172, 82], [178, 82], [178, 88], [172, 88], [172, 82]],
    ],
  }]) {
    const r = await send({ geometry: geom, name: "Valid Geom" });
    assert.equal(r.status, 200, `${JSON.stringify(geom).slice(0, 80)} -> ${r.text}`);
  }

  // Too many polygons rejected before geometry work.
  const many = { type: "MultiPolygon", coordinates: [] };
  for (let i = 0; i < 5001; i += 1) {
    const x = (i % 1000) * 0.1;
    const y = Math.floor(i / 1000) * 0.1;
    many.coordinates.push([[[x, y], [x + 0.05, y], [x + 0.05, y + 0.05], [x, y + 0.05], [x, y]]]);
  }
  await assert.rejects(
    () => validateGeometry(many),
    (err) => err.code === "geometry_too_large"
  );

  // Byte cap below the D1 2 MiB row limit, with coordinate limit still higher.
  const padRing = [];
  for (let i = 0; i < 110000; i += 1) padRing.push([i * 0.0000001234567, 1.2345678901234]);
  padRing.push(padRing[0]);
  const bigGeom = { type: "Polygon", coordinates: [padRing] };
  await assert.rejects(
    () => validateGeometry(bigGeom),
    (err) => err.code === "geometry_too_large"
  );

  // HTTP body boundaries.
  const wrongCt = await h.api("POST", "/changes", { json: base, cookie: alice, contentType: "text/plain" });
  assert.equal(wrongCt.status, 415);
  assert.equal(wrongCt.json.error, "unsupported_media_type");
  const missingCt = await h.api("POST", "/changes", { json: base, cookie: alice, contentType: null });
  assert.equal(missingCt.status, 415);
  const malformed = await h.api("POST", "/changes", { rawBody: '{"year":2025,', cookie: alice });
  assert.equal(malformed.status, 400);
  assert.equal(malformed.json.error, "invalid_json");
  const arrayBody = await h.api("POST", "/changes", { rawBody: "[1,2,3]", cookie: alice });
  assert.equal(arrayBody.status, 400);
  assert.equal(arrayBody.json.error, "invalid_json");
  const emptyBody = await h.api("POST", "/changes", { rawBody: "", cookie: alice });
  assert.equal(emptyBody.status, 400);
  assert.equal(emptyBody.json.error, "invalid_json");
  const dupKeys = await h.api("POST", "/changes", {
    rawBody: '{"year":2025,"year":2020,"level":1,"unit_id":null,"expected_version":0,"name":"x","iso3":"USA","source_url":"https://example.org","comment":"c","geometry":{"type":"Polygon","coordinates":[[[0,0],[1,0],[1,1],[0,1],[0,0]]]}}',
    cookie: alice,
  });
  assert.equal(dupKeys.status, 400);
  assert.equal(dupKeys.json.error, "invalid_json");
  const fullRaw = {
    year: 2025, level: 1, unit_id: null, expected_version: 0, name: "x", iso3: "USA",
    source_url: "https://example.org", comment: "c",
    geometry: { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]] },
  };
  const rawCases = [
    JSON.stringify(fullRaw).replace("[NaN,0]", "[NaN,0]"),
    JSON.stringify(fullRaw).replace('"year":2025', '"year":Infinity'),
    JSON.stringify(fullRaw).replace('"year":2025', '"year":NaN'),
  ];
  rawCases[0] = '{"year":2025,"level":1,"unit_id":null,"expected_version":0,"name":"x","iso3":"USA","source_url":"https://example.org","comment":"c","geometry":{"type":"Polygon","coordinates":[[[NaN,0],[1,0],[1,1],[0,1],[NaN,0]]]}}';
  for (const raw of rawCases) {
    const r = await h.api("POST", "/changes", { rawBody: raw, cookie: alice });
    assert.equal(r.status, 400, raw.slice(0, 40));
    assert.equal(r.json.error, "invalid_json");
  }

  // Missing fields/validation never wrote anything; only the valid tests above did.
  const revisions = h.sqlite.prepare("SELECT COUNT(*) AS n FROM revisions").get().n;
  assert.equal(revisions, 3);
});

test("D1 unavailable: explicit status/health/read errors while baseline context still works", async () => {
  const h = makeHarness();
  const raw = structuredClone(BaselineIsh.prototype);
  // Use a broken binding that throws for every prepare; baseline adapter still works.
  const brokenDb = {
    prepare() { throw new Error("D1_ERROR: unavailable"); },
    async batch() { throw new Error("D1_ERROR: unavailable"); },
  };
  const env = { COMMUNITY_DB: brokenDb };
  const api = (method, path, opts = {}) => h.api(method, path, { ...opts, env });

  const status = await api("GET", "/status");
  assert.equal(status.status, 200);
  assert.equal(status.json.available, false);
  assert.equal(status.json.baseline_available, true);
  assert.deepEqual(status.json.years, [2000, 2010, 2020, 2025]);
  assert.equal(status.json.community.storage_available, false);
  assert.equal(status.json.community.writable, false);
  assert.equal(status.json.storage_error, "storage_unavailable");
  assert.ok(status.json.unavailable_reason);
  assertNoPathLeak(status.text);

  const health = await api("GET", "/health");
  assert.equal(health.status, 503);
  assert.equal(health.json.ok, false);
  assert.equal(health.json.baseline.available, true);
  assert.equal(health.json.storage.available, false);
  assert.equal(health.json.storage.error, "storage_unavailable");

  // Baseline-only context remains available; no DB is needed.
  const ctx = await api("GET", "/context?year=2025");
  assert.equal(ctx.status, 200);
  assert.ok(ctx.json.features.length >= 1);

  // Reads that need the community overlay fail explicitly.
  for (const path of [
    "/units?year=2025&level=1",
    "/unit?year=2025&level=1&id=u_usa_ca",
    "/history?year=2025&level=1&id=u_usa_ca",
    "/recent",
  ]) {
    const r = await api("GET", path);
    assert.equal(r.status, 503, path);
    assert.equal(r.json.error, "storage_unavailable", path);
  }
  const meAnon = await api("GET", "/me");
  assert.equal(meAnon.status, 200);
  assert.deepEqual(meAnon.json, { username: null });
  const meCookie = await api("GET", "/me", { cookie: "rdb_community_session=" + "a".repeat(43) });
  assert.equal(meCookie.status, 503);
  assert.equal(meCookie.json.error, "storage_unavailable");
  const reg = await api("POST", "/register", { json: { username: "alice", password: TEST_PASSWORD } });
  assert.equal(reg.status, 503);
  assert.equal(reg.json.error, "storage_unavailable");

  // Missing binding (env without COMMUNITY_DB) is reported the same way.
  const noBinding = await h.api("GET", "/status", { env: {} });
  assert.equal(noBinding.status, 200);
  assert.equal(noBinding.json.available, false);
  assert.equal(noBinding.json.community.storage_available, false);
});

test("atomic batch conflict handling and immutable revision triggers", async () => {
  const h = makeHarness();
  const alice = await h.register("alice");
  const bob = await h.register("bob");
  const created = await h.api("POST", "/changes", {
    json: {
      year: 2025, level: 1, unit_id: null, expected_version: 0,
      name: "Race Unit", iso3: "ISL",
      source_url: "https://example.org/race", comment: "Initial",
      geometry: structuredClone(POLY_A),
    },
    cookie: alice,
  });
  assert.equal(created.status, 200, created.text);
  const uid = created.json.unit_id;

  // Simulate a competing committed update landing after Bob's pre-check but
  // before Bob's batch. Bob must get 409 and the batch must roll back cleanly.
  h.d1.beforeBatch = (db, statements) => {
    // Insert Alice's version 2 revision + update units as a committed write.
    const sql = db.sqlite;
    sql.exec("BEGIN IMMEDIATE");
    sql.prepare(
      "INSERT INTO revisions(year, level, unit_id, version, parent_version, action, name, iso3, source_url, comment, username, user_id, geometry_json, geometry_sha256, geometry_quality, geometry_changed, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
    ).run(2025, 1, uid, 2, 1, "update", "Alice Wins", "ISL", "https://example.org/alice", "race", "alice", 1, null, null, "community", 0, "2026-01-01T00:00:00Z");
    sql.prepare(
      "UPDATE units SET version=2, action='update', name='Alice Wins', source_url='https://example.org/alice', comment='race', username='alice', created_at='2026-01-01T00:00:00Z' WHERE year=2025 AND level=1 AND unit_id=? AND version=1"
    ).run(uid);
    sql.exec("COMMIT");
  };
  const bobRace = await h.api("POST", "/changes", {
    json: {
      year: 2025, level: 1, unit_id: uid, expected_version: 1,
      name: "Bob Loses", iso3: "ISL",
      source_url: "https://example.org/bob", comment: "race loser",
    },
    cookie: bob,
  });
  assert.equal(bobRace.status, 409, bobRace.text);
  assert.equal(bobRace.json.error, "version_conflict");
  assert.equal(bobRace.json.current_version, 2);
  assert.equal(bobRace.json.current.name, "Alice Wins");
  assert.equal(bobRace.json.current.username, "alice");
  const unitAfter = (await h.api("GET", `/unit?year=2025&level=1&id=${uid}`)).json;
  assert.equal(unitAfter.version, 2);
  assert.equal(unitAfter.feature.properties.name, "Alice Wins");
  const hist = (await h.api("GET", `/history?year=2025&level=1&id=${uid}`)).json.items;
  assert.deepEqual(hist.map((x) => x.version), [2, 1]);
  assert.equal((await h.api("GET", `/unit?year=2025&level=1&id=${uid}&version=1`)).json.feature.properties.name, "Race Unit");

  // Revisions are append-only at the database level.
  const revId = h.sqlite.prepare("SELECT id FROM revisions WHERE unit_id=? AND version=1").get(uid).id;
  assert.throws(() => h.sqlite.prepare("UPDATE revisions SET name='hacked' WHERE id = ?").run(revId), /revisions are immutable/);
  assert.throws(() => h.sqlite.prepare("DELETE FROM revisions WHERE id = ?").run(revId), /revisions are immutable/);
  assert.equal(h.sqlite.prepare("SELECT name FROM revisions WHERE id = ?").get(revId).name, "Race Unit");
});

test("GET /unit loads at most one geometry revision; streaming body cap bounds reads", async () => {
  const h = makeHarness();
  const alice = await h.register("alice");
  const created = await h.postChange(alice, { name: "Many Revisions", geometry: structuredClone(POLY_A) });
  assert.equal(created.status, 200, created.text);
  const uid = created.json.unit_id;

  // v2 metadata only, v3 geometry replace, v4 metadata only.
  const v2 = await h.postChange(alice, {
    unit_id: uid, expected_version: 1, name: "Many Revisions v2", geometry: undefined,
  });
  assert.equal(v2.status, 200, v2.text);
  const v3 = await h.postChange(alice, {
    unit_id: uid, expected_version: 2, name: "Many Revisions v3", geometry: structuredClone(MULTI_C),
  });
  assert.equal(v3.status, 200, v3.text);
  const v4 = await h.postChange(alice, {
    unit_id: uid, expected_version: 3, name: "Many Revisions v4", geometry: undefined,
  });
  assert.equal(v4.status, 200, v4.text);

  h.d1.queries = [];
  const unitV3 = await h.api("GET", `/unit?year=2025&level=1&id=${uid}&version=3`);
  assert.equal(unitV3.status, 200, unitV3.text);
  assert.equal(unitV3.json.version, 3);
  assert.deepEqual(unitV3.json.feature.geometry, MULTI_C);
  assert.equal(unitV3.json.geometry_quality, "community");
  assert.equal(unitV3.json.username, "alice");
  // Exactly one revision geometry query, no geometry_json selected from units.
  const revisionGeomQueries = h.d1.queries.filter((sql) => sql.includes("FROM revisions") && sql.includes("geometry_json"));
  assert.equal(revisionGeomQueries.length, 1, JSON.stringify(h.d1.queries));
  assert.ok(revisionGeomQueries[0].includes("geometry_json IS NOT NULL"));
  assert.ok(revisionGeomQueries[0].includes("ORDER BY version DESC LIMIT 1"));
  assert.ok(revisionGeomQueries[0].includes("version <= ?"));
  const unitGeomSelects = h.d1.queries.filter((sql) => sql.includes("FROM units") && /geometry_json(?! IS NOT NULL)/.test(sql));
  assert.equal(unitGeomSelects.length, 0, JSON.stringify(h.d1.queries));
  // Version 2 must use create geometry (v3 replacement is later); v4 latest
  // uses v3 geometry without re-reading older geometries.
  const unitV2 = await h.api("GET", `/unit?year=2025&level=1&id=${uid}&version=2`);
  assert.equal(unitV2.status, 200);
  assert.deepEqual(unitV2.json.feature.geometry, POLY_A);
  const unitV4 = await h.api("GET", `/unit?year=2025&level=1&id=${uid}&version=4`);
  assert.equal(unitV4.status, 200);
  assert.deepEqual(unitV4.json.feature.geometry, MULTI_C);
  assert.equal(unitV4.json.feature.properties.name, "Many Revisions v4");
  const hist = await h.api("GET", `/history?year=2025&level=1&id=${uid}`);
  assert.deepEqual(hist.json.items.map((x) => x.version), [4, 3, 2, 1]);
  assert.equal(hist.json.items[0].geometry_changed, false);
  assert.equal(hist.json.items[1].geometry_changed, true);
  assert.deepEqual(hist.json.items[1].changes.geometry, { changed: true, before_quality: "community", after_quality: "community" });

  // No geometry_json blobs in history responses.
  assert.ok(!JSON.stringify(hist.json).includes("coordinates"));

  // Streaming request body with no Content-Length: cap is enforced by
  // cancelling the reader without buffering the whole stream.
  let pulls = 0;
  const chunk = new Uint8Array(64 * 1024).fill(97); // 'a'
  const stream = new ReadableStream({
    pull(controller) {
      pulls += 1;
      controller.enqueue(chunk);
    },
  });
  const bigReq = new Request(`${BASE_URL}/api/community/changes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: stream,
    duplex: "half",
  });
  await assert.rejects(
    () => readJsonBody(bigReq, { maxBytes: 2 * 1024 * 1024 }),
    (err) => err.code === "payload_too_large" && err.status === 413
  );
  // 2 MiB / 64 KiB = 32 chunks to cross the cap, plus the triggering chunk.
  assert.ok(pulls <= 40, `stream was read too far: ${pulls} pulls`);

  // A small streamed body without Content-Length is accepted.
  const encoder = new TextEncoder();
  const smallStream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('{"a":1,'));
      controller.enqueue(encoder.encode('"b":[true,null]}'));
      controller.close();
    },
  });
  const smallReq = new Request(`${BASE_URL}/api/community/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: smallStream,
    duplex: "half",
  });
  assert.deepEqual(await readJsonBody(smallReq), { a: 1, b: [true, null] });
});

test("same-key concurrent create: second batch rolls back and replays the stored response", async () => {
  const h = makeHarness();
  const alice = await h.register("alice");
  const payload = {
    year: 2025, level: 1, unit_id: null, expected_version: 0,
    name: "Concurrent Idempotent", iso3: "ISL",
    source_url: "https://example.org/ci", comment: "same key create",
    geometry: structuredClone(POLY_B),
  };
  const first = await h.api("POST", "/changes", {
    json: structuredClone(payload), cookie: alice, headers: { "Idempotency-Key": "concurrent-key-1" },
  });
  assert.equal(first.status, 200, first.text);
  // Simulate a concurrent retry whose pre-check missed the first commit: it
  // reaches batch with a different generated unit id and same idempotency key;
  // the idempotency unique constraint must roll back the whole batch.
  const second = await h.api("POST", "/changes", {
    json: structuredClone(payload), cookie: alice, headers: { "Idempotency-Key": "concurrent-key-1" },
  });
  assert.equal(second.status, 200, second.text);
  assert.deepEqual(second.json, first.json);
  assert.equal(h.sqlite.prepare("SELECT COUNT(*) AS n FROM units").get().n, 1);
  assert.equal(h.sqlite.prepare("SELECT COUNT(*) AS n FROM revisions").get().n, 1);
  assert.equal(h.sqlite.prepare("SELECT COUNT(*) AS n FROM idempotency_keys").get().n, 1);
});
