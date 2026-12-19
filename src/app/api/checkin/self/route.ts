import { NextRequest, NextResponse } from "next/server";
import { dispatchAttendanceNotification } from "@/lib/server/attendance-notifications";
import { verifyCheckInLink } from "@/lib/server/checkin-token";
import { assertEventAcceptsCheckIn } from "@/lib/server/checkin-event";
import { assertEventVisibleToUser } from "@/lib/server/event-visibility";
import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import { bearerToken, conflict, errorResponse, readJson, HttpError } from "@/lib/server/http";
import { verifyOnePassToken } from "@/lib/server/onepass-auth";
import { findRegistration, storedRegistrationConfig } from "@/lib/server/registration";

type Body = { eventId?: unknown; token?: unknown; geoVerification?: { latitude?: unknown; longitude?: unknown; accuracyMeters?: unknown } };
function distanceMeters(latitude: number, longitude: number, targetLatitude: number, targetLongitude: number): number {
  const radians = (value: number) => (value * Math.PI) / 180;
  const earthRadius = 6371000;
  const dLatitude = radians(targetLatitude - latitude);
  const dLongitude = radians(targetLongitude - longitude);
  const a = Math.sin(dLatitude / 2) ** 2 + Math.cos(radians(latitude)) * Math.cos(radians(targetLatitude)) * Math.sin(dLongitude / 2) ** 2;
  return 2 * earthRadius * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
export async function POST(request: NextRequest) {
  try {
    const claims = await verifyOnePassToken(bearerToken(request) ?? ""); const body = await readJson<Body>(request);
    const eventId = typeof body.eventId === "string" ? body.eventId.trim() : ""; const token = typeof body.token === "string" ? body.token : "";
    if (!eventId || !token) throw new HttpError(422, "invalid_request", "eventId and a self check-in token are required"); verifyCheckInLink(token, eventId);
    const { firestore } = getFirebaseAdmin(); const eventReference = firestore.doc(`events/${eventId}`); const event = await eventReference.get();
    assertEventAcceptsCheckIn(event, "URL_SELF_CHECKIN");
    assertEventVisibleToUser(event.data() ?? {}, claims);
    const memberId = String(claims.sub); const registration = storedRegistrationConfig(event.get("registration")); const matched = registration.enabled ? await findRegistration(firestore, eventId, memberId) : null;
    if (registration.enabled && (!matched || matched.status !== "registered")) throw conflict("not_registered", "Register for this event before checking in");
    const geo = body.geoVerification; const geofence = event.get("geofence") as { enabled?: boolean; mode?: string; latitude?: number; longitude?: number; radiusMeters?: number } | undefined;
    const latitude = typeof geo?.latitude === "number" ? geo.latitude : NaN;
    const longitude = typeof geo?.longitude === "number" ? geo.longitude : NaN;
    const zoneLatitude = geofence?.enabled === true && typeof geofence.latitude === "number" ? geofence.latitude : undefined;
    const zoneLongitude = geofence?.enabled === true && typeof geofence.longitude === "number" ? geofence.longitude : undefined;
    const zoneRadius = geofence?.enabled === true && typeof geofence.radiusMeters === "number" ? geofence.radiusMeters : undefined;
    const hasServerZone = zoneLatitude !== undefined && zoneLongitude !== undefined && zoneRadius !== undefined;
    const distance = hasServerZone && Number.isFinite(latitude) && Number.isFinite(longitude) ? distanceMeters(latitude, longitude, zoneLatitude, zoneLongitude) : null;
    const evaluated = distance !== null;
    const inRange = distance !== null && distance <= (geofence?.radiusMeters ?? 0);
    if (geofence?.enabled && geofence.mode === "STRICT" && !inRange) throw new HttpError(422, "geofence_required", hasServerZone ? "You must be inside the event area to check in." : "This event requires location verification, but its server geofence is not configured.");
    const attendanceReference = eventReference.collection("attendance").doc(memberId);
    await firestore.runTransaction(async (transaction) => {
      const freshEvent = await transaction.get(eventReference);
      assertEventAcceptsCheckIn(freshEvent, "URL_SELF_CHECKIN");
      assertEventVisibleToUser(freshEvent.data() ?? {}, claims);
      if (matched) { const fresh = await transaction.get(matched.ref); if (!fresh.exists || fresh.get("status") !== "registered") throw conflict("not_registered", "Register for this event before checking in"); }
      if ((await transaction.get(attendanceReference)).exists) throw conflict("already_checked_in", "You are already checked in for this event");
      transaction.set(attendanceReference, { memberId, method: "URL_SELF_CHECKIN", checkedInAt: new Date().toISOString(), operatorSubject: memberId, geoVerification: geofence?.enabled ? { evaluated, inRange, ...(distance !== null ? { distanceMeters: Math.round(distance) } : {}), ...(typeof geo?.accuracyMeters === "number" ? { accuracyMeters: Math.min(10000, Math.max(0, geo.accuracyMeters)) } : {}) } : null, geofenceReview: geofence?.enabled && !inRange ? "ADVISORY_OUT_OF_RANGE" : "NONE" });
    });
    // Member-facing confirmation: target the checking-in member directly
    // (claims.sub is the numeric OnePass user id) instead of broadcasting
    // the copy to administrators.
    await dispatchAttendanceNotification({ dispatchId: `checkin-${eventId}-${memberId}`, title: "Check-in confirmed", body: "Your attendance was recorded.", actionUrl: "/", targetUserId: memberId });
    return NextResponse.json({ status: "PRESENT", method: "URL_SELF_CHECKIN" });
  } catch (error) { return errorResponse(error); }
}
