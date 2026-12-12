import { connection, NextRequest, NextResponse } from "next/server";

import { fetchSignal, HttpError } from "@/lib/server/http";
import {
  ACCESS_TOKEN_COOKIE,
  OAUTH_STATE_COOKIE,
  oauthConfig,
  PKCE_VERIFIER_COOKIE,
  requestOrigin,
  resolveRedirectUri,
  REFRESH_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE_MAX_AGE,
  sessionCookieOptions,
} from "@/lib/server/oauth";

function redirectWithError(request: NextRequest, code: string) {
  const response = NextResponse.redirect(
    new URL(`/?auth_error=${encodeURIComponent(code)}`, request.url),
  );
  // Expire the one-time OAuth cookies on every callback outcome.
  for (const name of [OAUTH_STATE_COOKIE, PKCE_VERIFIER_COOKIE]) {
    response.cookies.set(name, "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 0,
      path: "/",
    });
  }
  return response;
}

export async function GET(request: NextRequest) {
  await connection();
  try {
    const searchParams = request.nextUrl.searchParams;
    const providerError = searchParams.get("error");
    if (providerError) {
      // e.g. access_denied when the student declines consent.
      const safeCode = /^[a-z_]{3,40}$/.test(providerError)
        ? providerError
        : "oauth_failed";
      return redirectWithError(request, safeCode);
    }

    const code = searchParams.get("code");
    const state = searchParams.get("state");
    const expectedState = request.cookies.get(OAUTH_STATE_COOKIE)?.value;
    const verifier = request.cookies.get(PKCE_VERIFIER_COOKIE)?.value;
    if (!code || !state || !expectedState || state !== expectedState || !verifier) {
      return redirectWithError(request, "invalid_oauth_state");
    }

    const config = oauthConfig();
    let tokenResponse: Response;
    try {
      tokenResponse = await fetch(config.tokenUrl, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          // Must be byte-identical to the authorize request (same derivation).
          redirect_uri: resolveRedirectUri(requestOrigin(request.headers, request.nextUrl.origin)),
          client_id: config.clientId,
          ...(process.env.ONEPASS_OIDC_CLIENT_SECRET
            ? { client_secret: process.env.ONEPASS_OIDC_CLIENT_SECRET }
            : {}),
          code_verifier: verifier,
        }),
        cache: "no-store",
        ...fetchSignal(15_000),
      });
    } catch {
      return redirectWithError(request, "oauth_token_exchange_failed");
    }
    if (!tokenResponse.ok) {
      const rawBody = await tokenResponse.text().catch(() => "");
      console.error(
        "OnePass token exchange failed",
        tokenResponse.status,
        rawBody.slice(0, 200),
      );
      // Surface stable upstream codes (redirect_uri_mismatch, invalid_scope,
      // invalid_client, …) so the landing page can tell the user which
      // console setting to fix. Allowlisted shape only.
      const upstreamError = /"(?:error)"\s*:\s*"([a-z_]+)"/.exec(rawBody)?.[1];
      if (upstreamError && /^[a-z_]{3,40}$/.test(upstreamError)) {
        return redirectWithError(request, upstreamError);
      }
      return redirectWithError(request, "oauth_token_exchange_failed");
    }
    const tokens = (await tokenResponse.json().catch(() => null)) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    } | null;
    if (!tokens?.access_token) {
      return redirectWithError(request, "oauth_token_exchange_failed");
    }

    const response = NextResponse.redirect(new URL("/", request.url));
    for (const name of [OAUTH_STATE_COOKIE, PKCE_VERIFIER_COOKIE]) {
      response.cookies.set(name, "", {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: 0,
        path: "/",
      });
    }
    response.cookies.set(
      ACCESS_TOKEN_COOKIE,
      tokens.access_token,
      sessionCookieOptions(
        Math.max(60, Math.min(tokens.expires_in ?? 3600, 3600)),
      ),
    );
    if (tokens.refresh_token) {
      response.cookies.set(
        REFRESH_TOKEN_COOKIE,
        tokens.refresh_token,
        sessionCookieOptions(REFRESH_TOKEN_COOKIE_MAX_AGE),
      );
    }
    return response;
  } catch (error) {
    // The callback must ALWAYS land back on the app with an explanation —
    // a bare 500/502 here is what users experience as a dead spinner
    // followed by "I have to sign in again".
    if (error instanceof HttpError) {
      return redirectWithError(request, error.code);
    }
    console.error("OnePass callback failed unexpectedly", error);
    return redirectWithError(request, "oauth_token_exchange_failed");
  }
}
