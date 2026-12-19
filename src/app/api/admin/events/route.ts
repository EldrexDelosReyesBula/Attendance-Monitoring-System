import { createHash } from "node:crypto";

import { NextRequest, NextResponse } from "next/server";

import type { DocumentReference } from "firebase-admin/firestore";

import { dispatchAttendanceNotification } from "@/lib/server/attendance-notifications";
import { pushDashboardMetrics } from "@/lib/server/dashboard-metrics";
import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import {
  badRequest,
  bearerToken,
  conflict,
  errorResponse,
  notFound,
  readJson,
} from "@/lib/server/http";
import { requireAdmin } from "@/lib/server/onepass-auth";
import {
  sanitizeAllowedUserIds,
  sanitizeEventVisibility,
  storedAllowedUserIds,
  storedEventVisibility,
} from "@/lib/server/event-visibility";
import { sanitizeEventOffers } from "@/lib/server/event-offers";
import { sanitizeRegistration } from "@/lib/server/registration";
import type {
  AttendanceEvent,
  CheckInMethod,
  EventStatus,
  EventVisibility,
} from "@/types/attendance";

const STATUSES: EventStatus[] = ["DRAFT", "SCHEDULED", "OPEN", "PAUSED", "CLOSED"];
const MODES: CheckInMethod[] = ["QR_SCAN", "URL_SELF_CHECKIN", "MANUAL_ADMIN"];
const PRIVATE_CACHE_CONTROL = "private, no-store";

function privateError(error: unknown) {
  const response = errorResponse(error);
  response.headers.set("cache-control", PRIVATE_CACHE_CONTROL);
  return response;
}

function cleanString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= maxLength ? trimmed : undefined;
}

function sanitizeSchedule(value: unknown): AttendanceEvent["schedule"] {
  const schedule: AttendanceEvent["schedule"] = {};
  if (!value || typeof value !== "object") return schedule;
  const source = value as Record<string, unknown>;
  for (const key of ["autoOpenAt", "onTimeCutoffAt", "autoCloseAt"] as const) {
    const cleaned = cleanString(source[key], 64);
    if (cleaned) schedule[key] = cleaned;
  }
  return schedule;
}

function sanitizeGeofence(value: unknown): NonNullable<AttendanceEvent["geofence"]> {
  if (!value || typeof value !== "object") return { enabled: false, mode: "STRICT" };
  const source = value as Record<string, unknown>;
  const latitude = typeof source.latitude === "number" && source.latitude >= -90 && source.latitude <= 90 ? source.latitude : undefined;
  const longitude = typeof source.longitude === "number" && source.longitude >= -180 && source.longitude <= 180 ? source.longitude : undefined;
  const radiusMeters = typeof source.radiusMeters === "number" && source.radiusMeters >= 10 && source.radiusMeters <= 10000 ? Math.round(source.radiusMeters) : undefined;
  return {
    enabled: source.enabled === true,
    zoneId: cleanString(source.zoneId, 128),
    mode: source.mode === "ADVISORY" ? "ADVISORY" : "STRICT",
    ...(latitude !== undefined ? { latitude } : {}),
    ...(longitude !== undefined ? { longitude } : {}),
    ...(radiusMeters !== undefined ? { radiusMeters } : {}),
  };
}

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(bearerToken(request));
    const { firestore } = getFirebaseAdmin();
    const snapshot = await firestore
      .collection("events")
      .orderBy("createdAt", "desc")
      .limit(100)
      .get();
    const events = await Promise.all(
      snapshot.docs.map(async (doc) => {
        let present = 0;
        try {
          // Aggregation count instead of loading every attendance document.
          const count = await doc.ref.collection("attendance").count().get();
          present = count.data().count;
        } catch {
          present = 0;
        }
        return { id: doc.id, present, ...doc.data() };
      }),
    );
    return NextResponse.json(
      { events },
      { headers: { "cache-control": PRIVATE_CACHE_CONTROL } },
    );
  } catch (error) {
    return privateError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const claims = await requireAdmin(bearerToken(request));
    const body = await readJson<
      Partial<AttendanceEvent> & { idempotencyKey?: unknown }
    >(request);
    // Client-generated per-attempt key: double-clicks / retries with the
    // same key create exactly one event (deterministic document id).
    const idempotencyKey =
      typeof body.idempotencyKey === "string" &&
      /^[A-Za-z0-9_-]{8,128}$/.test(body.idempotencyKey)
        ? body.idempotencyKey
        : null;

    const title = cleanString(body.title, 200);
    const venue = cleanString(body.venue, 300);
    const enabledModes = Array.isArray(body.enabledModes)
      ? [...new Set(body.enabledModes.filter((mode) => MODES.includes(mode)))]
      : [];
    if (!title || !venue || enabledModes.length === 0) {
      return NextResponse.json(
        {
          error: "invalid_request",
          message:
            "title, venue, and at least one valid enabledModes entry (QR_SCAN, URL_SELF_CHECKIN, MANUAL_ADMIN) are required",
        },
        { status: 422 },
      );
    }

    const registration = sanitizeRegistration(body.registration);
    const offers =
      body.offers === undefined ? [] : sanitizeEventOffers(body.offers);
    const visibility = sanitizeEventVisibility(body.visibility ?? "public");
    const requestedUserIds = sanitizeAllowedUserIds(body.allowedUserIds ?? []);
    const allowedUserIds =
      visibility === "private" ? requestedUserIds : [];
    if (visibility === "private" && allowedUserIds.length === 0) {
      throw badRequest(
        "invalid_allowlist",
        "Private events require at least one allowed OnePass user ID",
      );
    }

    const { firestore } = getFirebaseAdmin();
    const event: Omit<AttendanceEvent, "id"> = {
      title,
      venue,
      status: "DRAFT",
      enabledModes,
      visibility,
      allowedUserIds,
      offers,
      schedule: sanitizeSchedule(body.schedule),
      geofence: sanitizeGeofence(body.geofence),
      ...(registration ? { registration, registrationCount: 0 } : {}),
      createdByAdminId: String(claims.sub),
      createdAt: new Date().toISOString(),
    };

    let reference: DocumentReference;
    let created = true;
    const auditReference = firestore.collection("auditLogs").doc();
    const createdAt = new Date().toISOString();
    if (idempotencyKey) {
      const deterministicId = `evt_${createHash("sha256")
        .update(`${claims.sub}:${idempotencyKey}`)
        .digest("hex")
        .slice(0, 24)}`;
      reference = firestore.collection("events").doc(deterministicId);
      created = await firestore.runTransaction(async (transaction) => {
        const existing = await transaction.get(reference);
        if (existing.exists) return false;
        transaction.set(reference, event);
        transaction.create(auditReference, {
          action: "event.created",
          actorId: String(claims.sub),
          actorRole: "admin",
          targetType: "event",
          targetId: reference.id,
          details: { visibility, allowedUserIds, offers },
          createdAt,
        });
        return true;
      });
      if (!created) {
        const existing = await reference.get();
        return NextResponse.json(
          { id: reference.id, present: 0, deduplicated: true, ...existing.data() },
          { status: 200 },
        );
      }
    } else {
      reference = firestore.collection("events").doc();
      const batch = firestore.batch();
      batch.create(reference, event);
      batch.create(auditReference, {
        action: "event.created",
        actorId: String(claims.sub),
        actorRole: "admin",
        targetType: "event",
        targetId: reference.id,
        details: { visibility, allowedUserIds, offers },
        createdAt,
      });
      await batch.commit();
    }

    // Notifications never fail the operation that triggered them.
    await dispatchAttendanceNotification({
      dispatchId: `event-created-${reference.id}`,
      title: "Attendance event created",
      body: `${event.title} was created for ${event.venue}.`,
      actionUrl: "/",
    });
    // Keep the OnePass CardShell card + health widget current.
    await pushDashboardMetrics(firestore).catch(() => undefined);

    return NextResponse.json({ id: reference.id, present: 0, ...event }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const actor = await requireAdmin(bearerToken(request));
    const body = await readJson<{
      id?: unknown;
      status?: unknown;
      registration?: unknown;
      visibility?: unknown;
      allowedUserIds?: unknown;
      offers?: unknown;
    }>(request);
    const id = cleanString(body.id, 256);
    const status = STATUSES.includes(body.status as EventStatus)
      ? (body.status as EventStatus)
      : undefined;
    const registration = sanitizeRegistration(body.registration);
    const offers =
      body.offers === undefined ? undefined : sanitizeEventOffers(body.offers);
    const accessRequested =
      body.visibility !== undefined || body.allowedUserIds !== undefined;
    if (!id || (!status && !registration && !accessRequested && !offers)) {
      throw badRequest(
        "invalid_request",
        "id plus a valid status and/or registration config are required",
      );
    }

    const { firestore } = getFirebaseAdmin();
    const reference = firestore.collection("events").doc(id);
    const current = await reference.get();
    if (!current.exists) throw notFound("Event not found");

    let accessUpdate: {
      visibility?: EventVisibility;
      allowedUserIds?: string[];
    } = {};
    if (accessRequested) {
      const currentData = current.data() ?? {};
      const visibility =
        body.visibility === undefined
          ? storedEventVisibility(currentData.visibility)
          : sanitizeEventVisibility(body.visibility);
      const requestedUserIds =
        body.allowedUserIds === undefined
          ? storedAllowedUserIds(currentData.allowedUserIds)
          : sanitizeAllowedUserIds(body.allowedUserIds);
      const allowedUserIds =
        visibility === "private" ? requestedUserIds : [];
      if (visibility === "private" && allowedUserIds.length === 0) {
        throw badRequest(
          "invalid_allowlist",
          "Private events require at least one allowed OnePass user ID",
        );
      }
      accessUpdate = { visibility, allowedUserIds };
    }

    const updatedAt = new Date().toISOString();
    const updates = {
      ...(status ? { status } : {}),
      // Replacing the whole config; preserve the maintained counter.
      ...(registration
        ? {
            registration,
            registrationCount:
              typeof current.get("registrationCount") === "number"
                ? current.get("registrationCount")
                : 0,
          }
        : {}),
      ...accessUpdate,
      ...(offers ? { offers } : {}),
      updatedAt,
    };
    const batch = firestore.batch();
    const auditReference = firestore.collection("auditLogs").doc();
    batch.update(reference, updates);
    batch.create(auditReference, {
      action: "event.updated",
      actorId: String(actor.sub),
      actorRole: "admin",
      targetType: "event",
      targetId: id,
      details: updates,
      createdAt: updatedAt,
    });
    await batch.commit();

    const updatedVisibility =
      accessUpdate.visibility ??
      storedEventVisibility(current.get("visibility"));
    if (status === "OPEN" && current.get("status") !== "OPEN") {
      if (updatedVisibility !== "private") {
        // Broadcast only when the event is visible to the full audience.
        await dispatchAttendanceNotification({
          dispatchId: `event-opened-${id}-${new Date().toISOString().slice(0, 16)}`,
          audience: "all_members",
          title: "An event is now open",
          body: `${String(current.get("title") ?? "An attendance event")} at ${String(current.get("venue") ?? "TBA")} is accepting check-ins. Show your pass at the gate.`,
          actionUrl: "/?view=pass",
          actionLabel: "Show my pass",
        });
      }
      await pushDashboardMetrics(firestore).catch(() => undefined);
    }
    return NextResponse.json({
      id,
      ...(status ? { status } : {}),
      ...(registration ? { registration } : {}),
      ...accessUpdate,
      ...(offers ? { offers } : {}),
    });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Delete an event and its attendance records (admin only, explicit UI confirm). */
export async function DELETE(request: NextRequest) {
  try {
    const actor = await requireAdmin(bearerToken(request));
    const id = cleanString(request.nextUrl.searchParams.get("id"), 256);
    if (!id) throw badRequest("invalid_request", "id query parameter is required");

    const { firestore } = getFirebaseAdmin();
    const reference = firestore.collection("events").doc(id);
    const current = await reference.get();
    if (!current.exists) throw notFound("Event not found");
    if (current.get("status") === "OPEN") {
      throw conflict(
        "event_open",
        "Close the event (set PAUSED or CLOSED) before deleting it.",
      );
    }

    const attendance = await reference.collection("attendance").get();
    const registrations = await reference.collection("registrations").get();
    const offerRedemptions = await reference.collection("offerRedemptions").get();
    const banner = await firestore.collection("event_banners").doc(id).get();
    const children = [
      ...attendance.docs,
      ...registrations.docs,
      ...offerRedemptions.docs,
      ...(banner.exists ? [banner] : []),
    ];
    for (let i = 0; i < children.length; i += 400) {
      const batch = firestore.batch();
      children.slice(i, i + 400).forEach((doc) => batch.delete(doc.ref));
      if (i + 400 >= children.length) {
        batch.delete(reference);
        if (banner.exists) {
          batch.create(firestore.collection("auditLogs").doc(), {
            action: "event_banner.deleted_with_event",
            actorId: String(actor.sub),
            actorRole: "admin",
            targetType: "event_banner",
            targetId: id,
            createdAt: new Date().toISOString(),
          });
        }
      }
      await batch.commit();
    }
    if (children.length === 0) await reference.delete();

    return NextResponse.json({
      ok: true,
      id,
      deletedAttendance: attendance.size,
      deletedRegistrations: registrations.size,
      deletedOfferRedemptions: offerRedemptions.size,
      deletedBanner: banner.exists,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
