import { stepsOf } from "@/features/interview/steps";
import { config } from "@/lib/config";
import type { Db } from "@/lib/db";
import { deliver } from "./deliver";
import { soonEmail } from "./emails";
import { mayReadAdjustments } from "./recruiter";
import { findInterview, slotsOf } from "./store";

const HOUR = 3_600_000;

/**
 * Reminds both people shortly before a booked interview. Each reminder names its slot, so it goes out once per
 * booking and a moved interview gets its own. One that is far too late is skipped: the next one is closer to the call.
 */
export async function remindBefore(db: Db, id: string): Promise<void> {
  for (const { who, hours, until, quietHours } of config.scheduling.reminders) {
    // Read again each time. Someone may have moved or cancelled while the last email went out.
    const i = await findInterview(db, "id", id);
    const slot = i?.status === "confirmed" && i.application_status === "in_interview" && i.meet_link
      ? (await slotsOf(db, id)).find((s) => s.status === "confirmed") : undefined;
    if (!i || !slot) return;
    const left = (slot.starts_at.getTime() - Date.now()) / HOUR;
    if (left > hours || left < until) continue;
    // Someone who just booked or moved it has the invite in front of them.
    const last = i.requests.at(-1);
    if (last && Date.now() - new Date(last.at).getTime() < quietHours * HOUR) continue;
    const refused = Boolean((await stepsOf(db, id)).no_recording);
    // Unclear whether it arrived: nobody is asked to look into it, because the invite says the same.
    await deliver(db, {
      ...soonEmail(i, slot.starts_at, who, { dayBefore: hours >= 12, refused, toRecruiter: who === "interviewer" && (await mayReadAdjustments(i)) }),
      to: who === "candidate" ? i.candidate_email : i.interviewer_email, dedupeKey: `soon:${slot.id}:${hours}:${who}`, applicationId: i.application_id,
    });
  }
}
