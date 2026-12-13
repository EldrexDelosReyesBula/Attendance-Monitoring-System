import "server-only";

import { createHmac } from "node:crypto";

import { fetchSignal } from "@/lib/server/http";
import { getOnePassIssuer } from "@/lib/server/onepass-auth";

/**
 * Server-to-server OnePass deep integration.
 *
 * Verified live against https://onepass-gdbe.onrender.com (2026-12-12):
 * - `client_credentials` (HTTP Basic) issues a token carrying every scope
 *   approved for this OAuth client.
 * - `GET /api/v1/apps` with that token lists this app, including its
 *   numeric id and `allowed_scopes`. Requesting any scope outside
 *   `allowed_scopes` makes `/oauth/authorize` fail with HTTP 403, so
 *   sign-in scopes are intersected with the approved list at runtime.
 * - The data-collection / analytics / health / CardShell endpoints accept
 *   HMAC-SHA256 (`X-OnePass-Signature: sha256=<hex>` over the raw body,
 *   keyed with the client secret) addressed by the NUMERIC app id.
 *   Addressing them by `client_id` returns HTTP 500 upstream, and a
 *   client-credentials bearer token is rejected on those routes.
 */

export const NOTIFICATION_CATEGORY = "attendance";

/** Scopes we would like at sign-in. Intersected with the app's approved
 *  scopes before use — an unapproved scope breaks the whole authorize
 *  redirect (live OnePass returns 403), so it must never be sent blindly. */
export const DESIRED_SIGN_IN_SCOPES = [
  "openid",
  "profile",
  "email",
  "student_id",
  "avatar",
  "qr",
  "notification.send",
  "operator.access",
  "offline_access",
] as const;

const FALLBACK_SAFE_SCOPES = ["openid", "profile", "email", "student_id"];

/** Data this app stores, declared to OnePass for RA 10173 transparency.
 *  Keep in sync with the Firestore writes in /api/checkin and
 *  attendance-notifications. */
export const DATA_COLLECTION_DECLARATIONS = [
  {
    category: "attendance_records",
    purpose:
      "Record which verified members attended ICS events (member identifier returned by OnePass QR verification, verification reference, check-in time, operating event).",
    source: "OnePass organizer QR verification (POST /api/v1/verify/organizer)",
    retention: "One academic year, then deleted",
    consent_required: true,
  },
  {
    category: "operator_activity",
    purpose:
      "Audit which designated tool operator performed each check-in (operator subject id) and event lifecycle changes.",
    source: "Signed-in operator session",
    retention: "One academic year, then deleted",
    consent_required: true,
  },
  {
    category: "notification_dispatches",
    purpose:
      "Prove automated attendance notifications were dispatched exactly once (dispatch id, delivery status, OnePass response code). No message bodies are stored.",
    source: "OnePass Notification API responses",
    retention: "90 days, then deleted",
    consent_required: false,
  },
] as const;

export type AppContext = {
  numericId: string;
  clientId: string;
  allowedScopes: string[];
  redirectUris: string[];
  mode?: string;
  status?: string;
  name?: string;
};

type CcTokenCache = { value: string; expiresAt: number } | null;
let ccCache: CcTokenCache = null;
let appContextCache: { value: AppContext; expiresAt: number } | null = null;

function clientCredentials() {
  const clientId = process.env.ONEPASS_OIDC_CLIENT_ID?.trim();
  const clientSecret = process.env.ONEPASS_OIDC_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

type ServiceTokenFetch = {
  token: string | null;
  status: number;
  /** Machine-readable upstream error (e.g. `invalid_client`), sanitized. */
  errorCode: string | null;
  expiresIn?: number;
};

async function fetchServiceToken(): Promise<ServiceTokenFetch> {
  const creds = clientCredentials();
  if (!creds) return { token: null, status: 0, errorCode: "not_configured" };

  let response: Response;
  try {
    response = await fetch(
      process.env.ONEPASS_OIDC_TOKEN_URL ?? `${getOnePassIssuer()}/oauth/token`,
      {
        method: "POST",
        headers: {
          authorization: `Basic ${Buffer.from(`${creds.clientId}:${creds.clientSecret}`).toString("base64")}`,
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
        },
        body: "grant_type=client_credentials",
        cache: "no-store",
        ...fetchSignal(),
      },
    );
  } catch {
    return { token: null, status: 0, errorCode: "unreachable" };
  }
  if (!response.ok) {
    const rawBody = await response.text().catch(() => "");
    const code = /"(?:error)"\s*:\s*"([a-z_]{3,40})"/.exec(rawBody)?.[1];
    return { token: null, status: response.status, errorCode: code ?? "failed" };
  }
  const tokens = (await response.json().catch(() => null)) as {
    access_token?: string;
    expires_in?: number;
  } | null;
  if (!tokens?.access_token) {
    return { token: null, status: response.status, errorCode: "invalid_response" };
  }
  return {
    token: tokens.access_token,
    status: response.status,
    errorCode: null,
    expiresIn: tokens.expires_in,
  };
}

function cacheServiceToken(result: ServiceTokenFetch): string {
  ccCache = {
    value: result.token as string,
    expiresAt: Date.now() + Math.max((result.expiresIn ?? 3600) - 60, 60) * 1000,
  };
  return ccCache.value;
}

/** Client-credentials access token (cached until shortly before expiry). */
export async function getServiceAccessToken(forceRefresh = false): Promise<string | null> {
  const creds = clientCredentials();
  if (!creds) return null;
  if (!forceRefresh && ccCache && ccCache.expiresAt > Date.now()) return ccCache.value;
  if (forceRefresh) ccCache = null;

  const result = await fetchServiceToken();
  if (!result.token) {
    throw new Error(`OnePass client-credentials token request failed (${result.status})`);
  }
  return cacheServiceToken(result);
}

export type ServiceTokenProbe = {
  ok: boolean;
  status: number;
  /** `invalid_client` = deployment secret rejected — rotate in Console. */
  errorCode: string | null;
};

/**
 * Non-throwing client-credentials probe for `/api/health?probe=1` and the
 * Settings diagnostics. Distinguishes a rejected deployment secret
 * (`invalid_client` — rotate `ONEPASS_OIDC_CLIENT_SECRET` in the Developer
 * Console and update this deployment's env, no code change) from OnePass
 * being unreachable, which previously both surfaced as a bare
 * "app not resolved". Never returns token material.
 */
export async function probeServiceToken(): Promise<ServiceTokenProbe> {
  if (ccCache && ccCache.expiresAt > Date.now()) {
    return { ok: true, status: 200, errorCode: null };
  }
  const result = await fetchServiceToken();
  if (result.token) {
    cacheServiceToken(result);
    return { ok: true, status: result.status, errorCode: null };
  }
  return { ok: false, status: result.status, errorCode: result.errorCode };
}

/** Resolve this app's numeric id + approved scopes. Never throws. */
export async function resolveAppContext(): Promise<AppContext | null> {
  const creds = clientCredentials();
  if (!creds) return null;
  if (appContextCache && appContextCache.expiresAt > Date.now()) return appContextCache.value;

  try {
    const token = await getServiceAccessToken();
    if (!token) return null;
    const response = await fetch(`${getOnePassIssuer()}/api/v1/apps`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      cache: "no-store",
      ...fetchSignal(),
    });
    if (!response.ok) return null;
    const payload = (await response.json().catch(() => null)) as {
      data?: Array<Record<string, unknown>>;
    } | null;
    const app = payload?.data?.find((item) => item.client_id === creds.clientId) ?? payload?.data?.[0];
    if (!app || app.id === undefined || app.id === null) return null;
    const context: AppContext = {
      numericId: String(app.id),
      clientId: creds.clientId,
      allowedScopes: Array.isArray(app.allowed_scopes)
        ? app.allowed_scopes.filter((s): s is string => typeof s === "string")
        : [],
      redirectUris: Array.isArray(app.redirect_uris)
        ? app.redirect_uris.filter((s): s is string => typeof s === "string")
        : [],
      mode: typeof app.mode === "string" ? app.mode : undefined,
      status: typeof app.status === "string" ? app.status : undefined,
      name: typeof app.name === "string" ? app.name : undefined,
    };
    appContextCache = { value: context, expiresAt: Date.now() + 5 * 60 * 1000 };
    return context;
  } catch {
    return null;
  }
}

export function envNumericAppId(): string | null {
  const raw = process.env.ONEPASS_APP_NUMERIC_ID?.trim();
  return raw && /^\d+$/.test(raw) ? raw : null;
}

async function numericAppId(): Promise<string | null> {
  return envNumericAppId() ?? (await resolveAppContext())?.numericId ?? null;
}

/**
 * Scopes to request at sign-in.
 * - Explicit ONEPASS_OIDC_SCOPES wins, verbatim (operator responsibility).
 * - Otherwise the desired set intersected with the scopes OnePass has
 *   approved for this client (live lookup, cached). This is what keeps
 *   sign-in working before an admin approves e.g. `operator.access` or
 *   `offline_access` in the Developer Console: those scopes join the
 *   request automatically once approved, and are omitted until then.
 * - If the live lookup fails, fall back to the always-safe subset.
 */
export async function grantedSignInScopes(): Promise<string> {
  const explicit = process.env.ONEPASS_OIDC_SCOPES?.trim();
  if (explicit) return explicit;

  const context = await resolveAppContext();
  if (context && context.allowedScopes.length > 0) {
    const wanted = DESIRED_SIGN_IN_SCOPES.filter((s) => context.allowedScopes.includes(s));
    return [...new Set(["openid", ...wanted])].join(" ");
  }
  return FALLBACK_SAFE_SCOPES.join(" ");
}

/** Desired scopes before intersection (for health reporting). */
export function desiredSignInScopes(): string[] {
  const explicit = process.env.ONEPASS_OIDC_SCOPES?.trim();
  return explicit ? explicit.split(/\s+/).filter(Boolean) : [...DESIRED_SIGN_IN_SCOPES];
}

function hmacSignature(rawBody: string): string | null {
  const creds = clientCredentials();
  if (!creds) return null;
  return `sha256=${createHmac("sha256", creds.clientSecret).update(rawBody).digest("hex")}`;
}

export type IntegrationResult = {
  ok: boolean;
  status: number;
  data: unknown;
};

async function hmacRequest(
  method: string,
  path: string,
  body?: unknown,
): Promise<IntegrationResult> {
  const numericId = await numericAppId();
  const signature = hmacSignature(body === undefined ? "" : JSON.stringify(body));
  if (!numericId || !signature) {
    return { ok: false, status: 503, data: { error: "integration_not_configured" } };
  }
  const resolvedPath = path.replace("{app}", encodeURIComponent(numericId));
  let response: Response;
  try {
    response = await fetch(`${getOnePassIssuer()}${resolvedPath}`, {
      method,
      headers: {
        accept: "application/json",
        "x-onepass-signature": signature,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      ...fetchSignal(15_000),
    });
  } catch {
    return { ok: false, status: 502, data: { error: "onepass_unavailable" } };
  }
  const text = await response.text().catch(() => "");
  let data: unknown;
  try {
    data = JSON.parse(text) as unknown;
  } catch {
    data = { raw: text.slice(0, 300) };
  }
  return { ok: response.ok, status: response.status, data };
}

export async function declareDataCollection(): Promise<IntegrationResult> {
  return hmacRequest("POST", "/api/v1/developer/apps/{app}/data-collection", {
    declarations: DATA_COLLECTION_DECLARATIONS,
  });
}

export async function getDataCollection(): Promise<IntegrationResult> {
  return hmacRequest("GET", "/api/v1/developer/apps/{app}/data-collection");
}

export async function pushAnalytics(metrics: unknown[]): Promise<IntegrationResult> {
  const numericId = await numericAppId();
  if (!numericId) return { ok: false, status: 503, data: { error: "integration_not_configured" } };
  return hmacRequest("POST", "/api/v1/admin/analytics/push", {
    app_id: numericId,
    timestamp: new Date().toISOString(),
    metrics: metrics.slice(0, 25),
  });
}

export async function pushHealth(
  status: "online" | "degraded" | "offline",
  services: Record<string, string>,
  latencyMs?: number,
): Promise<IntegrationResult> {
  const numericId = await numericAppId();
  if (!numericId) return { ok: false, status: 503, data: { error: "integration_not_configured" } };
  return hmacRequest("POST", "/api/v1/admin/health/push", {
    app_id: numericId,
    status,
    services,
    ...(latencyMs !== undefined ? { latency_ms: latencyMs } : {}),
  });
}

export async function registerCardShellCard(): Promise<IntegrationResult> {
  const numericId = await numericAppId();
  if (!numericId) return { ok: false, status: 503, data: { error: "integration_not_configured" } };
  return hmacRequest("POST", "/api/v1/admin/cardshell/register", {
    app_id: numericId,
    key: "attendance-overview",
    title: "Attendance Overview",
    description: "Check-in volume and attendance service status.",
    accent_color: "#8c1d27",
    visual_key: "chart",
    details_type: "modal",
  });
}

export function hmacHex(rawBody: string): string | null {
  const creds = clientCredentials();
  if (!creds) return null;
  return createHmac("sha256", creds.clientSecret).update(rawBody).digest("hex");
}

export async function getDataDeletionStatus(userId: string): Promise<IntegrationResult> {
  return hmacRequest(
    "GET",
    `/api/v1/developer/apps/{app}/users/${encodeURIComponent(userId)}/data-deletion`,
  );
}

export async function acknowledgeDataDeletion(userId: string): Promise<IntegrationResult> {
  // API reference: POST .../data-deletion/acknowledge. OpenAPI lists
  // POST .../data-deletion as "Acknowledge" — try the documented
  // sub-path first, then the bare path.
  const first = await hmacRequest(
    "POST",
    `/api/v1/developer/apps/{app}/users/${encodeURIComponent(userId)}/data-deletion/acknowledge`,
    {},
  );
  if (first.ok || first.status !== 404) return first;
  return hmacRequest(
    "POST",
    `/api/v1/developer/apps/{app}/users/${encodeURIComponent(userId)}/data-deletion`,
    {},
  );
}

export async function confirmDataDeletion(userId: string): Promise<IntegrationResult> {
  return hmacRequest(
    "DELETE",
    `/api/v1/developer/apps/{app}/users/${encodeURIComponent(userId)}/data/confirm`,
  );
}
