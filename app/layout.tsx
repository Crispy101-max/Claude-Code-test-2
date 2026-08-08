import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "JanusLabs — Product Discovery",
  description: "Turn one product URL into a verified ground-truth record.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <header className="sticky top-0 z-20 border-b border-line bg-canvas/85 backdrop-blur-md">
          <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-5">
            <Link href="/" className="group flex items-center gap-2.5">
              <span
                aria-hidden
                className="flex h-6 w-6 items-center justify-center rounded-md bg-accent text-[11px] font-semibold tracking-tight text-surface"
              >
                J
              </span>
              <span className="text-[15px] font-semibold tracking-tight text-ink">JanusLabs</span>
              <span className="hidden text-[13px] text-ink-muted sm:inline">Product Discovery</span>
            </Link>
            <nav className="flex items-center gap-1 text-[13px]">
              <Link
                href="/"
                className="rounded-md px-3 py-1.5 text-ink-soft transition-colors hover:bg-sunken hover:text-ink"
              >
                Discover
              </Link>
              <Link
                href="/records"
                className="rounded-md px-3 py-1.5 text-ink-soft transition-colors hover:bg-sunken hover:text-ink"
              >
                Records
              </Link>
            </nav>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-5 pb-24 pt-10">{children}</main>
      </body>
    </html>
  );
}
