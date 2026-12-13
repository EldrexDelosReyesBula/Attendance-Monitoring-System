import { connection, NextRequest, NextResponse } from "next/server";

import { fetchSignal, HttpError } from "@/lib/server/http";
import {
  ACCESS_TOKEN_COOKIE,
  clearCookie,
  OAUTH_RETURN_TO_COOKIE,
  OAUTH_SILENT_COOKIE,
  OAUTH_STATE_COOKIE,
  oauthConfig,
  PKCE_VERIFIER_COOKIE,
  requestOrigin,
  resolveRedirectUri,
  REFRESH_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE_MAX_AGE,
  sanitizeReturnTo,
  sessionCookieOptions,
  SILENT_BLOCK_COOKIE,
} from "@/lib/server/oauth";

const ONE_TIME_COOKIES = [
  OAUTH_STATE_COOKIE,
  PKCE_VERIFIER_COOKIE,
  OAUTH_RETURN_TO_COOKIE,
  OAUTH_SILENT_COOKIE,
];

function redirectWithError(request: NextRequest, code: string) {
  const response = NextResponse.redirect(
    new URL(`/?auth_error=${encodeURIComponent(code)}`, request.url),
  );
  // Expire the one-time OAuth cookies on every callback outcome.
  for (const name of ONE_TIME_COOKIES) {
    clearCookie(response, name);
  }
  return response;
}

/**
 * Silent-SSO miss: a `prompt=none` attempt with no live OnePass session
 * (or no consent yet) is an expected outcome, not an error. Land cleanly
 * on the original return target with `?silent=failed` so the landing
 * page blocks further automatic attempts in this tab — no banner, no
 * redirect loop.
 */
function redirectSilentMiss(request: NextRequest) {
  const target =
    sanitizeReturnTo(request.cookies.get(OAUTH_RETURN_TO_COOKIE)?.value) ?? "/";
  const url = new URL(target, request.url);
  url.searchParams.set("silent", "failed");
  const response = NextResponse.redirect(url);
  for (const name of ONE_TIME_COOKIES) {
    clearCookie(response, name);
  }
  return response;
}

export async function GET(request: NextRequest) {
  await connection();
  try {
    const searchParams = request.nextUrl.searchParams;
    const providerError = searchParams.get("error");
    if (providerError) {
      if (
        (providerError === "login_required" ||
          providerError === "consent_required") &&
        request.cookies.get(OAUTH_SILENT_COOKIE)?.value === "1"
      ) {
        return redirectSilentMiss(request);
      }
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

    const returnTo =
      sanitizeReturnTo(request.cookies.get(OAUTH_RETURN_TO_COOKIE)?.value) ?? "/";
    const response = NextResponse.redirect(new URL(returnTo, request.url));
    for (const name of ONE_TIME_COOKIES) {
      clearCookie(response, name);
    }
    // A successful sign-in (explicit or silent) re-arms silent SSO:
    // drop any sign-out suppression from an earlier session.
    clearCookie(response, SILENT_BLOCK_COOKIE);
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
