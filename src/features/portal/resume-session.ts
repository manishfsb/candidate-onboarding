import type { Contact } from "./contact";
import type { MatchResult } from "./role-matches";

/**
 * Carries a chosen resume from the Careers page to the application form, and between applications.
 * It lives in this tab's memory only: a reload clears it, and nothing is stored in the browser.
 */
interface ResumeSession {
  file?: File;
  contact?: Contact;
  result?: MatchResult;
}

let session: ResumeSession = {};

export const resumeSession = () => session;

/** Call this as soon as a file is chosen or removed. Forgets the last resume, so its details cannot come back. */
export const newResume = () => (session = {});

/** Keeps what was read, unless another file was chosen since `mine` was started, also on another page. */
export function keepResume(mine: ResumeSession, read: ResumeSession) {
  if (mine === session) Object.assign(mine, read);
}

type Reply<T> = { data: T; error?: undefined } | { data?: undefined; error: string };

/** Sends a resume to one of the two helpers. A failure becomes a sentence to show. */
export async function sendResume<T>(path: "details" | "matches", file: File, signal: AbortSignal): Promise<Reply<T>> {
  const unavailable = "We can’t read resumes right now.";
  try {
    const body = new FormData();
    body.set("resume", file);
    const response = await fetch(`/api/resume/${path}`, {
      method: "POST", body, signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
    });
    if (response.status === 429) return { error: "You’ve tried this several times. Please wait a few minutes." };
    const data = await response.json();
    return response.ok ? { data } : { error: data.errors?.resume ?? unavailable };
  } catch {
    return { error: unavailable };
  }
}
