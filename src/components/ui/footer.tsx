import Image from "next/image";
import Link from "next/link";

const linkGroups = [
  {
    title: "Platform",
    links: [
      { label: "How it works", href: "/#how-check-in-works" },
      { label: "Sign in with OnePass", href: "/api/auth/onepass/start" },
    ],
  },
  {
    title: "Privacy",
    links: [
      { label: "Privacy policy", href: "/privacy" },
      { label: "Data handling", href: "/data-handling" },
    ],
  },
  {
    title: "Organization",
    links: [
      { label: "Terms of use", href: "/terms" },
      { label: "ICS Attendance", href: "/" },
    ],
  },
];

export function Footer() {
  return (
    <footer className="w-full px-4 py-10 sm:px-6 sm:py-12">
      <div className="mx-auto max-w-5xl overflow-hidden rounded-[2rem] border border-white/10 bg-white/[0.035] shadow-[0_24px_80px_-40px_rgba(0,0,0,0.8)]">
        <div className="grid gap-10 p-6 sm:p-9 lg:grid-cols-[1.2fr_1fr] lg:gap-16 lg:p-12">
          <div className="max-w-md">
            <Link href="/" className="inline-flex items-center gap-3 rounded-xl">
              <Image
                src="https://ebula.neocities.org/onepass/app/ics-attendance-logo.webp"
                alt=""
                width={40}
                height={40}
                unoptimized
                className="size-10 rounded-2xl object-cover"
              />
              <span className="text-sm font-semibold text-neutral-100">
                ICS Attendance
              </span>
            </Link>
            <p className="mt-5 text-sm leading-6 text-neutral-400">
              Event registration and verified attendance for Integrated
              Computer Society events at Navotas Polytechnic College.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-8 sm:grid-cols-3">
            {linkGroups.map((group) => (
              <nav key={group.title} aria-label={`${group.title} links`}>
                <h2 className="text-xs font-semibold uppercase tracking-[0.16em] text-neutral-300">
                  {group.title}
                </h2>
                <ul className="mt-4 space-y-3">
                  {group.links.map((link) => (
                    <li key={link.href}>
                      {link.href.startsWith("/api/") ? (
                        <a
                          href={link.href}
                          className="text-sm text-neutral-400 transition-colors hover:text-white"
                        >
                          {link.label}
                        </a>
                      ) : (
                        <Link
                          href={link.href}
                          className="text-sm text-neutral-400 transition-colors hover:text-white"
                        >
                          {link.label}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </nav>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2 border-t border-white/10 bg-black/10 px-6 py-5 text-xs text-neutral-500 sm:flex-row sm:items-center sm:justify-between sm:px-9">
          <p>
            © 2026 Integrated Computer Society · Navotas Polytechnic College
          </p>
        </div>
      </div>
    </footer>
  );
}
