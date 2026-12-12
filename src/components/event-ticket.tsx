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
 * ICS holographic ticket — pure CSS foil (no WebGL canvas, so it can
 * never render blank/broken across devices or remounts).
 *
 * Interaction:
 * - Hover (mouse): foil tilts in 3D with a pointer-tracking glare.
 * - Click/tap or Flip button: spring 180° flip.
 * - Drag horizontally: ticket follows the gesture in 3D; past the
 *   threshold it completes the flip, otherwise it springs back.
 * Front and back share one measured box — identical size, no stretch.
 * The back carries the real scannable QR (member's OnePass payload).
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
  const tiltRef = useRef<HTMLDivElement>(null);
  const glareRef = useRef<HTMLDivElement>(null);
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
  const qrSize = Math.round(Math.min(Math.max(width * 0.3, 84), 150));
  const rotation = (flipped ? 180 : 0) + (dragAngle ?? 0);
  // Long names shrink instead of wrapping into a tall stack (mobile).
  const nameLengthFactor = holderName.length > 26 ? 0.6 : holderName.length > 18 ? 0.76 : 1;
  const nameFontSize = Math.max(
    Math.round(width * 0.04),
    Math.round(width * 0.082 * nameLengthFactor),
  );
  const smallFontSize = Math.max(9, Math.round(width * 0.02));

  function applyTilt(clientX: number, clientY: number, rect: DOMRect) {
    const dx = (clientX - rect.left) / rect.width - 0.5;
    const dy = (clientY - rect.top) / rect.height - 0.5;
    if (tiltRef.current) {
      tiltRef.current.style.transform = `perspective(1100px) rotateX(${(-dy * 2 * 6).toFixed(2)}deg) rotateY(${(dx * 2 * 6).toFixed(2)}deg)`;
    }
    if (glareRef.current) {
      glareRef.current.style.background = `radial-gradient(42% 58% at ${(dx + 0.5) * 100}% ${(dy + 0.5) * 100}%, rgba(255,255,255,0.18) 0%, rgba(255,255,255,0) 70%)`;
    }
  }

  function resetTilt() {
    if (tiltRef.current) {
      tiltRef.current.style.transition = "transform 420ms cubic-bezier(0.22,1,0.36,1)";
      tiltRef.current.style.transform = "perspective(1100px) rotateX(0deg) rotateY(0deg)";
    }
    if (glareRef.current) glareRef.current.style.background = "transparent";
  }

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    dragRef.current = { startX: e.clientX, moved: false };
    (e.currentTarget as HTMLDivElement).setPointerCapture?.(e.pointerId);
    if (tiltRef.current) tiltRef.current.style.transition = "none";
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    const rect = e.currentTarget.getBoundingClientRect();
    if (drag) {
      const dx = e.clientX - drag.startX;
      if (Math.abs(dx) > 8) drag.moved = true;
      if (drag.moved) {
        setDragAngle(Math.max(-42, Math.min(42, (dx / Math.max(width, 1)) * 90)));
        return;
      }
    }
    if (e.pointerType === "mouse" && !flipped) applyTilt(e.clientX, e.clientY, rect);
  }

  function endDrag(e: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    dragRef.current = null;
    setDragAngle(null);
    resetTilt();
    if (!drag?.moved) return;
    const dx = e.clientX - drag.startX;
    if (Math.abs(dx) >= FLIP_THRESHOLD_PX) {
      setFlipped(dx < 0 ? true : false);
    }
  }

  return (
    <div className={cn("w-full", className)}>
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
        onPointerLeave={() => {
          if (!dragRef.current) resetTilt();
        }}
        className="relative mx-auto w-full max-w-[741px] cursor-pointer touch-pan-y select-none"
        style={{ height, perspective: "1400px" }}
      >
        <div
          className="absolute inset-0 will-change-transform"
          style={{
            transformStyle: "preserve-3d",
            transform: `rotateY(${rotation}deg)`,
            transition:
              dragAngle === null
                ? "transform 680ms cubic-bezier(0.34, 1.35, 0.5, 1)"
                : "none",
          }}
        >
          {/* FRONT — CSS holographic foil ticket */}
          <div
            ref={tiltRef}
            className="absolute inset-0 [backface-visibility:hidden]"
            style={{ transformStyle: "preserve-3d" }}
          >
            <div className="holo-ticket absolute inset-0 overflow-hidden border border-white/15 text-neutral-50">
              <div className="holo-sheen" aria-hidden="true" />
              <div
                ref={glareRef}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 transition-[background] duration-300"
              />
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
                    className="max-w-[72%] truncate whitespace-nowrap uppercase tracking-[0.18em] text-neutral-300"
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
                    className="font-black uppercase leading-[0.98] tracking-tight text-neutral-50"
                    style={{ fontSize: nameFontSize, textShadow: "0 2px 14px rgba(0,0,0,0.55)" }}
                  >
                    {holderName}
                  </p>
                  <p
                    className="mt-2 uppercase tracking-[0.18em] text-neutral-300"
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
            className="holo-ticket absolute inset-0 flex flex-col items-center justify-center gap-3 overflow-hidden border border-white/15 p-4 text-center text-neutral-50 [backface-visibility:hidden] sm:flex-row sm:gap-8 sm:p-0 sm:text-left"
            style={{ transform: "rotateY(180deg)" }}
            aria-hidden={!flipped}
          >
            <div className="min-w-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={ICS_LOGO_URL} alt="" className="mx-auto mb-3 size-9 border border-white/25 object-cover sm:mx-0" />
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
