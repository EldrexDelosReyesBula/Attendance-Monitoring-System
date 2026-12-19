import { connection, NextRequest, NextResponse } from "next/server";

import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import {
  badRequest,
  bearerToken,
  errorResponse,
  notFound,
  readJson,
  unauthorized,
} from "@/lib/server/http";
import { normalizeInviteCode } from "@/lib/server/invites";
import { assertEventVisibleToUser } from "@/lib/server/event-visibility";
import { verifyOnePassToken } from "@/lib/server/onepass-auth";

/**
 * Redeem an invitation code (any signed-in OnePass user).
 * Counts one use atomically and returns the invited event summary so
 * the UI can spotlight it and route the member to their pass.
 */
export async function POST(request: NextRequest) {
  await connection();
  try {
    const token = bearerToken(request);
    if (!token) throw unauthorized("OnePass sign-in is required");
    const claims = await verifyOnePassToken(token);

    const body = await readJson<{ code?: unknown }>(request);
    const code = normalizeInviteCode(body.code);
    if (!code) throw badRequest("invalid_request", "A valid invite code is required");

    const { firestore } = getFirebaseAdmin();
    const inviteRef = firestore.collection("event_invites").doc(code);
    const invite = await inviteRef.get();
    if (!invite.exists || invite.get("revoked") === true) {
      throw notFound("Invitation not found or revoked");
    }
    const eventId = String(invite.get("eventId") ?? "");

    if (!eventId) {
      // Tool-wide operator invitation (no specific event).
      const { FieldValue } = await import("firebase-admin/firestore");
      await inviteRef.update({ uses: FieldValue.increment(1) });
      return NextResponse.json({
        code,
        event: null,
        role: typeof invite.get("role") === "string" ? invite.get("role") : null,
        resourceId: typeof invite.get("resourceId") === "string" ? invite.get("resourceId") : null,
      });
    }
    const eventSnap = await firestore.collection("events").doc(eventId).get();
    if (!eventSnap.exists) throw notFound("Invited event no longer exists");
    assertEventVisibleToUser(eventSnap.data() ?? {}, claims);
    const { FieldValue } = await import("firebase-admin/firestore");
    await inviteRef.update({ uses: FieldValue.increment(1) });

    return NextResponse.json({
      code,
      event: {
        id: eventSnap.id,
        title: String(eventSnap.get("title") ?? "Untitled event"),
        venue: String(eventSnap.get("venue") ?? ""),
        status: String(eventSnap.get("status") ?? ""),
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
