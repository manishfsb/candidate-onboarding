"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { isLive } from "@/lib/config";
import { getDb } from "@/lib/db";
import { ONBOARDING_CHECKS, TransitionError } from "@/lib/status";
import { advance, handleJoin, linkAccount, OnboardingError, recordCheck, releaseStuck, saveTasks, withdrawHire } from "./flow";
import { findHire } from "./store";

const by = z.string().trim().min(2, "Enter your name.").max(200);
const note = z.string().trim().max(500, "Shorten the note to 500 characters.");
const Input = z.discriminatedUnion("intent", [
  z.object({ intent: z.literal("check"), check: z.enum(ONBOARDING_CHECKS), result: z.enum(["open", "cleared", "failed"]), note, by }),
  z.object({ intent: z.literal("link"), email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address.")), by }),
  z.object({ intent: z.literal("greeting"), note }),
  z.object({ intent: z.literal("withdraw"), reason: z.string().trim().min(1, "Enter a reason.").max(2000), by }),
  z.object({
    intent: z.literal("tasks"), by,
    tasks: z.string().max(2000).transform((text) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))
      .refine((list) => list.length >= 1 && list.length <= 7, "Enter one to seven tasks, one per line."),
  }),
  z.object({ intent: z.literal("retry") }),
  z.object({ intent: z.literal("simulate") }),
]);

/** Everything HR can do on the profile. Returns a message to show, or "" when it worked. */
export async function manageOnboarding(id: string, form: FormData): Promise<string> {
  await requireAdmin();
  if (!z.uuid().safeParse(id).success) return "Application not found.";
  // The check buttons send both values at once, such as "background:cleared".
  const fields = Object.fromEntries(form);
  const [check, result] = String(fields.set ?? "").split(":");
  const parsed = Input.safeParse(check ? { ...fields, intent: "check", check, result } : fields);
  if (!parsed.success) return parsed.error.issues[0].message;
  const input = parsed.data;
  try {
    const db = await getDb();
    if (input.intent === "check") await recordCheck(db, id, input);
    if (input.intent === "link") await linkAccount(db, id, input.email, input.by);
    if (input.intent === "tasks") await saveTasks(db, id, input.tasks, input.by);
    if (input.intent === "retry") await releaseStuck(db, id);
    if (input.intent === "withdraw") await withdrawHire(db, id, input.by, input.reason);
    if (input.intent === "greeting") {
      const [saved] = await db.query(
        "update onboarding set manager_note = $2 where application_id = $1 and welcome_message is null returning 1", [id, input.note || null]);
      if (!saved) return "The welcome message has already been written.";
    }
    if (input.intent === "simulate") {
      if (isLive.slack()) return "Slack is connected, so joins are not simulated.";
      const hire = await findHire(db, id);
      if (hire?.row?.invited_email) await handleJoin(db, { user: `mock-user-${id}`, email: hire.row.invited_email, name: hire.name });
    }
    // A failed step is saved and shown on the panel.
    await advance(id);
    return "";
  } catch (error) {
    if (error instanceof OnboardingError || error instanceof TransitionError) return error.message;
    console.error("Onboarding action failed:", error instanceof Error ? error.message : error);
    return "We couldn’t confirm the change. Refresh the page to check it before trying again.";
  } finally {
    revalidatePath(`/admin/candidates/${id}`);
    revalidatePath("/admin", "layout");
  }
}
