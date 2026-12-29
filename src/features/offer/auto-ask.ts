import { stageJoins } from "@/features/dashboard/candidates";
import { runStep } from "@/features/interview/steps";
import type { Db } from "@/lib/db";
import { askedDelivery, lookup, requestTerms } from "./service";

/**
 * Emails the hiring manager as soon as every round has a strong yes, which is when the board shows Offer. The hiring
 * manager is whoever held the last interview. Runs for each interview, and only the last one does the work.
 * Once anyone started or stopped an offer after that last yes, it is left to people.
 */
export async function askHiringManager(db: Db, interviewId: string, applicationId: string) {
  const [last] = await db.query<{ id: string; name: string; email: string; touched: boolean; trying: boolean }>(
    `select last.id, last.name, last.email,
            exists (select 1 from offers o where o.application_id = a.id and o.created_at >= won.at) as touched,
            exists (select 1 from interview_steps e where e.interview_id = last.id and e.step = 'offer_terms' and e.done_at is null) as trying
     from applications a
     ${stageJoins}
     join lateral (
       select x.id, v.name, v.email from interviews x join interviewers v on v.id = x.interviewer_id
       where x.application_id = a.id and x.status = 'completed' order by x.round desc limit 1
     ) last on true
     where a.id = $1 and won.at is not null`, [applicationId]);
  if (last?.id !== interviewId || (last.touched && !last.trying)) return;
  await runStep(db, interviewId, "offer_terms", async () => {
    // An earlier try can have saved the request before its email failed. Then only the email is missing.
    const { offer } = await lookup(db, applicationId);
    if (offer ? offer.letter_text || !offer.terms.request || !["failed", null].includes(await askedDelivery(db, offer.terms.request)) : last.touched) return;
    await requestTerms(db, applicationId, { manager_name: last.name, manager_email: last.email });
  });
}

/** True right after the last strong yes, until the timed job has sent the email. After a few minutes a person can do it. */
export async function asksSoon(db: Db, applicationId: string): Promise<boolean> {
  const [due] = await db.query(
    `select 1 from applications a ${stageJoins}
     where a.id = $1 and won.at > now() - interval '5 minutes' and not exists (select 1 from offers o where o.application_id = a.id and o.created_at >= won.at)`, [applicationId]);
  return Boolean(due);
}
