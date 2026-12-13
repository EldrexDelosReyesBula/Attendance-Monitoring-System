import "server-only";

import type { DocumentReference } from "firebase-admin/firestore";

import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import { fetchSignal } from "@/lib/server/http";
import {
  getServiceAccessToken,
  NOTIFICATION_CATEGORY,
} from "@/lib/server/onepass-integration";

type NotificationInput = {
  dispatchId: string;
  title: string;
  body: string;
  category?: string;
  actionUrl?: string;
  actionLabel?: string;
  /** OnePass audience: "admins" (default, ops notices) or "all_members". */
  audience?: string;
  /**
   * Target one member directly (OnePass `user_id` audience). The value is
   * the member's numeric OnePass user id (OAuth `sub`), which OnePass
   * routes through its consent/category/rate gates and drops with
   * `delivered: false` when the member has not consented.
   */
  targetUserId?: string;
};

type DispatchResult = "sent" | "already_sent" | "in_progress" | "not_configured" | "failed";

async function getNotificationAccessToken(forceRefresh = false): Promise<string | null> {
  const issuer = process.env.ONEPASS_OIDC_ISSUER?.trim().replace(/\/+$/, "");
  if (!issuer || !process.env.ONEPASS_OIDC_CLIENT_ID || !process.env.ONEPASS_OIDC_CLIENT_SECRET) {
    return null;
  }
  return getServiceAccessToken(forceRefresh);
}

function upstreamErrorCode(body: string): string | null {
  const match = /"(?:error|code)"\s*:\s*"([a-z_]{3,60})"/.exec(body);
  return match?.[1] ?? null;
}

function absoluteActionUrl(actionUrl?: string): string | undefined {
  if (!actionUrl) return undefined;
  if (/^https?:\/\//i.test(actionUrl)) return actionUrl;
  const origin =
    process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "") ||
    (() => {
      try {
        return process.env.ONEPASS_REDIRECT_URI
          ? new URL(process.env.ONEPASS_REDIRECT_URI).origin
          : undefined;
      } catch {
        return undefined;
      }
    })();
  if (!origin) return actionUrl;
  return `${origin}${actionUrl.startsWith("/") ? actionUrl : `/${actionUrl}`}`;
}

/**
 * Dispatch an automated OnePass notification exactly once per dispatchId.
 * This function NEVER throws: notification failures must not fail the
 * event/check-in operation that triggered them.
 */
export async function dispatchAttendanceNotification(
  input: NotificationInput,
): Promise<DispatchResult> {
  const issuer = process.env.ONEPASS_OIDC_ISSUER?.trim().replace(/\/+$/, "");
  if (!issuer || !process.env.ONEPASS_OIDC_CLIENT_ID || !process.env.ONEPASS_OIDC_CLIENT_SECRET) {
    return "not_configured";
  }

  let reference: DocumentReference;
  try {
    const { firestore } = getFirebaseAdmin();
    reference = firestore.collection("notification_dispatches").doc(input.dispatchId);

    // Atomically claim this dispatch so concurrent retries cannot send twice.
    const claim = await firestore.runTransaction(async (transaction) => {
      const existing = await transaction.get(reference);
      if (existing.get("sentAt")) return "already_sent" as const;
      const claimedAt = existing.get("claimedAt") as string | undefined;
      const claimedRecently =
        existing.get("status") === "sending" &&
        claimedAt &&
        Date.now() - Date.parse(claimedAt) < 120_000;
      if (claimedRecently) return "in_progress" as const;
      const now = new Date().toISOString();
      transaction.set(
        reference,
        { dispatchId: input.dispatchId, status: "sending", claimedAt: now, updatedAt: now },
        { merge: true },
      );
      return "claimed" as const;
    });
    if (claim === "already_sent") return "already_sent";
    if (claim === "in_progress") return "in_progress";
  } catch (error) {
    console.error("attendance notification dispatch failed before send", error);
    return "failed";
  }

  const recordFailure = async (message: string) => {
    try {
      await reference.set(
        {
          dispatchId: input.dispatchId,
          status: "failed",
          error: message,
          failedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        { merge: true },
      );
    } catch {
      // Firestore is unavailable; logging above is the fallback.
    }
  };

  try {
    const token = await getNotificationAccessToken();
    if (!token) return "not_configured";

    // Third-party limits (docs/developers/notifications.md): non-admin
    // audiences cap at 50-char titles / 150-char bodies; administrator
    // notices may use 255 / 5,000. Truncate member-facing copy so a long
    // event title/venue can never 422 the broadcast.
    const effectiveAudience = input.targetUserId ? "user_id" : (input.audience ?? "admins");
    const isAdminAudience = effectiveAudience === "admins";
    const truncate = (text: string, max: number) =>
      text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
    const send = (bearer: string) =>
      fetch(`${issuer}/api/v1/notifications/send`, {
        method: "POST",
        headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
        body: JSON.stringify({
          target_audience: effectiveAudience,
          ...(input.targetUserId ? { target_id: input.targetUserId } : {}),
          title: isAdminAudience ? input.title : truncate(input.title, 50),
          body: isAdminAudience ? input.body : truncate(input.body, 150),
          category: input.category ?? NOTIFICATION_CATEGORY,
          priority: "normal",
          action_url: absoluteActionUrl(input.actionUrl),
          action_label: input.actionLabel ?? "Open attendance",
          source_app: process.env.ONEPASS_NOTIFICATION_SOURCE_APP ?? "ICS Attendance",
        }),
        cache: "no-store",
        ...fetchSignal(),
      });

    let response = await send(token);
    if (response.status === 401) {
      // Cached token may have been revoked early; mint a fresh one and retry once.
      const fresh = await getNotificationAccessToken(true);
      if (fresh) response = await send(fresh);
    }

    const responseBody = await response.text();
    // Targeted sends answer HTTP 200 with `delivered: false` when OnePass
    // drops the notice at its consent/category gate (reason recorded).
    // That is a failed dispatch, not a sent one — surface it as such.
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(responseBody) as Record<string, unknown>;
    } catch {
      parsed = null;
    }
    const droppedReason =
      response.ok && parsed?.delivered === false
        ? typeof parsed.reason === "string"
          ? parsed.reason
          : "dropped"
        : null;
    const effectiveOk = response.ok && droppedReason === null;
    await reference.set(
      {
        dispatchId: input.dispatchId,
        status: effectiveOk ? "sent" : "failed",
        statusCode: response.status,
        // Machine-readable upstream code (e.g. admin_tool_required) so the
        // Settings diagnostics can show exactly what to fix in the console.
        errorCode: effectiveOk ? null : (droppedReason ?? upstreamErrorCode(responseBody)),
        response: responseBody.slice(0, 2000),
        sentAt: effectiveOk ? new Date().toISOString() : null,
        failedAt: effectiveOk ? null : new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      { merge: true },
    );

    return effectiveOk ? "sent" : "failed";
  } catch (error) {
    const message = error instanceof Error ? error.message : "Notification request failed";
    console.error("attendance notification dispatch failed", error);
    await recordFailure(message);
    return "failed";
  }
}
