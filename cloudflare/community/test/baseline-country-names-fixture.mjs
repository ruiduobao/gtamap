// Deterministic static-assets fixture for baseline-country-names.test.mjs.
// Serves a small four-anchor baseline layout (ADM0 + ADM1, ADM2 2025) with a
// complete search index, plus the real public assets/data/country-names-i18n.json.

import fs from "node:fs";

export const ORIGIN = "https://gtamap.test";
export const BASE_PATH = "/data/community-baseline/v1.1/";
export const YEARS = [2000, 2010, 2020, 2025];

export const COUNTRY_NAMES_TEXT = fs.readFileSync(
  new URL("../../../assets/data/country-names-i18n.json", import.meta.url),
  "utf8"
);

function fnv1a(text) {
  let h = 2166136261 >>> 0;
  for (const ch of text) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

export function ring(x, y) {
  return [
    [x, y],
    [x + 1, y],
    [x + 1, y + 1],
    [x, y + 1],
    [x, y],
  ];
}

function featureFor(row, level) {
  const [unitId, name, iso3] = row;
  return {
    type: "Feature",
    properties: {
      unit_id: unitId,
      name,
      iso3,
      level,
      snapshot_year: 2025,
      conf_grade: "B",
      disputed: false,
      src_name: "Fixture baseline source",
      src_license: "CC-BY-4.0",
      src_url: "https://example.org/baseline-src",
      geometry_quality: "preview",
    },
    geometry: { type: "Polygon", coordinates: [ring(0, 0)] },
  };
}

const ADM0_ROWS = [
  ["u_per", "PER", "PER", null, "B", false],
  ["u_bra", "Brazil", "BRA", null, "A", false],
  ["u_deu", "the Federal Republic of Germany", "DEU", null, "A", false],
  ["u_bol", "Bolivia (Plurinational State *", "BOL", null, "B", false],
  ["u_npl", "NEPAL", "NPL", null, "B", false],
  ["u_xkx", "XKO", "XKX", null, "B", false],
  ["u_chn", "China", "CHN", null, "A", false],
  ["u_cyp", "Cyprus", "CYP", null, "A", false],
  ["u_esh", "Western Sahara", "ESH", null, "B", false],
  ["u_bgd", "Bangladesh", "BGD", null, "B", false],
  ["u_and", "Andorra", "AND", null, "A", false],
  ["u_fin", "Finland", "FIN", null, "A", false],
  ["u_pol", "Poland", "POL", null, "A", false],
  ["u_irl", "Ireland", "IRL", null, "A", false],
  ["u_tha", "Thailand", "THA", null, "A", false],
  ["u_fra", "France", "FRA", null, "A", false],
  ["u_atf", "French Southern Territories", "ATF", null, "B", false],
  ["u_guf", "French Guiana", "GUF", null, "B", false],
  ["u_pyf", "French Polynesia", "PYF", null, "B", false],
];

const ADM1_ROWS = [
  ["u_per_junin", "Junin", "PER", "u_per", "B", false],
  ["u_per_amazonas", "Amazonas", "PER", "u_per", "B", false],
  ["u_per_lima", "Lima", "PER", "u_per", "A", false],
  ["u_deu_saarland", "Saarland", "DEU", "u_deu", "B", false],
  ["u_deu_bayern", "Bayern", "DEU", "u_deu", "A", false],
  ["u_fra_idf", "Ile-de-France", "FRA", "u_fra", "A", false],
  ["u_fra_bretagne", "Bretagne", "FRA", "u_fra", "A", false],
  ["u_bra_sp", "Sao Paulo", "BRA", "u_bra", "A", false],
  ["u_bra_rj", "Rio de Janeiro", "BRA", "u_bra", "A", false],
  ["u_atf_kerguelen", "Kerguelen", "ATF", null, "B", false],
  ["u_guf_cayenne", "Cayenne", "GUF", null, "B", false],
  ["u_pyf_tahiti", "Tahiti", "PYF", null, "B", false],
  ["u_hnd_fm", "Francisco Morazan", "HND", null, "B", false],
  ["u_bwa_francistown", "Francistown", "BWA", null, "B", false],
  ["u_esh_laayoune", "Laayoune", "ESH", null, "B", false],
  ["u_and_av", "Andorra la Vella", "AND", null, "A", false],
  ["u_cyp_nicosia", "Nicosia", "CYP", null, "A", false],
  ["u_bgd_dhaka", "Dhaka", "BGD", null, "B", false],
  ["u_fin_uusimaa", "Uusimaa", "FIN", null, "A", false],
];

const ADM2_ROWS = [
  ["u_per_junin_d", "Junin District", "PER", "u_per_junin", "B", false],
  ["u_per_lima_d", "Lima District", "PER", "u_per_lima", "A", false],
  ["u_bra_sp_d", "Sao Paulo District", "BRA", "u_bra_sp", "A", false],
];

function foldText(value) {
  return String(value ?? "").normalize("NFKC").toLowerCase().trim();
}

function stripAccents(text) {
  return text.normalize("NFKD").replace(/\p{M}+/gu, "");
}

function addPosting(map, key, index) {
  if (!key) return;
  if (!map.has(key)) map.set(key, new Set());
  map.get(key).add(index);
}

function iterGrams(cps, length) {
  const out = [];
  if (cps.length < length) return out;
  for (let i = 0; i <= cps.length - length; i += 1) {
    out.push(cps.slice(i, i + length).join(""));
  }
  return out;
}

function buildSearchIndex(rows, json) {
  const foldedGrams = { 1: new Map(), 2: new Map(), 3: new Map() };
  const normGrams = { 1: new Map(), 2: new Map(), 3: new Map() };
  const prefixMaps = { 1: new Map(), 2: new Map(), 3: new Map() };
  const exactShort = new Map();

  rows.forEach((row, index) => {
    const normTokens = new Set();
    const foldTokens = new Set();
    for (const field of [row[1], row[2], row[0]]) {
      const normalized = foldText(field);
      if (!normalized) continue;
      for (const token of normalized.split(/\s+/u)) {
        if (!token) continue;
        normTokens.add(token);
        const folded = stripAccents(token);
        if (folded) foldTokens.add(folded);
      }
      const cps = Array.from(normalized);
      for (const length of [1, 2, 3]) {
        if (cps.length >= length) {
          addPosting(prefixMaps[length], cps.slice(0, length).join(""), index);
        }
      }
      if (cps.length <= 3) addPosting(exactShort, normalized, index);
    }
    for (const token of normTokens) {
      const cps = Array.from(token);
      for (const length of [1, 2, 3]) {
        for (const gram of iterGrams(cps, length)) {
          addPosting(normGrams[length], gram, index);
        }
      }
    }
    for (const token of foldTokens) {
      const cps = Array.from(token);
      for (const length of [1, 2, 3]) {
        for (const gram of iterGrams(cps, length)) {
          addPosting(foldedGrams[length], gram, index);
        }
      }
    }
  });

  const serialize = (map) => {
    const out = {};
    for (const [key, set] of map.entries()) out[key] = Array.from(set).sort((a, b) => a - b);
    return out;
  };
  const writeBucketed = (relDir, map, buckets) => {
    const bucketMaps = Array.from({ length: buckets }, () => ({}));
    const flat = serialize(map);
    for (const [key, ids] of Object.entries(flat)) {
      bucketMaps[fnv1a(key) % buckets][key] = ids;
    }
    bucketMaps.forEach((bucket, i) => json(`${relDir}/${pad2(i)}.json`, bucket));
  };

  for (const length of [1, 2, 3]) {
    const buckets = length === 1 ? 16 : length === 2 ? 32 : 64;
    writeBucketed(`grams/${length}`, foldedGrams[length], buckets);
    writeBucketed(`norm/${length}`, normGrams[length], buckets);
    writeBucketed(`prefix/${length}`, prefixMaps[length], buckets);
  }
  const exactBuckets = Array.from({ length: 64 }, () => ({}));
  for (const [key, ids] of Object.entries(serialize(exactShort))) {
    exactBuckets[fnv1a(key) % 64][key] = ids;
  }
  exactBuckets.forEach((bucket, i) => json(`exact/${pad2(i)}.json`, bucket));
}

export function makeFixture() {
  const files = new Map();
  const json = (path, value) => {
    files.set(BASE_PATH + path, {
      contentType: "application/json",
      body: JSON.stringify(value),
    });
  };

  const matrix = { 0: {}, 1: {}, 2: {} };
  for (const year of YEARS) {
    matrix[0][year] = { available: true, complete: true, partial: false, files: [`global_adm0_${year}.geojson`] };
    matrix[1][year] = { available: true, complete: true, partial: false, files: [`global_adm1_${year}.geojson`] };
    matrix[2][year] = year === 2025
      ? { available: true, complete: true, partial: false, files: ["global_adm2_2025.geojson"] }
      : { available: false, files: [], reason: "not_published" };
  }
  json("availability.json", {
    version: "v1.1-test",
    anchors: [...YEARS],
    levels: [0, 1, 2],
    matrix,
  });

  const layers = [];
  for (const year of YEARS) {
    layers.push({ level: 0, year, key: `adm0-${year}`, rows: ADM0_ROWS });
    layers.push({ level: 1, year, key: `adm1-${year}`, rows: ADM1_ROWS });
  }
  layers.push({ level: 2, year: 2025, key: "adm2-2025", rows: ADM2_ROWS });

  const writeLayer = (layer) => {
    const { level, year, key, rows } = layer;
    json(`layers/${key}/layer.json`, {
      key,
      level,
      year,
      entries: rows.length,
      meta_chunk: 256,
      meta_chunks: 1,
    });
    json(`layers/${key}/meta/0000.json`, rows);
    json(`layers/${key}/meta-all.json`, rows);
    buildSearchIndex(rows, (relPath, value) => json(`layers/${key}/${relPath}`, value));

    const chunks = rows.map((row) => Buffer.from(JSON.stringify(featureFor(row, level)), "utf8"));
    let offset = 0;
    const unitsByBucket = new Map();
    rows.forEach((row, index) => {
      const uid = row[0];
      const bucket = fnv1a(uid) % 64;
      if (!unitsByBucket.has(bucket)) unitsByBucket.set(bucket, { units: {}, ambiguous: {} });
      unitsByBucket.get(bucket).units[uid] = [0, offset, chunks[index].length];
      offset += chunks[index].length;
    });
    for (const [bucket, payload] of unitsByBucket.entries()) {
      json(`layers/${key}/units/${pad2(bucket)}.json`, payload);
    }
    files.set(BASE_PATH + `layers/${key}/geom/0000.bin`, {
      contentType: "application/octet-stream",
      body: Buffer.concat(chunks),
    });
  };
  layers.forEach(writeLayer);

  for (const year of YEARS) {
    json(`context/adm0_${year}.json`, {
      type: "FeatureCollection",
      features: ADM0_ROWS.map((row) => featureFor(row, 0)),
    });
  }

  const assets = {
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/assets/data/country-names-i18n.json") {
        return new Response(COUNTRY_NAMES_TEXT, {
          status: 200,
          headers: { "content-type": "application/json; charset=utf-8" },
        });
      }
      const entry = files.get(url.pathname);
      if (!entry) return new Response("not found", { status: 404 });
      return new Response(entry.body, {
        status: 200,
        headers: { "content-type": entry.contentType },
      });
    },
  };
  return { assets, files };
}
