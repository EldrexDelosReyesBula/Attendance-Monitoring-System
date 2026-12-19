import { FieldPath } from "firebase-admin/firestore";
import { connection, NextRequest, NextResponse } from "next/server";

import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import {
  badRequest,
  bearerToken,
  conflict,
  errorResponse,
  notFound,
} from "@/lib/server/http";
import { requireAdmin } from "@/lib/server/onepass-auth";
import { isSafeEventId } from "@/lib/server/registration";

type AttendanceRecord = {
  memberId: string;
  name: string;
  studentId: string;
  section: string;
  offer: string;
  checkedInAt: string | null;
  method: string;
  status: "PRESENT";
};

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function toIso(value: unknown): string | null {
  if (typeof value === "string") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
  if (
    value &&
    typeof value === "object" &&
    "toDate" in value &&
    typeof value.toDate === "function"
  ) {
    const parsed = (value as { toDate: () => Date }).toDate();
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
  return null;
}

function chunks<T>(values: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}

export async function GET(request: NextRequest) {
  await connection();
  try {
    const actor = await requireAdmin(bearerToken(request));
    const eventId = request.nextUrl.searchParams.get("eventId")?.trim() ?? "";
    const preview = request.nextUrl.searchParams.get("preview") === "1";
    if (!isSafeEventId(eventId)) {
      throw badRequest("invalid_request", "A valid eventId is required");
    }

    const { firestore } = getFirebaseAdmin();
    const eventReference = firestore.doc(`events/${eventId}`);
    const event = await eventReference.get();
    if (!event.exists) throw notFound("Event not found");
    if (event.get("status") !== "CLOSED" && !preview) {
      throw conflict(
        "event_not_closed",
        "Official attendance reports are available after the event is closed. Use draft preview to inspect an open event.",
      );
    }

    const attendanceSnapshot = await eventReference
      .collection("attendance")
      .get();
    const memberIds = attendanceSnapshot.docs.map((document) => document.id);
    const registrationCollection = eventReference.collection("registrations");
    const idChunks = chunks(memberIds, 30);
    const [byId, byMemberNumber, headerSettings] = await Promise.all([
      Promise.all(
        idChunks.map((ids) =>
          registrationCollection
            .where(FieldPath.documentId(), "in", ids)
            .get(),
        ),
      ),
      Promise.all(
        idChunks.map((ids) =>
          registrationCollection.where("memberNumber", "in", ids).get(),
        ),
      ),
      firestore.doc("printSettings/attendance").get(),
    ]);

    const registrations = new Map<string, Record<string, unknown>>();
    for (const snapshot of [...byId, ...byMemberNumber]) {
      for (const document of snapshot.docs) {
        const data = document.data();
        registrations.set(document.id, data);
        const memberNumber = asString(data.memberNumber);
        if (memberNumber) registrations.set(memberNumber, data);
      }
    }

    const rows: AttendanceRecord[] = attendanceSnapshot.docs
      .map((document) => {
        const attendance = document.data();
        const registration = registrations.get(document.id);
        const checkedInAt = toIso(attendance.checkedInAt);
        return {
          memberId: document.id,
          name:
            asString(registration?.name) ??
            asString(attendance.verifiedDisplayName) ??
            document.id,
          studentId:
            asString(registration?.studentId) ??
            asString(registration?.memberNumber) ??
            document.id,
          section: asString(registration?.section) ?? "—",
          offer: asString(attendance.offer) ?? "—",
          checkedInAt,
          method: asString(attendance.method) ?? "Unknown",
          status: "PRESENT" as const,
        };
      })
      .sort((left, right) =>
        (left.checkedInAt ?? "").localeCompare(right.checkedInAt ?? ""),
      );

    const storedHeaderId = headerSettings.get("activeHeaderId");
    const activeHeaderId =
      typeof storedHeaderId === "string" && !storedHeaderId.includes("/")
        ? storedHeaderId
        : null;
    const headerDocument =
      typeof activeHeaderId === "string"
        ? await firestore.doc(`printHeaders/${activeHeaderId}`).get()
        : null;
    const headerData = headerDocument?.data();
    const schedule = event.get("schedule");
    const generatedAt = new Date().toISOString();
    const reportId = `ATT-${eventId}-${generatedAt.slice(0, 10).replaceAll("-", "")}`;

    return NextResponse.json(
      {
        reportId,
        generatedAt,
        generatedBy: asString(actor.name) ?? `OnePass ID ${actor.sub}`,
        generatedByRole: "Admin",
        event: {
          id: eventId,
          title: asString(event.get("title")) ?? "Untitled event",
          venue: asString(event.get("venue")) ?? "Venue not recorded",
          status: asString(event.get("status")) ?? "UNKNOWN",
          createdAt: toIso(event.get("createdAt")),
          schedule:
            schedule && typeof schedule === "object"
              ? schedule
              : {},
        },
        header: headerDocument?.exists
          ? {
              id: headerDocument.id,
              name: asString(headerData?.name) ?? "Print header",
              imageUrl: asString(headerData?.imageUrl),
              bgType: asString(headerData?.bgType) ?? "white",
            }
          : null,
        isDraftPreview: event.get("status") !== "CLOSED",
        rows,
        totalPresent: rows.length,
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
