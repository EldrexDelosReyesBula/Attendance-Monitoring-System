import "server-only";

import type { JWTPayload } from "jose";

export type OnePassClaims = JWTPayload & {
  role?: string;
  roles?: string[];
  scoped_roles?: string[];
};

export async function verifyOnePassToken(token: string): Promise<OnePassClaims> {
  const issuer = process.env.ONEPASS_OIDC_ISSUER;
  if (!issuer) throw new Error("OnePass OAuth is not configured");

  const response = await fetch(`${issuer}/oauth/userinfo`, {
    headers: { authorization: `Bearer ${token}`, accept: "application/json" },
    cache: "no-store",
  });
  if (!response.ok) throw new Error("OnePass access token is invalid or expired");

  return await response.json() as OnePassClaims;
}

export async function requireAdmin(token: string | null): Promise<OnePassClaims> {
  if (!token) throw new Error("OnePass administrator token is required");
  const claims = await verifyOnePassToken(token);
  const roles = [claims.role, ...(claims.roles ?? []), ...(claims.scoped_roles ?? [])].filter(Boolean);
  if (!roles.includes("admin")) throw new Error("AdminShell administrator access is required");
  return claims;
}

export async function requireOperator(token: string | null, eventId: string): Promise<OnePassClaims> {
  if (!token) throw new Error("OnePass operator token is required");
  const claims = await verifyOnePassToken(token);
  const roles = [claims.role, ...(claims.roles ?? []), ...(claims.scoped_roles ?? [])].filter(Boolean);
  if (roles.includes("admin")) return claims;

  const issuer = process.env.ONEPASS_OIDC_ISSUER;
  if (!issuer) throw new Error("OnePass OAuth is not configured");
  const query = new URLSearchParams({ resource_type: "event", resource_id: eventId });
  const response = await fetch(`${issuer}/api/v1/operator-access?${query}`, {
    headers: { authorization: `Bearer ${token}`, accept: "application/json" },
    cache: "no-store",
  });
  const access = await response.json().catch(() => ({})) as { active?: boolean; permissions?: string[] };
  if (!response.ok || !access.active || !(access.permissions ?? []).some((permission) => ["scan", "manage_checkins"].includes(permission))) {
    throw new Error("Operator access is not assigned for this event");
  }

  return claims;
}
