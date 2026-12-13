import { connection, NextRequest, NextResponse } from "next/server";

import { isFirebaseAdminConfigured, getFirebaseAdmin } from "@/lib/server/firebase-admin";
import {
  DATA_COLLECTION_DECLARATIONS,
  desiredSignInScopes,
  getDataCollection,
  grantedSignInScopes,
  NOTIFICATION_CATEGORY,
  probeServiceToken,
  resolveAppContext,
} from "@/lib/server/onepass-integration";

const REQUIRED_ENV = [
  "ONEPASS_OIDC_ISSUER",
  "ONEPASS_OIDC_CLIENT_ID",
  "ONEPASS_OIDC_CLIENT_SECRET",
  "ONEPASS_OIDC_AUTHORIZE_URL",
  "ONEPASS_OIDC_TOKEN_URL",
  "ONEPASS_REDIRECT_URI",
] as const;

export async function GET(request: NextRequest) {
  // Health must reflect runtime env, not the build-time prerender.
  await connection();
  const issuer = process.env.ONEPASS_OIDC_ISSUER?.trim();
  const missingEnv = REQUIRED_ENV.filter((name) => !process.env[name]?.trim());
  const firebaseOk = isFirebaseAdminConfigured();

  const body: Record<string, unknown> = {
    service: "ics-attendance",
    status: "ok",
    integrations: {
      firebaseAdmin: firebaseOk,
      // Access tokens are verified against /oauth/userinfo (the JWKS
      // endpoint publishes an HS256 oct key with no key material, so
      // local JWT verification is not possible).
      onePassOAuth: Boolean(issuer && process.env.ONEPASS_OIDC_CLIENT_ID),
      onePassUserInfo: Boolean(issuer),
      operatorAccess: Boolean(issuer && process.env.ONEPASS_OIDC_CLIENT_ID),
      // Falls back to {issuer}/api/v1/verify/organizer when unset.
      qrVerifier: Boolean(process.env.ONEPASS_QR_VERIFIER_URL?.trim() || issuer),
      notificationDispatcher: Boolean(
        process.env.ONEPASS_OIDC_CLIENT_ID &&
          process.env.ONEPASS_OIDC_CLIENT_SECRET &&
          issuer,
      ),
    },
    config: {
      missingEnv,
      firebaseAdminConfigured: firebaseOk,
      notificationCategory: NOTIFICATION_CATEGORY,
      desiredSignInScopes: desiredSignInScopes(),
      dataCollectionCategories: DATA_COLLECTION_DECLARATIONS.map((d) => d.category),
    },
  };

  // ?probe=1 performs live (cheap, cached) OnePass lookups for the
  // Settings diagnostics panel. No secrets or tokens are ever returned.
  if (request.nextUrl.searchParams.get("probe") === "1") {
    const [context, signInScopes] = await Promise.all([
      resolveAppContext().catch(() => null),
      grantedSignInScopes().catch(() => ""),
    ]);
    // Only spend a token request when app resolution already failed; the
    // result distinguishes a rejected deployment secret from an outage.
    const serviceToken = context
      ? { ok: true, status: 200, errorCode: null }
      : await probeServiceToken().catch(() => ({
          ok: false,
          status: 0,
          errorCode: "unreachable" as string | null,
        }));
    const dataCollection = await getDataCollection().catch(() => null);
    const declared =
      dataCollection?.ok && dataCollection.data && typeof dataCollection.data === "object"
        ? ((dataCollection.data as { data?: unknown[] }).data ?? [])
        : null;

    let lastDispatch: { status: string; errorCode: string | null; updatedAt: string | null } | null =
      null;
    if (firebaseOk) {
      try {
        const { firestore } = getFirebaseAdmin();
        const snapshot = await firestore
          .collection("notification_dispatches")
          .orderBy("updatedAt", "desc")
          .limit(1)
          .get();
        const doc = snapshot.docs[0];
        if (doc) {
          const data = doc.data();
          lastDispatch = {
            status: typeof data.status === "string" ? data.status : "unknown",
            errorCode: typeof data.errorCode === "string" ? data.errorCode : null,
            updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : null,
          };
        }
      } catch {
        lastDispatch = null;
      }
    }

    let configuredRedirectOrigin: string | null = null;
    try {
      const raw = process.env.ONEPASS_REDIRECT_URI?.trim();
      configuredRedirectOrigin = raw ? new URL(raw).origin : null;
    } catch {
      configuredRedirectOrigin = "unparseable";
    }

    body.probe = {
      requestHost: request.headers.get("host"),
      forwardedHost: request.headers.get("x-forwarded-host"),
      configuredRedirectOrigin,
      appResolved: Boolean(context),
      serviceTokenOk: serviceToken.ok,
      serviceTokenStatus: serviceToken.status,
      serviceTokenErrorCode: serviceToken.errorCode,
      serviceTokenHint:
        serviceToken.errorCode === "invalid_client"
          ? "This deployment's ONEPASS_OIDC_CLIENT_SECRET is rejected by OnePass (invalid_client). Rotate it in the Developer Console and update this deployment's env (and .env.local locally) — no code change needed."
          : serviceToken.errorCode === "unreachable"
            ? "OnePass could not be reached for the service-token request (it may be cold-starting). Retry in a few seconds."
            : null,
      appNumericIdResolved: Boolean(context?.numericId),
      appMode: context?.mode ?? null,
      appStatus: context?.status ?? null,
      approvedScopes: context?.allowedScopes ?? [],
      signInScopes: signInScopes ? signInScopes.split(/\s+/).filter(Boolean) : [],
      operatorScopeApproved: context?.allowedScopes.includes("operator.access") ?? false,
      offlineAccessApproved: context?.allowedScopes.includes("offline_access") ?? false,
      dataCollectionDeclared: Array.isArray(declared) ? declared.length : null,
      dataCollectionCategories:
        declared?.flatMap((item) => {
          const category = (item as { category?: unknown })?.category;
          return typeof category === "string" ? [category] : [];
        }) ?? [],
      lastNotificationDispatch: lastDispatch,
    };
  }

  return NextResponse.json(body);
}
