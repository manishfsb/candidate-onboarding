import { MockLabel } from "@/components/panel";
import { Avatar, Icon } from "@/features/dashboard/icons";
import type { Analysis } from "./analysis";
import type { Flag, FlagKind } from "./check";
import type { Earlier } from "./earlier";
import type { Guide } from "./guide";
import { TOPIC_LABELS } from "./labels";
import { turnsOf } from "./quotes";
import { ANSWERS, answerKey, splitNotes, type Feedback, type Rating } from "./store";
import { Star, Glyph, type GlyphName } from "./symbols";
import s from "./interview.module.css";

/** Pieces shown to both the interviewer and the recruiter. */

/** Someone's picture, with a check mark once they are confirmed. */
export function Face({ id, confirmed }: { id: string; confirmed?: boolean }) {
  return <span className={s.face}><Avatar id={id} />{confirmed && <i><Icon name="check" size={9} /></i>}</span>;
}

export function AnswerPill({ feedback }: { feedback: Pick<Feedback, "recommendation" | "strong"> }) {
  const key = answerKey(feedback);
  return <span className={s.pill} data-answer={key}><Glyph name={key as GlyphName} size={16} />{ANSWERS[key].label}</span>;
}

/** The same answer without its words. */
export function AnswerMark({ feedback }: { feedback: Pick<Feedback, "recommendation" | "strong" | "author"> }) {
  const key = answerKey(feedback);
  const label = `${feedback.author}: ${ANSWERS[key].label}`;
  return <span className={s.mark} data-answer={key} role="img" aria-label={label} title={label}><Glyph name={key as GlyphName} size={14} /></span>;
}

export function Stars({ stars }: { stars: number }) {
  return <span className={s.starsRead} role="img" aria-label={`${stars} of 5`}>{[1, 2, 3, 4, 5].map((n) => <span key={n} data-on={n <= stars || undefined}><Star size={22} /></span>)}</span>;
}

/** A finished review, laid out like the form it was written in. */
export function ReviewView({ feedback }: { feedback: Pick<Feedback, "notes" | "ratings"> & { topics: string[] } }) {
  const { takeaways, byTopic } = splitNotes(feedback.notes, feedback.topics);
  const ratings: Rating[] = feedback.ratings ?? [];
  const rows = feedback.topics.filter((topic) => byTopic[topic] || ratings.some((r) => r.topic === topic));
  return (
    <>
      <p className={s.filled}>{takeaways}</p>
      {rows.length > 0 && (
        <ul className={s.rows}>
          {rows.map((topic) => {
            const rated = ratings.find((r) => r.topic === topic);
            return (
              <li key={topic}>
                <div className={s.name}>{topic}</div>
                {rated ? <Stars stars={rated.stars} /> : <span className={s.sub}>No rating</span>}
                {byTopic[topic] ? <p className={s.filled}>{byTopic[topic]}</p> : <span />}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

export function GuideList({ guide }: { guide: Guide }) {
  return (
    <ol className={s.questions}>
      {guide.questions.map((q) => (
        <li key={q.title}>
          <div className={s.name}>{q.title}<span className={s.chip} data-topic={q.topic}>{TOPIC_LABELS[q.topic]}</span></div>
          {q.question && <p>{q.question}</p>}
          {q.listen_for && <p className={s.strong}><Glyph name="target" size={14} />{q.listen_for}</p>}
        </li>
      ))}
    </ol>
  );
}

type Shown = Analysis["topics"][number];
const EVIDENCE = { strong: "Enough evidence", some: "Some evidence", none: "Asked, but not shown", not_asked: "Not asked", unproven: "Unclear" };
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
            <div><div className={s.name}>{r.topic}</div><span className={s.level} data-level={levelOf(r)}>{EVIDENCE[levelOf(r)]}</span></div>
            <div>
              {r.asked && <blockquote data-asked>Asked: “{r.asked}”</blockquote>}
              {r.quote && <blockquote>“{r.quote}”</blockquote>}
              <p>{r.note}</p>
            </div>
          </li>
        ))}
      </ul>
      {analysis.open_questions.length > 0 && (
        <div className={s.open}>
          <h4>Still open</h4>
          <ul>{analysis.open_questions.map((q) => <li key={q}><Glyph name="ask" size={15} />{q}</li>)}</ul>
        </div>
      )}
    </>
  );
}

/** One earlier round for the next interviewer. The yes or no is left out, so that they form their own opinion. */
export function EarlierRound({ past }: { past: Earlier }) {
  return (
    <details className={s.fold}>
      <summary><Icon name="chat" size={16} />{past.name} with {past.interviewer}<Icon name="down" size={15} /></summary>
      <div>
        {past.topics.length > 0 && (
          <ul className={s.earlier}>
            {past.topics.map((t) => (
              <li key={t.topic}>
                <div className={s.name}>{t.topic}</div>
                {t.question && <p>{t.planned && <b>Planned: </b>}{t.question}</p>}
                {t.answer && <blockquote>“{t.answer}”</blockquote>}
                {t.shown && <span className={s.level} data-level={t.shown}>{EVIDENCE[t.shown === "unclear" ? "unproven" : t.shown]}</span>}
                {t.stars && <span className={s.level}>{t.stars} of 5</span>}
              </li>
            ))}
          </ul>
        )}
        {past.feedback && <><h4>What {past.interviewer} wrote {past.is_mock && <MockLabel />}</h4><p className={s.filled}>{past.feedback}</p></>}
      </div>
    </details>
  );
}

/** Which planned topics came up, without saying how well it went. Shown before the interviewer has written an opinion. */
export function CameUp({ analysis }: { analysis: Analysis }) {
  return (
    <ul className={s.cameUp}>
      {analysis.topics.map((r) => {
        const [state, text] = r.unproven ? ["unproven", "Unclear"] : r.evidence === "not_asked" ? ["not_asked", "Not asked"] : ["asked", "Came up"];
        return (
          <li key={r.topic} data-state={state}>
            <i>{state === "asked" ? <Icon name="check" size={11} /> : <Glyph name={state === "not_asked" ? "minus" : "ask"} size={12} />}</i>
            <span>{r.topic}</span><small>{text}</small>
          </li>
        );
      })}
    </ul>
  );
}

/** Fireflies writes its summary as "- Topic: text" lines, Claude as sentences. */
export function Overview({ text }: { text: string }) {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  if (!lines.length || !lines.every((line) => /^[-•*] /.test(line))) return <p className={s.overview}>{text}</p>;
  return (
    <ul className={s.overviewList}>
      {lines.map((line) => {
        const [, lead, rest] = line.slice(2).match(/^([^:.]{2,40}):\s+(.+)$/) ?? [null, null, line.slice(2)];
        return <li key={line}>{lead && <b>{lead}</b>}{rest}</li>;
      })}
    </ul>
  );
}

/** The conversation as a chat. The first person to speak is on the left. */
export function Chat({ content, title }: { content: string; title: string }) {
  const turns = turnsOf(content);
  return (
    <div className={s.chat} tabIndex={0} role="group" aria-label={title}>
      {turns.map((turn, n) => (
        <div key={n} data-other={turn.speaker !== turns[0].speaker || undefined}><b>{turn.speaker}</b><p>{turn.text}</p></div>
      ))}
    </div>
  );
}

export function Transcript({ content }: { content: string }) {
  const title = "Full transcript";
  return (
    <details className={s.fold}>
      <summary><Icon name="chat" size={16} />{title}<Icon name="down" size={15} /></summary>
      <Chat content={content} title={title} />
    </details>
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
