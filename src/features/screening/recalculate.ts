import type { Db } from "@/lib/db";
import { transition, type Status } from "@/lib/status";
import { reasonToHold } from "./hidden";
import { dbJson } from "./json";
import { computeScore, criteriaFor, MAIN_WORK, mainWork } from "./rubric";
import { StoredScreening } from "./score";

type Outcome = "unchanged" | "recalculated" | "shortlisted" | "held for a person" | "needs new ratings";

const sameItem = (text: string) => text.replace(/^nice to have:\s*/i, "").trim();

/**
 * Applies the current scoring rules, job list and threshold to ratings that are already saved, so no
 * Claude call is needed. It can shortlist a candidate, but never moves anyone back and never touches
 * a status that a person chose. A resume with hidden or AI-directed text still waits for a person. If a requirement was never rated, the old score stays.
 */
export async function recalculate(db: Db, applicationId: string): Promise<Outcome> {
  return db.tx(async (t) => {
    const [row] = await t.query<{
      status: Status; decided_by: string; threshold: number; requirements: string[]; responsibilities: string[];
      score: number; old_threshold: number; result: unknown; model: string;
    }>(
      `select a.status, j.shortlist_threshold as threshold, j.requirements, j.responsibilities,
              s.score, s.threshold as old_threshold, s.result, s.model,
              (select actor_type from status_history h where h.application_id = a.id order by h.id desc limit 1) as decided_by
       from applications a
       join jobs j on j.id = a.job_id
       join lateral (select * from screenings where application_id = a.id order by id desc limit 1) s on true
       where a.id = $1 and not s.is_mock for update of a`,
      [applicationId],
    );
    const saved = StoredScreening.safeParse(row?.result).data;
    if (!row || !saved?.requirements || saved.main_work !== mainWork(row.responsibilities)) return "needs new ratings";

    const criteria = criteriaFor(row);
    const byText = new Map(saved.requirements.map((r) => [sameItem(r.requirement), r]));
    const requirements = criteria.flatMap(({ kind, text }) => {
      const requirement = kind === "responsibilities" ? MAIN_WORK : text;
      const rated = byText.get(sameItem(requirement));
      return rated ? [{ ...rated, requirement }] : [];
    });
    if (requirements.length !== criteria.length) return "needs new ratings";

    const score = computeScore(criteria, requirements.map((r) => r.level));
    const changed = score !== row.score || row.threshold !== row.old_threshold;
    if (changed) {
      // The spread and the fingerprint describe the old calculation.
      const result = { ...saved, score, requirements, score_range: undefined, fingerprint: undefined };
      await t.query(
        "insert into screenings (application_id, score, threshold, result, model, is_mock) values ($1, $2, $3, $4, $5, false)",
        [applicationId, score, row.threshold, dbJson(result), row.model],
      );
    }
    if (row.status === "screened" && row.decided_by === "ai" && score >= row.threshold) {
      if (reasonToHold(saved)) return "held for a person";
      await transition(t, {
        applicationId,
        to: "shortlisted",
        actor: { type: "ai", name: "Claude" },
        reason: `Recalculated score ${score} meets the threshold of ${row.threshold}`,
      });
      return "shortlisted";
    }
    return changed ? "recalculated" : "unchanged";
  });
}
