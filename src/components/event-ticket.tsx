"use client";

import { QRCode as QRCodeSVG } from "react-qr-code";
import { IdentificationCard, QrCode } from "@phosphor-icons/react";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type EventTicketProps = {
  /** Top line, e.g. an event title or "ICS Digital ID". */
  title: string;
  /** Holder display name (shortened, as returned for the signed-in user). */
  holderName: string;
  /** Member number / secondary identifier line. */
  memberNumber?: string;
  /** Extra meta line (venue, course, status…). */
  meta?: string;
  /** Real QR payload. Rendered scannable (black on white) over the holographic art. */
  qrValue?: string;
  admitted?: boolean;
  className?: string;
};

/**
 * Holographic event ticket / digital pass.
 * The shine is pure CSS (animated sheen that follows the sweep on hover);
 * the QR code is generated from the REAL payload passed in — for members
 * this is their signed OnePass `qr_payload` claim, scanned by operators
 * through POST /api/v1/verify/organizer. No mock QRs.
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
  return (
    <div
      className={cn(
        "holo-ticket group relative flex overflow-hidden border bg-neutral-950 text-neutral-50",
        className,
      )}
    >
      <div className="holo-sheen" aria-hidden="true" />
      <div className="relative flex-1 p-5 sm:p-6">
        <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.25em] text-red-300">
          <IdentificationCard size={14} />
          <span>ICS · OnePass Digital Pass</span>
        </div>
        <h3 className="mt-4 text-xl font-bold leading-tight sm:text-2xl">{title}</h3>
        <dl className="mt-5 space-y-3 text-sm">
          <div>
            <dt className="text-[10px] uppercase tracking-[0.2em] text-neutral-400">Holder</dt>
            <dd className="mt-0.5 font-semibold">{holderName}</dd>
          </div>
          <div className="flex flex-wrap gap-x-8 gap-y-3">
            {memberNumber && (
              <div>
                <dt className="text-[10px] uppercase tracking-[0.2em] text-neutral-400">
                  Member no.
                </dt>
                <dd className="mt-0.5 font-mono text-xs">{memberNumber}</dd>
              </div>
            )}
            {meta && (
              <div>
                <dt className="text-[10px] uppercase tracking-[0.2em] text-neutral-400">Details</dt>
                <dd className="mt-0.5">{meta}</dd>
              </div>
            )}
            <div>
              <dt className="text-[10px] uppercase tracking-[0.2em] text-neutral-400">Status</dt>
              <dd className="mt-1">
                <Badge
                  className={
                    admitted
                      ? "border-transparent bg-emerald-600 text-white"
                      : "border-amber-400/50 bg-amber-500/20 text-amber-200"
                  }
                >
                  {admitted ? "Verified member" : "Check eligibility"}
                </Badge>
              </dd>
            </div>
          </div>
        </dl>
      </div>

      <div className="relative flex w-36 shrink-0 flex-col items-center justify-center gap-2 border-l border-dashed border-white/25 bg-white/[.04] p-4 sm:w-44">
        {qrValue ? (
          <div className="bg-white p-2">
            <QRCodeSVG value={qrValue} size={112} bgColor="#ffffff" fgColor="#09090b" />
          </div>
        ) : (
          <div className="grid size-28 place-items-center border border-dashed border-white/30 text-neutral-500">
            <QrCode size={36} />
          </div>
        )}
        <p className="text-center text-[10px] uppercase tracking-[0.2em] text-neutral-400">
          {qrValue ? "Scan at the gate" : "QR unavailable"}
        </p>
      </div>
    </div>
  );
}
