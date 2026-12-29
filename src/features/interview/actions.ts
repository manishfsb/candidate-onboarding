"use server";

import { refresh, revalidatePath } from "next/cache";
import { after } from "next/server";
import { beginScheduling } from "@/features/scheduling";
import { findInterview } from "@/features/scheduling/store";
import { requireAdmin } from "@/lib/auth";
import { getDb, type Db } from "@/lib/db";
import { PersonalTopic, savePlan } from "./plan";
import { FeedbackError, finishWithoutFeedback, reportNotHeld, settleFeedback, submitFeedback } from "./feedback";
import { advance } from "./flow";
import { loadSample, saveNotes, setRecording } from "./notes";
import { resetSteps, type StepName } from "./steps";
import { loadRound } from "./store";

export interface FormState {
  error?: string;
  /** The plan as it was last saved, to show whether something changed since. */
  saved?: string;
  /** The topic that cannot be saved. */
  wrong?: string;
  /** Put back in the form after an error. */
  notes?: string;
  reason?: string;
  recommendation?: string;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const field = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};

/** The link's token is the permission. Claude runs after the page has answered. */
async function respond(form: FormData, change: (db: Db) => Promise<string>): Promise<FormState> {
  try {
    const interviewId = await change(await getDb());
    after(() => advance(interviewId));
  } catch (error) {
    if (!(error instanceof FeedbackError)) throw error;
    refresh();
    return { error: error.message, notes: field(form, "notes"), reason: field(form, "reason"), recommendation: field(form, "recommendation") };
  }
  refresh();
  return {};
}

export async function sendFeedback(token: string, _state: FormState, form: FormData): Promise<FormState> {
  const topics = form.getAll("topic").map((topic, n) => ({ topic: String(topic), note: field(form, `note_${n}`), stars: Number(field(form, `stars_${n}`)) || null }));
  return respond(form, (db) => submitFeedback(db, String(token), { recommendation: field(form, "recommendation"), notes: field(form, "notes"), topics }));
}

export async function sendPlan(token: string, state: FormState, form: FormData): Promise<FormState> {
  try {
    await savePlan(await getDb(), String(token), {
      plan: field(form, "plan"), forEveryone: field(form, "everyone") === "on",
    });
  } catch (error) {
    if (!(error instanceof FeedbackError)) throw error;
    return { error: error.message, wrong: error instanceof PersonalTopic ? error.title : undefined, saved: state.saved };
  }
  refresh();
  return { saved: field(form, "plan") };
}

export async function answerFlags(token: string, _state: FormState, form: FormData): Promise<FormState> {
  return respond(form, async (db) => (await settleFeedback(db, String(token), { notes: field(form, "notes"), reason: field(form, "reason") })).id);
}

export async function notHeld(token: string, _state: FormState, form: FormData): Promise<FormState> {
  return respond(form, (db) => reportNotHeld(db, String(token), field(form, "reason")));
}

/** From the candidate's booking page. The link's token is the permission. */
export async function chooseRecording(candidateToken: string, allowed: boolean) {
  const db = await getDb();
  const interview = await findInterview(db, "candidate_token", String(candidateToken));
  // The page also offers this while the interviewer is asked to confirm the time.
  if (interview && ["awaiting_interviewer", "confirmed", "completed"].includes(interview.status)) await setRecording(db, interview.id, allowed === true);
  refresh();
}

// For recruiters, from the candidate profile.

async function admin(interviewId: string, change: (db: Db) => Promise<unknown>) {
  await requireAdmin();
  if (!UUID.test(String(interviewId))) throw new Error("Invalid id");
  await change(await getDb());
  after(() => advance(interviewId));
  revalidatePath("/admin", "layout");
}

const RETRY: StepName[] = ["guide", "guide_email", "notetaker", "notes", "ask", "ready", "remind", "analysis", "analysis_again", "check", "compare", "summary"];

export async function retry(interviewId: string, step: StepName) {
  await admin(interviewId, async (db) => { if (RETRY.includes(step)) await resetSteps(db, interviewId, [step]); });
}

export async function recordingFor(interviewId: string, allowed: boolean) {
  await admin(interviewId, (db) => setRecording(db, interviewId, allowed === true));
}

/** One interview more than planned. The candidate gets the interviewer's free times by email, the same way as for a planned round. */
export async function scheduleExtra(applicationId: string, afterInterviewId: string) {
  await requireAdmin();
  if (!UUID.test(String(applicationId)) || !UUID.test(String(afterInterviewId))) throw new Error("Invalid id");
  await beginScheduling(applicationId, { extraAfter: afterInterviewId });
  revalidatePath("/admin", "layout");
}

export async function markFinished(interviewId: string, form: FormData) {
  await admin(interviewId, (db) => finishWithoutFeedback(db, interviewId, field(form, "note")));
}

export async function pasteTranscript(interviewId: string, form: FormData) {
  await admin(interviewId, async (db) => {
    const content = field(form, "transcript").trim();
    const round = await loadRound(db, interviewId);
    if (content.length < 50 || !round || !["confirmed", "completed"].includes(round.i.status)) return;
    await saveNotes(db, interviewId, { externalId: `pasted:${interviewId}`, meetingLink: null, content, summary: "", isMock: false }, "pasted");
  });
}

export async function useSample(interviewId: string) {
  await admin(interviewId, async (db) => {
    const round = await loadRound(db, interviewId);
    if (round?.i.status === "completed" && !round.transcript) await loadSample(db, interviewId);
  });
}
