import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { badRequest, configError } from "@/lib/server/http";

type CheckInLinkPayload = { eventId: string; exp: number; nonce: string };
function secret(): string {
  const value = process.env.CHECKIN_LINK_SECRET?.trim() || process.env.ONEPASS_SHELL_SESSION_SECRET?.trim();
  if (!value || value.length < 32) throw configError("CHECKIN_LINK_SECRET must be configured with at least 32 characters");
  return value;
}
function sign(value: string): string { return createHmac("sha256", secret()).update(value).digest("base64url"); }
export function issueCheckInLink(eventId: string, ttlSeconds = 900): string {
  const payload: CheckInLinkPayload = { eventId, exp: Math.floor(Date.now() / 1000) + ttlSeconds, nonce: randomBytes(16).toString("hex") };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${encoded}.${sign(encoded)}`;
}
export function verifyCheckInLink(token: string, expectedEventId: string): CheckInLinkPayload {
  const [encoded, supplied] = token.split(".");
  if (!encoded || !supplied) throw badRequest("invalid_checkin_link", "The self check-in link is invalid or incomplete");
  const expected = sign(encoded); const left = Buffer.from(supplied); const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) throw badRequest("invalid_checkin_link", "The self check-in link is invalid or incomplete");
  let payload: CheckInLinkPayload;
  try { payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as CheckInLinkPayload; } catch { throw badRequest("invalid_checkin_link", "The self check-in link is invalid or incomplete"); }
  if (payload.eventId !== expectedEventId || !payload.nonce || payload.exp < Math.floor(Date.now() / 1000)) throw badRequest("expired_checkin_link", "This self check-in link has expired or belongs to another event");
  return payload;
}
