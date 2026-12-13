import { NextRequest, NextResponse } from "next/server";
import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import { badRequest, bearerToken, errorResponse, notFound } from "@/lib/server/http";
import { requireAdmin } from "@/lib/server/onepass-auth";
import { issueCheckInLink } from "@/lib/server/checkin-token";

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(bearerToken(request));
    const body = (await request.json()) as { eventId?: unknown; ttlSeconds?: unknown };
    const eventId = typeof body.eventId === "string" ? body.eventId.trim() : "";
    if (!eventId || eventId.includes("/") || eventId.length > 256) throw badRequest("invalid_request", "A valid eventId is required");
    const { firestore } = getFirebaseAdmin(); const event = await firestore.doc(`events/${eventId}`).get();
    if (!event.exists) throw notFound("Event not found");
    if (event.get("status") !== "OPEN") throw badRequest("event_not_open", "Open the event before creating a self check-in link");
    if (!(event.get("enabledModes") as unknown[] | undefined)?.includes("URL_SELF_CHECKIN")) throw badRequest("self_checkin_disabled", "URL self check-in is not enabled for this event");
    const requested = typeof body.ttlSeconds === "number" ? body.ttlSeconds : 900; const ttlSeconds = Math.max(60, Math.min(3600, Math.floor(requested)));
    return NextResponse.json({ eventId, token: issueCheckInLink(eventId, ttlSeconds), expiresIn: ttlSeconds, createdBy: String(admin.sub) });
  } catch (error) { return errorResponse(error); }
}
