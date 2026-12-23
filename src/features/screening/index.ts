import type { Db } from "@/lib/db";

/** Phase 2B replaces this. Must save a screening and call `transition`. */
export async function screenApplication(db: Db, applicationId: string): Promise<void> {
  void db;
  throw new Error(`Screening is not built yet (application ${applicationId})`);
}
