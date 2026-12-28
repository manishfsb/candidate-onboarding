"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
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

/** The current minute, kept up to date while the page is open. `loaded` is the server's clock, for the first render. */
export function useNow(loaded: Date) {
  const minute = useSyncExternalStore(subscribe, () => Math.floor(Date.now() / MINUTE), () => Math.floor(loaded.getTime() / MINUTE));
  return new Date(minute * MINUTE);
}

/** A time in words that stays correct while the page is open. `now` is the server's clock, for the first render. */
export function RelativeTime({ at, end, now, as }: { at: Date; end?: Date; now: Date; as: keyof typeof TEXT }) {
  const current = useNow(now);
  return <time dateTime={at.toISOString()}>{TEXT[as](at, current, end)}</time>;
}

/** Loads the page's data again when someone comes back to it, because a booking can change in the meantime. */
export function RefreshOnReturn() {
  const router = useRouter();
  useEffect(() => {
    let last = 0;
    const refresh = () => {
      // Coming back to a tab can send both events at once.
      if (document.visibilityState !== "visible" || Date.now() - last < 1000) return;
      last = Date.now();
      router.refresh();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router]);
  return null;
}

/** Loads the page's data again at a set time, such as the end of an interview that is listed as upcoming. */
export function RefreshAt({ at }: { at: Date }) {
  const router = useRouter();
  const time = at.getTime();
  useEffect(() => {
    // Browsers cannot wait longer than 24 days in one go. An earlier refresh does no harm.
    const timer = setTimeout(() => router.refresh(), Math.min(Math.max(time - Date.now(), 0) + 1000, 24 * 86_400_000));
    return () => clearTimeout(timer);
  }, [router, time]);
  return null;
}
