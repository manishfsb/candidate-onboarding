import { MockLabel } from "@/components/panel";
import { Icon } from "@/features/dashboard/icons";
import { When } from "@/features/scheduling/local-times";
import { interviewType } from "@/features/scheduling/store";
import { AutoRefresh } from "@/features/screening/auto-refresh";
import type { Db } from "@/lib/db";
import { answerFlags, notHeld, sendFeedback, sendPlan } from "./actions";
import { openFlags } from "./check";
import { limits } from "./config";
import { FlagForm, ForgetDraft, NotHeldForm, PlanForm, ReviewForm } from "./forms";
import { factsFor, type Fact } from "./guide";
import { canRecord } from "./notes";
import { CameUp, countEvidence, Evidence, Flags, GuideList, Ratings } from "./parts";
import { answerOf, ANSWERS, backgroundOf, jobOf, realAnalysis, realTranscript, roundsOf, topicsOf, type Job, type Round } from "./store";
import s from "./interview.module.css";

/** What the page needs besides the interview itself. */
export async function contextOf(db: Db, { i }: Round): Promise<{ job: Job; facts: Fact[] }> {
  const [job, background, rounds] = await Promise.all([jobOf(db, i.application_id), backgroundOf(db, i.application_id), roundsOf(db, i.application_id)]);
  return { job, facts: factsFor(job, background, rounds.filter((r) => r.i.round < i.round)) };
}

/**
 * One page for the interviewer: their plan before the interview, their review after it. Until the
 * review is saved, it shows what was talked about, but not what Claude thinks it proves.
 */
export function InterviewerPage({ round, job, facts }: { round: Round; job: Job; facts: Fact[] }) {
  const { i, slot, guide, feedback } = round;
  const now = new Date();
  const open = ["confirmed", "completed"].includes(i.status) && i.application_status === "in_interview";
  const started = i.status === "completed" || !slot || slot.starts_at <= now;
  const status = feedback ? (feedback.settled_at || !feedback.bias_check?.flags.length ? "Review sent" : "Needs another look")
    : !open ? "Closed" : !started ? "Planned" : slot && slot.ends_at > now && i.status === "confirmed" ? "Happening now" : "Waiting for your review";
  return (
    <div className={s.page}>
      <header className={s.intro}><h1>{i.candidate_name}</h1><p>{i.job_title}</p></header>
      <Meeting round={round} status={status} join={open && !feedback && i.status === "confirmed" && Boolean(slot && slot.ends_at > now)} />
      {feedback ? <Reviewed round={round} />
        : !open ? <section className={s.card}><p>Nothing is needed from you for this interview.</p></section>
        : started ? <Review round={round} job={job} />
        : guide ? (
          <PlanForm
            action={sendPlan.bind(null, i.interviewer_token)} questions={guide.questions} suggestions={facts.slice(0, 20)} max={limits.maxTopics}
            source={<p className={s.sub}>
              {guide.edited_at ? "Changed by you." : guide.model === "template" ? "These are the topics you use for everyone in this job." : <>Drafted by Claude from the resume, the research and the job. {guide.is_mock && <MockLabel />}</>}{" "}
              Change anything you like until the interview starts.
            </p>}
          ><Next name={i.candidate_name} /></PlanForm>
        ) : (
          <section className={s.card}>
            <h2>Your interview plan</h2>
            <p className={s.sub}>{round.steps.guide?.error ? "Claude could not draft the plan yet. We will try again." : <>Claude is drafting your plan. <AutoRefresh /></>}</p>
          </section>
        )}
    </div>
  );
}

function Meeting({ round, status, join }: { round: Round; status: string; join: boolean }) {
  const { i, slot, steps } = round;
  return (
    <section className={s.meeting}>
      <div className={s.meetingTop}>
        <h2>{interviewType(i.round)}</h2>
        <span className={s.tag} data-tone={status === "Review sent" ? "ok" : ["Planned", "Closed"].includes(status) ? undefined : "wait"}>{status}</span>
        {join && i.meet_link && <a className={s.primary} href={i.meet_link}><Icon name="video" size={16} /> Join the call</a>}
      </div>
      <ul className={s.facts}>
        {slot && <li><Icon name="calendar" size={16} /><When start={slot.starts_at.toISOString()} end={slot.ends_at.toISOString()} fallback={i.interviewer_timezone} /></li>}
        <li><Icon name="video" size={16} />Google Meet</li>
        <li><Icon name="user" size={16} />{i.interviewer_name}</li>
      </ul>
      {join && steps.no_recording && <p className={s.warning}><strong>The candidate does not want to be recorded.</strong> No notetaker is sent. Please do not record the call.</p>}
      {join && canRecord(round) && <p className={s.sub}>The notetaker Fireflies asks to join. Tell the candidate before you let it in, and do not admit it if they would rather not be recorded.</p>}
    </section>
  );
}

function Next({ name }: { name: string }) {
  return (
    <section className={s.card}>
      <h2>After the interview</h2>
      <p className={s.sub}>You rate {name} on these topics, on this page. Your review opens here when the interview starts.</p>
      <p className={s.sub}>The transcript is checked only for these topics. One that you do not get to never counts against {name}.</p>
    </section>
  );
}

function Review({ round, job }: { round: Round; job: Job }) {
  const { i, guide, not_held_at } = round;
  return (
    <div className={s.grid}>
      <div className={s.main}>
        {not_held_at && <p role="status" className={s.warning}>You told us that the interview did not take place. A recruiter will follow up. If it did, write your review here.</p>}
        <ReviewForm action={sendFeedback.bind(null, i.interviewer_token)} id={i.id} name={i.candidate_name} topics={topicsOf({ guide }, job)}
          answers={Object.entries(ANSWERS).map(([value, { label }]) => [value, label])} max={{ takeaways: limits.maxTakeaways, note: limits.maxTopicNote }} />
        {i.status === "confirmed" && !not_held_at && <NotHeldForm action={notHeld.bind(null, i.interviewer_token)} />}
      </div>
      <aside className={s.side}><Discussed round={round} /></aside>
    </div>
  );
}

function Discussed({ round }: { round: Round }) {
  const [transcript, analysis] = [realTranscript(round), realAnalysis(round)];
  const failed = round.steps.analysis?.error;
  return (
    <>
      <section className={s.card}>
        <h2>What was discussed</h2>
        {analysis ? (
          <>
            <p className={s.byline}>Overview by Claude, from the transcript</p>
            <p className={s.overview}>{analysis.summary}</p>
            <h3>Your topics</h3>
            <CameUp analysis={analysis} />
          </>
        ) : transcript ? <p className={s.sub}>{failed ? "Claude could not read the transcript yet. You can read it below." : <>Claude is reading the transcript. <AutoRefresh /></>}</p>
          : canRecord(round) ? <p className={s.sub}>The overview appears here a few minutes after the call has ended for everyone. You can write your review without it.</p>
          : <p className={s.sub}>This interview is not recorded, so there is no overview.</p>}
        {transcript && <details className={s.fold}><summary>Full transcript</summary><pre>{transcript.content}</pre></details>}
      </section>
      {transcript && (
        <section className={s.dark}>
          <h2>Your view comes first</h2>
          <p>How well the answers support each topic, with quotes, opens after you submit your review.</p>
        </section>
      )}
    </>
  );
}

function Reviewed({ round }: { round: Round }) {
  const { i, transcript } = round;
  const saved = round.feedback!;
  const check = saved.bias_check;
  const open = check ? openFlags(check) : [];
  const analysis = transcript?.analysis;
  // Moving on to an offer ends the check, so there is nothing to wait for.
  const active = i.application_status === "in_interview";
  return (
    <div className={s.grid}>
      <ForgetDraft id={i.id} />
      <div className={s.main}>
        {check && !saved.settled_at ? (
          <section className={s.card}>
            <h2>Please look at {open.length === 1 ? "one passage" : `${open.length} passages`} again</h2>
            <p className={s.sub}>
              {check.words_only ? "Claude was not available, so a word list found this." : `Claude checked your review${check.compared === "transcript" ? " against the transcript" : ""}.`}{" "}
              You decide: edit the text, or keep it and say why. Edited text is checked again. {check.is_mock && <MockLabel />}
            </p>
            <Flags flags={open} />
            <FlagForm action={answerFlags.bind(null, i.interviewer_token)} notes={saved.notes} maxLength={limits.maxNotes} />
          </section>
        ) : (
          <section className={s.card}>
            <header className={s.cardHead}><h2>Your review</h2><span className={s.tag} data-tone="ok">{answerOf(saved)}</span></header>
            <p role="status" className={s.sub}>
              {check ? "Thank you, your review is saved." : active ? <>Your review is saved. We are checking the wording. <AutoRefresh /></> : "Your review is saved."}
            </p>
            <Ratings ratings={saved.ratings} />
            <p className={s.notes}>{saved.notes}</p>
          </section>
        )}
        {analysis && (
          <section className={s.card}>
            <h2>What the transcript shows {(transcript.is_mock || analysis.is_mock) && <MockLabel />}</h2>
            <p className={s.byline}>{countEvidence(analysis)}</p>
            <Evidence analysis={analysis} />
          </section>
        )}
      </div>
      <aside className={s.side}>
        {transcript && (
          <section className={s.card}>
            <h2>What was discussed {transcript.is_mock && <MockLabel />}</h2>
            <p className={s.overview}>{transcript.summary || "The summary is being written."}</p>
            <details className={s.fold}><summary>Full transcript</summary><pre>{transcript.content}</pre></details>
          </section>
        )}
        {round.guide && <section className={s.card}><details><summary>Your plan</summary><GuideList guide={round.guide} /></details></section>}
      </aside>
    </div>
  );
}
