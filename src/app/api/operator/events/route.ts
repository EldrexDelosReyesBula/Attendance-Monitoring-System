import { connection, NextRequest, NextResponse } from "next/server";

import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import { bearerToken, errorResponse, unauthorized } from "@/lib/server/http";
import { verifyOnePassToken } from "@/lib/server/onepass-auth";

/**
 * Minimal event list for operators and members (who are not
 * administrators and therefore cannot call /api/admin/events). Any
 * authenticated OnePass user may read it; it exposes only public event
 * fields. Includes SCHEDULED events so members can register during an
 * event's registration phase before the event opens; the check-in UI
 * filters to OPEN on its own.
 */
export async function GET(request: NextRequest) {
  await connection();
  try {
    const token = bearerToken(request);
    if (!token) throw unauthorized("OnePass sign-in is required");
    await verifyOnePassToken(token);

    const { firestore } = getFirebaseAdmin();
    const snapshot = await firestore
      .collection("events")
      .where("status", "in", ["SCHEDULED", "OPEN"])
      .limit(100)
      .get();

    const events = snapshot.docs
      .map((doc) => {
        const data = doc.data();
        return {
          id: doc.id,
          title: String(data.title ?? "Untitled event"),
          venue: String(data.venue ?? ""),
          status: String(data.status ?? "OPEN"),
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
          createdAt: typeof data.createdAt === "string" ? data.createdAt : undefined,
        };
      })
      .sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));

    return NextResponse.json({ events });
  } catch (error) {
    return errorResponse(error);
  }
}
