// Cloudflare Pages Function catch-all for /api/community/*.
//
// Deployment note: Pages discovers the `functions/` directory from the working
// directory where `wrangler pages deploy <assets-dir>` is run. The functions
// directory must be at that working-directory root; the D1 binding name is
// COMMUNITY_DB (env.COMMUNITY_DB).

import { getBaseline } from "../../../cloudflare/community/baseline.mjs";
import { handleCommunityRequest } from "../../../cloudflare/community/handler.js";

export async function onRequest(context) {
  return handleCommunityRequest(context, { getBaseline });
}
