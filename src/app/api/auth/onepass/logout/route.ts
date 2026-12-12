import { connection, NextRequest, NextResponse } from "next/server";

import { fetchSignal } from "@/lib/server/http";
import { getOnePassIssuer } from "@/lib/server/onepass-auth";
import {
  ACCESS_TOKEN_COOKIE,
  clearSessionCookies,
} from "@/lib/server/oauth";

/** Best-effort token revocation at OnePass, then clear local cookies. */
async function revokeAccessToken(accessToken: string | undefined) {
  if (!accessToken) return;
  try {
    const body = new URLSearchParams({
      token: accessToken,
      token_type_hint: "access_token",
    });
    if (process.env.ONEPASS_OIDC_CLIENT_ID) {
      body.set("client_id", process.env.ONEPASS_OIDC_CLIENT_ID);
    }
    if (process.env.ONEPASS_OIDC_CLIENT_SECRET) {
      body.set("client_secret", process.env.ONEPASS_OIDC_CLIENT_SECRET);
    }
    await fetch(`${getOnePassIssuer()}/oauth/revoke`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      cache: "no-store",
      ...fetchSignal(),
    });
  } catch {
    // Revocation is best-effort; local cookies are cleared regardless.
  }
}

export async function GET(request: NextRequest) {
  await connection();
  const accessToken = request.cookies.get(ACCESS_TOKEN_COOKIE)?.value;
  await revokeAccessToken(accessToken);
  const response = NextResponse.redirect(new URL("/", request.url));
  clearSessionCookies(response);
  return response;
}

export async function POST(request: NextRequest) {
  const accessToken = request.cookies.get(ACCESS_TOKEN_COOKIE)?.value;
  await revokeAccessToken(accessToken);
  const response = NextResponse.json({ ok: true });
  clearSessionCookies(response);
  return response;
}
