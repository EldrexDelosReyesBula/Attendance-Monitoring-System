import { NextRequest, NextResponse } from "next/server";

import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import {
  badRequest,
  bearerToken,
  configError,
  errorResponse,
  fetchSignal,
  readJson,
  upstreamError,
} from "@/lib/server/http";
import { getServiceAccessToken, NOTIFICATION_CATEGORY } from "@/lib/server/onepass-integration";
import { getOnePassIssuer, requireAdmin } from "@/lib/server/onepass-auth";

const AUDIENCES = [
  "all_members",
  "members",
  "developers",
  "admins",
  "user_id",
  "specific",
  "course",
  "course_section",
  "role_course",
  "all",
];

const PRIORITIES = ["low", "normal", "high", "urgent"];

function cleanString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= maxLength ? trimmed : undefined;
}

export async function POST(request: NextRequest) {
  try {
    // Authorization: only a OnePass administrator may use this settings
    // tool. Delivery: performed server-to-server with this app's
    // client-credentials token (which carries the app-approved
    // notification.send / admin.notification.send scopes), never with a
    // browser-visible bearer token.
    await requireAdmin(bearerToken(request));
    const body = await readJson<Record<string, unknown>>(request);

    const title = cleanString(body.title, 255);
    const message = cleanString(body.body, 4000);
    if (!title || !message) {
      throw badRequest("invalid_request", "title and body are required");
    }

    const audience = cleanString(body.target_audience, 32) ?? "admins";
    if (!AUDIENCES.includes(audience)) {
      throw badRequest(
        "invalid_request",
        `target_audience must be one of: ${AUDIENCES.join(", ")}`,
      );
    }

    const priority = cleanString(body.priority, 16) ?? "normal";
    if (!PRIORITIES.includes(priority)) {
      throw badRequest(
        "invalid_request",
        `priority must be one of: ${PRIORITIES.join(", ")}`,
      );
    }

    // Forward only documented OnePass fields; never proxy arbitrary JSON.
    // The category must be one declared in the app's tool manifest in the
    // OnePass Developer Console — this app declares exactly `attendance`.
    const payload: Record<string, unknown> = {
      target_audience: audience,
      title,
      body: message,
      category: cleanString(body.category, 64) ?? NOTIFICATION_CATEGORY,
      priority,
      source_app:
        cleanString(body.source_app, 128) ??
        process.env.ONEPASS_NOTIFICATION_SOURCE_APP ??
        "ICS Attendance",
    };
    const targetId = cleanString(body.target_id, 256);
    if (targetId) payload.target_id = targetId;
    const actionUrl = cleanString(body.action_url, 2048);
    if (actionUrl) payload.action_url = actionUrl;
    const actionLabel = cleanString(body.action_label, 128);
    if (actionLabel) payload.action_label = actionLabel;
    if (body.audience_metadata && typeof body.audience_metadata === "object") {
      payload.audience_metadata = body.audience_metadata;
    }
    if (body.meta && typeof body.meta === "object") {
      payload.meta = body.meta;
    }

    let token: string | null;
    try {
      token = await getServiceAccessToken();
    } catch {
      throw upstreamError("Could not obtain a OnePass service token");
    }
    if (!token) {
      throw configError(
        "OnePass server notifications are not configured (ONEPASS_OIDC_CLIENT_ID / ONEPASS_OIDC_CLIENT_SECRET missing)",
      );
    }

    let response: Response;
    try {
      response = await fetch(`${getOnePassIssuer()}/api/v1/notifications/send`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(payload),
        cache: "no-store",
        ...fetchSignal(15_000),
      });
      if (response.status === 401) {
        const fresh = await getServiceAccessToken(true).catch(() => null);
        if (fresh) {
          response = await fetch(`${getOnePassIssuer()}/api/v1/notifications/send`, {
            method: "POST",
            headers: {
              authorization: `Bearer ${fresh}`,
              "content-type": "application/json",
            },
            body: JSON.stringify(payload),
            cache: "no-store",
            ...fetchSignal(15_000),
          });
        }
      }
    } catch {
      throw upstreamError();
    }
    const responseBody = await response.json().catch(() => ({
      error: "notification_request_failed",
      message: "OnePass notification request failed",
    }));
    return NextResponse.json(responseBody, { status: response.status });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Recent automated-dispatch outcomes (admin diagnostics; codes only). */
export async function GET(request: NextRequest) {
  try {
    await requireAdmin(bearerToken(request));
    const { firestore } = getFirebaseAdmin();
    const snapshot = await firestore
      .collection("notification_dispatches")
      .orderBy("updatedAt", "desc")
      .limit(10)
      .get();
    const dispatches = snapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        dispatchId: String(data.dispatchId ?? doc.id),
        status: typeof data.status === "string" ? data.status : "unknown",
        statusCode: typeof data.statusCode === "number" ? data.statusCode : null,
        errorCode: typeof data.errorCode === "string" ? data.errorCode : null,
        updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : null,
      };
    });
    return NextResponse.json({ dispatches });
  } catch (error) {
    return errorResponse(error);
  }
}
