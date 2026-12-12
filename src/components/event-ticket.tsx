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
 * ICS holographic ticket — Flourish "Admit One" 3D foil front with a
 * branded, scannable QR back face.
 *
 * Interaction (satisfying, gesture-first):
 * - Hover (fine pointer): the foil tilts with pointer glare.
 * - Click/tap ticket or Flip button: spring 180° flip
 *   (cubic-bezier overshoot, slight squash mid-flip via shadow/scale).
 * - Drag horizontally: the ticket follows your finger in 3D and either
 *   completes the flip past the threshold or springs back.
 * Both faces share ONE measured box (front = back = width × width/aspect),
 * so nothing stretches between sides. Falls back to a CSS foil ticket
 * when WebGL2 is unavailable.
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
  const qrSize = Math.round(Math.min(Math.max(width * 0.34, 96), 168));
  const baseAngle = flipped ? 180 : 0;
  const rotation = baseAngle + (dragAngle ?? 0);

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
    if (!drag.moved) return;
    const angle = Math.max(-42, Math.min(42, (dx / Math.max(width, 1)) * 90));
    setDragAngle(angle);
  }

  function endDrag(e: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    setDragAngle(null);
    if (!drag.moved) return; // plain click handled by onClick
    if (Math.abs(dx) >= FLIP_THRESHOLD_PX) {
      // Dragging left advances to the back; dragging right returns to front.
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
          {/* FRONT — 3D holographic foil */}
          <div
            className="absolute inset-0 [backface-visibility:hidden]"
            style={{ transformStyle: "preserve-3d" }}
          >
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
              <div className="holo-ticket flex h-full items-center gap-4 border border-white/15 p-6 text-neutral-50">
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

          {/* BACK — centered QR presentation (same box as the front) */}
          <div
            className="holo-ticket absolute inset-0 flex items-center justify-center gap-5 border border-white/15 text-neutral-50 [backface-visibility:hidden] sm:gap-8"
            style={{ transform: "rotateY(180deg)", transformStyle: "preserve-3d" }}
            aria-hidden={!flipped}
          >
            <div className="min-w-0 text-left">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={ICS_LOGO_URL} alt="" className="mb-3 size-9 border border-white/25 object-cover" />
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
