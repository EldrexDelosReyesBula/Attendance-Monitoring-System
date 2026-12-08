import { NextRequest, NextResponse } from "next/server";

import { dispatchAttendanceNotification } from "@/lib/server/attendance-notifications";
import { getFirebaseAdmin } from "@/lib/server/firebase-admin";

function authorized(request: NextRequest) {
  const expected = process.env.CRON_SECRET;
  return Boolean(expected && request.headers.get("authorization") === `Bearer ${expected}`);
}

export async function GET(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { firestore } = getFirebaseAdmin();
  const snapshot = await firestore.collection("events").where("status", "==", "OPEN").limit(100).get();
  const results = await Promise.all(snapshot.docs.map(async (event) => dispatchAttendanceNotification({
    dispatchId: `event-opened-${event.id}`,
    title: "Attendance event is open",
    body: `${String(event.get("title") ?? "An attendance event")} is accepting check-ins.`,
    actionUrl: "/",
  })));

  return NextResponse.json({ processed: results.length, sent: results.filter((result) => result === "sent").length });
}
