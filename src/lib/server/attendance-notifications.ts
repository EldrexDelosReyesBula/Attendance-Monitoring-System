import "server-only";

import { getFirebaseAdmin } from "@/lib/server/firebase-admin";

type NotificationInput = {
  dispatchId: string;
  title: string;
  body: string;
  category?: string;
  actionUrl?: string;
};

type DispatchResult = "sent" | "already_sent" | "not_configured" | "failed";

export async function dispatchAttendanceNotification(input: NotificationInput): Promise<DispatchResult> {
  // Service tokens are generated once per OnePass application and are safe for
  // server-to-server automation. Keep the legacy name as a temporary fallback
  // so existing deployments can rotate without a code-breaking change.
  const token = process.env.ONEPASS_SERVICE_TOKEN ?? process.env.ONEPASS_NOTIFICATION_TOKEN;
  const issuer = process.env.ONEPASS_OIDC_ISSUER;
  if (!token || !issuer) return "not_configured";

  const { firestore } = getFirebaseAdmin();
  const reference = firestore.collection("notification_dispatches").doc(input.dispatchId);
  const existing = await reference.get();
  if (existing.get("sentAt")) return "already_sent";

  try {
    const response = await fetch(`${issuer}/api/v1/notifications/send`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        target_audience: "admins",
        title: input.title,
        body: input.body,
        category: input.category ?? "attendance",
        priority: "normal",
        action_url: input.actionUrl,
        action_label: "Open attendance",
        source_app: process.env.ONEPASS_NOTIFICATION_SOURCE_APP ?? "ICS Attendance",
      }),
      cache: "no-store",
    });

    const responseBody = await response.text();
    await reference.set({
      dispatchId: input.dispatchId,
      status: response.ok ? "sent" : "failed",
      statusCode: response.status,
      response: responseBody.slice(0, 2000),
      sentAt: response.ok ? new Date().toISOString() : null,
      failedAt: response.ok ? null : new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }, { merge: true });

    return response.ok ? "sent" : "failed";
  } catch (error) {
    await reference.set({
      dispatchId: input.dispatchId,
      status: "failed",
      error: error instanceof Error ? error.message : "Notification request failed",
      failedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }, { merge: true });
    return "failed";
  }
}
