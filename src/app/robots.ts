import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/", "/auth/"],
      },
    ],
    sitemap: "https://ics-attendance.vercel.app/sitemap.xml",
    host: "https://ics-attendance.vercel.app",
  };
}
