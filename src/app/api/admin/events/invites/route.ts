import { connection, NextRequest, NextResponse } from "next/server";

import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import {
  badRequest,
  bearerToken,
  errorResponse,
  notFound,
  readJson,
} from "@/lib/server/http";
import { generateInviteCode, normalizeInviteCode } from "@/lib/server/invites";
import { requestOrigin } from "@/lib/server/oauth";
import { requireAdmin } from "@/lib/server/onepass-auth";

function inviteUrl(request: NextRequest, code: string): string {
  return `${requestOrigin(request.headers, request.nextUrl.origin)}/?invite=${code}`;
}

function serialize(docId: string, data: Record<string, unknown>) {
  return {
    code: docId,
    eventId: String(data.eventId ?? ""),
    uses: typeof data.uses === "number" ? data.uses : 0,
    revoked: data.revoked === true,
    createdBy: typeof data.createdBy === "string" ? data.createdBy : null,
    createdAt: typeof data.createdAt === "string" ? data.createdAt : null,
  };
}

/** Create an invitation code + URL for an event (admin only). */
export async function POST(request: NextRequest) {
  await connection();
  try {
    const claims = await requireAdmin(bearerToken(request));
    const body = await readJson<{ eventId?: unknown }>(request);
    const eventId = typeof body.eventId === "string" ? body.eventId.trim() : "";
    if (!eventId || eventId.length > 256 || eventId.includes("/")) {
      throw badRequest("invalid_request", "eventId is required");
    }

    const { firestore } = getFirebaseAdmin();
    const eventRef = firestore.collection("events").doc(eventId);
    const eventSnap = await eventRef.get();
    if (!eventSnap.exists) throw notFound("Event not found");

    // Collision-safe creation: claim the code doc in a transaction.
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = generateInviteCode();
      const inviteRef = firestore.collection("event_invites").doc(code);
      const created = await firestore.runTransaction(async (transaction) => {
        const existing = await transaction.get(inviteRef);
        if (existing.exists) return false;
        transaction.set(inviteRef, {
          eventId,
          createdBy: String(claims.sub),
          createdAt: new Date().toISOString(),
          uses: 0,
          revoked: false,
        });
        return true;
      });
      if (created) {
        return NextResponse.json(
          { code, url: inviteUrl(request, code), eventId },
          { status: 201 },
        );
      }
    }
    throw badRequest("invite_generation_failed", "Could not generate a unique invite code. Try again.");
  } catch (error) {
    return errorResponse(error);
  }
}

/** List invitation codes for an event (admin only). */
export async function GET(request: NextRequest) {
  await connection();
  try {
    await requireAdmin(bearerToken(request));
    const eventId = request.nextUrl.searchParams.get("eventId")?.trim() ?? "";
    if (!eventId) throw badRequest("invalid_request", "eventId query parameter is required");
    const { firestore } = getFirebaseAdmin();
    const snapshot = await firestore
      .collection("event_invites")
      .where("eventId", "==", eventId)
      .orderBy("createdAt", "desc")
      .limit(50)
      .get()
      .catch(async () => {
        // Fallback without composite ordering guarantees.
        return firestore
          .collection("event_invites")
          .where("eventId", "==", eventId)
          .limit(50)
          .get();
      });
    const invites = snapshot.docs.map((doc) =>
      serialize(doc.id, doc.data() as Record<string, unknown>),
    );
    return NextResponse.json({ invites });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Revoke an invitation code (admin only). */
export async function DELETE(request: NextRequest) {
  await connection();
  try {
    await requireAdmin(bearerToken(request));
    const code = normalizeInviteCode(request.nextUrl.searchParams.get("code"));
    if (!code) throw badRequest("invalid_request", "A valid code query parameter is required");
    const { firestore } = getFirebaseAdmin();
    const reference = firestore.collection("event_invites").doc(code);
    const snapshot = await reference.get();
    if (!snapshot.exists) throw notFound("Invitation not found");
    await reference.update({ revoked: true, revokedAt: new Date().toISOString() });
    return NextResponse.json({ ok: true, code, revoked: true });
  } catch (error) {
    return errorResponse(error);
  }
}
