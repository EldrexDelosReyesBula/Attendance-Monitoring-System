import { NextRequest, NextResponse } from "next/server";
import { dispatchAttendanceNotification } from "@/lib/server/attendance-notifications";
import { verifyCheckInLink } from "@/lib/server/checkin-token";
import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import { bearerToken, conflict, errorResponse, notFound, readJson, HttpError } from "@/lib/server/http";
import { verifyOnePassToken } from "@/lib/server/onepass-auth";
import { findRegistration, storedRegistrationConfig } from "@/lib/server/registration";

type Body = { eventId?: unknown; token?: unknown; geoVerification?: { evaluated?: unknown; inRange?: unknown; accuracyMeters?: unknown } };
export async function POST(request: NextRequest) {
  try {
    const claims = await verifyOnePassToken(bearerToken(request) ?? ""); const body = await readJson<Body>(request);
    const eventId = typeof body.eventId === "string" ? body.eventId.trim() : ""; const token = typeof body.token === "string" ? body.token : "";
    if (!eventId || !token) throw new HttpError(422, "invalid_request", "eventId and a self check-in token are required"); verifyCheckInLink(token, eventId);
    const { firestore } = getFirebaseAdmin(); const eventReference = firestore.doc(`events/${eventId}`); const event = await eventReference.get();
    if (!event.exists) throw notFound("Event not found"); if (event.get("status") !== "OPEN") throw conflict("event_not_open", "This event is not accepting check-ins right now");
    if (!(event.get("enabledModes") as unknown[] | undefined)?.includes("URL_SELF_CHECKIN")) throw conflict("self_checkin_disabled", "URL self check-in is not enabled for this event");
    const memberId = String(claims.sub); const registration = storedRegistrationConfig(event.get("registration")); const matched = registration.enabled ? await findRegistration(firestore, eventId, memberId) : null;
    if (registration.enabled && (!matched || matched.status !== "registered")) throw conflict("not_registered", "Register for this event before checking in");
    const geo = body.geoVerification; const geofence = event.get("geofence") as { enabled?: boolean; mode?: string } | undefined;
    if (geofence?.enabled && geofence.mode === "STRICT" && !(geo?.evaluated === true && geo?.inRange === true)) throw new HttpError(422, "geofence_required", "This event requires location verification. Enable location access and try again inside the event area.");
    const attendanceReference = eventReference.collection("attendance").doc(memberId);
    await firestore.runTransaction(async (transaction) => {
      if (matched) { const fresh = await transaction.get(matched.ref); if (!fresh.exists || fresh.get("status") !== "registered") throw conflict("not_registered", "Register for this event before checking in"); }
      if ((await transaction.get(attendanceReference)).exists) throw conflict("already_checked_in", "You are already checked in for this event");
      transaction.set(attendanceReference, { memberId, method: "URL_SELF_CHECKIN", checkedInAt: new Date().toISOString(), operatorSubject: memberId, geoVerification: geo ? { evaluated: geo.evaluated === true, inRange: geo.inRange === true, ...(typeof geo.accuracyMeters === "number" ? { accuracyMeters: Math.min(10000, Math.max(0, geo.accuracyMeters)) } : {}) } : null, geofenceReview: geofence?.enabled && geo?.inRange !== true ? "ADVISORY_OUT_OF_RANGE" : "NONE" });
    });
    await dispatchAttendanceNotification({ dispatchId: `checkin-${eventId}-${memberId}`, title: "Check-in confirmed", body: "Your attendance was recorded.", actionUrl: "/" });
    return NextResponse.json({ status: "PRESENT", method: "URL_SELF_CHECKIN" });
  } catch (error) { return errorResponse(error); }
}
