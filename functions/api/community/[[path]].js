// Cloudflare Pages Function catch-all for /api/community/*.
//
// Deployment note: Pages discovers the `functions/` directory from the working
// directory where `wrangler pages deploy <assets-dir>` is run. The functions
// directory must be at that working-directory root; the D1 binding name is
// COMMUNITY_DB (env.COMMUNITY_DB).

import { getBaseline } from "../../../cloudflare/community/baseline.mjs";
import { handleCommunityRequest } from "../../../cloudflare/community/handler.js";
import { handleFeedbackRequest } from "../../../cloudflare/community/feedback.js";

export async function onRequest(context) {
  // Feedback/clue routes live under /api/community/feedback* and must never
  // fall through to the legacy community handler. Both the exact root and
  // trailing-slash/subpaths are delegated to the dedicated router.
  const pathname = new URL(context.request.url).pathname;
  if (pathname === "/api/community/feedback" || pathname.startsWith("/api/community/feedback/")) {
    return handleFeedbackRequest(context);
  }
  return handleCommunityRequest(context, { getBaseline });
}
