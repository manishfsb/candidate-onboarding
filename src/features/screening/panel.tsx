import { MockLabel } from "@/components/panel";
import page from "@/features/dashboard/dashboard.module.css";
import { Icon } from "@/features/dashboard/icons";
import { LocalTime } from "@/features/dashboard/local-time";
import { Overlay } from "@/features/dashboard/overlay";
import { getDb } from "@/lib/db";
import { emailHider } from "@/lib/hide-emails";
import { OUT, type Status } from "@/lib/status";
import { githubNow, researchNow, screenNow } from "./actions";
import { AutoRefresh } from "./auto-refresh";
import { experienceWarning } from "./experience";
import { addedAccount, canReadGithub, isConfirmed, resumeBrief, STUCK_AFTER_MINUTES, webUrl, type StoredResearch } from "./research";
import { GithubProblems, GithubProjects } from "./github-projects";
import { RunButton } from "./run-button";
import { readSharedWork, type SharedWork } from "./shared-work";
import { heldAtCap, isOptional, MAIN_WORK, MISSING_REQUIREMENT_CAP, pointsLost, scoreOf, shortName, waysToPass, type Level } from "./rubric";
import { NO_SUMMARY, type StoredScreening } from "./score";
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
const withoutEmails = emailHider([]);
/** Above this many missing items, a low score is not close. */
const CLOSE_ITEMS = 2;
/** Shown with the Screened and Shortlisted stages. The facts taken from the resume are in Background, under Applied. */
export async function ScreeningPanel({ applicationId, readOnly }: { applicationId: string; /** For an interviewer, who cannot start a screening. */ readOnly?: boolean }) {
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
  const [research] = await db.query<{ result: StoredResearch }>(
    "select result from research_profiles where application_id = $1 order by id desc limit 1", [applicationId]);
  return (
    <section className={s.card}>
      <h2>AI résumé screening {screening?.is_mock && <MockLabel />}</h2>
      {screening ? (
        <Screening row={screening} brief={resumeBrief(research?.result)} />
      ) : (
        <NotScreened application={application} action={readOnly ? undefined : screenNow.bind(null, applicationId)} />
      )}
    </section>
  );
}

function NotScreened({ application, action }: { application: Application; action?: () => Promise<void> }) {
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
      {action && !running && state !== "done" && (
        <form action={action}>
          <RunButton label={state === "pending" ? "Screen now" : "Try again"} busy="Screening..." />
        </form>
      )}
    </>
  );
}

type Requirement = NonNullable<StoredScreening["requirements"]>[number];
const nameOf = (r: Requirement) => (r.requirement === MAIN_WORK ? shortName(r.requirement) : r.label ?? shortName(r.requirement));

function Screening({ row, brief }: { row: ScreeningRow; brief: string | null }) {
  const { result, score, threshold } = row;
  const [low, high] = result.score_range ?? [score, score];
  // The separate ratings disagree about whether this candidate passes.
  const borderline = low < threshold && high >= threshold;
  const experience = result.experience && experienceWarning(result.experience);
  const ratings = result.requirements ?? [];
  const missing = ratings.filter((r) => r.level === "none" && !isOptional(r.requirement) && r.requirement !== MAIN_WORK);
  return (
    <>
      {brief && <p className={s.text}>{brief}</p>}
      <ScoreBlocks score={score} threshold={threshold} />
      {(!brief || result.rationale === NO_SUMMARY) && <p className={s.text}>{result.rationale}</p>}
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
      {result.hidden_text && (
        <div className={s.warning}>
          This resume contains text that a reader cannot see. It {result.hidden_text.removed ? "was left out of the score" : "may have counted toward the score"}. Read the resume yourself.
          {result.hidden_text.quotes.length > 0 && (
            <details>
              <summary>Show the hidden text</summary>
              {result.hidden_text.quotes.map((quote) => <p key={quote}>“{withoutEmails(quote)}”</p>)}
            </details>
          )}
        </div>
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

/** Ten blocks of ten points each, filled up to the score, with a flag at the threshold. */
export function ScoreBlocks({ score, threshold }: { score: number; threshold: number }) {
  const passed = score >= threshold;
  const words = `${score} of 100. ${passed ? "Meets" : `${threshold - score} below`} the threshold of ${threshold}.`;
  return (
    <div className={s.score} data-passed={passed} role="img" aria-label={words} title={words}>
      <strong>{score}</strong>
      <div>
        <div className={s.blocks}>
          {Array.from({ length: 10 }, (_, n) => {
            const filled = Math.max(0, Math.min(10, score - n * 10)) * 10;
            return <i key={n} data-start={(n > 0 && n * 10 === threshold) || undefined} style={{ "--filled": `${filled}%` } as React.CSSProperties} />;
          })}
        </div>
        {/* Near the right edge the number goes on the other side of the flag, so that it stays inside. */}
        <span className={s.flag} data-end={threshold > 90 || undefined} style={{ "--at": `${threshold}%` } as React.CSSProperties}>
          <Icon name="flag" size={13} />{threshold}
        </span>
      </div>
      <Icon name={passed ? "passed" : "below"} size={24} />
    </div>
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
    <Group title="Nice to have" note={`${extra.filter(fits).length} of ${extra.length} shown`} items={extra} />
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

const differencesOf = ({ result }: ResearchRow) => result.invented?.differences ?? result.discrepancies;
/** A plain mock looked at nothing. Invented profiles play a search that found something or nothing. */
const notSearched = ({ is_mock, result }: ResearchRow) => is_mock && !result.invented;

type State = "none" | "running" | "stopped" | "failed" | "done";

/** What the icon shows in its corner, and says when someone points at it. */
function summary(state: State, row: ResearchRow | undefined): { text: string; badge?: React.ReactNode; tone?: "good" | "bad" | "ask" } {
  if (state === "none") return { text: "Not researched yet" };
  if (state === "running") return { text: "Running", badge: <Icon name="hourglass" size={9} /> };
  if (state !== "done") return { text: state === "failed" ? "Failed. Open to try again" : "Stopped. Open to try again", badge: "!", tone: "bad" };
  const { profiles } = row!.result;
  const differences = differencesOf(row!).length;
  if (differences) return { text: `${differences} ${differences === 1 ? "difference" : "differences"} from the resume`, badge: differences, tone: "ask" };
  const found = profiles.filter(isConfirmed).map((profile) => PLATFORMS[profile.platform]);
  if (found.length) return { text: `Found on ${new Intl.ListFormat("en").format(found)}`, badge: <Icon name="check" size={9} />, tone: "good" };
  return { text: notSearched(row!) ? "No search was run" : "Nothing confirmed online", badge: "–" };
}

/** One icon next to the résumé. It opens only what was found online. The brief about the resume is in the screening section. */
export async function ResearchPanel({ applicationId }: { applicationId: string }) {
  const db = await getDb();
  const [application] = await db.query<{ screened: boolean; status: string; shared_work: unknown }>(
    `select status, shared_work,
            exists (select 1 from screenings where application_id = a.id) as screened
     from applications a where id = $1`,
    [applicationId],
  );
  const [row] = await db.query<ResearchRow>(
    `select result, is_mock, created_at, created_at < now() - make_interval(mins => $2) as stuck
     from research_profiles where application_id = $1 order by id desc limit 1`,
    [applicationId, STUCK_AFTER_MINUTES],
  );
  const allowed = application?.screened && !OUT.includes(application.status as Status);
  const shared = readSharedWork(application?.shared_work);
  if (!row && !allowed && !shared) return null;
  const saved = row?.result.state;
  const state: State = !row ? "none" : saved === "failed" ? "failed" : saved !== "running" ? "done" : row.stuck ? "stopped" : "running";
  const { text, badge, tone } = summary(state, row);
  return (
    <Overlay
      key={applicationId}
      name="research"
      label="Online research"
      describedBy="research-status"
      title={<>Online research {row?.is_mock && <MockLabel />}</>}
      line={row?.result.invented ? "Invented for the demo. None of it is real." : `${shared ? "Confirmed online, or shared by the candidate" : "Only what was confirmed online"}. It never changes the score.`}
      button={
        <>
          <span className={page.mark}>
            <Icon name="search" />
            {badge !== undefined && <i className={`${page.check} ${s.badge}`} data-tone={row?.is_mock ? undefined : tone} aria-hidden="true">{badge}</i>}
          </span>
          <span className={page.tooltip} id="research-status" role="tooltip">
            Online research<small>{text}</small>{shared && <small>The candidate shared their work</small>}{row?.is_mock && <small>Mocked</small>}
          </span>
        </>
      }
    >
      <div className={s.findings}>
        {shared && <FromCandidate work={shared} />}
        {state === "none" && (
          <p>Not researched yet.{application?.status !== "shortlisted" && " This starts by itself when the candidate is shortlisted."}</p>
        )}
        {state === "running" && (
          <p role="status">Checking LinkedIn, X, GitHub and portfolio pages. This can take a few minutes. <AutoRefresh /></p>
        )}
        {state === "stopped" && <p>Research stopped before it finished.</p>}
        {state === "failed" && <Problem title="Research failed. The screening is not affected." detail={row?.result.error} />}
        {state === "done" && <Findings row={row!} />}
        {allowed && state === "done" && !row!.is_mock && (canReadGithub(row!.result) || addedAccount(row!.result, shared?.links)) && (
          <form action={githubNow.bind(null, applicationId)}>
            <RunButton icon={<Icon name="github" size={16} />} label={row!.result.github ? "Read GitHub again" : "Read GitHub projects"} busy="Reading GitHub..." />
          </form>
        )}
        {allowed && state !== "running" && state !== "done" && (
          <form action={researchNow.bind(null, applicationId)}>
            <RunButton label={row ? "Try again" : "Research now"} busy="Researching..." />
          </form>
        )}
      </div>
    </Overlay>
  );
}

function PlatformMark({ platform }: { platform: keyof typeof PLATFORMS }) {
  return (
    <span className={s.platform} data-platform={platform} title={PLATFORMS[platform]}>
      {platform === "linkedin" ? <span aria-hidden="true">in</span> : <Icon name={({ x: "xLogo", github: "github", portfolio: "globe" } as const)[platform]} size={16} />}
    </span>
  );
}

function Findings({ row }: { row: ResearchRow }) {
  const { profiles, github, invented } = row.result;
  const discrepancies = differencesOf(row);
  const confirmed = profiles.filter(isConfirmed);
  const others = profiles.filter((profile) => !isConfirmed(profile));
  return (
    <>
      {!confirmed.length && (
        <p>{notSearched(row) ? "No search was run." : "Nothing confirmed online. That is normal, and the score is not affected."}</p>
      )}
      {discrepancies.length > 0 && (
        <>
          <h3>Worth asking about</h3>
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
      {confirmed.map((profile, i) => (
        <section key={i} className={s.found}>
          <h3>
            <PlatformMark platform={profile.platform} />{PLATFORMS[profile.platform]}
            {!invented && <span className={s.confidence}>{profile.confidence === "high" ? "High" : "Medium"} confidence</span>}
            <Source url={profile.url} label="Open profile" />
          </h3>
          {!invented && <p className={s.why}>{profile.match_reason}</p>}
          {profile.sections?.experience === "not_visible" && <p className={s.why}>Their jobs are not public there, so they were not compared.</p>}
          {(profile.platform !== "github" || !github?.projects.length) && profile.findings.length > 0 && <Bullets items={profile.findings} />}
          {profile.platform === "github" && github && <GithubProjects report={github} />}
        </section>
      ))}
      {github && <GithubProblems report={github} />}
      {!notSearched(row) && (["low", "no_match"] as const).map((confidence) => {
        const same = others.filter((profile) => profile.confidence === confidence);
        return same.length > 0 && (
          <p key={confidence} className={s.nothing}>
            {same.map(({ platform }) => <PlatformMark key={platform} platform={platform} />)}
            <span className="sr-only">{new Intl.ListFormat("en").format(same.map(({ platform }) => PLATFORMS[platform]))}: </span>
            {confidence === "low" ? "Not confirmed as theirs" : "Nothing public found"}
          </p>
        );
      })}
      <p className={s.note}><LocalTime at={row.created_at} /></p>
    </>
  );
}

/** In the candidate's own words. Nobody has checked it, and Claude has not read the note. */
function FromCandidate({ work }: { work: SharedWork }) {
  const hide = emailHider([]);
  return (
    <section className={s.shared}>
      <h3><Icon name="user" size={16} />From the candidate</h3>
      {work.note && <blockquote>{hide(work.note)}</blockquote>}
      {work.links.map((link) => <p key={link}><Source url={link} label={hide(link.replace(/^https?:\/\/(www\.)?|\/$/g, ""))} /></p>)}
      <p className={s.note}><LocalTime at={new Date(work.at)} /></p>
    </section>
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
