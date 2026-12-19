"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { apiFetch } from "@/lib/api-client";

/**
 * Shell-level operator-access session.
 *
 * OnePass is the source of truth for operator assignments and there is no
 * browser-readable copy in Firestore (browser access is denied by
 * firestore.rules), so "live" here means:
 *   - verify once when the shell mounts and cache each event's result in
 *     memory so switching tabs never re-shows the verification screen;
 *   - short-interval revalidation of the selected event + periodic refresh
 *     of all tracked events, plus refresh on focus / tab-visible / online;
 *   - a local schedule timer per assignment so access starts at `starts_at`
 *     and flips to expired the instant `expires_at` passes.
 *
 * This is strictly UX. Every write still calls requireOperator() /
 * requireAdmin() server-side, which re-checks OnePass live.
 */

type RawOperatorAccess = {
  active?: boolean;
  status?: string;
  permissions?: unknown;
  can_check_in?: boolean;
  scope_missing?: boolean;
  hint?: string;
  message?: string;
  role?: string | null;
  starts_at?: string | null;
  expires_at?: string | null;
};

export type OperatorDenialReason =
  | "not_assigned"
  | "scope_missing"
  | "missing_permission"
  | "upcoming"
  | "revoked"
  | "expired"
  | "error"
  | null;

export type EventOperatorAccess = {
  eventId: string;
  status: "checking" | "allowed" | "denied" | "upcoming" | "expired";
  active: boolean;
  canCheckIn: boolean;
  permissions: string[];
  scopeMissing: boolean;
  role: string | null;
  /** Assignment start in epoch milliseconds, when OnePass reports one. */
  startsAt: number | null;
  /** Assignment expiry in epoch milliseconds, when OnePass reports one. */
  expiresAt: number | null;
  reason: OperatorDenialReason;
  message: string;
  checkedAt: number | null;
};

export type OperatorAccessContextValue = {
  /** null = still probing whether the sign-in carries operator.access. */
  capable: boolean | null;
  /** True when the sign-in predates operator.access approval. */
  scopeMissing: boolean;
  eventAccess: Record<string, EventOperatorAccess>;
  refreshing: Record<string, boolean>;
  refreshingAll: boolean;
  refreshEvent: (eventId: string) => Promise<void>;
  refreshAll: () => Promise<void>;
  getEventAccess: (eventId: string) => EventOperatorAccess;
};

const EXPIRED_MESSAGE =
  "Your operator assignment for this event has expired. Ask an ICS administrator for a new assignment.";
const SHIFT_ENDED_MESSAGE =
  "Your scheduled operator shift has ended—you’re back in Member view.";
const UPCOMING_MESSAGE =
  "Your scheduled operator assignment has not started yet.";
const REVOKED_MESSAGE =
  "Your operator access for this event was revoked by an administrator.";
const SCOPE_MISSING_MESSAGE =
  "This sign-in doesn’t include operator access yet. Sign in again once an ICS admin approves it — or ask to be assigned to this event.";
const VERIFY_ERROR_MESSAGE =
  "Operator access could not be verified. Check your connection and retry.";

function checkingRecord(eventId: string): EventOperatorAccess {
  return {
    eventId,
    status: "checking",
    active: false,
    canCheckIn: false,
    permissions: [],
    scopeMissing: false,
    role: null,
    startsAt: null,
    expiresAt: null,
    reason: null,
    message: "Verifying your OnePass operator access…",
    checkedAt: null,
  };
}

/** Run async work over a list with bounded concurrency (OnePass can be slow). */
async function runPool<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let index = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const item = items[index++];
      await worker(item);
    }
  });
  await Promise.all(runners);
}

export const OperatorAccessContext = createContext<OperatorAccessContextValue | null>(null);

export function useOperatorAccess(): OperatorAccessContextValue {
  const value = useContext(OperatorAccessContext);
  if (!value) {
    throw new Error("useOperatorAccess must be used inside OperatorAccessContext");
  }
  return value;
}

export function useOperatorAccessSession({
  isAdmin,
  events,
  selectedEventId,
}: {
  isAdmin: boolean;
  events: Array<{ id: string; status: string }>;
  selectedEventId?: string;
}): OperatorAccessContextValue {
  const [capable, setCapable] = useState<boolean | null>(isAdmin ? true : null);
  const [scopeMissing, setScopeMissing] = useState(false);
  const [eventAccess, setEventAccess] = useState<Record<string, EventOperatorAccess>>({});
  const [refreshing, setRefreshing] = useState<Record<string, boolean>>({});
  const [refreshingAll, setRefreshingAll] = useState(false);

  const recordsRef = useRef<Record<string, EventOperatorAccess>>({});
  const everAllowedRef = useRef<Set<string>>(new Set());
  const inFlightRef = useRef<Map<string, Promise<void>>>(new Map());
  const refreshingAllRef = useRef(false);

  // Events we keep warm: the same non-closed set the Operators page lists,
  // plus whichever event the check-in view currently has selected.
  const watchedIds = useMemo(() => {
    const ids = events
      .filter((event) => event.status !== "CLOSED")
      .slice(0, 20)
      .map((event) => event.id);
    if (selectedEventId && !ids.includes(selectedEventId)) ids.push(selectedEventId);
    return ids;
  }, [events, selectedEventId]);
  const watchedKey = watchedIds.join("|");
  const watchedIdsRef = useRef<string[]>(watchedIds);
  const selectedEventIdRef = useRef<string | undefined>(selectedEventId);
  useEffect(() => {
    watchedIdsRef.current = watchedIds;
  }, [watchedIds]);
  useEffect(() => {
    selectedEventIdRef.current = selectedEventId;
  }, [selectedEventId]);

  const commitRecord = useCallback((eventId: string, record: EventOperatorAccess) => {
    recordsRef.current = { ...recordsRef.current, [eventId]: record };
    setEventAccess(recordsRef.current);
  }, []);

  // Probe once whether the sign-in carries operator.access. This is what
  // decides whether operator pages appear in the navigation.
  useEffect(() => {
    // Administrators already start with capable === true from initial state.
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
        if (cancelled) return;
        setCapable(payload.scope_missing !== true);
        setScopeMissing(payload.scope_missing === true);
      } catch {
        if (!cancelled) setCapable(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  const refreshEvent = useCallback(
    async (eventId: string) => {
      if (!eventId || isAdmin) return;
      const existing = inFlightRef.current.get(eventId);
      if (existing) return existing;

      setRefreshing((prev) => (prev[eventId] ? prev : { ...prev, [eventId]: true }));

      const task = (async () => {
        try {
          const response = await apiFetch(
            `/api/operator-access?resource_type=event&resource_id=${encodeURIComponent(eventId)}`,
            { cache: "no-store" },
          );
          const payload = (await response.json().catch(() => ({}))) as RawOperatorAccess;
          const previous = recordsRef.current[eventId];
          const wasAllowed =
            everAllowedRef.current.has(eventId) || previous?.status === "allowed";

          if (response.status === 401 || response.status === 403) {
            // Authoritative denial: the session was rejected, or the account
            // is suspended / operator access was revoked. Drop the cached
            // "allowed" state right away instead of hiding behind a network
            // error; the server already refuses writes either way.
            const upstreamMessage =
              typeof payload.message === "string" && payload.message.trim()
                ? payload.message.trim()
                : "";
            const message =
              response.status === 403
                ? upstreamMessage
                  ? `${upstreamMessage}. Operator access is no longer available.`
                  : REVOKED_MESSAGE
                : "Your OnePass sign-in is no longer valid. Sign in again to continue.";
            // A rejected session / suspended account invalidates every
            // cached event for this operator, not just the probed one.
            const nowMs = Date.now();
            const next = { ...recordsRef.current };
            next[eventId] = {
              eventId,
              status: "denied",
              active: false,
              canCheckIn: false,
              permissions: [],
              scopeMissing: false,
              role: null,
              startsAt: null,
              expiresAt: null,
              reason: "revoked",
              message,
              checkedAt: nowMs,
            };
            for (const [id, record] of Object.entries(next)) {
              if (id === eventId || record.status !== "allowed") continue;
              next[id] = {
                ...record,
                status: "denied",
                active: false,
                canCheckIn: false,
                reason: "revoked",
                message,
                checkedAt: nowMs,
              };
            }
            recordsRef.current = next;
            setEventAccess(next);
            return;
          }
          if (!response.ok) {
            throw new Error(
              typeof payload.message === "string"
                ? payload.message
                : `Operator access check failed (${response.status})`,
            );
          }

          const parsedStart =
            typeof payload.starts_at === "string" && payload.starts_at
              ? Date.parse(payload.starts_at)
              : NaN;
          const startsAt = Number.isFinite(parsedStart) ? parsedStart : null;
          const parsedExpiry =
            typeof payload.expires_at === "string" && payload.expires_at
              ? Date.parse(payload.expires_at)
              : NaN;
          const expiresAt = Number.isFinite(parsedExpiry) ? parsedExpiry : null;
          const now = Date.now();
          const isUpcoming = startsAt !== null && now < startsAt;
          const isExpired = expiresAt !== null && now >= expiresAt;
          const assignmentActive =
            typeof payload.status === "string"
              ? payload.status.toLowerCase() === "active"
              : payload.active === true;
          const eventScopeMissing = payload.scope_missing === true;
          const permissions = Array.isArray(payload.permissions)
            ? payload.permissions.filter((p): p is string => typeof p === "string")
            : [];
          const canCheckIn =
            payload.can_check_in === true &&
            assignmentActive &&
            !isUpcoming &&
            !isExpired;
          if (canCheckIn) everAllowedRef.current.add(eventId);

          let reason: OperatorDenialReason = null;
          let message: string;
          if (canCheckIn) {
            message = `Operator permission confirmed${permissions.length ? ` (${permissions.join(", ")})` : ""}.`;
          } else if (isUpcoming) {
            reason = "upcoming";
            message = UPCOMING_MESSAGE;
          } else if (eventScopeMissing) {
            reason = "scope_missing";
            message = SCOPE_MISSING_MESSAGE;
          } else if (isExpired) {
            reason = "expired";
            message = EXPIRED_MESSAGE;
          } else if (wasAllowed) {
            // Previously allowed and now not: permission removed, assignment
            // revoked, or account suspended — all handled the same way here.
            reason = "revoked";
            message = REVOKED_MESSAGE;
          } else if (payload.active === true) {
            reason = "missing_permission";
            message =
              "You’re assigned to this event but your role no longer includes check-in (scan) permission.";
          } else {
            reason = "not_assigned";
            message =
              "You’re not assigned as an operator for this event yet. Ask an ICS administrator to assign you.";
          }

          commitRecord(eventId, {
            eventId,
            status: canCheckIn
              ? "allowed"
              : isUpcoming
                ? "upcoming"
                : isExpired
                  ? "expired"
                  : "denied",
            active: assignmentActive && !isUpcoming && !isExpired,
            canCheckIn,
            permissions,
            scopeMissing: eventScopeMissing,
            role: typeof payload.role === "string" && payload.role ? payload.role : null,
            startsAt,
            expiresAt,
            reason,
            message,
            checkedAt: now,
          });
        } catch {
          // Keep the last verified state on a transient failure so a flaky
          // connection does not kick an operator out mid-session. The
          // backend still enforces live access on every write.
          if (recordsRef.current[eventId]) return;
          commitRecord(eventId, {
            eventId,
            status: "denied",
            active: false,
            canCheckIn: false,
            permissions: [],
            scopeMissing: false,
            role: null,
            startsAt: null,
            expiresAt: null,
            reason: "error",
            message: VERIFY_ERROR_MESSAGE,
            checkedAt: Date.now(),
          });
        } finally {
          setRefreshing((prev) => {
            if (!prev[eventId]) return prev;
            const next = { ...prev };
            delete next[eventId];
            return next;
          });
        }
      })();

      inFlightRef.current.set(eventId, task);
      try {
        await task;
      } finally {
        inFlightRef.current.delete(eventId);
      }
    },
    [commitRecord, isAdmin],
  );

  const refreshAll = useCallback(async () => {
    if (isAdmin || refreshingAllRef.current) return;
    const ids = watchedIdsRef.current;
    if (ids.length === 0) return;
    refreshingAllRef.current = true;
    setRefreshingAll(true);
    try {
      await runPool(ids, 4, (id) => refreshEvent(id));
    } finally {
      refreshingAllRef.current = false;
      setRefreshingAll(false);
    }
  }, [isAdmin, refreshEvent]);

  // Initial / missing-event fetch: once events are known, fill in anything
  // not already cached. Already-cached events render immediately.
  useEffect(() => {
    if (isAdmin || capable !== true) return;
    const missing = watchedIdsRef.current.filter(
      (id) => !recordsRef.current[id] && !inFlightRef.current.has(id),
    );
    if (missing.length === 0) return;
    void runPool(missing, 4, (id) => refreshEvent(id));
  }, [capable, isAdmin, refreshEvent, watchedKey]);

  // Live revalidation. OnePass has no push channel, so poll the selected
  // event frequently, all warm events slowly, and re-check immediately when
  // the tab becomes visible / focused / back online.
  useEffect(() => {
    if (isAdmin || capable !== true || typeof window === "undefined") return;

    const refreshSelectedIfStale = (maxAgeMs: number) => {
      const selected = selectedEventIdRef.current;
      if (!selected) return;
      const record = recordsRef.current[selected];
      if (!record || record.checkedAt === null || Date.now() - record.checkedAt > maxAgeMs) {
        void refreshEvent(selected);
      }
    };

    const selectedTimer = window.setInterval(() => {
      if (document.hidden) return;
      refreshSelectedIfStale(0);
    }, 10_000);

    const allTimer = window.setInterval(() => {
      if (document.hidden) return;
      const ids = watchedIdsRef.current.filter((id) => !inFlightRef.current.has(id));
      void runPool(ids, 4, (id) => refreshEvent(id));
    }, 60_000);

    const onWake = () => {
      if (document.hidden) return;
      refreshSelectedIfStale(3_000);
      const stale = watchedIdsRef.current.filter((id) => {
        const record = recordsRef.current[id];
        return !record || record.checkedAt === null || Date.now() - record.checkedAt > 15_000;
      });
      if (stale.length > 0) void runPool(stale, 4, (id) => refreshEvent(id));
    };

    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", onWake);
    window.addEventListener("online", onWake);
    return () => {
      window.clearInterval(selectedTimer);
      window.clearInterval(allTimer);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", onWake);
      window.removeEventListener("online", onWake);
    };
  }, [capable, isAdmin, refreshEvent]);

  // Lightweight expiry watcher: flip access to expired the instant
  // `expiresAt` passes, then confirm with OnePass in the background.
  useEffect(() => {
    if (isAdmin) return;
    const now = Date.now();
    const dueToStart: string[] = [];
    const dueToExpire: string[] = [];
    let soonest = Infinity;
    for (const record of Object.values(eventAccess)) {
      if (record.status === "upcoming" && record.startsAt !== null) {
        if (record.startsAt <= now) dueToStart.push(record.eventId);
        else if (record.startsAt < soonest) soonest = record.startsAt;
      }
      if (record.status === "allowed" && record.expiresAt !== null) {
        if (record.expiresAt <= now) dueToExpire.push(record.eventId);
        else if (record.expiresAt < soonest) soonest = record.expiresAt;
      }
    }

    const markDue = (startIds: string[], expiredIds: string[]) => {
      const next = { ...recordsRef.current };
      let changed = false;
      for (const id of startIds) {
        const current = next[id];
        if (!current || current.status !== "upcoming") continue;
        next[id] = {
          ...current,
          status: "checking",
          active: false,
          canCheckIn: false,
          message: "Your scheduled operator assignment is starting. Verifying access…",
        };
        changed = true;
      }
      for (const id of expiredIds) {
        const current = next[id];
        if (!current || current.status !== "allowed") continue;
        next[id] = {
          ...current,
          status: "expired",
          active: false,
          canCheckIn: false,
          reason: "expired",
          message: SHIFT_ENDED_MESSAGE,
        };
        changed = true;
      }
      if (changed) {
        recordsRef.current = next;
        setEventAccess(next);
      }
    };

    if (dueToStart.length > 0 || dueToExpire.length > 0) {
      markDue(dueToStart, dueToExpire);
      for (const id of [...dueToStart, ...dueToExpire]) void refreshEvent(id);
      return;
    }
    if (!Number.isFinite(soonest)) return;

    const delay = Math.max(0, soonest - Date.now());
    const timer = window.setTimeout(() => {
      const currentRecords = Object.values(recordsRef.current);
      const startIds = currentRecords
        .filter(
          (record) =>
            record.status === "upcoming" &&
            record.startsAt !== null &&
            record.startsAt <= Date.now(),
        )
        .map((record) => record.eventId);
      const expiredIds = currentRecords
        .filter(
          (record) =>
            record.status === "allowed" &&
            record.expiresAt !== null &&
            record.expiresAt <= Date.now(),
        )
        .map((record) => record.eventId);
      if (startIds.length === 0 && expiredIds.length === 0) return;
      markDue(startIds, expiredIds);
      for (const id of [...startIds, ...expiredIds]) void refreshEvent(id);
    }, Math.min(delay, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [eventAccess, isAdmin, refreshEvent]);

  const getEventAccess = useCallback(
    (eventId: string) => eventAccess[eventId] ?? checkingRecord(eventId),
    [eventAccess],
  );

  return useMemo<OperatorAccessContextValue>(
    () => ({
      capable,
      scopeMissing,
      eventAccess,
      refreshing,
      refreshingAll,
      refreshEvent,
      refreshAll,
      getEventAccess,
    }),
    [
      capable,
      scopeMissing,
      eventAccess,
      refreshing,
      refreshingAll,
      refreshEvent,
      refreshAll,
      getEventAccess,
    ],
  );
}

export function OperatorAccessProvider({
  value,
  children,
}: {
  value: OperatorAccessContextValue;
  children: ReactNode;
}) {
  return (
    <OperatorAccessContext.Provider value={value}>
      {children}
    </OperatorAccessContext.Provider>
  );
}

/**
 * Convenience wrapper when a subtree owns the whole session (the current
 * app is a single shell, so AttendanceShell uses useOperatorAccessSession +
 * OperatorAccessProvider directly).
 */
export function OperatorAccessBoundary({
  isAdmin,
  events,
  selectedEventId,
  children,
}: {
  isAdmin: boolean;
  events: Array<{ id: string; status: string }>;
  selectedEventId?: string;
  children: ReactNode;
}) {
  const value = useOperatorAccessSession({ isAdmin, events, selectedEventId });
  return <OperatorAccessProvider value={value}>{children}</OperatorAccessProvider>;
}
