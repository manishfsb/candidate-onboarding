import { MockLabel, Panel } from "@/components/panel";
import { getDb } from "@/lib/db";
import { researchNow, screenNow } from "./actions";
import { AutoRefresh } from "./auto-refresh";
import { experienceWarning } from "./experience";
import { STUCK_AFTER_MINUTES, webUrl, type StoredResearch } from "./research";
import { RunButton } from "./run-button";
import type { Level } from "./rubric";
import type { StoredScreening } from "./score";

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
  low: "Low confidence, not confirmed",
  no_match: "No match",
};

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
  const [research] = await db.query<ResearchRow>(
    `select result, is_mock, created_at, created_at < now() - make_interval(mins => $2) as stuck
     from research_profiles where application_id = $1 order by id desc limit 1`,
    [applicationId, STUCK_AFTER_MINUTES],
  );
  if (!application) return null;
  return (
    <Panel title="AI screening and research">
      {screening ? (
        <Screening row={screening} />
      ) : (
        <NotScreened application={application} action={screenNow.bind(null, applicationId)} />
      )}
      <Research row={research} screened={!!screening} action={researchNow.bind(null, applicationId)} />
    </Panel>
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
        <p>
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
  const claimOnly = result.experience?.calculated === null;
  return (
    <>
      <p>
        <strong className="text-lg">{score}</strong> / 100. Shortlist threshold: {threshold}.{" "}
        {row.is_mock && <MockLabel />} <When date={row.created_at} />
      </p>
      <p>{result.rationale}</p>
      {borderline && (
        <Warning>
          Borderline: separate ratings gave {low} to {high}, on both sides of the threshold. Read the resume yourself.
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
      <div className="grid gap-x-8 gap-y-2 sm:grid-cols-2">
        <List title="Strengths" items={result.strengths} />
        <List title="Gaps" items={result.gaps} />
        <List title="Achievements" items={result.achievements} />
        <List title="Past employers" items={result.employers} />
        <List title="Education" items={result.education} />
        <div>
          <h3 className="font-medium">Skills and experience</h3>
          <p>{claimOnly ? "Years not confirmed" : `${result.years_experience} years`}. {result.skills.join(", ")}</p>
        </div>
      </div>
      {result.requirements && (
        <div>
          <h3 className="font-medium">How the score was reached</h3>
          <ul className="list-disc pl-5">
            {result.requirements.map((r, i) => (
              <li key={i}>
                {r.requirement}: <strong>{LEVEL_LABELS[r.level]}</strong>. {r.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-stone-600">AI advice only. A person makes every rejection and offer decision.</p>
    </>
  );
}

function Research(props: { row?: ResearchRow; screened: boolean; action: () => Promise<void> }) {
  const { row, screened, action } = props;
  const state = row?.result.state;
  const running = state === "running" && !row?.stuck;
  if (!row && !screened) return null;
  return (
    <div className="space-y-2 pt-4">
      <h3 className="font-semibold">Online research</h3>
      {!row && <p>Not researched yet. This starts by itself when the candidate is shortlisted.</p>}
      {running && (
        <p role="status">
          Checking LinkedIn, X, GitHub and portfolio pages. This can take a few minutes. <AutoRefresh />
        </p>
      )}
      {state === "running" && !running && <p>Research stopped before it finished.</p>}
      {state === "failed" && <Problem title="Research failed. The screening is not affected." detail={row?.result.error} />}
      {row && !state && <Findings row={row} />}
      {screened && !running && (!row || state) && (
        <form action={action}>
          <RunButton label={row ? "Try again" : "Research now"} busy="Researching..." />
        </form>
      )}
    </div>
  );
}

function Findings({ row }: { row: ResearchRow }) {
  const { brief, profiles, discrepancies } = row.result;
  return (
    <>
      <p>
        {brief} {row.is_mock && <MockLabel />} <When date={row.created_at} />
      </p>
      <ul className="space-y-2">
        {profiles.map((profile, i) => (
          <li key={i}>
            <strong>{PLATFORMS[profile.platform]}</strong>: {CONFIDENCE[profile.confidence]}.{" "}
            <Source url={profile.url} label="Open profile" /> {profile.match_reason}
            <Bullets items={profile.findings} />
          </li>
        ))}
      </ul>
      <h4 className="font-medium">Differences between the resume and online profiles</h4>
      {discrepancies.length ? (
        <ul className="space-y-1">
          {discrepancies.map((d, i) => (
            <li key={i}>
              <strong>{d.severity === "major" ? "Major" : "Minor"}</strong>: the resume says “{d.resume_says}”, online says
              “{d.online_says}”. <Source url={d.source_url} label="Source" />
            </li>
          ))}
        </ul>
      ) : (
        <p>
          {profiles.some((p) => p.confidence === "high" || p.confidence === "medium")
            ? "None found."
            : "Not checked, because no profile was confirmed."}
        </p>
      )}
    </>
  );
}

function Warning({ children }: { children: React.ReactNode }) {
  return <p className="rounded bg-amber-50 p-2 text-amber-900">{children}</p>;
}

function Problem({ title, detail }: { title: string; detail?: string | null }) {
  return (
    <p className="rounded bg-red-50 p-2 text-red-900">
      <strong>{title}</strong> {detail}
    </p>
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <h3 className="font-medium">{title}</h3>
      {items.length ? <Bullets items={items} /> : <p>None found.</p>}
    </div>
  );
}

function Bullets({ items }: { items: string[] }) {
  if (!items.length) return null;
  return (
    <ul className="list-disc pl-5">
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
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="underline">
      {label}
    </a>
  );
}

function When({ date }: { date: Date }) {
  return <span className="text-stone-600">{date.toISOString().slice(0, 16).replace("T", " ")} UTC</span>;
}
