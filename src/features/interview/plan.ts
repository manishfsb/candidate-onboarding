import { z } from "zod";
import type { Db } from "@/lib/db";
import { dbJson } from "@/features/screening/json";
import { limits } from "./config";
import { FeedbackError, hasStarted, lockByToken } from "./feedback";
import { TOPICS, sameTitle, type Guide, type Question } from "./guide";
import { personalTopics } from "./quotes";

/** The interviewer changes what they want to ask. Possible until the interview starts, so nobody is measured on something decided afterwards. */

const text = (most: number) => z.string().transform((value) => value.replaceAll("\0", "").trim().slice(0, most));
const Plan = z.array(z.object({
  title: text(80), question: text(500), about: text(600), listen_for: text(500), topic: z.enum(TOPICS),
})).max(limits.maxTopics);

/** Asks the interviewer to look again. They can still say that the question is about the job. */
export class PersonalTopic extends FeedbackError {}

export async function savePlan(db: Db, token: string, input: { plan: string; forEveryone: boolean; confirmed: boolean }): Promise<string> {
  let json: unknown;
  try { json = JSON.parse(input.plan); } catch { json = null; }
  const parsed = Plan.safeParse(json);
  if (!parsed.success) throw new FeedbackError(`The plan could not be read. Use at most ${limits.maxTopics} topics.`);
  const questions: Question[] = parsed.data.filter((q) => q.title || q.question || q.about || q.listen_for);
  if (!questions.length) throw new FeedbackError("Add at least one topic.");
  if (questions.some((q) => !q.title)) throw new FeedbackError("Give every topic a short name. You will rate the candidate on it.");
  const twice = questions.find((q, n) => questions.some((other, m) => m < n && sameTitle(other.title, q.title)));
  if (twice) throw new FeedbackError(`Two topics are called “${twice.title}”. Rename one of them.`);
  const personal = questions.flatMap((q) => personalTopics(`${q.title}. ${q.question}`).slice(0, 1).map(({ topic }) => ({ q, topic })));
  if (personal.length && !input.confirmed)
    throw new PersonalTopic(`“${personal[0].q.title}” seems to be about ${personal[0].topic}. Do not ask a candidate about that. Change the question, or confirm that it is about the job.`);

  return db.tx(async (t) => {
    const i = await lockByToken(t, token);
    if (i.status !== "confirmed" || (await hasStarted(t, i.id))) throw new FeedbackError("The interview has started, so the plan can no longer be changed.");
    const guide: Guide = {
      questions, model: "interviewer", is_mock: false, edited_at: new Date().toISOString(),
      ...(personal.length ? { confirmed: personal.map(({ q }) => q.question || q.title) } : {}),
    };
    await t.query("update interviews set guide = $2 where id = $1", [i.id, dbJson(guide)]);
    if (input.forEveryone) {
      // Gaps and differences belong to this candidate. They must never reach the plan for someone else.
      const shared = questions.filter((q) => ["requirement", "role", "own"].includes(q.topic));
      if (!shared.length) throw new FeedbackError("These topics are only about this candidate. Add a general one before using them for everyone.");
      await t.query(
        `insert into interview_templates (job_id, round, questions, updated_by)
         select job_id, $2, $3, $4 from applications where id = $1
         on conflict (job_id, round) do update set questions = excluded.questions, updated_by = excluded.updated_by, updated_at = now()`,
        [i.application_id, i.round, dbJson(shared), i.interviewer_name]);
    }
    return i.id;
  });
}
