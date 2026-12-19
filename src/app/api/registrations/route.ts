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
import { assertEventVisibleToUser } from "@/lib/server/event-visibility";
import {
  offerRedemptionId,
  storedEventOffers,
} from "@/lib/server/event-offers";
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
    const event = await firestore.doc(`events/${eventId}`).get();
    if (!event.exists) throw notFound("Event not found");
    assertEventVisibleToUser(event.data() ?? {}, claims);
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
      offerIds: Array.isArray(snap.get("offerIds"))
        ? snap.get("offerIds").filter((id: unknown): id is string => typeof id === "string")
        : [],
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
    const body = await readJson<{ eventId?: unknown; offerIds?: unknown }>(request);
    const eventId = eventIdFrom(body.eventId);
    const memberId = String(claims.sub);
    const requestedOfferIds = Array.isArray(body.offerIds)
      ? body.offerIds
      : body.offerIds === undefined
        ? []
        : null;
    if (
      requestedOfferIds === null ||
      requestedOfferIds.length > 20 ||
      requestedOfferIds.some(
        (id) => typeof id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(id),
      ) ||
      new Set(requestedOfferIds).size !== requestedOfferIds.length
    ) {
      throw badRequest("invalid_offers", "Selected offers are invalid");
    }
    const selectedOfferIds = requestedOfferIds.filter(
      (id): id is string => typeof id === "string",
    );

    const { firestore } = getFirebaseAdmin();
    const eventReference = firestore.doc(`events/${eventId}`);
    const eventSnapshot = await eventReference.get();
    if (!eventSnapshot.exists) throw notFound("Event not found");
    assertEventVisibleToUser(eventSnapshot.data() ?? {}, claims);
    if (eventSnapshot.get("status") === "CLOSED") {
      throw conflict("event_closed", "Registration is unavailable because this event is closed");
    }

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
      assertEventVisibleToUser(freshEvent.data() ?? {}, claims);
      if (freshEvent.get("status") === "CLOSED") {
        throw conflict(
          "event_closed",
          "Registration is unavailable because this event is closed",
        );
      }
      const freshConfig = storedRegistrationConfig(
        freshEvent.get("registration"),
      );
      const freshState = registrationState(freshConfig);
      if (freshState !== "open") throw stateError(freshState, freshConfig.opensAt);
      if (existing.exists && existing.get("status") === "registered") {
        return {
          status: "already_registered" as const,
          offerIds: Array.isArray(existing.get("offerIds"))
            ? existing.get("offerIds").filter((id: unknown): id is string => typeof id === "string")
            : [],
        };
      }
      const offers = storedEventOffers(freshEvent.get("offers"));
      const offersById = new Map(offers.map((offer) => [offer.id, offer]));
      for (const offerId of selectedOfferIds) {
        const offer = offersById.get(offerId);
        if (
          !offer ||
          offer.status !== "OPEN" ||
          (offer.expiresAt !== undefined && Date.now() >= Date.parse(offer.expiresAt))
        ) {
          throw conflict(
            "offer_unavailable",
            "One or more selected offers are no longer available",
          );
        }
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
        section:
          typeof claims.section === "string" ? claims.section : null,
        status: "registered",
        offerIds: selectedOfferIds,
        phase: freshConfig.label ?? null,
        registeredAt: now,
        updatedAt: now,
      });
      transaction.update(eventReference, {
        registrationCount: count + 1,
        updatedAt: now,
      });
      return { status: "registered" as const, offerIds: selectedOfferIds };
    });

    return NextResponse.json(
      {
        registered: true,
        alreadyRegistered: outcome.status === "already_registered",
        eventId,
        offerIds: outcome.offerIds,
        phase: config.label ?? null,
      },
      { status: outcome.status === "already_registered" ? 200 : 201 },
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
      const rawOfferIds = existing.get("offerIds");
      const offerIds: string[] = Array.isArray(rawOfferIds)
        ? rawOfferIds.filter((id: unknown): id is string => typeof id === "string")
        : [];
      const redemptionSnapshots = await Promise.all(
        offerIds.map((offerId) =>
          transaction.get(
            eventReference
              .collection("offerRedemptions")
              .doc(offerRedemptionId(offerId, memberId)),
          ),
        ),
      );
      if (redemptionSnapshots.some((snapshot) => snapshot.exists)) {
        throw conflict(
          "offer_already_redeemed",
          "This ticket cannot be cancelled after an included offer has been redeemed",
        );
      }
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
