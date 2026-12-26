"use client";

import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { Icon } from "@/features/dashboard/icons";
import type { FormState } from "./actions";
import type { Planned } from "./analysis";
import type { Fact, Question } from "./guide";
import { shorten, TOPIC_LABELS } from "./labels";
import s from "./interview.module.css";

type Action = (state: FormState, form: FormData) => Promise<FormState>;

// The plan, before the interview --------------------------------------------

type Row = Question & { key: number };
const strip = (rows: Row[]) => JSON.stringify(rows.map(({ title, question, topic, about, listen_for }) => ({ title, question, topic, about, listen_for })));

/** The topics on the left, and what they do not cover yet on the right. */
export function PlanForm({ action, questions, suggestions, max, source, children }: {
  action: Action; questions: Question[]; suggestions: Fact[]; max: number; source: React.ReactNode; children: React.ReactNode;
}) {
  const [state, submit, pending] = useActionState(action, {});
  const next = useRef(questions.length);
  const [rows, setRows] = useState<Row[]>(() => questions.map((q, key) => ({ ...q, key })));
  const [first] = useState(() => strip(rows));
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
          <div><h2>Your interview plan</h2>{source}</div>
          <span className={s.tag} data-tone={saved ? "ok" : "wait"}>{saved ? "Saved" : "Not saved"}</span>
        </header>
        <input type="hidden" name="plan" value={plan} />
        <ol className={s.topics}>
          {rows.map((row, n) => (
            <li key={row.key}>
              <div className={s.topicHead}>
                <span className={s.number}>{n + 1}</span>
                <input aria-label={`Topic ${n + 1}`} className={s.title} value={row.title} maxLength={80} placeholder="Topic, such as: Working with customers" onChange={(e) => change(row.key, { title: e.target.value })} />
                <button type="button" aria-label={`Move topic ${n + 1} up`} disabled={n === 0} onClick={() => move(n, n - 1)}><Icon name="down" size={16} /></button>
                <button type="button" aria-label={`Move topic ${n + 1} down`} disabled={n === rows.length - 1} onClick={() => move(n, n + 1)}><Icon name="down" size={16} /></button>
                <button type="button" aria-label={`Remove topic ${n + 1}`} onClick={() => setRows((all) => all.filter((other) => other.key !== row.key))}><Icon name="x" size={14} /></button>
              </div>
              <textarea aria-label={`Question for topic ${n + 1}`} value={row.question} maxLength={500} rows={2} placeholder="What will you ask?" onChange={(e) => change(row.key, { question: e.target.value })} />
              <label className={s.listen}><span>Strong answer</span>
                <textarea rows={1} value={row.listen_for} maxLength={500} placeholder="What a strong answer would contain" onChange={(e) => change(row.key, { listen_for: e.target.value })} />
              </label>
              {row.about && <p className={s.why}><b>{TOPIC_LABELS[row.topic]}</b> {row.about}</p>}
            </li>
          ))}
        </ol>
        {rows.length < max
          ? <button type="button" className={s.add} onClick={() => add({ title: "", question: "", topic: "own", about: "", listen_for: "" })}><Icon name="plus" size={16} /> Add a topic</button>
          : <p className={s.sub}>{max} topics is the most. Remove one to add another.</p>}
        <div className={s.foot}>
          {state.error && <p role="alert" className={s.error}>{state.error}</p>}
          {state.confirm && <label className={s.check}><input type="checkbox" name="confirmed" /> This question is about the job</label>}
          <label className={s.check}><input type="checkbox" name="everyone" /> Also start with my general topics for the next candidates in this job and round</label>
          <button type="submit" disabled={pending} className={s.primary}>{pending ? "Saving..." : "Save plan"}</button>
        </div>
      </form>
      <aside className={s.side}>
        {open.length > 0 && (
          <section className={s.dark}>
            <h2>Not in your plan yet</h2>
            <p>From the resume, the research and earlier rounds. Add what matters to you.</p>
            <ul>
              {open.map((fact) => (
                <li key={fact.id}>
                  <div><b>{TOPIC_LABELS[fact.topic]}</b>{fact.text}</div>
                  <button type="button" aria-label={`Add: ${fact.text}`} disabled={rows.length >= max}
                    onClick={() => add({ title: fact.topic === "requirement" ? shorten(fact.text) : "", question: "", topic: fact.topic, about: fact.text, listen_for: "" })}><Icon name="plus" size={16} /></button>
                </li>
              ))}
            </ul>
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
      <header className={s.cardHead}><h2>Your review</h2><span className={s.tag} data-tone="wait">Draft</span></header>
      <label htmlFor="notes" className={s.question}>Key takeaways</label>
      <p id="notes-hint" className={s.sub}>What did {name} say or do that matters for this job?</p>
      <textarea id="notes" name="notes" aria-describedby="notes-hint" required minLength={20} maxLength={max.takeaways} rows={5} />

      <h3 className={s.question}>Topics you planned</h3>
      <p className={s.sub}>Leave a topic without stars if you did not get to it. That does not count against {name}.</p>
      <ul className={s.ratings}>
        {topics.map((topic, n) => (
          <li key={topic.title}>
            <fieldset>
              <legend>{topic.title}</legend>
              <div className={s.stars}>
                <label className={s.none}><input type="radio" name={`stars_${n}`} value="" defaultChecked /><span>No rating</span></label>
                {RATINGS.map((label, star) => (
                  <label key={label} title={label}><input type="radio" name={`stars_${n}`} value={star + 1} aria-label={`${star + 1} of 5, ${label}`} /><Star /></label>
                ))}
              </div>
            </fieldset>
            {topic.question && <p className={s.sub}>{topic.question}</p>}
            <input type="hidden" name="topic" value={topic.title} />
            <textarea name={`note_${n}`} aria-label={`Note about ${topic.title}`} maxLength={max.note} rows={2} placeholder="What did they say? (optional)" />
          </li>
        ))}
      </ul>

      <fieldset className={s.answer}>
        <legend className={s.question}>Should {name} continue to the next stage?</legend>
        <div>{answers.map(([value, label]) => <label key={value}><input type="radio" name="recommendation" value={value} required /> {label}</label>)}</div>
      </fieldset>
      <div className={s.foot}>
        {state.error && <p role="alert" className={s.error}>{state.error}</p>}
        <button type="submit" disabled={pending} className={s.primary}>{pending ? "Saving..." : "Submit review"}</button>
      </div>
    </form>
  );
}

const Star = () => <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22"><path d="m12 3 2.7 5.8 6.3.8-4.6 4.4 1.2 6.3L12 17.2l-5.6 3.1L7.6 14 3 9.6l6.3-.8Z" /></svg>;

export function FlagForm({ action, notes, maxLength }: { action: Action; notes: string; maxLength: number }) {
  const [state, submit, pending] = useActionState(action, {});
  return (
    <form action={submit} className={s.form}>
      <label htmlFor="notes">Your review</label>
      <textarea id="notes" name="notes" required minLength={20} maxLength={maxLength} rows={10} defaultValue={state.notes ?? notes} />
      <label htmlFor="reason">Reason for keeping a passage <span>(only if you keep one)</span></label>
      <textarea id="reason" name="reason" maxLength={1000} rows={2} defaultValue={state.reason} />
      {state.error && <p role="alert" className={s.error}>{state.error}</p>}
      <button type="submit" disabled={pending} className={s.primary}>{pending ? "Checking..." : "Save final review"}</button>
    </form>
  );
}

export function NotHeldForm({ action }: { action: Action }) {
  const [state, submit, pending] = useActionState(action, {});
  return (
    <details className={s.fold}>
      <summary>The interview did not take place</summary>
      <form action={submit} className={s.form}>
        <label htmlFor="why">What happened? <span>(optional)</span></label>
        <input id="why" name="reason" maxLength={500} defaultValue={state.reason} placeholder="For example: the candidate did not join" />
        {state.error && <p role="alert" className={s.error}>{state.error}</p>}
        <button type="submit" disabled={pending} className={s.secondary}>{pending ? "Saving..." : "Tell the recruiter"}</button>
      </form>
    </details>
  );
}
