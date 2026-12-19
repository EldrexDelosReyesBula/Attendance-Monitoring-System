import { connection, NextRequest, NextResponse } from "next/server";

import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import {
  bearerToken,
  errorResponse,
  notFound,
  unauthorized,
} from "@/lib/server/http";
import {
  assertEventVisibleToUser,
} from "@/lib/server/event-visibility";
import {
  fetchOperatorAccess,
  hasCheckinPermission,
  isAdminClaims,
  verifyOnePassToken,
} from "@/lib/server/onepass-auth";
import { isSafeEventId } from "@/lib/server/registration";

const PRIVATE_CACHE_CONTROL = "private, no-store";

function isActiveOperator(access: Awaited<ReturnType<typeof fetchOperatorAccess>>) {
  if (!access.active || !hasCheckinPermission(access.permissions)) return false;
  const now = Date.now();
  if (access.startsAt) {
    const startsAt = Date.parse(access.startsAt);
    if (!Number.isFinite(startsAt) || now < startsAt) return false;
  }
  if (access.expiresAt) {
    const expiresAt = Date.parse(access.expiresAt);
    if (!Number.isFinite(expiresAt) || now >= expiresAt) return false;
  }
  return true;
}

function isoDate(value: unknown): string | null {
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

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ eventId: string }> },
) {
  await connection();
  try {
    const token = bearerToken(request);
    if (!token) throw unauthorized("OnePass sign-in is required");
    const { eventId } = await params;
    if (!isSafeEventId(eventId)) throw notFound("Event not found");

    const claims = await verifyOnePassToken(token);
    const admin = isAdminClaims(claims);
    const { firestore } = getFirebaseAdmin();
    const eventReference = firestore.collection("events").doc(eventId);
    const eventSnapshot = await eventReference.get();
    if (!eventSnapshot.exists) throw notFound("Event not found");
    const data = eventSnapshot.data() ?? {};

    if (!admin) {
      if (data.status === "DRAFT") throw notFound("Event not found");
      assertEventVisibleToUser(data, claims);
    }

    const operatorAccess = admin
      ? null
      : await fetchOperatorAccess(token, eventId);
    const canManage = admin || (operatorAccess !== null && isActiveOperator(operatorAccess));
    const schedule =
      data.schedule && typeof data.schedule === "object"
        ? (data.schedule as Record<string, unknown>)
        : {};
    const registration =
      data.registration && typeof data.registration === "object"
        ? (data.registration as Record<string, unknown>)
        : null;
    const event = {
      id: eventId,
      title: typeof data.title === "string" ? data.title : "Untitled event",
      description: typeof data.description === "string" ? data.description : "",
      venue: typeof data.venue === "string" ? data.venue : "",
      status: typeof data.status === "string" ? data.status : "UNKNOWN",
      startsAt:
        typeof schedule.autoOpenAt === "string" ? schedule.autoOpenAt : null,
      enabledModes: Array.isArray(data.enabledModes)
        ? data.enabledModes.filter(
            (mode): mode is string => typeof mode === "string",
          )
        : [],
      registration: registration
        ? {
            enabled: registration.enabled === true,
            label:
              typeof registration.label === "string"
                ? registration.label
                : null,
            opensAt:
              typeof registration.opensAt === "string"
                ? registration.opensAt
                : null,
            closesAt:
              typeof registration.closesAt === "string"
                ? registration.closesAt
                : null,
          }
        : null,
    };

    let attendance: {
      count: number;
      participants: Array<{
        displayName: string;
        checkedInAt: string | null;
        method: string;
      }>;
    } | null = null;
    if (canManage) {
      const attendanceCollection = eventReference.collection("attendance");
      const [countSnapshot, participantSnapshot] = await Promise.all([
        attendanceCollection.count().get(),
        attendanceCollection.orderBy("checkedInAt", "desc").limit(100).get(),
      ]);
      attendance = {
        count: countSnapshot.data().count,
        participants: participantSnapshot.docs.map((document) => {
          const participant = document.data();
          return {
            displayName:
              typeof participant.verifiedDisplayName === "string"
                ? participant.verifiedDisplayName.slice(0, 80)
                : "Verified OnePass member",
            checkedInAt: isoDate(participant.checkedInAt),
            method:
              typeof participant.method === "string"
                ? participant.method
                : "Unknown",
          };
        }),
      };
    }

    return NextResponse.json(
      { event, canManage, attendance },
      { headers: { "cache-control": PRIVATE_CACHE_CONTROL } },
    );
  } catch (error) {
    const response = errorResponse(error);
    response.headers.set("cache-control", PRIVATE_CACHE_CONTROL);
    return response;
  }
}
