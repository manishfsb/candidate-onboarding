import { MockLabel, Panel } from "@/components/panel";
import type { ResearchResult, ScreeningResult } from "@/lib/contracts";
import { getDb } from "@/lib/db";

/** Phases 2B and 2C extend this. */
export async function ScreeningPanel({ applicationId }: { applicationId: string }) {
  const db = await getDb();
  const [screening] = await db.query<{ score: number; result: ScreeningResult; is_mock: boolean }>(
    "select score, result, is_mock from screenings where application_id = $1 order by id desc limit 1",
    [applicationId],
  );
  const [research] = await db.query<{ result: ResearchResult; is_mock: boolean }>(
    "select result, is_mock from research_profiles where application_id = $1 order by id desc limit 1",
    [applicationId],
  );
  return (
    <Panel title="AI screening and research">
      {screening ? (
        <p>Score {screening.score}. {screening.result.rationale} {screening.is_mock && <MockLabel />}</p>
      ) : (
        <p>Not screened yet.</p>
      )}
      {research && <p>{research.result.brief} {research.is_mock && <MockLabel />}</p>}
    </Panel>
  );
}
