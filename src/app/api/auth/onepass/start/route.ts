import { connection, NextRequest, NextResponse } from "next/server";

import { errorResponse } from "@/lib/server/http";
import {
  createOAuthState,
  createPkcePair,
  oauthConfig,
  OAUTH_STATE_COOKIE,
  PKCE_VERIFIER_COOKIE,
  sanitizePromptParam,
  sessionCookieOptions,
} from "@/lib/server/oauth";
import { grantedSignInScopes } from "@/lib/server/onepass-integration";

export async function GET(request: NextRequest) {
  await connection();
  try {
    const config = oauthConfig();
    const state = createOAuthState();
    const { verifier, challenge } = createPkcePair();
    const url = new URL(config.authorizeUrl);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", config.clientId);
    url.searchParams.set("redirect_uri", config.redirectUri);
    // Intersected with the scopes OnePass has approved for this client:
    // sending an unapproved scope makes /oauth/authorize fail with 403.
    url.searchParams.set("scope", await grantedSignInScopes());
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
    const prompt = sanitizePromptParam(request.nextUrl.searchParams.get("prompt"));
    if (prompt) url.searchParams.set("prompt", prompt);

    const response = NextResponse.redirect(url);
    // 1h (not 10m): the OnePass account picker can sit on a loading
    // spinner for several minutes on a cold Render instance; the state
    // and PKCE cookies must still be alive when the user finally picks
    // an account and OnePass redirects back.
    response.cookies.set(OAUTH_STATE_COOKIE, state, sessionCookieOptions(3600));
    response.cookies.set(PKCE_VERIFIER_COOKIE, verifier, sessionCookieOptions(3600));
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
