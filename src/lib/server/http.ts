import { NextRequest, NextResponse } from "next/server";

/** Error with an explicit HTTP status so clients can distinguish
 *  401 (session expired -> refresh / sign in) from 403 (forbidden). */
export class HttpError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
  }
}

export function badRequest(code: string, message: string) {
  return new HttpError(400, code, message);
}

export function unauthorized(message = "OnePass sign-in is required") {
  return new HttpError(401, "unauthorized", message);
}

export function forbidden(message: string) {
  return new HttpError(403, "access_denied", message);
}

export function notFound(message = "Not found") {
  return new HttpError(404, "not_found", message);
}

export function conflict(code: string, message: string) {
  return new HttpError(409, code, message);
}

export function configError(message: string) {
  return new HttpError(503, "integration_not_configured", message);
}

export function upstreamError(message = "OnePass could not be reached. Please try again.") {
  return new HttpError(502, "onepass_unavailable", message);
}

export function errorResponse(error: unknown) {
  if (error instanceof HttpError) {
    return NextResponse.json(
      { error: error.code, message: error.message },
      { status: error.status },
    );
  }

  if (error instanceof SyntaxError) {
    return NextResponse.json(
      { error: "invalid_json", message: "Request body must be valid JSON" },
      { status: 400 },
    );
  }

  // Log the real error server-side; never leak internal details to clients.
  console.error("attendance request failed", error);
  const message = error instanceof Error ? error.message : "";
  if (/not configured|Missing required/i.test(message)) {
    return NextResponse.json(
      { error: "integration_not_configured", message },
      { status: 503 },
    );
  }
  return NextResponse.json(
    { error: "internal_error", message: "Request failed. Please try again." },
    { status: 500 },
  );
}

export async function readJson<T>(request: NextRequest): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    throw badRequest("invalid_json", "Request body must be valid JSON");
  }
}

/** Bearer token from the Authorization header, falling back to the session cookie. */
export function bearerToken(request: NextRequest): string | null {
  return (
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ??
    request.cookies.get("onepass_access_token")?.value ??
    null
  );
}

/** Shared fetch timeout so a hung OnePass call can never hang a request. */
export function fetchSignal(timeoutMs = 10_000) {
  return { signal: AbortSignal.timeout(timeoutMs) };
}
