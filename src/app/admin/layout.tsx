import Link from "next/link";
import { serviceStatus } from "@/lib/config";

export const dynamic = "force-dynamic";

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const mocked = serviceStatus().filter((service) => !service.live);
  return (
    <>
      <div className="mb-6 flex gap-6 text-sm">
        <Link href="/admin">Candidates</Link>
        <Link href="/admin/outbox">Outbox</Link>
      </div>
      {mocked.length > 0 && (
        <p className="mb-6 rounded bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Running as mocks: {mocked.map((s) => `${s.name} (${s.mock})`).join(", ")}.
        </p>
      )}
      {children}
    </>
  );
}
