import { connection, NextRequest, NextResponse } from "next/server";

import { errorResponse, HttpError } from "@/lib/server/http";
import {
  exchangeRefreshToken,
  fetchUserInfo,
  type TokenExchangeResult,
} from "@/lib/server/onepass-auth";
import {
  ACCESS_TOKEN_COOKIE,
  clearSessionCookies,
  REFRESH_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE_MAX_AGE,
  sessionCookieOptions,
} from "@/lib/server/oauth";

function applyTokens(response: NextResponse, tokens: TokenExchangeResult) {
  const maxAge = Math.max(60, Math.min(tokens.expires_in ?? 3600, 3600));
  response.cookies.set(
    ACCESS_TOKEN_COOKIE,
    tokens.access_token,
    sessionCookieOptions(maxAge),
  );
  if (tokens.refresh_token) {
    response.cookies.set(
      REFRESH_TOKEN_COOKIE,
      tokens.refresh_token,
      sessionCookieOptions(REFRESH_TOKEN_COOKIE_MAX_AGE),
    );
  }
}

/** Only same-site relative targets (no open redirects). */
function safeNextPath(request: NextRequest): string | null {
  const next = request.nextUrl.searchParams.get("next");
  if (!next || !next.startsWith("/") || next.startsWith("//")) return null;
  return next;
}

async function handleRefresh(request: NextRequest, asRedirect: boolean) {
  const nextPath = asRedirect ? safeNextPath(request) : null;
  const fail = (status: number, message: string, code = "session_expired") => {
    if (asRedirect) {
      const response = NextResponse.redirect(
        new URL(`/?auth_error=${code}`, request.url),
      );
      clearSessionCookies(response);
      return response;
    }
    const response = NextResponse.json(
      { error: "unauthorized", message },
      { status },
    );
    clearSessionCookies(response);
    return response;
  };

  const refreshToken = request.cookies.get(REFRESH_TOKEN_COOKIE)?.value;
  if (!refreshToken) return fail(401, "No OnePass session to refresh");

  try {
    const tokens = await exchangeRefreshToken(refreshToken);
    // Validate before storing: in redirect mode a bad replacement token
    // would otherwise loop the page through here forever.
    await fetchUserInfo(tokens.access_token);
    if (asRedirect) {
      const response = NextResponse.redirect(new URL(nextPath ?? "/", request.url));
      applyTokens(response, tokens);
      return response;
    }
    const response = NextResponse.json({ ok: true });
    applyTokens(response, tokens);
    return response;
  } catch (error) {
    if (error instanceof HttpError && error.status === 401) {
      return fail(401, error.message);
    }
    if (error instanceof HttpError && error.status === 403) {
      // Account inactive/suspended: session cannot be used; clear it.
      return fail(403, error.message, "account_inactive");
    }
    if (asRedirect) {
      // Transient upstream failure: keep the refresh cookie so a manual
      // retry can still succeed; surface the error on the landing page.
      return NextResponse.redirect(
        new URL("/?auth_error=session_expired", request.url),
      );
    }
    return errorResponse(error instanceof HttpError ? error : new HttpError(401, "unauthorized", "OnePass session could not be refreshed"));
  }
}

/** JSON refresh used by the client apiFetch retry (POST). */
export async function POST(request: NextRequest) {
  return handleRefresh(request, false);
}

/**
 * Browser-navigation refresh: exchanges the refresh token, stores the
 * rotated cookies, and redirects back to `next`. Used by the home page
 * when the access-token cookie has expired — a Server Component cannot
 * write cookies, and consuming the rotating refresh token there would
 * invalidate the cookie copy.
 */
export async function GET(request: NextRequest) {
  await connection();
  return handleRefresh(request, true);
}
