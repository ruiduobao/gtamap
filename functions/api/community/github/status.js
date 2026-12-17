import { handleGithubStatus } from "../../../../cloudflare/community/github.js";

export async function onRequest(context) {
  return handleGithubStatus(context);
}
