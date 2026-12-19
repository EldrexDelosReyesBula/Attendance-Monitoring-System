import type { Metadata, Viewport } from "next";
import { DM_Sans, JetBrains_Mono, Space_Grotesk } from "next/font/google";
import "./globals.css";

const dmSans = DM_Sans({
  variable: "--font-dm-sans",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const spaceGrotesk = Space_Grotesk({
  variable: "--font-space-grotesk",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const jetBrainsMono = JetBrains_Mono({
  variable: "--font-lyra-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
});

const LOGO_URL = "https://ebula.neocities.org/onepass/app/ics-attendance-logo.webp";
const SITE_URL = "https://ics-attendance.vercel.app";
const DESCRIPTION =
  "ICS Attendance Monitoring System — OnePass single sign-on event attendance for the Integrated Computer Society at Navotas Polytechnic College. Administrators create events, designated OnePass tool operators scan verified member QR codes, and check-ins are tied to event records.";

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
      className={`${dmSans.variable} ${spaceGrotesk.variable} ${jetBrainsMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
