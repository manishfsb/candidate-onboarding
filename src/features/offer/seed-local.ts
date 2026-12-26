// Run with the dev server stopped. Always open the worktree's local database.
import { migrate, openLocal } from "@/lib/db";
import { seed } from "@/lib/db/seed";
import { newToken } from "@/lib/crypto";
import { randomUUID } from "node:crypto";

async function run() {
  const db = await openLocal(".data/postgres");
  await migrate(db);
  await seed(db);
  for (const fullName of ["Mira Reed", "Jules Dean", "Anika Bell"]) {
    const id = randomUUID();
    await db.tx(async t => {
      await t.query("insert into candidates (id,full_name,email) values ($1,$2,$3)",
        [id, fullName, `offer-${id.slice(0, 8)}@example.com`]);
      await t.query(
        `insert into applications (id,candidate_id,job_id,status,linkedin_url,resume_path,resume_filename,resume_mime,screening_state)
         select $1,$1,id,'in_interview','https://www.linkedin.com/in/example','mock/resume.pdf','sample.pdf','application/pdf','done'
         from jobs where status='open' order by title limit 1`, [id]);
      await t.query(
        `insert into interviews (application_id,interviewer_id,round,status,candidate_token,interviewer_token)
         select a.id,j.interviewer_id,n,'completed',$2 || n,$3 || n from applications a
         join jobs j on j.id=a.job_id cross join generate_series(1,j.interview_rounds) n where a.id=$1`,
        [id,newToken(),newToken()]);
      await t.query(
        `insert into feedback (interview_id,author,recommendation,notes)
         select id,'Demo interviewer','hire','Strong work sample.' from interviews where application_id=$1`, [id]);
    });
    console.log(fullName, `/admin/candidates/${id}#offer`);
  }
}
run().then(() => process.exit(0), error => {
  console.error(error);
  process.exit(1);
});
