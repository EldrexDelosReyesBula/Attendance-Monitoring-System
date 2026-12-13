import { NextRequest, NextResponse } from "next/server";
import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import { bearerToken, conflict, errorResponse, notFound, readJson, HttpError } from "@/lib/server/http";
import { requireAdmin } from "@/lib/server/onepass-auth";
export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(bearerToken(request)); const body = await readJson<{ eventId?: unknown; memberId?: unknown; reason?: unknown; verificationRef?: unknown }>(request);
    const eventId = typeof body.eventId === "string" ? body.eventId.trim() : ""; const memberId = typeof body.memberId === "string" ? body.memberId.trim() : ""; const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (!eventId || !memberId || reason.length < 5 || eventId.includes("/") || memberId.includes("/")) throw new HttpError(422, "invalid_request", "eventId, memberId, and a reason of at least 5 characters are required");
    const { firestore } = getFirebaseAdmin(); const eventReference = firestore.doc(`events/${eventId}`); const event = await eventReference.get();
    if (!event.exists) throw notFound("Event not found"); if (event.get("status") !== "OPEN") throw conflict("event_not_open", "This event is not accepting check-ins right now");
    if (!(event.get("enabledModes") as unknown[] | undefined)?.includes("MANUAL_ADMIN")) throw conflict("manual_checkin_disabled", "Manual admin check-in is not enabled for this event");
    const attendanceReference = eventReference.collection("attendance").doc(memberId); const auditReference = eventReference.collection("checkin_audit").doc();
    await firestore.runTransaction(async (transaction) => { if ((await transaction.get(attendanceReference)).exists) throw conflict("already_checked_in", "This member is already checked in for the event"); const now = new Date().toISOString(); transaction.set(attendanceReference, { memberId, method: "MANUAL_ADMIN", checkedInAt: now, operatorSubject: String(admin.sub), manualReason: reason, ...(typeof body.verificationRef === "string" && body.verificationRef.trim() ? { verificationRef: body.verificationRef.trim().slice(0, 200) } : {}) }); transaction.set(auditReference, { action: "manual_checkin", memberId, actorSubject: String(admin.sub), reason, createdAt: now }); });
    return NextResponse.json({ status: "PRESENT", method: "MANUAL_ADMIN", memberId });
  } catch (error) { return errorResponse(error); }
}
