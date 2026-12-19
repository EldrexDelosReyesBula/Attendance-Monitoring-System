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
  Megaphone,
  Plus,
  Printer,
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
import { AttendanceReportDialog } from "@/components/attendance-report-dialog";
import { PrintHeaderManager } from "@/components/print-header-manager";
import {
  OperatorAccessContext,
  useOperatorAccess,
  useOperatorAccessSession,
  type EventOperatorAccess,
} from "@/components/operator-access-provider";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  initAdminShellBridge,
  reportShellHeight,
} from "@/lib/adminshell-bridge";
import { apiFetch } from "@/lib/api-client";
import type { EventBanner } from "@/types/event-banner";

type View = "overview" | "events" | "operators" | "check-in" | "pass" | "settings";
type EventStatus = "DRAFT" | "SCHEDULED" | "OPEN" | "PAUSED" | "CLOSED";
type EventVisibility = "public" | "members" | "private" | "admin";
type RegistrationConfig = {
  enabled: boolean;
  label?: string;
  opensAt?: string;
  closesAt?: string;
  capacity?: number;
};

type EventOffer = {
  id: string;
  title: string;
  status: "OPEN" | "CLOSED";
  maxScans: 1;
  expiresAt?: string;
};

type AttendanceEvent = {
  id: string;
  title: string;
  venue: string;
  time: string;
  status: EventStatus;
  present: number;
  modes: string[];
  visibility: EventVisibility;
  allowedUserIds: string[];
  registration?: RegistrationConfig;
  registrationCount?: number;
  offers: EventOffer[];
};

type MyTicket = {
  eventId: string;
  title: string;
  venue: string;
  status: string;
  phase: string | null;
  offers: Array<{ id: string; title: string }>;
  registeredAt: string | null;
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
    visibility:
      value.visibility === "members" ||
      value.visibility === "private" ||
      value.visibility === "admin"
        ? value.visibility
        : "public",
    allowedUserIds: Array.isArray(value.allowedUserIds)
      ? value.allowedUserIds.filter(
          (id): id is string => typeof id === "string",
        )
      : [],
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
    offers: Array.isArray(value.offers)
      ? value.offers.flatMap((item) => {
          if (!item || typeof item !== "object") return [];
          const offer = item as Record<string, unknown>;
          if (
            typeof offer.id !== "string" ||
            typeof offer.title !== "string" ||
            (offer.status !== "OPEN" && offer.status !== "CLOSED")
          ) {
            return [];
          }
          return [{
            id: offer.id,
            title: offer.title,
            status: offer.status,
            maxScans: 1 as const,
            ...(typeof offer.expiresAt === "string"
              ? { expiresAt: offer.expiresAt }
              : {}),
          }];
        })
      : [],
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

function useClientClock(): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setNow(Date.now()), 0);
    const interval = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
    };
  }, []);
  return now;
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
  const [eventBanners, setEventBanners] = useState<Record<string, EventBanner>>({});
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [checkInEventId, setCheckInEventId] = useState("");
  const [bridgeUser, setBridgeUser] = useState<AdminShellUser | null>(null);
  const [creating, setCreating] = useState(false);
  // One live operator-access session for the whole shell. It probes the
  // operator.access scope once, caches each event's access in memory so
  // switching tabs never re-verifies, and keeps results current with
  // revalidation + exact schedule timers. The server still enforces access
  // on every write.
  const operatorAccess = useOperatorAccessSession({
    isAdmin,
    events,
    selectedEventId: checkInEventId || undefined,
  });
  const operatorCapable =
    isAdmin ||
    Object.values(operatorAccess.eventAccess).some(
      (record) => record.status === "allowed",
    );
  const operatorScopeMissing = operatorAccess.scopeMissing;

  const visibleNav = navItems.filter(({ id }) => {
    if (isAdmin || operatorCapable) return true;
    // Scope-missing sign-ins keep the Operators page visible: it carries
    // the "sign in again" recovery action instead of a dead end.
    if (operatorScopeMissing && id === "operators") return true;
    return id === "overview" || id === "pass" || id === "settings";
  });

  const checkInTargetId =
    checkInEventId || events.find((event) => event.status === "OPEN")?.id || "";
  const checkInTargetAccess = operatorAccess.eventAccess[checkInTargetId];
  const activeView: View =
    !isAdmin &&
    ((operatorCapable === false &&
      (view === "events" ||
        view === "check-in" ||
        (view === "operators" && !operatorScopeMissing))) ||
      (view === "check-in" &&
        checkInTargetAccess !== undefined &&
        checkInTargetAccess.status !== "allowed" &&
        checkInTargetAccess.status !== "checking"))
      ? "overview"
      : view;
  const lostOperatorAccess =
    view === "check-in"
      ? checkInTargetAccess
      : view === "operators"
        ? Object.values(operatorAccess.eventAccess).find(
            (record) =>
              record.status === "expired" ||
              (record.status === "denied" && record.reason === "revoked"),
          )
        : undefined;
  const operatorExitNotice =
    !isAdmin &&
    lostOperatorAccess &&
    lostOperatorAccess.status !== "allowed" &&
    lostOperatorAccess.status !== "checking"
      ? lostOperatorAccess.status === "expired"
        ? operatorCapable
          ? "Your operator assignment for this event has expired. Returning to the Member overview."
          : "Your scheduled operator shift has ended—you’re back in Member view."
        : lostOperatorAccess.status === "upcoming"
          ? "Your scheduled operator shift has not started yet. You’re in Member view until it begins."
          : operatorCapable
            ? lostOperatorAccess.message
            : `${lostOperatorAccess.message} You’re back in Member view.`
      : null;
  const [inviteBanner, setInviteBanner] = useState(inviteEvent ?? null);
  const [inviteDismissed, setInviteDismissed] = useState(false);
  const [inviteFor, setInviteFor] = useState<AttendanceEvent | null>(null);
  const [registrationFor, setRegistrationFor] = useState<AttendanceEvent | null>(null);
  const [offersFor, setOffersFor] = useState<AttendanceEvent | null>(null);
  const [offerSelectionFor, setOfferSelectionFor] = useState<AttendanceEvent | null>(null);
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
  const [reportEvent, setReportEvent] = useState<AttendanceEvent | null>(null);
  const [accessEvent, setAccessEvent] = useState<AttendanceEvent | null>(null);
  const [bannerFor, setBannerFor] = useState<AttendanceEvent | null>(null);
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

  const loadEventBanners = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const response = await apiFetch("/api/admin/event-banners", {
        cache: "no-store",
      });
      const payload = (await response.json().catch(() => ({}))) as {
        banners?: EventBanner[];
        message?: string;
      };
      if (!response.ok) {
        throw new Error(payload.message ?? "Public banners could not be loaded.");
      }
      if (!Array.isArray(payload.banners)) {
        throw new Error("The public banner manager returned an invalid response.");
      }
      setEventBanners(
        Object.fromEntries(payload.banners.map((banner) => [banner.eventId, banner])),
      );
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Public banners could not be loaded.",
      );
    }
  }, [isAdmin]);

  useEffect(() => {
    queueMicrotask(() => void loadEventBanners());
  }, [loadEventBanners]);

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

  async function registerForEvent(
    event: AttendanceEvent,
    offerIds: string[] = [],
  ) {
    if (registrationBusyId) return;
    setRegistrationBusyId(event.id);
    try {
      const response = await apiFetch("/api/registrations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ eventId: event.id, offerIds }),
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

  function startRegistration(event: AttendanceEvent) {
    const availableOffers = event.offers.filter(
      (offer) =>
        offer.status === "OPEN" &&
        (!offer.expiresAt || Date.parse(offer.expiresAt) > Date.now()),
    );
    if (availableOffers.length > 0) setOfferSelectionFor(event);
    else void registerForEvent(event);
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
    const visibility = String(form.get("visibility") ?? "public");
    const allowedUserIds = String(form.get("allowedUserIds") ?? "")
      .split(/[\n,]/)
      .map((id) => id.trim())
      .filter(Boolean);
    setCreating(true);
    try {
      const response = await apiFetch("/api/admin/events", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title,
          venue,
          visibility,
          allowedUserIds,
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
    <OperatorAccessContext.Provider value={operatorAccess}>
    <div className="attendance-shell min-h-screen bg-muted text-foreground">
      <header className="glass-panel sticky top-0 z-20 border-b">
        <div className="flex h-16 w-full items-center justify-between px-4 sm:px-8">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="https://ebula.neocities.org/onepass/app/ics-attendance-logo.webp"
              alt="ICS Attendance"
              className="size-9 rounded-2xl border object-cover"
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
                    className="size-8 rounded-full object-cover"
                  />
                ) : (
                  <span className="grid size-8 place-items-center rounded-full bg-accent text-xs font-bold text-primary">
                    {initials}
                  </span>
                )}
                <span className="max-w-44 truncate text-xs font-medium text-muted-foreground">
                  {userLabel}
                </span>
                {roleLabel && (
                  <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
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
        <aside className="glass-panel sticky top-16 hidden h-[calc(100dvh-4rem)] w-64 shrink-0 flex-col border-r lg:flex">
          <nav aria-label="Attendance navigation" className="flex-1 space-y-1 px-3 py-5">
            {visibleNav.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setView(id)}
                className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium transition-all ${
                  activeView === id
                    ? "bg-accent font-semibold text-primary shadow-[inset_3px_0_0_var(--primary)]"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
                aria-current={activeView === id ? "page" : undefined}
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

            {(operatorExitNotice || notice) && (
              <div
                className="mb-6 flex items-start gap-3 rounded-2xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900"
                role="status"
              >
                <CheckCircle size={20} className="mt-0.5 shrink-0" />
                <span>{operatorExitNotice ?? notice}</span>
                {!operatorExitNotice && (
                  <button
                    type="button"
                    aria-label="Dismiss notice"
                    onClick={() => setNotice("")}
                    className="ml-auto"
                  >
                    <X size={17} />
                  </button>
                )}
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
                  onRegister={startRegistration}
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
                  onRegister={startRegistration}
                  onCancelRegistration={(event) => void cancelRegistration(event)}
                  onRegistrationRequest={setRegistrationFor}
                  onOffersRequest={setOffersFor}
                  onReportRequest={setReportEvent}
                  onAccessRequest={setAccessEvent}
                  bannerStatuses={Object.fromEntries(
                    Object.entries(eventBanners).map(([eventId, banner]) => [
                      eventId,
                      banner.status,
                    ]),
                  )}
                  onBannerRequest={setBannerFor}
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
            <label className="block space-y-2 text-sm font-medium">
              Event visibility
              <select
                name="visibility"
                defaultValue="public"
                className="h-11 w-full border bg-background px-3 text-sm"
              >
                <option value="public">Public · any signed-in OnePass account</option>
                <option value="members">Members · verified OnePass members</option>
                <option value="private">Private · allowlisted OnePass IDs</option>
                <option value="admin">Admin only · ICS administrators</option>
              </select>
            </label>
            <label className="block space-y-2 text-sm font-medium">
              Allowed OnePass user IDs
              <textarea
                name="allowedUserIds"
                rows={3}
                className="w-full border bg-background px-3 py-2 text-sm"
                placeholder="OnePass user ID (sub), one per line"
              />
              <span className="block text-xs font-normal text-muted-foreground">
                Required for private events. Ignored for public, members-only,
                and administrator-only events.
              </span>
            </label>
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

      {offersFor && (
        <EventOffersModal
          event={offersFor}
          onClose={() => setOffersFor(null)}
          onNotice={setNotice}
          onSaved={(eventId, offers) => {
            setEvents((current) =>
              current.map((item) =>
                item.id === eventId ? { ...item, offers } : item,
              ),
            );
            setOffersFor(null);
          }}
        />
      )}

      {offerSelectionFor && (
        <OfferSelectionModal
          event={offerSelectionFor}
          onClose={() => setOfferSelectionFor(null)}
          onRegister={(offerIds) => {
            const event = offerSelectionFor;
            setOfferSelectionFor(null);
            void registerForEvent(event, offerIds);
          }}
        />
      )}

      {accessEvent && (
        <EventAccessModal
          event={accessEvent}
          onClose={() => setAccessEvent(null)}
          onNotice={setNotice}
          onSaved={(eventId, visibility, allowedUserIds) => {
            setEvents((current) =>
              current.map((item) =>
                item.id === eventId
                  ? { ...item, visibility, allowedUserIds }
                  : item,
              ),
            );
            setAccessEvent(null);
          }}
        />
      )}

      {bannerFor && (
        <EventBannerModal
          event={bannerFor}
          existingBanner={eventBanners[bannerFor.id]}
          onClose={() => setBannerFor(null)}
          onNotice={setNotice}
          onSaved={(banner) => {
            setEventBanners((current) => ({
              ...current,
              [banner.eventId]: banner,
            }));
            setBannerFor(null);
          }}
        />
      )}

      {reportEvent && (
        <Modal
          title={`Attendance report · ${reportEvent.title}`}
          onClose={() => setReportEvent(null)}
          overlayClassName="attendance-report-overlay"
          contentClassName="attendance-report-dialog"
        >
          <AttendanceReportDialog eventId={reportEvent.id} />
        </Modal>
      )}

      {/* Mobile bottom navigation: 3 primaries + More sheet */}
      <nav
        aria-label="Mobile navigation"
        className="glass-panel fixed inset-x-0 bottom-0 z-30 rounded-t-2xl border-t pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        {moreOpen && moreNav.length > 0 && (
          <>
            <button
              type="button"
              aria-label="Close menu"
              className="fixed inset-0 z-0"
              onClick={() => setMoreOpen(false)}
            />
            <div className="glass-panel relative z-10 rounded-t-2xl border-b shadow-[0_-8px_30px_rgba(0,0,0,0.12)]">
              {moreNav.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setView(id);
                    setMoreOpen(false);
                  }}
                  className={`flex min-h-12 w-full items-center gap-3 rounded-xl px-5 text-sm font-medium ${
                    activeView === id ? "text-primary" : "text-foreground"
                  }`}
                  aria-current={activeView === id ? "page" : undefined}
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
              className={`flex min-h-16 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1 text-[11px] font-semibold ${
                activeView === id
                  ? "text-primary shadow-[inset_0_3px_0_var(--primary)]"
                  : "text-muted-foreground"
              }`}
              aria-current={activeView === id ? "page" : undefined}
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
              className={`flex min-h-16 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1 text-[11px] font-semibold ${
                moreNav.some((item) => item.id === activeView)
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
    </OperatorAccessContext.Provider>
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

function EventAccessModal({
  event,
  onClose,
  onNotice,
  onSaved,
}: {
  event: AttendanceEvent;
  onClose: () => void;
  onNotice: (message: string) => void;
  onSaved: (
    eventId: string,
    visibility: EventVisibility,
    allowedUserIds: string[],
  ) => void;
}) {
  const [visibility, setVisibility] = useState<EventVisibility>(event.visibility);
  const [allowedText, setAllowedText] = useState(event.allowedUserIds.join("\n"));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    if (saving) return;
    const allowedUserIds = [...new Set(
      allowedText
        .split(/[\n,]/)
        .map((id) => id.trim())
        .filter(Boolean),
    )];
    if (visibility === "private" && allowedUserIds.length === 0) {
      setError("Add at least one OnePass user ID to make an event private.");
      return;
    }

    setSaving(true);
    setError("");
    try {
      const response = await apiFetch("/api/admin/events", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: event.id,
          visibility,
          allowedUserIds,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        message?: string;
      };
      if (!response.ok) {
        throw new Error(payload.message ?? "Event access could not be updated.");
      }
      onSaved(event.id, visibility, allowedUserIds);
      onNotice(`Access settings saved for “${event.title}”.`);
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : "Event access could not be updated.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={`Event access · ${event.title}`} onClose={onClose}>
      <form onSubmit={(formEvent) => void save(formEvent)} className="space-y-4">
        <label className="block space-y-2 text-sm font-medium">
          Visibility
          <select
            value={visibility}
            onChange={(change) => setVisibility(change.target.value as EventVisibility)}
            className="h-11 w-full border bg-background px-3 text-sm"
          >
            <option value="public">Public · any signed-in OnePass account</option>
            <option value="members">Members · verified OnePass members</option>
            <option value="private">Private · allowlisted OnePass IDs</option>
            <option value="admin">Admin only · ICS administrators</option>
          </select>
        </label>
        <label className="block space-y-2 text-sm font-medium">
          Allowed OnePass user IDs (sub)
          <textarea
            value={allowedText}
            onChange={(change) => setAllowedText(change.target.value)}
            disabled={visibility !== "private"}
            rows={8}
            maxLength={500 * 129}
            className="w-full border bg-background px-3 py-2 font-mono text-sm disabled:opacity-50"
            placeholder="OnePass user ID, one per line"
          />
          <span className="block text-xs font-normal text-muted-foreground">
            Private events allow only listed users to view, register, or check in.
            Enter at most 500 IDs.
          </span>
        </label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? <Spinner /> : null}
            {saving ? "Saving…" : "Save access"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function EventBannerModal({
  event,
  existingBanner,
  onClose,
  onNotice,
  onSaved,
}: {
  event: AttendanceEvent;
  existingBanner?: EventBanner;
  onClose: () => void;
  onNotice: (message: string) => void;
  onSaved: (banner: EventBanner) => void;
}) {
  const [orgName, setOrgName] = useState(
    existingBanner?.orgName ?? "Integrated Computer Society",
  );
  const [title, setTitle] = useState(existingBanner?.title ?? event.title);
  const [bannerImageUrl, setBannerImageUrl] = useState(
    existingBanner?.bannerImageUrl ?? "",
  );
  const [startsAt, setStartsAt] = useState(
    toLocalInputValue(existingBanner?.startsAt),
  );
  const [endsAt, setEndsAt] = useState(
    toLocalInputValue(existingBanner?.endsAt),
  );
  const [venue, setVenue] = useState(existingBanner?.venue ?? event.venue);
  const [audienceTag, setAudienceTag] = useState<EventBanner["audienceTag"]>(
    existingBanner?.audienceTag ?? "ICS",
  );
  const [status, setStatus] = useState<EventBanner["status"]>(
    existingBanner?.status ?? "DRAFT",
  );
  const [publishAt, setPublishAt] = useState(
    toLocalInputValue(existingBanner?.publishAt),
  );
  const [expireAt, setExpireAt] = useState(
    toLocalInputValue(existingBanner?.expireAt),
  );
  const [isPinned, setIsPinned] = useState(existingBanner?.isPinned ?? false);
  const [sortOrder, setSortOrder] = useState(
    String(existingBanner?.sortOrder ?? 0),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");

    try {
      const response = await apiFetch("/api/admin/event-banners", {
        method: existingBanner ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          eventId: event.id,
          orgName,
          title,
          bannerImageUrl,
          startsAt: new Date(startsAt).toISOString(),
          endsAt: new Date(endsAt).toISOString(),
          venue,
          audienceTag,
          status,
          publishAt: publishAt ? new Date(publishAt).toISOString() : undefined,
          expireAt: expireAt ? new Date(expireAt).toISOString() : undefined,
          isPinned,
          sortOrder: Number(sortOrder),
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        banner?: EventBanner;
        message?: string;
      };
      if (!response.ok || !payload.banner) {
        throw new Error(
          payload.message ?? "The public event banner could not be saved.",
        );
      }
      onSaved(payload.banner);
      onNotice(
        status === "PUBLISHED"
          ? `Public banner saved for “${event.title}”.`
          : `Banner saved as ${status.toLowerCase()}.`,
      );
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : "The public event banner could not be saved.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={`Public banner · ${event.title}`} onClose={onClose}>
      <form onSubmit={(formEvent) => void save(formEvent)} className="space-y-4">
        <p className="rounded-xl border bg-muted/40 px-3 py-2 text-xs leading-5 text-muted-foreground">
          Only the fields below are shown publicly. Use a venue name or general
          area; eligibility is still enforced by the event’s server-side access
          settings.
        </p>
        <Field
          label="Organization"
          name="banner-org-name"
          placeholder="Integrated Computer Society"
          required
          value={orgName}
          onChange={setOrgName}
        />
        <Field
          label="Public event title"
          name="banner-title"
          placeholder="Event title"
          required
          value={title}
          onChange={setTitle}
        />
        <Field
          label="HTTPS banner image URL"
          name="banner-image-url"
          placeholder="https://example.org/event-banner.webp"
          type="url"
          required
          value={bannerImageUrl}
          onChange={setBannerImageUrl}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Starts at"
            name="banner-starts-at"
            placeholder=""
            type="datetime-local"
            required
            value={startsAt}
            onChange={setStartsAt}
          />
          <Field
            label="Ends at"
            name="banner-ends-at"
            placeholder=""
            type="datetime-local"
            required
            value={endsAt}
            onChange={setEndsAt}
          />
        </div>
        <Field
          label="Public venue or general area"
          name="banner-venue"
          placeholder="NPC Multipurpose Hall"
          required
          value={venue}
          onChange={setVenue}
        />
        <label className="block space-y-2 text-sm font-medium">
          Audience hint
          <select
            value={audienceTag}
            onChange={(change) =>
              setAudienceTag(change.target.value as EventBanner["audienceTag"])
            }
            className="h-11 w-full rounded-xl border bg-background px-3 text-sm"
          >
            <option value="ICS">ICS</option>
            <option value="CAMPUS_WIDE">Campus-wide</option>
          </select>
          <span className="block text-xs font-normal text-muted-foreground">
            Display only. The server continues to enforce event eligibility.
          </span>
        </label>
        <label className="block space-y-2 text-sm font-medium">
          Lifecycle
          <select
            value={status}
            onChange={(change) =>
              setStatus(change.target.value as EventBanner["status"])
            }
            className="h-11 w-full rounded-xl border bg-background px-3 text-sm"
          >
            <option value="DRAFT">Draft</option>
            <option value="PUBLISHED">Publish</option>
            <option value="ARCHIVED">Archive</option>
          </select>
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Publish at (optional)"
            name="banner-publish-at"
            placeholder=""
            type="datetime-local"
            value={publishAt}
            onChange={setPublishAt}
          />
          <Field
            label="Expire at (optional)"
            name="banner-expire-at"
            placeholder=""
            type="datetime-local"
            value={expireAt}
            onChange={setExpireAt}
          />
        </div>
        <div className="grid items-end gap-4 sm:grid-cols-2">
          <Field
            label="Order priority"
            name="banner-sort-order"
            placeholder="0"
            type="number"
            value={sortOrder}
            onChange={setSortOrder}
          />
          <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
            <input
              type="checkbox"
              className="size-5 accent-primary"
              checked={isPinned}
              onChange={(change) => setIsPinned(change.target.checked)}
            />
            Pin above other banners
          </label>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? <Spinner /> : null}
            {saving ? "Saving…" : "Save banner"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function EventOffersModal({
  event,
  onClose,
  onNotice,
  onSaved,
}: {
  event: AttendanceEvent;
  onClose: () => void;
  onNotice: (message: string) => void;
  onSaved: (eventId: string, offers: EventOffer[]) => void;
}) {
  const [offers, setOffers] = useState<EventOffer[]>(event.offers);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function addOffer() {
    if (offers.length >= 20) return;
    const id =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `offer-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setOffers((current) => [
      ...current,
      { id, title: "", status: "OPEN", maxScans: 1 },
    ]);
  }

  function updateOffer(index: number, patch: Partial<EventOffer>) {
    setOffers((current) =>
      current.map((offer, offerIndex) =>
        offerIndex === index ? { ...offer, ...patch } : offer,
      ),
    );
  }

  async function save(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    if (saving) return;
    const normalized = offers.map((offer) => ({
      ...offer,
      title: offer.title.trim(),
    }));
    if (normalized.some((offer) => !offer.title || offer.title.length > 100)) {
      setError("Each offer needs a title of 1–100 characters.");
      return;
    }

    setSaving(true);
    setError("");
    try {
      const response = await apiFetch("/api/admin/events", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: event.id, offers: normalized }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        message?: string;
      };
      if (!response.ok) {
        throw new Error(payload.message ?? "Event offers could not be updated.");
      }
      onSaved(event.id, normalized);
      onNotice(`Offers saved for “${event.title}”.`);
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : "Event offers could not be updated.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={`Event offers · ${event.title}`} onClose={onClose}>
      <form onSubmit={(formEvent) => void save(formEvent)} className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Offers are selected on a member’s event registration pass. Each
          included offer can be redeemed once while the event and offer are open.
          Enable registration in the registration settings before members can
          select offers. Paid offer collection is not enabled yet.
        </p>
        <div className="max-h-[45dvh] space-y-3 overflow-y-auto">
          {offers.map((offer, index) => (
            <fieldset key={offer.id} className="space-y-3 border p-3">
              <legend className="px-1 text-xs font-semibold text-muted-foreground">
                One-time offer · {offer.maxScans} scan
              </legend>
              <Input
                value={offer.title}
                onChange={(change) =>
                  updateOffer(index, { title: change.target.value })
                }
                maxLength={100}
                required
                aria-label={`Offer ${index + 1} title`}
                placeholder="Offer or activity name"
              />
              <label className="block space-y-1 text-xs font-medium">
                Expires at (optional)
                <Input
                  type="datetime-local"
                  value={offer.expiresAt ? toLocalInputValue(offer.expiresAt) : ""}
                  onChange={(change) =>
                    updateOffer(index, {
                      expiresAt: change.target.value
                        ? new Date(change.target.value).toISOString()
                        : undefined,
                    })
                  }
                />
              </label>
              <div className="flex items-center justify-between gap-3">
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={offer.status === "OPEN"}
                    onChange={(change) =>
                      updateOffer(index, {
                        status: change.target.checked ? "OPEN" : "CLOSED",
                      })
                    }
                  />
                  Available
                </label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setOffers((current) =>
                      current.filter((_, offerIndex) => offerIndex !== index),
                    )
                  }
                >
                  Remove
                </Button>
              </div>
            </fieldset>
          ))}
          {offers.length === 0 && (
            <p className="border border-dashed p-4 text-sm text-muted-foreground">
              No offers configured for this event.
            </p>
          )}
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={addOffer}
          disabled={offers.length >= 20}
        >
          <Plus size={16} /> Add offer
        </Button>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? <Spinner /> : null}
            {saving ? "Saving…" : "Save offers"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function OfferSelectionModal({
  event,
  onClose,
  onRegister,
}: {
  event: AttendanceEvent;
  onClose: () => void;
  onRegister: (offerIds: string[]) => void;
}) {
  const now = useClientClock();
  const availableOffers = event.offers.filter(
    (offer) =>
      offer.status === "OPEN" &&
      (!offer.expiresAt || now === null || Date.parse(offer.expiresAt) > now),
  );
  const [selected, setSelected] = useState<string[]>([]);

  return (
    <Modal title={`Choose event offers · ${event.title}`} onClose={onClose}>
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Only offers selected here will be attached to your pass and eligible
          for one-time redemption.
        </p>
        <div className="max-h-[45dvh] divide-y overflow-y-auto border">
          {availableOffers.map((offer) => (
            <label
              key={offer.id}
              className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2 text-sm"
            >
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={selected.includes(offer.id)}
                onChange={(change) =>
                  setSelected((current) =>
                    change.target.checked
                      ? [...current, offer.id]
                      : current.filter((id) => id !== offer.id),
                  )
                }
              />
              <span className="min-w-0 flex-1">{offer.title}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {offer.expiresAt
                  ? `Until ${formatTime(offer.expiresAt)} · redeem once`
                  : "Redeem once"}
              </span>
            </label>
          ))}
        </div>
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" onClick={() => onRegister(selected)}>
            Register with {selected.length} offer{selected.length === 1 ? "" : "s"}
          </Button>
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
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-primary/90 sm:w-auto"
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
      <div className="mt-8 rounded-2xl border bg-card p-4 sm:p-6">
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
            <div key={event.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-100 px-4 py-3">
              <span className="size-2 rounded-full bg-emerald-500" />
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
  onOffersRequest,
  onReportRequest,
  onAccessRequest,
  bannerStatuses,
  onBannerRequest,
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
  onOffersRequest?: (event: AttendanceEvent) => void;
  onReportRequest: (event: AttendanceEvent) => void;
  onAccessRequest: (event: AttendanceEvent) => void;
  bannerStatuses?: Record<string, EventBanner["status"]>;
  onBannerRequest?: (event: AttendanceEvent) => void;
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
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-primary/90 sm:w-auto"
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
                  {event.visibility !== "public" && (
                    <span className="border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                      {event.visibility}
                    </span>
                  )}
                  {canManage && (
                    <span className="rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                      Banner · {bannerStatuses?.[event.id] ?? "none"}
                    </span>
                  )}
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
                      className="rounded-full bg-secondary px-2.5 py-1 text-xs font-medium text-muted-foreground"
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
                    className="h-11 rounded-xl border bg-card px-3 text-base font-semibold transition-colors hover:bg-accent disabled:opacity-60 sm:h-11 sm:text-xs"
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
                {canManage && onOffersRequest && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Manage offers for ${event.title}`}
                    title={`${event.offers.length} offer(s)`}
                    onClick={() => onOffersRequest(event)}
                  >
                    <IdentificationCard size={17} />
                  </Button>
                )}
                {canManage && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Event visibility and allowlist for ${event.title}`}
                    title={`Visibility: ${event.visibility}`}
                    onClick={() => onAccessRequest(event)}
                  >
                    <ShieldCheck size={17} />
                  </Button>
                )}
                {canManage && onBannerRequest && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Public banner settings for ${event.title}`}
                    title="Public banner settings"
                    onClick={() => onBannerRequest(event)}
                  >
                    <Megaphone size={17} />
                  </Button>
                )}
                {canManage && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onReportRequest(event)}
                  >
                    <Printer size={15} />
                    {event.status === "CLOSED" ? "Print report" : "Draft preview"}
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

function operatorAccessLabel(result?: EventOperatorAccess): string {
  if (!result || result.status === "checking") return "Checking";
  if (result.status === "allowed") return "Can scan";
  if (result.status === "upcoming" || result.reason === "upcoming") return "Scheduled";
  if (result.reason === "expired" || result.status === "expired") return "Expired";
  if (result.reason === "revoked") return "Revoked";
  if (result.reason === "error") return "Unavailable";
  if (result.reason === "missing_permission") return "No scan permission";
  return "No access";
}

type OperatorPermissionInfo = {
  key: string;
  label: string;
  description: string;
};

type AdminOperatorAssignment = {
  id: number;
  user_id: number;
  name: string;
  avatar_url?: string | null;
  student_id?: string | null;
  serial?: string | null;
  role?: string | null;
  permissions: string[];
  resource_type: string;
  resource_id?: string | null;
  status: "active" | "scheduled" | "expired" | "suspended" | "revoked";
  starts_at?: string | null;
  expires_at?: string | null;
  assigned_by?: string | null;
  assigned_at?: string | null;
  revoked_by?: string | null;
  revoked_at?: string | null;
  expired_at?: string | null;
  reason?: string | null;
};

type OperatorAssignmentPage = {
  current_page: number;
  last_page: number;
  total: number;
};

function exactTimestamp(value?: string | null): string {
  if (!value) return "Not set";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : `${date.toLocaleString()} (${date.toISOString()})`;
}

function AdminOperatorsView({ events }: { events: AttendanceEvent[] }) {
  const [assignments, setAssignments] = useState<AdminOperatorAssignment[]>([]);
  const [permissionCatalog, setPermissionCatalog] = useState<OperatorPermissionInfo[]>([]);
  const [pageMeta, setPageMeta] = useState<OperatorAssignmentPage>({
    current_page: 1,
    last_page: 1,
    total: 0,
  });
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState<AdminOperatorAssignment | null>(null);
  const [editing, setEditing] = useState(false);
  const [editStartsAt, setEditStartsAt] = useState("");
  const [editExpiresAt, setEditExpiresAt] = useState("");
  const [editPermissions, setEditPermissions] = useState<string[]>([]);
  const [editReason, setEditReason] = useState("");
  const [revokeReason, setRevokeReason] = useState("");
  const [busy, setBusy] = useState(false);

  const loadAssignments = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({
        status,
        page: String(page),
        ...(search ? { search } : {}),
      });
      const response = await apiFetch(`/api/admin/operators?${params}`, {
        cache: "no-store",
      });
      const payload = (await response.json().catch(() => ({}))) as {
        data?: AdminOperatorAssignment[];
        meta?: OperatorAssignmentPage;
        permission_catalog?: OperatorPermissionInfo[];
        message?: string;
      };
      if (!response.ok || !Array.isArray(payload.data)) {
        throw new Error(payload.message ?? "Operator assignments could not be loaded.");
      }
      setAssignments(payload.data);
      setPermissionCatalog(
        Array.isArray(payload.permission_catalog) ? payload.permission_catalog : [],
      );
      if (payload.meta) setPageMeta(payload.meta);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Operator assignments could not be loaded.",
      );
    } finally {
      setLoading(false);
    }
  }, [page, search, status]);

  useEffect(() => {
    queueMicrotask(() => void loadAssignments());
  }, [loadAssignments]);

  function openAssignment(assignment: AdminOperatorAssignment) {
    setSelected(assignment);
    setEditing(false);
    setEditStartsAt(toDateTimeLocal(assignment.starts_at));
    setEditExpiresAt(toDateTimeLocal(assignment.expires_at));
    setEditPermissions(assignment.permissions);
    setEditReason("");
    setRevokeReason("");
  }

  async function saveAssignment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await apiFetch("/api/admin/operators", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          assignmentId: selected.id,
          permissions: editPermissions,
          startsAt: editStartsAt ? new Date(editStartsAt).toISOString() : null,
          expiresAt: new Date(editExpiresAt).toISOString(),
          reason: editReason,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        data?: {
          status?: AdminOperatorAssignment["status"];
          permissions?: string[];
          starts_at?: string | null;
          expires_at?: string | null;
        };
        message?: string;
      };
      if (!response.ok || !payload.data) {
        throw new Error(payload.message ?? "Operator assignment could not be updated.");
      }
      const updated = { ...selected, ...payload.data };
      setSelected(updated);
      setAssignments((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      setEditing(false);
      setNotice("Operator schedule and permissions were updated.");
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : "Operator assignment could not be updated.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function revokeAssignment() {
    if (!selected || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await apiFetch("/api/admin/operators", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          assignmentId: selected.id,
          reason: revokeReason,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        data?: { status?: AdminOperatorAssignment["status"]; revoked_at?: string };
        message?: string;
      };
      if (!response.ok || !payload.data) {
        throw new Error(payload.message ?? "Operator access could not be revoked.");
      }
      const updated = {
        ...selected,
        status: payload.data.status ?? "revoked",
        revoked_at: payload.data.revoked_at ?? new Date().toISOString(),
      };
      setSelected(updated);
      setAssignments((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      setNotice("Operator access was revoked.");
      setRevokeReason("");
    } catch (revokeError) {
      setError(
        revokeError instanceof Error
          ? revokeError.message
          : "Operator access could not be revoked.",
      );
    } finally {
      setBusy(false);
    }
  }

  const selectedEvent = selected?.resource_id
    ? events.find((event) => event.id === selected.resource_id)
    : undefined;
  const selectedPermissions = new Set(selected?.permissions ?? []);
  const canEdit =
    selected?.status === "active" || selected?.status === "scheduled";
  const canRevoke =
    selected?.status !== "revoked" && selected?.status !== "expired";

  return (
    <>
      <PageHeader
        eyebrow="Admin workspace · Access"
        title="Operators & Access"
        description="Review OnePass operator assignments, schedules, scope, and access state."
        action={
          <Button
            type="button"
            variant="outline"
            className="w-full sm:w-auto"
            onClick={() => void loadAssignments()}
            disabled={loading}
          >
            {loading ? <Spinner /> : <ArrowClockwise size={16} />}
            Refresh
          </Button>
        }
      />

      <section className="border bg-card p-4 sm:p-5" aria-label="Filter operator assignments">
        <form
          className="flex flex-col gap-3 sm:flex-row"
          onSubmit={(event) => {
            event.preventDefault();
            setPage(1);
            setSearch(searchInput.trim());
          }}
        >
          <div className="relative min-w-0 flex-1">
            <MagnifyingGlass
              size={17}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Search name, ID, serial, scope, or role"
              aria-label="Search operator assignments"
              className="pl-9"
            />
          </div>
          <label className="sr-only" htmlFor="operator-status-filter">
            Filter by assignment status
          </label>
          <select
            id="operator-status-filter"
            value={status}
            onChange={(event) => {
              setPage(1);
              setStatus(event.target.value);
            }}
            className="min-h-10 border bg-background px-3 text-sm"
          >
            <option value="all">All states</option>
            <option value="active">Active</option>
            <option value="scheduled">Scheduled / Upcoming</option>
            <option value="expired">Expired</option>
            <option value="suspended">Suspended account</option>
            <option value="revoked">Revoked</option>
          </select>
          <Button type="submit" variant="outline" disabled={loading}>
            Search
          </Button>
        </form>
      </section>

      {error && (
        <div className="mt-4 flex items-center justify-between gap-3 border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm" role="alert">
          <span>{error}</span>
          <Button type="button" size="sm" variant="outline" onClick={() => void loadAssignments()}>
            Retry
          </Button>
        </div>
      )}
      {notice && (
        <div className="mt-4 border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900" role="status">
          {notice}
        </div>
      )}

      <section className="mt-4 border bg-card" aria-label="Assigned operators">
        {loading ? (
          <div className="space-y-3 p-5" role="status" aria-label="Loading operator assignments">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : assignments.length === 0 ? (
          <p className="p-6 text-sm text-muted-foreground">
            No operator assignments match these filters.
          </p>
        ) : (
          <ul className="divide-y">
            {assignments.map((assignment) => {
              const event = assignment.resource_id
                ? events.find((item) => item.id === assignment.resource_id)
                : undefined;
              return (
                <li key={assignment.id}>
                  <button
                    type="button"
                    onClick={() => openAssignment(assignment)}
                    className="flex min-h-20 w-full flex-wrap items-center gap-3 px-4 py-4 text-left transition-colors hover:bg-muted/50 sm:px-5"
                    aria-label={`View access for ${assignment.name}, ${assignment.serial ?? assignment.student_id ?? "no ID"}`}
                  >
                    {assignment.avatar_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={assignment.avatar_url}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="size-11 shrink-0 border object-cover"
                      />
                    ) : (
                      <span className="grid size-11 shrink-0 place-items-center border bg-muted text-sm font-bold">
                        {assignment.name.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{assignment.name}</span>
                      <span className="mt-1 block truncate text-xs text-muted-foreground">
                        {assignment.serial ?? assignment.student_id ?? "No member ID"}
                        {" · "}
                        {event?.title ?? `${assignment.resource_type}${assignment.resource_id ? ` · ${assignment.resource_id}` : ""}`}
                      </span>
                    </span>
                    <span className="hidden min-w-40 text-xs text-muted-foreground md:block">
                      {assignment.starts_at ? formatTime(assignment.starts_at) : "No start"}
                      {" – "}
                      {assignment.expires_at ? formatTime(assignment.expires_at) : "No expiry"}
                    </span>
                    <OperatorStatusBadge status={assignment.status} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {!loading && pageMeta.total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-xs text-muted-foreground">
            <span>
              {pageMeta.total} assignment{pageMeta.total === 1 ? "" : "s"} · page {pageMeta.current_page} of {pageMeta.last_page}
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={page <= 1 || loading}
                onClick={() => setPage((current) => Math.max(1, current - 1))}
              >
                Previous
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={page >= pageMeta.last_page || loading}
                onClick={() => setPage((current) => current + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </section>

      {selected && (
        <Modal
          title="Operator access"
          onClose={() => {
            if (!busy) {
              setSelected(null);
              setEditing(false);
            }
          }}
        >
          <div className="space-y-5">
            <div className="flex items-center gap-3">
              {selected.avatar_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={selected.avatar_url}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="size-14 border object-cover"
                />
              ) : (
                <span className="grid size-14 place-items-center border bg-muted text-lg font-bold">
                  {selected.name.slice(0, 1).toUpperCase()}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{selected.name}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {selected.student_id ? `ID ${selected.student_id}` : "No student ID"}
                  {selected.serial ? ` · ${selected.serial}` : ""}
                </p>
                <OperatorStatusBadge status={selected.status} />
              </div>
            </div>

            <dl className="grid gap-3 border-y py-4 text-sm sm:grid-cols-2">
              <OperatorDetail label="Assigned scope" value={selectedEvent?.title ?? `${selected.resource_type}${selected.resource_id ? ` · ${selected.resource_id}` : ""}`} />
              <OperatorDetail label="Role" value={selected.role || "No role label"} />
              <OperatorDetail label="Assigned by" value={selected.assigned_by || "Unknown"} />
              <OperatorDetail label="Assigned at" value={exactTimestamp(selected.assigned_at)} />
              <OperatorDetail label="Starts at" value={exactTimestamp(selected.starts_at)} />
              <OperatorDetail label="Expires at" value={exactTimestamp(selected.expires_at)} />
              {selected.status === "revoked" && (
                <>
                  <OperatorDetail label="Revoked by" value={selected.revoked_by || "Unknown"} />
                  <OperatorDetail label="Revoked at" value={exactTimestamp(selected.revoked_at)} />
                </>
              )}
              {selected.reason && (
                <div className="sm:col-span-2">
                  <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Reason / audit note</dt>
                  <dd className="mt-1 break-words">{selected.reason}</dd>
                </div>
              )}
            </dl>

            <section>
              <h3 className="text-sm font-semibold">Permission breakdown</h3>
              <ul className="mt-2 space-y-2">
                {permissionCatalog.map((permission) => {
                  const granted = selectedPermissions.has(permission.key);
                  return (
                    <li key={permission.key} className="flex items-start gap-2 border p-3 text-xs">
                      <span className={granted ? "font-bold text-emerald-700" : "font-semibold text-muted-foreground"}>
                        {granted ? "Allowed" : "Not granted"}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold">{permission.label}</span>
                        <code className="text-[10px] text-muted-foreground">{permission.key}</code>
                        {permission.description && (
                          <span className="mt-1 block text-muted-foreground">{permission.description}</span>
                        )}
                      </span>
                    </li>
                  );
                })}
                {permissionCatalog.length === 0 && selected.permissions.map((permission) => (
                  <li key={permission} className="border p-3 text-xs">
                    <span className="font-semibold text-emerald-700">Allowed</span>
                    <code className="ml-2">{permission}</code>
                  </li>
                ))}
              </ul>
            </section>

            {error && <p className="border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm" role="alert">{error}</p>}
            {notice && <p className="border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-900" role="status">{notice}</p>}

            {editing && (
              <form className="space-y-4 border-t pt-4" onSubmit={(event) => void saveAssignment(event)}>
                <fieldset>
                  <legend className="text-sm font-semibold">Update permissions</legend>
                  <div className="mt-2 space-y-2">
                    {permissionCatalog.map((permission) => (
                      <label key={permission.key} className="flex items-start gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={editPermissions.includes(permission.key)}
                          onChange={(event) =>
                            setEditPermissions((current) =>
                              event.target.checked
                                ? [...new Set([...current, permission.key])]
                                : current.filter((key) => key !== permission.key),
                            )
                          }
                        />
                        <span>{permission.label} <code className="text-[10px] text-muted-foreground">{permission.key}</code></span>
                      </label>
                    ))}
                    {permissionCatalog.length === 0 && (
                      <p className="text-xs text-muted-foreground">
                        No permission catalog was provided for this application.
                      </p>
                    )}
                  </div>
                </fieldset>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="operator-edit-start">Starts at</Label>
                    <Input
                      id="operator-edit-start"
                      type="datetime-local"
                      value={editStartsAt}
                      onChange={(event) => setEditStartsAt(event.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="operator-edit-expiry">Expires at</Label>
                    <Input
                      id="operator-edit-expiry"
                      type="datetime-local"
                      required
                      value={editExpiresAt}
                      onChange={(event) => setEditExpiresAt(event.target.value)}
                    />
                  </div>
                </div>
                <div>
                  <Label htmlFor="operator-edit-reason">Audit note</Label>
                  <Input
                    id="operator-edit-reason"
                    value={editReason}
                    maxLength={1000}
                    onChange={(event) => setEditReason(event.target.value)}
                    placeholder="Reason for this change"
                  />
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button type="button" variant="outline" onClick={() => setEditing(false)} disabled={busy}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={busy || editPermissions.length === 0}>
                    {busy ? <Spinner /> : null}
                    Save changes
                  </Button>
                </div>
              </form>
            )}

            {!editing && (
              <div className="space-y-3 border-t pt-4">
                {canEdit && (
                  <Button type="button" variant="outline" onClick={() => setEditing(true)} disabled={busy} className="w-full">
                    Update schedule & permissions
                  </Button>
                )}
                {canRevoke && (
                  <>
                    <div>
                      <Label htmlFor="operator-revoke-reason">Revocation reason (optional)</Label>
                      <Input
                        id="operator-revoke-reason"
                        value={revokeReason}
                        maxLength={1000}
                        onChange={(event) => setRevokeReason(event.target.value)}
                        placeholder="Reason for immediate revocation"
                      />
                    </div>
                    <Button type="button" variant="destructive" onClick={() => void revokeAssignment()} disabled={busy} className="w-full">
                      {busy ? <Spinner /> : null}
                      Revoke operator access
                    </Button>
                  </>
                )}
              </div>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

function toDateTimeLocal(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function OperatorStatusBadge({ status }: { status: AdminOperatorAssignment["status"] }) {
  const styles: Record<AdminOperatorAssignment["status"], string> = {
    active: "border-emerald-300 bg-emerald-50 text-emerald-800",
    scheduled: "border-blue-300 bg-blue-50 text-blue-800",
    expired: "border-slate-300 bg-slate-100 text-slate-700",
    suspended: "border-amber-300 bg-amber-50 text-amber-900",
    revoked: "border-rose-300 bg-rose-50 text-rose-800",
  };
  const labels: Record<AdminOperatorAssignment["status"], string> = {
    active: "Active",
    scheduled: "Scheduled / Upcoming",
    expired: "Expired",
    suspended: "Suspended",
    revoked: "Revoked",
  };
  return (
    <span className={`inline-flex shrink-0 border px-2 py-1 text-[10px] font-bold uppercase tracking-wide ${styles[status]}`}>
      {labels[status]}
    </span>
  );
}

function OperatorDetail({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mt-1 break-words text-sm">{value}</dd>
    </div>
  );
}

function OperatorsView({ events, isAdmin }: { events: AttendanceEvent[]; isAdmin: boolean }) {
  // Results come from the shell-level session: already cached when this tab
  // opens, kept live by revalidation + expiry timers, no re-verify flash.
  const { eventAccess, refreshAll, refreshingAll, capable, scopeMissing } = useOperatorAccess();
  const selectable = events.filter((event) => event.status !== "CLOSED").slice(0, 20);
  const hasAnyRecord = selectable.some((event) => eventAccess[event.id]);
  const initialChecking =
    !isAdmin && !hasAnyRecord && (capable === null || capable === true);
  const anyScopeMissing =
    scopeMissing ||
    selectable.some((event) => eventAccess[event.id]?.scopeMissing === true);
  const assignedCount = isAdmin
    ? selectable.length
    : selectable.filter((event) => eventAccess[event.id]?.status === "allowed").length;

  if (isAdmin) return <AdminOperatorsView events={events} />;

  return (
    <>
      <PageHeader
        eyebrow="AdminShell · Operators"
        title="Your operator access"
        description="Live from OnePass, per event."
        action={
          !isAdmin ? (
            <Button
              type="button"
              variant="outline"
              className="w-full sm:w-auto"
              onClick={() => void refreshAll()}
              disabled={refreshingAll || selectable.length === 0}
            >
              {refreshingAll ? <Spinner /> : null}
              {refreshingAll ? "Checking…" : "Check again"}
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
          {initialChecking || (refreshingAll && !hasAnyRecord)
            ? "Checking your assignments…"
            : assignedCount > 0
              ? `You can run check-in for ${assignedCount} event${assignedCount === 1 ? "" : "s"}.`
              : "No operator assignments yet. Ask an ICS administrator to assign you to an event."}
        </div>
      )}

      <section className="mt-6 border bg-card">
        {initialChecking ? (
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
              const result = eventAccess[event.id];
              const allowed = isAdmin || result?.status === "allowed";
              const checkingRow = !isAdmin && (!result || result.status === "checking");
              return (
                <li key={event.id} className="flex flex-wrap items-center gap-3 px-5 py-4">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{event.title}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {event.venue} · {event.status.toLowerCase()}
                      {result?.role ? ` · ${result.role}` : ""}
                      {result?.startsAt
                        ? ` · from ${formatTime(new Date(result.startsAt).toISOString())}`
                        : ""}
                      {result?.expiresAt
                        ? ` · until ${formatTime(new Date(result.expiresAt).toISOString())}`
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
                  {checkingRow ? (
                    <span className="flex items-center gap-2 text-xs text-muted-foreground"><Spinner size={14} /> Checking</span>
                  ) : allowed ? (
                    <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-emerald-700">
                      <CheckCircle size={16} /> Can scan
                    </span>
                  ) : (
                    <span
                      className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-muted-foreground"
                      title={result?.message}
                    >
                      <WarningCircle size={16} /> {operatorAccessLabel(result)}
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
  const [submitting, setSubmitting] = useState(false);
  const [scanProfile, setScanProfile] = useState<{
    displayName: string;
    action: string;
  } | null>(null);
  const { getEventAccess, refreshEvent, refreshing } = useOperatorAccess();
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<{ stop: () => void } | null>(null);
  const firedRef = useRef(false);
  const cancelledRef = useRef(false);
  const [offerSelection, setOfferSelection] = useState<{
    eventId: string;
    offerId: string;
  } | null>(null);
  const now = useClientClock();

  const openEvents = events.filter((event) => event.status === "OPEN");
  const selectedEventId =
    eventId || openEvents[0]?.id || "";
  const selectedEvent = events.find((event) => event.id === selectedEventId);
  const availableOffers = (selectedEvent?.offers ?? []).filter(
    (offer) =>
      offer.status === "OPEN" &&
      (!offer.expiresAt || now === null || Date.parse(offer.expiresAt) > now),
  );
  const selectedOfferId =
    offerSelection?.eventId === selectedEventId ? offerSelection.offerId : "";

  // Read the shell-level cached access for this event. When the operator
  // already has a verified result, the scanner renders immediately with no
  // "Verifying…" flash; background revalidation updates this synchronously
  // when an admin revokes, suspends, or expires the assignment.
  const access = getEventAccess(selectedEventId);
  const accessState: "checking" | "allowed" | "denied" = !selectedEventId
    ? "denied"
    : isAdmin
      ? "allowed"
      : access.status === "allowed"
        ? "allowed"
        : access.status === "checking"
          ? "checking"
          : "denied";
  const accessHint = !selectedEventId
    ? "Open an event first — only OPEN events accept check-ins."
    : isAdmin
      ? "Signed in as administrator — check-in permitted."
      : access.message;
  const scopeMissing = !isAdmin && access.scopeMissing;
  const checkingAccess = refreshing[selectedEventId] === true;

  async function submitPayload(qrPayload: string) {
    setSubmitting(true);
    try {
      return await submitPayloadInner(qrPayload);
    } finally {
      setSubmitting(false);
    }
  }

  async function submitPayloadInner(qrPayload: string) {
    setScanProfile(null);
    const response = await apiFetch("/api/checkin", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        eventId: selectedEventId,
        method: "QR_SCAN",
        qrPayload,
        ...(selectedOfferId ? { offerId: selectedOfferId } : {}),
      }),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      message?: string;
      verificationRef?: string;
      displayName?: string;
      status?: string;
      offerTitle?: string;
    };
    if (response.ok && !selectedOfferId) onCheckedIn?.();
    if (response.ok) {
      setScanProfile({
        displayName: payload.displayName ?? "Verified OnePass member",
        action: selectedOfferId
          ? `Offer redeemed${payload.offerTitle ? `: ${payload.offerTitle}` : ""}.`
          : "Attendance recorded.",
      });
    }
    onNotice(
      response.ok
        ? selectedOfferId
          ? "OnePass verification accepted. Offer redeemed."
          : "OnePass verification accepted. Attendance recorded."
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

  const stopScanner = useCallback(() => {
    cancelledRef.current = true;
    controlsRef.current?.stop();
    controlsRef.current = null;
    setScanning(false);
  }, []);

  useEffect(() => () => stopScanner(), [stopScanner]);

  // If verified access disappears while the operator is on this screen
  // (admin revokes/suspends, permission removed, or assignment expires),
  // stop the camera immediately and tell them why.
  const previousAccessStateRef = useRef<"checking" | "allowed" | "denied" | null>(null);
  const allowedEventRef = useRef<string | null>(null);
  useEffect(() => {
    if (isAdmin) {
      previousAccessStateRef.current = "allowed";
      return;
    }
    const previous = previousAccessStateRef.current;
    previousAccessStateRef.current = accessState;
    if (accessState === "allowed") {
      allowedEventRef.current = selectedEventId || null;
      return;
    }
    if (previous === "allowed") {
      stopScanner();
      if (
        accessState === "denied" &&
        selectedEventId &&
        allowedEventRef.current === selectedEventId
      ) {
        onNotice(
          access.message || "Your operator access for this event is no longer active.",
        );
      }
    }
    if (accessState === "denied" && allowedEventRef.current !== selectedEventId) {
      allowedEventRef.current = null;
    }
  }, [access.message, accessState, isAdmin, onNotice, selectedEventId, stopScanner]);

  return (
    <>
      <PageHeader
        eyebrow="AdminShell · Check-in"
        title="Check-in station"
        description="Record attendance or redeem an offer included on a member’s event pass."
      />
      <section className="rounded-2xl border bg-card p-4 sm:p-6">
        <label className="block text-sm font-semibold">
          Event
          <select
            value={selectedEventId}
            onChange={(event) => onEventIdChange(event.target.value)}
            disabled={scanning || openEvents.length === 0}
            className="mt-2 h-11 w-full rounded-xl border border-input bg-background/70 px-3 text-base disabled:opacity-60 sm:text-sm"
          >
            <option value="">Select an OPEN event</option>
            {openEvents.map((event) => (
              <option key={event.id} value={event.id}>
                {event.title}
              </option>
            ))}
          </select>
        </label>

        {availableOffers.length > 0 && (
          <label className="mt-4 block text-sm font-semibold">
            Scan action
            <select
              value={selectedOfferId}
              onChange={(change) =>
                setOfferSelection(
                  change.target.value
                    ? { eventId: selectedEventId, offerId: change.target.value }
                    : null,
                )
              }
              disabled={scanning || submitting}
              className="mt-2 h-11 w-full rounded-xl border border-input bg-background/70 px-3 text-base sm:text-sm"
            >
              <option value="">Record attendance</option>
              {availableOffers.map((offer) => (
                <option key={offer.id} value={offer.id}>
                  Redeem once · {offer.title}
                </option>
              ))}
            </select>
          </label>
        )}

        {openEvents.length === 0 && (
          <p className="mt-4 flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
            <WarningCircle size={18} className="mt-0.5 shrink-0" />
            <span>
              No event is OPEN right now. An administrator must open an event
              before check-ins can run.
            </span>
          </p>
        )}

        {selectedEventId && (
          <p
            className={`mt-4 flex items-start gap-2 rounded-2xl border px-4 py-3 text-sm ${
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
            {accessState === "denied" && selectedEventId && !isAdmin && (
              <span className="flex shrink-0 flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void refreshEvent(selectedEventId)}
                  disabled={checkingAccess}
                >
                  {checkingAccess ? <Spinner size={14} /> : null}
                  {checkingAccess ? "Checking…" : "Check again"}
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

            {scanProfile && (
              <div
                role="status"
                aria-live="polite"
                className="mx-auto mt-5 flex w-full max-w-xl items-center gap-4 rounded-2xl border border-emerald-300/70 bg-emerald-50 p-4 text-emerald-950 shadow-sm"
              >
                <span
                  aria-hidden="true"
                  className="grid size-12 shrink-0 place-items-center rounded-full bg-emerald-700 text-sm font-bold text-white"
                >
                  {scanProfile.displayName
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((part) => part.charAt(0).toUpperCase())
                    .join("") || "OP"}
                </span>
                <span className="min-w-0">
                  <span className="block text-[10px] font-bold uppercase tracking-[0.16em] text-emerald-800">
                    OnePass verified profile
                  </span>
                  <span className="mt-1 block truncate text-base font-semibold">
                    {scanProfile.displayName}
                  </span>
                  <span className="mt-0.5 block text-xs text-emerald-800">
                    {scanProfile.action}
                  </span>
                </span>
              </div>
            )}

            {isAdmin && (
              <div className="mx-auto mt-6 grid w-full max-w-xl gap-5 border-t pt-5 lg:grid-cols-2">
                <form className="space-y-2" onSubmit={(event) => void submitManualCheckIn(event)}>
                  <p className="text-sm font-semibold">Manual admin check-in</p>
                  <p className="text-xs text-muted-foreground">Use only when the member cannot present a QR. The reason and administrator identity are audited.</p>
                  <Label htmlFor="manual-member-id">OnePass member ID</Label>
                  <Input id="manual-member-id" value={manualMemberId} onChange={(event) => setManualMemberId(event.target.value)} placeholder="Enter user ID (sub) for private events" required />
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
              {ticket.offers.length > 0 && (
                <p className="mt-1 text-xs text-muted-foreground">
                  Included offers: {ticket.offers.map((offer) => offer.title).join(", ")}
                </p>
              )}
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
          <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-950" role="alert">
            Missing: {health.config.missingEnv.join(", ")}. Set in deployment env, then redeploy.
          </p>
        )}
      </div>

      <PrintHeaderManager onNotice={onNotice} />

      <section className="mt-8 rounded-2xl border bg-card p-4 sm:p-6">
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

      <section className="mt-8 rounded-2xl border bg-card p-4 sm:p-6">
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
      className={`rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide ${styles[status]}`}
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
    <div className="flex flex-col items-center rounded-2xl border border-dashed border-slate-300 bg-card px-6 py-10 text-center">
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
  overlayClassName,
  contentClassName,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  overlayClassName?: string;
  contentClassName?: string;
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
      className={`fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4 ${overlayClassName ?? ""}`}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
        className={`max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-6 ${contentClassName ?? ""}`}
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
    <div className="flex flex-col gap-4 rounded-2xl border bg-card p-5 sm:flex-row sm:items-center">
      <div className="grid size-10 place-items-center rounded-xl bg-accent text-primary">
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
