import type { Metadata, Viewport } from "next";
import { JetBrains_Mono } from "next/font/google";
import "./globals.css";

/**
 * shadcn/ui Lyra preset pairing: JetBrains Mono everywhere
 * (boxy, sharp, terminal-like). See components.json.
 */
const lyraMono = JetBrains_Mono({
  variable: "--font-lyra-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
});

const lyraSans = JetBrains_Mono({
  variable: "--font-lyra-sans",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
});

const LOGO_URL = "https://eldrex.neocities.org/logo/inventory/logo-2.jpg";
const SITE_URL = "https://ics-attendance.vercel.app";
const DESCRIPTION =
  "ICS Attendance Monitoring System — OnePass single sign-on event attendance for the Integrated Computer Society at Navotas Polytechnic College. Administrators create events, designated OnePass tool operators scan verified member QR codes, and every check-in is tied to a real event record. RA 10173 privacy-first.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "ICS Attendance · OnePass AdminShell",
    template: "%s · ICS Attendance",
  },
  description: DESCRIPTION,
  applicationName: "ICS Attendance",
  authors: [{ name: "Integrated Computer Society", url: SITE_URL }],
  creator: "Integrated Computer Society — Navotas Polytechnic College",
  publisher: "Integrated Computer Society",
  keywords: [
    "ICS Attendance",
    "OnePass",
    "attendance monitoring",
    "event check-in",
    "QR verification",
    "Navotas Polytechnic College",
    "Integrated Computer Society",
    "AdminShell",
    "tool operator",
  ],
  category: "education",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    type: "website",
    locale: "en_PH",
    url: SITE_URL,
    siteName: "ICS Attendance",
    title: "ICS Attendance · OnePass AdminShell",
    description: DESCRIPTION,
    images: [
      {
        url: LOGO_URL,
        alt: "ICS Attendance — Powered by OnePass",
      },
    ],
  },
  twitter: {
    card: "summary",
    title: "ICS Attendance · OnePass AdminShell",
    description: DESCRIPTION,
    images: [LOGO_URL],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  manifest: "/manifest.webmanifest",
  icons: {
    icon: LOGO_URL,
    shortcut: LOGO_URL,
    apple: LOGO_URL,
  },
  other: {
    "onepass:client_id":
      process.env.NEXT_PUBLIC_ONEPASS_CLIENT_ID ?? "op_live_client_p4hw8vprap",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${lyraSans.variable} ${lyraMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
