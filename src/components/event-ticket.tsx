"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { QRCode as QRCodeSVG } from "react-qr-code";
import { ArrowsClockwise, QrCode } from "@phosphor-icons/react";

import AdmitOneTicket from "@/components/flourish/admit-one-3-d-holographic-ticket";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const ICS_LOGO_URL =
  "https://eldrex.neocities.org/logo/inventory/logo-2.jpg";

export type EventTicketProps = {
  /** Event title shown on the front label line. */
  title: string;
  /** Holder display name (big print on the front). */
  holderName: string;
  /** Member number / secondary identifier. */
  memberNumber?: string;
  /** Extra meta line (venue, course, status…). */
  meta?: string;
  /** Real QR payload (member's signed OnePass qr_payload). Shown on the back face. */
  qrValue?: string;
  admitted?: boolean;
  className?: string;
};

/**
 * ICS holographic ticket — Flourish "Admit One" 3D foil ticket
 * (WebGL dithered foil + pointer tilt/glare) branded for ICS/OnePass:
 * crimson foil texture, ICS logo on the front face.
 *
 * Back-to-back interactivity: click "Flip ticket" (or the ticket) to
 * rotate 180° — the back face carries the scannable QR. Front stays
 * tilt-interactive on hover. The QR is generated live from the real
 * payload prop; no mock codes.
 */
export function EventTicket({
  title,
  holderName,
  memberNumber,
  meta,
  qrValue,
  admitted = true,
  className,
}: EventTicketProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [flipped, setFlipped] = useState(false);
  const webglOk = useSyncExternalStore(
    () => () => {},
    () => {
      try {
        return Boolean(document.createElement("canvas").getContext("webgl2"));
      } catch {
        return false;
      }
    },
    () => true,
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.floor(el.getBoundingClientRect().width);
      if (w > 0) setWidth(Math.min(w, 741));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const height = width / (741 / 425);

  return (
    <div ref={containerRef} className={cn("w-full", className)}>
      <div
        role="button"
        tabIndex={0}
        aria-label={flipped ? "Show ticket front" : "Show ticket back with QR code"}
        aria-pressed={flipped}
        onClick={() => setFlipped((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setFlipped((v) => !v);
          }
        }}
        className="relative cursor-pointer"
        style={{ height, perspective: "1400px" }}
      >
        <div
          className="relative h-full w-full transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
          style={{
            transformStyle: "preserve-3d",
            transform: flipped ? "rotateY(180deg)" : "rotateY(0deg)",
          }}
        >
          {/* FRONT — 3D holographic foil ticket (CSS fallback without WebGL2) */}
          <div className="[backface-visibility:hidden]">
            {webglOk ? (
              <AdmitOneTicket
                width={width}
                name={holderName}
                presenter="ICS · OnePass"
                event={title}
                venue={meta ?? "Navotas Polytechnic College"}
                dates={memberNumber ?? "Verified member"}
                stubText={admitted ? "Verified" : "Pending"}
                logoSrc={ICS_LOGO_URL}
              />
            ) : (
              <div
                className="holo-ticket flex items-center gap-4 border border-white/15 p-6 text-neutral-50"
                style={{ height }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={ICS_LOGO_URL} alt="ICS Attendance" className="size-14 border border-white/25 object-cover" />
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-red-300">
                    ICS · OnePass — {title}
                  </p>
                  <p className="mt-2 text-2xl font-black uppercase">{holderName}</p>
                  <p className="mt-1 text-xs uppercase tracking-widest text-neutral-400">
                    {meta ?? "Navotas Polytechnic College"}
                    {memberNumber ? ` · ${memberNumber}` : ""}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* BACK — details + scannable QR */}
          <div
            className="holo-ticket absolute inset-0 flex overflow-hidden border border-white/15 text-neutral-50 [backface-visibility:hidden]"
            style={{ transform: "rotateY(180deg)" }}
          >
            <div className="flex flex-1 flex-col justify-between p-5 sm:p-6">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-red-300">
                    ICS · OnePass Digital Pass
                </p>
                <p className="mt-4 text-lg font-bold leading-tight">{holderName}</p>
                <p className="mt-1 text-xs uppercase tracking-widest text-neutral-400">
                  {title}
                </p>
              </div>
              <dl className="space-y-2 text-sm">
                {memberNumber && (
                  <div className="flex gap-3">
                    <dt className="text-[10px] uppercase tracking-[0.2em] text-neutral-400">Member</dt>
                    <dd className="font-mono text-xs">{memberNumber}</dd>
                  </div>
                )}
                <div className="flex gap-3">
                  <dt className="text-[10px] uppercase tracking-[0.2em] text-neutral-400">Status</dt>
                  <dd className="text-xs font-bold uppercase tracking-widest">
                    {admitted ? "Verified member" : "Check eligibility"}
                  </dd>
                </div>
              </dl>
            </div>
            <div className="flex w-40 shrink-0 flex-col items-center justify-center gap-2 border-l border-dashed border-white/25 bg-white/[.04] p-4 sm:w-48">
              {qrValue ? (
                <div className="bg-white p-2">
                  <QRCodeSVG value={qrValue} size={132} bgColor="#ffffff" fgColor="#09090b" />
                </div>
              ) : (
                <div className="grid size-32 place-items-center border border-dashed border-white/30 text-neutral-500">
                  <QrCode size={36} />
                </div>
              )}
              <p className="text-center text-[10px] uppercase tracking-[0.2em] text-neutral-400">
                {qrValue ? "Scan at the gate" : "QR unavailable"}
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between">
        <p className="text-[11px] uppercase tracking-[0.2em] text-current opacity-60">
          {flipped ? "Back — present this side" : "Front — hover to tilt"}
        </p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setFlipped((v) => !v)}
          className="gap-1.5 text-xs uppercase tracking-widest"
        >
          <ArrowsClockwise size={14} /> Flip ticket
        </Button>
      </div>
    </div>
  );
}
