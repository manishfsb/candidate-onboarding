import { cache } from "react";
import { MockLabel, Panel } from "@/components/panel";
import { Icon, type IconName } from "@/features/dashboard/icons";
import { LocalTime } from "@/features/dashboard/local-time";
import { startNow } from "@/features/scheduling/actions";
import { interviewType } from "@/features/scheduling/store";
import { AutoRefresh } from "@/features/screening/auto-refresh";
import { RunButton } from "@/features/screening/run-button";
import { isLive } from "@/lib/config";
import { getDb } from "@/lib/db";
import { markFinished, pasteTranscript, recordingFor, retry, scheduleExtra, useSample as loadSampleNotes } from "./actions";
import { pointsByStage, readLabel, stageName, type PointSource, type SourceKind, type StagePoints } from "./by-stage";
import { limits, purposeOf } from "./config";
import { canRecord } from "./notes";
import { AnswerMark, AnswerPill, Chat, countEvidence, Evidence, Face, Flags, GuideList, Original, Overview, ReviewView } from "./parts";
import { givenUp, type StepName } from "./steps";
import { backgroundOf, hasEnded, isLate, isSampleReview, jobOf, roundsOf, topicsOf, unbookedOf, type Job, type Round } from "./store";
import { actionLabel, plainDisagreements, whyPaused, withoutIds, type Disagreement, type SuggestedAction, type Summary } from "./summary";
import { Glyph } from "./symbols";
import { Wide } from "./wide";
import s from "./interview.module.css";

/** Read once per page, because the summary and the hiring stages both need it. */
const roundsFor = cache(async (applicationId: string) => roundsOf(await getDb(), applicationId));

const unbookedFor = cache(async (applicationId: string) => unbookedOf(await getDb(), applicationId));

/** The plan, the notes and the feedback of each round, shown when its hiring stage is chosen. Before the booking there are only the questions. */
export async function roundCards(applicationId: string): Promise<Record<number, React.ReactNode>> {
  const [rounds, next] = await Promise.all([roundsFor(applicationId), unbookedFor(applicationId)]);
  if (!rounds.length && !next) return {};
  const job = await jobOf(await getDb(), applicationId);
  return Object.fromEntries([...rounds, ...(next ? [next] : [])].map((round) => [round.i.round,
    <div key={round.i.id} className={`${s.panel} ${s.stage}`}>
      {round === next ? <NextRound round={round} job={job} /> : <RoundCard round={round} job={job} />}
    </div>]));
}

/** Below the scheduling, which names the interviewer. They get the questions with the booking and can change them then. */
function NextRound({ round, job }: { round: Round; job: Job }) {
  const { i, guide, steps } = round;
  return (
    <article className={s.next}>
      <h3><Glyph name="ask" size={18} />Suggested questions {guide?.is_mock && <MockLabel />}</h3>
      <p className={s.sub}>{purposeOf(i.round, job.rounds).aim}</p>
      <Failed round={round} step="guide" text="The questions could not be drafted." />
      {guide?.outdated && !steps.guide?.error && <p role="status" className={s.warning}>An earlier interview changed, so Claude is updating these questions. <AutoRefresh /></p>}
      {guide?.outdated && steps.guide?.error && <p className={s.warning}>These questions are from before an earlier interview changed.</p>}
      {guide ? <GuideList guide={guide} /> : !steps.guide?.error && <p role="status" className={s.sub}>Claude is drafting the questions. <AutoRefresh /></p>}
    </article>
  );
}

/** The decision summary, which compares all finished rounds. It belongs to the stage of the latest one. */
export async function interviewSummary(applicationId: string): Promise<{ round: number; card: React.ReactNode } | null> {
  const db = await getDb();
  const [rounds, next] = await Promise.all([roundsFor(applicationId), unbookedFor(applicationId)]);
  const finished = rounds.filter((round) => round.i.status === "completed");
  const latest = finished.at(-1);
  if (!latest) return null;
  const disagreements = plainDisagreements(finished, await backgroundOf(db, applicationId));
  const job = await jobOf(db, applicationId);
  const free = latest === rounds.at(-1) && !next && latest.i.application_status === "in_interview";
  return { round: latest.i.round, card: (
    <Panel title="Interview summary">
      <div className={s.panel}>
        <Decision round={latest} finished={finished} disagreements={disagreements} rounds={job.rounds} free={free} />
      </div>
    </Panel>
  ) };
}

function Failed({ round, step, text }: { round: Round; step: StepName; text: string }) {
  const { error, done_at } = round.steps[step] ?? {};
  if (!error || done_at || !["shortlisted", "in_interview"].includes(round.i.application_status)) return null;
  return (
    <div role="alert" className={s.warning}>
      <p><strong>{text}</strong> {error}</p>
      <form action={retry.bind(null, round.i.id, step)}><RunButton label="Try again" busy="Starting..." /></form>
      <p className={s.sub}>{givenUp(round.steps, step) ? "It is not tried again by itself." : "It is also tried again by itself."}</p>
    </div>
  );
}

/** Summaries from before the ids were removed still have them in their sentences. */
const readable = (summary: Summary): Summary => {
  const points = (list: Summary["for"]) => list.map((point) => ({ ...point, text: withoutIds(point.text) }));
  return {
    ...summary, headline: withoutIds(summary.headline), action_reason: withoutIds(summary.action_reason),
    open_questions: summary.open_questions.map((text) => withoutIds(text)),
    disagreements: points(summary.disagreements), for: points(summary.for), against: points(summary.against),
  };
};

const ACTION_ICONS: Record<SuggestedAction, IconName> = { offer: "check", another_interview: "calendar", discuss: "chat", do_not_continue: "x" };

/** `free` = no interview is booked or being arranged after this one. */
function Decision({ round, finished, disagreements, rounds, free }: { round: Round; finished: Round[]; disagreements: Disagreement[]; rounds: number; free: boolean }) {
  const { feedback, i, steps } = round;
  const summary = round.decision_summary && readable(round.decision_summary);
  const all = [...disagreements.map(({ text }) => ({ text, sources: [] as string[] })), ...(summary?.disagreements ?? [])];
  const planned = i.round < rounds;
  const paused = free && planned && summary && feedback
    ? feedback.recommendation === "hire" ? whyPaused(finished, disagreements, summary) : `${feedback.author} did not clearly recommend hiring.` : null;
  const extra = free && !planned && summary?.action === "another_interview";
  const unsettled = finished.map((r) => r.feedback).find((f) => f && !f.settled_at);
  const working = i.application_status === "in_interview" && !summary && !steps.summary?.error && !unsettled;
  return (
    <section className={s.decision}>
      {summary && (
        <div className={s.suggestion} data-action={summary.action}>
          <i><Icon name={ACTION_ICONS[summary.action]} size={18} /></i>
          <div>
            <p><strong>{actionLabel(summary)}</strong><span title="A person makes every offer and rejection"><Icon name="spark" size={13} />Claude suggests, you decide</span>{summary.is_mock && <MockLabel />}</p>
            <p>{summary.action_reason}</p>
          </div>
          {extra && <form action={scheduleExtra.bind(null, i.application_id, i.id)}>
            <RunButton label={`Send ${i.interviewer_name}'s times`} busy="Finding times..." icon={<Icon name="mail" size={15} />} />
          </form>}
        </div>
      )}
      {paused && (
        <div className={s.warning}>
          <p><strong>Next round on hold.</strong> {paused}</p>
          <form action={startNow.bind(null, i.application_id)}><RunButton label="Send interview times" busy="Finding times..." icon={<Icon name="mail" size={15} />} /></form>
        </div>
      )}
      {summary && <p className={s.headline}>{summary.headline}</p>}
      {all.length > 0 && <ul className={s.disagree} aria-label="Where the evidence disagrees">
        {all.map(({ text, sources }) => <li key={text}><Icon name="flag" size={15} /><p>{text}</p><Sources sources={sources.map(readLabel)} named /></li>)}
      </ul>}
      <Stages stages={pointsByStage(summary, finished.map((r) => r.i.round))} finished={finished} />
      {summary && summary.open_questions.length > 0 && <ul className={s.asks} aria-label="Still open">
        {summary.open_questions.map((q) => <li key={q}><Glyph name="ask" size={16} />{q}</li>)}
      </ul>}
      {unsettled && <p className={s.sub}>Waiting for {unsettled.author} to {unsettled.bias_check ? "edit or keep the flagged passages" : "get the wording check"}.</p>}
      {working && <p role="status" className={s.sub}>The summary is written once the transcript has been analysed. <AutoRefresh /></p>}
      <Failed round={round} step="summary" text="The summary could not be written." />
    </section>
  );
}

const SOURCE_ICONS: Record<SourceKind, IconName> = { resume: "post", online: "globe", transcript: "chat", person: "user" };

/** `named` = the stage is not clear from where it stands, so its number is shown too. */
function Sources({ sources, named }: { sources: (PointSource & { round?: number })[]; named?: boolean }) {
  return (
    <span className={s.from}>
      {sources.map(({ kind, label, round }) => (
        <span key={label} role="img" aria-label={`From: ${label}`} title={label}>{named && Boolean(round) && <b>{round}</b>}<Icon name={SOURCE_ICONS[kind]} size={14} /></span>
      ))}
    </span>
  );
}

/** One line per stage, in the order of the hiring stages: what speaks for the candidate and what against. */
function Stages({ stages, finished }: { stages: StagePoints[]; finished: Round[] }) {
  return (
    <ol className={s.byStage}>
      {stages.map(({ round, points }) => {
        const held = finished.find((r) => r.i.round === round);
        return (
          <li key={round}>
            <div className={s.stageName}>
              <i data-round={Math.min(round, 3)}>{round ? round : <Icon name="post" size={14} />}</i>
              <strong>{stageName(round)}</strong>
              {held?.feedback && <AnswerMark feedback={held.feedback} />}
            </div>
            {points.length > 0 && (
              <ul>
                {points.map(({ text, sources, ...point }) => (
                  <li key={text} data-kind={point.for ? "for" : "against"}>
                    <i>{point.for ? <Icon name="check" size={12} /> : <Glyph name="minus" size={12} />}<span className="sr-only">{point.for ? "For: " : "Against: "}</span></i>
                    <p>{text}</p>
                    <Sources sources={sources} />
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function RoundCard({ round, job }: { round: Round; job: Job }) {
  const { i, slot, guide, transcript, feedback, steps, not_held_at } = round;
  const now = new Date();
  const over = hasEnded(round, now);
  const live = !over && slot && slot.starts_at <= now;
  return (
    <article>
      <header className={s.roundHead}>
        <Face id={i.interviewer_id} confirmed={Boolean(feedback)} />
        <div>
          <h3>{interviewType(i.round)} with {i.interviewer_name}</h3>
          <p className={s.sub}>
            {slot && <LocalTime at={slot.starts_at} />}{slot && " · "}
            <a href={`/interview/feedback/${i.interviewer_token}`}>Open the interviewer&apos;s page</a>
            {i.status === "confirmed" && steps.notetaker?.done_at && " · Notetaker asked to join"}
          </p>
        </div>
        {feedback && <AnswerPill feedback={feedback} />}
      </header>
      {isLate(round) && <p role="alert" className={s.warning}><strong>Needs you.</strong> {i.interviewer_name} has not {feedback ? "answered the wording check" : "sent feedback"} after a reminder. Suggested: ask them directly.</p>}
      {!over && !live && <Failed round={round} step="guide" text="The plan could not be drafted." />}
      {!over && !live && <Failed round={round} step="guide_email" text="The plan was not emailed." />}
      {!feedback && <Failed round={round} step="ask" text="The feedback request was not sent." />}
      {!feedback && <Failed round={round} step="ready" text="The email about Claude's assessment was not sent." />}
      {!feedback?.settled_at && <Failed round={round} step="remind" text="The reminder was not sent." />}
      <Failed round={round} step="check" text="The feedback could not be checked." />
      <Failed round={round} step="compare" text="The feedback could not be compared with the transcript." />
      {live && <Failed round={round} step="notetaker" text="The notetaker could not join." />}
      {(!transcript || transcript.is_mock) && givenUp(steps, "notes") && <Failed round={round} step="notes" text="Fireflies did not deliver a transcript." />}
      {steps.no_recording && <p>The candidate does not want this interview to be recorded.</p>}

      {feedback ? <FeedbackView round={round} job={job} /> : over && !not_held_at && <p>Waiting for feedback from {i.interviewer_name}.</p>}

      {transcript && (
        <>
          <h4>Interview notes {(transcript.is_mock || transcript.analysis?.is_mock) && (
            <span title={`${transcript.is_mock ? "Not this conversation" : "No AI key was set for the planned topics"}. Left out of the decision summary.`}><MockLabel /></span>
          )}</h4>
          {transcript.content.length >= limits.maxTranscript && <p className={s.warning}>This transcript was longer than {limits.maxTranscript.toLocaleString("en-US")} characters. The end is missing here and in the summary.</p>}
          <Overview text={transcript.summary || "The summary is being written."} />
          {transcript.analysis ? (
            <>
              <h4>Planned topics</h4>
              <p className={s.sub}>{countEvidence(transcript.analysis)}</p>
              <Evidence analysis={transcript.analysis} />
            </>
          ) : <p className={s.sub}>Comparing the transcript with the interviewer&apos;s plan.{!steps.analysis?.error && <AutoRefresh />}</p>}
          <Failed round={round} step="analysis" text="The transcript could not be analysed." />
          <Failed round={round} step="analysis_again" text="The sample analysis could not be replaced." />
          <h4>Full transcript</h4>
          <Chat content={transcript.content} title="Full transcript" />
          <Original transcript={transcript} />
        </>
      )}
      {guide && <Plan open={!transcript?.analysis}>
          <p className={s.sub}>{guide.edited_at ? `Changed by ${i.interviewer_name}.` : guide.model === "template" ? `The topics ${i.interviewer_name} uses for everyone in this job.` : "Drafted by Claude."} {guide.is_mock && <MockLabel />}</p>
          {guide.words_only && <p className={s.warning}>Claude was not available when {i.interviewer_name} saved this, so only a word list looked for personal questions.</p>}
          <GuideList guide={guide} />
      </Plan>}

      {i.application_status === "in_interview" && (
        <>
          {over && (!transcript || transcript.is_mock || transcript.source === "pasted") && (
            <details>
              <summary>{!transcript ? "Add a transcript" : transcript.is_mock ? "Add the real transcript" : "Replace the pasted transcript"}</summary>
              {!isLive.notetaker() && <p className={s.sub}><MockLabel /> No Fireflies key, so calls are not recorded.</p>}
              {canRecord(round) && transcript?.source !== "pasted" && <p className={s.sub}>Fireflies has not sent one yet{steps.notes?.error && `: ${steps.notes.error}`}.</p>}
              <form action={pasteTranscript.bind(null, i.id)} className={s.form}>
                <label htmlFor={`t-${i.id}`}>Paste the transcript, one line per speaker</label>
                <textarea id={`t-${i.id}`} name="transcript" required minLength={50} maxLength={limits.maxTranscript} rows={5} placeholder={"Rachel Stone: Tell me about...\nCandidate: I..."} />
                <RunButton label="Save transcript" busy="Saving..." />
              </form>
              {!transcript && i.status === "completed" && <form action={loadSampleNotes.bind(null, i.id)}><RunButton label="Use the sample transcript" busy="Loading..." /></form>}
            </details>
          )}
          {isLive.notetaker() && !over && (
            <form action={recordingFor.bind(null, i.id, Boolean(steps.no_recording))}>
              <RunButton label={steps.no_recording ? "Allow recording again" : "Do not record this interview"} busy="Saving..." />
            </form>
          )}
          {i.status === "confirmed" && (
            <details>
              <summary>Mark as finished without feedback</summary>
              <form action={markFinished.bind(null, i.id)} className={s.form}>
                {!over && <p className={s.sub}>The booked time has not passed yet.</p>}
                <label htmlFor={`n-${i.id}`}>Reason, saved in the history</label>
                <input id={`n-${i.id}`} name="note" required maxLength={500} />
                <RunButton label="Mark as finished" busy="Saving..." />
              </form>
            </details>
          )}
        </>
      )}
    </article>
  );
}

/** Open while it is the only list of topics. Afterwards the planned topics above show the same ones with the answers. */
function Plan({ open, children }: { open: boolean; children: React.ReactNode }) {
  if (open) return <><h4>Interview plan</h4>{children}</>;
  return <Wide icon={<Glyph name="target" size={16} />} label="Interview plan" title="Interview plan">{children}</Wide>;
}

function FeedbackView({ round, job }: { round: Round; job: Job }) {
  const { author, bias_check: check, original_notes, kept_reason, created_at } = round.feedback!;
  return (
    <>
      <h4 className={s.byline}><span>Review by {author} {isSampleReview(round.feedback!) && <MockLabel />}</span><span><LocalTime at={created_at} /></span></h4>
      <ReviewView feedback={{ ...round.feedback!, topics: topicsOf(round, job).map((topic) => topic.title) }} />
      {check && (check.flags.length === 0
        ? check.words_only && !check.is_mock && <p className={s.sub}>Claude was not available. A word list found nothing personal.</p>
        : (
          <details open={!round.feedback!.settled_at}>
            <summary>Wording check: {check.flags.length} flagged {check.flags.length === 1 ? "passage" : "passages"}</summary>
            {check.words_only && <p className={s.sub}>Claude was not available, so only a word list was used.</p>}
            <Flags flags={check.flags} />
          </details>
        ))}
      {kept_reason && <p>{author} kept flagged wording: “{kept_reason}”</p>}
      {original_notes && <details><summary>Before the edit</summary><p className={s.notes}>{original_notes}</p></details>}
    </>
  );
}
