"use client";

import { useEffect, useRef, useState } from "react";
import { QRCode as QRCodeSVG } from "react-qr-code";
import { ArrowsClockwise, QrCode } from "@phosphor-icons/react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const ICS_LOGO_URL =
  "https://ebula.neocities.org/onepass/app/ics-attendance-logo.webp";

export type EventTicketProps = {
  title: string;
  holderName: string;
  memberNumber?: string;
  meta?: string;
  qrValue?: string;
  admitted?: boolean;
  preview?: boolean;
  className?: string;
};

const TICKET_ASPECT = 741 / 425;
const FLIP_THRESHOLD_PX = 56;

/**
 * Responsive two-sided pass with a visual-only tear-away stub.
 *
 * Interaction:
 * - Click, keyboard, or Flip button: show the other side.
 * - Drag horizontally: tilt and flip the card.
 * - Tear stub button: detach/restore the decorative stub only.
 */
export function EventTicket({
  title,
  holderName,
  memberNumber,
  meta,
  qrValue,
  admitted = true,
  preview = false,
  className,
}: EventTicketProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [flipped, setFlipped] = useState(false);
  const [stubTorn, setStubTorn] = useState(false);
  const [dragAngle, setDragAngle] = useState<number | null>(null);
  const dragRef = useRef<{ startX: number; moved: boolean } | null>(null);
  const stubDragStartRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);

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

  const qrSize = Math.round(Math.min(Math.max(width * 0.25, 64), 150));
  const rotation = (flipped ? 180 : 0) + (dragAngle ?? 0);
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
    suppressClickRef.current = true;
    window.setTimeout(() => {
      suppressClickRef.current = false;
    }, 0);
    const dx = e.clientX - drag.startX;
    if (Math.abs(dx) >= FLIP_THRESHOLD_PX) {
      setFlipped(dx < 0 ? true : false);
    }
  }

  function onStubPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    e.stopPropagation();
    if (flipped) return;
    stubDragStartRef.current = e.clientX;
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onStubPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    e.stopPropagation();
    const startX = stubDragStartRef.current;
    stubDragStartRef.current = null;
    if (startX === null) return;
    const distance = e.clientX - startX;
    if (Math.abs(distance) >= FLIP_THRESHOLD_PX) {
      setStubTorn(distance > 0);
    }
  }

  function onStubPointerCancel(e: React.PointerEvent<HTMLDivElement>) {
    e.stopPropagation();
    stubDragStartRef.current = null;
  }

  return (
    <div className={cn("w-full min-w-0", className)}>
      <div
        ref={boxRef}
        role="button"
        tabIndex={0}
        aria-label={flipped ? "Show ticket front" : "Show ticket back"}
        aria-pressed={flipped}
        onClick={() => {
          if (suppressClickRef.current) {
            suppressClickRef.current = false;
            return;
          }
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
        className="ticket-scene relative mx-auto w-full max-w-[741px] cursor-pointer touch-pan-y select-none"
        style={{ aspectRatio: String(TICKET_ASPECT), perspective: "1400px" }}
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
            <div className="absolute inset-0">
              <div className="ticket-face absolute inset-y-0 left-0 w-[78%] overflow-hidden rounded-l-[1.65rem] border border-r-0 border-white/15 text-neutral-50">
                <div aria-hidden="true" className="ticket-sheen" />
                <div
                  className="relative flex h-full flex-col"
                  style={{
                    padding: `${width * 0.055}px ${width * 0.05}px ${width * 0.055}px ${width * 0.075}px`,
                  }}
                >
                  <div className="flex items-start justify-between gap-3">
                    <p
                      className="max-w-[78%] break-words uppercase leading-relaxed tracking-[0.12em] text-neutral-300"
                      style={{ fontSize: smallFontSize }}
                    >
                      {title}
                    </p>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={ICS_LOGO_URL}
                      alt=""
                      className="shrink-0 rounded-lg border border-white/25 object-cover"
                      style={{
                        width: Math.max(26, width * 0.055),
                        height: Math.max(26, width * 0.055),
                      }}
                    />
                  </div>
                  <div className="mt-auto">
                    <p
                      className="break-words font-black uppercase leading-[0.98] tracking-tight text-neutral-50 [overflow-wrap:anywhere]"
                      style={{ fontSize: nameFontSize }}
                    >
                      {holderName}
                    </p>
                    <p
                      className="mt-2 max-w-full truncate uppercase tracking-[0.18em] text-neutral-300"
                      style={{ fontSize: smallFontSize }}
                    >
                      {[meta, memberNumber].filter(Boolean).join(" · ") ||
                        "OnePass member pass"}
                    </p>
                  </div>
                </div>
              </div>
              <div
                aria-hidden="true"
                className={cn(
                  "ticket-stub absolute inset-y-0 right-0 grid cursor-grab place-items-center rounded-r-[1.65rem] border border-l border-dashed border-white/20 bg-white/[0.045] text-neutral-100 active:cursor-grabbing",
                  stubTorn && "is-torn",
                )}
                style={{ width: "22%" }}
                onPointerDown={onStubPointerDown}
                onPointerUp={onStubPointerUp}
                onPointerCancel={onStubPointerCancel}
                onClick={(event) => event.stopPropagation()}
              >
                <span
                  className="whitespace-nowrap font-semibold uppercase tracking-[0.1em] text-white/85"
                  style={{
                    writingMode: "vertical-rl",
                    fontSize: Math.max(11, width * 0.048),
                  }}
                >
                  {preview ? "Preview" : admitted ? "Verified" : "Pending"}
                </span>
              </div>
            </div>
          </div>

          {/* BACK */}
          <div
            className="ticket-face absolute inset-0 flex items-center justify-center gap-3 overflow-hidden rounded-[1.65rem] border border-white/15 p-3 text-left text-neutral-50 [backface-visibility:hidden] sm:gap-8 sm:p-6"
            style={{ transform: "rotateY(180deg)" }}
            aria-hidden={!flipped}
          >
            <div aria-hidden="true" className="ticket-sheen" />
            <div className="min-w-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={ICS_LOGO_URL}
                alt=""
                className="relative mb-2 hidden size-8 rounded-lg border border-white/25 object-cover min-[420px]:block"
              />
              <p className="relative text-[10px] font-bold uppercase tracking-[0.18em] text-red-300">
                Member pass
              </p>
              <p className="relative mt-2 truncate text-base font-semibold leading-tight sm:text-xl">
                {holderName}
              </p>
              {memberNumber && (
                <p className="relative mt-1 font-mono text-xs text-neutral-400">
                  {memberNumber}
                </p>
              )}
              <p className="relative mt-3 text-[10px] font-medium text-neutral-300">
                {preview
                  ? "Sign in to view your QR"
                  : admitted
                    ? "Verified"
                    : "Check eligibility"}
              </p>
            </div>
            <div className="relative shrink-0 text-center">
              {qrValue ? (
                <div className="rounded-xl bg-white p-2 shadow-[0_10px_30px_rgba(0,0,0,0.45)]">
                  <QRCodeSVG
                    value={qrValue}
                    size={qrSize}
                    bgColor="#ffffff"
                    fgColor="#09090b"
                  />
                </div>
              ) : (
                <div
                  className="grid place-items-center rounded-xl border border-dashed border-white/30 text-neutral-400"
                  style={{ width: qrSize + 16, height: qrSize + 16 }}
                >
                  <QrCode size={36} />
                </div>
              )}
              <p className="mt-2 max-w-32 text-[10px] leading-4 text-neutral-400">
                {qrValue
                  ? "Show this QR at the gate"
                  : preview
                    ? "Pass preview only"
                    : "QR unavailable"}
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="mx-auto flex w-full max-w-[741px] flex-wrap items-center justify-between gap-2 pt-3">
        <p className="text-xs text-neutral-400">
          {flipped ? (preview ? "Sample preview" : "Your pass") : "Ticket preview"}
        </p>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={stubTorn}
            aria-label={
              stubTorn
                ? "Restore the decorative ticket stub"
                : "Tear off the decorative ticket stub; this does not change attendance"
            }
            disabled={flipped}
            onClick={() => setStubTorn((torn) => !torn)}
            className="gap-1.5 text-xs"
          >
            {stubTorn ? "Restore stub" : "Tear stub"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setFlipped((v) => !v)}
            className="gap-1.5 text-xs"
          >
            <ArrowsClockwise size={15} /> Flip
          </Button>
        </div>
      </div>
    </div>
  );
}
