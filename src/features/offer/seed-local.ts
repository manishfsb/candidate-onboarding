// Run with the dev server stopped. Always open the worktree's local database.
import { migrate, openLocal } from "@/lib/db";
import { seed } from "@/lib/db/seed";
import { newToken } from "@/lib/crypto";
import { randomUUID } from "node:crypto";

// One job with a pay range, one with commission, one outside the US.
const people = [
  { fullName: "Riley Demo", job: "ai-product-operator-new-york-city", achievements: ["Automated a weekly payroll report with AI agents"], skills: ["Prompt design", "SQL"] },
  { fullName: "Morgan Demo", job: "account-executive-san-francisco", achievements: ["Opened a new sales territory for a payroll product"], skills: ["Mid-market sales", "CRM reporting"] },
  { fullName: "Casey Demo", job: "software-engineer-ii-backend-nepal", achievements: ["Rebuilt a billing service in Go"], skills: ["PostgreSQL", "API design"] },
];

async function run() {
  const db = await openLocal(".data/postgres");
  await migrate(db);
  await seed(db);
  for (const { fullName, job, achievements, skills } of people) {
    const id = randomUUID();
    await db.tx(async t => {
      await t.query("insert into candidates (id,full_name,email) values ($1,$2,$3)",
        [id, fullName, `offer-${id.slice(0, 8)}@example.com`]);
      await t.query(
        `insert into applications (id,candidate_id,job_id,status,linkedin_url,resume_path,resume_filename,resume_mime,screening_state)
         select $1,$1,id,'in_interview','https://www.linkedin.com/in/example','mock/resume.pdf','sample.pdf','application/pdf','done'
         from jobs where slug=$2`, [id, job]);
      await t.query(
        "insert into screenings (application_id,score,threshold,result,model,is_mock) values ($1,82,75,$2,'mock',true)",
        [id, JSON.stringify({ skills, achievements, employers: [], education: [], strengths: [], gaps: [], years_experience: 4, score: 82, rationale: "Demo data." })]);
      await t.query(
        `insert into interviews (application_id,interviewer_id,round,status,candidate_token,interviewer_token)
         select a.id,j.interviewer_id,n,'completed',$2 || n,$3 || n from applications a
         join jobs j on j.id=a.job_id cross join generate_series(1,j.interview_rounds) n where a.id=$1`,
        [id,newToken(),newToken()]);
      await t.query(
        `insert into feedback (interview_id,author,recommendation,notes)
         select id,'Rachel Stone','hire','Strong work sample.' from interviews where application_id=$1`, [id]);
    });
    console.log(fullName, `/admin/candidates/${id}#offer`);
  }
}
run().then(() => process.exit(0), error => {
  console.error(error);
  process.exit(1);
});
