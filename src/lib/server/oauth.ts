import "server-only";

import { createHash, randomBytes } from "node:crypto";
import type { NextResponse } from "next/server";

import { configError } from "@/lib/server/http";

export const ACCESS_TOKEN_COOKIE = "onepass_access_token";
export const REFRESH_TOKEN_COOKIE = "onepass_refresh_token";
export const OAUTH_STATE_COOKIE = "onepass_oauth_state";
export const OAUTH_RETURN_TO_COOKIE = "onepass_return_to";
/** Set by the start route for `prompt=none` attempts so the callback can
 *  turn `login_required`/`consent_required` into a clean landing (no error
 *  banner) instead of treating a silent probe as a failed sign-in. */
export const OAUTH_SILENT_COOKIE = "onepass_silent_attempt";
/** Set on sign-out: suppresses automatic silent SSO until the user
 *  explicitly signs in again, so logging out never bounces straight back
 *  in. Cleared by the callback on any successful sign-in. */
export const SILENT_BLOCK_COOKIE = "onepass_silent_blocked";

/** Only same-origin relative paths may be used as post-login targets. */
export function sanitizeReturnTo(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    trimmed.length > 512
  ) {
    return null;
  }
  return trimmed;
}
export const PKCE_VERIFIER_COOKIE = "onepass_pkce_verifier";
/** Refresh tokens are long-lived; the cookie mirrors that (30 days). */
export const REFRESH_TOKEN_COOKIE_MAX_AGE = 30 * 24 * 60 * 60;
/** Sign-out suppression of silent SSO mirrors the refresh lifetime. */
export const SILENT_BLOCK_COOKIE_MAX_AGE = REFRESH_TOKEN_COOKIE_MAX_AGE;

export function oauthConfig() {
  const clientId = process.env.ONEPASS_OIDC_CLIENT_ID;
  const redirectUri = process.env.ONEPASS_REDIRECT_URI?.trim() || "";
  const authorizeUrl = process.env.ONEPASS_OIDC_AUTHORIZE_URL;
  const tokenUrl = process.env.ONEPASS_OIDC_TOKEN_URL;
  if (!clientId || !authorizeUrl || !tokenUrl) {
    throw configError(
      "OnePass OAuth is not configured (ONEPASS_OIDC_CLIENT_ID, ONEPASS_OIDC_AUTHORIZE_URL and ONEPASS_OIDC_TOKEN_URL are required)",
    );
  }
  return { clientId, redirectUri, authorizeUrl, tokenUrl };
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

/**
 * Public origin of the incoming request. On serverless platforms
 * (Vercel) `nextUrl.origin` is the internal function origin
 * (`http://localhost:3000`) — NOT the public host — so the Host /
 * X-Forwarded-Host headers are authoritative for redirect derivation.
 */
export function requestOrigin(headers: Headers, fallbackOrigin: string): string {
  const forwardedHost = headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || headers.get("host")?.trim();
  if (!host) return fallbackOrigin;
  const forwardedProto = headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const hostname = host.replace(/:\d+$/, "").toLowerCase();
  const proto =
    forwardedProto || (LOCAL_HOSTS.has(hostname) ? "http" : "https");
  return `${proto}://${host}`;
}

/**
 * Redirect URI for the current environment.
 *
 * Production/preview hosts use the configured ONEPASS_REDIRECT_URI (exact
 * match with the URI registered in the OnePass Developer Console).
 * Localhost development derives `http://localhost:<port>/auth/callback`
 * from the request origin — this must be registered in the console for
 * local sign-in to work (see README); without registration the start
 * route now fails fast with an actionable message instead of bouncing
 * to OnePass's redirect_uri_mismatch error page. The callback derives
 * the same value from its own request origin, so authorize and token
 * exchange always send identical redirect_uri strings.
 */
export function resolveRedirectUri(requestOrigin: string): string {
  const configured = process.env.ONEPASS_REDIRECT_URI?.trim();
  let origin = requestOrigin;
  try {
    origin = new URL(requestOrigin).origin;
  } catch {
    // Keep raw value; URLSearchParams encoding will surface any issue.
  }
  let host = "";
  try {
    host = new URL(origin).hostname.toLowerCase();
  } catch {
    host = "";
  }
  if (LOCAL_HOSTS.has(host)) {
    return `${origin}/auth/callback`;
  }
  if (configured) {
    try {
      // Trust the configured URI only when it belongs to this host. A
      // common deployment mistake is copying the localhost value into
      // the production env (e.g. Vercel) — deriving from the public
      // origin instead keeps production sign-in working, and the start
      // route's registration pre-check still fails fast if the derived
      // URI is not registered in the OnePass Console.
      if (new URL(configured).origin === origin) return configured;
    } catch {
      // fall through to derived
    }
  }
  return `${origin}/auth/callback`;
}

/**
 * Synchronous desired-scope list (env override or the safe subset).
 * The sign-in start route uses `grantedSignInScopes()` from
 * onepass-integration.ts instead, which intersects this desired set
 * with the scopes OnePass has approved for this client. Requesting an
 * unapproved scope (e.g. `operator.access` before an admin approves
 * it) makes OnePass reject the authorize redirect with HTTP 403 —
 * verified live — so the intersection is load-bearing, not cosmetic.
 */
export function oauthScopes(): string {
  return (
    process.env.ONEPASS_OIDC_SCOPES?.trim() ||
    "openid profile email student_id"
  );
}

const ALLOWED_PROMPTS = ["none", "login", "consent", "select_account", "add_account"];

export function sanitizePrompt(value: string | null): string {
  return value && ALLOWED_PROMPTS.includes(value) ? value : "select_account";
}

/**
 * Returns the prompt only when the caller explicitly asked for a valid
 * one. Default sign-in must NOT send `prompt=select_account`: that forces
 * the OnePass account picker on every login even when a valid OnePass
 * session already exists (users report having to "sign in again" and
 * re-pick their account every visit). Omitting prompt lets OnePass use
 * the existing session silently when there is one.
 */
export function sanitizePromptParam(value: string | null): string | null {
  return value && ALLOWED_PROMPTS.includes(value) ? value : null;
}

export function createPkcePair() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function createOAuthState() {
  return randomBytes(24).toString("base64url");
}

export function sessionCookieOptions(maxAge: number) {
  const production = process.env.NODE_ENV === "production";
  return {
    httpOnly: true,
    secure: production,
    // Production: SameSite=None so the session survives inside the
    // OnePass AdminShell cross-site iframe (Lax cookies are withheld
    // there, which left the canvas blank/signed-out). None requires
    // Secure, hence production-only. Dev (http localhost) stays Lax.
    sameSite: (production ? "none" : "lax") as "none" | "lax",
    maxAge,
    path: "/",
  };
}

export function clearCookie(response: NextResponse, name: string) {
  const { secure, sameSite } = sessionCookieOptions(0);
  response.cookies.set(name, "", {
    httpOnly: true,
    secure,
    sameSite,
    maxAge: 0,
    path: "/",
  });
}

export function clearSessionCookies(response: NextResponse) {
  clearCookie(response, ACCESS_TOKEN_COOKIE);
  clearCookie(response, REFRESH_TOKEN_COOKIE);
  clearCookie(response, OAUTH_STATE_COOKIE);
  clearCookie(response, PKCE_VERIFIER_COOKIE);
  clearCookie(response, OAUTH_SILENT_COOKIE);
}
