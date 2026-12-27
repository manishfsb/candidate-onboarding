import { runSchedulingJobs } from "@/features/scheduling/jobs";
import { isCronRequest } from "@/lib/auth";

export const maxDuration = 300;

/** Supabase Cron calls this every few minutes. */
export async function POST(request: Request) {
  if (!isCronRequest(request)) return Response.json({ error: "Not allowed" }, { status: 401 });
  const result = await runSchedulingJobs();
  // A failing status makes problems visible in the cron history. The next run retries them.
  return Response.json(result, { status: result.failed ? 500 : 200 });
}
