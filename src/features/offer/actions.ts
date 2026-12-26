"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { TransitionError } from "@/lib/status";
import { Terms } from "./letter";
import { OfferError, approve, deliver, saveDraft, sign, withdraw } from "./service";

function message(error: unknown) {
  if (error instanceof OfferError || error instanceof TransitionError) return error.message;
  if (error instanceof z.ZodError) {
    const field = String(error.issues[0].path[0] ?? "details").replaceAll("_", " ");
    return `Check the ${field} and try again.`;
  }
  return "We couldn’t confirm the change. Refresh the page to check its status before trying again.";
}

export async function manage(id: string, revision: string, form: FormData) {
  await requireAdmin();
  try {
    z.uuid().parse(id);
    const db = await getDb();
    const intent = form.get("intent");
    if (intent === "draft" || intent === "standard") {
      const raw = String(form.get("base_salary"));
      if (!/^\d+(\.\d{1,2})?$/.test(raw)) return "Enter annual pay as a positive amount with up to two decimal places.";
      const terms = Terms.parse({ ...Object.fromEntries(form), base_salary: Number(raw) });
      await saveDraft(db, id, revision, terms, intent === "standard");
    } else if (intent === "withdraw") {
      await withdraw(db, id, revision, form);
    } else if (intent === "approve" || intent === "retry") {
      if (intent === "approve") await approve(db, id, revision, form);
      try {
        await deliver(db, id, revision);
      } catch {
        revalidatePath(`/admin/candidates/${id}`);
        return "Email delivery failed. Check the outbox and retry.";
      }
    } else return "Choose an offer action.";
    revalidatePath(`/admin/candidates/${id}`);
    return "";
  } catch (error) {
    return message(error);
  }
}

export async function accept(token: string, hash: string, form: FormData) {
  try {
    const db = await getDb();
    const h = await headers();
    const ip = process.env.VERCEL ? h.get("x-vercel-forwarded-for") : h.get("x-forwarded-for")?.split(",").at(-1);
    const result = await sign(db, token, hash, form, ip?.trim() ?? "", h.get("user-agent") ?? "");
    if (result) {
      revalidatePath(`/admin/candidates/${result.id}`);
      // An email failure must never ask the candidate to sign again.
      await deliver(db, result.id, result.revision).catch(() => {});
    }
    revalidatePath(`/offer/${token}`);
    return "";
  } catch (error) {
    return message(error);
  }
}
