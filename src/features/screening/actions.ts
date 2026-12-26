"use server";

import { refresh } from "next/cache";
import { after } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { startScreening } from "@/lib/start-screening";
import { beginResearch } from "./research";

// Both are safe to click twice: work that is running or finished is skipped, and failures are saved.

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

function checkId(id: string) {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(String(id))) throw new Error("Invalid application");
  return id;
}
