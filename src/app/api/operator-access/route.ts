import { connection, NextRequest, NextResponse } from "next/server";

import {
  badRequest,
  bearerToken,
  errorResponse,
  unauthorized,
} from "@/lib/server/http";
import {
  fetchOperatorAccess,
  hasCheckinPermission,
  verifyOnePassToken,
} from "@/lib/server/onepass-auth";

export async function GET(request: NextRequest) {
  await connection();
  try {
    const token = bearerToken(request);
    if (!token) throw unauthorized("OnePass access token is required");
    await verifyOnePassToken(token);

    const resourceType = request.nextUrl.searchParams.get("resource_type")?.trim();
    const resourceId = request.nextUrl.searchParams.get("resource_id")?.trim();
    if (!resourceType || !resourceId) {
      throw badRequest(
        "invalid_request",
        "resource_type and resource_id query parameters are required",
      );
    }

    const access = await fetchOperatorAccess(token, resourceId);
    const startsAt = access.startsAt ? Date.parse(access.startsAt) : null;
    const expiresAt = access.expiresAt ? Date.parse(access.expiresAt) : null;
    const inSchedule =
      (startsAt === null || (Number.isFinite(startsAt) && Date.now() >= startsAt)) &&
      (expiresAt === null || (Number.isFinite(expiresAt) && Date.now() < expiresAt));
    return NextResponse.json({
      active: access.active,
      is_operator: access.active,
      status: access.status ?? (access.active ? "active" : "inactive"),
      role: access.role ?? null,
      expires_at: access.expiresAt ?? null,
      starts_at: access.startsAt ?? null,
      permissions: access.permissions,
      can_check_in:
        access.active && inSchedule && hasCheckinPermission(access.permissions),
      scope_missing: access.scopeMissing,
      resource_type: resourceType,
      resource_id: resourceId,
      hint: access.scopeMissing
        ? "This sign-in lacks operator.access. Approve that scope for the app in the OnePass Developer Console, then sign out and back in."
        : undefined,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
