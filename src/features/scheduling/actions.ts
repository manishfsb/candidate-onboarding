"use server";

import { refresh, revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getDb, type Db } from "@/lib/db";
import { closeInterview, resetOptions, resolveNotice } from "./cancel";
import { checkInterview } from "./jobs";
import { beginScheduling } from "./offer";
import { approveTime, askForTime, declineTimes, keepBooked, pickOpenTime, pickTime, ScheduleError } from "./respond";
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

export async function chooseTime(token: string, _state: FormState, form: FormData): Promise<FormState> {
  if (!field(form, "slot")) return { error: "Choose a time first." };
  const [slot, timezone] = [field(form, "slot"), field(form, "timezone") || null];
  // A suggested time has an id because it is held. Any other free time is sent as its start.
  const [note, move] = [field(form, "message"), field(form, "move") === "1"];
  const result = await respond(form, (db) =>
    UUID.test(slot) ? pickTime(db, String(token), slot, timezone, note) : pickOpenTime(db, String(token), slot, timezone, note, move));
  // Back from the calendar to the booking.
  if (move && !result.error) redirect(`/interview/${encodeURIComponent(String(token))}`);
  return result;
}

export async function keepTime(token: string) {
  await respond(new FormData(), (db) => keepBooked(db, String(token)));
}

export async function requestTime(token: string, _state: FormState, form: FormData): Promise<FormState> {
  return respond(form, (db) => askForTime(db, String(token), field(form, "message"), field(form, "timezone") || null));
}

export async function approve(token: string, _state: FormState, form: FormData): Promise<FormState> {
  if (!field(form, "slot")) return { error: "Choose a time first." };
  return respond(form, (db) => approveTime(db, String(token), field(form, "slot")));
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

export async function checkNow(interviewId: string) {
  await requireAdmin();
  await checkInterview(await getDb(), checkId(interviewId));
  showChanges();
}

export async function sendNewTimes(interviewId: string) {
  await requireAdmin();
  if (await resetOptions(await getDb(), checkId(interviewId), true)) await settle(interviewId);
  showChanges();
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
