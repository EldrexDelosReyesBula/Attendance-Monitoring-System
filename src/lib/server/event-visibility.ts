import "server-only";

import { badRequest, notFound } from "@/lib/server/http";

export type EventVisibility = "public" | "members" | "private" | "admin";

export type EventIdentity = {
  sub: string;
  role?: string;
  roles?: string[];
  member_number?: string;
  is_admin?: boolean;
};

export function sanitizeEventVisibility(value: unknown): EventVisibility {
  if (value === "public" || value === "AUTHENTICATED") return "public";
  if (value === "members" || value === "ORG_SCOPED") return "members";
  if (value === "private") return "private";
  if (value === "admin" || value === "ADMIN_ONLY") return "admin";
  throw badRequest(
    "invalid_visibility",
    "visibility must be public, members, private, or admin",
  );
}

export function sanitizeAllowedUserIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 500) {
    throw badRequest(
      "invalid_allowlist",
      "allowedUserIds must be a list of at most 500 OnePass user IDs",
    );
  }
  const ids = value.map((item) => {
    if (typeof item !== "string") {
      throw badRequest("invalid_allowlist", "Each allowed user ID must be text");
    }
    const id = item.trim();
    if (id.length > 128 || id.includes("/")) {
      throw badRequest(
        "invalid_allowlist",
        "Each allowed user ID must be at most 128 characters and cannot contain a slash",
      );
    }
    return id;
  });
  return [...new Set(ids.filter(Boolean))];
}

export function storedEventVisibility(value: unknown): EventVisibility {
  if (value === undefined || value === null || value === "") return "public";
  if (value === "public" || value === "AUTHENTICATED") return "public";
  if (value === "members" || value === "ORG_SCOPED") return "members";
  if (value === "private") return "private";
  if (value === "admin" || value === "ADMIN_ONLY") return "admin";
  return "private";
}

export function storedAllowedUserIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value.filter(
        (id): id is string =>
          typeof id === "string" && id.length > 0 && id.length <= 128,
      ),
    ),
  ];
}

export function isEventVisibleToUser(
  eventData: Record<string, unknown>,
  identity: EventIdentity,
): boolean {
  const visibility = storedEventVisibility(eventData.visibility);
  const roleValues = [
    identity.role,
    ...(Array.isArray(identity.roles) ? identity.roles : []),
  ].filter((role): role is string => typeof role === "string")
    .map((role) => role.toLowerCase());
  if (visibility === "admin") {
    return identity.is_admin === true || roleValues.includes("admin");
  }
  if (visibility === "public") return true;

  if (visibility === "members") {
    return (
      Boolean(identity.member_number?.trim()) ||
      identity.is_admin === true ||
      roleValues.includes("admin") ||
      roleValues.includes("member") ||
      roleValues.includes("student")
    );
  }

  return storedAllowedUserIds(eventData.allowedUserIds).includes(identity.sub);
}

export function assertEventVisibleToUser(
  eventData: Record<string, unknown>,
  identity: EventIdentity,
): void {
  if (!isEventVisibleToUser(eventData, identity)) {
    throw notFound("Event not found");
  }
}

export function assertPrivateEventAllowsUser(
  eventData: Record<string, unknown>,
  userId: string,
): void {
  if (
    storedEventVisibility(eventData.visibility) === "private" &&
    !storedAllowedUserIds(eventData.allowedUserIds).includes(userId)
  ) {
    throw notFound("Event not found");
  }
}
