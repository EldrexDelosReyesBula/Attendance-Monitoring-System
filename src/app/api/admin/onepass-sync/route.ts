import { connection, NextRequest, NextResponse } from "next/server";

import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import { bearerToken, errorResponse } from "@/lib/server/http";
import {
  declareDataCollection,
  pushAnalytics,
  pushHealth,
  registerCardShellCard,
  resolveAppContext,
  type IntegrationResult,
} from "@/lib/server/onepass-integration";
import { requireAdmin } from "@/lib/server/onepass-auth";

type Step = { name: string; ok: boolean; status: number; detail?: string };

function toStep(name: string, result: IntegrationResult): Step {
  let detail: string | undefined;
  const data = result.data as { message?: unknown; error?: unknown } | null;
  if (typeof data?.message === "string") detail = data.message;
  else if (typeof data?.error === "string") detail = data.error;
  return { name, ok: result.ok, status: result.status, detail };
}

async function aggregateMetrics() {
  const { firestore } = getFirebaseAdmin();
  const [eventsSnap, totalAttendance, todayStart] = await Promise.all([
    firestore.collection("events").get(),
    firestore.collectionGroup("attendance").count().get(),
    Promise.resolve(new Date().toISOString().slice(0, 10)),
  ]);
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
  return [
    { key: "events_total", label: "Total events", value: eventsSnap.size, type: "number" },
    { key: "events_open", label: "Open events", value: open, type: "number" },
    { key: "checkins_total", label: "Check-ins recorded", value: totalAttendance.data().count, type: "number" },
    { key: "checkins_today", label: "Check-ins today", value: today, type: "number" },
  ];
}

/**
 * One-click deep-integration sync (admin only):
 * 1. declares this app's data-collection categories in OnePass,
 * 2. (re)registers the CardShell dashboard card (admin approval in
 *    OnePass required before it renders),
 * 3. pushes aggregate attendance metrics + health to the Admin Dashboard.
 * Aggregates only — no member-level data ever leaves this app.
 */
export async function POST(request: NextRequest) {
  await connection();
  try {
    await requireAdmin(bearerToken(request));

    const context = await resolveAppContext();
    if (!context) {
      return NextResponse.json(
        {
          ok: false,
          steps: [
            {
              name: "resolve_app",
              ok: false,
              status: 502,
              detail:
                "Could not resolve this app in OnePass. Check ONEPASS_OIDC_CLIENT_ID/SECRET and try again.",
            },
          ],
        },
        { status: 502 },
      );
    }

    const steps: Step[] = [{ name: "resolve_app", ok: true, status: 200 }];

    steps.push(toStep("declare_data_collection", await declareDataCollection()));
    steps.push(toStep("register_cardshell_card", await registerCardShellCard()));

    const metrics = await aggregateMetrics().catch(() => null);
    if (metrics) {
      steps.push(toStep("push_analytics", await pushAnalytics(metrics)));
    } else {
      steps.push({ name: "push_analytics", ok: false, status: 503, detail: "Firestore aggregation unavailable" });
    }

    steps.push(
      toStep(
        "push_health",
        await pushHealth("online", {
          attendance: "operational",
          firestore: "operational",
        }),
      ),
    );

    return NextResponse.json({ ok: steps.every((s) => s.ok), steps });
  } catch (error) {
    return errorResponse(error);
  }
}
