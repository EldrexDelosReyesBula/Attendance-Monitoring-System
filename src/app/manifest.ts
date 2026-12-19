import type { MetadataRoute } from "next";

const LOGO_URL = "https://ebula.neocities.org/onepass/app/ics-attendance-logo.webp";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "ICS Attendance Monitoring System",
    short_name: "ICS Attendance",
    description:
      "OnePass single sign-on event attendance for the Integrated Computer Society at Navotas Polytechnic College.",
    start_url: "/",
    display: "standalone",
    background_color: "#0a0a0b",
    theme_color: "#971b2f",
    icons: [
      {
        src: LOGO_URL,
        sizes: "any",
        type: "image/webp",
        purpose: "any",
      },
    ],
  };
}
