import { connection, NextRequest, NextResponse } from "next/server";

import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import {
  badRequest,
  bearerToken,
  conflict,
  errorResponse,
  notFound,
  readJson,
  unauthorized,
} from "@/lib/server/http";
import { verifyOnePassToken } from "@/lib/server/onepass-auth";
import {
  isSafeEventId,
  registrationState,
  storedRegistrationConfig,
} from "@/lib/server/registration";

async function requireClaims(request: NextRequest) {
  const token = bearerToken(request);
  if (!token) throw unauthorized("OnePass sign-in is required");
  return verifyOnePassToken(token);
}

function eventIdFrom(value: unknown): string {
  const id = typeof value === "string" ? value.trim() : "";
  if (!isSafeEventId(id)) {
    throw badRequest("invalid_request", "A valid eventId is required");
  }
  return id;
}

function stateError(
  state: ReturnType<typeof registrationState>,
  opensAt?: string,
) {
  if (state === "disabled") {
    return conflict(
      "registration_not_enabled",
      "Registration is not enabled for this event",
    );
  }
  if (state === "upcoming") {
    return conflict(
      "registration_not_open",
      opensAt
        ? `Registration opens on ${new Date(opensAt).toLocaleString()}`
        : "Registration has not opened yet",
    );
  }
  return conflict("registration_closed", "Registration for this event is closed");
}

/** GET ?eventId=… → the signed-in member's own registration for an event. */
export async function GET(request: NextRequest) {
  await connection();
  try {
    const claims = await requireClaims(request);
    const eventId = eventIdFrom(request.nextUrl.searchParams.get("eventId"));
    const { firestore } = getFirebaseAdmin();
    const snap = await firestore
      .doc(`events/${eventId}/registrations/${String(claims.sub)}`)
      .get();
    if (!snap.exists || snap.get("status") !== "registered") {
      return NextResponse.json({ registered: false, eventId });
    }
    return NextResponse.json({
      registered: true,
      eventId,
      phase: typeof snap.get("phase") === "string" ? snap.get("phase") : null,
      registeredAt: snap.get("registeredAt") ?? null,
    });
  } catch (error) {
    return errorResponse(error);
  }
}

/** POST {eventId} → register the signed-in member for an event. Idempotent. */
export async function POST(request: NextRequest) {
  try {
    const claims = await requireClaims(request);
    const body = await readJson<{ eventId?: unknown }>(request);
    const eventId = eventIdFrom(body.eventId);
    const memberId = String(claims.sub);

    const { firestore } = getFirebaseAdmin();
    const eventReference = firestore.doc(`events/${eventId}`);
    const eventSnapshot = await eventReference.get();
    if (!eventSnapshot.exists) throw notFound("Event not found");

    const config = storedRegistrationConfig(eventSnapshot.get("registration"));
    const state = registrationState(config);
    if (state !== "open") throw stateError(state, config.opensAt);

    const registrationReference = firestore.doc(
      `events/${eventId}/registrations/${memberId}`,
    );
    const now = new Date().toISOString();

    const outcome = await firestore.runTransaction(async (transaction) => {
      const [freshEvent, existing] = await Promise.all([
        transaction.get(eventReference),
        transaction.get(registrationReference),
      ]);
      if (!freshEvent.exists) throw notFound("Event not found");
      const freshConfig = storedRegistrationConfig(
        freshEvent.get("registration"),
      );
      const freshState = registrationState(freshConfig);
      if (freshState !== "open") throw stateError(freshState, freshConfig.opensAt);
      if (existing.exists && existing.get("status") === "registered") {
        return "already_registered" as const;
      }

      const count =
        typeof freshEvent.get("registrationCount") === "number"
          ? (freshEvent.get("registrationCount") as number)
          : 0;
      if (
        typeof freshConfig.capacity === "number" &&
        count >= freshConfig.capacity
      ) {
        throw conflict(
          "registration_full",
          "This event's registration phase is full",
        );
      }

      transaction.set(registrationReference, {
        memberId,
        name: typeof claims.name === "string" ? claims.name : null,
        email: typeof claims.email === "string" ? claims.email : null,
        memberNumber:
          typeof claims.member_number === "string"
            ? claims.member_number
            : null,
        studentId:
          typeof claims.student_id === "string" ? claims.student_id : null,
        status: "registered",
        phase: freshConfig.label ?? null,
        registeredAt: now,
        updatedAt: now,
      });
      transaction.update(eventReference, {
        registrationCount: count + 1,
        updatedAt: now,
      });
      return "registered" as const;
    });

    return NextResponse.json(
      {
        registered: true,
        alreadyRegistered: outcome === "already_registered",
        eventId,
        phase: config.label ?? null,
      },
      { status: outcome === "already_registered" ? 200 : 201 },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/** DELETE ?eventId=… → cancel the signed-in member's registration. */
export async function DELETE(request: NextRequest) {
  try {
    const claims = await requireClaims(request);
    const eventId = eventIdFrom(request.nextUrl.searchParams.get("eventId"));
    const memberId = String(claims.sub);

    const { firestore } = getFirebaseAdmin();
    const eventReference = firestore.doc(`events/${eventId}`);
    const registrationReference = firestore.doc(
      `events/${eventId}/registrations/${memberId}`,
    );
    const now = new Date().toISOString();

    await firestore.runTransaction(async (transaction) => {
      const [event, existing] = await Promise.all([
        transaction.get(eventReference),
        transaction.get(registrationReference),
      ]);
      if (!existing.exists || existing.get("status") !== "registered") return;
      transaction.update(registrationReference, {
        status: "cancelled",
        cancelledAt: now,
        updatedAt: now,
      });
      if (event.exists) {
        const count =
          typeof event.get("registrationCount") === "number"
            ? (event.get("registrationCount") as number)
            : 0;
        transaction.update(eventReference, {
          registrationCount: Math.max(0, count - 1),
          updatedAt: now,
        });
      }
    });

    return NextResponse.json({ registered: false, eventId });
  } catch (error) {
    return errorResponse(error);
  }
}
