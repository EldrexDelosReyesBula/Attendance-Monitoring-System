import { NextRequest, NextResponse } from "next/server";

import { errorResponse } from "@/lib/server/http";
import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import { requireOperator } from "@/lib/server/onepass-auth";
import { dispatchAttendanceNotification } from "@/lib/server/attendance-notifications";
import type { CheckInRequest } from "@/types/attendance";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as Partial<CheckInRequest>;
    if (!body.eventId || body.method !== "QR_SCAN" || !body.qrPayload) {
      return NextResponse.json({ error: "invalid_request", message: "eventId, QR_SCAN method, and qrPayload are required" }, { status: 422 });
    }

    const operatorToken = request.headers.get("x-onepass-operator-token") ?? request.cookies.get("onepass_access_token")?.value ?? null;
    const operator = await requireOperator(operatorToken, body.eventId);
    const verifierUrl = process.env.ONEPASS_QR_VERIFIER_URL;
    if (!verifierUrl) {
      return NextResponse.json({ error: "integration_not_configured", message: "OnePass QR verification is not configured" }, { status: 503 });
    }

    const verification = await fetch(verifierUrl, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${operatorToken}` },
      body: JSON.stringify({ qr_payload: body.qrPayload, event_id: body.eventId, check_in: true }),
      cache: "no-store",
    });
    if (!verification.ok) return NextResponse.json({ error: "qr_verification_failed", message: "OnePass rejected this QR payload" }, { status: 422 });
    const verified = (await verification.json()) as { verified?: boolean; member_id?: string; verification_id?: string };
    if (!verified.verified || !verified.member_id) return NextResponse.json({ error: "qr_verification_failed", message: "OnePass could not verify this active member" }, { status: 422 });

    const { firestore } = getFirebaseAdmin();
    const attendanceReference = firestore.doc(`events/${body.eventId}/attendance/${verified.member_id}`);
    await firestore.runTransaction(async (transaction) => {
      const existing = await transaction.get(attendanceReference);
      if (existing.exists) throw new Error("ALREADY_CHECKED_IN");
      transaction.set(attendanceReference, {
        memberId: verified.member_id,
        method: "QR_SCAN",
        checkedInAt: new Date().toISOString(),
        verificationRef: verified.verification_id ?? null,
        operatorSubject: operator.sub,
        geoVerification: body.geoVerification ?? null,
      });
    });
    await dispatchAttendanceNotification({
      dispatchId: `checkin-${body.eventId}-${verified.member_id}`,
      title: "Member checked in",
      body: "A member check-in was accepted for an attendance event.",
      actionUrl: "/",
    });
    return NextResponse.json({ status: "PRESENT", verificationRef: verified.verification_id ?? null });
  } catch (error) {
    if (error instanceof Error && error.message === "ALREADY_CHECKED_IN") return NextResponse.json({ error: "already_checked_in", message: "This member is already checked in for the event" }, { status: 409 });
    return errorResponse(error);
  }
}
