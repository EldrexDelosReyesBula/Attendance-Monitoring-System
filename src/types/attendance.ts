export type EventStatus = "DRAFT" | "SCHEDULED" | "OPEN" | "PAUSED" | "CLOSED";

export type CheckInMethod = "QR_SCAN" | "URL_SELF_CHECKIN" | "MANUAL_ADMIN";

/**
 * Optional per-event registration phase. When enabled, members must
 * register for the event (within the phase window and capacity) to
 * receive an event ticket; check-in then requires a registration.
 */
export type RegistrationConfig = {
  enabled: boolean;
  /** Phase label shown to members, e.g. "Phase 1 · Early registration". */
  label?: string;
  /** ISO timestamps bounding the registration window. */
  opensAt?: string;
  closesAt?: string;
  /** Maximum number of registered attendees. */
  capacity?: number;
};

export type RegistrationPhaseState =
  | "disabled"
  | "upcoming"
  | "open"
  | "closed";

export type EventVisibility = "public" | "members" | "private" | "admin";

export type EventOffer = {
  id: string;
  title: string;
  status: "OPEN" | "CLOSED";
  maxScans: 1;
  expiresAt?: string;
};

export type AttendanceEvent = {
  id: string;
  title: string;
  venue: string;
  status: EventStatus;
  enabledModes: CheckInMethod[];
  registration?: RegistrationConfig;
  visibility?: EventVisibility;
  allowedUserIds?: string[];
  offers?: EventOffer[];
  /** Maintained by the registration routes; mirrors registered count. */
  registrationCount?: number;
  schedule: {
    autoOpenAt?: string;
    onTimeCutoffAt?: string;
    autoCloseAt?: string;
  };
  geofence?: {
    enabled: boolean;
    zoneId?: string;
    mode: "STRICT" | "ADVISORY";
    latitude?: number;
    longitude?: number;
    radiusMeters?: number;
  };
  createdByAdminId: string;
  createdAt: string;
};

export type CheckInRequest = {
  eventId: string;
  method: CheckInMethod;
  qrPayload?: string;
  verificationRef?: string;
  geoVerification?: {
    evaluated: boolean;
    inRange: boolean;
    accuracyMeters?: number;
  };
};
