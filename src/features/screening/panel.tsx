import { MockLabel } from "@/components/panel";
import { LocalTime } from "@/features/dashboard/local-time";
import { getDb } from "@/lib/db";
import { researchNow, screenNow } from "./actions";
import { AutoRefresh } from "./auto-refresh";
import { experienceWarning } from "./experience";
import { isConfirmed, STUCK_AFTER_MINUTES, webUrl, type StoredResearch } from "./research";
import { RunButton } from "./run-button";
import { isOptional, MAIN_WORK, MISSING_REQUIREMENT_CAP, type Level } from "./rubric";
import type { StoredScreening } from "./score";
import s from "./screening.module.css";

interface Application {
  screening_state: "pending" | "running" | "done" | "failed";
  screening_error: string | null;
  stuck: boolean;
}
interface ScreeningRow {
  score: number;
  threshold: number;
  result: StoredScreening;
  is_mock: boolean;
  created_at: Date;
}
interface ResearchRow {
  result: StoredResearch;
  is_mock: boolean;
  stuck: boolean;
  created_at: Date;
}

const PLATFORMS = { linkedin: "LinkedIn", x: "X", github: "GitHub", portfolio: "Portfolio" };
const LEVEL_LABELS: Record<Level, string> = {
  strong: "Strong evidence",
  solid: "Solid evidence",
  partial: "Partly met",
  weak: "Only listed or implied",
  none: "No evidence",
};
const CONFIDENCE = {
  high: "High confidence",
  medium: "Medium confidence",
  low: "Not confirmed",
  no_match: "No match",
};

/** The first card on the candidate profile. The facts taken from the resume are in Background. */
export async function ScreeningPanel({ applicationId }: { applicationId: string }) {
  const db = await getDb();
  const [application] = await db.query<Application>(
    `select screening_state, screening_error,
            coalesce(screening_started_at < now() - interval '10 minutes', false) as stuck
     from applications where id = $1`,
    [applicationId],
  );
  const [screening] = await db.query<ScreeningRow>(
    `select score, threshold, result, is_mock, created_at from screenings
     where application_id = $1 order by id desc limit 1`,
    [applicationId],
  );
  if (!application) return null;
  return (
    <section className={s.card}>
      <h2>AI screening {screening?.is_mock && <MockLabel />}</h2>
      {screening ? (
        <Screening row={screening} />
      ) : (
        <NotScreened application={application} action={screenNow.bind(null, applicationId)} />
      )}
    </section>
  );
}

function NotScreened({ application, action }: { application: Application; action: () => Promise<void> }) {
  const { screening_state: state, screening_error: error, stuck } = application;
  const running = state === "running" && !stuck;
  return (
    <>
      {state === "failed" ? (
        <Problem title="Screening failed." detail={error} />
      ) : (
        <p className={s.text}>
          {running && "Screening is running. The score will appear here."}
          {state === "running" && stuck && "Screening stopped before it finished."}
          {state !== "running" && "Not screened yet."}
          {running && <AutoRefresh />}
        </p>
      )}
      {!running && state !== "done" && (
        <form action={action}>
          <RunButton label={state === "pending" ? "Screen now" : "Try again"} busy="Screening..." />
        </form>
      )}
    </>
  );
}

function Screening({ row }: { row: ScreeningRow }) {
  const { result, score, threshold } = row;
  const [low, high] = result.score_range ?? [score, score];
  // The separate ratings disagree about whether this candidate passes.
  const borderline = low < threshold && high >= threshold;
  const experience = result.experience && experienceWarning(result.experience);
  const missing = (result.requirements ?? []).filter(
    (r) => r.level === "none" && !isOptional(r.requirement) && r.requirement !== MAIN_WORK,
  );
  const passed = score >= threshold;
  return (
    <>
      <div className={s.score}>
        <strong>{score}</strong>
        <div>
          <b>{passed ? "Meets" : "Below"}</b> the shortlist threshold of {threshold}
          <div className={s.track} data-passed={passed} aria-hidden="true">
            <i style={{ width: `${score}%` }} />
            <u style={{ left: `${threshold}%` }} />
          </div>
        </div>
      </div>
      <p className={s.text}>{result.rationale}</p>
      {borderline && (
        <Warning>
          Borderline: separate ratings gave {low} to {high}, on both sides of the threshold. Read the resume yourself.
        </Warning>
      )}
      {missing.length > 0 && (
        <Warning>
          No evidence for a required item, so the score cannot go above {MISSING_REQUIREMENT_CAP}:{" "}
          {missing.map((r) => r.requirement.replace(/\.$/, "")).join("; ")}.
        </Warning>
      )}
      {experience && !row.is_mock && <Warning>{experience}</Warning>}
      {result.other_name && (
        <Warning>
          The resume shows the name “{result.other_name}”. This may be a changed name or the wrong file.
        </Warning>
      )}
      {result.addressed_to_ai && (
        <Warning>This resume contains text aimed at an AI screener. It was ignored. Read the resume yourself.</Warning>
      )}
      <div className={s.columns}>
        <div>
          <h3>Strengths</h3>
          <Bullets items={result.strengths} kind="strengths" />
        </div>
        <div>
          <h3>Gaps</h3>
          <Bullets items={result.gaps} kind="gaps" />
        </div>
      </div>
      {result.requirements && <Reasons requirements={result.requirements} />}
      <p className={s.note}>
        Scored <LocalTime at={row.created_at} />. AI advice only. A person makes every rejection and offer decision.
      </p>
    </>
  );
}

function Reasons({ requirements }: { requirements: NonNullable<StoredScreening["requirements"]> }) {
  const groups = [
    { title: "Required", items: requirements.filter((r) => !isOptional(r.requirement)) },
    { title: "Nice to have", items: requirements.filter((r) => isOptional(r.requirement)) },
  ];
  return (
    <details className={s.reasons}>
      <summary>How the score was reached</summary>
      {groups.map(({ title, items }) => items.length > 0 && (
        <div key={title}>
          <h3>{title}</h3>
          <ul>
            {items.map((r, i) => (
              <li key={i}>
                <span>{r.requirement.replace(/^nice to have:\s*/i, "").replace(/\.$/, "")}</span>
                <span className={s.level} data-level={r.level}>{LEVEL_LABELS[r.level]}</span>
                <p>
                  {r.reason}
                  {r.evidence.length > 0 && <span> Evidence: {r.evidence.join("; ")}.</span>}
                </p>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </details>
  );
}

/** What Claude found online. Shown under the links that the applicant gave. */
export async function ResearchPanel({ applicationId }: { applicationId: string }) {
  const db = await getDb();
  const [application] = await db.query<{ screened: boolean; status: string }>(
    `select status,
            exists (select 1 from screenings where application_id = a.id) as screened
     from applications a where id = $1`,
    [applicationId],
  );
  const [row] = await db.query<ResearchRow>(
    `select result, is_mock, created_at, created_at < now() - make_interval(mins => $2) as stuck
     from research_profiles where application_id = $1 order by id desc limit 1`,
    [applicationId, STUCK_AFTER_MINUTES],
  );
  const allowed = application?.screened && application.status !== "rejected";
  if (!row && !allowed) return null;
  const state = row?.result.state;
  const running = state === "running" && !row?.stuck;
  return (
    <div className={`${s.card} ${s.findings}`}>
      <h3>Online research {row?.is_mock && <MockLabel />}</h3>
      {!row && (
        <p className={s.text}>
          Not researched yet.{application?.status !== "shortlisted" && " This starts by itself when the candidate is shortlisted."}
        </p>
      )}
      {running && (
        <p role="status" className={s.text}>
          Checking LinkedIn, X, GitHub and portfolio pages. This can take a few minutes. <AutoRefresh />
        </p>
      )}
      {state === "running" && !running && <p className={s.text}>Research stopped before it finished.</p>}
      {state === "failed" && <Problem title="Research failed. The screening is not affected." detail={row?.result.error} />}
      {row && !state && <Findings row={row} />}
      {allowed && !running && (!row || state) && (
        <form action={researchNow.bind(null, applicationId)}>
          <RunButton label={row ? "Try again" : "Research now"} busy="Researching..." />
        </form>
      )}
    </div>
  );
}

function Findings({ row }: { row: ResearchRow }) {
  const { brief, profiles, discrepancies } = row.result;
  const confirmed = profiles.some(isConfirmed);
  return (
    <>
      <p className={s.text}>{brief}</p>
      <ul className={s.profiles}>
        {profiles.map((profile, i) => (
          <li key={i}>
            <header>
              {PLATFORMS[profile.platform]}
              <span className={s.level} data-level={profile.confidence}>{CONFIDENCE[profile.confidence]}</span>
              <Source url={profile.url} label="Open profile" />
            </header>
            <p>{profile.match_reason}</p>
            {profile.findings.length > 0 && <Bullets items={profile.findings} />}
          </li>
        ))}
      </ul>
      {(confirmed || discrepancies.length > 0) && <h3>Differences from the resume</h3>}
      {confirmed && !discrepancies.length && <p className={s.text}>None found.</p>}
      {discrepancies.length > 0 && (
        <ul className={s.conflicts}>
          {discrepancies.map((d, i) => (
            <li key={i} data-severity={d.severity}>
              <strong>{d.severity === "major" ? "Major" : "Minor"}</strong>: the resume says “{d.resume_says}”, online says
              “{d.online_says}”. <Source url={d.source_url} label="Source" />
            </li>
          ))}
        </ul>
      )}
      <p className={s.note}>
        Researched <LocalTime at={row.created_at} />
        {!confirmed && ". No profile was confirmed, so nothing could be compared with the resume"}.
      </p>
    </>
  );
}

function Warning({ children }: { children: React.ReactNode }) {
  return <p className={s.warning}>{children}</p>;
}

function Problem({ title, detail }: { title: string; detail?: string | null }) {
  return (
    <p className={s.problem}>
      <strong>{title}</strong> {detail}
    </p>
  );
}

function Bullets({ items, kind }: { items: string[]; kind?: "strengths" | "gaps" }) {
  if (!items.length) return <p className={s.note}>None found.</p>;
  return (
    <ul className={s.list} data-kind={kind}>
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  );
}

function Source({ url, label }: { url: string | null; label: string }) {
  const href = webUrl(url);
  if (!href) return null;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow">
      {label}
    </a>
  );
}
