"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle,
  Image as ImageIcon,
  SpinnerGap,
  UploadSimple,
} from "@phosphor-icons/react";

import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api-client";

type PrintHeader = {
  id: string;
  name: string;
  imageUrl: string;
  bgType: "transparent" | "white";
  isActive: boolean;
  createdAt: string;
};

type BackgroundType = PrintHeader["bgType"];

function resizeImage(file: File, bgType: BackgroundType): Promise<File> {
  return new Promise((resolve, reject) => {
    createImageBitmap(file)
      .then((bitmap) => {
        const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext("2d");
        if (!context) {
          bitmap.close();
          reject(new Error("Image preparation is not supported in this browser."));
          return;
        }
        if (bgType === "white") {
          context.fillStyle = "#fff";
          context.fillRect(0, 0, canvas.width, canvas.height);
        }
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close();

        const outputType =
          bgType === "transparent"
            ? file.type === "image/png"
              ? "image/png"
              : "image/webp"
            : file.type === "image/webp"
              ? "image/webp"
              : "image/jpeg";
        const extension =
          outputType === "image/png"
            ? "png"
            : outputType === "image/webp"
              ? "webp"
              : "jpg";
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              reject(new Error("The selected image could not be prepared."));
              return;
            }
            resolve(
              new File(
                [blob],
                file.name.replace(/\.[^.]+$/, `.${extension}`),
                { type: outputType },
              ),
            );
          },
          outputType,
          outputType === "image/png" ? undefined : 0.88,
        );
      })
      .catch(() => reject(new Error("The selected image could not be decoded.")));
  });
}

export function PrintHeaderManager({
  onNotice,
}: {
  onNotice: (message: string) => void;
}) {
  const [headers, setHeaders] = useState<PrintHeader[]>([]);
  const [name, setName] = useState("");
  const [background, setBackground] = useState<BackgroundType>("transparent");
  const [file, setFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [activatingId, setActivatingId] = useState("");
  const [error, setError] = useState("");

  const loadHeaders = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await apiFetch("/api/admin/print-headers", {
        cache: "no-store",
      });
      const payload = (await response.json().catch(() => ({}))) as {
        headers?: PrintHeader[];
        message?: string;
      };
      if (!response.ok) {
        throw new Error(payload.message ?? "Print headers could not be loaded.");
      }
      setHeaders(Array.isArray(payload.headers) ? payload.headers : []);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Print headers could not be loaded.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => void loadHeaders());
  }, [loadHeaders]);

  async function uploadHeader(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || !file || saving) return;
    if (
      background === "transparent" &&
      file.type !== "image/png" &&
      file.type !== "image/webp"
    ) {
      setError("Transparent headers must be PNG or WebP images.");
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setError("Choose an image smaller than 15 MB before preparation.");
      return;
    }

    setSaving(true);
    setError("");
    try {
      const prepared = await resizeImage(file, background);
      if (prepared.size > 5 * 1024 * 1024) {
        throw new Error("Prepared image exceeds the 5 MB upload limit.");
      }
      const uploadData = new FormData();
      uploadData.append("file", prepared);
      uploadData.append("purpose", "print-header");
      const uploadResponse = await apiFetch("/api/upload/neocities", {
        method: "POST",
        body: uploadData,
      });
      const upload = (await uploadResponse.json().catch(() => ({}))) as {
        imageUrl?: string;
        message?: string;
      };
      if (!uploadResponse.ok || !upload.imageUrl) {
        throw new Error(upload.message ?? "Neocities upload failed.");
      }

      const saveResponse = await apiFetch("/api/admin/print-headers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          imageUrl: upload.imageUrl,
          bgType: background,
        }),
      });
      const saved = (await saveResponse.json().catch(() => ({}))) as {
        message?: string;
      };
      if (!saveResponse.ok) {
        throw new Error(
          saved.message ??
            "The image uploaded, but its header record could not be saved.",
        );
      }

      setName("");
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      await loadHeaders();
      onNotice("Reusable print header saved.");
    } catch (uploadError) {
      setError(
        uploadError instanceof Error
          ? uploadError.message
          : "Print header upload failed.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function activate(id: string) {
    if (activatingId) return;
    setActivatingId(id);
    setError("");
    try {
      const response = await apiFetch("/api/admin/print-headers", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        message?: string;
      };
      if (!response.ok) {
        throw new Error(payload.message ?? "Default header could not be changed.");
      }
      await loadHeaders();
      onNotice("Default print header updated.");
    } catch (activateError) {
      setError(
        activateError instanceof Error
          ? activateError.message
          : "Default header could not be changed.",
      );
    } finally {
      setActivatingId("");
    }
  }

  return (
    <section className="mt-8 rounded-2xl border bg-card p-4 sm:p-6">
      <div className="flex items-start gap-3">
        <ImageIcon
          size={20}
          aria-hidden="true"
          className="mt-0.5 shrink-0 text-primary"
        />
        <div>
          <h2 className="font-bold">Reusable print headers</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Upload a transparent or white-background header for attendance reports.
            Images are resized in your browser before the server-only Neocities upload.
          </p>
        </div>
      </div>

      <form onSubmit={(event) => void uploadHeader(event)} className="mt-5 grid gap-4 sm:grid-cols-2">
        <label className="space-y-2 text-sm font-medium">
          Header name
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={100}
            required
            className="h-11 w-full border bg-background px-3 text-sm"
            placeholder="e.g. ICS Officers 2026"
          />
        </label>
        <label className="space-y-2 text-sm font-medium">
          Background
          <select
            value={background}
            onChange={(event) => setBackground(event.target.value as BackgroundType)}
            className="h-11 w-full border bg-background px-3 text-sm"
          >
            <option value="transparent">Transparent PNG/WebP</option>
            <option value="white">Solid white</option>
          </select>
        </label>
        <label className="space-y-2 text-sm font-medium sm:col-span-2">
          Image
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/webp,image/jpeg"
            required
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            className="block min-h-11 w-full border bg-background p-2 text-sm file:mr-3 file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:font-semibold"
          />
          <span className="block text-xs font-normal text-muted-foreground">
            PNG, WebP, or JPEG; max 15 MB before resize and 5 MB after preparation.
          </span>
        </label>
        {error && (
          <p role="alert" className="text-sm text-destructive sm:col-span-2">
            {error}
          </p>
        )}
        <Button type="submit" disabled={saving || !file || !name.trim()} className="sm:col-span-2 sm:w-fit">
          {saving ? <SpinnerGap className="animate-spin" /> : <UploadSimple />}
          {saving ? "Uploading…" : "Upload header"}
        </Button>
      </form>

      <div className="mt-6 border-t pt-5">
        <h3 className="text-sm font-bold">Saved headers</h3>
        {loading ? (
          <p className="mt-3 text-sm text-muted-foreground">Loading headers…</p>
        ) : headers.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">No reusable headers uploaded yet.</p>
        ) : (
          <ul className="mt-3 divide-y border">
            {headers.map((header) => (
              <li key={header.id} className="flex flex-wrap items-center gap-3 p-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={header.imageUrl}
                  alt=""
                  className="h-14 w-28 border bg-white object-contain"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{header.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {header.bgType === "transparent" ? "Transparent" : "White background"}
                  </p>
                </div>
                {header.isActive ? (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                    <CheckCircle size={16} /> Default
                  </span>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={Boolean(activatingId)}
                    onClick={() => void activate(header.id)}
                  >
                    {activatingId === header.id ? <SpinnerGap className="animate-spin" /> : null}
                    Make default
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
