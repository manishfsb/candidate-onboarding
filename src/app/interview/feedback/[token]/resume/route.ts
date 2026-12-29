import { noResume, resumeFile } from "@/features/dashboard/resume-file";
import { isOpen } from "@/features/interview/store";
import { findInterview } from "@/features/scheduling/store";
import { getDb } from "@/lib/db";

/** The interviewer's secret link is the permission, for this one candidate and only while the interview is theirs. */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const db = await getDb();
  const interview = await findInterview(db, "interviewer_token", (await params).token);
  return interview && isOpen(interview) ? resumeFile(db, interview.application_id) : noResume();
}
