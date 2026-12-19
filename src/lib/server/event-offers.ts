import { createHash } from "node:crypto";

import { badRequest } from "@/lib/server/http";
import type { EventOffer } from "@/types/attendance";

const OFFER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function sanitizeEventOffers(value: unknown): EventOffer[] {
  if (!Array.isArray(value) || value.length > 20) {
    throw badRequest(
      "invalid_offers",
      "Offers must be a list containing no more than 20 items",
    );
  }

  const ids = new Set<string>();
  return value.map((item) => {
    if (!item || typeof item !== "object") {
      throw badRequest("invalid_offers", "Each offer must be an object");
    }

    const source = item as Record<string, unknown>;
    const id = typeof source.id === "string" ? source.id.trim() : "";
    const title = typeof source.title === "string" ? source.title.trim() : "";
    if (!OFFER_ID_PATTERN.test(id) || ids.has(id)) {
      throw badRequest(
        "invalid_offers",
        "Offer IDs must be unique and use letters, numbers, underscores, or hyphens",
      );
    }
    if (!title || title.length > 100) {
      throw badRequest(
        "invalid_offers",
        "Offer titles must contain between 1 and 100 characters",
      );
    }
    if (source.status !== "OPEN" && source.status !== "CLOSED") {
      throw badRequest("invalid_offers", "Offer status must be OPEN or CLOSED");
    }
    ids.add(id);

    if (
      source.expiresAt !== undefined &&
      source.expiresAt !== null &&
      source.expiresAt !== "" &&
      typeof source.expiresAt !== "string"
    ) {
      throw badRequest("invalid_offers", "Offer expiration must be a valid timestamp");
    }
    const expiresAt =
      typeof source.expiresAt === "string" && source.expiresAt.trim()
        ? source.expiresAt.trim()
        : undefined;
    if (expiresAt && !Number.isFinite(Date.parse(expiresAt))) {
      throw badRequest("invalid_offers", "Offer expiration must be a valid timestamp");
    }

    return {
      id,
      title,
      status: source.status,
      maxScans: 1,
      ...(expiresAt ? { expiresAt } : {}),
    };
  });
}

export function offerRedemptionId(offerId: string, memberId: string): string {
  return createHash("sha256")
    .update(offerId)
    .update("\0")
    .update(memberId)
    .digest("hex");
}

export function storedEventOffers(value: unknown): EventOffer[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const source = item as Record<string, unknown>;
    const id = typeof source.id === "string" ? source.id : "";
    const title = typeof source.title === "string" ? source.title : "";
    if (!OFFER_ID_PATTERN.test(id) || !title || title.length > 100) return [];
    if (
      source.expiresAt !== undefined &&
      (typeof source.expiresAt !== "string" ||
        !Number.isFinite(Date.parse(source.expiresAt)))
    ) {
      return [];
    }
    const expiresAt =
      typeof source.expiresAt === "string"
        ? source.expiresAt
        : undefined;
    return [
      {
        id,
        title,
        status: source.status === "OPEN" ? "OPEN" as const : "CLOSED" as const,
        maxScans: 1 as const,
        ...(expiresAt ? { expiresAt } : {}),
      },
    ];
  });
}
