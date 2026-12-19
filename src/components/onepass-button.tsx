"use client";

import { CircleNotch } from "@phosphor-icons/react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { requestConsentInShell } from "@/lib/adminshell-bridge";
import { clearSilentSsoBlock } from "@/lib/silent-sso";
import { cn } from "@/lib/utils";

function useFramed(): boolean {
  return useSyncExternalStore(
    () => () => {},
    () => typeof window !== "undefined" && window.parent !== window,
    () => false,
  );
}

/**
 * Official OnePass Sign-In Button (Identity Button Kit, crimson variant).
 * Styles: `.onepass-btn` in globals.css (44px minimum height, rounded glass treatment).
 *
 * The href points at this app's `/api/auth/onepass/start` route rather
 * than a raw /oauth/authorize URL: the start route adds the PKCE
 * challenge, anti-CSRF state, and scope intersection that the raw kit
 * link cannot. Inside the AdminShell iframe the default sign-in asks the
 * parent to run its consent popup (bridge 1.1.0 `requestConsent`) so the
 * admin stays in the shell; the frame reloads afterwards and silent SSO
 * completes sign-in. Custom-href buttons (invite / self check-in, which
 * carry a `returnTo` the parent flow cannot preserve) keep the top-frame
 * navigation, as does any click when no bridge is active.
 */
export function OnePassButton({
  href = "/api/auth/onepass/start",
  label = "Sign in with OnePass",
  className,
}: {
  href?: string;
  label?: string;
  className?: string;
}) {
  const framed = useFramed();
  const [pending, setPending] = useState(false);
  const pendingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (pendingTimer.current) clearTimeout(pendingTimer.current);
    },
    [],
  );

  return (
    <a
      href={href}
      target={framed ? "_top" : undefined}
      rel={framed ? "noopener" : undefined}
      className={cn("onepass-btn onepass-btn--crimson", className)}
      aria-label={pending ? "Opening OnePass sign-in" : label}
      aria-busy={pending}
      aria-disabled={pending}
      onClick={(event) => {
        if (pending) {
          event.preventDefault();
          return;
        }
        // Explicit intent: re-arm silent SSO for the reload that follows.
        clearSilentSsoBlock();
        setPending(true);
        pendingTimer.current = setTimeout(() => {
          setPending(false);
          pendingTimer.current = null;
        }, 15_000);
        if (
          framed &&
          href === "/api/auth/onepass/start" &&
          requestConsentInShell()
        ) {
          event.preventDefault();
        }
      }}
    >
      {pending ? (
        <CircleNotch aria-hidden="true" className="animate-spin" />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src="https://ebula.neocities.org/onepass/assets/onepass-logo.png"
          alt=""
          width={20}
          height={20}
        />
      )}
      <span aria-live="polite">{pending ? "Opening…" : label}</span>
    </a>
  );
}
