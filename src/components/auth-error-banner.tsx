"use client";

import { WarningCircle, X } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";

import { OnePassButton } from "@/components/onepass-button";

export function AuthErrorBanner({
  message,
  canRetry,
}: {
  message: string;
  canRetry: boolean;
}) {
  const [visible, setVisible] = useState(true);
  const [exiting, setExiting] = useState(false);
  const dismissTimer = useRef<number | null>(null);
  const removeTimer = useRef<number | null>(null);

  useEffect(() => {
    dismissTimer.current = window.setTimeout(() => setExiting(true), 7_000);
    removeTimer.current = window.setTimeout(() => setVisible(false), 7_280);
    return () => {
      if (dismissTimer.current !== null) window.clearTimeout(dismissTimer.current);
      if (removeTimer.current !== null) window.clearTimeout(removeTimer.current);
    };
  }, []);

  function dismiss() {
    if (dismissTimer.current !== null) window.clearTimeout(dismissTimer.current);
    if (removeTimer.current !== null) window.clearTimeout(removeTimer.current);
    setExiting(true);
    removeTimer.current = window.setTimeout(() => setVisible(false), 280);
  }

  if (!visible) return null;

  return (
    <div
      role="alert"
      className={`mx-auto max-w-5xl px-4 pt-4 transition-all duration-300 ease-out sm:px-6 ${
        exiting ? "translate-y-1 opacity-0" : "translate-y-0 opacity-100"
      }`}
    >
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-3 rounded-2xl border border-rose-400/20 bg-gradient-to-br from-rose-500/[0.12] via-neutral-900/95 to-neutral-900/90 p-4 shadow-[0_14px_38px_-24px_rgba(244,63,94,0.7)] ring-1 ring-white/[0.04] sm:grid-cols-[auto_minmax(0,1fr)_auto_auto] sm:items-center sm:gap-4">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full border border-rose-300/15 bg-rose-400/10 text-rose-200">
          <WarningCircle size={19} weight="fill" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-rose-50">Sign-in issue</p>
          <p className="mt-1 text-sm leading-5 text-rose-100/75">{message}</p>
        </div>
        {canRetry && (
          <OnePassButton
            className="col-start-2 row-start-2 shrink-0 sm:col-start-3 sm:row-start-1"
            label="Try again"
          />
        )}
        <button
          type="button"
          aria-label="Dismiss sign-in error"
          onClick={dismiss}
          className="col-start-3 row-start-1 inline-flex size-8 shrink-0 items-center justify-center rounded-full text-rose-100/60 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-200/70 sm:col-start-4"
        >
          <X size={17} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
