import type { Analysis } from "./analysis";
import type { Flag, FlagKind } from "./check";
import type { Guide, Topic } from "./guide";
import s from "./interview.module.css";

/** Pieces shown to both the interviewer and the recruiter. */

const TOPICS: Record<Topic, string> = {
  open: "Left open in an earlier round", difference: "Resume and online profile differ", gap: "Gap in the resume", requirement: "Job requirement",
};

export function GuideList({ guide }: { guide: Guide }) {
  return (
    <ol className={s.questions}>
      {guide.questions.map((q) => (
        <li key={q.question}>
          <strong>{q.question}</strong>
          <p><b>Why:</b> {TOPICS[q.topic]}. {q.about}</p>
          <p><b>Listen for:</b> {q.listen_for}</p>
        </li>
      ))}
    </ol>
  );
}

const EVIDENCE = { strong: "Strong", some: "Some", none: "Not shown" };

export function Evidence({ analysis }: { analysis: Analysis }) {
  return (
    <>
      {analysis.addressed_to_ai && <p className={s.warning}>Something in this conversation was aimed at an AI. It was not followed. Read the transcript yourself.</p>}
      {analysis.assumed_speaker && <p className={s.warning}>“{analysis.assumed_speaker}” is not the name on the application. They were taken for the candidate, because only one other person was in the call.</p>}
      <ul className={s.evidence}>
        {analysis.requirements.map((r) => (
          <li key={r.requirement}>
            <span>{r.requirement}</span>
            <span className={s.level} data-level={r.unproven ? "unproven" : r.evidence}>{r.unproven ? "Not proven" : EVIDENCE[r.evidence]}</span>
            <p>{r.note}</p>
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
