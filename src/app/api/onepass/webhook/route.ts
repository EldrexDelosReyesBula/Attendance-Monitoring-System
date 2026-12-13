import { createHash } from "node:crypto";

import { connection, NextRequest, NextResponse } from "next/server";

import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import { configError, errorResponse } from "@/lib/server/http";
import {
  acknowledgeDataDeletion,
  confirmDataDeletion,
} from "@/lib/server/onepass-integration";
import { verifyOnePassSignature } from "@/lib/server/onepass-signature";

/**
 * OnePass webhook receiver.
 * Configure: Webhook URL https://<domain>/api/onepass/webhook in the
 * Developer Console, with events enabled.
 *
 * Signature: `X-OnePass-Signature: sha256=<hex>` where hex is
 * HMAC-SHA256(`${timestamp}.${rawBody}`) keyed with the client secret,
 * timestamp in `X-OnePass-Timestamp`, tolerance ±300s. The combined
 * `t=<unix>,v1=<hex>` form and legacy raw-body `sha256=<hex>` are also
 * accepted (see the verifyOnePassSignature helper).
 *
 * Events handled:
 * - user.deleted / *deletion*  → delete this app's attendance records for
 *   the member, then acknowledge + confirm on OnePass (RA 10173 flow).
 * - app.revoked                → audit; sessions die naturally because
 *   every API call re-verifies the token against /oauth/userinfo.
 * - user.status_changed        → audit (status is re-checked per request).
 * - token.revoked, operator.*  → audit only; live checks enforce.
 * Audits store event name, delivery id, timestamp, and identifier
 * HASHES only — never raw student identifiers.
 */

function verifySignature(request: NextRequest, rawBody: string): boolean {
  return verifyOnePassSignature(
    request.headers.get("x-onepass-signature"),
    rawBody,
    request.headers.get("x-onepass-timestamp"),
  );
}

function collectUserIds(value: unknown, found: string[], depth = 0): void {
  if (depth > 3 || found.length > 8) return;
  if (!value || typeof value !== "object") return;
  const record = value as Record<string, unknown>;
  for (const key of [
    "user_id",
    "userId",
    "sub",
    "student_id",
    "studentId",
    "member_id",
    "memberId",
    "member_number",
    "id",
  ]) {
    const candidate = record[key];
    if (typeof candidate === "string" || typeof candidate === "number") {
      const text = String(candidate).trim();
      if (text && text.length <= 256 && !text.includes("/") && !found.includes(text)) {
        found.push(text);
      }
    }
  }
  for (const key of ["user", "member", "data", "payload"]) {
    if (record[key] && typeof record[key] === "object") {
      collectUserIds(record[key], found, depth + 1);
    }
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

async function recordAudit(entry: Record<string, unknown>): Promise<void> {
  try {
    const { firestore } = getFirebaseAdmin();
    await firestore.collection("onepass_webhook_events").add(entry);
  } catch {
    // Auditing must never turn a valid delivery into a retry storm.
  }
}

function identifierHashes(ids: string[]): string[] {
  return ids.map((id) => createHash("sha256").update(id).digest("hex").slice(0, 16));
}

export async function POST(request: NextRequest) {
  await connection();
  try {
    if (!process.env.ONEPASS_OIDC_CLIENT_SECRET?.trim()) {
      throw configError("Webhook secret is not configured");
    }
    const rawBody = await request.text();
    if (!verifySignature(request, rawBody)) {
      return NextResponse.json(
        { error: "invalid_signature", message: "Webhook signature verification failed" },
        { status: 401 },
      );
    }

    let payload: Record<string, unknown> | null = null;
    try {
      payload = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      payload = null;
    }
    if (!payload) {
      return NextResponse.json({ error: "invalid_json" }, { status: 400 });
    }

    const headerEvent = request.headers.get("x-onepass-event");
    const eventName = (
      headerEvent ??
      [payload.event, payload.type, payload.name].find(
        (v): v is string => typeof v === "string",
      ) ??
      "unknown"
    ).toLowerCase();
    const deliveryId = request.headers.get("x-onepass-delivery");

    const userIds: string[] = [];
    collectUserIds(payload.data ?? payload, userIds);
    collectUserIds(payload, userIds);
    const primaryUserId = userIds[0];

    const isDeletion =
      eventName.includes("delet") || eventName === "user.deleted";

    let deletedRecords = 0;
    let acknowledged = false;
    let confirmed = false;
    if (isDeletion) {
      deletedRecords = await deleteAttendanceForUser(userIds).catch(() => 0);
      if (primaryUserId) {
        const ack = await acknowledgeDataDeletion(primaryUserId).catch(() => null);
        acknowledged = Boolean(ack?.ok);
        if (acknowledged) {
          const confirm = await confirmDataDeletion(primaryUserId).catch(() => null);
          confirmed = Boolean(confirm?.ok);
        }
      }
    }

    await recordAudit({
      event: eventName,
      deliveryId: deliveryId ?? null,
      receivedAt: new Date().toISOString(),
      identifierHashes: identifierHashes(userIds),
      deletedRecords,
      acknowledged,
      confirmed,
    });

    console.info("onepass webhook processed", {
      event: eventName,
      deletedRecords,
      acknowledged,
      confirmed,
    });
    return NextResponse.json({
      received: true,
      event: eventName,
      ...(isDeletion ? { deletedRecords, acknowledged, confirmed } : {}),
    });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Reachability probe for the console's webhook URL field. */
export async function GET() {
  await connection();
  return NextResponse.json({ ok: true, service: "ics-attendance-onepass-webhook" });
}
