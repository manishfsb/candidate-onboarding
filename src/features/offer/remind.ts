import { sendEmail } from "@/lib/adapters/messages";
import type { Db } from "@/lib/db";
import { offerConfig, utc } from "./config";
import { remindTermsEmail } from "./emails";
import { requestUntil, type TermsRequest } from "./service";

/** The key of a message about the hiring manager's link, in SQL. `o` is the offer. */
export const linkKey = (kind: "offer-terms" | "offer-remind") => `'${kind}:' || encode(sha256((o.terms->'request'->>'token')::bytea), 'hex')`;

/**
 * One reminder for a hiring manager who has not confirmed the offer after a day. The timed job calls this every
 * minute. The message key makes sure that each link gets one reminder. A failed one is tried again for an hour.
 */
export async function remindManagers(db: Db): Promise<{ reminded: number; failed: number }> {
  const due = await db.query<{ application_id: string; request: TermsRequest; key: string; candidate: string; job: string; drafted: boolean }>(
    `select o.application_id, o.terms->'request' as request, ${linkKey("offer-remind")} as key, c.full_name as candidate, j.title as job,
            o.letter_text is not null as drafted
     from offers o join applications a on a.id = o.application_id join candidates c on c.id = a.candidate_id join jobs j on j.id = a.job_id
     where o.status = 'draft' and o.terms ? 'request' and a.status = 'in_interview'
       -- Someone who changed the letter just now is working on it.
       and greatest((o.terms->'request'->>'sent_at')::timestamptz, case when o.letter_text is not null then o.created_at end) < now() - make_interval(hours => $1)
       and (o.terms->'request'->>'sent_at')::timestamptz > now() - make_interval(days => $2)
       and exists (select 1 from messages m where m.dedupe_key = ${linkKey("offer-terms")} and m.status = 'sent')
       and not exists (select 1 from messages m where m.dedupe_key = ${linkKey("offer-remind")}
         and not (m.status = 'failed' and m.attempted_at < now() - interval '10 minutes' and m.created_at > now() - interval '1 hour'))`,
    [offerConfig.remindAfterHours, offerConfig.linkDays]);
  let failed = 0;
  for (const { application_id, request, key, candidate, job, drafted } of due) {
    try {
      await sendEmail({ applicationId: application_id, dedupeKey: key, to: request.email,
        ...remindTermsEmail({ manager: request.name, candidate, job, token: request.token, drafted, until: utc(new Date(requestUntil(request))) }) });
    } catch (error) {
      failed++;
      console.error(`Offer reminder failed for ${application_id}:`, error instanceof Error ? error.message : error);
    }
  }
  return { reminded: due.length - failed, failed };
}
