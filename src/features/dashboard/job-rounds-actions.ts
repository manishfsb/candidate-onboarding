"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { AffectsPeople, RoundsError, saveRounds } from "./job-rounds";

/** `ask` = save only after the recruiter agrees. `leads` = the choice it is about. */
export type RoundsState = { error?: string; saved?: boolean; ask?: { key: string; text: string; leads: string } };

const ids = z.array(z.uuid().or(z.literal(""))).max(3);

export async function changeRounds(jobId: string, before: string[], _: RoundsState, form: FormData): Promise<RoundsState> {
  await requireAdmin();
  const input = z.object({ jobId: z.uuid(), before: ids, leads: ids }).safeParse({ jobId, before, leads: form.getAll("lead") });
  if (!input.success) return { error: "Reload the page and try again." };
  try {
    await saveRounds(await getDb(), input.data.jobId, input.data.leads, input.data.before, String(form.get("agreed") ?? ""));
  } catch (error) {
    if (error instanceof AffectsPeople) return { ask: { key: error.key, text: error.message, leads: input.data.leads.join() } };
    if (!(error instanceof RoundsError)) throw error;
    return { error: error.message };
  }
  revalidatePath("/admin", "layout");
  return { saved: true };
}
