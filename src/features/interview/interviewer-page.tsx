import { MockLabel } from "@/components/panel";
import { Icon } from "@/features/dashboard/icons";
import { When } from "@/features/scheduling/local-times";
import { interviewType } from "@/features/scheduling/store";
import { AutoRefresh } from "@/features/screening/auto-refresh";
import type { Db } from "@/lib/db";
import { answerFlags, notHeld, sendFeedback, sendPlan } from "./actions";
import { openFlags } from "./check";
import { limits, purposeOf } from "./config";
import { earlierThan, type Earlier } from "./earlier";
import { FlagForm, ForgetDraft, NotHeldForm, PlanForm, ReviewForm } from "./forms";
import { factsFor, type Fact } from "./guide";
import { joinLink } from "./join";
import { canRecord } from "./notes";
import { AnswerPill, CameUp, countEvidence, EarlierRound, Evidence, Face, Flags, GuideList, Overview, ReviewView, Transcript } from "./parts";
import { ANSWERS, backgroundOf, isSampleReview, jobOf, realAnalysis, realTranscript, roundsOf, topicsOf, type Job, type Round } from "./store";
import { givenUp } from "./steps";
import { Glyph } from "./symbols";
import s from "./interview.module.css";

/** What the page needs besides the interview itself. */
export async function contextOf(db: Db, { i }: Round): Promise<{ job: Job; facts: Fact[]; earlier: Earlier[] }> {
  const [job, background, rounds] = await Promise.all([jobOf(db, i.application_id), backgroundOf(db, i.application_id), roundsOf(db, i.application_id)]);
  const earlier = earlierThan(rounds, i.round);
  return { job, facts: factsFor(job, background, earlier, i.round), earlier };
}

const firstName = (name: string) => name.trim().split(/\s+/)[0];

/**
 * One page for the interviewer: their plan before the interview, their review after it. Until the
 * review is saved, it shows what was talked about, but not what Claude thinks it proves.
 */
export function InterviewerPage({ round, job, facts, earlier }: { round: Round; job: Job; facts: Fact[]; earlier: Earlier[] }) {
  const { i, slot, guide, feedback } = round;
  const now = new Date();
  const open = ["confirmed", "completed"].includes(i.status) && i.application_status === "in_interview";
  const started = i.status === "completed" || !slot || slot.starts_at <= now;
  const status = feedback ? (feedback.settled_at || !feedback.bias_check?.flags.length ? "Review sent" : "Needs another look")
    : !open ? "Closed" : !started ? "Planned" : slot && slot.ends_at > now && i.status === "confirmed" ? "Happening now" : "Waiting for your review";
  return (
    <div className={s.page}>
      <Meeting round={round} status={status} join={open && !feedback && i.status === "confirmed" && Boolean(slot && slot.ends_at > now)} />
      {feedback ? <Reviewed round={round} job={job} />
        : !open ? <div className={s.grid}><section className={s.card}><p>Nothing is needed from you for this interview.</p></section></div>
        : started ? <Review round={round} job={job} earlier={earlier} />
        : guide ? (
          <PlanForm
            action={sendPlan.bind(null, i.interviewer_token)} questions={guide.questions} suggestions={facts} max={limits.maxTopics}
            source={<><p className={s.aim}><Glyph name="target" size={16} /><span><b>This round:</b> {purposeOf(i.round, job.rounds).aim}</span></p><p className={s.sub}>
              {guide.edited_at ? "Changed by you." : guide.model === "template" ? "These are the topics you use for everyone in this job." : <>Drafted by Claude from {firstName(i.candidate_name)}&apos;s resume, the research, the job{earlier.length > 0 && " and the earlier interviews"}. {guide.is_mock && <MockLabel />}</>}{" "}
              Change anything until the interview starts.
            </p><Outdated round={round} /></>}
          ><EarlierRounds earlier={earlier} /><Next name={firstName(i.candidate_name)} /></PlanForm>
        ) : (
          <div className={s.grid}><section className={s.card}>
            <h2>Your interview plan</h2>
            <p className={s.sub}>{round.steps.guide?.error ? "Claude could not draft the plan yet. We will try again." : <>Claude is drafting your plan. <AutoRefresh /></>}</p>
          </section></div>
        )}
    </div>
  );
}

/** Shown wherever the questions of an outdated plan are. */
function Outdated({ round: { guide, slot, steps } }: { round: Round }) {
  if (!guide?.outdated) return null;
  const waiting = slot && slot.starts_at > new Date() && !givenUp(steps, "guide");
  return (
    <p role="status" className={s.warning}>
      {waiting ? "Something changed in an earlier interview. Claude is updating this plan." : "Claude could not update this plan. It misses the latest from the earlier interviews."}
    </p>
  );
}

function Meeting({ round, status, join }: { round: Round; status: string; join: boolean }) {
  const { i, slot, steps, not_held_at } = round;
  const booked = ["confirmed", "completed"].includes(i.status) && !not_held_at;
  return (
    <header className={s.hero}>
      <div>
        <div className={s.heroTitle}><h1>{interviewType(i.round)}</h1><span className={s.heroTag} data-status={status}>{status}</span></div>
        <div className={s.meeting}>
          <ul>
            <li><Icon name="job" size={16} /><span>{i.candidate_name}, {i.job_title}</span></li>
            {slot && <li><Icon name="clock" size={16} /><When start={slot.starts_at.toISOString()} end={slot.ends_at.toISOString()} fallback={i.interviewer_timezone} /></li>}
            <li><Icon name="video" size={16} />Google Meet</li>
            <li className={s.people}>
              <span><Face id={i.application_id} confirmed={booked} /><Face id={i.interviewer_id} confirmed={booked} /></span>
              {firstName(i.candidate_name)} and {firstName(i.interviewer_name)}{booked && join && ", both confirmed"}
            </li>
          </ul>
          {join && i.meet_link && <a className={s.join} href={joinLink(i.meet_link, i.interviewer_email)}><Icon name="video" size={18} /> Join</a>}
        </div>
        {join && steps.no_recording && <p className={s.warning}><strong>The candidate does not want to be recorded.</strong> No notetaker is sent. Please do not record the call.</p>}
        {join && canRecord(round) && <p className={s.heroNote}>The notetaker Fireflies asks to join. Tell {firstName(i.candidate_name)} before you let it in, and do not admit it if they would rather not be recorded.</p>}
      </div>
    </header>
  );
}

function Next({ name }: { name: string }) {
  return (
    <section className={s.hint}>
      <Glyph name="target" size={18} />
      <div>
        <h2>These topics become your review</h2>
        <p>You rate {name} on them here, once the interview starts. A topic you do not get to never counts against {name}.</p>
      </div>
    </section>
  );
}

/** What the candidate was already asked and answered, so nobody asks it twice. */
function EarlierRounds({ earlier }: { earlier: Earlier[] }) {
  if (!earlier.length) return null;
  return (
    <section className={s.card}>
      <SideHead title="Earlier interviews" by="What was asked, the answers and the feedback" />
      {earlier.map((past) => <EarlierRound key={past.round} past={past} />)}
    </section>
  );
}

function Review({ round, job, earlier }: { round: Round; job: Job; earlier: Earlier[] }) {
  const { i, guide, not_held_at } = round;
  return (
    <div className={s.grid}>
      <div className={s.main}>
        {not_held_at && <p role="status" className={s.warning}>You told us that the interview did not take place. A recruiter will follow up. If it did, write your review here.</p>}
        <Outdated round={round} />
        <ReviewForm action={sendFeedback.bind(null, i.interviewer_token)} id={i.id} name={firstName(i.candidate_name)} topics={topicsOf({ guide }, job)}
          answers={Object.entries(ANSWERS).map(([value, { label }]) => [value, label])} max={{ takeaways: limits.maxTakeaways, note: limits.maxTopicNote }} />
        {i.status === "confirmed" && !not_held_at && <NotHeldForm action={notHeld.bind(null, i.interviewer_token)} />}
      </div>
      <aside className={s.side}><Discussed round={round} /><EarlierRounds earlier={earlier} /></aside>
    </div>
  );
}

const SideHead = ({ title, by }: { title: string; by: React.ReactNode }) => (
  <header className={s.sideHead}><i><Icon name="spark" size={17} /></i><div><h2>{title}</h2><p>{by}</p></div></header>
);

function Discussed({ round }: { round: Round }) {
  const [transcript, analysis] = [realTranscript(round), realAnalysis(round)];
  const failed = round.steps.analysis?.error;
  return (
    <>
      <section className={s.card}>
        <SideHead title="What was discussed" by={analysis ? "Claude's overview of the transcript" : "From the notetaker"} />
        {analysis ? (
          <>
            <p className={s.overview}>{analysis.summary}</p>
            <h3>Your topics</h3>
            <CameUp analysis={analysis} />
          </>
        ) : transcript ? <p className={s.overview}>{failed ? "Claude could not read the transcript yet. You can read it below." : <>Claude is reading the transcript. <AutoRefresh /></>}</p>
          : canRecord(round) ? <p className={s.overview}>The overview appears here a few minutes after the call has ended for everyone. You can write your review without it.</p>
          : <p className={s.overview}>This interview is not recorded, so there is no overview.</p>}
        {transcript && <Transcript content={transcript.content} />}
      </section>
      {transcript && (
        <section className={s.hint}>
          <Glyph name="lock" size={18} />
          <div><h2>Your view comes first</h2><p>How well the answers support each topic, with quotes, opens after you submit.</p></div>
        </section>
      )}
    </>
  );
}

function Reviewed({ round, job }: { round: Round; job: Job }) {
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
            <header className={s.cardHead}><h2>Your review {isSampleReview(saved) && <MockLabel />}</h2><AnswerPill feedback={saved} /></header>
            <p role="status" className={s.sub}>
              {check ? "Thank you, your review is saved." : active ? <>Your review is saved. We are checking the wording. <AutoRefresh /></> : "Your review is saved."}
            </p>
            <ReviewView feedback={{ ...saved, topics: topicsOf(round, job).map((t) => t.title) }} />
          </section>
        )}
        {analysis && (
          <section className={s.card}>
            <SideHead title="What the transcript shows" by={<>{countEvidence(analysis)} {(transcript.is_mock || analysis.is_mock) && <MockLabel />}</>} />
            <Evidence analysis={analysis} />
          </section>
        )}
      </div>
      <aside className={s.side}>
        {transcript && (
          <section className={s.card}>
            <SideHead title="What was discussed" by={<>Summary of the call {transcript.is_mock && <MockLabel />}</>} />
            <Overview text={transcript.summary || "The summary is being written."} />
            <Transcript content={transcript.content} />
          </section>
        )}
        {round.guide && (
          <details className={s.fold}>
            <summary><Glyph name="target" size={16} />Your plan<Icon name="down" size={15} /></summary>
            <Outdated round={round} />
            <GuideList guide={round.guide} />
          </details>
        )}
      </aside>
    </div>
  );
}
