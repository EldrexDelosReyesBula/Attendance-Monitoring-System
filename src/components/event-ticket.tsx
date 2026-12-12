"use client";

import { useEffect, useRef, useState } from "react";
import { QRCode as QRCodeSVG } from "react-qr-code";
import { ArrowsClockwise, QrCode } from "@phosphor-icons/react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const ICS_LOGO_URL =
  "https://eldrex.neocities.org/logo/inventory/logo-2.jpg";

export type EventTicketProps = {
  title: string;
  holderName: string;
  memberNumber?: string;
  meta?: string;
  qrValue?: string;
  admitted?: boolean;
  className?: string;
};

const TICKET_ASPECT = 741 / 425;
const FLIP_THRESHOLD_PX = 56;

/**
 * ICS member pass — a plain two-sided ticket (pure CSS 3D flip, no
 * canvas, so it renders identically everywhere).
 *
 * Interaction:
 * - Click/tap or Flip button: 180° flip.
 * - Drag horizontally: ticket follows the gesture; past the threshold
 *   it completes the flip, otherwise it springs back.
 * Front and back share one measured box — identical size, no stretch.
 * The back carries the real scannable QR (member's OnePass payload)
 * and is laid out in a row at every width so it never overflows.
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
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [flipped, setFlipped] = useState(false);
  const [dragAngle, setDragAngle] = useState<number | null>(null);
  const dragRef = useRef<{ startX: number; moved: boolean } | null>(null);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.floor(el.parentElement?.getBoundingClientRect().width ?? 0);
      if (w > 0) setWidth(Math.min(w, 741));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    if (el.parentElement) observer.observe(el.parentElement);
    return () => observer.disconnect();
  }, []);

  const height = width / TICKET_ASPECT;
  // QR must fit the ticket height too, or the back clips on phones.
  const qrSize = Math.round(
    Math.min(Math.max(Math.min(width * 0.3, height * 0.6), 64), 150),
  );
  const rotation = (flipped ? 180 : 0) + (dragAngle ?? 0);
  // Long names shrink instead of wrapping into a tall stack (mobile).
  const nameLengthFactor = holderName.length > 26 ? 0.6 : holderName.length > 18 ? 0.76 : 1;
  const nameFontSize = Math.max(
    Math.round(width * 0.04),
    Math.round(width * 0.082 * nameLengthFactor),
  );
  const smallFontSize = Math.max(9, Math.round(width * 0.02));

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    dragRef.current = { startX: e.clientX, moved: false };
    (e.currentTarget as HTMLDivElement).setPointerCapture?.(e.pointerId);
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    if (Math.abs(dx) > 8) drag.moved = true;
    if (drag.moved) {
      setDragAngle(Math.max(-42, Math.min(42, (dx / Math.max(width, 1)) * 90)));
    }
  }

  function endDrag(e: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    dragRef.current = null;
    setDragAngle(null);
    if (!drag?.moved) return;
    const dx = e.clientX - drag.startX;
    if (Math.abs(dx) >= FLIP_THRESHOLD_PX) {
      setFlipped(dx < 0 ? true : false);
    }
  }

  return (
    <div className={cn("w-full min-w-0", className)}>
      <div
        ref={boxRef}
        role="button"
        tabIndex={0}
        aria-label={flipped ? "Show ticket front" : "Show ticket back with QR code"}
        aria-pressed={flipped}
        onClick={() => {
          if (dragRef.current?.moved) return;
          setFlipped((v) => !v);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setFlipped((v) => !v);
          }
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className="relative mx-auto w-full max-w-[741px] cursor-pointer touch-pan-y select-none"
        style={{ height, perspective: "1400px" }}
      >
        <div
          className="absolute inset-0 will-change-transform"
          style={{
            transformStyle: "preserve-3d",
            transform: `rotateY(${rotation}deg)`,
            transition:
              dragAngle === null ? "transform 450ms ease-out" : "none",
          }}
        >
          {/* FRONT */}
          <div
            className="absolute inset-0 [backface-visibility:hidden]"
            style={{ transformStyle: "preserve-3d" }}
          >
            <div className="absolute inset-0 overflow-hidden border border-white/15 bg-neutral-900 text-neutral-50">
              {/* perforation + stub */}
              <div
                aria-hidden="true"
                className="absolute inset-y-0 border-l border-dashed border-white/25"
                style={{ left: "78%" }}
              />
              <div
                className="absolute inset-y-0 right-0 grid place-items-center"
                style={{ width: "22%" }}
                aria-hidden="true"
              >
                <span
                  className="whitespace-nowrap font-black uppercase text-neutral-100/90"
                  style={{
                    writingMode: "vertical-rl",
                    fontSize: Math.max(12, width * 0.058),
                    letterSpacing: "0.06em",
                  }}
                >
                  {admitted ? "Verified" : "Pending"}
                </span>
              </div>

              <div
                className="absolute inset-0 flex flex-col"
                style={{ padding: `${width * 0.055}px ${width * 0.3}px ${width * 0.055}px ${width * 0.075}px` }}
              >
                <div className="flex items-start justify-between gap-3">
                  <p
                    className="max-w-[72%] uppercase leading-relaxed tracking-[0.18em] text-neutral-300"
                    style={{ fontSize: smallFontSize }}
                  >
                    ICS · OnePass // {title}
                  </p>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={ICS_LOGO_URL}
                    alt="ICS Attendance"
                    className="shrink-0 border border-white/25 object-cover"
                    style={{ width: Math.max(26, width * 0.055), height: Math.max(26, width * 0.055) }}
                  />
                </div>
                <div className="mt-auto">
                  <p
                    className="font-black uppercase leading-[0.98] tracking-tight break-words text-neutral-50 [overflow-wrap:anywhere]"
                    style={{ fontSize: nameFontSize }}
                  >
                    {holderName}
                  </p>
                  <p
                    className="mt-2 max-w-full truncate uppercase tracking-[0.18em] text-neutral-300"
                    style={{ fontSize: smallFontSize }}
                  >
                    {meta ?? "Navotas Polytechnic College"}
                    {memberNumber ? ` · ${memberNumber}` : admitted ? " · Verified member" : ""}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* BACK — centered QR presentation (same box) */}
          <div
            className="absolute inset-0 flex items-center justify-center gap-4 overflow-hidden border border-white/15 bg-neutral-900 p-4 text-left text-neutral-50 [backface-visibility:hidden] sm:gap-8 sm:px-8"
            style={{ transform: "rotateY(180deg)" }}
            aria-hidden={!flipped}
          >
            <div className="min-w-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={ICS_LOGO_URL} alt="" className="mb-3 hidden size-9 border border-white/25 object-cover min-[520px]:block" />
              <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-red-300">
                ICS · OnePass Pass
              </p>
              <p className="mt-2 truncate text-lg font-bold leading-tight sm:text-xl">{holderName}</p>
              {memberNumber && (
                <p className="mt-1 font-mono text-xs text-neutral-400">{memberNumber}</p>
              )}
              <p className="mt-3 text-[10px] font-bold uppercase tracking-[0.2em] text-emerald-300">
                {admitted ? "Verified member" : "Check eligibility"}
              </p>
            </div>
            <div className="shrink-0 text-center">
              {qrValue ? (
                <div className="bg-white p-2 shadow-[0_10px_30px_rgba(0,0,0,0.45)]">
                  <QRCodeSVG value={qrValue} size={qrSize} bgColor="#ffffff" fgColor="#09090b" />
                </div>
              ) : (
                <div
                  className="grid place-items-center border border-dashed border-white/30 text-neutral-500"
                  style={{ width: qrSize + 16, height: qrSize + 16 }}
                >
                  <QrCode size={36} />
                </div>
              )}
              <p className="mt-2 text-[10px] uppercase tracking-[0.2em] text-neutral-400">
                {qrValue ? "Scan at the gate" : "QR unavailable"}
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="mx-auto flex w-full max-w-[741px] items-center justify-between pt-3">
        <p className="text-[11px] uppercase tracking-[0.2em] opacity-60">
          {flipped ? "Back — present this side" : "Drag or tap to flip"}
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
