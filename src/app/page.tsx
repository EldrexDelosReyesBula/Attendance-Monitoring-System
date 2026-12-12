import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CheckCircle, QrCode, ShieldCheck, UsersThree, WarningCircle } from "@phosphor-icons/react/dist/ssr";
import { Suspense, type ReactNode } from "react";

import { AdminShellInit } from "@/components/adminshell-init";
import { AttendanceShell } from "@/components/attendance-shell";
import { EventTicket } from "@/components/event-ticket";
import { OnePassButton } from "@/components/onepass-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import { normalizeInviteCode } from "@/lib/server/invites";
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
} from "@/lib/server/oauth";

export type InviteEventSummary = {
  code: string;
  title: string;
  venue: string;
  status: string;
};

/** Resolve ?invite=CODE to its event (no auth needed to *view* the invite). */
async function lookupInvite(raw: string | undefined): Promise<InviteEventSummary | undefined> {
  const code = normalizeInviteCode(raw);
  if (!code) return undefined;
  try {
    const { firestore } = getFirebaseAdmin();
    const inviteSnap = await firestore.collection("event_invites").doc(code).get();
    if (!inviteSnap.exists || inviteSnap.get("revoked") === true) return undefined;
    const eventId = String(inviteSnap.get("eventId") ?? "");
    if (!eventId) return undefined;
    const eventSnap = await firestore.collection("events").doc(eventId).get();
    if (!eventSnap.exists) return undefined;
    return {
      code,
      title: String(eventSnap.get("title") ?? "Untitled event"),
      venue: String(eventSnap.get("venue") ?? ""),
      status: String(eventSnap.get("status") ?? ""),
    };
  } catch {
    return undefined;
  }
}
import {
  isAdminClaims,
  tryResolveSessionDetailed,
} from "@/lib/server/onepass-auth";

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  invalid_oauth_state:
    "The OnePass sign-in response could not be verified. Please try signing in again.",
  oauth_token_exchange_failed:
    "OnePass did not issue an access token. Check that this app's callback URL is registered in the OnePass Developer Console, then try again.",
  access_denied: "Sign-in was declined in OnePass.",
  integration_not_configured:
    "Sign-in is not configured on the server yet. Please contact the administrator.",
  session_expired:
    "Your OnePass session expired and could not be refreshed. Please sign in again.",
  onepass_unavailable:
    "OnePass could not be reached just now (it may be waking up). Your session was kept — please try again in a few seconds.",
  account_inactive:
    "This OnePass account is not active. Please contact an ICS administrator or sign in with a different account.",
  redirect_uri_mismatch:
    "This app's callback URL is not registered for its OnePass client. In the Developer Console, register this exact redirect URI: https://ics-attendance.vercel.app/auth/callback.",
  invalid_scope:
    "OnePass rejected a requested permission scope for this app. An ICS admin must approve the requested scopes (including operator.access and offline_access) in the Developer Console before sign-in can include them.",
  invalid_client:
    "The OnePass client credentials on this server were rejected. Check ONEPASS_OIDC_CLIENT_ID / ONEPASS_OIDC_CLIENT_SECRET in the deployment environment (never in browser code).",
  login_required:
    "Your OnePass session is no longer active. Please sign in again.",
};

async function SessionAwareHome({
  searchParams,
}: {
  searchParams: Promise<{
    auth_error?: string | string[];
    expected_redirect_uri?: string | string[];
    registered_redirect_uris?: string | string[];
    view?: string | string[];
    invite?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const rawError = Array.isArray(params.auth_error)
    ? params.auth_error[0]
    : params.auth_error;
  const expectedRedirectUri = Array.isArray(params.expected_redirect_uri)
    ? params.expected_redirect_uri[0]
    : params.expected_redirect_uri;
  const registeredRedirectUris = Array.isArray(params.registered_redirect_uris)
    ? params.registered_redirect_uris[0]
    : params.registered_redirect_uris;
  const inviteEvent = await lookupInvite(
    Array.isArray(params.invite) ? params.invite[0] : params.invite,
  );

  const jar = await cookies();
  const refreshToken = jar.get(REFRESH_TOKEN_COOKIE)?.value;
  const resolution = await tryResolveSessionDetailed(
    jar.get(ACCESS_TOKEN_COOKIE)?.value,
  );

  if (resolution.kind === "signed_in") {
    const { claims } = resolution;
    const admin = isAdminClaims(claims);
    return (
      <AttendanceShell
        isAdmin={admin}
        userLabel={claims.name ?? claims.email}
        userPhoto={claims.picture ?? claims.photo_url}
        roleLabel={admin ? "Administrator" : "Member"}
        memberNumber={
          typeof claims.member_number === "string" ? claims.member_number : undefined
        }
        qrPayload={
          typeof claims.qr_payload === "string" ? claims.qr_payload : undefined
        }
        inviteCode={inviteEvent?.code}
        inviteEvent={inviteEvent}
        email={typeof claims.email === "string" ? claims.email : undefined}
        studentId={
          typeof claims.student_id === "string" ? claims.student_id : undefined
        }
        initialView={
          (["overview", "events", "operators", "check-in", "pass", "settings"] as const).includes(
            (Array.isArray(params.view) ? params.view[0] : params.view) as
              | "overview"
              | "events"
              | "operators"
              | "check-in"
              | "pass"
              | "settings",
          )
            ? ((Array.isArray(params.view) ? params.view[0] : params.view) as
                | "overview"
                | "events"
                | "operators"
                | "check-in"
                | "pass"
                | "settings")
            : undefined
        }
      />
    );
  }

  if (resolution.kind === "invalid_token" && refreshToken && !rawError) {
    // Access token expired but a refresh cookie survives. Refresh tokens
    // rotate atomically and a Server Component cannot write cookies, so
    // hand off to the refresh route handler, which exchanges, stores the
    // rotated pair, and redirects straight back here.
    redirect("/api/auth/onepass/refresh?next=%2F");
  }

  const derivedError =
    rawError ??
    (resolution.kind === "unavailable"
      ? "onepass_unavailable"
      : resolution.kind === "inactive"
        ? "account_inactive"
        : resolution.kind === "invalid_token"
          ? "session_expired"
          : undefined);

  return (
    <LandingPage
      authError={derivedError}
      expectedRedirectUri={expectedRedirectUri}
      registeredRedirectUris={registeredRedirectUris}
      inviteEvent={inviteEvent}
    />
  );
}

function LoadingShell() {
  return (
    <main className="grid min-h-screen place-items-center bg-background text-muted-foreground">
      <div className="flex items-center gap-3" role="status">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="https://eldrex.neocities.org/logo/inventory/logo-2.jpg"
          alt=""
          className="size-7 border object-cover"
        />
        <p className="text-sm font-medium">Loading ICS Attendance…</p>
      </div>
    </main>
  );
}

function LandingPage({
  authError,
  expectedRedirectUri,
  registeredRedirectUris,
  inviteEvent,
}: {
  authError?: string;
  expectedRedirectUri?: string;
  registeredRedirectUris?: string;
  inviteEvent?: InviteEventSummary;
}) {
  const baseMessage = authError
    ? (AUTH_ERROR_MESSAGES[authError] ??
      `OnePass sign-in failed (${authError}). Please try again.`)
    : undefined;
  void registeredRedirectUris;
  const redirectHint =
    authError === "redirect_uri_mismatch" && expectedRedirectUri
      ? ` Tried: ${expectedRedirectUri}. Register it in the OnePass Console, or use production.`
      : "";
  const errorMessage = baseMessage ? baseMessage + redirectHint : undefined;
  const isUnavailable = authError === "onepass_unavailable";

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: "ICS Attendance Monitoring System",
    url: "https://ics-attendance.vercel.app",
    applicationCategory: "BusinessApplication",
    operatingSystem: "Any",
    description:
      "OnePass single sign-on event attendance for the Integrated Computer Society at Navotas Polytechnic College. Administrators create events, designated OnePass tool operators scan verified member QR codes.",
    publisher: {
      "@type": "Organization",
      name: "Integrated Computer Society",
      parentOrganization: {
        "@type": "CollegeOrUniversity",
        name: "Navotas Polytechnic College",
      },
    },
  };

  return (
    <main className="dark min-h-screen overflow-hidden bg-neutral-950 text-neutral-50">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <AdminShellInit />
      <header className="border-b border-white/10 bg-neutral-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-5 lg:px-10">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="https://eldrex.neocities.org/logo/inventory/logo-2.jpg"
              alt="ICS Attendance"
              className="size-10 border border-white/15 object-cover"
            />
            <div>
              <p className="font-semibold">ICS Attendance</p>
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-neutral-400">
                Powered by OnePass
              </p>
            </div>
          </div>
          {/* No prompt=… here: OnePass reuses its session silently when one
              exists, and shows its account picker only when needed. */}
          <OnePassButton />
        </div>
      </header>

      {errorMessage && (
        <div className="mx-auto max-w-7xl px-6 pt-6 lg:px-10">
          <Alert
            variant="destructive"
            className="border-red-400/40 bg-red-500/10 text-red-100"
          >
            <WarningCircle size={18} className="text-red-300" />
            <AlertDescription role="alert">{errorMessage}</AlertDescription>
          </Alert>
          {isUnavailable && (
            <p className="mt-2 text-xs text-neutral-400">
              Still signed in with OnePass?{" "}
              <Link href="/" className="underline underline-offset-4">
                Reload this page
              </Link>{" "}
              or{" "}
              <a href="/api/auth/onepass/start" className="underline underline-offset-4">
                try signing in again
              </a>
              .
            </p>
          )}
        </div>
      )}

      {inviteEvent && (
        <div className="mx-auto max-w-7xl px-6 pt-8 lg:px-10">
          <Card className="animate-rise border-l-4 border-l-emerald-500 bg-neutral-900 text-neutral-50">
            <CardContent className="flex flex-wrap items-center gap-4 p-5">
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-emerald-300">
                  You’re invited · Code {inviteEvent.code}
                </p>
                <p className="mt-1 truncate text-xl font-bold">{inviteEvent.title}</p>
                <p className="mt-0.5 text-sm text-neutral-400">
                  {inviteEvent.venue}
                  {inviteEvent.status ? ` · ${inviteEvent.status}` : ""}
                </p>
              </div>
              <OnePassButton
                href={`/api/auth/onepass/start?returnTo=${encodeURIComponent(`/?invite=${inviteEvent.code}`)}`}
                label="Sign in to view my pass"
              />
            </CardContent>
          </Card>
        </div>
      )}

      <section className="relative isolate overflow-hidden">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="https://ebula.neocities.org/files/inventory/attendance1.webp"
          alt=""
          aria-hidden="true"
          fetchPriority="high"
          className="absolute inset-0 -z-20 h-full w-full object-cover object-[center_72%] opacity-90"
        />
        <div className="absolute inset-0 -z-10 bg-gradient-to-b from-neutral-950/55 via-neutral-950/25 to-neutral-950" />
        <div className="absolute inset-0 -z-10 bg-gradient-to-r from-neutral-950/70 via-neutral-950/20 to-transparent" />
        <div className="absolute inset-0 -z-10 bg-[radial-gradient(circle_at_75%_20%,rgba(151,27,47,.28),transparent_36%),radial-gradient(circle_at_15%_80%,rgba(45,79,132,.18),transparent_34%)]" />
        <div className="mx-auto grid max-w-7xl items-center gap-16 px-6 py-24 lg:grid-cols-[1.05fr_.95fr] lg:px-10 lg:py-32">
          <div className="animate-rise self-center">
            <p className="mb-5 text-xs font-bold uppercase tracking-[0.28em] text-red-300">
              Campus operations platform
            </p>
            <h1 className="max-w-3xl text-5xl font-bold leading-[1.05] tracking-tight sm:text-6xl">
              Attendance operations, built for trusted campus events.
            </h1>
            <p className="mt-7 max-w-xl text-lg leading-8 text-neutral-300">
              OnePass sign-in. Verified operators. QR check-in, recorded instantly.
            </p>
            <div className="mt-9 flex flex-wrap gap-3">
              <OnePassButton />
              <Button asChild size="lg" variant="outline" className="border-white/25 bg-transparent text-neutral-50 hover:bg-white/10 hover:text-white">
                <a href="/api/auth/onepass/start?prompt=add_account">
                  Use a different OnePass account
                </a>
              </Button>
              <Button asChild size="lg" variant="ghost" className="text-neutral-50 hover:bg-white/10 hover:text-white">
                <a href="https://onepass-gdbe.onrender.com/docs">Read OnePass docs</a>
              </Button>
            </div>
            <div className="mt-9 flex flex-wrap gap-5 text-sm text-neutral-300">
              <span className="inline-flex items-center gap-2">
                <CheckCircle className="text-emerald-400" weight="fill" /> Server-authorized access
              </span>
              <span className="inline-flex items-center gap-2">
                <CheckCircle className="text-emerald-400" weight="fill" /> Duplicate check-in protection
              </span>
            </div>
          </div>

          <div
            className="animate-rise transition-transform duration-500 hover:-translate-y-1"
            style={{ animationDelay: "150ms" }}
          >
            <div className="mb-3 flex items-center justify-between">
              <Badge variant="secondary">AdminShell · Member pass</Badge>
              <span className="text-[11px] uppercase tracking-[0.2em] text-neutral-400">
                Holographic ticket
              </span>
            </div>
            <EventTicket
              title="Freshers Orientation 2026"
              holderName="ICS Member"
              memberNumber="OP-26-M-000001"
              meta="Main Hall · QR check-in"
              qrValue="https://ics-attendance.vercel.app"
            />
            <p className="mt-3 text-xs text-neutral-400">
              After sign-in, this ticket carries your own OnePass QR.
            </p>
          </div>
        </div>
      </section>

      <section className="border-t border-white/10">
        <div className="mx-auto max-w-7xl px-6 py-16 lg:px-10">
          <p className="text-xs font-bold uppercase tracking-[0.28em] text-red-300">
            How check-in works
          </p>
          <h2 className="mt-3 text-3xl font-bold tracking-tight">Three steps, zero shared passwords</h2>
          <div className="mt-10 grid gap-px border border-white/10 bg-white/10 md:grid-cols-3">
            {[
              {
                step: "01",
                title: "Sign in with OnePass",
                text: "One secure sign-in for members, operators, and admins.",
              },
              {
                step: "02",
                title: "Admin opens an event",
                text: "Operators are scoped to that event only.",
              },
              {
                step: "03",
                title: "Scan. Verified. Recorded.",
                text: "OnePass verifies the QR live. Duplicates are rejected.",
              },
            ].map((item) => (
              <div key={item.step} className="group bg-neutral-950 p-6 transition-colors hover:bg-neutral-900">
                <p className="text-sm font-bold text-red-300">{item.step}</p>
                <h3 className="mt-3 text-lg font-semibold">{item.title}</h3>
                <p className="mt-2 text-sm leading-6 text-neutral-400">{item.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="border-t border-white/10 bg-white/[.03]">
        <div className="mx-auto grid max-w-7xl gap-5 px-6 py-16 md:grid-cols-3 lg:px-10">
          <Feature icon={<QrCode size={24} />} title="Fast QR check-in" text="Phone camera in, verified attendance out." />
          <Feature icon={<UsersThree size={24} />} title="Scoped operators" text="Event helpers get event-only access." />
          <Feature icon={<ShieldCheck size={24} />} title="OnePass governance" text="Roles and consent enforced by OnePass." />
        </div>
      </section>
      <footer className="border-t border-white/10 px-6 py-8 text-center text-sm text-neutral-400">
        ICS Attendance · A campus operations application integrated with OnePass.
      </footer>
    </main>
  );
}

function Feature({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <Card className="border-white/10 bg-white/[.04] text-neutral-50">
      <CardContent className="p-6">
        <div className="mb-5 grid size-11 place-items-center bg-primary/20 text-red-200">{icon}</div>
        <h2 className="mb-2 text-lg font-semibold">{title}</h2>
        <p className="text-sm leading-6 text-neutral-400">{text}</p>
      </CardContent>
    </Card>
  );
}

export default function Home({
  searchParams,
}: {
  searchParams: Promise<{ auth_error?: string | string[] }>;
}) {
  return (
    <Suspense fallback={<LoadingShell />}>
      <SessionAwareHome searchParams={searchParams} />
    </Suspense>
  );
}
