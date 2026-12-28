"use client";

import { createContext, useContext, useEffect, useSyncExternalStore } from "react";

import styles from "./workspace.module.css";

function subscribe(onChange: () => void) {
  window.addEventListener("focus", onChange);
  window.addEventListener("storage", onChange);
  window.addEventListener("time-format", onChange);
  return () => {
    window.removeEventListener("focus", onChange);
    window.removeEventListener("storage", onChange);
    window.removeEventListener("time-format", onChange);
  };
}

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

function clockPreference() {
  try { return localStorage.getItem("admin-clock") === "24"; }
  catch { return false; }
}

const Clock24 = createContext(false);
const ViewerZone = createContext<string | null>(null);

export function ViewerTimeZone({ children }: { children: React.ReactNode }) {
  const zone = useSyncExternalStore(subscribe, browserZone, () => null);
  const clock24 = useSyncExternalStore(subscribe, clockPreference, () => false);
  return <ViewerZone value={zone}><Clock24 value={clock24}>{children}</Clock24></ViewerZone>;
}

/** The viewer's time zone and clock. The server does not know them, so the first draw uses UTC, like the other times. */
export function useViewer() {
  return { zone: useContext(ViewerZone) ?? "UTC", clock24: useContext(Clock24) };
}

export function LocalTime({ at, dateOnly = false, initialDate }: { at: Date; dateOnly?: boolean; initialDate?: string }) {
  const timeZone = useContext(ViewerZone);
  const clock24 = useContext(Clock24);
  const iso = at.toISOString();
  // Node and browsers can choose different punctuation even for en-US in UTC.
  if (timeZone === null) {
    const date = initialDate ?? iso.slice(0, 10);
    return <time dateTime={iso}>{dateOnly ? date : `${date} ${iso.slice(11, 16)} UTC`}</time>;
  }
  const formatted = at.toLocaleString("en-US", {
    timeZone, month: "short", day: "numeric", year: "numeric",
    ...(!dateOnly && { hour: "numeric", minute: "2-digit", hour12: !clock24, timeZoneName: "short" }),
  });
  return <time dateTime={iso}>{formatted}</time>;
}

const DAY = 86_400_000;

/** A booked time in full, or how many days ago an interview was. Days change at the viewer's midnight. */
export function InterviewTime({ at, now, past }: { at: Date; now: Date; past: boolean }) {
  const zone = useContext(ViewerZone);
  const clock24 = useContext(Clock24);
  const timeZone = zone ?? "UTC";
  const iso = at.toISOString();
  if (past) {
    const day = (date: Date) => Date.parse(zone === null ? date.toISOString().slice(0, 10) : date.toLocaleDateString("en-CA", { timeZone }));
    const days = Math.max(0, Math.round((day(now) - day(at)) / DAY));
    return <time dateTime={iso}>{days === 0 ? "Today" : `${days} ${days === 1 ? "day" : "days"} ago`}</time>;
  }
  if (zone === null) return <time dateTime={iso}><span>{iso.slice(0, 10)}</span> <span>{iso.slice(11, 16)} UTC</span></time>;
  return <time dateTime={iso}>
    <span>{at.toLocaleDateString("en-US", { timeZone, weekday: "short", month: "short", day: "numeric" })}</span>{" "}
    <span>{at.toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit", hour12: !clock24, timeZoneName: "short" })}</span>
  </time>;
}

export function FilterZone({ zone, zoneLabel, hasDates }: { zone: string; zoneLabel: string; hasDates: boolean }) {
  const timeZone = useContext(ViewerZone) ?? zone;
  useEffect(() => {
    // Bookmarked links can have no zone or come from a different location.
    if (!hasDates || timeZone === zone) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("tz") === timeZone) return;
    url.searchParams.set("tz", timeZone);
    window.location.replace(url);
  }, [hasDates, timeZone, zone]);

  const name = timeZone === zone ? zoneLabel : new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longGeneric" })
    .formatToParts().find((part) => part.type === "timeZoneName")?.value;
  return (
    <span title={timeZone}>
      <input type="hidden" form="candidate-filters" name="tz" value={timeZone} />
      Dates in {timeZone === "UTC" ? "UTC" : name ?? timeZone}
    </span>
  );
}

export function TimePreference() {
  const zone = useContext(ViewerZone);
  const clock24 = useContext(Clock24);
  return <>
    <div className={styles.event}><strong>Browser time zone</strong><span>{zone?.replaceAll("_", " ")}</span></div>
    <label className={styles.event}><strong>Time format on this device</strong>
      <select className={styles.outline} value={clock24 ? "24" : "12"} onChange={e => {
        localStorage.setItem("admin-clock", e.target.value);
        window.dispatchEvent(new Event("time-format"));
      }}>
        <option value="12">12-hour</option><option value="24">24-hour</option>
      </select>
    </label>
  </>;
}
