import { runInterviewJobs } from "@/features/interview/flow";
import { isCronRequest } from "@/lib/auth";

export const maxDuration = 300;

/** Supabase Cron calls this every minute, so the notetaker joins on time. */
export async function POST(request: Request) {
  if (!isCronRequest(request)) return Response.json({ error: "Not allowed" }, { status: 401 });
  const result = await runInterviewJobs();
  return Response.json(result, { status: result.failed ? 500 : 200 });
}
