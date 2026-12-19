import { connection, NextRequest, NextResponse } from "next/server";

import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import {
  badRequest,
  bearerToken,
  errorResponse,
  notFound,
} from "@/lib/server/http";
import { requireAdmin } from "@/lib/server/onepass-auth";
import { isSafeEventId } from "@/lib/server/registration";

const PRIVATE_CACHE_CONTROL = "private, no-store";

/** GET ?eventId=… → registrants for one event (admin only). */
export async function GET(request: NextRequest) {
  await connection();
  try {
    await requireAdmin(bearerToken(request));
    const eventId = request.nextUrl.searchParams.get("eventId")?.trim() ?? "";
    if (!isSafeEventId(eventId)) {
      throw badRequest("invalid_request", "A valid eventId is required");
    }

    const { firestore } = getFirebaseAdmin();
    const eventSnap = await firestore.doc(`events/${eventId}`).get();
    if (!eventSnap.exists) throw notFound("Event not found");

    const snapshot = await firestore
      .collection(`events/${eventId}/registrations`)
      .orderBy("registeredAt", "desc")
      .limit(500)
      .get();

    const registrations = snapshot.docs.map((doc) => ({
      memberId: doc.id,
      name: typeof doc.get("name") === "string" ? doc.get("name") : null,
      email: typeof doc.get("email") === "string" ? doc.get("email") : null,
      memberNumber:
        typeof doc.get("memberNumber") === "string"
          ? doc.get("memberNumber")
          : null,
      studentId:
        typeof doc.get("studentId") === "string" ? doc.get("studentId") : null,
      status: String(doc.get("status") ?? ""),
      phase: typeof doc.get("phase") === "string" ? doc.get("phase") : null,
      registeredAt:
        typeof doc.get("registeredAt") === "string"
          ? doc.get("registeredAt")
          : null,
    }));
    const registeredCount = registrations.filter(
      (entry) => entry.status === "registered",
    ).length;

    return NextResponse.json(
      { eventId, registeredCount, registrations },
      { headers: { "cache-control": PRIVATE_CACHE_CONTROL } },
    );
  } catch (error) {
    const response = errorResponse(error);
    response.headers.set("cache-control", PRIVATE_CACHE_CONTROL);
    return response;
  }
}
