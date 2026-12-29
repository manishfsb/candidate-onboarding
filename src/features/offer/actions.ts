"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { advance } from "@/features/onboarding/flow";
import { requireAdmin } from "@/lib/auth";
import { getDb, type Db } from "@/lib/db";
import { TransitionError } from "@/lib/status";
import { Terms } from "./letter";
import { OfferEmail, OfferError, approve, deliver, hiringManager, lookup, readRequest, releaseStuck, requestTerms, revokeRequest, saveDraft, sign, withdraw } from "./service";

function message(error: unknown) {
  if (error instanceof OfferError || error instanceof TransitionError) return error.message;
  if (error instanceof z.ZodError) {
    const field = String(error.issues[0].path[0] ?? "details").replaceAll("_", " ");
    return `Check the ${field} and try again.`;
  }
  return "We couldn’t confirm the change. Refresh the page to check its status before trying again.";
}

async function run(db: Db, id: string, revision: string, form: FormData, link?: string): Promise<string> {
  const intent = form.get("intent");
  if (intent === "draft") {
    const typed = String(form.get("base_salary")).trim();
    const raw = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(typed) ? typed.replaceAll(",", "") : typed;
    if (!/^\d+(\.\d{1,2})?$/.test(raw)) return "Enter base pay as a positive amount with up to two decimal places.";
    await saveDraft(db, id, revision, Terms.parse({ ...Object.fromEntries(form), base_salary: Number(raw) }), link);
  } else if (intent === "ask") {
    try {
      // Without a name, the button is for the hiring manager we already know.
      const known = form.has("manager_name") ? undefined : await hiringManager(db, id, (await lookup(db, id)).offer);
      await requestTerms(db, id, { manager_name: known?.name ?? String(form.get("manager_name") ?? ""), manager_email: known?.email ?? String(form.get("manager_email") ?? "") });
    } catch (error) {
      if (error instanceof OfferError || error instanceof z.ZodError) throw error;
      return "The email could not be sent. Try again.";
    }
  } else if (intent === "revoke") {
    await revokeRequest(db, id, revision);
  } else if (intent === "withdraw") {
    await withdraw(db, id, revision, form);
  } else if (intent === "approve" || intent === "retry" || intent === "resend") {
    if (intent === "approve") await approve(db, id, revision, form, link);
    if (intent === "resend") {
      if (form.get("checked") !== "on") return "Confirm that the email did not arrive.";
      await releaseStuck(db, id, revision, OfferEmail.parse(form.get("email")));
    }
    try {
      await deliver(db, id, revision);
    } catch {
      return "Email delivery failed. Check the outbox and retry.";
    }
  } else return "Choose an offer action.";
  return "";
}

export async function manage(id: string, revision: string, form: FormData) {
  await requireAdmin();
  try {
    z.uuid().parse(id);
    return await run(await getDb(), id, revision, form);
  } catch (error) {
    return message(error);
  } finally {
    revalidatePath(`/admin/candidates/${id}`);
  }
}

/** The hiring manager has no login. Their link allows two things for one candidate: confirm the terms, and approve the letter. */
export async function answerRequest(token: string, revision: string, form: FormData) {
  try {
    const db = await getDb();
    const found = await readRequest(db, token);
    if (!found) return "This link is no longer available. Ask the recruiter for a new one.";
    if (!["draft", "approve"].includes(String(form.get("intent")))) return "Choose an offer action.";
    form.set("reviewer", found.request.name);
    const result = await run(db, found.id, revision, form, token);
    revalidatePath(`/admin/candidates/${found.id}`);
    revalidatePath(`/offer/terms/${token}`);
    // The offer is approved by now. The recruiter sees the failed email and can retry it.
    return result.startsWith("Email delivery failed") ? "" : result;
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
      // A failed email or Slack invite must never ask the candidate to sign again. The timed job retries the invite.
      await Promise.allSettled([deliver(db, result.id, result.revision), advance(result.id)]);
    }
    revalidatePath(`/offer/${token}`);
    return "";
  } catch (error) {
    return message(error);
  }
}
