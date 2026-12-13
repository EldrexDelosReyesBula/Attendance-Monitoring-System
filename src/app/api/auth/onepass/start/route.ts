import { connection, NextRequest, NextResponse } from "next/server";

import { errorResponse } from "@/lib/server/http";
import {
  createOAuthState,
  createPkcePair,
  oauthConfig,
  OAUTH_RETURN_TO_COOKIE,
  OAUTH_SILENT_COOKIE,
  OAUTH_STATE_COOKIE,
  PKCE_VERIFIER_COOKIE,
  requestOrigin,
  resolveRedirectUri,
  sanitizePromptParam,
  sanitizeReturnTo,
  sessionCookieOptions,
  SILENT_BLOCK_COOKIE,
} from "@/lib/server/oauth";
import {
  getServiceAccessToken,
  grantedSignInScopes,
  resolveAppContext,
} from "@/lib/server/onepass-integration";

export async function GET(request: NextRequest) {
  await connection();
  try {
    const config = oauthConfig();
    const redirectUri = resolveRedirectUri(requestOrigin(request.headers, request.nextUrl.origin));

    // Silent-SSO guard: after an explicit sign-out, a `prompt=none`
    // attempt must never bounce the user straight back in. Land cleanly
    // on the requested return target without contacting OnePass.
    const requestedPrompt = sanitizePromptParam(
      request.nextUrl.searchParams.get("prompt"),
    );
    if (
      requestedPrompt === "none" &&
      request.cookies.get(SILENT_BLOCK_COOKIE)?.value
    ) {
      const target =
        sanitizeReturnTo(request.nextUrl.searchParams.get("returnTo")) ?? "/";
      return NextResponse.redirect(new URL(target, request.url));
    }

    // Fail fast with an actionable message when this environment's
    // callback is not registered in the OnePass Developer Console
    // (the classic local-dev http://localhost:3000/auth/callback case),
    // instead of bouncing the user to OnePass's error page.
    const context = await resolveAppContext().catch(() => null);
    if (!context) {
      // App registry unreachable. If even the token endpoint is failing,
      // /oauth/authorize will 500 on OnePass's side — fail friendly here
      // instead of sending the user to OnePass's error page.
      let tokenOk = true;
      try {
        await getServiceAccessToken();
      } catch {
        tokenOk = false;
      }
      if (!tokenOk) {
        const home = new URL("/", request.url);
        home.searchParams.set("auth_error", "onepass_unavailable");
        return NextResponse.redirect(home);
      }
    }
    if (
      context &&
      context.redirectUris.length > 0 &&
      !context.redirectUris.includes(redirectUri)
    ) {
      const home = new URL("/", request.url);
      home.searchParams.set("auth_error", "redirect_uri_mismatch");
      home.searchParams.set("expected_redirect_uri", redirectUri);
      home.searchParams.set(
        "registered_redirect_uris",
        context.redirectUris.join(" "),
      );
      return NextResponse.redirect(home);
    }

    const state = createOAuthState();
    const { verifier, challenge } = createPkcePair();
    const url = new URL(config.authorizeUrl);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", config.clientId);
    url.searchParams.set("redirect_uri", redirectUri);
    // Intersected with the scopes OnePass has approved for this client:
    // sending an unapproved scope makes /oauth/authorize fail with 403.
    url.searchParams.set("scope", await grantedSignInScopes());
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
    const prompt = requestedPrompt;
    if (prompt) url.searchParams.set("prompt", prompt);

    const response = NextResponse.redirect(url);
    if (prompt === "none") {
      // Marks this attempt silent so the callback can map
      // login_required/consent_required to a clean landing (see callback).
      response.cookies.set(OAUTH_SILENT_COOKIE, "1", sessionCookieOptions(600));
    }
    // 1h (not 10m): the OnePass account picker can sit on a loading
    // spinner for several minutes on a cold Render instance; the state
    // and PKCE cookies must still be alive when the user finally picks
    // an account and OnePass redirects back.
    response.cookies.set(OAUTH_STATE_COOKIE, state, sessionCookieOptions(3600));
    response.cookies.set(PKCE_VERIFIER_COOKIE, verifier, sessionCookieOptions(3600));
    const returnTo = sanitizeReturnTo(request.nextUrl.searchParams.get("returnTo"));
    if (returnTo) {
      response.cookies.set(OAUTH_RETURN_TO_COOKIE, returnTo, sessionCookieOptions(3600));
    }
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
