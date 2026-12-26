import type { Analysis } from "./analysis";
import type { Flag, FlagKind } from "./check";
import type { Guide } from "./guide";
import { TOPIC_LABELS } from "./labels";
import type { Rating } from "./store";
import s from "./interview.module.css";

/** Pieces shown to both the interviewer and the recruiter. */

export function GuideList({ guide }: { guide: Guide }) {
  return (
    <ol className={s.questions}>
      {guide.questions.map((q) => (
        <li key={q.title}>
          <strong>{q.title}</strong>
          {q.question && <p>{q.question}</p>}
          {q.about && <p><b>{TOPIC_LABELS[q.topic]}:</b> {q.about}</p>}
          {q.listen_for && <p><b>Strong answer:</b> {q.listen_for}</p>}
        </li>
      ))}
    </ol>
  );
}

type Shown = Analysis["topics"][number];
const EVIDENCE = { strong: "Enough evidence", some: "Some evidence", none: "Asked, but not shown", not_asked: "Not asked" };
const levelOf = (topic: Shown) => (topic.unproven ? "unproven" : topic.evidence);

/** Such as: 3 with enough evidence, 1 not asked. */
export function countEvidence({ topics }: Analysis): string {
  const count = (level: string) => topics.filter((topic) => levelOf(topic) === level).length;
  return ([["strong", "with enough evidence"], ["some", "with some evidence"], ["none", "asked, but not shown"], ["unproven", "unclear"], ["not_asked", "not asked"]] as const)
    .flatMap(([level, text]) => (count(level) ? [`${count(level)} ${text}`] : [])).join(", ");
}

export function Evidence({ analysis }: { analysis: Analysis }) {
  return (
    <>
      {analysis.addressed_to_ai && <p className={s.warning}>Something in this conversation was aimed at an AI. It was not followed. Read the transcript yourself.</p>}
      {analysis.assumed_speaker && <p className={s.warning}>“{analysis.assumed_speaker}” is not the name on the application. They were taken for the candidate, because only one other person was in the call.</p>}
      <ul className={s.evidence}>
        {analysis.topics.map((r) => (
          <li key={r.topic}>
            <span>{r.topic}</span>
            <span className={s.level} data-level={levelOf(r)}>{r.unproven ? "Unclear" : EVIDENCE[r.evidence]}</span>
            <p>{r.note}</p>
            {r.asked && <blockquote>Question: “{r.asked}”</blockquote>}
            {r.quote && <blockquote>“{r.quote}”</blockquote>}
          </li>
        ))}
      </ul>
      {analysis.open_questions.length > 0 && (
        <>
          <h4>Still open</h4>
          <ul className={s.bullets}>{analysis.open_questions.map((q) => <li key={q}>{q}</li>)}</ul>
        </>
      )}
    </>
  );
}

/** Which planned topics came up, without saying how well it went. Shown before the interviewer has written an opinion. */
export function CameUp({ analysis }: { analysis: Analysis }) {
  return (
    <ul className={s.cameUp}>
      {analysis.topics.map((r) => {
        const [level, text] = r.unproven ? ["unproven", "Unclear"] : r.evidence === "not_asked" ? ["not_asked", "Not asked"] : ["asked", "Came up"];
        return <li key={r.topic}><span>{r.topic}</span><span className={s.level} data-level={level}>{text}</span></li>;
      })}
    </ul>
  );
}

export function Ratings({ ratings }: { ratings: Rating[] }) {
  if (!ratings?.length) return null;
  return (
    <ul className={s.rated}>
      {ratings.map(({ topic, stars }) => (
        <li key={topic}><span>{topic}</span><span role="img" aria-label={`${stars} of 5`}>{"★".repeat(stars)}<i>{"★".repeat(5 - stars)}</i></span></li>
      ))}
    </ul>
  );
}

const KINDS: Record<FlagKind, string> = {
  personal: "Not about the job", vague: "No example given", contradicted: "The transcript says otherwise", unsupported: "Not found in the transcript",
};

export function Flags({ flags }: { flags: Flag[] }) {
  return (
    <ul className={s.flags}>
      {flags.map((flag) => (
        <li key={`${flag.kind}${flag.quote}`}>
          <strong>{KINDS[flag.kind]}</strong>
          <blockquote>“{flag.quote}”</blockquote>
          <p>{flag.concern}</p>
          {flag.transcript_quote && <p>Transcript: “{flag.transcript_quote}”</p>}
          <p><b>Suggestion:</b> {flag.suggestion}</p>
        </li>
      ))}
    </ul>
  );
}
