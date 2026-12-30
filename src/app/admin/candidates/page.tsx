import Link from "next/link";
import { ApplicationForm } from "@/features/portal/application-form";
import { JobPost } from "@/features/portal/job-post";
import { Icon as PortalIcon } from "@/features/portal/job-ui";
import { findJob } from "@/features/portal/jobs";
import portal from "@/features/portal/portal.module.css";
import { describeRecord } from "@/features/dashboard/ai-record";
import { config } from "@/lib/config";
import { getDb } from "@/lib/db";
import { listCandidates, type SearchParams } from "@/features/dashboard/candidates";
import { CandidateBoard } from "@/features/dashboard/board";
import { Icon, JobIcon } from "@/features/dashboard/icons";
import { jobRounds, ROUND_NAMES } from "@/features/dashboard/job-rounds";
import { JobRoundsForm } from "@/features/dashboard/job-rounds-form";
import j from "@/features/dashboard/job-form.module.css";
import { RefreshOnReturn } from "@/features/dashboard/relative-time";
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
  const posting = (tab === "post" || tab === "apply") && job ? await findJob(job.slug) : null;
  const [saved] = tab === "post" && posting ? await (await getDb()).query<{ ai_fields: unknown }>("select ai_fields from jobs where id = $1", [posting.id]) : [];
  const record = describeRecord(saved?.ai_fields);
  const rounds = tab === "rounds" && job ? await jobRounds(await getDb(), job.id) : null;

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
    {/* People can apply or be scored while this page is open in another tab. */}
    {tab === "board" && <RefreshOnReturn/>}
    {tab === "board" && <CandidateBoard key={url} {...{ rows, filters, hasCandidates, url }} />}
    {/* The same components as on the careers page, so these tabs always show what candidates see. */}
    {tab === "post" && posting && <div className={j.site}>
      <JobPost key={posting.id} job={posting} apply={<Link className={portal.button} href={`${url}&tab=apply`}>Apply now <PortalIcon name="arrow"/></Link>}/>
      {record && <div className={`${s.meta} ${j.record}`}><Icon name="spark" size={14}/>{record}</div>}
    </div>}
    {rounds && job && <JobRoundsForm key={job.id} jobId={job.id} {...rounds} names={ROUND_NAMES}/>}
    {tab === "apply" && posting && <div className={j.site}>
      <p className={`${s.meta} ${j.previewNote}`}><Icon name="form" size={14}/>Application preview</p>
      <div inert><ApplicationForm key={posting.id} jobs={[posting]} initialId={posting.id} maxBytes={config.resume.maxBytes}/></div>
    </div>}
  </>;
}
