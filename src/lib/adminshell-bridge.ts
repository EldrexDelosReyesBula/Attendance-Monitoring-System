"use client";

import {
  createAdminShellBridge,
  type AdminShellBridge,
  type AdminShellUser,
} from "@icsnpc/onepass-admin-bridge";

/**
 * OnePass AdminShell iframe bridge (protocol v1, official
 * @icsnpc/onepass-admin-bridge package).
 *
 * When this app is embedded in the AdminShell canvas
 * (/admin/tools/apps/{clientId}/canvas), the parent validates our origin
 * and we complete the handshake: child sends `ready`, parent replies
 * with sanitized `auth` claims, and we report content height via
 * `resize` so the shell sizes the frame (one scroll experience — the
 * shell's, not nested scrollbars). Outside an iframe this is a no-op.
 */

let activeBridge: AdminShellBridge | null = null;

export function isFramed(): boolean {
  return typeof window !== "undefined" && window.parent !== window;
}

export function initAdminShellBridge(
  onAuth?: (user: AdminShellUser) => void,
): () => void {
  if (typeof window === "undefined" || !isFramed()) return () => {};

  const bridge = createAdminShellBridge();
  activeBridge = bridge;
  bridge.start();
  const unsubscribe = onAuth ? bridge.onAuth(onAuth) : undefined;

  // Report height after layout settles and whenever content size changes.
  let raf = 0;
  const report = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => bridge.reportHeight());
  };
  report();
  const observer =
    typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(report)
      : null;
  if (observer && document.body) observer.observe(document.body);
  window.addEventListener("resize", report);

  return () => {
    cancelAnimationFrame(raf);
    observer?.disconnect();
    window.removeEventListener("resize", report);
    unsubscribe?.();
    bridge.destroy();
    if (activeBridge === bridge) activeBridge = null;
  };
}

/**
 * Ask the AdminShell parent to run its interactive consent flow (bridge
 * 1.1.0+): the parent opens the OnePass authorize page in a top-level
 * popup — a consent screen cannot render inside the sandboxed iframe —
 * and reloads this frame when it closes, at which point the landing
 * page's silent-SSO attempt (`prompt=none`) signs in without a picker.
 * Returns false when no bridge is active (not framed), so callers can
 * fall back to a normal top-frame navigation.
 */
export function requestConsentInShell(): boolean {
  if (!activeBridge) return false;
  activeBridge.requestConsent();
  return true;
}

/** Ask the AdminShell parent to navigate (in-shell for /admin paths). */
export function navigateInShell(url: string): boolean {
  if (!activeBridge) return false;
  activeBridge.navigate(url);
  return true;
}

export function reportShellHeight(): void {
  activeBridge?.reportHeight();
}
