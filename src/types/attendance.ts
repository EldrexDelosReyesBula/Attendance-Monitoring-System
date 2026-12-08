export type EventStatus = "DRAFT" | "SCHEDULED" | "OPEN" | "PAUSED" | "CLOSED";

export type CheckInMethod = "QR_SCAN" | "URL_SELF_CHECKIN" | "MANUAL_ADMIN";

export type AttendanceEvent = {
  id: string;
  title: string;
  venue: string;
  status: EventStatus;
  enabledModes: CheckInMethod[];
  schedule: {
    autoOpenAt?: string;
    onTimeCutoffAt?: string;
    autoCloseAt?: string;
  };
  geofence?: {
    enabled: boolean;
    zoneId?: string;
    mode: "STRICT" | "ADVISORY";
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
