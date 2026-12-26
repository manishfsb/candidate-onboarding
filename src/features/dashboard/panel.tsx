import Link from "next/link";
import { MockLabel } from "@/components/panel";
import { ScreeningResult } from "@/lib/contracts";
import { getDb } from "@/lib/db";
import { STATUS_LABELS, type Status } from "@/lib/status";
import { stageFields, stageJoins } from "./candidates";
import { StatusBadge } from "./display";
import { Avatar, Icon } from "./icons";
import { LocalTime } from "./local-time";
import { boardStage } from "./stages";
import { StatusForm } from "./status-form";
import s from "./dashboard.module.css";

interface Profile {
  job_id: string;
  email: string;
  phone: string | null;
  location: string;
  submitted_at: Date;
  status: Status;
  days: number;
  round: number | null;
  linkedin_url: string;
  portfolio_url: string | null;
  resume_mime: string;
  screening_state: "pending" | "running" | "failed" | "done";
  result: unknown;
  is_mock: boolean | null;
  previous_id: string | null;
  next_id: string | null;
  position: number;
  total: number;
}

function Navigation({ profile }: { profile: Profile }) {
  const { job_id, position, total, previous_id, next_id } = profile;
  return <nav aria-label="Applications for this job" className={s.toolbar}>
    <Link href={`/admin/candidates?role=${job_id}`}><Icon name="left" size={16}/>Job board</Link>
    <span>{position} of {total}</span>
    {previous_id ? <Link href={`/admin/candidates/${previous_id}`} aria-label="Previous candidate">
      <Icon name="left"/>
    </Link> : <span aria-hidden="true"><Icon name="left"/></span>}
    {next_id ? <Link href={`/admin/candidates/${next_id}`} aria-label="Next candidate">
      <Icon name="right"/>
    </Link> : <span aria-hidden="true"><Icon name="right"/></span>}
  </nav>;
}

function Background({ profile }: { profile: Profile }) {
  const result = profile.screening_state === "done" ? ScreeningResult.safeParse(profile.result).data : undefined;
  const pending = profile.screening_state === "pending" || profile.screening_state === "running";
  // The number is the candidate's own claim when no job has usable dates.
  const confirmed = (profile.result as { experience?: { calculated: number | null } } | null)?.experience?.calculated !== null;
  return <section className={s.background}>
    <h2>Background {result && profile.is_mock && <MockLabel/>}</h2>
    {result ? <dl>
      <div>
        <dt><Icon name="job" size={16}/>Experience</dt>
        <dd>{confirmed ? `${result.years_experience} ${result.years_experience === 1 ? "year" : "years"}` : "Years not confirmed"}
          {result.employers.length > 0 && <span> · {result.employers.join(", ")}</span>}
        </dd>
      </div>
      <div>
        <dt><Icon name="education" size={16}/>Education</dt>
        <dd>{result.education.join(" · ") || "Not provided"}</dd>
      </div>
      <div>
        <dt><Icon name="layers" size={16}/>Skills</dt>
        <dd className={s.skills}>{result.skills.length
          ? result.skills.map((skill, index) => <span key={index}>{skill}</span>) : "Not provided"}</dd>
      </div>
      {result.achievements.length > 0 && <div>
        <dt><Icon name="spark" size={16}/>Highlights</dt>
        <dd>{result.achievements.map((text, index) => <p key={index}>{text}</p>)}</dd>
      </div>}
    </dl> : <p className={s.missing}>{pending
      ? "Experience, education and skills will appear after screening."
      : "Background details are unavailable for this application."}</p>}
  </section>;
}

function webLink(value: string | null) {
  if (!value || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.username || url.password || !["https:", "http:"].includes(url.protocol)) return null;
  return url;
}

function OnlineProfiles({ profile, children }: { profile: Profile; children: React.ReactNode }) {
  const linkedin = webLink(profile.linkedin_url);
  const portfolio = webLink(profile.portfolio_url);
  const github = portfolio && /(^|\.)github\.com$/i.test(portfolio.hostname);
  const sources = [
    { name: "LinkedIn", icon: "linkedin", url: linkedin && /(^|\.)linkedin\.com$/i.test(linkedin.hostname) ? linkedin : null },
    { name: "Website", icon: "globe", url: github ? null : portfolio },
    { name: "GitHub", icon: "code", url: github ? portfolio : null },
  ] as const;
  return <section className={s.research}>
    <h2>Online profiles</h2>
    <div className={s.sources}>
      {sources.map(({ name, icon, url }) => {
        const label = <>
          <span className={s.mark}>{icon === "linkedin" ? "in" : <Icon name={icon} size={16}/>}</span>
          <span>{name}<small>{url ? url.hostname.replace(/^www\./, "") : "Not provided"}</small></span>
        </>;
        return url
          ? <a key={name} href={url.href} target="_blank" rel="noopener noreferrer">{label}<Icon name="external" size={14}/></a>
          : <div key={name}>{label}</div>;
      })}
    </div>
    <p className={s.supplied}>Links supplied by the applicant.</p>
    {children}
  </section>;
}

interface Slots {
  applicationId: string;
  /** Phase 2B's card. The score is what a recruiter looks for first. */
  screening?: React.ReactNode;
  /** Phase 2C's findings, shown with the links they are about. */
  research?: React.ReactNode;
}

export async function ProfilePanel({ applicationId, screening, research }: Slots) {
  const db = await getDb();
  const [profile] = await db.query<Profile>(
    `with peers as (
       select id, lag(id) over by_submission as previous_id, lead(id) over by_submission as next_id,
              (row_number() over by_submission)::int as position, (count(*) over ())::int as total
       from applications where job_id = (select job_id from applications where id = $1)
       window by_submission as (order by submitted_at desc, id)
     )
     select a.job_id, c.email, a.phone, j.location, a.submitted_at, a.status, a.linkedin_url, a.portfolio_url, a.resume_mime,
            a.screening_state, latest.result, latest.is_mock, p.previous_id, p.next_id, p.position, p.total,
            ${stageFields}
     from applications a join candidates c on c.id = a.candidate_id
     join jobs j on j.id = a.job_id join peers p on p.id = a.id
     ${stageJoins}
     left join lateral (
       select result, is_mock from screenings where application_id = a.id order by id desc limit 1
     ) latest on true
     where a.id = $1`, [applicationId],
  );
  if (!profile) return null;
  const history = await db.query<{
    id: number;
    from_status: Status | null;
    to_status: Status;
    actor_name: string;
    reason: string | null;
    created_at: Date;
  }>(
    `select id, from_status, to_status, actor_name, reason, created_at
     from status_history where application_id = $1 order by id desc`, [applicationId],
  );

  return <>
    <Navigation profile={profile}/>
    <div className={s.portrait}><Avatar id={applicationId}/></div>
    <div className={s.contact}>
      <a className={s.email} href={`mailto:${encodeURIComponent(profile.email).replace("%40", "@")}`}>
        <Icon name="mail" size={16}/>{profile.email}
      </a>
      {profile.phone && <a className={s.email} href={`tel:${profile.phone.replace(/[^\d+]/g, "")}`}>
        <Icon name="phone" size={16}/>{profile.phone}
      </a>}
      <a className={s.jump} href="#application-review">Review<Icon name="down" size={14}/></a>
    </div>
    <div className={s.dashboard}>
      <div className={s.overview}>
        {screening}
        <Background profile={profile}/>
        <OnlineProfiles profile={profile}>{research}</OnlineProfiles>
        <details className={s.history}>
          <summary>
            Activity <span>{history.length}</span>
            {history.length > 0 && <small>Last update <LocalTime at={history[0].created_at} dateOnly/></small>}
            <Icon name="down" size={16}/>
          </summary>
          <ol aria-label="Status history">
            {history.map(entry => <li key={entry.id}>
              <strong>{entry.from_status && `${STATUS_LABELS[entry.from_status]} → `}{STATUS_LABELS[entry.to_status]}</strong>
              <span>{entry.actor_name} · <LocalTime at={entry.created_at}/></span>
              {entry.reason && <p>{entry.reason}</p>}
            </li>)}
          </ol>
          {!history.length && <p>No activity yet.</p>}
        </details>
      </div>
      <aside id="application-review" className={s.review} aria-label="Application review">
        <h2>Application review</h2>
        <div className={s.stage}>
          <StatusBadge status={boardStage(profile.status, profile.round)}/>
          <span>{profile.days} {profile.days === 1 ? "day" : "days"} in stage</span>
        </div>
        <p><Icon name="calendar" size={16}/><span>Submitted <LocalTime at={profile.submitted_at}/></span></p>
        <p><Icon name="pin" size={16}/>Role location · {profile.location}</p>
        <a className={s.resume} href={`/api/admin/resumes/${applicationId}`} target="_blank" rel="noopener noreferrer">
          <Icon name="post" size={16}/>View resume{profile.resume_mime !== "application/pdf" && " (Word file)"}
        </a>
        <StatusForm key={applicationId} applicationId={applicationId} status={profile.status}/>
      </aside>
    </div>
  </>;
}
