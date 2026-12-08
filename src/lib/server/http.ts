import { NextResponse } from "next/server";

export function errorResponse(error: unknown) {
  const message = error instanceof Error ? error.message : "Request failed";
  const status = message.includes("not configured") || message.includes("Missing required") ? 503 : 403;
  return NextResponse.json({ error: "access_denied", message }, { status });
}
