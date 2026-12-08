import { NextRequest, NextResponse } from "next/server";

import { errorResponse } from "@/lib/server/http";
import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import { requireAdmin } from "@/lib/server/onepass-auth";
import type { AttendanceEvent } from "@/types/attendance";

function bearer(request: NextRequest) {
  return request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? request.cookies.get("onepass_access_token")?.value ?? null;
}

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(bearer(request));
    const { firestore } = getFirebaseAdmin();
    const snapshot = await firestore.collection("events").orderBy("createdAt", "desc").limit(100).get();
    return NextResponse.json({ events: snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })) });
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
    return NextResponse.json({ id: reference.id, ...event }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
