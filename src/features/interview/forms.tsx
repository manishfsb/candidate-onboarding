"use client";

import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { MockLabel } from "@/components/panel";
import { Icon } from "@/features/dashboard/icons";
import type { FormState } from "./actions";
import type { Planned } from "./analysis";
import type { Fact, Question } from "./guide";
import { shorten, TOPIC_LABELS } from "./labels";
import { Star, Glyph, type GlyphName } from "./symbols";
import s from "./interview.module.css";

type Action = (state: FormState, form: FormData) => Promise<FormState>;

// The plan, before the interview --------------------------------------------

type Row = Question & { key: number };
const strip = (rows: Row[]) => JSON.stringify(rows.map(({ title, question, topic, about, listen_for, from_earlier }) => ({ title, question, topic, about, listen_for, from_earlier })));

/** The topics on the left, and what they do not cover yet on the right. */
export function PlanForm({ action, questions, suggestions, max, source, children }: {
  action: Action; questions: Question[]; suggestions: Fact[]; max: number; source: React.ReactNode; children: React.ReactNode;
}) {
  const [state, submit, pending] = useActionState(action, {});
  const next = useRef(questions.length);
  const [rows, setRows] = useState<Row[]>(() => questions.map((q, key) => ({ ...q, key })));
  const [first] = useState(() => strip(rows));
  const [all, setAll] = useState(false);
  const plan = strip(rows);
  const saved = plan === (state.saved ?? first);

  const change = (key: number, part: Partial<Question>) => setRows((all) => all.map((row) => (row.key === key ? { ...row, ...part } : row)));
  const add = (question: Question) => setRows((all) => (all.length < max ? [...all, { ...question, key: next.current++ }] : all));
  const move = (from: number, to: number) => setRows((all) => {
    const copy = [...all];
    copy.splice(to, 0, ...copy.splice(from, 1));
    return copy;
  });
  const open = suggestions.filter((fact) => !rows.some((row) => row.about === fact.text));

  return (
    <div className={s.grid}>
      <form className={s.card} onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        startTransition(() => submit(form));
      }}>
        <header className={s.cardHead}>
          <h2>Your interview plan</h2>
          <span className={s.tag} data-tone={saved ? "ok" : "wait"}>{saved ? <><Icon name="check" size={13} /> Saved</> : <><Icon name="pen" size={13} /> Not saved</>}</span>
        </header>
        {source}
        <input type="hidden" name="plan" value={plan} />
        <div className={s.columnsHead} aria-hidden="true"><span>What you will ask</span><span>A strong answer</span></div>
        <ol className={s.topics}>
          {rows.map((row, n) => {
            const wrong = state.wrong !== undefined && state.wrong === row.title.trim();
            return (
              <li key={row.key} data-wrong={wrong || undefined}>
                <span className={s.number}>{n + 1}</span>
                <div className={s.ask}>
                  <input aria-label={`Topic ${n + 1}`} aria-invalid={wrong} value={row.title} maxLength={80} placeholder="Topic, such as: Working with customers" onChange={(e) => change(row.key, { title: e.target.value })} />
                  <textarea aria-label={`Question for topic ${n + 1}`} value={row.question} maxLength={500} rows={1} placeholder="What will you ask?" onChange={(e) => change(row.key, { question: e.target.value })} />
                </div>
                <p className={s.why} title={row.about || undefined}>
                  <span className={s.chip} data-topic={row.topic}>{TOPIC_LABELS[row.topic]}</span>
                  {row.about && row.topic !== "role" && <small>{row.about}</small>}
                </p>
                <textarea className={s.filled} aria-label={`A strong answer for topic ${n + 1}`} value={row.listen_for} maxLength={500} rows={2} placeholder="Add what you hope to hear" onChange={(e) => change(row.key, { listen_for: e.target.value })} />
                <div className={s.rowTools}>
                  <button type="button" aria-label={`Move topic ${n + 1} up`} disabled={n === 0} onClick={() => move(n, n - 1)}><Icon name="down" size={15} /></button>
                  <button type="button" aria-label={`Move topic ${n + 1} down`} disabled={n === rows.length - 1} onClick={() => move(n, n + 1)}><Icon name="down" size={15} /></button>
                  <button type="button" aria-label={`Remove topic ${n + 1}`} onClick={() => setRows((all) => all.filter((other) => other.key !== row.key))}><Icon name="x" size={13} /></button>
                </div>
              </li>
            );
          })}
        </ol>
        {rows.length < max
          ? <button type="button" className={s.add} onClick={() => add({ title: "", question: "", topic: "own", about: "", listen_for: "" })}><Icon name="plus" size={16} /> Add a topic</button>
          : <p className={s.sub}>{max} topics is the most. Remove one to add another.</p>}
        {state.error && <p role="alert" className={s.error}>{state.error}</p>}
        <div className={s.foot}>
          <label className={s.check}><input type="checkbox" name="everyone" /> Reuse my general topics for the next candidates in this job</label>
          <button type="submit" disabled={pending} className={s.primary}>{pending ? "Checking..." : "Save plan"}</button>
        </div>
      </form>
      <aside className={s.side}>
        {open.length > 0 && (
          <section className={s.card}>
            <header className={s.sideHead}><i><Icon name="spark" size={17} /></i><div><h2>Also worth asking</h2><p>Not in your plan yet</p></div></header>
            <ul className={s.suggestions}>
              {open.slice(0, all ? undefined : 5).map((fact) => (
                <li key={fact.id}>
                  <div>{fact.topic !== "requirement" && <span className={s.chip} data-topic={fact.topic}>{TOPIC_LABELS[fact.topic]}</span>}{fact.is_mock && <> <MockLabel /></>}<p>{fact.text}</p></div>
                  <button type="button" aria-label={`Add: ${fact.text}`} disabled={rows.length >= max}
                    onClick={() => add({ title: fact.topic === "requirement" ? shorten(fact.text) : "", question: "", topic: fact.topic, about: fact.text, listen_for: "" })}><Icon name="plus" size={16} /></button>
                </li>
              ))}
            </ul>
            {open.length > 5 && <button type="button" className={s.more} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${open.length - 5} more`}</button>}
          </section>
        )}
        {children}
      </aside>
    </div>
  );
}

// The review, after the interview -------------------------------------------

const draftKey = (id: string) => `interview-review:${id}`;
const RATINGS = ["Poor", "Below what we need", "What we need", "Good", "Excellent"];

/** Keeps what was typed in this browser until it is sent, so a closed tab loses nothing. */
function useDraft(id: string) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    try {
      const draft: [string, string][] = JSON.parse(localStorage.getItem(draftKey(id)) ?? "[]");
      for (const [name, value] of draft) {
        const field = form.current?.elements.namedItem(name);
        if (field instanceof RadioNodeList || field instanceof HTMLTextAreaElement) field.value = value;
      }
    } catch {} // Storage can be switched off.
  }, [id]);
  const keep = () => {
    try {
      localStorage.setItem(draftKey(id), JSON.stringify([...new FormData(form.current!)]));
    } catch {}
  };
  return { form, keep };
}

export function ForgetDraft({ id }: { id: string }) {
  useEffect(() => {
    try { localStorage.removeItem(draftKey(id)); } catch {}
  }, [id]);
  return null;
}

export function ReviewForm({ action, id, name, topics, answers, max }: {
  action: Action; id: string; name: string; topics: Planned[]; answers: [string, string][]; max: { takeaways: number; note: number };
}) {
  const [state, submit, pending] = useActionState(action, {});
  const { form, keep } = useDraft(id);
  return (
    <form ref={form} className={s.card} onInput={keep} onSubmit={(event) => {
      event.preventDefault(); // Otherwise the form is emptied, also when it could not be saved.
      const data = new FormData(event.currentTarget);
      startTransition(() => submit(data));
    }}>
      <header className={s.cardHead} data-start><h2>Your review</h2><span className={s.tag}><Icon name="pen" size={13} /> Draft</span></header>
      <label htmlFor="notes" className={s.question}>What are your key takeaways from this interview?</label>
      <textarea id="notes" name="notes" className={s.filled} required minLength={20} maxLength={max.takeaways} rows={4} placeholder={`What did ${name} say or do that matters for this job?`} />

      <h3 className={s.question}>How do you rate {name} on the following?</h3>
      <ul className={s.rows}>
        {topics.map((topic, n) => (
          <li key={topic.title}>
            <div><div className={s.name} id={`topic-${n}`}>{topic.title}</div>{topic.question && <p title={topic.question}>{topic.question}</p>}</div>
            <div className={s.stars} role="radiogroup" aria-labelledby={`topic-${n}`}>
              {RATINGS.map((label, star) => (
                <label key={label} title={label}><input type="radio" name={`stars_${n}`} value={star + 1} aria-label={`${star + 1} of 5, ${label}`} /><Star /></label>
              ))}
              <label className={s.clear}><input type="radio" name={`stars_${n}`} value="" defaultChecked aria-label="No rating" /><span>Clear</span></label>
            </div>
            <input type="hidden" name="topic" value={topic.title} />
            <textarea name={`note_${n}`} className={s.filled} aria-label={`Note about ${topic.title}`} maxLength={max.note} rows={2} placeholder="Add a note" />
          </li>
        ))}
      </ul>
      <p className={s.sub}>Did not get to a topic? Leave it empty. It never counts against {name}.</p>

      <fieldset className={s.answer}>
        <legend className={s.question}>Should {name} continue to the next stage?</legend>
        <div>{answers.map(([value, label]) => (
          <label key={value} data-answer={value}><input type="radio" name="recommendation" value={value} required /><Glyph name={value as GlyphName} size={18} />{label}</label>
        ))}</div>
      </fieldset>
      {state.error && <p role="alert" className={s.error}>{state.error}</p>}
      <div className={s.foot}>
        <span className={s.sub}>Your draft stays in this browser until you submit it.</span>
        <button type="submit" disabled={pending} className={s.primary}>{pending ? "Submitting..." : "Submit review"}</button>
      </div>
    </form>
  );
}

export function FlagForm({ action, notes, maxLength }: { action: Action; notes: string; maxLength: number }) {
  const [state, submit, pending] = useActionState(action, {});
  return (
    <form action={submit} className={s.form}>
      <label htmlFor="notes">Your review</label>
      <textarea id="notes" name="notes" className={s.filled} required minLength={20} maxLength={maxLength} rows={8} defaultValue={state.notes ?? notes} />
      <label htmlFor="reason">Reason for keeping a passage <span>(only if you keep one)</span></label>
      <textarea id="reason" name="reason" className={s.filled} maxLength={1000} rows={2} defaultValue={state.reason} />
      {state.error && <p role="alert" className={s.error}>{state.error}</p>}
      <button type="submit" disabled={pending} className={s.primary}>{pending ? "Checking..." : "Save final review"}</button>
    </form>
  );
}

export function NotHeldForm({ action }: { action: Action }) {
  const [state, submit, pending] = useActionState(action, {});
  return (
    <details className={s.fold}>
      <summary><Icon name="calendar" size={16} />The interview did not take place<Icon name="down" size={15} /></summary>
      <form action={submit} className={s.form}>
        <label htmlFor="why">What happened? <span>(optional)</span></label>
        <input id="why" name="reason" className={s.filled} maxLength={500} defaultValue={state.reason} placeholder="For example: the candidate did not join" />
        {state.error && <p role="alert" className={s.error}>{state.error}</p>}
        <button type="submit" disabled={pending} className={s.secondary}>{pending ? "Saving..." : "Tell the recruiter"}</button>
      </form>
    </details>
  );
}
