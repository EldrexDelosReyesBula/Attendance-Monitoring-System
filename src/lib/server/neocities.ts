import "server-only";

import { configError } from "@/lib/server/http";

export type NeocitiesPurpose = "print-header" | "event-cover";

export function getNeocitiesSite() {
  const rawSite = process.env.NEOCITIES_SITE?.trim();
  if (!rawSite) {
    throw configError("Neocities uploads require NEOCITIES_SITE");
  }

  let url: URL;
  try {
    const candidate = /^[a-z0-9-]+$/i.test(rawSite)
      ? `https://${rawSite}.neocities.org`
      : rawSite.includes("://")
        ? rawSite
        : `https://${rawSite}`;
    url = new URL(candidate);
  } catch {
    throw configError("NEOCITIES_SITE must be a site name or HTTPS hostname");
  }
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    !/^[a-z0-9.-]+$/i.test(url.hostname)
  ) {
    throw configError("NEOCITIES_SITE must be a valid HTTPS site hostname");
  }

  const pathPrefix = process.env.NEOCITIES_PATH_PREFIX?.trim() || "attendance";
  if (!/^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/i.test(pathPrefix)) {
    throw configError(
      "NEOCITIES_PATH_PREFIX may contain only simple path segments",
    );
  }

  return {
    origin: url.origin,
    hostname: url.hostname.toLowerCase(),
    pathPrefix,
  };
}

export function isNeocitiesHeaderUrl(value: string): boolean {
  try {
    const site = getNeocitiesSite();
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.hostname.toLowerCase() === site.hostname &&
      url.pathname.startsWith(`/${site.pathPrefix}/headers/`)
    );
  } catch {
    return false;
  }
}
