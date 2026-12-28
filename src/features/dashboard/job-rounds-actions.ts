"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { RoundsError, saveRounds } from "./job-rounds";

export type RoundsState = { error?: string; saved?: boolean };

const ids = z.array(z.uuid().or(z.literal(""))).max(3);

export async function changeRounds(jobId: string, before: string[], _: RoundsState, form: FormData): Promise<RoundsState> {
  await requireAdmin();
  const input = z.object({ jobId: z.uuid(), before: ids, leads: ids }).safeParse({ jobId, before, leads: form.getAll("lead") });
  if (!input.success) return { error: "Reload the page and try again." };
  try {
    await saveRounds(await getDb(), input.data.jobId, input.data.leads, input.data.before);
  } catch (error) {
    if (!(error instanceof RoundsError)) throw error;
    return { error: error.message };
  }
  revalidatePath("/admin", "layout");
  return { saved: true };
}
