import { NextRequest, NextResponse } from "next/server";

import { errorResponse } from "@/lib/server/http";
import { verifyOnePassToken } from "@/lib/server/onepass-auth";

export async function GET(request: NextRequest) {
  try {
    const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? request.cookies.get("onepass_access_token")?.value ?? null;
    if (!token) throw new Error("OnePass access token is required");
    await verifyOnePassToken(token);

    const issuer = process.env.ONEPASS_OIDC_ISSUER;
    if (!issuer) throw new Error("OnePass OAuth is not configured");
    const query = request.nextUrl.search;
    const response = await fetch(`${issuer}/api/v1/operator-access${query}`, {
      headers: { authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    const payload = await response.json().catch(() => ({ error: "operator_access_request_failed" }));
    return NextResponse.json(payload, { status: response.status });
  } catch (error) {
    return errorResponse(error);
  }
}
