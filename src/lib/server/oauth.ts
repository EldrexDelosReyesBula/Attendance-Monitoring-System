import "server-only";

import { createHash, randomBytes } from "node:crypto";

export function oauthConfig() {
  const clientId = process.env.ONEPASS_OIDC_CLIENT_ID;
  const redirectUri = process.env.ONEPASS_REDIRECT_URI;
  const authorizeUrl = process.env.ONEPASS_OIDC_AUTHORIZE_URL;
  const tokenUrl = process.env.ONEPASS_OIDC_TOKEN_URL;
  if (!clientId || !redirectUri || !authorizeUrl || !tokenUrl) throw new Error("OnePass OAuth is not configured");
  return { clientId, redirectUri, authorizeUrl, tokenUrl };
}

export function createPkcePair() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function createOAuthState() {
  return randomBytes(24).toString("base64url");
}
