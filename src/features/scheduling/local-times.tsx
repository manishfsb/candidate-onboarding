"use client";

import { useSyncExternalStore } from "react";
import { currentName, isTimezone, zoneShort } from "./zones";

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const deviceZone = () => currentName(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");

/** Kept per page, so a candidate's choice never changes what an interviewer sees in the same browser. */
const chosen = new Map<string, string>();
const key = () => `interview-time-zone:${location.pathname}`;
function chosenZone(): string | null {
  const now = chosen.get(key());
  if (now) return now;
  try {
    const saved = localStorage.getItem(key());
    return saved && isTimezone(saved) ? saved : null;
  } catch {
    return null; // Storage can be switched off. The choice then lasts until the page is closed.
  }
}
export function setZone(zone: string) {
  chosen.set(key(), zone);
  try {
    localStorage.setItem(key(), zone);
  } catch {}
  for (const listener of listeners) listener();
}

/**
 * The time zone someone picked on this page, or else the one of their device. The server knows
 * neither, so the first draw uses `fallback`. Node and browsers can name a zone differently, so
 * elements that show these times have suppressHydrationWarning.
 */
export function useZone(fallback: string) {
  return useSyncExternalStore(subscribe, () => chosenZone() ?? deviceZone(), () => fallback);
}
export const useDeviceZone = (fallback: string) => useSyncExternalStore(subscribe, deviceZone, () => fallback);

export const formatDay = (iso: string, timeZone: string) =>
  new Date(iso).toLocaleDateString("en-US", { timeZone, weekday: "long", month: "long", day: "numeric" });
// Node and browsers put different spaces before AM and PM.
export const formatHour = (iso: string, timeZone: string, named = false) =>
  new Date(iso).toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ") +
  (named ? ` ${zoneShort(timeZone, new Date(iso))}` : "");

export function When({ start, end, fallback }: { start: string; end: string; fallback: string }) {
  const zone = useZone(fallback);
  return (
    <time dateTime={start} suppressHydrationWarning>
      {formatDay(start, zone)}, {formatHour(start, zone)} to {formatHour(end, zone, true)}
    </time>
  );
}
