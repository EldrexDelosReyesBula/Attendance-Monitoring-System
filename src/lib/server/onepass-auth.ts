import "server-only";

import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";

export type OnePassClaims = JWTPayload & {
  role?: string;
  roles?: string[];
  scoped_roles?: string[];
};

export async function verifyOnePassToken(token: string): Promise<OnePassClaims> {
  const issuer = process.env.ONEPASS_OIDC_ISSUER;
  const jwksUrl = process.env.ONEPASS_OIDC_JWKS_URL;
  const audience = process.env.ONEPASS_OIDC_CLIENT_ID;
  if (!issuer || !jwksUrl || !audience) throw new Error("OnePass OAuth is not configured");

  const jwks = createRemoteJWKSet(new URL(jwksUrl));
  const { payload } = await jwtVerify(token, jwks, { issuer, audience });
  return payload as OnePassClaims;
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
  const scopes = claims.scoped_roles ?? [];
  if (!roles.includes("admin") && !scopes.includes(`attendance:operator:${eventId}`)) {
    throw new Error("Operator access is not assigned for this event");
  }
  return claims;
}
