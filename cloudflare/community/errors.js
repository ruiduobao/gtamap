// Error types and translation of baseline adapter errors to the public API
// error shape: {"error": "<code>", "message": "<text>", ...extra}.

import { sanitizePublic } from "./util.js";

export class ApiError extends Error {
  constructor(status, code, message, extra = null, headers = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.extra = extra && typeof extra === "object" ? extra : null;
    this.headers = headers && typeof headers === "object" ? headers : null;
  }

  payload() {
    return { error: this.code, message: this.message, ...(this.extra || {}) };
  }
}

export function storageUnavailable() {
  return new ApiError(
    503,
    "storage_unavailable",
    "Community storage is temporarily unavailable. Please try again shortly."
  );
}

/**
 * Baseline adapter errors may arrive as ApiError-like objects ({status, code,
 * message, extra}) or as Python-style error class names. Map both to the
 * existing public error contract. Never leak filesystem paths.
 */
export function mapBaselineError(err) {
  if (err instanceof ApiError) return err;
  const rawMessage = typeof err?.message === "string" ? sanitizePublic(err.message) : "";
  const message = rawMessage.trim().slice(0, 500);
  let code = typeof err?.code === "string" ? err.code : (typeof err?.error === "string" ? err.error : "");
  const rawStatus = err?.status ?? err?.statusCode;
  const status = Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus <= 599 ? rawStatus : null;

  if (status && code) {
    const extra = err?.extra && typeof err.extra === "object" && !Array.isArray(err.extra) ? err.extra : null;
    return new ApiError(status, code, message || "Baseline request failed.", extra);
  }

  const name = String(err?.name || "");
  if (name.includes("AmbiguousUnitId") || code === "ambiguous_unit_id") {
    return new ApiError(
      409,
      "ambiguous_unit_id",
      "This unit_id is ambiguous in the published baseline and cannot be read or edited as a single unit."
    );
  }
  if (name.includes("InvalidQuery") || code === "invalid_query") {
    return new ApiError(400, "invalid_query", message || "Invalid baseline query.");
  }
  if (name.includes("UnavailableData") || code === "baseline_unavailable") {
    return new ApiError(503, "baseline_unavailable", message || "Published v1.1 web layers are unavailable.");
  }
  if (
    name.includes("Baseline") || name.includes("DataRoot") || name.includes("Outdated") ||
    code === "baseline_error"
  ) {
    return new ApiError(503, "baseline_error", message || "Published v1.1 web layers are unavailable.");
  }
  return new ApiError(503, "baseline_error", message || "Published v1.1 web layers are unavailable.");
}
