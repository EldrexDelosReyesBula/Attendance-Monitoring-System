import { randomUUID } from "node:crypto";
import { connection, NextRequest, NextResponse } from "next/server";

import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import {
  badRequest,
  bearerToken,
  errorResponse,
  notFound,
  readJson,
} from "@/lib/server/http";
import {
  getNeocitiesSite,
  isNeocitiesHeaderUrl,
} from "@/lib/server/neocities";
import { requireAdmin } from "@/lib/server/onepass-auth";

type HeaderBackground = "transparent" | "white";

export async function GET(request: NextRequest) {
  await connection();
  try {
    await requireAdmin(bearerToken(request));
    const { firestore } = getFirebaseAdmin();
    const settings = await firestore.doc("printSettings/attendance").get();
    const activeHeaderId =
      typeof settings.get("activeHeaderId") === "string"
        ? settings.get("activeHeaderId")
        : null;
    const snapshot = await firestore
      .collection("printHeaders")
      .orderBy("createdAt", "desc")
      .limit(100)
      .get();
    const headers = snapshot.docs.map((document) => ({
      id: document.id,
      ...document.data(),
      isActive: document.id === activeHeaderId,
    }));
    return NextResponse.json({ headers }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requireAdmin(bearerToken(request));
    getNeocitiesSite();
    const body = await readJson<{
      name?: unknown;
      imageUrl?: unknown;
      bgType?: unknown;
    }>(request);
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const imageUrl =
      typeof body.imageUrl === "string" ? body.imageUrl.trim() : "";
    const bgType = body.bgType;
    if (
      !name ||
      name.length > 100 ||
      !isNeocitiesHeaderUrl(imageUrl) ||
      (bgType !== "transparent" && bgType !== "white")
    ) {
      throw badRequest(
        "invalid_header",
        "A name, uploaded Neocities header image, and valid background type are required",
      );
    }

    const { firestore } = getFirebaseAdmin();
    const collection = firestore.collection("printHeaders");
    const reference = collection.doc(randomUUID());
    const settingsReference = firestore.doc("printSettings/attendance");
    const auditReference = firestore.collection("auditLogs").doc();
    const createdAt = new Date().toISOString();
    const isActive = await firestore.runTransaction(async (transaction) => {
      const settings = await transaction.get(settingsReference);
      const activeHeaderId = settings.get("activeHeaderId");
      const makeActive =
        !settings.exists ||
        typeof activeHeaderId !== "string" ||
        !activeHeaderId;
      transaction.create(reference, {
        name,
        imageUrl,
        bgType: bgType as HeaderBackground,
        isActive: makeActive,
        createdBy: String(actor.sub),
        createdAt,
        updatedAt: createdAt,
      });
      if (makeActive) {
        transaction.set(settingsReference, {
          activeHeaderId: reference.id,
          updatedAt: createdAt,
          updatedBy: String(actor.sub),
        });
      }
      transaction.create(auditReference, {
        action: "print_header.created",
        actorId: String(actor.sub),
        actorRole: "admin",
        targetType: "print_header",
        targetId: reference.id,
        details: { name, bgType },
        createdAt,
      });
      return makeActive;
    });
    return NextResponse.json(
      { id: reference.id, name, imageUrl, bgType, isActive },
      { status: 201 },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const actor = await requireAdmin(bearerToken(request));
    const body = await readJson<{ id?: unknown }>(request);
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!id || id.includes("/")) {
      throw badRequest("invalid_header", "A valid header id is required");
    }

    const { firestore } = getFirebaseAdmin();
    const collection = firestore.collection("printHeaders");
    const reference = collection.doc(id);
    const settingsReference = firestore.doc("printSettings/attendance");
    const auditReference = firestore.collection("auditLogs").doc();
    const updatedAt = new Date().toISOString();
    await firestore.runTransaction(async (transaction) => {
      const [target, settings] = await Promise.all([
        transaction.get(reference),
        transaction.get(settingsReference),
      ]);
      if (!target.exists) throw notFound("Print header not found");
      const previousId = settings.get("activeHeaderId");
      if (
        typeof previousId === "string" &&
        previousId &&
        !previousId.includes("/") &&
        previousId !== id
      ) {
        const previous = await transaction.get(collection.doc(previousId));
        if (previous.exists) {
          transaction.update(previous.ref, { isActive: false, updatedAt });
        }
      }
      transaction.update(reference, { isActive: true, updatedAt });
      transaction.set(settingsReference, {
        activeHeaderId: id,
        updatedAt,
        updatedBy: String(actor.sub),
      });
      transaction.create(auditReference, {
        action: "print_header.activated",
        actorId: String(actor.sub),
        actorRole: "admin",
        targetType: "print_header",
        targetId: id,
        details: {},
        createdAt: updatedAt,
      });
    });
    return NextResponse.json({ ok: true, id });
  } catch (error) {
    return errorResponse(error);
  }
}
