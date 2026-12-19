"use client";

import { ArrowLeft, CalendarBlank, CheckCircle, MapPin, UsersThree } from "@phosphor-icons/react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { apiFetch } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

type EventDetails = {
  id: string;
  title: string;
  description: string;
  venue: string;
  status: string;
  startsAt: string | null;
  enabledModes: string[];
  registration: {
    enabled: boolean;
    label: string | null;
    opensAt: string | null;
    closesAt: string | null;
  } | null;
};

type AttendanceDetails = {
  count: number;
  participants: Array<{
    displayName: string;
    checkedInAt: string | null;
    method: string;
  }>;
};

type EventDetailsResponse = {
  event: EventDetails;
  canManage: boolean;
  attendance: AttendanceDetails | null;
};

function formatDate(value: string | null): string {
  if (!value) return "Schedule to be confirmed";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Schedule to be confirmed"
    : date.toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      });
}

export function EventDetailsView({ eventId }: { eventId: string }) {
  const [details, setDetails] = useState<EventDetailsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await apiFetch(
        `/api/events/${encodeURIComponent(eventId)}/details`,
        { cache: "no-store" },
      );
      const payload = (await response.json().catch(() => ({}))) as
        | EventDetailsResponse
        | { message?: string };
      if (!response.ok || !("event" in payload)) {
        throw new Error(
          "message" in payload
            ? payload.message ?? "Event details could not be loaded."
            : "Event details could not be loaded.",
        );
      }
      setDetails(payload);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Event details could not be loaded.",
      );
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  useEffect(() => {
    queueMicrotask(() => void load());
  }, [load]);

  return (
    <main className="min-h-screen bg-background px-4 py-8 text-foreground sm:px-6 sm:py-12">
      <div className="mx-auto max-w-3xl">
        <Link
          href="/"
          className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft size={17} aria-hidden="true" />
          Back to events
        </Link>

        {loading ? (
          <Card className="mt-6 p-6 text-sm text-muted-foreground" role="status">
            Loading protected event details…
          </Card>
        ) : error ? (
          <Card className="mt-6 space-y-4 p-6">
            <h1 className="text-xl font-bold">Event details unavailable</h1>
            <p role="alert" className="text-sm leading-6 text-muted-foreground">
              {error}
            </p>
            <Button type="button" variant="outline" onClick={() => void load()}>
              Try again
            </Button>
          </Card>
        ) : details ? (
          <>
            <Card className="mt-6 overflow-hidden">
              <div className="border-b border-border/70 bg-muted/40 p-6 sm:p-8">
                <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">
                  Authenticated event details
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
                    {details.event.title}
                  </h1>
                  <span className="rounded-full border px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                    {details.event.status}
                  </span>
                </div>
                {details.event.description && (
                  <p className="mt-4 max-w-2xl text-sm leading-6 text-muted-foreground">
                    {details.event.description}
                  </p>
                )}
              </div>
              <div className="grid gap-4 p-6 sm:grid-cols-2 sm:p-8">
                <p className="flex items-start gap-3 text-sm">
                  <MapPin size={18} className="mt-0.5 shrink-0 text-primary" />
                  <span>{details.event.venue || "Venue to be confirmed"}</span>
                </p>
                <p className="flex items-start gap-3 text-sm">
                  <CalendarBlank size={18} className="mt-0.5 shrink-0 text-primary" />
                  <span>{formatDate(details.event.startsAt)}</span>
                </p>
                {details.event.registration?.enabled && (
                  <p className="flex items-start gap-3 text-sm sm:col-span-2">
                    <CheckCircle size={18} className="mt-0.5 shrink-0 text-primary" />
                    <span>
                      Registration required
                      {details.event.registration.label
                        ? ` · ${details.event.registration.label}`
                        : ""}
                    </span>
                  </p>
                )}
              </div>
            </Card>

            {details.canManage && details.attendance && (
              <Card className="mt-5 p-6 sm:p-8">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">
                      Operator view
                    </p>
                    <h2 className="mt-2 text-xl font-bold">Attendance</h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {details.attendance.count} checked in
                    </p>
                  </div>
                  {details.event.status === "OPEN" && (
                    <Button asChild>
                      <Link href="/?view=check-in">Open check-in console</Link>
                    </Button>
                  )}
                </div>
                <div className="mt-5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <UsersThree size={16} />
                  Recent verified participants
                </div>
                {details.attendance.participants.length > 0 ? (
                  <ul className="mt-3 divide-y rounded-xl border">
                    {details.attendance.participants.map((participant, index) => (
                      <li
                        key={`${participant.checkedInAt ?? "unknown"}-${index}`}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-3 text-sm"
                      >
                        <span className="font-medium">{participant.displayName}</span>
                        <span className="text-xs text-muted-foreground">
                          {participant.checkedInAt
                            ? formatDate(participant.checkedInAt)
                            : "Time unavailable"}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-3 rounded-xl border border-dashed px-4 py-5 text-sm text-muted-foreground">
                    No verified check-ins yet.
                  </p>
                )}
              </Card>
            )}
          </>
        ) : null}
      </div>
    </main>
  );
}
