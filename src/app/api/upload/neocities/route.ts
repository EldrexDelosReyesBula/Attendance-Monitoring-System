import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

import {
  badRequest,
  configError,
  errorResponse,
  upstreamError,
  bearerToken,
} from "@/lib/server/http";
import { requireAdmin } from "@/lib/server/onepass-auth";
import { getNeocitiesSite } from "@/lib/server/neocities";

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const IMAGE_TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
} as const;

export async function POST(request: NextRequest) {
  try {
    await requireAdmin(bearerToken(request));
    const apiKey = process.env.NEOCITIES_API_KEY?.trim();
    if (!apiKey) throw configError("Neocities uploads require NEOCITIES_API_KEY");
    const site = getNeocitiesSite();

    const formData = await request.formData();
    const file = formData.get("file");
    const purpose = formData.get("purpose");
    if (typeof File === "undefined" || !(file instanceof File)) {
      throw badRequest("invalid_upload", "An image file is required");
    }
    if (purpose !== "print-header" && purpose !== "event-cover") {
      throw badRequest("invalid_upload", "A supported image purpose is required");
    }
    const extension = Object.hasOwn(IMAGE_TYPES, file.type)
      ? IMAGE_TYPES[file.type as keyof typeof IMAGE_TYPES]
      : undefined;
    if (!extension || file.size < 1 || file.size > MAX_FILE_SIZE) {
      throw badRequest(
        "invalid_upload",
        "Upload a non-empty PNG, WebP, or JPEG image up to 5 MB",
      );
    }

    const signature = new Uint8Array(
      await file.slice(0, 12).arrayBuffer(),
    );
    const isPng =
      signature.length >= 8 &&
      signature[0] === 0x89 &&
      signature[1] === 0x50 &&
      signature[2] === 0x4e &&
      signature[3] === 0x47 &&
      signature[4] === 0x0d &&
      signature[5] === 0x0a &&
      signature[6] === 0x1a &&
      signature[7] === 0x0a;
    const isJpeg =
      signature.length >= 3 &&
      signature[0] === 0xff &&
      signature[1] === 0xd8 &&
      signature[2] === 0xff;
    const isWebp =
      signature.length >= 12 &&
      String.fromCharCode(...signature.slice(0, 4)) === "RIFF" &&
      String.fromCharCode(...signature.slice(8, 12)) === "WEBP";
    if (
      (file.type === "image/png" && !isPng) ||
      (file.type === "image/jpeg" && !isJpeg) ||
      (file.type === "image/webp" && !isWebp)
    ) {
      throw badRequest("invalid_upload", "Image content does not match its file type");
    }

    const folder = purpose === "print-header" ? "headers" : "events";
    const path = `${site.pathPrefix}/${folder}/${randomUUID()}.${extension}`;
    const upload = new FormData();
    upload.append(path, file, path);

    let response: Response;
    try {
      response = await fetch("https://neocities.org/api/upload", {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}` },
        body: upload,
        cache: "no-store",
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw upstreamError("Neocities could not be reached. Please try again.");
    }

    const result = (await response.json().catch(() => null)) as
      | { result?: string; message?: string }
      | null;
    if (!response.ok || result?.result !== "success") {
      throw upstreamError(
        result?.message
          ? `Neocities rejected the upload: ${result.message}`
          : "Neocities rejected the image upload",
      );
    }

    return NextResponse.json({
      path,
      imageUrl: `${site.origin}/${path}`,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
