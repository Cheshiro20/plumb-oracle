import type { Metadata } from "next";
import { Suspense } from "react";
import { Shell } from "@/components/Shell";
import "./globals.css";

export const metadata: Metadata = {
  title: "Plumb: an oracle paid for by the markets it protects",
  description:
    "An optimistic oracle in which markets pay for security in proportion to the money at stake, and no market may hold more than a vote would cost to buy.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full">
        {/* Everything on screen is read from a blockchain by the browser, so the app renders there. */}
        <Suspense fallback={<p className="p-8 text-sm text-ink-2">Loading Plumb…</p>}>
          <Shell>{children}</Shell>
        </Suspense>
      </body>
    </html>
  );
}
