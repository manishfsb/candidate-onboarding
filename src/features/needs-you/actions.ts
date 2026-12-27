"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { limits } from "./config";
import { previewInvites, sendInvites, startInvites, type InvitePreview } from "./invite";

const Ids = z.array(z.uuid()).min(1).max(limits.inviteAtOnce);

/** Who would be invited. Read when the recruiter opens the dialog, because it asks Google for free times. */
export async function loadInvites(): Promise<InvitePreview> {
  await requireAdmin();
  return previewInvites(await getDb());
}

/** For "Invite all" on the homepage. The form has one `applicationId` field for each name the recruiter saw. */
export async function inviteAll(form: FormData): Promise<{ message: string } | { error: string }> {
  await requireAdmin();
  const ids = Ids.safeParse(form.getAll("applicationId"));
  if (!ids.success) return { error: `Choose between 1 and ${limits.inviteAtOnce} people.` };
  const db = await getDb();
  const started = await startInvites(db, ids.data);
  after(() => sendInvites(db, started));
  revalidatePath("/admin", "layout");
  const { interviews: { length }, skipped } = started;
  return {
    message: `${length ? `Sending interview times to ${length} ${length === 1 ? "person" : "people"}.` : "Nobody was invited."}${
      skipped ? ` ${skipped} no longer ${skipped === 1 ? "needs" : "need"} an invitation.` : ""}`,
  };
}
