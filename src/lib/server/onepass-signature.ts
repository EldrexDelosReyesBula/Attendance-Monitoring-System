import "server-only";

import { timingSafeEqual } from "node:crypto";

import { hmacHex } from "@/lib/server/onepass-integration";

/**
 * Shared OnePass webhook-style signature verification.
 *
 * OnePass senders (webhook dispatch and operator mint callbacks) sign as
 * `X-OnePass-Signature: sha256=<hex>` where hex is
 * HMAC-SHA256(`${timestamp}.${rawBody}`) keyed with the client secret,
 * with the unix timestamp in `X-OnePass-Timestamp`, tolerance ±300s.
 * The documented combined form `t=<unix>,v1=<hex>` and the legacy
 * `sha256=<hex>` over the raw body are also accepted.
 */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

function timingSafeHexEqual(providedHex: string, expectedHex: string | null): boolean {
  if (!expectedHex || !/^[0-9a-f]{64}$/i.test(providedHex)) return false;
  const a = Buffer.from(providedHex.toLowerCase(), "hex");
  const b = Buffer.from(expectedHex.toLowerCase(), "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

function withinTolerance(timestampRaw: string): boolean {
  const timestamp = Number(timestampRaw);
  const nowSeconds = Math.floor(Date.now() / 1000);
  return Number.isFinite(timestamp) && Math.abs(nowSeconds - timestamp) <= SIGNATURE_TOLERANCE_SECONDS;
}

export function verifyOnePassSignature(
  signatureHeader: string | null,
  rawBody: string,
  timestampHeader?: string | null,
): boolean {
  const header = signatureHeader ?? "";

  // OnePass sender scheme: sha256=HMAC(`${timestamp}.${rawBody}`) with
  // X-OnePass-Timestamp carrying the unix timestamp.
  const onepassScheme = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
  if (onepassScheme && timestampHeader && /^\d+$/.test(timestampHeader.trim())) {
    if (!withinTolerance(timestampHeader.trim())) return false;
    return timingSafeHexEqual(onepassScheme[1], hmacHex(`${timestampHeader.trim()}.${rawBody}`));
  }

  const modern = /t=(\d+),v1=([0-9a-f]+)/i.exec(header);
  if (modern) {
    if (!withinTolerance(modern[1])) {
      return false;
    }
    return timingSafeHexEqual(modern[2], hmacHex(`${modern[1]}.${rawBody}`));
  }

  const legacy = /^(?:sha256=)?([0-9a-f]{64})$/i.exec(header.trim());
  if (legacy) return timingSafeHexEqual(legacy[1], hmacHex(rawBody));

  return false;
}
