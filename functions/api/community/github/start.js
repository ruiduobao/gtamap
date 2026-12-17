import { handleGithubStart } from "../../../../cloudflare/community/github.js";

export async function onRequest(context) {
  return handleGithubStart(context);
}
