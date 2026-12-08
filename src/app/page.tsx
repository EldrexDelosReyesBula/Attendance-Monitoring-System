import { cookies } from "next/headers";
import { ArrowRight, CheckCircle, QrCode, ShieldCheck, UsersThree } from "@phosphor-icons/react/dist/ssr";
import { Suspense, type ReactNode } from "react";

import { AttendanceShell } from "@/components/attendance-shell";
import { verifyOnePassToken } from "@/lib/server/onepass-auth";

async function hasAdminSession() {
  const token = (await cookies()).get("onepass_access_token")?.value;
  if (!token) return false;

  try {
    const claims = await verifyOnePassToken(token);
    return [claims.role, ...(claims.roles ?? []), ...(claims.scoped_roles ?? [])].includes("admin");
  } catch {
    return false;
  }
}

function LandingPage() {
  return (
    <main className="min-h-screen overflow-hidden bg-[#0b0d12] text-white">
      <header className="border-b border-white/10 bg-[#0b0d12]/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-5 lg:px-10">
          <div className="flex items-center gap-3">
            <div className="grid size-10 place-items-center rounded-xl bg-[#971b2f]"><ShieldCheck size={22} weight="bold" /></div>
            <div><p className="font-semibold">ICS Attendance</p><p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-400">Powered by OnePass</p></div>
          </div>
          <a href="/api/auth/onepass/start?prompt=select_account" className="inline-flex items-center gap-2 rounded-lg bg-[#b3213a] px-4 py-2.5 text-sm font-semibold transition hover:bg-[#d02a47]">Sign in with OnePass <ArrowRight size={16} weight="bold" /></a>
        </div>
      </header>

      <section className="relative isolate">
        <div className="absolute inset-0 -z-10 bg-[radial-gradient(circle_at_75%_20%,rgba(151,27,47,.35),transparent_36%),radial-gradient(circle_at_15%_80%,rgba(45,79,132,.22),transparent_34%)]" />
        <div className="mx-auto grid max-w-7xl gap-16 px-6 py-24 lg:grid-cols-[1.05fr_.95fr] lg:px-10 lg:py-32">
          <div className="self-center">
            <p className="mb-5 text-xs font-bold uppercase tracking-[0.28em] text-[#ef6b82]">Campus operations platform</p>
            <h1 className="max-w-3xl text-5xl font-bold leading-[1.05] tracking-tight sm:text-6xl">Attendance operations, built for trusted campus events.</h1>
            <p className="mt-7 max-w-2xl text-lg leading-8 text-slate-300">Create events, assign verified operators, scan OnePass IDs, and keep every check-in tied to a real event record.</p>
            <div className="mt-9 flex flex-wrap gap-3"><a href="/api/auth/onepass/start?prompt=select_account" className="inline-flex items-center gap-2 rounded-lg bg-white px-5 py-3 text-sm font-semibold text-[#8c1d27] transition hover:bg-rose-50">Open command center <ArrowRight size={17} weight="bold" /></a><a href="https://onepass-gdbe.onrender.com/docs" className="rounded-lg border border-white/20 px-5 py-3 text-sm font-semibold text-white transition hover:border-white/50">Read OnePass docs</a></div>
            <div className="mt-9 flex flex-wrap gap-5 text-sm text-slate-300"><span className="inline-flex items-center gap-2"><CheckCircle className="text-emerald-400" weight="fill" /> Server-authorized access</span><span className="inline-flex items-center gap-2"><CheckCircle className="text-emerald-400" weight="fill" /> Duplicate check-in protection</span></div>
          </div>
          <div className="rounded-3xl border border-white/10 bg-white/[.06] p-5 shadow-2xl shadow-black/30"><div className="rounded-2xl border border-white/10 bg-[#f5f6f8] p-5 text-slate-900"><div className="flex items-center justify-between border-b border-slate-200 pb-4"><div><p className="text-xs font-bold uppercase tracking-widest text-[#971b2f]">AdminShell</p><h2 className="mt-1 text-xl font-bold">Attendance command center</h2></div><div className="rounded-lg bg-[#971b2f] p-2 text-white"><QrCode size={25} weight="bold" /></div></div><div className="mt-5 grid grid-cols-2 gap-3"><div className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-500">Active events</p><p className="mt-2 text-3xl font-bold">04</p></div><div className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-500">Present today</p><p className="mt-2 text-3xl font-bold">128</p></div></div><div className="mt-3 rounded-xl border border-slate-200 bg-white p-4"><div className="flex items-center justify-between"><p className="font-semibold">Freshers orientation</p><span className="rounded-full bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-700">OPEN</span></div><p className="mt-2 text-sm text-slate-500">Main hall · QR check-in enabled</p><div className="mt-4 h-2 rounded-full bg-slate-100"><div className="h-2 w-2/3 rounded-full bg-[#971b2f]" /></div></div></div></div>
        </div>
      </section>

      <section className="border-t border-white/10 bg-white/[.03]"><div className="mx-auto grid max-w-7xl gap-5 px-6 py-16 md:grid-cols-3 lg:px-10"><Feature icon={<QrCode size={24} />} title="Fast QR check-in" text="Use a phone camera to verify OnePass credentials at the gate without exposing student profile data." /><Feature icon={<UsersThree size={24} />} title="Scoped operators" text="Give event helpers only the permissions and event access they need." /><Feature icon={<ShieldCheck size={24} />} title="OnePass governance" text="Administrator access, OAuth consent, and verification decisions stay enforced by OnePass." /></div></section>
      <footer className="border-t border-white/10 px-6 py-8 text-center text-sm text-slate-400">ICS Attendance · A campus operations application integrated with OnePass.</footer>
    </main>
  );
}

function Feature({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return <article className="rounded-2xl border border-white/10 bg-white/[.04] p-6"><div className="grid size-11 place-items-center rounded-xl bg-[#971b2f]/20 text-[#ef6b82]">{icon}</div><h2 className="mt-5 text-lg font-semibold">{title}</h2><p className="mt-2 text-sm leading-6 text-slate-400">{text}</p></article>;
}

async function SessionAwareHome() {
  return await hasAdminSession() ? <AttendanceShell /> : <LandingPage />;
}

export default function Home() {
  return <Suspense fallback={<LandingPage />}><SessionAwareHome /></Suspense>;
}
