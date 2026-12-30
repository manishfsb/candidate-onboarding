import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Careers",
  description: "Open roles and applications",
};

/** Every page uses this, for applicants too. Internal links belong in admin/layout.tsx. */
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <main className="mx-auto max-w-5xl px-4 py-8">{children}</main>
      </body>
    </html>
  );
}
