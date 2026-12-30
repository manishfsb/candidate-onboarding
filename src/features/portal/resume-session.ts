import { useSyncExternalStore } from "react";
import type { Contact } from "./contact";
import type { MatchResult, ResumeFacts } from "./role-matches";

interface ResumeSession {
  file?: File;
  contact?: Contact;
  isMock?: boolean;
  /** Claude is reading the file. */
  reading?: boolean;
  /** The file could not be read. */
  error?: string;
  /** What Claude read, kept so that another place is compared without reading the file again. */
  facts?: ResumeFacts;
  /** Claude is comparing the facts with the roles in the chosen place. */
  comparing?: boolean;
  matchError?: string;
  /** Matches by place, so going back to a place is instant. "" = anywhere. */
  results?: Record<string, MatchResult>;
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
}

export function newResume(next: ResumeSession = {}) {
  request?.abort();
  request = undefined;
  publish(next);
}

/** Both stay when the file is replaced. */
const choices = () => ({ place: session.place, applied: session.applied });

export const markApplied = (jobId: string) => publish({ ...session, applied: [...(session.applied ?? []), jobId] });

/** Returns nothing when a newer request has started, so a late answer can never change it. */
async function send(path: string, fields: Record<string, string | File>) {
  request?.abort();
  const mine = request = new AbortController();
  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) body.set(name, value);
  let status = 0, ok = false, reply = null;
  try {
    const response = await fetch(`/api/resume/${path}`, {
      method: "POST", body, signal: AbortSignal.any([mine.signal, AbortSignal.timeout(60_000)]),
    });
    ({ status, ok } = response);
    reply = await response.json().catch(() => null);
  } catch { /* No connection, or too slow. */ }
  if (mine !== request) return;
  return { ok: ok && reply !== null, status, reply };
}

const TOO_OFTEN = "You’ve tried this several times. Please wait a few minutes.";

export async function chooseResume(file: File, purpose: "details" | "matches", maxBytes: number) {
  if (!file.size || file.size > maxBytes) {
    newResume({ ...choices(), error: file.size ? `Choose a résumé no larger than ${maxBytes / 1024 ** 2} MB.` : "Choose a non-empty PDF or DOCX." });
    return;
  }
  newResume({ ...choices(), file, reading: true });
  const answer = await send(purpose === "matches" ? "facts" : "details", { resume: file });
  if (!answer) return;
  const { ok, status, reply } = answer;
  if (!ok) {
    // Only transient failures allow a manual application with the same file.
    const refused = status >= 400 && status < 500 && status !== 429;
    const error = status === 429 ? TOO_OFTEN : reply?.errors?.resume ?? reply?.errors?.form ?? "We can’t read résumés right now.";
    publish({ ...session, reading: undefined, file: refused ? undefined : file, error });
    return;
  }
  publish({ ...session, reading: undefined, contact: reply.contact, isMock: reply.isMock, facts: reply.facts });
  if (purpose === "matches") await compare();
}

/** Uses the place chosen by now, which may have changed while the file was read. */
async function compare() {
  const { facts, place, results } = session;
  const known = results?.[place ?? ""];
  publish({ ...session, comparing: !known, matchError: undefined });
  if (known) {
    request?.abort(); // Another place may still be on its way.
    request = undefined;
    return;
  }
  const answer = await send("matches", { facts: JSON.stringify(facts), ...(place && { place }) });
  if (!answer) return;
  const { ok, status, reply } = answer;
  publish({
    ...session, comparing: undefined,
    ...(ok
      ? { results: { ...session.results, [place ?? ""]: reply } }
      : {
          matchError: status === 429 ? TOO_OFTEN : "We can’t compare roles right now.",
          // The server did not accept the facts, so the next try reads the file again.
          facts: status === 400 ? undefined : facts,
        }),
  });
}

/** The file is never read again for another place. While it is being read, the place is only noted. */
export async function choosePlace(place: string | undefined) {
  publish({ ...session, place });
  if (session.facts) await compare();
}

export async function findMatches(maxBytes: number) {
  if (session.facts) await compare();
  else if (session.file) await chooseResume(session.file, "matches", maxBytes);
}
