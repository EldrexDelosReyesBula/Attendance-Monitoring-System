import { connection, NextRequest, NextResponse } from "next/server";

import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import { bearerToken, errorResponse, unauthorized } from "@/lib/server/http";
import {
  isEventVisibleToUser,
  storedEventVisibility,
} from "@/lib/server/event-visibility";
import { storedEventOffers } from "@/lib/server/event-offers";
import { verifyOnePassToken } from "@/lib/server/onepass-auth";

const PRIVATE_CACHE_CONTROL = "private, no-store";

/**
 * Minimal event list for operators and members (who are not
 * administrators and therefore cannot call /api/admin/events). Each
 * signed-in OnePass user sees only events allowed by the event visibility
 * policy. Includes SCHEDULED events so members can register before events
 * open; the check-in UI filters to OPEN on its own.
 */
export async function GET(request: NextRequest) {
  await connection();
  try {
    const token = bearerToken(request);
    if (!token) throw unauthorized("OnePass sign-in is required");
    const claims = await verifyOnePassToken(token);

    const { firestore } = getFirebaseAdmin();
    const snapshot = await firestore
      .collection("events")
      .where("status", "in", ["SCHEDULED", "OPEN"])
      .limit(100)
      .get();

    const events = snapshot.docs
      .filter((doc) => isEventVisibleToUser(doc.data(), claims))
      .map((doc) => {
        const data = doc.data();
        return {
          id: doc.id,
          title: String(data.title ?? "Untitled event"),
          venue: String(data.venue ?? ""),
          status: String(data.status ?? "OPEN"),
          visibility: storedEventVisibility(data.visibility),
          enabledModes: Array.isArray(data.enabledModes)
            ? data.enabledModes.map(String)
            : ["QR_SCAN"],
          registration:
            data.registration && typeof data.registration === "object"
              ? data.registration
              : undefined,
          registrationCount:
            typeof data.registrationCount === "number"
              ? data.registrationCount
              : 0,
          offers: storedEventOffers(data.offers),
          createdAt: typeof data.createdAt === "string" ? data.createdAt : undefined,
        };
      })
      .sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));

    return NextResponse.json(
      { events },
      { headers: { "cache-control": PRIVATE_CACHE_CONTROL } },
    );
  } catch (error) {
    const response = errorResponse(error);
    response.headers.set("cache-control", PRIVATE_CACHE_CONTROL);
    return response;
  }
}
