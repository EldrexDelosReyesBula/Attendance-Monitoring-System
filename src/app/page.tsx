import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { WarningCircle } from "@phosphor-icons/react/dist/ssr";
import { Suspense } from "react";

import { AdminShellInit } from "@/components/adminshell-init";
import { AttendanceShell } from "@/components/attendance-shell";
import { EventTicket } from "@/components/event-ticket";
import { OnePassButton } from "@/components/onepass-button";
import { PhysicsFooter } from "@/components/physics-footer";
import { SilentSsoInit } from "@/components/silent-sso-init";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import { normalizeInviteCode } from "@/lib/server/invites";
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
  SILENT_BLOCK_COOKIE,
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
    checkin?: string | string[];
    token?: string | string[];
    silent?: string | string[];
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
  const selfCheckinEventId = Array.isArray(params.checkin) ? params.checkin[0] : params.checkin;
  const selfCheckinToken = Array.isArray(params.token) ? params.token[0] : params.token;

  const jar = await cookies();
  const refreshToken = jar.get(REFRESH_TOKEN_COOKIE)?.value;
  // Silent-SSO landing state: `?silent=failed` = prompt=none found no
  // OnePass session (block further attempts this tab); the blocked cookie
  // = explicit sign-out (never auto re-sign-in).
  const silentFailed =
    (Array.isArray(params.silent) ? params.silent[0] : params.silent) ===
    "failed";
  const silentBlocked = Boolean(jar.get(SILENT_BLOCK_COOKIE)?.value);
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
        selfCheckinEventId={selfCheckinEventId}
        selfCheckinToken={selfCheckinToken}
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
      selfCheckinEventId={selfCheckinEventId}
      selfCheckinToken={selfCheckinToken}
      silentFailed={silentFailed}
      silentBlocked={silentBlocked}
    />
  );
}

function LoadingShell() {
  return (
    <main className="min-h-screen bg-background" role="status" aria-label="Loading ICS Attendance">
      <div className="border-b">
        <div className="flex h-16 items-center justify-between px-4 sm:px-8">
          <Skeleton className="h-9 w-44" />
          <Skeleton className="h-10 w-44" />
        </div>
      </div>
      <div className="mx-auto max-w-6xl space-y-4 px-4 py-16 sm:px-6">
        <p className="text-sm font-medium text-muted-foreground">
          Loading ICS Attendance…
        </p>
        <Skeleton className="h-4 w-44" />
        <Skeleton className="h-12 w-3/4 max-w-xl" />
        <Skeleton className="h-12 w-1/2 max-w-md" />
        <Skeleton className="h-5 w-80 max-w-full" />
        <div className="flex flex-wrap gap-3 pt-4">
          <Skeleton className="h-11 w-52" />
          <Skeleton className="h-11 w-44" />
        </div>
        <Skeleton className="mt-8 h-64 w-full max-w-2xl" />
      </div>
    </main>
  );
}

function LandingPage({
  authError,
  expectedRedirectUri,
  registeredRedirectUris,
  inviteEvent,
  selfCheckinEventId,
  selfCheckinToken,
  silentFailed = false,
  silentBlocked = false,
}: {
  authError?: string;
  expectedRedirectUri?: string;
  registeredRedirectUris?: string;
  inviteEvent?: InviteEventSummary;
  selfCheckinEventId?: string;
  selfCheckinToken?: string;
  silentFailed?: boolean;
  silentBlocked?: boolean;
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
  const selfCheckinReturnTo = selfCheckinEventId && selfCheckinToken
    ? `/?checkin=${encodeURIComponent(selfCheckinEventId)}&token=${encodeURIComponent(selfCheckinToken)}`
    : null;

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
      {/* Silent SSO: reuse a live OnePass session with no picker. Skipped
          after sign-out (cookie) and whenever an auth error is showing;
          a miss lands back here with ?silent=failed and blocks retries. */}
      {!errorMessage && !silentBlocked && (
        <SilentSsoInit
          silentFailed={silentFailed}
          returnTo={
            inviteEvent
              ? `/?invite=${inviteEvent.code}`
              : (selfCheckinReturnTo ?? undefined)
          }
        />
      )}
      <header className="border-b border-white/10">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="https://eldrex.neocities.org/logo/inventory/logo-2.jpg"
              alt="ICS Attendance"
              className="size-9 shrink-0 border border-white/15 object-cover"
            />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">ICS Attendance</p>
              <p className="hidden text-[10px] font-semibold uppercase tracking-[0.2em] text-neutral-500 min-[420px]:block">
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
        <div className="mx-auto max-w-5xl px-4 pt-6 sm:px-6">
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
        <div className="mx-auto max-w-5xl px-4 pt-8 sm:px-6">
          <Card className="border-l-4 border-l-emerald-500 bg-neutral-900 text-neutral-50">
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

      {selfCheckinReturnTo && (
        <div className="mx-auto max-w-5xl px-4 pt-8 sm:px-6">
          <Card className="border-l-4 border-l-red-500 bg-neutral-900 text-neutral-50">
            <CardContent className="flex flex-wrap items-center gap-4 p-5">
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-red-300">Event self check-in</p>
                <p className="mt-1 text-sm text-neutral-300">Sign in with OnePass to verify your identity and record your attendance.</p>
              </div>
              <OnePassButton href={`/api/auth/onepass/start?returnTo=${encodeURIComponent(selfCheckinReturnTo)}`} label="Sign in to check in" />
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
          className="absolute inset-0 -z-20 h-full w-full object-cover object-[center_72%] opacity-40"
        />
        <div className="absolute inset-0 -z-10 bg-gradient-to-b from-neutral-950/85 via-neutral-950/70 to-neutral-950" />
        <div className="absolute inset-0 -z-10 bg-gradient-to-r from-neutral-950/60 via-transparent to-transparent" />
        <div className="mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)] items-center gap-10 px-4 py-16 sm:px-6 sm:py-20 lg:grid-cols-[1.05fr_.95fr] lg:gap-16 lg:px-10 lg:py-24">
          <div className="min-w-0 self-center">
            <p className="mb-5 text-[11px] font-bold uppercase tracking-[0.28em] text-red-300 sm:text-xs">
              Campus operations platform
            </p>
            <h1 className="max-w-3xl text-4xl font-bold leading-[1.08] tracking-tight sm:text-5xl">
              Attendance operations, built for trusted campus events.
            </h1>
            <p className="mt-6 max-w-xl text-base leading-7 text-neutral-300 sm:mt-7 sm:text-lg sm:leading-8">
              OnePass sign-in. Verified operators. QR check-in, recorded
              instantly.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <OnePassButton className="w-full justify-center sm:w-auto" />
              <a
                href="/api/auth/onepass/start?prompt=add_account"
                className="inline-flex min-h-11 items-center justify-center px-2 text-sm text-neutral-300 underline-offset-4 hover:text-white hover:underline"
              >
                Use a different account
              </a>
            </div>
          </div>

          <div className="min-w-0">
            <EventTicket
              title="Freshers Orientation"
              holderName="ICS Member"
              memberNumber="OP-26-M-000001"
              meta="Main Hall · QR check-in"
              qrValue="https://ics-attendance.vercel.app"
            />
          </div>
        </div>
      </section>

      <section className="border-t border-white/10">
        <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6 sm:py-16">
          <h2 className="text-xl font-bold tracking-tight sm:text-2xl">How check-in works</h2>
          <ol className="mt-8 grid gap-8 sm:grid-cols-3 sm:gap-10">
            {[
              {
                step: "01",
                title: "Sign in with OnePass",
                text: "Members, operators, and administrators use the same sign-in.",
              },
              {
                step: "02",
                title: "Admin opens an event",
                text: "Operators are authorized for that event only.",
              },
              {
                step: "03",
                title: "Scan and verify",
                text: "OnePass verifies the QR live. Duplicates are rejected.",
              },
            ].map((item) => (
              <li key={item.step}>
                <p className="text-sm font-bold text-red-400">{item.step}</p>
                <h3 className="mt-2 font-semibold">{item.title}</h3>
                <p className="mt-1.5 text-sm leading-6 text-neutral-400">{item.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <footer className="border-t border-white/10">
        <PhysicsFooter />
        <div className="mx-auto flex max-w-5xl flex-col gap-1.5 px-4 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-xs text-neutral-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p>ICS Attendance · Integrated Computer Society, Navotas Polytechnic College</p>
          <p>Powered by OnePass</p>
        </div>
      </footer>
    </main>
  );
}

export default function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <Suspense fallback={<LoadingShell />}>
      <SessionAwareHome searchParams={searchParams} />
    </Suspense>
  );
}
