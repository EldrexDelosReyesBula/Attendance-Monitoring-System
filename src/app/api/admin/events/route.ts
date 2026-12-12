import { NextRequest, NextResponse } from "next/server";

import { dispatchAttendanceNotification } from "@/lib/server/attendance-notifications";
import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import {
  badRequest,
  bearerToken,
  errorResponse,
  notFound,
  readJson,
} from "@/lib/server/http";
import { requireAdmin } from "@/lib/server/onepass-auth";
import type { AttendanceEvent, CheckInMethod, EventStatus } from "@/types/attendance";

const STATUSES: EventStatus[] = ["DRAFT", "SCHEDULED", "OPEN", "PAUSED", "CLOSED"];
const MODES: CheckInMethod[] = ["QR_SCAN", "URL_SELF_CHECKIN", "MANUAL_ADMIN"];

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
  return {
    enabled: source.enabled === true,
    zoneId: cleanString(source.zoneId, 128),
    mode: source.mode === "ADVISORY" ? "ADVISORY" : "STRICT",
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
    return NextResponse.json({ events });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const claims = await requireAdmin(bearerToken(request));
    const body = await readJson<Partial<AttendanceEvent>>(request);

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

    const { firestore } = getFirebaseAdmin();
    const event: Omit<AttendanceEvent, "id"> = {
      title,
      venue,
      status: "DRAFT",
      enabledModes,
      schedule: sanitizeSchedule(body.schedule),
      geofence: sanitizeGeofence(body.geofence),
      createdByAdminId: String(claims.sub),
      createdAt: new Date().toISOString(),
    };
    const reference = await firestore.collection("events").add(event);

    // Notifications never fail the operation that triggered them.
    await dispatchAttendanceNotification({
      dispatchId: `event-created-${reference.id}`,
      title: "Attendance event created",
      body: `${event.title} was created for ${event.venue}.`,
      actionUrl: "/",
    });

    return NextResponse.json({ id: reference.id, present: 0, ...event }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    await requireAdmin(bearerToken(request));
    const body = await readJson<{ id?: unknown; status?: unknown }>(request);
    const id = cleanString(body.id, 256);
    const status = STATUSES.includes(body.status as EventStatus)
      ? (body.status as EventStatus)
      : undefined;
    if (!id || !status) {
      throw badRequest("invalid_request", "id and a valid status are required");
    }

    const { firestore } = getFirebaseAdmin();
    const reference = firestore.collection("events").doc(id);
    const current = await reference.get();
    if (!current.exists) throw notFound("Event not found");

    await reference.update({ status, updatedAt: new Date().toISOString() });

    if (status === "OPEN" && current.get("status") !== "OPEN") {
      await dispatchAttendanceNotification({
        dispatchId: `event-opened-${id}`,
        title: "Attendance event is open",
        body: `${String(current.get("title") ?? "An attendance event")} is now accepting check-ins.`,
        actionUrl: "/",
      });
    }
    return NextResponse.json({ id, status });
  } catch (error) {
    return errorResponse(error);
  }
}
