import type { NextConfig } from "next";

const ONEPASS_ORIGIN = "https://onepass-gdbe.onrender.com";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
      },
    },
  },
  async headers() {
    return [
      {
        // AdminShell canvas embedding: this app (child) must allow framing
        // by the OnePass AdminShell origin. frame-ancestors only — no other
        // CSP directives are set here, so nothing else is restricted.
        source: "/:path*",
        headers: [
          {
            key: "Content-Security-Policy",
            value: `frame-ancestors 'self' ${ONEPASS_ORIGIN}`,
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
