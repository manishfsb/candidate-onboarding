"use client";

import { useSyncExternalStore } from "react";

const never = () => () => {};
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/**
 * The visitor's time zone. The server does not know it, so the first draw uses `fallback`.
 * Node and browsers can name a zone differently ("GMT", "UTC"), so elements that show these
 * times have suppressHydrationWarning.
 */
export function useZone(fallback: string) {
  return useSyncExternalStore(never, browserZone, () => fallback);
}

export const formatDay = (iso: string, timeZone: string) =>
  new Date(iso).toLocaleDateString("en-US", { timeZone, weekday: "long", month: "long", day: "numeric" });
// Node and browsers put different spaces before AM and PM.
export const formatHour = (iso: string, timeZone: string, named = false) =>
  new Date(iso).toLocaleTimeString("en-US", {
    timeZone, hour: "numeric", minute: "2-digit", ...(named && { timeZoneName: "short" }),
  }).replace(/\s/g, " ");

export function When({ start, end, fallback }: { start: string; end: string; fallback: string }) {
  const zone = useZone(fallback);
  return (
    <time dateTime={start} suppressHydrationWarning>
      {formatDay(start, zone)}, {formatHour(start, zone)} to {formatHour(end, zone, true)}
    </time>
  );
}
