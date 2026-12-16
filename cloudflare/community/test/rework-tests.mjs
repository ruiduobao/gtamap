// Formal rework tests: diacritic/effective-name merge matching, recent
// source_url (latest-only contract) vs per-version history, baseline geometry_*
// derived property stripping, and explicit 503 has_baseline identity on
// baseline asset read failure.

import test from "node:test";
import assert from "node:assert/strict";
import { POLY_A, POLY_B, MULTI_C, POLY_HOLE, makeHarness } from "./helpers.mjs";

test("GET /units preserves baseline diacritic hits and matches effective community names", async () => {
  const h = makeHarness();
  const alice = await h.register("alice");

  // Baseline adapter folds accents and returns Île-de-France for the
  // unaccented query. The service merge must not drop that hit.
  for (const q of ["Ile-de-France", "ile-de-france", "ILE-DE-FRANCE", "Île-de-France", "Ile de France"]) {
    const r = await h.api("GET", `/units?year=2025&level=1&q=${encodeURIComponent(q)}`);
    assert.equal(r.status, 200, `${q} -> ${r.status} ${r.text}`);
    const hit = r.json.items.find((it) => it.unit_id === "u_fra_1");
    assert.ok(hit, `q=${q} did not return u_fra_1: ${JSON.stringify(r.json.items)}`);
    assert.equal(hit.name, "Île-de-France");
    assert.equal(hit.origin, "baseline");
  }

  // Pure community-created unit with accents is found through the service's
  // folded token matching on the effective name.
  const created = await h.api("POST", "/changes", {
    json: {
      year: 2025, level: 1, unit_id: null, expected_version: 0,
      name: "Île du Test Côtier", iso3: "ISL",
      source_url: "https://example.org/test-cotier", comment: "Accented community unit",
      geometry: structuredClone(POLY_B),
    },
    cookie: alice,
  });
  assert.equal(created.status, 200, created.text);
  const cu = created.json.unit_id;
  const foldedQ = await h.api("GET", `/units?year=2025&level=1&q=${encodeURIComponent("Ile du Test Cotier")}`);
  assert.equal(foldedQ.status, 200, foldedQ.text);
  const cre = foldedQ.json.items.find((it) => it.unit_id === cu);
  assert.ok(cre, `folded query missed community unit: ${JSON.stringify(foldedQ.json.items)}`);
  assert.equal(cre.origin, "community");
  assert.equal(cre.name, "Île du Test Côtier");

  // Effective-name matching for a community-overlaid baseline unit:
  // adapter search still knows the baseline name "Île-de-France", but the
  // merged row is named "Zone Neuve".
  const upd = await h.api("POST", "/changes", {
    json: {
      year: 2025, level: 1, unit_id: "u_fra_1", expected_version: 0,
      name: "Zone Neuve", iso3: "FRA",
      source_url: "https://example.org/zone-neuve", comment: "Effective rename",
    },
    cookie: alice,
  });
  assert.equal(upd.status, 200, upd.text);
  const oldNameQ = await h.api("GET", `/units?year=2025&level=1&q=${encodeURIComponent("Ile-de-France")}`);
  assert.equal(oldNameQ.status, 200);
  assert.ok(!oldNameQ.json.items.some((it) => it.unit_id === "u_fra_1"),
    `stale baseline name matched effective renamed unit: ${JSON.stringify(oldNameQ.json.items)}`);
  const newNameQ = await h.api("GET", `/units?year=2025&level=1&q=${encodeURIComponent("Zone Neuve")}`);
  assert.equal(newNameQ.status, 200);
  const renamed = newNameQ.json.items.find((it) => it.unit_id === "u_fra_1");
  assert.ok(renamed, `effective community name missed: ${JSON.stringify(newNameQ.json.items)}`);
  assert.equal(renamed.origin, "community");
  assert.equal(renamed.version, 1);
  assert.equal(renamed.name, "Zone Neuve");
});

test("recent returns source_url for the latest revision only; history returns every revision's source_url", async () => {
  const h = makeHarness();
  const alice = await h.register("alice");
  const bob = await h.register("bob");
  const create = await h.api("POST", "/changes", {
    json: {
      year: 2025, level: 1, unit_id: null, expected_version: 0,
      name: "Source Unit", iso3: "ISL",
      source_url: "https://example.org/source/v1", comment: "v1 create",
      geometry: structuredClone(POLY_A),
    },
    cookie: alice,
  });
  assert.equal(create.status, 200, create.text);
  const uid = create.json.unit_id;
  const v2 = await h.api("POST", "/changes", {
    json: {
      year: 2025, level: 1, unit_id: uid, expected_version: 1,
      name: "Source Unit v2", iso3: "ISL",
      source_url: "https://example.org/source/v2", comment: "v2 metadata",
    },
    cookie: bob,
  });
  assert.equal(v2.status, 200, v2.text);
  const v3 = await h.api("POST", "/changes", {
    json: {
      year: 2025, level: 1, unit_id: uid, expected_version: 2,
      name: "Source Unit v3", iso3: "ISL",
      source_url: "https://example.org/source/v3", comment: "v3 geometry",
      geometry: structuredClone(MULTI_C),
    },
    cookie: alice,
  });
  assert.equal(v3.status, 200, v3.text);

  // Contract retained: /recent lists only each unit's latest revision.
  const recent = await h.api("GET", "/recent?year=2025&level=1");
  assert.equal(recent.status, 200, recent.text);
  assert.equal(recent.json.items.length, 1);
  const r = recent.json.items[0];
  assert.equal(r.unit_id, uid);
  assert.equal(r.version, 3);
  assert.equal(r.action, "update");
  assert.equal(r.username, "alice");
  assert.equal(r.source_url, "https://example.org/source/v3");
  assert.equal(r.comment, "v3 geometry");
  assert.equal(r.geometry_quality, "community");

  // /history lists every version with its own source_url and geometry flag.
  const hist = await h.api("GET", `/history?year=2025&level=1&id=${uid}`);
  assert.equal(hist.status, 200, hist.text);
  const histLatest = hist.json.items.find((x) => x.version === r.version);
  assert.ok(histLatest, "latest recent item should match its history revision");
  assert.match(r.created_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.equal(r.created_at, histLatest.created_at);
  assert.deepEqual(hist.json.items.map((x) => x.version), [3, 2, 1]);
  assert.deepEqual(hist.json.items.map((x) => x.source_url), [
    "https://example.org/source/v3",
    "https://example.org/source/v2",
    "https://example.org/source/v1",
  ]);
  assert.deepEqual(hist.json.items.map((x) => x.username), ["alice", "bob", "alice"]);
  assert.deepEqual(hist.json.items.map((x) => x.action), ["update", "update", "create"]);
  assert.deepEqual(hist.json.items.map((x) => x.geometry_changed), [true, false, true]);
});

test("has_baseline returns explicit 503 on baseline asset failure instead of false-new identity", async () => {
  const h = makeHarness();
  const alice = await h.register("alice");
  const pure = await h.api("POST", "/changes", {
    json: {
      year: 2025, level: 1, unit_id: null, expected_version: 0,
      name: "Pure Community", iso3: "ISL",
      source_url: "https://example.org/pure", comment: "Pure community unit",
      geometry: structuredClone(POLY_A),
    },
    cookie: alice,
  });
  assert.equal(pure.status, 200, pure.text);
  const pureUid = pure.json.unit_id;

  // Community geometry replacing a published baseline feature.
  const rep = await h.api("POST", "/changes", {
    json: {
      year: 2025, level: 0, unit_id: "u_fra_0", expected_version: 0,
      name: "France Community", iso3: "FRA",
      source_url: "https://example.org/fra-community", comment: "Community boundary",
      geometry: structuredClone(POLY_HOLE),
    },
    cookie: alice,
  });
  assert.equal(rep.status, 200, rep.text);

  const okBase = (await h.api("GET", "/unit?year=2025&level=0&id=u_fra_0")).json;
  assert.equal(okBase.has_baseline, true);
  assert.equal(okBase.geometry_quality, "community");
  assert.ok(!("geometry_simplified" in okBase.feature.properties));
  assert.ok(!("geometry_simplification" in okBase.feature.properties));
  assert.ok(!("geometry_validation" in okBase.feature.properties));
  const okPure = (await h.api("GET", `/unit?year=2025&level=1&id=${pureUid}`)).json;
  assert.equal(okPure.has_baseline, false);

  // One baseline asset read failure must not fabricate has_baseline=false.
  h.baseline.failGet = true;
  for (const path of [
    "/unit?year=2025&level=0&id=u_fra_0",
    "/unit?year=2025&level=0&id=u_fra_0&version=0",
    `/unit?year=2025&level=1&id=${pureUid}`,
    "/history?year=2025&level=0&id=u_fra_0",
    `/history?year=2025&level=1&id=${pureUid}`,
  ]) {
    const r = await h.api("GET", path);
    assert.equal(r.status, 503, `${path} -> ${r.status} ${r.text}`);
    assert.equal(r.json.error, "baseline_unavailable", path);
    assert.ok(!("has_baseline" in r.json), path);
  }

  // Updates to an existing community-geometry row use authoritative D1 row
  // state and still work during the baseline asset outage.
  const metaDown = await h.api("POST", "/changes", {
    json: {
      year: 2025, level: 1, unit_id: pureUid, expected_version: 1,
      name: "Pure Community v2", iso3: "ISL",
      source_url: "https://example.org/pure-v2", comment: "update during baseline outage",
    },
    cookie: alice,
  });
  assert.equal(metaDown.status, 200, metaDown.text);
  assert.deepEqual(metaDown.json, { unit_id: pureUid, version: 2 });

  h.baseline.failGet = false;
  const recovered = (await h.api("GET", "/unit?year=2025&level=0&id=u_fra_0")).json;
  assert.equal(recovered.has_baseline, true);
  assert.equal(recovered.version, 1);
  const recoveredPure = (await h.api("GET", `/unit?year=2025&level=1&id=${pureUid}`)).json;
  assert.equal(recoveredPure.version, 2);
  assert.equal(recoveredPure.has_baseline, false);
  assert.equal((await h.api("GET", "/unit?year=2025&level=0&id=u_fra_0&version=0")).json.has_baseline, true);
  const hist = await h.api("GET", "/history?year=2025&level=0&id=u_fra_0");
  assert.equal(hist.status, 200);
  assert.equal(hist.json.items.length, 1);
});
