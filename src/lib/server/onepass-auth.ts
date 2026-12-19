import "server-only";

import {
  configError,
  fetchSignal,
  forbidden,
  HttpError,
  unauthorized,
  upstreamError,
} from "@/lib/server/http";

/**
 * OnePass issues HS256 tokens, and its published JWKS contains only an
 * `oct` key identifier with no key material, so local JWT verification is
 * not possible. Access tokens are therefore verified against the live
 * userinfo endpoint on every request (which also reflects revocation and
 * account status immediately), and authorization data (role / is_admin)
 * is read from the userinfo claims, which the live endpoint returns even
 * though the public docs examples omit them.
 */
export type OnePassClaims = {
  sub: string;
  name?: string;
  email?: string;
  email_verified?: boolean;
  student_id?: string;
  course?: string;
  year_level?: string;
  section?: string;
  member_number?: string;
  status?: string;
  role?: string;
  roles?: string[];
  scoped_roles?: string[];
  is_admin?: boolean;
  picture?: string;
  photo_url?: string;
  [key: string]: unknown;
};

export function getOnePassIssuer(): string {
  const issuer = process.env.ONEPASS_OIDC_ISSUER?.trim().replace(/\/+$/, "");
  if (!issuer) {
    throw configError("OnePass OAuth is not configured (ONEPASS_OIDC_ISSUER is missing)");
  }
  return issuer;
}

async function fetchUserInfoOnce(token: string): Promise<OnePassClaims> {
  let response: Response;
  try {
    response = await fetch(`${getOnePassIssuer()}/oauth/userinfo`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      cache: "no-store",
      ...fetchSignal(20_000),
    });
  } catch {
    throw upstreamError();
  }

  if (response.status === 401) {
    throw unauthorized("OnePass access token is invalid or expired");
  }
  if (response.status === 403) {
    const body = await response.text().catch(() => "");
    if (/not active|suspended|deactivated|inactive/i.test(body)) {
      throw forbidden("This OnePass account is not active");
    }
    throw unauthorized("OnePass access token is invalid or expired");
  }
  if (!response.ok) {
    throw upstreamError(`OnePass userinfo request failed (${response.status})`);
  }

  const claims = (await response.json().catch(() => null)) as OnePassClaims | null;
  if (!claims || typeof claims.sub !== "string" || !claims.sub) {
    throw upstreamError("OnePass returned an invalid userinfo response");
  }
  if (
    typeof claims.status === "string" &&
    claims.status.toLowerCase() !== "active"
  ) {
    throw forbidden("This OnePass account is not active");
  }
  return claims;
}

/**
 * Userinfo with one retry on transient failures. OnePass runs on a free
 * Render instance that cold-starts slowly; a single timeout must never
 * be mistaken for "signed out" (it previously bounced valid sessions
 * back to the landing page with no explanation).
 */
export async function fetchUserInfo(token: string): Promise<OnePassClaims> {
  try {
    return await fetchUserInfoOnce(token);
  } catch (error) {
    if (error instanceof HttpError && error.status === 502) {
      await new Promise((resolve) => setTimeout(resolve, 750));
      return fetchUserInfoOnce(token);
    }
    throw error;
  }
}

/** Backwards-compatible name used by existing routes. */
export async function verifyOnePassToken(token: string): Promise<OnePassClaims> {
  return fetchUserInfo(token);
}

export function claimRoles(claims: OnePassClaims): string[] {
  const collect = (value: unknown): string[] => {
    if (typeof value === "string") return [value];
    if (Array.isArray(value)) {
      return value.filter((item): item is string => typeof item === "string");
    }
    return [];
  };

  const roles = [
    ...collect(claims.role),
    ...collect(claims.roles),
    ...collect(claims.scoped_roles),
  ].map((role) => role.toLowerCase());

  if (claims.is_admin === true) roles.push("admin");
  return roles;
}

export function isAdminClaims(claims: OnePassClaims): boolean {
  return claimRoles(claims).includes("admin");
}

export async function requireAdmin(token: string | null): Promise<OnePassClaims> {
  if (!token) throw unauthorized("OnePass administrator sign-in is required");
  const claims = await fetchUserInfo(token);
  if (!isAdminClaims(claims)) {
    throw forbidden("AdminShell administrator access is required");
  }
  return claims;
}

type OperatorAccessResponse = {
  active?: boolean;
  status?: string;
  starts_at?: string | null;
  startsAt?: string | null;
  expires_at?: string | null;
  expiresAt?: string | null;
  permissions?: string[];
  [key: string]: unknown;
};

export type OperatorAccess = {
  /** HTTP status from OnePass (200 when the token carried operator.access). */
  fetchedStatus: number;
  active: boolean;
  permissions: string[];
  /** True when OnePass said the token lacks the operator.access scope. */
  scopeMissing: boolean;
  /** OnePass assignment state, when provided by its live access endpoint. */
  status?: string;
  /** Soonest-expiring assignment's role label (docs: flat + data.role). */
  role?: string;
  /** Assignment schedule boundaries, when reported. */
  startsAt?: string;
  expiresAt?: string;
};

/** Permission keys that authorize QR check-in. The app declares these in
 *  its OnePass tool manifest (`scan`, `manage_checkins`; dotted forms
 *  like `scan.qr` also match). Matching is tolerant of naming variants
 *  an admin may have entered — but view/read-only keys (e.g.
 *  `view.attendance_list`) deliberately do NOT match. */
const CHECKIN_PERMISSION_HINTS = ["scan", "checkin", "check_in", "check-in", "qr", "verify"];

export function hasCheckinPermission(permissions: string[]): boolean {
  return permissions.some((permission) => {
    const normalized = permission.toLowerCase();
    return CHECKIN_PERMISSION_HINTS.some((hint) => normalized.includes(hint));
  });
}

/**
 * Ask OnePass for the token owner's effective operator permissions.
 * Tries the event-scoped assignment first, then tool-wide candidates,
 * because admins may assign either an event resource or the whole tool.
 * Never throws for a well-formed OnePass response; network failures
 * surface as upstreamError.
 */
export async function fetchOperatorAccess(
  token: string,
  eventId?: string,
): Promise<OperatorAccess> {
  const candidates: Array<Record<string, string>> = [];
  if (eventId) {
    candidates.push({ resource_type: "event", resource_id: eventId });
    candidates.push({ resource_type: "event", resource_id: "" });
  }
  candidates.push({});

  let scopeMissing = false;
  let lastStatus = 502;

  for (const params of candidates) {
    const query = new URLSearchParams(
      Object.entries(params).filter(([, v]) => v.length > 0),
    );
    let response: Response;
    try {
      response = await fetch(
        `${getOnePassIssuer()}/api/v1/operator-access${query.toString() ? `?${query}` : ""}`,
        {
          headers: { authorization: `Bearer ${token}`, accept: "application/json" },
          cache: "no-store",
          ...fetchSignal(),
        },
      );
    } catch {
      throw upstreamError();
    }
    lastStatus = response.status;
    const payload = (await response.json().catch(() => ({}))) as OperatorAccessResponse & {
      message?: string;
    };
    const message = typeof payload.message === "string" ? payload.message : "";
    if (message.toLowerCase().includes("operator.access scope")) scopeMissing = true;
    if (response.status === 401) {
      throw unauthorized("OnePass access token is invalid or expired");
    }
    // Current OnePass shape: flat fields plus the same under `data`
    // ({is_operator, role, permissions, expires_at, ...}).
    const data =
      payload.data && typeof payload.data === "object" && !Array.isArray(payload.data)
        ? (payload.data as Record<string, unknown>)
        : {};
    const rawPermissions = Array.isArray(payload.permissions)
      ? payload.permissions
      : data.permissions;
    const permissions = Array.isArray(rawPermissions)
      ? rawPermissions.filter((p): p is string => typeof p === "string")
      : [];
    const statusValue = data.status ?? payload.status;
    const status = typeof statusValue === "string" ? statusValue.toLowerCase() : undefined;
    const isActive = status
      ? status === "active"
      : payload.active === true ||
        payload.is_operator === true ||
        data.is_operator === true ||
        data.active === true;
    const roleValue = data.role ?? payload.role;
    const startsValue =
      data.starts_at ?? data.startsAt ?? payload.starts_at ?? payload.startsAt;
    const expiresValue =
      data.expires_at ?? data.expiresAt ?? payload.expires_at ?? payload.expiresAt;
    const access: OperatorAccess = {
      fetchedStatus: response.status,
      active: response.ok && isActive,
      permissions,
      scopeMissing,
      status,
      role: typeof roleValue === "string" && roleValue ? roleValue : undefined,
      startsAt:
        typeof startsValue === "string" && startsValue ? startsValue : undefined,
      expiresAt:
        typeof expiresValue === "string" && expiresValue ? expiresValue : undefined,
    };
    if (
      !access.active &&
      (access.startsAt ||
        access.expiresAt ||
        (status && !["inactive", "none"].includes(status)))
    ) {
      return access;
    }
    if (access.active && hasCheckinPermission(permissions)) return access;
    // A tool-wide (unfiltered) answer is authoritative; don't keep probing
    // after it. Event-scoped misses fall through to the tool-wide probe.
    if (Object.keys(params).length === 0) return access;
  }

  return { fetchedStatus: lastStatus, active: false, permissions: [], scopeMissing };
}

export async function requireOperator(
  token: string | null,
  eventId: string,
): Promise<OnePassClaims> {
  if (!token) throw unauthorized("OnePass operator sign-in is required");
  const claims = await fetchUserInfo(token);
  if (isAdminClaims(claims)) return claims;

  const access = await fetchOperatorAccess(token, eventId);
  if (access.fetchedStatus === 401) {
    throw unauthorized("OnePass access token is invalid or expired");
  }
  const now = Date.now();
  if (access.startsAt) {
    const startsAt = Date.parse(access.startsAt);
    if (!Number.isFinite(startsAt)) {
      throw forbidden("The operator assignment has an invalid start time");
    }
    if (now < startsAt) {
      throw forbidden("Your scheduled operator assignment has not started yet");
    }
  }
  if (access.expiresAt) {
    const expiresAt = Date.parse(access.expiresAt);
    if (!Number.isFinite(expiresAt)) {
      throw forbidden("The operator assignment has an invalid expiration time");
    }
    if (now >= expiresAt) {
      throw forbidden("Your scheduled operator assignment has expired");
    }
  }
  if (!access.active || !hasCheckinPermission(access.permissions)) {
    throw forbidden(
      access.scopeMissing
        ? "This sign-in does not carry the operator.access scope yet. An ICS admin must approve operator.access for the Attendance app in the OnePass Developer Console, then sign out and back in."
        : "You are not assigned as an operator for this event. Ask an ICS administrator to assign you in the OnePass Tool Operators console (permission: scan).",
    );
  }

  return claims;
}

export type TokenExchangeResult = {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
};

/** Exchange a refresh token for a fresh access token (used after the
 *  1-hour access token expires instead of forcing a full sign-in). */
export async function exchangeRefreshToken(
  refreshToken: string,
): Promise<TokenExchangeResult> {
  const clientId = process.env.ONEPASS_OIDC_CLIENT_ID;
  if (!clientId) {
    throw configError("OnePass OAuth is not configured (ONEPASS_OIDC_CLIENT_ID is missing)");
  }

  let response: Response;
  try {
    response = await fetch(
      process.env.ONEPASS_OIDC_TOKEN_URL ?? `${getOnePassIssuer()}/oauth/token`,
      {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
        },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: refreshToken,
          client_id: clientId,
          ...(process.env.ONEPASS_OIDC_CLIENT_SECRET
            ? { client_secret: process.env.ONEPASS_OIDC_CLIENT_SECRET }
            : {}),
        }),
        cache: "no-store",
        ...fetchSignal(),
      },
    );
  } catch {
    throw upstreamError();
  }

  if (response.status === 401 || response.status === 400 || response.status === 403) {
    throw unauthorized("OnePass session has expired. Please sign in again.");
  }
  if (!response.ok) {
    throw upstreamError(`OnePass token refresh failed (${response.status})`);
  }

  const tokens = (await response.json().catch(() => null)) as TokenExchangeResult | null;
  if (!tokens?.access_token) {
    throw unauthorized("OnePass session has expired. Please sign in again.");
  }
  return tokens;
}

/**
 * For server rendering only: resolve claims from the access-token cookie.
 *
 * Deliberately does NOT exchange the refresh token here: OnePass rotates
 * refresh tokens atomically, and a Server Component cannot write the
 * rotated cookie back (Next.js allows cookie writes only in Route
 * Handlers / Server Functions). Consuming the refresh token during
 * rendering would silently invalidate the cookie copy. When this
 * returns null but a refresh cookie exists, the page redirects to the
 * refresh route handler, which exchanges, stores, and redirects back.
 */
export async function tryResolveSession(
  accessToken: string | undefined,
): Promise<OnePassClaims | null> {
  if (!accessToken) return null;
  try {
    return await fetchUserInfo(accessToken);
  } catch {
    return null;
  }
}

export type SessionResolution =
  | { kind: "signed_in"; claims: OnePassClaims }
  | { kind: "none" }
  | { kind: "invalid_token" }
  | { kind: "unavailable" }
  | { kind: "inactive" };

/**
 * Detailed resolution for the home page so transient OnePass outages are
 * never presented as "signed out": `invalid_token` triggers the refresh
 * redirect, `unavailable` keeps the cookies and shows a retry message,
 * `inactive` shows an account-status message.
 */
export async function tryResolveSessionDetailed(
  accessToken: string | undefined,
): Promise<SessionResolution> {
  if (!accessToken) return { kind: "none" };
  try {
    return { kind: "signed_in", claims: await fetchUserInfo(accessToken) };
  } catch (error) {
    if (error instanceof HttpError && error.status === 401) return { kind: "invalid_token" };
    if (error instanceof HttpError && error.status === 403) return { kind: "inactive" };
    return { kind: "unavailable" };
  }
}
