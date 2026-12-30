import Link from "next/link";
import { MockLabel } from "@/components/panel";
import { claimedYears } from "@/features/screening/experience";
import { PlatformFindings } from "@/features/screening/online-findings";
import { isConfirmed, type StoredResearch } from "@/features/screening/research";
import type { OfferParts } from "@/features/offer/panel";
import type { SchedulingParts } from "@/features/scheduling/panel";
import { relevantSkills, StoredScreening } from "@/features/screening/score";
import { ResearchResult, ScreeningResult } from "@/lib/contracts";
import { getDb } from "@/lib/db";
import { emailHider } from "@/lib/hide-emails";
import { findProfile } from "@/lib/profile-links";
import type { Status } from "@/lib/status";
import { stageFields, stageJoins } from "./candidates";
import { HiringStages, type StageContent } from "./hiring-stages";
import { buildHiringTimeline, currentIndex, type HistoryEntry, type Round, type StageVisit } from "./hiring-timeline";
import { Avatar, Icon } from "./icons";
import { ResumeButton } from "./resume-button";
import { boardStage, profileStages } from "./stages";
import { StatusForm } from "./status-form";
import { buildTimeline, totalLength } from "./timeline";
import { TimelineList } from "./timeline-list";
import s from "./dashboard.module.css";
import { callLink } from "./phone";
import stageStyles from "./hiring-stages.module.css";

interface Profile {
  job_id: string;
  email: string;
  phone: string | null;
  location: string;
  submitted_at: Date;
  applied_days: number;
  status: Status;
  days: number;
  round: number | null;
  cleared: boolean;
  cleared_at: Date | null;
  linkedin_url: string;
  portfolio_url: string | null;
  research: unknown;
  resume_mime: string;
  screening_state: "pending" | "running" | "failed" | "done";
  result: unknown;
  is_mock: boolean | null;
  scored_at: Date | null;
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

/** The skills that matter for this job first, then the others in grey. */
function Skills({ all, relevant }: { all: string[]; relevant: string[] | null }) {
  const tags = (skills: string[]) => <div className={s.skills}>{skills.map((skill, index) => <span key={index}>{skill}</span>)}</div>;
  if (!all.length) return "Not provided";
  if (!relevant) return tags(all);
  const others = all.filter(skill => !relevant.includes(skill));
  return <>
    {relevant.length ? tags(relevant) : "None that match this job"}
    {others.length > 0 && <div className={s.others}>{tags(others)}</div>}
  </>;
}

/** The score uses all of them. */
const MAX_HIGHLIGHTS = 5;

type Resume = Pick<Profile, "screening_state" | "result" | "is_mock" | "scored_at">;

/** Background, skills and highlights alone, for a page without the rest of the profile. */
export async function BackgroundPanel({ applicationId }: { applicationId: string }) {
  const [profile] = await (await getDb()).query<Resume>(
    `select a.screening_state, latest.result, latest.is_mock, latest.scored_at from applications a
     left join lateral (select result, is_mock, created_at as scored_at from screenings where application_id = a.id order by id desc limit 1) latest on true
     where a.id = $1`, [applicationId]);
  return profile ? <Background profile={profile}/> : null;
}

function Background({ profile }: { profile: Resume }) {
  const result = profile.screening_state === "done" ? ScreeningResult.safeParse(profile.result).data : undefined;
  const pending = profile.screening_state === "pending" || profile.screening_state === "running";
  const experience = StoredScreening.shape.experience.safeParse((profile.result as { experience?: unknown } | null)?.experience).data;
  // The number is the candidate's own claim when no job has usable dates.
  const confirmed = experience?.calculated !== null;
  const claim = confirmed ? claimedYears(experience) : null;
  // Older screenings list employers only.
  const roles = StoredScreening.shape.roles.safeParse((profile.result as { roles?: unknown } | null)?.roles).data
    ?? result?.employers.map(employer => ({ employer, title: "", dates: null })) ?? [];
  // A current job is counted up to the screening, so the jobs, their total and the score agree.
  const scoredAt = profile.scored_at ?? new Date();
  const total = totalLength(roles, experience?.calculated, scoredAt);
  return <section className={s.background}>
    <h2>Background {result && profile.is_mock && <MockLabel/>}
      {result && <span className={s.total}><Icon name="job" size={14}/>
        {total?.text ?? (confirmed ? `${result.years_experience} ${result.years_experience === 1 ? "year" : "years"}` : "Years not confirmed")}
        {total?.overlap && <span title="Some jobs ran at the same time, so they add up to more than the total.">· overlaps counted once</span>}
        {claim !== null && <span title="The first number is added up from the job dates. The second is what the resume says.">· resume says {claim}</span>}
      </span>}
    </h2>
    {result && <TimelineList items={buildTimeline(roles, result.education, scoredAt)}/>}
    {result && !result.education.length && <p className={s.missing}>No education on the resume.</p>}
    {result ? <dl>
      <div>
        <dt><Icon name="layers" size={16}/>Skills</dt>
        <dd><Skills all={result.skills} relevant={relevantSkills(StoredScreening.safeParse(profile.result).data ?? result)}/></dd>
      </div>
    </dl> : <p className={s.missing}>{pending
      ? "Experience, education and skills will appear after screening."
      : "Background details are unavailable for this application."}</p>}
    {result && result.achievements.length > 0 && <div className={s.highlights}>
      <h3><Icon name="spark" size={16}/>Highlights</h3>
      <ul>{result.achievements.slice(0, MAX_HIGHLIGHTS).map((text, index) => <li key={index}>{text}</li>)}</ul>
    </div>}
  </section>;
}

function webLink(value: string | null) {
  if (!value || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.username || url.password || !["https:", "http:"].includes(url.protocol)) return null;
  return url;
}

const samePage = (a: URL, b: URL | null) => {
  // A link to one project on GitHub is a link to the account that has it.
  const path = (url: URL) => /(^|\.)github\.com$/.test(url.hostname) ? url.pathname.split("/").slice(0, 2).join("/") : url.pathname;
  const key = (url: URL) => `${url.hostname.replace(/^www\./, "")}${path(url).replace(/\/+$/, "")}`.toLowerCase();
  return b !== null && key(a) === key(b);
};

/** What a LinkedIn section says next to the resume. */
const SECTIONS = { agrees: "✓", differs: "differs", not_visible: "hidden" };

/** The candidate's profiles. Each icon also says what online research found out about it. */
function ContactLinks({ profile, applicationId, screenedAt }: {
  profile: Profile; applicationId: string; screenedAt: { name: string; target: string };
}) {
  const linkedin = webLink(profile.linkedin_url);
  const portfolio = webLink(profile.portfolio_url);
  const isGithub = (url: URL) => /(^|\.)github\.com$/.test(url.hostname);
  const isLinkedin = (url: URL) => /(^|\.)linkedin\.com$/.test(url.hostname);
  const isX = (url: URL) => /^(www\.)?(x|twitter)\.com$/.test(url.hostname);
  const resumeLinks = StoredScreening.safeParse(profile.result).data?.links ?? [];
  // Keeps the parts that only this phase saves, such as the GitHub projects.
  const saved = ResearchResult.safeParse(profile.research).success ? profile.research as StoredResearch : undefined;
  // Invented profiles are for the demo. They have no link, and are never shown as confirmed.
  const invented = Boolean(saved?.invented);
  const researched = saved?.profiles;
  const sources = [
    { name: "Website", platform: "portfolio", submitted: portfolio, accepts: (url: URL) => !isGithub(url) && !isLinkedin(url) && !isX(url) },
    { name: "LinkedIn", platform: "linkedin", submitted: linkedin, accepts: isLinkedin },
    { name: "X", platform: "x", submitted: portfolio, accepts: isX },
    { name: "GitHub", platform: "github", submitted: portfolio, accepts: isGithub },
  ] as const;
  return <div className={s.contact} role="group" aria-label="Candidate contact links">
    <a className={s.email} href={`mailto:${encodeURIComponent(profile.email).replace("%40", "@")}`}>
      <Icon name="mail"/>Email
    </a>
    {/* Private details stay behind their buttons. */}
    {profile.phone && <a href={callLink(profile.phone)}><Icon name="phone"/>Call</a>}
    <ResumeButton key={applicationId} applicationId={applicationId} isPdf={profile.resume_mime === "application/pdf"} stage={screenedAt}/>
    {sources.map(({ name, platform, submitted, accepts }) => {
      const results = researched?.filter(item => item.platform === platform) ?? [];
      const match = results.find(isConfirmed);
      const matched = webLink(match?.url ?? null);
      const provided = submitted && accepts(submitted) ? submitted : null;
      // A website on the resume may belong to an employer, so only profiles are taken from there.
      const onResume = platform === "portfolio" ? null : webLink(findProfile(platform, resumeLinks));
      const named = provided ?? onResume;
      // The icon opens the page that its findings are about.
      const other = named && matched && !samePage(named, matched) ? named : null;
      const url = other || !named ? (matched && accepts(matched) ? matched : named) : named;
      const confirmed = match && url && !other && samePage(url, matched);
      const result = match ?? results[0];
      const status = invented && result ? result.confidence === "no_match" ? "Mocked · Nothing found" : "Mocked · None of it is real"
        : confirmed ? `Confirmed · ${match.confidence} confidence`
        : match && url ? "Research confirmed another page than the candidate gave"
        : result && (url || result.confidence === "low") ? "Not confirmed"
        : result ? "Nothing public found" : url ? "Not checked yet" : "Not provided";
      const tooltip = `contact-${platform}`;
      const label = <>
        <span className={s.mark}>
          {platform === "portfolio" && <Icon name="globe"/>}
          {platform === "linkedin" && <span aria-hidden="true" className={s.linkedin}>in</span>}
          {platform === "x" && <Icon name="xLogo" size={16}/>}
          {platform === "github" && <Icon name="github" size={20}/>}
          {url && result && !invented && <i className={s.check} data-confirmed={!!confirmed} aria-hidden="true">
            {confirmed ? <Icon name="check" size={9}/> : "?"}
          </i>}
        </span>
        {platform === "portfolio" && <span className={s.website}>Website</span>}
        <span className={s.tooltip} id={tooltip} role="tooltip">
          {name}<small>{status}</small>
          {url && <small>{url.hostname.replace(/^www\./, "")} · {other ? "found online" : provided ? "from the candidate" : onResume ? "on the resume" : "found online"}</small>}
          {other && <small>{provided ? "The candidate gave" : "The resume names"} {emailHider([])(`${other.hostname.replace(/^www\./, "")}${other.pathname.replace(/\/$/, "")}`)}</small>}
          {result?.sections && <small>Experience {SECTIONS[result.sections.experience]} · Education {SECTIONS[result.sections.education]}</small>}
          {result && !invented && <small>{emailHider([])(result.match_reason)}</small>}
          {saved && <PlatformFindings platform={platform} result={saved}/>}
        </span>
      </>;
      return url
        ? <a key={name} href={url.href} target="_blank" rel="noopener noreferrer"
            aria-label={name} aria-describedby={tooltip}>{label}</a>
        : <span key={name} role="link" aria-disabled="true" tabIndex={0}
            aria-label={`${name} unavailable`} aria-describedby={tooltip}>{label}</span>;
    })}
  </div>;
}

/** The parts of the profile that belong to each stage, in the order of the visits. */
function stageContents(visits: StageVisit[], profile: Profile, unbooked: boolean, { screening, interviews, summary, scheduling, offer, onboarding }: Omit<Slots, "applicationId">): StageContent[] {
  const current = currentIndex(visits);
  // A first interview that is being arranged has its own stage above the current one. Otherwise the current one arranges it.
  const arranging = visits[0].upcoming ? 0 : current;
  const wasScreened = visits.some(({ stage }) => stage === "screened" || stage === "shortlisted");
  // Messages about a round belong to its latest visit. A first interview that was never booked has no stage of its own.
  const homes = new Map(Object.keys(scheduling?.past ?? {}).map(Number).map(round => {
    const own = visits.findIndex(visit => visit.round === round);
    return [round, own >= 0 ? own : Math.max(0, visits.findIndex(({ stage }) => stage === "shortlisted"))];
  }));
  const ownOf = ({ stage, round }: StageVisit, index: number) => {
    const isLatest = index <= current;
    if (round !== undefined) return interviews?.[round] ?? (isLatest && scheduling?.now ? null
      : <p className={stageStyles.empty}>{isLatest ? "This interview is not booked yet." : "No feedback was recorded for this interview."}</p>);
    // Someone can reach a stage twice. The latest visit has the letter.
    if (index !== visits.findIndex(visit => visit.stage === stage)) return null;
    if (stage === "offer") return offer?.sent || (index === current && offer?.draft);
    if (stage === "offer_signed") return offer?.signed;
    if (stage === "onboarding" || stage === "onboarded") return onboarding;
    return null;
  };
  const held = visits.filter(({ round, upcoming }) => round !== undefined && !upcoming); // the latest one first
  const lastRound = visits.indexOf(held.find(({ round }) => round === summary?.round) ?? held[0]);
  return visits.map((visit, index) => {
    const letter = index === current && visit.stage !== "offer" && offer?.draft;
    const own = ownOf(visit, index);
    const now = index === arranging && scheduling?.now;
    const past = [...homes].filter(([, home]) => home === index).map(([round]) => scheduling!.past[round]);
    return {
      // Until a time is booked, arranging it matters more than the questions.
      own: (own || now || past.length > 0) && <>{unbooked && now}{own}{!unbooked && now}{past}</>,
      // Until there is a stage for the screening, its progress and its errors belong to Applied.
      cards: visit.stage === "applied" ? <>{!wasScreened && screening}<Background profile={profile}/></>
        : visit.stage === "screened" || visit.stage === "shortlisted" ? screening
        // Every interview is finished, but not everyone said a strong yes, so there is no Offer stage yet.
        : (summary && index === lastRound) || letter ? <>{index === lastRound && summary?.card}{letter && <section><h2>Offer letter</h2>{letter}</section>}</> : undefined,
    };
  });
}

interface Slots {
  applicationId: string;
  /** Phase 2B's score and explanation. */
  screening?: React.ReactNode;
  /** Phase 4's feedback and notes for each interview round. */
  interviews?: Record<number, React.ReactNode>;
  /** Phase 4's comparison of all finished rounds, for the stage of the latest one. */
  summary?: { round: number; card: React.ReactNode } | null;
  /** Phase 3's controls for the current stage, and the messages about earlier rounds. */
  scheduling?: SchedulingParts;
  /** Phase 5's letter: being written, sent and signed. */
  offer?: OfferParts;
  /** Phase 6's progress and checks. */
  onboarding?: React.ReactNode;
}

export async function ProfilePanel({ applicationId, screening, interviews, summary, scheduling, offer, onboarding }: Slots) {
  const db = await getDb();
  const [profile] = await db.query<Profile>(
    `with peers as (
       select id, lag(id) over by_submission as previous_id, lead(id) over by_submission as next_id,
              (row_number() over by_submission)::int as position, (count(*) over ())::int as total
       from applications where job_id = (select job_id from applications where id = $1)
       window by_submission as (order by submitted_at desc, id)
     )
     select a.job_id, c.email, a.phone, j.location, a.submitted_at, a.status, a.linkedin_url, a.portfolio_url, a.resume_mime,
            greatest(0, floor(extract(epoch from (now() - a.submitted_at)) / 86400))::int as applied_days,
            (select case when (not is_mock or result ? 'invented') and result->>'state' is null then result end
             from research_profiles where application_id = a.id order by id desc limit 1) as research,
            a.screening_state, latest.result, latest.is_mock, latest.scored_at, p.previous_id, p.next_id, p.position, p.total,
            won.at as cleared_at,
            ${stageFields}
     from applications a join candidates c on c.id = a.candidate_id
     join jobs j on j.id = a.job_id join peers p on p.id = a.id
     ${stageJoins}
     left join lateral (
       select result, is_mock, created_at as scored_at from screenings where application_id = a.id order by id desc limit 1
     ) latest on true
     where a.id = $1`, [applicationId],
  );
  if (!profile) return null;
  const [history, rounds] = await Promise.all([
    db.query<HistoryEntry>(
      `select from_status, to_status, actor_type, actor_name, reason, created_at
       from status_history where application_id = $1 order by id`, [applicationId],
    ),
    db.query<Round>("select round, status, created_at from interviews where application_id = $1", [applicationId]),
  ]);
  const visits = buildHiringTimeline({
    history, rounds, submitted: profile.submitted_at, onboarding: Boolean(onboarding),
    current: {
      status: profile.status, stage: boardStage(profile.status, profile.round, profile.cleared),
      days: profile.days, clearedAt: profile.cleared_at,
    },
  });

  // Until there is a stage for the screening, it is under Applied, the oldest one.
  const screened = visits.findIndex(({ stage }) => stage === "screened" || stage === "shortlisted");
  const holder = screened < 0 ? visits.length - 1 : screened;

  return <>
    <Navigation profile={profile}/>
    <div className={s.portrait}><Avatar id={applicationId}/></div>
    <time className={s.applied} dateTime={profile.submitted_at.toISOString()}>
      <Icon name="clock" size={14}/>Applied {profile.applied_days === 0
        ? "less than a day ago" : `${profile.applied_days} ${profile.applied_days === 1 ? "day" : "days"} ago`}
    </time>
    <ContactLinks profile={profile} applicationId={applicationId}
      screenedAt={{ name: profileStages[visits[holder].stage], target: `stage-${visits.length - holder}` }}/>
    <StatusForm key={applicationId} applicationId={applicationId} status={profile.status}/>
    <HiringStages key={`stages-${applicationId}`} visits={visits}
      contents={stageContents(visits, profile, rounds.some(({ status }) => status.startsWith("awaiting")), { screening, interviews, summary, scheduling, offer, onboarding })}/>
  </>;
}
