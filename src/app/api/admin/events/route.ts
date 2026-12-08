import { NextRequest, NextResponse } from "next/server";

import { errorResponse } from "@/lib/server/http";
import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import { requireAdmin } from "@/lib/server/onepass-auth";
import { dispatchAttendanceNotification } from "@/lib/server/attendance-notifications";
import type { AttendanceEvent } from "@/types/attendance";

function bearer(request: NextRequest) {
  return request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? request.cookies.get("onepass_access_token")?.value ?? null;
}

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(bearer(request));
    const { firestore } = getFirebaseAdmin();
    const snapshot = await firestore.collection("events").orderBy("createdAt", "desc").limit(100).get();
    const events = await Promise.all(snapshot.docs.map(async (doc) => {
      const attendance = await doc.ref.collection("attendance").get();
      return { id: doc.id, present: attendance.size, ...doc.data() };
    }));
    return NextResponse.json({ events });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const claims = await requireAdmin(bearer(request));
    const body = (await request.json()) as Partial<AttendanceEvent>;
    if (!body.title || !body.venue || !body.enabledModes?.length) {
      return NextResponse.json({ error: "invalid_request", message: "title, venue, and enabledModes are required" }, { status: 422 });
    }

    const { firestore } = getFirebaseAdmin();
    const event: Omit<AttendanceEvent, "id"> = {
      title: body.title.trim(),
      venue: body.venue.trim(),
      status: "DRAFT",
      enabledModes: body.enabledModes,
      schedule: body.schedule ?? {},
      geofence: body.geofence ?? { enabled: false, mode: "STRICT" },
      createdByAdminId: String(claims.sub),
      createdAt: new Date().toISOString(),
    };
    const reference = await firestore.collection("events").add(event);
    await dispatchAttendanceNotification({
      dispatchId: `event-created-${reference.id}`,
      title: "Attendance event created",
      body: `${event.title} was created for ${event.venue}.`,
      actionUrl: "/",
    });
    return NextResponse.json({ id: reference.id, ...event }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    await requireAdmin(bearer(request));
    const body = (await request.json()) as { id?: string; status?: AttendanceEvent["status"] };
    const statuses: AttendanceEvent["status"][] = ["DRAFT", "SCHEDULED", "OPEN", "PAUSED", "CLOSED"];
    if (!body.id || !body.status || !statuses.includes(body.status)) {
      return NextResponse.json({ error: "invalid_request", message: "id and a valid status are required" }, { status: 422 });
    }

    const { firestore } = getFirebaseAdmin();
    const reference = firestore.collection("events").doc(body.id);
    const current = await reference.get();
    await reference.update({ status: body.status, updatedAt: new Date().toISOString() });
    if (body.status === "OPEN" && current.get("status") !== "OPEN") {
      await dispatchAttendanceNotification({
        dispatchId: `event-opened-${body.id}`,
        title: "Attendance event is open",
        body: `${String(current.get("title") ?? "An attendance event")} is now accepting check-ins.`,
        actionUrl: "/",
      });
    }
    return NextResponse.json({ id: body.id, status: body.status });
  } catch (error) {
    return errorResponse(error);
  }
}
