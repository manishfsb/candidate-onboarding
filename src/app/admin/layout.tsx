import type { Metadata } from "next";
import { ViewerTimeZone } from "@/features/dashboard/local-time";
import { listRoles } from "@/features/dashboard/candidates";
import styles from "@/features/dashboard/workspace.module.css";
import { AdminNavigation } from "@/features/dashboard/navigation";
import { ADMIN } from "@/features/signin/people";
import { serviceStatus } from "@/lib/config";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Hiring dashboard", robots: { index: false } };

if (process.env.NODE_ENV !== "test") {
  const mocked = serviceStatus().filter((service) => !service.live);
  if (mocked.length) console.info("[admin] Mock services:", mocked.map((service) => service.name).join(", "));
}

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const roles = await listRoles();
  return (
    <ViewerTimeZone>
      <div className={styles.shell}>
        <AdminNavigation roles={roles} user={ADMIN.name} />
        <div className={styles.content}>{children}</div>
      </div>
    </ViewerTimeZone>
  );
}
