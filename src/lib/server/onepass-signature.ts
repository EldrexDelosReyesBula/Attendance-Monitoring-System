import "server-only";

import { timingSafeEqual } from "node:crypto";

import { hmacHex } from "@/lib/server/onepass-integration";

/**
 * Shared OnePass webhook-style signature verification.
 * Documented scheme: `X-OnePass-Signature: t=<unix>,v1=<hex>` where hex
 * is HMAC-SHA256(`${timestamp}.${rawBody}`) keyed with the client
 * secret, tolerance ±300s. Legacy `sha256=<hex>` over the raw body is
 * also accepted for older deliveries.
 */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

function timingSafeHexEqual(providedHex: string, expectedHex: string | null): boolean {
  if (!expectedHex || !/^[0-9a-f]{64}$/i.test(providedHex)) return false;
  const a = Buffer.from(providedHex.toLowerCase(), "hex");
  const b = Buffer.from(expectedHex.toLowerCase(), "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function verifyOnePassSignature(
  signatureHeader: string | null,
  rawBody: string,
): boolean {
  const header = signatureHeader ?? "";

  const modern = /t=(\d+),v1=([0-9a-f]+)/i.exec(header);
  if (modern) {
    const timestamp = Number(modern[1]);
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (
      !Number.isFinite(timestamp) ||
      Math.abs(nowSeconds - timestamp) > SIGNATURE_TOLERANCE_SECONDS
    ) {
      return false;
    }
    return timingSafeHexEqual(modern[2], hmacHex(`${modern[1]}.${rawBody}`));
  }

  const legacy = /^(?:sha256=)?([0-9a-f]{64})$/i.exec(header.trim());
  if (legacy) return timingSafeHexEqual(legacy[1], hmacHex(rawBody));

  return false;
}
