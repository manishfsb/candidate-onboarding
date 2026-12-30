import { useSyncExternalStore } from "react";
import type { Contact } from "./contact";
import type { MatchResult } from "./role-matches";

type Purpose = "details" | "matches";

interface ResumeSession {
  file?: File;
  contact?: Contact;
  result?: MatchResult;
  reading?: Purpose;
  error?: string;
  isMock?: boolean;
  /** Where the person wants to work. Undefined = anywhere. */
  place?: string;
  /** Ids of the roles applied to in this tab. They are not suggested again. */
  applied?: string[];
}

// In-memory only. Every page in the tab observes the same read, even while navigating.
const empty: ResumeSession = {};
let session = empty;
let request: AbortController | undefined;
const listeners = new Set<() => void>();
const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
};

export const resumeSession = () => session;
export const useResumeSession = () => useSyncExternalStore(subscribe, resumeSession, () => empty);

function publish(next: ResumeSession) {
  session = next;
  listeners.forEach((notify) => notify());
  return next;
}

export function newResume(next: ResumeSession = {}) {
  request?.abort();
  return publish(next);
}

/** Both stay when the file is replaced. */
const choices = () => ({ place: session.place, applied: session.applied });

export const markApplied = (jobId: string) => publish({ ...session, applied: [...(session.applied ?? []), jobId] });

/** Compares again when there are matches for another place, or some on the way. */
export async function choosePlace(place: string | undefined, maxBytes: number) {
  const { file, result, reading } = session;
  publish({ ...session, place });
  if (file && (result || reading)) await chooseResume(file, "matches", maxBytes);
}

/** A late success or refusal can never change a newer selection. */
export function keepResume(mine: ResumeSession, read: ResumeSession) {
  if (mine === session) publish({ ...mine, ...read });
}

export async function chooseResume(file: File, purpose: Purpose, maxBytes: number) {
  if (!file.size || file.size > maxBytes) {
    newResume({ ...choices(), error: file.size ? `Choose a résumé no larger than ${maxBytes / 1024 ** 2} MB.` : "Choose a non-empty PDF or DOCX." });
    return;
  }
  const mine = newResume({ ...choices(), file, reading: purpose });
  request = new AbortController();
  const unavailable = "We can’t read résumés right now.";
  try {
    const body = new FormData();
    body.set("resume", file);
    if (mine.place) body.set("place", mine.place);
    const response = await fetch(`/api/resume/${purpose}`, {
      method: "POST", body, signal: AbortSignal.any([request.signal, AbortSignal.timeout(60_000)]),
    });
    if (!response.ok) {
      // Only transient failures allow a manual application with the same file.
      const refused = response.status >= 400 && response.status < 500 && response.status !== 429;
      const reply = await response.json().catch(() => null);
      const error = response.status === 429 ? "You’ve tried this several times. Please wait a few minutes."
        : reply?.errors?.resume ?? reply?.errors?.form ?? unavailable;
      keepResume(mine, { reading: undefined, file: refused ? undefined : file, error });
      return;
    }
    const data = await response.json();
    keepResume(mine, {
      reading: undefined, contact: data.contact, isMock: data.isMock,
      result: purpose === "matches" ? data : undefined,
    });
  } catch {
    keepResume(mine, { reading: undefined, error: unavailable });
  }
}
