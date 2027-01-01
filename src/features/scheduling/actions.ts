"use server";

import { refresh, revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getDb, type Db } from "@/lib/db";
import { closeInterview, resetOptions, resolveNotice } from "./cancel";
import { beginScheduling } from "./offer";
import {
  approveTime, askForTime, bookByPhone, declineTimes, giveUpTime, keepBooked, moveTime, offerTimes, pickTime, refuseHours, ScheduleError, sendTimes, withdrawApplication,
} from "./respond";
import { settle } from "./settle";

export interface FormState {
  error?: string;
  /** Put back in the text box after an error. */
  text?: string;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const field = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};

/** The link's token is the permission. Google and email run after the page has answered. */
async function respond(form: FormData, change: (db: Db) => Promise<string>): Promise<FormState> {
  try {
    const interviewId = await change(await getDb());
    after(() => settle(interviewId));
  } catch (error) {
    if (!(error instanceof ScheduleError)) throw error;
    refresh();
    return { error: error.message, text: field(form, "message") };
  }
  refresh();
  return {};
}

const starts = (form: FormData) => form.getAll("slot").filter((value): value is string => typeof value === "string" && value !== "");

/** From the calendar: several times for the interviewer, or one new time for a booked interview. */
export async function chooseTimes(token: string, _state: FormState, form: FormData): Promise<FormState> {
  const chosen = starts(form);
  if (!chosen.length) return { error: "Choose a time first." };
  const [timezone, note, move] = [field(form, "timezone") || null, field(form, "message"), field(form, "move") === "1"];
  const result = await respond(form, (db) =>
    move ? moveTime(db, String(token), chosen[0], timezone, note) : sendTimes(db, String(token), chosen, timezone, note));
  // Back from the calendar to the booking.
  if (move && !result.error) redirect(`/interview/${encodeURIComponent(String(token))}`);
  return result;
}

/** One of the times that the interviewer offered. */
export async function chooseOffered(token: string, _state: FormState, form: FormData): Promise<FormState> {
  if (!field(form, "slot")) return { error: "Choose a time first." };
  return respond(form, (db) => pickTime(db, String(token), field(form, "slot"), field(form, "timezone") || null));
}

export async function keepTime(token: string, slotId: string) {
  await respond(new FormData(), (db) => keepBooked(db, String(token), String(slotId)));
}

export async function requestTime(token: string, _state: FormState, form: FormData): Promise<FormState> {
  return respond(form, (db) => askForTime(db, String(token), field(form, "message"), field(form, "timezone") || null));
}

export async function approve(token: string, _state: FormState, form: FormData): Promise<FormState> {
  if (!field(form, "slot")) return { error: "Choose a time first." };
  return respond(form, (db) => approveTime(db, String(token), field(form, "slot")));
}

/** The interviewer's own times, when none of the candidate's work. */
export async function offerOthers(token: string, question: string, _state: FormState, form: FormData): Promise<FormState> {
  const chosen = starts(form);
  if (!chosen.length) return { error: "Choose a time first." };
  const result = await respond(form, (db) => offerTimes(db, String(token), chosen, String(question)));
  if (!result.error) redirect(`/interview/review/${encodeURIComponent(String(token))}`);
  return result;
}

/** They cannot do that part of the day at all. */
export async function cannotDoHours(token: string, question: string) {
  await respond(new FormData(), (db) => refuseHours(db, String(token), String(question)));
}

/** The interviewer cannot make a booked interview any more. `slotId` = the booked time on their page. */
export async function moveBooked(token: string, slotId: string, _state: FormState, form: FormData): Promise<FormState> {
  const chosen = starts(form);
  if (!chosen.length) return { error: "Choose a time first." };
  const result = await respond(form, (db) => giveUpTime(db, String(token), chosen, String(slotId)));
  if (!result.error) redirect(`/interview/review/${encodeURIComponent(String(token))}`);
  return result;
}

export async function withdraw(token: string, _state: FormState, form: FormData): Promise<FormState> {
  const result = await respond(form, (db) => withdrawApplication(db, String(token), field(form, "message")));
  if (!result.error) redirect(`/interview/${encodeURIComponent(String(token))}`);
  return result;
}

export async function decline(token: string, _state: FormState, form: FormData): Promise<FormState> {
  return respond(form, (db) => declineTimes(db, String(token), field(form, "message"), field(form, "seen").split(",")));
}

// For recruiters, from the candidate profile.

function checkId(id: string) {
  if (!UUID.test(String(id))) throw new Error("Invalid id");
  return id;
}
const showChanges = () => revalidatePath("/admin", "layout");

export async function startNow(applicationId: string) {
  await requireAdmin();
  await beginScheduling(checkId(applicationId));
  showChanges();
}

export async function sendNewTimes(interviewId: string) {
  await requireAdmin();
  if (await resetOptions(await getDb(), checkId(interviewId), true)) await settle(interviewId);
  showChanges();
}

/** The last resort: a recruiter called the candidate and enters what they agreed. */
export async function bookAgreed(interviewId: string, _state: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  try {
    await bookByPhone(await getDb(), checkId(interviewId), field(form, "day"), field(form, "time"));
  } catch (error) {
    if (!(error instanceof ScheduleError)) throw error;
    showChanges();
    return { error: error.message };
  }
  // The recruiter stays on this page, so it waits for the invite and shows the result.
  await settle(interviewId);
  showChanges();
  return {};
}

export async function markHandled(interviewId: string) {
  await requireAdmin();
  await resolveNotice(await getDb(), checkId(interviewId));
  showChanges();
}

export async function cancelInterview(interviewId: string, form: FormData) {
  await requireAdmin();
  const note = field(form, "note").replaceAll("\0", "").trim().slice(0, 2000);
  if (!note) return;
  if (await closeInterview(await getDb(), checkId(interviewId), { note })) await settle(interviewId);
  showChanges();
}
