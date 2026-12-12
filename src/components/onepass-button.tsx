import { cn } from "@/lib/utils";

/**
 * Official OnePass Sign-In Button (Identity Button Kit, crimson variant).
 * Styles: `.onepass-btn` in globals.css (44px height, 4px radius — the
 * kit's specified geometry; the white-filtered logo treatment on crimson).
 *
 * The href points at this app's `/api/auth/onepass/start` route rather
 * than a raw /oauth/authorize URL: the start route adds the PKCE
 * challenge, anti-CSRF state, and scope intersection that the raw kit
 * link cannot. Visually and behaviorally this is the default OnePass
 * Button; under the hood it is the secure confidential-client flow.
 */
export function OnePassButton({
  href = "/api/auth/onepass/start",
  label = "Sign in with OnePass",
  className,
}: {
  href?: string;
  label?: string;
  className?: string;
}) {
  return (
    <a href={href} className={cn("onepass-btn onepass-btn--crimson", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="https://ebula.neocities.org/onepass/assets/onepass-logo.png"
        alt="OnePass"
        width={20}
        height={20}
      />
      <span>{label}</span>
    </a>
  );
}
