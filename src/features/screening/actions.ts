"use server";

import { refresh } from "next/cache";
import { after } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { startScreening } from "@/lib/start-screening";
import { beginResearch, refreshGithub } from "./research";

// All are safe to click twice: work that is running or finished is skipped, and failures are saved.

export async function screenNow(applicationId: string) {
  await requireAdmin();
  await startScreening(checkId(applicationId));
  refresh();
}

export async function researchNow(applicationId: string) {
  await requireAdmin();
  const research = await beginResearch(checkId(applicationId));
  if (research) after(research);
  refresh();
}

/** Reads only GitHub, without a web search. It takes a few seconds, so the click waits for it. */
export async function githubNow(applicationId: string) {
  await requireAdmin();
  await refreshGithub(checkId(applicationId));
  refresh();
}

function checkId(id: string) {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(String(id))) throw new Error("Invalid application");
  return id;
}
