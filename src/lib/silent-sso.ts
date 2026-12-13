/**
 * Client-side guards for the automatic silent-SSO attempt on the landing
 * page (`prompt=none`). Module is client-safe (no `server-only` imports) so
 * both the init component and the sign-in button can share the keys.
 *
 * Flow: landing mounts → attempt once → OnePass either redirects back
 * signed-in, or answers `login_required` and the callback lands on
 * `/?silent=failed`, which blocks further attempts for this tab session.
 * Any explicit sign-in click (button or AdminShell consent request)
 * clears the block, so the post-consent frame reload can retry silently.
 */
export const SILENT_ATTEMPTED_KEY = "onepass-silent-attempted";
export const SILENT_BLOCKED_KEY = "onepass-silent-blocked";

/** Explicit user intent to sign in: allow the next silent attempt. */
export function clearSilentSsoBlock(): void {
  try {
    sessionStorage.removeItem(SILENT_BLOCKED_KEY);
    sessionStorage.removeItem(SILENT_ATTEMPTED_KEY);
  } catch {
    // Storage unavailable (privacy mode): nothing to clear.
  }
}

export function blockSilentSso(): void {
  try {
    sessionStorage.setItem(SILENT_BLOCKED_KEY, "1");
  } catch {
    // Storage unavailable: the `?silent=failed` landing still never
    // attempts (see SilentSsoInit), so no loop is possible.
  }
}
