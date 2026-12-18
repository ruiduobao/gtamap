import { handleGithubCallback } from "../../../../cloudflare/community/github.js";

export async function onRequest(context) {
  return handleGithubCallback(context);
}
