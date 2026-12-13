"use client";

import { BrowserMultiFormatReader } from "@zxing/browser";
import {
  ArrowClockwise,
  CalendarBlank,
  CheckCircle,
  CircleNotch,
  Clock,
  ClipboardText,
  DotsThree,
  Gear,
  House,
  IdentificationCard,
  LinkSimple,
  MagnifyingGlass,
  MapPin,
  Plus,
  QrCode,
  ShieldCheck,
  Trash,
  UsersThree,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { AdminShellUser } from "@icsnpc/onepass-admin-bridge";
import { QRCode as QRCodeSVG } from "react-qr-code";

import { EventTicket } from "@/components/event-ticket";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  initAdminShellBridge,
  reportShellHeight,
} from "@/lib/adminshell-bridge";

type View = "overview" | "events" | "operators" | "check-in" | "pass" | "settings";
type EventStatus = "DRAFT" | "SCHEDULED" | "OPEN" | "PAUSED" | "CLOSED";
type RegistrationConfig = {
  enabled: boolean;
  label?: string;
  opensAt?: string;
  closesAt?: string;
  capacity?: number;
};

type AttendanceEvent = {
  id: string;
  title: string;
  venue: string;
  time: string;
  status: EventStatus;
  present: number;
  modes: string[];
  registration?: RegistrationConfig;
  registrationCount?: number;
};

type MyTicket = {
  eventId: string;
  title: string;
  venue: string;
  status: string;
  phase: string | null;
  registeredAt: string | null;
};

type OperatorAccessResult = {
  active: boolean;
  permissions: string[];
  can_check_in: boolean;
  scope_missing?: boolean;
  hint?: string;
  message?: string;
  role?: string | null;
  expires_at?: string | null;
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
  const rawRegistration =
    value.registration && typeof value.registration === "object"
      ? (value.registration as Record<string, unknown>)
      : undefined;
  return {
    id: String(value.id ?? ""),
    title: String(value.title ?? "Untitled event"),
    venue: String(value.venue ?? "Venue to be confirmed"),
    time: formatTime(rawTime),
    status: String(value.status ?? "DRAFT").toUpperCase() as EventStatus,
    present: Number(value.present ?? 0),
    modes: Array.isArray(value.enabledModes) ? value.enabledModes.map(String) : ["QR_SCAN"],
    registration: rawRegistration
      ? {
          enabled: rawRegistration.enabled === true,
          label:
            typeof rawRegistration.label === "string" ? rawRegistration.label : undefined,
          opensAt:
            typeof rawRegistration.opensAt === "string"
              ? rawRegistration.opensAt
              : undefined,
          closesAt:
            typeof rawRegistration.closesAt === "string"
              ? rawRegistration.closesAt
              : undefined,
          capacity:
            typeof rawRegistration.capacity === "number"
              ? rawRegistration.capacity
              : undefined,
        }
      : undefined,
    registrationCount:
      typeof value.registrationCount === "number" ? value.registrationCount : 0,
  };
}

/** Client mirror of the server registration phase derivation. */
function registrationPhase(
  event: AttendanceEvent,
  now: Date = new Date(),
): "disabled" | "upcoming" | "open" | "closed" {
  const config = event.registration;
  if (!config?.enabled) return "disabled";
  const time = now.getTime();
  if (config.opensAt && time < Date.parse(config.opensAt)) return "upcoming";
  if (config.closesAt && time > Date.parse(config.closesAt)) return "closed";
  return "open";
}

function registrationIsFull(event: AttendanceEvent): boolean {
  const capacity = event.registration?.capacity;
  return (
    typeof capacity === "number" &&
    capacity > 0 &&
    (event.registrationCount ?? 0) >= capacity
  );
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

/** Inline loading indicator for buttons/actions (paired with text). */
function Spinner({ size = 16 }: { size?: number }) {
  return <CircleNotch size={size} className="animate-spin shrink-0" aria-hidden="true" />;
}

export function AttendanceShell({
  isAdmin,
  userLabel,
  userPhoto,
  roleLabel,
  memberNumber,
  qrPayload,
  initialView,
  inviteCode,
  inviteEvent,
  email,
  studentId,
  selfCheckinEventId,
  selfCheckinToken,
}: {
  isAdmin: boolean;
  userLabel?: string;
  userPhoto?: string;
  roleLabel?: string;
  memberNumber?: string;
  qrPayload?: string;
  initialView?: View;
  inviteCode?: string;
  inviteEvent?: { code: string; title: string; venue: string; status: string };
  email?: string;
  studentId?: string;
  selfCheckinEventId?: string;
  selfCheckinToken?: string;
}) {
  const [view, setView] = useState<View>(initialView ?? "overview");
  const [events, setEvents] = useState<AttendanceEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [checkInEventId, setCheckInEventId] = useState("");
  const [bridgeUser, setBridgeUser] = useState<AdminShellUser | null>(null);
  const [creating, setCreating] = useState(false);
  // Plain members don't see operator-only pages. Capability = the token
  // carries operator.access (probe once; assignments are checked live
  // per event inside those pages).
  const [operatorCapable, setOperatorCapable] = useState<boolean | null>(
    isAdmin ? true : null,
  );
  // True when the current sign-in predates operator.access approval: the
  // token lacks the scope, so operator pages stay hidden except Operators
  // itself, which explains the fix (sign out and back in).
  const [operatorScopeMissing, setOperatorScopeMissing] = useState(false);

  useEffect(() => {
    if (isAdmin) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await apiFetch(
          "/api/operator-access?resource_type=event&resource_id=__scope_probe__",
          { cache: "no-store" },
        );
        const payload = (await response.json().catch(() => ({}))) as {
          scope_missing?: boolean;
        };
        if (!cancelled) {
          setOperatorCapable(payload.scope_missing !== true);
          setOperatorScopeMissing(payload.scope_missing === true);
        }
      } catch {
        if (!cancelled) setOperatorCapable(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  const visibleNav = navItems.filter(({ id }) => {
    if (isAdmin || operatorCapable) return true;
    // Scope-missing sign-ins keep the Operators page visible: it carries
    // the "sign in again" recovery action instead of a dead end.
    if (operatorScopeMissing && id === "operators") return true;
    return id === "overview" || id === "pass" || id === "settings";
  });

  // Deep links (?view=) to hidden pages fall back to Home for plain members.
  const activeView: View =
    !isAdmin &&
    operatorCapable === false &&
    (view === "events" ||
      view === "check-in" ||
      (view === "operators" && !operatorScopeMissing))
      ? "overview"
      : view;
  const [inviteBanner, setInviteBanner] = useState(inviteEvent ?? null);
  const [inviteDismissed, setInviteDismissed] = useState(false);
  const [inviteFor, setInviteFor] = useState<AttendanceEvent | null>(null);
  const [registrationFor, setRegistrationFor] = useState<AttendanceEvent | null>(null);
  const [myTickets, setMyTickets] = useState<MyTicket[]>([]);
  const [registrationBusyId, setRegistrationBusyId] = useState<string | null>(null);

  // Redeem the invite once per browser session (counts one use).
  useEffect(() => {
    if (!inviteCode) return;
    const storageKey = `invite-redeemed-${inviteCode}`;
    try {
      if (sessionStorage.getItem(storageKey)) return;
      sessionStorage.setItem(storageKey, "1");
    } catch {
      // storage unavailable — redeem anyway
    }
    let cancelled = false;
    void (async () => {
      try {
        const response = await apiFetch("/api/invite/redeem", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code: inviteCode }),
        });
        const payload = (await response.json().catch(() => ({}))) as {
          event?: { id: string; title: string; venue: string; status: string };
        };
        if (!cancelled && response.ok && payload.event) {
          setInviteBanner({ code: inviteCode, ...payload.event });
        }
      } catch {
        // Banner from server lookup remains as fallback.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [inviteCode]);
  const [pendingStatusId, setPendingStatusId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<AttendanceEvent | null>(null);
  const [deleting, setDeleting] = useState(false);
  const creationKeyRef = useRef<string>("");

  // Auto-dismiss notices so stale success banners don't linger.
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  const openCreate = useCallback(() => {
    creationKeyRef.current =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `key-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setShowCreate(true);
  }, []);

  // AdminShell iframe bridge: handshake + height reporting when embedded
  // in the OnePass Admin Console canvas; no-op in a normal browser tab.
  useEffect(() => {
    return initAdminShellBridge((user) => setBridgeUser(user));
  }, []);
  useEffect(() => {
    reportShellHeight();
  }, [view, events.length, loading]);

  const [moreOpen, setMoreOpen] = useState(false);
  const primaryNavIds: View[] = isAdmin
    ? ["overview", "events", "check-in"]
    : operatorCapable
      ? ["overview", "check-in", "pass"]
      : ["overview", "pass", "settings"];
  const primaryNav = visibleNav.filter((item) => primaryNavIds.includes(item.id));
  const moreNav = visibleNav.filter((item) => !primaryNavIds.includes(item.id));
  const navLabel = (id: View, label: string) =>
    id === "settings" && !isAdmin ? "Account" : label;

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

  const registeredIds = useMemo(
    () => new Set(myTickets.map((ticket) => ticket.eventId)),
    [myTickets],
  );

  const loadMyTickets = useCallback(async () => {
    if (isAdmin) return;
    try {
      const response = await apiFetch("/api/registrations/mine", {
        cache: "no-store",
      });
      const payload = (await response.json().catch(() => ({}))) as {
        tickets?: MyTicket[];
      };
      if (response.ok && Array.isArray(payload.tickets)) {
        setMyTickets(payload.tickets);
      }
    } catch {
      // Tickets are best-effort here; registration actions still work.
    }
  }, [isAdmin]);

  useEffect(() => {
    queueMicrotask(() => void loadMyTickets());
  }, [loadMyTickets]);

  async function registerForEvent(event: AttendanceEvent) {
    if (registrationBusyId) return;
    setRegistrationBusyId(event.id);
    try {
      const response = await apiFetch("/api/registrations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ eventId: event.id }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        message?: string;
      };
      if (!response.ok) {
        setNotice(payload.message ?? "Registration failed. Please try again.");
        return;
      }
      await loadMyTickets();
      void loadEvents();
      setNotice(`Registered for “${event.title}”. Your ticket is in My Pass.`);
    } catch {
      setNotice("Registration failed. Check your connection and try again.");
    } finally {
      setRegistrationBusyId(null);
    }
  }

  async function cancelRegistration(event: AttendanceEvent) {
    if (registrationBusyId) return;
    setRegistrationBusyId(event.id);
    try {
      const response = await apiFetch(
        `/api/registrations?eventId=${encodeURIComponent(event.id)}`,
        { method: "DELETE" },
      );
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as {
          message?: string;
        };
        setNotice(payload.message ?? "Registration could not be cancelled.");
        return;
      }
      setMyTickets((current) =>
        current.filter((ticket) => ticket.eventId !== event.id),
      );
      void loadEvents();
      setNotice(`Registration cancelled for “${event.title}”.`);
    } catch {
      setNotice("Registration could not be cancelled. Check your connection.");
    } finally {
      setRegistrationBusyId(null);
    }
  }

  async function createEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating) return;
    const form = new FormData(event.currentTarget);
    const title = String(form.get("title") ?? "").trim();
    const venue = String(form.get("venue") ?? "").trim();
    setCreating(true);
    try {
      const response = await apiFetch("/api/admin/events", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title,
          venue,
          enabledModes: ["QR_SCAN"],
          idempotencyKey: creationKeyRef.current || undefined,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as Record<string, unknown> & {
        message?: string;
        deduplicated?: boolean;
      };
      if (!response.ok) {
        setNotice(
          payload.message ??
            "The event could not be created. Check your OnePass administrator session.",
        );
        return;
      }
      const createdEvent = normalizeEvent(payload);
      setEvents((current) =>
        current.some((item) => item.id === createdEvent.id)
          ? current
          : [createdEvent, ...current],
      );
      creationKeyRef.current = "";
      setShowCreate(false);
      setNotice(`${title} was created.`);
    } catch {
      setNotice("The event could not be created. Check your connection and try again.");
    } finally {
      setCreating(false);
    }
  }

  async function updateEventStatus(id: string, status: EventStatus) {
    if (pendingStatusId) return;
    setPendingStatusId(id);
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
      setNotice(
        status === "OPEN"
          ? "Event opened — members have been notified."
          : `Event status updated to ${status.toLowerCase()}.`,
      );
    } catch {
      setNotice("The event status could not be updated. Check your connection and try again.");
    } finally {
      setPendingStatusId(null);
    }
  }

  async function deleteEvent(eventToDelete: AttendanceEvent) {
    if (deleting) return;
    setDeleting(true);
    try {
      const response = await apiFetch(
        `/api/admin/events?id=${encodeURIComponent(eventToDelete.id)}`,
        { method: "DELETE" },
      );
      const payload = (await response.json().catch(() => ({}))) as { message?: string };
      if (!response.ok) {
        setNotice(payload.message ?? "The event could not be deleted.");
        return;
      }
      setEvents((current) => current.filter((item) => item.id !== eventToDelete.id));
      setPendingDelete(null);
      setNotice(`Deleted “${eventToDelete.title}”.`);
    } catch {
      setNotice("The event could not be deleted. Check your connection and try again.");
    } finally {
      setDeleting(false);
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
        <div className="flex h-16 w-full items-center justify-between px-4 sm:px-8">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="https://eldrex.neocities.org/logo/inventory/logo-2.jpg"
              alt="ICS Attendance"
              className="size-9 border object-cover"
            />
            <div>
              <p className="text-sm font-bold leading-tight">ICS Attendance</p>
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                OnePass · AdminShell
              </p>
            </div>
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

      <div className="flex w-full">
        <aside className="sticky top-16 hidden h-[calc(100dvh-4rem)] w-64 shrink-0 flex-col border-r bg-card lg:flex">
          <nav aria-label="Attendance navigation" className="flex-1 space-y-1 px-3 py-5">
            {visibleNav.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setView(id)}
                className={`flex min-h-11 w-full items-center gap-3 px-3 text-left text-sm font-medium transition-colors ${
                  view === id
                    ? "bg-accent font-semibold text-primary shadow-[inset_3px_0_0_var(--primary)]"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
                aria-current={view === id ? "page" : undefined}
              >
                <Icon size={19} />
                {id === "settings" && !isAdmin ? "Account" : label}
              </button>
            ))}
          </nav>
        </aside>

        <main className="min-w-0 flex-1 px-4 pb-24 pt-6 sm:px-8 sm:pt-9 lg:pb-9">
          <div className="mx-auto max-w-6xl">

            {inviteBanner && !inviteDismissed && (
              <div className="mb-6 flex flex-wrap items-center gap-3 border border-l-4 border-l-emerald-500 bg-card px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-emerald-700">
                    Invited · {inviteBanner.code}
                  </p>
                  <p className="truncate text-sm font-semibold">
                    {inviteBanner.title}
                    <span className="font-normal text-muted-foreground">
                      {" "}· {inviteBanner.venue}
                      {inviteBanner.status ? ` · ${inviteBanner.status}` : ""}
                    </span>
                  </p>
                </div>
                <Button type="button" size="sm" onClick={() => setView("pass")}>
                  Show my pass
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Dismiss invitation"
                  onClick={() => setInviteDismissed(true)}
                >
                  <X size={16} />
                </Button>
              </div>
            )}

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

            {loading && events.length === 0 && (
              <div className="space-y-4" role="status">
                <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                  <Spinner size={16} /> Loading your events…
                </p>
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-9 w-72 max-w-full" />
                {isAdmin ? (
                  <>
                    <div className="grid grid-cols-2 gap-3 pt-2 sm:gap-4 xl:grid-cols-4">
                      <Skeleton className="h-28 w-full" />
                      <Skeleton className="h-28 w-full" />
                      <Skeleton className="hidden h-28 w-full sm:block" />
                      <Skeleton className="hidden h-28 w-full sm:block" />
                    </div>
                    <Skeleton className="h-44 w-full" />
                  </>
                ) : (
                  <>
                    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
                      <Skeleton className="h-28 w-full" />
                      <Skeleton className="h-28 w-full" />
                    </div>
                    <Skeleton className="h-20 w-full" />
                    <Skeleton className="h-20 w-full" />
                    <Skeleton className="h-20 w-full" />
                  </>
                )}
              </div>
            )}

            {!(loading && events.length === 0) && (
            <div key={activeView} className="animate-fade">
              {selfCheckinEventId && selfCheckinToken ? (
                <SelfCheckInView eventId={selfCheckinEventId} token={selfCheckinToken} onNotice={setNotice} />
              ) : (
              <>
              {activeView === "overview" && (
                <Overview
                  events={events}
                  canManage={isAdmin}
                  onCreate={openCreate}
                  onViewEvents={() => setView("events")}
                  userLabel={userLabel}
                  operatorCapable={operatorCapable === true}
                  onOpenPass={() => setView("pass")}
                  onOpenCheckin={(id) => {
                    setCheckInEventId(id);
                    setView("check-in");
                  }}
                  registeredIds={registeredIds}
                  registrationBusyId={registrationBusyId}
                  onRegister={(event) => void registerForEvent(event)}
                  onCancelRegistration={(event) => void cancelRegistration(event)}
                  ticketCount={myTickets.length}
                />
              )}
              {activeView === "events" && (
                <EventsView
                  events={filteredEvents}
                  search={search}
                  onSearch={setSearch}
                  canManage={isAdmin}
                  onCreate={openCreate}
                  onStatusChange={updateEventStatus}
                  onUseForCheckin={(id) => {
                    setCheckInEventId(id);
                    setView("check-in");
                  }}
                  onDeleteRequest={setPendingDelete}
                  pendingStatusId={pendingStatusId}
                  onInviteRequest={setInviteFor}
                  registeredIds={registeredIds}
                  registrationBusyId={registrationBusyId}
                  onRegister={(event) => void registerForEvent(event)}
                  onCancelRegistration={(event) => void cancelRegistration(event)}
                  onRegistrationRequest={setRegistrationFor}
                />
              )}
              {activeView === "operators" && <OperatorsView events={events} isAdmin={isAdmin} />}
              {activeView === "check-in" && (
                <CheckInView
                  events={events}
                  isAdmin={isAdmin}
                  eventId={checkInEventId}
                  onEventIdChange={setCheckInEventId}
                  onNotice={setNotice}
                  onCheckedIn={() => void loadEvents()}
                />
              )}
              {activeView === "pass" && (
                <PassView
                  userLabel={userLabel}
                  memberNumber={memberNumber}
                  qrPayload={qrPayload}
                  tickets={myTickets}
                  onBrowseEvents={() => setView("events")}
                />
              )}
              {activeView === "settings" && (
                <SettingsView
                  onNotice={setNotice}
                  isAdmin={isAdmin}
                  userLabel={userLabel}
                  userPhoto={userPhoto}
                  email={email}
                  memberNumber={memberNumber}
                  studentId={studentId}
                  roleLabel={roleLabel}
                  onOpenPass={() => setView("pass")}
                />
              )}
              </>
              )}
            </div>
            )}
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
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" disabled={creating} className="w-full sm:w-auto" onClick={() => setShowCreate(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={creating} className="w-full sm:w-auto">
                {creating ? <Spinner /> : null}
                {creating ? "Creating…" : "Create event"}
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {pendingDelete && (
        <Modal title="Delete event" onClose={() => !deleting && setPendingDelete(null)}>
          <p className="text-sm leading-6 text-muted-foreground">
            Delete <strong className="text-foreground">“{pendingDelete.title}”</strong> and its
            {pendingDelete.present > 0 ? ` ${pendingDelete.present} attendance record(s)` : " attendance records"}?
            This cannot be undone.
          </p>
          <div className="mt-5 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" className="w-full sm:w-auto" disabled={deleting} onClick={() => setPendingDelete(null)}>
              Keep event
            </Button>
            <Button type="button" variant="destructive" className="w-full sm:w-auto" disabled={deleting} onClick={() => void deleteEvent(pendingDelete)}>
              {deleting ? <Spinner /> : null}
              {deleting ? "Deleting…" : "Delete event"}
            </Button>
          </div>
        </Modal>
      )}

      {inviteFor && (
        <InviteModal
          event={inviteFor}
          onClose={() => setInviteFor(null)}
          onNotice={setNotice}
        />
      )}

      {registrationFor && (
        <RegistrationModal
          event={registrationFor}
          onClose={() => setRegistrationFor(null)}
          onNotice={setNotice}
          onSaved={(eventId, registration) => {
            setEvents((current) =>
              current.map((item) =>
                item.id === eventId ? { ...item, registration } : item,
              ),
            );
            setRegistrationFor(null);
          }}
        />
      )}

      {/* Mobile bottom navigation: 3 primaries + More sheet */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-30 border-t bg-card pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        {moreOpen && moreNav.length > 0 && (
          <>
            <button
              type="button"
              aria-label="Close menu"
              className="fixed inset-0 z-0"
              onClick={() => setMoreOpen(false)}
            />
            <div className="relative z-10 border-b bg-card shadow-[0_-8px_30px_rgba(0,0,0,0.12)]">
              {moreNav.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setView(id);
                    setMoreOpen(false);
                  }}
                  className={`flex min-h-12 w-full items-center gap-3 px-5 text-sm font-medium ${
                    view === id ? "text-primary" : "text-foreground"
                  }`}
                  aria-current={view === id ? "page" : undefined}
                >
                  <Icon size={20} />
                  {navLabel(id, label)}
                </button>
              ))}
            </div>
          </>
        )}
        <div className="relative z-10 flex">
          {primaryNav.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setView(id);
                setMoreOpen(false);
              }}
              className={`flex min-h-16 flex-1 flex-col items-center justify-center gap-1 px-1 text-[11px] font-semibold ${
                view === id
                  ? "text-primary shadow-[inset_0_3px_0_var(--primary)]"
                  : "text-muted-foreground"
              }`}
              aria-current={view === id ? "page" : undefined}
            >
              <Icon size={21} />
              {navLabel(id, label)}
            </button>
          ))}
          {moreNav.length > 0 && (
            <button
              type="button"
              onClick={() => setMoreOpen((open) => !open)}
              aria-expanded={moreOpen}
              className={`flex min-h-16 flex-1 flex-col items-center justify-center gap-1 px-1 text-[11px] font-semibold ${
                moreNav.some((item) => item.id === view)
                  ? "text-primary shadow-[inset_0_3px_0_var(--primary)]"
                  : moreOpen
                    ? "text-foreground"
                    : "text-muted-foreground"
              }`}
            >
              <DotsThree size={21} />
              More
            </button>
          )}
        </div>
      </nav>
    </div>
  );
}

type InviteRow = {
  code: string;
  uses: number;
  revoked: boolean;
  createdAt: string | null;
};

function InviteModal({
  event,
  onClose,
  onNotice,
}: {
  event: AttendanceEvent;
  onClose: () => void;
  onNotice: (message: string) => void;
}) {
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [fresh, setFresh] = useState<{ code: string; url: string } | null>(null);

  const inviteUrl = (code: string) =>
    typeof window !== "undefined" ? `${window.location.origin}/?invite=${code}` : `/?invite=${code}`;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await apiFetch(
        `/api/admin/events/invites?eventId=${encodeURIComponent(event.id)}`,
        { cache: "no-store" },
      );
      const payload = (await response.json().catch(() => ({}))) as {
        invites?: InviteRow[];
      };
      if (response.ok && Array.isArray(payload.invites)) setInvites(payload.invites);
    } catch {
      // keep list empty; generation still works
    } finally {
      setLoading(false);
    }
  }, [event.id]);

  useEffect(() => {
    queueMicrotask(() => void load());
  }, [load]);

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      onNotice(`${label} copied.`);
    } catch {
      onNotice(text);
    }
  }

  async function generate() {
    if (generating) return;
    setGenerating(true);
    try {
      const response = await apiFetch("/api/admin/events/invites", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ eventId: event.id }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        code?: string;
        url?: string;
        message?: string;
      };
      if (!response.ok || !payload.code) {
        onNotice(payload.message ?? "Invite could not be generated.");
        return;
      }
      const created = { code: payload.code, url: payload.url ?? inviteUrl(payload.code) };
      setFresh(created);
      setInvites((current) => [
        { code: created.code, uses: 0, revoked: false, createdAt: new Date().toISOString() },
        ...current,
      ]);
    } catch {
      onNotice("Invite could not be generated. Check your connection.");
    } finally {
      setGenerating(false);
    }
  }

  async function revoke(code: string) {
    const response = await apiFetch(
      `/api/admin/events/invites?code=${encodeURIComponent(code)}`,
      { method: "DELETE" },
    ).catch(() => null);
    if (response?.ok) {
      setInvites((current) =>
        current.map((item) => (item.code === code ? { ...item, revoked: true } : item)),
      );
      onNotice(`Invite ${code} revoked.`);
    } else {
      onNotice("Invite could not be revoked.");
    }
  }

  return (
    <Modal title={`Invite · ${event.title}`} onClose={onClose}>
      <div className="space-y-5">
        <div>
          <Button type="button" disabled={generating} onClick={() => void generate()}>
            {generating ? <Spinner /> : null}
            {generating ? "Generating…" : "Generate invite code + URL"}
          </Button>
        </div>

        {fresh && (
          <div className="flex flex-wrap items-center gap-4 border bg-muted/50 p-4">
            <div className="bg-white p-2">
              <QRCodeSVG value={fresh.url} size={104} bgColor="#ffffff" fgColor="#09090b" />
            </div>
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-muted-foreground">
                Code · {fresh.code}
              </p>
              <p className="truncate text-xs">{fresh.url}</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => void copyText(fresh.code, "Code")}>
                  Copy code
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => void copyText(fresh.url, "Link")}>
                  Copy link
                </Button>
              </div>
            </div>
          </div>
        )}

        <div>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-muted-foreground">
            Existing invites
          </p>
          {loading ? (
            <div className="mt-3 space-y-2" role="status" aria-label="Loading invites">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
            </div>
          ) : invites.length === 0 ? (
            <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
              <LinkSimple size={16} className="shrink-0" /> None yet — generate
              the first invite above.
            </p>
          ) : (
            <ul className="mt-2 divide-y border">
              {invites.map((invite) => (
                <li key={invite.code} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                  <span className="font-mono font-bold">{invite.code}</span>
                  <span className="text-xs text-muted-foreground">
                    {invite.revoked ? "Revoked" : `${invite.uses} use${invite.uses === 1 ? "" : "s"}`}
                  </span>
                  <span className="ml-auto flex gap-1">
                    <Button type="button" size="sm" variant="ghost" onClick={() => void copyText(inviteUrl(invite.code), "Link")}>
                      Copy link
                    </Button>
                    {!invite.revoked && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="text-destructive hover:text-destructive"
                        onClick={() => void revoke(invite.code)}
                      >
                        Revoke
                      </Button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  );
}

type RegistrantRow = {
  memberId: string;
  name: string | null;
  email: string | null;
  memberNumber: string | null;
  studentId: string | null;
  status: string;
  phase: string | null;
  registeredAt: string | null;
};

function toLocalInputValue(iso?: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function RegistrationModal({
  event,
  onClose,
  onNotice,
  onSaved,
}: {
  event: AttendanceEvent;
  onClose: () => void;
  onNotice: (message: string) => void;
  onSaved: (eventId: string, registration: RegistrationConfig) => void;
}) {
  const initial = event.registration;
  const [enabled, setEnabled] = useState(initial?.enabled ?? false);
  const [label, setLabel] = useState(initial?.label ?? "");
  const [opensAt, setOpensAt] = useState(toLocalInputValue(initial?.opensAt));
  const [closesAt, setClosesAt] = useState(toLocalInputValue(initial?.closesAt));
  const [capacity, setCapacity] = useState(
    initial?.capacity ? String(initial.capacity) : "",
  );
  const [saving, setSaving] = useState(false);
  const [rows, setRows] = useState<RegistrantRow[]>([]);
  const [count, setCount] = useState(event.registrationCount ?? 0);
  const [loadingRows, setLoadingRows] = useState(true);

  const load = useCallback(async () => {
    setLoadingRows(true);
    try {
      const response = await apiFetch(
        `/api/admin/registrations?eventId=${encodeURIComponent(event.id)}`,
        { cache: "no-store" },
      );
      const payload = (await response.json().catch(() => ({}))) as {
        registrations?: RegistrantRow[];
        registeredCount?: number;
      };
      if (response.ok && Array.isArray(payload.registrations)) {
        setRows(payload.registrations);
        setCount(payload.registeredCount ?? 0);
      }
    } catch {
      // List is best-effort; the config form still saves.
    } finally {
      setLoadingRows(false);
    }
  }, [event.id]);

  useEffect(() => {
    queueMicrotask(() => void load());
  }, [load]);

  async function save(formEvent: FormEvent) {
    formEvent.preventDefault();
    if (saving) return;
    setSaving(true);
    const registration: RegistrationConfig = {
      enabled,
      label: label.trim() || undefined,
      opensAt: opensAt ? new Date(opensAt).toISOString() : undefined,
      closesAt: closesAt ? new Date(closesAt).toISOString() : undefined,
      capacity: capacity.trim() ? Number(capacity) : undefined,
    };
    try {
      const response = await apiFetch("/api/admin/events", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: event.id, registration }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        message?: string;
      };
      if (!response.ok) {
        onNotice(payload.message ?? "Registration phase could not be saved.");
        return;
      }
      onSaved(event.id, registration);
      onNotice("Registration phase saved.");
    } catch {
      onNotice("Registration phase could not be saved. Check your connection.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={`Registration · ${event.title}`} onClose={onClose}>
      <form onSubmit={(formEvent) => void save(formEvent)} className="space-y-4">
        <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
          <input
            type="checkbox"
            className="size-5 shrink-0 accent-primary"
            checked={enabled}
            onChange={(change) => setEnabled(change.target.checked)}
          />
          Registration enabled — members must register to get a ticket and
          check in
        </label>
        <Field
          label="Phase label"
          name="registration-label"
          placeholder="e.g. Phase 1 · Early registration"
          value={label}
          onChange={setLabel}
        />
        <Field
          label="Opens at (optional)"
          name="registration-opens"
          type="datetime-local"
          placeholder=""
          value={opensAt}
          onChange={setOpensAt}
        />
        <Field
          label="Closes at (optional)"
          name="registration-closes"
          type="datetime-local"
          placeholder=""
          value={closesAt}
          onChange={setClosesAt}
        />
        <Field
          label="Capacity (optional)"
          name="registration-capacity"
          type="number"
          placeholder="Unlimited"
          value={capacity}
          onChange={setCapacity}
        />
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="outline"
            className="w-full sm:w-auto"
            disabled={saving}
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button type="submit" className="w-full sm:w-auto" disabled={saving}>
            {saving ? <Spinner /> : null}
            {saving ? "Saving…" : "Save phase"}
          </Button>
        </div>
      </form>

      <div className="mt-6 border-t pt-5">
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-muted-foreground">
          Registrants · {count} registered
        </p>
        {loadingRows ? (
          <div className="mt-3 space-y-2" role="status" aria-label="Loading registrants">
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
          </div>
        ) : rows.length === 0 ? (
          <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
            <ClipboardText size={16} className="shrink-0" /> No registrations
            yet.
          </p>
        ) : (
          <ul className="mt-3 divide-y border">
            {rows.map((row) => (
              <li key={row.memberId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">
                    {row.name ?? row.memberId}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {[row.email, row.memberNumber, row.studentId]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <span
                  className={`px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                    row.status === "registered"
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-secondary text-muted-foreground"
                  }`}
                >
                  {row.status}
                </span>
                <span className="text-xs text-muted-foreground">
                  {row.registeredAt ? formatTime(row.registeredAt) : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}

function Overview({
  events,
  canManage,
  onCreate,
  onViewEvents,
  userLabel,
  onOpenPass,
  onOpenCheckin,
  operatorCapable,
  registeredIds,
  registrationBusyId,
  onRegister,
  onCancelRegistration,
  ticketCount,
}: {
  events: AttendanceEvent[];
  canManage: boolean;
  onCreate: () => void;
  onViewEvents: () => void;
  userLabel?: string;
  onOpenPass: () => void;
  onOpenCheckin: (id: string) => void;
  operatorCapable?: boolean;
  registeredIds?: Set<string>;
  registrationBusyId?: string | null;
  onRegister?: (event: AttendanceEvent) => void;
  onCancelRegistration?: (event: AttendanceEvent) => void;
  ticketCount?: number;
}) {
  const active = events.find((event) => event.status === "OPEN");
  const firstName = (userLabel ?? "Member").split(/\s+/)[0];

  if (!canManage) {
    const openEvents = events.filter((event) => event.status === "OPEN");
    const registrableEvents = events.filter(
      (event) => event.status === "SCHEDULED" && event.registration?.enabled,
    );
    return (
      <>
        <PageHeader
          eyebrow="AdminShell · Home"
          title={`Hello, ${firstName}`}
          description="Your events and pass, in one place."
        />
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Card className="p-4 sm:p-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-muted-foreground">My pass</p>
            <p className="mt-2 text-sm text-muted-foreground">
              {ticketCount && ticketCount > 0
                ? `${ticketCount} event ticket${ticketCount === 1 ? "" : "s"} ready.`
                : "Your OnePass QR for event gates."}
            </p>
            <Button type="button" className="mt-4 w-full sm:w-auto" onClick={onOpenPass}>
              <IdentificationCard size={16} /> {ticketCount ? "View my tickets" : "Show my pass"}
            </Button>
          </Card>
          {operatorCapable && (
            <Card className="p-4 sm:p-5">
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-muted-foreground">Check-in</p>
              <p className="mt-2 text-sm text-muted-foreground">
                {openEvents.length > 0
                  ? `${openEvents.length} event${openEvents.length === 1 ? "" : "s"} open now.`
                  : "No events are open right now."}
              </p>
              <Button type="button" variant="outline" className="mt-4 w-full sm:w-auto" onClick={onViewEvents}>
                <QrCode size={16} /> {openEvents.length > 0 ? "Open events" : "View events"}
              </Button>
            </Card>
          )}
        </div>

        <h2 className="mb-3 mt-8 text-base font-bold">Open now</h2>
        {openEvents.length === 0 ? (
          <EmptyState
            icon={<QrCode />}
            title="Nothing open yet"
            description="When an admin opens an event, it appears here — and in your OnePass notifications."
            action={
              <Button type="button" variant="outline" onClick={onViewEvents}>
                View events
              </Button>
            }
          />
        ) : (
          <div className="space-y-3">
            {openEvents.map((event) => (
              <div key={event.id} className="flex flex-wrap items-center gap-3 border border-l-4 border-l-emerald-500 bg-card px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{event.title}</p>
                  <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                    <MapPin size={13} /> {event.venue} · {event.time}
                  </p>
                  {onRegister && onCancelRegistration && (
                    <RegistrationAction
                      event={event}
                      registered={registeredIds?.has(event.id) ?? false}
                      busy={registrationBusyId === event.id}
                      onRegister={onRegister}
                      onCancel={onCancelRegistration}
                    />
                  )}
                </div>
                <Status status={event.status} />
                {operatorCapable ? (
                  <Button type="button" size="sm" onClick={() => onOpenCheckin(event.id)}>
                    <QrCode size={15} /> Check in here
                  </Button>
                ) : (
                  <Button type="button" size="sm" variant="outline" onClick={onOpenPass}>
                    <IdentificationCard size={15} /> Show my pass
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
        {registrableEvents.length > 0 && (
          <>
            <h2 className="mb-3 mt-8 text-base font-bold">Upcoming events</h2>
            <div className="space-y-3">
              {registrableEvents.map((event) => (
                <div key={event.id} className="flex flex-wrap items-center gap-3 border border-l-4 border-l-blue-500 bg-card px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{event.title}</p>
                    <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                      <MapPin size={13} /> {event.venue} · {event.time}
                    </p>
                    {onRegister && onCancelRegistration && (
                      <RegistrationAction
                        event={event}
                        registered={registeredIds?.has(event.id) ?? false}
                        busy={registrationBusyId === event.id}
                        onRegister={onRegister}
                        onCancel={onCancelRegistration}
                      />
                    )}
                  </div>
                  <Status status={event.status} />
                </div>
              ))}
            </div>
          </>
        )}
      </>
    );
  }
  return (
    <>
      <PageHeader
        eyebrow="AdminShell · Overview"
        title="Attendance command center"
        description="Events at a glance."
        action={
          canManage ? (
            <button
              type="button"
              onClick={onCreate}
              className="flex w-full items-center justify-center gap-2 rounded-none bg-primary px-4 py-2.5 text-sm font-semibold text-white sm:w-auto"
            >
              <Plus size={18} /> Create event
            </button>
          ) : undefined
        }
      />
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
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
      <div className="mt-8 rounded-none border bg-card p-4 sm:p-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-bold">Events</h2>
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
            <div key={event.id} className="flex flex-wrap items-center gap-3 rounded-none border border-slate-100 px-4 py-3">
              <span className="size-2 rounded-none bg-emerald-500" />
              <span className="min-w-0 flex-1 truncate text-sm font-semibold">{event.title}</span>
              <Status status={event.status} />
              <span className="text-xs text-muted-foreground">{event.present} present</span>
            </div>
          ))}
          {events.length === 0 && (
            <EmptyState
              icon={<ClipboardText />}
              title="No events yet"
              description="Create the first event to begin."
              action={
                canManage ? (
                  <Button type="button" onClick={onCreate}>
                    <Plus size={16} /> Create event
                  </Button>
                ) : undefined
              }
            />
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
  onDeleteRequest,
  pendingStatusId,
  onInviteRequest,
  registeredIds,
  registrationBusyId,
  onRegister,
  onCancelRegistration,
  onRegistrationRequest,
}: {
  events: AttendanceEvent[];
  search: string;
  onSearch: (value: string) => void;
  canManage: boolean;
  onCreate: () => void;
  onStatusChange: (id: string, status: EventStatus) => void;
  onUseForCheckin: (id: string) => void;
  onDeleteRequest: (event: AttendanceEvent) => void;
  pendingStatusId: string | null;
  onInviteRequest: (event: AttendanceEvent) => void;
  registeredIds?: Set<string>;
  registrationBusyId?: string | null;
  onRegister?: (event: AttendanceEvent) => void;
  onCancelRegistration?: (event: AttendanceEvent) => void;
  onRegistrationRequest?: (event: AttendanceEvent) => void;
}) {
  return (
    <>
      <PageHeader
        eyebrow="AdminShell · Events"
        title="Events"
        description="Create and manage events."
        action={
          canManage ? (
            <button
              type="button"
              onClick={onCreate}
              className="flex w-full items-center justify-center gap-2 rounded-none bg-primary px-4 py-2.5 text-sm font-semibold text-white sm:w-auto"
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
            className={`border border-l-4 bg-card p-4 sm:p-5 ${STATUS_BAR[event.status] ?? "border-l-slate-300"}`}
          >
            <div className="relative flex flex-col justify-between gap-5 lg:flex-row lg:items-center">
              <div>
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="min-w-0 text-base font-bold sm:text-lg">{event.title}</h2>
                  <Status status={event.status} />
                  {canManage && (
                    <span className="text-xs text-muted-foreground">{event.present} present</span>
                  )}
                </div>
                <p className="mt-2 flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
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
                {canManage ? (
                  <p className="mt-3 text-xs text-muted-foreground">
                    {event.registration?.enabled
                      ? `${event.registration.label ?? "Registration"} · ${event.registrationCount ?? 0} registered`
                      : "Registration off"}
                  </p>
                ) : (
                  onRegister &&
                  onCancelRegistration && (
                    <RegistrationAction
                      event={event}
                      registered={registeredIds?.has(event.id) ?? false}
                      busy={registrationBusyId === event.id}
                      onRegister={onRegister}
                      onCancel={onCancelRegistration}
                    />
                  )
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {event.status === "OPEN" && (
                  <Button type="button" size="sm" onClick={() => onUseForCheckin(event.id)}>
                    <QrCode size={15} /> Check in here
                  </Button>
                )}
                {pendingStatusId === event.id && <Spinner />}
                {canManage && (
                  <select
                    value={event.status}
                    disabled={pendingStatusId === event.id}
                    onChange={(item) => void onStatusChange(event.id, item.target.value as EventStatus)}
                    className="h-11 rounded-none border bg-card px-3 text-base font-semibold disabled:opacity-60 sm:h-9 sm:text-xs"
                    aria-label={`Change status for ${event.title}`}
                  >
                    <option>DRAFT</option>
                    <option>OPEN</option>
                    <option>SCHEDULED</option>
                    <option>PAUSED</option>
                    <option>CLOSED</option>
                  </select>
                )}
                {canManage && onRegistrationRequest && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Registration phase for ${event.title}`}
                    onClick={() => onRegistrationRequest(event)}
                  >
                    <ClipboardText size={17} />
                  </Button>
                )}
                {canManage && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Invite link for ${event.title}`}
                    onClick={() => onInviteRequest(event)}
                  >
                    <LinkSimple size={17} />
                  </Button>
                )}
                {canManage && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    aria-label={`Delete ${event.title}`}
                    onClick={() => onDeleteRequest(event)}
                  >
                    <Trash size={17} />
                  </Button>
                )}
              </div>
            </div>
          </article>
        ))}
        {events.length === 0 &&
          (search ? (
            <EmptyState
              icon={<MagnifyingGlass />}
              title="No matching events"
              description={`Nothing matches “${search}”. Try a different search.`}
              action={
                <Button type="button" variant="outline" onClick={() => onSearch("")}>
                  Clear search
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={<CalendarBlank />}
              title="No events yet"
              description="Events will appear here once an admin creates one."
              action={
                canManage ? (
                  <Button type="button" onClick={onCreate}>
                    <Plus size={16} /> Create event
                  </Button>
                ) : undefined
              }
            />
          ))}
      </div>
    </>
  );
}

function OperatorsView({ events, isAdmin }: { events: AttendanceEvent[]; isAdmin: boolean }) {
  const selectable = events.filter((event) => event.status !== "CLOSED").slice(0, 20);
  const [rows, setRows] = useState<Record<string, OperatorAccessResult>>({});
  const [checking, setChecking] = useState(false);
  const [anyScopeMissing, setAnyScopeMissing] = useState(false);

  const checkAll = useCallback(async () => {
    const targets = events.filter((event) => event.status !== "CLOSED").slice(0, 20);
    if (isAdmin || targets.length === 0) return;
    setChecking(true);
    try {
      const entries = await Promise.all(
        targets.map(async (event) => {
          try {
            const response = await apiFetch(
              `/api/operator-access?resource_type=event&resource_id=${encodeURIComponent(event.id)}`,
              { cache: "no-store" },
            );
            const payload = (await response.json().catch(() => ({}))) as OperatorAccessResult;
            return [
              event.id,
              {
                ...payload,
                active: payload.active === true,
                permissions: Array.isArray(payload.permissions) ? payload.permissions : [],
                can_check_in: payload.can_check_in === true,
              },
            ] as const;
          } catch {
            return [
              event.id,
              { active: false, permissions: [], can_check_in: false } as OperatorAccessResult,
            ] as const;
          }
        }),
      );
      const next: Record<string, OperatorAccessResult> = {};
      let scopeMissing = false;
      for (const [id, result] of entries) {
        next[id] = result;
        if (result.scope_missing) scopeMissing = true;
      }
      setRows(next);
      setAnyScopeMissing(scopeMissing);
    } finally {
      setChecking(false);
    }
  }, [isAdmin, events]);

  useEffect(() => {
    queueMicrotask(() => void checkAll());
  }, [checkAll]);

  const assignedCount = isAdmin
    ? selectable.length
    : Object.values(rows).filter((r) => r.can_check_in).length;

  return (
    <>
      <PageHeader
        eyebrow="AdminShell · Operators"
        title="Your operator access"
        description="Live from OnePass, per event."
        action={
          !isAdmin ? (
            <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={() => void checkAll()} disabled={checking}>
              {checking ? <Spinner /> : null}
              {checking ? "Checking…" : "Check again"}
            </Button>
          ) : undefined
        }
      />

      {isAdmin ? (
        <div className="flex items-start gap-3 border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950" role="status">
          <CheckCircle size={18} className="mt-0.5 shrink-0" />
          <span>
            You’re signed in as an administrator — check-in is permitted for every event.
            Assign member operators in OnePass → Tool Operators.
          </span>
        </div>
      ) : anyScopeMissing ? (
        <div className="flex flex-wrap items-center gap-3 border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950" role="status">
          <WarningCircle size={18} className="shrink-0" />
          <span className="flex-1">
            This sign-in lacks <code>operator.access</code>. An ICS admin must approve it in the
            OnePass Console — then sign in again.
          </span>
          <Button asChild size="sm" variant="outline">
            <a href="/api/auth/onepass/start?prompt=consent">Sign in again</a>
          </Button>
        </div>
      ) : (
        <div className="border bg-card px-4 py-3 text-sm" role="status">
          {checking && Object.keys(rows).length === 0
            ? "Checking your assignments…"
            : assignedCount > 0
              ? `You can run check-in for ${assignedCount} event${assignedCount === 1 ? "" : "s"}.`
              : "No operator assignments yet. Ask an ICS administrator to assign you to an event."}
        </div>
      )}

      <section className="mt-6 border bg-card">
        {checking && Object.keys(rows).length === 0 ? (
          <div className="space-y-3 p-5" role="status" aria-label="Checking operator access">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : selectable.length === 0 ? (
          <p className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
            <UsersThree size={18} className="shrink-0" /> No active events to
            check yet.
          </p>
        ) : (
          <ul className="divide-y">
            {selectable.map((event) => {
              const result = rows[event.id];
              const allowed = isAdmin || result?.can_check_in === true;
              return (
                <li key={event.id} className="flex flex-wrap items-center gap-3 px-5 py-4">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{event.title}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {event.venue} · {event.status.toLowerCase()}
                      {result?.role ? ` · ${result.role}` : ""}
                      {result?.expires_at
                        ? ` · until ${formatTime(result.expires_at)}`
                        : ""}
                    </p>
                    {result && result.permissions.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {result.permissions.map((permission) => (
                          <span key={permission} className="bg-secondary px-2 py-0.5 text-[11px] font-medium">
                            {permission}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  {checking && !result && !isAdmin ? (
                    <span className="flex items-center gap-2 text-xs text-muted-foreground"><Spinner size={14} /> Checking</span>
                  ) : allowed ? (
                    <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-emerald-700">
                      <CheckCircle size={16} /> Can scan
                    </span>
                  ) : (
                    <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                      <WarningCircle size={16} /> No access
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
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
  const [manualMemberId, setManualMemberId] = useState("");
  const [manualReason, setManualReason] = useState("");
  const [manualBusy, setManualBusy] = useState(false);
  const [selfLink, setSelfLink] = useState("");
  const [selfLinkBusy, setSelfLinkBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [accessResult, setAccessResult] = useState<{
    eventId: string;
    allowed: boolean;
    hint: string;
    scopeMissing?: boolean;
  } | null>(null);
  const [accessRetry, setAccessRetry] = useState(0);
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
  const scopeMissing = Boolean(
    accessResult &&
      accessResult.eventId === selectedEventId &&
      accessResult.scopeMissing,
  );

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
            scopeMissing: payload.scope_missing === true,
            hint: payload.scope_missing
              ? "This sign-in doesn’t include operator access yet. Sign in again once an ICS admin approves it — or ask to be assigned to this event."
              : "You’re not assigned as an operator for this event yet. Ask an ICS administrator to assign you.",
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
    // accessRetry included so "Check again" re-runs verification.
  }, [selectedEventId, isAdmin, accessRetry]);

  const [submitting, setSubmitting] = useState(false);

  async function submitPayload(qrPayload: string) {
    setSubmitting(true);
    try {
      return await submitPayloadInner(qrPayload);
    } finally {
      setSubmitting(false);
    }
  }

  async function submitPayloadInner(qrPayload: string) {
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

  async function submitManualCheckIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedEventId || manualBusy) return;
    setManualBusy(true);
    try {
      const response = await apiFetch("/api/admin/checkin", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ eventId: selectedEventId, memberId: manualMemberId.trim(), reason: manualReason.trim() }),
      });
      const payload = (await response.json().catch(() => ({}))) as { message?: string };
      onNotice(response.ok ? "Manual check-in recorded and audited." : payload.message ?? "Manual check-in was rejected.");
      if (response.ok) { setManualMemberId(""); setManualReason(""); onCheckedIn?.(); }
    } catch { onNotice("Manual check-in failed. Check your connection and try again."); }
    finally { setManualBusy(false); }
  }

  async function generateSelfLink() {
    if (!selectedEventId || selfLinkBusy) return;
    setSelfLinkBusy(true);
    try {
      const response = await apiFetch("/api/admin/events/checkin-link", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ eventId: selectedEventId }) });
      const payload = (await response.json().catch(() => ({}))) as { token?: string; message?: string };
      if (!response.ok || !payload.token) { onNotice(payload.message ?? "A self check-in link could not be created."); return; }
      setSelfLink(`${window.location.origin}/?checkin=${encodeURIComponent(selectedEventId)}&token=${encodeURIComponent(payload.token)}`);
      onNotice("Self check-in link created. It expires in 15 minutes.");
    } catch { onNotice("A self check-in link could not be created. Check your connection and try again."); }
    finally { setSelfLinkBusy(false); }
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
        description="Scan a member QR to record attendance."
      />
      <section className="rounded-none border bg-card p-4 sm:p-6">
        <label className="block text-sm font-semibold">
          Event
          <select
            value={selectedEventId}
            onChange={(event) => onEventIdChange(event.target.value)}
            disabled={scanning || openEvents.length === 0}
            className="mt-2 h-11 w-full rounded-none border border-input px-3 text-base disabled:opacity-60 sm:text-sm"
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
          <p className="mt-4 flex items-start gap-2 rounded-none border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
            <WarningCircle size={18} className="mt-0.5 shrink-0" />
            <span>
              No event is OPEN right now. An administrator must open an event
              before check-ins can run.
            </span>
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
            <span className="flex-1">
              {accessState === "checking" ? "Verifying your OnePass operator access…" : accessHint}
            </span>
            {accessState === "denied" && selectedEventId && (
              <span className="flex shrink-0 flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => setAccessRetry((n) => n + 1)}>
                  Check again
                </Button>
                {scopeMissing && (
                  <Button asChild size="sm" variant="outline">
                    <a href="/api/auth/onepass/start?prompt=consent">Sign in again</a>
                  </Button>
                )}
              </span>
            )}
          </p>
        )}

        {accessState === "checking" && selectedEventId && (
          <div className="mx-auto mt-5 flex w-full max-w-xl items-center gap-3 border bg-muted px-4 py-6 text-sm text-muted-foreground" role="status">
            <Spinner size={18} />
            <span>Checking your access…</span>
          </div>
        )}

        {accessState === "allowed" && (
          <>
            <div className="relative mx-auto mt-5 w-full max-w-xl overflow-hidden bg-neutral-950">
              <video
                ref={videoRef}
                className={`aspect-[4/3] w-full object-cover ${scanning ? "block" : "hidden"}`}
                muted
                playsInline
                aria-label="Phone camera QR scanner"
              />
              <div
                className={`${scanning ? "hidden" : "flex"} aspect-[4/3] flex-col items-center justify-center gap-3 text-neutral-400`}
              >
                <QrCode size={46} />
                <p className="text-sm">Camera off — start it to scan</p>
              </div>
              {scanning && (
                <>
                  <span aria-hidden="true" className="absolute left-4 top-4 size-8 border-l-2 border-t-2 border-white/80" />
                  <span aria-hidden="true" className="absolute right-4 top-4 size-8 border-r-2 border-t-2 border-white/80" />
                  <span aria-hidden="true" className="absolute bottom-4 left-4 size-8 border-b-2 border-l-2 border-white/80" />
                  <span aria-hidden="true" className="absolute bottom-4 right-4 size-8 border-b-2 border-r-2 border-white/80" />
                </>
              )}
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
                  className="w-full sm:w-auto"
                  onClick={() => void startScanner()}
                  disabled={!selectedEventId || submitting}
                >
                  {submitting ? <Spinner /> : null}
                  Start phone camera
                </Button>
              )}
            </div>

            <form
              className="mx-auto mt-6 w-full max-w-xl border-t pt-5"
              onSubmit={(event) => {
                event.preventDefault();
                const payload = manualPayload.trim();
                if (!payload || !selectedEventId) return;
                void submitPayload(payload)
                  .then(() => setManualPayload(""))
                  .catch(() =>
                    onNotice("Check-in request failed. Check your connection and try again."),
                  );
              }}
            >
              <Label htmlFor="manual-qr">No camera? Paste a QR payload</Label>
              <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                <Input
                  id="manual-qr"
                  value={manualPayload}
                  onChange={(event) => setManualPayload(event.target.value)}
                  placeholder="Paste the scanned OnePass QR payload or verification URL…"
                />
                <Button
                  type="submit"
                  variant="secondary"
                  className="w-full shrink-0 sm:w-auto"
                  disabled={!manualPayload.trim() || submitting}
                >
                  {submitting ? <Spinner /> : null}
                  {submitting ? "Verifying…" : "Verify payload"}
                </Button>
              </div>
            </form>

            {isAdmin && (
              <div className="mx-auto mt-6 grid w-full max-w-xl gap-5 border-t pt-5 lg:grid-cols-2">
                <form className="space-y-2" onSubmit={(event) => void submitManualCheckIn(event)}>
                  <p className="text-sm font-semibold">Manual admin check-in</p>
                  <p className="text-xs text-muted-foreground">Use only when the member cannot present a QR. The reason and administrator identity are audited.</p>
                  <Label htmlFor="manual-member-id">OnePass member ID</Label>
                  <Input id="manual-member-id" value={manualMemberId} onChange={(event) => setManualMemberId(event.target.value)} placeholder="Member identifier" required />
                  <Label htmlFor="manual-checkin-reason">Reason</Label>
                  <Input id="manual-checkin-reason" value={manualReason} onChange={(event) => setManualReason(event.target.value)} placeholder="e.g. QR unreadable at the gate" minLength={5} required />
                  <Button type="submit" variant="outline" disabled={manualBusy || !manualMemberId.trim() || manualReason.trim().length < 5}>{manualBusy ? <Spinner /> : null}{manualBusy ? "Recording…" : "Record manually"}</Button>
                </form>
                <div className="space-y-2">
                  <p className="text-sm font-semibold">Self check-in link</p>
                  <p className="text-xs text-muted-foreground">Create a short-lived link for members. They must still sign in with OnePass before attendance is recorded.</p>
                  <Button type="button" variant="outline" onClick={() => void generateSelfLink()} disabled={selfLinkBusy || !selectedEventId}>{selfLinkBusy ? <Spinner /> : <LinkSimple size={16} />}{selfLinkBusy ? "Creating…" : "Create link"}</Button>
                  {selfLink && <Input readOnly value={selfLink} aria-label="Self check-in link" onFocus={(event) => event.currentTarget.select()} />}
                </div>
              </div>
            )}
          </>
        )}

      </section>
    </>
  );
}

function SelfCheckInView({
  eventId,
  token,
  onNotice,
}: {
  eventId: string;
  token: string;
  onNotice: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [locationState, setLocationState] = useState<"idle" | "requesting" | "ready" | "unavailable">("idle");
  const [coordinates, setCoordinates] = useState<{ latitude: number; longitude: number; accuracyMeters?: number } | null>(null);

  function requestLocation() {
    if (!navigator.geolocation) { setLocationState("unavailable"); return; }
    setLocationState("requesting");
    navigator.geolocation.getCurrentPosition(
      (position) => { setCoordinates({ latitude: position.coords.latitude, longitude: position.coords.longitude, accuracyMeters: position.coords.accuracy }); setLocationState("ready"); },
      () => { setLocationState("unavailable"); },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  }

  async function submit() {
    if (busy) return;
    setBusy(true);
    try {
      const response = await apiFetch("/api/checkin/self", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ eventId, token, ...(coordinates ? { geoVerification: coordinates } : {}) }) });
      const payload = (await response.json().catch(() => ({}))) as { message?: string };
      onNotice(response.ok ? "Your attendance was recorded." : payload.message ?? "Self check-in was rejected.");
    } catch { onNotice("Self check-in failed. Check your connection and try again."); }
    finally { setBusy(false); }
  }

  return (
    <section className="mx-auto max-w-xl border bg-card p-5 sm:p-7">
      <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-primary">OnePass verified check-in</p>
      <h1 className="mt-2 text-2xl font-bold">Check in to this event</h1>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">Your signed-in OnePass account identifies you. Attendance is recorded once and cannot be duplicated.</p>
      <div className="mt-6 space-y-3">
        <Button type="button" variant="outline" onClick={requestLocation} disabled={locationState === "requesting"} className="w-full">{locationState === "requesting" ? <Spinner /> : <MapPin size={17} />}{locationState === "requesting" ? "Checking location…" : locationState === "ready" ? "Location ready" : "Check my location"}</Button>
        {locationState === "unavailable" && <p className="text-xs text-amber-700">Location is unavailable. If this event requires a strict geofence, enable location access and try again.</p>}
        <Button type="button" onClick={() => void submit()} disabled={busy} className="w-full">{busy ? <Spinner /> : <CheckCircle size={17} />}{busy ? "Recording…" : "Confirm check-in"}</Button>
      </div>
    </section>
  );
}

function PassView({
  userLabel,
  memberNumber,
  qrPayload,
  tickets,
  onBrowseEvents,
}: {
  userLabel?: string;
  memberNumber?: string;
  qrPayload?: string;
  tickets?: MyTicket[];
  onBrowseEvents?: () => void;
}) {
  const hasTickets = Boolean(tickets && tickets.length > 0);
  return (
    <>
      <PageHeader
        eyebrow="AdminShell · My Pass"
        title={hasTickets ? "Your event tickets" : "Your OnePass digital pass"}
        description="Present at the gate. Operators scan, OnePass verifies."
      />
      {hasTickets ? (
        <div className="mx-auto w-full max-w-3xl space-y-8">
          {tickets!.map((ticket) => (
            <div key={ticket.eventId} className="min-w-0">
              <EventTicket
                title={ticket.title}
                holderName={userLabel ?? "Signed-in member"}
                memberNumber={memberNumber}
                meta={[ticket.venue, ticket.phase ?? "Registered"]
                  .filter(Boolean)
                  .join(" · ")}
                qrValue={qrPayload}
              />
              <p className="mt-2 text-xs text-muted-foreground">
                Registered {ticket.registeredAt ? formatTime(ticket.registeredAt) : ""}
                {ticket.status ? ` · Event ${ticket.status.toLowerCase()}` : ""}
              </p>
            </div>
          ))}
        </div>
      ) : (
        <div className="mx-auto w-full max-w-3xl">
          <EventTicket
            title="ICS Member Digital ID"
            holderName={userLabel ?? "Signed-in member"}
            memberNumber={memberNumber}
            meta="Navotas Polytechnic College"
            qrValue={qrPayload}
          />
          <div className="mt-5">
            <EmptyState
              icon={<IdentificationCard />}
              title="No event tickets yet"
              description="Register for an event and its ticket will appear here — flip it at the gate to check in."
              action={
                onBrowseEvents ? (
                  <Button type="button" onClick={onBrowseEvents}>
                    Browse events
                  </Button>
                ) : undefined
              }
            />
          </div>
        </div>
      )}
      {!qrPayload && (
        <div className="mt-5 flex flex-wrap items-center gap-3 border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950" role="status">
          <WarningCircle size={18} className="shrink-0" />
          <span className="flex-1">
            QR scope wasn’t included in this sign-in. Sign in again to enable your pass.
          </span>
          <Button asChild size="sm" variant="outline">
            <a href="/api/auth/onepass/start?prompt=consent">Sign in again</a>
          </Button>
        </div>
      )}
      <div className="mx-auto mt-6 w-full max-w-3xl divide-y border bg-card">
        <div className="flex items-center gap-3 px-4 py-3 text-sm">
          <QrCode size={18} className="shrink-0 text-primary" />
          Flip the ticket to show your QR at the gate.
        </div>
        <div className="flex items-center gap-3 px-4 py-3 text-sm">
          <ShieldCheck size={18} className="shrink-0 text-primary" />
          Verification is always live in OnePass.
        </div>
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
    serviceTokenOk?: boolean;
    serviceTokenStatus?: number;
    serviceTokenErrorCode?: string | null;
    serviceTokenHint?: string | null;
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

function SettingsView({
  onNotice,
  isAdmin,
  userLabel,
  userPhoto,
  email,
  memberNumber,
  studentId,
  roleLabel,
  onOpenPass,
}: {
  onNotice: (message: string) => void;
  isAdmin: boolean;
  userLabel?: string;
  userPhoto?: string;
  email?: string;
  memberNumber?: string;
  studentId?: string;
  roleLabel?: string;
  onOpenPass: () => void;
}) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [health, setHealth] = useState<HealthProbe | null>(null);
  const [steps, setSteps] = useState<SyncStep[]>([]);
  const [dispatches, setDispatches] = useState<DispatchRow[]>([]);

  const loadDiagnostics = useCallback(async () => {
    try {
      const response = await fetch("/api/health?probe=1", { cache: "no-store" });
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
    const accountRows: Array<[string, string | undefined]> = [
      ["Name", userLabel],
      ["Email", email],
      ["Member no.", memberNumber],
      ["Student ID", studentId],
      ["Role", roleLabel ?? "Member"],
    ];
    return (
      <>
        <PageHeader
          eyebrow="AdminShell · Account"
          title="Your account"
          description="Your OnePass identity in this app."
        />
        <Card className="p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-4">
            {userPhoto ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={userPhoto} alt="" referrerPolicy="no-referrer" className="size-14 border object-cover" />
            ) : (
              <span className="grid size-14 place-items-center border bg-accent text-base font-bold text-primary">
                {(userLabel ?? "?").split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("")}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-lg font-bold">{userLabel ?? "Signed-in member"}</p>
              <p className="truncate text-sm text-muted-foreground">{email ?? "OnePass account"}</p>
            </div>
          </div>
          <dl className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-4 border-t pt-5 sm:grid-cols-2">
            {accountRows
              .filter(([, value]) => value)
              .map(([label, value]) => (
                <div key={label} className="min-w-0">
                  <dt className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    {label}
                  </dt>
                  <dd className="mt-0.5 text-sm font-medium break-all">{value}</dd>
                </div>
              ))}
          </dl>
        </Card>

        <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Card className="p-4 sm:p-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-muted-foreground">My pass</p>
            <p className="mt-2 text-sm text-muted-foreground">Your scannable OnePass QR for event gates.</p>
            <Button type="button" className="mt-4 w-full sm:w-auto" onClick={onOpenPass}>
              <IdentificationCard size={16} /> Show my pass
            </Button>
          </Card>
          <Card className="p-4 sm:p-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-muted-foreground">OnePass account</p>
            <p className="mt-2 text-sm text-muted-foreground">Connected apps, notifications, and privacy controls live in OnePass.</p>
            <Button asChild variant="outline" className="mt-4 w-full sm:w-auto">
              <a href="https://onepass-gdbe.onrender.com/dashboard" target="_blank" rel="noopener noreferrer">
                Open OnePass dashboard
              </a>
            </Button>
          </Card>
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
        title="Attendance Monitoring System"
        description="Integrations at a glance."
      />

      <div className="space-y-4">
        <SettingRow
          icon={<ShieldCheck size={20} />}
          title="OnePass connection"
          description={
            probe?.serviceTokenHint
              ? probe.serviceTokenHint
              : probe
                ? `Connected (${probe.appMode ?? "identity"}). Scopes: ${probe.signInScopes.join(" ") || "—"}.`
                : "PKCE sign-in, tokens verified server-side."
          }
          status={
            probe?.appResolved
              ? "Connected"
              : probe?.serviceTokenErrorCode === "invalid_client"
                ? "Secret rejected"
                : health
                  ? "Server enforced"
                  : "Checking…"
          }
        />
        <SettingRow
          icon={<Clock size={20} />}
          title="Silent SSO & sessions"
          description={
            probe
              ? probe.offlineAccessApproved
                ? "offline_access approved — silent sign-in reuses your OnePass session and tokens refresh in place (30-day cookie)."
                : "offline_access not yet approved — silent sign-in still reuses a live OnePass session, but app sessions last ~1 hour."
              : "Signs in silently when a OnePass session exists; sign-out blocks auto sign-in."
          }
          status={probe ? (probe.offlineAccessApproved ? "Refresh enabled" : "1-hour sessions") : "Runtime checked"}
        />
        <SettingRow
          icon={<MapPin size={20} />}
          title="Event data"
          description="Stored in Firestore, served server-only."
          status={!health ? "Checking…" : health.config.firebaseAdminConfigured ? "Connected" : "Not configured"}
        />
        <SettingRow
          icon={<UsersThree size={20} />}
          title="Operator permissions"
          description={
            probe
              ? probe.operatorScopeApproved
                ? "operator.access approved — carried at sign-in."
                : "operator.access not yet approved in the Console."
              : "Checked live on every request."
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
              : "No dispatches yet."
          }
          status={lastDispatch?.status === "sent" ? "Sending" : lastDispatch ? "Attention needed" : "Idle"}
        />
        {health && health.config.missingEnv.length > 0 && (
          <p className="rounded-none border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-950" role="alert">
            Missing: {health.config.missingEnv.join(", ")}. Set in deployment env, then redeploy.
          </p>
        )}
      </div>

      <section className="mt-8 rounded-none border bg-card p-4 sm:p-6">
        <h2 className="font-bold">Sync OnePass integration</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Declares data collection, registers the dashboard card, pushes metrics + health.
        </p>
        <Button
          type="button"
          onClick={() => void syncIntegration()}
          disabled={syncing}
          className="mt-4 w-full sm:w-auto"
        >
          {syncing ? <Spinner /> : <ArrowClockwise size={17} />}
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

      <section className="mt-8 rounded-none border bg-card p-4 sm:p-6">
        <h2 className="font-bold">Send OnePass notification</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          To administrators, category <code>attendance</code>.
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
            {sending ? <Spinner /> : null}
            {sending ? "Sending…" : "Send notification"}
          </Button>
        </form>
        {dispatches.length > 0 && (
          <div className="mt-6">
            <h3 className="text-sm font-semibold">Recent automated dispatches</h3>
            <ul className="mt-2 space-y-1.5 text-sm text-muted-foreground">
              {dispatches.slice(0, 5).map((dispatch) => (
                <li key={dispatch.dispatchId} className="flex flex-wrap gap-x-2">
                  <code className="min-w-0 break-all">{dispatch.dispatchId}</code>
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
      <div className="min-w-0">
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">{eyebrow}</p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">{description}</p>
      </div>
      {action ? <div className="w-full shrink-0 sm:w-auto">{action}</div> : null}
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

function RegistrationAction({
  event,
  registered,
  busy,
  onRegister,
  onCancel,
}: {
  event: AttendanceEvent;
  registered: boolean;
  busy: boolean;
  onRegister: (event: AttendanceEvent) => void;
  onCancel: (event: AttendanceEvent) => void;
}) {
  const config = event.registration;
  if (!config?.enabled) return null;
  const label = config.label ?? "Registration";
  const phase = registrationPhase(event);

  if (registered) {
    return (
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
          <CheckCircle size={14} /> Registered
          {config.label ? <span className="font-normal text-muted-foreground">· {label}</span> : null}
        </span>
        <button
          type="button"
          disabled={busy}
          onClick={() => onCancel(event)}
          className="text-muted-foreground underline-offset-4 hover:text-destructive hover:underline disabled:opacity-50"
        >
          Cancel registration
        </button>
      </div>
    );
  }
  if (phase === "upcoming") {
    return (
      <p className="mt-3 text-xs text-muted-foreground">
        {label} opens {config.opensAt ? formatTime(config.opensAt) : "soon"}.
      </p>
    );
  }
  if (phase === "closed") {
    return (
      <p className="mt-3 text-xs text-muted-foreground">
        Registration closed
        {config.closesAt ? ` · ended ${formatTime(config.closesAt)}` : ""}.
      </p>
    );
  }
  if (registrationIsFull(event)) {
    return (
      <p className="mt-3 text-xs font-semibold text-destructive">
        Registration full
        {typeof config.capacity === "number" ? ` (${config.capacity} seats)` : ""}.
      </p>
    );
  }
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" disabled={busy} onClick={() => onRegister(event)}>
        <ClipboardText size={15} /> {busy ? "Registering…" : "Register for this event"}
      </Button>
      <span className="text-xs text-muted-foreground">
        {label}
        {config.closesAt ? ` · until ${formatTime(config.closesAt)}` : ""}
        {typeof config.capacity === "number" ? ` · ${config.capacity} seats` : ""}
      </span>
    </div>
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

function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center rounded-none border border-dashed border-slate-300 bg-card px-6 py-10 text-center">
      {icon && (
        <div className="grid size-12 place-items-center border bg-accent text-primary [&_svg]:size-6">
          {icon}
        </div>
      )}
      <p className="mt-4 text-sm font-semibold">{title}</p>
      {description && (
        <p className="mt-1 max-w-sm text-sm leading-6 text-muted-foreground">
          {description}
        </p>
      )}
      {action && <div className="mt-5">{action}</div>}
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
        className="max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-none bg-white p-5 shadow-2xl sm:p-6"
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
