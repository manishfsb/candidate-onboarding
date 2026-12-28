"use client";

import { useActionState, useState } from "react";
import type { FormState } from "./actions";
import { formatDay, formatHour, useZone } from "./local-times";
import { zoneLabel } from "./zones";
import s from "./scheduling.module.css";

type Action = (state: FormState, form: FormData) => Promise<FormState>;
interface Option {
  id: string;
  start: string;
  end: string;
}

/** Nothing is booked by opening a page. Email scanners open links, but they do not press buttons. */
export function PickForm({ options, action, label, fallbackZone }: {
  options: Option[]; action: Action; label: string; fallbackZone: string;
}) {
  const [state, submit, pending] = useActionState(action, {});
  const zone = useZone(fallbackZone);
  return (
    <form action={submit}>
      <input type="hidden" name="timezone" value={zone} />
      <fieldset className={s.options}>
        <legend suppressHydrationWarning>Time zone: {zoneLabel(zone, new Date(options[0].start))}</legend>
        {options.map((option) => (
          <label key={option.id}>
            <input type="radio" name="slot" value={option.id} required />
            <span suppressHydrationWarning>{formatDay(option.start, zone)}</span>
            <strong suppressHydrationWarning>{formatHour(option.start, zone)} to {formatHour(option.end, zone, true)}</strong>
          </label>
        ))}
      </fieldset>
      {state.error && <p role="alert" className={s.error}>{state.error}</p>}
      <button type="submit" disabled={pending} className={s.primary}>{pending ? "Saving..." : label}</button>
    </form>
  );
}

/** A single button that needs no other input. */
export function ActionButton({ action, label }: { action: () => Promise<void>; label: string }) {
  const [, submit, pending] = useActionState(action, undefined);
  return <form action={submit}><button type="submit" disabled={pending} className={s.secondary}>{pending ? "Saving..." : label}</button></form>;
}

export function MessageForm({ action, label, title, hint, placeholder, required, fallbackZone, maxLength, seen }: {
  action: Action; label: string; title: string; hint: string; placeholder: string;
  required: boolean; fallbackZone: string; maxLength: number;
  /** The times this answer is about. */
  seen?: string[];
}) {
  const [state, submit, pending] = useActionState(action, {});
  const zone = useZone(fallbackZone);
  return (
    <form action={submit} className={s.message}>
      {seen && <input type="hidden" name="seen" value={seen.join(",")} />}
      <input type="hidden" name="timezone" value={zone} />
      <label htmlFor="message">{title}</label>
      <p id="message-hint">{hint}</p>
      <textarea id="message" name="message" aria-describedby="message-hint" rows={3} maxLength={maxLength}
        required={required} placeholder={placeholder} defaultValue={state.text} key={state.text} />
      {state.error && <p role="alert" className={s.error}>{state.error}</p>}
      <button type="submit" disabled={pending} className={s.secondary}>{pending ? "Sending..." : label}</button>
    </form>
  );
}

/** The last resort: the recruiter called and enters the time they agreed. */
export function PhoneForm({ action, place }: { action: Action; place: string }) {
  const [state, submit, pending] = useActionState(action, {});
  // Kept here, or an error would empty both fields.
  const [day, setDay] = useState("");
  const [time, setTime] = useState("");
  return (
    <form action={submit} className={s.phone}>
      <strong>Agreed a time by phone?</strong>
      <div>
        <input type="date" name="day" required aria-label="Day" value={day} onChange={(e) => setDay(e.target.value)} />
        <input type="time" name="time" required step={900} aria-label={`Start time in ${place}`} value={time} onChange={(e) => setTime(e.target.value)} />
        <span>{place}</span>
        <button type="submit" disabled={pending}>{pending ? "Booking..." : "Book it"}</button>
      </div>
      {state.error && <p role="alert" className={s.error}>{state.error}</p>}
    </form>
  );
}
