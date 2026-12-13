"use client";

import { useEffect, useRef } from "react";

import {
  blockSilentSso,
  SILENT_ATTEMPTED_KEY,
  SILENT_BLOCKED_KEY,
} from "@/lib/silent-sso";

/**
 * One automatic `prompt=none` sign-in attempt when the landing page renders
 * signed-out. If a OnePass session already exists this signs the user in
 * with no picker and no consent screen (silent SSO); if not, OnePass
 * answers `login_required` and the callback returns here cleanly with
 * `?silent=failed`, which blocks further attempts this tab session — no
 * redirect loop, no error banner. Explicit sign-in clicks clear the block
 * (see `clearSilentSsoBlock`), including the AdminShell consent flow where
 * the parent reloads the frame after its popup closes.
 *
 * The server only renders this when there is no auth error to show and the
 * user has not signed out (sign-out sets the `onepass_silent_blocked`
 * cookie checked in `page.tsx`).
 */
export function SilentSsoInit({
  returnTo,
  silentFailed = false,
}: {
  returnTo?: string;
  silentFailed?: boolean;
}) {
  const attempted = useRef(false);

  useEffect(() => {
    if (attempted.current) return;
    attempted.current = true;

    if (silentFailed) {
      blockSilentSso();
      return;
    }
    try {
      if (sessionStorage.getItem(SILENT_BLOCKED_KEY) === "1") return;
      if (sessionStorage.getItem(SILENT_ATTEMPTED_KEY) === "1") return;
      sessionStorage.setItem(SILENT_ATTEMPTED_KEY, "1");
    } catch {
      // Storage unavailable: still attempt once — the `?silent=failed`
      // landing above guarantees this cannot loop.
    }

    const url = new URL("/api/auth/onepass/start", window.location.origin);
    url.searchParams.set("prompt", "none");
    if (returnTo) url.searchParams.set("returnTo", returnTo);
    window.location.assign(url.toString());
  }, [returnTo, silentFailed]);

  return null;
}
