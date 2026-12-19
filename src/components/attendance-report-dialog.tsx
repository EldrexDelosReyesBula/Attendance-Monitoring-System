"use client";

import { useCallback, useEffect, useState } from "react";
import { Printer, SpinnerGap } from "@phosphor-icons/react";

import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api-client";

type AttendanceReport = {
  reportId: string;
  generatedAt: string;
  generatedBy: string;
  generatedByRole: string;
  event: {
    id: string;
    title: string;
    venue: string;
    status: string;
    createdAt: string | null;
    schedule: {
      autoOpenAt?: string;
      onTimeCutoffAt?: string;
      autoCloseAt?: string;
    };
  };
  header: {
    name: string;
    imageUrl: string | null;
    bgType: string;
  } | null;
  isDraftPreview: boolean;
  totalPresent: number;
  rows: Array<{
    memberId: string;
    name: string;
    studentId: string;
    section: string;
    offer: string;
    checkedInAt: string | null;
    method: string;
    status: string;
  }>;
};

function formatExact(value?: string | null): string {
  if (!value) return "Not recorded";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : `${date.toLocaleString()} (${date.toISOString()})`;
}

export function AttendanceReportDialog({
  eventId,
}: {
  eventId: string;
}) {
  const [report, setReport] = useState<AttendanceReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await apiFetch(
        `/api/admin/events/report?eventId=${encodeURIComponent(eventId)}&preview=1`,
        { cache: "no-store" },
      );
      const payload = (await response.json().catch(() => ({}))) as
        | AttendanceReport
        | { message?: string };
      if (!response.ok) {
        throw new Error(
          "message" in payload
            ? payload.message ?? "Attendance report could not be loaded."
            : "Attendance report could not be loaded.",
        );
      }
      setReport(payload as AttendanceReport);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Attendance report could not be loaded.",
      );
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  useEffect(() => {
    queueMicrotask(() => void loadReport());
  }, [loadReport]);

  return (
    <div>
      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Closed events print as official reports. Open or scheduled events are clearly marked as draft previews.
        </p>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={() => void loadReport()} disabled={loading}>
            Refresh
          </Button>
          <Button type="button" onClick={() => window.print()} disabled={!report || loading}>
            <Printer size={16} /> Print A4
          </Button>
        </div>
      </div>

      {loading ? (
        <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground" role="status">
          <SpinnerGap size={17} className="animate-spin" /> Preparing attendance report…
        </p>
      ) : error ? (
        <p role="alert" className="border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          {error}
        </p>
      ) : report ? (
        <article className="a4-report-sheet">
          {report.header?.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={report.header.imageUrl}
              alt={report.header.name}
              className="report-header-image mx-auto mb-4 max-h-28 w-full object-contain"
            />
          ) : (
            <div className="mb-4 border-b-2 border-black pb-3 text-center">
              <p className="text-sm font-bold uppercase tracking-[0.2em]">ICS Attendance Monitoring System</p>
            </div>
          )}

          <header className="mb-4 border-b border-black pb-3 text-center">
            <h1 className="text-xl font-bold uppercase">{report.event.title}</h1>
            <p className="mt-1 text-sm">Attendance Report · {report.event.venue}</p>
            <p className="mt-1 text-xs">Event status: {report.event.status}</p>
          </header>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                {report.isDraftPreview && (
                  <tr>
                    <th colSpan={7} className="py-2">
                      <span className="draft-report-badge border border-amber-500 px-3 py-1 text-center text-xs font-bold uppercase tracking-[0.2em] text-amber-800">
                        Draft Preview — Event Not Closed
                      </span>
                    </th>
                  </tr>
                )}
                <tr className="border-y border-black">
                  <th className="px-1.5 py-2">#</th>
                  <th className="px-1.5 py-2">Student ID</th>
                  <th className="px-1.5 py-2">Name</th>
                  <th className="px-1.5 py-2">Section</th>
                  <th className="px-1.5 py-2">Offer</th>
                  <th className="px-1.5 py-2">Time</th>
                  <th className="px-1.5 py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((row, index) => (
                  <tr key={`${row.memberId}-${index}`} className="border-b border-slate-300">
                    <td className="px-1.5 py-1.5">{index + 1}</td>
                    <td className="px-1.5 py-1.5">{row.studentId}</td>
                    <td className="px-1.5 py-1.5">{row.name}</td>
                    <td className="px-1.5 py-1.5">{row.section}</td>
                    <td className="px-1.5 py-1.5">{row.offer}</td>
                    <td className="px-1.5 py-1.5">{formatExact(row.checkedInAt)}</td>
                    <td className="px-1.5 py-1.5">{row.status}</td>
                  </tr>
                ))}
                {report.rows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-2 py-8 text-center text-muted-foreground">
                      No attendance records for this event.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <section className="a4-other-details mt-5 grid grid-cols-2 gap-3 border-t border-black pt-3 text-xs">
            <p><strong>Venue:</strong> {report.event.venue}</p>
            <p><strong>Present:</strong> {report.totalPresent}</p>
            <p><strong>Scheduled open:</strong> {formatExact(report.event.schedule.autoOpenAt)}</p>
            <p><strong>On-time cutoff:</strong> {formatExact(report.event.schedule.onTimeCutoffAt)}</p>
            <p><strong>Scheduled close:</strong> {formatExact(report.event.schedule.autoCloseAt)}</p>
            <p><strong>Section and offer data:</strong> Shown when available in event records.</p>
            <p><strong>Remarks:</strong> Official attendance record.</p>
            <p><strong>Report ID:</strong> {report.reportId}</p>
          </section>

          <footer className="a4-report-footer mt-5 border-t border-black pt-3 text-[10px]">
            Generated by {report.generatedBy} · {report.generatedByRole} · {formatExact(report.generatedAt)}
          </footer>
        </article>
      ) : null}
    </div>
  );
}
