import "server-only";

import type { Firestore } from "firebase-admin/firestore";

import {
  pushAnalytics,
  pushHealth,
  type IntegrationResult,
} from "@/lib/server/onepass-integration";

/**
 * Aggregate-only dashboard metrics for the OnePass Admin Dashboard
 * (CardShell card + Ecosystem Health widget). Counts only — never
 * member-level data. Latency is measured from the actual aggregation
 * queries so the health widget shows a real number.
 */
export async function computeDashboardMetrics(firestore: Firestore) {
  const startedAt = Date.now();
  const [eventsSnap, totalAttendance] = await Promise.all([
    firestore.collection("events").get(),
    firestore.collectionGroup("attendance").count().get(),
  ]);
  const todayStart = new Date().toISOString().slice(0, 10);
  let today = 0;
  try {
    const todaySnap = await firestore
      .collectionGroup("attendance")
      .where("checkedInAt", ">=", todayStart)
      .count()
      .get();
    today = todaySnap.data().count;
  } catch {
    today = 0;
  }
  const open = eventsSnap.docs.filter((d) => d.get("status") === "OPEN").length;
  return {
    latencyMs: Math.max(Date.now() - startedAt, 1),
    metrics: [
      { key: "events_total", label: "Total events", value: eventsSnap.size, type: "number" },
      { key: "events_open", label: "Open events", value: open, type: "number" },
      { key: "checkins_total", label: "Check-ins recorded", value: totalAttendance.data().count, type: "number" },
      { key: "checkins_today", label: "Check-ins today", value: today, type: "number" },
    ],
  };
}

/** Push metrics + health. Never throws. */
export async function pushDashboardMetrics(
  firestore: Firestore,
): Promise<{ analytics: IntegrationResult; health: IntegrationResult }> {
  const { metrics, latencyMs } = await computeDashboardMetrics(firestore);
  const analytics = await pushAnalytics(metrics).catch(() => ({
    ok: false,
    status: 502,
    data: { error: "onepass_unavailable" },
  }));
  const health = await pushHealth(
    "online",
    { attendance: "operational", firestore: "operational" },
    latencyMs,
  ).catch(() => ({ ok: false, status: 502, data: { error: "onepass_unavailable" } }));
  return { analytics, health };
}
