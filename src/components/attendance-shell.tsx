"use client";

import { BrowserMultiFormatReader } from "@zxing/browser";
import {
  ArrowClockwise,
  CheckCircle,
  ClipboardText,
  Gear,
  House,
  IdentificationCard,
  MapPin,
  Plus,
  QrCode,
  ShieldCheck,
  UsersThree,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { AdminShellUser } from "@icsnpc/onepass-admin-bridge";

import { EventTicket } from "@/components/event-ticket";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  initAdminShellBridge,
  reportShellHeight,
} from "@/lib/adminshell-bridge";

type View = "overview" | "events" | "operators" | "check-in" | "pass" | "settings";
type EventStatus = "DRAFT" | "SCHEDULED" | "OPEN" | "PAUSED" | "CLOSED";
type AttendanceEvent = {
  id: string;
  title: string;
  venue: string;
  time: string;
  status: EventStatus;
  present: number;
  modes: string[];
};

type OperatorAccessResult = {
  active: boolean;
  permissions: string[];
  can_check_in: boolean;
  scope_missing?: boolean;
  hint?: string;
  message?: string;
};

const navItems: Array<{ id: View; label: string; icon: typeof House }> = [
  { id: "overview", label: "Overview", icon: House },
  { id: "events", label: "Events", icon: ClipboardText },
  { id: "operators", label: "Operators", icon: UsersThree },
  { id: "check-in", label: "Check-in", icon: QrCode },
  { id: "pass", label: "My Pass", icon: IdentificationCard },
  { id: "settings", label: "Settings", icon: Gear },
];

function normalizeEvent(value: Record<string, unknown>): AttendanceEvent {
  const schedule = (value.schedule ?? {}) as Record<string, unknown>;
  const rawTime =
    typeof schedule.autoOpenAt === "string"
      ? schedule.autoOpenAt
      : typeof value.createdAt === "string"
        ? value.createdAt
        : "Schedule pending";
  return {
    id: String(value.id ?? ""),
    title: String(value.title ?? "Untitled event"),
    venue: String(value.venue ?? "Venue to be confirmed"),
    time: formatTime(rawTime),
    status: String(value.status ?? "DRAFT").toUpperCase() as EventStatus,
    present: Number(value.present ?? 0),
    modes: Array.isArray(value.enabledModes) ? value.enabledModes.map(String) : ["QR_SCAN"],
  };
}

function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * Fetch that transparently refreshes an expired OnePass access token
 * once before retrying. Concurrent 401s share a single refresh call —
 * refresh tokens rotate atomically, so parallel refreshes would race
 * and invalidate each other.
 */
let refreshInFlight: Promise<boolean> | null = null;
async function refreshSessionOnce(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = fetch("/api/auth/onepass/refresh", { method: "POST" })
      .then((r) => r.ok)
      .catch(() => false)
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

async function apiFetch(input: RequestInfo | string, init?: RequestInit): Promise<Response> {
  const response = await fetch(input, init);
  if (response.status !== 401) return response;
  const refreshed = await refreshSessionOnce();
  if (!refreshed) {
    // Session is gone (cookies cleared by the refresh route); reload to
    // land on the signed-out landing page.
    window.location.reload();
    return response;
  }
  return fetch(input, init);
}

export function AttendanceShell({
  isAdmin,
  userLabel,
  userPhoto,
  roleLabel,
  memberNumber,
  qrPayload,
}: {
  isAdmin: boolean;
  userLabel?: string;
  userPhoto?: string;
  roleLabel?: string;
  memberNumber?: string;
  qrPayload?: string;
}) {
  const [view, setView] = useState<View>("overview");
  const [events, setEvents] = useState<AttendanceEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [checkInEventId, setCheckInEventId] = useState("");
  const [bridgeUser, setBridgeUser] = useState<AdminShellUser | null>(null);

  // AdminShell iframe bridge: handshake + height reporting when embedded
  // in the OnePass Admin Console canvas; no-op in a normal browser tab.
  useEffect(() => {
    return initAdminShellBridge((user) => setBridgeUser(user));
  }, []);
  useEffect(() => {
    reportShellHeight();
  }, [view, events.length, loading]);

  const loadEvents = useCallback(async () => {
    setLoading(true);
    try {
      const url = isAdmin ? "/api/admin/events" : "/api/operator/events";
      const response = await apiFetch(url, { cache: "no-store" });
      const payload = (await response.json().catch(() => ({}))) as {
        events?: Array<Record<string, unknown>>;
        message?: string;
      };
      if (!response.ok) {
        throw new Error(
          payload.message ??
            "Unable to load attendance events. Sign in with OnePass and try again.",
        );
      }
      setEvents((payload.events ?? []).map(normalizeEvent));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Unable to load attendance events.");
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    queueMicrotask(() => void loadEvents());
  }, [loadEvents]);

  async function createEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const title = String(form.get("title") ?? "").trim();
    const venue = String(form.get("venue") ?? "").trim();
    try {
      const response = await apiFetch("/api/admin/events", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title, venue, enabledModes: ["QR_SCAN"] }),
      });
      const payload = (await response.json().catch(() => ({}))) as Record<string, unknown> & {
        message?: string;
      };
      if (!response.ok) {
        setNotice(
          payload.message ??
            "The event could not be created. Check your OnePass administrator session.",
        );
        return;
      }
      setEvents((current) => [normalizeEvent(payload), ...current]);
      setShowCreate(false);
      setNotice(`${title} was created.`);
    } catch {
      setNotice("The event could not be created. Check your connection and try again.");
    }
  }

  async function updateEventStatus(id: string, status: EventStatus) {
    try {
      const response = await apiFetch("/api/admin/events", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, status }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { message?: string };
        setNotice(payload.message ?? "The event status could not be updated.");
        return;
      }
      setEvents((current) =>
        current.map((item) => (item.id === id ? { ...item, status } : item)),
      );
      setNotice(`Event status updated to ${status.toLowerCase()}.`);
    } catch {
      setNotice("The event status could not be updated. Check your connection and try again.");
    }
  }

  const filteredEvents = useMemo(
    () =>
      events.filter((event) =>
        event.title.toLowerCase().includes(search.toLowerCase()),
      ),
    [events, search],
  );

  const initials = (userLabel ?? "?")
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

  return (
    <div className="min-h-screen bg-muted text-foreground">
      <header className="sticky top-0 z-20 border-b bg-card/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1500px] items-center justify-between px-4 sm:px-8">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="https://eldrex.neocities.org/logo/inventory/logo-2.jpg"
              alt="ICS Attendance"
              className="size-9 border object-cover"
            />
            <div>
              <p className="text-sm font-bold">OnePass</p>
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                AdminShell
              </p>
            </div>
            <span className="hidden h-6 w-px bg-slate-200 sm:block" />
            <span className="hidden text-sm font-medium text-muted-foreground sm:block">
              ICS Attendance
            </span>
          </div>
          <div className="flex items-center gap-3">
            {userLabel && (
              <span className="hidden items-center gap-2 sm:flex">
                {userPhoto ? (
                  // OnePass profile photo URL from the signed-in user's claims.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={userPhoto}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="size-8 rounded-none object-cover"
                  />
                ) : (
                  <span className="grid size-8 place-items-center rounded-none bg-accent text-xs font-bold text-primary">
                    {initials}
                  </span>
                )}
                <span className="max-w-44 truncate text-xs font-medium text-muted-foreground">
                  {userLabel}
                </span>
                {roleLabel && (
                  <span className="rounded-none bg-secondary px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                    {roleLabel}
                  </span>
                )}
              </span>
            )}
            {bridgeUser && (
              <span
                className="hidden border border-emerald-600/40 bg-emerald-50 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-emerald-700 lg:block"
                title={`AdminShell bridge connected as ${bridgeUser.name}`}
              >
                AdminShell connected
              </span>
            )}
            <Button asChild size="sm" variant="destructive">
              <a href="/api/auth/onepass/logout">Sign out</a>
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto flex max-w-[1500px]">
        <aside className="hidden w-64 shrink-0 border-r bg-card px-4 py-6 lg:block">
          <div className="mb-7 rounded-none bg-muted p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Workspace
            </p>
            <p className="mt-2 font-semibold">ICS Attendance</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              Database-backed event operations.
            </p>
          </div>
          <nav aria-label="Attendance navigation" className="space-y-1">
            {navItems.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setView(id)}
                className={`flex w-full items-center gap-3 rounded-none px-3 py-2.5 text-left text-sm font-medium ${
                  view === id
                    ? "bg-accent text-primary"
                    : "text-muted-foreground hover:bg-muted"
                }`}
                aria-current={view === id ? "page" : undefined}
              >
                <Icon size={19} />
                {label}
              </button>
            ))}
          </nav>
        </aside>

        <main className="min-w-0 flex-1 px-4 py-6 sm:px-8 sm:py-9">
          <div className="mx-auto max-w-6xl">
            <div className="mb-6 flex gap-2 overflow-x-auto rounded-none border bg-card p-1 lg:hidden">
              {navItems.map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setView(id)}
                  className={`whitespace-nowrap rounded-none px-3 py-2 text-xs font-semibold ${
                    view === id ? "bg-primary text-white" : "text-muted-foreground"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {notice && (
              <div
                className="mb-6 flex items-start gap-3 rounded-none border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900"
                role="status"
              >
                <CheckCircle size={20} className="mt-0.5 shrink-0" />
                <span>{notice}</span>
                <button
                  type="button"
                  aria-label="Dismiss notice"
                  onClick={() => setNotice("")}
                  className="ml-auto"
                >
                  <X size={17} />
                </button>
              </div>
            )}

            {loading && (
              <div
                className="mb-6 rounded-none border bg-card px-4 py-3 text-sm text-muted-foreground"
                role="status"
              >
                Loading events from Firebase…
              </div>
            )}

            <div key={view} className="animate-rise">
              {view === "overview" && (
                <Overview
                  events={events}
                  canManage={isAdmin}
                  onCreate={() => setShowCreate(true)}
                  onViewEvents={() => setView("events")}
                />
              )}
              {view === "events" && (
                <EventsView
                  events={filteredEvents}
                  search={search}
                  onSearch={setSearch}
                  canManage={isAdmin}
                  onCreate={() => setShowCreate(true)}
                  onStatusChange={updateEventStatus}
                  onUseForCheckin={(id) => {
                    setCheckInEventId(id);
                    setView("check-in");
                  }}
                />
              )}
              {view === "operators" && <OperatorsView events={events} isAdmin={isAdmin} />}
              {view === "check-in" && (
                <CheckInView
                  events={events}
                  isAdmin={isAdmin}
                  eventId={checkInEventId}
                  onEventIdChange={setCheckInEventId}
                  onNotice={setNotice}
                  onCheckedIn={() => void loadEvents()}
                />
              )}
              {view === "pass" && (
                <PassView userLabel={userLabel} memberNumber={memberNumber} qrPayload={qrPayload} />
              )}
              {view === "settings" && <SettingsView onNotice={setNotice} isAdmin={isAdmin} />}
            </div>
          </div>
        </main>
      </div>

      {isAdmin && showCreate && (
        <Modal title="Create event" onClose={() => setShowCreate(false)}>
          <form
            onSubmit={(event) => void createEvent(event)}
            className="space-y-4"
          >
            <Field label="Event title" name="title" placeholder="e.g. Monthly regular meeting" required />
            <Field label="Venue" name="venue" placeholder="e.g. NPC Multipurpose Hall" required />
            <div className="flex justify-end gap-3">
              <Button type="button" variant="outline" onClick={() => setShowCreate(false)}>
                Cancel
              </Button>
              <Button type="submit">Create event</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

function Overview({
  events,
  canManage,
  onCreate,
  onViewEvents,
}: {
  events: AttendanceEvent[];
  canManage: boolean;
  onCreate: () => void;
  onViewEvents: () => void;
}) {
  const active = events.find((event) => event.status === "OPEN");
  return (
    <>
      <PageHeader
        eyebrow="AdminShell · Overview"
        title="Attendance command center"
        description="Manage persisted event check-in without giving operators AdminShell access."
        action={
          canManage ? (
            <button
              type="button"
              onClick={onCreate}
              className="inline-flex items-center gap-2 rounded-none bg-primary px-4 py-2.5 text-sm font-semibold text-white"
            >
              <Plus size={18} /> Create event
            </button>
          ) : undefined
        }
      />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label="Active events"
          value={String(events.filter((event) => event.status === "OPEN").length)}
          detail="Accepting check-ins"
        />
        <Metric
          label="Present recorded"
          value={String(events.reduce((sum, event) => sum + event.present, 0))}
          detail="Across all listed events"
        />
        <Metric label="Events" value={String(events.length)} detail="Persisted in Firebase" />
        <Metric
          label="Open event"
          value={active ? "Live" : "None"}
          detail={active?.title ?? "No event is open"}
        />
      </div>
      <div className="mt-8 rounded-none border bg-card p-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-bold">Events</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Live records loaded from the attendance database.
            </p>
          </div>
          <button
            type="button"
            onClick={onViewEvents}
            className="text-sm font-semibold text-primary"
          >
            View all
          </button>
        </div>
        <div className="mt-5 space-y-3">
          {events.slice(0, 5).map((event) => (
            <div key={event.id} className="flex items-center gap-3 rounded-none border border-slate-100 px-4 py-3">
              <span className="size-2 rounded-none bg-emerald-500" />
              <span className="min-w-0 flex-1 truncate text-sm font-semibold">{event.title}</span>
              <Status status={event.status} />
              <span className="text-xs text-muted-foreground">{event.present} present</span>
            </div>
          ))}
          {events.length === 0 && (
            <EmptyState label="No events found. Create the first event to begin." />
          )}
        </div>
      </div>
    </>
  );
}

const STATUS_BAR: Record<EventStatus, string> = {
  DRAFT: "border-l-slate-400",
  SCHEDULED: "border-l-blue-500",
  OPEN: "border-l-emerald-500",
  PAUSED: "border-l-amber-500",
  CLOSED: "border-l-slate-300",
};

function EventsView({
  events,
  search,
  onSearch,
  canManage,
  onCreate,
  onStatusChange,
  onUseForCheckin,
}: {
  events: AttendanceEvent[];
  search: string;
  onSearch: (value: string) => void;
  canManage: boolean;
  onCreate: () => void;
  onStatusChange: (id: string, status: EventStatus) => void;
  onUseForCheckin: (id: string) => void;
}) {
  return (
    <>
      <PageHeader
        eyebrow="AdminShell · Events"
        title="Events"
        description="Create events and control their persisted lifecycle."
        action={
          canManage ? (
            <button
              type="button"
              onClick={onCreate}
              className="inline-flex items-center gap-2 rounded-none bg-primary px-4 py-2.5 text-sm font-semibold text-white"
            >
              <Plus size={18} /> Create event
            </button>
          ) : undefined
        }
      />
      <Input
        value={search}
        onChange={(event) => onSearch(event.target.value)}
        className="mb-5 h-11 bg-card"
        placeholder="Search events"
        aria-label="Search events"
      />
      <div className="space-y-4">
        {events.map((event) => (
          <article
            key={event.id}
            className={`group relative overflow-hidden border border-l-4 bg-card p-5 transition-shadow hover:shadow-[0_2px_0_0_var(--primary)] ${STATUS_BAR[event.status] ?? "border-l-slate-300"}`}
          >
            {event.status === "OPEN" && <div className="holo-sheen" aria-hidden="true" />}
            <div className="relative flex flex-col justify-between gap-5 lg:flex-row lg:items-center">
              <div>
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="text-lg font-bold">{event.title}</h2>
                  <Status status={event.status} />
                  <span className="text-xs text-muted-foreground">{event.present} present</span>
                </div>
                <p className="mt-2 flex items-center gap-1.5 text-sm text-muted-foreground">
                  <MapPin size={16} />
                  {event.venue}
                  <span>·</span>
                  {event.time}
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  {event.modes.map((mode) => (
                    <span
                      key={mode}
                      className="rounded-none bg-secondary px-2.5 py-1 text-xs font-medium text-muted-foreground"
                    >
                      {mode}
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {event.status === "OPEN" && (
                  <Button type="button" size="sm" onClick={() => onUseForCheckin(event.id)}>
                    <QrCode size={15} /> Check in here
                  </Button>
                )}
                <select
                  value={event.status}
                  disabled={!canManage}
                  onChange={(item) => void onStatusChange(event.id, item.target.value as EventStatus)}
                  className="rounded-none border bg-card px-3 py-2 text-xs font-semibold disabled:opacity-60"
                  aria-label={`Change status for ${event.title}`}
                >
                  <option>DRAFT</option>
                  <option>OPEN</option>
                  <option>SCHEDULED</option>
                  <option>PAUSED</option>
                  <option>CLOSED</option>
                </select>
              </div>
            </div>
          </article>
        ))}
        {events.length === 0 && <EmptyState label="No matching events" />}
      </div>
    </>
  );
}

function OperatorsView({ events, isAdmin }: { events: AttendanceEvent[]; isAdmin: boolean }) {
  const [eventId, setEventId] = useState("");
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<OperatorAccessResult | null>(null);
  const selectable = events.filter((event) => event.status !== "CLOSED");
  const selectedEventId = eventId || selectable[0]?.id || "";

  async function checkAccess() {
    if (!selectedEventId) return;
    setChecking(true);
    try {
      const response = await apiFetch(
        `/api/operator-access?resource_type=event&resource_id=${encodeURIComponent(selectedEventId)}`,
        { cache: "no-store" },
      );
      const payload = (await response.json().catch(() => ({}))) as OperatorAccessResult;
      setResult({
        ...payload,
        active: payload.active === true,
        permissions: Array.isArray(payload.permissions) ? payload.permissions : [],
        can_check_in: payload.can_check_in === true,
      });
    } catch {
      setResult({
        active: false,
        permissions: [],
        can_check_in: false,
        message: "Operator access check failed. Check your connection and try again.",
      });
    } finally {
      setChecking(false);
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="AdminShell · Operators"
        title="Designated operators"
        description="Operator assignments remain governed by OnePass and never grant AdminShell access. This page checks YOUR effective permissions for an event, live from OnePass."
      />
      <div className="rounded-none border border-blue-200 bg-blue-50 p-4 text-sm leading-6 text-blue-950">
        {isAdmin ? (
          <>
            Assign members and permissions in the OnePass Tool Operators console
            (declare <code>scan</code> / <code>manage_checkins</code> in the tool manifest of this app
            tool manifest first). Checking here verifies the token you are signed
            in with right now — sign in as the operator to verify their access.
          </>
        ) : (
          <>
            You are signed in as a member. If an ICS administrator assigned you as
            an operator for an event, your permissions appear here after you pick
            the event and run the check.
          </>
        )}
      </div>
      <section className="mt-6 rounded-none border bg-card p-6">
        <label className="block text-sm font-semibold">
          Event
          <select
            value={selectedEventId}
            onChange={(event) => {
              setEventId(event.target.value);
              setResult(null);
            }}
            className="mt-2 w-full rounded-none border border-input px-3 py-2.5 text-sm"
          >
            <option value="">Select an event</option>
            {selectable.map((event) => (
              <option key={event.id} value={event.id}>
                {event.title} ({event.status.toLowerCase()})
              </option>
            ))}
          </select>
        </label>
        <Button
          type="button"
          onClick={() => void checkAccess()}
          disabled={!selectedEventId || checking}
          className="mt-4"
        >
          {checking ? "Checking OnePass…" : "Check my OnePass access"}
        </Button>

        {result && (
          <div className="mt-5 space-y-3" role="status">
            <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
              {result.can_check_in ? (
                <>
                  <CheckCircle size={20} className="text-emerald-600" />
                  You can run QR check-in for this event.
                </>
              ) : (
                <>
                  <WarningCircle size={20} className="text-amber-600" />
                  No check-in permission for this event.
                </>
              )}
            </p>
            {result.permissions.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {result.permissions.map((permission) => (
                  <span
                    key={permission}
                    className="rounded-none bg-secondary px-2.5 py-1 text-xs font-medium text-foreground/80"
                  >
                    {permission}
                  </span>
                ))}
              </div>
            )}
            {result.scope_missing && (
              <p className="rounded-none border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
                Your sign-in is missing the <code>operator.access</code> scope.
                An ICS admin must approve it for this app in the OnePass
                Developer Console — then sign out and back in.
              </p>
            )}
            {result.hint && !result.scope_missing && (
              <p className="text-sm text-muted-foreground">{result.hint}</p>
            )}
            {result.message && <p className="text-sm text-muted-foreground">{result.message}</p>}
            {!result.can_check_in && !result.scope_missing && !result.hint && !result.message && (
              <p className="text-sm text-muted-foreground">
                Ask an ICS administrator to assign you as an operator for this
                event in the OnePass Tool Operators console.
              </p>
            )}
          </div>
        )}
      </section>
    </>
  );
}

function CheckInView({
  events,
  isAdmin,
  eventId,
  onEventIdChange,
  onNotice,
  onCheckedIn,
}: {
  events: AttendanceEvent[];
  isAdmin: boolean;
  eventId: string;
  onEventIdChange: (id: string) => void;
  onNotice: (message: string) => void;
  onCheckedIn?: () => void;
}) {
  const [manualPayload, setManualPayload] = useState("");
  const [scanning, setScanning] = useState(false);
  const [accessResult, setAccessResult] = useState<{
    eventId: string;
    allowed: boolean;
    hint: string;
  } | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<{ stop: () => void } | null>(null);
  const firedRef = useRef(false);
  const cancelledRef = useRef(false);

  const openEvents = events.filter((event) => event.status === "OPEN");
  const selectedEventId =
    eventId || openEvents[0]?.id || "";

  // Verify this user's OnePass operator permission for the selected event
  // before offering the camera. Administrators bypass operator assignment
  // server-side, so they are always allowed. Derived synchronously where
  // possible; the fetch only fills in the member case.
  const accessState: "checking" | "allowed" | "denied" = !selectedEventId
    ? "denied"
    : isAdmin
      ? "allowed"
      : accessResult && accessResult.eventId === selectedEventId
        ? accessResult.allowed
          ? "allowed"
          : "denied"
        : "checking";
  const accessHint = !selectedEventId
    ? "Open an event first — only OPEN events accept check-ins."
    : isAdmin
      ? "Signed in as administrator — check-in permitted."
      : accessResult && accessResult.eventId === selectedEventId
        ? accessResult.hint
        : "Verifying your OnePass operator access…";

  useEffect(() => {
    if (!selectedEventId || isAdmin) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await apiFetch(
          `/api/operator-access?resource_type=event&resource_id=${encodeURIComponent(selectedEventId)}`,
          { cache: "no-store" },
        );
        const payload = (await response.json().catch(() => ({}))) as OperatorAccessResult;
        if (cancelled) return;
        if (payload.can_check_in) {
          setAccessResult({
            eventId: selectedEventId,
            allowed: true,
            hint: `Operator permission confirmed${payload.permissions?.length ? ` (${payload.permissions.join(", ")})` : ""}.`,
          });
        } else {
          setAccessResult({
            eventId: selectedEventId,
            allowed: false,
            hint: payload.scope_missing
              ? "Your sign-in lacks the operator.access scope. Ask an ICS admin to approve it in the OnePass Developer Console, then sign out and back in."
              : "You are not assigned as an operator for this event. Ask an ICS administrator to assign you in the OnePass Tool Operators console.",
          });
        }
      } catch {
        if (!cancelled) {
          setAccessResult({
            eventId: selectedEventId,
            allowed: false,
            hint: "Operator access could not be verified. Check your connection and retry.",
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedEventId, isAdmin]);

  async function submitPayload(qrPayload: string) {
    const response = await apiFetch("/api/checkin", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        eventId: selectedEventId,
        method: "QR_SCAN",
        qrPayload,
      }),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      message?: string;
      verificationRef?: string;
      displayName?: string;
    };
    if (response.ok) onCheckedIn?.();
    onNotice(
      response.ok
        ? `Check-in accepted${payload.displayName ? ` — ${payload.displayName}` : ""}${payload.verificationRef ? ` · ${payload.verificationRef}` : ""}.`
        : payload.message ?? "Check-in was rejected.",
    );
  }

  async function startScanner() {
    if (!selectedEventId || !videoRef.current) {
      onNotice("Select an OPEN event before starting the camera.");
      return;
    }
    firedRef.current = false;
    cancelledRef.current = false;
    setScanning(true);
    const reader = new BrowserMultiFormatReader();
    let controls: { stop: () => void } | null = null;
    try {
      controls = await reader.decodeFromConstraints(
        { video: { facingMode: { ideal: "environment" } }, audio: false },
        videoRef.current,
        async (result) => {
          if (!result || firedRef.current) return;
          firedRef.current = true;
          controls?.stop();
          controlsRef.current = null;
          setScanning(false);
          try {
            await submitPayload(result.getText());
          } catch {
            onNotice("Check-in request failed. Check your connection and try again.");
          }
        },
      );
      controlsRef.current = controls;
      if (cancelledRef.current) {
        controls.stop();
        controlsRef.current = null;
        setScanning(false);
      }
    } catch (error) {
      controls?.stop();
      controlsRef.current = null;
      setScanning(false);
      onNotice(
        error instanceof Error ? error.message : "Camera access was denied or unavailable.",
      );
    }
  }

  function stopScanner() {
    cancelledRef.current = true;
    controlsRef.current?.stop();
    controlsRef.current = null;
    setScanning(false);
  }

  useEffect(() => () => stopScanner(), []);

  return (
    <>
      <PageHeader
        eyebrow="AdminShell · Check-in"
        title="Check-in station"
        description="Scan a OnePass QR code with the phone camera. OnePass verifies the payload before attendance is recorded."
      />
      <section className="rounded-none border bg-card p-6">
        <label className="block text-sm font-semibold">
          Event
          <select
            value={selectedEventId}
            onChange={(event) => onEventIdChange(event.target.value)}
            disabled={scanning || openEvents.length === 0}
            className="mt-2 w-full rounded-none border border-input px-3 py-2.5 text-sm disabled:opacity-60"
          >
            <option value="">Select an OPEN event</option>
            {openEvents.map((event) => (
              <option key={event.id} value={event.id}>
                {event.title}
              </option>
            ))}
          </select>
        </label>

        {openEvents.length === 0 && (
          <p className="mt-4 rounded-none border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
            No event is OPEN right now. An administrator must open an event
            before check-ins can run.
          </p>
        )}

        {selectedEventId && (
          <p
            className={`mt-4 flex items-start gap-2 rounded-none border px-4 py-3 text-sm ${
              accessState === "allowed"
                ? "border-emerald-200 bg-emerald-50 text-emerald-950"
                : accessState === "denied"
                  ? "border-amber-200 bg-amber-50 text-amber-950"
                  : "border-slate-200 bg-muted text-foreground/80"
            }`}
            role="status"
          >
            {accessState === "allowed" ? (
              <CheckCircle size={18} className="mt-0.5 shrink-0" />
            ) : (
              <WarningCircle size={18} className="mt-0.5 shrink-0" />
            )}
            <span>
              {accessState === "checking" ? "Verifying your OnePass operator access…" : accessHint}
            </span>
          </p>
        )}

        <div className="mt-5 overflow-hidden rounded-none bg-slate-950">
          <video
            ref={videoRef}
            className={`aspect-video w-full object-cover ${scanning ? "block" : "hidden"}`}
            muted
            playsInline
            aria-label="Phone camera QR scanner"
          />
          <div
            className={`${scanning ? "hidden" : "flex"} aspect-video flex-col items-center justify-center gap-3 text-slate-400`}
          >
            <QrCode size={46} />
            <p className="text-sm">Camera is off</p>
          </div>
        </div>
        <div className="mt-5 flex justify-center">
          {scanning ? (
            <Button type="button" variant="outline" size="lg" onClick={stopScanner}>
              Stop camera
            </Button>
          ) : (
            <Button
              type="button"
              size="lg"
              onClick={() => void startScanner()}
              disabled={!selectedEventId || accessState !== "allowed"}
            >
              Start phone camera
            </Button>
          )}
        </div>

        <form
          className="mt-6 border-t pt-5"
          onSubmit={(event) => {
            event.preventDefault();
            const payload = manualPayload.trim();
            if (!payload || !selectedEventId || accessState !== "allowed") return;
            void submitPayload(payload)
              .then(() => setManualPayload(""))
              .catch(() =>
                onNotice("Check-in request failed. Check your connection and try again."),
              );
          }}
        >
          <Label htmlFor="manual-qr">No camera? Paste a QR payload</Label>
          <div className="mt-2 flex gap-2">
            <Input
              id="manual-qr"
              value={manualPayload}
              onChange={(event) => setManualPayload(event.target.value)}
              placeholder="Paste the scanned OnePass QR payload or verification URL…"
              disabled={!selectedEventId || accessState !== "allowed"}
            />
            <Button
              type="submit"
              variant="secondary"
              disabled={!manualPayload.trim() || !selectedEventId || accessState !== "allowed"}
            >
              Verify payload
            </Button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Same verification path as the camera: OnePass organizer verification
            decides validity server-side before anything is recorded.
          </p>
        </form>
      </section>
    </>
  );
}

function PassView({
  userLabel,
  memberNumber,
  qrPayload,
}: {
  userLabel?: string;
  memberNumber?: string;
  qrPayload?: string;
}) {
  return (
    <>
      <PageHeader
        eyebrow="AdminShell · My Pass"
        title="Your OnePass digital pass"
        description="This ticket carries your signed OnePass QR payload. Present it at any ICS event gate — designated operators scan it and OnePass verifies it live."
      />
      <EventTicket
        title="ICS Member Digital ID"
        holderName={userLabel ?? "Signed-in member"}
        memberNumber={memberNumber}
        meta="Navotas Polytechnic College"
        qrValue={qrPayload}
      />
      {!qrPayload && (
        <div className="mt-5 flex flex-wrap items-center gap-3 border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950" role="status">
          <WarningCircle size={18} className="shrink-0" />
          <span className="flex-1">
            Your current sign-in did not include the <code>qr</code> scope, so no
            scannable payload was issued. Sign in again and approve the QR scope
            on the OnePass consent screen to enable this pass.
          </span>
          <Button asChild size="sm" variant="outline">
            <a href="/api/auth/onepass/start?prompt=consent">Sign in again</a>
          </Button>
        </div>
      )}
      <div className="mt-6 grid gap-4 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-muted-foreground">How gates read it</p>
          <p className="mt-2 text-sm leading-6">
            Operators scan with the Check-in station. OnePass returns a verdict
            only (valid member or not) — your student details are never exposed
            to the scanner.
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-muted-foreground">Privacy (RA 10173)</p>
          <p className="mt-2 text-sm leading-6">
            Public verification reveals no name, photo, or student ID. This pass
            shows your own details only to you, on your own signed-in device.
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-muted-foreground">Revocation</p>
          <p className="mt-2 text-sm leading-6">
            If your OnePass access is revoked or your status changes, gates stop
            accepting this pass immediately — verification is always live.
          </p>
        </Card>
      </div>
    </>
  );
}

type HealthProbe = {
  integrations: Record<string, boolean>;
  config: {
    missingEnv: string[];
    firebaseAdminConfigured: boolean;
    notificationCategory: string;
    desiredSignInScopes: string[];
    dataCollectionCategories: string[];
  };
  probe?: {
    appResolved: boolean;
    appMode: string | null;
    appStatus: string | null;
    approvedScopes: string[];
    signInScopes: string[];
    operatorScopeApproved: boolean;
    offlineAccessApproved: boolean;
    dataCollectionDeclared: number | null;
    dataCollectionCategories: string[];
    lastNotificationDispatch: {
      status: string;
      errorCode: string | null;
      updatedAt: string | null;
    } | null;
  };
};

type SyncStep = { name: string; ok: boolean; status: number; detail?: string };
type DispatchRow = {
  dispatchId: string;
  status: string;
  statusCode: number | null;
  errorCode: string | null;
  updatedAt: string | null;
};

const DISPATCH_HINTS: Record<string, string> = {
  admin_tool_required:
    "OnePass requires this app to be designated an approved Admin System (with admin.notification.send) before it can notify administrators. Ask ICS governance to designate it in App Governance.",
  category_not_declared:
    "Declare the “attendance” notification category in this app's OnePass tool manifest (Developer Console).",
  insufficient_scope:
    "Approve notification.send / admin.notification.send for this app in the Developer Console.",
};

function SettingsView({ onNotice, isAdmin }: { onNotice: (message: string) => void; isAdmin: boolean }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [health, setHealth] = useState<HealthProbe | null>(null);
  const [steps, setSteps] = useState<SyncStep[]>([]);
  const [dispatches, setDispatches] = useState<DispatchRow[]>([]);

  const loadDiagnostics = useCallback(async () => {
    try {
      const response = await apiFetch("/api/health?probe=1", { cache: "no-store" });
      const payload = (await response.json().catch(() => null)) as HealthProbe | null;
      if (payload) setHealth(payload);
    } catch {
      // Diagnostics are best-effort; the form below still works.
    }
    try {
      const response = await apiFetch("/api/notifications", { cache: "no-store" });
      const payload = (await response.json().catch(() => ({}))) as {
        dispatches?: DispatchRow[];
      };
      if (response.ok && Array.isArray(payload.dispatches)) {
        setDispatches(payload.dispatches);
      }
    } catch {
      // Non-fatal.
    }
  }, []);

  useEffect(() => {
    if (isAdmin) queueMicrotask(() => void loadDiagnostics());
  }, [isAdmin, loadDiagnostics]);

  async function sendNotification(event: FormEvent) {
    event.preventDefault();
    setSending(true);
    try {
      const response = await apiFetch("/api/notifications", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          target_audience: "admins",
          title,
          body,
          category: "attendance",
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        message?: string;
        error?: string;
      };
      const hint = payload.error ? DISPATCH_HINTS[payload.error] : undefined;
      onNotice(
        response.ok
          ? "Notification sent through OnePass."
          : `${payload.message ?? "Notification was rejected by OnePass."}${hint ? ` ${hint}` : ""}`,
      );
      if (response.ok) {
        setTitle("");
        setBody("");
      }
      void loadDiagnostics();
    } catch {
      onNotice("Notification request failed. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  async function syncIntegration() {
    setSyncing(true);
    setSteps([]);
    try {
      const response = await apiFetch("/api/admin/onepass-sync", { method: "POST" });
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        steps?: SyncStep[];
        message?: string;
      };
      if (Array.isArray(payload.steps)) setSteps(payload.steps);
      onNotice(
        payload.ok
          ? "OnePass integration synced: data-collection declared, CardShell card registered, metrics pushed."
          : payload.message ?? "OnePass sync finished with errors — see step details below.",
      );
      void loadDiagnostics();
    } catch {
      onNotice("OnePass sync failed. Check your connection and try again.");
    } finally {
      setSyncing(false);
    }
  }

  if (!isAdmin) {
    return (
      <>
        <PageHeader
          eyebrow="AdminShell · Settings"
          title="Workspace settings"
          description="Server integrations are checked at runtime. Notifications are sent through OnePass and inherit its consent and scope rules."
        />
        <div className="rounded-none border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
          Administrator access is required for workspace settings and notification sending.
        </div>
      </>
    );
  }

  const probe = health?.probe;
  const lastDispatch = probe?.lastNotificationDispatch ?? dispatches[0];
  const lastHint = lastDispatch?.errorCode
    ? DISPATCH_HINTS[lastDispatch.errorCode]
    : undefined;

  return (
    <>
      <PageHeader
        eyebrow="AdminShell · Settings"
        title="Workspace settings"
        description="Server integrations are checked at runtime. Notifications are sent through OnePass and inherit its consent and scope rules."
      />

      <div className="space-y-4">
        <SettingRow
          icon={<ShieldCheck size={20} />}
          title="OnePass OAuth"
          description={
            probe
              ? `App resolved in OnePass (${probe.appMode ?? "mode unknown"} · ${probe.appStatus ?? "status unknown"}). Sign-in requests: ${probe.signInScopes.join(" ") || "—"}.`
              : "Authorization code with PKCE and server-side token validation."
          }
          status={probe?.appResolved ? "Connected" : "Server enforced"}
        />
        <SettingRow
          icon={<MapPin size={20} />}
          title="Firebase Admin"
          description="Events and attendance are written through the server-only Admin SDK."
          status={health?.config.firebaseAdminConfigured ? "Connected" : "Not configured"}
        />
        <SettingRow
          icon={<UsersThree size={20} />}
          title="Operator permissions"
          description={
            probe
              ? probe.operatorScopeApproved
                ? "operator.access is approved for this app — operator tokens carry it at sign-in."
                : "operator.access is NOT yet approved for this app in the Developer Console. Operator sign-ins work, but OnePass will deny operator checks until an admin approves the scope."
              : "Event access is checked against OnePass on each request."
          }
          status={probe ? (probe.operatorScopeApproved ? "Scope approved" : "Approval needed") : "Runtime checked"}
        />
        <SettingRow
          icon={<ClipboardText size={20} />}
          title="Data collection (RA 10173)"
          description={
            probe?.dataCollectionDeclared === null || probe?.dataCollectionDeclared === undefined
              ? "Run the sync below to declare what this app stores."
              : `${probe.dataCollectionDeclared} categor${probe.dataCollectionDeclared === 1 ? "y" : "ies"} declared to OnePass: ${probe.dataCollectionCategories.join(", ") || "—"}.`
          }
          status={probe?.dataCollectionDeclared ? "Declared" : "Sync needed"}
        />
        <SettingRow
          icon={<CheckCircle size={20} />}
          title="Automated notifications"
          description={
            lastDispatch
              ? `Last dispatch: ${lastDispatch.status}${lastDispatch.errorCode ? ` (${lastDispatch.errorCode})` : ""}${lastDispatch.updatedAt ? ` · ${formatTime(lastDispatch.updatedAt)}` : ""}.${lastHint ? ` ${lastHint}` : ""}`
              : "No automated dispatch recorded yet. Event and check-in notices appear here after the first event."
          }
          status={lastDispatch?.status === "sent" ? "Sending" : lastDispatch ? "Attention needed" : "Idle"}
        />
        {health && health.config.missingEnv.length > 0 && (
          <p className="rounded-none border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-950" role="alert">
            Missing server configuration: {health.config.missingEnv.join(", ")}. Set these in the
            deployment environment (never in browser code), then redeploy.
          </p>
        )}
      </div>

      <section className="mt-8 rounded-none border bg-card p-6">
        <h2 className="font-bold">Sync OnePass integration</h2>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          Declares this app&apos;s data-collection categories in OnePass, registers the
          Attendance Overview CardShell card (an ICS admin must still approve it at
          OnePass → Admin → CardShell), and pushes aggregate metrics + health to the
          Admin Dashboard. Member-level data never leaves this app.
        </p>
        <Button
          type="button"
          onClick={() => void syncIntegration()}
          disabled={syncing}
          className="mt-4"
        >
          <ArrowClockwise size={17} />
          {syncing ? "Syncing…" : "Sync with OnePass"}
        </Button>
        {steps.length > 0 && (
          <ul className="mt-4 space-y-2" role="status">
            {steps.map((step) => (
              <li key={step.name} className="flex items-start gap-2 text-sm">
                {step.ok ? (
                  <CheckCircle size={18} className="mt-0.5 shrink-0 text-emerald-600" />
                ) : (
                  <WarningCircle size={18} className="mt-0.5 shrink-0 text-amber-600" />
                )}
                <span>
                  <code className="font-semibold">{step.name}</code> — HTTP {step.status}
                  {step.detail ? ` · ${step.detail}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-8 rounded-none border bg-card p-6">
        <h2 className="font-bold">Send OnePass notification</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Requires the approved <code>admin.notification.send</code> scope and Admin System
          designation in OnePass. Sent server-to-server in category{" "}
          <code>attendance</code>; recipient preferences remain enforced by OnePass.
        </p>
        <form onSubmit={(event) => void sendNotification(event)} className="mt-4 space-y-3">
          <Field
            label="Title"
            name="notification-title"
            placeholder="Attendance update"
            value={title}
            onChange={setTitle}
            required
          />
          <Field
            label="Message"
            name="notification-body"
            placeholder="Your event is open."
            value={body}
            onChange={setBody}
            required
          />
          <Button disabled={sending} type="submit">
            {sending ? "Sending…" : "Send notification"}
          </Button>
        </form>
        {dispatches.length > 0 && (
          <div className="mt-6">
            <h3 className="text-sm font-semibold">Recent automated dispatches</h3>
            <ul className="mt-2 space-y-1.5 text-sm text-muted-foreground">
              {dispatches.slice(0, 5).map((dispatch) => (
                <li key={dispatch.dispatchId} className="flex flex-wrap gap-x-2">
                  <code>{dispatch.dispatchId}</code>
                  <span>· {dispatch.status}</span>
                  {dispatch.statusCode && <span>· HTTP {dispatch.statusCode}</span>}
                  {dispatch.errorCode && <span>· {dispatch.errorCode}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </>
  );
}

function PageHeader({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div>
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">{eyebrow}</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight">{title}</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">{description}</p>
      </div>
      {action}
    </div>
  );
}

function Metric({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <Card className="p-5">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-3 text-3xl font-bold">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
    </Card>
  );
}

function Status({ status }: { status: EventStatus }) {
  const styles: Record<EventStatus, string> = {
    DRAFT: "bg-secondary text-muted-foreground",
    OPEN: "bg-emerald-50 text-emerald-700",
    SCHEDULED: "bg-blue-50 text-blue-700",
    PAUSED: "bg-amber-50 text-amber-700",
    CLOSED: "bg-secondary text-muted-foreground",
  };
  return (
    <span
      className={`rounded-none px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide ${styles[status]}`}
    >
      {status}
    </span>
  );
}

function EmptyState({ label }: { label: string }) {
  return (
    <div className="rounded-none border border-dashed border-slate-300 p-8 text-center text-sm text-muted-foreground">
      {label}
    </div>
  );
}

function Field({
  label,
  name,
  placeholder,
  type = "text",
  required = false,
  value,
  onChange,
}: {
  label: string;
  name: string;
  placeholder: string;
  type?: string;
  required?: boolean;
  value?: string;
  onChange?: (value: string) => void;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={name}>{label}</Label>
      <Input
        id={name}
        required={required}
        type={type}
        name={name}
        value={value}
        onChange={onChange ? (event) => onChange(event.target.value) : undefined}
        placeholder={placeholder}
      />
    </div>
  );
}

function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
        className="w-full max-w-md rounded-none bg-white p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <h2 id="modal-title" className="text-lg font-bold">
            {title}
          </h2>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="Close dialog"
          >
            <X size={19} />
          </Button>
        </div>
        <div className="mt-5">{children}</div>
      </section>
    </div>
  );
}

function SettingRow({
  icon,
  title,
  description,
  status,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  status: string;
}) {
  return (
    <div className="flex flex-col gap-4 rounded-none border bg-card p-5 sm:flex-row sm:items-center">
      <div className="grid size-10 place-items-center rounded-none bg-accent text-primary">
        {icon}
      </div>
      <div className="flex-1">
        <h2 className="font-bold">{title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      </div>
      <span className="text-xs font-semibold text-emerald-700">{status}</span>
    </div>
  );
}
