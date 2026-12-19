"use client";

import Link from "next/link";
import { ArrowClockwise, WarningCircle } from "@phosphor-icons/react";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="dark flex min-h-screen flex-col bg-neutral-950 text-neutral-50">
      <header className="border-b border-white/10">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-4 sm:px-6">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="https://ebula.neocities.org/onepass/app/ics-attendance-logo.webp"
            alt="ICS Attendance"
            className="size-9 shrink-0 rounded-2xl border border-white/15 object-cover"
          />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">ICS Attendance</p>
            <p className="hidden text-[10px] font-semibold uppercase tracking-[0.2em] text-neutral-500 min-[420px]:block">
              Powered by OnePass
            </p>
          </div>
        </div>
      </header>

      <section className="flex flex-1 items-center justify-center px-4 py-16">
        <div className="w-full max-w-md text-center">
          <div className="mx-auto grid size-14 place-items-center border border-red-400/30 bg-red-500/10 text-red-300">
            <WarningCircle size={28} />
          </div>
          <h1 className="mt-6 text-3xl font-bold tracking-tight">
            Something went wrong
          </h1>
          <p className="mt-3 text-sm leading-6 text-neutral-400">
            An unexpected error occurred. Your OnePass session is safe — try
            again, or head back home.
          </p>
          {error.digest && (
            <p className="mt-3 font-mono text-xs text-neutral-600">
              Reference: {error.digest}
            </p>
          )}
          <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
            <button
              type="button"
              onClick={reset}
              className="inline-flex h-11 items-center justify-center gap-2 bg-primary px-5 text-sm font-semibold text-white transition-colors hover:bg-primary/90"
            >
              <ArrowClockwise size={16} /> Try again
            </button>
            <Link
              href="/"
              className="inline-flex h-11 items-center justify-center border border-white/20 px-5 text-sm font-semibold text-neutral-100 transition-colors hover:bg-white/10"
            >
              Back to home
            </Link>
          </div>
        </div>
      </section>

      <footer className="border-t border-white/10 px-4 py-5 text-center text-xs text-neutral-500">
        ICS Attendance · Integrated Computer Society, Navotas Polytechnic
        College
      </footer>
    </main>
  );
}
