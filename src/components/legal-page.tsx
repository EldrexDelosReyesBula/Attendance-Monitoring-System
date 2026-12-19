import Image from "next/image";
import Link from "next/link";

import { Footer } from "@/components/ui/footer";

export type LegalSection = {
  title: string;
  paragraphs?: string[];
  bullets?: string[];
};

export function LegalPage({
  title,
  summary,
  sections,
}: {
  title: string;
  summary: string;
  sections: LegalSection[];
}) {
  return (
    <main className="dark flex min-h-screen flex-col bg-neutral-950 text-neutral-50">
      <header className="border-b border-white/10">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <Link href="/" className="inline-flex items-center gap-3 rounded-xl">
            <Image
              src="https://ebula.neocities.org/onepass/app/ics-attendance-logo.webp"
              alt=""
              width={40}
              height={40}
              unoptimized
              className="size-10 rounded-2xl object-cover"
            />
            <span className="text-sm font-semibold">ICS Attendance</span>
          </Link>
          <Link
            href="/"
            className="rounded-full border border-white/15 px-4 py-2 text-sm text-neutral-300 transition-colors hover:border-white/30 hover:text-white"
          >
            Back to home
          </Link>
        </div>
      </header>

      <article className="mx-auto w-full max-w-3xl flex-1 px-4 py-12 sm:px-6 sm:py-16">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-red-300">
          ICS Attendance · Information
        </p>
        <h1 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">
          {title}
        </h1>
        <p className="mt-4 text-base leading-7 text-neutral-300">{summary}</p>
        <p className="mt-3 text-xs text-neutral-500">
          Implementation snapshot: December 19, 2026
        </p>

        <div className="mt-8 rounded-2xl border border-white/10 bg-white/[0.035] p-5 text-sm leading-6 text-neutral-300 sm:p-6">
          This page describes the application as currently implemented. It is
          informational, not legal advice or a substitute for review by the
          appropriate ICS and college privacy or legal representatives.
        </div>

        <div className="mt-10 space-y-9">
          {sections.map((section) => (
            <section key={section.title}>
              <h2 className="text-lg font-semibold tracking-tight">
                {section.title}
              </h2>
              {section.paragraphs?.map((paragraph) => (
                <p
                  key={paragraph}
                  className="mt-3 text-sm leading-7 text-neutral-300"
                >
                  {paragraph}
                </p>
              ))}
              {section.bullets && (
                <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-7 text-neutral-300 marker:text-red-300">
                  {section.bullets.map((bullet) => (
                    <li key={bullet}>{bullet}</li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      </article>

      <Footer />
    </main>
  );
}
