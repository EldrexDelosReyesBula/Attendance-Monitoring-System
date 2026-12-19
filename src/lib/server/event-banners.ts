import "server-only";

import { badRequest } from "@/lib/server/http";
import { isSafeEventId } from "@/lib/server/registration";
import type {
  EventBanner,
  EventBannerAudience,
  EventBannerStatus,
  PublicEventBanner,
} from "@/types/event-banner";

export type EventBannerInput = Omit<
  EventBanner,
  "is_public_banner" | "updatedAt"
>;

const STATUSES: EventBannerStatus[] = ["DRAFT", "PUBLISHED", "ARCHIVED"];
const AUDIENCES: EventBannerAudience[] = ["ICS", "CAMPUS_WIDE"];

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw badRequest("invalid_banner", "Banner data must be an object");
  }
  return value as Record<string, unknown>;
}

function requiredText(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string") {
    throw badRequest("invalid_banner", `${field} is required`);
  }
  const cleaned = value.trim();
  if (!cleaned || cleaned.length > maxLength) {
    throw badRequest(
      "invalid_banner",
      `${field} must be between 1 and ${maxLength} characters`,
    );
  }
  return cleaned;
}

function optionalDate(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || value.length > 64) {
    throw badRequest("invalid_banner", `${field} must be a valid date`);
  }
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    throw badRequest("invalid_banner", `${field} must be a valid date`);
  }
  return new Date(timestamp).toISOString();
}

function requiredDate(value: unknown, field: string): string {
  const parsed = optionalDate(value, field);
  if (!parsed) {
    throw badRequest("invalid_banner", `${field} is required`);
  }
  return parsed;
}

function safeImageUrl(value: unknown): string {
  const cleaned = requiredText(value, "bannerImageUrl", 2048);
  try {
    const url = new URL(cleaned);
    if (
      url.protocol !== "https:" ||
      !url.hostname ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      throw new Error("unsafe URL");
    }
    return url.toString();
  } catch {
    throw badRequest(
      "invalid_banner",
      "bannerImageUrl must be an HTTPS image URL without credentials or query parameters",
    );
  }
}

export function sanitizeEventBanner(value: unknown): EventBannerInput {
  const source = record(value);
  const eventId = requiredText(source.eventId, "eventId", 256);
  if (!isSafeEventId(eventId)) {
    throw badRequest("invalid_banner", "eventId is invalid");
  }

  const startsAt = requiredDate(source.startsAt, "startsAt");
  const endsAt = requiredDate(source.endsAt, "endsAt");
  if (Date.parse(endsAt) <= Date.parse(startsAt)) {
    throw badRequest("invalid_banner", "endsAt must be after startsAt");
  }

  const publishAt = optionalDate(source.publishAt, "publishAt");
  const expireAt = optionalDate(source.expireAt, "expireAt");
  if (publishAt && expireAt && Date.parse(expireAt) <= Date.parse(publishAt)) {
    throw badRequest("invalid_banner", "expireAt must be after publishAt");
  }

  if (!STATUSES.includes(source.status as EventBannerStatus)) {
    throw badRequest(
      "invalid_banner",
      "status must be DRAFT, PUBLISHED, or ARCHIVED",
    );
  }
  if (!AUDIENCES.includes(source.audienceTag as EventBannerAudience)) {
    throw badRequest(
      "invalid_banner",
      "audienceTag must be ICS or CAMPUS_WIDE",
    );
  }
  if (
    source.isPinned !== undefined &&
    typeof source.isPinned !== "boolean"
  ) {
    throw badRequest("invalid_banner", "isPinned must be a boolean");
  }

  const sortOrder = Number(source.sortOrder ?? 0);
  if (!Number.isInteger(sortOrder) || sortOrder < -10_000 || sortOrder > 10_000) {
    throw badRequest(
      "invalid_banner",
      "sortOrder must be a whole number between -10000 and 10000",
    );
  }

  return {
    eventId,
    orgName: requiredText(source.orgName, "orgName", 100),
    title: requiredText(source.title, "title", 160),
    bannerImageUrl: safeImageUrl(source.bannerImageUrl),
    startsAt,
    endsAt,
    venue: requiredText(source.venue, "venue", 200),
    audienceTag: source.audienceTag as EventBannerAudience,
    status: source.status as EventBannerStatus,
    ...(publishAt ? { publishAt } : {}),
    ...(expireAt ? { expireAt } : {}),
    isPinned: source.isPinned === true,
    sortOrder,
  };
}

export function publicBannerFromStored(
  id: string,
  value: Record<string, unknown>,
  now: number,
): PublicEventBanner | null {
  if (value.status !== "PUBLISHED" || value.is_public_banner !== true) {
    return null;
  }

  let startsAt: string | undefined;
  let endsAt: string | undefined;
  let publishAt: string | undefined;
  let expireAt: string | undefined;
  try {
    startsAt = optionalDate(value.startsAt, "startsAt");
    endsAt = optionalDate(value.endsAt, "endsAt");
    publishAt = optionalDate(value.publishAt, "publishAt");
    expireAt = optionalDate(value.expireAt, "expireAt");
  } catch {
    return null;
  }
  if (!startsAt || !endsAt) return null;
  if (publishAt && now < Date.parse(publishAt)) return null;
  if (expireAt && now >= Date.parse(expireAt)) return null;
  if (now >= Date.parse(endsAt)) return null;

  const eventId =
    typeof value.eventId === "string" && isSafeEventId(value.eventId)
      ? value.eventId
      : "";
  const audienceTag = value.audienceTag as EventBannerAudience;
  if (eventId !== id || !AUDIENCES.includes(audienceTag)) return null;

  let bannerImageUrl: string;
  try {
    bannerImageUrl = safeImageUrl(value.bannerImageUrl);
  } catch {
    return null;
  }

  const orgName =
    typeof value.orgName === "string" ? value.orgName.trim().slice(0, 100) : "";
  const title =
    typeof value.title === "string" ? value.title.trim().slice(0, 160) : "";
  const venue =
    typeof value.venue === "string" ? value.venue.trim().slice(0, 200) : "";
  if (!orgName || !title || !venue) return null;

  return {
    eventId,
    orgName,
    title,
    bannerImageUrl,
    startsAt,
    endsAt,
    venue,
    audienceTag,
    statusBadge: now >= Date.parse(startsAt) ? "OPEN" : "UPCOMING",
  };
}
