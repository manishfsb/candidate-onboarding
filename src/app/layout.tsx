import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Candidate Onboarding",
  description: "From job listing to first day on Slack",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="border-b border-stone-200">
          <nav className="mx-auto flex max-w-5xl gap-6 px-4 py-3 text-sm">
            <Link href="/" className="font-semibold">Careers</Link>
            <Link href="/admin">Hiring dashboard</Link>
          </nav>
        </header>
        <main className="mx-auto max-w-5xl px-4 py-8">{children}</main>
      </body>
    </html>
  );
}
