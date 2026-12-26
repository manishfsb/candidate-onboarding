import Link from "next/link";
import { listRoles } from "@/features/dashboard/candidates";
import { JobIcon } from "@/features/dashboard/icons";
import s from "@/features/dashboard/workspace.module.css";

export default async function Insights() {
  const jobs = [...await listRoles()].sort((a, b) => b.applications - a.applications);
  const max = jobs[0]?.applications || 1;
  return <div className={s.page}>
    <header className={s.greeting}>
      <div><h1>Insights</h1><p>Job popularity by total applications. Page views are unavailable until tracking is enabled.</p></div>
    </header>
    <div className={s.paper}>
      <div className={s.rank}><strong>Job posting</strong><strong>Applications</strong><strong>Views</strong></div>
      {jobs.map(job => <Link key={job.id} className={s.rank} href={`/admin/candidates?role=${job.id}`}>
        <div><JobIcon team={job.team}/><span>{job.title}<small>{job.location} · {job.status}</small></span></div>
        <div><span className={s.bar}><i style={{width: `${job.applications * 100 / max}%`}}/></span>{job.applications}</div>
        <span aria-label="Unavailable">—</span>
      </Link>)}
      {!jobs.length && <p className={s.empty}>No job postings yet.</p>}
    </div>
  </div>;
}
