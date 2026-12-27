import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Careers",
  description: "Open roles and applications",
};

/** Applicants see this on every page. Internal links belong in admin/layout.tsx. */
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="border-b border-stone-200">
          <nav className="mx-auto flex max-w-5xl gap-6 px-4 py-3 text-sm">
            <Link href="/careers" className="font-semibold">Careers</Link>
          </nav>
        </header>
        <main className="mx-auto max-w-5xl px-4 py-8">{children}</main>
      </body>
    </html>
  );
}
