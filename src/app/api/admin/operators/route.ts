import { NextRequest, NextResponse } from "next/server";

import {
  badRequest,
  bearerToken,
  configError,
  errorResponse,
  fetchSignal,
  forbidden,
  notFound,
  readJson,
  unauthorized,
  upstreamError,
} from "@/lib/server/http";
import { getOnePassIssuer, requireAdmin } from "@/lib/server/onepass-auth";

const OPERATOR_STATUSES = [
  "all",
  "active",
  "scheduled",
  "expired",
  "suspended",
  "revoked",
] as const;

function onePassClientId(): string {
  const clientId = process.env.ONEPASS_OIDC_CLIENT_ID?.trim();
  if (!clientId) {
    throw configError("OnePass OAuth is not configured (ONEPASS_OIDC_CLIENT_ID is missing)");
  }
  return clientId;
}

async function callOnePass(
  token: string,
  path: string,
  init?: RequestInit,
): Promise<NextResponse> {
  let response: Response;
  try {
    const headers = new Headers(init?.headers);
    headers.set("authorization", `Bearer ${token}`);
    headers.set("accept", "application/json");
    response = await fetch(`${getOnePassIssuer()}${path}`, {
      ...init,
      headers,
      cache: "no-store",
      ...fetchSignal(),
    });
  } catch {
    throw upstreamError();
  }

  const payload = (await response.json().catch(() => null)) as
    | Record<string, unknown>
    | null;
  if (!response.ok) {
    const message =
      typeof payload?.message === "string"
        ? payload.message
        : "OnePass operator access request failed.";
    if (response.status === 401) throw unauthorized(message);
    if (response.status === 403) throw forbidden(message);
    if (response.status === 404) throw notFound(message);
    throw upstreamError(message);
  }

  return NextResponse.json(payload, {
    headers: { "cache-control": "no-store" },
  });
}

export async function GET(request: NextRequest) {
  try {
    const token = bearerToken(request);
    if (!token) throw unauthorized();
    await requireAdmin(token);

    const search = request.nextUrl.searchParams.get("search")?.trim() ?? "";
    const status = request.nextUrl.searchParams.get("status") ?? "all";
    const page = Number(request.nextUrl.searchParams.get("page") ?? "1");
    if (
      search.length > 100 ||
      !OPERATOR_STATUSES.includes(status as (typeof OPERATOR_STATUSES)[number]) ||
      !Number.isSafeInteger(page) ||
      page < 1
    ) {
      throw badRequest("invalid_request", "A valid status and search of at most 100 characters are required.");
    }

    const query = new URLSearchParams({
      client_id: onePassClientId(),
      status,
      page: String(page),
      per_page: "50",
    });
    if (search) query.set("search", search);
    return await callOnePass(
      token,
      `/api/v1/admin/operator-assignments?${query.toString()}`,
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const token = bearerToken(request);
    if (!token) throw unauthorized();
    await requireAdmin(token);

    const body = await readJson<{ assignmentId?: unknown; reason?: unknown }>(request);
    const assignmentId =
      typeof body.assignmentId === "number"
        ? String(body.assignmentId)
        : typeof body.assignmentId === "string"
          ? body.assignmentId.trim()
          : "";
    if (!/^[1-9]\d{0,15}$/.test(assignmentId)) {
      throw badRequest("invalid_request", "A valid operator assignment ID is required.");
    }
    const reason =
      typeof body.reason === "string" ? body.reason.trim().slice(0, 1000) : "";

    return await callOnePass(
      token,
      `/api/v1/admin/operator-assignments/${assignmentId}/revoke`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_id: onePassClientId(),
          ...(reason ? { reason } : {}),
        }),
      },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const token = bearerToken(request);
    if (!token) throw unauthorized();
    await requireAdmin(token);

    const body = await readJson<{
      assignmentId?: unknown;
      permissions?: unknown;
      startsAt?: unknown;
      expiresAt?: unknown;
      reason?: unknown;
    }>(request);
    const assignmentId =
      typeof body.assignmentId === "number"
        ? String(body.assignmentId)
        : typeof body.assignmentId === "string"
          ? body.assignmentId.trim()
          : "";
    const permissions = Array.isArray(body.permissions)
      ? [...new Set(body.permissions.filter((permission): permission is string =>
          typeof permission === "string" && permission.length <= 100,
        ))]
      : [];
    const startsAt =
      body.startsAt === null
        ? null
        : typeof body.startsAt === "string"
          ? body.startsAt
          : undefined;
    const expiresAt = typeof body.expiresAt === "string" ? body.expiresAt : "";
    const reason =
      typeof body.reason === "string" ? body.reason.trim().slice(0, 1000) : "";

    if (
      !/^[1-9]\d{0,15}$/.test(assignmentId) ||
      permissions.length === 0 ||
      (startsAt !== null && startsAt !== undefined && !Number.isFinite(Date.parse(startsAt))) ||
      expiresAt.length > 64 ||
      !Number.isFinite(Date.parse(expiresAt))
    ) {
      throw badRequest("invalid_request", "A valid assignment ID, permissions, and schedule are required.");
    }

    return await callOnePass(
      token,
      `/api/v1/admin/operator-assignments/${assignmentId}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_id: onePassClientId(),
          permissions,
          starts_at: startsAt ?? null,
          expires_at: expiresAt,
          ...(reason ? { reason } : {}),
        }),
      },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
