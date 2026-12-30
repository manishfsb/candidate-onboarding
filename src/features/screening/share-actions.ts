"use server";

import { refresh } from "next/cache";
import { after } from "next/server";
import { getDb } from "@/lib/db";
import { refreshGithub } from "./research";
import { saveSharedWork } from "./shared-work";

export interface ShareState { error?: string; done?: boolean; links?: string[]; note?: string }

/** No sign-in: the secret link from the candidate's email is the permission. */
export async function shareWork(token: string, _state: ShareState, form: FormData): Promise<ShareState> {
  const text = (value: FormDataEntryValue | null) => (typeof value === "string" ? value : "");
  const typed = { links: form.getAll("link").map(text), note: text(form.get("note")) };
  const result = await saveSharedWork(await getDb(), String(token), typed);
  if ("error" in result) return { error: result.error, ...typed };
  // Reads a GitHub account that is new to us, if research is finished. No web search. It never throws.
  after(() => refreshGithub(result.applicationId));
  refresh();
  return { done: true };
}
