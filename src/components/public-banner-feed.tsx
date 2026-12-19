"use client";

import { CalendarBlank, MapPin, SignIn } from "@phosphor-icons/react";
import { useEffect, useState } from "react";

import type { PublicEventBanner } from "@/types/event-banner";

function formatDateRange(startsAt: string, endsAt: string): string {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return "Event time to be confirmed";
  }
  const date = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(start);
  const time = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  return start.toDateString() === end.toDateString()
    ? `${date} · ${time.format(start)}–${time.format(end)}`
    : `${time.format(start)} ${date} – ${time.format(end)} ${new Intl.DateTimeFormat(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      }).format(end)}`;
}

export function PublicBannerFeed() {
  const [banners, setBanners] = useState<PublicEventBanner[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void fetch("/api/event-banners")
      .then(async (response) => {
        const payload = (await response.json().catch(() => ({}))) as {
          banners?: PublicEventBanner[];
          message?: string;
        };
        if (!response.ok) {
          throw new Error(payload.message ?? "Event banners could not be loaded.");
        }
        if (!Array.isArray(payload.banners)) {
          throw new Error("The public event feed returned an invalid response.");
        }
        if (active) {
          setBanners(payload.banners);
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Event banners could not be loaded.",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  if (!loading && !error && banners.length === 0) return null;

  return (
    <section
      aria-labelledby="public-events-heading"
      className="border-t border-white/10 bg-neutral-950"
    >
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-red-300">
              Integrated Computer Society
            </p>
            <h2
              id="public-events-heading"
              className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl"
            >
              Upcoming events
            </h2>
            <p className="mt-2 max-w-xl text-sm leading-6 text-neutral-400">
              Public event details. Sign in to see attendance and event access.
            </p>
          </div>
        </div>

        {error ? (
          <p role="alert" className="mt-6 rounded-2xl border border-red-400/30 bg-red-500/10 px-4 py-3 text-sm text-red-100">
            {error}
          </p>
        ) : loading ? (
          <p role="status" className="mt-6 text-sm text-neutral-400">
            Loading public events…
          </p>
        ) : (
          <div className="mt-7 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {banners.map((banner) => (
              <article
                key={banner.eventId}
                className="overflow-hidden rounded-3xl border border-white/10 bg-white/[0.04] shadow-[0_14px_40px_rgba(0,0,0,0.22)]"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={banner.bannerImageUrl}
                  alt=""
                  loading="lazy"
                  className="aspect-[16/9] w-full object-cover"
                />
                <div className="p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-neutral-400">
                      {banner.orgName}
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-1 text-[10px] font-bold tracking-[0.12em] ${
                        banner.statusBadge === "OPEN"
                          ? "bg-emerald-400/15 text-emerald-200"
                          : "bg-sky-400/15 text-sky-200"
                      }`}
                    >
                      {banner.statusBadge}
                    </span>
                  </div>
                  <h3 className="mt-3 text-lg font-bold leading-snug text-white">
                    {banner.title}
                  </h3>
                  <p className="mt-3 flex items-start gap-2 text-sm text-neutral-300">
                    <CalendarBlank size={17} className="mt-0.5 shrink-0 text-red-300" />
                    <span>{formatDateRange(banner.startsAt, banner.endsAt)}</span>
                  </p>
                  <p className="mt-2 flex items-start gap-2 text-sm text-neutral-300">
                    <MapPin size={17} className="mt-0.5 shrink-0 text-red-300" />
                    <span>{banner.venue}</span>
                  </p>
                  <p className="mt-3 inline-flex rounded-full border border-white/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
                    {banner.audienceTag === "CAMPUS_WIDE" ? "Campus-wide" : "ICS"}
                  </p>
                  <a
                    href={`/events/${encodeURIComponent(banner.eventId)}`}
                    className="mt-5 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-red-700 px-4 text-sm font-semibold text-white transition-colors hover:bg-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300"
                  >
                    <SignIn size={17} aria-hidden="true" />
                    Sign in to View Details
                  </a>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
