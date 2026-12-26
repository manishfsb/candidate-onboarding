import { MockLabel } from "@/components/panel";
import { When } from "@/features/scheduling/local-times";
import { interviewType } from "@/features/scheduling/store";
import { AutoRefresh } from "@/features/screening/auto-refresh";
import { answerFlags, notHeld, sendFeedback } from "./actions";
import { openFlags } from "./check";
import { limits } from "./config";
import { FeedbackForm, FlagForm, NotHeldForm } from "./forms";
import { canRecord } from "./notes";
import { Evidence, Flags, GuideList } from "./parts";
import { RECOMMENDATIONS, type Round } from "./store";
import s from "./interview.module.css";

/**
 * One page for the interviewer: the guide before the interview, the feedback form after it. What
 * Claude found in the transcript appears only once their own opinion is saved.
 */
export function InterviewerPage({ round }: { round: Round }) {
  const { i, slot, guide, feedback, transcript, not_held_at } = round;
  const title = <><h1>{interviewType(i.round)} with {i.candidate_name}</h1><p className={s.intro}>{i.job_title}</p></>;

  if (feedback) return <div className={s.page}>{title}<AfterFeedback round={round} /></div>;
  if (!["confirmed", "completed"].includes(i.status) || i.application_status !== "in_interview")
    return <div className={s.page}>{title}<p className={s.section}>Nothing is needed from you for this interview.</p></div>;

  const started = i.status === "completed" || !slot || slot.starts_at <= new Date();
  const questions = guide && <><p className={s.sub}>Written by Claude from the resume, the research and the job. Use what helps. {guide.is_mock && <MockLabel />}</p><GuideList guide={guide} /></>;
  return (
    <div className={s.page}>
      {title}
      {slot && slot.ends_at > new Date() && i.status === "confirmed" && (
        <div className={s.box}>
          <strong><When start={slot.starts_at.toISOString()} end={slot.ends_at.toISOString()} fallback={i.interviewer_timezone} /></strong>
          {i.meet_link && <p>Join here: <a href={i.meet_link}>{i.meet_link}</a></p>}
          {round.steps.no_recording && <p><strong>The candidate does not want to be recorded.</strong> No notetaker is sent. Please do not record the call.</p>}
          {canRecord(round) && <p>The notetaker Fireflies asks to join. Tell the candidate before you let it in, and do not admit it if they would rather not be recorded.</p>}
        </div>
      )}
      {started && (
        <section className={s.section}>
          <h2>Your feedback</h2>
          {not_held_at && <p role="status" className={s.warning}>You told us that the interview did not take place. A recruiter will follow up. If it did, write your feedback here.</p>}
          <FeedbackForm action={sendFeedback.bind(null, i.interviewer_token)} options={Object.entries(RECOMMENDATIONS)} maxLength={limits.maxNotes} />
          {i.status === "confirmed" && !not_held_at && <NotHeldForm action={notHeld.bind(null, i.interviewer_token)} />}
        </section>
      )}
      {started && questions ? <details className={s.section}><summary>Interview guide</summary>{questions}</details> : (
        <section className={s.section}>
          <h2>Interview guide</h2>
          {questions ?? <p className={s.sub}>{round.steps.guide?.error ? "The guide could not be written yet. We will try again." : "The guide is not ready yet."}</p>}
          {!started && <p className={s.after}>The feedback form opens here when the interview starts.</p>}
        </section>
      )}
    </div>
  );

  function AfterFeedback({ round }: { round: Round }) {
    const saved = round.feedback!;
    const check = saved.bias_check;
    const open = check ? openFlags(check) : [];
    const analysis = transcript?.analysis;
    // Moving on to an offer ends the check, so there is nothing to wait for.
    const active = i.application_status === "in_interview";
    return (
      <>
        {!check ? (
          <p role="status" className={s.box}>{active ? <>Your feedback is saved. We are checking the wording. <AutoRefresh /></> : "Your feedback is saved."}</p>
        ) : !saved.settled_at ? (
          <section className={s.section}>
            <h2>Please look at {open.length === 1 ? "one passage" : `${open.length} passages`} again</h2>
            <p className={s.sub}>
              {check.words_only ? "Claude was not available, so a word list found this." : `Claude checked your feedback${check.compared === "transcript" ? " against the transcript" : ""}.`}{" "}
              You decide: edit the text, or keep it and say why. Edited text is checked again. {check.is_mock && <MockLabel />}
            </p>
            <Flags flags={open} />
            <FlagForm action={answerFlags.bind(null, i.interviewer_token)} notes={saved.notes} maxLength={limits.maxNotes} />
          </section>
        ) : (
          <div className={s.box}>
            <strong>Thank you, your feedback is saved</strong>
            <p>{RECOMMENDATIONS[saved.recommendation]}</p>
            <p className={s.notes}>{saved.notes}</p>
          </div>
        )}
        {analysis && (
          <section className={s.section}>
            <h2>What the transcript shows {(transcript.is_mock || analysis.is_mock) && <MockLabel />}</h2>
            <p>{transcript.summary}</p>
            <Evidence analysis={analysis} />
          </section>
        )}
      </>
    );
  }
}
