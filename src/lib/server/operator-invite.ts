import "server-only";

import { connection, NextRequest, NextResponse } from "next/server";

import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import { configError, errorResponse } from "@/lib/server/http";
import { generateInviteCode } from "@/lib/server/invites";
import { requestOrigin } from "@/lib/server/oauth";
import { verifyOnePassSignature } from "@/lib/server/onepass-signature";

/**
 * OnePass operator-invitation minting callbacks.
 * When an admin assigns a Tool Operator and no invitation URL was
 * supplied, OnePass asks this app to mint one:
 *   1. POST /api/v1/webhooks/roles/assign
 *   2. POST /api/v1/operator/mint-invitation  {user_id, role, resource_id, permissions, expires_at}
 * Both are HMAC-SHA256 signed like webhooks (t=,v1= scheme). The
 * returned invitation_url must stay on the registered homepage host —
 * we always build it from the configured redirect origin when present.
 * Minting is best-effort on OnePass's side: failure never blocks the
 * assignment, and OnePass retries minting at acceptance time.
 */
export async function handleMintInvitation(request: NextRequest) {
  await connection();
  try {
    if (!process.env.ONEPASS_OIDC_CLIENT_SECRET?.trim()) {
      throw configError("OnePass client secret is not configured");
    }
    const rawBody = await request.text();
    if (!verifyOnePassSignature(request.headers.get("x-onepass-signature"), rawBody, request.headers.get("x-onepass-timestamp"))) {
      return NextResponse.json(
        { error: "invalid_signature", message: "Signature verification failed" },
        { status: 401 },
      );
    }

    let payload: Record<string, unknown> | null = null;
    try {
      payload = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      payload = null;
    }
    if (!payload) {
      return NextResponse.json({ error: "invalid_json" }, { status: 400 });
    }

    const userId =
      typeof payload.user_id === "string" || typeof payload.user_id === "number"
        ? String(payload.user_id)
        : "";
    const role = typeof payload.role === "string" ? payload.role.slice(0, 128) : "";
    const resourceId =
      typeof payload.resource_id === "string" || typeof payload.resource_id === "number"
        ? String(payload.resource_id)
        : "";
    const resourceType =
      typeof payload.resource_type === "string" ? payload.resource_type.slice(0, 64) : "";
    const permissions = Array.isArray(payload.permissions)
      ? payload.permissions.filter((p): p is string => typeof p === "string").slice(0, 32)
      : [];
    const expiresAt =
      typeof payload.expires_at === "string" ? payload.expires_at.slice(0, 64) : null;

    const { firestore } = getFirebaseAdmin();
    // Associate with a real event only when the resource is one of ours.
    let eventId = "";
    if (resourceId) {
      const eventSnap = await firestore.collection("events").doc(resourceId).get().catch(() => null);
      if (eventSnap?.exists) eventId = resourceId;
    }

    for (let attempt = 0; attempt < 5; attempt++) {
      const code = generateInviteCode();
      const inviteRef = firestore.collection("event_invites").doc(code);
      const created = await firestore.runTransaction(async (transaction) => {
        const existing = await transaction.get(inviteRef);
        if (existing.exists) return false;
        transaction.set(inviteRef, {
          eventId,
          resourceId,
          resourceType: resourceType || (eventId ? "event" : "tool"),
          userId,
          role,
          permissions,
          expiresAt,
          createdBy: "onepass-operator-mint",
          createdAt: new Date().toISOString(),
          uses: 0,
          revoked: false,
        });
        return true;
      });
      if (!created) continue;

      const configuredOrigin = (() => {
        try {
          const configured = process.env.ONEPASS_REDIRECT_URI?.trim();
          return configured ? new URL(configured).origin : null;
        } catch {
          return null;
        }
      })();
      const origin =
        configuredOrigin ??
        requestOrigin(request.headers, request.nextUrl.origin);
      return NextResponse.json({
        invitation_url: `${origin}/?invite=${code}`,
        code,
      });
    }

    return NextResponse.json(
      { error: "invite_generation_failed", message: "Could not mint a unique invitation code" },
      { status: 503 },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/** Reachability probe (minting is POST-only; GET confirms the surface exists). */
export async function mintInvitationProbe() {
  await connection();
  return NextResponse.json({ ok: true, service: "ics-attendance-operator-invite" });
}
