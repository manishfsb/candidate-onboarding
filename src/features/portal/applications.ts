import { randomUUID } from "node:crypto";
import { z } from "zod";
import { sendEmail } from "@/lib/adapters/messages";
import { saveFile } from "@/lib/adapters/storage";
import { getDb, pgError } from "@/lib/db";
import { completeLink, profileAddress } from "@/lib/profile-links";
import { confirmationEmail } from "./confirmation-email";
import { readResume } from "./resume";
import { busy } from "./submission-limits";

const link = z.string().trim().max(2048).refine((value) => {
  if (!/^https?:\/\/[^\s\\\p{Cc}]+$/iu.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return !url.username && !url.password && /^[^.]+(?:\.[^.]+)+$/.test(url.hostname);
});

const fields = z.object({
  fullName: z.string().trim().min(1).max(150).regex(/^[^\p{Cc}]+$/u),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  // People often type only a username, or leave out "https://".
  linkedin: z.string().transform((value) => completeLink("linkedin", value)).pipe(link)
    .transform((value) => profileAddress("linkedin", value)).pipe(z.string()),
  portfolio: z.string().transform((value) => completeLink("github", value))
    .pipe(z.union([z.string().length(0), link])).optional(),
  jobId: z.uuid(),
});

const messages = {
  fullName: "Enter your full name using up to 150 characters.",
  email: "Enter a valid email address.",
  linkedin: "Enter your LinkedIn username, or a profile URL like https://www.linkedin.com/in/your-name.",
  portfolio: "Enter a website, a GitHub URL or a GitHub username, or leave this blank.",
  jobId: "Select an open role.",
};

export type FormErrors = Partial<Record<keyof typeof messages | "resume" | "form", string>>;
export type Receipt = { title: string };

export async function submitApplication(form: FormData) {
  if (form.getAll("companyFax").some((value) => value !== "")) return busy;
  const parsed = fields.safeParse(Object.fromEntries(form));
  const resume = await readResume(form.get("resume"));
  if (!parsed.success || typeof resume === "string") {
    const errors: FormErrors = {};
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as keyof typeof messages;
        errors[key] = messages[key];
      }
    }
    if (typeof resume === "string") errors.resume = resume;
    return { status: 422, errors };
  }

  const { fullName, email, linkedin, portfolio, jobId } = parsed.data;
  const id = randomUUID();
  const path = `${id}/resume.${resume.extension}`;
  let result;
  try {
    const db = await getDb();
    result = await db.tx(async (tx) => {
      // Keep a pause or closure from racing the insert.
      const [role] = await tx.query<{ title: string }>(
        "select title from jobs where id = $1 and status = 'open' for share", [jobId],
      );
      if (!role) return null;

      await tx.query(
        "insert into candidates (full_name, email) values ($1, $2) on conflict (email) do nothing",
        [fullName, email],
      );
      const [candidate] = await tx.query<{ id: string; full_name: string }>(
        "select id, full_name from candidates where email = $1", [email],
      );
      const [created] = await tx.query(
        `insert into applications (id, candidate_id, job_id, linkedin_url, portfolio_url,
           resume_path, resume_filename, resume_mime) values ($1, $2, $3, $4, $5, $6, $7, $8)
           on conflict on constraint one_application_per_role do nothing returning id`,
        [id, candidate.id, jobId, linkedin, portfolio || null, path, resume.filename, resume.mime],
      );
      if (!created) return { title: role.title, created: false };
      // Creation uses the schema's 'applied' default. transition skips unchanged statuses.
      await tx.query(
        `insert into status_history (application_id, to_status, actor_type, actor_name, reason)
         values ($1, 'applied', 'candidate', $2, 'Application submitted')`,
        [id, candidate.full_name],
      );
      await saveFile(path, resume.bytes, resume.mime);
      return { title: role.title, created: true };
    });
  } catch (error) {
    console.error("Application save failed", pgError(error).code);
    return { status: 503, errors: { form: "We couldn’t save your application. Please try again." } };
  }
  if (!result) {
    return { status: 409, errors: { jobId: "This role is no longer accepting applications. Choose another role." } };
  }

  const { title, created } = result;
  const confirm = async () => {
    try {
      await sendEmail({
        to: email,
        ...confirmationEmail(fullName, title),
        dedupeKey: `application-confirmation:${id}`,
        applicationId: id,
      });
    } catch {
      console.error("Application confirmation failed", id);
    }
  };
  return { status: 201, receipt: { title }, saved: created ? { id, confirm } : null };
}
