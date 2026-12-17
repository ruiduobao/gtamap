// Cloudflare Pages Function entry for /api/community/feedback and
// /api/community/feedback/*. Kept in a dedicated path so existing community
// routes in ../[[path]].js remain untouched. Both the exact root and trailing
// slash are handled by the feedback router (never the old community handler).

import { handleFeedbackRequest } from "../../../../cloudflare/community/feedback.js";

export async function onRequest(context) {
  return handleFeedbackRequest(context);
}
