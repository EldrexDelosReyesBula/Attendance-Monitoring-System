import type { CheckInMethod } from "@/types/attendance";
import { conflict, notFound } from "@/lib/server/http";

type EventSnapshot = {
  exists: boolean;
  get(field: string): unknown;
};

const MODE_ERRORS: Record<CheckInMethod, { code: string; message: string }> = {
  QR_SCAN: {
    code: "qr_checkin_disabled",
    message: "QR check-in is not enabled for this event",
  },
  URL_SELF_CHECKIN: {
    code: "self_checkin_disabled",
    message: "URL self check-in is not enabled for this event",
  },
  MANUAL_ADMIN: {
    code: "manual_checkin_disabled",
    message: "Manual admin check-in is not enabled for this event",
  },
};

export function assertEventAcceptsCheckIn(
  event: EventSnapshot,
  method: CheckInMethod,
): void {
  if (!event.exists) throw notFound("Event not found");

  const status = event.get("status");
  if (status === "CLOSED") {
    throw conflict(
      "event_closed",
      "CLOSED / EXPIRED (UNUSED): This event is closed and no passes can be checked in.",
    );
  }
  if (status !== "OPEN") {
    throw conflict(
      "event_not_open",
      "This event is not accepting check-ins right now",
    );
  }

  const enabledModes = event.get("enabledModes");
  if (!Array.isArray(enabledModes) || !enabledModes.includes(method)) {
    const error = MODE_ERRORS[method];
    throw conflict(error.code, error.message);
  }
}
