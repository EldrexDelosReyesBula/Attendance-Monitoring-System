import { timingSafeEqual } from "node:crypto";

import { connection, NextRequest, NextResponse } from "next/server";

import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import { configError, errorResponse } from "@/lib/server/http";
import {
  acknowledgeDataDeletion,
  confirmDataDeletion,
  hmacHex,
} from "@/lib/server/onepass-integration";

/**
 * OnePass webhook receiver. Configure in the Developer Console:
 *   Webhook URL: https://<this-domain>/api/onepass/webhook
 * Every delivery must carry `X-OnePass-Signature: sha256=<hex>`
 * (HMAC-SHA256 of the raw body, keyed with the client secret);
 * unsigned or mis-signed deliveries are rejected.
 *
 * Handled events:
 * - data-deletion requests: deletes this app's attendance records for
 *   the member, then acknowledges + confirms on OnePass (RA 10173
 *   7-day flow). Acknowledgement alone is NOT completion.
 * - everything else (operator.assigned, token.revoked, test pings…):
 *   accepted and logged by event name only — operator permissions are
 *   always re-checked live against OnePass at check-in time.
 */

function signatureValid(request: NextRequest, rawBody: string): boolean {
  const expected = hmacHex(rawBody);
  if (!expected) return false;
  const header = request.headers.get("x-onepass-signature") ?? "";
  const provided = header.replace(/^sha256=/i, "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(provided)) return false;
  const a = Buffer.from(provided, "hex");
  const b = Buffer.from(expected, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

function collectUserIds(value: unknown, found: string[], depth = 0): void {
  if (depth > 3 || found.length > 8) return;
  if (typeof value === "string" || typeof value === "number") {
    const text = String(value).trim();
    if (text && text.length <= 256 && !text.includes("/")) found.push(text);
    return;
  }
  if (!value || typeof value !== "object") return;
  const record = value as Record<string, unknown>;
  for (const key of ["user_id", "userId", "sub", "member_id", "memberId", "member_number", "id"]) {
    const candidate = record[key];
    if (typeof candidate === "string" || typeof candidate === "number") {
      const text = String(candidate).trim();
      if (text && !found.includes(text)) found.push(text);
    }
  }
  for (const key of ["user", "member", "data", "payload"]) {
    if (record[key] && typeof record[key] === "object") collectUserIds(record[key], found, depth + 1);
  }
}

async function deleteAttendanceForUser(userIds: string[]): Promise<number> {
  if (userIds.length === 0) return 0;
  const { firestore } = getFirebaseAdmin();
  let deleted = 0;
  for (const userId of [...new Set(userIds)]) {
    const snapshot = await firestore
      .collectionGroup("attendance")
      .where("memberId", "==", userId)
      .get()
      .catch(() => null);
    if (!snapshot || snapshot.empty) continue;
    const batch = firestore.batch();
    snapshot.docs.forEach((doc) => batch.delete(doc.ref));
    await batch.commit();
    deleted += snapshot.size;
  }
  return deleted;
}

export async function POST(request: NextRequest) {
  await connection();
  try {
    if (!process.env.ONEPASS_OIDC_CLIENT_SECRET?.trim()) {
      throw configError("Webhook secret is not configured");
    }
    const rawBody = await request.text();
    if (!signatureValid(request, rawBody)) {
      return NextResponse.json(
        { error: "invalid_signature", message: "Webhook signature verification failed" },
        { status: 401 },
      );
    }

    const payload = (await Promise.resolve(rawBody).then((text) => {
      try {
        return JSON.parse(text) as Record<string, unknown>;
      } catch {
        return null;
      }
    })) as Record<string, unknown> | null;
    if (!payload) {
      return NextResponse.json({ error: "invalid_json" }, { status: 400 });
    }

    const eventName = [payload.event, payload.type, payload.name]
      .find((v): v is string => typeof v === "string")
      ?.toLowerCase() ?? "unknown";

    if (eventName.includes("delet")) {
      const userIds: string[] = [];
      collectUserIds(payload.data ?? payload, userIds);
      collectUserIds(payload, userIds);
      const primaryUserId = userIds[0];
      const deletedRecords = await deleteAttendanceForUser(userIds).catch(() => 0);

      let acknowledged = false;
      let confirmed = false;
      if (primaryUserId) {
        const ack = await acknowledgeDataDeletion(primaryUserId).catch(() => null);
        acknowledged = Boolean(ack?.ok);
        if (acknowledged) {
          const confirm = await confirmDataDeletion(primaryUserId).catch(() => null);
          confirmed = Boolean(confirm?.ok);
        }
      }
      console.info("onepass webhook data-deletion processed", {
        event: eventName,
        deletedRecords,
        acknowledged,
        confirmed,
      });
      return NextResponse.json({ received: true, deletedRecords, acknowledged, confirmed });
    }

    console.info("onepass webhook received", { event: eventName });
    return NextResponse.json({ received: true });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Reachability probe for the console's webhook URL field. */
export async function GET() {
  await connection();
  return NextResponse.json({ ok: true, service: "ics-attendance-onepass-webhook" });
}
