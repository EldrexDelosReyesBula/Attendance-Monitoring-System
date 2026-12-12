import { NextRequest, NextResponse } from "next/server";

import { dispatchAttendanceNotification } from "@/lib/server/attendance-notifications";
import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import {
  bearerToken,
  conflict,
  errorResponse,
  fetchSignal,
  HttpError,
  notFound,
  readJson,
  upstreamError,
} from "@/lib/server/http";
import { getOnePassIssuer, requireOperator } from "@/lib/server/onepass-auth";
import {
  findRegistration,
  storedRegistrationConfig,
} from "@/lib/server/registration";
import type { CheckInRequest } from "@/types/attendance";

function isSafeFirestoreId(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= 256 &&
    value !== "." &&
    value !== ".." &&
    !value.includes("/")
  );
}

export async function POST(request: NextRequest) {
  try {
    const body = await readJson<Partial<CheckInRequest>>(request);
    const eventId = typeof body.eventId === "string" ? body.eventId.trim() : "";
    const qrPayload =
      typeof body.qrPayload === "string" ? body.qrPayload : "";
    if (!eventId || eventId.length > 256 || body.method !== "QR_SCAN" || !qrPayload || qrPayload.length > 4096) {
      return NextResponse.json(
        {
          error: "invalid_request",
          message: "eventId, QR_SCAN method, and qrPayload are required",
        },
        { status: 422 },
      );
    }

    const operatorToken =
      request.headers.get("x-onepass-operator-token") ?? bearerToken(request);
    const operator = await requireOperator(operatorToken, eventId);

    const { firestore } = getFirebaseAdmin();
    const eventReference = firestore.doc(`events/${eventId}`);
    const eventSnapshot = await eventReference.get();
    if (!eventSnapshot.exists) throw notFound("Event not found");
    if (eventSnapshot.get("status") !== "OPEN") {
      throw conflict(
        "event_not_open",
        "This event is not accepting check-ins right now",
      );
    }
    const enabledModes = eventSnapshot.get("enabledModes");
    if (!Array.isArray(enabledModes) || !enabledModes.includes("QR_SCAN")) {
      throw conflict(
        "qr_checkin_disabled",
        "QR check-in is not enabled for this event",
      );
    }

    const verifierUrl =
      process.env.ONEPASS_QR_VERIFIER_URL?.trim() ||
      `${getOnePassIssuer()}/api/v1/verify/organizer`;

    let verification: Response;
    try {
      verification = await fetch(verifierUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${operatorToken}`,
        },
        body: JSON.stringify({
          qr_payload: qrPayload,
          event_id: eventId,
          check_in: true,
        }),
        cache: "no-store",
        ...fetchSignal(15_000),
      });
    } catch {
      throw upstreamError("OnePass QR verification could not be reached. Please try again.");
    }
    // The organizer endpoint reports ordinary verification misses as
    // HTTP 404 with `{verified:false}` — parse the body in every case so
    // scope failures (401/403) are distinguishable from a bad QR code.
    const verified = (await verification.json().catch(() => null)) as {
      verified?: boolean;
      valid?: boolean;
      member_id?: string;
      member_number?: string;
      sub?: string | number;
      name?: string;
      display_name?: string;
      verification_id?: string;
      verification_ref?: string;
      message?: string;
    } | null;

    if (verification.status === 401 || verification.status === 403) {
      throw upstreamError(
        "OnePass rejected the operator token for QR verification. Confirm the check-in user is signed in with the operator.access scope (approve it in the Developer Console, then sign out and back in).",
      );
    }

    const memberIdRaw =
      verified?.member_id ?? verified?.member_number ?? verified?.sub;
    const memberId =
      typeof memberIdRaw === "string" || typeof memberIdRaw === "number"
        ? String(memberIdRaw)
        : "";
    const isVerified =
      verification.ok && (verified?.verified === true || verified?.valid === true);
    if (!isVerified || !memberId) {
      return NextResponse.json(
        {
          error: "qr_verification_failed",
          message:
            verified?.message ?? "OnePass could not verify this active member",
        },
        { status: 422 },
      );
    }
    if (!isSafeFirestoreId(memberId)) {
      throw upstreamError("OnePass returned an invalid member identifier");
    }
    const verificationRef =
      verified.verification_id ?? verified.verification_ref ?? null;
    const displayName =
      typeof (verified.display_name ?? verified.name) === "string"
        ? String(verified.display_name ?? verified.name).slice(0, 80)
        : null;

    // Registration-gated events: only registered members may check in.
    // The ticket is the presentation surface; this is the enforcement.
    const registrationConfig = storedRegistrationConfig(
      eventSnapshot.get("registration"),
    );
    let matchedRegistration: Awaited<
      ReturnType<typeof findRegistration>
    > = null;
    if (registrationConfig.enabled) {
      matchedRegistration = await findRegistration(
        firestore,
        eventId,
        memberId,
      );
      if (!matchedRegistration || matchedRegistration.status !== "registered") {
        return NextResponse.json(
          {
            error: "not_registered",
            message:
              "This member is not registered for this event. Register first, then scan the event ticket.",
          },
          { status: 422 },
        );
      }
    }

    const attendanceReference = firestore.doc(
      `events/${eventId}/attendance/${memberId}`,
    );
    await firestore.runTransaction(async (transaction) => {
      if (matchedRegistration) {
        const freshRegistration = await transaction.get(
          matchedRegistration.ref,
        );
        if (
          !freshRegistration.exists ||
          freshRegistration.get("status") !== "registered"
        ) {
          throw new HttpError(
            422,
            "not_registered",
            "This member is not registered for this event. Register first, then scan the event ticket.",
          );
        }
      }
      const existing = await transaction.get(attendanceReference);
      if (existing.exists) {
        throw conflict(
          "already_checked_in",
          "This member is already checked in for the event",
        );
      }
      transaction.set(attendanceReference, {
        memberId,
        // Level-2 organizer data only: shortened display name when OnePass
        // returns it. Never store student IDs/contact data from scans.
        ...(displayName ? { verifiedDisplayName: displayName } : {}),
        method: "QR_SCAN",
        checkedInAt: new Date().toISOString(),
        verificationRef,
        operatorSubject: operator.sub,
        geoVerification: body.geoVerification ?? null,
      });
    });

    // Notifications never fail a completed check-in.
    await dispatchAttendanceNotification({
      dispatchId: `checkin-${eventId}-${memberId}`,
      title: "Member checked in",
      body: "A member check-in was accepted for an attendance event.",
      actionUrl: "/",
    });

    return NextResponse.json({
      status: "PRESENT",
      verificationRef,
      ...(displayName ? { displayName } : {}),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
