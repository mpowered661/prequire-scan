import type { Metadata } from "next";
import { Instrument_Serif, Plus_Jakarta_Sans } from "next/font/google";
import { LegalLinks } from "@/components/LegalLinks";
import "./globals.css";

const instrumentSerif = Instrument_Serif({
  variable: "--font-instrument-serif",
  subsets: ["latin"],
  weight: "400",
});

const plusJakarta = Plus_Jakarta_Sans({
  variable: "--font-plus-jakarta",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

export const metadata: Metadata = {
  title: "Free AEO Score — Prequire",
  description:
    "Scan any URL and get a free AEO readiness score from content, schema and estimated performance, plus static accessibility signals and website legal-risk signals shown separately.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${instrumentSerif.variable} ${plusJakarta.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {/* First focusable element on every page; each page's <main> carries the id. */}
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:bg-slate-100 focus:text-slate-950 focus:px-4 focus:py-2 focus:rounded-lg focus:outline focus:outline-2 focus:outline-orange-400"
        >
          Skip to main content
        </a>
        <div className="flex-1 flex flex-col">{children}</div>
        <footer className="border-t border-slate-800 px-4 py-6">
          <LegalLinks className="justify-center" />
        </footer>
      </body>
    </html>
  );
}
