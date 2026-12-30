import { randomUUID } from "node:crypto";
import { sendEmail } from "@/lib/adapters/messages";
import { saveFile } from "@/lib/adapters/storage";
import { getDb, pgError } from "@/lib/db";
import { confirmationEmail } from "./confirmation-email";
import { fields } from "./fields";
import { readResume } from "./resume";
import { busy } from "./submission-limits";

const messages = {
  fullName: "Enter your full name using up to 150 characters.",
  email: "Enter a valid email address.",
  phone: "Enter a phone number with its area code, or leave this blank.",
  linkedin: "Enter your LinkedIn username, or a profile URL like https://www.linkedin.com/in/your-name.",
  portfolio: "Enter a website, a GitHub URL or a GitHub username, or leave this blank.",
  jobId: "Select an open role.",
  requiresSponsorship: "Select Yes or No to continue.",
};

export type FormErrors = Partial<Record<keyof typeof messages | "resume" | "form", string>>;
export type Receipt = { title: string };

export async function submitApplication(form: FormData) {
  if (form.getAll("companyFax").some((value) => value !== "")) return busy;
  const answers = form.getAll("requiresSponsorship");
  const parsed = fields.safeParse({
    ...Object.fromEntries(form),
    requiresSponsorship: answers.length === 1 ? answers[0] : undefined,
  });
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

  const { fullName, email, phone, linkedin, portfolio, jobId, requiresSponsorship } = parsed.data;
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
           resume_path, resume_filename, resume_mime, phone, requires_sponsorship)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           on conflict on constraint one_application_per_role do nothing returning id`,
        [id, candidate.id, jobId, linkedin, portfolio || null, path, resume.filename, resume.mime, phone || null, requiresSponsorship],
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
