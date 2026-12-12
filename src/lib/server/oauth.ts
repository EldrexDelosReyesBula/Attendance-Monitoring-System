import "server-only";

import { createHash, randomBytes } from "node:crypto";
import type { NextResponse } from "next/server";

import { configError } from "@/lib/server/http";

export const ACCESS_TOKEN_COOKIE = "onepass_access_token";
export const REFRESH_TOKEN_COOKIE = "onepass_refresh_token";
export const OAUTH_STATE_COOKIE = "onepass_oauth_state";
export const PKCE_VERIFIER_COOKIE = "onepass_pkce_verifier";
/** Refresh tokens are long-lived; the cookie mirrors that (30 days). */
export const REFRESH_TOKEN_COOKIE_MAX_AGE = 30 * 24 * 60 * 60;

export function oauthConfig() {
  const clientId = process.env.ONEPASS_OIDC_CLIENT_ID;
  const redirectUri = process.env.ONEPASS_REDIRECT_URI;
  const authorizeUrl = process.env.ONEPASS_OIDC_AUTHORIZE_URL;
  const tokenUrl = process.env.ONEPASS_OIDC_TOKEN_URL;
  if (!clientId || !redirectUri || !authorizeUrl || !tokenUrl) {
    throw configError(
      "OnePass OAuth is not configured (ONEPASS_OIDC_CLIENT_ID, ONEPASS_REDIRECT_URI, ONEPASS_OIDC_AUTHORIZE_URL and ONEPASS_OIDC_TOKEN_URL are required)",
    );
  }
  return { clientId, redirectUri, authorizeUrl, tokenUrl };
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
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    maxAge,
    path: "/",
  };
}

export function clearCookie(response: NextResponse, name: string) {
  response.cookies.set(name, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 0,
    path: "/",
  });
}

export function clearSessionCookies(response: NextResponse) {
  clearCookie(response, ACCESS_TOKEN_COOKIE);
  clearCookie(response, REFRESH_TOKEN_COOKIE);
  clearCookie(response, OAUTH_STATE_COOKIE);
  clearCookie(response, PKCE_VERIFIER_COOKIE);
}
