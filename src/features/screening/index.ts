import type { Db } from "@/lib/db";
import { transition, type Status } from "@/lib/status";
import { reasonToHold } from "./hidden";
import { dbJson } from "./json";
import { runResearch } from "./research";
import { readResume } from "./resume";
import { fingerprint, scoreResume, StoredScreening, type Job } from "./score";

export { beginMissedResearch, beginResearch, researchApplication } from "./research";

const CLAUDE = { type: "ai", name: "Claude" } as const;

/**
 * Scores a resume, saves the result and moves the candidate on. Called through `startScreening`,
 * which records failures. Safe to call again from any point: finished steps are not repeated.
 */
export async function screenApplication(db: Db, applicationId: string): Promise<void> {
  if (!(await hasScreening(db, applicationId))) {
    const [application] = await db.query<Job & { resume_path: string; resume_mime: string; full_name: string }>(
      `select a.resume_path, a.resume_mime, c.full_name,
              j.title, j.experience_level, j.summary, j.responsibilities, j.requirements
       from applications a
       join candidates c on c.id = a.candidate_id
       join jobs j on j.id = a.job_id
       where a.id = $1`,
      [applicationId],
    );
    if (!application) throw new Error("Application not found");
    const resume = await readResume(application.resume_path, application.resume_mime);
    const input = { resume, job: application, candidateName: application.full_name };
    const key = fingerprint(input);
    const scored = (await sameScreening(db, key)) ?? (await scoreResume(input));
    scored.result.fingerprint = key;
    await saveScreening(db, applicationId, scored);
  }
  // Never throws, so the screening is kept.
  await runResearch(db, applicationId, { onlyIfShortlisted: true });
}

const hasScreening = async (db: Db, applicationId: string) =>
  (await db.query("select 1 from screenings where application_id = $1 limit 1", [applicationId])).length > 0;

/** An identical resume for an identical job gets the score it got before, not a new opinion. */
async function sameScreening(db: Db, key: string): Promise<Awaited<ReturnType<typeof scoreResume>> | null> {
  const [row] = await db.query<{ result: unknown; model: string; is_mock: boolean }>(
    "select result, model, is_mock from screenings where result->>'fingerprint' = $1 order by id limit 1",
    [key],
  );
  const parsed = StoredScreening.safeParse(row?.result);
  return parsed.success ? { result: parsed.data, model: row.model, isMock: row.is_mock } : null;
}

async function saveScreening(
  db: Db,
  applicationId: string,
  { result, model, isMock }: Awaited<ReturnType<typeof scoreResume>>,
) {
  await db.tx(async (t) => {
    const [application] = await t.query<{ status: Status; threshold: number }>(
      `select a.status, j.shortlist_threshold as threshold
       from applications a join jobs j on j.id = a.job_id where a.id = $1 for update of a`,
      [applicationId],
    );
    // A slow earlier run may have finished while this one was waiting for Claude.
    if (await hasScreening(t, applicationId)) return;
    // Research is tracked separately, so a server that stops during it leaves a finished screening.
    await t.query("update applications set screening_state = 'done' where id = $1", [applicationId]);

    const { score } = result;
    const { status, threshold } = application;
    await t.query(
      `insert into screenings (application_id, score, threshold, result, model, is_mock)
       values ($1, $2, $3, $4, $5, $6)`,
      [applicationId, score, threshold, dbJson(result), model, isMock],
    );
    // A person has already decided something about this candidate. Keep their decision.
    if (status !== "applied") return;

    const scoreText = `${isMock ? "Mocked score" : "Score"} ${score}`;
    const passed = score >= threshold;
    // A score from a resume with hidden or AI-directed text is not trusted enough to act on.
    const hold = reasonToHold(result);
    await transition(t, {
      applicationId,
      to: "screened",
      actor: CLAUDE,
      reason: `${scoreText}, threshold ${threshold}${hold ? `. Held for a person, because ${hold}` : ""}`,
    });
    if (passed && !hold)
      await transition(t, {
        applicationId,
        to: "shortlisted",
        actor: CLAUDE,
        reason: `${scoreText} meets the threshold of ${threshold}`,
      });
  });
}
