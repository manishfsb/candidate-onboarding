import { getDb } from "./db";
import { beginScheduling } from "@/features/scheduling";
import { screenApplication } from "@/features/screening";

/**
 * Phase 1 calls this after saving an application, inside `after()` from next/server.
 * It never throws: a failure is saved on the application, and calling it again retries.
 */
export async function startScreening(applicationId: string): Promise<"done" | "failed" | "skipped"> {
  const db = await getDb();
  // Claims the work, so two calls at once cannot both screen the same resume.
  const [claimed] = await db.query(
    `update applications set screening_state = 'running', screening_started_at = now(), screening_error = null
     where id = $1 and (screening_state in ('pending', 'failed')
       or (screening_state = 'running' and screening_started_at < now() - interval '10 minutes'))
     returning id`,
    [applicationId],
  );
  if (!claimed) return "skipped";
  try {
    await screenApplication(db, applicationId);
    await db.query("update applications set screening_state = 'done' where id = $1", [applicationId]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Screening failed for ${applicationId}: ${message}`);
    await db.query("update applications set screening_state = 'failed', screening_error = $2 where id = $1", [
      applicationId,
      message,
    ]);
    return "failed";
  }
  // Only acts on someone who is now shortlisted. It never throws.
  await beginScheduling(applicationId);
  return "done";
}
