import Link from "next/link";
import { redirect } from "next/navigation";
import { activity, upcomingEvents } from "@/features/dashboard/activity";
import { listRoles, type SearchParams } from "@/features/dashboard/candidates";
import { Avatar, Icon } from "@/features/dashboard/icons";
import { LocalTime } from "@/features/dashboard/local-time";
import { boardStage, stages } from "@/features/dashboard/stages";
import s from "@/features/dashboard/workspace.module.css";
import { WaitingLists, waitingRows } from "@/features/needs-you/waiting-lists";

const templateTitles = {
  Engineering: "Senior Software Engineer I - Backend",
  Product: "Product Manager",
  Operations: "Operations Officer",
  Sales: "Account Executive",
};

export default async function HomePage({ searchParams }: { searchParams?: Promise<SearchParams> } = {}) {
  // Preserve saved links from when /admin was the candidate list.
  const params = await searchParams;
  const saved = new URLSearchParams();
  for (const key of ["role", "status", "from", "to", "tz"]) {
    const value = params?.[key];
    if (typeof value === "string" && value) saved.set(key, value);
  }
  if (saved.size) redirect("/admin/candidates?" + saved);
  const now = new Date();
  const [roles, events, recent, waiting] = await Promise.all([listRoles(), upcomingEvents(), activity(true), waitingRows(now)]);
  const open = roles.filter(job => job.status === "open");
  const templates = Object.entries(templateTitles).map(([team, title]) =>
    open.find(job => job.team === team && job.title === title) ?? open.find(job => job.team === team)
  ).filter(job => !!job);
  const count = roles.reduce((sum, role) => sum + role.applications, 0);

  return <div className={s.page}>
    <header className={s.greeting}>
      <div><h1>Hi, admin</h1><p>{open.length} open {open.length === 1 ? "job" : "jobs"} · {count} {count === 1 ? "application" : "applications"}</p></div>
      <div className={s.today}><Icon name="calendar" size={17}/><LocalTime at={now} dateOnly/></div>
    </header>
    <WaitingLists rows={waiting} now={now}/>
    <section className={s.templates}>
      <h2>Create a new job</h2>
      <div>
        <Link href="/admin/jobs/new"><span><Icon name="plus" size={25}/></span>Start from scratch</Link>
        {templates.map(job => <Link key={job.id} href={`/admin/jobs/new?template=${job.id}`} title={`Use ${job.title} as a template`}>
          <span data-team={job.team}>
            <Icon name={job.team === "Engineering" ? "code" : job.team === "Product" ? "layers" : job.team === "Sales" ? "growth" : "box"} size={38}/>
          </span>{job.team}
        </Link>)}
      </div>
    </section>
    <div className={s.homeGrid}>
      <section>
        <h2>Upcoming events <span>{events.length}</span></h2>
        <div className={s.paper}>
          {events.length === 0 && <p className={s.empty}>No upcoming interviews.</p>}
          {events.map(event => <Link className={s.event} key={event.id + event.starts_at.toISOString()} href={`/admin/candidates/${event.id}`}>
            <span className={s.video}><Icon name="video" /></span>
            <div><strong>{stages[boardStage("in_interview", event.round)]} · {event.full_name}</strong>
              <small>{event.title}</small><small><LocalTime at={event.starts_at}/></small>
            </div><Icon name="right" size={16}/>
          </Link>)}
        </div>
      </section>
      <section>
        <h2>Recent applications</h2>
        <div className={s.paper}>
          {recent.length === 0 && <p className={s.empty}>No applications yet.</p>}
          {recent.map(entry => <Link className={s.event} key={entry.id} href={`/admin/candidates/${entry.id}`}>
            <Avatar id={entry.id}/><div><strong>{entry.full_name}</strong><small>{entry.title}</small></div>
            <LocalTime at={entry.created_at} dateOnly/>
          </Link>)}
        </div>
      </section>
    </div>
  </div>;
}
