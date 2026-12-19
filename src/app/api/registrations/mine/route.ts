import { connection, NextRequest, NextResponse } from "next/server";

import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import { bearerToken, errorResponse, unauthorized } from "@/lib/server/http";
import { isEventVisibleToUser } from "@/lib/server/event-visibility";
import { storedEventOffers } from "@/lib/server/event-offers";
import { verifyOnePassToken } from "@/lib/server/onepass-auth";

const PRIVATE_CACHE_CONTROL = "private, no-store";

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
          if (
            !eventSnap?.exists ||
            !isEventVisibleToUser(eventSnap.data() ?? {}, claims)
          ) {
            return null;
          }
          const offerIds = Array.isArray(doc.get("offerIds"))
            ? doc.get("offerIds").filter((id: unknown): id is string => typeof id === "string")
            : [];
          return {
            eventId,
            title: String(eventSnap.get("title") ?? "Untitled event"),
            venue: String(eventSnap.get("venue") ?? ""),
            status: String(eventSnap.get("status") ?? ""),
            phase: typeof doc.get("phase") === "string" ? doc.get("phase") : null,
            offerIds,
            offers: storedEventOffers(eventSnap.get("offers")).filter((offer) =>
              offerIds.includes(offer.id),
            ),
            registeredAt:
              typeof doc.get("registeredAt") === "string"
                ? doc.get("registeredAt")
                : null,
          };
        }),
    );

    const visibleTickets = tickets.filter(
      (ticket): ticket is NonNullable<typeof ticket> => ticket !== null,
    );
    visibleTickets.sort((a, b) =>
      String(b.registeredAt ?? "").localeCompare(String(a.registeredAt ?? "")),
    );
    return NextResponse.json(
      { tickets: visibleTickets },
      { headers: { "cache-control": PRIVATE_CACHE_CONTROL } },
    );
  } catch (error) {
    const response = errorResponse(error);
    response.headers.set("cache-control", PRIVATE_CACHE_CONTROL);
    return response;
  }
}
