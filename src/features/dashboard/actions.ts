"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { beginScheduling, cancelInterviews } from "@/features/scheduling";
import { beginResearch } from "@/features/screening";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { joinRequirements } from "@/lib/nice-to-have";
import { STATUS_LABELS, STATUSES, transition, type Status } from "@/lib/status";
import { AiRecord } from "./ai-record";
import { JOB_LABELS, JOB_LIMITS, type JobTextField } from "./job-limits";
import { sameJobs, type OpenJob } from "./same-job";
import { JobTextError, readJobText, type ReadJob } from "./job-text";
import { dashboardChoices, MAX_NOTE } from "./overrides";
import { draftWhy, type Why, type WhyJob } from "./why-niural";

const change = z.object({
  applicationId: z.uuid(),
  from: z.enum(STATUSES),
  to: z.enum(STATUSES),
});

export async function changeStatus(form: FormData) {
  await requireAdmin();
  const input = change.safeParse({
    applicationId: form.get("applicationId"), from: form.get("from"), to: form.get("to"),
  });
  if (!input.success || !dashboardChoices(input.data.from).some(({ to }) => to === input.data.to)) {
    return { error: "This status change is not available." };
  }
  const { applicationId, from, to } = input.data;
  const reason = form.get("note");
  if (typeof reason !== "string" || !reason.trim() || reason.includes("\0")) {
    return { error: "Enter a note explaining this change." };
  }
  // Browsers send each line break as two characters but count it as one in the text box.
  if (reason.replace(/\r\n/g, "\n").length > MAX_NOTE) return { error: `Shorten the note to ${MAX_NOTE.toLocaleString("en-US")} characters.` };

  const db = await getDb();
  const result = await db.tx(async (tx) => {
    const [row] = await tx.query<{ status: Status }>(
      "select status from applications where id = $1 for update", [applicationId],
    );
    if (!row) return { error: "Application not found." };
    if (row.status !== from) {
      return { error: `The status changed to ${STATUS_LABELS[row.status]}. Your change was not saved.` };
    }
    await transition(tx, { applicationId, to, reason, actor: { type: "human", name: "Hiring admin" } });
    return { message: `Status updated to ${STATUS_LABELS[to]}.` };
  });

  if ("message" in result && to === "shortlisted") {
    // Skipped if this person was already researched. A failure is saved and shown on the profile.
    const research = await beginResearch(applicationId);
    if (research) after(research);
    after(() => beginScheduling(applicationId));
  }
  // Frees the interviewer's held times when someone leaves the interview stage.
  if ("message" in result && (to === "rejected" || to === "withdrawn" || to === "screened")) after(() => cancelInterviews(applicationId));

  revalidatePath(`/admin/candidates/${applicationId}`);
  revalidatePath("/admin", "layout");
  return result;
}

/** Sorts a pasted job description into the form's fields. Nothing is saved. */
export async function readJob(text: string): Promise<ReadJob | { error: string }> {
  await requireAdmin();
  try {
    return await readJobText(String(text));
  } catch (error) {
    if (error instanceof JobTextError) return { error: error.message };
    // The text itself stays out of the logs.
    console.error("[jobs] Reading a job description failed:", error instanceof Error ? error.name : "unknown error");
    return { error: "Claude could not read this right now. Try again, or fill in the form yourself." };
  }
}

const whyInput = z.object({
  title: z.string().trim().min(1).max(JOB_LIMITS.title), team: z.string().trim().min(1).max(JOB_LIMITS.team),
  location: z.string().max(JOB_LIMITS.location), summary: z.string().max(JOB_LIMITS.summary),
  responsibilities: z.string().max(JOB_LIMITS.responsibilities), requirements: z.string().max(JOB_LIMITS.requirements),
});

/** Claude's "Why Niural" for the job in the form, or the standard text. Nothing is saved. */
export async function writeWhy(job: WhyJob): Promise<Why | { error: string }> {
  await requireAdmin();
  const input = whyInput.safeParse(job);
  if (!input.success) return { error: "Shorten the fields that are too long first." };
  return draftWhy(input.data);
}

const posting = z.object({
  requestId: z.uuid(),
  title: z.string().trim().min(1).max(JOB_LIMITS.title),
  team: z.string().trim().min(1).max(JOB_LIMITS.team),
  location: z.string().trim().min(1).max(JOB_LIMITS.location),
  experience_level: z.string().trim().min(1).max(JOB_LIMITS.experience_level),
  pay: z.string().trim().max(JOB_LIMITS.pay),
  interview_rounds: z.enum(["1", "2", "3"]),
  interviewer_1: z.uuid(),
  interviewer_2: z.uuid().or(z.literal("")),
  interviewer_3: z.uuid().or(z.literal("")),
  summary: z.string().trim().min(1).max(JOB_LIMITS.summary),
  responsibilities: z.string().trim().min(1).max(JOB_LIMITS.responsibilities),
  requirements: z.string().trim().min(1).max(JOB_LIMITS.requirements),
  nice_to_have: z.string().trim().max(JOB_LIMITS.nice_to_have),
  why_niural: z.string().trim().max(JOB_LIMITS.why_niural),
  /** The open jobs that the recruiter saw and wants to publish a second time. */
  second_opening: z.string().max(4000),
  /** What became of Claude's suggestions. Only a record, so a bad value never stops a job. */
  ai_fields: z.string().transform((text) => {
    try {
      return AiRecord.parse(JSON.parse(text));
    } catch {
      return {};
    }
  }),
});

type PublishError = { error: string; fields: Record<string, string>; open?: OpenJob[] };

export async function publishJob(_: PublishError | null, form: FormData): Promise<PublishError> {
  await requireAdmin();
  const fields = Object.fromEntries(Object.keys(posting.shape).map(key => [key, String(form.get(key) ?? "")]));
  const input = posting.safeParse(fields);
  if (!input.success) {
    const long = (Object.keys(JOB_LIMITS) as JobTextField[]).find((name) => fields[name].trim().length > JOB_LIMITS[name]);
    if (long) return { error: `${JOB_LABELS[long]} is too long. Shorten it to ${JOB_LIMITS[long].toLocaleString("en-US")} characters.`, fields };
    return { error: "Complete every field with a valid value.", fields };
  }
  const job = input.data;
  // Fields of rounds that were switched off again are ignored.
  const interviewers = [job.interviewer_1, job.interviewer_2, job.interviewer_3].slice(0, Number(job.interview_rounds));
  if (interviewers.includes("")) return { error: "Choose an interviewer for every round.", fields };
  const base = job.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "job";
  const lines = (s: string) => s.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const slug = base + "-" + job.requestId.slice(0, 8);
  const values = [
    job.requestId, slug, job.title, job.team, job.location, job.experience_level, job.interviewer_1,
    job.interview_rounds, job.summary, lines(job.responsibilities), joinRequirements(lines(job.requirements), lines(job.nice_to_have)),
    job.pay || null, lines(job.why_niural).join("\n") || null,
  ];
  const seen = job.second_opening.split(",");
  try {
    const db = await getDb();
    const open = await db.tx(async (t) => {
      // Two people publishing the same job at once must not both miss the other one.
      await t.query("select pg_advisory_xact_lock(7242)");
      const others = await t.query<OpenJob>("select id, title, location from jobs where status = 'open' and id <> $1", [job.requestId]);
      if (sameJobs(job, others).some(({ id }) => !seen.includes(id))) return others;
      const [created] = await t.query(
        `insert into jobs (id, slug, title, team, location, experience_level, interviewer_id,
                           interview_rounds, summary, responsibilities, requirements, pay, why_niural, ai_fields)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         on conflict (id) do nothing returning id`, [...values, Object.keys(job.ai_fields).length ? JSON.stringify(job.ai_fields) : null],
      );
      if (created) await t.query(
        `insert into job_interviewers (job_id, round, interviewer_id)
         select $1, n, i from unnest($2::uuid[]) with ordinality as chosen (i, n)`, [job.requestId, interviewers],
      );
    });
    if (open) return { error: "This job is already open. Look at it first, or confirm that you want a second opening.", fields, open };
    // A double click sends the same job twice. Going back and editing a published form is a different job.
    const [same] = await db.query(
      `select 1 from jobs where id = $1 and slug = $2 and title = $3 and team = $4 and location = $5
         and experience_level = $6 and interviewer_id = $7 and interview_rounds = $8 and summary = $9
         and responsibilities = $10 and requirements = $11
         and array(select interviewer_id from job_interviewers where job_id = $1 order by round) = $14::uuid[]
         and pay is not distinct from $12 and why_niural is not distinct from $13`,
      [...values, interviewers],
    );
    if (!same) return { error: "This form was already used to publish a job. Open a new job form to publish another.", fields };
  } catch {
    return { error: "Could not publish this job. Check the interviewer and try again.", fields };
  }
  revalidatePath("/admin", "layout");
  revalidatePath("/careers");
  redirect("/admin/candidates?role=" + job.requestId + "&tab=post");
}
