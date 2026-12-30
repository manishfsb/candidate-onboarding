import { after } from "next/server";
import { runSchedulingJobs } from "@/features/scheduling/jobs";
import { beginMissedResearch } from "@/features/screening";
import { isCronRequest } from "@/lib/auth";

export const maxDuration = 300;

/** Supabase Cron calls this every few minutes. */
export async function POST(request: Request) {
  if (!isCronRequest(request)) return Response.json({ error: "Not allowed" }, { status: 401 });
  // Runs beside the scheduling and goes on after the answer, because one person can take minutes.
  after(beginMissedResearch().then((runs) => Promise.all(runs.map((run) => run()))));
  const result = await runSchedulingJobs();
  // A failing status makes problems visible in the cron history. The next run retries them.
  return Response.json(result, { status: result.failed ? 500 : 200 });
}
