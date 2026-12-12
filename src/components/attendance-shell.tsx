"use client";

import { BrowserMultiFormatReader } from "@zxing/browser";
import {
  ArrowClockwise,
  CheckCircle,
  CircleNotch,
  ClipboardText,
  Gear,
  House,
  IdentificationCard,
  LinkSimple,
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
  const [inviteBanner, setInviteBanner] = useState(inviteEvent ?? null);
  const [inviteDismissed, setInviteDismissed] = useState(false);
  const [inviteFor, setInviteFor] = useState<AttendanceEvent | null>(null);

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
        <div className="mx-auto flex h-16 max-w-[1500px] items-center justify-between px-4 sm:px-8">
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

      <div className="mx-auto flex max-w-[1500px]">
        <aside className="sticky top-16 hidden h-[calc(100dvh-4rem)] w-64 shrink-0 flex-col border-r bg-card lg:flex">
          <div className="flex items-center gap-3 px-5 pb-2 pt-6">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="https://eldrex.neocities.org/logo/inventory/logo-2.jpg"
              alt=""
              className="size-10 border object-cover"
            />
            <div className="min-w-0">
              <p className="truncate text-sm font-bold leading-tight">
                Attendance Monitoring System
              </p>
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                ICS · OnePass AdminShell
              </p>
            </div>
          </div>
          <nav aria-label="Attendance navigation" className="flex-1 space-y-1 px-3 py-5">
            {navItems.map(({ id, label, icon: Icon }) => (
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
                {label}
              </button>
            ))}
          </nav>
          <div className="border-t px-5 py-4">
            <p className="truncate text-xs font-medium">{userLabel ?? "Signed in"}</p>
            <p className="mt-0.5 text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
              {roleLabel ?? "Member"}
            </p>
          </div>
        </aside>

        <main className="min-w-0 flex-1 px-4 py-6 sm:px-8 sm:py-9">
          <div className="mx-auto max-w-6xl">
            <div className="mb-6 flex snap-x gap-1 overflow-x-auto border bg-card p-1 [scrollbar-width:none] lg:hidden [&::-webkit-scrollbar]:hidden">
              {navItems.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setView(id)}
                  className={`flex min-h-11 shrink-0 snap-start items-center gap-1.5 whitespace-nowrap px-3 text-xs font-semibold ${
                    view === id ? "bg-primary text-white" : "text-muted-foreground"
                  }`}
                  aria-current={view === id ? "page" : undefined}
                >
                  <Icon size={16} />
                  {label}
                </button>
              ))}
            </div>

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
              <div className="mb-8 space-y-3" role="status" aria-label="Loading events">
                <Skeleton className="h-28 w-full" />
                <Skeleton className="h-28 w-full" />
                <Skeleton className="h-28 w-full" />
              </div>
            )}

            <div key={view} className="animate-rise">
              {view === "overview" && (
                <Overview
                  events={events}
                  canManage={isAdmin}
                  onCreate={openCreate}
                  onViewEvents={() => setView("events")}
                />
              )}
              {view === "events" && (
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
          <div className="mt-5 flex justify-end gap-3">
            <Button type="button" variant="outline" disabled={deleting} onClick={() => setPendingDelete(null)}>
              Keep event
            </Button>
            <Button type="button" variant="destructive" disabled={deleting} onClick={() => void deleteEvent(pendingDelete)}>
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
            <p className="mt-2 text-sm text-muted-foreground">None yet.</p>
          ) : (
            <ul className="mt-2 divide-y border">
              {invites.map((invite) => (
                <li key={invite.code} className="flex items-center gap-3 px-3 py-2 text-sm">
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
        description="Events at a glance."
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
      <div className="mt-8 rounded-none border bg-card p-6">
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
  onDeleteRequest,
  pendingStatusId,
  onInviteRequest,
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
              <div className="flex flex-wrap items-center gap-2">
                {event.status === "OPEN" && (
                  <Button type="button" size="sm" onClick={() => onUseForCheckin(event.id)}>
                    <QrCode size={15} /> Check in here
                  </Button>
                )}
                {pendingStatusId === event.id && <Spinner />}
                <select
                  value={event.status}
                  disabled={!canManage || pendingStatusId === event.id}
                  onChange={(item) => void onStatusChange(event.id, item.target.value as EventStatus)}
                  className="h-9 rounded-none border bg-card px-3 text-xs font-semibold disabled:opacity-60"
                  aria-label={`Change status for ${event.title}`}
                >
                  <option>DRAFT</option>
                  <option>OPEN</option>
                  <option>SCHEDULED</option>
                  <option>PAUSED</option>
                  <option>CLOSED</option>
                </select>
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
        description="Your live OnePass operator permissions, per event."
      />
      <div className="rounded-none border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950">
        {isAdmin
          ? "Assign operators in OnePass → Tool Operators. This checks the account you are signed in with."
          : "Pick an event to see your operator permissions."}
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
          {checking ? <Spinner /> : null}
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
              disabled={!manualPayload.trim() || !selectedEventId || accessState !== "allowed" || submitting}
            >
              {submitting ? <Spinner /> : null}
              {submitting ? "Verifying…" : "Verify payload"}
            </Button>
          </div>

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
        description="Present at the gate. Operators scan, OnePass verifies."
      />
      <div className="mx-auto w-full max-w-3xl">
        <EventTicket
          title="ICS Member Digital ID"
          holderName={userLabel ?? "Signed-in member"}
          memberNumber={memberNumber}
          meta="Navotas Polytechnic College"
          qrValue={qrPayload}
        />
      </div>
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
      <p className="mt-4 text-sm text-muted-foreground">
        Flip the ticket to show your QR at the gate. Verification is always live.
      </p>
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
    return (
      <>
        <PageHeader
          eyebrow="AdminShell · Settings"
          title="Attendance Monitoring System"
          description="Integrations at a glance."
        />
        <div className="rounded-none border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
          Administrator access required.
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
            probe
              ? `Connected (${probe.appMode ?? "identity"}). Scopes: ${probe.signInScopes.join(" ") || "—"}.`
              : "PKCE sign-in, tokens verified server-side."
          }
          status={probe?.appResolved ? "Connected" : health ? "Server enforced" : "Checking…"}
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

      <section className="mt-8 rounded-none border bg-card p-6">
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

      <section className="mt-8 rounded-none border bg-card p-6">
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
        <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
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
