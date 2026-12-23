import { MockLabel, Panel } from "@/components/panel";
import { getDb } from "@/lib/db";

/** Phase 4 extends this. */
export async function InterviewPanel({ applicationId }: { applicationId: string }) {
  const db = await getDb();
  const [transcript] = await db.query<{ summary: string; is_mock: boolean }>(
    `select t.summary, t.is_mock from transcripts t
     join interviews i on i.id = t.interview_id
     where i.application_id = $1 order by i.round desc limit 1`,
    [applicationId],
  );
  return (
    <Panel title="Interview notes">
      {transcript ? (
        <p>{transcript.summary} {transcript.is_mock && <MockLabel />}</p>
      ) : (
        <p>No transcript yet.</p>
      )}
    </Panel>
  );
}
