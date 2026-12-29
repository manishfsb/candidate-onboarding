import { runInterviewJobs } from "@/features/interview/flow";
import { remindManagers } from "@/features/offer/remind";
import { isCronRequest } from "@/lib/auth";
import { getDb } from "@/lib/db";

export const maxDuration = 300;

/** Supabase Cron calls this every minute, so the notetaker joins on time. */
export async function POST(request: Request) {
  if (!isCronRequest(request)) return Response.json({ error: "Not allowed" }, { status: 401 });
  const [result, offers] = await Promise.all([runInterviewJobs(), remindManagers(await getDb())]);
  return Response.json({ ...result, offers }, { status: result.failed || offers.failed ? 500 : 200 });
}
