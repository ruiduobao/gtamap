// Pages Function entry: routes /api/community/* while preserving the existing
// UI contract (routes, methods, message shapes, cookies and error codes).

import {
  API_PREFIX, GET_ROUTES, POST_ROUTES,
  DEFAULT_LIMIT, MAX_LIMIT, DEFAULT_RECENT_LIMIT, MAX_RECENT_LIMIT,
  IDEMPOTENCY_KEY_RE,
} from "./constants.js";
import { ApiError } from "./errors.js";
import {
  QueryParams, readJsonBody, validateHostHeader, validateWriteOrigin,
  jsonResponse, apiErrorResponse, preflightResponse, PUBLIC_CORS_HEADERS,
} from "./http.js";
import { validateQ, validateUnitId } from "./validate.js";
import { CommunityService } from "./service.js";

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

// Only these anonymous read routes are exposed cross-origin. /me and all write
// routes stay protected and never receive CORS headers.
const PUBLIC_READ_ROUTES = Object.freeze([
  "/status", "/health", "/context", "/units", "/unit", "/history", "/recent",
]);

function routeNotFound() {
  return new ApiError(404, "not_found", "API endpoint not found.");
}

function methodNotAllowed(allow) {
  return new ApiError(405, "method_not_allowed", "Method not allowed for this endpoint.", null, { Allow: allow });
}

/**
 * @param {{request: Request, env: object}} context Pages Functions context
 * @param {Function|{getBaseline?: Function, nowMs?: number|Function}} options
 *   getBaseline(env, request) is the baseline adapter factory owned by the
 *   baseline module. Passed explicitly so unit tests can inject a fixture.
 */
export async function handleCommunityRequest(context, options = {}) {
  const request = context.request;
  const env = context.env || {};
  const method = String(request.method || "GET").toUpperCase();
  const getBaseline = typeof options === "function" ? options : (options && options.getBaseline) || null;
  const nowMs = options && typeof options === "object" ? options.nowMs : null;

  let corsEligible = false;
  try {
    const url = new URL(request.url);
    let route;
    if (url.pathname === API_PREFIX) route = "";
    else if (url.pathname.startsWith(API_PREFIX + "/")) route = url.pathname.slice(API_PREFIX.length);
    else throw routeNotFound();
    if (route.length > 1 && route.endsWith("/")) route = route.slice(0, -1);
    corsEligible = method === "GET" && PUBLIC_READ_ROUTES.includes(route);

    if (method === "OPTIONS") {
      const origin = request.headers.get("origin");
      const requestedMethod = (request.headers.get("access-control-request-method") || "").trim().toUpperCase();
      if (PUBLIC_READ_ROUTES.includes(route)) {
        if (origin && requestedMethod === "GET") {
          validateHostHeader(request, url);
          return preflightResponse();
        }
        throw new ApiError(405, "method_not_allowed", "Method not allowed.", null, { Allow: "GET, OPTIONS" });
      }
      if (route === "/me") {
        throw new ApiError(405, "method_not_allowed", "Method not allowed.", null, { Allow: "GET" });
      }
      if (POST_ROUTES.includes(route)) {
        throw new ApiError(405, "method_not_allowed", "Method not allowed.", null, { Allow: "POST" });
      }
      throw new ApiError(405, "method_not_allowed", "Method not allowed.", null, { Allow: "GET, POST" });
    }

    if (method === "GET" || method === "HEAD") {
      if (POST_ROUTES.includes(route)) throw methodNotAllowed("POST");
      if (method === "HEAD") {
        throw new ApiError(405, "method_not_allowed", "HEAD is not supported for API endpoints.", null, { Allow: "GET" });
      }
      if (!GET_ROUTES.includes(route)) throw routeNotFound();
    } else if (method === "POST") {
      if (GET_ROUTES.includes(route)) throw methodNotAllowed("GET");
      if (!POST_ROUTES.includes(route)) throw routeNotFound();
    } else {
      throw new ApiError(405, "method_not_allowed", "Method not allowed.", null, { Allow: "GET, POST" });
    }

    validateHostHeader(request, url);
    if (method === "POST") validateWriteOrigin(request, url);

    const svc = new CommunityService({ env, request, getBaseline, nowMs });
    const query = new QueryParams(url.searchParams);
    const publicOptions = corsEligible ? { headers: PUBLIC_CORS_HEADERS } : undefined;

    if (method === "GET") {
      if (route === "/status") {
        return jsonResponse(await svc.statusPayload(), 200, publicOptions);
      }
      if (route === "/health") {
        const health = await svc.healthPayload();
        return jsonResponse(health.payload, health.status, publicOptions);
      }
      if (route === "/me") {
        return jsonResponse(await svc.mePayload(svc.tokenFromRequest()));
      }
      if (route === "/context") {
        const year = query.int("year", { code: "invalid_year" });
        return jsonResponse(await svc.contextPayload(year), 200, publicOptions);
      }
      if (route === "/units") {
        const year = query.int("year", { code: "invalid_year" });
        const level = query.int("level", { code: "invalid_level" });
        const q = validateQ(query.str("q", { required: false, defaultValue: "" }));
        const limit = query.int("limit", {
          required: false, defaultValue: DEFAULT_LIMIT, min: 1, max: MAX_LIMIT, code: "invalid_limit",
        });
        return jsonResponse(await svc.listUnitsPayload(year, level, q, limit), 200, publicOptions);
      }
      if (route === "/unit") {
        const year = query.int("year", { code: "invalid_year" });
        const level = query.int("level", { code: "invalid_level" });
        const unitId = validateUnitId(query.str("id"));
        const version = query.int("version", {
          required: false, defaultValue: null, min: 0, code: "invalid_version",
        });
        return jsonResponse(await svc.getUnitPayload(year, level, unitId, version), 200, publicOptions);
      }
      if (route === "/history") {
        const year = query.int("year", { code: "invalid_year" });
        const level = query.int("level", { code: "invalid_level" });
        const unitId = validateUnitId(query.str("id"));
        return jsonResponse(await svc.historyPayload(year, level, unitId), 200, publicOptions);
      }
      if (route === "/recent") {
        const year = query.int("year", { required: false, defaultValue: null, code: "invalid_year" });
        const level = query.int("level", { required: false, defaultValue: null, code: "invalid_level" });
        const limit = query.int("limit", {
          required: false, defaultValue: DEFAULT_RECENT_LIMIT, min: 1, max: MAX_RECENT_LIMIT, code: "invalid_limit",
        });
        return jsonResponse(await svc.recentPayload(year, level, limit), 200, publicOptions);
      }
      throw routeNotFound();
    }

    // POST routes
    if (route === "/logout") {
      const token = svc.tokenFromRequest();
      const body = await readJsonBody(request, { allowEmpty: true });
      const unknown = Object.keys(body).sort();
      if (unknown.length) {
        throw new ApiError(400, "unknown_field", `Unknown field(s): ${unknown.join(", ")}`);
      }
      const result = await svc.logoutPayload(token);
      return jsonResponse(result.body, 200, { setCookie: result.setCookie });
    }
    if (route === "/register" || route === "/login") {
      const body = await readJsonBody(request);
      const allowed = route === "/register"
        ? new Set(["username", "email", "password"])
        : new Set(["username", "email", "identifier", "password"]);
      const unknown = Object.keys(body).filter((k) => !allowed.has(k)).sort();
      if (unknown.length) {
        throw new ApiError(400, "unknown_field", `Unknown field(s): ${unknown.join(", ")}`);
      }
      const hasIdentity = route === "/register"
        ? (hasOwn(body, "username") || hasOwn(body, "email"))
        : (hasOwn(body, "username") || hasOwn(body, "email") || hasOwn(body, "identifier"));
      if (!hasIdentity) {
        throw new ApiError(
          400,
          "missing_field",
          route === "/register"
            ? "Missing required field(s): username or email"
            : "Missing required field(s): username, email or identifier"
        );
      }
      if (!hasOwn(body, "password")) {
        throw new ApiError(400, "missing_field", "Missing required field(s): password");
      }
      const result = route === "/register"
        ? await svc.registerPayload(body)
        : await svc.loginPayload(body);
      return jsonResponse(result.body, 200, { setCookie: result.setCookie });
    }
    if (route === "/changes") {
      const body = await readJsonBody(request);
      // Attribution is strictly the session cookie; never request fields/headers.
      const sess = await svc.requireSession(svc.tokenFromRequest());
      const idemHeader = request.headers.get("idempotency-key");
      let idemKey = null;
      if (idemHeader !== null) {
        if (!IDEMPOTENCY_KEY_RE.test(idemHeader)) {
          throw new ApiError(
            400,
            "invalid_idempotency_key",
            "Idempotency-Key must be 1-128 ASCII characters: letters, digits, '_', '.', ':' or '-'."
          );
        }
        idemKey = idemHeader;
      }
      const result = await svc.createOrUpdate(body, sess, idemKey);
      return jsonResponse(result);
    }
    throw routeNotFound();
  } catch (err) {
    if (err instanceof ApiError) return apiErrorResponse(err, method, { cors: corsEligible });
    // Never expose internal/storage details in the response.
    try {
      const name = err && err.name ? String(err.name).slice(0, 80) : "Error";
      console.error("[gtamap-community] internal error", name);
    } catch {
      // ignore logging failures
    }
    return apiErrorResponse(
      new ApiError(500, "internal_error", "An unexpected server error occurred."),
      method,
      { cors: corsEligible }
    );
  }
}
