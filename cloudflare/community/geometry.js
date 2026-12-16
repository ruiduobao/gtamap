// Strict GeoJSON Polygon / MultiPolygon validation executed in workerd with no
// third-party geometry dependency. Covers coordinate structure, ranges,
// closure, ring/coordinate/polygon limits, packed UTF-8 byte limit (below the
// D1 2 MiB row limit), ring closure, positive area, self-intersection,
// hole containment and MultiPolygon interior disjointness.

import {
  MAX_POLYGONS, MAX_RINGS, MAX_COORDINATES, MAX_GEOMETRY_BYTES,
} from "./constants.js";
import { ApiError } from "./errors.js";
import { utf8Encode, sha256Hex } from "./util.js";

const EPS = 1e-12;

function geoError(message) {
  return new ApiError(400, "invalid_geometry", message);
}

function tooLarge(message) {
  return new ApiError(400, "geometry_too_large", message);
}

function samePosition(a, b) {
  return a[0] === b[0] && a[1] === b[1];
}

function validatePosition(pos) {
  if (!Array.isArray(pos) || pos.length !== 2) {
    throw geoError("each coordinate position must be [longitude, latitude]");
  }
  const lon = pos[0];
  const lat = pos[1];
  if (typeof lon !== "number" || typeof lat !== "number") {
    throw geoError("coordinate values must be numbers");
  }
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
    throw geoError("coordinate values must be finite");
  }
  if (lon < -180 || lon > 180) {
    throw geoError("longitude must be within [-180, 180]");
  }
  if (lat < -90 || lat > 90) {
    throw geoError("latitude must be within [-90, 90]");
  }
}

function validateRing(ring, state) {
  if (!Array.isArray(ring)) {
    throw geoError("linear ring must be a list of positions");
  }
  state.rings += 1;
  if (state.rings > MAX_RINGS) {
    throw tooLarge(`geometry exceeds ${MAX_RINGS} rings`);
  }
  if (ring.length < 4) {
    throw geoError("linear ring must contain at least 4 positions");
  }
  for (const pos of ring) {
    state.points += 1;
    if (state.points > MAX_COORDINATES) {
      throw tooLarge(`geometry exceeds ${MAX_COORDINATES} coordinate positions`);
    }
    validatePosition(pos);
  }
  if (!samePosition(ring[0], ring[ring.length - 1])) {
    throw geoError("linear ring must be closed (first position equals last)");
  }
}

function validatePolygonCoords(poly, state) {
  if (!Array.isArray(poly) || poly.length < 1) {
    throw geoError("polygon must contain at least one linear ring");
  }
  for (const ring of poly) validateRing(ring, state);
}

// Remove consecutive duplicate positions and the duplicated closing position.
function cleanRing(ring) {
  const open = ring.slice(0, -1);
  const cleaned = [];
  for (const p of open) {
    if (!cleaned.length || !samePosition(cleaned[cleaned.length - 1], p)) cleaned.push(p);
  }
  if (cleaned.length && samePosition(cleaned[0], cleaned[cleaned.length - 1])) cleaned.pop();
  return cleaned;
}

function ringAreaAbs(clean) {
  let sum = 0;
  const n = clean.length;
  for (let i = 0; i < n; i += 1) {
    const a = clean[i];
    const b = clean[(i + 1) % n];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) / 2;
}

function pointOnSegment(px, py, ax, ay, bx, by) {
  if (px < Math.min(ax, bx) - EPS || px > Math.max(ax, bx) + EPS) return false;
  if (py < Math.min(ay, by) - EPS || py > Math.max(ay, by) + EPS) return false;
  const cross = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
  return Math.abs(cross) <= EPS;
}

// Returns 1 inside, 0 outside, -1 on boundary. `clean` excludes the closing
// duplicate position.
function pointInRing(px, py, clean) {
  const n = clean.length;
  let inside = false;
  for (let i = 0; i < n; i += 1) {
    const a = clean[i];
    const b = clean[(i + 1) % n];
    if (pointOnSegment(px, py, a[0], a[1], b[0], b[1])) return -1;
    const ay = a[1];
    const by = b[1];
    if ((ay > py) !== (by > py)) {
      const xInt = ((b[0] - a[0]) * (py - ay)) / (by - ay) + a[0];
      if (px < xInt) inside = !inside;
    }
  }
  return inside ? 1 : 0;
}

function segmentsOfCleanRing(clean, ringIndex) {
  const segs = [];
  const n = clean.length;
  for (let i = 0; i < n; i += 1) {
    const a = clean[i];
    const b = clean[(i + 1) % n];
    segs.push({
      ax: a[0], ay: a[1], bx: b[0], by: b[1],
      minX: Math.min(a[0], b[0]), maxX: Math.max(a[0], b[0]),
      minY: Math.min(a[1], b[1]), maxY: Math.max(a[1], b[1]),
      ringIndex,
      index: i,
      ringSize: n,
    });
  }
  return segs;
}

function orient(ax, ay, bx, by, cx, cy) {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function signEps(v) {
  if (v > EPS) return 1;
  if (v < -EPS) return -1;
  return 0;
}

// Returns 0 none, 1 single-point intersection, 2 proper crossing or collinear
// overlap (anything that makes rings or polygon interiors invalid).
function segmentIntersectionType(s1, s2) {
  if (s1.maxX < s2.minX - EPS || s2.maxX < s1.minX - EPS ||
      s1.maxY < s2.minY - EPS || s2.maxY < s1.minY - EPS) {
    return 0;
  }
  const d1 = orient(s2.ax, s2.ay, s2.bx, s2.by, s1.ax, s1.ay);
  const d2 = orient(s2.ax, s2.ay, s2.bx, s2.by, s1.bx, s1.by);
  const d3 = orient(s1.ax, s1.ay, s1.bx, s1.by, s2.ax, s2.ay);
  const d4 = orient(s1.ax, s1.ay, s1.bx, s1.by, s2.bx, s2.by);
  const sgn1 = signEps(d1);
  const sgn2 = signEps(d2);
  const sgn3 = signEps(d3);
  const sgn4 = signEps(d4);

  if (sgn1 * sgn2 < 0 && sgn3 * sgn4 < 0) return 2;

  if (sgn1 === 0 && sgn2 === 0 && sgn3 === 0 && sgn4 === 0) {
    const useX = Math.abs(s2.bx - s2.ax) >= Math.abs(s2.by - s2.ay);
    const lo = Math.max(useX ? s1.minX : s1.minY, useX ? s2.minX : s2.minY);
    const hi = Math.min(useX ? s1.maxX : s1.maxY, useX ? s2.maxX : s2.maxY);
    if (hi - lo > EPS) return 2;
    if (Math.abs(hi - lo) <= EPS) return 1;
    return 0;
  }

  const touches =
    (sgn1 === 0 && pointOnSegment(s1.ax, s1.ay, s2.ax, s2.ay, s2.bx, s2.by)) ||
    (sgn2 === 0 && pointOnSegment(s1.bx, s1.by, s2.ax, s2.ay, s2.bx, s2.by)) ||
    (sgn3 === 0 && pointOnSegment(s2.ax, s2.ay, s1.ax, s1.ay, s1.bx, s1.by)) ||
    (sgn4 === 0 && pointOnSegment(s2.bx, s2.by, s1.ax, s1.ay, s1.bx, s1.by));
  return touches ? 1 : 0;
}

function adjacentInSameRing(s, t) {
  if (s.ringIndex !== t.ringIndex) return false;
  const n = s.ringSize;
  if (n <= 1) return false;
  const diff = Math.abs(s.index - t.index);
  return diff === 1 || diff === n - 1;
}

// Detect invalid intersections between segment sets.
//   allowPoint=true permits single-point touches but not crossings/overlaps.
function checkSegmentSets(segsA, segsB, allowPoint) {
  const selfSet = segsA === segsB;
  const all = selfSet ? segsA.slice() : segsA.concat(segsB);
  all.sort((p, q) => (p.minX - q.minX) || (p.minY - q.minY));
  for (let i = 0; i < all.length; i += 1) {
    const s = all[i];
    for (let j = i - 1; j >= 0; j -= 1) {
      const t = all[j];
      if (t.maxX < s.minX - EPS) continue;
      if (!selfSet && s.ringIndex === t.ringIndex) {
        // Same-ring pairs were already validated in the per-ring self sweep.
        continue;
      }
      if (selfSet) {
        if (adjacentInSameRing(s, t)) {
          // Adjacent edges can only share their common endpoint; collinear
          // backtracking/overlap is invalid.
          if (segmentIntersectionType(s, t) === 2) return false;
          continue;
        }
        if (segmentIntersectionType(s, t) !== 0) return false;
        continue;
      }
      const type = segmentIntersectionType(s, t);
      if (type === 0) continue;
      if (type === 2) return false;
      if (!allowPoint) return false;
    }
  }
  return true;
}

function validateSinglePolygon(rings, startRingIndex) {
  const cleaned = rings.map(cleanRing);
  const shell = cleaned[0];
  const holes = cleaned.slice(1);
  if (shell.length < 3 || ringAreaAbs(shell) <= EPS) return false;

  const segsByRing = [];
  for (let idx = 0; idx < cleaned.length; idx += 1) {
    const ring = cleaned[idx];
    if (ring.length < 3 || ringAreaAbs(ring) <= EPS) return false;
    const segs = segmentsOfCleanRing(ring, startRingIndex + idx);
    if (segs.length < 3) return false;
    if (!checkSegmentSets(segs, segs, false)) return false;
    segsByRing.push(segs);
  }

  const shellSegs = segsByRing[0];
  let holeAreaSum = 0;
  for (let h = 0; h < holes.length; h += 1) {
    const hole = holes[h];
    const holeSegs = segsByRing[h + 1];
    holeAreaSum += ringAreaAbs(hole);
    // Holes may not touch or cross the shell boundary.
    if (!checkSegmentSets(shellSegs, holeSegs, false)) return false;
    // A hole vertex must be strictly inside the shell.
    if (pointInRing(hole[0][0], hole[0][1], shell) !== 1) return false;
    // Holes may not touch, cross, or nest inside each other.
    for (let h2 = 0; h2 < h; h2 += 1) {
      if (!checkSegmentSets(segsByRing[h2 + 1], holeSegs, false)) return false;
      if (pointInRing(hole[0][0], hole[0][1], holes[h2]) !== 0) return false;
      if (pointInRing(holes[h2][0][0], holes[h2][0][1], hole) !== 0) return false;
    }
  }
  if (ringAreaAbs(shell) - holeAreaSum <= EPS) return false;
  return true;
}

function pointInPolygonInterior(px, py, poly) {
  if (pointInRing(px, py, poly.shell) !== 1) return false;
  for (const hole of poly.holes) {
    if (pointInRing(px, py, hole) !== 0) return false;
  }
  return true;
}

function validateGeometricStructure(geo) {
  const polygons = geo.type === "Polygon" ? [geo.coordinates] : geo.coordinates;
  const infos = [];
  let ringBase = 0;
  for (const rings of polygons) {
    if (!validateSinglePolygon(rings, ringBase)) return false;
    const cleaned = rings.map(cleanRing);
    const allSegs = [];
    for (let idx = 0; idx < cleaned.length; idx += 1) {
      const segs = segmentsOfCleanRing(cleaned[idx], ringBase + idx);
      for (const seg of segs) allSegs.push(seg);
    }
    infos.push({
      shell: cleaned[0],
      holes: cleaned.slice(1),
      allSegs,
    });
    ringBase += cleaned.length;
  }

  for (let i = 0; i < infos.length; i += 1) {
    for (let j = i + 1; j < infos.length; j += 1) {
      const A = infos[i];
      const B = infos[j];
      // Boundaries may touch at single points, but not cross or overlap.
      if (!checkSegmentSets(A.allSegs, B.allSegs, true)) return false;
      // Interiors must not overlap. If boundaries do not cross, overlap implies
      // containment, detected by a shell vertex of one lying in the other's
      // interior (inside shell and outside holes).
      for (const p of A.shell) {
        if (pointInPolygonInterior(p[0], p[1], B)) return false;
      }
      for (const p of B.shell) {
        if (pointInPolygonInterior(p[0], p[1], A)) return false;
      }
    }
  }
  return true;
}

/**
 * Validate a GeoJSON Polygon or MultiPolygon.
 * Returns {normalized, packed, sha256} or throws ApiError(400, ...).
 */
export async function validateGeometry(geo) {
  if (!geo || typeof geo !== "object" || Array.isArray(geo)) {
    throw geoError("geometry must be a GeoJSON Polygon or MultiPolygon object");
  }
  const gtype = geo.type;
  if (gtype !== "Polygon" && gtype !== "MultiPolygon") {
    throw geoError("geometry.type must be 'Polygon' or 'MultiPolygon'");
  }
  const coords = geo.coordinates;
  const state = { rings: 0, points: 0 };
  if (gtype === "Polygon") {
    validatePolygonCoords(coords, state);
  } else {
    if (!Array.isArray(coords) || coords.length < 1) {
      throw geoError("MultiPolygon must contain at least one polygon");
    }
    if (coords.length > MAX_POLYGONS) {
      throw tooLarge(`geometry exceeds ${MAX_POLYGONS} polygons`);
    }
    for (const poly of coords) validatePolygonCoords(poly, state);
  }

  const normalized = { type: gtype, coordinates: coords };
  let packed;
  try {
    packed = JSON.stringify(normalized);
  } catch {
    throw geoError("geometry cannot be serialized as JSON");
  }
  const packedBytes = utf8Encode(packed);
  if (packedBytes.length > MAX_GEOMETRY_BYTES) {
    throw tooLarge(`geometry exceeds ${MAX_GEOMETRY_BYTES} bytes`);
  }

  const canonical = JSON.parse(packed);
  let valid = false;
  try {
    valid = validateGeometricStructure(canonical);
  } catch {
    valid = false;
  }
  if (!valid) {
    throw geoError("geometry is invalid: self-intersecting, zero-area, or overlapping rings/parts");
  }
  const sha256 = await sha256Hex(packed);
  return { normalized: canonical, packed, sha256 };
}

export function geometryTypeOfJson(geometryJson) {
  if (!geometryJson) return null;
  try {
    const obj = JSON.parse(geometryJson);
    return obj && typeof obj === "object" ? obj.type ?? null : null;
  } catch {
    return null;
  }
}

export const __test__ = {
  cleanRing,
  ringAreaAbs,
  pointInRing,
  segmentIntersectionType,
  validateGeometricStructure,
};
