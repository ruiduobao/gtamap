// Test helpers: deterministic fake baseline adapter and an in-process D1
// adapter backed by Node's built-in SQLite with the real migration triggers.
// This is for local tests only; workerd/wrangler tests live separately.

import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { handleCommunityRequest } from "../handler.js";

const MIGRATIONS_DIR = new URL("../migrations/", import.meta.url);
export const MIGRATION_SQL = fs.readdirSync(MIGRATIONS_DIR)
  .filter((name) => name.toLowerCase().endsWith(".sql"))
  .sort()
  .map((name) => fs.readFileSync(new URL(name, MIGRATIONS_DIR), "utf8"))
  .join("\n");

export const BASE_URL = "https://gtamap.test";
export const TEST_PASSWORD = "Test-Password-123!";

export function ring(x, y, size = 1) {
  return [
    [x, y],
    [x + size, y],
    [x + size, y + size],
    [x, y + size],
    [x, y],
  ];
}

export const POLY_A = { type: "Polygon", coordinates: [ring(0, 0)] };
export const POLY_B = { type: "Polygon", coordinates: [ring(3, 3)] };
export const MULTI_C = {
  type: "MultiPolygon",
  coordinates: [[ring(10, 10)], [ring(12, 12)]],
};
export const POLY_HOLE = {
  type: "Polygon",
  coordinates: [
    ring(20, 20, 4),
    [
      [21, 21], [23, 21], [23, 23], [21, 23], [21, 21],
    ],
  ],
};

export class AmbiguousUnitIdError extends Error {
  constructor(message = "u_dup duplicate features") {
    super(message);
    this.name = "AmbiguousUnitIdError";
    this.status = 409;
    this.code = "ambiguous_unit_id";
  }
}

export class UnavailableDataError extends Error {
  constructor(message) {
    super(message);
    this.name = "UnavailableDataError";
    this.status = 503;
    this.code = "baseline_unavailable";
  }
}

export class InvalidQueryError extends Error {
  constructor(message) {
    super(message);
    this.name = "InvalidQueryError";
    this.status = 400;
    this.code = "invalid_query";
  }
}

export class BaselineIsh {
  constructor() {
    this.YEARS = [2000, 2010, 2020, 2025];
    this.features = new Map();
    this.failGet = false;
    this.build();
  }

  add(year, level, uid, iso3, name, geometry, quality = "preview", extra = {}) {
    const props = {
      unit_id: uid,
      name,
      iso3,
      snapshot_year: year,
      level,
      geometry_quality: quality,
      ...extra,
    };
    this.features.set(`${year}:${level}:${uid}`, {
      type: "Feature",
      properties: props,
      geometry,
      bbox: [0, 0, 2, 2],
    });
  }

  build() {
    for (const year of this.YEARS) {
      this.add(year, 0, "u_chn_0", "CHN", "China", { type: "Polygon", coordinates: [ring(100, 20)] });
      this.add(year, 0, "u_twn_0", "TWN", "Taiwan region", { type: "Polygon", coordinates: [ring(120, 22)] });
      this.add(year, 0, "u_usa_0", "USA", "United States", {
        type: "MultiPolygon",
        coordinates: [[ring(-100, 30)], [ring(-90, 30)]],
      });
      this.add(year, 0, "u_fra_0", "FRA", "France", { type: "Polygon", coordinates: [ring(2, 46)] }, "full", {
        area_km2: 100.0,
        conf_grade: "A",
        src_name: "Fake baseline source",
        src_license: "CC-BY-4.0",
        src_url: "https://example.org/baseline-src",
        political_view: "test view",
        disputed: false,
        geometry_simplified: true,
        geometry_repaired: false,
        geometry_simplification: "rdp",
        geometry_simplification_tolerance: 0.01,
        geometry_simplification_note: "Derived browse-preview copy of a published feature.",
        geometry_processing_operations: ["simplify"],
        geometry_repair_operations: [],
        geometry_source_bytes: 4096,
        geometry_area_ratio: 0.98,
        geometry_validation: "shapely_is_valid",
      });
      this.add(year, 1, "u_fra_1", "FRA", `Ile-de-France ${year}`, { type: "Polygon", coordinates: [ring(2, 48)] });
      this.add(year, 1, "u_usa_ca", "USA", `California ${year}`, { type: "Polygon", coordinates: [ring(-122, 36)] });
      this.add(year, 1, "u_chn_1", "CHN", "China province", { type: "Polygon", coordinates: [ring(105, 25)] });
      this.add(year, 1, "u_twn_1", "TWN", "Taiwan county", { type: "Polygon", coordinates: [ring(121, 23)] });
    }
    this.add(2025, 1, "u_fra_1", "FRA", "Île-de-France", { type: "Polygon", coordinates: [ring(2, 48)] });
    this.add(2025, 1, "u_usa_ca", "USA", "California", { type: "Polygon", coordinates: [ring(-122, 36)] });
    this.add(2025, 2, "u_gc_1", "ATA", "Protected GC", {
      type: "GeometryCollection",
      geometries: [
        { type: "Point", coordinates: [10, 10] },
        { type: "LineString", coordinates: [[10, 10], [11, 11]] },
      ],
    });
    this.add(2025, 2, "u_bra_2", "BRA", "Brazil ADM2", { type: "Polygon", coordinates: [ring(-50, -15)] });
  }

  validate(year, level) {
    if (!this.YEARS.includes(year)) throw new UnavailableDataError(`year=${year} is not a published anchor year`);
    if (![0, 1, 2].includes(level)) throw new InvalidQueryError(`level must be one of (0, 1, 2), got ${level}`);
    if (level === 2 && year !== 2025) throw new UnavailableDataError(`No web GeoJSON for level=${level}, year=${year}`);
  }

  async availability() {
    const matrix = {};
    const fakeRoot = "C:\\fake data\\web";
    for (const level of [0, 1, 2]) {
      matrix[String(level)] = {};
      for (const year of this.YEARS) {
        const available = !(level === 2 && year !== 2025);
        if (available) {
          const absolute = `${fakeRoot}\\global_adm${level}_${year}.geojson`;
          const entry = { available: true, files: [absolute], split_by_continent: level === 2 };
          if (level === 2) entry.parts = [{ file: absolute, region: "oceania" }];
          matrix[String(level)][String(year)] = entry;
        } else {
          matrix[String(level)][String(year)] = {
            available: false, files: [], split_by_continent: false, reason: "not_published",
          };
        }
      }
    }
    return {
      data_root: "C:\\fake data",
      version: "v1.1-test",
      generated: "2026-09-30 04:34",
      anchors: [...this.YEARS],
      levels: [0, 1, 2],
      geometry_quality: "preview",
      matrix,
      notes: ["fake baseline for tests"],
    };
  }

  async search(year, level, q, limit = 50) {
    this.validate(year, level);
    if (!Number.isInteger(limit) || limit < 0) throw new InvalidQueryError("limit must be a non-negative integer");
    const fold = (value) => String(value ?? "")
      .normalize("NFKC")
      .toLowerCase()
      .replace(/ß/g, "ss")
      .normalize("NFKD")
      .replace(/\p{M}+/gu, "");
    const qNorm = fold(q || "").trim();
    const tokens = qNorm.split(/\s+/u).filter(Boolean);
    const ranked = [];
    for (const [key, feature] of this.features) {
      const [fy, fl, uid] = key.split(":");
      if (Number(fy) !== year || Number(fl) !== level || uid === "u_dup") continue;
      const props = feature.properties;
      const blob = fold(`${props.name} ${props.iso3} ${uid}`);
      if (qNorm && !tokens.every((t) => blob.includes(t))) continue;
      const meta = {
        unit_id: uid,
        name: props.name,
        iso3: props.iso3,
        version: 0,
        level,
        year,
        snapshot_year: year,
        geometry_quality: props.geometry_quality,
      };
      if (!["Polygon", "MultiPolygon"].includes(feature.geometry.type)) {
        meta.geometry_type = feature.geometry.type;
      }
      ranked.push(meta);
    }
    ranked.sort((a, b) => (
      (a.iso3 < b.iso3 ? -1 : a.iso3 > b.iso3 ? 1 : 0) ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) ||
      (a.unit_id < b.unit_id ? -1 : a.unit_id > b.unit_id ? 1 : 0)
    ));
    return ranked.slice(0, limit).map((r) => structuredClone(r));
  }

  async get(year, level, unitId) {
    this.validate(year, level);
    if (this.failGet) throw new UnavailableDataError("baseline asset read failed");
    if (unitId === "u_dup") throw new AmbiguousUnitIdError();
    const feature = this.features.get(`${year}:${level}:${unitId}`);
    return feature ? structuredClone(feature) : null;
  }

  async context(year) {
    this.validate(year, 0);
    return {
      type: "FeatureCollection",
      features: [{
        type: "Feature",
        properties: {
          unit_id: "u_ctx_0", name: "Context outline", iso3: "USA", level: 0,
          snapshot_year: year, geometry_quality: "preview",
        },
        geometry: { type: "Polygon", coordinates: [ring(-100, 30, 20)] },
      }],
    };
  }
}

class FakeStatement {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...params) {
    return new FakeStatement(this.db, this.sql, params);
  }

  _runSql(fn) {
    const stmt = this.db.sqlite.prepare(this.sql);
    return this.params.length ? fn(stmt, ...this.params) : fn(stmt);
  }

  async first() {
    const row = this._runSql((stmt, ...p) => stmt.get(...p));
    return row === undefined ? null : row;
  }

  async all() {
    const results = this._runSql((stmt, ...p) => stmt.all(...p));
    return { results, success: true, meta: {} };
  }

  async run() {
    const res = this._runSql((stmt, ...p) => stmt.run(...p));
    return {
      success: true,
      meta: { changes: Number(res.changes), last_row_id: Number(res.lastInsertRowid) },
    };
  }

  _runForBatch() {
    if (/^\s*(?:SELECT|PRAGMA|WITH)\b/i.test(this.sql)) {
      const results = this._runSql((stmt, ...p) => stmt.all(...p));
      return { results, success: true, meta: {} };
    }
    const res = this._runSql((stmt, ...p) => stmt.run(...p));
    return {
      success: true,
      meta: { changes: Number(res.changes), last_row_id: Number(res.lastInsertRowid) },
    };
  }
}

export class FakeD1 {
  constructor(sqlite) {
    this.sqlite = sqlite;
    this.beforeBatch = null;
    this.batchCount = 0;
    this.queries = [];
  }

  prepare(sql) {
    this.queries.push(sql);
    return new FakeStatement(this, sql);
  }

  async batch(statements) {
    this.batchCount += 1;
    if (typeof this.beforeBatch === "function") {
      const hook = this.beforeBatch;
      this.beforeBatch = null;
      hook(this, statements);
    }
    this.sqlite.exec("BEGIN IMMEDIATE");
    const results = [];
    try {
      for (const stmt of statements) results.push(stmt._runForBatch());
      this.sqlite.exec("COMMIT");
      return results;
    } catch (err) {
      try {
        this.sqlite.exec("ROLLBACK");
      } catch {
        // ignore rollback errors
      }
      throw err;
    }
  }
}

export function createDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec(MIGRATION_SQL);
  return sqlite;
}

export function makeEnv(sqlite, overrides = {}) {
  const d1 = new FakeD1(sqlite);
  return {
    env: { COMMUNITY_DB: d1, ...overrides },
    d1,
    sqlite,
    baseline: new BaselineIsh(),
  };
}

export function makeHarness(options = {}) {
  const sqlite = options.sqlite || createDb();
  const d1 = options.d1 || new FakeD1(sqlite);
  const env = { COMMUNITY_DB: d1, ...(options.env || {}) };
  const baseline = options.baseline || new BaselineIsh();
  const getBaseline = options.getBaseline || (async () => baseline);
  const nowMs = options.nowMs || null;

  async function api(method, path, opts = {}) {
    const url = (opts.baseUrl || BASE_URL) + "/api/community" + path;
    const headers = new Headers(opts.headers || {});
    let body;
    if (opts.json !== undefined) {
      if (opts.contentType !== null) headers.set("Content-Type", opts.contentType || "application/json");
      body = JSON.stringify(opts.json);
    } else if (opts.rawBody !== undefined) {
      if (opts.contentType !== null) headers.set("Content-Type", opts.contentType || "application/json");
      body = opts.rawBody;
    }
    if (opts.cookie) headers.set("Cookie", opts.cookie);
    if (method === "POST") {
      const origin = opts.origin === undefined ? (opts.baseUrl || BASE_URL) : opts.origin;
      if (origin !== null) headers.set("Origin", origin);
    }
    if (opts.secFetchSite !== undefined) headers.set("Sec-Fetch-Site", opts.secFetchSite);
    if (opts.referer !== undefined) headers.set("Referer", opts.referer);
    const request = new Request(url, { method, headers, body });
    const response = await handleCommunityRequest(
      { request, env: opts.env || env },
      { getBaseline: opts.getBaseline || getBaseline, nowMs: opts.nowMs || nowMs }
    );
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = null; }
    return {
      status: response.status,
      headers: response.headers,
      text,
      json,
      setCookie: response.headers.get("set-cookie"),
    };
  }

  async function register(username, password = TEST_PASSWORD) {
    const res = await api("POST", "/register", { json: { username, password } });
    if (res.status !== 200) throw new Error(`register ${username} failed: ${res.status} ${res.text}`);
    return res.setCookie.split(";", 1)[0];
  }

  async function login(username, password = TEST_PASSWORD) {
    const res = await api("POST", "/login", { json: { username, password } });
    if (res.status !== 200) throw new Error(`login ${username} failed: ${res.status} ${res.text}`);
    return res.setCookie.split(";", 1)[0];
  }

  async function postChange(cookie, overrides = {}) {
    const payload = {
      year: 2025,
      level: 1,
      unit_id: null,
      expected_version: 0,
      name: "Shared Island",
      iso3: "ISL",
      source_url: "https://example.org/sources/shared-island",
      comment: "Initial shared boundary from a published source.",
      geometry: structuredClone(POLY_A),
      ...overrides,
    };
    for (const k of Object.keys(payload)) {
      if (payload[k] === undefined) delete payload[k];
    }
    return api("POST", "/changes", { json: payload, cookie, headers: overrides.__headers || {} });
  }

  return { sqlite, d1, env, baseline, getBaseline, api, register, login, postChange };
}

export const OMIT = Symbol("omit");
