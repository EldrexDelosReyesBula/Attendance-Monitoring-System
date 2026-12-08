import { NextRequest, NextResponse } from "next/server";

import { errorResponse } from "@/lib/server/http";
import { createOAuthState, createPkcePair, oauthConfig } from "@/lib/server/oauth";

export function GET(request: NextRequest) {
  try {
    const config = oauthConfig();
    const state = createOAuthState();
    const { verifier, challenge } = createPkcePair();
    const url = new URL(config.authorizeUrl);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", config.clientId);
    url.searchParams.set("redirect_uri", config.redirectUri);
    url.searchParams.set("scope", "openid profile email");
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("prompt", request.nextUrl.searchParams.get("prompt") ?? "select_account");

    const response = NextResponse.redirect(url);
    const cookieOptions = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, maxAge: 600, path: "/" };
    response.cookies.set("onepass_oauth_state", state, cookieOptions);
    response.cookies.set("onepass_pkce_verifier", verifier, cookieOptions);
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
