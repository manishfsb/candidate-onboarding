"use client";

import { useSyncExternalStore } from "react";
import { ageOf, agoText, untilText } from "./relative";

const MINUTE = 60_000;

function subscribe(onChange: () => void) {
  const timer = setInterval(onChange, 10_000);
  // Browsers slow timers down in hidden tabs, so coming back updates at once.
  document.addEventListener("visibilitychange", onChange);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onChange);
  };
}

const TEXT: Record<"ago" | "until" | "age", (at: Date, now: Date, end?: Date) => string> = { ago: agoText, until: untilText, age: ageOf };

/** A time in words that stays correct while the page is open. `now` is the server's clock, for the first render. */
export function RelativeTime({ at, end, now, as }: { at: Date; end?: Date; now: Date; as: keyof typeof TEXT }) {
  const minute = useSyncExternalStore(subscribe, () => Math.floor(Date.now() / MINUTE), () => Math.floor(now.getTime() / MINUTE));
  return <time dateTime={at.toISOString()}>{TEXT[as](at, new Date(minute * MINUTE), end)}</time>;
}
