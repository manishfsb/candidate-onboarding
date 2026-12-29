import Link from "next/link";
import { findJob, jobSections } from "@/features/portal/jobs";
import { config } from "@/lib/config";
import { getDb } from "@/lib/db";
import { listCandidates, type SearchParams } from "@/features/dashboard/candidates";
import { CandidateBoard } from "@/features/dashboard/board";
import { Icon, JobIcon } from "@/features/dashboard/icons";
import { jobRounds, ROUND_NAMES } from "@/features/dashboard/job-rounds";
import { JobRoundsForm } from "@/features/dashboard/job-rounds-form";
import { JOB_LABELS, type JobTextField } from "@/features/dashboard/job-limits";
import s from "@/features/dashboard/workspace.module.css";

const tabs = [
  ["post", "post", "Job post"], ["apply", "form", "Apply form"], ["rounds", "calendar", "Interviews"], ["board", "users", "Candidates"],
] as const;

export default async function CandidatesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const { roles, filters, rows, hasCandidates } = await listCandidates(params);
  const job = roles.find(j => j.id === filters.role);
  const tab = job && (params.tab === "post" || params.tab === "apply" || params.tab === "rounds") ? params.tab : "board";
  const url = job ? `/admin/candidates?role=${job.id}` : "/admin/candidates";
  const total = job?.applications ?? roles.reduce((sum, role) => sum + role.applications, 0);
  const posting = tab === "post" && job ? await findJob(job.slug) : null;
  const rounds = tab === "rounds" && job ? await jobRounds(await getDb(), job.id) : null;
  const [draft] = posting ? await (await getDb()).query<{ ai_edits: JobTextField[] | null }>("select ai_edits from jobs where id = $1", [posting.id]) : [];

  return <>
    <header className={s.jobHeader}>
      <div>
        <div className={s.inline}>
          {job && <JobIcon team={job.team}/>}
          <h1>{job?.title ?? "All candidates"}</h1>
          {job && <span className={s.state} data-status={job.status}>{job.status}</span>}
        </div>
        <div className={s.meta}>
          {job && <><Icon name="pin" size={14}/>{job.location} · {job.team} · </>}
          <Icon name="users" size={14}/>{total} {total === 1 ? "candidate" : "candidates"}
          {job?.hire && <> · <Link href={`/admin/candidates/${job.hire.id}`} title={job.status === "closed"
            ? `Closed because ${job.hire.name} finished onboarding`
            : `Paused because ${job.hire.name} signed the offer. It closes when onboarding is finished.`}>
            <Icon name="check" size={14}/>{job.hire.name}
          </Link></>}
        </div>
      </div>
      {job && <nav aria-label="Job views" className={s.tabs}>
        {tabs.map(([key, icon, label]) => <Link key={key} href={key === "board" ? url : url + "&tab=" + key}
          aria-current={key === tab ? "page" : undefined}><Icon name={icon} size={16}/>{label}</Link>)}
      </nav>}
    </header>
    {tab === "board" && <CandidateBoard key={url} {...{ rows, filters, hasCandidates, url }} />}
    {posting && <article className={s.document}>
      {draft?.ai_edits && <p className={s.meta}><Icon name="spark" size={14}/>Filled in by Claude from a pasted text. {draft.ai_edits.length
        ? `Changed by a person: ${draft.ai_edits.map((name) => JOB_LABELS[name]).join(", ")}` : "Published without changes"}</p>}
      <h2>About the role</h2><p>{posting.summary}</p>
      {jobSections(posting).map((section, i) => <section key={i}>
        {section.heading && <h2>{section.heading}</h2>}
        {section.paragraphs?.map((p, j) => <p key={j}>{p}</p>)}
        {section.bullets && <ul>{section.bullets.map((item, j) => <li key={j}>{item}</li>)}</ul>}
      </section>)}
    </article>}
    {rounds && job && <JobRoundsForm key={job.id} jobId={job.id} {...rounds} names={ROUND_NAMES}/>}
    {tab === "apply" && job && <section className={s.document}>
      <h2>Application preview</h2>
      <fieldset disabled className={s.fields}>
        <label>Role<input value={job.title} readOnly /></label>
        <label>Full name<input placeholder="Your name"/></label>
        <label>Email address<input placeholder="name@example.com"/></label>
        <label>LinkedIn profile URL or username<input placeholder="https://www.linkedin.com/in/your-name"/></label>
        <label>Portfolio URL or GitHub username (optional)<input placeholder="https://your-site.com or your-username"/></label>
        <label>Resume<input placeholder={`PDF or DOCX · Up to ${config.resume.maxBytes / 1024 / 1024} MB`}/></label>
      </fieldset>
    </section>}
  </>;
}
