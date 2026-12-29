import type { Metadata } from "next";
import Image from "next/image";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import logomark from "@/features/portal/email-assets/logomark.png";
import { ADMIN, jobOf, listInterviewers } from "@/features/signin/people";
import { SignInForm, type Tile } from "@/features/signin/sign-in-form";
import styles from "@/features/signin/sign-in.module.css";
import { dashboardPath, INTERVIEWER_HOME, isAdmin, isAdminSetUp, profileOf } from "@/lib/auth";
import { getDb } from "@/lib/db";

export const metadata: Metadata = { title: "Log in · Niural hiring", robots: { index: false } };

/** Dana always works. The others are left out when the database does not answer. */
async function tiles(): Promise<Tile[]> {
  const people = await getDb().then(listInterviewers).catch((error) => {
    console.error("Could not list the profiles for the sign-in page:", error instanceof Error ? error.message : error);
    return [];
  });
  return [ADMIN, ...people].map(({ id, name }) => ({ id, name: name.split(" ")[0], note: jobOf(id) }));
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[]; as?: string | string[] }> }) {
  const query = await searchParams;
  const next = dashboardPath(query.next);
  const from = await headers();
  const people = isAdminSetUp() && (query.as || !(isAdmin(from) || profileOf(from))) ? await tiles() : [];
  // An email to an interviewer opens this page with their picture chosen. Someone else may be signed in here, such as the admin.
  const chosen = people.find(({ id }) => id === query.as)?.id;
  if (chosen && profileOf(from)?.id === chosen) redirect(INTERVIEWER_HOME);
  if (!chosen && isAdmin(from)) redirect(next);
  if (!chosen && profileOf(from)) redirect(INTERVIEWER_HOME);
  return (
    <div className={styles.page}>
      <span className={styles.logo}><Image src={logomark} alt="Niural" width={34} height={33} priority /></span>
      <h1>Welcome back!</h1>
      {isAdminSetUp()
        ? <SignInForm next={chosen ? INTERVIEWER_HOME : next} tiles={people} chosen={chosen} />
        : <p role="alert" className={styles.notice}>Sign-in is not set up. Set ADMIN_PASSWORD and restart the app.</p>}
    </div>
  );
}
