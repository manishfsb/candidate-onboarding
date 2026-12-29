"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { checkPassword, dashboardPath, INTERVIEWER_HOME, newSession, SESSION_COOKIE, type Profile } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { ADMIN, listInterviewers } from "./people";

export type SignInState = { error: string; profile: string } | null;

export async function signIn(_previous: SignInState, form: FormData): Promise<SignInState> {
  const chosen = String(form.get("profile") ?? "");
  if (!checkPassword(String(form.get("password") ?? ""))) return { error: "That password is not right.", profile: chosen };
  let profile: Profile = { id: ADMIN.id, role: "recruiter" };
  if (chosen !== ADMIN.id) {
    const interviewers = await getDb().then(listInterviewers).catch((error) => {
      console.error("Could not look up the profile:", error instanceof Error ? error.message : error);
      return null;
    });
    if (!interviewers) return { error: "We could not open this profile just now. Try again in a minute, or choose Dana.", profile: chosen };
    const person = interviewers.find((p) => p.id === chosen);
    if (!person) return { error: "Choose who you are.", profile: ADMIN.id };
    profile = { id: person.id, role: "interviewer" };
  }
  const remember = form.get("remember") === "on";
  const session = newSession(remember, profile);
  (await cookies()).set(SESSION_COOKIE, session.value, {
    httpOnly: true,
    sameSite: "lax",
    secure: (await headers()).get("x-forwarded-proto")?.startsWith("https") ?? false,
    path: "/",
    // Without an age, the browser forgets the cookie when it closes.
    ...(remember && { maxAge: session.seconds }),
  });
  const next = form.get("next");
  redirect(profile.role === "interviewer" || next === INTERVIEWER_HOME ? INTERVIEWER_HOME : dashboardPath(next));
}

export async function signOut() {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}
