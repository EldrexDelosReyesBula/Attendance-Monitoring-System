import "server-only";

import type { Firestore } from "firebase-admin/firestore";

import { badRequest } from "@/lib/server/http";
import type {
  RegistrationConfig,
  RegistrationPhaseState,
} from "@/types/attendance";

function cleanString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= maxLength ? trimmed : undefined;
}

function cleanIsoDate(value: unknown): string | undefined {
  const cleaned = cleanString(value, 64);
  if (!cleaned) return undefined;
  const time = Date.parse(cleaned);
  if (Number.isNaN(time)) return undefined;
  return new Date(time).toISOString();
}

/**
 * Validate + normalize a registration config from an admin request.
 * Returns undefined when no registration object was provided at all.
 * Throws 400 on malformed dates/capacity/window.
 */
export function sanitizeRegistration(
  value: unknown,
): RegistrationConfig | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object") {
    throw badRequest("invalid_request", "registration must be an object");
  }
  const source = value as Record<string, unknown>;

  const opensAt = cleanIsoDate(source.opensAt);
  if (source.opensAt !== undefined && source.opensAt !== null && source.opensAt !== "" && !opensAt) {
    throw badRequest("invalid_request", "registration.opensAt must be a valid date");
  }
  const closesAt = cleanIsoDate(source.closesAt);
  if (source.closesAt !== undefined && source.closesAt !== null && source.closesAt !== "" && !closesAt) {
    throw badRequest("invalid_request", "registration.closesAt must be a valid date");
  }
  if (opensAt && closesAt && Date.parse(closesAt) <= Date.parse(opensAt)) {
    throw badRequest(
      "invalid_request",
      "registration.closesAt must be after registration.opensAt",
    );
  }

  let capacity: number | undefined;
  if (source.capacity !== undefined && source.capacity !== null && source.capacity !== "") {
    const parsed = Number(source.capacity);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100_000) {
      throw badRequest(
        "invalid_request",
        "registration.capacity must be a whole number between 1 and 100000",
      );
    }
    capacity = parsed;
  }

  return {
    enabled: source.enabled === true,
    label: cleanString(source.label, 80),
    opensAt,
    closesAt,
    capacity,
  };
}

/** Tolerant reader for stored configs (older events may have partial data). */
export function storedRegistrationConfig(
  value: unknown,
): RegistrationConfig {
  if (!value || typeof value !== "object") return { enabled: false };
  const source = value as Record<string, unknown>;
  return {
    enabled: source.enabled === true,
    label: cleanString(source.label, 80),
    opensAt: cleanIsoDate(source.opensAt),
    closesAt: cleanIsoDate(source.closesAt),
    capacity:
      typeof source.capacity === "number" && Number.isFinite(source.capacity)
        ? source.capacity
        : undefined,
  };
}

export function registrationState(
  config: RegistrationConfig | undefined,
  now: Date = new Date(),
): RegistrationPhaseState {
  if (!config?.enabled) return "disabled";
  const time = now.getTime();
  if (config.opensAt && time < Date.parse(config.opensAt)) return "upcoming";
  if (config.closesAt && time > Date.parse(config.closesAt)) return "closed";
  return "open";
}

export type RegistrationRecord = {
  ref: FirebaseFirestore.DocumentReference;
  memberId: string;
  status: string;
};

/**
 * Find a member's registration for an event. Registrations are keyed by
 * the OnePass `sub` from sign-in claims, but the QR verifier may report
 * the member_number instead — fall back to a memberNumber lookup.
 */
export async function findRegistration(
  firestore: Firestore,
  eventId: string,
  memberId: string,
): Promise<RegistrationRecord | null> {
  const direct = firestore.doc(
    `events/${eventId}/registrations/${memberId}`,
  );
  const directSnap = await direct.get();
  if (directSnap.exists) {
    return {
      ref: direct,
      memberId,
      status: String(directSnap.get("status") ?? ""),
    };
  }

  const byNumber = await firestore
    .collection(`events/${eventId}/registrations`)
    .where("memberNumber", "==", memberId)
    .limit(1)
    .get();
  const doc = byNumber.docs[0];
  if (!doc) return null;
  return {
    ref: doc.ref,
    memberId: doc.id,
    status: String(doc.get("status") ?? ""),
  };
}

export function isSafeEventId(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= 256 &&
    value !== "." &&
    value !== ".." &&
    !value.includes("/")
  );
}
