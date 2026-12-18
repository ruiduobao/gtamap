import { handleLegacyGithubCallback } from "../../../../cloudflare/community/github.js";

export async function onRequest(context) {
  return handleLegacyGithubCallback(context);
}
