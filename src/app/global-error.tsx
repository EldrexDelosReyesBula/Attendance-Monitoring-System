"use client";

import Link from "next/link";

/**
 * Last-resort error page (root layout itself failed). Inline styles only:
 * global CSS and fonts cannot be assumed in this state.
 */
export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#0a0a0a",
          color: "#fafafa",
          fontFamily: "ui-monospace, Menlo, Consolas, monospace",
          padding: "1rem",
        }}
      >
        <div style={{ maxWidth: "26rem", textAlign: "center" }}>
          <p
            style={{
              margin: 0,
              fontSize: "0.75rem",
              fontWeight: 700,
              letterSpacing: "0.25em",
              color: "#f87171",
            }}
          >
            ICS ATTENDANCE
          </p>
          <h1 style={{ margin: "0.75rem 0 0", fontSize: "1.75rem" }}>
            Something went wrong
          </h1>
          <p
            style={{
              margin: "0.75rem 0 0",
              fontSize: "0.875rem",
              lineHeight: 1.6,
              color: "#a3a3a3",
            }}
          >
            The app hit an unexpected error. Reloading usually fixes it.
          </p>
          <div
            style={{
              marginTop: "1.75rem",
              display: "flex",
              gap: "0.75rem",
              justifyContent: "center",
              flexWrap: "wrap",
            }}
          >
            <button
              type="button"
              onClick={reset}
              style={{
                height: "2.75rem",
                padding: "0 1.25rem",
                background: "#b3213a",
                color: "#fff",
                border: "none",
                fontFamily: "inherit",
                fontSize: "0.875rem",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Try again
            </button>
            <Link
              href="/"
              style={{
                height: "2.75rem",
                display: "inline-flex",
                alignItems: "center",
                padding: "0 1.25rem",
                border: "1px solid rgba(255,255,255,0.25)",
                color: "#fafafa",
                fontSize: "0.875rem",
                fontWeight: 600,
                textDecoration: "none",
              }}
            >
              Back to home
            </Link>
          </div>
        </div>
      </body>
    </html>
  );
}
