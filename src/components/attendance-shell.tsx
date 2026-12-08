"use client";

import {
  CaretDown,
  CheckCircle,
  ClipboardText,
  Gear,
  House,
  List,
  MagnifyingGlass,
  MapPin,
  Plus,
  QrCode,
  ShieldCheck,
  UsersThree,
  X,
} from "@phosphor-icons/react";
import { FormEvent, useMemo, useState } from "react";

type View = "overview" | "events" | "operators" | "check-in" | "settings";
type EventStatus = "OPEN" | "SCHEDULED" | "PAUSED" | "CLOSED";

type AttendanceEvent = {
  id: string;
  title: string;
  venue: string;
  time: string;
  status: EventStatus;
  present: number;
  target: number;
  modes: string[];
};

const initialEvents: AttendanceEvent[] = [
  {
    id: "evt-ics-001",
    title: "ICS General Assembly",
    venue: "NPC Multipurpose Hall",
    time: "Today · 4:00 PM–6:00 PM",
    status: "OPEN",
    present: 84,
    target: 120,
    modes: ["QR scan", "URL check-in"],
  },
  {
    id: "evt-ics-002",
    title: "First Semester Regular Meeting",
    venue: "Computer Laboratory 2",
    time: "Tomorrow · 3:00 PM–5:00 PM",
    status: "SCHEDULED",
    present: 0,
    target: 60,
    modes: ["QR scan"],
  },
  {
    id: "evt-ics-003",
    title: "Web Development Workshop",
    venue: "Innovation Room",
    time: "Dec 14 · 9:00 AM–12:00 PM",
    status: "CLOSED",
    present: 48,
    target: 50,
    modes: ["QR scan", "Manual entry"],
  },
];

const navItems: { id: View; label: string; icon: typeof House }[] = [
  { id: "overview", label: "Overview", icon: House },
  { id: "events", label: "Events", icon: ClipboardText },
  { id: "operators", label: "Operators", icon: UsersThree },
  { id: "check-in", label: "Check-in", icon: QrCode },
  { id: "settings", label: "Settings", icon: Gear },
];

export function AttendanceShell() {
  const [view, setView] = useState<View>("overview");
  const [events, setEvents] = useState(initialEvents);
  const [search, setSearch] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [showOperator, setShowOperator] = useState(false);
  const [notice, setNotice] = useState("Demo workspace connected. Live OnePass access is not configured yet.");

  const filteredEvents = useMemo(
    () => events.filter((event) => event.title.toLowerCase().includes(search.toLowerCase())),
    [events, search],
  );

  function selectView(nextView: View) {
    setView(nextView);
    setNotice("");
  }

  function updateEventStatus(id: string, status: EventStatus) {
    setEvents((current) => current.map((event) => (event.id === id ? { ...event, status } : event)));
    setNotice(`Event status updated to ${status.toLowerCase()}.`);
  }

  function createEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const title = String(form.get("title") || "Untitled event").trim();
    const venue = String(form.get("venue") || "Venue to be confirmed").trim();
    setEvents((current) => [
      {
        id: `evt-ics-${String(current.length + 1).padStart(3, "0")}`,
        title,
        venue,
        time: "Schedule pending",
        status: "SCHEDULED",
        present: 0,
        target: 0,
        modes: ["QR scan"],
      },
      ...current,
    ]);
    setShowCreate(false);
    setNotice(`${title} was added as a scheduled event.`);
  }

  return (
    <div className="min-h-screen bg-[#f5f6f8] text-slate-950">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1500px] items-center justify-between px-4 sm:px-8">
          <div className="flex items-center gap-3">
            <div className="grid size-9 place-items-center rounded-xl bg-[#971b2f] text-white" aria-label="OnePass">
              <ShieldCheck size={21} weight="bold" />
            </div>
            <div>
              <p className="text-sm font-bold tracking-tight">OnePass</p>
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">AdminShell</p>
            </div>
            <span className="hidden h-6 w-px bg-slate-200 sm:block" />
            <span className="hidden text-sm font-medium text-slate-600 sm:block">ICS Attendance</span>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden items-center gap-2 rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-700 sm:flex">
              <span className="size-2 rounded-full bg-amber-500" /> Development mode
            </span>
            <a href="/api/auth/onepass/start?prompt=select_account" className="hidden rounded-lg bg-[#971b2f] px-3 py-2 text-xs font-semibold text-white hover:bg-[#7d1728] sm:inline-flex">Sign in with OnePass</a>
            <button className="flex items-center gap-2 rounded-full border border-slate-200 bg-white px-2 py-1.5 text-sm font-semibold hover:bg-slate-50" type="button">
              <span className="grid size-7 place-items-center rounded-full bg-[#f1d9dc] text-xs font-bold text-[#971b2f]">AD</span>
              <span className="hidden sm:inline">ICS Admin</span>
              <CaretDown size={14} />
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto flex max-w-[1500px]">
        <aside className="hidden w-64 shrink-0 border-r border-slate-200 bg-white px-4 py-6 lg:block">
          <div className="mb-7 rounded-2xl bg-slate-50 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Workspace</p>
            <p className="mt-2 font-semibold">ICS Attendance</p>
            <p className="mt-1 text-xs leading-5 text-slate-500">Scoped attendance operations for campus events.</p>
          </div>
          <nav aria-label="Attendance navigation" className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = view === item.id;
              return (
                <button key={item.id} type="button" onClick={() => selectView(item.id)} className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition ${active ? "bg-[#f8e9eb] text-[#8f1e30]" : "text-slate-600 hover:bg-slate-50 hover:text-slate-950"}`} aria-current={active ? "page" : undefined}>
                  <Icon size={19} weight={active ? "fill" : "regular"} />
                  {item.label}
                </button>
              );
            })}
          </nav>
          <div className="mt-8 border-t border-slate-100 pt-6">
            <p className="px-3 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">Access</p>
            <div className="mt-3 rounded-xl border border-slate-200 p-3 text-xs text-slate-600">
              <div className="flex items-center gap-2 font-semibold text-slate-900"><ShieldCheck size={16} className="text-emerald-600" /> Admin role</div>
              <p className="mt-2 leading-5">Full event governance. Operator accounts remain limited to assigned event tools.</p>
            </div>
          </div>
        </aside>

        <main className="min-w-0 flex-1 px-4 py-6 sm:px-8 sm:py-9">
          <div className="mx-auto max-w-6xl">
            <div className="mb-6 flex gap-2 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1 lg:hidden">
              {navItems.map((item) => <button key={item.id} type="button" onClick={() => selectView(item.id)} className={`whitespace-nowrap rounded-lg px-3 py-2 text-xs font-semibold ${view === item.id ? "bg-[#971b2f] text-white" : "text-slate-600"}`}>{item.label}</button>)}
            </div>
            {notice && <div className="mb-6 flex items-start gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900" role="status"><CheckCircle size={20} className="mt-0.5 shrink-0 text-blue-700" /><span>{notice}</span><button type="button" aria-label="Dismiss notice" onClick={() => setNotice("")} className="ml-auto"><X size={17} /></button></div>}
            {view === "overview" && <Overview events={events} onCreate={() => setShowCreate(true)} onViewEvents={() => selectView("events")} />}
            {view === "events" && <EventsView events={filteredEvents} search={search} onSearch={setSearch} onCreate={() => setShowCreate(true)} onStatusChange={updateEventStatus} />}
            {view === "operators" && <OperatorsView onAssign={() => setShowOperator(true)} />}
            {view === "check-in" && <CheckInView />}
            {view === "settings" && <SettingsView />}
          </div>
        </main>
      </div>

      {showCreate && <Modal title="Create event" onClose={() => setShowCreate(false)}><form onSubmit={createEvent} className="space-y-4"><Field label="Event title" name="title" placeholder="e.g. Monthly regular meeting" required /><Field label="Venue" name="venue" placeholder="e.g. NPC Multipurpose Hall" required /><div className="flex justify-end gap-3 pt-3"><button type="button" onClick={() => setShowCreate(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold">Cancel</button><button type="submit" className="rounded-lg bg-[#971b2f] px-4 py-2 text-sm font-semibold text-white">Create event</button></div></form></Modal>}
      {showOperator && <Modal title="Assign a scoped operator" onClose={() => setShowOperator(false)}><form onSubmit={(event) => { event.preventDefault(); setShowOperator(false); setNotice("Operator assignment queued for OnePass verification."); }} className="space-y-4"><Field label="OnePass account email" name="email" type="email" placeholder="member@school.edu.ph" required /><label className="block text-sm font-medium text-slate-700">Event scope<select className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" defaultValue="evt-ics-001"><option value="evt-ics-001">ICS General Assembly</option><option value="evt-ics-002">First Semester Regular Meeting</option></select></label><div className="rounded-lg bg-amber-50 p-3 text-xs leading-5 text-amber-900">The member receives only the assigned scanner and live-feed permissions. They do not receive AdminShell access.</div><div className="flex justify-end gap-3 pt-3"><button type="button" onClick={() => setShowOperator(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold">Cancel</button><button type="submit" className="rounded-lg bg-[#971b2f] px-4 py-2 text-sm font-semibold text-white">Assign operator</button></div></form></Modal>}
    </div>
  );
}

function PageHeader({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: React.ReactNode }) {
  return <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end"><div><p className="text-xs font-bold uppercase tracking-[0.18em] text-[#971b2f]">{eyebrow}</p><h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">{title}</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">{description}</p></div>{action}</div>;
}

function Overview({ events, onCreate, onViewEvents }: { events: AttendanceEvent[]; onCreate: () => void; onViewEvents: () => void }) {
  const active = events.find((event) => event.status === "OPEN");
  return <><PageHeader eyebrow="AdminShell · Overview" title="Attendance command center" description="Manage event check-in without giving operators access to system administration." action={<button type="button" onClick={onCreate} className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#971b2f] px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-[#7d1728]"><Plus size={18} /> Create event</button>} /><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><Metric label="Active events" value={String(events.filter((event) => event.status === "OPEN").length)} detail="Accepting check-ins" /><Metric label="Present today" value="84" detail="Across 1 open event" /><Metric label="Operators" value="6" detail="2 currently online" /><Metric label="Completion" value="70%" detail="Current open event" /></div><div className="mt-8 grid gap-6 xl:grid-cols-[1.35fr_1fr]"><section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6"><div className="flex items-center justify-between"><div><h2 className="font-bold">Live event</h2><p className="mt-1 text-sm text-slate-500">The event currently accepting attendance.</p></div><span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">● Live</span></div>{active ? <div className="mt-6 rounded-xl border border-slate-200 p-4"><div className="flex flex-col justify-between gap-4 sm:flex-row"><div><h3 className="text-lg font-bold">{active.title}</h3><p className="mt-1 flex items-center gap-1.5 text-sm text-slate-500"><MapPin size={16} /> {active.venue}</p><p className="mt-1 text-sm text-slate-500">{active.time}</p></div><div className="text-left sm:text-right"><p className="text-3xl font-bold text-[#971b2f]">{active.present}</p><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">of {active.target} present</p></div></div><div className="mt-5 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-[#971b2f]" style={{ width: `${(active.present / active.target) * 100}%` }} /></div><div className="mt-4 flex flex-wrap gap-2">{active.modes.map((mode) => <span key={mode} className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">{mode}</span>)}</div></div> : <EmptyState label="No open event" />}</section><section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6"><div className="flex items-center justify-between"><div><h2 className="font-bold">Upcoming and recent</h2><p className="mt-1 text-sm text-slate-500">Event lifecycle at a glance.</p></div><button type="button" onClick={onViewEvents} className="text-sm font-semibold text-[#971b2f]">View all</button></div><div className="mt-5 space-y-4">{events.slice(1).map((event) => <div key={event.id} className="flex items-start gap-3"><div className={`mt-1 size-2 rounded-full ${event.status === "CLOSED" ? "bg-slate-300" : "bg-amber-400"}`} /><div className="min-w-0"><p className="truncate text-sm font-semibold">{event.title}</p><p className="mt-1 text-xs text-slate-500">{event.time}</p></div><span className="ml-auto text-[10px] font-bold uppercase tracking-wide text-slate-400">{event.status}</span></div>)}</div></section></div></>;
}

function EventsView({ events, search, onSearch, onCreate, onStatusChange }: { events: AttendanceEvent[]; search: string; onSearch: (value: string) => void; onCreate: () => void; onStatusChange: (id: string, status: EventStatus) => void }) {
  return <><PageHeader eyebrow="AdminShell · Events" title="Events" description="Create events, define allowed check-in methods, and control their lifecycle." action={<button type="button" onClick={onCreate} className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#971b2f] px-4 py-2.5 text-sm font-semibold text-white"><Plus size={18} /> Create event</button>} /><div className="mb-5 flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2"><MagnifyingGlass size={19} className="text-slate-400" /><input value={search} onChange={(event) => onSearch(event.target.value)} className="min-w-0 flex-1 bg-transparent text-sm outline-none" placeholder="Search events" aria-label="Search events" /></div><div className="space-y-4">{events.map((event) => <article key={event.id} className="rounded-2xl border border-slate-200 bg-white p-5"><div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-center"><div className="min-w-0"><div className="flex flex-wrap items-center gap-3"><h2 className="text-lg font-bold">{event.title}</h2><Status status={event.status} /></div><p className="mt-2 flex items-center gap-1.5 text-sm text-slate-500"><MapPin size={16} /> {event.venue} <span className="mx-1">·</span> {event.time}</p><div className="mt-4 flex flex-wrap gap-2">{event.modes.map((mode) => <span key={mode} className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">{mode}</span>)}</div></div><div className="flex flex-wrap items-center gap-2"><select value={event.status} onChange={(e) => onStatusChange(event.id, e.target.value as EventStatus)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold" aria-label={`Change status for ${event.title}`}><option>OPEN</option><option>SCHEDULED</option><option>PAUSED</option><option>CLOSED</option></select><button type="button" className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold hover:bg-slate-50">View details</button></div></div></article>)}{events.length === 0 && <EmptyState label="No matching events" />}</div></>;
}

function OperatorsView({ onAssign }: { onAssign: () => void }) {
  return <><PageHeader eyebrow="AdminShell · Operators" title="Designated operators" description="Assign verified OnePass members to a specific event tool without granting AdminShell access." action={<button type="button" onClick={onAssign} className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#971b2f] px-4 py-2.5 text-sm font-semibold text-white"><Plus size={18} /> Assign operator</button>} /><div className="mb-6 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm leading-6 text-blue-950"><strong>Least privilege by default.</strong> Assignments are checked server-side against OnePass and expire with their event scope. Every assignment, change, and revocation is audit logged.</div><div className="overflow-hidden rounded-2xl border border-slate-200 bg-white"><div className="overflow-x-auto"><table className="w-full min-w-[700px] text-left text-sm"><thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-4">Member</th><th className="px-5 py-4">Event scope</th><th className="px-5 py-4">Access</th><th className="px-5 py-4">Status</th></tr></thead><tbody className="divide-y divide-slate-100"><tr><td className="px-5 py-4"><p className="font-semibold">Awaiting OnePass directory</p><p className="mt-1 text-xs text-slate-500">Connect OnePass OAuth to resolve members</p></td><td className="px-5 py-4 text-slate-600">—</td><td className="px-5 py-4 text-slate-600">Scanner + live feed</td><td className="px-5 py-4"><span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700">Setup pending</span></td></tr></tbody></table></div></div></>;
}

function CheckInView() {
  return <><PageHeader eyebrow="AdminShell · Check-in" title="Check-in station" description="Use a scoped operator session to scan a OnePass QR code or monitor an event feed." /><div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]"><section className="rounded-2xl border border-slate-200 bg-white p-6 text-center"><div className="mx-auto grid size-20 place-items-center rounded-2xl bg-[#f8e9eb] text-[#971b2f]"><QrCode size={42} /></div><h2 className="mt-5 text-xl font-bold">Scanner ready</h2><p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-slate-500">Connect OnePass OAuth and select an assigned event before scanning. Camera access is requested only when the operator starts a scan.</p><button type="button" className="mt-6 rounded-lg bg-[#971b2f] px-5 py-2.5 text-sm font-semibold text-white">Select event to scan</button></section><section className="rounded-2xl border border-slate-200 bg-white p-6"><h2 className="font-bold">Verification rules</h2><ul className="mt-4 space-y-4 text-sm text-slate-600"><li className="flex gap-3"><CheckCircle size={19} className="shrink-0 text-emerald-600" /><span>OnePass QR signatures are validated server-side.</span></li><li className="flex gap-3"><CheckCircle size={19} className="shrink-0 text-emerald-600" /><span>Duplicate scans are blocked atomically per event and member.</span></li><li className="flex gap-3"><CheckCircle size={19} className="shrink-0 text-emerald-600" /><span>Location checks send only the result and accuracy, never raw coordinates.</span></li></ul></section></div></>;
}

function SettingsView() {
  return <><PageHeader eyebrow="AdminShell · Settings" title="Workspace settings" description="Configure integration status and safe defaults for this attendance tool." /><div className="space-y-4"><SettingRow icon={<ShieldCheck size={20} />} title="OnePass OAuth" description="Server-side authorization and AdminShell handshake." status="Not configured" /><SettingRow icon={<MapPin size={20} />} title="Local geofencing" description="Evaluate venue distance on the device and transmit only a boolean result." status="Available after event setup" /><SettingRow icon={<List size={20} />} title="Exports and notifications" description="Post-event reports and notification delivery through approved service adapters." status="Not configured" /></div><div className="mt-8 rounded-2xl border border-slate-200 bg-white p-6"><h2 className="font-bold">Integration checklist</h2><div className="mt-4 grid gap-3 sm:grid-cols-2"><Checklist label="Firebase Admin credentials" /><Checklist label="OnePass OAuth client" /><Checklist label="AdminShell origin allowlist" /><Checklist label="Notification SDK credentials" /></div></div></>;
}

function Metric({ label, value, detail }: { label: string; value: string; detail: string }) { return <div className="rounded-2xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">{label}</p><p className="mt-3 text-3xl font-bold tracking-tight">{value}</p><p className="mt-1 text-xs text-slate-500">{detail}</p></div>; }
function Status({ status }: { status: EventStatus }) { const styles: Record<EventStatus, string> = { OPEN: "bg-emerald-50 text-emerald-700", SCHEDULED: "bg-blue-50 text-blue-700", PAUSED: "bg-amber-50 text-amber-700", CLOSED: "bg-slate-100 text-slate-600" }; return <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide ${styles[status]}`}>{status}</span>; }
function EmptyState({ label }: { label: string }) { return <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">{label}</div>; }
function Field({ label, name, placeholder, type = "text", required = false }: { label: string; name: string; placeholder: string; type?: string; required?: boolean }) { return <label className="block text-sm font-medium text-slate-700">{label}<input required={required} type={type} name={name} placeholder={placeholder} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-[#971b2f] focus:ring-2 focus:ring-[#971b2f]/10" /></label>; }
function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) { return <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section role="dialog" aria-modal="true" aria-labelledby="modal-title" className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"><div className="flex items-center justify-between"><h2 id="modal-title" className="text-lg font-bold">{title}</h2><button type="button" onClick={onClose} aria-label="Close dialog" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><X size={19} /></button></div><div className="mt-5">{children}</div></section></div>; }
function SettingRow({ icon, title, description, status }: { icon: React.ReactNode; title: string; description: string; status: string }) { return <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center"><div className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#f8e9eb] text-[#971b2f]">{icon}</div><div className="flex-1"><h2 className="font-bold">{title}</h2><p className="mt-1 text-sm text-slate-500">{description}</p></div><span className="text-xs font-semibold text-slate-500">{status}</span></div>; }
function Checklist({ label }: { label: string }) { return <div className="flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2.5 text-sm text-slate-600"><span className="size-2 rounded-full bg-amber-400" />{label}</div>; }
