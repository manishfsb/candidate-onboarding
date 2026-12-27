"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { checkSignIn, dashboardPath, newSession, SESSION_COOKIE } from "@/lib/auth";

export type SignInState = { error: string; username: string } | null;

export async function signIn(_previous: SignInState, form: FormData): Promise<SignInState> {
  const username = String(form.get("username") ?? "");
  if (!checkSignIn(username, String(form.get("password") ?? ""))) {
    return { error: "That username or password is not right.", username };
  }
  const remember = form.get("remember") === "on";
  const session = newSession(remember);
  (await cookies()).set(SESSION_COOKIE, session.value, {
    httpOnly: true,
    sameSite: "lax",
    secure: (await headers()).get("x-forwarded-proto")?.startsWith("https") ?? false,
    path: "/",
    // Without an age, the browser forgets the cookie when it closes.
    ...(remember && { maxAge: session.seconds }),
  });
  redirect(dashboardPath(form.get("next")));
}

export async function signOut() {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}
