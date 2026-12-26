"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { STATUS_LABELS, STATUSES, transition, type Status } from "@/lib/status";
import { dashboardChoices } from "./overrides";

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

  revalidatePath(`/admin/candidates/${applicationId}`);
  revalidatePath("/admin", "layout");
  return result;
}

const posting = z.object({
  requestId: z.uuid(),
  title: z.string().trim().min(1).max(150),
  team: z.string().trim().min(1).max(80),
  location: z.string().trim().min(1).max(250),
  experience_level: z.string().trim().min(1).max(120),
  interviewer_id: z.uuid(),
  interview_rounds: z.enum(["1", "2"]),
  summary: z.string().trim().min(1).max(5000),
  responsibilities: z.string().trim().min(1).max(12000),
  requirements: z.string().trim().min(1).max(12000),
});

type PublishError = { error: string; fields: Record<string, string> };

export async function publishJob(_: PublishError | null, form: FormData): Promise<PublishError> {
  await requireAdmin();
  const fields = Object.fromEntries(Object.keys(posting.shape).map(key => [key, String(form.get(key) ?? "")]));
  const input = posting.safeParse(fields);
  if (!input.success) return { error: "Complete every field with a valid value.", fields };
  const job = input.data;
  const base = job.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "job";
  const lines = (s: string) => s.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const slug = base + "-" + job.requestId.slice(0, 8);
  try {
    const db = await getDb();
    await db.query(
      `insert into jobs (id, slug, title, team, location, experience_level, interviewer_id,
                         interview_rounds, summary, responsibilities, requirements)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       on conflict (id) do nothing`,
      [job.requestId, slug, job.title, job.team, job.location, job.experience_level, job.interviewer_id,
       job.interview_rounds, job.summary, lines(job.responsibilities), lines(job.requirements)],
    );
  } catch {
    return { error: "Could not publish this job. Check the interviewer and try again.", fields };
  }
  revalidatePath("/admin", "layout");
  revalidatePath("/");
  redirect("/admin/candidates?role=" + job.requestId + "&tab=post");
}
