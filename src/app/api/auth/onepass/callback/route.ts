import { NextRequest, NextResponse } from "next/server";

import { errorResponse } from "@/lib/server/http";
import { oauthConfig } from "@/lib/server/oauth";

export async function GET(request: NextRequest) {
  try {
    const code = request.nextUrl.searchParams.get("code");
    const state = request.nextUrl.searchParams.get("state");
    const expectedState = request.cookies.get("onepass_oauth_state")?.value;
    const verifier = request.cookies.get("onepass_pkce_verifier")?.value;
    if (!code || !state || !expectedState || state !== expectedState || !verifier) {
      return NextResponse.json({ error: "invalid_oauth_state", message: "The OnePass sign-in response could not be verified" }, { status: 400 });
    }

    const config = oauthConfig();
    const tokenResponse = await fetch(config.tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: config.redirectUri,
        client_id: config.clientId,
        ...(process.env.ONEPASS_OIDC_CLIENT_SECRET ? { client_secret: process.env.ONEPASS_OIDC_CLIENT_SECRET } : {}),
        code_verifier: verifier,
      }),
      cache: "no-store",
    });
    if (!tokenResponse.ok) return NextResponse.json({ error: "oauth_token_exchange_failed", message: "OnePass did not issue an access token" }, { status: 502 });
    const tokens = (await tokenResponse.json()) as { access_token?: string; expires_in?: number };
    if (!tokens.access_token) return NextResponse.json({ error: "oauth_token_exchange_failed", message: "OnePass returned no access token" }, { status: 502 });

    const response = NextResponse.redirect(new URL("/", request.url));
    response.cookies.delete("onepass_oauth_state");
    response.cookies.delete("onepass_pkce_verifier");
    response.cookies.set("onepass_access_token", tokens.access_token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: Math.max(60, Math.min(tokens.expires_in ?? 3600, 3600)),
      path: "/",
    });
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
