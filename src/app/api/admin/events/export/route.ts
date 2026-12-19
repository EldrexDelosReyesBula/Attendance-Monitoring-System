import { connection } from "next/server";
import { NextRequest, NextResponse } from "next/server";
import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import { badRequest, bearerToken, errorResponse, notFound } from "@/lib/server/http";
import { requireAdmin } from "@/lib/server/onepass-auth";
function csv(value: unknown): string { return `"${String(value ?? "").replaceAll('"', '""')}"`; }
export async function GET(request: NextRequest) {
  await connection();
  try { await requireAdmin(bearerToken(request)); const eventId = request.nextUrl.searchParams.get("eventId")?.trim() ?? ""; const format = request.nextUrl.searchParams.get("format") ?? "csv"; if (!eventId || eventId.includes("/") || format !== "csv") throw badRequest("invalid_request", "eventId and format=csv are required"); const { firestore } = getFirebaseAdmin(); const event = await firestore.doc(`events/${eventId}`).get(); if (!event.exists) throw notFound("Event not found"); const rows = (await event.ref.collection("attendance").orderBy("checkedInAt", "asc").get()).docs.map((doc) => { const data = doc.data(); return [data.memberId, data.method, data.checkedInAt, data.verificationRef, data.operatorSubject, data.geofenceReview]; }); const body = [["member_id", "method", "checked_in_at", "verification_ref", "operator_subject", "geofence_review"], ...rows].map((row) => row.map(csv).join(",")).join("\r\n"); return new NextResponse(body, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="attendance-${eventId}.csv"`, "cache-control": "no-store" } }); } catch (error) { return errorResponse(error); }
}
