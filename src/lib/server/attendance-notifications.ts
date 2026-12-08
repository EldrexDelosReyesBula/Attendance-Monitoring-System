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

let cachedAccessToken: { value: string; expiresAt: number } | null = null;

async function getNotificationAccessToken(): Promise<string | null> {
  const issuer = process.env.ONEPASS_OIDC_ISSUER;
  const clientId = process.env.ONEPASS_OIDC_CLIENT_ID;
  const clientSecret = process.env.ONEPASS_OIDC_CLIENT_SECRET;
  if (!issuer || !clientId || !clientSecret) return null;

  if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now()) {
    return cachedAccessToken.value;
  }

  const credentials = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const response = await fetch(
    process.env.ONEPASS_OIDC_TOKEN_URL ?? `${issuer}/oauth/token`,
    {
      method: "POST",
      headers: {
        authorization: `Basic ${credentials}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
      cache: "no-store",
    },
  );

  if (!response.ok) {
    throw new Error(`OnePass token request failed (${response.status})`);
  }

  const tokenResponse = await response.json() as {
    access_token?: string;
    expires_in?: number;
  };
  if (!tokenResponse.access_token) {
    throw new Error("OnePass token response did not contain an access token");
  }

  cachedAccessToken = {
    value: tokenResponse.access_token,
    expiresAt: Date.now() + Math.max((tokenResponse.expires_in ?? 3600) - 60, 60) * 1000,
  };

  return cachedAccessToken.value;
}

export async function dispatchAttendanceNotification(input: NotificationInput): Promise<DispatchResult> {
  const issuer = process.env.ONEPASS_OIDC_ISSUER;
  if (!issuer || !process.env.ONEPASS_OIDC_CLIENT_ID || !process.env.ONEPASS_OIDC_CLIENT_SECRET) {
    return "not_configured";
  }

  const { firestore } = getFirebaseAdmin();
  const reference = firestore.collection("notification_dispatches").doc(input.dispatchId);
  const existing = await reference.get();
  if (existing.get("sentAt")) return "already_sent";

  try {
    const token = await getNotificationAccessToken();
    if (!token) return "not_configured";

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
