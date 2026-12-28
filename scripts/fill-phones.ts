/**
 * Copies phone numbers from the resumes of people who applied before the form asked for one.
 * Claude reads each resume, and code keeps only a valid number. A saved number is never replaced. Shows what it would do:
 *   npm run phones:fill
 * To save the numbers:
 *   npm run phones:fill -- --save
 */
import { readContact } from "@/features/portal/contact";
import { readResume } from "@/features/screening/resume";
import { isLive } from "@/lib/config";
import { getDb } from "@/lib/db";

const AT_ONCE = 6;

async function main() {
  if (!isLive.ai()) throw new Error("Set ANTHROPIC_API_KEY first. The mock only reads the demo resumes.");
  const save = process.argv.includes("--save");
  const db = await getDb();
  // Read through JSON, so a preview also works on a database that has no phone column yet.
  const people = await db.query<{ id: string; name: string; title: string; resume_path: string; resume_mime: string }>(
    `select a.id, c.full_name as name, j.title, a.resume_path, a.resume_mime from applications a
     join candidates c on c.id = a.candidate_id join jobs j on j.id = a.job_id
     where to_jsonb(a)->>'phone' is null order by j.title, c.full_name`);
  const totals = { found: 0, none: 0, failed: 0 };

  async function one({ id, name, title, resume_path, resume_mime }: (typeof people)[number]) {
    try {
      const { contact: { phone } } = await readContact(await readResume(resume_path, resume_mime));
      if (phone && save) await db.query("update applications set phone = $2 where id = $1 and phone is null", [id, phone]);
      totals[phone ? "found" : "none"]++;
      console.log(`${title}: ${name}, ${phone ?? "no number on the resume"}`);
    } catch (error) {
      totals.failed++;
      console.log(`${title}: ${name}, could not be read (${error instanceof Error ? error.message : "unknown"})`);
    }
  }
  const queue = [...people];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) await one(next);
  }));
  console.log(`${people.length} without a number: ${totals.found} found, ${totals.none} have none, ${totals.failed} failed. ${save ? "Saved." : "Nothing was saved."}`);
}

main().then(
  () => process.exit(0),
  (error: Error) => {
    console.error(error.message);
    process.exit(1);
  },
);
