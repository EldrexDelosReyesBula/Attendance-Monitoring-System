import { connection, NextRequest, NextResponse } from "next/server";

import { sanitizeEventBanner } from "@/lib/server/event-banners";
import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import {
  bearerToken,
  errorResponse,
  notFound,
  readJson,
  conflict,
} from "@/lib/server/http";
import { requireAdmin } from "@/lib/server/onepass-auth";
import type { EventBanner } from "@/types/event-banner";

const PRIVATE_CACHE_CONTROL = "private, no-store";

function noStoreError(error: unknown) {
  const response = errorResponse(error);
  response.headers.set("cache-control", PRIVATE_CACHE_CONTROL);
  return response;
}

function responseBanner(value: Record<string, unknown>, eventId: string): EventBanner {
  return {
    eventId,
    orgName: typeof value.orgName === "string" ? value.orgName : "",
    title: typeof value.title === "string" ? value.title : "",
    bannerImageUrl:
      typeof value.bannerImageUrl === "string" ? value.bannerImageUrl : "",
    startsAt: typeof value.startsAt === "string" ? value.startsAt : "",
    endsAt: typeof value.endsAt === "string" ? value.endsAt : "",
    venue: typeof value.venue === "string" ? value.venue : "",
    audienceTag: value.audienceTag === "CAMPUS_WIDE" ? "CAMPUS_WIDE" : "ICS",
    status:
      value.status === "PUBLISHED" || value.status === "ARCHIVED"
        ? value.status
        : "DRAFT",
    is_public_banner: value.is_public_banner === true,
    publishAt: typeof value.publishAt === "string" ? value.publishAt : undefined,
    expireAt: typeof value.expireAt === "string" ? value.expireAt : undefined,
    isPinned: value.isPinned === true,
    sortOrder: typeof value.sortOrder === "number" ? value.sortOrder : 0,
    updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : undefined,
  };
}

function auditRecord(
  action: string,
  actorId: string,
  eventId: string,
  details: Record<string, unknown>,
  createdAt: string,
) {
  return {
    action,
    actorId,
    actorRole: "admin",
    targetType: "event_banner",
    targetId: eventId,
    details,
    createdAt,
  };
}

export async function GET(request: NextRequest) {
  await connection();
  try {
    await requireAdmin(bearerToken(request));
    const { firestore } = getFirebaseAdmin();
    const snapshot = await firestore
      .collection("event_banners")
      .orderBy("updatedAt", "desc")
      .limit(200)
      .get();
    const banners = snapshot.docs.map((document) =>
      responseBanner(document.data(), document.id),
    );
    return NextResponse.json(
      { banners },
      { headers: { "cache-control": PRIVATE_CACHE_CONTROL } },
    );
  } catch (error) {
    return noStoreError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requireAdmin(bearerToken(request));
    const input = sanitizeEventBanner(await readJson<unknown>(request));
    const { firestore } = getFirebaseAdmin();
    const eventReference = firestore.collection("events").doc(input.eventId);
    const bannerReference = firestore
      .collection("event_banners")
      .doc(input.eventId);
    const createdAt = new Date().toISOString();
    const actorId = String(actor.sub);
    const banner = {
      ...input,
      is_public_banner: input.status === "PUBLISHED",
      createdBy: actorId,
      updatedBy: actorId,
      createdAt,
      updatedAt: createdAt,
    };
    const auditReference = firestore.collection("auditLogs").doc();
    const publishAuditReference =
      input.status === "PUBLISHED"
        ? firestore.collection("auditLogs").doc()
        : null;
    const archiveAuditReference =
      input.status === "ARCHIVED"
        ? firestore.collection("auditLogs").doc()
        : null;

    await firestore.runTransaction(async (transaction) => {
      const [event, current] = await Promise.all([
        transaction.get(eventReference),
        transaction.get(bannerReference),
      ]);
      if (!event.exists) throw notFound("Event not found");
      if (current.exists) {
        throw conflict("banner_exists", "A banner already exists for this event");
      }
      transaction.create(bannerReference, banner);
      transaction.create(
        auditReference,
        auditRecord(
          "event_banner.created",
          actorId,
          input.eventId,
          { status: input.status },
          createdAt,
        ),
      );
      if (publishAuditReference) {
        transaction.create(
          publishAuditReference,
          auditRecord(
            "event_banner.published",
            actorId,
            input.eventId,
            { publishAt: input.publishAt ?? null },
            createdAt,
          ),
        );
      }
      if (archiveAuditReference) {
        transaction.create(
          archiveAuditReference,
          auditRecord(
            "event_banner.archived",
            actorId,
            input.eventId,
            { from: null, to: input.status },
            createdAt,
          ),
        );
      }
    });

    return NextResponse.json(
      { banner: responseBanner(banner, input.eventId) },
      { status: 201, headers: { "cache-control": PRIVATE_CACHE_CONTROL } },
    );
  } catch (error) {
    return noStoreError(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const actor = await requireAdmin(bearerToken(request));
    const input = sanitizeEventBanner(await readJson<unknown>(request));
    const { firestore } = getFirebaseAdmin();
    const bannerReference = firestore
      .collection("event_banners")
      .doc(input.eventId);
    const eventReference = firestore.collection("events").doc(input.eventId);

    const updatedAt = new Date().toISOString();
    const actorId = String(actor.sub);
    const auditCollection = firestore.collection("auditLogs");
    const editedAudit = auditCollection.doc();
    const lifecycleAudits = [auditCollection.doc(), auditCollection.doc()];
    const scheduleAudit = auditCollection.doc();
    const updatedBanner = {
      ...input,
      publishAt: input.publishAt ?? null,
      expireAt: input.expireAt ?? null,
      is_public_banner: input.status === "PUBLISHED",
      updatedBy: actorId,
      updatedAt,
    };

    await firestore.runTransaction(async (transaction) => {
      const [event, current] = await Promise.all([
        transaction.get(eventReference),
        transaction.get(bannerReference),
      ]);
      if (!event.exists) throw notFound("Event not found");
      if (!current.exists) throw notFound("Banner not found");
      const previous = current.data() ?? {};
      const changedFields = (
        [
          "orgName",
          "title",
          "bannerImageUrl",
          "startsAt",
          "endsAt",
          "venue",
          "audienceTag",
          "status",
          "publishAt",
          "expireAt",
          "isPinned",
          "sortOrder",
        ] as const
      ).filter(
        (key) => JSON.stringify(previous[key] ?? null) !== JSON.stringify(updatedBanner[key] ?? null),
      );
      const scheduleChanged = changedFields.some((field) =>
        ["startsAt", "endsAt", "publishAt", "expireAt"].includes(field),
      );

      transaction.update(bannerReference, updatedBanner);
      transaction.create(
        editedAudit,
        auditRecord(
          "event_banner.edited",
          actorId,
          input.eventId,
          { changedFields, status: input.status },
          updatedAt,
        ),
      );

      const previousStatus = previous.status;
      const lifecycleActions: string[] = [];
      if (previousStatus !== "PUBLISHED" && input.status === "PUBLISHED") {
        lifecycleActions.push("event_banner.published");
      }
      if (previousStatus === "PUBLISHED" && input.status !== "PUBLISHED") {
        lifecycleActions.push("event_banner.unpublished");
      }
      if (previousStatus !== "ARCHIVED" && input.status === "ARCHIVED") {
        lifecycleActions.push("event_banner.archived");
      }
      lifecycleActions.forEach((action, index) => {
        transaction.create(
          lifecycleAudits[index],
          auditRecord(
            action,
            actorId,
            input.eventId,
            { from: previousStatus ?? null, to: input.status },
            updatedAt,
          ),
        );
      });
      if (scheduleChanged) {
        transaction.create(
          scheduleAudit,
          auditRecord(
            "event_banner.schedule_overridden",
            actorId,
            input.eventId,
            {
              publishAt: input.publishAt ?? null,
              expireAt: input.expireAt ?? null,
              startsAt: input.startsAt,
              endsAt: input.endsAt,
            },
            updatedAt,
          ),
        );
      }
    });

    return NextResponse.json(
      { banner: responseBanner(updatedBanner, input.eventId) },
      { headers: { "cache-control": PRIVATE_CACHE_CONTROL } },
    );
  } catch (error) {
    return noStoreError(error);
  }
}
