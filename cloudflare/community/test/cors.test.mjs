import test from "node:test";
import assert from "node:assert/strict";
import { makeHarness, TEST_PASSWORD } from "./helpers.mjs";

const EXTERNAL = { Origin: "https://agent.example" };
const PREFLIGHT = {
  Origin: "https://agent.example",
  "Access-Control-Request-Method": "GET",
};
const LINK_DESC = '</openapi.json>; rel="service-desc"; type="application/json"';
const LINK_DOC = '</api.md>; rel="service-doc"; type="text/markdown"';

function assertDiscoveryLink(res) {
  const link = res.headers.get("link") || "";
  assert.ok(link.includes(LINK_DESC), "missing service-desc Link: " + link);
  assert.ok(link.includes(LINK_DOC), "missing service-doc Link: " + link);
}

function assertPublicCors(res) {
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
  assert.equal(res.headers.get("access-control-expose-headers"), "Link");
  assert.equal(res.headers.get("access-control-allow-credentials"), null);
}

function assertNoCors(res) {
  assert.equal(res.headers.get("access-control-allow-origin"), null);
  assert.equal(res.headers.get("access-control-expose-headers"), null);
  assert.equal(res.headers.get("access-control-allow-credentials"), null);
}

test("anonymous public read GETs expose CORS * and discovery Link on success and errors", async () => {
  const h = makeHarness();
  const search = await h.api("GET", "/units?year=2025&level=0&q=FRA", { headers: EXTERNAL });
  assert.equal(search.status, 200);
  assertPublicCors(search);
  assertDiscoveryLink(search);
  assert.ok(search.json.items && search.json.items.length >= 1);
  const unitId = search.json.items[0].unit_id;

  const reads = [
    "/status",
    "/health",
    "/context?year=2025",
    "/units?year=2025&level=0&q=FRA",
    "/unit?year=2025&level=0&id=" + encodeURIComponent(unitId),
    "/history?year=2025&level=0&id=" + encodeURIComponent(unitId),
    "/recent?year=2025&level=0",
  ];
  for (const path of reads) {
    const res = await h.api("GET", path, { headers: EXTERNAL });
    assert.equal(res.status, 200, path + " -> " + res.text.slice(0, 200));
    assertPublicCors(res);
    assertDiscoveryLink(res);
  }

  const bad = await h.api("GET", "/unit?year=2025&level=0", { headers: EXTERNAL });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error, "invalid_query");
  assertPublicCors(bad);
  assertDiscoveryLink(bad);

  const missing = await h.api("GET", "/unit?year=2025&level=0&id=no_such_unit", { headers: EXTERNAL });
  assert.equal(missing.status, 404);
  assertPublicCors(missing);
  assertDiscoveryLink(missing);
});

test("GET /me and non-public routes never receive CORS", async () => {
  const h = makeHarness();
  const me = await h.api("GET", "/me", { headers: EXTERNAL });
  assert.equal(me.status, 200);
  assertNoCors(me);
  assertDiscoveryLink(me);

  for (const path of ["/register", "/login", "/logout", "/changes"]) {
    const res = await h.api("OPTIONS", path, { headers: PREFLIGHT });
    assert.notEqual(res.status, 204, path);
    assert.equal(res.headers.get("allow"), "POST", path);
    assertNoCors(res);
  }
  const meOpt = await h.api("OPTIONS", "/me", { headers: PREFLIGHT });
  assert.equal(meOpt.status, 405);
  assert.equal(meOpt.headers.get("allow"), "GET");
  assertNoCors(meOpt);
  const unknownOpt = await h.api("OPTIONS", "/nope", { headers: PREFLIGHT });
  assert.equal(unknownOpt.status, 405);
  assert.equal(unknownOpt.headers.get("allow"), "GET, POST");
  assertNoCors(unknownOpt);
});

test("public read preflight only allows GET; write preflights stay blocked", async () => {
  const h = makeHarness();
  const routes = ["/status", "/health", "/context", "/units", "/unit", "/history", "/recent"];
  for (const path of routes) {
    const pre = await h.api("OPTIONS", path, { headers: PREFLIGHT });
    assert.equal(pre.status, 204, path);
    assert.equal(pre.headers.get("access-control-allow-origin"), "*", path);
    assert.equal(pre.headers.get("access-control-allow-methods"), "GET", path);
    assert.equal(pre.headers.get("access-control-allow-credentials"), null, path);
  }
  const postPre = await h.api("OPTIONS", "/status", {
    headers: { Origin: "https://agent.example", "Access-Control-Request-Method": "POST" },
  });
  assert.equal(postPre.status, 405);
  assert.equal(postPre.headers.get("allow"), "GET, OPTIONS");
  assertNoCors(postPre);

  const noOrigin = await h.api("OPTIONS", "/status", {
    headers: { "Access-Control-Request-Method": "GET" },
  });
  assert.equal(noOrigin.status, 405);
  assert.equal(noOrigin.headers.get("allow"), "GET, OPTIONS");
  assertNoCors(noOrigin);
  const badTarget = await h.api("OPTIONS", "/register", { headers: PREFLIGHT });
  assert.equal(badTarget.status, 405);
  assert.equal(badTarget.headers.get("allow"), "POST");
  assertNoCors(badTarget);
});

test("cross-origin writes still 403; same-origin writes and cookies unaffected", async () => {
  const h = makeHarness();
  const extReg = await h.api("POST", "/register", {
    json: { username: "cross_user", password: TEST_PASSWORD },
    origin: "https://agent.example",
  });
  assert.equal(extReg.status, 403);
  assert.equal(extReg.json.error, "cross_origin_forbidden");
  assertNoCors(extReg);
  assert.equal(extReg.setCookie, null);

  const extLogin = await h.api("POST", "/login", {
    json: { username: "cross_user", password: TEST_PASSWORD },
    origin: "https://agent.example",
  });
  assert.equal(extLogin.status, 403);
  assert.equal(extLogin.json.error, "cross_origin_forbidden");
  assertNoCors(extLogin);

  const extChange = await h.api("POST", "/changes", {
    json: {},
    origin: "https://agent.example",
  });
  assert.equal(extChange.status, 403);
  assert.equal(extChange.json.error, "cross_origin_forbidden");
  assertNoCors(extChange);

  const reg = await h.api("POST", "/register", {
    json: { username: "same_user", password: TEST_PASSWORD },
  });
  assert.equal(reg.status, 200);
  assertNoCors(reg);
  assert.ok(reg.setCookie && reg.setCookie.includes("HttpOnly"));
  const cookie = reg.setCookie.split(";", 1)[0];
  const me = await h.api("GET", "/me", { cookie });
  assert.equal(me.status, 200);
  assert.deepEqual(me.json, { username: "same_user" });
  const created = await h.postChange(cookie);
  assert.equal(created.status, 200, created.text);
  assertNoCors(created);
  assert.ok(created.json && created.json.version === 1);
});

test("non-ApiError 500 on public GET keeps public CORS + Link but not on /me", async () => {
  const h = makeHarness();
  const boom = () => { throw new Error("injected clock failure"); };
  const health = await h.api("GET", "/health", { headers: EXTERNAL, nowMs: boom });
  assert.equal(health.status, 500, health.text);
  assert.equal(health.json.error, "internal_error");
  assertPublicCors(health);
  assertDiscoveryLink(health);

  const me = await h.api("GET", "/me", { headers: EXTERNAL, nowMs: boom });
  assert.equal(me.status, 200);
  assertNoCors(me);
  assertDiscoveryLink(me);
});

test("Host mismatch rejects GET /me and POST /logout with 403 and no Set-Cookie", async () => {
  const h = makeHarness();
  const badHost = { Host: "evil.example" };

  const me = await h.api("GET", "/me", { headers: badHost });
  assert.equal(me.status, 403, me.text);
  assert.equal(me.json.error, "invalid_host");
  assert.equal(me.setCookie, null);
  assertNoCors(me);

  const logout = await h.api("POST", "/logout", { json: {}, headers: badHost });
  assert.equal(logout.status, 403, logout.text);
  assert.equal(logout.json.error, "invalid_host");
  assert.equal(logout.setCookie, null);
  assertNoCors(logout);
});
