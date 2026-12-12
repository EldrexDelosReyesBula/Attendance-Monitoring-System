import { connection, NextRequest, NextResponse } from "next/server";

import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import { bearerToken, errorResponse, unauthorized } from "@/lib/server/http";
import { verifyOnePassToken } from "@/lib/server/onepass-auth";

/**
 * The signed-in member's registered events (for the My Pass tickets).
 * Registrations live in per-event subcollections keyed by member id,
 * so this reads the collection group by memberId and joins event docs.
 */
export async function GET(request: NextRequest) {
  await connection();
  try {
    const token = bearerToken(request);
    if (!token) throw unauthorized("OnePass sign-in is required");
    const claims = await verifyOnePassToken(token);

    const { firestore } = getFirebaseAdmin();
    const snapshot = await firestore
      .collectionGroup("registrations")
      .where("memberId", "==", String(claims.sub))
      .limit(100)
      .get();

    const tickets = await Promise.all(
      snapshot.docs
        .filter((doc) => doc.get("status") === "registered")
        .map(async (doc) => {
          const eventId = doc.ref.parent.parent?.id ?? "";
          const eventSnap = eventId
            ? await firestore.doc(`events/${eventId}`).get()
            : null;
          return {
            eventId,
            title: eventSnap?.exists
              ? String(eventSnap.get("title") ?? "Untitled event")
              : "Untitled event",
            venue: eventSnap?.exists
              ? String(eventSnap.get("venue") ?? "")
              : "",
            status: eventSnap?.exists
              ? String(eventSnap.get("status") ?? "")
              : "",
            phase: typeof doc.get("phase") === "string" ? doc.get("phase") : null,
            registeredAt:
              typeof doc.get("registeredAt") === "string"
                ? doc.get("registeredAt")
                : null,
          };
        }),
    );

    tickets.sort((a, b) =>
      String(b.registeredAt ?? "").localeCompare(String(a.registeredAt ?? "")),
    );
    return NextResponse.json({ tickets });
  } catch (error) {
    return errorResponse(error);
  }
}
