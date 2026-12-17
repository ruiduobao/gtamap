// Independent regression tests for baseline ADM0 display names and strict
// exact country-name/ISO3 queries, including four anchor years, natural
// administrative-unit search, and the community service merge path that must
// keep user renames, sources and IDs.

import test from "node:test";
import assert from "node:assert/strict";
import { getBaseline } from "../baseline.mjs";
import { makeHarness } from "./helpers.mjs";
import {
  ORIGIN,
  COUNTRY_NAMES_TEXT,
  ring,
  makeFixture,
} from "./baseline-country-names-fixture.mjs";

const YEARS = [2000, 2010, 2020, 2025];

async function adapterFor(assets) {
  const env = { ASSETS: assets };
  const request = new Request(`${ORIGIN}/api/community/units?year=2025&level=0&q=test`);
  return getBaseline(env, request);
}

test("ADM0 baseline display uses canonical names and keeps identity/source fields", async () => {
  const { assets } = makeFixture();
  const baseline = await adapterFor(assets);

  const per = await baseline.get(2025, 0, "u_per");
  assert.equal(per.properties.name, "Peru");
  assert.equal(per.properties.iso3, "PER");
  assert.equal(per.properties.unit_id, "u_per");
  assert.equal(per.properties.src_name, "Fixture baseline source");
  assert.equal(per.properties.src_license, "CC-BY-4.0");
  assert.equal(per.properties.src_url, "https://example.org/baseline-src");
  assert.deepEqual(per.geometry, { type: "Polygon", coordinates: [ring(0, 0)] });

  assert.equal((await baseline.get(2025, 0, "u_deu")).properties.name, "Germany");
  assert.equal((await baseline.get(2025, 0, "u_bol")).properties.name, "Bolivia");
  assert.equal((await baseline.get(2025, 0, "u_npl")).properties.name, "Nepal");
  assert.equal((await baseline.get(2025, 0, "u_xkx")).properties.name, "Kosovo");

  const ctx = await baseline.context(2025);
  const byIso = new Map(ctx.features.map((f) => [f.properties.iso3, f]));
  assert.equal(byIso.get("PER").properties.name, "Peru");
  assert.equal(byIso.get("DEU").properties.name, "Germany");
  assert.equal(byIso.get("PER").properties.unit_id, "u_per");
  assert.equal(byIso.get("PER").properties.src_name, "Fixture baseline source");

  // ADM1 display names are not replaced by the country name.
  const junin = await baseline.get(2025, 1, "u_per_junin");
  assert.equal(junin.properties.name, "Junin");
  assert.equal(junin.properties.iso3, "PER");
});

test("ADM0 search accepts all nine language names plus ISO3 in all four years", async () => {
  const { assets } = makeFixture();
  const baseline = await adapterFor(assets);
  const names = JSON.parse(COUNTRY_NAMES_TEXT);
  const perNames = names.names.PER;
  const queries = [
    ...names.languages.map((lang) => perNames[lang]),
    "PER",
    "per",
  ];
  for (const year of YEARS) {
    for (const q of queries) {
      const results = await baseline.search(year, 0, q, 10);
      assert.equal(results.length, 1, `${year} query ${q} should find only Peru`);
      assert.equal(results[0].unit_id, "u_per");
      assert.equal(results[0].iso3, "PER");
      assert.equal(results[0].name, "Peru", `${year} query ${q} should display canonical name`);
      assert.equal(results[0].snapshot_year, year);
    }
  }

  for (const q of ["Germany", "Deutschland", "德国", "DEU"]) {
    const results = await baseline.search(2025, 0, q, 10);
    assert.ok(results.some((r) => r.unit_id === "u_deu" && r.name === "Germany"), q);
  }
  for (const q of ["Bolivia", "Bolivie", "玻利维亚", "BOL"]) {
    const results = await baseline.search(2025, 0, q, 10);
    assert.ok(results.some((r) => r.unit_id === "u_bol" && r.name === "Bolivia"), q);
  }
  for (const q of ["Nepal", "Népal", "尼泊尔", "NPL"]) {
    const results = await baseline.search(2025, 0, q, 10);
    assert.ok(results.some((r) => r.unit_id === "u_npl" && r.name === "Nepal"), q);
  }
  for (const q of ["Kosovo", "科索沃", "XKX"]) {
    const results = await baseline.search(2025, 0, q, 10);
    assert.ok(results.some((r) => r.unit_id === "u_xkx" && r.name === "Kosovo"), q);
  }
});

test("ADM1/ADM2 country-name queries resolve to ISO3 while keeping unit names", async () => {
  const { assets } = makeFixture();
  const baseline = await adapterFor(assets);

  for (const q of ["Peru", "秘鲁", "Pérou", "Perú", "ペルー"]) {
    const results = await baseline.search(2025, 1, q, 10);
    const ids = results.map((r) => r.unit_id).sort();
    assert.deepEqual(ids, ["u_per_amazonas", "u_per_junin", "u_per_lima"], q);
    for (const item of results) {
      assert.equal(item.iso3, "PER");
      assert.notEqual(item.name, "Peru");
      assert.notEqual(item.name, "PER");
    }
  }

  const bra1 = await baseline.search(2025, 1, "Brasil", 10);
  assert.deepEqual(bra1.map((r) => r.unit_id).sort(), ["u_bra_rj", "u_bra_sp"]);

  const fra1 = await baseline.search(2025, 1, "France", 10);
  assert.deepEqual(fra1.map((r) => r.unit_id).sort(), ["u_fra_bretagne", "u_fra_idf"]);
  assert.ok(fra1.every((r) => r.iso3 === "FRA"));

  const per2 = await baseline.search(2025, 2, "Peru", 10);
  assert.deepEqual(per2.map((r) => r.unit_id).sort(), ["u_per_junin_d", "u_per_lima_d"]);
  assert.ok(per2.every((r) => r.iso3 === "PER" && !/^Peru$/i.test(r.name)));
});

function assertOnly({ items, ids, iso3, level, year, label }) {
  const gotIds = items.map((it) => it.unit_id).sort();
  const wantIds = [...ids].sort();
  assert.deepEqual(gotIds, wantIds, `${label}: ids ${JSON.stringify(gotIds)}`);
  for (const item of items) {
    assert.equal(item.iso3, iso3, `${label}: iso3 ${item.iso3}`);
    assert.equal(item.level, level, `${label}: level ${item.level}`);
    assert.equal(item.snapshot_year, year, `${label}: snapshot_year ${item.snapshot_year}`);
  }
}

test("exact ISO3 / unique country name queries are strict in all four years (ADM0 + ADM1, no false positives)", async () => {
  const { assets } = makeFixture();
  const baseline = await adapterFor(assets);

  for (const year of YEARS) {
    // ADM0: no alias substrings/prefixes may pull in other countries.
    for (const q of ["PER", "秘鲁", "Peru"]) {
      assertOnly({
        items: await baseline.search(year, 0, q, 50),
        ids: ["u_per"], iso3: "PER", level: 0, year, label: `ADM0 ${year} ${q}`,
      });
    }
    assertOnly({
      items: await baseline.search(year, 0, "ESH", 50),
      ids: ["u_esh"], iso3: "ESH", level: 0, year, label: `ADM0 ${year} ESH`,
    });
    assertOnly({
      items: await baseline.search(year, 0, "AND", 50),
      ids: ["u_and"], iso3: "AND", level: 0, year, label: `ADM0 ${year} AND`,
    });
    for (const q of ["FRA", "France"]) {
      assertOnly({
        items: await baseline.search(year, 0, q, 50),
        ids: ["u_fra"], iso3: "FRA", level: 0, year, label: `ADM0 ${year} ${q}`,
      });
    }
    assertOnly({
      items: await baseline.search(year, 0, "Germany", 50),
      ids: ["u_deu"], iso3: "DEU", level: 0, year, label: `ADM0 ${year} Germany`,
    });
    assertOnly({
      items: await baseline.search(year, 0, "DEU", 50),
      ids: ["u_deu"], iso3: "DEU", level: 0, year, label: `ADM0 ${year} DEU`,
    });

    // ADM1: country queries return only that ISO3's units; natural unit search stays intact.
    for (const q of ["PER", "秘鲁", "Peru"]) {
      assertOnly({
        items: await baseline.search(year, 1, q, 50),
        ids: ["u_per_amazonas", "u_per_junin", "u_per_lima"],
        iso3: "PER", level: 1, year, label: `ADM1 ${year} ${q}`,
      });
    }
    for (const q of ["FRA", "France"]) {
      assertOnly({
        items: await baseline.search(year, 1, q, 50),
        ids: ["u_fra_bretagne", "u_fra_idf"],
        iso3: "FRA", level: 1, year, label: `ADM1 ${year} ${q}`,
      });
    }
    for (const q of ["DEU", "Germany"]) {
      assertOnly({
        items: await baseline.search(year, 1, q, 50),
        ids: ["u_deu_bayern", "u_deu_saarland"],
        iso3: "DEU", level: 1, year, label: `ADM1 ${year} ${q}`,
      });
    }
    assertOnly({
      items: await baseline.search(year, 1, "ESH", 50),
      ids: ["u_esh_laayoune"], iso3: "ESH", level: 1, year, label: `ADM1 ${year} ESH`,
    });
    assertOnly({
      items: await baseline.search(year, 1, "AND", 50),
      ids: ["u_and_av"], iso3: "AND", level: 1, year, label: `ADM1 ${year} AND`,
    });
    // Non-country administrative unit names still use natural search.
    assertOnly({
      items: await baseline.search(year, 1, "Saarland", 50),
      ids: ["u_deu_saarland"], iso3: "DEU", level: 1, year, label: `ADM1 ${year} Saarland`,
    });
  }
});

test("community user rename, source and ID are not overridden by baseline names/aliases", async () => {
  const { assets } = makeFixture();
  const h = makeHarness({
    env: { ASSETS: assets },
    getBaseline: (env, request) => getBaseline(env, request),
  });
  const alice = await h.register("alice_baseline");
  const change = await h.postChange(alice, {
    year: 2025,
    level: 0,
    unit_id: "u_per",
    expected_version: 0,
    name: "Custom Peru Name",
    iso3: "PER",
    source_url: "https://example.org/custom-peru",
    comment: "User renamed ADM0",
    geometry: undefined,
  });
  assert.equal(change.status, 200, change.text);

  const byAlias = await h.api("GET", "/units?year=2025&level=0&q=Peru&limit=10");
  assert.equal(byAlias.status, 200, byAlias.text);
  const hit = byAlias.json.items.find((item) => item.unit_id === "u_per");
  assert.ok(hit, "alias search should find the unit");
  assert.equal(hit.name, "Custom Peru Name");
  assert.equal(hit.iso3, "PER");
  assert.equal(hit.unit_id, "u_per");
  assert.equal(hit.origin, "community");
  assert.equal(hit.version, 1);

  // The community effective name governs merged search: the renamed row keeps
  // its own name/ID/source, and iso3 or new-name queries still find it.
  const byIso = await h.api("GET", "/units?year=2025&level=0&q=PER&limit=10");
  assert.equal(byIso.status, 200, byIso.text);
  const hitIso = byIso.json.items.find((item) => item.unit_id === "u_per");
  assert.ok(hitIso);
  assert.equal(hitIso.name, "Custom Peru Name");
  assert.equal(hitIso.iso3, "PER");
  assert.equal(hitIso.unit_id, "u_per");
  assert.equal(hitIso.origin, "community");

  const byNewName = await h.api(
    "GET",
    "/units?year=2025&level=0&q=" + encodeURIComponent("Custom Peru Name") + "&limit=10"
  );
  assert.equal(byNewName.status, 200, byNewName.text);
  const hitNew = byNewName.json.items.find((item) => item.unit_id === "u_per");
  assert.ok(hitNew);
  assert.equal(hitNew.name, "Custom Peru Name");

  const unit = await h.api("GET", "/unit?year=2025&level=0&id=u_per");
  assert.equal(unit.status, 200, unit.text);
  assert.equal(unit.json.feature.properties.name, "Custom Peru Name");
  assert.equal(unit.json.feature.properties.unit_id, "u_per");
  assert.equal(unit.json.feature.properties.iso3, "PER");
  assert.equal(unit.json.feature.properties.source_url, "https://example.org/custom-peru");
  assert.equal(unit.json.feature.properties.src_name, "Fixture baseline source");

  const version0 = await h.api("GET", "/unit?year=2025&level=0&id=u_per&version=0");
  assert.equal(version0.status, 200, version0.text);
  assert.equal(version0.json.feature.properties.name, "Peru");
  assert.equal(version0.json.feature.properties.unit_id, "u_per");
});
