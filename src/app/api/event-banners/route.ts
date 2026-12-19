import { connection, NextResponse } from "next/server";

import { publicBannerFromStored } from "@/lib/server/event-banners";
import { getFirebaseAdmin } from "@/lib/server/firebase-admin";
import { errorResponse } from "@/lib/server/http";

const PUBLIC_CACHE_CONTROL = "public, max-age=60, stale-while-revalidate=300";

export async function GET() {
  await connection();
  try {
    const { firestore } = getFirebaseAdmin();
    const snapshot = await firestore
      .collection("event_banners")
      .where("is_public_banner", "==", true)
      .get();
    const now = Date.now();
    const docsById = new Map(
      snapshot.docs.map((document) => [document.id, document.data()]),
    );
    const banners = snapshot.docs
      .map((document) =>
        publicBannerFromStored(document.id, document.data(), now),
      )
      .filter((banner) => banner !== null)
      .sort((left, right) => {
        const leftData = docsById.get(left.eventId);
        const rightData = docsById.get(right.eventId);
        const pinOrder =
          Number(rightData?.isPinned === true) -
          Number(leftData?.isPinned === true);
        if (pinOrder !== 0) return pinOrder;
        const sortOrder =
          Number(leftData?.sortOrder ?? 0) - Number(rightData?.sortOrder ?? 0);
        return (
          sortOrder ||
          Date.parse(left.startsAt) - Date.parse(right.startsAt) ||
          left.eventId.localeCompare(right.eventId)
        );
      })
      .slice(0, 60);

    return NextResponse.json(
      { banners },
      { headers: { "cache-control": PUBLIC_CACHE_CONTROL } },
    );
  } catch (error) {
    const response = errorResponse(error);
    response.headers.set("cache-control", "no-store");
    return response;
  }
}
