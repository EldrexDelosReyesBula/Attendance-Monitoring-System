import { Suspense } from "react";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { EventDetailsView } from "@/components/event-details-view";
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
} from "@/lib/server/oauth";
import { isSafeEventId } from "@/lib/server/registration";

export default function EventDetailsPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  return (
    <Suspense
      fallback={
        <main className="mx-auto max-w-3xl px-4 py-16">
          <p role="status" className="text-sm text-muted-foreground">
            Loading event details…
          </p>
        </main>
      }
    >
      <EventDetailsContent params={params} />
    </Suspense>
  );
}

async function EventDetailsContent({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const { eventId } = await params;
  if (!isSafeEventId(eventId)) notFound();

  const returnTo = `/events/${encodeURIComponent(eventId)}`;
  const jar = await cookies();
  if (!jar.get(ACCESS_TOKEN_COOKIE)?.value) {
    const refreshToken = jar.get(REFRESH_TOKEN_COOKIE)?.value;
    if (refreshToken) {
      redirect(
        `/api/auth/onepass/refresh?next=${encodeURIComponent(returnTo)}`,
      );
    }
    redirect(
      `/api/auth/onepass/start?returnTo=${encodeURIComponent(returnTo)}`,
    );
  }

  return <EventDetailsView eventId={eventId} />;
}
