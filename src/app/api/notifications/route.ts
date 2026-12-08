import { NextRequest, NextResponse } from "next/server";

import { errorResponse } from "@/lib/server/http";
import { verifyOnePassToken } from "@/lib/server/onepass-auth";

function bearer(request: NextRequest) {
  return request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? request.cookies.get("onepass_access_token")?.value ?? null;
}

export async function POST(request: NextRequest) {
  try {
    const token = bearer(request);
    if (!token) throw new Error("OnePass access token is required");
    await verifyOnePassToken(token);

    const body = await request.json();
    const baseUrl = process.env.ONEPASS_OIDC_ISSUER;
    if (!baseUrl) throw new Error("OnePass OAuth is not configured");

    const response = await fetch(`${baseUrl}/api/v1/notifications/send`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const payload = await response.json().catch(() => ({ error: "notification_request_failed" }));
    return NextResponse.json(payload, { status: response.status });
  } catch (error) {
    return errorResponse(error);
  }
}
