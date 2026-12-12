import type { Metadata } from "next";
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

export const metadata: Metadata = {
  title: "ICS Attendance · OnePass AdminShell",
  description: "Scoped event attendance management for ICS campus events.",
  icons: {
    icon: "https://eldrex.neocities.org/logo/inventory/logo-2.jpg",
  },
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
