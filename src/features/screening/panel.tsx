import { MockLabel } from "@/components/panel";
import { Icon } from "@/features/dashboard/icons";
import { LocalTime } from "@/features/dashboard/local-time";
import { getDb } from "@/lib/db";
import { researchNow, screenNow } from "./actions";
import { AutoRefresh } from "./auto-refresh";
import { experienceWarning } from "./experience";
import { isConfirmed, STUCK_AFTER_MINUTES, webUrl, type StoredResearch } from "./research";
import { RunButton } from "./run-button";
import { heldAtCap, isOptional, MAIN_WORK, MISSING_REQUIREMENT_CAP, pointsLost, scoreOf, shortName, waysToPass, type Level } from "./rubric";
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
  strong: "Clearly shown",
  solid: "Shown",
  partial: "Partly shown",
  weak: "Only listed or implied",
  none: "Not on the resume",
};
/** Above this many missing items, a low score is not close. */
const CLOSE_ITEMS = 2;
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

type Requirement = NonNullable<StoredScreening["requirements"]>[number];
const nameOf = (r: Requirement) => (r.requirement === MAIN_WORK ? shortName(r.requirement) : r.label ?? shortName(r.requirement));

function Screening({ row }: { row: ScreeningRow }) {
  const { result, score, threshold } = row;
  const [low, high] = result.score_range ?? [score, score];
  // The separate ratings disagree about whether this candidate passes.
  const borderline = low < threshold && high >= threshold;
  const experience = result.experience && experienceWarning(result.experience);
  const ratings = result.requirements ?? [];
  const missing = ratings.filter((r) => r.level === "none" && !isOptional(r.requirement) && r.requirement !== MAIN_WORK);
  const passed = score >= threshold;
  return (
    <>
      <div className={s.score}>
        <strong>{score}</strong>
        <div>
          <b>{passed ? "Meets" : `${threshold - score} below`}</b> the threshold of {threshold}
          <div className={s.track} data-passed={passed} aria-hidden="true">
            <i style={{ width: `${score}%` }} />
            <u style={{ left: `${threshold}%` }} />
          </div>
        </div>
      </div>
      <p className={s.text}>{result.rationale}</p>
      {borderline && <Warning>Borderline: separate ratings gave {low} to {high}. Read the resume yourself.</Warning>}
      {heldAtCap(ratings) && (
        <Warning>
          Held at {MISSING_REQUIREMENT_CAP}, because the resume does not show: {missing.map(nameOf).join(", ")}.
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
      {ratings.length > 0 ? (
        <Ratings ratings={ratings} score={score} threshold={threshold} />
      ) : (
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
      )}
      <p className={s.note}>
        Scored <LocalTime at={row.created_at} />. AI advice only. A person decides.
      </p>
    </>
  );
}

/** Every requirement once, the ones that decided a low score first. Opening one shows the evidence. */
function Ratings({ ratings, score, threshold }: { ratings: Requirement[]; score: number; threshold: number }) {
  const passed = score >= threshold;
  const required = ratings.filter((r) => !isOptional(r.requirement));
  const extra = ratings.filter((r) => isOptional(r.requirement));
  const fits = (r: Requirement) => r.level === "strong" || r.level === "solid";
  const missing = (r: Requirement) => (r.level === "none" || r.level === "weak") && r.requirement !== MAIN_WORK;
  const shown = <Group title="Shown" items={required.filter(fits)} />;
  const nice = extra.length > 0 && (
    <details className={s.extra}>
      <summary>Nice to have: {extra.filter(fits).length} of {extra.length} shown</summary>
      <Rows items={extra} />
    </details>
  );
  if (passed) return <>{shown}<Group title="Weaker or missing" items={required.filter((r) => !fits(r))} />{nice}</>;

  // Older scores may follow other rules, and then the points would be wrong.
  const exact = scoreOf(ratings) === score;
  const lost = (r: Requirement) => pointsLost(r, ratings);
  const lowest = [...required].sort((a, b) => lost(b) - lost(a));
  const gaps = lowest.filter(missing);
  const ways = exact ? waysToPass(ratings, threshold) : null;
  const close = ways !== null && ways.count <= CLOSE_ITEMS;
  const need = ways && (ways.count === gaps.length ? (gaps.length === 1 ? "this" : `all ${gaps.length}`) : `any ${ways.count === 1 ? "one" : ways.count}`);
  return (
    <>
      <div className={close ? s.close : undefined}>
        <Group title={close ? "Worth asking" : "Missing from the resume"} items={gaps} lost={exact ? lost : undefined} reasons
          note={ways ? `${close ? "" : "Not close. "}Confirming ${need} would lift the score to ${threshold} or more.` : undefined} />
      </div>
      <Group title="Weaker points" items={lowest.filter((r) => !fits(r) && !missing(r))} lost={exact ? lost : undefined} reasons />
      {shown}
      {nice}
    </>
  );
}

interface RowsProps {
  items: Requirement[];
  /** Points taken off the score. */
  lost?: (r: Requirement) => number;
  /** Shows each reason without opening the row. */
  reasons?: boolean;
}

function Group({ title, note, ...rows }: RowsProps & { title: string; note?: string }) {
  if (!rows.items.length) return null;
  return (
    <div className={s.group}>
      <h3>{title} {note && <span>{note}</span>}</h3>
      <Rows {...rows} />
    </div>
  );
}

function Rows({ items, lost, reasons }: RowsProps) {
  return (
    <ul className={s.ratings}>
      {items.map((r, i) => {
        // The mark already says that nothing was found.
        const reason = reasons && r.level !== "none";
        return (
          <li key={i}>
            <details>
              <summary>
                <span className={s.mark} data-level={r.level} title={LEVEL_LABELS[r.level]}>
                  {(r.level === "strong" || r.level === "solid") && <Icon name="check" size={12} />}
                  {r.level === "none" && <Icon name="x" size={11} />}
                </span>
                <span>
                  <span className="sr-only">{LEVEL_LABELS[r.level]}: </span>
                  <span className={s.name}>{nameOf(r)}</span>
                </span>
                {lost && <span className={s.lost} title="Points taken off the score">−{Math.round(lost(r))}</span>}
                {reason && <span className={s.reason}>{r.note ?? r.reason}</span>}
              </summary>
              <div className={s.proof}>
                {(!reason || r.note) && <p>{r.reason}</p>}
                {r.requirement !== MAIN_WORK && <p><b>Asked for:</b> {r.requirement.replace(/^nice to have:\s*/i, "")}</p>}
                {r.evidence.length > 0 && <Bullets items={r.evidence} />}
              </div>
            </details>
          </li>
        );
      })}
    </ul>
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
  const found = profiles.filter((p) => p.confidence !== "no_match");
  const absent = profiles.filter((p) => p.confidence === "no_match");
  return (
    <>
      <p className={s.text}>{brief}</p>
      {discrepancies.length > 0 && (
        <>
          <h3 className={s.differs}>Differences from the resume</h3>
          <ul className={s.conflicts}>
            {discrepancies.map((d, i) => (
              <li key={i} data-severity={d.severity}>
                <strong>{d.severity === "major" ? "Major" : "Minor"}</strong>: the resume says “{d.resume_says}”, online says
                “{d.online_says}”. <Source url={d.source_url} label="Source" />
              </li>
            ))}
          </ul>
        </>
      )}
      <div className={s.profiles}>
        {found.map((profile, i) => (
          <details key={i} open={isConfirmed(profile)}>
            <summary>
              {PLATFORMS[profile.platform]}
              <span className={s.level} data-level={profile.confidence}>{CONFIDENCE[profile.confidence]}</span>
            </summary>
            <p>{profile.match_reason} <Source url={profile.url} label="Open profile" /></p>
            {profile.findings.length > 0 && <Bullets items={profile.findings} />}
          </details>
        ))}
        {absent.length > 0 && (
          <details>
            <summary>
              {absent.map((p) => PLATFORMS[p.platform]).join(", ")}
              <span className={s.level}>{CONFIDENCE.no_match}</span>
            </summary>
            {absent.map((p, i) => <p key={i}>{PLATFORMS[p.platform]}: {p.match_reason}</p>)}
          </details>
        )}
      </div>
      <p className={s.note}>Researched <LocalTime at={row.created_at} /></p>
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
