"use client";

import { useEffect } from "react";

import { initAdminShellBridge } from "@/lib/adminshell-bridge";

/**
 * Completes the AdminShell bridge handshake on pages that render
 * outside the signed-in shell (landing). No-op outside an iframe.
 */
export function AdminShellInit() {
  useEffect(() => initAdminShellBridge(), []);
  return null;
}
